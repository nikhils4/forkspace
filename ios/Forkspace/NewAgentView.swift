import SwiftUI

/// Words to put in the new agent's box when it opens (starting an agent from a to-do).
@MainActor enum ComposeDraft { static var text = ""; static var files: [Attachment] = [] }

/// What you were typing to each agent, kept until you send it (even if the app closes).
@MainActor enum Drafts {
    private static let key = "drafts"
    private static var all: [String: String] = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
    static func get(_ agent: String) -> String { all[agent] ?? "" }
    static func set(_ agent: String, _ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : text
        guard all[agent] != t else { return }
        all[agent] = t
        if all.count > 60 { all = Dictionary(uniqueKeysWithValues: Array(all).suffix(60)) }
        UserDefaults.standard.set(all, forKey: key)
    }
}

/// Start an agent: a page to write on, and everything you can set in one row above the keyboard.
/// Send closes it at once and opens the agent's chat with your words already in it.
struct NewAgentView: View {
    static let draft = "new"
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    let request: ComposeRequest
    @AppStorage("lastProject") private var last = ""
    @State private var project = ""
    /// Other projects it works in too. Tapping a project in the list adds or removes it; the first stays the main one.
    @State private var also: [String] = []
    @State private var team = false
    /// Plan first (Forkspace 0.209): it writes a plan to approve before it changes anything.
    @State private var planFlip: Bool?
    @State private var text = ""
    @State private var tray = Tray()
    @State private var typing = false
    @State private var sent = false

    private var p: Project? { link.project(project) }
    /// Not for a team (it writes a brief) or a Plan only project.
    private var canPlan: Bool { link.canPlan && !team && p != nil && p?.permissionMode != "plan" }
    private var planOn: Bool { canPlan && (planFlip ?? (p?.planFirst == true)) }
    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var can: Bool { !project.isEmpty && !tray.uploading && (!words.isEmpty || !tray.ready.isEmpty) }
    private var todos: [Todo] {
        let all = link.projects.sharedTodos ? link.projects.first?.todos : p?.todos
        return Array((all ?? []).filter { $0.status != "done" }.sorted { ($0.priority ?? 9) < ($1.priority ?? 9) }.prefix(4))
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ComposerField(text: $text, focused: $typing, placeholder: planOn ? "What should it plan? It changes nothing yet…" : "What should it do?", style: .title3, maxLines: 11)
                    .padding(.horizontal, 20).padding(.top, 12)
                if text.isEmpty { ideas.transition(.opacity) }
                // Anywhere on the empty page is the box.
                Color.clear.contentShape(Rectangle()).onTapGesture { typing = true }
            }
            .background(Color.fsPage)
            .safeAreaInset(edge: .bottom, spacing: 0) { bar }
            .navigationTitle("New agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .fsBars()
        }
        .presentationDragIndicator(.visible)
        .onAppear {
            let known = Set(link.projects.map(\.id))
            project = [request.project, known.contains(last) ? last : nil, link.agents.max { $0.at < $1.at }?.project, link.projects.first?.id].compactMap { $0 }.first ?? ""
            team = request.team || p?.team == true
            if !ComposeDraft.text.isEmpty { text = ComposeDraft.text; ComposeDraft.text = ""; tray.restore(ComposeDraft.files); ComposeDraft.files = [] } else { text = Drafts.get(Self.draft) }
            typing = true
        }
        .onDisappear { if !sent { Drafts.set(Self.draft, text) } }
    }

    /// With nothing written yet: your open to-dos, one tap from being the task.
    @ViewBuilder private var ideas: some View {
        if !todos.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Text("From your to-dos").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim).padding(.bottom, 4)
                ForEach(todos) { t in
                    Button { text = t.text } label: {
                        HStack(spacing: 10) {
                            PriorityIcon(p: t.priority ?? 0, faint: true).frame(width: 16)
                            Text(t.text).font(.fs(.subheadline)).foregroundStyle(Color.fsText).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 9).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 20).padding(.top, 22)
        }
    }

    private var bar: some View {
        VStack(alignment: .leading, spacing: 10) {
            if link.projects.isEmpty {
                Text(link.loaded || link.demo ? "No projects yet. Add one in Forkspace on \(Machine.your)." : "Your projects show once \(Machine.your) answers.")
                    .font(.fs(.caption)).foregroundStyle(Color.fsDim)
            }
            TrayRow(tray: tray)
            if let p {
                Text("\(Modes.label(p.permissionMode)) · \(p.model?.isEmpty == false ? p.model! : "default model")")
                    .font(.fs(.caption)).foregroundStyle(Color.fsDim).lineLimit(1).padding(.horizontal, 8)
            }
            HStack(spacing: 8) {
                AttachButton(tray: tray)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        Menu {
                            ForEach(link.projects) { q in
                                Button { flip(q) } label: {
                                    Label(q.name, systemImage: q.id == project || also.contains(q.id) ? "checkmark" : (q.home == true ? "house" : "folder"))
                                }
                            }
                        } label: { chip(p?.home == true ? "house" : "folder", projectLabel) }
                            .menuActionDismissBehavior(.disabled)
                            .accessibilityLabel("Projects: \(projectLabel)")
                        Menu {
                            Picker("How", selection: $team) {
                                Label("Solo: one agent does it", systemImage: "person").tag(false)
                                Label("Team: brief, build, then a review", systemImage: "person.3").tag(true)
                            }
                        } label: { chip(team ? "person.3" : "person", team ? "Team" : "Solo") }
                            .accessibilityLabel(team ? "Team" : "Solo")
                        if canPlan {
                            Button { planFlip = !planOn } label: {
                                Text("Plan").font(.fs(.subheadline).weight(.medium)).foregroundStyle(planOn ? Color.fsPage : Color.fsText)
                                    .padding(.horizontal, 14).frame(height: 36)
                                    .background(planOn ? Color.fsAccent : Color.fsPanel, in: Capsule())
                                    .overlay(Capsule().stroke(planOn ? .clear : Color.fsLine))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Plan")
                            .accessibilityValue(planOn ? "On" : "Off")
                            .accessibilityHint("Plan first: it reads the code and writes a plan for you to approve, changing nothing")
                        }
                    }
                }
                Button(action: start) {
                    Image(systemName: "arrow.up").font(.system(size: 17, weight: .bold))
                        .foregroundStyle(can ? Color.white : Color.fsDim)
                        .frame(width: 40, height: 40)
                        .background(can ? Color.fsAccent : Color.fsRaised, in: Circle())
                }
                .disabled(!can)
                .accessibilityLabel("Start")
                .onReceive(NotificationCenter.default.publisher(for: Composer.testSend)) { _ in start() }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Color.fsPage)
        .overlay(alignment: .top) { Rectangle().fill(Color.fsLine).frame(height: 1) }
    }

    private var projectLabel: String {
        guard let p else { return "Pick a project" }
        let more = also.compactMap { link.project($0)?.name }
        return more.isEmpty ? p.name : more.count == 1 ? "\(p.name) + \(more[0])" : "\(p.name) +\(more.count)"
    }

    /// Add or remove a project. Home works alone: picking it, or another project while it's picked, swaps.
    private func flip(_ q: Project) {
        if q.home == true || p?.home == true {
            project = q.id
            also = []
        } else if q.id == project {
            guard let next = also.first else { return }
            project = next
            also.removeFirst()
        } else if let i = also.firstIndex(of: q.id) {
            also.remove(at: i)
        } else {
            also.append(q.id)
        }
        team = p?.team == true
    }

    private func chip(_ icon: String, _ label: String) -> some View {
        HStack(spacing: 6) {
            Image(systemName: icon).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.fsDim)
            Text(label).font(.fs(.subheadline).weight(.medium)).foregroundStyle(Color.fsText).lineLimit(1)
            Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.fsDim)
        }
        .padding(.horizontal, 12).frame(height: 36)
        .background(Color.fsPanel, in: Capsule())
        .overlay(Capsule().stroke(Color.fsLine))
    }

    private func start() {
        guard can else { return }
        last = project
        sent = true
        let id = Sending.shared.start(project: project, words, tray.ready, team: team, also: also, plan: planOn, link: link)
        text = ""
        Drafts.set(Self.draft, "")
        tray.clear()
        dismiss()
        router.open(.starting(id))
    }
}
