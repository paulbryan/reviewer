import { useCallback, useEffect, useRef, useState } from 'react';
import { Graph } from './Graph';
import type { ChatEvent, CriteriaState, Meta, PR, Snapshot } from './types';

interface Crit { id: string; label: string }

function useSocket(onMsg: (m: any) => void) {
  const ws = useRef<WebSocket | undefined>(undefined);
  const [connected, setConnected] = useState(false);
  const handler = useRef(onMsg); handler.current = onMsg;
  useEffect(() => {
    let closed = false, timer: any;
    const open = () => {
      const s = new WebSocket(`ws://${location.host}/ws`); ws.current = s;
      s.onopen = () => setConnected(true);
      s.onmessage = (e) => handler.current(JSON.parse(e.data));
      s.onclose = () => { setConnected(false); if (!closed) timer = setTimeout(open, 1000); };
    };
    open();
    return () => { closed = true; clearTimeout(timer); ws.current?.close(); };
  }, []);
  const send = useCallback((m: unknown) => ws.current?.readyState === 1 && ws.current.send(JSON.stringify(m)), []);
  return { send, connected };
}

export function App() {
  const [repos, setRepos] = useState<string[]>([]);
  const [workspaces, setWorkspaces] = useState<Meta[]>([]);
  const [crits, setCrits] = useState<Crit[]>([]);
  const [prs, setPrs] = useState<Record<string, PR[]>>({});
  const [snap, setSnap] = useState<Snapshot>();
  const [activeId, setActiveId] = useState<string | undefined>(localStorage.getItem('ws') ?? undefined);
  const [panel, setPanel] = useState(false);
  const [tab, setTab] = useState<'prs' | 'ws'>('prs');
  const [repo, setRepo] = useState('');
  const [repoInput, setRepoInput] = useState('');
  const [selNode, setSelNode] = useState<string>();
  const [err, setErr] = useState<string>();
  const [starting, setStarting] = useState<number>();
  const [light, setLight] = useState(localStorage.getItem('theme') === 'light');
  const activeRef = useRef(activeId); activeRef.current = activeId;

  const { send, connected } = useSocket((m) => {
    switch (m.type) {
      case 'state':
        setRepos(m.repos); setWorkspaces(m.workspaces); setCrits(m.criteria);
        setRepo((r) => (m.repos.includes(r) ? r : m.repos[0] ?? ''));
        if (activeRef.current) send({ type: 'select', id: activeRef.current });
        break;
      case 'prs': setPrs((p) => ({ ...p, [m.repo]: m.prs })); setErr(undefined); break;
      case 'started': select(m.id); setPanel(false); setStarting(undefined); break;
      case 'snapshot': if (m.id === activeRef.current) setSnap(m.data); break;
      case 'plan': if (m.id === activeRef.current) setSnap((s) => s && { ...s, plan: m.data }); break;
      case 'criteria': if (m.id === activeRef.current) setSnap((s) => s && { ...s, criteria: m.data as CriteriaState }); break;
      case 'files': if (m.id === activeRef.current) setSnap((s) => s && { ...s, files: m.data }); break;
      case 'chat': if (m.id === activeRef.current) setSnap((s) => s && { ...s, chat: [...s.chat, m.data], busy: m.data.kind === 'done' ? false : s.busy }); break;
      case 'status': if (m.id === activeRef.current) setSnap((s) => s && { ...s, busy: m.data === 'working' }); break;
      case 'error': setErr(m.text); setStarting(undefined); break;
    }
  });

  function select(id: string) {
    setActiveId(id); activeRef.current = id; localStorage.setItem('ws', id);
    setSnap(undefined); setSelNode(undefined); send({ type: 'select', id });
  }
  useEffect(() => { document.documentElement.dataset.theme = light ? 'light' : 'dark'; localStorage.setItem('theme', light ? 'light' : 'dark'); }, [light]);
  useEffect(() => { if (repo && panel && tab === 'prs' && !prs[repo]) send({ type: 'listPRs', repo }); }, [repo, panel, tab]);

  const active = workspaces.find((w) => w.id === activeId);
  const prompt = (t: string) => (window as any).__setChat?.(t);

  return (
    <div className="app">
      <header>
        <button className="ghost" onClick={() => setPanel(true)}>☰ Review Assistant</button>
        <span className="title">{snap?.meta.name ?? 'Select or create a workspace to start'}</span>
      </header>

      <main>
        <section className="canvas">
          {snap && snap.meta.state === 'ready' && <Graph plan={snap.plan} files={snap.files} selected={selNode} onSelect={setSelNode} />}
          {snap && snap.meta.state === 'preparing' && <div className="empty">Preparing review… cloning and checking out the PR</div>}
          {snap && snap.meta.state === 'error' && <div className="empty err">Failed: {snap.meta.error}</div>}
          {!snap && <div className="empty">Select or create a workspace to start</div>}
          {selNode && snap && (
            <div className="nodebar">
              <b>{snap.plan.nodes.find((n) => n.id === selNode)?.title}</b>
              <button onClick={() => prompt(`Explain "${snap.plan.nodes.find((n) => n.id === selNode)?.title}" (node id ${selNode}) in more detail.`)}>Explain</button>
              <button onClick={() => prompt(`Add sub items to "${snap.plan.nodes.find((n) => n.id === selNode)?.title}" (node id ${selNode}) to break it down further.`)}>Add sub items</button>
            </div>
          )}
        </section>

        <section className="lower">
          {snap && <Checklist crits={crits} state={snap.criteria} />}
          {snap && <Chat key={snap.meta.id} chat={snap.chat} busy={snap.busy} ready={snap.meta.state === 'ready'}
            onSend={(t) => send({ type: 'chat', id: snap.meta.id, text: t })} onStop={() => send({ type: 'abort', id: snap.meta.id })} />}
        </section>
      </main>

      <footer className={connected ? 'ok' : 'bad'}>
        <span>● {connected ? 'Connected' : 'Disconnected'}</span>
        {err && <span className="errtxt" onClick={() => setErr(undefined)}>⚠ {err}</span>}
        <span className="grow" />
        <span>{active?.name}</span>
      </footer>

      {panel && <div className="scrim" onClick={() => setPanel(false)} />}
      <aside className={`panel ${panel ? 'open' : ''}`}>
        <div className="phead"><div><small>REVIEW ASSISTANT</small><h2>{tab === 'prs' ? 'Open pull requests' : 'Workspaces'}</h2></div><button className="ghost" onClick={() => setPanel(false)}>✕</button></div>
        <div className="tabs"><button className={tab === 'prs' ? 'on' : ''} onClick={() => setTab('prs')}>PRs</button><button className={tab === 'ws' ? 'on' : ''} onClick={() => setTab('ws')}>Workspaces</button></div>
        {tab === 'prs' ? (
          <div className="pbody">
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (repoInput.trim()) { send({ type: 'addRepo', repo: repoInput.trim() }); setRepo(repoInput.trim()); setRepoInput(''); } }}>
              <input placeholder="owner/repository" value={repoInput} onChange={(e) => setRepoInput(e.target.value)} /><button>Add</button>
            </form>
            <div className="row">
              <select value={repo} onChange={(e) => setRepo(e.target.value)}>{repos.map((r) => <option key={r}>{r}</option>)}</select>
              <button onClick={() => { send({ type: 'removeRepo', repo }); }} disabled={!repo}>Remove</button>
              <button onClick={() => repo && send({ type: 'listPRs', repo })} disabled={!repo}>Refresh</button>
            </div>
            {(prs[repo] ?? []).map((p) => (
              <div className="card" key={p.number}>
                <div><b>#{p.number}</b> {p.title}{p.draft && <em> draft</em>}</div>
                <small>{p.repo} · {p.author}</small>
                <button className="primary" disabled={starting === p.number} onClick={() => { setStarting(p.number); send({ type: 'startReview', repo: p.repo, number: p.number }); }}>
                  {starting === p.number ? 'Preparing review…' : 'Start review →'}
                </button>
              </div>
            ))}
            {repo && prs[repo]?.length === 0 && <p className="muted">No open pull requests.</p>}
            {!repos.length && <p className="muted">Add a repository to list its open PRs. Set GITHUB_TOKEN for private repos and higher rate limits.</p>}
          </div>
        ) : (
          <div className="pbody">
            {workspaces.map((w) => (
              <div key={w.id} className={`card ${w.id === activeId ? 'cur' : ''}`}>
                <div>{w.name}</div><small>{w.kind === 'self' ? 'self-modifying' : w.state}</small>
                <div className="row"><button className="primary" onClick={() => { select(w.id); setPanel(false); }}>Open</button>
                  {w.kind !== 'self' && <button onClick={() => { send({ type: 'remove', id: w.id }); if (w.id === activeId) { setSnap(undefined); setActiveId(undefined); } }}>Delete</button>}</div>
              </div>
            ))}
          </div>
        )}
        <div className="pfoot"><label><input type="checkbox" checked={light} onChange={(e) => setLight(e.target.checked)} /> ☀ Light mode</label></div>
      </aside>
    </div>
  );
}

function Checklist({ crits, state }: { crits: Crit[]; state: CriteriaState }) {
  return (
    <div className="checklist">
      <small>REVIEW CHECKLIST</small>
      {crits.map((c) => {
        const s = state[c.id] ?? { verdict: 'pending', reason: '' };
        return (
          <div key={c.id} className={`crit ${s.verdict}`}>
            <div className="crow"><span>{c.label}</span><i className="pill">{s.verdict === 'pending' ? 'Pending' : s.verdict === 'yes' ? 'Yes' : 'No'}</i></div>
            {s.reason && <div className="reason">{s.reason}</div>}
          </div>
        );
      })}
    </div>
  );
}

function Chat({ chat, busy, ready, onSend, onStop }: { chat: ChatEvent[]; busy: boolean; ready: boolean; onSend: (t: string) => void; onStop: () => void }) {
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { (window as any).__setChat = setText; return () => { (window as any).__setChat = undefined; }; }, []);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [chat.length]);
  const results = new Map(chat.flatMap((e) => (e.kind === 'tool_result' ? [[e.id, e] as const] : [])));
  const submit = () => { if (text.trim() && !busy) { onSend(text.trim()); setText(''); } };
  return (
    <div className="chat">
      <div className="log" ref={log}>
        {chat.map((e, i) => {
          if (e.kind === 'user') return <div key={i} className="msg user">{e.text}</div>;
          if (e.kind === 'text') return <div key={i} className="msg bot">{e.text}</div>;
          if (e.kind === 'tool') { const r = results.get(e.id); return <div key={i} className={`tool ${r ? (r.ok ? 'ok' : 'fail') : ''}`} title={r?.text}>⚙ {e.name} <span>{e.summary}</span></div>; }
          if (e.kind === 'error') return <div key={i} className="msg errmsg">{e.text}</div>;
          return null;
        })}
        {busy && <div className="tool">… working</div>}
      </div>
      <div className="inputrow">
        <textarea rows={2} value={text} placeholder={ready ? 'Ask about this PR…  (Enter to send, Shift+Enter for newline)' : 'Workspace not ready'} disabled={!ready}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} />
        {busy ? <button onClick={onStop}>Stop</button> : <button className="primary" onClick={submit} disabled={!text.trim() || !ready}>Send</button>}
      </div>
    </div>
  );
}
