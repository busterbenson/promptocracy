// History's per-day list: under each past day, its counted proposals and commissions, newest day first. A row is the P-pill (and the
// W-pill of a commission's ticket), the proposer's pill and the one sentence the server wrote (src/lib/history.js): what it was, how it came
// out and the count. The pills open the cards the site already has. Read-only.
// The night's rulings (rule 106.5) sit in the day whose night made them, after that day's rows, one collapsed line each (its number, the question,
// its rule pills); a tap opens the ruling's text. A day with a ruling and no counted proposal is still a day here.
//   const H = createHistory({ api, pill, rpill, pPill, wPill, rulings })
//     pill(by, mine)   the player pill        rpill(n)   a rule pill        pPill(p)   the P-pill (a button when it has a card)
//     wPill(n)         the ticket pill        rulings()  [{day, n, question, relies_on, text}] from /api/game
//   H.load()   reads /api/history (the newest days)      H.more()   the next older days      H.html()   the list
//   H.open("9-1")   opens that ruling (kept across redraws)      H.toggled(el)   remembers a <details> the reader opened or closed
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createHistory({ api, pill, rpill, pPill, wPill, rulings = () => [] }) {
  const S = { days: null, next: null, err: "", busy: false, open: new Set() };

  /** @rule 104.4 */
  async function load() {
    const r = await api("/api/history");
    if (r.ok) { S.days = r.data.days; S.next = r.data.next; S.err = ""; } else S.err = (r.data && r.data.error) || "Something went wrong.";
  }
  /** @rule 104.4 */
  async function more() {
    if (S.next == null || S.busy) return;
    S.busy = true;
    const r = await api(`/api/history?before=${S.next}`);
    S.busy = false;
    if (r.ok) { S.days = (S.days || []).concat(r.data.days); S.next = r.data.next; S.err = ""; } else S.err = (r.data && r.data.error) || "Something went wrong.";
  }

  // The sentence is plain text; its rule numbers ("rule 402", "clause 402.1") become rule pills.
  const withPills = (s) => esc(s).replace(/\b(rules?|clauses?) (\d{3}(?:\.\d+)?)\b/g, (m, w, n) => `${w} ${rpill(n)}`);

  /** The P-pill: an enacted new rule opens the rule under its new number (its P-number's card is gone once it is in the rules). */
  function pillOf(p) {
    if (p.kind === "add" && p.status === "enacted" && p.new_num) return `<button type="button" class="ppill" data-seecard="${esc(String(p.new_num).split(".")[0])}" aria-label="Open rule ${esc(p.new_num)}">${esc(p.n)}</button>`;
    // a new rule that never made it into the rules has no card to open (its ghost card only lives while it's on the ballot): a plain pill, its sentence says what it was
    if (p.kind === "add") return `<span class="ppill">${esc(p.n)}</span>`;
    return pPill(p);
  }
  /** @rule 104.4, 801.2 */
  function row(p) {
    return `<li class="hrow" data-pn="${esc(p.n)}"><span class="hpills">${pillOf(p)}${p.ticket ? wPill(p.ticket.n) : ""}${pill(p.by, p.mine)}</span><span class="hsent">${withPills(p.sentence)}</span></li>`;
  }
  /** One ruling, collapsed to its number, its question and its rule pills; open, its text. @rule 106.5 */
  function rulingRow(r) {
    const k = `${r.day}-${r.n}`;
    return `<details class="hrr" id="ruling-${k}" data-ruling="${k}"${S.open.has(k) ? " open" : ""}><summary><span class="hrn">Ruling ${k}</span><span class="hrq">${esc(r.question)}</span><span class="hrp">${(r.relies_on || []).map((n) => rpill(String(n))).join(" ")}</span></summary><p class="hrt">${esc(r.text)}</p></details>`;
  }
  /** @rule 104.4, 106.5 */
  function html() {
    if (S.err && !S.days) return `<p class="notice err" role="alert">${esc(S.err)}</p>`;
    if (!S.days) return "";
    const ruled = (Array.isArray(rulings()) ? rulings() : []).filter((r) => r && Number.isInteger(r.day) && Number.isInteger(r.n));
    const items = new Map(S.days.map((d) => [d.day, d.items]));
    for (const r of ruled) if (!items.has(r.day)) items.set(r.day, []);
    const days = [...items.keys()].sort((a, b) => b - a).map((d) => {
      const rows = items.get(d), rs = ruled.filter((r) => r.day === d).sort((a, b) => a.n - b.n);
      return `<section class="hday" aria-label="Day ${esc(d)}"><h3 class="hrh">Day ${esc(d)}</h3>${rows.length ? `<ul class="hrows">${rows.map(row).join("")}</ul>` : ""}${rs.length ? `<div class="hrul">${rs.map(rulingRow).join("")}</div>` : ""}</section>`;
    }).join("");
    const rest = S.next != null ? `<button type="button" class="linkbtn" data-hmore>Earlier days</button>` : "";
    return `${days}${rest}${S.err ? `<p class="notice err" role="alert">${esc(S.err)}</p>` : ""}`;
  }
  const open = (k) => { S.open.add(k); };
  const toggled = (el) => { const k = el && el.dataset && el.dataset.ruling; if (k) el.open ? S.open.add(k) : S.open.delete(k); };
  return { load, more, html, open, toggled };
}
