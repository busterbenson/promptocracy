# One way to start Chromium for every browser test. The pages load Google Fonts from a <link rel="stylesheet"> in <head> (public/board.html,
# src/lib/pages.ts FONTS). A stylesheet in <head> holds back DOMContentLoaded, so when fonts.googleapis.com stalls, `page.goto(...,
# wait_until="domcontentloaded")` waits on a third party and fails at 30 s with a timeout while the Worker is healthy (seen in chat, tiles and
# propose-bar runs, each green on rerun). Some checks do measure text in the real fonts (browser-chat.py: a long option wraps onto more lines than a
# short one), so the fonts are kept, not blanked. Every context started from this browser answers the two font hosts itself: the first time a URL
# is seen it is fetched from the real host with a short limit and written to a cache dir; after that it is served from disk (no network at all);
# if the fetch fails or stalls the answer is an empty file at once, so the page falls back to system fonts and never waits on the third party.
# Every OTHER http(s) host is answered here too (a 204 and a line in EXTERNAL, printed by BROWSER_LOG_EXTERNAL=1): a browser test never waits on, or fails
# from, a network it has no business on ("Failed to load resource: net::ERR_TIMED_OUT" in a console-errors check was that: the page's own stylesheet on a slow host).
# A Playwright call that times out (or fails) saves what every open page looked like, and its HTML, before the error goes up: the run's browser tests had no
# picture of a failure except browser-chat.py's per-check one (propose-bar:242, ticket-hold:96 and give-item:56 each timed out on CI with nothing but a selector).
# The files go to BROWSER_FAIL_SHOTS, else CHAT_FAIL_SHOTS (CI uploads that folder on a failed shard), else a fresh temp folder; each is named in a `FAILSHOT` line.
# Use `launch(p)` where a test used `p.chromium.launch()`.
import hashlib, os, re, tempfile, time
from urllib.parse import urlparse

FONT_HOSTS = ("fonts.googleapis.com", "fonts.gstatic.com")
FETCH_LIMIT_MS = 8000
CACHE = os.path.join(tempfile.gettempdir(), "promptocracy-test-fonts")
DEAD = set()   # font URLs that failed to fetch in this process

def _font_route(route):
    url = route.request.url
    path = os.path.join(CACHE, hashlib.sha1(url.encode()).hexdigest())
    try:
        with open(path + ".body", "rb") as f, open(path + ".type") as t:
            return route.fulfill(status=200, content_type=t.read(), body=f.read(), headers={"access-control-allow-origin": "*"})
    except OSError:
        pass
    if url in DEAD: return route.fulfill(status=200, content_type="text/css" if "googleapis" in url else "font/woff2", body="", headers={"access-control-allow-origin": "*"})
    try:
        r = route.fetch(timeout=FETCH_LIMIT_MS)
        if r.status == 200:
            os.makedirs(CACHE, exist_ok=True)
            ctype = r.headers.get("content-type", "application/octet-stream")
            # concurrent suites share the cache: each writer uses its own temp file, and the body lands last (a reader needs both files)
            for ext, data in ((".type", ctype.encode()), (".body", r.body())):
                fd, tmp = tempfile.mkstemp(dir=CACHE)
                with os.fdopen(fd, "wb") as f: f.write(data)
                os.replace(tmp, path + ext)
        return route.fulfill(response=r)
    except Exception:
        DEAD.add(url)   # this process does not wait the limit again for a URL that just failed
        return route.fulfill(status=200, content_type="text/css" if "googleapis" in url else "font/woff2", body="", headers={"access-control-allow-origin": "*"})

LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0")
EXTERNAL = []   # every http(s) URL a page asked of a host that is not this machine (BROWSER_LOG_EXTERNAL=1 prints each as it is asked)

def _host(url): return urlparse(url).hostname or ""

def _is_external(url): return url.startswith(("http://", "https://")) and _host(url) not in LOCAL_HOSTS

def _external_route(route):
    url = route.request.url
    EXTERNAL.append(url)
    if os.environ.get("BROWSER_LOG_EXTERNAL"): print("EXTERNAL " + url, flush=True)
    if _host(url) not in FONT_HOSTS: return route.fulfill(status=204, body="")
    _quiet[0] += 1   # a font fetch that times out is answered with an empty file below, it is not a test failure to photograph
    try: return _font_route(route)
    finally: _quiet[0] -= 1

CONTEXTS = []   # every context this process made, so a failure can photograph all the pages still open
FAIL_DIR = [None]
_shooting = [False]
_quiet = [0]
_last = [0.0]

def _fail_dir():
    if FAIL_DIR[0] is None:
        FAIL_DIR[0] = os.environ.get("BROWSER_FAIL_SHOTS") or os.environ.get("CHAT_FAIL_SHOTS") or tempfile.mkdtemp(prefix="browser-fail-")
        os.makedirs(FAIL_DIR[0], exist_ok=True)
    return FAIL_DIR[0]

def save_failure(why=""):
    """Screenshot (and HTML) of every page still open. Never raises: a failure's picture must not hide the failure."""
    if _shooting[0] or time.time() - _last[0] < 3: return   # one failure surfaces through more than one layer of the client: one set of pictures
    _shooting[0] = True; _last[0] = time.time()
    try:
        d = _fail_dir()
        stem = re.sub(r"[^A-Za-z0-9]+", "-", os.path.basename(__import__("sys").argv[0]) or "test").strip("-")
        n = 0
        for ci, ctx in enumerate(CONTEXTS):
            try: pages = list(ctx.pages)
            except Exception: continue
            for pi, pg in enumerate(pages):
                try:
                    base = f"{d}/FAIL-{stem}-c{ci}p{pi}"
                    pg.screenshot(path=base + ".png", timeout=5000)
                    with open(base + ".html", "w") as f: f.write(f"<!-- {pg.url} | {why[:200]!r} -->\n" + pg.content()[:400000])
                    print(f"      FAILSHOT {base}.png ({pg.url})", flush=True); n += 1
                except Exception: pass
        if not n: print("      FAILSHOT (no open page to photograph)", flush=True)
    except Exception as e:
        print(f"      FAILSHOT (could not save: {e})", flush=True)
    finally:
        _shooting[0] = False

def _patch_sync():
    """Every Playwright call goes through SyncBase._sync: a timeout there saves the pages before the error reaches the test."""
    from playwright._impl import _sync_base
    from playwright._impl._errors import Error as PWError
    if getattr(_sync_base.SyncBase, "_fail_shots", False): return
    orig = _sync_base.SyncBase._sync
    def _sync(self, coro):
        __tracebackhide__ = True
        try:
            return orig(self, coro)
        except PWError as e:
            if not _shooting[0] and not _quiet[0] and "closed" not in str(e).lower(): save_failure(str(e).splitlines()[0] if str(e) else type(e).__name__)
            raise
    _sync_base.SyncBase._sync = _sync
    _sync_base.SyncBase._fail_shots = True

def _wire(ctx):
    ctx.route(_is_external, _external_route)
    CONTEXTS.append(ctx)
    return ctx

def launch(playwright, engine="chromium", **kw):
    _patch_sync()
    b = getattr(playwright, engine).launch(**kw)
    new_context = b.new_context
    b.new_context = lambda *a, **k: _wire(new_context(*a, **k))
    new_page = b.new_page
    b.new_page = lambda *a, **k: (lambda pg: (_wire(pg.context), pg)[1])(new_page(*a, **k))
    return b
