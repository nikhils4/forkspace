// Team mode has no round limit. It stops only when it's going in circles:
// no fewer problems now than 3 rounds ago. Run: npm run check:team-rounds
process.env.FORKSPACE_HOME ??= (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'fs-team-'));
const { stalled } = await import('../server/team.ts');
let bad = 0;
const ok = (name: string, v: boolean) => (console.log(`${v ? 'ok  ' : 'FAIL'} ${name}`), v || bad++);
const r = (fail: number, found: number) =>
  ({ n: 0, nodeId: 'x', checks: Array.from({ length: fail }, () => ({ cmd: 't', ok: false, tail: '' })), findings: Array.from({ length: found }, () => ({ what: 'w', sure: 'certain', severity: 'high', inScope: true })), setAside: [] }) as any;
ok('three rounds are never enough to stop', !stalled([r(0, 5), r(0, 5), r(0, 5)]));
ok('getting better keeps going, round after round', !stalled([r(1, 9), r(1, 8), r(0, 7), r(0, 6), r(0, 5), r(0, 4), r(0, 3), r(0, 2), r(0, 1)]));
ok('slow but real progress keeps going', !stalled([r(0, 4), r(0, 4), r(0, 4), r(0, 3)]));
ok('no fewer problems than 3 rounds ago stops', stalled([r(0, 4), r(0, 3), r(0, 5), r(0, 4)]));
ok('a failing check that never clears stops', stalled([r(1, 0), r(1, 0), r(1, 0), r(1, 0)]));
console.log(bad ? `\n${bad} failed` : '\nAll 5 passed');
process.exit(bad ? 1 : 0);
