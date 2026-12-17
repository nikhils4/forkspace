import SwiftUI

// The phone's home screen is the desktop's sidebar: Projects, then Agents grouped by project,
// in the desktop's order (Needs you, Failed, Ready, Working), with running sub-agents under them.

struct SidebarHome: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(Macs.self) private var macs
    @State private var query = ""
    @State private var adding: Link?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                StatusNotes()
                SidebarContent(query: query, compact: false)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 28)
        }
        .background(Color.fsPage)
        .searchable(text: $query, prompt: "Search agents, history and to-dos")
        .fsTitle(macs.many ? link.macName : "Forkspace")
        .fsBars()
        .toolbar {
            if macs.many {
                ToolbarItem(placement: .topBarLeading) { MacSwitcher(adding: $adding) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { router.compose = ComposeRequest() } label: { Image(systemName: "plus") }
                    .accessibilityLabel("New agent")
            }
        }
        .refreshable { link.refreshPrefs() }
        .sheet(item: $adding) { l in
            AddMacSheet(cancel: { adding = nil }).environment(l).fsLook()
        }
        #if DEBUG
        .onAppear { if let i = CommandLine.arguments.firstIndex(of: "-query"), i + 1 < CommandLine.arguments.count { query = CommandLine.arguments[i + 1] } }
        #endif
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
                note("arrow.down.circle.fill", "Update Forkspace on your Mac (Settings, Updates) to see history, projects, plans, changes and team mode here.", StageStyle.amber)
            }
            if (link.status == .offline || link.status == .macAway) && !link.loaded && !link.demo {
                // Nothing to show yet: say what to check, and offer another go, instead of an empty list.
                VStack(alignment: .leading, spacing: 10) {
                    Text("Waiting for \(link.macName)").font(.fs(.subheadline).weight(.semibold))
                    Text("Your agents show here once it answers. On the Mac, check Forkspace is open and Settings, Phone, Phone link is on.")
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

struct SidebarContent: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    var query = ""
    /// The drawer: titles only, no previews or answer buttons.
    var compact = false

    private func matches(_ a: Agent) -> Bool {
        query.isEmpty || a.title.localizedCaseInsensitiveContains(query) || a.last.localizedCaseInsensitiveContains(query)
            || (link.project(a.project)?.name.localizedCaseInsensitiveContains(query) ?? false)
    }

    /// The desktop's open agents: what needs you, then Active and Idle like its sidebar.
    private var sections: [(String, String, [Agent])] {
        let rows = link.agents.filter(matches)
        return [
            ("needs", "Needs you", rows.filter { $0.state == "needs" }),
            ("working", "Active", rows.filter { $0.state != "needs" && $0.active }),
            ("idle", "Idle", rows.filter { !$0.active }),
        ].filter { !$0.2.isEmpty }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            agents
            if query.isEmpty && !compact { projects }
            if !query.isEmpty { found }
        }
    }

    // MARK: search beyond the open agents: History, to-dos and projects

    private var oldHits: [Agent] { Array(link.history.filter(matches).prefix(20)) }
    private var todoHits: [(Project, Todo)] {
        // One shared list: search it once, not once per project.
        (link.projects.sharedTodos ? Array(link.projects.prefix(1)) : link.projects).flatMap { p in (p.todos ?? []).filter { $0.status != "done" && $0.text.localizedCaseInsensitiveContains(query) }.map { (p, $0) } }
    }
    private var projectHits: [Project] { link.projects.filter { $0.name.localizedCaseInsensitiveContains(query) } }
    private var anyHits: Bool { !sections.isEmpty || !oldHits.isEmpty || !todoHits.isEmpty || !projectHits.isEmpty }

    @ViewBuilder private var found: some View {
        if !projectHits.isEmpty {
            group("Projects", projectHits.count) {
                ForEach(Array(projectHits.enumerated()), id: \.element.id) { i, p in
                    if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.leading, 54) }
                    Button { router.open(.project(p.id)) } label: { ProjectRow(project: p) }.buttonStyle(.plain)
                }
            }
        }
        if !oldHits.isEmpty {
            group("In History", oldHits.count) {
                ForEach(Array(oldHits.enumerated()), id: \.element.id) { i, a in
                    if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.leading, 40) }
                    Button { router.open(.agent(a.id)) } label: {
                        HStack(spacing: 10) {
                            Image(systemName: a.discarded == true ? "trash" : "checkmark.circle").foregroundStyle(Color.fsDim).frame(width: 16)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(a.title).font(.fs(.subheadline).weight(.medium)).lineLimit(2).multilineTextAlignment(.leading)
                                Text("\(link.project(a.project)?.name ?? "") · \(Fmt.ago(a.at))").font(.fs(.caption)).foregroundStyle(Color.fsDim)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        if !todoHits.isEmpty {
            group("To-dos", todoHits.count) {
                ForEach(Array(todoHits.enumerated()), id: \.element.1.id) { i, hit in
                    if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.leading, 40) }
                    Button {
                        UserDefaults.standard.set(hit.0.id, forKey: "todoProject")
                        router.tab = .todo
                    } label: {
                        HStack(spacing: 10) {
                            PriorityIcon(p: hit.1.priority ?? 0, faint: true).frame(width: 16)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(hit.1.text).font(.fs(.subheadline)).lineLimit(2).multilineTextAlignment(.leading)
                                if !link.projects.sharedTodos { Text(hit.0.name).font(.fs(.caption)).foregroundStyle(Color.fsDim) }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func group<C: View>(_ title: String, _ n: Int, @ViewBuilder _ rows: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            header(title, trailing: AnyView(Text("\(n)").font(.fs(.caption).monospacedDigit()).foregroundStyle(Color.fsDim)))
            VStack(spacing: 0) { rows() }
                .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
        }
    }

    @ViewBuilder private var projects: some View {
        if link.loaded || !link.projects.isEmpty || link.demo {
        VStack(alignment: .leading, spacing: 6) {
            header("Projects", trailing: nil)
            VStack(spacing: 0) {
                if link.projects.isEmpty && link.loaded {
                    Text("No projects. Add one in Forkspace on your Mac.").font(.fs(.footnote)).foregroundStyle(Color.fsDim).padding(14)
                }
                ForEach(Array(link.projects.enumerated()), id: \.element.id) { i, p in
                    if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.leading, 54) }
                    Button { router.open(.project(p.id)) } label: { ProjectRow(project: p) }.buttonStyle(.plain)
                }
            }
            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
        }
        }
    }

    private var agents: some View {
        VStack(alignment: .leading, spacing: 18) {
            if sections.isEmpty && link.loaded && (query.isEmpty || !anyHits) {
                VStack(spacing: 10) {
                    Text(query.isEmpty ? "No agents open." : "Nothing matches.").font(.fs(.subheadline)).foregroundStyle(Color.fsDim)
                    if query.isEmpty { Button("Start one") { router.compose = ComposeRequest() }.buttonStyle(.bordered) }
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
            }
            ForEach(sections, id: \.0) { st, name, list in
                VStack(alignment: .leading, spacing: 6) {
                    header(name, trailing: AnyView(Text("\(list.count)").font(.fs(.caption).monospacedDigit()).foregroundStyle(StageStyle.of(st).color)))
                    VStack(spacing: 0) {
                        ForEach(Array(list.enumerated()), id: \.element.id) { i, a in
                            if i > 0 { Rectangle().fill(Color.fsLine).frame(height: 1).padding(.leading, 40) }
                            SideAgentRow(agent: a, compact: compact, pill: a.state == "ready" || a.state == "failed")
                        }
                    }
                    .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.fsLine))
                }
            }
        }
    }

    private func header(_ title: String, trailing: AnyView?) -> some View {
        HStack {
            Text(title.uppercased()).font(.fs(.caption).weight(.semibold)).tracking(Look.shared.text == .mono ? 0 : 0.5).foregroundStyle(Color.fsDim)
            trailing
            Spacer()
        }
        .padding(.horizontal, 4)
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
    var pill = true

    @State private var confirming: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { link.openLine(agent.id, nil); router.open(.agent(agent.id)) } label: {
                HStack(alignment: .top, spacing: 10) {
                    Group {
                        if agent.state == "working" { ProgressView().controlSize(.mini) } else { StageDot(stage: agent.state, size: 9) }
                    }
                    .frame(width: 16, height: 18)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(agent.title).font(.fs(.subheadline).weight(.medium)).lineLimit(compact ? 1 : 2).multilineTextAlignment(.leading)
                            Spacer(minLength: 4)
                            if showPill, agent.state != "working" { pillView }
                        }
                        if !compact {
                            if let ask = agent.ask, ask.question != true, let what = ask.what, !what.isEmpty {
                                Text("\(ask.tool): \(what)").font(.fsMono(.caption)).foregroundStyle(StageStyle.amber).lineLimit(2)
                            } else {
                                Text(agent.last).font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(2)
                            }
                            HStack(spacing: 6) {
                                if link.projects.count > 1, let p = link.project(agent.project) {
                                    Text(p.name).font(.fs(.caption2).weight(.medium)).foregroundStyle(Color.fsDim).lineLimit(1)
                                }
                                if let t = agent.team { Chip(text: t == "next" ? "Team next" : "Team", icon: "person.3.fill", color: .fsAccent) }
                                if agent.prs == nil, let pr = agent.pr { Chip(text: "#\(pr.number) \(pr.label)", icon: "arrow.triangle.pull", color: pr.state == "MERGED" ? .fsMerged : pr.bad ? .fsDel : .fsAccent) }
                                Spacer(minLength: 0)
                                Text(Fmt.ago(agent.at)).font(.fs(.caption2)).foregroundStyle(.tertiary)
                                if let f = agent.files, f > 0 { DiffChip(add: agent.add ?? 0, del: agent.del ?? 0) }
                            }
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .contentShape(Rectangle())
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
                    .padding(.leading, 40).padding(.trailing, 14).padding(.bottom, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            PrRows(agent: agent)
            if !compact, agent.state == "needs", let ask = agent.ask { QuickAnswer(agent: agent, ask: ask) }
        }
        .contextMenu {
            Button { router.open(.agent(agent.id)) } label: { Label("Open", systemImage: "arrow.up.right") }
            if !agent.held { ShelfButton(agent: agent) }
            Button { link.challenge(agent.id) } label: { Label("Adversarial review", systemImage: "shield.lefthalf.filled") }
            if agent.state == "working" || agent.state == "needs" { Button(role: .destructive) { link.stop(agent.id) } label: { Label("Stop", systemImage: "stop.fill") } }
            Button {
                if agent.state == "working" || agent.state == "needs" { confirming = "done" } else { link.markDone(agent.id) }
            } label: { Label("Mark done", systemImage: "checkmark.circle") }
            Button(role: .destructive) { confirming = "discard" } label: { Label("Discard", systemImage: "trash") }
        }
        .confirmationDialog(confirming == "done" ? "It's still working. Mark it done?" : "Discard “\(agent.title)”?", isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), titleVisibility: .visible) {
            if confirming == "done" {
                Button("Stop and mark done") { link.stop(agent.id); link.markDone(agent.id) }
            } else {
                Button("Discard", role: .destructive) {
                    if agent.state == "working" || agent.state == "needs" { link.stop(agent.id) }
                    link.discard(agent.id)
                }
            }
        } message: {
            Text(confirming == "done" ? "It stops where it is." : "Its work is thrown away. It waits in History until you delete it on your Mac.")
        }
    }

    private var showPill: Bool { pill }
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

    private var days: [(String, [Agent])] {
        let list = link.history.filter { a in
            query.isEmpty || a.title.localizedCaseInsensitiveContains(query) || a.last.localizedCaseInsensitiveContains(query)
                || (link.project(a.project)?.name.localizedCaseInsensitiveContains(query) ?? false)
        }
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
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
        .searchable(text: $query, prompt: "Search history")
        .fsTitle("History")
        .confirmationDialog("Delete “\(forgetting?.title ?? "")” for good?", isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }), titleVisibility: .visible) {
            Button("Delete for good", role: .destructive) { if let a = forgetting { link.forget(a.id) }; forgetting = nil }
        } message: {
            Text("Its steps and its copy of the code are removed from your Mac. This can't be undone.")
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
                if link.loaded || link.demo { EmptyNote(icon: "checklist", title: "No projects yet", text: "Add one in Forkspace on your Mac.") }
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
