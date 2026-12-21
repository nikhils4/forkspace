package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.Machine
import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.nikhils4.forkspace.Link
import com.nikhils4.forkspace.WebAnswer
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

// A project's app, open on this phone. The web view's address is made up (https://<id>.forkspace-app.invalid):
// every page, script and API call it asks for is caught here and sent sealed to the Mac, which
// fetches it from the project's app address on localhost. The phone never reaches the Mac's network.

data class PreviewTarget(val project: String)

@Composable
fun PreviewSheet(project: String, onDismiss: () -> Unit) {
    val link = LocalLink.current
    val info = link.project(project)
    var view by remember { mutableStateOf<WebView?>(null) }
    var loading by remember { mutableStateOf(true) }
    var progress by remember { mutableFloatStateOf(0f) }
    var canGoBack by remember { mutableStateOf(false) }
    var path by remember { mutableStateOf("/") }
    val bridge = remember(info?.appHome) { PreviewBridge(link, project, info?.appHome) }
    DisposableEffect(bridge) { onDispose { bridge.close() } }
    DisposableEffect(Unit) { onDispose { view?.destroy() } }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler { if (view?.canGoBack() == true) view?.goBack() else onDismiss() }
        Column(Modifier.fillMaxSize().background(C.page).statusBarsPadding().imePadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f))
                Text(info?.name ?: "App", style = fs(Fs.headline), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) { BarButton("Done", onDismiss, strong = true) }
            }
            if (info?.app == null) {
                Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Can't open this app", style = fs(Fs.title3), color = C.text)
                    Text(
                        "Turn on Settings → Phone → Open your apps on your phone on ${Machine.your}, and set the project's app address.",
                        style = fs(Fs.body), color = C.dim, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 8.dp),
                    )
                }
                return@Column
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    onRelease = { it.destroy() },
                    factory = { ctx ->
                        bridge.makeView(ctx,
                            onLoading = { l -> loading = l },
                            onProgress = { p -> progress = p },
                            onPage = { w, u -> canGoBack = w.canGoBack(); path = PreviewBridge.pathOf(u) },
                        ).also { view = it }
                    },
                )
                if (loading) LinearProgressIndicator(progress = { progress.coerceAtLeast(0.05f) }, modifier = Modifier.fillMaxWidth(), color = C.accent, trackColor = C.line)
            }
            HorizontalDivider(thickness = 0.5.dp, color = C.line)
            Row(Modifier.fillMaxWidth().background(C.panel).navigationBarsPadding().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                RoundIcon("chevron.left", "Back", { view?.goBack() }, enabled = canGoBack)
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("${info.app}${if (path == "/") "" else path}", style = fsMono(Fs.caption), color = C.text, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon(sym("lock.fill"), null, tint = C.dim, modifier = Modifier.size(11.dp))
                        Text("Through ${Machine.your}, sealed", style = fs(Fs.caption2), color = C.dim)
                    }
                }
                RoundIcon("arrow.clockwise", "Reload", { bridge.reload(view) })
            }
        }
    }
}

/** Catches the web view's requests and answers them with what the Mac sent back. */
class PreviewBridge(private val link: Link, private val project: String, start: String?) {
    private val host = project.lowercase().filter { it in 'a'..'z' || it in '0'..'9' || it == '-' }.ifEmpty { "app" } + ".forkspace-app.invalid"
    private val origin = "https://$host"
    val home = origin + (start?.takeIf { it.startsWith("/") && !it.startsWith("//") } ?: "/")
    /** Request bodies the page handed over (Android doesn't give them to the catcher), by key, with when. */
    private val bodies = ConcurrentHashMap<String, Pair<Long, ByteArray>>()
    /** Mac requests still open, and the web view thread waiting on each, so closing the screen frees them. */
    private val open = ConcurrentHashMap<String, CountDownLatch>()
    @Volatile private var closed = false

    fun close() {
        closed = true
        for ((id, wait) in open) { link.cancelWeb(id); wait.countDown() }
        open.clear()
    }

    fun reload(v: WebView?) {
        val w = v ?: return
        // A page that never loaded has nothing to reload: start again from its address.
        if (w.url.isNullOrEmpty() || w.url == "about:blank") w.loadUrl(home) else w.reload()
    }

    @SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
    fun makeView(ctx: android.content.Context, onLoading: (Boolean) -> Unit, onProgress: (Float) -> Unit, onPage: (WebView, String?) -> Unit): WebView {
        val w = WebView(ctx)
        w.settings.javaScriptEnabled = true
        w.settings.domStorageEnabled = true
        w.settings.allowFileAccess = false
        w.settings.allowContentAccess = false
        // Bodies of fetch() and XHR come over this, from the app's own page only.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addWebMessageListener(w, "fsBody", setOf(origin)) { _, msg, _, _, _ ->
                val s = msg.data ?: return@addWebMessageListener
                val cut = s.indexOf(':')
                if (cut !in 1..64) return@addWebMessageListener
                // One a request never picked up (it was called off) goes after a minute, or when there are too many.
                val now = System.currentTimeMillis()
                bodies.entries.removeIf { now - it.value.first > 60_000 }
                if (bodies.size >= 64) bodies.entries.minByOrNull { it.value.first }?.let { bodies.remove(it.key) }
                bodies[s.substring(0, cut)] = now to runCatching { Base64.getDecoder().decode(s.substring(cut + 1)) }.getOrDefault(ByteArray(0))
            }
            WebViewCompat.addDocumentStartJavaScript(w, BODY_SHIM, setOf(origin))
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) WebViewCompat.addDocumentStartJavaScript(w, QUIET_SOCKETS, setOf(origin))
        w.webChromeClient = object : android.webkit.WebChromeClient() {
            override fun onProgressChanged(view: WebView, p: Int) { onProgress(p / 100f) }
        }
        w.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) { onLoading(true); onPage(view, url) }
            override fun onPageFinished(view: WebView, url: String?) { onLoading(false); onPage(view, url) }
            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) { onPage(view, url) }
            // The app stays in the preview; a link to anywhere else opens in the browser.
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                if (!req.isForMainFrame || req.url.host == host) return false
                if (req.url.scheme in setOf("http", "https", "mailto", "tel")) runCatching { view.context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, req.url)) }
                return true
            }
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? {
                if (req.url.host != host) return null
                return answer(req)
            }
        }
        w.loadUrl(home)
        return w
    }

    /** Runs on the web view's own thread, which may wait for the Mac. */
    private fun answer(req: WebResourceRequest): WebResourceResponse {
        val headers = HashMap(req.requestHeaders)
        // A request from any other page (an outside site in a frame) is refused.
        val from = headers.entries.firstOrNull { it.key.equals("origin", true) }?.value
        // Called from another page (an outside site in a frame of your app): refused, so it can't act signed in.
        val referer = headers.entries.firstOrNull { it.key.equals("referer", true) }?.value
        if ((from != null && from != origin) || (!req.isForMainFrame && referer != null && !referer.startsWith("$origin/")))
            return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), "Only your app can call your app.".toByteArray().inputStream())
        // Nothing says it's from your app's page: the Mac sends it without your sign-in.
        val own = headers.keys.firstOrNull { it.equals("x-fs-own", true) }?.let { headers.remove(it) } != null
        if (!req.isForMainFrame && !own && from == null && referer == null) headers["x-fs-anon"] = "1"
        val key = headers.keys.firstOrNull { it.equals("x-fs-body", true) }?.let { headers.remove(it) }
        var body: ByteArray? = null
        val form = headers.keys.firstOrNull { it.equals("x-fs-form", true) }?.let { headers.remove(it) } != null
        if (key == "-") body = ByteArray(0)
        else if (key != null) {
            // The page posts the body just before the request: give it a moment to land.
            val until = System.currentTimeMillis() + 3000
            while (body == null && System.currentTimeMillis() < until) {
                body = bodies.remove(key)?.second
                if (body == null) Thread.sleep(5)
            }
            // Never send the request without the body it had.
            if (body == null) return WebResourceResponse("text/plain", "utf-8", 400, "Bad Request", emptyMap(), "The request lost its body on the way. Try again.".toByteArray().inputStream())
        } else if (req.method != "GET" && req.method != "HEAD") {
            // Android hides this request's body (a form the page script couldn't take over): never send it empty.
            return problem("Your phone couldn't send this form's contents. Try it on ${Machine.your}.")
        }
        var method = req.method
        var path = pathOf(req.url.toString())
        repeat(6) { hop ->
            val got = ask(method, path, headers, body) ?: return problem("Couldn't reach ${Machine.your}.")
            val (a, err) = got
            if (a == null) return problem(err ?: "Couldn't reach ${Machine.your}.")
            // A web view doesn't follow a redirect from here: a page goes there itself, a fetch is followed for it.
            val to = a.headers["location"]
            if (a.status in 300..399 && to != null && hop >= 5) return problem("Too many redirects.")
            if (a.status in 300..399 && to != null) {
                if (req.isForMainFrame) return html(200, "<!doctype html><script>location.replace(${quote(to)})</script>")
                if (to.startsWith("/")) {
                    if (a.status != 307 && a.status != 308) { method = "GET"; body = null }
                    path = to
                    return@repeat
                }
                // A form leaves the app (a sign-in elsewhere): the page goes there, like a browser would.
                if (form) return WebResourceResponse("text/plain", "utf-8", 200, "OK", mapOf("x-fs-final" to to), ByteArray(0).inputStream())
                return WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway", emptyMap(), "Your app sent this request somewhere else ($to), which only works for a whole page.".toByteArray().inputStream())
            }
            // Followed for the page: a form sent through fetch goes to where it ended up.
            return response(a, if (hop > 0) path else null)
        }
        return problem("Too many redirects.")
    }

    private fun ask(method: String, path: String, headers: Map<String, String>, body: ByteArray?): Pair<WebAnswer?, String?>? {
        if (closed) return null
        val done = CountDownLatch(1)
        var out: Pair<WebAnswer?, String?>? = null
        val id = link.web(project, method, path, headers, body) { a, e -> out = a to e; done.countDown() }
        open[id] = done
        if (closed) { link.cancelWeb(id); done.countDown() }
        // The link gives up by itself when the Mac goes quiet; this only guards against never hearing back.
        val ok = done.await(10, TimeUnit.MINUTES)
        open.remove(id)
        if (!ok) { link.cancelWeb(id); return null to "${Machine.Your} took too long to answer." }
        return out ?: (null to "Closed.")
    }

    private fun response(a: WebAnswer, final: String? = null): WebResourceResponse {
        val type = a.headers["content-type"] ?: "application/octet-stream"
        val mime = type.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
        val charset = Regex("charset=\"?([^\";]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)
        // Android takes statuses 100 to 599 except redirects, which never get here as the page's answer.
        val status = if (a.status in 300..399 || a.status !in 100..599) 200 else a.status
        return WebResourceResponse(mime, charset, status, reason(status), if (final != null) a.headers + ("x-fs-final" to final) else a.headers, a.body.inputStream())
    }

    private fun html(status: Int, s: String) =
        WebResourceResponse("text/html", "utf-8", status, reason(status), mapOf("cache-control" to "no-store"), s.toByteArray().inputStream())

    private fun problem(text: String): WebResourceResponse {
        val esc = text.replace("&", "&amp;").replace("<", "&lt;")
        return html(502, "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><body style='font:17px sans-serif;padding:32px 24px;color:#666'><h3 style='color:#222'>Couldn't load your app</h3><p>$esc</p></body>")
    }

    companion object {
        fun pathOf(url: String?): String {
            val u = url?.let { Uri.parse(it) } ?: return "/"
            val p = u.encodedPath.takeUnless { it.isNullOrEmpty() } ?: "/"
            return u.encodedQuery?.let { "$p?$it" } ?: p
        }

        private fun quote(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("<", "\\u003c").replace("\n", "") + "\""
        private fun reason(status: Int) = when (status) { 200 -> "OK"; 404 -> "Not Found"; 502 -> "Bad Gateway"; else -> "Status $status" }

        private val QUIET_SOCKETS = """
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
""".trimIndent()

        /** Android's web view doesn't hand request bodies to the app. This sends each fetch() and XHR
         *  body over fsBody first, under a key the request carries in a header. */
        private val BODY_SHIM = """
(() => {
  if (!window.fsBody || window.__fsShim) return;
  window.__fsShim = true;
  const same = (u) => { try { return new URL(u, location.href).origin === location.origin; } catch { return false; } };
  // Every same-origin request with a method that carries a body says where its body went: a key, or "-" for none.
  // The phone refuses one that doesn't, so nothing reaches your app emptied by accident.
  const EMPTY = '-';
  const stash = (buf) => {
    const b = new Uint8Array(buf); if (!b.length) return EMPTY;
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    const k = Math.random().toString(36).slice(2) + Date.now().toString(36);
    fsBody.postMessage(k + ':' + btoa(s));
    return k;
  };
  const F = window.fetch;
  window.fetch = async function (input, init) {
    let req;
    try { req = new Request(input, init); } catch (e) { return F.apply(this, arguments); }
    // The copy above used up a Request's body: send the copy, not the original.
    if (!same(req.url)) return F.call(this, req);
    // The page's own reads say so, so they keep your sign-in even when it sends no Referer.
    if (req.method === 'GET' || req.method === 'HEAD') { const h = new Headers(req.headers); h.set('x-fs-own', '1'); return F.call(this, new Request(req, { headers: h })); }
    const buf = await req.clone().arrayBuffer();
    const h = new Headers(req.headers); h.set('x-fs-body', stash(buf));
    return F.call(this, req.url, { method: req.method, headers: h, body: buf.byteLength ? buf : undefined, credentials: req.credentials, cache: req.cache, redirect: req.redirect, signal: req.signal });
  };
  const O = XMLHttpRequest.prototype.open, S = XMLHttpRequest.prototype.send, H = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, u, a) { this.__fs = { m: String(m).toUpperCase(), u, sync: a === false }; return O.apply(this, arguments); };
  const A = XMLHttpRequest.prototype.abort;
  XMLHttpRequest.prototype.abort = function () { if (this.__fs) this.__fs.aborted = true; return A.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (this.__fs && String(k).toLowerCase() === 'content-type') this.__fs.typed = true; return H.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (body) {
    const i = this.__fs;
    if (!i || !same(i.u)) return S.call(this, body);
    if (i.m === 'GET' || i.m === 'HEAD') { H.call(this, 'x-fs-own', '1'); return S.call(this, body); }
    if (body == null) { H.call(this, 'x-fs-body', EMPTY); return S.call(this); }
    if (i.sync) {
      // A synchronous send can't wait for the body to be read: text only (anything else is refused).
      if (typeof body !== 'string') return S.call(this, body);
      const buf = new TextEncoder().encode(body);
      H.call(this, 'x-fs-body', stash(buf));
      if (!i.typed) H.call(this, 'content-type', 'text/plain;charset=UTF-8');
      return S.call(this, buf);
    }
    const r = new Response(body), ct = r.headers.get('content-type');
    r.arrayBuffer().then((buf) => {
      // Called off before it went: say so, as a browser would.
      if (i.aborted || this.__fs !== i) { if (i.aborted && this.__fs === i) for (const t of ['abort', 'loadend']) this.dispatchEvent(new ProgressEvent(t)); return; } H.call(this, 'x-fs-body', stash(buf)); if (ct && !i.typed) H.call(this, 'content-type', ct); S.call(this, buf); }, () => S.call(this, body));
  };
  // A plain HTML form: Android gives its body to no one, so send it with fetch and show the answer
  // where the form aimed (this page, the top, its parent, or a named frame).
  const ACTION = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'action').get;
  const where = (target) => {
    if (target === '_top') return window.top;
    if (target === '_parent') return window.parent;
    if (target && target !== '_self' && target !== '_blank') { try { const fr = window.frames[target]; if (fr && fr.document) return fr; } catch (e) {} }
    return window;
  };
  const post = (f, sub) => {
    const method = ((sub && sub.getAttribute('formmethod')) || f.getAttribute('method') || 'get').toUpperCase();
    // Read through the prototype: an input named "action" would hide the form's own.
    const action = (sub && sub.hasAttribute('formaction') && sub.formAction) || ACTION.call(f) || location.href;
    if (method !== 'POST' || !same(action)) return false;
    if (f.__fsSending) return true;
    f.__fsSending = true;
    const win = where((sub && sub.getAttribute('formtarget')) || f.getAttribute('target') || '');
    const fd = new FormData(f, sub || undefined);
    const enc = ((sub && sub.getAttribute('formenctype')) || f.getAttribute('enctype') || '').toLowerCase();
    window.fetch(action, { method: 'POST', headers: { 'x-fs-form': '1' }, body: enc === 'multipart/form-data' ? fd : new URLSearchParams(fd) }).then(async (r) => {
      const to = r.headers.get('x-fs-final');
      // Outside the app: go there. Inside, show the answer already fetched, at its address.
      if (to && !to.startsWith('/')) return win.location.replace(to);
      const html = await r.text();
      win.history.replaceState(null, '', to || action);
      win.document.open(); win.document.write(html); win.document.close();
      // document.open() drops the page's listeners, this one included.
      // Each window's own shim handles its forms (its HTMLFormElement is its own).
      win.addEventListener('submit', win.__fsSubmit || onSubmit);
    }, () => {}).finally(() => { f.__fsSending = false; });
    return true;
  };
  const onSubmit = (e) => { if (!e.defaultPrevented && e.target instanceof HTMLFormElement && post(e.target, e.submitter)) e.preventDefault(); };
  window.__fsSubmit = onSubmit;
  window.addEventListener('submit', onSubmit);
  const FS = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () { if (!post(this, null)) FS.call(this); };
})();
""".trimIndent()
    }
}
