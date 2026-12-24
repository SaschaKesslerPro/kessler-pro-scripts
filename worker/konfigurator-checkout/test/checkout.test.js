/* Lokaler Test ohne Cloudflare und ohne Shopify: fetch wird ersetzt.
   Prueft Preisnachrechnung, Preisabgleich, Attribute und den Shopify-Aufruf.
   Aufruf: cd worker/konfigurator-checkout && npm test */
import { checkout, warenkorb } from '../src/index.js';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const hier = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(hier, '../../..');
const matrix = fs.readFileSync(path.join(root,'dist/data/kfg-produktmatrix.json'));
const kurven = fs.readFileSync(path.join(root,'dist/data/kfg-preiskurven.json'));
let letzterAufruf = null, tokenAufrufe = 0, varianteAblehnen = false, profilAblehnen = false, aufrufe = [], storefront = [];
/* Vorrat-Attrappe: Reserven im Basisprodukt; leer → der Worker legt frisch an. skuNachher: was die Nachkontrolle liest (null = wie umgeschrieben) */
let reserven = [], nameNachher = null, warenkorbLeerBis = 0, drosselBis = 0;
globalThis.fetch = async (u, opt) => {
  u = String(u);
  if(u.endsWith('kfg-produktmatrix.json')) return new Response(matrix, { status:200 });
  if(u.endsWith('kfg-preiskurven.json')) return new Response(kurven, { status:200 });
  if(u.endsWith('/admin/oauth/access_token')){ tokenAufrufe++; return new Response(JSON.stringify({ access_token:'shpca_test', scope:'write_draft_orders,read_products', expires_in:86399 }), { status:200 }); }
  if(u.includes('/api/2024-10/graphql.json') && !u.includes('/admin/')){ const b = JSON.parse(opt.body);
    storefront.push({ b, headers: opt.headers });
    if(opt.headers['Shopify-Storefront-Private-Token'] === 'falsch') return new Response('{"errors":"Unauthorized"}', { status:401 });
    if(storefront.length <= drosselBis) return new Response(JSON.stringify({ errors:[{ message:'Throttled', extensions:{ code:'THROTTLED' } }] }), { status:200 });
    const leer = storefront.length <= warenkorbLeerBis;   /* die ersten n Proben: "ausverkauft" wie bei einer frischen Variante */
    return new Response(JSON.stringify({ data:{ cartCreate:{ cart:{ id:'gid://shopify/Cart/abc', checkoutUrl:'https://checkout.kessler-pro.com/cn/abc', lines:{ nodes:[{ quantity: leer ? 0 : 1 }] } }, warnings: leer ? [{ code:'MERCHANDISE_OUT_OF_STOCK' }] : [], userErrors:[] } } }), { status:200 }); }
  if(u.includes('/admin/api/')){ letzterAufruf = JSON.parse(opt.body); aufrufe.push(letzterAufruf);
    if(opt.headers['X-Shopify-Access-Token']!=='shpca_test') return new Response('{"errors":"kein token"}',{status:401});
    const q = letzterAufruf.query || '';
    if(/productVariants\(first/.test(q) && /KFG-RESERVE-/.test(letzterAufruf.variables.q)) return new Response(JSON.stringify({ data:{ productVariants:{ nodes: reserven.map(id => ({ id, sku:'KFG-RESERVE-'+id.split('/').pop(), createdAt:'2026-09-08T06:00:00Z' })) } } }), { status:200 });
    if(/productVariants\(first/.test(q)) return new Response(JSON.stringify({ data:{ productVariants:{ nodes:[] } } }), { status:200 });
    if(/productVariantsBulkUpdate/.test(q)){ const v = letzterAufruf.variables.v[0]; return new Response(JSON.stringify({ data:{ productVariantsBulkUpdate:{ productVariants:[{ id:v.id, title:v.optionValues[0].name, sku:v.inventoryItem.sku }], userErrors:[] } } }), { status:200 }); }
    if(/productVariant\(id/.test(q)){ const um = aufrufe.filter(a=>/productVariantsBulkUpdate/.test(a.query)).pop(); return new Response(JSON.stringify({ data:{ productVariant:{ sku: um && um.variables.v[0].inventoryItem.sku, title: nameNachher || (um && um.variables.v[0].optionValues[0].name) } } }), { status:200 }); }
    if(/productVariantsBulkCreate/.test(q)){ const vs = letzterAufruf.variables.v; return new Response(JSON.stringify({ data:{ productVariantsBulkCreate:{ productVariants: vs.map((v,i) => ({ id: vs.length>1 ? 'gid://shopify/ProductVariant/7770000'+i : 'gid://shopify/ProductVariant/999000111', title: v.optionValues[0].name, sku: v.inventoryItem.sku })), userErrors:[] } } }), { status:200 }); }
    if(/priceListFixedPricesAdd/.test(q)) return new Response(JSON.stringify({ data:{ priceListFixedPricesAdd:{ prices:[{ variant:{ id:'gid://shopify/ProductVariant/999000111' }, price: letzterAufruf.variables.p[0].price }], userErrors:[] } } }), { status:200 });
    if(/deliveryProfileUpdate/.test(q)) return new Response(JSON.stringify(profilAblehnen ? { data:{ deliveryProfileUpdate:{ profile:null, userErrors:[{ field:['profile'], message:'Access denied for deliveryProfileUpdate' }] } } } : { data:{ deliveryProfileUpdate:{ profile:{ id:'gid://shopify/DeliveryProfile/1' }, userErrors:[] } } }), { status:200 });
    if(/productVariantsBulkDelete/.test(q)) return new Response(JSON.stringify({ data:{ productVariantsBulkDelete:{ userErrors:[] } } }), { status:200 });
    if(varianteAblehnen && letzterAufruf.variables.input && letzterAufruf.variables.input.lineItems[0].variantId) return new Response(JSON.stringify({ data:{ draftOrderCreate:{ draftOrder:null, userErrors:[{ field:['input','lineItems','0','variantId'], message:'Variant does not exist' }] } } }), { status:200 });
    return new Response(JSON.stringify({ data:{ draftOrderCreate:{ draftOrder:{ id:'gid://shopify/DraftOrder/1', invoiceUrl:'https://checkout.kessler-pro.com/…/invoices/abc', totalPriceSet:{ presentmentMoney:{ amount:'199.80', currencyCode:'EUR' } } }, userErrors:[] } } }), { status:200 }); }
  throw new Error('unerwarteter fetch '+u);
};
const env = { STOREFRONT_TOKEN:'sf_test', SHOPIFY_SHOP:'test.myshopify.com', SHOPIFY_CLIENT_ID:'cid', SHOPIFY_CLIENT_SECRET:'geheim', ALLOWED_ORIGINS:'https://www.kessler-pro.com', DATEN_BASE:'', LIEFERZEIT:'Fertigung 10–15 Werktage', PUBLIC_URL:'https://kfg.test' };
let ok=0; const bad=[]; const check=(n,c,i)=>{ if(c) ok++; else bad.push(n+(i?' → '+JSON.stringify(i).slice(0,300):'')); };

const S = { mat:'dekor', dekor:'buk', thick:'25', mpxSurface:'natur', absColor:'dekor', form:'lform', L:120,B:60,D:80,
  lf:{L:200,B:90,aw:80,ah:50,pos:'hr',schnitt:'gerade'}, corner:0, cornerR:[0,0,0,0], lfR:[0,0,0,0,0], edgeR:3, edges:['abs','abs','abs','abs'],
  extras:{bohr:false,custom:false,lack:false}, massband:'none', massbandNull:'links', machine:'', maschineMass:'52x18.1', cuts:[] };

/* ① L-Form aus der PREISREGEL: 199,80 */
let r = await checkout({ version:'1.17.0', kanal:'eur', sprache:'de', url:'https://www.kessler-pro.com/tischplatte-nach-mass#x', base:'', preis:199.8, konfig:S }, env, null);
check('L-Form 199,80 → checkoutUrl', r.checkoutUrl && r.preis===199.8 && r.waehrung==='EUR', r);
const li = letzterAufruf.variables.input.lineItems[0];
check('Position (Rueckfall Draft Order): individuelle Position mit Titel, Preis, Waehrung', !li.variantId && /Tischplatte nach Maß · Möbelplatte · Buche · 25 mm · L-Form 200 × 90 cm/.test(li.title) && li.originalUnitPriceWithCurrency.amount==='199.80' && li.originalUnitPriceWithCurrency.currencyCode==='EUR', li);
check('Attribute: Form & Maß mit Lage', li.customAttributes.some(a=>a.key==='Form & Maß' && /Ausklinkung 80 × 50 cm hinten rechts · gerade/.test(a.value)), li.customAttributes);
check('Attribute: _kfg_preis-Aufteilung', li.customAttributes.some(a=>a.key==='_kfg_preis' && /Platte 170.90 .* Ausklinkung 28.90/.test(a.value)), li.customAttributes);
check('Gewicht plausibel (1,8 m2 x 25 mm ≈ 31,5 kg)', li.weight.value>25 && li.weight.value<40, li.weight);
check('Versand Massanfertigung 49,99 fuer L-Form 200x90 (ab 150 cm, Sascha 24.09.)', letzterAufruf.variables.input.shippingLine && letzterAufruf.variables.input.shippingLine.price==='49.99' && /ab 150 cm/.test(letzterAufruf.variables.input.shippingLine.title), letzterAufruf.variables.input.shippingLine);
check('Rohdaten in Stuecken vollstaendig', (()=>{ const t=li.customAttributes.filter(a=>/^_kfg_konfig_\d$/.test(a.key)).sort((x,y)=>x.key.localeCompare(y.key)).map(a=>a.value).join(''); try{ const o=JSON.parse(t); return o.lf && o.lf.L===200; }catch(e){ return false; } })(), li.customAttributes.filter(a=>/_kfg_konfig/.test(a.key)).length);
check('Widerruf + Lieferzeit als Attribut', li.customAttributes.some(a=>a.key==='Hinweis'&&/Widerruf/.test(a.value)) && li.customAttributes.some(a=>a.key==='Lieferzeit'), li.customAttributes.map(a=>a.key));
check('Presentment EUR, Tags, Notiz', letzterAufruf.variables.input.presentmentCurrencyCode==='EUR' && letzterAufruf.variables.input.tags.includes('konfigurator') && /kfg-1\.17\.0/.test(letzterAufruf.variables.input.tags.join()), letzterAufruf.variables.input);

check('Ablauf-Attribut + Freigabe-Link sichtbar, Token an der Bestellung', li.customAttributes.some(a=>a.key==='Ablauf'&&/72 Stunden/.test(a.value)) && li.customAttributes.some(a=>a.key==='Zeichnung prüfen'&&/^https:\/\/kfg\.test\/freigabe\/[A-Za-z0-9_-]{16,}$/.test(a.value)) && letzterAufruf.variables.input.customAttributes.some(a=>a.key==='_kfg_token'&&a.value.length>=16), li.customAttributes.map(a=>a.key));

/* ② Preis manipuliert → 409 */
try{ await checkout({ kanal:'eur', preis:99.9, konfig:S }, env, null); check('Manipulierter Preis abgelehnt', false); }
catch(e){ check('Manipulierter Preis abgelehnt (409)', e.status===409, e.message); }

/* ③ Lagerartikel PL in zl */
const L = { ...S, form:'rect', L:120, B:60, lf:{L:180,B:120,aw:90,ah:60,pos:null,schnitt:'gerade'} };
r = await checkout({ kanal:'pln', sprache:'pl', preis:244.9, konfig:L }, env, null);
check('Lager PL 244,90 zl (Preistabelle 22.12.2026)', r.preis===244.9 && r.waehrung==='PLN' && letzterAufruf.variables.input.lineItems[0].originalUnitPriceWithCurrency.currencyCode==='PLN' && letzterAufruf.variables.input.lineItems[0].originalUnitPriceWithCurrency.amount==='244.90', r);
check('PL: Versand pauschal 99,00 zl', letzterAufruf.variables.input.shippingLine.price==='99.00' && /ryczałt/.test(letzterAufruf.variables.input.shippingLine.title), letzterAufruf.variables.input.shippingLine);
check('Token nur einmal geholt (Cache)', tokenAufrufe===1, tokenAufrufe);
check('Lager-SKU als Attribut', letzterAufruf.variables.input.lineItems[0].customAttributes.some(a=>a.key==='_kfg_lager_sku' && a.value==='5907255093892'));

/* ④ Naehtisch mit Maschine, Massband, Bohrung und Bearbeitung */
const N = { ...S, mat:'szwal', dekor:'sz-weiss', thick:'21', form:'lform', lf:{L:180,B:120,aw:90,ah:60,pos:'vr',schnitt:'schraeg'}, edges:['nicht','nicht','nicht','nicht'],
  massband:'sticker', massbandNull:'rechts', machine:'Bernina 770 QE', maschineMass:'52x18.1', lfR:[30,0,0,30,0], extras:{bohr:true,custom:false,lack:true},
  cuts:[{t:'r',preset:'maschine',w:52,h:18.1,cx:135,cy:46}] };
r = await checkout({ kanal:'eur', konfig:N }, env, null);   /* ohne Client-Preis: nur Server */
const attr = letzterAufruf.variables.input.lineItems[0].customAttributes;
check('Naehtisch: Preis > 0, Titel', r.preis>100 && /Nähtischplatte/.test(letzterAufruf.variables.input.lineItems[0].title), r);
check('Naehtisch: Maschine, Massband, Ecken, Bearbeitung', attr.some(a=>a.key==='Nähmaschine'&&a.value==='Bernina 770 QE') && attr.some(a=>a.key==='Maßband'&&/Nullpunkt rechts/.test(a.value)) && attr.some(a=>a.key==='Ecken') && attr.some(a=>/^Bearbeitung 1/.test(a.key)&&/Abstände/.test(a.value)) && attr.some(a=>a.key==='Kante'&&/lackiert/.test(a.value)), attr);

/* ④b kleine Platte 100x50: Versand frei */
r = await checkout({ kanal:'eur', konfig:{ ...S, form:'rect', L:100, B:50 } }, env, null);
check('100x50 nach Mass: ebenfalls pauschal 29,99', letzterAufruf.variables.input.shippingLine.price==='29.99', letzterAufruf.variables.input.shippingLine);

/* ⑤ Eigene Skizze → Anfrage */
try{ await checkout({ kanal:'eur', konfig:{ ...S, extras:{bohr:false,custom:true,lack:false} } }, env, null); check('Skizze abgelehnt', false); }
catch(e){ check('Skizze → 400', e.status===400, e.message); }

/* ⑥ Masse ausserhalb */
try{ await checkout({ kanal:'eur', konfig:{ ...S, form:'rect', L:900 } }, env, null); check('Mass abgelehnt', false); }
catch(e){ check('Mass 900 → 400', e.status===400, e.message); }

/* ⑦ Sicherheitscheck 03.09.: Manipulationen am Client duerfen den Preis nicht druecken */
const basis = { ...S, form:'rect', L:150, B:70, cuts:[] };
r = await checkout({ kanal:'eur', konfig: basis }, env, null); const pBasis = r.preis;
try{ await checkout({ kanal:'eur', konfig:{ ...basis, cuts:[{ t:'r', cx:50, cy:30, w:-80, h:-40 }] } }, env, null); check('negativer Ausschnitt abgelehnt', false); }
catch(e){ check('negativer Ausschnitt → 400', e.status===400, e.message); }
try{ await checkout({ kanal:'eur', konfig:{ ...basis, cuts:[{ t:'k', cx:50, cy:30, w:-9000, dp:-50, len:10 }] } }, env, null); check('negativer Kanal abgelehnt', false); }
catch(e){ check('negativer Kanal → 400', e.status===400, e.message); }
try{ await checkout({ kanal:'eur', konfig:{ ...basis, cuts:[{ t:'c', cx:50, cy:30, d:6, preset:'gratis' }] } }, env, null); check('unbekannte Vorlage abgelehnt', false); }
catch(e){ check('unbekannte Vorlage → 400', e.status===400, e.message); }
r = await checkout({ kanal:'eur', konfig:{ ...basis, cornerR:[-50,'x',1e9,30] } }, env, null);
check('kaputte Radien werden bereinigt, Preis nicht kleiner als Basis', r.preis>=pBasis, { p:r.preis, pBasis });
r = await checkout({ kanal:'eur', konfig:{ ...basis, edges:['gratis','abs','abs','abs'] } }, env, null);
check('unbekanntes Kantenprofil → Vorgabe ABS', r.preis===pBasis, { p:r.preis, pBasis });
r = await checkout({ kanal:'eur', version:'1.17.5"><script>', url:'https://boese.example/phish', base:'https://cdn.jsdelivr.net/gh/SaschaKesslerPro/kessler-pro-scripts@0000000', konfig: basis }, env, null);
const inp = letzterAufruf.variables.input;
check('fremde URL nicht in Notiz/Attribut', !/boese/.test(inp.note) && !inp.customAttributes.some(a=>/boese/.test(a.value)), inp.note);
check('Version in Tags bereinigt', inp.tags.includes('kfg-1.17.5script'), inp.tags);
check('Preisdaten aus dem Bundle, nicht vom Client', /^bundle /.test(inp.customAttributes.find(a=>a.key==='_kfg_daten').value), inp.customAttributes.find(a=>a.key==='_kfg_daten'));

/* ⑧ Warenkorb-Weg (07.09.): eigene Variante mit echtem Preis, PLN + EUR-Festpreis, Versandprofil */
aufrufe = [];
r = await warenkorb({ version:'1.17.8', kanal:'eur', sprache:'de', url:'https://www.kessler-pro.com/tischplatte-nach-mass', preis:199.8, konfig:S }, env, null);
const qs = aufrufe.map(a=>a.query);
const varCall = aufrufe.find(a=>/productVariantsBulkCreate/.test(a.query)), preisCall = aufrufe.find(a=>/priceListFixedPricesAdd/.test(a.query)), profilCall = aufrufe.find(a=>/deliveryProfileUpdate/.test(a.query));
check('Warenkorb: Variante angelegt, Festpreis EUR, Versandprofil zugeordnet', varCall && preisCall && profilCall, qs.map(q=>q.slice(0,40)));
check('Warenkorb: Antwort mit variantId, Token, Titel, Preis EUR', r.variantId==='gid://shopify/ProductVariant/999000111' && /^[A-Za-z0-9_-]{16,}$/.test(r.token) && /Tischplatte nach Maß · Möbelplatte · Buche · 25 mm · L-Form 200 × 90 cm/.test(r.titel) && r.preis===199.8 && r.waehrung==='EUR', r);
const v0 = varCall.variables.v[0];
check('Variante: Option Ausführung mit Kurztitel + #Token, feste ERP-SKU NM-MP-BUK-25, PLN-Preis, Gewicht, Dekorbild Buche', v0.optionValues[0].optionName==='Ausführung' && /^Möbelplatte · Buche · 25 mm · L-Form 200 × 90 cm · #/.test(v0.optionValues[0].name) && v0.inventoryItem.sku==='NM-MP-BUK-25' && +v0.price>500 && v0.inventoryItem.measurement.weight.value>25 && v0.mediaId==='gid://shopify/MediaImage/62075442561370', v0);
check('Festpreis 199,80 EUR in der EU-Preisliste', preisCall.variables.p[0].price.amount==='199.80' && preisCall.variables.p[0].price.currencyCode==='EUR' && preisCall.variables.l==='gid://shopify/PriceList/31843025242', preisCall.variables);
check('Versandprofil Massanfertigung gross (200x90 >= 150 cm)', profilCall.variables.id==='gid://shopify/DeliveryProfile/138357965146' && profilCall.variables.p.variantsToAssociate[0]===r.variantId, profilCall.variables);
check('Attribute: sichtbare Zeilen + Zeichnung-pruefen-Link + versteckte _kfg_token/_kfg_titel/_kfg_konfig', r.attribute.some(a=>a.key==='Form & Maß') && r.attribute.some(a=>a.key==='Zeichnung prüfen'&&a.value.endsWith('/freigabe/'+r.token)) && r.attribute.some(a=>a.key==='_kfg_token'&&a.value===r.token) && r.attribute.some(a=>a.key==='_kfg_titel') && r.attribute.some(a=>a.key==='_kfg_konfig_1'), r.attribute.map(a=>a.key));
check('Kein checkoutUrl ohne sofort', !r.checkoutUrl);
/* Shopyflow-Notbehelf (10.09.2026): kein Attributwert darf Anfuehrungszeichen
   direkt vor einem Doppelpunkt tragen — edge.shopyflow.io/v8/cart antwortet sonst
   mit HTTP 500 und der Warenkorb-Klick scheitert. Die Rohdaten bleiben trotzdem
   gueltiges JSON, damit Zeichnung und Freigabe unveraendert lesen koennen. */
{ const boese = r.attribute.filter(a2=>/"(?=:)/.test(a2.value));
  check('Kein Attributwert mit Anfuehrungszeichen-vor-Doppelpunkt (Shopyflow 500)', boese.length===0, boese.map(a2=>a2.key+' = '+a2.value.slice(0,60)));
  const roh = r.attribute.filter(a2=>/^_kfg_konfig_\d+$/.test(a2.key)).sort((x,y)=>+x.key.slice(12)-+y.key.slice(12)).map(a2=>a2.value).join('');
  let k=null; try{ k=JSON.parse(roh); }catch(e){ k=null; }
  check('Rohdaten bleiben lesbares JSON (Zeichnung/Freigabe)', !!k && k.mat==='dekor' && k.form==='lform' && k.lf && +k.lf.L===200, roh.slice(0,120)); }

/* ⑧b Sofortkauf: eigener Storefront-Warenkorb → Checkout-URL */
storefront = [];
r = await warenkorb({ kanal:'pln', sprache:'pl', preis:null, konfig:S, sofort:true }, env, null);
check('Sofortkauf: Storefront cartCreate mit Variante, Attributen, Land PL', storefront.length===1 && /cartCreate/.test(storefront[0].b.query) && storefront[0].b.variables.in.lines[0].merchandiseId===r.variantId && storefront[0].b.variables.in.buyerIdentity.countryCode==='PL' && storefront[0].b.variables.in.lines[0].attributes.some(a=>a.key==='_kfg_token') && storefront[0].headers['X-Shopify-Storefront-Access-Token']==='sf_test', storefront[0] && storefront[0].b.variables);
check('Sofortkauf: checkoutUrl, Preis in PLN', r.checkoutUrl==='https://checkout.kessler-pro.com/cn/abc' && r.waehrung==='PLN' && r.preis>500, r);

/* ⑧c Lagerartikel: echte Shop-Variante, keine eigene */
aufrufe = [];
r = await warenkorb({ kanal:'eur', konfig:L }, env, null);
check('Lager: lager:true, echte Variante, keine Anlage', r.lager===true && r.variantId==='gid://shopify/ProductVariant/54306775990618' && !aufrufe.some(a=>/productVariantsBulkCreate/.test(a.query)), r);

/* ⑧c2 Review 08.09. A2: Lagergroesse MIT Bearbeitung ist kein Lagerartikel → eigene Variante mit vollem Preis */
aufrufe = [];
r = await warenkorb({ kanal:'eur', konfig:{ ...L, cornerR:[30,30,30,30] } }, env, null);
check('Lager + 4 Ecken: keine Lagervariante, eigene Variante mit 69,90 + 39,90', !r.lager && r.variantId!=='gid://shopify/ProductVariant/54306775990618' && Math.abs(r.preis-109.8)<0.001 && aufrufe.some(a=>/productVariantsBulkCreate|productVariantsBulkUpdate/.test(a.query)), r);

/* ⑧c2b Sascha 08.09.: PL-Aufschlaege = EUR x 4,24, aufgerundet auf ,90 (4 Ecken 39,90 € → 169,90 zł) */
r = await warenkorb({ kanal:'pln', sprache:'pl', konfig:{ ...L, cornerR:[30,30,30,30] } }, env, null);
check('PL: Lager 244,90 zł + Ecken 169,90 zł = 414,80 zł', Math.abs(r.preis-414.8)<0.001 && r.waehrung==='PLN', r.preis);
/* ⑧c2c Sascha 08.09.: farbige ABS-Kante = Fertigungsauftrag ohne Aufpreis, nie die nackte Lagervariante */
r = await warenkorb({ kanal:'eur', konfig:{ ...L, absColor:'gruen' } }, env, null);
check('ABS Gruen auf Lagergroesse: eigene Variante, Preis unveraendert 69,90, Attribut ABS-Farbe Grün', !r.lager && Math.abs(r.preis-69.9)<0.001 && r.attribute.some(a=>/ABS-Farbe Grün/.test(a.value)), { lager:r.lager, preis:r.preis, kante:r.attribute.filter(a=>/ABS/.test(a.value)).map(a=>a.value) });

/* ⑧c3 Review 08.09. A4: Kabelkanal mit Kantenanschluss rechnet wie der Konfigurator (Enden a/e/ae) */
const kanalS = { ...L, cuts:[{ t:'k', cx:60, cy:30, len:72, dir:'laengs', w:60, dp:10, seite:'unten', enden:'ae' }] };
r = await warenkorb({ kanal:'eur', konfig:kanalS }, env, null);
check('Kanal enden=ae: Preis ueber die volle Plattenlaenge (120 cm), kein 409', r.preis>69.9+30 && r.attribute.some(a=>/Kabelkanal 120 cm/.test(a.value)), { preis:r.preis, attr:r.attribute.filter(a=>/Kanal/i.test(a.value)).map(a=>a.value) });

/* ⑧c4 Review 08.09. A5: Fertigungsgrenzen je Material sind verbindlich */
for(const [name, konfig] of [['Compact 250x60', { ...L, mat:'compact', thick:'12', dekor:'weiss', edges:['roh','roh','roh','roh'], L:250, B:60 }], ['Multiplex 200x150', { ...L, mat:'mpx', thick:'21', dekor:'sperrholz-natur', edges:['nicht','nicht','nicht','nicht'], L:200, B:150 }], ['Compact rund 150', { ...L, mat:'compact', thick:'12', dekor:'weiss', edges:['roh','roh','roh','roh'], form:'round', D:150 }], ['L-Form Ausklinkung zu breit', { ...S, lf:{ ...S.lf, aw:195 } }]]){
  try{ await warenkorb({ kanal:'eur', konfig }, env, null); check(name+' abgelehnt', false); }
  catch(e){ check(name+' → 400 Fertigungsbereich', e.status===400 && /Fertigungsbereich/.test(e.message), e.message); }
}
try{ await checkout({ kanal:'eur', konfig:{ ...L, mat:'compact', thick:'12', dekor:'weiss', edges:['roh','roh','roh','roh'], L:250, B:60 } }, env, null); check('checkout Compact 250 abgelehnt', false); }
catch(e){ check('checkout: Compact 250x60 → 400', e.status===400, e.message); }

/* ⑧c5 Schweizer Kante (Sascha 08.12.2026): Compact, 14 €/lfm, nur umlaufend bei Rechteck und Rund */
{
  const CP = { ...L, mat:'compact', thick:'12', dekor:'weiss', form:'rect', L:123, B:61, cuts:[] };
  const ohne = await warenkorb({ kanal:'eur', konfig:{ ...CP, edges:['roh','roh','roh','roh'] } }, env, null);
  const mit  = await warenkorb({ kanal:'eur', konfig:{ ...CP, edges:['schweiz','schweiz','schweiz','schweiz'] } }, env, null);
  const soll = Math.round(14 * 2 * (1.23 + 0.61) * 100) / 100;      /* 51,52 € fuer 3,68 lfm */
  check('Schweizer Kante Rechteck: + 14 €/lfm umlaufend', Math.abs((mit.preis - ohne.preis) - soll) < 0.6, { ohne:ohne.preis, mit:mit.preis, soll });
  check('Schweizer Kante: Bezeichnung in den Eigenschaften', mit.attribute.some(a=>/Schweizer Kante 30°/.test(a.value)), mit.attribute.map(a=>a.value));
  const rd0 = await warenkorb({ kanal:'eur', konfig:{ ...CP, form:'round', D:100, edges:['roh','roh','roh','roh'] } }, env, null);
  const rd  = await warenkorb({ kanal:'eur', konfig:{ ...CP, form:'round', D:100, edges:['schweiz','schweiz','schweiz','schweiz'] } }, env, null);
  check('Schweizer Kante Rund Ø100: + 14 €/lfm × Umfang', Math.abs((rd.preis - rd0.preis) - 14 * Math.PI) < 0.6, { ohne:rd0.preis, mit:rd.preis });
  for(const [name, konfig] of [
    ['gemischt', { ...CP, edges:['schweiz','roh','roh','roh'] }],
    ['L-Form', { ...CP, form:'lform', edges:['schweiz','schweiz','schweiz','schweiz'] }],
    ['Möbelplatte', { ...L, edges:['schweiz','schweiz','schweiz','schweiz'] }],
  ]){
    try{ await warenkorb({ kanal:'eur', konfig }, env, null); check('Schweizer Kante '+name+' abgelehnt', false); }
    catch(e){ check('Schweizer Kante '+name+' → 400', e.status===400 && /Schweizer Kante/.test(e.message), e.message); }
  }
}

/* ⑧d Versandprofil abgelehnt (fehlender Scope) → Variante wieder geloescht, Fehler → Browser faellt auf Sofortkauf/Draft zurueck */
profilAblehnen = true; aufrufe = [];
try{ await warenkorb({ kanal:'eur', konfig:S }, env, null); check('Profil abgelehnt → Fehler', false); }
catch(e){ check('Profil abgelehnt → Fehler 502 und Variante geloescht', e.status===502 && aufrufe.some(a=>/productVariantsBulkDelete/.test(a.query)), e.message); }
profilAblehnen = false;

/* ⑧e Manipulation: Preis abweichend → 409, keine Variante */
aufrufe = [];
try{ await warenkorb({ kanal:'eur', preis:99.9, konfig:S }, env, null); check('Warenkorb: manipulierter Preis abgelehnt', false); }
catch(e){ check('Warenkorb: manipulierter Preis abgelehnt (409), keine Variante', e.status===409 && !aufrufe.some(a=>/productVariantsBulkCreate/.test(a.query)), e.message); }

/* ⑧e Rund-Aufpreis (Sascha 08.12.2026): Sondermass rund = Kurve + Aufpreis
   (unter Ø100 39,99 · Ø100-119 49,99 · ab Ø120 79,99 EUR; zl 169,90 / 212,90 / 339,90) */
{
  const R = (D, extra={}) => ({ ...S, form:'round', D, ...extra });
  for(const [name, kanal, konfig, soll] of [
    ['Buche 25 rund Ø 70 = 107,90 + 39,99', 'eur', R(70), 147.89],
    ['Buche 25 rund Ø 110 = 154,90 + 49,99', 'eur', R(110), 204.89],
    ['Buche 25 rund Ø 150 = 220,90 + 79,99', 'eur', R(150), 300.89],
    ['Buche 25 rund Ø 70 PLN: Deckel Lager Ø 100 = 304,90', 'pln', R(70), 304.9],
    ['Buche 25 rund Ø 110 PLN = 361,90 + 212,90', 'pln', R(110), 574.8],
    ['Schwarz 25 100x60 PLN, kein Lagerartikel: Tabellenpreis', 'pln', { ...S, form:'rect', L:60, B:100, dekor:'schwarz' }, 265.9],
    ['36 mm 140x80 PLN: Tabellenpreis', 'pln', { ...S, form:'rect', L:140, B:80, thick:'36' }, 549.9],
    ['Schwarz 18 rund Ø 60 = 25,90 + 39,99', 'eur', R(60, { thick:'18', dekor:'schwarz' }), 65.89],
  ]){
    try{ const x = await checkout({ kanal, sprache: kanal==='pln'?'pl':'de', preis:soll, konfig }, env, null);
      check('Rund-Aufpreis: '+name, x.preis===soll, x); }
    catch(e){ check('Rund-Aufpreis: '+name, false, e.message); }
  }
  try{ await checkout({ kanal:'eur', preis:107.9, konfig:R(70) }, env, null); check('Rund-Aufpreis: alter Preis Ø 70 (107,90) abgelehnt', false); }
  catch(e){ check('Rund-Aufpreis: alter Preis Ø 70 (107,90) abgelehnt (409)', e.status===409, e.message); }
}

/* ⑧f Vorrat (08.09.): vorgewaermte Reserve wird umgeschrieben statt frisch angelegt; Vorrat wird im Hintergrund aufgefuellt */
reserven = ['gid://shopify/ProductVariant/5001', 'gid://shopify/ProductVariant/5002']; aufrufe = []; storefront = [];
r = await warenkorb({ version:'1.17.8', kanal:'eur', sprache:'de', preis:199.8, konfig:S }, env, null);
const umCall = aufrufe.find(a=>/productVariantsBulkUpdate/.test(a.query)), anlegeCalls = aufrufe.filter(a=>/productVariantsBulkCreate/.test(a.query)), profilCalls = aufrufe.filter(a=>/deliveryProfileUpdate/.test(a.query));
check('Vorrat: Reserve umgeschrieben, keine Konfig-Variante frisch angelegt', umCall && reserven.includes(umCall.variables.v[0].id) && r.variantId===umCall.variables.v[0].id && r.vorrat===true, { r: r.variantId, um: umCall && umCall.variables.v[0].id });
const u0 = umCall && umCall.variables.v[0];
check('Vorrat: Umschreiben setzt Name, PLN-Preis, feste ERP-SKU, kaufbar (tracked false, CONTINUE), Gewicht, Dekorbild', u0 && /^Möbelplatte · Buche · 25 mm · L-Form 200 × 90 cm · #/.test(u0.optionValues[0].name) && +u0.price>500 && u0.inventoryItem.sku==='NM-MP-BUK-25' && u0.inventoryItem.tracked===false && u0.inventoryPolicy==='CONTINUE' && u0.inventoryItem.measurement.weight.value>25 && u0.mediaId==='gid://shopify/MediaImage/62075442561370', u0);
check('Vorrat: EUR-Festpreis gesetzt; 200x90 haengt die Reserve ins grosse Profil um', aufrufe.some(a=>/priceListFixedPricesAdd/.test(a.query)) && profilCalls.some(p=>p.variables.id==='gid://shopify/DeliveryProfile/138357965146' && p.variables.p.variantsToAssociate.includes(r.variantId)), profilCalls.map(p=>p.variables));
check('Vorrat: Kaufbarkeits-Probe per cartCreate auch ohne sofort, Nachkontrolle des Namens', storefront.length===1 && storefront[0].b.variables.in.lines[0].merchandiseId===r.variantId && aufrufe.some(a=>/productVariant\(id/.test(a.query)), storefront.length);
const nach = anlegeCalls.find(a=>a.variables.v.length>1);
check('Vorrat: 10 Reserven nachgelegt (Ziel 12, 2 vorhanden) — SKU KFG-RESERVE-, nicht kaufbar (tracked, DENY, 0,00), Versandprofil zugeordnet', nach && nach.variables.v.length===10 && nach.variables.v.every(v=>/^KFG-RESERVE-[A-Za-z0-9]{8}$/.test(v.inventoryItem.sku) && v.inventoryItem.tracked===true && v.inventoryPolicy==='DENY' && v.price==='0.00' && /^Reserviert · /.test(v.optionValues[0].name)) && profilCalls.some(p=>p.variables.p.variantsToAssociate.length===10), nach && nach.variables.v.length);

/* ⑧g Zwei Klicks auf dieselbe Reserve: Nachkontrolle sieht fremden Namen → 409, Variante bleibt (gehoert dem anderen) */
nameNachher = 'Möbelplatte · Buche · 25 mm · L-Form 200 × 90 cm · #zzzz'; aufrufe = [];
try{ await warenkorb({ kanal:'eur', konfig:S }, env, null); check('Reserve doppelt → Fehler', false); }
catch(e){ check('Reserve doppelt vergeben → 409, nicht geloescht', e.status===409 && !aufrufe.some(a=>/productVariantsBulkDelete/.test(a.query)), e.message); }
nameNachher = null;

/* ⑧h Vorrat leer, frische Variante: Warenkorb-Backend meldet 2× "ausverkauft", dann kaufbar → trotzdem Erfolg */
reserven = []; storefront = []; warenkorbLeerBis = 2; aufrufe = [];
r = await warenkorb({ kanal:'pln', sprache:'pl', konfig:S, sofort:true }, env, null);
check('Frisch angelegt: Probe wiederholt bis Menge 1, dann checkoutUrl', storefront.length===3 && r.checkoutUrl && r.vorrat===false && aufrufe.some(a=>/productVariantsBulkCreate/.test(a.query) && a.variables.v.length===1), storefront.length);
warenkorbLeerBis = 0;

/* ⑨ Bauchausschnitt (v1.19.0 Trapez, v1.20.0 Welle): der Worker muss die Form annehmen,
   denselben Preis rechnen wie der Konfigurator und die Kontur in die Zeichnung geben. */
{
  const B0 = (bs) => ({ ...S, form:'bauch', bsR:[0,0,0,0,0,0],
    bs:{ L:200, BR:90, a:55, b:55, c:60, t:15, w1:135, w2:135, mittig:false, treiber:'b', art:'trapez', ...bs } });
  for(const [name, bs, soll] of [['Trapez 200x90', {}, 236.70], ['Welle 130x90', {L:130,BR:90,a:20,b:21,t:11,art:'welle'}, 136.80]]){
    aufrufe = []; reserven = ['gid://shopify/ProductVariant/900001']; storefront = [];
    let r2 = null, f2 = null;
    try { r2 = await warenkorb({ kanal:'eur', konfig:B0(bs), preis:soll }, env, null); } catch(e){ f2 = e; }
    check(`Bauchausschnitt ${name}: angenommen, Preis ${soll.toFixed(2)}`, !f2 && r2 && Math.abs(r2.preis-soll)<0.005, f2 ? f2.message : (r2&&r2.preis));
    check(`Bauchausschnitt ${name}: Form & Maß im Attribut`, !!r2 && r2.attribute.some(a2=>a2.key==='Form & Maß' && /Bauchausschnitt/.test(a2.value)),
      r2 && (r2.attribute.find(a2=>a2.key==='Form & Maß')||{}).value);
    /* 10.09.2026: bs/bsR fehlten in den Rohdaten. Faellt der KV-Eintrag weg, baut
       konfigAusAttributen daraus die Platte — ohne bs zeichnete sie den Standard-
       Trapez statt der bestellten Mulde. Eine falsche Zeichnung, keine fehlende. */
    { const rohB = !r2 ? '' : r2.attribute.filter(a2=>/^_kfg_konfig_\d+$/.test(a2.key))
        .sort((x,y)=>+x.key.slice(12)-+y.key.slice(12)).map(a2=>a2.value).join('');
      let kb=null; try{ kb=JSON.parse(rohB); }catch(e){ kb=null; }
      const soll2 = B0(bs).bs;
      check(`Bauchausschnitt ${name}: bs vollstaendig in den Rohdaten`,
        !!kb && !!kb.bs && kb.bs.art===soll2.art && +kb.bs.L===+soll2.L && +kb.bs.BR===+soll2.BR
        && +kb.bs.a===+soll2.a && +kb.bs.b===+soll2.b && +kb.bs.t===+soll2.t && Array.isArray(kb.bsR) && kb.bsR.length===6,
        kb && JSON.stringify(kb.bs));
      check(`Bauchausschnitt ${name}: Rohdaten passen in 8 Attribute`, rohB.length<=8*240, rohB.length); }
  }
  /* Falscher Preis muss weiterhin auffliegen */
  let f3 = null;
  try { await warenkorb({ kanal:'eur', konfig:B0({}), preis:99.90 }, env, null); } catch(e){ f3 = e; }
  check('Bauchausschnitt: falscher Preis wird abgewiesen', !!f3 && f3.status===409, f3 && f3.message);
  /* Grenzen: zu schmale Mulde bei der Welle */
  let f4 = null;
  try { await warenkorb({ kanal:'eur', konfig:B0({L:130,a:60,b:60,art:'welle'}), preis:100 }, env, null); } catch(e){ f4 = e; }
  check('Bauchausschnitt Welle: zu schmale Mulde wird abgewiesen', !!f4, f4 && f4.message);
}

/* ⑫ Fester ERP-Schluessel (Maks, 21.09.): Subiekt erkennt Artikel nur an EAN oder
   Symbol (max. 20 Zeichen). Jede Konfiguration haengt jetzt an einem festen Schluessel
   je Material/Dekor/Staerke; das Individuelle steht in den Eigenschaften. */
{
  const kat = JSON.parse(fs.readFileSync(path.join(hier, '../src/sku-katalog.json'), 'utf8'));
  const varianten = JSON.parse(fs.readFileSync(path.join(hier, '../src/varianten.json'), 'utf8'));
  const eintraege = Object.entries(kat).filter(([k]) => k.includes('|'));
  const skus = eintraege.map(([, e]) => e.sku);
  check('ERP: 66 Schluessel, alle SKUs eindeutig und hoechstens 20 Zeichen (Subiekt-Symbol)',
    eintraege.length===66 && new Set(skus).size===66 && skus.every(x=>/^NM-[A-Z]{2,3}-[A-Z]{3}-\d{2}$/.test(x) && x.length<=20), skus.filter(x=>x.length>20));
  const dicken = { dekor:['18','25','36'], mpx:['21','40'], mpx_hpl:['21','40'], compact:['12'], szwal:['21'] };
  const fehlend = Object.keys(varianten).filter(k=>k.includes('|')).flatMap(k => dicken[k.split('|')[0]].map(st => `${k}|${st}`)).filter(k => !kat[k] || !kat[k].sku);
  check('ERP: jede Basisvariante x Staerke hat einen Schluessel', fehlend.length===0, fehlend);
  check('ERP: EAN-Felder leer oder 8–14 Ziffern', eintraege.every(([, e]) => e.ean==='' || /^\d{8,14}$/.test(e.ean)));

  /* Warenkorb-Weg: feste SKU statt KFG-<token>, Schluessel auch als Eigenschaft */
  reserven = []; aufrufe = []; storefront = [];
  const r1 = await warenkorb({ kanal:'eur', sprache:'de', konfig:S }, env, null);
  const anl = aufrufe.find(a=>/productVariantsBulkCreate/.test(a.query) && a.variables.v.length===1);
  check('ERP: Möbelplatte Buche 25 → SKU NM-MP-BUK-25, EAN 5908453749598 als Barcode (Monika 08.10.)', anl && anl.variables.v[0].inventoryItem.sku==='NM-MP-BUK-25' && anl.variables.v[0].barcode==='5908453749598', anl && anl.variables.v[0]);
  check('ERP: _kfg_sku und _kfg_ean als Eigenschaft', r1.attribute.some(a=>a.key==='_kfg_sku' && a.value==='NM-MP-BUK-25') && r1.attribute.some(a=>a.key==='_kfg_ean' && a.value==='5908453749598'));
  check('ERP: alle 66 Schluessel tragen einen EAN mit gueltiger Pruefziffer', eintraege.every(([, e]) => /^\d{13}$/.test(e.ean) && (()=>{const d=[...e.ean].map(Number);return (10-(d.filter((_,i)=>i%2===0&&i<12).reduce((a,b)=>a+b,0)+3*d.filter((_,i)=>i%2===1&&i<12).reduce((a,b)=>a+b,0))%10)%10===d[12];})()), eintraege.filter(([, e]) => !/^\d{13}$/.test(e.ean)).map(([k])=>k));
  check('ERP: Name traegt weiter das #Token-Kuerzel (Kennung des Klicks)', /#[A-Za-z0-9]{4}$/.test(anl.variables.v[0].optionValues[0].name), anl.variables.v[0].optionValues[0].name);

  /* Mit eingetragenem EAN wandert er als Barcode auf die Variante und als Eigenschaft mit */
  const SKU_KATALOG = (await import('../src/sku-katalog.json', { with: { type: 'json' } })).default;
  const alt = SKU_KATALOG['dekor|buk|25'].ean; SKU_KATALOG['dekor|buk|25'].ean = '5908453799991';
  reserven = ['gid://shopify/ProductVariant/5009']; aufrufe = []; storefront = [];
  const r2 = await warenkorb({ kanal:'pln', sprache:'pl', konfig:S }, env, null);
  const um2 = aufrufe.find(a=>/productVariantsBulkUpdate/.test(a.query));
  check('ERP: EAN aus dem Katalog wird Barcode der Variante (auch beim Umschreiben einer Reserve)', um2 && um2.variables.v[0].barcode==='5908453799991' && um2.variables.v[0].inventoryItem.sku==='NM-MP-BUK-25', um2 && um2.variables.v[0]);
  check('ERP: _kfg_ean als Eigenschaft', r2.attribute.some(a=>a.key==='_kfg_ean' && a.value==='5908453799991'));
  SKU_KATALOG['dekor|buk|25'].ean = alt;

  /* Andere Kombinationen treffen ihren eigenen Schluessel */
  reserven = []; aufrufe = [];
  await warenkorb({ kanal:'eur', konfig:Object.assign({}, S, { mat:'compact', dekor:'czarny', thick:'12', form:'rect', L:123, B:61 }) }, env, null);
  const anlC = aufrufe.find(a=>/productVariantsBulkCreate/.test(a.query) && a.variables.v.length===1);
  check('ERP: Compact Schwarz 12 → NM-CP-CZA-12', anlC && anlC.variables.v[0].inventoryItem.sku==='NM-CP-CZA-12', anlC && anlC.variables.v[0].inventoryItem.sku);
  reserven = []; aufrufe = [];
  await warenkorb({ kanal:'eur', konfig:Object.assign({}, S, { mat:'mpx', mpxSurface:'natur', thick:'40', form:'rect', L:123, B:61 }) }, env, null);   /* kein Lagermass */
  const anlM = aufrufe.find(a=>/productVariantsBulkCreate/.test(a.query) && a.variables.v.length===1);
  check('ERP: Multiplex natur 40 → NM-MPX-NAT-40', anlM && anlM.variables.v[0].inventoryItem.sku==='NM-MPX-NAT-40', anlM ? anlM.variables.v[0] : aufrufe.map(a=>a.query.slice(0,40)));

  /* Rueckfall (Draft Order): eigene Position bekommt die SKU */
  aufrufe = [];
  await checkout({ kanal:'eur', sprache:'de', konfig:S }, env, null);
  const dr = aufrufe.find(a=>/draftOrderCreate/.test(a.query));
  const li = dr && dr.variables.input.lineItems[0];
  check('ERP: Rueckfall-Position traegt sku NM-MP-BUK-25 und _kfg_sku', li && li.sku==='NM-MP-BUK-25' && li.customAttributes.some(a=>a.key==='_kfg_sku' && a.value==='NM-MP-BUK-25'), li && { sku: li.sku });
}

/* ⑬ Versandstaffel (Sascha 24.09., Betraege seit 18.11.): unter 150 cm 29,99 / 124,90, ab 150 cm laengster
   Seite 49,99 / 199,90 — Rechteck, L-Form, Bauch und rund gleich behandelt. */
{
  const klein = Object.assign({}, S, { form:'rect', L:120, B:60 }), breit = Object.assign({}, S, { form:'rect', L:100, B:150 }), rund = Object.assign({}, S, { form:'round', D:150 });
  reserven = ['gid://shopify/ProductVariant/5011']; aufrufe = []; storefront = [];
  const rk = await warenkorb({ kanal:'eur', konfig:klein }, env, null);
  check('Versand: 120x60 bleibt bei 19,99 und im 19,99-Profil (Reserve wird nicht umgehaengt)', !aufrufe.some(a=>/deliveryProfileUpdate/.test(a.query) && a.variables.p.variantsToAssociate.includes(rk.variantId)), aufrufe.filter(a=>/deliveryProfileUpdate/.test(a.query)).map(a=>a.variables));
  aufrufe = [];
  await checkout({ kanal:'eur', konfig:klein }, env, null);
  const dk = aufrufe.find(a=>/draftOrderCreate/.test(a.query));
  check('Versand: Draft Order 120x60 → 29,99 pauschal', dk && dk.variables.input.shippingLine.price==='29.99' && /pauschal/.test(dk.variables.input.shippingLine.title) && !/150/.test(dk.variables.input.shippingLine.title), dk && dk.variables.input.shippingLine);
  aufrufe = [];
  await checkout({ kanal:'pln', sprache:'pl', konfig:breit }, env, null);
  const db = aufrufe.find(a=>/draftOrderCreate/.test(a.query));
  check('Versand: 100x150 (Breite zaehlt) PL → 149,90 zl', db && db.variables.input.shippingLine.price==='149.90' && /od 150 cm/.test(db.variables.input.shippingLine.title), db && db.variables.input.shippingLine);
  reserven = []; aufrufe = []; storefront = [];
  const rr = await warenkorb({ kanal:'eur', konfig:rund }, env, null);
  const pr = aufrufe.filter(a=>/deliveryProfileUpdate/.test(a.query) && a.variables.p.variantsToAssociate.includes(rr.variantId));
  check('Versand: rund Ø 150 frisch angelegt → nur ins grosse Profil', pr.length===1 && pr[0].variables.id==='gid://shopify/DeliveryProfile/138357965146', pr.map(p=>p.variables.id));
  aufrufe = [];
  await checkout({ kanal:'eur', konfig:Object.assign({}, S, { form:'rect', L:149, B:80 }) }, env, null);
  const d149 = aufrufe.find(a=>/draftOrderCreate/.test(a.query));
  check('Versand: 149x80 knapp darunter → 29,99', d149 && d149.variables.input.shippingLine.price==='29.99', d149 && d149.variables.input.shippingLine);
  /* 08.12.2026: 120 bis 149 cm ins Profil mit Oesterreich-Spedition (250 EUR) */
  const MITTEL = 'gid://shopify/DeliveryProfile/138513482074';
  for(const [name, k, soll] of [
    ['rect 130x80', { form:'rect', L:130, B:80 }, MITTEL],
    ['rect 120x75 (genau 120, kein Lagerformat)', { form:'rect', L:120, B:75 }, MITTEL],
    ['rect 119x80', { form:'rect', L:119, B:80 }, null],
    ['rect 160x80', { form:'rect', L:160, B:80 }, 'gid://shopify/DeliveryProfile/138357965146'],
  ]){
    reserven = []; aufrufe = []; storefront = [];
    const r = await warenkorb({ kanal:'eur', konfig:Object.assign({}, S, k) }, env, null);
    const zu = aufrufe.filter(a=>/deliveryProfileUpdate/.test(a.query) && a.variables.p.variantsToAssociate.includes(r.variantId)).map(a=>a.variables.id);
    const ok_ = soll ? (zu.length===1 && zu[0]===soll) : !zu.includes(MITTEL) && !zu.includes('gid://shopify/DeliveryProfile/138357965146');
    check(`Versandprofil ${name} → ${soll ? soll.split('/').pop() : 'pauschal'}`, ok_, zu);
  }
}

/* Innenradius der L-Form nach Kundenwunsch (Kern 1.26.0, 09.12.2026): zaehlt wie
   eine gerundete Ecke (19,90), steht in Form & Maß und in den Rohdaten; zu gross → 400. */
{
  const M = { ...S, dekor:'hikora', lf:{L:120,B:170,aw:60,ah:100,pos:'vl',schnitt:'gerade',ri:600} };
  aufrufe = [];
  let r2 = await checkout({ kanal:'eur', konfig:{ ...M, lf:{ ...M.lf, ri:0 } } }, env, null);
  const ohne = r2.preis;
  r2 = await checkout({ kanal:'eur', konfig:M }, env, null);
  const li2 = letzterAufruf.variables.input.lineItems[0];
  check('Innenradius R600: Preis = ohne + 19,90', Math.abs(r2.preis-(ohne+19.9))<0.001, { ohne, mit:r2.preis });
  check('Innenradius R600: steht in Form & Maß', li2.customAttributes.some(a=>a.key==='Form & Maß' && /Innenecke R600/.test(a.value)), li2.customAttributes.find(a=>a.key==='Form & Maß'));
  check('Innenradius R600: Rohdaten tragen lf.ri', (()=>{ const t=li2.customAttributes.filter(a=>/^_kfg_konfig_\d$/.test(a.key)).sort((x,y)=>x.key.localeCompare(y.key)).map(a=>a.value).join(''); try{ return JSON.parse(t).lf.ri===600; }catch(e){ return false; } })());
  try{ await checkout({ kanal:'eur', konfig:{ ...M, lf:{ ...M.lf, ri:900 } } }, env, null); check('Innenradius 900 abgelehnt', false); }
  catch(e){ check('Innenradius 900 bei Ausklinkung 60 cm → 400', e.status===400 && /Innenradius/.test(e.message), e.message); }
  r2 = await checkout({ kanal:'eur', konfig:{ ...M, lf:{ ...M.lf, schnitt:'schraeg', ri:600 } } }, env, null);
  check('Innenradius bei Schräge ignoriert', !letzterAufruf.variables.input.lineItems[0].customAttributes.some(a=>/Innenecke R600/.test(a.value)));
}

/* HPL auf beiden Seiten (Kern 1.27.0, 09.12.2026): zweite Seite kostet denselben Zuschlag
   je m2 noch einmal (36, Hickory 47), steht in Titel, Material-Attribut und Rohdaten;
   ohne HPL oder bei Moebelplatte wird das Kennzeichen verworfen. */
{
  const M = { ...S, mat:'mpx', dekor:'buk', thick:'21', mpxSurface:'hpl', form:'rect', L:137, B:83, edges:['nicht','nicht','nicht','nicht'] };
  reserven = []; aufrufe = []; storefront = [];
  const eins = await checkout({ kanal:'eur', konfig:M }, env, null);
  const beide = await checkout({ kanal:'eur', konfig:{ ...M, hplBeide:true } }, env, null);
  const li3 = letzterAufruf.variables.input.lineItems[0];
  const natur = await checkout({ kanal:'eur', konfig:{ ...M, mpxSurface:'natur', dekor:'sperrholz-natur', hplBeide:true } }, env, null);
  const A = 1.37*0.83, d1 = eins.preis - natur.preis, d2 = beide.preis - eins.preis;
  check('HPL beidseitig: zweite Seite kostet so viel wie die erste (36 €/m², auf ,90 gerundet)', Math.abs(d1 - A*36) < 1.01 && Math.abs(d2 - A*36) < 1.01 && d2 > 30, { natur:natur.preis, eins:eins.preis, beide:beide.preis });
  check('HPL beidseitig: Titel und Material-Attribut', /Multiplex Pappel \+ HPL beidseitig/.test(li3.title) && li3.customAttributes.some(a=>a.key==='Material' && /HPL-Laminat beidseitig/.test(a.value)), li3.title);
  check('HPL beidseitig: Rohdaten tragen hplBeide', (()=>{ const t=li3.customAttributes.filter(a=>/^_kfg_konfig_\d$/.test(a.key)).sort((x,y)=>x.key.localeCompare(y.key)).map(a=>a.value).join(''); try{ return JSON.parse(t).hplBeide===true; }catch(e){ return false; } })());
  check('Kennzeichen ohne HPL verworfen: Natur bleibt Natur', !/HPL/.test(letzterAufruf.variables.input.lineItems[0].title), letzterAufruf.variables.input.lineItems[0].title);
  const hik1 = await checkout({ kanal:'eur', konfig:{ ...M, dekor:'hikora' } }, env, null), hik2 = await checkout({ kanal:'eur', konfig:{ ...M, dekor:'hikora', hplBeide:true } }, env, null);
  check('HPL beidseitig Hickory: zweite Seite 47 €/m²', Math.abs((hik2.preis-hik1.preis) - A*47) < 1.01, { hik1:hik1.preis, hik2:hik2.preis });
  const pl1 = await checkout({ kanal:'pln', konfig:M }, env, null), pl2 = await checkout({ kanal:'pln', konfig:{ ...M, hplBeide:true } }, env, null);
  check('HPL beidseitig PLN: zweite Seite 155 zł/m²', Math.abs((pl2.preis-pl1.preis) - A*155) < 1.01, { pl1:pl1.preis, pl2:pl2.preis });
}

/* Storefront drosselt den Worker (09.12.2026): Meldung nennt den Grund, die Probe faellt bei
   einer Reserve aus statt den Warenkorb zu kippen, Sofortkauf scheitert weiter, privater Token
   samt Kunden-IP wird benutzt, sobald er da ist. */
{
  const R = { ...S, form:'rect', L:100, B:70 };
  reserven = ['gid://shopify/ProductVariant/6001']; aufrufe = []; storefront = []; drosselBis = 99;
  let r3 = await warenkorb({ kanal:'eur', konfig:R }, env, null, '203.0.113.7');
  check('Drosselung + Reserve: Warenkorb kommt trotzdem, probe:false, nichts geloescht', r3.variantId==='gid://shopify/ProductVariant/6001' && r3.probe===false && !aufrufe.some(a=>/productVariantsBulkDelete/.test(a.query)), { r:r3.variantId, probe:r3.probe });
  check('Drosselung + Reserve: eine Probe, kein Nachfassen', storefront.length===1, storefront.length);
  reserven = ['gid://shopify/ProductVariant/6002']; aufrufe = []; storefront = []; drosselBis = 99;
  try{ await warenkorb({ kanal:'eur', sofort:true, konfig:R }, env, null, ''); check('Drosselung + Sofortkauf abgelehnt', false); }
  catch(e){ check('Drosselung + Sofortkauf → 502 mit Grund, Variante geloescht, drei Proben', e.status===502 && /Throttled/.test(e.message) && aufrufe.some(a=>/productVariantsBulkDelete/.test(a.query)) && storefront.length===3, e.message+' '+storefront.length); }
  reserven = ['gid://shopify/ProductVariant/6003']; aufrufe = []; storefront = []; drosselBis = 1;
  r3 = await warenkorb({ kanal:'eur', sofort:true, konfig:R }, env, null, '');
  check('Sofortkauf, Drosselung einmal, dann frei: Probe laeuft durch, checkoutUrl da', r3.probe===undefined && !!r3.checkoutUrl && storefront.length===2, { probe:r3.probe, n:storefront.length });
  check('Oeffentlicher Token ohne Secret', storefront[0].headers['X-Shopify-Storefront-Access-Token']==='sf_test' && !storefront[0].headers['Shopify-Storefront-Private-Token']);
  reserven = ['gid://shopify/ProductVariant/6004']; aufrufe = []; storefront = []; drosselBis = 0;
  await warenkorb({ kanal:'eur', konfig:R }, { ...env, STOREFRONT_PRIVATE_TOKEN:'shpat_privat' }, null, '203.0.113.7');
  const h = storefront[0].headers;
  check('Privater Token + Kunden-IP, kein oeffentlicher Kopf', h['Shopify-Storefront-Private-Token']==='shpat_privat' && h['Shopify-Storefront-Buyer-IP']==='203.0.113.7' && !h['X-Shopify-Storefront-Access-Token'], h);
  reserven = ['gid://shopify/ProductVariant/6005']; aufrufe = []; storefront = [];
  r3 = await warenkorb({ kanal:'eur', konfig:R }, { ...env, STOREFRONT_PRIVATE_TOKEN:'falsch' }, null, '203.0.113.7');
  check('Privater Token abgelehnt (401): weiter mit dem oeffentlichen, Warenkorb kommt', r3.variantId==='gid://shopify/ProductVariant/6005' && r3.probe===undefined && storefront.length===2 && storefront[1].headers['X-Shopify-Storefront-Access-Token']==='sf_test', { n:storefront.length, probe:r3.probe });
  drosselBis = 0;
}

/* Maßgrenze Möbelplatte (Kern 1.28.0, 11.12.2026): eine Seite bis 270 cm,
   die andere höchstens 160 cm, egal in welchem Feld. */
{
  const R = { ...S, form:'rect', cuts:[], presets:{} };
  for(const [name, k, gut] of [
    ['270 × 160', { L:270, B:160 }, true],
    ['160 × 270 (gedreht)', { L:160, B:270 }, true],
    ['200 × 120', { L:200, B:120 }, true],
    ['270 × 170', { L:270, B:170 }, false],
    ['200 × 200', { L:200, B:200 }, false],
    ['280 × 100', { L:280, B:100 }, false],
  ]){
    try{ await checkout({ kanal:'eur', konfig:{ ...R, ...k } }, env, null); check(`Maß ${name} erlaubt`, gut); }
    catch(e){ check(`Maß ${name} → 400`, !gut && e.status===400 && /Fertigungsbereich/.test(e.message), e.message); }
  }
  /* Multiplex (Kern 1.28.1): eine Seite bis 238, die andere bis 120 cm */
  const X = { ...R, mat:'mpx', dekor:'sperrholz-natur', thick:'21', edges:R.edges };
  for(const [name, k, gut] of [['MPX 120 × 238 (gedreht)', {L:120,B:238}, true], ['MPX 238 × 130', {L:238,B:130}, false]]){
    try{ await checkout({ kanal:'eur', konfig:{ ...X, ...k } }, env, null); check(`${name} erlaubt`, gut); }
    catch(e){ check(`${name} → 400`, !gut && e.status===400 && /Fertigungsbereich/.test(e.message), e.message); }
  }
  const M = { ...S, form:'lform', lf:{L:120,B:170,aw:60,ah:100,pos:'vl',schnitt:'gerade',ri:600} };
  try{ await checkout({ kanal:'eur', konfig:M }, env, null); check('L-Form 120 × 170 (Müller) bleibt erlaubt', true); }
  catch(e){ check('L-Form 120 × 170 (Müller) bleibt erlaubt', false, e.message); }
  try{ await checkout({ kanal:'eur', konfig:{ ...M, lf:{ ...M.lf, L:180 } } }, env, null); check('L-Form 180 × 170 abgelehnt', false); }
  catch(e){ check('L-Form 180 × 170 → 400', e.status===400, e.message); }
}

console.log(`${ok} gruen, ${bad.length} rot`); bad.forEach(b=>console.log('  ✗', b));
process.exit(bad.length?1:0);
