import type { TurnNode } from './types.ts';

// A step Forkspace started from its own review: what it found, without the instructions around it.
// The desktop and the phones show it the same way as a step started from GitHub.
export function fromReview(n: TurnNode): { title: string; lines: string[] } | undefined {
  if (!n.fromReview) return;
  const lines = [...n.prompt.matchAll(/^\d+\. \[[^\]]*\] (.+)$/gm)].map((m) => m[1].slice(0, 300));
  if (!lines.length) return;
  return { title: `The review found ${lines.length === 1 ? 'one thing' : `${lines.length} things`} to fix`, lines };
}
