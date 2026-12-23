// Calculs purs : aucun accès à l'écran ni au stockage.
export const borne = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lin = (x, zero, plein) => borne((x - zero) / (plein - zero));
const n = v => Number(v) || 0;

// Part mensuelle remboursée par euro emprunté, assurance comprise.
export function coefMensuel(tauxPct, annees, assurancePct = 0) {
  const r = tauxPct / 1200, m = annees * 12;
  return (r ? r / (1 - (1 + r) ** -m) : 1 / m) + assurancePct / 1200;
}

// Achat ancien en Ardèche : droits de mutation à 5,80665 % (taux départemental resté à 4,5 %).
export function fraisNotaire(prix) {
  if (prix <= 0) return 0;
  const t = [[6500, .0387], [17000, .01596], [60000, .01064], [Infinity, .00799]];
  let bas = 0, em = 0;
  for (const [haut, taux] of t) { if (prix > bas) em += (Math.min(prix, haut) - bas) * taux; bas = haut; }
  return prix * .0580665 + em * 1.2 + prix * .001 + 1200;
}
const DOSSIER = 1000, GARANTIE = .012, DUREE_AIDE = 240;

export const revenus = p => n(p.salaire1) + n(p.salaire2) + n(p.locatifs)
  + (p.compterPrimes ? (n(p.salaire1) * n(p.primes1) + n(p.salaire2) * n(p.primes2)) / 12 : 0);

// aides = { apport, pretTravaux, pret0 }
export function financement(p, prix, travaux = 0, aides = {}) {
  const notaire = fraisNotaire(prix);
  const apport = n(p.apport) + n(aides.apport);
  const pretTravaux = Math.min(n(aides.pretTravaux), travaux);
  const aide = pretTravaux + n(aides.pret0);
  const brut = Math.max(0, prix + notaire + DOSSIER + travaux - apport - aide);
  const pret = brut / (1 - GARANTIE);
  const garantie = pret - brut;
  const coef = coefMensuel(p.tauxEffectif, n(p.duree) || 25, n(p.assurance));
  const mensualite = pret * coef + aide / DUREE_AIDE;
  return { prix, travaux, notaire, garantie, dossier: DOSSIER, frais: notaire + garantie + DOSSIER, apport, aide, pret, mensualite,
    total: prix + travaux + notaire + garantie + DOSSIER,
    interets: pret * coef * (n(p.duree) || 25) * 12 - pret,
    endettement: revenus(p) ? (mensualite + n(p.credits)) / revenus(p) : 1 };
}
export const mensualiteBanque = p => Math.max(0, revenus(p) * .35 - n(p.credits));

// Prix d'achat le plus haut finançable pour une mensualité donnée.
export function prixMax(p, mensualite, travaux = 0, aides = {}) {
  let a = 0, b = 2e6;
  if (financement(p, 1, travaux, aides).mensualite > mensualite) return 0;
  for (let i = 0; i < 50; i++) { const m = (a + b) / 2; financement(p, m, travaux, aides).mensualite <= mensualite ? a = m : b = m; }
  return a;
}

export function scoreProfil(p, aides = {}) {
  const rev = revenus(p), mens = Math.min(n(p.mensualiteMax), mensualiteBanque(p) || n(p.mensualiteMax));
  const budget = prixMax(p, mens, 0, aides), f = financement(p, budget, 0, aides);
  const taux = rev ? (n(p.mensualiteMax) + n(p.credits)) / rev : 1;
  const tetes = (n(p.salaire2) > 0 ? 2 : 1) + n(p.enfants);
  const reste = rev - n(p.mensualiteMax) - n(p.credits);
  const stab = (c, a) => c === 'cdi' || c === 'fonctionnaire' ? (n(a) >= 1 ? 1 : .6) : c === 'independant' ? (n(a) >= 3 ? .9 : .3) : c === 'cdd' ? .25 : 0;
  const parts = n(p.salaire2) > 0 ? (stab(p.contrat1, p.anciennete1) + stab(p.contrat2, p.anciennete2)) / 2 : stab(p.contrat1, p.anciennete1);
  const matelas = n(p.mensualiteMax) ? (n(p.epargne) - n(p.apport)) / n(p.mensualiteMax) : 0;
  const saut = n(p.mensualiteMax) - n(p.loyer);
  const pc = x => (x * 100).toFixed(1).replace('.', ',') + ' %', eu = x => Math.round(x).toLocaleString('fr-FR') + ' €';
  const lignes = [
    ['Taux d’endettement', 25, lin(taux, .40, .30), `${pc(taux)} avec la mensualité maximum, pour une limite de 35 %`],
    ['Apport', 25, budget ? lin(f.apport / budget, 0, .10) : 0, `${eu(f.apport)}, soit ${budget ? pc(f.apport / budget) : '0 %'} du prix ; repère habituel : 10 %`],
    ['Stabilité des emplois', 15, parts, 'CDI et ancienneté des deux emprunteurs'],
    ['Reste à vivre', 10, lin(reste / tetes, 500, 1000), `${eu(reste)} par mois pour ${tetes} personne${tetes > 1 ? 's' : ''}`],
    ['Saut de charge', 10, lin(saut, 500, 0), saut <= 0 ? 'Mensualité au plus égale au loyer actuel' : `${eu(saut)} de plus que le loyer`],
    ['Épargne restante', 10, lin(matelas, 0, 6), `${matelas.toFixed(1).replace('.', ',')} mensualités d’avance après l’apport`],
    ['Tenue des comptes', 5, p.incidents ? 0 : 1, p.incidents ? 'Incidents bancaires récents' : 'Aucun incident récent'],
  ].map(([nom, max, r, detail]) => ({ nom, max, points: r * max, detail }));
  let score = lignes.reduce((s, l) => s + l.points, 0), limite = null;
  const plafonner = (max, texte) => { if (score > max) { score = max; limite = texte; } };
  if (f.apport < f.frais) { const max = Math.round(60 + 25 * f.apport / f.frais); plafonner(max, `Score limité à ${max} : l’apport (${eu(f.apport)}) ne couvre pas les frais d’achat (environ ${eu(f.frais)}). Beaucoup de banques le demandent.`); }
  if (taux > .35) plafonner(40, 'Score plafonné à 40 : l’endettement dépasse 35 %.');
  if (p.incidents) plafonner(40, 'Score plafonné à 40 : des incidents récents bloquent souvent un dossier.');
  return { score: Math.round(score), lignes, limite, budget, f, taux, reste, mens };
}

// Seule l'épargne mensuelle réservée à la maison augmente l'apport.
export const epargneMaison = p => n(p.epargneMaison1) + n(p.epargneMaison2);
const plusTard = (p, mois) => ({ ...p, apport: n(p.apport) + epargneMaison(p) * mois, epargne: n(p.epargne) + epargneMaison(p) * mois });

// Nombre de mois avant que l'apport couvre les frais (null au-delà de 15 ans ou sans épargne).
export function moisAvantFrais(p, aides) {
  if (!epargneMaison(p)) return null;
  for (let m = 0; m <= 180; m++) { const f = scoreProfil(plusTard(p, m), aides).f; if (f.apport >= f.frais) return m; }
  return null;
}

// Le premier levier est la priorité affichée.
export function leviers(p, aides) {
  const base = scoreProfil(p, aides), essais = [], eu = x => Math.round(x).toLocaleString('fr-FR');
  const manque = base.f.frais - base.f.apport, dispo = Math.floor((n(p.epargne) - n(p.apport) - 3 * n(p.mensualiteMax)) / 100) * 100, mois = epargneMaison(p);
  if (mois) essais.push([`Continuer à épargner ${eu(mois)} € par mois pour la maison pendant un an (${eu(mois * 12)} €)`, plusTard(p, 12)]);
  if (dispo > 0) essais.push([`Prendre ${eu(manque > 0 ? Math.min(dispo, Math.ceil(manque / 500 + 1) * 500) : dispo)} € dans votre autre épargne, en gardant 3 mensualités d’avance`, { apport: n(p.apport) + (manque > 0 ? Math.min(dispo, Math.ceil(manque / 500 + 1) * 500) : dispo) }]);
  if (n(p.credits)) essais.push(['Ne plus avoir de crédit ni de LOA en cours', { credits: 0 }]);
  essais.push(['Obtenir un taux inférieur de 0,30 point', { tauxEffectif: p.tauxEffectif - .3 }]);
  return essais.map(([texte, x]) => { const s = scoreProfil({ ...p, ...x }, aides); return { texte, score: s.score - base.score, budget: s.budget - base.budget }; });
}

export function km(a, b) {
  const r = Math.PI / 180, h = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export function mediane(t) { if (!t.length) return null; const s = [...t].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

// Ventes comparables : [date, codeCommune, prix, surface, terrain, pieces, lat, lon]
export function comparables(m, commune, ventes) {
  if (!commune || !m.surface) return null;
  const proches = ventes.filter(v => Math.abs(v[3] / m.surface - 1) <= .3).map(v => ({ v, d: v[1] === commune.code ? 0 : km([commune.lat, commune.lon], [v[6], v[7]]) }));
  for (const rayon of [0, 5, 10, 15]) {
    const lot = proches.filter(x => x.d <= rayon);
    if (lot.length >= 8 || (rayon === 15 && lot.length >= 5)) return { n: lot.length, rayon, prixM2: mediane(lot.map(x => x.v[2] / x.v[3])) };
  }
  return null;
}

export function scoreMaison(m, p, aides, commune, ventes) {
  const prix = n(m.prix), travaux = n(m.travaux), f = financement(p, prix, travaux, aides), lignes = [], alertes = [];
  const eu = x => Math.round(x).toLocaleString('fr-FR') + ' €';
  const ajoute = (nom, max, r, detail) => lignes.push({ nom, max, r, detail });
  const comp = comparables(m, commune, ventes), estime = comp ? comp.prixM2 * m.surface : null;
  if (prix && estime) { const e = prix / estime; ajoute('Prix face au marché', 30, e <= 1 ? .75 + .25 * lin(e, 1, .9) : .75 * lin(e, 1.25, 1), `${eu(prix / m.surface)}/m² demandés, ${eu(comp.prixM2)}/m² sur ${comp.n} ventes ${comp.rayon ? `à moins de ${comp.rayon} km` : 'dans la commune'}`); }
  else ajoute('Prix face au marché', 30, null, 'Pas assez de ventes comparables ou d’informations');
  const cible = n(p.mensualiteCible), max = n(p.mensualiteMax);
  if (prix) ajoute('Budget', 30, f.mensualite <= cible ? 1 : f.mensualite <= max ? .6 + .4 * lin(f.mensualite, max, cible) : .6 * lin(f.mensualite, max * 1.15, max), `${eu(f.mensualite)} par mois, assurance comprise`);
  else ajoute('Budget', 30, null, 'Prix à renseigner');
  const crit = [];
  if (n(m.surface) && n(p.surfaceMin)) crit.push([borne(m.surface / p.surfaceMin), 'surface', 3]);
  if (n(m.chambres) && n(p.chambresMin)) crit.push([borne(m.chambres / p.chambresMin), 'chambres', 3]);
  if (n(m.terrain) && n(p.terrainMin)) crit.push([borne(m.terrain / p.terrainMin), 'terrain', 3]);
  const plus = ['jardin', 'cave', 'cellier', 'buanderie'].filter(x => m[x]);
  if (crit.length) { crit.push([plus.length / 4, 'annexes', 1]); const po = crit.reduce((s, c) => s + c[2], 0);
    const manque = crit.filter(c => c[0] < 1 && c[1] !== 'annexes').map(c => c[1]);
    ajoute('Vos critères', 20, crit.reduce((s, c) => s + c[0] * c[2], 0) / po, manque.length ? `Sous votre minimum : ${manque.join(', ')}` : 'Minimums connus respectés' + (plus.length ? `, avec ${plus.join(', ')}` : '')); }
  else ajoute('Vos critères', 20, null, 'Surface, chambres et terrain à renseigner');
  const e = { A: 1, B: 1, C: .9, D: .7, E: .45, F: .2, G: 0 }[m.dpe];
  ajoute('Énergie', 12, e == null ? null : Math.max(0, e - (m.chauffage === 'fioul' ? .15 : 0)), e == null ? 'DPE à renseigner' : `DPE ${m.dpe}${m.chauffage ? `, chauffage ${m.chauffage}` : ''}`);
  const rq = commune?.risques;
  ajoute('Risques de la commune', 8, rq ? borne(1 - rq.length * .12) : null, rq ? (rq.length ? rq.join(', ') : 'Aucun risque recensé') : 'Données de risques absentes');
  const connus = lignes.filter(l => l.r != null), poids = connus.reduce((s, l) => s + l.max, 0);
  let score = poids ? connus.reduce((s, l) => s + l.r * l.max, 0) / poids * 100 : 0;
  if (prix && f.endettement > .35) { score = Math.min(score, 45); alertes.push('Endettement au-dessus de 35 % : la banque refusera probablement.'); }
  if (prix && f.mensualite > max) alertes.push(`Mensualité supérieure de ${eu(f.mensualite - max)} à votre maximum.`);
  if (['E', 'F', 'G'].includes(m.dpe) && !travaux) alertes.push(`DPE ${m.dpe} sans budget travaux : renseignez une estimation pour un score réaliste.`);
  if (m.assainissement === 'individuel') alertes.push('Assainissement individuel : demandez le rapport de contrôle du SPANC.');
  if (m.chauffage === 'fioul') alertes.push('Chauffage au fioul : prévoyez son remplacement.');
  if (rq?.some(x => /feu/i.test(x))) alertes.push('Commune exposée aux feux de forêt : vérifiez l’obligation de débroussaillement.');
  const prixBudget = prixMax(p, Math.min(max, mensualiteBanque(p)), travaux, aides);
  const viser = prix ? Math.min(prix, prixBudget, estime ?? Infinity) : null;
  score = Math.round(score);
  return { score, fiabilite: poids, lignes: lignes.map(l => ({ ...l, points: l.r == null ? null : l.r * l.max })), alertes, f, estime, comp, viser, prixBudget,
    verdict: poids < 50 ? 'À compléter' : score >= 75 ? 'À visiter' : score >= 60 ? 'À négocier' : score >= 45 ? 'Fragile' : 'À écarter' };
}

// Plafonds vérifiés en décembre 2026 (service-public.gouv.fr, anil.org).
const PTZ = { B2: [31500, 47250, 56700, 66150, 75600], C: [28500, 42750, 51300, 59850, 68400] };
export const plafondPTZ = (zone, pers) => PTZ[zone][borne(pers, 1, 5) - 1];
export const plafondTravauxAL = pers => [32530, 43439, 52239, 63066, 74189][borne(pers, 1, 5) - 1];
export const personnes = p => (n(p.salaire2) > 0 || p.prenom2 ? 2 : 1) + n(p.enfants);
