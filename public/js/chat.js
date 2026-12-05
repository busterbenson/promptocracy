// The chat window (rules 106.3, 106.7): ONE component for the one helper that talks to a player: Gremlin, in the general conversation (rule changes, actions, rule questions) and in a ticket's.
// A sticky column on the right of the tab on a desktop (>= 900 px), a corner pill that opens a bottom sheet on a phone; the minimize
// button (-) docks the column as the same corner pill, and the page reflows. Open or minimized is remembered per player. It holds a header
// (portrait, name, state), the log with a day divider where the day changes, the slip (the agent's ticket), and the composer with an "N left"
// counter in the last ten messages. Personality lives in the agent's words and portrait only, never in the UI (AGENTS.md rule 4): the UI
// shows labels, data, state, and a reason beside a closed composer.
//   const CHAT = createChat({ api, root, me, slug, agent: AGENTS.gremlin, rpill, wpill, onTicket })
//     api(path, body?)    the page's fetch helper -> { ok, status, data }
//     root                the wrapper that holds the tab and the chat (#bwrap); the component writes data-chat and data-sheet on it
//     me()                the last /api/me; the window exists only for a signed-in player
//     started()           the game has started (rule 203.1); before Start there is no window
//     rpill(num)          a rule pill for a rule number (plain text when the rulebook has none)
//     wpill(n)            a ticket pill
//     onTicket(page)      called with the ticket page a turn returned (the Workshop redraws its card and list)
//   CHAT.sync(tab, reread)  CHAT.attach(n, {open})  CHAT.open()  CHAT.load()
// Nothing here decides what is allowed: the server's answers (the cap, the lock, a refusal) are shown as they come.

import { diffOf } from "./propose.js";
import { artSrc } from "./art-addr.js";
import { hold } from "./busy.js";
import { nightsOf, pointsOf } from "./commission.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// The characters. Each portrait is a static file, /portraits/<name>.svg (symbol #p), so it is cached and not part of this script.
// Chalant has no window of his own: his portrait sits on his escalation answers only.
export const AGENTS = {
  // One helper (Buster, 2026-11-24): he is on every page of the game a signed-in player can be on. His first line in an empty general conversation is an
  // agent line, not a caption: never stored or sent to the model.
  gremlin: { key: "gremlin", name: "Gremlin", path: "gremlin", cls: "gr", placeholder: "Message Gremlin", portrait: "gremlin",
    greeting: "Tell me what you want changed, added, built or done. I'll draft it for tomorrow's vote." },
};
const CHALANT = { cls: "ch", portrait: "chalant" };
const SYMBOLS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
<symbol id="chat-send" viewBox="0 0 20 20"><path d="M3 10 L17 3 L12 17 L10 11 Z" fill="currentColor"/></symbol>
</defs></svg>`;

/** The settings a slip sets, as "key = value" (an object value as its numbers joined by x, a boolean as on / off): the drafter keeps a setting change out of the text. @rule 103.1 */
/**
 * Where his choices go in the log (Buster, 2026-11-26: the buttons come below any card, so it is obvious they need to be considered): `oi` is the line that
 * offers them (-1 for none), `at` the line the slip follows (-1 when the slip sits at the end). "line" = right after the line, "slip" = after the slip
 * that follows the same line, "end" = after the slip at the end of the log. @rule 106.3
 */
export function optionsPlace(oi, at) {
  if (oi < 0) return "none";
  if (at < 0) return "end";
  return at === oi ? "slip" : "line";
}
/** The Summary bar's pills: today's proposals as the window's Today row has them, and how many are left. @rule 103.2 */
export function barPills(state) {
  const t = state && state.today;
  if (!t) return null;
  return { list: (t.list || []).slice(), tickets: { ...(t.tickets || {}) }, left: Math.max(0, t.limit - t.made), limit: t.limit };
}
export const settingsLine = (settings) => Object.entries(settings || {}).map(([k, v]) => `${k} = ${v && typeof v === "object" ? Object.values(v).join("x") : typeof v === "boolean" ? (v ? "on" : "off") : String(v)}`).join(", ");
/** The tickets row's order (Buster, 2026-11-24): drafts first, then the rest, newest first. The server sends the same order. */
const byDraftThenNewest = (a, b) => (b.state === "Draft") - (a.state === "Draft") || Number(b.n.slice(1)) - Number(a.n.slice(1));
const LEFT_SHOWN = 10;   // "N left" appears in the last ten messages of the day

export function createChat({ api, root, me, slug, agent = AGENTS.gremlin, rpill, wpill, onTicket, onProposals, onSlip, onNew, canNew, started = () => true }) {
  const S = { slipSeq: 0, pickSeq: 0, awaySeq: 0, msgs: [], next: null, state: null, tickets: [], proposals: [], pin: null, ticket: null, scope: undefined, seq: 0, rule: null, redraft: null, intent: null, live: null, slips: {}, lockErr: {}, artErr: {}, rd: {}, slip: null, busy: false, draft: "", err: "", sheet: false, open: true, loaded: false, loading: false, tab: "", note: "" };
  const col = root.querySelector("#chatcol"), fab = root.querySelector("#chatfab");
  const mine = () => true;
  /** The strip's two lists as the server last sent them: your tickets and proposals not yet voted on. @rule 103.1, 801.6 */
  const strip = (d) => { if (d.tickets) S.tickets = d.tickets; if (d.proposals) S.proposals = d.proposals; };
  /** The general conversation: the one outside any ticket, where rule changes and actions are drafted and shown as slips (rule 801.6). */
  const general = () => !S.ticket;
  if (!document.getElementById("chat-symbols")) { const d = document.createElement("div"); d.id = "chat-symbols"; d.innerHTML = SYMBOLS; document.body.appendChild(d); }
  const desktop = () => !!(window.matchMedia && matchMedia("(min-width: 900px)").matches);
  const reduced = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const player = () => (me() && me().player) || null;
  /**
   * The history's address. Gremlin's chat is one ticket's conversation at a time (rule 801.6): `scope` is a ticket number, null for what was said
   * outside any ticket, undefined to let the server pick the one the player was last in. @rule 801.6
   */
  const historyPath = (scope, before) => {
    const q = [];
    if (scope !== undefined) q.push(`ticket=${encodeURIComponent(scope || "none")}`);
    if (before) q.push(`before=${before}`);
    return `/api/chat/${agent.path}${q.length ? `?${q.join("&")}` : ""}`;
  };
  /** The window exists for a player of a game that has started, nobody else (rules 106.3, 203.1); the server refuses the rest. */
  const live = () => !!player() && started();
  const key = () => `promptocracy:chat:${slug}:${player() && player().color ? player().color.key : "x"}:${agent.key}`;   // /api/me names no id: a color is one player in a game
  const remembered = () => { try { return localStorage.getItem(key()) !== "min"; } catch { return true; } };
  const remember = (open) => { try { localStorage.setItem(key(), open ? "open" : "min"); } catch {} };

  // ---- text: escaped, with rule numbers as pills ----------------------------------------------------------------------
  /** A reply's text: escaped, a rule number ("rule 801" or "801.2") a pill. @rule 106.3 */
  function textHTML(s) {
    return esc(s).replace(/\b(rules?\s+)?(\d{3}(?:\.\d{1,3})?)\b/g, (m, w, n) => (w || n.includes(".") ? `${w || ""}${rpill(n)}` : m));
  }
  const portraitOf = (who, small) => `<span class="por ${who.cls}${small ? " sm" : ""}"><svg aria-hidden="true"><use href="/portraits/${who.portrait}.svg#p"/></svg></span>`;
  const portrait = (small) => portraitOf(agent, small);
  const sizeText = (v) => (v && typeof v === "object" && "w" in v ? `${v.w}×${v.h}` : String(v));

  // ---- the day dividers -------------------------------------------------------------------------------------------------
  /** "Today" for the game's current date, else a short date. @rule 106.7 */
  function dayLabel(date) {
    if (S.state && date === S.state.date) return "Today";
    try { return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)); } catch { return date; }
  }

  // ---- the slip: his ticket, as it stands ---------------------------------------------------------------------------------
  /** The agent's ticket: a title, what it makes, the estimate and the price with its one-line reason. Labels and data only. @rule 801.2, 801.4 */
  // The entry's drawing on the ticket card in the chat (Buster, day 1: "it's not showing me what it looks like"). The ticket page's
  // entry_views carry it (src/lib/art.ts overlay); while it is being drawn the card says so and refreshes. @rule 801.2
  const HASH = /^[0-9a-f]{64}$/;
  const BASE = "/" + (typeof location === "object" && location.pathname ? location.pathname.split("/")[1] || "" : "");
  const viewOf = (t, m) => (t.entry_views || []).find((v) => String(v.name || "").toLowerCase() === String(m.name || "").toLowerCase());
  function artHTML(t, m) {
    const a = (viewOf(t, m) || {}).art || {};
    const cut = HASH.test(a.shown || "") && !!((a.drawings || []).find((d) => d.hash === a.shown) || {}).cut;
    if (HASH.test(a.shown || "")) return `<button type="button" class="mkartbtn" data-ticket="${esc(t.n)}" aria-haspopup="dialog" aria-label="Open ${esc(t.n)} to see every drawing"><img class="mkart${cut ? " cut" : ""}" src="${artSrc(`${BASE}/art/${a.shown}`, cut)}" alt="${esc(m.name || "")}" loading="lazy"></button>`;
    if (a.state === "drawing") return `<span class="mkart drawing" aria-label="Drawing">Drawing…</span>`;
    return "";
  }
  /**
   * Redraw under an entry's picture: the requester's own draft, an entry with a prompt, no drawing already on its way. It asks what to change (rule 801.11):
   * the button opens a labelled field and a redraw is not sent without words in it. Why the last drawing failed shows beside it. It costs one of his messages
   * (rule 106.7). @rule 801.2, 801.11, 106.7
   */
  function redrawHTML(t, m) {
    const a = (viewOf(t, m) || {}).art || {}, key = String(m.name || "").toLowerCase(), rk = `${t.n}|${key}`;
    const can = !!(t.can && t.can.edit && t.can.edit.allowed && a.prompt && a.state !== "drawing");
    const who = `data-n="${esc(t.n)}" data-name="${esc(m.name || "")}"`;
    const note = Object.hasOwn(S.rd, rk) ? S.rd[rk] : null;
    const ctl = !can ? "" : note === null
      ? `<button type="button" class="btn ghost small" data-c="rdopen" ${who}>Redraw</button>`
      : `<span class="rdnote"><label for="rd-${esc(rk)}">What should change?</label><input type="text" id="rd-${esc(rk)}" data-rd="${esc(rk)}" maxlength="200" value="${esc(note)}" autocomplete="off"><span class="rdgo"><button type="button" class="btn small" data-c="redraw" ${who}${note.trim() ? "" : " disabled"}>Redraw</button><button type="button" class="linkbtn" data-c="rdcancel" ${who}>Cancel</button></span></span>`;
    const why = can && a.reason ? `<p class="why rdwhy" role="status">${esc(a.reason)}</p>` : "";
    const err = S.artErr[key] ? `<p class="err" role="alert">${esc(S.artErr[key])}</p>` : "";
    return why + ctl + err;
  }
  let artTimer = null, artTries = 0;
  function watchArt() {
    clearTimeout(artTimer);
    const t = S.slip;
    const drawing = t && (t.entry_views || []).some((v) => v.art && v.art.state === "drawing");
    if (!drawing || artTries > 30) { artTries = 0; return; }
    artTries++;
    artTimer = setTimeout(async () => { if (S.slip && S.slip.n === t.n) { await loadSlip(t.n); draw(); watchArt(); } }, 3000);
  }
  function slipHTML() {
    const t = S.slip;
    if (!t) return "";
    const last = [...S.msgs].reverse().find((m) => m.role === "agent");
    const refused = last && last.refusal && last.ticket === t.n;
    const makes = (t.makes || []).map((m) => (m.kind === "uses"
      ? `<span class="mk dim uses" data-uses="${esc(m.num)}">${esc(m.name)} · from ${/^W\d+$/.test(m.num) ? wpill(m.num) : esc(m.num)}</span>`
      : m.kind === "rule"
      ? `<span class="mk${!m.num && String(m.draft || "").length > 40 ? " long" : ""}">${m.num ? rpill(m.num) : esc(m.draft || "New rule")}</span>`
      : `<span class="mkent">${artHTML(t, m)}${redrawHTML(t, m)}<span class="mk">${esc(m.name)}${m.catalogKind ? `<small>${esc(m.catalogKind)}${m.attrs && m.attrs.size ? ` ${esc(sizeText(m.attrs.size))}` : ""}</small>` : ""}</span></span>`)).join("");
    const stamp = refused ? `<span class="cstamp err">REFUSED</span>` : t.state === "Draft" ? `<span class="cstamp">DRAFT</span>` : t.state === "Proposed" ? `<span class="cstamp">LOCKED</span>` : `<span class="cstamp">${esc(String(t.state).toUpperCase())}</span>`;
    // Lock it in / Unlock on the slip itself (Buster, 2026-11-26): the same buttons as a proposal's slip, so a commission is locked in from the chat
    const c = t.can || {}, nothing = !(t.makes || []).length;
    const why = (b) => (b && !b.allowed && b.reason ? `<span class="why">${whyHTML(b.reason)}</span>` : "");
    const lockOk = !!(c.confirm && c.confirm.allowed) && !nothing;
    const lockAct = t.state === "Draft" ? `<button type="button" class="btn" data-c="lockt" data-n="${esc(t.n)}"${lockOk ? "" : " disabled"}>Lock it in</button>${c.confirm && !c.confirm.allowed ? why(c.confirm) : nothing ? `<span class="why">It makes nothing yet.</span>` : ""}`
      : t.state === "Proposed" ? `<span class="pill dash">On tomorrow's ballot</span><button type="button" class="linkbtn" data-c="unlockt" data-n="${esc(t.n)}"${c.unlock && c.unlock.allowed ? "" : " disabled"}>Unlock</button>${why(c.unlock)}` : "";
    const lockErr = S.lockErr[t.n] ? `<p class="err" role="alert">${esc(S.lockErr[t.n])}</p>` : "";
    return `<section class="slip${refused ? " refused" : ""}" aria-label="${esc(t.n)}">${stamp}
<div class="hd">${wpill(t.n)}<b>${esc(t.title || "Untitled")}</b></div>
${refused ? `<div class="tx">${esc(last.refusal)}</div>` : ""}
<dl><dt>Makes</dt><dd>${makes ? `<span class="makes">${makes}</span>` : "Nothing"}</dd><dt>Nights</dt><dd>${esc(nightsOf(t))}</dd>
<dt>Price</dt><dd>${esc(pointsOf(t))}${t.price_reason ? `<span class="cwhy"> · ${esc(t.price_reason)}</span>` : ""}</dd></dl>
<div class="act">${lockAct}<button type="button" class="linkbtn" data-ticket="${esc(t.n)}" aria-haspopup="dialog">Open ${esc(t.n)} ›</button></div>${lockErr}</section>`;
  }

  // ---- the general conversation's slips: a draft proposal, as the drafter made it ------------------------------------------------------------------
  const STAMPS = { draft: "DRAFT", confirmed: "LOCKED", on_ballot: "ON THE BALLOT", withdrawn: "UNLOCKED", passed: "PASSED", failed: "FAILED", enacted: "IN THE RULES", not_applied: "NOT APPLIED", approved: "APPROVED" };
  const KIND = { amend: "Reword", addclause: "Add a clause", add: "Add a rule", repeal: "Repeal", move: "Move", mark: "Mark", action: "Action" };
  const ppill = (n) => `<span class="ppill">${esc(n)}</span>`;
  /** Is this proposal still the one the window is for: a draft, or locked in and not yet on the ballot? */
  const alive = (sl) => !!sl && (sl.status === "draft" || sl.status === "confirmed");
  /** The proposal the slip at the bottom of the log shows: the last one her lines pointed at, while it is still a draft or locked in. @rule 103.1 */
  function liveId() {
    if (S.pin && alive(S.slips[S.pin])) return S.pin;   // the one picked in the strip
    const last = [...S.msgs].reverse().find((m) => m.proposal && S.slips[m.proposal]);
    // no loaded line points at a slip (the draft is older than the page of history): the server names the newest one
    const id = last ? last.proposal : S.live;
    return id && alive(S.slips[id]) ? id : null;
  }
  /** One past slip, collapsed to a line and its outcome. @rule 103.1 */
  function pastSlipHTML(id, given) {
    const sl = given || S.slips[id];
    if (!sl) return "";
    const stamp = id === liveId() ? "" : sl.status === "draft" ? "REPLACED" : STAMPS[sl.status] || String(sl.status).toUpperCase();
    return `<section class="slip past" aria-label="${esc(sl.n || "Draft")}"><span class="cstamp">${esc(stamp)}</span><div class="hd">${sl.n ? ppill(sl.n) : ""}<span class="hdt">${textHTML(sl.head || "")}</span></div>${sl.words ? `<div class="yw">${esc(`“${sl.words}”`)}</div>` : ""}${sl.kind === "action" && sl.action ? `<div class="tx">${(sl.action.shown || []).map(([l, v]) => `${esc(l)} ${esc(v)}`).join(" · ")}</div>` : sl.after_text || sl.before_text ? `<div class="tx cdiff">${diffOf(sl)}</div>` : ""}${fixesHTML(sl)}</section>`;
  }
  /** The proposal being redrafted: its slip if the chat has it, else the Yours row it was started from. */
  const redraftSlip = () => (S.redraft ? Object.values(S.slips).find((x) => x && x.n === S.redraft) || S.redraftView || null : null);
  /** An action's details as rows of the slip's list: each label and value, then the rules it touches. @rule 103.5 */
  const actionRows = (sl) => (sl.kind === "action" && sl.action ? `${(sl.action.shown || []).map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join("")}<dt>Touches</dt><dd>${(sl.action.touches || []).map((n) => rpill(String(n))).join(" ")}</dd>` : "");
  /** The reason beside a disabled button: the game's missing things in bold, and the rule that refuses as a pill (103.9). @rule 103.9 */
  const whyHTML = (r) => { const m = /^(.*?): (.*) \(103\.9\)$/.exec(r || ""); return m ? `${esc(m[1])}: <b>${esc(m[2])}</b> ${rpill("103.9")}` : esc(r); };
  /** The live draft: the change, scope, votes needed, conflicts, and Lock it in or Unlock with the reason beside a disabled one. @rule 103.1, 103.2, 103.3 */
  function proposalSlipHTML() {
    const id = liveId();
    if (!id) return "";
    const sl = S.slips[id], locked = sl.status === "confirmed";
    const c = sl.can || {};
    const why = (b) => (b && !b.allowed && b.reason ? `<span class="why">${whyHTML(b.reason)}</span>` : "");
    const needs = sl.needs ? esc(sl.needs.mark) : esc(sl.mark || "");
    const act = locked
      ? `<span class="pill dash">On tomorrow's ballot</span><button type="button" class="linkbtn" data-c="unlock" data-id="${esc(id)}"${c.unlock && c.unlock.allowed ? "" : " disabled"}>Unlock</button>${why(c.unlock)}`
      : `<button type="button" class="btn" data-c="lock" data-id="${esc(id)}"${c.lock && c.lock.allowed ? "" : " disabled"}>Lock it in</button>${why(c.lock)}`;
    const err = S.lockErr[id] ? `<p class="err" role="alert">${esc(S.lockErr[id])}</p>` : "";
    return `<section class="slip${locked ? " locked" : ""}" aria-label="${esc(sl.n || "Draft")}"><span class="cstamp">${locked ? "LOCKED" : "DRAFT"}</span>
<div class="hd">${sl.n ? ppill(sl.n) : ""}<span class="hdt">${textHTML(sl.head || "")}</span></div>
${sl.words ? `<div class="yw">${esc(`Your words: “${sl.words}”`)}</div>` : ""}
${sl.kind !== "action" && (sl.after_text || sl.before_text) ? `<div class="tx cdiff">${diffOf(sl)}</div>` : ""}
<dl>${actionRows(sl)}<dt>Change</dt><dd>${esc(KIND[sl.kind] || sl.kind)}${sl.target ? ` ${rpill(sl.target)}` : ""}</dd>${sl.settings && Object.keys(sl.settings).length ? `<dt>Sets</dt><dd>${esc(settingsLine(sl.settings))}</dd>` : ""}<dt>Needs</dt><dd>${needs}</dd><dt>Conflicts</dt><dd>${sl.conflicts && sl.conflicts.length ? sl.conflicts.map((n) => rpill(n)).join(" ") : "none"}${prevailHTML(sl)}</dd></dl>
${sl.uses_note ? `<p class="cnote unote">${textHTML(sl.uses_note)}</p>` : ""}${sl.engine_note ? `<p class="cnote">${textHTML(sl.engine_note)}</p>` : ""}<div class="act">${act}</div>${err}</section>`;
  }
  /** Which rule prevails in each conflict the rule check named (rule 108.1), beside the conflicts. @rule 108.1, 108.3 */
  const prevailHTML = (sl) => ((sl.check && sl.check.conflicts) || []).filter((c) => c.prevails !== null).map((c) => ` <span class="cwhy">${String(c.prevails) === String(c.num).split(".")[0] ? `${rpill(String(c.prevails))} prevails` : "this prevails"}</span>`).join("");
  /** A proposal the moderator did not apply, as its owner sees it: each fix is a ghost button that opens the conversation with the redraft in the box (rule 107.7). @rule 107.7 */
  const fixesHTML = (sl) => (sl.mine && sl.status === "not_applied" && sl.result && (sl.result.fixes || []).length
    ? `<div class="opts" role="group" aria-label="Fixes">${sl.result.fixes.map((f, k) => `<button type="button" class="btn ghost small" data-c="redraft" data-n="${esc(sl.n)}" data-i="${k}" aria-pressed="${S.draft === `Redraft ${sl.n}: ${f}`.slice(0, 2000)}">${esc(f)}</button>`).join("")}</div>` : "");
  /** The drafter said no: the reason, no button. @rule 103.1, 110.1 */
  const refusedHTML = (m) => `<section class="slip refused" aria-label="Refused"><span class="cstamp err">REFUSED</span><div class="tx">${esc(m.refused.error)}</div></section>`;
  /**
   * The row under the header, the same markup and CSS in both windows: a label, pills that scroll sideways, an end slot. What differs is
   * only what the rules make different: Starling has one conversation, so hers lists today's locked-in proposals and "n of 3 left"
   * (rule 103.2); Gremlin has one per ticket, so his lists your live tickets, switches between them and has "+ New" (rule 801.6).
   */
  const rowHTML = (label, items, end) => `<div class="ch-row" role="group" aria-label="${esc(label)}"><span class="k">${esc(label)}</span><div class="its">${items.join("")}</div>${end}</div>`;
  /** "Today  P13 P14  2 of 3 left": what the player has locked in. @rule 103.2 */
  function todayRow() {
    const t = S.state && S.state.today;
    if (!t) return "";
    return rowHTML("Today", (t.list || []).map((n) => `<span class="it">${ppill(n)}</span>`), `<span class="n">${esc(Math.max(0, t.limit - t.made))} of ${esc(t.limit)} left</span>`);
  }
  /**
   * "Yours  Draft P13  W3 W2  + New": your proposals and tickets not yet voted on, drafts first and then newest, with their state. A P-pill shows that
   * proposal's slip in the general conversation; a W-pill opens that ticket's conversation. The selected one is pressed; with none attached New is
   * the filled one. @rule 103.1, 801.6
   */
  function ticketsRow() {
    const can = canNew ? canNew() : { allowed: true };
    const liveP = general() ? liveId() : null;
    const props = (S.proposals || []).map((x) => `<button type="button" class="it" data-c="pickp" data-id="${esc(x.id)}" aria-pressed="${liveP === x.id}"${S.busy || S.switching ? " disabled" : ""}>${ppill(x.n || "Draft")}<span class="tt">${esc(x.head || "")}</span>${x.n ? `<span class="pill tstate" data-state="${esc(x.state)}">${esc(x.state)}</span>` : ""}</button>`);
    const items = props.concat((S.tickets || []).map((t) => `<button type="button" class="it" data-c="pick" data-n="${esc(t.n)}" aria-pressed="${S.ticket === t.n}"${S.busy ? " disabled" : ""}><span class="wpill">${esc(t.n)}</span><span class="tt">${esc(t.title || "Untitled")}</span><span class="pill tstate" data-state="${esc(t.state)}">${esc(t.state)}</span></button>`));
    const nw = `<button type="button" class="it new${S.ticket ? "" : " first"}" data-c="new"${S.busy || !can.allowed ? " disabled" : ""}>+ New</button>`;
    // a disabled New says why, beside it, in a few words (AGENTS.md: a reason next to a disabled control; a title tooltip is invisible on touch)
    const why = !S.busy && !can.allowed && can.reason ? `<span class="why" role="note">${esc(shortWhy(can.reason))}</span>` : "";
    return rowHTML("Yours", items, why + nw);
  }
  /** A refusal's reason in a few words, for beside a button: the turn's end by name, any other reason by its first sentence. */
  const shortWhy = (r) => (/turn has ended/i.test(r) ? "Turn ended" : String(r).split(/(?<=[.!?])\s/)[0].replace(/[.!?]$/, ""));
  /** The strip: Yours and (in the general conversation) Today side by side in one band, each scrolling sideways inside its share. */
  const rowFor = () => `<div class="ch-rows">${ticketsRow()}${general() ? todayRow() : ""}</div>`;

  /** Words in the box, unsent: the player's own text there is never overwritten. An option he offers is put there this way. @rule 106.3 */
  function prefill(text) {
    // empty, or still the words the last tap put there (unedited): a second tap replaces it; text the player changed is never overwritten
    if (!S.draft.trim() || S.draft === S.filled) S.draft = S.filled = String(text || "").slice(0, 2000);
    draw(true);
    const ta = col && col.querySelector("#chatText"); if (ta && mine()) ta.focus();
  }

  // ---- the log ------------------------------------------------------------------------------------------------------------
  /** One stored line. @rule 106.3 */
  function lineHTML(m, prev) {
    if (m.role === "event") return `<div class="ev">${esc(m.body)}</div>`;
    if (m.role === "player") return `<div class="msg cme"><div class="bub">${m.rule ? `<span class="ctx">${rpill(m.rule)}</span>` : ""}${esc(m.body)}</div></div>`;
    // Chalant's answer to an escalated turn (rule 106.4): his own line, named, not Gremlin's portrait
    if (m.role === "chalant") return `<div class="msg cher chalant">${portraitOf(CHALANT, true)}<div class="bub"><b class="who">Chalant</b>${textHTML(m.body)}</div></div>`;
    const cont = prev && (prev.role === "agent" || prev.role === "excuse") && prev.date === m.date;
    const quotes = (m.quotes || []).map((q) => `<span class="q">${rpill(q.num)}${esc(q.text)}</span>`).join("");
    const guess = m.guesses ? `<p class="guess">${textHTML(m.guesses)}</p>` : "";
    const after = (m.refused ? refusedHTML(m) : "") + (m.proposal && m.proposal !== liveId() ? pastSlipHTML(m.proposal) : "");
    return `<div class="msg cher${cont ? " cont" : ""}">${cont ? "" : portrait(true)}<div class="bub">${textHTML(m.body)}${guess}${quotes}</div></div>${after}`;
  }
  /** Where the newest line is his and offers choices (an older one, or one the player has answered since, is not offered). @rule 106.3 */
  function optionsAt() {
    if (S.busy || S.redraft) return -1;   // while a not-applied proposal is being redrafted the old choices belong to another subject
    const i = S.msgs.map((m) => m.role).lastIndexOf("agent");
    const after = S.msgs.slice(i + 1).some((m) => m.role !== "event");
    return i >= 0 && !after && (S.msgs[i].options || []).length ? i : -1;
  }
  /** His choices as small buttons: each puts its words in the box, unsent. @rule 106.3 */
  const optionsHTML = (m) => `<div class="opts" role="group" aria-label="Choices">${m.options.map((o, k) => `<button type="button" class="btn ghost small" data-c="opt" data-i="${k}" aria-pressed="${S.draft === o}">${esc(o)}</button>`).join("")}</div>`;
  function logHTML() {
    const out = [];
    let prev = null, day = null;
    // Her live draft sits right after the line that made it (Buster, day 1: pinned to the bottom, the talk that follows
    // landed above it). Only a draft no loaded line points at goes at the end.
    const live = general() ? liveId() : null;
    let at = -1;
    const oi = optionsAt();
    if (live) S.msgs.forEach((m, i) => { if (m.proposal === live) at = i; });
    // Gremlin's ticket card likewise follows his last line about that ticket (Buster, day 1: "like the rules card")
    if (!general() && S.slip) S.msgs.forEach((m, i) => { if (m.role === "agent" && m.ticket === S.slip.n) at = i; });
    const where = optionsPlace(oi, at);
    S.msgs.forEach((m, i) => {
      if (m.date && m.date !== day) { day = m.date; out.push(`<div class="cday">${esc(dayLabel(m.date))}</div>`); prev = null; }
      out.push(lineHTML(m, prev));
      if (i === oi && where === "line") out.push(optionsHTML(m));
      if (i === at) { out.push(general() ? proposalSlipHTML() : slipHTML()); prev = null; if (i === oi && where === "slip") out.push(optionsHTML(m)); }
      else prev = m;
    });
    if (!S.msgs.length && general() && agent.greeting) out.push(`<div class="msg cher greet">${portrait(true)}<div class="bub">${esc(agent.greeting)}</div></div>`);
    if (S.busy) out.push(`<div class="msg cher">${portrait(true)}<div class="bub"><span class="typing" aria-label="${esc(agent.name)} is typing"><i></i><i></i><i></i></span></div></div>`);
    if (at < 0) out.push(general() ? proposalSlipHTML() : slipHTML());
    if (where === "end") out.push(optionsHTML(S.msgs[oi]));
    // the proposal being redrafted, above the box: what it said and why it was not applied (its fixes are in the box's reach)
    if (general() && S.redraft && redraftSlip()) out.push(pastSlipHTML(redraftSlip().id || "", redraftSlip()));
    return out.join("");
  }

  // ---- the composer -------------------------------------------------------------------------------------------------------------
  function inputHTML() {
    const st = S.state;
    const closed = st && st.closed;
    const left = st && st.left <= LEFT_SHOWN && !closed ? `<span class="left">${esc(st.left)} left</span>` : "";
    const chip = S.ticket ? `<span class="chip">${wpill(S.ticket)}<button type="button" class="x" data-c="detach" aria-label="Detach ${esc(S.ticket)}">×</button></span>`
      : S.redraft ? `<span class="chip">${ppill(S.redraft)}<button type="button" class="x" data-c="detach-redraft" aria-label="Detach ${esc(S.redraft)}">×</button></span>`
      : S.rule ? `<span class="chip">${rpill(S.rule)}<button type="button" class="x" data-c="detach-rule" aria-label="Detach rule ${esc(S.rule)}">×</button></span>`
      : "";
    if (closed) return `<div class="ch-in"><p class="closed" role="status">${esc(closed.text)}</p></div>`;
    return `<div class="ch-in">${chip}<div class="row"><textarea id="chatText" rows="1" maxlength="2000" placeholder="${esc(agent.placeholder)}" aria-label="${esc(agent.placeholder)}"${S.busy ? " disabled" : ""}>${esc(S.draft)}</textarea>
<button type="button" class="send" data-c="send" aria-label="Send"${S.busy || !S.draft.trim() ? " disabled" : ""}><svg width="18" height="18" aria-hidden="true"><use href="#chat-send"/></svg></button></div>${S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : ""}${left}</div>`;
  }

  /** Remembers where the window just put the log, for a moment: the scroll event that follows is its own. */
  function own(log) { S.own = { top: log.scrollTop, until: performance.now() + 100 }; }
  /** The whole window. The log keeps its place; the draft keeps its text and its caret. @rule 106.3 */
  function draw(toEnd) {
    if (!col) return;
    // mid-switch the box's ticket (S.ticket) and the slip are already the new ticket's while the log still holds the old conversation: a read that lands now (the state read of a
    // refresh, say) would paint the new chip over the old log, and an Enter in that gap is ignored. The switch draws once, when its reads have landed (rule 801.6).
    if (S.switching && S.loaded) return;
    const p = player();
    col.hidden = !p;
    if (!p) { drawBar(); return; }
    const log0 = col.querySelector(".ch-log");
    // whether to stay at the end is remembered (S.stick, set by the player's own scrolling), not read back from the old log: on iOS a
    // scrollTop set during the redraw before can still be pending, so the old log reads as "at the top" and the next redraw kept that
    const atEnd = toEnd === true || !log0 || S.stick !== false;
    const keep = log0 ? log0.scrollTop : 0;   // read before anything is replaced: a node taken out of the page reads 0 (a player who had scrolled up was thrown to the top by every answer)
    const ta0 = col.querySelector("#chatText");
    const focus = ta0 && document.activeElement === ta0 ? [ta0.selectionStart, ta0.selectionEnd] : null;
    const rd0 = document.activeElement, rdFocus = rd0 && col.contains(rd0) && rd0.matches && rd0.matches("input[data-rd]") ? [rd0.dataset.rd, rd0.selectionStart, rd0.selectionEnd] : null;   // the redraw note being typed in (any of them, when several are open) keeps focus and caret through a redraw of the window
    const ready = S.state ? S.state.ready : true;
    const t = document.createElement("template");
    t.innerHTML = `<section class="chat" data-agent="${esc(agent.key)}" aria-label="${esc(agent.name)}">
<header class="ch-h">${portrait(false)}<div class="cnm"><b>${esc(agent.name)}</b>${!ready ? "<small>can't be reached</small>" : S.busy ? '<small class="live">typing</small>' : ""}</div>
<button type="button" class="ch-x" data-c="min" aria-label="Minimize" title="Minimize">–</button><button type="button" class="ch-x ch-close" data-c="close" aria-label="Close" title="Close">×</button></header>${rowFor()}
<div class="ch-log" id="chatLog" tabindex="0" aria-live="polite">${S.loaded ? logHTML() : ""}</div>${inputHTML()}</section>`;
    // the log is the one part that is never replaced (only its lines are): a fresh scroller has to be told where to scroll and iOS applies that late, so
    // its scroll position and its scroll listener stay with the node. Everything around it is redrawn as before.
    const sec = col.firstElementChild, fresh = t.content.firstElementChild, log1 = fresh.querySelector(".ch-log");
    if (log0 && sec && log0.parentNode === sec && sec.dataset.agent === agent.key) {
      const kids = [...fresh.childNodes], at = kids.indexOf(log1);
      while (log0.previousSibling) log0.previousSibling.remove();
      while (log0.nextSibling) log0.nextSibling.remove();
      log0.before(...kids.slice(0, at)); log0.after(...kids.slice(at + 1)); log0.innerHTML = log1.innerHTML;
    } else col.replaceChildren(fresh);
    const log = col.querySelector(".ch-log");
    if (log) {
      if (atEnd) { S.stick = true; log.scrollTop = log.scrollHeight; own(log); requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; own(log); }); } else { log.scrollTop = keep; own(log); }
      if (!log.dataset.on) { log.dataset.on = "1"; log.addEventListener("scroll", onScroll, { passive: true }); }
    }
    const ta = col.querySelector("#chatText");
    if (ta) { autosize(ta); if (focus) { ta.focus(); try { ta.setSelectionRange(focus[0], focus[1]); } catch {} } }
    if (rdFocus) { const f = [...col.querySelectorAll("input[data-rd]")].find((x) => x.dataset.rd === rdFocus[0]); if (f) { f.focus(); try { f.setSelectionRange(rdFocus[1], rdFocus[2]); } catch {} } }
    const tks = col.querySelector(".ch-row .its"), on = tks && tks.querySelector('[aria-pressed="true"]');
    if (on && (on.offsetLeft < tks.scrollLeft || on.offsetLeft + on.offsetWidth > tks.scrollLeft + tks.clientWidth)) tks.scrollLeft = on.offsetLeft;   // the selected pill is never scrolled out of the row
    drawFab(); drawBar();
  }
  // ---- the bar on the Summary: a collapsed Gremlin inside the page (Buster, 2026-11-26) ---------------------------------------------------------
  /** His last line in the general conversation: the log's while the window shows it, the state's (sent with every answer) while it shows a ticket's. */
  const lastLine = () => {
    const m = general() ? [...S.msgs].reverse().find((x) => x.role === "agent") : null;
    return m ? m.body : (S.state && S.state.line) || "";
  };
  /** His portrait, his last line and today's proposals as P-pills with "n of 3 left"; nothing for a visitor. A tap opens the window, a P-pill that proposal's slip. @rule 103.2, 106.3 */
  function barHTML() {
    const b = live() && barPills(S.state);
    if (!b) return "";
    const pills = b.list.map((n) => `<button type="button" class="gb-p" data-g="p" data-n="${esc(n)}"${b.tickets[n] ? ` data-w="${esc(b.tickets[n])}"` : ""} aria-label="${esc(n)}">${ppill(n)}</button>`).join("");
    return `<div class="gbar" role="group" aria-label="${esc(agent.name)}" data-g="open"><button type="button" class="gb-main" data-g="open">${portrait(true)}<span class="gb-line">${esc(lastLine())}</span></button><div class="gb-today">${pills}<span class="gb-n">${esc(b.left)} of ${esc(b.limit)} left</span></div></div>`;
  }
  /** Fills every bar slot on the page (the Summary has one). */
  function drawBar() { document.querySelectorAll('[data-slot="gremlin-bar"]').forEach((el) => { const h = barHTML(); if (el.innerHTML !== h) el.innerHTML = h; }); }
  document.addEventListener("click", async (e) => {
    const bar = e.target.closest && e.target.closest(".gbar");
    if (!bar || !live()) return;
    const p = e.target.closest(".gb-p");
    if (!p) { open(false); return; }
    if (p.dataset.w) { if (!S.busy) await attach(p.dataset.w, { open: true }); else open(false); return; }   // a commission: its slip is its ticket's, not the general conversation's
    const sl = Object.values(S.slips).find((x) => x && x.n === p.dataset.n) || (S.proposals || []).find((x) => x.n === p.dataset.n);
    open(false);
    const id = (sl && sl.id) || ((S.proposals || []).find((x) => x.n === p.dataset.n) || {}).id;
    if (id && !S.busy) await pickProposal(id);
  });
  function autosize(ta) { ta.style.height = "auto"; ta.style.height = Math.min(120, ta.scrollHeight) + "px"; }
  function drawFab() {
    if (!fab) return;
    fab.innerHTML = `${portrait(false)}<span>${esc(agent.name)}</span>`;
    fab.setAttribute("aria-label", `Open ${agent.name}`);
  }

  // ---- where it lives: the tab, minimized, the sheet -----------------------------------------------------------------------------
  /** The wrapper's state: off (not this tab, or not a player), open (the column), min (the pill); the phone's sheet is separate. @rule 106.3 */
  function place() {
    const on = live();   // every page of the game a signed-in player can be on has him (the launcher is the same everywhere)
    root.dataset.chat = !on ? "off" : S.open ? "open" : "min";
    root.dataset.sheet = on && S.sheet ? "open" : "closed";
    if (fab) fab.hidden = !on;
    if (col) col.hidden = !on;
    if (on) drawFab();
    document.body.classList.toggle("chat-sheet", !!(on && S.sheet && !desktop()));
  }
  /** Called when the tab or the player changes. @rule 106.3 */
  async function sync(tab, reread) {
    const entering = tab !== S.tab;
    S.tab = tab;
    S.open = remembered();
    place();
    if (live()) {
      if (!S.loaded && !S.loading) { draw(); await load(); }   // the empty window first: the other agent's must not stay on screen while this one loads
      else if (entering || reread) await readState();   // the day, the lock or the cap may have changed since this was drawn
      else draw(true);
    }
  }
  /** The window's state again (the cap, the lock, the day) without touching the log; the lines the server has since the last one are added. @rule 106.7, 107.1 */
  async function readState() {
    const at = S.scope;
    const r = await api(historyPath(at));
    if (r.ok && S.scope === at) {   // an answer that comes back after the window moved to another ticket is that ticket's no longer (rule 801.6)
      S.state = r.data.state; strip(r.data);
      if (r.data.slips) S.slips = { ...S.slips, ...r.data.slips };
      if (r.data.live !== undefined) S.live = r.data.live;
      const have = new Set(S.msgs.map((m) => m.id));
      for (const m of r.data.messages) if (!have.has(m.id)) S.msgs.push(m);
    }
    draw(true);
  }
  /** `typing` false: opened by a tap on the corner pill or the Summary bar, not to write (a phone's sheet then opens without the keyboard). */
  function open(typing = true) {
    if (desktop()) { S.open = true; remember(true); } else S.sheet = true;
    place(); draw(true);   // it was drawn while hidden, so it has no place to keep: start at the end
    // the composer's focus folds the strip away on a phone, so a sheet opened just to look (the pill, the bar) leaves the box alone and the strip is there until the player taps it
    const ta = col && col.querySelector("#chatText"); if (ta && (desktop() || typing)) ta.focus();
  }
  /** Close (the sheet) or Minimize (the column): the player put the window away. A pick still loading (attach) must not open it again over that. @rule 106.3 */
  function putAway() { S.awaySeq++; S.sheet = false; }
  function minimize() { S.open = false; putAway(); remember(false); place(); }

  // ---- loading and sending --------------------------------------------------------------------------------------------------------
  /**
   * Your history with him, and the window's state. While it is out `LOAD` is its promise: send() waits for it, because the answer REPLACES the lines and the slips,
   * so a message sent while the read was out had its line and its new slip wiped by the older picture coming back (CI, browser-propose-bar.py:242: the slip never
   * showed, always on a second visit whose read is the slow one, as it checks the draft again). @rule 106.7
   */
  let LOAD = null;
  function load() {
    const p = readHistory().finally(() => { if (LOAD === p) LOAD = null; });
    LOAD = p;
    return p;
  }
  async function readHistory() {
    if (!live()) return;
    S.loading = true;
    const asked = S.ticket;
    const r = await api(historyPath(asked || undefined));
    S.loading = false;
    // a ticket picked while this first read was out ("Commission something", "Talk to Gremlin"): its answer is the other conversation's, so only the window's state is kept and that ticket's own log is read (rule 801.6)
    if (r.ok && (S.ticket || null) !== (asked || null)) {
      S.state = r.data.state; strip(r.data); S.slips = r.data.slips || {}; S.live = r.data.live || null; S.loaded = true; S.err = "";
      await showScope(S.ticket);
      draw();
      return;
    }
    if (r.ok) { S.msgs = r.data.messages; S.next = r.data.next; S.state = r.data.state; strip(r.data); S.slips = r.data.slips || {}; S.live = r.data.live || null; S.loaded = true; S.err = ""; S.scope = r.data.ticket || null; } else S.err = (r.data && r.data.error) || "Something went wrong.";
    // the ticket the last turns were about stays on the slip; the box is attached to it only while it is still a draft
    const lastTicket = S.ticket || S.scope || ([...S.msgs].reverse().find((m) => m.ticket) || {}).ticket;
    if (lastTicket) await loadSlip(lastTicket, !S.ticket);
    // a ticket that can't take a message any more (on the ballot, approved): the window goes back to what was said outside any ticket, not that ticket's log under a box that sends to none
    if (!S.ticket && S.scope) { S.slip = null; await showScope(null); }
    draw();
  }
  /** Shows one conversation: a ticket's (its number) or what was said outside any ticket (null). @rule 801.6 */
  async function showScope(scope) {
    const mine = ++S.seq;
    const r = await api(historyPath(scope || null));
    if (mine !== S.seq) return;   // a later switch is the one that counts
    if (!r.ok) { S.err = (r.data && r.data.error) || "Something went wrong."; S.msgs = []; S.next = null; S.scope = undefined; return; }   // never the old ticket's lines under the new ticket's box
    S.msgs = r.data.messages; S.next = r.data.next; S.state = r.data.state; strip(r.data); S.scope = r.data.ticket || null; S.err = "";
    S.slips = r.data.slips || {}; S.live = r.data.live || null;
  }
  /** The row learns what the ticket page says (a new draft, a title he has just written, a state that moved); a ticket that is no longer live leaves it. @rule 801.6 */
  function noteTicket(t) {
    const rest = S.tickets.filter((x) => x.n !== t.n);
    S.tickets = ["Draft", "Proposed"].includes(t.state) ? [...rest, { n: t.n, title: t.title || "", state: t.state }].sort(byDraftThenNewest) : rest;
  }
  /** The ticket on the slip: yours or nothing. `auto`: it was inferred from the history, so it is attached only if it can still be written. @rule 801.2 */
  async function loadSlip(n, auto) {
    const tok = ++S.slipSeq;
    const r = await api(`/api/tickets/${encodeURIComponent(n)}`);
    if (tok !== S.slipSeq) return;   // a later ticket read is the one that counts: a slow answer for W1 never lands on W2's window (rule 801.6)
    S.slip = r.ok && r.data && r.data.ticket && r.data.ticket.mine ? r.data.ticket : null;
    if (S.slip) noteTicket(S.slip);
    if (!S.slip) S.ticket = null; else if (auto) S.ticket = S.slip.state === "Draft" ? S.slip.n : null;
  }
  /** Scrolling to the top brings in the day before. @rule 106.7 */
  async function onScroll(e) {
    const log = e.target;
    if (S.own && performance.now() < S.own.until && Math.abs(log.scrollTop - S.own.top) < 2) return;   // the redraw's own scrolling is not the player's: it never moves S.stick or loads the day before
    S.stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    if (log.scrollTop > 40 || !S.next || S.loading) return;
    S.loading = true;
    const before = log.scrollHeight, at = S.scope;
    const r = await api(historyPath(at, S.next));
    S.loading = false;
    if (!r.ok || S.scope !== at) return;
    S.msgs = r.data.messages.concat(S.msgs); S.next = r.data.next; if (r.data.slips) S.slips = { ...S.slips, ...r.data.slips };
    draw();
    const l2 = col.querySelector(".ch-log"); if (l2) l2.scrollTop = l2.scrollHeight - before;
  }
  /** One turn: the message goes in, his answer and the ticket page come back. @rule 106.3, 106.7 */
  async function send() {
    const text = S.draft.trim();
    if (!text || S.busy || S.switching) return;   // mid-switch the box's ticket is not yet the one on screen: nothing is sent until the switch lands (rule 801.6)
    if (LOAD) {   // the first read of the history is still out and would replace this message's line and slip when it lands: the send waits for it (busy meanwhile: no second send, no typing)
      S.busy = true; draw();
      try { await LOAD; } catch { /* the read's own error is shown by the read */ } finally { S.busy = false; }
      if (S.switching || S.draft.trim() !== text) { draw(); return; }
    }
    S.busy = true; S.err = ""; S.pin = null;   // a new message is about the newest draft again
    const optimistic = { id: -1, role: "player", body: text, date: S.state ? S.state.date : "", ticket: S.ticket };
    S.msgs.push(optimistic); S.draft = "";
    S.stick = true; draw(true);   // your own message: to the end, and stay there for the answer
    const rule = general() ? S.rule : null;
    optimistic.rule = rule;
    const at = S.scope;   // the answer can take 30 s: if the window has moved to another ticket by then, it is not that window's line (rule 801.6)
    const redraft = general() ? S.redraft : null;
    const r = await api(`/api/chat/${agent.path}`, S.ticket ? { ticket: S.ticket, body: text } : { ...(rule ? { rule } : {}), ...(redraft ? { proposal: redraft } : {}), body: text });
    S.busy = false;
    if (r.ok && r.data.out === "ok") { if (rule) S.rule = null; if (redraft) { S.redraft = null; S.redraftView = null; } }   // the rule rides on the first message that was answered (not at the cap, or when she is out)
    S.msgs = S.msgs.filter((m) => m !== optimistic);
    if (S.scope !== at) { if (r.ok && r.data.state) S.state = r.data.state; draw(); return; }
    if (!r.ok) {
      S.draft = text;
      S.err = (r.data && r.data.error) || "Something went wrong.";
      if (r.status === 423) await load();
      draw();
      return;
    }
    // He moved the message to the other conversation (rule 801.6): the window follows it, and that conversation's own history (the message is in it now) is read
    if (r.data.scope !== undefined && (r.data.scope || null) !== (S.ticket || null)) {
      S.ticket = r.data.scope || null; S.slip = null; S.switching = true;
      try {   // the flag is cleared whatever throws: while it is set, draw() does nothing
        if (r.data.state) S.state = r.data.state;
        strip(r.data);
        await showScope(S.ticket); if (S.ticket) await loadSlip(S.ticket);
      } finally { S.switching = false; }
      if (S.ticket) watchArt();   // a commission opened from the general conversation: its picture may still be drawing (the ticket path below does the same)
      if (r.data.slips) S.slips = { ...S.slips, ...r.data.slips };
      if (r.data.live !== undefined && r.data.live) S.live = r.data.live;
      draw(true);
      if (r.data.ticket && onTicket) await onTicket(r.data.ticket);
      if (onSlip && r.data.slips && Object.keys(r.data.slips).length) await onSlip();
      return;
    }
    // a line the server did not store (he is out, over budget) is shown for this visit only
    for (const m of r.data.messages) S.msgs.push(m);
    strip(r.data);
    if (r.data.state) S.state = r.data.state;
    if (r.data.slips) S.slips = { ...S.slips, ...r.data.slips };
    if (r.data.ticket) { S.slip = r.data.ticket; noteTicket(S.slip); onTicket && (await onTicket(r.data.ticket)); if (S.slip && S.slip.n) { await loadSlip(S.slip.n); watchArt(); } }
    draw();
    if (onSlip && r.data.slips && Object.keys(r.data.slips).length) await onSlip();   // the propose bar shows her newest draft
  }

  // ---- the page's clicks and keys ----------------------------------------------------------------------------------------------------
  root.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-c], #chatfab");
    if (!el || !root.contains(el) || !mine()) return;
    if (el === fab) { open(false); return; }
    const a = el.dataset.c;
    if (a === "min") minimize();
    else if (a === "close") { putAway(); place(); }
    else if (a === "send") await hold(el, send);
    else if (a === "pick") { if (!S.busy && el.dataset.n && el.dataset.n !== S.ticket) await attach(el.dataset.n); }
    else if (a === "pickp") { if (!S.busy && el.dataset.id) await pickProposal(el.dataset.id); }
    else if (a === "opt") { const m = S.msgs[optionsAt()]; const o = m && m.options[Number(el.dataset.i)]; if (o) prefill(o); }
    else if (a === "new") { if (!S.busy && onNew) await hold(el, onNew); }
    else if (a === "detach") { S.ticket = null; S.slip = null; await showScope(null); draw(); }
    else if (a === "detach-rule") { S.rule = null; draw(); }
    else if (a === "detach-redraft") { S.redraft = null; S.redraftView = null; draw(); }
    else if (a === "redraft") { const sl = Object.values(S.slips).find((x) => x && x.n === el.dataset.n) || (S.redraft === el.dataset.n ? S.redraftView : null); const f = sl && sl.result && sl.result.fixes[Number(el.dataset.i)]; if (f) await redraft(el.dataset.n, f, sl); }
    else if (a === "lock" || a === "unlock") await hold(el, () => lockOrUnlock(el.dataset.id, a === "lock" ? "confirm" : "withdraw"));
    else if (a === "lockt" || a === "unlockt") await hold(el, () => lockTicket(el.dataset.n, a === "lockt" ? "confirm" : "withdraw"));
    else if (a === "rdopen" || a === "rdcancel") { const rk = `${el.dataset.n}|${String(el.dataset.name || "").toLowerCase()}`; if (a === "rdopen") S.rd[rk] = S.rd[rk] || ""; else delete S.rd[rk]; S.artErr[String(el.dataset.name || "").toLowerCase()] = ""; draw(); if (a === "rdopen") { const f = col.querySelector("input[data-rd]"); if (f) f.focus(); } }
    else if (a === "redraw") await hold(el, () => redrawEntry(el.dataset.n, el.dataset.name));
  });
  root.addEventListener("input", (e) => {
    if (e.target.dataset && e.target.dataset.rd !== undefined) {   // the redraw's note: kept in the state, so a redraw of the window gives it back; Redraw waits for words (rule 801.11)
      S.rd[e.target.dataset.rd] = e.target.value;
      const go = e.target.closest(".rdnote") && e.target.closest(".rdnote").querySelector('[data-c="redraw"]'); if (go) go.disabled = !e.target.value.trim();
      return;
    }
    if (e.target.id !== "chatText" || !mine()) return;
    S.draft = e.target.value; autosize(e.target);
    const b = col.querySelector('[data-c="send"]'); if (b) b.disabled = S.busy || !S.draft.trim();
  });
  // The strip is folded (class "kb" on the column, CSS in site.css) while the composer has focus on a phone. It comes back only when nothing is pressing: a
  // blur caused by the press on a control in the log (Lock it in, an option, a pill) must not move the log between press and click, so while a pointer is down
  // in the window the strip stays folded, and it unfolds a moment after the pointer is up, once that click has run. A blur with no pointer down (the keyboard
  // dismissed, the box taken away) unfolds at the next frame. A log that was at its end stays at its end; one scrolled up keeps its place.
  let down = false, unfoldTimer = 0;
  const typing = () => !!col && col.querySelector("#chatText") === document.activeElement;
  function unfold() {
    clearTimeout(unfoldTimer);
    if (!col || down || typing() || !col.classList.contains("kb")) return;
    col.classList.remove("kb");
    const log = col.querySelector(".ch-log");
    if (log && S.stick !== false) { log.scrollTop = log.scrollHeight; own(log); }
  }
  root.addEventListener("focusin", (e) => { if (e.target.id === "chatText") { clearTimeout(unfoldTimer); col.classList.add("kb"); } });
  root.addEventListener("focusout", (e) => { if (e.target.id === "chatText") requestAnimationFrame(unfold); });   // next frame: a redraw that puts the box back has refocused it by then
  root.addEventListener("pointerdown", () => { down = true; clearTimeout(unfoldTimer); });
  const released = () => { if (!down) return; down = false; unfoldTimer = setTimeout(unfold, 400); };   // the click follows the pointer-up at once; the fold ends after it
  document.addEventListener("pointerup", released); document.addEventListener("pointercancel", released);
  root.addEventListener("keydown", (e) => {
    if (!mine()) return;
    if (e.target.id === "chatText" && e.key === "Enter" && !e.shiftKey && desktop()) { e.preventDefault(); send(); }
    if (e.target.dataset && e.target.dataset.rd !== undefined && e.key === "Enter") { e.preventDefault(); const go = e.target.closest(".rdnote").querySelector('[data-c="redraw"]'); if (go && !go.disabled) go.click(); }
    if (e.key === "Escape" && S.sheet) { putAway(); place(); }
  });
  // The phone's keyboard shrinks the visual viewport, not the layout one: keep the sheet on the visible bottom so its header stays in view and the composer above the keys.
  const vv = window.visualViewport;
  function fitSheet() {
    if (!vv) return;
    root.style.setProperty("--vv-h", vv.height + "px");
    root.style.setProperty("--vv-b", Math.max(0, window.innerHeight - vv.height - vv.offsetTop) + "px");
  }
  if (vv) { vv.addEventListener("resize", fitSheet); vv.addEventListener("scroll", fitSheet); fitSheet(); }
  if (window.matchMedia) matchMedia("(min-width: 900px)").addEventListener?.("change", () => { S.sheet = false; place(); });

  /** A P-pill: that proposal's slip, in the general conversation (where it was made), whichever conversation the window was in. @rule 103.1, 801.6 */
  async function pickProposal(id) {
    S.pin = id;
    ++S.pickSeq; S.slipSeq++;   // a ticket pick still reading is not this window's any more (rule 801.6)
    if (S.ticket || S.scope || !S.slips[id]) { S.ticket = null; S.slip = null; S.switching = true; try { await showScope(null); } finally { S.switching = false; } }
    draw(true);
  }
  /** Lock it in = confirm (103.2), Unlock = withdraw (103.3): the player's own click on the proposal routes, costing no message. @rule 103.2, 103.3 */
  async function lockOrUnlock(id, what) {
    if (!id || S.locking) return;
    S.lockErr[id] = "";
    S.locking = true;
    const r = await api(`/api/proposals/${encodeURIComponent(id)}/${what}`, {});
    S.locking = false;
    if (!r.ok) S.lockErr[id] = (r.data && r.data.error) || "Something went wrong.";
    await readState();
    if (onProposals) await onProposals();
  }
  /**
   * Lock it in / Unlock on a ticket's slip: confirm (801.1) or withdraw its proposal (103.3), the player's own click, costing no message. The slip is read again
   * from the server, so it shows what is true; the Workshop and the strip follow. @rule 801.1, 103.3, 801.7
   */
  async function lockTicket(n, what) {
    if (!n || S.locking) return;
    S.lockErr[n] = ""; S.locking = true;
    let r, page = null;
    try {
      const unlockId = what === "withdraw" ? S.slip && S.slip.n === n && S.slip.unlock_id : null;
      if (what === "withdraw" && !unlockId) return;
      r = await api(what === "confirm" ? `/api/tickets/${encodeURIComponent(n)}/confirm` : `/api/proposals/${encodeURIComponent(unlockId)}/withdraw`, {});
      if (!r.ok) S.lockErr[n] = (r.data && r.data.error) || "Something went wrong.";
      // the ticket's page is read again, but it only replaces the slip if the window is still on that ticket: a player who picked another one while the request was out keeps that one (rule 801.6)
      const pr = await api(`/api/tickets/${encodeURIComponent(n)}`);
      page = pr.ok && pr.data && pr.data.ticket && pr.data.ticket.mine ? pr.data.ticket : null;
      if (page) { noteTicket(page); if (S.slip && S.slip.n === n) S.slip = page; }
    } finally { S.locking = false; }
    if (page && onTicket) await onTicket(page);
    await readState();
    if (onProposals) await onProposals();
  }
  /** Redraw from the slip: the entry is drawn again from the player's note (one of his messages, rule 106.7), and the slip watches until the picture lands. @rule 801.2, 801.11, 106.7 */
  async function redrawEntry(n, name) {
    const key = String(name || "").toLowerCase(), rk = `${n}|${key}`, note = String(S.rd[rk] || "").trim();
    if (!n || !name || S.artBusy || !note) return;
    S.artBusy = true; S.artErr[key] = "";
    try {
      const r = await api(`/api/tickets/${encodeURIComponent(n)}/art`, { entry: name, action: "redraw", note });
      if (r.ok && r.data && r.data.ticket) { delete S.rd[rk]; if (S.slip && S.slip.n === n) S.slip = r.data.ticket; } else S.artErr[key] = (r.data && r.data.error) || "Something went wrong.";
    } finally { S.artBusy = false; }
    draw();
    watchArt();
    if (S.slip && onTicket) await onTicket(S.slip);
    await readState();   // the counter moved
  }
  /**
   * A ticket page changed somewhere else (the card locked, unlocked or redrew it): when the slip is that ticket's it follows, so it never says DRAFT over a locked one. @rule 801.2
   */
  function showTicket(t) {
    if (!t || !S.slip || S.slip.n !== t.n || !t.mine) return;
    S.slip = t; noteTicket(t); draw(); watchArt();
  }
  /** A rule card's "Propose a change": the window opens in the general conversation with that rule riding on the next message. @rule 103.1 */
  async function attachRule(num, o = {}) {
    S.rule = num || null;
    if (S.ticket) { S.ticket = null; S.slip = null; if (S.loaded) await showScope(null); }
    if (o.open) open(); else draw();
  }
  /** A not-applied proposal's fix (rule 107.7): the window opens in the general conversation with the redraft in the box, unsent, and that proposal riding on the next message. @rule 107.7 */
  async function redraft(n, fix, view) {
    S.redraft = n; S.redraftView = view || null; S.rule = null;
    if (S.ticket) { S.ticket = null; S.slip = null; if (S.loaded) await showScope(null); }
    open();
    if (!S.draft.trim() || S.draft === S.filled) S.draft = S.filled = `Redraft ${n}: ${String(fix || "")}`.slice(0, 2000);   // the player's own words in the box are never overwritten
    draw(true);
    const ta = col && col.querySelector("#chatText"); if (ta && mine()) ta.focus();
  }
  /** A ticket is what the next messages are about (and the window opens on it). @rule 801.2 */
  async function attach(n, o = {}) {
    const pick = ++S.pickSeq, away = S.awaySeq;   // `away`: whether the player puts the window away while the reads are out
    S.ticket = n || null; S.pin = null;
    S.switching = true;   // send() waits: the box's ticket changes now, the slip and conversation on screen only when the reads land
    S.slipSeq++;   // an in-flight ticket read from before this pick is not this ticket's
    try {
      if (n) await loadSlip(n); else S.slip = null;
      if (pick !== S.pickSeq) return;   // two quick picks: the later one finishes the switch, so the box, the slip and the conversation stay on one ticket (rule 801.6)
      const switched = S.loaded && S.scope !== (S.ticket || null);
      if (switched) await showScope(S.ticket);   // the window shows this ticket's conversation (rule 801.6)
      if (pick !== S.pickSeq) return;
      S.switching = false;
      if (o.open && away === S.awaySeq) open(); else draw(switched);   // a Close tapped while this was loading stays closed (it re-opened the sheet under the player's finger)
    } finally {
      if (pick === S.pickSeq) S.switching = false;
    }
  }
  /** Can he be reached? True until the server says there is no key. @rule 106.3 */
  const ready = () => !S.state || S.state.ready !== false;
  return { sync, attach, attachRule, redraft, showTicket, open, load, minimize, ready, prefill, state: () => S, draw, drawBar, barHTML, reduced };
}
