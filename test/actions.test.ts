import { describe, expect, it } from 'vitest';
import { createStreamingParser } from '@openuidev/lang-core';
import { actionsLibrary, actionsPrompt } from '../src/actionsLib';
import { splitActions } from '../src/splitActions';

const GOOD = 'root = Actions([Button("", "pr", "acme/app", 12), Button("Run the tests", "send", null, null, "run the tests")])';
const parse = (code: string, complete = true) => createStreamingParser(actionsLibrary.toJSONSchema(), 'Actions').set(code, complete);

describe('splitActions', () => {
  it('passes plain text through', () => expect(splitActions('hi **there**')).toEqual({ prose: 'hi **there**', code: null }));
  it('extracts a trailing block', () => expect(splitActions(`See below\n\n\`\`\`openui-lang\n${GOOD}\n\`\`\``)).toEqual({ prose: 'See below', code: GOOD }));
  it('accepts a ```openui fence and an unterminated block', () => expect(splitActions('x\n```openui\nroot = A').code).toBe('root = A'));
  it('treats an empty block as no block', () => expect(splitActions('x\n```openui-lang\n```').code).toBeNull());
});

describe('actions library', () => {
  it('prompt teaches both components', () => { expect(actionsPrompt).toContain('Actions(buttons: Button[])'); expect(actionsPrompt).toContain('Button(label: string'); });
  it('prompt constrains send buttons', () => expect(actionsPrompt).toContain('complete, self-contained'));
  it('parses a valid program', () => expect(parse(GOOD).root).not.toBeNull());
  it('never throws on any streamed prefix of a valid program', () => { for (let i = 0; i <= GOOD.length; i++) expect(() => parse(GOOD.slice(0, i), i === GOOD.length)).not.toThrow(); });
  it.each(['', 'garbage', 'root = ', 'root = Nope(1)', 'root = Actions(', 'root = Actions([Button(1,2,3)])', '```', 'root = Actions([Button("a","zzz")])'])(
    'survives malformed output %j without throwing', (bad) => { expect(() => parse(bad)).not.toThrow(); });
  it('drops a button with an invalid kind instead of rendering it', () => {
    const r = parse('root = Actions([Button("a", "zzz")])');
    expect(r.meta.errors.length > 0 || r.root === null).toBe(true);
  });
});
