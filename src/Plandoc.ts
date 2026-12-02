import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

export type NodeState = 'existing' | 'proposed' | 'changed';
export interface PlanNode { id: string; title: string; description?: string; parent?: string | null; files?: string[]; state?: NodeState; badge?: string }
export interface PlanEdge { from: string; to: string; label?: string; both?: boolean }
export interface Plan { nodes: PlanNode[]; edges: PlanEdge[] }

export interface PlanOp {
  op: 'add_node' | 'update_node' | 'remove_node' | 'add_edge' | 'remove_edge';
  id?: string; title?: string; description?: string; parent?: string | null;
  files?: string[]; state?: NodeState; badge?: string; both?: boolean; from?: string; to?: string; label?: string;
}

export const emptyPlan = (): Plan => ({ nodes: [], edges: [] });

function descendants(plan: Plan, id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of plan.nodes) if (n.parent && out.has(n.parent) && !out.has(n.id)) { out.add(n.id); grew = true; }
  }
  return out;
}

/** Applies ops in order. Bad ops are reported and skipped; good ones still apply. */
export function applyOps(input: Plan, ops: PlanOp[]): { plan: Plan; errors: string[] } {
  const plan: Plan = structuredClone(input);
  const errors: string[] = [];
  const find = (id?: string) => plan.nodes.find((n) => n.id === id);
  ops.forEach((o, i) => {
    const err = (m: string) => errors.push(`op ${i} (${o.op}): ${m}`);
    switch (o.op) {
      case 'add_node': {
        if (!o.id || !o.title) return err('id and title required');
        if (find(o.id)) return err(`node "${o.id}" already exists; use update_node`);
        if (o.parent && !find(o.parent)) return err(`parent "${o.parent}" not found (add parents first)`);
        plan.nodes.push({ id: o.id, title: o.title, description: o.description, parent: o.parent ?? null, files: o.files ?? [], state: o.state ?? 'existing', badge: o.badge });
        return;
      }
      case 'update_node': {
        const n = find(o.id);
        if (!n) return err(`node "${o.id}" not found`);
        if (o.parent !== undefined) {
          if (o.parent && !find(o.parent)) return err(`parent "${o.parent}" not found`);
          if (o.parent && descendants(plan, n.id).has(o.parent)) return err('parent would create a cycle');
          n.parent = o.parent;
        }
        if (o.title !== undefined) n.title = o.title;
        if (o.description !== undefined) n.description = o.description;
        if (o.files !== undefined) n.files = o.files;
        if (o.state !== undefined) n.state = o.state;
        if (o.badge !== undefined) n.badge = o.badge;
        return;
      }
      case 'remove_node': {
        if (!find(o.id)) return err(`node "${o.id}" not found`);
        const gone = descendants(plan, o.id!);
        plan.nodes = plan.nodes.filter((n) => !gone.has(n.id));
        plan.edges = plan.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
        return;
      }
      case 'add_edge': {
        if (!find(o.from) || !find(o.to)) return err('from and to must be existing node ids');
        if (!plan.edges.some((e) => e.from === o.from && e.to === o.to && e.label === o.label))
          plan.edges.push({ from: o.from!, to: o.to!, label: o.label, ...(o.both ? { both: true } : {}) });
        return;
      }
      case 'remove_edge': {
        const before = plan.edges.length;
        plan.edges = plan.edges.filter((e) => !(e.from === o.from && e.to === o.to && (o.label === undefined || e.label === o.label)));
        if (before === plan.edges.length) err('no matching edge');
        return;
      }
      default: err('unknown op');
    }
  });
  return { plan, errors };
}

export class PlanStore {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(readonly file: string) {}

  read(): Plan {
    try {
      const p = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { nodes: Array.isArray(p.nodes) ? p.nodes : [], edges: Array.isArray(p.edges) ? p.edges : [] };
    } catch { return emptyPlan(); }
  }
  write(plan: Plan) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(plan, null, 2));
    fs.renameSync(tmp, this.file);
  }
  /** Serialised read-modify-write so parallel tool calls never lose edits. */
  apply(ops: PlanOp[]): Promise<{ plan: Plan; errors: string[] }> {
    const run = async () => { const r = applyOps(this.read(), ops); if (r.plan && ops.length) this.write(r.plan); return r; };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }
}

/** Emits 'change' (Plan) whenever the plandoc file changes on disk, whoever changed it. */
export class PlanWatcher extends EventEmitter {
  private w?: fs.FSWatcher; private t?: NodeJS.Timeout;
  constructor(private store: PlanStore) { super(); }
  start() {
    const dir = path.dirname(this.store.file), name = path.basename(this.store.file);
    fs.mkdirSync(dir, { recursive: true });
    this.w = fs.watch(dir, (_e, f) => {
      if (f !== name) return;
      clearTimeout(this.t);
      this.t = setTimeout(() => this.emit('change', this.store.read()), 80);
    });
  }
  close() { clearTimeout(this.t); this.w?.close(); }
}
