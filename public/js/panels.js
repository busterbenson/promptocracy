// The site's panels a rule turns on (rule 702.1; capability `site-panels`; Rickshaw's The Day Info Card, 405.1): what GET /api/panels says the signed-in player sees now, drawn.
//   const P = createPanels({ api, rpill })
//     api(path)   the page's fetch helper, answers {ok, data}      rpill(n)   a rule number as a pill the page opens a preview of
//   P.load()      reads /api/panels (a visitor, a non-player and a game whose rules have no panel get none; a failed read leaves none)
//   P.cardHTML()  the Day Info Card, or "" when no rule turned it on (its slot is then hidden): an emoji, the Era number, the day number and the rules active because of the moon
// Everything on a panel is data a rule gave and the server checked; it is escaped here too. No text but labels and data: no captions, no hints.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createPanels({ api, rpill = (n) => esc(n), epoch = () => 0 }) {
  const S = { list: [], read: 0 };

  /** @rule 702.1 */
  async function load() {
    const began = epoch();   // what the page had changed itself when this read began: the Inventory Bar ignores an answer older than its player's last reorder
    const r = await api("/api/panels");
    S.read = began;
    S.list = r.ok && r.data && Array.isArray(r.data.panels) ? r.data.panels : [];
  }
  /** The panel of a kind, or undefined. @rule 702.1 */
  const get = (kind) => S.list.find((p) => p.panel === kind);

  /** The Day Info Card (rule 405.1 of Rickshaw): emoji, Era, day, and the moon's rules as pills (a label only when there are some). @rule 702.1 */
  function cardHTML() {
    const p = get("day-info-card");
    if (!p) return "";
    const rules = Array.isArray(p.rules) ? p.rules : [];
    return `<section class="panelcard" data-panel="day-info-card" aria-label="${esc(p.entry && p.entry.name || "Day info card")}">`
      + `<div class="pc-main"><span class="pc-emoji" role="img" aria-label="Moon">${esc(p.emoji)}</span>`
      + (p.era != null ? `<span class="pc-era">Era ${esc(p.era)}</span>` : "") + (p.day != null ? `<span class="pc-day">Day ${esc(p.day)}</span>` : "") + `</div>`
      + (rules.length ? `<div class="pc-rules"><span class="pc-l">Moon rules</span>${rules.map((n) => rpill(n)).join("")}</div>` : "") + `</section>`;
  }
  return { load, cardHTML, get, list: () => S.list, read: () => S.read };
}
