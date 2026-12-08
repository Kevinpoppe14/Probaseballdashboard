// The Velocity Log (velocity_log.js) for an athlete's phone, which can't reach the exercise library or a log with no
// program behind it on its own:
//   GET  ?t=<the athlete's private link token>  -> { drills: [{ id, name, videoUrl, cues }] }: the exercise-library
//        entries tagged "Velocity Drill" (the drill drop-down), with their videos and cues
//   POST { t, key, value }                       -> { ok: true }: one value of their Velocity Log saved (athlete_logs,
//        program "velocity-log", source "athlete"), only under the sheet's own keys
// A coach's page reads and writes these itself.

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const TAG = "Velocity Drill";
const PID = "velocity-log";
// the sheet's keys: a session (its date, or "-2" for a second that day) and a part, or the training block. A ball is
// its weight in oz ("7", "10", "2.5"), or a later drill with it in the session ("5_2"): its drill (d), throws planned
// (p) and each throw (t); src, the program day a session was started from. The coach picks the sheet's weights
// (meta|balls, a coach's page only).
const KEY = /^(\d{4}-\d{2}-\d{2}(-\d)?\|(type|intent|sore|src|n\|\d{1,2}|[dp]\|\d{1,2}(\.\d)?(_[2-9])?|t\|\d{1,2}(\.\d)?(_[2-9])?\|\d{1,2})|meta\|block)$/;
const MAX_ROWS = 6000; // a ceiling on the sheet's rows per athlete, so a leaked link can't fill the table

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const post = req.method === "POST";
  const body = post ? (typeof req.body === "string" ? (() => { try { return JSON.parse(req.body); } catch (e) { return {}; } })() : req.body || {}) : {};
  const token = String((post ? body.t : req.query && req.query.t) || "");
  if (!key || token.length < 32) { res.status(401).json({ error: "no access" }); return; }
  const call = async (path, init = {}) => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) } });
    if (!r.ok) throw new Error(`Supabase HTTP ${r.status}`);
    return init.method === "POST" ? null : r.json();
  };
  try {
    const link = await call(`athlete_links?token=eq.${encodeURIComponent(token)}&select=athlete_id&limit=1`);
    if (!link.length) { res.status(401).json({ error: "no access" }); return; }
    if (post) {
      const k = String(body.key || ""), value = String(body.value == null ? "" : body.value).trim().slice(0, 24);
      if (!KEY.test(k)) { res.status(400).json({ error: "not a Velocity Log key" }); return; }
      const aid = encodeURIComponent(link[0].athlete_id);
      const had = await call(`athlete_logs?athlete_id=eq.${aid}&program_id=eq.${PID}&select=key&limit=${MAX_ROWS + 1}`);
      if (had.length >= MAX_ROWS && !had.some((r) => r.key === k)) { res.status(400).json({ error: "the log is full" }); return; }
      await call("athlete_logs?on_conflict=athlete_id,program_id,key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ athlete_id: link[0].athlete_id, program_id: PID, key: k, value, source: "athlete", updated_at: new Date().toISOString() }),
      });
      res.status(200).json({ ok: true });
      return;
    }
    const rows = await call(`exercises?select=id,data&data=cs.${encodeURIComponent(JSON.stringify({ tags: [TAG] }))}&limit=300`);
    res.status(200).json({ drills: rows.map((r) => ({ id: r.id, name: r.data.name || "", videoUrl: r.data.videoUrl || "", cues: r.data.cues || "" })).filter((d) => d.name) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: post ? "Could not save." : "Could not load the drills." });
  }
};
