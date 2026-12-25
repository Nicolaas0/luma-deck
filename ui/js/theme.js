// ---- theme: the one authored moment ---------------------------------------------------
// Ten palettes, five dark and five light. data-theme is the mode (light | dark) so every dark rule keeps working;
// data-palette repaints the tokens (style.css section 2b). The reference world is light; dark is a choice, never inherited from the system.
// sw = swatch colours for the Settings picker (bg, surface, accent, text); bar/sym = the title bar and its window-button symbols (the --stage colour;
// Luma's bar is the page colour, style.css section 30).
const THEMES = [
  { id: 'luma-dark', name: 'Luma', mode: 'dark', sw: { bg: '#09090b', surface: '#18181b', accent: '#fafafa', text: '#fafafa' }, bar: '#09090b', sym: '#d4d4d8' },
  { id: 'dope', name: 'Dope black', mode: 'dark', sw: { bg: '#000000', surface: '#141414', accent: '#cdfe00', text: '#ffffff' }, bar: '#000000', sym: '#e6e7e8' },
  { id: 'discord', name: 'Discord', mode: 'dark', sw: { bg: '#313338', surface: '#2b2d31', accent: '#5865f2', text: '#dbdee1' }, bar: '#1e1f22', sym: '#dbdee1' },
  { id: 'spotify', name: 'Spotify', mode: 'dark', sw: { bg: '#121212', surface: '#181818', accent: '#1db954', text: '#ffffff' }, bar: '#000000', sym: '#e6e7e8' },
  { id: 'one-dark', name: 'One Dark Pro', mode: 'dark', sw: { bg: '#282c34', surface: '#21252b', accent: '#61afef', text: '#abb2bf' }, bar: '#21252b', sym: '#abb2bf' },
  { id: 'luma-light', name: 'Luma', mode: 'light', sw: { bg: '#ffffff', surface: '#f4f4f5', accent: '#18181b', text: '#09090b' }, bar: '#ffffff', sym: '#3f3f46' },
  { id: 'github-light', name: 'GitHub Light', mode: 'light', sw: { bg: '#ffffff', surface: '#f6f8fa', accent: '#0969da', text: '#1f2328' }, bar: '#24292f', sym: '#e6e7e8' },
  { id: 'one-light', name: 'One Light', mode: 'light', sw: { bg: '#fafafa', surface: '#f0f0f0', accent: '#3a6fe0', text: '#383a42' }, bar: '#383a42', sym: '#e6e7e8' },
  { id: 'solarized-light', name: 'Solarized Light', mode: 'light', sw: { bg: '#fdf6e3', surface: '#eee8d5', accent: '#1d78b8', text: '#586e75' }, bar: '#073642', sym: '#eee8d5' },
  { id: 'latte', name: 'Catppuccin Latte', mode: 'light', sw: { bg: '#eff1f5', surface: '#e6e9ef', accent: '#8839ef', text: '#4c4f69' }, bar: '#4c4f69', sym: '#eff1f5' },
];
const themeById = (id) => THEMES.find((t) => t.id === id);
function currentTheme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'; }
function currentPalette() { return themeById(document.documentElement.dataset.palette)?.id || (currentTheme() === 'dark' ? 'luma-dark' : 'luma-light'); }
function lastPalette(mode) {
  let id = null; try { id = localStorage.getItem('ac-last-' + mode); } catch {}
  const t = themeById(id);
  return t && t.mode === mode ? t.id : (mode === 'dark' ? 'luma-dark' : 'luma-light');
}
function tellShell(mode) { const t = themeById(currentPalette()); window.lumaShell?.setTheme(mode, t.bar, t.sym); }
function renderThemeBtn() {
  const b = $('#btn-theme'); const t = currentTheme();
  b.innerHTML = ico(t === 'dark' ? 'sun' : 'moon');
  b.title = t === 'dark' ? 'Switch to light' : 'Switch to dark';
  b.setAttribute('aria-label', b.title);
}
function setPalette(id, ev) {
  const p = themeById(id); if (!p) return;
  const apply = () => {
    const root = document.documentElement; root.dataset.palette = p.id; root.dataset.theme = p.mode;
    try { localStorage.setItem('ac-palette', p.id); localStorage.setItem('ac-theme', p.mode); localStorage.setItem('ac-last-' + p.mode, p.id); } catch {}
    renderThemeBtn(); tellShell(p.mode); applyBrand(); // ui/settings.js: the accent's focus colour and the favicon follow the theme
  };
  if (reduced()) return apply();
  if (!document.startViewTransition) {
    document.documentElement.classList.add('theme-fade'); apply();
    setTimeout(() => document.documentElement.classList.remove('theme-fade'), 400);
    return;
  }
  const x = ev?.clientX ?? innerWidth / 2, y = ev?.clientY ?? innerHeight / 2;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const vt = document.startViewTransition(apply);
  vt.ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r + 140}px at ${x}px ${y}px)`] },
    { duration: 720, easing: 'cubic-bezier(.22,1,.36,1)', pseudoElement: '::view-transition-new(root)' },
  )).catch(() => {});
}
// The sun / moon button: flip to the palette last used in the other mode.
function setTheme(next, ev) { setPalette(lastPalette(next === 'dark' ? 'dark' : 'light'), ev); }

