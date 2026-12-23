// Lecture d'une annonce : du texte ou du HTML vers une fiche.
export const simple = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/-/g, ' ').replace(/\bst\b/g, 'saint').replace(/\bste\b/g, 'sainte').replace(/\s+/g, ' ').trim();
const nombre = s => parseFloat(s.replace(/[\s\u00a0\u202f.](?=\d{3})/g, '').replace(',', '.'));
const N = '(\\d{1,3}(?:[\\s\\u00a0\\u202f.]\\d{3})+|\\d+(?:,\\d+)?)';

export function texteDeHtml(html) {
  const d = new DOMParser().parseFromString(html, 'text/html');
  const meta = [...d.querySelectorAll('title, meta[property="og:title"], meta[property="og:description"], meta[name="description"]')].map(x => x.content || x.textContent);
  const ld = [...d.querySelectorAll('script[type="application/ld+json"]')].map(x => x.textContent).join(' ').match(/"price"\s*:\s*"?(\d{5,7})/);
  d.querySelectorAll('script, style, noscript, nav, footer').forEach(x => x.remove());
  d.querySelectorAll('br, p, div, li, td, h1, h2, h3, span').forEach(x => x.append('\n'));
  return [...meta, ld ? `Prix ${ld[1]} €` : '', d.body?.textContent || ''].join('\n');
}

export function lireAnnonce(texte, communes = []) {
  const t = texte.replace(/m2\b/gi, 'm²').replace(/[ \t\u00a0\u202f]+/g, ' '), r = {};
  const prix = [...t.matchAll(new RegExp(N + '\\s*(?:€|euros?)(?!\\s*(?:/|par|au)\\s*(?:m|an))', 'gi'))].map(x => nombre(x[1])).filter(x => x >= 15000 && x <= 3e6);
  const prixDit = t.match(new RegExp('prix[^\\d\\n]{0,40}\\n?\\s*' + N + '\\s*(?:€|euros?)(?!\\s*/)', 'i'));
  if (prixDit && nombre(prixDit[1]) >= 15000) r.prix = nombre(prixDit[1]); else if (prix.length) r.prix = prix[0];
  const ha = t.match(/(?:terrain|parcelle|jardin)[^.\n\d]{0,40}(\d+(?:,\d+)?)\s*(?:ha\b|hectares?)|(\d+(?:,\d+)?)\s*(?:ha\b|hectares?)/i);
  const te = t.match(new RegExp('(?:terrain|parcelle|jardin)[^.\\d]{0,40}' + N + '\\s*m²', 'i')) || t.match(new RegExp(N + '\\s*m²\\s*(?:de |d’|d\')?(?:terrain|parcelle|jardin)', 'i'));
  const apres = t.match(new RegExp(N + '\\s*m²\\s*(?:de |d’|d\')?(?:terrain|parcelle|jardin)', 'i'));
  if (apres || te) r.terrain = nombre((apres || te)[1]); else if (ha) r.terrain = Math.round(nombre(ha[1] || ha[2]) * 10000);
  const hab = t.match(new RegExp(N + '\\s*m²\\s*(?:env\\.?\\s*)?habitables?', 'i')) || t.match(new RegExp('(?:surface\\s*)?habitable[^.\\d]{0,25}' + N + '\\s*m²', 'i')) || t.match(new RegExp('(?:maison|villa|ferme|mas|propriété)[^.\\n\\d]{0,40}(?:\\d+\\s*pièces?[^\\d\\n]{0,12})?' + N + '\\s*m²', 'i'));
  if (hab) r.surface = nombre(hab[1]);
  else { const s = [...t.matchAll(new RegExp(N + '\\s*m²', 'g'))].map(x => nombre(x[1])).find(x => x >= 40 && x <= 500 && x !== r.terrain); if (s) r.surface = s; }
  const mots = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7 };
  const ch = t.match(/(\d{1,2}|une?|deux|trois|quatre|cinq|six|sept)\s*(?:grandes?\s*|belles?\s*)?(?:chambres?|ch\b)/i) || t.match(/chambres?\s*:?\s*\n?\s*(\d{1,2})\b/i);
  if (ch) r.chambres = mots[ch[1].toLowerCase()] || +ch[1];
  const dpe = t.match(/(?:DPE|classe\s*(?:é|e)nergie|classe\s*(?:é|e)nerg(?:é|e)tique|performance\s*(?:é|e)nerg(?:é|e)tique)\s*(?:\([^)]*\))?\s*(?::|=|-|est|classe|class(?:é|e)e?|en)*\s*(?:en\s*)?["«]?\s*([A-G])(?![a-zà-ÿA-Z’'])/i);
  if (dpe) r.dpe = dpe[1].toUpperCase();
  if (/tout[ -]?(?:à|a)[ -]?l[’' ]?(?:é|e)gout|assainissement collectif/i.test(t)) r.assainissement = 'collectif';
  else if (/fosse (?:septique|toutes)|assainissement (?:individuel|autonome|non collectif)|spanc/i.test(t)) r.assainissement = 'individuel';
  for (const [k, re] of [['fioul', /fioul|mazout/i], ['pompe à chaleur', /pompe (?:à|a) chaleur|\bPAC\b/], ['gaz', /chauffage[^.\n]{0,30}gaz|chaudi(?:è|e)re[^.\n]{0,15}gaz|propane/i], ['bois', /po(?:ê|e)le|granul(?:é|e)s|pellets|insert|chauffage[^.\n]{0,20}bois/i], ['électrique', /chauffage[^.\n]{0,20}(?:é|e)lectrique|convecteurs|radiateurs (?:é|e)lectriques/i]]) if (re.test(t)) { r.chauffage = k; break; }
  r.jardin = /jardin/i.test(t); r.cave = /\bcaves?\b/i.test(t); r.cellier = /cellier/i.test(t); r.buanderie = /buanderie/i.test(t);
  // Commune : le code postal réduit la liste, puis le nom le plus long l'emporte.
  const plat = ' ' + simple(t).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ', cp = t.match(/\b07\d{3}\b/)?.[0];
  const cherche = l => l.filter(c => plat.includes(' ' + simple(c.nom) + ' ')).sort((a, b) => b.nom.length - a.nom.length)[0];
  const duCp = cp ? communes.filter(c => c.cp?.includes(cp)) : [];
  const c = cherche(duCp) || (duCp.length === 1 ? duCp[0] : null) || cherche(communes.filter(c => c.nom.length > 5));
  if (c) r.commune = c.code;
  return r;
}
export const nbTrouves = r => ['prix', 'surface', 'terrain', 'chambres', 'dpe', 'commune', 'chauffage', 'assainissement'].filter(k => r[k]).length;
