/* Hexaume — serveur multijoueur (Node.js ; seule dépendance : pg pour la base de statistiques)
 * - sert le jeu (public/index.html)
 * - salons privés (code à 4 lettres) et parties rapides publiques complétées par des bots
 * - la partie tourne ici (moteur partagé engine.js) ; les joueurs envoient leurs actions, le serveur renvoie l'état
 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const TC = require('./engine.js');
const PORT = process.env.PORT || 3000;
const INDEX = path.join(__dirname, 'public', 'index.html');
const ADMIN_GAME = path.join(__dirname, 'private', 'admin.html');
if (process.env.HX_TIDE) TC.CFG.TIDE_FIRST = +process.env.HX_TIDE; // tests uniquement
const MAX_PLAYERS = 8, TICK = 0.05, SEND_EVERY = 4; // 20 pas/s, état envoyé 5 fois/s

/* ---------- statistiques d'utilisation (page /admin, protégée par ADMIN_KEY) ---------- */
const STATS_FILE = process.env.STATS_FILE || path.join(__dirname, 'stats.json');
const day = () => new Date().toISOString().slice(0, 10);
let stats = { since: Date.now(), visits: 0, games: 0, players: 0, peakOnline: 0, daily: {}, recent: [], visitors: {}, users: {}, todayUsers: { d: '', u: {} }, hours: new Array(24).fill(0), maps: {}, civs: {}, modes: {}, solo: 0, wins: 0, ends: 0, playT: 0 };
/* sauvegarde : base Postgres si DATABASE_URL est défini (garde l'historique), sinon fichier local */
let db = null, store = 'fichier local';
if (process.env.DATABASE_URL) {
  try {
    const { Pool } = require('pg');
    db = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, ssl: /render\.com/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined });
    db.on('error', e => console.error('base :', e.message));
  } catch (e) { console.error('module pg absent, sauvegarde en fichier'); }
}
async function loadStats() {
  if (db) {
    try {
      await db.query('CREATE TABLE IF NOT EXISTS hexaume_stats (id int PRIMARY KEY, data jsonb NOT NULL, updated timestamptz DEFAULT now())');
      const r = await db.query('SELECT data FROM hexaume_stats WHERE id = 1');
      if (r.rows[0]) stats = Object.assign(stats, r.rows[0].data);
      store = 'base de données'; return;
    } catch (e) { console.error('base indisponible :', e.message); db = null; }
  }
  for (const f of [STATS_FILE, STATS_FILE + '.tmp']) { try { stats = Object.assign(stats, JSON.parse(fs.readFileSync(f, 'utf8'))); break; } catch (e) {} }
}
/* joueurs différents : identifiant anonyme tiré au hasard par chaque appareil */
const parisHour = () => +new Date().toLocaleString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }) % 24;
function touch(uid, name, played) {
  uid = String(uid || '').replace(/[^a-z0-9]/gi, '').slice(0, 24); if (uid.length < 6) return null;
  const d = day(), D = today(); let u = stats.users[uid];
  if (!u) { u = stats.users[uid] = { n: '', f: Date.now(), l: 0, g: 0, s: 0, o: 0, w: 0, p: 0, d: 0, ld: '' }; D.nu = (D.nu || 0) + 1; }
  if (name && !TC.badName(name)) u.n = String(name).slice(0, 14);
  u.l = Date.now();
  if (stats.todayUsers.d !== d) stats.todayUsers = { d, u: {} };
  if (played) { u.g++; if (!stats.todayUsers.u[uid]) { stats.todayUsers.u[uid] = 1; D.active = (D.active || 0) + 1; } if (u.ld !== d) { u.ld = d; u.d++; } }
  return u;
}
function onEvent(m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'open') { touch(m.uid, m.name, false); return; }
  if (m.t === 'solo') { const u = touch(m.uid, m.name, true); if (!u) return; u.s++; stats.solo++; today().solo = (today().solo || 0) + 1; stats.hours[parisHour()]++; stats.modes.solo = (stats.modes.solo || 0) + 1; stats.maps['Aléatoire'] = (stats.maps['Aléatoire'] || 0) + 1;
    stats.recent.unshift({ at: Date.now(), humans: [u.n || 'Joueur'], bots: 7, map: 'Aléatoire', solo: true, uid: String(m.uid).slice(0, 24), dur: null, winner: null }); stats.recent = stats.recent.slice(0, 150); return; }
  if (m.t === 'end') {
    const u = touch(m.uid, m.name, false); if (!u) return; const dur = Math.max(0, Math.min(6 * 3600, +m.dur || 0)), win = m.res === 'victory';
    u.p += dur; stats.playT += dur; stats.ends++; today().playT = (today().playT || 0) + dur; if (win) { u.w++; stats.wins++; }
    if (m.civ === 'orcs' || m.civ === 'chevaliers') stats.civs[m.civ] = (stats.civs[m.civ] || 0) + 1;
    if (m.mode === 'solo') { const g = stats.recent.find(x => x.solo && x.uid === String(m.uid).slice(0, 24) && x.dur == null); if (g) { g.dur = dur; g.winner = win ? (u.n || 'Joueur') : 'un bot'; } }
  }
}
async function saveStats() {
  const d = day(); for (const k in stats.visitors) if (stats.visitors[k] !== d) delete stats.visitors[k];
  const json = JSON.stringify(stats);
  if (db) {
    try { await db.query('INSERT INTO hexaume_stats (id, data, updated) VALUES (1, $1, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated = now()', [json]); return; }
    catch (e) { console.error('sauvegarde base :', e.message); }
  }
  // écriture sûre : fichier temporaire puis renommage (un arrêt pendant l'écriture ne peut plus vider les statistiques)
  try { fs.writeFileSync(STATS_FILE + '.tmp', json); fs.renameSync(STATS_FILE + '.tmp', STATS_FILE); } catch (e) { console.error('sauvegarde des stats :', e.message); }
}
const today = () => (stats.daily[day()] = stats.daily[day()] || { visits: 0, visitors: 0, games: 0, players: 0 });
function countVisit(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const h = crypto.createHash('sha256').update(ip + day()).digest('hex').slice(0, 16); // anonymisé, renouvelé chaque jour
  stats.visits++; today().visits++;
  if (!stats.visitors[h]) { stats.visitors[h] = day(); today().visitors++; }
}
function online() { let n = 0; for (const r of rooms.values()) n += r.clients.length; return n + lobbyless.size; }
const lobbyless = new Set(); // connectés au serveur, pas encore dans un salon
setInterval(saveStats, 30000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { const q = setTimeout(() => process.exit(0), 4000); saveStats().finally(() => { clearTimeout(q); process.exit(0); }); });
function adminPage() {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const live = [...rooms.values()].map(r => `<tr><td>${r.code}</td><td>${r.started ? (r.G && r.G.phase === 'spawn' ? 'placement' : 'en jeu') : 'salon'}</td><td>${r.clients.map(c => esc(c.name)).join(', ')}</td><td>${r.started && r.G ? Math.round(r.G.playT / 60) + ' min' : '–'}</td></tr>`).join('') || '<tr><td colspan="4">Aucune partie en cours</td></tr>';
  const days = Object.keys(stats.daily).sort().reverse().slice(0, 14).map(d => { const x = stats.daily[d]; return `<tr><td>${d}</td><td>${x.visits}</td><td>${x.visitors}</td><td>${x.games}</td><td>${x.players}</td></tr>`; }).join('');
  const rec = stats.recent.slice(0, 25).map(g => `<tr><td>${new Date(g.at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}</td><td>${g.humans.map(esc).join(', ')}</td><td>${esc(g.map || 'Aléatoire')}${g.pub ? ' · publique' : g.pub === false ? ' · salon privé' : ''}</td><td>${g.bots}</td><td>${g.dur != null ? Math.round(g.dur / 60) + ' min' : 'en cours'}</td><td>${g.winner ? esc(g.winner) : '–'}</td></tr>`).join('') || '<tr><td colspan="6">Aucune partie</td></tr>';
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="15"><title>Hexaume — statistiques</title>
<style>body{font:15px system-ui,sans-serif;background:#14181f;color:#e8e4da;margin:0;padding:16px}h1{font:700 22px Georgia,serif;margin:0 0 4px}h2{font:600 15px system-ui;margin:22px 0 8px;color:#f5c542}small{color:#8a93a0}
.k{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}.k div{background:#1f2530;border-radius:10px;padding:12px}.k b{display:block;font-size:26px}.k span{color:#8a93a0;font-size:12.5px}
table{width:100%;border-collapse:collapse;background:#1f2530;border-radius:10px;overflow:hidden}td,th{padding:8px 10px;text-align:left;border-bottom:1px solid #2c3442;font-size:13.5px}th{color:#8a93a0;font-weight:500}</style></head><body>
<h1>Hexaume — statistiques</h1><p><a href="/admin/jeu" style="display:inline-block;padding:8px 14px;border-radius:999px;background:#f5c542;color:#2a1d05;font-weight:700;text-decoration:none">Jouer en version test (ressources et armée illimitées)</a></p><small>Mise à jour toutes les 15 s · compteurs depuis le ${new Date(stats.since).toLocaleDateString('fr-FR')} · sauvegarde : ${store}</small>
<h2>En ce moment</h2><div class="k"><div><b>${online()}</b><span>joueurs connectés</span></div><div><b>${[...rooms.values()].filter(r => r.started).length}</b><span>parties en cours</span></div><div><b>${stats.peakOnline}</b><span>record de connectés</span></div></div>
<h2>Aujourd'hui</h2><div class="k"><div><b>${today().visits}</b><span>ouvertures du jeu</span></div><div><b>${today().visitors}</b><span>visiteurs différents</span></div><div><b>${today().games}</b><span>parties en ligne</span></div><div><b>${today().players}</b><span>joueurs en ligne</span></div></div>
<h2>Au total</h2><div class="k"><div><b>${stats.visits}</b><span>ouvertures du jeu</span></div><div><b>${stats.games}</b><span>parties en ligne</span></div><div><b>${stats.players}</b><span>participations</span></div></div>
<h2>Salons et parties en cours</h2><table><tr><th>Code</th><th>État</th><th>Joueurs</th><th>Durée</th></tr>${live}</table>
<h2>Dernières parties</h2><table><tr><th>Début</th><th>Joueurs</th><th>Carte</th><th>Bots</th><th>Durée</th><th>Vainqueur</th></tr>${rec}</table>
<h2>14 derniers jours</h2><table><tr><th>Jour</th><th>Ouvertures</th><th>Visiteurs</th><th>Parties</th><th>Joueurs</th></tr>${days}</table>
</body></html>`;
}
function liveInfo() {
  const L = [...rooms.values()].map(r => ({ code: r.code, state: r.started ? (r.G && r.G.phase === 'spawn' ? 'placement' : 'en jeu') : (r.pub ? 'carte proposée' : 'salon privé'), names: r.clients.map(c => c.name), min: r.started && r.G ? Math.round(r.G.playT / 60) + ' min' : '–' })).filter(r => r.names.length || r.state === 'en jeu');
  L.online = online(); L.started = [...rooms.values()].filter(r => r.started).length; return L;
}
function adminOk(req) {
  const key = process.env.ADMIN_KEY; if (!key) return false;
  const m = /^Basic (.+)$/.exec(req.headers.authorization || ''); if (!m) return false;
  const pass = Buffer.from(m[1], 'base64').toString().split(':').slice(1).join(':');
  const a = Buffer.from(pass), b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- serveur HTTP ---------- */
/* ---------- copie du jeu sur un autre serveur (VPS) : installation et mises à jour automatiques ----------
   protégé par DEPLOY_TOKEN ; le VPS vérifie chaque minute la version et se met à jour tout seul après chaque « publie » */
let bundle = null;
function getBundle() {
  if (!bundle) {
    const data = require('child_process').execSync('tar czf - server.js engine.js admin_page.js package.json public private', { cwd: __dirname, maxBuffer: 64 << 20 });
    bundle = { data, ver: process.env.RENDER_GIT_COMMIT || crypto.createHash('sha1').update(data).digest('hex') };
  }
  return bundle;
}
function deployRoute(req, res, route) {
  const tok = process.env.DEPLOY_TOKEN, k = new URL(req.url, 'http://x').searchParams.get('k') || '';
  if (!tok || k.length !== tok.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(tok))) { res.writeHead(404); res.end(); return; }
  const b = getBundle();
  if (route === '/hx-deploy/version') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(b.ver); return; }
  if (route === '/hx-deploy/bundle.tgz') { res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store' }); res.end(b.data); return; }
  if (route === '/hx-deploy/install.sh') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(installScript(req, tok)); return; }
  res.writeHead(404); res.end();
}
function installScript(req, tok) {
  const src = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
  const dom = (new URL(req.url, 'http://x').searchParams.get('d') || 'hexaume.fr').replace(/[^a-z0-9.-]/gi, '');
  const adm = (process.env.ADMIN_KEY || '').replace(/[^A-Za-z0-9]/g, '');
  return `#!/bin/bash
# Installation de Hexaume sur ce serveur : Node.js, Caddy (HTTPS automatique), service qui redémarre tout seul, mises à jour automatiques
set -e
export DEBIAN_FRONTEND=noninteractive
SRC='${src}'; TOK='${tok}'; DOM='${dom}'
echo "== Hexaume : installation pour $DOM =="
apt-get update -qq
apt-get install -y -qq curl ca-certificates xz-utils tar debian-keyring debian-archive-keyring apt-transport-https gnupg >/dev/null
# Node.js 22 (binaire officiel)
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  V=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o 'node-v[0-9.]*-linux-x64.tar.xz' | head -1)
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$V" | tar -xJ -C /usr/local --strip-components=1
fi
echo "Node $(node -v)"
# Caddy : sert le site en HTTPS (certificat automatique) et transmet au jeu
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi
id hexaume >/dev/null 2>&1 || useradd -r -s /usr/sbin/nologin -d /opt/hexaume hexaume
mkdir -p /opt/hexaume /var/lib/hexaume && chown hexaume /var/lib/hexaume
cat > /usr/local/bin/hexaume-update <<EOS
#!/bin/bash
# met le jeu à jour si une nouvelle version a été publiée
V=\\$(curl -fsS --max-time 60 "$SRC/hx-deploy/version?k=$TOK") || exit 0
[ -n "\\$V" ] || exit 0
[ "\\$V" = "\\$(cat /opt/hexaume/.version 2>/dev/null)" ] && exit 0
T=\\$(mktemp -d)
curl -fsS --max-time 120 "$SRC/hx-deploy/bundle.tgz?k=$TOK" | tar xz -C "\\$T" || { rm -rf "\\$T"; exit 0; }
[ -f "\\$T/server.js" ] && [ -f "\\$T/public/index.html" ] || { rm -rf "\\$T"; exit 0; }
cp -r "\\$T"/. /opt/hexaume/ && rm -rf "\\$T"
echo "\\$V" > /opt/hexaume/.version
systemctl restart hexaume
echo "Hexaume mis à jour : \\$V"
EOS
chmod +x /usr/local/bin/hexaume-update
cat > /etc/systemd/system/hexaume.service <<EOS
[Unit]
Description=Hexaume (jeu en ligne)
After=network-online.target
[Service]
User=hexaume
WorkingDirectory=/opt/hexaume
Environment=PORT=3000
Environment=STATS_FILE=/var/lib/hexaume/stats.json
Environment=ADMIN_KEY=${adm}
ExecStart=/usr/local/bin/node server.js
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
EOS
cat > /etc/systemd/system/hexaume-update.service <<EOS
[Unit]
Description=Mise à jour de Hexaume
[Service]
Type=oneshot
ExecStart=/usr/local/bin/hexaume-update
EOS
cat > /etc/systemd/system/hexaume-update.timer <<EOS
[Unit]
Description=Vérifie chaque minute s'il y a une nouvelle version de Hexaume
[Timer]
OnBootSec=30
OnUnitActiveSec=60
[Install]
WantedBy=timers.target
EOS
cat > /etc/caddy/Caddyfile <<EOS
$DOM, www.$DOM {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
EOS
rm -f /opt/hexaume/.version
/usr/local/bin/hexaume-update || true
systemctl daemon-reload
systemctl enable --now hexaume hexaume-update.timer >/dev/null
systemctl restart caddy
if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80,443/tcp >/dev/null; fi
sleep 2
curl -fsS http://127.0.0.1:3000/hx-health >/dev/null && echo "== Le jeu tourne. Site : https://$DOM (le certificat HTTPS arrive dès que le domaine pointe vers ce serveur) ==" || { echo "!! Le jeu ne répond pas :"; journalctl -u hexaume -n 20 --no-pager; }
`;
}
const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); res.end('ok'); return; }
  const route = req.url.split('?')[0];
  if (route.startsWith('/hx-deploy/')) { deployRoute(req, res, route); return; }
  if (route === '/hx-ev' && req.method === 'POST') { let body = ''; req.on('data', d => { body += d; if (body.length > 2000) req.destroy(); }); req.on('end', () => { try { onEvent(JSON.parse(body)); } catch (e) {} res.writeHead(204); res.end(); }); return; }
  if (route === '/hx-health') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); res.end('hexaume'); return; } // reconnaissance du vrai serveur de jeu
  if (route === '/admin' || route === '/admin/jeu') {
    if (!process.env.ADMIN_KEY) { res.writeHead(404); res.end('Introuvable'); return; }
    if (!adminOk(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Hexaume admin", charset="UTF-8"' }); res.end('Accès réservé'); return; }
    const head = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
    if (route === '/admin') { res.writeHead(200, head); res.end(require('./admin_page.js')(stats, liveInfo())); return; }
    // version test : ressources et armée illimitées, partie solo uniquement (jamais servie sans mot de passe)
    fs.readFile(ADMIN_GAME, (err, data) => { if (err) { res.writeHead(500); res.end('admin.html manquant'); return; } res.writeHead(200, head); res.end(data); });
    return;
  }
  if (req.url.split('?')[0] === '/') countVisit(req);
  if (req.url === '/dbg' && process.env.DEBUG) { res.writeHead(200); res.end(JSON.stringify([...rooms.values()].map(r => ({ code: r.code, started: r.started, phase: r.G && r.G.phase, t: r.G && r.G.t, left: r.G && r.G.spawnLeft, ready: r.clients.map(c => c.ready + ':' + c.pid) })))); return; }
  fs.readFile(INDEX, (err, data) => {
    if (err) { res.writeHead(500); res.end('index.html manquant'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    // les cartes proposées arrivent avec la page : le menu s'affiche d'un coup
    let list = []; try { list = offers.every(Boolean) ? offerList() : []; } catch (e) {}
    res.end(data.toString().replace('</head>', '<script>window.__HXO=' + JSON.stringify(list).replace(/</g, '\\u003c') + '</script></head>'));
  });
});

/* ---------- WebSocket minimal (RFC 6455) ---------- */
server.on('upgrade', (req, socket) => {
  if (!req.url.startsWith('/ws') || req.headers['upgrade'] !== 'websocket') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const c = { socket, buf: Buffer.alloc(0), name: 'Joueur', room: null, pid: -1, ready: false, orders: new Map(), alive: true };
  lobbyless.add(c); stats.peakOnline = Math.max(stats.peakOnline, online());
  socket.on('data', d => { c.buf = Buffer.concat([c.buf, d]); readFrames(c); });
  socket.on('close', () => drop(c));
  socket.on('error', () => drop(c));
});
function readFrames(c) {
  for (;;) {
    const b = c.buf; if (b.length < 2) return;
    const op = b[0] & 15, masked = b[1] & 128; let len = b[1] & 127, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
    const mo = off; if (masked) off += 4;
    if (b.length < off + len) return;
    const data = Buffer.from(b.subarray(off, off + len));
    if (masked) for (let i = 0; i < len; i++) data[i] ^= b[mo + (i & 3)];
    c.buf = b.subarray(off + len);
    if (op === 8) { c.socket.end(); return; }
    if (op === 9) { frame(c, data, 10); continue; }
    if (op === 1) { let m; try { m = JSON.parse(data.toString('utf8')); } catch (e) { continue; } if (process.env.HX_LAG) setTimeout(() => onMsg(c, m), +process.env.HX_LAG); else onMsg(c, m); }
  }
}
function frame(c, data, op) {
  if (!c.alive || c.socket.destroyed) return;
  const len = data.length; let h;
  if (len < 126) h = Buffer.from([128 | op, len]);
  else if (len < 65536) { h = Buffer.alloc(4); h[0] = 128 | op; h[1] = 126; h.writeUInt16BE(len, 2); }
  else { h = Buffer.alloc(10); h[0] = 128 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); }
  c.socket.write(Buffer.concat([h, data]));
}
const sendTo = (c, m) => frame(c, Buffer.from(JSON.stringify(m)), 1);

/* ---------- salons ---------- */
const rooms = new Map();
function newCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let s; do { s = ''; for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)]; } while (rooms.has(s)); return s; }
function makeRoom(pub, bots, map, teams, mode) { const r = { code: newCode(), pub, bots, mode: mode || 'classic', fake: pub ? Math.floor(Math.random() * 3) : 0, humAt: 0, map: map || 'random', teams: teams || 0, seed: Math.floor(Math.random() * 1e9), clients: [], G: null, started: false, timer: null, tick: 0, last: new Map(), wallsSig: '', autoAt: pub ? Date.now() + OFFER_TIME : 0 }; rooms.set(r.code, r); return r; }

/* ---------- parties publiques : toujours 3 cartes proposées, renouvelées toutes les 15 s ----------
   0 : chacun pour soi (carte aléatoire ou personnalisée) ; 1 : en équipes (2 ou 4) ; 2 : mode spécial, Marée montante et Reliques en alternance */
const OFFER_TIME = 15000;
const offers = [null, null, null];
const pick = a => a[Math.floor(Math.random() * a.length)];
function freshOffer(i) {
  const prev = offers[i] && offers[i].map;
  const keys = TC.MAP_KEYS.filter(k => k !== prev);
  const prevMode = offers[i] && offers[i].mode;
  if (i === 0) offers[i] = makeRoom(true, true, Math.random() < 0.45 ? 'random' : pick(keys));
  else if (i === 1) offers[i] = makeRoom(true, true, Math.random() < 0.4 ? 'random' : pick(keys), Math.random() < 0.5 ? 2 : 4);
  else offers[i] = makeRoom(true, true, Math.random() < 0.5 ? 'random' : pick(keys), 0, prevMode === 'tide' ? 'relic' : 'tide');
}
function offerList() { return offers.map(r => ({ code: r.code, map: r.map, seed: r.seed, teams: r.teams, mode: r.mode, n: Math.min(MAX_PLAYERS, r.clients.length + r.fake), max: MAX_PLAYERS, in: Math.max(0, Math.ceil((r.autoAt - Date.now()) / 1000)), ms: Math.max(0, r.autoAt - Date.now()) })); }
function pushOffers() {
  const list = offerList();
  const send = c => sendTo(c, { t: 'offers', list, mine: c.room && c.room.pub && !c.room.started ? c.room.code : null });
  for (const c of lobbyless) send(c);
  for (const r of offers) for (const c of r.clients) send(c);
}
function offersTick() {
  for (let i = 0; i < offers.length; i++) {
    const r = offers[i];
    if (!r || r.started) { freshOffer(i); continue; }
    // joueurs « fantômes » : le compteur monte tout seul (ce seront des bots), les vrais joueurs gardent toujours la priorité
    if (r.clients.length + r.fake < MAX_PLAYERS && Math.random() < 0.32) r.fake++;
    if (r.clients.length + r.fake >= MAX_PLAYERS) {
      if (!r.clients.length) { rooms.delete(r.code); freshOffer(i); continue; } // plein sans vrai joueur : nouvelle carte
      if (Date.now() >= r.humAt + 3000) { startRoom(r); freshOffer(i); continue; }
    }
    if (Date.now() >= r.autoAt) {
      if (r.clients.length) startRoom(r); else rooms.delete(r.code); // personne : nouvelle carte ; sinon la partie démarre avec des bots
      freshOffer(i);
    }
  }
  pushOffers();
}
function lobby(r) {
  if (r.pub) return; // les parties publiques s'affichent dans le menu (cartes proposées)
  r.clients.forEach((c, i) => sendTo(c, { t: 'room', code: r.code, pub: r.pub, bots: r.bots, map: r.map, mode: r.mode, teams: r.teams, host: i === 0, you: i, players: r.clients.map(x => x.name), team: r.clients.map(x => x.team) }));
}
function joinRoom(c, r) {
  if (r.started) return sendTo(c, { t: 'err', msg: 'La partie a déjà commencé.' });
  if (r.clients.length >= MAX_PLAYERS) return sendTo(c, { t: 'err', msg: 'Salon complet.' });
  leave(c); lobbyless.delete(c); c.room = r; r.clients.push(c); if (r.pub) { r.fake = Math.min(r.fake, MAX_PLAYERS - r.clients.length); r.humAt = Date.now(); } c.team = r.teams ? nextTeam(r, c) : 0; lobby(r);
  if (r.pub) { r.autoAt = Math.max(r.autoAt, Date.now() + 5000); if (r.clients.length >= MAX_PLAYERS) { startRoom(r); offersTick(); } else pushOffers(); }
}
// équipe proposée à l'arrivée : la moins remplie
function nextTeam(r, c) { const T = r.teams || 2, n = new Array(T).fill(0); for (const x of r.clients) if (x !== c && x.team != null && x.team < T) n[x.team]++; let k = 0; for (let j = 1; j < T; j++) if (n[j] < n[k]) k = j; return k; }
// équipes de tous les joueurs : humains selon leur choix, bots pour compléter les équipes les moins remplies
function teamOf(r, nHum, nBots) {
  const T = r.teams, size = new Array(T).fill(0), out = [];
  r.clients.forEach((c, i) => { const k = c.team != null && c.team < T ? c.team : i % T; out.push(k); size[k]++; });
  for (let i = 0; i < nBots; i++) { let k = 0; for (let j = 1; j < T; j++) if (size[j] < size[k]) k = j; out.push(k); size[k]++; }
  return out;
}
// hard : le joueur quitte vraiment (bouton Quitter, page fermée) ; sinon (connexion coupée, écran quitté sur mobile)
// sa place lui est gardée : un bot joue pour lui en attendant et il peut revenir dans la partie
const GRACE = 10 * 60 * 1000; // partie sans aucun joueur connecté : fermée au bout de 10 min
function leave(c, hard) {
  const r = c.room; if (!r) return;
  r.clients = r.clients.filter(x => x !== c); c.room = null; if (c.alive) lobbyless.add(c);
  if (r.started && r.G && c.pid >= 0) {
    const p = r.G.players[c.pid]; if (p && !p.bot) { p.bot = true; p.afk = true; } // un bot prend sa place ; des « z z z » flottent au-dessus de son QG
    if (hard && r.seats) r.seats[c.pid] = null;
  }
  if (r.pub && !r.started) { pushOffers(); return; } // une carte proposée reste proposée même vide
  if (!r.clients.length) {
    const back = r.started && r.G && r.G.winner < 0 && r.seats && r.seats.some(Boolean);
    if (back) { r.emptyAt = r.emptyAt || Date.now(); return; } // quelqu'un peut encore revenir : la partie continue
    closeRoom(r); return;
  }
  if (!r.started) lobby(r);
}
function closeRoom(r) { clearInterval(r.timer); rooms.delete(r.code); if (r.rec && r.rec.dur == null) r.rec.dur = r.G ? r.G.playT : 0; }
function drop(c) { if (!c.alive) return; c.alive = false; lobbyless.delete(c); leave(c, false); }
// retour d'un joueur dans sa partie (connexion rétablie, page rechargée)
function rejoin(c, code, key) {
  const r = rooms.get(String(code || '')), pid = r && r.seats ? r.seats.findIndex(x => x && x.key === key) : -1;
  if (!r || !r.started || !r.G || pid < 0 || r.G.winner >= 0) return sendTo(c, { t: 'gone' });
  for (const o of r.clients.filter(x => x.pid === pid)) { r.clients = r.clients.filter(x => x !== o); o.room = null; try { o.socket.destroy(); } catch (e) {} }
  if (c.room && c.room !== r) leave(c, true);
  lobbyless.delete(c); c.room = r; c.pid = pid; c.ack = 0; c.orders = new Map(); c.ready = true; r.clients.push(c); r.emptyAt = 0;
  const p = r.G.players[pid]; if (p && p.alive && p.afk) { p.bot = false; p.afk = false; }
  const tOf = r.tOf, names = r.names;
  sendTo(c, { t: 'start', re: true, key, code: r.code, seed: r.seed2, radius: 10, map: r.map2, mode: r.G.mode, teams: r.G.teams || 0, teamOf: tOf ? mapArr(tOf, pid) : null, humans: names.length, bots: r.nb, you: pid, names: mapArr(names, pid) });
  sendTo(c, Object.assign({ t: 'st', full: true, ack: 0 }, view(snapshot(r, true, true), pid)));
}

function startRoom(r) {
  if (r.started) return;
  r.started = true;
  const names = r.clients.map(c => c.name);
  const nb = r.bots ? Math.max(0, MAX_PLAYERS - names.length) : Math.max(0, 2 - names.length); // au moins 2 camps
  const seed2 = r.seed, map = TC.MAPS[r.map] ? r.map : null;
  const teams = r.teams === 2 || r.teams === 4 ? r.teams : 0, tOf = teams ? teamOf(r, names.length, nb) : null;
  const mode = r.mode || 'classic';
  r.G = TC.createGame({ radius: 10, map, bots: nb, diff: 'facile', humans: names, seed: seed2, teams, teamOf: tOf, mode });
  r.G.spawnLeft = 20;
  if (process.env.HX_RICH) for (let i = 0; i < names.length; i++) { r.G.players[i].w = 500; r.G.players[i].s = 500; } // tests uniquement
  r.seed2 = seed2; r.map2 = map; r.tOf = tOf; r.names = names; r.nb = nb;
  r.seats = r.clients.map(() => ({ key: crypto.randomBytes(8).toString('hex') }));
  r.clients.forEach((c, i) => { c.pid = i; c.ready = false; c.ack = 0; c.orders = new Map(); sendTo(c, { t: 'start', key: r.seats[i].key, code: r.code, seed: seed2, radius: 10, map, mode, teams, teamOf: tOf ? mapArr(tOf, i) : null, humans: names.length, bots: nb, you: i, names: mapArr(names, i) }); });
  r.last = new Map(); r.wallsSig = '';
  broadcast(r, true);
  r.timer = setInterval(() => tickRoom(r), TICK * 1000);
  r.rec = { at: Date.now(), humans: names, bots: nb, map: (map ? TC.MAPS[map].name : 'Aléatoire') + (teams ? ` · ${teams} équipes` : '') + (mode === 'tide' ? ' · Marée montante' : mode === 'relic' ? ' · Reliques' : ''), pub: r.pub, dur: null, winner: null };
  stats.recent.unshift(r.rec); stats.recent = stats.recent.slice(0, 100);
  stats.games++; stats.players += names.length; today().games++; today().players += names.length;
  stats.hours[parisHour()]++; const mk = mode !== 'classic' ? mode : teams ? 'teams' : r.pub ? 'pub' : 'priv'; stats.modes[mk] = (stats.modes[mk] || 0) + 1; const mn = map ? TC.MAPS[map].name : 'Aléatoire'; stats.maps[mn] = (stats.maps[mn] || 0) + 1;
  for (const c of r.clients) { const u = touch(c.uid, c.name, true); if (u) u.o++; }
}
const mapArr = (arr, pid) => arr.map((_, i) => arr[M(i, pid)]);
const M = (id, pid) => id === pid ? 0 : id === 0 ? pid : id; // vue de chaque joueur : il est toujours le joueur 0

function tickRoom(r) {
  const G = r.G;
  if (!r.clients.length && (G.winner >= 0 || (r.emptyAt && Date.now() - r.emptyAt > GRACE))) { closeRoom(r); return; }
  TC.step(G, TICK);
  if (G.winner >= 0 && r.rec && !r.rec.winner) { r.rec.winner = G.players[G.winner].name; r.rec.dur = G.playT; }
  r.events = (r.events || []).concat(G.events.splice(0));
  if (++r.tick % SEND_EVERY === 0) broadcast(r, false);
}

/* ---------- état envoyé : commun, puis traduit pour chaque joueur ---------- */
function regData(x) { return { id: x.id, owner: x.owner, n: x.n, g: x.g, l: x.l || 0, m: x.m || 0, path: x.path, seg: x.seg, t: x.t, rally: x.rally, atk: x.atk, gift: x.gift, hurt: x.hurt || 0, order: x.order }; }
function snapshot(r, full, solo) {
  const G = r.G, S = { gt: G.t, phase: G.phase, spawnLeft: G.spawnLeft, playT: G.playT, cycleT: G.cycleT, cycles: G.cycles, winner: G.winner };
  S.tiles = [];
  for (const t of G.tiles) {
    if (t.type === 'eau') continue;
    const row = [t.id, t.owner, t.troops, t.lancers, t.golems, t.mages, +(t.hurt || 0).toFixed(3), t.b, t.siege, t.bub == null ? null : t.bub];
    const sig = JSON.stringify(row);
    if (solo) S.tiles.push(row);
    else if (full || r.last.get(t.id) !== sig) { S.tiles.push(row); r.last.set(t.id, sig); }
  }
  S.players = G.players.map(p => ({ id: p.id, name: p.name, color: p.color, civ: p.civ, bot: p.bot, afk: !!p.afk, alive: p.alive, spawn: p.spawn, hq: p.hq, w: p.w, s: p.s, gold: p.gold, potions: p.potions, hcd: p.hcd || 0, tiles: p.tiles, elimBy: p.elimBy }));
  S.regs = G.regs.map(regData);
  S.closed = [...(G.closed || [])]; S.breach = {}; for (const k in G.breach || {}) if (G.breach[k] > G.t) S.breach[k] = G.breach[k];
  S.ally = [...G.ally]; S.traitor = G.traitor; S.props = G.props; S.burns = G.burns; S.strikes = G.strikes || [];
  if (G.mode === 'tide') { S.water = G.sunk || []; S.sinking = G.sinking || []; S.sinkAt = G.sinkAt || 0; S.tideAt = G.tideAt; }
  if (G.mode === 'relic') { S.relics = G.relics; S.relicLead = G.relicLead; S.relicT = G.relicLead !== -1 ? G.relicHold[G.relicLead] || 0 : 0; }
  const wsig = JSON.stringify([[...(G.walls || [])], G.wallPaths, [...(G.gates || [])]]);
  if (solo || full || wsig !== r.wallsSig) { if (!solo) r.wallsSig = wsig; S.walls = [...(G.walls || [])]; S.wallPaths = G.wallPaths || []; S.fortBas = [...(G.fortBas || [])]; S.encl = [...(G.encl || [])]; S.gates = [...(G.gates || [])]; }
  if (solo) { S.ev = []; return S; }
  S.ev = (r.events || []).map(e => (e.reg ? Object.assign({}, e, { reg: regData(e.reg) }) : e));
  r.events = [];
  return S;
}
function view(S, pid) {
  const m = id => (typeof id === 'number' && id >= 0 ? M(id, pid) : id);
  const V = Object.assign({}, S);
  V.tiles = S.tiles.map(a => [a[0], m(a[1]), a[2], a[3], a[4], a[5], a[6], a[7], a[8] ? Object.assign({}, a[8], { by: m(a[8].by) }) : null, m(a[9])]);
  V.players = []; for (const p of S.players) V.players[m(p.id)] = Object.assign({}, p, { id: m(p.id), elimBy: m(p.elimBy) });
  V.regs = S.regs.map(x => Object.assign({}, x, { owner: m(x.owner) }));
  V.ally = S.ally.map(k => { const [a, b] = k.split('-').map(Number).map(m); return a < b ? a + '-' + b : b + '-' + a; });
  V.traitor = {}; for (const k in S.traitor) V.traitor[m(+k)] = S.traitor[k];
  V.props = S.props.map(p => Object.assign({}, p, { from: m(p.from), to: m(p.to) }));
  V.burns = S.burns.map(b => Object.assign({}, b, { by: m(b.by) }));
  V.strikes = S.strikes.map(b => Object.assign({}, b, { by: m(b.by) }));
  V.winner = m(S.winner);
  if (typeof S.relicLead === 'number') V.relicLead = m(S.relicLead);
  if (S.walls) { V.walls = S.walls.map(([id, w]) => [id, Object.assign({}, w, { o: m(w.o) })]); V.wallPaths = S.wallPaths.map(w => Object.assign({}, w, { owner: m(w.owner) })); V.encl = S.encl.map(([id, e]) => [id, Object.assign({}, e, { o: m(e.o) })]); }
  V.ev = [];
  for (const e of S.ev) {
    if (e.type === 'pop' || e.type === 'convert' || e.type === 'trade') continue;
    if ((e.type === 'toast' || e.type === 'end') && e.to != null && e.to !== pid) continue;
    const f = Object.assign({}, e);
    for (const k of ['by', 'owner', 'from', 'to', 'id']) if (typeof f[k] === 'number') f[k] = m(f[k]);
    if (f.reg) f.reg = Object.assign({}, f.reg, { owner: m(f.reg.owner) });
    if (f.type === 'relicHold' && typeof f.k === 'number') f.k = m(f.k);
    V.ev.push(f);
  }
  return V;
}
function broadcast(r, full) {
  const S = snapshot(r, full);
  for (const c of r.clients) sendTo(c, Object.assign({ t: 'st', full, ack: c.ack || 0 }, view(S, c.pid)));
}

/* ---------- messages des joueurs ---------- */
function onMsg(c, m) {
  if (m.t === 'hello') { c.name = String(m.name || 'Joueur').slice(0, 14) || 'Joueur'; if (TC.badName(c.name)) c.name = 'Joueur'; c.uid = String(m.uid || '').slice(0, 24); return; } // pseudos racistes refusés
  if (m.t === 'create') { const r = makeRoom(false, !!m.bots); joinRoom(c, r); return; }
  if (m.t === 'join') { const r = rooms.get(String(m.code || '').toUpperCase().trim()); if (!r || r.pub) return sendTo(c, { t: 'err', msg: 'Aucun salon avec ce code.' }); joinRoom(c, r); return; }
  if (m.t === 'offers') { sendTo(c, { t: 'offers', list: offerList(), mine: null }); return; }
  if (m.t === 'pjoin') { const r = offers.find(x => x && x.code === m.code); if (!r || r.started) return sendTo(c, { t: 'err', msg: 'Cette carte vient de partir, choisissez-en une autre.' }); if (c.room === r) return; joinRoom(c, r); return; }
  if (m.t === 'teams') { const r = c.room; if (r && !r.pub && !r.started && r.clients[0] === c && [0, 2, 4].includes(m.n)) { r.teams = m.n; r.clients.forEach(x => { x.team = null; }); r.clients.forEach(x => { x.team = r.teams ? nextTeam(r, x) : 0; }); lobby(r); } return; }
  if (m.t === 'myteam') { const r = c.room; if (r && !r.pub && !r.started && r.teams) { c.team = ((c.team || 0) + 1) % r.teams; lobby(r); } return; }
  if (m.t === 'mode') { const r = c.room; if (r && !r.pub && !r.started && r.clients[0] === c && ['classic', 'tide', 'relic'].includes(m.mode)) { r.mode = m.mode; lobby(r); } return; }
  if (m.t === 'map') { const r = c.room; if (r && !r.pub && !r.started && r.clients[0] === c && (m.map === 'random' || TC.MAPS[m.map])) { r.map = m.map; lobby(r); } return; }
  if (m.t === 'bots') { const r = c.room; if (r && !r.started && r.clients[0] === c) { r.bots = !!m.on; lobby(r); } return; }
  if (m.t === 'startgame') { const r = c.room; if (r && !r.started && r.clients[0] === c) startRoom(r); return; }
  if (m.t === 'leave') { leave(c, true); return; }
  if (m.t === 'rejoin') { rejoin(c, m.code, String(m.key || '')); return; }
  const r = c.room; if (!r || !r.started || !r.G) return;
  const G = r.G, pid = c.pid, mp = id => M(id, pid);
  if (m.t === 'ready') { c.ready = true; if (process.env.DEBUG) console.log('ready', c.name); return; }
  if (m.t !== 'cmd' || !Array.isArray(m.a)) return;
  if (process.env.DEBUG) console.log('cmd', c.name, m.f, JSON.stringify(m.a));
  const a = m.a;
  const order = o => { if (o == null) return null; if (!c.orders.has(o)) c.orders.set(o, TC.newOrder(G)); return c.orders.get(o); };
  try {
    switch (m.f) {
      case 'send': { const s = G.tiles[a[0]]; if (!s) break; TC.send(G, pid, a[0], a[1], a[2] | 0, a[5] ? TC.reach(G, s, true) : null, a[3] | 0, order(a[4]), !!a[5]); break; }
      case 'build': TC.build(G, pid, a[0], a[1]); break;
      case 'upgrade': TC.upgrade(G, pid, a[0]); break;
      case 'setRally': TC.setRally(G, pid, a[0], a[1]); break;
      case 'cast': TC.cast(G, pid, a[0], a[1]); break;
      case 'buyPotion': TC.buyPotion(G, pid, a[0]); break;
      case 'buyMage': TC.buyMage(G, pid, a[0]); break;
      case 'demolish': TC.demolish(G, pid, a[0]); break;
      case 'proposeAlly': TC.proposeAlly(G, pid, mp(a[0])); break;
      case 'breakAlly': TC.breakAlly(G, pid, mp(a[0])); break;
      case 'answerAlly': TC.answerAlly(G, mp(a[0]), pid, !!a[1]); break;
      case 'setCiv': TC.setCiv(G, pid, a[0]); break;
      case 'toggleGate': TC.toggleGate(G, pid, a[0] | 0); break;
      case 'emote': TC.emote(G, pid, String(a[0])); break;
      case 'chooseSpawn': { const ok = TC.chooseSpawn(G, a[0], pid); if (process.env.DEBUG) console.log('spawn', pid, a[0], ok, G.phase, G.tiles[a[0]] && G.tiles[a[0]].type); break; }
    }
  } catch (e) { console.error('commande', m.f, e.message); }
  if (m.q > (c.ack || 0)) c.ack = m.q | 0; // l'ordre est traité : le client peut arrêter de le rejouer
}

// parties rapides : départ automatique après 20 s
offersTick(); setInterval(offersTick, 1000);

loadStats().finally(() => server.listen(PORT, () => console.log('Hexaume en ligne sur le port ' + PORT + ' · statistiques : ' + store)));
