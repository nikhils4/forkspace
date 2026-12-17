import { useSyncExternalStore } from 'react';
import { inMacApp, toMac } from './native.ts';

// Two sounds: one when an agent finishes while you aren't looking, one when it needs you.
// Drawn here with Web Audio, so there's nothing to download and nothing to license.

export type Tone = 'chime' | 'bell' | 'soft' | 'pop' | 'off';
export type SoundKind = 'done' | 'needs';
export type SoundPrefs = { enabled: boolean; volume: number; done: Tone; needs: Tone };

const KEY = 'forkspace:sounds';
const DEFAULTS: SoundPrefs = { enabled: true, volume: 0.6, done: 'chime', needs: 'bell' };

let prefs: SoundPrefs = (() => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
})();
const subs = new Set<() => void>();
export function setSoundPrefs(patch: Partial<SoundPrefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
  subs.forEach((f) => f());
  void sendToMac();
}
export const useSoundPrefs = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => prefs,
  );

export const TONES: { value: Tone; label: string }[] = [
  { value: 'chime', label: 'Chime' },
  { value: 'bell', label: 'Bell' },
  { value: 'soft', label: 'Soft' },
  { value: 'pop', label: 'Pop' },
  { value: 'off', label: 'Off' },
];

// Browsers only allow sound after you've touched the page; wake it on every tap or key, in case the
// browser put it to sleep since (a reload after an update, the Mac waking up).
let ctx: AudioContext | null = null;
const audio = () => {
  if (!ctx) {
    const A = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!A) return null;
    ctx = new A();
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
};
if (typeof window !== 'undefined') {
  const unlock = () => void (ctx?.state !== 'running' && audio());
  addEventListener('pointerdown', unlock, { capture: true });
  addEventListener('keydown', unlock, { capture: true });
}

/** One note: a quick rise, then a long soft fall, with a quiet overtone for warmth. */
function note(a: BaseAudioContext, out: AudioNode, freq: number, at: number, len: number, type: OscillatorType, level: number, overtone = 0) {
  for (const [f, l] of [[freq, level], ...(overtone ? [[freq * overtone, level * 0.18]] : [])] as [number, number][]) {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(l, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + len + 0.05);
  }
}

// Each tone: notes as [frequency, start offset, length]. Finished rises; needs-you asks twice.
const SHAPES: Record<Exclude<Tone, 'off'>, Record<SoundKind, { type: OscillatorType; overtone: number; notes: [number, number, number][] }>> = {
  chime: {
    done: { type: 'sine', overtone: 2.01, notes: [[659.25, 0, 0.9], [987.77, 0.11, 1.2]] },
    needs: { type: 'sine', overtone: 2.01, notes: [[880, 0, 0.5], [880, 0.2, 0.7]] },
  },
  bell: {
    done: { type: 'sine', overtone: 2.76, notes: [[783.99, 0, 1.4], [1174.66, 0.14, 1.6]] },
    needs: { type: 'sine', overtone: 2.76, notes: [[1046.5, 0, 0.9], [783.99, 0.18, 1.1]] },
  },
  soft: {
    done: { type: 'triangle', overtone: 0, notes: [[523.25, 0, 0.6], [659.25, 0.1, 0.8]] },
    needs: { type: 'triangle', overtone: 0, notes: [[587.33, 0, 0.35], [587.33, 0.16, 0.5]] },
  },
  pop: {
    done: { type: 'sine', overtone: 0, notes: [[1318.5, 0, 0.12], [1760, 0.07, 0.16]] },
    needs: { type: 'square', overtone: 0, notes: [[740, 0, 0.08], [740, 0.12, 0.1]] },
  },
};

function draw(a: BaseAudioContext, tone: Exclude<Tone, 'off'>, kind: SoundKind, volume: number) {
  const shape = SHAPES[tone][kind];
  const out = a.createGain();
  out.gain.value = Math.max(0, Math.min(1, volume)) * (shape.type === 'square' ? 0.12 : 0.32);
  out.connect(a.destination);
  const t = a.currentTime + 0.02;
  for (const [f, off, len] of shape.notes) note(a, out, f, t + off, len, shape.type, 0.9, shape.overtone);
}

/** Play a tone now (for the Settings preview), whatever the on/off switch says. */
export function playTone(tone: Tone, kind: SoundKind, volume = prefs.volume) {
  if (tone === 'off') return;
  const a = audio();
  if (!a) return;
  draw(a, tone, kind, volume);
}

/** A tone as a WAV file (base64), for the Mac app to play by itself. */
async function wav(tone: Tone, kind: SoundKind, volume: number): Promise<string | null> {
  if (tone === 'off' || typeof OfflineAudioContext === 'undefined') return null;
  const rate = 44100;
  const secs = Math.max(...SHAPES[tone][kind].notes.map(([, off, len]) => off + len)) + 0.15;
  const a = new OfflineAudioContext(1, Math.ceil(secs * rate), rate);
  draw(a, tone, kind, volume);
  const pcm = (await a.startRendering()).getChannelData(0);
  const buf = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  buf.setUint32(4, 36 + pcm.length * 2, true);
  str(8, 'WAVEfmt ');
  buf.setUint32(16, 16, true);
  buf.setUint16(20, 1, true);
  buf.setUint16(22, 1, true);
  buf.setUint32(24, rate, true);
  buf.setUint32(28, rate * 2, true);
  buf.setUint16(32, 2, true);
  buf.setUint16(34, 16, true);
  str(36, 'data');
  buf.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) buf.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  const bytes = new Uint8Array(buf.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// The Mac app plays the chime itself, straight from Forkspace, so it keeps your tones.
async function sendToMac() {
  if (!inMacApp) return;
  const p = prefs;
  const [done, needs] = await Promise.all([wav(p.done, 'done', p.volume), wav(p.needs, 'needs', p.volume)]).catch(() => [null, null]);
  toMac({ type: 'sounds', enabled: p.enabled, done, needs });
}
void sendToMac();

// Several agents finishing at once make one sound, not a chord of them.
let last = 0;
let lastKind: SoundKind = 'done';
export function playSound(kind: SoundKind) {
  // The Mac app chimes on its own; playing here too would sound twice.
  if (!prefs.enabled || inMacApp) return;
  const now = Date.now();
  // Needing you matters more than finishing: it's heard even right after.
  if (now - last < 1200 && !(kind === 'needs' && lastKind === 'done')) return;
  last = now;
  lastKind = kind;
  playTone(prefs[kind], kind);
}
