import { execFile } from 'node:child_process';

export function git(args: string[], cwd?: string, token?: string): Promise<string> {
  const pre = token
    ? ['-c', `http.extraheader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`]
    : [];
  return new Promise((resolve, reject) => {
    execFile('git', [...pre, ...args], { cwd, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout, stderr) => (err ? reject(new Error(`git ${args[0]} failed: ${stderr || err.message}`)) : resolve(stdout)));
  });
}
