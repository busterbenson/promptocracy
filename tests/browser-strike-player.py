# Another player's Strike control in real Chromium (called by tests/strike-player-browser.mjs). Game "striking", day 3: Ana (teal, you) at 0,0; Bo (cobalt) at 1,0 is next to her; Cy (jade) at 5,5 is not.
# Fixture rule 709 lets a living player next to another living player strike them, once a day. The control exists ONLY where the rules would allow the strike.
# Usage: browser-strike-player.py <base> <screenshot dir or -> <session cookie> <width> <light|dark>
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

def close_card(page):
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")

with sync_playwright() as p:
    b = launch(p)
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page, errors = load(c)

    # a player next to you: a Strike row with the button and the rule that allowed it (709), no paragraph
    page.locator("#pr-cobalt").click(); page.wait_for_selector(".mcard")
    btn = page.locator("button[data-strikeplayer='cobalt']")
    check("Bo's card (next to Ana) has a Strike row with 'Strike Bo', enabled, and rule 709, and no paragraph", btn.count() == 1 and btn.is_enabled() and btn.inner_text().strip() == "Strike Bo"
          and page.locator(".mcard .cs:has(button[data-strikeplayer='cobalt']) .rref[data-clause='709']").count() == 1 and page.locator(".mcard .cs:has(button[data-strikeplayer='cobalt']) p").count() == 0, text(page, ".mcard"))
    check("no helper text: the card's rows are labels only", set(labels(page)) <= {"Hearts", "Points", "Today", "Piece", "Give", "Strike"}, str(labels(page)))
    check("Bo has 3 of 3 hearts before the strike", page.locator(".mcard .hts[aria-label='3 of 3 hearts']").count() == 1)
    shot(page, "strike-player-allowed")
    btn.click()
    page.wait_for_selector(".mcard .hts[aria-label='2 of 3 hearts']", timeout=15000)
    page.wait_for_function("document.querySelectorAll('button[data-strikeplayer]').length === 0", timeout=15000)   # once a day: after the strike nothing is offered
    check("after the strike Bo has 2 of 3 hearts, and Strike is no longer offered (once a day, rule 709), with no reason text", page.locator("button[data-strikeplayer]").count() == 0 and "Strike" not in labels(page) and "once a day" not in text(page, ".mcard").lower(), text(page, ".mcard"))
    shot(page, "strike-player-after")
    close_card(page)

    # a player you may not strike: nothing at all, no button, no reason, no placeholder row
    page.locator("#pr-jade").click(); page.wait_for_selector(".mcard")
    check("Cy's card (far away) has no Strike row, no button and no reason text", "Strike" not in labels(page) and page.locator("button[data-strikeplayer]").count() == 0 and "strike" not in text(page, ".mcard").lower(), text(page, ".mcard"))
    shot(page, "strike-player-none-far")
    close_card(page)
    page.locator("#pr-teal").click(); page.wait_for_selector(".mcard")
    check("your own card has no Strike row and no button", "Strike" not in labels(page) and page.locator("button[data-strikeplayer]").count() == 0, text(page, ".mcard"))
    close_card(page)

    page.locator("#tab-history").click(); page.wait_for_timeout(500)
    hist = text(page, "#p-history")
    check("History has the lines: Ana struck Bo; Bo lost 1 heart and has 2 left", "Ana (Teal) struck Bo (Cobalt)." in hist and "Bo lost 1 heart and has 2 left." in hist, hist[-400:])
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"no sideways scroll ({sw} <= {w})", sw <= w)
    check("no page errors", not errors, "; ".join(errors))
    c.close()

    # a signed-out visitor: the same player, no control
    v = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    vpage, verrors = load(v)
    vpage.locator("#pr-cobalt").click(); vpage.wait_for_selector(".mcard")
    check("a signed-out visitor sees Bo's card with no Strike row and no button", "Strike" not in labels(vpage) and vpage.locator("button[data-strikeplayer]").count() == 0, text(vpage, ".mcard"))
    shot(vpage, "strike-player-visitor")
    vsw = vpage.evaluate("document.documentElement.scrollWidth")
    check(f"visitor: no sideways scroll ({vsw} <= {w}) and no page errors", vsw <= w and not verrors, "; ".join(verrors))
    v.close()
    b.close()
sys.exit(1 if failed else 0)
