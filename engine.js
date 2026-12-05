/* TileCombat — moteur de jeu (sans DOM) */
const TC = (() => {
'use strict';
const CFG = {
  CYCLE: 10, START_TROOPS: 10, START_W: 5, START_S: 5, SPAWN_TIME: 15,
  MIN_CAPTURE: 5, CAPTURE_COST: 5, HEX_TIME: 3.0, NEUTRAL_CAPTURE: 2.5,
  // défense à 0 : la tuile tombe aussitôt (petite attente invisible de 3,5 s derrière une muraille)
  BATTLE_BASE: 1.0, BATTLE_K: 0.07, BATTLE_RUSH: 15, MIN_BATTLE: 0.3, MIN_BATTLE_PROT: 3.5, DEMOLISH: 8, MAX_ORDERS: 5, MAX_ATTACKS: 3, TRAITOR_TIME: 90, TRAITOR_MALUS: 0.7,
  MAX_LVL: 10, WIN_SHARE: 0.6, CRUSH_MAX: 5, CRUSH_BIG: 30,
  // Marée montante : la carte s'enfonce par l'extérieur ; Reliques : tenir 2 des 3 reliques pendant 5 min
  TIDE_FIRST: 150, TIDE_EVERY: 40, TIDE_WARN: 10, TIDE_MIN_LAND: 5, TIDE_SHARE: 0.12, TIDE_PROD: 1.35, TIDE_START_W: 60, TIDE_START_S: 60, RELIC_TIME: 300, RELICS: 3, BREACH_T: 75, GATE_GUARD: 2,
  SPAWN_DIST: 2, CAP_BASE: 10, CAP_WHEAT: 10, MIN_GARRISON: 0, // capacité d'armée = 10 + 10 par blé produit /10 s
  GOLEM_POW: 25, GOLEM_ATK: 6, GOLEM_POP: 5, GOLEM_STONE: 10, GOLEM_LVL: 10, // golem : 25 points de vie (défense) mais frappe comme 6
  GOLD_KILL: 0.15, // pièces d'or par soldat ennemi tué (au combat ou par une tour)
  MAGE_LVL: 8, MAGE_POW: 12, MAGE_ATK: 60, MAGE_GOLD: 30, MAGE_WHEAT: 50, // magicien : 12 points de vie mais frappe comme 60 ; acheté un à un à l'usine à sorts, compté parmi les golems (5 places)
  LANCER_LVL: 99, LANCER_POW: 2, LANCER_STONE: 1, // lanciers : plus produits (anciennes parties seulement)
};
const HEX = 40, SQ3 = Math.sqrt(3);
const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const TERRAIN = { plaine: 'Prairie', ble: 'Champ de blé', pierre: 'Roche', eau: 'Eau' };
const BIOME = { prairie: 'Prairie', desert: 'Désert', neige: 'Neige' };
const terrainName = t => t.type === 'plaine' ? BIOME[t.biome || 'prairie'] : TERRAIN[t.type];
const BLD = {
  hq:       { name: 'QG',       up: { w: 10, s: 10 }, g: 1.35 },
  mill:     { name: 'Moulin',   on: ['ble'],    cost: { w: 0, s: 5 },   up: { w: 12, s: 0 }, g: 1.35, time: 12 }, // les moulins s'améliorent avec du blé, les carrières avec de la pierre
  quarry:   { name: 'Carrière', on: ['pierre'], cost: { w: 0, s: 5 },   up: { w: 0, s: 12 }, g: 1.35, time: 12 },
  bastion:  { name: 'Bastion',  on: ['plaine', 'ble', 'pierre'], cost: { w: 0, s: 5 },   up: { w: 0, s: 10 }, g: 1.35, time: 20 },
  tower:    { name: 'Tour',     on: ['plaine', 'ble', 'pierre'], cost: { w: 0, s: 8 },   up: { w: 12, s: 0 }, g: 1.35, time: 20 },
  arcane:   { name: 'Usine à sorts', on: ['plaine', 'ble', 'pierre'], cost: { w: 0, s: 90 }, up: { w: 30, s: 0 }, g: 1.35, time: 45 },
  barracks: { name: 'Caserne',  on: ['plaine', 'ble', 'pierre'], cost: { w: 0, s: 20 }, up: { w: 12, s: 0 }, g: 1.35, time: 25 },
  port:     { name: 'Port',     on: ['plaine', 'ble', 'pierre'], coast: true, cost: { w: 0, s: 10 }, up: { w: 5, s: 5 }, g: 1.35 },
};
// sorts : achetés en pièces d'or ; débloqués par le niveau de la meilleure usine à sorts
const SPELL = {
  burn:   { name: 'Terre brûlée', lvl: 1,  cost: 5, wheat: 25,  cd: 25, r: 1, dur: 30, slow: 0.4, dps: 0.6, range: 99, desc: 'ralentit et brûle les ennemis dans la zone' },
  bolt:   { name: 'Foudre',       lvl: 5,  cost: 35, wheat: 30, cd: 35, range: 99, desc: 'tue la moitié de l’armée d’une tuile ennemie' },
  shield: { name: 'Bulle de protection', lvl: 3, cost: 25, wheat: 40, cd: 0, range: 99, own: true, desc: 'protège une de vos tuiles de la foudre ; se brise sous le plasma ou la bombe' },
  plasma: { name: 'Plasma',       lvl: 10, cost: 50, wheat: 0, cd: 60, range: 99, desc: 'détruit un bâtiment ennemi (sauf QG) et les troupes qui s’y trouvent', delay: 0.6 },
  atomic: { name: 'I am atomic',  lvl: 10, cost: 200, wheat: 0, cd: 0, range: 99, desc: 'explosion nucléaire : tout est détruit sur 7 tuiles (le château d’un QG résiste, pas ses troupes)', delay: 0.4 },
};
const FX = {
  hqProd: L => 1,
  hqDef: L => 1.5,
  hqCap: L => 10,
  tile: 0.5,
  mill: L => 1 + 0.75 * (L - 1),
  quarry: L => 1 + 0.75 * (L - 1), // même production qu'un moulin de même niveau
  port: L => 1 + 0.25 * (L - 1),
  barracks: L => 1 + 0.8 * (L - 1), // niv. 9 : 7,4 soldats par cycle
  bastionDef: L => 1.35 + 0.045 * (L - 1), // niv. 10 : ×1,75
  bastionZone: L => L >= 7 ? 2 : 1,
  bastionGuard: L => 6 + 1.5 * (L - 1), // garnison fixe : 6 → 19
  wallGuard: L => Math.round(3 + 1.1 * (L - 1)), // garde des remparts sur chaque tuile protégée par une muraille : 3 → 13
  wallDef: L => 1.15 + 0.02 * (L - 1) + (L >= 5 ? 0.07 : 0) + (L >= 10 ? 0.1 : 0), // paliers aux niveaux 5 et 10
  // tour : archers (1-4), canon (5-9), mage (10) ; tire sur les ennemis en marche ou à l'assaut dans sa portée
  // caserne : des soldats du niveau 1 au niveau 9, plus nombreux à chaque niveau ; uniquement des golems au niveau 10
  barracksKind: L => L >= CFG.GOLEM_LVL ? 'golem' : 'soldat',
  lancers: L => 0,
  towerKind: L => L >= 10 ? 'mage' : L >= 5 ? 'canon' : 'archer',
  towerRange: L => L >= 10 ? 3 : 2,
  towerReload: L => L >= 10 ? 2.5 : L >= 5 ? 3.5 : 2,
  towerDmg: L => L >= 10 ? 6 : L >= 5 ? 2.5 + 0.5 * (L - 5) : 1 + 0.25 * (L - 1),
  towerTargets: L => L >= 10 ? 2 : 1,
};
const HEAVY_CD = 5; // après un plasma ou une bombe, 5 s avant d'en relancer un
const DIFF = {
  facile:    { think: 3.4, aggro: 420, margin: 1.9,  sends: 1, econ: 0.4, keep: 0.5, spells: 0.25, err: 0.14 },
  normal:    { think: 1.6, aggro: 150, margin: 1.3,  sends: 3, econ: 0.85, keep: 0.35, err: 0.08 },
  difficile: { think: 1.0, aggro: 70,  margin: 1.12, sends: 5, econ: 1,    keep: 0.3, err: 0.04 },
};
const COLORS = ['#3b82f6', '#ef4444', '#a855f7', '#f97316', '#ec4899', '#06b6d4', '#facc15', '#334155'];
// mode équipes : chaque équipe a sa famille de couleurs, pour reconnaître ses coéquipiers d'un coup d'œil
// (une seule teinte par équipe, plus claire ou plus foncée selon le joueur)
const TEAM_COLORS = { 2: [['#3b82f6', '#1d4ed8', '#7fb2fb', '#1e3a8a'], ['#ef4444', '#b91c1c', '#f98b8b', '#7f1d1d']],
  4: [['#3b82f6', '#1e3a8a'], ['#ef4444', '#991b1b'], ['#10b981', '#065f46'], ['#facc15', '#a16207']] };
const TEAM_NAMES = ['Bleus', 'Rouges', 'Verts', 'Jaunes'];
const TEAM_NAMES2 = ['Bleus', 'Rouges'];
// pseudos interdits : insultes racistes et références nazies (contournements courants : accents, chiffres, symboles, lettres doublées)
const BAD_NAME = ['nigg', 'niga', 'nigga', 'negro', 'negre', 'negresse', 'bougnoul', 'bougnoule', 'bicot', 'youpin', 'youtre', 'chinetoque', 'chintok', 'niakoue', 'bamboula', 'macaque', 'sousrace', 'kike', 'chink', 'wetback', 'beaner', 'hitler', 'nazi', 'siegheil', 'heilhit', 'whitepower', 'whitepride', 'kkk', 'kukluxklan', 'shoah', 'holocaust', 'gaschamb', 'chambreagaz', 'auschwitz', 'salenoir', 'salearabe', 'salejuif', 'salebeur', 'salerebeu', 'salechinois', 'saleblanc', 'saleportugais', 'salemusulman', 'saleroumain', 'salegitan', 'mortauxjuifs', 'mortauxarabes', 'mortauxnoirs'];
function badName(n) {
  if (/1\s*4\s*[^a-z0-9]?\s*8\s*8/i.test(n)) return true;
  let s = String(n).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  s = s.replace(/[0@4]/g, m => ({ '0': 'o', '@': 'a', '4': 'a' })[m]).replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[5$]/g, 's').replace(/7/g, 't').replace(/9/g, 'g');
  s = s.replace(/[^a-z]/g, '');
  const t = s.replace(/(.)\1+/g, '$1');
  return BAD_NAME.some(w => { const c = w.replace(/(.)\1+/g, '$1'); return s.includes(w) || (c.length >= 4 && t.includes(c)); });
}
const BOT_NAMES = ['Valdoria', 'Kessarie', 'Morvane', 'Ostrelie', 'Brisemont', 'Calderra', 'Nordheim', 'Sylvanor', 'Aurelia', 'Drakmar', 'Elmoria', 'Fendral', 'Grisaval', 'Hautegarde', 'Isembourg', 'Jorvik', 'Karthane', 'Lunebrume', 'Montclair', 'Nevaris', 'Orlengard', 'Pyrenor', 'Quelmont', 'Rochenoire', 'Saintval', 'Tervanne', 'Ulmerion', 'Valombre', 'Westmark', 'Ysandre', 'Zephyria', 'Arkenval', 'Boisdormant', 'Corvenne', 'Dunhallow', 'Escarlate', 'Faucombe', 'Glaceval', 'Hérimont', 'Ivrenne', 'Kalmor', 'Lormont', 'Mirevale', 'Noirsang', 'Orbelune', 'Pierrefeu', 'Ravenmoor', 'Sombreval', 'Thalmyr', 'Vermandie'];
// pseudos façon vrais joueurs : la moitié des bots en prend un
const PLAYER_NAMES = ['lucas75', 'Nathan', 'DarkNinja', 'mathis2009', 'Kenzo', 'leab', 'TomLeRoi', 'enzo13', 'Chloé', 'rayan93', 'Jules', 'MaxouGamer', 'Inès', 'NoahFR', 'yanis', 'Paulo', 'sarahd', 'HugoLyon', 'kevin59', 'Ethan', 'mehdi92', 'LouLou', 'theomrt', 'Gabin', 'zoe31', 'BigBoss', 'adam', 'Nono', 'LouisBzh', 'Camille', 'Arthur', 'Léo', 'Raphaël', 'Timéo', 'sacha', 'Liam', 'Nolan', 'evan44', 'Malo', 'Romain', 'Clément', 'Baptiste', 'Quentin', 'Antoine', 'alexis', 'Julien', 'Maxime', 'Kylian', 'Mattéo', 'Axel', 'Robin', 'victor', 'Mael', 'Noé', 'Thibault', 'Bastien', 'Florian', 'Damien', 'Kevin', 'Dylan', 'Emma', 'Jade', 'Louise', 'Alice', 'Lina', 'Rose', 'Anna', 'Mila', 'Léna', 'Manon', 'Juliette', 'Clara', 'Lucie', 'Océane', 'Eva', 'Romane', 'Lola', 'Sofia', 'nina', 'Agathe', 'Margaux', 'Pauline', 'Laura', 'Marie', 'Julie', 'Elsa', 'Maëlys', 'Yasmine', 'Sarah', 'Amandine', 'Gandalf', 'Toto', 'Kiki', 'Didou', 'Zizou', 'Poulpe', 'Chocapic', 'Biscotte', 'Flamby', 'Nounours', 'Pikachu59', 'LeChat', 'Patate', 'Croissant', 'Tartiflette', 'Raclette', 'Nutella', 'Brioche', 'Cookie', 'Mojito', 'xKiller', 'ShadowFR', 'DragonMaster', 'Sniper77', 'NightWolf', 'IronFist', 'Blaze', 'Storm', 'Viking', 'Spartan', 'Samouraï', 'Ninja62', 'GhostRider', 'Phoenix', 'Titan', 'Kraken', 'Loup', 'Faucon', 'Renard', 'Ours', 'jeje', 'fifou', 'titi', 'momo', 'juju', 'loulou', 'bibi', 'dede', 'nono33', 'gigi', 'papy', 'tonton', 'chef', 'boss13', 'roi', 'captain', 'pro', 'noob', 'gg', 'mimi'];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hexDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.q + a.r - b.q - b.r) + Math.abs(a.r - b.r)) / 2;

/* ---------- Carte ---------- */
function landConnected(tiles) {
  let start = -1, total = 0;
  for (const t of tiles) if (t.type !== 'eau') { total++; if (start < 0) start = t.id; }
  if (start < 0) return true;
  const seen = new Uint8Array(tiles.length), st = [start]; seen[start] = 1; let n = 0;
  while (st.length) {
    const id = st.pop(); n++;
    for (const j of tiles[id].nb) if (!seen[j] && tiles[j].type !== 'eau') { seen[j] = 1; st.push(j); }
  }
  return n === total;
}
function bridgeIslands(tiles) {
  for (let pass = 0; pass < 8; pass++) {
    const comp = new Int32Array(tiles.length).fill(-1), sizes = []; let ci = 0;
    for (const t of tiles) {
      if (t.type === 'eau' || comp[t.id] >= 0) continue;
      const st = [t.id]; comp[t.id] = ci; let size = 0;
      while (st.length) { const id = st.pop(); size++; for (const j of tiles[id].nb) if (tiles[j].type !== 'eau' && comp[j] < 0) { comp[j] = ci; st.push(j); } }
      sizes.push(size); ci++;
    }
    if (ci < 2) return;
    const main = sizes.indexOf(Math.max(...sizes));
    let linked = false;
    for (let c = 0; c < ci; c++) {
      if (c === main || sizes[c] < 5) continue;
      // parcours en largeur à travers l'eau, au plus 3 cases, jusqu'à une autre terre
      const prev = new Map(), q = []; for (const t of tiles) if (comp[t.id] === c) { prev.set(t.id, -1); q.push([t.id, 0]); }
      let hit = -1;
      for (let i = 0; i < q.length && hit < 0; i++) {
        const [id, d] = q[i];
        for (const j of tiles[id].nb) {
          if (prev.has(j)) continue;
          if (tiles[j].type !== 'eau') { if (comp[j] !== c) { prev.set(j, id); hit = j; break; } continue; }
          if (d < 3) { prev.set(j, id); q.push([j, d + 1]); }
        }
      }
      if (hit < 0) continue;
      for (let k = prev.get(hit); k >= 0 && tiles[k].type === 'eau'; k = prev.get(k)) tiles[k].type = 'plaine';
      linked = true; break;
    }
    if (!linked) return;
  }
}
function tryWater(tiles, t) {
  if (t.type === 'eau') return false;
  const prev = t.type; t.type = 'eau';
  if (landConnected(tiles)) return true;
  t.type = prev; return false;
}

// ---------- cartes personnalisées : contours en (longitude, latitude), simplifiés ----------
// land : polygones de terre ; water : lacs ou mers intérieures retirés ; rivers : fleuves tracés en eau (des ponts restent pour garder la terre d'un seul tenant)
// size : nombre de tuiles de terre visé ; biome(lon, lat) : neige / désert / prairie
const MAPS = {
  france: {
    name: 'France', size: 240, lakes: 2,
    land: [[[1.6,50.95],[2.5,51.1],[3.2,50.75],[4.2,50.05],[4.9,49.8],[5.8,49.5],[6.4,49.45],[7.6,49.05],[8.2,48.97],[7.6,47.6],[7.0,47.45],[6.1,46.25],[7.0,45.9],[6.6,45.1],[7.0,44.2],[7.5,43.8],[6.6,43.1],[5.4,43.2],[4.6,43.4],[3.2,43.0],[3.1,42.45],[1.7,42.5],[0.6,42.7],[-1.0,43.0],[-1.8,43.4],[-1.4,44.4],[-1.2,45.6],[-2.0,46.8],[-2.5,47.3],[-4.4,47.85],[-4.8,48.4],[-4.0,48.72],[-3.0,48.82],[-2.0,48.62],[-1.5,48.7],[-1.9,49.7],[-1.25,49.65],[-1.1,49.4],[0.1,49.45],[0.6,49.88],[1.5,50.2]],
           [[9.45,43.0],[9.55,42.1],[9.2,41.4],[8.6,41.85],[8.65,42.6],[9.0,42.95]]],
    biome: (x, y) => (y < 43.1 && x < 3.2) || (x > 5.9 && y < 46.3 && y > 44.0) ? 'neige' : 'prairie',
  },
  europe: {
    name: 'Europe', size: 380, lakes: 0,
    land: [
      [[-5.6,36.0],[-6.3,36.6],[-7.4,37.2],[-8.9,37.0],[-8.8,38.5],[-9.45,39.4],[-8.7,41.0],[-8.9,42.1],[-9.3,43.0],[-8.0,43.7],[-5.8,43.6],[-3.8,43.4],[-1.8,43.4],[-1.2,45.6],[-2.0,46.8],[-4.8,48.4],[-3.0,48.8],[-1.6,49.7],[0.1,49.4],[1.6,50.9],[3.2,51.3],[4.2,51.9],[4.7,52.9],[6.9,53.4],[8.6,53.9],[8.6,55.0],[8.1,55.6],[8.2,56.8],[10.6,57.7],[10.5,56.5],[12.6,55.7],[12.0,54.9],[11.0,54.0],[13.5,54.5],[14.3,53.9],[16.0,54.3],[18.6,54.8],[19.6,54.5],[21.0,55.3],[21.1,57.0],[22.5,57.7],[24.1,57.0],[24.4,58.3],[23.5,58.9],[24.8,59.5],[28.0,59.5],[30.0,59.9],[31.0,59.9],[31.0,52.0],[30.5,50.5],[30.7,46.5],[29.7,45.2],[28.7,44.2],[28.0,43.2],[27.9,42.0],[29.0,41.2],[28.0,41.0],[26.6,40.6],[26.0,40.8],[24.0,40.9],[22.9,40.6],[22.6,39.5],[23.0,38.7],[23.7,37.9],[23.1,37.5],[23.2,36.5],[22.4,36.4],[21.7,36.8],[21.3,37.6],[21.1,38.3],[20.7,39.0],[20.0,39.7],[19.4,40.4],[19.4,41.8],[18.5,42.4],[17.0,43.3],[15.2,44.2],[14.3,45.0],[13.6,45.7],[12.3,45.3],[12.3,44.2],[13.6,43.5],[14.2,42.5],[15.1,41.9],[16.2,41.8],[16.9,41.1],[18.0,40.6],[18.5,40.1],[18.3,39.8],[17.2,40.45],[16.6,40.1],[17.1,39.1],[16.6,38.4],[16.1,37.95],[15.65,37.95],[15.85,38.6],[16.15,38.7],[15.9,39.3],[15.75,39.9],[15.6,40.05],[14.75,40.65],[14.3,40.8],[13.8,41.2],[12.6,41.45],[12.2,41.8],[11.6,42.3],[11.1,42.5],[10.5,43.0],[10.3,43.6],[10.1,44.0],[9.5,44.1],[8.9,44.4],[8.2,43.9],[7.5,43.8],[6.6,43.1],[5.4,43.2],[4.6,43.4],[3.2,43.0],[3.1,42.4],[3.2,41.9],[2.2,41.4],[0.9,41.0],[-0.3,39.5],[0.2,38.7],[-0.5,38.3],[-1.0,37.6],[-2.1,36.7],[-4.4,36.7],[-5.3,36.1]],
      [[7.0,58.0],[5.6,58.9],[5.0,60.4],[5.2,62.0],[8.0,63.4],[10.4,64.4],[12.4,66.0],[14.4,67.3],[16.0,68.5],[18.9,69.6],[23.7,70.6],[25.8,71.1],[28.5,70.9],[31.0,69.8],[30.5,67.0],[30.5,64.0],[31.0,62.0],[31.0,60.1],[28.0,60.5],[24.9,60.2],[22.2,60.4],[21.4,61.0],[21.4,62.3],[22.5,63.3],[25.4,65.0],[24.2,65.8],[22.2,65.6],[21.0,64.4],[19.0,63.5],[17.3,61.7],[17.5,60.6],[18.8,60.0],[18.0,59.3],[16.6,57.8],[16.5,56.6],[16.0,56.2],[14.2,55.4],[12.9,55.6],[12.5,56.5],[11.9,57.7],[11.2,58.9],[10.6,59.9],[10.0,59.0],[8.5,58.3]],
      [[-5.7,50.1],[-3.0,50.6],[-1.0,50.7],[1.4,51.2],[1.7,52.6],[0.3,53.3],[-0.1,54.1],[-1.4,55.0],[-2.0,55.9],[-2.8,56.3],[-1.8,57.5],[-3.3,58.6],[-5.0,58.6],[-5.6,57.5],[-5.6,56.3],[-4.9,55.0],[-3.4,54.9],[-3.0,53.8],[-4.6,53.3],[-4.2,52.4],[-5.2,51.8],[-4.2,51.6],[-3.0,51.5],[-4.5,51.0]],
      [[-6.0,52.2],[-6.1,53.4],[-5.9,54.6],[-6.2,55.2],[-7.3,55.4],[-8.5,54.9],[-10.0,54.2],[-9.9,53.4],[-9.4,52.6],[-10.4,51.9],[-9.5,51.5],[-8.0,51.8],[-6.4,52.2]],
      [[15.6,38.3],[15.2,37.5],[15.1,36.7],[14.3,36.9],[12.4,37.8],[12.6,38.1],[13.4,38.2],[14.5,38.05]],
      [[9.6,41.2],[9.8,40.0],[9.6,39.1],[8.6,38.9],[8.4,39.9],[8.2,40.9]],
      [[9.45,43.0],[9.55,42.1],[9.2,41.4],[8.6,41.85],[8.65,42.6],[9.0,42.95]],
    ],
    biome: (x, y) => y > 61 ? 'neige' : y < 38.6 && x < 0 ? 'desert' : (x > 6 && x < 13.5 && y > 45.7 && y < 47.5) ? 'neige' : 'prairie',
  },
  paris: {
    name: 'Paris', size: 230, lakes: 0,
    land: [[[2.2245,48.865],[2.231,48.878],[2.283,48.879],[2.296,48.889],[2.313,48.896],[2.345,48.9],[2.37,48.901],[2.388,48.899],[2.399,48.888],[2.407,48.877],[2.411,48.864],[2.413,48.847],[2.43,48.845],[2.45,48.846],[2.47,48.838],[2.468,48.827],[2.455,48.819],[2.435,48.82],[2.42,48.825],[2.405,48.823],[2.395,48.821],[2.369,48.821],[2.359,48.819],[2.342,48.816],[2.326,48.822],[2.306,48.827],[2.29,48.832],[2.275,48.834],[2.264,48.838],[2.255,48.842],[2.245,48.842],[2.23,48.847],[2.225,48.855]]],
    rivers: [[[2.415,48.822],[2.39,48.83],[2.37,48.843],[2.355,48.852],[2.342,48.857],[2.32,48.863],[2.3,48.862],[2.288,48.856],[2.278,48.848],[2.262,48.839]]],
    biome: () => 'prairie',
  },
  italie: {
    name: 'Italie', size: 240, lakes: 1,
    land: [
      [[7.0,45.9],[7.9,45.95],[8.4,46.45],[9.3,46.5],[10.1,46.6],[10.5,46.9],[11.2,47.0],[12.1,47.1],[12.7,46.7],[13.7,46.5],[13.6,45.8],[13.0,45.65],[12.3,45.3],[12.4,44.8],[12.3,44.2],[13.6,43.5],[14.2,42.5],[15.1,41.9],[16.2,41.8],[15.9,41.5],[16.9,41.1],[18.0,40.6],[18.5,40.1],[18.35,39.8],[18.0,40.05],[17.2,40.45],[16.6,40.1],[16.6,39.6],[17.1,39.1],[16.6,38.4],[16.1,37.95],[15.65,37.95],[15.85,38.6],[16.15,38.7],[15.9,39.3],[15.75,39.9],[15.6,40.05],[14.75,40.65],[14.3,40.8],[13.8,41.2],[12.6,41.45],[12.2,41.8],[11.6,42.3],[11.1,42.5],[10.5,43.0],[10.3,43.6],[10.1,44.0],[9.5,44.1],[8.9,44.4],[8.2,43.9],[7.5,43.8],[7.0,44.2],[6.6,45.1]],
      [[15.6,38.3],[15.2,37.5],[15.1,36.7],[14.3,36.9],[12.4,37.8],[12.6,38.1],[13.4,38.2],[14.5,38.05]],
      [[9.6,41.2],[9.8,40.0],[9.6,39.1],[8.6,38.9],[8.4,39.9],[8.2,40.9]],
    ],
    biome: (x, y) => y > 45.8 ? 'neige' : 'prairie',
  },
  afrique: {
    name: 'Afrique', size: 260, lakes: 1,
    land: [
      [[-5.9,35.8],[-2.0,35.1],[1.0,36.5],[3.0,36.8],[8.6,36.9],[10.2,37.3],[11.1,36.9],[10.2,35.0],[11.1,33.3],[13.2,32.9],[15.1,32.4],[18.0,30.8],[19.0,30.3],[20.1,32.1],[23.0,32.6],[25.0,31.6],[29.9,31.2],[32.3,31.3],[32.6,30.0],[33.5,27.5],[35.0,24.0],[37.2,21.0],[37.4,18.8],[38.8,16.0],[39.5,15.5],[41.7,13.5],[43.3,11.9],[44.0,10.4],[51.3,11.8],[50.8,10.0],[48.9,5.0],[45.3,2.0],[42.6,-0.5],[39.7,-4.0],[38.8,-6.8],[40.0,-10.5],[40.6,-14.5],[39.0,-17.0],[34.8,-19.8],[35.5,-22.5],[35.5,-24.0],[32.9,-26.0],[32.6,-28.8],[31.0,-29.9],[28.0,-32.6],[25.6,-33.9],[20.0,-34.8],[18.4,-34.3],[18.4,-33.9],[17.0,-29.5],[15.0,-27.0],[14.5,-22.9],[11.8,-18.0],[12.0,-15.0],[13.2,-12.0],[13.2,-8.8],[12.2,-6.0],[11.8,-4.8],[9.3,-1.0],[9.0,0.0],[9.6,2.0],[9.4,3.8],[8.5,4.6],[6.0,4.3],[4.0,6.4],[1.0,5.9],[-2.0,4.8],[-4.0,5.2],[-7.5,4.4],[-10.0,6.0],[-11.5,6.9],[-13.3,8.5],[-15.0,10.8],[-16.7,12.5],[-17.5,14.7],[-16.5,16.0],[-16.0,18.1],[-17.0,21.0],[-16.0,23.7],[-14.5,26.1],[-13.0,27.7],[-9.8,29.5],[-9.6,30.4],[-9.8,31.5],[-8.6,33.2],[-6.8,34.0]],
      [[49.3,-12.0],[50.5,-15.5],[49.5,-17.5],[47.0,-25.0],[45.0,-25.5],[43.7,-23.4],[44.0,-20.0],[44.5,-16.2],[47.0,-15.5],[48.0,-13.5]],
    ],
    biome: (x, y) => (y > 15 && y < 33) || (y > -27 && y < -18 && x < 24) ? 'desert' : 'prairie',
  },
  usa: {
    name: 'États-Unis', size: 260, lakes: 0,
    land: [[[-124.7,48.4],[-123.0,49.0],[-95.2,49.0],[-89.6,48.0],[-84.5,46.5],[-82.5,45.3],[-82.4,43.0],[-83.1,42.0],[-82.5,41.7],[-79.0,42.9],[-79.0,43.3],[-76.2,43.5],[-75.0,44.8],[-71.5,45.0],[-70.0,46.7],[-69.2,47.4],[-67.8,47.1],[-67.0,45.0],[-68.5,44.3],[-70.2,43.6],[-70.8,42.6],[-70.0,41.7],[-71.5,41.4],[-73.9,40.6],[-74.0,39.6],[-74.9,38.9],[-75.6,37.0],[-76.0,36.9],[-75.5,35.2],[-77.0,34.6],[-78.0,33.9],[-79.9,32.8],[-81.4,30.3],[-80.6,28.4],[-80.0,26.7],[-80.4,25.2],[-81.1,25.1],[-81.8,26.1],[-82.8,27.9],[-83.8,29.9],[-85.0,29.6],[-87.0,30.4],[-88.5,30.4],[-89.6,30.2],[-89.4,29.0],[-90.8,29.1],[-93.8,29.7],[-94.8,29.3],[-97.2,27.6],[-97.2,25.9],[-99.5,27.5],[-101.4,29.8],[-103.0,29.0],[-104.7,30.5],[-106.5,31.8],[-108.2,31.3],[-111.0,31.3],[-114.8,32.5],[-117.1,32.5],[-118.5,34.0],[-120.6,34.5],[-121.9,36.6],[-122.5,37.8],[-123.8,39.8],[-124.4,40.4],[-124.2,42.0],[-124.0,44.0],[-124.0,46.3]]],
    water: [
      [[-89.6,48.0],[-92.1,46.75],[-90.5,46.6],[-87.5,46.5],[-85.0,46.75],[-84.6,46.5]],
      [[-87.6,41.6],[-87.9,43.0],[-87.6,44.5],[-87.0,45.8],[-85.5,45.8],[-85.4,45.0],[-86.3,44.0],[-86.5,42.5],[-87.2,41.7]],
      [[-84.6,46.0],[-82.5,45.3],[-82.4,43.1],[-83.5,43.6],[-83.9,44.0],[-83.3,44.5],[-84.0,45.5]],
    ],
    biome: (x, y) => y > 45.5 ? 'neige' : x < -103 && y < 38 ? 'desert' : 'prairie',
  },
};

const MAP_KEYS = Object.keys(MAPS);
function inPoly(x, y, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const xi = P[i][0], yi = P[i][1], xj = P[j][0], yj = P[j][1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
// grille rectangulaire de tuiles qui épouse le contour d'une carte personnalisée
function shapeGrid(def, R) {
  let la = 0, n = 0; for (const P of def.land) for (const p of P) { la += p[1]; n++; } la /= n;
  const k0 = Math.cos(la * Math.PI / 180), pr = P => P.map(([x, y]) => [x * k0, -y]);
  const land = def.land.map(pr), water = (def.water || []).map(pr);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const P of land) for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, W = (x1 - x0) / 2, H = (y1 - y0) / 2;
  const inside = (u, v) => land.some(P => inPoly(u, v, P)) && !water.some(P => inPoly(u, v, P));
  const cells = sc => { const out = [], rr = Math.ceil(H / sc / (HEX * 1.5)) + 1, qq = W / sc / (HEX * SQ3);
    for (let r = -rr; r <= rr; r++) for (let q = Math.floor(-qq - r / 2) - 1; q <= Math.ceil(qq - r / 2) + 1; q++) out.push([q, r]); return out; };
  const at = (q, r, sc) => [cx + HEX * SQ3 * (q + r / 2) * sc, cy + HEX * 1.5 * r * sc];
  const count = sc => { let k = 0; for (const [q, r] of cells(sc)) { const [u, v] = at(q, r, sc); if (inside(u, v)) k++; } return k; };
  // échelle : on cherche le nombre de tuiles de terre visé
  let lo = Math.log(Math.max(W, H) / HEX / 200), hi = Math.log(Math.max(W, H) / HEX / 2);
  for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (count(Math.exp(m)) > def.size) lo = m; else hi = m; }
  const sc = Math.exp((lo + hi) / 2), tiles = [], idx = new Map();
  for (const [q, r] of cells(sc)) {
    const [u, v] = at(q, r, sc);
    tiles.push(mkTile(tiles.length, q, r, R, inside(u, v) ? 'plaine' : 'eau'));
    idx.set(q + ',' + r, tiles.length - 1);
  }
  const geo = { lonlat: t => { const [u, v] = at(t.q, t.r, sc); return [u / k0, -v]; },
    toXY: ([lon, lat]) => [(lon * k0 - cx) / sc, (-lat - cy) / sc] };
  return { tiles, idx, geo };
}
function mkTile(id, q, r, R, type) {
  return { id, q, r, x: HEX * SQ3 * (q + r / 2), y: HEX * 1.5 * r, type: type || 'plaine',
    owner: -1, troops: 0, lancers: 0, golems: 0, mages: 0, hurt: 0, tf: 0, lf: 0, b: null, siege: null, n6: null, nb: null, shade: R() };
}
function genMap(radius, seed, mapKey) {
  const R = rng(seed), def = mapKey && MAPS[mapKey] || null;
  let tiles = [], idx = new Map(), geo = null;
  if (def) ({ tiles, idx, geo } = shapeGrid(def, R));
  else for (let q = -radius; q <= radius; q++) {
    for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) {
      tiles.push(mkTile(tiles.length, q, r, R));
      idx.set(q + ',' + r, tiles.length - 1);
    }
  }
  for (const t of tiles) {
    t.n6 = DIRS.map(([dq, dr]) => { const j = idx.get((t.q + dq) + ',' + (t.r + dr)); return j === undefined ? -1 : j; });
    t.nb = t.n6.filter(j => j >= 0);
  }
  // bruit lissé → côte irrégulière
  let n = tiles.map(() => R());
  for (let k = 0; k < 3; k++) n = tiles.map(t => { let s = n[t.id], c = 1; for (const j of t.nb) { s += n[j]; c++; } return s / c; });
  let mn = Infinity, mx = -Infinity;
  for (const v of n) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  n = n.map(v => (v - mn) / (mx - mn || 1));
  const O = { q: 0, r: 0 };
  if (!def) for (const t of tiles) {
    const d = hexDist(t, O) / radius;
    t.type = (d >= 1 || d + (n[t.id] - 0.5) * 0.7 > 0.95) ? 'eau' : 'plaine';
  }
  // carte personnalisée : les îles proches sont reliées par un isthme (3 cases d'eau au plus), les autres disparaissent
  if (def) bridgeIslands(tiles);
  // plus grande île uniquement
  const comp = new Int32Array(tiles.length).fill(-1); let best = -1, bestSize = 0, ci = 0;
  for (const t of tiles) {
    if (t.type === 'eau' || comp[t.id] >= 0) continue;
    const st = [t.id]; comp[t.id] = ci; let size = 0;
    while (st.length) { const id = st.pop(); size++; for (const j of tiles[id].nb) if (tiles[j].type !== 'eau' && comp[j] < 0) { comp[j] = ci; st.push(j); } }
    if (size > bestSize) { bestSize = size; best = ci; }
    ci++;
  }
  for (const t of tiles) if (t.type !== 'eau' && comp[t.id] !== best) t.type = 'eau';

  // ressources dispersées : pas de gros amas, et du blé comme de la pierre à portée de chaque tuile
  let land = tiles.filter(t => t.type !== 'eau');
  for (const t of land) t.type = 'plaine';
  const order = shuffle(land.slice(), R);
  const near = (t, type, d) => tiles.some(u => u.type === type && hexDist(u, t) <= d);
  // petits groupes possibles (3 cases au plus), mais moins probables qu'une case isolée
  const clump = (t, type) => { const seen = new Set([t.id]), st = [t.id]; while (st.length) { for (const j of tiles[st.pop()].nb) if (!seen.has(j) && tiles[j].type === type) { seen.add(j); st.push(j); } } return seen.size; };
  const ok = (t, type) => { if (!t.nb.some(j => tiles[j].type === type)) return true; t.type = type; const n = clump(t, type); t.type = 'plaine'; return n <= 3 && R() < 0.3; };
  for (const t of order) {
    const x = R();
    if (x < 0.15 && ok(t, 'ble')) t.type = 'ble';
    else if (x < 0.27 && ok(t, 'pierre')) t.type = 'pierre';
  }
  for (const type of ['ble', 'pierre']) for (const t of order) {
    if (t.type !== 'plaine' || near(t, type, 2)) continue;
    const c = t.nb.map(j => tiles[j]).find(u => u.type === 'plaine' && !u.nb.some(k => tiles[k].type === type));
    (c || t).type = type;
  }
  // biomes des tuiles sans ressource : neige au nord, désert au sud, prairie au centre
  const ymax = Math.max(...tiles.map(t => Math.abs(t.y))) || 1;
  for (const t of tiles) {
    const v = t.y / ymax + (n[t.id] - 0.5) * 0.9;
    t.biome = def ? def.biome(...geo.lonlat(t)) : v < -0.5 ? 'neige' : v > 0.5 ? 'desert' : 'prairie';
  }
  // fleuves dessinés (la Seine à Paris…) : tracés en eau, des ponts restent là où la terre serait coupée
  if (def && def.rivers) for (const line of def.rivers) {
    const pts = line.map(geo.toXY), done = new Set();
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay), k = Math.max(1, Math.ceil(L / (HEX * 0.4)));
      for (let j = 0; j <= k; j++) {
        const x = ax + (bx - ax) * j / k, y = ay + (by - ay) * j / k;
        let best = null, bd = Infinity; for (const t of land) { const d = (t.x - x) ** 2 + (t.y - y) ** 2; if (d < bd) { bd = d; best = t; } }
        if (best && !done.has(best.id) && bd < (HEX * 1.2) ** 2) { done.add(best.id); tryWater(tiles, best); }
      }
    }
  }
  // barrières naturelles : rivières + lacs groupés (la terre reste toujours connexe)
  const nRivers = def ? 0 : radius >= 9 ? 3 : radius >= 7 ? 2 : 1;
  for (let k = 0; k < nRivers; k++) {
    const coastLand = land.filter(t => t.type !== 'eau' && t.nb.some(j => tiles[j].type === 'eau') && hexDist(t, O) > radius * 0.5);
    if (!coastLand.length) break;
    let cur = coastLand[Math.floor(R() * coastLand.length)];
    // direction vers l'intérieur
    let dir = 0, bd = 1e9;
    for (let d = 0; d < 6; d++) { const j = cur.n6[d]; if (j >= 0) { const dd = hexDist(tiles[j], O); if (dd < bd) { bd = dd; dir = d; } } }
    const len = Math.round(radius * 0.5 + R() * radius * 0.45);
    for (let s = 0; s < len; s++) {
      tryWater(tiles, cur);
      const turn = R() < 0.35 ? (R() < 0.5 ? 1 : 5) : 0;
      dir = (dir + turn) % 6;
      const j = cur.n6[dir];
      if (j < 0 || hexDist(tiles[j], O) >= radius - 1) break;
      cur = tiles[j];
    }
  }
  const nLakes = def ? (def.lakes != null ? def.lakes : Math.round(def.size / 90)) : Math.max(2, Math.round(radius * 0.6));
  for (let k = 0; k < nLakes; k++) {
    const cand = tiles.filter(t => t.type !== 'eau' && (def || hexDist(t, O) < radius * 0.7) && t.nb.every(j => tiles[j].type !== 'eau'));
    if (!cand.length) break;
    let c = cand[Math.floor(R() * cand.length)];
    const size = 2 + Math.floor(R() * 4);
    const cluster = [c];
    tryWater(tiles, c);
    for (let s = 1; s < size; s++) {
      const base = cluster[Math.floor(R() * cluster.length)];
      const opts = base.nb.map(j => tiles[j]).filter(u => u.type !== 'eau');
      if (!opts.length) continue;
      const u = opts[Math.floor(R() * opts.length)];
      if (tryWater(tiles, u)) cluster.push(u);
    }
  }
  // océan vs lac
  const ocean = new Uint8Array(tiles.length), st = [];
  for (const t of tiles) if (t.type === 'eau' && t.nb.length < 6) { ocean[t.id] = 1; st.push(t.id); }
  while (st.length) { const id = st.pop(); for (const j of tiles[id].nb) if (!ocean[j] && tiles[j].type === 'eau') { ocean[j] = 1; st.push(j); } }
  // taille des lacs : un lac de 3 cases ou plus accueille des ports
  const lake = new Int32Array(tiles.length);
  for (const t of tiles) if (t.type === 'eau' && !ocean[t.id] && !lake[t.id]) {
    const comp = [t.id]; lake[t.id] = -1;
    for (let i = 0; i < comp.length; i++) for (const j of tiles[comp[i]].nb) if (tiles[j].type === 'eau' && !ocean[j] && !lake[j]) { lake[j] = -1; comp.push(j); }
    for (const id of comp) lake[id] = comp.length;
  }
  // composantes d'eau : deux ports ne commercent que si une étendue d'eau les relie
  let wc = 0;
  for (const t of tiles) if (t.type === 'eau' && t.wc == null) {
    const st = [t.id]; t.wc = wc;
    while (st.length) for (const j of tiles[st.pop()].nb) if (tiles[j].type === 'eau' && tiles[j].wc == null) { tiles[j].wc = wc; st.push(j); }
    wc++;
  }
  for (const t of tiles) {
    t.lakeSize = lake[t.id];
    t.ocean = !!ocean[t.id];
    t.coast = t.type === 'eau' && t.nb.some(j => tiles[j].type !== 'eau');
  }
  return tiles;
}

/* ---------- Partie ---------- */
const CIVS = ['chevaliers', 'orcs'];
function mkPlayer(id, name, color, bot) {
  return { id, name, color, bot, civ: 'chevaliers', alive: true, spawn: -1, hq: -1, w: CFG.START_W, s: CFG.START_S, gold: 0, cd: {}, potions: { burn: 0, bolt: 0, shield: 0, plasma: 0, atomic: 0 }, hcd: 0, spawnAt: 0, tiles: 0,
    ai: { next: 0.4 + id * 0.23, ally: 20 + id * 7 }, elimBy: -1, st: { tilesMax: 0, troopsMade: 0, won: 0, lost: 0, kills: 0, built: 0, ups: 0 } };
}
function shuffle(a, R) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function createGame(o) {
  const seed = o.seed != null ? o.seed : Math.floor(Math.random() * 1e9);
  const tiles = genMap(o.radius, seed, o.map);
  const R = rng(seed ^ 0x9e3779b9);
  const G = { t: 0, phase: 'spawn', spawnLeft: CFG.SPAWN_TIME, playT: 0, cycleT: 0, cycles: 0, tiles, players: [], regs: [], burns: [], rid: 1, oid: 1,
    events: [], R, o, seed, land: tiles.filter(t => t.type !== 'eau').length, over: false, result: null, winner: -1, winCheck: 0,
    diff: DIFF[o.diff] || DIFF.normal, ally: new Set(), traitor: {}, props: [], ships: [] };
  G.mode = o.mode === 'tide' || o.mode === 'relic' ? o.mode : 'classic';
  if (G.mode === 'tide') { G.tideAt = CFG.TIDE_FIRST; G.sinking = []; }
  if (G.mode === 'relic') placeRelics(G);
  const cols = shuffle(COLORS.slice(), R);
  // multijoueur : o.humans = noms des joueurs humains (ids 0..n-1), les bots viennent ensuite
  const hn = o.humans && o.humans.length ? o.humans : [o.name || 'Vous'];
  hn.forEach((nm, i) => G.players.push(mkPlayer(i, nm, i === 0 && o.color ? o.color : cols[i], !!o.allBots)));
  const palette = cols.slice(hn.length);
  const kn = shuffle(BOT_NAMES.slice(), R), pn = shuffle(PLAYER_NAMES.slice(), R), names = [];
  for (let i = 0; i < kn.length; i++) names.push(kn[i], pn[i]); // un royaume sur deux, un pseudo sur deux
  const nb = (o.bots || 0) + (o.allBots ? 1 : 0), head = shuffle(names.slice(0, nb), R); names.splice(0, nb, ...head); // moitié-moitié, ordre mélangé
  for (let i = 0; i < o.bots; i++) {
    const p = mkPlayer(hn.length + i, names[i], palette[i % palette.length], true);
    p.spawnAt = 1 + R() * 11;
    G.players.push(p);
  }
  if (o.allBots) G.players[0].name = names[o.bots] || 'Aurelia';
  for (const p of G.players) if (p.bot) p.civ = G.R() < 0.5 ? 'orcs' : 'chevaliers'; // les bots tirent leur civilisation au sort
  for (const p of G.players) if (p.bot) { const k = PERS_KEYS[Math.floor(G.R() * PERS_KEYS.length)]; p.ai.pers = Object.assign({ key: k }, PERS[k]); p.ai.fav = {}; } // chaque bot a son caractère
  // mode équipes : alliances fixes entre coéquipiers (impossible de les rompre), victoire par équipe
  if (o.teams === 2 || o.teams === 4) {
    const T = o.teams, n = G.players.length, per = Math.ceil(n / T);
    const team = Array.isArray(o.teamOf) && o.teamOf.length === n ? o.teamOf.slice() : null;
    G.team = team || new Array(n).fill(-1);
    if (!team) { // humains répartis à tour de rôle, puis les bots complètent les équipes les moins remplies
      const size = new Array(T).fill(0);
      for (let i = 0; i < n; i++) { let k = 0; for (let j = 1; j < T; j++) if (size[j] < size[k]) k = j; G.team[i] = k; size[k]++; }
    }
    G.teams = T;
    const used = new Array(T).fill(0);
    for (const p of G.players) { p.team = G.team[p.id]; const pal = TEAM_COLORS[T][p.team]; p.color = pal[used[p.team]++ % pal.length]; }
    for (const a of G.players) for (const b of G.players) if (a.id < b.id && a.team === b.team) G.ally.add(akey(a.id, b.id));
    G.teamNames = T === 2 ? TEAM_NAMES2 : TEAM_NAMES;
    void per;
  }
  return G;
}
function emit(G, ev) { if (G.events.length < 300) G.events.push(ev); }
// joueurs humains (plusieurs en multijoueur) ; chaque message peut viser un seul joueur (to)
const isHuman = (G, id) => id >= 0 && !!G.players[id] && !G.players[id].bot;
const human = (G, ...ids) => ids.some(id => isHuman(G, id));
const note = (G, msg, kind, tile, extra) => emit(G, Object.assign({ type: 'toast', msg, kind: kind || 'info', tile }, extra || {}));
const noteTo = (G, to, msg, kind, tile) => { if (isHuman(G, to)) note(G, msg, kind, tile, { to }); };

function spawnDist() { return CFG.SPAWN_DIST; }
// profondeur des terres : 1 = au bord de l'eau ou de la carte, 2 = la rangée suivante, etc.
function landDepth(G) {
  const d = new Map(), q = [];
  for (const t of G.tiles) if (t.type !== 'eau' && (t.nb.length < 6 || t.nb.some(j => G.tiles[j].type === 'eau'))) { d.set(t.id, 1); q.push(t.id); }
  for (let h = 0; h < q.length; h++) { const t = G.tiles[q[h]]; for (const j of t.nb) { const u = G.tiles[j]; if (u.type !== 'eau' && !d.has(j)) { d.set(j, d.get(t.id) + 1); q.push(j); } } }
  return d;
}
// reliques : 3 tuiles éloignées les unes des autres, loin des côtes
function placeRelics(G) {
  const dep = landDepth(G), land = G.tiles.filter(t => t.type !== 'eau' && (dep.get(t.id) || 0) >= 2);
  const pool = land.length >= 6 ? land : G.tiles.filter(t => t.type !== 'eau');
  let cx = 0, cy = 0; for (const t of pool) { cx += t.x; cy += t.y; } cx /= pool.length; cy /= pool.length;
  const picks = [pool.slice().sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))[Math.floor(G.R() * 4)]];
  while (picks.length < CFG.RELICS) {
    let best = null, bs = -1;
    for (const t of pool) { if (picks.includes(t)) continue; const d = Math.min(...picks.map(p => hexDist(p, t))) + G.R() * 0.5; if (d > bs) { bs = d; best = t; } }
    picks.push(best);
  }
  G.relics = picks.map(t => t.id); for (const t of picks) t.relic = true;
  G.relicHold = {}; G.relicLead = -1;
}
function validSpawn(G, t, pid, dist) {
  if (!t || t.type === 'eau') return false;
  // Marée montante : on apparaît sur les deux rangées du bord ; Reliques : pas sur ni à côté d'une relique
  if (G.mode === 'tide') { G.depth = G.depth || landDepth(G); if ((G.depth.get(t.id) || 9) > 2) return false; }
  if (G.mode === 'relic' && G.relics && G.relics.some(id => hexDist(G.tiles[id], t) <= 2)) return false;
  const md = dist || spawnDist(G);
  for (const p of G.players) {
    if (p.id === pid || p.spawn < 0) continue;
    if (hexDist(t, G.tiles[p.spawn]) < md) return false;
  }
  return true;
}
// civilisation : se choisit pendant la phase de placement (chevaliers par défaut) ; mêmes règles, autre apparence
function setCiv(G, pid, civ) {
  const p = G.players[pid];
  if (!p || G.phase !== 'spawn' || !CIVS.includes(civ)) return false;
  p.civ = civ; return true;
}
function chooseSpawn(G, tid, pid) {
  pid = pid || 0;
  if (G.phase !== 'spawn') return false;
  const t = G.tiles[tid];
  if (!validSpawn(G, t, pid)) return false;
  G.players[pid].spawn = tid; return true;
}
function botSpawn(G, p) {
  const land = G.tiles.filter(t => t.type !== 'eau');
  for (const dist of [5, 4, 3, 2]) {
    let best = null, bs = -1;
    for (let i = 0; i < 60; i++) {
      const t = land[Math.floor(G.R() * land.length)];
      if (!validSpawn(G, t, p.id, dist)) continue;
      let md = 99, mate = 99;
      for (const o of G.players) if (o.id !== p.id && o.spawn >= 0) { const d = hexDist(t, G.tiles[o.spawn]); if (G.teams && o.team === p.team) mate = Math.min(mate, d); else md = Math.min(md, d); }
      const landN = t.nb.filter(j => G.tiles[j].type !== 'eau').length;
      // en équipes : loin des adversaires, mais près d'un coéquipier déjà placé
      const sc = Math.min(md, 7) + landN * 0.5 + G.R() * 1.5 - (G.teams && mate < 99 ? Math.max(0, mate - 4) * 0.9 : 0);
      if (sc > bs) { bs = sc; best = t; }
    }
    if (!best) best = land.find(t => validSpawn(G, t, p.id, dist));
    if (best) { p.spawn = best.id; return; }
  }
  p.alive = false;
}
function startPlay(G) {
  for (const p of G.players) if (p.spawn < 0) botSpawn(G, p);
  for (const p of G.players) {
    if (p.spawn < 0) { p.alive = false; continue; }
    const t = G.tiles[p.spawn];
    t.owner = p.id; t.troops = CFG.START_TROOPS; t.b = { t: 'hq', lvl: 1 }; p.hq = t.id; p.st.tilesMax = 1; p.tiles = 1;
    if (G.mode === 'tide') { t.b = { t: 'barracks', lvl: 1 }; t.troops = CFG.START_TROOPS * 2; p.w = Math.max(p.w, CFG.TIDE_START_W); p.s = Math.max(p.s, CFG.TIDE_START_S); } // pas de QG : une caserne de départ et des réserves
  }
  G.phase = 'play'; G.cycleT = 0;
  emit(G, { type: 'start' });
}

/* ---------- Alliances ---------- */
const akey = (a, b) => a < b ? a + '-' + b : b + '-' + a;
const allied = (G, a, b) => a !== b && a >= 0 && b >= 0 && G.ally.has(akey(a, b));
const isTraitor = (G, id) => (G.traitor[id] || 0) > G.t;
const allyCount = (G, id) => G.players.filter(p => p.alive && allied(G, id, p.id)).length;
function makeAlly(G, a, b) {
  G.ally.add(akey(a, b));
  // les assauts en cours entre alliés s'arrêtent, les troupes rentrent
  for (const t of G.tiles) if (t.siege && ((t.owner === a && t.siege.by === b) || (t.owner === b && t.siege.by === a))) t.siege = null;
  G.props = G.props.filter(p => !((p.from === a && p.to === b) || (p.from === b && p.to === a)));
  const A = G.players[a], B = G.players[b];
  noteTo(G, a, `Alliance conclue avec ${B.name}`, 'good'); noteTo(G, b, `Alliance conclue avec ${A.name}`, 'good');
  emit(G, { type: 'ally' });
}
function botAccepts(G, bot, from) {
  if (isTraitor(G, from) || (bot.ai.wronged && bot.ai.wronged[from])) return false;
  if (allyCount(G, bot.id) >= 2 || allyCount(G, from) >= 3) return false;
  const adj = G.tiles.some(t => t.owner === bot.id && t.nb.some(j => G.tiles[j].owner === from));
  const me = G.players[bot.id].tiles || 1, them = G.players[from].tiles || 1;
  let p = adj ? 0.35 : 0.65;
  if (them > me * 1.4) p += 0.25;
  if (bot.ai.focus != null && G.tiles[bot.ai.focus] && G.tiles[bot.ai.focus].owner === from) p -= 0.4;
  return G.R() < p;
}
function proposeAlly(G, from, to) {
  if (G.teams) return false; // mode équipes : alliances fixées par les équipes
  const A = G.players[from], B = G.players[to];
  if (!A || !B || !A.alive || !B.alive || from === to || allied(G, from, to)) return false;
  if (G.props.some(p => p.from === from && p.to === to)) return false;
  // un bot prend le temps de réfléchir (4 à 18 s) avant de répondre, comme un vrai joueur
  G.props.push(B.bot ? { from, to, t: G.t, at: G.t + 4 + G.R() * 14 } : { from, to, t: G.t });
  emit(G, { type: 'proposal', from, to });
  return true;
}
function answerAlly(G, from, to, yes) {
  const i = G.props.findIndex(p => p.from === from && p.to === to);
  if (i < 0) return false;
  G.props.splice(i, 1);
  if (yes && G.players[from].alive) makeAlly(G, from, to);
  else if (!yes) noteTo(G, from, `${G.players[to].name} refuse votre alliance`, 'warn');
  return true;
}
function breakAlly(G, a, b) {
  if (!allied(G, a, b) || G.teams) return false;
  G.ally.delete(akey(a, b));
  G.traitor[a] = G.t + CFG.TRAITOR_TIME;
  const B = G.players[b];
  B.ai.wronged = B.ai.wronged || {}; B.ai.wronged[a] = true;
  noteTo(G, a, `Vous rompez l'alliance avec ${B.name} : défense réduite pendant ${CFG.TRAITOR_TIME} s`, 'warn');
  noteTo(G, b, `${G.players[a].name} a rompu votre alliance ! Sa défense est affaiblie un moment`, 'bad');
  for (const p of G.players) if (p.id !== a && p.id !== b) noteTo(G, p.id, `${G.players[a].name} trahit ${B.name}`, 'info');
  emit(G, { type: 'ally' });
  return true;
}

/* ---------- Or et sorts ---------- */
function earn(G, pid, killed) { if (pid >= 0 && killed > 0) G.players[pid].gold += killed * CFG.GOLD_KILL; }
function spellLevel(G, pid) { let L = 0; for (const t of G.tiles) if (t.owner === pid && t.b && t.b.t === 'arcane' && !t.b.con) L = Math.max(L, t.b.lvl); return L; }
function nearOwn(G, pid, t, R) { for (const u of G.tiles) if (u.owner === pid && hexDist(u, t) <= R) return true; return false; }
function spellReady(G, p, sp) { return Math.max(0, (sp === 'plasma' || sp === 'atomic' ? p.hcd || 0 : p.cd[sp] || 0) - G.t); }
// potions : achetées une à une à l'usine à sorts (en pièces d'or), puis utilisées sur une tuile
function canBuyPotion(G, pid, sp) { const p = G.players[pid], S = SPELL[sp]; return !!(p && p.alive && S && G.phase === 'play' && spellLevel(G, pid) >= S.lvl && p.gold >= S.cost && p.w >= (S.wheat || 0)); }
function buyPotion(G, pid, sp) { if (!canBuyPotion(G, pid, sp)) return false; const p = G.players[pid]; p.gold -= SPELL[sp].cost; p.w -= SPELL[sp].wheat || 0; p.potions[sp]++; return true; }
// magicien : acheté un à un à une usine à sorts de niveau 8+, il apparaît sur l'usine
function canBuyMage(G, pid, tid) {
  const p = G.players[pid], t = G.tiles[tid];
  if (!p || !p.alive || G.phase !== 'play' || !t || t.owner !== pid || !t.b || t.b.t !== 'arcane' || t.b.con || t.b.lvl < CFG.MAGE_LVL) return false;
  const e = econ(G, p);
  return p.gold >= CFG.MAGE_GOLD && p.w >= CFG.MAGE_WHEAT && e.pop + CFG.GOLEM_POP <= e.cap;
}
function buyMage(G, pid, tid) {
  if (!canBuyMage(G, pid, tid)) return false;
  const p = G.players[pid], t = G.tiles[tid];
  p.gold -= CFG.MAGE_GOLD; p.w -= CFG.MAGE_WHEAT; t.golems++; t.mages++;
  emit(G, { type: 'mage', tile: tid, by: pid });
  return true;
}
function canCast(G, pid, sp, tid) {
  const p = G.players[pid], S = SPELL[sp], t = G.tiles[tid];
  if (!p || !p.alive || G.phase !== 'play' || !S || !t || t.type === 'eau') return false;
  if (!(p.potions[sp] > 0)) return false;
  if (sp === 'shield') return t.owner === pid && t.bub == null; // la bulle se pose sur une de ses tuiles
  if ((sp === 'plasma' || sp === 'atomic') && G.t < (p.hcd || 0)) return false; // recharge commune de 5 s
  const foe = t.owner >= 0 && t.owner !== pid && !allied(G, pid, t.owner), mine = t.owner === pid || (t.owner >= 0 && allied(G, pid, t.owner));
  // sur ses terres (ou celles d'un allié) : seuls la terre brûlée et la foudre servent, et elles ne touchent que les ennemis
  if (mine && sp !== 'burn' && sp !== 'bolt') return false;
  if (sp === 'bolt' && mine && !foesOnTile(G, pid, t)) return false;
  if (sp === 'bolt' && !mine && (!foe || power(t) <= 0)) return false;
  if (sp === 'plasma' && (!foe || !t.b || t.b.t === 'hq')) return false;
  return true; // pas de distance maximale
}
// ennemis présents sur une de ses tuiles : assaillants d'un siège ou troupes en marche qui la traversent
function foesOnTile(G, pid, t) {
  const isFoe = id => id >= 0 && id !== pid && !allied(G, pid, id);
  return (t.siege && isFoe(t.siege.by) && t.siege.n + t.siege.g > 0) || G.regs.some(r => !r.done && isFoe(r.owner) && regTile(G, r) === t);
}
// la foudre coupe une armée en deux (soldats, lanciers, golems et magiciens)
function halveArmy(o) {
  const l = o.l || 0, plain = o.n - l, kp = Math.ceil(plain / 2), kl = Math.ceil(l / 2), kg = Math.floor(o.g / 2), m = o.m || 0;
  o.n -= kp + kl; o.l = l - kl; o.g -= kg; o.m = Math.min(o.g, m - Math.floor(m / 2)); o.hurt = 0;
  return kp + kl + kg * GP;
}
function cast(G, pid, sp, tid) {
  if (!canCast(G, pid, sp, tid)) return false;
  const p = G.players[pid], S = SPELL[sp], t = G.tiles[tid];
  p.potions[sp]--;
  const victim = t.owner;
  if (sp === 'plasma' || sp === 'atomic') p.hcd = G.t + HEAVY_CD;
  if (sp === 'shield') { t.bub = pid; emit(G, { type: 'spell', sp, tile: tid, by: pid }); return true; }
  if (sp === 'bolt' && t.owner >= 0 && (t.owner === pid || allied(G, pid, t.owner))) { // foudre sur ses terres : seuls les ennemis présents sont touchés
    const isFoe = id => id >= 0 && id !== pid && !allied(G, pid, id), hit = new Set(); let k = 0;
    if (t.siege && isFoe(t.siege.by)) { k += halveArmy(t.siege); t.siege.ap = regPow(t.siege); hit.add(t.siege.by); }
    for (const r of G.regs) if (!r.done && isFoe(r.owner) && regTile(G, r) === t) { k += halveArmy(r); if (r.n + r.g <= 0) r.done = true; hit.add(r.owner); }
    G.regs = G.regs.filter(r => !r.done);
    emit(G, { type: 'spell', sp, tile: tid, by: pid, k });
    for (const id of hit) noteTo(G, id, `La foudre de ${p.name} frappe vos troupes !`, 'bad', tid);
    return true;
  }
  if (sp === 'bolt' && t.bub != null) { // la bulle encaisse la foudre sans se briser
    emit(G, { type: 'spell', sp, tile: tid, by: pid, k: 0, blocked: true });
    noteTo(G, pid, 'La bulle de protection a arrêté votre foudre', 'warn', tid); noteTo(G, victim, `Votre bulle a arrêté la foudre de ${p.name}`, 'good', tid);
    return true;
  }
  if (sp === 'burn') G.burns.push({ c: tid, r: S.r, by: pid, until: G.t + S.dur, dur: S.dur });
  else if (sp === 'bolt') {
    const plain = t.troops - t.lancers, kp = Math.ceil(plain / 2), kl = Math.ceil(t.lancers / 2), kg = Math.floor(t.golems / 2);
    t.troops -= kp + kl; t.lancers -= kl; t.golems -= kg; t.mages = Math.min(t.golems, t.mages - Math.floor(t.mages / 2)); t.hurt = 0;
    emit(G, { type: 'spell', sp, tile: tid, by: pid, k: kp + kl + kg * GP });
  } else if (sp === 'plasma') {
    // le rayon touche le sol après la descente de l'orbe : c'est là que tout disparaît
    (G.strikes || (G.strikes = [])).push({ at: G.t + SPELL.plasma.delay, tile: tid, by: pid });
  } else if (sp === 'atomic') {
    (G.strikes || (G.strikes = [])).push({ at: G.t + SPELL.atomic.delay, tile: tid, by: pid, atomic: true });
    const warned = new Set(); for (const u of G.tiles) if (u.owner >= 0 && u.owner !== pid && hexDist(u, t) <= 1 && !warned.has(u.owner)) { warned.add(u.owner); noteTo(G, u.owner, `${p.name} lance une frappe atomique sur vos terres !`, 'bad', tid); }
  }
  if (sp !== 'bolt') emit(G, { type: 'spell', sp, tile: tid, by: pid });
  if (sp === 'bolt') noteTo(G, victim, `La foudre de ${p.name} frappe vos troupes !`, 'bad', tid);
  return true;
}
// terre brûlée : les ennemis qui la traversent ou s'y battent perdent des soldats
function burnTick(G, dt) {
  let dead = false;
  for (const b of G.burns) {
    const c = G.tiles[b.c], foe = id => id >= 0 && id !== b.by && !allied(G, b.by, id), dmg = SPELL.burn.dps * dt;
    for (const r of G.regs) if (!r.done && foe(r.owner) && hexDist(regTile(G, r), c) <= b.r) { earn(G, b.by, hurtReg(r, dmg)); if (r.done) dead = true; }
    for (const t of G.tiles) {
      if (hexDist(t, c) > b.r) continue;
      if (t.siege && foe(t.siege.by)) { earn(G, b.by, harmR(t.siege, dmg)); t.siege.ap = regPow(t.siege); }
      if (t.siege && foe(t.owner) && t.troops + t.golems > 0) earn(G, b.by, harmT(t, dmg));
    }
  }
  return dead;
}
// ralentissement : un régiment ennemi sur une terre brûlée avance moins vite
function slowAt(G, r) {
  if (!G.burns.length) return 1;
  const u = G.tiles[r.path[Math.min(r.path.length - 1, r.seg + (r.t > CFG.HEX_TIME / 2 ? 1 : 0))]];
  for (const b of G.burns) if (b.by !== r.owner && !allied(G, b.by, r.owner) && hexDist(u, G.tiles[b.c]) <= b.r) return SPELL.burn.slow;
  return 1;
}

/* ---------- Puissance (soldats + golems) ---------- */
const GP = CFG.GOLEM_POW;
const LP = CFG.LANCER_POW;
// t.troops compte toute l'infanterie ; t.lancers (inclus dedans) sont les lanciers
const MP = CFG.MAGE_POW;
// points de vie et force de frappe d'un groupe (t.golems inclut les magiciens, t.troops inclut les lanciers)
const hpOf = (n, l, g, m) => (n - l) + LP * l + GP * (g - m) + MP * m;
// bonus d'attaque selon la taille de l'armée : les soldats se regroupent en unités évoluées (du plus gros au plus petit)
// 200 → dragon et son chevalier ×1,6 ; 100 → paladin ×1,45 ; 50 → cavalier en armure ×1,3 ; 10 → cavalier ×1,2 ; 3 → chevalier ×1,1 ; 1 → soldat
const ARMY_TIERS = [[200, 1.6, 'D'], [100, 1.45, 'P'], [50, 1.3, 'a'], [10, 1.2, 'c'], [3, 1.1, 'k'], [1, 1, 's']];
function armyAtk(n) {
  let a = 0, r = Math.max(0, Math.floor(n + 1e-9));
  for (const [sz, k] of ARMY_TIERS) { const q = Math.floor(r / sz); a += q * sz * k; r -= q * sz; }
  return a + Math.max(0, n - Math.floor(n + 1e-9));
}
const atkOf = (n, l, g, m) => armyAtk(n - l) + LP * l + CFG.GOLEM_ATK * (g - m) + CFG.MAGE_ATK * m;
const power = t => hpOf(t.troops, t.lancers || 0, t.golems, t.mages || 0) - (t.hurt || 0);
const regPow = r => hpOf(r.n, r.l || 0, r.g, r.m || 0) - (r.hurt || 0);
const TK = { n: 'troops', l: 'lancers', g: 'golems', m: 'mages' }, RK = { n: 'n', l: 'l', g: 'g', m: 'm' };
// dégâts : soldats d'abord, puis lanciers, golems, magiciens ; une unité blessée garde toutes ses capacités jusqu'à sa mort
function harm(o, dmg, K) {
  const hp = () => hpOf(o[K.n], o[K.l] || 0, o[K.g], o[K.m] || 0) - (o.hurt || 0), before = hp();
  o.hurt = (o.hurt || 0) + Math.max(0, dmg);
  for (;;) {
    const plain = o[K.n] - (o[K.l] || 0), gp = o[K.g] - (o[K.m] || 0);
    if (plain > 0) { if (o.hurt >= 1 - 1e-9) { o[K.n]--; o.hurt -= 1; continue; } break; }
    if ((o[K.l] || 0) > 0) { if (o.hurt >= LP - 1e-9) { o[K.l]--; o[K.n]--; o.hurt -= LP; continue; } break; }
    if (gp > 0) { if (o.hurt >= GP - 1e-9) { o[K.g]--; o.hurt -= GP; continue; } break; }
    if ((o[K.m] || 0) > 0) { if (o.hurt >= MP - 1e-9) { o[K.m]--; o[K.g]--; o.hurt -= MP; continue; } break; }
    o.hurt = 0; break;
  }
  if (o.hurt < 0) o.hurt = 0;
  return Math.max(0, before - hp());
}
const harmR = (r, d) => harm(r, d, RK), harmT = (t, d) => harm(t, d, TK);
const rho = (n, l, g, m, extra) => { const h = hpOf(n, l || 0, g, m || 0) + (extra || 0); return h > 0 ? (atkOf(n, l || 0, g, m || 0) + (extra || 0)) / h : 1; };

/* ---------- Déplacements ---------- */
// chemin à travers son territoire ; cibles = ses tuiles et tuiles voisines non alliées
function reach(G, src, gift) {
  const pid = src.owner, prev = new Map([[src.id, -1]]), dist = new Map([[src.id, 0]]), q = [src.id], targets = [];
  for (let h = 0; h < q.length; h++) {
    const t = G.tiles[q[h]], d = dist.get(t.id);
    for (const j of t.nb) {
      if (prev.has(j)) continue;
      const u = G.tiles[j];
      if (u.type === 'eau') continue;
      if (G.encl && !wallPass(G, pid, t, u)) continue; // on n'entre et ne sort d'une enceinte que par sa porte
      if (allied(G, pid, u.owner)) { if (gift) { prev.set(j, t.id); dist.set(j, d + 1); targets.push(j); } continue; } // on ne traverse jamais un allié
      prev.set(j, t.id); dist.set(j, d + 1); targets.push(j);
      if (u.owner === pid) q.push(j);
    }
  }
  return { prev, dist, targets };
}
// enceintes (bastion seul ou forteresse) : une seule porte, tournée vers le QG
function wallPass(G, pid, a, b) {
  const ea = G.encl.get(a.id), eb = G.encl.get(b.id);
  const ka = ea && ea.o === pid ? ea.k : -1, kb = eb && eb.o === pid ? eb.k : -1;
  if (ka === kb) return true;
  const has = (k, i, o) => { const L = G.gates.get(k); return !!L && L.some(g => (g.in === i && g.out === o) && !(G.closed && G.closed.has(g.in + '-' + g.out))); };
  if (ka >= 0 && !has(ka, a.id, b.id)) return false;
  if (kb >= 0 && !has(kb, b.id, a.id)) return false;
  return true;
}
function computeEnclosures(G) {
  G.encl = new Map(); G.gates = new Map();
  const inF = id => { const w = G.walls.get(id); return w ? w.o : (G.fortBas.has(id) ? G.tiles[id].owner : -1); };
  let k = 0;
  const groups = [];
  const seen = new Set();
  for (const t of G.tiles) {
    const o = inF(t.id); if (o < 0 || seen.has(t.id) || t.owner !== o) continue;
    const comp = [], st = [t.id]; seen.add(t.id);
    while (st.length) { const id = st.pop(); comp.push(id); for (const j of G.tiles[id].nb) if (!seen.has(j) && inF(j) === o && G.tiles[j].owner === o) { seen.add(j); st.push(j); } }
    groups.push({ o, comp });
  }
  for (const t of G.tiles) if (t.owner >= 0 && t.b && t.b.t === 'bastion' && !t.b.con && !seen.has(t.id)) groups.push({ o: t.owner, comp: [t.id] }); // une tour seule n'a pas d'enceinte
  for (const gr of groups) {
    const key = k++, set = new Set(gr.comp), P = G.players[gr.o], hq = P && P.hq >= 0 ? G.tiles[P.hq] : null;
    for (const id of gr.comp) G.encl.set(id, { k: key, o: gr.o });
    let best = null, bs = 1e9;
    for (const id of gr.comp) {
      const t = G.tiles[id];
      for (const j of t.nb) {
        if (set.has(j)) continue;
        const u = G.tiles[j];
        const d = t.n6.indexOf(j);
        let sc = (u.type === 'eau' ? 1000 : 0) + (u.owner === gr.o ? 0 : 50) + (d === 0 || d === 3 ? 6 : 0); // portes de préférence sur un bord oblique
        if (hq) sc += hexDist(u, hq) * 10 + Math.hypot((t.x + u.x) / 2 - hq.x, (t.y + u.y) / 2 - hq.y) * 0.01;
        if (sc < bs) { bs = sc; best = { in: id, out: j, d: t.n6.indexOf(j) }; }
      }
    }
    G.gates.set(key, best ? [best] : []);
  }
  // portes supplémentaires, en nombre minimal, pour que toutes les tuiles restent accessibles depuis le QG
  for (const P of G.players) {
    if (!P.alive || P.hq < 0) continue;
    for (let guard = 0; guard < 30; guard++) {
      const seen = new Set([P.hq]), st = [P.hq];
      while (st.length) { const t = G.tiles[st.pop()]; for (const j of t.nb) { const u = G.tiles[j]; if (!seen.has(j) && u.owner === P.id && wallPass(G, P.id, t, u)) { seen.add(j); st.push(j); } } }
      let best = null, bs = 1e9; const hq = G.tiles[P.hq];
      for (const id of seen) { const t = G.tiles[id]; for (const j of t.nb) { const u = G.tiles[j]; if (u.owner !== P.id || seen.has(j)) continue; const sc = hexDist(t, hq); if (sc < bs) { bs = sc; best = [t, u]; } } }
      if (!best) break;
      const [a, b] = best, ea = G.encl.get(a.id), eb = G.encl.get(b.id);
      if (ea && ea.o === P.id && (!eb || eb.k !== ea.k)) G.gates.get(ea.k).push({ in: a.id, out: b.id, d: a.n6.indexOf(b.id) });
      if (eb && eb.o === P.id && (!ea || ea.k !== eb.k)) G.gates.get(eb.k).push({ in: b.id, out: a.id, d: b.n6.indexOf(a.id) });
    }
    // chaque zone extérieure voisine (terres libres ou ennemies proches, séparées par l'eau ou le territoire) doit avoir un accès
    for (let guard = 0; guard < 12; guard++) {
      const R = new Set([P.hq]), st = [P.hq];
      while (st.length) { const t = G.tiles[st.pop()]; for (const j of t.nb) { const u = G.tiles[j]; if (!R.has(j) && u.owner === P.id && wallPass(G, P.id, t, u)) { R.add(j); st.push(j); } } }
      const near2 = new Set(); for (const id of R) for (const j of G.tiles[id].nb) { const u = G.tiles[j]; if (u.owner !== P.id && u.type !== 'eau') { near2.add(j); for (const k of u.nb) { const w = G.tiles[k]; if (w.owner !== P.id && w.type !== 'eau') near2.add(k); } } }
      // composantes des terres extérieures proches
      const lab = new Map(); let nl = 0;
      for (const id of near2) { if (lab.has(id)) continue; const q = [id]; lab.set(id, nl); while (q.length) { const c = G.tiles[q.pop()]; for (const j of c.nb) if (near2.has(j) && !lab.has(j)) { lab.set(j, nl); q.push(j); } } nl++; }
      const ok = new Set(), cand = new Map();
      for (const id of R) { const t = G.tiles[id]; for (const j of t.nb) { if (!lab.has(j)) continue; const L = lab.get(j); if (wallPass(G, P.id, t, G.tiles[j])) ok.add(L); else { const sc = hexDist(t, G.tiles[P.hq]); const c = cand.get(L); if (!c || sc < c.sc) cand.set(L, { sc, a: t, b: G.tiles[j] }); } } }
      let added = 0;
      for (const [L, c] of cand) { if (ok.has(L)) continue; const ea = G.encl.get(c.a.id); if (ea && ea.o === P.id) { G.gates.get(ea.k).push({ in: c.a.id, out: c.b.id, d: c.a.n6.indexOf(c.b.id) }); added++; } }
      if (!added) break;
    }
    // portes en plus pour qu'aucun passage à travers une muraille n'impose un détour de plus de 4 cases
    const hq = G.tiles[P.hq], edges = [];
    for (const [id, e] of G.encl) {
      if (e.o !== P.id) continue;
      const a = G.tiles[id];
      for (const j of a.nb) { const b = G.tiles[j]; if (b.type === 'eau') continue; const eb = G.encl.get(j); if (eb && eb.k === e.k) continue; if (b.owner !== P.id && G.encl.get(j)) continue; edges.push([a, b, hexDist(a, hq)]); }
    }
    edges.sort((x, y) => x[2] - y[2]);
    for (const [a, b] of edges) {
      if (wallPass(G, P.id, a, b)) continue;
      const dist = new Map([[a.id, 0]]), q = [a.id];
      // on compte le trajet en passant aussi par les terres extérieures (celles qu'on peut conquérir en chemin)
      for (let h = 0; h < q.length; h++) { const t = G.tiles[q[h]], d = dist.get(t.id); if (d >= 5) continue; for (const j of t.nb) { const u = G.tiles[j]; if (dist.has(j) || u.type === 'eau' || !wallPass(G, P.id, t, u)) continue; if (u.owner !== P.id && t.owner !== P.id && G.encl.get(j)) continue; dist.set(j, d + 1); q.push(j); } }
      const best = dist.has(b.id) ? dist.get(b.id) : 99;
      if (best <= 5) continue;
      const ea = G.encl.get(a.id), eb = G.encl.get(b.id);
      G.gates.get(ea.k).push({ in: a.id, out: b.id, d: a.n6.indexOf(b.id) });
      if (eb && eb.o === P.id && eb.k !== ea.k) G.gates.get(eb.k).push({ in: b.id, out: a.id, d: b.n6.indexOf(a.id) });
    }
  }
}
function pathTo(prev, dst) { const p = []; let c = dst; while (c !== -1 && c !== undefined) { p.push(c); c = prev.get(c); } return p.reverse(); }
function activeOrders(G, pid) { const s = new Set(); for (const r of G.regs) if (r.owner === pid && !r.done && !r.rally) s.add(r.order); return s; }
function activeAttacks(G, pid) { const s = new Set(); for (const r of G.regs) if (r.owner === pid && !r.done && !r.rally && r.atk) s.add(r.order); return s; }
const newOrder = G => G.oid++;
// au plus 5 mouvements d'armée, dont 3 attaques, en même temps
function canOrder(G, pid, order, atk) {
  const s = activeOrders(G, pid);
  if (order != null && s.has(order)) return true;
  if (s.size >= CFG.MAX_ORDERS) return false;
  return !atk || activeAttacks(G, pid).size < CFG.MAX_ATTACKS;
}
function launch(G, pid, s, dstId, n, rc, rally, g, order, l) {
  g = g || 0;
  if (!rc.prev.has(dstId) || dstId === s.id || n + g <= 0) return false;
  // lanciers emmenés au prorata, sauf demande précise
  if (l == null) l = s.troops > 0 ? Math.round(n * s.lancers / s.troops) : 0;
  l = Math.max(Math.max(0, n - (s.troops - s.lancers)), Math.min(l, s.lancers, n));
  // magiciens : ils partent en premier parmi les golems envoyés
  const m = Math.min(s.mages, g);
  s.troops -= n; s.lancers -= l; s.golems -= g; s.mages -= m;
  const d = G.tiles[dstId];
  G.regs.push({ id: G.rid++, owner: pid, n, g, l, m, path: pathTo(rc.prev, dstId), seg: 0, t: 0, rally: !!rally, order: order == null ? newOrder(G) : order,
    atk: d.owner !== pid && !allied(G, pid, d.owner), gift: allied(G, pid, d.owner), tgt: d.owner });
  return true;
}
function ratioAmount(t, ratio) {
  const avail = Math.max(0, t.troops - CFG.MIN_GARRISON);
  return { n: avail ? Math.max(1, Math.min(avail, Math.round(avail * ratio))) : 0, g: Math.round(t.golems * ratio) };
}
// un ordre = un mouvement d'armée ; au plus 5 en même temps (les fanions ne comptent pas)
function send(G, pid, srcId, dstId, n, rc, g, order, gift) {
  g = g || 0;
  const s = G.tiles[srcId];
  if (G.phase !== 'play' || !s || s.owner !== pid || n < 0 || g < 0 || g > s.golems || n > s.troops) return false;
  if (n < 1 && g === 0) return false;
  const d = G.tiles[dstId];
  if (!d || (allied(G, pid, d.owner) && !gift)) return false;
  // moins de 5 soldats contre une tuile libre : l'attaque part quand même, et la milice neutre les tue
  if (!canOrder(G, pid, order, d.owner !== pid && !allied(G, pid, d.owner))) return false;
  return launch(G, pid, s, dstId, n, rc || reach(G, s, gift), false, g, order == null ? newOrder(G) : order);
}

/* ---------- Fanions de rassemblement ---------- */
function setRally(G, pid, bId, dstId) {
  const b = G.tiles[bId];
  if (!b || b.owner !== pid || !b.b || (b.b.t !== 'hq' && b.b.t !== 'barracks')) return false;
  if (dstId < 0 || dstId === bId) { delete b.b.rally; return true; }
  const d = G.tiles[dstId];
  if (!d || d.owner !== pid) return false;
  b.b.rally = dstId; return true;
}
function rallyFrom(G, p, t, n, g, l) {
  if (!t.b || t.b.rally == null) return;
  const d = G.tiles[t.b.rally];
  if (!d || d.owner !== p.id) { delete t.b.rally; return; }
  const rc = reach(G, t);
  if (rc.prev.has(d.id)) launch(G, p.id, t, d.id, Math.min(n, t.troops), rc, true, Math.min(g, t.golems), undefined, l);
}
function dropRalliesTo(G, t, oldOwner) {
  if (oldOwner < 0) return;
  for (const u of G.tiles) if (u.owner === oldOwner && u.b && u.b.rally === t.id) {
    delete u.b.rally;
    noteTo(G, oldOwner, 'Votre fanion a été détruit : sa tuile est tombée', 'warn', u.id);
  }
}

/* ---------- Combat ---------- */
// bastion qui couvre la tuile t (sa tuile + voisines, 2 cases dès le niveau 7) — le plus fort l'emporte, pas de cumul
function zoneBastion(G, t) {
  if (t.owner < 0) return null;
  let best = null;
  const seen = new Set([t.id]), check = u => {
    if (u.owner === t.owner && u.b && u.b.t === 'bastion' && !u.b.con && hexDist(u, t) <= FX.bastionZone(u.b.lvl) && (!best || u.b.lvl > best.b.lvl)) best = u;
  };
  check(t);
  for (const j of t.nb) {
    if (!seen.has(j)) { seen.add(j); check(G.tiles[j]); }
    for (const k of G.tiles[j].nb) if (!seen.has(k)) { seen.add(k); check(G.tiles[k]); }
  }
  return best;
}
// brèches : une muraille prise d'assaut s'ouvre et se répare d'elle-même en BREACH_T secondes
function breached(G, id) { const b = G.breach && G.breach[id]; return !!b && b > G.t; }
function gateClosedAt(G, id) { return !!G.closed && G.closed.size > 0 && [...G.closed].some(k => +k.split('-')[0] === id); }
// portes : le propriétaire de l'enceinte les ouvre ou les ferme ; fermée, personne ne passe (même pas lui) mais la garde est doublée
function gatesAt(G, pid, id) { const e = G.encl && G.encl.get(id); if (!e || e.o !== pid) return []; return (G.gates.get(e.k) || []).filter(g => g.in === id); }
function toggleGate(G, pid, id) {
  const L = gatesAt(G, pid, id); if (!L.length) return false;
  G.closed = G.closed || new Set();
  const shut = !L.some(g => G.closed.has(g.in + '-' + g.out));
  for (const g of L) { const k = g.in + '-' + g.out; if (shut) G.closed.add(k); else G.closed.delete(k); }
  emit(G, { type: 'gate', tile: id, shut, by: pid });
  return true;
}
function defense(G, t) {
  let mult = 1, src = null;
  if (t.b && t.b.t === 'hq') { mult = FX.hqDef(t.b.lvl); src = 'hq'; }
  const z = zoneBastion(G, t);
  if (z && FX.bastionDef(z.b.lvl) > mult) { mult = FX.bastionDef(z.b.lvl); src = 'bastion'; }
  const wl0 = G.walls && G.walls.get(t.id), wl = wl0 && !breached(G, t.id) ? wl0 : null;
  if (wl && t.owner === wl.o && FX.wallDef(wl.l) > mult) { mult = FX.wallDef(wl.l); src = 'muraille'; }
  if (t.owner >= 0 && isTraitor(G, t.owner)) mult *= CFG.TRAITOR_MALUS;
  // garnison fixe du bastion : défend même vide, se reconstitue après chaque assaut
  // une tuile sans défenseur compte toujours 1 soldat fictif (il faut le vaincre)
  // tuile derrière une muraille (sans bastion) : garde des remparts, d'autant plus forte que la muraille est haute
  const wallG = wl && t.owner === wl.o ? FX.wallGuard(wl.l) * (gateClosedAt(G, t.id) ? CFG.GATE_GUARD : 1) : 0;
  const base = t.owner >= 0 ? (t.b && t.b.t === 'bastion' && !t.b.con ? FX.bastionGuard(t.b.lvl) : Math.max(wallG, power(t) > 0 ? 0 : 1)) : 0;
  const guard = Math.max(0, base - (t.siege ? t.siege.gd || 0 : 0));
  const g = power(t);
  return { g, guard, mult, src, zone: z ? z.id : -1, D: (g + guard) * mult, eff: mult };
}
function startSiege(G, t, pid, n, g, order, l, m, hurt) {
  g = g || 0; l = l || 0; m = m || 0;
  t.siege = { by: pid, n, g, l, m, hurt: hurt || 0, ap: 0, t: 0, dmg: 0, def0: power(t) };
  t.siege.ap = regPow(t.siege);
  if (t.owner >= 0 && human(G, t.owner)) noteTo(G, t.owner, `${G.players[pid].name} attaque votre ${t.b ? BLD[t.b.t].name.toLowerCase() : terrainName(t).toLowerCase()} !`, 'bad', t.id);
}
function arrive(G, r) {
  const P = G.players[r.owner];
  if (!P.alive) return;
  const t = G.tiles[r.path[r.path.length - 1]];
  if (t.owner === r.owner) { t.troops += r.n; t.lancers += r.l || 0; t.golems += r.g; t.mages += r.m || 0; return; }
  if (allied(G, r.owner, t.owner)) { // renfort offert à un allié : les troupes passent sous son commandement
    if (r.gift) { t.troops += r.n; t.lancers += r.l || 0; t.golems += r.g; t.mages += r.m || 0; noteTo(G, t.owner, `${P.name} vous envoie ${r.n} soldats en renfort`, 'good', t.id); }
    return;
  }
  const s = t.siege, rp = regPow(r);
  if (!s) { startSiege(G, t, r.owner, r.n, r.g, null, r.l, r.m, r.hurt); return; }
  if (s.by === r.owner) { s.n += r.n; s.l += r.l || 0; s.g += r.g; s.m = (s.m || 0) + (r.m || 0); s.hurt += r.hurt || 0; s.ap = regPow(s); return; }
  const O = G.players[s.by];
  if (rp > s.ap) {
    harmR(r, s.ap);
    noteTo(G, r.owner, `Accrochage gagné contre ${O.name}`, 'good', t.id); noteTo(G, s.by, `Accrochage perdu contre ${P.name}`, 'bad', t.id);
    t.siege = null; if (r.n + r.g > 0) startSiege(G, t, r.owner, r.n, r.g, null, r.l, r.m, r.hurt);
  } else {
    harmR(s, rp); s.ap = regPow(s);
    noteTo(G, s.by, `Accrochage gagné contre ${P.name}`, 'good', t.id); noteTo(G, r.owner, `Accrochage perdu contre ${O.name}`, 'bad', t.id);
    if (s.n + s.g <= 0) t.siege = null;
  }
}
function capture(G, t, P, n, g, l, m, hurt) {
  const old = t.owner;
  t.owner = P.id; delete t.bub; t.troops = n; t.lancers = Math.min(n, l || 0); t.golems = g || 0; t.mages = Math.min(t.golems, m || 0); t.hurt = n + g > 0 ? hurt || 0 : 0; t.tf = 0;
  if (t.b) delete t.b.rally;
  dropRalliesTo(G, t, old);
}
function eliminate(G, E, P) {
  E.alive = false; E.elimBy = P.id; P.st.kills++;
  P.w += E.w; P.s += E.s; E.w = 0; E.s = 0;
  for (const k of [...G.ally]) if (k.split('-').map(Number).includes(E.id)) G.ally.delete(k);
  for (const u of G.tiles) {
    if (u.owner === E.id) { delete u.bub; u.owner = -1; u.troops = 0; u.lancers = 0; u.golems = 0; u.mages = 0; u.hurt = 0; u.tf = 0; if (u.b) delete u.b.rally; }
    if (u.siege && u.siege.by === E.id) u.siege = null;
  }
  for (const r of G.regs) if (r.owner === E.id) r.done = true;
  noteTo(G, E.id, `Vous êtes éliminé par ${P.name}`, 'bad'); noteTo(G, P.id, `Vous avez éliminé ${E.name} et pillé ses réserves`, 'good');
  for (const q of G.players) if (q.id !== E.id && q.id !== P.id) noteTo(G, q.id, `${E.name} est éliminé par ${P.name}`, 'info');
  emit(G, { type: 'elim', id: E.id, by: P.id });
}
// tours de défense : tirs sur les régiments ennemis en marche et les assauts dans leur portée
function regTile(G, r) { return G.tiles[r.path[Math.min(r.path.length - 1, r.seg + (r.t > CFG.HEX_TIME / 2 ? 1 : 0))]]; }
function hurtReg(r, dmg) {
  const k = harmR(r, dmg);
  if (r.n + r.g <= 0) r.done = true;
  return k;
}
function towerThreat(G, pid, t) {
  let k = 0;
  for (const tw of G.tiles) if (tw.b && tw.b.t === 'tower' && !tw.b.con && tw.owner >= 0 && tw.owner !== pid && !allied(G, pid, tw.owner) && hexDist(tw, t) <= FX.towerRange(tw.b.lvl)) k += Math.ceil(FX.towerDmg(tw.b.lvl) * 2);
  return k;
}
function towers(G, dt) {
  let dead = false;
  for (const tw of G.tiles) {
    if (!tw.b || tw.b.t !== 'tower' || tw.owner < 0 || tw.b.con) continue;
    const o = tw.owner, L = tw.b.lvl;
    tw.b.cd = (tw.b.cd || 0) - dt;
    if (tw.b.cd > 0) continue;
    const R = FX.towerRange(L), foe = id => id !== o && id >= 0 && !allied(G, o, id);
    const cand = [];
    for (const t of G.tiles) if (t.siege && foe(t.siege.by) && t.siege.n + t.siege.g > 0 && hexDist(t, tw) <= R) cand.push({ t, pri: (t.owner === o ? 0 : 2) + hexDist(t, tw) * 0.1 });
    for (const r of G.regs) {
      if (r.done || !foe(r.owner)) continue;
      const u = regTile(G, r); if (hexDist(u, tw) > R) continue;
      const dst = G.tiles[r.path[r.path.length - 1]];
      cand.push({ r, pri: (dst.owner === o ? 1 : 3) + hexDist(u, tw) * 0.1 });
    }
    if (!cand.length) { tw.b.cd = 0; continue; }
    cand.sort((a, b) => a.pri - b.pri);
    tw.b.cd = FX.towerReload(L);
    const dmg = FX.towerDmg(L), kind = FX.towerKind(L);
    for (const c of cand.slice(0, FX.towerTargets(L))) {
      let k;
      if (c.r) { k = hurtReg(c.r, dmg); earn(G, o, k); if (c.r.done) dead = true; emit(G, { type: 'shot', from: tw.id, reg: c.r, kind, k }); }
      else { const s = c.t.siege; k = harmR(s, dmg); s.ap = regPow(s); earn(G, o, k); emit(G, { type: 'shot', from: tw.id, tile: c.t.id, kind, k }); }
    }
  }
  return dead;
}
// écrasement : plus une armée domine l'autre, plus le combat est court (même issue, pertes inchangées)
function crush(a, b) { const r = Math.max(a, b) / Math.max(0.5, Math.min(a, b)); return Math.min(CFG.CRUSH_MAX, Math.max(1, Math.pow(r, 0.6))); }
// les deux camps fondent en direct jusqu'à ce qu'il n'en reste qu'un
function battleStep(G, t, dt) {
  const s = t.siege, P = G.players[s.by];
  if (!P.alive) { t.siege = null; return; }
  if (t.owner === s.by) { t.troops += s.n; t.lancers += s.l || 0; t.golems += s.g; t.mages += s.m || 0; t.siege = null; return; }
  s.t += dt;
  if (t.owner < 0) {
    // milice neutre : 5 soldats gris qui se battent ; les deux camps fondent au même rythme
    const left = () => CFG.CAPTURE_COST - (s.gd || 0);
    if (s.n + s.g > 0) {
      const r0 = CFG.CAPTURE_COST / CFG.NEUTRAL_CAPTURE * crush(s.ap, left()) * (1 + Math.max(0, s.t - CFG.BATTLE_RUSH) / 6) * dt;
      const toMil = Math.min(r0 * rho(s.n, s.l, s.g, s.m), left()), toA = Math.min(r0, s.ap);
      s.gd = (s.gd || 0) + toMil; harmR(s, toA); s.ap = regPow(s);
    }
    if (left() <= 1e-6) {
      t.siege = null;
      capture(G, t, P, s.n, s.g, s.l, s.m, s.hurt);
      emit(G, { type: 'cap', tile: t.id, by: P.id, cost: CFG.CAPTURE_COST });
    } else if (s.n + s.g <= 0) {
      // des renforts du même joueur sont en route : la milice blessée les attend
      if (G.regs.some(r => !r.done && r.owner === s.by && r.path[r.path.length - 1] === t.id && r.path.length - 1 - r.seg <= 1)) { s.ap = 0; return; }
      t.siege = null;
      noteTo(G, P.id, `Attaque repoussée par la milice neutre (${Math.ceil(left())} restant${left() > 1 ? 's' : ''})`, 'bad', t.id);
      emit(G, { type: 'hold', tile: t.id });
    }
    return;
  }
  if (allied(G, t.owner, s.by)) { t.siege = null; return; }
  const d = defense(G, t);
  if (d.g + d.guard > 0 && s.n + s.g > 0) {
    // chaque camp perd des points de vie selon la force de frappe de l'autre (golems solides, magiciens dévastateurs)
    const rush = 1 + Math.max(0, s.t - CFG.BATTLE_RUSH) / 6; // un combat qui s'éternise s'accélère
    const S2 = (CFG.BATTLE_BASE + CFG.BATTLE_K * Math.min(s.ap, d.D)) * crush(s.ap, d.D) * rush * dt;
    // écrasement : une armée très supérieure balaie les défenseurs bien plus vite (renforts au compte-gouttes compris)
    const ratio = s.ap / Math.max(0.5, d.D), S2d = ratio > 1 ? S2 / crush(s.ap, d.D) * Math.min(CFG.CRUSH_BIG, Math.max(1, Math.pow(ratio, 0.6))) : S2;
    const rA = rho(s.n, s.l, s.g, s.m), rD = rho(t.troops, t.lancers, t.golems, t.mages, d.guard);
    earn(G, t.owner, harmR(s, Math.min(S2 * rD, s.ap))); s.ap = regPow(s); // le défenseur gagne de l'or sur les assaillants tués
    let hit = S2d * rA / d.mult;
    if (d.guard > 0) { const a = Math.min(hit, d.guard); s.gd = (s.gd || 0) + a; hit -= a; }
    if (hit > 0) earn(G, s.by, harmT(t, hit));
  }
  if (t.troops + t.golems <= 0 && defense(G, t).guard <= 0.01 && s.n + s.g > 0 && s.t >= (d.src === 'bastion' || d.src === 'muraille' || (t.b && t.b.t === 'bastion') ? CFG.MIN_BATTLE_PROT : CFG.MIN_BATTLE)) winAttack(G, t);
  else if (s.n + s.g <= 0) holdDefense(G, t);
}
function winAttack(G, t) {
  const s = t.siege; t.siege = null;
  const P = G.players[s.by], E = G.players[t.owner];
  const wl = G.walls && G.walls.get(t.id);
  if (wl && wl.o === E.id && !breached(G, t.id)) { G.breach = G.breach || {}; G.breach[t.id] = G.t + CFG.BREACH_T; emit(G, { type: 'breach', tile: t.id }); }

  const wasHQ = t.b && t.b.t === 'hq';
  P.st.won++; E.st.lost++;
  noteTo(G, P.id, t.b ? `Vous avez capturé le ${BLD[t.b.t].name.toLowerCase()} de ${E.name}` : `Tuile prise à ${E.name}`, 'good', t.id);
  noteTo(G, E.id, `${P.name} a pris votre ${wasHQ ? 'QG' : t.b ? BLD[t.b.t].name.toLowerCase() : terrainName(t).toLowerCase()}`, 'bad', t.id);
  if (wasHQ) { t.b = null; eliminate(G, E, P); }
  // butin : prendre un moulin ou une carrière rapporte du blé ou de la pierre
  if (t.b && (t.b.t === 'mill' || t.b.t === 'quarry')) {
    const v = 8 * t.b.lvl;
    if (t.b.t === 'mill') P.w += v; else P.s += v;
    noteTo(G, P.id, `Butin : +${v} ${t.b.t === 'mill' ? 'blé' : 'pierre'}`, 'good', t.id);
  }
  if (t.b) delete t.b.demo;
  capture(G, t, P, s.n, s.g, s.l, s.m, s.hurt);
  emit(G, { type: 'cap', tile: t.id, by: P.id, battle: true });
  // les bots réagissent parfois d'une émote (rarement, pour ne pas lasser)
  if (P.bot && human(G, E.id) && G.R() < (wasHQ ? 0.5 : 0.03)) botEmote(G, P, wasHQ ? 'gg' : G.R() < 0.5 ? 'rire' : 'fort');
  else if (E.bot && E.alive && human(G, P.id) && G.R() < 0.025) botEmote(G, E, G.R() < 0.5 ? 'colere' : 'peur');
}
const EMOTES = ['salut', 'gg', 'merci', 'oups', 'rire', 'colere', 'peur', 'fort'];
function botEmote(G, P, k) { if (!G.emoteAt) G.emoteAt = {}; if ((G.emoteAt[P.id] || -99) > G.t - 25) return; G.emoteAt[P.id] = G.t; emit(G, { type: 'emote', by: P.id, k, d: 0.6 + G.R() * 1.8 }); }
function emote(G, pid, k) { if (!EMOTES.includes(k)) return false; G.emoteAt = G.emoteAt || {}; if ((G.emoteAt[pid] || -99) > G.t - 1.5) return false; G.emoteAt[pid] = G.t; emit(G, { type: 'emote', by: pid, k }); if (k === 'salut' || k === 'gg') for (const p of G.players) if (p.bot && p.alive && p.id !== pid && G.R() < 0.25) botEmote(G, p, k); return true; }
function holdDefense(G, t) {
  const s = t.siege; t.siege = null;
  const P = G.players[s.by], E = G.players[t.owner];
  P.st.lost++; E.st.won++;
  noteTo(G, P.id, `Attaque repoussée par ${E.name}`, 'bad', t.id);
  noteTo(G, E.id, `Vous avez repoussé ${P.name}`, 'good', t.id);
  emit(G, { type: 'hold', tile: t.id });
}
// murailles : entre deux bastions d'un même joueur à 3 cases au plus, de centre de tuile en centre de tuile
// à travers son territoire, en passant au plus loin de son QG pour englober le plus de terrain
function computeWalls(G) {
  G.walls = new Map(); G.wallPaths = [];
  // bastions et tours servent de points d'appui aux murailles (les tours n'ont pas le bonus de défense du bastion)
  const bas = G.tiles.filter(t => t.owner >= 0 && t.b && (t.b.t === 'bastion' || t.b.t === 'tower') && !t.b.con);
  for (let i = 0; i < bas.length; i++) for (let j = i + 1; j < bas.length; j++) {
    const a = bas[i], b = bas[j], o = a.owner;
    if (b.owner !== o || hexDist(a, b) > 3) continue;
    if (a.b.t === 'tower' && b.b.t === 'tower') continue; // une tour n'est murée que reliée à un bastion
    const dist = new Map([[b.id, 0]]), q = [b.id];
    for (let h = 0; h < q.length; h++) for (const k of G.tiles[q[h]].nb) if (!dist.has(k) && G.tiles[k].owner === o && dist.get(q[h]) < 4) { dist.set(k, dist.get(q[h]) + 1); q.push(k); }
    if (!dist.has(a.id)) continue;
    const hq = G.tiles[G.players[o].hq], path = [a];
    let c = a;
    while (c !== b) {
      const opts = c.nb.filter(k => dist.get(k) === dist.get(c.id) - 1).map(k => G.tiles[k]);
      c = opts.reduce((x, y) => (hq ? hexDist(y, hq) - hexDist(x, hq) : 0) > 0 ? y : x);
      path.push(c);
    }
    const L = Math.min(a.b.lvl, b.b.lvl);
    G.wallPaths.push({ path: path.map(t => t.id), lvl: L, owner: o });
    for (const t of path) if (t !== a && t !== b) { const w = G.walls.get(t.id); if (!w || w.l < L) G.walls.set(t.id, { l: L, o }); }
  }
  // l'enceinte englobe aussi les tuiles presque entourées (au moins 4 voisines fortifiées) : une seule forteresse, sans trous
  G.fortBas = new Set(); for (const w of G.wallPaths) { G.fortBas.add(w.path[0]); G.fortBas.add(w.path[w.path.length - 1]); }
  for (let pass = 0; pass < 2; pass++) {
    const add = [];
    for (const t of G.tiles) {
      if (t.owner < 0 || G.walls.has(t.id) || G.fortBas.has(t.id)) continue;
      let n = 0, L = 0;
      for (const j of t.nb) { const w = G.walls.get(j); if ((w && w.o === t.owner) || (G.fortBas.has(j) && G.tiles[j].owner === t.owner)) { n++; L = Math.max(L, w ? w.l : G.tiles[j].b.lvl); } }
      if (n >= 4) add.push([t, L]);
    }
    for (const [t, L] of add) G.walls.set(t.id, { l: L, o: t.owner });
    if (!add.length) break;
  }
  computeEnclosures(G);
}
// une tuile coupée de son QG redevient libre et perd son bâtiment
function cutOff(G) {
  if (G.mode === 'tide') return; // Marée montante : une zone coupée survit, mais les troupes ne passent plus de l'une à l'autre
  for (const p of G.players) {
    if (!p.alive || p.hq < 0) continue;
    const seen = new Uint8Array(G.tiles.length), st = [p.hq]; seen[p.hq] = 1;
    while (st.length) { const id = st.pop(); for (const j of G.tiles[id].nb) if (!seen[j] && G.tiles[j].owner === p.id) { seen[j] = 1; st.push(j); } }
    let lost = 0;
    for (const t of G.tiles) if (t.owner === p.id && !seen[t.id]) {
      dropRalliesTo(G, t, p.id);
      t.owner = -1; t.troops = 0; t.lancers = 0; t.golems = 0; t.mages = 0; t.hurt = 0; t.tf = 0; t.b = null; lost++;
      emit(G, { type: 'lost', tile: t.id });
    }
    if (lost) noteTo(G, p.id, `${lost} tuile${lost > 1 ? 's' : ''} coupée${lost > 1 ? 's' : ''} de votre QG : perdue${lost > 1 ? 's' : ''}`, 'bad');
  }
}

/* ---------- Économie ---------- */
const portWaters = (G, t) => new Set(t.nb.map(j => G.tiles[j]).filter(u => u.type === 'eau' && (u.ocean || u.lakeSize >= 3)).map(u => u.wc));
const seaLinked = (G, a, b) => { const A = portWaters(G, a); for (const w of portWaters(G, b)) if (A.has(w)) return true; return false; };
const isCoast = (G, t) => t.type !== 'eau' && t.nb.some(j => G.tiles[j].type === 'eau' && (G.tiles[j].ocean || G.tiles[j].lakeSize >= 3));
function econ(G, p) {
  const e = { w: 0, s: 0, tr: 0, wUse: 0, sUse: 0, tiles: 0, cap: CFG.CAP_BASE, pop: 0, barracks: [], ports: [], bld: {}, golems: 0, gol: 0, lan: 0 };
  for (const t of G.tiles) {
    if (t.owner !== p.id) continue;
    e.tiles++; e.pop += t.troops + CFG.GOLEM_POP * t.golems; e.golems += t.golems;
    if (t.type === 'ble') e.w += FX.tile; else if (t.type === 'pierre') e.s += FX.tile;
    const b = t.b; if (!b) continue;
    const L = b.lvl;
    e.bld[b.t] = (e.bld[b.t] || 0) + 1;
    if (b.con) continue; // chantier : rien ne tourne avant la fin des travaux
    if (b.t === 'hq') { const v = FX.hqProd(L); e.w += v; e.s += v; e.tr += v; }
    else if (b.t === 'mill') e.w += FX.mill(L);
    else if (b.t === 'quarry') e.s += FX.quarry(L);
    else if (b.t === 'port') e.ports.push(t);
    else if (b.t === 'barracks') { e.barracks.push(t); const k = FX.barracksKind(L); if (k === 'soldat') e.tr += FX.barracks(L); else if (k === 'lancer') { e.tr += FX.lancers(L); e.lan += FX.lancers(L); } }
  }
  if (G.mode === 'tide') { const v = FX.hqProd(1); e.w = (e.w + v) * CFG.TIDE_PROD; e.s = (e.s + v) * CFG.TIDE_PROD; } // sans QG : revenu de base et production accrue (les bâtiments finissent sous l'eau)
  e.cap += CFG.CAP_WHEAT * e.w; // le blé nourrit l'armée : il fixe sa taille maximale
  if (G.cheat && G.cheat[p.id]) e.cap = 1e9; // mode test : armée illimitée
  for (const r of G.regs) if (r.owner === p.id && !r.done) { e.pop += r.n + CFG.GOLEM_POP * r.g; e.golems += r.g; }
  for (const t of G.tiles) if (t.siege && t.siege.by === p.id) e.pop += t.siege.n + CFG.GOLEM_POP * t.siege.g;
  for (const b of e.barracks) if (b.b.lvl >= CFG.GOLEM_LVL) { e.gol++; e.sUse += CFG.GOLEM_STONE; }
  // commerce maritime : chaque port échange avec les ports alliés, plus c'est loin plus ça rapporte
  e.trade = 0;
  for (const a of e.ports) for (const o of G.players) {
    if (!o.alive || !allied(G, p.id, o.id)) continue;
    for (const b of G.tiles) if (b.owner === o.id && b.b && b.b.t === 'port' && seaLinked(G, a, b)) e.trade += hexDist(a, b) * 0.08 * FX.port(a.b.lvl);
  }
  return e;
}
function addTroops(G, p, t, amt) {
  if (amt <= 0) return 0;
  t.tf += amt;
  const k = Math.floor(t.tf + 1e-9);
  t.tf -= k;
  if (k > 0) {
    t.troops += k; p.st.troopsMade += k;
    if (p.id === 0 && !p.bot && !(t.b && t.b.t === 'hq')) emit(G, { type: 'pop', tile: t.id, kind: 't', v: k, d: 0.7 });
    rallyFrom(G, p, t, k, 0);
  }
  return amt;
}
function addLancers(G, p, t, amt) {
  if (amt <= 0) return 0;
  t.lf = (t.lf || 0) + amt;
  const k = Math.floor(t.lf + 1e-9); t.lf -= k;
  if (k > 0) {
    t.troops += k; t.lancers += k; p.st.troopsMade += k;
    if (p.id === 0 && !p.bot) emit(G, { type: 'pop', tile: t.id, kind: 'l', v: k, d: 1.1 });
    rallyFrom(G, p, t, k, 0, k);
  }
  return amt;
}
function addGolem(G, p, t) {
  t.golems++; p.st.golems = (p.st.golems || 0) + 1;
  if (p.id === 0 && !p.bot) emit(G, { type: 'pop', tile: t.id, kind: 'g', v: 1, d: 0.9 });
  rallyFrom(G, p, t, 0, 1);
}
function produce(G) {
  G.cycles++;
  for (const p of G.players) {
    if (!p.alive || p.hq < 0) continue;
    const e = econ(G, p);
    p.w += e.w; p.s += e.s;
    if (human(G, p.id)) for (const t of G.tiles) {
      if (t.owner !== 0 || !t.b || t.b.con) continue;
      const L = t.b.lvl;
      if (t.b.t === 'mill') emit(G, { type: 'pop', tile: t.id, kind: 'w', v: FX.mill(L) + (t.type === 'ble' ? FX.tile : 0) });
      else if (t.b.t === 'quarry') emit(G, { type: 'pop', tile: t.id, kind: 's', v: FX.quarry(L) + (t.type === 'pierre' ? FX.tile : 0) });
      else if (t.b.t === 'hq') { emit(G, { type: 'pop', tile: t.id, kind: 'w', v: FX.hqProd(L) }); emit(G, { type: 'pop', tile: t.id, kind: 's', v: FX.hqProd(L), d: 0.35 }); }
    }
    if (e.trade > 0) {
      const tw = e.trade / 2, ts = e.trade / 2;
      p.w += tw; p.s += ts;
      if (human(G, p.id)) emit(G, { type: 'trade', w: tw, s: ts });
      for (const a of e.ports) for (const b of G.tiles) if (b.b && b.b.t === 'port' && b.owner >= 0 && allied(G, p.id, b.owner) && seaLinked(G, a, b)) emit(G, { type: 'ship', from: a.id, to: b.id, owner: p.id });
    }
    let room = e.cap - e.pop;
    const hq = G.tiles[p.hq];
    if (hq && hq.b && hq.b.t === 'hq' && hq.owner === p.id) room -= addTroops(G, p, hq, Math.max(0, Math.min(FX.hqProd(hq.b.lvl), room)));
    for (const b of e.barracks) {
      if (b.b.lvl < CFG.GOLEM_LVL) { delete b.b.gState; continue; }
      if (room < CFG.GOLEM_POP) { b.b.gState = 'plein'; continue; }
      if (p.s < CFG.GOLEM_STONE) { b.b.gState = 'pierre'; continue; }
      b.b.gState = 'ok'; p.s -= CFG.GOLEM_STONE; room -= CFG.GOLEM_POP; addGolem(G, p, b);
    }
    // lanciers (casernes niv. 5 à 9) : gratuits, une place comme un soldat
    for (const b of e.barracks) {
      const lz = FX.lancers(b.b.lvl);
      if (!lz || room < 1) continue;
      room -= addLancers(G, p, b, Math.min(lz, room));
    }
    // soldats (casernes niv. 1 à 4) : gratuits, dans la limite de la capacité d'armée
    for (const b of e.barracks) {
      if (FX.barracksKind(b.b.lvl) !== 'soldat') continue;
      if (room < 1) { b.b.state = 'plein'; continue; }
      b.b.state = 'ok';
      const want = Math.min(FX.barracks(b.b.lvl), room);
      if (want > 0) room -= addTroops(G, p, b, want);
    }
  }
}
const afford = (p, c) => p.w >= c.w && p.s >= c.s;
function upCost(type, L) { const B = BLD[type], f = Math.pow(B.g, L - 1); return { w: Math.round(B.up.w * f), s: Math.round(B.up.s * f) }; }
function canPlace(G, t, type) { const B = BLD[type]; return !!B.on && t.type !== 'eau' && !t.relic && B.on.includes(t.type) && (!B.coast || isCoast(G, t)); }
function canBuild(G, p, t, type) {
  return canPlace(G, t, type) && t.owner === p.id && !t.b && !t.siege && afford(p, BLD[type].cost);
}
function build(G, pid, tid, type) {
  const p = G.players[pid], t = G.tiles[tid];
  if (G.phase !== 'play' || !canBuild(G, p, t, type)) return false;
  const c = BLD[type].cost; p.w -= c.w; p.s -= c.s;
  const ct = G.cheat && G.cheat[pid] ? Math.min(1, BLD[type].time || 0) : BLD[type].time || 0; // mode test : construction quasi immédiate
  t.b = { t: type, lvl: 1, con: ct, conT: ct }; p.st.built++;
  emit(G, { type: 'build', tile: tid });
  return true;
}
// démolir un de ses bâtiments (pas le QG) : prend quelques secondes, impossible pendant une attaque
function canDemolish(G, pid, t) { return G.phase === 'play' && t.owner === pid && !!t.b && t.b.t !== 'hq' && !t.siege; }
function demolish(G, pid, tid) {
  const t = G.tiles[tid];
  if (!canDemolish(G, pid, t)) return false;
  if (t.b.demo > 0) { delete t.b.demo; return true; } // second appui : annuler
  t.b.demo = CFG.DEMOLISH; return true;
}
const upgradable = t => !!t.b && t.b.t !== 'hq' && t.b.lvl < CFG.MAX_LVL;
function canUpgrade(G, p, t) { return t.owner === p.id && upgradable(t) && !t.siege && !t.b.con && afford(p, upCost(t.b.t, t.b.lvl)); }
function upgrade(G, pid, tid) {
  const p = G.players[pid], t = G.tiles[tid];
  if (G.phase !== 'play' || !canUpgrade(G, p, t)) return false;
  const c = upCost(t.b.t, t.b.lvl); p.w -= c.w; p.s -= c.s; t.b.lvl++; p.st.ups++;
  emit(G, { type: 'up', tile: tid });
  return true;
}

/* ---------- Boucle ---------- */
// Marée montante : toutes les ~55 s la rangée extérieure des terres s'enfonce (annoncée 12 s avant)
function tideStep(G) {
  if (G.phase !== 'play') return;
  const landN = G.tiles.filter(t => t.type !== 'eau').length;
  if (!G.sinking.length && G.playT >= G.tideAt - CFG.TIDE_WARN && landN > CFG.TIDE_MIN_LAND) {
    // les tuiles du bord les plus éloignées du centre des terres partent en premier (environ 12 % des terres à chaque vague)
    const dep = landDepth(G), land = G.tiles.filter(t => t.type !== 'eau');
    let cx = 0, cy = 0; for (const t of land) { cx += t.x; cy += t.y; } cx /= land.length; cy /= land.length;
    const k = Math.max(4, Math.ceil(land.length * CFG.TIDE_SHARE));
    G.sinking = land.filter(t => dep.get(t.id) === 1).sort((a, b) => Math.hypot(b.x - cx, b.y - cy) - Math.hypot(a.x - cx, a.y - cy)).slice(0, Math.min(k, land.length - CFG.TIDE_MIN_LAND)).map(t => t.id);
    if (!G.sinking.length) return;
    G.sinkAt = G.tideAt;
    for (const p of G.players) if (p.alive && G.sinking.some(id => G.tiles[id].owner === p.id)) noteTo(G, p.id, 'La marée monte : le bord de la carte va s\'enfoncer', 'warn');
    emit(G, { type: 'tideWarn', at: G.sinkAt });
  }
  if (G.sinking.length && G.playT >= G.sinkAt) {
    const sunk = G.sinking; G.sinking = [];
    for (const id of sunk) {
      const t = G.tiles[id]; if (t.type === 'eau') continue;
      if (t.b) dropRalliesTo(G, t, -1);
      t.type = 'eau'; t.owner = -1; t.b = null; t.troops = 0; t.lancers = 0; t.golems = 0; t.mages = 0; t.hurt = 0; t.siege = null; delete t.bub; delete t.relic;
      for (const r of G.regs) if (!r.done && r.path.includes(id)) r.done = true; // les colonnes qui passaient là sont englouties
    }
    G.regs = G.regs.filter(r => !r.done);
    G.burns = G.burns.filter(b => G.tiles[b.c].type !== 'eau');
    G.land = G.tiles.filter(t => t.type !== 'eau').length;
    G.sunk = (G.sunk || []).concat(sunk); G.depth = null; G.tideAt += CFG.TIDE_EVERY;
    emit(G, { type: 'sink', tiles: sunk });
  }
}
// Reliques : le joueur (ou l'équipe) qui tient 2 reliques voit son compteur monter ; il retombe à 0 s'il en perd une
function relicStep(G, dt) {
  if (G.phase !== 'play' || G.winner >= 0) return;
  const held = {};
  for (const id of G.relics) { const o = G.tiles[id].owner; if (o >= 0) { const k = G.teams ? 'e' + G.players[o].team : o; held[k] = (held[k] || 0) + 1; } }
  let lead = -1;
  for (const k in held) if (held[k] >= 2) lead = G.teams ? k : +k;
  for (const k in G.relicHold) if (k !== String(lead)) G.relicHold[k] = 0;
  if (lead !== -1) {
    const was = G.relicHold[lead] || 0; G.relicHold[lead] = was + dt;
    if (!was) emit(G, { type: 'relicHold', k: lead });
  }
  G.relicLead = lead;
  if (lead !== -1 && G.relicHold[lead] >= CFG.RELIC_TIME) {
    if (G.teams) { const team = +String(lead).slice(1); G.winTeam = team; G.winner = G.players.filter(p => p.alive && p.team === team).sort((a, b) => b.tiles - a.tiles)[0].id; emit(G, { type: 'winner', id: G.winner, team }); }
    else { G.winner = +lead; emit(G, { type: 'winner', id: G.winner }); }
  }
}
function checkEnd(G) {
  const counts = new Array(G.players.length).fill(0);
  for (const t of G.tiles) if (t.owner >= 0) counts[t.owner]++;
  for (const p of G.players) { p.tiles = counts[p.id]; if (p.tiles > p.st.tilesMax) p.st.tilesMax = p.tiles; }
  if (G.mode === 'tide' && G.phase === 'play') for (const p of G.players) {
    if (!p.alive) continue;
    if (!p.tiles) { // plus une seule tuile : éliminé
      p.alive = false; p.elimBy = -1; for (const r of G.regs) if (r.owner === p.id) r.done = true; G.regs = G.regs.filter(r => !r.done);
      for (const t of G.tiles) if (t.siege && t.siege.by === p.id) t.siege = null;
      noteTo(G, p.id, 'Vous avez perdu votre dernière terre', 'bad');
      continue;
    }
    const a = G.tiles[p.hq];
    if (!a || a.owner !== p.id) { // le point de repère (caserne de départ) a sombré ou est tombé : on prend la plus grosse garnison
      let best = null; for (const t of G.tiles) if (t.owner === p.id && (!best || (t.b && t.b.t === 'barracks') > (best.b && best.b.t === 'barracks') || t.troops > best.troops)) best = t;
      p.hq = best.id;
    }
  }
  const alive = G.players.filter(p => p.alive);
  if (G.winner < 0 && G.teams) {
    // équipes : la dernière équipe debout, ou celle qui tient ensemble la part de carte requise
    const share = new Array(G.teams).fill(0), up = new Set();
    for (const p of alive) { share[p.team] += p.tiles; up.add(p.team); }
    let win = -1; for (let k = 0; k < G.teams; k++) if (share[k] >= CFG.WIN_SHARE * G.land) win = k;
    if (up.size === 1) win = [...up][0];
    if (win >= 0) {
      G.winTeam = win;
      G.winner = alive.filter(p => p.team === win).sort((a, b) => b.tiles - a.tiles)[0].id;
      emit(G, { type: 'winner', id: G.winner, team: win });
    }
  } else if (G.winner < 0) {
    const lead = alive.find(p => p.tiles >= CFG.WIN_SHARE * G.land);
    if (alive.length === 1 || lead) {
      G.winner = (lead || alive[0]).id;
      emit(G, { type: 'winner', id: G.winner });
    }
  }
  // fin de partie pour chaque humain (en solo : le joueur 0)
  G.ended = G.ended || {};
  for (const p of G.players) {
    if (p.bot || G.ended[p.id]) continue;
    const res = G.teams && G.winTeam != null ? (G.winTeam === p.team ? 'victory' : 'defeat') : !p.alive ? 'defeat' : G.winner === p.id ? 'victory' : null;
    if (!res) continue;
    G.ended[p.id] = res; emit(G, { type: 'end', result: res, to: p.id });
    if (p.id === 0) { G.over = true; G.result = res; G.endT = G.playT; }
  }
}
function step(G, dt) {
  G.t += dt;
  if (G.phase === 'spawn') {
    G.spawnLeft -= dt;
    for (const p of G.players) if (p.bot && p.spawn < 0 && G.t >= p.spawnAt) botSpawn(G, p);
    if (G.spawnLeft <= 0) startPlay(G);
    return;
  }
  G.playT += dt;
  let any = false;
  for (const r of G.regs) {
    if (r.done) { any = true; continue; }
    // chemin coupé devant soi : l'ordre est annulé, la troupe s'arrête à la dernière tuile encore à soi
    for (let k = r.seg + 1; k < r.path.length - 1; k++) {
      if (G.tiles[r.path[k]].owner === r.owner) continue;
      let i = r.seg; while (i >= 0 && G.tiles[r.path[i]].owner !== r.owner) i--;
      if (!r.rally) noteTo(G, r.owner, 'Chemin coupé : la troupe s\'arrête', 'warn', i >= 0 ? r.path[i] : -1);
      if (i < 0) { r.done = true; any = true; break; }
      r.path = r.path.slice(0, i + 1); r.atk = false; r.gift = false;
      if (r.seg >= r.path.length - 1) { r.seg = r.path.length - 1; r.t = 0; }
      break;
    }
    // cible tombée entre d'autres mains avant l'arrivée : la troupe s'arrête sur sa dernière tuile, sans disparaître
    if (!r.done && r.atk && !r.rally) {
      const dst = G.tiles[r.path[r.path.length - 1]];
      if (dst.owner >= 0 && dst.owner !== r.owner && (dst.owner !== r.tgt || allied(G, r.owner, dst.owner)) && r.path.length > 1) {
        let i = Math.min(r.seg, r.path.length - 2); while (i >= 0 && G.tiles[r.path[i]].owner !== r.owner) i--;
        noteTo(G, r.owner, 'Cible prise par un autre : la troupe s\'arrête', 'warn', i >= 0 ? r.path[i] : -1);
        if (i < 0) { r.done = true; any = true; continue; }
        r.path = r.path.slice(0, i + 1); r.atk = false; r.gift = false;
        if (r.seg >= r.path.length - 1) { r.seg = r.path.length - 1; r.t = 0; }
      }
    }
    if (r.done) continue;
    r.t += dt * slowAt(G, r);
    while (r.t >= CFG.HEX_TIME && r.seg < r.path.length - 1) { r.t -= CFG.HEX_TIME; r.seg++; }
    if (r.seg >= r.path.length - 1) { r.done = true; any = true; emit(G, { type: 'arrived', reg: r }); arrive(G, r); }
  }
  if (any) G.regs = G.regs.filter(r => !r.done);
  // démolitions en cours (annulées si la tuile est attaquée)
  for (const t of G.tiles) if (t.b && t.b.demo > 0) {
    if (t.siege) { delete t.b.demo; noteTo(G, t.owner, 'Démolition annulée : bâtiment attaqué', 'warn', t.id); continue; }
    t.b.demo -= dt;
    if (t.b.demo <= 0) { const nm = BLD[t.b.t].name; dropRalliesTo(G, t, -1); t.b = null; emit(G, { type: 'razed', tile: t.id }); noteTo(G, t.owner, `${nm} démoli`, 'info', t.id); }
  }
  // chantiers : la construction prend du temps, les améliorations sont immédiates
  for (const t of G.tiles) if (t.b && t.b.con > 0) {
    t.b.con -= dt;
    if (t.b.con <= 0) { t.b.con = 0; if (t.owner >= 0) emit(G, { type: 'built', tile: t.id, by: t.owner }); noteTo(G, t.owner, `${BLD[t.b.t].name} terminé${t.b.t === 'tower' ? 'e' : ''}`, 'good', t.id); }
  }
  if (G.strikes && G.strikes.length) {
    for (const k of G.strikes) if (G.t >= k.at && k.atomic) {
      // explosion nucléaire : bâtiments, garnisons, assauts et colonnes rasés sur la tuile et ses 6 voisines
      // (le château d'un QG tient debout, mais les troupes à l'intérieur meurent)
      const c = G.tiles[k.tile]; let killed = 0;
      for (const t of G.tiles) {
        if (hexDist(t, c) > 1 || t.type === 'eau') continue;
        if (t.bub != null) { delete t.bub; emit(G, { type: 'bubPop', tile: t.id }); noteTo(G, t.owner, 'Votre bulle a encaissé la bombe et s\'est brisée', 'warn', t.id); continue; }
        killed += t.troops + t.golems; if (t.siege) killed += t.siege.n + t.siege.g;
        if (t.b && t.b.t !== 'hq') { dropRalliesTo(G, t, -1); t.b = null; }
        t.troops = 0; t.lancers = 0; t.golems = 0; t.mages = 0; t.hurt = 0; t.siege = null;
        for (const r of G.regs) if (!r.done && regTile(G, r) === t) { killed += r.n + r.g; r.done = true; }
      }
      G.regs = G.regs.filter(r => !r.done);
      emit(G, { type: 'atomicHit', tile: c.id, k: killed });
      k.done = true;
    }
    for (const k of G.strikes) if (G.t >= k.at && !k.done) {
      const t = G.tiles[k.tile], P = G.players[k.by];
      if (t.bub != null) { delete t.bub; emit(G, { type: 'bubPop', tile: t.id }); noteTo(G, t.owner, `Votre bulle a encaissé le plasma de ${P.name} et s'est brisée`, 'warn', t.id); noteTo(G, P.id, 'Le plasma a brisé une bulle de protection', 'warn', t.id); }
      else if (t.b && t.b.t !== 'hq') {
        const name = BLD[t.b.t].name, victim = t.owner;
        t.b = null; dropRalliesTo(G, t, -1);
        const killed = t.troops + t.golems; t.hurt = 0; t.troops = 0; t.lancers = 0; t.golems = 0; t.mages = 0;
        noteTo(G, victim, `${P.name} a pulvérisé votre ${name.toLowerCase()} et ses ${killed} soldats au plasma !`, 'bad', t.id);
        emit(G, { type: 'plasmaHit', tile: t.id, k: killed });
      }
      k.done = true;
    }
    G.strikes = G.strikes.filter(k => !k.done);
  }
  if (G.burns.length) { G.burns = G.burns.filter(b => b.until > G.t); if (burnTick(G, dt)) G.regs = G.regs.filter(r => !r.done); }
  if (towers(G, dt)) G.regs = G.regs.filter(r => !r.done);
  for (const t of G.tiles) if (t.siege) battleStep(G, t, dt);
  G.cycleT += dt;
  while (G.cycleT >= CFG.CYCLE) { G.cycleT -= CFG.CYCLE; produce(G); }
  for (const p of G.players) {
    if (!p.bot || !p.alive) continue;
    p.ai.next -= dt;
    if (p.ai.next <= 0) { p.ai.next = G.diff.think * persOf(p).think * (G.playT < 90 ? 0.7 : 1) * (0.75 + 0.5 * G.R()); botThink(G, p); }
    p.ai.ally -= dt;
    if (p.ai.ally <= 0) { p.ai.ally = 25 + G.R() * 35; botDiplomacy(G, p); }
  }
  // réponses des bots aux propositions d'alliance, une fois le délai de réflexion écoulé
  for (const pr of G.props.slice()) if (pr.at != null && G.t >= pr.at) {
    const B = G.players[pr.to];
    if (!B || !B.alive || !G.players[pr.from].alive) { G.props.splice(G.props.indexOf(pr), 1); continue; }
    if (botAccepts(G, B, pr.from)) makeAlly(G, pr.from, pr.to); else answerAlly(G, pr.from, pr.to, false);
  }
  G.winCheck -= dt;
  if (G.mode === 'tide') tideStep(G);
  if (G.mode === 'relic') relicStep(G, dt);
  if (G.winCheck <= 0) { G.winCheck = 0.5; cutOff(G); computeWalls(G); checkEnd(G); }
}

/* ---------- IA des bots ---------- */
// envoie golems puis régiments de soldats jusqu'à couvrir `need` (en puissance)
function dispatch(G, p, src, dst, need, keepN, rc, order) {
  let sent = 0;
  if (src.golems > 0 && need > 0) {
    const k = Math.min(src.golems, Math.max(1, Math.ceil(need / GP)));
    if (canOrder(G, p.id, order) && launch(G, p.id, src, dst.id, 0, rc, false, k, order)) { sent += k * GP; need -= k * GP; }
  }
  const avail = src.troops - Math.max(keepN, CFG.MIN_GARRISON);
  if (need > 0 && avail >= CFG.MIN_CAPTURE) {
    const n = Math.min(avail, Math.max(CFG.MIN_CAPTURE, Math.ceil(need)));
    if (send(G, p.id, src.id, dst.id, n, rc, 0, order)) sent += n;
  }
  return sent;
}
// caractères des bots : rythme, agressivité, expansion, économie, défense, bâtiments préférés, goût pour monter un bâtiment très haut
const PERS = {
  conquerant: { think: 0.85, aggro: 0.55, expand: 1.8, econ: 0.75, keep: 0.7, ups: { barracks: 0.55, hq: 1.4, mill: 1.2 }, tall: 0.25 },
  batisseur:  { think: 1.05, aggro: 1.6,  expand: 1.1, econ: 1.5,  keep: 1,   ups: { mill: 0.6, quarry: 0.6, hq: 0.6 }, tall: 0.55 },
  defenseur:  { think: 1,    aggro: 1.35, expand: 1,   econ: 1.15, keep: 1.6, ups: { bastion: 0.45, tower: 0.45, hq: 0.8 }, tall: 0.4 },
  explorateur:{ think: 0.9,  aggro: 1.1,  expand: 2.2, econ: 0.9,  keep: 0.8, ups: { quarry: 0.8, barracks: 0.8 }, tall: 0.2 },
  mage:       { think: 1,    aggro: 1.2,  expand: 1.2, econ: 1.2,  keep: 1,   ups: { arcane: 0.35, mill: 0.8 }, tall: 0.45, spells: 2 },
  equilibre:  { think: 1,    aggro: 1,    expand: 1.3, econ: 1,    keep: 1,   ups: {}, tall: 0.3 },
};
const PERS_KEYS = Object.keys(PERS);
const persOf = p => p.ai.pers || PERS.equilibre;
function botThink(G, p) {
  const D = G.diff, my = [];
  for (const t of G.tiles) if (t.owner === p.id) my.push(t);
  if (!my.length) return;
  const ctx = { my, e: econ(G, p), targeted: new Set(), enemyAdj: new Set(), hq: G.tiles[p.hq] };
  for (const r of G.regs) if (r.owner === p.id && !r.done && !r.rally) ctx.targeted.add(r.path[r.path.length - 1]);
  for (const t of G.tiles) if (t.siege && t.siege.by === p.id) ctx.targeted.add(t.id);
  for (const t of my) for (const j of t.nb) { const u = G.tiles[j]; if (u.owner >= 0 && u.owner !== p.id && !allied(G, p.id, u.owner)) { ctx.enemyAdj.add(t.id); break; } }
  // réserve du QG selon la menace
  let threat = 0;
  for (const u of G.tiles) if (u.owner >= 0 && u.owner !== p.id && !allied(G, p.id, u.owner) && hexDist(u, ctx.hq) <= 3) threat += power(u);
  for (const r of G.regs) if (r.owner !== p.id && hexDist(G.tiles[r.path[r.path.length - 1]], ctx.hq) <= 1) threat += regPow(r);
  const base = G.playT < 150 ? 0 : Math.min(10, 2 + Math.floor(G.playT / 120)); // début de partie : le QG ne garde presque rien, tout sert à conquérir
  ctx.hqKeep = Math.max(base, Math.ceil(threat * 1.1 / (ctx.hq.b && ctx.hq.b.t === 'hq' ? FX.hqDef(ctx.hq.b.lvl) : 1)) + 1);
  const MIN = CFG.MIN_GARRISON;
  const PR = persOf(p);
  ctx.keep = t => Math.max(MIN, t === ctx.hq ? ctx.hqKeep : (t.b && t.b.t === 'bastion' ? Math.floor(t.troops * Math.min(0.9, D.keep * PR.keep)) : 0));
  // petites erreurs humaines : hésiter, viser une tuile moins intéressante, envoyer un peu trop peu (plus rares en difficile)
  const oops = G.playT > 20 && G.R() < (D.err || 0.06) ? ['hesite', 'cible', 'court'][Math.floor(G.R() * 3)] : null;
  ctx.oops = oops;
  if (G.R() < Math.min(1, D.econ * PR.econ)) botEconomy(G, p, ctx);
  botDefend(G, p, ctx);
  botFocus(G, p, ctx);
  ctx.full = G.playT > 60 && ctx.e.pop > ctx.e.cap * 0.85;
  if ((G.playT > D.aggro * PR.aggro || ctx.full) && oops !== 'hesite') { botAttack(G, p, ctx); if (ctx.full) botAttack(G, p, ctx); }
  botExpand(G, p, ctx);
  botConsolidate(G, p, ctx);
  botSpells(G, p, ctx);
}
// sorts des bots : plasma sur un bâtiment de front, foudre sur la plus grosse armée voisine, terre brûlée devant une attaque
function botSpells(G, p, ctx) {
  const L = spellLevel(G, p.id); if (!L || G.R() > (G.diff.spells || 0.5) * (persOf(p).spells || 1)) return;
  for (const t of ctx.my) if (t.b && t.b.t === 'arcane' && canBuyMage(G, p.id, t.id) && G.R() < 0.5) buyMage(G, p.id, t.id);
  for (const sp of ['atomic', 'plasma', 'bolt', 'shield', 'burn']) if (p.potions[sp] < 1 && canBuyPotion(G, p.id, sp)) { buyPotion(G, p.id, sp); break; }
  const foe = u => u.owner >= 0 && u.owner !== p.id && !allied(G, p.id, u.owner);
  if (p.potions.atomic > 0) {
    let best = null, bs = 40;
    for (const u of G.tiles) {
      if (!foe(u) || !canCast(G, p.id, 'atomic', u.id) || !nearOwn(G, p.id, u, 4)) continue;
      let sc = 0, mine = false;
      for (const v of G.tiles) if (hexDist(v, u) <= 1) { if (v.owner === p.id) mine = true; else if (foe(v)) sc += power(v) + (v.b && v.b.t !== 'hq' ? 15 : 0); }
      if (!mine && sc > bs) { bs = sc; best = u; }
    }
    if (best && cast(G, p.id, 'atomic', best.id)) return;
  }
  if (p.potions.plasma > 0) {
    let best = null, bs = 0;
    for (const u of G.tiles) if (foe(u) && u.b && u.b.t !== 'hq' && !u.b.con && u.bub == null) { const sc = { bastion: 5, tower: 5, barracks: 4, arcane: 4 }[u.b.t] || 2; if (sc > bs && canCast(G, p.id, 'plasma', u.id) && nearOwn(G, p.id, u, 4)) { bs = sc; best = u; } }
    if (best && cast(G, p.id, 'plasma', best.id)) return;
  }
  if (p.potions.shield > 0) { // bulle sur sa plus grosse garnison exposée
    let best = null, bs = 12;
    for (const u of ctx.my) if (u.bub == null && power(u) > bs && ctx.enemyAdj.has(u.id)) { bs = power(u); best = u; }
    if (best && cast(G, p.id, 'shield', best.id)) return;
  }
  if (p.potions.bolt > 0) {
    let best = null, bs = 15;
    for (const u of G.tiles) if (foe(u) && u.bub == null && power(u) > bs && canCast(G, p.id, 'bolt', u.id) && nearOwn(G, p.id, u, 4)) { bs = power(u); best = u; }
    if (best && cast(G, p.id, 'bolt', best.id)) return;
  }
  if (p.potions.burn > 0) {
    for (const r of G.regs) {
      if (r.done || !foe({ owner: r.owner }) || regPow(r) < 15) continue;
      const dst = G.tiles[r.path[r.path.length - 1]]; if (dst.owner !== p.id) continue;
      const u = G.tiles[r.path[Math.min(r.path.length - 1, r.seg + 1)]];
      if (cast(G, p.id, 'burn', u.id)) return;
    }
  }
}
function botEconomy(G, p, ctx) {
  const { my, e } = ctx; let acts = 0;
  const free = t => !t.b && !t.siege;
  // 0. première caserne dès que possible (sinon le blé ne sert à rien)
  if (!(e.bld.barracks) && my.length >= 2) {
    const c = my.filter(t => free(t)).sort((a, b) => (a.type === 'plaine' ? 0 : a.type === 'pierre' ? 1 : 2) - (b.type === 'plaine' ? 0 : b.type === 'pierre' ? 1 : 2))[0];
    if (c && build(G, p.id, c.id, 'barracks')) acts++;
  }
  // 1. moulins (le blé nourrit les casernes) puis carrières
  for (const type of (p.s < 10 && (e.bld.quarry || 0) < 2 ? ['quarry', 'mill'] : ['mill', 'quarry'])) {
    const terr = type === 'quarry' ? 'pierre' : 'ble';
    for (const t of my) {
      if (acts >= 2) return;
      if (t.type === terr && free(t) && build(G, p.id, t.id, type)) acts++;
    }
  }
  // 2. caserne : une pour ~10 tuiles, tant que l'armée n'est pas au plafond
  const netW = e.cap - e.pop, nb = e.bld.barracks || 0;
  if (nb < 1 + Math.floor(my.length / 10) && e.pop < e.cap * 0.8 && nb < 12) {
    const c = my.filter(t => free(t)).sort((a, b) => (a.type === 'plaine' ? 0 : 4) + hexDist(a, ctx.hq) - (b.type === 'plaine' ? 0 : 4) - hexDist(b, ctx.hq))[0];
    if (c && build(G, p.id, c.id, 'barracks')) acts++;
  }
  // 3. bastion sur le front
  const nbas = e.bld.bastion || 0;
  if (ctx.enemyAdj.size && nbas < 1 + Math.floor(my.length / 10)) {
    let best = null, bs = -1;
    for (const id of ctx.enemyAdj) {
      const t = G.tiles[id];
      if (!free(t)) continue;
      if (my.some(u => u.b && u.b.t === 'bastion' && hexDist(u, t) <= 2)) continue; // les zones ne se cumulent pas
      const sc = t.troops + (t.type === 'plaine' ? 6 : 0) + 10 / (1 + hexDist(t, ctx.hq));
      if (sc > bs) { bs = sc; best = t; }
    }
    if (best && build(G, p.id, best.id, 'bastion')) acts++;
  }
  // 3b. tour sur le front, hors de portée d'une autre tour
  const ntw = e.bld.tower || 0;
  if (ctx.enemyAdj.size && ntw < Math.floor(my.length / 12) && p.s >= 20) {
    let best = null, bs = -1;
    for (const id of ctx.enemyAdj) {
      const t = G.tiles[id];
      if (!free(t) || my.some(u => u.b && u.b.t === 'tower' && hexDist(u, t) <= 2)) continue;
      const sc = t.troops + 10 / (1 + hexDist(t, ctx.hq)) + G.R() * 3;
      if (sc > bs) { bs = sc; best = t; }
    }
    if (best && build(G, p.id, best.id, 'tower')) acts++;
  }
  // 3c. usine à sorts une fois installé
  if (!e.bld.arcane && my.length >= 18 && p.s >= 70 && p.w >= 50) {
    const c = my.filter(t => free(t) && !ctx.enemyAdj.has(t.id)).sort((a, b) => hexDist(a, ctx.hq) - hexDist(b, ctx.hq))[1];
    if (c && build(G, p.id, c.id, 'arcane')) acts++;
  }
  // 4. améliorations : la moins chère pondérée par l'intérêt
  const ups = [];
  for (const t of my) {
    if (!upgradable(t)) continue;
    const c = upCost(t.b.t, t.b.lvl);
    const wgt = { hq: 0.7, quarry: 0.8, mill: netW < 15 ? 0.6 : 1.2, barracks: netW > 15 ? 1 : 2.5, bastion: ctx.enemyAdj.has(t.id) ? 1.1 : 3, tower: ctx.enemyAdj.has(t.id) ? 1.2 : 2.5, arcane: 1.6 }[t.b.t] || 2;
    const pw = persOf(p).ups[t.b.t] || 1, fav = p.ai.fav && p.ai.fav[t.b.t] === t.id ? 0.45 : 1;
    ups.push({ t, sc: (c.w + c.s) * wgt * pw * fav * (0.65 + 0.7 * G.R()) });
  }
  // certains bots montent un bâtiment favori très haut au lieu de tout faire progresser au même rythme
  if (ups.length && G.R() < persOf(p).tall) {
    const best = ups.slice().sort((a, b) => (b.t.b.lvl - a.t.b.lvl) || (a.sc - b.sc)).find(u => (persOf(p).ups[u.t.b.t] || 1) < 1 || u.t.b.t === 'barracks' || u.t.b.t === 'hq');
    if (best) { p.ai.fav[best.t.b.t] = best.t.id; best.sc *= 0.2; }
  }
  ups.sort((a, b) => a.sc - b.sc);
  for (const u of ups) { if (acts >= 3) break; if (upgrade(G, p.id, u.t.id)) acts++; }
}
function armyOf(G, id) { let a = 0; for (const t of G.tiles) if (t.owner === id) a += power(t); for (const r of G.regs) if (r.owner === id && !r.done) a += regPow(r); return a; }
function botDiplomacy(G, p) {
  if (G.teams) return; // alliances fixes en mode équipes
  // trahison opportuniste : plus le bot écrase son allié (terres + armée), plus il a de chances de rompre
  let tempted = false;
  for (const o of G.players) {
    if (!o.alive || !allied(G, p.id, o.id)) continue;
    const adj = G.tiles.some(t => t.owner === p.id && t.nb.some(j => G.tiles[j].owner === o.id));
    const ratio = 0.5 * p.tiles / Math.max(1, o.tiles) + 0.5 * armyOf(G, p.id) / Math.max(5, armyOf(G, o.id));
    if (ratio < 1.5) continue;
    tempted = true;
    const chance = Math.min(0.9, 0.3 + 0.3 * (ratio - 1.5)) * (adj ? 1 : 0.5);
    if (G.R() < chance) { breakAlly(G, p.id, o.id); return; }
  }
  if (tempted) p.ai.ally = 8 + G.R() * 10; // nettement plus fort qu'un allié : il y repense bientôt
  if (allyCount(G, p.id) >= 2 || G.R() < 0.4) return;
  const cands = G.players.filter(o => o.alive && o.id !== p.id && !allied(G, p.id, o.id) && !isTraitor(G, o.id) && !(p.ai.wronged && p.ai.wronged[o.id]));
  if (!cands.length) return;
  const o = cands[Math.floor(G.R() * cands.length)];
  if (!o.bot && G.props.some(x => x.from === p.id)) return;
  proposeAlly(G, p.id, o.id);
}
function botExpand(G, p, ctx) {
  // conquête des tuiles libres : plusieurs envois par réflexion (surtout au début), y compris depuis le QG
  let sends = 0;
  const lim = Math.max(1, Math.round((G.diff.sends + (G.playT < 150 ? 2 : 0)) * persOf(p).expand));
  const srcs = ctx.my.filter(t => t.troops >= CFG.MIN_GARRISON + 5).sort((a, b) => b.troops - a.troops);
  for (const s of srcs) {
    if (sends >= lim) break;
    let rc = null;
    while (sends < lim && s.troops - ctx.keep(s) >= 5) {
      rc = rc || reach(G, s);
      let best = -1, bs = -1e9;
      for (const j of rc.targets) {
        const u = G.tiles[j];
        if (u.owner !== -1 || u.siege || ctx.targeted.has(j)) continue;
        const val = (u.type === 'ble' ? 3 : u.type === 'pierre' ? 3.3 : 1.2) + (u.b ? 2 : 0) + (u.relic ? 8 : 0) + G.R() * (ctx.oops === 'cible' ? 6 : 0.8);
        const sc = val - rc.dist.get(j) * 0.9;
        if (sc > bs) { bs = sc; best = j; }
      }
      if (best < 0) break;
      let n = s.troops - ctx.keep(s) >= CFG.CAPTURE_COST + CFG.MIN_GARRISON ? CFG.CAPTURE_COST + CFG.MIN_GARRISON : CFG.MIN_CAPTURE;
      n += towerThreat(G, p.id, G.tiles[best]); // marge contre les tours ennemies à portée
      if (ctx.oops === 'court' && !sends) { n = CFG.CAPTURE_COST - 1; ctx.oops = null; } // un envoi un peu juste : perdu, sans gravité
      if (n > s.troops - ctx.keep(s) && n > CFG.CAPTURE_COST) break;
      if (!send(G, p.id, s.id, best, n, rc)) break;
      ctx.targeted.add(best); sends++;
    }
  }
  // petites garnisons éparpillées : plusieurs tuiles voisines attaquent ensemble la même tuile libre
  if (sends >= lim) return;
  const seen = new Set(), cands = [];
  for (const t of ctx.my) for (const j of t.nb) {
    const u = G.tiles[j];
    if (seen.has(j) || u.owner !== -1 || u.type === 'eau' || u.siege || ctx.targeted.has(j)) continue;
    seen.add(j);
    const from = u.nb.map(k => G.tiles[k]).filter(v => v.owner === p.id && !v.siege && v.troops - ctx.keep(v) >= 1);
    const tot = from.reduce((a, v) => a + Math.floor(v.troops - ctx.keep(v)), 0);
    if (tot >= CFG.CAPTURE_COST + 1 + towerThreat(G, p.id, u)) cands.push({ u, from, tot, val: (u.type === 'ble' ? 3 : u.type === 'pierre' ? 3.3 : 1.2) + G.R() });
  }
  cands.sort((a, b) => b.val - a.val);
  for (const c of cands) {
    if (sends >= lim) break;
    if (c.from.some(v => v.troops - ctx.keep(v) < 1)) continue; // déjà vidées par un autre envoi
    const order = newOrder(G); let ok = 0;
    for (const v of c.from) { const n = Math.floor(v.troops - ctx.keep(v)); if (n >= 1 && send(G, p.id, v.id, c.u.id, n, null, 0, order)) ok++; }
    if (ok) { ctx.targeted.add(c.u.id); sends++; }
  }
}
function botDefend(G, p, ctx) {
  for (const t of ctx.my) {
    const s = t.siege;
    if (!s || s.by === p.id) continue;
    const d = defense(G, t);
    if (s.ap * 1.1 < d.D) continue;
    const remain = s.dur - s.t;
    const sp = s.ap;
    let need = Math.ceil((sp * 1.15 - d.D) / Math.max(1, d.eff)) + 1;
    for (const src of ctx.my) {
      if (need <= 0) break;
      if (src === t || (src.troops < CFG.MIN_GARRISON + 5 && !src.golems) || hexDist(src, t) * CFG.HEX_TIME > remain) continue;
      const rc = reach(G, src), dd = rc.dist.get(t.id);
      if (dd === undefined || dd * CFG.HEX_TIME > remain - 0.1) continue;
      need -= dispatch(G, p, src, t, need, t === ctx.hq ? CFG.MIN_GARRISON : ctx.keep(src), rc);
    }
  }
}
function botAttack(G, p, ctx) {
  ctx.order = newOrder(G);
  const D = G.diff, cand = new Set();
  for (const id of ctx.enemyAdj) for (const j of G.tiles[id].nb) {
    const u = G.tiles[j];
    if (u.owner >= 0 && u.owner !== p.id && !allied(G, p.id, u.owner) && !ctx.targeted.has(j)) cand.add(j);
  }
  if (!cand.size) return;
  let best = null, bs = -1e9, bestNeed = 0;
  for (const j of cand) {
    const u = G.tiles[j], d = defense(G, u);
    const need = Math.ceil(d.D * (ctx.full ? Math.min(D.margin, 1.12) : D.margin)) + 3;
    let avail = 0;
    for (const s of ctx.my) if (hexDist(s, u) <= 3) avail += Math.max(0, s.troops - ctx.keep(s)) + GP * s.golems;
    if (avail < need) continue;
    const val = 2 + (u.type !== 'plaine' ? 1 : 0) + (u.b ? (u.b.t === 'hq' ? 30 : 2) : 0) + (u.relic ? 40 : 0); // reliques : cibles prioritaires
    const sc = val * 10 / (need + 10) + G.R();
    if (sc > bs) { bs = sc; best = u; bestNeed = need; }
  }
  if (ctx.focus && cand.has(ctx.focus.id)) {
    const d = defense(G, ctx.focus), need = Math.ceil(d.D * (ctx.full ? Math.min(D.margin, 1.12) : D.margin)) + 3;
    let avail = 0;
    for (const s of ctx.my) if (hexDist(s, ctx.focus) <= 3) avail += Math.max(0, s.troops - ctx.keep(s)) + GP * s.golems;
    if (avail >= need) { best = ctx.focus; bestNeed = need; p.ai.focus = null; }
  }
  if (!best) return;
  const srcs = ctx.my.filter(s => hexDist(s, best) <= 3 && (s.troops - ctx.keep(s) >= 5 || s.golems > 0)).sort((a, b) => hexDist(a, best) - hexDist(b, best));
  let left = bestNeed;
  for (const s of srcs) {
    if (left <= 0) break;
    const rc = reach(G, s), dd = rc.dist.get(best.id);
    if (dd === undefined || dd > 3) continue;
    left -= dispatch(G, p, s, best, left, ctx.keep(s), rc, ctx.order);
  }
  ctx.targeted.add(best.id);
}
function botFocus(G, p, ctx) {
  // cible stratégique : on choisit une tuile ennemie et on masse les troupes à côté
  const ai = p.ai;
  let f = ai.focus != null ? G.tiles[ai.focus] : null;
  if (!f || f.owner < 0 || f.owner === p.id || allied(G, p.id, f.owner) || G.t > ai.focusUntil || !f.nb.some(j => G.tiles[j].owner === p.id)) {
    f = null; let bs = -1e9;
    for (const id of ctx.enemyAdj) for (const j of G.tiles[id].nb) {
      const u = G.tiles[j];
      if (u.owner < 0 || u.owner === p.id || allied(G, p.id, u.owner)) continue;
      const d = defense(G, u).D;
      const val = 2 + (u.type !== 'plaine' ? 1 : 0) + (u.b ? (u.b.t === 'hq' ? 25 : 3) : 0);
      const sc = val * 20 / (d + 20) + G.R();
      if (sc > bs) { bs = sc; f = u; }
    }
    ai.focus = f ? f.id : null; ai.focusUntil = G.t + 45;
  }
  ctx.focus = f;
  ctx.stage = null;
  if (f) {
    let bs = -1;
    for (const j of f.nb) { const u = G.tiles[j]; if (u.owner === p.id) { const sc = power(u) + (u.b && u.b.t === 'bastion' ? 30 : 0); if (sc > bs) { bs = sc; ctx.stage = u; } } }
  }
}
function botConsolidate(G, p, ctx) {
  // pas de front ennemi : le surplus du QG et des casernes part vers la frontière pour s'étendre
  if (!ctx.enemyAdj.size) {
    const front = ctx.my.filter(t => t.nb.some(j => G.tiles[j].owner < 0 && G.tiles[j].type !== 'eau'));
    for (const s of ctx.my) {
      if (!s.b || (s.b.t !== 'hq' && s.b.t !== 'barracks') || front.includes(s)) continue;
      const avail = s.troops - ctx.keep(s);
      if (avail < 6 || !front.length) continue;
      const dest = front.reduce((a, b) => hexDist(a, s) <= hexDist(b, s) ? a : b);
      send(G, p.id, s.id, dest.id, avail);
    }
    return;
  }
  let dest = ctx.stage, ds = -1;
  if (!dest || G.R() < 0.3) for (const id of ctx.enemyAdj) {
    const t = G.tiles[id]; let th = 0;
    for (const j of t.nb) { const u = G.tiles[j]; if (u.owner >= 0 && u.owner !== p.id && !allied(G, p.id, u.owner)) th += power(u) + 5; }
    const sc = th + (t.b && t.b.t === 'bastion' ? 40 : 0) + G.R() * 5;
    if (sc > ds) { ds = sc; dest = t; }
  }
  if (!dest) return;
  let moves = 0;
  const srcs = ctx.my.slice().sort((a, b) => (b.b && (b.b.t === 'hq' || b.b.t === 'barracks') ? 1 : 0) - (a.b && (a.b.t === 'hq' || a.b.t === 'barracks') ? 1 : 0));
  for (const s of srcs) {
    if (moves >= 3) break;
    if (s === dest || ctx.enemyAdj.has(s.id)) continue;
    if (ctx.stage && hexDist(s, ctx.focus) <= 2 && dest === ctx.stage) continue;
    if (s.golems > 0 && canOrder(G, p.id) && launch(G, p.id, s, dest.id, 0, reach(G, s), false, s.golems)) { moves++; continue; }
    const avail = s.troops - ctx.keep(s);
    if (avail < 6) continue;
    if (send(G, p.id, s.id, dest.id, avail)) moves++;
  }
}

return { EMOTES, emote, toggleGate, gatesAt, breached, slowAt, arrive, badName, CIVS, setCiv, ARMY_TIERS, armyAtk, MAPS, MAP_KEYS, genMap, HEAVY_CD, armyOf, atkOf, hpOf, canBuyMage, buyMage, canDemolish, demolish, wallPass, SPELL, canCast, cast, canBuyPotion, buyPotion, spellLevel, spellReady, CFG, HEX, SQ3, DIRS, TERRAIN, BLD, FX, DIFF, COLORS, hexDist, pathTo, power, ratioAmount, createGame, step, chooseSpawn, validSpawn, startPlay,
  reach, send, defense, zoneBastion, econ, build, canBuild, canPlace, upgrade, canUpgrade, upgradable, upCost, afford, botThink,
  terrainName, BIOME, seaLinked, allied, isTraitor, proposeAlly, answerAlly, breakAlly, setRally, activeOrders, activeAttacks, canOrder, newOrder, isCoast };
})();
if (typeof module !== 'undefined') module.exports = TC;
