// The powers an item's card can offer its holder (rule 704.1; capabilities item-names and item-spells): the name a holder gave the item, who first found it, "Name it", and writing a spell.
// The card is the catalog entry's (workshop.js). The facts come from GET /api/items/<id>: only an item the game's rules do something with has `can_name` or `can_spell`; for any other item the
// section is empty. Phone width first: one column, 44px controls.
//   const IP = createItemPowers({ api, redraw, refresh })   refresh() re-reads the board (the new name shows on every card and in History)
//     IP.html(id)    the section for the card of item `id` (starts loading its facts the first time)      IP.click(el)   a button: data-w="ip-name" | "ip-spell" | "ip-spell-ask" | "ip-spell-no"
//     IP.input(el)   a field: data-ip="name" | "sname" | "stext" | "effect"; typing keeps the caret (no redraw)   IP.reset(id)   forget an item's facts (after a refresh)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createItemPowers({ api, redraw, refresh = async () => {} }) {
  const S = { facts: {}, loading: {}, form: {}, ask: {}, err: {}, busy: false };
  const f = (id) => (S.form[id] ||= { name: "", sname: "", stext: "", effect: "" });

  /** @rule 704.1 */
  async function load(id) {
    if (S.loading[id]) return;
    S.loading[id] = true;
    const r = await api(`/api/items/${encodeURIComponent(id)}`);
    S.loading[id] = false;
    S.facts[id] = r.ok && r.data ? r.data : null;
    // Fill only this item's slot. A whole-card redraw here replaced the card's picture under anyone looking at it (and under
    // tests/browser-cut-views.py's checks, 12-02); most items have no powers at all, and then nothing changes on screen.
    const out = html(id), slot = typeof document !== "undefined" ? document.querySelector(`[data-ip-for="${CSS.escape(id)}"]`) : null;
    if (slot) { if (out) slot.outerHTML = out; else slot.remove(); }
    else if (out) redraw();
  }
  const reset = (id) => { delete S.facts[id]; };
  const tag = (p) => (p ? `${esc(p.name)} (${esc(p.color && p.color.name ? p.color.name : "")})` : "");

  /** The words about the item that everyone sees: the name a holder gave it and who first found it. @rule 704.1 */
  function factsHTML(v) {
    const rows = [];
    if (v.name) rows.push(`<div class="tr"><dt>Name</dt><dd data-ip-given>${esc(v.name.given)}</dd></div>`, v.name.by ? `<div class="tr"><dt>Named by</dt><dd>${tag(v.name.by)}</dd></div>` : "");
    if (v.first_finder) rows.push(`<div class="tr"><dt>First found by</dt><dd>${tag(v.first_finder)}</dd></div>`);
    return rows.length ? `<dl class="tdl">${rows.join("")}</dl>` : "";
  }
  /** "Name it": a field and a button, only for a holder the rules let. A reason is shown when the rules say no to a holder. @rule 704.1 */
  function nameHTML(id, v) {
    const c = v.you && v.you.can_name;
    if (!c) return "";
    if (!c.allowed) return v.you.holds && v.name === null ? `<p class="mnote">${esc(c.reason || "")}</p>` : "";
    const val = f(id).name;
    return `<div class="field ipname"><label for="ip-name-${esc(id)}"><span>Name it</span></label><input id="ip-name-${esc(id)}" type="text" maxlength="${esc(v.you.limits.name)}" autocomplete="off" value="${esc(val)}" data-ip="name" data-item="${esc(id)}">
<div class="row"><button type="button" class="btn small" data-w="ip-name" data-item="${esc(id)}"${S.busy ? " disabled" : ""}>Name it</button></div></div>`;
  }
  /** The spell you have written and the book hasn't cast yet. @rule 704.1 */
  function waitingHTML(v) {
    const s = v.you.spell, e = (v.you.menu || []).find((m) => m.id === s.effect);
    return `<div class="ipspell waiting"><h3>Your spell</h3><p><b>${esc(s.name)}</b> <span class="mnote">${esc(e ? e.label : s.effect)}</span></p><p class="ptext">${esc(s.text)}</p><p class="mnote">Waiting</p></div>`;
  }
  /** The spell form: a name, its words, and one effect from the menu. Writing it asks once more (it can't be changed). @rule 704.1 */
  function spellHTML(id, v) {
    const c = v.you && v.you.can_spell;
    if (!c) return "";
    if (v.you.spell) return waitingHTML(v);
    if (!c.allowed) return v.you.holds ? `<p class="mnote">${esc(c.reason || "")}</p>` : "";
    const m = f(id), L = v.you.limits, group = (kind, label) => `<fieldset class="ipeff" aria-label="${esc(label)}"><legend>${esc(label)}</legend>${v.you.menu.filter((e) => e.kind === kind).map((e) =>
      `<label class="ipopt"><input type="radio" name="ip-eff-${esc(id)}" value="${esc(e.id)}" data-ip="effect" data-item="${esc(id)}"${m.effect === e.id ? " checked" : ""}><span>${esc(e.label)}</span></label>`).join("")}</fieldset>`;
    const ready = m.sname.trim() && m.stext.trim() && m.effect, asking = S.ask[id];
    const go = asking
      ? `<span class="mnote" role="alert">Write it?</span><button type="button" class="btn small" data-w="ip-spell" data-item="${esc(id)}"${S.busy ? " disabled" : ""}>Yes, write it</button><button type="button" class="linkbtn" data-w="ip-spell-no" data-item="${esc(id)}">No</button>`
      : `<button type="button" class="btn small" data-w="ip-spell-ask" data-item="${esc(id)}" data-ipgo${ready ? "" : " disabled"}>Write the spell</button>`;
    return `<div class="ipspell"><h3>Write a spell</h3>
<div class="field"><label for="ip-sname-${esc(id)}"><span>Its name</span></label><input id="ip-sname-${esc(id)}" type="text" maxlength="${esc(L.spell_name)}" autocomplete="off" value="${esc(m.sname)}" data-ip="sname" data-item="${esc(id)}"></div>
<div class="field"><label for="ip-stext-${esc(id)}"><span>What it says</span></label><textarea id="ip-stext-${esc(id)}" maxlength="${esc(L.spell_text)}" data-ip="stext" data-item="${esc(id)}">${esc(m.stext)}</textarea><span class="mnote"><span data-ip-count>${esc(m.stext.length)}</span> of ${esc(L.spell_text)}</span></div>
<div class="ipmenu">${group("good", "Good effects")}${group("unpleasant", "Unpleasant effects")}</div>
<div class="row ipgo">${go}</div></div>`;
  }
  /** @rule 704.1 */
  function html(id) {
    if (!(id in S.facts)) { load(id); return `<section data-ip-for="${esc(id)}" hidden></section>`; }
    const v = S.facts[id];
    if (!v) return "";
    const body = `${factsHTML(v)}${nameHTML(id, v)}${spellHTML(id, v)}${S.err[id] ? `<p class="notice err" role="alert">${esc(S.err[id])}</p>` : ""}`;
    return body.trim() ? `<section class="ipw" data-slot="item-powers" data-ip-for="${esc(id)}" aria-label="${esc(v.label)}">${body}</section>` : "";
  }

  /** @rule 704.1 */
  function input(el) {
    const id = el.dataset.item, k = el.dataset.ip, m = f(id);
    m[k] = el.value;
    if (k === "stext") { const c = el.closest(".ipspell").querySelector("[data-ip-count]"); if (c) c.textContent = String(el.value.length); }
    if (k !== "name") {   // the Write the spell button follows what the form holds, without redrawing under the caret
      const b = el.closest(".ipspell") && el.closest(".ipspell").querySelector("[data-ipgo]");
      if (b) b.disabled = !(m.sname.trim() && m.stext.trim() && m.effect);
    }
  }
  /** @rule 704.1 */
  async function click(el) {
    const a = el.dataset.w, id = el.dataset.item, m = f(id);
    if (a === "ip-spell-ask") { S.ask[id] = true; redraw(); return; }
    if (a === "ip-spell-no") { S.ask[id] = false; redraw(); return; }
    if (S.busy) return;
    S.busy = true; S.err[id] = ""; redraw();
    try {
      const r = a === "ip-name" ? await api("/api/name-item", { entry: id, name: m.name }) : await api("/api/write-spell", { entry: id, name: m.sname, text: m.stext, effect: m.effect });
      if (r.ok) { S.form[id] = { name: "", sname: "", stext: "", effect: "" }; S.ask[id] = false; delete S.facts[id]; await refresh(); } else { S.err[id] = (r.data && r.data.error) || "Something went wrong."; S.ask[id] = false; }
    } finally { S.busy = false; }
    redraw();
  }
  return { html, click, input, reset };
}
