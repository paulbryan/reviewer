import { useEffect, useMemo } from 'react';
import type { ChangedFile } from './types';

interface Row { t: 'hunk' | 'add' | 'del' | 'ctx'; o?: number; n?: number; text: string }

export function parseDiff(text: string): Row[] | string {
  if (!text.includes('@@')) return text.trim() || 'No changes';
  const rows: Row[] = []; let o = 0, n = 0, started = false;
  for (const line of text.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) { o = +h[1]; n = +h[2]; started = true; rows.push({ t: 'hunk', text: line }); continue; }
    if (!started || line.startsWith('\\')) continue;
    if (line.startsWith('+')) rows.push({ t: 'add', n: n++, text: line.slice(1) });
    else if (line.startsWith('-')) rows.push({ t: 'del', o: o++, text: line.slice(1) });
    else if (line.startsWith(' ')) rows.push({ t: 'ctx', o: o++, n: n++, text: line.slice(1) });
  }
  return rows;
}

export function DiffModal({ paths, status, current, text, onPick, onClose }: {
  paths: string[]; status: Map<string, ChangedFile['status']>; current: string; text?: string;
  onPick: (p: string) => void; onClose: () => void;
}) {
  const parsed = useMemo(() => (text === undefined ? undefined : parseDiff(text)), [text]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="scrim modalscrim" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead"><b>File Changes</b><button className="ghost" onClick={onClose}>✕</button></div>
        <div className="mbody">
          <ul className="flist">
            {paths.map((p) => (
              <li key={p} className={p === current ? 'cur' : ''} onClick={() => onPick(p)} title={p}>
                <span>{p.split('/').pop()}</span>{status.get(p) && <b className={`st ${status.get(p)}`}>{status.get(p)}</b>}
              </li>
            ))}
          </ul>
          <div className="diffpane">
            <div className="dpath">{current}</div>
            {parsed === undefined ? <div className="muted pad">Loading…</div>
              : typeof parsed === 'string' ? <div className="muted pad">{parsed}</div>
              : <table className="diff"><tbody>{parsed.map((r, i) => (
                  <tr key={i} className={r.t}>
                    <td className="ln">{r.o ?? ''}</td><td className="ln">{r.n ?? ''}</td>
                    <td className="code"><span>{r.t === 'add' ? '+' : r.t === 'del' ? '-' : r.t === 'hunk' ? '' : ' '}</span>{r.text}</td>
                  </tr>))}</tbody></table>}
          </div>
        </div>
      </div>
    </div>
  );
}
