import { Sheet } from './ui.tsx';

// Every shortcut in one place. Press ? anywhere (outside a text box) to see it.
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const M = mac ? '⌘' : 'Ctrl';
const A = mac ? '⌥' : 'Alt';

const GROUPS: [string, [string[], string][]][] = [
  [
    'Tabs',
    [
      [[`${M}1`, '…', `${M}8`], 'Go to that tab'],
      [[`${M}9`], 'Last tab'],
      [['⌃Tab'], 'Next tab'],
      [['⌃⇧Tab'], 'Previous tab'],
      [[`${M}⇧]`, `${M}⇧[`], 'Next or previous tab'],
    ],
  ],
  [
    'Agent',
    [
      [['N'], 'New agent'],
      [['/'], 'Write to the agent'],
      [['B'], 'Branch from the step you have open'],
      [[']'], 'See what changed'],
      [[`${A}1`, '…', `${A}9`], 'Run that project script'],
    ],
  ],
  [
    'Views',
    [
      [['1'], 'Agents'],
      [['2'], 'Code'],
      [['3'], 'Map'],
      [[`${M}K`], 'Search and commands'],
      [[`${M}\\`], 'Show or hide the left bar'],
      [['⌃`'], 'Terminal'],
      [['?'], 'This list'],
    ],
  ],
];

export function KeySheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose}>
      <div className="keys">
        {GROUPS.map(([name, rows]) => (
          <section key={name}>
            <h3>{name}</h3>
            {rows.map(([keys, what]) => (
              <div key={what} className="keys-row">
                <span>{what}</span>
                <span className="keys-k">
                  {keys.map((k, i) => (k === '…' ? <span key={i}>to</span> : <kbd key={i}>{k}</kbd>))}
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Sheet>
  );
}
