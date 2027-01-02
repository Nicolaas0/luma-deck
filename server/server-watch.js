// The Server page (ui/js/server.js): one Linux server of the owner, watched over SSH from this computer, and a terminal in it.
//
// 1. Which server: a Host of ~/.ssh/config, picked by the owner in Settings > Your server (settings.serverHost). The address, the user and the
//    key stay in that file; Luma never asks for or stores a password, and never accepts a new host key by itself.
// 2. Watching: one quiet SSH connection stays open. A small read-only script (WATCH) runs at the other end and answers when
//    asked: every 3 s while the page is open, once a minute otherwise. What it notices (no answer, a restart nobody saw, a full
//    disk, a stopped service) becomes an alert, kept in data/server.json until the owner clears it.
// 3. The terminal: a second connection (`ssh -tt`), so the other end makes the terminal and nothing has to be built here. Its
//    size is set from the first connection. What is typed and shown is kept in memory only.
// 4. A Luma that runs on a server and is opened from other devices (LUMA_TAILSCALE_HOST) watches that server itself (local):
//    the same two scripts, run right here without ssh, with the rights of the user Luma runs as.
// 5. A command from a message can be put in the terminal (paste). It is never run: the owner reads it and presses Enter.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const LIVE_MS = 3000, IDLE_MS = 60_000, RETRY_MS = 15_000;
const ANSWER_MS = 20_000;   // no answer this long: the connection is dead
const DOWN_MS = 60_000;     // unreachable this long, and at least 3 times: it is an alert
const UNIT_MS = 30_000;     // a service that is down this long is an alert; a restart takes a second or two
const DISK_FULL = 90, DISK_FINE = 85;
const UNITS = ['luma', 'tailscaled']; // shown when the server has them
const LOCAL = 'This server'; // the name of the one server when Luma watches the computer it runs on
const KEEP = 256 * 1024;    // bytes of terminal output kept, for a page that comes back
const MAX_ALERTS = 20;
const HOST_RE = /^[\w][\w.@-]{0,99}$/, UNIT_RE = /^[\w][\w.@:-]{0,99}$/, TTY_RE = /^\/dev\/(pts\/\d+|tty\w+)$/;
// what ssh says when the server is there but does not let us in: waiting does not help, and it is not down
const REFUSED = /permission denied|host key verification failed|identification has changed|no such identity|bad configuration|unprotected private key|too many authentication/i;

// Reads one line per question from stdin and ends every answer with the marker. Reads only, except `s`: the terminal's size. `p`: what runs in the terminal.
// `w`: the projects and sessions of the Luma there, for an auto sync (server/sync-auto.js), packed; nothing when they are as in the stamp given.
const WATCH = (mark) => `export LC_ALL=C
printf 'host=%s\\nuser=%s\\n' "$(hostname)" "$(id -un)"
(. /etc/os-release && printf 'os=%s\\n' "$PRETTY_NAME") 2>/dev/null
printf 'cores=%s\\n' "$(nproc)"
command -v tailscale >/dev/null && printf 'serve=%s\\n' "$(timeout 5 tailscale serve status --json 2>/dev/null | tr -d ' \\t\\n')"
echo ${mark}
set -f
while IFS= read -r line; do
  set -- $line
  case "$1" in
  t) shift
    printf 'boot=%s\\n' "$(cat /proc/sys/kernel/random/boot_id)"
    printf 'up=%s\\n' "$(cat /proc/uptime)"
    printf 'cpu=%s\\n' "$(head -n 1 /proc/stat)"
    printf 'load=%s\\n' "$(cat /proc/loadavg)"
    grep -E '^(MemTotal|MemAvailable):' /proc/meminfo
    printf 'disk=%s\\n' "$(df -Pk / | tail -n 1)"
    [ -f /var/run/reboot-required ] && echo 'reboot=1'
    if command -v systemctl >/dev/null; then
      systemctl show -p Id,LoadState,ActiveState,ActiveEnterTimestampMonotonic "$@" 2>/dev/null
      systemctl list-units --failed --plain --no-legend --no-pager 2>/dev/null | head -n 5 | while read -r u rest; do printf 'failed=%s\\n' "$u"; done
    fi ;;
  l) journalctl -u "$2" -n 200 --no-pager -q -o short-unix 2>&1 ;;
  s) stty -F "$2" cols "$3" rows "$4" 2>&1 ;;
  w) d=$(systemctl show -p WorkingDirectory --value luma 2>/dev/null)/data
    now=$(stat -c %i:%Y:%s "$d/projects.json" "$d/sessions.json" 2>/dev/null | tr '\\n' ,)
    printf 'now=%s\\nstamp=%s\\n' "$(date +%s%3N)" "$now"
    [ "$now" = "$2" ] || { cat "$d/projects.json"; printf '\\0'; cat "$d/sessions.json"; } 2>/dev/null | gzip -1c | base64 -w 0
    echo ;;
  p) ps -o stat=,args= -t "\${2#/dev/}" 2>/dev/null ;;
  esac
  echo ${mark}
done
`;
const SHELL = (cols, rows) => `export TERM=xterm-256color
stty cols ${cols} rows ${rows} 2>/dev/null
printf '\\033]777;%s\\007' "$(tty)"
cd ~; exec "\${SHELL:-/bin/sh}" -l
`;
// One plain word list for the shell at the other end, so no quote has to survive two shells and Windows.
export const carry = (script) => `sh -c "$(echo ${Buffer.from(script).toString('base64')} | base64 -d)"`;

// A shell that waits for a command: "-bash", "/bin/bash -l", "sh". "bash x.sh" is a program that runs.
const PROMPT_RE = /^(-|\S*\/)?(ba|da|z|fi|k)?sh( -l)?$/;

// The command that opens a text file to fill in: nano, at the first name of a .env that has no value yet. -t: Ctrl+X saves and
// closes, without asking.
export function fillCommand(file) {
  let at = '';
  if (/(^|[\\/])\.env(\.[^\\/]+)?$|\.env$/i.test(file)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length && !at; i++) { const m = /^(\s*(?:export\s+)?[A-Za-z_][\w.-]*\s*=)\s*(""|'')?\s*$/.exec(lines[i]); if (m) at = `+${i + 1},${m[1].length + (m[2] ? 2 : 1)} `; }
  }
  return `nano -t ${at}${/^[\w./@:-]+$/.test(file) ? file : `'${file.replace(/'/g, "'\\''")}'`}`;
}

// Where the Luma on that server is opened from the owner's devices: what `tailscale serve` passes on to its port. '' when it does not.
// Another port: the one for HTML pages (server/page-view.js).
export function lumaAddress(json, port = 4310) {
  try {
    for (const [name, web] of Object.entries(JSON.parse(json).Web || {})) if (new RegExp(`^http://(127\\.0\\.0\\.1|localhost):${port}/?$`).test(web.Handlers?.['/']?.Proxy)) return `https://${name.replace(/:443$/, '')}`;
  } catch {}
  return '';
}

// The names in ~/.ssh/config that can be used as they are (no patterns). Not the ones for a Git service: there is no shell behind them.
const GIT_HOST = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|dev\.azure\.com|visualstudio\.com|sr\.ht)$/i;
export function sshHosts(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [], git = new Set();
  let block = []; // the names the lines below are for
  for (const line of text.split(/\r?\n/)) {
    const [, key, val] = /^\s*(host|match|hostname|user)[\s=]+(.+?)\s*$/i.exec(line) || [];
    if (!key) continue;
    if (/^match$/i.test(key)) block = [];
    else if (/^host$/i.test(key)) {
      block = val.split(/\s+/).filter((h) => HOST_RE.test(h));
      for (const h of block) { if (GIT_HOST.test(h)) git.add(h); if (!out.includes(h)) out.push(h); }
    } else if (/^user$/i.test(key) ? val === 'git' : GIT_HOST.test(val)) block.forEach((h) => git.add(h));
  }
  return out.filter((h) => !git.has(h));
}

// The lines of one `t` answer as numbers; `was` is the cpu line of the answer before it.
export function readSample(lines, was = null) {
  const v = {}, units = [], failed = [];
  let unit = null;
  for (const line of lines) {
    const m = /^(\w+)(?:=|:\s*)(.*)$/.exec(line); if (!m) continue;
    const [, k, val] = m;
    if (k === 'Id') units.push(unit = { name: val.replace(/\.service$/, '') });
    else if (unit && /^(LoadState|ActiveState|ActiveEnterTimestampMonotonic)$/.test(k)) unit[k] = val;
    else if (k === 'failed') failed.push(val.replace(/\.service$/, ''));
    else v[k] = val;
  }
  const cpu = (v.cpu || '').split(/\s+/).slice(1, 9).map(Number); // user nice system idle iowait irq softirq steal
  const all = cpu.reduce((a, b) => a + b, 0), idle = (cpu[3] || 0) + (cpu[4] || 0);
  const up = parseFloat(v.up), disk = (v.disk || '').split(/\s+/), total = Number(v.MemTotal?.split(' ')[0]) * 1024, free = Number(v.MemAvailable?.split(' ')[0]) * 1024;
  if (!v.boot || !(up >= 0) || !(total > 0)) throw new Error('The server answered, but not like a Linux server');
  // systemd leaves the properties of a unit in any order, so the unit is read whole before it is judged
  const seen = units.filter((u) => u.LoadState === 'loaded').map((u) => ({ name: u.name, state: u.ActiveState, up: u.ActiveState === 'active' ? Math.max(0, Math.round(up - Number(u.ActiveEnterTimestampMonotonic) / 1e6)) : 0 }));
  return {
    boot: v.boot, up: Math.round(up), load: parseFloat(v.load) || 0,
    cpu: was && all > was.all ? Math.min(100, Math.max(0, Math.round((1 - (idle - was.idle) / (all - was.all)) * 100))) : null,
    mem: { total, used: total - free }, disk: { total: Number(disk[1]) * 1024, used: Number(disk[2]) * 1024, pct: parseInt(disk[4], 10) || 0 },
    reboot: v.reboot === '1', units: [...seen, ...failed.filter((f) => !seen.some((u) => u.name === f)).map((name) => ({ name, state: 'failed', up: 0 }))],
    _cpu: { all, idle },
  };
}

// Is this computer on the internet at all? Opens a connection to two well-known addresses and sends nothing.
function online() {
  const one = (host) => new Promise((yes, no) => {
    const s = net.connect({ host, port: 443, timeout: 4000 }, () => { s.destroy(); yes(true); });
    s.on('timeout', () => { s.destroy(); no(new Error('timeout')); }); s.on('error', no);
  });
  return Promise.any([one('1.1.1.1'), one('8.8.8.8')]).catch(() => false);
}

function sshProgram() {
  const win = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return process.platform === 'win32' && fs.existsSync(win) ? win : 'ssh';
}

export class ServerWatch extends EventEmitter {
  // host: () => the picked name. fake: a script that plays ssh (tools/server-check.cjs), with its `config` beside it. times: for the check.
  // local: watch this computer instead, without ssh.
  constructor(dataDir, { host, local = false, fake = '', times = {}, isOnline = online } = {}) {
    super();
    this.file = path.join(dataDir, 'server.json');
    this.pick = host; this.local = local; this.fake = fake; this.isOnline = isOnline;
    this.ms = { live: LIVE_MS, idle: IDLE_MS, retry: RETRY_MS, answer: ANSWER_MS, down: DOWN_MS, unit: UNIT_MS, ...times };
    this.config = fake ? path.join(path.dirname(fake), 'config') : path.join(os.homedir(), '.ssh', 'config');
    try { this.kept = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.kept = {}; }
    this.viewers = new Set();
    this.term = null; this.closed = false;
    this.reset();
  }

  reset() {
    this.phase = 'connecting'; this.error = ''; this.sample = null; this.about = null; this.was = null;
    this.fails = 0; this.failedAt = 0; this.unitDown = {};
  }
  hosts() { return this.local ? [LOCAL] : sshHosts(this.config); }
  get host() { if (this.local) return LOCAL; const h = this.pick(); return h && this.hosts().includes(h) ? h : ''; }

  start() { this.check(); }
  stop() {
    this.closed = true; clearTimeout(this.timer);
    this.drop(); this.closeTerm();
  }
  // Another server was picked, or none.
  changed() {
    this.drop(); this.closeTerm(); this.term = null; this.reset();
    this.tell(); this.check();
  }

  public() {
    const host = this.host, t = this.term;
    const { _cpu, ...sample } = this.sample || {};
    return {
      hosts: this.hosts(), host, local: this.local, phase: this.phase, error: this.error, about: this.about, sample: this.sample ? sample : null, at: this.at || 0,
      alerts: host && this.kept.host === host ? this.kept.alerts || [] : [],
      term: t ? { id: t.id, open: !!t.child, code: t.code, error: t.error } : null,
    };
  }
  tell() { this.emit('change', this.public()); this.each('state', this.public()); }

  // ---- the quiet connection ------------------------------------------------------------------------------------------
  ssh(args) {
    const [cmd, pre] = this.fake ? [process.execPath, [this.fake]] : [sshProgram(), []];
    return spawn(cmd, [...pre, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=12', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2', '-o', 'ForwardAgent=no', ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  }
  // The same script here, without ssh: `script` makes the terminal. What is typed has to show, also when stdin is a pipe.
  here(script, term) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(LUMA_|AGENT_CONSOLE_|PORT$)/.test(k)));
    return term ? spawn('script', ['-qe', '--echo', 'always', '-c', carry(script), '/dev/null'], { env, stdio: ['pipe', 'pipe', 'pipe'] }) : spawn('sh', ['-c', script], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  }
  run(host, script, term) {
    return this.local && !this.fake ? this.here(script, term) : this.ssh([...(term ? ['-tt', '-e', 'none'] : ['-T']), host, carry(script)]);
  }
  connect(host) {
    const mark = `@@${randomBytes(9).toString('hex')}`;
    const c = this.conn = { child: this.run(host, WATCH(mark)), mark, text: '', err: '', waiting: [] };
    const end = (why) => {
      if (c.dead) return; c.dead = true;
      if (this.conn === c) this.conn = null;
      for (const w of c.waiting.splice(0)) { clearTimeout(w.timer); w.no(new Error(why)); }
      try { c.child.kill(); } catch {}
    };
    c.end = end;
    c.child.stdout.setEncoding('utf8'); c.child.stderr.setEncoding('utf8');
    c.child.stdout.on('data', (s) => {
      c.text += s;
      for (let i; (i = c.text.indexOf(mark + '\n')) >= 0;) {
        const got = c.text.slice(0, i); c.text = c.text.slice(i + mark.length + 1);
        const w = c.waiting.shift(); if (w) { clearTimeout(w.timer); w.yes(got.split('\n').slice(0, -1)); }
      }
      if (c.text.length > 4e6) end('The server sent too much');
    });
    c.child.stderr.on('data', (s) => { c.err = (c.err + s).slice(-2000); });
    c.child.stdin.on('error', () => {});
    c.child.on('error', (e) => end(e.code === 'ENOENT' ? 'ssh is not installed on this computer' : e.message));
    c.child.on('close', () => end(c.err.trim().split(/\r?\n/).pop() || 'The connection was closed'));
    c.wait = () => new Promise((yes, no) => { c.waiting.push({ yes, no, timer: setTimeout(() => end('No answer from the server'), this.ms.answer) }); });
    // the first answer comes unasked: who it is
    c.hello = c.wait().then((lines) => { this.about = Object.fromEntries(lines.map((l) => l.split(/=(.*)/s)).filter((x) => x.length > 1).map(([k, v]) => [k, v])); if ('serve' in this.about) { this.about.luma = lumaAddress(this.about.serve); delete this.about.serve; } });
    c.hello.catch(() => {});
    return c;
  }
  async ask(line) {
    const host = this.host; if (!host) throw new Error('Pick a server first');
    const c = this.conn || this.connect(host);
    await c.hello;
    if (c.dead) throw new Error('The connection was closed');
    const answer = c.wait();
    c.child.stdin.write(line + '\n');
    return answer;
  }
  drop() { this.conn?.end('Stopped'); }

  later(ms) { clearTimeout(this.timer); if (!this.closed) this.timer = setTimeout(() => this.check(), ms).unref(); }
  async check() {
    clearTimeout(this.timer);
    const host = this.host;
    if (this.closed || !host) return;
    if (this.checking) return;
    this.checking = true;
    try {
      const lines = await this.ask(`t ${UNITS.join(' ')}`);
      if (host === this.host) this.took(host, readSample(lines, this.was));
    } catch (e) {
      if (host === this.host && !this.closed) await this.missed(host, e);
    } finally { this.checking = false; }
    this.later(this.fails ? (this.viewers.size ? this.ms.live : this.ms.retry) : this.viewers.size ? this.ms.live : this.ms.idle);
  }

  took(host, s) {
    const now = Date.now(), first = this.phase !== 'up';
    if (this.kept.host !== host) this.kept = { host, alerts: [] };
    const k = this.kept, before = JSON.stringify([k.boot, k.alerts, k.disk, k.units]);
    this.was = s._cpu; this.sample = s; this.at = now;
    this.phase = 'up'; this.error = ''; this.fails = 0; this.failedAt = 0;
    const down = k.alerts.find((a) => a.kind === 'down' && !a.until); if (down) down.until = now;
    if (k.boot && k.boot !== s.boot) this.alert('restart', { at: now - s.up * 1000 });
    k.boot = s.boot;
    if (s.disk.pct >= DISK_FULL && !k.disk) { k.disk = true; this.alert('disk', { pct: s.disk.pct }); }
    if (s.disk.pct < DISK_FINE) k.disk = false;
    k.units ||= {};
    for (const u of s.units.filter((x) => UNITS.includes(x.name))) {
      if (u.state === 'active') { delete this.unitDown[u.name]; delete k.units[u.name]; continue; }
      this.unitDown[u.name] ||= now;
      if (!k.units[u.name] && now - this.unitDown[u.name] >= this.ms.unit) { k.units[u.name] = true; this.alert('unit', { unit: u.name, at: this.unitDown[u.name] }); }
    }
    const news = before !== JSON.stringify([k.boot, k.alerts, k.disk, k.units]);
    if (news) this.save();
    if (first || news) this.tell(); else this.each('state', this.public());
  }

  async missed(host, e) {
    const now = Date.now(), was = this.phase, refused = REFUSED.test(e.message) || /not installed|not like a Linux/.test(e.message);
    this.error = e.message; this.was = null;
    if (!refused && !(await this.isOnline())) { this.phase = 'offline'; this.fails = 1; this.failedAt = 0; } // our own line: says nothing about the server
    else {
      this.fails++; this.failedAt ||= now;
      if (refused) this.phase = 'refused';
      else if (this.fails >= 3 && now - this.failedAt >= this.ms.down) {
        this.phase = 'down';
        if (this.kept.host !== host) this.kept = { host, alerts: [] };
        if (!this.kept.alerts.some((a) => a.kind === 'down' && !a.until)) { this.alert('down', { at: this.failedAt }); this.save(); }
      } else if (was !== 'down') this.phase = 'connecting';
    }
    if (this.phase !== was) this.tell(); else this.each('state', this.public());
  }

  alert(kind, more = {}) { this.kept.alerts = [{ id: randomBytes(6).toString('hex'), kind, at: Date.now(), ...more }, ...this.kept.alerts].slice(0, MAX_ALERTS); }
  clearAlerts() { // one that still goes on stays
    if (this.kept.alerts?.length) { this.kept.alerts = this.kept.alerts.filter((a) => a.kind === 'down' && !a.until); this.save(); this.tell(); }
    return this.public();
  }
  save() { try { fs.writeFileSync(this.file, JSON.stringify(this.kept)); } catch (e) { console.error('server.json', e.message); } }

  async log(unit) {
    if (!UNIT_RE.test(unit || '')) throw new Error('No such service');
    const lines = await this.ask(`l ${unit}`);
    return { lines: lines.map((l) => { const m = /^(\d+)\.\d+ \S+ ([^:]+?)(?:\[\d+\])?: (.*)$/.exec(l); return m ? { at: Number(m[1]) * 1000, by: m[2], text: m[3] } : { at: 0, by: '', text: l }; }) };
  }

  // ---- the terminal ----------------------------------------------------------------------------------------------------
  openTerm({ cols, rows } = {}) {
    const host = this.host; if (!host) throw new Error('Pick a server first');
    if (this.term?.child) return this.public();
    const [c, r] = size(cols, rows);
    const t = this.term = { id: randomBytes(6).toString('hex'), child: null, code: null, error: '', tty: '', head: '', err: '', kept: [], bytes: 0, end: 0, size: `${c} ${r}` };
    t.child = this.run(host, SHELL(c, r), true);
    t.child.stdout.on('data', (b) => this.shown(t, b));
    t.child.stderr.on('data', (b) => { t.err = (t.err + b).slice(-2000); });
    t.child.stdin.on('error', () => {});
    const over = (code, why) => {
      if (!t.child) return; t.child = null; t.code = code;
      const said = t.err.trim().split(/\r?\n/).pop() || '';
      t.error = why || (code === 255 && !/^Connection to .* closed/.test(said) ? said || 'The connection was lost' : '');
      if (this.term === t) this.tell();
    };
    t.child.on('error', (e) => over(null, e.code === 'ENOENT' ? `${this.local ? 'script' : 'ssh'} is not installed on this computer` : e.message));
    t.child.on('close', (code) => over(code));
    this.tell();
    return this.public();
  }
  shown(t, b) {
    if (t.head !== null) { // the first thing it says is which terminal it is (SHELL): taken out, and used to set its size
      t.head += b.toString('latin1');
      const m = /\x1b\]777;([^\x07]*)\x07/.exec(t.head);
      if (!m && t.head.length < 4096) return;
      if (m && TTY_RE.test(m[1])) t.tty = m[1];
      b = Buffer.from(m ? t.head.slice(m.index + m[0].length) : t.head, 'latin1'); t.head = null;
      if (t.want) this.sizeTerm(t.want);
      if (!b.length) return;
    }
    const at = t.end;
    t.kept.push(b); t.bytes += b.length; t.end += b.length;
    while (t.bytes > KEEP && t.kept.length > 1) t.bytes -= t.kept.shift().length;
    if (this.term !== t) return;
    this.each('term', { id: t.id, at, b: b.toString('base64') });
    if ([...this.viewers].some((v) => v.res.writableNeedDrain)) t.child?.stdout.pause(); // `yes`: as fast as the page can take it
  }
  resume() { if (![...this.viewers].some((v) => v.res.writableNeedDrain)) this.term?.child?.stdout.resume(); }
  type(text) {
    const t = this.term; if (!t?.child) throw new Error('The terminal is closed');
    if (typeof text !== 'string' || text.length > 1e6) throw new Error('Too much at once');
    t.child.stdin.write(text);
    return { ok: true };
  }
  // Puts a command at the prompt, in place of what was typed there. No Enter: the owner reads it first. Refused while a program
  // runs in the terminal, which would take it as its own input.
  async paste(text, want) {
    const line = String(text || '').trim();
    if (!line || line.length > 4000 || /[\x00-\x1f\x7f]/.test(line)) throw new Error('Only a command of one line goes in the terminal');
    this.openTerm(want);
    const t = this.term, end = Date.now() + 10_000;
    for (let was = -1; t.child && (!t.tty || !t.end || was !== t.end); await new Promise((r) => setTimeout(r, 150))) { // until the prompt is there
      if (Date.now() > end) break;
      was = t.tty ? t.end : -1;
    }
    if (!t.child || !t.tty) throw new Error(t.error || 'The terminal did not open');
    const front = (await this.ask(`p ${t.tty}`)).map((l) => /^\s*\S*\+\S*\s+(.*?)\s*$/.exec(l)?.[1]).filter(Boolean), other = front.find((a) => !PROMPT_RE.test(a));
    if (other) throw new Error(`${path.posix.basename(other.split(' ')[0])} is still open in the terminal. Close it, then click again`);
    this.type(`\x05\x15${line}`); // Ctrl+E, Ctrl+U: an empty line first
    return this.public();
  }
  async sizeTerm(want) {
    const t = this.term, [c, r] = size(want?.cols, want?.rows); if (!t?.child) return { ok: false };
    if (!t.tty) { t.want = want; return { ok: false }; }
    if (t.size === `${c} ${r}`) return { ok: true };
    t.size = `${c} ${r}`;
    try { await this.ask(`s ${t.tty} ${c} ${r}`); } catch { t.size = ''; }
    return { ok: true };
  }
  // local: with `script` gone the terminal hangs up, which ends the shell and what runs in it; a plain kill leaves both
  closeTerm() { const t = this.term; if (t?.child) { t.child.stdin.end(); try { t.child.kill(this.local ? 'SIGKILL' : undefined); } catch {} } return this.public(); }

  // ---- the open page: numbers and terminal output, as long as it shows ---------------------------------------------------
  watch(res, { id = '', from = 0 } = {}) {
    const v = { res }; this.viewers.add(v);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    res.on('drain', () => this.resume());
    res.on('close', () => { clearInterval(ping); this.viewers.delete(v); this.resume(); });
    this.one(v, 'state', this.public());
    const t = this.term;
    if (t) { // what this page has not seen yet
      const all = Buffer.concat(t.kept), start = t.end - all.length, at = id === t.id && from >= start && from <= t.end ? from : start;
      this.one(v, 'term', { id: t.id, at, b: all.subarray(at - start).toString('base64'), fresh: at !== from || id !== t.id });
    }
    this.check();
  }
  one(v, type, data) { v.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); }
  each(type, data) { for (const v of this.viewers) this.one(v, type, data); }
}

const size = (c, r) => [c, r].map((n, i) => { const v = Math.floor(Number(n)); return v >= 2 && v <= 500 ? v : [100, 30][i]; });
