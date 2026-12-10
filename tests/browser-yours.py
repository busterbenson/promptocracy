# The Yours page in real Chromium (called by tests/yours-browser.mjs). Game "shop", day 1. Ada (teal, the viewer) has proposals: a draft of today, locked in,
# passed, failed; tickets: Draft, Proposed, Ready (price 6, she has 4 points), Building, Done. Bo has a proposal and a Ready ticket of his own that must not show.
# Checks: the account menu has "Yours" for a player, opening it shows the page with groups by state (empty ones left out), a Ready ticket's price and
# her points, a ticket row opens the ticket's card, a proposal row opens the rule's card, no helper text, no sideways scroll, no console errors,
# at 390 and 1280 in light and dark; a visitor has no account menu.
# Usage: browser-yours.py <base> <screenshot dir or -> <Ada's session cookie>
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
    if out != "-": page.screenshot(path=f"{out}/{name}.png", full_page=name.startswith("yours-") and "card" not in name)
    return f"{out}/{name}.png"

# Holds one request the page makes (window.__hold = {url, fail}) until the test calls window.__release(): the server has answered, the page has not heard yet.
# With fail, the page hears that it never reached the server. Inert until a case sets __hold.
HOLD_JS = """(() => { const f = window.fetch;
  window.fetch = async (u, o) => {
    const h = window.__hold;
    if (!h || !String(u).includes(h.url)) return f(u, o);
    window.__hold = null; window.__landed = false;
    const r = h.fail ? null : await f(u, o);
    await new Promise((res) => { window.__release = res; });
    setTimeout(() => { window.__landed = true; }, 300);   // the page has drawn what it heard by then
    if (h.fail) throw new TypeError("Failed to fetch");
    return r;
  }; })()"""

def new_page(b, w, h, scheme, ck):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_init_script(HOLD_JS)
    if ck: c.add_cookies([{"name": "s", "value": ck, "domain": host, "path": "/shop"}])
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + "/shop/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("#tab-workshop"); page.wait_for_timeout(400)
    return c, page, errors

def text(page, sel):
    return page.locator(sel).inner_text()

def close_card(page):
    page.keyboard.press("Escape"); page.wait_for_selector("#mroot", state="hidden")

with sync_playwright() as p:
    b = launch(p)
    for scheme in ("light", "dark"):
        for w, h in ((390, 844), (1280, 900)):
            tag = f"{w}-{scheme}"
            c, page, errors = new_page(b, w, h, scheme, cookie)
            if page.locator('#chatcol [data-c="min"]').count() and page.locator('#chatcol [data-c="min"]').is_visible():
                page.click('#chatcol [data-c="min"]')   # at 1280 the open chat window floats over the page's right side
            check(f"{tag}: the Your Stuff tab is always in the row for a player (Buster, 2026-12-01)", page.locator("#tab-yours").count() == 1 and text(page, "#tab-yours").startswith("Your Stuff"), text(page, "#tab-yours") if page.locator("#tab-yours").count() else "no tab")
            page.click("#me-chip")
            check(f"{tag}: the account menu has Yours", page.locator('#acct [data-yours]').count() == 1 and text(page, '#acct [data-yours]') == "Your Stuff")
            page.click('#acct [data-yours]')
            page.wait_for_selector("#p-yours .yours")
            check(f"{tag}: the Yours panel shows and the other panels are away", page.locator("#p-yours").is_visible() and not page.locator("#p-summary").is_visible() and page.locator("#tab-yours[aria-selected=true]").count() == 1)
            body = text(page, "#p-yours")
            heads = [x.strip() for x in page.locator("#p-yours h2").all_inner_texts()]
            check(f"{tag}: the groups are Proposals (Draft, Locked, Passed, In the rules, Failed) then Tickets (Draft, Proposed, Ready, Building, Done); empty groups are left out",
                  heads == ["Proposals", "Draft", "Locked", "Passed", "In the rules", "Failed", "Tickets", "Draft", "Proposed", "Ready", "Building", "Done"], str(heads))
            check(f"{tag}: only Ada's own rows (Bo's proposal and ticket are not there)", "Bos" not in body and "Eras end sooner" in body and "A bell for the dead" in body)
            ready = text(page, '#p-yours section[aria-label="Ready"]')
            check(f"{tag}: the Ready ticket shows its price and her points", "6 points" in ready and "You have 4 points" in ready, ready)
            check(f"{tag}: no points line on a ticket that is not Ready", "You have" not in text(page, '#p-yours section[aria-label="Proposed"]'))
            # the "Email me game updates" switch: on by default, a 44px target, flips either way and keeps it after a reload
            box = page.locator('#p-yours input[data-emails]')
            check(f"{tag}: the switch 'Email me game updates' is first on the page and on by default", box.count() == 1 and box.is_checked() and text(page, "#p-yours .yemail").strip() == "Email me game updates" and page.evaluate("document.querySelector('#p-yours .yours').firstElementChild.className") == "yemail")
            # The page draws Your Stuff again whenever a read of it lands (the tab, the account menu opens it AND reads it, a refresh): CI saw the switch taken off
            # the page under the test (12-08 a bounding box of None; 12-10 the offline error gone), and a player would too. The cases here hold those reads on purpose.
            def back_to_yours(hold=None):
                page.click("#tab-summary")
                if hold: page.evaluate("(u) => { window.__hold = { url: u }; }", hold)
                page.click("#tab-yours"); page.wait_for_selector("#p-yours .yours")
            page.evaluate("document.querySelector('#p-yours .emsw').__mark = 1")
            back_to_yours(); page.wait_for_timeout(600)   # the tab's read of Your Stuff lands with nothing new
            check(f"{tag}: a read with nothing new leaves the page as it is (the switch is the same element, not drawn again)", page.evaluate("document.querySelector('#p-yours .emsw').__mark === 1"))
            bb = page.locator('#p-yours .emsw').bounding_box()
            check(f"{tag}: the switch row is a touch target of at least 44px", bb and bb["height"] >= 44, str(bb))
            shot(page, f"yours-switch-on-{tag}")
            page.click('#p-yours .emsw')
            page.wait_for_function("document.querySelector('#p-yours input[data-emails]').disabled === false")
            check(f"{tag}: pressing it turns it off", not box.is_checked() and page.locator("#yemail-msg").is_hidden())
            shot(page, f"yours-switch-off-{tag}")
            page.reload(wait_until="domcontentloaded"); page.wait_for_selector("#tab-yours"); page.click("#tab-yours"); page.wait_for_selector("#p-yours .yours")
            check(f"{tag}: it is still off after a reload (saved on the server)", not page.locator('#p-yours input[data-emails]').is_checked())
            page.click('#p-yours .emsw')
            page.wait_for_function("document.querySelector('#p-yours input[data-emails]').disabled === false")
            page.reload(wait_until="domcontentloaded"); page.wait_for_selector("#tab-yours"); page.click("#tab-yours"); page.wait_for_selector("#p-yours .yours")
            check(f"{tag}: and back on after another press and a reload", page.locator('#p-yours input[data-emails]').is_checked())
            # Codex P2 (12-04): a save that never reaches the server (offline) puts the switch back, re-enables it and says so
            page.route("**/api/me/emails", lambda route: route.abort())
            page.click('#p-yours .emsw')
            page.wait_for_function("document.querySelector('#p-yours input[data-emails]').disabled === false", timeout=5000)
            check(f"{tag}: offline, the switch goes back to on, is usable again and shows the error",
                  page.locator('#p-yours input[data-emails]').is_checked() and not page.locator("#yemail-msg").is_hidden() and "Could not save" in text(page, "#yemail-msg"))
            page.unroute("**/api/me/emails")
            errors[:] = [e for e in errors if "net::ERR_FAILED" not in e]   # the request this case aborted on purpose, nothing else
            # a read asked before a press comes back after it: the press stands (the server already had the old value when it answered)
            back_to_yours("/api/me/items")
            page.click('#p-yours .emsw')
            page.wait_for_function("document.querySelector('#p-yours input[data-emails]').disabled === false")
            page.evaluate("window.__release()"); page.wait_for_function("window.__landed === true")
            check(f"{tag}: a read asked before the press lands after it: the switch stays off", not page.locator('#p-yours input[data-emails]').is_checked())
            page.reload(wait_until="domcontentloaded"); page.wait_for_selector("#tab-yours"); page.click("#tab-yours"); page.wait_for_selector("#p-yours .yours")
            check(f"{tag}: and off is what the server has", not page.locator('#p-yours input[data-emails]').is_checked())
            page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0"); page.wait_for_timeout(400)   # the page's own first reads are in
            # a save that is out while the page is drawn again: still saving (no second press), and when it fails the switch goes back and says so
            page.evaluate("window.__hold = { url: '/api/me/emails', fail: true }")
            page.click('#p-yours .emsw')
            back_to_yours()
            check(f"{tag}: drawn again while the save is out, the switch is on (the press) and still disabled", page.locator('#p-yours input[data-emails]').is_checked() and page.locator('#p-yours input[data-emails]').is_disabled())
            page.evaluate("window.__release()"); page.wait_for_function("window.__landed === true")
            check(f"{tag}: the save drawn over fails: the switch goes back to off, is usable again and shows the error",
                  not page.locator('#p-yours input[data-emails]').is_checked() and page.locator('#p-yours input[data-emails]').is_enabled() and page.locator("#yemail-msg").is_visible() and "Could not save" in text(page, "#yemail-msg"))
            page.click('#p-yours .emsw')
            page.wait_for_function("document.querySelector('#p-yours input[data-emails]').disabled === false")
            check(f"{tag}: pressed again it saves: on, and the error is gone", page.locator('#p-yours input[data-emails]').is_checked() and page.locator("#yemail-msg").is_hidden())
            sw = page.evaluate("document.documentElement.scrollWidth")
            check(f"{tag}: no sideways scroll (scrollWidth {sw} <= {w})", sw <= w)
            shot(page, f"yours-{tag}")
            # a ticket row opens the ticket's card
            page.click('#p-yours [data-ticket]:has-text("A bell for the dead")')
            page.wait_for_selector("#mroot .mcard")
            page.wait_for_function("document.querySelector('#mroot .mcard').innerText.includes('A bell for the dead')")   # the card reads the ticket first
            card = text(page, "#mroot .mcard")
            check(f"{tag}: a ticket row opens its card (title and price)", "A bell for the dead" in card and "6 points" in card, card[:200])
            shot(page, f"yours-ticket-card-{tag}")
            close_card(page)
            check(f"{tag}: closing the card leaves Yours showing", page.locator("#p-yours .yours").is_visible())
            # a proposal row opens the rule's card
            page.click('#p-yours [data-seecard]:has-text("Eras end sooner")')
            page.wait_for_selector("#mroot .mcard")
            card = text(page, "#mroot .mcard")
            check(f"{tag}: a proposal row opens the card of the rule it changes (402)", "402" in card and "Era" in card, card[:200])
            shot(page, f"yours-proposal-card-{tag}")
            close_card(page)
            # an enacted new rule opens the rule under its new number (204), not its P-number
            page.click('#p-yours [data-seecard]:has-text("Connect an AI")')
            page.wait_for_selector("#mroot .mcard")
            card = text(page, "#mroot .mcard")
            check(f"{tag}: an enacted new rule's row opens that rule's card (204)", "204" in card and "AI" in card, card[:200])
            close_card(page)
            # the draft has no card, so no button
            check(f"{tag}: today's draft is listed and has no card to open", page.locator('#p-yours section[aria-label="Draft"] [data-seecard]').count() == 0 and "Shorter Eras" in body)
            # leaving it: another tab, and the Yours tab goes out of the row
            page.click("#tab-summary")
            check(f"{tag}: going to the Summary keeps Your Stuff in the tab row and shows the Summary", page.locator("#tab-yours").count() == 1 and page.locator("#p-summary").is_visible() and not page.locator("#p-yours").is_visible())
            page.click("#tab-yours"); page.wait_for_selector("#p-yours .yours")
            check(f"{tag}: the Your Stuff tab opens the page by itself (not only from the account menu)", page.locator("#p-yours .yours").is_visible() and page.locator("#tab-yours[aria-selected=true]").count() == 1)
            page.click("#tab-summary")
            check(f"{tag}: no console errors", not errors, str(errors)); c.close()
    # a visitor: no account menu, so no Yours
    c, page, errors = new_page(b, 390, 844, "light", None)
    check("visitor: no account menu and no Yours", page.locator("#me-chip").count() == 0 and page.locator("[data-yours]").count() == 0)
    c.close()
    b.close()
if failed:
    print(f"\n{len(failed)} failed"); sys.exit(1)
print("\nall ok")
