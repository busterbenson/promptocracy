# The Inventory Bar in real Chromium (called by tests/inventory-bar-browser.mjs). Game "striking", day 6: Ana (teal, you) holds 2 Flowers and 1 Pebble (it came on day 1); Bo (cobalt) holds nothing.
# Fixture rule 713 turns the bar on, 706 lets a player give one Flower a day to another player, 710 lets a player use a Pebble from the day after they got it. The bar is a sideways row below the board and above the
# move bar; dragging a slot reorders it and the order is saved (it survives a reload); clicking a usable item picks an action and then a target, and only targets the rules allow are in the list; an item the rules
# allow nothing for opens nothing. A visitor has no bar. No helper text. At 390 one real finger long-press drag is tried through the Chrome DevTools Protocol (a touch press held for 500 ms, then moved).
# Usage: browser-inventory-bar.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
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

def names(page): return [s.get_attribute("aria-label") for s in page.locator(".invbar .invslot").all()]
def saved(page):
    r = page.context.request.get(base + f"/{SLUG}/api/panels")
    return [p for p in r.json()["panels"] if p["panel"] == "inventory-bar"][0]["order"]
def center(loc):
    b = loc.bounding_box(); return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
def mouse_drag(page, src, dst_x, release_dy=0):
    """Press on a slot, move to dst_x along the row, then (release_dy) off the bar, and release there."""
    sx, sy = center(src)
    page.mouse.move(sx, sy); page.mouse.down()
    steps = 12
    for i in range(1, steps + 1): page.mouse.move(sx + (dst_x - sx) * i / steps, sy)
    if release_dy: page.mouse.move(dst_x, sy + release_dy, steps=6)
    page.mouse.up()
def touch_drag(page, src, dst_x, hold_ms=500):
    """One real finger through the Chrome DevTools Protocol: press, hold, move, lift."""
    cdp = page.context.new_cdp_session(page)
    sx, sy = center(src)
    pt = lambda x: [{"x": x, "y": sy, "id": 1}]
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": pt(sx)})
    page.wait_for_timeout(hold_ms)
    steps = 10
    for i in range(1, steps + 1):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": pt(sx + (dst_x - sx) * i / steps)}); page.wait_for_timeout(30)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
def settled(page): page.wait_for_function("!document.querySelector('.invbar .invslot.busy, .invbar .dragging')", timeout=10000); page.wait_for_timeout(500)

with sync_playwright() as p:
    b = launch(p)
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page, errors = load(c)
    bar = page.locator("#panel-bar .invbar")

    # where it is, and what is in it
    check("a signed-in player has the bar, named by its feature, with a sideways row of two items: Flower ×2 and Pebble", bar.count() == 1 and bar.get_attribute("aria-label") == "Inventory Bar" and names(page) == ["Flower ×2", "Pebble"], str(names(page)))
    bb, bw, mv = bar.bounding_box(), page.locator("#board-wrap").bounding_box(), page.locator("#movebar").bounding_box()
    check("it is below the board and above the move bar, as wide as the board", bb["y"] >= bw["y"] + bw["height"] - 1 and bb["y"] + bb["height"] <= mv["y"] + 1 and abs(bb["width"] - bw["width"]) <= 2, f"bar {bb} board {bw} move {mv}")
    sizes = [s.bounding_box() for s in page.locator(".invbar .invslot").all()]
    check("every slot is at least 44 px by 44 px", all(s["width"] >= 44 and s["height"] >= 44 for s in sizes), str(sizes))
    check("the page does not scroll sideways", page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
    check("no helper text: the bar holds no paragraph and only the counts as visible words", bar.locator("p").count() == 0 and [t for t in bar.locator(".xn").all_inner_texts()] == ["×2"], bar.inner_text())
    shot(page, "bar")

    # the bar stays when the board is hidden (it is below the board, not on it)
    page.locator("#board-toggle").dispatch_event("click"); page.wait_for_timeout(300)   # (the Gremlin's panel can sit over the button at 1280: the page's own handler is what is under test)
    check("the bar stays when the board is hidden", bar.is_visible())
    page.locator("#board-toggle").dispatch_event("click"); page.wait_for_timeout(300)

    # reorder by dragging with the mouse: the Pebble goes first, the order is saved and survives a reload; the click that ends a drag opens nothing
    peb, flo = page.locator(".invbar .invslot[data-slot='I2']"), page.locator(".invbar .invslot[data-slot='I1']")
    fb = flo.bounding_box()
    mouse_drag(page, peb, fb["x"] + 4, release_dy=-120)   # released over the board, off the bar: the drag still ends and saves
    settled(page)
    check("dragging the Pebble before the Flower reorders the row, though it was released off the bar", names(page) == ["Pebble", "Flower ×2"], str(names(page)))
    check("no slot is left in the dragging state", page.locator(".invbar .dragging").count() == 0)
    check("the click that ends a drag opens nothing", page.locator(".invpick").count() == 0)
    check("the new order is saved: Pebble, then Flower", saved(page) == ["I2", "I1"], str(saved(page)))
    page.reload(wait_until="domcontentloaded"); page.wait_for_selector(".invbar .invslot"); page.wait_for_timeout(500)
    check("and it is the same after a reload", names(page) == ["Pebble", "Flower ×2"], str(names(page)))
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"no sideways scroll after a drag ({sw} <= {w})", sw <= w)
    shot(page, "bar-reordered")

    # the keyboard: Alt with an arrow moves the focused slot, focus stays on it, two moves in a row work, and each is saved
    peb = page.locator(".invbar .invslot[data-slot='I2']"); peb.focus()
    page.keyboard.press("Alt+ArrowRight"); settled(page)
    check("Alt+ArrowRight moves the focused Pebble after the Flower, focus stays on it, and the order is saved", names(page) == ["Flower ×2", "Pebble"] and page.evaluate("document.activeElement && document.activeElement.dataset.slot") == "I2" and saved(page) == ["I1", "I2"], f"{names(page)} {page.evaluate('document.activeElement && document.activeElement.dataset.slot')} {saved(page)}")
    page.keyboard.press("Alt+ArrowLeft"); settled(page)
    check("a second move (Alt+ArrowLeft) works from where focus stayed, and is saved", names(page) == ["Pebble", "Flower ×2"] and page.evaluate("document.activeElement && document.activeElement.dataset.slot") == "I2" and saved(page) == ["I2", "I1"], f"{names(page)} {saved(page)}")

    # a save the server refuses: the row goes back to the saved order and the reason is shown (the picker is not opened)
    page.route("**/api/item-order", lambda r: r.fulfill(status=409, content_type="application/json", body='{"error":"There is no Inventory Bar to arrange."}'))
    flo = page.locator(".invbar .invslot[data-slot='I1']")
    mouse_drag(page, flo, page.locator(".invbar .invslot[data-slot='I2']").bounding_box()["x"] + 4)
    page.wait_for_selector(".invbar .notice.err"); settled(page)
    check("a refused save puts the row back and shows the reason, with no picker opened", names(page) == ["Pebble", "Flower ×2"] and page.locator(".invbar .notice.err").inner_text().strip() == "There is no Inventory Bar to arrange." and page.locator(".invpick").count() == 0, f"{names(page)}")
    shot(page, "bar-save-refused")
    page.unroute("**/api/item-order")
    errors[:] = [e for e in errors if "409" not in e]   # the refusal above is on purpose; the browser logs it as a failed resource
    check("the order saved before the refusal is still the saved one", saved(page) == ["I2", "I1"], str(saved(page)))

    # one real finger (only where the page has touch, at 390): a quick swipe scrolls the row and reorders nothing; a press held 500 ms and then moved drags the slot. The Pebble goes back behind the Flower.
    order = ["Pebble", "Flower ×2"]
    if w < 500:
        peb, flo = page.locator(".invbar .invslot[data-slot='I2']"), page.locator(".invbar .invslot[data-slot='I1']")
        touch_drag(page, peb, center(flo)[0] + 4, hold_ms=0); page.wait_for_timeout(600)
        check("a quick finger swipe does not reorder (it scrolls the row)", names(page) == order and saved(page) == ["I2", "I1"], f"{names(page)} {saved(page)}")
        peb, flo = page.locator(".invbar .invslot[data-slot='I2']"), page.locator(".invbar .invslot[data-slot='I1']")
        touch_drag(page, peb, flo.bounding_box()["x"] + flo.bounding_box()["width"] - 4, hold_ms=500)
        settled(page)
        order = ["Flower ×2", "Pebble"]
        check("TOUCH: a finger pressed 500 ms on the Pebble and moved past the Flower reorders the row, and the order is saved", names(page) == order and saved(page) == ["I1", "I2"], f"{names(page)} {saved(page)}")
        check("TOUCH: lifting the finger opens no picker", page.locator(".invpick").count() == 0)
        flo = page.locator(".invbar .invslot[data-slot='I1']")
        touch_drag(page, flo, center(flo)[0], hold_ms=500); page.wait_for_timeout(500)
        check("TOUCH: a press held 500 ms that goes nowhere saves nothing and leaves nothing stuck in the dragging state", saved(page) == ["I1", "I2"] and page.locator(".invbar .dragging").count() == 0, f"{saved(page)}")
        shot(page, "bar-touch-reordered")

    # a single tap does not reorder anything and does not save
    peb, flo = page.locator(".invbar .invslot[data-slot='I2']"), page.locator(".invbar .invslot[data-slot='I1']")
    peb.click(); page.wait_for_selector(".invpick")
    check("a tap on the Pebble offers one action, Use (it can't be given), and no targets yet", [x.strip() for x in page.locator(".invpick .ip-a .ip-b").all_inner_texts()] == ["Use"] and page.locator(".invpick .ip-t").count() == 0, page.locator(".invpick").inner_text())
    check("a tap saved nothing new", saved(page) == (["I1", "I2"] if w < 500 else ["I2", "I1"]), str(saved(page)))
    page.locator(".invpick [data-ip='close']").click(); page.wait_for_selector(".invpick", state="detached")

    # the Flower: the actions are Give only; the targets are only Bo (not Ana herself); one tap on Bo gives
    flo.click(); page.wait_for_selector(".invpick")
    pk = " ".join(page.locator(".invpick").inner_text().split())
    check("a tap on the Flower offers one action, Give, and nothing else on the picker but its name and Close", pk == "Flower Close Give", pk)
    ab = page.locator(".invpick .ip-b").first.bounding_box()
    check("the picker's buttons are at least 44 px high", all(x.bounding_box()["height"] >= 44 for x in page.locator(".invpick button").all()), str(ab))
    shot(page, "picker-actions")
    page.locator(".invpick .ip-b", has_text="Give").click(); page.wait_for_selector(".invpick .ip-t")
    tg = [" ".join(x.split()) for x in page.locator(".invpick .ip-t .ip-b").all_inner_texts()]
    check("giving a Flower offers only Bo as a target (the rules allow nothing else)", tg == ["Bo"], str(tg))
    check("a Back and a Close button are there, and the page does not scroll sideways", page.locator(".invpick [data-ip='back']").count() == 1 and page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
    shot(page, "picker-targets")
    page.locator(".invpick .ip-t .ip-b").first.click()
    page.wait_for_function("!document.querySelector('.invpick')", timeout=15000)
    page.wait_for_function("document.querySelector('.invbar .invslot[data-slot=\"I1\"]') && document.querySelector('.invbar .invslot[data-slot=\"I1\"]').getAttribute('aria-label') === 'Flower'", timeout=15000)
    settled(page)
    check("giving to Bo leaves Ana one Flower (no count), the picker is closed and the order is unchanged", names(page) == [order[0].replace(" ×2", ""), order[1].replace(" ×2", "")] and page.locator(".invpick").count() == 0, str(names(page)))
    flo = page.locator(".invbar .invslot[data-slot='I1']")
    check("the Flower is now marked unusable (the rules allow one give a day): aria-disabled", flo.get_attribute("aria-disabled") == "true", str(flo.get_attribute("aria-disabled")))
    flo.click(force=True); page.wait_for_timeout(400)   # force: Playwright waits forever on a control marked aria-disabled
    check("a click on an item with nothing to pick opens nothing", page.locator(".invpick").count() == 0)
    page.locator("#tab-history").click(); page.wait_for_timeout(500)
    hist = " ".join(page.inner_text("#p-history").split())
    check("History has the give", "Ana" in hist and "Bo" in hist and "Flower" in hist, hist[-300:])
    page.locator("#tab-summary").click(); page.wait_for_timeout(300)

    # the Pebble: Use runs at once (one tap after the action); the Pebble is gone and the Flowers the rule draws are held
    page.locator(".invbar .invslot[data-slot='I2']").click(); page.wait_for_selector(".invpick")
    page.locator(".invpick .ip-b", has_text="Use").click()
    page.wait_for_function("document.querySelector('.invbar .invslot[data-slot=\"I1\"]') && /×4/.test(document.querySelector('.invbar .invslot[data-slot=\"I1\"]').getAttribute('aria-label'))", timeout=15000)
    settled(page)
    check("using the Pebble spends it and the Flowers the rule draws arrive: the bar holds Flower ×4 only", names(page) == ["Flower ×4"] and page.locator(".invpick").count() == 0, str(names(page)))
    check("the saved order still names the Pebble Ana no longer holds (it takes its place if one comes back)", "I2" in saved(page), str(saved(page)))
    shot(page, "bar-after-use")

    ok, detail = quiet(page, 3)
    check("the idle page makes no request storm", ok, detail)
    check("no page errors", not errors, "; ".join(errors))
    c.close()

    # a visitor has no bar
    v = b.new_context(viewport={"width": w, "height": h}, color_scheme=scheme)
    vp, verr = load(v)
    check("a visitor has no bar, and its slot is hidden", vp.locator(".invbar").count() == 0 and not vp.locator("#panel-bar").is_visible(), str(vp.locator(".invbar").count()))
    check("no page errors for the visitor", not verr, "; ".join(verr))
    b.close()
sys.exit(1 if failed else 0)
