/* Hexaume — page de statistiques privée (/admin), rendue côté serveur, sans dépendance */
'use strict';
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmt = n => Math.round(n).toLocaleString('fr-FR');
const pct = (a, b) => b ? Math.round(100 * a / b) + ' %' : '–';
const dur = s => { s = Math.round(s || 0); if (s < 60) return s + ' s'; const m = Math.round(s / 60); if (m < 60) return m + ' min'; const h = Math.floor(m / 60); return h + ' h ' + String(m % 60).padStart(2, '0'); };
const ago = t => { const s = (Date.now() - t) / 1000; if (s < 60) return 'à l’instant'; if (s < 3600) return `il y a ${Math.round(s / 60)} min`; if (s < 86400) return `il y a ${Math.round(s / 3600)} h`; return `il y a ${Math.round(s / 86400)} j`; };
const paris = (t, o) => new Date(t).toLocaleString('fr-FR', Object.assign({ timeZone: 'Europe/Paris' }, o));
const dayKey = off => new Date(Date.now() - off * 86400000).toISOString().slice(0, 10);

// petit graphique en barres (+ courbe optionnelle), SVG pur
function bars(labels, a, b, opt = {}) {
  const W = 640, H = opt.h || 190, P = { l: 30, r: 10, t: 12, b: 24 }, n = labels.length;
  const max = Math.max(1, ...a, ...(b || [])), cw = (W - P.l - P.r) / n, y = v => H - P.b - (H - P.t - P.b) * v / max;
  const step = Math.max(1, Math.ceil(n / 8)), ticks = [0, max / 2, max].map(v => Math.round(v));
  let g = ticks.map(v => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${P.l - 6}" y="${y(v) + 4}" class="ax" text-anchor="end">${v}</text>`).join('');
  g += a.map((v, i) => `<rect x="${P.l + i * cw + cw * 0.18}" y="${y(v)}" width="${cw * 0.64}" height="${Math.max(0, H - P.b - y(v))}" rx="2" class="${opt.cls || 'b1'}"><title>${labels[i]} : ${v}</title></rect>`).join('');
  if (b) g += `<polyline class="ln" points="${b.map((v, i) => `${P.l + i * cw + cw / 2},${y(v)}`).join(' ')}"/>` + b.map((v, i) => `<circle cx="${P.l + i * cw + cw / 2}" cy="${y(v)}" r="2.6" class="dot"><title>${labels[i]} : ${v}</title></circle>`).join('');
  g += labels.map((l, i) => (i % step === 0 && n - 1 - i >= step * 0.7) || i === n - 1 ? `<text x="${P.l + i * cw + cw / 2}" y="${H - 6}" class="ax" text-anchor="middle">${l}</text>` : '').join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="ch">${g}</svg>`;
}
function spark(vals) {
  const W = 120, H = 34, max = Math.max(1, ...vals), n = vals.length;
  const pts = vals.map((v, i) => `${(i / Math.max(1, n - 1)) * W},${H - 3 - (H - 6) * v / max}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" class="sp"><polyline points="0,${H} ${pts} ${W},${H}" class="spf"/><polyline points="${pts}" class="spl"/></svg>`;
}
function share(obj, names) {
  const ent = Object.entries(obj).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), tot = ent.reduce((s, [, v]) => s + v, 0);
  if (!tot) return '<p class="mut">Pas encore de données.</p>';
  return ent.map(([k, v]) => `<div class="sh"><div class="shl"><span>${esc(names && names[k] || k)}</span><b>${fmt(v)} <i>${pct(v, tot)}</i></b></div><div class="shb"><i style="width:${100 * v / ent[0][1]}%"></i></div></div>`).join('');
}

module.exports = function adminPage(S, live) {
  const users = Object.entries(S.users || {}).map(([id, u]) => Object.assign({ id }, u));
  const players = users.filter(u => u.g > 0), now = Date.now();
  const act = d => players.filter(u => now - u.l < d * 86400000).length;
  const back = players.filter(u => u.d >= 2).length;
  const D = k => (S.daily || {})[k] || {};
  const days = Array.from({ length: 30 }, (_, i) => dayKey(29 - i)), lab = days.map(d => d.slice(8) + '/' + d.slice(5, 7));
  const activeS = days.map(d => D(d).active || 0), gamesS = days.map(d => (D(d).games || 0) + (D(d).solo || 0)), newS = days.map(d => D(d).nu || 0), visS = days.map(d => D(d).visitors || 0);
  let cum = players.filter(u => u.f < new Date(days[0]).getTime()).length; const cumS = newS.map(v => (cum += v));
  const t = D(dayKey(0)), totGames = (S.games || 0) + (S.solo || 0);
  const top = players.sort((a, b) => b.g - a.g || b.p - a.p).slice(0, 15);
  const kpi = (v, l, sub, sp) => `<div class="kp"><span class="kl">${l}</span><b>${v}</b>${sub ? `<span class="ks">${sub}</span>` : ''}${sp || ''}</div>`;
  const modeNames = { solo: 'Solo contre les bots', pub: 'En ligne · partie publique', priv: 'En ligne · salon privé', teams: 'En ligne · par équipes' };
  const rec = (S.recent || []).slice(0, 20).map(g => `<tr><td>${paris(g.at, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td><td>${g.humans.map(esc).join(', ')}</td><td><span class="tag ${g.solo ? 'ts' : 'to'}">${g.solo ? 'Solo' : 'En ligne'}</span> ${esc(g.map || 'Aléatoire')}</td><td>${g.dur != null ? dur(g.dur) : '<span class="mut">en cours / quittée</span>'}</td><td>${g.winner ? esc(g.winner) : '–'}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">Aucune partie pour l’instant</td></tr>';
  const topRows = top.map((u, i) => `<tr><td class="rk">${i + 1}</td><td>${esc(u.n || 'Sans pseudo')}</td><td>${u.g}</td><td>${u.s} / ${u.o}</td><td>${u.w}</td><td>${dur(u.p)}</td><td>${u.d}</td><td class="mut">${ago(u.l)}</td></tr>`).join('') || '<tr><td colspan="8" class="mut">Aucun joueur pour l’instant</td></tr>';
  const liveRows = live.map(r => `<tr><td>${esc(r.code)}</td><td>${esc(r.state)}</td><td>${r.names.map(esc).join(', ') || '–'}</td><td>${r.min}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">Aucune partie en cours</td></tr>';
  const hours = (S.hours || []).length === 24 ? S.hours : new Array(24).fill(0);

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="30"><meta name="robots" content="noindex"><title>Hexaume · Statistiques</title>
<style>
:root{--bg:#0d1117;--card:#151b24;--line:#232c39;--tx:#e6e9ef;--mut:#8b95a5;--acc:#e0b84a;--acc2:#5aa9e6;--good:#3fb97e;--red:#e0453a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:1180px;margin:0 auto;padding:22px 18px 40px}
header{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:18px}
h1{margin:0;font:700 24px/1.1 Georgia,"Times New Roman",serif;letter-spacing:.2px}h1 span{color:var(--red)}
.sub{color:var(--mut);font-size:12.5px;margin-top:4px}.live{display:inline-flex;align-items:center;gap:6px}.live i{width:7px;height:7px;border-radius:50%;background:var(--good);box-shadow:0 0 0 3px rgba(63,185,126,.18)}
.btn{display:inline-block;padding:8px 14px;border-radius:999px;background:var(--acc);color:#231a05;font-weight:700;text-decoration:none;font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:14px}
.kp{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;position:relative;overflow:hidden;min-height:104px}
.kp b{display:block;font-size:28px;font-weight:700;letter-spacing:-.5px;margin:4px 0 2px;font-variant-numeric:tabular-nums}.kl{color:var(--mut);font-size:12px;text-transform:uppercase;letter-spacing:.6px}.ks{color:var(--mut);font-size:12.5px}.ks em{color:var(--good);font-style:normal;font-weight:600}
.kp.hero{background:linear-gradient(135deg,#1d2533,#151b24);border-color:#3a3220}.kp.hero b{font-size:38px;color:var(--acc)}
.sp{position:absolute;right:10px;bottom:8px;width:120px;height:34px}.spl{fill:none;stroke:var(--acc2);stroke-width:1.6}.spf{fill:rgba(90,169,230,.12);stroke:none}
.grid{display:grid;grid-template-columns:2fr 1fr;gap:12px;margin-bottom:12px}.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:12px}
@media(max-width:860px){.grid,.grid3{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}.card h2{margin:0 0 2px;font-size:14.5px;font-weight:650}.card .cap{color:var(--mut);font-size:12px;margin-bottom:10px}
.lg{display:flex;gap:14px;font-size:12px;color:var(--mut);margin:-2px 0 6px}.lg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.ch{width:100%;height:auto;display:block}.gl{stroke:var(--line);stroke-width:1}.ax{fill:var(--mut);font-size:10px}.b1{fill:var(--acc2);opacity:.85}.b2{fill:var(--acc);opacity:.85}.ln{fill:none;stroke:var(--acc);stroke-width:2}.dot{fill:var(--acc)}
.sh{margin:9px 0}.shl{display:flex;justify-content:space-between;font-size:13px}.shl i{color:var(--mut);font-style:normal;font-weight:400;margin-left:4px}.shb{height:6px;background:#1e2633;border-radius:4px;margin-top:5px;overflow:hidden}.shb i{display:block;height:100%;background:linear-gradient(90deg,var(--acc2),var(--acc));border-radius:4px}
.stat{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--line);font-size:13.5px}.stat:last-child{border:0}.stat b{font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;font-size:13px}th{color:var(--mut);font-weight:500;text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);font-size:12px;white-space:nowrap}td{padding:8px;border-bottom:1px solid #1c2430;font-variant-numeric:tabular-nums}tr:last-child td{border-bottom:0}
.tw{overflow-x:auto}.rk{color:var(--acc);font-weight:700}.mut{color:var(--mut)}.tag{font-size:11px;padding:2px 7px;border-radius:999px;margin-right:4px}.ts{background:rgba(90,169,230,.15);color:var(--acc2)}.to{background:rgba(224,184,74,.15);color:var(--acc)}
.full{margin-bottom:12px}
</style></head><body><div class="wrap">
<header><div><h1>Hex<span>aume</span> · Statistiques</h1><div class="sub"><span class="live"><i></i>${live.online} connecté${live.online > 1 ? 's' : ''} en ce moment</span> · mise à jour ${paris(now, { hour: '2-digit', minute: '2-digit' })} · actualisation toutes les 30 s</div></div><a class="btn" href="/admin/jeu">Version test (ressources illimitées)</a></header>

<div class="kpis">
${kpi(fmt(players.length), 'Joueurs différents', `${fmt(users.length)} appareils ont ouvert le jeu`, '').replace('class="kp"', 'class="kp hero"')}
${kpi(fmt(t.active || 0), 'Joueurs aujourd’hui', `<em>+${fmt(t.nu || 0)}</em> nouveaux`, spark(activeS.slice(-14)))}
${kpi(fmt(act(7)), 'Actifs sur 7 jours', `${fmt(act(30))} sur 30 jours`, '')}
${kpi(fmt(totGames), 'Parties lancées', `${fmt(S.solo || 0)} solo · ${fmt(S.games || 0)} en ligne`, spark(gamesS.slice(-14)))}
${kpi(pct(back, players.length), 'Joueurs revenus', `${fmt(back)} ont joué au moins 2 jours`, '')}
${kpi(dur(S.playT || 0), 'Temps de jeu total', `${S.ends ? dur(S.playT / S.ends) : '–'} par partie en moyenne`, '')}
</div>

<div class="grid">
<div class="card"><h2>Activité sur 30 jours</h2><div class="cap">Joueurs actifs par jour, et parties lancées</div><div class="lg"><span><i style="background:var(--acc2)"></i>Joueurs actifs</span><span><i style="background:var(--acc)"></i>Parties</span></div>${bars(lab, activeS, gamesS)}</div>
<div class="card"><h2>En bref</h2><div class="cap">Depuis le ${paris(S.since, { day: 'numeric', month: 'long', year: 'numeric' })}</div>
<div class="stat"><span>Ouvertures du jeu</span><b>${fmt(S.visits || 0)}</b></div>
<div class="stat"><span>Visiteurs aujourd’hui</span><b>${fmt(t.visitors || 0)}</b></div>
<div class="stat"><span>Visiteurs qui ont joué</span><b>${pct(players.length, users.length)}</b></div>
<div class="stat"><span>Taux de victoire</span><b>${pct(S.wins || 0, S.ends || 0)}</b></div>
<div class="stat"><span>Record de connectés</span><b>${fmt(S.peakOnline || 0)}</b></div>
<div class="stat"><span>Parties en cours</span><b>${fmt(live.started)}</b></div>
<div class="stat"><span>Participations en ligne</span><b>${fmt(S.players || 0)}</b></div>
</div></div>

<div class="grid">
<div class="card"><h2>Croissance</h2><div class="cap">Nouveaux joueurs par jour, et total cumulé</div><div class="lg"><span><i style="background:var(--acc)"></i>Nouveaux</span><span><i style="background:var(--acc)"></i>Cumul (courbe)</span></div>${bars(lab, newS, cumS, { cls: 'b2' })}</div>
<div class="card"><h2>Heures de jeu</h2><div class="cap">Parties lancées selon l’heure (Paris)</div>${bars(hours.map((_, i) => i + 'h'), hours, null, { h: 170 })}</div>
</div>

<div class="grid3">
<div class="card"><h2>Modes de jeu</h2><div class="cap">Répartition des parties</div>${share(S.modes || {}, modeNames)}</div>
<div class="card"><h2>Cartes</h2><div class="cap">Les plus jouées</div>${share(S.maps || {})}</div>
<div class="card"><h2>Civilisations</h2><div class="cap">Choix en fin de partie</div>${share(S.civs || {}, { chevaliers: 'Chevaliers', orcs: 'Orcs' })}</div>
</div>

<div class="card full"><h2>Meilleurs joueurs</h2><div class="cap">Classés par nombre de parties</div><div class="tw"><table><tr><th>#</th><th>Pseudo</th><th>Parties</th><th>Solo / en ligne</th><th>Victoires</th><th>Temps de jeu</th><th>Jours joués</th><th>Vu</th></tr>${topRows}</table></div></div>
<div class="card full"><h2>Dernières parties</h2><div class="tw"><table><tr><th>Début</th><th>Joueurs</th><th>Partie</th><th>Durée</th><th>Vainqueur</th></tr>${rec}</table></div></div>
<div class="card full"><h2>En direct</h2><div class="cap">Salons et parties en ligne en cours</div><div class="tw"><table><tr><th>Code</th><th>État</th><th>Joueurs</th><th>Durée</th></tr>${liveRows}</table></div></div>
<div class="sub">Les joueurs sont comptés grâce à un identifiant anonyme tiré au hasard par chaque appareil (aucune donnée personnelle). Comptage des joueurs différents depuis le 5 décembre 2026.</div>
</div></body></html>`;
};
