import SwiftUI

enum Modes {
    static let all: [(value: String, label: String, hint: String)] = [
        ("default", "Ask me", "You approve each risky step"),
        ("acceptEdits", "Accept edits", "File edits run on their own, commands ask"),
        ("auto", "Auto", "Safe steps run, unsure ones ask"),
        ("plan", "Plan only", "Reads and plans, changes nothing"),
        ("go", "Go", "Runs everything and commits. Stops only for production"),
        ("bypassPermissions", "Full access", "Never asks. Throwaway folders only"),
    ]
    static func label(_ v: String?) -> String { all.first { $0.value == v }?.label ?? "Ask me" }
    static let efforts = ["low", "medium", "high", "xhigh", "max"]
}

struct ProjectsView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router

    var body: some View {
        List { Group {
            ConnectionBar().listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            if link.projects.isEmpty {
                EmptyNote(icon: "folder", title: "No projects", text: "Add a project in Forkspace on your Mac.").listRowBackground(Color.clear)
            }
            ForEach(link.projects) { p in
                let live = link.agents.filter { $0.project == p.id }
                let needs = live.filter { $0.stage == "needs" }.count
                let todos = (p.todos ?? []).filter { $0.status != "done" }.count
                Button { router.open(.project(p.id)) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: p.git == true ? "folder.fill.badge.gearshape" : "folder.fill")
                            .font(.fs(.title3))
                            .foregroundStyle(Color.fsAccent)
                            .frame(width: 34)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(p.name).font(.fs(.body).weight(.semibold))
                            HStack(spacing: 8) {
                                Text("\(live.count) running")
                                if todos > 0 { Text("· \(todos) to-do\(todos == 1 ? "" : "s")") }
                                Text("· \(Modes.label(p.permissionMode))")
                            }
                            .font(.fs(.caption)).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if needs > 0 { Text("\(needs)").font(.fs(.caption).bold()).foregroundStyle(.white).padding(.horizontal, 7).padding(.vertical, 2).background(StageStyle.amber, in: Capsule()) }
                    }
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .swipeActions {
                    Button { router.compose = ComposeRequest(project: p.id) } label: { Label("New agent", systemImage: "plus") }.tint(.accentColor)
                }
            }
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
        .navigationTitle("Projects")
        .rootToolbar(router)
    }
}

enum ProjectTab: String, CaseIterable { case agents = "Agents", todos = "To-dos", settings = "Settings" }

struct ProjectView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let id: String
    @State private var tab: ProjectTab = .agents

    private var project: Project? { link.project(id) }

    var body: some View {
        VStack(spacing: 0) {
            Picker("Section", selection: $tab) {
                ForEach(ProjectTab.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            switch tab {
            case .agents: agents
            case .todos: TodosView(project: id)
            case .settings: ProjectSettings(project: id)
            }
        }
        .background(Color.fsPage)
        .navigationTitle(project?.name ?? "Project")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { router.compose = ComposeRequest(project: id, team: project?.team == true) } label: { Image(systemName: "square.and.pencil") }
            }
        }
    }

    private var agents: some View {
        let live = link.agents.filter { $0.project == id }
        let old = link.history.filter { $0.project == id }
        return List { Group {
            if let p = project?.path { Text(p).font(.fsMono(.caption)).foregroundStyle(.secondary).listRowBackground(Color.clear) }
            if live.isEmpty { EmptyNote(icon: "sparkles", title: "Nothing running here").listRowBackground(Color.clear) }
            Section {
                ForEach(live) { a in
                    Button { router.open(.agent(a.id)) } label: { AgentRow(agent: a, showProject: false) }.buttonStyle(.plain).listRowInsets(EdgeInsets())
                }
            }
            if !old.isEmpty {
                Section(header: Text("History").font(.fs(.footnote)).foregroundStyle(Color.fsDim)) {
                    ForEach(old.prefix(30)) { a in
                        Button { router.open(.agent(a.id)) } label: { AgentRow(agent: a, showProject: false) }.buttonStyle(.plain).listRowInsets(EdgeInsets())
                    }
                }
            }
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
    }
}

struct TodosView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let project: String
    @State private var draft = ""
    @FocusState private var adding: Bool

    private var todos: [Todo] { link.project(project)?.todos ?? [] }
    private let order = ["doing", "todo", "backlog", "done"]
    private let names = ["doing": "Doing", "todo": "To do", "backlog": "Backlog", "done": "Done"]

    var body: some View {
        List { Group {
            Section {
                HStack {
                    TextField("Add a to-do", text: $draft).focused($adding).onSubmit(add)
                    Button(action: add) { Image(systemName: "plus.circle.fill").font(.fs(.title3)) }.disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            ForEach(order, id: \.self) { status in
                let list = todos.filter { $0.status == status }
                if !list.isEmpty {
                    Section(names[status] ?? status) {
                        ForEach(list) { t in row(t) }
                    }
                }
            }
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
    }

    private func row(_ t: Todo) -> some View {
        HStack(spacing: 12) {
            Button { set(t, status: t.status == "done" ? "todo" : "done") } label: {
                Image(systemName: t.status == "done" ? "checkmark.circle.fill" : "circle").foregroundStyle(t.status == "done" ? .fsAdd : .secondary).font(.fs(.title3))
            }
            .buttonStyle(.plain)
            Text(t.text).strikethrough(t.status == "done").foregroundStyle(t.status == "done" ? .secondary : .primary)
            Spacer()
            if let p = t.priority, p > 0, p < 4 { Text("P\(p)").font(.fs(.caption).bold()).foregroundStyle(p == 1 ? .fsDel : p == 2 ? StageStyle.amber : .secondary) }
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) { save(todos.filter { $0.id != t.id }) } label: { Label("Delete", systemImage: "trash") }
            Button { router.compose = ComposeRequest(project: project); ComposeDraft.text = t.text } label: { Label("Start", systemImage: "play.fill") }.tint(.accentColor)
        }
        .contextMenu {
            ForEach(order, id: \.self) { s in
                Button(names[s] ?? s) { set(t, status: s) }
            }
        }
    }

    private func add() {
        let text = draft.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        save([Todo(id: UUID().uuidString.lowercased().prefix(8).description, text: text, status: "todo", priority: nil, at: Date().timeIntervalSince1970 * 1000)] + todos)
        draft = ""
    }

    private func set(_ t: Todo, status: String) {
        save(todos.map { $0.id == t.id ? Todo(id: t.id, text: t.text, status: status, priority: t.priority, at: t.at) : $0 })
    }

    private func save(_ list: [Todo]) {
        let raw = list.map { t -> [String: Any] in
            var o: [String: Any] = ["id": t.id, "text": t.text, "status": t.status, "at": t.at ?? Date().timeIntervalSince1970 * 1000]
            if t.status == "done" { o["done"] = true }
            if let p = t.priority { o["priority"] = p }
            return o
        }
        link.updateProject(project, ["todos": raw])
    }
}

struct ProjectSettings: View {
    @Environment(Link.self) private var link
    let project: String
    @State private var models: [ModelChoice] = []

    private var p: Project? { link.project(project) }

    var body: some View {
        Form { Group {
            if let p {
                Section {
                    ForEach(Modes.all, id: \.value) { m in
                        Button {
                            Task {
                                if m.value == "go" || m.value == "bypassPermissions" {
                                    guard await confirmOwner("Let agents in \(p.name) run without asking") else { return }
                                }
                                link.updateProject(project, ["permissionMode": m.value])
                            }
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.label).foregroundStyle(.primary)
                                    Text(m.hint).font(.fs(.caption)).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if (p.permissionMode ?? "default") == m.value { Image(systemName: "checkmark").foregroundStyle(Color.fsAccent) }
                            }
                        }
                    }
                } header: {
                    Text("How much it asks").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
                Section(header: Text("Model").font(.fs(.footnote)).foregroundStyle(Color.fsDim)) {
                    Picker("Model", selection: Binding(get: { p.model ?? "" }, set: { link.updateProject(project, ["model": $0]) })) {
                        Text("Default").tag("")
                        ForEach(models) { m in Text(m.name).tag(m.value) }
                        if let cur = p.model, !cur.isEmpty, !models.contains(where: { $0.value == cur }) { Text(cur).tag(cur) }
                    }
                    Picker("Effort", selection: Binding(get: { p.effort ?? "" }, set: { link.updateProject(project, ["effort": $0]) })) {
                        Text("Default").tag("")
                        ForEach(Modes.efforts, id: \.self) { Text($0 == "xhigh" ? "Extra high" : $0.capitalized).tag($0) }
                    }
                }
                Section {
                    Toggle("Team mode by default", isOn: Binding(get: { p.team == true }, set: { link.updateProject(project, ["team": $0]) }))
                    Toggle("Fix pull requests on their own", isOn: Binding(get: { p.autoFix == true }, set: { link.updateProject(project, ["autoFix": $0]) }))
                } footer: {
                    Text("Team mode: a brief you approve, a build, then an adversary that tries to break it. Pull request fixes: failing checks and review comments get fixed without asking.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                }
                if let path = p.path {
                    Section(header: Text("Folder").font(.fs(.footnote)).foregroundStyle(Color.fsDim)) { Text(path).font(.fsMono(.footnote)).foregroundStyle(.secondary).textSelection(.enabled) }
                }
            }
        }.fsRow() }
        .fsList()
        .task { link.models { models = $0 } }
    }
}
