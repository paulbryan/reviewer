import readline from 'node:readline';
import chalk from 'chalk';
import { WorkspaceRegistry } from './Workspace.js';
import { startUiServer } from './server.js';

const log = (s: string) => console.log(s);
const registry = new WorkspaceRegistry();
let ui: { close(): Promise<void> } | undefined;

const shutdown = async (code: number) => { await ui?.close(); await registry.closeAll(); process.exit(code); };
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
if (process.stdin.isTTY) readline.createInterface({ input: process.stdin }).on('close', () => shutdown(0));

try {
  await registry.ensureBaseDir();
  ui = await startUiServer(registry, Number(process.env.PORT ?? 3000));
  log(chalk.dim(`UI server running at http://localhost:${process.env.PORT ?? 3000}`));
} catch (error) {
  console.error('Error:', error);
  await shutdown(1);
}
