import type { Pipeline } from '../shared/types';

/**
 * The pipelines Wranglr ships with. The user can change them (and reset them to these), copy them,
 * and add their own. Every step runs read-only.
 */
export const DEFAULT_PIPELINES: Pipeline[] = [
  {
    id: 'research',
    name: 'Research a ticket',
    description: 'What the ticket asks, where it is in the code, and a plan.',
    inputLabel: 'Ticket',
    inputPlaceholder: 'PROJ-123, or paste the Jira link',
    ticketInput: true,
    fileSuffix: 'research',
    builtIn: true,
    needs: 'Jira in Claude Code (the Atlassian connector)',
    steps: [
      {
        id: 'jira',
        title: 'Jira',
        description: 'Ticket, comments, links',
        prompt: `Research the Jira ticket {ticket} ({summary}) so that work on it can be planned. This is read-only research: change no file, no Jira field and nothing else anywhere.

Read the ticket with the Atlassian MCP tools: its description, every comment, attachments (names), sub-tasks and linked tickets; open the linked tickets that matter. {note}

Then summarise: what is asked and by whom, the acceptance criteria, decisions already taken in the comments, what was tried before, and the open questions. Keep ticket keys, names and quotes exact.`,
      },
      {
        id: 'code',
        title: 'Code',
        description: 'Where it is, and its history',
        prompt: `Now find where this lives in the code of this repository ({folder}). Still read-only.

Search for the classes, files, configuration and tests the ticket concerns and read the relevant parts. Look at the recent history of those files (git log, git blame) to see who changed them, when and under which ticket. Note every finding with file:line.`,
      },
      {
        id: 'overview',
        title: 'Overview',
        description: 'The plan, as Markdown',
        prompt: `Write the research overview as Markdown and nothing else: no preamble, no closing remark.

# {ticket}: <the ticket's title>

## In short
Three lines at most: what is asked and what the work will be.

## What the ticket asks
## Where it is in the code
A list of file:line with one line each on what is there; write each reference in backticks.
## History
Relevant commits, tickets and earlier attempts.
## Risks and open questions
## Proposed plan
Numbered steps, each small enough to do and check on its own.
## Sources
Every ticket, file and commit used.

Mark each substantive claim *(know)*, *(think)* or *(guess)*.`,
      },
    ],
  },
  {
    id: 'review',
    name: 'Review a PR',
    description: 'Findings on a pull request, ranked, ready to post as tasks.',
    inputLabel: 'Pull request',
    inputPlaceholder: 'https://github.com/owner/repo/pull/42',
    ticketInput: false,
    fileSuffix: 'review',
    builtIn: true,
    needs: 'gh for a GitHub pull request; for Bitbucket, its read tools allowed in Settings',
    steps: [
      {
        id: 'pr',
        title: 'Pull request',
        description: 'Description, diff, comments, builds',
        prompt: `Review the pull request {input}. Read-only: post nothing, approve nothing, change no file and no branch.

Read the pull request: its description, every changed file's diff, the existing comments and tasks, and its builds or checks. For a GitHub pull request use the GitHub CLI: \`gh pr view <url> --comments\`, \`gh pr diff <url>\` and \`gh pr checks <url>\`. For another server (Bitbucket, GitLab, ...) use the MCP tools you have for it. If it names a Jira ticket, read the ticket with the Atlassian tools. {note}

Summarise what the change does, why, and what the reviewers said so far.`,
      },
      {
        id: 'check',
        title: 'Check',
        description: 'The change against the code around it',
        prompt: `Now check the change against the code it touches in {folder}. Read the changed classes in full and their callers; look for missing cases, broken callers, wrong null handling, missing or weak tests, and anything the project's own rules (CLAUDE.md, house rules) forbid. Verify each suspicion in the code before you keep it, and drop what you cannot verify.`,
      },
      {
        id: 'findings',
        title: 'Findings',
        description: 'Ranked findings, as Markdown',
        prompt: `Write the review as Markdown and nothing else.

# PR review: <the pull request's title>

## In short
What the change does and whether it is ready, in three lines.

## Findings
For each finding: **Blocker**, **Major** or **Minor**, then \`file:line\` in backticks, what is wrong, why, and the task text you would post. Most severe first. Write "None" if there are none.

## Checked and fine
What you looked at and found correct.

## Sources

Mark each claim *(know)*, *(think)* or *(guess)*.`,
      },
    ],
  },
  {
    id: 'bug',
    name: 'Investigate a failing build',
    description: 'Why a build or test failed, where in the code, and a fix.',
    inputLabel: 'Failing build',
    inputPlaceholder: 'A GitHub Actions run, a CI build link, a test name, or a ticket',
    ticketInput: false,
    fileSuffix: 'investigation',
    builtIn: true,
    needs: 'gh for GitHub Actions; for another CI server, its read tools allowed in Settings',
    steps: [
      {
        id: 'log',
        title: 'Log',
        description: 'What failed, and the first error',
        prompt: `Investigate why this failed: {input}. Read-only: start no build, change no file.

If it is a GitHub Actions run, read it with the GitHub CLI (\`gh run view <url> --log-failed\`, \`gh run view <url>\`); if it is a build on another CI server (Jenkins, GitLab, ...), read the build, its log and its test results with the MCP tools you have for it; if it names a ticket, read the ticket with the Atlassian tools. {note}

Find the first real error (not the follow-on noise) and quote it exactly, with the test or task that failed and since when it fails if you can tell.`,
      },
      {
        id: 'cause',
        title: 'Cause',
        description: 'Where it comes from, and since when',
        prompt: `Now find the cause in the code of {folder}: the code the error points at, its callers, and the recent commits that touched it (git log, git blame). Tell a cause you verified from one you suspect.`,
      },
      {
        id: 'diagnosis',
        title: 'Diagnosis',
        description: 'Cause and fix, as Markdown',
        prompt: `Write the diagnosis as Markdown and nothing else.

# Failure: <what failed>

## In short
## The error
The first real error, quoted.
## Cause
With \`file:line\` references in backticks and the commit that introduced it, if found.
## Fix
Numbered steps, and how to prove the fix.
## Sources

Mark each claim *(know)*, *(think)* or *(guess)*.`,
      },
    ],
  },
];
