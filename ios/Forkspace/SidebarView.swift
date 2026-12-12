import SwiftUI

// The phone's home screen is the desktop's sidebar: Projects, then Agents grouped by project,
// in the desktop's order (Needs you, Failed, Ready, Working), with running sub-agents under them.

struct SidebarHome: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @State private var query = ""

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
        .searchable(text: $query, prompt: "Search agents and projects")
        .navigationTitle("Forkspace")
        .fsBars()
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { router.compose = ComposeRequest() } label: { Image(systemName: "plus") }
                    .accessibilityLabel("New agent")
            }
        }
        .refreshable { link.refreshPrefs() }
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

    /// Projects with something needing you come first, then the rest in the Mac's order.
    private var groups: [(Project, [Agent])] {
        let rows = link.agents.filter(matches)
        var out: [(Project, [Agent])] = []
        for p in link.projects {
            let list = rows.filter { $0.project == p.id }
            if !list.isEmpty { out.append((p, list)) }
        }
        let known = Set(link.projects.map(\.id))
        let orphans = rows.filter { !known.contains($0.project) }
        if !orphans.isEmpty { out.append((Project(id: "?", name: "Other"), orphans)) }
        return out.sorted { a, b in
            let na = a.1.contains { $0.stage == "needs" }, nb = b.1.contains { $0.stage == "needs" }
            return na != nb && na
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if query.isEmpty { projects }
            agents
        }
    }

    private var projects: some View {
        VStack(alignment: .leading, spacing: 6) {
            header("Projects", trailing: nil)
            VStack(spacing: 0) {
                if link.projects.isEmpty && link.loaded {
                    Text("No projects. Add one in Forkspace on your Mac.").font(.fs(.footnote)).foregroundStyle(.secondary).padding(14)
                }
                ForEach(Array(link.projects.enumerated()), id: \.element.id) { i, p in
                    if i > 0 { Divider().padding(.leading, 46) }
                    Button { router.open(.project(p.id)) } label: { ProjectRow(project: p) }.buttonStyle(.plain)
                }
            }
            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private var agents: some View {
        let needs = link.agents.filter { $0.stage == "needs" }.count
        let ready = link.agents.filter { $0.stage == "ready" }.count
        return VStack(alignment: .leading, spacing: 6) {
            header("Agents", trailing: AnyView(HStack(spacing: 6) {
                if needs > 0 { Chip(text: "\(needs) need you", color: StageStyle.amber) }
                if ready > 0 { Chip(text: "\(ready) ready", color: .fsAdd) }
            }))
            if groups.isEmpty && link.loaded {
                VStack(spacing: 10) {
                    Text(query.isEmpty ? "No agents running." : "Nothing matches.").font(.fs(.subheadline)).foregroundStyle(.secondary)
                    if query.isEmpty { Button("Start one") { router.compose = ComposeRequest() }.buttonStyle(.bordered) }
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
            }
            ForEach(groups, id: \.0.id) { p, list in
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 8) {
                        ProjectMark(name: p.name, size: 20)
                        Text(p.name).font(.fs(.footnote).weight(.semibold))
                        Text("\(list.count)").font(.fs(.caption).monospacedDigit()).foregroundStyle(.secondary)
                        Spacer()
                        if p.id != "?" {
                            Button { router.compose = ComposeRequest(project: p.id, team: p.team == true) } label: {
                                Image(systemName: "plus").font(.fs(.footnote).weight(.semibold))
                            }
                            .accessibilityLabel("New agent in \(p.name)")
                        }
                    }
                    .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 6)
                    ForEach(Array(list.enumerated()), id: \.element.id) { i, a in
                        if i > 0 { Divider().padding(.leading, 40) }
                        SideAgentRow(agent: a, compact: compact)
                    }
                }
                .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
    }

    private func header(_ title: String, trailing: AnyView?) -> some View {
        HStack {
            Text(title.uppercased()).font(.fs(.caption).weight(.semibold)).foregroundStyle(.secondary)
            Spacer()
            trailing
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
        let needs = list.filter { $0.stage == "needs" }.count
        let ready = list.filter { $0.stage == "ready" }.count
        let working = list.filter { $0.stage == "working" }.count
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

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { router.open(.agent(agent.id)) } label: {
                HStack(alignment: .top, spacing: 10) {
                    Group {
                        if agent.stage == "working" { ProgressView().controlSize(.mini) } else { StageDot(stage: agent.stage, size: 9) }
                    }
                    .frame(width: 16, height: 18)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(agent.title).font(.fs(.subheadline).weight(.medium)).lineLimit(compact ? 1 : 2).multilineTextAlignment(.leading)
                            Spacer(minLength: 4)
                            if agent.stage != "working" { pill }
                        }
                        if !compact {
                            if let ask = agent.ask, ask.question != true, let what = ask.what, !what.isEmpty {
                                Text("\(ask.tool): \(what)").font(.fsMono(.caption)).foregroundStyle(StageStyle.amber).lineLimit(2)
                            } else {
                                Text(agent.last).font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(2)
                            }
                            HStack(spacing: 6) {
                                if let t = agent.team { Chip(text: t == "next" ? "Team next" : "Team", icon: "person.3.fill", color: .fsAccent) }
                                if let pr = agent.pr { Chip(text: "#\(pr.number) \(pr.label)", icon: "arrow.triangle.pull", color: (pr.failing ?? 0) > 0 || pr.conflicts == true ? .fsDel : .fsAccent) }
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
                HStack(spacing: 8) {
                    Image(systemName: "arrow.turn.down.right").font(.fs(.caption2)).foregroundStyle(.tertiary)
                    Text(s.what).font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(1)
                    Spacer()
                    if let n = s.tools, n > 0 { Text("\(n)").font(.fs(.caption2).monospacedDigit()).foregroundStyle(.tertiary) }
                    ProgressView().controlSize(.mini)
                }
                .padding(.leading, 40).padding(.trailing, 14).padding(.bottom, 6)
            }
            if !compact, agent.stage == "needs", let ask = agent.ask { QuickAnswer(agent: agent, ask: ask) }
        }
        .contextMenu {
            Button { router.open(.agent(agent.id)) } label: { Label("Open", systemImage: "arrow.up.right") }
            Button { link.challenge(agent.id) } label: { Label("Adversarial review", systemImage: "shield.lefthalf.filled") }
            if agent.stage == "working" || agent.stage == "needs" { Button(role: .destructive) { link.stop(agent.id) } label: { Label("Stop", systemImage: "stop.fill") } }
            Button { link.markDone(agent.id) } label: { Label("Mark done", systemImage: "checkmark.circle") }
            Button(role: .destructive) { link.discard(agent.id) } label: { Label("Discard", systemImage: "trash") }
        }
    }

    private var pill: some View {
        let s = StageStyle.of(agent.stage)
        return Text(s.label).font(.fs(.caption2).weight(.semibold)).foregroundStyle(s.color)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(s.color.opacity(0.13), in: Capsule())
    }
}

/// Every agent you finished, kept or discarded, newest first, by day.
struct HistoryView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @State private var query = ""

    private var days: [(String, [Agent])] {
        let list = link.history.filter { query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) }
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
                            if a.discarded != true { Button { link.reopen(a.id) } label: { Label("Reopen", systemImage: "arrow.uturn.backward") }.tint(.fsAccent) }
                        }
                    }
                }
            }
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
        .searchable(text: $query, prompt: "Search history")
        .navigationTitle("History")
        .fsBars()
    }
}

/// To-dos for every project, like the desktop's To-do panel.
struct AllTodosView: View {
    @Environment(Link.self) private var link
    @AppStorage("todoProject") private var picked = ""

    private var project: String { link.projects.contains { $0.id == picked } ? picked : link.projects.first?.id ?? "" }

    var body: some View {
        VStack(spacing: 0) {
            StatusNotes().padding(.horizontal, 16)
            if link.projects.count > 1 {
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
                EmptyNote(icon: "checklist", title: "No projects yet")
                Spacer()
            } else {
                TodosView(project: project)
            }
        }
        .background(Color.fsPage)
        .navigationTitle("To-do")
        .fsBars()
    }
}
