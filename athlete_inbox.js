// Athlete messages, the coach's side (supabase/migration_034_athlete_messages.sql, api/athlete-message.js).
// Plain JavaScript, loaded by the dashboard (index.html), Coach Mode (coach.html) and the phone app (athlete.html),
// and only does anything for someone signed in (staff): athletes' phones are never signed in.
//   - A message sent to the signed-in coach that nobody has read pops up, with the conversation so far and a box to
//     reply. A reply is a coach_messages row (migration_029): it shows at the top of the athlete's app and in their
//     Messages. Replying, or Mark read, marks it read for good; Later just puts it away until the page is opened again.
//   - Read on one screen, it's read on all of them: every open page checks every 30 seconds and closes a pop-up whose
//     messages were read somewhere else (unless a reply is being typed in it).
//   - The ✉ button (bottom right) lists the last 30 days of conversations, to read and reply any time.
(function () {
  const POLL_MS = 30000;
  const DAYS = 30;
  let sb = null, me = "", myName = "Coach";
  let unread = [];              // unread messages to me, oldest first
  const later = new Set();      // message ids put away with Later (this page only)
  let open = null;              // { athleteId, name, el, box, ids }
  let btn = null, badge = null, listEl = null, timer = null, stopped = false;

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); };
  const rid = () => `cm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const NAMES = { "kevin@dynamicsportstraining.com": "Kevin Poppe" };

  function css() {
    if (document.getElementById("ainbox-css")) return;
    const s = document.createElement("style");
    s.id = "ainbox-css";
    s.textContent = `
      .ainbox-btn{position:fixed;right:16px;bottom:84px;z-index:9990;width:46px;height:46px;border-radius:50%;border:none;background:#a52a34;color:#fff;font-size:20px;box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer}
      body.ainbox-phone .ainbox-btn{bottom:calc(76px + env(safe-area-inset-bottom))}
      .ainbox-badge{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#3b82f6;color:#fff;font:700 12px/20px Arial,sans-serif}
      .ainbox-ov{position:fixed;inset:0;z-index:9995;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px}
      .ainbox-card{width:100%;max-width:520px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;background:#fff;color:#111;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.35);font:14px/1.45 Arial,sans-serif;overflow:hidden}
      .ainbox-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #e5e5e5}
      .ainbox-head b{font-size:16px;flex:1}
      .ainbox-x{border:none;background:none;font-size:22px;line-height:1;color:#666;cursor:pointer}
      .ainbox-thread{flex:1;overflow-y:auto;padding:12px 14px;background:#f6f6f7}
      .ainbox-msg{max-width:85%;margin:0 0 10px;padding:8px 11px;border-radius:10px;white-space:pre-wrap;word-wrap:break-word}
      .ainbox-msg small{display:block;margin-top:3px;font-size:11px;color:#777}
      .ainbox-them{background:#fff;border:1px solid #e2e2e2}
      .ainbox-them.new{border-color:#3b82f6;box-shadow:0 0 0 1px #3b82f6}
      .ainbox-me{margin-left:auto;background:#a52a34;color:#fff}
      .ainbox-me small{color:rgba(255,255,255,.8)}
      .ainbox-foot{padding:10px 14px 14px;border-top:1px solid #e5e5e5}
      .ainbox-foot textarea{width:100%;box-sizing:border-box;min-height:64px;padding:8px;border:1px solid #ccc;border-radius:8px;font:inherit;resize:vertical;color:#111;background:#fff}
      .ainbox-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
      .ainbox-acts button{padding:8px 14px;border-radius:8px;border:1px solid #ccc;background:#fff;color:#111;font:inherit;cursor:pointer}
      .ainbox-acts button.primary{background:#a52a34;border-color:#a52a34;color:#fff;font-weight:700}
      .ainbox-acts button:disabled{opacity:.5;cursor:default}
      .ainbox-note{font-size:12px;color:#666}
      .ainbox-list{list-style:none;margin:0;padding:0;overflow-y:auto}
      .ainbox-list li{padding:10px 14px;border-bottom:1px solid #eee;cursor:pointer}
      .ainbox-list li:hover{background:#f6f6f7}
      .ainbox-list li b{display:block}
      .ainbox-list li span{display:block;color:#555;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .ainbox-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#3b82f6;margin-right:6px}
    `;
    document.head.appendChild(s);
  }

  async function load() {
    const { data, error } = await sb.from("athlete_messages").select("id,athlete_id,athlete_name,body,created_at").is("read_at", null).ilike("to_email", me).order("created_at", { ascending: true }).limit(100);
    if (error) { if (/athlete_messages/.test(error.message || "")) stopped = true; return null; } // table not there yet
    return data || [];
  }

  async function markRead(ids) {
    if (!ids.length) return true;
    const { error } = await sb.from("athlete_messages").update({ read_at: new Date().toISOString(), read_by: me }).in("id", ids).is("read_at", null);
    return !error;
  }

  function drawBadge() {
    if (!btn) return;
    const n = unread.length;
    badge.textContent = n > 99 ? "99+" : String(n);
    badge.style.display = n ? "" : "none";
    btn.title = n ? `${n} unread message${n === 1 ? "" : "s"} from athletes` : "Messages from athletes";
  }

  async function tick() {
    if (stopped) return;
    const list = await load();
    if (!list) return;
    unread = list;
    drawBadge();
    if (open) {
      // read on another screen: the pop-up goes, unless a reply is being typed
      const still = unread.some((m) => String(m.athlete_id) === open.athleteId);
      if (!still && open.fromPopup && !open.box.value.trim()) close();
      else if (still) refreshThread();
      return;
    }
    if (listEl) return;
    const next = unread.find((m) => !later.has(m.id));
    if (next) showThread(String(next.athlete_id), next.athlete_name, true);
  }

  async function threadRows(athleteId) {
    const since = new Date(Date.now() - DAYS * 864e5).toISOString();
    const [a, c] = await Promise.all([
      sb.from("athlete_messages").select("id,body,created_at,read_at").eq("athlete_id", athleteId).gt("created_at", since).order("created_at", { ascending: false }).limit(100),
      sb.from("coach_messages").select("id,body,sender,created_at").eq("athlete_id", athleteId).gt("created_at", since).order("created_at", { ascending: false }).limit(100),
    ]);
    return [
      ...((a.data || []).map((m) => ({ them: true, body: m.body, at: m.created_at, isNew: !m.read_at, id: m.id }))),
      ...((c.data || []).map((m) => ({ them: false, body: m.body, at: m.created_at, sender: m.sender }))),
    ].sort((x, y) => String(x.at).localeCompare(String(y.at)));
  }

  async function refreshThread() {
    if (!open) return;
    const rows = await threadRows(open.athleteId);
    if (!open) return;
    open.ids = rows.filter((r) => r.them && r.isNew).map((r) => r.id);
    const th = open.el.querySelector(".ainbox-thread");
    const atEnd = th.scrollTop + th.clientHeight >= th.scrollHeight - 20;
    th.innerHTML = rows.length ? rows.map((r) => `<div class="ainbox-msg ${r.them ? `ainbox-them${r.isNew ? " new" : ""}` : "ainbox-me"}">${esc(r.body)}<small>${r.them ? esc(open.name) : esc(r.sender || "Coach")} · ${esc(when(r.at))}</small></div>`).join("") : `<div class="ainbox-note">No messages in the last ${DAYS} days.</div>`;
    if (atEnd || !open.scrolled) { th.scrollTop = th.scrollHeight; open.scrolled = true; }
    open.el.querySelector(".ainbox-read").style.display = open.ids.length ? "" : "none";
  }

  function close() {
    if (!open) return;
    open.el.remove();
    open = null;
    setTimeout(tick, 300); // the next unread one, if any
  }

  function showThread(athleteId, name, fromPopup) {
    if (open) open.el.remove();
    const el = document.createElement("div");
    el.className = "ainbox-ov";
    el.innerHTML = `<div class="ainbox-card" role="dialog" aria-label="Messages from ${esc(name)}">
      <div class="ainbox-head"><b>${esc(name || "Athlete")}</b><button class="ainbox-x" aria-label="Close">×</button></div>
      <div class="ainbox-thread"><div class="ainbox-note">Loading…</div></div>
      <div class="ainbox-foot">
        <textarea maxlength="500" placeholder="Reply to ${esc((name || "the athlete").split(" ")[0])}…"></textarea>
        <div class="ainbox-acts">
          <button class="primary ainbox-send">Send reply</button>
          <button class="ainbox-read">Mark read</button>
          <button class="ainbox-later">Later</button>
          <span class="ainbox-note ainbox-status"></span>
        </div>
        <div class="ainbox-note">It pops up on their app until they've seen it, and is emailed to them.</div>
      </div></div>`;
    document.body.appendChild(el);
    open = { athleteId, name, el, box: el.querySelector("textarea"), ids: [], fromPopup };
    const status = el.querySelector(".ainbox-status");
    const putAway = () => { (open ? open.ids : []).forEach((id) => later.add(id)); unread.filter((m) => String(m.athlete_id) === athleteId).forEach((m) => later.add(m.id)); close(); };
    el.querySelector(".ainbox-x").onclick = putAway;
    el.querySelector(".ainbox-later").onclick = putAway;
    el.addEventListener("mousedown", (e) => { if (e.target === el && !open.box.value.trim()) putAway(); });
    el.querySelector(".ainbox-read").onclick = async () => {
      status.textContent = "Saving…";
      if (await markRead(open.ids)) { unread = unread.filter((m) => !open.ids.includes(m.id)); drawBadge(); close(); }
      else status.textContent = "Couldn't save. Try again.";
    };
    el.querySelector(".ainbox-send").onclick = async () => {
      const text = open.box.value.trim().slice(0, 500);
      if (!text) { status.textContent = "Write a reply first."; return; }
      const send = el.querySelector(".ainbox-send");
      send.disabled = true; status.textContent = "Sending…";
      const r = await coachSend(athleteId, text);
      if (!r.ok) { send.disabled = false; status.textContent = r.error || "Couldn't send. Try again."; return; }
      await markRead(open.ids);
      unread = unread.filter((m) => String(m.athlete_id) !== athleteId);
      drawBadge();
      open.box.value = ""; send.disabled = false;
      status.textContent = r.emailed ? "Sent. It pops up on their app and was emailed to them." : "Sent. It pops up on their app (no email on file for them).";
      refreshThread();
    };
    refreshThread();
  }

  // a message to an athlete (a reply, or a new one): api/athlete-message.js saves it as a coach_messages row and emails
  // them; it pops up on their app until they've seen it there
  async function coachSend(athleteId, text) {
    try {
      const { data } = await sb.auth.getSession();
      const tok = data && data.session && data.session.access_token;
      const res = await fetch("/api/athlete-message", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok || ""}` }, body: JSON.stringify({ action: "coach-send", athleteId, body: text }) });
      const j = await res.json().catch(() => ({}));
      return res.ok && j.ok ? { ok: true, emailed: !!j.emailed } : { ok: false, error: j.error };
    } catch (e) { return { ok: false }; }
  }

  // New message: pick an athlete with the phone app (a private link), then write in their conversation
  async function showPicker() {
    if (listEl) { listEl.remove(); listEl = null; }
    const [{ data: links }, { data: people }] = await Promise.all([
      sb.from("athlete_links").select("athlete_id"),
      sb.from("athletes").select("id,name:data->>name,status:data->>status,group:data->>rosterGroup").limit(2000),
    ]);
    const has = new Set((links || []).map((l) => String(l.athlete_id)));
    const list = (people || []).filter((p) => has.has(String(p.id)) && p.name && p.status !== "inactive" && p.group !== "coaches").sort((a, b) => a.name.localeCompare(b.name));
    const el = document.createElement("div");
    el.className = "ainbox-ov";
    el.innerHTML = `<div class="ainbox-card" role="dialog" aria-label="New message">
      <div class="ainbox-head"><b>New message to…</b><button class="ainbox-x" aria-label="Close">×</button></div>
      <div class="ainbox-foot" style="border-top:none"><input class="ainbox-q" placeholder="Search athletes" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #ccc;border-radius:8px;font:inherit;color:#111;background:#fff"></div>
      <ul class="ainbox-list"></ul>
      <div class="ainbox-foot"><div class="ainbox-note">Athletes with the app. It pops up on their app and is emailed to them; remote athletes can write back from their Messages tab.</div></div>
    </div>`;
    document.body.appendChild(el);
    listEl = el;
    const ul = el.querySelector(".ainbox-list"), q = el.querySelector(".ainbox-q");
    const done = () => { el.remove(); listEl = null; };
    const draw = () => {
      const t = q.value.trim().toLowerCase();
      const hits = list.filter((p) => !t || p.name.toLowerCase().includes(t)).slice(0, 60);
      ul.innerHTML = hits.length ? hits.map((p, i) => `<li data-i="${i}"><b>${esc(p.name)}</b></li>`).join("") : `<li><span>No athletes found.</span></li>`;
      ul.querySelectorAll("li[data-i]").forEach((li) => { li.onclick = () => { const p = hits[Number(li.dataset.i)]; done(); showThread(String(p.id), p.name, false); }; });
    };
    q.addEventListener("input", draw);
    el.querySelector(".ainbox-x").onclick = done;
    el.addEventListener("mousedown", (e) => { if (e.target === el) done(); });
    draw();
    q.focus();
  }

  async function showList() {
    if (open) open.el.remove(), (open = null);
    const since = new Date(Date.now() - DAYS * 864e5).toISOString();
    const { data } = await sb.from("athlete_messages").select("athlete_id,athlete_name,body,created_at,read_at").gt("created_at", since).ilike("to_email", me).order("created_at", { ascending: false }).limit(500);
    const by = new Map();
    (data || []).forEach((m) => { const k = String(m.athlete_id); if (!by.has(k)) by.set(k, { ...m, unread: 0 }); if (!m.read_at) by.get(k).unread += 1; });
    const el = document.createElement("div");
    el.className = "ainbox-ov";
    const rows = [...by.values()];
    el.innerHTML = `<div class="ainbox-card" role="dialog" aria-label="Messages from athletes">
      <div class="ainbox-head"><b>Messages</b><button class="ainbox-new" style="padding:6px 12px;border-radius:8px;border:1px solid #a52a34;background:#a52a34;color:#fff;font:inherit;font-weight:700;cursor:pointer">New message</button><button class="ainbox-x" aria-label="Close">×</button></div>
      ${rows.length ? `<ul class="ainbox-list">${rows.map((r, i) => `<li data-i="${i}"><b>${r.unread ? '<span class="ainbox-dot"></span>' : ""}${esc(r.athlete_name || "Athlete")} <small class="ainbox-note">${esc(when(r.created_at))}</small></b><span>${esc(r.body)}</span></li>`).join("")}</ul>` : `<div class="ainbox-thread"><div class="ainbox-note">No messages in the last ${DAYS} days.</div></div>`}
    </div>`;
    document.body.appendChild(el);
    listEl = el;
    const done = () => { el.remove(); listEl = null; };
    el.querySelector(".ainbox-x").onclick = done;
    el.querySelector(".ainbox-new").onclick = () => { done(); showPicker(); };
    el.addEventListener("mousedown", (e) => { if (e.target === el) done(); });
    el.querySelectorAll(".ainbox-list li").forEach((li) => { li.onclick = () => { const r = rows[Number(li.dataset.i)]; done(); showThread(String(r.athlete_id), r.athlete_name, false); }; });
  }

  async function start() {
    if (window.parent !== window) return; // an athlete's app shown inside Coach Mode: Coach Mode itself has the pop-ups
    sb = window.supabaseClient;
    if (!sb || !sb.auth) return;
    const { data } = await sb.auth.getSession();
    const user = data && data.session && data.session.user;
    if (!user || !user.email) return; // athletes are never signed in
    me = String(user.email).toLowerCase();
    const meta = user.user_metadata || {};
    myName = meta.name || meta.full_name || NAMES[me] || me.split("@")[0].replace(/^./, (c) => c.toUpperCase());
    const first = await load();
    if (first == null) return; // migration_034 not run yet
    css();
    if (document.querySelector(".menu") || /athlete\.html/.test(location.pathname)) document.body.classList.add("ainbox-phone");
    btn = document.createElement("button");
    btn.className = "ainbox-btn no-print";
    btn.setAttribute("aria-label", "Messages from athletes");
    btn.innerHTML = '✉<span class="ainbox-badge" style="display:none"></span>';
    badge = btn.querySelector(".ainbox-badge");
    btn.onclick = showList;
    document.body.appendChild(btn);
    tick();
    timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
  }

  window.AthleteInbox = { open: showList };
  const go = () => setTimeout(() => start().catch((e) => console.warn("athlete inbox:", e)), 1500);
  if (document.readyState === "complete") go(); else window.addEventListener("load", go);
})();
