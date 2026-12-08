#!/usr/bin/env python3
"""sync_prices.py — Preise aus SHOPIFY in die Webflow-CMS-Felder schreiben.

Datenfluss (Stand 29.08.2026):
    Shopify (Quelle der Wahrheit)
      -> Storefront-API @inContext(country: DE)  = EUR   (Markt Europaeische Union)
      -> Storefront-API @inContext(country: PL)  = PLN   (Markt Polen, Basiswaehrung)
      -> Webflow-CMS je Locale: product-price, schema-preis, preis-pln

Gesetzte Felder je Locale:
    DE / EN : product-price = "119,90 EUR-Zeichen"   schema-preis = "119.90"
    PL      : product-price = "816,90 zl"            schema-preis = "816.90"
    alle    : preis-pln     = "816,90 zl"   (Roh-zl, nicht fuer die Anzeige)

WICHTIG — was hier NICHT mehr passiert:
    Die fruehere Ableitung EUR = zl / 4,25 ist am 29.08.2026 ersatzlos entfernt
    worden. DE- und PL-Preise sind seit der Marktpreis-Runde eigenstaendig
    festgelegt und stehen in keinem festen Wechselkursverhaeltnis mehr
    zueinander (Beispiel Compact 110x60: 119,90 EUR und 816,90 zl). Jede
    Wiedereinfuehrung einer Umrechnung wuerde die entschiedenen Preise
    zerstoeren.

Artikel ohne Shopify-Treffer (Slug == Shopify-Handle) werden uebersprungen;
deren product-price bleibt CMS-verwaltet.

Seit 08.12.2026 zusaetzlich: Referenzfeld "versandklasse" (Collection
Versandklassen) aus dem Shopify-Versandprofil des Produkts:
    Profil mit DE-Rate "Spedition"      -> spedition                 (5 bis 7 Werktage)
    Profil mit AT-Rate "... Spedition"  -> dhl-oesterreich-spedition (3 bis 5, Hinweis AT 250 EUR)
    sonst                                -> dhl                       (3 bis 5 Werktage)
Faellt die Admin-API aus (Token fehlt, Scope fehlt), entscheidet die laengste
Seite aus dem CMS (breite/tiefe/durchmesser-cm): ab 150 spedition, ab 120
dhl-oesterreich-spedition. Gleiche Grenzen wie die Shopify-Profile.

ENV: WEBFLOW_TOKEN (Pflicht), SHOPIFY_STOREFRONT_TOKEN (optional, Default unten),
     SHOPIFY_TOKEN (optional, Admin-API fuer die Versandklasse).
Nur stdlib. Aufruf: python3 sync_prices.py [--dry-run]
"""
import os, sys, json, time, urllib.request, urllib.error

TOKEN = os.environ.get("WEBFLOW_TOKEN", "").strip()
if not TOKEN:
    print("FEHLER: WEBFLOW_TOKEN fehlt", file=sys.stderr); sys.exit(2)

DRY = "--dry-run" in sys.argv
CID = "69a2f0ad6b29b5d497cdb6e0"
SKIP_SLUGS = {"test-tischplatte"}
LOC = {"DE": "67fea16e9758f16a33bef7a8",
       "PL": "6907a534407b21d560df11e4",
       "EN": "693d37e00fa97e8096629a1d"}
PRIMARY = LOC["DE"]

SHOP = "hyf2zr-7x.myshopify.com"
SF_VERSION = "2024-10"
# Storefront-Token ist per Definition oeffentlich (laeuft im Browser des Kunden).
SF_TOKEN = os.environ.get("SHOPIFY_STOREFRONT_TOKEN", "412ec64ed0b4546aa69f2ed2ee574441").strip()

EURO = "\u20ac"
ZLOTY = "z\u0142"
FIELDS = ("product-price", "schema-preis", "preis-pln")
VK_FIELD = "versandklasse"
VK_ITEMS = {"dhl": "6b17df3a9826c1d5adb52ac0",
            "dhl-oesterreich-spedition": "6b17df3a9826c1d5adb52ac4",
            "spedition": "6b17df3a9826c1d5adb52ac8"}
VK_RANG = {"dhl": 0, "dhl-oesterreich-spedition": 1, "spedition": 2}
ADMIN_TOKEN = os.environ.get("SHOPIFY_TOKEN", "").strip()
ADMIN_VERSION = "2024-10"


# ---------------------------------------------------------------- Webflow ---
def api(m, u, b=None, tries=8):
    for t in range(tries):
        data = json.dumps(b).encode() if b else None
        r = urllib.request.Request(u, data=data, method=m, headers={
            "Authorization": "Bearer " + TOKEN,
            "accept": "application/json",
            "content-type": "application/json"})
        try:
            return json.load(urllib.request.urlopen(r, timeout=60)), None
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(2 * (t + 1)); continue
            return None, str(e.code)
        except urllib.error.URLError:
            time.sleep(2 * (t + 1)); continue
    return None, "err"


def fetch_staged_primary():
    """Slug + Item-ID aus der Primaerlocale (staged)."""
    out = {}; off = 0
    while True:
        d, err = api("GET", "https://api.webflow.com/v2/collections/%s/items"
                            "?cmsLocaleId=%s&limit=100&offset=%d" % (CID, PRIMARY, off))
        if d is None:
            raise RuntimeError("Webflow GET (staged) fehlgeschlagen: %s" % err)
        for it in d["items"]:
            slug = it["fieldData"].get("slug")
            if not slug or slug in SKIP_SLUGS:
                continue
            fd = it["fieldData"]
            masse = [fd.get(k) for k in ("breite", "tiefe", "durchmesser-cm")]
            laenge = max([float(x) for x in masse if isinstance(x, (int, float))] or [0])
            out[it["id"]] = (slug, laenge)
        off += 100
        if off >= d["pagination"]["total"]:
            break
    return out


def fetch_live(loc):
    """Ist-Werte der drei Preisfelder je Item in einer Locale."""
    out = {}; off = 0
    while True:
        d, err = api("GET", "https://api.webflow.com/v2/collections/%s/items/live"
                            "?cmsLocaleId=%s&limit=100&offset=%d" % (CID, loc, off))
        if d is None:
            raise RuntimeError("Webflow GET (live) fehlgeschlagen: %s" % err)
        for it in d["items"]:
            fd = it["fieldData"]
            out[it["id"]] = {k: fd.get(k) for k in FIELDS + (VK_FIELD,)}
        off += 100
        if off >= d["pagination"]["total"]:
            break
    return out


# ---------------------------------------------------------------- Shopify ---
def shopify_prices(country):
    """handle -> Preis (float) im Markt des angegebenen Landes."""
    out = {}; cursor = None
    q = ("query($n:Int!,$a:String) @inContext(country: %s) {"
         "  products(first:$n, after:$a) {"
         "    pageInfo { hasNextPage endCursor }"
         "    edges { node { handle variants(first:1) { edges { node {"
         "      price { amount currencyCode } } } } } } } }" % country)
    while True:
        body = json.dumps({"query": q, "variables": {"n": 250, "a": cursor}}).encode()
        d = None
        for t in range(6):
            r = urllib.request.Request(
                "https://%s/api/%s/graphql.json" % (SHOP, SF_VERSION), data=body,
                headers={"X-Shopify-Storefront-Access-Token": SF_TOKEN,
                         "Content-Type": "application/json"})
            try:
                d = json.load(urllib.request.urlopen(r, timeout=60)); break
            except (urllib.error.HTTPError, urllib.error.URLError):
                time.sleep(2 * (t + 1))
        if d is None:
            raise RuntimeError("Shopify Storefront (%s) nicht erreichbar" % country)
        if "errors" in d:
            raise RuntimeError("Shopify Storefront (%s): %s" % (country, d["errors"]))
        conn = d["data"]["products"]
        for e in conn["edges"]:
            n = e["node"]
            v = n["variants"]["edges"]
            if not v:
                continue
            out[n["handle"]] = float(v[0]["node"]["price"]["amount"])
        if not conn["pageInfo"]["hasNextPage"]:
            break
        cursor = conn["pageInfo"]["endCursor"]
    return out


# ------------------------------------------------------ Versandklasse ------
def admin(q, v=None):
    body = json.dumps({"query": q, "variables": v or {}}).encode()
    for t in range(6):
        r = urllib.request.Request(
            "https://%s/admin/api/%s/graphql.json" % (SHOP, ADMIN_VERSION), data=body,
            headers={"X-Shopify-Access-Token": ADMIN_TOKEN, "Content-Type": "application/json"})
        try:
            d = json.load(urllib.request.urlopen(r, timeout=60))
        except (urllib.error.HTTPError, urllib.error.URLError) as e:
            if getattr(e, "code", 0) in (401, 403):
                raise RuntimeError("Admin-API verweigert (%s)" % e.code)
            time.sleep(2 * (t + 1)); continue
        if d.get("errors"):
            raise RuntimeError("Admin-API: %s" % str(d["errors"])[:200])
        return d["data"]
    raise RuntimeError("Admin-API nicht erreichbar")


def shopify_versandklassen():
    """handle -> Versandklasse aus dem Shopify-Versandprofil. Wirft bei Fehlern."""
    if not ADMIN_TOKEN:
        raise RuntimeError("SHOPIFY_TOKEN fehlt")
    prof = {}
    d = admin("{ deliveryProfiles(first: 50) { nodes { id profileLocationGroups {"
              " locationGroupZones(first: 20) { nodes { zone { countries { code { countryCode } } }"
              " methodDefinitions(first: 30) { nodes { name description } } } } } } } }")
    for p in d["deliveryProfiles"]["nodes"]:
        spd = at = False
        for g in p["profileLocationGroups"]:
            for z in g["locationGroupZones"]["nodes"]:
                laender = {c["code"]["countryCode"] for c in z["zone"]["countries"]}
                for m in z["methodDefinitions"]["nodes"]:
                    txt = "%s %s" % (m.get("name") or "", m.get("description") or "")
                    if "DE" in laender and "Spedition" in txt:
                        spd = True
                    if laender == {"AT"} and "Spedition" in (m.get("name") or ""):
                        at = True
        prof[p["id"]] = "spedition" if spd else ("dhl-oesterreich-spedition" if at else "dhl")
    out = {}; cur = None
    while True:
        d = admin("query($a:String){ productVariants(first: 250, after: $a) {"
                  " pageInfo { hasNextPage endCursor }"
                  " nodes { product { handle } deliveryProfile { id } } } }", {"a": cur})
        c = d["productVariants"]
        for n in c["nodes"]:
            k = prof.get((n.get("deliveryProfile") or {}).get("id"), "dhl")
            h = n["product"]["handle"]
            if VK_RANG[k] >= VK_RANG.get(out.get(h, "dhl"), 0):
                out[h] = k
        if not c["pageInfo"]["hasNextPage"]:
            break
        cur = c["pageInfo"]["endCursor"]
    return out


def klasse_aus_massen(laenge):
    return "spedition" if laenge >= 150 else ("dhl-oesterreich-spedition" if laenge >= 120 else "dhl")


# ------------------------------------------------------------ Formatierung ---
def fmt(v, cur):
    s = "{:.2f}".format(v).replace(".", ",")
    return s + (" " + EURO if cur == "EUR" else " " + ZLOTY)


def schema(v):
    return "{:.2f}".format(v)


# ------------------------------------------------------------------- Lauf ---
def main():
    eur = shopify_prices("DE")
    pln = shopify_prices("PL")
    print("Shopify: %d Handles mit EUR, %d mit PLN" % (len(eur), len(pln)))

    try:
        vk = shopify_versandklassen()
        vk_quelle = "Shopify-Versandprofil"
    except Exception as ex:  # Admin-API nicht verfuegbar: Masse aus dem CMS
        vk = {}
        vk_quelle = "Masse aus dem CMS (Admin-API: %s)" % ex
    print("Versandklasse aus: %s" % vk_quelle)

    items = fetch_staged_primary()
    cur = {n: fetch_live(l) for n, l in LOC.items()}

    plan = {"DE": [], "PL": [], "EN": []}
    skipped = []
    zaehler = {}
    for iid, (slug, laenge) in items.items():
        klasse = vk.get(slug) or klasse_aus_massen(laenge)
        zaehler[klasse] = zaehler.get(klasse, 0) + 1
        vk_id = VK_ITEMS[klasse]
        e, p = eur.get(slug), pln.get(slug)
        if e is None or p is None:
            skipped.append(slug)
            want = {loc: {VK_FIELD: vk_id} for loc in ("DE", "PL", "EN")}
        else:
            raw_pln = fmt(p, "PLN")
            want = {
                "DE": {"product-price": fmt(e, "EUR"), "schema-preis": schema(e), "preis-pln": raw_pln, VK_FIELD: vk_id},
                "EN": {"product-price": fmt(e, "EUR"), "schema-preis": schema(e), "preis-pln": raw_pln, VK_FIELD: vk_id},
                "PL": {"product-price": raw_pln,       "schema-preis": schema(p), "preis-pln": raw_pln, VK_FIELD: vk_id},
            }
        for loc in ("DE", "PL", "EN"):
            if iid not in cur[loc]:
                continue  # in dieser Locale nicht live (Entwurf o. ae.): PATCH .../live gaebe 409/404
            have = cur[loc][iid]
            if any((have.get(k) or "") != v for k, v in want[loc].items()):
                plan[loc].append((iid, want[loc]))
    print("Versandklassen: %s" % ", ".join("%s %d" % kv for kv in sorted(zaehler.items())))

    total = sum(len(v) for v in plan.values())
    print("Webflow-Items: %d | mit Shopify-Treffer: %d | uebersprungen: %d"
          % (len(items), len(items) - len(skipped), len(skipped)))
    if skipped:
        print("  ohne Shopify-Treffer (bleiben CMS-verwaltet): %s%s"
              % (", ".join(sorted(skipped)[:8]), " ..." if len(skipped) > 8 else ""))
    print("Aenderungen: DE %d, PL %d, EN %d (gesamt %d)"
          % (len(plan["DE"]), len(plan["PL"]), len(plan["EN"]), total))

    if DRY:
        for loc in ("DE", "PL", "EN"):
            for iid, val in plan[loc][:3]:
                print("  [DRY] %s %s -> %s" % (loc, iid, val))
        return

    fehler = 0
    for loc in ("DE", "PL", "EN"):
        for iid, val in plan[loc]:
            _, e = api("PATCH", "https://api.webflow.com/v2/collections/%s/items/%s/live"
                                % (CID, iid), {"cmsLocaleId": LOC[loc], "fieldData": val})
            if e:
                fehler += 1
                print("  Fehler %s %s: %s" % (loc, iid, e))
            time.sleep(1.05)  # Webflow Data API: 60 Anfragen/Minute
    print("Fertig: %d Locale-Eintraege geschrieben, %d Fehler." % (total - fehler, fehler))
    if fehler:
        sys.exit(1)


if __name__ == "__main__":
    main()
