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
