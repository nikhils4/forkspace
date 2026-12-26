import LocalAuthentication
import SwiftUI
import UserNotifications

@main
struct ForkspaceApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var macs = Macs()
    private var link: Link { macs.active }
    @Environment(\.scenePhase) private var phase
    @AppStorage("lock") private var lockOn = false
    @State private var locked = false
    /// Came back from the background locked: ask for Face ID once, not on every Face ID sheet closing.
    @State private var wasAway = false
    @State private var offer: PairOffer?

    init() { Look.registerFonts() }

    var body: some Scene {
        WindowGroup {
            ZStack {
                Group {
                    if link.paired { RootView().id(ObjectIdentifier(link)) } else { PairView(offer: $offer, locked: locked) }
                }
                .environment(link)
                .environment(macs)
                if locked { LockView { unlock() } }
            }
            .onChange(of: locked, initial: true) { _, on in LockWindow.show(on) { unlock() } }
            .overlay(alignment: .bottom) { Toast(text: Binding(get: { link.toast }, set: { link.toast = $0; if $0 == nil { link.toastError = false } }), error: link.toastError) }
            .fsLook()
            .onOpenURL(perform: open)
            .onAppear {
                Push.macs = macs
                #if DEBUG
                // Tests: `simctl launch <device> com.nikhils4.forkspace -open <link>` follows a link without the system prompt.
                let args = CommandLine.arguments
                if let i = args.firstIndex(of: "-open"), i + 1 < args.count, let u = URL(string: args[i + 1]) {
                    if let o = PairOffer(u) { offer = o } else { open(u) }
                }
                if args.contains("-demo") { link.startDemo() }
                // Tests: `-add <link>` pairs another Mac, as Settings, Pair another Mac does.
                if let i = args.firstIndex(of: "-add"), i + 1 < args.count, let u = URL(string: args[i + 1]), let o = PairOffer(u) {
                    let l = macs.newLink()
                    Task { try? await l.pair(with: o, phoneName: "Simulator") }
                }
                if let i = args.firstIndex(of: "-mac"), i + 1 < args.count { macs.show(room: args[i + 1]) }
                if let i = args.firstIndex(of: "-theme"), i + 1 < args.count { Look.shared.theme = args[i + 1] }
                if let i = args.firstIndex(of: "-font"), i + 1 < args.count, let f = TextFont(rawValue: args[i + 1]) { Look.shared.text = f }
                if let i = args.firstIndex(of: "-scale"), i + 1 < args.count, let v = Double(args[i + 1]) { Look.shared.scale = v }
                #endif
                if lockOn { locked = true; unlock() }
                if !locked { connect() }
                if link.paired { Push.register() }
            }
            .onChange(of: link.paired) { _, p in if p && !link.demo { Push.ask {} } }
            .onChange(of: phase) { _, p in
                switch p {
                case .active:
                    if !locked { connect() } else if wasAway { unlock() }
                    wasAway = false
                case .background:
                    macs.disconnectAll()
                    link.disconnect()
                    OwnerPass.end()
                    if lockOn { locked = true }
                    wasAway = true
                default:
                    break
                }
            }
        }
    }

    private func open(_ url: URL) {
        if var o = PairOffer(url) {
            // Already paired: a link can't queue up a new Mac for later.
            if link.pairing != nil {
                link.toastError = true
                link.toast = "This phone is already paired. To add a Mac, use Settings, Pair another Mac."
            } else {
                o.fromLink = true
                offer = o
            }
        }
        else if url.host == "agent", let id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "id" })?.value { link.openAgent = id }
    }

    private func connect() {
        macs.connectAll()
        link.connect()
    }

    private func unlock() {
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else {
            locked = false
            connect()
            return
        }
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock Forkspace") { ok, _ in
            Task { @MainActor in
                if ok {
                    OwnerPass.passed()
                    locked = false
                    connect()
                }
            }
        }
    }
}

/// Notifications: ask once, register with Apple, hand the token to the Mac.
@MainActor
enum Push {
    static weak var macs: Macs?
    /// Apple's token for this phone; every Mac gets it.
    static var token: String?
    static var link: Link? { macs?.active }

    static func ask(_ done: @escaping () -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { ok, _ in
            Task { @MainActor in
                if ok { UIApplication.shared.registerForRemoteNotifications() }
                done()
            }
        }
    }

    static func register() {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            guard s.authorizationStatus == .authorized || s.authorizationStatus == .provisional else { return }
            Task { @MainActor in UIApplication.shared.registerForRemoteNotifications() }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ app: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in
            if let m = Push.macs { m.setPushToken(hex) } else { Push.token = hex }
        }
    }

    func application(_: UIApplication, didFailToRegisterForRemoteNotificationsWithError _: Error) {}

    /// With the app open and linked, the in-app banner covers it. Not linked (the Mac pushed because it
    /// can't reach this phone): show it, or nothing would.
    func userNotificationCenter(_: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions {
        let room = n.request.content.userInfo["mac"] as? String
        // The Mac that sent it: when its link is up, its own banner shows in the app instead.
        let online = await MainActor.run {
            let from = room.flatMap { r in Push.macs?.links.first { $0.room == r } } ?? Push.link
            return from?.status == .online
        }
        return online ? [] : [.banner, .sound]
    }

    /// Tapping a notification opens that agent.
    func userNotificationCenter(_: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        var agent = info["agent"] as? String
        var room = info["mac"] as? String
        if agent == nil, let blob = info["f"] as? String, let note = NoteOpener.open(blob) {
            agent = note.agent
            room = note.room
        }
        // A timer or alarm (no agent): opening the app is enough.
        guard let agent, !agent.isEmpty else { return }
        await MainActor.run {
            if let room {
                // From a Mac that's no longer paired: the agent isn't on any Mac here.
                guard Push.macs?.links.contains(where: { $0.room == room }) == true else { return }
                Push.macs?.show(room: room)
            }
            Push.link?.openAgent = agent
        }
    }
}

/// The lock in a window of its own, above everything: an open sheet sits over the app's own window, so a
/// lock drawn in that window would leave the sheet readable and usable.
@MainActor
enum LockWindow {
    private static var window: UIWindow?
    /// Nothing is sent from the app while this is on.
    private(set) static var on = false
    static func show(_ lock: Bool, unlock: @escaping () -> Void) {
        on = lock
        guard lock else { window?.isHidden = true; window = nil; return }
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        guard window == nil, let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let w = UIWindow(windowScene: scene)
        w.windowLevel = .alert + 1
        w.rootViewController = UIHostingController(rootView: LockView(unlock: unlock).fsLook())
        w.isHidden = false
        window = w
    }
}

struct LockView: View {
    let unlock: () -> Void
    var body: some View {
        ZStack {
            Rectangle().fill(.background).ignoresSafeArea()
            VStack(spacing: 16) {
                Image(systemName: "lock.fill").font(.system(size: 34)).foregroundStyle(.secondary)
                Text("Forkspace is locked").font(.fs(.headline))
                Button("Unlock", action: unlock).buttonStyle(.borderedProminent)
            }
        }
    }
}

/// One Face ID check covers the next five minutes, so a run of commands asks once. Leaving the app ends it.
@MainActor
enum OwnerPass {
    static let seconds: TimeInterval = 5 * 60
    private static var at: TimeInterval?
    static var fresh: Bool { at.map { ProcessInfo.processInfo.systemUptime - $0 < seconds } ?? false }
    static func passed() { at = ProcessInfo.processInfo.systemUptime }
    static func end() { at = nil }
}

/// Ask for Face ID (or the passcode) before something that runs on your Mac, when the lock is on.
/// `always`: ask even with the lock off (running a shell command). A check in the last five minutes counts.
@MainActor
func confirmOwner(_ reason: String, always: Bool = false) async -> Bool {
    guard always || UserDefaults.standard.bool(forKey: "lock") else { return true }
    if OwnerPass.fresh { return true }
    let ctx = LAContext()
    var err: NSError?
    guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else { return true }
    let ok = (try? await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
    if ok { OwnerPass.passed() }
    return ok
}

struct Toast: View {
    @Binding var text: String?
    var error = false
    var body: some View {
        Group {
            if let text {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    if error { Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Color.fsDel) }
                    Text(text)
                }
                    .font(.fs(.subheadline).weight(.medium))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(.regularMaterial, in: Capsule())
                    .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
                    .padding(.horizontal, 24)
                    .padding(.bottom, 96)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .task(id: text) {
                        try? await Task.sleep(for: .seconds(error ? 4.5 : 2.4))
                        withAnimation { self.text = nil }
                    }
                    .onTapGesture { withAnimation { self.text = nil } }
            }
        }
        .animation(.spring(duration: 0.35), value: text)
    }
}
