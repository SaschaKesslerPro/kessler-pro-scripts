/* Kessler PRO — Checkout-Worker fuer den Tischplatten-Konfigurator
   ─────────────────────────────────────────────────────────────────
   POST /checkout  { version, kanal, sprache, url, preis, konfig, lager, maschine, skizze }
                  → { checkoutUrl, draftOrderId, preis }          (Sofortkauf-Rueckfall: Draft Order)
   POST /warenkorb { … wie /checkout, sofort:true|false }
                  → { variantId, token, titel, preis, waehrung, attribute[, checkoutUrl] }
                  Je Konfiguration eine eigene Variante des versteckten Basisprodukts mit
                  echtem Preis (PLN + EUR-Festpreis, Versandprofil "Massanfertigung"); der
                  Browser legt sie in den Shopyflow-Warenkorb. sofort:true → eigener Storefront-
                  Warenkorb nur mit dieser Position, Antwort enthaelt die Checkout-URL.
                  Die Variante ist eine umgeschriebene, vorgewaermte Reserve aus dem Vorrat
                  (GET /vorrat?key= zeigt/fuellt ihn) — frisch angelegte Varianten sind im
                  Warenkorb 8–14 s lang "ausverkauft".

   Der Worker nimmt die Konfiguration aus dem Browser, rechnet den Preis mit
   demselben Kern wie der Konfigurator nach (src/preis-kern.js, erzeugt aus
   dist/konfigurator.js), legt in Shopify eine Draft Order mit einer
   individuellen Position an — Titel, Preis, alle Konfigurationsdaten als
   Attribute — und gibt die Checkout-URL zurueck. Der Kunde bezahlt im
   normalen Shopify-Checkout; die Bestellung landet wie jede andere im Shop
   und damit in BaseLinker.

   Sicherheit: der vom Browser mitgeschickte Preis wird nur verglichen. Weicht
   er vom serverseitig gerechneten Preis ab, gibt es keine Draft Order (409) —
   der Konfigurator faellt dann auf die Mail-Anfrage zurueck.

   Seit 02.09.2026 ausserdem die Zeichnungs-Pipeline (src/zeichnungen.js):
     POST /webhook/orders          Shopify orders/paid -> Zeichnungen (Kunde, Werkstatt PL, DXF),
                                   Ablage in KV, Tag + Notiz in Shopify, Mail an shop@ und Kunde
     GET  /z/<token>/<datei>       Datei ausliefern (PDF/DXF/SVG; …-zeichnung.png wird aus dem SVG gerendert)
                                   Kundentoken: nur Kunden-PDF/SVG/PNG — Werkstatt-PDF und DXF nur mit internem Token
     GET|POST /freigabe/<token>    Kunde bestaetigt die Masse oder meldet eine Aenderung (nur Kundentoken)
     GET  /i/<tokenIntern>         Interne Uebersicht: Status, Protokoll, alle Dateien (Link in Mail an shop@ und Shopify-Notiz)
     POST /setup/webhooks?key=     Webhook-Abo in Shopify anlegen (key = SETUP_KEY)
     POST /nachlauf?key=&order=    Bestehende Bestellung (Nummer/Name) durch die Pipeline schicken
     GET  /mailtest?key=[&an=]     Testmail ueber den konfigurierten Weg (SMTP/Resend)
     GET  /auftrag?key=&order=     Status eines Auftrags aus KV
     scheduled (stuendlich)        72-h-Auto-Freigabe

   Umgebung (wrangler secret / vars):
     SHOPIFY_SHOP             hyf2zr-7x.myshopify.com
     SHOPIFY_CLIENT_ID        Dev-Dashboard-App "Konfigurator-Checkout" (Client-ID)
     SHOPIFY_CLIENT_SECRET    dazu der Schluessel (shpss_…) — Secret!
                              Der Worker holt sich damit per Client-Credentials-Grant einen
                              24-h-Admin-Token; die Scopes kommen aus der App-Version im
                              Dev Dashboard (write_draft_orders, read_products, read_orders).
     SHOPIFY_ADMIN_TOKEN      alternativ ein fester shpat_-Token (Legacy Custom App)
     ALLOWED_ORIGINS          kommagetrennt, z. B. https://www.kessler-pro.com,https://kessler-pro.com,https://kessler-pro-com.webflow.io
     DATEN_BASE               jsDelivr-Basis fuer Matrix und Kurven — leer = aus der Konfigurations-URL ableiten
     VERSAND                  optional JSON, ueberschreibt die Versandstaffel unten
     LIEFERZEIT               optional, Text fuer das Attribut "Lieferzeit"
     PUBLIC_URL               oeffentliche Basis-URL des Workers (fuer Links in Mails)
     SHOP_MAIL                interne Empfaengeradresse (shop@kessler-pro.com)
     MAIL_VON                 Absender, Domain muss bei Resend verifiziert sein
     SMTP_HOST/PORT/USER      Shop-Postfach (Google Workspace: smtp.gmail.com, 587), SMTP_PASS = App-Passwort (Secret)
     RESEND_API_KEY           Alternative zu SMTP (Secret)
     SETUP_KEY                Secret — schuetzt /setup, /nachlauf, /auftrag
     FREIGABE_STUNDEN         Frist fuer die automatische Freigabe (72)
     LINK_TAGE                Ablauf der Links in Tagen, "Kunde,intern" (Standard 180,365)
     STOREFRONT_TOKEN         oeffentlicher Storefront-Token (Sofortkauf-Warenkorb, Kaufbarkeits-Probe)
     VARIANTEN_TAGE           Konfigurator-Varianten, seit n Tagen unveraendert, werden nachts geloescht (45)
     VORRAT                   Zielbestand an vorgewaermten Reservevarianten (12) — GET /vorrat?key= fuellt auf
     ZEICHNUNGEN              KV-Namespace (Bindung)
*/
import { preisKern } from './preis-kern.js';
/* Preisdaten fest im Bundle — dieselben Dateien wie das Skript aus demselben Commit.
   Vorher holte der Worker sie von einer vom Browser benannten jsDelivr-Adresse
   (irgendein Commit des Repos): damit haette ein Aufrufer alte, guenstigere Kurven
   waehlen koennen (Sicherheitscheck 03.09.). */
import PRODUKTMATRIX from '../../../dist/data/kfg-produktmatrix.json' with { type: 'json' };
import PREISKURVEN from '../../../dist/data/kfg-preiskurven.json' with { type: 'json' };
import SKU_KATALOG from './sku-katalog.json' with { type: 'json' };
/* Verstecktes Basisprodukt "Tischplatte nach Maß" mit einer Variante je Dekor: die
   Position zeigt so im Warenkorb, Checkout und in der Bestellbestaetigung das
   Produktfoto des gewaehlten Dekors (Sascha 03.09.). Preis kommt per priceOverride
   vom Worker; die Varianten selbst kosten 0,00 und sind nirgends veroeffentlicht. */
import VARIANTEN from './varianten.json' with { type: 'json' };
import * as SH from './shopify.js';
import { adminToken, draftOrderAnlegen, fehler, API_VERSION } from './shopify.js';
import { bestellungVerarbeiten, auftragLaden, auftragMitRolle, dateiLaden, freigabeSetzen, autoFreigabeLauf, urlsFuer, TYP, zufallToken, tokenStatus } from './zeichnungen.js';
import { freigabeSeite, seiteHtml } from './freigabe.js';
import { fristText, sendeMail } from './mail.js';

const REPO = 'SaschaKesslerPro/kessler-pro-scripts';
const MATERIAL = { dekor:'Möbelplatte', mpx:'Multiplex Pappel', compact:'Compact / HPL', szwal:'Nähtischplatte' };
const ABS_NAME = { weiss:'Weiß', popiel:'Asche Grau', dunkelgrau:'Dunkelgrau', schwarz:'Schwarz', gruen:'Grün', rot:'Rot', gelb:'Gelb', blau:'Blau' };
const KANTE_NAME = { abs:'ABS-Kante 2 mm', nicht:'nicht gefräst', f45:'gefräst 45°', halbrund:'halbrund', roh:'geschliffen', fase:'gefast 45°', schweiz:'Schweizer Kante 30°' };
const LF_POS = { hr:'hinten rechts', hl:'hinten links', vr:'vorne rechts', vl:'vorne links' };
/* Rohdichte fuer das Versandgewicht, kg je m2 und mm Staerke */
const DICHTE = { dekor:0.00070, mpx:0.00068, compact:0.00140, szwal:0.00072 };
/* Versand fuer Massanfertigungen — Vorschlag 02.09.: bis 110 x 50 cm kostenlos (so
   verspricht es der Konfigurator), darueber die Sperrgut-Staffel aus dem Shopify-
   Profil "Dostawa (przesylka niestandardowa)" nach berechnetem Gewicht.
   Ueberschreibbar per Umgebungsvariable VERSAND (gleiche Struktur als JSON). */
/* Versand fuer Massanfertigungen: Pauschale 29,99 EUR / 99,00 zl (Polen seit 11.12.2026, vorher 124,90) — wie das Shopify-Profil
   "Massanfertigung (pauschal)", EUR seit 08.10.2026 (Sascha 18.11.: Shopify gilt; vorher 19,99 / 84,90). Lagerartikel
   laufen nicht hier, sondern als Cart-Permalink mit Shopifys eigenen Versandregeln.
   Ueberschreibbar
   per Variable VERSAND, z. B. {"pauschal":{"eur":29.99,"pln":99.00}}. Der Konfigurator
   zeigt denselben Betrag (VERSAND_MASS) unter dem Preis. */
const VERSAND_STANDARD = {
  pauschal: { eur: 29.99, pln: 99.00 },
  titel: { eur: 'Versand Maßanfertigung (pauschal)', pln: 'Dostawa produktu na wymiar (ryczałt)' },
  /* Ab 150 cm laengster Seite (Sascha 24.09.): eine 200er Platte hat im Versand knapp
     100 EUR gekostet. Gleicher Betrag wie im Shopify-Profil "Massanfertigung gross". */
  gross: { eur: 49.99, pln: 149.90 },   /* Polen seit 11.12.2026, vorher 199,90 */
  grossTitel: { eur: 'Versand Maßanfertigung ab 150 cm (pauschal)', pln: 'Dostawa produktu na wymiar od 150 cm (ryczałt)' },
  grossAbCm: 150,
};
/** Laengste Seite der Platte in cm — Rechteck L/B, L-Form Gesamtmass, Bauch L/BR, rund Ø. */
export function laengsteSeite(S, K){ const d = K.dims(); return Math.max(+d.w || 0, +d.h || 0); }
export function istGross(S, K, env){
  let ab = VERSAND_STANDARD.grossAbCm;
  if(env && env.VERSAND){ try{ const o = JSON.parse(env.VERSAND); if(o.grossAbCm) ab = +o.grossAbCm; }catch(e){} }
  return laengsteSeite(S, K) >= ab;
}
/** Ab 120 cm laengster Seite: eigenes Profil (seit 11.12.2026 Oesterreich 69,90 EUR wie alle Massplatten, vorher 250). */
export function istMittel(S, K){ return laengsteSeite(S, K) >= ((VARIANTEN._meta || {}).versand_mittel_ab_cm || 120); }
function versandZeile(S, K, gewichtKg, kanal, env){
  let V = VERSAND_STANDARD;
  if(env && env.VERSAND){ try{ const o = JSON.parse(env.VERSAND); V = Object.assign({}, VERSAND_STANDARD, { pauschal: Object.assign({}, VERSAND_STANDARD.pauschal, o.pauschal||{}), titel: Object.assign({}, VERSAND_STANDARD.titel, o.titel||{}), gross: Object.assign({}, VERSAND_STANDARD.gross, o.gross||{}), grossTitel: Object.assign({}, VERSAND_STANDARD.grossTitel, o.grossTitel||{}) }); }catch(e){} }
  const gross = istGross(S, K, env);
  const tab = gross ? V.gross : V.pauschal, tit = gross ? V.grossTitel : V.titel;
  const betrag = tab[kanal] ?? tab.eur;
  return { title: tit[kanal] || tit.eur, price: (+betrag).toFixed(2) };
}

export default {
  async fetch(req, env, ctx){
    const origin = req.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env);
    if(req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    const pfad = url.pathname;
    try{
      if(req.method === 'GET' && pfad === '/health'){
        let shopify = 'nicht geprueft';
        if(url.searchParams.get('shopify')==='1'){ try{ await adminToken(env); shopify = 'ok · ' + SH.tokenScope(); }catch(e){ shopify = e.message + (e.detail?': '+JSON.stringify(e.detail).slice(0,200):''); } }
        const storefront = url.searchParams.get('storefront')==='1' ? await SH.storefrontStatus(env) : undefined;
        return json({ ok:true, version: API_VERSION, shopify, storefront, kv: !!env.ZEICHNUNGEN, mail: env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS ? `smtp ${env.SMTP_HOST}` : env.RESEND_API_KEY ? 'resend' : 'keiner', publicUrl: env.PUBLIC_URL||'' }, 200, cors);
      }
      if(req.method === 'POST' && pfad === '/checkout'){
        if(!cors['Access-Control-Allow-Origin']) return json({ fehler:'Origin nicht erlaubt' }, 403, cors);
        if(!(await rateOk(req, env, 'checkout', 12))) return json({ fehler:'Zu viele Anfragen — bitte kurz warten' }, 429, cors);
        let body;
        try{ body = await req.json(); }catch(e){ return json({ fehler:'kein JSON' }, 400, cors); }
        return json(await checkout(body, env, ctx), 200, cors);
      }
      if(req.method === 'POST' && pfad === '/warenkorb'){
        if(!cors['Access-Control-Allow-Origin']) return json({ fehler:'Origin nicht erlaubt' }, 403, cors);
        if(!(await rateOk(req, env, 'checkout', 12))) return json({ fehler:'Zu viele Anfragen — bitte kurz warten' }, 429, cors);
        let body;
        try{ body = await req.json(); }catch(e){ return json({ fehler:'kein JSON' }, 400, cors); }
        return json(await warenkorb(body, env, ctx, req.headers.get('CF-Connecting-IP') || ''), 200, cors);
      }
      if(req.method === 'POST' && pfad === '/webhook/orders') return webhookOrders(req, env, ctx);
      let m;
      if(req.method === 'GET' && (m = pfad.match(/^\/z\/([A-Za-z0-9_-]{10,})\/([A-Za-z0-9._-]+)$/))) return datei(env, m[1], m[2]);
      if((m = pfad.match(/^\/freigabe\/([A-Za-z0-9_-]{10,})$/))) return freigabe(req, env, m[1], url);
      if(req.method === 'GET' && (m = pfad.match(/^\/i\/([A-Za-z0-9_-]{10,})$/))) return internSeite(env, m[1]);
      if(pfad === '/setup/webhooks' || pfad === '/nachlauf' || pfad === '/auftrag' || pfad === '/cron' || pfad === '/mailtest' || pfad === '/aufraeumen' || pfad === '/vorrat'){
        if(!env.SETUP_KEY || url.searchParams.get('key') !== env.SETUP_KEY) return json({ fehler:'kein Zugriff' }, 403);
        if(pfad === '/setup/webhooks'){
          const ziel = `${String(env.PUBLIC_URL||'').replace(/\/$/,'')}/webhook/orders`;
          const r = await SH.webhookAnlegen(env, 'ORDERS_PAID', ziel);
          return json({ ok:true, ...r, alle: await SH.webhooksAuflisten(env) });
        }
        if(pfad === '/nachlauf'){
          const best = await SH.bestellungHolen(env, url.searchParams.get('order')||'');
          if(!best) return json({ fehler:'Bestellung nicht gefunden' }, 404);
          const a = await bestellungVerarbeiten(best, env, { erneut: url.searchParams.get('erneut')==='1' });
          return json(a);
        }
        if(pfad === '/auftrag') return json((await auftragLaden(env, url.searchParams.get('order')||'')) || { fehler:'kein Auftrag' });
        if(pfad === '/cron') return json(await autoFreigabeLauf(env));
        if(pfad === '/aufraeumen') return json(await variantenAufraeumen(env));
        if(pfad === '/vorrat') return json(await vorratAuffuellen(env));
        if(pfad === '/mailtest'){
          const an = url.searchParams.get('an') || env.SHOP_MAIL || 'shop@kessler-pro.com';
          const r = await sendeMail(env, { an, betreff: 'Kessler PRO · Testmail aus dem Konfigurator-Worker', html: '<p>Der Mailversand aus dem Worker funktioniert.</p><p>Weg: ' + (env.SMTP_HOST && env.SMTP_PASS ? 'SMTP ' + env.SMTP_HOST : env.RESEND_API_KEY ? 'Resend' : 'keiner') + '</p>', anhaenge: [{ name:'test.txt', daten: new TextEncoder().encode('Kessler PRO Testanhang') }] });
          return json({ an, ...r });
        }
      }
      return json({ fehler:'nicht gefunden' }, 404, cors);
    }catch(e){
      const status = e.status || 500;
      console.error('worker', pfad, status, e.message, e.detail ? JSON.stringify(e.detail).slice(0,500) : '');
      const intern = env.SETUP_KEY && url.searchParams.get('key') === env.SETUP_KEY;   /* Details nur fuer uns */
      return json(intern ? { fehler: e.message, detail: e.detail } : { fehler: e.message }, status, cors);
    }
  },
  async scheduled(ev, env, ctx){
    ctx.waitUntil(autoFreigabeLauf(env).then(r => console.log('auto-freigabe', JSON.stringify(r))));
    /* stuendlich: Vorrat an vorgewaermten Reservevarianten pruefen und auffuellen */
    ctx.waitUntil(vorratAuffuellen(env).then(r => console.log('vorrat', JSON.stringify(r))).catch(e => console.error('vorrat', e.message)));
    /* einmal nachts: verwaiste Konfigurator-Varianten (nie bestellt, seit VARIANTEN_TAGE unveraendert) loeschen */
    if(new Date(ev.scheduledTime || Date.now()).getUTCHours() === 2) ctx.waitUntil(variantenAufraeumen(env).then(r => console.log('varianten', JSON.stringify(r))).catch(e => console.error('varianten', e.message)));
  }
};

/* ── Webhook: bezahlte Bestellung ─────────────────────────────────────────── */
async function webhookOrders(req, env, ctx){
  const roh = await req.arrayBuffer();
  const ok = await SH.webhookHmacOk(env, roh, req.headers.get('X-Shopify-Hmac-Sha256'));
  if(!ok) return json({ fehler:'HMAC ungueltig' }, 401);
  let order;
  try{ order = JSON.parse(new TextDecoder().decode(roh)); }catch(e){ return json({ fehler:'kein JSON' }, 400); }
  const topic = req.headers.get('X-Shopify-Topic') || '';
  const best = SH.normBestellung(order);
  const hatKonfig = best.positionen.some(p => p.attribute.some(a => a.key === '_kfg_konfig_1'));
  if(!hatKonfig) return json({ ok:true, uebersprungen:'keine Konfigurator-Position', topic });
  // schnell antworten, Arbeit im Hintergrund — Shopify wartet nur 5 s
  ctx.waitUntil(bestellungVerarbeiten(best, env).then(a => console.log('zeichnungen', best.name, a.status||a.grund, (a.protokoll||[]).join(' | '))).catch(e => console.error('zeichnungen', best.name, e.message)));
  return json({ ok:true, angenommen: best.name, topic });
}

/* ── Dateien und Freigabe ─────────────────────────────────────────────────── */
function sprachAusHeader(req){
  const h = (req.headers.get('Accept-Language')||'').toLowerCase();
  return h.startsWith('pl') ? 'pl' : h.startsWith('en') ? 'en' : 'de';
}
/* Gleiche Antwort fuer "gibt es nicht", "abgelaufen" und "darf dieser Link nicht":
   wer einen Link raet, erfaehrt nicht, ob er nah dran war. */
const NICHT = () => new Response('nicht gefunden', { status:404, headers:{ 'Cache-Control':'no-store', 'X-Robots-Tag':'noindex' } });
async function datei(env, token, name){
  const r = await auftragMitRolle(env, token);
  if(!r) return NICHT();
  const d = await dateiLaden(env, r.auftrag, name, r.rolle);
  if(!d) return NICHT();
  const ext = name.split('.').pop();
  return new Response(d, { headers:{ 'Content-Type': TYP[ext] || 'application/octet-stream', 'Content-Disposition': `${ext==='dxf' ? 'attachment' : 'inline'}; filename="${name}"`, 'Cache-Control': ext === 'png' ? 'private, max-age=86400' : 'private, max-age=300', 'Referrer-Policy':'no-referrer', 'X-Robots-Tag':'noindex' } });
}
/* Interne Uebersicht: Status, Protokoll, alle Dateien — nur mit dem internen Token */
async function internSeite(env, token){
  const r = await auftragMitRolle(env, token);
  if(!r || r.rolle !== 'intern') return NICHT();
  const a = r.auftrag, urls = urlsFuer(env, a);
  const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const pos = a.positionen.map(p => `<div class="k"><h2>Position ${p.idx}: ${esc(p.titel)}</h2><p class="hint" style="margin:0 0 10px">${esc(p.kurz||'')}</p>
<img class="z" src="${urls.intern(p.dateien.png || p.dateien.svg.replace(/\.svg$/,'.png'))}" alt="" loading="lazy">
<p class="hint"><a class="l" href="${urls.intern(p.dateien.kunde_pdf)}">Kundenzeichnung (PDF)</a> · <a class="l" href="${urls.intern(p.dateien.werkstatt_pdf)}">Werkstatt PL + Kontrollkarte (PDF)</a> · <a class="l" href="${urls.intern(p.dateien.dxf)}">DXF</a> · <a class="l" href="${urls.intern(p.dateien.svg)}">SVG</a></p></div>`).join('');
  const st = { offen:'offen — Freigabe des Kunden ausstehend', freigegeben:'vom Kunden bestätigt', auto:'automatisch freigegeben (Frist abgelaufen)', aenderung:'ÄNDERUNGSWUNSCH — Fertigung stoppen' }[a.status] || a.status;
  const body = `<h1>Auftrag ${esc(a.name)} · intern</h1><p class="m">${esc(a.kunde)} · ${esc(a.email)} · Sprache ${esc(a.sprache)}${a.test ? ' · <b>TESTBESTELLUNG</b>' : ''}</p>
<div class="k ${a.status==='aenderung' ? 'warn' : a.status==='offen' ? '' : 'ok'}"><b>Status:</b> ${esc(st)}${a.status==='offen' ? ` · Frist ${esc(fristText(a.frist,'de'))}` : ''}${a.freigabe && a.freigabe.name ? ` · ${esc(a.freigabe.name)} ${esc(a.freigabe.zeit||'')}` : ''}
${a.aenderung ? `<p style="margin:10px 0 0"><b>Änderungswunsch:</b><br>${esc(a.aenderung.text).replace(/\n/g,'<br>')}</p>` : ''}
<p class="hint"><a class="l" href="${urls.shopify}">Bestellung in Shopify</a> · <a class="l" href="${urls.freigabe}">Freigabe-Seite des Kunden</a></p></div>
${pos}
<div class="k"><h2>Protokoll</h2><p class="hint" style="margin:0">${(a.protokoll||[]).map(esc).join('<br>')}</p></div>
<p class="hint">Dieser Link ist intern (shop@, BaseLinker). Der Kunde bekommt nur seine eigene Zeichnung.</p>`;
  return new Response(seiteHtml(`Intern · ${a.name}`, body), { headers:{ 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Robots-Tag':'noindex' } });
}
async function freigabe(req, env, token, url){
  const r = await auftragMitRolle(env, token);
  const base = String(env.PUBLIC_URL||'').replace(/\/$/,'');
  const seite = (auftrag, opt) => new Response(freigabeSeite(auftrag, opt.svgs||[], { ...opt, base }), { headers:{ 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Robots-Tag':'noindex' } });
  /* Die Freigabe (Bestaetigen / Aenderung) ist Sache des Kunden — der interne Link zeigt die Uebersicht */
  if(r && r.rolle === 'intern') return Response.redirect(`${base}/i/${token}`, 302);
  const a = r ? r.auftrag : null;
  if(!a){
    const st = await tokenStatus(env, token);
    const spr = ['de','pl','en'].includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : sprachAusHeader(req);
    return seite(null, { sprache: spr, wartet: st === 'draft' });
  }
  const svgs = [];
  for(const p of a.positionen){ const d = await dateiLaden(env, a, p.dateien.svg, 'kunde'); svgs.push(d ? new TextDecoder().decode(d) : ''); }
  if(req.method === 'POST'){
    const f = await req.formData().catch(()=>null);
    const akt = f && f.get('a');
    if(a.status !== 'offen' || !['ok','aenderung'].includes(akt)) return seite(a, { svgs, fristText: fristText(a.frist, a.sprache) });
    const neu = await freigabeSetzen(env, a, akt, { name: f.get('name')||'', text: f.get('text')||'' });
    return seite(neu, { svgs, gerade: akt });
  }
  return seite(a, { svgs, a: url.searchParams.get('a')||'', fristText: fristText(a.frist, a.sprache) });
}

/* Grobe Bremse je IP und Minute ueber KV (eventual consistent — reicht gegen
   Skripte, die Draft Orders im Sekundentakt anlegen). Ohne KV: durchlassen. */
async function rateOk(req, env, was, limit){
  const KV = env.ZEICHNUNGEN; if(!KV) return true;
  const ip = req.headers.get('CF-Connecting-IP') || 'x';
  const key = `rl:${was}:${ip}:${Math.floor(Date.now()/60000)}`;
  const n = +(await KV.get(key)) || 0;
  if(n >= limit) return false;
  await KV.put(key, String(n+1), { expirationTtl: 120 });
  return true;
}
function corsHeaders(origin, env){
  const erlaubt = String(env.ALLOWED_ORIGINS || '').split(',').map(s=>s.trim()).filter(Boolean);
  const h = { 'Access-Control-Allow-Methods':'POST, OPTIONS', 'Access-Control-Allow-Headers':'Content-Type', 'Access-Control-Max-Age':'86400', 'Vary':'Origin' };
  if(erlaubt.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
function json(obj, status, headers){ return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type':'application/json; charset=utf-8', ...headers } }); }

/* ── Daten: Matrix und Kurven aus demselben Commit wie das Skript ─────────── */
let _daten = null;
async function ladeDaten(body, env, ctx){
  if(_daten) return _daten;
  const matrix = PRODUKTMATRIX, kurven = PREISKURVEN;
  const SHOP = {};
  for(const k in (matrix.produkte||{})){ const v = matrix.produkte[k];
    if(v.eur) SHOP[k] = [Math.round(v.eur*100)/100, String(v.variantId||'').split('/').pop(), v.sku, v.pln ? Math.round(v.pln*100)/100 : null]; }
  const stand = (matrix._meta && (matrix._meta.stand || matrix._meta.erzeugt)) || '';
  _daten = { SHOP, KURVEN: kurven.kurven || {}, base: `bundle ${API_VERSION}${stand ? ' · ' + stand : ''}` };
  return _daten;
}

/* ── Konfiguration pruefen und Preis nachrechnen ──────────────────────────── */
function pruefeKonfig(S){
  if(!S || typeof S !== 'object') throw fehler('Konfiguration fehlt', 400);
  if(!MATERIAL[S.mat]) throw fehler('Material unbekannt', 400);
  if(!['rect','round','lform','bauch'].includes(S.form)) throw fehler('Form unbekannt', 400);
  const num = (v,min,max)=>{ const n=+v; if(!isFinite(n)||n<min||n>max) throw fehler('Maß außerhalb des Bereichs', 400); return n; };
  if(S.form==='rect'){ S.L=num(S.L,20,300); S.B=num(S.B,20,300); }
  if(S.form==='round'){ S.D=num(S.D,20,160); }
  if(S.form==='lform'){ S.lf=S.lf||{}; S.lf.L=num(S.lf.L,20,300); S.lf.B=num(S.lf.B,20,300); S.lf.aw=num(S.lf.aw,1,S.lf.L-1); S.lf.ah=num(S.lf.ah,1,S.lf.B-1); }
  if(S.form==='lform'){ delete S.lf.sb; S.lf.winkel = S.lf.winkel == null ? 120 : num(S.lf.winkel, 91, 179); S.lf.schnitt = S.lf.schnitt==='schraeg' ? 'schraeg' : 'gerade'; S.lf.ri = S.lf.schnitt==='schraeg' ? 0 : Math.max(0, Math.min(3000, Math.round(+S.lf.ri||0)));   /* Innenradius nach Wunsch, mm (Kern 1.26.0) */ if(S.lf.pos!=null && !['hr','hl','vr','vl'].includes(S.lf.pos)) S.lf.pos=null; }
  /* Bauchausschnitt (v1.19.0 Trapez, v1.20.0 auch als Welle): sechs Masse, zwei
     Winkel, Schnittart und die sechs Eckradien. Die Preisrechnung selbst kommt
     wortgleich aus dem Konfigurator (preis-kern.js), hier wird nur geklemmt. */
  if(S.form==='bauch'){
    S.bs = S.bs || {};
    S.bs.L = num(S.bs.L, 20, 400);  S.bs.BR = num(S.bs.BR, 20, 400);
    S.bs.a = num(S.bs.a, 0, 400);   S.bs.b  = num(S.bs.b, 0, 400);
    S.bs.c = num(S.bs.c == null ? 10 : S.bs.c, 1, 400);
    S.bs.t = num(S.bs.t, 0.1, 400);
    S.bs.w1 = num(S.bs.w1 == null ? 135 : S.bs.w1, 90, 179);
    S.bs.w2 = num(S.bs.w2 == null ? 135 : S.bs.w2, 90, 179);
    S.bs.mittig = !!S.bs.mittig;
    S.bs.treiber = S.bs.treiber === 't' ? 't' : 'b';
    S.bs.art = S.bs.art === 'welle' ? 'welle' : 'trapez';
    if(!Array.isArray(S.bsR) || S.bsR.length !== 6) S.bsR = [0,0,0,0,0,0];
    S.bsR = S.bsR.map((v)=>num(v == null ? 0 : v, 0, 300));
  }
  /* Bearbeitungen: nur bekannte Typen und Vorlagen, alle Zahlen endlich, nicht negativ,
     im Plattenmass — sonst liessen sich ueber negative Masse Preise druecken. */
  if(!Array.isArray(S.cuts)) S.cuts=[];
  if(S.cuts.length>20) throw fehler('zu viele Bearbeitungen', 400);
  const PRESET_OK = ['kabel','kabel80','armatur','usb','spuele','induktion','maschine'];
  const z = (v, max=400) => { const x=+v; if(!isFinite(x)||x<0||x>max) throw fehler('Bearbeitung außerhalb des Bereichs', 400); return x; };
  S.cuts = S.cuts.map(c => {
    if(!c || typeof c!=='object' || !['r','c','p','k'].includes(c.t)) throw fehler('Bearbeitung unbekannt', 400);
    const o = { t:c.t, cx:z(c.cx), cy:z(c.cy) };
    if(c.preset!=null){ if(!PRESET_OK.includes(c.preset)) throw fehler('Vorlage unbekannt', 400); o.preset=c.preset; }
    if(c.t==='c'){ o.d=z(c.d); o.w=o.h=o.d; }
    else if(c.t==='r'){ o.w=z(c.w); o.h=z(c.h); if(c.r!=null) o.r=z(c.r,100); }
    else if(c.t==='p'){ if(!Array.isArray(c.pts)||c.pts.length<3||c.pts.length>60) throw fehler('Kontur ungültig', 400);
      o.pts=c.pts.map(pt=>{ if(!Array.isArray(pt)||pt.length<2) throw fehler('Kontur ungültig', 400); const a=+pt[0], b=+pt[1]; if(!isFinite(a)||!isFinite(b)||Math.abs(a)>400||Math.abs(b)>400) throw fehler('Kontur ungültig', 400); return [a,b]; });
      if(c.r!=null) o.r=z(c.r,100); if(c.w!=null) o.w=z(c.w); if(c.h!=null) o.h=z(c.h); }
    else { o.w=z(c.w,300); o.dp=z(c.dp,40); o.len=z(c.len); o.dir=c.dir==='quer'?'quer':'laengs'; o.seite=c.seite==='oben'?'oben':'unten'; o.enden=['zu','a','e','ae'].includes(c.enden)?c.enden:'zu';   /* wie KANAL_ENDEN im Konfigurator (08.09.: vorher falsche Schluessel → 409 bei jedem Kanal mit Kantenanschluss) */ }
    return o;
  });
  S.extras = Object.assign({bohr:false,custom:false,lack:false}, S.extras||{});
  S.extras.bohr=!!S.extras.bohr; S.extras.lack=!!S.extras.lack;
  if(S.extras.custom) throw fehler('Eigene Skizze geht nur als Anfrage', 400);
  const EDGE_OK = ['abs','nicht','f45','fase','halbrund','roh','rund','schweiz'];
  if(!Array.isArray(S.edges)||S.edges.length!==4||!S.edges.every(e=>EDGE_OK.includes(e))) S.edges=['abs','abs','abs','abs'];
  /* Schweizer Kante: nur Compact, nur umlaufend, nur Rechteck und Rund (wie normEdges im Kern) */
  if(S.edges.includes('schweiz') && !(S.mat==='compact' && (S.form==='rect'||S.form==='round') && S.edges.every(e=>e==='schweiz')))
    throw fehler('Schweizer Kante nur umlaufend bei Compact-Rechteck oder -Rund', 400);
  const rad = (a,n) => Array.isArray(a)&&a.length===n ? a.map(v=>{ const x=Math.round(+v||0); return isFinite(x)&&x>=0&&x<=300 ? x : 0; }) : new Array(n).fill(0);
  S.cornerR = rad(S.cornerR,4); S.lfR = rad(S.lfR,5);
  S.edgeR = [3,6,9].includes(+S.edgeR) ? +S.edgeR : 3;
  S.mpxSurface = S.mpxSurface==='hpl' ? 'hpl' : 'natur';
  S.hplBeide = S.mat==='mpx' && S.mpxSurface==='hpl' && !!S.hplBeide;   /* HPL auf beiden Seiten (Kern 1.27.0) */
  S.absColor = String(S.absColor||'dekor').slice(0,20);
  S.dekor = String(S.dekor||'').slice(0,40); S.thick = String(S.thick||'').slice(0,4);
  if(!['none','laser','sticker'].includes(S.massband)) S.massband='none';
  S.massbandNull = S.massbandNull==='rechts' ? 'rechts' : 'links';
  if(!['48x18.1','52x18.1','61.7x18.1','auto'].includes(S.maschineMass)) S.maschineMass='52x18.1';
  S.machine = String(S.machine||'').replace(/[\r\n]+/g,' ').slice(0,120);
  return S;
}

/* Fertigungsgrenzen je Material (RULES aus dem Kern, wie validate() im Konfigurator):
   der Browser sperrt die Anzeige, aber nicht den Klick — hier die verbindliche Pruefung. */
function pruefeFertigungsmasse(S, K){
  const r = K.rules() || {}, bad = (was) => { throw fehler(`Maß außerhalb des Fertigungsbereichs (${was})`, 400); };
  if(S.form==='round'){ if(!(S.D>=20 && S.D<=r.maxD)) bad(`Ø 20–${r.maxD} cm`); return; }
  const L = S.form==='lform' ? S.lf.L : S.form==='bauch' ? S.bs.L : S.L,
        B = S.form==='lform' ? S.lf.B : S.form==='bauch' ? S.bs.BR : S.B;
  if(!(L>=20 && L<=r.maxL)) bad(`Länge 20–${r.maxL} cm`);
  if(!(B>=20 && B<=r.maxB)) bad(`Breite 20–${r.maxB} cm`);
  /* Holzplatten (11.12.2026): nur eine Seite über maxKurz, egal welche. */
  if(r.maxKurz && Math.min(L,B)>r.maxKurz) bad(`eine Seite bis ${r.maxL} cm, die andere höchstens ${r.maxKurz} cm`);
  if(S.form==='lform'){
    if(!(S.lf.aw>=10 && S.lf.aw<=Math.max(10, L-10))) bad('Ausklinkung Breite');
    if(!(S.lf.ah>=10 && S.lf.ah<=Math.max(10, B-10))) bad('Ausklinkung Tiefe');
    if(K.lfInnenMax && S.lf.ri > K.lfInnenMax()) bad(`Innenradius höchstens ${K.lfInnenMax()} mm`);
  }
  /* Bauchausschnitt: dieselben Grenzen wie validate() im Konfigurator. Gerechnet
     wird mit der abgeleiteten Geometrie, nicht mit den Rohfeldern — beim Trapez
     folgt B oder die Tiefe aus den anderen Massen. */
  if(S.form==='bauch'){
    const g = K.bsGeo();
    if(!(g.t>=1 && g.t<=B-10)) bad(`Tiefe 1–${Math.max(1,B-10)} cm — hinter dem Ausschnitt bleiben 10 cm`);
    if(S.bs.art==='welle'){
      if(!(g.a>=0 && g.b>=0)) bad('A und B dürfen nicht negativ sein');
      if(!(g.oeffnung>=20)) bad('Mulde mindestens 20 cm');
    } else {
      if(!(g.c>=10 && g.c<=L-4)) bad('C 10 cm bis Länge − 4 cm');
      if(!(g.a>=1)) bad('A wird zu klein');
      if(!(g.b>=1)) bad('B wird zu klein');
    }
  }
}

export async function checkout(body, env, ctx){
  const S = pruefeKonfig(JSON.parse(JSON.stringify(body.konfig||null)));
  const kanal = body.kanal === 'pln' ? 'pln' : 'eur';
  const sprache = ['de','pl','en'].includes(body.sprache) ? body.sprache : 'de';
  const { SHOP, KURVEN, base } = await ladeDaten(body, env, ctx);
  const K = preisKern(S, SHOP, KURVEN, kanal==='pln' ? 'pl' : 'de');
  pruefeFertigungsmasse(S, K);
  const c = K.calc();
  if(c.quelle==='offen' || !(c.total>0)) throw fehler('Für diese Konfiguration gibt es keinen festen Preis', 409, c);
  if(K.needsOffer()) throw fehler('Eigene Skizze geht nur als Anfrage', 409);
  const clientPreis = body.preis == null || body.preis === '' ? NaN : +body.preis;   /* fehlt → nur Server rechnet */
  if(isFinite(clientPreis) && Math.abs(clientPreis - c.total) > 0.011)
    throw fehler(`Preis weicht ab: Konfigurator ${clientPreis}, Server ${c.total}`, 409, { server:c, client:clientPreis });
  const waehrung = kanal==='pln' ? 'PLN' : 'EUR';

  /* Freigabe-Link schon jetzt festlegen: er steht als sichtbare Zeile an der Position
     und damit in Shopifys eigener Bestellbestaetigung — auch ohne unsere Mail. */
  const token = zufallToken();
  const freigabeUrl = env.PUBLIC_URL ? `${String(env.PUBLIC_URL).replace(/\/$/,'')}/freigabe/${token}` : '';
  const titel = titelFuer(S, K, c);
  const attribute = attributeFuer(S, K, c, Object.assign({}, body, { __env: env, __freigabeUrl: freigabeUrl }), waehrung);
  const gewicht = Math.max(1, Math.round(K.areaM2() * (+S.thick||25) * (DICHTE[S.mat]||0.0007) * 1000 * 10) / 10);   /* kg, 1 Nachkommastelle */
  const versand = versandZeile(S, K, gewicht, kanal, env);

  /* Seit 07.09. ist /checkout nur noch der Rueckfall hinter /warenkorb (Sofortkauf ueber
     den Storefront-Warenkorb). Die 32 Basisvarianten sind seither gesperrt (nicht
     kaufbar), darum hier eine individuelle Position ohne Variante — Bild gibt es auf
     diesem Weg nicht, dafuer funktioniert er ohne write_products. */
  const variantId = null;
  const positionVariante = variantId ? {
    variantId,
    quantity: 1,
    priceOverride: { amount: c.total.toFixed(2), currencyCode: waehrung },
    customAttributes: [...attribute, { key:'_kfg_titel', value: titel }],
  } : null;
  /* Auch die Rueckfall-Position bekommt den festen ERP-Schluessel, damit BaseLinker
     sie ueber die SKU zuordnen kann (ein EAN laesst sich an einer eigenen Position
     nicht setzen — er steht als Eigenschaft _kfg_ean dabei). */
  const erpEigen = erpSchluessel(S, variantenSchluessel(S));
  if(erpEigen){ attribute.push({ key:'_kfg_sku', value: erpEigen.sku }); if(erpEigen.ean) attribute.push({ key:'_kfg_ean', value: erpEigen.ean }); }
  const positionEigen = {
    title: titel,
    quantity: 1,
    originalUnitPriceWithCurrency: { amount: c.total.toFixed(2), currencyCode: waehrung },
    requiresShipping: true,
    taxable: true,
    weight: { unit: 'KILOGRAMS', value: gewicht },
    ...(erpEigen ? { sku: erpEigen.sku } : {}),
    customAttributes: attribute,
  };
  const input = {
    lineItems: [positionVariante || positionEigen],
    presentmentCurrencyCode: waehrung,
    shippingLine: versand,
    tags: ['konfigurator', `kfg-${versionSauber(body.version)}`, `sprache-${sprache}`],
    note: `Konfigurator-Bestellung · ${konfigUrl(body.url)}`,
    customAttributes: [
      { key:'_kfg_config_url', value: konfigUrl(body.url) },
      { key:'_kfg_version', value: versionSauber(body.version) },
      { key:'_kfg_sprache', value: sprache },
      { key:'_kfg_daten', value: base },
      ...(freigabeUrl ? [{ key:'_kfg_token', value: token }] : []),
    ],
    useCustomerDefaultAddress: false,
  };
  let draft;
  try{ draft = await draftOrderAnlegen(input, env); }
  catch(e){
    /* Variante geloescht, Produkt umgebaut, API-Feld unbekannt: lieber ohne Bild als gar nicht */
    if(!positionVariante) throw e;
    console.warn('Basisvariante abgelehnt, individuelle Position:', e.message, JSON.stringify(e.detail||'').slice(0,300));
    draft = await draftOrderAnlegen(Object.assign({}, input, { lineItems: [positionEigen] }), env);
  }
  /* Merker, damit /freigabe/<token> vor der Zahlung "wird erstellt" zeigt statt "ungueltig" */
  if(freigabeUrl && env.ZEICHNUNGEN){
    const merk = env.ZEICHNUNGEN.put(`token:${token}`, `draft:${draft.id}`, { expirationTtl: 30*86400 }).catch(()=>{});
    if(ctx && ctx.waitUntil) ctx.waitUntil(merk); else await merk;
  }
  return { checkoutUrl: draft.invoiceUrl, draftOrderId: draft.id, preis: c.total, waehrung };
}

/* ── Warenkorb-Weg (Senior 07.09.): "In den Warenkorb" + "Sofortkauf" wie auf der PDP ──
   Je Konfiguration eine eigene Variante mit echtem Preis. Der Preis kommt aus dem Kern
   (beide Waehrungen), nie aus dem Browser; die Konfiguration liegt zusaetzlich im KV
   (kfg:<token>) — die Zeichnungs-Pipeline nimmt sie von dort, nicht aus den Attributen
   der Bestellposition, die der Browser theoretisch veraendern koennte. */
export async function warenkorb(body, env, ctx, ip){
  const S = pruefeKonfig(JSON.parse(JSON.stringify(body.konfig||null)));
  const kanal = body.kanal === 'pln' ? 'pln' : 'eur';
  const sprache = ['de','pl','en'].includes(body.sprache) ? body.sprache : 'de';
  const { SHOP, KURVEN, base } = await ladeDaten(body, env, ctx);
  const Kde = preisKern(S, SHOP, KURVEN, 'de'), Kpl = preisKern(S, SHOP, KURVEN, 'pl');
  pruefeFertigungsmasse(S, Kde);
  const cde = Kde.calc(), cpl = Kpl.calc();
  const K = kanal === 'pln' ? Kpl : Kde, c = kanal === 'pln' ? cpl : cde;
  if(c.quelle==='offen' || !(c.total>0) || !(cde.total>0) || !(cpl.total>0)) throw fehler('Für diese Konfiguration gibt es keinen festen Preis', 409, c);
  if(K.needsOffer()) throw fehler('Eigene Skizze geht nur als Anfrage', 409);
  const clientPreis = body.preis == null || body.preis === '' ? NaN : +body.preis;   /* fehlt → nur Server rechnet */
  if(isFinite(clientPreis) && Math.abs(clientPreis - c.total) > 0.011)
    throw fehler(`Preis weicht ab: Konfigurator ${clientPreis}, Server ${c.total}`, 409, { server:c, client:clientPreis });
  const waehrung = kanal==='pln' ? 'PLN' : 'EUR';
  /* Lagerartikel: die echte Shop-Variante, keine eigene — aber NUR ohne jede Bearbeitung
     (wie nurLager() im Konfigurator). Vorher reichte die Lagergroesse: Buche 120x60 + 4 Ecken
     landete als 69,90-Variante ohne Eckeninfo im Warenkorb (Review 08.09., A2). */
  const hit = K.shopHit();
  if(hit && hit[1] && K.isStandard() && Math.abs(c.total - c.basis) < 0.005)
    return { lager:true, variantId: `gid://shopify/ProductVariant/${hit[1]}`, sku: hit[2], titel: titelFuer(S, K, c), preis: c.total, waehrung };

  const token = zufallToken();
  const freigabeUrl = env.PUBLIC_URL ? `${String(env.PUBLIC_URL).replace(/\/$/,'')}/freigabe/${token}` : '';
  const titel = titelFuer(S, K, c);
  const attribute = attributeFuer(S, K, c, Object.assign({}, body, { __env: env, __freigabeUrl: freigabeUrl }), waehrung);
  attribute.push({ key:'_kfg_titel', value: titel }, { key:'_kfg_token', value: token }, { key:'_kfg_sprache', value: sprache },
    { key:'_kfg_version', value: versionSauber(body.version) }, { key:'_kfg_daten', value: base });
  const gewicht = Math.max(1, Math.round(K.areaM2() * (+S.thick||25) * (DICHTE[S.mat]||0.0007) * 1000 * 10) / 10);
  const meta = VARIANTEN._meta || {};
  const schluessel = variantenSchluessel(S);
  const d = K.dims();
  const mass = S.form==='round' ? `Ø ${S.D} cm` : S.form==='lform' ? `L-Form ${S.lf.L} × ${S.lf.B} cm`
    : S.form==='bauch' ? `Bauchausschnitt ${S.bs.L} × ${S.bs.BR} cm` : `${d.w} × ${d.h} cm`;
  const optionWert = `${MATERIAL[S.mat]}${S.mat==='mpx'&&S.mpxSurface==='hpl'?(S.hplBeide?' + HPL beidseitig':' + HPL'):''} · ${c.dekorName} · ${c.thickName} · ${mass} · #${token.replace(/[^A-Za-z0-9]/g,'').slice(0,4)}`.slice(0, 250);
  /* Fester ERP-Schluessel (Maks, 21.09.): Subiekt erkennt Artikel nur an EAN oder
     Symbol (max. 20 Zeichen). KFG-<token> war je Klick anders — kein Mapping, kein
     Import. Jetzt tragen alle Platten eines Materials/Dekors/einer Staerke dieselbe
     SKU und denselben EAN; was daran individuell ist, steht in den Eigenschaften. */
  const erp = erpSchluessel(S, schluessel);
  const sku = erp ? erp.sku : `KFG-${token}`;
  if(erp){ attribute.push({ key:'_kfg_sku', value: erp.sku }); if(erp.ean) attribute.push({ key:'_kfg_ean', value: erp.ean }); }
  const daten = { produktId: meta.produkt, optionName: meta.option || 'Ausführung', optionWert, preisPln: cpl.total, sku, barcode: erp && erp.ean || null, gewichtKg: gewicht, mediaId: (VARIANTEN.medien||{})[schluessel] || null };
  /* Zuerst eine vorgewaermte Reserve umschreiben (sofort kaufbar, ~1 s). Erst wenn der
     Vorrat leer ist, eine Variante frisch anlegen — die braucht dann 8–14 s, bis der
     Warenkorb sie annimmt (Details bei RESERVE_SKU in shopify.js). */
  let variante = null, ausVorrat = false;
  const reserven = await SH.reservenAuflisten(env, meta.produkt).catch(()=>[]);
  for(let i = 0; i < 3 && reserven.length && !variante; i++){
    const r = reserven.splice(Math.floor(Math.random()*reserven.length), 1)[0];
    try{ variante = await SH.reserveUmschreiben(env, Object.assign({ variantId: r.id }, daten)); ausVorrat = true; }
    catch(e){ console.warn('reserve', r.id, e.message); }
  }
  if(!variante) variante = await SH.varianteAnlegen(env, daten);
  const land = kanal==='pln' ? 'PL' : 'DE';
  let cart, probeOhne = false;
  try{
    await SH.festpreisSetzen(env, meta.preisliste_eur, variante.id, cde.total, 'EUR');
    /* Ohne das Versandprofil ginge die Massplatte versandkostenfrei raus — dann lieber kein Warenkorb (Rueckfall: Sofortkauf per Draft Order).
       Reserven haben das Profil schon seit dem Anlegen. */
    /* Ab 150 cm laengster Seite ins Profil "Massanfertigung gross" (49,99) — auch eine
       Reserve, die noch im Pauschal-Profil steckt; Shopify haengt die Variante um. */
    /* 120 bis 149 cm ins Profil "Massanfertigung 120 bis 149 cm": DE/PL wie pauschal,
       Oesterreich 69,90 EUR (seit 11.12.2026, vorher 250). */
    const gross = istGross(S, K, env) && meta.versandprofil_gross;
    const mittel = !gross && istMittel(S, K) && meta.versandprofil_mittel;
    if(gross) await SH.versandprofilZuordnen(env, meta.versandprofil_gross, [variante.id]);
    else if(mittel) await SH.versandprofilZuordnen(env, meta.versandprofil_mittel, [variante.id]);
    else if(!ausVorrat) await SH.versandprofilZuordnen(env, meta.versandprofil, [variante.id]);
    /* Probe (und beim Sofortkauf gleich der echte Warenkorb): erst zurueckmelden, wenn das
       Warenkorb-Backend die Variante mit Menge 1 annimmt — sonst legt Shopyflow sie im Browser mit Menge 0 ab */
    try{ cart = await SH.storefrontWarenkorb(env, { variantId: variante.id, attribute, land, sprache, maxMs: ausVorrat ? 6000 : 15000, ip,
      /* Reserve ohne Sofortkauf: bei Drosselung nicht warten — der Klick dauerte sonst 8 s (Sascha 09.12.) */
      nachfassen: ausVorrat && !body.sofort ? 0 : 2 }); }
    catch(e){
      /* Storefront drosselt den Worker (09.12.2026, "Throttled"): die Probe faellt aus, die Variante
         selbst ist in Ordnung. Eine umgeschriebene Reserve ist nach ~1 s kaufbar, und den echten
         Warenkorb legt der Browser des Kunden an (Shopyflow, eigene IP). Darum hier weiter statt
         Abbruch. Nicht beim Sofortkauf (der braucht die checkoutUrl aus genau diesem Warenkorb)
         und nicht bei einer frisch angelegten Variante (8–14 s nicht kaufbar). */
      if(e.gedrosselt && ausVorrat && !body.sofort){ cart = null; probeOhne = true; console.warn('probe uebersprungen', e.message); await new Promise(f => setTimeout(f, 300)); }
      else throw e;
    }
    /* Nachkontrolle: hat ein gleichzeitiger Klick dieselbe Reserve erwischt, traegt sie jetzt eine andere SKU */
    if(ausVorrat && !(await SH.varianteNameStimmt(env, variante.id, optionWert))) throw Object.assign(fehler('Reserve gleichzeitig vergeben', 409), { fremd: true });
  }catch(e){
    /* Aufraeumen — ausser die Variante gehoert inzwischen dem anderen Klick */
    if(!e.fremd){ try{ await SH.variantenLoeschen(env, meta.produkt, [variante.id]); }catch(_){} }
    /* Jeder Fehlschlag kostet eine Reserve — ohne Nachfuellen laeuft der Vorrat leer, und der
       naechste Klick legt frisch an (langsam, viele Proben, noch mehr Drosselung). */
    if(ctx && ctx.waitUntil) ctx.waitUntil(vorratAuffuellen(env).catch(()=>{}));
    throw e;
  }
  const merk = [];
  if(env.ZEICHNUNGEN){
    const tage = 60;
    merk.push(Promise.all([
      env.ZEICHNUNGEN.put(`kfg:${token}`, JSON.stringify({ S, preis:{ eur: cde.total, pln: cpl.total }, variantId: variante.id, titel, kanal, sprache, version: versionSauber(body.version), erstellt: new Date().toISOString() }), { expirationTtl: tage*86400 }),
      env.ZEICHNUNGEN.put(`token:${token}`, `cart:${variante.id}`, { expirationTtl: tage*86400 }),
    ]).catch(()=>{}));
  }
  /* Vorrat im Hintergrund nachfuellen, damit der naechste Klick wieder eine warme Reserve findet */
  merk.push(vorratAuffuellen(env).catch(e => console.warn('vorrat', e.message)));
  if(ctx && ctx.waitUntil) merk.forEach(p => ctx.waitUntil(p)); else await Promise.all(merk);
  const out = { variantId: variante.id, token, titel, preis: c.total, waehrung, attribute, freigabeUrl, vorrat: ausVorrat };
  if(body.sofort) out.checkoutUrl = cart.checkoutUrl;
  if(probeOhne) out.probe = false;
  return out;
}
/* Vorrat an Reserven auffuellen (Ziel VORRAT, Standard 12): nach jedem Klick im Hintergrund,
   stuendlich im Cron und von Hand ueber GET /vorrat?key= */
export async function vorratAuffuellen(env){
  const meta = VARIANTEN._meta || {};
  const ziel = Math.max(0, Math.min(40, +(env.VORRAT || 12)));
  const vorhanden = await SH.reservenAuflisten(env, meta.produkt);
  const fehlt = ziel - vorhanden.length;
  if(fehlt <= 0) return { vorrat: vorhanden.length, ziel, angelegt: 0 };
  const ids = await SH.reservenAnlegen(env, { produktId: meta.produkt, optionName: meta.option || 'Ausführung', anzahl: fehlt, versandprofil: meta.versandprofil });
  return { vorrat: vorhanden.length + ids.length, ziel, angelegt: ids.length };
}
/** Fester Schluessel aus sku-katalog.json — null, wenn die Kombination dort fehlt (dann KFG-<token>). */
function erpSchluessel(S, schluessel){
  const e = SKU_KATALOG[`${schluessel}|${S.thick}`];
  if(!e || !e.sku) return null;
  return { sku: String(e.sku).slice(0, 20), ean: /^\d{8,14}$/.test(String(e.ean||'')) ? String(e.ean) : '' };
}
function variantenSchluessel(S){
  const mat = S.mat === 'mpx' ? (S.mpxSurface === 'hpl' ? 'mpx_hpl' : 'mpx') : S.mat;
  const dekor = S.mat === 'mpx' && S.mpxSurface !== 'hpl' ? 'sperrholz-natur' : S.dekor;
  return `${mat}|${dekor}`;
}
/* Nachts: Konfigurator-Varianten, die seit VARIANTEN_TAGE nicht mehr angefasst wurden, loeschen
   (updatedAt, nicht createdAt — eine Reserve wird erst beim Klick zur Konfiguration). Reserven
   bleiben. Bestellte Positionen behalten ihre Daten in der Bestellung; die Konfiguration liegt im KV. */
export async function variantenAufraeumen(env){
  const meta = VARIANTEN._meta || {};
  const tage = +(env.VARIANTEN_TAGE || 45);
  const alle = await SH.konfigVariantenAuflisten(env, meta.produkt, 250, Object.entries(VARIANTEN).filter(([k]) => k.includes('|')).map(([, id]) => id));
  const grenze = Date.now() - tage*86400e3;
  const alt = alle.filter(v => new Date(v.updatedAt || v.createdAt).getTime() < grenze).map(v => v.id);
  const n = await SH.variantenLoeschen(env, meta.produkt, alt);
  return { geprueft: alle.length, geloescht: n, tage };
}

/* Basisvariante fuer Material + Dekor (src/varianten.json) — seit 07.09. gesperrt und
   nur noch als Nachschlagewerk fuer die Dekorfotos in Gebrauch. */
export function basisVariante(S){
  const id = VARIANTEN[variantenSchluessel(S)];
  return typeof id === 'string' && /^gid:\/\/shopify\/ProductVariant\/\d+$/.test(id) ? id : null;
}

/* Nur Links auf die eigenen Seiten landen in Notiz und Attributen — der Browser
   koennte sonst beliebige Adressen in den Shopify-Auftrag schreiben. */
function konfigUrl(u){
  try{ const x = new URL(String(u||'')); if(x.protocol==='https:' && /^(www\.)?kessler-pro\.com$|^kessler-pro-com\.webflow\.io$/.test(x.hostname)) return x.href.slice(0,2000); }catch(e){}
  return '';
}
function versionSauber(v){ return String(v||'?').replace(/[^0-9A-Za-z.\-]/g,'').slice(0,20) || '?'; }

const ABLAUF_TEXT = {
  de: 'Nach dem Zahlungseingang bekommst du per E-Mail die technische Zeichnung deiner Platte. Bitte prüfe die Maße und bestätige sie über den Link — ohne Rückmeldung gilt die Zeichnung nach 72 Stunden als freigegeben, dann fertigen wir.',
  pl: 'Po zaksięgowaniu płatności otrzymasz e-mailem rysunek techniczny blatu. Sprawdź wymiary i potwierdź je linkiem — bez odpowiedzi rysunek uznajemy po 72 godzinach za zatwierdzony i rozpoczynamy produkcję.',
  en: 'After payment you receive the technical drawing of your top by e-mail. Please check the dimensions and confirm via the link — without a reply the drawing is deemed released after 72 hours and we start production.',
};

/* ── Titel und Attribute aus der Konfiguration (nicht aus dem Browser) ────── */
function titelFuer(S, K, c){
  const d = K.dims();
  const mass = S.form==='round' ? `Ø ${S.D} cm` : S.form==='lform' ? `L-Form ${S.lf.L} × ${S.lf.B} cm`
    : S.form==='bauch' ? `Bauchausschnitt ${S.bs.L} × ${S.bs.BR} cm` : `${d.w} × ${d.h} cm`;
  const hit = K.shopHit();
  return `${hit ? 'Tischplatte' : 'Tischplatte nach Maß'} · ${MATERIAL[S.mat]}${S.mat==='mpx'&&S.mpxSurface==='hpl'?(S.hplBeide?' + HPL beidseitig':' + HPL'):''} · ${c.dekorName} · ${c.thickName} · ${mass}`;
}
/* ── Notbehelf fuer Shopyflow (nachgewiesen 10.09.2026) ─────────────────────
   Der Warenkorb-Dienst edge.shopyflow.io/v8/cart antwortet mit HTTP 500 und
   {"error":"SHOPIFY_API_ERROR","message":"Expected string or block string, but it
   was malformed"}, sobald IRGENDEIN Positionsattribut die Zeichenfolge
   Anfuehrungszeichen-direkt-vor-Doppelpunkt enthaelt. Nachgestellt mit einem
   einzigen Attribut: Wert 'a":b' scheitert, 'a"b' und 'a:b' gehen durch. Damit
   scheitert jedes JSON — also unsere Rohdaten _kfg_konfig_*, und mit ihnen jeder
   Warenkorb-Klick fuer Massanfertigungen (der Konfigurator faellt dann auf die
   Kasse zurueck: „Warenkorb gerade nicht moeglich").

   Wir vermeiden die Folge, ohne das Format zu wechseln:
   - vor jeden STRUKTURELLEN Doppelpunkt ein Leerzeichen ({"a" : 1}),
   - Anfuehrungszeichen INNERHALB von Zeichenketten als \u0022.
   Das Ergebnis ist gueltiges JSON, JSON.parse liest es unveraendert — Zeichnung,
   Freigabe und alte Bestellungen brauchen keine Aenderung. Wenn Shopyflow den
   Fehler behebt, kann beides hier weg. */
function sfSicher(v){ return v.replace(/"(?=:)/g, '" '); }
function jsonOhneQuoteDoppelpunkt(v){
  const s = (x)=>JSON.stringify(x).replace(/\\"/g, '\\u0022');
  if(v===null || typeof v!=='object') return s(v);
  if(Array.isArray(v)) return '['+v.map(jsonOhneQuoteDoppelpunkt).join(',')+']';
  return '{'+Object.keys(v).map(k=>s(k)+' : '+jsonOhneQuoteDoppelpunkt(v[k])).join(',')+'}';
}
function attributeFuer(S, K, c, body, waehrung){
  const f = v => (''+(Math.round(v*10)/10)).replace('.',',');
  const d = K.dims(), a = [];
  const add = (k,v)=>{ if(v!==undefined && v!==null && String(v)!=='') a.push({ key:k, value:sfSicher(String(v)).slice(0,250) }); };
  add('Material', MATERIAL[S.mat] + (S.mat==='mpx' ? (S.mpxSurface==='hpl' ? (S.hplBeide ? ' + HPL-Laminat beidseitig' : ' + HPL-Laminat') : ' · Pappel natur') : ''));
  add('Dekor', c.dekorName);
  add('Stärke', c.thickName);
  if(S.form==='round') add('Form & Maß', `Rund Ø ${S.D} cm`);
  else if(S.form==='bauch'){
    const g = K.bsGeo();
    add('Form & Maß', g.welle
      ? `${g.L} × ${g.BR} cm · Bauchausschnitt als Welle · A ${f(g.a)} · B ${f(g.b)} · Tiefe ${f(g.t)} cm · Mulde ${f(g.oeffnung)} cm · Schnitt ${K.bsSchnittCm()} cm · tangential, keine Ecken`
      : `${g.L} × ${g.BR} cm · Bauchausschnitt A ${f(g.a)} · C ${f(g.c)} · B ${f(g.b)} · Tiefe ${f(g.t)} cm · Winkel ${g.w1}°/${g.w2}° · Öffnung ${f(g.oeffnung)} cm · Schnitt ${K.bsSchnittCm()} cm`);
  }
  else if(S.form==='lform'){
    const g = K.lfGeo();
    add('Form & Maß', `L-Form ${S.lf.L} × ${S.lf.B} cm · Ausklinkung ${S.lf.aw} × ${S.lf.ah} cm ${LF_POS[S.lf.pos || 'vr']}${g.schraeg ? ` · schräg, Winkel bei B ${g.winkel}° · Schräge B→A, A–C gerade ${f(g.ac)} cm` : ' · gerade'}${K.lfInnenEcke && K.lfInnenEcke() ? ` · Innenecke R${K.lfInnenR()}` : ''}`);
  } else add('Form & Maß', `${S.mat==='szwal'?'Nähtischplatte':'Rechteck'} ${d.w} × ${d.h} cm`);
  const kanten = S.form==='round' ? [S.edges[0]] : S.edges;
  const uniq = [...new Set(kanten)];
  add('Kante', (uniq.length===1 ? (KANTE_NAME[uniq[0]]||uniq[0]) : S.edges.map((e,i)=>'ABCD'[i]+': '+(KANTE_NAME[e]||e)).join(' · '))
    + (S.edges.includes('abs') && S.absColor && S.absColor!=='dekor' ? ` · ABS-Farbe ${ABS_NAME[S.absColor]||S.absColor}` : '')
    + (S.extras.lack ? ' · lackiert' : ''));
  { const na = K.lfAutoEcken ? K.lfAutoEcken() : 0, auto = na>0 ? `Schräge R${K.lfMinR()*10} (Fertigungsregel)` : '';
    if(K.cornerCount()>0 || na>0) add('Ecken', K.cornerCount()>0 ? `${K.cornerLabel()}${auto ? ' · ' + auto : ''}` : auto); }
  if(S.mat==='szwal'){
    const st = K.massbandStrecke();
    add('Maßband', K.massbandName() + (st ? ` · ${st.len} cm · Nullpunkt ${S.massbandNull||'links'}` : ''));
    add('Nähmaschine', S.machine || '— nicht angegeben —');
    add('Maschinen-Ausschnitt', S.maschineMass==='auto' ? 'nach Maschine' : String(S.maschineMass||'').replace('x',' × ')+' cm');
  }
  if(S.extras.bohr) add('Montagebohrungen', '4× Ø8');
  S.cuts.forEach((cut, i) => {
    let lage = `Mitte x ${f(cut.cx)} / y ${f(cut.cy)} cm ab hinten links`;
    if(cut.t==='r' || cut.t==='c'){ const ab = K.cutAbstaende(cut);
      lage += ` · Abstände links ${f(ab.l)} · rechts ${f(ab.r)} · hinten ${f(ab.t)} · vorn ${f(ab.b)} cm`; }
    add(`Bearbeitung ${i+1}`, `${K.cutTypName(cut)} ${K.cutMass(cut)} · ${lage}`);
  });
  /* Ab 150 cm laengster Seite: Spedition, 5 bis 7 Werktage nach Freigabe (Sascha 08.12.2026) */
  if(istGross(S, K, body && body.__env)) add('Lieferzeit', 'Speditionsversand · Lieferung 5 bis 7 Werktage nach Freigabe der Zeichnung');
  else if(body && body.__env && body.__env.LIEFERZEIT) add('Lieferzeit', body.__env.LIEFERZEIT);
  /* Sichtbar fuer den Kunden (Bestellbestaetigung, Bestellstatus): der Zeichnungs-
     und Freigabeschritt, den die Pipeline nach der Zahlung anstoesst. */
  const spr = body && ['de','pl','en'].includes(body.sprache) ? body.sprache : 'de';
  add('Ablauf', ABLAUF_TEXT[spr]);
  if(body && body.__freigabeUrl) add({ de:'Zeichnung prüfen', pl:'Sprawdź rysunek', en:'Check the drawing' }[spr], body.__freigabeUrl);
  add('Hinweis', 'Maßanfertigung nach Kundenspezifikation — vom Widerruf ausgenommen (§ 312g Abs. 2 Nr. 1 BGB)');
  const hit = K.shopHit();
  if(hit) add('_kfg_lager_sku', hit[2]);
  add('_kfg_preis', `${c.total.toFixed(2)} ${waehrung} = Platte ${c.basis.toFixed(2)} + Kante ${c.kante.toFixed(2)} + Ecken ${c.ecken.toFixed(2)} + Ausklinkung ${c.lschnitt.toFixed(2)} + Bearbeitung ${c.extras.toFixed(2)}`);
  /* Rohdaten in Stuecken — Shopify begrenzt Attributwerte auf 255 Zeichen */
  /* 10.09.2026: bs/bsR fehlten hier. Faellt der KV-Eintrag weg (Ablauf, Miss),
     baut konfigAusAttributen die Platte aus genau diesen Rohdaten wieder auf —
     ohne bs zeichnete sie fuer JEDEN Bauchausschnitt den Standard-Trapez statt
     der bestellten Mulde. Keine fehlende Zeichnung, eine falsche. */
  const rohObj = { mat:S.mat, dekor:S.dekor, mpxSurface:S.mpxSurface, ...(S.hplBeide ? { hplBeide:true } : {}), thick:S.thick, form:S.form, L:S.L, B:S.B, D:S.D, lf:S.lf, edges:S.edges, cornerR:S.cornerR, lfR:S.lfR,
    absColor:S.absColor, lack:S.extras.lack, bohr:S.extras.bohr, massband:S.massband, massbandNull:S.massbandNull, maschineMass:S.maschineMass, cuts:S.cuts };
  if(S.form === 'bauch'){ rohObj.bs = S.bs; rohObj.bsR = S.bsR; }
  const roh = jsonOhneQuoteDoppelpunkt(rohObj);
  /* 8 Attribute a 240 Zeichen sind die Obergrenze — laeuft die Konfiguration
     darueber, waere sie beim Wiederaufbau abgeschnitten und damit falsch. */
  if(roh.length > 8*240) console.warn('Rohkonfiguration zu lang, ' + roh.length + ' Zeichen — Zeichnung faellt auf den KV-Eintrag zurueck');
  for(let i=0, n=1; i<roh.length && n<=8; i+=240, n++) add(`_kfg_konfig_${n}`, roh.slice(i, i+240));
  return a;
}
