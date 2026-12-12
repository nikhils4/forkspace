import SwiftUI
import UserNotifications

struct SettingsView: View {
    @Environment(Link.self) private var link
    @AppStorage("lock") private var lockOn = false
    @AppStorage("notifyNeeds") private var notifyNeeds = true
    @AppStorage("notifyDone") private var notifyDone = true
    @State private var confirmUnpair = false
    @State private var notifyStatus: UNAuthorizationStatus = .notDetermined
    @State private var showLook = CommandLine.arguments.contains("-appearance")

    var body: some View {
        Form { Group {
            Section {
                NavigationLink { AppearanceView() } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "paintpalette").foregroundStyle(Color.fsAccent).frame(width: 22)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Appearance")
                            Text("\(Look.shared.theme == "system" ? "Match iPhone" : Theme.of(Look.shared.theme).label) · \(Look.shared.text.label)").font(.fs(.caption)).foregroundStyle(Color.fsDim)
                        }
                    }
                }
            }

            Section(header: Text("Mac").font(.fs(.footnote)).foregroundStyle(Color.fsDim)) {
                LabeledContent("Name", value: link.demo ? "Demo" : link.macName)
                LabeledContent("Status") {
                    HStack(spacing: 6) {
                        Circle().fill(link.status == .online ? .green : link.status == .connecting ? .yellow : .gray).frame(width: 8, height: 8)
                        Text(statusText)
                    }
                }
                if let r = link.pairing?.relay, let host = URL(string: r)?.host() {
                    LabeledContent("Relay", value: host)
                }
                LabeledContent("Code on this phone", value: link.showCode ? "Shown" : "Stays on the Mac")
            }

            Section {
                if notifyStatus == .denied {
                    Button("Turn on notifications in Settings") {
                        if let u = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(u) }
                    }
                } else if notifyStatus == .notDetermined {
                    Button("Turn on notifications") { Push.ask { refresh() } }
                }
                Toggle("When an agent needs you", isOn: $notifyNeeds)
                Toggle("When an agent finishes", isOn: $notifyDone)
            } header: {
                Text("Notifications").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            } footer: {
                Text("Sealed on your Mac and opened on this phone. Apple and the relay only see that something happened.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            }
            .onChange(of: notifyNeeds) { _, _ in link.refreshPrefs() }
            .onChange(of: notifyDone) { _, _ in link.refreshPrefs() }

            Section {
                Toggle("Require Face ID", isOn: $lockOn)
            } footer: {
                Text("Asks when you open the app, and before you allow something or let agents run without asking.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            }

            Section {
                DisclosureGroup("How this is kept private") {
                    Text("""
                    Your Mac runs every agent and keeps every file. This phone sends what you ask for and shows what your Mac reports.

                    The phone and the Mac share a key made when you paired. Every message is sealed with it, so the relay that passes them along can't read or change them. The key never leaves this phone, not even in backups.

                    Remove this phone on your Mac (Settings, Phone) and it can't reach your Mac again. Turn off Show code on your phone there to keep code on the Mac.
                    """)
                    .font(.fs(.footnote))
                    .foregroundStyle(.secondary)
                }
                SwiftUI.Link("Privacy policy", destination: URL(string: "https://forkspace-app.netlify.app/privacy")!)
            }

            Section {
                Button(link.demo ? "Leave the demo" : "Unpair this phone", role: .destructive) {
                    if link.demo { link.unpair() } else { confirmUnpair = true }
                }
            } footer: {
                Text("Forkspace \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""))").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            }
        }
        .fsRow() }
        .fsList()
        .navigationDestination(isPresented: $showLook) { AppearanceView() }
        .navigationTitle("Settings")
        .fsBars()
        .task { refresh() }
        .confirmationDialog("Unpair from \(link.macName)?", isPresented: $confirmUnpair, titleVisibility: .visible) {
            Button("Unpair", role: .destructive) { link.unpair() }
        } message: {
            Text("Your agents keep running on the Mac. Pair again any time.")
        }
    }

    private func refresh() {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            Task { @MainActor in notifyStatus = s.authorizationStatus }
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
