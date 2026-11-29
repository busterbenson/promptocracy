# Every view shows the stored cut-out (called by tests/cut-views-browser.mjs). Game "housed", day 1: Ana (teal, the viewer) at 0,0 holds a Flower; Bo at -3,-3; the House (2x2, anchor 1,1);
# Pancake awake at -2,2 and the sleeping one (resting) at -2,-1. REAL drawings; Pancake, the House and the Flower have a stored cut, the sleeping Pancake does not (the negative control: the
# API sends no `cut`/`stance` for it, so the board still cuts it in the browser). Ana's draft W1 holds two drawings (the House picture with no cut, the Pancake picture with one).
# Usage: browser-cut-views.py <base> <screenshot dir or -> <cookie> <W1> <C2 hash> <C3 hash> <S1 hash> <I1 hash> <draft cut hash> <draft uncut hash>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie, W1, HC2, HC3, HS1, HI1, HDA, HDB = sys.argv[1:11]
host = urlparse(base).hostname
failed = []
SLUG = "housed"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def shot(page, name, **kw):
    if out != "-": page.screenshot(path=f"{out}/{name}.png", **kw)

def new_page(b, w, h, scheme):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    page = c.new_page()
    errors, blobs = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    try: page.wait_for_selector("#scores li", timeout=15000)
    except Exception: print("page did not load:", errors, page.inner_text("body")[:300]); raise
    page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("polygon.top"); page.wait_for_selector("#tab-workshop"); page.wait_for_timeout(900)
    return c, page, errors

def centre(page, sel):
    bb = page.locator(sel).first.bounding_box()
    return bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2

def top(x, y): return f"polygon.top[data-x='{x}'][data-y='{y}']"

# what an <img> shows: where from, whether it is the cut class, how it fits, how big the picture itself is, whether it loaded
IMG = """(el) => { const s = getComputedStyle(el); return { src: el.getAttribute('src'), cls: el.className, fit: s.objectFit, pad: parseFloat(s.paddingLeft), bg: s.backgroundColor,
  nw: el.naturalWidth, nh: el.naturalHeight, bw: el.clientWidth, bh: el.clientHeight, ok: el.complete && el.naturalWidth > 0 }; }"""
PLATE = "(() => { const d = document.createElement('div'); d.style.background = 'var(--surface-2)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })()"

def shows_cut(page, sel, tag, what, cut=True):
    el = page.locator(sel).first
    el.wait_for(timeout=15000); el.scroll_into_view_if_needed()
    page.wait_for_function("e => e.complete && e.naturalWidth > 0", arg=el.element_handle(), timeout=15000)
    i = el.evaluate(IMG)
    if cut:
        check(f"{tag}: {what} shows the stored cut-out (src ends /cut, class cut)", i["src"].endswith("/cut") and " cut" in " " + i["cls"] + " ", str(i))
        check(f"{tag}: {what} is contained, with room round it, never cropped (object-fit {i['fit']}, padding {i['pad']:.1f}px, loaded {i['nw']}x{i['nh']})", i["fit"] == "contain" and i["pad"] > 0 and i["ok"], str(i))
    else:
        check(f"{tag}: {what} (no stored cut) shows the drawing as drawn: no /cut, no cut class", not i["src"].endswith("/cut") and "cut" not in i["cls"].split(), str(i))
    return i

with sync_playwright() as p:
    b = launch(p)
    for w, h in [(1280, 900), (390, 844)]:
      for scheme in ["light", "dark"]:
        tag = f"{w} {scheme}"
        c, page, errors = new_page(b, w, h, scheme)
        board = page.evaluate("fetch('/housed/api/board').then(r => r.json())")
        cr = {x["entry"]: x for x in board["creatures"]}
        pan, sleepy, house = cr["C2"], cr["C3"], board["structures"][0]
        check(f"{tag}: the API sends a stored cut + stance for the House and Pancake, and none for the sleeping Pancake", bool(pan["cut"]) and bool(house["cut"]) and sleepy["cut"] is None and pan["cut"]["art"] == pan["art"] + "/cut" and set(pan["cut"]["stance"]) >= {"w", "h", "cx", "cy", "rx", "top", "front"}, str((pan["cut"], sleepy["cut"])))
        # ---- the board: stored cut + stance, no blob made for them
        sel = f"g.creature image.cart-img[data-art='{pan['art']}']"
        hsel = f"g.structure-art image.sart-img[data-art='{house['art']}']"
        ssel = f"g.creature image.cart-img[data-art='{sleepy['art']}']"
        try: page.wait_for_function(f"(() => {{ const i = document.querySelector(\"{ssel}\"); return i && i.getAttribute('href').startsWith('blob:'); }})()", timeout=15000); swapped = True
        except Exception: swapped = False
        check(f"{tag}: the sleeping Pancake (no stored cut) is still cut in the browser: a blob: picture (the fallback, as before)", swapped, str(page.get_attribute(ssel, "href")))
        page.wait_for_timeout(400)
        ph, hh = page.get_attribute(sel, "href"), page.get_attribute(hsel, "href")
        check(f"{tag}: Pancake's board picture is the API's /cut address", ph == pan["cut"]["art"], str(ph))
        check(f"{tag}: the House's board picture is the API's /cut address", hh == house["cut"]["art"], str(hh))
        blobs = page.evaluate(f"[...document.querySelectorAll('image[href^=\"blob:\"]')].map(i => i.getAttribute('data-art'))")
        check(f"{tag}: no blob: picture is made for a drawing that has a stored cut (only the uncut one: {blobs})", blobs == [sleepy["art"]], str(blobs))
        g = page.evaluate(f"(() => {{ const i = document.querySelector(\"{sel}\"); return ['x','y','width','height','preserveAspectRatio'].map(a => i.getAttribute(a)); }})()")
        x, y, gw, gh = map(float, g[:4]); st = pan["cut"]["stance"]; u = gw / st["w"]
        check(f"{tag}: Pancake stands by the stored stance: floor ellipse centred on the tile centre ({x + st['cx'] * u:.2f}, {y + st['cy'] * u:.2f}), natural aspect kept ({gw / gh:.3f} vs {st['w'] / st['h']:.3f})", abs(x + st["cx"] * u) < 1 and abs(y + st["cy"] * u) < 1 and abs(gw / gh - st["w"] / st["h"]) < 0.01 and g[4] == "none", str(g))
        hg = page.evaluate(f"(() => {{ const i = document.querySelector(\"{hsel}\"); return ['x','y','width','height'].map(a => parseFloat(i.getAttribute(a))); }})()")
        hs = house["cut"]["stance"]; hu = hg[2] / hs["w"]; HH = page.evaluate("import('/js/pieces.js').then(m => m.HH)")
        check(f"{tag}: the House's floor ellipse is centred on its footprint ({hg[0] + hs['cx'] * hu:.2f}, {hg[1] + hs['cy'] * hu:.2f} vs 0, {-2 * HH:.2f}) and its picture keeps its aspect ({hg[2] / hg[3]:.3f} vs {hs['w'] / hs['h']:.3f})", abs(hg[0] + hs["cx"] * hu) < 1 and abs(hg[1] + hs["cy"] * hu + 2 * HH) < 1 and abs(hg[2] / hg[3] - hs["w"] / hs["h"]) < 0.01, str(hg))
        res = page.evaluate("(a) => Promise.all(a.map(u => fetch(u).then(r => [r.status, r.headers.get('content-type')])))", [ph, hh])
        check(f"{tag}: both stored cuts load as PNG from the Worker ({res})", all(r[0] == 200 and r[1] == "image/png" for r in res))
        corner = page.evaluate("""(u) => new Promise((ok) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); ok([...x.getImageData(0, 0, 1, 1).data, i.width, i.height]); }; i.src = u; })""", ph)
        check(f"{tag}: the stored cut has a transparent corner and the stance's size ({corner})", corner[3] == 0 and corner[4] == st["w"] and corner[5] == st["h"], str(corner))
        shot(page, f"board-{w}-{scheme}")
        # ---- the creature card: Pancake awake (cut) and asleep (no cut)
        px, py = centre(page, top(-2, 2)); page.mouse.click(px, py); page.wait_for_selector(".mcard")
        shows_cut(page, ".mcard .cart img", tag, "Pancake's card")
        i = page.locator(".mcard .cart img").first.evaluate(IMG)
        check(f"{tag}: the card keeps its plate behind the cut (--surface-2) in {scheme} and the picture's natural aspect ({i['nw']}x{i['nh']})", i["bg"] == page.evaluate(PLATE) and i["nw"] == st["w"] and i["nh"] == st["h"], str(i))
        shot(page, f"pancake-card-{w}-{scheme}")
        page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
        px, py = centre(page, top(-2, -1)); page.mouse.click(px, py); page.wait_for_selector(".mcard")
        shows_cut(page, ".mcard .cart img", tag, "the sleeping Pancake's card", cut=False)
        page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
        # ---- the Holds row: Ana's own card, her Flower (an item, cut like the rest)
        px, py = centre(page, top(0, 0)); page.mouse.click(px, py); page.wait_for_selector(".mcard .hold")
        shows_cut(page, ".mcard .hold img", tag, "the Holds row's Flower")
        shot(page, f"holds-{w}-{scheme}")
        page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
        # ---- the Workshop: the catalog card, an entry's page, a ticket with two drawings
        page.click("#tab-workshop"); page.wait_for_selector("#p-workshop .cgroup")
        shows_cut(page, "#p-workshop .ccard:has([data-entry='C2']) img.artimg", tag, "the catalog card of Pancake")
        shows_cut(page, "#p-workshop .ccard:has([data-entry='S1']) img.artimg", tag, "the catalog card of the House")
        shows_cut(page, "#p-workshop .ccard:has([data-entry='C3']) img.artimg", tag, "the catalog card of the sleeping Pancake", cut=False)
        shot(page, f"workshop-catalog-{w}-{scheme}")
        page.click("#p-workshop [data-entry='I1']"); page.wait_for_selector("#mroot .cart img")
        shows_cut(page, "#mroot .cart img", tag, "the Flower's entry page")
        page.keyboard.press("Escape")
        page.click(f"#p-workshop [data-ticket='{W1}']"); page.wait_for_selector("#mroot .wkentry .wkart img.artimg")
        shows_cut(page, "#mroot .wkart img.artimg", tag, "the ticket's shown drawing")
        th = page.locator("#mroot .wkart .artthumb").all()
        kinds = [(t.get_attribute("src").split("/")[-1] if not t.get_attribute("src").endswith("/cut") else t.get_attribute("src").split("/")[-2], t.get_attribute("src").endswith("/cut"), t.evaluate("e => e.classList.contains('cut')")) for t in th]
        check(f"{tag}: the strip shows each drawing its own way: the uncut one as drawn, the cut one by /cut ({kinds})", len(kinds) == 2 and (HDB, False, False) in kinds and (HDA, True, True) in kinds, str(kinds))
        page.locator("#mroot .wkart").first.scroll_into_view_if_needed(); shot(page, f"workshop-ticket-{w}-{scheme}")
        page.keyboard.press("Escape")
        # ---- the chat slip
        if w < 900: page.click("#chatfab")
        page.click(f"[data-c='pick'][data-n='{W1}']"); page.wait_for_selector("#chatLog .slip img.mkart")
        shows_cut(page, "#chatLog .slip img.mkart", tag, "the chat slip's drawing")
        shot(page, f"chat-slip-{w}-{scheme}")
        sw = page.evaluate("document.documentElement.scrollWidth")
        check(f"{tag}: no sideways scroll ({sw} <= {w})", sw <= w)
        check(f"{tag}: no page errors", not errors, "; ".join(errors))
        c.close()
    b.close()
sys.exit(1 if failed else 0)
