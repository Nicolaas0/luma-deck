// The end of first-run setup, and of "Run setup again" (design/onboarding-2026-11-22/spec.md, finish): the name, the
// look, the folder's project and the preset's team and crew models. Everything is checked before the first write,
// and settings, with `onboarded: true`, are written last.
import path from 'node:path';
import { TEAM_PRESETS, planPreset } from './classes.js';
import { newProject, projectForFolder } from './projects.js';
import { isFolder } from './foldercard.js';

// electron/logo.cjs has the same ids (it cannot be imported here: it needs Electron).
export const LOGOS = ['sudut', 'senja', 'laut', 'neon', 'pastel', 'a', 'b', 'c', 'klasik'];
const NAME_MAX = 40;

// Where the folder dialog opens. During setup no folder is chosen yet (defaultCwd is only a guess): the user's home.
export const pickStart = (settings, start, home) => start || (settings.onboarded === false ? home : settings.defaultCwd);

export const cleanUserName = (v) => (typeof v === 'string' ? v : '').trim().slice(0, NAME_MAX).trim();
const absent = (v) => v === undefined || v === null || v === '';

function readChoices(body, first) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Setup sent nothing to save.');
  const look = {};
  if (body.name !== undefined) {
    if (body.name !== null && typeof body.name !== 'string') throw new Error('The name must be text.');
    look.userName = cleanUserName(body.name);
  }
  if (!absent(body.logo)) {
    if (!LOGOS.includes(body.logo)) throw new Error('Pick one of the logos.');
    look.logo = body.logo;
  }
  if (body.accent !== undefined) {
    const follow = body.accent === null || body.accent === ''; // follow the theme
    if (!follow && !(typeof body.accent === 'string' && /^#[0-9a-f]{6}$/i.test(body.accent))) throw new Error('Pick an accent colour.');
    look.accent = follow ? null : body.accent.toLowerCase();
  }
  let cwd = '';
  if (!absent(body.cwd)) {
    const given = typeof body.cwd === 'string' ? body.cwd.trim() : '';
    if (!given || /[\r\n\0]/.test(given) || !path.isAbsolute(given)) throw new Error('Choose a folder with its full path.');
    cwd = path.resolve(given);
    if (!isFolder(cwd)) throw new Error('That folder was not found. Choose it again.');
  } else if (first) throw new Error('Choose a project folder first.');
  let preset = null;
  if (!absent(body.preset)) {
    preset = TEAM_PRESETS.find((p) => p.id === body.preset);
    if (!preset) throw new Error('Pick one of the team presets.');
  } else if (first) throw new Error('Pick a team first.');
  return { look, cwd, preset };
}

const saving = new WeakSet();

export async function finishOnboarding(deps, body) {
  if (saving.has(deps.store)) throw new Error('Setup is already being saved.');
  saving.add(deps.store);
  try { return await finish(deps, body); } finally { saving.delete(deps.store); }
}

async function finish({ store, claude, gemini }, body) {
  const wasConnected = claude.public().connected;
  const [c, g] = await Promise.all([claude.check(), gemini.check()]);
  // A check that failed is not a sign-out: moving the whole crew to Gemini on one would surprise.
  if (!c.connected && c.error && wasConnected) throw new Error('Claude could not be checked just now, so nothing was saved. Try again.');
  const geminiReady = !!(g.connected && g.installed && g.supported && g.models.length);
  if (!c.connected && !geminiReady) throw new Error('Connect Claude or Antigravity first. Neither is connected on this computer.');
  const first = store.settings.onboarded !== true;
  const { look, cwd, preset } = readChoices(body, first);

  const next = {}; // the lists that change, in the order they are written
  const settings = { ...look };
  if (first && settings.userName === undefined) settings.userName = cleanUserName(store.settings.userName);
  // A re-run that still follows the theme must not add `accent: null` to settings that never had one.
  if (!first && settings.accent === null && !store.settings.accent) delete settings.accent;
  if (preset) {
    const plan = planPreset({
      preset, first, classes: store.classes, nakama: store.nakama, teams: store.teams,
      geminiModels: c.connected ? null : g.models.map((m) => m.id),
    });
    for (const name of ['classes', 'nakama', 'teams']) if (plan[name] !== store[name]) next[name] = plan[name];
    Object.assign(settings, { lastRunBy: 'team', lastTeamId: plan.teamId });
  }
  if (cwd) {
    let project = projectForFolder(store.projects, cwd);
    if (!project) {
      project = newProject(store.projects, { name: path.basename(cwd) || cwd, cwd });
      next.projects = [...store.projects, project];
    }
    Object.assign(settings, { defaultCwd: cwd, lastProjectId: project.id });
  }
  settings.onboarded = true;
  await commit(store, next, settings);
  return { settings: store.settings, classes: store.classes, nakama: store.nakama, teams: store.teams, projects: store.projects };
}

async function commit(store, next, settings) {
  const names = Object.keys(next);
  const before = Object.fromEntries(names.map((name) => [name, store[name]]));
  const kept = { ...store.settings };
  let settingsTouched = false;
  try {
    for (const name of names) store[name] = next[name];
    for (const name of names) await store.saveNow(name);
    settingsTouched = true;
    Object.assign(store.settings, settings);
    await store.saveNow('settings');
  } catch (e) {
    for (const name of names) { store[name] = before[name]; store.save(name); }
    if (settingsTouched) {
      for (const k of Object.keys(settings)) {
        if (k in kept) store.settings[k] = kept[k];
        else delete store.settings[k];
      }
      store.save('settings');
    }
    store.serverLog(`setup could not be saved: ${e.code || e.name || 'error'}`);
    throw new Error('Setup could not be saved. Your choices are still here, try again.');
  }
  for (const name of names) store.emit(name, store[name]);
  store.emit('settings', store.settings);
}
