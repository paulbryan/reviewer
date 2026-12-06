import { Fragment, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Anchor } from './Graph';
// Start fetching the diagram chunk now so it downloads in parallel with the websocket handshake, off the first-paint path.
const graphChunk = import('./Graph');
const Graph = lazy(() => graphChunk.then((m) => ({ default: m.Graph })));
import { DiffModal } from './Diff';
import { Md } from './Md';
import { splitActions } from '../src/splitActions';
import type { ActionHost } from './Actions';
const AgentActions = lazy(() => import('./Actions'));
import type { AskQuestion, ChatEvent, CriteriaState, Meta, PR, Snapshot } from './types';

interface Crit { id: string; label: string }
interface MergeInfo { repo: string; number: number; baseRef?: string; reviewed: boolean; noes: string[]; pending: number; methods: string[] }

/** GitHub PR links in text → unique [owner/repo, number] pairs. */
function prLinks(text: string): [string, number][] {
  const seen = new Map<string, [string, number]>();
  for (const m of text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)) seen.set(`${m[1]}#${m[2]}`, [m[1], Number(m[2])]);
  return [...seen.values()];
}

function useSocket(onMsg: (m: any) => void) {
  const ws = useRef<WebSocket | undefined>(undefined);
  const [connected, setConnected] = useState(false);
  const handler = useRef(onMsg); handler.current = onMsg;
  useEffect(() => {
    let closed = false, timer: any;
    const open = () => {
      const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); ws.current = s;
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
  const [merge, setMerge] = useState<{ key: string; stage: 'loading' | 'ready' | 'merging'; info?: MergeInfo }>();
  const [mergedKeys, setMergedKeys] = useState<Set<string>>(new Set());
  const [prState, setPrState] = useState<Record<string, 'open' | 'closed' | 'merged'>>({});
  const prAsked = useRef(new Set<string>());
  const prTitleRef = useRef<HTMLInputElement>(null);
  const [prRepo, setPrRepo] = useState('');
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
      case 'mergeMethods': setMerge((s) => (s && s.key === m.key && s.stage === 'loading' ? { ...s, stage: 'ready', info: m } : s)); break;
      case 'prStatus': setPrState((s) => ({ ...s, ...m.states })); break;
      case 'merged': setMergedKeys((s) => new Set(s).add(m.key)); setMerge(undefined); break;
      case 'prs': setPrs((p) => ({ ...p, [m.repo]: m.prs })); setErr(undefined); break;
      case 'started': select(m.id); setPanel(false); setStarting(undefined); setWsName(''); setWsFolder(''); setCloneRepo(''); setCloneBranch(''); setCloneToken(''); break;
      case 'snapshot': if (m.id === activeRef.current) setSnap(m.data); break;
      case 'plan': if (m.id === activeRef.current) setSnap((s) => s && { ...s, plan: m.data, placed: m.placed }); break;
      case 'criteria': if (m.id === activeRef.current) setSnap((s) => s && { ...s, criteria: m.data as CriteriaState }); break;
      case 'files': if (m.id === activeRef.current) setSnap((s) => s && { ...s, files: m.data }); break;
      case 'chat': if (m.id === activeRef.current) setSnap((s) => s && { ...s, chat: [...s.chat, m.data], busy: m.data.kind === 'done' ? false : s.busy }); break;
      case 'status': if (m.id === activeRef.current) setSnap((s) => s && { ...s, busy: m.data === 'working' }); break;
      case 'diff': if (m.id === activeRef.current) setDiffs((d) => ({ ...d, [m.path]: m.text })); break;
      case 'error': setErr(m.text); setStarting(undefined); setPrBusy(false); setMerge(undefined); break;
    }
  });
  const snapRef = useRef(snap); snapRef.current = snap;

  function select(id: string) {
    setActiveId(id); activeRef.current = id; localStorage.setItem('ws', id);
    setSnap(undefined); snapRef.current = undefined; setSelNode(undefined); setDiffReq(undefined); setDiffs({});
    send({ type: 'select', id });
  }
  useEffect(() => { document.documentElement.dataset.theme = light ? 'light' : 'dark'; localStorage.setItem('theme', light ? 'light' : 'dark'); }, [light]);
  // Re-fetch every time the PRs tab opens (PRs may have been created or merged elsewhere); the cached list shows meanwhile.
  useEffect(() => { if (repo && panel && tab === 'prs') send({ type: 'listPRs', repo }); }, [repo, panel, tab]);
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

  // Create PR target: the workspace itself, or (folders holding several repos) the picked nested repo; defaults to one with changes.
  const subDirs = Object.keys(active?.subRepos ?? {});
  const filesIn = (dir: string) => (snap?.files ?? []).filter((f) => f.path.startsWith(`${dir}/`)).length;
  const prSub = subDirs.includes(prRepo) ? prRepo : subDirs.find((d) => filesIn(d) > 0) ?? subDirs[0];
  const prTarget = prSub ? active?.subRepos?.[prSub] : active;
  const prFiles = prSub ? filesIn(prSub) : snap?.files.length ?? 0;

  // Merging and reviewing PRs, from a PR workspace header or from PR links (header after Create PR, agent replies).
  const reviewWs = (repo: string, n: number) => workspaces.find((w) => w.kind === 'pr' && w.repo === repo && w.number === n);
  const isMerged = (repo: string, n: number) => mergedKeys.has(`${repo}#${n}`) || prState[`${repo}#${n}`] === 'merged' || !!reviewWs(repo, n)?.merged;
  // Ask GitHub once per session for the real state of PR links that appear in the chat or header.
  useEffect(() => {
    const texts = [...(snap?.chat ?? []).flatMap((e) => (e.kind === 'text' ? [e.text] : [])), active?.url ?? ''];
    const fresh = texts.flatMap(prLinks).filter(([r, n]) => !prAsked.current.has(`${r}#${n}`));
    if (!fresh.length || !connected) return;
    fresh.forEach(([r, n]) => prAsked.current.add(`${r}#${n}`));
    for (let i = 0; i < fresh.length; i += 20) send({ type: 'prStatus', prs: fresh.slice(i, i + 20).map(([repo, number]) => ({ repo, number })) });
  }, [snap?.chat.length, active?.url, connected]);
  const openMerge = (key: string, target: { id: string } | { repo: string; number: number }) => {
    setMerge({ key, stage: 'loading' }); send({ type: 'mergeMethods', key, ...target });
  };
  const mergeLabel = (key: string, idle: string) => (merge?.key === key && merge.stage !== 'ready' ? (merge.stage === 'loading' ? 'Checking…' : 'Merging…') : idle);
  const prButtons = (repo: string, n: number) => {
    const key = `${repo}#${n}`, rw = reviewWs(repo, n);
    return (
      <span className="prbtns" key={key}>
        <button type="button" onClick={() => (rw ? (select(rw.id), setPanel(false)) : send({ type: 'startReview', repo, number: n }))}>{rw ? `Open review #${n}` : `Review PR #${n}`}</button>
        {isMerged(repo, n) ? <span className="merged">#{n} merged ✓</span>
          : prState[key] === 'closed' ? <span className="muted">#{n} closed</span>
          : <button type="button" disabled={!!merge} onClick={() => openMerge(key, { repo, number: n })}>{mergeLabel(key, `Merge PR #${n}…`)}</button>}
      </span>
    );
  };
  const prActions = (text: string) => { const links = prLinks(text); return links.length ? <div className="prbtnrow">{links.map(([r, n]) => prButtons(r, n))}</div> : null; };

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
        {snap && active && active.kind === 'pr' && active.state === 'ready' && (
          <div className="mergewrap">
            {active.url && <a href={active.url} target="_blank" rel="noreferrer">PR ↗</a>}
            {isMerged(active.repo ?? '', active.number ?? 0) ? <span className="merged">Merged ✓</span> : (
              <button className="primary" disabled={snap.busy || !!merge} title={snap.busy ? 'Wait for the review to finish' : undefined}
                onClick={() => openMerge(`${active.repo}#${active.number}`, { id: active.id })}>
                {mergeLabel(`${active.repo}#${active.number}`, 'Merge PR…')}
              </button>
            )}
          </div>
        )}
        {snap && active && active.kind === 'custom' && active.state === 'ready' && (
          <form className="prform" onSubmit={(e) => {
            e.preventDefault();
            if (!prTarget?.url && !prTitle.trim()) return;
            setPrBusy(true); send({ type: 'createPR', id: active.id, title: prTitle.trim(), body: prBody, subRepo: prSub });
          }}>
            {subDirs.length > 0 && (
              <select value={prSub} onChange={(e) => setPrRepo(e.target.value)} title="Repo for Create PR / Push update">
                {subDirs.map((d) => <option key={d} value={d}>{d} ({filesIn(d)})</option>)}
              </select>
            )}
            {prTarget?.url && <a href={prTarget.url} target="_blank" rel="noreferrer">PR ↗</a>}
            {prTarget?.url && prLinks(prTarget.url).map(([r, n]) => prButtons(r, n))}
            <input ref={prTitleRef} value={prTitle} onChange={(e) => setPrTitle(e.target.value)} placeholder={prTarget?.url ? 'Commit message (optional)' : 'PR title'} />
            {!prTarget?.url && <input value={prBody} onChange={(e) => setPrBody(e.target.value)} placeholder="Description (optional)" />}
            <button className="primary" disabled={prBusy || snap.busy || (!prTarget?.url && !prTitle.trim())}
              title={snap.busy ? 'Wait for the agent to finish' : `Commits all ${prFiles} changed file(s) in ${prSub ?? 'the folder'}`}>
              {prBusy ? 'Pushing…' : prTarget?.url ? 'Push update' : `Create PR (${prFiles} files)`}
            </button>
          </form>
        )}
      </header>

      <main>
        <section className="canvas">
          {snap && snap.meta.state === 'ready' && <Suspense fallback={<div className="empty">Loading diagram…</div>}><Graph plan={snap.plan} placed={snap.placed} files={snap.files} selected={selNode} name={snap.meta.name} onSelect={onSelect} onFile={onFile}
            onRefresh={snap.meta.kind === 'pr' ? undefined : snap.busy ? null : () => send({ type: 'chat', id: snap.meta.id, text: 'refresh the diagram' })} /></Suspense>}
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
            onSend={(t) => send({ type: 'chat', id: snap.meta.id, text: t })}
            onAnswer={(qid, answers) => send({ type: 'answer', id: snap.meta.id, qid, answers })}
            prNudge={active?.kind === 'custom' && snap.files.length > 0 ? (prTarget?.url ? 'Push update' : `Create PR (${prFiles} files${prSub ? ` in ${prSub}` : ''})`) : undefined}
            onPrNudge={() => prTitleRef.current?.focus()} prActions={prActions} prButtons={prButtons} onStop={() => send({ type: 'abort', id: snap.meta.id })} />}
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

      {merge?.stage === 'ready' && merge.info && (() => {
        const info = merge.info, key = merge.key;
        const names: Record<string, string> = { merge: 'Create merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge' };
        return (
          <>
            <div className="scrim mergescrim" onClick={() => setMerge(undefined)} />
            <div className="mergebox">
              <b>Merge {info.repo}#{info.number}{info.baseRef ? ` into ${info.baseRef}` : ''}?</b>
              {info.reviewed
                ? <small className="muted">Only the reviewed commit is merged; if the PR has new commits, GitHub will refuse.</small>
                : <div className="mergewarn">⚠ Not reviewed in Review Assistant. This merges the PR's current head.</div>}
              {info.noes.length > 0 && <div className="mergewarn">⚠ Review marked No: {info.noes.join('; ')}</div>}
              {info.pending > 0 && <div className="mergewarn">⚠ {info.pending} checklist item(s) still pending</div>}
              <div className="row">
                {info.methods.map((k) => (
                  <button key={k} className="primary" onClick={() => {
                    setMerge({ key, stage: 'merging' });
                    const w = reviewWs(info.repo, info.number);
                    send({ type: 'mergePR', key, method: k, ...(w ? { id: w.id } : { repo: info.repo, number: info.number }) });
                  }}>{names[k] ?? k}</button>
                ))}
                <button onClick={() => setMerge(undefined)}>Cancel</button>
              </div>
            </div>
          </>
        );
      })()}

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
            {(() => {
              const sorted = [...workspaces].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
              const sections = [['PR REVIEWS', sorted.filter((w) => w.kind === 'pr')], ['WORKSPACES', sorted.filter((w) => w.kind !== 'pr')]] as const;
              const kind = (w: Meta) => w.kind === 'pr' ? (w.merged ? ['merged', 'Merged'] : ['pr', `PR #${w.number}`]) : w.kind === 'self' ? ['code', 'App'] : w.repo ? ['code', 'Repo'] : ['code', 'Code'];
              return sections.filter(([, list]) => list.length).map(([title, list]) => (
                <div key={title} className="wssection">
                  <small className="wshead">{title}</small>
                  {list.map((w) => { const [k, label] = kind(w); return (
              <div key={w.id} className={`card hov wsrow k-${k} ${w.id === activeId ? 'cur' : ''}`} onClick={() => { select(w.id); setPanel(false); }}>
                <i className={`kpill k-${k}`}>{label}</i>
                <div className="wsinfo">
                  <div className="wsname" title={w.name}>{w.name}</div>
                  <small>{w.repo ? `${w.repo} · ` : ''}{age(w.createdAt)}</small>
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
                  ); })}
                </div>
              ));
            })()}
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

/** An agent question (AskUserQuestion) as buttons; read-only once answered or no longer waiting. */
function AskCard({ questions, answers, live, onAnswer }: { questions: AskQuestion[]; answers?: Record<string, string>; live: boolean; onAnswer: (a: Record<string, string>) => void }) {
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const value = (q: AskQuestion) => [...(picks[q.question] ?? []), ...(other[q.question]?.trim() ? [other[q.question].trim()] : [])].join(', ');
  const single = questions.length === 1 && !questions[0].multiSelect;
  const submit = (a: Record<string, string>) => { if (questions.every((q) => a[q.question])) onAnswer(a); };
  const all = () => Object.fromEntries(questions.map((q) => [q.question, value(q)]));
  return (
    <div className="ask">
      {questions.map((q) => (
        <div key={q.question} className="askq">
          <div className="askt">{q.header && <i className="pill">{q.header}</i>} {q.question}</div>
          {answers ? <div className="aska">→ {answers[q.question] ?? '—'}</div> : !live ? <div className="aska muted">Not answered</div> : (
            <>
              <div className="askopts">
                {q.options.map((o) => {
                  const on = picks[q.question]?.includes(o.label);
                  return (
                    <button key={o.label} className={on ? 'primary' : ''} title={o.description} onClick={() => {
                      if (single) return submit({ [q.question]: o.label });
                      setPicks((p) => ({ ...p, [q.question]: q.multiSelect ? (on ? p[q.question].filter((l) => l !== o.label) : [...(p[q.question] ?? []), o.label]) : [o.label] }));
                    }}><b>{o.label}</b>{o.description && <small>{o.description}</small>}</button>
                  );
                })}
              </div>
              <input placeholder="Other…" value={other[q.question] ?? ''} onChange={(e) => setOther((s) => ({ ...s, [q.question]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter' && single && other[q.question]?.trim()) submit({ [q.question]: other[q.question].trim() }); }} />
            </>
          )}
        </div>
      ))}
      {live && !answers && !single && <button className="primary" disabled={!questions.every((q) => value(q))} onClick={() => submit(all())}>Send answers</button>}
    </div>
  );
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

function Chat({ chat, busy, ready, proposed, prNudge, prActions, prButtons, onSend, onAnswer, onPrNudge, onStop }: {
  chat: ChatEvent[]; busy: boolean; ready: boolean; proposed: number; prNudge?: string; prActions: (text: string) => ReactNode; prButtons: ActionHost['pr'];
  onSend: (t: string) => void; onAnswer: (qid: string, a: Record<string, string>) => void; onPrNudge: () => void; onStop: () => void;
}) {
  // Offer Create PR only right after a turn in which the agent edited files.
  const lastUser = chat.findLastIndex((e) => e.kind === 'user');
  const editedLastTurn = chat.slice(lastUser + 1).some((e) => e.kind === 'tool' && EDIT_TOOLS.has(e.name));
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [chat.length, busy]);
  const results = new Map(chat.flatMap((e) => (e.kind === 'tool_result' ? [[e.id, e] as const] : [])));
  const answered = new Map(chat.flatMap((e) => (e.kind === 'answer' ? [[e.id, e.answers] as const] : [])));
  // Only the newest unanswered question can still be waiting, and only while the agent is busy.
  const lastAsk = chat.findLastIndex((e) => e.kind === 'ask');
  const submit = () => { if (text.trim() && !busy) { onSend(text.trim()); setText(''); } };
  return (
    <div className="chat">
      <div className="log" ref={log}>
        {chat.map((e, i) => {
          if (e.kind === 'user') return <div key={i} className="msg user">{e.text}</div>;
          if (e.kind === 'text') {
            const { prose, code } = splitActions(e.text), fallback = prActions(prose);
            return <Fragment key={i}><div className="msg bot"><Md text={prose} /></div>
              {code ? <Suspense fallback={null}><AgentActions code={code} host={{ pr: prButtons, send: onSend }} fallback={fallback} /></Suspense> : fallback}</Fragment>;
          }
          if (e.kind === 'tool') {
            const r = results.get(e.id);
            return <div key={i} className={`tool ${r ? (r.ok ? 'ok' : 'fail') : ''}`} title={r?.text}><i>{r ? (r.ok ? '✓' : '✗') : '●'}</i> <code>{e.name}</code>{e.summary && <span> — {e.summary}</span>}</div>;
          }
          if (e.kind === 'error') return <div key={i} className="msg errmsg">{e.text}</div>;
          if (e.kind === 'ask') return <AskCard key={i} questions={e.questions} answers={answered.get(e.id)} live={busy && i === lastAsk} onAnswer={(a) => onAnswer(e.id, a)} />;
          return null;
        })}
        {busy && <div className="tool thinking">● Thinking…</div>}
        {!busy && ready && proposed > 0 && (
          <div className="proposalbar">
            <button className="primary" onClick={() => onSend('implement')}>Implement ({proposed} proposed)</button>
            <button onClick={() => onSend('discard the proposal')}>Discard</button>
          </div>
        )}
        {!busy && ready && proposed === 0 && prNudge && editedLastTurn && (
          <div className="proposalbar"><button className="primary" onClick={onPrNudge}>{prNudge}</button></div>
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
