# Windows port

Wranglr was built on macOS. This page lists what already runs on Windows and what is left, so the
port can continue on a Windows machine. Nothing here may change the macOS behaviour: every Windows
branch sits behind `process.platform === 'win32'`.

## Build and run

```powershell
npm install
npm start            # build and run from the checkout
npm run typecheck
npm run dist:win     # package into release\win-unpacked\Wranglr.exe
```

`@lydell/node-pty` ships prebuilt Windows binaries (ConPTY), so no compiler is needed.

## Done (written on macOS, not yet run on Windows)

| Part | Where | What it does on Windows |
|------|-------|-------------------------|
| Terminal shell | `src/main/terminals.ts` `start()` | Opens `powershell.exe -NoLogo`; an autorun command runs with `-NoExit -Command`, so the shell stays after it. |
| PATH | `src/main/terminals.ts` `childEnv()` | Keeps the inherited PATH (the macOS Homebrew folders are added only on macOS). |
| Finding `claude` | `src/main/plans.ts` `findClaude()` | `where claude`, first line. |
| Tokens from the environment | `src/main/work.ts` `readShellTokens()` | Reads `JIRA_API_TOKEN` / `ATLASSIAN_API_TOKEN` / `BITBUCKET_API_TOKEN` from the process environment, the email from `git config --global user.email`. |
| Tokens typed in Settings | `src/main/work.ts` `SafeStorageSecrets` | Encrypted with Electron's `safeStorage` (DPAPI, bound to the Windows user) in `tokens.json` in the app's data folder. |
| Opening a file reference | `src/main/main.ts` `openInIde` | The system's default app (finding the running IntelliJ is macOS only). |
| Notification settings link | `src/main/main.ts` `openExternal` | `ms-settings:notifications`. |
| Toast notifications | `src/main/main.ts` `app.whenReady` | `app.setAppUserModelId('dev.local.wranglr')`. |
| Package | `package.json` `dist:win`, `build.win` | An unpacked folder with `Wranglr.exe`, icon from `build/icon.png`. |

## Open, in a sensible order

1. **Hooks.** `src/main/hooks.ts` writes each hook as a POSIX shell command with `curl`. Check how
   Claude Code on Windows runs hook commands (Git Bash or `cmd`). If not through a POSIX shell,
   write the hook as a small Node script run by the app's own binary
   (`ELECTRON_RUN_AS_NODE=1 "<Wranglr.exe>" hook.js <event>`) that posts standard input to
   `RP_HOOK_URL`. Without hooks there is no working / needs you / done state.
2. **PowerShell integration.** The zsh `ZDOTDIR` wrapper (`src/main/terminals.ts`, `ZSH_FILES`)
   does three things a PowerShell script must do too: define a `claude` function that adds
   `--settings <hooks file>` (so a Claude typed by hand is tracked), run `WRANGLR_AUTORUN` before
   the first prompt, and report the current folder (OSC 7 from the `prompt` function). Start it
   with `-NoExit -Command ". '<wranglr.ps1>'"` and keep the user's own profile running.
3. **Title detection.** The interrupt detection reads Claude's terminal title (`✳` when idle, a
   spinner while working). Check that ConPTY passes the OSC title sequences through unchanged.
4. **Transcript paths.** `src/main/conversations.ts` finds a session's transcript in
   `~/.claude/projects/<folder name>`; check how Claude Code turns `C:\Users\...` into that folder
   name on Windows.
5. **Worktree following.** `src/main/main.ts` (`toolFolders`, `usesItsFolder`) parses `cd`,
   `pushd`, `git -C` and file paths with POSIX separators; add backslash paths and drive letters.
6. **Shortcuts.** `src/renderer/App.tsx` and `src/renderer/Terminal.tsx` listen for `metaKey`
   (Cmd). On Windows decide which Ctrl shortcuts the app takes without stealing the shell's own
   (Ctrl+C, Ctrl+R, Ctrl+P …), and update the labels (`⌘K` and the like).
7. **Badge.** The Dock badge and bounce (`app.dock`) do nothing on Windows; a taskbar overlay icon
   (`win.setOverlayIcon`) or `win.flashFrame` would show waiting sessions.
8. **IntelliJ.** Find a running `idea64.exe` and open the file at its line (`--line N`).
9. **End-to-end test.** `e2e/run.mjs` types zsh commands into the terminals (`printf`, `curl`,
   `sleep`); a Windows run needs PowerShell equivalents or a POSIX shell for those lines.
10. **Text.** The window says "Mac" in a few places (notifications help, the first-start
    notification); make it neutral or platform-specific.
