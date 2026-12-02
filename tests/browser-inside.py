# Pieces inside a building, in real Chromium (called by tests/inside-browser.mjs). Game "housed", day 1: Ana (teal, you) at 1,1 and an awake Pancake at 2,2, both on the 2x2 House's tiles (anchor 1,1);
# Bo (cobalt) at -3,-3 on a 1x1 structure (a thing on the ground); a resting Pancake outside at -2,-1. Usage: browser-inside.py <base> <screenshot dir or -> <cookie>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie = sys.argv[1:4]
host = urlparse(base).hostname
failed = []
SLUG = "housed"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name):
    if out != "-": page.screenshot(path=f"{out}/{name}.png")

def new_page(b, w, h, scheme):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("polygon.top"); page.wait_for_timeout(900)
    mn = page.locator('#chatcol [data-c="min"]')
    if mn.count() and mn.is_visible(): mn.click(); page.wait_for_timeout(300)   # the Gremlin column opens over the board's corner controls at 1280
    return c, page, errors

def text(page, sel): return " ".join(page.inner_text(sel).split())
def top(x, y): return f"polygon.top[data-x='{x}'][data-y='{y}']"
def shut(page):
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
def centre(page, sel):
    bb = page.locator(sel).first.bounding_box()
    return bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2

with sync_playwright() as p:
    b = launch(p)
    for w, h in [(1280, 900), (390, 844)]:
      for scheme in ["light", "dark"]:
        tag = f"{w} {scheme}"
        c, page, errors = new_page(b, w, h, scheme)
        # on the board: only Bo (on the 1x1 thing) and the outside Pancake are drawn; Ana and the House's Pancake are not
        check(f"{tag}: Ana (inside the House) is not drawn on the board; Bo, on a 1x1 structure, is", page.locator("g.piece[data-piece='teal']").count() == 0 and page.locator("g.piece[data-piece='cobalt']").count() == 1)
        check(f"{tag}: Ana's tile ring and shadow are gone too", page.locator("polygon.rim[style*='22817E' i]").count() == 0 and page.locator("g.piece-shadow").count() == 1, str(page.locator("g.piece-shadow").count()))
        check(f"{tag}: the Pancake inside the House is not drawn; the outside one is", page.locator("g.creature").count() == 1 and page.locator("g.creature .czz").count() == 1)
        check(f"{tag}: the 1x1 structure draws under Bo, the House still stands", page.locator("g.structure-art").count() == 2)
        badge = page.locator("g.inside-badge")
        check(f"{tag}: the House carries one badge, two dots (Ana and the Pancake), no text", badge.count() == 1 and badge.locator("circle").count() == 2 and (page.text_content("g.inside-badge") or "").strip() == "", f"{badge.count()} {badge.locator('circle').count()}")
        dot = badge.locator("circle").first.get_attribute("style") or ""
        check(f"{tag}: the first dot is Ana's teal ({dot})", "22817E" in dot.upper())
        shot(page, f"board-{w}-{scheme}")
        # the tile list (keyboard / screen reader) still lists who is where: the page's data is unchanged
        check(f"{tag}: no sideways scroll on load", page.evaluate("document.documentElement.scrollWidth") <= w)
        # a tap on the House's tile opens the House card with the Inside row
        cx, cy = centre(page, top(1, 1)); page.mouse.click(cx, cy); page.wait_for_selector(".mcard")
        check(f"{tag}: tapping the tile Ana is on opens the House's card, not hers", page.get_attribute(".mcard", "aria-label") == "House", str(page.get_attribute(".mcard", "aria-label")))
        row = page.locator(".mcard .cs", has=page.locator("dt", has_text="Inside"))
        inside = text(page, ".mcard .cs:has(dt:text-is('Inside')) dd")
        check(f"{tag}: the House card has an Inside row naming Ana and Pancake ({inside})", row.count() == 1 and "Ana" in inside and "Pancake" in inside)
        check(f"{tag}: the card has no helper paragraphs", page.locator(".mcard .cstats p").count() == 0)
        check(f"{tag}: the House is outlined on the board while its card is open", page.locator("polygon.selected").count() == 1)
        shot(page, f"house-card-{w}-{scheme}")
        # Ana's name in the Inside row opens her card, which says where she is without a coordinate
        page.locator(".mcard .cs:has(dt:text-is('Inside')) button[data-pl]").first.click(); page.wait_for_selector(".mcard h2:has-text('Ana')")
        piece_row = text(page, ".mcard .cs:has(dt:text-is('Piece'))")
        check(f"{tag}: Ana's card says 'In the House' where a coordinate would be ({piece_row[:60]})", "In the House" in piece_row and "At " not in piece_row.split("Moves")[0])
        shot(page, f"player-card-{w}-{scheme}")
        page.get_by_role("button", name="Back").first.click() if page.get_by_role("button", name="Back").count() else None
        shut(page) if page.locator(".mcard").count() else None
        check(f"{tag}: closing the card clears the outline", page.locator("polygon.selected").count() == 0)
        # the Pancake in the Inside row opens its card
        cx, cy = centre(page, top(2, 1)); page.mouse.click(cx, cy); page.wait_for_selector(".mcard")
        page.locator(".mcard button[data-icreature]").first.click(); page.wait_for_selector(".mcard h2:has-text('Pancake')")
        check(f"{tag}: the creature in the Inside row opens its card", text(page, ".mcard h2") == "Pancake")
        shut(page)
        # tapping Ana's name in the player list selects the House and opens its card
        page.locator("#pr-teal").scroll_into_view_if_needed(); page.locator("#pr-teal").click(); page.wait_for_selector(".mcard")
        check(f"{tag}: tapping Ana's name in the player list opens the House's card with her in the Inside row", page.get_attribute(".mcard", "aria-label") == "House" and "Ana" in text(page, ".mcard .cs:has(dt:text-is('Inside')) dd"))
        check(f"{tag}: and the House is selected on the board", page.locator("polygon.selected").count() == 1)
        shut(page)
        # Bo is not inside: his name opens his own card, and his tile too
        page.locator("#pr-cobalt").scroll_into_view_if_needed(); page.locator("#pr-cobalt").click(); page.wait_for_selector(".mcard")
        check(f"{tag}: Bo (on a 1x1 structure, not inside) still opens his own card by name", page.get_attribute(".mcard", "aria-label") == "Bo", str(page.get_attribute(".mcard", "aria-label")))
        shut(page)
        # "You" centers on the House and opens its card
        page.locator("button[data-ctl='me']").click(); page.wait_for_selector(".mcard")
        check(f"{tag}: 'You' (Ana is inside) opens the House's card", page.get_attribute(".mcard", "aria-label") == "House")
        shut(page)
        vb = page.evaluate("document.querySelector('#board-wrap svg').getAttribute('viewBox')")
        sb = page.locator("g.structure-art[data-structure]").first.bounding_box(); wb = page.locator("#board-wrap").bounding_box()
        check(f"{tag}: after 'You' the House is in view ({vb})", sb and wb and wb["x"] <= sb["x"] + sb["width"] / 2 <= wb["x"] + wb["width"] and wb["y"] <= sb["y"] + sb["height"] / 2 <= wb["y"] + wb["height"])
        shot(page, f"you-{w}-{scheme}")
        check(f"{tag}: no sideways scroll ({w})", page.evaluate("document.documentElement.scrollWidth") <= w)
        check(f"{tag}: no page errors", not errors, "; ".join(errors))
        c.close()
    b.close()
sys.exit(1 if failed else 0)
