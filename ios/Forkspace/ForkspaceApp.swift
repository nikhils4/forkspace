import LocalAuthentication
import SwiftUI

@main
struct ForkspaceApp: App {
    @State private var link = Link()
    @Environment(\.scenePhase) private var phase
    @AppStorage("lock") private var lockOn = false
    @State private var locked = false
    @State private var offer: PairOffer?

    var body: some Scene {
        WindowGroup {
            ZStack {
                Group {
                    if link.paired { AgentsView() } else { PairView(offer: $offer) }
                }
                .environment(link)
                if locked { LockView { unlock() } }
            }
            .overlay(alignment: .top) { Toast(text: Binding(get: { link.toast }, set: { link.toast = $0 })) }
            .onOpenURL(perform: open)
            .onAppear {
                #if DEBUG
                // Tests: `simctl launch <device> com.nikhils4.forkspace -open <link>` follows a link without the system prompt.
                if let i = CommandLine.arguments.firstIndex(of: "-open"), i + 1 < CommandLine.arguments.count, let u = URL(string: CommandLine.arguments[i + 1]) { open(u) }
                #endif
                if lockOn { locked = true; unlock() }
                if !locked { link.connect() }
            }
            .onChange(of: phase) { _, p in
                switch p {
                case .active:
                    if !locked { link.connect() }
                case .background:
                    link.disconnect()
                    if lockOn { locked = true }
                default:
                    break
                }
            }
        }
    }

    private func open(_ url: URL) {
        if let o = PairOffer(url) { offer = o }
        else if url.host == "agent", let id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "id" })?.value { link.openAgent = id }
    }

    private func unlock() {
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else {
            locked = false
            link.connect()
            return
        }
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock Forkspace") { ok, _ in
            Task { @MainActor in
                if ok {
                    locked = false
                    link.connect()
                }
            }
        }
    }
}

struct LockView: View {
    let unlock: () -> Void
    var body: some View {
        ZStack {
            Rectangle().fill(.background).ignoresSafeArea()
            VStack(spacing: 16) {
                Image(systemName: "lock.fill").font(.system(size: 34)).foregroundStyle(.secondary)
                Text("Forkspace is locked").font(.headline)
                Button("Unlock", action: unlock).buttonStyle(.borderedProminent)
            }
        }
    }
}

/// Ask for Face ID (or the passcode) before something that runs on your Mac, when the lock is on.
@MainActor
func confirmOwner(_ reason: String) async -> Bool {
    guard UserDefaults.standard.bool(forKey: "lock") else { return true }
    let ctx = LAContext()
    var err: NSError?
    guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else { return true }
    return (try? await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
}

struct Toast: View {
    @Binding var text: String?
    var body: some View {
        Group {
            if let text {
                Text(text)
                    .font(.subheadline.weight(.medium))
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(.regularMaterial, in: Capsule())
                    .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
                    .padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .task(id: text) {
                        try? await Task.sleep(for: .seconds(2.4))
                        withAnimation { self.text = nil }
                    }
            }
        }
        .animation(.spring(duration: 0.35), value: text)
    }
}
