// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import AgentActions from '../ui/Actions';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const mount = async (code: string) => {
  const sent: string[] = [], el = document.createElement('div');
  const host = { pr: (r: string, n: number) => <button data-pr>{`pr ${r}#${n}`}</button>, send: (t: string) => sent.push(t) };
  await act(async () => { createRoot(el).render(<AgentActions code={code} host={host} fallback={<i data-fallback>fallback</i>} />); });
  return { el, sent };
};

describe('AgentActions', () => {
  it('renders pr and send buttons, and send buttons call the host', async () => {
    const { el, sent } = await mount('root = Actions([Button("", "pr", "acme/app", 12), Button("Run the tests", "send", null, null, "run the tests")])');
    expect(el.querySelector('[data-pr]')?.textContent).toBe('pr acme/app#12');
    const send = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Run the tests')!;
    await act(async () => send.click());
    expect(sent).toEqual(['run the tests']);
  });
  it.each(['garbage', 'root = Nope(1)', 'root = ', 'root = Actions('])('falls back (no blank panel) on malformed %j', async (bad) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { el } = await mount(bad);
    expect(el.querySelector('[data-fallback]')).not.toBeNull();
  });
});
