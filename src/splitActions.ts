/** Import-free on purpose: the UI's first-load bundle uses this, and must not pull in the OpenUI runtime. */
const FENCE = /```openui(?:-lang)?\s*\n([\s\S]*?)(?:```|$)/;
/** Splits an agent message into prose and the optional trailing openui-lang block (an unterminated block is still returned, for streaming). */
export function splitActions(text: string): { prose: string; code: string | null } {
  const m = FENCE.exec(text);
  return m ? { prose: text.replace(FENCE, '').trimEnd(), code: m[1].trim() || null } : { prose: text, code: null };
}
