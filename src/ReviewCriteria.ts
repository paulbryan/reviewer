import fs from 'node:fs';

export const CRITERIA = [
  { id: 'tests', label: 'Has adequate test coverage' },
  { id: 'security', label: 'No obvious security issues' },
  { id: 'style', label: 'Follows project code style' },
  { id: 'docs', label: 'Docs/comments updated if needed' },
  { id: 'scope', label: 'Scope is focused on one concern' },
] as const;

export type Verdict = 'pending' | 'yes' | 'no';
export type CriteriaState = Record<string, { verdict: Verdict; reason: string }>;

export const initialCriteria = (): CriteriaState =>
  Object.fromEntries(CRITERIA.map((c) => [c.id, { verdict: 'pending' as Verdict, reason: '' }]));

export class CriteriaStore {
  constructor(readonly file: string) {}
  read(): CriteriaState {
    try { return { ...initialCriteria(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; }
    catch { return initialCriteria(); }
  }
  set(id: string, verdict: Verdict, reason: string): CriteriaState {
    if (!CRITERIA.some((c) => c.id === id)) throw new Error(`Unknown criterion "${id}". Valid: ${CRITERIA.map((c) => c.id).join(', ')}`);
    const s = this.read();
    s[id] = { verdict, reason };
    fs.writeFileSync(this.file, JSON.stringify(s, null, 2));
    return s;
  }
}
