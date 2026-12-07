// The Inventory Bar (rule 702.1; capability `site-panels`; Rickshaw's The Inventory Bar, 209.1): below the board, a sideways scrolling row of the items the signed-in player holds, which they can reorder by
// dragging and click to pick an action (give, use) and then a target. Only what the rules allow is offered: the give and use rules were asked for the day's answer (/api/day `you`), and a target they
// refuse is not in the list. The bar draws what GET /api/panels says (its `order` is the player's saved arrangement, migration 0043) and the page's own data; it holds no rule.
//   const B = createInventoryBar({ api, held, who, you, art, mini, hold, act })
//     api(path, body)  the page's fetch helper                held()  the viewer's items [{entry, name, count}]        who()  {mine, players, creatures}       you()  DAY.you
//     art(entry)  the drawing's HTML of a catalog entry       mini(p)  a player's piece as svg                       hold(btn, fn)  the busy wrapper         act(req)  runs a request {path, body} and reloads the page's data, answers {ok, data}
//   B.set(panel)  the panel from /api/panels (or undefined)   B.html()  the bar, or "" when no rule turns it on      B.bind(el)  once: clicks, dragging and keys      B.restore(el)  put the keyboard back where it was after a redraw
// Reordering: a mouse drags a slot after 5 px; a finger presses a slot for 350 ms first (a quicker swipe scrolls the row); Alt with an arrow key moves the focused slot. Each ends in one POST /api/item-order.
// A tap that ends a drag opens nothing. No helper text: slots, a count, names of actions and targets, and a reason only for a failed request.
import { actionsFor, orderItems, requestFor, savedOrder } from "./inventory-order.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const HOLD_MS = 350, MOUSE_PX = 5, TOUCH_SLOP = 10;

export function createInventoryBar({ api, held, who, you, art = () => "", mini = () => "", hold = (b, f) => f(), act }) {
  const S = { panel: null, order: [], open: null, step: "actions", kind: null, err: "", focus: null, drag: null, justDragged: false, rev: 0, moves: 0, confirmed: [], chain: Promise.resolve() };

  /** The bar's own changes so far: every reorder and every finished save counts one. A read of /api/panels that began before the latest one is older than what the player did. @rule 702.1 */
  const rev = () => S.rev;
  /** `read` is the rev() the panel's read began at (omitted: take it as new). @rule 702.1 */
  function set(panel, read) {
    const next = panel && panel.panel === "inventory-bar" ? panel : null;
    // The page draws the bar again without reading /api/panels (after a drag, a give, a use): the order the player just saved is kept; a new read of the panel brings the saved one,
    // unless the player reordered (or a save finished) after that read began: it is older than the local order, which is kept.
    if (next !== S.panel && !(next && read !== undefined && read < S.rev)) { S.order = next && Array.isArray(next.order) ? next.order : []; S.confirmed = S.order; }   // what a read of the panel says is what the server stored
    S.panel = next;
    if (!S.panel) S.open = null;
  }
  const slots = () => orderItems(held(), S.order);
  const actions = (entry) => actionsFor(entry, you(), who());
  /** The slot's picture: the entry's drawing, else its first letter. @rule 702.1 */
  const face = (it) => art(it.entry) || `<span class="arttile big" aria-hidden="true">${esc(String(it.name || "?").charAt(0))}</span>`;

  /** @rule 702.1 */
  function pickerHTML() {
    const it = slots().find((s) => s.entry === S.open);
    if (!it) return "";
    const acts = actions(it.entry);
    if (!acts.length) return "";
    const head = `<div class="ip-h"><span class="ip-name">${esc(it.name)}</span><button type="button" class="linkbtn" data-ip="close">Close</button></div>`;
    const kind = acts.find((a) => a.kind === S.kind);
    let body;
    if (S.step === "targets" && kind) {
      body = `<div class="ip-t" role="group" aria-label="${esc(kind.label)} ${esc(it.name)} to">${kind.targets.map((t) => `<button type="button" class="btn small ip-b" data-ip="target" data-type="${esc(t.type)}" data-id="${esc(t.id)}">${t.player ? mini(t.player) : ""}<span>${esc(t.name)}</span></button>`).join("")}</div><button type="button" class="linkbtn" data-ip="back">Back</button>`;
    } else {
      body = `<div class="ip-a" role="group" aria-label="${esc(it.name)}">${acts.map((a) => `<button type="button" class="btn small ip-b" data-ip="act" data-kind="${esc(a.kind)}">${esc(a.label)}</button>`).join("")}</div>`;
    }
    return `<div class="invpick" data-item="${esc(it.entry)}">${head}${body}${S.err ? `<p class="notice err" role="alert">${esc(S.err)}</p>` : ""}</div>`;
  }

  /** @rule 702.1 */
  function html() {
    if (!S.panel) return "";
    const list = slots();
    const row = list.length
      ? `<ul class="invrow" role="list" aria-label="${esc(S.panel.entry && S.panel.entry.name || "Inventory bar")}">${list.map((it) => {
        const can = actions(it.entry).length > 0;
        return `<li data-held="${esc(it.entry)}"><button type="button" class="invslot${S.open === it.entry ? " open" : ""}" data-slot="${esc(it.entry)}" aria-label="${esc(it.name)}${it.count > 1 ? ` ×${esc(it.count)}` : ""}"${can ? ` aria-expanded="${S.open === it.entry}"` : ' aria-disabled="true"'}>${face(it)}${it.count > 1 ? `<span class="xn">×${esc(it.count)}</span>` : ""}</button></li>`;
      }).join("")}</ul>`
      : `<p class="invempty">Nothing held</p>`;
    const pick = pickerHTML();
    const err = S.err && !pick ? `<p class="notice err" role="alert">${esc(S.err)}</p>` : "";   // a failed save with no picker open
    return `<section class="invbar" data-panel="inventory-bar" aria-label="${esc(S.panel.entry && S.panel.entry.name || "Inventory bar")}">${row}${pick}${err}</section>`;
  }

  /** Put the keyboard back on the slot or picker button it was on, after the page drew the bar again. @rule 702.1 */
  function restore(el) {
    if (!S.focus) return;
    const f = S.focus; S.focus = null;
    const t = f.slot ? el.querySelector(`[data-slot="${CSS.escape(f.slot)}"]`) : el.querySelector(`[data-ip="${f.ip}"]`);
    if (t) t.focus({ preventScroll: true });
  }

  /** Save the order the slots are in now: the whole list, as the DOM shows it. Saves run one after another, each sending the order as it stands when its turn comes, so the last reorder is the last write;
   *  a save that fails puts the row back, to the last order the SERVER confirmed (a read or a finished save), only when no newer reorder has been made since. @rule 702.1 */
  function save(root) {
    const shown = [...root.querySelectorAll(".invrow li")].map((li) => li.dataset.held);
    S.order = savedOrder(shown, S.order);
    S.rev++; const mine = ++S.moves;
    const run = async () => {
      let r; const sent = S.order;
      try { r = await api("/api/item-order", { order: sent }); } catch { r = { ok: false }; }
      if (r && r.ok) S.confirmed = sent;
      else { if (S.moves === mine) { S.order = S.confirmed; S.err = (r && r.data && r.data.error) || "Could not save that order."; } }   // the row goes back to the order the server stored
      S.rev++;
    };
    S.chain = S.chain.then(run, run);
    return S.chain;
  }

  /** @rule 702.1 */
  function bind(root, redraw) {
    const again = redraw;
    // ---- the picker: action, then target ----
    root.addEventListener("click", async (e) => {
      const slot = e.target.closest("[data-slot]");
      if (slot) {
        if (S.justDragged) { S.justDragged = false; return; }
        const id = slot.dataset.slot;
        if (!actions(id).length) return;
        S.open = S.open === id ? null : id; S.step = "actions"; S.kind = null; S.err = ""; S.focus = { slot: id };
        again(); return;
      }
      const ip = e.target.closest("[data-ip]");
      if (!ip) return;
      const what = ip.dataset.ip;
      if (what === "close") { S.focus = { slot: S.open }; S.open = null; S.err = ""; again(); return; }
      if (what === "back") { S.step = "actions"; S.kind = null; S.err = ""; S.focus = { ip: "act" }; again(); return; }
      const it = slots().find((s) => s.entry === S.open);
      if (!it) return;
      if (what === "act") {
        const a = actions(it.entry).find((x) => x.kind === ip.dataset.kind);
        if (!a) return;
        if (a.kind === "use") return run(ip, "use", it, null);
        S.step = "targets"; S.kind = a.kind; S.err = ""; S.focus = { ip: "target" }; again(); return;
      }
      if (what === "target") {
        const a = actions(it.entry).find((x) => x.kind === S.kind);
        const t = a && a.targets.find((x) => x.type === ip.dataset.type && x.id === ip.dataset.id);
        if (t) return run(ip, S.kind, it, t);
      }
    });
    async function run(btn, kind, it, target) {
      const r = await hold(btn, () => act(requestFor(kind, it.entry, target)));
      if (r && r.ok === false) { S.err = (r.data && r.data.error) || "Something went wrong."; S.focus = { slot: it.entry }; again(); return; }
      S.open = null; S.step = "actions"; S.kind = null; S.err = ""; S.focus = { slot: it.entry };
      redraw();
    }
    // ---- dragging a slot ----
    const row = () => root.querySelector(".invrow");
    function begin(d) {
      d.active = true; d.li.classList.add("dragging");
      try { d.slot.setPointerCapture(d.pointerId); } catch { /* the slot may be gone */ }
    }
    function over(d, x) {
      const r = row(); if (!r) return;
      const rect = r.getBoundingClientRect();
      if (x > rect.right - 28) r.scrollLeft += 12; else if (x < rect.left + 28) r.scrollLeft -= 12;   // the edges scroll the row while dragging
      const others = [...r.children].filter((li) => li !== d.li);
      const next = others.find((li) => { const b = li.getBoundingClientRect(); return x < b.left + b.width / 2; });
      if (next ? d.li.nextElementSibling !== next : d.li.nextElementSibling) r.insertBefore(d.li, next || null);
    }
    root.addEventListener("pointerdown", (e) => {
      const slot = e.target.closest("[data-slot]");
      if (!slot || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
      if (S.drag) { clearTimeout(S.drag.timer); S.drag = null; }   // a drag whose release was lost never blocks the next one
      const d = S.drag = { slot, li: slot.closest("li"), x: e.clientX, y: e.clientY, pointerId: e.pointerId, touch: e.pointerType !== "mouse", active: false, timer: 0 };
      if (d.touch) d.timer = setTimeout(() => { if (S.drag === d) begin(d); }, HOLD_MS);
    });
    // Moves and releases are heard on the document: moving the slot in the row detaches it for a moment, which can drop the browser's pointer capture, and a release off the bar must still end the drag.
    document.addEventListener("pointermove", (e) => {
      const d = S.drag; if (!d || e.pointerId !== d.pointerId) return;
      if (!d.active) {
        const dist = Math.hypot(e.clientX - d.x, e.clientY - d.y);
        if (d.touch) { if (dist > TOUCH_SLOP) { clearTimeout(d.timer); S.drag = null; } return; }   // a finger that moves before the press is held is scrolling the row
        if (dist < MOUSE_PX) return;
        begin(d);
      }
      over(d, e.clientX);
    });
    const finish = async (e, cancel) => {
      const d = S.drag; if (!d || e.pointerId !== d.pointerId) return;
      clearTimeout(d.timer); S.drag = null;
      if (!d.active) return;
      d.li.classList.remove("dragging");
      try { d.slot.releasePointerCapture(d.pointerId); } catch { /* already released */ }
      const shown = [...root.querySelectorAll(".invrow li")].map((li) => li.dataset.held);
      const same = JSON.stringify(shown) === JSON.stringify(slots().map((x) => x.entry));
      if (!(d.touch && same)) { S.justDragged = true; setTimeout(() => { S.justDragged = false; }, 0); }   // the click that ends a drag is not a tap (a held press that went nowhere is)
      if (cancel || same) { redraw(); return; }
      S.focus = { slot: d.slot.dataset.slot };
      await save(root);
      redraw();
      restore(root);   // the bar may not have been written again (the row is already as dragged): the place is put back, or cleared, here so it is never taken later
    };
    document.addEventListener("pointerup", (e) => finish(e, false));
    document.addEventListener("pointercancel", (e) => finish(e, true));
    root.addEventListener("touchmove", (e) => { if (S.drag && S.drag.active) e.preventDefault(); }, { passive: false });   // once a press is held the finger drags the slot, not the page
    root.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-slot]") && S.drag) e.preventDefault(); });
    // ---- the keyboard: Alt with an arrow moves the focused slot ----
    root.addEventListener("keydown", async (e) => {
      const slot = e.target.closest && e.target.closest("[data-slot]");
      if (!slot || !e.altKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const li = slot.closest("li"), to = e.key === "ArrowLeft" ? li.previousElementSibling : li.nextElementSibling;
      if (!to) return;
      if (e.key === "ArrowLeft") li.parentNode.insertBefore(li, to); else li.parentNode.insertBefore(to, li);
      S.focus = { slot: slot.dataset.slot };
      await save(root);
      redraw();
      restore(root);   // moving the slot dropped the keyboard's place; the bar may not have been written again (the same row), so it is put back here too
    });
  }
  return { set, html, bind, restore, slots, rev, save };
}
