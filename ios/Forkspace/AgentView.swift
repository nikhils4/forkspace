import SwiftUI

struct AgentView: View {
    @Environment(Link.self) private var link
    let agentId: String
    @State private var text = ""
    @State private var confirmStop = false
    @FocusState private var typing: Bool

    private var agent: Agent? { link.detail?.agent ?? link.agents.first { $0.id == agentId } }

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if let d = link.detail, d.agent.id == agentId {
                        ForEach(Array(d.items.enumerated()), id: \.offset) { _, item in ItemView(item: item) }
                        if d.queued > 0 {
                            Label("\(d.queued) message\(d.queued == 1 ? "" : "s") waiting to run next", systemImage: "clock")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        if agent?.stage == "working" {
                            HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Working").font(.footnote).foregroundStyle(.secondary) }
                        }
                    } else {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: link.detail?.items.count) { _, _ in withAnimation { scroll.scrollTo("end", anchor: .bottom) } }
            .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { scroll.scrollTo("end", anchor: .bottom) } }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 0) {
                if let p = link.detail?.pending, link.detail?.agent.id == agentId { ApprovalCard(agentId: agentId, pending: p) }
                composer
            }
            .background(.bar)
        }
        .navigationTitle(agent?.title ?? "Agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    if agent?.stage == "working" || agent?.stage == "needs" {
                        Button("Stop", systemImage: "stop.circle", role: .destructive) { confirmStop = true }
                    }
                    Button("Mark done", systemImage: "checkmark.circle") { link.markDone(agentId) }
                } label: { Image(systemName: "ellipsis.circle") }
            }
        }
        .confirmationDialog("Stop this agent?", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop", role: .destructive) { link.stop(agentId) }
        } message: {
            Text("It stops where it is. You can reply later to carry on.")
        }
        .onAppear { link.watch(agentId) }
        .onDisappear { link.watch(nil) }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(agent?.stage == "working" ? "Tell it something while it works" : "Reply", text: $text, axis: .vertical)
                .lineLimit(1...6)
                .focused($typing)
                .padding(.horizontal, 14).padding(.vertical, 9)
                .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 20))
            Button {
                let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !t.isEmpty else { return }
                text = ""
                link.reply(agentId, t)
            } label: {
                Image(systemName: "arrow.up.circle.fill").font(.system(size: 32))
            }
            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }
}

struct ApprovalCard: View {
    @Environment(Link.self) private var link
    let agentId: String
    let pending: Pending
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Wants to use \(pending.tool)", systemImage: "hand.raised.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.orange)
            Text(pending.what)
                .font(.system(.footnote, design: .monospaced))
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.black.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                .textSelection(.enabled)
            if let why = pending.why { Text(why).font(.footnote).foregroundStyle(.secondary) }
            if let risk = pending.risk { Text(risk).font(.footnote).foregroundStyle(.secondary) }
            HStack(spacing: 10) {
                Button(role: .destructive) { decide(false) } label: { Text("Deny").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                Button { decide(true) } label: { Text("Allow").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
            }
            .disabled(busy)
            .controlSize(.large)
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 14).fill(.orange.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.orange.opacity(0.35)))
        .padding(.horizontal, 12)
        .padding(.top, 10)
    }

    private func decide(_ allow: Bool) {
        busy = true
        Task {
            let ok = allow ? await confirmOwner("Allow \(pending.tool) on your Mac") : true
            if ok { link.answer(agentId, pending, allow: allow) }
            busy = false
        }
    }
}

struct ItemView: View {
    let item: Item
    var body: some View {
        switch item.k {
        case "you":
            Text(item.text ?? "")
                .font(.callout)
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(.tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.leading, 40)
                .padding(.top, 6)
        case "said":
            Text(markdown(item.text ?? ""))
                .font(.callout)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        case "tool":
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: icon).font(.caption2).foregroundStyle(item.err == true ? .red : .secondary).frame(width: 14)
                Text(item.name ?? "").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(item.what ?? "").font(.system(.caption, design: .monospaced)).foregroundStyle(item.err == true ? .red : .secondary).lineLimit(2)
                if item.open == true { ProgressView().controlSize(.mini) }
            }
        case "error":
            Label(item.text ?? "Failed", systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(.red)
        case "changed":
            HStack(spacing: 6) {
                Image(systemName: "doc.on.doc").font(.caption2)
                Text("\(item.files ?? 0) file\(item.files == 1 ? "" : "s") changed").font(.caption)
                Text("+\(item.add ?? 0)").font(.caption.monospacedDigit()).foregroundStyle(.green)
                Text("−\(item.del ?? 0)").font(.caption.monospacedDigit()).foregroundStyle(.red)
            }
            .foregroundStyle(.secondary)
        default:
            EmptyView()
        }
    }

    private var icon: String {
        switch item.name {
        case "Bash": "terminal"
        case "Read": "doc.text"
        case "Edit", "MultiEdit", "Write", "NotebookEdit": "pencil"
        case "Grep", "Glob": "magnifyingglass"
        case "WebFetch", "WebSearch": "globe"
        case "Task", "Agent": "person.2"
        default: "wrench.and.screwdriver"
        }
    }

    private func markdown(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}
