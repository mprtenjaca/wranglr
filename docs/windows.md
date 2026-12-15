# Windows port

Wranglr was built on macOS and runs on Windows too. Nothing here changes the macOS behaviour:
every Windows branch sits behind `process.platform === 'win32'` (or `isWindows` in the window).

## Build, test and install

```powershell
npm install
npm start                # build and run from the checkout
npm run typecheck
npm run e2e:win          # Windows smoke test: real app, PowerShell, real Claude sessions (a few tokens)
npm run dist:win         # package into release\win-unpacked\Wranglr.exe
npm run install-app:win  # package, copy to %LOCALAPPDATA%\Programs\Wranglr and start it
```

`@lydell/node-pty` ships prebuilt Windows binaries (ConPTY), so no compiler is needed. Claude Code
on Windows needs Git for Windows (it runs its Bash tool and its hooks in Git Bash), and so does
Wranglr's hook command.

## How it works on Windows (run and checked on Windows 11, 2026-12-07)

| Part | Where | On Windows |
|------|-------|------------|
| Terminal shell | `terminals.ts` `start()`, `powerShell()` | PowerShell 7 (`pwsh.exe`) when installed, else Windows PowerShell, with the user's profile. The integration runs as `-NoExit -EncodedCommand` (not a script file, so the execution policy does not block it). |
| Shell integration | `terminals.ts` `POWERSHELL_INTEGRATION` | Defines a `claude` function adding `--settings <hooks file>` (a Claude typed by hand is tracked), runs `WRANGLR_AUTORUN` before the first prompt, sets UTF-8 output. |
| Claude started by the app | `main.ts` `claudeCommand()`, `terminals.ts` `psQuote()` | `& (Get-Command claude -CommandType Application,ExternalScript …).Source --settings '…' …`. Windows PowerShell 5.1 drops the double quotes inside arguments to programs, so `psQuote` escapes them for it; a prompt with `"`, `'`, spaces and new lines reaches Claude intact. |
| Hooks | `hooks.ts` (unchanged) | Claude Code runs hook commands in Git Bash, so the `curl` command works as on macOS. |
| Title detection | `terminals.ts` | ConPTY passes Claude's OSC titles (`✳` when idle) through unchanged. |
| Worktree following | `main.ts` `fromBashPath()`, `usesItsFolder()` | Git Bash paths (`/c/Users/…`) become `C:/Users/…`; `curl.exe` counts as `curl`. |
| Conversation search | `conversations.ts` `filesWith()`, `matchingLines()` | Windows has no `grep`: the transcripts are read in Node (same matches, plain text, case-insensitive). |
| Finding `claude` | `plans.ts` `findClaude()` | `where claude`, a `.exe` first (Node cannot start the npm install's `claude.cmd` without a shell). |
| Child processes | every `execFile`/`spawn` | `windowsHide: true`, so `git`, `gh` and `claude` do not flash console windows. |
| Window | `main.ts` `createWindow()`, `styles.css` | The toolbar is the title bar; Windows draws minimise/maximise/close over its right end (`titleBarOverlay`, coloured per theme through `setChromeTheme`). No menu bar: its accelerators would take Ctrl+R, Ctrl+W, Ctrl+C from the terminals. |
| Shortcuts | `renderer/platform.ts` | `Ctrl+Shift+<key>` for every ⌘ shortcut (K, N, T, J, P, B, `,`, 1–9), as Windows Terminal does; plain Ctrl keys stay with the shell and Claude. Labels follow (`kbd()`). |
| Copy and paste | `Terminal.tsx` `windowsClipboardKey()` | Ctrl+C copies when text is selected (else interrupts), Ctrl+Shift+C copies, Ctrl+V and Ctrl+Shift+V paste, through the main process's clipboard. |
| Waiting sessions | `main.ts` `updateBadge()`, `signal()` | A taskbar overlay (amber dot, one pip per waiting session up to three) instead of the Dock badge; the taskbar button flashes instead of the Dock bounce. |
| Notifications | `main.ts` `ensureStartMenuShortcut()` | The installed app writes its Start menu shortcut with the app id (`dev.local.wranglr`); without it Windows shows no toasts. |
| IntelliJ | `main.ts` `findIdeaWindows()` | The running `idea64.exe` opens the file at its line; else the file is shown in its folder (opening it could run a script). |
| Tokens | `work.ts` | Environment variables and `git config`; typed tokens encrypted with `safeStorage` (DPAPI). |
| Text | renderer | "Explorer" and "this PC" instead of "Finder" and "this Mac". |

## Open

1. **Install over a running app.** Windows locks a running program's files, so
   `install-app:win` asks to quit Wranglr first; the "New version installed · Restart" flow of
   macOS does not apply.
2. **The full e2e.** `e2e/run.mjs` types zsh commands (`printf`, `curl`, `$((…))`); Windows has the
   shorter `e2e/win-smoke.mjs` for what differs. Porting the rest means PowerShell lines for those.
3. **Folder trust.** A folder Claude has not seen asks "Do you trust this folder?" in the terminal,
   as in any terminal; the smoke test answers it for its fixture.
4. **Findings of the code review of 2026-12-15.** Read from the code, not reproduced yet:
   - `conversations.ts` `describe()` skips a working folder written with backslashes, so Resume may
     miss sessions; the search for a path with backslashes may find nothing (JSON doubles them).
   - `conversations.ts` `matchingLines()`: an unreadable transcript may end the whole search.
   - `terminals.ts`: the `claude` wrapper drops piped input (`git diff | claude -p ...`).
   - `terminals.ts` `psQuote()`: PowerShell 7.0 to 7.2 pass quotes as 5.1 does, not as 7.3.
   - `terminals.ts`: terminals start with `-ExecutionPolicy Bypass`, wider than the integration needs.
   - `styles.css`: the toolbar may reach under the window buttons near 1150 px.
