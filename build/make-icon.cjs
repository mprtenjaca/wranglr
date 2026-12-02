// Renders the app icon to build/icon.png (1024 px) with Electron itself; `npm run icon` then makes
// the .icns and the small logo the window shows (src/renderer/logo.png).
//
// The artwork is build/source/icon-1254.png: a rounded dark tile that fills its canvas (a W whose
// top strokes are a longhorn's horns). It came with a black surround, which was cut away so the
// corners are transparent. A macOS icon keeps a margin,
// so the tile is drawn 824 px wide in the middle of the 1024 px canvas. No edge is added around it:
// the user chose the artwork without a light rim.
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const art = path.join(__dirname, 'source', 'icon-1254.png');
const data = `data:image/png;base64,${fs.readFileSync(art).toString('base64')}`;
const html = `<html><body style="margin:0;background:transparent">
<div style="position:relative;width:1024px;height:1024px">
  <img src="${data}" style="position:absolute;left:100px;top:100px;width:824px;height:824px">
</div></body></html>`;

app.whenReady().then(async () => {
  // The page goes through a file: a data: URL of this size is refused as a page address.
  const page = path.join(os.tmpdir(), `wranglr-icon-${process.pid}.html`);
  fs.writeFileSync(page, html);
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await win.loadFile(page);
  await new Promise((r) => setTimeout(r, 500));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  fs.writeFileSync(path.join(__dirname, 'icon.png'), image.resize({ width: 1024, height: 1024 }).toPNG());
  fs.rmSync(page, { force: true });
  // The logo inside the window: the tile without the margin, small.
  const logo = nativeImage.createFromPath(art).resize({ width: 192, height: 192, quality: 'best' });
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'renderer', 'logo.png'), logo.toPNG());
  app.quit();
});
