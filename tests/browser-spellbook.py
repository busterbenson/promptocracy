# The Spellbook's card controls in real Chromium (called by tests/spellbook-browser.mjs). Game "spellbound": Ana (teal, you) holds the DIY Spellbook (I2) and is its first finder; Bo (cobalt) holds nothing.
# Ana opens the book's card from her own card: First found by, Name it (once), then writes a spell (a name, its words, one effect from the menu; asked once more). Bo sees the facts and no controls.
# Usage: browser-spellbook.py <base> <screenshot dir or -> <Ana's session cookie> <Bo's session cookie> <width> <light|dark>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, bo_cookie, width, scheme = sys.argv[1:7]
host = urlparse(base).hostname
failed = []
SLUG = "spellbound"
w, h = int(width), (900 if int(width) > 500 else 844)
tag = f"{w}/{scheme}"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + f"{tag}: " + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name):
    if out != "-": page.screenshot(path=f"{out}/{name}-{w}-{scheme}.png")

def text(page, sel): return " ".join(page.inner_text(sel).split())

LUM = """(el) => {
  const rgb = (s) => (s.match(/[\\d.]+/g) || []).map(Number);
  const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  let bg = null, n = el;
  while (n && !bg) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) bg = c; n = n.parentElement; }
  const fg = rgb(getComputedStyle(el).color), a = lum(fg), b = lum(bg || [255, 255, 255]);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}"""

with sync_playwright() as p:
    b = launch(p)
    def ctx(ck):
        c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
        c.add_cookies([{"name": "s", "value": ck, "domain": host, "path": "/" + SLUG}])
        return c
    c = ctx(cookie)
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_timeout(800)
    page.locator("#pr-teal").click(); page.wait_for_selector(".mcard .hold button[data-entry]")
    page.locator(".mcard .hold button[data-entry]").click()
    page.wait_for_selector(".ipw", timeout=15000)
    card = text(page, ".ipw")
    check("the book's card shows who first found it, a Name it field and the spell form", "first found by ana" in card.lower() and page.locator("input[data-ip=name]").count() == 1 and "Write a spell" in card, card)
    check("the spell's Write button is disabled until a name, words and an effect are in", page.locator("button[data-ipgo]").is_disabled())
    shot(page, "card")
    # naming: markup is shown as text, never as elements
    page.locator("input[data-ip=name]").fill("  <i>Gus's</i> Grimoire ")
    page.locator("button[data-w=ip-name]").click()
    page.wait_for_selector("[data-ip-given]", timeout=15000)
    given = text(page, "[data-ip-given]")
    check("Name it: the name shows on the card, trimmed, as plain text (no <i> element made), and the field is gone", given == "<i>Gus's</i> Grimoire" and page.locator(".ipw i").count() == 0 and page.locator("input[data-ip=name]").count() == 0, given)
    shot(page, "named")
    # writing a spell
    page.locator("input[data-ip=sname]").fill("Hex of Stillness")
    page.locator("textarea[data-ip=stext]").fill("Let every hand be still\nfor one day.")
    check("the words counter follows what is typed (36 of 280)", page.locator("[data-ip-count]").inner_text() == "36", page.locator("[data-ip-count]").inner_text())
    check("still disabled with no effect picked", page.locator("button[data-ipgo]").is_disabled())
    page.locator(".ipopt", has_text="Can't give items").click()
    check("picking an effect from the menu enables Write the spell (4 good, 3 unpleasant listed)", page.locator("button[data-ipgo]").is_enabled() and page.locator(".ipopt").count() == 7, str(page.locator(".ipopt").count()))
    shot(page, "form")
    page.locator("button[data-ipgo]").click()
    page.wait_for_selector("button[data-w=ip-spell]")
    check("Write the spell asks once more, with no helper text (AGENTS.md rule 4)", "Write it?" in text(page, ".ipspell") and "can't be changed" not in text(page, ".ipspell") and "Once, for good" not in text(page, ".ipw")))
    page.locator("button[data-w=ip-spell]").click()
    page.wait_for_selector(".ipspell.waiting", timeout=15000)
    waiting = text(page, ".ipspell.waiting")
    check("the spell is written: the card says it waits, with its name, effect and words", "Hex of Stillness" in waiting and "Can't give items" in waiting and "Let every hand be still" in waiting and page.locator("textarea[data-ip=stext]").count() == 0, waiting)
    shot(page, "waiting")
    # touch targets and layout
    small = page.evaluate("""() => [...document.querySelectorAll('.ipw button, .ipw input[type=text], .ipw textarea, .ipopt')].filter((e) => e.offsetParent).map((e) => [e.className || e.tagName, e.getBoundingClientRect().height]).filter(([, hh]) => hh < 44)""")
    check("every control on the card is at least 44px tall", not small, str(small))
    sw = page.evaluate("document.documentElement.scrollWidth")
    check(f"no sideways scroll ({sw} <= {w})", sw <= w)
    low = page.evaluate("(f) => [...document.querySelectorAll('.ipw h3, .ipw p, .ipw dt, .ipw dd, .ipw .ipopt span, .ipw label span')].filter((e) => e.offsetParent).map((e) => [e.textContent.slice(0, 20), eval(f)(e)]).filter(([, r]) => r < 4.5)", LUM)
    check("text on the card has contrast of at least 4.5:1 in this scheme", not low, str(low))
    page.keyboard.press("Escape")
    page.locator("#tab-yours").click(); page.wait_for_selector(".yours")
    yours = text(page, ".yours")
    check("Your Stuff lists the book under its given name, with the waiting spell", "<i>Gus's</i> Grimoire (DIY Spellbook)" in yours and "Spell waiting: Hex of Stillness" in yours, yours[:300])
    shot(page, "yours")
    page.locator("#tab-history").click(); page.wait_for_timeout(500)
    check("History has the naming line (the spell stays private until the night casts it)", "named the DIY Spellbook" in text(page, "#p-history") and "Hex of Stillness" not in text(page, "#p-history"))
    check("no page errors", not errors, "; ".join(errors))
    c.close()
    # Bo holds nothing: the facts, no controls
    c2 = ctx(bo_cookie); q = c2.new_page()
    q.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    q.wait_for_selector("#scores li"); q.wait_for_timeout(800)
    q.locator("#pr-teal").click(); q.wait_for_selector(".mcard .hold button[data-entry]")
    q.locator(".mcard .hold button[data-entry]").click(); q.wait_for_selector(".ipw", timeout=15000)
    bo = text(q, ".ipw")
    check("a player who doesn't hold the book sees its name and first finder and no controls", "<i>Gus's</i> Grimoire" in bo and "first found by ana" in bo.lower() and q.locator(".ipw input, .ipw textarea, .ipw button").count() == 0, bo)
    shot(q, "bystander")
    c2.close()
    b.close()
sys.exit(1 if failed else 0)
