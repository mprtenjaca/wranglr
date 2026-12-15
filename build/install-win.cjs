// Windows: copies the packaged app (release\win-unpacked, from `npm run dist:win`) to
// %LOCALAPPDATA%\Programs\Wranglr and starts it. The app adds its Start menu shortcut itself on
// start (it carries the app id Windows needs for notifications).
//
//   npm run install-app:win
//
// Windows locks the files of a running program, so a running Wranglr is asked to close first.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'win32') {
  console.error('This installs the Windows build; on macOS run npm run install-app.');
  process.exit(1);
}
const from = path.join(__dirname, '..', 'release', 'win-unpacked');
const to = path.join(process.env.LOCALAPPDATA, 'Programs', 'Wranglr');
if (!fs.existsSync(path.join(from, 'Wranglr.exe'))) {
  console.error('No release\\win-unpacked\\Wranglr.exe: run npm run dist:win first.');
  process.exit(1);
}
const running = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Wranglr.exe', '/NH'], { encoding: 'utf8' });
if (/Wranglr\.exe/i.test(running)) {
  console.error('Wranglr is running. Quit it (its sessions come back on the next start), then run this again.');
  process.exit(1);
}
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(path.dirname(to), { recursive: true });
fs.cpSync(from, to, { recursive: true });
console.log(`Installed to ${to}`);
spawn(path.join(to, 'Wranglr.exe'), [], { detached: true, stdio: 'ignore' }).unref();
