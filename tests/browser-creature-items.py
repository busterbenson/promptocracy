# A creature's Holds and Give rows in real Chromium (called by tests/creature-items-browser.mjs). Game "hunted", day 3: Ana (teal, you) at 0,0 holds 2 Flowers; a Moth (neutral, id 1) at 1,0 already holds a
# Flower; a Blob (hostile, 3 hearts, id 2) at -1,0 holds nothing; a second Blob (id 3) at 2,1 is not next to her. Fixture rule 707 lets a living player next to a creature give it a Flower.
# Usage: browser-creature-items.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, width, scheme = sys.argv[1:6]
host = urlparse(base).hostname
failed = []
SLUG = "hunted"
w, h = int(width), (900 if int(width) > 500 else 844)
tag = f"{w} {scheme}"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + f"{tag}: " + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name, **kw):
    if out != "-": page.screenshot(path=f"{out}/{name}-{w}-{scheme}.png", **kw)

def text(page, sel): return " ".join(page.inner_text(sel).split())
def labels(page): return [t.strip().capitalize() for t in page.locator(".mcard .cstats dt").all_inner_texts()]

def open_tile(page, x, y):
    page.evaluate(f"document.querySelector('#tile-list button[data-x=\"{x}\"][data-y=\"{y}\"]').click()"); page.wait_for_selector(".mcard")

with sync_playwright() as p:
    b = launch(p)
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_timeout(800)

    # a creature holding a Flower: Holds row with the Flower's drawing and name, the rule that gave it (706); Give row enabled, with the rule that allows it (707)
    open_tile(page, 1, 0)
    check("the Moth's card has a Holds row with the Flower (drawing and name) and the Flower's rule 706", page.get_attribute(".mcard", "aria-label") == "Moth" and "Holds" in labels(page) and page.locator(".mcard .hold").count() == 1
          and "Flower" in text(page, ".mcard .hold") and page.locator(".mcard .hold .xn").count() == 0 and page.locator(".mcard .cs .rref[data-clause='706']").count() == 1 and page.locator(".mcard .hold svg, .mcard .hold img, .mcard .hold .arttile").count() >= 1, text(page, ".mcard"))
    btn = page.locator("button[data-givecreature='1']")
    check("the Moth's card has 'Give Moth a Flower', enabled, with rule 707 and no paragraph", btn.count() == 1 and btn.is_enabled() and btn.inner_text().strip() == "Give Moth a Flower" and page.locator(".mcard .cs:has(button[data-givecreature='1']) .rref[data-clause='707']").count() == 1 and page.locator(".mcard .cstats p").count() == 0, text(page, ".mcard"))
    check("no helper text: the card's rows are labels only (Hearts, Temper, At, Appeared, Holds, Give, Entry)", set(labels(page)) <= {"Hearts", "Temper", "At", "Appeared", "Holds", "Give", "Entry"}, str(labels(page)))
    shot(page, "creature-holds-give")
    btn.click()
    page.wait_for_function("document.querySelector('.mcard .hold .xn')", timeout=15000)
    page.wait_for_selector("button[data-givecreature='1']:not([disabled])", timeout=15000)   # the button is held while the give and the day's reload are in flight
    check("after the give the Moth holds the Flower x2 (it held one already) and Ana still holds one, so its Give stays enabled", page.locator(".mcard .hold .xn").inner_text().strip() == "×2" and page.locator("button[data-givecreature='1']").is_enabled(), text(page, ".mcard"))
    shot(page, "creature-after-give")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

    # a hostile creature eats it and loses a heart; a creature holding nothing has no Holds row
    open_tile(page, -1, 0)
    check("the Blob's card has no Holds row while it holds nothing, 3 of 3 hearts, and an enabled Give", "Holds" not in labels(page) and page.locator(".mcard .hts[aria-label='3 of 3 hearts']").count() == 1 and page.locator("button[data-givecreature='2']").is_enabled(), text(page, ".mcard"))
    page.locator("button[data-givecreature='2']").click()
    page.wait_for_selector(".mcard .hts[aria-label='2 of 3 hearts']", timeout=15000)
    check("after the give the Blob ate it: 2 of 3 hearts, still no Holds row", "Holds" not in labels(page) and page.locator(".mcard .hold").count() == 0, text(page, ".mcard"))
    shot(page, "creature-hostile-after-give")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

    # not next to it: Give disabled with the rule's reason beside it
    open_tile(page, 2, 1)
    far = page.locator("button[data-givecreature='3']")
    check("the far Blob's Give is disabled with its reason beside it, and the card has no other paragraph", far.count() == 1 and far.is_disabled() and page.locator(".mcard .cstats p").count() == 1 and "You need to be next to it (707.1)." in text(page, ".mcard") and page.locator(".mcard .cs:has(button[data-givecreature='3']) .rref[data-clause='707.1'], .mcard .cs:has(button[data-givecreature='3']) .rref[data-clause='707']").count() == 1, text(page, ".mcard"))
    shot(page, "creature-give-disabled")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

    open_tile(page, 1, 0)
    gone = page.locator("button[data-givecreature='1']")
    check("back on the Moth: Ana is out of Flowers, so its Give is disabled with 'You have no Flower.'", gone.is_disabled() and "You have no Flower." in text(page, ".mcard"), text(page, ".mcard"))
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
    page.locator("#tab-history").click(); page.wait_for_timeout(500)
    hist = text(page, "#p-history")
    check("History has the lines: Ana gave Moth a Flower; Ana gave Blob a Flower, Blob ate the Flower, Blob lost 1 heart and has 2 left", all(s in hist for s in ["Ana (Teal) gave Moth a Flower.", "Ana (Teal) gave Blob a Flower.", "Blob ate the Flower.", "Blob lost 1 heart and has 2 left."]), hist[:400])
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"no sideways scroll ({sw} <= {w})", sw <= w)
    check("no page errors", not errors, "; ".join(errors))
    c.close()
    b.close()
sys.exit(1 if failed else 0)
