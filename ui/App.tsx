import { useCallback, useEffect, useRef, useState } from 'react';
import { Graph, type Anchor } from './Graph';
import { DiffModal } from './Diff';
import { Md } from './Md';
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

function age(ts?: number) {
  if (!ts) return '';
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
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
  const [wsName, setWsName] = useState('');
  const [wsFolder, setWsFolder] = useState('');
  const [cloneRepo, setCloneRepo] = useState('');
  const [cloneBranch, setCloneBranch] = useState('');
  const [cloneToken, setCloneToken] = useState('');
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prBusy, setPrBusy] = useState(false);
  const [selNode, setSelNode] = useState<string>();
  const [anchor, setAnchor] = useState<Anchor>();
  const [ask, setAsk] = useState('');
  const [diffReq, setDiffReq] = useState<{ nodeId: string; path: string }>();
  const [diffs, setDiffs] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string>();
  const [starting, setStarting] = useState<number>();
  const [light, setLight] = useState(localStorage.getItem('theme') === 'light');
  const activeRef = useRef(activeId); activeRef.current = activeId;

  const { send, connected } = useSocket((m) => {
    switch (m.type) {
      case 'state':
        setRepos(m.repos); setWorkspaces(m.workspaces); setCrits(m.criteria);
        setRepo((r) => (m.repos.includes(r) ? r : m.repos[0] ?? ''));
        if (activeRef.current && !m.workspaces.some((w: Meta) => w.id === activeRef.current)) { setActiveId(undefined); setSnap(undefined); }
        else if (activeRef.current && !snapRef.current) send({ type: 'select', id: activeRef.current });
        break;
      case 'repoAdded': setRepo(m.repo); break;
      case 'prDone': setPrBusy(false); setPrTitle(''); setPrBody(''); break;
      case 'prs': setPrs((p) => ({ ...p, [m.repo]: m.prs })); setErr(undefined); break;
      case 'started': select(m.id); setPanel(false); setStarting(undefined); setWsName(''); setWsFolder(''); setCloneRepo(''); setCloneBranch(''); setCloneToken(''); break;
      case 'snapshot': if (m.id === activeRef.current) setSnap(m.data); break;
      case 'plan': if (m.id === activeRef.current) setSnap((s) => s && { ...s, plan: m.data }); break;
      case 'criteria': if (m.id === activeRef.current) setSnap((s) => s && { ...s, criteria: m.data as CriteriaState }); break;
      case 'files': if (m.id === activeRef.current) setSnap((s) => s && { ...s, files: m.data }); break;
      case 'chat': if (m.id === activeRef.current) setSnap((s) => s && { ...s, chat: [...s.chat, m.data], busy: m.data.kind === 'done' ? false : s.busy }); break;
      case 'status': if (m.id === activeRef.current) setSnap((s) => s && { ...s, busy: m.data === 'working' }); break;
      case 'diff': if (m.id === activeRef.current) setDiffs((d) => ({ ...d, [m.path]: m.text })); break;
      case 'error': setErr(m.text); setStarting(undefined); setPrBusy(false); break;
    }
  });
  const snapRef = useRef(snap); snapRef.current = snap;

  function select(id: string) {
    setActiveId(id); activeRef.current = id; localStorage.setItem('ws', id);
    setSnap(undefined); snapRef.current = undefined; setSelNode(undefined); setDiffReq(undefined); setDiffs({});
    send({ type: 'select', id });
  }
  useEffect(() => { document.documentElement.dataset.theme = light ? 'light' : 'dark'; localStorage.setItem('theme', light ? 'light' : 'dark'); }, [light]);
  useEffect(() => { if (repo && panel && tab === 'prs' && !prs[repo]) send({ type: 'listPRs', repo }); }, [repo, panel, tab]);
  // Ask for the open diff whenever the selected file or the changed-file list changes.
  useEffect(() => { if (diffReq && activeId) send({ type: 'diff', id: activeId, path: diffReq.path }); }, [diffReq?.path, snap?.files, activeId]);

  const active = workspaces.find((w) => w.id === activeId);
  const node = snap?.plan.nodes.find((n) => n.id === selNode);
  const onFile = useCallback((nodeId: string, path: string) => setDiffReq({ nodeId, path }), []);
  const onSelect = useCallback((id?: string, a?: Anchor) => { setSelNode(id); setAnchor(id ? a : undefined); setAsk(''); }, []);

  const diffNode = diffReq && snap?.plan.nodes.find((n) => n.id === diffReq.nodeId);
  const statusMap = new Map((snap?.files ?? []).map((f) => [f.path, f.status] as const));
  const diffPaths = (() => {
    const all = diffNode?.files ?? [];
    const changed = all.filter((p) => statusMap.has(p));
    return changed.length ? changed : all;
  })();

  function sendAbout() {
    if (!node || !ask.trim() || !snap) return;
    send({ type: 'chat', id: snap.meta.id, text: `[About node "${node.id}": ${node.title}] ${ask.trim()}` });
    setSelNode(undefined); setAnchor(undefined); setAsk('');
  }

  return (
    <div className="app">
      <header>
        <button className="ghost" onClick={() => setPanel(true)}>☰ Review Assistant</button>
        <span className="title">{snap?.meta.name ?? 'Select or create a workspace to start'}</span>
        {snap && active && active.kind === 'custom' && active.state === 'ready' && (
          <form className="prform" onSubmit={(e) => {
            e.preventDefault();
            if (!active.url && !prTitle.trim()) return;
            setPrBusy(true); send({ type: 'createPR', id: active.id, title: prTitle.trim(), body: prBody });
          }}>
            {active.url && <a href={active.url} target="_blank" rel="noreferrer">PR ↗</a>}
            <input value={prTitle} onChange={(e) => setPrTitle(e.target.value)} placeholder={active.url ? 'Commit message (optional)' : 'PR title'} />
            {!active.url && <input value={prBody} onChange={(e) => setPrBody(e.target.value)} placeholder="Description (optional)" />}
            <button className="primary" disabled={prBusy || snap.busy || (!active.url && !prTitle.trim())}
              title={snap.busy ? 'Wait for the agent to finish' : `Commits all ${snap.files.length} changed file(s) in the folder`}>
              {prBusy ? 'Pushing…' : active.url ? 'Push update' : `Create PR (${snap.files.length} files)`}
            </button>
          </form>
        )}
      </header>

      <main>
        <section className="canvas">
          {snap && snap.meta.state === 'ready' && <Graph plan={snap.plan} files={snap.files} selected={selNode} onSelect={onSelect} onFile={onFile} />}
          {snap && snap.meta.state === 'preparing' && <div className="empty">{snap.meta.kind === 'pr' ? 'Preparing review… cloning and checking out the PR' : 'Cloning and checking out the repo…'}</div>}
          {snap && snap.meta.state === 'error' && <div className="empty err">Failed: {snap.meta.error}</div>}
          {!snap && <div className="empty">Select or create a workspace to start</div>}
          {node && anchor && (
            <div className="popover" style={{ left: `min(${anchor.x}px, calc(100% - 300px))`, top: `min(${anchor.y}px, calc(100% - 64px))` }}>
              <input autoFocus value={ask} placeholder={`Ask about ${node.title}…`} onChange={(e) => setAsk(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') sendAbout(); if (e.key === 'Escape') onSelect(undefined); }} />
            </div>
          )}
        </section>

        <section className="lower">
          {snap?.meta.kind === 'pr' && <Checklist crits={crits} state={snap.criteria} />}
          {snap && <Chat key={snap.meta.id} chat={snap.chat} busy={snap.busy} ready={snap.meta.state === 'ready'}
            proposed={snap.meta.kind === 'pr' ? 0 : snap.plan.nodes.filter((n) => n.state === 'proposed').length}
            onSend={(t) => send({ type: 'chat', id: snap.meta.id, text: t })} onStop={() => send({ type: 'abort', id: snap.meta.id })} />}
        </section>
      </main>

      <footer className={connected ? 'ok' : 'bad'}>
        <span>● {connected ? 'Connected' : 'Disconnected'}</span>
        {err && <span className="errtxt" onClick={() => setErr(undefined)}>⚠ {err}</span>}
        <span className="grow" />
        <span>{active?.name}</span>
      </footer>

      {diffReq && diffNode && (
        <DiffModal paths={diffPaths} status={statusMap} current={diffReq.path} text={diffs[diffReq.path]}
          onPick={(p) => setDiffReq({ nodeId: diffReq.nodeId, path: p })} onClose={() => setDiffReq(undefined)} />
      )}

      {panel && <div className="scrim" onClick={() => setPanel(false)} />}
      <aside className={`panel ${panel ? 'open' : ''}`}>
        <div className="phead"><div><small>REVIEW ASSISTANT</small><h2>{tab === 'prs' ? 'Open pull requests' : 'Agent workspaces'}</h2></div><button className="ghost" onClick={() => setPanel(false)}>✕</button></div>
        <div className="tabs"><button className={tab === 'prs' ? 'on' : ''} onClick={() => setTab('prs')}>PRs</button><button className={tab === 'ws' ? 'on' : ''} onClick={() => setTab('ws')}>Workspaces</button></div>
        {tab === 'prs' ? (
          <div className="pbody">
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (repoInput.trim()) { send({ type: 'addRepo', repo: repoInput.trim() }); setRepoInput(''); } }}>
              <input placeholder="owner/repository or GitHub URL" value={repoInput} onChange={(e) => setRepoInput(e.target.value)} /><button className="add">Add</button>
            </form>
            <div className="row">
              <select value={repo} onChange={(e) => setRepo(e.target.value)}>{repos.map((r) => <option key={r}>{r}</option>)}</select>
              <button onClick={() => send({ type: 'removeRepo', repo })} disabled={!repo}>Remove</button>
              <button onClick={() => repo && send({ type: 'listPRs', repo })} disabled={!repo}>Refresh</button>
            </div>
            {(prs[repo] ?? []).map((p) => (
              <div className="card hov prcard" key={p.number}>
                <div className="prinfo"><div className="prtitle"><b className="prnum">#{p.number}</b> {p.title}{p.draft && <em> draft</em>}</div><small>{p.repo}</small></div>
                <button className="primary" disabled={starting === p.number} onClick={() => { setStarting(p.number); send({ type: 'startReview', repo: p.repo, number: p.number }); }}>
                  {starting === p.number ? 'Preparing review…' : 'Start review →'}
                </button>
              </div>
            ))}
            {repo && prs[repo]?.length === 0 && <p className="muted">No open pull requests.</p>}
            {!repos.length && <p className="muted">Add a repository to list its open PRs. Uses your GITHUB_TOKEN or <code>gh</code> login.</p>}
          </div>
        ) : (
          <div className="pbody">
            <form className="wsform" onSubmit={(e) => { e.preventDefault(); if (wsName.trim()) send({ type: 'createWorkspace', name: wsName.trim(), folder: wsFolder.trim() || undefined }); }}>
              <div className="row"><input placeholder="New workspace..." value={wsName} onChange={(e) => setWsName(e.target.value)} /><button className="add">Add</button></div>
              <input className="small" placeholder="Code folder (optional, absolute path — default: new empty git folder)" value={wsFolder} onChange={(e) => setWsFolder(e.target.value)} />
            </form>
            <form className="wsform" onSubmit={(e) => { e.preventDefault(); if (cloneRepo.trim()) send({ type: 'cloneRepo', repo: cloneRepo.trim(), branch: cloneBranch.trim() || undefined, token: cloneToken.trim() || undefined }); }}>
              <div className="row"><input placeholder="Add repo without a PR: owner/repo or GitHub URL" value={cloneRepo} onChange={(e) => setCloneRepo(e.target.value)} /><button className="add">Clone</button></div>
              <input className="small" placeholder="Branch (optional — default: repo's default branch)" value={cloneBranch} onChange={(e) => setCloneBranch(e.target.value)} />
              <input className="small" type="password" autoComplete="off" placeholder="GitHub token (optional — default: GITHUB_TOKEN / gh login)" value={cloneToken} onChange={(e) => setCloneToken(e.target.value)} />
            </form>
            {[...workspaces].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).map((w) => (
              <div key={w.id} className={`card hov wsrow ${w.id === activeId ? 'cur' : ''}`} onClick={() => { select(w.id); setPanel(false); }}>
                <div className="wsinfo">
                  <div className="wsname" title={w.name}>{w.name}</div>
                  <small>{w.kind === 'pr' ? `${w.repo}#${w.number}  ` : ''}{age(w.createdAt)}</small>
                </div>
                {w.busy ? (
                  <>
                    <span className="dot" title="Agent running" />
                    <button className="icon" title="Stop" onClick={(e) => { e.stopPropagation(); send({ type: 'abort', id: w.id }); }}>■</button>
                  </>
                ) : (
                  <button className="icon" disabled={w.kind === 'self'} title={w.kind === 'self' ? 'This workspace cannot be deleted' : 'Delete'}
                    onClick={(e) => { e.stopPropagation(); send({ type: 'remove', id: w.id }); }}>🗑</button>
                )}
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

function Chat({ chat, busy, ready, proposed, onSend, onStop }: { chat: ChatEvent[]; busy: boolean; ready: boolean; proposed: number; onSend: (t: string) => void; onStop: () => void }) {
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [chat.length, busy]);
  const results = new Map(chat.flatMap((e) => (e.kind === 'tool_result' ? [[e.id, e] as const] : [])));
  const submit = () => { if (text.trim() && !busy) { onSend(text.trim()); setText(''); } };
  return (
    <div className="chat">
      <div className="log" ref={log}>
        {chat.map((e, i) => {
          if (e.kind === 'user') return <div key={i} className="msg user">{e.text}</div>;
          if (e.kind === 'text') return <div key={i} className="msg bot"><Md text={e.text} /></div>;
          if (e.kind === 'tool') {
            const r = results.get(e.id);
            return <div key={i} className={`tool ${r ? (r.ok ? 'ok' : 'fail') : ''}`} title={r?.text}><i>{r ? (r.ok ? '✓' : '✗') : '●'}</i> <code>{e.name}</code>{e.summary && <span> — {e.summary}</span>}</div>;
          }
          if (e.kind === 'error') return <div key={i} className="msg errmsg">{e.text}</div>;
          return null;
        })}
        {busy && <div className="tool thinking">● Thinking…</div>}
        {!busy && ready && proposed > 0 && (
          <div className="proposalbar">
            <button className="primary" onClick={() => onSend('implement')}>Implement ({proposed} proposed)</button>
            <button onClick={() => onSend('discard the proposal')}>Discard</button>
          </div>
        )}
      </div>
      <div className="inputrow">
        <textarea rows={2} value={text} placeholder={ready ? 'Ask about this workspace…  (Enter to send, Shift+Enter for newline)' : 'Workspace not ready'} disabled={!ready}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} />
        {busy ? <button onClick={onStop}>Stop</button> : <button className="primary" onClick={submit} disabled={!text.trim() || !ready}>Send</button>}
      </div>
    </div>
  );
}
