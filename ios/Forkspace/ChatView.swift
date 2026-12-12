import SwiftUI

/// The conversation: each step is what you asked, then what it said and did.
struct ChatList: View {
    @Environment(Link.self) private var link
    let id: String
    let detail: Detail?
    /// Ask about picked text (a side question) or quote it in your reply.
    var onAsk: ((AskTarget) -> Void)?
    var onQuote: ((String) -> Void)?

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if let detail {
                        if let n = detail.earlier, n > 0 {
                            Text("\(n) earlier step\(n == 1 ? "" : "s") on your Mac").font(.caption).foregroundStyle(.tertiary).frame(maxWidth: .infinity)
                        }
                        ForEach(detail.steps) { s in StepView(agent: id, step: s, onAsk: onAsk, onQuote: onQuote) }
                        Color.clear.frame(height: 1).id("end")
                    } else {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
            }
            .scrollDismissesKeyboard(.interactively)
            .defaultScrollAnchor(.bottom)
            .onChange(of: detail?.steps.last?.items.count) { _, _ in
                withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("end", anchor: .bottom) }
            }
        }
    }
}

struct StepView: View {
    @Environment(Router.self) private var router
    let agent: String
    let step: Step
    var onAsk: ((AskTarget) -> Void)?
    var onQuote: ((String) -> Void)?

    private var actions: SelectionActions? {
        guard let onAsk, let onQuote else { return nil }
        let id = step.id
        return SelectionActions(ask: { onAsk(AskTarget(step: id, quote: $0)) }, quote: onQuote)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !step.prompt.isEmpty && step.role != "fix" && step.role != "build" {
                HStack {
                    Spacer(minLength: 40)
                    Text(Markdown.inline(step.prompt))
                        .font(.subheadline)
                        .textSelection(.enabled)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
            } else if let role = step.role {
                Chip(text: role == "brief" ? "Team: writing the brief" : role == "build" ? "Team: building" : role == "fix" ? "Team: fixing findings" : "Team", icon: "person.3.fill", color: .purple)
            }
            ForEach(Array(step.items.enumerated()), id: \.offset) { _, it in ItemView(item: it) }
                .environment(\.selectionActions, actions)
            if let onAsk { AsideMarks(step: step, open: onAsk) }
            if step.status == "running" {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("Working…").font(.footnote).foregroundStyle(.secondary)
                }
            }
            if let e = step.error {
                Label(e, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(.red)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.red.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            }
            footer
        }
    }

    @ViewBuilder
    private var footer: some View {
        let bits = [Fmt.dur(step.ms), Fmt.cost(step.cost)].compactMap { $0 }
        if step.status != "running" && (!bits.isEmpty || step.diff != nil) {
            HStack(spacing: 10) {
                if !bits.isEmpty { Text(bits.joined(separator: " · ")).font(.caption2).foregroundStyle(.tertiary) }
                Spacer()
                if let d = step.diff {
                    Button { router.open(.diff(agent: agent, step: step.id, title: "This step")) } label: {
                        HStack(spacing: 4) {
                            DiffChip(add: d.add, del: d.del, files: d.files)
                            Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

struct ItemView: View {
    let item: Item
    @State private var open = false

    var body: some View {
        switch item.k {
        case "said":
            Markdown(text: item.text ?? "").font(.body)
        case "you":
            HStack {
                Spacer(minLength: 40)
                Text(item.text ?? "").font(.subheadline)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            }
        case "think":
            DisclosureGroup(isExpanded: $open) {
                Text(item.text ?? "").font(.footnote).foregroundStyle(.secondary).padding(.top, 4).textSelection(.enabled)
            } label: {
                Label("Thinking", systemImage: "brain").font(.footnote).foregroundStyle(.secondary)
            }
            .tint(.secondary)
        case "changed":
            DiffChip(add: item.add ?? 0, del: item.del ?? 0, files: item.files)
        default:
            if let sub = item.sub { SubAgentView(item: item, sub: sub) } else { tool }
        }
    }

    private var hasMore: Bool { item.out != nil || item.edit != nil }

    private var tool: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { if hasMore { withAnimation(.snappy) { open.toggle() } } } label: {
                HStack(spacing: 8) {
                    Image(systemName: Self.icon(item.name ?? ""))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(item.err == true ? .red : .secondary)
                        .frame(width: 18)
                    Text(item.name ?? "Tool").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    Text(item.what ?? "").font(.caption.monospaced()).lineLimit(open ? nil : 1).foregroundStyle(.primary)
                    Spacer(minLength: 0)
                    if item.open == true { ProgressView().controlSize(.mini) }
                    if hasMore { Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption2).foregroundStyle(.tertiary) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                if let e = item.edit { EditView(edit: e) }
                if let o = item.out, !o.isEmpty { CodeBlock(code: o, lang: "output", maxHeight: 260) }
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    static func icon(_ name: String) -> String {
        switch name {
        case "Bash": "terminal"
        case "Read": "doc.text"
        case "Edit", "MultiEdit": "pencil"
        case "Write": "doc.badge.plus"
        case "Grep", "Glob": "magnifyingglass"
        case "WebFetch", "WebSearch": "globe"
        case "TodoWrite": "checklist"
        case "Task", "Agent": "person.2"
        default: "wrench.and.screwdriver"
        }
    }
}

struct EditView: View {
    let edit: Edit
    var body: some View {
        ScrollView(.vertical) { HScroll {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(edit.old.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, l in
                    if !edit.old.isEmpty { line("-", String(l), .red) }
                }
                ForEach(Array(edit.new.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, l in
                    line("+", String(l), .green)
                }
            }
            .padding(.vertical, 6)
        } }
        .frame(maxHeight: 260)
        .fixedSize(horizontal: false, vertical: true)
        .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 8))
    }

    private func line(_ mark: String, _ text: String, _ color: Color) -> some View {
        Text("\(mark) \(text)")
            .font(.system(.caption, design: .monospaced))
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(color.opacity(0.1))
    }
}

struct SubAgentView: View {
    let item: Item
    let sub: SubAgent
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "person.2.fill").font(.caption).foregroundStyle(.purple)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.what?.isEmpty == false ? item.what! : "Sub-agent").font(.footnote.weight(.semibold)).lineLimit(1)
                        Text(status).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer()
                    if sub.state == "running" { ProgressView().controlSize(.mini) }
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption2).foregroundStyle(.tertiary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                if let t = sub.task { Text(t).font(.caption).foregroundStyle(.secondary) }
                if let r = sub.report { Markdown(text: r).font(.footnote) }
            }
        }
        .padding(10)
        .background(Color.purple.opacity(0.07), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private var status: String {
        var bits: [String] = []
        switch sub.state {
        case "running": bits.append(sub.now ?? "Working")
        case "failed": bits.append("Failed")
        case "stopped": bits.append("Stopped")
        default: bits.append("Done")
        }
        if let n = sub.tools, n > 0 { bits.append("\(n) tool\(n == 1 ? "" : "s")") }
        if let d = Fmt.dur(sub.ms) { bits.append(d) }
        return bits.joined(separator: " · ")
    }
}

// MARK: - Plan

struct PlanView: View {
    let items: [PlanItem]
    var body: some View {
        List {
            if items.isEmpty { EmptyNote(icon: "checklist", title: "No plan yet").listRowBackground(Color.clear) }
            ForEach(Array(items.enumerated()), id: \.offset) { _, i in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: i.status == "completed" ? "checkmark.circle.fill" : i.status == "in_progress" ? "circle.dotted.circle" : "circle")
                        .foregroundStyle(i.status == "completed" ? .green : i.status == "in_progress" ? .blue : .secondary)
                    Text(i.text)
                        .strikethrough(i.status == "completed", color: .secondary)
                        .foregroundStyle(i.status == "completed" ? .secondary : .primary)
                        .fontWeight(i.status == "in_progress" ? .semibold : .regular)
                }
            }
        }
        .listStyle(.insetGrouped)
    }
}

// MARK: - Changes

struct ChangesView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let agent: String
    let detail: Detail?

    var body: some View {
        List {
            if !link.showCode {
                Section {
                    Label("Code stays on your Mac. Turn on Show code on your phone in Forkspace on the Mac, under Settings, Phone.", systemImage: "lock.fill")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            if let a = detail?.agent ?? link.agent(agent) {
                Section {
                    Button { router.open(.diff(agent: agent, step: nil, title: "All changes")) } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Everything it changed").font(.body.weight(.semibold))
                                if let f = a.files { DiffChip(add: a.add ?? 0, del: a.del ?? 0, files: f) } else { Text("No file changes yet").font(.caption).foregroundStyle(.secondary) }
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(!link.showCode)
                }
            }
            let steps = (detail?.steps ?? []).filter { $0.diff != nil }
            if !steps.isEmpty {
                Section("By step") {
                    ForEach(steps) { s in
                        Button { router.open(.diff(agent: agent, step: s.id, title: "Step")) } label: {
                            HStack {
                                Text(s.prompt.isEmpty ? (s.role ?? "Step") : s.prompt).lineLimit(2).font(.subheadline)
                                Spacer()
                                if let d = s.diff { DiffChip(add: d.add, del: d.del) }
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(!link.showCode)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
    }
}

/// A unified diff, one file per section.
struct DiffView: View {
    @Environment(Link.self) private var link
    let agent: String
    let step: String?
    let title: String
    @State private var files: [DiffFile]?
    @State private var error: String?
    @State private var folded: Set<String> = []

    struct DiffFile: Identifiable {
        let id: String
        var lines: [String]
        var add = 0
        var del = 0
    }

    var body: some View {
        Group {
            if let error {
                EmptyNote(icon: "exclamationmark.triangle", title: "Couldn't load", text: error)
            } else if let files {
                if files.isEmpty {
                    EmptyNote(icon: "doc", title: "No changes")
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 12, pinnedViews: .sectionHeaders) {
                            ForEach(files) { f in
                                Section {
                                    if !folded.contains(f.id) { body(f) }
                                } header: { header(f) }
                            }
                        }
                        .padding(12)
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task { load() }
    }

    private func header(_ f: DiffFile) -> some View {
        Button {
            if folded.contains(f.id) { folded.remove(f.id) } else { folded.insert(f.id) }
        } label: {
            HStack {
                Image(systemName: folded.contains(f.id) ? "chevron.right" : "chevron.down").font(.caption2.weight(.bold)).foregroundStyle(.secondary)
                Text(f.id).font(.footnote.monospaced().weight(.semibold)).lineLimit(1).truncationMode(.head)
                Spacer()
                DiffChip(add: f.add, del: f.del)
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private func body(_ f: DiffFile) -> some View {
        HScroll {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(f.lines.enumerated()), id: \.offset) { _, l in
                    let c: Color? = l.hasPrefix("+") ? .green : l.hasPrefix("-") ? .red : l.hasPrefix("@@") ? .blue : nil
                    Text(l.isEmpty ? " " : l)
                        .font(.system(.caption, design: .monospaced))
                        .foregroundStyle(l.hasPrefix("@@") ? Color.blue : Color.primary)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(c.map { $0.opacity(l.hasPrefix("@@") ? 0.06 : 0.12) } ?? .clear)
                }
            }
            .padding(.vertical, 6)
        }
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func load() {
        link.diff(agent, step: step) { r in
            switch r {
            case let .success(text): files = Self.parse(text)
            case let .failure(e): error = e.localizedDescription
            }
        }
    }

    static func parse(_ text: String) -> [DiffFile] {
        var out: [DiffFile] = []
        for raw in text.components(separatedBy: "\n") {
            if raw.hasPrefix("diff --git ") {
                let name = raw.components(separatedBy: " b/").last ?? raw
                out.append(DiffFile(id: name, lines: []))
                continue
            }
            guard !out.isEmpty else { continue }
            if raw.hasPrefix("index ") || raw.hasPrefix("--- ") || raw.hasPrefix("+++ ") || raw.hasPrefix("new file mode") || raw.hasPrefix("deleted file mode") || raw.hasPrefix("similarity") || raw.hasPrefix("rename ") { continue }
            out[out.count - 1].lines.append(raw)
            if raw.hasPrefix("+") { out[out.count - 1].add += 1 }
            if raw.hasPrefix("-") { out[out.count - 1].del += 1 }
        }
        return out
    }
}
