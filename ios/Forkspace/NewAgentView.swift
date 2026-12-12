import SwiftUI

struct NewAgentView: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let opened: (String) -> Void
    @AppStorage("lastProject") private var project = ""
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("Project") {
                    Picker("Project", selection: $project) {
                        ForEach(link.projects) { p in Text(p.name).tag(p.id) }
                    }
                    .pickerStyle(.menu)
                    .labelsHidden()
                }
                Section {
                    TextField("What should it do?", text: $text, axis: .vertical)
                        .lineLimit(4...12)
                        .focused($focused)
                } footer: {
                    Text("It runs on your Mac, in this project, with the project's own permission settings.")
                }
            }
            .navigationTitle("New agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Start") {
                        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
                        link.start(project: project, text: t) { opened($0) }
                        if link.demo { dismiss() }
                    }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || project.isEmpty)
                }
            }
            .onAppear {
                if !link.projects.contains(where: { $0.id == project }) { project = link.projects.first?.id ?? "" }
                focused = true
            }
        }
        .presentationDetents([.medium, .large])
    }
}
