import { useEffect, useRef, useState } from 'react';

import type { Gateway, Model } from '../net/gateway';
import { stateOf } from '../tiiny/models';
import { watchDownload, type End, type Progress } from '../voice/download';

/**
 * Every download under way, whoever began it, watched while `up`. `begun` adds one that isn't in the list yet. One that ends while
 * nobody looks is told of on looking again.
 */
export function useDownloads(gateway: Gateway, up: boolean, models: Model[] | null, onEnd: (id: string, how: End) => void) {
  const [ids, setIds] = useState<string[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const watching = useRef(new Map<string, AbortController>()).current;
  const ended = useRef(onEnd);
  useEffect(() => { ended.current = onEnd; });

  const begun = (id: string) => setIds((was) => (was.includes(id) ? was : [...was, id]));
  const coming = (models ?? []).filter((m) => stateOf(m) === 'coming').map((m) => m.id).join('\n');
  useEffect(() => { for (const id of coming.split('\n')) if (id) begun(id); }, [coming]);

  const stopAll = () => {
    for (const stop of watching.values()) stop.abort();
    watching.clear();
  };
  useEffect(() => {
    if (!up) return stopAll();
    for (const id of ids) {
      if (watching.has(id)) continue;
      const stop = new AbortController();
      watching.set(id, stop);
      const over = () => {
        if (watching.get(id) === stop) watching.delete(id);
      };
      watchDownload(gateway, id, (p) => setProgress((was) => ({ ...was, [id]: p })), { signal: stop.signal }).then((how) => {
        over();
        setIds((was) => was.filter((i) => i !== id));
        setProgress(({ [id]: _, ...rest }) => rest);
        ended.current(id, how);
      }, over);
    }
  }, [gateway, up, ids]);
  useEffect(() => stopAll, []);

  return { ids, progress, begun };
}
