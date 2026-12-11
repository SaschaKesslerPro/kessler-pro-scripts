/* Baut aus dem unveraenderten Kern (dist/konfigurator.js) zwei Fassungen:
 *   node build.mjs            -> engine.js fuer die lokale Designvorschau (index.html)
 *   node build.mjs --live     -> ../dist/konfigurator-atelier.js, eine einzelne
 *                                klassische Datei fuer Webflow: Kern + Atelier-UI + CSS.
 * Der Kern selbst wird nie editiert, nur an klar benannten Ankern gepatcht. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execSync} from 'node:child_process';
import {scopeCss} from './scope-css.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
const LIVE=process.argv.includes('--live');
/* Eine einzige Quelle: der Kern im Repo. Die Vorschau bekommt dieselbe Datei,
   nur mit lokalen Pfaden - so koennen die beiden Fassungen nie auseinanderlaufen. */
const QUELLE=path.join(dir,'..','dist','konfigurator.js');
const source=fs.readFileSync(QUELLE,'utf8');
/* Liegt das Skript als Webflow-Asset statt auf jsDelivr, findet es seine eigene
   Basis nicht und faellt auf FALLBACK_BASE zurueck — von dort kommen Bilder,
   Preiskurven und Sprachdatei. Der Wert im Kern zeigt auf einen alten Commit
   ohne assets/kfg/atlas/. Frueher zog KFG_FALLBACK_BASE ihn zurecht, und genau
   das ging am 17.09. schief: 2.6.2 wurde ohne die Variable gebaut, die sieben
   KI-Dekore fielen aus, und Chromium malt an die Stelle eines kaputten <image>
   im SVG-Muster eine blaue Flaeche (Sascha: „die Platte ist blau“). Der Zeiger
   kommt deshalb jetzt aus dem Git-Stand selbst: HEAD ist beim Bauen der
   Elternteil des Commits, der das Buendel traegt — dort liegen die Bilder
   schon. Die Variable bleibt als Notausgang. */
function fallbackBasis(){
  if(process.env.KFG_FALLBACK_BASE) return process.env.KFG_FALLBACK_BASE;
  try{
    const sha=execSync('git rev-parse HEAD',{cwd:dir,encoding:'utf8'}).trim().slice(0,7);
    if(!/^[0-9a-f]{7}$/.test(sha)) throw new Error('kein Commit');
    /* Matrix, Kurven und Sprachdatei kommen live von diesem Commit. Sind sie noch
       nicht committet, wuerde das Buendel auf einen Stand OHNE die Aenderung
       zeigen (24.09.: Versandprofile fehlten). Daten zuerst committen, dann bauen. */
    const offen=execSync('git status --porcelain -- ../dist/data',{cwd:dir,encoding:'utf8'}).trim();
    if(offen) throw new Error('dist/data hat uncommittete Aenderungen:\n'+offen);
    return 'https://cdn.jsdelivr.net/gh/SaschaKesslerPro/kessler-pro-scripts@'+sha;
  }catch(e){
    throw new Error('FALLBACK_BASE laesst sich nicht bestimmen ('+e.message+'). '
      +'Setze KFG_FALLBACK_BASE auf einen gepushten Commit mit assets/kfg/atlas/.');
  }
}
const FALLBACK=LIVE?fallbackBasis():'';
let core=LIVE
  ? source.replace(/var FALLBACK_BASE = '[^']+';/,"var FALLBACK_BASE = '"+FALLBACK+"';")
  : source.replace(/var FALLBACK_BASE = '[^']+';/,"var FALLBACK_BASE = '.';");
if(LIVE) console.log('FALLBACK_BASE: '+FALLBACK+'\n  -> dieser Commit muss gepusht sein, bevor das Skript registriert wird.');
const replaceOnce=(before,after)=>{if(!core.includes(before))throw new Error('Missing original adapter anchor: '+before.slice(0,70));core=core.replace(before,after);};
replaceOnce('const $=id=>document.getElementById(id);','const ATELIER_DEFAULT=JSON.parse(JSON.stringify(S));\nconst $=id=>document.getElementById(id);');
/* Der Codex-Entwurf setzte texCm() hart auf null. Fuer die KI-Atlanten ist das
   richtig - sie zeigen 300 x 200 cm und laufen ueber die ganze Platte. Fuer alle
   anderen Dekore ist es falsch: deren Foto zeigt 40 cm Oberflaeche und wird
   gekachelt. Ueber die ganze Platte gezogen wurde aus der feinen Struktur von
   Weiss ein grobes, glaenzendes Muster (Sascha, 11.09.). */
replaceOnce("function texCm(){ const v=TEX_CM[texKey()]; return v===undefined ? 40 : v; }",
  "function texCm(){ if(atlasVon(texKey())) return null; const v=TEX_CM[texKey()]; return v===undefined ? 40 : v; }");
const atlases=JSON.parse(fs.readFileSync(path.join(dir,'texture-atlases.json'),'utf8'));
/* Live kommen die Atlanten aus demselben Commit wie das Skript, nicht vom Webflow-Host. */
const atlasJs=LIVE
  ? 'Object.fromEntries(Object.entries('+JSON.stringify(atlases)+').map(([k,v])=>[k,Object.assign({},v,{src:ASSET+v.src.replace(/^\\.\\/assets\\/kfg\\//,\'\')})]))'
  : JSON.stringify(atlases);
/* Ein fehlendes Atlas-Bild darf die Platte nicht leer lassen: ein kaputtes
   <image> im SVG-Muster malt Chromium als blaue Platzhalterflaeche. atlasVon()
   prueft jedes Atlas-Bild einmal und faellt beim Ausfall auf das gekachelte
   Dekorfoto zurueck (Sascha, 17.09.). */
replaceOnce("const TEX_THUMB = Object.fromEntries(Object.entries(TEX).map(([k,u])=>[k,u.replace('/top/','/thumb/')]));", "const TEX_THUMB = Object.fromEntries(Object.entries(TEX).map(([k,u])=>[k,u.replace('/top/','/thumb/')]));\nconst ATELIER_ATLASES="+atlasJs+`;
const ATLAS_FEHLT=Object.create(null), _atlasGeprueft=Object.create(null);
function atlasVon(k){
  const a=ATELIER_ATLASES[k]; if(!a||ATLAS_FEHLT[k]) return null;
  if(!_atlasGeprueft[k]){ _atlasGeprueft[k]=1;
    /* Dieselbe URL wie im Muster — der Browser holt sie nur einmal. */
    const im=new Image();
    im.onerror=function(){ ATLAS_FEHLT[k]=1;
      try{ drawStage(); }catch(_){}
      /* Das Atelier haengt Hinweise am Atlas (Texturtest) — es muss mitziehen. */
      try{ document.dispatchEvent(new CustomEvent('kfg:atlasfehlt',{detail:k})); }catch(_){}
    };
    im.src=a.src;
  }
  return a;
}`);
replaceOnce("function stageTex(k){ return _texOk[k] ? TEX[k] : (TEX_THUMB[k] || TEX[k]); }", "function stageTex(k){ return atlasVon(k)?.src || (_texOk[k] ? TEX[k] : (TEX_THUMB[k] || TEX[k])); }");
replaceOnce('function texPattern(x,y,T,href,pw,ph){',`function texPattern(x,y,T,href,pw,ph){
  const atlas=atlasVon(texKey());
  if(atlas){
    const d=dims(), sc=pw/d.w, tw=atlas.widthCm*sc, th=atlas.heightCm*sc;
    const ox=x-(tw-pw)/2, oy=y-(th-ph)/2;
    return '<pattern id="texPat" patternUnits="userSpaceOnUse" x="'+ox+'" y="'+oy+'" width="'+tw+'" height="'+th+'"><image href="'+atlas.src+'" width="'+tw+'" height="'+th+'" preserveAspectRatio="xMidYMid slice"/></pattern>';
  }`);
replaceOnce('const w=im.naturalWidth, h=im.naturalHeight, ix=Math.round(w*TEX_RAND), iy=Math.round(h*TEX_RAND);','const w=im.naturalWidth, h=im.naturalHeight, border=atlasVon(key)?0:TEX_RAND, ix=Math.round(w*border), iy=Math.round(h*border);');
replaceOnce('  im.src=TEX[key];','  im.onerror=function(){ if(atlasVon(key)){ ATLAS_FEHLT[key]=1; im.src=TEX[key]; } };\n  im.src=atlasVon(key)?.src||TEX[key];');
replaceOnce('for(let i=0;i<uv.count;i++) uv.setXY(i, pos.getX(i)/M+0.5, pos.getY(i)/M+0.5);','const atlas=atlasVon(texKey()), uw=atlas?atlas.widthCm/10:M, uh=atlas?atlas.heightCm/10:M;\n      for(let i=0;i<uv.count;i++) uv.setXY(i, pos.getX(i)/uw+0.5, pos.getY(i)/uh+0.5);');
/* ── Dekorwechsel baut das Gitter nicht neu (Sascha, 17.09.) ────────────────
   buildDekore() setzte bei jedem Klick das innerHTML von #dekorGrid neu. Damit
   verlor jeder der 21 Swatches sein Hintergrundbild und holte es erneut — die
   Farben flackerten, als wuerden sie nicht laden. Schlimmer: die Inline-Stile,
   mit denen das Atelier die Liste auf eine Reihe begrenzt, waren weg. Alle
   Dekore klappten kurz auf und beim naechsten sync() wieder zu. Ein Klick
   verschiebt jetzt nur die Markierung. */
replaceOnce(`    S.dekor=b.dataset.d; buildDekore(); render();`,
`    S.dekor=b.dataset.d;
    $('dekorGrid').querySelectorAll('.kfg_dekor').forEach(x=>{
      const an=x.dataset.d===S.dekor;
      x.classList.toggle('is-active',an); x.setAttribute('aria-pressed',an);
    });
    render();`);
const drawing=fs.readFileSync(path.join(dir,'drawing-adapter.js'),'utf8');
replaceOnce("const PADL=S.form==='lform'?rand:16, PADR=rand, PADB=rand;", "const PADL=S.form==='lform'?rand:16, PADR=rand, PADB=rand+(S.form==='bauch'?42:0);");
replaceOnce("inner+=dimH(x,x+pw,y+ph+30,bg.L+' cm')+dimV(x+pw+30,y,y+ph,bg.BR+' cm');", "inner+=`<path d=\"${pd}\" fill=\"none\" stroke=\"#343434\" stroke-width=\"1.8\" stroke-linejoin=\"round\" pointer-events=\"none\"/>`;\n    inner+=dimH(x,x+pw,y+ph+72,bg.L+' cm')+dimV(x+pw+30,y,y+ph,bg.BR+' cm');");
replaceOnce('function drawStage(){',drawing+'\nfunction drawStage(){');

/* ── Massband und Kabelkanal drehen mit (Sascha, 14.09.) ────────────────────
   frame3D dreht NUR die Platte um Y (three.mesh.rotation.y=rotY); Band und
   Kanal hingen als Geschwister in der Szene und blieben stehen. Schon in der
   Startansicht (rotY = -0,5) lag das Band deshalb neben der Platte in der
   Luft. Beide haengen jetzt am Mesh und machen jede Drehung mit. Das Aufraeumen
   laeuft ueber das Mesh — entsorge3D traversiert die Kinder ohnehin. */
replaceOnce(`    if(three.mesh){three.scene.remove(three.mesh);entsorge3D(three.mesh);three.mesh=null;}
    if(three.kanal){three.scene.remove(three.kanal);entsorge3D(three.kanal);three.kanal=null;}
    if(three.band){three.scene.remove(three.band);entsorge3D(three.band);three.band=null;}`,
`    if(three.mesh){three.scene.remove(three.mesh);entsorge3D(three.mesh);}
    three.mesh=null;three.kanal=null;three.band=null;`);
replaceOnce(`    three.kanal=kanal3D(depth);
    if(three.kanal) three.scene.add(three.kanal);
    three.band=massband3D(depth);
    if(three.band) three.scene.add(three.band);`,
`    three.kanal=kanal3D(depth);
    if(three.kanal) three.mesh.add(three.kanal);
    three.band=massband3D(depth);
    if(three.band) three.mesh.add(three.band);`);

/* Das gelaserte Band lag mit 1,6 cm Breite und haarfeinen Strichen auf der
   Platte — auf hellen Dekoren kaum zu erkennen. Breiter, kraeftiger, mit
   groesseren Zahlen und feinerer Textur. */
replaceOnce("  const cv=document.createElement('canvas'), pxCm=24; cv.width=Math.max(48,Math.round(len*pxCm)); cv.height=96;",
            "  const cv=document.createElement('canvas'), pxCm=32; cv.width=Math.max(64,Math.round(len*pxCm)); cv.height=128;");
/* Die Strichfarbe richtet sich nach dem Dekor: auf Schwarz waren schwarze
   Striche unsichtbar. Dazu eine schwach getoente Bahn, damit das gelaserte
   Band auch aus der Entfernung als Band zu erkennen ist. */
replaceOnce(`  g.strokeStyle='#1E1E1E'; g.fillStyle='#1E1E1E'; g.textAlign='center'; g.textBaseline='middle';
  g.font='600 26px system-ui, Arial, sans-serif';`,
`  const tint=(FLAT[(typeof SZWAL_TEX!=='undefined'&&SZWAL_TEX[S.dekor])||S.dekor]||'#d8d4cc');
  const hell=(parseInt(tint.slice(1,3),16)*0.299+parseInt(tint.slice(3,5),16)*0.587+parseInt(tint.slice(5,7),16)*0.114)>120;
  const strich=hell?'#0A0A0A':'#FFFFFF';
  if(!aufkleber){ g.fillStyle=hell?'rgba(0,0,0,.10)':'rgba(255,255,255,.16)'; g.fillRect(0,0,cv.width,cv.height); }
  g.strokeStyle=strich; g.fillStyle=strich; g.textAlign='center'; g.textBaseline='middle';
  g.font='700 34px system-ui, Arial, sans-serif';`);
replaceOnce("    const xx=(rechts?len-cm:cm)*pxCm, gross=cm%10===0, mittel=cm%5===0, h=gross?50:(mittel?34:20);\n    g.lineWidth=gross?3:1.5; g.beginPath();",
            "    const xx=(rechts?len-cm:cm)*pxCm, gross=cm%10===0, mittel=cm%5===0, h=gross?78:(mittel?52:32);\n    g.lineWidth=gross?5:3; g.beginPath();");
replaceOnce("      g.fillText(String(cm), tx, aufkleber?cv.height-24:24); }",
            "      g.fillText(String(cm), tx, aufkleber?cv.height-30:30); }");
replaceOnce("  const bw=0.16;                                                       /* 1,6 cm breit */",
            "  const bw=0.30;                                                       /* 3 cm breit — vorher 1,6 und aus der Entfernung nicht zu sehen */");
/* Auch die Draufsicht: die Striche standen auf 85 bzw. 45 Prozent Deckung. */
replaceOnce(`        stroke="#1E1E1E" stroke-width="\${gross?1:0.6}" opacity="\${gross?'.85':'.45'}"/>\`;`,
            `        stroke="#0a0a0a" stroke-width="\${gross?1.3:0.8}" opacity="\${gross?'1':'.7'}"/>\`;`);
/* Die Beschriftung des Bandes trug nur 2 px Kapsel — zu duenn fuer 9 px Schrift. */
core=core.split("style=\"font-size:9px;font-weight:500;stroke-width:2px\"").join("style=\"font-size:9.5px;font-weight:600;stroke-width:4px\"");

/* ── Abstandsmasse auf hellen Dekoren (Sascha, 14.09.) ──────────────────────
   Die Zahlen der Ausschnitt-Abstaende trugen einen Inline-Stil mit hellem Rand
   (#F2F0EB). Inline schlaegt das Stylesheet, deshalb blieb dort die weisse
   Schrift des Ateliers in einem hellen Rand stehen — auf Weiss, Alaska Weiss
   und Kiefer Weiss praktisch unsichtbar. Sie bekommen jetzt dieselbe schwarze
   Kapsel wie alle uebrigen Masszahlen. Die Hilfslinien behalten die helle
   Unterlegung (sonst verschwinden sie auf Schwarz), bekommen aber schwarze
   Striche darueber — so tragen sie auf jedem Dekor. */
replaceOnce("        const halo='paint-order:stroke;stroke:#F2F0EB;stroke-width:3px;font-size:10.5px';",
            "        const halo='paint-order:stroke;stroke:#0a0a0a;stroke-width:5px;stroke-linejoin:round;stroke-linecap:round;fill:#fff;font-size:10.5px;font-weight:500';");
replaceOnce(`        const dline=(x1,y1,x2,y2)=>\`<line x1="\${x1}" y1="\${y1}" x2="\${x2}" y2="\${y2}" stroke="#F2F0EB" stroke-width="3"/>
          <line x1="\${x1}" y1="\${y1}" x2="\${x2}" y2="\${y2}" stroke="#55524d" stroke-width="1" stroke-dasharray="2 2"/>\`;`,
`        const dline=(x1,y1,x2,y2)=>\`<line x1="\${x1}" y1="\${y1}" x2="\${x2}" y2="\${y2}" stroke="#fff" stroke-width="3.5" stroke-opacity=".9"/>
          <line x1="\${x1}" y1="\${y1}" x2="\${x2}" y2="\${y2}" stroke="#0a0a0a" stroke-width="1.2" stroke-dasharray="2 2"/>\`;`);
/* Der Umriss der Ausschnitte lag bei 38 % Schwarz — auf hellen Dekoren
   verschwand er zusammen mit der hellen Fuellung. */
core=core.split('stroke="#00000060" stroke-dasharray="5 3"').join('stroke="#0a0a0a" stroke-opacity=".72" stroke-dasharray="5 3"');

/* ── Ausschnitte auf runden Platten (Sascha, 11.09.) ─────────────────────────
   Der Kern liess Bohrungen und Ausschnitte nur auf eckigen Platten zu. Der
   Worker kann es dagegen schon: dxf.js zeichnet bei form==='rund' einen CIRCLE
   als Aussenkontur und die Ausschnitte formunabhaengig, und contour() im
   Atelier liefert fuer rund ein 240-Punkt-Polygon, mit dem validateCuts()
   laeuft. Gesperrt war also nur die Oberflaeche. Vier Stellen:

   1. Der Zeichen- und Ausschnitt-Renderblock der Draufsicht lief nur bei
      eckigen Formen. Bei rund sitzt der Kreis auf W/2, nicht auf x+pw/2 —
      der Zeichenkontext G bekommt deshalb seine eigene Huelle.
   2. plateShape() kehrte bei rund vor addCutHoles um: in 3D fehlten die Loecher.
   3. addPreset() sperrte rund pauschal. Kuechen-Ausschnitte bleiben draussen
      (Sascha: "die Sachen fuer die Kueche eher nicht"), der Rest wird in den
      Kreis gezogen statt in die umschliessende Box.
   4. setDraw() sperrte das Aufziehen eigener Ausschnitte.

   Der Kabelkanal bleibt gesperrt: kanalPunkte() laeuft entlang der Kanten der
   Rechteckplatte, das ist eine eigene Aufgabe. */
replaceOnce(`  /* Zeichnen-Kontext + eingezeichnete Ausschnitte */
  if(S.form!=='round'){
    G={x,y,sc,pw,ph,w:d.w,h:d.h};`,
`  /* Zeichnen-Kontext + eingezeichnete Ausschnitte */
  if(true){
    G=S.form==='round'?{x:W/2-pw/2,y,sc,pw,ph,w:d.w,h:d.h}:{x,y,sc,pw,ph,w:d.w,h:d.h};`);
replaceOnce("  if(S.form==='round'){ sh.absarc(0,0,w/2,0,Math.PI*2,false); return sh; }",
            "  if(S.form==='round'){ sh.absarc(0,0,w/2,0,Math.PI*2,false); addCutHoles(sh); return sh; }");
replaceOnce(`function addPreset(k){
  if(S.form==='round'){toast('Ausschnitte aktuell nur bei eckigen Formen');return;}
  const p=PRESETS[k], d=dims(), n=presetCount(k);
  let [cx,cy]=k==='maschine'?maschineStart():p.pos(d.w,d.h,n);
  const w=p.t==='c'?p.d:(k==='maschine'?maschineMass()[0]:p.w), hh=p.t==='c'?p.d:(k==='maschine'?maschineMass()[1]:p.h);
  if(w>d.w-2||hh>d.h-2){toast(p.label+' passt nicht auf diese Plattengröße');return;}
  cx=Math.max(w/2,Math.min(d.w-w/2,cx)); cy=Math.max(hh/2,Math.min(d.h-hh/2,cy));`,
`const KUECHE_NUR_ECKIG=['usb','spuele','induktion'];
function addPreset(k){
  const rund=S.form==='round';
  if(rund&&KUECHE_NUR_ECKIG.indexOf(k)>=0){toast('Küchen-Ausschnitte gibt es nur bei eckigen Platten');return;}
  const p=PRESETS[k], d=dims(), n=presetCount(k);
  let [cx,cy]=k==='maschine'?maschineStart():p.pos(d.w,d.h,n);
  const w=p.t==='c'?p.d:(k==='maschine'?maschineMass()[0]:p.w), hh=p.t==='c'?p.d:(k==='maschine'?maschineMass()[1]:p.h);
  if(w>d.w-2||hh>d.h-2){toast(p.label+' passt nicht auf diese Plattengröße');return;}
  /* Bei rund misst die Grenze radial: die halbe Diagonale des Ausschnitts muss
     mit Rest in den Kreis passen, sonst laege er halb in der Luft. */
  const R=d.w/2, halb=Math.hypot(w/2,hh/2);
  if(rund&&halb>R-1){toast(p.label+' passt nicht auf diese Plattengröße');return;}
  const inKontur=(px,py)=>rund
    ? Math.hypot(px-R,py-R)+halb<=R-0.5
    : px-w/2>=0.5&&px+w/2<=d.w-0.5&&py-hh/2>=0.5&&py+hh/2<=d.h-0.5;
  /* Zwei Rechtecke stehen frei, wenn sie sich auf einer Achse nicht ueberlappen. */
  const frei=(px,py)=>S.cuts.every(c2=>{
    if(c2.t==='k'||c2.t==='p')return true;
    const bw=(c2.t==='c'?c2.d:c2.w), bh=(c2.t==='c'?c2.d:c2.h);
    return Math.abs(px-c2.cx)>=(w+bw)/2+1 || Math.abs(py-c2.cy)>=(hh+bh)/2+1;
  });
  if(rund){
    let vx=cx-R, vy=cy-R, ab=Math.hypot(vx,vy), max=R-halb-0.5;
    if(ab>max){ if(ab<1e-6){vx=0;vy=-1;ab=1;} cx=R+vx/ab*max; cy=R+vy/ab*max; }
  } else { cx=Math.max(w/2+0.5,Math.min(d.w-w/2-0.5,cx)); cy=Math.max(hh/2+0.5,Math.min(d.h-hh/2-0.5,cy)); }
  /* Jedes Preset zaehlt in p.pos() nur seine EIGENEN Vorkommen. Kabeldurchlass
     und Armaturenbohrung landeten deshalb uebereinander und die Pruefung meldete
     sofort eine Ueberschneidung (11.09.). Der neue Ausschnitt weicht jetzt auf
     den naechsten freien Platz aus, ringweise um die Startposition. */
  if(!frei(cx,cy)){
    const schritt=Math.max(3,Math.max(w,hh)/2+1.5); let treffer=null;
    for(let ring=1;ring<=30&&!treffer;ring++)
      for(const [dx,dy] of [[0,1],[1,0],[0,-1],[-1,0],[1,1],[-1,1],[1,-1],[-1,-1]]){
        const px=Math.round((cx+dx*ring*schritt)*2)/2, py=Math.round((cy+dy*ring*schritt)*2)/2;
        if(inKontur(px,py)&&frei(px,py)){treffer=[px,py];break;}
      }
    if(!treffer){toast('Kein freier Platz mehr — verschiebe zuerst die vorhandenen Bearbeitungen');return;}
    [cx,cy]=treffer;
  }
  cx=Math.round(cx*2)/2; cy=Math.round(cy*2)/2;`);
replaceOnce("  if(v&&S.form==='round'){toast('Zeichnen aktuell nur bei eckigen Formen');return;}",
            "  if(v==='p'&&S.form==='round'){toast('Freie Kontur gibt es nur bei eckigen Platten');return;}");

/* Die Montagebohrungen lagen im Rechteck-Zweig — bei rund wurden sie berechnet
   und bezahlt, aber nicht gezeichnet. Der Worker setzt sie bei rund auf ein
   Quadrat im Kreis (adapter.js: r = (D/2 - Abstand) / SQRT2); die Vorschau
   rechnet jetzt genauso, damit Bild und Fertigung dasselbe zeigen. */
replaceOnce("    inner+=dimH(cx-r,cx+r,cy+r+30,'Ø '+S.D+' cm');",
`    inner+=dimH(cx-r,cx+r,cy+r+30,'Ø '+S.D+' cm');
    if(S.extras.bohr){
      const off=Math.max(6*sc,10), rb=(r-off)/Math.SQRT2;
      if(rb>0) [[cx-rb,cy-rb],[cx+rb,cy-rb],[cx-rb,cy+rb],[cx+rb,cy+rb]]
        .forEach(([bx,by])=>inner+=\`<circle cx="\${bx}" cy="\${by}" r="4.5" fill="#F2F0EB" stroke="#00000060"/>\`);
    }`);

const notchStart=core.indexOf('    /* in der aeusseren Ecke der Ausklinkung');
const notchEnd=core.indexOf('    if(cornerCount()>0)',notchStart);
if(notchStart<0||notchEnd<0)throw new Error('Missing notch annotation anchors');
core=core.slice(0,notchStart)+'    inner+=atelierNotchDimensions(x,y,sc,pw,ph,lg);\n'+core.slice(notchEnd);
const bauchStart=core.indexOf("    const zz=v=>(''+(Math.round(v*10)/10)).replace('.',',');",core.indexOf('function drawStage(){'));
const bauchEnd=core.indexOf('    if(cornerCount()>0)',bauchStart);
if(bauchStart<0||bauchEnd<0)throw new Error('Missing belly annotation anchors');
core=core.slice(0,bauchStart)+'    inner+=atelierBauchDimensions(x,y,sc,pw,ph,bg);\n'+core.slice(bauchEnd);
const cornerSummary='    if(cornerCount()>0) inner+=`<text class="dim-text" x="${x+8}" y="${y-10}">Ecken: ${cornerLabel()}</text>`;';
if(core.split(cornerSummary).length!==4)throw new Error('Expected three drawing corner summaries');
core=core.split(cornerSummary).join('    inner+=atelierCornerMarkers(x,y,sc,pw,ph);');
/* Layout gehoert der neuen Oberflaeche - in beiden Fassungen. */
for(const name of ['updateSticky','updateBottomBar','placeSummary']) core=core.replace(`function ${name}(){`,`function ${name}(){ return; // Layout owned by atelier UI\n`);
core=core.replace('function kopfleisteZeigen(zeigen){','function kopfleisteZeigen(zeigen){ return;\n');
core=core.replace('function weiterZu(n){','function weiterZu(n){ return;\n');
core=core.replace('Object.assign(S, patch||{}); buildAll(); render();','Object.assign(S, patch||{}); [["inL",S.L],["inB",S.B],["inD",S.D]].forEach(([id,v])=>{if($(id))$(id).value=massText(v);}); buildAll(); render();');
if(!LIVE){
  core=core.replace("const CHECKOUT_DEFAULT='https://kessler-konfigurator-checkout.kessler-konfigurator-checkout.workers.dev/checkout';","const CHECKOUT_DEFAULT='';");
  core=core.replace('function ga(ev, p){','function ga(ev, p){ return;\n');
  for(const name of ['checkoutStarten','warenkorbStarten','sofortkaufStarten']) core=core.replace(`function ${name}(){`,`function ${name}(){ toast('Diese Designvorschau löst keine Bestellung aus.'); return;\n`);
  core=core.replace("s.src='https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';","s.src='./vendor/three.min.js';");
}
core=core.replace('function render(){','function render(){ try { renderAtelierCore(); } finally { window.dispatchEvent(new CustomEvent("kfg:change")); } }\nfunction renderAtelierCore(){');
/* Nur der Live-Build braucht den Weg in den echten Warenkorb. Der Worker legt je
   Konfiguration eine Variante mit dem Stueckpreis an; die Stueckzahl geht getrennt
   als quantity an Shopyflow, der Versand danach ueber den gesamten Warenkorb. */
const LIVE_API=`,
      assetBase:function(){ return ASSET; },
      orderIntent:function(){
        const hit=nurLager()&&shopHit();
        return { body: bodyFuerWorker(), lager: hit?{variantId:'gid://shopify/ProductVariant/'+hit[1], sku:hit[2]}:null, anfrage: !kannBezahlen() && !hit };
      },
      checkout:async function(intent, menge){
        const m=Number.isSafeInteger(menge)&&menge>0?menge:1;
        if(!shopyflow()) throw new Error('Der Warenkorb des Shops ist gerade nicht erreichbar');
        if(intent && intent.lager) return inWarenkorbLegen(intent.lager.variantId, [], m);
        if(!WARENKORB_URL) throw new Error('Kein Warenkorb-Endpunkt hinterlegt');
        const ctl=new AbortController(), tm=setTimeout(()=>ctl.abort(),20000);
        try{
          const r=await fetch(WARENKORB_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(intent.body),signal:ctl.signal});
          const d=await r.json().catch(()=>null);
          if(!(r.ok && d && d.variantId)) throw new Error((d&&d.fehler)||'Der Shop hat keine Variante geliefert');
          /* Der Server rechnet selbst nach: weicht sein Preis ab, wird nichts gelegt. */
          if(isFinite(+intent.body.preis) && isFinite(+d.preis) && Math.abs(+d.preis - +intent.body.preis) > 0.011)
            throw new Error('Der Preis hat sich geändert - bitte die Platte neu prüfen');
          return await inWarenkorbLegen(d.variantId, d.attribute||[], m);
        } finally { clearTimeout(tm); }
      },
      openCart:function(){ const sf=shopyflow(); try{ if(sf && typeof sf.openCart==='function') sf.openCart(); }catch(_){} },
      inquiry:anfrageMail,
      /* Die neue Oberflaeche schreibt Text nach dem Render des Kerns - die
         Wortliste laeuft danach noch einmal darueber. Dialoge liegen an <body>
         und muessen einzeln uebergeben werden. */
      translate:function(el){ try{ uebersetze(el||undefined); }catch(_){} },
      lang:function(){ return KFG_LANG; },
      /* Erst wenn die Wortliste da ist, lohnt ein zweiter Lauf ueber die Dialoge. */
      wortlisteDa:function(){ return !!_kfgWB; },
      money:fmt,
      shipping:function(){ return versandInfo(); }`;
core=core.replace('version: VERSION,',`version: VERSION,
    atelier: {
      snapshot: function(){ return { config:JSON.parse(JSON.stringify(S)), price:calc(), standard:isStandard(), offer:needsOffer(), valid:validate(), dims:dims(), material:MATERIALS[S.mat], dekore:dekorList(), texture:TEX[texKey()], edgePhoto:edgePhoto(), edgeNames:[...new Set(S.edges.map(edgeLabel))], schweiz:schweizAn()?{svg:schweizSchnittSvg(), text:schweizText()}:null, cornerLabel:cornerLabel(), rules:rules(), cuts:S.cuts.map(c=>({label:cutTypName(c),mass:cutMass(c),price:cutPrice(c),warning:cutWarn(c)})), minEdge:cutMinEdge(), shape:S.form==='lform'?lfPts():S.form==='bauch'?bsPts():null }; },
      setView:setView, frame:frame3D, render:render, syncLink:_syncURLnow,
      workerBody:bodyFuerWorker,
      defaultConfig:function(){return JSON.parse(JSON.stringify(ATELIER_DEFAULT));},
      textureInfo:function(){return atlasVon(texKey())||null;},
      cornerDetails:atelierCornerDetails,
      outline:function(){ if(S.form==='round')return null; const g=S.form==='lform'?lfPts():S.form==='bauch'?bsPts():null; return g?roundPoly(g.pts,g.rad,g.frei):roundPath(0,0,+S.L,+S.B,S.cornerR.map(r=>r/10)); },
      material:function(k){ const b=document.querySelector('#matGrid [data-m="'+k+'"]'); if(b)b.click(); },
      shape:function(k){ const b=document.querySelector('#formChips [data-form="'+k+'"]'); if(b)b.click(); },
      preset:addPreset,
      cutLabel:cutTypName${LIVE?LIVE_API:''}
    },`);
if(LIVE){
  /* Die Datei heisst anders als der Kern - sonst faende sie ihre eigene Basis nicht
     und haenge fuer immer an FALLBACK_BASE. */
  core=core.replace("var i = me.indexOf('/dist/konfigurator.js');","var i = me.indexOf('/dist/konfigurator-atelier.js'); if(i<0) i = me.indexOf('/dist/konfigurator.js');");
  core=core.replace('script[src*="konfigurator.js"]','script[src*="konfigurator"]');
  /* Bei mehreren Platten wuerde die Schublade nach jeder Position aufspringen -
     die neue Oberflaeche oeffnet sie einmal, wenn alles uebergeben ist. */
  core=core.replace("  try{ if(typeof sf.openCart==='function') sf.openCart(); }catch(_){}\n","  /* openCart: die Atelier-Oberflaeche oeffnet den Warenkorb selbst, erst am Ende */\n");
  /* Die Stueckzahl muss bis zu Shopyflow durchgereicht werden - vorher fest 1. */
  const alt="await Promise.race([Promise.resolve(sf.addToCart({ lineItems:[{ merchandiseId: variantId, quantity:1, attributes: attribute||[] }], useShopifyId:true })), frist]);";
  if(!core.includes(alt))throw new Error('Missing inWarenkorbLegen anchor');
  core=core.replace('async function inWarenkorbLegen(variantId, attribute){','async function inWarenkorbLegen(variantId, attribute, menge){');
  core=core.replace(alt,"await Promise.race([Promise.resolve(sf.addToCart({ lineItems:[{ merchandiseId: variantId, quantity:(Number.isSafeInteger(menge)&&menge>0?menge:1), attributes: attribute||[] }], useShopifyId:true })), frist]);");
}

if(!LIVE){
  fs.writeFileSync(path.join(dir,'engine.js'),core);
  const assets=[];
  for(const [folder,name] of [['top','TEX'],['kante','KANTE']]){
   const m=source.match(new RegExp('const '+name+' = Object.fromEntries\\((\\[[^\\n]+?\\])\\.map'));
   if(!m)throw new Error('Missing asset list '+name);
   for(const key of JSON.parse(m[1])){
    assets.push(`assets/kfg/${folder}/${key}.webp`);
    if(folder==='top')assets.push(`assets/kfg/thumb/${key}.webp`);
   }
  }
  assets.push('dist/data/kfg-produktmatrix.json','dist/data/kfg-preiskurven.json');
  fs.writeFileSync(path.join(dir,'asset-manifest.json'),JSON.stringify({source:'https://cdn.jsdelivr.net/gh/SaschaKesslerPro/kessler-pro-scripts@de6f324',date:'2026-09-10',files:assets},null,2));
  console.log('Vorschau gebaut: engine.js, '+assets.length+' Quellbilder.');
}else{
  /* Ein einziges klassisches Skript: Webflow kennt keine Module in registrierten Skripten. */
  const ohneExport=t=>t.replace(/^export\s+/gm,'');
  const geometry=ohneExport(fs.readFileSync(path.join(dir,'geometry.mjs'),'utf8'));
  const warenkorb=ohneExport(fs.readFileSync(path.join(dir,'shopify-cart.mjs'),'utf8'))
    .replace(/async function addConfiguredPlate[\s\S]*?\n}\n/,'');   /* Vorlage: der Live-Weg liegt im Kern */
  let ui=fs.readFileSync(path.join(dir,'atelier.js'),'utf8').replace(/^import .*$/gm,'');
  /* Die Huelle kennt die Bild-Basis erst, wenn der Kern lebt - darum hier eingehaengt. */
  ui=ui.replace('started=true;api=window.KFG.atelier;','started=true;api=window.KFG.atelier;atelierShellAufbauen(api);');
  /* Der Entwurfskorb braucht auf der Seite einen eigenen Einstieg (der Kopf gehoert Webflow). */
  const cartKnopf='<div class="atelier_actions"><button class="text_button" id="atelierCart" data-dialog="cartDialog">'+String.fromCharCode(36)+'{svg(\'<path d="M5 7h14l1 14H4L5 7Z"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/>\')}Deine Platten<span id="cartCount">0</span></button>';
  if(!ui.includes('<button class="text_button" id="shareConfig">'))throw new Error('Missing shareConfig anchor');
  ui=ui.replace('<button class="text_button" id="shareConfig">',cartKnopf+'<button class="text_button" id="shareConfig">');
  ui=ui.replace('Konfiguration teilen</button>','Konfiguration teilen</button></div>');
  /* Webflow liefert Ueberschrift und Einleitung der Seite schon. Der Konfigurator
     wiederholte sie („Deine Tischplatte nach Maß") und schob sich selbst nach
     unten (Codex, 11.09.). Live bleibt nur die Knopfzeile stehen. */
  const introAnker='<div class="page_intro"><div><h1>Deine Tischplatte nach Maß</h1><p>Du bestimmst die Details. Wir fertigen deine Platte.</p></div>';
  if(!ui.includes(introAnker))throw new Error('Missing page_intro anchor');
  ui=ui.replace(introAnker,'<div class="page_intro is_bare">');
  const css=scopeCss(fs.readFileSync(path.join(dir,'atelier.css'),'utf8'));
  const shell=fs.readFileSync(path.join(dir,'live-shell.js'),'utf8')
    .replace('__ATELIER_CSS__',JSON.stringify(css));
  const out=core+'\n\n/* ── Atelier-Oberflaeche (Codex-Entwurf 10.09.2026, fuer Webflow gescopt) ── */\n(function(){\n'
    +'if(window.__KFG_ATELIER)return; window.__KFG_ATELIER=true;\n'
    +shell+'\n'+geometry+'\n'+warenkorb+'\n'+ui+'\n})();\n';
  fs.writeFileSync(path.join(dir,'..','dist','konfigurator-atelier.js'),out);
  console.log('Live gebaut: dist/konfigurator-atelier.js ('+Math.round(out.length/1024)+' KB, CSS '+Math.round(css.length/1024)+' KB)');
}
