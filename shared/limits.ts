// "You've reached your Fable limit. Switch to another model…": one model ran out, the others still
// work. A whole-account limit (session, weekly) names no model: switching wouldn't help there.

const WHOLE = /^(usage|session|weekly|daily|monthly|spend(ing)?|account|plan|rate|\d.*|5-hour|five-hour|extra usage)\b/i;

/** The model that ran out of usage, as Claude Code names it ("Fable"), if that is why a step failed. */
export function outOfUsage(error?: string): string | undefined {
  const m = error?.match(/\b(?:reached|hit|used up) your ([A-Za-z][\w. -]{0,30}?) (?:usage |weekly |session )?limit\b/i)?.[1].trim();
  return m && !WHOLE.test(m) ? m : undefined;
}

/** Is this one of that model's entries in the list ("Fable" for "Fable 5.2" or claude-fable-5-2)? */
export const sameModel = (ranOut: string, m: { value: string; name?: string; resolved?: string; description?: string }) => {
  const f = ranOut.toLowerCase().split(' ')[0];
  return m.value === 'default' ? (m.resolved ?? m.description ?? '').toLowerCase().includes(f) : `${m.value} ${m.name ?? ''} ${m.resolved ?? ''}`.toLowerCase().includes(f);
};

// "Not logged in · Please run /login": Claude Code itself is logged out (or its login ran out or was
// taken back). Every agent stops the same way, and logging in again is the only way on.
const LOGGED_OUT = /not logged in|please run \/login|oauth token (?:has expired|expired|revoked|is invalid)|authentication_failed|authentication_error/i;

/** Did this step stop because Claude Code is logged out? */
export const loggedOut = (error?: string) => !!error && LOGGED_OUT.test(error);
