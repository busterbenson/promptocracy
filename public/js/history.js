// History's per-day list: every day that has ended, newest first (a day with an empty ballot is a day too), each with its counted proposals and commissions, that night's public History lines and that night's newsletter
// issue, collapsed. A row is the P-pill (and the
// W-pill of a commission's ticket), the proposer's pill and the one sentence the server wrote (src/lib/history.js): what it was, how it came
// out and the count. The pills open the cards the site already has. Read-only.
// The night's rulings (rule 106.5) sit in the day whose night made them, after that day's rows, one collapsed line each (its number, the question,
// its rule pills); a tap opens the ruling's text. A day with a ruling and no counted proposal is still a day here; a ruling's day the list has not loaded yet shows the ruling alone, with no ballot line (issue #240).
// The night lines are the public History's own words; the issue is the newsletter that told that night (`compact` is newsletter.js's collapsed copy of it).
//   const H = createHistory({ api, pill, rpill, pPill, wPill, rulings, issue })
//     pill(by, mine)   the player pill        rpill(n)   a rule pill        pPill(p)   the P-pill (a button when it has a card)
//     wPill(n)         the ticket pill        rulings()  [{day, n, question, relies_on, text}] from /api/game
//     issue(i)   an issue's collapsed copy, or ""
//   H.load()   reads /api/history (the newest days)      H.more()   the next older days      H.html()   the list
//   H.loadLatest()   reads the newest ended day alone      H.latestHTML()   that day, as the Summary's column shows it (its issue is the card above it, so it is left out)
//   H.open("9-1")   opens that ruling (kept across redraws)      H.toggled(el)   remembers a <details> the reader opened or closed
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createHistory({ api, pill, rpill, pPill, wPill, rulings = () => [], issue = () => "" }) {
  const S = { days: null, next: null, err: "", busy: false, open: new Set(), latest: null };

  /** @rule 104.4 */
  async function load() {
    const r = await api("/api/history");
    if (r.ok) { S.days = r.data.days; S.next = r.data.next; S.err = ""; } else S.err = (r.data && r.data.error) || "Something went wrong.";
  }
  /** The newest ended day alone, for the Summary. @rule 104.4 */
  async function loadLatest() {
    const r = await api("/api/history?days=1");
    if (r.ok && r.data && r.data.days) S.latest = r.data.days[0] || null;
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
  function rulingRow(r, withId = true) {
    const k = `${r.day}-${r.n}`;
    return `<details class="hrr"${withId ? ` id="ruling-${k}"` : ""} data-ruling="${k}"${S.open.has(k) ? " open" : ""}><summary><span class="hrn">Ruling ${k}</span><span class="hrq">${esc(r.question)}</span><span class="hrp">${(r.relies_on || []).map((n) => rpill(String(n))).join(" ")}</span></summary><p class="hrt">${esc(r.text)}</p></details>`;
  }
  /** A night's public History lines, quiet: the one line each, rule numbers as pills. @rule 104.4 */
  const nightHTML = (d) => (d.night && d.night.length ? `<ul class="hnight" aria-label="Night of day ${esc(d.day)}">${d.night.map((t) => `<li>${withPills(t)}</li>`).join("")}</ul>` : "");
  /** One day: its ballot (or that it was empty), its rulings, that night's lines and, in History, that night's issue collapsed. @rule 104.4, 106.1, 106.5 */
  function dayHTML(d, rows, rs, withIssue) {   // History's own days carry the ruling ids (a link lands on one); the Summary's copy of the latest day does not, so an id is on the page once
    return `<section class="hday" aria-label="Day ${esc(d.day)}"><h3 class="hrh">Day ${esc(d.day)}</h3>${rows.length ? `<ul class="hrows">${rows.map(row).join("")}</ul>` : d.unloaded ? "" : `<p class="mnote hnone">Nothing was on the ballot.</p>`}${rs.length ? `<div class="hrul">${rs.map((r) => rulingRow(r, withIssue)).join("")}</div>` : ""}${nightHTML(d)}${withIssue ? issue(d.issue) : ""}</section>`;
  }
  const rulingsOf = () => (Array.isArray(rulings()) ? rulings() : []).filter((r) => r && Number.isInteger(r.day) && Number.isInteger(r.n));
  /** @rule 104.4, 106.1, 106.5 */
  function html() {
    if (S.err && !S.days) return `<p class="notice err" role="alert">${esc(S.err)}</p>`;
    if (!S.days) return "";
    const ruled = rulingsOf();
    const byDay = new Map(S.days.map((d) => [d.day, d]));
    for (const r of ruled) if (!byDay.has(r.day)) byDay.set(r.day, { day: r.day, items: [], night: [], issue: null, unloaded: true });   // a ruling's day the list has not loaded (it is older than the page): its ballot is unknown, not empty, so it says nothing of the ballot until the day is loaded
    const days = [...byDay.keys()].sort((a, b) => b - a).map((n) => {
      const d = byDay.get(n);
      return dayHTML(d, d.items, ruled.filter((r) => r.day === n).sort((a, b) => a.n - b.n), true);
    }).join("");
    const rest = S.next != null ? `<button type="button" class="linkbtn" data-hmore>Earlier days</button>` : "";
    return `${days}${rest}${S.err ? `<p class="notice err" role="alert">${esc(S.err)}</p>` : ""}`;
  }
  /** The newest ended day for the Summary's column: no issue (it is the card above, today's). @rule 104.4, 106.5 */
  function latestHTML() {
    const d = S.latest;
    if (!d) return "";
    return dayHTML(d, d.items, rulingsOf().filter((r) => r.day === d.day).sort((a, b) => a.n - b.n), false);
  }
  const open = (k) => { S.open.add(k); };
  const toggled = (el) => { const k = el && el.dataset && el.dataset.ruling; if (k) el.open ? S.open.add(k) : S.open.delete(k); };
  return { load, loadLatest, more, html, latestHTML, open, toggled };
}
