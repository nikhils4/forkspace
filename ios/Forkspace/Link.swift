import CryptoKit
import Foundation
import Observation

// The phone's side of the link. The Mac and this phone share a key (X25519, then HKDF) and seal
// every message with ChaCha20-Poly1305. The relay in between only sees ciphertext. Your Mac stays
// the only writer: this app sends intents and shows what the Mac reports back.

enum B64 {
    static func enc(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    static func dec(_ s: String) -> Data? {
        var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while t.count % 4 != 0 { t += "=" }
        return Data(base64Encoded: t)
    }
}

/// Everything needed to reach one Mac. Kept in the Keychain, on this device only.
struct Pairing: Codable, Equatable {
    var relay: String
    var room: String
    var macKey: String
    var macName: String
    /// This phone's private key (X25519, raw, base64url).
    var phoneKey: String

    var phonePublic: Data? { (try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: B64.dec(phoneKey) ?? Data()))?.publicKey.rawRepresentation }
    var deviceId: String { B64.enc(Data(SHA256.hash(data: phonePublic ?? Data()))).prefix(16).description }
}

/// A pairing code from the Mac (forkspace://pair?...).
struct PairOffer {
    let relay: String, room: String, macKey: String, secret: String, macName: String
    init?(_ url: URL) {
        guard url.scheme == "forkspace", url.host == "pair",
              let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        func v(_ k: String) -> String? { q.first { $0.name == k }?.value }
        guard v("v") == "1", let r = v("r"), let room = v("room"), let k = v("k"), let p = v("p"),
              r.hasPrefix("wss://") || r.hasPrefix("ws://") else { return nil }
        relay = r; self.room = room; macKey = k; secret = p; macName = v("n") ?? "Mac"
    }
}

enum Crypto {
    struct Keys { let out: SymmetricKey; let inn: SymmetricKey }

    static func shared(_ phoneKey: String, _ macKey: String) throws -> SharedSecret {
        let sk = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: B64.dec(phoneKey) ?? Data())
        let pk = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: B64.dec(macKey) ?? Data())
        return try sk.sharedSecretFromKeyAgreement(with: pk)
    }
    static func derive(_ s: SharedSecret, salt: Data, info: String) -> SymmetricKey {
        s.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt, sharedInfo: Data(info.utf8), outputByteCount: 32)
    }
    static func linkKeys(_ p: Pairing) throws -> Keys {
        let s = try shared(p.phoneKey, p.macKey)
        let salt = Data(p.room.utf8)
        return Keys(out: derive(s, salt: salt, info: "forkspace link v1 p2m"), inn: derive(s, salt: salt, info: "forkspace link v1 m2p"))
    }
    static func seal(_ key: SymmetricKey, _ body: Data) throws -> (n: String, c: String) {
        let box = try ChaChaPoly.seal(body, using: key)
        return (B64.enc(Data(box.nonce)), B64.enc(box.ciphertext + box.tag))
    }
    static func open(_ key: SymmetricKey, n: String, c: String) throws -> Data {
        guard let nonce = B64.dec(n), let all = B64.dec(c), all.count >= 16 else { throw CryptoKitError.incorrectParameterSize }
        let box = try ChaChaPoly.SealedBox(nonce: ChaChaPoly.Nonce(data: nonce), ciphertext: all.dropLast(16), tag: all.suffix(16))
        return try ChaChaPoly.open(box, using: key)
    }
}

enum Keychain {
    private static let account = "pairing"
    private static let service = "dev.forkspace.ios"
    static func load() -> Pairing? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account, kSecReturnData as String: true]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return try? JSONDecoder().decode(Pairing.self, from: d)
    }
    @discardableResult
    static func save(_ p: Pairing?) -> Bool {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        SecItemDelete(base as CFDictionary)
        guard let p, let d = try? JSONEncoder().encode(p) else { return true }
        var add = base
        add[kSecValueData as String] = d
        // Never leaves this phone: not in backups, not in iCloud Keychain.
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
}

// MARK: - What the Mac sends

struct Project: Codable, Identifiable, Hashable { let id: String; let name: String }

struct Agent: Codable, Identifiable, Hashable {
    let id: String
    let project: String
    let title: String
    /// needs, working, failed or ready
    let stage: String
    let at: Double
    let last: String
}

struct Item: Codable, Hashable {
    let k: String
    var text: String?
    var name: String?
    var what: String?
    var err: Bool?
    var open: Bool?
    var files: Int?
    var add: Int?
    var del: Int?
}

struct Pending: Codable, Hashable {
    let step: String
    let requestId: String
    let tool: String
    let what: String
    let why: String?
    let risk: String?
}

struct Detail: Codable {
    let agent: Agent
    let items: [Item]
    let pending: Pending?
    let queued: Int
}

struct Header: Decodable {
    let op: String?; let re: String?; let ok: Bool?; let note: String?; let error: String?
    /// For a new agent: its id (other replies carry a whole agent here, so it's read separately).
    var started: String?
}
private struct Snapshot: Decodable { let mac: String; let projects: [Project]; let agents: [Agent] }
private struct AgentsPush: Decodable { let agents: [Agent]; let gone: [String]; let projects: [Project]? }

// MARK: - The connection

@MainActor @Observable
final class Link {
    enum Status: Equatable { case offline, connecting, macAway, online }

    private(set) var pairing: Pairing?
    private(set) var status: Status = .offline
    private(set) var projects: [Project] = []
    private(set) var agents: [Agent] = []
    private(set) var detail: Detail?
    var toast: String?
    /// An agent to open (from a forkspace://agent?id= link).
    var openAgent: String?
    /// Set while a demo with sample agents is running (no Mac needed).
    private(set) var demo = false

    private var task: URLSessionWebSocketTask?
    private var keys: Crypto.Keys?
    private var watching: String?
    /// Commands not yet confirmed by the Mac. Sent again after a reconnect; the Mac runs each id once.
    private var outbox: [(id: String, body: [String: Any], done: (Header) -> Void)] = []
    private var retry = 0
    private var wantOnline = false

    init() {
        pairing = Keychain.load()
    }

    var paired: Bool { pairing != nil || demo }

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
        var sent = false
        while Date() < deadline {
            let msg = try await ws.receive()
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
               let h = try? JSONDecoder().decode(Header.self, from: body), h.op == "paired" {
                var done = p
                if let m = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["mac"] as? String { done.macName = m }
                if !Keychain.save(done) { toast = "Paired, but this phone couldn't save it. You'll need to pair again next time." }
                pairing = done
                demo = false
                connect()
                return
            }
        }
        throw LinkError.text("Your Mac didn't answer. Is Forkspace running?")
    }

    func unpair() {
        if pairing != nil { send(["op": "bye"]) { _ in } }
        let t = task
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { t?.cancel(with: .normalClosure, reason: nil) }
        task = nil
        Keychain.save(nil)
        pairing = nil
        demo = false
        reset()
    }

    func startDemo() {
        demo = true
        status = .online
        let d = Demo.make()
        projects = d.projects
        agents = d.agents
    }

    private func reset() {
        status = .offline
        projects = []
        agents = []
        detail = nil
        outbox = []
        keys = nil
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

    /// Leaving the app: close the socket. The Mac keeps working; we catch up on return.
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
            Task { @MainActor in
                guard let self else { return }
                switch result {
                case .failure:
                    self.dropped(t)
                case let .success(msg):
                    if case let .string(s) = msg { self.handle(Data(s.utf8)) }
                    self.receive(t)
                }
            }
        }
    }

    private func handle(_ raw: Data) {
        guard let obj = try? JSONSerialization.jsonObject(with: raw) as? [String: Any] else { return }
        if obj["t"] as? String == "mac" {
            if obj["on"] as? Bool == true {
                status = .online
                retry = 0
                hello()
            } else {
                status = .macAway
            }
            return
        }
        if let err = obj["err"] as? String {
            if err == "unknown-device" {
                toast = "This Mac removed this phone. Pair again."
                Keychain.save(nil)
                pairing = nil
                task?.cancel(with: .normalClosure, reason: nil)
                task = nil
                reset()
            }
            return
        }
        guard let keys, let n = obj["n"] as? String, let c = obj["c"] as? String, let body = try? Crypto.open(keys.inn, n: n, c: c) else { return }
        guard let h = try? JSONDecoder().decode(Header.self, from: body) else { return }
        switch h.op {
        case "ack":
            if let i = outbox.firstIndex(where: { $0.id == h.re }) {
                let item = outbox.remove(at: i)
                var hh = h
                hh.started = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["agent"] as? String
                item.done(hh)
            }
            if let snap = try? JSONDecoder().decode(Snapshot.self, from: body) {
                apply(snap)
            } else if let d = try? JSONDecoder().decode(Detail.self, from: body), d.agent.id == watching {
                detail = d
            }
        case "agents":
            if let push = try? JSONDecoder().decode(AgentsPush.self, from: body) {
                var byId = Dictionary(uniqueKeysWithValues: agents.map { ($0.id, $0) })
                for a in push.agents { byId[a.id] = a }
                for g in push.gone { byId[g] = nil }
                agents = byId.values.sorted(by: Self.order)
                if let p = push.projects { projects = p }
            }
        case "detail":
            if let d = try? JSONDecoder().decode(Detail.self, from: body), d.agent.id == watching { detail = d }
        default:
            break
        }
    }

    private func apply(_ s: Snapshot) {
        projects = s.projects
        agents = s.agents.sorted(by: Self.order)
        if var p = pairing, p.macName != s.mac {
            p.macName = s.mac
            pairing = p
            Keychain.save(p)
        }
    }

    static func order(_ a: Agent, _ b: Agent) -> Bool {
        let rank = ["needs": 0, "failed": 1, "working": 2, "ready": 3]
        let ra = rank[a.stage] ?? 4, rb = rank[b.stage] ?? 4
        return ra != rb ? ra < rb : a.at > b.at
    }

    private func hello() {
        outbox.removeAll { ["hello", "watch", "unwatch"].contains($0.body["op"] as? String ?? "") }
        send(["op": "hello"]) { _ in }
        if let w = watching { send(["op": "watch", "agent": w]) { _ in } }
        // Anything still unconfirmed from before goes again, with the same id.
        for item in outbox where !["hello", "watch"].contains(item.body["op"] as? String ?? "") { transmit(item.id, item.body) }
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

    private func send(_ body: [String: Any], done: @escaping (Header) -> Void) {
        let id = UUID().uuidString
        outbox.append((id, body, done))
        transmit(id, body)
    }

    /// A command that reports back in a toast.
    private func act(_ body: [String: Any], then: ((Header) -> Void)? = nil) {
        if demo {
            toast = Demo.act(body, link: self)
            return
        }
        if status != .online { toast = "Sends when your Mac is back." }
        send(body) { [weak self] h in
            self?.toast = h.ok == true ? (h.note ?? "Done.") : (h.error ?? "That didn't work.")
            then?(h)
        }
    }

    // MARK: what you can do

    func watch(_ agent: String?) {
        watching = agent
        detail = nil
        if demo {
            if let agent { detail = Demo.detail(agent, agents: agents) }
            return
        }
        if let agent { send(["op": "watch", "agent": agent]) { _ in } } else { send(["op": "unwatch"]) { _ in } }
    }

    func reply(_ agent: String, _ text: String) { act(["op": "send", "agent": agent, "text": text]) }
    func stop(_ agent: String) { act(["op": "stop", "agent": agent]) }
    func markDone(_ agent: String) { act(["op": "done", "agent": agent]) }
    func answer(_ agent: String, _ p: Pending, allow: Bool, note: String = "") {
        act(["op": "answer", "agent": agent, "step": p.step, "requestId": p.requestId, "decision": allow ? "allow" : "deny", "text": note])
    }
    func start(project: String, text: String, opened: @escaping (String) -> Void) {
        act(["op": "new", "project": project, "text": text]) { h in
            if let a = h.started { opened(a) }
        }
    }

    // Demo plumbing.
    func demoSet(agents: [Agent], detail: Detail?) {
        self.agents = agents.sorted(by: Self.order)
        if let detail { self.detail = detail }
    }
}

enum LinkError: LocalizedError {
    case text(String)
    var errorDescription: String? { if case let .text(s) = self { return s }; return nil }
}
