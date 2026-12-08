// The athlete app's Throwing plan (athlete.js): the athlete's own throwing progression (the dashboard's Throwing
// Program tab, saved on their athlete record as `throwingProgression`), for the calendar, ACR and what it means.
// POST { token } -> { progression: { weeks, weights, start, programId } | null }. The link code is the permission:
// only that link's athlete's progression comes back, and nothing else from their record.
const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const sbHeaders = (key) => ({ apikey: key, Authorization: `Bearer ${key}` });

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
    const rows = await fetch(`${SUPABASE_URL}/rest/v1/athletes?id=eq.${encodeURIComponent(aid)}&select=tp:data->throwingProgression`, { headers: sbHeaders(key) }).then((r) => (r.ok ? r.json() : []));
    const tp = rows && rows[0] && rows[0].tp;
    const progression = tp && Array.isArray(tp.weeks) && tp.weeks.length
      ? { weeks: tp.weeks, weights: tp.weights || null, start: tp.start || "", programId: tp.programId || "" }
      : null;
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ progression });
  } catch (e) {
    res.status(500).json({ error: e.message || String(e) });
  }
};
