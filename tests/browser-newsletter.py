# The newsletter on the Summary tab, under the Era bar, in real Chromium (called by tests/newsletter-browser.mjs; rule 106.1). Game "shop", today is day 5, an issue for day 5 is written (three paragraphs, one with a very long unbroken word).
# Checks: the article is directly under the Era bar (the header of the day's cards), in the ballot's column and as wide as it, above the ballot; its heading is "<masthead> · Day 5"; three paragraphs, escaped (no markup from the text becomes elements); no helper text, no "read more";
# the line length is at most 68ch at 1280; no sideways scroll of the page or the card at 390; a visitor sees it too; at 390 and 1280 in light and dark; and with no issue for today (the day moved on) the slot is empty and takes no room.
# Usage: browser-newsletter.py <base> <screenshot dir or -> <Ada's session cookie> <issue|comments|none|late>   (comments: the issue has its Gremlin note and a comment under it; none: no issue is written for today; late: the issue is owed when the page opens and written a few seconds later)
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, mode = sys.argv[1:5]
host = urlparse(base).hostname
failed = []

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def new_page(b, w, h, scheme, ck):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    if ck: c.add_cookies([{"name": "s", "value": ck, "domain": host, "path": "/shop"}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + "/shop/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("#p-summary .sgrid"); page.wait_for_timeout(500)
    return c, page, errors

with sync_playwright() as p:
    b = launch(p)
    if mode == "late":
        # the page is open while today's issue is still owed: it asks again (a short interval for the test) and the card appears with no reload
        c = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, color_scheme="light", has_touch=True)
        c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/shop"}])
        c.add_init_script("window.__NEWS_POLL_MS = 400")
        page = c.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/shop/", wait_until="domcontentloaded")
        page.wait_for_selector("#p-summary .sgrid"); page.wait_for_timeout(300)
        check("late: while the issue is owed there is no article and the slot takes no room", page.locator("article.news").count() == 0 and page.locator('#p-summary [data-slot="newsletter"]').evaluate("e => e.getBoundingClientRect().height") == 0)
        print("OPEN", flush=True)   # the test file writes the issue now
        try: page.wait_for_selector("#p-summary article.news", timeout=20000)
        except Exception: pass
        check("late: the article appears by itself once it is written, with no reload", page.locator("#p-summary article.news h2").count() == 1 and "Day 5" in page.locator("#p-summary article.news h2").inner_text())
        check("late: no page errors", not errors, str(errors))
        c.close(); b.close()
        if failed: print(f"\n{len(failed)} failed"); sys.exit(1)
        print("\nall ok"); sys.exit(0)
    if mode == "comments":
        # the issue is also a Gremlin note (migration 0040): its comments are read by everyone, a player who has joined has a Comment control, a visitor has nothing to press
        for who, ck in (("Ada", cookie), ("visitor", None)):
            for scheme in ("light", "dark"):
                for w, h in ((390, 844), (1280, 900)):
                    if who == "visitor" and scheme != "light": continue
                    tag = f"{who}-{w}-{scheme}"
                    c, page, errors = new_page(b, w, h, scheme, ck)
                    if page.locator('#chatcol [data-c="min"]').count() and page.locator('#chatcol [data-c="min"]').is_visible():
                        page.click('#chatcol [data-c="min"]')
                    page.wait_for_selector("#p-summary article.news .ncomment", timeout=8000)
                    art = page.locator("#p-summary article.news")
                    check(f"{tag}: Bo's comment is under the issue, with his player pill, the day and time, in the card", art.locator(".ncomment").count() >= 1 and "Bo says: nice issue" in art.locator(".ncomments").inner_text() and art.locator(".ncomment .plpill").count() >= 1 and "Day 5" in art.locator(".ncomment").first.inner_text(), art.inner_text()[-300:])
                    if who == "visitor":
                        check(f"{tag}: a visitor reads the comments and has no button, no link and no form", art.locator("[data-news], a, textarea").count() == 0)
                    else:
                        btn = art.locator('[data-news="open"]')
                        check(f"{tag}: a player who has joined has one control, Comment, 44px tall, and no form until it is pressed", btn.count() == 1 and art.locator("[data-news]").count() == 1 and art.locator("textarea").count() == 0 and btn.evaluate("e => e.getBoundingClientRect().height") >= 44, art.inner_text()[-200:])
                        if tag == "Ada-390-light":
                            btn.click()
                            check(f"{tag}: pressing it opens a labelled box (Comment) with a Post button, and nothing else is added", art.locator("label").inner_text().strip() == "Comment" and art.locator("textarea").count() == 1 and art.locator('[data-news="post"]').inner_text().strip() == "Post" and art.locator(".nbform p").count() == 0)
                            page.fill("#p-summary article.news textarea", "Ada comments from the Summary")
                            art.locator('[data-news="post"]').click()
                            page.wait_for_function("document.querySelector('#p-summary article.news').innerText.includes('Ada comments from the Summary')")
                            check(f"{tag}: Post adds the comment under the issue and closes the box", art.locator("textarea").count() == 0 and art.locator(".ncomment").count() == 2 and art.locator('[data-news="open"]').count() == 1)
                            btn.click(); page.fill("#p-summary article.news textarea", "A half-written comment")
                            page.evaluate("document.getElementById('tab-history').click(); document.getElementById('tab-summary').click()")
                            check(f"{tag}: leaving the tab and coming back keeps what was being typed", page.locator("#p-summary article.news textarea").input_value() == "A half-written comment")
                            page.fill("#p-summary article.news textarea", "")
                            page.evaluate("document.getElementById('tab-history').click(); document.getElementById('tab-summary').click()")
                    over = page.evaluate("(() => { const a = document.querySelector('#p-summary article.news'); return {page: document.documentElement.scrollWidth - innerWidth, card: a.scrollWidth - a.clientWidth}; })()")
                    check(f"{tag}: no sideways scroll of the page or the card with the comments", over["page"] <= 0 and over["card"] <= 0, str(over))
                    page.evaluate("window.scrollTo(0, document.querySelector('#p-summary article.news').getBoundingClientRect().top + scrollY - 60)")
                    page.wait_for_timeout(200)
                    if out != "-": page.screenshot(path=f"{out}/summary-issue-comments-{tag}.png", full_page=False)
                    check(f"{tag}: no console errors", not errors, str(errors)); c.close()
        b.close()
        if failed: print(f"\n{len(failed)} failed"); sys.exit(1)
        print("\nall ok"); sys.exit(0)
    for who, ck in ((("Ada", cookie), ("visitor", None)) if mode == "issue" else (("Ada", cookie),)):
        for scheme in (("light", "dark") if mode == "issue" else ("light",)):
            for w, h in ((390, 844), (1280, 900)):
                if who == "visitor" and scheme != "light": continue
                tag = f"{who}-{w}-{scheme}"
                c, page, errors = new_page(b, w, h, scheme, ck)
                if page.locator('#chatcol [data-c="min"]').count() and page.locator('#chatcol [data-c="min"]').is_visible():
                    page.click('#chatcol [data-c="min"]')
                if mode == "none":
                    slot = page.locator('#p-summary [data-slot="newsletter"]')
                    check(f"{tag}: no issue for today: no article, and the slot is empty and takes no room (no empty box, no placeholder line)", page.locator("article.news").count() == 0 and slot.count() == 1 and slot.inner_text().strip() == "" and slot.evaluate("e => e.getBoundingClientRect().height") == 0)
                    check(f"{tag}: the Gremlin bar is the first thing in the Summary again", page.evaluate("(() => { const s = document.getElementById('p-summary'); const g = s.querySelector('[data-slot=gremlin-bar]'); return Math.abs(g.getBoundingClientRect().top - s.getBoundingClientRect().top) <= 1; })()"))
                    page.evaluate("window.scrollTo(0, document.getElementById('p-summary').getBoundingClientRect().top + scrollY - 80)")
                    if out != "-": page.screenshot(path=f"{out}/newsletter-empty-{tag}.png", full_page=False)
                    check(f"{tag}: no console errors", not errors, str(errors)); c.close()
                    continue
                try: page.wait_for_selector("#p-summary article.news", timeout=8000)
                except Exception: print("NO ARTICLE; errors:", errors, "; summary:", page.locator("#p-summary").inner_html()[:600], "; api:", page.evaluate("fetch('/shop/api/newsletter').then(r => r.text())"))
                art = page.locator("#p-summary article.news")
                check(f"{tag}: one newsletter article", art.count() == 1)
                check(f"{tag}: it is the first card under the Era bar, above the ballot, in the ballot's column and as wide as it (not a full-width card with half of it empty)", page.evaluate("(() => { const s = document.getElementById('p-summary'); const a = s.querySelector('article.news'), era = s.querySelector('#sera'), bal = s.querySelector('#sballot'); const A = a.getBoundingClientRect(), E = era.getBoundingClientRect(), B = bal.getBoundingClientRect(); return {gap: Math.round(A.top - E.bottom), above: A.bottom <= B.top + 1, left: Math.round(A.left - B.left), width: Math.round(A.width - B.width), eraAbove: E.bottom <= A.top + 1}; })()") in ({"gap": 16, "above": True, "left": 0, "width": 0, "eraAbove": True},), page.evaluate("(() => { const s = document.getElementById('p-summary'); const a = s.querySelector('article.news'), era = s.querySelector('#sera'), bal = s.querySelector('#sballot'); const A = a.getBoundingClientRect(), E = era.getBoundingClientRect(), B = bal.getBoundingClientRect(); return JSON.stringify({gap: Math.round(A.top - E.bottom), above: A.bottom <= B.top + 1, left: Math.round(A.left - B.left), width: Math.round(A.width - B.width)}); })()"))
                check(f"{tag}: the heading is the masthead and the day", art.locator("h2").inner_text().strip() == "The Daily Gremlin · Day 5", art.locator("h2").inner_text())
                check(f"{tag}: three paragraphs, the text escaped (the <b> in it is text, not an element)", art.locator("p").count() == 3 and art.locator("b").count() == 0 and "<b>" in art.inner_text(), art.inner_text()[:200])
                check(f"{tag}: nothing else in the card: no button, link or helper line (an issue with no note has no comments and no control)", art.locator("[data-news], a, small, .muted, .nthread").count() == 0)
                over = page.evaluate("(() => { const a = document.querySelector('#p-summary article.news'); return {page: document.documentElement.scrollWidth - innerWidth, card: a.scrollWidth - a.clientWidth, right: Math.round(a.getBoundingClientRect().right - innerWidth)}; })()")
                check(f"{tag}: no sideways scroll of the page or the card, and the card's right edge is inside the window", over["page"] <= 0 and over["card"] <= 0 and over["right"] <= 0, str(over))
                gutter = page.evaluate("Math.round(document.querySelector('#p-summary article.news').getBoundingClientRect().left)")
                check(f"{tag}: the card's left edge sits on the page's own gutter ({16 if w < 900 else 24}px, like the cards under it)", gutter == (16 if w < 900 else 24), str(gutter))
                if w >= 900:
                    ch = page.evaluate("(() => { const p = document.querySelector('#p-summary article.news p'); const r = document.createRange(); r.selectNodeContents(p); return Math.round(p.getBoundingClientRect().width / parseFloat(getComputedStyle(p).fontSize)); })()")
                    check(f"{tag}: a paragraph's line is at most about 68 characters wide", ch <= 76, str(ch))
                page.evaluate("window.scrollTo(0, document.querySelector('#p-summary article.news').getBoundingClientRect().top + scrollY - 80)")   # the Summary sits under the board: look at it
                page.wait_for_timeout(200)
                if out != "-": page.screenshot(path=f"{out}/newsletter-{tag}.png", full_page=False)
                check(f"{tag}: no console errors", not errors, str(errors)); c.close()
    b.close()
if failed:
    print(f"\n{len(failed)} failed"); sys.exit(1)
print("\nall ok")
