import SwiftUI

/// Text handed to the new agent sheet (from a to-do).
@MainActor enum ComposeDraft { static var text = "" }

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

struct NewAgentView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    let request: ComposeRequest
    @State private var project = ""
    @State private var team = false
    @State private var text = ""
    @State private var tray = Tray()
    @State private var starting = false
    @FocusState private var focused: Bool

    private var p: Project? { link.project(project) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Project").font(.fs(.caption).weight(.semibold)).foregroundStyle(.secondary)
                        Menu {
                            ForEach(link.projects) { p in
                                Button { project = p.id; team = p.team == true } label: {
                                    if p.id == project { Label(p.name, systemImage: "checkmark") } else { Text(p.name) }
                                }
                            }
                        } label: {
                            HStack {
                                Image(systemName: p?.home == true ? "house.fill" : "folder.fill").foregroundStyle(Color.fsAccent)
                                Text(p?.name ?? "Pick a project").foregroundStyle(.primary)
                                Spacer()
                                Image(systemName: "chevron.up.chevron.down").font(.fs(.caption)).foregroundStyle(.secondary)
                            }
                            .padding(12)
                            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        if link.projects.isEmpty {
                            Text(link.loaded || link.demo ? "No projects yet. Add one in Forkspace on your Mac." : "Your projects show once your Mac answers.")
                                .font(.fs(.caption)).foregroundStyle(.secondary)
                        }
                        if let p { Text("\(Modes.label(p.permissionMode)) · \(p.model?.isEmpty == false ? p.model! : "default model")").font(.fs(.caption)).foregroundStyle(.secondary) }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("How").font(.fs(.caption).weight(.semibold)).foregroundStyle(.secondary)
                        HStack(spacing: 10) {
                            mode(false, "Solo", "person.fill", "One agent does it. Quick.")
                            mode(true, "Team", "person.3.fill", "Brief, build, then an adversary checks it.")
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("What should it do?").font(.fs(.caption).weight(.semibold)).foregroundStyle(.secondary)
                        TextField("Fix the flaky login test, then…", text: $text, axis: .vertical)
                            .lineLimit(6...16)
                            .focused($focused)
                            .padding(12)
                            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        HStack(spacing: 6) {
                            AttachButton(tray: tray)
                            if tray.isEmpty { Text("Add a screenshot or a file").font(.fs(.footnote)).foregroundStyle(Color.fsDim) }
                            TrayRow(tray: tray)
                        }
                    }
                }
                .padding(16)
            }
            .background(Color.fsPage)
            .navigationTitle("New agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if starting {
                        ProgressView().controlSize(.small)
                    } else {
                        Button("Start") {
                            let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                            // Offline it waits in the outbox; online, stay open until the Mac takes it.
                            guard link.status == .online else {
                                link.start(project: project, text: t, team: team, files: tray.ready) { id in router.open(.agent(id)) }
                                dismiss(); return
                            }
                            starting = true
                            link.start(project: project, text: t, team: team, files: tray.ready, failed: { starting = false }) { id in
                                dismiss()
                                router.open(.agent(id))
                            }
                        }
                        .fontWeight(.semibold)
                        .disabled(project.isEmpty || tray.uploading || (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && tray.ready.isEmpty))
                    }
                }
            }
            .onAppear {
                project = request.project ?? link.projects.first?.id ?? ""
                team = request.team || link.project(project)?.team == true
                if !ComposeDraft.text.isEmpty { text = ComposeDraft.text; ComposeDraft.text = "" }
                focused = true
            }
        }
        .presentationDragIndicator(.visible)
    }

    private func mode(_ on: Bool, _ title: String, _ icon: String, _ hint: String) -> some View {
        let picked = team == on
        return Button { team = on } label: {
            VStack(alignment: .leading, spacing: 6) {
                Image(systemName: icon).font(.fs(.title3)).foregroundStyle(picked ? Color.fsAccent : .secondary)
                Text(title).font(.fs(.subheadline).weight(.semibold)).foregroundStyle(.primary)
                Text(hint).font(.fs(.caption)).foregroundStyle(.secondary).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: 110, alignment: .topLeading)
            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(picked ? Color.fsAccent : .clear, lineWidth: 2))
        }
        .buttonStyle(.plain)
    }
}
