# No request storm on any tab (called by tests/quiet-browser.mjs). Game "shop", today is day 5, issues of the Daily Gremlin under days 2-4 and a ticket and a note.
# Four pages are open at once: Ada (signed in) and a visitor, at 390 and 1280. For each tab (Summary, Rulebook, Workshop, Notes, History, and Your Stuff for Ada) every
# page opens it and then all four sit idle in one window; the check fails, naming the path and its count, when a path is requested more than a poller would
# (tests/browser_launch.py `quiet`). On History the day's issue is opened as well: opening it must read its comments once, not in a loop (PR #239).
# Usage: browser-quiet.py <base> <Ada's session cookie>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch, quiet

base, cookie = sys.argv[1:3]
host = urlparse(base).hostname
failed = []

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def new_page(b, w, h, ck):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, has_touch=w < 500)
    if ck: c.add_cookies([{"name": "s", "value": ck, "domain": host, "path": "/shop"}])
    page = c.new_page()
    page.goto(base + "/shop/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("#tab-history"); page.wait_for_timeout(400)
    if page.locator('#chatcol [data-c="min"]').count() and page.locator('#chatcol [data-c="min"]').is_visible():
        page.click('#chatcol [data-c="min"]')
    return page

with sync_playwright() as p:
    b = launch(p)
    pages = {f"{who}-{w}": new_page(b, w, h, ck) for who, ck in (("Ada", cookie), ("visitor", None)) for w, h in ((390, 844), (1280, 900))}
    for tab in ("summary", "rules", "workshop", "notes", "history", "yours"):
        on = {tag: pg for tag, pg in pages.items() if pg.locator(f"#tab-{tab}").count()}
        if tab == "yours": check("yours: only the signed-in pages have the tab, so a visitor is not swept", sorted(on) == ["Ada-1280", "Ada-390"], str(sorted(on)))
        for pg in on.values(): pg.click(f"#tab-{tab}")
        list(on.values())[0].wait_for_timeout(500)
        if tab == "history":
            for pg in on.values(): pg.wait_for_selector("#p-history details.hnews")
            ok, detail = quiet(list(on.values()))
            check("history: idle, every page, no request storm", ok, detail)
            for pg in on.values(): pg.locator("#p-history details.hnews summary").first.click()
            list(on.values())[0].wait_for_timeout(500)
            for pg in on.values(): pg.wait_for_selector("#p-history details.hnews[open]")
            ok, detail = quiet(list(on.values()))
            check("history: with an issue opened, every page, no request storm", ok, detail)
        else:
            ok, detail = quiet(list(on.values()))
            check(f"{tab}: idle, {', '.join(sorted(on))}, no request storm", ok, detail)
    b.close()
if failed:
    print(f"\n{len(failed)} failed"); sys.exit(1)
print("\nall ok")
