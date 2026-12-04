// The newsletter at the top of the Summary tab (rule 106.1; capability `newsletter`; Rickshaw's The Daily Gremlin, 208.1): today's issue, written by Gremlin after the night, for anyone (a visitor too). Read-only.
//   const N = createNewsletter({ api })
//   N.load()   reads /api/newsletter      N.html()   the article, or "" when today has no issue (the slot is then hidden)
//   N.watch(onIssue)   while the server says today's issue is still being written (`pending`), asks again every `pollMs` (a minute) up to 20 times; onIssue() runs when it arrives.
//                      The issue is written by the night's tick a few minutes after the day opens, so a page open across midnight would otherwise never show it.
// The text is plain: escaped, paragraphs split on blank lines, no markdown rendered, no "read more" (an issue is at most 1500 characters).
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createNewsletter({ api, pollMs = 60000 }) {
  const S = { issue: null, pending: false, tries: 0, day: null, timer: null };

  /** @rule 106.1 */
  async function load() {
    const r = await api("/api/newsletter");
    S.issue = r.ok && r.data && r.data.issue && r.data.issue.text ? r.data.issue : null;
    S.pending = !!(r.ok && r.data && r.data.pending);
  }

  /** @rule 106.1 */
  function watch(onIssue) {
    if (!S.pending || S.timer || S.tries >= 20) return;
    S.timer = setInterval(async () => {
      S.tries++;
      const had = !!S.issue;
      try { await load(); } catch { S.pending = false; }
      if (!S.pending || S.tries >= 20) { clearInterval(S.timer); S.timer = null; }
      if (!had && S.issue) onIssue();
    }, pollMs);
  }

  /** A new day starts the count again. @rule 106.1 */
  function day(n) { if (n !== S.day) { S.day = n; S.tries = 0; } }

  /** @rule 106.1 */
  function html() {
    const i = S.issue;
    if (!i) return "";
    const heading = `${i.title} · Day ${i.day}`;
    return `<article class="sw news" aria-label="${esc(heading)}"><h2>${esc(heading)}</h2>${String(i.text).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("")}</article>`;
  }

  return { load, html, watch, day };
}
