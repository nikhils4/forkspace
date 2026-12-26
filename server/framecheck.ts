// The Preview panel shows your app in a frame beside the chat. First a quick look at the address:
// is anything answering there, and does the site allow being shown inside another page?
// Browsers hide both from the page itself, so the server asks instead.

export type PreviewCheck = { up: boolean; blocked?: boolean; status?: number };

/** True when these headers forbid showing the page in a frame on another site. */
export function refusesFrame(h: Headers): boolean {
  const xfo = (h.get('x-frame-options') ?? '').toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) return true;
  const fa = /frame-ancestors\s+([^;]*)/i.exec(h.get('content-security-policy') ?? '')?.[1]?.trim().toLowerCase();
  if (fa === undefined) return false;
  const srcs = fa.split(/\s+/);
  return srcs.every((s) => s === "'none'" || s === "'self'");
}

export async function checkPreview(raw: string): Promise<PreviewCheck> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { up: false };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { up: false };
  try {
    const r = await fetch(u, { redirect: 'follow', headers: { accept: 'text/html,*/*' }, signal: AbortSignal.timeout(4000) });
    void r.body?.cancel().catch(() => {});
    return { up: true, status: r.status, blocked: refusesFrame(r.headers) };
  } catch {
    return { up: false };
  }
}
