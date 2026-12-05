export type FileStatus = 'M' | 'A' | 'D' | 'U';
export interface ChangedFile { path: string; status: FileStatus }
export interface PlanNode { id: string; title: string; description?: string; parent?: string | null; files?: string[]; state?: 'existing' | 'proposed' | 'changed'; badge?: string }
export interface PlanEdge { from: string; to: string; label?: string; both?: boolean }
export interface Plan { nodes: PlanNode[]; edges: PlanEdge[] }
export interface Placed { id: string; x: number; y: number; w: number; h: number; parent?: string; group: boolean }
export type ChatEvent =
  | { kind: 'user'; text: string } | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; summary: string }
  | { kind: 'tool_result'; id: string; ok: boolean; text: string }
  | { kind: 'error'; text: string } | { kind: 'done' }
  | { kind: 'ask'; id: string; questions: AskQuestion[] }
  | { kind: 'answer'; id: string; answers: Record<string, string> };
export interface AskQuestion { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }
export interface Meta { id: string; name: string; kind: 'pr' | 'self' | 'custom'; repo?: string; number?: number; createdAt?: number; busy?: boolean; state: 'preparing' | 'ready' | 'error'; error?: string; url?: string; prBranch?: string; baseRef?: string; merged?: boolean;
  subRepos?: Record<string, { base: string; prBranch?: string; url?: string }> }
export type CriteriaState = Record<string, { verdict: 'pending' | 'yes' | 'no'; reason: string }>;
export interface Snapshot { meta: Meta; plan: Plan; placed: Placed[]; criteria: CriteriaState; files: ChangedFile[]; chat: ChatEvent[]; busy: boolean }
export interface PR { number: number; title: string; author: string; draft: boolean; repo: string }
