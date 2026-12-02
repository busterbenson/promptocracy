# Each rule's History in real Chromium (called by tests/rule-history-browser.mjs). Game "bundled", today is day 5; its bundled rules-history.json says: rule 201 changed by P1 on
# day 2 (clause 201.1, 8 -> 6 players) and by an operator's edit on day 4 (clause 201.2 added), 202 was added by W4 on day 5, 101 never changed.
# Checks, at 390 and 1280 (light, and dark at 390; a visitor at 390): the rulebook card of 201 says "changed yesterday", 202 "added today", 101 "unchanged since Day 0"; the
# served history is the bundle's (/api/rule-history); 201's HISTORY button says "2 changes" and lists rev 3 (Day 4, Chalant, the reason, Clause 201.2 added), rev 2 (Day 2, P1,
# Clause 201.1 changed) and the starter row, newest first; a change opens to show the clause's before and after; 101 reads "unchanged" with only the starter row; no sideways
# scroll, no console errors. Usage: browser-rule-history.py <base> <screenshot dir or -> <Ada's session cookie>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie = sys.argv[1:4]
host = urlparse(base).hostname
failed = []

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name):
    if out != "-": page.screenshot(path=f"{out}/{name}.png", full_page=False)

def new_page(b, w, h, scheme, ck):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    if ck: c.add_cookies([{"name": "s", "value": ck, "domain": host, "path": "/bundled"}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + "/bundled/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("#tab-rules"); page.wait_for_timeout(400)
    if page.locator('#chatcol [data-c="min"]').count() and page.locator('#chatcol [data-c="min"]').is_visible():
        page.click('#chatcol [data-c="min"]')   # at 1280 the open chat window floats over the page's right side
    page.click("#tab-rules"); page.wait_for_selector('#rules [data-card="201"]')
    return c, page, errors

def open_card(page, num):
    page.click(f'#rules [data-card="{num}"]'); page.wait_for_selector("#mroot .mcard")

def close_card(page):
    page.keyboard.press("Escape"); page.wait_for_selector("#mroot", state="hidden")

def text(page, sel):
    return page.locator(sel).inner_text()

with sync_playwright() as p:
    b = launch(p)
    for who, ck in (("Ada", cookie), ("visitor", None)):
        for scheme in ("light", "dark"):
            for w, h in ((390, 844), (1280, 900)):
                if who == "visitor" and (scheme, w) != ("light", 390): continue
                if scheme == "dark" and w != 390: continue
                tag = f"{who}-{w}-{scheme}"
                c, page, errors = new_page(b, w, h, scheme, ck)
                foot = lambda n: text(page, f'#rules [data-card="{n}"] .ft')
                check(f"{tag}: the card of 201 says it changed yesterday (its last change was day 4, today is day 5)", "changed yesterday" in foot("201"), foot("201"))
                check(f"{tag}: the card of 202 says it was added today (W4, day 5)", "added today" in foot("202"), foot("202"))
                check(f"{tag}: a rule that never changed still says unchanged since Day 0", "unchanged since Day 0" in foot("101"), foot("101"))
                check(f"{tag}: 201 is marked as changed this week; 101 is not", "w1" in (page.locator('#rules [data-card="201"]').get_attribute("class") or "") and "w1" not in (page.locator('#rules [data-card="101"]').get_attribute("class") or ""))
                shot(page, f"rulebook-{tag}")
                open_card(page, "201")
                check(f"{tag}: the open card says 3 versions and changed yesterday", "3 versions" in text(page, "#mroot .mmeta") and "changed yesterday" in text(page, "#mroot .mmeta"), text(page, "#mroot .mmeta"))
                head = text(page, "#mroot [data-mhist]")
                check(f"{tag}: the History button counts its two changes", "2 changes" in head, head)
                page.click("#mroot [data-mhist]"); page.wait_for_selector("#mroot .hist .he")
                rows = page.locator("#mroot .hist .he")
                check(f"{tag}: three rows: rev 3, rev 2 and the starter rule, newest first", rows.count() == 3 and rows.nth(0).get_attribute("data-rev") == "3" and rows.nth(1).get_attribute("data-rev") == "2", f"{rows.count()}")
                r3, r2, r1 = (rows.nth(i).inner_text() for i in range(3))
                check(f"{tag}: rev 3 says Day 4, Chalant, the reason and what changed", "rev 3" in r3 and "Day 4" in r3 and "Chalant" in r3 and "a table has a name" in r3 and "Clause 201.2 added" in r3, r3)
                check(f"{tag}: rev 2 says Day 2, P1 (a pill), the vote's clause and what changed", "rev 2" in r2 and "Day 2" in r2 and "P1" in r2 and "Clause 201.1 changed" in r2 and rows.nth(1).locator(".ppill").inner_text() == "P1", r2)
                check(f"{tag}: the last row is the starter rule, before day 1", "Starter rule" in r1 and "Before day 1" in r1, r1)
                rows.nth(1).locator("summary").click()
                before, after = rows.nth(1).locator(".hb").inner_text(), rows.nth(1).locator(".ha").inner_text()
                check(f"{tag}: opening the change shows the clause before and after", "at most 8 players" in before and "at most 6 players" in after and rows.nth(1).locator(".hc .m").inner_text() == "201.1", f"{before!r} {after!r}")
                sw = page.evaluate("document.documentElement.scrollWidth"); mw = page.evaluate("(() => { const m = document.querySelector('#mroot .mcard'); return m ? m.scrollWidth - m.clientWidth : 0 })()")
                check(f"{tag}: no sideways scroll (page {sw} <= {w}, card overflow {mw})", sw <= w and mw <= 0)
                shot(page, f"history-201-{tag}")
                close_card(page)
                open_card(page, "202")
                page.click("#mroot [data-mhist]"); page.wait_for_selector("#mroot .hist .he")
                r = text(page, "#mroot .hist")
                check(f"{tag}: 202's History is one row: added by W4 on day 5, and says unchanged in its count", "W4" in r and "Day 5" in r and "A table with a lamp" in r and "unchanged" in text(page, "#mroot [data-mhist]"), r)
                close_card(page)
                open_card(page, "101")
                page.click("#mroot [data-mhist]"); page.wait_for_selector("#mroot .hist .he")
                check(f"{tag}: 101's History reads unchanged with only the starter row", "unchanged" in text(page, "#mroot [data-mhist]") and page.locator("#mroot .hist .he").count() == 1 and "Starter rule" in text(page, "#mroot .hist"))
                check(f"{tag}: no console errors", not errors, str(errors)); c.close()
    # the served history is the bundle's
    c = b.new_context(); r = c.request.get(base + "/bundled/api/rule-history"); j = r.json()
    check("GET /api/rule-history answers the bundle's history, newest first, public (no cookie), cached a minute", r.status == 200 and j["rules"]["201"][0]["rev"] == 3 and j["rules"]["201"][1]["n"] == "P1" and r.headers.get("cache-control") == "public, max-age=60", str(r.status))
    b.close()
if failed:
    print(f"\n{len(failed)} failed"); sys.exit(1)
print("\nall ok")
