import SwiftUI

struct SettingsView: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    @AppStorage("lock") private var lockOn = false
    @State private var confirmUnpair = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Mac") {
                    LabeledContent("Name", value: link.demo ? "Demo" : link.pairing?.macName ?? "")
                    LabeledContent("Status", value: statusText)
                    if let r = link.pairing?.relay, let host = URL(string: r)?.host() {
                        LabeledContent("Relay", value: host)
                    }
                }
                Section {
                    Toggle("Require Face ID", isOn: $lockOn)
                } footer: {
                    Text("Asks when you open the app and before you allow anything on your Mac.")
                }
                Section {
                    DisclosureGroup("How this is kept private") {
                        Text("""
                        Your Mac runs every agent and keeps every file. This phone only sends what you ask for and shows what your Mac reports: titles, what Claude said, and one line per command. Never file contents or diffs.

                        The phone and the Mac share a key made when you paired. Every message is sealed with it, so the relay that passes them along can't read or change them. The key never leaves this phone, not even in backups.

                        Remove this phone on your Mac (Settings, Phone) and it can't reach your Mac again.
                        """)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    }
                }
                Section {
                    Button(link.demo ? "Leave the demo" : "Unpair this phone", role: .destructive) {
                        if link.demo { link.unpair(); dismiss() } else { confirmUnpair = true }
                    }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .confirmationDialog("Unpair from \(link.pairing?.macName ?? "this Mac")?", isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button("Unpair", role: .destructive) {
                    link.unpair()
                    dismiss()
                }
            } message: {
                Text("Your agents keep running on the Mac. Pair again any time.")
            }
        }
    }

    private var statusText: String {
        switch link.status {
        case .online: "Connected"
        case .connecting: "Connecting"
        case .macAway: "Mac is away"
        case .offline: "Offline"
        }
    }
}
