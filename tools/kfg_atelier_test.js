/* Prueft die Atelier-Oberflaeche (dist/konfigurator-atelier.js) auf einer Seite, die
   sich bewusst wie Webflow verhaelt: eigene Schrift, eigene Farben, eigene Knoepfe.
   Geprueft werden Abschottung, alle vier Formen, Eckenradien, der Anfragefall,
   PL/EN und der Weg von mehreren Platten in Worker + Shopyflow.
   Start:  cd <repo> && python3 -m http.server 8765 &   dann  node tools/kfg_atelier_test.js */
const {chromium}=require(process.env.PW||'/home/claude/.npm-global/lib/node_modules/playwright');
const HOST=process.env.KFG_HOST||'http://127.0.0.1:8765';
const fs=require('fs'), path=require('path');

/* Die Spiegelseiten liegen bewusst nicht im Repo (_spiegel/ ist ausgenommen).
   Sie verhalten sich absichtlich wie Webflow: eigene Schrift, eigene Farben,
   eigene Knoepfe - und bringen einen Stub-Worker samt Stub-Shopyflow mit. */
function spiegelSchreiben(){
  const dir=path.join(__dirname,'..','_spiegel');
  fs.mkdirSync(dir,{recursive:true});
  const html=lang=>`<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Atelier auf einer Webflow-aehnlichen Seite</title>
<style>*{box-sizing:content-box}body{margin:0;font-family:Georgia,serif;background:#fffdf8;color:#333}
h1,h2,h3{font-family:Georgia,serif;color:#7a2020;margin:0 0 12px}
button{font-family:Georgia,serif;background:#7a2020;color:#fff;border:2px solid #000;padding:12px;border-radius:0}
a{color:#7a2020}p{line-height:2.2;margin:0 0 24px}
.wf-header{background:#7a2020;color:#fff;padding:20px 40px;display:flex;gap:24px;align-items:center}
.wf-footer{background:#222;color:#fff;padding:40px;margin-top:60px}
.wf-wrap{max-width:1440px;margin:0 auto;padding:0 40px}</style></head><body>
<header class="wf-header"><strong>KESSLER PRO</strong><a href="#">Shop</a><button id="wfCart">Warenkorb (0)</button></header>
<div class="wf-wrap"><h2>Webflow-\u00dcberschrift oberhalb</h2><p>Ein Absatz der Seite.</p></div>
<div class="wf-wrap"><main data-kfg-root></main></div>
<footer class="wf-footer"><h3>Webflow-Fu\u00dfzeile</h3><p>Bleibt in Georgia und dunkelrot.</p></footer>
<script>
window.__CALLS={worker:[],cart:[]};
window.Shopyflow={addToCart:function(o){window.__CALLS.cart.push(JSON.parse(JSON.stringify(o)));
  var n=window.__CALLS.cart.reduce(function(s,c){return s+c.lineItems.reduce(function(a,l){return a+l.quantity;},0);},0);
  document.getElementById('wfCart').textContent='Warenkorb ('+n+')';return Promise.resolve({ok:true});},
  openCart:function(){window.__CALLS.opened=(window.__CALLS.opened||0)+1;}};
var echt=window.fetch.bind(window);
window.fetch=function(u,o){var s=String(u&&u.url||u);
  if(s.indexOf('/warenkorb')>-1){var body=JSON.parse(o.body);window.__CALLS.worker.push(body);
    var i=window.__CALLS.worker.length;
    return Promise.resolve(new Response(JSON.stringify({variantId:'gid://shopify/ProductVariant/900000000'+i,
      preis:body.preis,attribute:[{key:'_kfg_token',value:'tok'+i},{key:'Ma\u00dfe',value:body.konfig.L+' x '+body.konfig.B+' cm'},
      {key:'Form',value:body.konfig.form}]}),{status:200,headers:{'Content-Type':'application/json'}}));}
  return echt(u,o);};
<\/script>
<script src="/dist/konfigurator-atelier.js"><\/script></body></html>`;
  for(const [lang,datei] of [['de','atelier.html'],['pl','atelier-pl.html'],['en','atelier-en.html']])
    fs.writeFileSync(path.join(dir,datei),html(lang));
}
spiegelSchreiben();
let gruen=0; const rot=[];
const pruef=(name,ok,detail)=>{ if(ok)gruen++; else rot.push(name+(detail?' — '+detail:'')); };

(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROME||'/opt/pw-browsers/chromium',
    args:['--no-sandbox','--disable-gpu','--use-gl=swiftshader']});
  const seite=async(vp,lang,mobil)=>{
    const ctx=await b.newContext({viewport:vp,isMobile:!!mobil,hasTouch:!!mobil,deviceScaleFactor:mobil?2:1});
    const p=await ctx.newPage();
    p.on('pageerror',e=>rot.push('JS-Fehler: '+e.message));
    await p.goto(`${HOST}/_spiegel/atelier${lang==='de'?'':'-'+lang}.html`,{waitUntil:'load'});
    await p.waitForFunction(()=>document.querySelector('[data-kfg-root]')?.dataset.ready==='true',{timeout:40000});
    await p.waitForTimeout(2200);
    p.klick=async s=>{await p.evaluate(x=>document.querySelector(x).click(),s);await p.waitForTimeout(450);};
    p.feld=async(s,v)=>{await p.evaluate(([x,val])=>{const e=document.querySelector(x);e.value=val;
      e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));},[s,v]);await p.waitForTimeout(650);};
    return {ctx,p};
  };

  /* ⓪ Das gescopte Stylesheet muss gueltig sein --------------------------------
     Ein Kommentar direkt vor einer At-Regel liess scope-css den @media-Block als
     Selektor behandeln — der Browser warf ihn weg, die Spaltenmasse wirkten nicht
     (11.09.). Hier gegen die gebaute Datei geprueft, nicht gegen die Quelle. */
  {
    const bundle=fs.readFileSync(path.join(__dirname,'..','dist','konfigurator-atelier.js'),'utf8');
    const css=JSON.parse(bundle.match(/var css=("(?:[^"\\]|\\.)*")/)[1]);
    const kaputt=css.match(/:is\([^)]*\)\s*@[a-z-]+/g)||[];
    pruef('⓪ keine At-Regel bekam den Scope vorangestellt', kaputt.length===0, kaputt.join(' | '));
    let tiefe=0; for(const c of css){ if(c==='{')tiefe++; else if(c==='}')tiefe--; }
    pruef('⓪ Klammern im Stylesheet ausgeglichen', tiefe===0, String(tiefe));
    pruef('⓪ alle Haltepunkte erhalten', (css.match(/@media/g)||[]).length>=16, String((css.match(/@media/g)||[]).length));
  }

  /* ① Abschottung gegen die Seite ------------------------------------------------ */
  {
    const {ctx,p}=await seite({width:1440,height:1000},'de');
    const r=await p.evaluate(()=>{
      /* Seit 11.09. bringt der Live-Build keine eigene h1 mehr mit — die Ueberschrift
         steht auf der Webflow-Seite. Geprueft wird die Schrittueberschrift. */
      const a=getComputedStyle(document.querySelector('#atelier h2'));
      const s=getComputedStyle(document.querySelector('.wf-wrap h2'));
      const k=getComputedStyle(document.getElementById('wfCart'));
      return {atelier:a.fontFamily,seite:s.fontFamily,seiteFarbe:s.color,knopf:k.backgroundColor,
        knopfRadius:k.borderRadius,eigeneH1:document.querySelectorAll('#atelier h1').length};
    });
    pruef('① Atelier nutzt Onest',/Onest/.test(r.atelier),r.atelier);
    pruef('① Live-Build ohne eigene Seitenueberschrift', r.eigeneH1===0, String(r.eigeneH1));
    pruef('① Seite behaelt ihre Schrift',/Georgia/.test(r.seite),r.seite);
    pruef('① Seite behaelt ihre Farbe',r.seiteFarbe==='rgb(122, 32, 32)',r.seiteFarbe);
    pruef('① Seitenknopf unveraendert',r.knopf==='rgb(122, 32, 32)'&&r.knopfRadius==='0px',r.knopf+' / '+r.knopfRadius);
    /* Eine direkt gesetzte Regel der Seite (h1,h2,h3{color;font-family}) schlaegt
       jede Vererbung. Ohne Riegel faerbt die Seite die Ueberschriften im
       Konfigurator und in seinen Dialogen mit (gefunden 11.09.). */
    const d=await p.evaluate(()=>{
      document.querySelector('[data-dialog="materialDialog"]').click();
      const h=getComputedStyle(document.querySelector('#materialDialog h2'));
      const a=getComputedStyle(document.querySelector('#materialDialog article h3'));
      return {h2Farbe:h.color,h2Schrift:h.fontFamily,h3Farbe:a.color};
    });
    pruef('① Seitenfarbe faerbt die Dialoge nicht',
      d.h2Farbe!=='rgb(122, 32, 32)' && d.h3Farbe!=='rgb(122, 32, 32)', JSON.stringify(d));
    pruef('① Dialogueberschrift bleibt Onest', /Onest/.test(d.h2Schrift), d.h2Schrift);
    await ctx.close();
  }

  /* ② Formen, Radien, Anfrage — Desktop und Mobil -------------------------------- */
  for(const [name,vp,mobil] of [['Desktop',{width:1440,height:1000},false],['Mobil',{width:390,height:844},true]]){
    const {ctx,p}=await seite(vp,'de',mobil);
    await p.klick('[data-step="1"]');
    for(const [form,a,bb] of [['rect','140','70'],['round','110',null],['lform','180','90'],['bauch','200','90']]){
      await p.klick(`[data-shape="${form}"]`);
      if(form==='round') await p.feld('#inD',a); else { await p.feld('#inL',a); await p.feld('#inB',bb); }
      const r=await p.evaluate(()=>({form:window.KFG.getConfig().form,
        preis:document.getElementById('atelierPrice').textContent,
        zeichnung:(document.getElementById('stage')?.innerHTML||'').length}));
      pruef(`② ${name} Form ${form}`, r.form===form && /\d/.test(r.preis) && r.zeichnung>500, JSON.stringify(r));
    }
    await p.klick('[data-shape="lform"]');
    await p.evaluate(()=>document.getElementById('cornerGroup').open=true);
    for(const [wert,erwartet] of [[0,0],[30,5],[50,5]]){
      await p.evaluate(v=>{const i=document.querySelector('#cornerBlock input');i.value=v;
        i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));},wert);
      await p.waitForTimeout(650);
      const e=await p.evaluate(()=>window.KFG.atelier.cornerDetails());
      pruef(`② ${name} L-Form R${wert}`, e.length===erwartet && e.every(c=>c.number&&c.name), JSON.stringify(e.map(c=>c.number+':R'+c.radius)));
    }
    await p.klick('[data-step="2"]');
    await p.evaluate(()=>{document.getElementById('customGroup').open=true;
      const cb=document.querySelector('#grpCustom input[type=checkbox]'); if(cb&&!cb.checked)cb.click();});
    await p.waitForTimeout(900);
    await p.klick('[data-step="3"]');
    const an=await p.evaluate(()=>({offer:window.KFG.atelier.snapshot().offer,
      knopf:document.getElementById('continueStep').textContent.trim(),
      preis:document.getElementById('atelierPrice').textContent}));
    pruef(`② ${name} Anfragefall bleibt Anfrage`, an.offer===true && /Anfrage|zapytanie|enquiry/i.test(an.knopf) && /Anfrage|request/i.test(an.preis), JSON.stringify(an));
    await ctx.close();
  }

  /* ③ Sprachen: Preis, Waehrung, keine deutschen Reste --------------------------- */
  for(const [lang,waehrung,versand] of [['de','€','49,99'],['pl','zł','149,90'],['en','€','49.99']]){   /* 163 cm → ab 150 cm 49,99 (24.09.) */
    const {ctx,p}=await seite({width:1440,height:1000},lang);
    await p.klick('[data-step="1"]'); await p.feld('#inL','163');
    await p.klick('[data-step="3"]');
    const r=await p.evaluate(()=>({preis:document.getElementById('atelierPrice').textContent,
      steuer:document.getElementById('atelierTax').textContent}));
    pruef(`③ ${lang}: Waehrung`, r.preis.includes(waehrung), r.preis);
    pruef(`③ ${lang}: Versandpauschale`, r.steuer.includes(versand), r.steuer);
    await p.klick('[data-dialog="materialDialog"]');
    const deutsch=await p.evaluate(()=>{
      const raus=[]; const de=/[äöüßÄÖÜ]|\b(der|die|das|und|oder|dein|deine|nicht|für|wählen|ändern)\b/i;
      for(const root of [document.querySelector('[data-kfg-root]'),...document.querySelectorAll('dialog.atelier_dialog')]){
        if(!root)continue;
        const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null);
        let n; while((n=w.nextNode())){const t=(n.nodeValue||'').trim(); if(t&&de.test(t))raus.push(t);}
      } return [...new Set(raus)];});
    if(lang!=='de') pruef(`③ ${lang}: keine deutschen Reste`, deutsch.length===0, deutsch.slice(0,5).join(' | '));
    await ctx.close();
  }

  /* ④ Vier gleiche + eine abweichende Platte in Worker und Shopyflow ------------- */
  {
    const {ctx,p}=await seite({width:1440,height:1000},'de');
    await p.klick('[data-step="1"]'); await p.feld('#inL','160'); await p.feld('#inB','80');
    await p.klick('[data-step="3"]'); await p.klick('#continueStep');
    await p.waitForTimeout(600);
    await p.evaluate(()=>{const i=document.querySelector('[data-quantity]');i.value=4;i.dispatchEvent(new Event('change',{bubbles:true}));});
    await p.waitForTimeout(500);
    await p.klick('[data-another-plate]');
    await p.klick('[data-step="1"]'); await p.klick('[data-shape="bauch"]');
    await p.feld('#inL','200'); await p.feld('#inB','90');
    await p.klick('[data-step="3"]'); await p.klick('#continueStep');
    await p.waitForTimeout(600);
    const vor=await p.evaluate(()=>({stueck:document.getElementById('cartCount').textContent,
      positionen:document.querySelectorAll('.cart_item').length}));
    pruef('④ Entwurfskorb: 5 Stueck in 2 Konfigurationen', vor.stueck==='5'&&vor.positionen===2, JSON.stringify(vor));
    await p.klick('[data-preview-checkout]');
    await p.waitForTimeout(2500);
    const r=await p.evaluate(()=>({
      worker:window.__CALLS.worker.map(x=>({preis:x.preis,form:x.konfig.form,L:x.konfig.L,B:x.konfig.B,version:x.version})),
      cart:window.__CALLS.cart.flatMap(c=>c.lineItems).map(l=>({id:l.merchandiseId,menge:l.quantity,
        token:(l.attributes.find(a=>a.key==='_kfg_token')||{}).value,attrs:l.attributes.length})),
      offen:window.__CALLS.opened||0, rest:document.getElementById('cartCount').textContent}));
    pruef('④ ein Worker-Aufruf je Konfiguration', r.worker.length===2, JSON.stringify(r.worker));
    pruef('④ Stueckpreis je Platte, nicht mal Menge', r.worker[0]&&r.worker[0].preis<300, JSON.stringify(r.worker.map(w=>w.preis)));
    pruef('④ Mengen getrennt uebertragen', r.cart.length===2&&r.cart[0].menge===4&&r.cart[1].menge===1, JSON.stringify(r.cart.map(c=>c.menge)));
    pruef('④ eigener Token je Konfiguration', r.cart[0]&&r.cart[1]&&r.cart[0].token&&r.cart[1].token&&r.cart[0].token!==r.cart[1].token, JSON.stringify(r.cart.map(c=>c.token)));
    pruef('④ Attribute vollstaendig uebernommen', r.cart.every(c=>c.attrs>=3), JSON.stringify(r.cart.map(c=>c.attrs)));
    pruef('④ Warenkorb genau einmal geoeffnet', r.offen===1, String(r.offen));
    pruef('④ Entwurfskorb danach leer', r.rest==='0', r.rest);
    await ctx.close();
  }

  /* ⑤ Getippte Zahlen muessen ankommen, auch ohne Enter --------------------
     Codex sah am 11.09. im Radiusfeld 100 stehen, waehrend die Konfiguration bei
     50 blieb. Die Felder des Kerns uebernehmen auf 'change' — das feuert beim
     Verlassen, also vor dem Klick auf den naechsten Knopf. Hier nachgestellt wie
     ein Mensch tippt: fokussieren, Ziffern ueber die Tastatur, KEIN Enter, direkt
     weiterklicken. Geprueft wird, was tatsaechlich im Korb und im Worker-Rumpf
     landet — nicht, was im Feld steht. */
  for(const [name,vp,mobil] of [['Desktop',{width:1440,height:1000},false],['Mobil',{width:390,height:844},true]]){
    const {ctx,p}=await seite(vp,'de',mobil);
    await p.evaluate(()=>sessionStorage.removeItem('kessler-atelier-cart'));
    await p.klick('.step_nav [data-step="2"]');
    await p.evaluate(()=>{document.getElementById('cornerGroup').open=true;
      const d=document.querySelector('.individual_corners'); if(d)d.open=true;});
    await p.waitForTimeout(500);
    await p.click('#cornerSel input[data-cr="0"]',{clickCount:3});
    await p.keyboard.type('100',{delay:50});
    const imFeld=await p.inputValue('#cornerSel input[data-cr="0"]');
    await p.klick('.step_nav [data-step="1"]');                 /* ohne Enter weiter */
    await p.click('#inL',{clickCount:3});
    await p.keyboard.type('163',{delay:50});
    const lFeld=await p.inputValue('#inL');
    await p.klick('.step_nav [data-step="3"]');
    const angezeigt=await p.evaluate(()=>document.getElementById('atelierPrice').textContent);
    await p.klick('#continueStep');
    await p.waitForTimeout(900);
    const korb=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('kessler-atelier-cart')||'[]')
      .map(i=>({L:i.config.L,r:i.config.cornerR,preis:i.price,wL:i.workerBody.konfig.L,wr:i.workerBody.konfig.cornerR})));
    const k=korb[0]||{};
    pruef(`⑤ ${name} getippter Radius kommt an`, String((k.r||[])[0])==='100', `Feld ${imFeld}, Korb ${JSON.stringify(k.r)}`);
    pruef(`⑤ ${name} getipptes Mass kommt an`, String(k.L)==='163', `Feld ${lFeld}, Korb ${k.L}`);
    pruef(`⑤ ${name} Worker-Rumpf gleich dem Korb`, String(k.wL)===String(k.L)&&JSON.stringify(k.wr)===JSON.stringify(k.r), JSON.stringify(k));
    pruef(`⑤ ${name} Preis im Korb gleich dem angezeigten`, angezeigt.includes(String(k.preis).replace('.',',')), `${angezeigt} / ${k.preis}`);
    /* Kaufabschluss in der Seite: eine Zahl, Knopf darunter, feste Leiste tritt
       zurueck, solange er zu sehen ist (Sascha, 11.09.). */
    await p.evaluate(()=>document.getElementById('reviewCta').scrollIntoView({block:'center'}));
    await p.waitForTimeout(800);
    const kauf=await p.evaluate(()=>({
      knopf:(document.getElementById('reviewAdd')||{}).textContent||'',
      gesamt:(document.querySelector('.review_total strong')||{}).textContent||'',
      leiste:(document.getElementById('atelierPrice')||{}).textContent||'',
      versandZeile:!!document.querySelector('.review_shipping'),
      versandReihe:[...document.querySelectorAll('.review_costs>div')].some(d=>/^Versand/.test(d.textContent)),
      deckung:getComputedStyle(document.querySelector('.purchase_bar')).opacity}));
    pruef(`⑤ ${name} Kaufknopf steht in der Uebersicht`, /hinzufügen|speichern|Anfrage/.test(kauf.knopf), kauf.knopf);
    pruef(`⑤ ${name} nur eine Summe — Uebersicht gleich Leiste`, kauf.gesamt.trim()===kauf.leiste.trim(), `${kauf.gesamt} / ${kauf.leiste}`);
    pruef(`⑤ ${name} Versand als Hinweis, nicht als Preiszeile`, kauf.versandZeile&&!kauf.versandReihe, JSON.stringify(kauf));
    pruef(`⑤ ${name} feste Leiste tritt zurueck`, kauf.deckung==='0', kauf.deckung);

    /* Die beiden Warenkorbzustaende muessen unterscheidbar bleiben (Codex, 11.09.) */
    if(!mobil){
      const w=await p.evaluate(()=>({titel:document.getElementById('cartDialogTitle').textContent,
        kasse:(document.querySelector('[data-preview-checkout]')||{}).textContent||'',
        knopf:document.getElementById('continueStep').textContent}));
      pruef('⑤ Sammlung und Shop-Warenkorb verschieden benannt',
        /gespeichert/.test(w.titel) && /Warenkorb des Shops/.test(w.kasse) && !/In den Warenkorb$/.test(w.knopf.trim()),
        JSON.stringify(w));
    }
    await ctx.close();
  }

  /* ══ ⑥ Weniger auf einmal (11.09.) ═══════════════════════════════════════
     Schritt 1 und 2 legten alles flach aus (gemessen 21 und 26 Bedienelemente);
     Schritt 3 trug mit 42 die meisten und wirkte trotzdem ruhig, weil sie in
     geschlossenen Gruppen lagen. Beide bekommen dasselbe Muster. Geprueft wird,
     dass geschlossen genau eine Dekorreihe steht, das gewaehlte Dekor immer
     dabei ist, der Knopf aufklappt und die Standardmasse zu starten. */
  for(const [name,vp,mobil] of [['Desktop',{width:1440,height:1000},false],['Mobil',{width:390,height:844},true]]){
    const {ctx,p}=await seite(vp,'de',mobil);
    const zu=await p.evaluate(()=>({
      sichtbar:[...document.querySelectorAll('.kfg_dekor')].filter(b=>b.getClientRects().length).length,
      gesamt:document.querySelectorAll('.kfg_dekor').length,
      aktivSichtbar:!!document.querySelector('.kfg_dekor.is-active')?.getClientRects().length,
      knopf:document.getElementById('dekorMore').textContent.trim(),
      standardZu:!document.querySelector('.standard_sizes').open,
      standardAnzahl:(document.querySelector('.standard_sizes summary i')||{}).textContent||''}));
    pruef(`⑥ ${name} geschlossen steht genau eine Dekorreihe`, zu.sichtbar===5&&zu.gesamt===10, JSON.stringify(zu));
    pruef(`⑥ ${name} gewaehltes Dekor bleibt sichtbar`, zu.aktivSichtbar, JSON.stringify(zu));
    pruef(`⑥ ${name} Knopf nennt die Gesamtzahl`, /Alle Dekore zeigen/.test(zu.knopf)&&/10/.test(zu.knopf), zu.knopf);
    pruef(`⑥ ${name} Standardmasse starten zugeklappt mit Anzahl`, zu.standardZu&&zu.standardAnzahl==='18', JSON.stringify(zu));
    /* Viele Dekore haben keinen Lagerartikel — dann darf keine leere Schublade
       stehen bleiben (Sascha, 11.09.). Kaschmir 25 mm hat null Lagergroessen (Weiss ist seit 11.12.2026 raus). */
    await p.evaluate(()=>{const b=[...document.querySelectorAll('.kfg_dekor')].find(x=>x.dataset.d==='kaszmir');b.style.display='';b.click();});
    await p.waitForTimeout(400);
    const ohne=await p.evaluate(()=>({chips:document.querySelectorAll('#quickChips .kfg_quick-chip').length,
      versteckt:document.querySelector('.standard_sizes').hidden,
      anzahl:(document.querySelector('.standard_sizes summary i')||{}).textContent}));
    pruef(`⑥ ${name} keine leere Standardmass-Schublade`, ohne.chips===0&&ohne.versteckt&&ohne.anzahl==='', JSON.stringify(ohne));
    /* Die Naehtischplatte war nur ein Textlink und ging unter — jetzt eine Karte. */
    const mat=await p.evaluate(()=>({karten:[...document.querySelectorAll('.material_choice')].map(b=>b.dataset.material),
      hilfe:(document.querySelector('.helper_button')||{}).textContent,
      rahmen:document.querySelector('.helper_button')?getComputedStyle(document.querySelector('.helper_button')).borderTopWidth:'',
      knopfRahmen:getComputedStyle(document.getElementById('dekorMore')).borderTopWidth,
      farbname:!!document.getElementById('selectedDecor')}));
    pruef(`⑥ ${name} Naehtischplatte ist eine Materialkarte`, mat.karten.join()==='dekor,mpx,compact,szwal', JSON.stringify(mat.karten));
    pruef(`⑥ ${name} Materialberatung ist ein sichtbarer Knopf`, /Welches Material passt/.test(mat.hilfe||'')&&mat.rahmen==='1px', JSON.stringify(mat));
    pruef(`⑥ ${name} Dekorknopf hat einen Rahmen`, mat.knopfRahmen==='1px', mat.knopfRahmen);
    pruef(`⑥ ${name} Farbname neben der Ueberschrift ist weg`, !mat.farbname, String(mat.farbname));
    /* Drehen geht nur in der Produktansicht. */
    const dreh=await p.evaluate(async()=>{const h=document.querySelector('#atelier .view_hint'),b3=document.getElementById('btn3d');
      /* Ohne WebGL sperrt der Kern die Produktansicht — dann nur 2D pruefen. */
      const kann3d=!b3.disabled;let drei=null;
      if(kann3d){b3.click();await new Promise(r=>setTimeout(r,400));drei=!h.hidden;}
      document.getElementById('btn2d').click();await new Promise(r=>setTimeout(r,400));
      return {kann3d,drei,zwei:!h.hidden};});
    pruef(`⑥ ${name} Drehhinweis nur in der Produktansicht`,
      !dreh.zwei && (!dreh.kann3d || dreh.drei), JSON.stringify(dreh));
    await p.evaluate(()=>{const b=[...document.querySelectorAll('.kfg_dekor')].find(x=>x.dataset.d==='buk');b.style.display='';b.click();});
    await p.waitForTimeout(300);
    await p.klick('#dekorMore');
    const auf=await p.evaluate(()=>({
      sichtbar:[...document.querySelectorAll('.kfg_dekor')].filter(b=>b.getClientRects().length).length,
      knopf:document.getElementById('dekorMore').textContent.trim()}));
    pruef(`⑥ ${name} Knopf zeigt alle Dekore`, auf.sichtbar===10&&/Weniger/.test(auf.knopf), JSON.stringify(auf));
    /* Ein Dekor aus dem hinteren Teil waehlen, wieder zuklappen — es muss stehen bleiben. */
    await p.klick('.kfg_dekor:last-of-type');
    await p.klick('#dekorMore');
    const danach=await p.evaluate(()=>({
      sichtbar:[...document.querySelectorAll('.kfg_dekor')].filter(b=>b.getClientRects().length).length,
      aktiv:document.querySelector('.kfg_dekor.is-active')?.textContent.trim(),
      aktivSichtbar:!!document.querySelector('.kfg_dekor.is-active')?.getClientRects().length}));
    pruef(`⑥ ${name} hinteres Dekor bleibt nach dem Zuklappen stehen`,
      danach.sichtbar===5&&danach.aktivSichtbar&&/Hickory/.test(danach.aktiv||''), JSON.stringify(danach));
    await ctx.close();
  }
  {
    const {ctx,p}=await seite({width:1440,height:1000},'pl',false);
    const pl=await p.evaluate(()=>({knopf:document.getElementById('dekorMore').textContent.trim(),
      standard:document.querySelector('.standard_sizes summary').textContent.trim()}));
    pruef('⑥ PL Dekorknopf uebersetzt', /Pokaż wszystkie dekory/.test(pl.knopf)&&!/Alle Dekore/.test(pl.knopf), pl.knopf);
    pruef('⑥ PL Standardmasse uebersetzt', !/Standardma/.test(pl.standard), pl.standard);
    await ctx.close();
  }
  console.log('⑥ Dichte geprueft');

  /* ══ ⑦ Ausschnitte auf runden Platten (11.09.) ════════════════════════════
     Runde Platten bekamen gar nichts: der Kern schloss den Ausschnitt-Render
     aus, addPreset() und setDraw() sperrten rund, und plateShape() kehrte vor
     addCutHoles um. Der Worker konnte es schon. Geprueft wird die Oberflaeche,
     die Geometrie und dass die Kueche weiter draussen bleibt. */
  for(const [name,vp,mobil] of [['Desktop',{width:1440,height:1000},false],['Mobil',{width:390,height:844},true]]){
    const {ctx,p}=await seite(vp,'de',mobil);
    await p.klick('.step_nav [data-step="1"]');
    await p.klick('[data-shape="round"]');
    await p.waitForTimeout(400);
    const g=await p.evaluate(()=>({bohrungen:!document.getElementById('holesGroup').hidden,
      kueche:!document.getElementById('kitchenGroup').hidden,
      individuell:!document.getElementById('customGroup').hidden,
      ecken:!document.getElementById('cornerGroup').hidden,
      notiz:!document.getElementById('roundInfo').hidden,
      kanalWeg:document.getElementById('addKanal')?document.getElementById('addKanal').hidden:true}));
    pruef(`⑦ ${name} rund: Bohrungen und Individuell offen, Kueche und Ecken zu`,
      g.bohrungen&&g.individuell&&!g.kueche&&!g.ecken&&g.notiz&&g.kanalWeg, JSON.stringify(g));

    await p.klick('.step_nav [data-step="2"]');
    await p.evaluate(()=>{document.getElementById('holesGroup').open=true;});
    await p.waitForTimeout(300);
    await p.klick('.kfg_preset[data-preset="kabel"] [data-inc]');
    await p.klick('.kfg_preset[data-preset="armatur"] [data-inc]');
    await p.klick('[data-x="bohr"]');
    await p.waitForTimeout(600);
    const r=await p.evaluate(()=>{
      const s=window.KFG.atelier.snapshot(), R=+s.config.D/2;
      const imKreis=s.config.cuts.every(c=>{const halb=c.t==='c'?c.d/2:Math.hypot(c.w/2,c.h/2);
        return Math.hypot(c.cx-R,c.cy-R)+halb<=R;});
      return {anzahl:s.config.cuts.length, imKreis, gueltig:s.valid,
        fehler:!document.getElementById('cutErrors').hidden,
        preis:s.price.total, bohr:s.config.extras.bohr,
        gezeichnet:document.querySelectorAll('#stage .kfg_cutshape').length,
        bohrkreise:[...document.querySelectorAll('#stage circle')].filter(c=>+c.getAttribute('r')===4.5).length};
    });
    pruef(`⑦ ${name} rund: zwei Ausschnitte liegen im Kreis und sind gezeichnet`,
      r.anzahl===2&&r.imKreis&&r.gezeichnet===2, JSON.stringify(r));
    pruef(`⑦ ${name} rund: keine Ueberschneidung trotz gleicher Startposition`,
      r.gueltig&&!r.fehler, JSON.stringify(r));
    pruef(`⑦ ${name} rund: Montagebohrungen im Bild wie in der Fertigung`,
      r.bohr&&r.bohrkreise===4, JSON.stringify(r));
    /* Kuechen-Ausschnitte bleiben auch ueber die API gesperrt. */
    const kueche=await p.evaluate(()=>{const vor=window.KFG.atelier.snapshot().config.cuts.length;
      const el=document.querySelector('.kfg_preset[data-preset="spuele"] [data-inc]'); if(el)el.click();
      return {vor, nach:window.KFG.atelier.snapshot().config.cuts.length};});
    pruef(`⑦ ${name} rund: Kuechen-Ausschnitt wird abgewiesen`, kueche.vor===kueche.nach, JSON.stringify(kueche));
    /* Aus dem Kreis heraus geschoben muss die Pruefung anschlagen. */
    const felder=await p.$$('#cutList .kfg_cutrow-fields input');
    if(felder[1]){
      await felder[1].click({clickCount:3});
      await p.keyboard.type('30',{delay:40});
      await p.keyboard.press('Tab');
      await p.waitForTimeout(700);
      const raus=await p.evaluate(()=>({fehler:!document.getElementById('cutErrors').hidden,
        text:document.getElementById('cutErrors').textContent.trim().slice(0,80)}));
      pruef(`⑦ ${name} rund: Ausschnitt ausserhalb des Kreises wird gemeldet`,
        raus.fehler&&/außerhalb/.test(raus.text), JSON.stringify(raus));
    }
    /* Der Worker-Rumpf muss Form, Durchmesser und die Ausschnitte tragen. */
    const body=await p.evaluate(()=>{const b=window.KFG.atelier.workerBody();
      return {form:b.konfig.form, D:b.konfig.D, cuts:(b.konfig.cuts||[]).length, bohr:b.konfig.extras.bohr};});
    pruef(`⑦ ${name} rund: Worker-Rumpf traegt Kreis und Ausschnitte`,
      body.form==='round'&&+body.D>0&&body.cuts===2&&body.bohr===true, JSON.stringify(body));
    await ctx.close();
  }
  console.log('⑦ Runde Platten geprueft');

  /* ══ ⑧ Vollbild, Masszahlen, leere Schubladen (11.09.) ════════════════════
     Drei Meldungen von Sascha: aus dem Vollbild kam man nicht mehr heraus (der
     Verkleinern-Knopf lag hinter dem Webflow-Kopf), die Masszahlen waren auf
     hellen Dekoren kaum zu lesen, und bei L-Form und Bauchausschnitt zeigte die
     Standardmass-Schublade Groessen der vorigen Form. */
  for(const [name,vp,mobil] of [['Desktop',{width:1440,height:1000},false],['Mobil',{width:390,height:844},true]]){
    const {ctx,p}=await seite(vp,'de',mobil);
    await p.klick('#expandPreview');
    await p.waitForTimeout(500);
    const voll=await p.evaluate(()=>{const b=document.getElementById('expandPreview'),r=b.getBoundingClientRect();
      const sicht=[...b.querySelectorAll('svg')].map(s=>getComputedStyle(s).display);
      return {offen:document.getElementById('atelier').classList.contains('preview_expanded'),
        sichtbar:r.width>2&&r.height>2, imBild:r.top>=0&&r.left>=0&&r.right<=innerWidth,
        obenDrauf:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('#expandPreview')!==null,
        marke:b.getAttribute('aria-label'), symbole:sicht,
        z:+getComputedStyle(document.querySelector('.work_preview')).zIndex};});
    pruef(`⑧ ${name} Vollbild: Knopf wird zum Kreuz und ist anklickbar`,
      voll.offen&&voll.sichtbar&&voll.imBild&&voll.obenDrauf&&voll.z>=9999
      &&voll.symbole[0]==='none'&&voll.symbole[1]!=='none'&&/Vollbild/.test(voll.marke||''), JSON.stringify(voll));
    await p.klick('#expandPreview');
    await p.waitForTimeout(400);
    pruef(`⑧ ${name} Vollbild: Knopf schliesst`,
      await p.evaluate(()=>!document.getElementById('atelier').classList.contains('preview_expanded')));
    await p.klick('#expandPreview');
    await p.waitForTimeout(300);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    pruef(`⑧ ${name} Vollbild: Escape schliesst`,
      await p.evaluate(()=>!document.getElementById('atelier').classList.contains('preview_expanded')));

    /* Masszahlen: weisse Schrift in schwarzer Kapsel, auf jedem Dekor gleich. */
    const zahl=await p.evaluate(()=>{const t=document.querySelector('#stage text.dim-text');
      if(!t)return null;const c=getComputedStyle(t);
      return {fill:c.fill,stroke:c.stroke,breite:parseFloat(c.strokeWidth),reihenfolge:c.paintOrder};});
    pruef(`⑧ ${name} Masszahlen weiss auf schwarzer Kapsel`,
      zahl&&/255, 255, 255/.test(zahl.fill)&&/10, 10, 10/.test(zahl.stroke)&&zahl.breite>=6&&/stroke/.test(zahl.reihenfolge),
      JSON.stringify(zahl));

    /* Standardmasse: nur wenn der Kern wirklich Groessen zeigt. */
    await p.klick('.step_nav [data-step="1"]');
    const je={};
    for(const form of ['rect','round','lform','bauch']){
      await p.klick(`[data-shape="${form}"]`);
      await p.waitForTimeout(500);
      je[form]=await p.evaluate(()=>({versteckt:document.querySelector('.standard_sizes').hidden,
        hoehe:Math.round(document.querySelector('.standard_sizes').getBoundingClientRect().height),
        anzahl:(document.querySelector('.standard_sizes summary i')||{}).textContent}));
    }
    pruef(`⑧ ${name} Standardmasse: Rechteck und Rund zeigen, L-Form und Bauch nicht`,
      !je.rect.versteckt&&!je.round.versteckt&&je.lform.versteckt&&je.bauch.versteckt
      &&je.lform.hoehe===0&&je.bauch.hoehe===0&&je.lform.anzahl===''&&je.bauch.anzahl==='',
      JSON.stringify(je));
    await ctx.close();
  }
  /* ⑧b Jede Zahl in der Buehne, auch die mit Inline-Stil (Ausschnitt-Abstaende
     und Massband), muss die schwarze Kapsel tragen — sie waren auf hellen
     Dekoren unsichtbar (Sascha, 14.09.). */
  {
    const {ctx,p}=await seite({width:1440,height:1000},'de',false);
    await p.klick('[data-material="szwal"]');
    await p.waitForTimeout(600);
    await p.evaluate(()=>{const b=[...document.querySelectorAll('.kfg_dekor')].find(x=>x.dataset.d==='sz-weiss');if(b){b.style.display='';b.click();}});
    await p.waitForTimeout(400);
    await p.klick('.step_nav [data-step="2"]');
    await p.evaluate(()=>{document.getElementById('sewingGroup').open=true;});
    await p.waitForTimeout(300);
    await p.evaluate(()=>{const b=[...document.querySelectorAll('#massbandChips button')];if(b[1])b[1].click();});
    await p.waitForTimeout(600);
    await p.evaluate(()=>document.getElementById('btn2d').click());
    await p.waitForTimeout(700);
    const texte=await p.evaluate(()=>[...document.querySelectorAll('#stage text')].map(el=>{
      const c=getComputedStyle(el);
      return {t:el.textContent.slice(0,12),fill:c.fill,stroke:c.stroke,sw:parseFloat(c.strokeWidth)};}));
    const blass=texte.filter(t=>!/255, 255, 255/.test(t.fill)||!/10, 10, 10/.test(t.stroke)||!(t.sw>=4));
    pruef('⑧b jede Zahl in der Buehne traegt die schwarze Kapsel',
      texte.length>=8&&blass.length===0, JSON.stringify({gesamt:texte.length,blass:blass.slice(0,4)}));
    await ctx.close();
  }
  /* ⑧c frame3D dreht nur das Mesh — Band und Kanal muessen daran haengen,
     sonst bleiben sie beim Drehen stehen (Sascha: "schwebt in der Luft"). */
  {
    const quelle=fs.readFileSync(path.join(__dirname,'../dist/konfigurator-atelier.js'),'utf8');
    pruef('⑧c Massband und Kabelkanal haengen am Mesh, nicht an der Szene',
      quelle.includes('three.mesh.add(three.band)')&&quelle.includes('three.mesh.add(three.kanal)')
      &&!quelle.includes('three.scene.add(three.band)')&&!quelle.includes('three.scene.add(three.kanal)'));
  }
  /* ══ ⑨ Weiter-Knopf im Fluss (17.09.) ════════════════════════════════════
     Der Knopf lag nur in der schwebenden Leiste; die nahm Sicht weg und stand
     nicht dort, wo der Schritt endet (Sascha). Jeder Schritt schliesst jetzt mit
     einer Zeile ab: links zurueck, rechts Preis und weiter. Die schwebende
     Leiste erscheint erst, wenn diese Zeile aus dem Bild ist; in Schritt 4
     uebernimmt der Kaufknopf unter der Preisaufschluesselung diese Rolle. */
  for(const [name,vp,mobil] of [['Desktop',{width:1440,height:1000},false],['Mobil',{width:390,height:844},true]]){
    const {ctx,p}=await seite(vp,'de',mobil);
    pruef(`⑨ ${name} Fortschrittstext und Musterbox sind weg`,
      await p.evaluate(()=>!document.getElementById('stepProgress')&&!document.getElementById('sampleHelp')));
    const je=[];
    for(let i=0;i<4;i++){
      if(i) await p.evaluate(i=>document.querySelector(`.step_nav [data-step="${i}"]`).click(),i);
      await p.waitForTimeout(700);
      je.push(await p.evaluate(()=>{
        const fn=document.getElementById('flowNext'), wrap=document.getElementById('flowNextWrap');
        const r=fn.getBoundingClientRect();
        return {weiterDa:!wrap.hidden, gleich:fn.innerHTML===document.getElementById('continueStep').innerHTML,
          preis:(document.getElementById('flowPrice').textContent||'').trim(),
          zurueck:!document.getElementById('backStep').hidden,
          imBild:r.right<=innerWidth&&r.left>=0};}));
    }
    pruef(`⑨ ${name} Schritt 1 bis 3 tragen den Weiter-Knopf, Schritt 4 nicht`,
      je[0].weiterDa&&je[1].weiterDa&&je[2].weiterDa&&!je[3].weiterDa, JSON.stringify(je.map(x=>x.weiterDa)));
    pruef(`⑨ ${name} Beschriftung spiegelt den echten Knopf`,
      je.slice(0,3).every(x=>x.gleich), JSON.stringify(je.map(x=>x.gleich)));
    pruef(`⑨ ${name} Preis steht in der Zeile`,
      je.slice(0,3).every(x=>/\d/.test(x.preis)), JSON.stringify(je.map(x=>x.preis)));
    pruef(`⑨ ${name} Zurueck erst ab Schritt 2`,
      !je[0].zurueck&&je[1].zurueck&&je[2].zurueck&&je[3].zurueck, JSON.stringify(je.map(x=>x.zurueck)));
    pruef(`⑨ ${name} Knopf bleibt im Bild`, je.slice(0,3).every(x=>x.imBild), JSON.stringify(je.map(x=>x.imBild)));
    /* Die Leiste erscheint erst, wenn die Zeile nach OBEN aus dem Bild ist.
       Nur unter dem Bildrand zu liegen genuegt nicht — sonst klebt sie schon
       beim Aufschlagen unten und nimmt Sicht weg (Sascha, 17.09.). Unter dem
       Konfigurator liegt auf der echten Seite noch viel Inhalt; der Spiegel
       bekommt dafuer einen Platzhalter. */
    await p.evaluate(()=>document.querySelector('.step_nav [data-step="0"]').click());
    await p.waitForTimeout(600);
    await p.evaluate(()=>{
      if(!document.getElementById('testLuft'))
        document.body.insertAdjacentHTML('beforeend','<div id="testLuft" style="height:2400px"></div>');
      window.scrollTo(0,0);
    });
    await p.waitForTimeout(700);
    const zustand=async()=>p.evaluate(()=>({
      opazitaet:getComputedStyle(document.querySelector('.purchase_bar')).opacity,
      unten:document.getElementById('flowBar').getBoundingClientRect().bottom}));
    const oben=await zustand();
    await p.evaluate(()=>document.getElementById('flowBar').scrollIntoView({block:'center'}));
    await p.waitForTimeout(700);
    const mittig=await zustand();
    await p.evaluate(()=>{const r=document.getElementById('flowBar').getBoundingClientRect();
      window.scrollBy(0,r.bottom+200);});
    await p.waitForTimeout(700);
    const vorbei=await zustand();
    pruef(`⑨ ${name} oben auf der Seite bleibt die Leiste weg`,
      oben.unten>0&&oben.opazitaet==='0', JSON.stringify(oben));
    pruef(`⑨ ${name} Zeile im Bild blendet die Leiste aus`,
      mittig.unten>0&&mittig.opazitaet==='0', JSON.stringify(mittig));
    pruef(`⑨ ${name} erst nach dem Vorbeiscrollen kommt die Leiste`,
      vorbei.unten<=0&&vorbei.opazitaet==='1', JSON.stringify(vorbei));
    await p.evaluate(()=>{document.getElementById('testLuft')?.remove();window.scrollTo(0,0);});
    await p.waitForTimeout(400);
    /* Der Knopf im Fluss loest denselben Schrittwechsel aus. */
    await p.evaluate(()=>document.querySelector('.step_nav [data-step="0"]').click());
    await p.waitForTimeout(500);
    await p.evaluate(()=>document.getElementById('flowNext').click());
    await p.waitForTimeout(800);
    pruef(`⑨ ${name} Knopf im Fluss schaltet weiter`,
      await p.evaluate(()=>!document.getElementById('panel1').hidden));
    await ctx.close();
  }
  console.log('⑨ Weiter-Knopf im Fluss geprueft');

  /* ══ ⑩ Blaue Platte und flackernde Dekore (17.09.) ════════════════════════
     2.6.2 ging mit einem falschen FALLBACK_BASE live: die Atlas-Bilder fehlten,
     und ein kaputtes <image> im SVG-Muster malt Chromium als blaue Flaeche —
     „die Platte ist blau“ (Sascha). Gleichzeitig baute jeder Dekorklick das
     Gitter per innerHTML neu: alle Swatch-Bilder luden erneut und die
     Reihen-Begrenzung des Ateliers war weg, die Dekore klappten kurz auf. */
  {
    const quelle=fs.readFileSync(path.join(__dirname,'..','dist','konfigurator-atelier.js'),'utf8');
    pruef('⑩ FALLBACK_BASE zeigt auf einen Commit mit Atlas-Bildern',
      /var FALLBACK_BASE = 'https:\/\/cdn\.jsdelivr\.net\/gh\/SaschaKesslerPro\/kessler-pro-scripts@[0-9a-f]{7}'/.test(quelle)
      &&!quelle.includes('@2ee8195'),
      (quelle.match(/var FALLBACK_BASE = '[^']*'/)||[])[0]);
    pruef('⑩ Atlas-Zugriffe laufen ueber atlasVon mit Ausfallschutz',
      quelle.includes('function atlasVon(k)')&&quelle.includes('ATLAS_FEHLT[k]=1')
      &&!/ATELIER_ATLASES\[texKey\(\)\]/.test(quelle));
    pruef('⑩ Dekorklick baut das Gitter nicht neu',
      !quelle.includes("S.dekor=b.dataset.d; buildDekore(); render();"));

    const ctx=await b.newContext({viewport:{width:1440,height:1000}});
    const p=await ctx.newPage();
    p.on('pageerror',e=>rot.push('JS-Fehler: '+e.message));
    await p.goto(`${HOST}/_spiegel/atelier.html`,{waitUntil:'load'});
    await p.waitForFunction(()=>document.querySelector('[data-kfg-root]')?.dataset.ready==='true',{timeout:40000});
    await p.waitForTimeout(2200);
    const bilder=async()=>p.evaluate(()=>({
      hrefs:[...document.querySelectorAll('#stage image')].map(i=>i.getAttribute('href')),
      notiz:!document.getElementById('textureTestNote').hidden}));
    const mitAtlas=await bilder();
    pruef('⑩ mit Atlas: ein Bild ueber die ganze Platte',
      mitAtlas.hrefs.length===1&&/\/atlas\//.test(mitAtlas.hrefs[0])&&mitAtlas.notiz,
      JSON.stringify(mitAtlas));

    /* Ein Dekorklick darf die Reihe nicht sprengen und die Knoepfe nicht
       neu bauen — sonst laden alle Bilder erneut. */
    await p.evaluate(()=>{document.querySelector('#dekorGrid .kfg_dekor').dataset.marke='1';});
    const anders=await p.evaluate(()=>{
      const alle=[...document.querySelectorAll('#dekorGrid .kfg_dekor')];
      const z=alle.find(b=>!b.classList.contains('is-active')&&b.style.display!=='none');
      z.click(); return z.dataset.d;});
    await p.waitForTimeout(600);
    const nachKlick=await p.evaluate(()=>({
      marke:!!document.querySelector('#dekorGrid .kfg_dekor')?.dataset.marke,
      sichtbar:[...document.querySelectorAll('#dekorGrid .kfg_dekor')].filter(b=>b.style.display!=='none').length,
      aktiv:document.querySelector('#dekorGrid .kfg_dekor.is-active')?.dataset.d}));
    pruef('⑩ Dekorklick laesst die Knoepfe stehen',nachKlick.marke,JSON.stringify(nachKlick));
    pruef('⑩ geschlossene Reihe bleibt bei fuenf',nachKlick.sichtbar===5,JSON.stringify(nachKlick));
    pruef('⑩ Markierung sitzt auf dem geklickten Dekor',nachKlick.aktiv===anders,
      JSON.stringify({anders,...nachKlick}));
    await ctx.close();

    /* Jetzt dasselbe mit verweigerten Atlas-Bildern: die Platte muss auf das
       gekachelte Dekorfoto zurueckfallen, nicht leer (blau) bleiben. */
    const ctx2=await b.newContext({viewport:{width:1440,height:1000}});
    await ctx2.route('**/assets/kfg/atlas/**',r=>r.abort());
    const p2=await ctx2.newPage();
    p2.on('pageerror',e=>rot.push('JS-Fehler: '+e.message));
    await p2.goto(`${HOST}/_spiegel/atelier.html`,{waitUntil:'load'});
    await p2.waitForFunction(()=>document.querySelector('[data-kfg-root]')?.dataset.ready==='true',{timeout:40000});
    await p2.waitForTimeout(3000);
    const ohneAtlas=await p2.evaluate(()=>({
      hrefs:[...document.querySelectorAll('#stage image')].map(i=>i.getAttribute('href')),
      notiz:!document.getElementById('textureTestNote').hidden}));
    pruef('⑩ ohne Atlas: gekacheltes Dekorfoto statt leerer Flaeche',
      ohneAtlas.hrefs.length===4&&ohneAtlas.hrefs.every(h=>/\/top\/|\/thumb\//.test(h))
      &&!ohneAtlas.hrefs.some(h=>/\/atlas\//.test(h)),
      JSON.stringify(ohneAtlas));
    pruef('⑩ ohne Atlas verschwindet der Texturtest-Hinweis',!ohneAtlas.notiz);
    await ctx2.close();
  }
  console.log('⑩ Atlas-Ausfall und Dekorwechsel geprueft');

  /* ══ ⑪ Versand wie an der Kasse (Sascha 24.09.) ══════════════════════════════
     Bis 1.20.x hiess jede Lagergroesse "kostenfrei" — 201 von 321 Lagerplatten
     kosten an der Shopify-Kasse aber Versand (Sperrgut nach Gewicht, Rundplatten
     pauschal). Massplatten: 19,99, ab 150 cm laengster Seite 49,99. */
  {
    const {ctx,p}=await seite({width:1440,height:1000},'de');
    const lies=async()=>p.evaluate(()=>({
      steuer:document.getElementById('atelierTax').textContent.trim(),
      versand:window.KFG.atelier.shipping(),
      standard:window.KFG.atelier.snapshot().standard}));
    /* Lagerartikel im freien Profil: 80x40 Buche 25 */
    await p.klick('[data-step="1"]'); await p.feld('#inL','80'); await p.feld('#inB','40');
    let r=await lies();
    pruef('⑪ Lager 80x40 (Profil frei): kostenfrei', r.standard&&r.versand.frei&&r.versand.betrag===0&&/kostenfrei/.test(r.steuer), JSON.stringify(r));
    /* Lagerartikel im Sperrgut-Profil: 120x60 Buche 25 = 13 kg → 6,90 */
    await p.feld('#inL','120'); await p.feld('#inB','60');
    r=await lies();
    pruef('⑪ Lager 120x60 (Sperrgut 13 kg): zzgl. 6,90 €', r.standard&&!r.versand.frei&&r.versand.art==='sperrgut'&&r.versand.betrag===6.9&&/zzgl\. 6,90 € Versand/.test(r.steuer), JSON.stringify(r));
    /* Mass unter 150: 163x60 → 19,99 */
    await p.feld('#inL','163');
    r=await lies();
    pruef('⑪ Mass 163x60: 49,99 (laengste Seite 163 ≥ 150)', !r.standard&&r.versand.art==='gross'&&r.versand.betrag===49.99&&/49,99/.test(r.steuer), JSON.stringify(r));
    await p.feld('#inL','140');
    r=await lies();
    pruef('⑪ Mass 140x60: 29,99', !r.standard&&r.versand.art==='mass'&&r.versand.betrag===29.99&&/29,99/.test(r.steuer), JSON.stringify(r));
    /* Breite zaehlt auch */
    await p.feld('#inL','100'); await p.feld('#inB','110');
    r=await lies();
    pruef('⑪ Mass 100x110 unter 150: 29,99', !r.standard&&r.versand.betrag===29.99, JSON.stringify(r));
    /* Rundplatte ab Lager: eigenes Profil 19,90 */
    await p.klick('[data-shape="round"]'); await p.feld('#inD','80');
    r=await lies();
    pruef('⑪ Lager rund Ø 80: Rundplatten-Profil 19,90', r.standard&&r.versand.art==='rund'&&r.versand.betrag===19.9, JSON.stringify(r));
    /* Uebersicht: der Hinweis nennt den Betrag des Lagerartikels */
    await p.klick('[data-step="3"]'); await p.waitForTimeout(600);
    const hinweis=await p.evaluate(()=>(document.querySelector('.review_shipping')||{}).textContent||'');
    pruef('⑪ Uebersicht nennt 19,90 € fuer die Lager-Rundplatte', /19,90 €/.test(hinweis)&&/Lagerartikel/.test(hinweis), hinweis);
    /* Vertrauenszeile im Kern (versteckt, aber gesetzt) */
    const trust=await p.evaluate(()=>[...document.querySelectorAll('.kfg_trust span')].map(x=>x.textContent).join(' | '));
    pruef('⑪ Trust-Zeile: 29,99 · ab 150 cm 49,99, kein "versandkostenfrei" mehr', /29,99 €/.test(trust)&&/ab 150 cm 49,99 €/.test(trust)&&!/versandkostenfrei/.test(trust), trust);
    await ctx.close();
    /* Polnisch: Betraege in zl, Muster uebersetzt */
    const pl=await seite({width:1440,height:1000},'pl');
    await pl.p.klick('[data-step="1"]'); await pl.p.feld('#inL','200'); await pl.p.feld('#inB','90');
    const rp=await pl.p.evaluate(()=>({steuer:document.getElementById('atelierTax').textContent.trim(), v:window.KFG.atelier.shipping()}));
    pruef('⑪ PL 200x90: 149,90 zł (seit 11.12.2026)', rp.v.betrag===149.9&&/149,90 zł/.test(rp.steuer)&&!/zzgl/.test(rp.steuer), JSON.stringify(rp));
    await pl.p.feld('#inL','120'); await pl.p.feld('#inB','60');
    const rp2=await pl.p.evaluate(()=>({steuer:document.getElementById('atelierTax').textContent.trim(), v:window.KFG.atelier.shipping()}));
    /* seit 11.12.2026: Lager in Polen 9,90 zl, ab 200 zl kostenlos (120x60 25 mm = 313,90 zl) */
    pruef('⑪ PL Lager 120x60 ab 200 zł: kostenlos, uebersetzt', rp2.v.betrag===0&&rp2.v.frei&&/bezpłatn/.test(rp2.steuer)&&!/zzgl/.test(rp2.steuer), JSON.stringify(rp2));
    /* Multiplex 21 mm 60x60 = 135,90 zl, Profil Sperrgut → 9,90 zl (25 mm 50x50 laeuft im freien Profil) */
    await pl.p.evaluate(()=>window.KFG.atelier.material('mpx'));
    await pl.p.feld('#inL','60'); await pl.p.feld('#inB','60');
    const rp3=await pl.p.evaluate(()=>({steuer:document.getElementById('atelierTax').textContent.trim(), v:window.KFG.atelier.shipping(), std:window.KFG.atelier.snapshot().standard}));
    pruef('⑪ PL Lager Multiplex 60x60 unter 200 zł: 9,90 zł', rp3.std&&rp3.v.betrag===9.9&&/9,90 zł/.test(rp3.steuer), JSON.stringify(rp3));
    await pl.ctx.close();
  }
  console.log('⑪ Versand geprueft');

  /* ══ ⑫ Multiplex + HPL ohne vier Dekore (Sascha 13.10.) ═════════════════════
     Alaska Weiss, Kiefer Weiss, Eiche Sonoma und Eiche Artison gibt es als HPL
     nicht. Die Moebelplatte behaelt alle elf. */
  {
    const {ctx,p}=await seite({width:1440,height:1000},'de');
    const dekore=async()=>p.evaluate(()=>[...document.querySelectorAll('#dekorGrid .kfg_dekor')].map(b=>b.dataset.d));
    const moebel=await dekore();
    await p.klick('[data-material="mpx"]'); await p.waitForTimeout(400);
    await p.evaluate(()=>document.querySelector('#mpxSurfaceChips [data-sf="hpl"]').click()); await p.waitForTimeout(500);
    const hpl=await dekore();
    const weg=['alaska-weiss','sosna-bielona','sonoma-eiche','eiche-artison'];
    pruef('⑫ Moebelplatte: zehn Dekore, Weiss raus (11.12.2026)', moebel.length===10&&!moebel.includes('weiss')&&weg.every(k=>moebel.includes(k)), moebel.join(','));
    /* Alter Link mit Weiss auf der Moebelplatte landet auf Alaska Weiss */
    await p.evaluate(()=>window.KFG.setConfig({mat:'dekor',dekor:'weiss'})); await p.waitForTimeout(400);
    { const dw=await p.evaluate(()=>window.KFG.getConfig().dekor); pruef('⑫ Weiss aus altem Link wird Alaska Weiss', dw==='alaska-weiss', dw); }
    /* Masse mit Komma (11.12.2026): 102,5 x 80 */
    await p.evaluate(()=>window.KFG.setConfig({mat:'dekor',dekor:'alaska-weiss',form:'rect',thick:'25'})); await p.waitForTimeout(400);
    await p.evaluate(()=>{const s=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));};s('inL','102,5');s('inB','80');});
    await p.waitForTimeout(700);
    { const k=await p.evaluate(()=>({L:window.KFG.getConfig().L,B:window.KFG.getConfig().B,typ:document.getElementById('inL').type,im:document.getElementById('inL').inputMode,fehler:document.getElementById('fL').classList.contains('is-error'),preis:document.getElementById('price').textContent}));
      pruef('⑬ Komma: 102,5 wird 102.5 cm, ohne Fehler, mit Preis', k.L===102.5&&k.B===80&&!k.fehler&&/\d/.test(k.preis)&&k.typ==='text'&&k.im==='decimal', JSON.stringify(k)); }
    pruef('⑫ Multiplex + HPL: sieben Dekore, die vier fehlen', hpl.length===7&&weg.every(k=>!hpl.includes(k))&&['weiss','buk','hikora'].every(k=>hpl.includes(k)), hpl.join(','));
    /* Alter Link mit Artison auf HPL landet auf dem ersten HPL-Dekor */
    await p.evaluate(()=>window.KFG.setConfig({mat:'mpx',mpxSurface:'hpl',dekor:'eiche-artison'})); await p.waitForTimeout(500);
    const d=await p.evaluate(()=>window.KFG.getConfig().dekor);
    pruef('⑫ Artison auf HPL aus altem Link faellt auf Weiss zurueck', d==='weiss', d);
    await ctx.close();
  }
  console.log('⑫ HPL-Dekore geprueft');

  /* ══ ⑬ Innenradius der L-Form nach Wunsch (Sascha 09.12.) ═══════════════════
     Anfrage Mueller: Eckplatte 120 x 170, Ausklinkung 60 x 100 vorne links, R600.
     Der Radius kommt aus dem geteilten Link, kostet wie eine gerundete Ecke,
     klemmt auf die Ausklinkung und faellt bei R50 auf die Fertigungsregel zurueck. */
  {
    const hash='#m=dekor&d=hikora&f=lform&t=25&ll=120&lb=170&aw=60&ah=100&lp=vl&ls=g&lr=0-0-0-0-0&li=600&e=abs%2Cabs%2Cabs%2Cabs';
    const ctx=await b.newContext({viewport:{width:1440,height:1000}}); const p=await ctx.newPage();
    p.on('pageerror',e=>rot.push('JS-Fehler: '+e.message));
    await p.goto(`${HOST}/_spiegel/atelier.html${hash}`,{waitUntil:'load'});
    await p.waitForFunction(()=>document.querySelector('[data-kfg-root]')?.dataset.ready==='true',{timeout:40000});
    await p.waitForTimeout(2200);
    p.klick=async x=>{await p.evaluate(q=>document.querySelector(q).click(),x);await p.waitForTimeout(450);};
    const lage=()=>p.evaluate(()=>{ const s=window.KFG.atelier.snapshot(), f=document.getElementById('fLI');
      return {ri:s.config.lf.ri,total:s.price.total,ecken:s.price.ecken,feld:document.getElementById('inLI').value,sichtbar:getComputedStyle(f).display!=='none',
        hash:location.hash,marke:[...document.querySelectorAll('.atelier_dimension text')].some(t=>t.textContent==='R 600'),pfad:window.KFG.atelier.outline()}; });
    const setze=async v=>{ await p.evaluate(val=>{const e=document.getElementById('inLI');e.value=val;e.dispatchEvent(new Event('input',{bubbles:true}));},v); await p.waitForTimeout(1100); };
    let l=await lage();
    pruef('⑬ Link stellt R600 wieder her, Preis 247,70', l.ri===600&&Math.abs(l.total-247.7)<0.001&&Math.abs(l.ecken-19.9)<0.001&&l.feld==='600'&&l.sichtbar, JSON.stringify(l));
    pruef('⑬ Kontur traegt einen Bogen mit Radius 60 cm', (()=>{ const m=l.pfad.match(/A ([\d.]+) ([\d.]+) 0 0 0 0,70/); return !!m&&Math.abs(+m[1]-60)<1e-6&&Math.abs(+m[2]-60)<1e-6; })(), l.pfad);
    await p.klick('.step_nav [data-step="1"]');
    l=await lage(); pruef('⑬ Masszeichnung zeigt die Marke R 600', l.marke);
    await setze('900'); l=await lage();
    pruef('⑬ 900 mm klemmt auf die Ausklinkung (600)', l.ri===600&&l.feld==='600', JSON.stringify(l));
    await setze('50'); l=await lage();
    pruef('⑬ R50 ist die Fertigungsregel: kein Aufpreis, kein li im Link', l.ri===0&&Math.abs(l.total-227.8)<0.001&&!/[#&]li=/.test(l.hash), JSON.stringify(l));
    await setze('300'); await p.klick('#lfCutChips [data-ls="schraeg"]'); await p.waitForTimeout(400);
    l=await lage();
    pruef('⑬ Schraeger Schnitt blendet das Feld aus, Innenecke zaehlt nicht mehr', !l.sichtbar&&!/[#&]li=/.test(l.hash), JSON.stringify(l));
    await ctx.close();
  }
  console.log('⑬ Innenradius geprueft');

  /* ══ ⑭ HPL auf beiden Seiten (Senior, 09.12.) ═══════════════════════════════
     Dritter Chip bei Multiplex. Die zweite Seite kostet denselben Zuschlag noch
     einmal, das Dekor bleibt beim Wechsel, der Link traegt hb=1. */
  {
    const {ctx,p}=await seite({width:1440,height:1000},'de');
    await p.klick('[data-material="mpx"]'); await p.waitForTimeout(400);
    const lage=()=>p.evaluate(()=>{ const s=window.KFG.atelier.snapshot(); window.KFG.atelier.syncLink();
      return {sf:s.config.mpxSurface,beide:!!s.config.hplBeide,dekor:s.config.dekor,total:s.price.total,hash:location.hash,
        aktiv:[...document.querySelectorAll('#mpxSurfaceChips .kfg_chip.is-active')].map(b=>b.dataset.sf).join(','),chips:document.querySelectorAll('#mpxSurfaceChips .kfg_chip').length}; });
    const natur=await lage();
    await p.klick('#mpxSurfaceChips [data-sf="hpl"]'); await p.waitForTimeout(400);
    await p.evaluate(()=>{ const b=document.querySelector('#dekorGrid .kfg_dekor[data-d="hikora"]'); if(b) b.click(); }); await p.waitForTimeout(500);
    const eins=await lage();
    await p.klick('#mpxSurfaceChips [data-sf="hpl2"]'); await p.waitForTimeout(500);
    const beide=await lage();
    pruef('⑭ drei Chips, natur aktiv am Anfang', natur.chips===3&&natur.aktiv==='natur', JSON.stringify(natur));
    pruef('⑭ beidseitig: Chip aktiv, Dekor bleibt Hickory, hb=1 im Link', beide.beide&&beide.aktiv==='hpl2'&&beide.dekor==='hikora'&&eins.dekor==='hikora'&&/[#&]hb=1/.test(beide.hash)&&!/[#&]hb=/.test(eins.hash), JSON.stringify(beide));
    pruef('⑭ zweite Seite kostet so viel wie die erste', eins.total>natur.total&&Math.abs((beide.total-eins.total)-(eins.total-natur.total))<1.01, JSON.stringify([natur.total,eins.total,beide.total]));
    await p.klick('.step_nav [data-step="3"]'); await p.waitForTimeout(600);
    const zeile=await p.evaluate(()=>document.querySelector('#panel3').textContent);
    pruef('⑭ Uebersicht nennt HPL beidseitig', /HPL beidseitig/.test(zeile));
    /* geteilter Link stellt beidseitig wieder her */
    const p2=await ctx.newPage(); await p2.goto(`${HOST}/_spiegel/atelier.html${beide.hash}`,{waitUntil:'load'});
    await p2.waitForFunction(()=>document.querySelector('[data-kfg-root]')?.dataset.ready==='true',{timeout:40000}); await p2.waitForTimeout(2000);
    const neu=await p2.evaluate(()=>{ const s=window.KFG.atelier.snapshot(); return {beide:!!s.config.hplBeide,total:s.price.total,aktiv:[...document.querySelectorAll('#mpxSurfaceChips .kfg_chip.is-active')].map(b=>b.dataset.sf).join(',')}; });
    pruef('⑭ geteilter Link: beidseitig, gleicher Preis, Chip aktiv', neu.beide&&Math.abs(neu.total-beide.total)<0.001&&neu.aktiv==='hpl2', JSON.stringify(neu));
    await ctx.close();
  }
  console.log('⑭ HPL beidseitig geprueft');

  console.log('⑧ Vollbild und Masszahlen geprueft');

  await b.close();
  console.log(`\n${gruen} Zusicherungen gruen, ${rot.length} rot`);
  if(rot.length){ rot.forEach(r=>console.log('  ✗ '+r)); process.exit(1); }
})().catch(e=>{console.error('ABBRUCH',e);process.exit(1);});
