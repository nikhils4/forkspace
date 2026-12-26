import SwiftUI
import UserNotifications

struct SettingsView: View {
    @Environment(Link.self) private var link
    @Environment(Macs.self) private var macs
    @State private var adding: Link?
    @AppStorage("lock") private var lockOn = false
    @AppStorage("notifyNeeds") private var notifyNeeds = true
    @AppStorage("notifyDone") private var notifyDone = true
    @State private var confirmUnpair = false
    @State private var naming = false
    @State private var newName = ""
    @State private var notifyStatus: UNAuthorizationStatus = .notDetermined
    @State private var showLook = CommandLine.arguments.contains("-appearance")
    /// The Mac's cloud server, if it has one.
    @State private var cloud: CloudServer?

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

            if let r = link.repeats {
                Section {
                    NavigationLink { RepeatsView() } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "clock").foregroundStyle(Color.fsAccent).frame(width: 22)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Repeats")
                                Text(r.isEmpty ? "Tasks \(Machine.your) runs by itself" : "\(r.filter(\.on).count) on").font(.fs(.caption)).foregroundStyle(Color.fsDim)
                            }
                        }
                    }
                }
            }

            Section(header: Text("Mac").font(.fs(.footnote)).foregroundStyle(Color.fsDim)) {
                if link.demo {
                    LabeledContent("Name", value: "Demo")
                } else {
                    Button { newName = link.macName; naming = true } label: {
                        LabeledContent("Name") {
                            HStack(spacing: 6) {
                                Text(link.macName)
                                Image(systemName: "pencil").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                            }
                        }
                    }
                    .tint(.primary)
                    .accessibilityHint("Rename")
                }
                LabeledContent("Status") {
                    HStack(spacing: 6) {
                        Circle().fill(link.status == .online ? .green : link.status == .connecting ? .yellow : .gray).frame(width: 8, height: 8)
                        Text(statusText)
                    }
                }
                if let r = link.pairing?.relay, let host = URL(string: r)?.host() {
                    LabeledContent("Relay", value: host)
                }
                LabeledContent("Code on this phone", value: link.showCode ? "Shown" : "Stays on the \(Machine.noun)")
                if link.status == .online || link.demo { MacUpdateRow() }
                if link.status == .online && !Machine.cloud { CloudServerRow(info: $cloud) }
                if !link.demo {
                    Button { adding = macs.newLink() } label: {
                        Label("Pair another Mac", systemImage: "plus.circle")
                    }
                }
            }
            // The cloud server's version each time the link comes up (the Mac may have just updated), then
            // every few seconds while it updates, so its step stays current.
            .task(id: "\(link.status == .online)\(cloud?.busy == true)") {
                guard link.status == .online, !Machine.cloud else { return }
                link.cloudServer { cloud = $0 }
                while cloud?.busy == true && !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(3))
                    link.cloudServer { cloud = $0 }
                }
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
                Text("Sealed on \(Machine.your) and opened on this phone. Apple and the relay only see that something happened.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            }
            .onChange(of: notifyNeeds) { _, _ in macs.refreshPrefs() }
            .onChange(of: notifyDone) { _, _ in macs.refreshPrefs() }

            Section {
                Toggle("Require Face ID", isOn: $lockOn)
            } footer: {
                Text("Asks when you open the app, and before you allow something or let agents run without asking.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            }

            Section {
                DisclosureGroup("How this is kept private") {
                    Text("""
                    \(Machine.Your) runs every agent and keeps every file. This phone sends what you ask for and shows what \(Machine.your) reports.

                    The phone and the \(Machine.noun) share a key made when you paired. Every message is sealed with it, so the relay that passes them along can't read or change them. The key never leaves this phone, not even in backups.

                    Remove this phone on \(Machine.your) (Settings, Phone) and it can't reach \(Machine.your) again. Turn off Show code on your phone there to keep code on the \(Machine.noun).
                    """)
                    .font(.fs(.footnote))
                    .foregroundStyle(.secondary)
                }
                SwiftUI.Link("Privacy policy", destination: URL(string: "https://forkspace-app.netlify.app/privacy")!)
            }

            Section {
                Button(link.demo ? "Leave the demo" : macs.many ? "Unpair from \(link.macName)" : "Unpair this phone", role: .destructive) {
                    if link.demo { link.unpair() } else { confirmUnpair = true }
                }
            } footer: {
                Text("Forkspace \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""))").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            }
        }
        .fsRow() }
        .fsList()
        .navigationDestination(isPresented: $showLook) { AppearanceView() }
        .fsTitle("Settings")
        .fsBars()
        .task { refresh() }
        .sheet(item: $adding) { l in
            AddMacSheet(cancel: { adding = nil })
                .environment(l)
                .overlay(alignment: .bottom) { Toast(text: Binding(get: { l.toast }, set: { l.toast = $0 }), error: l.toastError) }
                .fsLook()
        }
        .alert("Name this \(Machine.noun)", isPresented: $naming) {
            TextField(link.macOwnName.isEmpty ? "Name" : link.macOwnName, text: $newName)
            Button("Save") { link.nickname(newName) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Only on this phone. Leave it empty to use the \(Machine.noun)'s own name.")
        }
        .confirmationDialog("Unpair from \(link.macName)?", isPresented: $confirmUnpair, titleVisibility: .visible) {
            Button("Unpair", role: .destructive) {
                // Unpairing shows the next Mac (or pairing), so the note goes there.
                if !link.unpair() {
                    macs.active.toastError = true
                    macs.active.toast = "\(Machine.Your) was away. Remove this phone there too, in Settings, Phone."
                }
            }
        } message: {
            Text(macs.many ? "Your other Macs stay paired. Your agents keep running on this one." : "Your agents keep running on the \(Machine.noun). Pair again any time.")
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

/// The Mac's Forkspace version, and Update when a newer one is out: the desktop's Settings → Updates.
struct MacUpdateRow: View {
    @Environment(Link.self) private var link
    @State private var info: MacUpdate?
    @State private var checking = false
    @State private var confirm = false
    @State private var gone = false

    private var next: MacUpdate.Release? { info?.releases?.first }

    var body: some View {
        if !gone {
            Group {
                LabeledContent("Forkspace") {
                    HStack(spacing: 8) {
                        if checking { ProgressView().controlSize(.mini) }
                        Text(info.map { "\($0.version)" } ?? "…").monospacedDigit()
                    }
                }
                if let next {
                    Button { confirm = true } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Update \(Machine.your) to \(next.version)").fontWeight(.semibold)
                            if let n = next.notes?.first { Text(n.replacingOccurrences(of: "**", with: "")).font(.fs(.caption)).foregroundStyle(Color.fsDim).lineLimit(2) }
                        }
                    }
                } else if info?.restartPending == true {
                    Text("Newer code is on the \(Machine.noun). Restart Forkspace there to finish.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                } else if info?.channel == "none" {
                    Text("This \(Machine.noun) updates through npm, not from here.").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
                } else if info != nil {
                    Button("Check for updates") { load(force: true) }.disabled(checking)
                }
            }
            .task { load(force: false) }
            .confirmationDialog("Update \(Machine.your) to \(next?.version ?? "")?", isPresented: $confirm, titleVisibility: .visible) {
                Button("Update now") { link.applyMacUpdate() }
            } message: {
                Text("Forkspace on \(Machine.your) restarts, and this phone reconnects in a minute. It won't update while an agent is working.")
            }
        }
    }

    private func load(force: Bool) {
        checking = true
        link.macUpdate(check: force) { u, err in
            checking = false
            if let u { info = u; if force && (u.releases ?? []).isEmpty { link.toast = "\(Machine.Your) is up to date." } }
            // A Mac older than 0.131 can't answer this: leave the row out.
            else if err != nil && info == nil { gone = true }
        }
    }
}

/// The cloud server this Mac set up, and Update when the Mac runs a newer Forkspace: the desktop's
/// Settings → Cloud. The Mac runs the update over SSH, so it needs to be on. Hidden when there's none.
struct CloudServerRow: View {
    @Environment(Link.self) private var link
    @Binding var info: CloudServer?
    @State private var confirm = false

    var body: some View {
        if let s = info, s.ready {
            LabeledContent("Cloud server") {
                HStack(spacing: 8) {
                    if s.busy == true { ProgressView().controlSize(.mini) }
                    Text(s.version ?? "…").monospacedDigit()
                }
            }
            if s.busy == true {
                Text(s.step.map { "\($0)…" } ?? "Updating…").font(.fs(.footnote)).foregroundStyle(Color.fsDim)
            } else if s.behind, let mine = s.mine {
                Button { confirm = true } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Update cloud server to \(mine)").fontWeight(.semibold)
                        if let e = s.error { Text(e).font(.fs(.caption)).foregroundStyle(Color.fsDel).lineLimit(3) }
                    }
                }
                .confirmationDialog("Update the cloud server to \(mine)?", isPresented: $confirm, titleVisibility: .visible) {
                    Button("Update now") { link.updateCloudServer { link.cloudServer { info = $0 } } }
                } message: {
                    Text("\(Machine.Your) updates it over SSH, so keep \(Machine.your) on. Agents working there stop, and your chats there are kept. A few minutes.")
                }
            }
        }
    }
}

/// Pair another Mac: the pairing screen, for a new link that joins the list once it pairs.
struct AddMacSheet: View {
    let cancel: () -> Void
    @State private var offer: PairOffer?
    var body: some View { PairView(offer: $offer, cancel: cancel) }
}

extension Link: Identifiable {}
