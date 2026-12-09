# The ticket sheet in real Chromium (called by tests/ticket-made-browser.mjs). Game "madeby": Ada (teal, the viewer) has W28 (the real Rickshaw ticket's shape: Red Grass stored,
# 17 tiles made), W1 (made Grass, stores nothing) and W30 (a long title, no entries). Checks the sheet's top (the badge, the title and the close X do not collide or clip),
# the entry card's attribute rows (a missing attribute's words sit on its own row, not under the rows), and the Makes list at 390 and 1280, light and dark, no sideways scroll,
# no console errors. "ok"/"FAIL" lines; any FAIL exits 1.
# Usage: browser-ticket-made.py <base> <screenshot dir or -> <Ada's session cookie>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie = sys.argv[1:4]
host = urlparse(base).hostname
failed = []
SLUG = "madeby"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name, **kw):
    if out != "-": page.screenshot(path=f"{out}/{name}.png", **kw)

def new_page(b, w, h, scheme):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("#tab-workshop"); page.wait_for_timeout(500)
    return c, page, errors

def sideways(page, w, name):
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"{name}: no sideways scroll (scrollWidth {sw} <= {w})", sw <= w)

def box(page, sel):
    return page.evaluate("""(sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }""", sel)

def inked(page, sel):
    """The box of the words themselves (the union of their line boxes), not of the element that holds them."""
    return page.evaluate("""(sel) => { const e = document.querySelector(sel); const g = document.createRange(); g.selectNodeContents(e); const rs = [...g.getClientRects()].filter((r) => r.width > 0);
      return { l: Math.min(...rs.map((r) => r.left)), t: Math.min(...rs.map((r) => r.top)), r: Math.max(...rs.map((r) => r.right)), b: Math.max(...rs.map((r) => r.bottom)), w: 0, h: 0 }; }""", sel)

def overlap(a, b):
    return a["l"] < b["r"] and b["l"] < a["r"] and a["t"] < b["b"] and b["t"] < a["b"]

def open_ticket(page, n):
    page.click("#tab-workshop")
    unblock(page)
    page.click(f"#p-workshop [data-ticket='{n}']"); page.wait_for_selector("#mroot .mcard .mtop")
    page.wait_for_timeout(300)

def unblock(page):
    page.wait_for_timeout(300)
    if page.locator('#chatcol [data-c="min"]').is_visible(): page.click('#chatcol [data-c="min"]'); page.wait_for_timeout(100)

def close(page):
    page.evaluate("document.querySelector('#mroot .mcard').scrollTo(0, 0)")
    page.click("#mroot .mx"); page.wait_for_selector("#mroot .mcard", state="detached")

with sync_playwright() as p:
    b = launch(p)
    for w, h, scheme in [(1280, 900, "light"), (1280, 900, "dark"), (390, 844, "light"), (390, 844, "dark")]:
        tag = f"{w}-{scheme}"
        c, page, errors = new_page(b, w, h, scheme)
        for n in ("W28", "W30", "W1", "W41", "W42"):
            open_ticket(page, n)
            card, badge, title, x = box(page, "#mroot .mcard"), box(page, "#mroot .mtop .wpill.big"), inked(page, "#mroot .mtop h2"), box(page, "#mroot .mx")
            check(f"{tag} {n}: the badge sits inside the sheet, below its top edge", badge["t"] >= card["t"] + 8 and badge["l"] >= card["l"] and badge["r"] <= card["r"], f"badge {badge} card {card}")
            check(f"{tag} {n}: the close X is inside the sheet and does not touch the title", x["r"] <= card["r"] and x["t"] >= card["t"] and not overlap(x, title), f"x {x} title {title} card {card}")
            check(f"{tag} {n}: the close X is a 44 px target", x["w"] >= 44 and x["h"] >= 44)
            check(f"{tag} {n}: the title is inside the sheet", title["l"] >= card["l"] and title["r"] <= card["r"])
            if n == "W28":
                shot(page, f"{tag}-{n}-top")
                # ---- Makes: every entry the ticket made is listed, and a phone is not made to scroll through 17 tall cards
                mk = page.evaluate("""() => { const q = document.querySelectorAll('#mroot .makes2 > *'); const names = [...document.querySelectorAll('#mroot .makes2 .mkn, #mroot .makes2 .mkrn')].map((e) => e.textContent.trim()); const m = document.querySelector('#mroot .makes2'); return { names, h: m.getBoundingClientRect().height }; }""")
                check(f"{tag} {n}: Makes lists all 17 entries", len(mk["names"]) == 17 and "Red Grass" in mk["names"] and "Buff Grass" in mk["names"], str(mk["names"]))
                check(f"{tag} {n}: Makes is compact enough to scroll through (height {mk['h']:.0f})", mk["h"] < (1500 if w < 500 else 1400), str(mk["h"]))
                touch = page.evaluate("""() => [...document.querySelectorAll('#mroot .makes2 .mkr')].map((e) => e.getBoundingClientRect().height)""")
                check(f"{tag} {n}: each entry in Makes is a 44 px target", all(t >= 44 for t in touch) and len(touch) >= 16, str(touch[:4]))
                page.evaluate("document.querySelector('#mroot .mcard').scrollTo(0, 400)"); page.wait_for_timeout(150)
                shot(page, f"{tag}-{n}-scrolled")
                card2, x2 = box(page, "#mroot .mcard"), box(page, "#mroot .mx")
                check(f"{tag} {n}: scrolled, the close X stays inside the sheet", x2["r"] <= card2["r"] and x2["t"] >= card2["t"])
            if n == "W30": shot(page, f"{tag}-{n}-top")
            if n == "W1":
                shot(page, f"{tag}-{n}-top")
                # ---- the entry card's rows: Stinky says No on its own row, nothing hangs under the rows
                check(f"{tag} {n}: the card's entry's Stinky row says No", " ".join(page.locator("#mroot .er:has(dt:text-is('Stinky'))").first.inner_text().split()).lower().replace("stinky", "").strip() == "no", page.locator("#mroot .er").first.inner_text())
                check(f"{tag} {n}: no state line hangs under the attribute rows", page.locator("#mroot .emissing").count() == 0)
                rows = page.evaluate("""() => [...document.querySelectorAll('#mroot .er')].map((r) => { const a = r.querySelector('dt').getBoundingClientRect(), v = r.querySelector('dd').getBoundingClientRect(); return Math.abs((a.top + a.bottom) / 2 - (v.top + v.bottom) / 2); })""")
                check(f"{tag} {n}: in every attribute row the label and its value share a line", all(d < 12 for d in rows), str(rows[:5]))
            if n == "W41":
                # five entries, none built: no catalog card exists to open, so each is a full card with its kind, attributes and flavor
                counts = page.evaluate("""() => ({ cards: document.querySelectorAll('#mroot .makes2 .mkc').length, rows: document.querySelectorAll('#mroot .makes2 .mkr').length, kinds: [...document.querySelectorAll('#mroot .makes2 .mkc .kchip')].map((e) => e.textContent.trim().toLowerCase()), looks: [...document.querySelectorAll('#mroot .makes2 .mkc')].filter((e) => /look/i.test(e.textContent)).length })""")
                check(f"{tag} {n}: five unbuilt entries are five full cards with their kinds and flavor, no row without a card behind it", counts["cards"] == 5 and counts["rows"] == 0 and counts["kinds"] == ["item", "structure", "item", "structure", "creature"] and counts["looks"] == 5, str(counts))
                shot(page, f"{tag}-{n}-top")
                page.evaluate("document.querySelector('#mroot .mcard').scrollTo(0, 500)"); page.wait_for_timeout(150)
                shot(page, f"{tag}-{n}-scrolled")
            if n == "W42":
                counts = page.evaluate("""() => ({ cards: document.querySelectorAll('#mroot .makes2 .mkc').length, rows: [...document.querySelectorAll('#mroot .makes2 .mkr')].map((e) => [e.dataset.entry, e.getBoundingClientRect().height]) })""")
                check(f"{tag} {n}: the unbuilt entry is a card and the four built ones are 44 px rows that open their cards", counts["cards"] == 1 and [r[0] for r in counts["rows"]] == ["T23", "T24", "T25", "T26"] and all(r[1] >= 44 for r in counts["rows"]), str(counts))
                shot(page, f"{tag}-{n}-top")
            sideways(page, w, f"{tag} {n}")
            close(page)
        check(f"{tag}: no console errors", not errors, str(errors[:3]))
        c.close()
    b.close()
sys.exit(1 if failed else 0)
