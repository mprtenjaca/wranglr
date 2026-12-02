# Wranglr

A desktop app for working with Claude Code: terminals grouped by project, sessions that come back
after a restart, skills one shortcut away, scheduled tasks and read-only Claude pipelines. Built for
macOS; a Windows port is under way (see [docs/windows.md](docs/windows.md)).

Everything works without any company service. Jira, Bitbucket and extra MCP tools are optional
connectors you switch on in Settings.

## What it does

- **Sessions are terminals.** A session is a login shell in a folder, like a tab of a terminal app.
  Claude Code runs in it, started by the app or typed by hand; when Claude exits, the shell stays.
  Every session belongs to a project. Its row and header show the branch its folder is on, and
  mark a git worktree.
- **Projects.** *Add project* asks for a repository folder and opens it with a terminal. A session
  can get its own git worktree beside the repository (`<repo>-worktrees/wt-<TICKET>`), so the main
  checkout stays free.
- **Back after a restart.** Every terminal comes back in its folder. One that had Claude running
  gets it back with `claude --resume <id>`, so a quit, a reboot or a closed lid loses nothing.
  What came back is marked *restored* (a pause sign) until you open it.
- **Done until seen.** A session that finished while you looked elsewhere breathes in the list
  until you open it; the Dashboard tab, Needs you and the Dock show how many wait. One that
  finishes while the Dashboard is on screen just moves to Recent, without a notification.
- **Tickets and pull requests.** With Jira and Bitbucket connected in Settings, *Tickets* lists
  your Jira tickets that are not closed, the ones in progress first (a click opens the ticket's session, or starts one
  with the key and title filled in) and *PRs* your open pull requests and those waiting for your
  review, with approvals, build and blockers. The Dashboard shows the same as cards; a session's
  header shows its ticket's status and the PR of its branch. Tokens typed in Settings are items of
  your login keychain on macOS ("Wranglr jira token") and encrypted for your user on Windows, so a
  reinstall keeps them; a `JIRA_API_TOKEN` or `BITBUCKET_API_TOKEN` from your shell setup
  (`~/.zshrc` too) or environment is used when none is stored. Both lists stay off until a site
  is set.
- **The worktree Claude works in.** When Claude works in a git worktree from a terminal in the
  main checkout (by `cd` or by path), the session shows that worktree and its branch, and the git
  panel opens on it. Read from the tool calls as they happen, and from the conversation's
  transcript at start: any touch of a worktree sets it, only a file written in the main checkout
  takes it back. A session's menu can also set or forget the worktree by hand.
- **Updates.** When a newer build is installed over the running app, the status bar offers
  *Restart*; every session comes back.
- **Plans.** A *pipeline* is a few steps Claude runs in one conversation, without a terminal and
  read-only (`--permission-mode dontAsk` with read, search, read-only git, the reading tools of the
  Atlassian MCP server, and any other read-only MCP tools you list in Settings, such as code review,
  build or quality-gate tools; Edit and Write refused). Three ship with the app, *Research
  a ticket*, *Review a PR* and *Investigate a failing build*; each can be changed, copied or reset,
  and you can make your own (steps, their order and instructions). A run shows its steps filling a
  line, the numbers, every action as it happens and what was read; the last step's answer is the
  overview, rendered and saved to the project's `docs/notes/<input>-<suffix>.open.md`, with
  `file:line` references that open in the running IntelliJ (macOS) or the default app. *Open in Claude Code* resumes the run's
  conversation; *Post to Jira* posts the overview (or its short form) on the ticket after you saw
  it.
- **Search everything said (⌘P).** Every Claude conversation on this computer searched by its words,
  commands and output, with the hits shown in context; Resume from the result.
- **Split.** A second session, or a new terminal in the same folder, on the right of the one on
  screen.
- **PR notifications.** A failed or fixed build on your PR, an approval, a request for changes, a
  new task, a conflict, or a new PR to review: a notification; a click opens the PR.
- **Asked first.** Every action that ends or deletes something (close a session, remove a project,
  delete a task or a step, stop or remove a run, delete or reset a pipeline) asks first.
- **Your skills in the menus.** Settings names the skills the *Tickets* and *PRs* menus offer, and
  those of a *Stack* menu (for example the skills that start your local environment); a skill you
  do not have is left out.
- **Exact state.** A Claude in a Wranglr terminal gets hooks through `claude --settings` (nothing in
  `~/.claude` changes). They tell the app when Claude starts, works, waits for a permission, finishes
  a turn or leaves, and which conversation it is in. That drives the icons, the Dock badge, the
  notifications and the session title, which Claude gives unless you set one.
- **Skills.** `⌘K` lists every skill and command you have: personal ones from `~/.claude/skills`
  and those of each enabled plugin, favourites first. Enter runs one in the Claude on screen (or
  starts Claude with it); Tab only types it.
- **Scheduled tasks.** A task is instructions in free text, optionally followed by steps (skills or
  messages) that are sent one after another as each turn ends. It runs at a set time, on the first
  VPN connection of the day, or by hand, in General or in a project. A task missed while the app was
  closed runs when it opens; one set after today's time waits for the next day. Runs are listed under
  Scheduled, one per task.

## Notifications

The first start of the installed app sends one notification, so macOS asks whether Wranglr may
notify. With the app's own sound on, banners are silent: one sound per event, not two. The
terminal stays dark in the light theme, because Claude Code and the shell are set up for a dark
background.

## Shortcuts

`⌘K` skills · `⌘N` new session · `⌘T` new terminal · `⌘J` dashboard · `⌘P` search everything said · `⌘B` git panel · `⌘1`-`⌘9` sessions · `⌘,` settings

## How Claude is tracked

zsh reads its startup files from `ZDOTDIR`. Wranglr points it at a small folder of its own whose files
run yours first and then define a `claude` function that adds `--settings <hooks file>`. The hooks
post to a local endpoint (random port and token, `127.0.0.1` only) with the terminal's id. Other
shells get no wrapper: a Claude the app starts is still tracked, one typed by hand is not.

## Develop

```sh
npm install
npm start            # build and run from the checkout (macOS names the process "Electron")
npm run typecheck
npm run e2e          # drives the real app in a hidden window; starts real Claude sessions
npm run install-app  # macOS: package, ad-hoc sign and copy to ~/Applications/Wranglr.app
npm run dist:win     # Windows: package into release/win-unpacked
npm run icon         # macOS: re-render build/icon.icns
```

State lives in `state.json` in the app's data folder: `~/Library/Application Support/Wranglr` on
macOS, `%APPDATA%\Wranglr` on Windows.

Development switches: `RP_USER_DATA` (other state folder), `RP_GENERAL_FOLDER`, `RP_NO_RESUME`,
`RP_DEBUG` (hook, exit and notification log; raw terminal output per session), `RP_HIDDEN` (never
show the window), `RP_E2E_PICK_FOLDER` (answers the folder dialog), `RP_SCREENSHOT=<file.png>` (save
the window and quit), `RP_NO_WORK` (no Jira or Bitbucket calls), `RP_WORK_FIXTURE=<file.json>` (read
tickets and PRs from a file instead), `RP_WIDTH` (window width, for layout checks),
`RP_EXTRA_SKILLS=<folder>` (an extra personal skills folder). The end-to-end test checks the VPN
trigger only when `E2E_VPN_HOST` names a host that resolves only on your VPN.
