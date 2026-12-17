// What's too big for a phone is cut here, and always says so.

/** What's said stays; tool calls and thinking go first, oldest first. `all`: anything, oldest first. */
export function trimItems<T extends { k?: string }>(items: T[], most: number, all = false): { items: T[]; hidden: number } {
  let over = items.length - most;
  if (over <= 0) return { items, hidden: 0 };
  const kept = items.filter((it) => {
    if (over <= 0 || (!all && (it.k === 'said' || it.k === 'you' || it.k === 'info'))) return true;
    over -= 1;
    return false;
  });
  return { items: kept, hidden: items.length - kept.length };
}

export interface PhoneDiff {
  diff: string;
  /** Some of it stayed on the Mac. */
  cut?: boolean;
  /** The files that are cut short, with what they really add and remove. */
  cutFiles?: { path: string; add: number; del: number }[];
  /** Files that aren't in the list at all (only with thousands of them). */
  moreFiles?: number;
}

const REST = ' … The rest of this file is on your Mac.';

/** A diff of at most about `max` characters that still lists every file: the biggest files are cut first. */
export function fitDiff(diff: string, max: number): PhoneDiff {
  if (diff.length <= max) return { diff };
  const files = diff.split(/^(?=diff --git )/m).filter((f) => f.startsWith('diff --git '));
  if (!files.length) return { diff: diff.slice(0, max), cut: true };
  // Small files whole; what's left is shared between the big ones.
  let left = max;
  let share = 0;
  const sizes = files.map((f) => f.length).sort((a, b) => a - b);
  for (let i = 0; i < sizes.length; i++) {
    share = Math.floor(left / (sizes.length - i));
    if (sizes[i] > share) break;
    left -= sizes[i];
  }
  const out: string[] = [];
  const cutFiles: NonNullable<PhoneDiff['cutFiles']> = [];
  let size = 0;
  let moreFiles = 0;
  for (const f of files) {
    if (f.length <= share) {
      out.push(f);
      size += f.length;
      continue;
    }
    const hunks = f.search(/^@@/m);
    const head = hunks < 0 ? f.slice(0, 2000) : f.slice(0, hunks);
    // With thousands of files even their names don't fit.
    if (size + head.length > max * 1.5) {
      moreFiles++;
      continue;
    }
    let body = hunks < 0 ? '' : f.slice(hunks, Math.max(hunks, share));
    body = body.slice(0, body.lastIndexOf('\n') + 1);
    let add = 0;
    let del = 0;
    if (hunks >= 0)
      for (const l of f.slice(hunks).split('\n')) {
        if (l[0] === '+') add++;
        else if (l[0] === '-') del++;
      }
    const first = head.slice(11, head.indexOf('\n') < 0 ? undefined : head.indexOf('\n'));
    cutFiles.push({ path: first.split(' b/').slice(1).join(' b/') || first, add, del });
    const piece = `${head}${head.endsWith('\n') ? '' : '\n'}${body}${REST}\n`;
    out.push(piece);
    size += piece.length;
  }
  return { diff: out.join(''), cut: true, cutFiles, moreFiles: moreFiles || undefined };
}
