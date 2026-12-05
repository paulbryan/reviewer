import ELK from 'elkjs/lib/elk.bundled.js';
import type { Plan, PlanNode, Placed } from '../ui/types.js';

// Layout runs on the server (cached per plan) so the browser never downloads or runs the elk engine.
const elk = new ELK();
export const LEAF_W = 270;

/** Rough rendered height of a node's header (title + description + file chips). */
export function headerHeight(n: PlanNode, width = LEAF_W) {
  const descLines = n.description ? Math.ceil(n.description.length / ((width - 24) / 6.4)) : 0;
  const chipRows = Math.ceil((n.files?.length ?? 0) / 2);
  return 40 + descLines * 17 + chipRows * 27 + (chipRows ? 8 : 0);
}

const cache = new Map<string, Placed[]>();
export async function layoutPlan(plan: Plan): Promise<Placed[]> {
  const ck = JSON.stringify(plan);
  const hit = cache.get(ck);
  if (hit) return hit;
  const kids = new Map<string | null, PlanNode[]>();
  const ids = new Set(plan.nodes.map((n) => n.id));
  for (const n of plan.nodes) {
    const p = n.parent && ids.has(n.parent) ? n.parent : null;
    kids.set(p, [...(kids.get(p) ?? []), n]);
  }
  const build = (n: PlanNode): any => {
    const c = kids.get(n.id);
    if (!c?.length) return { id: n.id, width: LEAF_W, height: headerHeight(n) + 12 };
    return {
      id: n.id, children: c.map(build),
      layoutOptions: { 'elk.padding': `[top=${headerHeight(n) + 16},left=16,bottom=16,right=16]`, 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT' },
    };
  };
  const root = {
    id: 'root',
    layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', 'elk.spacing.nodeNode': '40', 'elk.layered.spacing.nodeNodeBetweenLayers': '70', 'elk.edgeRouting': 'POLYLINE' },
    children: (kids.get(null) ?? []).map(build),
    edges: plan.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  };
  let laid: any;
  try { laid = await elk.layout(root as any); }
  catch { // cross-hierarchy edge trouble: retry without edges
    laid = await elk.layout({ ...root, edges: [] } as any);
  }
  const out: Placed[] = [];
  const walk = (n: any, parent?: string) => {
    for (const c of n.children ?? []) {
      out.push({ id: c.id, x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? LEAF_W, h: c.height ?? 80, parent, group: !!c.children?.length });
      walk(c, c.id);
    }
  };
  walk(laid);
  if (cache.size >= 20) cache.delete(cache.keys().next().value!);
  cache.set(ck, out);
  return out;
}
