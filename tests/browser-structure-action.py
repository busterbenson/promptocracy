# A structure's action buttons in real Chromium (called by tests/structure-action-browser.mjs). Game "chested", day 3: Ana (teal, you) at 0,0 stands next to the Treasure Chest at 1,0; Bo and Cy are far away.
# Fixture rule 709: next to a chest a player can open it (it leaves the board, 2 Gold coins) and a shake is always refused. The buttons exist ONLY where a rule offers a verb on the structure.
# Usage: browser-structure-action.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, width, scheme = sys.argv[1:6]
host = urlparse(base).hostname
failed = []
SLUG = "chested"
w, h = int(width), (900 if int(width) > 500 else 844)
tag = f"{w} {scheme}"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + f"{tag}: " + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name, **kw):
    if out != "-": page.screenshot(path=f"{out}/{name}-{w}-{scheme}.png", **kw)

def text(page, sel): return " ".join(page.inner_text(sel).split())
def labels(page): return [t.strip().capitalize() for t in page.locator(".mcard .cstats dt").all_inner_texts()]
def top(x, y): return f"polygon.top[data-x='{x}'][data-y='{y}']"
def tap(page, x, y):
    bb = page.locator(top(x, y)).first.bounding_box()
    page.mouse.click(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)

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
    # a signed-out visitor first: the same chest, a card, no control
    v = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    vpage, verrors = load(v)
    tap(vpage, 1, 0); vpage.wait_for_selector(".mcard")
    check("a signed-out visitor sees the chest's card with no action row and no button", vpage.get_attribute(".mcard", "aria-label") == "Treasure Chest" and "Act" not in labels(vpage) and vpage.locator("button[data-structureact]").count() == 0, text(vpage, ".mcard"))
    shot(vpage, "structure-action-visitor")
    vsw = vpage.evaluate("document.documentElement.scrollWidth")
    check(f"visitor: no sideways scroll ({vsw} <= {w}) and no page errors", vsw <= w and not verrors, "; ".join(verrors))
    v.close()

    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page, errors = load(c)

    tap(page, 1, 0); page.wait_for_selector(".mcard")
    open_b, shake_b = page.locator("button[data-structureact][data-verb='open']"), page.locator("button[data-structureact][data-verb='shake']")
    check("the chest's card has an 'Open the Treasure Chest' button, enabled, with rule 709 and no paragraph", page.get_attribute(".mcard", "aria-label") == "Treasure Chest" and open_b.count() == 1 and open_b.is_enabled() and open_b.inner_text().strip() == "Open the Treasure Chest"
          and page.locator(".mcard .cs:has(button[data-verb='open']) .rref[data-clause='709']").count() == 1 and page.locator(".mcard .cs:has(button[data-verb='open']) p").count() == 0, text(page, ".mcard"))
    check("and a disabled 'Shake the Treasure Chest' with its reason under it", shake_b.count() == 1 and shake_b.is_disabled() and "A shaken chest stays shut" in text(page, ".mcard .cs:has(button[data-verb='shake'])"), text(page, ".mcard"))
    shot(page, "structure-action-offered")
    open_b.click()
    page.wait_for_function("document.querySelectorAll('button[data-structureact]').length === 0", timeout=15000)
    check("after the click no action button is offered (the chest left the board)", page.locator("button[data-structureact]").count() == 0)
    shot(page, "structure-action-after")
    if page.locator(".mcard").count(): page.keyboard.press("Escape")
    page.locator("#tab-history").click(); page.wait_for_timeout(500)
    hist = text(page, "#p-history")
    check("History has the line: Ana (Teal) chose to open the Treasure Chest.", "Ana (Teal) chose to open the Treasure Chest." in hist, hist[-400:])
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"no sideways scroll ({sw} <= {w})", sw <= w)
    check("no page errors", not errors, "; ".join(errors))
    c.close()

    b.close()
sys.exit(1 if failed else 0)
