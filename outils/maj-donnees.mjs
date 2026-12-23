// Mise à jour mensuelle des données publiques. Aucune dépendance : node outils/maj-donnees.mjs
// Chaque source est indépendante : si l'une échoue, ses anciennes données restent en place.
import { readFile, writeFile } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { km, mediane } from '../js/calc.js';

const DEP = '07', dossier = new URL('../data/', import.meta.url);
const lire = async f => JSON.parse(await readFile(new URL(f, dossier)));
const ecrire = (f, d) => writeFile(new URL(f, dossier), JSON.stringify(d));
const pause = ms => new Promise(r => setTimeout(r, ms));

async function charger(url, type = 'json') {
  for (let essai = 1; ; essai++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(120000), headers: { accept: type === 'json' ? 'application/json' : '*/*' } });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return type === 'json' ? await r.json() : await r.text();
    } catch (e) { if (essai === 3) throw new Error(`${new URL(url).host} : ${e.message}`); await pause(essai * 3000); }
  }
}

// Lecture CSV qui respecte les guillemets.
export function csv(texte) {
  const lignes = []; let l = [], c = '', q = false;
  for (let i = 0; i < texte.length; i++) {
    const x = texte[i];
    if (q) { if (x === '"') { if (texte[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; }
    else if (x === '"') q = true; else if (x === ',') { l.push(c); c = ''; }
    else if (x === '\n') { l.push(c.replace(/\r$/, '')); lignes.push(l); l = []; c = ''; } else c += x;
  }
  if (c || l.length) { l.push(c); lignes.push(l); }
  const [tete, ...reste] = lignes;
  return reste.filter(r => r.length === tete.length).map(r => Object.fromEntries(tete.map((t, i) => [t, r[i]])));
}

async function serieBCE(cle) {
  const [jeu, ...reste] = cle.split('.');
  const t = await charger(`https://data-api.ecb.europa.eu/service/data/${jeu}/${reste.join('.')}?startPeriod=2020-01&format=csvdata&detail=dataonly`, 'texte');
  const pts = csv(t || '').filter(r => /^\d{4}-\d{2}$/.test(r.TIME_PERIOD) && r.OBS_VALUE !== '' && isFinite(r.OBS_VALUE)).map(r => [r.TIME_PERIOD, +(+r.OBS_VALUE).toFixed(2)]).sort();
  if (pts.length < 48) throw new Error(`série ${cle} incomplète (${pts.length} mois)`);
  return pts;
}
async function majTaux() {
  const d = await lire('taux.json');
  // Même série que MIR.M.FR.B.A2C.P.R.A.2250.EUR.N sur Webstat (Banque de France).
  d.credit = { nom: 'Taux moyen des crédits', source: 'Banque de France via la BCE : crédits à l’habitat à taux fixe de plus de 10 ans', points: await serieBCE('MIR.M.FR.B.A2C.P.R.A.2250.EUR.N') };
  d.oat.points = await serieBCE('IRS.M.FR.L.L40.CI.0000.EUR.N.Z');
  await ecrire('taux.json', d);
  return `jusqu’à ${d.credit.points.at(-1)[0]}`;
}

// Une vente retenue = une seule maison, sans appartement ni local commercial.
export function ventesMaisons(lignes) {
  const groupes = new Map();
  for (const l of lignes) if (l.nature_mutation === 'Vente' && l.id_mutation) (groupes.get(l.id_mutation) || groupes.set(l.id_mutation, []).get(l.id_mutation)).push(l);
  const ventes = [];
  for (const g of groupes.values()) {
    const maisons = new Map(), sols = new Map(); let autre = false;
    for (const l of g) {
      if (l.type_local === 'Maison') maisons.set([l.id_parcelle, l.adresse_numero, l.surface_reelle_bati, l.nombre_pieces_principales].join('|'), l);
      else if (l.type_local && l.type_local !== 'Dépendance') autre = true;
      if (+l.surface_terrain) sols.set([l.id_parcelle, l.nature_culture, l.nature_culture_speciale, l.surface_terrain].join('|'), +l.surface_terrain);
    }
    if (autre || maisons.size !== 1) continue;
    const l = [...maisons.values()][0], prix = +l.valeur_fonciere, s = +l.surface_reelle_bati, m2 = prix / s;
    if (!(s >= 20 && s <= 500 && m2 >= 300 && m2 <= 8000)) continue;
    ventes.push([l.date_mutation, l.code_commune, Math.round(prix), s, [...sols.values()].reduce((a, b) => a + b, 0), +l.nombre_pieces_principales || 0, +(+l.latitude).toFixed(3), +(+l.longitude).toFixed(3)]);
  }
  return ventes.sort((a, b) => a[0] < b[0] ? -1 : 1);
}
const reculer = (iso, mois) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() - mois); return d.toISOString().slice(0, 10); };

// Fichiers nationaux publiés en avril et octobre : full-2025.csv.gz, full-2026-s1.csv.gz…
async function fichiersVentes() {
  const jeu = await charger('https://www.data.gouv.fr/api/1/datasets/5cc1b94a634f4165e96436c1/');
  const urls = (jeu?.resources || []).map(r => r.url).filter(u => /^https:\/\/static\.data\.gouv\.fr\/.*\/full-\d{4}(-s\d)?\.csv\.gz$/.test(u)).sort((a, b) => a.split('/').pop() < b.split('/').pop() ? -1 : 1);
  if (urls.length < 4) throw new Error(`fichiers de ventes introuvables (${urls.length})`);
  return urls;
}
// Lecture au fil de l'eau : seules les lignes du département sont gardées en mémoire.
async function lignesDepartement(url) {
  for (let essai = 1; ; essai++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(600000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const flux = Readable.fromWeb(r.body), gz = createGunzip(); flux.on('error', e => gz.destroy(e));
      let tete = null; const garde = [];
      for await (const l of createInterface({ input: flux.pipe(gz), crlfDelay: Infinity })) { if (!tete) tete = l; else if (l.includes(`,${DEP},`)) garde.push(l); }
      return csv([tete, ...garde].join('\n')).filter(l => l.code_departement === DEP);
    } catch (e) { if (essai === 3) throw new Error(`${url.split('/').pop()} : ${e.message}`); await pause(essai * 5000); }
  }
}

async function majCommunes() {
  const liste = await charger(`https://geo.api.gouv.fr/departements/${DEP}/communes?fields=nom,code,codesPostaux,centre,population&format=json`);
  if (!liste?.length) throw new Error('liste des communes vide');
  const fichiers = await fichiersVentes(), ventes = [];
  for (const f of fichiers) for (const v of ventesMaisons(await lignesDepartement(f))) ventes.push(v);
  if (ventes.length < 1000) throw new Error(`seulement ${ventes.length} ventes lues`);
  ventes.sort((a, b) => a[0] < b[0] ? -1 : 1);
  const fin = ventes.at(-1)[0], d36 = reculer(fin, 36), d24 = reculer(fin, 24), d48 = reculer(fin, 48);
  const anciens = Object.fromEntries((await lire('communes.json')).map(c => [c.code, c])), par = {};
  for (const v of ventes) (par[v[1]] ||= []).push(v);
  const m2 = l => mediane(l.map(v => v[2] / v[3]));
  const communes = liste.map(c => {
    const v = par[c.code] || [], rec = v.filter(x => x[0] >= d36), a = v.filter(x => x[0] >= d24), b = v.filter(x => x[0] >= d48 && x[0] < d24);
    const [lon, lat] = c.centre.coordinates;
    return { code: c.code, nom: c.nom, cp: c.codesPostaux, pop: c.population, lat, lon,
      aubenas: Math.round(km([lat, lon], [44.6197, 4.3903])), privas: Math.round(km([lat, lon], [44.7353, 4.5992])),
      ventes: rec.length, prixM2: rec.length >= 3 ? Math.round(m2(rec)) : null, prixMedian: rec.length >= 3 ? Math.round(mediane(rec.map(x => x[2]))) : null,
      evolution: a.length >= 20 && b.length >= 20 ? +((m2(a) / m2(b) - 1) * 100).toFixed(1) : null,
      risques: anciens[c.code]?.risques, radon: anciens[c.code]?.radon, sismicite: anciens[c.code]?.sismicite };
  });
  await ecrire('communes.json', communes);
  await ecrire('ventes.json', ventes.filter(x => x[0] >= d36));
  return `ventes jusqu’au ${fin.split('-').reverse().join('/')}`;
}

async function majRisques() {
  const communes = await lire('communes.json');
  if (!communes.length) throw new Error('communes absentes');
  const court = s => /inondation|crue/i.test(s) ? 'inondation' : /for[eê]t/i.test(s) ? 'feu de forêt' : /tassements? diff|argile|gonflement/i.test(s) ? 'argiles' : /mouvement|glissement|[eé]boulement|chute/i.test(s) ? 'mouvement de terrain' : /min(ier|es?\b)/i.test(s) ? 'risque minier' : /nucl[eé]aire/i.test(s) ? 'nucléaire' : /barrage/i.test(s) ? 'rupture de barrage' : /industriel/i.test(s) ? 'risque industriel' : null;
  let lus = 0;
  for (let i = 0; i < communes.length; i += 10) {
    const lot = communes.slice(i, i + 10), codes = lot.map(c => c.code).join(',');
    const [r, ra] = await Promise.all([
      charger(`https://georisques.gouv.fr/api/v1/gaspar/risques?code_insee=${codes}&page=1&page_size=10`),
      charger(`https://georisques.gouv.fr/api/v1/radon?code_insee=${codes}&page=1&page_size=10`)]);
    for (const x of r?.data || []) { const c = lot.find(c => c.code === x.code_insee); if (!c) continue; lus++;
      c.risques = [...new Set((x.risques_detail || []).map(d => court(d.libelle_risque_long || '')).filter(Boolean))];
      c.sismicite = (x.risques_detail || []).map(d => d.zone_sismicite).find(Boolean) || null; }
    for (const x of ra?.data || []) { const c = lot.find(c => c.code === x.code_insee); if (c) c.radon = +x.classe_potentiel || null; }
    await pause(200);
  }
  if (!lus) throw new Error('réponse Géorisques inattendue');
  await ecrire('communes.json', communes);
  return `${lus} communes`;
}

if (process.argv[1]?.endsWith('maj-donnees.mjs')) {
  const etat = await lire('etat.json');
  for (const [nom, f] of [['taux', majTaux], ['prix', majCommunes], ['risques', majRisques]]) {
    try { etat.sources[nom] = { ok: true, le: new Date().toISOString().slice(0, 10), detail: await f() }; }
    catch (e) { etat.sources[nom] = { ...etat.sources[nom], ok: false, detail: e.message }; console.log(`::warning::${nom} : ${e.message}`); }
    console.log(nom, etat.sources[nom]);
  }
  etat.majLe = new Date().toISOString().slice(0, 10);
  await ecrire('etat.json', etat);
}
