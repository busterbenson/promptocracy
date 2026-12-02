# Move onto a structure from its card, in real Chromium (called by tests/enter-browser.mjs). Game "housed", day 1: the 2x2 House (anchor 1,1), a Flower at -1,2 and another at -3,-3;
# Ana (teal) at 0,1 and Bo (cobalt) at -2,1. Usage: browser-enter.py <base> <screenshot dir or -> <ana cookie> <bo cookie> <width> <height> <light|dark>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, ana_cookie, bo_cookie, W, H, scheme = sys.argv[1:8]
W, H = int(W), int(H)
host = urlparse(base).hostname
failed = []
SLUG = "housed"
tag = f"{W} {scheme}"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name):
    if out != "-": page.screenshot(path=f"{out}/{name}-{W}-{scheme}.png")

def new_page(b, cookie):
    c = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=1, color_scheme=scheme, has_touch=W < 500)
    if cookie: c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("polygon.top"); page.wait_for_timeout(900)
    mn = page.locator('#chatcol [data-c="min"]')
    if mn.count() and mn.is_visible(): mn.click(); page.wait_for_timeout(300)
    return c, page, errors

def top(x, y): return f"polygon.top[data-x='{x}'][data-y='{y}']"
def text(page, sel): return " ".join(page.inner_text(sel).split())
def tap(page, x, y):
    bb = page.locator(top(x, y)).first.bounding_box()
    covered = bb and page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return !(e && e.matches && e.matches('polygon, g, svg')); }", [bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2])
    if not bb or covered or bb["x"] < 0 or bb["y"] < 0 or bb["x"] + bb["width"] > W or bb["y"] + bb["height"] > H:   # off the phone's screen (the board is centred on you), or under a board control: the tile list reaches it
        page.evaluate(f"document.querySelector(\"#tile-list button[data-x='{x}'][data-y='{y}']\").click()"); page.wait_for_selector(".mcard"); return
    page.mouse.click(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
    try: page.wait_for_selector(".mcard", timeout=5000)
    except Exception:
        if out != "-": page.screenshot(path=f"{out}/tap-failed-{x}-{y}-{W}-{scheme}.png")
        raise
def shut(page):
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
def move_row(page): return page.locator(".mcard .cs", has=page.locator("dt", has_text="Move"))
STEP = ".mcard button[data-stepto]"

with sync_playwright() as p:
    b = launch(p)
    # ---- Ana: the House ----
    c, page, errors = new_page(b, ana_cookie)
    tap(page, 2, 2)   # the far corner of the House: Ana (0,1) is 2 away from it, 1 from (1,1) and (1,2)
    check(f"{tag}: tapping a House tile opens the House's card (it does not move)", page.get_attribute(".mcard", "aria-label") == "House" and page.locator("polygon.pending, #make-move").count() == 0)
    check(f"{tag}: the card carries 'Enter the House', enabled", page.locator(STEP).count() == 1 and page.locator(STEP).inner_text().strip() == "Enter the House" and page.locator(STEP).is_enabled(), page.locator(STEP).count() and page.locator(STEP).inner_text())
    check(f"{tag}: no helper paragraph and no reason beside an enabled button", page.locator(".mcard .cstats p").count() == 0 and move_row(page).locator(".mnote").count() == 0)
    shot(page, "house-card-enter")
    shut(page)
    # the tile list (keyboard / screen reader) reaches the same card and action
    page.evaluate("document.querySelector(\"#tile-list button[data-x='1'][data-y='2']\").click()"); page.wait_for_selector(".mcard")
    check(f"{tag}: the tile list's House tile opens the card with the same action", page.get_attribute(".mcard", "aria-label") == "House" and page.locator(STEP).count() == 1)
    page.locator(STEP).focus()
    check(f"{tag}: the action is a focusable button", page.evaluate("document.activeElement && document.activeElement.hasAttribute('data-stepto')"))
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelectorAll(\"g.piece[data-piece='teal']\").length === 0")
    page.wait_for_selector(".mcard .cs:has(dt:text-is('Inside'))")
    inside = text(page, ".mcard .cs:has(dt:text-is('Inside')) dd")
    check(f"{tag}: Enter the House by keyboard: Ana's piece is hidden and the card lists her inside ({inside})", "Ana" in inside and page.get_attribute(".mcard", "aria-label") == "House")
    check(f"{tag}: the House carries the badge now", page.locator("g.inside-badge circle").count() >= 1)
    step = page.locator(STEP)
    check(f"{tag}: after the day's move the action is disabled with 'Already moved' beside it", step.count() == 1 and step.is_disabled() and "Already moved" in text(page, ".mcard .cs:has(dt:text-is('Move'))"), text(page, ".mcard .cstats")[:120])
    shot(page, "house-card-entered")
    shut(page)
    check(f"{tag}: the move bar says where Ana moved", "Moved to" in text(page, "#movebar"), text(page, "#movebar"))
    check(f"{tag}: no page errors (Ana)", not errors, "; ".join(errors))
    c.close()
    # ---- Ana's view before moving, out of reach: needs a fresh day, so a second player does it: Bo ----
    c, page, errors = new_page(b, bo_cookie)
    marks = page.locator("g.structure-art[data-structure] g.smark")
    check(f"{tag}: the Flowers have no drawing, so each stands as a neutral marker with the entry's letter, S (two on the board)", marks.count() == 2 and all((page.locator("g.smark text").nth(i).text_content() or "").strip() == "S" for i in range(marks.count())), str(marks.count()))
    mb = marks.first.bounding_box()
    check(f"{tag}: a marker is visible in the board", mb and mb["width"] > 10 and mb["height"] > 10)
    shot(page, "board-markers")
    tap(page, -3, -3)
    check(f"{tag}: a Flower out of reach opens its card", page.get_attribute(".mcard", "aria-label") == "Flower")
    step = page.locator(STEP)
    check(f"{tag}: out of reach: 'Step onto the Flower' is disabled with 'Too far' beside it", step.count() == 1 and step.inner_text().strip() == "Step onto the Flower" and step.is_disabled() and "Too far" in text(page, ".mcard .cs:has(dt:text-is('Move'))"), text(page, ".mcard .cstats")[:120])
    shot(page, "flower-card-too-far")
    shut(page)
    tap(page, -1, 2)
    step = page.locator(STEP)
    check(f"{tag}: a Flower within reach: 'Step onto the Flower' is enabled", step.count() == 1 and step.inner_text().strip() == "Step onto the Flower" and step.is_enabled())
    shot(page, "flower-card-step")
    step.click()
    page.wait_for_function("document.querySelector('#movebar') && document.querySelector('#movebar').innerText.indexOf('Moved to') >= 0")
    check(f"{tag}: Bo's piece landed on the Flower's tile and the card stays (the move went through the move route)", page.locator("#board-wrap g.piece[data-piece='cobalt']").count() == 1 and page.get_attribute(".mcard", "aria-label") == "Flower", str(page.get_attribute(".mcard", "aria-label")))
    check(f"{tag}: after moving, Step onto the Flower is disabled: Already moved", page.locator(STEP).is_disabled() and "Already moved" in text(page, ".mcard .cs:has(dt:text-is('Move'))"))
    shut(page)
    check(f"{tag}: no sideways scroll ({W})", page.evaluate("document.documentElement.scrollWidth") <= W)
    check(f"{tag}: no page errors (Bo)", not errors, "; ".join(errors))
    c.close()
    # ---- a visitor: no move at all ----
    c, page, errors = new_page(b, None)
    tap(page, 1, 1)
    check(f"{tag}: a visitor sees the House's card with no move action", page.get_attribute(".mcard", "aria-label") == "House" and page.locator(STEP).count() == 0 and move_row(page).count() == 0)
    check(f"{tag}: no page errors (visitor)", not errors, "; ".join(errors))
    c.close()
    b.close()
sys.exit(1 if failed else 0)
