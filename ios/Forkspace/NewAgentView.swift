import SwiftUI

/// Text handed to the new agent sheet (from a to-do).
@MainActor enum ComposeDraft { static var text = "" }

struct NewAgentView: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    let request: ComposeRequest
    @State private var project = ""
    @State private var team = false
    @State private var text = ""
    @FocusState private var focused: Bool

    private var p: Project? { link.project(project) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Project").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Menu {
                            ForEach(link.projects) { p in
                                Button { project = p.id; team = p.team == true } label: {
                                    if p.id == project { Label(p.name, systemImage: "checkmark") } else { Text(p.name) }
                                }
                            }
                        } label: {
                            HStack {
                                Image(systemName: "folder.fill").foregroundStyle(Color.accentColor)
                                Text(p?.name ?? "Pick a project").foregroundStyle(.primary)
                                Spacer()
                                Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(.secondary)
                            }
                            .padding(12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        if let p { Text("\(Modes.label(p.permissionMode)) · \(p.model?.isEmpty == false ? p.model! : "default model")").font(.caption).foregroundStyle(.secondary) }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("How").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        HStack(spacing: 10) {
                            mode(false, "Solo", "person.fill", "One agent does it. Quick.")
                            mode(true, "Team", "person.3.fill", "Brief, build, then an adversary checks it.")
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("What should it do?").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        TextField("Fix the flaky login test, then…", text: $text, axis: .vertical)
                            .lineLimit(6...16)
                            .focused($focused)
                            .padding(12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
                .padding(16)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("New agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Start") {
                        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                        link.start(project: project, text: t, team: team) { id in router.open(.agent(id)) }
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .disabled(project.isEmpty || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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
                Image(systemName: icon).font(.title3).foregroundStyle(picked ? Color.accentColor : .secondary)
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                Text(hint).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: 110, alignment: .topLeading)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(picked ? Color.accentColor : .clear, lineWidth: 2))
        }
        .buttonStyle(.plain)
    }
}
