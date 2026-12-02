import { Fragment, type ReactNode } from 'react';

const inline = (s: string): ReactNode[] =>
  s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) =>
    p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong>
    : p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : <Fragment key={i}>{p}</Fragment>);

/** Tiny markdown: paragraphs, "-"/"*" bullets, **bold**, `code`. No HTML is ever injected. */
export function Md({ text }: { text: string }) {
  const out: ReactNode[] = []; let items: string[] = [];
  const flush = () => { if (items.length) { out.push(<ul key={out.length}>{items.map((x, i) => <li key={i}>{inline(x)}</li>)}</ul>); items = []; } };
  for (const line of text.split('\n')) {
    const b = /^\s*[-*]\s+(.*)/.exec(line);
    if (b) items.push(b[1]); else { flush(); if (line.trim()) out.push(<p key={out.length}>{inline(line)}</p>); }
  }
  flush();
  return <>{out}</>;
}
