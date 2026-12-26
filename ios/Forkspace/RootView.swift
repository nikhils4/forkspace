import SwiftUI

enum Tab: Hashable { case agents, history, todo, settings }

enum Route: Hashable {
    case agent(String)
    /// A new agent the Mac is still making.
    case starting(UUID)
    case project(String)
    case changes(agent: String, step: String?)
    case file(DiffSet, Int)
}

/// Where you are in the app. Opening an agent from anywhere (sidebar, banner, notification)
/// goes through here.
@MainActor @Observable
final class Router {
    var tab: Tab = .agents
    var agents: [Route] = []
    var history: [Route] = []
    var todo: [Route] = []
    var drawer = false
    /// Set to show the new agent sheet; the value picks a project.
    var compose: ComposeRequest?

    func open(_ r: Route) {
        drawer = false
        switch tab {
        case .history: history.append(r)
        case .todo: todo.append(r)
        default:
            tab = .agents
            // From the sidebar drawer: swap the open agent instead of stacking pages.
            if case .starting = agents.last { agents.removeLast() }
            if case .agent = r, case .agent = agents.last { agents[agents.count - 1] = r } else { agents.append(r) }
        }
    }

    /// Change something that didn't go: its words and files go back in the box they came from.
    func edit(_ u: Unsent, _ link: Link) {
        link.dismiss(u)
        if u.op == "new" {
            ComposeDraft.text = u.text
            ComposeDraft.files = u.files
            compose = ComposeRequest(project: u.project)
        } else if let a = u.agent {
            put = (a, u)
            link.openLine(a, u.branch)
            if agents.last != .agent(a) { open(.agent(a)) }
        }
    }
    /// Words on their way back to an agent's box.
    var put: (agent: String, u: Unsent)?

    /// The Mac made the agent: its page takes the place of the one that was waiting, if you're still on it.
    func started(_ id: UUID, _ agent: String) {
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) {
            if let i = agents.lastIndex(of: .starting(id)) { agents[i] = .agent(agent) }
            if let i = history.lastIndex(of: .starting(id)) { history[i] = .agent(agent) }
            if let i = todo.lastIndex(of: .starting(id)) { todo[i] = .agent(agent) }
        }
    }
}

struct ComposeRequest: Identifiable {
    let id = UUID()
    var project: String?
    var team = false
}

struct RootView: View {
    @Environment(Link.self) private var link
    @State private var router = Router()
    @State private var drag: CGFloat = 0

    var body: some View {
        @Bindable var router = router
        ZStack(alignment: .leading) {
            TabView(selection: $router.tab) {
                NavigationStack(path: $router.agents) {
                    SidebarHome().destinations()
                }
                .tabItem { Label("Agents", systemImage: "sidebar.left") }
                .badge(link.needsCount)
                .tag(Tab.agents)

                NavigationStack(path: $router.history) {
                    HistoryView().destinations()
                }
                .tabItem { Label("History", systemImage: "clock") }
                .tag(Tab.history)

                NavigationStack(path: $router.todo) {
                    AllTodosView().destinations()
                }
                .tabItem { Label("To-do", systemImage: "checklist") }
                .tag(Tab.todo)

                NavigationStack {
                    SettingsView()
                }
                .tabItem { Label("Settings", systemImage: "gearshape") }
                .tag(Tab.settings)
            }
            Drawer()
        }
        .overlay(alignment: .top) { AlertBanner() }
        .overlay(alignment: .top) { RingBanner() }
        .sheet(item: $router.compose) { req in
            NewAgentView(request: req).fsLook()
        }
        .onAppear {
            #if DEBUG
            // Screenshots: -tab agents|projects|settings, -drawer, -project <id>, -compose.
            let args = CommandLine.arguments
            func arg(_ k: String) -> String? { args.firstIndex(of: k).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
            switch arg("-tab") {
            case "history": router.tab = .history
            case "todo": router.tab = .todo
            case "settings": router.tab = .settings
            default: break
            }
            if let p = arg("-project") { router.agents = [.project(p)] }
            if let a = arg("-agent") { link.openLine(a, arg("-line")); router.open(.agent(a)) }
            if let a = arg("-diff") { router.open(.changes(agent: a, step: nil)) }
            if args.contains("-drawer") { router.drawer = true }
            if args.contains("-compose") { router.compose = ComposeRequest() }
            #endif
            // Switched here from another Mac's banner or notification: open that agent.
            if let id = link.openAgent {
                link.openAgent = nil
                router.open(.agent(id))
            }
        }
        .onChange(of: link.openAgent) { _, id in
            guard let id else { return }
            link.openAgent = nil
            router.open(.agent(id))
        }
        .environment(router)
    }
}

extension View {
    /// Every screen a list can push.
    func destinations() -> some View {
        navigationDestination(for: Route.self) { r in
            switch r {
            case let .agent(id): AgentView(id: id).id(id)
            case let .starting(id): StartingView(id: id)
            case let .project(id): ProjectView(id: id)
            case let .changes(agent, step): ChangesPage(agent: agent, step: step)
            case let .file(set, i): FileDiffPage(diff: set, index: i)
            }
        }
    }

    /// The sidebar button and the new agent button every top level list shares.
    func rootToolbar(_ router: Router) -> some View {
        toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    router.compose = ComposeRequest()
                } label: {
                    Image(systemName: "square.and.pencil")
                }
                .accessibilityLabel("New agent")
            }
        }
    }
}

/// Connection state, shown at the top of each list when it isn't plain sailing.
struct ConnectionBar: View {
    @Environment(Link.self) private var link
    /// Reconnecting takes a moment each time you open the app. With the last lists already on screen,
    /// it's only worth a line when it takes longer.
    @State private var long = false
    var body: some View {
        content.task(id: link.status) {
            long = false
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled { long = true }
        }
    }

    @ViewBuilder private var content: some View {
        if link.demo {
            bar("play.circle.fill", "Demo with sample agents. Pair in Settings.", .fsAccent)
        } else {
            switch link.status {
            case .online:
                if link.stale, link.slow, link.loaded { bar("hourglass", "\(link.macName) is slow to answer. This is from \(Fmt.at(link.asOf)).", StageStyle.amber) } else { Color.clear.frame(height: 0) }
            case .connecting: if link.loaded && !long { Color.clear.frame(height: 0) } else { bar("antenna.radiowaves.left.and.right", "Connecting to \(link.macName)…", .secondary, spin: true) }
            case .macAway: bar("moon.zzz.fill", "\(link.macName) is away. Open Forkspace on it, or wake it.\(pending)", StageStyle.amber)
            case .offline: bar("wifi.slash", "Offline. Your agents keep running on the \(Machine.noun).\(pending)", .secondary, retry: true)
            }
        }
    }

    private var pending: String { link.waiting > 0 ? " \(link.waiting) waiting to send." : "" }

    private func bar(_ icon: String, _ text: String, _ color: Color, spin: Bool = false, retry: Bool = false) -> some View {
        HStack(spacing: 10) {
            if spin { ProgressView().controlSize(.small) } else { Image(systemName: icon).foregroundStyle(color) }
            Text(text).font(.fs(.footnote)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            if retry { Button("Try now") { link.retryNow() }.font(.fs(.footnote).weight(.medium)).tint(.fsAccent) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(color.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// A banner when an agent needs you or finishes while you're looking at something else.
struct AlertBanner: View {
    @Environment(Macs.self) private var macs
    @Environment(Router.self) private var router
    var body: some View {
        Group {
            if let (link, a) = macs.banner {
                let other = link !== macs.active
                Button {
                    link.alert = nil
                    if other {
                        link.openAgent = a.agent
                        macs.show(link)
                    } else {
                        router.open(.agent(a.agent))
                    }
                } label: {
                    HStack(spacing: 12) {
                        StageDot(stage: a.kind == "needs" ? "needs" : a.kind == "failed" ? "failed" : "ready", size: 11)
                        VStack(alignment: .leading, spacing: 2) {
                            if other { Text(link.macName).font(.fs(.caption).weight(.medium)).foregroundStyle(.secondary).lineLimit(1) }
                            Text(a.title).font(.fs(.subheadline).weight(.semibold)).lineLimit(1)
                            Text(a.body).font(.fs(.footnote)).foregroundStyle(.secondary).lineLimit(2)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.fs(.caption).weight(.semibold)).foregroundStyle(.tertiary)
                    }
                    .padding(14)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .shadow(color: .black.opacity(0.15), radius: 16, y: 6)
                    .padding(.horizontal, 12)
                }
                .buttonStyle(.plain)
                .transition(.move(edge: .top).combined(with: .opacity))
                .gesture(DragGesture().onEnded { v in if v.translation.height < -10 { withAnimation { link.alert = nil } } })
                .task(id: a.id) {
                    try? await Task.sleep(for: .seconds(5))
                    withAnimation { if link.alert?.id == a.id { link.alert = nil } }
                }
            }
        }
        .animation(.spring(duration: 0.4), value: macs.banner?.alert)
    }
}
