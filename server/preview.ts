// Your app on your phone. The phone's web view asks for a page, a script or an API call; the
// request comes sealed through the phone link, and this fetches it from the project's app address
// on this Mac. Only that address, and only on this Mac (localhost): the phone can't reach any other
// port, any other machine, or Forkspace itself. Nothing listens on the network for it.

/** A response bigger than this isn't sent to the phone. */
export const MAX_BODY = 30 * 1024 * 1024;
/** A request body from the phone bigger than this is refused. */
export const MAX_UPLOAD = 1024 * 1024;
const TIMEOUT_MS = 30_000;

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
/** Request headers the page may set. Everything else (Host, proxy headers, the phone's own) is dropped. */
const ASK_HEADERS = new Set(['accept', 'accept-language', 'content-type', 'authorization', 'cookie', 'origin', 'referer', 'range']);
/** The app's own headers (X-CSRF-Token and the like) pass too, but never proxy ones. */
const askHeader = (name: string) => ASK_HEADERS.has(name) || (/^x-[a-z0-9-]+$/.test(name) && !/^x-(forwarded-|real-ip$|fs-)/.test(name));
/** Response headers the web view needs. Cookies stay on this Mac (see the jar below). */
const ANSWER_HEADERS = new Set(['content-type', 'content-language', 'content-disposition', 'location', 'content-range', 'accept-ranges', 'www-authenticate', 'allow', 'x-frame-options', 'x-content-type-options']);

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i;

/** The app address as a URL the phone may reach, or why not. */
export function previewTarget(address: string | undefined): { url: URL } | { error: string } {
  if (!address) return { error: "Set this project's app address on your Mac first (project settings, App address)." };
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return { error: "This project's app address isn't a web address." };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: "This project's app address isn't a web address." };
  if (!LOOPBACK.test(url.hostname)) return { error: 'Only an app running on your Mac (localhost) can open on your phone.' };
  if (url.username || url.password) return { error: 'Take the name and password out of the app address.' };
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (port === process.env.FORKSPACE_PORT) return { error: "That address is Forkspace itself. Use your app's own address." };
  return { url };
}

/** "localhost:3000", for the phone to show. Undefined when it can't be opened from the phone. */
export function previewLabel(address: string | undefined): string | undefined {
  const t = previewTarget(address);
  return 'url' in t ? t.url.host : undefined;
}

/** Where the app starts ("/admin/"), so an address with a path opens there. */
export function previewHome(address: string | undefined): string | undefined {
  const t = previewTarget(address);
  return 'url' in t && (t.url.pathname !== '/' || t.url.search) ? t.url.pathname + t.url.search : undefined;
}

// ---- cookies ----
// The phone's web view can't keep cookies for the app (it isn't a real web address there), so each
// phone keeps a jar here, per project. Sign-ins in your app work; the jar is gone when Forkspace
// restarts or the setting goes off.

/** Each cookie's value, and when it stops (Infinity: when the jar goes). */
const jars = new Map<string, Map<string, { value: string; until: number }>>();
const MAX_COOKIES = 100;

function keep(jarKey: string, setCookies: string[]) {
  if (!setCookies.length) return;
  const jar = jars.get(jarKey) ?? jars.set(jarKey, new Map()).get(jarKey)!;
  for (const line of setCookies) {
    const [pair, ...attrs] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq < 1) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name || name.length > 256 || value.length > 4096) continue;
    const attr = (name: RegExp) => attrs.map((a) => a.split('=').map((s) => s.trim())).find(([k]) => name.test(k))?.[1];
    // Max-Age wins over Expires when both are there.
    const maxAge = attr(/^max-age$/i);
    const expires = attr(/^expires$/i);
    // One that can't be read is ignored, as browsers do.
    const until =
      maxAge !== undefined && /^-?\d+$/.test(maxAge) ? Date.now() + Number(maxAge) * 1000 : expires !== undefined && !Number.isNaN(Date.parse(expires)) ? Date.parse(expires) : Infinity;
    if (!(until > Date.now())) jar.delete(name);
    else if (jar.has(name) || jar.size < MAX_COOKIES) jar.set(name, { value, until });
  }
}

function cookieLine(jarKey: string) {
  const jar = jars.get(jarKey);
  if (!jar) return '';
  const now = Date.now();
  for (const [k, c] of jar) if (c.until <= now) jar.delete(k);
  return [...jar].map(([k, c]) => `${k}=${c.value}`).join('; ');
}

/** Forget the cookies of every jar whose key starts with this (one phone, or all of them). */
export function forgetJars(prefix = '') {
  for (const k of [...jars.keys()]) if (k.startsWith(prefix)) jars.delete(k);
}

// ---- one request ----

export interface PreviewAsk {
  /** The phone gave up on it (Reload, another page, closed). */
  signal?: AbortSignal;
  method: string;
  /** Path and query, like "/api/items?page=2". */
  path: string;
  headers: Record<string, string>;
  body?: Buffer;
}

export interface PreviewAnswer {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** What the phone shows when the Mac couldn't get the page, in words. */
function page(status: number, title: string, text: string): PreviewAnswer {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font:16px -apple-system,system-ui,sans-serif;padding:32px 24px;color:#555;background:#fafafa"><h2 style="color:#222;font-size:19px">${esc(title)}</h2><p>${esc(text)}</p></body>`;
  return { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body: Buffer.from(html) };
}

/** Read at most `max` bytes of a response body. */
async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  if (!res.body) return Buffer.alloc(0);
  const parts: Buffer[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}

/** Fetch one request from the app on this Mac. Never throws: failures come back as a page to show. */
export async function previewFetch(target: URL, jarKey: string, ask: PreviewAsk, still: () => boolean = () => true): Promise<PreviewAnswer> {
  const method = String(ask.method || 'GET').toUpperCase();
  if (!METHODS.has(method)) return page(405, 'Not allowed', `Your phone can't send ${method.slice(0, 12)} requests to your app.`);
  const rawPath = typeof ask.path === 'string' && ask.path.startsWith('/') ? ask.path : '/';
  let url: URL;
  try {
    url = new URL(rawPath, target.origin);
  } catch {
    return page(400, 'Bad address', 'That address could not be read.');
  }
  // "//evil.com/x" and the like would leave the app's address: never.
  if (url.origin !== target.origin) return page(400, 'Bad address', 'Your phone can only open your app.');
  if (ask.body && ask.body.length > MAX_UPLOAD) return page(413, 'Too big', 'That upload is too big to send from your phone (1 MB at most).');

  const headers = new Headers();
  for (const [k, v] of Object.entries(ask.headers ?? {})) {
    const name = k.toLowerCase();
    if (typeof v !== 'string' || v.length > 8192 || /[\r\n\0]/.test(v) || !askHeader(name)) continue;
    if (name === 'origin') headers.set('origin', target.origin);
    else if (name === 'referer') {
      // The phone's page lives at a made-up address; tell the app the address it knows.
      try {
        const r = new URL(v);
        headers.set('referer', new URL(r.pathname + r.search, target.origin).href);
      } catch {}
    } else if (name !== 'cookie') headers.set(name, v);
  }
  const pageCookie = Object.entries(ask.headers ?? {}).find(([k]) => k.toLowerCase() === 'cookie')?.[1];
  const fromPage = typeof pageCookie === 'string' && pageCookie.length <= 8192 && !/[\r\n\0]/.test(pageCookie) ? pageCookie : '';
  // The phone couldn't tell this came from your app's own page (no Origin or Referer): it goes without your sign-in.
  const anon = Object.keys(ask.headers ?? {}).some((k) => k.toLowerCase() === 'x-fs-anon');
  const cookies = anon ? '' : [fromPage, cookieLine(jarKey)].filter(Boolean).join('; ');
  if (cookies) headers.set('cookie', cookies);

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' || !ask.body ? undefined : new Uint8Array(ask.body),
      redirect: 'manual',
      signal: ask.signal ? AbortSignal.any([ask.signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err: any) {
    const code = err?.cause?.code ?? err?.code;
    if (code === 'ECONNREFUSED') return page(502, `Nothing is running at ${target.host}`, `Start your app on your Mac so it answers at ${target.origin}, then tap Reload.`);
    if (err?.cause?.message === 'bad port') return page(502, `Port ${target.port} is blocked`, 'Web browsers refuse this port, so it can’t open on your phone either. Run your app on another port, like 3000.');
    if (err?.name === 'TimeoutError') return page(504, 'Your app took too long', `${target.host} on your Mac didn't answer in ${TIMEOUT_MS / 1000} seconds.`);
    return page(502, "Couldn't reach your app", `${target.host} on your Mac: ${String(err?.cause?.message ?? err?.message ?? err).slice(0, 200)}`);
  }

  // Switched off (or the phone removed) while this was out: its cookies aren't kept.
  if (still() && !anon) keep(jarKey, res.headers.getSetCookie());
  const out: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    if (ANSWER_HEADERS.has(k)) out[k] = v;
  });
  // Reload always shows what your Mac has now.
  out['cache-control'] = 'no-store';
  if (out.location) {
    try {
      const to = new URL(out.location, url);
      // Only web addresses: a javascript: one would run in the preview, which browsers never do.
      if (to.protocol !== 'http:' && to.protocol !== 'https:') delete out.location;
      // localhost and 127.0.0.1 on the same port are the same app. "//x" would read as another host.
      else if (to.protocol === target.protocol && to.port === target.port && LOOPBACK.test(to.hostname)) out.location = `/${to.pathname.replace(/^\/+/, '')}${to.search}${to.hash}`;
    } catch {
      delete out.location;
    }
  }
  let body: Buffer | null;
  try {
    body = method === 'HEAD' ? Buffer.alloc(0) : await readCapped(res, MAX_BODY);
  } catch (err: any) {
    if (err?.name === 'TimeoutError') return page(504, 'Your app took too long', `${target.host} on your Mac didn't finish answering in ${TIMEOUT_MS / 1000} seconds.`);
    return page(502, "Couldn't read your app's answer", `${target.host} on your Mac stopped part way.`);
  }
  if (!body) return page(502, 'Too big for your phone', `That file is over ${MAX_BODY / 1024 / 1024} MB.`);
  return { status: res.status, headers: out, body };
}
