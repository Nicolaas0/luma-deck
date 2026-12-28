// ---- download: files of the computer Luma runs on, saved on the one you hold ----------------
// Away: Luma is opened from another device (a server, through Tailscale). Open, VS Code and Explorer would act on the
// server's own screen there, so Download takes their place. A folder comes as a .zip (server/download.js).
const AWAY = !/^(localhost|127\.0\.0\.1)$/i.test(location.hostname);
const DL_FOLDER = 'Download with its folder (.zip)';
function saveUrl(url, name) {
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}
// withFolder, for an HTML page: its whole folder and the files it loads, so that it still works on this device.
async function download(p, cwd = '', withFolder = false) {
  const url = `/api/download?path=${encodeURIComponent(p)}${cwd ? `&cwd=${encodeURIComponent(cwd)}` : ''}${withFolder ? '&folder=1' : ''}`;
  let r;
  try { r = await api('GET', `${url}&check=1`); } catch (e) { return toast(e.message === 'not found' ? 'Restart Luma once to use Download' : `Could not download it: ${e.message}`, true); }
  saveUrl(url, r.name);
  toast(`Downloading ${r.name}, ${r.files ? `${r.files.toLocaleString()} file${r.files === 1 ? '' : 's'}, ${refBytes(r.bytes)} before zipping` : refBytes(r.bytes)}${r.skipped?.length ? `. Left out: ${r.skipped.join(', ')}` : ''}`);
}
// The Download rows of a menu for one path.
const dlItems = (p, dir) => [
  { icon: 'download', label: dir ? 'Download as .zip' : 'Download', run: () => download(p) },
  !dir && HTML_EXT.test(p) && { icon: 'folder', label: DL_FOLDER, run: () => download(p, '', true) },
].filter(Boolean);
