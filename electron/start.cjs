// npm run app / npm run shortcut: start Electron on this folder. ELECTRON_RUN_AS_NODE is dropped
// first, because terminals inside VS Code (and other Electron apps) carry it, and with it Electron
// would run main.cjs as plain Node. The app is left running on its own; shortcut runs are waited for.
const { spawn } = require('node:child_process');
const path = require('node:path');

const electron = require('electron'); // in Node this is the path to electron.exe
const args = [path.resolve(__dirname, '..'), ...process.argv.slice(2)];
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const once = args.some((a) => a.endsWith('-shortcuts'));
const child = spawn(electron, args, { env, stdio: once ? 'inherit' : 'ignore', detached: !once, windowsHide: false });
if (once) child.on('exit', (code) => process.exit(code ?? 0));
else child.unref();
