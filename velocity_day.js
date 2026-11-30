// Velocity Day: a drop-in series (Programs › Series) where each drill is a ball weight thrown for velocity, and the
// athlete or the coach writes in the mph of every throw. Shared by the phone page (athlete.js draws the card) and the
// dashboard (training_log.js lists what was thrown). Plain JavaScript, no JSX.
//
// A velocity drill is an ordinary exercise with a "Ball" box (its weight, "7 oz": one of the boxes a coach adds with the
// builder's "+"), so ball weights are changed, added and taken out in the series editor like anything else. Its name is the
// drill thrown unless another is picked on the day, and its sets x reps are how many throws it opens with (2 if none).
//
// What's written in is kept with the rest of the athlete's log, under keys the phone link accepts (migration_028):
//   <id>|v|1, <id>|v|2 …   each throw's mph
//   <id>|v|drill           the drill picked (drillKey: a short code for its exercise-library entry)
// and for the whole day, on its first drill: |v|type, |v|intent, |v|sore, and |v|n0 … the notes, a few words a key
// (a phone link's value holds 24 characters).
(function () {
  const TAG = "Velocity Drill"; // the exercise-library tag that puts an exercise in the drill list
  const MAX_REPS = 12, NOTE_KEYS = 12, NOTE_LEN = 24;
  const ballBox = (e) => ((e && Array.isArray(e.extras) && e.extras) || []).find((x) => x && /^ball$/i.test(`${x.label || ""}`.trim())) || null;
  const is = (e) => !!ballBox(e);
  const ball = (e) => { const t = `${(ballBox(e) || {}).value || ""}`.trim(); return /^\d+(\.\d+)?$/.test(t) ? `${t} oz` : t || "Ball"; };
  const key = (e, part) => `${e.id}|v|${part}`;
  // how many throws a ball opens with: its sets x reps ("2x1", "2"), or 2
  const opensWith = (e) => {
    const n = ((e && e.groups) || []).reduce((t, g) => {
      const s = parseInt(g.sets, 10), r = parseInt(g.reps, 10);
      return t + ((s > 0 || r > 0) ? (s > 0 ? s : 1) * (r > 0 ? r : 1) : 0);
    }, 0);
    return Math.min(MAX_REPS, n || 2);
  };
  // the mph written in for a drill, in order ([null, "88.1"] when the first is still blank). `get(key)` reads the log.
  const reps = (e, get) => {
    const out = [];
    for (let k = 1; k <= MAX_REPS; k += 1) out.push(get(key(e, k)) || null);
    while (out.length && !out[out.length - 1]) out.pop();
    return out;
  };
  const nice = (v) => `${Math.round(v * 10) / 10}`;
  const stats = (vals) => {
    const n = vals.map((v) => parseFloat(v)).filter((v) => v > 0);
    return n.length ? { n: n.length, peak: Math.max(...n), avg: n.reduce((a, b) => a + b, 0) / n.length } : null;
  };
  // a drill's short code, from its exercise-library id (kept in the log, so renaming the drill doesn't lose it)
  const drillKey = (id) => {
    let h = 5381;
    const s = String(id);
    for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return `d${h.toString(36)}`;
  };
  // what was thrown, as one line: "88.1 / 86.4 mph (peak 88.1, avg 87.3)"
  const text = (e, get) => {
    const r = reps(e, get).filter(Boolean), s = stats(r);
    return s ? `${r.join(" / ")} mph${s.n > 1 ? ` (peak ${nice(s.peak)}, avg ${nice(s.avg)})` : ""}` : "";
  };
  // notes, split by words into pieces that fit a key, and put back together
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
  const readNote = (e, get) => Array.from({ length: NOTE_KEYS }, (_, i) => get(key(e, `n${i}`)) || "").filter(Boolean).join(" ");
  // the day, as one line: "Baseline · 90% intent · soreness 3/10 · felt good"
  const day = (e, get) => [get(key(e, "type")), get(key(e, "intent")) && `${get(key(e, "intent"))} intent`, get(key(e, "sore")) && `soreness ${get(key(e, "sore"))}/10`, readNote(e, get)].filter(Boolean).join(" · ");
  window.VeloDay = { TAG, MAX_REPS, NOTE_KEYS, is, ball, key, opensWith, reps, stats, nice, drillKey, text, day, splitNote, readNote };
})();
