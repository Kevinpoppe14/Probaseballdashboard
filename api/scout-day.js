// Pro Scout Day (scoutday.html, the public application; scout_day.js, the coaches' section).
//
// The public page can't read or write the tables itself (only DST staff can, see migration_036), so it goes through
// here, with the service key, and only for what an applicant needs:
//   GET  ?action=event                    -> { events: [open scout days, with each date's spots left] }
//   POST { action: "apply", eventId, answers, dates, website }
//        a DST athlete: saved as accepted (free). Anyone else: saved as card_pending, and the reply carries
//        { url }: Stripe's own page to save a card (Checkout, setup mode). The card is not charged.
//   POST { action: "card-saved", id, sessionId }   back from Stripe: the saved card noted, status pending
//   POST { action: "card-link", id }               another go at saving a card (they left Stripe's page without one)
//   POST { action: "paid", id, sessionId }         back from a payment link: paid, status accepted
// A coach (a signed-in dynamicsportstraining.com account, its Supabase session as the bearer token):
//   POST { action: "accept", id }      accepts and emails the player. With a fee: their saved card is charged
//        CHARGE_AFTER_DAYS later (the daily job, GET ?action=cron with CRON_SECRET), unless they ask not to be from the
//        email's link (waive-request); no card saved, a payment link emailed instead (status payment_due).
//   POST { action: "charge-now", id }  charges a waiting card now
//   POST { action: "waive-decide", id, approve }  Kevin only: approve (no card charge) or deny (charged now)
// The public page also sends { action: "waive-request", id, token, reason } (the acceptance email's link), emailed to
// Kevin. New applications are emailed to Kevin and every coach with a location (or the scout day's notifyLocations).
//
// Card numbers never come here: Stripe's page takes them and keeps them; this keeps Stripe's ids for the customer and
// the saved card. Needs STRIPE_SECRET_KEY (a restricted key: Customers, Checkout Sessions, SetupIntents,
// PaymentIntents and PaymentMethods, write) and SUPABASE_SERVICE_ROLE_KEY.

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2Z2Z4d2h4Z2xmdGZ0bWx5ZGl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxMTc3NzcsImV4cCI6MjEwNTY5Mzc3N30.-g6HIvyDfsCIiVt4fIhswKqhLNMY8jqSDFbAN2pOHYs";
const STAFF = /@dynamicsportstraining\.com$/i;
const LIVE = ["pending", "accepted", "payment_due"]; // the applications that hold a spot

// ---- Supabase, with the service key ------------------------------------------------------------------------
const sb = async (path, opts) => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const o = opts || {};
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: o.method || "GET",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  if (!r.ok) throw new Error(`Supabase HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
};
const getApp = async (id) => (await sb(`scout_applications?id=eq.${encodeURIComponent(id)}&select=*`))[0] || null;
const saveApp = (id, status, data) => sb(`scout_applications?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: { status, data, updated_at: new Date().toISOString() } });
const getEvent = async (id) => (await sb(`scout_events?id=eq.${encodeURIComponent(id)}&select=*`))[0] || null;

// ---- Stripe, by its REST API (form-encoded, nested keys as a[b][c]) -------------------------------------------
const flat = (obj, pre, out) => {
  Object.entries(obj).forEach(([k, v]) => {
    const key = pre ? `${pre}[${k}]` : k;
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? flat(x, `${key}[${i}]`, out) : out.push([`${key}[]`, String(x)])));
    else if (typeof v === "object") flat(v, key, out);
    else out.push([key, String(v)]);
  });
  return out;
};
const stripe = async (path, params, opts) => {
  const o = opts || {};
  const method = o.method || (params ? "POST" : "GET");
  const qs = method === "GET" && params ? `?${new URLSearchParams(flat(params, "", []))}` : "";
  const headers = { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" };
  if (o.idempotencyKey) headers["Idempotency-Key"] = o.idempotencyKey;
  const r = await fetch(`https://api.stripe.com/v1/${path}${qs}`, { method, headers, body: method === "GET" ? undefined : new URLSearchParams(flat(params || {}, "", [])) });
  const j = await r.json();
  if (!r.ok) { const e = new Error((j.error && j.error.message) || `Stripe HTTP ${r.status}`); e.stripe = j.error || {}; throw e; }
  return j;
};

const coachEmail = async (req) => {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.email && STAFF.test(u.email) ? u.email : null;
  } catch (e) { return null; }
};
const originOf = (req) => {
  const o = req.headers.origin;
  if (o && /^https:\/\/[a-z0-9.-]+$/i.test(o)) return o;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return `https://${host}`;
};
const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n || 300);
const rid = () => `app_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const money = (n) => `$${Number(n).toLocaleString("en-US")}`;

// the spots taken on each date of an event
const taken = async (eventId) => {
  const rows = await sb(`scout_applications?event_id=eq.${encodeURIComponent(eventId)}&status=in.(${LIVE.join(",")})&select=data`);
  const c = {};
  rows.forEach((r) => ((r.data && r.data.dates) || []).forEach((d) => { c[d] = (c[d] || 0) + 1; }));
  return c;
};

// a payment link for what's owed, when the saved card can't be charged (or there isn't one)
const payLink = async (req, app, amount, desc) => {
  const s = await stripe("checkout/sessions", {
    mode: "payment",
    customer: app.data.stripe && app.data.stripe.customer ? app.data.stripe.customer : undefined,
    customer_email: app.data.stripe && app.data.stripe.customer ? undefined : app.data.email || undefined,
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: Math.round(amount * 100), product_data: { name: desc } } }],
    success_url: `${req ? originOf(req) : APP_URL}/scoutday.html?paid=${app.id}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${req ? originOf(req) : APP_URL}/scoutday.html`,
    metadata: { application_id: app.id },
    payment_intent_data: { metadata: { application_id: app.id }, description: desc },
  });
  return s.url;
};

// the 30 MLB clubs, by a word in their name that no other club shares; an organization's MLB club, or ""
const MLB = ["Diamondbacks", "Athletics", "Braves", "Orioles", "Red Sox", "Cubs", "White Sox", "Reds", "Guardians", "Rockies", "Tigers", "Astros", "Royals", "Angels", "Dodgers", "Marlins", "Brewers", "Twins", "Mets", "Yankees", "Phillies", "Pirates", "Padres", "Giants", "Mariners", "Cardinals", "Rays", "Rangers", "Blue Jays", "Nationals"];
const mlbClub = (org) => {
  const o = String(org || "");
  if (/white sox/i.test(o)) return "White Sox";
  if (/red sox/i.test(o)) return "Red Sox";
  if (/samsung|kbo|npb|lions \(/i.test(o)) return "";
  return MLB.find((m) => !/sox/i.test(m) && new RegExp(`\\b${m}\\b`, "i").test(o)) || "";
};

// ---- email (Gmail as Kevin, by domain-wide delegation: the same setup as api/weekly-roster-email.js) --------------
const KEVIN = "kevin@dynamicsportstraining.com";
const INFO = "info@dynamicsportstraining.com"; // the address players see and reply to (scouts and staff get Kevin)
const APP_URL = "https://probaseballdashboard.vercel.app";
const CHARGE_AFTER_DAYS = 2; // an accepted player's card is charged this long after the acceptance email
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// A message formatted in the dashboard's editor is HTML. Only what the editor makes is kept: bold, italics, underline,
// text color, links (web and mailto), lists, paragraphs and line breaks. Every other tag goes (its text stays),
// script and style blocks go whole, and of the attributes only a link's address and these styles are kept.
const RICH_TAGS = /^(b|strong|i|em|u|br|p|div|span|font|a|ul|ol|li)$/;
const isRich = (s) => /<\/?(b|strong|i|em|u|br|p|div|span|font|a|ul|ol|li)\b/i.test(s || "");
const cleanStyle = (st) => String(st || "").split(";").map((d) => d.split(":").map((x) => x.trim().toLowerCase()))
  .filter(([k, v]) => /^(color|font-weight|font-style|text-decoration|text-decoration-line)$/.test(k || "") && /^[#\w\s(),.%-]+$/.test(v || "") && !/url|expression/.test(v))
  .map(([k, v]) => `${k}:${v}`).join(";");
const cleanHtml = (html) => String(html || "")
  .replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|iframe|object|embed|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
  .replace(/<\/?([a-zA-Z0-9]+)\b([^>]*)>/g, (m, tag, attrs) => {
    const t = tag.toLowerCase();
    if (!RICH_TAGS.test(t)) return "";
    if (m[1] === "/") return t === "br" ? "" : `</${t === "font" ? "span" : t}>`;
    const attr = (n) => { const x = attrs.match(new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")); return x ? (x[2] || x[3] || x[4] || "") : ""; };
    if (t === "br") return "<br>";
    if (t === "a") { const h = attr("href").replace(/&amp;/g, "&").trim(); return /^(https?:\/\/|mailto:)/i.test(h) ? `<a href="${esc(h)}">` : "<a>"; }
    const style = cleanStyle(t === "font" && attr("color") ? `color:${attr("color")}` : attr("style"));
    return `<${t === "font" ? "span" : t}${style ? ` style="${style}"` : ""}>`;
  });
// how players and scouts reach DST about the scout day: at the bottom of every email to them, and on the public pages
const CONTACT_HTML = `<p style="margin-top:18px;font-size:13px;color:#666">Questions? Email <a href="mailto:${INFO}">${INFO}</a> or call <a href="tel:+17138992114,3">(713) 899-2114, extension 3</a> (DST North).</p>`;
// Every email comes from info@ (Gmail as info@, by the same delegation), replies to info@. If Google won't send as
// info@, it goes out from Kevin's mailbox instead, so no email is lost. Returns the address it went from.
// The email history (the dashboard's Scout Day tab, Email history): one scout_events row of its own holding every
// Scout Day email, newest first, the last 1,500. A send from the Send tab is one entry, with everyone it went to (the
// page's batch id gathers its calls into it); every other email is its own entry. Writes go one at a time.
const HISTORY_ID = "sd_history";
let historyChain = Promise.resolve();
const textOf = (html) => String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|tr|div)>/gi, "\n").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*/g, "\n\n").trim();
const logMail = (entry) => (historyChain = historyChain.then(async () => {
  try {
    const row = (await sb(`scout_events?id=eq.${HISTORY_ID}&select=data`))[0];
    const list = (row && row.data && row.data.entries) || [];
    const i = entry.batch ? list.findIndex((x) => x.batch === entry.batch) : -1;
    const next = i >= 0 ? list.map((x, j) => (j === i ? { ...x, to: [...x.to, ...entry.to], failed: [...(x.failed || []), ...(entry.failed || [])] } : x))
      : [{ id: `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...entry }, ...list].slice(0, 1500);
    if (row) await sb(`scout_events?id=eq.${HISTORY_ID}`, { method: "PATCH", body: { data: { entries: next } } });
    else await sb("scout_events", { method: "POST", body: { id: HISTORY_ID, data: { entries: next } } });
  } catch (e) { console.error("scout-day: email history", e.message); }
}));
// sends, then records it in the history (unless log is false: the Send tab's emails are recorded together, per send)
const sendMail = async (mail) => {
  const via = await sendRaw(mail);
  if (mail.log !== false) await logMail({ at: new Date().toISOString(), kind: mail.kind || "Email", to: [].concat(mail.to), subject: mail.subject, text: textOf(mail.html).slice(0, 3000), via, eventId: mail.eventId || "" });
  return via;
};
const sendRaw = async ({ to, subject, html, replyTo }) => {
  const { google } = require("googleapis");
  const creds = JSON.parse(process.env.GMAIL_SERVICE_ACCOUNT_JSON || "{}");
  const head = (s) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
  // players and scouts get the contact line at the bottom; the notes to DST staff don't
  const outside = [].concat(to).some((x) => !/@dynamicsportstraining\.com$/i.test(String(x).trim()));
  const go = async (as) => {
    const auth = new google.auth.JWT({ email: creds.client_email, key: creds.private_key, scopes: ["https://www.googleapis.com/auth/gmail.send"], subject: as });
    const mime = [`From: Dynamic Sports Training <${as}>`, `To: ${[].concat(to).join(", ")}`, `Reply-To: ${replyTo || INFO}`, `Subject: ${head(subject)}`, "MIME-Version: 1.0", 'Content-Type: text/html; charset="UTF-8"', "",
      `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:600px">${html}${outside ? CONTACT_HTML : ""}</div>`].join("\r\n");
    const raw = Buffer.from(mime, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await google.gmail({ version: "v1", auth }).users.messages.send({ userId: "me", requestBody: { raw } });
    return as;
  };
  try { return await go(INFO); } catch (e) {
    console.error("scout-day: couldn't send as info@, sending from Kevin's mailbox:", e.message);
    return go(KEVIN);
  }
};
// an email that mustn't stop what it's about (an application saved, a card charged) if it fails
const notify = async (mail) => {
  try { await sendMail(mail); return true; } catch (e) {
    console.error("scout-day email failed:", mail.subject, e.message);
    await logMail({ at: new Date().toISOString(), kind: mail.kind || "Email", to: [], failed: [].concat(mail.to), error: e.message, subject: mail.subject, eventId: mail.eventId || "" });
    return false;
  }
};

const place = (ev) => (ev && (ev.data.location || ev.data.name)) || "Pro Scout Day";
const longDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const dayList = (dates) => (dates || []).map(longDay).join(" and ");
const chargeDay = (iso) => new Date(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" });

// ---- "Add to your calendar" in the emails: a Google Calendar link and an .ics file (Apple, Outlook) per date, the
// file with a reminder the day before. Times are the scout day's local time: Arizona's own, Central otherwise (or
// the scout day's timeZone, if one is set).
const tzOf = (ev) => (ev && ev.data.timeZone) || (/\b(AZ|Arizona)\b/i.test(`${ev && ev.data.location} ${ev && ev.data.address}`) ? "America/Phoenix" : "America/Chicago");
// a wall-clock time in a time zone, as a UTC Date
const zoned = (date, hm, tz) => {
  const [y, m, d] = date.split("-").map(Number), [h, mi] = String(hm || "10:00").split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess - (shown - guess));
};
const utcStamp = (dt) => dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dayOf = (ev, date) => ((ev && ev.data.dates) || []).find((x) => x.date === date) || { date, start: "10:00", end: "13:00" };
const calTitle = (ev) => `${(ev && ev.data.name) || "Pro Scout Day"} (DST)`;
const calWhere = (ev) => [ev && ev.data.location, ev && ev.data.address].filter(Boolean).join(", ");
// a player's own time on the mound (slot), instead of the whole day, when one is given
const plusMin = (hm, n) => { const [h, m] = hm.split(":").map(Number), t = h * 60 + m + n; return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
const slotSpan = (ev, date, slot) => { const x = dayOf(ev, date); return slot ? [slot, plusMin(slot, Number(x.slotMinutes) || 15)] : [x.start, x.end || "13:00"]; };
const gcalUrl = (ev, date, slot) => {
  const tz = tzOf(ev), [from, to] = slotSpan(ev, date, slot);
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: `${calTitle(ev)}${slot ? ": my time on the mound" : ""}`, dates: `${utcStamp(zoned(date, from, tz))}/${utcStamp(zoned(date, to, tz))}`, location: calWhere(ev), details: `Dynamic Sports Training · ${APP_URL}` })}`;
};
const icsUrl = (ev, date, slot) => `${APP_URL}/api/scout-day?action=ics&e=${encodeURIComponent(ev.id)}&d=${date}${slot ? `&t=${slot}` : ""}`;
// every upcoming date of these scout days, in date order, each with both links (and its place when there's more
// than one scout day)
const calendarAllHtml = (evs) => {
  const today = new Date().toISOString().slice(0, 10);
  const rows = evs.flatMap((e) => (e.data.dates || []).filter((x) => x.date >= today).map((x) => ({ e, d: x.date }))).sort((a, b) => a.d.localeCompare(b.d));
  if (!rows.length) return "";
  return `<p style="margin:18px 0;padding:12px 14px;background:#f5f5f5;border-radius:8px;font-size:14px"><b>Add to your calendar</b><br>${rows.map(({ e, d }) =>
    `${esc(longDay(d))}${evs.length > 1 ? ` (${esc(String(e.data.location || e.data.name || "").split("(")[0].trim())})` : ""}: <a href="${esc(gcalUrl(e, d))}">Google Calendar</a> · <a href="${esc(icsUrl(e, d))}">Apple / Outlook</a>`).join("<br>")}</p>`;
};
// the dates (YYYY-MM-DD) still to come, each with both links
const calendarHtml = (ev, dates) => {
  const today = new Date().toISOString().slice(0, 10);
  const list = (dates || []).filter((d) => d >= today);
  if (!ev || !list.length) return "";
  return `<p style="margin:18px 0;padding:12px 14px;background:#f5f5f5;border-radius:8px;font-size:14px"><b>Add to your calendar</b><br>${list.map((d) =>
    `${esc(longDay(d))}: <a href="${esc(gcalUrl(ev, d))}">Google Calendar</a> · <a href="${esc(icsUrl(ev, d))}">Apple / Outlook</a>`).join("<br>")}</p>`;
};

// Kevin, plus every coach with a location on their coach record (the athletes table, rosterGroup "coaches"): all of
// them, or only those at the scout day's "notify" locations when it has some set
const staffFor = async (ev) => {
  const out = new Set([KEVIN]);
  try {
    const want = (ev && ev.data.notifyLocations) || [];
    const recs = (await sb("athletes?select=data&data->>rosterGroup=eq.coaches")).map((r) => r.data || {})
      .filter((c) => Array.isArray(c.coachLocations) && c.coachLocations.filter(Boolean).length && (!want.length || c.coachLocations.some((l) => want.includes(l))));
    let users = null;
    for (const c of recs) {
      let email = c.coachEmail;
      if (!email && c.coachUserId) {
        if (!users) {
          const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
          const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
          users = r.ok ? (await r.json()).users || [] : [];
        }
        const u = users.find((x) => x.id === c.coachUserId);
        email = u && u.email;
      }
      if (email && /@/.test(email) && !/^test@test\.com$/i.test(email)) out.add(email.toLowerCase());
    }
  } catch (e) { console.error("scout-day: coach list failed", e.message); }
  return [...out];
};

const row = (k, v) => (v ? `<tr><td style="padding:3px 12px 3px 0;color:#666;vertical-align:top">${esc(k)}</td><td style="padding:3px 0">${esc(v)}</td></tr>` : "");
// to Kevin and the coaches: a new application, all its answers
const tellStaff = async (ev, app, headline) => {
  const d = app.data;
  return notify({
    kind: "To staff: new application", eventId: ev && ev.id,
    to: await staffFor(ev),
    subject: `Scout Day application: ${d.fullName} (${place(ev)}, ${(d.dates || []).map((x) => longDay(x).replace(/^\w+, /, "")).join(" & ")})`,
    html: `<p><b>${esc(d.fullName)}</b> applied for ${esc(place(ev))}: ${esc(dayList(d.dates))}.</p><p>${esc(headline)}</p>
      <table style="font-size:14px;border-collapse:collapse">${row("DST athlete", d.dst ? d.dstLocation : "No")}${row("Position", `${d.position || ""}${d.throws ? ` (${d.bats || "?"}/${d.throws})` : ""}`)}${row("Age", d.age)}${row("Height / weight", [d.height, d.weight].filter(Boolean).join(" / "))}
      ${row("Highest level", d.highestLevel)}${row("Most recent", d.recentLevel)}${row("Type", d.pitchType)}${row("Arsenal", (d.arsenal || []).join(", "))}${row("Preferred times", (d.preferredSlots || []).join(", "))}
      ${row("Agent", [d.agent, d.agency && `(${d.agency})`, d.agentEmail, d.agentPhone].filter(Boolean).join(" "))}${row("Email", d.email)}${row("Phone", d.phone)}${row("Video", d.videoLink)}${row("Notes", d.notes)}${row("Questions", d.questions)}</table>
      <p><a href="${APP_URL}">Open the dashboard</a> (Scout Day tab)${app.status === "accepted" ? "" : " to accept or decline"}.</p>`,
  });
};
// to the player: they're in
const tellAccepted = (ev, app, fee, chargeAt, token) => {
  const d = app.data, first = (d.fullName || "").split(" ")[0];
  const where = `${esc(place(ev))}${ev && ev.data.address ? `, ${esc(ev.data.address)}` : ""}`;
  const pay = !fee ? "" : `<p>The card you saved with your application will be charged <b>${money(fee)}</b> on <b>${chargeDay(chargeAt)}</b>.</p>
    <p>If there's a reason you don't want your card charged (for example, you'd rather pay cash), <a href="${APP_URL}/scoutday.html?waive=${app.id}&t=${token}">tell us here</a> before then. Your card won't be charged while we look at it.</p>`;
  return notify({
    kind: "Acceptance", eventId: ev && ev.id,
    to: d.email, replyTo: INFO,
    subject: `You're accepted: ${(ev && ev.data.name) || "Pro Scout Day"}`,
    html: `<p>Hi ${esc(first)},</p><p>You're accepted for the ${esc((ev && ev.data.name) || "Pro Scout Day")} at ${where} on <b>${esc(dayList(d.dates))}</b>.</p>${pay}${calendarHtml(ev, d.dates)}
      <p><b>This confirms that you're participating. It doesn't lock in a time slot.</b> Your time slot comes in a separate email once the schedule is set, and it can still change before the scout day, so keep an eye on your inbox. We take the times you asked for into account${/Live|Half/.test(d.pitchType || "") ? ", and live at-bats depend on hitters being available that day" : ""}.</p>
      <p>Questions? Just reply to this email.</p><p>Kevin Poppe<br>Dynamic Sports Training</p>`,
  });
};
// to the player: their time on the mound for a date, or that it changed (was: the time they'd been sent before)
const ampm = (hm) => { const [h, m] = hm.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "a.m." : "p.m."}`; };
const tellSlot = (ev, app, date, slot, was) => {
  const d = app.data, first = (d.fullName || "").split(" ")[0], day = longDay(date);
  const where = `${esc(place(ev))}${ev && ev.data.address ? `, ${esc(ev.data.address)}` : ""}`;
  return notify({
    kind: was ? "Time slot changed" : "Time slot", eventId: ev && ev.id,
    to: d.email, replyTo: INFO,
    subject: was ? `Your time slot changed: ${day}, now ${ampm(slot)}` : `Your time slot: ${day}, ${ampm(slot)}`,
    html: `<p>Hi ${esc(first)},</p>
      ${was ? `<p><b>Your time slot has changed.</b> On <b>${esc(day)}</b> you're now on the mound at <b>${ampm(slot)}</b> (it was ${ampm(was)}).</p>`
        : `<p>Here's your time slot for the ${esc((ev && ev.data.name) || "Pro Scout Day")}: on <b>${esc(day)}</b> you're on the mound at <b>${ampm(slot)}</b></p>`}
      <p><b>That's your time on the mound, not your arrival time.</b> Please arrive with enough time to stretch, throw and get fully warmed up before then. Warm-up pitches are thrown on a second mound, so you'll be ready to go when it's your turn.</p>
      <p>Time slots can still change before the scout day. If yours does, we'll email you right away, so keep an eye on your inbox (and spam folder).</p>
      <p>Where: ${where}</p>
      <p style="margin:18px 0;padding:12px 14px;background:#f5f5f5;border-radius:8px;font-size:14px"><b>Add your time to your calendar</b><br><a href="${esc(gcalUrl(ev, date, slot))}">Google Calendar</a> · <a href="${esc(icsUrl(ev, date, slot))}">Apple / Outlook</a></p>
      <p>Questions? Just reply to this email.</p><p>Kevin Poppe<br>Dynamic Sports Training</p>`,
  });
};
const tellPayLink = (ev, app, fee, url) => notify({
  kind: "Payment link", eventId: ev && ev.id,
  to: app.data.email, replyTo: INFO,
  subject: `Payment for the ${(ev && ev.data.name) || "Pro Scout Day"}`,
  html: `<p>Hi ${esc((app.data.fullName || "").split(" ")[0])},</p><p>We couldn't charge the card saved with your application. To hold your spot at ${esc(place(ev))} (${esc(dayList(app.data.dates))}), please pay the <b>${money(fee)}</b> registration here:</p>
    <p><a href="${url}">Pay ${money(fee)}</a></p><p>Questions? Just reply to this email.</p><p>Kevin Poppe<br>Dynamic Sports Training</p>`,
});

// charge an accepted player's saved card; if it can't be (declined, needs the player's approval, no card), a payment
// link instead, emailed to them, status payment_due
const chargeApp = async (app, ev, by) => {
  const d = app.data || {};
  const fee = Number(d.fee) || (Number(ev && ev.data.feePerDate) || 0) * (d.dates || []).length;
  const desc = `${(ev && ev.data.name) || "Pro Scout Day"}: ${d.fullName} (${(d.dates || []).join(", ")})`;
  const st = { ...(d.stripe || {}) };
  if (st.customer && st.paymentMethod) {
    try {
      const pi = await stripe("payment_intents", {
        amount: Math.round(fee * 100), currency: "usd", customer: st.customer, payment_method: st.paymentMethod,
        off_session: true, confirm: true, description: desc, receipt_email: d.email || undefined, metadata: { application_id: app.id },
      }, { idempotencyKey: `scout-charge-${app.id}-${fee}` });
      if (pi.status === "succeeded") {
        st.paymentIntent = pi.id;
        await saveApp(app.id, "accepted", { ...d, fee, stripe: st, paid: { amount: fee, at: new Date().toISOString(), via: "saved card" }, charge: { ...(d.charge || {}), state: "charged", by } });
        return { status: "accepted", charged: fee };
      }
    } catch (e) {
      st.lastError = e.message;
      if (e.stripe && e.stripe.payment_intent) st.paymentIntent = e.stripe.payment_intent.id;
    }
  }
  const url = await payLink(null, app, fee, desc);
  st.payUrl = url;
  await saveApp(app.id, "payment_due", { ...d, fee, stripe: st, charge: { ...(d.charge || {}), state: "link", by } });
  const emailed = await tellPayLink(ev, app, fee, url);
  return { status: "payment_due", url, emailed, reason: st.lastError || (st.paymentMethod ? "" : "No card was saved with the application."), amount: money(fee) };
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { res.status(500).json({ error: "The server isn't set up yet." }); return; }
  const body = req.method === "POST" ? (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {}) : {};
  const action = (req.query && req.query.action) || body.action;
  try {
    // ---- the open scout days, for the application page -------------------------------------------------------
    if (req.method === "GET" && action === "event") {
      const rows = await sb("scout_events?select=id,data&order=created_at.desc");
      const open = rows.filter((r) => r.data && r.data.open);
      const events = await Promise.all(open.map(async (r) => {
        const c = await taken(r.id);
        const d = r.data;
        return {
          id: r.id, slug: d.slug || "", name: d.name || "Pro Scout Day", location: d.location || "", address: d.address || "", intro: d.intro || "",
          headline: d.headline || "", pitch: d.pitch || "", feePerDate: Number(d.feePerDate) || 0, contact: d.contact || "", rsvpOpen: d.rsvpOpen !== false,
          dates: (d.dates || []).map((x) => {
            const cap = Number(x.capacity) || 0, left = cap ? Math.max(0, cap - (c[x.date] || 0)) : null;
            return { date: x.date, start: x.start, end: x.end, slotMinutes: x.slotMinutes, capacity: cap || null, left, full: cap ? left === 0 : false };
          }),
        };
      }));
      // how many MLB clubs the scout list reaches (for the page's "scouts from N MLB organizations"): counted, not claimed
      let mlbOrgs = 0;
      try {
        const orgs = new Set((await sb("scouts?select=data")).map((s) => s.data || {}).filter((s) => !/outdated/i.test(s.status || "")).map((s) => mlbClub(s.organization)).filter(Boolean));
        mlbOrgs = orgs.size;
      } catch (e) { /* the page says it without a number */ }
      res.status(200).json({ events, mlbOrgs });
      return;
    }
    // ---- a scout day date as a calendar file (the "Apple / Outlook" link in the emails), reminder the day before ----
    if (req.method === "GET" && action === "ics") {
      const ev = await getEvent(clean(req.query.e, 60));
      const date = clean(req.query.d, 10);
      if (!ev || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(ev.data.dates || []).some((x) => x.date === date)) { res.status(404).send("Not found"); return; }
      const tz = tzOf(ev), slot = /^\d{2}:\d{2}$/.test(String(req.query.t || "")) ? req.query.t : "";
      const [from, to] = slotSpan(ev, date, slot);
      const t = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
      const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Dynamic Sports Training//Pro Scout Day//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
        "BEGIN:VEVENT", `UID:${ev.id}-${date}${slot ? `-${slot.replace(":", "")}` : ""}@dynamicsportstraining.com`, `DTSTAMP:${utcStamp(new Date())}`,
        `DTSTART:${utcStamp(zoned(date, from, tz))}`, `DTEND:${utcStamp(zoned(date, to, tz))}`,
        `SUMMARY:${t(`${calTitle(ev)}${slot ? ": my time on the mound" : ""}`)}`, `LOCATION:${t(calWhere(ev))}`, `DESCRIPTION:${t(`Dynamic Sports Training · ${APP_URL}`)}`,
        "BEGIN:VALARM", "TRIGGER:-P1D", "ACTION:DISPLAY", `DESCRIPTION:${t(`Tomorrow: ${calTitle(ev)}`)}`, "END:VALARM",
        "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="scout-day-${date}.ics"`);
      res.status(200).send(ics);
      return;
    }

    // ---- scouts: the scout days they can RSVP for (upcoming, RSVPs not turned off) --------------------------------
    if (req.method === "GET" && action === "rsvp-events") {
      const today = new Date().toISOString().slice(0, 10);
      const rows = await sb("scout_events?select=id,data&order=created_at.desc");
      const events = rows.filter((r) => r.data && r.data.rsvpOpen !== false && (r.data.dates || []).some((d) => d.date >= today)).map((r) => ({
        id: r.id, slug: r.data.slug || "", name: r.data.name || "Pro Scout Day", location: r.data.location || "", address: r.data.address || "",
        dates: (r.data.dates || []).filter((d) => d.date >= today).map((d) => ({ date: d.date, start: d.start, end: d.end })),
      }));
      res.status(200).json({ events });
      return;
    }

    // ---- the daily job (Vercel Cron, CRON_SECRET): charge the accepted players whose card is due ----------------
    if (req.method === "GET" && action === "cron") {
      if ((req.headers.authorization || "") !== `Bearer ${process.env.CRON_SECRET}`) { res.status(401).json({ error: "unauthorized" }); return; }
      if (!process.env.STRIPE_SECRET_KEY) { res.status(200).json({ skipped: "no STRIPE_SECRET_KEY" }); return; }
      const due = (await sb("scout_applications?status=eq.accepted&select=*"))
        .filter((a) => a.data && a.data.charge && a.data.charge.state === "scheduled" && new Date(a.data.charge.chargeAt) <= new Date());
      const done = [];
      for (const a of due) {
        try { done.push({ id: a.id, ...(await chargeApp(a, await getEvent(a.event_id), "daily job")) }); } catch (e) { done.push({ id: a.id, error: e.message }); }
      }
      res.status(200).json({ due: due.length, done: done.map((x) => ({ id: x.id, status: x.status, error: x.error })) });
      return;
    }
    if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }

    // ---- a scout's RSVP: on the scout list (added, or their entry updated), a confirmation to them, a note to Kevin -
    if (action === "rsvp") {
      if (body.website) { res.status(200).json({ ok: true }); return; } // the hidden field a bot fills in
      const a = body.answers || {};
      const s = {};
      ["name", "organization", "title", "email", "phone", "notes"].forEach((k) => { s[k] = clean(a[k], k === "notes" ? 1000 : 200); });
      s.email = s.email.toLowerCase();
      const attendees = Math.max(1, Math.min(10, Number(a.attendees) || 1));
      if (!s.name || !s.organization || !/^\S+@\S+\.\S+$/.test(s.email)) { res.status(400).json({ error: "Please fill in your name, team and email." }); return; }
      const picks = (Array.isArray(body.picks) ? body.picks : []).slice(0, 10);
      const byEvent = {};
      for (const p of picks) {
        const evId = clean(p.eventId, 80), date = clean(p.date, 10);
        if (!byEvent[evId]) byEvent[evId] = await getEvent(evId);
        if (byEvent[evId] && (byEvent[evId].data.dates || []).some((d) => d.date === date)) (byEvent[evId].picked = byEvent[evId].picked || []).push(date);
      }
      const evs = Object.values(byEvent).filter((e) => e && e.picked && e.picked.length);
      if (!evs.length) { res.status(400).json({ error: "Pick at least one date you plan to attend." }); return; }
      const now = new Date().toISOString();
      const rsvps = evs.map((e) => ({ eventId: e.id, dates: e.picked, attendees, notes: s.notes, at: now }));
      const found = (await sb(`scouts?select=*&data->>email=eq.${encodeURIComponent(s.email)}`))[0];
      if (found) {
        const d = found.data || {};
        const keep = (d.rsvps || []).filter((r) => !rsvps.some((n) => n.eventId === r.eventId));
        await sb(`scouts?id=eq.${encodeURIComponent(found.id)}`, { method: "PATCH", body: { data: { ...d, name: s.name || d.name, organization: s.organization || d.organization, title: s.title || d.title, phone: s.phone || d.phone, status: /outdated/i.test(d.status || "") ? "Scout" : d.status || "Scout", rsvps: [...keep, ...rsvps] } } });
      } else {
        await sb("scouts", { method: "POST", body: { id: `sc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, data: { name: s.name, organization: s.organization, title: s.title, email: s.email, phone: s.phone, status: "Scout", list: mlbClub(s.organization) ? "MLB scouts" : "", note: "Added by the scout RSVP form", rsvps } } });
      }
      const lines = evs.map((e) => `<li><b>${esc(place(e))}</b>: ${esc(dayList(e.picked))}${e.data.address ? `<br><span style="color:#666">${esc(e.data.address)}</span>` : ""}</li>`).join("");
      await Promise.all([
        notify({ kind: "Scout RSVP confirmation", eventId: evs[0].id, to: s.email, subject: `You're on the list: ${(evs[0].data.name) || "Pro Scout Day"}`,
          html: `<p>Hi ${esc(s.name.split(" ")[0])},</p><p>Thanks for letting us know you're coming. We have you down for:</p><ul>${lines}</ul>${evs.map((e) => calendarHtml(e, e.picked)).join("")}<p>We'll send the player schedule before the scout day. Questions? Just reply to this email.</p><p>Kevin Poppe<br>Dynamic Sports Training</p>` }),
        notify({ kind: "To staff: scout RSVP", eventId: evs[0].id, to: KEVIN, subject: `Scout RSVP: ${s.name} (${s.organization})`,
          html: `<p><b>${esc(s.name)}</b>${s.title ? `, ${esc(s.title)}` : ""}, ${esc(s.organization)} is coming${attendees > 1 ? ` (${attendees} people)` : ""}:</p><ul>${lines}</ul>
            <table style="font-size:14px">${row("Email", s.email)}${row("Phone", s.phone)}${row("Notes", s.notes)}</table><p>${found ? "They were already on the scout list (updated)." : "Added to the scout list."} <a href="${APP_URL}">Open the dashboard</a> (Scout Day tab).</p>` }),
      ]);
      res.status(200).json({ ok: true, events: evs.map((e) => ({ name: e.data.name, location: place(e), dates: e.picked })) });
      return;
    }

    // ---- an application ---------------------------------------------------------------------------------------
    if (action === "apply") {
      if (body.website) { res.status(200).json({ ok: true }); return; } // the hidden field a bot fills in
      const ev = await getEvent(clean(body.eventId, 80));
      if (!ev || !ev.data.open) { res.status(400).json({ error: "Applications for this scout day are closed." }); return; }
      const a = body.answers || {};
      const answers = {};
      ["fullName", "email", "phone", "age", "dstLocation", "highestLevel", "recentLevel", "position", "bats", "throws", "height", "weight", "agent", "agency", "agentEmail", "agentPhone", "pitchType", "notes", "questions", "videoLink"].forEach((k) => { answers[k] = clean(a[k], k === "notes" || k === "questions" ? 2000 : 300); });
      answers.arsenal = (Array.isArray(a.arsenal) ? a.arsenal : []).map((x) => clean(x, 40)).filter(Boolean).slice(0, 15);
      answers.preferredSlots = (Array.isArray(a.preferredSlots) ? a.preferredSlots : []).map((x) => clean(x, 10)).filter(Boolean).slice(0, 8);
      if (!answers.fullName || !/^\S+@\S+\.\S+$/.test(answers.email) || !answers.phone) { res.status(400).json({ error: "Please fill in your name, email and phone number." }); return; }
      const valid = new Set((ev.data.dates || []).map((d) => d.date));
      const dates = (Array.isArray(body.dates) ? body.dates : []).filter((d) => valid.has(d));
      if (!dates.length) { res.status(400).json({ error: "Pick at least one date." }); return; }
      const c = await taken(ev.id);
      const full = (ev.data.dates || []).filter((d) => dates.includes(d.date) && d.capacity && (c[d.date] || 0) >= Number(d.capacity));
      if (full.length) { res.status(400).json({ error: `${full.map((d) => d.date).join(" and ")} ${full.length > 1 ? "are" : "is"} full. Pick another date.` }); return; }
      const dst = !!answers.dstLocation && !/^(no|none|n\/a|not)/i.test(answers.dstLocation);
      const fee = dst ? 0 : (Number(ev.data.feePerDate) || 0) * dates.length;
      const id = rid();
      const data = { ...answers, dates, dst, fee, stripe: {}, submittedAt: new Date().toISOString() };
      // the player's agent goes onto the Agents list (Scouts tab; the agents' announcement on the Send tab), unless
      // that email is already on it. Never holds up the application.
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers.agentEmail)) answers.agentEmail = data.agentEmail = "";
      if (answers.agentEmail) {
        try {
          const ae = answers.agentEmail.toLowerCase();
          const found = (await sb(`scouts?select=id&data->>email=ilike.${encodeURIComponent(ae)}`))[0];
          if (!found) await sb("scouts", { method: "POST", body: { id: `sc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, data: { name: answers.agent, organization: answers.agency, email: ae, phone: answers.agentPhone, status: "Industry", list: "Agents", note: `From ${answers.fullName}'s Scout Day application` } } });
        } catch (e) { console.error("scout-day: couldn't save the agent", e.message); }
      }
      if (dst || !fee) {
        const app = { id, event_id: ev.id, status: "accepted", data: { ...data, autoAccepted: true } };
        await sb("scout_applications", { method: "POST", body: app });
        await Promise.all([tellAccepted(ev, app, 0), tellStaff(ev, app, dst ? `A DST athlete (${data.dstLocation}), so accepted automatically, free. They've been emailed that they're in.` : "No fee, so accepted automatically. They've been emailed that they're in.")]);
        res.status(200).json({ ok: true, accepted: true });
        return;
      }
      // no Stripe connection (STRIPE_SECRET_KEY isn't set on this deployment): say so rather than take an application
      // with no card behind it
      if (!process.env.STRIPE_SECRET_KEY) { console.error("scout-day: STRIPE_SECRET_KEY is not set"); res.status(503).json({ error: "Card entry isn't available right now, so your application wasn't sent. Please try again later, or email info@dynamicsportstraining.com." }); return; }
      await sb("scout_applications", { method: "POST", body: { id, event_id: ev.id, status: "card_pending", data } });
      const cust = await stripe("customers", { email: answers.email, name: answers.fullName, phone: answers.phone, metadata: { application_id: id, scout_event: ev.id } });
      const s = await stripe("checkout/sessions", {
        mode: "setup", customer: cust.id, payment_method_types: ["card"],
        success_url: `${originOf(req)}/scoutday.html?applied=${id}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${originOf(req)}/scoutday.html?nocard=${id}`,
        metadata: { application_id: id }, setup_intent_data: { metadata: { application_id: id } },
      });
      await saveApp(id, "card_pending", { ...data, stripe: { customer: cust.id } });
      res.status(200).json({ ok: true, url: s.url });
      return;
    }

    // ---- no card added (they left Stripe's page): another try at it, for an application still waiting on one ----
    if (action === "card-link") {
      const app = await getApp(clean(body.id, 60));
      if (!app || app.status !== "card_pending" || !process.env.STRIPE_SECRET_KEY) { res.status(400).json({ error: "This application can't take a card now. Email us and we'll sort it out." }); return; }
      const st = { ...(app.data.stripe || {}) };
      if (!st.customer) st.customer = (await stripe("customers", { email: app.data.email, name: app.data.fullName, metadata: { application_id: app.id } })).id;
      const s = await stripe("checkout/sessions", {
        mode: "setup", customer: st.customer, payment_method_types: ["card"],
        success_url: `${originOf(req)}/scoutday.html?applied=${app.id}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${originOf(req)}/scoutday.html?nocard=${app.id}`,
        metadata: { application_id: app.id }, setup_intent_data: { metadata: { application_id: app.id } },
      });
      await saveApp(app.id, "card_pending", { ...app.data, stripe: st });
      res.status(200).json({ url: s.url });
      return;
    }

    // ---- back from Stripe: the card saved ---------------------------------------------------------------------
    if (action === "card-saved" || action === "paid") {
      const app = await getApp(clean(body.id, 60));
      if (!app) { res.status(404).json({ error: "Application not found." }); return; }
      const s = await stripe(`checkout/sessions/${encodeURIComponent(clean(body.sessionId, 200))}`, { expand: ["setup_intent", "payment_intent"] });
      if (!s.metadata || s.metadata.application_id !== app.id) { res.status(400).json({ error: "That isn't this application's checkout." }); return; }
      const st = { ...(app.data.stripe || {}) };
      if (action === "card-saved") {
        if (s.status !== "complete" || !s.setup_intent) { res.status(400).json({ error: "The card wasn't saved." }); return; }
        st.paymentMethod = typeof s.setup_intent.payment_method === "string" ? s.setup_intent.payment_method : s.setup_intent.payment_method && s.setup_intent.payment_method.id;
        st.customer = st.customer || s.customer;
        await saveApp(app.id, app.status === "card_pending" ? "pending" : app.status, { ...app.data, stripe: st });
        // the application is complete now: Kevin and the coaches hear about it (once, not on a reload of this page)
        if (app.status === "card_pending") await tellStaff(await getEvent(app.event_id), app, `Not a DST athlete: ${money(app.data.fee || 0)}, card saved with Stripe (not charged). Accepting emails them, and the card is charged ${CHARGE_AFTER_DAYS} days later.`);
        res.status(200).json({ ok: true, name: app.data.fullName, dates: app.data.dates });
      } else {
        if (s.payment_status !== "paid") { res.status(400).json({ error: "The payment didn't go through." }); return; }
        st.paymentIntent = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent && s.payment_intent.id;
        await saveApp(app.id, "accepted", { ...app.data, stripe: st, paid: { amount: s.amount_total / 100, at: new Date().toISOString(), via: "link" } });
        res.status(200).json({ ok: true, paid: true, name: app.data.fullName });
      }
      return;
    }

    // ---- a coach accepts: an email saying they're in, and (if there's a fee) that the saved card is charged in
    // CHARGE_AFTER_DAYS days unless they ask not to be (paying cash, say: waive-request, for Kevin to decide). With no
    // card saved, a payment link instead, emailed to them.
    if (action === "accept") {
      const coach = await coachEmail(req);
      if (!coach) { res.status(401).json({ error: "Sign in with a DST account." }); return; }
      const app = await getApp(clean(body.id, 60));
      if (!app) { res.status(404).json({ error: "Application not found." }); return; }
      const d = app.data || {};
      const ev = await getEvent(app.event_id);
      const fee = d.dst ? 0 : (Number(ev && ev.data.feePerDate) || 0) * (d.dates || []).length;
      const stamp = { acceptedBy: coach, acceptedAt: new Date().toISOString() };
      if (!fee || (d.paid && d.paid.amount >= fee)) {
        await saveApp(app.id, "accepted", { ...d, fee, ...stamp });
        const emailed = await tellAccepted(ev, app, 0);
        res.status(200).json({ status: "accepted", charged: 0, emailed });
        return;
      }
      if (!process.env.STRIPE_SECRET_KEY) { res.status(500).json({ error: "Stripe isn't connected yet (STRIPE_SECRET_KEY)." }); return; }
      if (!(d.stripe && d.stripe.paymentMethod)) {
        await saveApp(app.id, app.status, { ...d, fee, ...stamp });
        const emailedIn = await tellAccepted(ev, app, 0);
        const r = await chargeApp({ ...app, data: { ...d, fee, ...stamp } }, ev, coach);
        res.status(200).json({ ...r, emailed: emailedIn && r.emailed });
        return;
      }
      const chargeAt = new Date(Date.now() + CHARGE_AFTER_DAYS * 86400000).toISOString();
      const token = require("crypto").randomBytes(16).toString("hex");
      const data = { ...d, fee, ...stamp, waiverToken: token, charge: { state: "scheduled", chargeAt, fee } };
      await saveApp(app.id, "accepted", data);
      const emailed = await tellAccepted(ev, { ...app, data }, fee, chargeAt, token);
      res.status(200).json({ status: "accepted", scheduled: chargeAt, fee, emailed });
      return;
    }

    // ---- a coach charges an accepted player's card now, without waiting for the daily job --------------------------
    if (action === "charge-now") {
      const coach = await coachEmail(req);
      if (!coach) { res.status(401).json({ error: "Sign in with a DST account." }); return; }
      const app = await getApp(clean(body.id, 60));
      if (!app || app.status !== "accepted" || !app.data.charge || !["scheduled", "requested"].includes(app.data.charge.state)) { res.status(400).json({ error: "There's no charge waiting for this player." }); return; }
      if (app.data.charge.state === "requested" && coach.toLowerCase() !== KEVIN) { res.status(403).json({ error: "This player asked not to be charged; Kevin decides." }); return; }
      res.status(200).json(await chargeApp(app, await getEvent(app.event_id), coach));
      return;
    }

    // ---- from the acceptance email: the player asks not to have their card charged, with a reason; Kevin decides ----
    if (action === "waive-request") {
      const app = await getApp(clean(body.id, 60));
      const reason = clean(body.reason, 1000);
      if (!app || !app.data.waiverToken || clean(body.token, 64) !== app.data.waiverToken) { res.status(400).json({ error: "This link isn't valid. Reply to the email instead and we'll sort it out." }); return; }
      if (!reason) { res.status(400).json({ error: "Please give a reason." }); return; }
      const c = app.data.charge || {};
      if (c.state === "requested") { res.status(200).json({ ok: true }); return; }
      if (c.state !== "scheduled") { res.status(400).json({ error: c.state === "charged" ? "Your card has already been charged. Reply to the email and we'll sort it out." : "There's no card charge waiting for this application." }); return; }
      const ev = await getEvent(app.event_id);
      await saveApp(app.id, app.status, { ...app.data, charge: { ...c, state: "requested", reason, requestedAt: new Date().toISOString() } });
      await notify({
        kind: "To staff: asks not to be charged", eventId: app.event_id,
        to: KEVIN,
        subject: `Scout Day: ${app.data.fullName} asks not to be charged`,
        html: `<p><b>${esc(app.data.fullName)}</b> (${esc(place(ev))}, ${esc(dayList(app.data.dates))}) asks not to have their card charged the <b>${money(c.fee || app.data.fee || 0)}</b>.</p>
          <p><b>Reason:</b> ${esc(reason)}</p><p>Their card won't be charged until you decide. <a href="${APP_URL}">Open the dashboard</a> (Scout Day tab, Applications) to approve or deny.</p>`,
      });
      res.status(200).json({ ok: true });
      return;
    }

    // ---- Kevin approves (no card charge; they pay another way) or denies (the card is charged now) -----------------
    if (action === "waive-decide") {
      const coach = await coachEmail(req);
      if (!coach || coach.toLowerCase() !== KEVIN) { res.status(403).json({ error: "Only Kevin can approve or deny this." }); return; }
      const app = await getApp(clean(body.id, 60));
      if (!app || !app.data.charge || app.data.charge.state !== "requested") { res.status(400).json({ error: "There's no request waiting for this player." }); return; }
      const ev = await getEvent(app.event_id);
      const fee = app.data.charge.fee || app.data.fee || 0, first = esc((app.data.fullName || "").split(" ")[0]);
      if (body.approve) {
        await saveApp(app.id, "accepted", { ...app.data, charge: { ...app.data.charge, state: "waived", decidedBy: coach, decidedAt: new Date().toISOString() } });
        const emailed = await notify({ kind: "Card not charged", eventId: app.event_id, to: app.data.email, replyTo: INFO, subject: `Your card won't be charged: ${(ev && ev.data.name) || "Pro Scout Day"}`,
          html: `<p>Hi ${first},</p><p>That's fine: we won't charge your card. The ${money(fee)} registration is still due, so please pay it the way you mentioned before or at the scout day.</p><p>Questions? Just reply to this email.</p><p>Kevin Poppe<br>Dynamic Sports Training</p>` });
        res.status(200).json({ status: "accepted", waived: true, emailed });
        return;
      }
      const r = await chargeApp({ ...app, data: { ...app.data, charge: { ...app.data.charge, decidedBy: coach, decidedAt: new Date().toISOString(), denied: true } } }, ev, coach);
      const emailed = r.status !== "accepted" ? r.emailed : await notify({ kind: "Card charged", eventId: app.event_id, to: app.data.email, replyTo: INFO, subject: `Your registration: ${(ev && ev.data.name) || "Pro Scout Day"}`,
        html: `<p>Hi ${first},</p><p>We weren't able to set up another way to pay, so the card you saved has been charged the ${money(fee)} registration. You'll get a receipt from Stripe.</p><p>Questions? Just reply to this email.</p><p>Kevin Poppe<br>Dynamic Sports Training</p>` });
      res.status(200).json({ ...r, emailed });
      return;
    }

    // ---- from the Send tab: a scout day's link to a list, one email per person (a few people a call; the page sends
    // the rest in turn). Scouts get the RSVP link, players and agents the application. Who got it is kept on the scout day. ----
    if (action === "invite") {
      const coach = await coachEmail(req);
      if (!coach) { res.status(401).json({ error: "Sign in with a DST account." }); return; }
      const list = ["scouts", "athletes", "past", "agents"].includes(body.list) ? body.list : "";
      const ev = await getEvent(clean(body.eventId, 60));
      if (!list || !ev) { res.status(400).json({ error: "Pick a scout day and a list." }); return; }
      const subject = clean(body.subject, 200), message = String(body.message || "").slice(0, 30000);
      if (!subject || !message.trim()) { res.status(400).json({ error: "Add a subject and a message." }); return; }
      const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const people = (Array.isArray(body.recipients) ? body.recipients : []).slice(0, 10)
        .map((p) => ({ email: clean(p && p.email, 200).toLowerCase(), name: clean(p && p.name, 120) })).filter((p) => emailRe.test(p.email));
      // this scout day's own page; or, for the all-locations announcement ("all"), the page with every scout day and
      // calendar links for every upcoming date
      const all = !!body.all, today = new Date().toISOString().slice(0, 10);
      const key = encodeURIComponent(ev.data.slug || ev.id);
      const link = `${APP_URL}/${list === "scouts" ? "scoutrsvp" : "scoutday"}${all ? "" : `/${key}`}`;
      const button = list === "scouts" ? "RSVP" : "Apply now";
      const evs = all ? (await sb("scout_events?select=id,data")).filter((e) => e.id !== "sd_lists" && e.data && (e.data.dates || []).some((x) => x.date >= today)) : [ev];
      const cal = calendarAllHtml(evs);
      // which email this is, for its own sent list: the scouts' Friday updates and day-before order each have a key
      // (friday-2026-12-11, final-2027-01-13); the announcement and the players' application have none
      const camp = /^[a-z]+-\d{4}-\d{2}-\d{2}$/.test(String(body.key || "")) ? body.key : "";
      const logKey = camp ? `${list}:${camp}` : list;
      const sent = [], failed = [];
      // a formatted message (bold, colors… from the dashboard's editor) is HTML: cleaned down to the formatting the
      // editor makes. A plain one is text: a paragraph per blank line, and a link typed in it works.
      const rich = isRich(message), safe = rich ? cleanHtml(message) : "";
      for (const p of people) {
        const first = (p.name || "").trim().split(/\s+/)[0] || "there";
        const body1 = rich ? safe.replace(/\{first\}/g, esc(first))
          : esc(message.replace(/\{first\}/g, first)).split(/\n\s*\n/).map((x) => `<p>${x.replace(/\n/g, "<br>")}</p>`).join("")
            .replace(/https?:\/\/[^\s<"]+[^\s<".,;:!?)]/g, (u) => `<a href="${u}">${u}</a>`);
        try {
          await sendMail({ log: false, to: p.email, replyTo: INFO, subject: subject.replace(/\{first\}/g, first),
            html: `${body1}<p style="margin:22px 0"><a href="${link}" style="background:#c8102e;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px;display:inline-block">${button}</a></p>${cal}
              <p style="font-size:13px;color:#666">Or open ${esc(link)}</p><p>Kevin Poppe<br>Dynamic Sports Training</p>` });
          sent.push(p.email);
        } catch (e) { failed.push({ email: p.email, error: e.message }); }
      }
      if (sent.length) {
        // re-read the scout day so this doesn't undo a change saved in the dashboard meanwhile
        const fresh = (await getEvent(ev.id)) || ev;
        const at = new Date().toISOString(), log = { ...((fresh.data.sent || {})[logKey] || {}) };
        sent.forEach((e) => { log[e] = at; });
        await sb(`scout_events?id=eq.${encodeURIComponent(ev.id)}`, { method: "PATCH", body: { data: { ...fresh.data, sent: { ...(fresh.data.sent || {}), [logKey]: log }, inviteText: { ...(fresh.data.inviteText || {}), [logKey]: { subject, message } } } } });
      }
      // the history: this send is one entry (the page's batch id gathers the rest of its calls into it)
      if (sent.length || failed.length) {
        const names = { scouts: "Scouts", athletes: "Current DST athletes", past: "Past participants", agents: "Agents" };
        const what = camp ? (/^friday/.test(camp) ? "Friday update" : "Order & times") : "Announcement";
        await logMail({ at: new Date().toISOString(), batch: clean(body.batch, 40) || "", kind: `${what} to ${names[list]}`, list, key: camp, to: sent, failed: failed.map((f) => f.email),
          subject, text: (rich ? textOf(safe) : message).slice(0, 5000), html: rich ? safe.slice(0, 20000) : "", link, by: coach, eventId: all ? "" : ev.id });
      }
      res.status(200).json({ sent, failed });
      return;
    }

    // ---- a test email to the signed-in staff member, to see which address the Scout Day emails go out from ----
    if (action === "mail-test") {
      const coach = await coachEmail(req);
      if (!coach) { res.status(401).json({ error: "Sign in with a DST account." }); return; }
      const via = await sendMail({ log: false, to: coach, subject: "Test: Scout Day emails from info@", html: "<p>A test from the dashboard. If this shows as from info@dynamicsportstraining.com, the Scout Day emails now come from info@.</p>" });
      res.status(200).json({ via });
      return;
    }

    // ---- from the Schedule tab, after a player is put in a slot: email them their time on the mound for each date
    // whose slot is new or different from the last one they were sent (kept in data.slotSent). Upcoming dates only,
    // accepted players only. Taken out of a slot: nothing until they get the next one. ----
    if (action === "slot-notice") {
      const coach = await coachEmail(req);
      if (!coach) { res.status(401).json({ error: "Sign in with a DST account." }); return; }
      const app = await getApp(clean(body.id, 60));
      if (!app) { res.status(404).json({ error: "Application not found." }); return; }
      const ev = await getEvent(app.event_id), d = app.data || {};
      const today = new Date().toISOString().slice(0, 10), told = {}, sent = [];
      if (ev && ["accepted", "payment_due"].includes(app.status) && d.email) {
        for (const [date, slot] of Object.entries(d.slots || {})) {
          const was = (d.slotSent || {})[date] || "";
          if (!/^\d{2}:\d{2}$/.test(slot || "") || slot === was || date < today || !(d.dates || []).includes(date)) continue;
          if (await tellSlot(ev, app, date, slot, was)) { told[date] = slot; sent.push({ date, slot, was }); }
        }
      }
      if (sent.length) {
        const fresh = (await getApp(app.id)) || app; // re-read, so this doesn't undo a change saved meanwhile
        await sb(`scout_applications?id=eq.${encodeURIComponent(app.id)}`, { method: "PATCH", body: { data: { ...fresh.data, slotSent: { ...((fresh.data || {}).slotSent || {}), ...told } } } });
      }
      res.status(200).json({ sent, name: d.fullName || "" });
      return;
    }

    res.status(400).json({ error: "Unknown action." });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.stripe ? `Stripe: ${e.message}` : "Something went wrong. Please try again or email us." });
  }
};
