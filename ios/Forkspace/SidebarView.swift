import SwiftUI

// The phone's home screen is the desktop's sidebar, a triage inbox: Needs you (a question or a
// failure), Running, then Done, with running sub-agents under them.

/// The desktop's three groups: Needs you (a question or a failure), Running, Done. Same as client/Sidebar.tsx.
enum Triage {
    static func groups(_ rows: [Agent]) -> [(String, String, [Agent])] {
        [
            ("needs", "Needs you", rows.filter { $0.state == "needs" || $0.state == "failed" }),
            ("running", "Running", rows.filter { $0.state == "working" }),
            ("done", "Done", rows.filter { $0.state != "needs" && $0.state != "failed" && $0.state != "working" }),
        ].filter { !$0.2.isEmpty }
    }
}

/// Home: what needs you, what's running, then the rest. Swipe a row to finish it or move it.
struct SidebarHome: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(Macs.self) private var macs
    @State private var query = ""
    @State private var adding: Link?
    /// Show one project's agents only.
    @State private var only: String?
    @AppStorage("doneFolded") private var doneFolded = false
    @State private var confirming: (Agent, String)?

    private func matches(_ a: Agent) -> Bool {
        query.isEmpty || a.title.localizedCaseInsensitiveContains(query) || a.last.localizedCaseInsensitiveContains(query)
            || (link.project(a.project)?.name.localizedCaseInsensitiveContains(query) ?? false)
    }

    private struct Group: Identifiable { let id: String; let name: String; let list: [Agent] }
    private var groups: [Group] {
        let rows = link.agents.filter { matches($0) && (only == nil || $0.project == only) }
        return Triage.groups(rows).map { Group(id: $0.0, name: $0.1, list: $0.2) }
    }
    /// Projects with agents open, busiest first: the filter row.
    private var busy: [(Project, Int)] {
        link.projects.compactMap { p in
            let n = link.agents.filter { $0.project == p.id }.count
            return n > 0 ? (p, n) : nil
        }.sorted { $0.1 > $1.1 }
    }

    var body: some View {
        let groups = groups
        List {
            StatusNotes().clearRow(top: 0, bottom: 0)
            if query.isEmpty, link.canClocks { TodayStrip().clearRow(top: 6, bottom: 2) }
            if query.isEmpty, busy.count > 1 { filters.clearRow(top: 8, bottom: 2) }
            if query.isEmpty, !link.unsent.isEmpty {
                Section { ForEach(link.unsent) { UnsentRow(u: $0) } } header: { plain("Not sent", link.unsent.count) }.listRowBackground(Color.fsPanel)
            }
            let starting = Sending.shared.starting.filter { m in m.room == link.room && (only == nil || m.project == only) && !link.unsent.contains { $0.op == "new" && $0.text == m.text } }
            if query.isEmpty, !starting.isEmpty {
                Section { ForEach(starting) { startingRow($0) } }.listRowBackground(Color.fsPanel)
            }
            if groups.isEmpty && link.loaded && query.isEmpty && starting.isEmpty {
                VStack(spacing: 6) {
                    Text("Nothing running").font(.fs(.headline))
                    Text("Tell an agent what to do and it starts on \(Machine.your).").font(.fs(.subheadline)).foregroundStyle(Color.fsDim).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 40)
                .clearRow()
            }
            ForEach(groups) { g in
                let folded = g.id == "done" && doneFolded && query.isEmpty
                Section {
                    if !folded {
                        ForEach(g.list) { a in
                            SideAgentRow(agent: a, showProject: only == nil)
                                .listRowInsets(EdgeInsets())
                                .listRowBackground(Color.fsPanel)
                                .listRowSeparatorTint(Color.fsLine)
                                .alignmentGuide(.listRowSeparatorLeading) { _ in 58 }
                                // No full swipe: a scroll that drifts sideways used to mark an agent done.
                                // Swiping shows the buttons; a tap on Done closes it.
                                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                    Button { done(a) } label: { Label("Done", systemImage: "checkmark") }.tint(Color.fsAdd)
                                    Button { confirming = (a, "discard") } label: { Label("Discard", systemImage: "trash") }.tint(Color.fsDel)
                                }
                                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                    if a.state == "working" || a.state == "needs" {
                                        Button { link.stop(a.id, all: true) } label: { Label("Stop", systemImage: "stop.fill") }.tint(StageStyle.amber)
                                    }
                                }
                        }
                    }
                } header: { header(g, folded) }
            }
            if query.isEmpty, only == nil { projects } else if !query.isEmpty { found }
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(14)
        .environment(\.defaultMinListRowHeight, 8)
        .fsList()
        .animation(.snappy(duration: 0.28), value: groups.map { $0.id + $0.list.map(\.id).joined() })
        .searchable(text: $query, prompt: "Search agents, history and to-dos")
        .scrollDismissesKeyboard(.immediately)
        .safeAreaInset(edge: .bottom, spacing: 0) { if query.isEmpty { newBar } }
        .fsTitle(macs.many ? link.macName : "Forkspace")
        .fsBars()
        .toolbar {
            if macs.many {
                ToolbarItem(placement: .topBarLeading) { MacSwitcher(adding: $adding) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { withAnimation(.snappy) { router.drawer = true } } label: { Image(systemName: "bell") }
                    .accessibilityLabel("What just happened")
            }
        }
        .refreshable { link.refreshPrefs() }
        .sheet(item: $adding) { l in
            AddMacSheet(cancel: { adding = nil }).environment(l).fsLook()
        }
        .confirmationDialog(confirming?.1 == "done" ? "It's still working. Mark it done?" : "Discard “\(confirming?.0.title ?? "")”?", isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), titleVisibility: .visible) {
            if let (a, what) = confirming {
                if what == "done" { Button("Stop and mark done") { link.stop(a.id, all: true); link.markDone(a.id) } }
                else { Button("Discard", role: .destructive) { if a.state == "working" || a.state == "needs" { link.stop(a.id, all: true) }; link.discard(a.id) } }
            }
        } message: {
            Text(confirming?.1 == "done" ? "It stops where it is." : "Its work is thrown away. It waits in History until you delete it on \(Machine.your).")
        }
        .onChange(of: link.projects.map(\.id)) { _, ids in if let o = only, !ids.contains(o) { only = nil } }
        #if DEBUG
        .onAppear { if let i = CommandLine.arguments.firstIndex(of: "-query"), i + 1 < CommandLine.arguments.count { query = CommandLine.arguments[i + 1] } }
        #endif
    }

    private func done(_ a: Agent) {
        if a.state == "working" || a.state == "needs" { confirming = (a, "done") } else { link.markDone(a.id) }
    }

    /// Where your thumb is: one tap to a new agent, in the project you're looking at.
    private var newBar: some View {
        Button { router.compose = ComposeRequest(project: only) } label: {
            HStack(spacing: 10) {
                Text("What should an agent do?").font(.fs(.body)).foregroundStyle(Color.fsDim).lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "plus").font(.system(size: 16, weight: .bold)).foregroundStyle(Color.white)
                    .frame(width: 36, height: 36).background(Color.fsAccent, in: Circle())
            }
            .padding(.leading, 20).padding(.trailing, 7).frame(height: 50)
            .background(Color.fsRaised, in: Capsule())
            .overlay(Capsule().stroke(Color.fsLine))
            .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("New agent")
        .shadow(color: .black.opacity(0.18), radius: 14, y: 5)
        .padding(.horizontal, 16).padding(.top, 22).padding(.bottom, 8)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        // Rows fade out under it instead of showing through the gap above the tabs.
        .background { LinearGradient(stops: [.init(color: Color.fsPage.opacity(0), location: 0), .init(color: Color.fsPage.opacity(0.92), location: 0.45)], startPoint: .top, endPoint: .bottom).ignoresSafeArea(edges: .bottom) }
    }

    private var filters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                filter(nil, "All", link.agents.count)
                ForEach(busy, id: \.0.id) { p, n in filter(p.id, p.name, n) }
            }
            .padding(.horizontal, 16).padding(.top, 10)
        }
        .padding(.horizontal, -16)
    }
    private func filter(_ id: String?, _ name: String, _ n: Int) -> some View {
        let on = only == id
        let needs = link.agents.contains { $0.state == "needs" && $0.project == id }
        return Button {
            UISelectionFeedbackGenerator().selectionChanged()
            only = on ? nil : id
        } label: {
            HStack(spacing: 6) {
                if needs { Circle().fill(StageStyle.amber).frame(width: 6, height: 6) }
                Text(name).foregroundStyle(on ? Color.fsPage : Color.fsText)
                Text("\(n)").monospacedDigit().foregroundStyle(on ? Color.fsPage.opacity(0.7) : Color.fsDim)
            }
            .font(.fs(.footnote).weight(.medium)).lineLimit(1)
            .padding(.horizontal, 12).frame(height: 30)
            .background(on ? Color.fsText : Color.fsPanel, in: Capsule())
            .overlay(Capsule().stroke(on ? .clear : Color.fsLine))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder private func header(_ g: Group, _ folded: Bool) -> some View {
        let row = HStack(spacing: 6) {
            Text(g.name).font(.fs(.footnote).weight(.semibold)).foregroundStyle(g.id == "needs" ? StageStyle.amber : Color.fsDim)
            Text("\(g.list.count)").font(.fs(.footnote).monospacedDigit()).foregroundStyle(Color.fsDim)
            Spacer()
            if g.id == "done" { Image(systemName: folded ? "chevron.right" : "chevron.down").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.fsDim) }
        }
        .textCase(nil)
        if g.id == "done" {
            Button { withAnimation(.snappy) { doneFolded.toggle() } } label: { row.contentShape(Rectangle()) }
                .buttonStyle(.plain).accessibilityLabel("Done, \(g.list.count)").accessibilityHint(folded ? "Shows them" : "Hides them")
        } else { row }
    }
    private func plain(_ t: String, _ n: Int? = nil) -> some View {
        HStack(spacing: 6) {
            Text(t).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDim)
            if let n { Text("\(n)").font(.fs(.footnote).monospacedDigit()).foregroundStyle(Color.fsDim) }
        }
        .textCase(nil)
    }

    private func startingRow(_ m: Sending.Msg) -> some View {
        Button { router.open(.starting(m.id)) } label: {
            HStack(spacing: 10) {
                ProgressView().controlSize(.mini).frame(width: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text(m.text.isEmpty ? "New agent" : m.text).font(.fs(.subheadline).weight(.medium)).foregroundStyle(Color.fsText).lineLimit(1)
                    Text(link.demo || link.status == .online ? "Starting…" : "Starts when \(Machine.your) is back").font(.fs(.caption)).foregroundStyle(Color.fsDim)
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var projects: some View {
        if link.loaded || !link.projects.isEmpty || link.demo {
            Section {
                if link.projects.isEmpty && link.loaded {
                    Text("No projects. Add one in Forkspace on \(Machine.your).").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
                ForEach(link.projects) { projectRow($0) }
            } header: { plain("Projects") }
            .listRowBackground(Color.fsPanel)
        }
    }
    private func projectRow(_ p: Project) -> some View {
        Button { router.open(.project(p.id)) } label: { ProjectRow(project: p) }
            .buttonStyle(.plain).listRowInsets(EdgeInsets()).listRowBackground(Color.fsPanel).listRowSeparatorTint(Color.fsLine)
    }

    // MARK: search beyond the open agents: History, to-dos and projects

    @ViewBuilder private var found: some View {
        let ps = link.projects.filter { $0.name.localizedCaseInsensitiveContains(query) }
        let old = Array(link.history.filter(matches).prefix(20))
        // One shared list: search it once, not once per project.
        let todos: [(Project, Todo)] = (link.projects.sharedTodos ? Array(link.projects.prefix(1)) : link.projects)
            .flatMap { p in (p.todos ?? []).filter { $0.status != "done" && $0.text.localizedCaseInsensitiveContains(query) }.map { (p, $0) } }
        if !ps.isEmpty { Section { ForEach(ps) { projectRow($0) } } header: { plain("Projects", ps.count) } }
        if !old.isEmpty {
            Section {
                ForEach(old) { a in
                    Button { router.open(.agent(a.id)) } label: {
                        hit(Image(systemName: a.discarded == true ? "trash" : "checkmark.circle").foregroundStyle(Color.fsDim), a.title, "\(link.project(a.project)?.name ?? "") · \(Fmt.ago(a.at))")
                    }.buttonStyle(.plain).listRowBackground(Color.fsPanel)
                }
            } header: { plain("History", old.count) }
        }
        if !todos.isEmpty {
            Section {
                ForEach(todos, id: \.1.id) { p, t in
                    Button {
                        UserDefaults.standard.set(p.id, forKey: "todoProject")
                        router.tab = .todo
                    } label: { hit(PriorityIcon(p: t.priority ?? 0, faint: true), t.text, link.projects.sharedTodos ? nil : p.name) }
                        .buttonStyle(.plain).listRowBackground(Color.fsPanel)
                }
            } header: { plain("To-dos", todos.count) }
        }
        if ps.isEmpty && old.isEmpty && todos.isEmpty && groups.isEmpty {
            Text("Nothing matches.").font(.fs(.subheadline)).foregroundStyle(Color.fsDim).frame(maxWidth: .infinity).padding(.vertical, 24).clearRow()
        }
    }
    private func hit<I: View>(_ icon: I, _ title: String, _ sub: String?) -> some View {
        HStack(spacing: 10) {
            icon.frame(width: 16)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.fs(.subheadline).weight(.medium)).lineLimit(2).multilineTextAlignment(.leading)
                if let sub { Text(sub).font(.fs(.caption)).foregroundStyle(Color.fsDim) }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}

/// Something you did that never reached the Mac: tap to send it again, change it or let it go.
private struct UnsentRow: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let u: Unsent
    @State private var asking = false
    private var name: String? { u.agent.flatMap { link.agent($0)?.title } ?? u.project.flatMap { link.project($0)?.name } }

    var body: some View {
        Button { asking = true } label: {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Color.fsDel).frame(width: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text([u.title, name].compactMap { $0 }.joined(separator: " · ")).font(.fs(.subheadline).weight(.medium)).lineLimit(1)
                    if !u.text.isEmpty { Text(u.text).font(.fs(.caption)).lineLimit(2) }
                    Text(u.reason).font(.fs(.caption)).foregroundStyle(Color.fsDim)
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .swipeActions { Button { link.dismiss(u) } label: { Label("Delete", systemImage: "trash") }.tint(Color.fsDel) }
        .confirmationDialog(u.title, isPresented: $asking, titleVisibility: .visible) {
            Button("Send again") { link.resend(u) }
            if ["send", "new"].contains(u.op) { Button("Edit") { router.edit(u, link) } }
            Button("Delete", role: .destructive) { link.dismiss(u) }
        } message: { Text(u.reason) }
    }
}

extension View {
    /// A list row with nothing behind it and no line under it.
    func clearRow(top: CGFloat = 4, bottom: CGFloat = 4) -> some View {
        listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: top, leading: 0, bottom: bottom, trailing: 0))
    }
}

/// A button that gives a little under your finger.
struct PressStyle: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View {
        c.label.scaleEffect(c.isPressed ? 0.97 : 1).opacity(c.isPressed ? 0.85 : 1).animation(.snappy(duration: 0.18), value: c.isPressed)
    }
}

/// Paired with more than one Mac: pick which one the app shows. Each stays connected.
struct MacSwitcher: View {
    @Environment(Macs.self) private var macs
    @Binding var adding: Link?

    var body: some View {
        Menu {
            ForEach(macs.links) { l in
                Button { macs.show(l) } label: {
                    if l === macs.active {
                        Label(title(l), systemImage: "checkmark")
                    } else {
                        Text(title(l))
                    }
                }
            }
            Divider()
            Button { adding = macs.newLink() } label: { Label("Pair another Mac", systemImage: "plus") }
        } label: {
            ZStack(alignment: .topTrailing) {
                Image(systemName: "desktopcomputer")
                if macs.links.contains(where: { $0 !== macs.active && $0.needsCount > 0 }) {
                    Circle().fill(StageStyle.amber).frame(width: 8, height: 8).offset(x: 3, y: -2)
                }
            }
        }
        .accessibilityLabel("Switch Mac")
    }

    private func title(_ l: Link) -> String {
        let state = l.status == .online ? (l.needsCount > 0 ? "\(l.needsCount) need you" : "Online") : l.status == .connecting ? "Connecting" : "Away"
        return "\(l.macName) · \(state)"
    }
}

/// Connection, an old Mac, a slow answer, the first load. Shown above every list.
struct StatusNotes: View {
    @Environment(Link.self) private var link
    var body: some View {
        VStack(spacing: 8) {
            ConnectionBar()
            if link.status == .online && link.proto < 2 {
                note("arrow.down.circle.fill", "Update Forkspace on \(Machine.your) (Settings, Updates) to see history, projects, plans, changes and team mode here.", StageStyle.amber)
            }
            if (link.status == .offline || link.status == .macAway) && !link.loaded && !link.demo {
                // Nothing to show yet: say what to check, and offer another go, instead of an empty list.
                VStack(alignment: .leading, spacing: 10) {
                    Text("Waiting for \(link.macName)").font(.fs(.subheadline).weight(.semibold))
                    Text("Your agents show here once it answers. On the \(Machine.noun), check Forkspace is open and Settings, Phone, Phone link is on.")
                        .font(.fs(.footnote)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    Button { link.connect() } label: { Label("Try again", systemImage: "arrow.clockwise").font(.fs(.footnote).weight(.semibold)) }
                        .buttonStyle(.bordered).buttonBorderShape(.capsule)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
            }
            if link.status == .online && !link.loaded && !link.demo {
                if link.slow {
                    note("hourglass", "\(link.macName) is slow to answer. Is Forkspace open on it, and updated?", StageStyle.amber)
                } else {
                    HStack(spacing: 10) {
                        ProgressView().controlSize(.small)
                        Text("Loading from \(link.macName)…").font(.fs(.footnote)).foregroundStyle(.secondary)
                        Spacer()
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
        }
    }

    private func note(_ icon: String, _ text: String, _ color: Color) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon).foregroundStyle(color)
            Text(text).font(.fs(.footnote))
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(color.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// The drawer's agents: titles only, to jump from one to another.
struct SidebarContent: View {
    @Environment(Link.self) private var link

    private var sections: [(String, String, [Agent])] {
        Triage.groups(link.agents)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            ForEach(sections, id: \.0) { st, name, list in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Text(name).font(.fs(.footnote).weight(.semibold)).foregroundStyle(st == "needs" ? StageStyle.amber : Color.fsDim)
                        Text("\(list.count)").font(.fs(.footnote).monospacedDigit()).foregroundStyle(Color.fsDim)
                    }
                    .padding(.horizontal, 4)
                    VStack(spacing: 0) {
                        ForEach(Array(list.enumerated()), id: \.element.id) { i, a in
                            if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.leading, 40) }
                            SideAgentRow(agent: a, compact: true)
                        }
                    }
                    .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
                }
            }
        }
    }
}

/// A coloured initial for a project, like the desktop's project mark.
struct ProjectMark: View {
    let name: String
    var size: CGFloat = 28
    private var color: Color {
        let palette: [Color] = [.indigo, .teal, .orange, .pink, .blue, .green, .purple, .brown]
        return palette[abs(name.unicodeScalars.reduce(0) { $0 &+ Int($1.value) }) % palette.count]
    }
    var body: some View {
        Text(String(name.prefix(1)).uppercased())
            .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(color.gradient, in: RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
    }
}

struct ProjectRow: View {
    @Environment(Link.self) private var link
    let project: Project
    var body: some View {
        let list = link.agents.filter { $0.project == project.id }
        let needs = list.filter { $0.state == "needs" }.count
        let ready = list.filter { $0.state == "ready" }.count
        let working = list.filter { $0.state == "working" }.count
        HStack(spacing: 12) {
            ProjectMark(name: project.name)
            VStack(alignment: .leading, spacing: 1) {
                Text(project.name).font(.fs(.body).weight(.medium)).lineLimit(1)
                if let p = project.path { Text(p).font(.fsMono(.caption2)).foregroundStyle(.tertiary).lineLimit(1).truncationMode(.head) }
            }
            Spacer()
            if needs > 0 { Chip(text: "Needs you", color: StageStyle.amber) }
            else if ready > 0 { Chip(text: "\(ready) ready", color: .fsAdd) }
            else if working > 0 { HStack(spacing: 5) { StageDot(stage: "working", size: 7); Text("\(working)").font(.fs(.caption).monospacedDigit()).foregroundStyle(.secondary) } }
            else { Circle().fill(Color.fsDim.opacity(0.6)).frame(width: 7, height: 7) }
            Image(systemName: "chevron.right").font(.fs(.caption2).weight(.semibold)).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .contentShape(Rectangle())
    }
}

/// An agent in the sidebar: state, title, what it last did, and its running sub-agents.
struct SideAgentRow: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let agent: Agent
    var compact = false
    var showProject = true

    @State private var confirming: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { link.openLine(agent.id, nil); router.open(.agent(agent.id)) } label: {
                if compact { compactLabel } else { fullLabel }
            }
            .buttonStyle(.plain)
            ForEach(Array((agent.subs ?? []).enumerated()), id: \.offset) { _, s in
                Button { router.open(.agent(agent.id)) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "arrow.turn.down.right").font(.fs(.caption2)).foregroundStyle(.tertiary)
                        Text(s.what).font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(1)
                        Spacer()
                        if let n = s.tools, n > 0 { Text("\(n) tool\(n == 1 ? "" : "s")").font(.fs(.caption2).monospacedDigit()).foregroundStyle(.tertiary) }
                        if let st = s.start, st > 0 {
                            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                                Text(Fmt.dur(max(1000, ctx.date.timeIntervalSince1970 * 1000 - st)) ?? "").font(.fs(.caption2).monospacedDigit()).foregroundStyle(.tertiary)
                            }
                        }
                        ProgressView().controlSize(.mini)
                    }
                    .padding(.leading, compact ? 40 : 58).padding(.trailing, 14).padding(.bottom, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            PrRows(agent: agent)
            if !compact, agent.state == "needs", let ask = agent.ask { QuickAnswer(agent: agent, ask: ask) }
        }
        .contextMenu {
            Button { router.open(.agent(agent.id)) } label: { Label("Open", systemImage: "arrow.up.right") }
            Button { link.challenge(agent.id) } label: { Label("Adversarial review", systemImage: "shield.lefthalf.filled") }
            if agent.state == "working" || agent.state == "needs" { Button(role: .destructive) { link.stop(agent.id, all: true) } label: { Label("Stop", systemImage: "stop.fill") } }
            Button {
                if agent.state == "working" || agent.state == "needs" { confirming = "done" } else { link.markDone(agent.id) }
            } label: { Label("Mark done", systemImage: "checkmark.circle") }
            Button(role: .destructive) { confirming = "discard" } label: { Label("Discard", systemImage: "trash") }
        }
        .confirmationDialog(confirming == "done" ? "It's still working. Mark it done?" : "Discard “\(agent.title)”?", isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), titleVisibility: .visible) {
            if confirming == "done" {
                Button("Stop and mark done") { link.stop(agent.id, all: true); link.markDone(agent.id) }
            } else {
                Button("Discard", role: .destructive) {
                    if agent.state == "working" || agent.state == "needs" { link.stop(agent.id, all: true) }
                    link.discard(agent.id)
                }
            }
        } message: {
            Text(confirming == "done" ? "It stops where it is." : "Its work is thrown away. It waits in History until you delete it on \(Machine.your).")
        }
    }

    /// The drawer's one-liner: state and title.
    private var compactLabel: some View {
        HStack(spacing: 10) {
            Group {
                if agent.state == "working" { ProgressView().controlSize(.mini) } else { StageDot(stage: agent.state, size: 9) }
            }
            .frame(width: 16, height: 18)
            Text(agent.title).font(.fs(.subheadline).weight(.medium)).lineLimit(1)
            Spacer(minLength: 4)
            if agent.state == "ready" || agent.state == "failed" { pillView }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .contentShape(Rectangle())
    }

    /// Home's row, like the desktop sidebar: the project's mark with the state on its corner,
    /// the title, one quiet line under it, and the time at the right.
    private var fullLabel: some View {
        let p = link.project(agent.project)
        let needs = agent.state == "needs"
        return HStack(alignment: .top, spacing: 12) {
            ProjectMark(name: p?.name ?? "?", size: 32)
                .opacity(agent.active || needs ? 1 : 0.55)
                .overlay(alignment: .bottomTrailing) {
                    if agent.state != "idle" && agent.state != "done" {
                        StageDot(stage: agent.state, size: 10)
                            .padding(2.5).background(Color.fsPanel, in: Circle())
                            .offset(x: 4, y: 4)
                    }
                }
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(agent.title).font(.fs(.body).weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 4)
                    if agent.state == "ready" || agent.state == "failed" { pillView } else {
                        Text(Fmt.ago(agent.at)).font(.fs(.caption).monospacedDigit()).foregroundStyle(.tertiary)
                    }
                }
                if needs, let ask = agent.ask, ask.question != true, let what = ask.what, !what.isEmpty {
                    HStack(spacing: 6) {
                        Text(ask.tool).font(.fs(.caption).weight(.semibold)).foregroundStyle(StageStyle.amber)
                        Text(what).font(.fsMono(.caption)).foregroundStyle(Color.fsText).lineLimit(1)
                    }
                } else {
                    HStack(spacing: 5) {
                        if agent.team != nil { Image(systemName: "person.3.fill").font(.system(size: 10)).foregroundStyle(Color.fsAccent) }
                        Text(subline(p)).font(.fs(.footnote)).foregroundStyle(needs ? StageStyle.amber : Color.fsDim).lineLimit(1)
                    }
                }
                if let f = agent.files, f > 0, !needs {
                    HStack(spacing: 8) {
                        DiffChip(add: agent.add ?? 0, del: agent.del ?? 0)
                        if agent.prs == nil, let pr = agent.pr {
                            Text("#\(pr.number) \(pr.label)").font(.fs(.caption).weight(.medium))
                                .foregroundStyle(pr.state == "MERGED" ? Color.fsMerged : pr.bad ? Color.fsDel : Color.fsAccent).lineLimit(1)
                        }
                    }
                    .padding(.top, 1)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .contentShape(Rectangle())
    }

    /// The project (when there's more than one) and what it last did.
    private func subline(_ p: Project?) -> String {
        let what = agent.state == "needs" && agent.ask?.question == true ? "Has a question for you" : agent.last
        guard showProject, link.projects.count > 1, let name = p?.name else { return what }
        return what.isEmpty ? name : "\(name) · \(what)"
    }

    private var pillView: some View {
        let s = StageStyle.of(agent.state)
        return Text(s.label).font(.fs(.caption2).weight(.semibold)).foregroundStyle(s.color)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(s.color.opacity(0.13), in: Capsule())
    }
}

/// Move an agent between Active and Idle. The Mac and your other phone follow.
struct ShelfButton: View {
    @Environment(Link.self) private var link
    let agent: Agent
    var body: some View {
        Button { link.shelve(agent.id, agent.active ? "idle" : "active") } label: {
            Label(agent.active ? "Move to Idle" : "Move to Active", systemImage: agent.active ? "moon.zzz.fill" : "bolt.fill")
        }
    }
}

/// Every agent you finished, kept or discarded, newest first, by day.
struct HistoryView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @State private var query = ""
    @State private var forgetting: Agent?
    @State private var found: [Agent] = []
    @State private var foundMore = 0

    private var days: [(String, [Agent])] {
        let here = link.history.filter { a in
            query.isEmpty || a.title.localizedCaseInsensitiveContains(query) || a.last.localizedCaseInsensitiveContains(query)
                || (link.project(a.project)?.name.localizedCaseInsensitiveContains(query) ?? false)
        }
        // Older ones the Mac found, after the ones already here.
        let list = query.isEmpty ? here : here + found.filter { f in !here.contains { $0.id == f.id } }
        let cal = Calendar.current
        var out: [(String, [Agent])] = []
        for a in list {
            let d = a.date
            let key = cal.isDateInToday(d) ? "Today" : cal.isDateInYesterday(d) ? "Yesterday" : d.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())
            if out.last?.0 == key { out[out.count - 1].1.append(a) } else { out.append((key, [a])) }
        }
        return out
    }

    var body: some View {
        List { Group {
            StatusNotes().listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
            if days.isEmpty && link.loaded {
                EmptyNote(icon: "clock", title: query.isEmpty ? "No history yet" : "Nothing matches", text: query.isEmpty ? "Agents you mark done, keep or discard land here." : nil).listRowBackground(Color.clear)
            }
            ForEach(days, id: \.0) { day, list in
                Section(header: Text(day).font(.fs(.footnote)).foregroundStyle(Color.fsDim)) {
                    ForEach(list) { a in
                        Button { router.open(.agent(a.id)) } label: {
                            HStack(spacing: 10) {
                                Image(systemName: a.discarded == true ? "trash" : a.kept?.mode == "commit" ? "checkmark.seal.fill" : a.kept != nil ? "folder.fill" : "checkmark.circle")
                                    .foregroundStyle(a.discarded == true ? Color.secondary : Color.fsAdd)
                                    .frame(width: 20)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(a.title).font(.fs(.subheadline).weight(.medium)).lineLimit(2)
                                    HStack(spacing: 6) {
                                        Text(link.project(a.project)?.name ?? "").font(.fs(.caption)).foregroundStyle(.secondary)
                                        if let k = a.kept { Text(k.mode == "commit" ? "Committed\(k.commit.map { " \($0.prefix(7))" } ?? "")" : "In your folder").font(.fs(.caption)).foregroundStyle(.fsAdd) }
                                        if a.discarded == true { Text("Discarded").font(.fs(.caption)).foregroundStyle(.secondary) }
                                    }
                                }
                                Spacer()
                                if let f = a.files, f > 0 { DiffChip(add: a.add ?? 0, del: a.del ?? 0) }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .swipeActions {
                            Button { forgetting = a } label: { Label("Delete", systemImage: "trash") }.tint(.fsDel)
                            if a.discarded != true && a.closedBy == nil { Button { link.reopen(a.id) } label: { Label("Reopen", systemImage: "arrow.uturn.backward") }.tint(.fsAccent) }
                        }
                        .contextMenu {
                            Button { router.open(.agent(a.id)) } label: { Label("Open", systemImage: "arrow.up.right") }
                            if a.discarded != true && a.closedBy == nil { Button { link.reopen(a.id) } label: { Label("Reopen", systemImage: "arrow.uturn.backward") } }
                            Button(role: .destructive) { forgetting = a } label: { Label("Delete for good", systemImage: "trash") }
                        }
                    }
                }
            }
            if query.isEmpty, link.historyMore > 0 {
                Button { link.loadHistory() } label: { Text("Show older (\(link.historyMore) more)").font(.fs(.subheadline).weight(.medium)).foregroundStyle(Color.fsAccent).frame(maxWidth: .infinity) }
                    .onAppear { link.loadHistory() }
            } else if !query.isEmpty, foundMore > 0 {
                Text("\(foundMore) more match. Add a word to narrow it down.").font(.fs(.footnote)).foregroundStyle(Color.fsDim).frame(maxWidth: .infinity)
            }
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
        .searchable(text: $query, prompt: "Search history")
        .task(id: query) {
            let q = query.trimmingCharacters(in: .whitespaces)
            guard q.count > 1 else { found = []; foundMore = 0; return }
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            link.searchHistory(q) { r in if query.trimmingCharacters(in: .whitespaces) == q { found = r?.0 ?? []; foundMore = r?.1 ?? 0 } }
        }
        .fsTitle("History")
        .confirmationDialog("Delete “\(forgetting?.title ?? "")” for good?", isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }), titleVisibility: .visible) {
            Button("Delete for good", role: .destructive) { if let a = forgetting { link.forget(a.id) }; forgetting = nil }
        } message: {
            Text("Its steps and its copy of the code are removed from \(Machine.your). This can't be undone.")
        }
        .fsBars()
    }
}

/// Your to-dos, like the desktop's To-do panel: one list (a Mac before 0.147 has one per project).
struct AllTodosView: View {
    @Environment(Link.self) private var link
    @AppStorage("todoProject") private var picked = ""

    private var project: String { link.projects.contains { $0.id == picked } ? picked : link.projects.first?.id ?? "" }

    var body: some View {
        VStack(spacing: 0) {
            StatusNotes().padding(.horizontal, 16)
            if link.projects.count > 1 && !link.projects.sharedTodos {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(link.projects) { p in
                            let open = (p.todos ?? []).filter { $0.status != "done" }.count
                            Button { picked = p.id } label: {
                                HStack(spacing: 6) {
                                    Text(p.name)
                                    if open > 0 { Text("\(open)").foregroundStyle(.secondary) }
                                }
                                .font(.fs(.subheadline).weight(project == p.id ? .semibold : .regular))
                                .padding(.horizontal, 12).padding(.vertical, 6)
                                .background(project == p.id ? Color.fsAccent.opacity(0.16) : Color.fsRaised, in: Capsule())
                                .foregroundStyle(project == p.id ? Color.fsAccent : .primary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 16).padding(.vertical, 8)
                }
            }
            if project.isEmpty {
                if link.loaded || link.demo { EmptyNote(icon: "checklist", title: "No projects yet", text: "Add one in Forkspace on \(Machine.your).") }
                Spacer()
            } else {
                TodosView(project: project)
            }
        }
        .background(Color.fsPage)
        .fsTitle("To-do")
        .fsBars()
    }
}
