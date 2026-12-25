// The only thing the page gets from the desktop app: a flag that it runs in the app window (so it
// draws its own title bar), a way to tell the window its theme (so the window buttons match), the logo
// picked in Settings (window, tray and shortcut icons follow it) and the Restart button's app level
// (relaunch the window after a change in electron/).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumaShell', {
  app: true,
  setTheme: (theme, color, symbolColor) => ipcRenderer.send('luma:theme', theme === 'dark' ? 'dark' : 'light', color, symbolColor), // color / symbolColor: the bar and its window-button symbols as #rrggbb
  setLogo: (id) => ipcRenderer.send('luma:logo', String(id)), // a logo id from S.settings.logo; main checks it against its list
  restartApp:() => ipcRenderer.send('luma:restart-app'),
  showWindow: () => ipcRenderer.send('luma:show'), // a clicked notification brings the (maybe hidden, maybe minimised) window forward
});
