// The Notes page (rule 805.1): notes anyone in the game can read, comments under them (one level), and a form for a signed-in player. Read /api/notes, post to it.
//   const N = createNotes({ api, me, pill, rpill, when, panel, redraw })
//     me()       the signed-in player or null (a visitor, or someone signed in who has not joined, has no form)     pill(by)   the player pill     rpill(n)   a rule pill     when(iso)   a short date
//     panel()    the element the page is drawn into (its clicks and typing are handled here)     redraw()   called after a change that moved the page
//   N.load()   reads the newest notes      N.html()   the page      N.count()   how many notes are shown (the tab's count)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createNotes({ api, me, pill, rpill, when, panel, redraw }) {
  const S = { data: null, err: "", busy: false, note: "", draft: {}, open: null };

  /** Reads the newest notes, and as many older pages as the page already shows, so a refresh or a post never snaps a reader back to the first 30. @rule 805.1 */
  async function load() {
    const oldest = S.data && S.data.notes.length ? S.data.notes[S.data.notes.length - 1].id : Infinity;   // the first read stops at one page
    const r = await api("/api/notes");
    if (!r.ok) { if (r.status !== 404) S.err = (r.data && r.data.error) || "Something went wrong."; return; }
    let { notes, next } = r.data;
    for (let i = 0; i < 20 && next != null && notes.length && notes[notes.length - 1].id > oldest; i++) {
      const m = await api(`/api/notes?before=${next}`);
      if (!m.ok) break;
      notes = notes.concat(m.data.notes); next = m.data.next;
    }
    S.data = { ...r.data, notes, next }; S.err = ""; tries = 0;   // a read that worked: polling may start over
    watch();
  }
  // Gremlin answers a post that names him (rule 805.2): while a post of mine is marked reply_pending, ask again every 2.5 s (the server stops marking it after a minute) and paint his comment when it lands.
  let timer = null, tries = 0;
  const pending = () => !!S.data && S.data.notes.some((n) => n.reply_pending || n.comments.some((c) => c.reply_pending));
  /** The board never redraws the page under a focused textarea, so while the poster types in one, the notes are swapped in place: every note but the one holding the caret is replaced, and that one only loses its waiting line and takes the new comments. */
  function patch() {
    const ae = document.activeElement, tmp = document.createElement("div");
    tmp.innerHTML = html();
    tmp.querySelectorAll(".nnote").forEach((fresh) => {
      const cur = el.querySelector(`.nnote[data-note-id="${fresh.dataset.noteId}"]`);
      if (!cur) return;
      if (!cur.contains(ae)) { cur.replaceWith(fresh); return; }
      if (!fresh.querySelector(":scope > .gwait")) cur.querySelectorAll(":scope > .gwait").forEach((x) => x.remove());
      const nu = fresh.querySelector(":scope > .ncomments"), old = cur.querySelector(":scope > .ncomments");
      if (nu && old) old.replaceWith(nu); else if (nu) cur.querySelector(":scope > .nbody").after(nu);
    });
  }
  function watch() {
    if (!pending()) { tries = 0; return; }
    if (timer || tries++ > 40) return;   // about 100 s at most: the server stops marking a post after a minute
    timer = setTimeout(async () => {
      timer = null;
      try { await load(); } catch { /* the next tick asks again */ }
      const ae = document.activeElement;
      if (el && ae && el.contains(ae) && ae.tagName === "TEXTAREA") patch();
      redraw();
      watch();
    }, 2500);
  }
  /** @rule 805.1 */
  async function more() {
    if (!S.data || S.data.next == null || S.busy) return;
    S.busy = true;
    const r = await api(`/api/notes?before=${S.data.next}`);
    S.busy = false;
    if (r.ok) { S.data = { ...S.data, notes: S.data.notes.concat(r.data.notes), next: r.data.next, can: r.data.can, count: r.data.count }; S.err = ""; } else S.err = (r.data && r.data.error) || "Something went wrong.";
  }

  // A post's rule numbers ("rule 402", "clause 402.1") become rule pills; the rest is plain text.
  const withPills = (s) => esc(s).replace(/\b(rules?|clauses?) (\d{3}(?:\.\d+)?)\b/g, (m, w, n) => `${w} ${rpill(n)}`);
  const author = (x) => (x.by ? pill(x.by, false) : `<span class="plpill npc">${x.author === "gremlin" ? "Gremlin" : "Chalant"}</span>`);
  const wait = (x) => (x.reply_pending ? `<p class="mnote gwait" role="status">Gremlin is looking at it…</p>` : "");
  const stamp = (x) => `<span class="mnote mono">${x.day ? `Day ${esc(x.day)} · ` : ""}${esc(when(x.at))}</span>`;
  const off = () => S.busy || !S.data.can.post.allowed;
  const reason = () => (S.data.can.post.allowed ? "" : `<p class="mnote">${esc(S.data.can.post.reason || "")}</p>`);

  /** @rule 805.1 */
  function note(n) {
    const comments = n.comments.length ? `<ul class="ncomments">${n.comments.map((c) => `<li class="ncomment" data-comment="${esc(c.id)}">${author(c)}${stamp(c)}<p>${withPills(c.body)}</p>${wait(c)}</li>`).join("")}</ul>` : "";
    let reply = "";
    if (me()) {
      reply = S.open === n.id
        ? `<div class="pf nbform"><label for="nbC${esc(n.id)}">Comment</label><textarea id="nbC${esc(n.id)}" data-nbc="${esc(n.id)}" rows="2" maxlength="2000"${off() ? " disabled" : ""}>${esc(S.draft[n.id] || "")}</textarea>${reason()}<div class="row"><button class="btn small ghost" type="button" data-nb="comment" data-id="${esc(n.id)}"${off() ? " disabled" : ""}>Post</button></div></div>`
        : `<button type="button" class="linkbtn" data-nb="open" data-id="${esc(n.id)}">Comment</button>`;
    }
    return `<li class="nnote" data-note-id="${esc(n.id)}"><div class="nhead">${author(n)}${stamp(n)}</div><p class="nbody">${withPills(n.body)}</p>${wait(n)}${comments}${reply}</li>`;
  }
  /** @rule 805.1 */
  function html() {
    if (!S.data) return S.err ? `<p class="notice err" role="alert">${esc(S.err)}</p>` : "";
    const form = me()
      ? `<div class="pf nbform"><label for="nbNote">Note</label><textarea id="nbNote" rows="3" maxlength="2000"${off() ? " disabled" : ""}>${esc(S.note)}</textarea>${reason()}<div class="row"><button class="btn small ghost" type="button" data-nb="note"${off() ? " disabled" : ""}>Post</button></div></div>`
      : "";
    const list = S.data.notes.length ? `<ul class="nlist">${S.data.notes.map(note).join("")}</ul>` : `<p class="nempty" role="img" aria-label="No notes"></p>`;   // an empty slot, drawn dashed like Propose's: no sentence
    const rest = S.data.next != null ? `<button type="button" class="linkbtn" data-nb="more">Earlier notes</button>` : "";
    return `<div class="npage">${form}${list}${rest}${S.err ? `<p class="notice err" role="alert">${esc(S.err)}</p>` : ""}</div>`;
  }

  /** @rule 805.1 */
  async function send(path, body, done) {
    if (S.busy) return;   // a second tap while the first is in flight is no second post
    S.busy = true; S.err = ""; redraw();
    try {
      const r = await api(path, { body });
      if (r.ok) { done(); await load(); } else S.err = (r.data && r.data.error) || "Something went wrong.";
    } finally {
      S.busy = false;
      // the board does not redraw the page under a focused textarea; Safari keeps focus there after a tap on Post, so let go of it first
      const ae = document.activeElement;
      if (ae && el && el.contains(ae) && ae.tagName === "TEXTAREA") ae.blur();
      redraw();
    }
  }
  const el = panel();
  if (el) {
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-nb]");
      if (!b || b.disabled) return;
      const a = b.dataset.nb, id = Number(b.dataset.id);
      // the board does not redraw the page under a focused textarea, and Safari keeps focus there when a button is tapped: let go of it first so Comment and Earlier notes draw
      const ae = document.activeElement;
      if ((a === "open" || a === "more") && ae && el.contains(ae) && ae.tagName === "TEXTAREA") ae.blur();
      if (a === "open") { S.open = id; S.err = ""; redraw(); const t = el.querySelector(`#nbC${id}`); if (t) t.focus(); }
      else if (a === "more") { await more(); redraw(); }
      else if (a === "note") await send("/api/notes", S.note, () => { S.note = ""; });
      else if (a === "comment") await send(`/api/notes/${id}/comments`, S.draft[id] || "", () => { S.draft[id] = ""; S.open = null; });
    });
    el.addEventListener("input", (e) => {
      const t = e.target;
      if (t.id === "nbNote") S.note = t.value;
      else if (t.dataset && t.dataset.nbc) S.draft[t.dataset.nbc] = t.value;
    });
  }
  return { load, html, count: () => (S.data ? S.data.count : 0), more };
}
