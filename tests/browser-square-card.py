# The card of a square in real Chromium (called by tests/square-card-browser.mjs). Game "stacked", day 1: Ana (teal, you) on Grass at 0,0; Bo (cobalt) inside the 2x2 House
# (anchor -3,-3) on a Stinky Square tile at -3,-3; a Pancake on Grass at -2,2; Grass with a Pancake and a Flower (a 1x1 structure) at 1,0; Grass with a Flower alone at 0,1
# (no creature on it, so Ana may step onto it); Grass alone at 2,2.
# Usage: browser-square-card.py <base> <screenshot dir or -> <cookie>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie = sys.argv[1:4]
host = urlparse(base).hostname
failed = []
SLUG = "stacked"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name):
    if out == "-": return
    page.wait_for_load_state("networkidle"); page.wait_for_timeout(500)   # the drawings are new <image>s in the card: let them arrive before the picture is taken
    page.screenshot(path=f"{out}/{name}.png")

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
def tap(page, x, y):
    cx, cy = centre(page, top(x, y)); page.mouse.click(cx, cy); page.wait_for_selector(".mcard")
def tabs(page): return [t.strip() for t in page.locator(".mcard .sqtab").all_inner_texts()]
def selected(page): return page.locator(".mcard .sqtab[aria-selected='true']").inner_text().strip()
def pick(page, name):
    page.locator(".mcard .sqtab", has_text=name).first.click(); page.wait_for_function(f"[...document.querySelectorAll('.mcard .sqtab[aria-selected=true]')].some(t => t.textContent.trim() === {name!r})")
def fits(page, w, h):
    bb = page.locator(".mcard").bounding_box()
    return bb["x"] >= 0 and bb["x"] + bb["width"] <= w + 1 and bb["y"] >= 0 and bb["y"] + bb["height"] <= h + 1

with sync_playwright() as p:
    b = launch(p)
    for w, h in [(1280, 900), (390, 844)]:
      for scheme in ["light", "dark"]:
        tag = f"{w} {scheme}"
        c, page, errors = new_page(b, w, h, scheme)

        # a tile alone: its own card, as before: no header picture, no tabs
        tap(page, 2, 2)
        check(f"{tag}: Grass alone opens the Grass card with no tab row and no square picture", page.get_attribute(".mcard", "aria-label").startswith("T1") and text(page, ".mcard h2") == "Grass" and page.locator(".sqtabs").count() == 0 and page.locator(".sqart").count() == 0, str(page.get_attribute(".mcard", "aria-label")))
        check(f"{tag}: the Grass card still carries the drawing", page.locator(".mcard .cart img.artimg").count() == 1)
        shot(page, f"1-grass-alone-{w}-{scheme}")
        shut(page)

        # a tile and a creature: the creature first (it is on top), the tile behind it
        tap(page, -2, 2)
        check(f"{tag}: Grass with a Pancake: two tabs, the Pancake first and selected ({tabs(page)}, {selected(page)})", tabs(page) == ["Pancake", "Grass"] and selected(page) == "Pancake")
        check(f"{tag}: the header draws the Pancake standing on its tile, as the board does", page.locator(".mcard svg.sqart g.creature").count() == 1 and page.locator(".mcard svg.sqart polygon.top").count() == 1)
        check(f"{tag}: the Pancake tab is its own card (hearts, temper, where)", text(page, ".mcard h2") == "Pancake" and page.locator(".mcard .sqpanel .cs:has(dt:text-is('Hearts'))").count() == 1 and page.locator(".mcard .sqpanel .cs:has(dt:text-is('Temper'))").count() == 1)
        check(f"{tag}: one picture, not two (the tab's own art slot is hidden)", page.locator(".mcard .sqpanel .cart").first.is_hidden())
        check(f"{tag}: the dialog is named for the tab", page.get_attribute(".mcard", "aria-label") == "Pancake")
        check(f"{tag}: the card fits the screen", fits(page, w, h))
        shot(page, f"2-tile-creature-{w}-{scheme}")
        pick(page, "Grass")
        check(f"{tag}: the Grass tab is the tile's own card (T1 Grass, kind tile)", text(page, ".mcard h2") == "Grass" and "tile" in text(page, ".mcard .mtop").lower() and page.get_attribute(".mcard", "aria-label").startswith("T1"), text(page, ".mcard .mtop"))
        check(f"{tag}: the same picture is still in the header", page.locator(".mcard svg.sqart g.creature").count() == 1)
        shot(page, f"2-tile-creature-grass-tab-{w}-{scheme}")
        shut(page)

        # a tile and a player's piece: Ana first, then Grass
        tap(page, 0, 0)
        check(f"{tag}: Ana's Grass tile: tabs Ana then Grass, Ana's card showing ({tabs(page)})", tabs(page) == ["Ana", "Grass"] and selected(page) == "Ana" and "player" in text(page, ".mcard .mmeta") and text(page, ".mcard h2").startswith("Ana"))
        check(f"{tag}: the header draws her piece on the tile", page.locator(".mcard svg.sqart g.piece[data-piece='teal']").count() == 1 and page.locator(".mcard svg.sqart polygon.top").count() == 1)
        shot(page, f"3-tile-player-{w}-{scheme}")
        pick(page, "Grass"); check(f"{tag}: and her tile's card is a tap away", text(page, ".mcard h2") == "Grass")
        shut(page)

        # a House with Bo inside: the piece inside is not drawn (and not a tab); it is in the House's Inside list
        tap(page, -3, -3)
        check(f"{tag}: the House square: tabs House then Stinky Square ({tabs(page)}), the House's card showing", tabs(page) == ["House", "Stinky Square"] and selected(page) == "House" and text(page, ".mcard h2") == "House")
        check(f"{tag}: Bo, inside, is not drawn in the header or given a tab; the House carries its badge", page.locator(".mcard svg.sqart g.piece").count() == 0 and page.locator(".mcard svg.sqart g.inside-badge").count() == 1 and page.locator(".mcard svg.sqart polygon.top").count() == 4)
        inside = text(page, ".mcard .cs:has(dt:text-is('Inside')) dd")
        check(f"{tag}: the House tab keeps its Inside row ({inside}) and the Enter action", "Bo" in inside and page.locator(".mcard [data-stepto]").count() == 1)
        check(f"{tag}: the House is outlined on the board while its card is up", page.locator("polygon.selected").count() == 1)
        shot(page, f"4-house-inside-{w}-{scheme}")
        pick(page, "Stinky Square"); check(f"{tag}: Stinky Square is its own tile card (T2)", text(page, ".mcard h2") == "Stinky Square" and page.get_attribute(".mcard", "aria-label").startswith("T2"))
        pick(page, "House")
        page.locator(".mcard .cs:has(dt:text-is('Inside')) button[data-pl]").first.click(); page.wait_for_selector(".mcard h2:has-text('Bo')")
        check(f"{tag}: Bo's name in the Inside list opens his card, pushed on the Back stack, with no tabs", page.locator(".sqtabs").count() == 0 and page.locator(".mbackbtn").count() == 1)
        page.locator(".mbackbtn").click(); page.wait_for_selector(".mcard .sqtab")
        check(f"{tag}: Back returns to the square card on the House tab", selected(page) == "House")
        pick(page, "Stinky Square")
        shut(page)
        check(f"{tag}: closing clears the outline", page.locator("polygon.selected").count() == 0)

        # three things: a Pancake and a Flower on Grass. Front to back: creature, structure, tile
        tap(page, 1, 0)
        check(f"{tag}: Grass with a Pancake and a Flower: three tabs, front to back ({tabs(page)})", tabs(page) == ["Pancake", "Flower", "Grass"] and selected(page) == "Pancake")
        check(f"{tag}: the header draws all of them on the one tile", page.locator(".mcard svg.sqart g.creature").count() == 1 and page.locator(".mcard svg.sqart g.structure-art").count() == 1 and page.locator(".mcard svg.sqart polygon.top").count() == 1)
        shot(page, f"5-three-things-{w}-{scheme}")
        pick(page, "Flower")
        step = page.locator(".mcard .sqpanel [data-stepto]")
        check(f"{tag}: the Flower tab is the structure's card with its own action (Step onto the Flower)", text(page, ".mcard h2") == "Flower" and step.count() == 1 and "Step onto the Flower" in step.inner_text() and not step.is_disabled(), text(page, ".mcard .sqpanel"))
        shot(page, f"5-three-things-flower-{w}-{scheme}")
        page.locator(".mcard .sqtab[aria-selected='true']").focus(); page.keyboard.press("ArrowRight")
        page.wait_for_function("document.querySelector('.mcard .sqtab[aria-selected=true]').textContent.trim() === 'Grass'")
        check(f"{tag}: the arrow key moves to the next tab and keeps focus on it", text(page, ".mcard h2") == "Grass" and page.evaluate("document.activeElement.dataset.sqtab") == "entry:T1")
        page.keyboard.press("ArrowRight")
        page.wait_for_function("document.querySelector('.mcard .sqtab[aria-selected=true]').textContent.trim() === 'Pancake'")
        check(f"{tag}: and wraps round to the first", text(page, ".mcard h2") == "Pancake")
        check(f"{tag}: the card fits the screen", fits(page, w, h))
        check(f"{tag}: no helper paragraphs in the card", page.locator(".mcard .cstats p").count() == 0)
        shut(page)

        # the tile list (keyboard and screen reader) opens the same card
        page.evaluate("document.querySelector('#tile-list button[data-x=\"1\"][data-y=\"0\"]').click()"); page.wait_for_selector(".mcard .sqtab")
        check(f"{tag}: the tile list opens the same card", len(tabs(page)) == 3)
        shut(page)
        check(f"{tag}: no sideways scroll ({w})", page.evaluate("document.documentElement.scrollWidth") <= w)
        check(f"{tag}: no page errors", not errors, "; ".join(errors))
        c.close()

    # the action on a tab really runs, once at the end (a move is final for the day): Step onto the Flower from its tab moves Ana onto that square
    c, page, errors = new_page(b, 1280, 900, "light")
    tap(page, 0, 1); pick(page, "Flower")
    page.locator(".mcard .sqpanel [data-stepto]").click()
    page.wait_for_function("document.getElementById('movebar').textContent.indexOf('Moved to') >= 0")
    check("the Flower tab's Step onto the Flower moves Ana there, as the bare card did", "Moved to" in text(page, "#movebar") and page.locator("#board-wrap g.piece[data-piece='teal']").count() == 1, text(page, "#movebar") + f" | pieces {page.locator('#board-wrap g.piece').count()}")
    check("the card stays on the Flower; Ana, now on the square, is a new tab in front of it", tabs(page) == ["Ana", "Flower", "Grass"] and selected(page) == "Flower" and text(page, ".mcard h2") == "Flower", f"{tabs(page)} {selected(page)}")
    check("and the Flower's Move row now says Already moved", page.locator(".mcard .sqpanel [data-stepto]").is_disabled() and "Already moved" in text(page, ".mcard .sqpanel .cs:has(dt:text-is('Move'))"))
    pick(page, "Ana"); check("Ana's tab is her card", "player" in text(page, ".mcard .mmeta") and page.locator(".mcard svg.sqart g.piece[data-piece='teal']").count() == 1)
    shot(page, "6-player-flower-grass-1280-light")
    check("no page errors", not errors, "; ".join(errors))
    c.close()
    b.close()
sys.exit(1 if failed else 0)
