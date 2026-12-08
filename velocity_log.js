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
//   <sid>|d|7                                 the drill thrown with the 7 oz ball (a short code for its library entry,
//                                             "=Rocker" for a drill by its name; blank is Pull Down)
//   <sid>|p|7                                 the throws planned for it (the boxes it opens with)
//   <sid>|t|7|1, <sid>|t|7|2 …                each throw's mph
//   <sid>|d|5_2, <sid>|p|5_2, <sid>|t|5_2|1   a second drill with the same ball later in the session (5_3 a third …)
//   <sid>|n|0 … <sid>|n|11                    the notes, a few words a key (a value holds 24 characters)
//   meta|block                                the Training Block at the top
//   meta|balls                                the ball weights shown as columns, heaviest first ("7,6,5,4,3" if none
//                                             saved); a column taken off keeps its throws, and they show again if it's put back
//
// A session can be planned before it's thrown: on the sheet (Plan a session: a date, a drill package or a program's velo
// day, the throws) or in a program, where a throwing day's series or section named "Velo Session" / "Velo Day" (its
// drills with a ball weight in oz, sets x reps the throws) or a drill of that name is a velo session. On the athlete's
// app that day shows the plan and opens this sheet at it. A session from a program day says which:
//   <sid>|src                                the program day's first drill id (its velo rows' first)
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
    note: (s, i) => `${s}|n|${i}`, drill: (s, b) => `${s}|d|${b}`, rep: (s, b, n) => `${s}|t|${b}|${n}`, plan: (s, b) => `${s}|p|${b}`, src: (s) => `${s}|src`,
    block: "meta|block", balls: "meta|balls",
  };
  // a ball weight in oz as kept in the keys: "7", "10", "2.5"; a slot is a ball, or a later drill with it ("5_2")
  const ballOk = (b) => /^\d{1,2}(\.\d)?$/.test(b) && parseFloat(b) > 0;
  const slotOk = (x) => /^\d{1,2}(\.\d)?(_[2-9])?$/.test(`${x}`) && ballOk(`${x}`.split("_")[0]);
  const ballOfSlot = (x) => `${x}`.split("_")[0];
  const slotNo = (x) => parseInt(`${x}`.split("_")[1] || "1", 10);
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

  // a drill as kept for a slot: "" (Pull Down), a library drill's code, or "=Name"
  const nameKey = (t) => `${t || ""}`.toLowerCase().replace(/[^a-z0-9]/g, "");
  const isPullDown = (t) => /^pull ?-?downs?$/i.test(`${t || ""}`.trim());
  const drillCode = (name, drills) => {
    const t = `${name || ""}`.trim();
    if (!t || isPullDown(t)) return "";
    const d = (drills || []).find((x) => nameKey(x.name) === nameKey(t));
    return d ? d.key : `=${t}`.slice(0, 24);
  };
  const drillLabel = (code, drills) => {
    if (!code) return "Pull Down";
    if (code[0] === "=") return code.slice(1);
    const d = (drills || []).find((x) => x.key === code);
    return d ? d.name : "Drill";
  };

  // the sessions in a log ({ key: value }), oldest first. Each has every ball on the sheet, and any other ball thrown or
  // planned in the log (one whose column was taken off): balls[b] = { drill, reps, stats, plan, slots }, where slots
  // are its drills in the order thrown ([{ slot, drill, plan, reps, stats }], the first always there) and reps, stats
  // and plan are all of them together.
  function sessions(log) {
    const L = log || {};
    const ids = new Set(), all = new Set(ballsOf(L)), slotsOf = {};
    Object.keys(L).forEach((key) => {
      if (!L[key]) return;
      const p = key.split("|"), s = p[0];
      if (!SID.test(s)) return;
      ids.add(s);
      if ((p[1] === "t" || p[1] === "d" || p[1] === "p") && slotOk(p[2])) {
        (slotsOf[s] = slotsOf[s] || new Set()).add(p[2]);
        if (p[1] !== "d") all.add(ballOfSlot(p[2]));
      }
    });
    const every = [...all].sort(heavyFirst);
    return [...ids].sort().map((sid) => {
      const get = (key) => L[key] || "";
      const balls = {};
      every.forEach((b) => {
        const later = [...(slotsOf[sid] || [])].filter((x) => x !== b && ballOfSlot(x) === b).sort((x, y) => slotNo(x) - slotNo(y));
        const slots = [b, ...later].map((slot) => {
          const reps = [];
          for (let n = 1; n <= MAX_REPS; n += 1) reps.push(get(K.rep(sid, slot, n)) || null);
          while (reps.length && !reps[reps.length - 1]) reps.pop();
          const p = parseInt(get(K.plan(sid, slot)), 10);
          return { slot, drill: get(K.drill(sid, slot)), plan: p > 0 ? Math.min(MAX_REPS, p) : 0, reps, stats: stats(reps) };
        });
        const reps = slots.flatMap((x) => x.reps.filter(Boolean));
        balls[b] = { drill: slots[0].drill, reps, stats: stats(reps), plan: slots.reduce((t, x) => t + x.plan, 0), slots };
      });
      const note = Array.from({ length: NOTE_KEYS }, (_, i) => get(K.note(sid, i))).filter(Boolean).join(" ");
      const planned = Object.values(balls).reduce((t, x) => t + x.plan, 0), thrown = Object.values(balls).reduce((t, x) => t + x.reps.length, 0);
      return { sid, date: sid.slice(0, 10), type: get(K.type(sid)), intent: get(K.intent(sid)), sore: get(K.sore(sid)), note, balls, planned, thrown, src: get(K.src(sid)) };
    });
  }

  // ---- planning --------------------------------------------------------------------------------------------------
  // a program row's ball (a "Ball" box, the ball weight column "5 oz", or "5oz" in its name), drill and throws
  const isMark = (t) => /\bvelo(city)?\s*(session|day|log|work)\b/i.test(`${t || ""}`) || /^\s*velo(city)?\s*$/i.test(`${t || ""}`);
  const ozOf = (t) => { const m = /(\d{1,2}(?:\.\d)?)\s*oz\b/i.exec(`${t || ""}`); return m && ballOk(`${parseFloat(m[1])}`) ? `${parseFloat(m[1])}` : null; };
  const ballBox = (e) => ((e && Array.isArray(e.extras) && e.extras) || []).find((x) => x && /^ball$/i.test(`${x.label || ""}`.trim())) || null;
  const ballOfRow = (e) => {
    const bx = ballBox(e);
    if (bx) { const v = `${bx.value || ""}`.trim(); if (ballOk(v)) return `${parseFloat(v)}`; if (ozOf(v)) return ozOf(v); }
    return ozOf(e.weight) || ozOf(e.name);
  };
  const drillOfRow = (e) => `${e.name || ""}`.replace(/\(?\b\d{1,2}(\.\d)?\s*oz\b\.?\)?/i, " ").replace(/\s+/g, " ").replace(/^[\s\-–·:@]+|[\s\-–·:@]+$/g, "").trim() || "Pull Down";
  const throwsOfRow = (e) => {
    const box = ((e && e.extras) || []).find((x) => x && /^throws$/i.test(`${x.label || ""}`.trim()) && parseInt(x.value, 10) > 0);
    if (box) return Math.min(MAX_REPS, parseInt(box.value, 10));
    const n = ((e && e.groups) || []).reduce((t, g) => {
      const s = parseInt(g.sets, 10), r = parseInt(g.reps, 10);
      return t + ((s > 0 || r > 0) ? (s > 0 ? s : 1) * (r > 0 ? r : 1) : 0);
    }, 0);
    return Math.min(MAX_REPS, n || 0);
  };
  const lineOf = (e) => ({ ball: ballOfRow(e), drill: drillOfRow(e), throws: throwsOfRow(e) });
  // the velo session in a program day, if it has one: { ids (its rows), first (the first row's id), lines, title }.
  // Its rows are a series or section named Velo Session / Velo Day (or holding a drill of that name), the drills in it
  // with a ball in oz its lines; a drill of that name anywhere; and any drill with a "Ball" box (the old Velocity Day).
  function dayPlan(s) {
    const ids = new Set(), lines = [];
    let first = null, title = "";
    const take = (e, line) => { if (!first) first = e.id; ids.add(e.id); if (line) lines.push(lineOf(e)); };
    const named = (e) => e && `${e.name || ""}`.trim();
    if (s && window.isSpeedSession && window.isSpeedSession(s)) {
      window.speedSections(s).forEach((sec) => sec.series.forEach((sr) => {
        const list = sr.drills.map((d) => d.e).filter(named);
        const marked = isMark(sec.name) || isMark(sr.name) || list.some((e) => isMark(e.name));
        if (marked && !title) title = [sr.name, sec.name, (list.find((e) => isMark(e.name)) || {}).name].find((t) => isMark(t)) || "";
        list.forEach((e) => {
          if (isMark(e.name) && !ballOfRow(e)) take(e, false);
          else if (ballBox(e) || (marked && ballOfRow(e))) take(e, true);
        });
      }));
    } else {
      ((s && s.exercises) || []).filter(named).forEach((e) => {
        if (isMark(e.name) && !ballOfRow(e)) { take(e, false); if (!title) title = e.name.trim(); } else if (ballBox(e)) take(e, true);
      });
    }
    return first ? { ids, first, lines: lines.filter((l) => l.ball), title: title || "Velo Session" } : null;
  }
  const linesOf = (rows) => (rows || []).filter((e) => e && `${e.name || ""}`.trim() && !isMark(e.name)).map(lineOf).filter((l) => l.ball);
  // a saved series that is a drill package: named for velo or pull-downs, holding a Velo Session drill, or with Ball boxes
  const packageOf = (series) => {
    const rows = (window.seriesDrills ? window.seriesDrills(series) : []).filter((e) => e && `${e.name || ""}`.trim());
    if (!(/velo|pull ?-?down/i.test(series.name || "") || rows.some((e) => isMark(e.name) || ballBox(e)))) return null;
    const lines = linesOf(rows);
    return lines.length ? { name: series.name || "Series", lines } : null;
  };
  // the session a program day's velo session started on the log, in the plan's week starting `weekStart` (a program
  // repeats its weeks when its block runs longer, so the same drill is in more than one week)
  const isoOf = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  const sessionFor = (list, first, weekStart) => {
    const src = String(first).slice(0, 24), w0 = dayNo(weekStart);
    return list.filter((x) => x.src === src && dayNo(x.date) >= w0 && dayNo(x.date) < w0 + 7).pop() || null;
  };
  // the date a program day's session goes on: the date the coach gave the day, else today in its week, else the week's first day
  const dateFor = (s, weekStart, today) => {
    if (s && /^\d{4}-\d{2}-\d{2}$/.test(s.date || "")) return s.date;
    const t = today || localDay(), w0 = dayNo(weekStart);
    return dayNo(t) >= w0 && dayNo(t) < w0 + 7 ? t : weekStart;
  };
  // a program's velo days near a date (two weeks before to five after), for the sheet's Plan a session: [{ name, lines,
  // pid, first, date }], leaving out any already on the log (a session there with its src that week)
  function programDays(plan, programById, log, today) {
    const list = sessions(log), out = [];
    if (!plan || !plan.startDate) return out;
    const t0 = dayNo(today || localDay()), start = dayNo(plan.startDate);
    (plan.blocks || []).forEach((b) => {
      const p = b.programId && programById(b.programId);
      if (!p || !(p.weeks || []).length || p.daily) return;
      for (let k = 0; k < (b.len || p.weeks.length); k += 1) {
        const wk = start + (b.start + k) * 7, w = p.weeks[k % p.weeks.length];
        if (wk < t0 - 14 || wk > t0 + 35) continue;
        (w.sessions || []).forEach((s, si) => {
          const d = dayPlan(s);
          if (!d || sessionFor(list, d.first, isoOf(wk))) return; // already on the log
          out.push({ name: `${md(isoOf(wk))} week · ${w.name || `Week ${k + 1}`} · ${s.name || `Day ${si + 1}`} · ${d.title}`, lines: d.lines, pid: String(p.id), first: d.first, week: wk, date: dateFor(s, isoOf(wk), today) });
        });
      }
    });
    return out.sort((x, y) => x.week - y.week);
  }
  // the sheet's columns: its weights, and any ball planned in a session still to come
  const sheetCols = (log, list) => {
    const today = localDay();
    return [...new Set([...ballsOf(log), ...(list || sessions(log)).filter((s) => s.date >= today).flatMap((s) => Object.keys(s.balls).filter((b) => s.balls[b].plan))])].sort(heavyFirst);
  };
  // the standard session: each weight on the sheet, Pull Down, `each` throws (3)
  const standardLines = (log, each) => ballsOf(log).map((b) => ({ ball: b, drill: "Pull Down", throws: each || 3 }));
  // a session planned on the log: `lines` [{ ball, drill (a name), throws }] on `date`, in a session that day with nothing
  // thrown yet (reuse; keepPlan leaves one already planned as it is) or a new one. Hands back its id.
  function planSession(log, put, date, lines, opt) {
    const o = opt || {}, list = sessions(log);
    let sid = null;
    const open = o.reuse ? list.find((s) => s.date === date && !s.thrown) : null;
    if (open) {
      sid = open.sid;
      if (o.src) put(K.src(sid), String(o.src).slice(0, 24));
      if (o.keepPlan && open.planned) return sid;
      Object.keys(log || {}).forEach((k) => { const p = k.split("|"); if (p[0] === sid && (p[1] === "p" || p[1] === "d")) put(k, ""); });
    } else {
      const have = new Set(list.map((s) => s.sid));
      sid = date;
      for (let n = 2; have.has(sid) && n <= 9; n += 1) sid = `${date}-${n}`;
      if (have.has(sid)) return null;
      put(K.type(sid), o.type || (list.length ? "Pull Downs" : "Baseline"));
      put(K.intent(sid), o.intent || (list.length ? "100%" : "Pre-Test"));
      if (o.src) put(K.src(sid), String(o.src).slice(0, 24));
    }
    const used = {};
    (lines || []).forEach((l) => {
      const b = `${parseFloat(l.ball)}`;
      if (!ballOk(b)) return;
      used[b] = (used[b] || 0) + 1;
      if (used[b] > 9) return;
      const slot = used[b] === 1 ? b : `${b}_${used[b]}`;
      put(K.drill(sid, slot), drillCode(l.drill, o.drills));
      put(K.plan(sid, slot), String(Math.min(MAX_REPS, l.throws > 0 ? l.throws : 3)));
    });
    return sid;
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
  .vl-ball { min-width: 172px; }
  .vl-ball select { height: 28px; font-size: 11.5px; font-weight: 600; margin-bottom: 4px; }
  .vl-reps { display: grid; grid-template-columns: repeat(auto-fill, minmax(42px, 1fr)); gap: 4px; }
  .vl-reps input { height: 34px; padding: 0 2px; text-align: center; font-size: 15px; font-weight: 700; }
  .vl-reps input::placeholder { font-size: 11px; font-weight: 400; opacity: 0.5; }
  .vl-reps button { height: 34px; padding: 0; border: 1px dashed var(--vl-line); border-radius: 6px; background: none; color: inherit; opacity: 0.7; font: inherit; cursor: pointer; }
  .vl-sum { margin-top: 4px; font-size: 12px; white-space: nowrap; }
  .vl-sum b { font-size: 14px; }
  .vl-sum .pr { margin-left: 4px; padding: 0 6px; border-radius: 999px; background: #2ea043; color: #fff; font-size: 10.5px; font-weight: 800; }
  .vl-slot.later { margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--vl-line); }
  .vl-slot.unused { opacity: 0.55; }
  .vl-slot-top { display: flex; gap: 4px; align-items: center; margin-bottom: 4px; }
  .vl-ball .vl-slot-top select { flex: 1 1 auto; margin-bottom: 0; }
  .vl-ball .vl-slot-top select.vl-plan { flex: 0 0 50px; width: 50px; padding: 0 2px; }
  .vl-plan-t { flex: 0 0 auto; font-size: 11.5px; font-weight: 700; opacity: 0.75; }
  .vl-slotx { flex: 0 0 22px; width: 22px; height: 22px; padding: 0; border: none; background: none; color: inherit; opacity: 0.5; font-size: 15px; cursor: pointer; }
  .vl-slotx:hover { opacity: 1; color: #e5484d; }
  .vl-more { display: block; width: 100%; margin-top: 6px; height: 24px; padding: 0; border: 1px dashed var(--vl-line); border-radius: 6px; background: none; color: inherit; opacity: 0.7; font: inherit; font-size: 11.5px; cursor: pointer; }
  .vl-more:hover { opacity: 1; }
  .vl-planned { margin-top: 4px; font-size: 11px; opacity: 0.85; }
  .vl-planned .chip, .vl-chip { display: inline-block; margin-right: 4px; padding: 0 6px; border-radius: 999px; background: var(--accent, #c8102e); color: #fff; font-size: 10px; font-weight: 800; }
  .vl-table tr.vl-focus > td { background: rgba(200,16,46,0.10); }
  .vl-btn.on { border-color: var(--accent, #c8102e); }
  .vl-planbox { border: 1px solid var(--vl-line); border-radius: 8px; padding: 10px; margin: 0 0 10px; display: grid; gap: 8px; }
  .vl-planrow { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; font-size: 13px; }
  .vl-planrow label { display: flex; align-items: center; gap: 6px; }
  .vl-planrow label.grow { flex: 1 1 260px; }
  .vl-planrow select, .vl-planrow input { height: 34px; padding: 0 8px; border: 1px solid var(--vl-line); border-radius: 6px; background: transparent; color: inherit; font: inherit; color-scheme: dark light; }
  .vl-planrow label.grow select { flex: 1 1 auto; min-width: 0; }
  .vl-planrow select option { color: #111; background: #fff; }
  .vl-planlines { display: flex; flex-wrap: wrap; gap: 6px; font-size: 12.5px; align-items: center; }
  .vl-planlines span { padding: 2px 8px; border: 1px solid var(--vl-line); border-radius: 999px; }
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
  //         status(text, bad) optional, fixedBalls (the athlete's own page: no weights, plan or Plan a session),
  //         packages: () => [{ name, lines }] and programDays: () => programDays(…) for Plan a session, focus: a
  //         session id to scroll to }. Hands back { refresh(), show(sid), destroy() }: refresh() draws it again from
  //         the log (skipped while a box in it is being typed in; it catches up when the box is left).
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
    const coach = !opts.fixedBalls; // a coach's page: the weights, the plan and Plan a session (the athlete fills it in)
    let focus = opts.focus || null, scrolled = false; // a session to show (opened from a program day on the app)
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

    // a ball's cell: each drill thrown with it in the order thrown (the first always there), and + Add drill (a coach)
    // for another with the same ball later in the session
    function ballCell(s, b, best) {
      const one = s.balls[b];
      const next = Math.max(...one.slots.map((x) => slotNo(x.slot))) + 1;
      const add = coach && next <= 9 ? h("button", { class: "vl-more", type: "button", title: `Another drill with the ${b} oz ball later in the session`, onclick: () => { put(K.plan(s.sid, `${b}_${next}`), "2"); draw(); } }, "+ Add drill") : null;
      return h("td", { class: `vl-ball${b === "5" ? " shade" : ""}` }, one.slots.map((x, i) => slotBlock(s, b, x, i, best)), add);
    }
    // one drill in a cell: the drill, the throws planned, a box a throw (as many as planned, else 2; + for another), peak / avg
    function slotBlock(s, b, x, i, best) {
      const slot = x.slot, lib = drills();
      const sum = h("div", { class: "vl-sum" });
      let val = x.drill;
      if (val && val[0] === "=") { const d = lib.find((y) => nameKey(y.name) === nameKey(val.slice(1))); if (d) val = d.key; }
      const top = best[`${b}|${nameKey(drillLabel(x.drill, lib))}`] || 0;
      const drawSum = () => {
        const reps = [];
        for (let n = 1; n <= MAX_REPS; n += 1) reps.push(log()[K.rep(s.sid, slot, n)] || null);
        const st = stats(reps);
        sum.replaceChildren(...(st ? [h("b", null, nice(st.peak)), " / ", h("b", null, nice(st.avg)), " mph", st.peak >= top ? h("span", { class: "pr", title: "Best peak with this ball and drill" }, "PR") : null].filter(Boolean) : ["– / – mph"]));
      };
      const opts2 = [["", "Pull Down"], ...lib.filter((d) => !isPullDown(d.name)).map((d) => [d.key, d.name])];
      if (val && !opts2.some(([v]) => v === val)) opts2.push([val, val[0] === "=" ? val.slice(1) : "Drill (loading…)"]); // a drill by name, or the list still on its way
      if (opts.addDrill) opts2.push(["+", "+ New drill…"]);
      const pick = select(opts2, val, (v, el) => {
        if (v === "+") { el.value = val; opts.addDrill((d) => { if (d) { put(K.drill(s.sid, slot), isPullDown(d.name) ? "" : d.key); draw(); } }); return; }
        put(K.drill(s.sid, slot), v);
      }, { "aria-label": `${b} oz drill${i ? ` ${i + 1}` : ""}` });
      const planCtl = coach
        ? select([["", "–"], ...Array.from({ length: MAX_REPS }, (_, n) => [String(n + 1), `×${n + 1}`])], x.plan ? String(x.plan) : "", (v) => { put(K.plan(s.sid, slot), v); draw(); }, { class: "vl-plan", title: "Throws planned", "aria-label": `${b} oz throws planned` })
        : x.plan ? h("span", { class: "vl-plan-t", title: "Throws planned" }, `×${x.plan}`) : null;
      const drop = coach && i > 0 ? h("button", { class: "vl-slotx", type: "button", title: "Take this drill off the session", "aria-label": `Take ${b} oz drill ${i + 1} off`, onclick: () => {
        if (x.reps.length && !window.confirm(`Take this ${b} oz drill off the ${md(s.date)} session? Its ${x.reps.length} throw${x.reps.length === 1 ? "" : "s"} go too.`)) return;
        Object.keys(log()).forEach((k) => { const p = k.split("|"); if (p[0] === s.sid && p[2] === slot && /^[dpt]$/.test(p[1])) put(k, ""); });
        draw();
      } }, "×") : null;
      // a planned session leaves a ball it doesn't use empty (+ still opens a box)
      const unused = s.planned > 0 && !x.plan && !x.reps.length;
      const reps = h("div", { class: "vl-reps" });
      const count = unused ? 0 : Math.max(x.plan || OPEN, x.reps.length);
      const box = (n) => {
        const inp = h("input", { type: "text", inputmode: "decimal", placeholder: "mph", "aria-label": `${b} oz throw ${n} mph`, value: log()[K.rep(s.sid, slot, n)] || "" });
        inp.addEventListener("change", () => { const v = mph(inp.value); inp.value = v; put(K.rep(s.sid, slot, n), v); drawSum(); });
        return inp;
      };
      for (let n = 1; n <= count; n += 1) reps.append(box(n));
      if (count < MAX_REPS) reps.append(h("button", { type: "button", title: "Add a throw", onclick: () => {
        const n = reps.querySelectorAll("input").length + 1;
        const inp = box(n);
        reps.lastChild.before(inp);
        if (n >= MAX_REPS) reps.lastChild.remove();
        inp.focus();
      } }, "+"));
      drawSum();
      return h("div", { class: `vl-slot${i ? " later" : ""}${unused ? " unused" : ""}` },
        h("div", { class: "vl-slot-top" }, pick, planCtl, drop), reps, unused ? h("div", { class: "vl-sum" }, "Not planned") : sum);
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
      const ahead = sessions(log()).find((s) => s.date >= localDay() && s.balls[b] && s.balls[b].plan);
      if (ahead) { status(`${b} oz is planned for ${md(ahead.date)}. Take it off that session's plan first.`, true); return; }
      const used = sessions(log()).some((s) => s.balls[b] && (s.balls[b].reps.some(Boolean) || s.balls[b].drill));
      if (used && !window.confirm(`Take the ${b} oz column off the sheet? The ${b} oz throws already logged stay saved, and show again if ${b} oz is added back.`)) return;
      if (setCols(cols.filter((x) => x !== b))) status(`${b} oz taken off.`);
    };

    // Plan a session (a coach): a date, what's thrown (each weight's Pull Down, a drill package, or a velo day in the
    // athlete's program), the throws for each drill; it goes on the log for the athlete to fill in
    const P = { open: false, date: "", src: "std", each: "" };
    const sources = () => [
      { id: "std", name: "Each weight on the sheet: Pull Down", lines: null },
      ...((opts.packages && opts.packages()) || []).map((p, i) => ({ ...p, id: `pk${i}`, name: `Package: ${p.name}` })),
      ...((opts.programDays && opts.programDays()) || []).map((p, i) => ({ ...p, id: `pd${i}`, name: `Program: ${p.name}`, day: true })),
    ];
    const linesFor = (src, each) => {
      const n = parseInt(each, 10) > 0 ? parseInt(each, 10) : 0;
      const base = src && src.lines && src.lines.length ? src.lines : standardLines(log());
      return base.map((l) => ({ ...l, throws: n || l.throws || 3 }));
    };
    function planPanel(cols) {
      const list = sources(), src = list.find((x) => x.id === P.src) || list[0];
      const date = h("input", { type: "date", value: P.date || (src.date) || localDay(), "aria-label": "Date of the session" });
      date.addEventListener("change", () => { P.date = date.value; });
      const pick = select(list.map((x) => [x.id, x.name]), src.id, (v) => { P.src = v; const s2 = list.find((x) => x.id === v); if (s2 && s2.date) P.date = s2.date; draw(); }, { "aria-label": "What's thrown" });
      const each = select([["", "As planned"], ...Array.from({ length: MAX_REPS }, (_, n) => [String(n + 1), `${n + 1} each`])], P.each, (v) => { P.each = v; draw(); }, { "aria-label": "Throws for each drill" });
      const lines = linesFor(src, P.each), total = lines.reduce((t, l) => t + l.throws, 0);
      const go = () => {
        const d = date.value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { status("Pick a date.", true); return; }
        const sid = planSession(log(), put, d, lines, { reuse: true, drills: drills(), src: src.day ? src.first : "" });
        if (!sid) { status("That day already has its sessions.", true); return; }
        Object.assign(P, { open: false, date: "", src: "std", each: "" });
        focus = sid; scrolled = false;
        status(`Planned for ${md(d)}: ${total} throws.`);
        draw();
      };
      return h("div", { class: "vl-planbox" },
        h("div", { class: "vl-planrow" }, h("label", null, "Date ", date), h("label", { class: "grow" }, "Throwing ", pick), h("label", null, "Throws ", each)),
        h("div", { class: "vl-planlines" }, lines.map((l) => h("span", null, `${l.ball} oz ${l.drill} ×${l.throws}`)), h("b", null, `${total} throws`)),
        h("div", { class: "vl-planrow" }, h("button", { class: "vl-btn main", type: "button", onclick: go }, "Put it on the log"),
          h("button", { class: "vl-btn", type: "button", onclick: () => { P.open = false; draw(); } }, "Cancel"),
          h("span", { class: "vl-status" }, "A session already on that date with nothing thrown yet gets this plan.")));
    }

    function draw() {
      stale = false;
      const list = sessions(log());
      const cols = sheetCols(log(), list);
      const best = {};
      list.forEach((s) => Object.keys(s.balls).forEach((b) => s.balls[b].slots.forEach((x) => {
        if (!x.stats) return;
        const k = `${b}|${nameKey(drillLabel(x.drill, drills()))}`;
        best[k] = Math.max(best[k] || 0, x.stats.peak);
      })));
      const block = h("input", { type: "text", maxlength: "24", value: log()[K.block] || "", placeholder: "e.g. Off-Season Block 2", "aria-label": "Training block" });
      block.addEventListener("change", () => put(K.block, block.value.trim().slice(0, 24)));
      const when = h("input", { type: "date", value: localDay(), "aria-label": "Session date" });
      const rows = [];
      const today = localDay();
      list.forEach((s, i) => {
        const dateIn = h("input", { type: "date", value: s.date, "aria-label": "Session date" });
        dateIn.addEventListener("change", () => moveSession(s, dateIn.value));
        const planned = s.planned ? h("div", { class: "vl-planned" }, !s.thrown && s.date >= today ? h("span", { class: "chip" }, "Planned") : null, `${s.thrown} of ${s.planned} thrown`) : null;
        const note = h("textarea", { rows: "2", maxlength: String(NOTE_KEYS * NOTE_LEN), placeholder: "Notes", "aria-label": "Session notes" });
        note.value = s.note;
        note.addEventListener("change", () => { const parts = splitNote(note.value); for (let n = 0; n < NOTE_KEYS; n += 1) put(K.note(s.sid, n), parts[n] || ""); });
        const warn = warnings(list, i);
        rows.push(h("tr", { "data-sid": s.sid, class: focus === s.sid ? "vl-focus" : null },
          h("td", { class: "vl-date" }, dateIn, planned),
          h("td", { class: "vl-type" }, select(TYPES.map((t) => [t, t.toUpperCase()]), s.type, (v) => { put(K.type(s.sid), v); if (v === "Baseline" && !s.intent) put(K.intent(s.sid), "Pre-Test"); }, { "aria-label": "Session type" })),
          h("td", { class: "vl-int" }, select(INTENTS.map((t) => [t, t]), s.intent, (v) => { put(K.intent(s.sid), v); draw(); }, { "aria-label": "Intent" })),
          cols.map((b) => ballCell(s, b, best)),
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
          coach ? h("button", { class: `vl-btn${P.open ? " on" : ""}`, type: "button", title: "Plan a session for the athlete to fill in", onclick: () => { P.open = !P.open; draw(); } }, "Plan a session") : null,
          !coach ? null : h("button", { class: "vl-btn", type: "button", title: "Add a ball weight column", onclick: addCol }, "+ Weight"),
          h("button", { class: "vl-btn", type: "button", onclick: () => print({ log: log(), name: opts.name, drills: drills() }) }, "Print / Save PDF"), statusEl),
        coach && P.open ? planPanel(cols) : null,
        h("div", { class: "vl-scroll" }, h("table", { class: "vl-table", style: `min-width: ${430 + 172 * cols.length}px` },
          h("thead", null, h("tr", null,
            h("th", null, "Date"), h("th", null, "Session Type", h("small", null, "Velo / Hybrid")), h("th", null, "Intent", h("small", null, "% Effort")),
            cols.map((b) => h("th", { class: "vl-bh" }, `${b} oz Velo`, h("small", null, "Throws (Peak / Avg)"),
              !coach || cols.length < 2 || !ballsOf(log()).includes(b) ? null : h("button", { class: "vl-colx", type: "button", title: `Take the ${b} oz column off`, "aria-label": `Take the ${b} oz column off`, onclick: () => removeCol(b) }, "×"))),
            h("th", null, "Soreness", h("small", null, "1–10")), h("th", null, "Session Notes"), h("th", null, ""))),
          h("tbody", null, rows))),
        h("div", { class: "vl-foot" }, TEXT.boxes(cols).map(([t, d]) => h("div", null, h("b", null, t), d))));
      if (focus && !scrolled) {
        const tr = [...root.querySelectorAll("tr[data-sid]")].find((x) => x.getAttribute("data-sid") === focus);
        if (tr) { scrolled = true; setTimeout(() => tr.scrollIntoView({ block: "center", inline: "nearest" }), 0); }
      }
    }
    draw();
    return {
      refresh() { if (typing()) { stale = true; return; } draw(); },
      show(sid) { focus = sid; scrolled = false; draw(); },
      status,
      destroy() { root.remove(); },
    };
  }

  // ---- the paper copy: the sheet as printed, landscape, every session plus blank rows to fill a page ---------------
  function printHtml({ log, name, drills }) {
    const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const list = sessions(log), cols = sheetCols(log, list);
    // each drill with the ball: peak / avg, the throws, the drill's name (where it isn't the only Pull Down), what was planned
    const cell = (s, b) => {
      const one = s.balls[b];
      const shown = one.slots.filter((x, i) => i === 0 || x.plan || x.reps.length || x.drill);
      return `<td class="${b === "5" ? "shade" : ""}">${shown.map((x, i) => {
        const st = x.stats, throws = x.reps.filter(Boolean), name = x.drill || shown.length > 1 ? drillLabel(x.drill, drills) : "";
        return `${i ? '<div class="sep"></div>' : ""}${st ? `<div class="pk">${nice(st.peak)} / ${nice(st.avg)} <span>mph</span></div>` : `<div class="blank">____ / ____ <span>mph</span></div>`}${throws.length ? `<div class="th">${esc(throws.join(" / "))}</div>` : ""}${name || x.plan ? `<div class="dr">${esc([name, x.plan ? `×${x.plan} planned` : ""].filter(Boolean).join(" · "))}</div>` : ""}`;
      }).join("")}</td>`;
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
      .sep { border-top: 1px dashed #aaa; margin: 2px 0; }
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

  window.VeloLog = { PID, TAG, BALLS, TYPES, INTENTS, K, sessions, ballsOf, sheetCols, warnings, stats, nice, drillKey, drillLabel, splitNote, sheet, print, printHtml, addDrill,
    isMark, dayPlan, linesOf, packageOf, programDays, planSession, standardLines, sessionFor, dateFor, localDay };
})();
