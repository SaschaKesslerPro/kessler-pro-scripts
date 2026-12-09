/* Shopify Admin API — Anmeldung, GraphQL, Draft Orders, Bestellungen, Webhooks.
   Alles, was mit dem Shop spricht, steht hier; index.js kennt nur die Routen. */

export const API_VERSION = '2024-10';

export function fehler(msg, status, detail){ const e = new Error(msg); e.status = status; e.detail = detail; return e; }

/* Admin-Token: fester shpat_-Token oder — Dev-Dashboard-App — Client-Credentials-
   Grant. Der geholte Token lebt 24 h und wird im Isolate zwischengespeichert. */
let _token = { wert:null, bis:0, scope:'' };
export async function adminToken(env){
  if(env.SHOPIFY_ADMIN_TOKEN) return env.SHOPIFY_ADMIN_TOKEN;
  if(!env.SHOPIFY_CLIENT_ID || !env.SHOPIFY_CLIENT_SECRET) throw fehler('Shopify nicht konfiguriert', 503);
  if(_token.wert && Date.now() < _token.bis - 60000) return _token.wert;
  const r = await fetch(`https://${env.SHOPIFY_SHOP}/admin/oauth/access_token`, {
    method:'POST', headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type:'client_credentials', client_id: env.SHOPIFY_CLIENT_ID, client_secret: env.SHOPIFY_CLIENT_SECRET }) });
  const d = await r.json().catch(()=>null);
  if(!r.ok || !d || !d.access_token) throw fehler('Shopify-Anmeldung fehlgeschlagen', 502, d);
  if(d.scope && !/write_draft_orders/.test(d.scope)) throw fehler('App-Version ohne write_draft_orders', 503, d.scope);
  _token = { wert: d.access_token, bis: Date.now() + (d.expires_in||86399)*1000, scope: d.scope||'' };
  return _token.wert;
}
export function tokenScope(){ return _token.scope; }

export async function graphql(env, query, variables){
  if(!env.SHOPIFY_SHOP) throw fehler('Shopify nicht konfiguriert', 503);
  const token = await adminToken(env);
  const r = await fetch(`https://${env.SHOPIFY_SHOP}/admin/api/${API_VERSION}/graphql.json`, {
    method:'POST', headers:{ 'Content-Type':'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }) });
  const text = await r.text();
  let d = null; try{ d = JSON.parse(text); }catch(e){}
  if(!r.ok || !d || d.errors) throw fehler('Shopify antwortet nicht', 502, { status: r.status, antwort: d ? (d.errors||d) : text.slice(0,600) });
  return d.data;
}

export async function draftOrderAnlegen(input, env){
  const q = `mutation kfg($input: DraftOrderInput!){ draftOrderCreate(input:$input){ draftOrder{ id invoiceUrl totalPriceSet{ presentmentMoney{ amount currencyCode } } } userErrors{ field message } } }`;
  const d = await graphql(env, q, { input });
  const res = d && d.draftOrderCreate;
  if(!res || (res.userErrors && res.userErrors.length)) throw fehler('Draft Order abgelehnt', 502, res && res.userErrors);
  if(!res.draftOrder || !res.draftOrder.invoiceUrl) throw fehler('keine Checkout-URL', 502, res);
  return res.draftOrder;
}

/* ── Bestellungen ────────────────────────────────────────────────────────── */
/* Ohne read_customers: Name aus der Rechnungs-/Lieferadresse statt aus dem Kundenobjekt */
const ORDER_FELDER = `id name email createdAt customerLocale tags note test
  billingAddress{ firstName lastName } shippingAddress{ firstName lastName }
  customAttributes{ key value }
  lineItems(first:25){ nodes{ id title variantTitle quantity customAttributes{ key value } } }`;

/** Bestellung per GraphQL holen — Nummer (1034), Name (KP-2026-1034) oder GID. */
export async function bestellungHolen(env, ref){
  ref = String(ref||'').trim();
  if(/^gid:\/\//.test(ref) || /^\d{8,}$/.test(ref)){
    const id = ref.startsWith('gid://') ? ref : `gid://shopify/Order/${ref}`;
    const d = await graphql(env, `query($id:ID!){ order(id:$id){ ${ORDER_FELDER} } }`, { id });
    return d.order ? normBestellung(d.order) : null;
  }
  const d = await graphql(env, `query($q:String!){ orders(first:1, query:$q){ nodes{ ${ORDER_FELDER} } } }`, { q: `name:${ref.replace(/^#/,'')}` });
  const o = d.orders && d.orders.nodes && d.orders.nodes[0];
  return o ? normBestellung(o) : null;
}

/** Offene Bestellungen mit einem Tag (fuer den 72-h-Lauf). */
export async function bestellungenMitTag(env, tag){
  const d = await graphql(env, `query($q:String!){ orders(first:50, query:$q, sortKey:CREATED_AT){ nodes{ ${ORDER_FELDER} } } }`, { q: `tag:${tag}` });
  return ((d.orders && d.orders.nodes) || []).map(normBestellung);
}

const nameAus = (o) => o ? `${o.firstName ?? o.first_name ?? ''} ${o.lastName ?? o.last_name ?? ''}`.trim() : '';
/** GraphQL-Bestellung und REST-Webhook-Payload auf dieselbe Form bringen. */
export function normBestellung(o){
  const paare = (arr) => (arr||[]).map(a => ({ key: a.key ?? a.name, value: a.value }));
  /* Positionstitel: seit 03.09. haengt die Konfigurator-Position an einer Variante des
     Basisprodukts ("Tischplatte nach Maß · Möbelplatte · Buche"); der vollstaendige
     Titel mit Mass liegt im versteckten Attribut _kfg_titel. */
  const titelAus = (li, attr) => { const t = attr.find(a => a.key === '_kfg_titel'); if(t && t.value) return t.value;
    const v = li.variant_title ?? (li.variantTitle || (li.variant && li.variant.title)) ?? ''; return v && v !== 'Default Title' ? `${li.title} · ${v}` : li.title; };
  const pos = (li, id, attr) => { const attribute = paare(attr); return { id, titel: titelAus(li, attribute), menge: li.quantity, attribute }; };
  if(o.admin_graphql_api_id || o.line_items){           // REST (Webhook)
    return {
      id: o.admin_graphql_api_id || `gid://shopify/Order/${o.id}`,
      nummer: String(o.id), name: o.name, email: o.email || (o.customer && o.customer.email) || '',
      erstellt: o.created_at, locale: o.customer_locale || '', tags: String(o.tags||'').split(',').map(s=>s.trim()).filter(Boolean),
      note: o.note || '', test: !!o.test,
      kunde: nameAus(o.customer) || nameAus(o.billing_address) || nameAus(o.shipping_address) || '',
      attribute: paare(o.note_attributes),
      positionen: (o.line_items||[]).map(li => pos(li, li.admin_graphql_api_id || `gid://shopify/LineItem/${li.id}`, li.properties)),
    };
  }
  return {                                                // GraphQL
    id: o.id, nummer: String(o.id).split('/').pop(), name: o.name, email: o.email || (o.customer && o.customer.email) || '',
    erstellt: o.createdAt, locale: o.customerLocale || '', tags: o.tags || [], note: o.note || '', test: !!o.test,
    kunde: nameAus(o.customer) || nameAus(o.billingAddress) || nameAus(o.shippingAddress) || '',
    attribute: paare(o.customAttributes),
    positionen: ((o.lineItems && o.lineItems.nodes) || []).map(li => pos(li, li.id, li.customAttributes)),
  };
}

export async function tagsHinzufuegen(env, id, tags){
  const d = await graphql(env, `mutation($id:ID!,$tags:[String!]!){ tagsAdd(id:$id, tags:$tags){ userErrors{ field message } } }`, { id, tags });
  const ue = d.tagsAdd && d.tagsAdd.userErrors;
  if(ue && ue.length) throw fehler('tagsAdd abgelehnt', 502, ue);
}
export async function tagsEntfernen(env, id, tags){
  const d = await graphql(env, `mutation($id:ID!,$tags:[String!]!){ tagsRemove(id:$id, tags:$tags){ userErrors{ field message } } }`, { id, tags });
  const ue = d.tagsRemove && d.tagsRemove.userErrors;
  if(ue && ue.length) throw fehler('tagsRemove abgelehnt', 502, ue);
}
/** Notiz der Bestellung ergaenzen (bestehender Text bleibt). */
export async function notizAnhaengen(env, id, zeile){
  const q = await graphql(env, `query($id:ID!){ order(id:$id){ note } }`, { id });
  const alt = (q.order && q.order.note) || '';
  if(alt.includes(zeile)) return;
  const note = (alt ? alt.trimEnd() + '\n' : '') + zeile;
  const d = await graphql(env, `mutation($input:OrderInput!){ orderUpdate(input:$input){ userErrors{ field message } } }`, { input: { id, note } });
  const ue = d.orderUpdate && d.orderUpdate.userErrors;
  if(ue && ue.length) throw fehler('orderUpdate abgelehnt', 502, ue);
}

/* ── Webhooks ────────────────────────────────────────────────────────────── */
export async function webhookAnlegen(env, topic, url){
  const vorhandene = await graphql(env, `{ webhookSubscriptions(first:50){ nodes{ id topic endpoint{ __typename ... on WebhookHttpEndpoint{ callbackUrl } } } } }`);
  const list = (vorhandene.webhookSubscriptions && vorhandene.webhookSubscriptions.nodes) || [];
  const da = list.find(w => w.topic===topic && w.endpoint && w.endpoint.callbackUrl===url);
  if(da) return { id: da.id, neu:false };
  const d = await graphql(env, `mutation($topic:WebhookSubscriptionTopic!,$sub:WebhookSubscriptionInput!){ webhookSubscriptionCreate(topic:$topic, webhookSubscription:$sub){ webhookSubscription{ id } userErrors{ field message } } }`,
    { topic, sub: { callbackUrl: url, format: 'JSON' } });
  const res = d.webhookSubscriptionCreate;
  if(!res || (res.userErrors && res.userErrors.length)) throw fehler('Webhook abgelehnt', 502, res && res.userErrors);
  return { id: res.webhookSubscription.id, neu:true };
}
export async function webhooksAuflisten(env){
  const d = await graphql(env, `{ webhookSubscriptions(first:50){ nodes{ id topic endpoint{ __typename ... on WebhookHttpEndpoint{ callbackUrl } } } } }`);
  return (d.webhookSubscriptions && d.webhookSubscriptions.nodes) || [];
}

/** HMAC des Webhooks pruefen (Base64 von HMAC-SHA256 ueber den Rohkoerper, Schluessel = Client Secret). */
export async function webhookHmacOk(env, rohkoerper, hmacHeader){
  const secret = env.SHOPIFY_WEBHOOK_SECRET || env.SHOPIFY_CLIENT_SECRET;
  if(!secret || !hmacHeader) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name:'HMAC', hash:'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, rohkoerper);
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  if(b64.length !== hmacHeader.length) return false;
  let diff = 0; for(let i=0;i<b64.length;i++) diff |= b64.charCodeAt(i) ^ hmacHeader.charCodeAt(i);
  return diff === 0;
}

/* ── Konfigurator-Varianten (Warenkorb-Weg, 07.09.2026) ─────────────────────
   Je Konfiguration eine eigene Variante des versteckten Basisprodukts mit echtem
   Preis: PLN als Variantenpreis (Shopwaehrung), EUR als Festpreis in der Preisliste
   des EU-Markts. So laeuft die Platte durch Shopyflow-Warenkorb und Checkout wie
   jeder andere Artikel; der Preis kommt nie aus dem Browser. */
export async function varianteAnlegen(env, { produktId, optionName, optionWert, preisPln, sku, barcode, gewichtKg, mediaId }){
  const q = `mutation kfgVar($p:ID!,$v:[ProductVariantsBulkInput!]!){ productVariantsBulkCreate(productId:$p, variants:$v, strategy:DEFAULT){ productVariants{ id title } userErrors{ field message code } } }`;
  const v = [{
    optionValues: [{ optionName, name: optionWert }],
    price: (+preisPln).toFixed(2), taxable: true, inventoryPolicy: 'CONTINUE',
    inventoryItem: { sku, tracked: false, requiresShipping: true, measurement: { weight: { unit: 'KILOGRAMS', value: +gewichtKg || 1 } } },
    ...(barcode ? { barcode } : {}),
    ...(mediaId ? { mediaId } : {}),
  }];
  const d = await graphql(env, q, { p: produktId, v });
  const res = d && d.productVariantsBulkCreate;
  if(!res || (res.userErrors && res.userErrors.length) || !res.productVariants || !res.productVariants[0]) throw fehler('Variante abgelehnt', 502, res && res.userErrors);
  return res.productVariants[0];
}
export async function festpreisSetzen(env, preislisteId, variantId, betrag, waehrung){
  const q = `mutation kfgPreis($l:ID!,$p:[PriceListPriceInput!]!){ priceListFixedPricesAdd(priceListId:$l, prices:$p){ prices{ variant{ id } price{ amount currencyCode } } userErrors{ field message code } } }`;
  const d = await graphql(env, q, { l: preislisteId, p: [{ variantId, price: { amount: (+betrag).toFixed(2), currencyCode: waehrung } }] });
  const res = d && d.priceListFixedPricesAdd;
  if(!res || (res.userErrors && res.userErrors.length)) throw fehler('Festpreis abgelehnt', 502, res && res.userErrors);
  return res.prices && res.prices[0];
}
export async function versandprofilZuordnen(env, profilId, variantIds){
  const q = `mutation kfgProfil($id:ID!,$p:DeliveryProfileInput!){ deliveryProfileUpdate(id:$id, profile:$p){ profile{ id } userErrors{ field message } } }`;
  const d = await graphql(env, q, { id: profilId, p: { variantsToAssociate: variantIds } });
  const res = d && d.deliveryProfileUpdate;
  if(!res || (res.userErrors && res.userErrors.length)) throw fehler('Versandprofil abgelehnt', 502, res && res.userErrors);
  return true;
}
/** Konfigurator-Varianten des Basisprodukts, aelteste zuerst — ohne Reserven und
    ohne die Basisvarianten (Bildtraeger). Seit 21.09. tragen Konfigurationen die feste
    ERP-SKU NM-… (siehe sku-katalog.json), aeltere noch KFG-<token>; beide zaehlen. */
export async function konfigVariantenAuflisten(env, produktId, max = 250, basisIds = []){
  const q = `query($q:String!,$n:Int!){ productVariants(first:$n, query:$q, sortKey:ID){ nodes{ id sku createdAt updatedAt } } }`;
  const d = await graphql(env, q, { q: `product_id:${String(produktId).split('/').pop()}`, n: Math.min(250, max) });
  const basis = new Set(basisIds);
  return ((d.productVariants && d.productVariants.nodes) || [])
    .filter(v => !basis.has(v.id) && !istReserve(v.sku) && /^(KFG|NM)-/.test(v.sku || ''));
}

/* ── Vorrat: vorgewaermte Reservevarianten ──────────────────────────────────
   Gemessen 08.09.2026: eine frisch angelegte Variante gilt im Warenkorb-Backend
   von Shopify fuer 8–14 s als "ausverkauft" (cartCreate → Menge 0, Warnung
   MERCHANDISE_OUT_OF_STOCK) — unabhaengig von tracked/inventoryPolicy, auch wenn
   availableForSale laengst true meldet. Aenderungen an einer bestehenden Variante
   (Preis, Name, SKU, tracked, Festpreis der Preisliste) greifen dagegen in ~1 s.
   Deshalb haelt der Worker im Basisprodukt Reserven vor (SKU KFG-RESERVE-…,
   tracked + DENY ohne Bestand = nicht kaufbar, Preis 0, Versandprofil schon
   zugeordnet) und schreibt beim Klick nur noch eine davon um. */
export const RESERVE_SKU = 'KFG-RESERVE-';
export const istReserve = (sku) => String(sku || '').startsWith(RESERVE_SKU);
function zufallKurz(n = 8){
  const a = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = new Uint8Array(n); crypto.getRandomValues(b);
  return Array.from(b, x => a[x % a.length]).join('');
}
export async function reservenAuflisten(env, produktId, max = 50){
  const q = `query($q:String!,$n:Int!){ productVariants(first:$n, query:$q, sortKey:ID){ nodes{ id sku createdAt } } }`;
  const d = await graphql(env, q, { q: `product_id:${String(produktId).split('/').pop()} AND sku:${RESERVE_SKU}*`, n: Math.min(250, max) });
  return ((d.productVariants && d.productVariants.nodes) || []).filter(v => istReserve(v.sku));
}
export async function reservenAnlegen(env, { produktId, optionName, anzahl, versandprofil }){
  const q = `mutation kfgRes($p:ID!,$v:[ProductVariantsBulkInput!]!){ productVariantsBulkCreate(productId:$p, variants:$v, strategy:DEFAULT){ productVariants{ id sku } userErrors{ field message code } } }`;
  const v = Array.from({ length: Math.max(0, Math.min(50, anzahl|0)) }, () => { const rid = zufallKurz(8); return {
    optionValues: [{ optionName, name: `Reserviert · ${rid}` }],
    price: '0.00', taxable: true, inventoryPolicy: 'DENY',
    inventoryItem: { sku: RESERVE_SKU + rid, tracked: true, requiresShipping: true },
  }; });
  if(!v.length) return [];
  const d = await graphql(env, q, { p: produktId, v });
  const res = d && d.productVariantsBulkCreate;
  if(!res || (res.userErrors && res.userErrors.length) || !res.productVariants) throw fehler('Reserven abgelehnt', 502, res && res.userErrors);
  const ids = res.productVariants.map(x => x.id);
  if(versandprofil && ids.length) await versandprofilZuordnen(env, versandprofil, ids);
  return ids;
}
/** Eine Reserve in die Konfigurations-Variante umschreiben (ein Aufruf: Preis, Name, SKU, EAN, Gewicht, Bild, kaufbar). */
export async function reserveUmschreiben(env, { produktId, variantId, optionName, optionWert, preisPln, sku, barcode, gewichtKg, mediaId }){
  const q = `mutation kfgUm($p:ID!,$v:[ProductVariantsBulkInput!]!){ productVariantsBulkUpdate(productId:$p, variants:$v){ productVariants{ id title sku } userErrors{ field message code } } }`;
  const v = [{ id: variantId,
    optionValues: [{ optionName, name: optionWert }],
    price: (+preisPln).toFixed(2), taxable: true, inventoryPolicy: 'CONTINUE',
    inventoryItem: { sku, tracked: false, requiresShipping: true, measurement: { weight: { unit: 'KILOGRAMS', value: +gewichtKg || 1 } } },
    ...(barcode ? { barcode } : {}),
    ...(mediaId ? { mediaId } : {}),
  }];
  const d = await graphql(env, q, { p: produktId, v });
  const res = d && d.productVariantsBulkUpdate;
  const out = res && res.productVariants && res.productVariants[0];
  if(!res || (res.userErrors && res.userErrors.length) || !out) throw fehler('Reserve abgelehnt', 502, res && res.userErrors);
  /* Die SKU ist seit 21.09. je Material/Dekor/Staerke fest und taugt nicht mehr als
     Kennung des Klicks — der Name traegt das #Token-Kuerzel und ist je Klick eigen. */
  if(out.title !== optionWert) throw fehler('Reserve gleichzeitig vergeben', 409, out);
  return out;
}
/** Nachkontrolle gegen den seltenen Fall, dass zwei Klicks dieselbe Reserve erwischt haben: traegt die Variante noch unseren Namen? */
export async function varianteNameStimmt(env, variantId, optionWert){
  const d = await graphql(env, `query($id:ID!){ productVariant(id:$id){ title } }`, { id: variantId });
  return !!(d && d.productVariant && d.productVariant.title === optionWert);
}
export async function variantenLoeschen(env, produktId, variantIds){
  if(!variantIds.length) return 0;
  const q = `mutation kfgDel($p:ID!,$ids:[ID!]!){ productVariantsBulkDelete(productId:$p, variantsIds:$ids){ userErrors{ field message } } }`;
  const d = await graphql(env, q, { p: produktId, ids: variantIds });
  const res = d && d.productVariantsBulkDelete;
  if(!res || (res.userErrors && res.userErrors.length)) throw fehler('Loeschen abgelehnt', 502, res && res.userErrors);
  return variantIds.length;
}

/* ── Storefront API: eigener Warenkorb fuer den Sofortkauf ─────────────────
   Nur fuer "Sofortkauf": ein frischer Warenkorb mit genau dieser Position, der
   Kunde landet direkt im Checkout. Der Shopyflow-Warenkorb des Kunden bleibt
   unberuehrt. Der Storefront-Token ist oeffentlich (steht im Seitenquelltext). */
/* Drosselung (09.12.2026): Shopify drosselt die Storefront-API je IP des Aufrufers. Mit dem
   oeffentlichen Token zaehlt die Adresse des Workers — und die teilt er sich mit allen
   anderen Cloudflare-Workern. Shopify sieht dann alle Kunden als einen Besucher und antwortet
   mit "Throttled". Der vorgesehene Weg fuer Server ist der private Token samt Kunden-IP
   (Shopify-Storefront-Private-Token + Shopify-Storefront-Buyer-IP). Liegt das Secret
   STOREFRONT_PRIVATE_TOKEN im Worker, wird es benutzt; sonst bleibt es beim oeffentlichen. */
async function storefront(env, query, variables, sprache, ip){
  const privat = env.STOREFRONT_PRIVATE_TOKEN, token = env.STOREFRONT_TOKEN;
  if(!privat && !token) throw fehler('Storefront-Token fehlt', 503);
  const kopf = { 'Content-Type':'application/json', 'Accept-Language': sprache || 'de' };
  if(privat){ kopf['Shopify-Storefront-Private-Token'] = privat; if(ip) kopf['Shopify-Storefront-Buyer-IP'] = ip; }
  else kopf['X-Shopify-Storefront-Access-Token'] = token;
  const url = `https://${env.SHOPIFY_SHOP}/api/${API_VERSION}/graphql.json`, body = JSON.stringify({ query, variables });
  let r = await fetch(url, { method:'POST', headers: kopf, body });
  /* Privater Token abgelehnt (falsch kopiert, widerrufen): nicht den ganzen Warenkorb kippen,
     sondern mit dem oeffentlichen weitermachen — dann gilt wieder die Drosselung je Worker-IP. */
  if(privat && token && (r.status === 401 || r.status === 403)){
    console.warn('storefront: privater Token abgelehnt, HTTP', r.status, '— weiter mit dem oeffentlichen');
    r = await fetch(url, { method:'POST', headers:{ 'Content-Type':'application/json', 'Accept-Language': sprache || 'de', 'X-Shopify-Storefront-Access-Token': token }, body });
  }
  const d = await r.json().catch(()=>null);
  if(!r.ok || !d || d.errors){
    /* Grund knapp in die Meldung: ohne ihn war am 09.12.2026 nicht zu sehen, warum jeder Warenkorb scheiterte */
    const e0 = d && d.errors && (Array.isArray(d.errors) ? d.errors[0] : d.errors);
    const grund = e0 ? String((e0 && e0.message) || e0).slice(0, 140) : 'HTTP ' + r.status;
    const err = fehler(`Storefront antwortet nicht (${grund})`, 502, (d && d.errors) || r.status);
    err.gedrosselt = r.status === 429 || r.status === 430 || /throttl/i.test(grund) || !!(e0 && e0.extensions && /THROTTL/i.test(String(e0.extensions.code || '')));
    throw err;
  }
  return d.data;
}
/** Fuer /health?storefront=1: welcher Token ist im Einsatz, und nimmt Shopify ihn an?
    Liest nur den Shopnamen. Gibt keinen Token-Inhalt zurueck. */
export async function storefrontStatus(env){
  const url = `https://${env.SHOPIFY_SHOP}/api/${API_VERSION}/graphql.json`, body = JSON.stringify({ query: '{ shop { name } }' });
  const probe = async (kopf) => { try{ const r = await fetch(url, { method:'POST', headers: Object.assign({ 'Content-Type':'application/json' }, kopf), body });
      const d = await r.json().catch(()=>null); const e0 = d && d.errors && (Array.isArray(d.errors) ? d.errors[0] : d.errors);
      return r.ok && d && d.data && d.data.shop ? 'ok' : (e0 ? String((e0 && e0.message) || e0).slice(0, 80) : 'HTTP ' + r.status); }catch(e){ return 'Fehler ' + e.message; } };
  const out = {};
  if(env.STOREFRONT_PRIVATE_TOKEN) out.privat = await probe({ 'Shopify-Storefront-Private-Token': env.STOREFRONT_PRIVATE_TOKEN });
  else out.privat = 'nicht gesetzt';
  if(env.STOREFRONT_TOKEN) out.oeffentlich = await probe({ 'X-Shopify-Storefront-Access-Token': env.STOREFRONT_TOKEN });
  return out;
}
const pause = (ms) => new Promise(f => setTimeout(f, ms));
/** Warenkorb mit genau dieser Variante anlegen. Dient zugleich als Probe: erst wenn die
    Zeile mit Menge 1 zurueckkommt, fuehrt das Warenkorb-Backend die Variante als kaufbar
    (frisch angelegte Varianten sind dort 8–14 s lang "ausverkauft"; s. Vorrat oben).
    Wiederholt cartCreate bis maxMs, dann Fehler 502. */
export async function storefrontWarenkorb(env, { variantId, attribute, land, sprache, maxMs = 6000, ip, nachfassen = 2 }){
  const q = `mutation kfgCart($in:CartInput!){ cartCreate(input:$in){ cart{ id checkoutUrl lines(first:1){ nodes{ quantity } } } warnings{ code } userErrors{ field message code } } }`;
  const eingabe = { lines: [{ merchandiseId: variantId, quantity: 1, attributes: attribute || [] }], buyerIdentity: { countryCode: land } };
  const bis = Date.now() + maxMs;
  let warnung = '', gedrosselt = 0;
  for(;;){
    let d;
    try{ d = await storefront(env, q, { in: eingabe }, sprache, ip); }
    catch(e){
      /* gedrosselt: hoechstens zweimal nachfassen — jeder weitere Aufruf verlaengert die Drosselung */
      if(e.gedrosselt && ++gedrosselt <= nachfassen && Date.now() + 1300 < bis){ await pause(1300); continue; }
      throw e;
    }
    const res = d && d.cartCreate;
    if(!res || (res.userErrors && res.userErrors.length) || !res.cart) throw fehler('Warenkorb abgelehnt', 502, res && res.userErrors);
    const n = res.cart.lines && res.cart.lines.nodes && res.cart.lines.nodes[0] && res.cart.lines.nodes[0].quantity;
    if(n > 0) return res.cart;
    warnung = (res.warnings && res.warnings[0] && res.warnings[0].code) || '';
    if(Date.now() > bis) break;
    await pause(1000);                    /* Variante noch nicht kaufbar — kurz warten, neuer Warenkorb */
  }
  throw fehler('Warenkorb bleibt leer — Variante noch nicht kaufbar', 502, warnung);
}
