# 005 - Optional connectors, GitHub through gh, and nothing company-specific in the repository

Date: 2026-12-02

## Context

Wranglr began as a tool for one workplace: a Jira site and a Bitbucket URL as defaults, the names of
that workplace's MCP tools in the Plans allow list, its skills in the toolbar menus. The user wants
it as their own project on a personal GitHub, usable privately and at work, so the repository must
hold nothing of an employer, and a private user (who has GitHub, not Bitbucket) must not see half
the app as "not connected".

## Decision

- **Defaults are empty.** Jira site and Bitbucket URL start empty; examples use `PROJ-123` and
  `example.com`.
- **What differs per workplace is a setting, not code**: `planTools` (extra read-only MCP tools a
  pipeline run may use) and `menuSkills` (the skills under the Tickets and PRs menus). A workplace's
  values live in that user's `state.json`.
- **GitHub through the `gh` CLI** (`src/main/github.ts`): `gh search prs` for authored and
  review-requested pull requests, one `gh pr view` each for reviews, checks and conflicts. Its pull
  requests join Bitbucket's in one list. Switched on in Settings; no token is stored.
- **A connector that is not set up is hidden**: no toolbar menu, no dashboard card. Under the cards
  the dashboard offers to connect what is missing; the offer is gone once connected.
- **Pipelines** may run the reading subcommands of `gh` (`pr view/diff/checks/list`,
  `issue view/list`, `run view/list`, `repo view`, `search`) and each built-in one says what it
  needs (`needs`).
- **File references** in an overview: a common source extension, or any extension followed by a
  line (`name.ext:42`).
- **The end-to-end test brings its own world**: its own skill (`RP_EXTRA_SKILLS`), a fake `gh`
  (`RP_GH_BIN`), and the VPN trigger check only when `E2E_VPN_HOST` is given.
- **Commits** use the user's personal address (repo-local `user.email`). Machine- and
  employer-specific notes go in the gitignored `CLAUDE.local.md`.
- The Stack menu was removed: it only listed a few skills, which the palette already offers.

## Rejected

- **A GitHub token typed into Settings and the REST API**, as for Bitbucket: `gh` already holds a
  login, covers private repositories, and leaves nothing to store or leak.
- **`gh api` in the pipeline allow list**: it can also write, and a run must stay read-only.
- **Cards that say "Not connected"** (the earlier behaviour): a private user saw three of them and
  two toolbar menus that did nothing.
- **A migration that fills `planTools` and `menuSkills` with the old names**: it would keep those
  names in the code. They were written once into the user's own `state.json` instead.
- **A fixed list of file extensions that included one product's own file types**: replaced by the
  rule above, which still links such files when the overview gives a line.

## Consequences

- Before every push the staged changes are scanned for employer names, internal hosts, ticket keys
  and colleagues' names; the scan is only as good as its word list (a list of file extensions was
  found late).
- The GitHub connector was run only against the fake `gh` of the e2e, not yet against real GitHub.
- A built-in pipeline the user already stored keeps its old prompt text; the new GitHub wording
  arrives with "Reset".
- The first commits (before the file-reference rule) still contain that extension list in history.
