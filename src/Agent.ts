import { query, tool, createSdkMcpServer, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { EventEmitter } from 'node:events';
import type { PlanStore } from './Plandoc.js';
import type { CriteriaStore, CriteriaState } from './ReviewCriteria.js';

export type ChatEvent =
  | { kind: 'user'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; summary: string }
  | { kind: 'tool_result'; id: string; ok: boolean; text: string }
  | { kind: 'error'; text: string }
  | { kind: 'ask'; id: string; questions: AskQuestion[] }
  | { kind: 'answer'; id: string; answers: Record<string, string> }
  | { kind: 'done' };
export interface AskQuestion { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }

export interface AgentOptions {
  cwd: string;
  systemPrompt: string;
  plan: PlanStore;
  criteria: CriteriaStore;
  readOnly: boolean;
  sessionId?: string;
  model?: string;
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], isError });

const SAFE_GIT = /^git\s+(log|show|diff|blame|status|ls-files|grep|rev-parse|merge-base|cat-file|shortlog|branch\s+--list)\b/;
const SHELL_META = /[;&|`$<>\n\\]/;

/** Wraps one Claude Agent SDK conversation (one `query()` per user turn, resumed by session id). */
export class Agent extends EventEmitter {
  sessionId?: string;
  busy = false;
  private abort?: AbortController;
  private server;

  constructor(private o: AgentOptions) {
    super();
    this.sessionId = o.sessionId;
    this.server = createSdkMcpServer({
      name: 'review',
      version: '1.0.0',
      tools: [
        tool('view_plandoc', 'Return the current architecture diagram (plandoc) as JSON.', {}, async () =>
          text(JSON.stringify(o.plan.read(), null, 2))),
        tool('edit_plandoc',
          'Apply a batch of small edit operations to the diagram. Ops run in order; failed ops are reported and skipped.',
          {
            ops: z.array(z.object({
              op: z.enum(['add_node', 'update_node', 'remove_node', 'add_edge', 'remove_edge']),
              id: z.string().optional().describe('node id (add/update/remove_node)'),
              title: z.string().optional(),
              description: z.string().optional().describe('one line'),
              parent: z.string().nullable().optional().describe('parent node id for nesting, null for top level'),
              files: z.array(z.string()).optional().describe('repo-relative file paths'),
              state: z.enum(['existing', 'proposed', 'changed']).optional(),
              badge: z.string().max(12).optional().describe('tiny corner tag on the box, e.g. txt, api, db, ui'),
              from: z.string().optional(), to: z.string().optional(), label: z.string().optional(),
              both: z.boolean().optional().describe('add_edge: arrowheads on both ends (two-way link)'),
            })).min(1),
          },
          async ({ ops }) => {
            const { plan, errors } = await o.plan.apply(ops);
            return text(errors.length ? `Applied with problems:\n${errors.join('\n')}` : `OK (${plan.nodes.length} nodes, ${plan.edges.length} edges)`, errors.length > 0);
          }),
        // The review checklist only applies to (read-only) PR reviews.
        ...(o.readOnly ? [tool('set_review_criteria_verdict', 'Set a review checklist item to yes or no, with a one-sentence reason.',
          { criterion: z.string().describe('tests | security | style | docs | scope'), verdict: z.enum(['yes', 'no']), reason: z.string() },
          async (a) => {
            try {
              const s = o.criteria.set(a.criterion, a.verdict, a.reason);
              this.emit('criteria', s as CriteriaState);
              return text('Recorded.');
            } catch (e: any) { return text(e.message, true); }
          })] : []),
      ],
    });
  }

  /** AskUserQuestion calls waiting for a click in the UI, by tool-use id. */
  private pending = new Map<string, (answers?: Record<string, string>) => void>();

  answer(id: string, answers: Record<string, string>) { this.pending.get(id)?.(answers); }

  private canUse: CanUseTool = async (name, input, { signal, toolUseID }) => {
    if (name === 'AskUserQuestion') {
      const questions = (input.questions ?? []) as AskQuestion[];
      this.emit('event', { kind: 'ask', id: toolUseID, questions } satisfies ChatEvent);
      const answers = await new Promise<Record<string, string> | undefined>((resolve) => {
        this.pending.set(toolUseID, resolve);
        signal.addEventListener('abort', () => resolve(undefined), { once: true });
      });
      this.pending.delete(toolUseID);
      if (!answers) return { behavior: 'deny', message: 'The user dismissed the question.' };
      this.emit('event', { kind: 'answer', id: toolUseID, answers } satisfies ChatEvent);
      return { behavior: 'allow', updatedInput: { ...input, answers } };
    }
    if (name === 'Bash' && this.o.readOnly) {
      const cmd = String(input.command ?? '').trim();
      if (SAFE_GIT.test(cmd) && !SHELL_META.test(cmd)) return { behavior: 'allow', updatedInput: input };
      return { behavior: 'deny', message: 'Only simple read-only git commands (log, show, diff, blame, status, ls-files, grep) are allowed.' };
    }
    return { behavior: 'allow', updatedInput: input };
  };

  stop() { this.abort?.abort(); for (const r of this.pending.values()) r(undefined); }

  async send(prompt: string) {
    if (this.busy) throw new Error('Agent is busy');
    this.busy = true;
    this.abort = new AbortController();
    this.emit('status', 'working');
    try {
      const q = query({
        prompt,
        options: {
          cwd: this.o.cwd,
          model: this.o.model,
          systemPrompt: { type: 'preset', preset: 'claude_code', append: this.o.systemPrompt },
          mcpServers: { review: this.server },
          tools: this.o.readOnly ? ['Read', 'Grep', 'Glob', 'Bash', 'AskUserQuestion'] : undefined,
          allowedTools: ['mcp__review__view_plandoc', 'mcp__review__edit_plandoc', ...(this.o.readOnly ? ['mcp__review__set_review_criteria_verdict'] : []), 'Read', 'Grep', 'Glob'],
          permissionMode: this.o.readOnly ? 'default' : 'acceptEdits',
          canUseTool: this.canUse,
          settingSources: [],
          resume: this.sessionId,
          abortController: this.abort,
        },
      });
      for await (const m of q as AsyncIterable<any>) this.handle(m);
    } catch (e: any) {
      if (!this.abort.signal.aborted) this.emit('event', { kind: 'error', text: e?.message ?? String(e) } satisfies ChatEvent);
    } finally {
      this.busy = false;
      this.emit('event', { kind: 'done' } satisfies ChatEvent);
      this.emit('status', 'idle');
    }
  }

  private handle(m: any) {
    if (m.session_id && m.session_id !== this.sessionId) { this.sessionId = m.session_id; this.emit('session', m.session_id); }
    const out = (e: ChatEvent) => this.emit('event', e);
    if (m.type === 'assistant') {
      for (const b of m.message?.content ?? []) {
        if (b.type === 'text' && b.text?.trim()) out({ kind: 'text', text: b.text });
        else if (b.type === 'tool_use') out({ kind: 'tool', id: b.id, name: String(b.name).replace(/^mcp__review__/, ''), summary: summarize(b.name, b.input) });
      }
    } else if (m.type === 'user' && Array.isArray(m.message?.content)) {
      for (const b of m.message.content) {
        if (b.type === 'tool_result') {
          const t = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c: any) => c.text ?? '').join('');
          out({ kind: 'tool_result', id: b.tool_use_id, ok: !b.is_error, text: t.slice(0, 1500) });
        }
      }
    } else if (m.type === 'result' && m.is_error) {
      out({ kind: 'error', text: (m.errors ?? [m.result]).filter(Boolean).join('\n') || 'Agent error' });
    }
  }
}

function summarize(name: string, input: any): string {
  if (name.endsWith('edit_plandoc')) return `${input?.ops?.length ?? 0} op(s): ${(input?.ops ?? []).map((o: any) => `${o.op}${o.id ? ' ' + o.id : ''}`).slice(0, 4).join(', ')}`;
  if (name.endsWith('set_review_criteria_verdict')) return `${input?.criterion} → ${input?.verdict}`;
  if (input?.command) return String(input.command).slice(0, 120);
  if (input?.file_path) return String(input.file_path);
  if (input?.pattern) return String(input.pattern);
  return '';
}
