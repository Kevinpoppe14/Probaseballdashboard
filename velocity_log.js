// Velocity Log: the Pull-Down Only Velocity Session Log sheet, one row a session, laid out like the paper one (Date,
// Session Type, Intent, a column a ball from 7 oz to 3 oz, Soreness, Session Notes, the protocol boxes underneath),
// with drop-downs for the session type, the intent, the drill thrown with each ball (the exercise library's
// "Velocity Drill" entries, + Drill to add one) and the soreness, and Print / Save PDF for the paper copy.
// The same sheet shows on the dashboard (an athlete's Throwing Program tab), in Coach Mode and on the athlete's phone
// (athlete.js), so it is plain JavaScript drawing its own DOM. It replaced the Velocity Day drop-in series (velocity_day.js).
//
// Kept in athlete_logs under the program id "velocity-log" (no program of that id; the phone saves it through
// /api/velo-drills, which checks the link), one row a value, keys a session id (its date, "2026-12-04", or
// "2026-12-04-2" for a second that day) and a part:
//   <sid>|type  <sid>|intent  <sid>|sore      the drop-downs
//   <sid>|d|7                                 the drill thrown with the 7 oz ball (a short code for its library entry; blank is Pull Down)
//   <sid>|t|7|1, <sid>|t|7|2 …                each throw's mph
//   <sid>|n|0 … <sid>|n|11                    the notes, a few words a key (a value holds 24 characters)
//   meta|block                                the Training Block at the top
//   meta|balls                                the ball weights shown as columns, heaviest first ("7,6,5,4,3" if none
//                                             saved); a column taken off keeps its throws, and they show again if it's put back
(function () {
  const PID = "velocity-log";
  const TAG = "Velocity Drill";
  const BALLS = ["7", "6", "5", "4", "3"];
  const TYPES = ["Baseline", "Pull Downs", "Hybrid"];
  const INTENTS = ["Pre-Test", "100%", "95%", "90%", "85%", "80%"];
  const OPEN = 2, MAX_REPS = 8, NOTE_KEYS = 12, NOTE_LEN = 24, PRINT_ROWS = 14;
  const SID = /^\d{4}-\d{2}-\d{2}(-\d)?$/;
  const K = {
    type: (s) => `${s}|type`, intent: (s) => `${s}|intent`, sore: (s) => `${s}|sore`,
    note: (s, i) => `${s}|n|${i}`, drill: (s, b) => `${s}|d|${b}`, rep: (s, b, n) => `${s}|t|${b}|${n}`,
    block: "meta|block", balls: "meta|balls",
  };
  // a ball weight in oz as kept in the keys: "7", "10", "2.5"
  const ballOk = (b) => /^\d{1,2}(\.\d)?$/.test(b) && parseFloat(b) > 0;
  const heavyFirst = (a, b) => parseFloat(b) - parseFloat(a);
  // the columns on an athlete's sheet
  const ballsOf = (log) => {
    const list = [...new Set(`${(log || {})[K.balls] || ""}`.split(",").map((x) => x.trim()).filter(ballOk))].sort(heavyFirst);
    return list.length ? list : BALLS.slice();
  };
  const TEXT = {
    title: "PULL-DOWN ONLY VELOCITY SESSION LOG",
    sub: (cols) => `Weighted Ball Progression: ${cols.map((b) => `${b} oz`).join(" → ")} · Target Volume: 3 Throws per Weight (${cols.length * 3} Total High-Intent Throws / Session)`,
    boxes: (cols) => [
      ["SESSION PROTOCOL (3 THROWS / WEIGHT)", `Complete full dynamic warm-up + sub-max plyo prep before logging. Throw 3 max-intent pull-downs per ball weight (${cols.length * 3} total logged throws) with 45–60 sec rest between throws.`],
      ["HOW TO LOG EACH CELL", "Record Peak / Avg (e.g., 88 / 86 mph) or write all 3 individual readings separated by slashes (e.g., 86 / 88 / 87) to track consistency across the 3-throw set."],
      ["RECOVERY & SORENESS RULE", "Space 100% pull-down sessions at least 72 hours apart (max 2x/week). If arm soreness exceeds 4/10 or peak velocity drops >3 mph, cap intent at 80% or deload."],
    ],
  };

  // a drill's short code, from its exercise-library id (the same as velocity_day.js, so a drill keeps its code)
  const drillKey = (id) => {
    let h = 5381;
    const s = String(id);
    for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return `d${h.toString(36)}`;
  };
  const nice = (v) => `${Math.round(v * 10) / 10}`;
  const stats = (vals) => {
    const n = (vals || []).map((v) => parseFloat(v)).filter((v) => v > 0);
    return n.length ? { n: n.length, peak: Math.max(...n), avg: n.reduce((a, b) => a + b, 0) / n.length } : null;
  };
  const splitNote = (t) => {
    const out = [];
    let line = "";
    `${t || ""}`.trim().split(/\s+/).filter(Boolean).forEach((word) => {
      let w = word;
      while (w.length > NOTE_LEN) { if (line) { out.push(line); line = ""; } out.push(w.slice(0, NOTE_LEN)); w = w.slice(NOTE_LEN); }
      if (!w) return;
      if (line && line.length + 1 + w.length > NOTE_LEN) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
    });
    if (line) out.push(line);
    return out.slice(0, NOTE_KEYS);
  };
  const md = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return `${m}/${d}/${String(y).slice(2)}`; };
  const dayNo = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  // the sessions in a log ({ key: value }), oldest first. Each has every ball on the sheet, and any other ball with a
  // throw in the log (one whose column was taken off).
  function sessions(log) {
    const L = log || {};
    const ids = new Set(), all = new Set(ballsOf(L));
    Object.keys(L).forEach((key) => {
      if (!L[key]) return;
      const s = key.split("|")[0], t = /^[^|]+\|t\|([^|]+)\|\d+$/.exec(key);
      if (SID.test(s)) ids.add(s);
      if (t && ballOk(t[1])) all.add(t[1]);
    });
    const every = [...all].sort(heavyFirst);
    return [...ids].sort().map((sid) => {
      const get = (key) => L[key] || "";
      const balls = {};
      every.forEach((b) => {
        const reps = [];
        for (let n = 1; n <= MAX_REPS; n += 1) reps.push(get(K.rep(sid, b, n)) || null);
        while (reps.length && !reps[reps.length - 1]) reps.pop();
        balls[b] = { drill: get(K.drill(sid, b)), reps, stats: stats(reps) };
      });
      const note = Array.from({ length: NOTE_KEYS }, (_, i) => get(K.note(sid, i))).filter(Boolean).join(" ");
      return { sid, date: sid.slice(0, 10), type: get(K.type(sid)), intent: get(K.intent(sid)), sore: get(K.sore(sid)), note, balls };
    });
  }
  // the recovery rule, for a session against the one before it
  function warnings(list, i) {
    const s = list[i], prev = list[i - 1], out = [];
    const sore = parseFloat(s.sore);
    if (sore > 4) out.push(`Soreness ${s.sore}/10. Over 4: cap intent at 80% or deload.`);
    if (prev) {
      Object.keys(s.balls).forEach((b) => {
        const now = s.balls[b], was = prev.balls[b];
        if (now.stats && was && was.stats && now.reps.filter(Boolean).length >= OPEN && was.stats.peak - now.stats.peak > 3) out.push(`${b} oz peak is down ${nice(was.stats.peak - now.stats.peak)} mph from ${md(prev.date)}. Over 3: cap intent at 80% or deload.`);
      });
      const gap = dayNo(s.date) - dayNo(prev.date);
      if (s.intent === "100%" && prev.intent === "100%" && gap < 3) out.push(`${gap === 0 ? "Same day as" : `${gap} day${gap === 1 ? "" : "s"} after`} the last 100% session (${md(prev.date)}). Space 100% sessions at least 72 hours apart.`);
    }
    return out;
  }

  // ---- styles (once a page) ----------------------------------------------------------------------------------
  const CSS = `
  .vl { --vl-line: var(--line, rgba(127,127,127,0.4)); --vl-head: #2b2b2b; font-variant-numeric: tabular-nums; }
  .vl-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 6px 24px; padding-bottom: 8px; border-bottom: 2px solid currentColor; margin-bottom: 10px; }
  .vl-title { margin: 0; font-size: 22px; font-weight: 900; letter-spacing: 0.01em; }
  .vl-sub { font-size: 12.5px; opacity: 0.75; margin-top: 2px; }
  .vl-who { display: flex; flex-wrap: wrap; gap: 6px 22px; font-size: 13px; align-items: center; }
  .vl-who input { width: 150px; height: 30px; padding: 0 8px; border: 1px solid var(--vl-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
  .vl-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 10px; }
  .vl-tools input[type=date] { height: 36px; padding: 0 8px; border: 1px solid var(--vl-line); border-radius: 8px; background: transparent; color: inherit; font: inherit; color-scheme: dark light; }
  .vl-btn { flex: 0 0 auto; width: auto; margin: 0; height: 36px; padding: 0 14px; border: 1px solid var(--vl-line); border-radius: 8px; background: transparent; color: inherit; font: inherit; font-weight: 700; cursor: pointer; }
  .vl-btn.main { background: var(--accent, #c8102e); border-color: var(--accent, #c8102e); color: #fff; }
  .vl-status { font-size: 12px; opacity: 0.75; }
  .vl-status.bad { color: #e5484d; opacity: 1; }
  .vl-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--vl-line); border-radius: 8px; }
  .vl-table { border-collapse: collapse; width: 100%; min-width: 1180px; font-size: 13px; }
  .vl-table th { background: var(--vl-head); color: #fff; font-size: 12px; font-weight: 800; padding: 6px 6px; text-align: center; vertical-align: middle; border-left: 1px solid #444; white-space: nowrap; }
  .vl-table th small { display: block; font-size: 10px; font-weight: 500; opacity: 0.75; }
  .vl-table th.vl-bh { position: relative; padding-right: 22px; padding-left: 22px; }
  .vl-colx { position: absolute; top: 3px; right: 3px; width: 18px; height: 18px; padding: 0; border: none; border-radius: 4px; background: none; color: #fff; opacity: 0.55; font-size: 14px; line-height: 18px; cursor: pointer; }
  .vl-colx:hover { opacity: 1; background: #e5484d; }
  .vl-table td { border-top: 1px solid var(--vl-line); border-left: 1px solid var(--vl-line); padding: 5px 5px; text-align: center; vertical-align: top; }
  .vl-table td:first-child, .vl-table th:first-child { border-left: none; }
  .vl-table .shade { background: rgba(127,127,127,0.10); }
  .vl-table select, .vl-table input, .vl-table textarea { box-sizing: border-box; width: 100%; min-width: 0; border: 1px solid var(--vl-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
  .vl-table select { height: 32px; padding: 0 4px; font-weight: 700; }
  .vl-table select option { color: #111; background: #fff; }
  .vl-table input[type=date] { height: 32px; padding: 0 4px; font-size: 12px; color-scheme: dark light; }
  .vl-table textarea { min-height: 58px; padding: 4px 6px; resize: vertical; font-size: 12.5px; }
  .vl-date { min-width: 122px; } .vl-type { min-width: 132px; } .vl-int { min-width: 98px; } .vl-sore { min-width: 66px; } .vl-notes { min-width: 160px; } .vl-x { width: 30px; }
  .vl-ball { min-width: 150px; }
  .vl-ball select { height: 28px; font-size: 11.5px; font-weight: 600; margin-bottom: 4px; }
  .vl-reps { display: grid; grid-template-columns: repeat(auto-fill, minmax(42px, 1fr)); gap: 4px; }
  .vl-reps input { height: 34px; padding: 0 2px; text-align: center; font-size: 15px; font-weight: 700; }
  .vl-reps input::placeholder { font-size: 11px; font-weight: 400; opacity: 0.5; }
  .vl-reps button { height: 34px; padding: 0; border: 1px dashed var(--vl-line); border-radius: 6px; background: none; color: inherit; opacity: 0.7; font: inherit; cursor: pointer; }
  .vl-sum { margin-top: 4px; font-size: 12px; white-space: nowrap; }
  .vl-sum b { font-size: 14px; }
  .vl-sum .pr { margin-left: 4px; padding: 0 6px; border-radius: 999px; background: #2ea043; color: #fff; font-size: 10.5px; font-weight: 800; }
  .vl-del { width: 26px; height: 26px; padding: 0; border: none; background: none; color: inherit; opacity: 0.5; font-size: 18px; cursor: pointer; }
  .vl-del:hover { opacity: 1; color: #e5484d; }
  .vl-warn td { border-top: none; padding: 0 8px 6px; text-align: left; font-size: 12px; color: #e0a100; }
  .vl-empty td { padding: 16px; opacity: 0.7; }
  .vl-foot { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin-top: 12px; }
  .vl-foot div { border: 1px solid var(--vl-line); border-radius: 8px; padding: 8px 10px; font-size: 12px; line-height: 1.45; }
  .vl-foot b { display: block; font-size: 11.5px; letter-spacing: 0.03em; margin-bottom: 3px; }
  `;
  function style() {
    if (document.getElementById("vl-style")) return;
    const s = document.createElement("style");
    s.id = "vl-style";
    s.textContent = CSS;
    document.head.append(s);
  }
  const h = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "value") n.value = v;
      else n.setAttribute(k, v === true ? "" : v);
    });
    kids.flat().forEach((c) => { if (c != null && c !== false) n.append(c.nodeType ? c : String(c)); });
    return n;
  };
  const select = (options, value, onchange, attrs) => {
    const s = h("select", attrs, options.map(([v, t]) => h("option", { value: v }, t)));
    s.value = value;
    if (s.value !== value) { s.prepend(h("option", { value }, value || "—")); s.value = value; }
    s.addEventListener("change", () => onchange(s.value, s));
    return s;
  };
  const mph = (v) => { const m = /\d+(\.\d+)?/.exec(`${v || ""}`.replace(",", ".")); return m ? m[0].slice(0, 6) : ""; };

  // ---- the sheet -----------------------------------------------------------------------------------------------
  // opts: { el, log: () => { key: value }, save(key, value), name, drills: () => [{ key, name }], addDrill(done) | null,
  //         status(text, bad) optional }. Hands back { refresh(), destroy() }: refresh() draws it again from the log
  //         (skipped while a box in it is being typed in; it catches up when the box is left).
  function sheet(opts) {
    style();
    const root = h("div", { class: "vl" });
    opts.el.replaceChildren(root);
    let stale = false;
    const statusEl = h("span", { class: "vl-status" });
    const status = (t, bad) => { statusEl.textContent = t || ""; statusEl.className = `vl-status${bad ? " bad" : ""}`; if (opts.status) opts.status(t, bad); };
    const log = () => opts.log() || {};
    const put = (key, value) => { opts.save(key, value || ""); };
    const drills = () => (opts.drills && opts.drills()) || [];
    const drillName = (code) => { const d = code && drills().find((x) => x.key === code); return d ? d.name : code ? "Drill" : "Pull Down"; };
    const typing = () => { const a = document.activeElement; return !!a && root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); };
    root.addEventListener("focusout", () => setTimeout(() => { if (stale && !typing()) draw(); }, 0));

    const addSession = (date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { status("Pick a date.", true); return; }
      const have = new Set(sessions(log()).map((s) => s.sid));
      let sid = date;
      for (let n = 2; have.has(sid) && n <= 9; n += 1) sid = `${date}-${n}`;
      if (have.has(sid)) { status("That day already has its sessions.", true); return; }
      const first = !have.size;
      put(K.type(sid), first ? "Baseline" : "Pull Downs");
      put(K.intent(sid), first ? "Pre-Test" : "100%");
      draw();
    };
    const keysOf = (sid) => Object.keys(log()).filter((k) => k.split("|")[0] === sid && log()[k]);
    const removeSession = (s) => {
      if (!window.confirm(`Take the ${md(s.date)} session off the velocity log? Its velocities go too.`)) return;
      keysOf(s.sid).forEach((k) => put(k, ""));
      draw();
    };
    const moveSession = (s, date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date === s.date) return;
      const have = new Set(sessions(log()).map((x) => x.sid));
      let sid = date;
      for (let n = 2; have.has(sid) && n <= 9; n += 1) sid = `${date}-${n}`;
      if (have.has(sid)) { status("That day already has its sessions.", true); draw(); return; }
      const L = { ...log() };
      keysOf(s.sid).forEach((k) => { put(`${sid}${k.slice(s.sid.length)}`, L[k]); put(k, ""); });
      draw();
    };

    function ballCell(s, b, best) {
      const one = s.balls[b];
      const sum = h("div", { class: "vl-sum" });
      const drawSum = () => {
        const reps = [];
        for (let n = 1; n <= MAX_REPS; n += 1) reps.push(log()[K.rep(s.sid, b, n)] || null);
        const x = stats(reps);
        sum.replaceChildren(...(x ? [h("b", null, nice(x.peak)), " / ", h("b", null, nice(x.avg)), " mph", x.peak >= best && x.n ? h("span", { class: "pr", title: "Best peak with this ball" }, "PR") : null].filter(Boolean) : ["– / – mph"]));
      };
      const opts2 = [["", "Pull Down"], ...drills().filter((d) => d.name.trim().toLowerCase() !== "pull down").map((d) => [d.key, d.name])];
      if (one.drill && !opts2.some(([v]) => v === one.drill)) opts2.push([one.drill, "Drill (loading…)"]); // the drill list still on its way
      if (opts.addDrill) opts2.push(["+", "+ Drill…"]);
      const pick = select(opts2, one.drill, (v, el) => {
        if (v === "+") { el.value = one.drill; opts.addDrill((d) => { if (d) { put(K.drill(s.sid, b), /^pull ?down$/i.test(d.name) ? "" : d.key); draw(); } }); return; }
        put(K.drill(s.sid, b), v);
      }, { "aria-label": `${b} oz drill` });
      const reps = h("div", { class: "vl-reps" });
      const count = Math.max(OPEN, one.reps.length);
      for (let n = 1; n <= count; n += 1) {
        const inp = h("input", { type: "text", inputmode: "decimal", placeholder: "mph", "aria-label": `${b} oz throw ${n} mph`, value: log()[K.rep(s.sid, b, n)] || "" });
        inp.addEventListener("change", () => { const v = mph(inp.value); inp.value = v; put(K.rep(s.sid, b, n), v); drawSum(); });
        reps.append(inp);
      }
      if (count < MAX_REPS) reps.append(h("button", { type: "button", title: "Add a throw", onclick: () => {
        const n = reps.querySelectorAll("input").length + 1;
        const inp = h("input", { type: "text", inputmode: "decimal", placeholder: "mph", "aria-label": `${b} oz throw ${n} mph` });
        inp.addEventListener("change", () => { const v = mph(inp.value); inp.value = v; put(K.rep(s.sid, b, n), v); drawSum(); });
        reps.lastChild.before(inp);
        if (n >= MAX_REPS) reps.lastChild.remove();
        inp.focus();
      } }, "+"));
      drawSum();
      return h("td", { class: `vl-ball${b === "5" ? " shade" : ""}` }, pick, reps, sum);
    }

    // + Weight / × on a column: the sheet's ball weights, kept in the log so every page shows the same columns
    const setCols = (cols) => {
      const t = [...new Set(cols)].sort(heavyFirst).join(",");
      if (t.length > 24) { status("That's as many weights as the sheet holds.", true); return false; }
      put(K.balls, t);
      draw();
      return true;
    };
    const addCol = () => {
      const raw = window.prompt("Ball weight to add, in oz (e.g. 8, 10, 2.5)");
      if (raw == null) return;
      const b = `${parseFloat(`${raw}`.replace(",", "."))}`;
      if (!ballOk(b) || parseFloat(b) > 32) { status("Type the weight in oz, like 8 or 2.5.", true); return; }
      const cols = ballsOf(log());
      if (cols.includes(b)) { status(`${b} oz is already on the sheet.`, true); return; }
      if (setCols([...cols, b])) status(`${b} oz added.`);
    };
    const removeCol = (b) => {
      const cols = ballsOf(log());
      if (cols.length <= 1) { status("The sheet needs at least one weight.", true); return; }
      const used = sessions(log()).some((s) => s.balls[b] && (s.balls[b].reps.some(Boolean) || s.balls[b].drill));
      if (used && !window.confirm(`Take the ${b} oz column off the sheet? The ${b} oz throws already logged stay saved, and show again if ${b} oz is added back.`)) return;
      if (setCols(cols.filter((x) => x !== b))) status(`${b} oz taken off.`);
    };

    function draw() {
      stale = false;
      const list = sessions(log());
      const cols = ballsOf(log());
      const best = {};
      cols.forEach((b) => { best[b] = Math.max(0, ...list.map((s) => (s.balls[b].stats ? s.balls[b].stats.peak : 0))); });
      const block = h("input", { type: "text", maxlength: "24", value: log()[K.block] || "", placeholder: "e.g. Off-Season Block 2", "aria-label": "Training block" });
      block.addEventListener("change", () => put(K.block, block.value.trim().slice(0, 24)));
      const when = h("input", { type: "date", value: localDay(), "aria-label": "Session date" });
      const rows = [];
      list.forEach((s, i) => {
        const dateIn = h("input", { type: "date", value: s.date, "aria-label": "Session date" });
        dateIn.addEventListener("change", () => moveSession(s, dateIn.value));
        const note = h("textarea", { rows: "2", maxlength: String(NOTE_KEYS * NOTE_LEN), placeholder: "Notes", "aria-label": "Session notes" });
        note.value = s.note;
        note.addEventListener("change", () => { const parts = splitNote(note.value); for (let n = 0; n < NOTE_KEYS; n += 1) put(K.note(s.sid, n), parts[n] || ""); });
        const warn = warnings(list, i);
        rows.push(h("tr", null,
          h("td", { class: "vl-date" }, dateIn),
          h("td", { class: "vl-type" }, select(TYPES.map((t) => [t, t.toUpperCase()]), s.type, (v) => { put(K.type(s.sid), v); if (v === "Baseline" && !s.intent) put(K.intent(s.sid), "Pre-Test"); }, { "aria-label": "Session type" })),
          h("td", { class: "vl-int" }, select(INTENTS.map((t) => [t, t]), s.intent, (v) => { put(K.intent(s.sid), v); draw(); }, { "aria-label": "Intent" })),
          cols.map((b) => ballCell(s, b, best[b])),
          h("td", { class: "vl-sore" }, select([["", "–"], ...Array.from({ length: 10 }, (_, n) => [String(n + 1), String(n + 1)])], s.sore, (v) => { put(K.sore(s.sid), v); draw(); }, { "aria-label": "Soreness 1 to 10" })),
          h("td", { class: "vl-notes" }, note),
          h("td", { class: "vl-x" }, h("button", { class: "vl-del", type: "button", title: "Take this session off", "aria-label": `Take the ${md(s.date)} session off`, onclick: () => removeSession(s) }, "×"))));
        if (warn.length) rows.push(h("tr", { class: "vl-warn" }, h("td", { colspan: String(cols.length + 6) }, warn.map((w) => `⚠ ${w}`).join("   "))));
      });
      if (!list.length) rows.push(h("tr", { class: "vl-empty" }, h("td", { colspan: String(cols.length + 6) }, "No sessions yet. Pick the date and press + Add session (the first is the Baseline / Pre-Test).")));
      root.replaceChildren(
        h("div", { class: "vl-head" },
          h("div", null, h("h2", { class: "vl-title" }, TEXT.title), h("div", { class: "vl-sub" }, TEXT.sub(cols))),
          h("div", { class: "vl-who" }, h("span", null, "Athlete: ", h("b", null, opts.name || "")), h("label", null, "Training Block: ", block))),
        h("div", { class: "vl-tools" }, when, h("button", { class: "vl-btn main", type: "button", onclick: () => addSession(when.value) }, "+ Add session"),
          opts.fixedBalls ? null : h("button", { class: "vl-btn", type: "button", title: "Add a ball weight column", onclick: addCol }, "+ Weight"),
          h("button", { class: "vl-btn", type: "button", onclick: () => print({ log: log(), name: opts.name, drills: drills() }) }, "Print / Save PDF"), statusEl),
        h("div", { class: "vl-scroll" }, h("table", { class: "vl-table", style: `min-width: ${430 + 150 * cols.length}px` },
          h("thead", null, h("tr", null,
            h("th", null, "Date"), h("th", null, "Session Type", h("small", null, "Velo / Hybrid")), h("th", null, "Intent", h("small", null, "% Effort")),
            cols.map((b) => h("th", { class: "vl-bh" }, `${b} oz Velo`, h("small", null, "Throws (Peak / Avg)"),
              opts.fixedBalls || cols.length < 2 ? null : h("button", { class: "vl-colx", type: "button", title: `Take the ${b} oz column off`, "aria-label": `Take the ${b} oz column off`, onclick: () => removeCol(b) }, "×"))),
            h("th", null, "Soreness", h("small", null, "1–10")), h("th", null, "Session Notes"), h("th", null, ""))),
          h("tbody", null, rows))),
        h("div", { class: "vl-foot" }, TEXT.boxes(cols).map(([t, d]) => h("div", null, h("b", null, t), d))));
    }
    draw();
    return {
      refresh() { if (typing()) { stale = true; return; } draw(); },
      status,
      destroy() { root.remove(); },
    };
  }

  // ---- the paper copy: the sheet as printed, landscape, every session plus blank rows to fill a page ---------------
  function printHtml({ log, name, drills }) {
    const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const list = sessions(log), cols = ballsOf(log);
    const dn = (code) => { const d = code && (drills || []).find((x) => x.key === code); return d ? d.name : ""; };
    const cell = (s, b) => {
      const one = s.balls[b], x = one.stats, throws = one.reps.filter(Boolean);
      return `<td class="${b === "5" ? "shade" : ""}">${x ? `<div class="pk">${nice(x.peak)} / ${nice(x.avg)} <span>mph</span></div>` : `<div class="blank">____ / ____ <span>mph</span></div>`}${throws.length ? `<div class="th">${esc(throws.join(" / "))}</div>` : ""}${dn(one.drill) ? `<div class="dr">${esc(dn(one.drill))}</div>` : ""}</td>`;
    };
    const row = (s) => `<tr><td>${md(s.date)}</td><td class="ty">${esc((s.type || "").toUpperCase())}</td><td class="in">${esc(s.intent)}</td>${cols.map((b) => cell(s, b)).join("")}<td>${esc(s.sore)}</td><td class="nt">${esc(s.note)}</td></tr>`;
    const blank = `<tr><td>____/____</td><td></td><td></td>${cols.map((b) => `<td class="${b === "5" ? "shade" : ""}"><div class="blank">____ / ____ <span>mph</span></div></td>`).join("")}<td></td><td></td></tr>`;
    const pad = Math.max(0, PRINT_ROWS - list.length);
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Velocity Session Log${name ? ` · ${esc(name)}` : ""}</title><style>
      @page { size: letter landscape; margin: 0.35in; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .head { display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; border-bottom: 2px solid #111; padding-bottom: 5px; margin-bottom: 8px; }
      h1 { margin: 0; font-size: 21px; font-weight: 900; }
      .sub { font-size: 10.5px; color: #333; margin-top: 2px; }
      .who { font-size: 11.5px; white-space: nowrap; }
      .who b { display: inline-block; min-width: 150px; border-bottom: 1px solid #111; padding: 0 4px; font-weight: 700; }
      .who span + span { margin-left: 18px; }
      table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10.5px; }
      thead { display: table-header-group; }
      th { background: #2b2b2b; color: #fff; font-size: 10.5px; padding: 4px 3px; border: 1px solid #555; }
      th small { display: block; font-weight: 400; font-size: 8.5px; color: #ccc; }
      td { border: 1px solid #888; padding: 3px 4px; text-align: center; vertical-align: middle; height: 30px; }
      tr { page-break-inside: avoid; }
      .shade { background: #e6e6e6; }
      .ty { font-weight: 800; font-size: 10px; }
      .in { font-weight: 700; }
      .pk { font-weight: 800; font-size: 11.5px; } .pk span, .blank span { font-weight: 400; font-size: 9px; }
      .blank { color: #777; }
      .th { font-size: 8.5px; color: #444; }
      .dr { font-size: 8.5px; font-style: italic; color: #444; }
      .nt { text-align: left; font-size: 9px; }
      .foot { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 10px; page-break-inside: avoid; }
      .foot div { border: 1px solid #999; background: #f2f2f2; padding: 6px 8px; font-size: 9.5px; line-height: 1.35; }
      .foot b { display: block; font-size: 10px; margin-bottom: 2px; }
    </style></head><body>
      <div class="head"><div><h1>${TEXT.title}</h1><div class="sub">${esc(TEXT.sub(cols))}</div></div>
        <div class="who"><span>Athlete: <b>${esc(name || "")}</b></span><span>Training Block: <b>${esc((log || {})[K.block] || "")}</b></span></div></div>
      <table><colgroup><col style="width:7%"><col style="width:9%"><col style="width:6%">${cols.map(() => `<col style="width:${(55 / cols.length).toFixed(2)}%">`).join("")}<col style="width:6%"><col style="width:17%"></colgroup>
        <thead><tr><th>Date</th><th>Session Type<small>Velo / Hybrid</small></th><th>Intent<small>% Effort</small></th>${cols.map((b) => `<th>${b} oz Velo<small>Throws (Peak / Avg)</small></th>`).join("")}<th>Soreness<small>1–10</small></th><th>Session Notes</th></tr></thead>
        <tbody>${list.map(row).join("")}${blank.repeat(pad)}</tbody></table>
      <div class="foot">${TEXT.boxes(cols).map(([t, d]) => `<div><b>${esc(t)}</b>${esc(d)}</div>`).join("")}</div>
    </body></html>`;
  }
  // Print / Save PDF: a window of its own (the browser's print dialog saves it as a PDF), or, where a new window is
  // refused (an app on a phone's home screen), a frame on this page
  function print(args) {
    const html = printHtml(args);
    const w = window.open("", "_blank");
    if (w && w.document) {
      w.document.open(); w.document.write(html); w.document.close();
      setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* the page stays open to print by hand */ } }, 350);
      return;
    }
    const f = document.createElement("iframe");
    f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.append(f);
    f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { /* nothing more to try */ } setTimeout(() => f.remove(), 60000); }, 350);
  }

  // + Drill from a coach's page: the exercise library gets it (or the one already there under that name), tagged so
  // it's in every Velocity Log's drop-down; its video is added in the exercise library like any other
  async function addDrill(sb, rawName) {
    const clean = `${rawName || ""}`.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!clean) return null;
    const { data: found } = await sb.from("exercises").select("id,data").ilike("data->>name", clean.replace(/[%_]/g, " ")).limit(1);
    const row = found && found[0];
    const id = row ? row.id : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const rec = row ? { ...row.data, tags: [...new Set([...(row.data.tags || []), TAG])] }
      : { name: clean, videoUrl: "", tier: "", pattern: "", region: "", laterality: "", equipment: [], tags: [TAG], cues: "" };
    const { error } = await sb.from("exercises").upsert({ id, data: rec });
    if (error) throw error;
    return { id, key: drillKey(id), name: rec.name, videoUrl: rec.videoUrl || "" };
  }

  window.VeloLog = { PID, TAG, BALLS, TYPES, INTENTS, K, sessions, ballsOf, warnings, stats, nice, drillKey, splitNote, sheet, print, printHtml, addDrill };
})();
