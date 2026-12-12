import SwiftUI

enum Tab: Hashable { case inbox, agents, projects, settings }

enum Route: Hashable {
    case agent(String)
    case project(String)
    case diff(agent: String, step: String?, title: String)
}

/// Where you are in the app. Opening an agent from anywhere (sidebar, banner, notification)
/// goes through here.
@MainActor @Observable
final class Router {
    var tab: Tab = .inbox
    var inbox: [Route] = []
    var agents: [Route] = []
    var projects: [Route] = []
    var drawer = false
    /// Set to show the new agent sheet; the value picks a project.
    var compose: ComposeRequest?

    func open(_ r: Route) {
        drawer = false
        switch tab {
        case .inbox: inbox.append(r)
        case .agents: agents.append(r)
        case .projects: projects.append(r)
        case .settings:
            tab = .agents
            agents.append(r)
        }
    }

    var atRoot: Bool {
        switch tab {
        case .inbox: inbox.isEmpty
        case .agents: agents.isEmpty
        case .projects: projects.isEmpty
        case .settings: true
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
                NavigationStack(path: $router.inbox) {
                    InboxView().destinations()
                }
                .tabItem { Label("Inbox", systemImage: "tray.full") }
                .badge(link.needsCount)
                .tag(Tab.inbox)

                NavigationStack(path: $router.agents) {
                    AgentsView().destinations()
                }
                .tabItem { Label("Agents", systemImage: "sparkles.rectangle.stack") }
                .tag(Tab.agents)

                NavigationStack(path: $router.projects) {
                    ProjectsView().destinations()
                }
                .tabItem { Label("Projects", systemImage: "folder") }
                .tag(Tab.projects)

                NavigationStack {
                    SettingsView()
                }
                .tabItem { Label("Settings", systemImage: "gearshape") }
                .tag(Tab.settings)
            }
            // Swipe in from the left edge for the sidebar, on a list (not over a back swipe).
            if router.atRoot && !router.drawer {
                Color.clear
                    .frame(width: 18)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 12).onEnded { v in
                        if v.translation.width > 50 { withAnimation(.snappy) { router.drawer = true } }
                    })
                    .padding(.top, 120)
                    .padding(.bottom, 100)
            }
            Drawer()
        }
        .overlay(alignment: .top) { AlertBanner() }
        .sheet(item: $router.compose) { req in
            NewAgentView(request: req)
        }
        .onAppear {
            #if DEBUG
            // Screenshots: -tab agents|projects|settings, -drawer, -project <id>, -compose.
            let args = CommandLine.arguments
            func arg(_ k: String) -> String? { args.firstIndex(of: k).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
            switch arg("-tab") {
            case "agents": router.tab = .agents
            case "projects": router.tab = .projects
            case "settings": router.tab = .settings
            default: break
            }
            if let p = arg("-project") { router.tab = .projects; router.projects = [.project(p)] }
            if let a = arg("-agent") { router.open(.agent(a)) }
            if let a = arg("-diff") { router.open(.diff(agent: a, step: nil, title: "All changes")) }
            if args.contains("-drawer") { router.drawer = true }
            if args.contains("-compose") { router.compose = ComposeRequest() }
            #endif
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
            case let .agent(id): AgentView(id: id)
            case let .project(id): ProjectView(id: id)
            case let .diff(agent, step, title): DiffView(agent: agent, step: step, title: title)
            }
        }
    }

    /// The sidebar button and the new agent button every top level list shares.
    func rootToolbar(_ router: Router) -> some View {
        toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    withAnimation(.snappy) { router.drawer = true }
                } label: {
                    Image(systemName: "sidebar.left")
                }
                .accessibilityLabel("Activity")
            }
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
    var body: some View {
        if link.demo {
            bar("play.circle.fill", "Demo with sample agents. Pair in Settings.", .purple)
        } else {
            switch link.status {
            case .online: EmptyView()
            case .connecting: bar("antenna.radiowaves.left.and.right", "Connecting to \(link.macName)…", .secondary, spin: true)
            case .macAway: bar("moon.zzz.fill", "\(link.macName) is away. Open Forkspace on it, or wake it.", .orange)
            case .offline: bar("wifi.slash", "Offline. Your agents keep running on the Mac.", .secondary)
            }
        }
    }

    private func bar(_ icon: String, _ text: String, _ color: Color, spin: Bool = false) -> some View {
        HStack(spacing: 10) {
            if spin { ProgressView().controlSize(.small) } else { Image(systemName: icon).foregroundStyle(color) }
            Text(text).font(.footnote).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(color.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// A banner when an agent needs you or finishes while you're looking at something else.
struct AlertBanner: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    var body: some View {
        Group {
            if let a = link.alert {
                Button {
                    link.alert = nil
                    router.open(.agent(a.agent))
                } label: {
                    HStack(spacing: 12) {
                        StageDot(stage: a.kind == "needs" ? "needs" : a.kind == "failed" ? "failed" : "ready", size: 11)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(a.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                            Text(a.body).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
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
        .animation(.spring(duration: 0.4), value: link.alert)
    }
}
