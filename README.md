<p align="center">
  <img src="docs/images/icon.png" width="96" alt="Wranglr icon">
</p>

<h1 align="center">Wranglr</h1>

<p align="center">
  <b>Keep a whole herd of Claude Code sessions in one window.</b><br>
  Terminals grouped by project, sessions that survive a restart, a dashboard that tells you who needs you,<br>
  read-only research pipelines and scheduled tasks.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-supported-000000?logo=apple&logoColor=white" alt="macOS">
  <img src="https://img.shields.io/badge/Windows-supported-0078D4" alt="Windows">
  <img src="https://img.shields.io/badge/Electron-41-47848F?logo=electron&logoColor=white" alt="Electron 41">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
</p>

---

![The Wranglr dashboard with three projects, their sessions, tickets and pull requests](docs/images/dashboard.png)

<p align="center">
  <img src="docs/images/demo.gif" alt="Wranglr in use: the dashboard, a diff in the git panel, a new session from a ticket, and a Plans run" width="860">
  <br>
  <sub>The dashboard, the git panel, a session started from a ticket and a <i>Plans</i> run. Recorded on Windows with made-up projects.</sub>
</p>

## Why "Wranglr"?

To *wrangle* is to round up and keep in order something that would rather run off on its own; a
*wrangler* is the person who herds the horses. Running five Claude Code sessions at once, one per
ticket, each in its own branch or worktree, feels exactly like that. Wranglr is the wrangler: it
keeps every session in its pen, notices which one is calling, and brings them all back after a
restart. (The missing *e* is just the name.)

## What it does

### Sessions that never get lost

- **A session is a real terminal.** A login shell in a project folder, with the real Claude Code
  TUI inside it. When Claude exits, the shell stays.
- **Back after a restart.** Quit, reboot or close the lid: every terminal comes back in its folder,
  and every Claude that was running resumes its conversation (`claude --resume`).
- **Projects and worktrees.** Sessions are grouped by repository. A new session can get its own git
  worktree, so the main checkout stays free. When Claude wanders into a worktree, the session shows
  it, and drops the mark again when Claude leaves.
- **Split view.** Two sessions side by side, or a second terminal in the same folder.

### Knows what every Claude is doing

- **Working, needs you, done.** Claude Code hooks tell Wranglr when a turn starts, when Claude asks
  for permission and when it finishes; interrupts are noticed too. The sidebar, the Dock badge and
  the dashboard always show the true state.
- **Notified only when it matters.** A notification when a session finishes or waits for you while
  you look elsewhere; nothing while you are watching.
- **Search everything ever said (⌘P).** Every Claude conversation on this computer, searched by
  its words, commands and output, with one click to resume it.

### Plans: read-only research pipelines

A *pipeline* is a few steps Claude runs in one headless conversation, strictly read-only. Give it a
ticket, a pull request or a failing build; watch the steps fill a line with every action as it
happens; read the result as a rendered overview with clickable `file:line` references. Three
pipelines ship with the app (*Research a ticket*, *Review a PR*, *Investigate a failing build*),
each saying what it needs; and you can write your own, or describe one in a sentence and let
Claude draft the steps. A run may read files, git, GitHub through `gh` (pull requests, issues,
Actions runs; never `gh api`), Jira and Confluence, and any read-only MCP tools you allow.
*Open in Claude Code* continues the research in a normal session.

### Scheduled tasks

Free-text instructions, optionally followed by skills or messages sent one after another. A task
runs at a set time, on the first VPN connection of the day, or by hand, and a run missed while the
app was closed starts when it opens.

### Skills one shortcut away

`⌘K` lists every skill and command you have (personal ones and those of every enabled plugin),
favourites first. Enter runs one in the Claude on screen; Tab only types it.

## Connectors (all optional)

Wranglr works fully on its own. Until a connector is set up, its menu and dashboard cards stay
hidden and the dashboard offers to connect it. Switch on what you use in **Settings**:

| Connector | What you get |
|-----------|--------------|
| **GitHub** (the `gh` CLI, after `gh auth login`) | *PRs*: your open pull requests and those waiting for your review, with approvals, checks, requested changes and conflicts, plus notifications when they change. No token is stored in Wranglr. |
| **Jira** (site + API token) | *Tickets*: every ticket assigned to you that is not closed, in progress first. Start a session for a ticket in one click; the session header shows its status. |
| **Bitbucket Data Center** (URL + HTTP token) | Bitbucket pull requests in the same *PRs* list, with build status and open tasks. |
| **Extra read-only MCP tools** | Tools a pipeline run may use on top of files, git, the GitHub CLI and Jira/Confluence: another code host, a CI server, a quality gate, named as you installed them. |
| **Menu skills** | The skills the *Tickets* and *PRs* menus offer. |

Tokens are kept by the system (the login keychain on macOS, encrypted for your user on Windows)
and are sent only to the server they belong to. `JIRA_API_TOKEN` and `BITBUCKET_API_TOKEN` from
your shell or environment work too.

## Getting started

You need the Claude Code CLI (`claude`) on your `PATH` and Node.js 20
or newer.

```sh
git clone https://github.com/mprtenjaca/wranglr.git
cd wranglr
npm install
npm start
```

Click **Add project**, pick a repository folder, and start a session.

To install it as an app:

```sh
npm run install-app   # macOS: builds, ad-hoc signs and copies Wranglr.app to ~/Applications
npm run install-app:win   # Windows: builds, copies to %LOCALAPPDATA%\Programs\Wranglr and starts it
```

On macOS you can install over a running Wranglr: the status bar then offers **Restart**, and every
session comes back. On Windows, quit Wranglr before installing.

## Shortcuts

On Windows, read `⌘` as `Ctrl+Shift`.

| Keys | Action |
|------|--------|
| `⌘K` | Skills |
| `⌘N` | New session |
| `⌘T` | New terminal |
| `⌘J` | Dashboard |
| `⌘P` | Search every conversation |
| `⌘B` | Git panel |
| `⌘1` … `⌘9` | Jump to a session |
| `⌘,` | Settings |

## How it works

- Each terminal is a login shell in a PTY (`node-pty`), drawn with xterm.js.
- A Claude started in a Wranglr terminal gets its hooks through `claude --settings <file>`; nothing in
  `~/.claude` is changed. On macOS a small `ZDOTDIR` wrapper runs your own zsh files first and adds
  the same flag to a `claude` you type by hand.
- The hooks post to a local endpoint (random port and token, `127.0.0.1` only) with the terminal's
  id. That, Claude's terminal title and the conversation transcript drive every state you see.
- All state lives in one `state.json` in the app's data folder (`~/Library/Application
  Support/Wranglr` on macOS, `%APPDATA%\Wranglr` on Windows). Nothing leaves your computer except
  calls to the connectors you set up.

## Platforms

Wranglr is developed on macOS and runs on Windows (PowerShell terminals, the same hooks, Ctrl+Shift shortcuts instead of ⌘, a taskbar badge instead of the Dock's). Claude Code on Windows needs Git for Windows. See [docs/windows.md](docs/windows.md).

## Development

```sh
npm start            # build and run from the checkout
npm run typecheck
npm run e2e          # drives the real app in a hidden window against a throwaway fixture
npm run e2e:win      # Windows: the smoke test for what differs there
npm run icon         # macOS: re-render build/icon.icns
```

Development switches (environment variables):

| Variable | Effect |
|----------|--------|
| `RP_USER_DATA` | Use another state folder |
| `RP_GENERAL_FOLDER` | Folder for scheduled tasks without a project |
| `RP_NO_RESUME` | Do not restart terminals at launch |
| `RP_DEBUG` | Log hooks, notifications and raw terminal output |
| `RP_HIDDEN` | Never show the window |
| `RP_SCREENSHOT=<file.png>` | Save the window as an image and quit |
| `RP_WIDTH` | Window width, for layout checks |
| `RP_NO_WORK` | No Jira or Bitbucket calls |
| `RP_WORK_FIXTURE=<file.json>` | Read tickets and pull requests from a file |
| `RP_EXTRA_SKILLS=<folder>` | An extra personal skills folder |
| `E2E_VPN_HOST` | A host that resolves only on your VPN; enables the e2e's VPN trigger check |

Design decisions are recorded in [docs/records](docs/records).
