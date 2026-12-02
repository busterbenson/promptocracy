# The Notes page in real Chromium (called by tests/notes-browser.mjs). Game "shop" (starter rules, notes on) has three notes seeded: Gremlin's, Bo's (a long unbroken word) with a comment
# from Chalant under it, and Chalant's. Checks, at 1280 and 390 (light, and dark at 390): the Notes tab has a count; the list is newest first; a player posts a note and it shows at the top;
# a comment is posted under a note and is indented under it; a locked game draws the form disabled with the lock's sentence (the answer is stubbed in the page, the server's lock is tests/notes.mjs);
# a visitor reads and has no form and no Comment button; no text outside labels, pills, bodies, times and a reason; no sideways scroll; no console errors; a game with no postNote rule has no
# Notes tab. The tab row fits the screen at 390 and 1280 with no sideways scroll, every tab 44 px tall or more, each tab's count under its label at 390; the page's side padding equals History's;
# a visitor has no composer and no Post or log-in text; a signed-in player in a game with no notes sees the composer and an empty slot with no sentence.
# Usage: browser-notes.py <base> <screenshot dir or -> <Ada's cookie> <Eve's cookie (deep)> <state dir> <node> <Zed's cookie (empty)>
import datetime, json, subprocess, sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, deep_cookie, state, node, empty_cookie = sys.argv[1:8]
host = urlparse(base).hostname
failed = []

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def d1(sql):
    # the local D1 the server serves (scripts/local-d1.mjs: nothing remote); returns the rows of the first statement
    r = subprocess.run([node, "scripts/local-d1.mjs", state, sql], capture_output=True, text=True, timeout=60)
    if r.returncode: raise RuntimeError(r.stderr)
    return json.loads(r.stdout or "[]")

def shot(page, name):
    if out != "-": page.screenshot(path=f"{out}/{name}.png", full_page=True)

def new_page(b, w, h, scheme, ck, slug="shop", wait="#tab-notes"):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    if ck: c.add_cookies([{"name": "s", "value": ck, "domain": host, "path": f"/{slug}"}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{slug}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("#tab-history")
    if wait: page.wait_for_selector(wait)
    page.wait_for_timeout(400)
    return c, page, errors

def away_chat(page):
    m = page.locator('#chatcol [data-c="min"]')
    if m.count() and m.is_visible(): m.click()   # at 1280 the open chat window floats over the page's right side

def stray_text(page):
    # every element in the panel that holds text of its own must be a label, a pill, a body, a time, a button, a textarea or a reason
    return page.evaluate("""() => [...document.querySelectorAll('#p-notes *')].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
      && !e.matches('label, button, textarea, .nbody, .ncomment p, .mono, .plpill, .plpill *, .ppill, .rpill, .mnote, [class*=pill] *, h3')).map(e => e.tagName + '.' + e.className + ': ' + e.textContent.trim().slice(0, 40))""")

with sync_playwright() as p:
    b = launch(p)
    for who, ck in (("Ada", cookie), ("visitor", None)):
        for scheme, w, h in (("light", 1280, 900), ("light", 390, 844), ("dark", 390, 844), ("dark", 1280, 900)):
            if who == "visitor" and scheme != "light": continue
            tag = f"{who}-{w}-{scheme}"
            c, page, errors = new_page(b, w, h, scheme, ck)
            away_chat(page)
            tab = page.locator("#tab-notes")
            check(f"{tag}: the Notes tab is between Workshop and History and carries its count", page.evaluate("[...document.querySelectorAll('#btabs .btab')].map(t => t.dataset.tab).join()").startswith("summary,rules,workshop,notes,history") and " notes" in tab.inner_text(), tab.inner_text())
            # the tab row: on the screen, no scrolling in either direction, a finger's height; at 390 a count sits under its label
            for t in page.evaluate("[...document.querySelectorAll('#btabs .btab')].map(t => t.dataset.tab)"):
                page.click(f"#tab-{t}"); page.wait_for_timeout(120)
                r = page.evaluate("""() => { const b = document.getElementById('btabs'), bb = b.getBoundingClientRect(), ts = [...b.querySelectorAll('.btab')].map(t => t.getBoundingClientRect());
                  return { sw: b.scrollWidth, cw: b.clientWidth, bad: ts.filter(r => r.left < -0.5 || r.right > innerWidth + 0.5 || r.height < 44).length, off: [...b.querySelectorAll('.bday')].filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).length,
                  under: [...b.querySelectorAll('.btab')].filter(t => t.querySelector('.cnt')).every(t => t.querySelector('.cnt').getBoundingClientRect().top >= t.getBoundingClientRect().top + 20), doc: document.documentElement.scrollWidth } }""")
                check(f"{tag}: tab row with {t} open: every tab is on the screen and 44 px tall, the row does not scroll, and the page does not scroll sideways" + (", each count under its label" if w < 500 else ""), r["sw"] <= r["cw"] and r["bad"] == 0 and r["off"] == 0 and r["doc"] <= w and (w >= 500 or r["under"]), str(r))
            page.click("#tab-history"); page.wait_for_timeout(150)
            hpad = page.evaluate("getComputedStyle(document.querySelector('#p-history .hdays')).paddingLeft")
            tab.click(); page.wait_for_selector("#p-notes .nnote")
            check(f"{tag}: the page's side padding is History's ({hpad})", page.evaluate("getComputedStyle(document.querySelector('#p-notes .npage')).paddingLeft") == hpad, hpad)
            notes = page.locator("#p-notes .nnote")
            n0 = notes.count()   # three seeded, plus what an earlier run in this file posted (Ada posts at 1280 and 390)
            check(f"{tag}: the tab's count is the number of notes ({n0}), and the three seeded ones are newest first at the bottom (Chalant's, Bo's, Gremlin's)", n0 >= 3 and f"{n0} notes" in tab.inner_text() and "The night went quietly." in notes.nth(n0 - 3).inner_text() and "Bo here" in notes.nth(n0 - 2).inner_text() and "Grumble" in notes.nth(n0 - 1).inner_text())
            bo0 = notes.nth(n0 - 2)
            check(f"{tag}: Bo's comment from Chalant is under his note", "Chalant answers under Bo." in bo0.locator(".ncomment").first.inner_text() and bo0.locator(".ncomment .plpill.npc").count() >= 1)
            check(f"{tag}: Gremlin's note has his name pill; rule 402.1 in his words is a rule pill", notes.nth(n0 - 1).locator(".plpill.npc").inner_text().strip() == "Gremlin" and notes.nth(n0 - 1).locator(".rpill").count() == 1)
            check(f"{tag}: 'Day 1' labels the notes", "Day 1" in notes.nth(n0 - 1).inner_text())
            check(f"{tag}: only labels, pills, bodies and times in the panel (no helper text)", stray_text(page) == [], str(stray_text(page)))
            sw = page.evaluate("document.documentElement.scrollWidth")
            wide = page.evaluate("[...document.querySelectorAll('#p-notes .nnote')].some(n => n.scrollWidth > n.clientWidth + 1)")
            check(f"{tag}: no sideways scroll (scrollWidth {sw} <= {w}), and the long word wraps inside its note", sw <= w and not wide)
            if who == "visitor":
                check(f"{tag}: a visitor reads and has no composer, no Post, no Comment button and no log-in text", page.locator("#p-notes textarea, #p-notes .nbform, #p-notes label").count() == 0 and page.locator('#p-notes [data-nb]').count() == 0 and "log in" not in page.locator("#p-notes").inner_text().lower())
                shot(page, f"notes-{tag}")
            else:
                check(f"{tag}: the composer is a labelled Note textarea with a Post button, with no placeholder", page.locator('#p-notes label[for="nbNote"]').inner_text() == "Note" and page.locator("#nbNote").get_attribute("placeholder") is None and page.locator('#p-notes [data-nb="note"]').inner_text() == "Post")
                shot(page, f"notes-{tag}")
                tt = page.evaluate("[...document.querySelectorAll('#p-notes [data-nb]')].filter(b => b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44).map(b => b.dataset.nb + ' ' + Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height))")
                check(f"{tag}: Post and every Comment button are at least 44 x 44", tt == [], str(tt))
                if scheme == "light":
                    page.fill("#nbNote", f"A note from Ada at {w}.")
                    page.click('#p-notes [data-nb="note"]')
                    page.wait_for_function("document.querySelectorAll('#p-notes .nnote').length === " + str(n0 + 1))
                    top = page.locator("#p-notes .nnote").first
                    check(f"{tag}: Ada's note is at the top, by her pill, and the form is empty", f"A note from Ada at {w}." in top.inner_text() and top.locator(".plpill").count() >= 1 and page.locator("#nbNote").input_value() == "")
                    check(f"{tag}: the tab's count went up by one", f"{n0 + 1} notes" in page.locator("#tab-notes").inner_text())
                    bo = page.locator("#p-notes .nnote", has_text="Bo here")
                    k0 = bo.locator(".ncomment").count()
                    bo.locator('[data-nb="open"]').click()
                    page.wait_for_selector("#p-notes textarea[data-nbc]")
                    page.fill("#p-notes textarea[data-nbc]", "Ada comments.")
                    page.click('#p-notes [data-nb="comment"]')
                    page.wait_for_function("[...document.querySelectorAll('#p-notes .nnote')].find(n => n.textContent.includes('Bo here')).querySelectorAll('.ncomment').length === " + str(k0 + 1))
                    bo = page.locator("#p-notes .nnote", has_text="Bo here")
                    nb, cb = bo.bounding_box(), bo.locator(".ncomment").last.bounding_box()
                    check(f"{tag}: Ada's comment is under Bo's note after Chalant's, and indented under it", "Ada comments." in bo.locator(".ncomment").last.inner_text() and cb["x"] - nb["x"] >= (12 if w < 500 else 24), f"{nb} {cb}")
                    check(f"{tag}: a comment has no Comment button under a comment (one level), and the comment box closed", page.locator("#p-notes .ncomment [data-nb]").count() == 0 and page.locator("#p-notes textarea[data-nbc]").count() == 0)
                    shot(page, f"notes-posted-{tag}")
                    sw = page.evaluate("document.documentElement.scrollWidth")
                    check(f"{tag}: still no sideways scroll after posting", sw <= w)
                    # a double tap on Post is one post, and the focus is let go so the page redraws with the new note
                    n1 = page.locator("#p-notes .nnote").count()
                    page.fill("#nbNote", f"Tapped twice at {w}.")
                    page.dblclick('#p-notes [data-nb="note"]')
                    page.wait_for_function("document.querySelectorAll('#p-notes .nnote').length === " + str(n1 + 1)); page.wait_for_timeout(500)
                    check(f"{tag}: a double tap on Post makes one note, the form is empty and nothing is focused in it", page.locator("#p-notes .nnote").count() == n1 + 1 and page.locator("#p-notes .nnote", has_text=f"Tapped twice at {w}.").count() == 1 and page.locator("#nbNote").input_value() == "" and page.evaluate("document.activeElement.tagName") != "TEXTAREA")
                    # the lock (answer stubbed in the page; the server's own 423 is tests/notes.mjs)
                    def locked(route):
                        r = route.fetch(); d = r.json(); d["can"]["post"] = {"allowed": False, "locked": True, "reason": "The moderator is processing day 5. Play resumes when it is done."}
                        route.fulfill(response=r, body=json.dumps(d))
                    page.route("**/shop/api/notes", locked)
                    page.reload(wait_until="domcontentloaded"); page.wait_for_selector("#tab-notes"); page.wait_for_timeout(300)
                    away_chat(page)
                    page.click("#tab-notes"); page.wait_for_selector("#p-notes .nnote"); page.wait_for_timeout(300)
                    check(f"{tag}: the lock keeps the form but turns it off, with the lock's sentence", page.locator("#nbNote").is_disabled() and page.locator('#p-notes [data-nb="note"]').is_disabled() and "processing day 5" in page.locator("#p-notes .mnote").first.inner_text(), page.locator("#p-notes").inner_text()[:200])
                    shot(page, f"notes-locked-{tag}")
                    page.unroute("**/shop/api/notes")
            if who != "visitor":
                # Gremlin answers a post that names him (rule 805.2). The pending line and the landing are driven through the database (the model's own answer is the server tests'); the
                # last block at 1280 is the real path, through the stub of the model.
                page.reload(wait_until="domcontentloaded"); page.wait_for_selector("#tab-notes"); away_chat(page)
                page.click("#tab-notes"); page.wait_for_selector("#p-notes .nnote"); page.wait_for_timeout(300)
                bo_id = int(page.locator("#p-notes .nnote", has_text="Bo here").get_attribute("data-note-id"))
                gid = d1("SELECT id FROM games WHERE slug = 'shop'")[0]["id"]
                ada_id = d1(f"SELECT id FROM players WHERE game_id = '{gid}' AND display_name = 'Ada'")[0]["id"]
                now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
                d1(f"INSERT INTO agent_calls (game_id, player_id, agent, purpose, model, outcome, cost_micro, reason, local_date, at) VALUES ('{gid}', '{ada_id}', 'gremlin', 'thread', 'm', 'pending', 0, 'N{bo_id}', '2000-01-01', '{now}')")
                call_id = d1("SELECT MAX(id) AS id FROM agent_calls")[0]["id"]
                page.reload(wait_until="domcontentloaded"); page.wait_for_selector("#tab-notes"); away_chat(page)
                page.click("#tab-notes"); page.wait_for_selector("#p-notes .nnote"); page.wait_for_timeout(300)
                bo = page.locator("#p-notes .nnote", has_text="Bo here")
                waits = page.locator("#p-notes .gwait")
                check(f"{tag}: while Gremlin is answering, his post shows 'Gremlin is looking at it…' once, on that note only", waits.count() == 1 and waits.first.inner_text() == "Gremlin is looking at it…" and bo.locator(".gwait").count() == 1)
                shot(page, f"notes-pending-{tag}")
                k0 = bo.locator(".ncomment").count()
                # she opens a comment box on that note and types while he is answering: the answer must still land, and her draft and caret stay
                bo.locator('[data-nb="open"]').click(); page.wait_for_selector("#p-notes textarea[data-nbc]")
                page.fill("#p-notes textarea[data-nbc]", "half-typed draft")
                d1(f"UPDATE agent_calls SET outcome = 'ok', reason = NULL WHERE id = {call_id}")
                d1(f"INSERT INTO notes (game_id, parent_id, author_kind, player_id, body, day, at, reply_to) VALUES ('{gid}', {bo_id}, 'gremlin', NULL, 'Grumble. Read rule 402.1, {tag}.', 1, '{now}', {bo_id})")
                page.wait_for_function("[...document.querySelectorAll('#p-notes .nnote')].find(n => n.textContent.includes('Bo here')).querySelectorAll('.ncomment').length === " + str(k0 + 1), timeout=15000)
                bo = page.locator("#p-notes .nnote", has_text="Bo here")
                last = bo.locator(".ncomment").last
                nb, cb = bo.bounding_box(), last.bounding_box()
                check(f"{tag}: his comment paints by itself, last under the note, with the Gremlin pill and a rule pill, indented, and the waiting line is gone", f"{tag}." in last.inner_text() and last.locator(".plpill.npc").inner_text().strip() == "Gremlin" and last.locator(".rpill").count() == 1 and cb["x"] - nb["x"] >= (12 if w < 500 else 24) and page.locator("#p-notes .gwait").count() == 0)
                check(f"{tag}: she was typing in the note's comment box: her draft and the caret are still there, and the waiting line is gone", page.locator("#p-notes textarea[data-nbc]").input_value() == "half-typed draft" and page.evaluate("document.activeElement && document.activeElement.dataset && !!document.activeElement.dataset.nbc"))
                check(f"{tag}: no stray text and no sideways scroll with his comment", stray_text(page) == [] and page.evaluate("document.documentElement.scrollWidth") <= w, str(stray_text(page)))
                shot(page, f"notes-gremlin-{tag}")
                if (scheme, w) == ("light", 1280):
                    # the real path: Ada names him in a note; the stubbed model answers; his comment lands under her note
                    page.fill("#nbNote", "Gremlin, SYNTH-T-REPLY what is rule 402.1?")
                    page.click('#p-notes [data-nb="note"]')
                    mine = page.locator("#p-notes .nnote", has_text="SYNTH-T-REPLY what is rule")
                    mine.first.wait_for(timeout=10000)
                    page.wait_for_function("(() => { const n = [...document.querySelectorAll('#p-notes .nnote')].find(n => n.textContent.includes('SYNTH-T-REPLY what is rule')); return !!n && n.querySelectorAll('.ncomment .plpill.npc').length === 1 && !n.querySelector('.gwait'); })()", timeout=20000)
                    mine = page.locator("#p-notes .nnote", has_text="SYNTH-T-REPLY what is rule")
                    check(f"{tag}: the real path: her note naming him gets his answer under it, no waiting line left", "dragons" in mine.locator(".ncomment").inner_text() and mine.locator(".ncomment .plpill.npc").inner_text().strip() == "Gremlin")
                    shot(page, f"notes-gremlin-real-{tag}")
            check(f"{tag}: no console errors", not errors, str(errors)); c.close()
    # a game with no notes yet: a signed-in player sees the composer and an empty slot (no sentence), and the tab has no count; a visitor sees only the empty slot
    for who, ck in (("Zed", empty_cookie), ("visitor", None)):
        for scheme, w, h in (("light", 390, 844), ("dark", 1280, 900)):
            tag = f"empty-{who}-{w}-{scheme}"
            c, page, errors = new_page(b, w, h, scheme, ck, slug="empty")
            away_chat(page)
            page.click("#tab-notes"); page.wait_for_selector("#p-notes .npage"); page.wait_for_timeout(300)
            tab = page.locator("#tab-notes")
            check(f"{tag}: no notes: the tab has no count, one empty slot is drawn, no note and no text of its own", " ".join(tab.inner_text().split()) == "Notes" and page.locator("#p-notes .nempty").count() == 1 and page.locator("#p-notes .nnote").count() == 0 and page.locator("#p-notes .nempty").inner_text().strip() == "" and stray_text(page) == [], str(stray_text(page)))
            check(f"{tag}: " + ("the composer is there (Zed can post)" if who == "Zed" else "no composer for a visitor"), (page.locator("#nbNote").count() == 1 and page.locator("#nbNote").is_enabled()) if who == "Zed" else page.locator("#p-notes textarea, #p-notes .nbform").count() == 0)
            sw = page.evaluate("document.documentElement.scrollWidth")
            check(f"{tag}: no sideways scroll, no console errors", sw <= w and not errors, str(errors))
            shot(page, f"notes-{tag}"); c.close()
    # a comment under a note past the first page of 30: Earlier notes shows it, the comment lands under it, and the older pages stay on screen
    c, page, errors = new_page(b, 390, 844, "light", deep_cookie, slug="deep")
    away_chat(page)
    page.click("#tab-notes"); page.wait_for_selector("#p-notes .nnote")
    check("deep: the first page is 30 notes, newest first, and the oldest is not drawn yet", page.locator("#p-notes .nnote").count() == 30 and page.locator("#p-notes .nnote", has_text="Deep note 01").count() == 0 and "35 notes" in page.locator("#tab-notes").inner_text())
    page.click('#p-notes [data-nb="more"]'); page.wait_for_function("document.querySelectorAll('#p-notes .nnote').length === 35")
    oldest = page.locator("#p-notes .nnote", has_text="Deep note 01")
    check("deep: Earlier notes draws the other five, the oldest last, and the button is gone", page.locator("#p-notes .nnote").count() == 35 and oldest.count() == 1 and page.locator("#p-notes .nnote").last.inner_text().find("Deep note 01") >= 0 and page.locator('#p-notes [data-nb="more"]').count() == 0)
    oldest.locator('[data-nb="open"]').click(); page.wait_for_selector("#p-notes textarea[data-nbc]")
    page.fill("#p-notes textarea[data-nbc]", "Eve answers the oldest.")
    page.click('#p-notes [data-nb="comment"]')
    page.wait_for_function("[...document.querySelectorAll('#p-notes .nnote')].find(n => n.textContent.includes('Deep note 01')).querySelectorAll('.ncomment').length === 1")
    page.wait_for_timeout(300)
    check("deep: the comment on the oldest note (past the first 30) is under it, and the 35 notes are still shown after the reload", "Eve answers the oldest." in page.locator("#p-notes .nnote", has_text="Deep note 01").locator(".ncomment").inner_text() and page.locator("#p-notes .nnote").count() == 35 and page.locator('#p-notes [data-nb="more"]').count() == 0)
    check("deep: no console errors", not errors, str(errors)); c.close()
    # a game with no postNote rule has no Notes tab
    c, page, errors = new_page(b, 1280, 900, "light", None, slug="mover", wait=None)
    check("mover (no rule 805): no Notes tab, and /api/notes is 404", page.locator("#tab-notes").count() == 0 and page.evaluate("fetch('/mover/api/notes').then(r => r.status)") == 404)
    c.close()
    b.close()
if failed:
    print(f"\n{len(failed)} failed"); sys.exit(1)
print("\nall ok")
