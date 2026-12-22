# -*- coding: utf-8 -*-
"""Uebernimmt die Verkaufspreise Website PL aus der Preistabelle in den Konfigurator.

Quelle: tools/preise-pln-website.json (Spalte "Unser Preis", Website Polen, brutto).
Schreibt nur den Kanal PLN. EUR und alle anderen Kanaele bleiben unberuehrt.
  kfg-produktmatrix.json : pln je Lagerartikel = Tabellenpreis der Groesse
  kfg-preiskurven.json   : Kurve je Gruppe aus allen Tabellengroessen (isoton geglaettet),
                           "fest" = Tabellengroessen mit genau diesem Preis.
Nicht in der Tabelle stehen runde Sondermasse in 18 und 36 mm sowie in Multiplex.
Sie behalten den Preis vom 11.12.2026 (eigene PLN-Kurven, sonst zoege die neue
Rechteck-Kurve sie mit nach oben).

Aufruf: python3 tools/kfg_preise_pln_tabelle.py   (einmal je Preisstand; die runden
Kurven werden nur angelegt, wenn sie noch fehlen)
"""
import json, math, pathlib, collections, statistics as st
ROOT = pathlib.Path(__file__).resolve().parent.parent
T = json.loads((ROOT/'tools/preise-pln-website.json').read_text(encoding='utf-8'))
MP, KP = ROOT/'dist/data/kfg-produktmatrix.json', ROOT/'dist/data/kfg-preiskurven.json'
M, K = json.loads(MP.read_text(encoding='utf-8')), json.loads(KP.read_text(encoding='utf-8'))
kurven, preise = K['kurven'], T['preise']

def aufpreis(D): return 339.90 if D >= 120 else 212.90 if D >= 100 else 169.90
def zahl(s): return float(s.replace(',', '.'))
def groesse(s):
    if s[0] == 'D': return s
    a, b = sorted(map(zahl, s.split('x')), reverse=True)
    f = lambda v: str(int(v)) if v == int(v) else str(v).replace('.', ',')
    return f'{f(a)}x{f(b)}'

def isoton(ys, ws):
    bl = [[y, w, 1] for y, w in zip(ys, ws)]; i = 0
    while i < len(bl)-1:
        if bl[i][0] <= bl[i+1][0]+1e-12: i += 1; continue
        w = bl[i][1]+bl[i+1][1]
        bl[i] = [(bl[i][0]*bl[i][1]+bl[i+1][0]*bl[i+1][1])/w, w, bl[i][2]+bl[i+1][2]]; del bl[i+1]
        if i: i -= 1
    out = []
    for v, w, n in bl: out += [v]*n
    return out

def kurve(rows):
    pro = collections.defaultdict(list)
    for A, p in rows: pro[round(A, 6)].append(p)
    xs = sorted(pro); ys = isoton([st.median(pro[a]) for a in xs], [len(pro[a]) for a in xs])
    n = max(2, len(xs)*2//3); sx, sy = xs[-n:], ys[-n:]
    mx, my = sum(sx)/n, sum(sy)/n
    b = sum((x-mx)*(y-my) for x, y in zip(sx, sy))/sum((x-mx)**2 for x in sx)
    return {'punkte': [[round(x, 5), round(y, 2)] for x, y in zip(xs, ys)],
            'randsteigung': round(b, 2), 'mindestpreis': round(ys[0]*0.60, 2)}

# ---- runde Sondermasse ausserhalb der Tabelle: Preisstand vor der Umstellung einfrieren
def rund_alt(ziel, quelle, f, quadrat):
    if ziel in kurven: return
    q = kurven[quelle]['kanaele']['pln']
    kurven[ziel] = {'form': 'round', 'dekore': [], 'nur': 'PLN, Preisstand 11.12.2026', 'quadrat': quadrat, 'kanaele': {'pln': {
        'punkte': [[x, round(y*f, 2)] for x, y in q['punkte']],
        'randsteigung': round(q['randsteigung']*f, 2), 'mindestpreis': round(q['mindestpreis']*f, 2)}}}
# quadrat: Flaeche des umschliessenden Quadrats statt der Scheibe (Kopie einer Rechteck-Kurve)
rund_alt('dekor|18|round|standard', 'dekor|18|rect|basis', 1, True)
rund_alt('dekor|36|round|standard', 'dekor|25|round|standard', 1.466, False)
rund_alt('mpx|21|round|standard', 'mpx|21|rect|standard', 1, True)
rund_alt('mpx|40|round|standard', 'mpx|40|rect|standard', 1, True)

# ---- Kurven und feste Groessen aus der Tabelle -----------------------------
for gruppe, zeilen in preise.items():
    form = gruppe.split('|')[2]; rows, fest = [], {}
    for s, p in zeilen.items():
        fest[groesse(s)] = p
        if form == 'round': D = zahl(s[1:]); rows.append((math.pi*(D/200)**2, p-aufpreis(D)))
        else: a, b = map(zahl, s.split('x')); rows.append((a*b/1e4, p))
    neu = dict(kurve(rows), fest=fest)
    ziele = [k for k in kurven if k.startswith(gruppe+'|')] or [gruppe+'|standard']
    for z in ziele:
        e = kurven.setdefault(z, {'form': form, 'dekore': [], 'nur': 'PLN', 'kanaele': {}})
        e['kanaele']['pln'] = neu

# ---- Lagerartikel ----------------------------------------------------------
n = 0
for k, e in M['produkte'].items():
    m, f, d, mm, s = k.split('|'); z = preise[f'{m}|{mm}|{f}']
    p = {groesse(a): b for a, b in z.items()}[groesse(s)]
    n += e['pln'] != p; e['pln'] = p
stand = T['stand']
M['_meta']['pln'] = f'Kanal pln seit {stand}: Spalte Website PL der Preistabelle, ein Preis je Groesse fuer alle Dekore (tools/preise-pln-website.json). Runde Lagerplatten inkl. Rund-Aufpreis.'
K['_meta']['pln'] = f'Kanal pln seit {stand} aus tools/preise-pln-website.json. "fest" = Groessen der Tabelle mit genau diesem Preis (rund inkl. Aufpreis), punkte = Kurve fuer alle anderen Masse (rund ohne Aufpreis).'
MP.write_text(json.dumps(M, ensure_ascii=False, indent=1), encoding='utf-8')
KP.write_text(json.dumps(K, ensure_ascii=False, indent=1), encoding='utf-8')
print('Lagerartikel mit neuem PLN-Preis:', n, 'von', len(M['produkte'])); print('Kurven:', len(kurven))
