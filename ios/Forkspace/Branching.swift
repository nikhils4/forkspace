import SwiftUI

/// Start a new line from a step: try something else after it, or run it again. The first line stays.
struct BranchTarget: Identifiable {
    let step: Step
    let redo: Bool
    var id: String { "\(step.id)-\(redo)" }
}

struct BranchSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let agent: String
    let target: BranchTarget
    @State private var text = ""
    @State private var sending = false
    @State private var tray = Tray()
    @State private var focused = false

    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && tray.ready.isEmpty }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(target.redo
                         ? "Runs this step again on a new branch. Change the ask if you want it done another way."
                         : "A new branch picks up after this step. The first one stays as it is, and you can switch between them.")
                        .font(.fs(.subheadline)).foregroundStyle(Color.fsDim)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(target.redo ? "The step" : "After").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim)
                        Text(target.step.prompt.isEmpty ? "Team step" : target.step.prompt)
                            .font(.fs(.footnote)).lineLimit(4)
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(target.redo ? "Ask it this time" : "What should it try?").font(.fs(.caption).weight(.semibold)).foregroundStyle(Color.fsDim)
                        ComposerField(text: $text, focused: $focused, placeholder: target.redo ? "Same as before" : "Try a retry instead of waiting…", maxLines: 12)
                            .frame(minHeight: 96, alignment: .top)
                            .padding(12)
                            .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.fsLine))
                        HStack(spacing: 6) {
                            AttachButton(tray: tray)
                            TrayRow(tray: tray)
                        }
                    }
                }
                .padding(16)
            }
            .background(Color.fsPage)
            .navigationTitle(target.redo ? "Run again" : "New branch")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Branch") {
                        let online = link.status == .online && !link.demo
                        sending = online
                        // Online: wait for the Mac, so a refusal keeps what you typed. Offline it's queued.
                        link.branch(agent, from: target.step.id, text: text.trimmingCharacters(in: .whitespacesAndNewlines), redo: target.redo, files: tray.ready) { ok in
                            sending = false
                            if ok && online { dismiss() }
                        }
                        if !online { dismiss() }
                    }
                    .fontWeight(.semibold)
                    .disabled(sending || tray.uploading || (!target.redo && empty))
                }
            }
            .fsBars()
            .onAppear { if !target.redo { focused = true } }
        }
        .presentationDetents([.medium, .large])
        .fsLook()
    }
}

/// Which line you're on, and the others to switch to.
struct BranchPill: View {
    @Environment(Link.self) private var link
    let current: String?
    let lines: [Detail.BranchLine]

    private var on: Detail.BranchLine? { lines.first { $0.id == current } ?? lines.first }

    var body: some View {
        Menu {
            Section("\(lines.count) branches") {
                ForEach(lines) { b in
                    Button { link.switchBranch(b.id) } label: {
                        if b.id == on?.id { Label(b.label, systemImage: "checkmark") }
                        else if b.busy == true { Label(b.label, systemImage: "circle.dotted") }
                        else { Text(b.label) }
                        if let f = b.from { Text("After: \(f)") }
                    }
                }
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "arrow.triangle.branch").foregroundStyle(Color.fsAccent)
                Text(on?.label ?? "Main").foregroundStyle(Color.fsText).lineLimit(1).frame(maxWidth: 110, alignment: .leading)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .bold)).foregroundStyle(Color.fsDim.opacity(0.7))
            }
            .font(.fs(.footnote).weight(.medium))
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(Color.fsPanel, in: Capsule())
            .overlay(Capsule().stroke(Color.fsLine))
        }
        .accessibilityLabel("Branch: \(on?.label ?? "Main")")
    }
}
