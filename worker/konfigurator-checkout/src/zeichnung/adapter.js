/*
 * Adapter: Konfigurator-Zustand (S, cm, wie in dist/konfigurator.js) ->
 * Zeichnungsparameter (k, mm) fuer zeichnung.js und dxf.js.
 *
 * Der Zustand kommt aus der Bestellung: die Attribute _kfg_konfig_1..n einer
 * Position ergeben zusammen das JSON, das der Checkout-Worker beim Anlegen der
 * Draft Order abgelegt hat (attributeFuer in index.js).
 */

import { preisKern } from '../preis-kern.js';

const PRESET_LABEL = {
  kabel:     { de: 'Kabeldurchlass Ø60',            pl: 'Przepust kablowy Ø60',          en: 'Cable grommet Ø60' },
  kabel80:   { de: 'Kabeldurchlass Ø80',            pl: 'Przepust kablowy Ø80',          en: 'Cable grommet Ø80' },
  armatur:   { de: 'Armaturenbohrung Ø35',          pl: 'Otwór pod baterię Ø35',         en: 'Tap hole Ø35' },
  usb:       { de: 'Steckdosen-Ausschnitt',         pl: 'Wycięcie pod gniazdko',         en: 'Socket cut-out' },
  spuele:    { de: 'Spülen-Ausschnitt',             pl: 'Wycięcie pod zlew',             en: 'Sink cut-out' },
  induktion: { de: 'Induktionsfeld-Ausschnitt',     pl: 'Wycięcie pod płytę indukcyjną', en: 'Induction hob cut-out' },
  maschine:  { de: 'Ausschnitt für die Nähmaschine', pl: 'Wycięcie pod maszynę',         en: 'Sewing machine cut-out' },
};
const FREI_LABEL = {
  r: { de: 'Ausschnitt', pl: 'Wycięcie', en: 'Cut-out' },
  c: { de: 'Runder Ausschnitt', pl: 'Wycięcie okrągłe', en: 'Round cut-out' },
};

const BOHR_D = 8, BOHR_ABSTAND = 60;      // Montagebohrungen 4 x D8, 60 mm von den Kanten

/** Attribute einer Bestellposition ({key,value}[] oder Objekt) -> Konfiguration S. */
export function konfigAusAttributen(attribute) {
  const map = {};
  if (Array.isArray(attribute)) for (const a of attribute) map[a.key || a.name] = a.value;
  else Object.assign(map, attribute || {});
  let roh = '';
  for (let i = 1; i <= 12; i++) { const v = map[`_kfg_konfig_${i}`]; if (v == null) break; roh += v; }
  if (!roh) return null;
  let j;
  try { j = JSON.parse(roh); } catch (e) { return null; }
  return konfigAusRoh(j);
}

/** Das flache Roh-JSON aus den Attributen wieder in die S-Form bringen. */
export function konfigAusRoh(j) {
  const S = {
    mat: j.mat, dekor: j.dekor, mpxSurface: j.mpxSurface || (j.mat === 'mpx' && j.dekor && j.dekor !== 'sperrholz-natur' ? 'hpl' : 'natur'),
    hplBeide: j.mat === 'mpx' && !!j.hplBeide,
    absColor: j.absColor || 'dekor',
    form: j.form, L: +j.L || 120, B: +j.B || 60, D: +j.D || 80,
    lf: Object.assign({ L: 180, B: 120, aw: 90, ah: 60, pos: null, schnitt: 'gerade' }, j.lf || {}),
    /* Bauchausschnitt (v1.19.0 Trapez, v1.20.0 Welle) */
    bs: Object.assign({ L: 200, BR: 90, a: 55, b: 55, c: 60, t: 15, w1: 135, w2: 135, mittig: false, treiber: 'b', art: 'trapez' }, j.bs || {}),
    bsR: Array.isArray(j.bsR) && j.bsR.length === 6 ? j.bsR.map(Number) : [0, 0, 0, 0, 0, 0],
    thick: String(j.thick || '25'),
    corner: 0, cornerR: Array.isArray(j.cornerR) && j.cornerR.length === 4 ? j.cornerR.map(Number) : [0, 0, 0, 0],
    lfR: Array.isArray(j.lfR) && j.lfR.length === 5 ? j.lfR.map(Number) : [0, 0, 0, 0, 0],
    edgeR: 3, edges: Array.isArray(j.edges) && j.edges.length === 4 ? j.edges : ['abs', 'abs', 'abs', 'abs'],
    extras: { bohr: !!j.bohr, custom: false, lack: !!j.lack },
    massband: j.massband || 'none', massbandNull: j.massbandNull || 'links',
    machine: j.machine || '', maschineMass: j.maschineMass || '52x18.1',
    cuts: Array.isArray(j.cuts) ? j.cuts : [], draw: null, view: '2d',
  };
  S.corner = Math.max(0, ...(S.form === 'lform' ? S.lfR : S.form === 'bauch' ? S.bsR : S.cornerR));
  return S;
}

/**
 * S -> k. meta: { bestellnummer, kunde, datum, position, positionen, menge, sku,
 *                 zeichnungsnummer, version, freigabe, exemplar, maschine (Name) }
 */
export function konfigZuZeichnung(S, meta = {}) {
  const K = preisKern(S, {}, {}, 'de');
  const cm = (v) => Math.round((+v || 0) * 10 * 10) / 10;     // cm -> mm, 0,1 mm
  const d = K.dims();
  const k = {
    material: S.mat === 'mpx' && S.mpxSurface === 'hpl' ? (S.hplBeide ? 'mpx_hpl2' : 'mpx_hpl') : S.mat,
    dekor: S.mat === 'mpx' && S.mpxSurface !== 'hpl' ? 'sperrholz-natur' : S.dekor,
    staerke_mm: +S.thick,
    form: S.form === 'round' ? 'rund' : S.form === 'lform' ? 'lform' : S.form === 'bauch' ? 'bauch' : 'rechteck',
    laenge_mm: cm(d.w), breite_mm: cm(d.h), durchmesser_mm: cm(S.D),
    ausschnitte: [], bohrungen: [],
    hinweise: { de: [], pl: [], en: [] },
    ...meta,
  };
  const hw = (de, pl, en) => { k.hinweise.de.push(de); k.hinweise.pl.push(pl); k.hinweise.en.push(en); };
  /* HPL auf beiden Seiten (Kern 1.27.0): steht als Hinweis in der Zeichnung und in der Werkstattzeile */
  if (S.mat === 'mpx' && S.mpxSurface === 'hpl' && S.hplBeide) {
    k.hplBeide = true;
    hw('HPL-Laminat beidseitig: Ober- und Unterseite im selben Dekor', 'Laminat HPL dwustronnie: góra i spód w tym samym dekorze', 'HPL laminate on both sides: top and underside in the same decor');
    /* Dieser Hinweis entscheidet ueber die Fertigung: in der Zeichnung rot und als erste Zeile */
    k.wichtig = { de: [k.hinweise.de[k.hinweise.de.length - 1]], pl: [k.hinweise.pl[k.hinweise.pl.length - 1]], en: [k.hinweise.en[k.hinweise.en.length - 1]] };
  }

  // Kanten: A=hinten, B=rechts, C=vorne, D=links; Rund und L-Form tragen eine Kante umlaufend
  /* Schweizer Kante gibt es nur umlaufend (Kern: normEdges) — auch beim Rechteck so ausweisen */
  const schweiz = S.edges.every((e) => e === 'schweiz');
  if (S.form === 'rect' && !schweiz) k.kante = { hinten: S.edges[0], rechts: S.edges[1], vorne: S.edges[2], links: S.edges[3] };
  else k.kante = { umlaufend: S.edges[0] };
  if (schweiz) {
    /* Oben 4 mm senkrecht, darunter 30° Schraege zur Unterseite (Sascha 08.12.2026) */
    const sichtbar = 4, winkel = 30, t = +S.thick || 12;
    const ruecksprung = Math.round((t - sichtbar) / Math.tan(winkel * Math.PI / 180));
    k.kante_schweiz = { sichtbar, winkel, ruecksprung };
    hw(`Schweizer Kante umlaufend: oben ${sichtbar} mm senkrecht, darunter ${winkel}° Fase zur Unterseite, Rücksprung ${ruecksprung} mm. Unterseite gestrichelt.`,
       `Krawędź szwajcarska dookoła: u góry ${sichtbar} mm pionowo, poniżej faza ${winkel}° do spodu, cofnięcie ${ruecksprung} mm. Spód linią przerywaną.`,
       `Swiss edge all round: ${sichtbar} mm vertical at the top, ${winkel}° chamfer to the underside below, set back ${ruecksprung} mm. Underside dashed.`);
  }
  if (S.edges.includes('abs')) k.kante_abs_farbe = S.absColor || 'dekor';
  k.kante_lackiert = !!S.extras.lack && S.edges.some((e) => e !== 'abs');

  // Ecken
  if (S.form === 'rect') {
    k.eckradien_mm = { hl: +S.cornerR[0] || 0, hr: +S.cornerR[1] || 0, vr: +S.cornerR[2] || 0, vl: +S.cornerR[3] || 0 };
  }
  if (S.form === 'lform') {
    const g = K.lfGeo();
    /* Fertigungsradius nach Kante (Senior 03.09.): ABS/PVC geklebt R50, sonst R10 —
       gilt an der Innenecke und bei der Schraege an A und B. */
    const innen = S.edges[0] === 'abs' ? 50 : 10;
    /* Wunschradius der Innenecke (Kern 1.26.0): nur beim geraden Schnitt, sonst Fertigungsregel */
    const wunsch = !g.schraeg && K.lfInnenEcke && K.lfInnenEcke() ? K.lfInnenR() : 0;
    k.lform = {
      L: cm(S.lf.L), B: cm(S.lf.B), aw: cm(S.lf.aw), ah: cm(S.lf.ah),
      pos: S.lf.pos || 'vr',   /* Vorgabe seit v1.17.2: vorne rechts (Senior 03.09.) */
      schraeg: !!g.schraeg, winkel: g.winkel,
      u: g.schraeg ? Math.round((g.u || 0) * 10) : 0,   /* Versatz von A gegenueber der Ausklinkungskante, mm (Senior 08.09.) */
      innenradius: wunsch || innen,                /* Innenecke bzw. Mindestradius an A und B */
      innenWunsch: wunsch > 0,                     /* true = vom Kunden gewaehlt, darf ueber die halbe Kante hinaus */
      radien: (S.lfR || [0, 0, 0, 0, 0]).map((v) => +v || 0),
    };
    const kanteTxt = S.edges[0] === 'abs' ? ['ABS-Kante geklebt', 'krawędź ABS klejona', 'glued ABS edge'] : ['Kante ohne ABS', 'krawędź bez ABS', 'edge without ABS'];
    if (!g.schraeg && wunsch) hw(`Innenecke der Ausklinkung R ${wunsch} mm — Kundenwunsch (Standard R ${innen} mm)`, `Narożnik wewnętrzny wycięcia R ${wunsch} mm — życzenie klienta (standard R ${innen} mm)`, `Inner corner of the notch R ${wunsch} mm — customer request (standard R ${innen} mm)`);
    else if (!g.schraeg) hw(`Innenecke der Ausklinkung R ${innen} mm — ${kanteTxt[0]} (Fertigungsregel)`, `Narożnik wewnętrzny wycięcia R ${innen} mm — ${kanteTxt[1]} (zasada produkcji)`, `Inner corner of the notch R ${innen} mm — ${kanteTxt[2]} (production rule)`);
    else hw(`Schräge von B (Plattenkante) nach A, Winkel bei B ${g.winkel}°; A–C gerade ${Math.round(cm(g.ac))} mm · A und B mindestens R ${innen} mm — ${kanteTxt[0]} (Fertigungsregel)`, `Skos od B (krawędź blatu) do A, kąt w B ${g.winkel}°; A–C proste ${Math.round(cm(g.ac))} mm · A i B co najmniej R ${innen} mm — ${kanteTxt[1]} (zasada produkcji)`, `Bevel from B (edge of the top) to A, angle at B ${g.winkel}°; A–C straight ${Math.round(cm(g.ac))} mm · A and B at least R ${innen} mm — ${kanteTxt[2]} (production rule)`);
  }
  /* Bauchausschnitt (v1.19.0 Trapez, v1.20.0 Welle). Die Kontur kommt fertig aus
     dem Preis-Kern — dieselben Punkte, die der Kunde in der Vorschau gesehen hat. */
  if (S.form === 'bauch') {
    const g = K.bsGeo(), p = K.bsPts();
    const innen = S.edges[0] === 'abs' ? 50 : 10;
    k.bauch = {
      L: cm(g.L), BR: cm(g.BR), a: cm(g.a), b: cm(g.b), c: cm(g.c), t: cm(g.t),
      w1: g.w1, w2: g.w2, welle: !!g.welle, mittig: !!S.bs.mittig,
      oeffnung: cm(g.oeffnung), schnitt_mm: Math.round(g.schnitt * 1000),
      innenradius: innen,
      radien: (S.bsR || [0, 0, 0, 0, 0, 0]).map((v) => +v || 0),
      /* Kontur in mm, Ursprung hinten links, y nach vorn — im Uhrzeigersinn */
      punkte: p.pts.map(([x, y], i2) => ({ x: cm(x), y: cm(y), ord: p.ord[i2], r: cm(p.rad[i2]) })),
    };
    const kanteTxt = S.edges[0] === 'abs' ? ['ABS-Kante geklebt', 'krawędź ABS klejona', 'glued ABS edge'] : ['Kante ohne ABS', 'krawędź bez ABS', 'edge without ABS'];
    if (g.welle) hw(
      `Bauchausschnitt als Welle: Mulde ${cm(g.oeffnung)} mm, Tiefe ${cm(g.t)} mm, Schnittlänge ${Math.round(g.schnitt * 1000)} mm · Kosinusform, läuft an beiden Enden tangential aus der Vorderkante — keine Ecke, keine Verrundung nötig`,
      `Wycięcie brzuszne jako fala: wgłębienie ${cm(g.oeffnung)} mm, głębokość ${cm(g.t)} mm, długość cięcia ${Math.round(g.schnitt * 1000)} mm · kształt kosinusa, wychodzi na obu końcach stycznie z krawędzi przedniej — bez narożnika, bez zaokrągleń`,
      `Belly cut-out as a wave: scoop ${cm(g.oeffnung)} mm, depth ${cm(g.t)} mm, cut length ${Math.round(g.schnitt * 1000)} mm · cosine shape, runs out tangentially at both ends — no corner, no rounding needed`);
    else hw(
      `Bauchausschnitt als Trapez: A ${cm(g.a)} · C ${cm(g.c)} · B ${cm(g.b)} mm, Tiefe ${cm(g.t)} mm, Winkel ${g.w1}°/${g.w2}° · die beiden Innenecken am Grund mindestens R ${innen} mm — ${kanteTxt[0]} (Fertigungsregel)`,
      `Wycięcie brzuszne jako trapez: A ${cm(g.a)} · C ${cm(g.c)} · B ${cm(g.b)} mm, głębokość ${cm(g.t)} mm, kąty ${g.w1}°/${g.w2}° · oba narożniki wewnętrzne co najmniej R ${innen} mm — ${kanteTxt[1]} (zasada produkcji)`,
      `Belly cut-out as a trapezoid: A ${cm(g.a)} · C ${cm(g.c)} · B ${cm(g.b)} mm, depth ${cm(g.t)} mm, angles ${g.w1}°/${g.w2}° · both inner corners at least R ${innen} mm — ${kanteTxt[2]} (production rule)`);
  }

  // Bearbeitungen (cm -> mm). Rechteck: x/y = Ecke hinten links des Ausschnitts.
  for (const c of S.cuts || []) {
    const label = c.preset ? PRESET_LABEL[c.preset] : FREI_LABEL[c.t];
    if (c.t === 'r') {
      k.ausschnitte.push({ typ: 'rechteck', x: cm(c.cx - c.w / 2), y: cm(c.cy - c.h / 2), b: cm(c.w), h: cm(c.h), r: +c.r || 0, label });
    } else if (c.t === 'c') {
      k.ausschnitte.push({ typ: 'kreis', cx: cm(c.cx), cy: cm(c.cy), d: cm(c.d), label });
    } else if (c.t === 'p') {
      const pts = (c.pts || []).map((p) => [cm(c.cx + p[0]), cm(c.cy + p[1])]);
      if (pts.length >= 3) k.ausschnitte.push({ typ: 'kontur', pts, r: +c.r || 0 });
    } else if (c.t === 'k') {
      const pts = kanalPunkte(c, d).map((p) => [cm(p[0]), cm(p[1])]);
      k.ausschnitte.push({ typ: 'kanal', pts, b: +c.w || 60, tiefe: +c.dp || 10, seite: c.seite === 'oben' ? 'oben' : 'unten', enden: c.enden || 'zu' });
    }
  }

  // Montagebohrungen 4 x D8 — wie in der Vorschau 60 mm von den Kanten, bei
  // grossen Eckradien nach innen geschoben (halber Radius dazu).
  if (S.extras.bohr) {
    const maxR = Math.max(0, ...(S.form === 'lform' ? S.lfR : S.cornerR).map(Number));
    const off = BOHR_ABSTAND + (maxR > 10 ? maxR * 0.5 : 0);
    const B = k.laenge_mm, H = k.breite_mm;
    let p;
    if (S.form === 'round') {
      const r = (B / 2 - off) / Math.SQRT2;
      p = [[B / 2 - r, H / 2 - r], [B / 2 + r, H / 2 - r], [B / 2 - r, H / 2 + r], [B / 2 + r, H / 2 + r]];
    } else if (S.form === 'lform') {
      const lf = k.lform, mx = lf.pos === 'hl' || lf.pos === 'vl', my = lf.pos === 'vr' || lf.pos === 'vl';
      // Ecke in der Ausklinkung auf den Schenkel neben der Ausklinkung setzen
      const inNotch = (x, y) => (mx ? x < lf.aw : x > B - lf.aw) && (my ? y > H - lf.ah : y < lf.ah);
      p = [[off, off], [B - off, off], [off, H - off], [B - off, H - off]].map(([x, y]) => {
        if (!inNotch(x, y)) return [x, y];
        const yy = my ? H - lf.ah - off : lf.ah + off;          // unter/ueber die Ausklinkung
        return [x, yy];
      });
    } else {
      p = [[off, off], [B - off, off], [off, H - off], [B - off, H - off]];
    }
    for (const [x, y] of p) k.bohrungen.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, d: BOHR_D });
    hw(`Montagebohrungen 4 × Ø ${BOHR_D} mm durchgehend, ${Math.round(off)} mm von den Kanten`,
       `Otwory montażowe 4 × Ø ${BOHR_D} mm przelotowe, ${Math.round(off)} mm od krawędzi`,
       `Mounting holes 4 × Ø ${BOHR_D} mm through, ${Math.round(off)} mm from the edges`);
  }

  // Massband der Naehtischplatte
  if (S.mat === 'szwal') {
    const st = K.massbandStrecke();
    if (st && S.massband !== 'none') k.massband = { typ: S.massband, x0: cm(st.x0), len: cm(st.len), rechts: !!st.rechts };
    const name = (meta.maschine || S.machine || '').trim();
    const mass = S.maschineMass === 'auto' ? null : String(S.maschineMass || '').replace('x', ' × ');
    hw(`Nähmaschine: ${name || '— nicht angegeben —'} · Ausschnitt ${mass ? mass + ' cm' : 'nach Maschine (wird von uns gemessen)'}`,
       `Maszyna: ${name || '— nie podano —'} · wycięcie ${mass ? mass + ' cm' : 'według maszyny (mierzymy sami)'}`,
       `Sewing machine: ${name || '— not specified —'} · cut-out ${mass ? mass + ' cm' : 'to the machine (measured by us)'}`);
  }

  return k;
}

/** Kabelkanal: gerader Zug, offene Enden bis an die naechste Kante (wie im Konfigurator). */
function kanalPunkte(c, d) {
  const L = Math.max(1, c.len || 10);
  const p = c.dir === 'quer' ? [[c.cx, c.cy - L / 2], [c.cx, c.cy + L / 2]] : [[c.cx - L / 2, c.cy], [c.cx + L / 2, c.cy]];
  const bisKante = (a, b) => {
    const vx = a[0] - b[0], vy = a[1] - b[1];
    if (!vx && !vy) return a;
    const kand = [];
    if (vx < 0) kand.push((0 - a[0]) / vx); if (vx > 0) kand.push((d.w - a[0]) / vx);
    if (vy < 0) kand.push((0 - a[1]) / vy); if (vy > 0) kand.push((d.h - a[1]) / vy);
    const t = Math.min(...kand.filter((v) => v >= 0));
    return isFinite(t) ? [a[0] + vx * t, a[1] + vy * t] : a;
  };
  const en = c.enden || 'zu';
  if (en.indexOf('a') >= 0) p[0] = bisKante(p[0], p[1]);
  if (en.indexOf('e') >= 0) p[p.length - 1] = bisKante(p[p.length - 1], p[p.length - 2]);
  return p;
}
