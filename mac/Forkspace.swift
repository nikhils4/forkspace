// Forkspace for Mac: a small native window around the Forkspace page on this Mac.
// It chimes and shows notifications itself (from a local event stream), so you hear an agent
// finish even when the window is closed or behind other apps. Cmd-W hides it; Cmd-Q quits.
// Forkspace builds this into ~/Applications/Forkspace.app (Settings → General → Mac app).

import Cocoa
import UserNotifications
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
let env = ProcessInfo.processInfo.environment
let base = URL(string: env["FORKSPACE_URL"] ?? (info["ForkspaceURL"] as? String) ?? "http://localhost:4747")!
/// The downloaded app carries its own Node and Forkspace in Resources. The app built by a git
/// install has neither, and points at that install instead (ForkspaceNode / ForkspaceEntry).
let resources = Bundle.main.resourceURL
let bundledNode = resources.map { $0.appendingPathComponent("node").path }.flatMap { FileManager.default.isExecutableFile(atPath: $0) ? $0 : nil }

/// What your Terminal has that Forkspace needs: PATH (an app opened from Finder gets a bare one,
/// and agents need git, gh, npm and the rest) and how Claude reaches its model (an API key, Bedrock,
/// Vertex, a proxy). Asked of your login shell once, with a time limit. Nothing else is kept.
func loginEnv() -> [String: String] {
  let fallback = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  var out = ["PATH": fallback]
  let p = Process()
  p.executableURL = URL(fileURLWithPath: env["SHELL"] ?? "/bin/zsh")
  p.arguments = ["-ilc", "printf '__FSENV__'; /usr/bin/env -0; printf '__FSENV__'"]
  let pipe = Pipe()
  p.standardOutput = pipe
  p.standardError = FileHandle.nullDevice
  p.standardInput = FileHandle.nullDevice
  guard (try? p.run()) != nil else { return out }
  var data = Data()
  let done = DispatchSemaphore(value: 0)
  DispatchQueue.global().async {
    data = pipe.fileHandleForReading.readDataToEndOfFile()
    done.signal()
  }
  if done.wait(timeout: .now() + 6) == .timedOut { p.terminate(); return out }
  let parts = String(decoding: data, as: UTF8.self).components(separatedBy: "__FSENV__")
  guard parts.count >= 3 else { return out }
  let keep = try! NSRegularExpression(pattern: "^(ANTHROPIC_|AWS_|CLOUD_ML_|VERTEX_|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_USE_[A-Z]+$|CLAUDE_CODE_SKIP_[A-Z]+_AUTH$|GOOGLE_APPLICATION_CREDENTIALS$|HTTPS?_PROXY$|NO_PROXY$|https?_proxy$|no_proxy$)")
  for line in parts[1].split(separator: "\0") {
    guard let eq = line.firstIndex(of: "=") else { continue }
    let k = String(line[..<eq]), v = String(line[line.index(after: eq)...])
    if k == "PATH", v.contains("/") { out["PATH"] = v + ":" + fallback }
    else if keep.firstMatch(in: k, range: NSRange(k.startIndex..., in: k)) != nil { out[k] = v }
  }
  return out
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var titleWatch: NSKeyValueObservation?
  var player: NSSound?
  var lastChime = Date.distantPast
  var starting = false
  var waitingSince: Date?
  /// Your cloud Forkspace, through the SSH tunnel on this Mac. Known once you open it from the page.
  var cloud: URL?
  var cloudEvents: Task<Void, Never>?
  /// Which one the window shows: this Mac's Forkspace or the cloud one.
  var onCloud = false
  /// A notification you clicked from the other side: opened once that side has loaded.
  var pendingOpen: (url: String, cloud: Bool)?

  func applicationDidFinishLaunching(_ note: Notification) {
    buildMenu()
    let config = WKWebViewConfiguration()
    config.mediaTypesRequiringUserActionForPlayback = []
    config.preferences.isElementFullscreenEnabled = true
    // 2: understands "print". 3: can show your cloud Forkspace in this window ("cloud", "local").
    config.applicationNameForUserAgent = "ForkspaceMac/3"
    config.userContentController.add(self, name: "forkspace")
    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = false
    web.allowsMagnification = true
    if #available(macOS 13.3, *) { web.isInspectable = true }
    web.setValue(false, forKey: "drawsBackground")

    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1360, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Forkspace"
    window.minSize = NSSize(width: 820, height: 500)
    window.contentView = web
    window.delegate = self
    window.isReleasedWhenClosed = false
    window.tabbingMode = .disallowed
    window.backgroundColor = NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(white: 0.08, alpha: 1) : .white }
    window.center()
    window.setFrameAutosaveName("ForkspaceMain")
    titleWatch = web.observe(\.title) { [weak self] w, _ in
      MainActor.assumeIsolated { if let t = w.title, !t.isEmpty { self?.window.title = t } }
    }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)

    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.requestAuthorization(options: [.alert, .badge]) { _, _ in }

    if offerMove() { return }
    load()
    _ = listen(base, side: "local")
  }

  /// The downloaded app, opened from the disk image or Downloads: offer to move it to Applications,
  /// where it can update itself and stay put for the background service.
  func offerMove() -> Bool {
    guard bundledNode != nil else { return false }
    let here = Bundle.main.bundleURL
    let home = NSHomeDirectory()
    if here.path.hasPrefix("/Applications/") || here.path.hasPrefix(home + "/Applications/") { return false }
    if UserDefaults.standard.bool(forKey: "ForkspaceStayPut") { return false }
    let a = NSAlert()
    a.messageText = "Move Forkspace to Applications?"
    a.informativeText = "Forkspace needs to be in your Applications folder to keep itself up to date."
    a.addButton(withTitle: "Move to Applications")
    a.addButton(withTitle: "Not Now")
    a.showsSuppressionButton = true
    a.suppressionButton?.title = "Don't ask again"
    NSApp.activate(ignoringOtherApps: true)
    let answer = a.runModal()
    if a.suppressionButton?.state == .on { UserDefaults.standard.set(true, forKey: "ForkspaceStayPut") }
    guard answer == .alertFirstButtonReturn else { return false }
    let fm = FileManager.default
    for dir in ["/Applications", home + "/Applications"] {
      let dest = URL(fileURLWithPath: dir).appendingPathComponent("Forkspace.app")
      do {
        try fm.createDirectory(atPath: dir, withIntermediateDirectories: true)
        // An older copy goes to the Trash, not away for good.
        if fm.fileExists(atPath: dest.path) { try fm.trashItem(at: dest, resultingItemURL: nil) }
        try fm.copyItem(at: here, to: dest)
        let open = Process()
        open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        open.arguments = ["-n", dest.path]
        try open.run()
        NSApp.terminate(nil)
        return true
      } catch { continue }
    }
    let fail = NSAlert()
    fail.messageText = "Couldn't move Forkspace"
    fail.informativeText = "Drag Forkspace into your Applications folder yourself, then open it from there."
    fail.runModal()
    return false
  }

  func load() {
    onCloud = false
    web.load(URLRequest(url: base))
  }
  func loadCloud() {
    guard let cloud else { return load() }
    onCloud = true
    web.load(URLRequest(url: cloud))
  }
  /// The tunnel to the cloud closed (or you forgot the server): forget its address, so nothing else
  /// on that port is ever taken for it, and come back to this Mac if the window was showing it.
  func cloudLost(_ from: URL? = nil) {
    if let from, origin(from) != origin(cloud) { return }
    cloudEvents?.cancel()
    cloudEvents = nil
    cloud = nil
    if pendingOpen?.cloud == true { pendingOpen = nil }
    guard onCloud else { return }
    onCloud = false
    web.loadHTMLString("""
      <meta name="color-scheme" content="light dark"><body style="font:15px -apple-system,system-ui;display:grid;place-items:center;height:90vh;margin:0;color:#888">Can't reach your cloud Forkspace. Back to this Mac…</body>
      """, baseURL: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
      if self?.onCloud == false { self?.load() }
    }
  }
  @objc func backToMac() {
    show()
    if onCloud { load() }
  }

  // ---- window ----
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    window.orderOut(nil)
    return false
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    show()
    return true
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
  func show() {
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
  /** You're looking at the window right now: the page shows it, no banner needed. */
  var looking: Bool { NSApp.isActive && window.isVisible && !window.isMiniaturized && window.isKeyWindow }

  // ---- menu ----
  func buildMenu() {
    let main = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) {
      let top = NSMenuItem()
      let m = NSMenu(title: title)
      items.forEach { m.addItem($0) }
      top.submenu = m
      main.addItem(top)
    }
    func item(_ t: String, _ a: Selector?, _ k: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let i = NSMenuItem(title: t, action: a, keyEquivalent: k)
      i.keyEquivalentModifierMask = mods
      return i
    }
    add("Forkspace", [
      item("About Forkspace", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
      .separator(),
      item("Settings…", #selector(openSettings), ","),
      .separator(),
      item("Hide Forkspace", #selector(NSApplication.hide(_:)), "h"),
      item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Show All", #selector(NSApplication.unhideAllApplications(_:)), ""),
      .separator(),
      item("Quit Forkspace", #selector(NSApplication.terminate(_:)), "q"),
    ])
    add("Edit", [
      item("Undo", Selector(("undo:")), "z"),
      item("Redo", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"),
      item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"),
      item("Paste and Match Style", #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .option, .shift]),
      item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    add("View", [
      item("Reload", #selector(reload), "r"),
      item("Back to This Mac", #selector(backToMac), ""),
      .separator(),
      item("Actual Size", #selector(zoomReset), "0"),
      item("Zoom In", #selector(zoomIn), "="),
      item("Zoom Out", #selector(zoomOut), "-"),
      .separator(),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    let win: [NSMenuItem] = [
      item("Close", #selector(NSWindow.performClose(_:)), "w"),
      item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Zoom", #selector(NSWindow.performZoom(_:)), ""),
      .separator(),
      item("Show Forkspace", #selector(showWindow), "0", [.command, .option]),
    ]
    add("Window", win)
    NSApp.mainMenu = main
    NSApp.windowsMenu = main.items.last?.submenu
  }
  @objc func reload() {
    if sameOrigin(web.url) { web.reload() } else if onCloud { loadCloud() } else { load() }
  }
  @objc func zoomIn() { web.pageZoom = min(3, web.pageZoom + 0.1) }
  @objc func zoomOut() { web.pageZoom = max(0.5, web.pageZoom - 0.1) }
  @objc func zoomReset() { web.pageZoom = 1 }
  @objc func showWindow() { show() }
  @objc func openSettings() {
    show()
    web.evaluateJavaScript("window.postMessage({type:'open',url:'/?settings=1'},'*')")
  }

  // ---- the page talks to us ----
  func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let m = message.body as? [String: Any], let type = m["type"] as? String else { return }
    let d = UserDefaults.standard
    let o = message.frameInfo.securityOrigin
    // Only this Mac's own page may change your tones or send the window to the cloud.
    let fromMac = from(o, base)
    switch type {
    case "cloud":
      // The tunnel's address on this Mac, with the cloud Forkspace's own key.
      guard fromMac, let s = m["url"] as? String, let u = URL(string: s), u.scheme == "http", ["localhost", "127.0.0.1"].contains(u.host ?? "") else { return }
      if origin(u) != origin(cloud) {
        cloudEvents?.cancel()
        cloudEvents = listen(u, side: "cloud")
      }
      cloud = u
      loadCloud()
    case "local":
      if onCloud { load() }
    case "cloudGone" where fromMac:
      cloudLost()
    case "ready":
      // The page listens now: open the task from a notification clicked on the other side.
      // Only from the page of the task's own side: the page being left can still say it while the new one loads.
      if let p = pendingOpen, p.cloud == onCloud, let side = p.cloud ? cloud : base, from(o, side) {
        pendingOpen = nil
        openInPage(p.url)
      }
    case "sounds" where fromMac:
      d.set(m["enabled"] as? Bool ?? true, forKey: "soundOn")
      for k in ["done", "needs"] {
        if let s = m[k] as? String, let data = Data(base64Encoded: s) { d.set(data, forKey: "sound.\(k)") } else { d.removeObject(forKey: "sound.\(k)") }
      }
    case "badge" where fromMac:
      let n = m["n"] as? Int ?? 0
      NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil
    case "preview":
      if let k = m["kind"] as? String { chime(k, force: true) }
    case "print":
      printPage()
    default: break
    }
  }

  // ---- print (the web view ignores window.print): the page's print styles, the system sheet, Save as PDF ----
  func printPage() {
    let pi = NSPrintInfo.shared.copy() as! NSPrintInfo
    pi.horizontalPagination = .fit
    pi.verticalPagination = .automatic
    pi.isHorizontallyCentered = false
    pi.isVerticallyCentered = false
    for side in [\NSPrintInfo.topMargin, \NSPrintInfo.bottomMargin, \NSPrintInfo.leftMargin, \NSPrintInfo.rightMargin] { pi[keyPath: side] = 36 }
    let op = web.printOperation(with: pi)
    op.view?.frame = web.bounds
    op.showsPrintPanel = true
    op.showsProgressPanel = true
    op.runModal(for: window, delegate: self, didRun: #selector(printed(_:success:contextInfo:)), contextInfo: nil)
  }
  @objc func printed(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
    web.evaluateJavaScript("dispatchEvent(new Event('afterprint'))")
  }

  // ---- chime + notifications, straight from the server ----
  /// Chimes from one Forkspace: this Mac's, always, and the cloud's once you've opened it.
  func listen(_ from: URL, side: String) -> Task<Void, Never> {
    var parts = URLComponents(url: from, resolvingAgainstBaseURL: false)!
    parts.path = "/api/mac-events"
    parts.query = nil
    let url = parts.url!
    return Task.detached {
      var req = URLRequest(url: url)
      req.timeoutInterval = 120
      while !Task.isCancelled {
        do {
          let (bytes, resp) = try await URLSession.shared.bytes(for: req)
          if (resp as? HTTPURLResponse)?.statusCode == 200 {
            for try await line in bytes.lines where line.hasPrefix("data: ") {
              guard let json = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(6).utf8)) as? [String: Any] else { continue }
              await MainActor.run { self.attention(json, side: side) }
            }
          }
        } catch {}
        // The cloud's stream only ends when its tunnel does: stop listening, and leave it if it's on screen.
        if side == "cloud" {
          if !Task.isCancelled { await MainActor.run { self.cloudLost(from) } }
          return
        }
        try? await Task.sleep(nanoseconds: 2_000_000_000)
      }
    }
  }

  func attention(_ e: [String: Any], side: String) {
    let kind = e["kind"] as? String ?? "done"
    chime(kind == "needs" ? "needs" : "done")
    // The page on screen shows it already. The other side's news still gets its banner.
    if looking && (side == "cloud") == onCloud { return }
    let c = UNMutableNotificationContent()
    c.title = e["title"] as? String ?? "Forkspace"
    c.body = e["body"] as? String ?? ""
    c.title = side == "cloud" ? "\(c.title) · Cloud" : c.title
    c.userInfo = ["url": e["url"] as? String ?? "/", "side": side]
    let id = e["id"] as? String ?? UUID().uuidString
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
  }

  func chime(_ kind: String, force: Bool = false) {
    let d = UserDefaults.standard
    if !force && d.object(forKey: "soundOn") != nil && !d.bool(forKey: "soundOn") { return }
    if !force && Date().timeIntervalSince(lastChime) < 1.2 { return }
    lastChime = Date()
    if let data = d.data(forKey: "sound.\(kind)") {
      player = NSSound(data: data)
      player?.play()
    } else if d.object(forKey: "sound.\(kind)") == nil && d.object(forKey: "soundOn") == nil {
      NSSound(named: kind == "needs" ? "Ping" : "Glass")?.play()
    }
  }

  nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .list])
  }
  nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    let url = r.notification.request.content.userInfo["url"] as? String ?? "/"
    let cloudSide = r.notification.request.content.userInfo["side"] as? String == "cloud"
    Task { @MainActor in
      self.show()
      // From the side the window isn't showing: switch to it, then open the task once it has loaded.
      if cloudSide && self.cloud == nil {
        // The cloud isn't open now, so its task can't be shown here.
        let a = NSAlert()
        a.messageText = "Open your cloud Forkspace first"
        a.informativeText = "This came from your cloud Forkspace. Open it from Cloud at the bottom of the sidebar, then find the task there."
        a.runModal()
      } else if cloudSide != self.onCloud {
        self.pendingOpen = (url, cloudSide)
        if cloudSide { self.loadCloud() } else { self.load() }
      } else {
        self.openInPage(url)
      }
      done()
    }
  }

  // ---- links and navigation ----
  /// A page's origin as WebKit reports it (port 0 for the scheme's default) is this address's.
  func from(_ o: WKSecurityOrigin, _ u: URL) -> Bool {
    let port = { (scheme: String?) in scheme == "https" ? 443 : 80 }
    return o.protocol == u.scheme && o.host == u.host && (o.port == 0 ? port(o.protocol) : o.port) == (u.port ?? port(u.scheme))
  }
  func origin(_ u: URL?) -> String? { u.flatMap { u in u.host.map { "\(u.scheme ?? "")://\($0):\(u.port ?? 80)" } } }
  /// This Mac's Forkspace, or the cloud one through its tunnel.
  func sameOrigin(_ u: URL?) -> Bool { origin(u) != nil && (origin(u) == origin(base) || origin(u) == origin(cloud)) }
  func openInPage(_ url: String) {
    let arg = (try? String(data: JSONSerialization.data(withJSONObject: url, options: .fragmentsAllowed), encoding: .utf8)) ?? "\"/\""
    web.evaluateJavaScript("window.postMessage({type:'open',url:\(arg)},'*')")
  }

  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
    guard let u = a.request.url else { return decisionHandler(.cancel) }
    if a.shouldPerformDownload { return decisionHandler(.download) }
    // Your own pages (and blank/data frames) stay here; anything else opens in your browser.
    if sameOrigin(u) || ["about", "data", "blob"].contains(u.scheme ?? "") || a.targetFrame?.isMainFrame == false {
      return decisionHandler(.allow)
    }
    NSWorkspace.shared.open(u)
    decisionHandler(.cancel)
  }
  func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
    decisionHandler(r.canShowMIMEType ? .allow : .download)
  }
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
    if let u = a.request.url {
      if sameOrigin(u) { web.load(URLRequest(url: u)) } else { NSWorkspace.shared.open(u) }
    }
    return nil
  }

  // Forkspace isn't running: start it, then keep trying.
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError error: Error) {
    let code = (error as NSError).code
    if code == NSURLErrorCancelled { return }
    // The tunnel closed (this Mac slept, or Forkspace restarted): back to this Mac. Open the cloud again from there.
    // A file handed over as a download (WebKit's 102) isn't a failure.
    if onCloud {
      if !((error as NSError).domain == "WebKitErrorDomain" && code == 102) { cloudLost() }
      return
    }
    startServer()
    if waitingSince == nil { waitingSince = Date() }
    let waited = Date().timeIntervalSince(waitingSince!)
    let msg = waited < 40
      ? "Starting Forkspace…"
      : bundledNode != nil
        ? "Forkspace didn't start. See ~/.forkspace/server.log."
        : "Forkspace didn't start. See ~/.forkspace/server.log, or start it with npm start in the Forkspace folder."
    w.loadHTMLString("""
      <meta name="color-scheme" content="light dark"><body style="font:15px -apple-system,system-ui;display:grid;place-items:center;height:90vh;margin:0;color:#888">\(msg)</body>
      """, baseURL: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + (waited < 40 ? 1 : 5)) { [weak self] in self?.load() }
  }
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    if sameOrigin(w.url) { waitingSince = nil }
    // A page from before "ready": give it a few seconds to start listening, then open the task anyway.
    if let p = pendingOpen, p.cloud == onCloud, sameOrigin(w.url) {
      // Kept after sending: if the page wasn't listening yet, its own "ready" still delivers it.
      DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
        guard let self, let q = self.pendingOpen, q.url == p.url, q.cloud == self.onCloud else { return }
        self.openInPage(q.url)
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
        if let q = self?.pendingOpen, q.url == p.url { self?.pendingOpen = nil }
      }
    }
  }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { onCloud ? loadCloud() : load() }

  func startServer() {
    if starting { return }
    starting = true
    let uid = getuid()
    let plist = NSHomeDirectory() + "/Library/LaunchAgents/dev.forkspace.plist"
    let p = Process()
    if FileManager.default.fileExists(atPath: plist) {
      p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
      p.arguments = ["kickstart", "gui/\(uid)/dev.forkspace"]
    } else if let node = bundledNode ?? info["ForkspaceNode"] as? String,
              let entry = bundledNode != nil ? resources?.appendingPathComponent("app/build/server/index.js").path : info["ForkspaceEntry"] as? String {
      p.executableURL = URL(fileURLWithPath: node)
      p.arguments = [entry]
      p.currentDirectoryURL = URL(fileURLWithPath: entry).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      var e = env
      e["PORT"] = String(base.port ?? 4747)
      if let path = info["ForkspacePath"] as? String { e["PATH"] = path }
      if let home = info["ForkspaceHome"] as? String { e["FORKSPACE_HOME"] = home }
      p.environment = e
      let logDir = (info["ForkspaceHome"] as? String) ?? (NSHomeDirectory() + "/.forkspace")
      try? FileManager.default.createDirectory(atPath: logDir, withIntermediateDirectories: true)
      let logPath = logDir + "/server.log"
      if !FileManager.default.fileExists(atPath: logPath) { FileManager.default.createFile(atPath: logPath, contents: nil) }
      if let log = FileHandle(forWritingAtPath: logPath) {
        log.seekToEndOfFile()
        p.standardOutput = log
        p.standardError = log
      }
    } else { return }
    // The downloaded app asks your shell for its PATH and Claude settings, which can take a moment: not on the main thread.
    let askShell = bundledNode != nil && info["ForkspacePath"] == nil && p.executableURL?.path == bundledNode
    DispatchQueue.global().async {
      if askShell { p.environment?.merge(loginEnv()) { _, shell in shell } }
      try? p.run()
    }
    // Let it try again later if this attempt dies.
    DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in self?.starting = false }
  }

  // ---- things a browser would do ----
  func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping @MainActor ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = p.allowsMultipleSelection
    panel.canChooseDirectories = p.allowsDirectories
    panel.canChooseFiles = true
    panel.beginSheetModal(for: window) { done($0 == .OK ? panel.urls : nil) }
  }
  func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping @MainActor () -> Void) {
    let a = NSAlert()
    a.messageText = m
    a.beginSheetModal(for: window) { _ in done() }
  }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping @MainActor (Bool) -> Void) {
    let a = NSAlert()
    a.messageText = m
    a.addButton(withTitle: "OK")
    a.addButton(withTitle: "Cancel")
    a.beginSheetModal(for: window) { done($0 == .alertFirstButtonReturn) }
  }
  func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt m: String, defaultText: String?, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping @MainActor (String?) -> Void) {
    let a = NSAlert()
    a.messageText = m
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    field.stringValue = defaultText ?? ""
    a.accessoryView = field
    a.addButton(withTitle: "OK")
    a.addButton(withTitle: "Cancel")
    a.window.initialFirstResponder = field
    a.beginSheetModal(for: window) { done($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
  }
  @available(macOS 12.0, *)
  func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
    decisionHandler(o.host == base.host ? .grant : .prompt)
  }

  // Downloads land in ~/Downloads.
  func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler done: @escaping @MainActor (URL?) -> Void) {
    let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
    var url = dir.appendingPathComponent(name)
    var i = 1
    while FileManager.default.fileExists(atPath: url.path) {
      let ext = (name as NSString).pathExtension
      let stem = (name as NSString).deletingPathExtension
      url = dir.appendingPathComponent(ext.isEmpty ? "\(stem) \(i)" : "\(stem) \(i).\(ext)")
      i += 1
    }
    done(url)
  }
  func downloadDidFinish(_ d: WKDownload) {
    if let u = d.progress.fileURL { NSWorkspace.shared.activateFileViewerSelecting([u]) }
  }
}

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = AppDelegate()
  app.delegate = delegate
  app.setActivationPolicy(.regular)
  app.run()
}
