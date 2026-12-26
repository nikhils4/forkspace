import SwiftUI

/// Messages on their way to the Mac. The box is empty the moment you send, so this is where the words
/// show until the chat has them. Link keeps the message itself (on disk too), and hands it back in
/// `unsent` when the Mac says no. Words are never put back in the box by themselves.
@MainActor @Observable final class Sending {
    static let shared = Sending()

    struct Msg: Identifiable {
        let id = UUID()
        /// The agent it's for. A new agent has none until the Mac has made it.
        var agent: String?
        var project = ""
        var team = false
        let text: String
        let files: [Attachment]
        var branch: String?
        /// The Mac it went to: with two paired, each home shows only its own.
        var room: String?
        /// Same words already in the chat before this one was sent.
        var before = 0
        var sent = false
    }

    private(set) var list: [Msg] = []

    func to(_ agent: String, _ detail: Detail?) -> [Msg] {
        list.filter { m in
            guard m.agent == agent else { return false }
            guard let detail else { return true }
            if let b = m.branch, let now = detail.branch, b != now { return false }
            return Self.count(m.text, detail) <= m.before
        }
    }

    func msg(_ id: UUID) -> Msg? { list.first { $0.id == id } }
    var starting: [Msg] { list.filter { $0.agent == nil } }

    func reply(_ agent: String, _ text: String, _ files: [Attachment], plan: Bool = false, detail: Detail?, link: Link) {
        var m = Msg(agent: agent, text: text, files: files)
        m.branch = detail?.branch
        m.before = detail.map { Self.count(text, $0) } ?? 0
        list.append(m)
        let id = m.id
        link.reply(agent, text, files: files, plan: plan, keep: true, failed: { [weak self] in self?.drop(id) }) { [weak self] in
            link.toast = nil
            self?.arrived(id)
        }
        // Its bubble already says it's waiting.
        if link.status != .online, !link.demo { link.toast = nil }
    }

    func start(project: String, _ text: String, _ files: [Attachment], team: Bool, also: [String] = [], plan: Bool = false, link: Link) -> UUID {
        var m = Msg(agent: nil, project: project, team: team, text: text, files: files)
        m.room = link.room
        list.append(m)
        let id = m.id
        link.start(project: project, text: text, team: team, also: also, plan: plan, files: files, keep: true, failed: { [weak self] in self?.drop(id) }) { [weak self] a in
            link.toast = nil
            self?.edit(id) { $0.agent = a }
            self?.arrived(id)
        }
        if link.status != .online, !link.demo { link.toast = nil }
        return id
    }

    private func drop(_ id: UUID) { list.removeAll { $0.id == id } }
    private func edit(_ id: UUID, _ f: (inout Msg) -> Void) {
        if let i = list.firstIndex(where: { $0.id == id }) { f(&list[i]) }
    }

    /// The Mac has it. It leaves as soon as the chat shows it, or after a moment if the chat words it differently.
    private func arrived(_ id: UUID) {
        edit(id) { $0.sent = true }
        Task {
            try? await Task.sleep(for: .seconds(6))
            drop(id)
        }
    }

    private static func count(_ text: String, _ d: Detail) -> Int {
        let t = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160))
        guard !t.isEmpty else { return 0 }
        return d.steps.reduce(0) { n, s in
            n + (s.prompt.contains(t) ? 1 : 0) + s.items.filter { $0.k == "you" && $0.text?.contains(t) == true }.count
        } + d.queued.filter { $0.text.contains(t) }.count
    }
}

/// Under the chat: what's on its way to it, and what didn't go.
struct ChatTail: View {
    @Environment(Link.self) private var link
    let agent: String
    let detail: Detail?
    let edit: (Unsent) -> Void

    static func count(_ agent: String, _ detail: Detail?, _ link: Link) -> Int {
        Sending.shared.to(agent, detail).count + kept(agent, detail, link).count + failed(agent, detail, link).count
    }
    /// From an earlier launch: still waiting for the Mac.
    private static func kept(_ agent: String, _ detail: Detail?, _ link: Link) -> [Outgoing] {
        let mine = Sending.shared.list
        return link.outgoing(agent).filter { o in here(o.branch, detail) && !mine.contains { $0.agent == agent && $0.text == o.text } }
    }
    private static func failed(_ agent: String, _ detail: Detail?, _ link: Link) -> [Unsent] {
        link.unsent.filter { $0.op == "send" && $0.agent == agent && here($0.branch, detail) }
    }
    private static func here(_ b: String?, _ d: Detail?) -> Bool { b == nil || d?.branch == nil || b == d?.branch }

    var body: some View {
        let failed = Self.failed(agent, detail, link)
        ForEach(Sending.shared.to(agent, detail).filter { m in !failed.contains { $0.text == m.text } }) { SentBubble(text: $0.text, files: $0.files, sent: $0.sent) }
        ForEach(Self.kept(agent, detail, link)) { SentBubble(text: $0.text, files: $0.files) }
        ForEach(failed) { u in UnsentBubble(u: u) { edit(u) } }
    }
}

struct SentBubble: View {
    @Environment(Link.self) private var link
    let text: String
    let files: [Attachment]
    var sent = false

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if !text.isEmpty { YouBubble(text: text).opacity(0.75) }
            FileLine(files: files)
            Text(sent ? "Sent" : link.demo || link.status == .online ? "Sending…" : "Sends when \(Machine.your) is back").font(.fs(.caption2)).foregroundStyle(Color.fsDim)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }
}

private struct FileLine: View {
    let files: [Attachment]
    var body: some View {
        if !files.isEmpty {
            Label(files.count == 1 ? files[0].name : "\(files.count) files", systemImage: "paperclip").font(.fs(.caption)).foregroundStyle(Color.fsDim)
        }
    }
}

extension Unsent {
    /// Why it's back with you.
    var reason: String {
        if let error { return error }
        return tried ? "\(Machine.Your) never confirmed it, so it may have it already. Check before you send it again." : "It waited more than a day, so it wasn't sent."
    }
}

/// A message that didn't go: why, and what you can do with it.
struct UnsentBubble: View {
    @Environment(Link.self) private var link
    let u: Unsent
    let edit: () -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if !u.text.isEmpty { YouBubble(text: u.text) }
            FileLine(files: u.files)
            Text("Not sent. \(u.reason)").font(.fs(.caption)).foregroundStyle(Color.fsDel).multilineTextAlignment(.trailing)
            HStack(spacing: 8) {
                chip("Delete", "trash") { link.dismiss(u) }
                chip("Edit", "pencil", edit)
                chip("Send again", "arrow.clockwise") { link.resend(u) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private func chip(_ t: String, _ icon: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Label(t, systemImage: icon).font(.fs(.footnote).weight(.medium)).lineLimit(1)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Color.fsRaised, in: Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// The page of an agent that is still being made: your words at once, then the agent itself in its place.
struct StartingView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    let id: UUID
    /// What was asked, for when the Mac says no and it's no longer on its way.
    @State private var asked: Sending.Msg?

    var body: some View {
        let m = Sending.shared.msg(id)
        let back = m == nil ? link.unsent.last { $0.op == "new" && $0.text == asked?.text } : nil
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let m {
                    SentBubble(text: m.text, files: m.files, sent: m.sent)
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text(link.demo || link.status == .online ? "Getting a copy of the code ready…" : "It starts when \(Machine.your) is back. You can leave this page.")
                            .font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                    }
                } else if let back {
                    UnsentBubble(u: back) { dismiss(); router.edit(back, link) }
                } else if asked != nil {
                    Text("It's no longer waiting here. Look in the list of agents.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
            }
            .padding(16)
        }
        .background(Color.fsPage)
        .navigationTitle(link.project(asked?.project ?? "")?.name ?? "New agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .fsBars()
        .onAppear { if asked == nil { asked = m } }
        .onChange(of: m?.agent, initial: true) { _, a in if let a { router.started(id, a) } }
    }
}
