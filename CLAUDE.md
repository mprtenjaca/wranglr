# Wranglr

## About

A personal macOS desktop app for working with Claude Code: terminals grouped by project, sessions
that come back after a restart, a skills palette, scheduled tasks, a git panel with diffs and history,
a Dashboard with Jira tickets and Bitbucket pull requests, Plans (read-only Claude pipelines with a
visual run and a Markdown overview), a search through every Claude conversation on the Mac, and a
split view. A personal tool, not tied to any company: Jira, Bitbucket and extra MCP tools are
optional connectors configured in Settings, and nothing company-specific lives in the repository
(defaults empty, examples neutral). User-facing text, code and docs are English only. Machine- and
employer-specific notes go in the gitignored `CLAUDE.local.md`.

## Tech Stack

Electron 41 (main process in TypeScript, bundled with esbuild), React 19 + Vite for the window,
xterm.js 6 (WebGL renderer) for terminals, `@lydell/node-pty` (prebuilt, N-API) for the PTYs,
marked + DOMPurify for the overviews, electron-builder for the `.app`, playwright-core for the
end-to-end test. No Rust, no herdr, no Synapse at runtime.

## Current Status

| Item | Status | Notes |
|------|--------|-------|
| Installed build in `~/Applications/Wranglr.app` | In Progress | Last install 2026-12-02 13:15, e2e 40/40 on exactly that code. The user restarts it from the status bar ("New version installed · Restart"). |
| Worktree chip clears after a turn outside it; ticket can be emptied | Done, confirmed by the user | 2026-12-02: chip gone after leaving the worktree. |
| Interrupt / Esc on a question or permission leaves "working" / "needs you" | Done, confirmed by the user (question case) | 2026-12-02. The stale-"working" rule (5 s against a `✳` title) is not yet seen in real use. |
| Scheduled task did not start after manual runs | Done, not yet seen by the user | Fixed 16:38: a manual run no longer cancels the timed run of the day. |
| Pipeline drafted from a description ("Describe it") | Done, not yet tried by the user | Tried once with the real Claude: 4 good steps in 32 s from a Croatian sentence. |
| Real runs not yet seen | Open | Research ran for real (one ticket, 33 actions). Not yet with real data: the Review a PR and Investigate a failing build pipelines, Post to Jira (needs a token that may write comments), PR notifications, the split, ⌘P search on the user's transcripts. |
| One sound per notification | Open | Fixed (banner silent while the app's own sound is on); the user has not confirmed hearing one sound. |
| Git and GitHub | Done | Private repository `mprtenjaca/wranglr` on GitHub, first push 2026-12-02 on the user's request. Commits use the user's personal address (repo-local `user.email`), never the employer's. |
| Windows port | In Progress | Groundwork written on macOS, not run on Windows (2026-12-02); the user continues on a Windows machine. What is done and open: `docs/windows.md`. |

## Next Step

1. The user tries the new parts on real data (the list above). Fix what they report; after every
   change `npm run e2e`, then `npm run install-app`.
2. Windows: the user continues the port on Windows from `docs/windows.md`; keep every Windows
   branch behind `process.platform === 'win32'` so macOS stays as it is.
3. Ideas offered, not chosen yet: tokens and context use per session in its header; a worktree
   clean-up view (worktrees and branches whose PR is merged, removed after a confirmation).

## Recent Decisions

| Date | Decision | Why |
|------|----------|-----|
| 2026-12-01 | Own Electron app, standalone. Rejected: a herdr plugin, a fork of Synapse Desktop, Tauri. | `docs/records/001-architecture.md`. |
| 2026-12-01 | A session is a terminal (login shell); Claude runs inside it and is tracked through hooks added with `claude --settings <file>` and a zsh `ZDOTDIR` wrapper; nothing in `~/.claude` changes. Restore = every terminal back in its folder, `claude --resume <id>` where Claude ran. | The real Claude TUI, herdr's model, no daemon. |
| 2026-12-01 | Every session belongs to a project (no "General"); only a scheduled task's run may have none. Scheduled tasks keep one run each. | User's model of the sidebar; daily tasks must not pile up. |
| 2026-12-01 | Plans: pipelines are data (`settings.pipelines`, three built in), a run is one headless read-only Claude conversation (`claude -p`, `dontAsk`, an allow list, writing tools refused), the last step's answer is the overview in `docs/notes/`. | `docs/records/002-plans-pipelines.md`. |
| 2026-12-01 | Jira and Bitbucket are read in the main process; tokens in the login keychain through `security`, not safeStorage; shell tokens from `zsh -ilc`; Jira auth checked on `/myself` first; PR notifications from diffing two loads. | `docs/records/003-jira-bitbucket-and-tokens.md`. |
| 2026-12-01 | `workPath`: the linked worktree Claude touches from a main-checkout terminal (file paths, `cd`, `git -C`, Claude's cwd). Any worktree touch sets it; a file written in the terminal's own repo clears it at once, and (2026-12-02) when a turn ends, its last call that touched a repository decides: a worktree keeps it, anything else clears it (talk-only turns and files outside any repository decide nothing); the start-up backfill applies the same rule to the transcript's last turn with tools; settable by hand. | The user's sessions work in `…/build/wt-<ticket>` by `cd` while the terminal stays on master; the user saw the chip stay after Claude had left the worktree. |
| 2026-12-02 | The session's ticket field shows the ticket as seen (also one read from the branch). Emptying it stores `ticketOff` (none shown, though the branch names one); typing the branch's key back follows the branch again; a newly entered worktree resets `ticketOff`. | Emptying the field fell back to the branch, so the user could not get rid of a ticket the branch named. |
| 2026-12-02 | The ticket list reads every ticket assigned to the user except the Done category (`statusCategory != Done`), ordered In Progress, the other started statuses (review, on hold, ...), Ready, then the rest (Open, To Do), newest first within each. | The user wants all their tickets, not only Ready and In Progress. |
| 2026-12-02 | No company content in the repository: Jira site and Bitbucket URL default to empty; the extra read-only Plans tools (`planTools`) and the skills of the Tickets/PRs/Stack menus (`menuSkills`) are settings, not code; examples use `PROJ-123` and `example.com`; the e2e brings its own skill (`RP_EXTRA_SKILLS`) and checks the VPN trigger only with `E2E_VPN_HOST`. | The user wants Wranglr as their own tool on a personal GitHub, usable privately and at work by connecting the connectors. |
| 2026-12-02 | Windows: PowerShell terminals, `where claude`, environment tokens, `safeStorage` (DPAPI) for typed tokens, default app for file references, `ms-settings:notifications`, an AppUserModelId, `npm run dist:win`. Hooks, PowerShell integration, shortcuts and the e2e are left for the Windows machine. | The user develops the rest on Windows; nothing could be run there from this Mac. |
| 2026-12-02 | GitHub connector through the `gh` CLI (`src/main/github.ts`; `gh search prs` for authored and review-requested, `gh pr view` per PR for reviews, checks and conflicts); its PRs join Bitbucket's in one list. Connectors not set up hide their toolbar menu and dashboard cards; the dashboard offers to connect them. Pipelines run read-only `gh` subcommands (never `gh api`) and say what they need. Toolbar: screens as one tab group (Dashboard, Scheduled, Resume, Plans), connector lists as outlined menus. The Stack menu is gone. | A private user has GitHub, not Bitbucket, and should not see half the app as "not connected"; the user asked for screens and menus to look different, and found the Stack menu useless. |
| 2026-12-01 | One sound per event (the banner is silent while the app's own sound is on); the first start of the packaged app sends one notification so macOS asks for permission. | The user heard two sounds. |
| 2026-12-01 | A timed task is blocked for the day only by a scheduled run started after its schedule was last changed; runs by hand never count. | The user tried the morning watch by hand three times, and its 16:27 run never came. |
| 2026-12-01 | "Describe it" in the pipeline editor: one headless `claude -p` turn with `--tools ""`, `--strict-mcp-config` and `--no-session-persistence`, run in `<userData>/drafts`, answers JSON that fills the draft; nothing is saved until Save; asked first when it would replace the user's steps. A new pipeline has no steps and shows only the description box (and "Or write the steps yourself"); one without steps is not offered for a run. Generation state lives per pipeline outside the editor, and a result waits until its own pipeline's editor is open. The editor resets its draft only when the stored pipeline's content changes, not on every state push. | The user wants plain words without knowing the placeholders; no tools and no saved conversation keep it fast and out of Resume and search. |
| 2026-12-02 | An interrupted turn sends no Stop hook, so the state is ended three ways, all without a notification: (1) Claude's title goes from a spinner (`◐`) back to `✳` and stays 1.5 s with no new prompt; (2) every 2 s, a "working"/"needs you" session whose transcript ends with `[Request interrupted by user…]` newer than its last prompt (Esc on a permission request keeps the title spinning); (3) "working" while the title has shown `✳` for 5 s with no prompt or tool hook since (a turn that never started). | Measured with a real Claude: `◐` while working, `✳` after Esc, still `◐` after Esc on a permission request, and the transcript entry `[Request interrupted by user for tool use]`. The user saw "working" and "needs you" stay. |
| 2026-12-02 | At a turn's end, commands made only of folder-less programs (`curl`, `gh`, `sleep`, `echo`, `jq`, …) do not count as work in the main checkout, so they do not clear the worktree chip. | A `curl` after work in the worktree wrongly cleared it. |
| 2026-12-01 | The terminal stays dark in the light theme. | Claude Code is set up for a dark background. |
| 2026-12-01 | Every action that ends or deletes something asks first (close a session, remove a project, delete a task, a step or a pipeline, stop or remove a run, reset a pipeline). | User's rule. |
| 2026-12-01 | On the Dashboard, a turn that ends goes to Recent without a mark or notification; elsewhere it is marked done, breathes in the sidebar and counts on the Dashboard tab. | User: notify only when looking elsewhere. |

## Development

```sh
npm install
npm start            # build and run from the checkout (macOS names the process "Electron")
npm run typecheck
npm run e2e          # drives the real app in a hidden window; starts real Claude sessions (a few tokens)
npm run install-app  # package, ad-hoc sign, copy to ~/Applications/Wranglr.app
npm run icon         # re-render build/icon.icns from build/make-icon.cjs
```

- From Claude Code, run these commands un-sandboxed: npm, electron and the e2e need the network,
  the GUI and `~/Development`. A shell redirect into this folder is refused inside the sandbox; edit
  files with the editor tool.
- The e2e fixture lives in `~/Development/.wranglr-e2e` (a folder Claude already trusts) and is
  deleted at the end, with its transcripts in `~/.claude/projects`. Screenshots and
  `app.log`/`app.err.log` go to `e2e/out/`. It never reaches Jira, Bitbucket or the IDE: tickets and
  PRs come from `RP_WORK_FIXTURE`, Post to Jira and "open in IntelliJ" only log, and pipeline steps
  run `e2e/fake-claude.mjs` (`RP_CLAUDE_BIN`, through a wrapper pinning the test's own node,
  `RP_FAKE_DELAY` to slow it for screenshots).
- Dev switches: `RP_USER_DATA`, `RP_GENERAL_FOLDER`, `RP_NO_RESUME`, `RP_DEBUG` (hook, notify, chime,
  ide log plus raw terminal output per session), `RP_HIDDEN`, `RP_E2E_PICK_FOLDER`, `RP_SCREENSHOT`,
  `RP_WIDTH` (window width), `RP_NO_WORK`, `RP_WORK_FIXTURE`, `RP_CLAUDE_BIN`.
- Layout checks on the user's real state: copy `~/Library/Application Support/Wranglr/state.json` to
  a scratch folder, set every `claudeActive` to false and no selected session (else `claude --resume`
  runs on a conversation the user has open), then `RP_USER_DATA=<scratch> RP_NO_RESUME=1 RP_NO_WORK=1
  RP_HIDDEN=1 RP_WIDTH=980 RP_SCREENSHOT=<png> npx electron .`.
- After `npm run install-app` the running app shows "New version installed · Restart" within 20 s.
- Traps met: a Claude started from inside another Claude session inherits `CLAUDE_CODE_CHILD_SESSION`
  and does not save its transcript: `childEnv()` strips those markers. node-pty callbacks that throw
  abort the app (`Napi::Error`, SIGABRT). An unsigned arm64 bundle must be ad-hoc signed, which
  `install-app` does. The PATH children get puts `/opt/homebrew/bin` first, where the user's node is
  broken; the real `claude` is a native binary and unaffected. The Toolbox `idea` script points at
  IntelliJ CE; files open in the IntelliJ that runs.

## Files

- `src/main/` main process: `main.ts` (IPC, sessions, routines, notifications, worktree following,
  IDE), `terminals.ts` (PTYs, zsh integration), `hooks.ts` (local hook endpoint + settings file),
  `work.ts` (Jira, Bitbucket, tokens, PR notifications, Jira comments), `plans.ts` (the pipeline
  runner), `pipelines.ts` (the built-in pipelines), `git.ts`, `conversations.ts` (lists, searches and
  reads `~/.claude/projects/*/*.jsonl`), `skills.ts`, `store.ts` (state.json and its migrations).
- `src/renderer/` window: `App.tsx`, `Rail.tsx`, `Views.tsx` (Dashboard, Scheduled, session header),
  `Plans.tsx` (runs, pipeline editor, Post to Jira), `Work.tsx` (Tickets/PRs menus and cards),
  `Git.tsx`, `Conversations.tsx` (Resume and the search), `Dialogs.tsx`, `Terminal.tsx`, `styles.css`.
- `src/shared/` types and `brand.ts`.
- `e2e/run.mjs`, `e2e/fake-claude.mjs`, `build/` (icon), `docs/records/` (001 architecture,
  002 Plans, 003 Jira/Bitbucket and tokens).
- State: `~/Library/Application Support/Wranglr/state.json`; tokens in the login keychain.
