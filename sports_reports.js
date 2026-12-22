// Sports Science reports (window.SportsReports): the force-plate and sprint reports, built live from each athlete's
// data and laid out as the reports Kevin liked (December 2026), in DST's colours: a black header band with the logo and
// a red rule, red section numbers, cards with coloured top borders, black table headers.
//
//   Athlete:  Sports Science Report (the full one: DSI, jump progression, benchmarks, priorities)
//             Force-Plate Snapshot (one page: ISO, CMJ, DSI, 10-yd, the diagnostics table and the mRSI x EUR picture)
//             Sprint Report (OVR timing gates: each session's best, mean and speed, charts and takeaways)
//             ASH Test Sheet (the blank Athletic Shoulder test sheet, with the athlete's name on it)
//   Group:    Sports Science Comparison (strength bars, mRSI x EUR map, a row an athlete, programming buckets)
//             Sprint Comparison (acceleration vs flying speed, the leaderboard)
//
// Where the numbers come from: force_tests (Hawkin: countermovement jump, squat jump, isometric test = IMTP) and
// kpi_entries (10-yard sprints and flying 10s from OVR). DSI = CMJ peak propulsive force / IMTP peak force; EUR = CMJ
// jump height / squat jump height. The labels (Ballistic deficit, Optimal...) and the priorities are worked out from the
// numbers by the rules below; nothing is typed in by hand. Shown on the player's Metrics tab (Reports) and on the
// Reports page. HTML strings, printed from an iframe like the other reports.
(function (root) {
  "use strict";
  const DAY = 864e5;
  const RED = "#a52a34", INK = "#1a1a1a", DIM = "#6b6b6b", LINE = "#e3e3e3", GRAY = "#9aa0a6", SOFT = "#f7f7f7";
  const GOOD = "#15803d", WARN = "#b45309", BAD = "#b91c1c", BLUE = "#1d4ed8";
  const MPH_10YD = 20.4545; // 10 yards in t seconds = 20.4545 / t mph
  const N_PER_LB = 4.4482216152605, G = 9.80665;

  // ---- little helpers ------------------------------------------------------------------------------------------------
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(Number(v)) ? Number(v) : null);
  const vals = (xs) => xs.filter((x) => x != null && isFinite(x));
  const mean = (xs) => { const v = vals(xs); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const max = (xs) => { const v = vals(xs); return v.length ? Math.max(...v) : null; };
  const min = (xs) => { const v = vals(xs); return v.length ? Math.min(...v) : null; };
  const stdev = (xs) => { const v = vals(xs); if (v.length < 2) return null; const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)); };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const parse = (s) => new Date(`${s}T12:00:00Z`);
  const iso = (d) => d.toISOString().slice(0, 10);
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const addDays = (s, n) => iso(new Date(parse(s).getTime() + n * DAY));
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTHS_L = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const sd8 = (s) => { if (!s) return ""; const [y, m, d] = s.split("-"); return `${m}/${d}/${y.slice(2)}`; }; // 12/17/26
  const md = (s) => { if (!s) return ""; const [, m, d] = s.split("-"); return `${Number(m)}/${Number(d)}`; }; // 12/17
  const mon = (s) => { if (!s) return ""; const [, m, d] = s.split("-"); return `${MONTHS[Number(m) - 1]} ${Number(d)}`; }; // Dec 17
  const longDate = (s) => { if (!s) return ""; const [y, m, d] = s.split("-"); return `${MONTHS_L[Number(m) - 1]} ${Number(d)}, ${y}`; };
  const f = (v, dp = 0) => (v == null || !isFinite(v) ? "–" : Number(v).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }));
  const sgn = (v, dp = 2, unit = "") => (v == null || !isFinite(v) ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${f(Math.abs(v), dp)}${unit}`);
  const first = (name) => String(name || "").trim().split(/\s+/)[0] || "";
  const last = (name) => String(name || "").trim().split(/\s+/).filter((w) => !/^(jr|sr|ii|iii|iv)\.?$/i.test(w)).pop() || "";
  const upper = (s) => String(s || "").toUpperCase();

  // ---- the window ----------------------------------------------------------------------------------------------------
  // "8w" / "12w" / "season" (since 1 September, the off-season) / "all"
  const WINDOWS = [{ id: "season", name: "Off-season (since Sep 1)" }, { id: "8w", name: "Last 8 weeks" }, { id: "12w", name: "Last 12 weeks" }, { id: "26w", name: "Last 6 months" }, { id: "all", name: "Everything" }];
  function windowFor(w, today = todayIso()) {
    if (/^\d+w$/.test(w || "")) return { from: addDays(today, -7 * parseInt(w, 10)), to: today };
    if (w === "all") return { from: "2000-01-01", to: today };
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    return { from: `${m >= 9 ? y : y - 1}-09-01`, to: today };
  }

  // ---- loading -------------------------------------------------------------------------------------------------------
  // `query` is the server's (reports_engine.js: query(table, columns, filters), every page); without it, the signed-in client
  async function fetchRows(table, ids, from, query) {
    const sb = root.supabaseClient, out = [];
    for (let i = 0; i < ids.length; i += 40) {
      const chunk = ids.slice(i, i + 40);
      if (query) { out.push(...(await query(table, "athlete_id,data", [["athlete_id", "in", chunk], ...(from && from > "2000-01-01" ? [["data->>date", "gte", from]] : [])]))); continue; }
      for (let off = 0; ; off += 1000) {
        let q = sb.from(table).select("athlete_id,data").in("athlete_id", chunk);
        if (from && from > "2000-01-01") q = q.gte("data->>date", from);
        const { data, error } = await q.range(off, off + 999);
        if (error) throw error;
        out.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
    }
    return out;
  }
  // each athlete's force tests and testing results from `from` on: { [id]: { tests, kpis } }
  async function load(athletes, from, query) {
    const ids = athletes.map((a) => String(a.id));
    if (!ids.length) return {};
    // the earlier tests are wanted too (a prior IMTP, the first CMJ): a month before the window
    const since = from > "2000-01-01" ? addDays(from, -31) : from;
    const [tests, kpis] = await Promise.all([fetchRows("force_tests", ids, since, query), fetchRows("kpi_entries", ids, since, query)]);
    const out = {};
    ids.forEach((id) => { out[id] = { tests: [], kpis: [] }; });
    tests.forEach((r) => { const o = out[String(r.athlete_id)]; if (o && r.data && r.data.date) o.tests.push(r.data); });
    kpis.forEach((r) => { const o = out[String(r.athlete_id)]; if (o && r.data && r.data.date) o.kpis.push(r.data); });
    return out;
  }

  // ---- force plate fields ----------------------------------------------------------------------------------------------
  const raw = (d, k) => (d && d.raw ? num(d.raw[k]) : null);
  const F = {
    jh: (d) => num(d.jumpHeight),
    mrsi: (d) => num(d.rsiModified) ?? raw(d, "mRSI"),
    pf: (d) => num(d.peakPropulsiveForce) ?? raw(d, "Peak Propulsive Force(N)") ?? num(d.peakForce),
    isoPf: (d) => num(d.peakForce) ?? raw(d, "Peak Force(N)") ?? raw(d, "Peak Vertical Force(N)"),
    relP: (d) => num(d.relativePeakPower) ?? raw(d, "Relative Peak Propulsive Power(W/kg)"),
    tov: (d) => num(d.takeoffVelocity) ?? raw(d, "Takeoff Velocity(m/s)"),
    pni: (d) => raw(d, "Propulsive Net Impulse(N.s)") ?? num(d.concentricImpulse),
    tto: (d) => num(d.timeToTakeoff) ?? raw(d, "Time To Takeoff(s)"),
    depth: (d) => num(d.countermovementDepth), // inches, negative
    brake: (d) => num(d.avgBrakingForce) ?? raw(d, "Avg. Braking Force(N)"),
    bw: (d) => num(d.systemWeight) ?? raw(d, "System Weight(N)"),
  };
  const ty = (d) => String((d && d.testType) || "").trim().toLowerCase();
  const isCmj = (d) => { const t = ty(d); return !t || t === "countermovement jump" || t === "cmj"; };
  const isSj = (d) => ty(d) === "squat jump" || ty(d) === "sj";
  const isIso = (d) => ty(d) === "isometric test" || /\bimtp\b|mid-?thigh/.test(ty(d));
  // a day's tests of one kind, oldest first: { date, trials, avg(fn), max(fn), min(fn) }
  function sessions(list) {
    const by = {};
    list.forEach((d) => { (by[d.date] = by[d.date] || []).push(d); });
    return Object.keys(by).sort().map((date) => {
      const trials = by[date];
      return { date, trials, avg: (fn) => mean(trials.map(fn)), max: (fn) => max(trials.map(fn)), min: (fn) => min(trials.map(fn)) };
    });
  }
  const nearest = (list, date) => list.reduce((best, s) => (!best || Math.abs(parse(s.date) - parse(date)) < Math.abs(parse(best.date) - parse(date)) ? s : best), null);

  // ---- sprints ---------------------------------------------------------------------------------------------------------
  // a 10-yard time from a testing result: "accel" (a start: 3-yd lead-in, standing) or "fly" (flying 10)
  function sprintKind(k) {
    const s = `${k.kpiId || ""} ${k.kpiName || ""}`.toLowerCase();
    if (k.unit === "mph" || /-mph\b|top speed/.test(s)) return null;
    if (!/10\s*-?\s*(yd|yard)|10yd|flying\s*10|fly(ing)?-?10/.test(s)) return null;
    if (/\b(20|30|40)\s*-?\s*(yd|yard)\s*(sprint|dash|split)/.test(s) && !/fly/.test(s)) return null;
    return /fly/.test(s) ? "fly" : "accel";
  }
  const drillName = (k) => k.drill || String(k.kpiName || "").replace(/\s*\(OVR\)\s*$/i, "").replace(/\s*–\s*/g, " – ").trim();
  // every timed 10-yd session in the window: { date, kind, drill, reps, best, mean, sd, peakMph, meanMph, trials, note }
  function sprintSessions(kpis, from, to) {
    const rows = [];
    kpis.forEach((k) => {
      if (k.date < from || k.date > to) return;
      const kind = sprintKind(k);
      if (!kind) return;
      const trials = vals((k.trials || []).map(num)).filter((t) => t > 0.7 && t < 3);
      const best = num(k.best) ?? min(trials);
      if (best == null || best < 0.7 || best > 3) return;
      const m = num(k.avg) ?? mean(trials) ?? best;
      const mph = kpis.find((x) => x.date === k.date && x.kpiId === `${k.kpiId}-mph`);
      const reps = num(k.reps) || trials.length || 1;
      const note = String(k.note || "").split(" · ").slice(1).join(" · ").trim();
      rows.push({
        date: k.date, kind, drill: drillName(k), reps, best, mean: m, trials,
        sd: num(k.sd) ?? (trials.length >= 2 ? stdev(trials) : null),
        peakMph: (mph && num(mph.best)) || MPH_10YD / best, meanMph: (mph && num(mph.avg)) || MPH_10YD / m, note,
      });
    });
    return rows.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  }
  function sprintSummary(rows) {
    const acc = rows.filter((r) => r.kind === "accel"), fly = rows.filter((r) => r.kind === "fly");
    const bestOf = (list) => list.reduce((b, r) => (!b || r.best < b.best ? r : b), null);
    const pa = bestOf(acc), pf = bestOf(fly);
    const repsOf = (list) => list.reduce((s, r) => s + r.reps, 0);
    const wmean = (list) => { const n = repsOf(list); return n ? list.reduce((s, r) => s + r.mean * r.reps, 0) / n : null; };
    const allAccReps = acc.flatMap((r) => (r.trials.length === r.reps ? r.trials : []));
    const top3 = (allAccReps.length >= 3 ? allAccReps : acc.map((r) => r.best)).slice().sort((a, b) => a - b).slice(0, 3);
    const bestMean = acc.reduce((b, r) => (!b || r.mean < b.mean ? r : b), null);
    const lastFly = fly[fly.length - 1] || null;
    return {
      acc, fly, peakAccel: pa, peakFly: pf, totalReps: repsOf(rows), accelReps: repsOf(acc),
      blockMean: wmean(acc), top3: top3.length ? mean(top3) : null,
      firstAccel: acc[0] || null, bestMeanSession: bestMean,
      gain: acc.length >= 2 && bestMean ? bestMean.mean - acc[0].mean : null,
      flyMean: lastFly ? lastFly.mean : null, flySd: lastFly ? lastFly.sd : null, lastFly,
      speedJump: pa && pf ? pf.peakMph - pa.peakMph : null,
    };
  }

  // ---- the classifications ---------------------------------------------------------------------------------------------
  const dsiZone = (v) => (v == null ? null : v < 0.6 ? { k: "low", label: "Ballistic deficit (< 0.60)", short: "Ballistic deficit", tone: "warn" } : v <= 0.8 ? { k: "opt", label: "Optimal (0.60–0.80)", short: "Optimal", tone: "good" } : { k: "high", label: "Strength deficit (> 0.80)", short: "Strength deficit", tone: "bad" });
  const eurZone = (v) => (v == null ? null : v < 1.05 ? { k: "low", label: "Developing SSC (< 1.05)", short: "Developing SSC", tone: "warn" } : v <= 1.15 ? { k: "opt", label: "Optimal (1.05–1.15)", short: "Optimal", tone: "good" } : { k: "high", label: "Elastic dominant (> 1.15)", short: "Elastic dominant", tone: "info" });
  const mrsiZone = (v) => (v == null ? null : v >= 0.8 ? { label: "Elite", tone: "good" } : v >= 0.6 ? { label: "Strong", tone: "good" } : v >= 0.45 ? { label: "Average", tone: "info" } : { label: "Developing", tone: "warn" });
  const sprintZone = (t) => (t == null ? null : t <= 1.36 ? { label: "Elite", tone: "good" } : t <= 1.45 ? { label: "Pro", tone: "good" } : t <= 1.55 ? { label: "Average", tone: "info" } : { label: "Developing", tone: "warn" });
  const powerZone = (v) => (v == null ? null : v >= 65 ? { label: "Strong", tone: "good" } : v >= 55 ? { label: "Average", tone: "info" } : { label: "Developing", tone: "warn" });
  // first half of the sessions vs the second
  function trendOf(sess, fn, betterLower) {
    const v = sess.map((s) => s.avg(fn)).filter((x) => x != null);
    if (v.length < 3) return null;
    const h = Math.floor(v.length / 2), a = mean(v.slice(0, h)), b = mean(v.slice(v.length - h));
    const ch = (b - a) / Math.abs(a || 1);
    if (Math.abs(ch) < 0.02) return { label: "Stable", tone: "info" };
    return (ch > 0) !== !!betterLower ? { label: "Trending up", tone: "good" } : { label: "Trending down", tone: "bad" };
  }

  // ---- one athlete's numbers ---------------------------------------------------------------------------------------------
  function profile(a, data, win) {
    const { from, to } = win;
    const all = (data && data.tests) || [];
    const inW = (d) => d.date >= from && d.date <= to;
    const cmjAll = all.filter((d) => isCmj(d) && F.jh(d) != null && F.jh(d) >= 4 && F.jh(d) <= 40);
    const cmjT = cmjAll.filter(inW);
    const sjT = all.filter((d) => inW(d) && isSj(d) && F.jh(d) != null && F.jh(d) >= 3 && F.jh(d) <= 40);
    const isoAll = all.filter((d) => isIso(d) && (F.isoPf(d) || 0) > 300);
    const cmjS = sessions(cmjT), sjS = sessions(sjT);
    const isoS = sessions(isoAll).filter((s) => s.date <= to);
    const isoW = isoS.filter((s) => s.date >= from);
    // body weight from an unloaded jump or a weigh-in (an IMTP's system weight includes the pull on the bar)
    const bwTest = all.filter((d) => d.date <= to && (isCmj(d) || isSj(d) || ty(d) === "weigh in") && F.bw(d) > 300).sort((x, y) => x.date.localeCompare(y.date)).pop();
    const bwN = bwTest ? F.bw(bwTest) : num(a.weight) ? num(a.weight) * N_PER_LB : null;
    const kg = bwN ? bwN / G : null, lbs = bwN ? bwN / N_PER_LB : null;
    const cur = cmjS[cmjS.length - 1] || null, firstS = cmjS[0] || null;
    const isoCur = isoW[isoW.length - 1] || isoS[isoS.length - 1] || null;
    const isoPrev = isoCur ? isoS.filter((s) => s.date < isoCur.date).pop() || null : null;
    const isoV = (s) => (s ? s.max(F.isoPf) : null);
    // DSI: the CMJ session nearest the IMTP (within 3 weeks), its best propulsive force over the IMTP's best
    const dsiAt = (isoSess) => {
      if (!isoSess) return { v: null };
      const near = nearest(sessions(cmjAll.filter((d) => F.pf(d) != null)), isoSess.date);
      if (!near || Math.abs(parse(near.date) - parse(isoSess.date)) > 21 * DAY) return { v: null };
      const pf = near.max(F.pf);
      return { v: pf && isoV(isoSess) ? pf / isoV(isoSess) : null, cmjPf: pf, cmjDate: near.date, iso: isoV(isoSess), isoDate: isoSess.date };
    };
    const dsi = dsiAt(isoCur), dsiPrev = dsiAt(isoPrev);
    const sjCur = sjS[sjS.length - 1] || null;
    let eur = null, eurCmj = null;
    if (sjCur) {
      const same = cmjS.find((s) => s.date === sjCur.date) || nearest(cmjS, sjCur.date);
      if (same && Math.abs(parse(same.date) - parse(sjCur.date)) <= 14 * DAY) { eurCmj = same.avg(F.jh); eur = eurCmj / sjCur.avg(F.jh); }
    }
    const peakJ = cmjT.reduce((b, d) => (!b || F.jh(d) > F.jh(b) ? d : b), null);
    const peakPf = cmjT.filter((d) => F.pf(d) != null).reduce((b, d) => (!b || F.pf(d) > F.pf(b) ? d : b), null);
    const sp = sprintSummary(sprintSessions((data && data.kpis) || [], from, to));
    // fatigue: the last session's time to takeoff 0.04 s or more above the window's, and its jump down
    const ttoW = mean(cmjT.map(F.tto)), ttoCur = cur ? cur.avg(F.tto) : null;
    const fatigue = cmjS.length >= 3 && ttoCur != null && ttoW != null && ttoCur - ttoW >= 0.04 && cur.avg(F.jh) < mean(cmjT.map(F.jh));
    const improving = (cmjS.length >= 2 && cur.avg(F.jh) - firstS.avg(F.jh) >= 0.3) || (isoPrev && isoV(isoCur) > isoV(isoPrev) * 1.02) || (sp.gain != null && sp.gain <= -0.015);
    return {
      a, win, bwN, kg, lbs, cmjS, sjS, isoS, isoW, cur, firstS, isoCur, isoPrev, iso: isoV(isoCur), isoPrevV: isoV(isoPrev), dsi, dsiPrev,
      sjCur, sj: sjCur ? sjCur.avg(F.jh) : null, eur, eurCmj,
      jhCur: cur ? cur.avg(F.jh) : null, jhAvg: mean(cmjT.map(F.jh)), jhPeak: peakJ ? F.jh(peakJ) : null, jhPeakDate: peakJ ? peakJ.date : null,
      pfCur: cur ? cur.max(F.pf) : null, pfPeak: peakPf ? F.pf(peakPf) : null, pfPeakDate: peakPf ? peakPf.date : null,
      mrsiCur: cur ? cur.avg(F.mrsi) : null, mrsiAvg: mean(cmjT.map(F.mrsi)), mrsiPeak: max(cmjT.map(F.mrsi)),
      relPAvg: mean(cmjT.map(F.relP)), relPPeak: max(cmjT.map(F.relP)), relPCur: cur ? cur.avg(F.relP) : null,
      tovAvg: mean(cmjT.map(F.tov)), tovMax: max(cmjT.map(F.tov)), pniAvg: mean(cmjT.map(F.pni)), pniMax: max(cmjT.map(F.pni)),
      ttoAvg: ttoW, ttoMin: min(cmjT.map(F.tto)), ttoCur, depthAvg: mean(cmjT.map(F.depth)), depthMax: min(cmjT.map(F.depth)),
      brakeAvg: mean(cmjT.map(F.brake)), brakeMax: max(cmjT.map(F.brake)),
      sp, fatigue, improving: !!improving, hasForce: cmjT.length > 0 || isoW.length > 0, hasSprint: sp.acc.length + sp.fly.length > 0,
      lastDate: [cur && cur.date, isoCur && isoCur.date, sjCur && sjCur.date, sp.acc.length && sp.acc[sp.acc.length - 1].date, sp.fly.length && sp.fly[sp.fly.length - 1].date].filter(Boolean).sort().pop() || null,
    };
  }

  // the profile on the header badge
  function profileLabel(P) {
    const d = dsiZone(P.dsi.v), e = eurZone(P.eur);
    if (P.fatigue) return "Acute fatigue / TTO reset";
    if (d && d.k === "high") return e && e.k === "high" ? "Strength-deficit / elastic-speed profile" : "Strength-deficit profile";
    if (d && d.k === "low") return "Ballistic / RFD expression phase";
    if (e && e.k === "high") return "Elastic-dominant profile";
    if (e && e.k === "low") return "Concentric-dominant profile";
    if (d || e) return "Balanced force-velocity profile";
    return P.hasSprint ? "Speed profile" : "Force-plate profile";
  }
  // the three priorities, most important first: { title, text, short }
  function priorities(P) {
    const out = [], d = dsiZone(P.dsi.v), e = eurZone(P.eur), bw = P.bwN;
    const cmjPf = P.dsi.cmjPf;
    if (P.fatigue) out.push({ short: "Deload / TTO reset", title: "Restore time to takeoff (fatigue flag)", text: `The latest CMJ session ran a ${f(P.ttoCur, 2)} s time to takeoff against a ${f(P.ttoAvg, 2)} s average, with jump height down. A short volume deload (40–50% less lower-body volume for 5–7 days) before the next hard block.` });
    if (d && d.k === "high") out.push({ short: "Raise force ceiling", title: "Raise the maximal force ceiling (target DSI 0.60–0.80)", text: `A ${f(P.dsi.v, 2)} DSI (CMJ ${f(cmjPf)} N / IMTP ${f(P.iso)} N) shows quick force expression but little maximal force in reserve. An IMTP of ${f(cmjPf / 0.8)}–${f(cmjPf / 0.68)} N puts the DSI in the window: heavy bilateral and unilateral lifts (85–92% 1RM) and overcoming mid-thigh isometrics.` });
    if (d && d.k === "low") out.push({ short: "RFD conversion", title: "Convert strength into speed (target DSI 0.60–0.80)", text: `An IMTP of ${f(P.iso)} N${bw ? ` (${f(P.iso / bw, 2)}× BW)` : ""} against a ${f(cmjPf)} N CMJ peak force (DSI ${f(P.dsi.v, 2)}): the strength is there, the speed of using it is not yet. Loaded jumps (15–30% BW), band-assisted overspeed jumps and velocity lifts above 0.90 m/s.` });
    if (e && e.k === "high") out.push({ short: "Concentric start strength", title: `Build concentric starting strength (SJ ${f(P.sj, 1)}" / EUR ${f(P.eur, 2)})`, text: `The countermovement adds a lot (EUR ${f(P.eur, 2)})${P.depthAvg != null ? ` with a ${f(P.depthAvg, 1)} in average depth` : ""}: strong elastic rebound, a dead-stop squat jump behind it. Pin and 2–3 s pause squats and dead-stop trap bar or box jumps (20–30% BW) to build concentric impulse.` });
    if (e && e.k === "low") out.push({ short: "Unlock SSC", title: `Unlock the stretch-shortening cycle (EUR ${f(P.eur, 2)})`, text: `The CMJ (${f(P.eurCmj, 1)}") is barely above the squat jump (${f(P.sj, 1)}"), so little is coming back from the countermovement. Fast-contact plyometrics: drop jumps, hurdle hops and pogos, with quick, stiff contacts.` });
    const mz = P.mrsiCur ?? P.mrsiAvg;
    if (mz != null && mz < 0.6) out.push({ short: "Reactive efficiency", title: `Sharpen reactive efficiency (mRSI ${f(mz, 2)})`, text: `Jump height for the time to takeoff (${f(P.ttoAvg, 2)} s average) has room to grow. Cue a quicker, shallower countermovement, with depth jumps and reactive box jumps.` });
    const pa = P.sp.peakAccel;
    if (pa) {
      const z = sprintZone(pa.best);
      out.push(z && /Elite|Pro/.test(z.label)
        ? { short: "Preserve speed", title: "Preserve pro-grade speed and horizontal transfer", text: `A ${f(pa.best, 2)} s 10-yd (${z.label.toLowerCase()} tier). Keep low-volume, full-intent 10–20 yd sprints (1–2× a week) with moderate sled sprints (15–25% Vdec), so the new strength shows up in the first steps.` }
        : { short: "Acceleration", title: `Develop acceleration (10-yd ${f(pa.best, 2)} s)`, text: "Resisted sprints (sled, 10–20% Vdec), wall drills and 10–20 yd starts at full intent, 2× a week, with full recovery between reps." });
    }
    if (out.length < 3 && d && d.k === "opt") out.push({ short: "Hold balance", title: `Hold the force-velocity balance (DSI ${f(P.dsi.v, 2)})`, text: "Strength and its expression are in step. Keep both: a heavy lift and a ballistic or plyometric slot in each lower-body day." });
    if (out.length < 3 && P.iso == null) out.push({ short: "Needs IMTP", title: "Test the IMTP", text: "No isometric mid-thigh pull in this window, so the DSI can't be worked out. Add an IMTP to the next force-plate day." });
    if (out.length < 3 && !P.sj) out.push({ short: "Needs SJ", title: "Test the squat jump", text: "No squat jump in this window, so the EUR can't be worked out. Add 3 squat jumps to the next force-plate day." });
    if (out.length < 3) out.push({ short: "Maintain", title: "Keep the testing rhythm", text: "A CMJ every week and an IMTP and squat jump every 3–4 weeks keep these numbers current." });
    return out.slice(0, 3);
  }

  // ---- charts (inline SVG) --------------------------------------------------------------------------------------------
  function niceStep(span, n) { const raw = span / Math.max(1, n); const p = 10 ** Math.floor(Math.log10(raw)); const m = raw / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; }
  function ticks(lo, hi, n = 5) { const st = niceStep(hi - lo || 1, n); const out = []; for (let v = Math.ceil(lo / st - 1e-9) * st; v <= hi + 1e-9; v += st) out.push(Number(v.toFixed(6))); return out; }
  const decs = (st) => (st >= 1 ? 0 : st >= 0.1 ? 1 : st >= 0.01 ? 2 : 3);
  const svgOpen = (w, h) => `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;display:block;margin:auto" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI,Arial,sans-serif">`;
  const title = (w, t) => (t ? `<text x="${w / 2}" y="15" text-anchor="middle" font-size="11.5" font-weight="700" fill="${INK}">${esc(t)}</text>` : "");
  const empty = (w, h, t, msg) => `${svgOpen(w, h)}${title(w, t)}<text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="11" fill="${DIM}">${esc(msg || "No data in this window")}</text></svg>`;

  // a line chart over sessions: series [{ name, color, values[], dash, labels:boolean }], band { lo, hi, name }, trend: index of a series to fit a line to
  function lineChart({ w = 470, h = 220, t, labels, series, band, hline, yLabel, dp = 2, trend, legend = true }) {
    const all = vals(series.flatMap((s) => s.values)).concat(band ? [band.lo, band.hi] : []).concat(hline ? [hline.v] : []);
    if (!labels.length || !vals(series.flatMap((s) => s.values)).length) return empty(w, h, t);
    let lo = Math.min(...all), hi = Math.max(...all); const sp = hi - lo || Math.abs(hi) * 0.05 || 1; lo -= sp * 0.18; hi += sp * 0.18;
    const tk = ticks(lo, hi, 5), tdp = decs(tk[1] - tk[0] || 1); lo = Math.min(lo, tk[0]); hi = Math.max(hi, tk[tk.length - 1]);
    const L = 46, R = 12, T = t ? 26 : 10, B = 26 + (legend ? 0 : 0);
    const X = (i) => L + (labels.length === 1 ? (w - L - R) / 2 : (i * (w - L - R)) / (labels.length - 1));
    const Y = (v) => T + ((hi - v) / (hi - lo)) * (h - T - B);
    let s = svgOpen(w, h) + title(w, t);
    if (band) s += `<rect x="${L}" y="${Y(band.hi)}" width="${w - L - R}" height="${Math.max(0, Y(band.lo) - Y(band.hi))}" fill="${RED}" opacity="0.07"/>`;
    tk.forEach((v) => { s += `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#ececec"/><text x="${L - 5}" y="${Y(v) + 3.5}" text-anchor="end" font-size="9" fill="${DIM}">${f(v, tdp)}</text>`; });
    if (yLabel) s += `<text transform="translate(11 ${(T + h - B) / 2}) rotate(-90)" text-anchor="middle" font-size="9" fill="${DIM}">${esc(yLabel)}</text>`;
    const every = Math.ceil(labels.length / 9);
    labels.forEach((l, i) => { if (i % every === 0 || i === labels.length - 1) s += `<text x="${X(i)}" y="${h - B + 14}" text-anchor="middle" font-size="9" fill="${DIM}">${esc(l)}</text>`; });
    if (hline) s += `<line x1="${L}" x2="${w - R}" y1="${Y(hline.v)}" y2="${Y(hline.v)}" stroke="${hline.color || GRAY}" stroke-dasharray="2 3" stroke-width="1.6"/>`;
    if (trend != null) {
      const v = series[trend].values, pts = v.map((y, i) => [i, y]).filter((p) => p[1] != null);
      if (pts.length >= 3) {
        const mx = mean(pts.map((p) => p[0])), my = mean(pts.map((p) => p[1]));
        const b = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
        const y0 = my - b * mx, y1 = y0 + b * (labels.length - 1);
        s += `<line x1="${X(0)}" y1="${Y(y0)}" x2="${X(labels.length - 1)}" y2="${Y(y1)}" stroke="${RED}" stroke-width="1.6" stroke-dasharray="6 4"/>`;
        series.trendDelta = y1 - y0;
      }
    }
    series.forEach((se) => {
      const pts = se.values.map((v, i) => (v == null ? null : [X(i), Y(v)]));
      let path = "", pen = false;
      pts.forEach((p) => { if (!p) { pen = false; return; } path += `${pen ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`; pen = true; });
      s += `<path d="${path}" fill="none" stroke="${se.color}" stroke-width="2.2" ${se.dash ? `stroke-dasharray="${se.dash}"` : ""}/>`;
      pts.forEach((p, i) => { if (!p) return; s += `<circle cx="${p[0]}" cy="${p[1]}" r="3.4" fill="${se.color}" stroke="#fff" stroke-width="1"/>`; if (se.labels) s += `<text x="${p[0]}" y="${p[1] + (se.below ? 13 : -7)}" text-anchor="middle" font-size="8.5" fill="${se.color}">${f(se.values[i], dp)}</text>`; });
    });
    if (legend) {
      const items = series.map((se) => [se.name, se.color, se.dash]).concat(trend != null && series.trendDelta != null ? [[`Trend (${sgn(series.trendDelta, dp)})`, RED, "6 4"]] : []).concat(hline && hline.name ? [[hline.name, hline.color || GRAY, "2 3"]] : []).concat(band && band.name ? [[band.name, "band"]] : []);
      let x = L + 6; const y = T + 6;
      s += items.map(([n, c, dash]) => { const g = c === "band" ? `<rect x="${x}" y="${y - 5}" width="14" height="8" fill="${RED}" opacity="0.12"/>` : `<line x1="${x}" x2="${x + 14}" y1="${y}" y2="${y}" stroke="${c}" stroke-width="2.2" ${dash ? `stroke-dasharray="${dash}"` : ""}/>`; const out = `${g}<text x="${x + 18}" y="${y + 3}" font-size="8.5" fill="${INK}">${esc(n)}</text>`; x += 26 + n.length * 4.6; return out; }).join("");
    }
    return `${s}</svg>`;
  }
  // vertical bars: [{ label, v, color, text }]
  function vbars({ w = 320, h = 220, t, bars, yLabel, top }) {
    const v = vals(bars.map((b) => b.v));
    if (!v.length) return empty(w, h, t);
    const hi = Math.max(...v) * 1.15, tk = ticks(0, hi, 4), mx = Math.max(hi, tk[tk.length - 1]);
    const L = 44, R = 8, T = t ? 28 : 12, B = 34, bw = Math.min(64, ((w - L - R) / bars.length) * 0.6);
    const X = (i) => L + ((i + 0.5) * (w - L - R)) / bars.length, Y = (x) => T + ((mx - x) / mx) * (h - T - B);
    let s = svgOpen(w, h) + title(w, t);
    tk.forEach((x) => { s += `<line x1="${L}" x2="${w - R}" y1="${Y(x)}" y2="${Y(x)}" stroke="#ececec"/><text x="${L - 5}" y="${Y(x) + 3.5}" text-anchor="end" font-size="9" fill="${DIM}">${f(x, decs(tk[1] - tk[0]))}</text>`; });
    if (yLabel) s += `<text transform="translate(11 ${(T + h - B) / 2}) rotate(-90)" text-anchor="middle" font-size="9" fill="${DIM}">${esc(yLabel)}</text>`;
    bars.forEach((b, i) => {
      if (b.v == null) { s += `<text x="${X(i)}" y="${h - B - 6}" text-anchor="middle" font-size="9" fill="${DIM}">no test</text>`; }
      else s += `<rect x="${X(i) - bw / 2}" y="${Y(b.v)}" width="${bw}" height="${h - B - Y(b.v)}" fill="${b.color}" rx="2"/><text x="${X(i)}" y="${Y(b.v) - 5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${INK}">${esc(b.text)}</text>`;
      String(b.label).split("\n").forEach((ln, k) => { s += `<text x="${X(i)}" y="${h - B + 12 + k * 10}" text-anchor="middle" font-size="8.8" fill="${DIM}">${esc(ln)}</text>`; });
    });
    if (top) s += top(X, Y);
    return `${s}</svg>`;
  }
  // horizontal bars: rows [{ label, bars: [{ v, color, text }] }]
  function hbars({ w = 460, t, rows, xLabel, legend }) {
    const v = vals(rows.flatMap((r) => r.bars.map((b) => b.v)));
    const per = Math.max(...rows.map((r) => r.bars.length), 1), rowH = per > 1 ? 30 : 22, L = 70, R = 92, T = (t ? 26 : 8) + (legend ? 14 : 0), B = 30;
    const h = T + B + rows.length * rowH;
    if (!v.length) return empty(w, Math.max(h, 120), t);
    const tk = ticks(0, Math.max(...v) * 1.05, 5), mx = tk[tk.length - 1];
    const X = (x) => L + (x / mx) * (w - L - R);
    let s = svgOpen(w, h) + title(w, t);
    if (legend) { let x = L; s += legend.map(([n, c]) => { const o = `<rect x="${x}" y="${T - 13}" width="10" height="8" fill="${c}"/><text x="${x + 14}" y="${T - 6}" font-size="8.5" fill="${INK}">${esc(n)}</text>`; x += 24 + n.length * 4.6; return o; }).join(""); }
    tk.forEach((x) => { s += `<line x1="${X(x)}" x2="${X(x)}" y1="${T}" y2="${h - B}" stroke="#ececec"/><text x="${X(x)}" y="${h - B + 12}" text-anchor="middle" font-size="9" fill="${DIM}">${f(x, decs(tk[1] - tk[0]))}</text>`; });
    if (xLabel) s += `<text x="${(L + w - R) / 2}" y="${h - 4}" text-anchor="middle" font-size="9" fill="${DIM}">${esc(xLabel)}</text>`;
    rows.forEach((r, i) => {
      const y0 = T + i * rowH, bh = (rowH - 6) / r.bars.length;
      s += `<text x="${L - 6}" y="${y0 + rowH / 2 + 3}" text-anchor="end" font-size="9.5" fill="${INK}">${esc(r.label)}</text>`;
      r.bars.forEach((b, k) => {
        const y = y0 + 3 + k * bh;
        if (b.v == null) { s += `<text x="${L + 4}" y="${y + bh / 2 + 3}" font-size="8.5" fill="${DIM}">${esc(b.text || "–")}</text>`; return; }
        s += `<rect x="${L}" y="${y}" width="${Math.max(1, X(b.v) - L)}" height="${bh - 1}" fill="${b.color}" rx="1.5"/><text x="${X(b.v) + 4}" y="${y + bh / 2 + 3}" font-size="8.5" fill="${INK}">${esc(b.text)}</text>`;
      });
    });
    return `${s}</svg>`;
  }
  // a scatter with four quadrants: points [{ x, y, label, color }], xr/yr ranges, xs/ys the split lines, q: [top-left, top-right, bottom-left, bottom-right] labels
  function scatter({ w = 460, h = 250, t, points, xr, yr, xs, ys, q = [], xLabel, yLabel, revX, revY, dpx = 2, dpy = 2, optimal }) {
    const pts = points.filter((p) => p.x != null && p.y != null);
    let [x0, x1] = xr, [y0, y1] = yr;
    pts.forEach((p) => { x0 = Math.min(x0, p.x - 0.02 * (x1 - x0)); x1 = Math.max(x1, p.x + 0.02 * (x1 - x0)); y0 = Math.min(y0, p.y - 0.04 * (y1 - y0)); y1 = Math.max(y1, p.y + 0.04 * (y1 - y0)); });
    const L = 44, R = 12, T = t ? 26 : 10, B = 32;
    const X = (x) => L + ((revX ? x1 - x : x - x0) / (x1 - x0)) * (w - L - R), Y = (y) => T + ((revY ? y - y0 : y1 - y) / (y1 - y0)) * (h - T - B);
    let s = svgOpen(w, h) + title(w, t);
    const qx = X(xs), qy = Y(ys), lft = Math.min(L, qx), rt = w - R;
    const fills = ["#eef2fb", "#eaf6ee", SOFT, "#fdf3e1"];
    [[L, T, qx - L, qy - T], [qx, T, rt - qx, qy - T], [L, qy, qx - L, h - B - qy], [qx, qy, rt - qx, h - B - qy]].forEach((r, i) => { s += `<rect x="${r[0]}" y="${r[1]}" width="${Math.max(0, r[2])}" height="${Math.max(0, r[3])}" fill="${fills[i]}"/>`; });
    if (optimal) s += `<rect x="${X(optimal[0])}" y="${T}" width="${Math.abs(X(optimal[1]) - X(optimal[0]))}" height="${h - T - B}" fill="${GOOD}" opacity="0.07"/>`;
    const qa = [[L + (qx - L) / 2, T + 12], [qx + (rt - qx) / 2, T + 12], [L + (qx - L) / 2, h - B - 8], [qx + (rt - qx) / 2, h - B - 8]];
    q.forEach((lab, i) => { if (lab) String(lab).split("\n").forEach((ln, k) => { s += `<text x="${qa[i][0]}" y="${qa[i][1] + k * 9 - (i >= 2 ? 9 * (String(lab).split("\n").length - 1) : 0)}" text-anchor="middle" font-size="7.5" fill="${DIM}" opacity="0.85">${esc(ln)}</text>`; }); });
    s += `<line x1="${qx}" x2="${qx}" y1="${T}" y2="${h - B}" stroke="${GRAY}" stroke-dasharray="4 3"/><line x1="${L}" x2="${rt}" y1="${qy}" y2="${qy}" stroke="${GRAY}" stroke-dasharray="4 3"/>`;
    ticks(x0, x1, 6).forEach((v) => { s += `<text x="${X(v)}" y="${h - B + 12}" text-anchor="middle" font-size="8.5" fill="${DIM}">${f(v, dpx)}</text>`; });
    ticks(y0, y1, 5).forEach((v) => { s += `<text x="${L - 5}" y="${Y(v) + 3}" text-anchor="end" font-size="8.5" fill="${DIM}">${f(v, dpy)}</text>`; });
    s += `<rect x="${L}" y="${T}" width="${w - L - R}" height="${h - T - B}" fill="none" stroke="#d6d6d6"/>`;
    if (xLabel) s += `<text x="${(L + w - R) / 2}" y="${h - 4}" text-anchor="middle" font-size="9" fill="${DIM}">${esc(xLabel)}</text>`;
    if (yLabel) s += `<text transform="translate(11 ${(T + h - B) / 2}) rotate(-90)" text-anchor="middle" font-size="9" fill="${DIM}">${esc(yLabel)}</text>`;
    const placed = [];
    pts.forEach((p) => {
      const cx = X(p.x), cy = Y(p.y);
      s += `<circle cx="${cx}" cy="${cy}" r="${p.r || 5}" fill="${p.color || RED}" stroke="#fff" stroke-width="1.2"/>`;
      if (p.label) {
        let ly = cy + 3, lx = cx + 8, anchor = "start";
        if (cx + 8 + p.label.length * 4.4 > w - R) { lx = cx - 8; anchor = "end"; }
        if (cy < T + 22) ly = cy + 14; // clear of the quadrant label at the top
        while (placed.some((q2) => Math.abs(q2[0] - lx) < 60 && Math.abs(q2[1] - ly) < 10)) ly += 10;
        placed.push([lx, ly]);
        s += `<text x="${lx}" y="${ly}" text-anchor="${anchor}" font-size="8.5" font-weight="600" fill="${INK}" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(p.label)}</text>`;
      }
    });
    return `${s}</svg>`;
  }
  // a horizontal scale with coloured zones and markers (DSI continuum, benchmark windows): HTML
  function scale({ lo, hi, zones, marks, ticksAt, note }) {
    const pc = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
    return `<div class="scale"><div class="sc-track">${zones.filter((z) => z.to > z.from).map((z) => `<div class="sc-zone" style="left:${pc(z.from)}%;width:${pc(z.to) - pc(z.from)}%;background:${z.bg};color:${z.fg}">${esc(z.label)}</div>`).join("")}
      ${marks.filter((m) => m.v != null).map((m) => `<div class="sc-mark" style="left:${pc(m.v)}%"><i style="background:${m.color}"></i><span style="color:${m.color}">${esc(m.label)}</span></div>`).join("")}</div>
      ${ticksAt ? `<div class="sc-ticks">${ticksAt.map((t) => `<span style="left:${pc(t)}%">${f(t, 2)}</span>`).join("")}</div>` : ""}${note ? `<div class="sc-note">${note}</div>` : ""}</div>`;
  }
  const dsiScale = (cur, prior) => { const hi = Math.max(1.0, Math.ceil(((max([cur, prior]) || 0) + 0.05) * 10) / 10), lo = Math.min(0.4, Math.floor(((min([cur, prior]) ?? 1) - 0.05) * 10) / 10); return scale({
    lo, hi, ticksAt: [lo, 0.6, 0.8, hi],
    zones: [{ from: lo, to: 0.6, label: "Ballistic deficit (< 0.60)", bg: "#fdf3e1", fg: WARN }, { from: 0.6, to: 0.8, label: "Optimal (0.60–0.80)", bg: "#eaf6ee", fg: GOOD }, { from: 0.8, to: hi, label: "Strength deficit (> 0.80)", bg: "#fdecec", fg: BAD }],
    marks: [{ v: prior, label: prior != null ? `Prior ${f(prior, 2)}` : "", color: GRAY }, { v: cur, label: cur != null ? `Current ${f(cur, 2)}` : "", color: INK }],
  }); };

  // ---- page parts ----------------------------------------------------------------------------------------------------
  // the logo by its full address when the report isn't in the dashboard (the emailed link, built on the server)
  const logo = () => { try { if (root.location && /^https?:/.test(root.location.origin)) return `${root.location.origin}/assets/dst-logo-light.png`; } catch (e) { /* the server */ } return "https://probaseballdashboard.vercel.app/assets/dst-logo-light.png"; };
  const CSS = `
*{box-sizing:border-box}body{margin:0;background:#ededed;font-family:"Segoe UI",Arial,Helvetica,sans-serif;color:${INK};-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{background:#fff;width:8.5in;min-height:11in;margin:14px auto;padding:0.32in 0.36in;box-shadow:0 1px 4px rgba(0,0,0,.1)}
.hdr{background:${INK};color:#fff;border-radius:7px;padding:14px 18px;display:flex;gap:16px;align-items:flex-start;border-bottom:5px solid ${RED}}
.hdr .hl{flex:1;min-width:0}.hdr .kick{font-size:10.5px;letter-spacing:.16em;text-transform:uppercase;color:#c9c9c9}
.hdr h1{margin:2px 0 3px;font-size:22px;line-height:1.15;font-weight:800;letter-spacing:.01em;text-transform:uppercase}.hdr h1.nm{text-transform:none;font-size:26px}
.hdr .sub{font-size:10.5px;color:#cfcfcf;line-height:1.4}.hdr .hr{text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:6px;font-size:10.5px;color:#e5e5e5;max-width:46%}
.hdr .hr img{height:30px}.hdr .badge{background:${RED};color:#fff;font-weight:800;font-size:10px;letter-spacing:.08em;text-transform:uppercase;padding:5px 10px;border-radius:4px}
.hdr .hr b{color:#fff}
.cards{display:grid;gap:8px;margin:12px 0 4px}.card{border:1px solid ${LINE};border-top:4px solid ${RED};border-radius:6px;padding:7px 10px 8px;background:#fbfbfb;break-inside:avoid}
.card .l{font-size:9px;font-weight:800;letter-spacing:.07em;color:${DIM};text-transform:uppercase}.card .v{font-size:19px;font-weight:800;margin:2px 0 1px;white-space:nowrap}.card .s{font-size:9.5px;color:${DIM};line-height:1.3}
h2.sec{font-size:12.5px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;border-bottom:2px solid ${LINE};padding-bottom:4px;margin:14px 0 8px;break-after:avoid}h2.sec b{color:${RED};margin-right:5px}
.box{border:1px solid ${LINE};border-radius:7px;padding:10px;background:#fff;break-inside:avoid}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:start}.t55{grid-template-columns:1.25fr 1fr}
table.t{width:100%;border-collapse:collapse;font-size:10.5px}table.t th{background:${INK};color:#fff;text-align:left;font-size:9px;letter-spacing:.06em;text-transform:uppercase;padding:6px 7px;font-weight:700}
table.t.light th{background:#f1f1f1;color:${INK}}table.t td{padding:5px 7px;border-bottom:1px solid #eee;vertical-align:middle}table.t td.n,table.t th.n{text-align:right;white-space:nowrap}
table.t tr.hi td{background:#fbf3f4}table.t.tight{font-size:9.5px;table-layout:fixed}table.t.tight th{font-size:8px;padding:5px 4px;letter-spacing:.03em}table.t.tight td{padding:4px}table.t td b{font-weight:800}
.pill{display:inline-block;padding:1px 6px;border-radius:3px;font-size:9px;font-weight:800;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap;margin-right:4px}
.p-good{background:#e7f5ec;color:${GOOD}}.p-warn{background:#fdf1dc;color:${WARN}}.p-bad{background:#fde8e8;color:${BAD}}.p-info{background:#eaf0fb;color:${BLUE}}.p-red{background:#f6e6e8;color:${RED}}.p-none{background:#efefef;color:${DIM}}
.pri{border:1px solid ${LINE};border-left:4px solid ${RED};border-radius:5px;padding:7px 10px;margin-bottom:7px;font-size:10.5px;line-height:1.4;background:#fcfcfc;break-inside:avoid}.pri b{display:block;font-size:11px;margin-bottom:2px}
.bul{font-size:10.5px;line-height:1.45;margin:0;padding-left:16px}.bul li{margin-bottom:5px}.note{font-size:9.5px;color:${DIM};margin:5px 0}
.foot{margin-top:14px;border-top:1px solid ${LINE};padding-top:6px;font-size:9px;color:${DIM};text-align:center}
.scale{margin:30px 4px 6px}.sc-track{position:relative;height:34px;border-radius:4px;overflow:visible;border:1px solid #e2e2e2}.sc-zone{position:absolute;top:0;bottom:0;font-size:8.5px;display:flex;align-items:center;justify-content:center;text-align:center;font-weight:700;padding:0 3px}
.sc-mark{position:absolute;top:-24px;bottom:-4px;width:0}.sc-mark i{position:absolute;left:-1.5px;top:14px;bottom:0;width:3px;border-radius:2px}.sc-mark span{position:absolute;top:0;left:50%;transform:translateX(-50%);font-size:9px;font-weight:800;white-space:nowrap}
.sc-ticks{position:relative;height:14px;font-size:8.5px;color:${DIM}}.sc-ticks span{position:absolute;transform:translateX(-50%);top:3px}.sc-note{font-size:9.5px;color:${DIM};margin-top:6px;border:1px solid ${LINE};border-radius:4px;padding:4px 7px;background:${SOFT}}
.bk{border:1px solid ${LINE};border-top:4px solid ${RED};border-radius:6px;padding:8px 10px;font-size:10px;line-height:1.4;background:#fcfcfc}.bk b{display:block;font-size:11px}.bk .who{color:${RED};font-weight:800;font-size:10px;margin:2px 0 4px}
.muted{color:${DIM}}.small{font-size:9.5px}
.ash td,.ash th{border:1px solid #cfcfcf;padding:6px 5px;font-size:10px;text-align:center}.ash th{background:${INK};color:#fff;font-size:9px;text-transform:uppercase;letter-spacing:.05em}.ash td.lb{text-align:left;font-weight:700;width:70px}.ash tr.grp td{background:#f6e6e8;color:${RED};font-weight:800;text-align:left;font-size:9.5px;letter-spacing:.04em}
.fill{display:inline-block;border-bottom:1px solid ${INK};min-width:120px;height:14px;vertical-align:bottom}
.sop{font-size:10px;line-height:1.45;margin:0;padding-left:15px}.sop li{margin-bottom:3px}.steps td{border-bottom:1px solid #eee;padding:5px 7px;font-size:10px;vertical-align:top}.steps td.k{font-weight:800;white-space:nowrap;color:${RED};width:110px}
@media print{body{background:#fff}.page{margin:0;box-shadow:none;width:auto;min-height:0;padding:0}}
@page{size:letter;margin:0.35in}`;
  const doc = (ttl, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ttl)}</title><style>${CSS}</style></head><body>${body}</body></html>`;
  const pill = (z, text) => (z ? `<span class="pill p-${z.tone || "none"}">${esc(text || z.label)}</span>` : "");
  const header = ({ kicker, name, nameClass, sub, badge, meta }) => `<div class="hdr"><div class="hl">${kicker ? `<div class="kick">${esc(kicker)}</div>` : ""}<h1 class="${nameClass || ""}">${esc(name)}</h1>${sub ? `<div class="sub">${sub}</div>` : ""}</div>
    <div class="hr"><img src="${logo()}" alt="DST" onerror="this.style.display='none'">${badge ? `<span class="badge">${esc(badge)}</span>` : ""}${meta ? `<div>${meta}</div>` : ""}</div></div>`;
  const cards = (list) => `<div class="cards" style="grid-template-columns:repeat(${list.length},1fr)">${list.map((c, i) => `<div class="card" style="border-top-color:${c.color || [RED, INK, GRAY, RED, INK, GRAY][i % 6]}"><div class="l">${esc(c.l)}</div><div class="v">${c.v}</div><div class="s">${c.s || ""}</div></div>`).join("")}</div>`;
  const sec = (n, t) => `<h2 class="sec">${n ? `<b>${n}.</b>` : ""}${esc(t)}</h2>`;
  const foot = (P, src) => `<div class="foot">${esc(P && P.a && P.a.dstLocation ? P.a.dstLocation : "Dynamic Sports Training")} Performance Analytics · ${src} · Generated ${esc(longDate(todayIso()))}</div>`;
  const winText = (w) => `${mon(w.from)}${w.from.slice(0, 4) !== w.to.slice(0, 4) ? `, ${w.from.slice(0, 4)}` : ""} – ${mon(w.to)}, ${w.to.slice(0, 4)}`;
  const xBW = (n, P) => (n != null && P.bwN ? `${f(n / P.kg, 1)} N/kg (${f(n / P.bwN, 2)}× BW)` : "");
  const noData = (msg) => `<div class="box" style="text-align:center;padding:28px;color:${DIM};font-size:12px">${esc(msg)}</div>`;

  // ---- the athlete reports -----------------------------------------------------------------------------------------------
  function sportsScience(P) {
    const a = P.a, d = P.dsi, pr = P.dsiPrev, sp = P.sp, pa = sp.peakAccel;
    const pri = priorities(P), badge = profileLabel(P);
    const dz = dsiZone(d.v);
    const dsiDrop = d.v != null && pr.v != null ? (d.v - pr.v) / pr.v : null;
    const isoJump = P.iso != null && P.isoPrevV ? (P.iso - P.isoPrevV) / P.isoPrevV : null;
    let html = header({
      name: `${a.name} — Athlete Sports Science Report`,
      sub: `Hawkin Dynamics force plate${P.hasSprint ? " &amp; sprint" : ""} performance profile · Assessment window: ${esc(sd8(P.win.from))} – ${esc(sd8(P.lastDate || P.win.to))}`,
      badge, meta: `${P.bwN ? `System weight: ${f(P.bwN)} N (~${f(P.lbs, 1)} lbs) · ` : ""}Report date: ${esc(sd8(todayIso()))}`,
    });
    html += cards([
      { l: "10-yd sprint", v: pa ? `${f(pa.best, 2)} s` : "–", s: pa ? `${esc(sprintZone(pa.best).label)} tier · ${esc(pa.drill)}` : "No 10-yd sprint in window" },
      { l: `DSI${d.isoDate ? ` (${md(d.isoDate)})` : ""}`, v: d.v != null ? f(d.v, 2) : "–", s: d.v == null ? "Needs a CMJ and an IMTP" : pr.v != null ? `${dsiDrop < 0 ? "Down" : "Up"} from ${f(pr.v, 2)} (${sgn(dsiDrop * 100, 1, "%")})` : esc(dz.label) },
      { l: "IMTP peak force", v: P.iso != null ? `${f(P.iso)} N` : "–", s: P.iso != null ? `${P.bwN ? `${f(P.iso / P.bwN, 2)}× BW` : ""}${isoJump != null ? ` (${sgn(isoJump * 100, 1, "%")})` : ""}` : "No IMTP in window" },
      { l: "CMJ peak / height", v: P.jhCur != null ? `${f(P.jhCur, 1)} in` : "–", s: P.jhCur != null ? `${f(P.pfCur)} N · ${f(P.jhPeak, 2)} in max` : "No CMJ in window" },
      { l: "mRSI (avg / peak)", v: P.mrsiCur != null ? f(P.mrsiCur, 2) : "–", s: P.mrsiPeak != null ? `${f(P.mrsiPeak, 2)} peak reactive index` : "" },
      { l: "Squat jump / EUR", v: P.eur != null ? f(P.eur, 2) : "–", s: P.sj != null ? `${f(P.sj, 1)} in SJ${P.eur != null ? ` · ${esc(eurZone(P.eur).short)}` : ""}` : "No squat jump in window" },
    ]);
    // 1. force-velocity & DSI
    html += sec(1, "Force-velocity & dynamic strength index (DSI) analysis");
    const target = d.cmjPf ? `Target: an IMTP of ${f(d.cmjPf / 0.8)}–${f(d.cmjPf / 0.68)} N puts this CMJ force (${f(d.cmjPf)} N) at a DSI of 0.68–0.80.` : "A CMJ and an IMTP within 3 weeks of each other give the DSI.";
    html += `<div class="box two">${vbars({
      w: 330, h: 220, t: "Maximal vs. ballistic force output", yLabel: "Force (N)",
      bars: [
        { label: "CMJ peak\nforce (N)", v: d.cmjPf ?? P.pfCur, color: INK, text: `${f(d.cmjPf ?? P.pfCur)} N` },
        { label: `IMTP prior${P.isoPrev ? `\n(${md(P.isoPrev.date)})` : ""}`, v: P.isoPrevV, color: GRAY, text: `${f(P.isoPrevV)} N` },
        { label: `IMTP latest${P.isoCur ? `\n(${md(P.isoCur.date)})` : ""}`, v: P.iso, color: RED, text: `${f(P.iso)} N` },
      ],
      top: (X, Y) => (isoJump != null && P.iso ? `<text x="${X(2)}" y="${Y(P.iso) - 17}" text-anchor="middle" font-size="9" font-weight="700" fill="${isoJump >= 0 ? GOOD : BAD}">${sgn(isoJump * 100, 1, "%")} IMTP</text>` : ""),
    })}<div><div style="text-align:center;font-size:11.5px;font-weight:700;margin-top:2px">Dynamic Strength Index (DSI) continuum</div>${dsiScale(d.v, pr.v)}<div class="sc-note">${target}</div></div></div>`;
    // 2. jump progression & quadrant
    const wk = P.cmjS.slice(-10);
    html += sec(2, `Jump progression & elastic-reactive strategy (${sd8(P.win.from)} – ${sd8(P.lastDate || P.win.to)})`);
    html += `<div class="box two">${lineChart({
      w: 360, h: 230, t: `CMJ progression vs. squat jump (${wk.length} session${wk.length === 1 ? "" : "s"})`, labels: wk.map((s) => md(s.date)), yLabel: "Jump height (in)", dp: 1,
      series: [{ name: "Session avg CMJ (in)", color: INK, values: wk.map((s) => s.avg(F.jh)) }], trend: 0, hline: P.sj != null ? { v: P.sj, name: `Squat jump (${f(P.sj, 1)} in)`, color: RED } : null,
    })}${scatter({
      w: 360, h: 230, t: "Elastic-reactive strategy quadrant", xr: [0.95, 1.3], yr: [0.45, 0.95], xs: 1.1, ys: 0.7, xLabel: "Eccentric utilization ratio (EUR = CMJ / SJ)", yLabel: "mRSI (jump height / time to takeoff)",
      q: ["Balanced reactive &\nconcentric drive", "High reactive &\nelastic dominant", "Concentric / strength\ndeveloping", "Slow / elastic\nreliant"],
      points: [{ x: P.eur, y: P.mrsiCur ?? P.mrsiAvg, label: `${a.name} (EUR ${f(P.eur, 2)} | ${f(P.mrsiCur ?? P.mrsiAvg, 2)})`, color: RED, r: 6 }],
    })}</div>`;
    if (P.eur == null) html += `<div class="note">No squat jump within two weeks of a CMJ in this window, so EUR (and the quadrant point) is blank.</div>`;
    // 3 & 4
    const tr = (fn, lower) => trendOf(P.cmjS, fn, lower);
    const jhCh = P.cmjS.length >= 2 ? P.cmjS[P.cmjS.length - 1].avg(F.jh) - P.cmjS[0].avg(F.jh) : null;
    const rows = [
      ["10-yard sprint", pa ? `<b>${f(pa.best, 2)} s</b>` : "–", pa ? esc(pa.drill) : "–", pa ? pill(sprintZone(pa.best)) : ""],
      ["IMTP iso peak force", P.iso != null ? `<b>${f(P.iso)} N</b>` : "–", P.iso != null ? `${f(max(P.isoW.map((s) => s.max(F.isoPf))))} N (${md(P.isoW.reduce((b, s) => (!b || s.max(F.isoPf) > b.max(F.isoPf) ? s : b), null)?.date || P.isoCur.date)})` : "–", dz ? pill(dz.k === "high" ? { label: "Priority", tone: "warn" } : { label: "Strong", tone: "good" }) : ""],
      ["CMJ peak force", P.pfCur != null ? `<b>${f(P.pfCur)} N</b>` : "–", P.pfPeak != null ? `${f(P.pfPeak)} N (${md(P.pfPeakDate)})` : "–", pill(tr(F.pf))],
      ["CMJ jump height", P.jhAvg != null ? `${f(P.jhAvg, 2)} in avg` : "–", P.jhPeak != null ? `${f(P.jhPeak, 2)} in max` : "–", jhCh != null ? pill({ label: `${sgn(jhCh, 2)} in`, tone: jhCh >= 0 ? "good" : "bad" }) : ""],
      ["Takeoff velocity", P.tovAvg != null ? `${f(P.tovAvg, 2)} m/s avg` : "–", P.tovMax != null ? `${f(P.tovMax, 2)} m/s max` : "–", pill(tr(F.tov))],
      ["Propulsive net impulse", P.pniAvg != null ? `${f(P.pniAvg)} N·s avg` : "–", P.pniMax != null ? `${f(P.pniMax)} N·s max` : "–", pill(tr(F.pni))],
      ["Peak rel. power", P.relPAvg != null ? `${f(P.relPAvg, 2)} W/kg` : "–", P.relPPeak != null ? `${f(P.relPPeak, 2)} W/kg` : "–", pill(powerZone(P.relPAvg))],
      ["Time to takeoff / depth", P.ttoAvg != null ? `${f(P.ttoAvg, 2)} s / ${f(P.depthAvg, 1)} in` : "–", P.ttoMin != null ? `${f(P.ttoMin, 2)} s / ${f(P.depthMax, 1)} in` : "–", P.ttoAvg != null ? pill(P.depthAvg != null && P.depthAvg < -15 ? { label: "Deep wind-up", tone: "info" } : P.ttoAvg > 0.78 ? { label: "Slow TTO", tone: "warn" } : { label: "Efficient", tone: "good" }) : ""],
      ["Avg. braking force", P.brakeAvg != null ? `${f(P.brakeAvg)} N avg` : "–", P.brakeMax != null ? `${f(P.brakeMax)} N max` : "–", pill(tr(F.brake))],
    ];
    html += `<div class="two t55" style="margin-top:6px"><div>${sec(3, "Force plate & sprint benchmarks")}<table class="t light"><tr><th>Metric</th><th>Avg / current</th><th>Peak / best</th><th>Status</th></tr>${rows.map((r) => `<tr><td><b>${r[0]}</b></td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join("")}</table></div>
      <div>${sec(4, "Performance synthesis & training priorities")}${pri.map((p, i) => `<div class="pri" style="border-left-color:${[RED, INK, GRAY][i]}"><b>${i + 1}. ${esc(p.title)}</b>${esc(p.text)}</div>`).join("")}</div></div>`;
    html += foot(P, `Data: Hawkin Dynamics force plates (${sd8(P.win.from)} – ${sd8(P.win.to)})${P.hasSprint ? " & OVR timing gates" : ""}`);
    return html;
  }

  function snapshot(P) {
    const a = P.a, d = P.dsi, pa = P.sp.peakAccel, date = P.lastDate || P.win.to;
    const mr = P.mrsiCur ?? P.mrsiAvg;
    let html = header({
      kicker: "Sports Science & Force-Plate Performance Report", name: a.name, nameClass: "nm",
      badge: `Profile: ${profileLabel(P)}`, meta: `<b>Assessment date:</b> ${esc(longDate(date))}${P.lbs ? `<br><b>Bodyweight:</b> ${f(P.lbs)} lbs (${f(P.kg, 1)} kg)` : ""}`,
    });
    html += cards([
      { l: "ISO peak force", v: P.iso != null ? `${f(P.iso)} N` : "–", s: P.iso != null ? xBW(P.iso, P) : "No IMTP in window", color: GOOD },
      { l: "CMJ peak force", v: (d.cmjPf ?? P.pfCur) != null ? `${f(d.cmjPf ?? P.pfCur)} N` : "–", s: xBW(d.cmjPf ?? P.pfCur, P), color: INK },
      { l: "Dynamic strength index", v: d.v != null ? `${f(d.v, 2)} DSI` : "–", s: "Target window: 0.60 – 0.80", color: RED },
      { l: "10-yard sprint", v: pa ? `${f(pa.best, 2)} sec` : "–", s: `mRSI: ${f(mr, 2)} · EUR: ${f(P.eur, 2)}`, color: GRAY },
    ]);
    const z = (zn, txt) => (zn ? `${pill(zn)} ${esc(txt)}` : `<span class="muted">${esc(txt)}</span>`);
    const dz = dsiZone(d.v), ez = eurZone(P.eur), mz = mrsiZone(mr), sz = pa ? sprintZone(pa.best) : null;
    const rows = [
      ["Maximal strength", "Isometric peak force", P.iso != null ? `${f(P.iso)} N` : "–", P.iso != null ? `<b>${xBW(P.iso, P)}</b> — ${P.bwN && P.iso / P.bwN >= 4.5 ? "elite maximal force ceiling" : P.bwN && P.iso / P.bwN >= 3.5 ? "solid maximal force base" : "maximal force to build"}` : "No IMTP in this window"],
      ["Ballistic output", "CMJ peak force", (d.cmjPf ?? P.pfCur) != null ? `${f(d.cmjPf ?? P.pfCur)} N` : "–", (d.cmjPf ?? P.pfCur) != null ? `<b>${xBW(d.cmjPf ?? P.pfCur, P)}</b> — vertical jump peak propulsive force` : "No CMJ in this window"],
      ["Force-velocity balance", "Dynamic strength index (DSI)", d.v != null ? f(d.v, 2) : "–", dz ? z({ ...dz, label: dz.label }, dz.k === "low" ? "High max strength awaiting velocity conversion" : dz.k === "high" ? "Fast force expression, limited maximal force reserve" : "Strength and its expression in balance") : z(null, "Needs a CMJ and an IMTP within 3 weeks")],
      ["Reactive efficiency", "Modified RSI (mRSI)", mr != null ? f(mr, 2) : "–", mz ? z(mz, mz.tone === "good" ? "High jump height relative to time to takeoff" : "Jump height for the time to takeoff has room to grow") : z(null, "No CMJ")],
      ["Elastic utilization", "Eccentric utilization ratio (EUR)", P.eur != null ? f(P.eur, 2) : "–", ez ? z(ez, ez.k === "opt" ? "Effective stretch-shortening cycle contribution" : ez.k === "high" ? "Strong elastic rebound; concentric start lagging" : "Little coming back from the countermovement") : z(null, "Needs a squat jump")],
      ["Linear acceleration", "10-yard sprint", pa ? `${f(pa.best, 2)} sec` : "–", sz ? z(sz, sz.label === "Elite" ? "High short-burst horizontal acceleration" : "Acceleration to keep building") : z(null, "No 10-yd sprint in window")],
    ];
    html += sec(null, `Current force-plate & speed diagnostics (${sd8(date)})`);
    html += `<table class="t light"><tr><th>Performance domain</th><th>Metric</th><th>Result</th><th>Relative & diagnostic context</th></tr>${rows.map((r) => `<tr><td><b>${r[0]}</b></td><td>${r[1]}</td><td><b>${r[2]}</b></td><td>${r[3]}</td></tr>`).join("")}</table>`;
    html += sec(null, "Reactive & elastic profile visual (mRSI & EUR)");
    const winBar = (lab, v, lo, hi, zl, zh, zlab) => `<div style="font-size:10px;margin-top:14px">${esc(lab)}: <b>${f(v, 2)}</b></div>${scale({ lo, hi, zones: [{ from: lo, to: zl, label: "", bg: "#efefef", fg: DIM }, { from: zl, to: zh, label: zlab, bg: "#eaf6ee", fg: GOOD }, { from: zh, to: hi, label: "", bg: "#efefef", fg: DIM }], marks: [{ v, label: v != null ? f(v, 2) : "", color: RED }], ticksAt: [lo, zl, zh, hi] })}`;
    html += `<div class="box two">${scatter({
      w: 380, h: 250, t: "Reactive & elastic quadrant (mRSI vs. EUR)", xr: [0.9, 1.25], yr: [0.3, 1.0], xs: 1.05, ys: 0.6, xLabel: "Eccentric utilization ratio (EUR = CMJ / SJ)", yLabel: "Modified RSI (mRSI)", optimal: [1.05, 1.15],
      q: ["High reactive /\nconcentric bias", "Optimal elastic &\nreactive zone", "Developing\nSSC & reactivity", "Elastic reliant /\nslower takeoff"],
      points: [{ x: P.eur, y: mr, label: `${upper(a.name)} (EUR ${f(P.eur, 2)} | mRSI ${f(mr, 2)})`, color: RED, r: 6 }],
    })}<div><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em">Benchmark target windows</div>${winBar("Eccentric utilization ratio (EUR)", P.eur, 0.95, 1.25, 1.05, 1.15, "Optimal 1.05–1.15")}${winBar("Modified reactive strength index (mRSI)", mr, 0.4, 1.0, 0.6, 1.0, "Strong / high reactive (0.60+)")}</div></div>`;
    html += foot(P, "Individual athlete performance & force-plate diagnostic summary");
    return html;
  }

  function sprintReport(P, groupLabel) {
    const a = P.a, sp = P.sp, pa = sp.peakAccel, pf = sp.peakFly;
    const rows = [...sp.acc, ...sp.fly].sort((x, y) => x.date.localeCompare(y.date));
    const span = rows.length ? { from: rows[0].date, to: rows[rows.length - 1].date } : P.win;
    let html = header({
      name: `${a.name} — Sprint Performance Report`,
      sub: `${groupLabel ? `Group: ${esc(groupLabel)} &nbsp;|&nbsp; ` : ""}Evaluation window: ${esc(winText(span))} &nbsp;|&nbsp; Total logged sprints: ${sp.totalReps}`,
      badge: "OVR timing gate profile",
    });
    if (!rows.length) return html + noData("No 10-yard sprints or flying 10s in this window. They come in with the OVR import (Coach Mode → Testing).") + foot(P, "Source: OVR timing gate logs");
    const top3Lab = sp.acc.some((r) => r.trials.length === r.reps && r.reps > 1) ? "Top-3 avg" : "Top-3 session bests";
    html += cards([
      { l: "Peak 3yd-start 10yd", v: pa ? `${f(pa.best, 3)} s` : "–", s: pa ? `${f(pa.peakMph, 2)} mph · ${mon(pa.date)}` : "No acceleration sprints", color: RED },
      { l: "3yd-start block mean", v: sp.blockMean != null ? `${f(sp.blockMean, 3)} s` : "–", s: sp.accelReps ? `${sp.accelReps} reps · ${top3Lab}: ${f(sp.top3, 3)} s` : "", color: INK },
      { l: "Peak flying 10yd", v: pf ? `${f(pf.best, 3)} s` : "–", s: pf ? `${f(pf.peakMph, 2)} mph · ${mon(pf.date)}` : "No flying 10s", color: RED },
      { l: "Flying-10 consistency", v: sp.flySd != null ? `±${f(sp.flySd, 3)} s` : "–", s: sp.lastFly ? `${f(sp.lastFly.mean, 3)} s mean (${f(sp.lastFly.meanMph, 2)} mph)` : "", color: GRAY },
    ]);
    html += sec(null, "Velocity & split time progression");
    const acc = sp.acc;
    const flyChart = (() => {
      const lf = sp.lastFly;
      if (lf && lf.trials.length >= 2) return vbars({ w: 260, h: 230, t: `Flying 10yd reps (${mon(lf.date)})`, yLabel: "Zone speed (mph)", bars: lf.trials.map((t, i) => ({ label: `Rep ${i + 1}`, v: MPH_10YD / t, color: t === lf.best ? RED : INK, text: `${f(MPH_10YD / t, 1)}` })) });
      if (sp.fly.length) return vbars({ w: 260, h: 230, t: "Flying 10yd: session bests", yLabel: "Zone speed (mph)", bars: sp.fly.slice(-6).map((r) => ({ label: `${md(r.date)}\n${f(r.best, 3)}s`, v: r.peakMph, color: r === pf ? RED : INK, text: f(r.peakMph, 2) })) });
      return empty(260, 230, "Flying 10yd", "No flying 10s yet");
    })();
    html += `<div class="box" style="display:grid;grid-template-columns:1.6fr 1fr;gap:10px">${acc.length ? lineChart({
      w: 450, h: 230, t: `Acceleration block: 3yd lead-in + 10yd (${mon(acc[0].date)} – ${mon(acc[acc.length - 1].date)})`, labels: acc.map((r) => md(r.date)), yLabel: "10-yard split time (s)", dp: 3,
      series: [{ name: "Session mean (s)", color: GRAY, values: acc.map((r) => r.mean), labels: true }, { name: "Session best (s)", color: INK, values: acc.map((r) => r.best), labels: true, below: true }],
      band: { lo: 1.29, hi: 1.33, name: "Pro target zone (1.29–1.33 s)" },
    }) : empty(450, 230, "Acceleration block", "No 3yd-start sprints yet")}${flyChart}</div>`;
    html += sec(null, "Session-by-session breakdown");
    html += `<table class="t"><tr><th>Date</th><th>Drill protocol</th><th class="n">Reps</th><th class="n">Best time</th><th class="n">Mean time</th><th class="n">Peak speed</th><th class="n">Mean speed</th><th class="n">SD</th></tr>${rows.map((r) => {
      const top = r === pa || r === pf;
      return `<tr class="${top ? "hi" : ""}"><td>${top ? `<b>${sd8(r.date)}</b>` : sd8(r.date)}</td><td>${esc(r.drill)}</td><td class="n">${r.reps}${r.note && /excl/i.test(r.note) ? "*" : ""}</td><td class="n">${top ? `<b>${f(r.best, 3)} s</b>` : `${f(r.best, 3)} s`}</td><td class="n">${f(r.mean, 3)} s</td><td class="n">${top ? `<b>${f(r.peakMph, 2)} mph</b>` : `${f(r.peakMph, 2)} mph`}</td><td class="n">${f(r.meanMph, 2)} mph</td><td class="n">${r.sd != null ? `±${f(r.sd, 3)} s` : "–"}</td></tr>`;
    }).join("")}</table>`;
    const notes = rows.filter((r) => r.note).map((r) => `*${sd8(r.date)}: ${esc(r.note)}`);
    if (notes.length) html += `<div class="note">${notes.join("<br>")}</div>`;
    // takeaways
    const tk = [];
    if (acc.length >= 2) {
      const f0 = acc[0], bb = acc.reduce((b, r) => (r.best < b.best ? r : b)), bm = sp.bestMeanSession;
      const under = pa && pa.trials.length === pa.reps ? pa.trials.filter((t) => t < (f0.best)).length : null;
      tk.push(`<b>Linear acceleration (${mon(f0.date)} – ${mon(bb.date)}):</b> session best ${sgn(bb.best - f0.best, 3, " s")} (${f(f0.best, 3)} → ${f(bb.best, 3)} s) and session mean ${sgn(bm.mean - f0.mean, 3, " s")} (${f(f0.mean, 3)} → ${f(bm.mean, 3)} s).${under ? ` On ${md(pa.date)}, ${under} of ${pa.reps} reps beat the opening session's best.` : ""}`);
      const after = acc.filter((r) => r.date > bm.date && r.mean - bm.mean >= 0.02);
      if (after.length) tk.push(`<b>Volume & fatigue sensitivity (${mon(after[0].date)}):</b> the session mean came back ${sgn(after[0].mean - bm.mean, 3, " s")} (${f(after[0].mean, 3)} s) after the ${md(bm.date)} best, a sign of short-term neuromuscular fatigue. Watch the volume around hard sessions.`);
      else tk.push(`<b>Session-to-session stability:</b> no session mean slipped more than 0.020 s from the best one (${f(bm.mean, 3)} s on ${md(bm.date)}); the block was absorbed well.`);
    } else if (acc.length === 1) tk.push(`<b>Baseline set (${mon(acc[0].date)}):</b> ${f(acc[0].best, 3)} s best, ${f(acc[0].mean, 3)} s mean over ${acc[0].reps} reps. A second session starts the trend.`);
    if (pa && pf) tk.push(`<b>Top-end velocity transfer${pf ? ` (${mon(pf.date)})` : ""}:</b> a build-up raised peak zone speed by <b>${sgn(sp.speedJump, 2, " mph")}</b> (${f(pa.peakMph, 2)} → ${f(pf.peakMph, 2)} mph)${sp.lastFly && sp.lastFly.trials.length >= 2 ? `, with the flying reps between ${f(min(sp.lastFly.trials), 3)} and ${f(max(sp.lastFly.trials), 3)} s` : ""}.`);
    const firstReps = acc.filter((r) => r.trials.length >= 3 && r.trials.length === r.reps);
    if (firstReps.length >= 2) {
      const gaps = firstReps.map((r) => r.trials[0] - r.best);
      tk.push(`<b>Warm-up ramp:</b> rep 1 ran ${f(min(gaps), 3)}–${f(max(gaps), 3)} s slower than the session best; 1–2 progressive 90–95% build-ups before live timing.`);
    } else if (acc.length) tk.push(`<b>Warm-up ramp:</b> prescribe 1–2 progressive 90–95% build-up runs before live timing gates, so the first timed rep counts.`);
    const half = Math.ceil(tk.length / 2);
    html += sec(null, "Sports science takeaways & programming notes");
    html += `<div class="two"><div class="box"><ul class="bul">${tk.slice(0, half).map((t) => `<li>${t}</li>`).join("")}</ul></div><div class="box"><ul class="bul">${tk.slice(half).map((t) => `<li>${t}</li>`).join("")}</ul></div></div>`;
    html += foot(P, `Source: athlete timing gate logs (${winText(span)})`);
    return html;
  }

  function ashSheet(a) {
    const rows = (lab) => ["I - 180°", "Y - 135°", "T - 90°"].map((p) => `<tr><td class="lb">${p}</td>${"<td></td>".repeat(4)}${"<td></td>".repeat(4)}<td></td></tr>`).join("");
    let html = header({ name: "Athletic Shoulder (ASH) & Reverse ASH Test Protocol", sub: "Hawkin Dynamics force plate · Administrator SOP & data sheet", badge: "Angles: I (180°) · Y (135°) · T (90°)", meta: "Dose: 2–3 reps · 3 s push (20–30 s rest)" });
    html += `<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:10.5px;margin:12px 0 4px"><span><b>Athlete:</b> ${a ? esc(a.name) : '<span class="fill"></span>'}</span><span><b>Date:</b> <span class="fill" style="min-width:90px"></span></span><span><b>Bodyweight (kg):</b> <span class="fill" style="min-width:60px"></span></span><span><b>Throwing / dom arm:</b> L / R</span></div>`;
    html += sec(1, "Pre-test hardware & software setup");
    html += `<ul class="sop"><li><b>Equipment:</b> 1 force plate, 1 firm high-density EVA or cork yoga block (flat, ~3" high), floor mat, and angle markers (180°, 135°, 90°).</li><li><b>Software mode:</b> Free Run (8–10 s trial) or Isometric mode, with the plate flat on a hard surface.</li><li><b>Block first, then zero:</b> centre the block on the plate before Zero/Tare so its weight is excluded. Re-zero whenever the block moves.</li><li><b>Hand contact:</b> press into the centre of the block with the wrist/heel of the hand (never the fingers) so it can't tip.</li></ul>`;
    html += `<div class="two" style="margin-top:4px"><div>${sec("2A", "Prone ASH (anterior / flexion)")}<ul class="sop"><li><b>Position:</b> face down, forehead on a mat or towel, neck neutral.</li><li><b>Non-testing arm:</b> hand behind the lower back (on the sacrum), so it can't push off the floor.</li><li><b>Testing arm:</b> elbow locked; heel of the hand rests lightly on the centre of the block.</li><li><b>Angles:</b> I straight overhead; Y 45° from overhead; T straight out to the side.</li><li><b>Expected order:</b> force usually peaks I &gt; Y &gt; T.</li></ul></div>
      <div>${sec("2B", "Supine reverse ASH (posterior / extension)")}<ul class="sop"><li><b>Position:</b> face up, knees bent, feet flat, ribs down, lower back flat.</li><li><b>Non-testing arm:</b> across the chest, so it can't grab the floor or the mat.</li><li><b>Testing arm:</b> elbow locked; back of the wrist/hand (or the pinky-side edge, the same on both sides) on the block.</li><li><b>Angles:</b> I straight overhead; Y 45° from overhead; T straight out to the side.</li><li><b>Expected order:</b> force usually peaks T &gt; Y &gt; I.</li></ul></div></div>`;
    html += sec(3, "Trial execution, verbal cues & red-flag rules");
    html += `<table class="steps" style="width:100%;border-collapse:collapse"><tr><td class="k">Step 1 · 2 s<br><span class="muted">Quiet baseline</span></td><td>Start capture. "Rest your wrist lightly on the block, lock your elbow, and hold completely still."</td></tr><tr><td class="k">Step 2 · 3 s<br><span class="muted">Maximal push</span></td><td>"3, 2, 1 — PUSH straight down into the block as hard and fast as you can! Keep pushing, keep pushing… relax."</td></tr><tr><td class="k">Discard the rep<br><span class="muted">Strict form</span></td><td>Repeat the trial if (1) the elbow bends, (2) the hand lifts off the block to slap or wind up, (3) the hips or chest lift or the torso twists, or (4) the block tilts.</td></tr></table>`;
    html += sec(4, "Peak force (N) & limb symmetry index (LSI) recording grid");
    html += `<table class="ash" style="width:100%;border-collapse:collapse"><tr><th rowspan="2">Position</th><th colspan="4">Left arm peak force (N)</th><th colspan="4">Right arm peak force (N)</th><th rowspan="2">LSI (%)<br><span style="font-weight:400;text-transform:none">weak ÷ strong</span></th></tr><tr><th>Rep 1</th><th>Rep 2</th><th>Rep 3</th><th>Best L</th><th>Rep 1</th><th>Rep 2</th><th>Rep 3</th><th>Best R</th></tr>
      <tr class="grp"><td colspan="10">PRONE ASH TEST (anterior / flexion chain)</td></tr>${rows()}<tr class="grp"><td colspan="10">REVERSE ASH TEST - SUPINE (posterior / extension chain)</td></tr>${rows()}</table>`;
    html += `<div class="note"><b>LSI</b> = lower best peak force ÷ higher best peak force × 100. Symmetry benchmark: ≥ 90% in every position (&lt; 85% flags an asymmetry).</div>`;
    html += `<div style="font-size:10.5px;margin-top:10px"><b>Notes / hand orientation used:</b><div style="border-bottom:1px solid ${INK};height:22px"></div><div style="border-bottom:1px solid ${INK};height:22px"></div></div>`;
    html += `<div class="foot">Dynamic Sports Training Performance Analytics · ASH &amp; reverse ASH test sheet</div>`;
    return html;
  }

  // ---- the group reports -----------------------------------------------------------------------------------------------
  const statusOf = (P) => (P.fatigue ? { label: "Acute fatigue", tone: "warn" } : P.improving ? { label: "Improving", tone: "good" } : (P.mrsiCur ?? 0) >= 0.8 || (P.sp.peakAccel && P.sp.peakAccel.best <= 1.36) ? { label: "Elite steady", tone: "info" } : dsiZone(P.dsi.v)?.k === "low" ? { label: "Ballistic phase", tone: "info" } : { label: "Steady", tone: "none" });
  function groupScience(list, label, win) {
    const ps = list.filter((P) => P.hasForce);
    const n = ps.length;
    const up = ps.filter((P) => P.improving).length, fat = ps.filter((P) => P.fatigue).length, elite = ps.filter((P) => statusOf(P).label === "Elite steady").length;
    let html = header({
      name: `${label} — Sports Science Comparison (${n} athlete${n === 1 ? "" : "s"})`,
      sub: `Hawkin Dynamics force plate${ps.some((P) => P.hasSprint) ? " &amp; sprint" : ""} diagnostics · ${esc(winText(win))}`,
      badge: `${up}/${n} documented gains${elite ? ` · ${elite} elite steady` : ""}`,
    });
    if (!n) return html + noData("No force-plate tests for these athletes in this window.") + foot(null, "Data: Hawkin Dynamics force plates");
    const by = (fn, dir = -1) => ps.filter((P) => fn(P) != null).sort((x, y) => dir * (fn(x) - fn(y)));
    const isoR = by((P) => P.iso), jR = by((P) => P.jhPeak), mR = by((P) => P.mrsiCur ?? P.mrsiAvg), sR = by((P) => (P.sp.peakAccel ? P.sp.peakAccel.best : null), 1);
    const nm = (P) => last(P.a.name);
    html += cards([
      { l: "Roster progress", v: `${up} of ${n} up`, s: `${elite} elite steady · ${fat} acute fatigue` },
      { l: "Peak max strength", v: isoR[0] ? `${f(isoR[0].iso)} N` : "–", s: isoR.slice(0, 2).map((P) => `${esc(nm(P))}${P.bwN ? ` (${f(P.iso / P.bwN, 2)}×)` : ""}`).join(" · ") || "No IMTPs" },
      { l: "Top jump output", v: jR[0] ? `${f(jR[0].jhPeak, 2)} in` : "–", s: jR[0] ? `${esc(nm(jR[0]))} peak (${f(jR[0].jhCur, 2)}" cur)${jR[1] ? ` · ${esc(nm(jR[1]))} ${f(jR[1].jhPeak, 2)}"` : ""}` : "" },
      { l: "Top reactive mRSI", v: mR[0] ? `${f(mR[0].mrsiCur ?? mR[0].mrsiAvg, 2)}` : "–", s: mR[0] ? `${mR.slice(0, 2).map((P) => esc(nm(P))).join(" & ")} · max ${f(max(ps.map((P) => P.mrsiPeak)), 2)}` : "" },
      { l: "Best 10-yd sprint", v: sR[0] ? `${f(sR[0].sp.peakAccel.best, 2)} sec` : "–", s: sR.slice(0, 2).map((P) => `${esc(nm(P))} ${f(P.sp.peakAccel.best, 2)} s`).join(" · ") || "No sprints logged" },
    ]);
    html += sec(1, "Roster force-velocity ceiling & elastic-reactive strategy map");
    const dcol = (P) => { const z = dsiZone(P.dsi.v); return !z ? GRAY : z.k === "low" ? RED : z.k === "high" ? "#d97706" : INK; };
    html += `<div class="box two">${hbars({
      w: 380, t: "Roster maximal force (IMTP) & DSI status", xLabel: "IMTP iso peak force (N)",
      rows: isoR.slice(0, 14).map((P) => ({ label: nm(P), bars: [{ v: P.iso, color: dcol(P), text: `${f(P.iso)} N · DSI ${f(P.dsi.v, 2)}` }] })),
      legend: [["DSI < 0.60", RED], ["0.60–0.80", INK], ["> 0.80", "#d97706"]],
    })}${scatter({
      w: 380, h: 260, t: `${n}-athlete elastic-reactive strategy map (mRSI vs. EUR)`, xr: [0.95, 1.35], yr: [0.45, 0.95], xs: 1.1, ys: 0.7, optimal: [1.05, 1.15], xLabel: "Eccentric utilization ratio (EUR = CMJ / SJ)", yLabel: "mRSI (JH / TTO)",
      q: ["Fast concentric /\nreactive drive", "High reactive &\nelastic dominant", "Concentric bias /\nSSC opportunity", "Slow / elastic\nreliant"],
      points: ps.map((P) => ({ x: P.eur, y: P.mrsiCur ?? P.mrsiAvg, label: `${nm(P)} (${f(P.eur, 2)} | ${f(P.mrsiCur ?? P.mrsiAvg, 2)})`, color: dcol(P) })),
    })}</div>`;
    const missing = ps.filter((P) => P.eur == null).map(nm);
    if (missing.length) html += `<div class="note">Not on the map (no squat jump near a CMJ in this window): ${esc(missing.join(", "))}.</div>`;
    html += sec(2, `Complete ${n}-athlete force-plate & speed comparison matrix`);
    html += `<table class="t tight"><colgroup><col style="width:13%"><col style="width:7%"><col style="width:15%"><col style="width:12%"><col style="width:10%"><col style="width:10%"><col style="width:11%"><col style="width:22%"></colgroup><tr><th>Athlete</th><th>Weight</th><th>IMTP (rel.) / DSI</th><th>CMJ height (peak)</th><th>SJ / EUR</th><th>mRSI (peak)</th><th>Power / sprint</th><th>Status &amp; primary focus</th></tr>${ps.slice().sort((x, y) => (y.iso || 0) - (x.iso || 0) || String(x.a.name).localeCompare(y.a.name)).map((P) => {
      const st = statusOf(P), foc = priorities(P)[0];
      return `<tr><td><b>${esc(P.a.name)}</b></td><td>${P.lbs ? `~${f(P.lbs)} lbs` : "–"}</td><td>${P.iso != null ? `<b>${f(P.iso)} N</b>${P.bwN ? ` (${f(P.iso / P.bwN, 2)}×)` : ""} / ${P.dsi.v != null ? `<b>${f(P.dsi.v, 2)}</b>` : "–"}` : `<span class="muted">Needs IMTP</span>`}</td><td>${P.jhCur != null ? `${f(P.jhCur, 2)}" (${f(P.jhPeak, 2)}" pk)` : "–"}</td><td>${P.sj != null ? `${f(P.sj, 2)}" / ${P.eur != null ? `<b>${f(P.eur, 2)}</b>` : "–"}` : "–"}</td><td>${P.mrsiCur != null ? `${f(P.mrsiCur, 2)} (${f(P.mrsiPeak, 2)} pk)` : "–"}</td><td>${P.sp.peakAccel ? `<b>${f(P.sp.peakAccel.best, 2)} s 10-yd</b>` : P.relPAvg != null ? `${f(P.relPAvg, 2)} W/kg` : "–"}</td><td>${pill(st)} ${esc(foc.short)}</td></tr>`;
    }).join("")}</table>`;
    // buckets
    const A = ps.filter((P) => P.dsi.v != null && P.dsi.v <= 0.66), B = ps.filter((P) => P.eur != null && P.eur > 1.15), C = ps.filter((P) => (P.eur != null && P.eur < 1.05) || P.fatigue);
    const rng = (list, fn, dp, u = "") => { const v = vals(list.map(fn)); return v.length ? (Math.min(...v) === Math.max(...v) ? `${f(v[0], dp)}${u}` : `${f(Math.min(...v), dp)}–${f(Math.max(...v), dp)}${u}`) : "–"; };
    const bucket = (t, list, txt, color) => `<div class="bk" style="border-top-color:${color}"><b>${esc(t)}</b><div class="who">${list.length ? esc(list.map(nm).join(", ")) : "Nobody right now"}</div>${list.length ? txt : ""}</div>`;
    html += sec(3, "Programming buckets");
    html += `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${bucket("Bucket A: Ballistic & velocity conversion", A, `Isometric bases of ${rng(A, (P) => P.iso, 0, " N")} with DSI ≤ 0.66. Shift the main lower-body slots toward loaded jumps (15–30% BW), band-assisted overspeed jumps and velocity lifts (&gt; 0.90 m/s) to turn force into rate of force development.`, RED)}
      ${bucket("Bucket B: Concentric starting strength", B, `EUR of ${rng(B, (P) => P.eur, 2)}: strong elastic rebound, with dead-stop squat jumps (${rng(B, (P) => P.sj, 1, '"')}) behind the CMJ. Pin squats, 2–3 s pause squats and concentric-only box or trap-bar jumps to build dead-stop impulse.`, INK)}
      ${bucket("Bucket C: Elastic stiffness & TTO reset", C, `${C.filter((P) => P.eur != null && P.eur < 1.05).length ? `EUR under 1.05 (${esc(C.filter((P) => P.eur != null && P.eur < 1.05).map(nm).join(", "))}): fast-contact plyometrics (drop jumps, hurdle hops, pogos) to unlock the stretch-shortening cycle. ` : ""}${C.filter((P) => P.fatigue).length ? `Time to takeoff up with jump height down (${esc(C.filter((P) => P.fatigue).map(nm).join(", "))}): a short volume deload before the next block.` : ""}`, GRAY)}</div>`;
    html += foot(null, `Data: Hawkin Dynamics force plates${ps.some((P) => P.hasSprint) ? " & OVR sprint timing" : ""} (${winText(win)})`);
    return html;
  }

  function groupSprint(list, label, win) {
    const ps = list.filter((P) => P.hasSprint);
    const n = ps.length, all = ps.flatMap((P) => [...P.sp.acc, ...P.sp.fly]);
    const span = all.length ? { from: min(all.map((r) => parse(r.date).getTime())), to: max(all.map((r) => parse(r.date).getTime())) } : null;
    const spanW = span ? { from: iso(new Date(span.from)), to: iso(new Date(span.to)) } : win;
    const nm = (P) => last(P.a.name);
    let html = header({
      name: `${label} — Sprint Comparison Report`,
      sub: `Athletes: ${esc(ps.map(nm).join(", ") || "none")} (n = ${n}) &nbsp;|&nbsp; Window: ${esc(winText(spanW))} &nbsp;|&nbsp; ${ps.reduce((s, P) => s + P.sp.totalReps, 0)} clean sprints`,
      badge: "OVR timing gate benchmark",
    });
    if (!n) return html + noData("No 10-yard sprints or flying 10s for these athletes in this window.") + foot(null, "Source: OVR timing gate logs");
    const acc = ps.filter((P) => P.sp.peakAccel).sort((x, y) => x.sp.peakAccel.best - y.sp.peakAccel.best);
    const fly = ps.filter((P) => P.sp.peakFly).sort((x, y) => x.sp.peakFly.best - y.sp.peakFly.best);
    const gain = ps.filter((P) => P.sp.gain != null).sort((x, y) => x.sp.gain - y.sp.gain);
    html += cards([
      { l: "#1 3yd-start acceleration", v: acc[0] ? `${f(acc[0].sp.peakAccel.best, 3)} s` : "–", s: acc[0] ? `${esc(acc[0].a.name)} (${f(acc[0].sp.peakAccel.peakMph, 2)} mph · ${md(acc[0].sp.peakAccel.date)})` : "", color: RED },
      { l: "#1 flying 10yd velocity", v: fly[0] ? `${f(fly[0].sp.peakFly.best, 3)} s` : "–", s: fly[0] ? `${esc(fly[0].a.name)} (${f(fly[0].sp.peakFly.peakMph, 2)} mph · ${md(fly[0].sp.peakFly.date)})` : "No flying 10s", color: INK },
      { l: "Largest block gain", v: gain[0] ? `${sgn(gain[0].sp.gain, 3, " s")}` : "–", s: gain[0] ? `${esc(gain[0].a.name)} (${md(gain[0].sp.firstAccel.date)} → ${md(gain[0].sp.bestMeanSession.date)} session mean)` : "Needs 2+ sessions", color: RED },
      { l: `${n}-player group means`, v: `${f(mean(acc.map((P) => P.sp.peakAccel.best)), 3)} / ${f(mean(fly.map((P) => P.sp.peakFly.best)), 3)} s`, s: `Best 3yd-start (${f(mean(acc.map((P) => P.sp.peakAccel.peakMph)), 2)}) / fly-10 (${f(mean(fly.map((P) => P.sp.peakFly.peakMph)), 2)} mph)`, color: GRAY },
    ]);
    html += sec(null, "Group velocity & acceleration comparison");
    const order = ps.slice().sort((x, y) => (x.sp.peakFly ? x.sp.peakFly.best : 9) - (y.sp.peakFly ? y.sp.peakFly.best : 9) || (x.sp.peakAccel ? x.sp.peakAccel.best : 9) - (y.sp.peakAccel ? y.sp.peakAccel.best : 9));
    html += `<div class="box two">${hbars({
      w: 380, t: "Peak zone velocity: 3yd-start vs. 10yd flying", xLabel: "Peak 10-yard zone speed (mph)", legend: [["10yd flying peak (mph)", RED], ["3yd-start peak (mph)", GRAY]],
      rows: order.slice(0, 12).map((P) => ({ label: nm(P), bars: [{ v: P.sp.peakFly ? P.sp.peakFly.peakMph : null, color: RED, text: P.sp.peakFly ? `${f(P.sp.peakFly.peakMph, 2)} (${f(P.sp.peakFly.best, 3)}s)` : "no fly-10" }, { v: P.sp.peakAccel ? P.sp.peakAccel.peakMph : null, color: GRAY, text: P.sp.peakAccel ? `${f(P.sp.peakAccel.peakMph, 2)} (${f(P.sp.peakAccel.best, 3)}s)` : "no 3yd-start" }] })),
    })}${(() => {
      const both = ps.filter((P) => P.sp.peakAccel && P.sp.peakFly);
      if (!both.length) return empty(380, 250, "Acceleration vs. top-speed matrix", "Needs athletes with both a 3yd-start and a flying 10");
      const xs = both.map((P) => P.sp.peakAccel.best), ys = both.map((P) => P.sp.peakFly.best);
      const pad = (v) => Math.max(0.01, (Math.max(...v) - Math.min(...v)) * 0.25);
      return scatter({
        w: 380, h: 250, t: "Acceleration vs. top-speed matrix", revX: true, revY: true, dpx: 2, dpy: 2,
        xr: [Math.min(...xs) - pad(xs), Math.max(...xs) + pad(xs)], yr: [Math.min(...ys) - pad(ys), Math.max(...ys) + pad(ys)], xs: mean(xs), ys: mean(ys),
        xLabel: "Best 3yd-start 10yd (s) → faster", yLabel: "Best flying 10yd (s) → faster", q: ["Top-end\nspeed", "Dual\nthreat", "Developing", "Acceleration\nfirst"],
        points: both.map((P) => ({ x: P.sp.peakAccel.best, y: P.sp.peakFly.best, label: nm(P), color: RED })),
      });
    })()}</div>`;
    // leaderboard: by the sum of the two ranks (a missing one counts last)
    const rk = (arr, P) => { const i = arr.indexOf(P); return i < 0 ? arr.length + 1 : i + 1; };
    const board = ps.slice().sort((x, y) => (rk(acc, x) + rk(fly, x)) - (rk(acc, y) + rk(fly, y)) || rk(fly, x) - rk(fly, y));
    const minSd = min(fly.map((P) => P.sp.flySd));
    const profileOf = (P) => (rk(acc, P) === 1 && rk(fly, P) === 1 ? "Dual-threat speed leader" : rk(fly, P) === 1 ? "Top-end speed leader" : rk(acc, P) === 1 ? "#1 initial acceleration" : P.sp.flySd != null && P.sp.flySd === minSd ? "High repeatability" : P.sp.gain != null && P.sp.gain <= -0.03 ? "Block responder" : P.sp.peakAccel && P.sp.peakAccel.best <= 1.36 ? "Elite acceleration" : "Developing");
    html += sec(null, "Leaderboard & progression summary");
    html += `<table class="t tight"><colgroup><col style="width:4%"><col style="width:14%"><col style="width:7%"><col style="width:13%"><col style="width:8%"><col style="width:8%"><col style="width:13%"><col style="width:12%"><col style="width:9%"><col style="width:12%"></colgroup><tr><th>Rk</th><th>Athlete</th><th class="n">Clean reps</th><th class="n">Best 3yd-start (mph)</th><th class="n">Block mean</th><th class="n">Mean gain*</th><th class="n">Best fly-10 (mph)</th><th class="n">Fly-10 mean (SD)</th><th class="n">Speed jump</th><th>Profile</th></tr>${board.map((P, i) => {
      const s = P.sp, pa = s.peakAccel, pf = s.peakFly;
      return `<tr class="${i === 0 ? "hi" : ""}"><td><b>${i + 1}</b></td><td><b>${esc(P.a.name)}</b></td><td class="n">${s.totalReps}</td><td class="n">${pa ? `${rk(acc, P) === 1 ? "<b>" : ""}${f(pa.best, 3)} s (${f(pa.peakMph, 2)})${rk(acc, P) === 1 ? "</b>" : ""}` : "–"}</td><td class="n">${s.blockMean != null ? `${f(s.blockMean, 3)} s` : "–"}</td><td class="n" style="color:${s.gain != null && s.gain < 0 ? GOOD : INK};font-weight:700">${s.gain != null ? sgn(s.gain, 3, " s") : "–"}</td><td class="n">${pf ? `${rk(fly, P) === 1 ? "<b>" : ""}${f(pf.best, 3)} s (${f(pf.peakMph, 2)})${rk(fly, P) === 1 ? "</b>" : ""}` : "–"}</td><td class="n">${s.flyMean != null ? `${f(s.flyMean, 3)} s${s.flySd != null ? ` (±${f(s.flySd, 3)})` : ""}` : "–"}</td><td class="n">${s.speedJump != null ? sgn(s.speedJump, 2, " mph") : "–"}</td><td>${esc(profileOf(P))}</td></tr>`;
    }).join("")}</table>`;
    html += `<div class="note">*Mean gain: the opening session's mean against the best session mean of the acceleration block${gain.length ? ` (${esc(gain.map((P) => `${md(P.sp.bestMeanSession.date)} for ${nm(P)}`).join("; "))})` : ""}. Speed jump: peak flying-10 speed minus peak 3yd-start speed.</div>`;
    const bl = [];
    if (acc[0] || fly[0]) bl.push(`<b>Speed leaders:</b> ${acc[0] ? `${esc(acc[0].a.name)} owns the fastest short-start burst (<b>${f(acc[0].sp.peakAccel.best, 3)} s / ${f(acc[0].sp.peakAccel.peakMph, 2)} mph</b>)` : ""}${acc[0] && fly[0] ? (acc[0] === fly[0] ? " and the top-end flying speed too" : `, while ${esc(fly[0].a.name)} leads top-end flying speed`) : fly[0] ? `${esc(fly[0].a.name)} leads top-end flying speed` : ""}${fly[0] ? ` (<b>${f(fly[0].sp.peakFly.best, 3)} s / ${f(fly[0].sp.peakFly.peakMph, 2)} mph</b>)` : ""}.`);
    if (gain.length) { const imp = gain.filter((P) => P.sp.gain < 0); bl.push(`<b>Block adaptation:</b> ${imp.length} of ${gain.length} with two or more acceleration sessions improved their session-average 3yd-start split (${rng2(imp.map((P) => P.sp.gain))}).`); }
    if (fly.length >= 2) { const rep = fly.filter((P) => P.sp.flySd != null).sort((x, y) => x.sp.flySd - y.sp.flySd)[0]; if (rep) bl.push(`<b>Repeatability:</b> ${esc(rep.a.name)} had the tightest flying-10 grouping (±${f(rep.sp.flySd, 3)} s on ${md(rep.sp.lastFly.date)}).`); }
    if (acc.length >= 2) { const sp2 = acc[acc.length - 1].sp.peakAccel.best - acc[0].sp.peakAccel.best; bl.push(`<b>Group spread:</b> ${f(sp2, 3)} s separates the fastest and slowest best 3yd-start; ${acc.filter((P) => P.sp.peakAccel.best <= 1.36).length} of ${acc.length} are in the elite tier (≤ 1.36 s).`); }
    html += sec(null, "Group sports science synthesis");
    html += `<div class="box"><ul class="bul">${bl.map((b) => `<li>${b}</li>`).join("")}</ul></div>`;
    html += foot(null, `Source: OVR timing gate logs (${winText(spanW)})`);
    return html;
    function rng2(v) { const x = vals(v); return x.length ? `${sgn(Math.max(...x), 3, " s")} to ${sgn(Math.min(...x), 3, " s")}` : ""; }
  }

  // ---- building ---------------------------------------------------------------------------------------------------------
  const TYPES = {
    individual: [
      { id: "science", name: "Sports Science Report", hint: "DSI, jump progression, benchmarks and the three training priorities" },
      { id: "snapshot", name: "Force-Plate Snapshot", hint: "One page: ISO, CMJ, DSI and 10-yd, the diagnostics table and the mRSI × EUR picture" },
      { id: "sprint", name: "Sprint Report", hint: "Each OVR session's best, mean and speed, with charts and takeaways" },
      { id: "ash", name: "ASH Test Sheet", hint: "The blank Athletic Shoulder test sheet for the force plate, with the athlete's name" },
    ],
    group: [
      { id: "group-science", name: "Sports Science Comparison", hint: "IMTP and DSI, the mRSI × EUR map, a row an athlete and the programming buckets" },
      { id: "group-sprint", name: "Sprint Comparison", hint: "Acceleration vs. flying speed and the sprint leaderboard" },
    ],
  };
  const groupOf = (a) => a.dstLocation || (a.rosterGroup === "cubs-40man" ? "Chicago Cubs" : a.rosterGroup === "hs-youth" ? "High School & Youth" : "");
  // type: one of TYPES; athletes: [athlete]; opts: { window: "season" | "8w" ..., label (a group's name), today, query
  // (the server's) }. build gives the HTML; buildFull gives { html, profiles, win, type } (the emails use the profiles).
  async function build(type, athletes, opts = {}) { return (await buildFull(type, athletes, opts)).html; }
  async function buildFull(type, athletes, opts = {}) {
    const win = windowFor(opts.window || "season", opts.today);
    const one = athletes[0];
    if (type === "ash") return { type, win, profiles: [], html: doc(`ASH test sheet${one ? ` - ${one.name}` : ""}`, `<div class="page">${ashSheet(one)}</div>`) };
    const data = await load(athletes, win.from, opts.query);
    const ps = athletes.map((a) => profile(a, data[String(a.id)], win));
    const t = [...TYPES.individual, ...TYPES.group].find((x) => x.id === type) || TYPES.individual[0];
    let body;
    if (type === "group-science") body = groupScience(ps, opts.label || "Group", win);
    else if (type === "group-sprint") body = groupSprint(ps, opts.label || "Group", win);
    else {
      const P = ps[0];
      if (!P) return { type, win, profiles: ps, html: doc(t.name, `<div class="page">${noData("Pick an athlete.")}</div>`) };
      if (type === "sprint") body = sprintReport(P, opts.label || groupOf(P.a));
      else if (!P.hasForce && type !== "sprint") body = header({ name: `${P.a.name} — ${t.name}`, sub: esc(winText(win)) }) + noData("No force-plate tests (CMJ, squat jump or IMTP) in this window. Try a longer window.") + foot(P, "Data: Hawkin Dynamics force plates");
      else body = type === "snapshot" ? snapshot(P) : sportsScience(P);
    }
    return { type, win, profiles: ps, html: doc(`${t.name}${athletes.length === 1 ? ` - ${athletes[0].name}` : opts.label ? ` - ${opts.label}` : ""}`, `<div class="page">${body}</div>`) };
  }

  // ---- the email ---------------------------------------------------------------------------------------------------------
  // a group report's own page for each athlete on it (when the athletes get the email too)
  const INDIVIDUAL_OF = { "group-science": "science", "group-sprint": "sprint" };
  // the email's few numbers (the full report is behind its link): an athlete's headline numbers, or a row an athlete
  function emailBody(r) {
    const cell = "font-family:Arial,sans-serif;font-size:13px;padding:6px 10px;border-bottom:1px solid #eee";
    const head = "font-family:Arial,sans-serif;font-size:11px;color:#888;padding:6px 10px;border-bottom:1px solid #eee;text-align:left";
    const para = (t, c) => `<p style="font-family:Arial;font-size:13px;color:${c || "#333"}">${t}</p>`;
    const table = (rows) => `<table style="border-collapse:collapse;width:100%">${rows.join("")}</table>`;
    const tr3 = ([a, b, c]) => `<tr><td style="${cell};color:#555">${esc(a)}</td><td style="${cell};font-weight:700">${esc(b)}</td><td style="${cell};color:#777">${esc(c || "")}</td></tr>`;
    const winLine = r.win ? `<p style="font-family:Arial;font-size:12px;color:#777;margin:0 0 8px">${esc(winText(r.win))}</p>` : "";
    if (r.type === "ash") return para("The blank ASH test sheet, ready to print for the force plate.");
    const ps = r.profiles || [];
    const best = (x) => (x ? `${f(x.best, 3)} s` : "–");
    if (r.type === "group-science" || r.type === "group-sprint") {
      const sprint = r.type === "group-sprint";
      const list = ps.filter((P) => (sprint ? P.hasSprint : P.hasForce));
      if (!list.length) return winLine + para(`No ${sprint ? "sprint" : "force-plate"} results for this group in this window yet.`);
      const cols = sprint ? ["Athlete", "10-yd best", "Flying 10 best", "Reps"] : ["Athlete", "CMJ (in)", "mRSI", "IMTP (N)", "DSI"];
      const rows = list.slice(0, 40).map((P) => (sprint ? [P.a.name, best(P.sp.peakAccel), best(P.sp.peakFly), f(P.sp.totalReps)] : [P.a.name, f(P.jhCur, 1), f(P.mrsiCur, 2), f(P.iso), f(P.dsi.v, 2)]));
      return winLine + para(`${list.length} athlete${list.length === 1 ? "" : "s"} with ${sprint ? "sprints" : "force-plate tests"} in this window.`)
        + table([`<tr>${cols.map((c) => `<td style="${head}">${esc(c)}</td>`).join("")}</tr>`, ...rows.map((x) => `<tr>${x.map((v, i) => `<td style="${cell}${i ? "" : ";font-weight:700"}">${esc(v)}</td>`).join("")}</tr>`)]);
    }
    const P = ps[0];
    if (!P) return "";
    if (r.type === "sprint") {
      if (!P.hasSprint) return winLine + para("No sprints in this window yet.");
      return winLine + table([
        ["10-yd best", best(P.sp.peakAccel), P.sp.peakAccel ? md(P.sp.peakAccel.date) : ""],
        ["10-yd average", P.sp.blockMean != null ? `${f(P.sp.blockMean, 3)} s` : "–", `${f(P.sp.accelReps)} reps`],
        ["Flying 10 best", best(P.sp.peakFly), P.sp.peakFly && P.sp.peakFly.peakMph != null ? `${f(P.sp.peakFly.peakMph, 1)} mph` : ""],
        ["Sessions", f(P.sp.acc.length + P.sp.fly.length), P.lastDate ? `last ${md(P.lastDate)}` : ""],
      ].map(tr3));
    }
    if (!P.hasForce) return winLine + para("No force-plate tests in this window yet.");
    const d = dsiZone(P.dsi.v), e = eurZone(P.eur), pr = priorities(P).slice(0, 3);
    return winLine + table([
      ["CMJ jump height", P.jhCur != null ? `${f(P.jhCur, 1)} in` : "–", P.jhPeak != null ? `peak ${f(P.jhPeak, 1)} in` : ""],
      ["mRSI", f(P.mrsiCur, 2), P.mrsiPeak != null ? `peak ${f(P.mrsiPeak, 2)}` : ""],
      ["IMTP peak force", P.iso != null ? `${f(P.iso)} N` : "–", P.isoPrevV != null ? `prior ${f(P.isoPrevV)} N` : ""],
      ["DSI", f(P.dsi.v, 2), d ? d.short : ""],
      ["EUR", f(P.eur, 2), e ? e.short : ""],
      ...(P.hasSprint ? [["10-yd best", best(P.sp.peakAccel), ""]] : []),
    ].map(tr3)) + `<p style="font-family:Arial;font-size:12px;color:#333;margin:10px 0 0"><b>${esc(profileLabel(P))}</b>${pr.length ? ` · Priorities: ${pr.map((x) => esc(x.short)).join(", ")}` : ""}</p>`
      + (P.fatigue ? para("Fatigue flag: time to takeoff up and jump height down in the latest session.", "#b91c1c") : "");
  }

  // ---- the Reports tab on a player's Metrics ------------------------------------------------------------------------------------
  // a report preview: an iframe as tall as the report
  function ReportFrame({ html, frameRef }) {
    const R = root.React, ref = frameRef || R.useRef(null);
    const fit = () => { const fr = ref.current; try { const d = fr.contentDocument; if (d && d.body) fr.style.height = `${Math.max(400, d.documentElement.scrollHeight + 8)}px`; } catch (e) { /* not ours */ } };
    R.useEffect(() => { const t = setTimeout(fit, 400); return () => clearTimeout(t); }, [html]);
    return R.createElement("iframe", { ref, className: "sr-frame", title: "Report", srcDoc: html, onLoad: fit });
  }
  function Panel({ athlete }) {
    const R = root.React, h = R.createElement;
    const [type, setType] = R.useState(() => { try { return localStorage.getItem("dst-sr-type") || "science"; } catch (e) { return "science"; } });
    const [win, setWin] = R.useState("season");
    const [html, setHtml] = R.useState("");
    const [busy, setBusy] = R.useState(false);
    const [err, setErr] = R.useState("");
    const frame = R.useRef(null);
    R.useEffect(() => {
      let live = true;
      setBusy(true); setErr("");
      build(type, [athlete], { window: win }).then((x) => { if (live) setHtml(x); }, (e) => { if (live) setErr((e && e.message) || "Couldn't build the report."); }).then(() => { if (live) setBusy(false); });
      return () => { live = false; };
    }, [type, win, athlete && athlete.id]);
    const pick = (id) => { setType(id); try { localStorage.setItem("dst-sr-type", id); } catch (e) { /* fine */ } };
    const cur = TYPES.individual.find((t) => t.id === type) || TYPES.individual[0];
    return h("div", { className: "panel sr-panel" },
      h("h3", { className: "sr-title" }, "Reports ", h("small", null, "built live from the force plate and OVR sprint data")),
      h("div", { className: "sr-bar no-print" },
        h("div", { className: "sr-types" }, TYPES.individual.map((t) => h("button", { key: t.id, className: `pill-tab ${type === t.id ? "active" : ""}`, title: t.hint, onClick: () => pick(t.id) }, t.name))),
        type !== "ash" && h("select", { value: win, onChange: (e) => setWin(e.target.value), "aria-label": "Window" }, WINDOWS.map((w) => h("option", { key: w.id, value: w.id }, w.name))),
        h("button", { className: "btn btn-primary sr-print", disabled: !html || busy, onClick: () => frame.current && frame.current.contentWindow.print() }, "Print / Save PDF")),
      h("p", { className: "sr-hint muted" }, busy ? "Building…" : cur.hint),
      err && h("p", { className: "ideas-error" }, err),
      html && h(ReportFrame, { html, frameRef: frame }));
  }

  const nameOf = (id) => ([...TYPES.individual, ...TYPES.group].find((t) => t.id === id) || { name: "Report" }).name;
  const api = { nameOf, TYPES, WINDOWS, windowFor, build, buildFull, emailBody, individualOf: (id) => INDIVIDUAL_OF[id] || id, load, profile, priorities, profileLabel, Panel, ReportFrame, isType: (id) => [...TYPES.individual, ...TYPES.group].some((t) => t.id === id) };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SportsReports = api;
})(typeof window !== "undefined" ? window : globalThis);
