// The newsletter (rule 106.1; capability `newsletter`; Rickshaw's The Daily Gremlin, 208.1): the issue Gremlin writes after the night, for anyone (a visitor too), and the comments under it (rule 805.1).
//   const N = createNewsletter({ api, me, pill, when, redraw, pollMs })
//     me()   the signed-in player or null (a visitor, or someone signed in who has not joined, has no Comment control)     pill(by)   the player pill     when(iso)   a short date     redraw()   called after a change
//   N.load()   reads /api/newsletter (and the issue's comments)      N.html()   today's card, or "" when today has no issue (the slot is then hidden)
//   N.watch(onIssue)   while the server says today's issue is still being written (`pending`), asks again every `pollMs` (a minute) up to 20 times; onIssue() runs when it arrives.
//                      The issue is written by the night's tick a few minutes after the day opens, so a page open across midnight would otherwise never show it.
//   N.compact(issue)   History's copy of an issue (from /api/history): collapsed to the masthead, its first line and its comment count; open, the whole issue and its comments
//   N.bind(el)   once per panel the cards are drawn into (its clicks, typing and opening are handled here)      N.day(n)   a new day starts the polling count again
// An issue's comments are the comments of its Gremlin note (migration 0040): read from /api/notes/<id>, posted to /api/notes/<id>/comments, so the notes rules apply as they are (the postNote hook, the midnight lock,
// 2000 characters, Gremlin answers a comment that names him, the moderator's hide). An issue with no note (a game with no notes) has no comments and no control. The text is plain: escaped, paragraphs split on blank lines.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createNewsletter({ api, me = () => null, pill = () => "", when = () => "", redraw = () => {}, pollMs = 60000 }) {
  const S = { issue: null, pending: false, tries: 0, day: null, timer: null, threads: {}, draft: {}, form: null, busy: false, err: "", open: new Set() };

  /** The comments of a note: the shown comments, and whether this viewer may add one. @rule 805.1 */
  async function thread(id) {
    const r = await api(`/api/notes/${id}`);
    if (r.ok && r.data && r.data.note) { S.threads[id] = { comments: r.data.note.comments || [], can: r.data.can && r.data.can.post || { allowed: false, reason: "" } }; wait(); } else delete S.threads[id];
  }

  /** @rule 106.1, 805.1 */
  async function load() {
    const r = await api("/api/newsletter");
    S.issue = r.ok && r.data && r.data.issue && r.data.issue.text ? r.data.issue : null;
    S.pending = !!(r.ok && r.data && r.data.pending);
    if (S.issue && S.issue.note) await thread(S.issue.note);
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

  // Gremlin answers a comment that names him (rule 805.2): while one of my comments is marked reply_pending, ask again every 2.5 s (the server stops marking it after a minute) and paint his answer when it lands.
  let poll = null, polls = 0;
  const pendingIds = () => Object.keys(S.threads).filter((id) => S.threads[id].comments.some((c) => c.reply_pending));
  function wait() {
    const ids = pendingIds();
    if (!ids.length) { polls = 0; return; }
    if (poll || polls++ > 40) return;
    poll = setTimeout(async () => {
      poll = null;
      try { for (const id of pendingIds()) await thread(id); } catch { /* the next tick asks again */ }
      redraw();
      wait();
    }, 2500);
  }

  /** A new day starts the count again. @rule 106.1 */
  function day(n) { if (n !== S.day) { S.day = n; S.tries = 0; } }

  const paras = (text) => String(text).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("");
  const heading = (i) => `${i.title} · Day ${i.day}`;
  const author = (c) => (c.by ? pill(c.by, false) : `<span class="plpill npc">${c.author === "gremlin" ? "Gremlin" : "Chalant"}</span>`);

  /** The comments under an issue and, for a player who has joined, the Comment control. Nothing for an issue with no note. @rule 805.1 */
  function comments(i) {
    const t = i.note && S.threads[i.note];
    if (!t) return "";
    const list = t.comments.length ? `<ul class="ncomments">${t.comments.map((c) => `<li class="ncomment" data-comment="${esc(c.id)}">${author(c)}<span class="mnote mono">${c.day ? `Day ${esc(c.day)} · ` : ""}${esc(when(c.at))}</span><p>${esc(c.body)}</p>${c.reply_pending ? `<p class="mnote gwait" role="status">Gremlin is looking at it…</p>` : ""}</li>`).join("")}</ul>` : "";
    let control = "";
    if (me()) {
      const off = S.busy || !t.can.allowed;
      control = S.form === i.note
        ? `<div class="pf nbform"><label for="nwC${esc(i.note)}">Comment</label><textarea id="nwC${esc(i.note)}" data-news-text="${esc(i.note)}" rows="2" maxlength="2000"${off ? " disabled" : ""}>${esc(S.draft[i.note] || "")}</textarea>${t.can.allowed ? "" : `<p class="mnote">${esc(t.can.reason || "")}</p>`}${S.err ? `<p class="notice err" role="alert">${esc(S.err)}</p>` : ""}<div class="row"><button class="btn small ghost" type="button" data-news="post" data-id="${esc(i.note)}"${off ? " disabled" : ""}>Post</button></div></div>`
        : `<button type="button" class="linkbtn" data-news="open" data-id="${esc(i.note)}">Comment</button>`;
    }
    return list || control ? `<div class="nthread">${list}${control}</div>` : "";
  }

  /** Today's card: the masthead and Day as its heading, the text, and the comments. @rule 106.1, 805.1 */
  function html() {
    const i = S.issue;
    if (!i) return "";
    return `<article class="sw news" aria-label="${esc(heading(i))}" data-news-card="${esc(i.day)}"><h2>${esc(heading(i))}</h2>${paras(i.text)}${comments(i)}</article>`;
  }

  /** History's copy: a <details>, collapsed to the masthead, the first line and how many comments; its comments are read when it first opens. @rule 106.1, 805.1 */
  function compact(i) {
    if (!i || !i.text) return "";
    const first = String(i.text).trim().split(/\n/, 1)[0];
    const n = i.note && S.threads[i.note] ? S.threads[i.note].comments.length : Number(i.comments) || 0;
    const isOpen = S.open.has(i.day);
    return `<details class="hnews" data-news-day="${esc(i.day)}"${i.note ? ` data-news-note="${esc(i.note)}"` : ""}${isOpen ? " open" : ""}><summary><span class="hnt">${esc(heading(i))}</span>${n ? `<span class="mnote mono">${n} ${n === 1 ? "comment" : "comments"}</span>` : ""}<span class="hnl">${esc(first)}</span></summary><div class="hnb">${paras(i.text)}${isOpen ? comments(i) : ""}</div></details>`;
  }

  /** Posts the comment typed under `id`. @rule 805.1 */
  async function post(id) {
    if (S.busy) return;
    S.busy = true; S.err = ""; redraw();
    try {
      const r = await api(`/api/notes/${id}/comments`, { body: S.draft[id] || "" });
      if (r.ok) { S.draft[id] = ""; S.form = null; await thread(id); if (S.issue && S.issue.note === Number(id)) S.issue.comments = (S.threads[id] || { comments: [] }).comments.length; } else S.err = (r.data && r.data.error) || "Something went wrong.";
    } finally {
      S.busy = false;
      // the board does not redraw a page under a focused textarea (Safari keeps focus there after a tap on Post): let go of it first
      const ae = document.activeElement;
      if (ae && ae.tagName === "TEXTAREA") ae.blur();
      redraw();
    }
  }

  /** The clicks, typing and opening of the cards drawn into `el`. @rule 805.1 */
  function bind(el) {
    if (!el) return;
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-news]");
      if (!b || b.disabled) return;
      const id = Number(b.dataset.id);
      const ae = document.activeElement;
      if (b.dataset.news === "open") {
        if (ae && el.contains(ae) && ae.tagName === "TEXTAREA") ae.blur();
        S.form = id; S.err = ""; redraw();
        const t = el.querySelector(`#nwC${id}`); if (t) t.focus();
      } else if (b.dataset.news === "post") await post(id);
    });
    el.addEventListener("input", (e) => { const id = e.target && e.target.dataset && e.target.dataset.newsText; if (id) S.draft[id] = e.target.value; });
    // toggle does not bubble: an issue the reader opened stays open through a redraw, and its comments are read the first time it opens
    el.addEventListener("toggle", async (e) => {
      const d = e.target;
      if (!d || !d.matches || !d.matches("details.hnews")) return;
      const day = Number(d.dataset.newsDay);
      if (d.open) {
        const opened = !S.open.has(day);   // a card the redraw draws already open fires toggle too: only the reader's own open redraws, or it would loop
        S.open.add(day);
        const id = Number(d.dataset.newsNote);
        // the reader's own open reads the comments again (others may have commented, the moderator may have hidden one) and draws them;
        // a card the redraw draws open fetches only what was never read, so the redraw cannot loop
        if (id && opened) { await thread(id); redraw(); }
        else if (id && !S.threads[id]) { await thread(id); redraw(); }
      } else S.open.delete(day);
    }, true);
  }

  return { load, html, watch, day, compact, bind };
}
