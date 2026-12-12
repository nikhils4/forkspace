import SwiftUI

extension Agent {
    var color: Color {
        switch stage {
        case "needs": .orange
        case "working": .blue
        case "failed": .red
        default: .green
        }
    }
    var stageLabel: String {
        switch stage {
        case "needs": "Needs you"
        case "working": "Working"
        case "failed": "Failed"
        default: "Ready"
        }
    }
    var when: String {
        let d = Date(timeIntervalSince1970: at / 1000)
        return d.timeIntervalSinceNow > -60 ? "now" : d.formatted(.relative(presentation: .named, unitsStyle: .abbreviated))
    }
}

struct StageDot: View {
    let agent: Agent
    @State private var pulse = false
    var body: some View {
        Circle()
            .fill(agent.color)
            .frame(width: 9, height: 9)
            .opacity(agent.stage == "working" && pulse ? 0.35 : 1)
            .animation(agent.stage == "working" ? .easeInOut(duration: 0.9).repeatForever() : .default, value: pulse)
            .onAppear { pulse = true }
    }
}

struct AgentsView: View {
    @Environment(Link.self) private var link
    @State private var path: [String] = []
    @State private var newOpen = false
    @State private var settingsOpen = false

    private let stages = ["needs", "failed", "working", "ready"]

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if link.status != .online {
                    Section { ConnectionRow() }
                }
                ForEach(stages, id: \.self) { stage in
                    let rows = link.agents.filter { $0.stage == stage }
                    if !rows.isEmpty {
                        Section(rows[0].stageLabel) {
                            ForEach(rows) { a in
                                NavigationLink(value: a.id) { AgentRow(agent: a, project: projectName(a.project)) }
                                    .swipeActions {
                                        Button("Done") { link.markDone(a.id) }.tint(.gray)
                                    }
                            }
                        }
                    }
                }
            }
            .overlay {
                if link.agents.isEmpty && link.status == .online {
                    ContentUnavailableView("No agents", systemImage: "sparkles", description: Text("Start one with the + button. It runs on \(link.pairing?.macName ?? "your Mac")."))
                }
            }
            .navigationTitle(link.demo ? "Demo" : link.pairing?.macName ?? "Forkspace")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { settingsOpen = true } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { newOpen = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("New agent")
                        .disabled(link.projects.isEmpty)
                }
            }
            .navigationDestination(for: String.self) { id in AgentView(agentId: id) }
            .sheet(isPresented: $newOpen) {
                NewAgentView { id in
                    newOpen = false
                    path = [id]
                }
            }
            .sheet(isPresented: $settingsOpen) { SettingsView() }
            .refreshable { link.disconnect(); link.connect() }
            .onChange(of: link.openAgent) { _, id in
                guard let id else { return }
                link.openAgent = nil
                newOpen = false
                settingsOpen = false
                path = [id]
            }
        }
    }

    private func projectName(_ id: String) -> String { link.projects.first { $0.id == id }?.name ?? "" }
}

struct ConnectionRow: View {
    @Environment(Link.self) private var link
    var body: some View {
        HStack(spacing: 10) {
            switch link.status {
            case .connecting:
                ProgressView()
                Text("Connecting…")
            case .macAway:
                Image(systemName: "desktopcomputer.trianglebadge.exclamationmark").foregroundStyle(.orange)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Your Mac is away")
                    Text("Forkspace isn't running there, or the Mac is asleep. Anything you send goes when it's back.").font(.caption).foregroundStyle(.secondary)
                }
            default:
                Image(systemName: "wifi.slash").foregroundStyle(.secondary)
                Text("Offline. Retrying…")
            }
        }
        .font(.subheadline)
    }
}

struct AgentRow: View {
    let agent: Agent
    let project: String
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            StageDot(agent: agent).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
            VStack(alignment: .leading, spacing: 4) {
                Text(agent.title).font(.body.weight(.medium)).lineLimit(2)
                Text(agent.last).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                Text("\(project) · \(agent.when)").font(.caption).foregroundStyle(.tertiary)
            }
        }
        .padding(.vertical, 2)
    }
}
