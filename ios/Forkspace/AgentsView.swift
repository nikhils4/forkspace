import SwiftUI

/// Home: what needs you first, then what's running, then what's ready to look at.
struct InboxView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router

    private func of(_ stage: String) -> [Agent] { link.agents.filter { $0.stage == stage } }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                ConnectionBar()
                summary
                if !link.loaded && !link.demo && link.status != .online {
                    EmptyView()
                } else if link.agents.isEmpty {
                    EmptyNote(icon: "sparkles", title: "All quiet", text: "Start an agent and it shows up here. Tap the pencil, or swipe in from the left to see activity.")
                }
                group("Needs you", of("needs"), quick: true)
                group("Failed", of("failed"))
                group("Working", of("working"))
                group("Ready for you", of("ready"))
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle("Inbox")
        .rootToolbar(router)
        .refreshable { link.refreshPrefs() }
    }

    private var summary: some View {
        HStack(spacing: 10) {
            stat(of("needs").count, "Need you", .orange)
            stat(of("working").count, "Working", .blue)
            stat(of("ready").count + of("failed").count, "To review", .green)
        }
    }

    private func stat(_ n: Int, _ label: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(n)").font(.title2.bold().monospacedDigit()).foregroundStyle(n > 0 ? color : .secondary)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }
        .card(padding: 12)
    }

    @ViewBuilder
    private func group(_ title: String, _ list: [Agent], quick: Bool = false) -> some View {
        if !list.isEmpty {
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).padding(.top, 6)
            ForEach(list) { a in
                VStack(spacing: 0) {
                    Button { router.open(.agent(a.id)) } label: { AgentRow(agent: a) }.buttonStyle(.plain)
                    if quick, let ask = a.ask { QuickAnswer(agent: a, ask: ask) }
                }
                .card(padding: 0)
            }
        }
    }
}

/// Allow or deny right from the list. Questions open the agent, they need more room.
struct QuickAnswer: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let agent: Agent
    let ask: Ask

    var body: some View {
        HStack(spacing: 8) {
            if ask.question == true {
                Button { router.open(.agent(agent.id)) } label: { Text("Answer").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
            } else {
                Button(role: .destructive) {
                    link.answer(agent.id, step: ask.step, requestId: ask.requestId, decision: "deny")
                } label: { Text("Deny").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                Button {
                    Task {
                        guard await confirmOwner("Allow \(ask.tool) on your Mac") else { return }
                        link.answer(agent.id, step: ask.step, requestId: ask.requestId, decision: "allow")
                    }
                } label: { Text("Allow").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .tint(.green)
            }
        }
        .controlSize(.regular)
        .padding(.horizontal, 14)
        .padding(.bottom, 14)
    }
}

struct AgentRow: View {
    @Environment(Link.self) private var link
    let agent: Agent
    var showProject = true

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            StageDot(stage: agent.stage).padding(.top, 6)
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline) {
                    Text(agent.title).font(.body.weight(.semibold)).lineLimit(2).multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    Text(Fmt.ago(agent.at)).font(.caption).foregroundStyle(.tertiary)
                }
                if let ask = agent.ask, ask.question != true, let what = ask.what, !what.isEmpty {
                    HStack(spacing: 6) {
                        Text(ask.tool).font(.caption.weight(.semibold)).foregroundStyle(.orange)
                        Text(what).font(.caption.monospaced()).lineLimit(2).foregroundStyle(.primary)
                    }
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                } else {
                    Text(agent.last).font(.subheadline).foregroundStyle(.secondary).lineLimit(2).multilineTextAlignment(.leading)
                }
                meta
            }
        }
        .padding(14)
        .contentShape(Rectangle())
    }

    private var meta: some View {
        HStack(spacing: 6) {
            if showProject, let p = link.project(agent.project) {
                Label(p.name, systemImage: "folder").font(.caption).foregroundStyle(.secondary).lineLimit(1).labelStyle(.titleAndIcon)
            }
            if let t = agent.team { Chip(text: t == "next" ? "Team next" : "Team · \(t)", icon: "person.3.fill", color: .purple) }
            if let pr = agent.pr { Chip(text: "#\(pr.number) \(pr.label)", icon: "arrow.triangle.pull", color: pr.state == "MERGED" ? .purple : (pr.failing ?? 0) > 0 || pr.conflicts == true ? .red : .blue) }
            if let k = agent.kept { Chip(text: k.mode == "commit" ? "Committed" : "In folder", icon: "checkmark", color: .green) }
            Spacer(minLength: 0)
            if let add = agent.add ?? (agent.files != nil ? 0 : nil), let del = agent.del ?? (agent.files != nil ? 0 : nil) { DiffChip(add: add, del: del) }
        }
    }
}

/// Every agent, searchable, by project and stage. History has the ones you finished.
struct AgentsView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @State private var query = ""
    @State private var showHistory = false
    @State private var project: String?

    private var list: [Agent] {
        let base = showHistory ? link.history : link.agents
        return base.filter { a in
            (project == nil || a.project == project) &&
                (query.isEmpty || a.title.localizedCaseInsensitiveContains(query) || a.last.localizedCaseInsensitiveContains(query))
        }
    }

    var body: some View {
        List {
            Section {
                ConnectionBar().listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16)).listRowBackground(Color.clear)
                Picker("Show", selection: $showHistory) {
                    Text("Live (\(link.agents.count))").tag(false)
                    Text("History").tag(true)
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                if link.projects.count > 1 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            filter(nil, "All")
                            ForEach(link.projects) { p in filter(p.id, p.name) }
                        }
                        .padding(.horizontal, 16)
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
            }
            .listSectionSeparator(.hidden)

            if list.isEmpty {
                EmptyNote(icon: showHistory ? "clock" : "sparkles", title: showHistory ? "No history yet" : query.isEmpty ? "No agents running" : "Nothing matches", text: showHistory ? "Agents you mark done, keep or discard land here." : nil)
                    .listRowBackground(Color.clear)
            }
            ForEach(list) { a in
                Button { router.open(.agent(a.id)) } label: { AgentRow(agent: a, showProject: project == nil) }
                    .buttonStyle(.plain)
                    .listRowInsets(EdgeInsets())
                    .swipeActions(edge: .trailing) {
                        if a.live {
                            Button { link.markDone(a.id) } label: { Label("Done", systemImage: "checkmark") }.tint(.green)
                            if a.stage == "working" || a.stage == "needs" {
                                Button { link.stop(a.id) } label: { Label("Stop", systemImage: "stop.fill") }.tint(.red)
                            }
                        } else if a.discarded != true {
                            Button { link.reopen(a.id) } label: { Label("Reopen", systemImage: "arrow.uturn.backward") }.tint(.blue)
                        }
                    }
                    .swipeActions(edge: .leading) {
                        if a.live {
                            Button { link.challenge(a.id) } label: { Label("Challenge", systemImage: "shield.lefthalf.filled") }.tint(.purple)
                        }
                    }
            }
        }
        .listStyle(.insetGrouped)
        .searchable(text: $query, prompt: "Search agents")
        .navigationTitle("Agents")
        .rootToolbar(router)
    }

    private func filter(_ id: String?, _ name: String) -> some View {
        let on = project == id
        return Button { project = id } label: {
            Text(name)
                .font(.subheadline.weight(on ? .semibold : .regular))
                .padding(.horizontal, 12).padding(.vertical, 6)
                .background(on ? Color.accentColor.opacity(0.16) : Color(.tertiarySystemFill), in: Capsule())
                .foregroundStyle(on ? Color.accentColor : .primary)
        }
        .buttonStyle(.plain)
    }
}
