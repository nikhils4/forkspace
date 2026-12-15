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

  func applicationDidFinishLaunching(_ note: Notification) {
    buildMenu()
    let config = WKWebViewConfiguration()
    config.mediaTypesRequiringUserActionForPlayback = []
    config.preferences.isElementFullscreenEnabled = true
    // 2: understands "print".
    config.applicationNameForUserAgent = "ForkspaceMac/2"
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
    listen()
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

  func load() { web.load(URLRequest(url: base)) }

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
    if sameOrigin(web.url) { web.reload() } else { load() }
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
    switch type {
    case "sounds":
      d.set(m["enabled"] as? Bool ?? true, forKey: "soundOn")
      for k in ["done", "needs"] {
        if let s = m[k] as? String, let data = Data(base64Encoded: s) { d.set(data, forKey: "sound.\(k)") } else { d.removeObject(forKey: "sound.\(k)") }
      }
    case "badge":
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
  func listen() {
    let url = base.appendingPathComponent("api/mac-events")
    Task.detached {
      var req = URLRequest(url: url)
      req.timeoutInterval = 120
      while true {
        do {
          let (bytes, resp) = try await URLSession.shared.bytes(for: req)
          if (resp as? HTTPURLResponse)?.statusCode == 200 {
            for try await line in bytes.lines where line.hasPrefix("data: ") {
              guard let json = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(6).utf8)) as? [String: Any] else { continue }
              await MainActor.run { self.attention(json) }
            }
          }
        } catch {}
        try? await Task.sleep(nanoseconds: 2_000_000_000)
      }
    }
  }

  func attention(_ e: [String: Any]) {
    let kind = e["kind"] as? String ?? "done"
    chime(kind == "needs" ? "needs" : "done")
    if looking { return }
    let c = UNMutableNotificationContent()
    c.title = e["title"] as? String ?? "Forkspace"
    c.body = e["body"] as? String ?? ""
    c.userInfo = ["url": e["url"] as? String ?? "/"]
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
    Task { @MainActor in
      self.show()
      let arg = (try? String(data: JSONSerialization.data(withJSONObject: url, options: .fragmentsAllowed), encoding: .utf8)) ?? "\"/\""
      _ = try? await self.web.evaluateJavaScript("window.postMessage({type:'open',url:\(arg)},'*')")
      done()
    }
  }

  // ---- links and navigation ----
  func sameOrigin(_ u: URL?) -> Bool { u?.host == base.host && (u?.port ?? 80) == (base.port ?? 80) && u?.scheme == base.scheme }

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
  }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { load() }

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
