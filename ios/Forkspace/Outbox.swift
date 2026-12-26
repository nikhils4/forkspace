import Foundation

// What this phone keeps on disk for each Mac: commands that haven't reached it, and the last things it
// showed, so the app opens on them at once. Never in a backup, and gone when the Mac is unpaired.

/// A command that hasn't been confirmed by the Mac.
struct OutItem {
    let id: String
    let body: [String: Any]
    /// When you did it.
    let made: Date
    /// It went out at least once, so the Mac may have done it: it only goes again under the same id.
    var tried = false
    /// Nil for one kept from an earlier launch: the screen that sent it is gone.
    let done: ((Reply) -> Void)?

    var op: String { body["op"] as? String ?? "" }
    /// Kept on disk until the Mac confirms it. Not a whole to-do list (a Mac before 0.177 takes only that): an old one would undo newer changes there.
    var lasts: Bool { Outbox.lasts(op) && !(op == "project" && (body["patch"] as? [String: Any])?["todos"] != nil) }
    /// How long it waits for the Mac before it's handed back.
    var age: TimeInterval { lasts ? 24 * 3600 : 10 * 60 }

    var dict: [String: Any] { ["id": id, "body": body, "made": made.timeIntervalSince1970, "tried": tried] }
    init(id: String, body: [String: Any], made: Date = Date(), tried: Bool = false, done: ((Reply) -> Void)? = nil) {
        self.id = id; self.body = body; self.made = made; self.tried = tried; self.done = done
    }
    init?(_ o: [String: Any]) {
        guard let id = o["id"] as? String, let body = o["body"] as? [String: Any], let made = o["made"] as? Double else { return nil }
        self.init(id: id, body: body, made: Date(timeIntervalSince1970: made), tried: o["tried"] as? Bool ?? false)
    }
}

enum Outbox {
    /// Only looking, or about this connection: asked again when it matters.
    static let reads: Set<String> = ["hello", "watch", "unwatch", "peek", "diff", "models", "explain", "shot", "history", "update", "attach", "mentions", "weatherFind", "weatherGet"]
    /// These make sense only now. An old Stop would stop newer work, an old command would surprise you.
    static let now: Set<String> = ["stop", "run", "interrupt", "bye", "clockAdd", "clockPause", "clockSnooze"]
    static func lasts(_ op: String) -> Bool { !reads.contains(op) && !now.contains(op) }
}

/// Something you did that never reached the Mac, or that it refused. You decide: send it again or let it go.
struct Unsent: Identifiable, Hashable {
    let id: String
    /// send, new, answer, project...
    let op: String
    let agent: String?
    let project: String?
    /// The chat it was written in.
    let branch: String?
    /// Your words, when there are any.
    let text: String
    let files: [Attachment]
    let at: Date
    /// The Mac may have done it already: the answer never came back.
    let tried: Bool
    /// Why the Mac said no. Nil: it waited more than a day.
    let error: String?

    /// What it was: "Reply", "New agent", "Answer"...
    var title: String {
        switch op {
        case "send": "Reply"
        case "new": "New agent"
        case "answer", "asideAnswer": "Answer"
        case "project": "Change to your to-dos or settings"
        case "branch": "New branch"
        case "pr", "askPr": "Pull request"
        case "save": "Note for \(Machine.your)"
        case "memo": "Your note"
        case "rename": "New name"
        case "keep": "Keep the work"
        case "done": "Mark done"
        case "discard": "Discard"
        case "forget": "Delete for good"
        case "challenge": "Adversarial review"
        case "aside": "Side question"
        case "saveRepeat", "runRepeat", "deleteRepeat": "Repeating task"
        case "team": "Team mode"
        case "build": "Build the plan"
        case "review": "The review"
        case "clockStop", "weatherSet": "Timers and weather"
        default: "Something you did"
        }
    }
}

/// A message waiting to reach the Mac, to show under the chat it's for.
struct Outgoing: Identifiable, Hashable {
    let id: String
    let text: String
    let files: [Attachment]
    let at: Date
    let branch: String?
}

/// One Mac's folder on this phone.
final class MacDisk: @unchecked Sendable {
    private let dir: URL
    private let pages: URL
    /// Everything here reads and writes on this queue, off the main thread and in order.
    private static let queue = DispatchQueue(label: "forkspace.disk", qos: .userInitiated)
    /// Most pages kept.
    private static let most = 24

    init(room: String) {
        let base = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? FileManager.default.temporaryDirectory
        dir = base.appendingPathComponent("macs", isDirectory: true).appendingPathComponent(Self.safe(room), isDirectory: true)
        pages = dir.appendingPathComponent("pages", isDirectory: true)
    }

    private static func safe(_ s: String) -> String { String(s.map { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") ? $0 : "." }.prefix(120)) }

    private func make() {
        try? FileManager.default.createDirectory(at: pages, withIntermediateDirectories: true)
        var d = dir
        var v = URLResourceValues()
        v.isExcludedFromBackup = true
        try? d.setResourceValues(v)
    }

    // MARK: the outbox

    /// What an earlier launch couldn't send. Nil: the file is there but can't be read yet (the phone
    /// hasn't been unlocked since it started), so it must not be written over.
    func loadOutbox(_ done: @escaping @MainActor ([OutItem], [[String: Any]]) -> Void, failed: @escaping @MainActor () -> Void) {
        Self.queue.async { [self] in
            let url = dir.appendingPathComponent("outbox.json")
            guard FileManager.default.fileExists(atPath: url.path) else { return Self.main { done([], []) } }
            guard let d = try? Data(contentsOf: url) else { return Self.main { failed() } }
            let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] ?? [:]
            let items = (o["items"] as? [[String: Any]] ?? []).compactMap(OutItem.init)
            let unsent = o["unsent"] as? [[String: Any]] ?? []
            Self.main { done(items, unsent) }
        }
    }

    func saveOutbox(_ items: [[String: Any]], unsent: [[String: Any]]) {
        let o: [String: Any] = ["items": items, "unsent": unsent]
        guard let d = try? JSONSerialization.data(withJSONObject: o) else { return }
        Self.queue.async { [self] in
            make()
            // Readable after the first unlock, like the pairing: a command must never be lost to a locked phone.
            try? d.write(to: dir.appendingPathComponent("outbox.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }

    // MARK: what it last showed (readable only while the phone is unlocked)

    private struct Kept<T: Codable>: Codable { let at: Date; let v: T }

    private func read<T: Codable>(_ url: URL, _: T.Type) -> (T, Date)? {
        guard let d = try? Data(contentsOf: url), let k = try? JSONDecoder().decode(Kept<T>.self, from: d) else { return nil }
        return (k.v, k.at)
    }
    private func write<T: Codable>(_ v: T, _ at: Date, _ url: URL) {
        guard let d = try? JSONEncoder().encode(Kept(at: at, v: v)) else { return }
        make()
        try? d.write(to: url, options: [.atomic, .completeFileProtection])
    }

    func loadSnapshot(_ done: @escaping @MainActor (Snapshot, Date) -> Void) {
        Self.queue.async { [self] in
            guard let (s, at) = read(dir.appendingPathComponent("home.json"), Snapshot.self) else { return }
            Self.main { done(s, at) }
        }
    }
    func saveSnapshot(_ s: Snapshot, at: Date) {
        Self.queue.async { [self] in write(s, at, dir.appendingPathComponent("home.json")) }
    }

    private func file(_ agent: String, _ branch: String?) -> URL { pages.appendingPathComponent("\(Self.safe(agent))~\(Self.safe(branch ?? "")).json") }

    func loadPage(_ agent: String, _ branch: String?, _ done: @escaping @MainActor (Detail, Date) -> Void) {
        Self.queue.async { [self] in
            guard let (p, at) = read(file(agent, branch), Detail.self) else { return }
            Self.main { done(p, at) }
        }
    }
    func savePage(_ p: Detail, _ branch: String?, at: Date) {
        Self.queue.async { [self] in
            write(p, at, file(p.agent.id, branch))
            let all = (try? FileManager.default.contentsOfDirectory(at: pages, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
            guard all.count > Self.most else { return }
            let age = { (u: URL) in (try? u.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast }
            for u in all.map({ ($0, age($0)) }).sorted(by: { $0.1 > $1.1 }).dropFirst(Self.most) { try? FileManager.default.removeItem(at: u.0) }
        }
    }
    /// An agent deleted on the Mac leaves this phone too.
    func dropPages(of agents: [String]) {
        guard !agents.isEmpty else { return }
        Self.queue.async { [self] in
            for u in (try? FileManager.default.contentsOfDirectory(at: pages, includingPropertiesForKeys: nil)) ?? [] where agents.contains(where: { u.lastPathComponent.hasPrefix("\(Self.safe($0))~") }) {
                try? FileManager.default.removeItem(at: u)
            }
        }
    }
    /// Show code went off: pages from before can hold code.
    func dropPages() { Self.queue.async { [self] in try? FileManager.default.removeItem(at: pages) } }
    /// Unpaired: nothing of this Mac stays.
    func dropAll() { Self.queue.async { [self] in try? FileManager.default.removeItem(at: dir) } }

    private static func main(_ f: @escaping @MainActor () -> Void) { Task { @MainActor in f() } }
}
