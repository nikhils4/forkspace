import CryptoKit
import Foundation
import Observation
import os
import UIKit
import UserNotifications
import WebKit

// The phone's side of the link. Your Mac stays the only writer: this app sends intents ("reply to
// this agent", "allow that") and shows what the Mac reports back. Sealing lives in Shared/Wire.swift.

/// A pairing code from the Mac (forkspace://pair?...).
struct PairOffer {
    let relay: String, room: String, macKey: String, secret: String, macName: String
    /// Opened by a link from outside the app, which anyone can make. It pairs only after you agree.
    var fromLink = false
    /// Where the link would send this phone, shown before you agree to pair.
    var relayHost: String { URL(string: relay)?.host ?? String(relay.prefix(60)) }
    init?(_ url: URL) {
        guard url.scheme == "forkspace", url.host == "pair",
              let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        func v(_ k: String) -> String? { q.first { $0.name == k }?.value }
        guard v("v") == "1", let r = v("r"), let room = v("room"), let k = v("k"), let p = v("p"),
              r.hasPrefix("wss://") || r.hasPrefix("ws://"),
              room.range(of: "^[A-Za-z0-9_-]{16,64}$", options: .regularExpression) != nil else { return nil }
        let name = String((v("n") ?? "Mac").trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
        relay = r; self.room = room; macKey = k; secret = p; macName = name.isEmpty ? "Mac" : name
    }
}

/// The Mac's answer to one command.
struct Reply {
    let ok: Bool
    let note: String?
    let error: String?
    let data: Data?
    /// The whole reply. A Mac on Forkspace 0.123 puts its answer here instead of in `data`.
    var raw: Data? = nil
    func decode<T: Decodable>(_: T.Type) -> T? {
        if let d = data, let v = try? JSONDecoder().decode(T.self, from: d) { return v }
        return raw.flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }
}

/// A banner for something that happened while you were elsewhere in the app.
struct Alert: Equatable, Identifiable {
    let id = UUID()
    let kind: String
    let title: String
    let body: String
    let agent: String
}

@MainActor @Observable
final class Link {
    enum Status: Equatable { case offline, connecting, macAway, online }

    private(set) var pairing: Pairing?
    private(set) var status: Status = .offline
    /// What the Mac calls itself (its computer name).
    private(set) var macOwnName = ""
    /// The name shown for this Mac: yours if you gave it one on this phone.
    var macName: String { pairing?.nick ?? macOwnName }
    private(set) var showCode = true
    /// The Mac lets this phone run commands (nil: an older Mac that can't).
    private(set) var allowRun: Bool?
    /// Tasks the Mac runs by itself. nil: the Mac is too old for them.
    var repeats: [RepeatTask]?
    private(set) var projects: [Project] = []
    private(set) var agents: [Agent] = []
    private(set) var history: [Agent] = []
    private(set) var detail: Detail?
    private(set) var activity: [Activity] = []
    /// True once the first snapshot arrived, so lists can tell "empty" from "loading".
    private(set) var loaded = false
    /// What the Mac speaks: 1 is Forkspace 0.123, which knows only the basics.
    private(set) var proto = 2
    /// The Mac's answer is late: say so instead of an empty screen.
    private(set) var slow = false
    var toast: String?
    /// The toast is a problem: it shows longer, marked, with a buzz.
    var toastError = false
    var alert: Alert?
    /// An agent to open (from a link or a notification).
    var openAgent: String?
    /// Set while a demo with sample agents is running (no Mac needed).
    private(set) var demo = false
    /// Where Apple sends this phone's notifications (the same for every Mac).
    var pushToken: String? = Push.token { didSet { if pushToken != oldValue, status == .online { hello() } } }
    /// This Mac removed the phone, or you removed the Mac: the list of Macs drops it.
    var onGone: (() -> Void)?
    /// This link just paired: the list of Macs adds it.
    var onPaired: (() -> Void)?

    private var task: URLSessionWebSocketTask?
    private var keys: Crypto.Keys? { didSet { let k = keys; wireKeys.withLock { $0 = k } } }
    /// The same keys, for opening messages off the main thread.
    @ObservationIgnored private let wireKeys = OSAllocatedUnfairLock<Crypto.Keys?>(initialState: nil)
    /// The badge last set, so it isn't set again three times a second while an agent works.
    @ObservationIgnored private var badgeSet: Int?
    private(set) var watching: String?
    /// The open agent was deleted on the Mac: its page says so instead of spinning.
    private(set) var lost: String?
    /// Requests from a project's app open on this phone: sent at most 6 at a time, never sent again.
    @ObservationIgnored private var webOpen: [String: WebWaiting] = [:]
    @ObservationIgnored private var webLine: [(id: String, body: [String: Any], done: (WebAnswer?, String?) -> Void)] = []
    /// Commands not yet confirmed by the Mac. Sent again after a reconnect; the Mac runs each id once.
    private var outbox: [(id: String, body: [String: Any], done: (Reply) -> Void)] = []
    /// Things you did that haven't reached the Mac yet (they go when it's back).
    var waiting: Int { outbox.filter { !["hello", "watch", "unwatch", "peek", "diff", "models", "explain"].contains($0.body["op"] as? String ?? "") }.count }
    private var retry = 0
    /// Said once that the Mac doesn't know this phone, not on every reconnect.
    private var toldUnknown = false
    private var wantOnline = false

    /// One Mac's link. Without a pairing it's a new one, waiting to pair.
    init(pairing: Pairing? = nil) {
        self.pairing = pairing
        macOwnName = pairing?.macName ?? ""
    }

    /// Your own name for this Mac, kept on this phone. Empty, or the Mac's own name, goes back to the Mac's name.
    func nickname(_ name: String) {
        guard !demo, var p = pairing else { return }
        let n = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
        p.nick = n.isEmpty || n == macOwnName ? nil : n
        guard p != pairing else { return }
        if Keychain.save(p) { pairing = p } else { toastError = true; toast = "This phone couldn't save that name." }
    }

    /// The Mac's slot on this phone (its relay room).
    var room: String? { pairing?.room }

    var paired: Bool { pairing != nil || demo }
    var needsCount: Int { agents.filter { $0.state == "needs" }.count }
    func project(_ id: String) -> Project? { projects.first { $0.id == id } }
    func agent(_ id: String) -> Agent? { agents.first { $0.id == id } ?? history.first { $0.id == id } }

    // MARK: pairing

    func pair(with offer: PairOffer, phoneName: String) async throws {
        let sk = Curve25519.KeyAgreement.PrivateKey()
        let p = Pairing(relay: offer.relay, room: offer.room, macKey: offer.macKey, macName: offer.macName, phoneKey: B64.enc(sk.rawRepresentation))
        let s = try Crypto.shared(p.phoneKey, p.macKey)
        let pairKey = Crypto.derive(s, salt: B64.dec(offer.secret) ?? Data(), info: "forkspace pair v1")
        let keys = try Crypto.linkKeys(p)
        let sealed = try Crypto.seal(pairKey, try JSONSerialization.data(withJSONObject: ["name": phoneName]))
        let env: [String: Any] = ["v": 1, "pair": B64.enc(sk.publicKey.rawRepresentation), "n": sealed.n, "c": sealed.c]

        guard let url = URL(string: "\(offer.relay)/phone?room=\(offer.room)") else { throw LinkError.text("That code has a bad relay address.") }
        let ws = URLSession.shared.webSocketTask(with: url)
        ws.resume()
        defer { ws.cancel(with: .normalClosure, reason: nil) }
        let deadline = Date().addingTimeInterval(20)
        // A relay that never answers would hold receive() forever: close it at the deadline, or on Cancel.
        let timer = Task { try? await Task.sleep(for: .seconds(20)); ws.cancel(with: .normalClosure, reason: nil) }
        defer { timer.cancel() }
        var sent = false
        while Date() < deadline {
            let msg: URLSessionWebSocketTask.Message
            do {
                msg = try await withTaskCancellationHandler { try await ws.receive() } onCancel: { ws.cancel(with: .normalClosure, reason: nil) }
            } catch {
                if Task.isCancelled { throw CancellationError() }
                if Date() >= deadline { break }
                throw LinkError.text("Couldn't reach the relay. Check your connection and try again.")
            }
            guard case let .string(text) = msg, let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { continue }
            if obj["t"] as? String == "mac" {
                guard obj["on"] as? Bool == true else { throw LinkError.text("Your Mac isn't connected to the relay. Check Settings → Phone on the Mac.") }
                if !sent {
                    try await ws.send(.string(String(data: try JSONSerialization.data(withJSONObject: env), encoding: .utf8)!))
                    sent = true
                }
                continue
            }
            if let err = obj["err"] as? String {
                throw LinkError.text(err == "pair-expired" ? "That code expired. Show a new one on your Mac." : "Pairing failed. Show a new code on your Mac.")
            }
            if let n = obj["n"] as? String, let c = obj["c"] as? String, let body = try? Crypto.open(keys.inn, n: n, c: c),
               let o = try? JSONSerialization.jsonObject(with: body) as? [String: Any], o["op"] as? String == "paired" {
                var done = p
                if let m = o["mac"] as? String { done.macName = m }
                if !Keychain.save(done) { toast = "Paired, but this phone couldn't save it. You'll need to pair again next time." }
                pairing = done
                macOwnName = done.macName
                demo = false
                connect()
                onPaired?()
                return
            }
        }
        throw LinkError.text("Your Mac didn't answer. Is Forkspace running?")
    }

    /// Returns false when the Mac couldn't be told (offline): it still lists this phone until removed there.
    @discardableResult
    func unpair() -> Bool {
        let told = status == .online || pairing == nil || demo
        if pairing != nil { send(["op": "bye"]) { _ in } }
        let t = task
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { t?.cancel(with: .normalClosure, reason: nil) }
        task = nil
        if let r = pairing?.room { Keychain.remove(r) }
        pairing = nil
        demo = false
        // What this phone kept to open faster: screenshots, and pages of your apps.
        ShotStore.shared.clear()
        WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {}
        reset()
        onGone?()
        return told
    }

    func startDemo() {
        demo = true
        ShotStore.shared.demo = Demo.shots()
        status = .online
        apply(Demo.snapshot())
        activity = Demo.activity()
    }

    private func reset() {
        status = .offline
        projects = []
        agents = []
        history = []
        activity = []
        detail = nil
        outbox = []
        dropWeb("Lost your Mac.")
        keys = nil
        loaded = false
        toldUnknown = false
    }

    // MARK: connection

    func connect() {
        wantOnline = true
        guard !demo, let p = pairing, task == nil, let url = URL(string: "\(p.relay)/phone?room=\(p.room)") else { return }
        keys = try? Crypto.linkKeys(p)
        status = .connecting
        let t = URLSession.shared.webSocketTask(with: url)
        t.maximumMessageSize = 4 * 1024 * 1024
        task = t
        t.resume()
        receive(t)
    }

    /// Leaving the app: close the socket. The Mac keeps working; notifications cover the gap.
    func disconnect() {
        wantOnline = false
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        if !demo { status = .offline }
    }

    private func dropped(_ t: URLSessionWebSocketTask) {
        guard task === t else { return }
        task = nil
        status = .offline
        dropWeb("Lost the link to your Mac. Tap Reload.")
        guard wantOnline else { return }
        let wait = min(30.0, pow(2.0, Double(retry))) * Double.random(in: 0.7...1.3)
        retry += 1
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in
            guard let self, self.wantOnline, self.task == nil else { return }
            self.connect()
        }
    }

    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            // A chat page can be a few hundred KB, three times a second while an agent works:
            // open and read it here, off the main thread, and hand the screen only the result.
            var opened: Opened?
            if case let .success(.string(s)) = result, let keys = self?.wireKeys.withLock({ $0 }) {
                opened = Self.open(Data(s.utf8), keys)
            } else if case let .success(.string(s)) = result {
                opened = Self.open(Data(s.utf8), nil)
            }
            let message = opened
            Task { @MainActor in
                guard let self else { return }
                switch result {
                case .failure:
                    self.dropped(t)
                case .success:
                    if let message { self.handle(message) }
                    self.receive(t)
                }
            }
        }
    }

    private static func sub(_ o: [String: Any], _ key: String) -> Data? {
        guard let v = o[key], !(v is NSNull) else { return nil }
        return try? JSONSerialization.data(withJSONObject: v, options: .fragmentsAllowed)
    }

    /// A message from the Mac, opened and read off the main thread.
    struct Opened: @unchecked Sendable {
        var envelope: [String: Any]
        var body: Data?
        var inner: [String: Any]?
        var detail: Detail?
        var order: [String]?
        var rows: [Agent]?
        var projects: [Project]?
        var repeats: [RepeatTask]?
    }

    private struct OpWire: Decodable { let op: String? }
    private struct DetailWire: Decodable { let data: Detail; let order: [String]? }
    private struct AgentsWire: Decodable { let agents: Lossy<Agent>?; let projects: Lossy<Project>?; let repeats: Lossy<RepeatTask>? }

    nonisolated private static func open(_ raw: Data, _ keys: Crypto.Keys?) -> Opened? {
        guard let obj = try? JSONSerialization.jsonObject(with: raw) as? [String: Any] else { return nil }
        var o = Opened(envelope: obj)
        guard let keys, let n = obj["n"] as? String, let c = obj["c"] as? String, let body = try? Crypto.open(keys.inn, n: n, c: c) else { return o }
        o.body = body
        // Big pages are read straight into the model: no second pass through a dictionary.
        let op = (try? JSONDecoder().decode(OpWire.self, from: body))?.op
        if op == "detail" || op == "detailPatch" {
            o.inner = ["op": op!]
            if let w = try? JSONDecoder().decode(DetailWire.self, from: body) { o.detail = w.data; o.order = w.order }
            return o
        }
        o.inner = try? JSONSerialization.jsonObject(with: body) as? [String: Any]
        if o.inner?["op"] as? String == "agents", let w = try? JSONDecoder().decode(AgentsWire.self, from: body) {
            o.rows = w.agents?.items ?? []
            o.projects = w.projects?.items
            o.repeats = w.repeats?.items
        }
        return o
    }

    private func handle(_ m: Opened) {
        let obj = m.envelope
        if obj["t"] as? String == "mac" {
            if obj["on"] as? Bool == true {
                status = .online
                retry = 0
                hello()
            } else {
                status = .macAway
                dropWeb("Your Mac went away. Tap Reload when it's back.")
            }
            return
        }
        if let err = obj["err"] as? String {
            // The relay can write this line itself, so it never unpairs the phone. Only the Mac's sealed "removed" does.
            if err == "unknown-device", !toldUnknown {
                toldUnknown = true
                toastError = true
                toast = "Your Mac doesn't know this phone. If you removed it there, remove it here in Settings and pair again."
            }
            return
        }
        guard let body = m.body, let o = m.inner else { return }
        switch o["op"] as? String {
        case "ack" where webOpen[o["re"] as? String ?? ""] != nil:
            webAck(o)
        case "webPart":
            webPart(o)
        case "ack":
            guard let re = o["re"] as? String, let i = outbox.firstIndex(where: { $0.id == re }) else { return }
            let item = outbox.remove(at: i)
            item.done(Reply(ok: o["ok"] as? Bool == true, note: o["note"] as? String, error: o["error"] as? String, data: Self.sub(o, "data"), raw: body))
        case "agents":
            let gone = o["gone"] as? [String] ?? []
            if let r = m.repeats { repeats = r }
            if let p = m.projects, p != projects { mergeProjects(p) }
            merge(m.rows ?? [], gone: gone)
        case "detail":
            let d = m.detail ?? (try? JSONDecoder().decode(Detail.self, from: body))
            if let d, d.agent.id == watching { detail = d }
        case "detailPatch":
            // Only the steps that changed, and the order of all of them: the rest are the ones we hold.
            guard let d = m.detail, d.agent.id == watching, let order = m.order else { return }
            var have = Dictionary((detail?.agent.id == d.agent.id ? detail?.steps ?? [] : []).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            for s in d.steps { have[s.id] = s }
            let steps = order.compactMap { have[$0] }
            guard steps.count == order.count else { watchNow(d.agent.id); return }
            var next = d
            next.steps = steps
            detail = next
        case "alert":
            let a = Alert(kind: o["kind"] as? String ?? "done", title: o["title"] as? String ?? "", body: o["body"] as? String ?? "", agent: o["agent"] as? String ?? "")
            if a.agent != watching { alert = a }
            if a.kind == "needs" { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
        case "reload":
            hello()
        case "removed":
            toast = "\(macName.isEmpty ? "This Mac" : macName) removed this phone. Pair again."
            if let r = pairing?.room { Keychain.remove(r) }
            pairing = nil
            task?.cancel(with: .normalClosure, reason: nil)
            task = nil
            reset()
            onGone?()
        default:
            break
        }
    }

    /// New rows from the Mac: update the lists and note what changed for the sidebar.
    private func merge(_ rows: [Agent], gone: [String]) {
        var live = Dictionary(agents.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var old = Dictionary(history.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        for a in rows {
            let before = live[a.id] ?? old[a.id]
            if before?.stage != a.stage { note(a, was: before?.stage) }
            seen(a, was: before?.stage)
            if a.live {
                live[a.id] = a
                old[a.id] = nil
            } else {
                old[a.id] = a
                live[a.id] = nil
            }
        }
        for g in gone {
            live[g] = nil
            old[g] = nil
            if g == watching { lost = g }
        }
        // Rows come three times a second while an agent works, mostly unchanged: setting the same
        // list again would redraw every list on screen.
        let a = live.values.sorted(by: Self.order)
        let h = old.values.sorted { $0.at > $1.at }
        if a != agents { agents = a }
        if h != history { history = h }
        applyBadge()
    }

    /// Finished while you weren't on it: Ready until you open it. Working again, or done: not.
    private func seen(_ a: Agent, was: String?) {
        if a.quiet == true { return }
        if a.stage == "ready", was == "working" || was == "needs", watching != a.id { Seen.shared.mark(a.id) }
        else if a.stage != "ready" { Seen.shared.clear(a.id) }
    }

    private func note(_ a: Agent, was: String?) {
        if a.quiet == true { return }
        let text: String
        switch a.stage {
        case "needs": text = a.ask?.question == true ? "Has a question" : "Needs your OK"
        case "working": text = was == nil ? "Started" : "Working"
        case "failed": text = "Stopped with an error"
        case "ready": text = "Finished"
        case "done": text = a.discarded == true ? "Discarded" : a.kept != nil ? "Kept" : "Marked done"
        default: text = a.stage
        }
        activity.insert(Activity(agent: a.id, title: a.title, project: a.project, stage: a.stage, text: text, at: Date()), at: 0)
        if activity.count > 80 { activity.removeLast(activity.count - 80) }
    }

    /// An older Mac sends projects with only a name: keep what we knew.
    private func mergeProjects(_ p: [Project]) {
        projects = p.map { n in
            guard n.permissionMode == nil, let old = projects.first(where: { $0.id == n.id }) else { return n }
            var m = old
            m = Project(id: n.id, name: n.name, path: m.path, git: m.git, permissionMode: m.permissionMode, model: m.model, effort: m.effort, team: m.team, autoFix: m.autoFix, protectedBranches: m.protectedBranches, todos: m.todos)
            return m
        }
    }

    private func apply(_ s: Snapshot) {
        proto = s.proto ?? 1
        macOwnName = s.mac
        showCode = s.showCode ?? true
        allowRun = s.allowRun
        projects = s.projects
        repeats = s.repeats
        let before = Dictionary(agents.map { ($0.id, $0.stage) }, uniquingKeysWith: { a, _ in a })
        for a in s.agents { seen(a, was: before[a.id]) }
        agents = s.agents.sorted(by: Self.order)
        history = (s.history ?? []).sorted { $0.at > $1.at }
        loaded = true
        slow = false
        if activity.isEmpty {
            // Seed the sidebar with what's happening now.
            activity = agents.prefix(12).map { Activity(agent: $0.id, title: $0.title, project: $0.project, stage: $0.stage, text: $0.last, at: $0.date) }
        }
        if !demo, var p = pairing, p.macName != s.mac {
            p.macName = s.mac
            pairing = p
            Keychain.save(p)
        }
        applyBadge()
    }

    private func applyBadge() {
        guard !demo else { return }
        let n = Macs.shared?.needsTotal ?? needsCount
        guard n != badgeSet else { return }
        badgeSet = n
        UNUserNotificationCenter.current().setBadgeCount(n)
    }

    static func order(_ a: Agent, _ b: Agent) -> Bool {
        // What needs you, then what's running, then the rest: the phone can't scroll to find what runs.
        let rank = ["needs": 0, "working": 1, "failed": 2, "ready": 3, "idle": 4]
        let ra = rank[a.state] ?? 5, rb = rank[b.state] ?? 5
        return ra != rb ? ra < rb : a.at > b.at
    }

    private func hello() {
        outbox.removeAll { ["hello", "watch", "unwatch"].contains($0.body["op"] as? String ?? "") }
        var h: [String: Any] = ["op": "hello", "name": UIDevice.current.name, "notify": ["needs": Prefs.notifyNeeds, "done": Prefs.notifyDone]]
        if let pushToken {
            h["apns"] = pushToken
            #if DEBUG
            h["apnsEnv"] = "sandbox"
            #else
            h["apnsEnv"] = "production"
            #endif
        }
        slow = false
        send(h) { [weak self] r in
            if let s = r.decode(Snapshot.self) { self?.apply(s) } else { self?.toast = "Your Mac's answer couldn't be read. Update Forkspace on the Mac." }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
            guard let self, !self.loaded, self.status == .online else { return }
            self.slow = true
        }
        if let w = watching { watchNow(w) }
        // Anything still unconfirmed from before goes again, with the same id.
        for item in outbox where !["hello", "watch"].contains(item.body["op"] as? String ?? "") { transmit(item.id, item.body) }
    }

    /// Notification choices changed: tell the Mac.
    /// Pull to refresh: ask again when online, or try to reach the Mac now instead of waiting out the backoff.
    func refreshPrefs() { if status == .online { hello() } else { retryNow() } }
    func retryNow() {
        guard !demo, pairing != nil else { return }
        retry = 0
        if task == nil { connect() }
    }

    private func transmit(_ id: String, _ body: [String: Any]) {
        guard status == .online, let keys, let p = pairing, let task else { return }
        var b = body
        b["id"] = id
        b["at"] = Int(Date().timeIntervalSince1970 * 1000)
        guard let data = try? JSONSerialization.data(withJSONObject: b), let s = try? Crypto.seal(keys.out, data) else { return }
        let env: [String: Any] = ["v": 1, "dev": p.deviceId, "n": s.n, "c": s.c]
        guard let e = try? JSONSerialization.data(withJSONObject: env) else { return }
        task.send(.string(String(decoding: e, as: UTF8.self))) { _ in }
    }

    private func send(_ body: [String: Any], done: @escaping (Reply) -> Void) {
        let id = UUID().uuidString
        outbox.append((id, body, done))
        transmit(id, body)
    }

    /// A command that reports back in a toast.
    func act(_ body: [String: Any], quiet: Bool = false, then: ((Reply) -> Void)? = nil) {
        if LockWindow.on { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        if demo {
            let r = Demo.act(body, link: self)
            if !quiet || !r.ok { toastError = !r.ok; toast = r.note ?? r.error }
            then?(r)
            return
        }
        if status != .online { toast = "Sends when your Mac is back." }
        send(body) { [weak self] r in
            if !r.ok { UINotificationFeedbackGenerator().notificationOccurred(.error) }
            if !quiet || !r.ok { self?.toastError = !r.ok; self?.toast = r.ok ? (r.note ?? "Done.") : (r.error ?? "That didn't work.") }
            then?(r)
        }
    }

    /// A question for the Mac; the answer comes back to `then`.
    func ask(_ body: [String: Any], then: @escaping (Reply) -> Void) {
        if LockWindow.on { return }
        if demo { then(Demo.act(body, link: self)); return }
        send(body, done: then)
    }

    // MARK: what you can do

    func watch(_ agent: String?) {
        guard agent != watching else { return }
        watching = agent
        lost = nil
        onBranch = nextLine?.agent == agent ? nextLine?.branch : nil
        nextLine = nil
        more = 0
        detail = nil
        if let agent { Seen.shared.clear(agent) }
        if demo {
            if let agent { detail = Demo.detail(agent, link: self) }
            return
        }
        if let agent { watchNow(agent) } else { send(["op": "unwatch"]) { _ in } }
    }

    /// The branch picked on this agent's page. Unset: the one that ran last, like the desktop's tab.
    private(set) var onBranch: String?

    /// Show another line of the open agent. Messages then go to that line.
    func switchBranch(_ branch: String) {
        guard let agent = watching else { return }
        onBranch = branch
        if demo { detail = Demo.detail(agent, link: self); return }
        watchNow(agent)
    }

    /// The line to show when an agent's page opens next.
    private var nextLine: (agent: String, branch: String)?

    /// Open an agent on one of its lines: a pull request's own chat. No line: its main chat.
    func openLine(_ agent: String, _ branch: String?) {
        if watching == agent {
            if let b = branch ?? detail?.branches?.first?.id, b != (onBranch ?? detail?.branch) { switchBranch(b) }
        } else {
            nextLine = branch.map { (agent, $0) }
        }
    }

    /// Earlier steps shown beyond the last 10 (tap "earlier steps" to see more).
    private(set) var more = 0
    func showEarlier() {
        guard let agent = watching, !demo else { return }
        let before = detail?.steps.count ?? 0
        more += 10
        watchNow(agent) { [weak self] d in
            // A Mac before 0.132 ignores "more": say so instead of a button that does nothing.
            if d.steps.count <= before, (d.earlier ?? 0) > 0 { self?.toast = "Update Forkspace on your Mac to see earlier steps here." }
        }
    }

    private func watchNow(_ agent: String, then: ((Detail) -> Void)? = nil) {
        var body: [String: Any] = ["op": "watch", "agent": agent, "more": more, "delta": true]
        if let onBranch { body["branch"] = onBranch }
        send(body) { [weak self] r in
            guard let self, self.watching == agent else { return }
            if let d = r.decode(Detail.self) { self.detail = d; then?(d) }
            else if !r.ok, r.error?.contains("gone from your Mac") == true { self.lost = agent; self.detail = nil }
            else if !r.ok { self.toast = r.error }
            else { self.toast = "Couldn't read this agent. Update Forkspace on your phone or your Mac." }
        }
    }

    /// `failed` gets the words back when the Mac says no, so nothing typed is lost.
    func reply(_ agent: String, _ text: String, files: [Attachment] = [], failed: (() -> Void)? = nil, sent: (() -> Void)? = nil) {
        act(["op": "send", "agent": agent, "text": text, "attachments": files.map(\.dict)]) { r in if r.ok { sent?() } else { failed?() } }
    }
    /// Keep something for when you're back at the Mac: it lands in Notes there, to review, and the
    /// Mac reminds you. A step on its own saves what it said; a quote saves that bit.
    func save(agent: String?, step: String? = nil, text: String = "", quote: String? = nil) {
        var b: [String: Any] = ["op": "save", "text": text]
        if let agent { b["agent"] = agent }
        if let step { b["step"] = step }
        if let quote { b["quote"] = quote }
        act(b) { r in if r.ok { UINotificationFeedbackGenerator().notificationOccurred(.success) } }
    }
    /// Start a new line from an earlier step. The phone moves onto it.
    func branch(_ agent: String, from step: String, text: String, redo: Bool = false, files: [Attachment] = [], then: ((Bool) -> Void)? = nil) {
        act(["op": "branch", "agent": agent, "step": step, "text": text, "redo": redo, "attachments": files.map(\.dict)]) { [weak self] r in
            then?(r.ok)
            let o = r.data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            if let b = o?["branch"] as? String { self?.onBranch = b }
        }
    }
    /// Send a photo or file up to the Mac. It comes back as an attachment to put on a message.
    func attach(_ data: Data, name: String, done: @escaping (Attachment?, String?) -> Void) {
        if demo { done(Attachment(id: UUID().uuidString, name: name, kind: "image", size: data.count), nil); return }
        send(["op": "attach", "name": name, "data": data.base64EncodedString()]) { r in
            done(r.decode(Attachment.self), r.ok ? nil : (r.error ?? "That didn't upload."))
        }
    }
    /// One of an agent's screenshots, phone-sized, as image bytes (nil if it couldn't come).
    func shot(agent: String, id: String, done: @escaping (Data?) -> Void) {
        if demo { done(nil); return }
        send(["op": "shot", "agent": agent, "shot": id]) { r in
            struct Shot: Decodable { let data: String }
            done(r.ok ? r.decode(Shot.self).flatMap { Data(base64Encoded: $0.data) } : nil)
        }
    }
    /// Plain words on where an agent stands, what a change does, or what one file's change does.
    func explain(_ agent: String, scope: String, file: String? = nil, step: String? = nil, fresh: Bool = false, done: @escaping (Explained?, String?) -> Void) {
        if demo { done(Demo.explained(scope), nil); return }
        var b: [String: Any] = ["op": "explain", "agent": agent, "scope": scope, "fresh": fresh]
        if let file { b["file"] = file }
        if let step { b["step"] = step }
        send(b) { r in done(r.decode(Explained.self), r.ok ? nil : (r.error ?? "Couldn't explain it.")) }
    }
    func teamTab(_ agent: String, on: Bool) { act(["op": "team", "agent": agent, "action": on ? "on" : "off"]) }
    func reviewer(_ agent: String, _ who: String) { act(["op": "team", "agent": agent, "action": "reviewer", "reviewer": who]) }
    func macUpdate(check: Bool, done: @escaping (MacUpdate?, String?) -> Void) {
        if demo { done(MacUpdate(channel: "git", version: "0.130.0", releases: []), nil); return }
        send(["op": "update", "action": check ? "check" : "info"]) { r in done(r.decode(MacUpdate.self), r.ok ? nil : r.error) }
    }
    func applyMacUpdate() { act(["op": "update", "action": "apply"]) }
    func challenge(_ agent: String, focus: String = "") { act(["op": "challenge", "agent": agent, "text": focus]) }
    func openPr(_ agent: String) { act(["op": "askPr", "agent": agent]) }
    func stop(_ agent: String) { act(["op": "stop", "agent": agent]) }
    func markDone(_ agent: String) { act(["op": "done", "agent": agent]) }
    func reopen(_ agent: String) { act(["op": "reopen", "agent": agent]) }
    func discard(_ agent: String) { act(["op": "discard", "agent": agent]) }
    /// Delete a finished task for good. It leaves this phone at once when the Mac says it's done.
    func forget(_ agent: String) {
        act(["op": "forget", "agent": agent]) { [weak self] r in
            if r.ok { self?.merge([], gone: [agent]) }
        }
    }
    func linkPr(_ agent: String, url: String?, then: ((Reply) -> Void)? = nil) {
        var b: [String: Any] = ["op": "pr", "agent": agent, "action": url == nil ? "unlink" : "link"]
        if let url { b["url"] = url }
        act(b, then: then)
    }
    func keep(_ agent: String, commit: Bool, message: String) { act(["op": "keep", "agent": agent, "mode": commit ? "commit" : "folder", "text": message]) }
    func rename(_ agent: String, _ title: String) { act(["op": "rename", "agent": agent, "text": title]) }
    /// Move it to Active or Idle, here and on the Mac.
    func shelve(_ agent: String, _ to: String) { act(["op": "shelf", "agent": agent, "to": to]) }
    func memo(_ agent: String, _ text: String) { act(["op": "memo", "agent": agent, "text": text]) }
    func unqueue(_ agent: String, _ id: String) { act(["op": "unqueue", "agent": agent, "item": id]) }
    /// Run a failed step again. With a model, the project uses that one from now on.
    func again(_ agent: String, step: String, model: String) { act(["op": "again", "agent": agent, "step": step, "model": model]) }
    func sendQueued(_ agent: String) { act(["op": "sendQueued", "agent": agent]) }
    func team(_ agent: String, _ action: String, parallel: Bool = false) { act(["op": "team", "agent": agent, "action": action, "parallel": parallel]) }
    func pr(_ agent: String, _ action: String, quiet: Bool = false, then: ((Reply) -> Void)? = nil) { act(["op": "pr", "agent": agent, "action": action], quiet: quiet, then: then) }
    /// Answer, retry, check or put away one pull request.
    func prDo(_ agent: String, _ pr: PrLine, _ action: String, text: String? = nil, then: ((Reply) -> Void)? = nil) {
        var b: [String: Any] = ["op": "pr", "agent": agent, "action": action, "url": pr.url]
        if let text { b["text"] = text }
        act(b, quiet: action == "hide", then: then)
    }
    /// Shows the change at once (a toggle or a ticked to-do doesn't snap back while the Mac answers,
    /// and two quick edits build on each other). A refusal asks the Mac for the real values.
    func updateProject(_ id: String, _ patch: [String: Any], todos: [Todo]? = nil) {
        if let i = projects.firstIndex(where: { $0.id == id }) {
            var p = projects[i]
            if let v = patch["permissionMode"] as? String { p.permissionMode = v }
            if let v = patch["model"] as? String { p.model = v }
            if let v = patch["effort"] as? String { p.effort = v }
            if let v = patch["team"] as? Bool { p.team = v }
            if let v = patch["autoFix"] as? Bool { p.autoFix = v }
            if let todos { p.todos = todos }
            projects[i] = p
        }
        act(["op": "project", "project": id, "patch": patch], quiet: true) { [weak self] r in if !r.ok { self?.refreshPrefs() } }
    }

    func answer(_ agent: String, step: String, requestId: String, decision: String, answers: [String: String]? = nil, note: String = "") {
        var b: [String: Any] = ["op": "answer", "agent": agent, "step": step, "requestId": requestId, "decision": decision, "text": note]
        if let answers { b["answers"] = answers }
        act(b)
    }

    func start(project: String, text: String, team: Bool, files: [Attachment] = [], failed: (() -> Void)? = nil, opened: @escaping (String) -> Void) {
        act(["op": "new", "project": project, "text": text, "team": team, "attachments": files.map(\.dict)]) { r in
            if !r.ok { failed?(); return }
            if let o = r.data.flatMap({ try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }), let a = o["agent"] as? String { opened(a) }
        }
    }

    /// Ask about part of a step's answer. The answer comes back beside it, not in the thread.
    func askAside(step: String, quote: String, question: String, root: String?, failed: (() -> Void)? = nil, asked: @escaping (String?) -> Void) {
        var b: [String: Any] = ["op": "aside", "step": step, "quote": quote, "text": question]
        if let root { b["root"] = root }
        act(b, quiet: true) { r in
            if !r.ok { failed?() }
            let o = r.data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            asked(o?["id"] as? String)
        }
    }
    func answerAside(step: String, id: String, requestId: String, decision: String) {
        act(["op": "asideAnswer", "step": step, "item": id, "requestId": requestId, "decision": decision])
    }
    func dropAside(step: String, id: String) { act(["op": "dropAside", "step": step, "item": id]) }

    /// Run a command in the agent's own terminal on the Mac (the desktop's Run button).
    /// `started` gets the terminal and how many commands had finished there before this one.
    func run(_ agent: String, cmd: String, started: @escaping (String?, Int) -> Void) {
        act(["op": "run", "agent": agent, "cmd": cmd], quiet: true) { r in
            let o = r.data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            started(r.ok ? (o?["term"] as? String) : nil, o?["base"] as? Int ?? 0)
        }
    }
    /// What that terminal shows now.
    func peek(_ term: String, then: @escaping (RunPeek?) -> Void) {
        ask(["op": "peek", "term": term]) { r in then(r.ok ? r.decode(RunPeek.self) : nil) }
    }
    func interrupt(_ term: String) { act(["op": "interrupt", "term": term]) }

    func diff(_ agent: String, step: String?, then: @escaping (Result<String, LinkError>) -> Void) {
        var b: [String: Any] = ["op": "diff", "agent": agent]
        if let step { b["step"] = step }
        ask(b) { r in
            if r.ok, let o = r.data.flatMap({ try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }) { then(.success(o["diff"] as? String ?? "")) }
            else { then(.failure(.text(r.error ?? "Couldn't load the changes."))) }
        }
    }

    /// outOf: only the models worth switching to when that one has run out.
    func models(outOf: String? = nil, then: @escaping ([ModelChoice]) -> Void) {
        ask(outOf.map { ["op": "models", "outOf": $0] } ?? ["op": "models"]) { r in then(r.decode([ModelChoice].self) ?? []) }
    }

    // MARK: your app on this phone

    /// One request from the app's page, sent to the Mac, which fetches it from the project's app
    /// address there. The answer comes to `done` once, with an answer or with why not.
    @discardableResult
    func web(project: String, method: String, path: String, headers: [String: String], body: Data?, done: @escaping (WebAnswer?, String?) -> Void) -> String {
        let id = UUID().uuidString
        // Bigger wouldn't fit through the relay, and the whole link would drop.
        if let body, body.count > 1024 * 1024 {
            DispatchQueue.main.async { done(nil, "That upload is too big to send from your phone (1 MB at most).") }
            return id
        }
        var b: [String: Any] = ["op": "web", "project": project, "method": method, "path": path, "headers": headers]
        if let body, !body.isEmpty { b["body"] = body.base64EncodedString() }
        webLine.append((id, b, done))
        webNext()
        return id
    }

    /// The page doesn't want it any more: its answer is dropped, and done isn't called.
    func cancelWeb(_ id: String) {
        webLine.removeAll { $0.id == id }
        if webOpen.removeValue(forKey: id) != nil {
            // Tell the Mac, so it stops fetching it. An older Mac doesn't know this and says so; that's ignored.
            transmit(UUID().uuidString, ["op": "webCancel", "re": id])
            webNext()
        }
    }

    private func webNext() {
        while webOpen.count < 6, !webLine.isEmpty {
            let next = webLine.removeFirst()
            guard status == .online else { next.done(nil, "Your Mac isn't reachable right now."); continue }
            webOpen[next.id] = WebWaiting(done: next.done)
            transmit(next.id, next.body)
            webQuiet(next.id)
        }
    }

    /// Gives up on a request once nothing has come for it in 90 seconds (a big answer keeps coming in parts).
    private func webQuiet(_ id: String, after: Double = 90) {
        DispatchQueue.main.asyncAfter(deadline: .now() + after) { [weak self] in
            guard let self, let w = self.webOpen[id] else { return }
            let idle = Date().timeIntervalSince(w.heard)
            if idle < 89 { return self.webQuiet(id, after: 90 - idle) }
            self.webOpen[id] = nil
            self.transmit(UUID().uuidString, ["op": "webCancel", "re": id])
            w.done(nil, "Your Mac took too long to answer.")
            self.webNext()
        }
    }

    private func webAck(_ o: [String: Any]) {
        guard let re = o["re"] as? String, var w = webOpen[re] else { return }
        guard o["ok"] as? Bool == true, let d = o["data"] as? [String: Any] else {
            webOpen[re] = nil
            w.done(nil, o["error"] as? String ?? "Your Mac couldn't open that.")
            webNext()
            return
        }
        w.status = d["status"] as? Int ?? 502
        w.headers = d["headers"] as? [String: String] ?? [:]
        w.parts = Array(repeating: nil, count: max(1, d["parts"] as? Int ?? 1))
        w.parts[0] = Data(base64Encoded: d["body"] as? String ?? "") ?? Data()
        w.heard = Date()
        webOpen[re] = w
        webFinish(re)
    }

    private func webPart(_ o: [String: Any]) {
        guard let re = o["re"] as? String, var w = webOpen[re], let i = o["i"] as? Int, w.parts.indices.contains(i) else { return }
        w.parts[i] = Data(base64Encoded: o["body"] as? String ?? "") ?? Data()
        w.heard = Date()
        webOpen[re] = w
        webFinish(re)
    }

    private func webFinish(_ id: String) {
        guard let w = webOpen[id], !w.parts.isEmpty, w.parts.allSatisfy({ $0 != nil }) else { return }
        webOpen[id] = nil
        w.done(WebAnswer(status: w.status, headers: w.headers, body: w.parts.reduce(into: Data()) { $0.append($1!) }), nil)
        webNext()
    }

    private func dropWeb(_ why: String) {
        let open = webOpen.values
        let line = webLine
        webOpen = [:]
        webLine = []
        for w in open { w.done(nil, why) }
        for l in line { l.done(nil, why) }
    }

    // Demo plumbing.
    func demoSet(_ rows: [Agent], detail: Detail?) {
        merge(rows, gone: [])
        if let detail { self.detail = detail }
    }
    func demoProjects(_ p: [Project]) { projects = p }
}

enum Prefs {
    static var notifyNeeds: Bool { UserDefaults.standard.object(forKey: "notifyNeeds") as? Bool ?? true }
    static var notifyDone: Bool { UserDefaults.standard.object(forKey: "notifyDone") as? Bool ?? true }
}

/// What the app on the Mac answered to one request.
struct WebAnswer {
    let status: Int
    let headers: [String: String]
    let body: Data
}

/// An answer on its way: the first part comes with the status, the rest one by one.
private struct WebWaiting {
    let done: (WebAnswer?, String?) -> Void
    var status = 0
    var headers: [String: String] = [:]
    var parts: [Data?] = []
    var heard = Date()
}

enum LinkError: Error, LocalizedError {
    case text(String)
    var errorDescription: String? { if case let .text(s) = self { return s }; return nil }
}
