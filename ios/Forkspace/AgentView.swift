import SwiftUI

enum AgentTab: String, CaseIterable, Identifiable {
    case chat = "Chat", plan = "Plan", changes = "Changes", team = "Team", pr = "PR"
    var id: String { rawValue }
}

struct AgentView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let id: String
    @State private var tab: AgentTab = .chat
    @State private var text = ""
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var noting = false
    @State private var note = ""
    @State private var keeping: Bool?
    @State private var keepMessage = ""
    @State private var confirmDiscard = false
    @State private var challenging = false
    @State private var focus = ""
    @FocusState private var typing: Bool
    @State private var asking: AskTarget?
    @State private var running: RunTarget?

    private var d: Detail? { link.detail?.agent.id == id ? link.detail : nil }
    private var agent: Agent? { d?.agent ?? link.agent(id) }
    private var busy: Bool { agent?.stage == "working" || agent?.stage == "needs" }

    private var tabs: [AgentTab] {
        var t: [AgentTab] = [.chat]
        if let d, !d.plan.isEmpty { t.append(.plan) }
        t.append(.changes)
        if d?.team != nil || agent?.team != nil { t.append(.team) }
        if agent?.pr != nil { t.append(.pr) }
        return t
    }

    var body: some View {
        VStack(spacing: 0) {
            siblings
            if let agent { header(agent) }
            if tabs.count > 1 {
                Picker("Section", selection: $tab) {
                    ForEach(tabs) { t in Text(label(t)).tag(t) }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
            }
            Divider()
            Group {
                switch tab {
                case .chat:
                    // Ask needs Forkspace 0.126 on the Mac (the one that also reports allowRun).
                    ChatList(id: id, detail: d, onAsk: link.allowRun == nil ? nil : { asking = $0 }, onQuote: link.allowRun == nil ? nil : quote)
                        .environment(\.runCommand, link.allowRun == true ? { running = RunTarget(cmd: $0) } : nil)
                case .plan: PlanView(items: d?.plan ?? [])
                case .changes: ChangesView(agent: id, detail: d)
                case .team: TeamView(agent: id, team: d?.team)
                case .pr: PRView(agent: id, pr: agent?.pr, items: d?.prItems ?? [])
                }
            }
            .frame(maxHeight: .infinity)
        }
        .background(Color(.systemGroupedBackground))
        .safeAreaInset(edge: .bottom) { bottom }
        .sheet(item: $asking) { AskSheet(target: $0).environment(\.selectionActions, nil) }
        .sheet(item: $running) { RunSheet(agent: id, target: $0) }
        .navigationTitle(agent?.title ?? "Agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { menu }
            ToolbarItem(placement: .topBarTrailing) {
                Button { withAnimation(.snappy) { router.drawer = true } } label: { Image(systemName: "sidebar.left") }
                    .accessibilityLabel("Sidebar")
            }
        }
        .toolbar(.hidden, for: .tabBar)
        .onAppear {
            link.watch(id)
            #if DEBUG
            let args = CommandLine.arguments
            if let i = args.firstIndex(of: "-section"), i + 1 < args.count, let t = AgentTab(rawValue: args[i + 1]) { tab = t }
            if let i = args.firstIndex(of: "-askstep"), i + 1 < args.count {
                let step = args[i + 1]
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { asking = AskTarget(step: step, quote: "await page.waitForURL('/home')") }
            }
            if let i = args.firstIndex(of: "-run"), i + 1 < args.count {
                let c = args[i + 1]
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { running = RunTarget(cmd: c) }
            }
            #endif
        }
        .onDisappear { if link.watching == id { link.watch(nil) } }
        .onChange(of: tabs) { _, t in if !t.contains(tab) { tab = .chat } }
        .alert("Rename", isPresented: $renaming) {
            TextField("Name", text: $newTitle)
            Button("Save") { link.rename(id, newTitle) }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Your note", isPresented: $noting) {
            TextField("Only you see this", text: $note)
            Button("Save") { link.memo(id, note) }
            Button("Cancel", role: .cancel) {}
        }
        .alert(keeping == true ? "Commit this work" : "Put it in your folder", isPresented: Binding(get: { keeping != nil }, set: { if !$0 { keeping = nil } })) {
            if keeping == true { TextField("Commit message", text: $keepMessage) }
            Button(keeping == true ? "Commit" : "Put in folder") { link.keep(id, commit: keeping == true, message: keepMessage) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(keeping == true ? "Commits everything this agent changed on your branch, as you." : "Copies the changes into your folder, not committed.")
        }
        .alert("Challenge this work", isPresented: $challenging) {
            TextField("Focus on (optional)", text: $focus)
            Button("Challenge") { link.challenge(id, focus: focus); focus = "" }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("An adversary sub-agent tries to break what changed and reports what it finds, worst first. No code changes yet.")
        }
        .confirmationDialog("Discard this agent?", isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { link.discard(id) }
        } message: {
            Text("Its work is thrown away. It waits in History until you delete it on your Mac.")
        }
    }

    private func label(_ t: AgentTab) -> String {
        switch t {
        case .plan:
            let p = d?.plan ?? []
            return "Plan \(p.filter { $0.status == "completed" }.count)/\(p.count)"
        case .changes:
            if let f = agent?.files, f > 0 { return "Changes \(f)" }
            return "Changes"
        default: return t.rawValue
        }
    }

    private func header(_ a: Agent) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                StagePill(stage: a.stage)
                if let t = a.team { Chip(text: t == "next" ? "Team next" : "Team", icon: "person.3.fill", color: .purple) }
                Spacer()
                if let c = Fmt.cost(a.cost) { Text(c).font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
            }
            HStack(spacing: 6) {
                if let p = link.project(a.project) {
                    Label(p.name, systemImage: "folder").lineLimit(1)
                }
                if let b = a.gitBranch {
                    Label(b, systemImage: "arrow.branch").lineLimit(1)
                }
                Spacer(minLength: 0)
                if let add = a.add ?? (a.files != nil ? 0 : nil) { DiffChip(add: add, del: a.del ?? 0, files: a.files) }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            if let m = a.memo, !m.isEmpty {
                Label(m, systemImage: "note.text").font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            if a.live { actions(a) }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    /// The desktop pane's header buttons, in the same order.
    private func actions(_ a: Agent) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                action("Changes", "plusminus", tint: .primary) { tab = .changes }
                if a.team != nil && a.team != "next" {
                    action("Team", "person.3.fill", tint: .purple) { tab = .team }
                } else {
                    action(a.team == "next" ? "Team next" : "Team", "person.3", tint: a.team == "next" ? .purple : .primary) { link.team(id, a.team == "next" ? "off" : "on") }
                }
                action("Adversarial review", "shield.lefthalf.filled", tint: .primary) { challenging = true }
                if d?.canKeep != false {
                    Menu {
                        Button { keepMessage = a.title; keeping = true } label: { Label("Commit", systemImage: "checkmark.seal") }
                        Button { keeping = false } label: { Label("Put in my folder", systemImage: "folder.badge.plus") }
                    } label: { chip("Keep", "checkmark.seal", tint: .primary) }
                }
                if let pr = a.pr {
                    action("PR #\(pr.number)", "arrow.triangle.pull", tint: .blue) { tab = .pr }
                } else {
                    action("Open PR", "arrow.triangle.pull", tint: .primary) { link.openPr(id) }
                }
                action("Done", "checkmark.circle", tint: .green) { link.markDone(id) }
            }
        }
        .padding(.top, 2)
    }

    private func action(_ title: String, _ icon: String, tint: Color, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { chip(title, icon, tint: tint) }.buttonStyle(.plain)
    }

    private func chip(_ title: String, _ icon: String, tint: Color) -> some View {
        Label(title, systemImage: icon)
            .font(.caption.weight(.medium))
            .foregroundStyle(tint)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(Color(.secondarySystemGroupedBackground), in: Capsule())
            .overlay(Capsule().stroke(Color(.separator).opacity(0.5)))
    }

    /// The other agents in this project, like the desktop's tabs.
    @ViewBuilder
    private var siblings: some View {
        let list = link.agents.filter { $0.project == agent?.project }
        if list.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(list) { s in
                        Button { router.open(.agent(s.id)) } label: {
                            HStack(spacing: 6) {
                                if s.stage == "working" { ProgressView().controlSize(.mini) } else { StageDot(stage: s.stage, size: 7) }
                                Text(s.title).lineLimit(1).frame(maxWidth: 150, alignment: .leading)
                            }
                            .font(.caption.weight(s.id == id ? .semibold : .regular))
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(s.id == id ? Color.accentColor.opacity(0.15) : Color(.tertiarySystemFill), in: Capsule())
                            .foregroundStyle(s.id == id ? Color.accentColor : .primary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
            }
            .padding(.top, 6)
        }
    }

    // MARK: bottom: approvals, queued messages, composer

    private var bottom: some View {
        VStack(spacing: 8) {
            if let p = d?.pending {
                if let qs = p.questions, !qs.isEmpty {
                    QuestionCard(agent: id, pending: p, questions: qs)
                } else {
                    ApprovalCard(agent: id, pending: p)
                }
            }
            if let q = d?.queued, !q.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Label("Runs next", systemImage: "text.badge.plus").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Spacer()
                        Button("Send now") { link.sendQueued(id) }.font(.caption.weight(.semibold))
                    }
                    ForEach(q) { m in
                        HStack(alignment: .top) {
                            Text(m.text).font(.footnote).lineLimit(3)
                            Spacer()
                            Button { link.unqueue(id, m.id) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                .card(padding: 12)
            }
            if agent?.live != false { composer } else { reopenBar }
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 6)
        .background(.bar)
    }

    private var reopenBar: some View {
        HStack {
            Text(agent?.discarded == true ? "Discarded." : "Marked done.").font(.footnote).foregroundStyle(.secondary)
            Spacer()
            if agent?.discarded != true { Button("Reopen") { link.reopen(id) }.buttonStyle(.bordered) }
        }
        .padding(.vertical, 4)
    }

    /// Reply with quote: the picked text goes into your reply as a quote, ready to answer.
    private func quote(_ picked: String) {
        let q = picked.components(separatedBy: "\n").map { "> \($0)" }.joined(separator: "\n")
        text = text.isEmpty ? "\(q)\n\n" : "\(text)\n\n\(q)\n\n"
        typing = true
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            Menu {
                Section("Review") {
                    Button { challenging = true } label: { Label("Challenge this work", systemImage: "shield.lefthalf.filled") }
                    if agent?.team == nil || agent?.team == "next" {
                        Button { link.team(id, agent?.team == "next" ? "off" : "on") } label: {
                            Label(agent?.team == "next" ? "Next message: solo" : "Next message: team", systemImage: "person.3")
                        }
                    }
                }
                Section("Ship") {
                    if d?.canKeep != false {
                        Button { keepMessage = agent?.title ?? ""; keeping = true } label: { Label("Commit", systemImage: "checkmark.seal") }
                        Button { keeping = false } label: { Label("Put in my folder", systemImage: "folder.badge.plus") }
                    }
                    Button { link.openPr(id) } label: { Label("Open a pull request", systemImage: "arrow.triangle.pull") }
                }
                if link.allowRun == true {
                    Section("Mac") {
                        Button { running = RunTarget(cmd: "") } label: { Label("Run a command", systemImage: "terminal") }
                    }
                }
                Section {
                    Button { link.markDone(id) } label: { Label("Mark done", systemImage: "checkmark.circle") }
                }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 36, height: 36)
                    .background(Color(.tertiarySystemFill), in: Circle())
            }
            .accessibilityLabel("Actions")

            TextField(busy ? "Tell it something now…" : "Reply…", text: $text, axis: .vertical)
                .lineLimit(1...6)
                .focused($typing)
                .padding(.horizontal, 14).padding(.vertical, 9)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Color(.separator).opacity(0.5)))

            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && busy {
                Button { link.stop(id) } label: {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(Color.red, in: Circle())
                }
                .accessibilityLabel("Stop")
            } else {
                Button {
                    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !t.isEmpty else { return }
                    link.reply(id, t)
                    text = ""
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Color.gray.opacity(0.4) : Color.accentColor, in: Circle())
                }
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel("Send")
            }
        }
    }

    private var menu: some View {
        Menu {
            Button { newTitle = agent?.title ?? ""; renaming = true } label: { Label("Rename", systemImage: "pencil") }
            Button { note = agent?.memo ?? ""; noting = true } label: { Label("Note", systemImage: "note.text") }
            if let pr = agent?.pr, let u = URL(string: pr.url) {
                SwiftUI.Link(destination: u) { Label("Open PR #\(pr.number)", systemImage: "safari") }
            }
            Button {
                UIPasteboard.general.string = "forkspace://agent?id=\(id)"
                link.toast = "Link copied."
            } label: { Label("Copy link", systemImage: "link") }
            Divider()
            if agent?.live == false {
                Button { link.reopen(id) } label: { Label("Reopen", systemImage: "arrow.uturn.backward") }
            } else {
                Button { link.markDone(id) } label: { Label("Mark done", systemImage: "checkmark.circle") }
            }
            if busy { Button(role: .destructive) { link.stop(id) } label: { Label("Stop", systemImage: "stop.fill") } }
            Button(role: .destructive) { confirmDiscard = true } label: { Label("Discard", systemImage: "trash") }
        } label: {
            Image(systemName: "ellipsis.circle")
        }
    }
}

// MARK: - Approvals

struct ApprovalCard: View {
    @Environment(Link.self) private var link
    let agent: String
    let pending: Pending
    @State private var denying = false
    @State private var reason = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "hand.raised.fill").foregroundStyle(.orange)
                Text("Wants to use \(pending.tool)").font(.subheadline.weight(.semibold))
                Spacer()
            }
            if !pending.what.isEmpty {
                ScrollView {
                    Text(pending.what)
                        .font(.system(.footnote, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
                .frame(maxHeight: 120)
                .fixedSize(horizontal: false, vertical: true)
                .padding(10)
                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
            }
            if let does = pending.does { Text(does).font(.footnote) }
            if let risk = pending.risk ?? pending.why {
                Label(risk, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.orange)
            }
            HStack(spacing: 8) {
                Button(role: .destructive) { denying = true } label: { Text("Deny").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                Button { allow("allow") } label: { Text("Allow").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .tint(.green)
                Menu {
                    if pending.canAlways == true {
                        Button { allow("always") } label: { Label("Always allow this", systemImage: "checkmark.seal") }
                    }
                    Button { decide("self") } label: { Label("I'll run it myself", systemImage: "terminal") }
                    Button { decide("skip") } label: { Label("Skip it", systemImage: "forward") }
                } label: {
                    Image(systemName: "ellipsis").frame(width: 30, height: 22)
                }
                .buttonStyle(.bordered)
            }
            .controlSize(.regular)
        }
        .card(padding: 14)
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.orange.opacity(0.4)))
        .alert("Deny", isPresented: $denying) {
            TextField("Tell it why (optional)", text: $reason)
            Button("Deny", role: .destructive) { link.answer(agent, step: pending.step, requestId: pending.requestId, decision: "deny", note: reason) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func allow(_ decision: String) {
        Task {
            guard await confirmOwner("Allow \(pending.tool) on your Mac") else { return }
            link.answer(agent, step: pending.step, requestId: pending.requestId, decision: decision)
        }
    }

    private func decide(_ decision: String) { link.answer(agent, step: pending.step, requestId: pending.requestId, decision: decision) }
}

struct QuestionCard: View {
    @Environment(Link.self) private var link
    let agent: String
    let pending: Pending
    let questions: [Question]
    @State private var picked: [String: Set<String>] = [:]
    @State private var other: [String: String] = [:]

    private var ready: Bool {
        questions.allSatisfy { !(picked[$0.question] ?? []).isEmpty || !(other[$0.question] ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label("It has a question", systemImage: "questionmark.bubble.fill").font(.subheadline.weight(.semibold)).foregroundStyle(.blue)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(questions, id: \.question) { q in
                        VStack(alignment: .leading, spacing: 8) {
                            if let h = q.header { Text(h.uppercased()).font(.caption2.weight(.semibold)).foregroundStyle(.secondary) }
                            Text(q.question).font(.subheadline.weight(.medium))
                            ForEach(q.options, id: \.label) { o in
                                let on = picked[q.question]?.contains(o.label) == true
                                Button {
                                    var s = picked[q.question] ?? []
                                    if q.multi == true { if on { s.remove(o.label) } else { s.insert(o.label) } } else { s = [o.label] }
                                    picked[q.question] = s
                                } label: {
                                    HStack(alignment: .top, spacing: 10) {
                                        Image(systemName: on ? (q.multi == true ? "checkmark.square.fill" : "largecircle.fill.circle") : (q.multi == true ? "square" : "circle"))
                                            .foregroundStyle(on ? Color.accentColor : .secondary)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(o.label).font(.subheadline)
                                            if let d = o.description { Text(d).font(.caption).foregroundStyle(.secondary) }
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .padding(10)
                                    .background(on ? Color.accentColor.opacity(0.1) : Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
                                }
                                .buttonStyle(.plain)
                            }
                            TextField("Something else…", text: Binding(get: { other[q.question] ?? "" }, set: { other[q.question] = $0 }))
                                .font(.subheadline)
                                .padding(10)
                                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
                        }
                    }
                }
            }
            .frame(maxHeight: 340)
            .fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Skip") { link.answer(agent, step: pending.step, requestId: pending.requestId, decision: "deny", note: "Skip the question and use your best judgement.") }
                    .buttonStyle(.bordered)
                Button {
                    var answers: [String: String] = [:]
                    for q in questions {
                        var parts = q.options.map(\.label).filter { picked[q.question]?.contains($0) == true }
                        let o = (other[q.question] ?? "").trimmingCharacters(in: .whitespaces)
                        if !o.isEmpty { parts.append(o) }
                        answers[q.question] = parts.joined(separator: ", ")
                    }
                    link.answer(agent, step: pending.step, requestId: pending.requestId, decision: "allow", answers: answers)
                } label: { Text("Answer").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .disabled(!ready)
            }
        }
        .card(padding: 14)
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.blue.opacity(0.35)))
    }
}
