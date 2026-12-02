// Renders the app icon to build/icon.png (1024 px) with Electron itself; `npm run icon` then makes the .icns.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2a2a2a"/>
      <stop offset="1" stop-color="#0e0e0e"/>
    </linearGradient>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#bg)"/>
  <rect x="100.5" y="100.5" width="823" height="823" rx="185.5" fill="none" stroke="#3a3a3a" stroke-width="3"/>
  <path d="M210 360 C 244 330, 284 338, 302 396 L 394 680 C 404 712, 434 712, 446 680 L 514 480 L 582 680 C 594 712, 624 712, 634 680 L 726 396 C 744 344, 778 314, 818 306"
        fill="none" stroke="#f5f5f5" stroke-width="60" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="818" cy="306" r="48" fill="#fbbf24"/>
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html,<html><body style="margin:0;background:transparent">${encodeURIComponent(svg)}</body></html>`);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  fs.writeFileSync(path.join(__dirname, 'icon.png'), image.resize({ width: 1024, height: 1024 }).toPNG());
  app.quit();
});
