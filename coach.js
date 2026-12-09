// Coach Mode — several athletes' programs side by side, for a coach running a session from a tablet, a phone
// or a browser. The coach signs in with their dashboard account, adds whichever athletes they want (anyone on
// any roster), and taps between them. Each athlete's program is the same page the athlete sees on their own
// phone link (athlete.html), shown in a frame in "coach" mode: it reads and writes under the coach's login, so
// weights, reps and sessions logged here are recorded as entered by a coach. No link or token is involved.
//
// Which athletes are on the board is remembered on this device only (per signed-in coach).
(function () {
  const sb = window.supabaseClient;
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    });
    kids.flat().forEach((c) => { if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return n;
  };

  let user = null;
  let athletes = []; // everyone, as { id, name, sub, cubs }
  let picked = []; // ids on the board, in the order they were added
  let active = null; // id being shown
  const frames = new Map(); // id -> the athlete's page, kept alive while they are on the board

  const storeKey = () => `coachBoard:${user.id}`;
  const remember = () => { try { localStorage.setItem(storeKey(), JSON.stringify({ picked, active })); } catch (e) { /* private window: the board just won't be remembered */ } };
  const recall = () => { try { return JSON.parse(localStorage.getItem(storeKey()) || "null") || {}; } catch (e) { return {}; } };
  const byId = (id) => athletes.find((a) => a.id === id);
  const lastFirst = (name) => { const p = (name || "").trim().split(/\s+/); return p.length > 1 ? `${p[p.length - 1]}, ${p.slice(0, -1).join(" ")}` : name || ""; };

  // ---- drag to reorder -----------------------------------------------------------------------------
  // The ⋮⋮ grip on a row (the board, Team today, Group Testing) drags that athlete up or down (along the strip on a
  // phone). The row moves as it's dragged; letting go makes that the board's order, so every screen follows it.
  const grip = (name) => el("span", { class: "grip", title: "Drag to move", "aria-label": `Drag to move ${name}`, onpointerdown: startDrag }, "⋮⋮");
  const scroller = (n) => {
    for (; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n); if (/(auto|scroll)/.test(o.overflowY + o.overflowX) && (n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth)) return n; }
    return document.scrollingElement;
  };
  function startDrag(e) {
    if (e.button) return;
    const g = e.currentTarget, row = g.closest("[data-row]"), box = row && row.parentElement;
    if (!box) return;
    e.preventDefault();
    const rowsOf = () => [...box.children].filter((r) => r.dataset.row);
    const first = rowsOf();
    const across = first.length > 1 && Math.abs(first[0].getBoundingClientRect().top - first[1].getBoundingClientRect().top) < 4; // the phone strip
    const sc = scroller(box);
    row.classList.add("dragging");
    const move = (ev) => {
      const at = across ? ev.clientX : ev.clientY;
      const others = rowsOf().filter((r) => r !== row);
      const before = others.find((r) => { const b = r.getBoundingClientRect(); return across ? at < b.left + b.width / 2 : at < b.top + b.height / 2; });
      if (before) { if (row.nextElementSibling !== before) box.insertBefore(row, before); }
      else if (others.length && others[others.length - 1].nextElementSibling !== row) others[others.length - 1].after(row);
      // near an edge of a list that scrolls, keep scrolling
      const r = sc === document.scrollingElement ? { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth } : sc.getBoundingClientRect();
      if (across) { if (at < r.left + 40) sc.scrollLeft -= 14; else if (at > r.right - 40) sc.scrollLeft += 14; }
      else if (at < r.top + 40) sc.scrollTop -= 14; else if (at > r.bottom - 40) sc.scrollTop += 14;
    };
    const end = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
      row.classList.remove("dragging");
      const order = rowsOf().map((r) => r.dataset.row);
      if (order.join("|") !== picked.join("|")) reorder(order);
    };
    // on the window, not the grip: moving the row in the page drops a pointer capture, and the letting go with it
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
  }
  function reorder(order) {
    picked = [...order.filter((id) => picked.includes(id)), ...picked.filter((id) => !order.includes(id))];
    remember();
    draw();
    if (teamOpen) drawTeam();
    if (mocapOpen) drawMocap();
    if (kpiOpen) drawKpi();
    if (logOpen) drawLog();
  }

  // ---- the athlete list and the picked athlete's page ----------------------------------------------
  // an athlete's page, made the first time it is needed and kept while they are on the board
  function ensureFrame(id) {
    if (frames.has(id)) return frames.get(id);
    const a = byId(id);
    const frame = el("iframe", { src: `athlete.html?coach=1&aid=${encodeURIComponent(id)}${a && a.cubs ? "&team=cubs" : ""}`, title: a ? a.name : "Athlete", hidden: true, allow: "camera" }); // camera: barcode scanning in the food log
    frames.set(id, frame);
    $("stage").append(frame);
    return frame;
  }
  function show(id) {
    active = id;
    closeKpi(); closeSpeed(); closeLog(); closeTeam(); closeMocap();
    const stage = $("stage");
    if (!id) { stage.replaceChildren(el("div", { class: "empty" }, picked.length ? "Pick an athlete." : "Add an athlete to see their program.")); frames.forEach((f) => f.remove()); frames.clear(); draw(); remember(); return; }
    stage.querySelectorAll(".empty").forEach((n) => n.remove());
    ensureFrame(id);
    frames.forEach((f, fid) => { f.hidden = fid !== id; });
    draw();
    remember();
  }
  function add(id) {
    if (!picked.includes(id)) picked.push(id);
    loadDone();
    $("search").value = "";
    $("results").hidden = true;
    $("search").blur(); // the list closes once someone is picked; tapping the search box brings it back
    if (kpiOpen) { if (!active) active = id; remember(); openKpi(); return; } // adding while on the KPI sheet adds a row to it
    if (speedOpen) { if (!active) active = id; remember(); openSpeed(); return; } // adding while on the speed session adds them to its list
    if (logOpen) { if (!active) active = id; remember(); openLog(); return; }
    if (teamOpen) { if (!active) active = id; remember(); openTeam(); return; }
    if (mocapOpen) { if (!active) active = id; remember(); openMocap(); return; }
    show(id);
  }
  // several at once (Add all for a location): as add, staying on whoever was being looked at, or the first one added
  function addAll(ids) {
    const fresh = ids.filter((id) => !picked.includes(id));
    if (!fresh.length) return;
    picked.push(...fresh);
    loadDone();
    $("search").value = "";
    $("results").hidden = true;
    $("search").blur();
    if (!active) active = fresh[0];
    if (kpiOpen) { remember(); openKpi(); return; }
    if (speedOpen) { remember(); openSpeed(); return; }
    if (logOpen) { remember(); openLog(); return; }
    if (teamOpen) { remember(); openTeam(); return; }
    if (mocapOpen) { remember(); openMocap(); return; }
    show(active);
  }
  function remove(id) {
    picked = picked.filter((x) => x !== id);
    const f = frames.get(id);
    if (f) { f.remove(); frames.delete(id); }
    previews.delete(id);
    delete kpiSheet[id];
    const next = active === id ? (picked[picked.length - 1] || null) : active;
    if (kpiOpen) { active = next; remember(); openKpi(); return; }
    if (speedOpen) { active = next; remember(); openSpeed(); return; }
    if (logOpen) { active = next; remember(); openLog(); return; }
    if (teamOpen) { active = next; remember(); openTeam(); return; }
    if (mocapOpen) { active = next; remember(); openMocap(); return; }
    show(next);
  }
  function draw() {
    const list = $("list");
    $("kpi-btn").classList.toggle("on", kpiOpen);
    $("speed-btn").classList.toggle("on", speedOpen);
    $("log-btn").classList.toggle("on", logOpen);
    $("team-btn").classList.toggle("on", teamOpen);
    $("mocap-btn").classList.toggle("on", mocapOpen);
    drawPreview();
    if (!picked.length) { list.replaceChildren(el("div", { class: "list-hint" }, "No athletes yet. Search above to add one.")); return; }
    list.replaceChildren(...picked.map((id) => {
      const a = byId(id) || { name: "Unknown athlete", sub: "" };
      const done = doneToday.has(id);
      return el("div", { "data-row": id, class: `who${id === active && !kpiOpen && !speedOpen && !logOpen && !teamOpen && !mocapOpen ? " on" : ""}${done ? " done" : ""}`, title: done ? "Finished a workout today" : null },
        grip(a.name),
        el("button", { class: "who-pick", onclick: () => show(id), "aria-pressed": id === active ? "true" : "false" }, el("span", null, done ? "✓ " : "", a.name), el("small", null, done ? `Done today${a.sub ? ` · ${a.sub}` : ""}` : a.sub)),
        el("button", { class: "who-x", title: `Take ${a.name} off the board`, "aria-label": `Take ${a.name} off the board`, onclick: () => remove(id) }, "×"));
    }));
    // the one being looked at stays in view in a long list
    const on = list.querySelector(".who.on");
    if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // ---- workout preview -------------------------------------------------------------------------------
  // On a wide screen the athlete's page sits against the side bar and the rest of the width shows the day
  // being viewed as plain text, start to finish, so the coach can read the whole workout without scrolling.
  // The athlete's page sends the text each time it draws a day (see "coach-preview" in athlete.js).
  const previews = new Map(); // athlete id -> what their page last sent
  let previewEl = null;
  function drawPreview() {
    if (!previewEl) previewEl = el("aside", { class: "preview", "aria-label": "Workout preview" });
    const stage = $("stage");
    if (!active || kpiOpen || speedOpen || logOpen || teamOpen || mocapOpen) { previewEl.remove(); return; }
    const p = previews.get(active);
    stage.classList.toggle("velo-wide", !!(p && p.wide)); // a velocity day (its sheet, a column a ball) takes the whole width
    if (p && p.wide) { previewEl.remove(); return; }
    if (!previewEl.isConnected) stage.append(previewEl);
    const a = byId(active) || { name: "" };
    if (!p) { previewEl.replaceChildren(el("h3", null, a.name), el("p", { class: "pv-sub" }, "Loading…")); return; }
    previewEl.replaceChildren(...[
      el("h3", null, a.name),
      el("p", { class: "pv-title" }, p.title),
      p.sub ? el("p", { class: "pv-sub" }, p.sub) : null,
      p.warmup ? el("p", { class: "pv-warm" }, `Warm-up: ${p.warmup}`) : null,
      // a speed or throwing day comes with its section (and its time and description) and series headings over its drills
      ...p.rows.map((r) => (r.heading === "section"
        ? el("div", { class: "pv-sec" }, el("span", null, r.name), r.rx ? el("small", null, r.rx) : null, r.notes ? el("p", null, r.notes) : null)
        : r.heading === "series" ? el("div", { class: "pv-ser" }, r.name)
        : el("div", { class: `pv-row${r.first ? " first" : ""}${r.label ? "" : " no-label"}` },
        el("div", null, el("span", { class: "pv-label" }, r.label), el("span", { class: "pv-name" }, r.name), r.rx ? el("span", { class: "pv-rx" }, r.rx) : null),
        r.meta || r.notes ? el("small", null, [r.meta, r.notes].filter(Boolean).join(" · ")) : null))),
      p.rows.length || !p.sub ? null : el("p", { class: "pv-sub" }, "No exercises for this day."),
    ].filter(Boolean));
  }
  window.addEventListener("message", (e) => {
    if (e.origin !== window.location.origin || !e.data || e.data.type !== "coach-preview") return;
    previews.set(String(e.data.aid), e.data);
    if (String(e.data.aid) === active) drawPreview();
    drawLog(); // the Log lifts list shows each athlete's day and whether it is logged
  });

  // ---- Log lifts: finish today's session for everyone on the board at once ---------------------------
  // Each athlete's page knows which day it is showing (it opens on their next unlogged day of the week, or
  // wherever the coach has moved it to). This screen lists that day for every athlete on the board and, on
  // one tap, asks each page to mark it done, the same as pressing Log session on each. Athletes whose day is
  // already logged, or who have no program this week, are left alone.
  let logOpen = false;
  let logEl = null;
  function openLog() {
    logOpen = true; closeKpi(); closeSpeed(); closeTeam(); closeMocap(); logOpen = true;
    const stage = $("stage");
    stage.querySelectorAll(".empty").forEach((n) => n.remove());
    picked.forEach(ensureFrame); // pages not opened yet load now, out of sight
    frames.forEach((f) => { f.hidden = true; });
    if (!logEl) logEl = el("div", { class: "kpi" });
    if (!logEl.isConnected) stage.append(logEl);
    draw();
    drawLog();
  }
  function closeLog() {
    logOpen = false;
    if (logEl) logEl.remove();
  }
  function drawLog(status) {
    if (!logOpen || !logEl) return;
    const rows = picked.map((id) => {
      const a = byId(id) || { name: "Unknown athlete" };
      const p = previews.get(id);
      const state = !p ? "loading" : !p.hasDay ? "none" : p.done ? "done" : "ready";
      return { id, name: a.name, p, state };
    });
    const ready = rows.filter((r) => r.state === "ready");
    const go = el("button", { class: "kpi-save", disabled: !ready.length, onclick: () => {
      ready.forEach((r) => { const f = frames.get(r.id); if (f && f.contentWindow) f.contentWindow.postMessage({ type: "coach-log-session" }, window.location.origin); });
      drawLog(`Logging ${ready.length} session${ready.length === 1 ? "" : "s"}…`);
    } }, ready.length ? `Log session for ${ready.length} athlete${ready.length === 1 ? "" : "s"}` : "Nothing to log");
    const text = { loading: "Loading…", none: "No program this week", done: "Logged", ready: "Ready to log" };
    logEl.replaceChildren(
      el("h2", { class: "speed-h" }, "Log lifts", el("small", null, "Marks today's session done for everyone on the board, as the Log session button does for one athlete.")),
      picked.length
        ? el("div", { class: "log-list" }, rows.map((r) => el("div", { class: `log-row ${r.state}` },
          el("button", { class: "log-name", title: "Open their program to change the day", onclick: () => show(r.id) }, r.name),
          el("span", { class: "log-day" }, r.p && r.p.hasDay ? `${r.p.day} · ${r.p.week}` : ""),
          el("span", { class: "log-state" }, text[r.state]))))
        : el("div", { class: "kpi-note" }, "Add athletes to the board first."),
      el("div", { class: "kpi-foot" }, go, el("span", { class: "kpi-status", role: "status" }, status && ready.length ? status : "")),
      el("p", { class: "kpi-hint" }, "Each athlete is logged for the day shown beside their name: their next unlogged day this week. To log a different day, tap the name, pick the day on their program, then come back here. Weights are not asked for; type those on the athlete's program."));
  }

  // ---- who has finished today ------------------------------------------------------------------------
  // An athlete is marked done once a session of theirs has been logged today (the Log session button, here or
  // on their own phone). Checked when the board changes, when a session is logged in the frame, when the page
  // comes back into view, and every half minute.
  let doneToday = new Set();
  async function loadDone() {
    if (!user || !picked.length) { doneToday = new Set(); draw(); return; }
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const { data, error } = await sb.from("athlete_logs").select("athlete_id").in("athlete_id", picked).like("key", "session-%").eq("value", "done").gte("updated_at", start.toISOString()).limit(2000);
    if (error || !data) return; // keep what is showing
    doneToday = new Set(data.map((r) => String(r.athlete_id))); // lifts only: a group speed session does not mark the name
    draw();
  }
  window.addEventListener("message", (e) => { if (e.origin === window.location.origin && e.data === "coach-session-changed") loadDone(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadDone(); });
  setInterval(() => { if (!document.hidden) loadDone(); }, 30000);

  // ---- Team today: everyone on the board at a glance -------------------------------------------------------
  // One row per athlete: whether they've lifted today (session logged, or how many sets are in so far), today's
  // pre-lift weight, food logged against the day's calories, water, and a message to them (shown at the top of
  // their app until they tap Got it; migration_029). Refreshed every half minute while it's open.
  let teamOpen = false, teamEl = null, teamData = null, teamTimer = null, teamCompose = null;
  const myName = () => {
    const m = (user && user.user_metadata) || {};
    if (m.name || m.full_name) return m.name || m.full_name;
    const local = String((user && user.email) || "").split("@")[0];
    return local.split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") || "Your coach";
  };
  function openTeam() {
    closeKpi(); closeSpeed(); closeLog(); closeMocap(); teamOpen = true;
    const stage = $("stage");
    stage.querySelectorAll(".empty").forEach((n) => n.remove());
    frames.forEach((f) => { f.hidden = true; });
    if (!teamEl) teamEl = el("div", { class: "kpi team" });
    if (!teamEl.isConnected) stage.append(teamEl);
    draw();
    drawTeam();
    loadTeam();
    clearInterval(teamTimer);
    teamTimer = setInterval(() => { if (!document.hidden && teamOpen) loadTeam(); }, 30000);
  }
  function closeTeam() {
    teamOpen = false; teamCompose = null;
    clearInterval(teamTimer); teamTimer = null;
    if (teamEl) teamEl.remove();
  }
  async function loadTeam() {
    if (!user || !picked.length) { teamData = {}; drawTeam(); return; }
    const day = localDay(), bwKey = `bw-${day.replace(/-/g, "")}|0`;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const [logs, food, plans, msgs] = await Promise.all([
      sb.from("athlete_logs").select("athlete_id,key,value").in("athlete_id", picked).gte("updated_at", start.toISOString()).limit(5000),
      sb.from("food_logs").select("athlete_id,entries").in("athlete_id", picked).eq("day", day).limit(500),
      sb.from("assessments").select("athlete_id,train:data->snapshot->train,rest:data->snapshot->rest").in("athlete_id", picked).eq("data->>kind", "nutrition").limit(500),
      sb.from("coach_messages").select("athlete_id,body,created_at,seen_at").in("athlete_id", picked).gte("created_at", new Date(Date.now() - 7 * 864e5).toISOString()).order("created_at", { ascending: false }).limit(500),
    ]);
    const out = {};
    picked.forEach((id) => { out[id] = { lifted: false, sets: 0, bw: "", kcal: 0, water: 0, logged: false, target: null, msg: null, foodMissing: !!food.error, thrown: 0 }; });
    (logs.data || []).forEach((r) => {
      const o = out[String(r.athlete_id)];
      if (!o || !r.value) return;
      if (/\|x\|throws$/.test(r.key)) { const n = parseFloat(r.value); if (Number.isFinite(n)) o.thrown += n; return; } // throws logged today in a throwing program
      if (/^session-/.test(r.key) && r.value === "done") o.lifted = true;
      else if (r.key === bwKey) o.bw = r.value;
      else if (/\|\d{1,2}$/.test(r.key) && !/^bw-/.test(r.key)) o.sets += 1;
    });
    (food.data || []).forEach((r) => {
      const o = out[String(r.athlete_id)];
      if (!o) return;
      const entries = r.entries || [], eaten = entries.filter((e) => e.name && !e.planned);
      o.kcal = Math.round(eaten.reduce((t, e) => t + (+e.kcal || 0), 0));
      o.logged = eaten.length > 0;
      const w = entries.find((e) => e.id === "water"); o.water = w ? Math.round(+w.oz || 0) : 0;
      const t = entries.find((e) => e.id === "daytype"); o.rest = t ? t.dayType === "rest" : null;
    });
    (plans.data || []).forEach((r) => { const o = out[String(r.athlete_id)]; if (o) o.target = r; });
    (msgs.data || []).forEach((r) => { const o = out[String(r.athlete_id)]; if (o && !o.msg) o.msg = r; });
    teamData = out;
    teamData.__msgMissing = !!msgs.error;
    drawTeam();
  }
  // today's throwing from the athlete's Throwing Progression (once its Week 1 date is set): "L-2x25" and its intensity
  // (Low green, Medium yellow, High red), "OFF", or when it starts
  const throwToday = (a) => {
    const tp = a && a.tp;
    if (!tp) return null;
    const start = new Date(`${tp.start}T12:00:00`), now = new Date(); now.setHours(12, 0, 0, 0);
    const days = Math.round((now - start) / 864e5);
    if (days < 0) return { level: "", text: `Starts ${start.toLocaleDateString(undefined, { month: "short", day: "numeric" })}` };
    const w = (tp.weeks || [])[Math.floor(days / 7)], d = w && (w.days || [])[days % 7];
    if (!w) return { level: "", text: "Progression done" };
    return d && d.level ? { level: d.level, text: `${d.level}${d.text ? `-${d.text}` : ""}` } : { level: "", text: "OFF" };
  };
  const THROW_CLS = { L: "low", M: "med", H: "high" };
  async function sendMessage(ids, body) {
    const text = String(body || "").trim().slice(0, 500);
    if (!text || !ids.length) return false;
    const rows = ids.map((id) => ({ id: `cm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, athlete_id: String(id), body: text, sender: myName() }));
    const { error } = await sb.from("coach_messages").insert(rows);
    return !error;
  }
  function drawTeam(status) {
    if (!teamOpen || !teamEl) return;
    const d = teamData;
    const when = (iso) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const composer = () => {
      if (!teamCompose) return null;
      const ids = teamCompose === "all" ? picked.slice() : [teamCompose];
      const who = teamCompose === "all" ? `everyone on the board (${ids.length})` : (byId(teamCompose) || { name: "athlete" }).name;
      const box = el("textarea", { class: "team-msg-box", rows: "3", maxlength: "500", placeholder: "e.g. Add 10 lb to your bench today" });
      const send = el("button", { class: "kpi-save", onclick: async () => {
        send.disabled = true;
        const ok = await sendMessage(ids, box.value);
        if (ok) { teamCompose = null; await loadTeam(); drawTeam(`Sent to ${who}`); }
        else { send.disabled = false; drawTeam(d && d.__msgMissing ? "Messages aren't set up yet: run supabase/migration_029_coach_messages.sql" : "Couldn't send. Check your connection."); }
      } }, "Send");
      setTimeout(() => box.focus(), 0);
      return el("div", { class: "team-compose" }, el("div", { class: "team-compose-to" }, `Message to ${who}`), box,
        el("div", { class: "kpi-foot" }, send, el("button", { class: "kpi-cancel", onclick: () => { teamCompose = null; drawTeam(); } }, "Cancel")));
    };
    const rows = picked.map((id) => {
      const a = byId(id) || { name: "Unknown athlete" }, o = d && d[id];
      if (!o) return el("div", { class: "team-row", "data-row": id }, el("span", { class: "team-who" }, grip(a.name), el("span", { class: "team-name" }, a.name)), el("span", { class: "team-cell dim" }, "Loading…"));
      const t = o.target ? (o.rest ? o.target.rest : o.target.train) || o.target.train : null;
      const msg = o.msg ? `${o.msg.seen_at ? "Seen" : "Sent"} ${when(o.msg.created_at)}` : "";
      return el("div", { class: "team-row", "data-row": id },
        el("span", { class: "team-who" }, grip(a.name), el("button", { class: "team-name", title: "Open their program", onclick: () => show(id) }, a.name)),
        el("span", { class: `team-cell ${o.lifted ? "ok" : o.sets ? "mid" : "dim"}`, "data-h": "Lift" }, o.lifted ? "✓ Lifted" : o.sets ? `${o.sets} set${o.sets === 1 ? "" : "s"} in` : "Not yet"),
        (() => {
          const t = throwToday(a);
          return el("span", { class: "team-cell team-throw", "data-h": "Throwing" },
            t ? el("span", { class: `team-throw-chip thr-${THROW_CLS[t.level] || "off"}`, title: t.level ? `Today on the throwing progression: ${t.text}` : t.text }, t.text) : el("span", { class: "dim" }, "—"),
            o.thrown ? el("small", null, ` ✓ ${Math.round(o.thrown)} thrown`) : null);
        })(),
        el("span", { class: `team-cell ${o.bw ? "ok" : "dim"}`, "data-h": "Pre weight" }, o.bw ? `${o.bw} lb` : "—"),
        el("span", { class: `team-cell ${o.logged ? "ok" : "dim"}`, "data-h": "Food" }, o.foodMissing ? "—" : o.logged ? `${o.kcal.toLocaleString()}${t && t.kcal ? ` / ${t.kcal.toLocaleString()}` : ""} cal` : "Nothing yet"),
        el("span", { class: `team-cell ${o.water ? "ok" : "dim"}`, "data-h": "Water" }, o.water ? `${o.water} oz` : "—"),
        el("span", { class: "team-cell team-msg" }, el("button", { class: "team-msg-btn", title: `Message ${a.name}`, "aria-label": `Message ${a.name}`, onclick: () => { teamCompose = id; drawTeam(); } }, "✉"), msg ? el("small", null, msg) : null));
    });
    teamEl.replaceChildren(...[ // (replaceChildren would write out a null as text)
      el("h2", { class: "speed-h" }, "Team today", el("small", null, `${new Date().toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} · everyone on the board`)),
      picked.length ? el("div", { class: "team-actions" },
        el("button", { class: "kpi-btn", onclick: () => { teamCompose = "all"; drawTeam(); } }, "✉ Message everyone"),
        el("button", { class: "kpi-btn", onclick: () => loadTeam() }, "Refresh")) : null,
      composer(),
      picked.length
        ? el("div", { class: "team-table" },
          el("div", { class: "team-row team-head" }, ["Athlete", "Lift", "Throwing", "Pre weight", "Food", "Water", "Message"].map((h) => el("span", null, h))),
          ...rows)
        : el("div", { class: "kpi-note" }, "Add athletes to the board first, or load a group."),
      el("div", { class: "kpi-foot" }, el("span", { class: "kpi-status", role: "status" }, status || "")),
      el("p", { class: "kpi-hint" }, "Updates every 30 seconds. Lift: ✓ once a session is logged today, or how many sets are in so far. Throwing: today on their Throwing Progression (once its Week 1 date is set), with the throws they have logged. Pre weight, food and water are what they entered in their app today. A message shows at the top of the athlete's app until they tap Got it."),
    ].filter(Boolean));
  }

  // ---- Motion Capture: who has been filmed, and the tool for one athlete ----------------------------------
  // A roster for one movement (a sprint by default): everyone on the board, or every active athlete (at the
  // location picked), with whether they have a capture of it, when the last was and its main numbers. Done / Not
  // yet narrows it. Tapping someone opens the same tool as the dashboard's (mocap.js, via mocap_app.js), saving to
  // their record; Back returns to the roster.
  // (Sprint Assessment: timing gates, sled sprints and sprint videos, sprint_assessment.js; saved as kind "sprintassess")
  const MOCAP_KINDS = [["sprint", "Sprint"], ["jump", "Jump"], ["hitting", "Hitting"], ["pitching", "Pitching"], ["screen", "Movement Screen"], ["sprintassess", "Sprint Assessment"]];
  const mocapOffered = (k) => (k === "sprintassess" ? !!window.SprintAssessment : !!(window.MoCap && window.MoCap.kinds && window.MoCap.kinds[k]));
  let mocapOpen = false, mocapEl = null, mocapRecs = null, mocapErr = "", mocapWho = null;
  const mocapView = { kind: "sprint", variant: "", scope: "board", show: "all" };
  const mocapKind = () => window.MoCap && window.MoCap.kinds && window.MoCap.kinds[mocapView.kind];
  async function loadMocap() {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("assessments").select("id,athlete_id,date:data->>date,motion:data->>motion,variant:data->>variant,metrics:data->metrics,labels:data->labels").eq("data->>kind", "mocap").range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    // and the sprint assessments, as their own "movement"
    const { data: sa } = await sb.from("assessments").select("id,athlete_id,date:data->>date").eq("data->>kind", "sprintassess").limit(5000);
    mocapRecs = [...rows.map((r) => ({ ...r, athlete_id: String(r.athlete_id), motion: r.motion || "pitching" })), ...(sa || []).map((r) => ({ ...r, athlete_id: String(r.athlete_id), motion: "sprintassess" }))];
  }
  function openMocap() {
    closeKpi(); closeSpeed(); closeLog(); closeTeam(); mocapOpen = true; mocapWho = null;
    const stage = $("stage");
    stage.querySelectorAll(".empty").forEach((n) => n.remove());
    frames.forEach((f) => { f.hidden = true; });
    if (!mocapEl) mocapEl = el("div", { class: "kpi mocap" });
    if (!mocapEl.isConnected) stage.append(mocapEl);
    draw();
    drawMocap();
    if (!mocapRecs) loadMocap().then(() => { mocapErr = ""; drawMocap(); }, (e) => { mocapErr = `Couldn't read the captures (${(e && e.message) || e}).`; drawMocap(); });
  }
  function closeMocap() {
    mocapOpen = false; mocapWho = null;
    if (mocapEl) mocapEl.remove();
  }
  // one athlete in the tool; Back to the roster reads the captures again, so a new one shows
  function mocapOne(a) {
    mocapWho = a.id;
    const box = el("div");
    mocapEl.replaceChildren(
      el("div", { class: "mocap-bar" }, el("button", { class: "kpi-ghost", onclick: () => { mocapWho = null; mocapRecs = null; openMocap(); } }, "‹ Back to the roster"), el("strong", null, a.name)),
      box);
    if (window.MoCapApp && mocapView.kind === "sprintassess") window.MoCapApp.mountAssessFor(box, a);
    else if (window.MoCapApp) window.MoCapApp.mountFor(box, a, mocapView.kind);
    else box.append(el("div", { class: "kpi-note" }, "Motion capture didn't load. Reload the page."));
  }
  function drawMocap() {
    if (!mocapOpen || !mocapEl || mocapWho) return;
    const kind = mocapKind(), label = (MOCAP_KINDS.find((k) => k[0] === mocapView.kind) || [0, "Motion"])[1];
    const variants = kind && kind.variants ? kind.variants.options : null;
    if (!variants || !variants.some((v) => v[0] === mocapView.variant)) mocapView.variant = "";
    // who: the board, or everyone active (at the location picked); pitching is for pitchers and coaches
    const pool = (mocapView.scope === "board" ? picked.map(byId).filter(Boolean) : athletes.filter((a) => !locFilter || a.wheres.includes(locFilter)))
      .filter((a) => mocapView.kind !== "pitching" || /pitcher/i.test(a.position || "") || a.where === "Coaches");
    const theirs = (id) => (mocapRecs || []).filter((r) => r.athlete_id === id && r.motion === mocapView.kind && (!mocapView.variant || (r.variant || (variants ? variants[0][0] : "")) === mocapView.variant))
      .sort((x, y) => (y.date || "").localeCompare(x.date || ""));
    const labelOf = (key) => { const r = (mocapRecs || []).find((x) => x.motion === mocapView.kind && x.labels && x.labels[key]); return r ? r.labels[key] : [key, ""]; };
    // the movement's main numbers, once a saved capture has named them
    const keys = kind ? (kind.historyKeys || []).filter((k) => (mocapRecs || []).some((x) => x.motion === mocapView.kind && x.labels && x.labels[k])).slice(0, 3) : [];
    const rowsAll = pool.map((a) => ({ a, recs: theirs(a.id) }));
    const done = rowsAll.filter((r) => r.recs.length).length;
    const rows = rowsAll.filter((r) => mocapView.show === "all" || (mocapView.show === "done" ? r.recs.length : !r.recs.length));
    const seg = (key, options) => el("span", { class: "mc-seg", role: "group" }, options.map(([v, t]) => el("button", { type: "button", class: `mc-seg-btn${mocapView[key] === v ? " on" : ""}`, onclick: () => { mocapView[key] = v; drawMocap(); } }, t)));
    const vName = (v) => { const o = variants && variants.find((x) => x[0] === v); return o ? o[1] : ""; };
    const when = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" }) : "");
    const table = !mocapRecs
      ? el("div", { class: "kpi-note" }, mocapErr || "Loading the captures…")
      : rows.length
        ? el("div", { class: "team-table mocap-table" },
          el("div", { class: "team-row mocap-row team-head", style: `--mc-k:${Math.max(1, keys.length)}` }, ["Athlete", label, "Last", ...keys.map((k) => labelOf(k)[0]), ""].map((h) => el("span", null, h))),
          ...rows.map(({ a, recs }) => {
            const last = recs[0];
            return el("div", { class: "team-row mocap-row", style: `--mc-k:${Math.max(1, keys.length)}` },
              el("button", { class: "team-name", title: `Open ${a.name}'s motion capture`, onclick: () => mocapOne(a) }, a.name, el("small", null, a.sub)),
              el("span", { class: `team-cell ${recs.length ? "ok" : "dim"}`, "data-h": label }, recs.length ? `✓ ${recs.length} ${mocapView.kind === "sprintassess" ? "assessment" : "capture"}${recs.length === 1 ? "" : "s"}` : "Not yet"),
              el("span", { class: "team-cell", "data-h": "Last" }, last ? `${when(last.date)}${!mocapView.variant && vName(last.variant) ? ` · ${vName(last.variant)}` : ""}` : "—"),
              ...keys.map((k) => { const v = last && last.metrics ? last.metrics[k] : null; return el("span", { class: "team-cell", "data-h": labelOf(k)[0] }, v == null ? "—" : `${v}${labelOf(k)[1] ? ` ${labelOf(k)[1]}` : ""}`); }),
              el("span", { class: "team-cell" }, el("button", { class: "kpi-btn mocap-go", onclick: () => mocapOne(a) }, recs.length ? "Open" : mocapView.kind === "sprintassess" ? "Assess" : "Capture")));
          }))
        : el("div", { class: "kpi-note" }, pool.length ? (mocapView.show === "done" ? `Nobody here has a ${label.toLowerCase()} capture yet.` : `Everyone here has a ${label.toLowerCase()} capture.`) : mocapView.scope === "board" ? "Add athletes to the board first, or look at everyone." : "No active athletes here.");
    mocapEl.replaceChildren(...[
      el("h2", { class: "speed-h" }, "Motion Capture", el("small", null, mocapRecs ? `${done} of ${pool.length} ${mocapView.scope === "board" ? "on the board" : locFilter ? `at ${locFilter}` : "active athletes"} have a ${label.toLowerCase()}${mocapView.variant ? ` (${vName(mocapView.variant).toLowerCase()})` : ""}${mocapView.kind === "sprintassess" ? "" : " capture"}` : "")),
      el("div", { class: "mocap-controls" },
        seg("kind", MOCAP_KINDS.filter(([k]) => mocapOffered(k))),
        variants ? el("select", { class: "mocap-variant", "aria-label": "Which kind", onchange: (e) => { mocapView.variant = e.target.value; drawMocap(); } },
          el("option", { value: "" }, `Any ${label.toLowerCase()}`), variants.map(([v, t]) => el("option", { value: v, selected: mocapView.variant === v }, t))) : null),
      el("div", { class: "mocap-controls" },
        seg("scope", [["board", `On the board (${picked.length})`], ["all", locFilter ? `Everyone at ${locFilter}` : "Everyone active"]]),
        seg("show", [["all", "All"], ["done", "Captured"], ["todo", "Not yet"]]),
        el("button", { class: "kpi-ghost", onclick: () => { mocapRecs = null; openMocap(); } }, "Refresh")),
      table,
      el("p", { class: "kpi-hint" }, "Tap a name to open their motion capture: film a new one, or open, compare and send the saved ones. The location picker on the left narrows Everyone active."),
    ].filter(Boolean));
  }

  // ---- KPI sheet: results for something the group did that is not in anyone's program ------------------
  // A sheet with the athletes on the board down the side and trials across: pick the KPI (or make a new one)
  // and the day, type each athlete's trials, and Save. Each athlete gets one entry per KPI per day holding the
  // trials with their best and average, so saving the same day again updates it. Beside the trials the sheet
  // shows that session's best and average, and the athlete's PR and average from every earlier session.
  // KPIs to pick from are shared by all coaches (app_meta "kpiDefs"); results are in kpi_entries and show on
  // the athlete's Training Log in the dashboard.
  const KPI_STARTERS = [
    { id: "10-yard-start", name: "10-Yard Start", unit: "sec", better: "lower" },
    { id: "30-yard-sprint", name: "30-Yard Sprint", unit: "sec", better: "lower" },
    { id: "60-yard-sprint", name: "60-Yard Sprint", unit: "sec", better: "lower" },
    { id: "vertical-jump", name: "Vertical Jump", unit: "in", better: "higher" },
    { id: "broad-jump", name: "Broad Jump", unit: "in", better: "higher" },
  ];
  const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const round2 = (v) => Math.round(v * 100) / 100;
  const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
  const numbersIn = (list) => (list || []).map((v) => parseFloat(String(v).trim())).filter((v) => Number.isFinite(v));
  const trialsOf = (entry) => (Array.isArray(entry.trials) && entry.trials.length ? entry.trials : [entry.value]).filter((v) => Number.isFinite(v));

  let kpiOpen = false;
  let kpiEl = null;
  let kpiDefs = [];
  let kpiId = null;
  let kpiDate = localDay();
  let kpiTrials = 3; // trial columns showing
  let kpiHistory = []; // every saved entry for the athletes on the board, as { athleteId, ...data }
  let kpiSheet = {}; // athlete id -> what is typed in each trial box
  let kpiNew = false; // the "new KPI" form is open

  async function loadKpiDefs() {
    const { data, error } = await sb.from("app_meta").select("value").eq("key", "kpiDefs").maybeSingle();
    if (error) throw error;
    kpiDefs = data && Array.isArray(data.value) && data.value.length ? data.value : KPI_STARTERS.slice();
    kpiDefs.sort((a, b) => a.name.localeCompare(b.name));
  }
  async function loadKpiHistory() {
    if (!picked.length) { kpiHistory = []; return; }
    const { data, error } = await sb.from("kpi_entries").select("id,athlete_id,data").in("athlete_id", picked).limit(10000);
    if (error) throw error;
    kpiHistory = data.map((r) => ({ ...r.data, id: r.id, athleteId: String(r.athlete_id) }));
  }
  const kpiSaved = (aid) => kpiHistory.find((e) => e.athleteId === aid && e.kpiId === kpiId && e.date === kpiDate);
  // fills each athlete's row from what is already saved for this KPI and day; `reset` throws away what is typed
  function fillKpiSheet(reset) {
    if (reset) { kpiSheet = {}; kpiTrials = 3; }
    picked.forEach((aid) => {
      if (kpiSheet[aid]) return;
      const saved = kpiSaved(aid);
      kpiSheet[aid] = saved ? trialsOf(saved).map(String) : [];
      kpiTrials = Math.max(kpiTrials, kpiSheet[aid].length);
    });
  }
  function kpiStats(aid, def) {
    const pick = def.better === "lower" ? Math.min : Math.max;
    const now = numbersIn(kpiSheet[aid]);
    const past = kpiHistory.filter((e) => e.athleteId === aid && e.kpiId === def.id && e.date !== kpiDate);
    const pastTrials = past.flatMap(trialsOf);
    const best = now.length ? pick(...now) : null, pr = pastTrials.length ? pick(...pastTrials) : null;
    return {
      now, best, avg: now.length ? round2(mean(now)) : null,
      pr, pastAvg: pastTrials.length ? round2(mean(pastTrials)) : null, sessions: past.length,
      newPr: best != null && pr != null && (def.better === "lower" ? best < pr : best > pr),
    };
  }

  async function openKpi() {
    kpiOpen = true; closeSpeed(); closeLog(); closeTeam(); closeMocap();
    const stage = $("stage");
    stage.querySelectorAll(".empty").forEach((n) => n.remove());
    frames.forEach((f) => { f.hidden = true; });
    if (!kpiEl) kpiEl = el("div", { class: "kpi" });
    if (!kpiEl.isConnected) stage.append(kpiEl);
    draw();
    if (!kpiEl.firstChild) kpiEl.replaceChildren(el("div", { class: "kpi-note" }, "Loading…"));
    try {
      if (!kpiDefs.length) await loadKpiDefs();
      await loadKpiHistory();
    } catch (e) {
      kpiEl.replaceChildren(el("div", { class: "kpi-note" }, "Could not load KPIs. Check your connection and try again."));
      return;
    }
    if (!kpiOpen) return;
    fillKpiSheet(false);
    drawKpi();
  }
  function closeKpi() {
    kpiOpen = false;
    if (kpiEl) kpiEl.remove();
  }

  function drawKpi(status) {
    const def = kpiDefs.find((k) => k.id === kpiId) || kpiDefs[0];
    kpiId = def.id;
    const change = (fn) => { fn(); fillKpiSheet(true); drawKpi(); };
    const select = el("select", { "aria-label": "KPI", onchange: (e) => change(() => { kpiId = e.target.value; }) },
      kpiDefs.map((k) => el("option", { value: k.id, selected: k.id === kpiId }, `${k.name}${k.unit ? ` (${k.unit})` : ""}`)));
    const date = el("input", { type: "date", value: kpiDate, max: localDay(), "aria-label": "Date", onchange: (e) => change(() => { kpiDate = e.target.value || localDay(); }) });
    const head = el("div", { class: "kpi-head" },
      el("label", null, "KPI", select),
      el("label", null, "Date", date),
      el("button", { class: "kpi-ghost", onclick: () => { kpiNew = !kpiNew; drawKpi(); } }, kpiNew ? "Cancel" : "+ New KPI"));

    let form = null;
    if (kpiNew) {
      const name = el("input", { type: "text", placeholder: "e.g. 5-10-5 Shuttle", maxlength: "60" });
      const unit = el("input", { type: "text", placeholder: "sec, in, mph…", maxlength: "12" });
      const better = el("select", null, el("option", { value: "lower" }, "Lower is better (times)"), el("option", { value: "higher" }, "Higher is better (heights, speeds)"));
      const err = el("span", { class: "kpi-err", role: "alert" });
      form = el("form", { class: "kpi-new", onsubmit: async (e) => {
        e.preventDefault();
        const n = name.value.trim();
        if (!n) { err.textContent = "Give the KPI a name."; return; }
        try {
          await loadKpiDefs(); // someone else may have added one since this page loaded
          const same = kpiDefs.find((k) => k.name.toLowerCase() === n.toLowerCase());
          if (same) kpiId = same.id;
          else {
            const made = { id: `${n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now().toString(36)}`, name: n, unit: unit.value.trim(), better: better.value };
            kpiDefs.push(made);
            kpiDefs.sort((a, b) => a.name.localeCompare(b.name));
            const { error } = await sb.from("app_meta").upsert({ key: "kpiDefs", value: kpiDefs });
            if (error) throw error;
            kpiId = made.id;
          }
        } catch (ex) { err.textContent = "Could not save the KPI. Try again."; return; }
        kpiNew = false;
        fillKpiSheet(true);
        drawKpi();
      } },
        el("label", null, "Name", name), el("label", null, "Unit", unit), el("label", null, "Best result", better),
        el("button", { type: "submit", class: "kpi-save" }, "Add KPI"), err);
    }

    if (!picked.length) { kpiEl.replaceChildren(...[head, form, el("div", { class: "kpi-note" }, "Add athletes to the board, then enter their results here.")].filter(Boolean)); return; }

    const show1 = (v) => (v == null ? "–" : `${v}`);
    const rows = picked.map((aid) => {
      const a = byId(aid) || { name: "Unknown athlete" };
      const best = el("td", { class: "kpi-num" }), avg = el("td", { class: "kpi-num" });
      const pr = el("td", { class: "kpi-num past" }), pastAvg = el("td", { class: "kpi-num past" });
      const fill = () => {
        const s = kpiStats(aid, def);
        best.replaceChildren(...[show1(s.best), s.newPr ? el("em", null, "PR") : null].filter(Boolean));
        avg.textContent = show1(s.avg);
        pr.textContent = show1(s.pr);
        pastAvg.replaceChildren(...[show1(s.pastAvg), s.sessions ? el("small", null, `${s.sessions} session${s.sessions === 1 ? "" : "s"}`) : null].filter(Boolean));
      };
      fill();
      const cells = Array.from({ length: kpiTrials }, (_, i) => el("td", null, el("input", {
        type: "text", inputmode: "decimal", autocomplete: "off", value: kpiSheet[aid][i] || "", "data-col": i, "aria-label": `${a.name} trial ${i + 1}`,
        oninput: (e) => { kpiSheet[aid][i] = e.target.value; fill(); },
        // Enter goes down the column, as in a spreadsheet
        onkeydown: (e) => { if (e.key !== "Enter") return; e.preventDefault(); const next = e.target.closest("tr").nextElementSibling; const box = next && next.querySelector(`input[data-col="${i}"]`); if (box) box.focus(); else e.target.blur(); },
      })));
      return el("tr", { "data-row": aid }, el("th", { scope: "row" }, el("span", { class: "kpi-who" }, grip(a.name), a.name)), cells, best, avg, pr, pastAvg);
    });
    const table = el("table", { class: "kpi-sheet" },
      el("thead", null, el("tr", null,
        el("th", null, "Athlete"),
        Array.from({ length: kpiTrials }, (_, i) => el("th", null, `Trial ${i + 1}`)),
        el("th", null, "Best"), el("th", null, "Avg"), el("th", { class: "past" }, "PR"), el("th", { class: "past" }, "Past avg"))),
      el("tbody", null, rows));

    const note = el("span", { class: "kpi-status", role: "status" }, status || "");
    const save = el("button", { class: "kpi-save", onclick: async () => {
      const by = user.email || "";
      const out = picked.map((aid) => ({ aid, s: kpiStats(aid, def) })).filter((r) => r.s.now.length).map(({ aid, s }) => ({
        id: `kpi|${aid}|${def.id}|${kpiDate}`, athlete_id: aid, updated_at: new Date().toISOString(),
        data: { kpiId: def.id, kpiName: def.name, unit: def.unit || "", better: def.better, date: kpiDate, trials: s.now, best: s.best, avg: s.avg, value: s.best, by, at: new Date().toISOString() },
      }));
      if (!out.length) { note.textContent = "Nothing to save yet: type at least one result."; return; }
      save.disabled = true;
      note.textContent = "Saving…";
      const { error } = await sb.from("kpi_entries").upsert(out);
      if (error) { save.disabled = false; note.textContent = "Could not save. Check your connection and try again."; return; }
      try { await loadKpiHistory(); } catch (e) { /* the sheet still shows what was typed */ }
      drawKpi(`Saved ${def.name} for ${out.length} athlete${out.length === 1 ? "" : "s"}.`);
    } }, "Save results");

    kpiEl.replaceChildren(...[head, form,
      el("div", { class: "kpi-scroll" }, table),
      el("div", { class: "kpi-foot" },
        el("button", { class: "kpi-ghost", onclick: () => { kpiTrials += 1; drawKpi(); } }, "+ Add trial"),
        kpiTrials > 1 ? el("button", { class: "kpi-ghost", onclick: () => { kpiTrials -= 1; picked.forEach((aid) => { kpiSheet[aid].length = Math.min(kpiSheet[aid].length, kpiTrials); }); drawKpi(); } }, "− Remove last trial") : null,
        save, note),
      el("p", { class: "kpi-hint" }, `Best and Avg are for this session${def.unit ? ` (${def.unit})` : ""}. PR and Past avg come from every earlier session. Rows left blank are not saved. Results show on each athlete’s Training Log.`),
    ].filter(Boolean));
  }

  // ---- Speed: a group's speed session for the day -----------------------------------------------------
  // A coach writes the day's speed session for a group (e.g. "DST North Pro Group"): a list of drills with what
  // to do for each. It is for leading the group, not for entering results (Group Testing does that), and it is
  // never shown in the athlete app. "Log for all" records the session as done for every athlete on the board,
  // and it lands on each one's Training Log beside their lift. Each athlete's entry is keyed by athlete and
  // session, so with several groups through in a day the coach swaps the athletes on the board and logs again:
  // anyone already logged is left alone and nobody is recorded twice.
  // Groups are shared by all coaches (app_meta "speedGroups"); sessions are in speed_sessions, one per group
  // per day; who did them is in speed_logs.
  let speedOpen = false;
  let speedEl = null;
  let speedGroups = null; // [{ id, name }], null until loaded
  let speedGroupId = null;
  let speedDate = localDay();
  let speedKey = ""; // the group and day the three below belong to
  let speedSession = null; // the saved session, or null when there is none for that group and day
  let speedDraft = null; // a copy being edited
  let speedLogged = new Set(); // athlete ids already logged for this session
  let speedRecent = []; // other sessions, newest first, to copy from
  let speedNewGroup = false; // the "new group" form is open
  const speedTicks = new Set(); // drills ticked off while leading (this device only, not saved)

  // A program built in the dashboard's program builder can be assigned to a group from a start week (app_meta
  // "speedAssignments": { id, groupId, programId, startDate }). On a day inside its run the Speed screen shows
  // that week's days to pick from, beside the day's own one-off session.
  let speedProgs = []; // assigned programs covering this day: [{ assign, program, week }] (week is 0-based)
  let speedPick = null; // the program day showing, as { a: assignment id, d: day index }; null for the one-off session
  let speedPickKey = ""; // the group and day speedPick was chosen for
  const pickedProg = () => (speedPick && speedProgs.find((p) => p.assign.id === speedPick.a)) || null;
  const speedDateId = () => `speed|${speedGroupId}|${speedDate}`;
  // what "done" is recorded against: the program day when one is showing, otherwise the day's one-off session
  const speedId = () => { const p = pickedProg(); return p ? `speed|${speedGroupId}|${p.assign.id}|${p.week}|${speedPick.d}` : speedDateId(); };
  // one day of an assigned program, in the same shape as a one-off session
  function progSession(p, d) {
    const day = ((p.program.weeks[p.week] || {}).sessions || [])[d];
    if (!day) return null;
    const Rx = window.ProgramRx;
    const seenNames = {}; // how many times each drill name has come up so far in this day
    const group = speedGroups.find((g) => g.id === speedGroupId) || { name: "" };
    // a day from the speed builder keeps its sections and series as headings (_section, _series) over its drills
    const speed = window.isSpeedSession(day);
    const where = new Map();
    const ordered = speed
      ? window.speedSections(day).flatMap((sec) => sec.series.flatMap((sr) => sr.drills.map(({ e }) => { where.set(e, { section: `${sec.name}${sec.time ? ` · ${sec.time}` : ""}`, series: sr.name }); return e; })))
      : day.exercises || [];
    return {
      groupId: speedGroupId, group: group.name, date: speedDate, fromProgram: true,
      title: `${p.program.name} · ${((p.program.weeks[p.week] || {}).name || "").trim() || `Week ${p.week + 1}`} · ${day.name || `Day ${d + 1}`}`, // a week's own name when it has one ("Week 7 (repeat)")
      items: ordered.filter((e) => (e.name || "").trim()).map((e) => {
        const base = {
          name: e.name.trim(),
          detail: speed ? window.speedText(window.speedNormalize(JSON.parse(JSON.stringify(e)))) : Rx.groups(e).map((g) => Rx.groupText(e, g)).join(", "),
          ...(speed ? { _section: where.get(e).section, _series: where.get(e).series } : {}),
          notes: [e.tempo ? `Tempo ${e.tempo}` : "", e.rest ? `Rest ${e.rest}` : "", window.ProgramRx.extrasText(e), e.notes || ""].filter(Boolean).join(" · "),
        };
        const key = String(e.id || base.name.toLowerCase());
        const nm = base.name.toLowerCase();
        seenNames[nm] = (seenNames[nm] || 0) + 1;
        const spot = `${d}|${seenNames[nm]}`;
        const swap = swapFor(p, d, key, base.name, spot);
        // _key, _orig and _swap are for this screen only; copyItems() drops them before anything is saved
        return swap ? { ...swap.to, _section: base._section, _series: base._series, _key: key, _spot: spot, _orig: base, _swap: swap } : { ...base, _key: key, _spot: spot };
      }),
      notes: (day.warmup || "").trim() ? `Warm-up: ${day.warmup.trim()}` : "",
    };
  }

  // ---- swapping a drill in a group's program ---------------------------------------------------------
  // As in the athlete app: the coach leading a group can change a drill, or its sets, reps and distance,
  // either for that one day or for the rest of the program (the same drill in this week and every later one).
  // The program itself is not touched, so other groups on it are unaffected. Swaps are kept per assignment in
  // speed_sessions under "ov|<assignment id>": [{ scope: "day" | "phase", week, day, key, fromName, to, by, at }].
  let speedSwaps = {}; // assignment id -> its swaps, oldest first
  let speedSwapOpen = null; // index of the drill whose swap form is open
  let exerciseNames = null; // names from the exercise database, offered while typing; loaded the first time
  // a swap "for the rest of the program" follows its spot: the same drill name in the same place on the same
  // day (first "Re-Ed" of Day 1, second "Re-Ed" of Day 1…), so a name used twice in a day can be swapped apart
  function swapFor(p, d, key, name, spot) {
    let hit = null; // the latest one that applies wins
    (speedSwaps[p.assign.id] || []).forEach((o) => {
      const applies = o.scope === "phase" ? o.fromName === name.toLowerCase() && p.week >= o.week && (!o.spot || o.spot === spot) : o.week === p.week && o.day === d && o.key === key;
      if (applies) hit = o;
    });
    return hit;
  }
  // changes an assignment's swaps: reads what is saved now, lets `change` edit the list, and saves it back
  async function saveSwaps(assignId, change) {
    const id = `ov|${assignId}`;
    const got = await sb.from("speed_sessions").select("id,data").eq("id", id).maybeSingle();
    if (got.error) throw got.error;
    const list = change((got.data && got.data.data && Array.isArray(got.data.data.swaps) ? got.data.data.swaps : []).slice());
    const put = await sb.from("speed_sessions").upsert({ id, data: { swaps: list }, updated_at: new Date().toISOString() });
    if (put.error) throw put.error;
    speedSwaps[assignId] = list;
  }
  function swapForm(p, d, it, redraw) {
    const orig = it._orig || it;
    if (!exerciseNames) {
      exerciseNames = [];
      window.ExerciseVideo.readLibrary("name:data->>name").catch(() => []).then((data) => { // the whole library, a page at a time
        exerciseNames = [...new Set((data || []).map((r) => (r.name || "").trim()).filter(Boolean))].sort();
        const list = document.getElementById("speed-ex-names");
        if (list) list.replaceChildren(...exerciseNames.map((n) => el("option", { value: n })));
      });
    }
    const name = el("input", { type: "text", class: "speed-name", list: "speed-ex-names", value: it.name, placeholder: "Drill", "aria-label": "Drill" });
    const detail = el("input", { type: "text", class: "speed-detail", value: it.detail, placeholder: "Sets, reps, distance", "aria-label": "Sets, reps, distance" });
    const notes = el("input", { type: "text", class: "speed-notes", value: it.notes, placeholder: "Coaching notes", "aria-label": "Coaching notes" });
    const err = el("span", { class: "kpi-err", role: "alert" });
    const apply = (scope) => async () => {
      const to = { name: name.value.trim(), detail: detail.value.trim(), notes: notes.value.trim() };
      if (!to.name) { err.textContent = "Give the drill a name."; return; }
      const mine = (o) => (o.scope === "phase" ? o.fromName === orig.name.toLowerCase() && o.week === p.week && (o.spot || it._spot) === it._spot : o.week === p.week && o.day === d && o.key === it._key);
      try {
        await saveSwaps(p.assign.id, (list) => [
          ...list.filter((o) => !(o.scope === scope && mine(o))), // changing it again replaces the earlier change
          { scope, week: p.week, day: d, key: it._key, spot: it._spot, fromName: orig.name.toLowerCase(), to, by: user.email || "", at: new Date().toISOString() },
        ]);
      } catch (e) { err.textContent = "Could not save. Try again."; return; }
      speedSwapOpen = null;
      redraw();
    };
    const undo = async () => {
      try { await saveSwaps(p.assign.id, (list) => list.filter((o) => o.at !== it._swap.at || o.key !== it._swap.key)); }
      catch (e) { err.textContent = "Could not save. Try again."; return; }
      speedSwapOpen = null;
      redraw();
    };
    return el("div", { class: "speed-swap-form" },
      el("datalist", { id: "speed-ex-names" }, exerciseNames.map((n) => el("option", { value: n }))),
      el("div", { class: "speed-row" }, name, detail, notes),
      el("div", { class: "kpi-foot" },
        el("button", { class: "kpi-save", onclick: apply("day") }, "Change for today"),
        el("button", { class: "kpi-ghost", onclick: apply("phase") }, "Change for the rest of the program"),
        it._swap ? el("button", { class: "kpi-ghost", onclick: undo }, it._swap.scope === "phase" ? "Back to the program’s drill (every week)" : "Back to the program’s drill") : null,
        el("button", { class: "kpi-ghost", onclick: () => { speedSwapOpen = null; redraw(); } }, "Cancel"), err));
  }
  const speedGroupKey = () => `coachSpeedGroup:${user.id}`;
  const dayText = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  const copyItems = (items) => (items || []).map((it) => ({ name: it.name || "", detail: it.detail || "", notes: it.notes || "" }));

  async function loadSpeedGroups() {
    const { data, error } = await sb.from("app_meta").select("value").eq("key", "speedGroups").maybeSingle();
    if (error) throw error;
    speedGroups = (data && Array.isArray(data.value) ? data.value : []).slice().sort((a, b) => a.name.localeCompare(b.name));
  }
  async function loadSpeed() {
    if (!speedGroups.some((g) => g.id === speedGroupId)) {
      let last = null;
      try { last = localStorage.getItem(speedGroupKey()); } catch (e) { /* private window */ }
      speedGroupId = (speedGroups.find((g) => g.id === last) || speedGroups[0] || {}).id || null;
    }
    if (!speedGroupId) { speedSession = null; speedDraft = null; speedLogged = new Set(); speedRecent = []; speedKey = ""; speedProgs = []; speedPick = null; return; }

    // programs assigned to this group that are running on this day
    const meta = await sb.from("app_meta").select("value").eq("key", "speedAssignments").maybeSingle();
    if (meta.error) throw meta.error;
    const mine = (meta.data && Array.isArray(meta.data.value) ? meta.data.value : []).filter((a) => a.groupId === speedGroupId);
    const progs = [];
    if (mine.length) {
      const got = await sb.from("programs").select("id,data").in("id", [...new Set(mine.map((a) => String(a.programId)))]);
      if (got.error) throw got.error;
      mine.forEach((a) => {
        const row = got.data.find((r) => String(r.id) === String(a.programId));
        const count = row && row.data && Array.isArray(row.data.weeks) ? row.data.weeks.length : 0;
        const week = Math.floor(Math.round((dayOf(speedDate) - dayOf(a.startDate)) / 864e5) / 7);
        if (count && week >= 0 && week < count) progs.push({ assign: a, program: row.data, week });
      });
    }
    speedSwaps = {}; speedSwapOpen = null;
    if (progs.length) {
      const ov = await sb.from("speed_sessions").select("id,data").in("id", progs.map((p) => `ov|${p.assign.id}`));
      if (ov.error) throw ov.error;
      ov.data.forEach((r) => { if (String(r.id).startsWith("ov|")) speedSwaps[String(r.id).slice(3)] = (r.data && Array.isArray(r.data.swaps)) ? r.data.swaps : []; });
    }
    speedProgs = progs;
    const first = progs.length ? { a: progs[0].assign.id, d: 0 } : null;
    if (speedPickKey !== `${speedGroupId}|${speedDate}`) { speedPickKey = `${speedGroupId}|${speedDate}`; speedPick = first; } // a new group or day opens on its program
    else if (speedPick && !pickedProg()) speedPick = first;

    const id = speedDateId();
    const [one, logs, recent] = await Promise.all([
      sb.from("speed_sessions").select("id,data").eq("id", id).maybeSingle(),
      sb.from("speed_logs").select("athlete_id").eq("data->>sessionId", speedId()).limit(2000),
      sb.from("speed_sessions").select("id,data").order("updated_at", { ascending: false }).limit(40),
    ]);
    const failed = one.error || logs.error || recent.error;
    if (failed) throw failed;
    if (speedKey !== id) { speedDraft = null; speedKey = id; } // a different group or day: drop what was being edited
    speedSession = one.data ? one.data.data : null;
    speedLogged = new Set(logs.data.map((r) => String(r.athlete_id)));
    speedRecent = recent.data.filter((r) => r.id !== id && r.data && (r.data.items || []).length).map((r) => r.data);
  }

  async function openSpeed() {
    speedOpen = true; closeKpi(); closeLog(); closeTeam(); closeMocap(); speedOpen = true;
    const stage = $("stage");
    stage.querySelectorAll(".empty").forEach((n) => n.remove());
    frames.forEach((f) => { f.hidden = true; });
    if (!speedEl) speedEl = el("div", { class: "kpi speed" });
    if (!speedEl.isConnected) stage.append(speedEl);
    draw();
    if (!speedEl.firstChild) speedEl.replaceChildren(el("div", { class: "kpi-note" }, "Loading…"));
    try {
      if (!speedGroups) await loadSpeedGroups();
      await loadSpeed();
    } catch (e) {
      speedEl.replaceChildren(el("div", { class: "kpi-note" }, "Could not load speed sessions. Check your connection and try again."));
      return;
    }
    if (speedOpen) drawSpeed();
  }
  function closeSpeed() {
    speedOpen = false;
    if (speedEl) speedEl.remove();
  }

  // ---- measurables: asking for the results of a group day's measurable drills ------------------------------
  // A group day (a program day or a one-off session) with a measurable drill in it, a Flying 10, a 10-yard start,
  // a broad jump, a vertical, a timed 30 or 60, or any drill named like a test on the testing list, asks the coach
  // for the results when it is logged as done: enter them on the Group Testing sheet (opened on that test and day,
  // with the athletes who did it on the board), upload the OVR export in the dashboard, or skip. When Coach Mode
  // opens, any day logged in the past week whose measurables still have no results, and that nobody skipped, asks
  // again. A skip counts for every coach (speed_sessions "mp|<session id>"); "Not now" just closes it.
  // Drills that are training rather than testing (resisted, sled, band, bounds, intervals, ladders…) don't count.
  const NOT_A_TEST = /resist|sled|band|bound|bungee|\btow|harness|parachute|on\s*\/|sec(ond)?s?\s*off|interval|tempo|build\s*-?ups?|ladder|march|skip|wall/i;
  const FLY_20 = { id: "ovr-flying-10yd-20yd-lead", name: "Flying 10yd – 20yd lead-in (OVR)", unit: "sec", better: "lower" };
  function measurablesIn(items) {
    const found = new Map();
    const add = (id, fallback) => { if (!found.has(id)) found.set(id, kpiDefs.find((k) => k.id === id) || fallback || null); };
    (items || []).forEach((it) => {
      const n = `${(it && it.name) || ""}`.trim();
      if (!n || NOT_A_TEST.test(n)) return;
      if (/\bfly(ing)?\s*-?\s*10\b/i.test(n)) add(/10\s*-?\s*(yd|yard)s?\s*lead/i.test(n) ? "ovr-flying-10yd" : FLY_20.id, FLY_20); // 20-yd lead-in since 11/24/2026
      else if (/\b10\s*-?\s*(yd|yard)s?\s*start/i.test(n)) add("10-yard-start");
      else if (/broad\s*jumps?/i.test(n)) add("broad-jump");
      else if (/vert(ical)?\s*jumps?|\bvert\b/i.test(n)) add("vertical-jump");
      else if (/^(timed\s+)?30\s*-?\s*(yd|yard)s?(\s*(sprint|dash))?$/i.test(n)) add("30-yard-sprint");
      else if (/^(timed\s+)?60\s*-?\s*(yd|yard)s?(\s*(sprint|dash))?$/i.test(n)) add("60-yard-sprint");
      else {
        const k = kpiDefs.find((d) => d.name.replace(/\s*\(ovr\)\s*$/i, "").trim().toLowerCase() === n.toLowerCase());
        if (k) add(k.id, k);
      }
    });
    return [...found.values()].filter(Boolean);
  }
  let mpEl = null;
  function closeMeasurables() { if (mpEl) { mpEl.remove(); mpEl = null; } }
  // days: [{ sessionId, date, title, group, athletes: [ids], tests: [kpi defs] }], newest first
  function showMeasurables(days) {
    closeMeasurables();
    if (!days.length) return;
    mpEl = el("div", { class: "mp-overlay", role: "dialog", "aria-label": "Enter the measurables" });
    document.body.append(mpEl);
    const skip = async (d) => {
      const at = new Date().toISOString();
      await sb.from("speed_sessions").upsert({ id: `mp|${d.sessionId}`, data: { skipped: true, by: (user && user.email) || "", at }, updated_at: at });
      days = days.filter((x) => x !== d);
      if (days.length) draw(); else closeMeasurables();
    };
    const enter = async (d, t) => {
      closeMeasurables();
      if (!kpiDefs.some((k) => k.id === t.id)) { // a test not on the shared list yet (Flying 10 before any OVR import)
        kpiDefs.push(t);
        kpiDefs.sort((a, b) => a.name.localeCompare(b.name));
        await sb.from("app_meta").upsert({ key: "kpiDefs", value: kpiDefs });
      }
      // the athletes who did the day go on the board, so each has a row on the sheet
      const missing = d.athletes.map(String).filter((aid) => byId(aid) && !picked.includes(aid));
      if (missing.length) { picked.push(...missing); remember(); loadDone(); }
      kpiId = t.id; kpiDate = d.date; kpiSheet = {}; kpiTrials = 3;
      openKpi();
    };
    const draw = () => mpEl.replaceChildren(el("div", { class: "mp-card" },
      el("h3", null, "Enter the measurables?"),
      el("p", { class: "kpi-hint" }, "These group days had a measurable drill. Enter the results on the Group Testing sheet, or upload the OVR export in the dashboard. Skip if they weren't timed or measured."),
      ...days.map((d) => el("div", { class: "mp-day" },
        el("div", null, el("b", null, d.title || "Speed session"), el("small", null, ` ${d.group ? `${d.group} · ` : ""}${dayText(d.date)} · ${d.athletes.length} athlete${d.athletes.length === 1 ? "" : "s"}`)),
        el("div", { class: "mp-row" },
          ...d.tests.map((t) => el("button", { class: "kpi-save", onclick: () => enter(d, t) }, `Enter ${t.name}`)),
          el("a", { class: "kpi-ghost", href: `${location.origin}/#ovr-import`, target: "_blank", rel: "noopener" }, "Upload an OVR export"),
          el("button", { class: "kpi-ghost", onclick: () => skip(d) }, "Skip")))),
      el("div", { class: "kpi-foot" }, el("button", { class: "kpi-ghost", onclick: closeMeasurables }, "Not now"))));
    draw();
  }
  // on opening Coach Mode: days logged in the past week whose measurables have no results yet and weren't skipped
  async function checkMeasurables() {
    try {
      if (!kpiDefs.length) await loadKpiDefs();
      const from = new Date(); from.setDate(from.getDate() - 7);
      const since = isoOf(from), today = localDay();
      const logs = await sb.from("speed_logs").select("athlete_id,data").gte("data->>date", since).lte("data->>date", today).limit(5000);
      if (logs.error) return;
      const bySession = new Map();
      logs.data.forEach((r) => {
        const d = r.data || {};
        if (!d.sessionId || !d.date) return;
        const x = bySession.get(d.sessionId) || { sessionId: d.sessionId, date: d.date, title: d.title || "", group: d.group || "", items: d.items || [], athletes: [] };
        x.athletes.push(String(r.athlete_id));
        bySession.set(d.sessionId, x);
      });
      let days = [...bySession.values()].map((x) => ({ ...x, tests: measurablesIn(x.items) })).filter((x) => x.tests.length);
      if (!days.length) return;
      const [mp, kp] = await Promise.all([
        sb.from("speed_sessions").select("id").in("id", days.map((d) => `mp|${d.sessionId}`)),
        sb.from("kpi_entries").select("athlete_id,data").in("athlete_id", [...new Set(days.flatMap((d) => d.athletes))]).gte("data->>date", since).limit(10000),
      ]);
      if (mp.error || kp.error) return;
      const skipped = new Set(mp.data.map((r) => String(r.id).slice(3)));
      const have = new Set(kp.data.map((r) => `${r.athlete_id}|${(r.data || {}).kpiId}|${(r.data || {}).date}`));
      days = days.filter((d) => !skipped.has(d.sessionId))
        .map((d) => ({ ...d, tests: d.tests.filter((t) => !d.athletes.some((a) => have.has(`${a}|${t.id}|${d.date}`))) }))
        .filter((d) => d.tests.length)
        .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
      if (days.length && user) showMeasurables(days);
    } catch (e) { /* only a reminder: never in the way of opening Coach Mode */ }
  }

  // ---- sending a session to one athlete's own app ----------------------------------------------------
  // For an athlete doing the group's session on their own (a remote athlete, say). Group sessions are not in
  // the athlete app, so this copies the session into the athlete's own plan, where the app does show it: a row
  // called "Group Speed" on their chart, with one small program per week holding each session sent for that
  // week as a day. Sending the same session again replaces that day instead of adding another.
  // Returns a sentence saying what happened.
  const SPEED_LANE = "Group Speed";
  const dayOf = (iso) => { const [y, m, d] = String(iso).split("-").map(Number); return new Date(y, m - 1, d); };
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const shortId = () => Math.random().toString(36).slice(2, 10);
  async function sendSpeed(aid, s) {
    const who = (byId(aid) || { name: "This athlete" }).name;
    const got = await sb.from("periodization").select("data").eq("athlete_id", aid).maybeSingle();
    if (got.error) throw got.error;
    const plan = got.data && got.data.data;
    if (!plan || !plan.startDate) return `${who} has no plan yet. Start their periodization in the dashboard first, then send again.`;
    const wk = Math.floor(Math.round((dayOf(s.date) - dayOf(plan.startDate)) / 864e5) / 7);
    if (wk < 0) return `${dayText(s.date)} is before ${who}'s plan starts, so it was not sent.`;
    if (wk >= 60) return `${dayText(s.date)} is past the end of ${who}'s plan, so it was not sent.`;
    const weekStart = dayOf(plan.startDate); weekStart.setDate(weekStart.getDate() + wk * 7);

    // the week's program for this athlete: made the first time, then added to
    const pid = `gspeed-${aid}-${isoOf(weekStart)}`;
    const have = await sb.from("programs").select("data").eq("id", pid).maybeSingle();
    if (have.error) throw have.error;
    const program = (have.data && have.data.data) || { name: `Group Speed · week of ${weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`, folder: SPEED_LANE, createdBy: user.email || "", createdAt: new Date().toISOString(), weeks: [{ name: "Week 1", sessions: [] }] };
    if (!Array.isArray(program.weeks) || !program.weeks.length) program.weeks = [{ name: "Week 1", sessions: [] }];
    const sessions = program.weeks[0].sessions = program.weeks[0].sessions || [];
    const day = {
      name: `${dayOf(s.date).toLocaleDateString(undefined, { weekday: "short", month: "numeric", day: "numeric" })}${s.title ? ` · ${s.title}` : ""}`,
      speedSessionId: speedId(),
      exercises: s.items.map((it) => ({ id: `ex-${shortId()}`, name: it.name, tempo: "", intensityUnit: "", groups: [{ sets: "", reps: it.detail || "", intensity: "" }], rest: "", notes: it.notes || "" })),
    };
    const at = sessions.findIndex((x) => x.speedSessionId === day.speedSessionId);
    if (at >= 0) sessions[at] = day; else sessions.push(day);
    const saved = await sb.from("programs").upsert({ id: pid, data: program });
    if (saved.error) throw saved.error;

    // and its place on their chart, if it is not there already
    plan.lanes = Array.isArray(plan.lanes) ? plan.lanes : [];
    plan.blocks = Array.isArray(plan.blocks) ? plan.blocks : [];
    if (!plan.blocks.some((b) => b.programId === pid)) {
      let lane = plan.lanes.find((l) => (l.name || "").toLowerCase() === SPEED_LANE.toLowerCase());
      if (!lane) { lane = { id: shortId(), name: SPEED_LANE, color: "#3b82f6" }; plan.lanes.push(lane); }
      plan.blocks.push({ id: shortId(), lane: lane.id, start: wk, len: 1, label: SPEED_LANE, notes: "", color: null, programId: pid, assignedBy: user.email || "" });
      plan.weeks = Math.max(plan.weeks || 1, wk + 1);
      const put = await sb.from("periodization").upsert({ athlete_id: aid, data: plan });
      if (put.error) throw put.error;
    }
    // A remote athlete trains with what they have: say so if this session needs equipment or room they have
    // not listed (the same check the dashboard makes when a program is assigned). The session is sent either way.
    let heads = "";
    const person = byId(aid);
    if (person && person.remote && window.EquipmentCheck) {
      try {
        const [eq, lib] = await Promise.all([
          sb.from("athlete_equipment").select("access").eq("athlete_id", aid).maybeSingle(),
          window.ExerciseVideo.readLibrary("data").then((data) => ({ data })), // the whole library, a page at a time
        ]);
        const access = eq.data && Array.isArray(eq.data.access) ? eq.data.access : null;
        if (!access) heads = " They have not filled in their equipment list yet, so it could not be checked.";
        else {
          const library = new Map();
          (lib.data || []).forEach((r) => ((r.data || {}).aliases || []).forEach((a) => library.set(String(a).trim().toLowerCase(), r.data))); // names merged into an exercise
          (lib.data || []).forEach((r) => library.set(String((r.data || {}).name || "").trim().toLowerCase(), r.data));
          const flagged = window.EquipmentCheck.flaggedIn({ weeks: [{ sessions: [day] }] }, access, (n) => library.get(String(n).trim().toLowerCase()) || null);
          if (flagged.length) heads = ` Check their equipment: ${flagged.map((f) => `${f.name} (${f.missing.join(", ")})`).join("; ")}.`;
        }
      } catch (e) { /* could not check; the session has still been sent */ }
    }
    return (at >= 0 ? `Updated in ${who}'s app.` : `Sent to ${who}'s app. It shows under "${SPEED_LANE}" for that week.`) + heads;
  }
  function sendPanel(s) {
    if (!picked.length) return null;
    const who = el("select", { "aria-label": "Athlete" }, picked.map((aid) => el("option", { value: aid, selected: aid === active }, (byId(aid) || { name: "Unknown athlete" }).name)));
    const said = el("span", { class: "kpi-status", role: "status" });
    const send = el("button", { class: "kpi-ghost", onclick: async () => {
      send.disabled = true;
      said.textContent = "Sending…";
      try { said.textContent = await sendSpeed(who.value, s); }
      catch (e) { said.textContent = "Could not send. Check your connection and try again."; }
      send.disabled = false;
    } }, "Send to their app");
    return el("div", { class: "speed-log" },
      el("h3", null, "Send to one athlete’s app"),
      el("div", { class: "kpi-foot" }, el("label", null, "Athlete", who), send, said),
      el("p", { class: "kpi-hint" }, "For an athlete doing this session on their own, such as a remote athlete. It is added to their plan in a row called Group Speed, so it shows on their phone link for that week. Athletes training with the group do not need this."));
  }

  function drawSpeed(status) {
    const group = speedGroups.find((g) => g.id === speedGroupId) || null;
    const reload = async (msg) => {
      try { await loadSpeed(); } catch (e) { drawSpeed("Could not load. Check your connection and try again."); return; }
      drawSpeed(msg);
    };
    const note = el("span", { class: "kpi-status", role: "status" }, status || "");

    // ---- which group, which day
    const head = el("div", { class: "kpi-head" },
      speedGroups.length ? el("label", null, "Group", el("select", { "aria-label": "Group", onchange: (e) => { speedGroupId = e.target.value; try { localStorage.setItem(speedGroupKey(), speedGroupId); } catch (ex) { /* private window */ } reload(); } },
        speedGroups.map((g) => el("option", { value: g.id, selected: g.id === speedGroupId }, g.name)))) : null,
      speedGroups.length ? el("label", null, "Date", el("input", { type: "date", value: speedDate, "aria-label": "Date", onchange: (e) => { speedDate = e.target.value || localDay(); reload(); } })) : null,
      el("button", { class: "kpi-ghost", onclick: () => { speedNewGroup = !speedNewGroup; drawSpeed(); } }, speedNewGroup ? "Cancel" : "+ New group"));

    let groupForm = null;
    if (speedNewGroup) {
      const name = el("input", { type: "text", placeholder: "e.g. DST North Pro Group", maxlength: "60" });
      const err = el("span", { class: "kpi-err", role: "alert" });
      groupForm = el("form", { class: "kpi-new", onsubmit: async (e) => {
        e.preventDefault();
        const n = name.value.trim();
        if (!n) { err.textContent = "Give the group a name."; return; }
        try {
          await loadSpeedGroups(); // someone else may have added one since this page loaded
          let g = speedGroups.find((x) => x.name.toLowerCase() === n.toLowerCase());
          if (!g) {
            g = { id: `${n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now().toString(36)}`, name: n };
            speedGroups.push(g);
            speedGroups.sort((a, b) => a.name.localeCompare(b.name));
            const { error } = await sb.from("app_meta").upsert({ key: "speedGroups", value: speedGroups });
            if (error) throw error;
          }
          speedGroupId = g.id;
          try { localStorage.setItem(speedGroupKey(), g.id); } catch (ex) { /* private window */ }
        } catch (ex) { err.textContent = "Could not save the group. Try again."; return; }
        speedNewGroup = false;
        reload();
      } }, el("label", null, "Group name", name), el("button", { type: "submit", class: "kpi-save" }, "Add group"), err);
    }

    if (!group) {
      speedEl.replaceChildren(...[head, groupForm, el("div", { class: "kpi-note" }, "Make a group to start programming speed sessions for it.")].filter(Boolean));
      return;
    }

    const copyFrom = (label) => (speedRecent.length ? el("label", null, label, el("select", { onchange: (e) => {
      const from = speedRecent[Number(e.target.value)];
      if (!from) return;
      speedDraft = { title: from.title || "", items: copyItems(from.items), notes: from.notes || "" };
      drawSpeed();
    } }, el("option", { value: "" }, "Choose a session…"), speedRecent.map((s, i) => el("option", { value: i }, `${s.group} · ${dayText(s.date)}${s.title ? ` · ${s.title}` : ""}`)))) : null);

    // ---- which session: a day of an assigned program, or this day's one-off
    const prog = pickedProg();
    const pickBar = speedProgs.length ? el("div", { class: "speed-pick" },
      speedProgs.map((p) => el("div", null,
        el("span", null, `${p.program.name} · Week ${p.week + 1} of ${p.program.weeks.length}`),
        ((p.program.weeks[p.week] || {}).sessions || []).map((day, d) => el("button", {
          class: `speed-chip${prog === p && speedPick.d === d ? " on" : ""}`, onclick: () => { speedPick = { a: p.assign.id, d }; reload(); },
        }, day.name || `Day ${d + 1}`)))),
      el("div", null, el("span", null, "Not from a program"),
        el("button", { class: `speed-chip${prog ? "" : " on"}`, onclick: () => { speedPick = null; reload(); } }, "One-off session"))) : null;

    let body;
    if (prog && !progSession(prog, speedPick.d)) {
      body = el("div", { class: "kpi-note" }, "This week of the program has no days. Add them in the program builder.");
    } else if (!prog && speedDraft) {
      // ---- writing or changing the session
      const d = speedDraft;
      const field = (it, key, placeholder, cls) => el("input", { type: "text", class: cls, placeholder, value: it[key], "aria-label": placeholder, oninput: (e) => { it[key] = e.target.value; } });
      const rows = d.items.map((it, i) => el("div", { class: "speed-row" },
        el("span", { class: "speed-n" }, i + 1),
        field(it, "name", "Drill", "speed-name"), field(it, "detail", "Sets, reps, distance", "speed-detail"), field(it, "notes", "Coaching notes", "speed-notes"),
        el("button", { class: "speed-move", title: "Move up", "aria-label": `Move drill ${i + 1} up`, disabled: i === 0, onclick: () => { d.items.splice(i - 1, 0, d.items.splice(i, 1)[0]); drawSpeed(); } }, "↑"),
        el("button", { class: "speed-move", title: "Remove", "aria-label": `Remove drill ${i + 1}`, onclick: () => { d.items.splice(i, 1); drawSpeed(); } }, "×")));
      const save = el("button", { class: "kpi-save", onclick: async () => {
        const items = copyItems(d.items).map((it) => ({ name: it.name.trim(), detail: it.detail.trim(), notes: it.notes.trim() })).filter((it) => it.name);
        if (!items.length) { note.textContent = "Add at least one drill."; return; }
        const data = { groupId: group.id, group: group.name, date: speedDate, title: d.title.trim(), items, notes: d.notes.trim(), by: user.email || "", at: new Date().toISOString() };
        save.disabled = true;
        note.textContent = "Saving…";
        const { error } = await sb.from("speed_sessions").upsert({ id: speedId(), data, updated_at: data.at });
        if (error) { save.disabled = false; note.textContent = "Could not save. Check your connection and try again."; return; }
        speedSession = data; speedDraft = null;
        drawSpeed("Session saved.");
      } }, "Save session");
      body = el("div", { class: "speed-edit" },
        el("label", null, "Session name (optional)", el("input", { type: "text", class: "speed-title", placeholder: "e.g. Acceleration day", value: d.title, maxlength: "80", oninput: (e) => { d.title = e.target.value; } })),
        rows,
        el("div", { class: "kpi-foot" },
          el("button", { class: "kpi-ghost", onclick: () => { d.items.push({ name: "", detail: "", notes: "" }); drawSpeed(); const boxes = speedEl.querySelectorAll(".speed-name"); if (boxes.length) boxes[boxes.length - 1].focus(); } }, "+ Add drill"),
          copyFrom("Or copy from")),
        el("label", null, "Session notes (optional)", el("textarea", { class: "speed-area", rows: "2", oninput: (e) => { d.notes = e.target.value; } }, d.notes)),
        el("div", { class: "kpi-foot" }, save, el("button", { class: "kpi-ghost", onclick: () => { speedDraft = null; drawSpeed(); } }, "Cancel"), note));
    } else if (!prog && !speedSession) {
      // ---- nothing written for this group and day yet
      body = el("div", null,
        el("div", { class: "kpi-note" }, `No speed session for ${group.name} on ${dayText(speedDate)} yet.`),
        el("div", { class: "kpi-foot" },
          el("button", { class: "kpi-save", onclick: () => { speedDraft = { title: "", items: [{ name: "", detail: "", notes: "" }], notes: "" }; drawSpeed(); } }, "Build session"),
          copyFrom("Or copy from"), note));
    } else {
      // ---- leading the session, and logging it as done
      const s = prog ? progSession(prog, speedPick.d) : speedSession;
      const todo = picked.filter((aid) => !speedLogged.has(aid));
      const logAll = el("button", { class: "kpi-save", disabled: !todo.length, onclick: async () => {
        const at = new Date().toISOString();
        const rowsOut = todo.map((aid) => ({ id: `speedlog|${aid}|${speedId()}`, athlete_id: aid, updated_at: at, data: { sessionId: speedId(), groupId: s.groupId, group: s.group, date: s.date, title: s.title || "", items: copyItems(s.items), notes: s.notes || "", by: user.email || "", at } }));
        logAll.disabled = true;
        note.textContent = "Logging…";
        // ignoreDuplicates: an athlete someone else logged a moment ago is left as they are, never written twice
        const { error } = await sb.from("speed_logs").upsert(rowsOut, { onConflict: "id", ignoreDuplicates: true });
        if (error) { logAll.disabled = false; note.textContent = "Could not log. Check your connection and try again."; return; }
        const already = picked.length - todo.length;
        const sid = speedId(), done = picked.slice();
        reload(`Logged for ${todo.length} athlete${todo.length === 1 ? "" : "s"}.${already ? ` ${already} already logged, left as ${already === 1 ? "it was" : "they were"}.` : ""}`);
        // a day with a measurable drill (a Flying 10, a broad jump…) asks for the results now
        try { if (!kpiDefs.length) await loadKpiDefs(); } catch (e) { /* the prompt just won't show */ }
        const tests = measurablesIn(s.items);
        if (tests.length) showMeasurables([{ sessionId: sid, date: s.date, title: s.title || "", group: s.group || "", athletes: done, tests }]);
      } }, !picked.length ? "Log for all" : todo.length ? `Log for all ${todo.length} not yet logged` : "Everyone on the board is logged");
      const unlog = async (aid, name) => {
        if (!window.confirm(`Take this speed session off ${name}'s training log?`)) return;
        const { error } = await sb.from("speed_logs").delete().eq("id", `speedlog|${aid}|${speedId()}`);
        reload(error ? "Could not remove it. Try again." : `Removed for ${name}.`);
      };
      body = el("div", null,
        el("h2", { class: "speed-h" }, s.title || "Speed session", el("small", null, `${s.group} · ${dayText(s.date)}`)),
        el("ol", { class: "speed-list" }, s.items.map((it, i) => {
          const key = `${speedId()}|${i}`;
          // a speed-builder day: its section and series headings, where they change
          const prev = s.items[i - 1] || {};
          const heads = [
            it._section && it._section !== prev._section ? el("div", { class: "speed-sec" }, it._section) : null,
            it._series && (it._series !== prev._series || it._section !== prev._section) ? el("div", { class: "speed-ser" }, it._series) : null,
          ].filter(Boolean);
          const li = el("li", { class: speedTicks.has(key) ? "ticked" : "" },
            el("label", null,
              el("input", { type: "checkbox", checked: speedTicks.has(key), onchange: (e) => { if (e.target.checked) speedTicks.add(key); else speedTicks.delete(key); li.classList.toggle("ticked", e.target.checked); } }),
              el("span", null, el("strong", null, it.name), it.detail ? el("b", null, it.detail) : null, it.notes ? el("small", null, it.notes) : null,
                it._orig ? el("small", { class: "speed-changed" }, `Changed ${it._swap.scope === "phase" ? "for the rest of the program" : "for today"}. Program: ${it._orig.name}${it._orig.detail ? `, ${it._orig.detail}` : ""}`) : null)),
            prog ? el("button", { class: `speed-swap${it._orig ? " on" : ""}`, title: "Change drill or sets and reps", "aria-label": `Change ${it.name} or its sets and reps`, onclick: () => { speedSwapOpen = speedSwapOpen === i ? null : i; drawSpeed(); } }, "⇄") : null,
            prog && speedSwapOpen === i ? swapForm(prog, speedPick.d, it, () => drawSpeed()) : null);
          if (heads.length) li.prepend(el("div", { class: "speed-heads" }, heads));
          return li;
        })),
        s.notes ? el("p", { class: "speed-notes-text" }, s.notes) : null,
        prog
          ? el("p", { class: "kpi-hint", style: "margin-bottom:14px" }, "From the program builder. To change it, edit the program in the dashboard.")
          : el("div", { class: "kpi-foot" }, el("button", { class: "kpi-ghost", onclick: () => { speedDraft = { title: s.title || "", items: copyItems(s.items), notes: s.notes || "" }; drawSpeed(); } }, "Edit session")),
        el("div", { class: "speed-log" },
          el("h3", null, "Log as done"),
          picked.length
            ? el("div", { class: "speed-who" }, picked.map((aid) => {
              const a = byId(aid) || { name: "Unknown athlete" };
              return speedLogged.has(aid)
                ? el("button", { class: "logged", title: "Logged. Tap to take it off their training log.", onclick: () => unlog(aid, a.name) }, `✓ ${a.name}`)
                : el("span", null, a.name);
            }))
            : el("div", { class: "kpi-note" }, "Add the athletes in this group to the board, then log the session for all of them."),
          el("div", { class: "kpi-foot" }, logAll, note),
          el("p", { class: "kpi-hint" }, "This puts the session on the Training Log of every athlete on the board. For the next group, swap the athletes on the board and log again: anyone already logged is skipped, so no one is recorded twice.")),
        sendPanel(s));
    }

    speedEl.replaceChildren(...[head, groupForm, pickBar, body].filter(Boolean));
  }

  // ---- saved groups: put a whole group on the board in one go ----------------------------------------
  // A group (the same ones the Speed screen and the dashboard's "Assign to a group" use) can remember who is in
  // it. "Save these athletes as a group" stores the board under a group's name; choosing a group later puts
  // those athletes back on the board, replacing whoever was there. Members are kept on the group in app_meta
  // "speedGroups" as `members`, so every coach sees the same groups.
  function fillGroups() {
    const groups = speedGroups || [];
    $("grp").replaceChildren(
      el("option", { value: "" }, groups.some((g) => (g.members || []).length) ? "Load a group…" : "Groups"),
      ...groups.filter((g) => (g.members || []).length).map((g) => el("option", { value: g.id }, `${g.name} (${g.members.length})`)),
      el("option", { value: "__save__" }, "Save these athletes as a group…"));
    fillShow();
  }
  // One Show picker in the side bar for both: a location (who the search lists) or a saved group (put on the board).
  // The two old selects stay, hidden, and do the work.
  function fillShow() {
    const s = $("show");
    if (!s) return;
    const locs = [...$("loc").options].filter((o) => o.value);
    const grps = [...$("grp").options].filter((o) => o.value && o.value !== "__save__");
    s.replaceChildren(
      el("option", { value: "loc:" }, "All locations"),
      locs.length ? el("optgroup", { label: "Location" }, locs.map((o) => el("option", { value: `loc:${o.value}` }, o.textContent))) : null,
      grps.length ? el("optgroup", { label: "Put a group on the board" }, grps.map((o) => el("option", { value: `grp:${o.value}` }, o.textContent))) : null,
      el("option", { value: "grp:__save__" }, "Save these athletes as a group…"));
    s.value = `loc:${locFilter}`;
  }
  // (ids: the athletes ticked in the search list; otherwise whoever is on the board.) Returns the name it was saved as.
  async function saveGroup(ids) {
    const members = ids || picked;
    if (!members.length) { window.alert(ids ? "Tick the athletes for the group first." : "Add the group's athletes to the board first, then save them as a group."); return null; }
    const current = (speedGroups || []).find((g) => g.id === speedGroupId);
    const typed = window.prompt(`Save these ${members.length} athletes as which group?\nUse an existing name to replace who is in it${(speedGroups || []).length ? ` (${speedGroups.map((g) => g.name).join(", ")})` : ""}, or type a new name.`, current && !ids ? current.name : "");
    if (typed == null || !typed.trim()) return null;
    const name = typed.trim();
    try {
      await loadSpeedGroups(); // someone else may have changed the groups since this page loaded
      let g = speedGroups.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!g) { g = { id: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now().toString(36)}`, name }; speedGroups.push(g); speedGroups.sort((a, b) => a.name.localeCompare(b.name)); }
      g.members = members.slice();
      const { error } = await sb.from("app_meta").upsert({ key: "speedGroups", value: speedGroups });
      if (error) throw error;
    } catch (e) { window.alert("Could not save the group. Check your connection and try again."); fillGroups(); return null; }
    fillGroups();
    return name;
  }
  function loadGroup(id) {
    const g = (speedGroups || []).find((x) => x.id === id);
    if (!g) return;
    const members = (g.members || []).map(String).filter((m) => byId(m)); // anyone no longer active is left off
    frames.forEach((f, fid) => { if (!members.includes(fid)) { f.remove(); frames.delete(fid); previews.delete(fid); } });
    picked = members;
    speedGroupId = g.id; // the Speed screen opens on this group too
    try { localStorage.setItem(speedGroupKey(), g.id); } catch (e) { /* private window */ }
    active = picked.includes(active) ? active : picked[0] || null;
    loadDone();
    if (kpiOpen) { remember(); openKpi(); } else if (speedOpen) { remember(); openSpeed(); } else if (logOpen) { remember(); openLog(); } else show(active);
  }

  // ---- adding: pick a location and/or type a few letters, then pick from the matches -------------------
  // With a location chosen, tapping the search box lists everyone there; typing narrows it.
  let locFilter = "";
  const locKey = () => `coachLocation:${user.id}`;
  function fillLocations() {
    const places = [...new Set(athletes.flatMap((a) => a.wheres))].sort((a, b) => a.localeCompare(b));
    try { locFilter = localStorage.getItem(locKey()) || ""; } catch (e) { locFilter = ""; }
    if (!places.includes(locFilter)) locFilter = "";
    $("loc").replaceChildren(el("option", { value: "" }, "All locations"), ...places.map((p) => el("option", { value: p, selected: p === locFilter }, `${p} (${athletes.filter((a) => a.wheres.includes(p)).length})`)));
    fillShow();
  }
  // The list stays open while athletes are ticked (typing more, or another location, keeps the ticks), then "Add"
  // puts everyone ticked on the board in one go, and "Save as a group" saves them as a group without needing them
  // on the board first. Enter adds whoever is ticked, or the first match when nobody is.
  const checked = new Set(); // ids ticked in the list
  function search() {
    const q = $("search").value.trim().toLowerCase();
    const box = $("results");
    if (!q && !locFilter) { box.hidden = true; return; }
    picked.forEach((id) => checked.delete(id));
    const pool = athletes.filter((a) => !locFilter || a.wheres.includes(locFilter));
    const hits = pool.filter((a) => !picked.includes(a.id) && (!q || `${a.name} ${a.sub}`.toLowerCase().includes(q))).slice(0, q ? 30 : 200);
    const none = pool.some((a) => picked.includes(a.id) && (!q || a.name.toLowerCase().includes(q)))
      ? (q ? "Already on the board." : "Everyone here is already on the board.")
      : `No active athlete matches that${locFilter ? ` at ${locFilter}` : ""}.`;
    const typed = $("search").value.trim();
    const addBtn = el("button", { class: "rb-add", type: "button", onclick: addChecked });
    const grpBtn = el("button", { class: "rb-grp", type: "button", onclick: async () => {
      const ids = [...checked];
      const name = await saveGroup(ids);
      if (name && window.confirm(`Saved the group “${name}” (${ids.length}). Put ${ids.length === 1 ? "them" : `all ${ids.length}`} on the board now?`)) addChecked();
      else search();
    } }, "Save as a group");
    const allBtn = hits.length > 1 ? el("button", { class: "rb-all", type: "button", onclick: () => { const on = !hits.every((a) => checked.has(a.id)); hits.forEach((a) => (on ? checked.add(a.id) : checked.delete(a.id))); search(); } }) : null;
    const paintBar = () => {
      addBtn.textContent = checked.size ? `Add ${checked.size} to the board` : "Tick athletes to add";
      addBtn.disabled = !checked.size;
      grpBtn.disabled = !checked.size;
      if (allBtn) allBtn.textContent = hits.every((a) => checked.has(a.id)) ? "Untick all" : `Tick all ${hits.length}`;
    };
    const row = (a) => {
      const cb = el("input", { type: "checkbox", checked: checked.has(a.id) });
      cb.addEventListener("change", () => { if (cb.checked) checked.add(a.id); else checked.delete(a.id); paintBar(); });
      return el("label", { class: "result result-check", "data-id": a.id }, cb, el("span", null, lastFirst(a.name), el("small", null, a.sub)));
    };
    const create = el("button", { class: "result result-new", type: "button", onclick: () => newAthlete(hits.length ? "" : typed) },
      !hits.length && typed ? `+ New athlete: “${typed}”` : "+ New athlete", el("small", null, "Someone not on file yet: a single session (just a name) or a full profile"));
    paintBar();
    box.replaceChildren(el("div", { class: "result-bar" }, addBtn, grpBtn, allBtn),
      ...(hits.length ? hits.map(row) : [el("div", { class: "result none" }, none)]), create);
    box.hidden = false;
  }
  function addChecked() {
    const ids = [...checked].filter((id) => byId(id) && !picked.includes(id));
    checked.clear();
    if (ids.length === 1) add(ids[0]);
    else if (ids.length) addAll(ids);
  }

  // ---- a new athlete, made right here ------------------------------------------------------------------
  // "+ New athlete" (under the search, and at the foot of its list) adds someone who isn't on file yet:
  //   - a single-session athlete needs only a name. They're marked singleSession, and the dashboard's roster shows
  //     them with a "Single session" tag until someone makes them a full profile.
  //   - a full profile has to say which roster (Pro Baseball, or High School & Youth: rosterGroup "hs-youth"), and
  //     takes location, position, throws/bats, height, weight, birth date, school or team, email and phone.
  // The record goes in the athletes table the dashboard reads, numbered after the highest id there, as the dashboard's
  // Add Athlete numbers them (inserted, not upserted, so two people adding at once can't overwrite each other). The
  // weight goes in as today's weigh-in (athlete_logs "bw-YYYYMMDD|0"), so Body Comp and the nutrition plan have it.
  // They go straight onto the board, where "+ Assign a program" on their page puts a program on their plan.
  const DST_LOCATIONS = ["DST North", "DST West", "DST South", "DST Arizona", "DST Remote Training"];
  const POSITIONS = ["Pitcher", "Catcher", "Infield", "Outfield"];
  async function nextAthleteId() {
    let max = 0;
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("athletes").select("id").range(from, from + 999);
      if (error) throw error;
      data.forEach((r) => { const n = Number(r.id); if (n > max) max = n; });
      if (data.length < 1000) break;
    }
    return max + 1;
  }
  function newAthlete(typedName) {
    $("results").hidden = true;
    $("search").blur();
    let kind = "single", roster = "";
    const inp = (attrs) => el("input", { class: "na-in", autocomplete: "off", ...attrs });
    const sel = (opts, value) => el("select", { class: "na-in" }, ...opts.map(([v, t]) => el("option", { value: v, selected: v === value }, t)));
    const f = {
      name: inp({ type: "text", placeholder: "First and last name", value: typedName || "", autocapitalize: "words" }),
      loc: sel([["", "No location"], ...DST_LOCATIONS.map((l) => [l, l])], DST_LOCATIONS.includes(locFilter) ? locFilter : ""),
      position: sel([["Unassigned", "–"], ...POSITIONS.map((p) => [p, p])], "Unassigned"),
      throws: sel([["", "–"], ["R", "Right"], ["L", "Left"]], ""),
      bats: sel([["", "–"], ["R", "Right"], ["L", "Left"], ["S", "Switch"]], ""),
      ft: inp({ type: "number", inputmode: "numeric", min: 3, max: 7, placeholder: "ft", "aria-label": "Height, feet" }),
      inch: inp({ type: "number", inputmode: "decimal", min: 0, max: 11.5, step: 0.5, placeholder: "in", "aria-label": "Height, inches" }),
      lb: inp({ type: "number", inputmode: "decimal", min: 50, max: 400, step: 0.1, placeholder: "lb" }),
      dob: inp({ type: "date" }),
      team: inp({ type: "text", placeholder: "Optional" }),
      email: inp({ type: "email", placeholder: "name@example.com" }),
      phone: inp({ type: "tel", placeholder: "Mobile number" }),
    };
    const field = (label, ...kids) => el("label", { class: "na-field" }, el("span", null, label), ...kids);
    const seg = (opts, get, set) => el("div", { class: "na-seg", role: "group" }, ...opts.map(([v, t, sub]) =>
      el("button", { type: "button", class: get() === v ? "on" : "", "aria-pressed": String(get() === v), onclick: () => { set(v); msg.textContent = ""; draw(); } }, t, sub ? el("small", null, sub) : null)));
    const msg = el("div", { class: "na-msg", role: "alert" });
    const go = el("button", { type: "submit", class: "na-go" }, "Create and add to the board");
    const body = el("div", { class: "na-body" });
    const draw = () => {
      const profile = kind === "profile";
      body.replaceChildren(
        seg([["single", "Single session", "Just a name"], ["profile", "Full profile", "Roster, details, contact"]], () => kind, (v) => { kind = v; }),
        field("Name", f.name),
        profile ? el("div", { class: "na-field" }, el("span", null, "Roster ", el("b", { class: "na-req" }, "(required)")),
          seg([["pro", "Pro baseball"], ["hs", "High school / youth"]], () => roster, (v) => { roster = v; })) : null,
        field("Location", f.loc),
        profile ? el("div", { class: "na-grid" },
          field("Position", f.position), field(roster === "hs" ? "School / team" : "Team", f.team),
          field("Throws", f.throws), field("Bats", f.bats),
          field("Height", el("div", { class: "na-pair" }, f.ft, f.inch)), field("Weight (lb)", f.lb),
          field("Date of birth", f.dob), field("Phone", f.phone),
          el("label", { class: "na-field na-wide" }, el("span", null, "Email"), f.email))
          : el("div", { class: "na-hint" }, "For someone in for one session. They show on the dashboard tagged “Single session”, and can be made a full profile there any time."),
        msg);
    };
    let wrap = null;
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const close = () => { if (wrap) wrap.remove(); document.removeEventListener("keydown", onKey); };
    async function submit(e) {
      e.preventDefault();
      const name = f.name.value.trim().replace(/\s+/g, " ");
      if (!name) { msg.textContent = "Type their name."; f.name.focus(); return; }
      const profile = kind === "profile";
      if (profile && !roster) { msg.textContent = "Pick the roster: Pro baseball or High school / youth."; return; }
      let heightIn = null, lb = null;
      if (profile && (f.ft.value || f.inch.value)) {
        heightIn = Math.round(((parseFloat(f.ft.value) || 0) * 12 + (parseFloat(f.inch.value) || 0)) * 2) / 2;
        if (!(heightIn >= 40 && heightIn <= 96)) { msg.textContent = "Check the height (feet, then inches)."; return; }
      }
      if (profile && f.lb.value) {
        lb = Math.round(parseFloat(f.lb.value) * 10) / 10;
        if (!(lb >= 50 && lb <= 400)) { msg.textContent = "Check the weight (pounds)."; return; }
      }
      const same = athletes.find((a) => a.name.toLowerCase() === name.toLowerCase());
      if (same && !window.confirm(`${same.name} is already on file${same.sub ? ` (${same.sub})` : ""}. Make a second athlete with the same name?\n\nCancel to put the one on file on the board instead.`)) { close(); add(same.id); return; }
      const data = { name, position: profile ? f.position.value : "Unassigned", jersey: "--", status: "active", league: "", team: profile ? f.team.value.trim() : "", photoUrl: "", dstLocation: f.loc.value, wellness: [], load: [], isCustom: true, addedInCoachMode: true };
      if (profile) {
        if (roster === "hs") data.rosterGroup = "hs-youth";
        if (f.throws.value) data.throws = f.throws.value;
        if (f.bats.value) data.bats = f.bats.value;
        if (heightIn) data.heightIn = heightIn;
        if (f.dob.value) data.dob = f.dob.value;
        if (f.email.value.trim()) data.email = f.email.value.trim();
        if (f.phone.value.trim()) data.phone = f.phone.value.trim();
      } else data.singleSession = true;
      go.disabled = true;
      msg.textContent = "Saving…";
      try {
        let id = null;
        for (let tries = 0; tries < 3 && !id; tries += 1) {
          const n = await nextAthleteId();
          const { error } = await sb.from("athletes").insert({ id: String(n), data: { id: n, ...data } });
          if (!error) id = String(n);
          else if (error.code !== "23505") throw error; // (23505: that number was taken a moment ago; take the next)
        }
        if (!id) throw new Error("couldn't number the new athlete");
        if (lb) {
          const t = new Date(), key = `bw-${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, "0")}${String(t.getDate()).padStart(2, "0")}|0`;
          const { error } = await sb.from("athlete_logs").upsert({ athlete_id: id, program_id: "profile", key, value: String(lb), source: "coach", updated_at: t.toISOString() });
          if (error) window.alert(`${name} was added, but their weight didn't save. Add it on their Body Comp on the dashboard.`);
        }
        await loadAthletes();
        close();
        add(id);
      } catch (err) {
        go.disabled = false;
        msg.textContent = `Couldn't save ${name}: ${(err && err.message) || "check your connection and try again"}.`;
      }
    }
    draw();
    wrap = el("div", { class: "na-wrap", onclick: (e) => { if (e.target === wrap) close(); } },
      el("form", { class: "na-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "na-title", onsubmit: submit, novalidate: true },
        el("button", { type: "button", class: "na-x", "aria-label": "Close", onclick: close }, "×"),
        el("h2", { id: "na-title" }, "New athlete"),
        body,
        el("div", { class: "na-actions" }, el("button", { type: "button", class: "na-cancel", onclick: close }, "Cancel"), go)));
    document.body.append(wrap);
    document.addEventListener("keydown", onKey);
    f.name.focus();
  }

  async function loadAthletes() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("athletes").select("id,data").range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) break;
    }
    // Only active people can be put on the board: athletes on any roster, and coaches. Inactive athletes and
    // alumni are left out (and drop off a board they were on).
    athletes = all.filter((r) => ((r.data || {}).status || "active").toLowerCase() === "active").map((r) => {
      const d = r.data || {};
      const coach = d.rosterGroup === "coaches";
      const cubsRoster = d.rosterGroup === "cubs-40man";
      const where = coach ? "Coaches" : d.dstLocation || (cubsRoster ? "Chicago Cubs" : "No location");
      return {
        id: String(r.id),
        name: d.name || "Unnamed",
        where, // where they train (the line under their name)
        wheres: cubsRoster && d.dstLocation ? [where, "Chicago Cubs"] : [where], // the location picker: a Cubs player who is also a DST client is under both
        sub: [where === "No location" ? "" : coach ? "Coach" : where, d.position && d.position !== "Unassigned" ? d.position : ""].filter(Boolean).join(" · "),
        cubs: cubsRoster && !d.dstLocation, // Cubs-only players get the Cubs look, as on their own link
        remote: d.dstLocation === "DST Remote Training", // their equipment list is checked when a speed session is sent to their app
        position: d.position || "", throws: d.throws || "", bats: d.bats || "", email: d.email || "", // for Motion Capture
        tp: d.throwingProgression && d.throwingProgression.start ? { start: d.throwingProgression.start, weeks: d.throwingProgression.weeks || [] } : null, // today's throwing, for Team today
      };
    }).sort((a, b) => lastFirst(a.name).localeCompare(lastFirst(b.name)));
    fillLocations();
  }

  // ---- the tour ----------------------------------------------------------------------------------------
  // When a coach opens Coach Mode, a short tour lights up each part of the screen in turn with a line on what it
  // does. The ? beside the switch plays it again.
  const TOUR = [
    { title: "Welcome to Coach Mode", text: "Run a session for a whole group from a tablet, a phone or a computer: everyone's program in one place, logged as you go. Here's a quick look around." },
    { sel: ".side-row", title: "Tools and Show", text: "Tools opens Speed (a group speed program), Group Testing (a sheet of trials, best and average saved, PRs flagged), Log lifts (log today for everyone on the board at once), Team today and Motion Capture. Show picks a location to list everyone there, or puts a saved group on the board in one tap." },
    { sel: ".add", title: "Add your athletes", text: "Search for anyone active (athletes and coaches). Tick as many as you like, then add them all at once or save them as a group. + New adds someone not on file yet: a single session (just a name) or a full profile." },
    { sel: "#list", title: "Your board", text: "Tap a name to open their program. A name turns green once they finish a workout today, and × takes them off. The board is remembered on this device." },
    { sel: "#stage", title: "Their program", text: "The same program the athlete sees on their phone. Log weights and reps as they go, and tap an exercise's name for its video. On a wide screen the whole day shows as text beside it." },
    // these two point at a button on the program that's open, or at the program area when there isn't one
    { sel: "#stage", inFrame: "button.swap", title: "Switch an exercise", text: "Tap ⇄ beside an exercise to swap it for another or change its sets and reps; the exercise library fills in names as you type. If it comes up on that day in later weeks, you're asked whether to change those too. The change is folded into their program on the dashboard." },
    { sel: "#stage", inFrame: "button.film:not(.check)", title: "Add a video to the library", text: "A red camera means the exercise has no video yet. Tap it to film a short clip, and it becomes that exercise's video everywhere it's programmed, for every athlete. Swapping in an exercise the library doesn't have offers to film it, or to add it without a video." },
    { sel: ".mode-switch", title: "Back to the dashboard", text: "Flip the switch to go back. The ? beside it plays this tour again. The sun and moon switch between light and dark, the same setting as your app." },
  ];
  // It plays by itself on a coach's first TOUR_TIMES visits to Coach Mode, counted on their login and on this
  // device (whichever is higher). The count started over in October 2026, so coaches who had already seen it once
  // get it again. Playing it from the ? doesn't count.
  const TOUR_TIMES = 3;
  const tourKey = () => `coachTourViews:${user.id}`;
  function tourViews() {
    let here = 0;
    try { here = Number(localStorage.getItem(tourKey())) || 0; } catch (e) { /* private window */ }
    return Math.max(here, Number((user.user_metadata || {}).coachTourViews) || 0);
  }
  function countTourView() {
    const n = tourViews() + 1;
    try { localStorage.setItem(tourKey(), String(n)); } catch (e) { /* private window: the login still counts it */ }
    sb.auth.updateUser({ data: { coachTourViews: n } }).catch(() => {});
  }
  let tourEl = null;
  function startTour() {
    endTour();
    $("results").hidden = true;
    let step = 0;
    const spot = el("div", { class: "tour-spot" });
    const card = el("div", { class: "tour-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-title" });
    tourEl = el("div", { class: "tour" }, spot, card);
    document.body.append(tourEl);
    // a button on the athlete's page that's showing (the first on the day), or null when there isn't one yet
    const frame = () => document.querySelector("#stage iframe:not([hidden])");
    const inFrame = (sel) => { const f = frame(); try { return (f && f.contentDocument && f.contentDocument.querySelector(sel)) || null; } catch (e) { return null; } };
    const rectOf = (s) => {
      const inner = s.inFrame && inFrame(s.inFrame);
      if (inner) {
        const f = frame().getBoundingClientRect(), r = inner.getBoundingClientRect();
        return { top: f.top + r.top, left: f.left + r.left, bottom: f.top + r.bottom, right: f.left + r.right, width: r.width, height: r.height };
      }
      const target = s.sel && document.querySelector(s.sel);
      return target && target.getBoundingClientRect();
    };
    const place = () => {
      const s = TOUR[step];
      const r = rectOf(s);
      const vw = window.innerWidth, vh = window.innerHeight, gap = 12;
      card.style.maxWidth = `${Math.min(360, vw - 32)}px`;
      const cw = card.offsetWidth, ch = card.offsetHeight;
      let top, left;
      if (!r || !r.width || !r.height) { // nothing to point at (or it is hidden on this screen): the card in the middle
        spot.hidden = true;
        top = (vh - ch) / 2; left = (vw - cw) / 2;
      } else {
        const pad = 6;
        spot.hidden = false;
        const t = Math.max(2, r.top - pad), l = Math.max(2, r.left - pad); // kept on screen, so the outline shows all round
        Object.assign(spot.style, { top: `${t}px`, left: `${l}px`, width: `${Math.min(vw - 2, r.right + pad) - l}px`, height: `${Math.min(vh - 2, r.bottom + pad) - t}px` });
        if (r.bottom + gap + ch <= vh - 8) { top = r.bottom + gap; left = r.left; } // below
        else if (r.top - gap - ch >= 8) { top = r.top - gap - ch; left = r.left; } // above
        else if (r.right + gap + cw <= vw - 8) { top = r.top; left = r.right + gap; } // to the right
        else { top = r.top + (r.height - ch) / 2; left = r.left + (r.width - cw) / 2; } // a big area: inside it
      }
      tourEl.classList.toggle("dim", spot.hidden); // with nothing lit, the whole screen is dimmed
      card.style.top = `${Math.max(8, Math.min(top, vh - ch - 8))}px`;
      card.style.left = `${Math.max(8, Math.min(left, vw - cw - 8))}px`;
    };
    const go = (n) => {
      if (n < 0) return;
      if (n >= TOUR.length) { endTour(); return; }
      step = n;
      const s = TOUR[step], last = step === TOUR.length - 1;
      card.replaceChildren(
        el("div", { class: "tour-count" }, `${step + 1} of ${TOUR.length}`),
        el("h2", { id: "tour-title" }, s.title),
        el("p", null, s.text),
        el("div", { class: "tour-foot" },
          last ? null : el("button", { class: "tour-skip", type: "button", onclick: endTour }, "Skip tour"),
          step ? el("button", { class: "tour-back", type: "button", onclick: () => go(step - 1) }, "Back") : null,
          el("button", { class: "tour-next", type: "button", onclick: () => go(step + 1) }, last ? "Done" : step ? "Next" : "Show me")));
      const inner = s.inFrame && inFrame(s.inFrame);
      if (inner) inner.scrollIntoView({ block: "center" }); // scrolled into view on their page first
      place();
      card.querySelector(".tour-next").focus();
    };
    const keys = (e) => {
      if (e.key === "Escape") endTour();
      else if (e.key === "ArrowRight") go(step + 1);
      else if (e.key === "ArrowLeft") go(step - 1);
    };
    tourEl._off = () => { window.removeEventListener("resize", place); document.removeEventListener("keydown", keys); };
    window.addEventListener("resize", place);
    document.addEventListener("keydown", keys);
    go(0);
  }
  function endTour() {
    if (!tourEl) return;
    tourEl._off();
    tourEl.remove();
    tourEl = null;
  }

  // ---- signing in ------------------------------------------------------------------------------------
  async function open(session) {
    user = session.user;
    $("login").hidden = true;
    $("board").hidden = false;
    $("me").textContent = user.email || "";
    try { await loadAthletes(); }
    catch (e) { $("stage").replaceChildren(el("div", { class: "empty" }, "Could not load the roster. Check your connection and reload.")); return; }
    const saved = recall();
    // the saved groups, for the "Load a group" list (the board still opens without them if this fails)
    try { await loadSpeedGroups(); } catch (e) { speedGroups = speedGroups || []; }
    fillGroups();
    picked = (saved.picked || []).filter((id) => byId(id)); // anyone removed from the roster since drops off
    show(picked.includes(saved.active) ? saved.active : picked[0] || null);
    loadDone();
    if (tourViews() < TOUR_TIMES) { countTourView(); setTimeout(startTour, 300); } // this coach's first few visits
    else setTimeout(checkMeasurables, 600); // group days whose measurables are still to be entered
  }
  function close() {
    endTour();
    user = null; picked = []; active = null;
    closeKpi(); closeSpeed(); closeLog(); closeTeam(); closeMocap(); closeMeasurables(); kpiSheet = {}; kpiHistory = [];
    frames.forEach((f) => f.remove()); frames.clear();
    $("board").hidden = true;
    $("login").hidden = false;
  }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-btn").disabled = true;
    $("login-err").textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    $("login-btn").disabled = false;
    if (error) $("login-err").textContent = error.message || "Sign-in failed.";
    else $("password").value = "";
  });
  $("signout").addEventListener("click", () => sb.auth.signOut());
  // Sign in with Google (@dynamicsportstraining.com), shown once it's turned on in Supabase (supabase-client.js)
  if (window.DSTGoogleLogin) {
    window.DSTGoogleLogin.available().then((on) => { $("google-btn").hidden = !on; $("google-or").hidden = !on; });
    $("google-btn").addEventListener("click", async () => {
      $("login-err").textContent = "";
      const { error } = await window.DSTGoogleLogin.signIn();
      if (error) $("login-err").textContent = error.message || "Google sign-in failed.";
    });
  }
  // the Coach Mode switch: flipping it off slides the knob back, then returns to the dashboard, or, for a coach
  // who came here from their own phone app (?from=app), back to their program
  const modeSwitch = document.querySelector(".mode-switch");
  if (new URLSearchParams(window.location.search).get("from") === "app") {
    modeSwitch.setAttribute("href", "athlete.html");
    modeSwitch.setAttribute("title", "Switch back to my program");
    modeSwitch.setAttribute("aria-label", "Coach Mode is on. Switch back to my program.");
    $("back-to-app").hidden = false;
  }
  modeSwitch.addEventListener("click", (e) => { e.preventDefault(); modeSwitch.classList.add("off"); setTimeout(() => { window.location.href = modeSwitch.getAttribute("href"); }, 320); });
  window.addEventListener("pageshow", () => modeSwitch.classList.remove("off"));
  $("tour-btn").addEventListener("click", startTour);
  $("kpi-btn").addEventListener("click", () => { if (kpiOpen) show(active); else openKpi(); });
  $("speed-btn").addEventListener("click", () => { if (speedOpen) show(active); else openSpeed(); });
  $("log-btn").addEventListener("click", () => { if (logOpen) show(active); else openLog(); });
  $("team-btn").addEventListener("click", () => { if (teamOpen) show(active); else openTeam(); });
  $("mocap-btn").addEventListener("click", () => { if (mocapOpen) show(active); else openMocap(); });
  $("show").addEventListener("change", (e) => {
    const v = e.target.value, i = v.indexOf(":"), kind = v.slice(0, i), val = v.slice(i + 1);
    const target = $(kind === "grp" ? "grp" : "loc");
    target.value = val;
    target.dispatchEvent(new Event("change"));
    fillShow();
  });
  // a tool picked from the Tools menu closes the menu; so does a tap anywhere else
  $("tools").addEventListener("click", (e) => { if (e.target.closest(".kpi-btn")) $("tools").open = false; });
  document.addEventListener("click", (e) => { if ($("tools").open && !e.target.closest("#tools")) $("tools").open = false; });
  $("grp").addEventListener("change", (e) => { const v = e.target.value; e.target.value = ""; if (v === "__save__") saveGroup(); else if (v) loadGroup(v); });
  $("loc").addEventListener("change", (e) => { locFilter = e.target.value; try { localStorage.setItem(locKey(), locFilter); } catch (ex) { /* private window */ } $("search").value = ""; if (locFilter) $("search").focus(); search(); });
  // the two side bars fold away for more room: the athletes (left) and the day summary (right), remembered here
  const panes = (() => { try { return JSON.parse(localStorage.getItem("coachPanes") || "{}"); } catch (e) { return {}; } })();
  const drawPanes = () => {
    $("board").classList.toggle("side-closed", !!panes.side);
    $("board").classList.toggle("pv-closed", !!panes.pv);
    const t = $("pv-toggle");
    t.textContent = panes.pv ? "‹" : "›";
    t.title = panes.pv ? "Show the day summary" : "Hide the day summary";
    t.setAttribute("aria-label", t.title);
    try { localStorage.setItem("coachPanes", JSON.stringify(panes)); } catch (e) { /* private window */ }
  };
  $("side-close").addEventListener("click", () => { panes.side = true; drawPanes(); });
  $("side-collapse").addEventListener("click", () => { panes.side = true; drawPanes(); }); // « at the top (any size; the menu across the top on a tablet held upright)
  $("side-open").addEventListener("click", () => { panes.side = false; drawPanes(); });
  // light or dark: the same setting as the coach's app ("appTheme" on this device). The athletes' pages open here
  // read it too, and change along with it when it's switched (athlete.js listens for the change).
  const SUN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  const coachTheme = () => { try { return localStorage.getItem("appTheme") === "light" ? "light" : "dark"; } catch (e) { return "dark"; } };
  const applyCoachTheme = (t) => {
    if (t === "light") document.documentElement.setAttribute("data-theme", "light"); else document.documentElement.removeAttribute("data-theme");
    document.querySelectorAll('.side-head img, .login img[src*="dst-logo"]').forEach((img) => { img.src = t === "light" ? "assets/dst-logo.png" : "assets/dst-logo-light.png"; });
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.setAttribute("content", t === "light" ? "#f2f3f5" : "#0a0a0a");
    const b = $("theme-btn");
    b.innerHTML = t === "light" ? MOON : SUN;
    b.title = t === "light" ? "Dark mode" : "Light mode";
    b.setAttribute("aria-label", t === "light" ? "Switch to dark mode" : "Switch to light mode");
  };
  applyCoachTheme(coachTheme());
  $("theme-btn").addEventListener("click", () => {
    const t = coachTheme() === "light" ? "dark" : "light";
    try { localStorage.setItem("appTheme", t); } catch (e) { /* private window: for now only */ }
    applyCoachTheme(t);
  });
  window.addEventListener("storage", (e) => { if (e.key === "appTheme") applyCoachTheme(coachTheme()); });
  $("pv-toggle").addEventListener("click", () => { panes.pv = !panes.pv; drawPanes(); });
  drawPanes();
  $("new-athlete").addEventListener("click", () => newAthlete(""));
  $("search").addEventListener("input", search);
  $("search").addEventListener("focus", search);
  $("search").addEventListener("click", search);
  $("search").addEventListener("keydown", (e) => {
    if (e.key === "Escape") { $("results").hidden = true; e.target.blur(); }
    if (e.key === "Enter") { if (checked.size) addChecked(); else { const first = $("results").querySelector(".result-check"); if (first) add(first.dataset.id); } }
  });
  // (a result just tapped has already been taken out of the list, so it is no longer inside .add: leave the list alone then)
  document.addEventListener("click", (e) => { if (e.target.isConnected && !e.target.closest(".add")) $("results").hidden = true; });

  // a Google sign-in from outside @dynamicsportstraining.com is signed back out (supabase-client.js), and the login says why
  const G = window.DSTGoogleLogin;
  let opening = false; // (the page load and the sign-in event can both bring the same session)
  const openIf = async (session) => {
    if (opening || user) return;
    opening = true;
    try {
      if (G && !(await G.allowed(session))) { close(); const m = G.deniedMessage(); if (m) $("login-err").textContent = m; return; }
      open(session);
    } finally { opening = false; }
  };
  sb.auth.getSession().then(({ data }) => { if (data && data.session) openIf(data.session); else close(); });
  sb.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") close();
    else if (event === "SIGNED_IN" && session && !user) openIf(session);
  });
})();
