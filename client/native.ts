// When Forkspace runs inside the Mac app, the page can talk to it: your chime tones, the Dock badge.
// In a browser these do nothing.

const bridge: { postMessage(m: unknown): void } | undefined = typeof window !== 'undefined' ? (window as any).webkit?.messageHandlers?.forkspace : undefined;

/** True inside the Forkspace Mac app. */
export const inMacApp = !!bridge;

export function toMac(m: { type: string; [k: string]: unknown }) {
  try {
    bridge?.postMessage(m);
  } catch {}
}

/** The Mac app's version (0 in a browser). 2 and up can print. 3 and up show your cloud Forkspace in their window. */
export const macVersion = Number((typeof navigator !== 'undefined' && navigator.userAgent.match(/ForkspaceMac\/(\d+)/)?.[1]) || 0);

/** Print the page with its print styles. The Mac app's web view ignores window.print, so it prints natively.
 *  Returns false when this Mac app is too old to print. */
export function printPage(): boolean {
  if (!bridge) return (window.print(), true);
  if (macVersion < 2) return false;
  toMac({ type: 'print' });
  return true;
}
