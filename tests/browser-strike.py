# A creature's Strike control in real Chromium (called by tests/strike-browser.mjs). Game "striking", day 3: Ana (teal, you) at 0,0; a hostile Blob (3 hearts, id 1) at 1,0 is next to her; a neutral Moth (id 2) at -1,0
# is next to her too; a second hostile Blob (id 3) at 2,2 is not. Fixture rule 708 lets a living player next to a hostile creature strike it. The control exists ONLY where the rules would allow the strike.
# Usage: browser-strike.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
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

def open_tile(page, x, y):
    page.evaluate(f"document.querySelector('#tile-list button[data-x=\"{x}\"][data-y=\"{y}\"]').click()"); page.wait_for_selector(".mcard")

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

    # a hostile creature next to you: a Strike row with the button and the rule that allowed it (708), no paragraph
    open_tile(page, 1, 0)
    btn = page.locator("button[data-strike='1']")
    check("the Blob next to Ana has a Strike row with 'Strike Blob', enabled, and rule 708, and no paragraph", btn.count() == 1 and btn.is_enabled() and btn.inner_text().strip() == "Strike Blob"
          and page.locator(".mcard .cs:has(button[data-strike='1']) .rref[data-clause='708']").count() == 1 and page.locator(".mcard .cstats p").count() == 0, text(page, ".mcard"))
    check("no helper text: the card's rows are labels only (Hearts, Temper, At, Appeared, Strike, Entry)", set(labels(page)) <= {"Hearts", "Temper", "At", "Appeared", "Strike", "Entry"}, str(labels(page)))
    check("the Blob has 3 of 3 hearts before the strike", page.locator(".mcard .hts[aria-label='3 of 3 hearts']").count() == 1)
    shot(page, "strike-allowed")
    btn.click()
    page.wait_for_selector(".mcard .hts[aria-label='2 of 3 hearts']", timeout=15000)
    page.wait_for_selector("button[data-strike='1']:not([disabled])", timeout=15000)   # the button is held while the strike and the day's reload are in flight
    check("after the strike the Blob has 2 of 3 hearts, and Strike is still offered (a strike costs no move)", page.locator("button[data-strike='1']").is_enabled())
    shot(page, "strike-after")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

    # a creature you may not strike: nothing at all, no button, no reason, no placeholder row
    open_tile(page, -1, 0)
    check("the neutral Moth next to Ana has no Strike row, no button and no reason text", "Strike" not in labels(page) and page.locator("button[data-strike]").count() == 0 and "strike" not in text(page, ".mcard").lower(), text(page, ".mcard"))
    shot(page, "strike-none-neutral")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
    open_tile(page, 2, 2)
    check("the far Blob has no Strike row, no button and no reason text", page.get_attribute(".mcard", "aria-label") == "Blob" and "Strike" not in labels(page) and page.locator("button[data-strike]").count() == 0 and "strike" not in text(page, ".mcard").lower(), text(page, ".mcard"))
    shot(page, "strike-none-far")
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

    page.locator("#tab-history").click(); page.wait_for_timeout(500)
    hist = text(page, "#p-history")
    check("History has the lines: Ana struck Blob; Blob lost 1 heart and has 2 left", "Ana (Teal) struck Blob." in hist and "Blob lost 1 heart and has 2 left." in hist, hist[-400:])
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"no sideways scroll ({sw} <= {w})", sw <= w)
    check("no page errors", not errors, "; ".join(errors))
    c.close()

    # a signed-out visitor: the same creature, no control
    v = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    vpage, verrors = load(v)
    open_tile(vpage, 1, 0)
    check("a signed-out visitor sees the Blob's card with no Strike row and no button", vpage.get_attribute(".mcard", "aria-label") == "Blob" and "Strike" not in labels(vpage) and vpage.locator("button[data-strike]").count() == 0, text(vpage, ".mcard"))
    shot(vpage, "strike-visitor")
    vsw = vpage.evaluate("document.documentElement.scrollWidth")
    check(f"visitor: no sideways scroll ({vsw} <= {w}) and no page errors", vsw <= w and not verrors, "; ".join(verrors))
    v.close()
    b.close()
sys.exit(1 if failed else 0)
