import { useEffect, useMemo, useState } from 'react';
import { ReactFlow, Background, Controls, Handle, Position, type Node, type Edge, type NodeProps, MarkerType } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { layout, type Placed } from './layout';
import type { ChangedFile, Plan, PlanNode } from './types';

type Data = { node: PlanNode; files: Map<string, ChangedFile['status']>; group: boolean; selected: boolean };

function Box({ data }: NodeProps<Node<Data>>) {
  const { node, files, group, selected } = data;
  return (
    <div className={`pnode ${node.state ?? 'existing'} ${group ? 'group' : ''} ${selected ? 'selected' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="ptitle">{node.title}</div>
      {node.description && <div className="pdesc">{node.description}</div>}
      {!!node.files?.length && (
        <div className="chips">
          {node.files.map((f) => {
            const s = files.get(f);
            return <span key={f} className={`chip ${s ?? ''}`} title={f}>{f.split('/').pop()}{s && <b>{s}</b>}</span>;
          })}
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { box: Box };

export function Graph({ plan, files, selected, onSelect }: { plan: Plan; files: ChangedFile[]; selected?: string; onSelect: (id?: string) => void }) {
  const [placed, setPlaced] = useState<Placed[]>([]);
  // Re-layout only when structure/text changes, not when file statuses change.
  const key = JSON.stringify(plan);
  useEffect(() => { let live = true; layout(plan).then((p) => live && setPlaced(p)).catch(console.error); return () => { live = false; }; }, [key]);

  const statusMap = useMemo(() => new Map(files.map((f) => [f.path, f.status])), [files]);
  const byId = useMemo(() => new Map(plan.nodes.map((n) => [n.id, n])), [plan]);

  const nodes: Node<Data>[] = useMemo(() => {
    // parents must precede children
    const depth = (p: Placed): number => (p.parent ? 1 + depth(placed.find((q) => q.id === p.parent)!) : 0);
    return [...placed].sort((a, b) => depth(a) - depth(b)).filter((p) => byId.has(p.id)).map((p) => ({
      id: p.id, type: 'box', position: { x: p.x, y: p.y }, parentId: p.parent, extent: p.parent ? 'parent' as const : undefined,
      style: { width: p.w, height: p.h }, draggable: false,
      data: { node: byId.get(p.id)!, files: statusMap, group: p.group, selected: p.id === selected },
    }));
  }, [placed, byId, statusMap, selected]);

  const edges: Edge[] = useMemo(() => plan.edges.map((e, i) => ({
    id: `${e.from}-${e.to}-${i}`, source: e.from, target: e.to, label: e.label, type: 'default',
    markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: 'var(--edge)' }, labelStyle: { fill: 'var(--muted)', fontSize: 11 },
    labelBgStyle: { fill: 'var(--bg)' },
  })), [plan]);

  if (!plan.nodes.length) return <div className="empty">The diagram will appear here as the agent builds it…</div>;
  return (
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView minZoom={0.1} nodesConnectable={false}
      onNodeClick={(_, n) => onSelect(n.id)} onPaneClick={() => onSelect(undefined)} proOptions={{ hideAttribution: true }}>
      <Background gap={20} size={1.2} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
