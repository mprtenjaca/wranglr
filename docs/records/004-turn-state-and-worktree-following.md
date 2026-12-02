# 004 - Ending a turn without a Stop hook, and following Claude into a worktree

Date: 2026-12-02

## Context

A session's state (working, needs you, done) comes from Claude Code hooks. Two things went wrong in
daily use:

- A turn the user interrupted (Esc) stayed on "working", and Esc on a permission request or a
  question stayed on "needs you": Claude Code sends no Stop hook for an interrupted turn.
- The worktree chip (the session shows the linked git worktree Claude works in, from a terminal in
  the main checkout) stayed after Claude had left the worktree.

Measured with a real Claude: the terminal title shows a spinner (`◐ <title>`) while a turn runs and
`✳ <title>` when Claude waits; after Esc it goes back to `✳`; during a permission prompt and right
after Esc on it the spinner stays; the transcript then ends with a user entry
`[Request interrupted by user for tool use]`.

## Decision

**An interrupted turn is ended in three ways, none of them with a notification:**

1. The title goes from a spinner back to `✳` and stays so for 1.5 s with no new prompt.
2. Every 2 s, for a session on "working" or "needs you": its transcript ends with
   `[Request interrupted by user…]` newer than its last prompt.
3. A session on "working" whose title has shown `✳` for 5 s with no prompt or tool hook since (a
   turn that never started).

**The worktree chip (`workPath`):**

- Any call that touches a linked worktree sets it (file paths, `cd`/`pushd`, `git -C`, the hook's
  working folder for commands that use their folder).
- A file written in the terminal's own repository clears it at once.
- When a turn ends, its last call that touched a repository decides: a worktree keeps the chip,
  anything else clears it. A turn with talk only, or with files outside any repository, decides
  nothing.
- Commands made only of folder-less programs (`curl`, `gh`, `sleep`, `echo`, `jq`, …) do not count
  as work in the main checkout.
- At start-up the same rule runs on the transcript's last turn with tools. The session's menu can
  set or forget the worktree by hand.

## Rejected

- **The title alone** for interrupts: Esc on a permission request keeps the spinner, so the
  transcript check is needed as well.
- **Clearing the chip only on a write in the main checkout** (the first rule): Claude often leaves
  a worktree and only reads or runs git afterwards, so the chip stayed.
- **Clearing it on the first call outside the worktree**: a turn that goes in, changes something
  and comes back would flicker, and one `curl` in the terminal's folder cleared it wrongly.

## Consequences

- The title rules depend on Claude Code's title format (`✳`, spinner); if that changes, only the
  hooks and the transcript check remain.
- `git worktree add` alone does not show the chip; the first step inside the worktree does. Two
  worktrees in one turn: the last one shows.
- Rule 3 has not been seen in real use yet.
- The e2e drives all three rules with fake hooks, a fake title and a fake transcript.
