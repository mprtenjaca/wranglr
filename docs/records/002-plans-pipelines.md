# 002 - Plans: read-only pipelines run as headless Claude conversations

Date: 2026-12-01

## Context

The user wanted what Synapse's pipelines give (a ticket goes in, research comes out), but more
visual and inside Wranglr: give a ticket, let Claude research Jira and the code, read a formatted
overview, then continue in Claude Code with everything the research gathered. Later: a PR review
and a failing-build investigation as well, and pipelines of their own.

## Decision

- **A pipeline is data**, kept in `settings.pipelines`: name, what a run is given (label, example,
  whether it is a Jira ticket), the overview file's suffix, and ordered steps (title, one-line
  description, prompt with `{input}`, `{ticket}`, `{summary}`, `{note}`, `{folder}`). Three ship in
  `src/main/pipelines.ts` (Research a ticket, Review a PR, Investigate a failing build), flagged
  `builtIn`: editable, copyable, resettable, not deletable. The user's own are deletable (asked first).
- **A run is one Claude conversation over several headless steps**: `claude -p --output-format
  stream-json --verbose`, the first step with `--session-id <uuid>`, the next ones `--resume <uuid>`,
  the prompt on stdin (the tool lists are variadic and would swallow a prompt argument). A run
  snapshots its pipeline at start; editing the pipeline later changes no run.
- **Read-only by construction**: `--permission-mode dontAsk` (refuse whatever is not pre-approved,
  never prompt) with an allow list of Read, Grep, Glob, ToolSearch, read-only git and the reading
  tools of the Atlassian MCP server, plus the read-only MCP tools the user lists in Settings
  (`planTools`: code review, builds, quality gates, named as their servers are installed) and `--disallowedTools Edit
  Write MultiEdit NotebookEdit`. The last step's answer is the overview; the app writes it to
  `<project>/docs/notes/<ticket or input>-<suffix>.open.md` (user's choice over app-only or the
  team repo) and warns when that folder is not ignored by git there.
- **Visual**: steps as dots on a line that fills, live numbers, an activity list of every tool call
  (kind, step, offset), what was read (tickets, files), the overview rendered with marked and
  cleaned with DOMPurify (3.5.0 or newer; older ones have published XSS bypasses). `file:line`
  references open in the running IntelliJ (`open -na <app>/Contents/MacOS/idea --args --line N`).
- **After the run**: *Open in Claude Code* resumes the run's conversation in a session; *Post to
  Jira* posts the overview (or its In short + plan) as a comment, shown and editable first.

## Rejected

- **Synapse at runtime** (`synapse-pipeline`): its own DSL, files and harnesses; Wranglr only needs
  steps of one conversation, and a second tool to install and keep in step is more than that.
- **Three hard-coded recipes**: built first; the user then asked for pipelines of their own.
- **Steps with write access** (an "implement" step): the overview is meant to be read and decided
  on; implementing happens in a normal session the user starts from it.
- **A chat-style live view**: the stream is turned into actions per step instead; the full
  conversation is one click away in Claude Code.

## Consequences

- Every run costs about one Claude session; runs are not free to repeat.
- A real run of Research on a real ticket confirmed that the Atlassian MCP tools work headless under
  `dontAsk` with the allow list (33 actions, overview written). Review and Investigate were only run
  against `e2e/fake-claude.mjs`.
- The e2e checks each step's flags (`dontAsk`, `--disallowedTools`, one conversation), the cleaning
  of the Markdown, the overview file, Post to Jira (logged, never sent in a test) and a pipeline
  made, changed, run and deleted.
