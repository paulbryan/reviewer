import { useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, Panel, Handle, Position, type Node, type Edge, type NodeProps, MarkerType } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { layout, type Placed } from './layout';
import { download, toMermaid, toSvg } from './export';
import type { ChangedFile, Plan, PlanNode } from './types';

export interface Anchor { x: number; y: number }
type Data = { node: PlanNode; files: Map<string, ChangedFile['status']>; group: boolean; selected: boolean; onFile: (nodeId: string, path: string) => void };

function Box({ data }: NodeProps<Node<Data>>) {
  const { node, files, group, selected, onFile } = data;
  return (
    <div className={`pnode ${node.state ?? 'existing'} ${group ? 'group' : ''} ${selected ? 'selected' : ''}`}>
      <Handle type="target" position={Position.Left} />
      {node.badge && <span className="badge">{node.badge}</span>}
      <div className="ptitle">{node.title}</div>
      {node.description && <div className="pdesc">{node.description}</div>}
      {!!node.files?.length && (
        <div className="chips">
          {node.files.map((f) => {
            const s = files.get(f);
            return (
              <span key={f} className={`chip ${s ?? ''}`} title={`${f} — click to view changes`}
                onClick={(ev) => { ev.stopPropagation(); onFile(node.id, f); }}>
                {f.split('/').pop()}{s && <b>{s}</b>}
              </span>
            );
          })}
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { box: Box };

export function Graph({ plan, files, selected, name, onSelect, onFile, onRefresh }: {
  plan: Plan; files: ChangedFile[]; selected?: string; name: string;
  onSelect: (id?: string, anchor?: Anchor) => void; onFile: (nodeId: string, path: string) => void;
  /** Ask the agent to resync the diagram with the code; omitted (no button) for PR reviews, null while the agent is busy. */
  onRefresh?: (() => void) | null;
}) {
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const base = name.replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'diagram';
  const mermaid = () => '```mermaid\n' + toMermaid(plan) + '\n```\n';
  const wrap = useRef<HTMLDivElement>(null);
  // Re-layout only when structure/text changes, not when file statuses change.
  const key = JSON.stringify(plan);
  useEffect(() => { let live = true; layout(plan).then((p) => live && setPlaced(p)).catch(console.error); return () => { live = false; }; }, [key]);

  const statusMap = useMemo(() => new Map(files.map((f) => [f.path, f.status])), [files]);
  const byId = useMemo(() => new Map(plan.nodes.map((n) => [n.id, n])), [plan]);

  const nodes: Node<Data>[] = useMemo(() => {
    const depth = (p: Placed): number => (p.parent ? 1 + depth(placed.find((q) => q.id === p.parent)!) : 0);
    return [...placed].sort((a, b) => depth(a) - depth(b)).filter((p) => byId.has(p.id)).map((p) => ({
      id: p.id, type: 'box', position: { x: p.x, y: p.y }, parentId: p.parent, extent: p.parent ? 'parent' as const : undefined,
      style: { width: p.w, height: p.h }, draggable: false,
      data: { node: byId.get(p.id)!, files: statusMap, group: p.group, selected: p.id === selected, onFile },
    }));
  }, [placed, byId, statusMap, selected, onFile]);

  const edges: Edge[] = useMemo(() => plan.edges.map((e, i) => ({
    id: `${e.from}-${e.to}-${i}`, source: e.from, target: e.to, label: e.label, type: 'default',
    markerEnd: { type: MarkerType.ArrowClosed }, ...(e.both ? { markerStart: { type: MarkerType.ArrowClosed } } : {}),
    style: { stroke: 'var(--edge)' }, labelStyle: { fill: 'var(--muted)', fontSize: 11 }, labelBgStyle: { fill: 'var(--bg)' },
  })), [plan]);

  if (!plan.nodes.length) return <div className="empty">The diagram will appear here as the agent builds it…</div>;
  return (
    <div ref={wrap} className="graphwrap">
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView minZoom={0.1} nodesConnectable={false}
        onNodeClick={(ev, n) => {
          const el = (ev.target as HTMLElement).closest('.react-flow__node');
          const r = el?.getBoundingClientRect(), c = wrap.current?.getBoundingClientRect();
          onSelect(n.id, r && c ? { x: r.right - c.left + 8, y: r.top - c.top } : undefined);
        }}
        onPaneClick={() => onSelect(undefined)} onMoveStart={() => onSelect(undefined)} proOptions={{ hideAttribution: true }}>
        <Background gap={20} size={1.2} />
        <Controls showInteractive={false} />
        <Panel position="top-left" className="gtools">
          {onRefresh !== undefined && <button disabled={!onRefresh} onClick={() => onRefresh?.()} title="Ask the agent to update the diagram to match the code">⟳ Refresh</button>}
          <span className="gmenuwrap">
            <button onClick={() => setMenu((m) => !m)}>⇩ Export</button>
            {menu && (
              <div className="gmenu" onMouseLeave={() => setMenu(false)}>
                <button onClick={() => { void navigator.clipboard.writeText(mermaid()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? 'Copied ✓' : 'Copy Mermaid (for GitHub)'}</button>
                <button onClick={() => { download(`${base}.md`, mermaid(), 'text/markdown'); setMenu(false); }}>Mermaid .md</button>
                <button onClick={() => { download(`${base}.svg`, toSvg(plan, placed), 'image/svg+xml'); setMenu(false); }}>SVG image</button>
                <button onClick={() => { download(`${base}.plandoc`, JSON.stringify(plan, null, 2), 'application/json'); setMenu(false); }}>Plandoc JSON</button>
              </div>
            )}
          </span>
        </Panel>
        <Panel position="top-right" className="legend">
          <span><i className="existing" />Existing</span><span><i className="proposed" />Proposed</span><span><i className="changed" />Changed</span>
        </Panel>
      </ReactFlow>
    </div>
  );
}
