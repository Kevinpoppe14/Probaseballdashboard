// Athlete messages — a remote athlete writes to their coach from the Messages tab of their phone app (athlete.html),
// see supabase/migration_034_athlete_messages.sql.
//
//   POST { action: "send", token, body }   checks the athlete's private link token, saves the message and emails
//        Kevin. The coach also gets it as a pop-up in the dashboard, Coach Mode and their phone app (athlete_inbox.js).
//   POST { action: "thread", token }       the conversation from the last 60 days, oldest first: the athlete's own
//        messages (read or not) and their coach's notes and replies (coach_messages, migration_029).
//   POST { action: "coach-send", athleteId, body } with the coach's sign-in (Authorization: Bearer)   a coach's
//        reply or new message: saved as a coach_messages row (it pops up on the athlete's app) and emailed to them.
//
// The phone is not signed in, so nothing in a request is trusted except the token, which is looked up here with the
// service-role key. Only athletes who train remotely can write, and at most DAILY_LIMIT messages a day.

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const APP_BASE_URL = "https://probaseballdashboard.vercel.app";
const SEND_AS_EMAIL = "kevin@dynamicsportstraining.com"; // same sender as the other emails
const COACH_EMAIL = "kevin@dynamicsportstraining.com"; // who the messages go to
const REMOTE_LOCATION = "DST Remote Training";
const DAILY_LIMIT = 30;
const MAX_LEN = 1000;
const THREAD_DAYS = 60;

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}
const sbHeaders = (key, extra) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra });
async function sbGet(key, table, query) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: sbHeaders(key) });
  if (!res.ok) throw new Error(`Supabase select ${table} failed: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function sendEmail({ to, subject, html }) {
  const { google } = require("googleapis");
  const creds = JSON.parse(requireEnv("GMAIL_SERVICE_ACCOUNT_JSON"));
  const jwtClient = new google.auth.JWT({ email: creds.client_email, key: creds.private_key, scopes: ["https://www.googleapis.com/auth/gmail.send"], subject: SEND_AS_EMAIL });
  const gmail = google.gmail({ version: "v1", auth: jwtClient });
  const encodeHeader = (s) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
  const lines = [`From: ${SEND_AS_EMAIL}`, `To: ${to}`, `Subject: ${encodeHeader(subject)}`, "MIME-Version: 1.0", 'Content-Type: text/html; charset="UTF-8"', "", html];
  const raw = Buffer.from(lines.join("\r\n"), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
}

// the athlete behind a token, or null
async function athleteFor(key, token) {
  if (!/^[0-9a-f]{32,128}$/.test(token)) return null;
  const [link] = await sbGet(key, "athlete_links", `token=eq.${token}&select=athlete_id,name`);
  if (!link) return null;
  const [row] = await sbGet(key, "athletes", `id=eq.${encodeURIComponent(link.athlete_id)}&select=data`);
  const data = (row && row.data) || {};
  return { id: String(link.athlete_id), name: data.name || link.name || "An athlete", remote: data.dstLocation === REMOTE_LOCATION };
}

async function send(key, body, res) {
  const who = await athleteFor(key, String(body.token || ""));
  if (!who || !who.remote) { res.status(403).json({ error: "Only athletes who train remotely can send messages." }); return; }
  const text = String(body.body || "").replace(/\r\n/g, "\n").trim().slice(0, MAX_LEN);
  if (!text) { res.status(400).json({ error: "Write a message first." }); return; }
  const since = new Date(Date.now() - 864e5).toISOString();
  const recent = await sbGet(key, "athlete_messages", `athlete_id=eq.${encodeURIComponent(who.id)}&created_at=gt.${encodeURIComponent(since)}&select=id`);
  if (recent.length >= DAILY_LIMIT) { res.status(429).json({ error: `That's ${DAILY_LIMIT} messages today. Try again tomorrow.` }); return; }

  const id = `am-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const row = { id, athlete_id: who.id, athlete_name: who.name, to_email: COACH_EMAIL, body: text };
  const ins = await fetch(`${SUPABASE_URL}/rest/v1/athlete_messages`, { method: "POST", headers: sbHeaders(key, { Prefer: "return=representation" }), body: JSON.stringify(row) });
  if (!ins.ok) throw new Error(`could not save the message: HTTP ${ins.status} ${await ins.text()}`);
  const [saved] = await ins.json();

  const html = [
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;line-height:1.5">`,
    `<p><strong>${esc(who.name)}</strong> sent you a message from their app:</p>`,
    `<p style="margin:10px 0;padding:10px 12px;background:#f4f4f4;border-left:3px solid #a52a34;white-space:pre-wrap">${esc(text)}</p>`,
    `<p><a href="${APP_BASE_URL}/" style="display:inline-block;padding:10px 16px;background:#a52a34;color:#fff;text-decoration:none;border-radius:6px;font-weight:bold">Open the dashboard to reply</a></p>`,
    `<p style="color:#666;font-size:12px">It also pops up in the dashboard, Coach Mode and your app until you read it on one of them. Your reply shows at the top of ${esc(who.name)}'s app and in their Messages.</p>`,
    `</div>`,
  ].join("");
  try {
    await sendEmail({ to: COACH_EMAIL, subject: `Message from ${who.name}`, html });
  } catch (e) {
    console.error("athlete-message email failed:", e.message || e); // the message is saved and pops up either way
  }
  res.status(200).json({ ok: true, message: { id, from: "me", body: text, at: (saved && saved.created_at) || new Date().toISOString(), read: false } });
}

async function thread(key, body, res) {
  const who = await athleteFor(key, String(body.token || ""));
  if (!who) { res.status(403).json({ error: "This link isn't valid." }); return; }
  const since = encodeURIComponent(new Date(Date.now() - THREAD_DAYS * 864e5).toISOString());
  const aid = encodeURIComponent(who.id);
  const [mine, theirs] = await Promise.all([
    sbGet(key, "athlete_messages", `athlete_id=eq.${aid}&created_at=gt.${since}&select=id,body,created_at,read_at&order=created_at.desc&limit=150`).catch(() => []),
    sbGet(key, "coach_messages", `athlete_id=eq.${aid}&created_at=gt.${since}&select=id,body,sender,created_at&order=created_at.desc&limit=150`).catch(() => []),
  ]);
  const list = [
    ...mine.map((m) => ({ id: m.id, from: "me", body: m.body, at: m.created_at, read: !!m.read_at })),
    ...theirs.map((m) => ({ id: m.id, from: "coach", body: m.body, sender: m.sender || "", at: m.created_at })),
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  res.status(200).json({ ok: true, remote: who.remote, messages: list });
}

// ---- a coach writes to an athlete (athlete_inbox.js: a reply, or a new message) -----------------------------------
// The coach is checked against Supabase's own auth endpoint, never taken from the body. The message is a
// coach_messages row (migration_029): it pops up on the athlete's app until they've seen it there. The athlete is
// emailed too, from the coach's own address (same Gmail delegation as the other emails), with a link to their app.
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2Z2Z4d2h4Z2xmdGZ0bWx5ZGl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxMTc3NzcsImV4cCI6MjEwNTY5Mzc3N30.-g6HIvyDfsCIiVt4fIhswKqhLNMY8jqSDFbAN2pOHYs";
const NAMES = { "kevin@dynamicsportstraining.com": "Kevin Poppe" };
const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
async function signedInCoach(bearer) {
  if (!bearer) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${bearer}` } });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.email ? u : null;
  } catch (e) { return null; }
}
async function sendEmailAs(from, { to, subject, html }) {
  const { google } = require("googleapis");
  const creds = JSON.parse(requireEnv("GMAIL_SERVICE_ACCOUNT_JSON"));
  const jwtClient = new google.auth.JWT({ email: creds.client_email, key: creds.private_key, scopes: ["https://www.googleapis.com/auth/gmail.send"], subject: from });
  const gmail = google.gmail({ version: "v1", auth: jwtClient });
  const encodeHeader = (s) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
  const lines = [`From: ${from}`, `To: ${to}`, `Subject: ${encodeHeader(subject)}`, "MIME-Version: 1.0", 'Content-Type: text/html; charset="UTF-8"', "", html];
  const raw = Buffer.from(lines.join("\r\n"), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
}

async function coachSend(key, req, body, res) {
  const coach = await signedInCoach(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
  if (!coach) { res.status(401).json({ error: "Sign in again, then send." }); return; }
  const athleteId = String(body.athleteId || "").trim();
  const text = String(body.body || "").replace(/\r\n/g, "\n").trim().slice(0, 500);
  if (!athleteId || !text) { res.status(400).json({ error: "Write a message first." }); return; }
  const [row] = await sbGet(key, "athletes", `id=eq.${encodeURIComponent(athleteId)}&select=data`);
  if (!row) { res.status(404).json({ error: "That athlete wasn't found." }); return; }
  const a = row.data || {};
  const email = String(coach.email).toLowerCase();
  const meta = coach.user_metadata || {};
  const sender = meta.name || meta.full_name || NAMES[email] || email.split("@")[0].replace(/^./, (c) => c.toUpperCase());

  const id = `cm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const ins = await fetch(`${SUPABASE_URL}/rest/v1/coach_messages`, { method: "POST", headers: sbHeaders(key, { Prefer: "return=minimal" }), body: JSON.stringify({ id, athlete_id: athleteId, body: text, sender }) });
  if (!ins.ok) throw new Error(`could not save the message: HTTP ${ins.status} ${await ins.text()}`);

  let emailed = false;
  const to = String(a.email || "").trim();
  if (emailRe.test(to)) {
    const [link] = await sbGet(key, "athlete_links", `athlete_id=eq.${encodeURIComponent(athleteId)}&select=token`).catch(() => []);
    const cubs = (a.cubsLook === true && a.team === "Chicago Cubs") || (a.rosterGroup === "cubs-40man" && (!a.dstLocation || a.cubsLook === true));
    const appUrl = link && link.token ? `${APP_BASE_URL}/athlete.html${cubs ? "?team=cubs" : ""}#${link.token}` : "";
    const remote = a.dstLocation === REMOTE_LOCATION;
    const first = String(a.name || "").trim().split(/\s+/)[0] || "there";
    const html = [
      `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;line-height:1.5">`,
      `<p>Hi ${esc(first)}, you have a new message from <strong>${esc(sender)}</strong>:</p>`,
      `<p style="margin:10px 0;padding:10px 12px;background:#f4f4f4;border-left:3px solid #a52a34;white-space:pre-wrap">${esc(text)}</p>`,
      appUrl ? `<p><a href="${appUrl}" style="display:inline-block;padding:10px 16px;background:#a52a34;color:#fff;text-decoration:none;border-radius:6px;font-weight:bold">Open your app</a></p>` : "",
      `<p style="color:#666;font-size:12px">It's also waiting for you in your app.${remote ? " Reply from the Messages tab at the bottom of your app." : ""}${appUrl ? " This link is your own private link: please don't share it." : ""}</p>`,
      `</div>`,
    ].join("");
    const from = /@dynamicsportstraining\.com$/.test(email) ? email : SEND_AS_EMAIL;
    try { await sendEmailAs(from, { to, subject: `New message from ${sender}`, html }); emailed = true; }
    catch (e) { console.error("athlete-message coach email failed:", e.message || e); }
  }
  res.status(200).json({ ok: true, id, emailed });
}

module.exports = async (req, res) => {
  try {
    if (req.method !== "POST") { res.status(405).json({ error: "method not allowed" }); return; }
    const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
    const body = req.body || {};
    if (body.action === "send") await send(key, body, res);
    else if (body.action === "thread") await thread(key, body, res);
    else if (body.action === "coach-send") await coachSend(key, req, body, res);
    else res.status(400).json({ error: "bad request" });
  } catch (e) {
    console.error("athlete-message failed:", e.message || e);
    res.status(500).json({ error: "Could not send. Check your connection and try again." });
  }
};
