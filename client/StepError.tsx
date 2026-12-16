import { useEffect, useState } from 'react';
import { outOfUsage, sameModel } from '../shared/limits.ts';
import type { ModelChoice, TurnNode } from '../shared/types.ts';
import { loadModels } from './BoardForms.tsx';
import { request, toast, useStore } from './store.ts';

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
