# The Day Info Card in real Chromium (called by tests/panels-browser.mjs). Game "striking", day 6, Era 2: fixture rule 711 turns the card on for a signed-in player, rule 712 (a stand-in moon, full on even days)
# is active today. The card floats at the top left of the board with an emoji, "Era 2", "Day 6" and the moon's rule 712 as a pill; a visitor has none; it goes when the board is hidden; no helper text.
# Usage: browser-panels.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch, quiet

base, out, cookie, width, scheme = sys.argv[1:6]
host = urlparse(base).hostname
failed = []
SLUG = "striking"
w, h = int(width), (900 if int(width) > 500 else 844)
tag = f"{w} {scheme}"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + f"{tag}: " + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name):
    if out != "-": page.screenshot(path=f"{out}/{name}-{w}-{scheme}.png")

def load(ctx):
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_timeout(800)
    return page, errors

with sync_playwright() as p:
    b = launch(p)
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page, errors = load(c)

    card = page.locator("#panel-card .panelcard")
    check("a signed-in player has the Day Info Card, named by its feature", card.count() == 1 and card.get_attribute("aria-label") == "Day Info Card", str(card.count()))
    text = " ".join(card.inner_text().split())
    check("it shows the moon emoji, Era 2, Day 6 and the moon rules with their pill (712), and nothing else: no helper text", text == "🌓 Era 2 Day 6 Moon rules 712", text)
    bw, cb = page.locator("#board-wrap").bounding_box(), card.bounding_box()
    check("it floats over the top left of the board, inside it, not wider than two thirds of it", cb["x"] - bw["x"] <= 16 and cb["y"] - bw["y"] <= 16 and cb["x"] >= bw["x"] and cb["y"] >= bw["y"] and cb["width"] <= bw["width"] * 0.67,
          f"card {cb} board {bw}")
    pill = card.locator(".rpill, .rref")
    pb = pill.first.bounding_box()
    check("the rule pill is a button with a 44 px touch target on a phone", pill.count() == 1 and (w >= 500 or (pb["height"] >= 44 and pb["width"] >= 44)), str(pb))
    check("the page does not scroll sideways", page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
    check("the card does not cover the move bar or the book (it ends above the board's bottom edge)", cb["y"] + cb["height"] <= bw["y"] + bw["height"] - 8, f"{cb} {bw}")
    shot(page, "day-info-card")

    # hide the board: the card goes with it
    page.evaluate("document.getElementById('board-toggle').click()"); page.wait_for_timeout(300)   # a script click: the open Gremlin window covers the toggle at 1280, and the board is what is under test, not the pointer
    check("when the board is hidden the card is hidden too", not card.is_visible())
    page.evaluate("document.getElementById('board-toggle').click()"); page.wait_for_timeout(300)   # a script click: the open Gremlin window covers the toggle at 1280, and the board is what is under test, not the pointer
    check("and back when the board is shown", card.is_visible())
    # the most the card can list (20 rule numbers): it stays small, its rules scroll sideways on a phone and never cover most of the board
    page.evaluate("""() => { const r = document.querySelector('.panelcard .pc-rules'); r.innerHTML = '<span class="pc-l">Moon rules</span>' + Array.from({length: 20}, (_, i) => `<button type="button" class="rpill">${200 + i}</button>`).join(''); }""")
    cb2 = card.bounding_box()
    check("with 20 moon rules the card is at most 40 percent of the board's height and does not push the page sideways", cb2["height"] <= bw["height"] * 0.4 and page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"{cb2} {bw}")
    check("the 20 pills scroll sideways inside the card (the row scrolls, the card stays at most 260 px wide)", page.evaluate("(() => { const r = document.querySelector('.panelcard .pc-rules'); return r.scrollWidth > r.clientWidth; })()") and cb2["width"] <= 261, f"{cb2}")
    shot(page, "day-info-card-20-rules")
    ok, detail = quiet(page, 3)
    check("the idle page makes no request storm", ok, detail)
    check("no page errors", not errors, "; ".join(errors))

    # a visitor has no card
    v = b.new_context(viewport={"width": w, "height": h}, color_scheme=scheme)
    vp, verr = load(v)
    check("a visitor has no card, and its slot is hidden", vp.locator(".panelcard").count() == 0 and not vp.locator("#panel-card").is_visible(), str(vp.locator(".panelcard").count()))
    check("no page errors for the visitor", not verr, "; ".join(verr))
    b.close()
sys.exit(1 if failed else 0)
