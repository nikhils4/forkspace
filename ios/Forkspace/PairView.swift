import AVFoundation
import SwiftUI

struct PairView: View {
    @Environment(Link.self) private var link
    @Binding var offer: PairOffer?
    var locked = false
    /// Pairing a second Mac from Settings: no demo, and a way back.
    var cancel: (() -> Void)? = nil
    /// A link from outside the app asked to pair: nothing happens until you agree.
    @State private var asking: PairOffer?
    @State private var scanning = false
    @State private var pasting = false
    @State private var pasted = ""
    @State private var busy = false
    @State private var job: Task<Void, Never>?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            VStack(spacing: 28) {
                Spacer()
                VStack(spacing: 14) {
                    Image(systemName: "point.3.connected.trianglepath.dotted")
                        .font(.system(size: 44, weight: .light))
                        .foregroundStyle(.tint)
                    Text("Forkspace").font(.fs(.largeTitle).bold())
                    Text("Run the agents on your Mac from here. Reply, start new ones, and allow or deny what they ask.")
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 24)
                }
                VStack(alignment: .leading, spacing: 10) {
                    step(1, "On your Mac, open Forkspace.")
                    step(2, "Go to Settings, then Phone, and tap Pair a phone.")
                    step(3, "Scan the code it shows.")
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 14))
                .padding(.horizontal, 20)
                Spacer()
                VStack(spacing: 12) {
                    if busy {
                        ProgressView("Pairing…").padding(.top, 12)
                        Button("Cancel") { job?.cancel() }.font(.fs(.subheadline))
                    } else {
                        Button { scanning = true } label: {
                            Label("Scan the code", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity).padding(.vertical, 6)
                        }
                        .buttonStyle(.borderedProminent)
                        HStack(spacing: 20) {
                            Button("Paste a link") { pasting = true }
                            if cancel == nil { Button("Try a demo") { link.startDemo() } }
                        }
                        .font(.fs(.subheadline))
                    }
                    if let error {
                        Text(error).font(.fs(.footnote)).foregroundStyle(.fsDel).multilineTextAlignment(.center)
                    }
                }
                .padding(.horizontal, 20)
                Text("Messages between this phone and your Mac are sealed end to end. The relay between them can't read any of it.")
                    .font(.fs(.caption))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 32)
                    .padding(.bottom, 8)
            }
            .sheet(isPresented: $scanning) {
                ScannerSheet { url in
                    scanning = false
                    if let o = PairOffer(url) { offer = o } else { error = "That isn't a Forkspace pairing code." }
                }
            }
            .alert("Paste the pairing link", isPresented: $pasting) {
                TextField("forkspace://pair?…", text: $pasted)
                Button("Pair") {
                    if let u = URL(string: pasted.trimmingCharacters(in: .whitespacesAndNewlines)), let o = PairOffer(u) { offer = o } else { error = "That isn't a Forkspace pairing link." }
                    pasted = ""
                }
                Button("Cancel", role: .cancel) { pasted = "" }
            } message: {
                Text("On your Mac, tap Copy link under the code.")
            }
            .alert("Pair with \(asking?.macName ?? "Mac")?", isPresented: Binding(get: { asking != nil && !locked && !busy }, set: { if !$0 { asking = nil } }), presenting: asking) { o in
                Button("Pair") { start(o) }
                Button("Cancel", role: .cancel) {}
            } message: { o in
                Text("A link asked to pair this phone through \(o.relayHost). Only pair if you just made this code yourself, in your own Forkspace.")
            }
            .toolbar {
                if let cancel {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { job?.cancel(); cancel() } }
                }
            }
            .onChange(of: offer?.secret) { _, _ in go() }
            .onChange(of: locked) { _, _ in go() }
            .onAppear { go() }
            // Pair another Mac, swiped away: a pairing still going would switch Macs after you left.
            .onDisappear { if cancel != nil { job?.cancel() } }
        }
    }

    /// A code you scanned or pasted here pairs at once. A forkspace:// link asks first, and never behind the lock.
    private func go() {
        guard let o = offer, !busy, !locked else { return }
        offer = nil
        if o.fromLink { asking = o } else { start(o) }
    }

    private func start(_ o: PairOffer) {
        guard !busy else { return }
        busy = true
        error = nil
        job = Task {
            do {
                try await link.pair(with: o, phoneName: UIDevice.current.name)
                link.toast = "Paired with \(link.pairing?.shownName ?? o.macName)"
            } catch is CancellationError {
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
            busy = false
            job = nil
        }
    }

    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(n)").font(.fs(.footnote).monospacedDigit().bold()).frame(width: 22, height: 22).background(Circle().fill(.tint.opacity(0.15)))
            Text(text).font(.fs(.callout))
        }
    }
}

struct ScannerSheet: View {
    let found: (URL) -> Void
    @Environment(\.dismiss) private var dismiss
    /// nil until the camera question is answered: the camera starts only once it's allowed.
    @State private var denied: Bool?

    var body: some View {
        NavigationStack {
            ZStack {
                if denied == true {
                    ContentUnavailableView("No camera access", systemImage: "camera", description: Text("Allow the camera in Settings, or use Paste a link instead."))
                } else if denied == false {
                    QRScanner(found: found).ignoresSafeArea()
                    RoundedRectangle(cornerRadius: 24).strokeBorder(.white.opacity(0.9), lineWidth: 3).frame(width: 240, height: 240)
                }
            }
            .navigationTitle("Scan the code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .task {
                switch AVCaptureDevice.authorizationStatus(for: .video) {
                case .notDetermined: denied = !(await AVCaptureDevice.requestAccess(for: .video))
                case .authorized: denied = false
                default: denied = true
                }
            }
        }
    }
}

struct QRScanner: UIViewControllerRepresentable {
    let found: (URL) -> Void
    func makeUIViewController(context: Context) -> ScannerController { ScannerController(found: found) }
    func updateUIViewController(_ vc: ScannerController, context: Context) {}
}

final class ScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let session = AVCaptureSession()
    private let found: (URL) -> Void
    private var done = false

    init(found: @escaping (URL) -> Void) {
        self.found = found
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        guard let cam = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: cam), session.canAddInput(input) else { return }
        session.addInput(input)
        let out = AVCaptureMetadataOutput()
        guard session.canAddOutput(out) else { return }
        session.addOutput(out)
        out.setMetadataObjectsDelegate(self, queue: .main)
        out.metadataObjectTypes = [.qr]
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.bounds
        view.layer.addSublayer(layer)
        DispatchQueue.global(qos: .userInitiated).async { [session] in session.startRunning() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        view.layer.sublayers?.first?.frame = view.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        DispatchQueue.global(qos: .userInitiated).async { [session] in session.stopRunning() }
    }

    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let s = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue, let url = URL(string: s) else { return }
        // Hop to the main actor instead of asserting we're on it: a code read must never crash the app.
        Task { @MainActor [weak self] in
            guard let self, !self.done else { return }
            self.done = true
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            self.found(url)
        }
    }
}
