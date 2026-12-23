import * as C from './calc.js';
import { simple, texteDeHtml, lireAnnonce, nbTrouves } from './analyse.js';
import { etat, charger, garder, importer, exporter, PROFIL_VIDE } from './store.js';
import { tracer, moisLisible } from './graphe.js';

const VERSION = '0.2.1';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const vue = $('#vue');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const eu = x => x == null || !isFinite(x) ? '–' : Math.round(x).toLocaleString('fr-FR') + ' €';
const dec = (x, d = 1) => x.toFixed(d).replace('.', ',');
const jour = d => d ? d.split('-').reverse().join('/') : '';
const D = { taux: null, communes: [], ventes: null, etat: {} };
let filtre = { zone: 'secteur', tri: 'nom', sens: 1, q: '', budget: false }, periode = 0, minuteur;
const courbes = { usure: false, oat: false };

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
  { id: 'mpr', court: 'Finance une partie des travaux', nom: 'MaPrimeRénov’ et primes énergie', lien: 'https://france-renov.gouv.fr', f: () => ['verif', 'Les règles ont changé plusieurs fois en 2026. Faites confirmer le montant par France Rénov’ avant de signer un devis.'] },
  { id: 'local', court: 'Finance une partie des travaux', nom: 'Aides locales en Ardèche', lien: 'https://www.anil.org/aides-locales-travaux/', f: () => ['verif', 'Certaines intercommunalités aident les travaux, souvent sous plafond de revenus. L’ADIL donne un avis gratuit, commune par commune.'] },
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
const rond = x => eu(Math.round(x / 500) * 500);
const surface = () => +P().surfaceMin || 100;

// Sources et méthode : jamais à l'écran, toujours à un appui.
const boutonInfo = k => `<button class="i" data-info="${k}" aria-label="Méthode et sources">i</button>`;
const INFOS = {
  profil: () => { const p = P(), s = C.scoreProfil(p, aidesActives()); return ['Comment c’est calculé', `<p>Taux de ${dec(p.tauxEffectif, 2)} % sur ${h(p.duree)} ans, assurance de ${dec(+p.assurance || 0, 2)} %, endettement limité à 35 %. Le prix maximum compte les frais et votre apport, sans travaux.</p><p>Intérêts et assurance sur toute la durée : ${eu(s.f.interets)}.</p><p>Le score est une estimation personnelle, pas un avis de banque.</p>`]; },
  taux: () => ['Méthode et sources', `<p><b>Taux à prévoir :</b> ${h(D.taux.reference25.source)}.</p><p><b>Taux moyen des crédits :</b> ${h(D.taux.credit.source)}. Il est plus bas, car il mélange toutes les durées et arrive avec deux mois de retard.</p><p><b>Taux d’usure :</b> maximum légal, assurance et frais compris (${h(D.taux.usure.source)}).</p><p><b>Tendance à venir :</b> taux auquel l’État emprunte sur 10 ans (OAT). Les crédits le suivent souvent avec quelques mois de décalage.</p>`],
  prix: () => ['Méthode et sources', `<p>Prix médian au m² des maisons vendues sur 3 ans, multiplié par ${h(surface())} m². Source : ventes officielles (DVF), ${h(D.etat.sources?.prix?.detail || '')}. Elles paraissent en avril et en octobre.</p><p>« Peu de ventes » : moins de 10 ventes, le prix est fragile. Les communes avec moins de 3 ventes n’ont pas de prix.</p><p>« Mon secteur » : 20 km à vol d’oiseau autour d’Aubenas ou de Privas.</p>`],
  aides: () => ['Méthode', '<p>Règles relevées en décembre 2026. Les plafonds changent souvent en début d’année.</p><p>Le PTZ et l’éco-prêt sont comptés avec un remboursement sur 20 ans.</p>'],
  maison: () => ['Comment c’est calculé', '<p><b>Prix :</b> comparé aux maisons de taille proche vendues autour depuis 3 ans.</p><p><b>Budget :</b> mensualité complète, avec frais, travaux et assurance.</p><p><b>État :</b> DPE, chauffage et assainissement.</p><p><b>Prix à viser :</b> le plus bas entre le prix demandé, la valeur selon les ventes et votre budget maximum.</p>'],
};
function fenetre(titre, corps) {
  const d = $('#fenetre'); d.innerHTML = `<h1>${titre}</h1>${corps}<button class="btn">Fermer</button>`;
  $('.btn', d).onclick = () => d.close(); d.onclick = e => { if (e.target === d) d.close(); }; d.showModal(); d.scrollTop = 0;
}
vue.addEventListener('click', e => { const b = e.target.closest('[data-info]'); if (b) { e.preventDefault(); fenetre(...INFOS[b.dataset.info]()); } });

function accueil() {
  const p = P(), a = aidesActives(), s = etat.profil ? C.scoreProfil(p, a) : null, manque = s ? s.f.frais - s.f.apport : 0;
  const actives = a.apport + a.pretTravaux + a.pret0, porte = (lien, classe, nom, val, detail) => `<a class="porte ${classe}" href="#${lien}"><strong>${nom}</strong><span><span class="gros num">${val}</span><br>${detail}</span></a>`;
  vue.innerHTML = `${LOGO}${s ? `<p class="reponse">Vous pouvez acheter jusqu’à <b class="num">${rond(s.budget)}</b></p><p class="doux">${manque > 250 ? `Il manque environ ${rond(manque)} d’apport pour couvrir les frais.` : 'Votre apport couvre les frais d’achat.'}</p>` : '<p class="reponse">Combien pouvez-vous acheter ?</p><p><a class="btn fort lien" href="#profil">Créer mon profil</a></p>'}
  <h2>Je veux consulter</h2><div class="portes">
    ${porte('profil', 'grande', 'Mon profil emprunteur', s ? s.score : '–', s ? mentionProfil(s.score) : 'À créer')}
    ${porte('marche', 'grande jaune', 'L’état du marché', dec(tauxMarche(), 2) + '&nbsp;%', 'Taux sur 25 ans')}
    ${porte('aides', '', 'Les aides', AIDES.filter(x => x.f(p)[0] === 'oui').length, actives ? `${eu(actives)} comptés` : 'accessibles')}
    ${porte('maisons', '', 'Vérifier une maison', etat.maisons.length || '+', etat.maisons.length ? `enregistrée${etat.maisons.length > 1 ? 's' : ''}` : 'Ajouter')}
  </div><p class="pied petit doux">${D.etat.majLe ? `Données du ${jour(D.etat.majLe)}. ` : ''}Laubja ${VERSION}, par Isara.<br>Tous droits réservés à Samuel Strentz et Noémie Hudry.</p>`;
}

const num = (k, l, o = {}) => `<label class="c ${o.large ? 'large' : ''}">${l}<input type="number" inputmode="decimal" min="0" step="any" data-k="${k}" value="${h(o.v)}" placeholder="${h(o.ph || '')}"></label>`;
const txt = (k, l, o = {}) => `<label class="c ${o.large ? 'large' : ''}">${l}<input data-k="${k}" value="${h(o.v)}"></label>`;
const sel = (k, l, v, opts) => `<label class="c">${l}<select data-k="${k}">${opts.map(([a, b]) => `<option value="${a}" ${String(a) === String(v ?? '') ? 'selected' : ''}>${b}</option>`).join('')}</select></label>`;
const coche = (k, l, v) => `<label class="coche large"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}>${l}</label>`;
const lireChamp = e => e.type === 'checkbox' ? e.checked : e.type === 'number' ? (e.value === '' ? '' : Math.max(0, +e.value)) : e.value;
const effetLevier = l => [l.score ? `${l.score > 0 ? '+' : '−'}${Math.abs(l.score)} point${Math.abs(l.score) > 1 ? 's' : ''}` : '', l.budget >= 500 ? `+${rond(l.budget)} de budget` : ''].filter(Boolean).join(', ') || 'Peu d’effet';

const dureeLisible = m => { const a = Math.floor(m / 12), r = m % 12; return [a ? `${a} an${a > 1 ? 's' : ''}` : '', r ? `${r} mois` : ''].filter(Boolean).join(' et '); };

function profil() {
  if (!etat.profil) {
    vue.innerHTML = '<h1>Mon profil emprunteur</h1><p>Vos données restent sur ce téléphone. Elles ne sont jamais envoyées sur GitHub.</p><div class="carte rang"><label class="btn fort lien">Importer mon profil<input type="file" accept=".json,application/json" id="fichier" hidden></label><button class="btn" id="vide">Partir d’un profil vide</button></div>';
    $('#vide').onclick = () => { etat.profil = { ...PROFIL_VIDE }; sauver(); location.hash = 'donnees'; }; brancherImport(); return;
  }
  const p = P(), a = aidesActives(), s = C.scoreProfil(p, a), l = C.leviers(p, a), epargne = C.epargneMaison(p), premier = epargne ? l[0] : null, autres = epargne ? l.slice(1) : l, attente = C.moisAvantFrais(p, a), marge = usure() - (p.tauxEffectif + +p.assurance + .2);
  vue.innerHTML = `<div class="titre"><h1>Mon profil emprunteur</h1>${boutonInfo('profil')}</div>
  <div class="carte"><div class="score"><b class="num">${s.score}</b><span>/100</span><span class="verdict">${mentionProfil(s.score)}</span></div>${jauge(s.score / 100)}
  <div class="chiffres trois"><div><span>Prix maximum</span><b>${rond(s.budget)}</b></div><div><span>Apport</span><b>${eu(s.f.apport)}</b></div><div><span>Frais à couvrir</span><b>${rond(s.f.frais)}</b></div></div></div>
  ${marge < .3 ? `<div class="avis attention">Votre taux global approche du maximum légal (${dec(usure(), 2)} %) : la banque pourrait refuser.</div>` : ''}
  <div class="carte priorite"><span class="petit">À faire en priorité</span>${premier ? `<h2>${h(premier.texte)}</h2><p>${effetLevier(premier)}</p>${attente ? `<p class="suite">À ce rythme, les frais sont couverts dans environ ${dureeLisible(attente)}.</p>` : ''}` : '<h2>Indiquez ce que vous épargnez chaque mois pour la maison</h2><p><a href="#donnees/epargne">Le renseigner maintenant</a></p>'}</div>
  <p><a class="btn fort lien plein" href="#donnees">Modifier mes données</a></p>
  <details><summary>Autres pistes</summary><div>${autres.map(l => `<div class="crit"><h3>${h(l.texte)}</h3><p class="petit doux">${effetLevier(l)}</p></div>`).join('')}</div></details>
  <details><summary>Pourquoi ce score</summary><div>${s.limite ? `<div class="avis attention">${h(s.limite)}</div>` : ''}${s.lignes.map(critere).join('')}</div></details>`;
}

function donnees(bloc) {
  if (!etat.profil) { location.hash = 'profil'; return; }
  const p = etat.profil, n = (k, l, o) => num(k, l, { v: p[k], ...o }), un = p.prenom1 || 'Emprunteur 1', deux = p.prenom2 || 'Emprunteur 2';
  const contrats = [['cdi', 'CDI'], ['fonctionnaire', 'Fonctionnaire'], ['independant', 'Indépendant'], ['cdd', 'CDD ou intérim'], ['aucun', 'Sans emploi']];
  vue.innerHTML = `<p><a href="#profil">Retour au profil</a></p><h1>Mes données</h1><div id="direct" role="status"></div><div id="formulaire">
  <details open><summary>Mon budget</summary><div class="champs">${n('mensualiteCible', 'Mensualité souhaitée (€)')}${n('mensualiteMax', 'Mensualité maximum (€)')}${n('apport', 'Apport pour la maison (€)')}${n('duree', 'Durée (années)')}${n('taux', 'Taux (%)', { ph: `Marché : ${dec(tauxMarche(), 2)}` })}${n('assurance', 'Assurance (% par an)')}</div></details>
  <details><summary>La maison recherchée</summary><div class="champs">${n('surfaceMin', 'Surface minimum (m²)')}${n('chambresMin', 'Chambres minimum')}${n('terrainMin', 'Terrain minimum (m²)')}${sel('zone', 'Zone de la commune', p.zone, [['C', 'Zone C'], ['B2', 'Zone B2']])}</div></details>
  <details><summary>Revenus et emplois</summary><div class="champs">${n('salaire1', `Salaire net, ${h(un)} (€)`)}${n('salaire2', `Salaire net, ${h(deux)} (€)`)}${sel('contrat1', `Contrat, ${h(un)}`, p.contrat1, contrats)}${sel('contrat2', `Contrat, ${h(deux)}`, p.contrat2, contrats)}${n('anciennete1', `Ancienneté, ${h(un)} (années)`)}${n('anciennete2', `Ancienneté, ${h(deux)} (années)`)}${n('primes1', `Primes, ${h(un)} (mois de salaire)`)}${n('primes2', `Primes, ${h(deux)} (mois de salaire)`)}${coche('compterPrimes', 'Compter les primes dans les revenus', p.compterPrimes)}${n('rfr1', `Revenu fiscal, ${h(un)} (€)`)}${n('rfr2', `Revenu fiscal, ${h(deux)} (€)`)}${n('locatifs', 'Revenus locatifs (€/mois)')}</div></details>
  <details id="epargne"><summary>Épargne et charges</summary><div class="champs">${n('epargne', 'Épargne totale, tous projets (€)')}${n('loyer', 'Loyer actuel (€)')}${n('epargneMaison1', `Épargne pour la maison, ${h(un)} (€/mois)`)}${n('epargneMaison2', `Épargne pour la maison, ${h(deux)} (€/mois)`)}${n('credits', 'Crédits et LOA (€/mois)')}${coche('incidents', 'Incidents bancaires ou découverts récents', p.incidents)}</div></details>
  <details><summary>Situation</summary><div class="champs">${txt('prenom1', 'Premier prénom', { v: p.prenom1 })}${txt('prenom2', 'Second prénom', { v: p.prenom2 })}${n('enfants', 'Enfants à charge')}${sel('situation', 'Situation', p.situation, [['concubinage', 'Concubinage'], ['pacs', 'PACS'], ['mariage', 'Mariage'], ['seul', 'Célibataire']])}${coche('primo', 'Jamais propriétaire, ou plus depuis 2 ans', p.primo)}</div></details></div>
  <details><summary>Sauvegarde et partage</summary><div><p class="petit doux">Le fichier exporté sert à changer de téléphone ou à partager le dossier à deux. Un import remplace les données présentes.</p><div class="rang"><button class="btn" id="export">Exporter</button><label class="btn lien">Importer<input type="file" accept=".json,application/json" id="fichier" hidden></label></div></div></details>`;
  const direct = () => { const s = C.scoreProfil(P(), aidesActives()); $('#direct').innerHTML = `<span><b class="num">${s.score}</b>/100</span><span>Jusqu’à <b class="num">${rond(s.budget)}</b></span>`; };
  $('#formulaire').addEventListener('input', e => { const k = e.target.dataset.k; if (!k) return; p[k] = lireChamp(e.target); sauver(); direct(); });
  $('#export').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([exporter()], { type: 'application/json' })); a.download = 'mon-dossier-laubja.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  brancherImport(); direct();
  if (bloc === 'epargne') { $('#epargne').open = true; setTimeout(() => $('#epargne').scrollIntoView({ block: 'center' })); }
}
function brancherImport() { $('#fichier').onchange = async e => { const f = e.target.files[0]; if (!f) return; if (etat.profil && !confirm('Remplacer les données présentes par celles du fichier ?')) { e.target.value = ''; return; } try { importer(await f.text()); dire('Profil importé'); } catch { dire('Ce fichier n’est pas un dossier Laubja'); return; } if (location.hash === '#profil') profil(); else location.hash = 'profil'; }; }

function marche(onglet) {
  const prix = onglet === 'prix';
  vue.innerHTML = `<div class="titre"><h1>L’état du marché</h1>${boutonInfo(prix ? 'prix' : 'taux')}</div><nav class="choix plein" aria-label="Partie du marché"><a href="#marche" ${prix ? '' : 'aria-current="page"'}>Taux</a><a href="#marche/prix" ${prix ? 'aria-current="page"' : ''}>Prix</a></nav><div id="partie"></div>`;
  prix ? partiePrix() : partieTaux();
}
function partieTaux() {
  const pts = D.taux.credit.points, der = pts.at(-1), an = `${+der[0].slice(0, 4) - 1}${der[0].slice(4)}`, av = pts.find(x => x[0] === an), ecart = av ? der[1] - av[1] : null;
  const o = D.taux.oat.points, pente = o.length > 3 ? o.at(-1)[1] - o.at(-4)[1] : 0;
  const constat = ecart == null ? '' : Math.abs(ecart) < .1 ? 'Les taux sont stables depuis un an.' : `Les taux ont ${ecart > 0 ? 'augmenté' : 'baissé'} de ${dec(Math.abs(ecart), 2)} point en un an.`;
  const suite = !o.length ? '' : pente > .2 ? 'La tendance reste à la hausse.' : pente < -.2 ? 'La tendance est à la baisse.' : 'Pas de grand mouvement en vue.';
  $('#partie').innerHTML = `<p class="reponse"><b class="num">${dec(tauxMarche(), 2)}&nbsp;%</b> à prévoir sur 25 ans</p><p class="doux">${constat} ${suite}</p>
  <div class="carte"><div class="choix" id="periode" role="group" aria-label="Période">${[[0, 'Depuis 2020'], [12, '1 an'], [6, '6 mois']].map(([m, t]) => `<button data-m="${m}" aria-pressed="${m === periode}">${t}</button>`).join('')}</div><div class="graphe"></div>
  <div class="puces" role="group" aria-label="Courbes affichées"><span><i class="cle" style="background:var(--s1)"></i>Taux moyen des crédits</span>${[['usure', 'Taux d’usure', 2], ['oat', 'Tendance à venir', 3]].filter(([k]) => D.taux[k].points.length).map(([k, t, c]) => `<button data-s="${k}" aria-pressed="${courbes[k]}"><i class="cle" style="background:var(--s${c})"></i>${t}</button>`).join('')}</div><div id="perime"></div></div>
  <details><summary>Voir les valeurs</summary><div id="valeurs"></div></details>`;
  const dessiner = () => {
    const s = [{ ...D.taux.credit, nom: 'Crédits', couleur: 'var(--s1)' }, courbes.usure && { ...D.taux.usure, nom: 'Usure', couleur: 'var(--s2)', palier: true }, courbes.oat && { ...D.taux.oat, nom: 'Tendance', couleur: 'var(--s3)' }].filter(x => x && x.points.length), t = tracer($('.graphe'), s, periode);
    $('#valeurs').innerHTML = `<table class="tab simple"><thead><tr><th>Mois</th>${t.noms.map(x => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${t.mois.map(([m, ...v]) => `<tr><td>${moisLisible(m)}</td>${v.map(x => `<td>${x == null ? '–' : dec(x, 2)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    $('#perime').innerHTML = courbes.usure && D.taux.usure.finValidite < new Date().toISOString().slice(0, 10) ? `<p class="petit doux">Taux d’usure valable jusqu’au ${jour(D.taux.usure.finValidite)}, à mettre à jour.</p>` : '';
  };
  $('#periode').onclick = e => { const b = e.target.closest('button'); if (!b) return; periode = +b.dataset.m; $$('#periode button').forEach(x => x.setAttribute('aria-pressed', x === b)); dessiner(); };
  $('.puces').onclick = e => { const b = e.target.closest('button'); if (!b) return; courbes[b.dataset.s] = !courbes[b.dataset.s]; b.setAttribute('aria-pressed', courbes[b.dataset.s]); dessiner(); };
  dessiner(); marche.redessiner = dessiner;
}
const NIVEAUX = { bon: ['✓', 'Dans le budget'], moyen: ['~', 'Un peu cher'], mauvais: ['✕', 'Trop cher'] };
function partiePrix() {
  const z = $('#partie');
  if (!D.communes.length) { z.innerHTML = '<div class="carte"><p style="margin:0">Les prix arrivent avec la première mise à jour des données.</p></div>'; return; }
  const m2 = surface(), budget = etat.profil ? C.scoreProfil(P(), aidesActives()).budget : null, prixDe = c => c.prixM2 ? c.prixM2 * m2 : null;
  const niveau = c => !budget || !c.prixM2 ? null : prixDe(c) <= budget ? 'bon' : prixDe(c) <= budget * 1.1 ? 'moyen' : 'mauvais';
  z.innerHTML = `<div id="constat"></div><div class="carte"><div class="choix plein" id="zone" role="group" aria-label="Secteur">${[['secteur', 'Mon secteur'], ['tout', 'Toute l’Ardèche']].map(([k, t]) => `<button data-z="${k}" aria-pressed="${k === filtre.zone}">${t}</button>`).join('')}</div>
  <input type="search" placeholder="Chercher une commune" aria-label="Chercher une commune" value="${h(filtre.q)}">${budget ? `<label class="coche"><input type="checkbox" id="budget" ${filtre.budget ? 'checked' : ''}>Seulement dans mon budget</label>` : ''}
  <table class="tab"><thead><tr><th data-t="nom"><button>Commune</button></th><th data-t="prixM2"><button>Maison de ${h(m2)} m²</button></th></tr></thead><tbody></tbody></table><button class="btn plein" id="plus"></button></div>`;
  let tous = false;
  const remplir = () => {
    const q = simple(filtre.q), { tri, sens } = filtre, zone = D.communes.filter(c => filtre.zone === 'tout' || Math.min(c.aubenas, c.privas) <= 20), chiffrees = zone.filter(c => c.prixM2), ok = chiffrees.filter(c => niveau(c) === 'bon').length;
    $('#constat').innerHTML = budget ? `<p class="reponse"><b class="num">${ok} communes sur ${chiffrees.length}</b> dans votre budget</p><p class="doux">Pour une maison de ${h(m2)} m², jusqu’à ${rond(budget)}.</p>` : `<p class="reponse"><b class="num">${eu(C.mediane(chiffrees.flatMap(c => Array(c.ventes).fill(c.prixM2))))}</b> le m² en général</p><p class="doux"><a href="#profil">Créez votre profil</a> pour voir ce qui rentre dans votre budget.</p>`;
    const l = zone.filter(c => (!q || simple(c.nom).includes(q) || c.cp?.some(x => x.startsWith(q))) && (!filtre.budget || !budget || niveau(c) === 'bon')).sort((a, b) => tri === 'nom' ? sens * a.nom.localeCompare(b.nom, 'fr') : a[tri] == null ? (b[tri] == null ? 0 : 1) : b[tri] == null ? -1 : sens * (a[tri] - b[tri]));
    $('tbody', z).innerHTML = (tous ? l : l.slice(0, 12)).map(c => { const v = niveau(c); return `<tr><td><button data-c="${c.code}">${h(c.nom)}</button>${c.prixM2 && c.ventes < 10 ? '<br><span class="petit doux">Peu de ventes</span>' : ''}</td><td><b>${prixDe(c) ? rond(prixDe(c)) : '–'}</b>${v ? `<br><span class="etat ${v}">${NIVEAUX[v].join(' ')}</span>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="2">Aucune commune trouvée</td></tr>';
    $('#plus').hidden = tous || l.length <= 12; $('#plus').textContent = `Afficher les ${l.length} communes`;
    $$('th', z).forEach(t => t.dataset.t === tri ? t.setAttribute('aria-sort', sens > 0 ? 'ascending' : 'descending') : t.removeAttribute('aria-sort'));
  };
  $('[type=search]', z).oninput = e => { filtre.q = e.target.value; remplir(); };
  if (budget) $('#budget').onchange = e => { filtre.budget = e.target.checked; remplir(); };
  $('#zone').onclick = e => { const b = e.target.closest('button'); if (!b) return; filtre.zone = b.dataset.z; $$('#zone button').forEach(x => x.setAttribute('aria-pressed', x === b)); remplir(); };
  $('thead', z).onclick = e => { const t = e.target.closest('th')?.dataset.t; if (!t) return; filtre.sens = filtre.tri === t ? -filtre.sens : 1; filtre.tri = t; remplir(); };
  $('#plus').onclick = () => { tous = true; remplir(); };
  $('tbody', z).onclick = e => { const b = e.target.closest('[data-c]'); if (b) ficheCommune(commune(b.dataset.c)); };
  remplir();
}
function ficheCommune(c) {
  const prix = c.prixM2 * surface(), f = c.prixM2 && etat.profil ? C.financement(P(), prix, 0, aidesActives()) : null, li = (a, b) => `<div class="crit rang entre"><span>${a}</span><b class="num">${b}</b></div>`;
  fenetre(h(c.nom), `${c.prixM2 ? `<p class="reponse"><b class="num">${rond(prix)}</b> pour ${h(surface())} m²</p>${f ? `<p class="doux">Soit ${eu(f.mensualite)} par mois.</p>` : ''}` : '<p class="doux">Pas assez de ventes pour donner un prix.</p>'}
  ${c.prixM2 ? li('Prix au m²', eu(c.prixM2)) + li('Prix médian d’une maison', eu(c.prixMedian)) : ''}${li('Ventes sur 3 ans', c.ventes)}${c.evolution == null ? '' : li('Évolution sur 2 ans', (c.evolution > 0 ? '+' : c.evolution < 0 ? '−' : '') + dec(Math.abs(c.evolution)) + ' %')}${li('Aubenas, à vol d’oiseau', `${c.aubenas} km`)}${li('Privas, à vol d’oiseau', `${c.privas} km`)}${li('Habitants', (c.pop || 0).toLocaleString('fr-FR'))}
  <h2>Risques recensés</h2><p>${c.risques ? (c.risques.length ? h(c.risques.join(', ')) : 'Aucun') : 'Pas encore récupérés'}${c.radon ? `, radon de niveau ${h(c.radon)} sur 3` : ''}.</p><p class="petit doux">Pour une adresse précise, consultez <a href="https://www.georisques.gouv.fr" target="_blank" rel="noopener">Géorisques</a>.</p>`);
}

function aides() {
  const p = P(), l = AIDES.map(a => ({ a, r: a.f(p) })), de = e => l.filter(x => x.r[0] === e);
  const bloc = ({ a, r }) => { const x = etat.aides[a.id] || {}; return `<details class="aide"><summary><span>${a.nom}<br><span class="petit doux">${a.type === 'apport' ? 'Augmente l’apport' : a.type ? 'Réduit le prêt principal' : a.court || 'Prêt aidé'}</span></span></summary><div><p>${h(r[1])}</p>${a.type && r[0] !== 'non' ? `<div class="champs" data-a="${a.id}"><label class="c large">${a.montant} (€)<input type="number" inputmode="decimal" min="0" ${a.max ? `max="${a.max}"` : ''} value="${h(x.montant || '')}"></label><label class="coche large"><input type="checkbox" ${x.actif ? 'checked' : ''}>Compter dans mon financement</label></div>` : ''}<p class="petit" style="margin:.6rem 0 0"><a href="${a.lien}" target="_blank" rel="noopener">Source officielle</a></p></div></details>`; };
  vue.innerHTML = `<div class="titre"><h1>Les aides pour financer</h1>${boutonInfo('aides')}</div><div id="effet"></div>
  <h2>Accessibles</h2>${de('oui').map(bloc).join('') || '<p class="doux">Aucune pour l’instant.</p>'}
  <h2>À vérifier</h2>${de('verif').map(bloc).join('')}
  <details class="groupe"><summary>Non accessibles (${de('non').length})</summary><div>${de('non').map(({ a, r }) => `<div class="crit"><h3>${a.nom}</h3><p class="petit doux">${h(r[1])} <a href="${a.lien}" target="_blank" rel="noopener">Source</a></p></div>`).join('')}</div></details>`;
  const effet = () => { const a = aidesActives(), t = a.apport + a.pretTravaux + a.pret0; $('#effet').innerHTML = !etat.profil ? '<p><a href="#profil">Créez votre profil</a> pour voir vos droits.</p>' : t ? `<p class="reponse"><b class="num">${eu(t)}</b> d’aides comptées</p><p class="doux">Prix maximum : ${rond(C.scoreProfil(p, a).budget)}.</p>` : `<p class="reponse"><b class="num">${de('oui').length} aide${de('oui').length > 1 ? 's' : ''}</b> à votre portée</p><p class="doux">Ouvrez-en une pour l’ajouter à votre financement.</p>`; };
  $$('[data-a]').forEach(b => b.addEventListener('input', e => { const c = $('[type=checkbox]', b), v = +$('[type=number]', b).value || 0; if (e.target.type === 'number') c.checked = v > 0; etat.aides[b.dataset.a] = { actif: c.checked, montant: v }; sauver(); effet(); })); effet();
}

/* ---------- Maisons ---------- */
async function chargerVentes() { if (!D.ventes) D.ventes = await json('ventes').catch(() => []); return D.ventes; }
const urlPropre = s => { const m = String(s || '').match(/https?:\/\/[^\s"<>]+/); try { return m ? new URL(m[0]).href : ''; } catch { return ''; } };
// Trois feux : prix, budget, état du bien.
const NOM_FEU = { bon: '✓', moyen: '!', mauvais: '✕', inconnu: '?' };
function feux(m, s) {
  const [prix, budget, , energie] = s.lignes.map(l => l.points == null ? null : l.points / l.max), eta = r => r == null ? 'inconnu' : r >= .7 ? 'bon' : r >= .4 ? 'moyen' : 'mauvais';
  const e = s.estime ? +m.prix / s.estime - 1 : 0, etatBien = energie == null ? null : m.assainissement === 'individuel' ? Math.min(energie, .6) : energie;
  return [
    { nom: 'Prix', etat: eta(prix), texte: prix == null ? 'Comparaison impossible' : Math.abs(e) < .03 ? 'Au prix du marché' : `${Math.round(Math.abs(e) * 100)} % ${e > 0 ? 'au-dessus' : 'en dessous'} du marché` },
    { nom: 'Budget', etat: budget == null ? 'inconnu' : s.f.mensualite <= +P().mensualiteCible ? 'bon' : s.f.mensualite <= +P().mensualiteMax ? 'moyen' : 'mauvais', texte: budget == null ? 'Prix à renseigner' : `${eu(s.f.mensualite)} par mois` },
    { nom: 'État', etat: eta(etatBien), texte: energie == null ? 'DPE à renseigner' : `DPE ${m.dpe}${m.chauffage ? `, ${m.chauffage}` : ''}${m.assainissement === 'individuel' ? ', assainissement individuel' : ''}` },
  ];
}
async function maisons(partage) {
  await chargerVentes();
  const l = etat.maisons.map(m => ({ m, s: C.scoreMaison(m, P(), aidesActives(), commune(m.commune), D.ventes) })).sort((a, b) => b.s.score - a.s.score), r = etat.reglages;
  const saisie = `<label class="c">Texte de l’annonce<textarea id="texte" placeholder="Copiez tout le texte de l’annonce et collez-le ici.">${h(partage?.texte)}</textarea></label><label class="c" style="margin-top:.8rem">Lien de l’annonce<input type="url" id="lien" placeholder="https://" value="${h(partage?.url)}"></label><div class="rang" style="margin-top:.9rem"><button class="btn fort" id="analyser">Analyser</button><button class="btn" id="main">Saisir à la main</button></div><div id="retour"></div>`;
  vue.innerHTML = `<h1>Vérifier une maison</h1>${l.map(({ m, s }) => `<a class="carte maison" href="#maison/${m.id}"><span class="note num">${s.score}</span><div><h3>${h(m.titre || commune(m.commune)?.nom || 'Maison')}</h3><span class="petit doux">${s.verdict}, ${eu(+m.prix || null)}</span></div><span class="points" aria-hidden="true">${feux(m, s).map(f => `<i class="${f.etat}"></i>`).join('')}</span></a>`).join('')}
  ${l.length ? `<details class="groupe" ${partage ? 'open' : ''}><summary>Ajouter une maison</summary><div>${saisie}</div></details>` : `<div class="carte">${saisie}</div>`}
  <details class="groupe"><summary>Lire les liens automatiquement</summary><div><p class="petit">Le petit relais fourni dans le dossier relais/ lit les sites d’agences. Leboncoin, SeLoger et les grands portails le bloquent : pour eux, collez le texte.</p><div class="champs"><label class="c large">Adresse du relais<input type="url" data-r="relais" value="${h(r.relais)}" placeholder="https://"></label><label class="c large">Clé du relais<input type="password" autocomplete="off" data-r="cle" value="${h(r.cle)}"></label></div></div></details>`;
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
  vue.innerHTML = `<p><a href="#maisons">Toutes les maisons</a></p><div class="titre"><h1 id="titre"></h1>${boutonInfo('maison')}</div><div id="note"></div><details class="groupe" id="modifier"><summary>Modifier la fiche</summary><div class="champs" id="fiche">${txt('titre', 'Nom donné à la maison', { v: m.titre, large: 1 })}
  ${n('prix', 'Prix demandé (€)')}${n('travaux', 'Travaux estimés (€)')}<label class="c large">Commune<input id="commune" list="communes" value="${h(commune(m.commune)?.nom)}" placeholder="${D.communes.length ? 'Nom de la commune' : 'Liste en attente de mise à jour'}"></label><datalist id="communes">${D.communes.map(c => `<option>${h(c.nom)}</option>`).join('')}</datalist>
  ${n('surface', 'Surface habitable (m²)')}${n('terrain', 'Terrain (m²)')}${n('chambres', 'Chambres')}${sel('dpe', 'DPE', m.dpe, [['', 'Inconnu'], ...'ABCDEFG'.split('').map(x => [x, x])])}${sel('chauffage', 'Chauffage', m.chauffage, [['', 'Inconnu'], ...['bois', 'pompe à chaleur', 'gaz', 'fioul', 'électrique'].map(x => [x, x[0].toUpperCase() + x.slice(1)])])}${sel('assainissement', 'Assainissement', m.assainissement, ass)}
  <div class="large rang">${[['jardin', 'Jardin'], ['cave', 'Cave'], ['cellier', 'Cellier'], ['buanderie', 'Buanderie']].map(([k, t]) => coche(k, t, m[k])).join('')}</div><label class="c large">Notes de visite<textarea data-k="notes">${h(m.notes)}</textarea></label></div></details><div id="plus"></div>
  <div class="rang">${m.url ? `<a class="btn" href="${h(m.url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Voir l’annonce</a>` : ''}<button class="btn danger" id="suppr">Supprimer</button></div>`;
  const note = () => {
    const s = C.scoreMaison(m, P(), aidesActives(), commune(m.commune), D.ventes), hi = m.historique || [];
    $('#titre').textContent = m.titre || commune(m.commune)?.nom || 'Nouvelle maison';
    const crit = s.lignes[2], ouvert = $('#plus details')?.open;
    $('#note').innerHTML = `<div class="carte"><div class="score"><b class="num">${s.score}</b><span>/100</span><span class="verdict">${s.verdict}</span></div>${s.viser && s.viser < +m.prix * .99 ? `<p class="reponse">Prix à viser : <b class="num">${rond(s.viser)}</b></p>` : ''}
    ${feux(m, s).map(f => `<div class="feu"><i class="${f.etat}" aria-hidden="true">${NOM_FEU[f.etat]}</i><b>${f.nom}</b><span>${h(f.texte)}</span></div>`).join('')}
    ${crit.points != null && crit.detail.startsWith('Sous') ? `<p class="petit" style="margin:.8rem 0 0">${h(crit.detail)}.</p>` : ''}${etat.profil ? '' : '<p class="petit" style="margin:.8rem 0 0"><a href="#profil">Créez votre profil</a> pour un budget fiable.</p>'}</div>
    ${s.alertes.length ? `<details class="groupe"><summary>${s.alertes.length} point${s.alertes.length > 1 ? 's' : ''} à vérifier</summary><div>${s.alertes.map(a => `<div class="crit">${h(a)}</div>`).join('')}</div></details>` : ''}`;
    $('#plus').innerHTML = `<details class="groupe" ${ouvert ? 'open' : ''}><summary>Détail du score</summary><div>${m.prix ? `<div class="chiffres"><div><span>Coût total du projet</span><b>${eu(s.f.total)}</b></div>${s.estime ? `<div><span>Valeur selon les ventes</span><b>${eu(s.estime)}</b></div>` : ''}</div>` : ''}${hi.length > 1 ? `<p class="petit doux" style="margin:.9rem 0 0">Prix suivis : ${hi.map(([d, x]) => `${eu(x)} le ${jour(d)}`).join(', ')}.</p>` : ''}${s.lignes.map(critere).join('')}<p class="petit doux">Calculé sur ${s.fiabilite} % des critères.</p></div></details>`;
    return s;
  };
  $('#fiche').addEventListener('input', e => { const k = e.target.dataset.k; if (k) m[k] = lireChamp(e.target); else if (e.target.id === 'commune') m.commune = D.communes.find(c => simple(c.nom) === simple(e.target.value))?.code || ''; sauver(); note(); });
  $('[data-k=prix]').addEventListener('change', () => { if (!m.prix) return; const j = new Date().toISOString().slice(0, 10), hi = m.historique ||= [], d = hi.at(-1); if (d?.[0] === j) d[1] = m.prix; else if (d?.[1] !== m.prix) hi.push([j, m.prix]); sauver(); note(); });
  $('#suppr').onclick = () => { if (confirm('Supprimer cette maison et ses notes ?')) { etat.maisons = etat.maisons.filter(x => x !== m); sauver(); location.hash = 'maisons'; } };
  $('#modifier').open = note().fiabilite < 90;
}

/* ---------- Navigation ---------- */
const ic = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const BARRE = [['accueil', 'Accueil', '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>'], ['profil', 'Profil', '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>'], ['marche', 'Marché', '<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>'], ['aides', 'Aides', '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>'], ['maisons', 'Maisons', '<path d="M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6"/>']];
let dernier;
async function aller(partage) {
  const [r, id] = (location.hash.slice(1) || 'accueil').split('/'), ici = { maison: 'maisons', donnees: 'profil' }[r] || r;
  $('#barre').innerHTML = BARRE.map(([k, t, d]) => `<a href="#${k}" ${k === ici ? 'aria-current="page"' : ''}>${ic(d)}${t}</a>`).join('');
  marche.redessiner = null;
  await ({ accueil, profil, donnees: () => donnees(id), marche: () => marche(id), aides, maisons: () => maisons(partage), maison: () => maison(id) }[r] || accueil)();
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
