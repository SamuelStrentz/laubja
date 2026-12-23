// Tout reste sur l'appareil : rien n'est envoyé sur GitHub ni ailleurs.
const CLE = 'laubja';
export const PROFIL_VIDE = { prenom1: '', prenom2: '', enfants: 0, situation: 'concubinage', primo: true, zone: 'C', contrat1: 'cdi', anciennete1: 0, contrat2: 'cdi', anciennete2: 0, salaire1: 0, salaire2: 0, primes1: 0, primes2: 0, compterPrimes: false, locatifs: 0, rfr1: 0, rfr2: 0, loyer: 0, credits: 0, incidents: false, epargne: 0, apport: 0, epargneMaison1: 0, epargneMaison2: 0, mensualiteCible: 0, mensualiteMax: 0, duree: 25, taux: '', assurance: 0.3, surfaceMin: 100, chambresMin: 3, terrainMin: 1000 };
export const etat = { profil: null, maisons: [], aides: {}, reglages: {} };
export function charger() { try { Object.assign(etat, JSON.parse(localStorage.getItem(CLE)) || {}); } catch { /* stockage illisible : on repart à vide */ } }
export function garder() { try { localStorage.setItem(CLE, JSON.stringify(etat)); return true; } catch { return false; } }
const typeOk = (a, b) => a === undefined || typeof a === typeof b || (typeof b !== 'boolean' && ['string', 'number'].includes(typeof a));
export function importer(texte) {
  const d = JSON.parse(texte);
  if (d.appli !== 'laubja' || typeof d.profil !== 'object' || !d.profil) throw new Error('fichier');
  etat.profil = Object.fromEntries(Object.entries(PROFIL_VIDE).map(([k, v]) => [k, d.profil[k] !== undefined && typeOk(d.profil[k], v) ? d.profil[k] : v]));
  if (Array.isArray(d.maisons)) etat.maisons = d.maisons.filter(m => m && m.id);
  if (d.aides && typeof d.aides === 'object') etat.aides = d.aides;
  garder();
}
// La clé du relais est exclue de l'export.
export const exporter = () => JSON.stringify({ appli: 'laubja', profil: etat.profil, maisons: etat.maisons, aides: etat.aides }, null, 1);
