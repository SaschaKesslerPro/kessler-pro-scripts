/*
 * Kontrollkarte fuer die Werkstatt (Sascha 21.12.2026).
 *
 * Jede Platte bekommt eine eigene Karte, sie haengt als weitere Seite an der
 * Werkstattzeichnung. Drei Schritte, drei Unterschriften: Zuschnitt, Kanten /
 * Verleimen, Verpacken. Nach jedem Schritt prueft die Person, die ihn gemacht
 * hat, die Platte auf Kratzer, Risse und Ausbrueche; beim Verpacken kommt der
 * Kantenschaum dazu. Ab GROSS_AB_MM bestaetigt eine zweite Person die Verpackung.
 *
 * Reine Funktion wie zeichnung.js: Parametersatz rein, SVG raus (A4 quer,
 * 1 Einheit = 1 mm, nur das Vokabular, das pdf.js versteht). Die Masspruefung
 * ("Kontrola koncowa") bleibt auf der Zeichnung.
 */

import * as I from './i18n.js';
import { kontur, huelle, verrunden, pfadSVG } from './geometrie.js';

export const GROSS_AB_MM = 1500;      // laengste Seite; gleiche Grenze wie der Versand "gross"

const BLATT = { b: 297, h: 210, rand: 8 };
const SCHWARZ = '#111111', GRAU = '#555555', HELL = '#eeeeee', SCHAUM = '#1f4e79', ROT = '#b91c1c';
const FONT = 'DejaVu Sans, Liberation Sans, Arial, sans-serif';

export const TEXT = {
  pl: {
    titel: 'KARTA KONTROLI BLATU',
    unter: 'Jeden blat = jedna karta. Karta idzie z blatem od cięcia do pakowania.',
    sztuka: (i, n) => `SZTUKA ${i} z ${n}`, gross: 'DUŻY BLAT',
    bestellung: 'Zamówienie', kunde: 'Klient', position: 'Pozycja', zeichnung: 'Rysunek',
    material: 'Materiał', dekor: 'Dekor', masse: 'Wymiary', staerke: 'Grubość', von: 'z',
    skizze: 'Wadę zaznacz na szkicu', schaum: 'pianka dookoła', vorne: 'przód',
    s1: 'CIĘCIE', s2_abs: 'OKLEJANIE KRAWĘDZI', s2_hpl: 'KLEJENIE HPL I KRAWĘDZIE', s2_roh: 'OBRÓBKA KRAWĘDZI', s3: 'PAKOWANIE',
    w1: 'Sprawdza osoba, która cięła', w2_abs: 'Sprawdza osoba, która oklejała', w2_hpl: 'Sprawdza osoba, która kleiła',
    w2_roh: 'Sprawdza osoba, która obrabiała krawędzie', w3: 'Sprawdza osoba, która pakuje',
    rysy: 'Bez rys, góra i spód', risse: 'Bez pęknięć', ecken: 'Krawędzie i narożniki całe',
    abs: 'Obrzeże trzyma na całej długości', hpl: 'Laminat trzyma, bez pęcherzy', loecher: 'Otwory i wycięcia bez wyrwań',
    zustand3: 'Bez rys, pęknięć i odprysków', endkontrolle: 'Kontrola końcowa na rysunku podpisana',
    schaumKante: 'Pianka na wszystkich krawędziach', schaumEcke: 'Pianka na wszystkich narożnikach', fest: 'Blat nie przesuwa się w kartonie',
    ok: 'OK', wada: 'WADA', uwagi: 'Uwagi', name: 'Nazwisko', datum: 'Data', podpis: 'Podpis',
    zweite: 'Duży blat: zabezpieczenie sprawdza druga osoba', podpis2: 'Podpis 2',
    stop: 'WADA = STOP.', stopText: 'Blat nie idzie dalej. Zaznacz wadę na szkicu, opisz ją w uwagach i zgłoś przełożonemu.',
    ohne: 'Bez trzech podpisów blat nie wyjeżdża.', ohneGross: 'Bez wszystkich czterech podpisów blat nie wyjeżdża.',
  },
  de: {
    titel: 'KONTROLLKARTE TISCHPLATTE',
    unter: 'Eine Platte = eine Karte. Die Karte läuft mit der Platte vom Zuschnitt bis zum Verpacken.',
    sztuka: (i, n) => `STÜCK ${i} von ${n}`, gross: 'GROSSE PLATTE',
    bestellung: 'Bestellung', kunde: 'Kunde', position: 'Position', zeichnung: 'Zeichnung',
    material: 'Material', dekor: 'Dekor', masse: 'Maße', staerke: 'Stärke', von: 'von',
    skizze: 'Fehler in der Skizze markieren', schaum: 'Schaum umlaufend', vorne: 'vorne',
    s1: 'ZUSCHNITT', s2_abs: 'KANTEN ANLEIMEN', s2_hpl: 'HPL VERLEIMEN, KANTEN', s2_roh: 'KANTEN BEARBEITEN', s3: 'VERPACKEN',
    w1: 'Prüft, wer zugeschnitten hat', w2_abs: 'Prüft, wer die Kante angeleimt hat', w2_hpl: 'Prüft, wer verleimt hat',
    w2_roh: 'Prüft, wer die Kante bearbeitet hat', w3: 'Prüft, wer verpackt',
    rysy: 'Keine Kratzer, oben und unten', risse: 'Keine Risse', ecken: 'Kanten und Ecken heil',
    abs: 'Kante sitzt auf ganzer Länge fest', hpl: 'Laminat sitzt fest, keine Blasen', loecher: 'Bohrungen, Ausschnitte sauber',
    zustand3: 'Keine Kratzer, Risse, Ausbrüche', endkontrolle: 'Endkontrolle (Zeichnung) signiert',
    schaumKante: 'Schaum an allen Kanten', schaumEcke: 'Schaum an allen Ecken', fest: 'Platte rutscht nicht im Karton',
    ok: 'OK', wada: 'FEHLER', uwagi: 'Notiz', name: 'Name', datum: 'Datum', podpis: 'Unterschr.',
    zweite: 'Große Platte: zweite Person prüft die Sicherung', podpis2: 'Unterschr. 2',
    stop: 'FEHLER = STOPP.', stopText: 'Platte geht nicht weiter. Fehler in der Skizze markieren, notieren, Vorgesetzten rufen.',
    ohne: 'Ohne drei Unterschriften geht keine Platte raus.', ohneGross: 'Ohne alle vier Unterschriften geht die Platte nicht raus.',
  },
};

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v) => Math.round(v * 1000) / 1000;
const breite = (s, size, bold) => String(s).length * size * (bold ? 0.66 : 0.59);
const txt = (x, y, s, o = {}) => `<text x="${n(x)}" y="${n(y)}" font-family="${FONT}" font-size="${o.size ?? 3.4}" fill="${o.fill ?? SCHWARZ}" text-anchor="${o.anchor ?? 'start'}"${o.bold ? ' font-weight="600"' : ''}>${esc(s)}</text>`;
const linie = (x1, y1, x2, y2, o = {}) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${o.c ?? SCHWARZ}" stroke-width="${o.w ?? 0.3}" stroke-linecap="round"/>`;
const kasten = (x, y, b, h, o = {}) => `<rect x="${n(x)}" y="${n(y)}" width="${n(b)}" height="${n(h)}" fill="${o.fill ?? 'none'}"${o.c === null ? '' : ` stroke="${o.c ?? SCHWARZ}" stroke-width="${o.w ?? 0.4}"`}/>`;
/** Text so weit verkleinern, dass er in wmax passt; im Notfall kuerzen. */
function passend(s, wmax, size, bold, min = 2.6) {
  s = String(s ?? '');
  while (breite(s, size, bold) > wmax && size > min) size = Math.round((size - 0.1) * 10) / 10;
  while (breite(s, size, bold) > wmax && s.length > 4) s = s.slice(0, -2) + '…';
  return { s, size };
}

export function istGross(k) { const { B, H } = huelle(k); return Math.max(B, H) >= GROSS_AB_MM; }

/** Skizze: Umriss, Ausschnitte, Schaumlinie rundherum. */
function skizze(k, x, y, b, h) {
  const { B, H } = huelle(k), f = Math.min(b / B, h / H), S = (v) => v * f;
  const ox = x + (b - S(B)) / 2, oy = y + (h - S(H)) / 2, X = (v) => ox + S(v), Y = (v) => oy + S(v);
  let s = '';
  if (k.form === 'rund') {
    const r = S(B / 2), cx = X(B / 2), cy = Y(H / 2);
    s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r + 1.1)}" fill="none" stroke="${SCHAUM}" stroke-width="1.5" />`;
    s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="#ffffff" stroke="${SCHWARZ}" stroke-width="0.4"/>`;
  } else {
    const ecken = verrunden(kontur(k)), d = pfadSVG(ecken, S, ox, oy), st = ecken[0].t2;
    s += `<path d="${d}" fill="none" stroke="${SCHAUM}" stroke-width="3.6" stroke-linejoin="round"/>`;
    s += `<circle cx="${n(X(st.x))}" cy="${n(Y(st.y))}" r="1.8" fill="${SCHAUM}"/>`;   /* Naht am Pfadanfang schliessen */
    s += `<path d="${d}" fill="#ffffff" stroke="${SCHWARZ}" stroke-width="0.4"/>`;
  }
  for (const a of k.ausschnitte || []) {
    if (a.typ === 'kreis') s += `<circle cx="${n(X(a.cx))}" cy="${n(Y(a.cy))}" r="${n(Math.max(0.6, S(a.d / 2)))}" fill="${HELL}" stroke="${GRAU}" stroke-width="0.25"/>`;
    else if (a.typ === 'rechteck') s += `<rect x="${n(X(a.x))}" y="${n(Y(a.y))}" width="${n(S(a.b))}" height="${n(S(a.h))}" fill="${HELL}" stroke="${GRAU}" stroke-width="0.25"/>`;
    else if (a.typ === 'kontur' && (a.pts || []).length >= 3) s += `<path d="${pfadSVG(verrunden(a.pts.map(([px, py]) => ({ x: px, y: py, r: a.r || 0 }))), S, ox, oy)}" fill="${HELL}" stroke="${GRAU}" stroke-width="0.25"/>`;
  }
  return s;
}

/**
 * @param {object} k        Parametersatz wie fuer zeichnung()
 * @param {string} sprache  'pl' (Werkstatt) | 'de' (Lesefassung)
 * @param {number} stueck   laufende Nummer dieser Platte
 * @param {number} gesamt   Stueckzahl der Position
 */
export function kontrollkarte(k, sprache = 'pl', stueck = 1, gesamt = 1) {
  const spr = TEXT[sprache] ? sprache : 'pl', T = TEXT[spr], mm = (v) => I.zahl(v, spr);
  const L = BLATT.rand, R = BLATT.b - BLATT.rand, gross = istGross(k), { B, H } = huelle(k);
  let s = kasten(0, 0, BLATT.b, BLATT.h, { fill: '#ffffff', c: null });
  s += kasten(4, 4, BLATT.b - 8, BLATT.h - 8, { w: 0.5 });

  // --- Kopf
  s += txt(L, 14.6, T.titel, { size: 6.6, bold: true });
  s += txt(L, 20.6, T.unter, { size: 3.1, fill: GRAU });
  const sz = T.sztuka(stueck, gesamt), szB = breite(sz, 5, true) + 8;
  s += kasten(R - szB, 8, szB, 11, { fill: SCHWARZ, c: null }) + txt(R - szB / 2, 15.4, sz, { size: 5, bold: true, anchor: 'middle', fill: '#ffffff' });
  if (gross) {
    const gb = breite(T.gross, 4.2, true) + 7, gx = R - szB - 3 - gb;
    s += kasten(gx, 8, gb, 11, { w: 0.9 }) + txt(gx + gb / 2, 15.1, T.gross, { size: 4.2, bold: true, anchor: 'middle' });
  }
  s += linie(L, 24, R, 24, { w: 0.4 });

  // --- Welche Platte
  const masse = k.form === 'rund' ? `Ø ${mm(B)} mm` : `${mm(B)} × ${mm(H)} mm${k.form === 'lform' ? ' (L)' : ''}`;
  const spalte = (x, wLabel, wWert, arr) => arr.map(([l, v, size = 4], i) => {
    const y = 31.4 + i * 8, p = passend(v, wWert, size, true);
    return txt(x, y, l, { size: 3, fill: GRAU }) + txt(x + wLabel, y, p.s, { size: p.size, bold: true });
  }).join('');
  s += spalte(L, 23, 67, [[T.bestellung, k.bestellnummer, 5], [T.kunde, k.kunde], [T.position, `${k.position ?? 1} ${T.von} ${k.positionen ?? k.position ?? 1}`], [T.zeichnung, `${k.zeichnungsnummer} · V${k.version}`]]);
  s += spalte(103, 20, 72, [[T.masse, masse, 5], [T.material, I.bez(I.MATERIAL, k.material, spr)], [T.dekor, I.bez(I.DEKOR, k.dekor, spr)], [T.staerke, `${mm(k.staerke_mm)} mm`]]);
  s += skizze(k, 203, 28.5, R - 203 - 3, 25);
  s += txt(203, 61, T.skizze, { size: 2.8, bold: true });
  s += linie(R - breite(T.schaum, 2.8) - 8, 60, R - breite(T.schaum, 2.8) - 2, 60, { c: SCHAUM, w: 1.6 }) + txt(R, 61, T.schaum, { size: 2.8, anchor: 'end', fill: SCHAUM });

  // --- Drei Schritte
  const hpl = k.material === 'mpx_hpl' || k.material === 'mpx_hpl2';
  const kanten = Object.values(k.kante || {}), abs = kanten.some((c) => I.istBekantet(c));
  const art = hpl ? 'hpl' : abs ? 'abs' : 'roh';
  const loecher = (k.ausschnitte || []).length > 0 || (k.bohrungen || []).length > 0;
  const rund = k.form === 'rund';
  const schritte = [
    { t: T.s1, w: T.w1, p: [T.rysy, T.risse, T.ecken] },
    { t: T[`s2_${art}`], w: T[`w2_${art}`], p: [T.rysy, T.risse, T.ecken, ...(abs ? [T.abs] : []), ...(hpl ? [T.hpl] : []), ...(loecher ? [T.loecher] : [])] },
    { t: T.s3, w: T.w3, p: [T.endkontrolle, T.zustand3, T.schaumKante, ...(rund ? [] : [T.schaumEcke]), T.fest], zweite: gross },
  ];
  const y0 = 65, hoehe = 122, abst = 4, bs = (R - L - 2 * abst) / 3;
  schritte.forEach((st, i) => {
    const x = L + i * (bs + abst), xi = x + 4, xr = x + bs - 4;
    s += kasten(x, y0, bs, hoehe, { w: 0.6, fill: '#ffffff' });
    s += kasten(x, y0, bs, 10.5, { fill: SCHWARZ, c: null });
    const p = passend(`${i + 1}  ${st.t}`, bs - 8, 4.8, true);
    s += txt(xi, y0 + 7, p.s, { size: p.size, bold: true, fill: '#ffffff' });
    s += txt(xi, y0 + 16, st.w, { size: 3, fill: GRAU });
    st.p.forEach((q, j) => {
      const y = y0 + 25.4 + j * 8.4, t = passend(q, bs - 16, 3.7, false, 3);
      s += kasten(xi, y - 4.4, 5.2, 5.2, { w: 0.5, fill: '#ffffff' }) + txt(xi + 8.2, y - 0.4, t.s, { size: t.size });
    });
    // Ergebnis und Unterschrift, unten buendig in allen drei Spalten
    let y = y0 + hoehe - (st.zweite ? 58 : 49);
    s += linie(x, y, x + bs, y, { w: 0.4 });
    y += 8;
    s += kasten(xi, y - 4.6, 5.6, 5.6, { w: 0.6, fill: '#ffffff' }) + txt(xi + 8.2, y, T.ok, { size: 4.4, bold: true });
    s += kasten(xi + 26, y - 4.6, 5.6, 5.6, { w: 0.6, fill: '#ffffff' }) + txt(xi + 34.2, y, T.wada, { size: 4.4, bold: true, fill: ROT });
    const feld = (lbl, yy, x1, x2, off) => txt(x1, yy, lbl, { size: 2.9, fill: GRAU }) + linie(x1 + off, yy + 0.5, x2, yy + 0.5, { w: 0.3 });
    const lb = (l) => l.length * 2.9 * 0.63 + 2, off = Math.max(lb(T.uwagi), lb(T.name)), mitte = xi + 32;
    const datumPodpis = (yy, p) => feld(T.datum, yy, xi, mitte - 2, lb(T.datum)) + feld(p, yy, mitte, xr, lb(p));
    if (st.zweite) {
      s += feld(T.uwagi, y + 8, xi, xr, off) + feld(T.name, y + 15.6, xi, xr, off) + datumPodpis(y + 23.4, T.podpis);
      s += kasten(x + 1.2, y + 26.4, bs - 2.4, 22.4, { w: 0.7 });
      const z = passend(T.zweite, bs - 8, 3.1, true);
      s += txt(xi, y + 31, z.s, { size: z.size, bold: true });
      s += feld(T.name, y + 38.4, xi, xr, off) + datumPodpis(y + 46.2, T.podpis2);
    } else {
      s += feld(T.uwagi, y + 9.6, xi, xr, off) + linie(xi, y + 18.4, xr, y + 18.4, { w: 0.3 });
      s += feld(T.name, y + 27, xi, xr, off) + datumPodpis(y + 36.6, T.podpis);
    }
  });

  // --- Fuss
  s += kasten(L, 190.5, R - L, 11.5, { w: 0.9, fill: HELL });
  s += txt(L + 4, 195.4, T.stop, { size: 3.7, bold: true, fill: ROT });
  s += txt(L + 4 + breite(T.stop, 3.7, true) + 5, 195.4, T.stopText, { size: 3.3 });
  s += txt(L + 4, 200, gross ? T.ohneGross : T.ohne, { size: 3.3, bold: true });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${BLATT.b}mm" height="${BLATT.h}mm" viewBox="0 0 ${BLATT.b} ${BLATT.h}">${s}</svg>`;
}
