// npm run update: the footer's Update button from a terminal, also when Luma is closed or does not open.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Updater } from '../server/updater.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 4310;
const DATA_DIR = process.env.AGENT_CONSOLE_DATA || path.join(ROOT, 'data');
const SAY = { download: 'Downloading the new version…', install: 'Installing packages, this can take some minutes…', test: 'Testing the new version…' };

const u = new Updater(ROOT, { port: PORT, log: () => {} });
u.on('change', (s) => { if (SAY[s.phase]) console.log(SAY[s.phase]); });
try {
  // Luma is open: it may be preparing the same update, and closing it is a choice for its own window, where the sessions show.
  const open = await fetch(`http://127.0.0.1:${PORT}/api/state`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
  if (open) throw new Error('Luma is open. Use the Update button at the bottom right, or quit Luma from its tray icon and run this again.');
  let s = await u.check();
  if (s.reason) throw new Error(s.reason);
  if (!s.available) console.log(`Luma ${s.version} is up to date.`);
  else {
    console.log(`Luma ${s.version} -> ${s.latest}`);
    s = await u.prepare();
    if (s.error) throw new Error(s.error);
    await u.apply({ app: true, dataDir: DATA_DIR });
    console.log('Luma opens by itself in a moment. If it does not, see data\\update\\update.log.');
  }
} catch (e) {
  console.error(`Not updated: ${e.message}`);
  process.exitCode = 1;
}
