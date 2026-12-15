# 006 - Background agents beside the state, and a login shell that is asked again

Date: 2026-12-10

## Context

Two things went wrong in daily use:

- A session whose Claude had started background subagents showed "ready", and "done" (with a
  notification) each time one of them reported back, while others still ran. Nothing said that
  work was still going on.
- After a night, Jira and Bitbucket showed as never connected ("Connect …" on the Dashboard) until
  Wranglr was restarted. The cause of that morning is not proven. A defect that fits it is: the
  Jira email and the Bitbucket token came only from the login shell (`zsh -ilc`, 8 s limit), and
  its result was kept for the life of the process, an empty one included. The process that showed
  the problem had started as a login item 85 s after a boot, when a shell (nvm in `~/.zshrc`) can
  be slow. If that first ask failed, both connectors stayed unset until a restart, and "Load again"
  read the same kept values (and was hidden anyway while nothing counted as connected). It is not
  known whether the connectors were missing for that whole process; the user also remembers a
  "Load again" that did not help, which would be a different failure (connected, but offline).

Measured with a real Claude Code 2.1.341 and two background agents (hooks logging their input):

- The **Stop** hook carries `background_tasks`: `{ id, type: subagent | shell | monitor, status,
  description, agent_type }` for what still runs. The turn that ends with nothing left sends `[]`.
- When an agent reports back, Claude takes a turn of its own, and **UserPromptSubmit** fires for it
  (`<task-notification>`, `<agent-message>`). Wranglr already turns such a session to "working".
- `SubagentStart` / `SubagentStop` also fire for Claude's internal helpers (`agent_type: ""`) and
  for an agent resumed after a hand-back, so counting them would be wrong.

## Decision

- **Background work comes from the Stop hook's `background_tasks`**, nothing else. Running
  subagents and other running tasks are kept per session (live, not in `state.json`), replaced on
  every Stop, and cleared when Claude starts a new conversation (not after `/compact`, the same
  conversation), leaves or the terminal exits.
- **The state stays as it is** ("ready" while Claude waits). Beside it stands "2 agents" (yellow)
  or "1 task" (dim) in the Dashboard rows and the session header; the sidebar's narrow line names
  the agents only, so the branch stays visible. The tooltip names each one. The legend does not
  change (its icons stand still).
- **On the Dashboard such a session is under Working** (with ✳ and "ready · 2 agents", no spinner)
  rather than Recent, unless it needs the user. The status bar's and the Dashboard tab's counts stay
  as they were. A Dashboard row has the ticket at the end of its title line, so the line under it
  holds only state, background work, time and project.
- **"Done" waits** while subagents run: a Stop that lists running subagents neither marks the
  session done nor notifies. The turn that ends with none left does. Other tasks (a dev server, a
  monitor) do not hold "done" back, since they may run for hours.
- **The login shell is asked again** when it did not answer (no marker in its output): the failed
  result is not kept, a load 30 s later tries again (at most 10 times in a row, then every regular
  round), and the shell may take 20 s. A shell that answered before keeps its tokens when a later
  ask fails.
- **The shell is asked only for what is missing**: when the keychain holds both tokens and Settings
  the Jira email, a load does not wait for the shell.
- **The keychain** keeps only "no such item" (exit 44) as a fact; any other failure is asked again
  on the next load, not on every read (each read blocks the main process for up to 5 s).
- **"Load again"** forgets a missing token and asks the shell and the keychain once more, after a
  load already running, so that the new answers are the ones used.
- On the VPN with a server that did not answer, the scheduler tick (30 s) loads again; the focus
  refresh ignores the age of a load that ended offline.

## Rejected

- **Counting `SubagentStart` / `SubagentStop`**: internal helpers and resumed agents make it lie.
- **A new icon** (a dashed spinner) for "agents running": the user wanted the true state kept and
  only a mark that agents still work.
- **Keeping the shell's result for good, with a longer limit only**: one slow start would still
  disconnect both connectors until a restart.

## Consequences

- An older Claude Code without `background_tasks` shows no tag and behaves as before.
- A subagent's own background shell shows as a task of the main session while it runs.
- "Done" can still come while an agent's own background shell runs (the agent handed back and
  waits for it): the Stop then lists a shell, not a subagent.
- A long-running background shell (a dev server) shows "1 task" for as long as it runs.
- Verified with scratch checks against the built app, each run on the old code as a control: a
  login shell that sleeps 25 s on its first run plus a local stub for Bitbucket goes from
  "not connected" to connected after about 55 s without a restart (old code: stayed disconnected,
  no request made); a stub that is down at start and up after 15 s, with a VPN host that resolves,
  is loaded 16 s after it came up (old code: still offline 65 s later). The e2e drives the tag, the
  Working card and the held-back "done" with fake hooks, and the first check with a second app:
  a fake login shell (`RP_SHELL_BIN`) that does not answer the first time, and a local stand-in for
  Bitbucket (skipped when a Bitbucket token is in the keychain). A connected-but-offline failure that does not recover is
  not reproduced and not addressed; the load itself still has no overall time limit.
