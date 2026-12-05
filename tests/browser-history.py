# History's per-day list in real Chromium (called by tests/history-browser.mjs). Game "shop", today is day 5. Ballots counted: day 2 (a change in the rules,
# a failed repeal, a change not applied) and day 3 (a new rule 204 in the rules, a commission for ticket W1); day 4's ballot is not counted and has a row that must not show.
# EVERY ended day is a day (Day 4's ballot is not counted: an empty ballot; Day 1 has only a ruling), each with that night's public lines and, collapsed, the newsletter issue that told that night (issue N under day N-1).
# Checks: History lists Day 4, 3, 2, 1 (not 5), each row with its P-pill, the proposer's pill and the sentence (what, result, count); a commission row has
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
                check(f"{tag}: every ended day is a day, newest first: Day 4 (an empty ballot), 3, 2, 1 (a ruling alone); day 5 is today", heads == ["Day 4", "Day 3", "Day 2", "Day 1"], str(heads))
                rows = page.locator("#p-history .hrow")
                # the rulings sit in the day they apply to, collapsed (rule 106.5)
                heads = [x.strip() for x in page.locator("#p-history .hday h3").all_inner_texts()]
                check(f"{tag}: Day 1 has no counted proposal but has a ruling, so it is a day here", heads == ["Day 4", "Day 3", "Day 2", "Day 1"], str(heads))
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
                d4 = page.locator('#p-history .hday:has(h3:text("Day 4"))')
                check(f"{tag}: Day 4 had nothing on its counted ballot and is still there, saying so, with its night's lines under it", "Nothing was on the ballot." in d4.inner_text() and d4.locator(".hrow").count() == 0 and d4.locator(".hnight li").count() == 2 and "The Blob wandered to 2S 1W." in d4.locator(".hnight").inner_text(), d4.inner_text()[:300])
                n2 = page.locator('#p-history .hday:has(h3:text("Day 2")) .hnight')
                check(f"{tag}: Day 2's night lines are in the order the night wrote them, with a rule number as a pill, after the rows and the rulings; the day's own line is not there", n2.locator("li").count() == 2 and n2.inner_text().strip().startswith("W1 was approved") and n2.locator(".rpill").count() == 1 and "DAYLINE-OMEGA" not in " ".join(page.locator("#p-history .hnight").all_inner_texts()) and page.evaluate("(() => { const d = [...document.querySelectorAll('#p-history .hday')].find(x => x.querySelector('h3').textContent.trim() === 'Day 2'); return !!(d.querySelector('.hrul').compareDocumentPosition(d.querySelector('.hnight')) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(d.querySelector('.hnight').compareDocumentPosition(d.querySelector('.hnews')) & Node.DOCUMENT_POSITION_FOLLOWING); })()"), n2.inner_text())
                nw = page.locator('#p-history .hday:has(h3:text("Day 2")) details.hnews')
                check(f"{tag}: the issue that told that night (day 3's) is under Day 2, collapsed: the masthead and Day, the first line and how many comments; not the second paragraph", nw.count() == 1 and nw.get_attribute("open") is None and "The Daily Gremlin · Day 3" in nw.locator("summary").inner_text() and "Night two was loud." in nw.locator("summary").inner_text() and ("1 comment" if tag == "Ada-390-light" else "2 comments") in nw.locator("summary").inner_text() and not nw.locator(".hnb p").first.is_visible(), nw.inner_text()[:200])
                check(f"{tag}: a day with no issue shows none (Day 1), and Day 4 has today's, day 5's", page.locator('#p-history .hday:has(h3:text("Day 1")) details.hnews').count() == 0 and page.locator('#p-history .hday:has(h3:text("Day 4")) details.hnews').count() == 1 and "Day 5" in page.locator('#p-history .hday:has(h3:text("Day 4")) details.hnews summary').inner_text())
                check(f"{tag}: the summary row is at least 44px tall, and the page does not scroll sideways with it", nw.locator("summary").evaluate("e => e.getBoundingClientRect().height") >= 44 and page.evaluate("document.documentElement.scrollWidth") <= w)
                nw.locator("summary").click()
                page.wait_for_selector('#p-history .hday:has(h3:text("Day 2")) details.hnews[open] .ncomment')
                check(f"{tag}: a tap opens it: the whole issue and its comment (Bo's), and the first line is not shown twice", "Second paragraph of day three" in nw.inner_text() and "Bo says: loud indeed" in nw.locator(".ncomments").inner_text() and not nw.locator(".hnl").is_visible(), nw.inner_text()[:300])
                if who == "Ada":
                    check(f"{tag}: a player who has joined has a Comment control (44px); typing and Post adds the comment under the issue", nw.locator('[data-news="open"]').count() == 1 and nw.locator('[data-news="open"]').evaluate("e => e.getBoundingClientRect().height") >= 44)
                    if tag == "Ada-390-light":
                        nw.locator('[data-news="open"]').click()
                        page.fill('#p-history details.hnews[open] textarea', "Ada comments from History")
                        nw.locator('[data-news="post"]').click()
                        page.wait_for_function("document.querySelector('#p-history details.hnews[open]').innerText.includes('Ada comments from History')")
                        check(f"{tag}: the comment is there, the form is closed, the summary says 2 comments", nw.locator("textarea").count() == 0 and "Ada comments from History" in nw.locator(".ncomments").inner_text() and "2 comments" in nw.locator("summary").inner_text(), nw.inner_text()[:300])
                else:
                    check(f"{tag}: a visitor reads the comments and has no Comment control and no form", nw.locator('[data-news], textarea').count() == 0)
                shot(page, f"history-issue-open-{tag}")
                nw.locator("summary").click()
                # today's issue (under Day 4) was already read by the Summary's load: opening it must still draw its comments (Codex P2 on #239)
                n4 = page.locator('#p-history .hday:has(h3:text("Day 4")) details.hnews')
                n4.locator("summary").click()
                try:
                    page.wait_for_selector('#p-history .hday:has(h3:text("Day 4")) details.hnews[open] .ncomment', timeout=4000)
                    drawn = True
                except Exception:
                    drawn = False
                check(f"{tag}: opening today's issue, whose comments were already read, shows them at once", drawn and "Bo says: nice issue" in n4.locator(".ncomments").inner_text(), n4.inner_text()[:300])
                n4.locator("summary").click()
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
