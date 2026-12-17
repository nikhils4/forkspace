import SwiftUI

/// Messages on their way to the Mac. The box is empty the moment you send, so this is where the words
/// live until the Mac has them: shown in the chat at once, and kept with a way to send them again if
/// the Mac says no. They are never put back in the box by themselves.
@MainActor @Observable final class Outgoing {
    static let shared = Outgoing()

    struct Msg: Identifiable {
        let id = UUID()
        /// The agent it's for. A new agent has none until the Mac has made it.
        var agent: String?
        var project = ""
        var team = false
        let text: String
        let files: [Attachment]
        var branch: String?
        let at = Date()
        /// Same words already in the chat before this one was sent.
        var before = 0
        var sent = false
        var failed: String?
    }

    var list: [Msg] = []

    func to(_ agent: String, _ detail: Detail?) -> [Msg] {
        list.filter { m in
            guard m.agent == agent else { return false }
            if m.failed != nil { return m.branch == nil || detail?.branch == nil || m.branch == detail?.branch }
            guard let detail else { return true }
            if let b = m.branch, let now = detail.branch, b != now { return false }
            return Self.count(m.text, detail) <= m.before
        }
    }

    func msg(_ id: UUID) -> Msg? { list.first { $0.id == id } }
    var starting: [Msg] { list.filter { $0.agent == nil } }

    func reply(_ agent: String, _ text: String, _ files: [Attachment], detail: Detail?, link: Link) {
        var m = Msg(agent: agent, text: text, files: files)
        m.branch = detail?.branch
        m.before = detail.map { Self.count(text, $0) } ?? 0
        list.append(m)
        go(m.id, link)
    }

    func start(project: String, _ text: String, _ files: [Attachment], team: Bool, link: Link) -> UUID {
        let m = Msg(agent: nil, project: project, team: team, text: text, files: files)
        list.append(m)
        go(m.id, link)
        return m.id
    }

    func again(_ id: UUID, link: Link) {
        edit(id) { $0.failed = nil }
        go(id, link)
    }

    func drop(_ id: UUID) { withAnimation(.easeOut(duration: 0.2)) { list.removeAll { $0.id == id } } }

    private func edit(_ id: UUID, _ f: (inout Msg) -> Void) {
        if let i = list.firstIndex(where: { $0.id == id }) { f(&list[i]) }
    }

    private func go(_ id: UUID, _ link: Link) {
        guard let m = msg(id) else { return }
        let failed = { [weak self] in
            guard let self else { return }
            let why = link.toastError ? link.toast : nil
            edit(id) { $0.failed = why ?? "Your Mac didn't take it." }
            link.toast = nil
        }
        if let a = m.agent {
            link.reply(a, m.text, files: m.files, failed: failed) { [weak self] in link.toast = nil; self?.arrived(id) }
        } else {
            link.start(project: m.project, text: m.text, team: m.team, files: m.files, failed: failed) { [weak self] a in
                link.toast = nil
                self?.edit(id) { $0.agent = a }
                self?.arrived(id)
            }
        }
    }

    /// The Mac has it. It leaves as soon as the chat shows it, or after a moment if the chat words it differently.
    private func arrived(_ id: UUID) {
        edit(id) { $0.sent = true }
        Task {
            try? await Task.sleep(for: .seconds(6))
            list.removeAll { $0.id == id }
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

/// A message on its way, in the chat where it will stay.
struct OutgoingBubble: View {
    @Environment(Link.self) private var link
    let msg: Outgoing.Msg
    /// Put the words back in a box to change them.
    var edit: (Outgoing.Msg) -> Void

    private var state: String {
        msg.sent ? "Sent" : link.demo || link.status == .online ? "Sending…" : "Sends when your Mac is back"
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if !msg.text.isEmpty { YouBubble(text: msg.text).opacity(msg.failed == nil ? 0.75 : 1) }
            if !msg.files.isEmpty {
                Label(msg.files.count == 1 ? msg.files[0].name : "\(msg.files.count) files", systemImage: "paperclip").font(.fs(.caption)).foregroundStyle(Color.fsDim)
            }
            if let why = msg.failed {
                Text("Not sent. \(why)").font(.fs(.caption)).foregroundStyle(Color.fsDel).multilineTextAlignment(.trailing)
                HStack(spacing: 8) {
                    chip("Delete", "trash") { Outgoing.shared.drop(msg.id) }
                    chip("Edit", "pencil") { edit(msg) }
                    chip("Send again", "arrow.clockwise") { Outgoing.shared.again(msg.id, link: link) }
                }
            } else {
                Text(state).font(.fs(.caption2)).foregroundStyle(Color.fsDim)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .transition(.move(edge: .bottom).combined(with: .opacity))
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

    var body: some View {
        let m = Outgoing.shared.msg(id)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let m {
                    OutgoingBubble(msg: m) { m in
                        Outgoing.shared.drop(m.id)
                        Drafts.set(NewAgentView.draft, m.text)
                        dismiss()
                        router.compose = ComposeRequest(project: m.project, team: m.team)
                    }
                    if m.failed == nil {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text(link.demo || link.status == .online ? "Getting a copy of the code ready…" : "It starts when your Mac is back. You can leave this page.")
                                .font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                        }
                    }
                }
            }
            .padding(16)
        }
        .background(Color.fsPage)
        .navigationTitle(link.project(m?.project ?? "")?.name ?? "New agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .fsBars()
        .onChange(of: m?.agent, initial: true) { _, a in if let a { router.started(id, a) } }
    }
}
