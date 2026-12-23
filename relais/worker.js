// Relais facultatif (Cloudflare Workers, offre gratuite) : lit la page d'une agence à la demande.
// Variables à définir : CLE (mot de passe au choix, en « secret ») et ORIGINE (ex. https://moncompte.github.io).
const REFUSES = ['leboncoin.fr', 'seloger.com', 'bienici.com', 'logic-immo.com', 'pap.fr', 'figaro.fr', 'belles-demeures.com'];
export default {
  async fetch(req, env) {
    const cors = { 'access-control-allow-origin': env.ORIGINE || 'null', 'access-control-allow-headers': 'x-cle', vary: 'origin' };
    const rep = (texte, status = 200) => new Response(texte, { status, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' } });
    if (req.method === 'OPTIONS') return rep('', 200);
    if (!env.CLE || req.headers.get('x-cle') !== env.CLE) return rep('Clé refusée', 401);
    let u; try { u = new URL(new URL(req.url).searchParams.get('url')); } catch { return rep('Adresse invalide', 400); }
    if (u.protocol !== 'https:' || u.port) return rep('Adresse invalide', 400);
    if (REFUSES.some(d => u.hostname === d || u.hostname.endsWith('.' + d))) return rep('Ce portail refuse la lecture automatique', 451);
    const r = await fetch(u, { headers: { accept: 'text/html', 'accept-language': 'fr' } }).catch(() => null);
    if (!r?.ok || !/html/.test(r.headers.get('content-type') || '')) return rep('Page illisible', 502);
    return rep((await r.text()).slice(0, 3e6));
  }
};
