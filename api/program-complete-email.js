// Program complete: on the Friday of the last week of an athlete's block of a program, at 7:30 pm Central, the coach
// who assigned it (the block's assignedBy) gets an email with how it went: compliance (sessions logged out of those
// scheduled), strength (each lift's heaviest weight week by week, with its BM sets' reps), force plate jump changes and body weight change, all
// worked out by program_results.js, the same as the program builder's Results panel and Kevin's Program Results page.
// The email has a "Send to <athlete>" button: a page where the coach writes a note of encouragement and sends the
// athlete his results with it (FORWARD below).
//
// Vercel Cron (vercel.json) calls it Friday evening (two entries, 00:30 and 01:30 UTC Saturday, one for each side of
// daylight saving time; the one that lands at 7 pm or later Central sends) and every morning as a catch-up: a block
// whose last Friday was in the last three days and hasn't been sent is sent. Each is sent once (app_meta
// "programCompleteSent" keeps the ones sent).
// Sent from Kevin's Gmail (domain-wide delegation, as the other emails are) to the assigning coach, or to Kevin
// when that coach has no location set on their coach record (coaches with none get no emails).
//
// A signed-in coach can call it by hand: ?preview=1 returns the next email's HTML without sending it (or a list of
// what would go out, with ?list=1); ?athlete=ID&block=ID previews one block, sent or not.

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const APP_BASE_URL = "https://probaseballdashboard.vercel.app";
const SEND_AS_EMAIL = "kevin@dynamicsportstraining.com";
const PR = require("../program_results.js");

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}
const sbHeaders = (key, extra) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra });
async function sbSelect(key, table, query) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: sbHeaders(key) });
  if (!res.ok) throw new Error(`Supabase select ${table} failed: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()) || [];
}
// Coaches get emails only once a location is set on their coach record (coachLocations; the Coaches roster). The
// coach records' emails (and login ids) with the locations set on each.
async function coachLocations(key) {
  const rows = await sbSelect(key, "athletes", "select=data&data->>rosterGroup=eq.coaches");
  const map = new Map();
  rows.forEach((r) => {
    const a = r.data || {}, locs = Array.isArray(a.coachLocations) ? a.coachLocations.filter(Boolean) : [];
    if (a.coachEmail) map.set(String(a.coachEmail).toLowerCase(), locs);
  });
  return map;
}
// every row of a query, a page at a time
async function sbAll(key, table, query) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: sbHeaders(key, { Range: `${from}-${from + 999}`, "Range-Unit": "items" }) });
    if (!res.ok) throw new Error(`Supabase select ${table} failed: HTTP ${res.status} ${await res.text()}`);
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
const enc = encodeURIComponent;

// ---- the email -------------------------------------------------------------------------------------------
function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const fmtDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const coachName = (email) => String(email || "").split("@")[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
// The lift table: one column per week of the block (the heaviest weight logged that week, and its BM / TF set's reps), then the change from the first
// week it was logged to the last.
function liftsTable(r, td, th) {
  const lifts = r.topLifts || [];
  if (!lifts.length) return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#777;">No lift was logged with weights in two different weeks${r.weeks < 2 ? " (the block was one week)" : ""}.</div>`;
  const small = (s) => s.replace("font-size:14px", "font-size:12px").replace("padding:7px 10px", "padding:6px 5px");
  const tdS = small(td), thS = small(th);
  const head = `<tr><th ${thS}>Lift</th>${Array.from({ length: r.weeks }, (_, k) => `<th ${thS}>Wk ${k + 1}</th>`).join("")}<th ${thS}>Change</th></tr>`;
  // a week's cell: the heaviest weight logged, and under it the BM / TF set's reps (its weight too, when it wasn't the top one)
  const cell = (l, k) => {
    const w = l.top[k], f = l.bm[k];
    if (w == null && !f) return '<span style="color:#bbb">–</span>';
    const fail = f ? `<div style="font-size:11px;color:#9b1c1c;white-space:nowrap;">${f.tag} ${f.w && f.w !== w ? `${f.w}×` : "×"}${f.r}</div>` : "";
    return `${w != null ? w : "BW"}${fail}`;
  };
  const rows = lifts.map((l) => `<tr><td ${tdS}>${escapeHtml(l.name)}</td>${l.top.map((_, k) => `<td ${tdS}>${cell(l, k)}</td>`).join("")}<td ${tdS}><b>${PR.pctText(l.pct)}</b>${l.unit === "reps" && l.pct != null ? '<div style="font-size:11px;color:#888;">reps</div>' : ""}</td></tr>`).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;">${head}${rows}</table><div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#888;margin-top:6px;">Heaviest weight logged each week, in lb; BM / TF: the reps on the set taken to failure that week (×reps, with its weight when it wasn't the heaviest). Change: the heaviest weight its first week logged against its last (a bodyweight lift done only to failure: its reps).</div>`;
}

// forward: { url } adds the coach's "Send to the athlete" button; athleteView: { note, coach } is the copy the athlete
// gets (his note at the top, no coach-only links).
function buildHtml({ athlete, program, assignedBy, r, forward, athleteView }) {
  const td = 'style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1a1a1a;padding:7px 10px;border-bottom:1px solid #eee;"';
  const th = 'style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#777;text-align:left;padding:7px 10px;border-bottom:1px solid #ddd;text-transform:uppercase;letter-spacing:0.04em;"';
  const row = (label, value, note) => `<tr><td ${td}><b>${escapeHtml(label)}</b></td><td ${td}>${escapeHtml(value)}</td><td ${td} style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#777;padding:7px 10px;border-bottom:1px solid #eee;">${escapeHtml(note || "")}</td></tr>`;
  const c = r.cmj || {};
  const pairText = (p, unit, dp) => (p ? `${p.before} → ${p.after}${unit ? ` ${unit}` : ""} (${PR.signed(p.change, unit, dp)})` : "no tests to compare");
  const lifts = liftsTable(r, td, th);
  const testsTable = (list, faster) => (list.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;"><tr><th ${th}>Test</th><th ${th}>Start</th><th ${th}>End</th><th ${th}>${faster ? "Faster" : "Change"}</th></tr>${list.map((s) => `<tr><td ${td}>${escapeHtml(s.name)}</td><td ${td}>${s.before}${s.unit ? ` ${escapeHtml(s.unit)}` : ""}</td><td ${td}>${s.after}${s.unit ? ` ${escapeHtml(s.unit)}` : ""}</td><td ${td}><b>${PR.pctText(faster ? -s.pct : s.pct)}</b></td></tr>`).join("")}</table>`
    : `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#777;">No test from near the start of the block and its end to compare.</div>`);
  const section = (title, body) => `<tr><td style="padding:14px 28px 4px;"><div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#a52a34;">${title}</div>${body}</td></tr>`;
  const k = r.kind || "strength", jumps = k === "strength" || k === "speed";
  const pct = r.compliance == null ? "–" : `${Math.round(r.compliance * 100)}%`;
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f2f2f2;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2f2;padding:24px 0;"><tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden;">
      <tr><td style="background:#1a1a1a;padding:22px 28px;border-bottom:4px solid #a52a34;">
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#d9d9d9;">${athleteView ? "Your program results" : "Program complete"}</div>
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:800;color:#ffffff;margin-top:6px;">${athleteView ? `You finished ${escapeHtml(program.name)}` : `${escapeHtml(athlete.name)} finished ${escapeHtml(program.name)}`}</div>
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#bdbdbd;margin-top:4px;">${fmtDay(r.from)} – ${fmtDay(r.to)} · ${r.weeks} week${r.weeks === 1 ? "" : "s"}${assignedBy && !athleteView ? ` · assigned by ${escapeHtml(coachName(assignedBy))}` : ""}</div>
      </td></tr>
      ${athleteView && athleteView.note ? `<tr><td style="padding:20px 28px 4px;"><div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;border-left:4px solid #a52a34;padding:4px 0 4px 14px;white-space:pre-wrap;">${escapeHtml(athleteView.note)}</div><div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#777;margin-top:8px;padding-left:18px;">— ${escapeHtml(athleteView.coach)}</div></td></tr>` : ""}
      <tr><td style="padding:18px 28px 4px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          ${row("Compliance", `${pct} (${r.done} of ${r.scheduled} sessions)`, "sessions with anything logged")}
          ${k === "strength" ? row("Strength", r.topStrength == null ? "–" : `${PR.pctText(r.topStrength)} average`, (r.topLifts || []).length ? `heaviest weight, ${r.topLifts.length} lift${r.topLifts.length === 1 ? "" : "s"}` : "") : ""}
          ${jumps ? row("Jump height", pairText(c.jumpHeight, "in", 1), c.beforeDate && c.afterDate ? `${fmtDay(c.beforeDate)} → ${fmtDay(c.afterDate)}` : "") : ""}
          ${jumps ? row("Relative peak power", pairText(c.relativePeakPower, "W/kg", 1), "") : ""}
          ${jumps ? row("mRSI", pairText(c.mRSI, "", 2), "") : ""}
          ${k === "speed" ? row("Sprint times", r.sprint == null ? "no tests to compare" : `${PR.pctText(r.sprint)} faster on average`, r.sprints.length ? `${r.sprints.length} test${r.sprints.length === 1 ? "" : "s"}` : "") : ""}
          ${k === "armcare" ? row("Shoulder & grip strength", r.shoulder == null ? "no tests to compare" : `${PR.pctText(r.shoulder)} on average`, r.shoulderTests.length ? `${r.shoulderTests.length} test${r.shoulderTests.length === 1 ? "" : "s"}, from ${athleteView ? "your" : "his"} assessments` : "") : ""}
          ${k !== "strength" ? "" : row("Body weight", r.bodyweight ? `${r.bodyweight.before} → ${r.bodyweight.after} lb (${PR.signed(r.bodyweight.change, "lb")})` : "no weigh-ins to compare", r.bodyweight ? `${fmtDay(r.bodyweight.beforeDate)} → ${fmtDay(r.bodyweight.afterDate)}` : "")}
        </table>
      </td></tr>
      ${k === "strength" ? section("Lifts", lifts) : ""}
      ${k === "speed" ? section("Sprint times", testsTable(r.sprints, true)) : ""}
      ${k === "armcare" ? section("Shoulder & grip", testsTable(r.shoulderTests, false)) : ""}
      <tr><td style="padding:20px 28px 26px;">
        ${athleteView ? "" : `<a href="${APP_BASE_URL}/?athlete=${enc(athlete.id)}&tab=programming" style="display:inline-block;background:#a52a34;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;text-decoration:none;padding:11px 20px;border-radius:6px;margin:0 8px 8px 0;">Open ${escapeHtml(athlete.name)}'s plan</a>`}
        ${forward ? `<a href="${forward.url}" style="display:inline-block;background:#ffffff;color:#a52a34;border:2px solid #a52a34;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;text-decoration:none;padding:9px 18px;border-radius:6px;margin:0 8px 8px 0;">Send to ${escapeHtml(athlete.name.split(" ")[0])} with a note</a>` : ""}
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#888;margin-top:14px;">Each number compares the test or weigh-in nearest the start of the block with the last one at its end. Strength is each lift's heaviest weight logged week by week, with the reps on its BM sets.${!athleteView && r.to > todayCentral().date ? ` Sent on the Friday of the block's last week, so anything logged after that isn't in it.` : ""}</div>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

// ---- Gmail send (the same domain-wide delegation as the other emails) -------------------------------------
function buildRawHtmlEmail({ from, to, subject, html }) {
  const encodeHeader = (s) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
  const lines = [`From: ${from}`, `To: ${to}`, `Subject: ${encodeHeader(subject)}`, "MIME-Version: 1.0", 'Content-Type: text/html; charset="UTF-8"', "", html];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// from: an address in the domain to send as (the coach forwarding to an athlete); Kevin's otherwise
async function sendEmail({ to, subject, html, from = SEND_AS_EMAIL }) {
  const { google } = require("googleapis");
  const creds = JSON.parse(requireEnv("GMAIL_SERVICE_ACCOUNT_JSON"));
  const jwtClient = new google.auth.JWT({ email: creds.client_email, key: creds.private_key, scopes: ["https://www.googleapis.com/auth/gmail.send"], subject: from });
  const gmail = google.gmail({ version: "v1", auth: jwtClient });
  await gmail.users.messages.send({ userId: "me", requestBody: { raw: buildRawHtmlEmail({ from, to, subject, html }) } });
}

// ---- dates in Central time --------------------------------------------------------------------------------
function todayCentral(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), weekday: get("weekday") };
}
// the Friday in a block's last week (its last seven days)
function lastFriday(plan, b) {
  const { to } = PR.blockDates(plan, b);
  for (let i = 0; i < 7; i++) {
    const d = PR.addDays(to, -i);
    if (new Date(`${d}T12:00:00Z`).getUTCDay() === 5) return d;
  }
  return to;
}

// ---- FORWARD: the coach sends the athlete his results with a note -----------------------------------------------
// The coach's email links to this endpoint with ?fwd=<token>. The token names the athlete, the block and the coach it
// was emailed to, and is signed with CRON_SECRET, so only the person who got the email can use it (for 60 days).
// GET shows the athlete's copy and a box for the note; POST sends it from the coach's own address (domain-wide
// delegation, as "Email to Athlete" does), or from Kevin's when the coach isn't on the domain.
const crypto = require("crypto");
const b64u = (s) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const sign = (payload) => crypto.createHmac("sha256", requireEnv("CRON_SECRET")).update(payload).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function forwardUrl({ athleteId, blockId, coach }) {
  const payload = b64u(JSON.stringify({ a: String(athleteId), b: String(blockId), c: String(coach).toLowerCase(), x: Date.now() + 60 * 864e5 }));
  return `${APP_BASE_URL}/api/program-complete-email?fwd=${payload}.${sign(payload)}`;
}
function readForward(token) {
  const [payload, sig] = String(token || "").split(".");
  if (!payload || !sig) return null;
  const want = sign(payload);
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const t = JSON.parse(unb64u(payload));
    return t && t.x > Date.now() ? t : null;
  } catch (e) {
    return null;
  }
}
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "";
function defaultNote({ athlete, program, r }) {
  const parts = [`${firstName(athlete.name)}, great work finishing ${program.name}!`];
  if (r.compliance != null) parts.push(`You got in ${r.done} of ${r.scheduled} sessions.`);
  const top = (r.topLifts || []).filter((l) => l.pct > 0).sort((a, b) => b.pct - a.pct)[0];
  if (top) parts.push(`Your ${top.name} went from ${top.early} to ${top.late} ${top.unit} — that's real progress.`);
  parts.push("Keep it up.");
  return parts.join(" ");
}
function page(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{margin:0;background:#f2f2f2;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a}.wrap{max-width:640px;margin:0 auto;padding:20px 16px}
.card{background:#fff;border-radius:10px;padding:18px 20px;margin-bottom:16px}h1{font-size:20px;margin:0 0 6px}p{font-size:14px;color:#555;line-height:1.5}
textarea{width:100%;box-sizing:border-box;min-height:130px;font:15px/1.5 Arial,Helvetica,sans-serif;padding:10px;border:1px solid #ccc;border-radius:6px}
button{background:#a52a34;color:#fff;border:0;border-radius:6px;font-size:15px;font-weight:700;padding:11px 20px;cursor:pointer;margin-top:10px}
.label{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#a52a34;margin:0 0 8px}iframe{width:100%;height:900px;border:0;border-radius:10px;background:#f2f2f2}</style></head>
<body><div class="wrap">${body}</div></body></html>`;
}
async function handleForward(req, res, key) {
  const q = req.query || {};
  const t = readForward(q.fwd || (req.body && req.body.fwd));
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (!t) { res.status(403).send(page("Link expired", `<div class="card"><h1>This link has expired</h1><p>Links to send results to an athlete last 60 days. Open the athlete's plan in the dashboard instead.</p></div>`)); return; }
  const today = todayCentral().date;
  const [plans, programRows, fwdRows] = await Promise.all([
    sbSelect(key, "periodization", `athlete_id=eq.${enc(t.a)}&select=athlete_id,data`),
    sbAll(key, "programs", "select=id,data"),
    sbSelect(key, "app_meta", "key=eq.programCompleteForwarded&select=value"),
  ]);
  const programs = programRows.map((r) => ({ ...r.data, id: r.id }));
  const plan = plans[0] && plans[0].data;
  const block = plan && (plan.blocks || []).find((b) => String(b.id) === t.b);
  if (!block || !programs.find((p) => p.id === block.programId)) { res.status(404).send(page("Not found", `<div class="card"><h1>That program isn't on the plan any more</h1></div>`)); return; }
  const out = await resultFor(key, { athleteId: t.a, plan, block, programs, today });
  const fwd = (fwdRows[0] && fwdRows[0].value && typeof fwdRows[0].value === "object" && fwdRows[0].value) || {};
  const tag = `${t.a}:${t.b}`;
  const coach = t.c, sender = /@dynamicsportstraining\.com$/i.test(coach) ? coach : SEND_AS_EMAIL;
  const name = firstName(out.athlete.name);
  if (!out.athlete.email) { res.status(200).send(page("No email", `<div class="card"><h1>${escapeHtml(out.athlete.name)} has no email address</h1><p>Add one on the athlete's profile in the dashboard, then open this link again.</p></div>`)); return; }
  if (req.method === "POST") {
    const note = String((req.body && req.body.note) || "").trim().slice(0, 4000);
    const html = buildHtml({ ...out, assignedBy: block.assignedBy, athleteView: { note, coach: coachName(coach) } });
    const subject = `Your results: ${out.program.name}`;
    await sendEmail({ from: sender, to: out.athlete.email, subject, html });
    await sbUpsert(key, "email_log", [{ sent_by: coach, to_email: out.athlete.email, subject, kind: "program_complete_athlete" }]).catch(() => null);
    fwd[tag] = { at: new Date().toISOString(), by: coach };
    const keep = Object.fromEntries(Object.entries(fwd).slice(-3000));
    await sbUpsert(key, "app_meta", [{ key: "programCompleteForwarded", value: keep }]).catch(() => null);
    res.status(200).send(page("Sent", `<div class="card"><h1>Sent to ${escapeHtml(name)}</h1><p>${escapeHtml(out.athlete.name)} (${escapeHtml(out.athlete.email)}) has the results and your note, from ${escapeHtml(sender)}.</p></div>`));
    return;
  }
  const before = fwd[tag];
  const preview = buildHtml({ ...out, assignedBy: block.assignedBy, athleteView: { note: "", coach: coachName(coach) } });
  res.status(200).send(page(`Send to ${name}`, `
<div class="card"><h1>Send ${escapeHtml(name)} the results</h1>
<p>Goes to ${escapeHtml(out.athlete.email)} from ${escapeHtml(sender)}, with your note at the top.${before ? ` <b>Already sent ${escapeHtml(new Date(before.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }))}</b> — sending again sends another copy.` : ""}</p>
<form method="post" action="/api/program-complete-email"><input type="hidden" name="fwd" value="${escapeHtml(q.fwd)}">
<div class="label">Your note</div><textarea name="note" maxlength="4000">${escapeHtml(defaultNote(out))}</textarea>
<button type="submit">Send to ${escapeHtml(name)}</button></form></div>
<div class="label" style="margin-left:4px">What ${escapeHtml(name)} gets (below your note)</div>
<iframe srcdoc="${escapeHtml(preview)}" title="Preview"></iframe>`));
}
async function isSignedInCoach(bearerToken) {
  if (!bearerToken) return false;
  try {
    const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2Z2Z4d2h4Z2xmdGZ0bWx5ZGl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxMTc3NzcsImV4cCI6MjEwNTY5Mzc3N30.-g6HIvyDfsCIiVt4fIhswKqhLNMY8jqSDFbAN2pOHYs";
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${bearerToken}` } });
    return res.ok;
  } catch (e) {
    return false;
  }
}

// one block's result, from the database
async function resultFor(key, { athleteId, plan, block, programs, today }) {
  const program = programs.find((p) => p.id === block.programId);
  const [athleteRows, logRows, bwRows, testRows, assessRows, kpiRows] = await Promise.all([
    sbSelect(key, "athletes", `id=eq.${enc(athleteId)}&select=id,data`),
    sbAll(key, "athlete_logs", `athlete_id=eq.${enc(athleteId)}&program_id=eq.${enc(program.id)}&select=key,value`),
    sbAll(key, "athlete_logs", `athlete_id=eq.${enc(athleteId)}&key=like.bw-*&select=key,value`),
    sbAll(key, "force_tests", `athlete_id=eq.${enc(athleteId)}&select=date:data->>date,testType:data->>testType,jumpHeight:data->jumpHeight,relativePeakPower:data->relativePeakPower,rsiModified:data->rsiModified,systemWeight:data->systemWeight`),
    sbAll(key, "assessments", `athlete_id=eq.${enc(athleteId)}&select=data`),
    sbAll(key, "kpi_entries", `athlete_id=eq.${enc(athleteId)}&select=data`),
  ]);
  const log = { ...(((plan.programLog || {})[program.id]) || {}) };
  logRows.forEach((r) => { log[r.key] = r.value; });
  const ad = (athleteRows[0] && athleteRows[0].data) || {};
  const athlete = { id: athleteId, name: ad.name || `Athlete ${athleteId}`, email: String(ad.email || "").trim() || null };
  const name = (athleteRows[0] && athleteRows[0].data && athleteRows[0].data.name) || "";
  const kind = PR.kindOf(PR.templateOf(program, programs, name)) || "strength";
  // countermovement jumps only (see isCmjTest in store.js); his biomechanical assessments and monthly re-assessments
  const isCmj = (t) => { const ty = String(t.testType || "").trim().toLowerCase(); return !ty || ty === "countermovement jump" || ty === "cmj"; };
  const assessments = PR.perfTestsFrom(assessRows.map((x) => x.data).filter((d) => d && (!d.kind || d.kind === "reassess")));
  const r = PR.blockResult({ plan, block, program, kind, assessments, kpis: kpiRows.map((x) => x.data).filter(Boolean), log, forceTests: testRows.filter(isCmj).map((t) => ({ ...t, jumpHeight: Number(t.jumpHeight), relativePeakPower: t.relativePeakPower == null ? null : Number(t.relativePeakPower), rsiModified: t.rsiModified == null ? null : Number(t.rsiModified), systemWeight: t.systemWeight == null ? null : Number(t.systemWeight) })), weighins: PR.weighinsFrom(bwRows), today });
  return { athlete, program, r };
}

module.exports = async (req, res) => {
  // the "Send to the athlete" page: the signed link in the coach's email is its own permission
  if ((req.query && req.query.fwd) || (req.method === "POST" && req.body && req.body.fwd)) {
    try {
      await handleForward(req, res, requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
    } catch (e) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.status(500).send(page("Didn't send", `<div class="card"><h1>That didn't go through</h1><p>${escapeHtml(e.message || String(e))}</p></div>`));
    }
    return;
  }
  const auth = req.headers.authorization || "";
  const isCron = auth === `Bearer ${process.env.CRON_SECRET}`;
  const isManual = !isCron && (await isSignedInCoach(auth.replace(/^Bearer\s+/i, "")));
  if (!isCron && !isManual) { res.status(401).json({ error: "unauthorized" }); return; }
  const q = req.query || {};
  const preview = isManual && q.preview === "1";
  try {
    const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
    const now = todayCentral(), today = now.date;
    // Friday from 7 pm Central: this Friday's blocks. Otherwise (the morning run): catch-up only.
    const fridayEvening = now.weekday === "Fri" && now.hour >= 19;
    const [plans, programRows, sentRows] = await Promise.all([
      sbAll(key, "periodization", "select=athlete_id,data"),
      sbAll(key, "programs", "select=id,data"),
      sbSelect(key, "app_meta", "key=eq.programCompleteSent&select=value"),
    ]);
    const programs = programRows.map((r) => ({ ...r.data, id: r.id }));
    const sent = new Set((sentRows[0] && Array.isArray(sentRows[0].value) && sentRows[0].value) || []);
    // one block asked for by hand
    if (preview && q.athlete && q.block) {
      const row = plans.find((p) => String(p.athlete_id) === String(q.athlete)), plan = row && row.data;
      const block = plan && (plan.blocks || []).find((b) => String(b.id) === String(q.block));
      if (!block || !programs.find((p) => p.id === block.programId)) { res.status(404).json({ error: "no such block with a program" }); return; }
      const out = await resultFor(key, { athleteId: String(q.athlete), plan, block, programs, today });
      res.setHeader("Content-Type", "text/html; charset=utf-8"); res.status(200).send(buildHtml({ ...out, assignedBy: block.assignedBy, forward: { url: forwardUrl({ athleteId: q.athlete, blockId: block.id, coach: block.assignedBy }) } })); return;
    }
    // the blocks whose last Friday is today (from 7 pm) or was in the last three days, with a coach to tell, not sent yet
    const due = [];
    plans.forEach((row) => {
      const plan = row.data;
      if (!plan || !plan.startDate) return;
      (plan.blocks || []).forEach((b) => {
        if (!b.programId || !b.assignedBy) return;
        const program = programs.find((p) => p.id === b.programId);
        if (!PR.reportable(program) || !PR.kindOf(PR.templateOf(program, programs, ""))) return; // strength, speed and arm care only
        const fri = lastFriday(plan, b);
        const tag = `${row.athlete_id}:${b.id}`;
        const isDue = (fri < today || (fri === today && (fridayEvening || (preview && q.list === "1")))) && fri >= PR.addDays(today, -3);
        if (isDue && !sent.has(tag)) due.push({ athleteId: String(row.athlete_id), plan, block: b, tag, fri });
      });
    });
    if (preview && q.list === "1") { res.status(200).json({ ok: true, today, fridayEvening, due: due.map((d) => ({ athlete: d.athleteId, block: d.block.id, program: d.block.label, assignedBy: d.block.assignedBy, lastFriday: d.fri })) }); return; }
    if (!due.length) { res.status(200).json({ ok: true, sent: 0, reason: fridayEvening ? "no programs in their last week" : "nothing to catch up on" }); return; }
    if (preview) {
      const d = due[0], out = await resultFor(key, { ...d, programs, today });
      res.setHeader("Content-Type", "text/html; charset=utf-8"); res.status(200).send(buildHtml({ ...out, assignedBy: d.block.assignedBy, forward: { url: forwardUrl({ athleteId: d.athleteId, blockId: d.block.id, coach: d.block.assignedBy }) } })); return;
    }
    const results = [];
    const locs = await coachLocations(key);
    // a coach who turned this email off in Email settings (api/coach-emails.js) doesn't get it
    const prefRows = await sbSelect(key, "app_meta", "key=eq.coachEmailPrefs&select=value").catch(() => []);
    const prefs = (prefRows[0] && prefRows[0].value && typeof prefRows[0].value === "object" && prefRows[0].value) || {};
    for (const d of due) {
      try {
        const out = await resultFor(key, { ...d, programs, today });
        const pct = out.r.compliance == null ? "" : ` · ${Math.round(out.r.compliance * 100)}% compliance`;
        // a coach with no location set gets no emails: it comes to Kevin instead, saying whose it was
        const coach = String(d.block.assignedBy).toLowerCase();
        const to = (locs.get(coach) || []).length ? d.block.assignedBy : SEND_AS_EMAIL;
        const off = prefs[String(to).toLowerCase()];
        if (off && off.programComplete === false) { sent.add(d.tag); results.push({ athlete: d.athleteId, block: d.block.id, skipped: `${to} turned this email off` }); continue; }
        const subject = `${out.athlete.name} finished ${out.program.name}${pct}${to === d.block.assignedBy ? "" : ` (assigned by ${d.block.assignedBy}, who has no location set)`}`;
        await sendEmail({ to, subject, html: buildHtml({ ...out, assignedBy: d.block.assignedBy, forward: { url: forwardUrl({ athleteId: d.athleteId, blockId: d.block.id, coach: to }) } }) });
        await sbUpsert(key, "email_log", [{ sent_by: "system", to_email: to, subject, kind: "program_complete" }]).catch(() => null);
        sent.add(d.tag);
        results.push({ athlete: out.athlete.name, program: out.program.name, to });
      } catch (e) {
        results.push({ athlete: d.athleteId, block: d.block.id, error: e.message || String(e) });
      }
    }
    await sbUpsert(key, "app_meta", [{ key: "programCompleteSent", value: [...sent].slice(-3000) }]);
    res.status(200).json({ ok: true, sent: results.filter((r) => !r.error).length, results });
  } catch (e) {
    res.status(500).json({ error: e.message || String(e) });
  }
};
