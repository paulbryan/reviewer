export type FileStatus = 'M' | 'A' | 'D' | 'U';
export interface ChangedFile { path: string; status: FileStatus }
export interface PlanNode { id: string; title: string; description?: string; parent?: string | null; files?: string[]; state?: 'existing' | 'proposed' | 'changed' }
export interface PlanEdge { from: string; to: string; label?: string }
export interface Plan { nodes: PlanNode[]; edges: PlanEdge[] }
export type ChatEvent =
  | { kind: 'user'; text: string } | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; summary: string }
  | { kind: 'tool_result'; id: string; ok: boolean; text: string }
  | { kind: 'error'; text: string } | { kind: 'done' };
export interface Meta { id: string; name: string; kind: 'pr' | 'self'; state: 'preparing' | 'ready' | 'error'; error?: string; url?: string }
export type CriteriaState = Record<string, { verdict: 'pending' | 'yes' | 'no'; reason: string }>;
export interface Snapshot { meta: Meta; plan: Plan; criteria: CriteriaState; files: ChangedFile[]; chat: ChatEvent[]; busy: boolean }
export interface PR { number: number; title: string; author: string; draft: boolean; repo: string }
