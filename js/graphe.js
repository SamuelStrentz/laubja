const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const moisLisible = m => `${MOIS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const rang = m => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1, deRang = r => `${Math.floor(r / 12)}-${String(r % 12 + 1).padStart(2, '0')}`;
const pc = v => v.toFixed(2).replace('.', ',') + ' %';

// series : [{ nom, couleur, points: [[AAAA-MM, valeur]], palier }]
export function tracer(boite, series, mois) {
  series = series.filter(s => s.points.length);
  const fin = Math.max(...series.map(s => rang(s.points.at(-1)[0]))), debut = mois ? fin - mois : rang('2020-01');
  // Valeur connue à une date : dernier point publié (paliers) ou point exact.
  const val = (s, r) => { let v = null; for (const p of s.points) { if (rang(p[0]) > r) break; v = p; } return v && (s.palier || rang(v[0]) === r) ? v[1] : null; };
  const vues = series.map(s => { const pts = s.points.map(p => [rang(p[0]), p[1]]).filter(p => p[0] >= debut);
    if (s.palier) { const v = val(s, debut); if (v != null && pts[0]?.[0] !== debut) pts.unshift([debut, v]); if (pts.at(-1)?.[0] < fin) pts.push([fin, pts.at(-1)[1]]); }
    return { ...s, pts }; }).filter(s => s.pts.length);
  const L = Math.max(300, boite.clientWidth), H = 260, g = 34, d = 46, h = 12, b = 26;
  const tous = vues.flatMap(s => s.pts.map(p => p[1])), pas = Math.max(...tous) - Math.min(...tous) > 3 ? 1 : .5;
  const bas = Math.floor(Math.min(...tous) / pas) * pas, haut = Math.ceil(Math.max(...tous) / pas + .01) * pas;
  const x = r => g + (r - debut) / (fin - debut || 1) * (L - g - d), y = v => h + (haut - v) / (haut - bas) * (H - h - b);
  let s = '';
  for (let v = bas; v <= haut + .001; v += pas) s += `<line x1="${g}" x2="${L - d}" y1="${y(v)}" y2="${y(v)}" stroke="var(--trait)"/><text x="${g - 6}" y="${y(v) + 4}" text-anchor="end">${String(v).replace('.', ',')}</text>`;
  const saut = fin - debut > 24 ? 12 : fin - debut > 7 ? 3 : 1;
  for (let r = debut; r <= fin; r++) if (saut === 12 ? r % 12 === 0 : (fin - r) % saut === 0) s += `<text x="${x(r)}" y="${H - 6}" text-anchor="middle">${saut === 12 ? Math.floor(r / 12) : MOIS[r % 12]}</text>`;
  const bouts = vues.map(v => y(v.pts.at(-1)[1])).map((py, i) => ({ i, py })).sort((a, b) => a.py - b.py); for (let i = 1; i < bouts.length; i++) bouts[i].py = Math.max(bouts[i].py, bouts[i - 1].py + 15);
  vues.forEach((v, i) => {
    const t = v.pts.map(([r, z], k) => k ? (v.palier ? `H${x(r)}V${y(z)}` : `L${x(r)},${y(z)}`) : `M${x(r)},${y(z)}`).join(''), f = v.pts.at(-1);
    s += `<path d="${t}" fill="none" stroke="${v.couleur}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(f[0])}" cy="${y(f[1])}" r="4" fill="${v.couleur}" stroke="var(--carte)" stroke-width="2"/><text class="val" x="${L - d + 9}" y="${bouts.find(e => e.i === i).py + 4}">${f[1].toFixed(2).replace('.', ',')}</text>`;
  });
  boite.innerHTML = `<svg viewBox="0 0 ${L} ${H}" role="img" tabindex="0" aria-label="Évolution des taux en pourcentage, valeurs détaillées dans le tableau sous le graphique">${s}<line class="viseur" y1="${h}" y2="${H - b}" stroke="var(--doux)" hidden/></svg><div class="bulle" hidden></div>`;
  const svg = boite.firstChild, vi = svg.querySelector('.viseur'), bu = boite.lastChild; let cur = fin;
  const montre = r => { cur = Math.min(fin, Math.max(debut, r));
    // Se cale sur un mois publié pour éviter une bulle vide.
    const l = vues.filter(v => !v.palier); if (l.length && !l.some(v => val(v, cur) != null)) cur = l.flatMap(v => v.pts.map(p => p[0])).reduce((a, p) => Math.abs(p - cur) < Math.abs(a - cur) ? p : a);
    vi.setAttribute('x1', x(cur)); vi.setAttribute('x2', x(cur)); vi.removeAttribute('hidden'); bu.hidden = false;
    bu.innerHTML = `<b>${moisLisible(deRang(cur))}</b>` + vues.map(v => { const z = val(v, cur); return z == null ? '' : `<br><i class="cle" style="background:${v.couleur}"></i>${v.nom} : ${pc(z)}`; }).join('');
    const w = bu.offsetWidth, px = x(cur); bu.style.left = Math.max(0, Math.min(px + (px > L / 2 ? -w - 10 : 10), L - w)) + 'px'; };
  const cache = () => { vi.setAttribute('hidden', ''); bu.hidden = true; };
  const suivre = e => montre(debut + Math.round(((e.clientX - svg.getBoundingClientRect().left) - g) / (L - g - d) * (fin - debut)));
  svg.addEventListener('pointermove', suivre); svg.addEventListener('pointerdown', suivre); svg.addEventListener('pointerleave', cache); svg.addEventListener('blur', cache);
  svg.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') montre(cur - 1); else if (e.key === 'ArrowRight') montre(cur + 1); else return; e.preventDefault(); });
  return { mois: Array.from({ length: fin - debut + 1 }, (_, i) => fin - i).filter(r => series.some(s => s.points.some(p => rang(p[0]) === r))).map(r => [deRang(r), ...vues.map(v => val(v, r))]), noms: vues.map(v => v.nom) };
}
