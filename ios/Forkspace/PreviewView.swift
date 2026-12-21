import SwiftUI
import WebKit

// A project's app, open on this phone. The web view's address is made up (fsapp://…): every page,
// script and API call it asks for is caught here and sent sealed to the Mac, which fetches it from
// the project's app address on localhost. The phone never reaches the Mac's network directly.

struct PreviewTarget: Identifiable {
    let project: String
    #if DEBUG
    /// Tests: `-project <id> -preview` opens it once.
    nonisolated(unsafe) static var testShown = false
    #endif
    var id: String { project }
}

struct PreviewSheet: View {
    @Environment(Link.self) private var link
    @Environment(\.dismiss) private var dismiss
    let project: String
    @State private var box = PreviewBox()

    private var info: Project? { link.project(project) }

    var body: some View {
        NavigationStack {
            Group {
                if info?.app == nil {
                    ContentUnavailableView {
                        Label("Can't open this app", systemImage: "iphone.slash")
                    } description: {
                        Text("Turn on Settings → Phone → Open your apps on your phone on \(Machine.your), and set the project's app address.")
                    }
                } else {
                    PreviewWeb(box: box, link: link, project: project)
                        .overlay(alignment: .top) {
                            if box.loading { ProgressView(value: max(0.05, box.progress)).progressViewStyle(.linear).tint(Color.accentColor) }
                        }
                }
            }
            .background(Color.fsPage)
            .navigationTitle(info?.name ?? "App")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .safeAreaInset(edge: .bottom) { if info?.app != nil { bar } }
            .fsBars()
        }
    }

    /// Back, where you are in the app, and Reload.
    private var bar: some View {
        HStack(spacing: 12) {
            Button { box.view?.goBack() } label: { Image(systemName: "chevron.backward").frame(width: 36, height: 36) }
                .disabled(!box.canGoBack)
                .accessibilityLabel("Back")
            VStack(spacing: 2) {
                Text("\(info?.app ?? "")\(box.path == "/" ? "" : box.path)")
                    .font(.fs(.caption).monospaced())
                    .lineLimit(1)
                    .truncationMode(.middle)
                Label("Through \(Machine.your), sealed", systemImage: "lock.fill")
                    .font(.fs(.caption2))
                    .foregroundStyle(Color.fsDim)
            }
            .frame(maxWidth: .infinity)
            Button { box.reload() } label: { Image(systemName: "arrow.clockwise").frame(width: 36, height: 36) }
                .accessibilityLabel("Reload")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(.bar)
        .overlay(alignment: .top) { Rectangle().fill(Color.fsLine).frame(height: 1) }
    }
}

/// The web view and what the toolbar shows about it.
@MainActor @Observable
final class PreviewBox {
    @ObservationIgnored weak var view: WKWebView?
    var loading = false
    var progress = 0.0
    var canGoBack = false
    var path = "/"
    @ObservationIgnored var observers: [NSKeyValueObservation] = []
    @ObservationIgnored var home: URL?

    func reload() {
        guard let v = view else { return }
        // A page that never loaded has nothing to reload: start again from its address.
        if v.url == nil, let home { v.load(URLRequest(url: home)) } else { v.reload() }
    }
}

struct PreviewWeb: UIViewRepresentable {
    let box: PreviewBox
    let link: Link
    let project: String

    func makeUIView(context: Context) -> WKWebView {
        let scheme = PreviewScheme(link: link, project: project, start: link.project(project)?.appHome)
        let config = WKWebViewConfiguration()
        config.userContentController.addUserScript(WKUserScript(source: PreviewScheme.quietSockets, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        config.setURLSchemeHandler(scheme, forURLScheme: PreviewScheme.scheme)
        let v = WKWebView(frame: .zero, configuration: config)
        v.allowsBackForwardNavigationGestures = true
        v.navigationDelegate = context.coordinator
        v.uiDelegate = context.coordinator
        box.view = v
        box.home = scheme.home
        box.observers = [
            v.observe(\.isLoading) { w, _ in Task { @MainActor in box.loading = w.isLoading } },
            v.observe(\.estimatedProgress) { w, _ in Task { @MainActor in box.progress = w.estimatedProgress } },
            v.observe(\.canGoBack) { w, _ in Task { @MainActor in box.canGoBack = w.canGoBack } },
            v.observe(\.url) { w, _ in Task { @MainActor in box.path = PreviewScheme.pathOf(w.url) } },
        ]
        v.load(URLRequest(url: scheme.home))
        return v
    }

    func updateUIView(_ v: WKWebView, context: Context) {}

    func makeCoordinator() -> Keeper { Keeper() }

    /// The app stays in the preview; a link to anywhere else opens in Safari.
    final class Keeper: NSObject, WKNavigationDelegate, WKUIDelegate {
        /// window.open() inside the app: there's one window, so it opens there.
        @MainActor func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                if url.scheme == PreviewScheme.scheme { webView.load(action.request) }
                else if url.scheme == "http" || url.scheme == "https" { UIApplication.shared.open(url) }
            }
            return nil
        }

        @MainActor func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.allow) }
            // A link or window.open() for a new window: open it here, there's only one.
            if action.targetFrame == nil, url.scheme == PreviewScheme.scheme {
                webView.load(action.request)
                return decisionHandler(.cancel)
            }
            guard action.targetFrame?.isMainFrame != false, url.scheme != PreviewScheme.scheme, url.scheme != "about" else { return decisionHandler(.allow) }
            if url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto" || url.scheme == "tel" { UIApplication.shared.open(url) }
            decisionHandler(.cancel)
        }
    }

    static func dismantleUIView(_ v: WKWebView, coordinator: Keeper) {
        v.stopLoading()
        (v.configuration.urlSchemeHandler(forURLScheme: PreviewScheme.scheme) as? PreviewScheme)?.close()
    }
}

/// Catches every request to fsapp://… and answers it with what the Mac sent back.
final class PreviewScheme: NSObject, WKURLSchemeHandler {
    static let scheme = "fsapp"
    static let quietSockets = #"""
(() => {
  // The preview has no live connection to the dev server: its live-reload socket waits quietly
  // instead of failing, so the dev client doesn't keep reloading the page. Reload shows changes.
  if (location.protocol !== 'fsapp:' && !location.hostname.endsWith('.forkspace-app.invalid')) return;
  const W = window.WebSocket;
  if (!W || W.__fsQuiet) return;
  class Quiet extends EventTarget {
    constructor(url) { super(); this.url = String(url); this.readyState = 0; this.protocol = ''; this.extensions = ''; this.bufferedAmount = 0; this.binaryType = 'blob'; this.onopen = this.onclose = this.onerror = this.onmessage = null; }
    send() {}
    close() {}
  }
  const Fake = function (url, p) {
    try { if (new URL(url, location.href).host === location.host) return new Quiet(url); } catch (e) {}
    return p === undefined ? new W(url) : new W(url, p);
  };
  Fake.prototype = W.prototype;
  Object.assign(Fake, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3, __fsQuiet: true });
  window.WebSocket = Fake;
})();
"""#
    private weak var link: Link?
    private let project: String
    /// The page's made-up address. Its own host per project, so apps don't share storage.
    let home: URL
    /// Requests the web view still wants, and the Mac request each is waiting on.
    private var live: [ObjectIdentifier: String] = [:]

    /// The page's own origin. A request from any other page (an outside site in a frame) is refused.
    private let origin: String

    @MainActor init(link: Link, project: String, start: String?) {
        self.link = link
        self.project = project
        let host = project.lowercased().filter { ($0.isLetter && $0.isASCII) || $0.isNumber || $0 == "-" }
        origin = "\(Self.scheme)://\(host.isEmpty ? "app" : host)"
        let path = start.flatMap { $0.hasPrefix("/") && !$0.hasPrefix("//") ? $0 : nil } ?? "/"
        home = URL(string: origin + path) ?? URL(string: origin + "/")!
    }

    static func pathOf(_ url: URL?) -> String {
        guard let url, let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return "/" }
        let p = c.percentEncodedPath.isEmpty ? "/" : c.percentEncodedPath
        return c.percentEncodedQuery.map { "\(p)?\($0)" } ?? p
    }

    @MainActor func close() {
        for id in live.values { link?.cancelWeb(id) }
        live = [:]
    }

    @MainActor func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let req = task.request
        guard let url = req.url else { return task.didFailWithError(URLError(.badURL)) }
        let body = req.httpBody ?? req.httpBodyStream.map(Self.read)
        // A page loads itself (it's the main document, asked for as HTML); a script or fetch() is part of one.
        let page = req.mainDocumentURL == url && (req.value(forHTTPHeaderField: "Accept") ?? "").hasPrefix("text/html")
        // Called from another page (an outside site in a frame of your app): refused, so it can't act signed in.
        let from = req.value(forHTTPHeaderField: "Origin")
        let referer = req.value(forHTTPHeaderField: "Referer")
        if (from.map { $0 != origin } ?? false) || (!page && (referer.map { !$0.hasPrefix(origin + "/") } ?? false)) {
            return reply(task, url: url, status: 403, headers: ["content-type": "text/plain"], body: Data("Only your app can call your app.".utf8))
        }
        // (WebKit leaves out the Referer on this page's own requests too, so a missing one can't be refused here.)
        send(task, url: url, method: req.httpMethod ?? "GET", path: Self.pathOf(url), headers: req.allHTTPHeaderFields ?? [:], body: body, page: page, hops: 0)
    }

    @MainActor func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        if let id = live.removeValue(forKey: ObjectIdentifier(task)) { link?.cancelWeb(id) }
    }

    @MainActor private func send(_ task: WKURLSchemeTask, url: URL, method: String, path: String, headers: [String: String], body: Data?, page: Bool, hops: Int) {
        guard let link else { return task.didFailWithError(URLError(.notConnectedToInternet)) }
        let key = ObjectIdentifier(task)
        // Held before asking: a refusal can come back at once, inside link.web.
        live[key] = ""
        let id = link.web(project: project, method: method, path: path, headers: headers, body: body) { [weak self] answer, error in
            guard let self, self.live.removeValue(forKey: key) != nil else { return }
            guard let answer else {
                return self.reply(task, url: url, status: 502, headers: ["content-type": "text/html; charset=utf-8"], body: Self.problem(error ?? "Couldn't reach \(Machine.your)."))
            }
            // Web views don't follow a redirect from here: a page goes there itself, a fetch is followed for it.
            if (300...399).contains(answer.status), answer.headers["location"] != nil, hops >= 5 {
                return self.reply(task, url: url, status: 502, headers: ["content-type": "text/plain"], body: Data("Too many redirects.".utf8))
            }
            if (300...399).contains(answer.status), let to = answer.headers["location"] {
                if page {
                    let js = String(decoding: (try? JSONSerialization.data(withJSONObject: [to], options: .fragmentsAllowed)) ?? Data("[\"/\"]".utf8), as: UTF8.self)
                    return self.reply(task, url: url, status: 200, headers: ["content-type": "text/html; charset=utf-8"], body: Data("<!doctype html><script>location.replace(\(js)[0])</script>".utf8))
                }
                if to.hasPrefix("/") {
                    let keep = answer.status == 307 || answer.status == 308
                    return self.send(task, url: url, method: keep ? method : "GET", path: to, headers: headers, body: keep ? body : nil, page: false, hops: hops + 1)
                }
                return self.reply(task, url: url, status: 502, headers: ["content-type": "text/plain"], body: Data("Your app sent this request somewhere else (\(to)), which only works for a whole page.".utf8))
            }
            self.reply(task, url: url, status: answer.status, headers: answer.headers, body: answer.body)
        }
        if live[key] != nil { live[key] = id }
    }

    @MainActor private func reply(_ task: WKURLSchemeTask, url: URL, status: Int, headers: [String: String], body: Data) {
        var h = headers
        h["content-length"] = String(body.count)
        guard let res = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: h) else { return task.didFailWithError(URLError(.badServerResponse)) }
        task.didReceive(res)
        task.didReceive(body)
        task.didFinish()
    }

    private static func read(_ s: InputStream) -> Data {
        var out = Data()
        s.open()
        defer { s.close() }
        var buf = [UInt8](repeating: 0, count: 64 * 1024)
        while s.hasBytesAvailable, out.count <= 1024 * 1024 {
            let n = s.read(&buf, maxLength: buf.count)
            if n <= 0 { break }
            out.append(buf, count: n)
        }
        return out
    }

    private static func problem(_ text: String) -> Data {
        let esc = text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        return Data("<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><body style='font:17px -apple-system;padding:32px 24px;color:#666'><h3 style='color:#222'>Couldn't load your app</h3><p>\(esc)</p></body>".utf8)
    }
}
