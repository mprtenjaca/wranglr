# 001 - Architecture: a standalone Electron app around real terminals

Date: 2026-12-01

## Context

The user works with several Claude Code sessions at once (one per ticket, often in its own git
worktree) and used herdr for that: sessions survive a quit and resume. They wanted the same behaviour
in a desktop app with a better UI than a TUI, plus a skills palette, scheduled morning tasks and a
git view, without depending on herdr or on Synapse Desktop.

## Decision

- **Electron + React + xterm.js + node-pty.** A real `.app`, installed in `~/Applications`.
- **A session is a login shell in a folder.** Claude runs inside it, started by the app or typed by
  hand. When Claude exits, the shell stays.
- **Claude is observed, not wrapped.** Each terminal gets `RP_HOOK_URL`; a zsh `ZDOTDIR` integration
  runs the user's own startup files and defines `claude` as `command claude --settings <hooks file>`.
  The hooks (SessionStart, UserPromptSubmit, PostToolUse, Stop, Notification, SessionEnd) post to a
  local endpoint with a random token. That gives the state, the conversation id (also after `/clear`
  and `/resume`) and the moment a turn ends.
- **Restore** reopens every stored terminal in its folder and runs `claude --resume <id>` where
  Claude was active. Nothing runs while the app is closed.
- **Scheduled tasks** start a new Claude session with free-text instructions, then send each step
  when the previous turn's Stop hook arrives.

## Rejected

- **herdr plugin:** popups and keys only; no real UI, which was the point.
- **Fork of Synapse Desktop (Tauri):** about 47,000 lines and ~55 upstream commits a month in the
  desktop part, built around a vault and a code graph the user does not need; it also has no session
  restore and no panes. Keeping a fork in sync would cost more than writing the parts he uses.
- **Tauri:** needs a Rust toolchain that is not installed; the UI would be the same web stack anyway.
- **herdr as the engine behind a custom window:** the user asked explicitly for no dependency on it.
- **A daemon that keeps sessions alive across quits:** more moving parts for little gain once
  `claude --resume` brings the conversation back.
- **Changing `~/.claude/settings.json`** to install the hooks: the user had refused a global install
  for Synapse for the same reason; `--settings` adds hooks per process.

## Consequences

- A Claude typed by hand is tracked only in zsh; other shells get no wrapper.
- The list of past conversations reads Claude Code's undocumented transcript files
  (`ai-title`, `cwd`, `gitBranch` entries); a Claude Code update may change them.
- Output-based state guessing is only the fallback when the hook endpoint could not start.
