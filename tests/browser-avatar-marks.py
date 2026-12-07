# An item drawn on a player's avatar in real Chromium (called by tests/avatar-marks-browser.mjs). Game "visited", day 3: Ana (teal, you) gave the Moth a Flower today, so fixture rule 711 has the board draw that
# Flower on her piece; Bo (cobalt) gave nothing. The badge is on her piece on the board (small, at its bottom right, below the face) and on her card, and nowhere else, for a signed-in player and for a visitor,
# with no sideways scroll and no page errors.
# Usage: browser-avatar-marks.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, width, scheme = sys.argv[1:6]
host = urlparse(base).hostname
failed = []
SLUG = "visited"
w, h = int(width), (900 if int(width) > 500 else 844)
tag = f"{w} {scheme}"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + f"{tag}: " + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, sel, name):
    if out != "-": page.locator(sel).first.screenshot(path=f"{out}/{name}-{w}-{scheme}.png")

def load(ctx):
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_selector("g.piece[data-piece='teal']")
    page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_timeout(1200)   # the badge's drawing is cut and the board drawn again once
    return page, errors

def box(page, sel):
    return page.evaluate("s => { const r = document.querySelector(s).getBoundingClientRect(); return {l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height}; }", sel)

def run(page, errors, who):
    badge = "g.piece[data-piece='teal'] g.avatar-marks image.mark-img"
    check(f"{who}: Ana's piece carries one badge, her Flower", page.locator(badge).count() == 1 and page.locator("g.piece[data-piece='teal'] g.avatar-marks").get_attribute("aria-label") == "Carrying Flower")
    check(f"{who}: no other piece carries a badge", page.locator("g.piece g.avatar-marks").count() == 1)
    piece, art = box(page, "g.piece[data-piece='teal'] > g"), box(page, badge)
    check(f"{who}: the badge is about 40 percent of the piece's width ({art['w']:.1f} of {piece['w']:.1f} px)", 0.25 * piece["w"] <= art["w"] <= 0.6 * piece["w"], f"{art} {piece}")
    check(f"{who}: the badge sits at the piece's bottom right, below its face", art["l"] + art["w"] / 2 > piece["l"] + piece["w"] / 2 and art["t"] > piece["t"] + piece["h"] * 0.4, f"{art} {piece}")
    shot(page, "#board-wrap", f"board-{who}")
    page.locator("#pr-teal").click(); page.wait_for_selector(".mcard")
    check(f"{who}: Ana's card draws the same badge on her avatar", page.locator(".mcard .cart svg.cartico g.avatar-marks image.mark-img").count() == 1)
    shot(page, ".mcard", f"card-{who}")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
    page.locator("#pr-cobalt").click(); page.wait_for_selector(".mcard")
    check(f"{who}: Bo's card has no badge", page.locator(".mcard .cart g.avatar-marks").count() == 0)
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"{who}: no sideways scroll ({sw} <= {w}) and no page errors", sw <= w and not errors, "; ".join(errors))

with sync_playwright() as p:
    b = launch(p)
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page, errors = load(c)
    run(page, errors, "player")
    c.close()
    v = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, color_scheme=scheme, has_touch=w < 500)
    vpage, verrors = load(v)
    run(vpage, verrors, "visitor")
    v.close()
    b.close()
sys.exit(1 if failed else 0)
