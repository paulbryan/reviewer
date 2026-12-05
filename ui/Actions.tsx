import { createContext, Fragment, useContext, useState, type ReactNode } from 'react';
import { Renderer, createLibrary, defineComponent } from '@openuidev/react-lang';
import { actionsProps, buttonProps } from '../src/actionsLib';

/** What the host app lets agent-declared buttons do. */
export type ActionHost = { pr: (repo: string, n: number) => ReactNode; send: (text: string) => void };
const Host = createContext<ActionHost | null>(null);

const Button = defineComponent({
  name: 'Button', description: 'One action button', props: buttonProps,
  component: ({ props: b }) => {
    const host = useContext(Host)!;
    if (b.kind === 'pr') return b.repo && b.number ? <>{host.pr(b.repo, b.number)}</> : null;
    return b.message ? <button type="button" onClick={() => host.send(b.message!)}>{b.label}</button> : null;
  },
});
const Actions = defineComponent({
  name: 'Actions', description: 'A row of action buttons shown under your message', props: actionsProps,
  component: ({ props, renderNode }) => <div className="prbtnrow">{props.buttons.map((b, i) => <Fragment key={i}>{renderNode(b)}</Fragment>)}</div>,
});
const library = createLibrary({ components: [Actions, Button], root: 'Actions' });

/** Renders the agent's openui-lang block; if it yields nothing (malformed output), renders `fallback` instead so the message never loses its buttons. */
export default function AgentActions({ code, host, fallback }: { code: string; host: ActionHost; fallback: ReactNode }) {
  const [empty, setEmpty] = useState(false);
  return empty ? <>{fallback}</> : <Host.Provider value={host}><Renderer response={code} library={library} onParseResult={(r) => setEmpty(!r?.root)} /></Host.Provider>;
}
