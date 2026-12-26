import SwiftUI

/// What opens over the chat: the team, the plan or the pull request.
enum AgentSheet: String, Identifiable {
    case team, plan, pr, repeats
    var id: String { rawValue }
}

/// One agent: a calm header (what it's doing, what it changed), the chat, and a reply box.
/// Everything you can do to it lives in one menu, top right.
struct AgentView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let id: String
    /// Text picked in the chat to quote in your reply. The reply box adds it.
    @State private var quoted: Quote?
    @State private var repeating: RepeatTarget?
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var noting = false
    @State private var note = ""
    @State private var keeping: Bool?
    @State private var keepMessage = ""
    @State private var confirmDiscard = false
    @State private var confirmForget = false
    @State private var confirmDone = false
    @State private var noteForMac = false
    @State private var macNote = ""
    @State private var confirmTeamOff = false
    @State private var challenging = false
    @State private var focus = ""
    @State private var asking: AskTarget?
    @State private var running: RunTarget?
    @State private var previewing: PreviewTarget?
    @State private var sheet: AgentSheet?
    @State private var tray = Tray()
    @State private var branching: BranchTarget?
    @State private var explaining: ExplainTarget?
    @State private var touring: TourTarget?

    private var d: Detail? { link.detail?.agent.id == id ? link.detail : nil }
    private var agent: Agent? { d?.agent ?? link.agent(id) }
    private var busy: Bool { d?.busy ?? anyBusy }
    /// Any of its chats at work or waiting, for what ends all of them.
    private var anyBusy: Bool { agent?.state == "working" || agent?.state == "needs" }
    private var team: Team? { d?.team }
    private var teamOn: Bool { (team != nil || (agent?.team != nil && agent?.team != "next")) }

    var body: some View {
        if link.lost == id {
            ContentUnavailableView {
                Label("Gone from \(Machine.your)", systemImage: "questionmark.folder")
            } description: {
                Text("This agent was deleted on \(Machine.your).")
            } actions: {
                Button("Back") { dismiss() }.buttonStyle(.bordered)
            }
            .background(Color.fsPage)
        } else {
            page
        }
    }

    private var page: some View {
        VStack(spacing: 0) {
            if let agent { status(agent) }
            if teamOn { TeamBar(agent: id, team: team, stage: agent?.team) { sheet = .team }.padding(.horizontal, 12).padding(.bottom, 8) }
            Rectangle().fill(Color.fsLine).frame(height: 1)
            // Ask needs Forkspace 0.126 on the Mac (the one that also reports allowRun).
            ChatList(id: id, detail: d, onAsk: link.allowRun == nil ? nil : { asking = $0 }, onQuote: link.allowRun == nil ? nil : quote, onEdit: edit)
                .environment(\.runCommand, link.allowRun == true ? { running = RunTarget(cmd: $0) } : nil)
                .environment(\.runLog, d?.runs ?? [])
                .environment(\.prLink, agent?.pr)
                .environment(\.stepActions, agent?.open != false ? StepActions(
                    branch: { step, redo in branching = BranchTarget(step: step, redo: redo) },
                    todos: { items in if let p = agent?.project { link.addTodos(p, items) } },
                    tour: link.canTour && link.showCode && (agent?.add ?? 0) + (agent?.del ?? 0) >= 20 ? { touring = TourTarget(agent: id) } : nil
                ) : nil)
                .frame(maxHeight: .infinity)
        }
        .background(Color.fsPage)
        .safeAreaInset(edge: .bottom) { bottom }
        .sheet(item: $asking) { AskSheet(target: $0).environment(\.selectionActions, nil).fsLook() }
        .sheet(item: $running) { RunSheet(agent: id, target: $0).fsLook() }
        .fullScreenCover(item: $previewing) { PreviewSheet(project: $0.project).fsLook() }
        .sheet(item: $branching) { BranchSheet(agent: id, target: $0) }
        .sheet(item: $repeating) { RepeatForm(target: $0) }
        .sheet(item: $explaining) { ExplainSheet(agent: id, target: $0) }
        .fullScreenCover(item: $touring) { TourSheet(target: $0).fsLook() }
        .sheet(item: $sheet) { s in
            NavigationStack {
                Group {
                    switch s {
                    case .team: TeamView(agent: id, team: d?.team)
                    case .plan: PlanView(items: d?.plan ?? [])
                    case .repeats: RepeatsView(agent: id, prompt: d?.steps.last?.prompt ?? "")
                    case .pr: PRView(agent: id, pr: agent?.pr, items: d?.prItems ?? [])
                    }
                }
                .navigationTitle(s == .team ? "Team" : s == .plan ? "Plan" : s == .repeats ? "Repeats" : "Pull request")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { sheet = nil }.font(.fs(.body).weight(.semibold)) } }
                .fsBars()
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
            .fsLook()
        }
        .navigationTitle(agent?.title ?? "Agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarTitleMenu { titleMenu }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                HStack(spacing: 2) {
                    if let scripts = runScripts { runMenu(scripts) }
                    menu
                }
            }
        }
        .toolbar(.hidden, for: .tabBar)
        .fsBars()
        .onAppear {
            link.watch(id)
            if let p = router.put, p.agent == id { router.put = nil; DispatchQueue.main.async { put(p.u) } }
            #if DEBUG
            let args = CommandLine.arguments
            if let i = args.firstIndex(of: "-section"), i + 1 < args.count {
                switch args[i + 1] {
                case "Team": sheet = .team
                case "Plan": sheet = .plan
                case "PR": sheet = .pr
                case "Repeat": repeating = RepeatTarget(agent: id, prompt: "Check the error log and tell me what's new.")
                case "Repeats": sheet = .repeats
                case "Changes": router.open(.changes(agent: id, step: nil))
                default: break
                }
            }
            if let i = args.firstIndex(of: "-askstep"), i + 1 < args.count {
                let step = args[i + 1]
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { asking = AskTarget(step: step, quote: "await page.waitForURL('/home')") }
            }
            if let i = args.firstIndex(of: "-explain"), i + 1 < args.count { explaining = ExplainTarget(scope: args[i + 1]) }
            if args.contains("-tour") { touring = TourTarget(agent: id) }
            if args.contains("-branchsheet"), let st = d?.steps.first { branching = BranchTarget(step: st, redo: false) }
            if args.contains("-remark") {
                Remarks.shared.clear(id)
                Remarks.shared.add(Remark(file: "tests/login.test.ts", line: 7, code: "await page.waitForURL('/home')", text: "Use the shared waitForApp helper here"), for: id)
            }
            if let i = args.firstIndex(of: "-run"), i + 1 < args.count {
                let c = args[i + 1]
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { running = RunTarget(cmd: c) }
            }
            #endif
        }
        .onDisappear {
            // Changes or a file pushed on top hides this page but it's still open: keep watching, so
            // the branch and earlier steps stay put. Stop only when it's really gone.
            DispatchQueue.main.async {
                let open = (router.agents + router.history + router.todo).contains(.agent(id))
                if link.watching == id && !open { link.watch(nil) }
            }
        }
        .alert("Rename", isPresented: $renaming) {
            TextField("Name", text: $newTitle)
            Button("Save") { link.rename(id, newTitle) }.disabled(newTitle.trimmingCharacters(in: .whitespaces).isEmpty)
            Button("Cancel", role: .cancel) {}
        }
        .alert("Note for my Mac", isPresented: $noteForMac) {
            TextField("Check this when I'm back", text: $macNote)
            Button("Save") { if !macNote.trimmingCharacters(in: .whitespaces).isEmpty { link.save(agent: id, text: macNote) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It goes to Notes on \(Machine.your), linked to this agent. The Mac reminds you when you're back.")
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
        .alert("Adversarial review", isPresented: $challenging) {
            TextField("Focus on (optional)", text: $focus)
            Button("Start") { link.challenge(id, focus: focus); focus = "" }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("A fresh agent tries to break what changed and reports what it finds, worst first. No code changes yet.")
        }
        .confirmationDialog("Delete this task for good?", isPresented: $confirmForget, titleVisibility: .visible) {
            Button("Delete for good", role: .destructive) { link.forget(id); dismiss() }
        } message: {
            Text("Its steps and its copy of the code are removed from \(Machine.your). This can't be undone.")
        }
        .confirmationDialog("It's still working. Mark it done?", isPresented: $confirmDone, titleVisibility: .visible) {
            Button("Stop and mark done") { link.stop(id, all: true); link.markDone(id) }
        } message: {
            Text("It stops where it is.")
        }
        .confirmationDialog("Turn Team mode off now?", isPresented: $confirmTeamOff, titleVisibility: .visible) {
            Button("Turn it off") { link.teamTab(id, on: false) }
        } message: {
            Text("The team stops where it is. Your next message runs solo.")
        }
        .confirmationDialog("Discard this agent?", isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { if anyBusy { link.stop(id, all: true) }; link.discard(id) }
        } message: {
            Text("Its work is thrown away. It waits in History until you delete it on \(Machine.your).")
        }
    }

    // MARK: header

    /// One line: how it's doing, then what it changed, its plan and its pull request, each a tap away.
    private func status(_ a: Agent) -> some View {
        // Each line is measured whole, so big text drops pills instead of pushing the page wider than the screen.
        ViewThatFits(in: .horizontal) {
            statusLine(a) { HStack(spacing: 6) { branchPill; planPill; prPill; changesPill(a) } }
            statusLine(a) { HStack(spacing: 6) { branchPill; prPill; changesPill(a) } }
            // In a pull request's chat its way to GitHub matters more than the agent's changes.
            if onPr != nil {
                statusLine(a) { HStack(spacing: 6) { branchPill; prPill } }
                statusLine(a) { branchPill }
                statusLine(a, meta: false) { branchPill }
            }
            statusLine(a) { HStack(spacing: 6) { branchPill; changesPill(a) } }
            statusLine(a) { changesPill(a) }
            statusLine(a) { branchPill }
            statusLine(a) { EmptyView() }
            // Very big text: just how it's doing.
            statusLine(a, meta: false) { EmptyView() }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 10)
    }

    private func statusLine<P: View>(_ a: Agent, meta: Bool = true, @ViewBuilder pills: () -> P) -> some View {
        HStack(spacing: 8) {
            // In a pull request's chat: the agent is at work here, whatever its main chat is doing.
            let state = onPr?.working == true ? "working" : a.state
            let s = StageStyle.of(state)
            if state == "working" { ProgressView().controlSize(.mini).tint(s.color) } else { StageDot(stage: state, size: 8) }
            Text(state != a.state ? s.label : a.closedBy == "merged" ? "Merged" : a.closedBy == "closed" ? "PR closed" : a.live ? a.stateLabel : (a.discarded == true ? "Discarded" : "Done"))
                .font(.fs(.subheadline).weight(.semibold)).foregroundStyle(s.color)
                .lineLimit(1).fixedSize()
            if !meta {
            } else if !link.demo && link.status != .online {
                Label((link.status == .connecting ? "Connecting" : link.status == .macAway ? "Mac away" : "Offline") + (link.waiting > 0 ? " · \(link.waiting) to send" : ""), systemImage: link.status == .connecting ? "antenna.radiowaves.left.and.right" : link.status == .macAway ? "moon.zzz.fill" : "wifi.slash")
                    .font(.fs(.caption).weight(.medium)).foregroundStyle(StageStyle.amber).lineLimit(1).fixedSize()
            } else if link.detailStale && !link.demo && link.detail?.agent.id == id {
                Text("Updating…").font(.fs(.subheadline)).foregroundStyle(Color.fsDim).lineLimit(1).fixedSize()
            } else {
                TimelineView(.periodic(from: .now, by: 30)) { _ in
                    Text(Fmt.ago(a.at)).font(.fs(.subheadline)).foregroundStyle(Color.fsDim).lineLimit(1).fixedSize()
                }
            }
            Spacer(minLength: 4)
            pills()
        }
    }

    @ViewBuilder private func changesPill(_ a: Agent) -> some View {
        if let f = a.files, f > 0 {
            pill { router.open(.changes(agent: id, step: nil)) } label: {
                Text("\(f) file\(f == 1 ? "" : "s")").foregroundStyle(Color.fsText)
                Text("+\((a.add ?? 0).formatted())").foregroundStyle(Color.fsAdd)
                Text("−\((a.del ?? 0).formatted())").foregroundStyle(Color.fsDel)
            }
            .accessibilityLabel("Changes: \(f) files")
        }
    }

    @ViewBuilder private var branchPill: some View {
        if let lines = d?.branches, lines.count > 1 { BranchPill(current: d?.branch, lines: lines) }
    }

    @ViewBuilder private var prPill: some View {
        if let pr = onPr {
            // In a pull request's own chat it's that one.
            pill { if let u = URL(string: pr.url) { openURL(u) } } label: {
                Image(systemName: "arrow.triangle.pull").foregroundStyle(pr.color)
                Text(pr.label).foregroundStyle(Color.fsText)
            }
        } else if let pr = agent?.pr {
            let bad = pr.bad
            // The number goes straight to the pull request; ⋯ has the checks and comments.
            pill { if let u = URL(string: pr.url) { openURL(u) } else { sheet = .pr } } label: {
                Image(systemName: "arrow.triangle.pull").foregroundStyle(bad ? Color.fsDel : Color.fsAccent)
                Text("#\(pr.number)").foregroundStyle(Color.fsText)
            }
        }
    }

    @ViewBuilder private var planPill: some View {
        if let p = d?.plan, !p.isEmpty {
            pill { sheet = .plan } label: {
                Image(systemName: "checklist").foregroundStyle(Color.fsDim)
                Text("\(p.filter { $0.status == "completed" }.count)/\(p.count)").foregroundStyle(Color.fsText)
            }
        }
    }

    private func pill<L: View>(_ run: @escaping () -> Void, @ViewBuilder label: () -> L) -> some View {
        Button(action: run) {
            HStack(spacing: 5) {
                label()
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.fsDim.opacity(0.7))
            }
            .font(.fs(.footnote).monospacedDigit().weight(.medium))
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(Color.fsPanel, in: Capsule())
            .overlay(Capsule().stroke(Color.fsLine))
        }
        .buttonStyle(.plain)
    }

    // MARK: menus

    @ViewBuilder private var titleMenu: some View {
        Button { newTitle = agent?.title ?? ""; renaming = true } label: { Label("Rename", systemImage: "pencil") }
        Button { note = agent?.memo ?? ""; noting = true } label: { Label(agent?.memo?.isEmpty == false ? "Edit your note" : "Add a note", systemImage: "note.text") }
        let others = link.agents.filter { $0.project == agent?.project && $0.id != id }
        if !others.isEmpty {
            Section(header: Text("Switch to").font(.fs(.footnote)).foregroundStyle(Color.fsDim)) {
                ForEach(others) { o in
                    Button { router.open(.agent(o.id)) } label: { Label(o.title, systemImage: StageStyle.of(o.state).icon) }
                }
            }
        }
        Button { withAnimation(.snappy) { router.drawer = true } } label: { Label("All agents", systemImage: "sidebar.left") }
    }

    /// The project's Run buttons (Dev, Test), when the Mac lets this phone run commands.
    private var runScripts: [RunScript]? {
        guard link.allowRun == true, agent?.live != false, let list = agent.flatMap({ link.project($0.project)?.runScripts }), !list.isEmpty else { return nil }
        return list
    }

    /// Play: each saved command runs in this agent's terminal on the Mac, and the terminal opens.
    private func runMenu(_ scripts: [RunScript]) -> some View {
        Menu {
            Section("Run in this agent's terminal") {
                ForEach(scripts, id: \.self) { r in
                    Button { running = RunTarget(cmd: r.cmd, now: true) } label: { Label(r.name, systemImage: "play.fill") }
                }
            }
        } label: {
            Image(systemName: "play.fill")
                .font(.system(size: 14, weight: .semibold))
                .frame(width: 30, height: 30)
        }
        .accessibilityLabel("Run")
    }

    private var menu: some View {
        Menu {
            if agent?.live != false {
                Section {
                    if d?.canKeep != false && (agent?.files ?? 0) > 0 {
                        Button { keepMessage = agent?.title ?? ""; keeping = true } label: { Label("Commit", systemImage: "checkmark.seal") }
                        Button { keeping = false } label: { Label("Put in my folder", systemImage: "folder.badge.plus") }
                    }
                    if agent?.pr != nil {
                        Button { sheet = .pr } label: { Label("Pull request #\(agent!.pr!.number)", systemImage: "arrow.triangle.pull") }
                    } else {
                        Button { link.openPr(id) } label: { Label("Open a pull request", systemImage: "arrow.triangle.pull") }
                        Button { sheet = .pr } label: { Label("Link a pull request", systemImage: "link") }
                    }
                }
                Section {
                    if let f = agent?.files, f > 0, link.canTour, link.showCode {
                        Button { touring = TourTarget(agent: id) } label: { Label("Walk me through it", systemImage: "graduationcap") }
                    }
                    Button { explaining = ExplainTarget(scope: "thread") } label: { Label("Explain where it stands", systemImage: "text.bubble") }
                    Button { challenging = true } label: { Label("Adversarial review", systemImage: "shield.lefthalf.filled") }
                    teamMenu
                    if let all = link.repeats {
                        Button {
                            if all.contains(where: { $0.agent == id }) { sheet = .repeats } else { repeating = RepeatTarget(agent: id, prompt: d?.steps.last?.prompt ?? "") }
                        } label: { Label("Repeat on a schedule", systemImage: "clock") }
                    }
                    if link.allowRun == true {
                        Button { running = RunTarget(cmd: "") } label: { Label("Terminal", systemImage: "terminal") }
                    }
                }
            }
            Section {
                if let p = agent?.project, link.project(p)?.app != nil {
                    Button { previewing = PreviewTarget(project: p) } label: { Label("Open the app", systemImage: "safari") }
                }
                if let f = agent?.files, f > 0 {
                    Button { router.open(.changes(agent: id, step: nil)) } label: { Label("Changes", systemImage: "plusminus") }
                }
                if teamOn { Button { sheet = .team } label: { Label("Team", systemImage: "person.3") } }
                if d?.plan.isEmpty == false { Button { sheet = .plan } label: { Label("Plan", systemImage: "checklist") } }
                if let lines = d?.branches, lines.count > 1 {
                    Menu {
                        ForEach(lines) { b in
                            Button { link.switchBranch(b.id) } label: {
                                if b.id == (d?.branch ?? lines.first?.id) { Label(b.label, systemImage: "checkmark") } else { Text(b.label) }
                            }
                        }
                    } label: { Label("Switch branch", systemImage: "arrow.triangle.branch") }
                }
                Button { macNote = ""; noteForMac = true } label: { Label("Note for my Mac", systemImage: "bookmark") }
                Button {
                    UIPasteboard.general.string = "forkspace://agent?id=\(id)"
                    link.toast = "Link copied."
                } label: { Label("Copy link", systemImage: "link") }
            }
            Section {
                if agent?.live == false {
                    if agent?.discarded != true && agent?.closedBy == nil { Button { link.reopen(id) } label: { Label("Reopen", systemImage: "arrow.uturn.backward") } }
                } else {
                    Button { if anyBusy { confirmDone = true } else { link.markDone(id) } } label: { Label("Mark done", systemImage: "checkmark.circle") }
                }
                if busy { Button(role: .destructive) { link.stop(id) } label: { Label("Stop", systemImage: "stop.fill") } }
                if agent?.live == false {
                    Button(role: .destructive) { confirmForget = true } label: { Label("Delete for good", systemImage: "trash") }
                } else {
                    Button(role: .destructive) { confirmDiscard = true } label: { Label("Discard", systemImage: "trash") }
                }
            }
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 16, weight: .semibold))
                .frame(width: 30, height: 30)
        }
        .accessibilityLabel("Actions")
    }

    /// Team mode for this task only, and who reviews it. The project's default stays as it is.
    @ViewBuilder private var teamMenu: some View {
        let on = d?.teamTab?.on ?? (teamOn || agent?.team == "next")
        Menu {
            Button { if on && teamOn && busy { confirmTeamOff = true } else { link.teamTab(id, on: !on) } } label: {
                if on { Label(teamOn ? "Turn Team mode off" : "Next message: solo", systemImage: "person") }
                else { Label("Next message: team", systemImage: "person.3") }
            }
            if on {
                Picker("Reviewer", selection: Binding(get: { d?.teamTab?.reviewer ?? "builder" }, set: { link.reviewer(id, $0) })) {
                    Text("Sonnet, cheaper").tag("sonnet")
                    Text("Its own model, most thorough").tag("builder")
                }
            }
        } label: {
            Label(on ? (teamOn ? "Team mode: on" : "Team mode: next message") : "Team mode: off", systemImage: "person.3")
        }
    }

    /// The pull request whose own chat this is.
    private var onPr: PrLine? { d?.branch.flatMap { b in agent?.prs?.first { $0.branch == b } } }
    /// With no chat of its own yet, its question belongs to the main one.
    private func isHere(_ p: PrLine) -> Bool { p.branch == nil ? onPr == nil : p.branch == d?.branch }
    private var needs: [PrLine] {
        guard agent?.open != false, d != nil else { return [] }
        let all = (agent?.prs ?? []).filter { $0.need != nil }
        // In a pull request's chat only its own. A permission it asks for has its own buttons there.
        return all.filter { onPr == nil || isHere($0) }.filter { !($0.waits == true && isHere($0)) }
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
            if d?.pending == nil, let e = d?.pendingElsewhere, !needs.contains(where: { $0.branch == e.branch }) {
                amberRow(e.label, "waits for you") { link.openLine(id, e.branch) }
            }
            // Its own chat shows the question in full; anywhere else it's one line each.
            ForEach(needs) { p in
                PrNeed(agent: id, pr: p, here: isHere(p)).id("\(p.url) \(isHere(p)) \(p.need ?? "")")
            }
            if let q = d?.queued, !q.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Runs next").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim)
                        Spacer()
                        Button("Send now") { link.sendQueued(id) }.font(.fs(.caption).weight(.semibold))
                    }
                    ForEach(q) { m in
                        HStack(alignment: .top) {
                            Text(m.text).font(.fs(.footnote)).lineLimit(3)
                            Spacer()
                            Button { link.unqueue(id, m.id) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Color.fsDim) }
                                .accessibilityLabel("Don't send this")
                                .buttonStyle(.plain)
                        }
                    }
                }
                .card(padding: 12)
            }
            // Not while you write: with the keyboard up, the chat needs the room.
            if d?.pending == nil, needs.isEmpty, !writing, let next { nextUp(next) }
            if agent?.open != false { composer } else { reopenBar }
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 6)
        .background(Color.fsPage)
    }

    /// Another agent waiting for you, so you can go from one answer to the next without the list.
    @State private var writing = false
    private var next: Agent? { link.agents.first { $0.id != id && $0.state == "needs" } }
    private func nextUp(_ a: Agent) -> some View {
        let more = link.agents.filter { $0.id != id && $0.state == "needs" }.count - 1
        return amberRow(a.title, more > 0 ? "and \(more) more need you" : "needs you") { link.openLine(a.id, nil); router.open(.agent(a.id)) }
    }
    private func amberRow(_ title: String, _ rest: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 8) {
                Circle().fill(StageStyle.amber).frame(width: 7, height: 7)
                Text(title).font(.fs(.footnote).weight(.medium)).foregroundStyle(Color.fsText).lineLimit(1)
                Text(rest).font(.fs(.footnote)).foregroundStyle(Color.fsDim).lineLimit(1).fixedSize()
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.fsDim)
            }
            .padding(.horizontal, 14).frame(height: 38)
            .background(StageStyle.amber.opacity(0.1), in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens it")
    }

    private var reopenBar: some View {
        HStack {
            Text(agent?.discarded == true ? "Discarded." : agent?.closedBy == "merged" ? "PR merged." : agent?.closedBy == "closed" ? "PR closed." : "Marked done.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            Spacer()
            if agent?.discarded != true && agent?.closedBy == nil { Button("Reopen") { link.reopen(id) }.buttonStyle(.bordered) }
        }
        .padding(.vertical, 4)
    }

    /// Reply with quote: the picked text goes into your reply as a quote, ready to answer.
    private func quote(_ picked: String) {
        let q = picked.components(separatedBy: "\n").map { "> \($0)" }.joined(separator: "\n")
        quoted = Quote(text: q)
    }

    /// A message that didn't go: its words and files back in the box, to change.
    private func edit(_ u: Unsent) {
        link.dismiss(u)
        put(u)
    }
    private func put(_ u: Unsent) {
        tray.restore(u.files)
        quoted = Quote(text: u.text, quote: false)
    }

    private var composer: some View {
        ReplyBox(id: id, agent: agent, busy: busy, working: d?.pending == nil && (d?.busy ?? (agent?.state == "working")), asks: d?.pending?.questions?.isEmpty == false && d?.busy != nil, tray: tray, quoted: quoted,
                 // Plan: not while it works (what you send goes into it), not for a team task or a Plan only project.
                 canPlan: link.canPlan && d?.canPlan == true && !busy && !teamOn && agent?.team != "next",
                 planNow: d?.steps.last?.plan == "plan",
                 onTyping: { on in withAnimation(.snappy(duration: 0.2)) { writing = on } })
    }
}

struct Quote: Equatable {
    let text: String
    /// False: your own words, put back as they were.
    var quote = true
    let n = UUID()
}

/// The reply box, in its own view: typing redraws only this box, never the chat above it (on a long
/// chat that was the lag). Drafts are saved when you pause, not on every letter.
struct ReplyBox: View {
    @Environment(Link.self) private var link
    let id: String
    let agent: Agent?
    let busy: Bool
    /// This chat is at work, so the button stops it.
    let working: Bool
    /// It asked you a question: what you write is the answer (Forkspace 0.177).
    var asks = false
    let tray: Tray
    let quoted: Quote?
    /// Plan is offered here (Forkspace 0.209).
    var canPlan = false
    /// The latest step planned: Plan starts on, so a reply changes the plan.
    var planNow = false
    var onTyping: (Bool) -> Void = { _ in }
    @State private var text = ""
    @State private var saving: Task<Void, Never>?
    @State private var typing = false
    /// You flipped Plan in this box.
    @State private var planFlip: Bool?
    @State private var picks: [String] = []
    @State private var looking: Task<Void, Never>?

    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && tray.ready.isEmpty }
    private var planOn: Bool { canPlan && (planFlip ?? planNow) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !picks.isEmpty { MentionPicks(paths: picks) { put($0) } }
            TrayRow(tray: tray)
            HStack(alignment: .bottom, spacing: 4) {
                AttachButton(tray: tray).padding(.bottom, 5)
                ComposerField(text: $text, focused: $typing, placeholder: asks ? "Type your answer…" : agent?.team == "next" ? "Reply to start a team…" : busy ? "Tell it something now…" : planOn ? (planNow ? "What should change?" : "What should it plan?") : "Reply…")
                    .padding(.leading, 16).padding(.trailing, canPlan ? 100 : 44).padding(.vertical, 11)
                    .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(typing ? Color.fsAccent.opacity(0.6) : Color.fsLine))
                    .overlay(alignment: .bottomTrailing) {
                        HStack(spacing: 6) {
                            if canPlan { PlanToggle(on: planOn) { planFlip = !planOn } }
                            send
                        }
                        .padding(5)
                    }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: PlanActs.change)) { n in
            guard n.object as? String == id else { return }
            planFlip = true
            typing = true
        }
        .onAppear { if text.isEmpty { text = Drafts.get(id) } }
        .onChange(of: typing) { _, on in onTyping(on) }
        .onDisappear {
            saving?.cancel()
            Drafts.set(id, text)
        }
        .onChange(of: text) { _, t in
            saving?.cancel()
            saving = Task {
                try? await Task.sleep(for: .milliseconds(500))
                if !Task.isCancelled { Drafts.set(id, t) }
            }
            lookUp(t)
        }
        .onChange(of: quoted) { _, q in
            guard let q else { return }
            let end = q.quote ? "\n\n" : ""
            text = text.isEmpty ? q.text + end : "\(text)\n\n\(q.text)\(end)"
            typing = true
        }
    }

    @ViewBuilder private var send: some View {
        if empty && working && tray.isEmpty {
            Button { link.stop(id) } label: {
                Image(systemName: "stop.fill")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Color.fsText)
                    .frame(width: 34, height: 34)
                    .background(Color.fsRaised, in: Circle())
            }
            .accessibilityLabel("Stop")
        } else {
            Button(action: submit) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(empty ? Color.fsDim : Color.white)
                    .frame(width: 34, height: 34)
                    .background(empty ? Color.fsRaised : Color.fsAccent, in: Circle())
            }
            .disabled(empty || tray.uploading)
            .accessibilityLabel("Send")
            .onReceive(NotificationCenter.default.publisher(for: Composer.testSend)) { _ in submit() }
        }
    }

    private func submit() {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty || !tray.ready.isEmpty, !tray.uploading else { return }
        let files = tray.ready
        saving?.cancel()
        text = ""
        Drafts.set(id, "")
        tray.clear()
        Sending.shared.reply(id, t, files, plan: planOn, detail: link.detail?.agent.id == id ? link.detail : nil, link: link)
        planFlip = nil
        picks = []
    }

    /// An @ being typed at the end: the agent's files that match, from the Mac.
    private func lookUp(_ t: String) {
        looking?.cancel()
        guard link.canMentions, let q = Mention.typing(t) else { if !picks.isEmpty { picks = [] }; return }
        looking = Task {
            try? await Task.sleep(for: .milliseconds(200))
            guard !Task.isCancelled else { return }
            if link.demo { picks = Demo.mentions(q.q); return }
            link.mentions(id, q.q) { got in if Mention.typing(text)?.q == q.q { picks = got } }
        }
    }

    private func put(_ path: String) {
        guard let q = Mention.typing(text) else { return }
        text = String(text.prefix(q.start)) + Mention.text(path) + (path.hasSuffix("/") ? "" : " ")
        picks = []
        typing = true
    }
}

/// Plan by the message box: it reads the code and writes a plan for you to approve, changing nothing.
struct PlanToggle: View {
    let on: Bool
    let flip: () -> Void
    var body: some View {
        Button(action: flip) {
            Text("Plan").font(.fs(.footnote).weight(.semibold)).foregroundStyle(on ? Color.fsPage : Color.fsDim)
                .padding(.horizontal, 12).frame(height: 34)
                .background(on ? Color.fsAccent : Color.fsRaised, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Plan")
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityHint(on ? "It reads the code and writes a plan for you to approve, changing nothing" : "Plan first: a plan to approve before it changes anything")
    }
}

/// @ a file: mentions as the Mac reads them (shared/mentions.ts).
enum Mention {
    /// The mention being typed at the end of the text: where its @ is, and what's typed after it.
    static func typing(_ text: String) -> (start: Int, q: String)? {
        for p in [#"(^|[\s(])@("?)([^\s"@]*)$"#, #"(^|[\s(])@(")([^"\n@]*)$"#] {
            guard let re = try? NSRegularExpression(pattern: p), let m = re.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length)) else { continue }
            let ns = text as NSString
            let lead = m.range(at: 1).length
            guard let start = Range(NSRange(location: m.range.location + lead, length: 0), in: text)?.lowerBound else { continue }
            return (text.distance(from: text.startIndex, to: start), ns.substring(with: m.range(at: 3)))
        }
        return nil
    }
    /// What goes in the box for a path.
    static func text(_ p: String) -> String { p.contains(where: \.isWhitespace) ? "@\"\(p)\"" : "@\(p)" }
}

/// The files and folders that match what's typed after @. Tap one to put it in.
struct MentionPicks: View {
    let paths: [String]
    let pick: (String) -> Void
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(paths, id: \.self) { p in
                    Button { pick(p) } label: {
                        HStack(spacing: 5) {
                            Image(systemName: p.hasSuffix("/") ? "folder" : "doc").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.fsDim)
                            Text(p).font(.fsMono(.caption)).foregroundStyle(Color.fsText).lineLimit(1).truncationMode(.head)
                        }
                        .padding(.horizontal, 10).frame(height: 30)
                        .background(Color.fsPanel, in: Capsule())
                        .overlay(Capsule().stroke(Color.fsLine))
                        .frame(maxWidth: 260)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Mention \(p)")
                }
            }
        }
        .scrollClipDisabled()
    }
}

/// Team mode, pinned above the chat: the six stages, what it's doing now, and the one button
/// you need (approve the brief, or carry on). Tap it for the brief and every round.
struct TeamBar: View {
    @Environment(Link.self) private var link
    let agent: String
    let team: Team?
    /// The agent row's team stage, for before the detail has loaded.
    let stage: String?
    var chevron = true
    let open: () -> Void

    static let steps = ["Understand", "Approve", "Build", "Check", "Challenge", "Done"]
    static let at: [String: Int] = ["understanding": 0, "brief": 1, "building": 2, "fixing": 2, "proving": 3, "challenging": 4, "done": 5]
    static let now: [String: String] = [
        "understanding": "Reading the code, writing a brief",
        "brief": "Brief ready for you",
        "building": "Building the brief",
        "fixing": "Fixing what the checks found",
        "proving": "Running your checks",
        "challenging": "A fresh adversary is reviewing",
        "done": "Done",
        "stuck": "Needs you",
        "paused": "Paused",
        "stopped": "Stopped",
    ]

    private var st: String { team?.stage ?? stage ?? "understanding" }
    private var reached: Int {
        if let i = Self.at[st] { return i }
        guard let t = team, t.brief != nil else { return 0 }
        guard let r = t.rounds.last else { return 2 }
        return r.verdict != nil ? 4 : r.checks.isEmpty ? 2 : 3
    }
    private var held: Bool { ["stuck", "paused", "stopped"].contains(st) }
    private var working: Bool { ["understanding", "building", "fixing", "proving", "challenging"].contains(st) }

    var body: some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 4) {
                    ForEach(0..<6, id: \.self) { i in
                        Capsule()
                            .fill(i < reached || (st == "done" && i == reached) ? Color.fsAdd : i == reached ? (held ? StageStyle.amber : Color.fsAccent) : Color.fsRaised)
                            .frame(height: 4)
                    }
                }
                HStack(spacing: 8) {
                    if working { ProgressView().controlSize(.mini) }
                    else { Image(systemName: st == "done" ? "checkmark.circle.fill" : st == "brief" ? "pencil.and.list.clipboard" : "pause.circle.fill").foregroundStyle(st == "done" ? Color.fsAdd : st == "brief" ? Color.fsAccent : StageStyle.amber) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(st == "paused" && team?.handoff != nil ? "Waiting for you to run its steps" : Self.now[st] ?? st.capitalized).font(.fs(.subheadline).weight(.semibold)).lineLimit(1)
                        Text("Team · \(Self.steps[min(5, reached)])\(team?.rounds.isEmpty == false ? " · round \(team!.rounds.count)" : "")")
                            .font(.fs(.caption)).foregroundStyle(Color.fsDim).lineLimit(1)
                    }
                    Spacer(minLength: 6)
                    if st == "brief" {
                        Button("Approve") { link.team(agent, "approve") }
                            .font(.fs(.subheadline).weight(.semibold))
                            .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.small)
                    } else if held {
                        Button("Carry on") { link.team(agent, "resume") }
                            .font(.fs(.subheadline).weight(.semibold))
                            .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.small)
                    }
                    if chevron { Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.fsDim.opacity(0.7)) }
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows the brief and every round")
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
                Image(systemName: "hand.raised.fill").foregroundStyle(StageStyle.amber)
                Text("Wants to use \(pending.tool)").font(.fs(.subheadline).weight(.semibold))
                Spacer()
            }
            if !pending.what.isEmpty {
                ScrollView {
                    Text(pending.what)
                        .font(.fsMono(.footnote))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
                .frame(maxHeight: 120)
                .fixedSize(horizontal: false, vertical: true)
                .padding(10)
                .background(Color.fsRaised, in: RoundedRectangle(cornerRadius: 10))
            }
            if let edit = pending.edit { EditView(edit: edit) }
            if let does = pending.does {
                Text(does).font(.fs(.footnote))
            } else if pending.why != nil {
                // A safety rule paused it; the Mac explains it in plain words a moment later.
                HStack(spacing: 6) {
                    ProgressView().controlSize(.mini)
                    Text("Working out what this does…").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
            }
            if let risk = pending.risk ?? pending.why {
                Label(risk, systemImage: "exclamationmark.triangle").font(.fs(.footnote)).foregroundStyle(StageStyle.amber)
            }
            HStack(spacing: 8) {
                Button(role: .destructive) { denying = true } label: { Text("Deny").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                Button { allow("allow") } label: { Text("Allow").foregroundStyle(.white).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .tint(Color.fsAdd)
                Menu {
                    if pending.canAlways == true {
                        Button { allow("always") } label: { Label("Always allow this", systemImage: "checkmark.seal") }
                    }
                    if pending.tool == "Bash" {
                        Button {
                            UIPasteboard.general.string = pending.what
                            decide("self")
                        } label: { Label("I'll run it myself (copies it)", systemImage: "terminal") }
                    }
                    Button { decide("skip") } label: { Label("Skip it", systemImage: "forward") }
                } label: {
                    Image(systemName: "ellipsis").frame(width: 30, height: 22)
                }
                .accessibilityLabel("More answers")
                .buttonStyle(.bordered)
            }
            .controlSize(.regular)
            .disabled(link.answering(pending.requestId) || (!link.demo && link.detailStale))
            if link.answering(pending.requestId) { Text(link.status == .online ? "Sending your answer…" : "Your answer goes when \(Machine.your) is back.").font(.fs(.caption)).foregroundStyle(Color.fsDim) }
        }
        .card(padding: 14)
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(StageStyle.amber.opacity(0.4)))
        .alert("Deny", isPresented: $denying) {
            TextField("Tell it why (optional)", text: $reason)
            Button("Deny", role: .destructive) { link.answer(agent, step: pending.step, requestId: pending.requestId, decision: "deny", note: reason) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func allow(_ decision: String) {
        Task {
            guard await confirmOwner("Allow \(pending.tool) on \(Machine.your)") else { return }
            link.answer(agent, step: pending.step, requestId: pending.requestId, decision: decision)
        }
    }

    private func decide(_ decision: String) { link.answer(agent, step: pending.step, requestId: pending.requestId, decision: decision) }
}

/// A question from the agent. Several come one at a time: picking an answer moves on to the next.
struct QuestionCard: View {
    @Environment(Link.self) private var link
    let agent: String
    let pending: Pending
    let questions: [Question]
    @State private var picked: [String: Set<String>] = [:]
    @State private var other: [String: String] = [:]
    @State private var at = 0

    private func answered(_ q: Question) -> Bool { !(picked[q.question] ?? []).isEmpty || !(other[q.question] ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
    private var q: Question { questions[min(at, questions.count - 1)] }
    private var isLast: Bool { at >= questions.count - 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Label(q.header ?? "It has a question", systemImage: "questionmark.bubble.fill").font(.fs(.footnote).weight(.semibold)).foregroundStyle(.fsAccent).lineLimit(1)
                Spacer()
                if questions.count > 1 {
                    if at > 0 {
                        Button { move(-1) } label: { Image(systemName: "chevron.left").font(.system(size: 12, weight: .bold)).foregroundStyle(Color.fsDim).frame(width: 32, height: 28).contentShape(Rectangle()) }
                            .buttonStyle(.plain).accessibilityLabel("Back")
                    }
                    Text("\(at + 1) of \(questions.count)").font(.fs(.footnote).monospacedDigit()).foregroundStyle(Color.fsDim)
                }
            }
            ViewThatFits(in: .vertical) {
                choices
                ScrollView { choices }
            }
            .frame(maxHeight: 340)
            .fixedSize(horizontal: false, vertical: true)
            .id(at)
            .transition(.opacity)
            HStack {
                Button("Skip") { link.answer(agent, step: pending.step, requestId: pending.requestId, decision: "deny", note: "Skip the question and use your best judgement.") }
                    .buttonStyle(.bordered)
                Button { if isLast { send() } else { move(1) } } label: { Text(isLast ? "Answer" : "Next").foregroundStyle((isLast ? questions.allSatisfy(answered) : answered(q)) ? Color.white : Color.fsDim).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .disabled(isLast ? !questions.allSatisfy(answered) : !answered(q))
            }
            .disabled(link.answering(pending.requestId) || (!link.demo && link.detailStale))
            if link.answering(pending.requestId) { Text(link.status == .online ? "Sending your answer…" : "Your answer goes when \(Machine.your) is back.").font(.fs(.caption)).foregroundStyle(Color.fsDim) }
        }
        .card(padding: 14)
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.fsAccent.opacity(0.35)))
        .onChange(of: pending.requestId) { _, _ in at = 0; picked = [:]; other = [:] }
    }

    private var choices: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(q.question).font(.fs(.callout).weight(.medium)).fixedSize(horizontal: false, vertical: true).padding(.bottom, 2)
            ForEach(q.options, id: \.label) { o in
                let on = picked[q.question]?.contains(o.label) == true
                Button { pick(o.label, on) } label: {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: on ? (q.multi == true ? "checkmark.square.fill" : "largecircle.fill.circle") : (q.multi == true ? "square" : "circle"))
                            .foregroundStyle(on ? Color.fsAccent : Color.fsDim)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(o.label).font(.fs(.subheadline)).multilineTextAlignment(.leading)
                            if let d = o.description { Text(d).font(.fs(.caption)).foregroundStyle(Color.fsDim).multilineTextAlignment(.leading) }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 11)
                    .background(on ? Color.fsAccent.opacity(0.1) : Color.fsRaised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
            TextField("Something else…", text: Binding(get: { other[q.question] ?? "" }, set: { other[q.question] = $0; if q.multi != true, !$0.isEmpty { picked[q.question] = [] } }))
                .font(.fs(.subheadline))
                .padding(.horizontal, 12).padding(.vertical, 11)
                .background(Color.fsRaised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private func pick(_ label: String, _ on: Bool) {
        UISelectionFeedbackGenerator().selectionChanged()
        var s = picked[q.question] ?? []
        if q.multi == true { if on { s.remove(label) } else { s.insert(label) } } else { s = on ? [] : [label]; if !on { other[q.question] = nil } }
        picked[q.question] = s
        // One choice is the whole answer: on to the next question by itself.
        if q.multi != true, !on, !isLast {
            let from = at
            Task { try? await Task.sleep(for: .milliseconds(220)); if at == from { move(1) } }
        }
    }

    private func move(_ by: Int) { withAnimation(.snappy(duration: 0.22)) { at = min(max(at + by, 0), questions.count - 1) } }

    private func send() {
        var answers: [String: String] = [:]
        for q in questions {
            var parts = q.options.map(\.label).filter { picked[q.question]?.contains($0) == true }
            let o = (other[q.question] ?? "").trimmingCharacters(in: .whitespaces)
            if !o.isEmpty { parts.append(o) }
            answers[q.question] = parts.joined(separator: ", ")
        }
        link.answer(agent, step: pending.step, requestId: pending.requestId, decision: "allow", answers: answers)
    }
}
