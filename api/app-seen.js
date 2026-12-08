// App opens: when an athlete opens their app on their own link (athlete.js), it posts its link code here, and the
// day's opens are kept in athlete_logs under the program id "app-seen", one row a day (Central time):
//   key "2026-12-08", value "08:02 19:45 3" (first open, last open, opens that day), updated_at the last open.
// The dashboard shows it as "Seen 8:02a today" under each name on the Team Overview roster (store.js keeps these rows
// apart from logged lifts, so they never count as training), and the Daily Review / Weekly Progress emails
// (api/coach-emails.js) list who opened the app. Not recorded for Coach Mode, a coach's own staff link, or a
// browser signed in to the dashboard (athlete.js checks those before posting).
// POST { token } -> { ok }. The link code is the permission: only a real link's athlete gets a row.

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const PROGRAM_ID = "app-seen";

const sbHeaders = (key, extra) => ({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extra });
function central(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  try {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
    let body = req.body || {};
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const token = String(body.token || "").trim();
    if (token.length < 32 || token.length > 200 || /[^A-Za-z0-9_-]/.test(token)) { res.status(400).json({ error: "bad link" }); return; }
    const links = await fetch(`${SUPABASE_URL}/rest/v1/athlete_links?token=eq.${encodeURIComponent(token)}&select=athlete_id`, { headers: sbHeaders(key) }).then((r) => (r.ok ? r.json() : []));
    const aid = links && links[0] && String(links[0].athlete_id);
    if (!aid) { res.status(404).json({ error: "no such link" }); return; }
    const now = new Date(), c = central(now);
    const had = await fetch(`${SUPABASE_URL}/rest/v1/athlete_logs?athlete_id=eq.${encodeURIComponent(aid)}&program_id=eq.${PROGRAM_ID}&key=eq.${c.date}&select=value`, { headers: sbHeaders(key) }).then((r) => (r.ok ? r.json() : []));
    const [first, , n] = String((had && had[0] && had[0].value) || "").split(" ");
    const value = `${/^\d\d:\d\d$/.test(first || "") ? first : c.time} ${c.time} ${(parseInt(n, 10) || 0) + 1}`;
    const up = await fetch(`${SUPABASE_URL}/rest/v1/athlete_logs?on_conflict=athlete_id,program_id,key`, {
      method: "POST",
      headers: sbHeaders(key, { Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify([{ athlete_id: aid, program_id: PROGRAM_ID, key: c.date, value, source: "app", updated_at: now.toISOString() }]),
    });
    if (!up.ok) throw new Error(`save failed: HTTP ${up.status} ${await up.text()}`);
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message || String(e) });
  }
};
