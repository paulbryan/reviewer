# Review Assistant

A local web app for reviewing pull requests (and exploring codebases) with a Claude agent. The agent reads the code and builds a **live architecture diagram** of the change: boxes are concepts, not files, and each box links to the files that implement it. You review the diagram, ask questions in chat, and refine it as you go.

![Architecture diagram of the Review Assistant app, built by the app itself](docs/screenshots/architecture-diagram.png)

*The app's own architecture, drawn by its agent. Green bars mark boxes the agent changed, orange outlines mark proposals, and the file chips show real git status.*

## What it does

- **PR reviews.** Add a GitHub repo, pick an open PR and start a review. The app clones the repo, and the agent builds the diagram, fills in a review checklist and writes a summary.
- **Live diagram.** The diagram updates as the agent works. Ask about a box, or ask for sub-items, and the agent adds children under it.
- **Diffs next to the diagram.** File colours come from real git status, and you can open the diff for any file.
- **Workspaces.** Besides PR reviews you can create a workspace on a blank folder, an existing local folder, or a cloned repo. The agent can design in the diagram first, then implement in the code.
- **Open and merge PRs.** From a workspace you can create a pull request, and merge a reviewed PR from the chat or from a PR link.

![Detail of the diagram: nested boxes, file chips and labelled edges](docs/screenshots/diagram-detail.png)

## Quick start

Requirements: Node.js, `git`, and a way to authenticate to the Claude Agent SDK (the SDK uses your existing Claude / Anthropic credentials).

```bash
npm install
npm start
```

Then open <http://127.0.0.1:3000>.

### GitHub access

The app needs a GitHub token to list PRs, clone private repos, and open or merge PRs. It looks for one in this order:

1. `GITHUB_TOKEN` or `GH_TOKEN` in the environment
2. the output of `gh auth token`
3. a token typed into the clone form, used for that one repo and kept in memory only

### Creating a workspace

Open the menu (the ☰ at the top left) and go to the **Workspaces** tab.

![The New workspace and Clone forms](docs/screenshots/workspace-forms.png)

- **New workspace** with a name and no folder creates an empty git-initialised scratch folder.
- **New workspace** with a *code folder* (absolute path, or starting with `~`) points the agent at an existing checkout. The agent works in that folder directly.
- **Clone** takes `owner/repo` or a pasted GitHub URL, with an optional branch.

PR reviews start automatically. Other workspaces start empty: send the agent a message such as "Read this codebase and build an architecture diagram of it" to get a diagram.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port for the UI server. Vite's HMR websocket uses `PORT + 100`. |
| `HOST` | `127.0.0.1` | Address the UI server binds to. The Docker image sets `0.0.0.0`. |
| `ALLOWED_ORIGIN_HOSTS` | (unset) | Comma-separated hostnames, besides localhost, allowed to open the websocket (for example `reviewer.example.com` behind a reverse proxy). |
| `REVIEW_HOME` | `~/.review-assistant` | Where config, repo clones and workspace data are stored. |
| `NODE_ENV` | (unset) | Anything other than `production` runs Vite in dev mode with hot reload. |
| `GITHUB_TOKEN` / `GH_TOKEN` | (unset) | GitHub token. See above. |

Each workspace is saved under `$REVIEW_HOME/workspaces/<id>/`: `meta.json`, `plan.plandoc` (the diagram), `criteria.json` (the checklist) and `chat.json` (the last 500 messages).

## Docker

```bash
docker build -t reviewer .
docker run -d --name reviewer -p 127.0.0.1:3000:3000 -v reviewer-data:/data \
  -e GITHUB_TOKEN=... -e CLAUDE_CODE_OAUTH_TOKEN=... reviewer
```

The image runs as the non-root `node` user and keeps its data in the `/data` volume (`REVIEW_HOME`). It has no authentication, so publish it only behind something that provides it, and set `ALLOWED_ORIGIN_HOSTS` to the hostname you reach it on.

## Scripts

| Command | What it does |
|---|---|
| `npm start` | Run the server (`tsx src/index.ts`), serving the UI through Vite |
| `npm run dev:ui` | Run Vite on its own |
| `npm run build:ui` | Build the UI into `dist/` |
| `npm run typecheck` | Type-check with `tsc --noEmit` |

## Security notes

- The server has **no authentication** and uses your GitHub token to open and merge PRs. It binds to `127.0.0.1` only, so keep it that way.
- To reach it from another machine, use a private tunnel such as `ssh -L 3000:127.0.0.1:3000 <host>` or `coder port-forward <workspace> --tcp 3000:3000`. Do not expose the port publicly.
- A token pasted into the clone form is never written to disk. Tokens are passed to `git` through environment variables, so they stay out of `ps` output and error messages.

## Project layout

```
src/
  index.ts          entry point, startup and shutdown
  server.ts         HTTP + WebSocket server, serves the UI via Vite
  Workspace.ts      workspaces: PR reviews, custom folders, cloned repos
  Agent.ts          Claude agent session and the diagram/checklist tools
  reviewPrompt.ts   system prompts for the agent
  Plandoc.ts        the diagram document format
  github.ts, git.ts GitHub API and git helpers
  DiffService.ts    per-file diffs
ui/
  App.tsx           the app shell, chat and workspace panel
  Graph.tsx         diagram renderer (React Flow + ELK layout)
  Diff.tsx, Md.tsx  diff view and markdown rendering
```
