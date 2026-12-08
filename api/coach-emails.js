// Coach emails: the Weekly Progress email and the Daily Review email, and the Email Settings page both link to.
//
// WEEKLY PROGRESS (default Friday 4 pm Central, on for every coach with a location on their coach record; Kevin gets
// every location): for each active athlete at the coach's locations, this week's heaviest weight on each lift against
// the weeks before, sessions logged, CMJ jump trend (best each week), bullpens, and, at the top, every program that
// runs out this week (Monday to Sunday) with what's next in its lane, so programs can be updated for next week.
//
// DAILY REVIEW (default off; on for Kevin at 4 pm, pro groups only): who logged what that day. Each lift against the
// same session the weeks before, speed / KPI / force plate results against recent ones, throwing (throws logged,
// velocity log), bullpens (velo against the last bullpen, whether video was taken, links to the report and video).
// A 7 am send covers the day before. Not sent on a day nobody logged anything.
//
// EMAIL SETTINGS: each email has a "Email settings" button: a signed link (CRON_SECRET, a year) to a page where the
// coach picks which emails they get (these two, the program-complete email and the Sunday roster email), the day and
// time, the locations and groups, what's in them and how many weeks back they compare. Saved in app_meta
// "coachEmailPrefs" ({ email: prefs }); program-complete-email.js and weekly-roster-email.js read it too.
//
// Vercel Cron (vercel.json) calls ?action=cron at 12, 13, 21, 22, 0 and 1 UTC: 7 am, 4 pm and 7 pm Central on both
// sides of daylight saving time. Each run sends what's due at that Central hour; app_meta "coachEmailSent" keeps what
// went out so nothing goes twice.
// A signed-in coach can call ?action=preview&kind=weekly|daily&as=<email>[&date=YYYY-MM-DD] for the HTML (no send).

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const APP_BASE_URL = "https://probaseballdashboard.vercel.app";
const SEND_AS_EMAIL = "kevin@dynamicsportstraining.com";
const KEVIN = "kevin@dynamicsportstraining.com";
const EXCLUDED = ["test@test.com"];
const PR = require("../program_results.js");
const crypto = require("crypto");

const LOCATIONS = ["DST North", "DST West", "DST South", "DST Arizona", "DST Remote Training"];
const NO_LOCATION = "none";
const GROUPS = [
  { id: "pro", label: "Pro (DST)", test: (a) => !a.rosterGroup },
  { id: "cubs", label: "Cubs 40-man", test: (a) => a.rosterGroup === "cubs-40man" },
  { id: "hs", label: "HS / Youth", test: (a) => a.rosterGroup === "hs-youth" },
];
const HOURS = [{ h: 7, label: "7:00 am" }, { h: 16, label: "4:00 pm" }, { h: 19, label: "7:00 pm" }];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_NAMES = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
const SHOW = [
  ["ending", "Programs running out", "Weekly: programs that end this week and what's next in their lane"],
  ["lifts", "Lifts", "Heaviest weight on each lift against the weeks before (weekly) or the same session the weeks before (daily)"],
  ["compliance", "Sessions logged", "Weekly: sessions logged this week out of those in the program"],
  ["jumps", "Jumps & force plate", "CMJ jump height and relative peak power trend"],
  ["speed", "Speed & KPIs", "Daily: sprint times and Group Testing results against recent ones"],
  ["throwing", "Throwing & bullpens", "Bullpens (velo, video, links), the velocity log and throws logged"],
  ["appSeen", "App opens", "Daily: who opened their app that day, and who on a program didn't. Weekly: how many days each athlete opened it"],
];

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}
const enc = encodeURIComponent;
const sbHeaders = (key, extra) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra });
// every row of a query, a page at a time; a page that fails is tried twice more (a send time only comes once a day)
async function sbAll(key, table, query) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let res = null, err = "";
    for (let tries = 0; tries < 3; tries++) {
      try {
        res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: sbHeaders(key, { Range: `${from}-${from + 999}`, "Range-Unit": "items" }) });
        if (res.ok) break;
        err = `HTTP ${res.status} ${await res.text()}`;
      } catch (e) {
        err = e.message || String(e);
      }
      res = null;
      await new Promise((r) => setTimeout(r, 800 * (tries + 1)));
    }
    if (!res) throw new Error(`Supabase select ${table} failed: ${err}`);
    const rows = (await res.json()) || [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
async function sbUpsert(key, table, rows) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, { method: "POST", headers: sbHeaders(key, { Prefer: "resolution=merge-duplicates,return=minimal" }), body: JSON.stringify(rows) });
  if (!res.ok) throw new Error(`Supabase upsert ${table} failed: HTTP ${res.status} ${await res.text()}`);
}
async function metaGet(key, name) {
  const rows = await sbAll(key, "app_meta", `key=eq.${enc(name)}&select=value`);
  const v = rows[0] && rows[0].value;
  return v && typeof v === "object" ? v : {};
}

// ---- dates (Central) -----------------------------------------------------------------------------------------
function nowCentral(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), weekday: get("weekday") };
}
const centralDate = (iso) => nowCentral(new Date(iso)).date;
const addDays = PR.addDays;
const parseDay = (s) => new Date(`${s}T12:00:00Z`);
const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);
const weekdayOf = (s) => DAYS[(parseDay(s).getUTCDay() + 6) % 7];
const mondayOf = (s) => addDays(s, -((parseDay(s).getUTCDay() + 6) % 7));
const fmtDay = (s) => parseDay(s).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtLong = (s) => parseDay(s).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

// ---- signed links ------------------------------------------------------------------------------------------
const b64u = (s) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const sign = (payload) => crypto.createHmac("sha256", requireEnv("CRON_SECRET")).update(`coach-emails:${payload}`).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function tokenFor(email) {
  const payload = b64u(JSON.stringify({ e: String(email).toLowerCase(), x: Date.now() + 365 * 864e5 }));
  return `${payload}.${sign(payload)}`;
}
function readToken(token) {
  const [payload, sig] = String(token || "").split(".");
  if (!payload || !sig) return null;
  const want = sign(payload);
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try { const t = JSON.parse(unb64u(payload)); return t && t.e && t.x > Date.now() ? t.e : null; } catch (e) { return null; }
}
const settingsUrl = (email) => `${APP_BASE_URL}/api/coach-emails?t=${tokenFor(email)}`;

// ---- settings --------------------------------------------------------------------------------------------------
function defaults(email, coachLocs) {
  const kevin = email === KEVIN;
  return {
    weekly: { on: true, day: "Fri", hour: 16, groups: kevin ? ["pro", "cubs", "hs"] : ["pro", "hs"] },
    daily: { on: kevin, hour: 16, weekends: false, groups: kevin ? ["pro", "cubs"] : ["pro", "hs"] },
    programComplete: true,
    weeklyRoster: true,
    locations: kevin ? [...LOCATIONS, NO_LOCATION] : (coachLocs || []).filter((l) => LOCATIONS.includes(l)),
    show: Object.fromEntries(SHOW.map(([k]) => [k, true])),
    lookback: 2,
    jumpWeeks: 4,
  };
}
function prefsFor(email, stored, coachLocs) {
  const d = defaults(email, coachLocs), s = (stored && stored[email]) || {};
  return { ...d, ...s, weekly: { ...d.weekly, ...(s.weekly || {}) }, daily: { ...d.daily, ...(s.daily || {}) }, show: { ...d.show, ...(s.show || {}) }, saved: !!stored && !!stored[email] };
}
// every coach record's login email and locations
function coachRecords(athleteRows) {
  const map = new Map();
  athleteRows.forEach((r) => {
    const a = r.data || {};
    if (a.rosterGroup !== "coaches" || !a.coachEmail) return;
    const email = String(a.coachEmail).toLowerCase();
    if (EXCLUDED.includes(email)) return;
    map.set(email, { email, name: a.name || email, locs: Array.isArray(a.coachLocations) ? a.coachLocations.filter(Boolean) : [] });
  });
  return map;
}

// ---- the data, loaded once a run --------------------------------------------------------------------------------
const liftName = (e) => String((e && e.name) || "").trim().toLowerCase().replace(/\s+/g, " ");
const groupsOf = (e) => (Array.isArray(e.groups) && e.groups.length ? e.groups : [{ sets: e.sets, reps: e.reps, intensity: e.intensity }]);
const leadInt = (v) => { const m = /^\s*(\d+)/.exec(String(v == null ? "" : v)); return m ? Number(m[1]) : null; };
const num = (v) => { const x = typeof v === "number" ? v : parseFloat(v); return Number.isFinite(x) ? x : null; };
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const isCmj = (t) => { const ty = String(t.testType || "").trim().toLowerCase(); return !ty || ty === "countermovement jump" || ty === "cmj"; };

async function loadData(key, today) {
  const since = addDays(today, -120);
  const [athleteRows, planRows, programRows, forceRows, kpiRows, penRows] = await Promise.all([
    sbAll(key, "athletes", "select=id,data"),
    sbAll(key, "periodization", "select=athlete_id,data"),
    sbAll(key, "programs", "select=id,data"),
    sbAll(key, "force_tests", `select=athlete_id,date:data->>date,testType:data->>testType,jumpHeight:data->jumpHeight,relativePeakPower:data->relativePeakPower&data->>date=gte.${since}`),
    sbAll(key, "kpi_entries", `select=athlete_id,data&data->>date=gte.${since}`),
    sbAll(key, "assessments", `select=id,athlete_id,date:data->>date,summary:data->summary,made:data->video->made,files:data->video->files,reportName:data->>reportName,sessionType:data->>sessionType&data->>kind=eq.bullpen&data->>date=gte.${since}`),
  ]);
  const programs = programRows.map((r) => ({ ...r.data, id: r.id }));
  const programById = new Map(programs.map((p) => [p.id, p]));
  const plans = new Map(planRows.filter((r) => r.data && r.data.startDate).map((r) => [String(r.athlete_id), r.data]));
  const athletes = athleteRows.map((r) => ({ ...(r.data || {}), id: String((r.data && r.data.id) || r.id) }))
    .filter((a) => a.rosterGroup !== "coaches" && (!a.status || a.status === "active"));
  // the logs of every program on a block from 5 weeks back to 2 ahead (this week's, last weeks', the ones before them)
  const pids = new Set();
  plans.forEach((plan) => (plan.blocks || []).forEach((b) => {
    if (!b.programId) return;
    const { from, to } = PR.blockDates(plan, b);
    if (to >= addDays(today, -42) && from <= addDays(today, 14)) pids.add(String(b.programId));
  }));
  const ids = [...pids];
  const logRows = [];
  for (let i = 0; i < ids.length; i += 25) {
    const chunk = ids.slice(i, i + 25).map((id) => `"${String(id).replace(/"/g, "")}"`).join(",");
    logRows.push(...(await sbAll(key, "athlete_logs", `select=athlete_id,program_id,key,value,updated_at&program_id=in.(${enc(chunk)})&value=neq.`)));
  }
  logRows.push(...(await sbAll(key, "athlete_logs", `select=athlete_id,program_id,key,value,updated_at&program_id=eq.velocity-log&key=gte.${addDays(today, -90)}&value=neq.`)));
  // app opens (api/app-seen.js): seen[aid][date] = { first, last, n }, the last two weeks
  const seen = {};
  (await sbAll(key, "athlete_logs", `select=athlete_id,key,value&program_id=eq.app-seen&key=gte.${addDays(today, -14)}`)).forEach((r) => {
    const [first, last, n] = String(r.value || "").split(" ");
    (seen[String(r.athlete_id)] = seen[String(r.athlete_id)] || {})[r.key] = { first, last, n: parseInt(n, 10) || 1 };
  });
  // logs[aid][pid] = { key: value }; when[aid][pid][key] = the Central date it was last written
  const logs = {}, when = {};
  logRows.forEach((r) => {
    const a = String(r.athlete_id), p = String(r.program_id);
    ((logs[a] = logs[a] || {})[p] = logs[a][p] || {})[r.key] = r.value;
    ((when[a] = when[a] || {})[p] = when[a][p] || {})[r.key] = r.updated_at ? centralDate(r.updated_at) : "";
  });
  const logOf = (aid, pid) => {
    const plan = plans.get(String(aid));
    return { ...(((plan && plan.programLog) || {})[pid] || {}), ...((logs[String(aid)] || {})[pid] || {}) };
  };
  const by = (rows) => { const m = {}; rows.forEach((r) => { (m[String(r.athlete_id)] = m[String(r.athlete_id)] || []).push(r); }); return m; };
  const force = by(forceRows.filter(isCmj).map((t) => ({ ...t, jumpHeight: num(t.jumpHeight), relativePeakPower: num(t.relativePeakPower) })).filter((t) => t.date));
  const kpis = by(kpiRows.filter((r) => r.data && r.data.date).map((r) => ({ athlete_id: r.athlete_id, ...r.data })));
  const pens = by(penRows.filter((r) => r.date));
  return { athletes, plans, programs, programById, logs, when, logOf, force, kpis, pens, seen };
}

// what kind of program a block runs
const TYPE_LABEL = { strength: "Strength", speed: "Speed", armcare: "Arm care", throwing: "Throwing", reed: "Re-ed", other: "Program" };
function typeOf(program, programs, athleteName) {
  if (!program) return "other";
  const t = PR.templateOf(program, programs, athleteName) || program;
  const k = PR.kindOf(t);
  if (k) return k;
  const text = `${t.folder || ""} ${t.layout || ""} ${t.name || ""} ${(Array.isArray(t.tags) ? t.tags : []).join(" ")}`.toLowerCase();
  if (/throw/.test(text)) return "throwing";
  if (/re-?ed|re-?education|reed/.test(text)) return "reed";
  return "other";
}

// the heaviest weight logged on an exercise (the group's weight, or any set's when each set has its own), and its
// BM / TF set's reps
function exTop(log, e) {
  let w = null, bm = null;
  groupsOf(e).forEach((g, gi) => {
    const vals = [log[`${e.id}|${gi}`]];
    for (let n = 1; n <= 12; n++) vals.push(log[`${e.id}|${gi}|s|${n}`]);
    vals.forEach((v) => { const x = parseFloat(v); if (x > 0 && (w == null || x > w)) w = x; });
    const fail = /\b(BM|TF)\b/i.exec(String((g && g.reps) || "")), r = leadInt(log[`${e.id}|${gi}|r`]);
    if (fail && r) bm = { tag: fail[1].toUpperCase(), r };
  });
  return w == null && !bm ? null : { w, bm };
}
// each lift's heaviest weight in a program week (or one session of it): Map name -> { name, w, bm }
function tops(program, log, pw, si) {
  const out = new Map(), wk = ((program && program.weeks) || [])[pw];
  if (!wk) return out;
  (wk.sessions || []).forEach((s, i) => {
    if (si != null && i !== si) return;
    (s.exercises || []).forEach((e) => {
      const name = liftName(e);
      if (!name) return;
      const t = exTop(log, e);
      if (!t) return;
      const was = out.get(name);
      if (!was || (t.w || 0) > (was.w || 0)) out.set(name, { name: e.name.trim(), ...t });
    });
  });
  return out;
}
// the block a program week came from j weeks before block week k: this block's earlier weeks, then the block before it
// in the same lane (when it ran right up to this one)
function weekBack(D, aid, plan, block, k, j) {
  const want = k - j;
  if (want >= 0) {
    const p = D.programById.get(String(block.programId));
    const W = ((p && p.weeks) || []).length;
    return W ? { program: p, log: D.logOf(aid, String(block.programId)), pw: want % W, k: want } : null;
  }
  const { from } = PR.blockDates(plan, block);
  const prev = (plan.blocks || []).filter((b) => b !== block && b.programId && b.lane === block.lane)
    .map((b) => ({ b, d: PR.blockDates(plan, b) }))
    .filter((x) => x.d.to < from && x.d.to >= addDays(from, -10))
    .sort((a, b) => b.d.to.localeCompare(a.d.to))[0];
  if (!prev) return null;
  const idx = (prev.b.len || 1) + want;
  const p = D.programById.get(String(prev.b.programId));
  const W = ((p && p.weeks) || []).length;
  return idx >= 0 && W ? { program: p, log: D.logOf(aid, String(prev.b.programId)), pw: idx % W, k: idx } : null;
}
const blockWeek = (plan, b, date) => {
  const { from, to } = PR.blockDates(plan, b);
  return date < from || date > to ? null : Math.floor(daysBetween(from, date) / 7);
};

// who's in an email: active athletes at the locations picked, in the groups picked
function inScope(D, prefs, groups) {
  const locs = new Set(prefs.locations || []);
  const tests = GROUPS.filter((g) => (groups || []).includes(g.id)).map((g) => g.test);
  return D.athletes.filter((a) => {
    const loc = LOCATIONS.includes(a.dstLocation) ? a.dstLocation : NO_LOCATION;
    return locs.has(loc) && tests.some((t) => t(a));
  }).sort((a, b) => lastName(a.name).localeCompare(lastName(b.name)) || String(a.name).localeCompare(String(b.name)));
}
const lastName = (n) => { const p = String(n || "").trim().split(/\s+/); return (p[p.length - 1] || "").toLowerCase(); };
const locOf = (a) => (LOCATIONS.includes(a.dstLocation) ? a.dstLocation : "No location set");

// ---- HTML pieces -------------------------------------------------------------------------------------------------
function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// Styles are classes in the email's <style> (CSS below), not inline on every cell: a weekly email for every location
// is long, and Gmail cuts an email off past about 100 KB.
const F = "font-family:Arial,Helvetica,sans-serif;";
const CSS = `body,td,th,div,span,a{font-family:Arial,Helvetica,sans-serif}
.t{width:100%;border-collapse:collapse;margin:4px 0 8px}.t td{font-size:13px;color:#1a1a1a;padding:4px 7px;border-bottom:1px solid #eee;vertical-align:top}
.t th{font-size:11px;color:#777;text-align:left;padding:4px 7px;border-bottom:1px solid #ddd;text-transform:uppercase;letter-spacing:.04em;font-weight:700}
.d{color:#999}.s{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#a52a34;margin:10px 0 2px}
.c{border:1px solid #e6e6e6;border-radius:8px;padding:9px 12px;margin:8px 0}.n{color:#1a1a1a;text-decoration:none;font-weight:700;font-size:15px}
.x{font-size:12px;color:#777}.m{font-size:11px;color:#888}.g{color:#1e7b34;font-weight:700}.b{color:#b3261e;font-weight:700}.f{font-size:11px;color:#9b1c1c}`;
const GOOD = "#1e7b34", BAD = "#b3261e", DIM = "#999";
const table = (head, rows) => `<table class="t" role="presentation" cellpadding="0" cellspacing="0">${head ? `<tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>` : ""}${rows.join("")}</table>`;
const tr = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
const dim = (s) => `<span class="d">${s}</span>`;
const sub = (s) => `<div class="s">${s}</div>`;
// a change, coloured: up is good unless lower is better
function delta(now, was, { unit = "", dp = 1, lowerBetter = false, pct = false } = {}) {
  if (now == null || was == null || !Number.isFinite(now) || !Number.isFinite(was)) return "";
  const d = now - was;
  if (Math.abs(d) < 1e-9) return dim("±0");
  const good = lowerBetter ? d < 0 : d > 0;
  const text = pct && was ? `${d > 0 ? "+" : ""}${((d / was) * 100).toFixed(1)}%` : `${d > 0 ? "+" : ""}${d.toFixed(dp)}${unit ? ` ${unit}` : ""}`;
  return `<span class="${good ? "g" : "b"}">${text}</span>`;
}
const fmtW = (t) => (!t ? dim("–") : `${t.w != null ? r1(t.w) : "BW"}${t.bm ? ` <span class="f">${t.bm.tag}×${t.bm.r}</span>` : ""}`);
const profileUrl = (a, tab) => `${APP_BASE_URL}/?athlete=${enc(a.id)}${tab ? `&tab=${enc(tab)}` : ""}`;
const nameLink = (a, tab) => `<a class="n" href="${profileUrl(a, tab)}">${escapeHtml(a.name)}</a>`;
const button = (href, label, primary) => `<a href="${href}" style="display:inline-block;${primary ? "background:#a52a34;color:#fff;" : "background:#fff;color:#a52a34;border:2px solid #a52a34;"}${F}font-size:14px;font-weight:700;text-decoration:none;padding:${primary ? "11px 20px" : "9px 18px"};border-radius:6px;margin:0 8px 8px 0;">${label}</a>`;
function shell({ kicker, title, subtitle, body, email, web }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head>
<body style="margin:0;padding:0;background:#f2f2f2;">
${email && web ? `<div style="${F}font-size:12px;color:#777;text-align:center;padding:10px 0 0;">Long email? <a href="${APP_BASE_URL}/api/coach-emails?t=${tokenFor(email)}&preview=${web}" style="color:#a52a34;">View it in your browser</a></div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2f2;padding:24px 0;"><tr><td align="center">
<table role="presentation" width="680" cellpadding="0" cellspacing="0" style="max-width:680px;width:100%;background:#fff;border-radius:10px;overflow:hidden;">
<tr><td style="background:#1a1a1a;padding:20px 26px;border-bottom:4px solid #a52a34;">
<div style="${F}font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#d9d9d9;">${kicker}</div>
<div style="${F}font-size:22px;font-weight:800;color:#fff;margin-top:6px;">${title}</div>
<div style="${F}font-size:13px;color:#bdbdbd;margin-top:4px;">${subtitle}</div>
</td></tr>
${body}
<tr><td style="padding:18px 26px 24px;border-top:1px solid #eee;">
${button(APP_BASE_URL, "Open the dashboard", true)}${email ? button(settingsUrl(email), "Email settings") : ""}
<div style="${F}font-size:12px;color:#888;margin-top:10px;">Email settings: pick which emails you get, the day and time, the locations and groups, and what's in them. The link is yours; it works for a year from this email.</div>
</td></tr></table></td></tr></table></body></html>`;
}
const section = (title, inner) => `<tr><td style="padding:16px 26px 4px;"><div style="${F}font-size:14px;font-weight:800;color:#1a1a1a;border-bottom:2px solid #a52a34;padding-bottom:4px;margin-bottom:6px;">${title}</div>${inner}</td></tr>`;
const athleteCard = (a, inner, extra) => `<div class="c">${nameLink(a, "plan")}${extra ? ` <span class="x">${extra}</span>` : ""}${inner}</div>`;

// ---- jumps: best CMJ each week, oldest to this week -----------------------------------------------------------
function jumpTrend(D, a, endDate, weeks) {
  const tests = D.force[String(a.id)] || [];
  if (!tests.length) return null;
  const cols = [];
  for (let i = weeks; i >= 0; i--) {
    const hi = addDays(endDate, -7 * i), lo = addDays(hi, -6);
    const ts = tests.filter((t) => t.date >= lo && t.date <= hi);
    const best = (f) => { const v = ts.map(f).filter((x) => x != null && x > 0); return v.length ? Math.max(...v) : null; };
    cols.push({ lo, hi, n: ts.length, jh: best((t) => t.jumpHeight), rpp: best((t) => t.relativePeakPower) });
  }
  if (!cols.slice(-2).some((c) => c.n)) return null; // a test this week or last
  return cols;
}
function jumpTable(cols) {
  // the change: the latest week with a jump against the average of the weeks before it
  const row = (label, f, unit, dp) => {
    let li = cols.length - 1;
    while (li >= 0 && f(cols[li]) == null) li--;
    const v = cols.slice(0, Math.max(0, li)).map(f).filter((x) => x != null);
    const avg = v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
    return tr([label, ...cols.map((c) => (f(c) == null ? dim("–") : (dp ? f(c).toFixed(dp) : r1(f(c))))), li >= 0 ? delta(f(cols[li]), avg, { unit, dp }) : ""]);
  };
  return table(["CMJ", ...cols.map((c, i) => (i === cols.length - 1 ? "This wk" : fmtDay(c.lo))), "Latest vs avg before"], [row("Jump height (in)", (c) => c.jh, "in", 1), row("Rel. peak power (W/kg)", (c) => c.rpp, "", 1)]);
}

// ---- WEEKLY PROGRESS ---------------------------------------------------------------------------------------------
function buildWeekly(D, prefs, email, today) {
  const mon = mondayOf(today), sun = addDays(mon, 6), look = Math.max(1, Math.min(3, Number(prefs.lookback) || 2));
  const people = inScope(D, prefs, prefs.weekly.groups);
  const ending = [];
  const cards = [];
  people.forEach((a) => {
    const aid = String(a.id), plan = D.plans.get(aid);
    const parts = [];
    let chips = [];
    if (plan) {
      const lanes = new Map((plan.lanes || []).map((l) => [l.id, l.name]));
      (plan.blocks || []).forEach((b) => {
        const { from, to } = PR.blockDates(plan, b);
        const program = b.programId ? D.programById.get(String(b.programId)) : null;
        const type = program ? typeOf(program, D.programs, a.name) : null;
        // a program running out this week, and what's next in its lane
        if (prefs.show.ending && (b.programId || b.label) && to >= mon && to <= sun) {
          const next = (plan.blocks || []).filter((x) => x !== b && x.lane === b.lane).map((x) => ({ x, d: PR.blockDates(plan, x) }))
            .filter((n) => n.d.from > to && n.d.from <= addDays(to, 7)).sort((p, q) => p.d.from.localeCompare(q.d.from))[0];
          const nextProgram = next && next.x.programId ? D.programById.get(String(next.x.programId)) : null;
          ending.push({ a, lane: lanes.get(b.lane) || (type ? TYPE_LABEL[type] : ""), name: (program && program.name) || b.label || "Block", type, to, next: next ? { name: (nextProgram && nextProgram.name) || next.x.label || "Block", from: next.d.from, hasProgram: !!nextProgram } : null });
        }
        const k = blockWeek(plan, b, today);
        if (k == null || !program) return;
        const W = (program.weeks || []).length;
        if (!W) return;
        const log = D.logOf(aid, String(b.programId)), pw = k % W;
        // sessions logged this week
        if (prefs.show.compliance) {
          if (program.daily) {
            const days = new Set(Object.keys(log).map((x) => (/^(\d{8})~/.exec(x) || [])[1]).filter(Boolean).map((t) => `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`).filter((d) => d >= mon && d <= today));
            chips.push(`${TYPE_LABEL[type]} ${days.size}/${daysBetween(mon, today) + 1} days`);
          } else {
            const sessions = ((program.weeks[pw] || {}).sessions || []).map((s, si) => ({ s, si })).filter(({ s }) => (s.exercises || []).some((e) => String(e.name || "").trim()));
            const done = sessions.filter(({ s, si }) => log[`session-${k}-${si}|0`] === "done" || (s.exercises || []).some((e) => Object.keys(log).some((key) => key.startsWith(`${e.id}|`)))).length;
            if (sessions.length) chips.push(`${TYPE_LABEL[type]} ${done}/${sessions.length}`);
          }
        }
        // lifts: this week's heaviest against the weeks before
        if (prefs.show.lifts && type === "strength" && !program.daily) {
          const now = tops(program, log, pw);
          const back = [];
          for (let j = look; j >= 1; j--) { const w = weekBack(D, aid, plan, b, k, j); back.push(w ? tops(w.program, w.log, w.pw) : new Map()); }
          const rows = [...now.values()].filter((t) => t.w != null || t.bm).sort((p, q) => (q.w || 0) - (p.w || 0)).slice(0, 8).map((t) => {
            const key = liftName(t), prev = back[back.length - 1].get(key);
            return tr([escapeHtml(t.name), ...back.map((m) => fmtW(m.get(key))), `<b>${fmtW(t)}</b>`, prev && prev.w != null && t.w != null ? delta(t.w, prev.w, { unit: "lb", dp: 0 }) : prev && prev.bm && t.bm ? delta(t.bm.r, prev.bm.r, { unit: "reps", dp: 0 }) : dim("new")]);
          });
          if (rows.length) parts.push(sub(`${escapeHtml(program.name)} · week ${k + 1} of ${b.len || 1}`) + table(["Lift", ...back.map((_, i) => `${look - i} wk ago`), "This wk", "Change"], rows));
        }
      });
    }
    if (prefs.show.jumps) {
      const cols = jumpTrend(D, a, today, Math.max(2, Math.min(8, Number(prefs.jumpWeeks) || 4)));
      if (cols) parts.push(sub("Jumps (best each week)") + jumpTable(cols));
    }
    if (prefs.show.throwing) {
      const pens = (D.pens[String(a.id)] || []).filter((p) => p.date >= mon && p.date <= today);
      if (pens.length) parts.push(sub("Bullpens this week") + pens.map((p) => penLine(D, a, p)).join(""));
    }
    if (parts.length || chips.length) cards.push({ a, html: athleteCard(a, parts.join(""), chips.length ? `· ${chips.join(" · ")}` : "") });
  });
  // the email
  const blocks = [];
  if (prefs.show.ending) {
    ending.sort((p, q) => p.to.localeCompare(q.to) || lastName(p.a.name).localeCompare(lastName(q.a.name)));
    blocks.push(section(`Programs running out this week (${ending.length})`, ending.length
      ? table(["Athlete", "Program", "Ends", "Next in that lane"], ending.map((e) => tr([`${nameLink(e.a, "plan")}<div class="m">${escapeHtml(locOf(e.a))}</div>`, `${escapeHtml(e.name)}<div class="m">${escapeHtml(e.lane || "")}</div>`, fmtDay(e.to).replace(" ", "&nbsp;"), e.next ? `${escapeHtml(e.next.name)}<div class="m">from ${fmtDay(e.next.from)}${e.next.hasProgram ? "" : " · no program on it yet"}</div>` : `<b style="color:${BAD}">Nothing scheduled</b>`])))
      : `<div style="${F}font-size:13px;color:#777">No programs end this week.</div>`));
  }
  if (prefs.show.appSeen) blocks.push(appSeenWeek(D, people, mon, today));
  const byLoc = new Map();
  cards.forEach((c) => { const l = locOf(c.a); if (!byLoc.has(l)) byLoc.set(l, []); byLoc.get(l).push(c.html); });
  [...byLoc.keys()].sort((p, q) => LOCATIONS.concat("No location set").indexOf(p) - LOCATIONS.concat("No location set").indexOf(q)).forEach((l) => blocks.push(section(`${escapeHtml(l)} (${byLoc.get(l).length})`, byLoc.get(l).join(""))));
  if (!cards.length) blocks.push(section("Athletes", `<div style="${F}font-size:13px;color:#777">Nothing logged or tested this week for the athletes in your settings.</div>`));
  const locText = (prefs.locations || []).map((l) => (l === NO_LOCATION ? "no location" : l.replace(/^DST /, ""))).join(", ");
  return {
    subject: `Weekly Progress — week of ${fmtDay(mon)}${ending.filter((e) => !e.next).length ? ` · ${ending.filter((e) => !e.next).length} program${ending.filter((e) => !e.next).length === 1 ? "" : "s"} need a next block` : ""}`,
    html: shell({ kicker: "Weekly progress", title: `Week of ${fmtDay(mon)} – ${fmtDay(sun)}`, subtitle: `${escapeHtml(locText)} · ${people.length} active athlete${people.length === 1 ? "" : "s"} · lifts against the ${look} week${look === 1 ? "" : "s"} before`, body: blocks.join(""), email, web: `weekly&day=${today}` }),
    count: cards.length + ending.length,
  };
}

// one bullpen: pitches, each type's velo against the last bullpen, video and links
function penLine(D, a, p) {
  const sum = Array.isArray(p.summary) ? p.summary : [];
  const prev = (D.pens[String(a.id)] || []).filter((x) => x.date < p.date).sort((x, y) => y.date.localeCompare(x.date))[0];
  const prevSum = prev && Array.isArray(prev.summary) ? prev.summary : [];
  const pitches = sum.reduce((n, s) => n + (Number(s.qty) || 0), 0);
  const made = Array.isArray(p.made) ? p.made.filter((v) => v && v.link) : [], files = Array.isArray(p.files) ? p.files.filter((v) => v && v.link) : [];
  const vids = made.length ? made : files;
  const rows = sum.filter((s) => num(s.speedAvg) != null).map((s) => {
    const was = prevSum.find((x) => x.type === s.type);
    return tr([escapeHtml(s.type), `${Number(s.qty) || ""}`, `${r1(num(s.speedAvg))} / ${r1(num(s.speedMax))}`, was && num(was.speedAvg) != null ? `${delta(num(s.speedAvg), num(was.speedAvg), { unit: "mph" })} <span class="m">vs ${fmtDay(prev.date)}</span>` : dim("–"), s.spinAvg ? `${Math.round(s.spinAvg)}` : dim("–")]);
  });
  const links = [`<a href="${profileUrl(a, "bullpens")}" style="color:#a52a34;font-weight:700;">Bullpen report</a>`, ...vids.slice(0, 3).map((v, i) => `<a href="${escapeHtml(v.link)}" style="color:#a52a34;">Video${vids.length > 1 ? ` ${i + 1}` : ""}</a>`)];
  return `<div style="${F}font-size:13px;margin:4px 0 2px;"><b>${fmtDay(p.date)}</b> · ${pitches || "?"} pitches${p.sessionType ? ` · ${escapeHtml(p.sessionType)}` : ""} · ${vids.length ? `<span style="color:${GOOD}">✓ video</span>` : `<span style="color:${BAD}">no video</span>`} · ${links.join(" · ")}</div>`
    + (rows.length ? table(["Pitch", "#", "Velo avg / max", "Avg vs last pen", "Spin"], rows) : "");
}

// ---- app opens (api/app-seen.js) ----------------------------------------------------------------------------------
// counted when an athlete opens the app on their own link; not in Coach Mode or a browser signed in to the dashboard
const clock = (hhmm) => { const [h, m] = String(hhmm || "").split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? `${h % 12 || 12}:${String(m).padStart(2, "0")}${h < 12 ? "a" : "p"}` : ""; };
const SEEN_NOTE = `<div style="${F}font-size:11px;color:#999;margin-top:4px">Opens of the athlete's own app link, Central time. Counted from Dec 8, 2026.</div>`;
const byLast = (p, q) => lastName(p.name).localeCompare(lastName(q.name));
function appSeenDay(D, people, day) {
  const opened = people.filter((a) => (D.seen[String(a.id)] || {})[day]).map((a) => ({ a, s: D.seen[String(a.id)][day] })).sort((p, q) => String(p.s.first).localeCompare(String(q.s.first)));
  const missed = people.filter((a) => {
    if ((D.seen[String(a.id)] || {})[day]) return false;
    const plan = D.plans.get(String(a.id));
    return plan && (plan.blocks || []).some((b) => b.programId && blockWeek(plan, b, day) != null);
  }).sort(byLast);
  const list = opened.map(({ a, s }) => `${escapeHtml(a.name)} <span class="m">${clock(s.first)}${s.n > 1 ? ` to ${clock(s.last)}, ${s.n} times` : ""}</span>`).join(" · ");
  return section(`App opens (${opened.length})`, `<div style="${F}font-size:13px;color:#333;line-height:1.7">${opened.length ? list : "Nobody opened their app."}</div>`
    + (missed.length ? `<div style="${F}font-size:13px;color:#555;line-height:1.6;margin-top:6px"><b>On a program, didn't open it (${missed.length}):</b> ${missed.map((a) => escapeHtml(a.name)).join(", ")}</div>` : "") + SEEN_NOTE);
}
function appSeenWeek(D, people, mon, today) {
  const so = Math.min(7, daysBetween(mon, today) + 1), byN = new Map();
  people.forEach((a) => {
    const n = Object.keys(D.seen[String(a.id)] || {}).filter((d) => d >= mon && d <= today).length;
    if (!byN.has(n)) byN.set(n, []);
    byN.get(n).push(a);
  });
  const rows = [...byN.keys()].sort((p, q) => q - p).map((n) => `<div style="${F}font-size:13px;color:#333;line-height:1.6;margin:3px 0"><b>${n ? `${n} of ${so} day${so === 1 ? "" : "s"}` : "Not this week"}</b> <span class="m">(${byN.get(n).length})</span> ${byN.get(n).sort(byLast).map((a) => escapeHtml(a.name)).join(", ")}</div>`);
  return section("App opens this week", rows.join("") + SEEN_NOTE);
}

// ---- DAILY REVIEW ------------------------------------------------------------------------------------------------
function buildDaily(D, prefs, email, day) {
  const look = Math.max(1, Math.min(3, Number(prefs.lookback) || 2));
  const people = inScope(D, prefs, prefs.daily.groups);
  const cards = [], quiet = [];
  let nLift = 0, nTest = 0, nThrow = 0;
  people.forEach((a) => {
    const aid = String(a.id), plan = D.plans.get(aid);
    const parts = [], chips = [];
    // programs written in that day
    const myWhen = D.when[aid] || {};
    Object.keys(myWhen).forEach((pid) => {
      if (pid === "velocity-log") return;
      const keysToday = Object.keys(myWhen[pid]).filter((k) => myWhen[pid][k] === day);
      if (!keysToday.length) return;
      const program = D.programById.get(pid);
      if (!program) return;
      const log = D.logOf(aid, pid), type = typeOf(program, D.programs, a.name);
      const bw = keysToday.find((k) => /^bw-\d{8}\|0$/.test(k));
      if (bw && !chips.some((c) => /lb pre-lift/.test(c))) chips.push(`${log[bw]} lb pre-lift`);
      const block = plan && (plan.blocks || []).find((b) => String(b.programId) === pid && blockWeek(plan, b, day) != null);
      const W = (program.weeks || []).length;
      if (!W) return;
      // which sessions: the ones marked done, and the ones with exercises written in
      const exAt = new Map();
      program.weeks.forEach((w, pw) => (w.sessions || []).forEach((s, si) => (s.exercises || []).forEach((e) => exAt.set(String(e.id), { pw, si, s }))));
      const sessions = new Map();
      keysToday.forEach((k) => {
        let m = /^session-(\d+)-(\d+)/.exec(k);
        if (m && log[k] === "done") { const pw = Number(m[1]) % W, si = Number(m[2]); sessions.set(`${pw}-${si}`, { pw, si, k: Number(m[1]), done: true }); return; }
        m = /^(?:\d{8}~)?([^|]+)\|/.exec(k);
        const at = m && exAt.get(m[1]);
        if (at && !sessions.has(`${at.pw}-${at.si}`)) sessions.set(`${at.pw}-${at.si}`, { pw: at.pw, si: at.si, k: null, done: false });
      });
      sessions.forEach((s) => {
        const kNow = block ? blockWeek(plan, block, day) : s.pw;
        let k = s.k != null ? s.k : kNow - ((((kNow - s.pw) % W) + W) % W);
        if (k < 0) k = s.pw;
        const sess = ((program.weeks[s.pw] || {}).sessions || [])[s.si] || {};
        const head = `${escapeHtml(program.name)} · wk ${k + 1} · ${escapeHtml(sess.name || `Day ${s.si + 1}`)}${s.done ? ` <span class="g">✓ done</span>` : ""}`;
        if (type === "strength" && prefs.show.lifts) {
          nLift++;
          const now = tops(program, log, s.pw, s.si);
          const back = [];
          for (let j = look; j >= 1; j--) { const w = block ? weekBack(D, aid, plan, block, k, j) : null; back.push(w ? tops(w.program, w.log, w.pw, s.si) : new Map()); }
          // a lift not in the same session the week before: anywhere in that week
          const backAny = [];
          for (let j = look; j >= 1; j--) { const w = block ? weekBack(D, aid, plan, block, k, j) : null; backAny.push(w ? tops(w.program, w.log, w.pw) : new Map()); }
          const rows = [...now.values()].filter((t) => t.w != null || t.bm).sort((p, q) => (q.w || 0) - (p.w || 0)).map((t) => {
            const key = liftName(t), cells = back.map((m, i) => m.get(key) || backAny[i].get(key)), prev = cells[cells.length - 1];
            return tr([escapeHtml(t.name), ...cells.map(fmtW), `<b>${fmtW(t)}</b>`, prev && prev.w != null && t.w != null ? delta(t.w, prev.w, { unit: "lb", dp: 0 }) : prev && prev.bm && t.bm ? delta(t.bm.r, prev.bm.r, { unit: "reps", dp: 0 }) : dim("–")]);
          });
          parts.push(sub(head) + (rows.length ? table(["Lift", ...back.map((_, i) => (k + 1 - (look - i) >= 1 ? `wk ${k + 1 - (look - i)}` : "prev block")), "Today", "vs last wk"], rows) : `<div style="${F}font-size:12px;color:${DIM}">Marked done, no weights written in.</div>`));
        } else if (type === "strength") {
          nLift++;
          chips.push(`${TYPE_LABEL[type]} ✓`);
        } else {
          // speed, throwing, arm care, re-ed: what was written in, and the boxes (time, throws...) against last week
          const ex = (sess.exercises || []).filter((e) => String(e.name || "").trim());
          const logged = ex.filter((e) => Object.keys(log).some((key) => key.startsWith(`${e.id}|`) || key.includes(`~${e.id}|`)));
          const extras = [];
          logged.forEach((e) => Object.keys(log).filter((key) => key.startsWith(`${e.id}|x|`)).forEach((key) => {
            const label = key.split("|x|")[1], v = num(log[key]);
            if (v == null) return;
            let was = null;
            if (block) { const w = weekBack(D, aid, plan, block, k, 1); if (w) { const pe = (((w.program.weeks[w.pw] || {}).sessions || []).flatMap((x) => x.exercises || [])).find((x) => liftName(x) === liftName(e)); if (pe) was = num(w.log[`${pe.id}|x|${label}`]); } }
            extras.push({ name: e.name, label, v, was });
          }));
          const throws = extras.filter((x) => x.label === "throws").reduce((n, x) => n + x.v, 0);
          if (type === "throwing" || throws) nThrow++;
          const showIt = (type === "throwing" || type === "armcare") ? prefs.show.throwing : type === "speed" ? prefs.show.speed : true;
          if (!showIt) return;
          const lowerBetter = (label) => /time|sec|^s$/.test(label);
          const rows = extras.filter((x) => x.label !== "throws").map((x) => tr([escapeHtml(x.name), escapeHtml(x.label), `<b>${r1(x.v)}</b>`, x.was != null ? `${r1(x.was)} ${delta(x.v, x.was, { dp: 2, lowerBetter: lowerBetter(x.label) })}` : dim("–")]));
          const counts = [logged.length ? `${logged.length} of ${ex.length} exercises written in` : "", throws ? `<b>${Math.round(throws)} throws</b>` : ""].filter(Boolean).join(" · ");
          parts.push(sub(`${TYPE_LABEL[type]}: ${head}`) + (counts ? `<div class="x">${counts}</div>` : "") + (rows.length ? table(["Drill", "", "Today", "Last week"], rows) : ""));
        }
      });
    });
    // velocity log sessions that day: each ball's peak against the session before
    if (prefs.show.throwing) {
      const vl = (D.logs[aid] || {})["velocity-log"] || {};
      const sids = [...new Set(Object.keys(vl).map((k) => k.split("|")[0]).filter((s) => /^\d{4}-\d{2}-\d{2}(-\d)?$/.test(s)))].sort();
      const peaks = (sid) => { const m = {}; Object.keys(vl).forEach((k) => { const x = /^[^|]+\|t\|(\d{1,2}(?:\.\d)?)(?:_\d)?\|\d+$/.exec(k); if (k.startsWith(`${sid}|`) && x) { const v = num(vl[k]); if (v > 0) m[x[1]] = Math.max(m[x[1]] || 0, v); } }); return m; };
      sids.filter((s) => s.slice(0, 10) === day).forEach((sid) => {
        const now = peaks(sid), prevSid = sids.filter((s) => s.slice(0, 10) < day).pop(), was = prevSid ? peaks(prevSid) : {};
        const balls = Object.keys(now).sort((p, q) => q - p);
        if (!balls.length) return;
        nThrow++;
        parts.push(sub(`Velocity log${vl[`${sid}|type`] ? ` · ${escapeHtml(vl[`${sid}|type`])}` : ""}${vl[`${sid}|intent`] ? ` · ${escapeHtml(vl[`${sid}|intent`])}` : ""}`) + table(["Ball", "Peak today", prevSid ? `Last (${fmtDay(prevSid.slice(0, 10))})` : "Last", ""], balls.map((b) => tr([`${b} oz`, `<b>${r1(now[b])}</b>`, was[b] ? r1(was[b]) : dim("–"), was[b] ? delta(now[b], was[b], { unit: "mph" }) : ""]))));
      });
      (D.pens[aid] || []).filter((p) => p.date === day).forEach((p) => { nThrow++; parts.push(sub("Bullpen") + penLine(D, a, p)); });
    }
    // KPIs and Group Testing that day, against the athlete's recent results
    if (prefs.show.speed) {
      const mine = D.kpis[aid] || [];
      const today = mine.filter((e) => e.date === day);
      if (today.length) {
        nTest++;
        parts.push(sub("Speed & testing") + table(["Test", "Today", "Last", "Best before"], today.sort((p, q) => String(p.kpiName).localeCompare(String(q.kpiName))).map((e) => {
          const v = num(e.best != null ? e.best : e.value), lower = e.better === "lower";
          const prev = mine.filter((x) => x.kpiId === e.kpiId && x.date < day).sort((p, q) => p.date.localeCompare(q.date));
          const last = prev[prev.length - 1], lv = last ? num(last.best != null ? last.best : last.value) : null;
          const vals = prev.map((x) => num(x.best != null ? x.best : x.value)).filter((x) => x != null);
          const best = vals.length ? (lower ? Math.min(...vals) : Math.max(...vals)) : null;
          const pr = best != null && v != null && (lower ? v < best : v > best);
          return tr([escapeHtml(e.kpiName || e.kpiId), `<b>${v}</b> ${escapeHtml(e.unit || "")}${pr ? ` <span class="g">PR</span>` : ""}`, lv != null ? `${lv} ${delta(v, lv, { dp: 2, lowerBetter: lower })} <span class="m">${fmtDay(last.date)}</span>` : dim("first"), best != null ? `${best}` : dim("–")]);
        })));
      }
    }
    if (prefs.show.jumps) {
      const tests = (D.force[aid] || []).filter((t) => t.date === day);
      if (tests.length) {
        nTest++;
        const prior = (D.force[aid] || []).filter((t) => t.date < day && t.date >= addDays(day, -28));
        const best = (ts, f) => { const v = ts.map(f).filter((x) => x != null && x > 0); return v.length ? Math.max(...v) : null; };
        const avg = (f) => { const byDay = {}; prior.forEach((t) => { const v = f(t); if (v != null && v > 0) byDay[t.date] = Math.max(byDay[t.date] || 0, v); }); const v = Object.values(byDay); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
        const jh = best(tests, (t) => t.jumpHeight), rpp = best(tests, (t) => t.relativePeakPower);
        parts.push(sub(`Force plate · ${tests.length} CMJ${tests.length === 1 ? "" : "s"}`) + table(["", "Best today", "4-wk avg", ""], [
          tr(["Jump height (in)", `<b>${jh != null ? jh.toFixed(1) : "–"}</b>`, avg((t) => t.jumpHeight) != null ? avg((t) => t.jumpHeight).toFixed(1) : dim("–"), delta(jh, avg((t) => t.jumpHeight), { unit: "in" })]),
          tr(["Rel. peak power (W/kg)", `<b>${rpp != null ? rpp.toFixed(1) : "–"}</b>`, avg((t) => t.relativePeakPower) != null ? avg((t) => t.relativePeakPower).toFixed(1) : dim("–"), delta(rpp, avg((t) => t.relativePeakPower), {})]),
        ]));
      }
    }
    if (parts.length || chips.length) cards.push({ a, html: athleteCard(a, parts.join(""), `${escapeHtml(locOf(a))}${chips.length ? ` · ${chips.join(" · ")}` : ""}`) });
    else if (plan && (plan.blocks || []).some((b) => b.programId && blockWeek(plan, b, day) != null)) quiet.push(a);
  });
  const blocks = [section(`Who logged what (${cards.length})`, cards.length ? cards.map((c) => c.html).join("") : `<div style="${F}font-size:13px;color:#777">Nothing logged.</div>`)];
  if (quiet.length) blocks.push(section(`On a program, nothing logged (${quiet.length})`, `<div style="${F}font-size:13px;color:#555;line-height:1.6">${quiet.map((a) => nameLink(a, "plan")).join(", ")}</div><div style="${F}font-size:11px;color:#999;margin-top:4px">Not every program has a session every day.</div>`));
  if (prefs.show.appSeen) blocks.push(appSeenDay(D, people, day));
  const groupText = GROUPS.filter((g) => prefs.daily.groups.includes(g.id)).map((g) => g.label).join(", ");
  return {
    subject: `Daily Review — ${fmtDay(day)} · ${cards.length} athlete${cards.length === 1 ? "" : "s"} logged`,
    html: shell({ kicker: "Daily review", title: fmtLong(day), subtitle: `${escapeHtml(groupText)} · ${nLift} lift session${nLift === 1 ? "" : "s"} · ${nTest} testing · ${nThrow} throwing / bullpen`, body: blocks.join(""), email, web: `daily&day=${day}` }),
    count: cards.length,
  };
}

// ---- send --------------------------------------------------------------------------------------------------------
function buildRawHtmlEmail({ from, to, subject, html }) {
  const encodeHeader = (s) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
  const lines = [`From: ${from}`, `To: ${to}`, `Subject: ${encodeHeader(subject)}`, "MIME-Version: 1.0", 'Content-Type: text/html; charset="UTF-8"', "", html];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sendEmail({ to, subject, html }) {
  const { google } = require("googleapis");
  const creds = JSON.parse(requireEnv("GMAIL_SERVICE_ACCOUNT_JSON"));
  const jwtClient = new google.auth.JWT({ email: creds.client_email, key: creds.private_key, scopes: ["https://www.googleapis.com/auth/gmail.send"], subject: SEND_AS_EMAIL });
  const gmail = google.gmail({ version: "v1", auth: jwtClient });
  await gmail.users.messages.send({ userId: "me", requestBody: { raw: buildRawHtmlEmail({ from: SEND_AS_EMAIL, to, subject, html }) } });
}

// ---- the settings page ---------------------------------------------------------------------------------------------
function page(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>
body{margin:0;background:#f2f2f2;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a}.wrap{max-width:720px;margin:0 auto;padding:20px 14px 60px}
.top{background:#1a1a1a;color:#fff;border-radius:10px;padding:18px 22px;border-bottom:4px solid #a52a34;margin-bottom:14px}.top h1{margin:0;font-size:22px}.top p{margin:4px 0 0;color:#bdbdbd;font-size:13px}
.card{background:#fff;border-radius:10px;padding:16px 20px;margin-bottom:14px}.card h2{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#a52a34;margin:0 0 10px}
.email{border:1px solid #e3e3e3;border-radius:8px;padding:12px 14px;margin:10px 0}.email.off{opacity:.55}.email .head{display:flex;align-items:center;gap:10px;font-weight:700;font-size:16px}
.email .desc{font-size:13px;color:#666;margin:4px 0 8px 34px;line-height:1.45}.email .opts{margin-left:34px;display:flex;flex-wrap:wrap;gap:8px 18px;font-size:14px;align-items:center}
.switch{width:22px;height:22px;accent-color:#a52a34}select{font-size:14px;padding:5px 8px;border:1px solid #ccc;border-radius:6px;background:#fff}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{display:inline-flex;align-items:center;gap:6px;border:1px solid #ccc;border-radius:999px;padding:6px 12px;font-size:14px;cursor:pointer;user-select:none}
.chip input{accent-color:#a52a34;width:16px;height:16px;margin:0}.chip:has(input:checked){border-color:#a52a34;background:#fbeff0}
.row{display:flex;gap:10px;align-items:flex-start;padding:7px 0;border-bottom:1px solid #f0f0f0;font-size:14px}.row:last-child{border:0}.row small{display:block;color:#777;font-size:12px;margin-top:2px}
.row input{accent-color:#a52a34;width:18px;height:18px;margin-top:1px}.lbl{font-size:12px;color:#777;margin:10px 0 6px}
.bar{position:sticky;bottom:0;background:#fff;border-radius:10px;padding:12px 16px;box-shadow:0 -2px 12px rgba(0,0,0,.08);display:flex;flex-wrap:wrap;gap:10px;align-items:center}
button,.btn{background:#a52a34;color:#fff;border:0;border-radius:6px;font-size:15px;font-weight:700;padding:11px 20px;cursor:pointer;text-decoration:none;display:inline-block}
.btn.ghost{background:#fff;color:#a52a34;border:2px solid #a52a34;padding:9px 16px;font-size:14px}.ok{background:#e9f6ec;color:#1e7b34;border-radius:8px;padding:10px 14px;margin-bottom:14px;font-weight:700}
</style></head><body><div class="wrap">${body}</div></body></html>`;
}
function settingsPage(email, prefs, coach, saved) {
  const t = tokenFor(email);
  const sel = (name, options, value) => `<select name="${name}">${options.map(([v, l]) => `<option value="${v}"${String(v) === String(value) ? " selected" : ""}>${escapeHtml(l)}</option>`).join("")}</select>`;
  const chip = (name, value, label, on) => `<label class="chip"><input type="checkbox" name="${name}" value="${escapeHtml(value)}"${on ? " checked" : ""}>${escapeHtml(label)}</label>`;
  const emailBox = (name, on, title, desc, opts) => `<div class="email${on ? "" : " off"}"><label class="head"><input class="switch" type="checkbox" name="${name}" value="1"${on ? " checked" : ""} onchange="this.closest('.email').classList.toggle('off',!this.checked)">${title}</label><div class="desc">${desc}</div>${opts ? `<div class="opts">${opts}</div>` : ""}</div>`;
  const hours = HOURS.map((h) => [h.h, h.label]);
  const W = prefs.weekly, Dl = prefs.daily;
  return page("Email settings", `
<div class="top"><h1>Email settings</h1><p>${escapeHtml(coach ? coach.name : email)} · ${escapeHtml(email)}</p></div>
${saved ? `<div class="ok">Saved. Your next emails will use these settings.</div>` : ""}
<form method="post" action="/api/coach-emails"><input type="hidden" name="t" value="${t}">
<div class="card"><h2>Which emails</h2>
${emailBox("weekly_on", W.on, "Weekly Progress", "Every athlete at your locations: this week's heaviest lifts against the weeks before, sessions logged, jump trend, bullpens, and the programs that run out this week, so next week's can be ready.",
    `<span>Every ${sel("weekly_day", DAYS.map((d) => [d, DAY_NAMES[d]]), W.day)}</span><span>at ${sel("weekly_hour", hours, W.hour)} Central</span><div style="width:100%"></div><span class="lbl" style="margin:0">Groups:</span>${GROUPS.map((g) => chip("weekly_groups", g.id, g.label, W.groups.includes(g.id))).join("")}`)}
${emailBox("daily_on", Dl.on, "Daily Review", "Who logged what that day: each lift against the same session the weeks before, speed and testing against recent results, throwing, the velocity log, and bullpens with velo, video and links. Not sent on a day nobody logged anything.",
    `<span>at ${sel("daily_hour", hours, Dl.hour)} Central</span><label class="chip"><input type="checkbox" name="daily_weekends" value="1"${Dl.weekends ? " checked" : ""}>Weekends too</label><div style="width:100%"></div><span class="lbl" style="margin:0">Groups:</span>${GROUPS.map((g) => chip("daily_groups", g.id, g.label, Dl.groups.includes(g.id))).join("")}<div style="width:100%;font-size:12px;color:#888">7:00 am covers the day before.</div>`)}
${emailBox("program_complete", prefs.programComplete, "Program Complete", "When a program you assigned finishes: compliance, lifts week by week, jump and body weight changes, with a button to send the athlete their results.", "")}
${emailBox("weekly_roster", prefs.weeklyRoster, "Sunday Roster Snapshot", "Sunday morning, September through March: your locations' roster with this week's changes and what's due.", "")}
</div>
<div class="card"><h2>Which athletes</h2><div class="lbl">Locations (active athletes at these)</div><div class="chips">${LOCATIONS.map((l) => chip("locations", l, l.replace(/^DST /, ""), prefs.locations.includes(l))).join("")}${chip("locations", NO_LOCATION, "No location set", prefs.locations.includes(NO_LOCATION))}</div>
${coach && coach.locs.length ? `<div class="lbl">Your coach record's locations: ${escapeHtml(coach.locs.join(", "))}</div>` : ""}</div>
<div class="card"><h2>What's in them</h2>${SHOW.map(([k, l, d]) => `<label class="row"><input type="checkbox" name="show" value="${k}"${prefs.show[k] ? " checked" : ""}><span><b>${escapeHtml(l)}</b><small>${escapeHtml(d)}</small></span></label>`).join("")}</div>
<div class="card"><h2>Time frames</h2>
<div class="row"><span style="flex:1"><b>Compare lifts to</b><small>How many weeks back the lift tables show</small></span>${sel("lookback", [[1, "Last week"], [2, "The last 2 weeks"], [3, "The last 3 weeks"]], prefs.lookback)}</div>
<div class="row"><span style="flex:1"><b>Jump trend</b><small>Weeks of CMJs in the weekly email, best each week</small></span>${sel("jumpWeeks", [[2, "2 weeks"], [4, "4 weeks"], [6, "6 weeks"], [8, "8 weeks"]], prefs.jumpWeeks)}</div></div>
<div class="bar"><button type="submit">Save settings</button><a class="btn ghost" target="_blank" href="/api/coach-emails?t=${t}&preview=weekly">Preview weekly</a><a class="btn ghost" target="_blank" href="/api/coach-emails?t=${t}&preview=daily">Preview daily</a></div>
</form>`);
}
const asList = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).map(String);
function prefsFromForm(b, before) {
  const hour = (v, d) => (HOURS.some((h) => h.h === Number(v)) ? Number(v) : d);
  const show = new Set(asList(b.show));
  return {
    weekly: { on: b.weekly_on === "1", day: DAYS.includes(b.weekly_day) ? b.weekly_day : before.weekly.day, hour: hour(b.weekly_hour, before.weekly.hour), groups: asList(b.weekly_groups).filter((g) => GROUPS.some((x) => x.id === g)) },
    daily: { on: b.daily_on === "1", hour: hour(b.daily_hour, before.daily.hour), weekends: b.daily_weekends === "1", groups: asList(b.daily_groups).filter((g) => GROUPS.some((x) => x.id === g)) },
    programComplete: b.program_complete === "1",
    weeklyRoster: b.weekly_roster === "1",
    locations: asList(b.locations).filter((l) => LOCATIONS.includes(l) || l === NO_LOCATION),
    show: Object.fromEntries(SHOW.map(([k]) => [k, show.has(k)])),
    lookback: Math.max(1, Math.min(3, Number(b.lookback) || 2)),
    jumpWeeks: [2, 4, 6, 8].includes(Number(b.jumpWeeks)) ? Number(b.jumpWeeks) : 4,
    savedAt: new Date().toISOString(),
  };
}

async function isSignedInCoach(bearerToken) {
  if (!bearerToken) return null;
  try {
    const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2Z2Z4d2h4Z2xmdGZ0bWx5ZGl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxMTc3NzcsImV4cCI6MjEwNTY5Mzc3N30.-g6HIvyDfsCIiVt4fIhswKqhLNMY8jqSDFbAN2pOHYs";
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${bearerToken}` } });
    if (!res.ok) return null;
    const u = await res.json();
    return (u && u.email && String(u.email).toLowerCase()) || null;
  } catch (e) {
    return null;
  }
}

module.exports = async (req, res) => {
  const q = req.query || {}, body = (req.method === "POST" && req.body && typeof req.body === "object" && req.body) || {};
  const html = (code, out) => { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.status(code).send(out); };
  try {
    const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
    // ---- the settings page and its previews: the signed link is its own permission
    const tok = q.t || body.t;
    if (tok) {
      const email = readToken(tok);
      if (!email) { html(403, page("Link expired", `<div class="card"><h1>This link has expired</h1><p>Open Email settings from your most recent email.</p></div>`)); return; }
      const [athleteRows, stored] = await Promise.all([sbAll(key, "athletes", "select=data&data->>rosterGroup=eq.coaches"), metaGet(key, "coachEmailPrefs")]);
      const coach = coachRecords(athleteRows).get(email);
      const prefs = prefsFor(email, stored, coach && coach.locs);
      if (req.method === "POST") {
        const next = prefsFromForm(body, prefs);
        await sbUpsert(key, "app_meta", [{ key: "coachEmailPrefs", value: { ...stored, [email]: next } }]);
        html(200, settingsPage(email, prefsFor(email, { [email]: next }, coach && coach.locs), coach, true));
        return;
      }
      if (q.preview === "weekly" || q.preview === "daily") {
        const now = nowCentral(), D = await loadData(key, now.date);
        const asked = /^\d{4}-\d{2}-\d{2}$/.test(q.day || "") && q.day <= now.date ? q.day : null;
        const out = q.preview === "weekly" ? buildWeekly(D, prefs, email, asked || now.date) : buildDaily(D, prefs, email, asked || (now.hour < 12 ? addDays(now.date, -1) : now.date));
        html(200, out.html);
        return;
      }
      html(200, settingsPage(email, prefs, coach, false));
      return;
    }
    const auth = req.headers.authorization || "";
    const isCron = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
    const me = isCron ? null : await isSignedInCoach(auth.replace(/^Bearer\s+/i, ""));
    if (!isCron && !me) { res.status(401).json({ error: "unauthorized" }); return; }
    // a signed-in coach: their own settings link, or a preview of anyone's email (no send)
    if (!isCron) {
      if (q.action === "link") { res.status(200).json({ url: settingsUrl(me) }); return; }
      if (q.action === "preview") {
        const email = String(q.as || me).toLowerCase();
        const [stored] = await Promise.all([metaGet(key, "coachEmailPrefs")]);
        const now = nowCentral(), D = await loadData(key, now.date);
        const coach = coachRecords(await sbAll(key, "athletes", "select=data&data->>rosterGroup=eq.coaches")).get(email);
        const prefs = prefsFor(email, stored, coach && coach.locs);
        const day = /^\d{4}-\d{2}-\d{2}$/.test(q.date || "") ? q.date : now.hour < 12 ? addDays(now.date, -1) : now.date;
        const out = q.kind === "daily" ? buildDaily(D, prefs, email, day) : buildWeekly(D, prefs, email, /^\d{4}-\d{2}-\d{2}$/.test(q.date || "") ? q.date : now.date);
        if (q.format === "json") { res.status(200).json({ subject: out.subject, count: out.count, prefs }); return; }
        html(200, out.html);
        return;
      }
      res.status(400).json({ error: "action must be link or preview" });
      return;
    }
    // ---- the cron: what's due at this Central hour
    const now = nowCentral();
    if (!HOURS.some((h) => h.h === now.hour)) { res.status(200).json({ ok: true, skipped: true, reason: "not a send hour", hour: now.hour }); return; }
    const [athleteRows, stored, sentLog] = await Promise.all([sbAll(key, "athletes", "select=data&data->>rosterGroup=eq.coaches"), metaGet(key, "coachEmailPrefs"), metaGet(key, "coachEmailSent")]);
    const coaches = coachRecords(athleteRows);
    // everyone with a location on their coach record, Kevin, and anyone who has saved settings
    const emails = new Set([KEVIN, ...[...coaches.values()].filter((c) => c.locs.length).map((c) => c.email), ...Object.keys(stored).filter((e) => coaches.has(e))]);
    const due = [];
    emails.forEach((email) => {
      const coach = coaches.get(email), prefs = prefsFor(email, stored, coach && coach.locs);
      if (!prefs.locations.length) return;
      if (prefs.weekly.on && prefs.weekly.groups.length && prefs.weekly.day === now.weekday && prefs.weekly.hour === now.hour) due.push({ email, prefs, kind: "weekly", day: now.date });
      const day = now.hour < 12 ? addDays(now.date, -1) : now.date;
      if (prefs.daily.on && prefs.daily.groups.length && prefs.daily.hour === now.hour && (prefs.daily.weekends || !["Sat", "Sun"].includes(weekdayOf(day)))) due.push({ email, prefs, kind: "daily", day });
    });
    const todo = due.filter((d) => !sentLog[`${d.email}|${d.kind}|${d.day}`]);
    if (!todo.length) { res.status(200).json({ ok: true, sent: 0, reason: due.length ? "already sent" : "nothing due this hour", hour: now.hour }); return; }
    const D = await loadData(key, now.date);
    const results = [];
    for (const d of todo) {
      try {
        const out = d.kind === "weekly" ? buildWeekly(D, d.prefs, d.email, d.day) : buildDaily(D, d.prefs, d.email, d.day);
        if (d.kind === "daily" && !out.count) { results.push({ to: d.email, kind: d.kind, skipped: "nothing logged" }); sentLog[`${d.email}|${d.kind}|${d.day}`] = "empty"; continue; }
        await sendEmail({ to: d.email, subject: out.subject, html: out.html });
        await sbUpsert(key, "email_log", [{ sent_by: "system", to_email: d.email, subject: out.subject, kind: d.kind === "weekly" ? "weekly_progress" : "daily_review" }]).catch(() => null);
        sentLog[`${d.email}|${d.kind}|${d.day}`] = new Date().toISOString();
        results.push({ to: d.email, kind: d.kind, subject: out.subject });
      } catch (e) {
        results.push({ to: d.email, kind: d.kind, error: e.message || String(e) });
      }
    }
    const keep = Object.fromEntries(Object.entries(sentLog).slice(-2000));
    await sbUpsert(key, "app_meta", [{ key: "coachEmailSent", value: keep }]);
    res.status(200).json({ ok: true, hour: now.hour, results });
  } catch (e) {
    if (q.t || body.t) html(500, page("Error", `<div class="card"><h1>Something went wrong</h1><p>${escapeHtml(e.message || String(e))}</p></div>`));
    else res.status(500).json({ error: e.message || String(e) });
  }
};
