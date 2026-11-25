import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASE_DIR = process.env.REVIEW_HOME ?? path.join(os.homedir(), '.review-assistant');
export const CONFIG_FILE = path.join(BASE_DIR, 'config.json');
export const REPOS_DIR = path.join(BASE_DIR, 'repos');
export const WORKSPACES_DIR = path.join(BASE_DIR, 'workspaces');

export const workspaceDir = (id: string) => path.join(WORKSPACES_DIR, id);
export const barePath = (repo: string) => path.join(REPOS_DIR, repo.replace('/', '__') + '.git');
export const wsPaths = (id: string) => {
  const dir = workspaceDir(id);
  return {
    dir,
    meta: path.join(dir, 'meta.json'),
    plan: path.join(dir, 'plan.plandoc'),
    criteria: path.join(dir, 'criteria.json'),
    chat: path.join(dir, 'chat.json'),
    checkout: path.join(dir, 'checkout'),
  };
};
