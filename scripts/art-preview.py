#!/usr/bin/env python3
# Takes the in-context preview PNGs of staged catalog drawings (scripts/art-preview.mjs calls this). Reads a manifest (JSON path as argv[1]):
#   { "out": DIR, "sheet": true | false, "items": [{ "id", "name", "kind", "scale", "size": {w,h}, "file": picture path, "hash": 64 hex, "verdict", "reason" }], "house": { "id", "name", "size", "scale", "file", "hash", "kind" } | null }
# For each item it opens scripts/art-preview/page.html on a made-up origin where the site's own files (public/) and the pictures are served from disk (Playwright routes; no
# server, no port, no network), at 390 and 1280 px wide, light and dark, and writes DIR/<id>-<width>-<light|dark>.png. With "sheet": true it also writes ONE comparison sheet, DIR/comparison-sheet.png (1700 px wide at least, light): every item at its size next to a player's piece, a row of structures (with the
# game's House as the reference) and a row of creatures, ordered by class. Prints one JSON line: {"<id>": {"files": [...], "lines": [...]}, "__sheet": {"file", "lines"}}.
import json, os, sys, mimetypes
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tests"))
from browser_launch import launch

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
ORIGIN = "http://art-preview.test"
manifest = json.load(open(sys.argv[1]))
out = manifest["out"]
os.makedirs(out, exist_ok=True)
pictures = {}
def addr_of(m): return f"/{manifest.get('slug', 'game')}/art/{m['hash']}"
for m in manifest["items"] + ([manifest["house"]] if manifest.get("house") else []):
    pictures[addr_of(m)] = open(m["file"], "rb").read()
    if m.get("cutFile"): pictures[addr_of(m) + "/cut"] = open(m["cutFile"], "rb").read()   # the stored cut, served where /api/board says it is

def serve(route):
    path = route.request.url[len(ORIGIN):].split("?")[0]
    if path in pictures:
        body = pictures[path]
        return route.fulfill(status=200, content_type="image/png" if body[:4] == b"\x89PNG" else "image/jpeg" if body[:2] == b"\xff\xd8" else "image/webp", body=body)
    pub = os.path.join(ROOT, "public")
    local = os.path.join(ROOT, "scripts", "art-preview", "page.html") if path == "/page.html" else os.path.normpath(os.path.join(pub, path.lstrip("/")))
    inside = path == "/page.html" or local.startswith(pub + os.sep)   # a path with .. in it never leaves public/
    if not inside or not os.path.isfile(local):
        return route.fulfill(status=404, body="")
    return route.fulfill(status=200, content_type=mimetypes.guess_type(local)[0] or "text/plain", body=open(local, "rb").read())

def entry_of(m):
    entry = {k: m.get(k) for k in ("id", "name", "kind", "scale", "size", "verdict", "reason", "cutState")}
    entry["cut"] = {"art": addr_of(m) + "/cut", "stance": m["stance"]} if m.get("stance") else None
    entry["size"] = m.get("size") or {"w": 1, "h": 1}
    entry["art"] = addr_of(m); entry["addr"] = addr_of(m)
    return entry

def house_of(manifest):
    if not manifest.get("house"): return None
    h = manifest["house"]
    return {"id": h["id"], "name": h["name"], "kind": "structure", "size": h["size"], "scale": h.get("scale"), "art": addr_of(h), "cut": {"art": addr_of(h) + "/cut", "stance": h["stance"]} if h.get("stance") else None}

result = {}
with sync_playwright() as p:
    b = launch(p)
    for m in manifest["items"]:
        files, lines = [], []
        entry = entry_of(m)
        house = house_of(manifest)
        for w, hgt in ((390, 700), (1280, 760)):
            for scheme in ("light", "dark"):
                ctx = b.new_context(viewport={"width": w, "height": hgt}, device_scale_factor=1, color_scheme=scheme)
                ctx.route(f"{ORIGIN}/**", serve)
                ctx.add_init_script("window.__PREVIEW = " + json.dumps({"entry": {**entry, "art": entry["addr"]}, "house": house}))
                page = ctx.new_page()
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.goto(ORIGIN + "/page.html", wait_until="domcontentloaded")
                page.wait_for_selector("body[data-ready]", timeout=15000)
                path = os.path.join(out, f"{m['id']}-{w}-{scheme}.png")
                page.screenshot(path=path, full_page=True)
                files.append(path)
                if not lines: lines = page.evaluate("window.__MEASURE.lines")
                if errors: raise SystemExit(f"{m['id']} {w} {scheme}: the page threw: {errors[0]}")
                ctx.close()
        result[m["id"]] = {"files": files, "lines": lines}
    if manifest.get("sheet") and manifest["items"]:
        groups = []
        for title, kind in (("Structures", "structure"), ("Creatures", "creature")):
            es = [entry_of(m) for m in manifest["items"] if m["kind"] == kind]
            if es: groups.append({"title": title, "entries": es, "house": house_of(manifest) if kind == "structure" else None})
        ctx = b.new_context(viewport={"width": 1700, "height": 900}, device_scale_factor=1, color_scheme="light")
        ctx.route(f"{ORIGIN}/**", serve)
        ctx.add_init_script("window.__PREVIEW = " + json.dumps({"sheet": {"groups": groups}}))
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(ORIGIN + "/page.html", wait_until="domcontentloaded")
        page.wait_for_selector("body[data-ready]", timeout=30000)
        path = os.path.join(out, "comparison-sheet.png")
        page.screenshot(path=path, full_page=True)
        if errors: raise SystemExit(f"the comparison sheet: the page threw: {errors[0]}")
        result["__sheet"] = {"file": path, "lines": page.evaluate("window.__MEASURE.lines")}
        ctx.close()
    b.close()
print(json.dumps(result))
