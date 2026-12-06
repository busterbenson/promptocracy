# A held item's Use control in real Chromium (called by tests/use-item-browser.mjs). Game "striking", day 6: Ana (teal, you) holds 2 Pebbles that came on day 1 and today; Bo (cobalt) holds 1 Pebble.
# Fixture rule 710 lets a player use a Pebble from the day after they got it (the oldest unit counts) for 1 to 5 Flowers. The control is on YOUR card only, with the rule's pill, a disabled
# one carries the rule's reason; nothing on anyone else's card and for a signed-out visitor, and no helper text.
# Usage: browser-use-item.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, width, scheme = sys.argv[1:6]
host = urlparse(base).hostname
failed = []
SLUG = "striking"
w, h = int(width), (900 if int(width) > 500 else 844)
tag = f"{w} {scheme}"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + f"{tag}: " + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name, **kw):
    if out != "-": page.screenshot(path=f"{out}/{name}-{w}-{scheme}.png", **kw)

def text(page, sel): return " ".join(page.inner_text(sel).split())
def labels(page): return [t.strip().capitalize() for t in page.locator(".mcard .cstats dt").all_inner_texts()]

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

    # your own card: Holds the Pebbles (x2), and a Use row with the button and the rule that allows it (710), no paragraph
    page.locator("#pr-teal").click(); page.wait_for_selector(".mcard")
    btn = page.locator("button[data-useitem='I2']")
    check("Ana's own card holds Pebble x2 and has a Use row with 'Use Pebble', enabled, rule 710, and no paragraph", btn.count() == 1 and btn.is_enabled() and btn.inner_text().strip() == "Use Pebble"
          and page.locator(".mcard .hold .xn").inner_text().strip() == "×2" and page.locator(".mcard .cs:has(button[data-useitem='I2']) .rref[data-clause='710']").count() == 1 and page.locator(".mcard .cs:has(button[data-useitem='I2']) p").count() == 0, text(page, ".mcard"))
    check("no helper text: the card's rows are labels only", set(labels(page)) <= {"Hearts", "Points", "Today", "Piece", "Holds", "Use"}, str(labels(page)))
    shot(page, "use-allowed")
    btn.click()
    page.wait_for_function("document.querySelector('.mcard') && document.querySelector('.mcard').innerText.indexOf('710.1') >= 0", timeout=15000)   # the button is held while the use and the day's reload are in flight; the reason is there when they are done
    page.wait_for_timeout(700)   # the held button's busy mark is gone once the day's reload is done
    card = text(page, ".mcard")
    check("after the use Ana holds 1 Pebble (no count) and 3 Flowers (the draw), and the Use button is disabled with the rule's reason: the unit left came today",
          page.locator(".mcard .hold").count() == 2 and "Flower ×3" in card and "Pebble" in card and "Pebble ×" not in card and "You can use a Pebble from the day after you got it (710.1)." in card, card)
    shot(page, "use-disabled")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

    # another player's card: Holds, but no Use at all (you can only use your own)
    page.locator("#pr-cobalt").click(); page.wait_for_selector(".mcard")
    check("Bo's card has no Use row and no Use button, though he holds a Pebble", "Use" not in labels(page) and page.locator("button[data-useitem]").count() == 0, text(page, ".mcard"))
    shot(page, "use-other")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

    page.locator("#tab-history").click(); page.wait_for_timeout(500)
    hist = text(page, "#p-history")
    check("History has the lines: Ana used a Pebble (I2); Ana got 3 of Flower (I1)", "Ana (Teal) used a Pebble (I2)." in hist and "Ana got 3 of Flower (I1)." in hist, hist[-400:])
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"no sideways scroll ({sw} <= {w})", sw <= w)
    check("no page errors", not errors, "; ".join(errors))
    c.close()

    # a signed-out visitor: Ana's card, no control
    v = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    vpage, verrors = load(v)
    vpage.locator("#pr-teal").click(); vpage.wait_for_selector(".mcard")
    check("a signed-out visitor sees Ana's card with no Use row and no button", "Use" not in labels(vpage) and vpage.locator("button[data-useitem]").count() == 0, text(vpage, ".mcard"))
    vsw = vpage.evaluate("document.documentElement.scrollWidth")
    check(f"visitor: no sideways scroll ({vsw} <= {w}) and no page errors", vsw <= w and not verrors, "; ".join(verrors))
    v.close()
    b.close()
sys.exit(1 if failed else 0)
