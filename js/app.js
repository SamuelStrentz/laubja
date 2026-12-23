import * as C from './calc.js';
import { simple, texteDeHtml, lireAnnonce, nbTrouves } from './analyse.js';
import { etat, charger, garder, importer, exporter, PROFIL_VIDE } from './store.js';
import { tracer, moisLisible } from './graphe.js';

const VERSION = '0.1.0';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const vue = $('#vue');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const eu = x => x == null || !isFinite(x) ? '–' : Math.round(x).toLocaleString('fr-FR') + ' €';
const dec = (x, d = 1) => x.toFixed(d).replace('.', ',');
const jour = d => d ? d.split('-').reverse().join('/') : '';
const D = { taux: null, communes: [], ventes: null, etat: {} };
let filtre = { zone: 'tout', tri: 'nom', sens: 1, q: '' }, periode = 0, minuteur;

const dire = t => { const m = $('#message'); m.textContent = t; m.classList.add('vu'); clearTimeout(minuteur); minuteur = setTimeout(() => m.classList.remove('vu'), 3500); };
const sauver = () => { if (!garder()) dire('Enregistrement impossible sur cet appareil'); };
const json = f => fetch(`data/${f}.json`).then(r => { if (!r.ok) throw new Error(f); return r.json(); });

/* ---------- Taux et profil ---------- */
// Repère de marché sur 25 ans, corrigé de l'évolution du taux moyen depuis ce repère.
function tauxMarche() {
  const ref = D.taux.reference25, pts = D.taux.credit.points, base = pts.find(p => p[0] === ref.mois), der = pts.at(-1);
  return +(ref.valeur + (base && der[0] > ref.mois ? der[1] - base[1] : 0)).toFixed(2);
}
const P = () => { const p = etat.profil || PROFIL_VIDE; return { ...p, tauxEffectif: +p.taux > 0 ? +p.taux : tauxMarche() }; };
const usure = () => D.taux.usure.points.at(-1)[1];
const mentionProfil = s => s >= 80 ? 'Très favorable' : s >= 65 ? 'Favorable' : s >= 50 ? 'À consolider' : 'Fragile';
const commune = code => D.communes.find(c => c.code === code);

/* ---------- Aides ---------- */
const AIDES = [
  { id: 'epargneSalariale', nom: 'Déblocage de l’épargne salariale', type: 'apport', montant: 'Montant à débloquer', lien: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2142',
    f: () => ['oui', 'L’achat de la résidence principale permet de sortir l’argent d’un PEE avant 5 ans, y compris la participation et l’intéressement placés. La demande se fait dans les 6 mois après l’achat. Demandez vos soldes à vos deux employeurs.'] },
  { id: 'don', nom: 'Don familial', type: 'apport', montant: 'Montant reçu', lien: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F10203',
    f: () => ['verif', 'Chaque parent de moins de 80 ans peut donner 31 865 € d’argent sans droits à payer, tous les 15 ans. Le don se déclare dans le mois.'] },
  { id: 'ecoptz', nom: 'Éco-prêt à taux zéro', type: 'pretTravaux', montant: 'Montant emprunté à 0 %', max: 50000, lien: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F19905',
    f: () => ['oui', 'Prêt sans intérêts pour des travaux d’énergie, sans plafond de revenus : 30 000 € et 15 ans pour des travaux ponctuels, 50 000 € et 20 ans pour une rénovation globale. Compté seulement si la maison a un budget travaux.'] },
  { id: 'ptz', nom: 'Prêt à taux zéro (PTZ), ancien avec travaux', type: 'pret0', montant: 'Montant estimé par la banque', max: 132000, lien: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F34966',
    f: p => { const n = C.personnes(p), rfr = +p.rfr1 + +p.rfr2, pl = C.plafondPTZ(p.zone, n), avec = C.plafondPTZ(p.zone, n + 1);
      if (!p.primo) return ['non', 'Réservé aux personnes qui n’ont pas été propriétaires de leur résidence principale depuis 2 ans.'];
      if (!rfr) return ['verif', 'Renseignez vos revenus fiscaux dans le profil.'];
      const suite = ' Il faut aussi 25 % de travaux dans le coût total. Dispositif prévu jusqu’au 31 décembre 2027.';
      return rfr <= pl ? ['oui', `Revenu fiscal total de ${eu(rfr)}, sous le plafond de ${eu(pl)} pour ${n} personnes en zone ${p.zone}.${suite}`]
        : ['non', `Revenu fiscal total de ${eu(rfr)}, au-dessus du plafond de ${eu(pl)} pour ${n} personnes en zone ${p.zone}. Avec un enfant, le plafond passerait à ${eu(avec)}${rfr <= avec ? ' et vous passeriez dessous' : ', toujours insuffisant'}.${suite}`]; } },
  { id: 'accession', nom: 'Prêt accession Action Logement (1 %)', lien: 'https://www.anil.org/votre-besoin/acheter/financement/prets-reglementes/pret-accession-action-logement/',
    f: () => ['non', 'Dans l’ancien, il est limité aux ventes HLM et au bail réel solidaire. Une maison ancienne classique n’y donne pas droit. À revoir si vous faites construire.'] },
  { id: 'travauxAL', nom: 'Prêt travaux Action Logement', lien: 'https://www.anil.org/documentation-experte/analyses-juridiques-jurisprudence/analyses-juridiques/analyses-juridiques-2014/action-logement/pret-travaux',
    f: p => { const n = C.personnes(p), pl = C.plafondTravauxAL(n), rfr = +p.rfr1 + +p.rfr2; return !rfr ? ['verif', 'Renseignez vos revenus fiscaux dans le profil.'] : rfr <= pl ? ['oui', `Revenus sous le plafond 2026 de ${eu(pl)} en zones B2 et C. À demander avec l’accord de l’employeur.`] : ['non', `Plafond 2026 de ${eu(pl)} pour ${n} personnes en zones B2 et C, contre ${eu(rfr)} de revenu fiscal.`]; } },
  { id: 'pas', nom: 'Prêt d’accession sociale (PAS)', lien: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F22158', f: () => ['verif', 'Prêt encadré avec frais réduits, sous plafond de revenus. Les plafonds sont à vérifier avec la banque.'] },
  { id: 'mpr', nom: 'MaPrimeRénov’ et primes énergie', lien: 'https://france-renov.gouv.fr', f: () => ['verif', 'Les règles ont changé plusieurs fois en 2026. Faites confirmer le montant par France Rénov’ avant de signer un devis.'] },
  { id: 'local', nom: 'Aides locales en Ardèche', lien: 'https://www.anil.org/aides-locales-travaux/', f: () => ['verif', 'Certaines intercommunalités aident les travaux, souvent sous plafond de revenus. L’ADIL donne un avis gratuit, commune par commune.'] },
  { id: 'dmto', nom: 'Frais de notaire réduits', lien: 'https://www.impots.gouv.fr', f: () => ['non', 'L’exonération des primo-accédants porte sur la hausse à 5 %. L’Ardèche est restée à 4,5 % : tout le monde y paie déjà le taux normal.'] },
];
function aidesActives() {
  const r = { apport: 0, pretTravaux: 0, pret0: 0 }, p = P();
  for (const a of AIDES) { const x = etat.aides[a.id]; if (a.type && x?.actif && a.f(p)[0] !== 'non') r[a.type] += Math.min(+x.montant || 0, a.max || Infinity); }
  return r;
}

/* ---------- Écrans ---------- */
const jauge = r => `<div class="jauge" aria-hidden="true"><i style="width:${Math.round(C.borne(r) * 100)}%"></i></div>`;
const critere = l => `<div class="crit"><div class="rang entre"><h3>${h(l.nom)}</h3><span class="num doux">${l.points == null ? 'inconnu' : `${Math.round(l.points)}/${l.max}`}</span></div>${l.points == null ? '' : jauge(l.points / l.max)}<p class="petit doux">${h(l.detail)}</p></div>`;
const LOGO = '<div class="marque"><img src="icons/icone.svg" alt="">Laubja</div>';

function accueil() {
  const p = P(), s = etat.profil ? C.scoreProfil(p, aidesActives()) : null, avec = D.communes.filter(c => c.prixM2);
  const actives = Object.values(aidesActives()).reduce((a, b) => a + b, 0);
  vue.innerHTML = `${LOGO}<h1>Je veux consulter</h1>
  <div class="portes">
    <a class="porte grande" href="#profil"><strong>Mon profil emprunteur</strong><span class="bas">${s ? `<span><span class="gros num">${s.score}</span>/100<br>${mentionProfil(s.score)}</span><span style="text-align:right"><span class="petit">Prix d’achat maximum</span><br><span class="val num">${eu(s.budget)}</span></span>` : '<span class="val">À créer ou à importer</span>'}</span></a>
    <a class="porte grande jaune" href="#marche"><strong>L’état du marché actuel</strong><span class="bas"><span><span class="gros num">${dec(tauxMarche(), 2)}</span> %<br>repère sur 25 ans</span><span style="text-align:right"><span class="petit">Maison en Ardèche</span><br><span class="val num">${avec.length ? eu(prixDepartement()) + '/m²' : 'à venir'}</span></span></span></a>
    <a class="porte" href="#aides"><strong>Les aides pour financer</strong><span class="petit">${actives ? `${eu(actives)} pris en compte` : `${AIDES.filter(a => a.f(p)[0] === 'oui').length} accessibles`}</span></a>
    <a class="porte" href="#maisons"><strong>Vérifier une maison</strong><span class="petit">${etat.maisons.length ? `${etat.maisons.length} enregistrée${etat.maisons.length > 1 ? 's' : ''}` : 'Depuis une annonce'}</span></a>
  </div>
  <div class="pied petit doux"><p>${D.etat.majLe ? `Données du ${jour(D.etat.majLe)}.` : 'Première mise à jour des données en attente.'} Estimations personnelles, sans valeur d’accord bancaire.</p><p>Laubja ${VERSION}, par Isara. Tous droits réservés à Samuel Strentz et Noémie Hudry.</p></div>`;
}
// Médiane départementale pondérée par le nombre de ventes de chaque commune.
const prixDepartement = () => C.mediane(D.communes.filter(c => c.prixM2).flatMap(c => Array(c.ventes).fill(c.prixM2)));

const num = (k, l, o = {}) => `<label class="c ${o.large ? 'large' : ''}">${l}<input type="number" inputmode="decimal" min="0" step="any" data-k="${k}" value="${h(o.v)}" placeholder="${h(o.ph || '')}"></label>`;
const txt = (k, l, o = {}) => `<label class="c ${o.large ? 'large' : ''}">${l}<input data-k="${k}" value="${h(o.v)}" ${o.liste ? `list="${o.liste}"` : ''}></label>`;
const sel = (k, l, v, opts) => `<label class="c">${l}<select data-k="${k}">${opts.map(([a, b]) => `<option value="${a}" ${String(a) === String(v ?? '') ? 'selected' : ''}>${b}</option>`).join('')}</select></label>`;
const coche = (k, l, v) => `<label class="coche large"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}>${l}</label>`;
const lireChamp = e => e.type === 'checkbox' ? e.checked : e.type === 'number' ? (e.value === '' ? '' : Math.max(0, +e.value)) : e.value;

function profil() {
  if (!etat.profil) {
    vue.innerHTML = `<h1>Mon profil emprunteur</h1><p>Vos données restent sur ce téléphone. Elles ne sont jamais envoyées sur GitHub.</p><div class="carte rang"><label class="btn fort" style="display:inline-flex;align-items:center">Importer mon profil<input type="file" accept=".json,application/json" id="fichier" hidden></label><button class="btn" id="vide">Partir d’un profil vide</button></div>`;
    $('#vide').onclick = () => { etat.profil = { ...PROFIL_VIDE }; sauver(); profil(); }; brancherImport(); return;
  }
  const p = etat.profil, n = (k, l, o) => num(k, l, { v: p[k], ...o }), un = p.prenom1 || 'Emprunteur 1', deux = p.prenom2 || 'Emprunteur 2';
  const contrats = [['cdi', 'CDI'], ['fonctionnaire', 'Fonctionnaire'], ['independant', 'Indépendant'], ['cdd', 'CDD ou intérim'], ['aucun', 'Sans emploi']];
  vue.innerHTML = `<h1>Mon profil emprunteur</h1><div id="resultat"></div><h2>Mes données</h2><p class="petit doux">Chaque modification recalcule le score.</p><div id="formulaire">
  <details open><summary>Le projet</summary><div class="champs">${n('mensualiteCible', 'Mensualité souhaitée (€)')}${n('mensualiteMax', 'Mensualité maximum (€)')}${n('apport', 'Apport (€)')}${n('duree', 'Durée (années)')}${n('taux', 'Taux (%)', { ph: `Marché : ${dec(tauxMarche(), 2)}` })}${n('assurance', 'Assurance (% par an)')}${n('surfaceMin', 'Surface minimum (m²)')}${n('chambresMin', 'Chambres minimum')}${n('terrainMin', 'Terrain minimum (m²)')}${sel('zone', 'Zone de la commune', p.zone, [['C', 'Zone C'], ['B2', 'Zone B2']])}</div></details>
  <details><summary>Revenus et emplois</summary><div class="champs">${n('salaire1', `Salaire net, ${h(un)} (€)`)}${n('salaire2', `Salaire net, ${h(deux)} (€)`)}${sel('contrat1', `Contrat, ${h(un)}`, p.contrat1, contrats)}${sel('contrat2', `Contrat, ${h(deux)}`, p.contrat2, contrats)}${n('anciennete1', `Ancienneté, ${h(un)} (années)`)}${n('anciennete2', `Ancienneté, ${h(deux)} (années)`)}${n('primes1', `Primes, ${h(un)} (mois de salaire)`)}${n('primes2', `Primes, ${h(deux)} (mois de salaire)`)}${coche('compterPrimes', 'Compter les primes dans les revenus', p.compterPrimes)}${n('rfr1', `Revenu fiscal, ${h(un)} (€)`)}${n('rfr2', `Revenu fiscal, ${h(deux)} (€)`)}${n('locatifs', 'Revenus locatifs (€/mois)')}</div></details>
  <details><summary>Épargne et charges</summary><div class="champs">${n('epargne', 'Épargne totale (€)')}${n('loyer', 'Loyer actuel (€)')}${n('epargneMois1', `Épargne mensuelle, ${h(un)} (€)`)}${n('epargneMois2', `Épargne mensuelle, ${h(deux)} (€)`)}${n('credits', 'Crédits et LOA (€/mois)')}${coche('incidents', 'Incidents bancaires ou découverts récents', p.incidents)}</div></details>
  <details><summary>Situation</summary><div class="champs">${txt('prenom1', 'Premier prénom', { v: p.prenom1 })}${txt('prenom2', 'Second prénom', { v: p.prenom2 })}${n('enfants', 'Enfants à charge')}${sel('situation', 'Situation', p.situation, [['concubinage', 'Concubinage'], ['pacs', 'PACS'], ['mariage', 'Mariage'], ['seul', 'Célibataire']])}${coche('primo', 'Jamais propriétaire, ou plus depuis 2 ans', p.primo)}</div></details></div>
  <h2>Sauvegarde</h2><p class="petit doux">Exportez ce fichier pour changer de téléphone ou partager le dossier à deux. Un import remplace les données présentes.</p><div class="rang"><button class="btn" id="export">Exporter</button><label class="btn" style="display:inline-flex;align-items:center">Importer<input type="file" accept=".json,application/json" id="fichier" hidden></label></div>`;
  $('#formulaire').addEventListener('input', e => { const k = e.target.dataset.k; if (!k) return; p[k] = lireChamp(e.target); sauver(); resultatProfil(); });
  $('#export').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([exporter()], { type: 'application/json' })); a.download = 'mon-dossier-laubja.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  brancherImport(); resultatProfil();
}
function brancherImport() { $('#fichier').onchange = async e => { const f = e.target.files[0]; if (!f) return; if (etat.profil && !confirm('Remplacer les données présentes par celles du fichier ?')) { e.target.value = ''; return; } try { importer(await f.text()); dire('Profil importé'); } catch { dire('Ce fichier n’est pas un dossier Laubja'); } profil(); }; }
function resultatProfil() {
  const p = P(), a = aidesActives(), s = C.scoreProfil(p, a), cible = C.prixMax(p, +p.mensualiteCible || 0, 0, a), lev = C.leviers(p, a), marge = usure() - (p.tauxEffectif + +p.assurance + .2);
  $('#resultat').innerHTML = `<div class="carte"><div class="score"><b class="num">${s.score}</b><span>/100</span><span class="verdict">${mentionProfil(s.score)}</span></div>${jauge(s.score / 100)}${s.limite ? `<div class="avis attention">${h(s.limite)}</div>` : ''}
  <div class="chiffres"><div><span>Prix maximum sans travaux</span><b>${eu(s.budget)}</b></div><div><span>Prix pour ${eu(+p.mensualiteCible)} par mois</span><b>${eu(cible)}</b></div><div><span>Frais d’achat estimés</span><b>${eu(s.f.frais)}</b></div><div><span>Coût des intérêts et de l’assurance</span><b>${eu(s.f.interets)}</b></div></div>
  <p class="petit doux" style="margin:.9rem 0 0">Calcul au taux de ${dec(p.tauxEffectif, 2)} % sur ${h(p.duree)} ans. ${marge < .3 ? `Attention, le taux global approche du taux d’usure (${dec(usure(), 2)} %).` : `Taux d’usure : ${dec(usure(), 2)} %.`}${+p.duree > 25 ? ' Au-delà de 25 ans, la banque demande un différé ou des travaux importants.' : ''}</p></div>
  <details><summary>Détail du score</summary><div>${s.lignes.map(critere).join('')}</div></details>
  <h2>Ce qui améliore le dossier</h2><div class="carte">${lev.map(l => `<div class="crit"><h3>${h(l.texte)}</h3><p class="petit doux">${l.score > 0 ? `+${l.score} point${l.score > 1 ? 's' : ''}` : l.score < 0 ? `${l.score} point${l.score < -1 ? 's' : ''}` : 'Score inchangé'}, ${l.budget >= 500 ? `+${eu(l.budget)} de budget` : 'budget inchangé'}</p></div>`).join('')}</div>`;
}

function marche() {
  const der = D.taux.credit.points.at(-1), perime = D.taux.usure.finValidite < new Date().toISOString().slice(0, 10), av = D.taux.credit.points.at(-13);
  vue.innerHTML = `<h1>L’état du marché</h1><h2>Les taux d’emprunt</h2><div class="carte"><div class="chiffres"><div><span>Repère sur 25 ans</span><b>${dec(tauxMarche(), 2)} %</b></div><div><span>Taux moyen, ${moisLisible(der[0])}</span><b>${dec(der[1], 2)} %</b></div><div><span>Taux d’usure, 20 ans et plus</span><b>${dec(usure(), 2)} %</b></div><div><span>Taux moyen sur un an</span><b>${av ? (der[1] >= av[1] ? '+' : '−') + dec(Math.abs(der[1] - av[1]), 2) + ' pt' : '–'}</b></div></div>
  ${perime ? `<div class="avis attention">Le taux d’usure affiché était valable jusqu’au ${jour(D.taux.usure.finValidite)}. Le nouveau est à mettre à jour dans data/taux.json.</div>` : ''}
  <div class="choix" role="group" aria-label="Période" style="margin-top:1.1rem">${[[0, 'Depuis 2020'], [12, '1 an'], [6, '6 mois']].map(([m, t]) => `<button data-m="${m}" aria-pressed="${m === periode}">${t}</button>`).join('')}</div><div class="graphe"></div><div class="legende"></div>
  <p class="petit doux" style="margin:.8rem 0 0">Taux hors assurance, sauf l’usure qui plafonne le coût global. ${h(D.taux.credit.source)}. Repère : ${h(D.taux.reference25.source)}.${D.taux.oat.points.length ? ' L’OAT 10 ans annonce souvent la direction des taux de crédit.' : ''}</p></div><details><summary>Voir les valeurs</summary><div id="valeurs"></div></details>
  <h2>Le prix des maisons en Ardèche</h2><div id="prix"></div><dialog></dialog>`;
  const dessiner = () => { const s = [{ ...D.taux.credit, couleur: 'var(--s1)' }, { ...D.taux.usure, couleur: 'var(--s2)', palier: true }, { ...D.taux.oat, couleur: 'var(--s3)' }].filter(x => x.points.length);
    const t = tracer($('.graphe'), s, periode); $('.legende').innerHTML = s.map(x => `<span><i class="cle" style="background:${x.couleur}"></i>${h(x.nom)}</span>`).join('');
    $('#valeurs').innerHTML = `<table class="tab simple"><thead><tr><th>Mois</th>${t.noms.map(x => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${t.mois.map(([m, ...v]) => `<tr><td>${moisLisible(m)}</td>${v.map(x => `<td>${x == null ? '–' : dec(x, 2)}</td>`).join('')}</tr>`).join('')}</tbody></table>`; };
  $('.choix').onclick = e => { const b = e.target.closest('button'); if (!b) return; periode = +b.dataset.m; $$('.choix button').forEach(x => x.setAttribute('aria-pressed', x === b)); dessiner(); };
  dessiner(); marche.redessiner = dessiner; tableauPrix();
}
function tableauPrix() {
  const z = $('#prix');
  if (!D.communes.length) { z.innerHTML = '<div class="carte"><p style="margin:0">Les prix arrivent avec la première mise à jour. Elle se lance toute seule au premier déploiement sur GitHub et prend quelques minutes.</p></div>'; return; }
  z.innerHTML = `<div class="carte"><div class="chiffres" style="margin-bottom:1rem"><div><span>Médiane en Ardèche</span><b>${eu(prixDepartement())}/m²</b></div><div><span>Ventes sur 3 ans</span><b>${D.communes.reduce((s, c) => s + c.ventes, 0).toLocaleString('fr-FR')}</b></div></div>
  <input type="search" placeholder="Chercher une commune" aria-label="Chercher une commune" value="${h(filtre.q)}"><div class="choix" role="group" aria-label="Secteur" style="margin:.7rem 0">${[['tout', 'Tout'], ['aubenas', 'Aubenas'], ['privas', 'Privas']].map(([k, t]) => `<button data-z="${k}" aria-pressed="${k === filtre.zone}">${t}</button>`).join('')}</div>
  <table class="tab"><thead><tr>${[['nom', 'Commune'], ['prixM2', '€/m²'], ['evolution', 'Sur 2 ans'], ['ventes', 'Ventes']].map(([k, t]) => `<th data-t="${k}"><button>${t}</button></th>`).join('')}</tr></thead><tbody></tbody></table>
  <p class="petit doux" style="margin:.8rem 0 0">Prix médian des maisons vendues sur 3 ans (DVF, ${h(D.etat.sources?.prix?.detail || '')}). Mise à jour officielle en avril et octobre. Tiret : moins de 3 ventes. Sous 10 ventes, le chiffre est fragile. Aubenas et Privas : 20 km à vol d’oiseau.</p></div>`;
  const remplir = () => { const q = simple(filtre.q), { tri, sens } = filtre;
    const l = D.communes.filter(c => (filtre.zone === 'tout' || c[filtre.zone] <= 20) && (!q || simple(c.nom).includes(q) || c.cp?.some(x => x.startsWith(q)))).sort((a, b) => tri === 'nom' ? sens * a.nom.localeCompare(b.nom, 'fr') : a[tri] == null ? (b[tri] == null ? 0 : 1) : b[tri] == null ? -1 : sens * (a[tri] - b[tri]));
    $('tbody', z).innerHTML = l.map(c => `<tr><td><button data-c="${c.code}">${h(c.nom)}</button></td><td>${c.prixM2 ? c.prixM2.toLocaleString('fr-FR') : '–'}</td><td>${c.evolution == null ? '–' : (c.evolution > 0 ? '+' : c.evolution < 0 ? '−' : '') + dec(Math.abs(c.evolution)) + ' %'}</td><td>${c.ventes}</td></tr>`).join('') || '<tr><td colspan="4">Aucune commune trouvée</td></tr>';
    $$('th', z).forEach(t => t.dataset.t === tri ? t.setAttribute('aria-sort', sens > 0 ? 'ascending' : 'descending') : t.removeAttribute('aria-sort')); };
  $('input', z).oninput = e => { filtre.q = e.target.value; remplir(); };
  $('.choix', z).onclick = e => { const b = e.target.closest('button'); if (!b) return; filtre.zone = b.dataset.z; $$('.choix button', z).forEach(x => x.setAttribute('aria-pressed', x === b)); remplir(); };
  $('thead', z).onclick = e => { const t = e.target.closest('th')?.dataset.t; if (!t) return; filtre.sens = filtre.tri === t ? -filtre.sens : 1; filtre.tri = t; remplir(); };
  $('tbody', z).onclick = e => { const b = e.target.closest('[data-c]'); if (b) ficheCommune(commune(b.dataset.c)); };
  remplir();
}
function ficheCommune(c) {
  const p = P(), d = $('dialog'), prix = c.prixM2 * (+p.surfaceMin || 100), f = c.prixM2 && etat.profil ? C.financement(p, prix, 0, aidesActives()) : null;
  d.innerHTML = `<h1 style="font-size:1.5rem">${h(c.nom)}</h1><p class="doux">${h(c.cp?.join(', '))}, ${(c.pop || 0).toLocaleString('fr-FR')} habitants. Aubenas à ${c.aubenas} km, Privas à ${c.privas} km à vol d’oiseau.</p>
  <div class="chiffres"><div><span>Prix médian au m²</span><b>${eu(c.prixM2)}</b></div><div><span>Prix médian d’une maison</span><b>${eu(c.prixMedian)}</b></div>${c.prixM2 ? `<div><span>Maison de ${h(p.surfaceMin || 100)} m²</span><b>${eu(prix)}</b></div>` : ''}${f ? `<div><span>Mensualité estimée</span><b>${eu(f.mensualite)}</b></div>` : ''}</div>
  <h2>Risques recensés</h2><p>${c.risques ? (c.risques.length ? h(c.risques.join(', ')) : 'Aucun') : 'Pas encore récupérés'}${c.radon ? `. Radon : niveau ${h(c.radon)} sur 3` : ''}.</p><p class="petit doux">Ces risques concernent la commune, pas une adresse précise. Pour une maison, consultez <a href="https://www.georisques.gouv.fr" target="_blank" rel="noopener">Géorisques</a>.</p><button class="btn">Fermer</button>`;
  $('button', d).onclick = () => d.close(); d.onclick = e => { if (e.target === d) d.close(); }; d.showModal();
}

function aides() {
  const p = P(), mots = { oui: '✓ Accessible', non: '✕ Non accessible', verif: '? À vérifier' };
  const ordre = { oui: 0, verif: 1, non: 2 }, l = AIDES.map(a => ({ a, r: a.f(p) })).sort((x, y) => ordre[x.r[0]] - ordre[y.r[0]]);
  vue.innerHTML = `<h1>Les aides pour financer</h1><p>Cochez une aide et indiquez un montant : il s’ajoute à l’apport ou réduit le prêt principal, partout dans l’appli.</p><div class="carte" id="effet"></div>${l.map(({ a, r }) => { const x = etat.aides[a.id] || {}; return `<article class="carte"><div class="rang entre" style="flex-wrap:nowrap;align-items:flex-start"><h3>${a.nom}</h3><span class="etat ${r[0]}">${mots[r[0]]}</span></div><p style="margin:.5rem 0">${h(r[1])}</p>${a.type && r[0] !== 'non' ? `<div class="champs" data-a="${a.id}"><label class="coche large"><input type="checkbox" ${x.actif ? 'checked' : ''}>Compter dans mon financement</label><label class="c large">${a.montant} (€)<input type="number" inputmode="decimal" min="0" ${a.max ? `max="${a.max}"` : ''} value="${h(x.montant)}"></label></div>` : ''}<p class="petit" style="margin:.7rem 0 0"><a href="${a.lien}" target="_blank" rel="noopener">Source officielle</a></p></article>`; }).join('')}<p class="petit doux">Règles relevées en décembre 2026. Les plafonds changent en début d’année. Le PTZ et l’éco-prêt sont comptés avec un remboursement sur 20 ans.</p>`;
  const effet = () => { const s0 = C.scoreProfil(p, {}), s = C.scoreProfil(p, aidesActives()), a = aidesActives(); $('#effet').innerHTML = etat.profil ? `<div class="chiffres"><div><span>Apport total</span><b>${eu((+p.apport || 0) + a.apport)}</b></div><div><span>Prêts aidés</span><b>${eu(a.pretTravaux + a.pret0)}</b></div><div><span>Prix maximum</span><b>${eu(s.budget)}</b></div><div><span>Score du profil</span><b>${s.score}/100${s.score !== s0.score ? ` (${s.score > s0.score ? '+' : '−'}${Math.abs(s.score - s0.score)})` : ''}</b></div></div>` : '<p style="margin:0">Créez d’abord votre <a href="#profil">profil emprunteur</a> pour voir vos droits.</p>'; };
  $$('[data-a]').forEach(b => b.addEventListener('input', () => { etat.aides[b.dataset.a] = { actif: $('[type=checkbox]', b).checked, montant: +$('[type=number]', b).value || 0 }; sauver(); effet(); })); effet();
}

/* ---------- Maisons ---------- */
async function chargerVentes() { if (!D.ventes) D.ventes = await json('ventes').catch(() => []); return D.ventes; }
const urlPropre = s => { const m = String(s || '').match(/https?:\/\/[^\s"<>]+/); try { return m ? new URL(m[0]).href : ''; } catch { return ''; } };
async function maisons(partage) {
  await chargerVentes();
  const l = etat.maisons.map(m => ({ m, s: C.scoreMaison(m, P(), aidesActives(), commune(m.commune), D.ventes) })).sort((a, b) => b.s.score - a.s.score), r = etat.reglages;
  vue.innerHTML = `<h1>Vérifier une maison</h1><div class="carte"><label class="c">Lien de l’annonce<input type="url" id="lien" placeholder="https://" value="${h(partage?.url)}"></label><label class="c" style="margin-top:.8rem">Texte de l’annonce<textarea id="texte" placeholder="Sur la page de l’annonce : tout sélectionner, copier, puis coller ici.">${h(partage?.texte)}</textarea></label><div class="rang" style="margin-top:.9rem"><button class="btn fort" id="analyser">Analyser</button><button class="btn" id="main">Saisir à la main</button></div><div id="retour"></div></div>
  ${l.length ? `<h2>Mes maisons</h2>${l.map(({ m, s }) => `<a class="carte maison" href="#maison/${m.id}"><span class="note num">${s.score}</span><div><h3>${h(m.titre || commune(m.commune)?.nom || 'Maison')}</h3><span class="petit doux">${s.verdict}, ${eu(+m.prix || null)}${m.surface ? `, ${h(m.surface)} m²` : ''}${m.prix ? `, ${eu(s.f.mensualite)}/mois` : ''}</span></div></a>`).join('')}` : ''}
  <details><summary>Lecture automatique des liens</summary><div><p class="petit">Un site web ne peut pas lire directement un autre site. Le petit relais fourni dans le dossier relais/ le permet pour les sites d’agences. Leboncoin, SeLoger et les grands portails bloquent cette lecture : pour eux, collez le texte.</p><div class="champs"><label class="c large">Adresse du relais<input type="url" data-r="relais" value="${h(r.relais)}" placeholder="https://"></label><label class="c large">Clé du relais<input type="password" autocomplete="off" data-r="cle" value="${h(r.cle)}"></label></div></div></details>`;
  $$('[data-r]').forEach(i => i.oninput = () => { r[i.dataset.r] = i.value.trim(); sauver(); });
  const avis = t => { $('#retour').innerHTML = `<div class="avis attention" style="margin-bottom:0">${h(t)}</div>`; };
  $('#main').onclick = () => ouvrirNouvelle({}, urlPropre($('#lien').value));
  $('#analyser').onclick = async e => {
    const url = urlPropre($('#lien').value); let t = $('#texte').value.trim();
    if (!t && !url) return avis('Ajoutez un lien ou le texte de l’annonce.');
    if (!t) {
      if (!r.relais) { avis('Ce lien ne peut pas être lu directement. Ouvrez l’annonce, copiez tout son texte et collez-le ici.'); return $('#texte').focus(); }
      e.target.disabled = true; e.target.textContent = 'Lecture…';
      try { const a = new URL(r.relais); a.searchParams.set('url', url); const x = await fetch(a, { headers: { 'x-cle': r.cle || '' } }), c = await x.text(); if (!x.ok) throw new Error(c.slice(0, 80)); t = texteDeHtml(c); }
      catch (err) { avis(`Lecture impossible (${err.message}). Collez le texte de l’annonce.`); }
      e.target.disabled = false; e.target.textContent = 'Analyser';
      if (!t) return;
    }
    const f = lireAnnonce(t, D.communes), nb = nbTrouves(f);
    if (!nb) return avis('Aucune information reconnue. Vérifiez le texte collé, ou saisissez la maison à la main.');
    ouvrirNouvelle(f, url); dire(`${nb} information${nb > 1 ? 's' : ''} sur 8 reconnue${nb > 1 ? 's' : ''}, à vérifier`);
  };
}
function ouvrirNouvelle(f, url) { const m = { id: Date.now().toString(36), titre: '', travaux: 0, notes: '', ...f, url, historique: f.prix ? [[new Date().toISOString().slice(0, 10), f.prix]] : [] }; etat.maisons.push(m); sauver(); location.hash = `maison/${m.id}`; }
async function maison(id) {
  await chargerVentes();
  const m = etat.maisons.find(x => x.id === id); if (!m) { location.hash = 'maisons'; return; }
  const n = (k, l, o) => num(k, l, { v: m[k], ...o }), ass = [['', 'Inconnu'], ['collectif', 'Tout-à-l’égout'], ['individuel', 'Individuel']];
  vue.innerHTML = `<p><a href="#maisons">Toutes les maisons</a></p><h1 id="titre"></h1><div id="note"></div><h2>La fiche</h2><p class="petit doux">Vérifiez ce qui a été lu et complétez le reste.</p><div class="carte champs" id="fiche">${txt('titre', 'Nom donné à la maison', { v: m.titre, large: 1 })}
  ${n('prix', 'Prix demandé (€)')}${n('travaux', 'Travaux estimés (€)')}<label class="c large">Commune<input id="commune" list="communes" value="${h(commune(m.commune)?.nom)}" placeholder="${D.communes.length ? 'Nom de la commune' : 'Liste en attente de mise à jour'}"></label><datalist id="communes">${D.communes.map(c => `<option>${h(c.nom)}</option>`).join('')}</datalist>
  ${n('surface', 'Surface habitable (m²)')}${n('terrain', 'Terrain (m²)')}${n('chambres', 'Chambres')}${sel('dpe', 'DPE', m.dpe, [['', 'Inconnu'], ...'ABCDEFG'.split('').map(x => [x, x])])}${sel('chauffage', 'Chauffage', m.chauffage, [['', 'Inconnu'], ...['bois', 'pompe à chaleur', 'gaz', 'fioul', 'électrique'].map(x => [x, x[0].toUpperCase() + x.slice(1)])])}${sel('assainissement', 'Assainissement', m.assainissement, ass)}
  <div class="large rang">${[['jardin', 'Jardin'], ['cave', 'Cave'], ['cellier', 'Cellier'], ['buanderie', 'Buanderie']].map(([k, t]) => coche(k, t, m[k])).join('')}</div><label class="c large">Notes de visite<textarea data-k="notes">${h(m.notes)}</textarea></label></div>
  <div class="rang">${m.url ? `<a class="btn" href="${h(m.url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Voir l’annonce</a>` : ''}<button class="btn danger" id="suppr">Supprimer</button></div>`;
  const note = () => {
    const s = C.scoreMaison(m, P(), aidesActives(), commune(m.commune), D.ventes), hi = m.historique || [];
    $('#titre').textContent = m.titre || commune(m.commune)?.nom || 'Nouvelle maison';
    $('#note').innerHTML = `<div class="carte"><div class="score"><b class="num">${s.score}</b><span>/100</span><span class="verdict">${s.verdict}</span></div>${jauge(s.score / 100)}<p class="petit doux">Score calculé sur ${s.fiabilite} % des critères.${etat.profil ? '' : ' <a href="#profil">Créez votre profil</a> pour un budget fiable.'}</p>${s.alertes.map(a => `<div class="avis attention">${h(a)}</div>`).join('')}
    ${m.prix ? `<div class="chiffres"><div><span>Coût total du projet</span><b>${eu(s.f.total)}</b></div><div><span>Mensualité</span><b>${eu(s.f.mensualite)}</b></div>${s.estime ? `<div><span>Valeur selon les ventes</span><b>${eu(s.estime)}</b></div>` : ''}${s.viser < +m.prix ? `<div><span>Prix à viser</span><b>${eu(s.viser)}</b></div>` : ''}</div>` : ''}${hi.length > 1 ? `<p class="petit doux" style="margin:.9rem 0 0">Prix suivis : ${hi.map(([d, x]) => `${eu(x)} le ${jour(d)}`).join(', ')}.</p>` : ''}</div><details open><summary>Détail du score</summary><div>${s.lignes.map(critere).join('')}</div></details>`;
  };
  $('#fiche').addEventListener('input', e => { const k = e.target.dataset.k; if (k) m[k] = lireChamp(e.target); else if (e.target.id === 'commune') m.commune = D.communes.find(c => simple(c.nom) === simple(e.target.value))?.code || ''; sauver(); note(); });
  $('[data-k=prix]').addEventListener('change', () => { if (!m.prix) return; const j = new Date().toISOString().slice(0, 10), hi = m.historique ||= [], d = hi.at(-1); if (d?.[0] === j) d[1] = m.prix; else if (d?.[1] !== m.prix) hi.push([j, m.prix]); sauver(); note(); });
  $('#suppr').onclick = () => { if (confirm('Supprimer cette maison et ses notes ?')) { etat.maisons = etat.maisons.filter(x => x !== m); sauver(); location.hash = 'maisons'; } };
  note();
}

/* ---------- Navigation ---------- */
const ic = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const BARRE = [['accueil', 'Accueil', '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>'], ['profil', 'Profil', '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>'], ['marche', 'Marché', '<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>'], ['aides', 'Aides', '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>'], ['maisons', 'Maisons', '<path d="M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6"/>']];
let dernier;
async function aller(partage) {
  const [r, id] = (location.hash.slice(1) || 'accueil').split('/'), ici = r === 'maison' ? 'maisons' : r;
  $('#barre').innerHTML = BARRE.map(([k, t, d]) => `<a href="#${k}" ${k === ici ? 'aria-current="page"' : ''}>${ic(d)}${t}</a>`).join('');
  marche.redessiner = null;
  await ({ accueil, profil, marche, aides, maisons: () => maisons(partage), maison: () => maison(id) }[r] || accueil)();
  if (dernier !== undefined && dernier !== location.hash) { scrollTo(0, 0); vue.focus({ preventScroll: true }); } dernier = location.hash;
}
let largeur = innerWidth;
addEventListener('resize', () => { if (innerWidth !== largeur) { largeur = innerWidth; marche.redessiner?.(); } });
addEventListener('hashchange', () => aller());

charger();
try {
  const [t, c, e] = await Promise.all([json('taux'), json('communes'), json('etat')]); D.taux = t; D.communes = c; D.etat = e;
  // Annonce reçue par le menu « Partager » du téléphone.
  const q = new URLSearchParams(location.search), recu = [q.get('titre'), q.get('texte'), q.get('url')].filter(Boolean).join('\n');
  if (recu) { const url = urlPropre(recu), texte = recu.replace(url, '').trim(); history.replaceState(null, '', location.pathname + '#maisons'); await aller({ url, texte: texte.length > 200 ? texte : '' }); }
  else await aller();
} catch (e) { console.error(e); vue.innerHTML = '<h1>Données introuvables</h1><p>Vérifiez la connexion puis rechargez la page.</p>'; }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
