import type { Plan } from './Plandoc.js';

/** Seed architecture diagram for the self-modifying workspace. */
export const selfPlan: Plan = {
  nodes: [
    { id: 'frontend', title: 'React Frontend', description: 'Browser UI served by Vite with hot reload', files: ['ui/main.tsx'], state: 'existing' },
    { id: 'graph', title: 'Graph Renderer', description: 'Renders plandoc nodes, links and file chips', parent: 'frontend', files: ['ui/Graph.tsx'], state: 'existing' },
    { id: 'elk', title: 'ELK Layout Engine', description: 'Computes hierarchical graph positions', parent: 'graph', files: ['ui/layout.ts'], state: 'existing' },
    { id: 'sidebar', title: 'Sidebar', description: 'Selects workspaces and pull requests', parent: 'frontend', files: ['ui/Sidebar.tsx'], state: 'existing' },
    { id: 'chat', title: 'Chat UI', description: 'Streams messages and tool activity', parent: 'frontend', files: ['ui/Chat.tsx'], state: 'existing' },
    { id: 'backend', title: 'Node.js Backend', description: 'Workspace and agent orchestration', files: ['src/index.ts'], state: 'existing' },
    { id: 'gateway', title: 'WebSocket Gateway', description: 'Routes UI commands and events', parent: 'backend', files: ['src/server.ts'], state: 'existing' },
    { id: 'workspaces', title: 'Workspaces', description: 'Review session, agent and local state', parent: 'backend', files: ['src/Workspace.ts'], state: 'existing' },
    { id: 'wsfiles', title: 'Workspace Files', description: 'Plandoc, metadata and repository checkout', parent: 'workspaces', files: ['src/Plandoc.ts', 'src/DiffService.ts', 'src/GitRefWatcher.ts'], state: 'existing' },
    { id: 'session', title: 'Agent Session', description: 'Holds chat history and issues tool calls', parent: 'workspaces', files: ['src/Agent.ts', 'src/reviewPrompt.ts'], state: 'existing' },
    { id: 'github', title: 'GitHub APIs', description: 'Lists and loads pull requests', files: ['src/github.ts'], state: 'existing' },
    { id: 'sdk', title: 'Claude Agent SDK', description: 'Runs the agent loop and tools', state: 'existing' },
    { id: 'llm', title: 'LLM Backend', description: 'Model inference', state: 'existing' },
  ],
  edges: [
    { from: 'frontend', to: 'gateway', label: 'WebSocket' },
    { from: 'gateway', to: 'workspaces', label: 'controls' },
    { from: 'workspaces', to: 'github', label: 'clones' },
    { from: 'session', to: 'sdk', label: 'uses' },
    { from: 'sdk', to: 'llm', label: 'inference' },
  ],
};
