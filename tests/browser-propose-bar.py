# The propose bar in real Chromium (called by tests/propose-bar-browser.mjs). Game "shop" is on day 1 with Ada (teal: nothing proposed), Bo (vermilion: one locked
# in and a Gremlin draft), Cy (cobalt: three locked in), Dee (jade: nothing yet; drafts an action with Gremlin) and Eve (orchid: one locked in, then End turn).
# Game "setup" has not started (Gus). Modes: "main" (everything with the model's stand-in up), "nokey" (Gremlin can't be reached), "locked" (the midnight lock).
# Usage: browser-propose-bar.py <base> <screenshot dir or -> <mode> <Ada's session cookie> <Bo's> <Cy's> <Dee's> <Eve's> <Gus's (game "setup")>
import datetime, re, sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, mode, ada_c, bo_c, cy_c, dee_c, eve_c, gus_c = sys.argv[1:10]
host = urlparse(base).hostname
failed = []

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def tshot(page, name):
    """A screenshot with the turn panel at the top of the screen (the panel is the subject; the board above it is not)."""
    if out != "-":
        page.evaluate("document.getElementById('pzone').scrollIntoView({block: 'start', behavior: 'instant'})"); page.wait_for_timeout(120)
        page.screenshot(path=f"{out}/{name}.png")

def shot(page, name, **kw):
    if out != "-": page.screenshot(path=f"{out}/{name}.png", **kw)

def text(page, sel):
    return re.sub(r"\s+", " ", page.locator(sel).first.inner_text()).strip()

def box(page, sel):
    return page.locator(sel).first.bounding_box()

def new_page(b, w, h, scheme, cookie=None, slug="shop", pre=None):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    if cookie: c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + slug}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text and "409" not in m.text else None)
    def midnight(route):   # the fixture's day has no real end: say it ends in 6 h 12 m, so the clock reads as it does in play
        r = route.fetch(); j = r.json()
        if j.get("ends_at"): j["ends_at"] = (datetime.datetime.fromisoformat(j["now"].replace("Z", "+00:00")) + datetime.timedelta(hours=6, minutes=12)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        route.fulfill(response=r, json=j)
    page.route("**/api/day", midnight)
    # The page polls /api/day. A poll that is in flight when the context closes reaches `midnight` after the target is gone, so its route.fetch() raises
    # TargetClosedError inside Playwright's event listener and fails the run (CI, 2026-11-21). Removing the routes first with behavior="ignoreErrors" (it does not wait
    # for handlers in flight; it ignores what they raise) means that error is never reported. Every c.close() below goes through it.
    close = c.close
    def close_clean():
        page.unroute_all(behavior="ignoreErrors")
        close()
    c.close = close_clean
    if pre: pre(c)   # before the page's own scripts run
    page.goto(base + f"/{slug}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0"); page.wait_for_selector("#movebar")
    page.wait_for_timeout(300)
    return c, page, errors

def left(page): return re.sub(r"\s*103\.2$", "", text(page, "#pzone .tkstep.pr .tkdet"))   # "3 of 3 left" (the 103.2 pill rides beside it)
def count(page, sel): return page.locator(sel).count()
def tab(page, k): page.click(f"#tab-{k}"); page.wait_for_timeout(250)
def wait_text(page, sel, rx):
    page.wait_for_function("([s, r]) => { const e = document.querySelector(s); return !!e && new RegExp(r).test(e.textContent); }", arg=[sel, rx])
def spot(page, sel):
    """Where a clock (or the Locked line) sits in the panel: its right edge's gap to the panel's inner edge, and its vertical centre against the Day heading's."""
    return page.evaluate("""(s) => { const t = document.querySelector('#pzone .tk').getBoundingClientRect(), c = document.querySelector(s).getBoundingClientRect(), d = document.querySelector('#pzone .tkday').getBoundingClientRect(), cs = getComputedStyle(document.querySelector('#pzone .tk'));
        return [Math.round(t.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth) - c.right), Math.round((c.top + c.bottom) / 2 - (d.top + d.bottom) / 2)]; }""", sel)
def day_tags(page): return page.evaluate("[...document.querySelectorAll('body *')].filter(e => e.children.length === 0 && /^Day \\d+$/.test(e.textContent.trim())).length")
def sideways(page, w, tag): check(f"{tag}: no sideways scroll", page.evaluate("document.documentElement.scrollWidth") <= w, str(page.evaluate("document.documentElement.scrollWidth")))
BANNED = re.compile(r"Put it on tomorrow|Withdraw", re.I)

with sync_playwright() as p:
    b = launch(p)

    # ============================================================ main: the model's stand-in is up
    if mode == "main":
        for w, h in [(1280, 900), (390, 844)]:
            tag = f"{w}-light"
            # ---- Ada: nothing proposed: the bar is the same on every tab, above the tabs, and does not stick
            c, page, errors = new_page(b, w, h, "light", ada_c)
            for k in ["summary", "rules", "workshop", "history"]:
                tab(page, k)
                bar = box(page, "#pzone .tk"); tabs = box(page, "#btabs")
                check(f"{tag} {k}: the panel is there, above the tabs: three steps built alike (marks, label), '3 of 3 left', Propose's three empty circles, Propose on",
                      count(page, "#pzone .tk") == 1 and count(page, "#pzone .tkstep") == 3 and count(page, "#pzone .tkstep .tkmarks") == 3 and count(page, "#pzone .tkstep .tklab") == 3 and left(page) == "3 of 3 left" and count(page, "#pzone .tkstep.pr .tkm") == 3 and count(page, "#pzone .tkstep.pr .tkm.e") == 3 and count(page, "#pzone .tkstep.pr .tkm.p, #pzone .tkstep.pr .tkm.dr") == 0 and page.locator('#pzone [data-p="bar-menu"]').is_enabled() and bar["y"] + bar["height"] <= tabs["y"] + 1, str((left(page), bar, tabs)))
                check(f"{tag} {k}: Day 1 is in the panel once, and not in the tab row", day_tags(page) == 1 and count(page, "#btabs .bday") == 0 and text(page, "#pzone .tkday") == "Day 1", str(day_tags(page)))
                check(f"{tag} {k}: Vote has one circle per ballot item you vote on", count(page, "#pzone .tkstep.vt .tkm") == int(re.search(r"of (\d+)", text(page, "#pzone .tkstep.vt .tkdet")).group(1)) and count(page, "#pzone .tkstep.mv .tkm") == 1)
            tab(page, "summary")
            shot(page, f"bar-zero-{tag}")
            if w == 1280:
                OPEN_SPOT = spot(page, "#clock")
                check(f"{tag}: the clock sits flush right on the Day heading's line (the one place it is in every state)", abs(OPEN_SPOT[0]) <= 2 and abs(OPEN_SPOT[1]) <= 6, str(OPEN_SPOT))
            if w == 1280:
                check(f"{tag}: the panel says nothing more than Day, the clock, Move, Vote and its count, Propose with its count and rule pill, End turn (no sentence, no caption)", re.fullmatch(r"Day 1 6h 1\dm to midnight \w+ Move › Vote 0 of 0 Propose 3 of 3 left 103\.2 ▾ End turn", text(page, "#pzone")) is not None, text(page, "#pzone"))
                check(f"{tag}: at 1280 the four cells sit in one row and the panel is under 140 px", box(page, "#pzone .tk")["height"] < 140 and len({round(box(page, s)["y"]) for s in ["#pzone .tkstep.mv", "#pzone .tkstep.vt", "#pzone .tkstep.pr", "#pzone .tkend"]}) == 1, str(box(page, "#pzone .tk")))
            else:
                check(f"{tag}: on a phone the rows stack full width and the panel is 260 to 330 px tall", 260 <= box(page, "#pzone .tk")["height"] <= 330 and len({round(box(page, s)["x"]) for s in ["#pzone .tkstep.mv", "#pzone .tkstep.vt", "#pzone .tkstep.pr", "#pzone .tkend"]}) == 1, str(box(page, "#pzone .tk")))
            check(f"{tag}: the clock reads '<number><unit>' with the time bold, and End turn is a filled button from the start (the primary action whenever it can be pressed)", re.fullmatch(r"6h 1\dm", text(page, "#clock b")) is not None and page.locator("#pzone .tkend .btn").evaluate("e => !e.classList.contains('ghost') && !e.disabled"))
            # each step works from the panel, on every tab
            for k in ["summary", "rules", "workshop", "history"]:
                tab(page, k)
                page.click('#pzone .tkstep.mv [data-jump]'); page.wait_for_timeout(300)
                check(f"{tag} {k}: Move from the panel opens the board's move bar and focuses it", page.evaluate("!!document.activeElement && !!document.activeElement.closest('#movebar')"))
                check(f"{tag} {k}: Vote has nothing to vote on today (no ballot on day 1): 0 of 0, no circles, the row is off", count(page, "#pzone .tkstep.vt .tkm") == 0 and page.locator("#pzone .tkstep.vt .tkgo").is_disabled())
                tab(page, k)
                page.click('#pzone [data-p="bar-menu"]'); page.wait_for_selector("#pzone .pmenu")
                mb = box(page, "#pzone .tkstep.pr .pmenu"); row = box(page, "#pzone .tkstep.pr")
                check(f"{tag} {k}: Propose from the panel opens its menu, as wide as the row", abs(mb["x"] - row["x"]) <= 2 and abs(mb["width"] - row["width"]) <= 2, str((mb, row)))
                page.keyboard.press("Escape")
                (page.click('#chatcol [data-c="min"]') if page.locator('#chatcol [data-c="min"]').is_visible() else None); page.wait_for_timeout(100)   # the open chat window floats over the day panel's right side: minimize first, as a player would
                page.click('#pzone [data-endturn="ask"]'); page.wait_for_selector("#pzone .tkask")
                check(f"{tag} {k}: End turn asks first, in the panel: what you skip, End turn, Keep playing", re.match(r"You skip your move(, \d+ votes?)? and your proposal\. End turn Keep playing", text(page, "#pzone .tkask")) is not None and count(page, '#pzone .tkend [data-endturn="ask"]') == 0 and page.locator('#pzone [data-endturn="yes"]').is_visible(), text(page, "#pzone .tkask"))
                page.click('#pzone [data-endturn="no"]'); page.wait_for_selector('#pzone .tkend [data-endturn="ask"]')
            if w == 390:
                tab(page, "rules"); page.evaluate("document.getElementById('pzone').scrollIntoView()"); page.wait_for_timeout(150)
                check(f"{tag}: on the Rulebook tab, with the panel scrolled to the top, Gremlin's pill is on the screen and sits clear of it (a fixed corner pill floating over the page flow; the panel is 300 px tall, so it passes under the pill while you scroll)", page.evaluate("(() => { const f = document.getElementById('chatfab'); if (!f || f.hidden) return false; const q = f.getBoundingClientRect(), r = document.querySelector('#pzone .tk').getBoundingClientRect(); return q.width > 0 && (q.bottom <= r.top || q.top >= r.bottom || q.right <= r.left || q.left >= r.right); })()"), page.evaluate("JSON.stringify([document.getElementById('chatfab').getBoundingClientRect(), document.querySelector('#pzone .tk').getBoundingClientRect(), innerHeight])"))
                tab(page, "summary")
            check(f"{tag}: Summary has no day strip of its own: no #sday, no steps and no End turn inside it", count(page, "#sday") == 0 and count(page, "#p-summary .tkstep, #p-summary [data-endturn]") == 0)
            check(f"{tag}: Summary has no Propose card and no 'Propose a change' sentence; the count lives only in the bar", count(page, "#spropose") == 0 and "Propose a change" not in text(page, "#p-summary") and "of 3 today" not in text(page, "#p-summary"))
            check(f"{tag}: the bar is not sticky: position is static, and scrolled away it leaves the screen", page.evaluate("getComputedStyle(document.getElementById('pzone')).position") == "static")
            tab(page, "rules")
            page.evaluate("window.scrollTo(0, document.body.scrollHeight)"); page.wait_for_timeout(200)
            check(f"{tag}: ...scrolled to the end of the Rulebook, the bar is off the top of the screen", page.evaluate("document.getElementById('pzone').getBoundingClientRect().bottom") < 0)
            page.evaluate("window.scrollTo(0, 0)")
            # ---- the Propose menu
            tab(page, "summary")
            page.click('#pzone [data-p="bar-menu"]'); page.wait_for_selector("#pzone .pmenu")
            items = [re.sub(r"\s+", " ", t).strip().replace("→ ", "") for t in page.locator("#pzone .pmi").all_inner_texts()]
            check(f"{tag}: the Propose menu has ONE entry, Propose 103.1 (Gremlin works out the kind: rule change, action or commission)", items == ["Propose 103.1"], str(items))
            check(f"{tag}: Propose carries Gremlin's portrait (a portrait, not an arrow)", page.locator('#pzone [data-p="bar-propose"] .por use').get_attribute("href") == "/portraits/gremlin.svg#p" and "→" not in text(page, '#pzone [data-p="bar-propose"]'))
            check(f"{tag}: ...none of them disabled, no explanation under any", count(page, "#pzone .pmi:disabled") == 0 and count(page, "#pzone .pmi small") == 0)
            shot(page, f"menu-{tag}")
            page.keyboard.press("Escape")
            check(f"{tag}: Esc puts the menu away", count(page, "#pzone .pmenu") == 0)
            page.click('#pzone [data-p="bar-menu"]'); page.wait_for_selector("#pzone .pmenu"); page.click('#pzone [data-p="bar-menu"]'); page.wait_for_timeout(150)
            check(f"{tag}: the Propose button puts its own menu away (the second click closes it, it does not reopen it)", count(page, "#pzone .pmenu") == 0 and page.locator('#pzone [data-p="bar-menu"]').get_attribute("aria-expanded") == "false")
            page.click('#pzone [data-p="bar-menu"]'); page.click("#movebar")
            check(f"{tag}: a click elsewhere puts it away", count(page, "#pzone .pmenu") == 0)
            clear = "#tab-history" if w == 1280 else "#tab-summary"   # (at 390 the menu covers the other tabs)
            page.click('#pzone [data-p="bar-menu"]'); page.click(clear, position={"x": 4, "y": 20}); page.wait_for_timeout(150)   # (the click goes in the tab's left edge: the menu is as wide as the panel, so at 390 it covers the rest of the tab row)
            check(f"{tag}: a tab click puts it away too (the click is not swallowed by what the tab does)", count(page, "#pzone .pmenu") == 0 and page.locator(clear).get_attribute("aria-selected") == "true")
            tab(page, "summary")
            # Propose from the Summary: Gremlin's window opens where the player is (no tab change), the composer focused, nothing attached
            page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-propose"]'); page.wait_for_timeout(500)
            check(f"{tag}: Propose opens Gremlin's window and leaves the tab alone (Summary stays), the composer has the focus, no ticket or rule chip", page.locator("#tab-summary").get_attribute("aria-selected") == "true" and page.locator("#chatcol .chat[data-agent=gremlin]").is_visible() and page.evaluate("document.activeElement && document.activeElement.id") == "chatText" and count(page, "#chatcol .chip") == 0)
            # a rule card has ONE propose button, and it opens her with that rule attached
            page.evaluate("document.getElementById('chatcol').querySelector('[data-c=close]') && document.getElementById('chatcol').querySelector('[data-c=close]').click()")
            tab(page, "rules")
            page.locator('.bcard[data-card="401"]').click(); page.wait_for_selector("#mroot .mcard")
            btns = page.locator("#mroot .proposeact button")
            check(f"{tag}: a rule card has one propose button, 'Propose a change' (no 'Draft with' beside it)", btns.count() == 1 and btns.first.inner_text().strip() == "Propose a change" and "Draft with" not in text(page, "#mroot .mcard"))
            btns.first.click(); page.wait_for_timeout(500)
            check(f"{tag}: ...it puts the card away and opens Gremlin with rule 401 attached", count(page, "#mroot .mcard") == 0 and page.locator("#chatcol .chat").is_visible() and page.locator("#chatcol .chip", has_text="401").count() == 1)
            check(f"{tag}: no page errors", not errors, str(errors)); c.close()

        # ---- Propose opens Gremlin's general conversation: no ticket is made by it, and the draft ticket is not one of the day's three
        c, page, errors = new_page(b, 1280, 900, "light", ada_c)
        page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-propose"]'); page.wait_for_selector("#chatcol .chat[data-agent=gremlin]")
        check("1280-light: Propose opens Gremlin in the general conversation: no ticket chip, and the day still reads '3 of 3 left'", page.locator("#chatcol .chip .wpill").count() == 0 and left(page) == "3 of 3 left" and count(page, "#pzone .tkstep.pr .tkm.dr") == 0)
        check("1280-light: no page errors", not errors, str(errors)); c.close()

        # ---- Bo: one locked in and one draft
        for w, h, scheme in [(1280, 900, "light"), (390, 844, "light"), (1280, 900, "dark")]:
            tag = f"{w}-{scheme}"
            c, page, errors = new_page(b, w, h, scheme, bo_c)
            for k in ["summary", "rules", "workshop", "history"]:
                tab(page, k)
                check(f"{tag} {k}: '2 of 3 left'; one filled circle with a P-number, one dashed DR circle (a draft does not count), one empty", left(page) == "2 of 3 left" and count(page, "#pzone .tkstep.pr .tkm") == 3 and count(page, "#pzone .tkstep.pr .tkm.p") == 1 and re.fullmatch(r"P\d+", text(page, "#pzone .tkm.p")) and text(page, "#pzone .tkm.dr") == "DR" and count(page, "#pzone .tkstep.pr .tkm.e") == 1 and page.locator("#pzone .tkstep.pr").evaluate("e => e.classList.contains('done')"), text(page, "#pzone"))
            tab(page, "summary")
            shot(page, f"bar-two-{tag}")
            before = box(page, "#btabs")["y"]
            page.click('#pzone [data-p="bar-open"]'); page.wait_for_selector("#pzone .pcard")
            cards = page.locator("#pzone .pcard")
            check(f"{tag}: opening the slots shows two cards under the bar and pushes the tabs down (nothing opens over the page)", cards.count() == 2 and box(page, "#btabs")["y"] > before + 40 and box(page, "#pzone .pcard")["y"] > box(page, "#pzone .tk")["y"], str((cards.count(), before, box(page, "#btabs"))))
            locked, draft = page.locator("#pzone .pcard:not(.draft)"), page.locator("#pzone .pcard.draft")
            check(f"{tag}: the locked card: its P pill, 'On tomorrow's ballot', the tracked change, Unlock and Open in Gremlin; no Lock it in", locked.count() == 1 and re.search(r"P\d+", locked.inner_text()) and "on tomorrow's ballot" in locked.inner_text().lower() and locked.locator("ins, del").count() >= 1 and locked.locator('[data-p="unlock"]').inner_text().lower() == "unlock" and "open in gremlin" in locked.inner_text().lower() and locked.locator('[data-p="lock"]').count() == 0)
            check(f"{tag}: the draft card: 'Draft', the change, Lock it in (on) and Open in Gremlin; no Unlock", draft.count() == 1 and "draft" in draft.inner_text().lower() and draft.locator('[data-p="lock"]').inner_text().lower() == "lock it in" and draft.locator('[data-p="lock"]').is_enabled() and "open in gremlin" in draft.inner_text().lower() and draft.locator('[data-p="unlock"]').count() == 0)
            if w == 1280:
                xs = sorted({round(cards.nth(i).bounding_box()["x"]) for i in range(2)})
                check(f"{tag}: at 1280 the cards sit side by side", len(xs) == 2, str(xs))
            else:
                check(f"{tag}: at 390 the cards stack in one column", abs(cards.nth(0).bounding_box()["x"] - cards.nth(1).bounding_box()["x"]) < 2 and cards.nth(1).bounding_box()["y"] > cards.nth(0).bounding_box()["y"])
            shot(page, f"cards-open-{tag}")
            check(f"{tag}: no Put-it-on-the-ballot and no Withdraw anywhere on the page", not BANNED.search(text(page, "body")))
            sideways(page, w, tag)
            check(f"{tag}: no page errors", not errors, str(errors)); c.close()

        # ---- Bo again, last: Open in Gremlin, Lock it in on the draft's card, Unlock (this changes her day, so it runs after her shots)
        c, page, errors = new_page(b, 1280, 900, "light", bo_c)
        page.click('#pzone [data-p="bar-open"]'); page.wait_for_selector("#pzone .pcard")
        draft = page.locator("#pzone .pcard.draft")
        draft.locator('[data-p="bar-helper"]').click(); page.wait_for_timeout(500)
        check("1280-light: Open in Gremlin opens his window (the tab stays)", page.locator("#chatcol .chat[data-agent=gremlin]").is_visible())
        check("1280-light: his general row's count is the bar's count ('2 of 3 left' in both: one number)", text(page, "#chatcol .ch-row .n") == left(page) == "2 of 3 left", text(page, "#chatcol .ch-row .n") + " / " + left(page))
        tab(page, "summary")
        page.click('#pzone [data-p="bar-menu"]'); page.wait_for_selector("#pzone .pmenu")
        page.locator('#pzone .pcard.draft [data-p="lock"]').click(); wait_text(page, "#pzone .tkstep.pr .tkdet", "1 of 3 left")   # with the menu open: the first click acts, it does not only close the menu
        check("1280-light: Lock it in on the draft card: two filled slots, no DRAFT slot, '1 of 3 left', and the card is now a locked one with Unlock", count(page, "#pzone .tkstep.pr .tkm.p") == 2 and count(page, "#pzone .tkstep.pr .tkm.dr") == 0 and count(page, "#pzone .pcard.draft") == 0 and count(page, '#pzone [data-p="unlock"]') == 2, text(page, "#pzone"))
        page.locator('#pzone .pcard [data-p="unlock"]').last.click(); wait_text(page, "#pzone .tkstep.pr .tkdet", "2 of 3 left")
        check("1280-light: Unlock on a locked card frees its slot: '2 of 3 left', one filled slot, one card", count(page, "#pzone .tkstep.pr .tkm.p") == 1 and count(page, "#pzone .pcard") == 1, text(page, "#pzone"))
        check("1280-light: no page errors", not errors, str(errors)); c.close()

        # ---- the narrowest phone: the bar fits one row and the page does not scroll sideways
        c, page, errors = new_page(b, 375, 740, "light", bo_c)
        btn = box(page, '#pzone [data-p="bar-menu"]')
        check("375-light: the Propose button does not wrap, the panel is 260 to 330 px tall and nothing scrolls sideways", btn["height"] < 60 and 260 <= box(page, "#pzone .tk")["height"] <= 330 and page.evaluate("document.documentElement.scrollWidth") <= 375, str((btn, box(page, "#pzone .tk"), page.evaluate("document.documentElement.scrollWidth"))))
        c.close()

        # ---- Cy: all three used
        for w, h in [(1280, 900), (390, 844)]:
            tag = f"{w}-light"
            c, page, errors = new_page(b, w, h, "light", cy_c)
            check(f"{tag}: all used: '0 of 3 left', three filled circles, no DR circle; the Propose label is disabled with the count as the reason (nothing else says why), and the row is done", left(page) == "0 of 3 left" and count(page, "#pzone .tkstep.pr .tkm.p") == 3 and count(page, "#pzone .tkstep.pr .tkm.e, #pzone .tkstep.pr .tkm.dr") == 0 and page.locator('#pzone [data-p="bar-menu"]').is_disabled() and page.locator('#pzone [data-p="bar-menu"]').get_attribute("title") is None and page.locator('#pzone [data-p="bar-open"]').is_enabled() and text(page, "#pzone .tkstep.pr .tklab") == "Proposed" and not re.search(r"most a day|already|can't", text(page, "#pzone"), re.I), text(page, "#pzone"))
            shot(page, f"bar-full-{tag}")
            page.click('#pzone [data-p="bar-open"]'); page.wait_for_selector("#pzone .pcard")
            cards = page.locator("#pzone .pcard")
            xs = sorted({round(cards.nth(i).bounding_box()["x"]) for i in range(cards.count())})
            check(f"{tag}: three cards open under it, each with Unlock; {'2 to 3 across at 1280' if w == 1280 else 'one column at 390'}", cards.count() == 3 and count(page, '#pzone [data-p="unlock"]') == 3 and (len(xs) >= 2 if w == 1280 else len(xs) == 1), str(xs))
            shot(page, f"cards-open-full-{tag}")
            check(f"{tag}: no page errors", not errors, str(errors)); c.close()

        # ---- Eve: turn ended
        c, page, errors = new_page(b, 1280, 900, "light", eve_c)
        check("1280-light: turn ended: 'Turn ended' in the End turn cell (no button, no rule pill), what she made, Propose off, no count, and the clock is still there", text(page, "#pzone .tkend").strip().endswith("Turn ended") and "202.4" not in text(page, "#pzone .tkend") and count(page, "#pzone .tkend button.btn") == 0 and count(page, "#pzone .tkstep.pr .tkm.p") == 1 and page.locator('#pzone [data-p="bar-menu"]').is_disabled() and count(page, "#pzone .tkstep.pr .tkdet") == 0 and count(page, "#clock") == 1, text(page, "#pzone"))
        check("1280-light: turn ended: the clock sits where it does on an open day", max(abs(a - b) for a, b in zip(spot(page, "#clock"), OPEN_SPOT)) <= 2, str((spot(page, "#clock"), OPEN_SPOT)))
        shot(page, "bar-turn-ended-1280-light")
        shot(page, "ended-1280-light")
        check("1280-light: turn ended: Move, Vote and Propose are dim, Move and Vote say what she did (nothing: 'No move', 'No votes'), no End turn button, Day 1 named once", count(page, "#pzone .tkstep.dim") == 3 and count(page, "#pzone .tkgo:disabled") == 3 and "No move" in text(page, "#pzone") and "No votes" in text(page, "#pzone") and count(page, "#pzone [data-endturn]") == 0 and text(page, "#pzone .tkday") == "Day 1" and day_tags(page) == 1, text(page, "#pzone"))
        page.click('#pzone [data-p="bar-open"]'); page.wait_for_selector("#pzone .pcard")
        check("1280-light: after End turn a locked card has no Unlock (the day's gate)", count(page, '#pzone [data-p="unlock"]') == 0 and count(page, "#pzone .pcard") == 1)
        c.close()

        c, page, errors = new_page(b, 390, 844, "light", eve_c)
        check("390-light: turn ended on a phone: the panel is 260 to 330 px tall, 'Turn ended' is on screen and nothing scrolls sideways", 260 <= box(page, "#pzone .tk")["height"] <= 330 and page.locator("#pzone .tkended").is_visible() and page.evaluate("document.documentElement.scrollWidth") <= 390, str(box(page, "#pzone .tk")))
        shot(page, "ended-390-light"); c.close()

        # ---- Dee: an action drafted by Gremlin, locked in from his slip
        for w, h in [(1280, 900), (390, 844)]:
            tag = f"{w}-light"
            c, page, errors = new_page(b, w, h, "light", dee_c)
            page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-propose"]'); page.wait_for_selector("#chatcol .chat[data-agent=gremlin]")
            check(f"{tag}: Propose opens Gremlin (not a form): the composer has the focus, nothing under the bar", count(page, "#pzone .pform") == 0 and page.evaluate("document.activeElement && document.activeElement.id") == "chatText")
            msg = "SYNTH-ACTION give Bo five points" if w == 1280 else "SYNTH-ACTION-OBJ give Cy two points"
            page.fill("#chatText", msg); page.click('#chatcol [data-c="send"]'); page.wait_for_selector("#chatLog .slip:not(.past):not(.refused)")
            slip = text(page, "#chatLog .slip:not(.past):not(.refused)")
            sl = slip.lower()
            who, pts = ("bo", "5") if w == 1280 else ("cy", "2")
            check(f"{tag}: his draft is an action slip as the ballot shows one: 'Grant points', To and Points as labels and values, Touches 401 402, DRAFT, Lock it in", "grant points" in sl and f"to {who} points {pts} touches 401 402" in sl and sl.count("grant points") == 1 and "draft" in sl and page.locator('#chatLog .slip:not(.past) [data-c="lock"]').is_enabled(), slip)
            # the bar follows without a reload: a dashed DRAFT slot, not counted
            page.wait_for_function("document.querySelectorAll('#pzone .tkstep.pr .tkm.dr').length === 1")
            check(f"{tag}: the bar shows the action draft in a dashed slot, still '3 of 3 left'", left(page) == "3 of 3 left" and count(page, "#pzone .tkstep.pr .tkm.dr") == 1, text(page, "#pzone"))
            shot(page, f"gremlin-action-slip-{tag}")
            if w == 1280:
                page.click('#chatLog .slip [data-c="lock"]'); wait_text(page, "#chatLog .slip", "LOCKED"); wait_text(page, "#pzone .tkstep.pr .tkdet", "2 of 3 left")
                check(f"{tag}: Lock it in on her slip: LOCKED, a P-number in a filled slot, '2 of 3 left' in the bar and in his general row", count(page, "#pzone .tkstep.pr .tkm.p") == 1 and count(page, "#pzone .tkstep.pr .tkm.dr") == 0 and text(page, "#chatcol .ch-row .n") == "2 of 3 left", text(page, "#pzone"))
                page.click('#pzone [data-p="bar-open"]'); page.wait_for_selector("#pzone .pcard")
                card = text(page, "#pzone .pcard")
                check(f"{tag}: opened, the bar's card shows the action the same way (Grant points, To Bo, Points 5, Touches) with Unlock", "Grant points" in card and "Bo" in card and "Points 5" in card and "Touches" in card and count(page, '#pzone [data-p="unlock"]') == 1, card)
                page.click('#pzone [data-p="unlock"]'); wait_text(page, "#pzone .tkstep.pr .tkdet", "3 of 3 left"); wait_text(page, "#chatLog", "UNLOCKED")   # his slip reloads after the bar repaints (refresh() fires syncChats without awaiting it)
                check(f"{tag}: Unlock from the bar frees the slot, and his slip says UNLOCKED", count(page, "#pzone .tkstep.pr .tkm.p") == 0 and "UNLOCKED" in text(page, "#chatLog"), text(page, "#pzone"))
            check(f"{tag}: no page errors", not errors, str(errors)); c.close()

        # ---- no bar: a visitor, and a game before Start
        c, page, errors = new_page(b, 1280, 900, "light")
        check("visitor: no panel and no Propose anywhere; Day 1 sits in the tab row, once", page.locator("#pzone").is_hidden() and count(page, "#pzone .tk") == 0 and count(page, "[data-p]") == 0 and count(page, "#btabs .bday") == 1 and text(page, "#btabs .bday") == "Day 1" and day_tags(page) == 1, str(day_tags(page)))
        c.close()
        c, page, errors = new_page(b, 1280, 900, "light", gus_c, slug="setup")
        check("before Start: a joined player has no bar", page.locator("#pzone").is_hidden() and count(page, "#pzone .tk") == 0)
        c.close()

    # ============================================================ nokey: Gremlin can't be reached
    # ============================================================ late-history: the window's first read of the history comes back after a send
    if mode == "late-history":
        # Propose opens his window and reads the history; a player who types at once sends before that read is back (CI: the slip never showed, line 242 of an earlier
        # version, always the second visit of a player who already had a draft, whose read is the slow one: it checks the draft again). The read was asked before
        # the send, so its answer is the older picture: it must not take the new line and the new slip off the window. Here the server answers the read at once
        # and the page gets the answer 5 s later, after the send has been answered.
        for w, h in [(390, 844), (1280, 900)]:
            tag = f"{w}-light"
            c, page, errors = new_page(b, w, h, "light", dee_c, pre=lambda ctx: ctx.add_init_script("""(() => { const f = window.fetch; window.__slowReads = 0;
              window.fetch = async (u, o) => { const r = await f(u, o); if (/\\/api\\/chat\\/gremlin(\\?|$)/.test(String(u)) && (!o || !o.method || o.method === "GET") && window.__slowReads === 0) { window.__slowReads++; await new Promise((res) => setTimeout(res, 5000)); window.__readLanded = true; } return r; }; })()"""))
            page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-propose"]'); page.wait_for_selector("#chatcol .chat[data-agent=gremlin]")
            line = f"SYNTH-ACTION-OBJ give Eve one point late {w}"
            page.fill("#chatText", line); page.click('#chatcol [data-c="send"]'); page.wait_for_selector(f"#chatLog :text('late {w}')")
            page.wait_for_function("window.__readLanded === true", timeout=20000); page.wait_for_timeout(800)   # the read lands now, and the window draws it
            lg = text(page, "#chatLog")
            check(f"{tag}: late history: his line and Gremlin's answer to it are still in the window after the first read lands", f"late {w}" in lg and lg.count(f"late {w}") == 1, lg[-300:])
            check(f"{tag}: late history: and so is the new draft's slip (a dashed slot in the bar)", count(page, "#chatLog .slip:not(.past):not(.refused)") >= 1 and count(page, "#pzone .tkstep.pr .tkm.dr") >= 1, text(page, "#pzone"))
            check(f"{tag}: late history: no page errors", not errors, str(errors)); c.close()

    # ============================================================ late-game: the game's read lands after who is looking (and the invite)
    if mode == "late-game":
        # His window is live only for a player of a started game, so it needs both /api/me and /api/game. The page synced it once, when /api/me (and then
        # /api/invite) had landed: with /api/game still out the game was not started yet, so the window never read the history, and a line sent in it never
        # showed (CI 12-08, the late-history case: the log empty for 30 s). Here /api/game is held until a moment after /api/invite has landed, so it is the slower one.
        for w, h in [(390, 844), (1280, 900)]:
            tag = f"{w}-light"
            c, page, errors = new_page(b, w, h, "light", dee_c, pre=lambda ctx: ctx.add_init_script("""(() => { const f = window.fetch; let inv; const invited = new Promise((res) => { inv = res; });
              window.fetch = async (u, o) => { const s = String(u), r = await f(u, o);
                if (/\\/api\\/invite$/.test(s)) setTimeout(inv, 300);   // a moment after the invite lands: loadMe's own sync has run by then
                if (/\\/api\\/game$/.test(s) && !window.__gameLanded) { await Promise.race([invited, new Promise((res) => setTimeout(res, 8000))]); window.__gameLanded = true; }
                return r; }; })()"""))
            page.wait_for_function("window.__gameLanded === true", timeout=20000)   # Propose before the game is known is the direct way (he is not ready): wait for it
            page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-propose"]'); page.wait_for_selector("#chatcol .chat[data-agent=gremlin]")
            page.fill("#chatText", f"SYNTH-ACTION-OBJ give Eve one point late game {w}"); page.click('#chatcol [data-c="send"]')
            after = f"#chatLog .msg.cme:has-text('late game {w}') ~ .msg.cher"
            try: page.wait_for_selector(after, timeout=10000)
            except Exception: pass   # the check below says what is on screen
            lg = text(page, "#chatLog")
            check(f"{tag}: late game: her new line is in the window, once, and his answer under it", lg.count(f"late game {w}") == 1 and count(page, after) >= 1, lg[-300:])
            check(f"{tag}: late game: no page errors", not errors, str(errors)); c.close()

    if mode == "nokey":
        for w, h in [(1280, 900), (390, 844)]:
            tag = f"{w}-light"
            c, page, errors = new_page(b, w, h, "light", ada_c)
            tab(page, "rules"); page.wait_for_selector("#chatcol .cnm small", state="attached"); tab(page, "summary")
            page.click('#pzone [data-p="bar-menu"]'); page.wait_for_selector("#pzone .pmenu")
            items = [re.sub(r"\s+", " ", t).strip().replace("→ ", "") for t in page.locator("#pzone .pmi").all_inner_texts()]
            check(f"{tag}: the menu says 'Gremlin can't be reached' on Propose and Action (the direct ways), and offers Action only now", items == ["Propose Gremlin can't be reached 103.1", "Action Gremlin can't be reached 103.5"], str(items))
            shot(page, f"menu-gremlin-down-{tag}")
            page.click('#pzone [data-p="bar-propose"]'); page.wait_for_selector("#mroot .pmenu")
            check(f"{tag}: Propose opens the direct way: the Rulebook's 'Which block?' picker", page.locator("#tab-rules").get_attribute("aria-selected") == "true" and "Which block?" in text(page, "#mroot .mcard") and count(page, "#mroot .pmi") == 9)
            page.keyboard.press("Escape")
            page.locator('.bcard[data-card="401"]').click(); page.wait_for_selector("#mroot .mcard")
            check(f"{tag}: and a rule card's one button is the direct form's, not Gremlin's", page.locator('#mroot [data-p="open"][data-n="401"]').count() == 1 and count(page, '#mroot [data-p="starling"]') == 0 and count(page, "#mroot .proposeact button") == 1)
            page.keyboard.press("Escape")
            if w == 1280:
                page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-action"]'); page.wait_for_selector("#pzone .pcard.pform")
                check(f"{tag}: Action opens the form under the bar: the player and the points, Draft it", count(page, "#pzone #pfa-to") == 1 and count(page, "#pzone #pfa-amount") == 1 and "Draft it" in text(page, "#pzone .pform"))
                page.select_option("#pfa-to", label="Bo"); page.fill("#pfa-amount", "4"); page.click('#pzone [data-p="draft"]'); page.wait_for_selector("#pzone .ruling")
                slip = text(page, "#pzone .ruling")
                check(f"{tag}: the form's slip shows the action, with 'Lock it in' (not 'Put it on tomorrow's ballot') and Cancel", "Grant points" in slip and "Bo" in slip and "Points 4" in slip and page.locator('#pzone [data-p="confirm"]').inner_text() == "Lock it in" and not BANNED.search(slip), slip)
                shot(page, "action-form-slip-1280-light")
                page.click('#pzone [data-p="confirm"]'); wait_text(page, "#pzone .tkstep.pr .tkdet", "2 of 3 left")
                check(f"{tag}: Lock it in from the form: a filled slot, '2 of 3 left', the form is gone", count(page, "#pzone .tkstep.pr .tkm.p") == 1 and count(page, "#pzone .pform, #pzone .ruling") == 0, text(page, "#pzone"))
                page.wait_for_selector("#pzone .pcard")   # the panel was open for the form: it stays open for the card
                check(f"{tag}: its card has Unlock and no Open in Gremlin (he can't be reached)", count(page, '#pzone [data-p="unlock"]') == 1 and "Open in Gremlin" not in text(page, "#pzone"))
                page.click('#pzone [data-p="unlock"]'); wait_text(page, "#pzone .tkstep.pr .tkdet", "3 of 3 left")
            check(f"{tag}: no page errors", not errors, str(errors)); c.close()

    # ============================================================ nokey (continued): "Needs everyone" on Add a rule (rule 105.2)
    if mode == "nokey":
        for w, h in [(1280, 900), (390, 844)]:
            for scheme in ["light", "dark"]:
                tag = f"{w}-{scheme}"
                c, page, errors = new_page(b, w, h, scheme, ada_c)
                tab(page, "rules"); page.wait_for_selector("#chatcol .cnm small", state="attached"); tab(page, "summary")
                page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-propose"]'); page.wait_for_selector("#mroot .pmenu")
                page.click('#mroot [data-p="add"][data-n="400"]'); page.wait_for_selector("#pfWords")
                check(f"{tag}: Add a rule has a 'Needs everyone' toggle, off, with nothing said about it", page.locator('#mroot input[data-p="unanimous"]').count() == 1 and not page.locator('#mroot input[data-p="unanimous"]').is_checked() and count(page, "#mroot .pfu .rpill") == 0 and text(page, "#mroot .pfu") == "Needs everyone")
                page.fill("#pfWords", "Every player starts with 5 points.")
                page.click('#mroot input[data-p="unanimous"]'); page.wait_for_selector("#mroot .pfu .rpill")
                check(f"{tag}: on, it names rule 105.2 with a pill and says nothing else, and the words you typed are still there", page.locator('#mroot input[data-p="unanimous"]').is_checked() and text(page, "#mroot .pfu .rpill") == "105.2" and text(page, "#mroot .pfu") == "Needs everyone 105.2" and page.input_value("#pfWords") == "Every player starts with 5 points.", text(page, "#mroot .pf"))
                shot(page, f"needs-everyone-form-{tag}")
                page.click('#mroot [data-p="draft"]'); page.wait_for_selector("#mroot .ruling")
                slip = text(page, "#mroot .ruling")
                check(f"{tag}: the slip is an add marked unanimous and 'Add rule 4xx, marked unanimous', with the mark and no count of votes", re.search(r"Add rule 4\d\d, marked unanimous, to block 400", slip) and "unanimous" in slip and "needs 5 of 5" not in slip and not BANNED.search(slip), slip)
                shot(page, f"needs-everyone-slip-{tag}")
                page.click('#mroot [data-p="edit"]'); page.wait_for_selector("#pfWords")
                check(f"{tag}: Change my words keeps the toggle on", page.locator('#mroot input[data-p="unanimous"]').is_checked())
                page.click('#mroot input[data-p="unanimous"]'); page.click('#mroot [data-p="draft"]'); page.wait_for_selector("#mroot .ruling")
                slip = text(page, "#mroot .ruling")
                check(f"{tag}: off again, the same words draft a majority rule: no 'marked unanimous', 'majority', no count of votes", "marked unanimous" not in slip and "majority" in slip and "needs 3 of 5" not in slip, slip)
                page.click('#mroot [data-p="cancel"]')
                page.click('#pzone [data-p="bar-menu"]'); page.click('#pzone [data-p="bar-propose"]'); page.wait_for_selector("#mroot .pmenu")
                page.click('#mroot [data-p="add"][data-n="400"]'); page.wait_for_selector("#pfWords")
                check(f"{tag}: Cancel and open again: the toggle is off and the words are empty", not page.locator('#mroot input[data-p="unanimous"]').is_checked() and page.input_value("#pfWords") == "")
                sideways(page, w, tag)
                check(f"{tag}: no page errors", not errors, str(errors)); c.close()

    # ============================================================ many: a daily limit of ten
    if mode == "many":
        for w, h in [(390, 844), (375, 740), (1280, 900)]:
            c, page, errors = new_page(b, w, h, "light", ada_c)
            btn = box(page, '#pzone [data-p="bar-menu"]')
            check(f"{w}-light: with ten a day the Propose row shows ten circles and '10 of 10 left'; Propose is on the screen and nothing scrolls sideways", count(page, "#pzone .tkstep.pr .tkm") == 10 and left(page) == "10 of 10 left" and btn["x"] >= 0 and btn["x"] + btn["width"] <= w and page.evaluate("document.documentElement.scrollWidth") <= w, str((count(page, "#pzone .tkstep.pr .tkm"), left(page), btn, page.evaluate("document.documentElement.scrollWidth"))))
            if w == 390: shot(page, "bar-ten-390-light")
            c.close()

    # ============================================================ sweep: nothing in the turn bar leaves its cell, at any width from 360 to 1600
    # Dott's report (2026-12-02): at a mid desktop width the "103.2" pill of the Propose cell sat on the End turn button. Every box in a cell (elements AND the text
    # inside them, which an element's own box does not show) must lie inside the cell, and no two cells may overlap. "sweep" is the daily limit of 3; "sweep-many" is ten
    # (its circles wrap inside the cell). Ada and Bo (a draft and a locked-in proposal) are the two bars the fixture has; light every 20 px, dark at a few widths.
    if mode in ("sweep", "sweep-many"):
        OVER = """() => {
            const cells = [...document.querySelectorAll('#pzone .tklist > li.tkstep, #pzone .tklist > li.tkend')], out = [], T = 0.6;
            const inside = (r, c) => r.left >= c.left - T && r.right <= c.right + T && r.top >= c.top - T && r.bottom <= c.bottom + T;
            const fmt = (n, r, c) => `${n} [${Math.round(r.left)},${Math.round(r.right)}] outside its cell [${Math.round(c.left)},${Math.round(c.right)}]`;
            const rects = cells.map((c) => c.getBoundingClientRect());
            cells.forEach((cell, i) => {
                const c = rects[i];
                const w = document.createTreeWalker(cell, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
                for (let n = w.nextNode(); n; n = w.nextNode()) {
                    let r, name;
                    if (n.nodeType === 3) { if (!n.textContent.trim()) continue; const g = document.createRange(); g.selectNodeContents(n); r = g.getBoundingClientRect(); name = 'text "' + n.textContent.trim().slice(0, 14) + '"'; }
                    else { if (getComputedStyle(n).display === 'none' || n.closest('.pmenu')) continue; r = n.getBoundingClientRect(); name = n.tagName.toLowerCase() + '.' + (n.className || ''); }
                    if (r.width && !inside(r, c)) out.push(fmt(name, r, c));
                }
                for (let j = i + 1; j < cells.length; j++) { const d = rects[j]; if (Math.min(c.right, d.right) - Math.max(c.left, d.left) > T && Math.min(c.bottom, d.bottom) - Math.max(c.top, d.top) > T) out.push(`cell ${i} overlaps cell ${j}`); }
            });
            const tk = document.querySelector('#pzone .tk').getBoundingClientRect();
            rects.forEach((c, i) => { if (!inside(c, tk)) out.push(`cell ${i} leaves the panel`); });
            return [cells.length, out];
        }"""
        widths = list(range(360, 1601, 20))
        for who, cookie in (("Ada", ada_c), ("Bo", bo_c)):
            if mode == "sweep-many" and who == "Bo": continue
            c, page, errors = new_page(b, 360, 900, "light", cookie)
            bad = []
            for w in widths:
                for scheme in (["light", "dark"] if w in (360, 640, 1000, 1100, 1120, 1280, 1600) else ["light"]):
                    page.emulate_media(color_scheme=scheme); page.set_viewport_size({"width": w, "height": 900}); page.wait_for_timeout(90)
                    n, o = page.evaluate(OVER)
                    if n != 3 and n != 4: o = [f"{n} cells"]
                    if o: bad.append(f"{w} {scheme}: " + "; ".join(o[:4]))
            check(f"{mode} {who}: from 360 to 1600 px nothing in the turn bar leaves its cell and no cell overlaps another (End turn included)", not bad, " | ".join(bad[:6]) + (f" ... {len(bad)} widths" if bad else ""))
            if out != "-":
                (page.click('#chatcol [data-c="min"]') if page.locator('#chatcol [data-c="min"]').is_visible() else None)   # the open chat floats over the panel's right side
                for w, scheme in [(1040, "light"), (1080, "light"), (1080, "dark"), (1120, "light"), (1280, "light"), (1280, "dark"), (390, "light"), (390, "dark")]:
                    page.emulate_media(color_scheme=scheme); page.set_viewport_size({"width": w, "height": 900}); page.wait_for_timeout(150); tshot(page, f"sweep-{mode}-{who}-{w}-{scheme}")
            check(f"{mode} {who}: no page errors", not errors, str(errors)); c.close()

    # ============================================================ locked: the midnight lock
    if mode == "locked":
        c, page, errors = new_page(b, 1280, 900, "light", bo_c)
        check("1280-light: the midnight lock: 'Locked 107.1' sits where the clock does (flush right on the Day line), there is no clock, and she keeps what she made", re.search(r"Locked\s*107\.1", text(page, "#pzone .tkhead")) is not None and count(page, "#clock") == 0 and abs(spot(page, "#pzone .tkclock.lk")[0]) <= 2 and abs(spot(page, "#pzone .tkclock.lk")[1]) <= 6 and count(page, "#pzone .tkstep.pr .tkm.p") == 1, text(page, "#pzone"))
        check("1280-light: locked, nothing ended: the labels still read Move, Vote and Proposed (she has one proposal); only 'No move' style words belong to an ended turn", [text(page, f"#pzone .tkstep.{k} .tklab") for k in ("mv", "vt", "pr")] == ["Move", "Vote", "Proposed"], str([text(page, f"#pzone .tkstep.{k} .tklab") for k in ("mv", "vt", "pr")]))
        shot(page, "bar-locked-1280-light")
        tshot(page, "locked-1280-light")
        check("1280-light: the lock greys out every step: Move, Vote and Propose are dim and disabled (Propose too), End turn is disabled, no count", count(page, "#pzone .tkstep.dim") == 3 and count(page, "#pzone .tkgo:disabled") == 3 and page.locator('#pzone [data-endturn="ask"]').is_disabled() and count(page, "#pzone .tkstep.pr .tkdet") == 0 and text(page, "#pzone .tkday") == "Day 1", text(page, "#pzone"))
        check("1280-light: the lock line says why, over the board", page.locator("#lockbar").is_visible() and len(text(page, "#lockbar")) > 10)
        page.click('#pzone [data-p="bar-open"]'); page.wait_for_selector("#pzone .pcard")
        check("1280-light: during the lock no card can be unlocked or locked in", count(page, '#pzone [data-p="unlock"], #pzone [data-p="lock"]') == 0)
        check("1280-light: no page errors", not errors, str(errors)); c.close()
        c, page, errors = new_page(b, 390, 844, "light", bo_c)
        check("390-light: locked on a phone: the panel is 260 to 330 px tall and nothing scrolls sideways", 260 <= box(page, "#pzone .tk")["height"] <= 330 and page.evaluate("document.documentElement.scrollWidth") <= 390, str(box(page, "#pzone .tk")))
        tshot(page, "locked-390-light"); c.close()
        c, page, errors = new_page(b, 1280, 900, "light")
        check("visitor during the lock: still no panel, Day 1 in the tab row", page.locator("#pzone").is_hidden() and text(page, "#btabs .bday") == "Day 1")
        c.close()

    b.close()
sys.exit(1 if failed else 0)
