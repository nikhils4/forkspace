import { ApiKeyForm } from './ApiKey.tsx';
import { useEffect, useState } from 'react';
import { loggedOut, outOfUsage, sameModel } from '../shared/limits.ts';
import type { ModelChoice, TurnNode } from '../shared/types.ts';
import { loadModels } from './BoardForms.tsx';
import { request, send, toast, useStore } from './store.ts';

// Why a step failed, with the way on right there. When one model ran out of usage, trying again on
// it can't work: pick another, and the whole project uses that one from now on.

export function StepError({ node }: { node: TurnNode }) {
  const { boards, branches } = useStore();
  const board = boards.find((b) => b.id === node.boardId);
  // Only the chat's newest step can go again.
  const last = branches[node.branchId]?.headNodeId === node.id;
  const out = node.status === 'error' ? outOfUsage(node.error) : undefined;
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (out && last) loadModels().then(setModels, () => {});
  }, [out, last]);
  const others = out ? models.filter((m) => !sameModel(out, m)) : [];
  const current = board?.model ?? 'default';
  // Already switched in another chat: that one is ready to go.
  const chosen = pick || (others.some((m) => m.value === current) ? current : (others.find((m) => m.value !== 'default')?.value ?? ''));
  const again = () => {
    setBusy(true);
    request({ type: 'tryAgain', nodeId: node.id, ...(out && chosen ? { model: chosen } : {}) })
      .then(() => out && chosen && chosen !== current && toast(`${board?.name ?? 'This project'} uses ${others.find((m) => m.value === chosen)?.name ?? chosen} from now on.`))
      .catch((e) => toast(String(e?.message ?? e), 'error'))
      .finally(() => setBusy(false));
  };
  if (node.status === 'error' && loggedOut(node.error)) return <LoggedOut node={node} last={last} />;
  return (
    <div className="tx-err">
      <span className="tx-ico">✗</span>
      <div className="tx-err-b">
        {out ? (
          <>
            <b>{out} is out of usage for now.</b>
            {last && <p>Pick another model to carry on. {board?.home ? 'Home' : <b>{board?.name ?? 'This project'}</b>} keeps it until you change it back in its settings.</p>}
          </>
        ) : (
          node.error
        )}
        {last && node.status === 'error' && (
          <div className="tx-err-go">
            {others.length > 0 && (
              <select value={chosen} onChange={(e) => setPick(e.target.value)} aria-label="Model" disabled={busy}>
                {others.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}
            <button onClick={again} disabled={busy || (!!out && !chosen)}>
              {busy ? 'Starting…' : out && chosen ? 'Switch and try again' : 'Try again'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Claude Code is logged out. Log in opens your browser; once you're in, this step (and any other
 *  that stopped for it) starts again by itself. The link and code box are for when the browser
 *  didn't open. */
function LoggedOut({ node, last }: { node: TurnNode; last: boolean }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string>();
  const [headless, setHeadless] = useState(false);
  const [code, setCode] = useState('');
  const [useKey, setUseKey] = useState(false);
  const go = () => {
    setBusy(true);
    request<{ done?: boolean; url?: string; headless?: boolean }>({ type: 'logIn' })
      .then((r) => (r?.done ? setBusy(false) : (setHeadless(!!r?.headless), setUrl(r?.url ?? ''))))
      .catch((e) => (setBusy(false), toast(String(e?.message ?? e), 'error')));
  };
  const paste = () =>
    request({ type: 'loginCode', code })
      .then(() => setCode(''))
      .catch((e) => toast(String(e?.message ?? e), 'error'));
  const cancel = () => (send({ type: 'cancelLogin' }), setBusy(false), setUrl(undefined));
  // A new step comes once it starts again: this one stays as it was.
  useEffect(() => {
    if (node.status !== 'error') setBusy(false);
  }, [node.status]);
  return (
    <div className="tx-err">
      <span className="tx-ico">✗</span>
      <div className="tx-err-b">
        <b>Claude Code is logged out.</b>
        {last && <p>{url === undefined ? 'Log in and this agent starts again where it stopped.' : headless ? 'Open the login page, sign in, then paste the code it gives you. This agent starts again by itself.' : 'Finish logging in in your browser. This agent starts again by itself.'}</p>}
        {last && url === undefined && !useKey && (
          <div className="tx-err-go">
            <button onClick={go} disabled={busy}>
              {busy ? 'Opening…' : 'Log in'}
            </button>
            <button className="ghost" onClick={() => setUseKey(true)} title="An Anthropic API key from console.anthropic.com, billed by use">
              Use an API key instead
            </button>
          </div>
        )}
        {last && url === undefined && useKey && <ApiKeyForm onCancel={() => setUseKey(false)} />}
        {last && url !== undefined && (
          <div className="tx-login">
            {url && (
              <p className="faint small">
                {headless ? (
                  <a href={url} target="_blank" rel="noreferrer">
                    Open the login page
                  </a>
                ) : (
                  <>
                    Browser didn't open?{' '}
                    <a href={url} target="_blank" rel="noreferrer">
                      Open the login page
                    </a>
                    , then paste the code it gives you.
                  </>
                )}
              </p>
            )}
            <div className="tx-err-go">
              <input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && code.trim() && paste()} placeholder="Paste the code" aria-label="Login code" />
              <button onClick={paste} disabled={!code.trim()}>
                Send
              </button>
              <button className="ghost" onClick={cancel}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
