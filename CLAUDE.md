# Wranglr

## About

A personal desktop app for working with Claude Code (macOS; a Windows port is under way): terminals
grouped by project, sessions that come back after a restart, a skills palette, scheduled tasks, a
git panel with diffs and history, a Dashboard, Plans (read-only Claude pipelines with a visual run
and a Markdown overview), a search through every Claude conversation on the computer, and a split
view. A personal tool, not tied to any company: GitHub, Jira, Bitbucket and extra MCP tools are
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
| Installed build in `~/Applications/Wranglr.app` | In Progress | Last install 2026-12-10 10:52, e2e 42 passed and 1 skipped (the VPN check, no `E2E_VPN_HOST`) on exactly that code. The user restarts it from the status bar ("New version installed · Restart"). |
| Background agents beside the state | Done | Record 006. Seen by the user with real test agents (2 → 1 → none). Since the review of 2026-12-10 such a session is also under the Dashboard's Working card, and a row's ticket stands at the end of its title; not yet seen by the user. |
| Connectors lost until a restart | In Progress | Record 006: the login shell is asked again, Load again re-reads missing tokens, offline loads retry on the VPN. Verified with scratch checks; the cause of the reported morning is not proven, and a connected-but-offline failure is not reproduced. |
| Crash on quit | Open | 2026-12-08 10:43 SIGABRT in `pty.node` (a node-pty callback threw), report in `~/Library/Logs/DiagnosticReports`. Not looked into. |
| Not yet seen in real use | Open | The stale-"working" rule (Record 004, rule 3); a timed task after runs by hand; "Describe it" in the pipeline editor; the GitHub connector against real GitHub (so far only the e2e's fake `gh`); the Review a PR and Investigate a failing build pipelines on real data; Post to Jira (needs a token that may write comments); PR notifications; the split; ⌘P search on the user's transcripts. |
| One sound per notification | Open | Fixed (banner silent while the app's own sound is on); the user has not confirmed hearing one sound. |
| Windows port | Done, in use | Run on Windows 11 on 2026-12-07: `npm run e2e:win` 8/8, installed with `npm run install-app:win`. Not yet run on macOS after the change (`npm run e2e` there before the next install). Open items: `docs/windows.md`. |
| Marketing visual | Open | The user is generating one with an image model from a prompt (icon and dashboard screenshot attached); it may replace the screenshot on top of the README. |

## Next Step

1. The user tries the new parts on real data (the list above). Fix what they report; after every
   change `npm run e2e`, then `npm run install-app`. Before every push, scan the staged changes for
   employer names, internal hosts, ticket keys and colleagues' names (Record 005).
2. Windows: run `npm run e2e` on the Mac once to confirm macOS is unchanged; keep every Windows
   branch behind `process.platform === 'win32'` (`isWindows` in the window).
3. Ideas offered, none chosen yet. Screens: a page per ticket (Jira fields, PRs, builds, sessions,
   worktree, time), Builds (CI runs with "Investigate"), a "Waiting on" board for questions asked
   of others, hours per ticket, Changes (uncommitted work across repositories), a session timeline,
   saved prompts, usage per day and session, a read-only SQL console, a worktree clean-up view.
   Smaller: a warning when two sessions write in one checkout, the question itself on the
   "needs you" card, context fill per session with a wrap-up prompt, notifications for Jira
   changes, a re-review reminder.

## Recent Decisions

| Date | Decision | Why |
|------|----------|-----|
| 2026-12-01 | Own Electron app, standalone. Rejected: a herdr plugin, a fork of Synapse Desktop, Tauri. | `docs/records/001-architecture.md`. |
| 2026-12-01 | A session is a terminal (login shell); Claude runs inside it and is tracked through hooks added with `claude --settings <file>` and a zsh `ZDOTDIR` wrapper; nothing in `~/.claude` changes. Restore = every terminal back in its folder, `claude --resume <id>` where Claude ran. | The real Claude TUI, herdr's model, no daemon. |
| 2026-12-01 | Every session belongs to a project (no "General"); only a scheduled task's run may have none. Scheduled tasks keep one run each. | User's model of the sidebar; daily tasks must not pile up. |
| 2026-12-01 | Plans: pipelines are data (`settings.pipelines`, three built in), a run is one headless read-only Claude conversation (`claude -p`, `dontAsk`, an allow list, writing tools refused), the last step's answer is the overview in `docs/notes/`. | `docs/records/002-plans-pipelines.md`. |
| 2026-12-01 | Jira and Bitbucket are read in the main process; tokens in the login keychain through `security`, not safeStorage; shell tokens from `zsh -ilc`; Jira auth checked on `/myself` first; PR notifications from diffing two loads. | `docs/records/003-jira-bitbucket-and-tokens.md`. |
| 2026-12-10 | Background work comes from the Stop hook's `background_tasks` (not SubagentStart/Stop); the state stays, "2 agents" (yellow) or "1 task" (dim) stands beside it; "done" waits while subagents run; the sidebar shows agents only. The legend's icons stand still. | `docs/records/006-background-agents-and-shell-tokens.md`. |
| 2026-12-10 | A login shell that did not hand over the tokens is asked again (30 s, up to 10 times, 20 s limit), its last good answer is kept, and it is asked only for what is missing; the keychain keeps only "no such item" (other failures are asked once per load); Load again re-reads missing tokens after a running load; offline on the VPN retries every scheduler tick. | `docs/records/006-background-agents-and-shell-tokens.md`. |
| 2026-12-02 | An interrupted turn (no Stop hook) is ended by the terminal title, the transcript or a stale title; the worktree chip follows the last repository touch of a turn. | `docs/records/004-turn-state-and-worktree-following.md`. |
| 2026-12-02 | Connectors are optional and hidden until set up; GitHub through the `gh` CLI; what differs per workplace (`planTools`, `menuSkills`) is a setting; nothing company-specific in the repository; commits with the user's personal address. | `docs/records/005-optional-connectors-and-a-neutral-repository.md`. |
| 2026-12-02 | The session's ticket field shows the ticket as seen (also one read from the branch). Emptying it stores `ticketOff` (none shown, though the branch names one); typing the branch's key back follows the branch again; a newly entered worktree resets `ticketOff`. | Emptying the field fell back to the branch, so the user could not get rid of a ticket the branch named. |
| 2026-12-02 | The ticket list reads every ticket assigned to the user except the Done category (`statusCategory != Done`), ordered In Progress, the other started statuses (review, on hold, ...), Ready, then the rest (Open, To Do), newest first within each. | The user wants all their tickets, not only Ready and In Progress. |
| 2026-12-02 | Toolbar: the screens (Dashboard, Scheduled, Resume, Plans) are one tab group; the connector lists (Tickets, PRs) are outlined menus beside it. No Stack menu. | The user wanted screens and menus to look different, and found the Stack menu useless. |
| 2026-12-02 | Logo: a bold white W whose top strokes are a longhorn's horns, with two amber wings, on a dark tile without a light rim (`build/source/icon-1254.png`, an image the user generated and chose; its black surround was cut to transparency). `npm run icon` renders `build/icon.png` (tile at 824 px, no added edge), the `.icns` and `src/renderer/logo.png`; the window shows that image (toolbar 26 px, welcome 72 px), not a drawn glyph. Rejected: the W-as-lasso, hat, dog and horse concepts, a fine longhorn silhouette (chosen first, replaced the same day), and a simplified vector glyph for the toolbar (looked like a toy). | The user wanted a full, characterful mark; the W-horns reads at 16 px and keeps the initial. |
| 2026-12-02 | Windows groundwork sits behind `process.platform === 'win32'`: PowerShell terminals, `where claude`, environment tokens, `safeStorage` for typed tokens, `npm run dist:win`. Hooks, shell integration, shortcuts and the e2e are left for the Windows machine. | `docs/windows.md`; nothing could be run on Windows from this Mac. |
| 2026-12-07 | Windows: PowerShell with an encoded integration (claude wrapper, autorun), `psQuote` for 5.1's argument passing, hooks unchanged (Claude runs them in Git Bash), Ctrl+Shift+<key> shortcuts, no menu bar, title bar overlay, taskbar overlay badge, Node search instead of grep, `windowsHide` on every child process, a Start menu shortcut with the app id for toasts. | `docs/windows.md`; plain Ctrl keys belong to the shell and Claude, as in Windows Terminal. |
| 2026-12-01 | One sound per event (the banner is silent while the app's own sound is on); the first start of the packaged app sends one notification so macOS asks for permission. | The user heard two sounds. |
| 2026-12-01 | A timed task is blocked for the day only by a scheduled run started after its schedule was last changed; runs by hand never count. | The user tried the morning watch by hand three times, and its 16:27 run never came. |
| 2026-12-01 | "Describe it" in the pipeline editor: one headless `claude -p` turn with `--tools ""`, `--strict-mcp-config` and `--no-session-persistence`, run in `<userData>/drafts`, answers JSON that fills the draft; nothing is saved until Save; asked first when it would replace the user's steps. A new pipeline has no steps and shows only the description box (and "Or write the steps yourself"); one without steps is not offered for a run. Generation state lives per pipeline outside the editor, and a result waits until its own pipeline's editor is open. The editor resets its draft only when the stored pipeline's content changes, not on every state push. | The user wants plain words without knowing the placeholders; no tools and no saved conversation keep it fast and out of Resume and search. |
| 2026-12-01 | The terminal stays dark in the light theme. | Claude Code is set up for a dark background. |
| 2026-12-01 | Every action that ends or deletes something asks first (close a session, remove a project, delete a task, a step or a pipeline, stop or remove a run, reset a pipeline). | User's rule. |
| 2026-12-01 | On the Dashboard, a turn that ends goes to Recent without a mark or notification; elsewhere it is marked done, breathes in the sidebar and counts on the Dashboard tab. | User: notify only when looking elsewhere. |

## Development

```sh
npm install
npm start            # build and run from the checkout (macOS names the process "Electron")
npm run typecheck
npm run e2e          # drives the real app in a hidden window; starts real Claude sessions (a few tokens)
npm run install-app  # macOS: package, ad-hoc sign, copy to ~/Applications/Wranglr.app
npm run dist:win     # Windows: package into release/win-unpacked
npm run install-app:win  # Windows: package, copy to %LOCALAPPDATA%\Programs\Wranglr, start it
npm run e2e:win      # Windows: smoke test (PowerShell, hooks, resume; a few tokens)
npm run icon         # macOS: build/icon.png, build/icon.icns and src/renderer/logo.png from build/source/icon-1254.png
```

- From Claude Code, run these commands un-sandboxed: npm, electron and the e2e need the network,
  the GUI and `~/Development`. A shell redirect into this folder is refused inside the sandbox; edit
  files with the editor tool.
- The e2e fixture lives in `~/Development/.wranglr-e2e` (a folder Claude already trusts) and is
  deleted at the end, with its transcripts in `~/.claude/projects`. Screenshots and
  `app.log`/`app.err.log` go to `e2e/out/`. It never reaches Jira, Bitbucket, GitHub or the IDE:
  tickets and PRs come from `RP_WORK_FIXTURE` (a list left out of the file stands for a connector
  that is not set up), GitHub answers come from a fake `gh` (`RP_GH_BIN`), Post to Jira and opening
  a file only log, and pipeline steps run `e2e/fake-claude.mjs` (`RP_CLAUDE_BIN`, through a wrapper
  pinning the test's own node, `RP_FAKE_DELAY` to slow it for screenshots). It brings its own skill
  (`RP_EXTRA_SKILLS`). The VPN trigger check runs only with `E2E_VPN_HOST=<a host that resolves
  only on the VPN>`; without it that check is skipped.
- Dev switches: `RP_USER_DATA`, `RP_GENERAL_FOLDER`, `RP_NO_RESUME`, `RP_DEBUG` (hook, notify, chime,
  ide log plus raw terminal output per session), `RP_HIDDEN`, `RP_E2E_PICK_FOLDER`, `RP_SCREENSHOT`,
  `RP_WIDTH` (window width), `RP_NO_WORK`, `RP_WORK_FIXTURE`, `RP_CLAUDE_BIN`, `RP_GH_BIN`,
  `RP_EXTRA_SKILLS`, `RP_SHELL_BIN` (the login shell asked for tokens).
- Layout checks on the user's real state: copy `state.json` from the app's data folder to a scratch
  folder, set every `claudeActive` to false and no selected session (else `claude --resume` runs on
  a conversation the user has open), then `RP_USER_DATA=<scratch> RP_NO_RESUME=1 RP_NO_WORK=1
  RP_HIDDEN=1 RP_WIDTH=980 RP_SCREENSHOT=<png> npx electron .`.
- README screenshots show a made-up user (projects storefront, billing-api, mobile-app; tickets
  `SHOP-142` and the like): a script builds that state in a scratch folder and drives the built app
  with playwright (`RP_USER_DATA`, `RP_WORK_FIXTURE`, a fake `RP_GH_BIN`). A local copy is kept in
  the gitignored `e2e/out/demo/shots.mjs`; never screenshot the user's real state for the README.
- After `npm run install-app` the running app shows "New version installed · Restart" within 20 s.
- Testing against a real Claude from a Claude session: a folder Claude does not trust stops at the
  trust prompt (use one it trusts, such as `~/Development`); a standalone `sleep` over 10 s is
  blocked in this environment, so test agents should do short real work instead.
- Traps met: a Claude started from inside another Claude session inherits `CLAUDE_CODE_CHILD_SESSION`
  and does not save its transcript: `childEnv()` strips those markers. node-pty callbacks that throw
  abort the app (`Napi::Error`, SIGABRT). An unsigned arm64 bundle must be ad-hoc signed, which
  `install-app` does. The PATH children get puts `/opt/homebrew/bin` first, where the user's node is
  broken; the real `claude` is a native binary and unaffected. The Toolbox `idea` script points at
  IntelliJ CE; files open in the IntelliJ that runs. `state.json` can be edited by hand only while
  the app is closed: the running app writes its own copy over it. The children of a scrolling
  `.form` need `flex-shrink: 0`, or a long form squeezes its fields flat. An image from an image
  model may have no transparency (a black surround instead of clear corners): check `hasAlpha`
  before using it as an icon. The Dock may show the old icon after an install until the app is
  removed from it and added again.

## Files

- `src/main/` main process: `main.ts` (IPC, sessions, routines, notifications, worktree following,
  IDE), `terminals.ts` (PTYs, zsh integration), `hooks.ts` (local hook endpoint + settings file),
  `work.ts` (Jira, Bitbucket, tokens, PR notifications, Jira comments), `github.ts` (pull requests
  through the `gh` CLI), `plans.ts` (the pipeline runner), `pipelines.ts` (the built-in pipelines),
  `git.ts`, `conversations.ts` (lists, searches and reads `~/.claude/projects/*/*.jsonl`),
  `skills.ts`, `store.ts` (state.json and its migrations).
- `src/renderer/` window: `App.tsx`, `Rail.tsx`, `Views.tsx` (Dashboard, Scheduled, session header,
  the first-start welcome), `Plans.tsx` (runs, pipeline editor, Post to Jira), `Work.tsx`
  (Tickets/PRs menus and cards), `Git.tsx`, `Conversations.tsx` (Resume and the search),
  `Dialogs.tsx`, `Terminal.tsx`, `styles.css`, `logo.png` (rendered by `npm run icon`).
- `src/shared/` types and `brand.ts`.
- `e2e/run.mjs`, `e2e/fake-claude.mjs`; `build/` (`make-icon.cjs`, `source/icon-1254.png`, the
  rendered `icon.png` and `icon.icns`).
- `docs/records/` (001 architecture, 002 Plans, 003 Jira/Bitbucket and tokens, 004 turn state and
  worktree following, 005 optional connectors and a neutral repository, 006 background agents and
  shell tokens), `docs/windows.md` (the
  Windows port: done and open), `docs/images/` (README icon and screenshot).
- State: `state.json` in the app's data folder (`~/Library/Application Support/Wranglr` on macOS);
  tokens in the login keychain.
