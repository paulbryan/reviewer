import type { Placed } from './layout';
import type { Plan, PlanNode } from './types';

/** Diagram → Mermaid flowchart (areas as subgraphs, proposed/changed styled). GitHub renders it in ```mermaid blocks. */
export function toMermaid(plan: Plan): string {
  const ids = new Set(plan.nodes.map((n) => n.id));
  const mid = (id: string) => `n_${id.replace(/\W/g, '_')}`;
  const label = (s: string) => s.replace(/"/g, '#quot;').replace(/[<>]/g, '');
  const kids = new Map<string, PlanNode[]>();
  for (const n of plan.nodes) {
    const p = n.parent && ids.has(n.parent) ? n.parent : '';
    kids.set(p, [...(kids.get(p) ?? []), n]);
  }
  const out = ['flowchart LR'];
  const walk = (n: PlanNode, ind: string) => {
    const text = label(n.title) + (n.description ? `<br/><small>${label(n.description)}</small>` : '');
    const children = kids.get(n.id);
    if (!children?.length) { out.push(`${ind}${mid(n.id)}["${text}"]`); return; }
    out.push(`${ind}subgraph ${mid(n.id)}["${label(n.title)}"]`);
    children.forEach((c) => walk(c, ind + '  '));
    out.push(`${ind}end`);
  };
  (kids.get('') ?? []).forEach((n) => walk(n, '  '));
  for (const e of plan.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    const arrow = e.both ? '<-->' : '-->';
    out.push(`  ${mid(e.from)} ${arrow}${e.label ? `|"${label(e.label)}"|` : ''} ${mid(e.to)}`);
  }
  out.push('  classDef proposed stroke:#e8913a,stroke-width:2px,stroke-dasharray:5 5', '  classDef changed stroke:#3fb950,stroke-width:3px');
  for (const st of ['proposed', 'changed'] as const) {
    const list = plan.nodes.filter((n) => n.state === st).map((n) => mid(n.id));
    if (list.length) out.push(`  class ${list.join(',')} ${st}`);
  }
  return out.join('\n');
}

/** Diagram → standalone SVG using the on-screen ELK layout and the current theme colours. */
export function toSvg(plan: Plan, placed: Placed[]): string {
  const css = getComputedStyle(document.documentElement);
  const c = (v: string, d: string) => css.getPropertyValue(v).trim() || d;
  const col = { bg: c('--bg', '#14161a'), panel: c('--panel', '#1c1f26'), line: c('--line', '#2b303a'), text: c('--text', '#e6e8ec'),
    muted: c('--muted', '#8b93a1'), edge: c('--edge', '#6b7587'), green: c('--green', '#3fb950'), orange: c('--orange', '#e8913a') };
  const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const byId = new Map(placed.map((p) => [p.id, p]));
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  const abs = (p: Placed): { x: number; y: number } => {
    const q = p.parent ? byId.get(p.parent) : undefined;
    const o = q ? abs(q) : { x: 0, y: 0 };
    return { x: o.x + p.x, y: o.y + p.y };
  };
  const depth = (p: Placed): number => (p.parent && byId.has(p.parent) ? 1 + depth(byId.get(p.parent)!) : 0);
  const pad = 20;
  const boxes = placed.filter((p) => nodes.has(p.id)).map((p) => ({ p, a: abs(p), n: nodes.get(p.id)! })).sort((a, b) => depth(a.p) - depth(b.p));
  const W = Math.max(0, ...boxes.map((b) => b.a.x + b.p.w)) + pad * 2, H = Math.max(0, ...boxes.map((b) => b.a.y + b.p.h)) + pad * 2;
  const wrap = (s: string, width: number) => {
    const per = Math.max(10, Math.floor((width - 24) / 6.4)), lines: string[] = [];
    let cur = '';
    for (const w of s.split(/\s+/)) { if ((cur + ' ' + w).trim().length > per) { if (cur) lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
    if (cur) lines.push(cur);
    return lines;
  };
  const parts: string[] = [];
  for (const { p, a, n } of boxes) {
    const x = a.x + pad, y = a.y + pad, st = n.state ?? 'existing';
    const stroke = st === 'proposed' ? col.orange : col.line;
    parts.push(`<rect x="${x}" y="${y}" width="${p.w}" height="${p.h}" rx="8" fill="${p.group ? col.bg : col.panel}" fill-opacity="${p.group ? 0.55 : 1}" stroke="${stroke}"${st === 'proposed' ? ' stroke-dasharray="5 4"' : ''}/>`);
    if (st !== 'existing') parts.push(`<rect x="${x}" y="${y + 4}" width="4" height="${p.h - 8}" fill="${st === 'proposed' ? col.orange : col.green}"/>`);
    parts.push(`<text x="${x + 12}" y="${y + 20}" fill="${col.text}" font-weight="600" font-size="13">${xml(n.title)}</text>`);
    if (n.badge) parts.push(`<text x="${x + p.w - 10}" y="${y + 16}" text-anchor="end" fill="${col.muted}" font-size="10" font-family="ui-monospace,monospace">${xml(n.badge)}</text>`);
    if (n.description) wrap(n.description, p.w).slice(0, p.group ? 2 : 4).forEach((l, i) =>
      parts.push(`<text x="${x + 12}" y="${y + 38 + i * 15}" fill="${col.muted}" font-size="12">${xml(l)}</text>`));
  }
  for (const e of plan.edges) {
    const s = byId.get(e.from), t = byId.get(e.to);
    if (!s || !t) continue;
    const sa = abs(s), ta = abs(t);
    const x1 = sa.x + s.w + pad, y1 = sa.y + s.h / 2 + pad, x2 = ta.x + pad, y2 = ta.y + t.h / 2 + pad, dx = Math.max(40, Math.abs(x2 - x1) / 2);
    parts.push(`<path d="M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}" fill="none" stroke="${col.edge}" marker-end="url(#arrow)"${e.both ? ' marker-start="url(#arrow)"' : ''}/>`);
    if (e.label) {
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, lw = e.label.length * 6 + 8;
      parts.push(`<rect x="${mx - lw / 2}" y="${my - 8}" width="${lw}" height="16" fill="${col.bg}"/><text x="${mx}" y="${my + 4}" text-anchor="middle" fill="${col.muted}" font-size="11">${xml(e.label)}</text>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui,-apple-system,Segoe UI,sans-serif">
<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${col.edge}"/></marker></defs>
<rect width="100%" height="100%" fill="${col.bg}"/>
${parts.join('\n')}
</svg>`;
}

export function download(filename: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
