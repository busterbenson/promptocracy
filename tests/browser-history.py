# History's per-day list in real Chromium (called by tests/history-browser.mjs). Game "shop", today is day 5. Ballots counted: day 2 (a change in the rules,
# a failed repeal, a change not applied) and day 3 (a new rule 204 in the rules, a commission for ticket W1); day 4's ballot is not counted and has a row that must not show.
# Checks: History lists Day 3 then Day 2 (not 4, not 5), each row with its P-pill, the proposer's pill and the sentence (what, result, count); a commission row has
# its W-pill and its price; a P-pill opens the rule's card, a W-pill the ticket's, a new rule's pill rule 204; no helper text, no sideways scroll, no console errors;
# at 390 and 1280 in light and dark; a visitor sees the same list.
# Usage: browser-history.py <base> <screenshot dir or -> <Ada's session cookie>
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
    if out != "-": page.screenshot(path=f"{out}/{name}.png", full_page=name.startswith("history-") and "card" not in name)
    return f"{out}/{name}.png"

def new_page(b, w, h, scheme, ck):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    if ck: c.add_cookies([{"name": "s", "value": ck, "domain": host, "path": "/shop"}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + "/shop/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("#tab-history"); page.wait_for_timeout(400)
    return c, page, errors

def text(page, sel):
    return page.locator(sel).inner_text()

def close_card(page):
    page.keyboard.press("Escape"); page.wait_for_selector("#mroot", state="hidden")

with sync_playwright() as p:
    b = launch(p)
    for who, ck in (("Ada", cookie), ("visitor", None)):
        for scheme in ("light", "dark"):
            for w, h in ((390, 844), (1280, 900)):
                if who == "visitor" and (scheme, w) != ("light", 390): continue
                tag = f"{who}-{w}-{scheme}"
                c, page, errors = new_page(b, w, h, scheme, ck)
                if page.locator('#chatcol [data-c="min"]').count() and page.locator('#chatcol [data-c="min"]').is_visible():
                    page.click('#chatcol [data-c="min"]')   # at 1280 the open chat window floats over the page's right side
                page.click("#tab-history")
                page.wait_for_selector("#p-history .hrow")
                heads = [x.strip() for x in page.locator("#p-history .hday h3").all_inner_texts()]
                check(f"{tag}: the counted days are Day 3 then Day 2 (day 4 is not counted, day 5 is today); Day 1 is there for its ruling alone", heads == ["Day 3", "Day 2", "Day 1"], str(heads))
                rows = page.locator("#p-history .hrow")
                # the rulings sit in the day they apply to, collapsed (rule 106.5)
                heads = [x.strip() for x in page.locator("#p-history .hday h3").all_inner_texts()]
                check(f"{tag}: Day 1 has no counted proposal but has a ruling, so it is a day here", heads == ["Day 3", "Day 2", "Day 1"], str(heads))
                check(f"{tag}: rulings are inside their day, in no section of their own (3-1 in Day 3; 2-1 and 2-2 in Day 2; 1-1 in Day 1)", page.locator("#p-history .hrul").count() == 3 and page.locator('#p-history .hday:has(h3:text("Day 3")) #ruling-3-1').count() == 1 and page.locator('#p-history .hday:has(h3:text("Day 2")) .hrr').count() == 2 and page.locator('#p-history .hday:has(h3:text("Day 1")) #ruling-1-1').count() == 1 and page.locator('#p-history .hday:has(h3:text("Day 1")) .hrow').count() == 0)
                check(f"{tag}: a day's rulings come after its rows", page.evaluate("(() => { const d = [...document.querySelectorAll('#p-history .hday')].find(x => x.querySelector('h3').textContent.trim() === 'Day 3'); return d.querySelector('.hrows').compareDocumentPosition(d.querySelector('.hrul')) & Node.DOCUMENT_POSITION_FOLLOWING; })()") > 0)
                check(f"{tag}: collapsed by default: the number, the question and the rule pills show; the text does not", page.locator("#p-history .hrr[open]").count() == 0 and "Ruling 3-1" in text(page, "#ruling-3-1") and "Does a new rule take effect" in text(page, "#ruling-3-1") and page.locator("#ruling-3-1 summary .rpill").count() == 2 and "applied in order" not in text(page, "#ruling-3-1") and not page.locator("#ruling-3-1 .hrt").is_visible())
                check(f"{tag}: the summary line is one line of question (clipped), not a paragraph", page.evaluate("(() => { const q = document.querySelector('#ruling-3-1 .hrq'); return q.scrollWidth > q.clientWidth || q.clientHeight < 24; })()"))
                page.click("#ruling-3-1 summary .hrn")
                check(f"{tag}: a tap opens it: the full question and the text", page.locator("#ruling-3-1").get_attribute("open") is not None and "applied in order" in text(page, "#ruling-3-1") and page.locator("#ruling-3-1 .hrq").evaluate("q => q.scrollWidth <= q.clientWidth"))
                page.focus("#ruling-2-1 summary"); page.keyboard.press("Enter")
                check(f"{tag}: the keyboard opens one too (Enter on the summary)", page.locator("#ruling-2-1").get_attribute("open") is not None and "does not pass" in text(page, "#ruling-2-1"))
                page.click("#ruling-3-1 summary .hrn")
                check(f"{tag}: and a second tap closes it", page.locator("#ruling-3-1").get_attribute("open") is None)
                check(f"{tag}: no private chat or reason, no helper text: a ruling is its label, question, pills and text", "PRIVATE" not in text(page, "#p-history") and page.locator("#ruling-1-1 .rpill").count() == 0)
                page.click("#ruling-3-1 summary .hrn")   # left open for the screenshot
                check(f"{tag}: five rows, three under Day 2 and two under Day 3", rows.count() == 5 and page.locator('#p-history .hday:has(h3:text("Day 2")) .hrow').count() == 3)
                body = text(page, "#p-history")
                check(f"{tag}: nothing of the ballot that is not counted", "Not counted yet" not in body and "P6" not in body)
                d2 = text(page, '#p-history .hday:has(h3:text("Day 2"))')
                check(f"{tag}: day 2 says what each was, how it came out and the count", "Passed and in the rules" in d2 and "Failed" in d2 and "Passed, not applied: its tests failed" in d2 and "A repeal of rule 403" in d2 and "2 of 2 voted; 0 voted yes" in d2, d2)
                d3 = text(page, '#p-history .hday:has(h3:text("Day 3"))')
                check(f"{tag}: the commission row has its ticket, title, price and where it stands", "W1" in d3 and "A bog frog, 6 points" in d3 and "Approved" in d3 and "It is now Building" in d3, d3)
                check(f"{tag}: every row has a P-pill and a proposer pill; the commission has a W-pill too", page.locator("#p-history .hrow .ppill").count() == 5 and page.locator("#p-history .hrow .plpill").count() == 5 and page.locator("#p-history .hrow .wpill").count() == 1)
                check(f"{tag}: no helper text (no notices, no paragraphs outside the rows and the log)", page.locator("#p-history .notice").count() == 0)
                sw = page.evaluate("document.documentElement.scrollWidth")
                check(f"{tag}: no sideways scroll (scrollWidth {sw} <= {w})", sw <= w)
                shot(page, f"history-{tag}-expanded")
                page.click("#ruling-3-1 summary .hrn"); page.click("#ruling-2-1 summary .hrn")
                shot(page, f"history-{tag}")
                if who == "Ada":
                    page.click('#p-history .hrow[data-pn="P1"] .ppill')
                    page.wait_for_selector("#mroot .mcard")
                    card = text(page, "#mroot .mcard")
                    check(f"{tag}: P1's pill opens the card of rule 402", "402" in card and "Era" in card, card[:200])
                    shot(page, f"history-p-card-{tag}")
                    close_card(page)
                    page.click('#p-history .hrow .wpill')
                    page.wait_for_selector("#mroot .mcard")
                    page.wait_for_function("document.querySelector('#mroot .mcard').innerText.includes('A bog frog')")
                    check(f"{tag}: the W-pill opens the ticket's card", "6 points" in text(page, "#mroot .mcard"), text(page, "#mroot .mcard")[:200])
                    shot(page, f"history-w-card-{tag}")
                    close_card(page)
                    page.click('#p-history .hrow[data-pn="P4"] .ppill')
                    page.wait_for_selector("#mroot .mcard")
                    card = text(page, "#mroot .mcard")
                    check(f"{tag}: the new rule's pill opens rule 204", "204" in card and "AI" in card, card[:200])
                    close_card(page)
                    page.click('#p-history .hrow[data-pn="P1"] .rpill')
                    page.wait_for_selector("#rprev")
                    check(f"{tag}: a rule number in the sentence is a rule pill that previews", page.locator("#rprev").count() == 1)
                    page.keyboard.press("Escape")
                check(f"{tag}: no console errors", not errors, str(errors)); c.close()
    # a link to #ruling-2-2 lands on History with that ruling open, and only that one
    c, page, errors = new_page(b, 390, 844, "light", cookie)
    page.goto(base + "/shop/#ruling-2-2", wait_until="domcontentloaded"); page.reload()
    page.wait_for_selector("#ruling-2-2[open]")
    check("the link #ruling-2-2 opens History with that ruling open, and no other", page.locator("#tab-history").get_attribute("aria-selected") == "true" and page.locator("#p-history .hrr[open]").count() == 1 and "counted alone" in text(page, "#ruling-2-2"))
    page.wait_for_timeout(900)
    check("and it is scrolled into view", page.evaluate("(() => { const r = document.getElementById('ruling-2-2').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()"))
    page.evaluate("location.hash = '#ruling-1-1'"); page.wait_for_selector("#ruling-1-1[open]")
    check("a later link to another ruling opens that one too", page.locator("#ruling-1-1[open]").count() == 1)
    c.close()
    b.close()
if failed:
    print(f"\n{len(failed)} failed"); sys.exit(1)
print("\nall ok")
