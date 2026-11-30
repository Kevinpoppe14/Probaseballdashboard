// The drills for Velocity Day's drop-down, for an athlete's phone: the exercise-library entries tagged "Velocity Drill",
// with their videos and cues. A coach's page reads the library itself; an athlete's link can't, so this hands it just
// these. GET ?t=<the athlete's private link token> -> { drills: [{ id, name, videoUrl, cues }] }

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const TAG = "Velocity Drill";

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const token = String((req.query && req.query.t) || "");
  if (!key || token.length < 32) { res.status(401).json({ error: "no access" }); return; }
  const get = async (path) => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!r.ok) throw new Error(`Supabase HTTP ${r.status}`);
    return r.json();
  };
  try {
    const link = await get(`athlete_links?token=eq.${encodeURIComponent(token)}&select=athlete_id&limit=1`);
    if (!link.length) { res.status(401).json({ error: "no access" }); return; }
    const rows = await get(`exercises?select=id,data&data=cs.${encodeURIComponent(JSON.stringify({ tags: [TAG] }))}&limit=300`);
    res.status(200).json({ drills: rows.map((r) => ({ id: r.id, name: r.data.name || "", videoUrl: r.data.videoUrl || "", cues: r.data.cues || "" })).filter((d) => d.name) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not load the drills." });
  }
};
