# The 3D board in real Chromium (called by tests/board3d-browser.mjs). Game "stacked", day 1: Ana (teal, you) on Grass at 0,0; Bo (cobalt) on Grass at 2,-1; a 4x4 House at -4,-4 (tiles -4..-1);
# a Pancake on Grass at 1,2; a Flower (1x1, not a building) on Grass at 2,2. WebGL runs on SwiftShader (headless, no GPU).
# Usage: browser-board3d.py <base> <screenshot dir or -> <cookie>
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from browser_launch import launch

base, out, cookie = sys.argv[1:4]
host = urlparse(base).hostname
failed = []
SLUG = "stacked"
GL_ARGS = ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
NO_GL = "const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/i.test(String(t)) ? null : g.call(this, t, ...a); };"

def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  -> {detail}" if detail and not ok else ""))
    if not ok: failed.append(name)

def new_page(b, w, h, scheme, dsf=1, init=None, scripts=()):
    c = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=dsf, color_scheme=scheme, has_touch=w < 500)
    c.add_cookies([{"name": "s", "value": cookie, "domain": host, "path": "/" + SLUG}])
    for s in scripts: c.add_init_script(s)
    page = c.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "401" not in m.text else None)
    page.requests = []
    page.on("request", lambda r: page.requests.append(r.url))
    load(page)
    return c, page, errors

def load(page):
    page.goto(base + f"/{SLUG}/", wait_until="domcontentloaded")
    page.wait_for_selector("#scores li"); page.wait_for_function("document.getElementById('rules').textContent.indexOf('Loading') < 0")
    page.wait_for_selector("polygon.top, canvas.board3d"); page.wait_for_timeout(700)
    mn = page.locator('#chatcol [data-c="min"]')
    if mn.count() and mn.is_visible(): mn.click(); page.wait_for_timeout(300)   # the Gremlin column opens over the board's corner controls at 1280

def fetched3d(u): return "/three." in u or u.endswith("/board3d.js")   # board3d-scene.js is the small pure mapping board.js imports at once; the renderer and three.js come on first use
def toggle(page): return page.locator('.board-ctl [data-ctl="3d"]')
def settled(page):
    # every picture the scene wants has arrived and a frame has been drawn since
    page.wait_for_function("window.__board.three && window.__board.three.stats().wanted > 0 && window.__board.three.stats().billboards === window.__board.three.stats().wanted", timeout=20000)
    page.evaluate("window.__board.three.flush()"); page.wait_for_timeout(250)
def go3d(page):
    if toggle(page).get_attribute("aria-pressed") != "true": toggle(page).click()
    page.wait_for_selector(".board-wrap > canvas.board3d"); settled(page)
def go2d(page):
    if toggle(page).get_attribute("aria-pressed") == "true": toggle(page).click()
    page.wait_for_function("window.__board.mode === 'svg'"); page.wait_for_selector("polygon.top"); page.wait_for_timeout(300)
def shot(page, name):
    if out == "-": return
    page.locator("#board-wrap").screenshot(path=f"{out}/{name}-board.png")
    page.screenshot(path=f"{out}/{name}-page.png")
def text(page, sel): return " ".join(page.inner_text(sel).split())
def card(page):
    return (page.get_attribute(".mcard", "aria-label"), text(page, ".mcard h2"))
def shut(page):
    page.keyboard.press("Escape"); page.wait_for_selector(".mcard", state="detached")
def tap2d(page, x, y):
    bb = page.locator(f"polygon.top[data-x='{x}'][data-y='{y}']").first.bounding_box()
    page.mouse.click(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
def tap3d(page, x, y):
    p = page.evaluate(f"window.__board.screenPos({x}, {y})")
    page.mouse.click(p["x"], p["y"])
def is_hidden(page, sel): return page.evaluate(f"(() => {{ const e = document.querySelector({sel!r}); return !e || getComputedStyle(e).display === 'none'; }})()")

with sync_playwright() as p:
    b = launch(p, args=GL_ARGS)

    # ---- 1280 light: the toggle, the switch, what is in the scene, taps, camera
    c, page, errors = new_page(b, 1280, 900, "light")
    check("the toggle is there, named, and off by default", toggle(page).count() == 1 and toggle(page).get_attribute("aria-pressed") == "false" and toggle(page).get_attribute("aria-label") == "3D view" and text(page, '.board-ctl [data-ctl="3d"]') == "3D")
    check("the You button is still first in the controls (a reader meets it first)", text(page, ".board-ctl").startswith("You"))
    check("off: the SVG board is up, no canvas, and the 3D code was never fetched", page.locator(".board-wrap > canvas").count() == 0 and not is_hidden(page, ".board-wrap > svg") and not any(fetched3d(u) for u in page.requests), str([u for u in page.requests if fetched3d(u)]))
    check("the board says which renderer it is (svg)", page.get_attribute("#board-wrap", "data-renderer") == "svg")
    shot(page, "0-2d-1280-light")
    toggle(page).click()
    try: page.wait_for_selector(".board-wrap > canvas.board3d", timeout=15000)
    except Exception:
        print("DEBUG errors:", errors[:5], [u for u in page.requests if fetched3d(u)]); raise
    settled(page)
    check("on: a canvas is drawn and the SVG is hidden", page.locator(".board-wrap > canvas.board3d").is_visible() and is_hidden(page, ".board-wrap > svg"))
    check("on: pressed, and the board says webgl", toggle(page).get_attribute("aria-pressed") == "true" and page.get_attribute("#board-wrap", "data-renderer") == "webgl" and page.evaluate("window.__board.mode") == "webgl")
    st = page.evaluate("window.__board.three.stats()")
    check("the scene has a picture for each thing: House, Flower plate, 2 Pancakes, Ana, Bo (6), on 64 tiles", st["wanted"] == 6 and st["billboards"] == 6 and st["tiles"] == 64, str(st))
    page.wait_for_function("window.__board.three.stats().tileArts === 1", timeout=10000)
    check("a tile entry's drawing is on its blocks' tops", page.evaluate("window.__board.three.stats().tileArts") == 1)
    page.wait_for_function("window.__board.three.stats().hrefs.some(h => h.startsWith('blob:'))", timeout=15000)
    st = page.evaluate("window.__board.three.stats()")
    check("the drawing with no stored cut is cut in the browser and the 3D view stands up the cut one (a blob: picture), the stored cuts are used as served", sum(h.startswith("blob:") for h in st["hrefs"]) == 1 and sum(h.endswith("/cut") for h in st["hrefs"]) == 2, str(st["hrefs"]))
    settled(page)
    check("the choice is remembered in localStorage", page.evaluate("localStorage.getItem('promptocracy.board3d')") == "1")
    px = page.evaluate("""(() => { window.__board.three.flush(); const cv = document.querySelector('canvas.board3d'), g = document.createElement('canvas'); g.width = 64; g.height = 64; const x = g.getContext('2d'); x.drawImage(cv, 0, 0, 64, 64); const d = x.getImageData(0, 0, 64, 64).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 5) + ',' + (d[i+1] >> 5) + ',' + (d[i+2] >> 5)); return seen.size; })()""")
    check("the canvas is not blank (more than a few colours in it)", px > 6, str(px))
    shot(page, "1-3d-1280-light")
    # nothing is drawn while nothing changes
    f0 = page.evaluate("window.__board.three.stats().frames"); page.wait_for_timeout(1200); f1 = page.evaluate("window.__board.three.stats().frames")
    check("rendering is on demand: no frames in 1.2 s of nothing happening", f1 == f0, f"{f0} -> {f1}")

    # hovering a tile shows its name in the corner, as in 2D
    hp = page.evaluate("window.__board.screenPos(1, 2)"); page.mouse.move(hp["x"], hp["y"]); page.wait_for_selector(".board-wrap .tip:not([hidden])", timeout=3000)
    check("hovering the Pancake's tile shows its name in the board's corner tip", "Pancake" in text(page, ".board-wrap .tip"), text(page, ".board-wrap .tip"))
    page.mouse.move(5, 5); page.wait_for_selector(".board-wrap .tip", state="hidden", timeout=3000)

    # taps: the same tile opens the same card as in 2D
    spots = {"Grass alone": (3, 3), "the Pancake": (1, 2), "Ana": (0, 0), "Bo": (2, -1), "the Flower": (2, 2), "the House": (-2, -2)}
    got3 = {}
    for name, (x, y) in spots.items():
        tap3d(page, x, y)
        try: page.wait_for_selector(".mcard", timeout=4000); got3[name] = card(page); shut(page)
        except Exception: got3[name] = None
    shot(page, "2-3d-after-taps-1280-light")
    go2d(page)
    got2 = {}
    for name, (x, y) in spots.items():
        tap2d(page, x, y)
        try: page.wait_for_selector(".mcard", timeout=4000); got2[name] = card(page); shut(page)
        except Exception: got2[name] = None
    for name in spots:
        a, bb = got3[name], got2[name]
        # a footprint tile of the House may be a different one in 3D (where the picture was touched): same House card either way (its label is the structure's)
        check(f"a tap on {name} opens the same card in 3D as in 2D ({bb})", a is not None and a == bb, f"3D {a} vs 2D {bb}")
    check("the House card is the House (not a tile)", got3["the House"] and got3["the House"][1] == "House" and got2["the House"][1] == "House")

    # a tap on a tile you may move to picks it in 3D and the pick is still there in 2D
    go3d(page)
    tap3d(page, 1, 0); page.wait_for_timeout(300)
    mv3 = text(page, "#movebar")
    go2d(page)
    check("a move-to tap in 3D is a pending move, kept when switching back (the same tile is outlined in 2D)", page.locator("polygon.selected").count() == 1 and text(page, "#movebar") == mv3 and mv3 != "", f"{mv3!r} / {text(page, '#movebar')!r}")
    tap2d(page, 1, 0); page.wait_for_timeout(200)

    # You centres, and the target carries over to 2D
    go3d(page)
    page.locator('.board-ctl [data-ctl="in"]').click(); page.locator('.board-ctl [data-ctl="in"]').click()
    page.locator('.board-ctl [data-ctl="me"]').click(); page.wait_for_timeout(200)
    v = page.evaluate("window.__board.three.getView()")
    check("You centres the 3D view on Ana's tile (0.5, 0.5)", abs(v["x"] - 0.5) < 0.05 and abs(v["y"] - 0.5) < 0.05, str(v))
    go2d(page)
    ok = page.evaluate("""(() => { const s = document.querySelector('.board-wrap > svg').getBoundingClientRect(), t = document.querySelector("polygon.top[data-x='0'][data-y='0']").getBoundingClientRect(); return Math.hypot(t.x + t.width / 2 - (s.x + s.width / 2), t.y + t.height / 2 - (s.y + s.height / 2)); })()""")
    check("and back in 2D the view is still on Ana's tile (the target carries over)", ok < 40, str(ok))

    # camera: drag orbits, tilt is clamped above the board, wheel + ctrl zooms, a plain wheel does not
    go3d(page)
    bb = page.locator("canvas.board3d").bounding_box(); cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
    pose0 = page.evaluate("window.__board.three.pose()")
    page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 120, cy - 40, steps=6); page.mouse.up(); page.wait_for_timeout(150)
    pose1 = page.evaluate("window.__board.three.pose()")
    check("dragging orbits the camera (it turned and tilted)", abs(pose1["az"] - pose0["az"]) > 0.3 and pose1["el"] != pose0["el"], f"{pose0} -> {pose1}")
    top, bot = bb["y"] + 8, bb["y"] + bb["height"] - 8   # a whole drag, edge to edge inside the canvas, is more than the whole range
    page.mouse.move(cx, bot); page.mouse.down(); page.mouse.move(cx, top, steps=10); page.mouse.up(); page.wait_for_timeout(100)
    lo = page.evaluate("window.__board.three.pose().el")
    page.mouse.move(cx, top); page.mouse.down(); page.mouse.move(cx, bot, steps=10); page.mouse.up(); page.wait_for_timeout(100)
    hi = page.evaluate("window.__board.three.pose().el")
    check("tilt is clamped: never under the board (above 0) and never past straight down", 0.1 < lo < 0.3 and 1.2 < hi < 1.5708, f"lo {lo} hi {hi}")
    w0 = page.evaluate("window.__board.three.pose().w")
    page.mouse.move(cx, cy); page.evaluate("window.scrollTo(0, 0)")
    page.keyboard.down("Control"); page.mouse.wheel(0, -200); page.keyboard.up("Control"); page.wait_for_timeout(150)
    w1 = page.evaluate("window.__board.three.pose().w")
    check("Ctrl + wheel zooms in", w1 < w0, f"{w0} -> {w1}")
    for _ in range(40): page.locator('.board-ctl [data-ctl="in"]').click()
    wmin = page.evaluate("window.__board.three.pose().w")
    for _ in range(60): page.locator('.board-ctl [data-ctl="out"]').click()
    wmax = page.evaluate("window.__board.three.pose().w")
    check("zoom is clamped both ways", 5 < wmin < 6 and 30 < wmax < 40, f"{wmin} .. {wmax}")
    check("no page errors in the whole run (1280 light)", not errors, str(errors[:3]))

    # reload: the setting survives, and the page comes back in 3D
    page.reload(wait_until="domcontentloaded"); page.wait_for_selector("#scores li"); page.wait_for_selector("canvas.board3d", timeout=20000); settled(page)
    check("after a reload the 3D view is still on", toggle(page).get_attribute("aria-pressed") == "true" and is_hidden(page, ".board-wrap > svg") and page.locator("canvas.board3d").count() == 1)
    shot(page, "4-3d-after-reload-1280-light")
    toggle(page).click(); page.wait_for_function("window.__board.mode === 'svg'")
    check("turning it off again clears the setting and brings the SVG back (no canvas left)", page.evaluate("localStorage.getItem('promptocracy.board3d')") == "0" and page.locator("canvas.board3d").count() == 0 and not is_hidden(page, ".board-wrap > svg"))
    page.reload(wait_until="domcontentloaded"); page.wait_for_selector("polygon.top"); page.wait_for_timeout(500)
    check("and after a reload it stays 2D", page.locator("canvas.board3d").count() == 0 and toggle(page).get_attribute("aria-pressed") == "false")
    c.close()

    # ---- screenshots: 1280 and 390, light and dark, of the same fixture
    for w, h in [(1280, 900), (390, 844)]:
        for scheme in ["light", "dark"]:
            c, page, errors = new_page(b, w, h, scheme)
            go3d(page)
            tag = f"{w}-{scheme}"
            check(f"{tag}: no sideways scroll of the page", page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"))
            check(f"{tag}: the controls sit inside the board, 3D, You, -, +", page.evaluate("""(() => { const r = document.querySelector('#board-wrap').getBoundingClientRect(); return [...document.querySelectorAll('.board-ctl button')].every(b => { const q = b.getBoundingClientRect(); return q.left >= r.left && q.right <= r.right && q.top >= r.top && q.bottom <= r.bottom; }); })()"""))
            shot(page, f"5-3d-{tag}")
            # a lower, turned view too
            page.evaluate("(() => { const v = window.__board.three; v.setView({ x: 0.5, y: 0.5, w: v.getView().w }); })()")
            bb = page.locator("canvas.board3d").bounding_box(); cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
            page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 110, cy - 90, steps=8); page.mouse.up(); page.wait_for_timeout(200); page.evaluate("window.__board.three.flush()")
            shot(page, f"6-3d-turned-{tag}")
            check(f"{tag}: no page errors", not errors, str(errors[:3]))
            c.close()

    # ---- the pixel ratio is capped at 2, whatever the screen
    c, page, errors = new_page(b, 390, 844, "light", dsf=3)
    go3d(page)
    s = page.evaluate("(() => { const cv = document.querySelector('canvas.board3d'); return [cv.width, cv.clientWidth]; })()")
    check("a 3x screen draws at 2x (the canvas has at most 2 pixels per CSS pixel)", s[0] <= 2 * s[1] + 1 and s[0] >= s[1], str(s))
    c.close()

    # ---- the browser takes the GL context away: back to the 2D board, nothing thrown
    c, page, errors = new_page(b, 1280, 900, "light")
    go3d(page)
    page.evaluate("document.querySelector('canvas.board3d').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
    page.wait_for_function("window.__board.mode === 'svg'", timeout=5000)
    check("a lost GL context puts the 2D board back (SVG shown, no canvas, toggle off), and a tap on a tile still works", page.locator("canvas.board3d").count() == 0 and not is_hidden(page, ".board-wrap > svg") and toggle(page).get_attribute("aria-pressed") == "false")
    tap2d(page, 2, -1); page.wait_for_selector(".mcard"); check("after it, 2D taps open cards as before", card(page)[1] == "Bo"); shut(page)
    check("no page errors after a lost context", not [e for e in errors if "WebGL" not in e and "context" not in e.lower()], str(errors[:3]))
    c.close()

    # ---- a picture that arrives after the scene was rebuilt is drawn once, by the newest build only (several rebuilds while the tile drawing is still loading)
    c, page, errors = new_page(b, 1280, 900, "light")
    def slow(route):
        if route.request.resource_type == "image": page.wait_for_timeout(1500)
        route.continue_()
    page.route("**/*", slow)
    toggle(page).click(); page.wait_for_selector(".board-wrap > canvas.board3d")
    for _ in range(3): page.evaluate("window.__board.three.setReach([])")
    settled(page); page.wait_for_timeout(1800); page.evaluate("window.__board.three.flush()")
    check("rebuilds while a tile drawing loads leave exactly one copy of it (no stale build adds its own)", page.evaluate("window.__board.three.stats().tileArts") == 1, str(page.evaluate("window.__board.three.stats().tileArts")))
    c.close()

    # ---- WebGL passes the toggle's check but the view's own context fails: no blank canvas is left over the 2D board
    ONE_GL = "(() => { const g = HTMLCanvasElement.prototype.getContext; let n = 0; HTMLCanvasElement.prototype.getContext = function (t, ...a) { if (/webgl/i.test(String(t)) && n++ > 0) return null; return g.call(this, t, ...a); }; })();"
    c, page, errors = new_page(b, 1280, 900, "light", scripts=[ONE_GL])
    toggle(page).click(); page.wait_for_function("document.querySelector('.board-ctl [data-ctl=\"3d\"]').getAttribute('aria-pressed') === 'false'", timeout=10000); page.wait_for_timeout(300)
    check("a failed 3D start leaves no canvas, the SVG board shown and the toggle off", page.locator("canvas.board3d").count() == 0 and not is_hidden(page, ".board-wrap > svg") and page.evaluate("window.__board.mode") == "svg", str(page.locator("canvas.board3d").count()))
    tap2d(page, 2, -1); page.wait_for_selector(".mcard"); check("and a tap on a tile still opens its card", card(page)[1] == "Bo"); shut(page)
    c.close()

    # ---- no WebGL: no toggle, whatever was remembered
    c, page, errors = new_page(b, 1280, 900, "light", scripts=[NO_GL, "try { localStorage.setItem('promptocracy.board3d', '1'); } catch (e) {}"])
    check("with WebGL unavailable there is no 3D toggle, the SVG board is up even though 3D was remembered", toggle(page).count() == 0 and page.locator("canvas.board3d").count() == 0 and page.locator("polygon.top").count() > 0 and page.locator('.board-ctl [data-ctl="me"]').count() == 1)
    check("and no 3D code was fetched", not any(fetched3d(u) for u in page.requests))
    check("no page errors without WebGL", not errors, str(errors[:3]))
    c.close()

    # ---- blocked storage: the toggle works for the page's life and nothing throws
    c, page, errors = new_page(b, 1280, 900, "light", scripts=["Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });"])
    go3d(page)
    check("with storage blocked the toggle still works and nothing throws", page.locator("canvas.board3d").count() == 1 and not errors, str(errors[:3]))
    c.close()
    b.close()

print("FAILED: " + ", ".join(failed) if failed else "all passed")
sys.exit(1 if failed else 0)
