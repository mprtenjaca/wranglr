# 003 - Jira and Bitbucket in the main process, tokens in the login keychain

Date: 2026-12-01

## Context

The Dashboard and the toolbar show the user's Jira tickets (Ready and In Progress) and their pull
requests (their own and those to review), notify on changes, and post overviews to Jira. Claude
reaches Jira through the claude.ai Atlassian connector (OAuth), which another app cannot borrow, so
Wranglr needs its own credentials.

## Decision

- **Main process only**: Jira Cloud (`POST /rest/api/3/search/jql`, `assignee = currentUser() AND
  status in ("Ready", "In Progress")`) and Bitbucket Data Center (`/rest/api/1.0/dashboard/pull-requests`
  for AUTHOR and REVIEWER, `/rest/build-status/1.0/commits/<sha>` per PR, the user from the
  `X-AUSERNAME` header). Loaded every 5 minutes, on window focus when older than 2 minutes, when the
  VPN comes back, and on demand. The tokens never reach the window.
- **Jira auth is checked on `/myself` first**, on the site and then through
  `api.atlassian.com/ex/jira/<cloudId>` (a token with scopes only works there): a refused token makes
  `/search/jql` answer 200 with no issues, as for an anonymous visitor, which looked like "nothing
  assigned". For a scoped token without `read:jira-user`, the search through the gateway is the check.
- **Tokens typed in Settings are login-keychain items** ("Wranglr jira token") written with
  `/usr/bin/security -i` (the token on stdin, never in argv) and read back to verify. A token
  exported in the shell setup is used when none is stored; it is read once from `zsh -ilc` behind a
  marker, because the user exports `BITBUCKET_API_TOKEN` in `~/.zshrc`, which a login shell alone
  does not read.
- **Off the VPN** Bitbucket does not answer: shown as "offline (VPN)" in grey with the last lists
  kept, retried once after 3 s, and reloaded when the VPN check sees the connection come back.
- **PR notifications** come from diffing two loads: build failed or green again, approvals, changes
  requested, new tasks, a conflict, a new PR to review; the first load after start says nothing.
  Jenkins is not polled: its result already reaches Bitbucket's build status.

## Rejected

- **Electron safeStorage** for the tokens: its key is bound to the code signature, and every ad-hoc
  signed `npm run install-app` changes it, so the token became unreadable after a reinstall and
  macOS asked for the keychain password.
- **Borrowing the Claude connector**, or running `claude -p` against the Atlassian MCP for the
  ticket list: it costs tokens and takes 20 to 60 s per refresh.
- **A Jenkins integration** for build notifications: the same signal is in Bitbucket.
- **Tokens in `~/.zshrc`** as the recommended place: plain text in every process started from a
  terminal; Settings is offered first.

## Consequences

- Off the VPN, the PR lists are stale but kept; the footer says so.
- Posting to Jira needs a token that may write comments (`write:jira-work` for a scoped one); a
  read-only token gets a clear refusal, not a silent failure.
