import { execFile } from 'node:child_process';

export function git(args: string[], cwd?: string, token?: string): Promise<string> {
  // Auth header via env, not -c, so the token stays out of `ps` and error messages.
  const auth = token
    ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraheader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` }
    : {};
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...auth } },
      (err, stdout, stderr) => (err ? reject(new Error(`git ${args[0]} failed: ${stderr || err.message}`)) : resolve(stdout)));
  });
}
