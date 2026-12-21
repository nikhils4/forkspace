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
                EmptyNote(icon: "folder", title: "No projects", text: "Add a project in Forkspace on \(Machine.your).").listRowBackground(Color.clear)
            }
            ForEach(link.projects) { p in
                let live = link.agents.filter { $0.project == p.id }
                let needs = live.filter { $0.state == "needs" }.count
                let todos = link.projects.sharedTodos ? 0 : (p.todos ?? []).filter { $0.status != "done" }.count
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
    @State private var previewing: PreviewTarget?

    private var project: Project? { link.project(id) }

    var body: some View {
        VStack(spacing: 0) {
            Picker("Section", selection: $tab) {
                // One shared to-do list lives under To-do, not in each project.
                ForEach(ProjectTab.allCases.filter { $0 != .todos || !link.projects.sharedTodos }, id: \.self) { Text($0.rawValue).tag($0) }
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
            if project?.app != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { previewing = PreviewTarget(project: id) } label: { Image(systemName: "safari") }
                        .accessibilityLabel("Open the app")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { router.compose = ComposeRequest(project: id, team: project?.team == true) } label: { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel("New agent")
            }
        }
        .fullScreenCover(item: $previewing) { PreviewSheet(project: $0.project).fsLook() }
        #if DEBUG
        // Tests: `-project <id> -preview` opens the project's app.
        .task {
            let args = CommandLine.arguments
            guard !PreviewTarget.testShown, args.contains("-preview"), let i = args.firstIndex(of: "-project"), i + 1 < args.count, args[i + 1] == id else { return }
            PreviewTarget.testShown = true
            try? await Task.sleep(for: .seconds(2))
            previewing = PreviewTarget(project: id)
        }
        #endif
    }

    private var agents: some View {
        let live = link.agents.filter { $0.project == id }
        let old = link.history.filter { $0.project == id }
        return List { Group {
            if live.isEmpty && (link.loaded || link.demo) { EmptyNote(icon: "sparkles", title: "Nothing running here", text: "Start one with the pencil, top right.").listRowBackground(Color.clear) }
            Section(header: Text(project?.path ?? "").font(.fsMono(.caption)).foregroundStyle(Color.fsDim).textCase(nil)) {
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

enum Priority {
    static let label = ["No priority", "Urgent", "High", "Medium", "Low"]
    static let symbol = ["minus", "exclamationmark.square.fill", "chart.bar.fill", "chart.bar", "chart.bar"]
}

/// The desktop's priority mark: a red square for urgent, bars for the rest, a dash for none.
struct PriorityIcon: View {
    let p: Int
    var faint = false
    var body: some View {
        if p == 1 {
            Image(systemName: "exclamationmark.square.fill").font(.system(size: 14)).foregroundStyle(Color.fsDel)
        } else if p == 0 {
            Image(systemName: "minus").font(.system(size: 12, weight: .semibold)).foregroundStyle(faint ? Color.fsDim.opacity(0.6) : Color.fsDim)
        } else {
            HStack(alignment: .bottom, spacing: 2) {
                ForEach(0..<3, id: \.self) { i in
                    RoundedRectangle(cornerRadius: 1).frame(width: 3, height: CGFloat(5 + i * 3))
                        .foregroundStyle(i < 5 - p ? Color.fsText.opacity(0.85) : Color.fsDim.opacity(0.35))
                }
            }
            .frame(width: 14, height: 14, alignment: .bottom)
        }
    }
}

struct TodosView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    let project: String
    @State private var draft = ""
    @FocusState private var adding: Bool
    /// The priority a new item gets; 0 is none.
    @State private var newPriority = 0
    @State private var editing: Todo?
    @State private var editText = ""
    @State private var clearing = false

    private var todos: [Todo] { link.project(project)?.todos ?? [] }
    private var doneCount: Int { todos.filter { $0.status == "done" }.count }
    /// Most urgent first; unsorted after Low; done last.
    private let groups = [1, 2, 3, 4, 0]

    var body: some View {
        List { Group {
            Section {
                HStack(spacing: 10) {
                    TextField(newPriority == 0 ? "Add a to-do" : "Add to \(Priority.label[newPriority])", text: $draft).focused($adding).onSubmit(add)
                    Menu {
                        Picker("Priority", selection: $newPriority) {
                            ForEach(groups, id: \.self) { p in Label(Priority.label[p], systemImage: Priority.symbol[p]).tag(p) }
                        }
                    } label: {
                        PriorityIcon(p: newPriority, faint: true).frame(width: 28, height: 28).contentShape(Rectangle())
                    }
                    .accessibilityLabel("Priority for the new to-do: \(Priority.label[newPriority])")
                    Button(action: add) { Image(systemName: "plus.circle.fill").font(.fs(.title3)) }.accessibilityLabel("Add to-do").disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            ForEach(groups, id: \.self) { p in
                let list = todos.filter { $0.status != "done" && ($0.priority ?? 0) == p }
                if !list.isEmpty {
                    Section {
                        ForEach(list) { t in row(t) }
                            .onMove { from, to in move(list, from, to) }
                    } header: {
                        HStack(spacing: 6) {
                            PriorityIcon(p: p)
                            Text(Priority.label[p]).font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDim)
                            Text("\(list.count)").font(.fs(.footnote).monospacedDigit()).foregroundStyle(.tertiary)
                        }
                    }
                }
            }
            let done = todos.filter { $0.status == "done" }
            if !done.isEmpty {
                Section {
                    ForEach(done) { t in row(t) }
                } header: {
                    HStack {
                        Text("Done").font(.fs(.footnote).weight(.semibold)).foregroundStyle(Color.fsDim)
                        Spacer()
                        Button("Clear") { clearing = true }.font(.fs(.footnote))
                    }
                }
            }
            if todos.isEmpty && link.loaded {
                Text("Only you see this list. Long press an item to set its priority.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            }
        }.fsRow() }
        .listStyle(.insetGrouped)
        .fsList()
        .toolbar { if !todos.isEmpty { ToolbarItem(placement: .topBarTrailing) { EditButton().font(.fs(.body)) } } }
        .confirmationDialog("Clear \(doneCount) done to-do\(doneCount == 1 ? "" : "s")?", isPresented: $clearing, titleVisibility: .visible) {
            Button("Clear", role: .destructive) { save(todos.filter { $0.status != "done" }) }
        }
        .alert("Edit to-do", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            TextField("To-do", text: $editText, axis: .vertical)
            Button("Save") {
                let text = editText.trimmingCharacters(in: .whitespacesAndNewlines)
                if let t = editing, !text.isEmpty {
                    save(todos.map { $0.id == t.id ? Todo(id: t.id, text: text, status: t.status, priority: t.priority, at: t.at) : $0 })
                }
                editing = nil
            }
            Button("Cancel", role: .cancel) { editing = nil }
        }
    }

    /// Reorder inside one priority group: the group's items swap places in the whole list.
    private func move(_ group: [Todo], _ from: IndexSet, _ to: Int) {
        var g = group
        g.move(fromOffsets: from, toOffset: to)
        let slots = todos.enumerated().filter { _, t in group.contains { $0.id == t.id } }.map(\.offset)
        var all = todos
        for (slot, t) in zip(slots, g) { all[slot] = t }
        save(all)
    }

    private func row(_ t: Todo) -> some View {
        let done = t.status == "done"
        return HStack(spacing: 12) {
            Button { set(t, status: done ? "todo" : "done") } label: {
                Image(systemName: done ? "checkmark.circle.fill" : "circle").foregroundStyle(done ? Color.fsAdd : Color.fsDim).font(.fs(.title3))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(done ? "Not done" : "Done")
            .accessibilityValue(t.text)
            .accessibilityAddTraits(done ? .isSelected : [])
            Text(t.text).font(.fs(.body)).strikethrough(done).foregroundStyle(done ? Color.fsDim : Color.fsText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { editText = t.text; editing = t }
            if !done {
                Menu {
                    priorityPicker(t)
                } label: {
                    PriorityIcon(p: t.priority ?? 0, faint: true).frame(width: 28, height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) { save(todos.filter { $0.id != t.id }) } label: { Label("Delete", systemImage: "trash") }
            Button { router.compose = ComposeRequest(project: project); ComposeDraft.text = t.text } label: { Label("Start", systemImage: "play.fill") }.tint(.accentColor)
        }
        .contextMenu {
            Button { editText = t.text; editing = t } label: { Label("Edit", systemImage: "pencil") }
            Section("Priority") { priorityPicker(t) }
            Button { router.compose = ComposeRequest(project: project); ComposeDraft.text = t.text } label: { Label("Start an agent on it", systemImage: "play.fill") }
            Button(role: .destructive) { save(todos.filter { $0.id != t.id }) } label: { Label("Delete", systemImage: "trash") }
        }
    }

    @ViewBuilder private func priorityPicker(_ t: Todo) -> some View {
        ForEach(groups, id: \.self) { p in
            Button {
                save(todos.map { $0.id == t.id ? Todo(id: t.id, text: t.text, status: t.status, priority: p == 0 ? nil : p, at: t.at) : $0 })
            } label: {
                if (t.priority ?? 0) == p { Label(Priority.label[p], systemImage: "checkmark") } else { Label(Priority.label[p], systemImage: Priority.symbol[p]) }
            }
        }
    }

    private func add() {
        let text = draft.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        save([Todo(id: UUID().uuidString.lowercased().prefix(8).description, text: text, status: "todo", priority: newPriority == 0 ? nil : newPriority, at: Date().timeIntervalSince1970 * 1000)] + todos)
        draft = ""
    }

    private func set(_ t: Todo, status: String) {
        save(todos.map { $0.id == t.id ? Todo(id: t.id, text: t.text, status: status, priority: t.priority, at: t.at) : $0 })
    }

    private func save(_ list: [Todo]) { link.saveTodos(project, list) }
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

extension Link {
    /// The whole to-do list for a project, in the desktop's shape (no priority means none).
    func saveTodos(_ project: String, _ list: [Todo]) {
        let raw = list.map { t -> [String: Any] in
            var o: [String: Any] = ["id": t.id, "text": t.text, "status": t.status, "at": t.at ?? Date().timeIntervalSince1970 * 1000]
            if t.status == "done" { o["done"] = true }
            if let p = t.priority, p > 0 { o["priority"] = p }
            return o
        }
        updateProject(project, ["todos": raw], todos: list)
    }

    /// New to-dos at the top, unsorted, like the desktop's To-do button on a reply.
    func addTodos(_ project: String, _ texts: [String]) {
        let now = Date().timeIntervalSince1970 * 1000
        let have = Set((self.project(project)?.todos ?? []).filter { $0.status != "done" }.map(\.text))
        let fresh = texts.filter { !have.contains($0) }.enumerated().map { i, t in
            Todo(id: UUID().uuidString.lowercased().prefix(8).description, text: t, status: "todo", priority: nil, at: now - Double(i))
        }
        guard !fresh.isEmpty else { toast = "Already in your to-dos."; return }
        saveTodos(project, fresh + (self.project(project)?.todos ?? []))
        toast = "Added \(fresh.count) to-do\(fresh.count == 1 ? "" : "s")."
    }
}
