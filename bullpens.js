// Bullpens — a pitcher's TrackMan bullpen sessions, under the Pitching tab of their profile. Each session comes in from
// the PDF TrackMan exports ("Pitching practice": stats by pitch type, then every pitch; read by trackman_import.js)
// and is kept in the assessments table as kind: "bullpen", so it needs no table of its own (see getBullpens in
// store.js). The tab shows velocity by pitch type across sessions, and for one session its pitch types, a movement
// plot and every pitch. The Pitching Assessment's own import (pitching_assessment.js) saves here too.
(function () {
  const { useState, useRef, useEffect } = React;
  // the numbers by pitch type, shared with the PDF report and the phone app (bullpen_stats.js)
  const { r1, TYPE_ORDER, TYPE_COLORS, colorOf, typeRank, byType, UNTAGGED, typeOfPitch, livePitches, tiltMinutes, tiltText, tiltAvg, effEstimate, effOf, EDITABLE, FEET, isEdited, typeStats, armAngleOf } = window.BullpenStats;

  const uid = () => `bp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const fmtDate = (key) => { if (!key) return "No date"; const d = new Date(`${key}T00:00:00`); return isNaN(d) ? key : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
  const shortDate = (key) => { const d = new Date(`${key}T00:00:00`); return isNaN(d) ? key : `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`; };
  const nameKey = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const show = (v, unit) => (v == null ? "–" : `${v}${unit || ""}`);
  const deg = (v) => (v == null ? "–" : `${v.toFixed(1)}°`);
  const ftIn = (v) => { if (v == null) return "–"; const f = Math.floor(v), i = Math.round((v - f) * 12); return i === 12 ? `${f + 1}'` : `${f}'${i ? `${i}"` : ""}`; };

  // what a pitch can be tagged as (plus whatever the session already uses, and Other… for anything else)
  const TAG_TYPES = ["Fastball", "Sinker", "Cutter", "Slider", "Sweeper", "Slurve", "Curveball", "ChangeUp", "Splitter", "Knuckleball"];
  const FASTBALLS = /fastball|four|sinker|two|seam/i;

  // TrackMan bullpens as a CSV (one row per pitch, the sessions oldest first) for a sheet: every pitch thrown, the
  // taken-out ones marked; any figure the report had beyond these follows them
  const CSV_COLS = [["speed", "Velo (mph)"], ["spin", "Spin (rpm)"], ["tilt", "Tilt"], ["spinEff", "Spin efficiency (%)"], ["ivb", "IVB (in)"], ["hb", "HB (in)"], ["vaa", "VAA (°)"], ["extension", "Extension (ft)"], ["relHeight", "Release height (ft)"], ["relSide", "Release side (ft)"], ["plateHeight", "Plate height (ft)"], ["plateSide", "Plate side (ft)"]];
  function downloadBullpenCsv(athlete, sessions, what) {
    const known = new Set(["no", "type", "removed", ...CSV_COLS.map(([k]) => k)]);
    const more = [...new Set(sessions.flatMap((s) => (s.pitches || []).flatMap((p) => Object.keys(p).filter((k) => !known.has(k) && !k.startsWith("_") && ["number", "string"].includes(typeof p[k])))))];
    const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = [["Athlete", "Date", "Facility", "Session", "Pitch #", "Pitch type", ...CSV_COLS.map(([, l]) => l), ...more, "Taken out of the report"]];
    [...sessions].sort((a, b) => (a.date || "").localeCompare(b.date || "")).forEach((s) => (s.pitches || []).slice().sort((a, b) => a.no - b.no).forEach((p) => {
      rows.push([athlete.name || "", s.date || "", s.facility || "", s.sessionType || "", p.no, typeOfPitch(p), ...CSV_COLS.map(([k]) => p[k]), ...more.map((k) => p[k]), p.removed ? "yes" : ""]);
    }));
    const blob = new Blob([`﻿${rows.map((r) => r.map(cell).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(athlete.name || "pitcher").replace(/[^a-z0-9]+/gi, "_")}-bullpens-${what}.csv`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Saves parsed TrackMan reports as bullpen sessions for this athlete. A report already on file (same date, same
  // number of pitches, same first pitch) is skipped; one made out to someone else is only saved once confirmed.
  async function importReports(athlete, files) {
    const store = window.AthleteStore, out = { saved: [], skipped: [], failed: [] };
    for (const file of files) {
      try {
        const r = await window.TrackmanImport.parse(file);
        if (r.athleteName && nameKey(r.athleteName) !== nameKey(athlete.name)) {
          const ok = await window.askConfirm({ title: "Different name on the report", text: `${file.name} is for ${r.athleteName}, not ${athlete.name}. Save it to ${athlete.name}'s bullpens anyway?`, ok: "Save it here" });
          if (!ok) { out.skipped.push(`${file.name} (for ${r.athleteName})`); continue; }
        }
        const first = r.pitches[0] || {};
        const dup = getBullpens(athlete.id).find((b) => b.date === r.date && (b.pitches || []).length === r.pitches.length && ((b.pitches || [])[0] || {}).speed === first.speed);
        if (dup) { out.skipped.push(`${fmtDate(r.date)} (already on file)`); continue; }
        const rec = {
          id: uid(), kind: "bullpen", athleteId: athlete.id, date: r.date, sessionType: r.sessionType, facility: r.facility,
          reportName: r.athleteName, summary: r.summary, pitches: r.pitches, source: "trackman-pdf", fileName: file.name || "",
          importedAt: new Date().toISOString(), importedBy: store.currentUserEmail ? store.currentUserEmail() : "", notes: "",
        };
        store.saveAssessment(rec);
        out.saved.push(rec);
      } catch (e) {
        out.failed.push(`${file.name || "file"}: ${(e && e.message) || e}`);
      }
    }
    return out;
  }
  const getBullpens = (athleteId) => window.AthleteStore.getBullpens(athleteId);
  const resultText = (res) => [
    res.saved.length ? `Imported ${res.saved.length} bullpen${res.saved.length === 1 ? "" : "s"} (${res.saved.map((b) => shortDate(b.date)).join(", ")}).` : "",
    res.skipped.length ? `Skipped ${res.skipped.join(", ")}.` : "",
    res.failed.length ? `Couldn't read ${res.failed.join("; ")}` : "",
  ].filter(Boolean).join(" ");

  // A scatter chart on a grid with its zero lines: a small dot per pitch (click one to tag or remove it) and a ringed
  // dot at each pitch type's average. Used for movement (HB by IVB) and release point (side by height).
  // armLine: { deg, side (+1 arm side to the right, -1 to the left), note }: a dotted line from the middle out along his
  // arm angle on the arm side, the way a pitch thrown straight off his hand would move (fastballs sit near it)
  function ScatterChart({ pts, avgs, xr, yr, step, xLabel, yLabel, label, unit, picked, onPick, tip, focus, show = "both", armLine = null }) {
    // show: "both" (every pitch and each type's average), "pitches", or "avgs" (just the averages, labeled)
    const showPts = show !== "avgs", showAvgs = show !== "pitches";
    const dim = (t) => focus && focus.length > 0 && !focus.includes(t || UNTAGGED); // a pitch type the key isn't showing
    const ordered = [...pts].sort((a, b) => (dim(a.type) ? 0 : 1) - (dim(b.type) ? 0 : 1));
    const W = 420, H = Math.round(420 * Math.min(1.2, Math.max(0.75, (yr[1] - yr[0]) / (xr[1] - xr[0])))), P = 30;
    const x = (v) => P + ((v - xr[0]) / (xr[1] - xr[0])) * (W - 2 * P), y = (v) => H - P - ((v - yr[0]) / (yr[1] - yr[0])) * (H - 2 * P);
    const ticks = (r) => { const out = []; for (let t = Math.ceil(r[0] / step) * step; t <= r[1] + 1e-9; t += step) out.push(Math.round(t * 100) / 100); return out; };
    const x0 = xr[0] <= 0 && xr[1] >= 0 ? 0 : xr[0], y0 = yr[0] <= 0 && yr[1] >= 0 ? 0 : yr[0];
    // with just the averages, each is labeled; labels that would overlap are stacked apart, with a line back to the dot
    const labels = (() => {
      const ls = avgs.map((a) => ({ type: a.type, dx: x(a.x), dy: y(a.y), ly: y(a.y) + 4 })).sort((p, q) => p.ly - q.ly);
      for (let i = 1; i < ls.length; i++) if (ls[i].ly - ls[i - 1].ly < 14) ls[i].ly = ls[i - 1].ly + 14;
      return Object.fromEntries(ls.map((l) => [l.type, l]));
    })();
    return (
      <svg className="bp-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {ticks(xr).map((t) => <line key={`x${t}`} x1={x(t)} y1={y(yr[0])} x2={x(t)} y2={y(yr[1])} className={t === 0 ? "bp-axis" : "bp-grid"} />)}
        {ticks(yr).map((t) => <line key={`y${t}`} x1={x(xr[0])} y1={y(t)} x2={x(xr[1])} y2={y(t)} className={t === 0 ? "bp-axis" : "bp-grid"} />)}
        {ticks(xr).filter((t) => t !== x0).map((t) => <text key={`xl${t}`} x={x(t)} y={y(y0) + 11} className="bp-tick" textAnchor="middle">{t}</text>)}
        {ticks(yr).filter((t) => t !== y0).map((t) => <text key={`yl${t}`} x={x(x0) - 4} y={y(t) + 3} className="bp-tick" textAnchor="end">{t}</text>)}
        <text x={W / 2} y={H - 3} className="bp-axis-label" textAnchor="middle">{xLabel}</text>
        <text x={9} y={H / 2} className="bp-axis-label" textAnchor="middle" transform={`rotate(-90 9 ${H / 2})`}>{yLabel}</text>
        {armLine && (() => {
          // the whole way across the chart through the middle, to the edges in both directions
          const a = (armLine.deg * Math.PI) / 180, dx = armLine.side * Math.cos(a), dy = Math.sin(a);
          const reach = (sx, sy) => Math.min(sx > 1e-9 ? xr[1] / sx : sx < -1e-9 ? xr[0] / sx : Infinity, sy > 1e-9 ? yr[1] / sy : sy < -1e-9 ? yr[0] / sy : Infinity);
          const out = reach(dx, dy), back = reach(-dx, -dy);
          const r = Math.min(xr[1], yr[1]), lx = dx * r * 0.36, ly = dy * r * 0.36; // the label near the middle, clear of the fastballs
          return (
            <g className="bp-arm">
              <line x1={x(-dx * back)} y1={y(-dy * back)} x2={x(dx * out)} y2={y(dy * out)} className="bp-arm-line"><title>{armLine.note}</title></line>
              <text x={x(lx)} y={y(ly) - 6} className="bp-arm-label" textAnchor="middle" transform={`rotate(${-armLine.side * armLine.deg} ${x(lx)} ${y(ly) - 6})`}>Arm angle {armLine.deg}°</text>
            </g>
          );
        })()}
        {showAvgs && avgs.map((a) => (
          <g key={`a${a.type}`} opacity={dim(a.type) ? 0.12 : 1}>
            <circle cx={x(a.x)} cy={y(a.y)} r={show === "avgs" ? 10 : 8} fill={colorOf(a.type)} fillOpacity="0.85" stroke="var(--text)" strokeWidth="1.5" pointerEvents={show === "avgs" ? "auto" : "none"}><title>{a.type} average{a.tip ? `: ${a.tip}` : ""}</title></circle>
            {show === "avgs" && labels[a.type] && Math.abs(labels[a.type].ly - (y(a.y) + 4)) > 2 && <line x1={x(a.x) + 9} y1={y(a.y)} x2={x(a.x) + 22} y2={labels[a.type].ly - 4} className="bp-avg-leader" />}
            {show === "avgs" && <text x={x(a.x) + 24} y={labels[a.type] ? labels[a.type].ly : y(a.y) + 4} className="bp-avg-label">{a.type}</text>}
          </g>
        ))}
        {showPts && ordered.map((p) => (
          <circle key={p.key} className={`bp-pt${picked === p.key ? " on" : ""}`} cx={x(p.x)} cy={y(p.y)} r={picked === p.key ? 7 : 5}
            fill={p.type ? colorOf(p.type) : "transparent"} fillOpacity={picked === p.key ? 1 : 0.5} stroke={p.type ? colorOf(p.type) : "var(--warn)"} strokeWidth={p.type ? 1 : 1.5} opacity={dim(p.type) && picked !== p.key ? 0.12 : 1}
            onClick={() => onPick(picked === p.key ? null : p.key)}>
            <title>{p.dateLabel ? `${p.dateLabel} ` : ""}#{p.no} {p.type || "Untagged"}: {tip(p)}. Click to tag or remove.</title>
          </circle>
        ))}
      </svg>
    );
  }
  // How far a pitch's movement turns off the line of his arm angle (the dotted line on the movement chart, which runs
  // both ways through the middle), in degrees from whichever end it's nearer, −90 to 90: + more vertical than the slot
  // gives (ride on a fastball, depth on a curveball), − more horizontal (run on a changeup, sweep on a slider). Break is
  // arm side + here. Hitters read the arm; a pitch that doesn't move the way the arm looks is harder to pick up.
  const slotDevOf = (p) => (p.ivb == null || p.hb == null || p.armAngle == null ? null : (((((Math.atan2(p.ivb, p.hb) * 180) / Math.PI - p.armAngle + 90) % 180) + 180) % 180) - 90);
  const withSlot = (p) => ({ ...p, slotDev: slotDevOf(p) });
  const fmtSlot = (v) => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}°`);
  const rangeOf = (vals, min, pad) => { const a = Math.min(min[0], ...vals.map((v) => v - pad)), b = Math.max(min[1], ...vals.map((v) => v + pad)); return [Math.floor(a), Math.ceil(b)]; };

  // ---- the arsenal's spin: a real-looking baseball per pitch type, turning on the pitch's own spin axis ----------
  // The seam is the ball's actual figure-eight curve on the sphere, with its 108 double stitches in a herringbone,
  // drawn each frame as the ball turns (only the half facing you). The axis, as the catcher sees it: the tilt sets
  // which way the spin pushes the ball (12:00 = pure backspin, the face rolling straight up), and spin efficiency
  // and gyro (100% minus efficiency) split the axis between them: 100% efficient spins straight end over end toward the
  // tilt; a 40% slider is 60% gyro, mostly "bullet" spin, turning around the line it's thrown on. Far slower than life.
  const SEAM = (() => {
    const a = 0.71, b = 0.29, c = 2 * Math.sqrt(a * b); // a + b = 1 keeps the curve on the ball; a smaller b opens up the horseshoes
    const P = (t) => [a * Math.cos(t) + b * Math.cos(3 * t), a * Math.sin(t) - b * Math.sin(3 * t), c * Math.sin(2 * t)];
    const N = 3000, pts = [], len = [0];
    for (let i = 0; i <= N; i++) pts.push(P((i / N) * 2 * Math.PI));
    for (let i = 1; i <= N; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const even = (m) => {
      const out = [];
      let j = 0;
      for (let k = 0; k < m; k++) {
        const s = (k / m) * len[N];
        while (j < N - 1 && len[j + 1] < s) j++;
        const p = pts[j], q = pts[j + 1], T = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], tl = Math.hypot(T[0], T[1], T[2]) || 1;
        const t = T.map((v) => v / tl), S = [p[1] * t[2] - p[2] * t[1], p[2] * t[0] - p[0] * t[2], p[0] * t[1] - p[1] * t[0]]; // across the seam
        out.push({ p, t, S });
      }
      return out;
    };
    return { line: even(260), stitches: even(108) };
  })();
  const rotM = (u, a) => { // rotation by a about unit axis u
    const x = u[0], y = u[1], z = u[2], c = Math.cos(a), s = Math.sin(a), k = 1 - c;
    return [[c + x * x * k, x * y * k - z * s, x * z * k + y * s], [y * x * k + z * s, c + y * y * k, y * z * k - x * s], [z * x * k - y * s, z * y * k + x * s, c + z * z * k]];
  };
  const mulM = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const app = (M, v) => [M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2], M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2], M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2]];
  // How the seams sit on the spin axis: a four-seam ball turns about the axis through its seam loops' poles (four
  // seams cross the band of fastest spin each turn); a two-seam ball about a diagonal where only two do: the one through
  // the pair of horseshoes with nothing printed in them (the other pair holds "Pitching" and the DST plate).
  const SEAM_AXIS = { four: [0, 0, 1], two: [Math.SQRT1_2, -Math.SQRT1_2, 0] };
  const isTwoSeam = (t) => /sinker|two|2[- ]?seam/i.test(String(t || ""));
  // the rotation that carries unit vector a onto unit vector b
  const alignM = (a, b) => {
    const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    if (d > 0.99999) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    let ax = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let l = Math.hypot(ax[0], ax[1], ax[2]);
    if (l < 1e-6) { ax = Math.abs(a[0]) < 0.9 ? [0, -a[2], a[1]] : [-a[2], 0, a[0]]; l = Math.hypot(ax[0], ax[1], ax[2]); }
    return rotM(ax.map((v) => v / l), Math.acos(Math.max(-1, Math.min(1, d))));
  };
  const gyroOf = (eff) => (eff == null ? null : Math.max(0, Math.min(100, Math.round(100 - eff)))); // gyro % is what efficiency leaves
  // The spin axis in the catcher's frame (x to the catcher's right, y up, z toward the catcher). TrackMan's tilt is
  // the pitcher's clock, so a righty's 1:30 runs to the catcher's left. The transverse part makes the face the catcher
  // sees roll toward that movement; gyro (100% minus efficiency) leans the axis onto the line of flight.
  function spinAxis(tiltMin, effPct) {
    const th = tiltMin != null ? (tiltMin / 720) * 2 * Math.PI : 0;
    const m = [-Math.sin(th), Math.cos(th), 0]; // movement, catcher's frame
    const tr = [-m[1], m[0], 0]; // z x m
    const e = effPct != null ? Math.max(0, Math.min(1, effPct / 100)) : 1;
    const u = [tr[0] * e, tr[1] * e, 1 - e], l = Math.hypot(u[0], u[1], u[2]) || 1;
    return u.map((v) => v / l);
  }
  const POV_M = { catcher: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], pitcher: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]] }; // from behind the pitcher: turned around
  // the seams mirrored without changing the spin: a reflection through the plane square to the axis, which turns with
  // the ball the same way (so a horseshoe on the right of a fastball comes round on the left)
  const mirrorM = (u) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) - 2 * u[i] * u[j]));

  // ---- what's printed on the ball, all in the navy of an MLB ball's stamps -----------------------------------------
  // On the sweet spot (the narrow waist between the seams), "★ OFFICIAL ★ / DYNAMIC SPORTS TRAINING" over Kevin Poppe's own
  // signature; above the seam beyond it, "Pitching" in a script like Rawlings'; below the other seam, a navy plate
  // with the DST logo cut out of it. Each is drawn once into an alpha map, then painted onto the turning sphere pixel
  // by pixel (each pixel on the ball traced back to the ball's own surface, and into the stamp as printed there: flat
  // as seen square-on, so its lines run straight when it faces you, the way a stamp on a real ball does).
  const INK = [18, 30, 72];
  const sweet = [0, 0, 1], up = [Math.SQRT1_2, Math.SQRT1_2, 0], across = [Math.SQRT1_2, -Math.SQRT1_2, 0];
  // a stamp laid on the ball `deg` degrees from the sweet spot, toward the "Pitching" side (negative: the other way)
  const placed = (deg, hw, hh) => {
    const a = (deg * Math.PI) / 180;
    return { d: [up[0] * Math.sin(a), up[1] * Math.sin(a), Math.cos(a)], R: across, U: [up[0] * Math.cos(a), up[1] * Math.cos(a), -Math.sin(a)], hw, hh };
  };
  const DECALS = [
    { ...placed(0, 0.64, 0.26), key: "stamp" }, // as wide as it likes; this tall keeps ~10° clear of the stitches,
    { ...placed(56, 0.44, 0.172), key: "script" },
    { ...placed(-56, 0.29, 0.158), key: "plate" },
  ];
  const decalMaps = {}; // key -> { w, h, a: alpha 0..1 }, once the fonts and logo are in
  const alphaMap = (w, h, draw) => {
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const g = cv.getContext("2d");
    g.fillStyle = `rgb(${INK.join(",")})`;
    draw(g, w, h);
    const px = g.getImageData(0, 0, w, h).data, a = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3] / 255;
    return { w, h, a };
  };
  const star = (g, x, y, R) => {
    g.beginPath();
    for (let k = 0; k < 10; k++) { const rr = k % 2 ? R * 0.42 : R, t = -Math.PI / 2 + (k * Math.PI) / 5; g.lineTo(x + rr * Math.cos(t), y + rr * Math.sin(t)); }
    g.closePath(); g.fill();
  };
  const fitText = (g, text, x, y, maxW) => {
    const w = g.measureText(text).width;
    g.save(); g.translate(x, y); if (w > maxW) g.scale(maxW / w, 1); g.fillText(text, 0, 0); g.restore();
  };
  let decalsReady = null;
  function loadDecals() {
    if (decalsReady) return decalsReady;
    const logo = new Image();
    const logoIn = new Promise((ok) => { logo.onload = ok; logo.onerror = ok; logo.src = "assets/dst-logo.png"; });
    const sig = new Image(); // Kevin's own signature: light strokes on black (assets/signature.jpg)
    const sigIn = new Promise((ok) => { sig.onload = ok; sig.onerror = ok; sig.src = "assets/signature.jpg"; });
    const fonts = document.fonts ? Promise.all(["800 96px 'Barlow Condensed'", "150px Yellowtail", "120px 'Mrs Saint Delafield'"].map((f) => document.fonts.load(f).catch(() => null))) : Promise.resolve();
    decalsReady = Promise.all([logoIn, sigIn, fonts]).then(() => {
      decalMaps.stamp = alphaMap(1000, 406, (g, w) => {
        g.textAlign = "center"; g.textBaseline = "alphabetic";
        // OFFICIAL a little smaller than the line under it and slanted, between stars as tall as its capitals
        g.font = "800 104px 'Barlow Condensed', 'Arial Narrow', sans-serif";
        const om = g.measureText("OFFICIAL"), ow = om.width, cap = om.actualBoundingBoxAscent || 73, base = 112;
        g.save(); g.translate(w / 2, base); g.transform(1, 0, -0.12, 1, 0, 0); g.fillText("OFFICIAL", 0, 0); g.restore();
        const sr = cap / (1 + Math.cos(Math.PI / 5)), sy = base - cap + sr; // a star's top point to its feet is its height
        star(g, w / 2 - ow / 2 - 16 - sr, sy, sr); star(g, w / 2 + ow / 2 + 16 + sr, sy, sr);
        g.font = "800 118px 'Barlow Condensed', 'Arial Narrow', sans-serif";
        fitText(g, "DYNAMIC SPORTS TRAINING", w / 2, 234, 980);
        if (sig.naturalWidth) {
          // the signature as written: its strokes (the light parts of the picture) become ink, thickened a little so
          // they still show at the size of the ball
          const sx = 280, sy = 10, sw = sig.naturalWidth > 820 ? 540 : sig.naturalWidth, sh = Math.min(335, sig.naturalHeight);
          const dh = 158, dw = Math.round((dh * sw) / sh), t = document.createElement("canvas");
          t.width = dw; t.height = dh;
          const tg = t.getContext("2d"), R = 3;
          tg.globalCompositeOperation = "lighten";
          for (let ox = -R; ox <= R; ox++) for (let oy = -R; oy <= R; oy++) if (ox * ox + oy * oy <= R * R) tg.drawImage(sig, sx, sy, sw, sh, ox, oy, dw, dh);
          const id = tg.getImageData(0, 0, dw, dh), p = id.data;
          for (let i = 0; i < p.length; i += 4) { const l = Math.max(p[i], p[i + 1], p[i + 2]); p[i] = INK[0]; p[i + 1] = INK[1]; p[i + 2] = INK[2]; p[i + 3] = Math.max(0, Math.min(255, (l - 45) * 2.2)); }
          tg.putImageData(id, 0, 0);
          g.drawImage(t, (w - dw) / 2, 246);
        } else {
          g.font = "110px 'Mrs Saint Delafield', 'Brush Script MT', cursive";
          fitText(g, "Kevin Poppe", w / 2, 380, 420);
        }
      });
      decalMaps.script = alphaMap(600, 235, (g, w) => {
        g.textAlign = "center";
        g.font = "190px Yellowtail, 'Brush Script MT', cursive";
        // a heavier pen than the font's own: the same letters, outlined in ink as well as filled
        const tw = g.measureText("Pitching").width, k = Math.min(1, 560 / tw);
        g.save(); g.translate(w / 2, 172); g.scale(k, 1);
        g.lineWidth = 5; g.lineJoin = "round"; g.strokeStyle = g.fillStyle;
        g.strokeText("Pitching", 0, 0); g.fillText("Pitching", 0, 0);
        g.restore();
      });
      decalMaps.plate = alphaMap(440, 240, (g, w, h) => {
        const rr = 26;
        g.beginPath(); g.moveTo(rr, 0); g.arcTo(w, 0, w, h, rr); g.arcTo(w, h, 0, h, rr); g.arcTo(0, h, 0, 0, rr); g.arcTo(0, 0, w, 0, rr); g.closePath(); g.fill();
        if (logo.naturalWidth) { // the logo's DST letters (not the words under them), cut out of the plate
          const sw = logo.naturalWidth, sh = logo.naturalHeight * 0.8, dw = w * 0.8, dh = (dw * sh) / sw;
          g.globalCompositeOperation = "destination-out";
          g.drawImage(logo, 0, 0, sw, sh, (w - dw) / 2, (h - dh) / 2, dw, dh);
          g.globalCompositeOperation = "source-over";
        }
      });
      window.dispatchEvent(new CustomEvent("bp-ball-decals"));
    });
    return decalsReady;
  }
  // one layer canvas per drawn size, reused frame to frame
  const layers = new Map();
  function paintDecals(ctx, size, M, mirror) {
    if (!decalMaps.stamp) return;
    const sc = Math.min(2, window.devicePixelRatio || 1), N = Math.round(size * sc);
    let L = layers.get(N);
    if (!L) { const cv = document.createElement("canvas"); cv.width = N; cv.height = N; const g = cv.getContext("2d"); L = { cv, g, img: g.createImageData(N, N) }; layers.set(N, L); }
    const data = L.img.data;
    data.fill(0);
    const cx = size / 2, cy = size / 2, r = size * 0.38;
    let any = false;
    DECALS.forEach((dc) => {
      const map = decalMaps[dc.key];
      if (!map) return;
      // where it lands on screen: its outline and middle, turned with the ball
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, seen = false;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
        const a = (dc.hw * i) / 2, b = (dc.hh * j) / 2, c = Math.sqrt(Math.max(0, 1 - a * a - b * b));
        const v = app(M, [0, 1, 2].map((k) => dc.R[k] * a + dc.U[k] * b + dc.d[k] * c));
        if (v[2] > 0) seen = true;
        const px = (cx + v[0] * r) * sc, py = (cy - v[1] * r) * sc;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      }
      if (!seen) return;
      any = true;
      x0 = Math.max(0, Math.floor(x0) - 2); y0 = Math.max(0, Math.floor(y0) - 2); x1 = Math.min(N - 1, Math.ceil(x1) + 2); y1 = Math.min(N - 1, Math.ceil(y1) + 2);
      const { w: TW, h: TH, a: A } = map, flip = mirror ? -1 : 1;
      for (let py = y0; py <= y1; py++) {
        const Y = -((py + 0.5) / sc - cy) / r;
        for (let px = x0; px <= x1; px++) {
          const X = ((px + 0.5) / sc - cx) / r, rr = X * X + Y * Y;
          if (rr >= 1) continue;
          const Z = Math.sqrt(1 - rr);
          // back onto the ball's own surface (M is a rotation, or a rotation and a mirror: its transpose undoes it)
          const q0 = M[0][0] * X + M[1][0] * Y + M[2][0] * Z, q1 = M[0][1] * X + M[1][1] * Y + M[2][1] * Z, q2 = M[0][2] * X + M[1][2] * Y + M[2][2] * Z;
          const dot = q0 * dc.d[0] + q1 * dc.d[1] + q2 * dc.d[2];
          if (dot < 0.3) continue;
          const u = (flip * (q0 * dc.R[0] + q1 * dc.R[1] + q2 * dc.R[2])) / dc.hw, v = (q0 * dc.U[0] + q1 * dc.U[1] + q2 * dc.U[2]) / dc.hh;
          if (u <= -1 || u >= 1 || v <= -1 || v >= 1) continue;
          const tx = ((u + 1) / 2) * (TW - 1), ty = ((1 - v) / 2) * (TH - 1), ix = tx | 0, iy = ty | 0, fx = tx - ix, fy = ty - iy;
          const k = iy * TW + ix;
          const a = (A[k] * (1 - fx) + A[k + 1] * fx) * (1 - fy) + (A[k + TW] * (1 - fx) + A[k + TW + 1] * fx) * fy;
          if (a < 0.02) continue;
          const shade = 0.7 + 0.3 * Z, o = (py * N + px) * 4;
          data[o] = INK[0] * shade; data[o + 1] = INK[1] * shade; data[o + 2] = INK[2] * shade;
          data[o + 3] = 255 * a * Math.min(1, Z * 3) * 0.95;
        }
      }
    });
    if (!any) return;
    L.g.putImageData(L.img, 0, 0);
    ctx.drawImage(L.cv, 0, 0, size, size);
  }
  // the leather's pebble grain: specks fixed on the ball, a touch darker or lighter, turning with it
  const GRAIN = (() => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const out = [];
    for (let i = 0; i < 2600; i++) {
      const z = rnd() * 2 - 1, t = rnd() * 2 * Math.PI, s = Math.sqrt(1 - z * z);
      out.push({ p: [s * Math.cos(t), s * Math.sin(t), z], dark: rnd() < 0.6 });
    }
    return out;
  })();
  function paintGrain(ctx, cx, cy, r, M) {
    const dot = Math.max(0.6, r * 0.016);
    [true, false].forEach((dark) => {
      ctx.beginPath();
      GRAIN.forEach((g) => {
        if (g.dark !== dark) return;
        const v = app(M, g.p);
        if (v[2] < 0.15) return;
        ctx.rect(cx + v[0] * r - dot / 2, cy - v[1] * r - dot / 2, dot, dot);
      });
      ctx.fillStyle = dark ? "rgba(120, 105, 85, 0.11)" : "rgba(255, 255, 255, 0.35)";
      ctx.fill();
    });
  }

  function drawBall(ctx, size, M, color, arrowRad, mirror) {
    const cx = size / 2, cy = size / 2, r = size * 0.38;
    ctx.clearRect(0, 0, size, size);
    // the leather: lit from the upper left, darker toward the edge
    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.42, r * 0.1, cx, cy, r);
    g.addColorStop(0, "#ffffff"); g.addColorStop(0.55, "#f3f0e8"); g.addColorStop(0.88, "#d9d4c8"); g.addColorStop(1, "#b5afa2");
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.fillStyle = g; ctx.fill();
    paintGrain(ctx, cx, cy, r, M);
    paintDecals(ctx, size, M, mirror);
    const X = (v) => cx + v[0] * r, Y = (v) => cy - v[1] * r;
    const off = (p, S, t, a, b) => [p[0] + S[0] * a + t[0] * b, p[1] + S[1] * a + t[1] * b, p[2] + S[2] * a + t[2] * b];
    // the seam: one groove in the leather, where the two pieces meet
    ctx.lineCap = "round";
    ctx.beginPath();
    let pen = false;
    SEAM.line.forEach(({ p }) => {
      const q = app(M, p);
      if (q[2] < 0.02) { pen = false; return; }
      if (pen) ctx.lineTo(X(q), Y(q)); else { ctx.moveTo(X(q), Y(q)); pen = true; }
    });
    ctx.strokeStyle = "rgba(110, 92, 78, 0.6)"; ctx.lineWidth = Math.max(0.6, r * 0.012); ctx.stroke();
    // the stitches: a red slash each side of the groove, meeting it in a herringbone, raised off the leather (a shadow
    // below and to the right, away from the light, and a glint on top). Drawn in a few batches by how far round the
    // ball each one is (they fade toward the edge).
    const segs = [];
    SEAM.stitches.forEach(({ p, t, S }) => {
      const z = app(M, p)[2];
      if (z < 0.03) return;
      const alpha = Math.min(1, z * 4) * (0.7 + 0.3 * z);
      [1, -1].forEach((side) => {
        const a = app(M, off(p, S, t, side * 0.115, -0.035)), b = app(M, off(p, S, t, side * 0.012, 0.025));
        segs.push([X(a), Y(a), X(b), Y(b), Math.max(1, Math.ceil(alpha * 5))]);
      });
    });
    const lw = Math.max(1, r * 0.042);
    const pass = (dx, dy, width, style) => {
      for (let k = 1; k <= 5; k++) {
        ctx.beginPath();
        let any = false;
        segs.forEach((s) => { if (s[4] !== k) return; any = true; ctx.moveTo(s[0] + dx, s[1] + dy); ctx.lineTo(s[2] + dx, s[3] + dy); });
        if (!any) continue;
        ctx.lineWidth = width; ctx.strokeStyle = style(k / 5); ctx.stroke();
      }
    };
    pass(r * 0.012, r * 0.018, lw * 1.3, (a) => `rgba(60, 25, 20, ${(0.3 * a).toFixed(3)})`);
    pass(0, 0, lw, (a) => `rgba(165, 20, 32, ${a.toFixed(3)})`);
    pass(-r * 0.006, -r * 0.009, lw * 0.4, (a) => `rgba(255, 150, 150, ${(0.4 * a).toFixed(3)})`);
    // a soft rim
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.strokeStyle = "rgba(0, 0, 0, 0.28)"; ctx.lineWidth = 1; ctx.stroke();
    // which way the spin moves the ball, as seen from this side, just outside the ball
    if (arrowRad != null) {
      const d = r + size * 0.06, w = size * 0.035, sx = Math.sin(arrowRad), sy = -Math.cos(arrowRad);
      const tipX = cx + sx * (d + w * 1.6), tipY = cy + sy * (d + w * 1.6), bx = cx + sx * d, by = cy + sy * d;
      ctx.beginPath(); ctx.moveTo(tipX, tipY); ctx.lineTo(bx - sy * w, by + sx * w); ctx.lineTo(bx + sy * w, by - sx * w); ctx.closePath();
      ctx.fillStyle = color; ctx.fill();
    }
  }

  // `ctl` is { paused, speed (x the default), pov ("catcher" | "pitcher"), flip (seams mirrored) }, shared by every ball on the page
  function SpinBall({ s, ctl, size = 132, onZoom, overlay }) {
    const ref = useRef(null);
    const live = useRef(ctl);
    live.current = ctl;
    const kick = useRef(null);
    const turned = useRef(0); // how far it has turned, kept when its spin changes (a slider being dragged) so it carries on from there
    const gyro = gyroOf(s.spinEff);
    useEffect(() => {
      const cv = ref.current;
      if (!cv) return undefined;
      const dpr = window.devicePixelRatio || 1;
      cv.width = size * dpr; cv.height = size * dpr;
      const ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const u = spinAxis(s.tilt, s.spinEff);
      const seamAxis = s.seamAxis || (isTwoSeam(s.type) ? SEAM_AXIS.two : SEAM_AXIS.four); // (a seam orientation read from video, or the usual one)
      const start = mulM(alignM(seamAxis, u), rotM(seamAxis, 0.6)); // the seams set on the axis, turned a little for a good first look
      const thRad = s.tilt != null ? (s.tilt / 720) * 2 * Math.PI : null;
      const revPerSec = s.spinAvg ? s.spinAvg / 9600 : 0; // at 1x, a quarter of a turn a second per 2400 rpm (life is ~40 turns a second)
      const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      let raf = 0, last = null, visible = true;
      const flipped = mulM(mirrorM(u), start);
      const paint = () => {
        const pov = live.current.pov === "pitcher" ? "pitcher" : "catcher";
        const arrow = thRad == null ? null : pov === "pitcher" ? thRad : -thRad; // the pitcher's clock, or the catcher's mirror of it
        const flip = !!live.current.flip;
        drawBall(ctx, size, mulM(POV_M[pov], mulM(rotM(u, turned.current), flip ? flipped : start)), colorOf(s.type), arrow, flip);
      };
      const moving = () => !reduce && revPerSec > 0 && visible && !live.current.paused;
      const frame = (ts) => {
        raf = 0;
        if (last != null) turned.current += ((ts - last) / 1000) * revPerSec * (live.current.speed || 1) * 2 * Math.PI;
        last = ts;
        paint();
        if (moving()) raf = requestAnimationFrame(frame); else last = null;
      };
      // a change of pause, speed or side: repaint now and carry on (or stay put) from where it is
      kick.current = () => { if (!raf) { last = null; raf = requestAnimationFrame(frame); } };
      raf = requestAnimationFrame(frame);
      const io = window.IntersectionObserver ? new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        if (visible) kick.current();
      }) : null;
      if (io) io.observe(cv);
      // the printing comes in once its fonts and logo have loaded: repaint then, even if paused
      const decalsIn = () => { if (kick.current) kick.current(); };
      window.addEventListener("bp-ball-decals", decalsIn);
      loadDecals();
      return () => { cancelAnimationFrame(raf); raf = 0; if (io) io.disconnect(); kick.current = null; window.removeEventListener("bp-ball-decals", decalsIn); };
    }, [s.type, s.spinAvg, s.tilt, s.spinEff, size, s.seamAxis ? s.seamAxis.map((v) => v.toFixed(3)).join(",") : ""]); // eslint-disable-line
    useEffect(() => { if (kick.current) kick.current(); }, [ctl.paused, ctl.speed, ctl.pov, ctl.flip]);
    const active = s.spinAvg != null && s.spinEff != null ? Math.round((s.spinAvg * s.spinEff) / 100) : null;
    return (
      <div className={`bp-ball${size > 200 ? " big" : ""}`}>
        <div className="bp-ball-type" style={{ color: colorOf(s.type) }}>{s.type}</div>
        <div className="bp-ball-stage" style={{ width: size, height: size }}>
          <canvas ref={ref} className={`bp-ball-canvas${onZoom ? " zoomable" : ""}`} style={{ width: size, height: size }} title={onZoom ? "Click to zoom in" : undefined} onClick={onZoom || undefined} role="img" aria-label={`${s.type}: ${s.spinAvg || "?"} rpm${s.tilt != null ? `, tilt ${tiltText(s.tilt)}` : ""}${gyro != null ? `, ${gyro}% gyro` : ""}, ${isTwoSeam(s.type) ? "two" : "four"}-seam, ${ctl.pov === "pitcher" ? "pitcher's" : "catcher's"} view`} />
          {overlay ? overlay(size) : null}
        </div>
        <div className="bp-ball-stats">
          {s.speedAvg != null && <b className="bp-ball-velo">{s.speedAvg} mph <small>avg</small></b>}
          <b>{s.spinAvg != null ? `${s.spinAvg} rpm` : "– rpm"}</b>
          <span>Tilt {s.tilt != null ? tiltText(s.tilt) : "–"}</span>
          <span title={s.spinEffEst ? "TrackMan left spin efficiency blank: estimated from the movement for its spin and speed" : undefined}>Spin eff. {s.spinEff != null ? `${s.spinEffEst ? "~" : ""}${s.spinEff}%` : "–"}{gyro != null ? ` · ${gyro}% gyro` : ""}</span>
          {active != null && <span>Active ≈ {active} rpm</span>}
          {active != null && <span>Gyro ≈ {s.spinAvg - active} rpm</span>}
        </div>
      </div>
    );
  }

  // the spinning balls' controls, shared by every ball on a page: paused or not, how fast, from whose side, and the seams
  // mirrored or not (all but pausing remembered on this computer)
  function useSpinCtl() {
    const [ctl, setCtl] = useState(() => {
      try { const v = JSON.parse(localStorage.getItem("bullpenSpin2") || "null"); if (v) return { paused: false, speed: Number(v.speed) || 1, pov: v.pov === "catcher" ? "catcher" : "pitcher", flip: !!v.flip }; } catch (e) { /* private window */ }
      return { paused: false, speed: 1, pov: "pitcher", flip: false };
    });
    const set = (patch) => setCtl((c) => { const n = { ...c, ...patch }; try { localStorage.setItem("bullpenSpin2", JSON.stringify({ speed: n.speed, pov: n.pov, flip: n.flip })); } catch (e) { /* not remembered */ } return n; });
    return [ctl, set];
  }
  function SpinControls({ ctl, set }) {
    return (
      <span className="bp-spin-ctl">
        <button type="button" className="bp-mod-btn" onClick={() => set({ paused: !ctl.paused })}>{ctl.paused ? "▶ Play" : "❚❚ Pause"}</button>
        <select className="bp-tag" value={ctl.speed} aria-label="Spin speed" onChange={(e) => set({ speed: Number(e.target.value) })}>
          <option value={0.25}>Speed ¼×</option><option value={0.5}>Speed ½×</option><option value={1}>Speed 1×</option><option value={2}>Speed 2×</option>
        </select>
        <span className="pill-tabs bp-scope" role="group" aria-label="Seen from">
          <button type="button" className={`pill-tab ${ctl.pov === "pitcher" ? "active" : ""}`} onClick={() => set({ pov: "pitcher" })}>Pitcher</button>
          <button type="button" className={`pill-tab ${ctl.pov !== "pitcher" ? "active" : ""}`} onClick={() => set({ pov: "catcher" })}>Catcher</button>
        </span>
        <button type="button" className={`bp-mod-btn${ctl.flip ? " on" : ""}`} aria-pressed={!!ctl.flip} title="Mirror the seams (the horseshoe swaps sides); the spin stays the same" onClick={() => set({ flip: !ctl.flip })}>⇋ Flip seams</button>
      </span>
    );
  }
  // one pitch type's ball, large, with ‹ › through the rest of `list`; `onType(null)` closes it
  function SpinZoom({ list, type, onType, ctl, set }) {
    useEffect(() => {
      const esc = (e) => { if (e.key === "Escape") onType(null); };
      document.addEventListener("keydown", esc);
      return () => document.removeEventListener("keydown", esc);
    }, []); // eslint-disable-line
    const i = list.findIndex((s) => s.type === type);
    if (i < 0) return null;
    const step = (d) => onType(list[(i + d + list.length) % list.length].type);
    return (
      <div className="bp-zoom" onMouseDown={(e) => { if (e.target === e.currentTarget) onType(null); }}>
        <div className="bp-zoom-card" role="dialog" aria-label={`${type} spin, zoomed in`}>
          <div className="bp-zoom-head">
            <SpinControls ctl={ctl} set={set} />
            <button type="button" className="bp-mod-btn bp-zoom-close" onClick={() => onType(null)}>✕ Close</button>
          </div>
          <div className="bp-zoom-body">
            {list.length > 1 && <button type="button" className="bp-zoom-step" aria-label="Previous pitch type" onClick={() => step(-1)}>‹</button>}
            <SpinBall key={`zoom-${type}`} s={list[i]} ctl={ctl} size={380} />
            {list.length > 1 && <button type="button" className="bp-zoom-step" aria-label="Next pitch type" onClick={() => step(1)}>›</button>}
          </div>
          <p className="timestamp-note">{ctl.pov === "pitcher" ? "From behind the pitcher" : "From the catcher"}. The arrow is the way the spin moves the ball. Esc or a click outside closes it.</p>
        </div>
      </div>
    );
  }

  // ---- comps: where each pitch sits among MLB pitchers (Baseball Savant) and DST's own bullpens ------------------
  // For each pitch type in the session: its MLB percentile for velo, IVB, horizontal break, spin, release height and extension
  // (same pitch type, same throwing hand, one season), and the closest pitchers by that shape, MLB and DST together.
  // Savant's leaderboards are read straight from the browser and kept for the visit. Release side isn't matched:
  // Savant measures it from the pitcher's body and TrackMan from the middle of the rubber, so they differ by where
  // a pitcher stands. Horizontal break is arm-side positive in both.
  const SAVANT = "https://baseballsavant.mlb.com/leaderboard/";
  const savantCache = new Map();
  const savantCsv = (url) => {
    if (!savantCache.has(url)) {
      savantCache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); })
        .then((t) => window.Papa.parse(t.trim(), { header: true, skipEmptyLines: true }).data)
        .catch((e) => { savantCache.delete(url); throw e; }));
    }
    return savantCache.get(url);
  };
  // TrackMan's names to Savant's pitch codes (curveballs take knuckle curves too)
  const CODES = [[/^(fastball|four|4[- ]?seam)/i, ["FF"]], [/^(sinker|two|2[- ]?seam)/i, ["SI"]], [/^cutter/i, ["FC"]], [/^sweeper/i, ["ST"]], [/^slurve/i, ["SV"]], [/^slider/i, ["SL"]], [/curve/i, ["CU", "KC"]], [/^change/i, ["CH"]], [/^split/i, ["FS"]], [/^knuckleball/i, ["KN"]]];
  const codesOf = (type) => { const hit = CODES.find(([re]) => re.test(String(type || ""))); return hit ? hit[1] : null; };
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  // the pitcher's MLB (Savant) id: saved on the profile, or read from their MLB headshot link the way the profile does
  const mlbIdOf = (athlete) => String((athlete && athlete.mlbamId) || (athlete && window.extractMlbamId && window.extractMlbamId(athlete)) || "");
  const defaultSeason = () => { const d = new Date(); return d.getMonth() >= 4 ? d.getFullYear() : d.getFullYear() - 1; };
  // the seasons to choose from, newest first: back to 2020, the first Savant has arm angles for
  const seasons = () => Array.from({ length: defaultSeason() - 2019 }, (_, k) => defaultSeason() - k);
  // every pitcher's results with each pitch type that season (Savant's pitch arsenal stats), by "id|code"
  const arsenalStats = (year) => savantCsv(`${SAVANT}pitch-arsenal-stats?type=pitcher&pitchType=&year=${year}&team=&min=1&csv=true`)
    .then((rows) => new Map(rows.map((r) => [`${r.player_id}|${r.pitch_type}`, {
      pitchName: r.pitch_name, pitches: num(r.pitches), usage: num(r.pitch_usage), whiff: num(r.whiff_percent), putAway: num(r.put_away),
      xwoba: num(r.est_woba), hardHit: num(r.hard_hit_percent), rv100: num(r.run_value_per_100), rv: num(r.run_value),
    }])), () => new Map());
  // what Statcast Search has for each pitcher's pitch of one type that season (grouped by pitcher; a few seconds per
  // pitch type, kept for the visit), by id: extension (Savant's leaderboards leave it blank), release side (how far
  // from the middle of the rubber, either side), arm angle, and VAA, worked out from the average release, velo, IVB
  // and plate height the same way as a TrackMan bullpen's
  const statcastBy = (code, year) => savantCsv(`https://baseballsavant.mlb.com/statcast_search/csv?all=true&hfPT=${code}%7C&hfSea=${year}%7C&hfGT=R%7C&player_type=pitcher&group_by=name&min_pitches=1&min_results=0&sort_col=pitches&sort_order=desc&chk_stats_release_extension=on`)
    .then((rows) => new Map(rows.map((r) => {
      const v = num(r.velocity), ivbFt = num(r.api_break_z_induced), rz = num(r.release_pos_z), pz = num(r.plate_z), ext = num(r.release_extension), rx = num(r.release_pos_x);
      const vaa = v != null && ivbFt != null && rz != null && pz != null && window.TrackmanImport && window.TrackmanImport.vaaOf ? window.TrackmanImport.vaaOf({ speed: v, ivb: ivbFt * 12, relHeight: rz, plateHeight: pz, extension: ext }) : null;
      return [String(r.player_id), { ext, relSide: rx == null ? null : Math.abs(rx), vaa, armAngle: num(r.arm_angle) }];
    })), () => new Map());
  // Savant's pitcher_break_x is how far a pitch breaks sideways, never which way (it's positive for every pitch, a
  // curveball's included), so the side comes from the way its movement points (Savant's movement-inferred clock, from
  // behind the pitcher: past 12 toward 6 on the right is a righty's arm side, on the left a lefty's), or failing that
  // from the pitch type: curves, sliders, sweepers, slurves and cutters to the glove side, the rest to the arm side
  const GLOVE_SIDE = new Set(["CU", "KC", "SL", "ST", "SV", "FC"]);
  const armSideSign = (hand, code, dir) => {
    const m = dir ? num(dir.movement_inferred_clock_minutes) : null;
    const s = m == null ? 0 : Math.sin((m / 720) * 2 * Math.PI);
    if (Math.abs(s) > 0.05) return (hand === "L" ? -1 : 1) * Math.sign(s);
    return GLOVE_SIDE.has(code) ? -1 : 1;
  };
  // every MLB pitcher who threw this pitch type that season: velo, IVB, HB (arm side +), spin, spin direction and active
  // spin, release height and side, extension, arm angle, VAA, and how the pitch did (res)
  async function mlbPitchers(codes, year) {
    const [moves, spins, arms, ars, exts, dirs] = await Promise.all([
      Promise.all(codes.map((c) => savantCsv(`${SAVANT}pitch-movement?year=${year}&team=&min=50&pitch_type=${c}&hand=&x=pitcher_break_x&z=pitcher_break_z_induced&csv=true`))),
      savantCsv(`${SAVANT}pitch-arsenals?year=${year}&min=50&type=avg_spin&hand=&csv=true`).catch(() => []),
      savantCsv(`${SAVANT}pitcher-arm-angles?batSide=&dateStart=${year}-03-01&dateEnd=${year}-11-30&gameType=R&groupBy=&min=50&minGroupPitches=1&perspective=back&pitchHand=&pitchType=&season=${year}&size=small&sort=ascending&team=&csv=true`).catch(() => []),
      arsenalStats(year),
      Promise.all(codes.map((c) => statcastBy(c, year))),
      Promise.all(codes.map((c) => spinDirs(c, year))),
    ]);
    const spinBy = new Map(spins.map((r) => [String(r.pitcher || r.player_id), r]));
    const armBy = new Map(arms.map((r) => [String(r.pitcher), r]));
    const dirBy = dirs.map((rows) => new Map(rows.map((r) => [String(r.player_id), r])));
    const out = [];
    moves.forEach((rows, i) => rows.forEach((r) => {
      const id = String(r.pitcher_id), code = codes[i];
      const sp = spinBy.get(id), arm = armBy.get(id), ss = exts[i].get(id) || {}, dir = dirBy[i].get(id);
      const nm = String(r["last_name, first_name"] || "").split(",").map((x) => x.trim());
      out.push({
        id, name: nm.length > 1 ? `${nm[1]} ${nm[0]}` : nm[0], team: r.team_name_abbrev || "", hand: r.pitch_hand, code,
        velo: num(r.avg_speed), ivb: num(r.pitcher_break_z_induced), hb: num(r.pitcher_break_x) == null ? null : Math.abs(num(r.pitcher_break_x)) * armSideSign(r.pitch_hand, code, dir),
        spin: sp ? num(sp[`${code.toLowerCase()}_avg_spin`] || (code === "KC" ? sp.cu_avg_spin : null)) : null,
        relHeight: arm ? num(arm.release_ball_z) : null, armAngle: arm ? num(arm.ball_angle) : ss.armAngle != null ? ss.armAngle : null,
        ext: ss.ext != null ? ss.ext : null, relSide: ss.relSide != null ? ss.relSide : null, vaa: ss.vaa != null ? ss.vaa : null,
        tilt: dir ? num(dir.hawkeye_measured_clock_minutes) : null, eff: dir && dir.active_spin !== "" && dir.active_spin != null ? Math.round(num(dir.active_spin) * 100) : null,
        res: ars.get(`${id}|${code}`) || null,
      });
    }));
    return out;
  }
  // a pitcher's own MLB arsenal that season, most used first: each pitch's shape (when he threw 50) and results, with
  // the same pitch from every other pitcher of his hand to rank it against
  // (and each pitch's spin direction and active spin, as tilt and spinEff)
  async function mlbArsenal(id, hand, year) {
    const ars = await arsenalStats(year);
    const his = [...ars.entries()].filter(([k]) => k.split("|")[0] === String(id)).map(([k, res]) => ({ code: k.split("|")[1], res }));
    const [lists, dirs] = await Promise.all([
      Promise.all(his.map((m) => mlbPitchers([m.code], year).catch(() => []))),
      Promise.all(his.map((m) => spinDirs(m.code, year))),
    ]);
    return his.map((m, i) => {
      const shape = lists[i].find((p) => p.id === String(id)) || {};
      const dir = dirs[i].find((r) => String(r.player_id) === String(id));
      const h = hand || shape.hand;
      const spin = dir ? { tilt: num(dir.hawkeye_measured_clock_minutes), spinEff: dir.active_spin != null && dir.active_spin !== "" ? Math.round(num(dir.active_spin) * 100) : null, spinRate: num(dir.spin_rate) } : {};
      return { ...shape, ...spin, code: m.code, res: m.res, pool: lists[i].filter((p) => p.id !== String(id) && (!h || p.hand === h)).map((p) => p.res) };
    }).sort((a, b) => (b.res.usage || 0) - (a.res.usage || 0));
  }
  // Savant's spin direction leaderboard for one pitch type: each pitcher's spin, the direction it moves the ball (from
  // behind the pitcher, as clock minutes: the same as TrackMan's tilt) and active spin (a fraction)
  const spinDirs = (code, year) => savantCsv(`${SAVANT}spin-direction-pitches?year=${year}&min=1&sort=11&sortDir=asc&pitch_type=${code}&throws=&playerName=&team=&pov=Pit&csv=true`).catch(() => []);
  // how each pitch did, as Savant reports it; `good` says which way is better for the pitcher (run value is the
  // pitcher's: plus is runs saved)
  const RESULTS = [
    ["usage", "Usage", (v) => `${v}%`, null, "Share of his pitches"],
    ["whiff", "Whiff", (v) => `${v}%`, true, "Misses per swing"],
    ["putAway", "Put-away", (v) => `${v}%`, true, "Two-strike pitches that ended in a strikeout"],
    ["xwoba", "xwOBA", (v) => v.toFixed(3).replace(/^0/, ""), false, "Expected wOBA on the plate appearances it ended (lower is better)"],
    ["rv100", "RV/100", (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`, true, "Run value per 100 pitches (plus is runs saved)"],
  ];
  const goodPct = (v, xs, good) => { const p = pctOf(v, xs); return p == null || good == null ? null : good ? p : 100 - p; };
  const resHeads = () => RESULTS.map(([k, label, , , tip], i) => <th key={k} className={i === 0 ? "bp-res-first" : ""} title={tip}>{label}</th>);
  // the results cells for one pitcher's pitch, each tinted by where it ranks among `pool` (red good, blue not)
  const resCells = (res, pool) => RESULTS.map(([k, , fmt, good], i) => {
    const v = res ? res[k] : null;
    const p = v == null ? null : goodPct(v, pool.map((r) => (r ? r[k] : null)), good);
    return (
      <td key={k} className={i === 0 ? "bp-res-first" : ""} title={v == null ? "" : `${p != null ? `Better than ${p}% of them. ` : ""}${k === "rv100" && res.rv != null ? `${res.rv > 0 ? "+" : ""}${res.rv} runs over ${res.pitches} pitches` : `${res.pitches || "?"} pitches`}`}>
        {v == null ? "–" : <span className="bp-res" style={p == null ? null : { background: `hsla(${Math.round(210 - (p / 100) * 210)}, 75%, 50%, 0.22)` }}>{fmt(v)}</span>}
      </td>
    );
  });
  // Savant's pitch codes to our pitch types, for colors
  const CODE_TYPE = { FF: "Fastball", SI: "Sinker", FC: "Cutter", SL: "Slider", ST: "Sweeper", SV: "Slurve", CU: "Curveball", KC: "Knuckle Curve", CH: "ChangeUp", FS: "Splitter", KN: "Knuckleball" };
  // DST's other pitchers with this pitch type in their bullpens, averaged over all their sessions
  function dstPitchers(athlete, codes) {
    const S = window.AthleteStore, out = [];
    (S.allAthletes ? S.allAthletes() : []).forEach((a) => {
      if (String(a.id) === String(athlete.id)) return;
      const all = S.getBullpens(a.id);
      if (!all.length) return;
      const st = typeStats({ pitches: all.flatMap(livePitches) }).find((s) => { const c = codesOf(s.type); return c && c.some((x) => codes.includes(x)); });
      if (!st) return;
      const code = codesOf(st.type).find((x) => codes.includes(x));
      out.push({
        id: `dst-${a.id}`, name: a.name, team: "DST", hand: a.throws || "", dst: true, mlbamId: a.mlbamId || null, code,
        velo: st.speedAvg, ivb: st.ivb, hb: a.throws === "L" && st.hb != null ? -st.hb : st.hb, // TrackMan's break is the pitcher's view; comps go by arm side
        spin: st.spinAvg, relHeight: st.relHeight, relSide: st.relSide != null ? Math.abs(st.relSide) : null, ext: st.extension, vaa: st.vaa, tilt: st.tilt, eff: st.spinEff,
        armAngle: armAngleOf([{ relHeight: st.relHeight, relSide: st.relSide }], a.heightIn), // (from his release and height, when his profile has it)
      });
    });
    return out;
  }
  const FEATURES = [["velo", 1.5], ["ivb", 2], ["hb", 2], ["spin", 120], ["relHeight", 0.35], ["relSide", 0.35], ["ext", 0.35], ["vaa", 0.5], ["armAngle", 6], ["slotDev", 8]]; // what a mile, an inch, a foot, a degree is worth
  const matchOf = (me, p) => {
    let sum = 0, n = 0;
    FEATURES.forEach(([k, scale]) => { if (me[k] != null && p[k] != null) { sum += ((me[k] - p[k]) / scale) ** 2; n++; } });
    return n >= 3 ? Math.round(100 * Math.exp(-sum / n / 2)) : null;
  };
  const pctOf = (v, list) => { const xs = list.filter((x) => x != null); if (v == null || xs.length < 10) return null; return Math.round((xs.filter((x) => x < v).length / xs.length) * 100); };
  const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

  // ---- rarity: how unusual a pitch is among MLB pitches of its type thrown with the same hand -----------------------
  // How few MLB pitches look like it. Each trait is put on the same footing (standard deviations from the MLB average
  // for that pitch; spin direction around the clock), and the pitch's distance to its 5 most similar MLB pitches is
  // set against every MLB pitch's distance to its own 5 nearest: rarity is the share of those MLB pitches with closer
  // company than it has, so 99 means fewer look like it than for 99% of them. A pitch far out on any one trait, or an
  // unusual mix of ordinary ones, has few neighbors and scores high; a common shape scores low, however good it is.
  // The traits furthest from the usual are named.
  const KNN = 5;
  const rarityCache = new Map(); // a population's standing (its traits' spread and each pitch's nearest-5 distance), by who's in it
  const RARE_TRAITS = [
    ["velo", "harder than most", "softer than most"], ["ivb", "more vertical break", "less vertical break"], ["hb", "more arm-side run", "more glove-side movement"],
    ["spin", "more spin", "less spin"], ["eff", "more efficient spin", "more gyro"], ["tilt", "spin direction turned clockwise of the usual", "spin direction turned counterclockwise of the usual"],
    ["relHeight", "a higher release", "a lower release"], ["relSide", "a wider release", "a release closer to the middle"], ["ext", "longer extension", "shorter extension"],
    ["vaa", "a flatter approach angle", "a steeper approach angle"], ["armAngle", "a higher arm angle", "a lower arm angle"],
    ["slotDev", "more vertical movement than his arm slot gives", "more horizontal movement than his arm slot gives"],
  ];
  // traits that go around a circle (spin direction in clock minutes, the turn off the arm slot in degrees): their
  // middle is the circular mean, and each is measured the short way round from it
  const CIRCULAR = { tilt: 720, slotDev: 180 };
  function rarityOf(me, pop) {
    if (!pop.length) return null;
    const ckey = `${pop.length}|${pop[0].id}|${pop[0].code}|${pop[pop.length - 1].id}`;
    let base = rarityCache.get(ckey);
    if (!base) { base = rarityBase(pop); rarityCache.set(ckey, base); }
    const { zOf, zs, nearest } = base;
    if (nearest.length < 15) return null;
    const z = zOf(me);
    const mine = kthNearest(z, zs, -1);
    if (mine == null) return null;
    const stand = Object.entries(z).filter(([, v]) => Math.abs(v) >= 1.2).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3)
      .map(([k, v]) => { const t = RARE_TRAITS.find((x) => x[0] === k); return v > 0 ? t[1] : t[2]; });
    return { score: Math.round((nearest.filter((x) => x < mine).length / nearest.length) * 100), stand, n: nearest.length };
  }
  // How much each trait counts toward looking alike: the shape (the break) and where it's let go count most; velo, VAA,
  // extension and arm path next; spin direction as is; spin rate and efficiency least, as their work already shows in the break
  const RARE_WEIGHTS = { ivb: 2, hb: 2, relHeight: 2, relSide: 1.5, ext: 1.5, armAngle: 1.5, slotDev: 1.5, velo: 1.5, vaa: 1.5, tilt: 1, spin: 0.75, eff: 0.75 };
  // the distance between two pitches' traits: the weighted root mean square over the traits both have (at least four)
  const traitDistance = (a, b) => { let s = 0, w = 0, c = 0; for (const k in a) if (b[k] != null) { const wt = RARE_WEIGHTS[k] || 1; s += wt * (a[k] - b[k]) ** 2; w += wt; c++; } return c >= 4 ? Math.sqrt(s / w) : null; };
  // the distance to the 5th most similar pitch (skipping the pitch itself, at index `skip`)
  const kthNearest = (z, zs, skip) => {
    const ds = [];
    for (let i = 0; i < zs.length; i++) { if (i === skip) continue; const d = traitDistance(z, zs[i]); if (d != null) ds.push(d); }
    if (ds.length < KNN) return null;
    ds.sort((x, y) => x - y);
    return ds[KNN - 1];
  };
  function rarityBase(pop) {
    const stats = {};
    RARE_TRAITS.forEach(([k]) => {
      let xs = pop.map((p) => p[k]).filter((v) => v != null && Number.isFinite(v));
      if (xs.length < 15) return;
      let center = 0;
      const per = CIRCULAR[k];
      if (per) { const a = xs.map((x) => (x / per) * 2 * Math.PI); center = (Math.atan2(a.reduce((s, x) => s + Math.sin(x), 0), a.reduce((s, x) => s + Math.cos(x), 0)) / (2 * Math.PI)) * per; }
      const rel = (v) => (per ? ((((v - center) % per) + 1.5 * per) % per) - per / 2 : v);
      xs = xs.map(rel);
      const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
      const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length) || 1;
      stats[k] = { rel, mean, sd };
    });
    const zOf = (p) => { const z = {}; Object.entries(stats).forEach(([k, s]) => { if (p[k] != null && Number.isFinite(p[k])) z[k] = (s.rel(p[k]) - s.mean) / s.sd; }); return z; };
    const zs = pop.map(zOf);
    const nearest = zs.map((z, i) => kthNearest(z, zs, i)).filter((x) => x != null);
    return { zOf, zs, nearest };
  }
  const rarityColor = (s) => `hsl(${Math.round(210 - (s / 100) * 210)}, 70%, 45%)`;

  // ---- grips: a search for a comp's grip, and screenshots coaches add (the public "grips" storage,
  // supabase/migration_033_grips.sql), one per pitcher and pitch, shown wherever that pitcher's pitch comes up
  const GRIPS = "grips";
  let gripIndexP = null;
  const gripIndex = (fresh) => {
    if (!gripIndexP || fresh) gripIndexP = window.supabaseClient.storage.from(GRIPS).list("", { limit: 1000, sortBy: { column: "name", order: "asc" } })
      .then(({ data }) => new Map((data || []).map((f) => [f.name.replace(/\.\w+$/, ""), f.name])), () => new Map());
    return gripIndexP;
  };
  function GripCell({ pitcherId, code, name, pitch }) {
    const key = `${pitcherId}-${code}`;
    const [file, setFile] = useState(null);
    const [stamp, setStamp] = useState(0);
    const [busy, setBusy] = useState(false);
    const ref = useRef(null);
    useEffect(() => { let off = false; gripIndex().then((m) => { if (!off) setFile(m.get(key) || null); }); return () => { off = true; }; }, [key]);
    const url = file ? `${window.supabaseClient.storage.from(GRIPS).getPublicUrl(file).data.publicUrl}${stamp ? `?v=${stamp}` : ""}` : null;
    const add = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      setBusy(true);
      const ext = (((f.name || "").match(/\.(\w{2,4})$/) || [])[1] || "jpg").toLowerCase();
      const path = `${key}.${ext}`;
      const { error } = await window.supabaseClient.storage.from(GRIPS).upload(path, f, { upsert: true, contentType: f.type || "image/jpeg" });
      setBusy(false);
      if (error) { window.alert(/bucket not found/i.test(error.message || "") ? "Grip screenshots need supabase/migration_033_grips.sql run once in the SQL Editor." : "Couldn't add the screenshot. Check your connection and try again."); return; }
      await gripIndex(true);
      setFile(path); setStamp(Date.now());
    };
    const q = encodeURIComponent(`${name} ${pitch} grip`);
    return (
      <span className="bp-grip">
        {url && <a href={url} target="_blank" rel="noopener noreferrer" title={`${name}'s ${pitch} grip`}><img src={url} alt={`${name}'s ${pitch} grip`} /></a>}
        <a className="bp-grip-btn" href={`https://www.google.com/search?tbm=isch&q=${q}`} target="_blank" rel="noopener noreferrer" title={`Search for ${name}'s ${pitch} grip`}>🔍</a>
        <button type="button" className="bp-grip-btn" disabled={busy} title={url ? "Replace the grip screenshot" : "Add a screenshot of his grip"} onClick={() => ref.current && ref.current.click()}>📷</button>
        <input ref={ref} type="file" accept="image/*" hidden onChange={add} />
      </span>
    );
  }

  // `stats` is a bullpen's pitch types (typeStats), or, given `season`, the pitcher's own MLB arsenal that season
  // (each with its results as `res`), compared with everyone else's
  // `meLabel` names the pitch's own row (default: this session); `nowStat`, given, is the same pitch as it is now, for
  // rarity now beside the designed pitch's (Pitch Design)
  function CompsModule({ athlete, stats, season: fixed, mlbId, meLabel, nowStat }) {
    const fromMlb = fixed != null;
    const myId = String(mlbId || mlbIdOf(athlete));
    const [picked, setSeason] = useState(defaultSeason);
    const season = fromMlb ? fixed : picked;
    const [hand, setHandState] = useState(athlete.throws || "");
    const [data, setData] = useState({}); // pitch type -> { list, error }
    const [loading, setLoading] = useState(false);
    const [ars, setArs] = useState(() => new Map()); // "id|code" -> results, for DST pitchers who've pitched in MLB
    const mine = stats.filter((s) => s.type !== UNTAGGED && codesOf(s.type));
    const key = mine.map((s) => s.type).join("|");
    const setHand = (h) => { setHandState(h); try { window.AthleteStore.updateAthlete(athlete.id, { throws: h }); } catch (e) { /* kept for this visit */ } };
    useEffect(() => { if (athlete.throws && athlete.throws !== hand) setHandState(athlete.throws); }, [athlete.throws]); // eslint-disable-line
    useEffect(() => {
      let off = false;
      setLoading(true);
      Promise.all([arsenalStats(season), ...mine.map((s) => mlbPitchers(codesOf(s.type), season).then((list) => [s.type, { list }], (e) => [s.type, { list: [], error: String((e && e.message) || e) }]))])
        .then(([arsMap, ...pairs]) => {
          if (off) return;
          const next = Object.fromEntries(pairs);
          setArs(arsMap);
          // the pitcher's own hand, from Savant, when they're on it and it isn't set yet
          if (!hand && myId) {
            const me = pairs.flatMap((p) => p[1].list).find((p) => p.id === myId);
            if (me && me.hand) setHand(me.hand);
          }
          setData(next); setLoading(false);
        });
      return () => { off = true; };
    }, [season, key]); // eslint-disable-line
    const h = hand || "R";
    return (
      <div className="bp-comps">
        <div className="bp-comps-bar">
          <span className="pill-tabs bp-scope" role="group" aria-label="Throws">
            <button type="button" className={`pill-tab ${h === "R" ? "active" : ""}`} onClick={() => setHand("R")}>Throws R</button>
            <button type="button" className={`pill-tab ${h === "L" ? "active" : ""}`} onClick={() => setHand("L")}>Throws L</button>
          </span>
          {!fromMlb && (
            <select className="bp-tag" value={season} aria-label="MLB season" onChange={(e) => setSeason(Number(e.target.value))}>
              {seasons().map((y) => <option key={y} value={y}>{y} MLB season</option>)}
            </select>
          )}
          {!hand && <span className="timestamp-note">Set which hand he throws with, so he's compared with the right pitchers.</span>}
          {loading && <span className="timestamp-note">Loading Baseball Savant…</span>}
        </div>
        {mine.map((s) => {
          const d = data[s.type] || { list: [] };
          const codes = codesOf(s.type);
          const mlb = d.list.filter((p) => p.hand === h && p.id !== myId).map(withSlot);
          const dst = dstPitchers(athlete, codes).filter((p) => !p.hand || p.hand === h)
            .map((p) => withSlot({ ...p, res: p.mlbamId ? codes.map((c) => ars.get(`${p.mlbamId}|${c}`)).find(Boolean) || null : null }));
          const pool = [...mlb, ...dst];
          // the pitch's traits on Savant's footing: break by arm side (TrackMan's is the pitcher's view), release side
          // as distance from the middle. A bullpen has no arm angle of its own: it's worked out from the pitch's release
          // and his height (6'2" when his profile has none), as on the movement chart
          const meOf = (x) => withSlot({
            velo: x.speedAvg, ivb: x.ivb, hb: x.hbArm != null ? x.hbArm : x.hb == null ? null : h === "L" ? -x.hb : x.hb, spin: x.spinAvg,
            relHeight: x.relHeight, relSide: x.relSide != null ? Math.abs(x.relSide) : null, ext: x.extension, vaa: x.vaa, tilt: x.tilt, eff: x.spinEff,
            armAngle: x.armAngle != null ? x.armAngle : armAngleOf([{ relHeight: x.relHeight, relSide: x.relSide }], athlete.heightIn || 74),
            armEst: x.armAngle == null,
          });
          const me = meOf(s);
          const rare = rarityOf(me, mlb), rareNow = nowStat ? rarityOf(meOf(nowStat), mlb) : null;
          const comps = pool.map((p) => ({ ...p, match: matchOf(me, p) })).filter((p) => p.match != null).sort((a, b) => b.match - a.match).slice(0, 5);
          const resPool = mlb.map((p) => p.res);
          const meMlbRow = myId ? d.list.find((p) => p.id === myId) : null, meMlb = meMlbRow ? withSlot(meMlbRow) : null;
          // are the comps good pitches? their average results, ranked among everyone's
          const withRes = comps.filter((p) => p.res);
          const avgOf = (k) => { const xs = withRes.map((p) => p.res[k]).filter((v) => v != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
          const verdict = withRes.length ? RESULTS.filter(([k]) => k !== "usage").map(([k, label, fmt, good]) => {
            const v = avgOf(k);
            if (v == null) return null;
            const p = goodPct(v, resPool.map((r) => (r ? r[k] : null)), good);
            return `${label} ${fmt(k === "xwoba" ? v : Math.round(v * 10) / 10)}${p != null ? ` (${ordinal(p)} pct.)` : ""}`;
          }).filter(Boolean) : [];
          const pcts = [["Velo", pctOf(me.velo, mlb.map((p) => p.velo)), `${show(me.velo)} mph`], ["IVB", pctOf(me.ivb, mlb.map((p) => p.ivb)), `${show(me.ivb)} in`], ["Arm-side run", pctOf(me.hb, mlb.map((p) => p.hb)), `${show(me.hb)} in`], ["Spin", pctOf(me.spin, mlb.map((p) => p.spin)), `${show(me.spin)} rpm`], ["Release ht", pctOf(me.relHeight, mlb.map((p) => p.relHeight)), ftIn(me.relHeight)], ["Release side", pctOf(me.relSide, mlb.map((p) => p.relSide)), ftIn(me.relSide)], ["Extension", pctOf(me.ext, mlb.map((p) => p.ext)), ftIn(me.ext)], ["VAA", pctOf(me.vaa, mlb.map((p) => p.vaa)), deg(me.vaa)],
            ["Arm angle", pctOf(me.armAngle, mlb.map((p) => p.armAngle)), me.armAngle == null ? "–" : `${me.armEst ? "~" : ""}${me.armAngle}°`],
            ["Off arm slot", pctOf(me.slotDev, mlb.map((p) => p.slotDev)), fmtSlot(me.slotDev)]];
          return (
            <div key={s.type} className="bp-comp-type">
              <h4><span className="bp-dot" style={{ background: colorOf(s.type) }} />{s.type} <small>vs {season} {h === "L" ? "left" : "right"}-handed {codes.join("/")}s{mlb.length ? ` (${mlb.length} MLB pitchers)` : ""}</small></h4>
              {d.error ? <p className="assess-row-note">Couldn't reach Baseball Savant ({d.error}).</p> : (
                <React.Fragment>
                  {rare && (
                    <p className="bp-rarity">
                      <span className="bp-rarity-score" style={{ background: rarityColor(rare.score) }} title="0 is as ordinary as they come, 100 as unusual">Rarity {rare.score}</span>
                      {rareNow && <span className="bp-rarity-now">now {rareNow.score}</span>}
                      <span>more unusual than {rare.score}% of {season} {h === "L" ? "lefty" : "righty"} {codes.join("/")}s{rare.stand.length ? `, for ${rare.stand.length < 2 ? rare.stand[0] : `${rare.stand.slice(0, -1).join(", ")} and ${rare.stand[rare.stand.length - 1]}`}` : ", close to the usual shape"}</span>
                    </p>
                  )}
                  <div className="bp-pcts">
                    {pcts.map(([label, p, val]) => (
                      <span key={label} className="bp-pct" title={p == null ? "Not enough to compare" : `${label} ${val}: higher than ${p}% of them`}>
                        <span className="bp-pct-label">{label}</span><b>{val}</b>
                        <span className="bp-pct-bar"><i style={{ width: `${p == null ? 0 : Math.max(3, p)}%`, background: p == null ? "transparent" : `hsl(${Math.round(210 - (p / 100) * 210)}, 70%, 50%)` }} /></span>
                        <small>{p == null ? "–" : ordinal(p)}</small>
                      </span>
                    ))}
                  </div>
                  {comps.length > 0 ? (
                    <div className="bp-table-wrap">
                      <table className="assess-table bp-table bp-comp-table">
                        <thead><tr><th>Closest 5</th><th>Velo</th><th>IVB</th><th>HB</th><th>Spin</th><th>Rel. ht</th><th>Rel. side</th><th>Ext.</th><th>VAA</th><th>Arm angle</th><th title="How far the pitch's movement turns off the line of his arm angle: + more vertical than his slot gives (ride, or depth), − more horizontal (run, or sweep)">Off slot</th><th>Match</th>{resHeads()}<th>Grip</th></tr></thead>
                        <tbody>
                          <tr className="bp-comp-me"><td>{athlete.name} <small>{meLabel || (fromMlb ? `${season} MLB games` : "this session")}</small></td><td>{show(me.velo)}</td><td>{show(me.ivb)}</td><td>{show(me.hb)}</td><td>{show(me.spin)}</td><td>{ftIn(me.relHeight)}</td><td>{ftIn(me.relSide)}</td><td>{ftIn(me.ext)}</td><td>{deg(me.vaa)}</td><td title={me.armEst ? "From his release and height" : "Baseball Savant's"}>{me.armAngle != null ? `${me.armEst ? "~" : ""}${me.armAngle}°` : "–"}</td><td>{fmtSlot(me.slotDev)}</td><td></td>{fromMlb ? resCells(s.res, resPool) : RESULTS.map(([k], i) => <td key={k} className={i === 0 ? "bp-res-first" : ""}></td>)}<td></td></tr>
                          {meMlb && !fromMlb && (
                            <tr className="bp-comp-me"><td>{athlete.name} <small>{season} MLB games</small></td><td>{show(meMlb.velo)}</td><td>{show(meMlb.ivb)}</td><td>{show(meMlb.hb)}</td><td>{show(meMlb.spin)}</td><td>{ftIn(meMlb.relHeight)}</td><td>{ftIn(meMlb.relSide)}</td><td>{ftIn(meMlb.ext)}</td><td>{deg(meMlb.vaa)}</td><td>{meMlb.armAngle != null ? `${meMlb.armAngle}°` : "–"}</td><td>{fmtSlot(meMlb.slotDev)}</td><td></td>{resCells(meMlb.res, resPool)}<td></td></tr>
                          )}
                          {comps.map((p) => (
                            <tr key={p.id}>
                              <td>{p.dst ? p.name : <a href={`https://baseballsavant.mlb.com/savant-player/${p.id}`} target="_blank" rel="noopener noreferrer">{p.name}</a>}{p.dst ? <span className="bp-dst-tag">DST</span> : <small> {p.team}</small>}</td>
                              <td>{show(p.velo)}</td><td>{show(p.ivb)}</td><td>{show(p.hb)}</td><td>{show(p.spin)}</td><td>{ftIn(p.relHeight)}</td><td>{ftIn(p.relSide)}</td><td>{ftIn(p.ext)}</td><td>{deg(p.vaa)}</td><td>{p.armAngle != null ? `${p.dst ? "~" : ""}${p.armAngle}°` : "–"}</td><td>{fmtSlot(p.slotDev)}</td><td><b>{p.match}%</b></td>{resCells(p.res, resPool)}
                              <td>{p.dst ? "" : <GripCell pitcherId={p.id} code={p.code} name={p.name} pitch={String(CODE_TYPE[p.code] || s.type).toLowerCase()} />}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : !loading && <p className="assess-row-note">No comps found for this pitch yet.</p>}
                  {verdict.length > 0 && <p className="bp-comp-verdict"><b>The {withRes.length} closest{withRes.length < comps.length ? " with MLB results" : ""}, on average:</b> {verdict.join(" · ")}<span className="timestamp-note"> Percentile among {season} {h === "L" ? "lefty" : "righty"} {codes.join("/")}s; higher is better for the pitcher.</span></p>}
                </React.Fragment>
              )}
            </div>
          );
        })}
        <p className="timestamp-note">MLB numbers are each pitcher's season averages on Baseball Savant (at least 50 of that pitch); DST rows are our other pitchers' bullpens. Percentiles are among MLB pitchers throwing that pitch with the same hand. Match weighs velo, IVB, horizontal break, spin, release height, release side, extension, VAA, arm angle and how far the movement turns off the arm slot together (release side as distance from the middle of the rubber; MLB VAA worked out from each pitcher's average release, velo, IVB and plate height, as a bullpen's is), and the closest five are shown. Arm angle is Savant's in MLB games; for a bullpen (marked ~) it's worked out from the pitch's release and his height on his profile (6'2" if there's none). Off slot is how far the pitch's movement turns off the line of his arm angle on the movement chart: + more vertical than his slot gives (ride on a fastball, depth on a curveball), − more horizontal (run on a changeup, sweep on a slider); hitters read the arm, so a pitch that doesn't move the way the arm looks is harder to pick up. Rarity is how few MLB pitches of its type, thrown with the same hand, look like it, across velo, break, spin and its efficiency and direction, release height and side, extension, VAA, arm angle and off slot (break and release height count most; release side, extension, arm angle, off slot, velo and VAA next; spin rate and efficiency least): 99 means fewer pitches look like it than for 99% of MLB pitches, 0 that it has plenty of company. It measures how unusual the shape is, not how good the pitch is. Bullpen numbers run a little different from game ones (intensity, a different tracking system), so read comps as a shape match, not a projection. Usage, whiff, put-away, xwOBA and run value are each pitcher's results with that pitch in MLB games that season (Savant's pitch arsenal stats; run value is the pitcher's, plus is runs saved), shaded red for better than most of that pitch, blue for worse; hover a number for its rank and pitch count. A small sample (a reliever's third pitch) can swing them a lot.</p>
      </div>
    );
  }

  // the pitcher's own MLB arsenal, for a pitcher linked to MLB who pitched that season: every pitch he threw in
  // games, its shape and how it did, ranked among the same pitch from pitchers of his hand
  // `full` (the Statcast tab) adds each pitch's spinning ball and its comps, all from Savant
  function MlbArsenal({ athlete, mlbId, full }) {
    const id = String(mlbId || mlbIdOf(athlete));
    const [season, setSeason] = useState(defaultSeason);
    const [st, setSt] = useState({ loading: true, rows: [], error: "" });
    const [spinCtl, setSpinCtl] = useSpinCtl();
    const [zoomBall, setZoomBall] = useState(null);
    useEffect(() => {
      let off = false;
      setSt((s) => ({ ...s, loading: true }));
      mlbArsenal(id, athlete.throws, season)
        .then((rows) => { if (!off) setSt({ loading: false, rows, error: "" }); }, (e) => { if (!off) setSt({ loading: false, rows: [], error: String((e && e.message) || e) }); });
      return () => { off = true; };
    }, [id, athlete.throws, season]);
    const total = st.rows.reduce((n, r) => n + (r.res.pitches || 0), 0);
    // the arsenal as pitch types, the way the balls and comps take a bullpen's
    const asTypes = st.rows.filter((r) => CODE_TYPE[r.code]).map((r) => ({
      type: CODE_TYPE[r.code], qty: r.res.pitches, speedAvg: r.velo, ivb: r.ivb, hb: r.hb, hbArm: r.hb, spinAvg: r.spin != null ? Math.round(r.spin) : r.spinRate, relHeight: r.relHeight, extension: r.ext, relSide: r.relSide, vaa: r.vaa, armAngle: r.armAngle,
      tilt: r.tilt, spinEff: r.spinEff, res: r.res,
    }));
    const balls = asTypes.filter((s) => s.spinAvg != null);
    // the movement chart (pitcher's view, as a bullpen's: a righty's arm side to the right), each pitch at its season
    // average, with his arm angle: Savant's measured one (by the pitches thrown), else worked out from his release
    const left = athlete.throws === "L";
    const moves = asTypes.filter((s) => s.ivb != null && s.hb != null).map((s) => ({ type: s.type, x: left ? -s.hb : s.hb, y: s.ivb, tip: `${s.ivb} IVB, ${s.hb} HB arm side, ${s.speedAvg} mph, ${s.qty} pitches${s.armAngle != null ? `, ${fmtSlot(slotDevOf(s))} off his arm slot` : ""}` }));
    const moveR = Math.max(25, Math.ceil(Math.max(0, ...moves.map((m) => Math.max(Math.abs(m.x), Math.abs(m.y)))) / 5) * 5 + 5);
    const measured = asTypes.filter((s) => s.armAngle != null && s.qty);
    const savantArm = measured.length ? Math.round(measured.reduce((n, s) => n + s.armAngle * s.qty, 0) / measured.reduce((n, s) => n + s.qty, 0)) : null;
    const armDeg = savantArm != null ? savantArm : armAngleOf(asTypes.map((s) => ({ relHeight: s.relHeight, relSide: s.relSide })), athlete.heightIn || 74);
    const armLine = armDeg == null ? null : { deg: armDeg, side: left ? -1 : 1, note: savantArm != null ? `Arm angle ${armDeg}°: Baseball Savant's, measured from his shoulder to the ball at release in his ${season} games.` : `Arm angle about ${armDeg}°, worked out from his average release in ${season} and his height.` };
    return (
      <div className="bp-comps">
        <div className="bp-comps-bar">
          <select className="bp-tag" value={season} aria-label="MLB season" onChange={(e) => setSeason(Number(e.target.value))}>
            {seasons().map((y) => <option key={y} value={y}>{y} MLB season</option>)}
          </select>
          {st.loading && <span className="timestamp-note">Loading Baseball Savant…</span>}
          {!st.loading && total > 0 && <span className="timestamp-note">{total.toLocaleString()} pitches · <a href={`https://baseballsavant.mlb.com/savant-player/${id}`} target="_blank" rel="noopener noreferrer">Savant page</a></span>}
        </div>
        {st.error ? <p className="assess-row-note">Couldn't reach Baseball Savant ({st.error}).</p>
          : !st.loading && !st.rows.length ? <p className="assess-row-note">No MLB pitches for him in {season}.</p>
          : st.rows.length > 0 && (
            <div className="bp-table-wrap">
              <table className="assess-table bp-table bp-comp-table">
                <thead><tr><th>Pitch</th><th>Pitches</th><th>Velo</th><th>IVB</th><th>HB</th><th>Spin</th><th>Ext.</th><th title="How far the pitch's movement turns off the line of his arm angle: + more vertical than his slot gives (ride, or depth), − more horizontal (run, or sweep)">Off slot</th>{resHeads()}</tr></thead>
                <tbody>
                  {st.rows.map((r) => (
                    <tr key={r.code}>
                      <td><span className="bp-dot" style={{ background: colorOf(CODE_TYPE[r.code]) }} />{r.res.pitchName || r.code}</td>
                      <td>{show(r.res.pitches)}</td><td>{show(r.velo)}</td><td>{show(r.ivb)}</td><td>{show(r.hb)}</td><td>{show(r.spin)}</td><td>{ftIn(r.ext)}</td><td>{fmtSlot(slotDevOf(r))}</td>{resCells(r.res, r.pool)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        <p className="timestamp-note">His MLB regular-season games on Baseball Savant. Shape shows once he's thrown 50 of a pitch. Results are shaded against the same pitch from {athlete.throws === "L" ? "left" : athlete.throws === "R" ? "right" : "same"}-handed pitchers who threw at least 50 (red better, blue worse); hover for the rank.</p>
        {full && !st.error && (
          <div className="bp-savant-sec">
            {/* its own year switch (the same season as the rest of the tab), to step back through his seasons */}
            <div className="bp-savant-head"><h3>Movement <small>{season} MLB, pitcher's view</small></h3>
              <span className="pill-tabs bp-scope" role="group" aria-label="Season">
                {seasons().slice().reverse().map((y) => <button key={y} type="button" className={`pill-tab ${season === y ? "active" : ""}`} onClick={() => setSeason(y)}>{y}</button>)}
              </span>
            </div>
            {moves.length > 0 ? (
              <div className="bp-savant-move">
                <ScatterChart pts={[]} avgs={moves} xr={[-moveR, moveR]} yr={[-moveR, moveR]} step={10} xLabel="Horz. break (in)" yLabel="Induced vert. break (in)"
                  label={`Movement: each pitch's ${season} average`} picked={null} onPick={() => {}} tip={() => ""} show="avgs" armLine={armLine} />
              </div>
            ) : <p className="assess-row-note">{st.loading ? "Loading Baseball Savant…" : `No movement for him in ${season}: a pitch shows once he's thrown 50 of it in a season.`}</p>}
            <p className="timestamp-note">Each pitch at its average induced vertical break and horizontal break in his {season} games.{armLine ? ` The dotted line is his arm angle (${armDeg}°${savantArm != null ? ", Savant's" : ", estimated"}): a pitch thrown straight off his hand moves along it, and fastballs usually sit near it.` : ""}</p>
          </div>
        )}
        {full && balls.length > 0 && (
          <div className="bp-savant-sec">
            <div className="bp-savant-head"><h3>Spin by pitch <small>{season} MLB, {spinCtl.pov === "pitcher" ? "pitcher's view" : "catcher's view"}</small></h3><SpinControls ctl={spinCtl} set={setSpinCtl} /></div>
            <div className="bp-balls">{balls.map((s) => <SpinBall key={s.type} s={s} ctl={spinCtl} onZoom={() => setZoomBall(s.type)} />)}</div>
            <p className="timestamp-note">Each ball turns on that pitch's average spin axis in his MLB games (Savant's measured spin direction, on the pitcher's clock like TrackMan's tilt) and its active spin, which is Savant's spin efficiency (gyro is the rest). Click a ball to zoom in.</p>
            {zoomBall && <SpinZoom list={balls} type={zoomBall} onType={setZoomBall} ctl={spinCtl} set={setSpinCtl} />}
          </div>
        )}
        {full && asTypes.some((s) => codesOf(s.type)) && (
          <div className="bp-savant-sec">
            <div className="bp-savant-head"><h3>Comps <small>the MLB pitchers whose {season} pitches are shaped most like his</small></h3></div>
            <CompsModule athlete={athlete} stats={asTypes} season={season} mlbId={id} />
          </div>
        )}
      </div>
    );
  }

  // how a coach has arranged a session's modules (order, half width, folded away), kept per coach on this computer
  // the report's modules in order; the ones under `hidden` are off the report until a coach adds them (Add a module),
  // and any can be taken off (✕)
  const DEFAULT_LAYOUT = {
    order: ["types", "goals", "movement", "release", "spin", "tilt", "heatmap", "location", "ranges", "comps", "arsenal", "pitches", "trend", "sessions", "notes"],
    half: { movement: true, release: true, tilt: true, heatmap: true, location: true },
    closed: { pitches: true },
    hidden: { tilt: true, heatmap: true, location: true, ranges: true, sessions: true },
  };
  const layoutKey = () => `bullpenLayout:${(window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "me"}`;
  const readLayout = () => {
    try { const v = JSON.parse(localStorage.getItem(layoutKey()) || "null"); if (v && Array.isArray(v.order)) return { order: v.order, half: { ...Object.fromEntries(Object.entries(DEFAULT_LAYOUT.half).filter(([k]) => !v.order.includes(k))), ...(v.half || {}) }, closed: v.closed || {}, hidden: { ...Object.fromEntries(Object.entries(DEFAULT_LAYOUT.hidden).filter(([k]) => !v.order.includes(k))), ...(v.hidden || {}) } }; } catch (e) { /* private window */ }
    return DEFAULT_LAYOUT;
  };
  const writeLayout = (v) => { try { localStorage.setItem(layoutKey(), JSON.stringify(v)); } catch (e) { /* private window: not remembered */ } };

  function SessionDetail({ session, sessions, onSave, athlete }) {
    const stats = typeStats(session);
    const live = livePitches(session);
    const removed = (session.pitches || []).filter((p) => p.removed);
    const [notes, setNotes] = useState(session.notes || "");
    const timer = useRef(null);
    const latest = useRef(session);
    latest.current = session;
    const total = live.length || stats.reduce((n, s) => n + s.qty, 0);
    const changeNotes = (v) => { setNotes(v); clearTimeout(timer.current); timer.current = setTimeout(() => onSave({ ...latest.current, notes: v }), 500); };
    // changes one session's pitches: this one, or (from a chart showing every session) another
    const editPitches = (nos, patch, sid) => {
      const base = !sid || sid === latest.current.id ? { ...latest.current, notes } : (sessions || []).find((s) => s.id === sid);
      if (base) onSave({ ...base, pitches: (base.pitches || []).map((p) => (nos.includes(p.no) ? { ...p, ...patch } : p)) });
    };
    // tagging pitches after the fact: from a dot on a chart, from its row, or every checked row at once
    const untagged = live.filter((p) => !p.type).length;
    const [checked, setChecked] = useState([]);
    const [picked, setPicked] = useState(null); // the pitch clicked on a chart
    const [focus, setFocus] = useState([]); // pitch types picked in the charts' key; the others dim (none picked: all show)
    const [chartShow, setChartShowState] = useState(() => { try { return localStorage.getItem("bullpenChartShow") || "both"; } catch (e) { return "both"; } });
    const setChartShow = (v) => { setChartShowState(v); if (v === "avgs") setPicked(null); try { localStorage.setItem("bullpenChartShow", v); } catch (e) { /* not remembered */ } };
    const [spinCtl, setSpinCtl] = useSpinCtl();
    const [zoomBall, setZoomBall] = useState(null); // the pitch type whose ball is open large
    const toggleFocus = (t) => setFocus((f) => (f.includes(t) ? f.filter((x) => x !== t) : [...f, t]));
    const tagOptions = [...new Set([...TAG_TYPES, ...(session.pitches || []).map((p) => p.type).filter(Boolean)])].sort(byType);
    const retag = async (nos, value, sid) => {
      let type = value;
      if (value === "__other") {
        type = await window.askText({ title: "Tag as", text: "The pitch type's name, e.g. Gyro Slider.", placeholder: "Pitch type", ok: "Tag", maxLength: 30 });
        if (!type) return;
      }
      editPitches(nos, { type, typeGuessed: false, retagged: true }, sid);
      setChecked([]);
    };
    // a session's Edgertronic video: which pitch's clip is open, and saving a change to the clips
    const [vid, setVid] = useState(null); // { sid, no }
    const saveVideo = (sid, video) => {
      const base = !sid || sid === latest.current.id ? { ...latest.current, notes } : (sessions || []).find((s) => s.id === sid);
      if (!base) return;
      const next = { ...base };
      if (video) next.video = video; else delete next.video;
      onSave(next);
    };
    const sessionOf = (sid) => (!sid || sid === session.id ? session : (sessions || []).find((s) => s.id === sid)) || session;
    const BV = window.BullpenVideo;
    const removePitches = (nos, sid) => { editPitches(nos, { removed: true }, sid); setChecked([]); setPicked(null); };
    const toggle = (no) => setChecked((c) => (c.includes(no) ? c.filter((x) => x !== no) : [...c, no]));
    // numbers changed by hand (an extension TrackMan got wrong, say): one pitch's, or every pitch's (the checked ones,
    // if any are) at once. TrackMan's own number is kept in p.orig so it can be put back, and VAA is worked out again.
    const [editing, setEditing] = useState(false);
    // The PDF report's box: { notes, busy, msg, to, cc, subject, body, link, linkErr, sent }. It opens with his email,
    // and the link to the bullpen's video in Google Drive in the message (shared by link first, if it wasn't yet).
    const [pdf, setPdf] = useState(null);
    const vfile = session.video && session.video.files && session.video.files.length === 1 ? session.video.files[0] : null;
    const pdfOpts = (notesText) => ({
      athlete: { name: (athlete && athlete.name) || "", throws: athlete && athlete.throws, heightIn }, session, stats, pitches: live.slice().sort((a, b) => a.no - b.no),
      armDeg: armAngleOf(live, heightIn || 74), notes: notesText, colorOf, effOf,
      heightNote: heightIn ? "from his release and height" : "from his release, assuming 6'2\"",
    });
    const openPdf = () => {
      const link = (vfile && vfile.link) || "", mail = (l) => window.BullpenPdf.mailText({ athlete: athlete || {}, session, link: l });
      setPdf({ notes: notes || "", busy: false, msg: "", to: (athlete && athlete.email) || "", cc: "", subject: `Your bullpen report · ${fmtDate(session.date)}`, body: mail(link), link, linkErr: "", sent: false });
      if (vfile && vfile.drive && !vfile.link && window.BullpenCut) {
        window.BullpenCut.shareLink(vfile).then((l) => {
          saveVideo(session.id, { ...session.video, files: [{ ...vfile, link: l }] });
          setPdf((c) => c && { ...c, link: l, body: c.body === mail("") ? mail(l) : `${c.body}\n\nThe video of the bullpen:\n${l}` });
        }, (e) => setPdf((c) => c && { ...c, linkErr: (e && e.message) || String(e) }));
      }
    };
    const parseVal = (k, raw) => {
      const s = String(raw).trim();
      if (!s) return undefined;
      if (k === "tilt") { const m = s.match(/^(\d{1,2}):(\d{2})$/); return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 && Number(m[2]) < 60 ? `${Number(m[1])}:${m[2]}` : undefined; }
      const v = FEET.includes(k) && window.TrackmanImport ? window.TrackmanImport.feet(s) : parseFloat(s.replace(/[%"]/g, ""));
      return typeof v === "number" && Number.isFinite(v) ? v : undefined;
    };
    const withVaa = (p) => { const a = window.TrackmanImport && window.TrackmanImport.vaaOf ? window.TrackmanImport.vaaOf(p) : null; return a != null ? { ...p, vaa: a } : p; };
    // Undo and Redo for the numbers changed by hand (while this bullpen is open), and TrackMan's numbers put back for
    // one column, kept or not: a change's pitches go in as one step
    const hist = useRef({ past: [], future: [] });
    const [, setHistN] = useState(0);
    const commitPitches = (pitches) => {
      const h = hist.current;
      h.past.push(latest.current.pitches || []); if (h.past.length > 60) h.past.shift();
      h.future = [];
      setHistN((n) => n + 1);
      onSave({ ...latest.current, notes, pitches });
    };
    const undoEdit = () => { const h = hist.current; if (!h.past.length) return; h.future.push(latest.current.pitches || []); setHistN((n) => n + 1); onSave({ ...latest.current, notes, pitches: h.past.pop() }); };
    const redoEdit = () => { const h = hist.current; if (!h.future.length) return; h.past.push(latest.current.pitches || []); setHistN((n) => n + 1); onSave({ ...latest.current, notes, pitches: h.future.pop() }); };
    const setMetric = (nos, k, raw) => {
      const v = parseVal(k, raw);
      if (v === undefined) return false;
      commitPitches((latest.current.pitches || []).map((p) => {
        if (!nos.includes(p.no)) return p;
        const orig = { ...(p.orig || {}) };
        if (!Object.prototype.hasOwnProperty.call(orig, k)) orig[k] = p[k] ?? null;
        const next = { ...p, [k]: v };
        if (orig[k] === v) delete orig[k];
        if (Object.keys(orig).length) next.orig = orig; else delete next.orig;
        return ["extension", "relHeight", "speed", "ivb"].includes(k) ? withVaa(next) : next;
      }));
      return true;
    };
    // TrackMan's number back in column k, on every pitch where it was changed
    const resetKey = (k) => commitPitches((latest.current.pitches || []).map((p) => {
      if (!isEdited(p, k)) return p;
      const { [k]: was, ...orig } = p.orig, next = { ...p, [k]: was };
      if (Object.keys(orig).length) next.orig = orig; else delete next.orig;
      return ["extension", "relHeight", "speed", "ivb"].includes(k) ? withVaa(next) : next;
    }));
    const editedIn = (k) => live.some((p) => isEdited(p, k));
    const editedCount = (session.pitches || []).filter((p) => p.orig && Object.keys(p.orig).length).length;
    const resetEdits = async () => {
      const ok = await window.askConfirm({ title: "Put TrackMan's numbers back?", text: `Every number changed by hand on ${editedCount === 1 ? "1 pitch" : `${editedCount} pitches`} goes back to what the report had. (Undo brings them back.)`, ok: "Put them back" });
      if (!ok) return;
      commitPitches((latest.current.pitches || []).map((p) => { if (!p.orig) return p; const { orig, ...rest } = p; return withVaa({ ...rest, ...orig }); }));
    };
    // the top row's cell for column k: set it for every pitch (or the checked), and ↺ to put TrackMan's back in it
    const allCell = (k) => (
      <span className="bp-all-cell">
        {numInput(`all-${k}`, "", `Set ${k} for ${checked.length ? "the checked pitches" : "every pitch"}`, (t) => setMetric(checked.length ? checked : live.map((p) => p.no), k, t), "all")}
        {editedIn(k) && <button type="button" className="bp-reset-col" title="Put TrackMan's numbers back in this column" aria-label={`Put TrackMan's ${k} back`} onClick={() => resetKey(k)}>↺</button>}
      </span>
    );
    const editText = (p, k) => (p[k] == null ? "" : FEET.includes(k) ? ftIn(p[k]) : String(p[k]));
    const numInput = (key, value, label, onSet, placeholder) => (
      <input key={key} className="bp-num-in" defaultValue={value} placeholder={placeholder} aria-label={label}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = value; e.currentTarget.blur(); } }}
        onBlur={(e) => { const t = e.currentTarget.value; if (t.trim() === String(value).trim()) return; if (!onSet(t)) e.currentTarget.value = value; else if (!value) e.currentTarget.value = ""; }} />
    );
    // a pitch's cell for figure k: its input while editing, else the number (marked if it was changed by hand)
    const cellOf = (p, k, text) => {
      if (editing) return <td>{numInput(`${p.no}-${k}-${p[k]}`, editText(p, k), `Pitch ${p.no} ${k}`, (t) => setMetric([p.no], k, t))}</td>;
      if (isEdited(p, k)) { const o = p.orig[k]; return <td className="bp-edited" title={`Changed by hand: TrackMan had ${o == null ? "nothing" : FEET.includes(k) ? ftIn(o) : o}`}>{text}*</td>; }
      return <td>{text}</td>;
    };
    const tagSelect = (value, onPick, label) => (
      <select className="bp-tag" value={value} aria-label={label} onChange={(e) => onPick(e.target.value)}>
        <option value="">Untagged</option>
        {tagOptions.map((t) => <option key={t} value={t}>{t}</option>)}
        <option value="__other">Other…</option>
      </select>
    );
    const vaaNote = live.some((p) => p.vaa != null);
    // the pitcher's pitch design goals, to hold this bullpen up against (Pitch Design tab)
    const goalPlan = athlete && window.AthleteStore.getPitchDesign ? window.AthleteStore.getPitchDesign(athlete.id) : null;

    // the two charts, for this session or every session (remembered on this computer)
    const [scope, setScopeState] = useState(() => { try { return localStorage.getItem("bullpenChartScope") || "session"; } catch (e) { return "session"; } });
    const setScope = (v) => { setScopeState(v); setPicked(null); try { localStorage.setItem("bullpenChartScope", v); } catch (e) { /* private window */ } };
    const many = (sessions || []).length > 1;
    const all = scope === "all" && many;
    const chartPitches = (all ? sessions : [session]).flatMap((s) => livePitches(s).map((p) => ({ ...p, sid: s.id, key: `${s.id}:${p.no}`, dateLabel: all ? shortDate(s.date) : "" })));
    const chartStats = all ? typeStats({ pitches: chartPitches }) : stats;
    const mv = chartPitches.filter((p) => typeof p.hb === "number" && typeof p.ivb === "number").map((p) => ({ ...p, x: p.hb, y: p.ivb }));
    const mvR = Math.max(25, Math.ceil(Math.max(0, ...mv.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y)))) / 5) * 5 + 5);
    // his arm angle on the movement chart, from these pitches' release and his height (the profile's; for a player
    // linked to MLB without one, MLB's, kept on the profile); TrackMan's break is the pitcher's view, so a righty's arm
    // side is to the right
    const [mlbHeight, setMlbHeight] = useState(null);
    useEffect(() => {
      if (!athlete || athlete.heightIn || !athlete.mlbamId) return undefined;
      let live = true;
      fetch(`https://statsapi.mlb.com/api/v1/people/${athlete.mlbamId}`).then((r) => r.json()).then((j) => {
        const m = /^(\d)'\s*(\d{1,2})/.exec(((j.people || [])[0] || {}).height || "");
        if (!m || !live) return;
        const h = Number(m[1]) * 12 + Number(m[2]);
        setMlbHeight(h);
        window.AthleteStore.updateAthlete(athlete.id, { heightIn: h });
      }).catch(() => {});
      return () => { live = false; };
    }, [athlete && athlete.id]); // eslint-disable-line
    const heightIn = (athlete && athlete.heightIn) || mlbHeight;
    const armDeg = armAngleOf(chartPitches, heightIn || 74);
    const armLine = armDeg == null ? null : {
      deg: armDeg, side: athlete && athlete.throws === "L" ? -1 : 1,
      note: `Arm angle about ${armDeg}°: from ${all ? "these sessions'" : "this session's"} average release (${ftIn(chartPitches.filter((p) => typeof p.relHeight === "number").reduce((s, p, i, a) => s + p.relHeight / a.length, 0))} high) and ${heightIn ? `his height (${Math.floor(heightIn / 12)}'${Math.round(heightIn % 12)}")` : "a height of 6'2\" (none on his profile: add it there for a truer angle)"}, the shoulder taken as 70% of it.`,
    };
    const rl = chartPitches.filter((p) => typeof p.relSide === "number" && typeof p.relHeight === "number").map((p) => ({ ...p, x: -p.relSide, y: p.relHeight })); // mirrored: TrackMan's release side is the pitcher's, this is the catcher's view
    const rlX = rangeOf(rl.map((p) => p.x), [-4, 4], 1), rlY = rangeOf(rl.map((p) => p.y), [0, 7], 1);
    const pk = picked != null ? chartPitches.find((p) => p.key === picked) : null;

    // the charts' pitch key: click a type to bring it forward (the others dim), click more to add them, again to drop one
    const pitchKey = (
      <div className="bp-key" role="group" aria-label="Pitch types on the charts">
        {chartStats.map((s) => {
          const on = focus.includes(s.type), off = focus.length > 0 && !on;
          return (
            <button key={s.type} type="button" className={`bp-key-chip${on ? " on" : ""}${off ? " off" : ""}`} aria-pressed={on} title={on ? `Stop picking out ${s.type}` : `Pick out ${s.type}`} onClick={() => toggleFocus(s.type)}>
              <span className="bp-dot" style={{ background: s.type === UNTAGGED ? "transparent" : colorOf(s.type) }} />{s.type} <small>{s.qty}</small>
            </button>
          );
        })}
        {focus.length > 0 && <button type="button" className="bp-key-all" onClick={() => setFocus([])}>Show all</button>}
        <span className="pill-tabs bp-scope bp-show" role="group" aria-label="Show on the charts">
          {[["both", "Pitches + averages"], ["pitches", "Pitches"], ["avgs", "Averages"]].map(([k, label]) => <button key={k} type="button" className={`pill-tab ${chartShow === k ? "active" : ""}`} onClick={() => setChartShow(k)}>{label}</button>)}
        </span>
      </div>
    );
    // ---- the report's modules, which a coach can arrange: drag one by its ⋮⋮, make it half or full width, fold it
    // away. The arrangement is kept per coach on this computer.
    const scopeToggle = many ? (
      <span className="pill-tabs bp-scope" role="group" aria-label="Charts show">
        <button type="button" className={`pill-tab ${!all ? "active" : ""}`} onClick={() => setScope("session")}>This session</button>
        <button type="button" className={`pill-tab ${all ? "active" : ""}`} onClick={() => setScope("all")}>All ({sessions.length})</button>
      </span>
    ) : null;
    const spinStats = stats.filter((s) => s.spinAvg != null && s.type !== UNTAGGED);
    const spinControls = <SpinControls ctl={spinCtl} set={setSpinCtl} />;
    // the added charts' own switches (remembered on this computer)
    const remembered = (key, dflt) => { try { return localStorage.getItem(key) || dflt; } catch (e) { return dflt; } };
    const [tiltMode, setTiltModeState] = useState(() => remembered("bullpenTiltMode", "measured"));
    const setTiltMode = (v) => { setTiltModeState(v); try { localStorage.setItem("bullpenTiltMode", v); } catch (e) { /* not remembered */ } };
    const [rangeMetric, setRangeMetricState] = useState(() => remembered("bullpenRangeMetric", "speed"));
    const setRangeMetric = (v) => { setRangeMetricState(v); try { localStorage.setItem("bullpenRangeMetric", v); } catch (e) { /* not remembered */ } };
    const hasLoc = chartPitches.some((p) => typeof p.plateSide === "number" && typeof p.plateHeight === "number");
    const modules = {
      types: {
        title: "Pitch types",
        body: (
          <React.Fragment>
            <div className="bp-counts">
              {stats.map((s) => <span key={s.type} className="bp-count"><span className="bp-dot" style={{ background: colorOf(s.type) }} />{s.type} <b>{s.qty}</b></span>)}
            </div>
            <div className="bp-table-wrap">
              <table className="assess-table bp-table">
                <thead><tr><th>Pitch type</th><th>Qty</th><th>Velo avg</th><th>Velo max</th><th>Spin</th><th>IVB</th><th>HB</th><th title="Vertical approach angle at the plate, estimated">VAA</th><th>Rel. ht</th><th>Rel. side</th><th>Ext.</th><th>Spin eff.</th></tr></thead>
                <tbody>
                  {stats.map((s) => {
                    const ed = (k, text) => (s.edited.includes(k) ? <span className="bp-edited" title="Includes numbers changed by hand">{text}*</span> : text);
                    return (
                      <tr key={s.type}>
                        <td><span className="bp-dot" style={{ background: colorOf(s.type) }} />{s.type}</td>
                        <td>{s.qty}</td><td>{ed("speed", show(s.speedAvg))}</td><td>{ed("speed", show(s.speedMax))}</td><td>{ed("spin", show(s.spinAvg))}</td>
                        <td>{ed("ivb", show(s.ivb))}</td><td>{ed("hb", show(s.hb))}</td><td>{deg(s.vaa)}</td><td>{ed("relHeight", ftIn(s.relHeight))}</td><td>{ed("relSide", ftIn(s.relSide))}</td><td>{ed("extension", ftIn(s.extension))}</td>
                        <td>{s.spinEffEst ? <span className="bp-est" title="TrackMan left spin efficiency blank: estimated from the movement for its spin and speed">~{s.spinEff}%</span> : ed("spinEff", show(s.spinEff, s.spinEff != null ? "%" : ""))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="timestamp-note">Velocity in mph, spin in rpm, break in inches. IVB, HB and spin efficiency are averaged from the pitches; a pitch TrackMan left blank is left out.{stats.some((s) => s.spinEffEst) ? " ~ marks a spin efficiency TrackMan left blank, estimated from how far the pitch moved for its spin and speed (a rough figure)." : ""}{stats.some((s) => s.edited.length) ? " * includes numbers changed by hand (Every pitch › Edit numbers)." : ""}{vaaNote ? " VAA (vertical approach angle) isn't in TrackMan's report: it's estimated from each pitch's release height, extension, velo, IVB and where it crossed the plate on the report's location chart, so read it as within about half a degree. Up in the zone it's flatter (closer to 0); low it's steeper." : ""}</p>
          </React.Fragment>
        ),
      },
      movement: {
        title: "Movement", sub: all ? `every session, ${mv.length} pitches` : "", extra: scopeToggle,
        body: (
          <React.Fragment>
            {pitchKey}
            <ScatterChart pts={mv} avgs={chartStats.filter((s) => s.ivb != null && s.hb != null && s.type !== UNTAGGED).map((s) => ({ type: s.type, x: s.hb, y: s.ivb, tip: `${s.ivb} IVB, ${s.hb} HB, ${s.speedAvg} mph, ${s.qty} pitches` }))}
              xr={[-mvR, mvR]} yr={[-mvR, mvR]} step={10} xLabel="Horz. break (in)" yLabel="Induced vert. break (in)" label="Movement: horizontal break by induced vertical break, one dot per pitch"
              picked={picked} onPick={setPicked} focus={focus} show={chartShow} tip={(p) => `${p.ivb} IVB, ${p.hb} HB, ${p.speed} mph`} armLine={armLine} />
            <p className="timestamp-note">Click a pitch to see it, change its type or take it out. Ringed dots are each type's average; show just the pitches or just the averages with the switch above.{armLine ? ` The dotted line is his arm angle (about ${armLine.deg}°, ${heightIn ? "from his release and height" : "from his release, assuming 6'2\": add his height to his profile"}): a pitch thrown straight off his hand moves along it, and fastballs usually sit near it.` : ""}</p>
          </React.Fragment>
        ),
      },
      release: {
        title: "Release point", sub: all ? "catcher's view, every session" : "catcher's view", extra: scopeToggle,
        body: (
          <React.Fragment>
            {pitchKey}
            <ScatterChart pts={rl} avgs={chartStats.filter((s) => s.relHeight != null && s.relSide != null && s.type !== UNTAGGED).map((s) => ({ type: s.type, x: -s.relSide, y: s.relHeight, tip: `${ftIn(s.relHeight)} high, ${ftIn(s.relSide)} side, ${s.qty} pitches` }))}
              xr={rlX} yr={rlY} step={1} xLabel="Release side (ft)" yLabel="Release height (ft)" label="Release point: release side by release height, one dot per pitch"
              picked={picked} onPick={setPicked} focus={focus} show={chartShow} tip={(p) => `${ftIn(p.relHeight)} high, ${ftIn(p.relSide)} side`} />
            <p className="timestamp-note">Click a pitch to see it, change its type or take it out. Ringed dots are each type's average; show just the pitches or just the averages with the switch above.</p>
          </React.Fragment>
        ),
      },
      spin: spinStats.length ? {
        title: "Spin by pitch type", sub: spinCtl.pov === "pitcher" ? "pitcher's view" : "catcher's view",
        extra: spinControls,
        body: (
          <React.Fragment>
            <div className="bp-balls">{spinStats.map((s) => <SpinBall key={s.type} s={s} ctl={spinCtl} onZoom={() => setZoomBall(s.type)} />)}</div>
            <p className="timestamp-note">Each ball turns on its pitch's average spin axis, seen from behind the pitcher or from the catcher, faster for more spin (though far slower than the real thing). The arrow is the way the spin moves the ball as seen from that side; TrackMan's tilt is the pitcher's clock (12:00 is straight backspin). Sinkers and two-seamers spin with a two-seam orientation, everything else four-seam. Spin efficiency and gyro add up to 100%: 100% efficient is pure backspin or sidespin, 0% is all gyro (bullet spin, the axis pointing at the catcher), and the ball's axis leans by that split. Active spin (spin × efficiency) is the part that moves the ball; gyro spin is the rest, turning it like a bullet. Click a ball to zoom in.</p>
          </React.Fragment>
        ),
      } : null,
      pitches: {
        title: "Every pitch", sub: `${total}${untagged > 0 ? ` · ${untagged} untagged` : ""}`,
        body: (
          <React.Fragment>
            <div className="bp-bulk">
              {checked.length > 0
                ? <React.Fragment><span>Tag the {checked.length} checked as</span>{tagSelect("", (v) => retag(checked, v), "Tag the checked pitches as")}<button type="button" className="btn btn-secondary" onClick={() => removePitches(checked)}>Remove them</button><button type="button" className="btn btn-secondary" onClick={() => setChecked([])}>Clear</button></React.Fragment>
                : <span className="timestamp-note">Change a pitch's type from its row, or check several to tag or remove them together.</span>}
              <span className="bp-bulk-edit">
                <button type="button" className={`btn ${editing ? "btn-primary" : "btn-secondary"}`} aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Done editing" : "Edit numbers"}</button>
                {(hist.current.past.length > 0 || hist.current.future.length > 0) && <React.Fragment>
                  <button type="button" className="btn btn-secondary" disabled={!hist.current.past.length} title="Take back the last change to the numbers" onClick={undoEdit}>↶ Undo</button>
                  <button type="button" className="btn btn-secondary" disabled={!hist.current.future.length} title="Do it again" onClick={redoEdit}>↷ Redo</button>
                </React.Fragment>}
                {editedCount > 0 && !editing && <button type="button" className="btn btn-secondary" onClick={resetEdits}>Put TrackMan's numbers back ({editedCount})</button>}
              </span>
            </div>
            {editing && <p className="timestamp-note">Type a new number in any pitch's cell (Enter to keep it, Esc to leave it), or in the top row to set it for {checked.length ? `the ${checked.length} checked pitches` : "every pitch"}: extension and release in feet (6'5" or 6.4), tilt as a clock (1:45). TrackMan's own numbers are kept, marked * once changed; ↶ Undo takes back the last change, and ↺ in the top row puts TrackMan's back for that column. VAA is worked out again from the new ones.</p>}
            <div className="bp-table-wrap">
              <table className="assess-table bp-table">
                <thead><tr><th aria-label="Check"></th><th>#</th><th>Type</th><th>Velo</th><th>Spin</th><th>Tilt</th><th>IVB</th><th>HB</th><th title="Vertical approach angle, estimated">VAA</th><th>Plate ht</th><th>Ext.</th><th>Rel. ht</th><th>Rel. side</th><th>Spin eff.</th><th aria-label="Video"></th><th aria-label="Remove"></th></tr></thead>
                <tbody>
                  {editing && (
                    <tr className="bp-all-row">
                      <td></td><td colSpan={2}><b>{checked.length ? `The ${checked.length} checked` : "Every pitch"}</b></td>
                      {["speed", "spin", "tilt", "ivb", "hb"].map((k) => <td key={k}>{allCell(k)}</td>)}
                      <td></td><td></td>
                      {["extension", "relHeight", "relSide", "spinEff"].map((k) => <td key={k}>{allCell(k)}</td>)}
                      <td></td><td></td>
                    </tr>
                  )}
                  {live.map((p) => (
                    <tr key={p.no} className={`${p.type ? "" : "bp-untagged-row"}${picked === `${session.id}:${p.no}` ? " bp-picked-row" : ""}`}>
                      <td><input type="checkbox" checked={checked.includes(p.no)} onChange={() => toggle(p.no)} aria-label={`Check pitch ${p.no}`} /></td>
                      <td>{p.no}</td>
                      <td className="bp-type-cell"><span className="bp-dot" style={{ background: p.type ? colorOf(p.type) : "transparent" }} />{tagSelect(p.type || "", (v) => retag([p.no], v), `Pitch ${p.no} type`)}</td>
                      {cellOf(p, "speed", show(p.speed))}{cellOf(p, "spin", show(p.spin))}{cellOf(p, "tilt", show(p.tilt))}{cellOf(p, "ivb", show(p.ivb))}{cellOf(p, "hb", show(p.hb))}
                      <td>{deg(p.vaa)}</td><td>{ftIn(p.plateHeight)}</td>
                      {cellOf(p, "extension", ftIn(p.extension))}{cellOf(p, "relHeight", ftIn(p.relHeight))}{cellOf(p, "relSide", ftIn(p.relSide))}
                      {p.spinEff == null && !editing && effOf(p) != null ? <td className="bp-est" title="TrackMan left it blank: estimated from the movement for its spin and speed">~{effOf(p)}%</td> : cellOf(p, "spinEff", show(p.spinEff, p.spinEff != null ? "%" : ""))}
                      <td>{BV && BV.hasClip(session, p.no) ? <BV.CameraButton label={`Watch pitch ${p.no}`} onClick={() => setVid({ sid: session.id, no: p.no })} /> : null}</td>
                      <td><button type="button" className="ft-x" title="Take this pitch out of the report" aria-label={`Remove pitch ${p.no}`} onClick={() => removePitches([p.no])}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {removed.length > 0 && (
              <div className="bp-removed">
                <span>Removed: {removed.map((p) => `#${p.no}${p.type ? ` ${p.type}` : ""}`).join(", ")}</span>
                <button type="button" className="btn btn-secondary" onClick={() => editPitches(removed.map((p) => p.no), { removed: false })}>Put {removed.length === 1 ? "it" : "them all"} back</button>
              </div>
            )}
          </React.Fragment>
        ),
      },
      tilt: {
        title: "Tilt plot", sub: tiltMode === "move" ? "from the movement, pitcher's view" : "TrackMan's tilt, pitcher's view",
        extra: (
          <React.Fragment>
            {scopeToggle}
            <span className="pill-tabs bp-scope" role="group" aria-label="Tilt from">
              <button type="button" className={`pill-tab ${tiltMode !== "move" ? "active" : ""}`} onClick={() => setTiltMode("measured")}>Measured</button>
              <button type="button" className={`pill-tab ${tiltMode === "move" ? "active" : ""}`} onClick={() => setTiltMode("move")}>From movement</button>
            </span>
          </React.Fragment>
        ),
        body: (
          <React.Fragment>
            {pitchKey}
            <TiltPlot pts={chartPitches} mode={tiltMode} focus={focus} />
            <p className="timestamp-note">Each pitch on the clock as seen from behind the pitcher (12:00 is backspin), farther out for more spin; ringed dots are each type's average. Measured is TrackMan's tilt; From movement is the direction it actually broke, the spin axis its movement implies.</p>
          </React.Fragment>
        ),
      },
      heatmap: {
        title: "Location heatmap", sub: all ? "catcher's view, every session" : "catcher's view", extra: scopeToggle,
        body: (
          <React.Fragment>
            <LocationHeat pts={focus.length ? chartPitches.filter((p) => focus.includes(p.type || UNTAGGED)) : chartPitches} />
            {hasLoc && <p className="timestamp-note">The share of {focus.length ? focus.join(" and ") : "his"} pitches in each ninth of the zone and the four corners around it: red most, blue fewest. Pick types in another chart's key to see just them.</p>}
          </React.Fragment>
        ),
      },
      location: {
        title: "Pitch location", sub: all ? "catcher's view, every session" : "catcher's view", extra: scopeToggle,
        body: (
          <React.Fragment>
            {pitchKey}
            <LocationPlot pts={chartPitches} focus={focus} picked={picked} onPick={setPicked} />
            {hasLoc && <p className="timestamp-note">Every pitch where it crossed the plate, numbered in order. Click one to see it, change its type or take it out.</p>}
          </React.Fragment>
        ),
      },
      ranges: {
        title: "Ranges by pitch type", sub: all ? "every session" : "",
        extra: (
          <React.Fragment>
            {scopeToggle}
            <select className="bp-tag" value={rangeMetric} aria-label="Range of" onChange={(e) => setRangeMetric(e.target.value)}>
              {RANGE_METRICS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </React.Fragment>
        ),
        body: (
          <React.Fragment>
            <RangesChart pts={chartPitches} metric={rangeMetric} focus={focus} />
            <p className="timestamp-note">Each type's lowest to highest, with its average marked and written at the right.</p>
          </React.Fragment>
        ),
      },
      sessions: many ? { title: "By session", sub: "each type's average, session to session", body: <SessionTrends sessions={sessions} focus={focus} /> } : null,
      goals: goalPlan && goalPlan.goals && goalPlan.goals.length ? { title: "Pitch design goals", sub: "this bullpen against each goal", body: <GoalStatus session={session} sessions={sessions} goals={goalPlan.goals} throws={athlete && athlete.throws} /> } : null,
      comps: athlete && stats.some((s) => s.type !== UNTAGGED && codesOf(s.type)) ? { title: "Comps", sub: "MLB (Baseball Savant) and DST", body: <CompsModule athlete={athlete} stats={stats} /> } : null,
      arsenal: athlete && mlbIdOf(athlete) ? { title: "MLB arsenal", sub: "his pitches in MLB games (Baseball Savant)", body: <MlbArsenal athlete={athlete} /> } : null,
      trend: many ? { title: "Velocity by session", sub: `average / max mph, last ${Math.min(8, sessions.length)}`, body: <VeloTrend sessions={sessions} /> } : null,
      notes: {
        title: "Notes",
        body: (
          <React.Fragment>
            <textarea className="bp-notes-box" rows={3} value={notes} placeholder="What you worked on, how it felt…" onChange={(e) => changeNotes(e.target.value)} />
            <p className="timestamp-note">Imported from {session.fileName || "a TrackMan report"}{session.importedAt ? ` on ${shortDate(session.importedAt.slice(0, 10))}` : ""}{session.importedBy ? ` by ${session.importedBy}` : ""}.</p>
          </React.Fragment>
        ),
      },
    };
    const [layout, setLayoutState] = useState(readLayout);
    const setLayout = (next) => { setLayoutState(next); writeLayout(next); };
    // a module added since the coach arranged them goes in after the one it follows by default
    const order = layout.order.filter((k) => DEFAULT_LAYOUT.order.includes(k));
    DEFAULT_LAYOUT.order.forEach((k, i) => { if (!order.includes(k)) order.splice(i ? order.indexOf(DEFAULT_LAYOUT.order[i - 1]) + 1 : 0, 0, k); });
    const hidden = layout.hidden || DEFAULT_LAYOUT.hidden;
    const [pitchesOpen, setPitchesOpen] = useState(untagged > 0); // untagged pitches open Every pitch once, however it was left
    const isClosed = (k) => !!layout.closed[k] && !(k === "pitches" && pitchesOpen);
    const toggleClosed = (k) => { if (k === "pitches") setPitchesOpen(false); setLayout({ ...layout, closed: { ...layout.closed, [k]: !isClosed(k) } }); };
    const dragKey = useRef(null);
    const [over, setOver] = useState(null);
    const drop = (e, target) => {
      e.preventDefault();
      const from = dragKey.current;
      setOver(null); dragKey.current = null;
      if (!from || from === target) return;
      const r = e.currentTarget.getBoundingClientRect();
      const after = layout.half[target] ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
      const next = order.filter((k) => k !== from);
      next.splice(next.indexOf(target) + (after ? 1 : 0), 0, from);
      setLayout({ ...layout, order: next });
    };

    return (
      <div className="panel bp-session">
        <div className="bp-session-head">
          <h2>{fmtDate(session.date)} <small>{[session.sessionType, session.facility, `${total} pitches`].filter(Boolean).join(" · ")}</small></h2>
          <span className="bp-mod-tools">
            {order.some((k) => modules[k] && hidden[k]) && (
              <select className="bp-tag bp-add-mod" value="" aria-label="Add a module" onChange={(e) => { const k = e.target.value; if (k) setLayout({ ...layout, hidden: { ...hidden, [k]: false } }); }}>
                <option value="">+ Add a module</option>
                {order.filter((k) => modules[k] && hidden[k]).map((k) => <option key={k} value={k}>{modules[k].title}</option>)}
              </select>
            )}
            <button type="button" className="btn btn-small-grey" title="Put the modules back in their usual order, sizes and set" onClick={() => setLayout(DEFAULT_LAYOUT)}>Reset layout</button>
            {window.BullpenPdf && <button type="button" className="btn btn-secondary" title="A DST-branded PDF of this bullpen: notes, pitch types, charts and every pitch, to download or email him" onClick={openPdf}>PDF report</button>}
          </span>
        </div>
        {pdf && ReactDOM.createPortal(
          <div className="bp-zoom" onMouseDown={(e) => { if (e.target === e.currentTarget && !pdf.busy) setPdf(null); }}>
            <div className="bp-zoom-card bp-pdf-card" role="dialog" aria-label="PDF report of this bullpen">
              <div className="bp-zoom-head">
                <h3 className="bp-video-title">PDF report <small>{athlete && athlete.name} · {fmtDate(session.date)}</small></h3>
                <button type="button" className="bp-mod-btn bp-zoom-close" disabled={pdf.busy} onClick={() => setPdf(null)}>✕ Close</button>
              </div>
              <label className="bp-pdf-label" htmlFor="bp-pdf-notes">Coach's notes for the report <small>(left blank, the report has none)</small></label>
              <textarea id="bp-pdf-notes" className="bp-pdf-notes" rows={5} value={pdf.notes} placeholder="What he worked on, what stood out, what's next…" onChange={(e) => setPdf({ ...pdf, notes: e.target.value })} />
              <p className="timestamp-note">The DST logo, his name, the date and facility; your notes; the pitch types' numbers; the movement chart with his arm angle, the release point and the locations; then every pitch. {live.length} pitches (taken-out ones are left out). Numbers changed by hand are marked *, estimated spin efficiency ~.</p>
              <div className="bp-video-actions">
                <button type="button" className="btn btn-secondary" disabled={pdf.busy} onClick={async () => {
                  setPdf({ ...pdf, busy: true, msg: "" });
                  try { const file = await window.BullpenPdf.save(pdfOpts(pdf.notes)); setPdf((c) => ({ ...c, busy: false, msg: `Saved ${file}.` })); }
                  catch (err) { setPdf((c) => ({ ...c, busy: false, msg: (err && err.message) || String(err) })); }
                }}>Download the PDF</button>
              </div>
              <h4 className="bp-pdf-h">Email it to {(athlete && athlete.name) || "him"}</h4>
              <div className="bp-pdf-grid">
                <label>To <input className="bp-pdf-in" type="email" value={pdf.to} placeholder="his email" onChange={(e) => setPdf({ ...pdf, to: e.target.value })} /></label>
                <label>CC <input className="bp-pdf-in" value={pdf.cc} placeholder="optional, commas between" onChange={(e) => setPdf({ ...pdf, cc: e.target.value })} /></label>
                <label>Subject <input className="bp-pdf-in" value={pdf.subject} onChange={(e) => setPdf({ ...pdf, subject: e.target.value })} /></label>
              </div>
              <textarea className="bp-pdf-notes" rows={7} value={pdf.body} aria-label="Message" onChange={(e) => setPdf({ ...pdf, body: e.target.value })} />
              <p className="timestamp-note">
                {pdf.link ? "The link to his bullpen video in Google Drive is in the message (anyone with it can watch). " : vfile && vfile.drive ? (pdf.linkErr ? `No video link: ${pdf.linkErr} ` : "Getting the video's link… ") : vfile ? "This video isn't kept in Google Drive, so there's no link to send. " : "This bullpen has no video. "}
                Sent from your own address with the PDF attached.
              </p>
              <div className="bp-video-actions">
                <button type="button" className="btn btn-primary" disabled={pdf.busy || pdf.sent} onClick={async () => {
                  const re = /^[^@\s]+@[^@\s]+\.[^@\s]+$/, cc = pdf.cc.split(",").map((s) => s.trim()).filter(Boolean);
                  if (!re.test(pdf.to.trim())) { setPdf({ ...pdf, msg: "Put in his email address." }); return; }
                  if (cc.some((a) => !re.test(a))) { setPdf({ ...pdf, msg: "One of the CC addresses doesn't look right." }); return; }
                  setPdf({ ...pdf, busy: true, msg: "Sending…" });
                  try { await window.BullpenPdf.email(pdfOpts(pdf.notes), { to: pdf.to.trim(), cc: cc.join(", "), subject: pdf.subject.trim() || "Your bullpen report", body: pdf.body }); setPdf((c) => ({ ...c, busy: false, sent: true, msg: `Sent to ${pdf.to.trim()}${cc.length ? ` (cc ${cc.join(", ")})` : ""}.` })); }
                  catch (err) { setPdf((c) => ({ ...c, busy: false, msg: (err && err.message) || String(err) })); }
                }}>{pdf.sent ? "Sent" : pdf.busy ? "Working…" : "Send it"}</button>
                {pdf.msg && <span className="assess-row-note" role="status">{pdf.msg}</span>}
              </div>
            </div>
          </div>,
          document.body
        )}
        {BV && <BV.VideoBar session={session} athlete={athlete} onSave={(v) => saveVideo(session.id, v)} onRetag={(no, type) => editPitches([no], { type, typeGuessed: false, retagged: true })} />}
        {untagged > 0 && <p className="bp-untagged">{untagged} pitch{untagged === 1 ? " isn't" : "es aren't"} tagged. Click one on a chart, pick a type for each under Every pitch, or check several and tag them at once.</p>}
        <div className="bp-mods">
          {order.filter((k) => modules[k] && !hidden[k]).map((k) => {
            const m = modules[k], half = !!layout.half[k], closed = isClosed(k);
            return (
              <section key={k} className={`bp-mod${half ? " half" : ""}${over === k ? " over" : ""}${closed ? " closed" : ""}`}
                onDragOver={(e) => { if (dragKey.current) { e.preventDefault(); if (over !== k) setOver(k); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver((o) => (o === k ? null : o)); }}
                onDrop={(e) => drop(e, k)}>
                <div className="bp-mod-head">
                  <span className="bp-mod-grip" draggable title="Drag to move" aria-label={`Move ${m.title}`}
                    onDragStart={(e) => { dragKey.current = k; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", k); const sec = e.currentTarget.closest(".bp-mod"); if (sec && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(sec, 20, 16); }}
                    onDragEnd={() => { dragKey.current = null; setOver(null); }}>⋮⋮</span>
                  <h3>{m.title}{m.sub ? <small> {m.sub}</small> : null}</h3>
                  {!closed && m.extra}
                  <button type="button" className="bp-mod-btn" title={half ? "Make it full width" : "Make it half width, to sit beside another"} onClick={() => setLayout({ ...layout, half: { ...layout.half, [k]: !half } })}>{half ? "Full" : "Half"}</button>
                  <button type="button" className="bp-mod-btn" title={closed ? "Show it" : "Fold it away"} aria-expanded={!closed} onClick={() => toggleClosed(k)}>{closed ? "▸" : "▾"}</button>
                  <button type="button" className="bp-mod-btn" title="Take it off the report (Add a module brings it back)" aria-label={`Remove ${m.title}`} onClick={() => setLayout({ ...layout, hidden: { ...hidden, [k]: true } })}>✕</button>
                </div>
                {!closed && <div className="bp-mod-body">{m.body}</div>}
              </section>
            );
          })}
        </div>
        {zoomBall && <SpinZoom list={spinStats} type={zoomBall} onType={setZoomBall} ctl={spinCtl} set={setSpinCtl} />}
        {vid && BV && (() => {
          const vs = sessionOf(vid.sid);
          const describe = (no) => { const p = (vs.pitches || []).find((x) => x.no === no); return p ? [p.type || "Untagged", p.speed != null && `${p.speed} mph`, p.spin != null && `${p.spin} rpm`, p.ivb != null && `${p.ivb} IVB`, p.hb != null && `${p.hb} HB`, p.removed && "taken out", all && shortDate(vs.date)].filter(Boolean).join(" · ") : ""; };
          return <BV.PitchVideo session={vs} no={vid.no} onNo={(no) => setVid({ sid: vid.sid, no })} onClose={() => setVid(null)} onChange={(v) => saveVideo(vid.sid, v)} describe={describe} />;
        })()}
        {pk && (
          <div className="bp-pick-pop" role="dialog" aria-label={`Pitch ${pk.no}`}>
            <h3><span className="bp-dot" style={{ background: pk.type ? colorOf(pk.type) : "transparent" }} />Pitch #{pk.no}{all ? <small> {shortDate((sessions.find((s) => s.id === pk.sid) || {}).date)}</small> : null}</h3>
            <p>{[pk.speed != null && `${pk.speed} mph`, pk.spin != null && `${pk.spin} rpm`, pk.tilt && `tilt ${pk.tilt}`].filter(Boolean).join(" · ")}</p>
            <p>{[pk.ivb != null && `${pk.ivb} IVB`, pk.hb != null && `${pk.hb} HB`, pk.vaa != null && `${deg(pk.vaa)} VAA`].filter(Boolean).join(" · ")}</p>
            <p>{[pk.relHeight != null && `release ${ftIn(pk.relHeight)} high, ${ftIn(pk.relSide)} side`, pk.extension != null && `${ftIn(pk.extension)} ext.`].filter(Boolean).join(" · ")}</p>
            <label className="bp-pick-tag">Pitch type {tagSelect(pk.type || "", (v) => retag([pk.no], v, pk.sid), `Pitch ${pk.no} type`)}</label>
            <div className="bp-pick-actions">
              {BV && BV.hasClip(sessionOf(pk.sid), pk.no) && <BV.CameraButton text="Watch" label={`Watch pitch ${pk.no}`} onClick={() => setVid({ sid: pk.sid, no: pk.no })} />}
              <button type="button" className="btn btn-secondary" onClick={() => removePitches([pk.no], pk.sid)}>Remove pitch</button>
              <button type="button" className="btn btn-secondary" onClick={() => setPicked(null)}>Close</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // velocity by pitch type across the sessions: average (and max) for each, newest on the right
  function VeloTrend({ sessions }) {
    const last = sessions.slice(-8);
    const per = last.map((s) => ({ s, stats: typeStats(s) }));
    const types = [...new Set(per.flatMap((x) => x.stats.map((t) => t.type)))].sort(byType);
    return (
      <div className="bp-table-wrap">
        <table className="assess-table bp-table bp-trend">
          <thead><tr><th>Pitch type</th>{per.map((x) => <th key={x.s.id}>{shortDate(x.s.date)}</th>)}</tr></thead>
          <tbody>
            {types.map((t) => (
              <tr key={t}>
                <td><span className="bp-dot" style={{ background: colorOf(t) }} />{t}</td>
                {per.map((x) => { const st = x.stats.find((q) => q.type === t); return <td key={x.s.id}>{st && st.speedAvg != null ? <span>{st.speedAvg}<small> / {show(st.speedMax)}</small></span> : "–"}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // ---- more charts, to add to the report (the ones in TrackMan's practice report) --------------------------------------
  // Tilt plot: each pitch on the clock (pitcher's view), from TrackMan's tilt or from where it moved (the spin axis its
  // break implies), farther out for more spin; each type's average ringed
  function TiltPlot({ pts, mode, focus }) {
    const S = 300, c = S / 2, rIn = 62, rOut = 118;
    const minOf = (p) => (mode === "move" ? (typeof p.hb === "number" && typeof p.ivb === "number" ? toClock(Math.atan2(p.hb, p.ivb)) : null) : tiltMinutes(p.tilt));
    const dots = pts.map((p) => ({ p, m: minOf(p) })).filter((d) => d.m != null);
    const spins = dots.map((d) => d.p.spin).filter((v) => typeof v === "number"), lo = Math.min(...spins), hi = Math.max(...spins);
    const rad = (spin) => (typeof spin === "number" && hi > lo ? rIn + ((spin - lo) / (hi - lo)) * (rOut - rIn) : (rIn + rOut) / 2);
    const at = (m, r) => { const a = (m / 720) * 2 * Math.PI; return [c + r * Math.sin(a), c - r * Math.cos(a)]; };
    const types = [...new Set(dots.map((d) => d.p.type || UNTAGGED))].sort(byType);
    const avg = (t) => { const ds = dots.filter((d) => (d.p.type || UNTAGGED) === t), a = ds.map((d) => (d.m / 720) * 2 * Math.PI); const m = toClock(Math.atan2(a.reduce((s, x) => s + Math.sin(x), 0), a.reduce((s, x) => s + Math.cos(x), 0))); const sp = ds.map((d) => d.p.spin).filter((v) => typeof v === "number"); return { m, r: rad(sp.length ? sp.reduce((s, x) => s + x, 0) / sp.length : null) }; };
    const dim = (t) => focus.length > 0 && !focus.includes(t);
    if (!dots.length) return <p className="timestamp-note">{mode === "move" ? "No pitches with movement here." : "No pitches with a tilt here."}</p>;
    return (
      <svg className="bp-chart bp-tilt" viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`Tilt plot, ${mode === "move" ? "from the movement" : "TrackMan's tilt"}, one dot per pitch`}>
        <circle cx={c} cy={c} r={(rIn + rOut) / 2} fill="none" stroke="var(--chart-grid)" strokeWidth={rOut - rIn + 10} opacity="0.55" />
        {Array.from({ length: 12 }, (_, h) => { const [x1, y1] = at(h * 60, rIn - 14), [x2, y2] = at(h * 60, rOut + 6), [tx, ty] = at(h * 60, rOut + 20); return (
          <g key={h}><line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--chart-grid)" /><text x={tx} y={ty + 4} textAnchor="middle" fontSize="11" fill="var(--text-dim)">{h === 0 ? 12 : h}</text></g>
        ); })}
        {dots.map(({ p, m }, i) => { const [x, y] = at(m, rad(p.spin)), t = p.type || UNTAGGED; return <circle key={i} cx={x} cy={y} r="5" fill={t === UNTAGGED ? "#888" : colorOf(t)} opacity={dim(t) ? 0.12 : 0.7}><title>{`${t}: ${mode === "move" ? "moves toward" : "tilt"} ${tiltText(m)}${p.spin ? `, ${p.spin} rpm` : ""}`}</title></circle>; })}
        {types.filter((t) => t !== UNTAGGED).map((t) => { const a = avg(t), [x, y] = at(a.m, a.r); return <g key={t} opacity={dim(t) ? 0.2 : 1}><circle cx={x} cy={y} r="9" fill={colorOf(t)} stroke="var(--panel)" strokeWidth="2.5" /><title>{`${t} average: ${tiltText(a.m)}`}</title></g>; })}
        <text x={c} y={c + 4} textAnchor="middle" fontSize="10" fill="var(--text-dim)">{hi > lo ? "out: more spin" : ""}</text>
      </svg>
    );
  }
  // the strike zone (catcher's view, feet): 17 inches and a ball wide, 1.5 to 3.5 feet up
  const ZONE = { x0: -0.83, x1: 0.83, z0: 1.5, z1: 3.5 };
  // Location heatmap: the share of his pitches in each ninth of the zone and the four corners around it
  function LocationHeat({ pts }) {
    const loc = pts.filter((p) => typeof p.plateSide === "number" && typeof p.plateHeight === "number");
    if (!loc.length) return <p className="timestamp-note">No pitch locations here (they come from the report's location chart).</p>;
    const w = (ZONE.x1 - ZONE.x0) / 3, h = (ZONE.z1 - ZONE.z0) / 3, cells = Array(9).fill(0), outer = [0, 0, 0, 0]; // up-left, up-right, down-left, down-right
    loc.forEach((p) => {
      const inside = p.plateSide >= ZONE.x0 && p.plateSide <= ZONE.x1 && p.plateHeight >= ZONE.z0 && p.plateHeight <= ZONE.z1;
      if (inside) cells[Math.min(2, Math.floor((ZONE.z1 - p.plateHeight) / h)) * 3 + Math.min(2, Math.floor((p.plateSide - ZONE.x0) / w))]++;
      else outer[(p.plateHeight < (ZONE.z0 + ZONE.z1) / 2 ? 2 : 0) + (p.plateSide > 0 ? 1 : 0)]++;
    });
    const all = [...cells, ...outer], top = Math.max(...all) || 1, pct = (k) => `${Math.round((k / loc.length) * 1000) / 10}%`;
    // blue for few, through white, to red for the most
    const heat = (k) => { const t = k / top; const mix = (a, b, f) => Math.round(a + (b - a) * f); return t < 0.5 ? `rgb(${mix(47, 245, t * 2)},${mix(127, 245, t * 2)},${mix(216, 245, t * 2)})` : `rgb(${mix(245, 211, (t - 0.5) * 2)},${mix(245, 47, (t - 0.5) * 2)},${mix(245, 47, (t - 0.5) * 2)})`; };
    const S = 260, pad = 30, sc = (S - 2 * pad) / 2.6, X = (x) => S / 2 + x * sc, Y = (z) => pad + (4.1 - z) * sc;
    const ox0 = X(-1.25), ox1 = X(1.25), oy0 = Y(4.2), oy1 = Y(0.8), mx = X(0), my = Y((ZONE.z0 + ZONE.z1) / 2);
    const quad = [[ox0, oy0, mx, my], [mx, oy0, ox1, my], [ox0, my, mx, oy1], [mx, my, ox1, oy1]];
    return (
      <svg className="bp-chart bp-heat" viewBox={`0 0 ${S} ${S}`} role="img" aria-label="Location heatmap: the share of pitches in each part of the zone, catcher's view">
        {quad.map(([x0, y0, x1, y1], i) => <g key={i}><rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={heat(outer[i])} stroke="var(--panel)" /><text x={i % 2 ? x1 - 6 : x0 + 6} y={i < 2 ? y0 + 14 : y1 - 6} textAnchor={i % 2 ? "end" : "start"} fontSize="10" fill="#111">{outer[i] ? pct(outer[i]) : ""}</text></g>)}
        {cells.map((k, i) => { const x = X(ZONE.x0 + (i % 3) * w), y = Y(ZONE.z1 - Math.floor(i / 3) * h); return <g key={i}><rect x={x} y={y} width={w * sc} height={h * sc} fill={heat(k)} stroke="#1a1a1a" strokeWidth="1.5" /><text x={x + (w * sc) / 2} y={y + (h * sc) / 2 + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="#111">{k ? pct(k) : "–"}</text></g>; })}
        <polygon points={`${X(-0.71)},${S - 16} ${X(0.71)},${S - 16} ${X(0.71)},${S - 10} ${X(0)},${S - 4} ${X(-0.71)},${S - 10}`} fill="none" stroke="var(--text-dim)" />
      </svg>
    );
  }
  // Pitch location: every pitch where it crossed the plate, numbered, by type
  function LocationPlot({ pts, focus, picked, onPick }) {
    const loc = pts.filter((p) => typeof p.plateSide === "number" && typeof p.plateHeight === "number");
    if (!loc.length) return <p className="timestamp-note">No pitch locations here (they come from the report's location chart).</p>;
    const S = 300, pad = 24, xr = [-2.5, 2.5], zr = [-0.3, 5], sc = (S - 2 * pad) / (zr[1] - zr[0]), X = (x) => S / 2 + x * sc, Y = (z) => pad + (zr[1] - z) * sc;
    const dim = (t) => focus.length > 0 && !focus.includes(t);
    return (
      <svg className="bp-chart bp-loc" viewBox={`0 0 ${S} ${S}`} role="img" aria-label="Pitch location, catcher's view, numbered in pitch order">
        <rect x={X(ZONE.x0)} y={Y(ZONE.z1)} width={(ZONE.x1 - ZONE.x0) * sc} height={(ZONE.z1 - ZONE.z0) * sc} fill="none" stroke="var(--text-dim)" strokeWidth="1.5" />
        {[1, 2].map((k) => <g key={k}><line x1={X(ZONE.x0 + (k * (ZONE.x1 - ZONE.x0)) / 3)} x2={X(ZONE.x0 + (k * (ZONE.x1 - ZONE.x0)) / 3)} y1={Y(ZONE.z1)} y2={Y(ZONE.z0)} stroke="var(--chart-grid)" /><line y1={Y(ZONE.z0 + (k * (ZONE.z1 - ZONE.z0)) / 3)} y2={Y(ZONE.z0 + (k * (ZONE.z1 - ZONE.z0)) / 3)} x1={X(ZONE.x0)} x2={X(ZONE.x1)} stroke="var(--chart-grid)" /></g>)}
        <polygon points={`${X(-0.71)},${Y(0.15)} ${X(0.71)},${Y(0.15)} ${X(0.71)},${Y(0.05)} ${X(0)},${Y(-0.1)} ${X(-0.71)},${Y(0.05)}`} fill="none" stroke="var(--text-dim)" />
        {loc.map((p) => { const t = p.type || UNTAGGED, x = X(Math.max(xr[0], Math.min(xr[1], p.plateSide))), y = Y(Math.max(zr[0], Math.min(zr[1], p.plateHeight))), on = picked === p.key; return (
          <g key={p.key} opacity={dim(t) ? 0.15 : 1} style={{ cursor: onPick ? "pointer" : "default" }} onClick={onPick ? () => onPick(p.key) : undefined}>
            <circle cx={x} cy={y} r={on ? 10 : 8} fill={t === UNTAGGED ? "#888" : colorOf(t)} stroke={on ? "#fff" : "var(--panel)"} strokeWidth={on ? 2.5 : 1} opacity="0.85" />
            <text x={x} y={y + 3} textAnchor="middle" fontSize="8" fontWeight="700" fill="#111">{p.no}</text>
            <title>{`#${p.no} ${t}${p.speed ? `, ${p.speed} mph` : ""}: ${p.plateHeight.toFixed(1)} ft high, ${Math.abs(p.plateSide).toFixed(1)} ft ${p.plateSide >= 0 ? "right" : "left"} (catcher's view)`}</title>
          </g>
        ); })}
      </svg>
    );
  }
  // Ranges by pitch type: each type's lowest to highest of one number, its average marked
  const RANGE_METRICS = [["speed", "Velo", "mph"], ["spin", "Spin", "rpm"], ["ivb", "IVB", "in"], ["hb", "HB", "in"], ["extension", "Extension", "ft"], ["relHeight", "Release height", "ft"]];
  function RangesChart({ pts, metric, focus }) {
    const [, label, unit] = RANGE_METRICS.find((m) => m[0] === metric) || RANGE_METRICS[0];
    const types = [...new Set(pts.map((p) => p.type || UNTAGGED))].sort(byType).map((t) => { const v = pts.filter((p) => (p.type || UNTAGGED) === t && typeof p[metric] === "number").map((p) => p[metric]); return v.length ? { t, lo: Math.min(...v), hi: Math.max(...v), avg: v.reduce((s, x) => s + x, 0) / v.length, n: v.length } : null; }).filter(Boolean);
    if (!types.length) return <p className="timestamp-note">No {label.toLowerCase()} here.</p>;
    const lo = Math.min(...types.map((r) => r.lo)), hi = Math.max(...types.map((r) => r.hi)), span = hi - lo || 1, a = lo - span * 0.08, b = hi + span * 0.08;
    const W = 520, left = 100, right = 70, rowH = 30, H = types.length * rowH + 34, X = (v) => left + ((v - a) / (b - a)) * (W - left - right);
    const step = (b - a) > 40 ? 10 : (b - a) > 12 ? 5 : (b - a) > 4 ? 1 : 0.5;
    const ticks = []; for (let v = Math.ceil(a / step) * step; v <= b; v += step) ticks.push(Math.round(v * 10) / 10);
    const dp = unit === "ft" ? 2 : unit === "rpm" ? 0 : 1;
    return (
      <svg className="bp-chart bp-ranges" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} range by pitch type`}>
        {ticks.map((v) => <g key={v}><line x1={X(v)} x2={X(v)} y1={6} y2={H - 22} stroke="var(--chart-grid)" /><text x={X(v)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--text-dim)">{v}</text></g>)}
        {types.map((r, i) => { const y = 14 + i * rowH, col = r.t === UNTAGGED ? "#888" : colorOf(r.t), off = focus.length > 0 && !focus.includes(r.t); return (
          <g key={r.t} opacity={off ? 0.2 : 1}>
            <text x={left - 8} y={y + 4} textAnchor="end" fontSize="11" fill="var(--text)">{r.t}</text>
            <line x1={X(r.lo)} x2={X(r.hi)} y1={y} y2={y} stroke={col} strokeWidth="8" strokeLinecap="round" opacity="0.75" />
            <line x1={X(r.avg)} x2={X(r.avg)} y1={y - 8} y2={y + 8} stroke="var(--text)" strokeWidth="2" />
            <text x={W - right + 8} y={y + 4} fontSize="11" fill="var(--text)">{r.avg.toFixed(dp)} {unit}</text>
            <title>{`${r.t}: ${r.lo.toFixed(dp)} to ${r.hi.toFixed(dp)} ${unit}, average ${r.avg.toFixed(dp)} (${r.n} pitches)`}</title>
          </g>
        ); })}
      </svg>
    );
  }
  // By session: each pitch type's average of speed, spin, IVB and HB, session after session, spaced by date
  function SessionTrends({ sessions, focus }) {
    const per = sessions.slice().sort((x, y) => (x.date || "").localeCompare(y.date || "")).map((s) => ({ s, day: new Date(`${s.date}T12:00:00`).getTime(), stats: typeStats(s) }));
    const types = [...new Set(per.flatMap((x) => x.stats.map((t) => t.type)))].filter((t) => t !== UNTAGGED).sort(byType);
    const d0 = per[0].day, d1 = per[per.length - 1].day;
    const chart = ([key, label, unit]) => {
      const lines = types.map((t) => ({ t, pts: per.map((x) => { const st = x.stats.find((q) => q.type === t); return st && typeof st[key] === "number" ? { day: x.day, v: st[key], date: x.s.date } : null; }).filter(Boolean) })).filter((l) => l.pts.length);
      const vals = lines.flatMap((l) => l.pts.map((p) => p.v));
      if (!vals.length) return null;
      const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.15 || 1, a = lo - pad, b = hi + pad;
      const W = 300, H = 150, L = 38, R = 8, T = 10, B = 22, X = (d) => L + (d1 > d0 ? ((d - d0) / (d1 - d0)) * (W - L - R) : (W - L - R) / 2), Y = (v) => T + ((b - v) / (b - a)) * (H - T - B);
      return (
        <div className="bp-trend-box" key={key}>
          <div className="bp-trend-title">{label} <small>{unit}</small></div>
          <svg viewBox={`0 0 ${W} ${H}`} className="bp-chart" role="img" aria-label={`${label} by session, by pitch type`}>
            {[a + (b - a) * 0.15, (a + b) / 2, b - (b - a) * 0.15].map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--chart-grid)" /><text x={L - 4} y={Y(v) + 3} textAnchor="end" fontSize="9" fill="var(--text-dim)">{key === "spinAvg" ? Math.round(v) : v.toFixed(1)}</text></g>)}
            <text x={L} y={H - 6} fontSize="9" fill="var(--text-dim)">{shortDate(per[0].s.date)}</text>
            <text x={W - R} y={H - 6} textAnchor="end" fontSize="9" fill="var(--text-dim)">{shortDate(per[per.length - 1].s.date)}</text>
            {lines.map((l) => { const off = focus.length > 0 && !focus.includes(l.t); return (
              <g key={l.t} opacity={off ? 0.15 : 1}>
                <polyline points={l.pts.map((p) => `${X(p.day)},${Y(p.v)}`).join(" ")} fill="none" stroke={colorOf(l.t)} strokeWidth="2" />
                {l.pts.map((p, i) => <circle key={i} cx={X(p.day)} cy={Y(p.v)} r="3" fill={colorOf(l.t)}><title>{`${l.t}, ${shortDate(p.date)}: ${p.v} ${unit}`}</title></circle>)}
              </g>
            ); })}
          </svg>
        </div>
      );
    };
    return <div className="bp-trends">{[["speedAvg", "Velo", "mph"], ["spinAvg", "Spin", "rpm"], ["ivb", "IVB", "in"], ["hb", "HB", "in"]].map(chart)}</div>;
  }

  function BullpensTab({ athlete }) {
    // the video queue (bullpen_app.js), full screen over the dashboard: several pitchers' reports and videos at once
    const openVideoQueue = () => {
      const box = document.createElement("div"), layer = document.createElement("div"), bar = document.createElement("div"), close = document.createElement("button");
      layer.className = "bpa-layer"; bar.className = "bpa-layer-bar"; close.type = "button"; close.className = "bpa-btn"; close.textContent = "✕ Close";
      bar.append(close); layer.append(bar, box); document.body.append(layer);
      const q = window.BullpenApp.mountQueue(box);
      close.onclick = () => { if (q.busy() && !window.confirm("The queue is still working. Stop it and close?")) return; q.stop(); layer.remove(); setList(getBullpens(athlete.id)); };
    };
    const store = window.AthleteStore;
    const [list, setList] = useState(() => getBullpens(athlete.id));
    const [selectedId, setSelectedId] = useState(() => { const l = getBullpens(athlete.id); return l.length ? l[l.length - 1].id : null; });
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState("");
    const fileRef = useRef(null);
    const refresh = () => { const l = getBullpens(athlete.id); setList(l); return l; };
    const selected = list.find((b) => b.id === selectedId) || null;
    const pick = async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = "";
      if (!files.length) return;
      setBusy(true); setMsg("Reading…");
      const res = await importReports(athlete, files);
      const l = refresh();
      if (res.saved.length) setSelectedId(res.saved[res.saved.length - 1].id);
      else if (!l.some((b) => b.id === selectedId) && l.length) setSelectedId(l[l.length - 1].id);
      setMsg(resultText(res) || "Nothing imported.");
      setBusy(false);
    };
    const remove = async (b) => {
      const ok = await window.askConfirm({ title: `Delete the ${fmtDate(b.date)} bullpen?`, text: b.video ? "Its pitches, notes and video are deleted. You can import the PDF again, but the video would need adding again too." : "Its pitches and notes are deleted. You can import the PDF again to get it back.", ok: "Delete", danger: true });
      if (!ok) return;
      if (b.video && window.BullpenVideo) window.BullpenVideo.removeFiles(b.video);
      store.deleteAssessment(b.id);
      const l = refresh();
      if (selectedId === b.id) setSelectedId(l.length ? l[l.length - 1].id : null);
    };
    const save = (rec) => { store.saveAssessment(rec); refresh(); };
    return (
      <div className="bp-wrap">
        <div className="panel no-print">
          <h2>Bullpens <small>TrackMan pitching sessions</small></h2>
          <div className="assess-history">
            {!list.length && <span className="assess-row-note">No bullpens yet. Import a TrackMan report (the PDF from a Pitching practice session) to add one.</span>}
            {[...list].reverse().map((b) => (
              <span key={b.id} className={`assess-history-item${b.id === selectedId ? " active" : ""}`}>
                <button type="button" className="assess-history-btn" onClick={() => setSelectedId(b.id)} title="Open this session">{fmtDate(b.date)} · {livePitches(b).length} pitches</button>
                <button type="button" className="assess-history-delete" onClick={() => remove(b)} title="Delete this session">&times;</button>
              </span>
            ))}
          </div>
          <div className="assess-toolbar">
            <button className="btn btn-primary" disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>{busy ? "Importing…" : "Import TrackMan PDF"}</button>
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={pick} />
            {selected && <button className="btn btn-secondary" title="Every pitch of this session, a row each, for Google Sheets or Excel" onClick={() => downloadBullpenCsv(athlete, [selected], selected.date || "session")}>Export CSV</button>}
            {window.BullpenApp && <button className="btn btn-secondary" title="Several pitchers' reports and bullpen videos at once: each video cut into its pitches, uploaded and made into an MP4, one after another" onClick={openVideoQueue}>Video queue</button>}
            {list.length > 1 && <button className="btn btn-secondary" title="Every pitch of every session, oldest first" onClick={() => downloadBullpenCsv(athlete, list, "all")}>Export all {list.length} sessions (CSV)</button>}
            {msg && <span className="assess-row-note" role="status">{msg}</span>}
          </div>
          <p className="timestamp-note">Choose one or more TrackMan "Pitching practice" PDFs. Each one becomes a session here, with every pitch and its type.</p>
        </div>
        {selected && <SessionDetail key={selected.id} session={selected} sessions={list} onSave={save} athlete={athlete} />}
        {!selected && mlbIdOf(athlete) && <div className="panel"><h2>MLB arsenal <small>his pitches in MLB games (Baseball Savant)</small></h2><MlbArsenal athlete={athlete} /></div>}
      </div>
    );
  }

  // ---- pitch design: what a change in spin would do to one of the pitcher's pitches --------------------------------
  // Start from a pitch (a bullpen's averages, or the pitcher's MLB season from Savant) and move its velo, spin, spin
  // direction and spin efficiency; the designed pitch's movement is predicted from the change in its Magnus lift. Lift
  // goes with the spin factor S = r·ω(active)/v, through Alan Nathan's fit C_L = S / (0.4 + 2.32·S), and the break it
  // makes over the flight is in proportion to C_L (the force's v² and the flight time's 1/v² cancel). So the new break
  // is the pitch's own measured break × C_L(new) / C_L(old), turned to the new spin direction and then by its seam
  // effects: the pitch's own offset between its spin direction and where it really moves, as it was or as set. Break here is the pitcher's
  // view, as TrackMan gives it: + to the pitcher's right (a righty's arm side). Savant's (arm side +) is turned to match.
  const BALL_R_FT = 1.45 / 12;
  const liftOf = (rpm, effPct, mph) => {
    if (!rpm || !mph) return null;
    const S = (BALL_R_FT * rpm * (effPct / 100) * 2 * Math.PI / 60) / (mph * 1.4667);
    return S / (0.4 + 2.32 * S);
  };
  const clockRad = (min) => (min / 720) * 2 * Math.PI;
  const toClock = (rad) => { const m = Math.round((rad / (2 * Math.PI)) * 720) % 720; return m < 0 ? m + 720 : m; };
  const wrapMin = (m) => ((Math.round(m) % 720) + 720) % 720;
  const ASSUMED_EFF = 95; // when a pitch has no spin efficiency on file
  const moveDir = (p) => Math.atan2(p.hb, p.ivb); // the way it actually moves, as a clock angle: from 12 toward the right
  // seam effects: how far (clock minutes, + clockwise from behind the pitcher) a pitch moves off its spin direction,
  // from the wake its seams shift
  const seamOf = (b) => {
    if (b.tilt == null) return 0;
    let m = Math.round(((moveDir(b) - clockRad(b.tilt)) / (2 * Math.PI)) * 720);
    if (m > 360) m -= 720;
    if (m < -360) m += 720;
    return m;
  };
  // the movement seam effects add: the gap between where spin alone would send it and where it goes
  const seamInches = (m, offMin) => 2 * m * Math.abs(Math.sin(clockRad(offMin) / 2));
  function designed(base, d) {
    const effB = base.spinEff != null ? base.spinEff : ASSUMED_EFF, mB = Math.hypot(base.hb, base.ivb);
    const k = (liftOf(d.spin, d.eff, d.velo) || 0) / (liftOf(base.spinAvg, effB, base.speedAvg) || 1);
    const m = mB * k, dir = clockRad(d.tilt) + clockRad(d.seam);
    return { hb: m * Math.sin(dir), ivb: m * Math.cos(dir), m, dirMin: toClock(dir) };
  }
  // a clock angle (minutes) taken round to the same turn as `ref`, so a dial centered on ref can show it
  const nearTo = (t, ref) => { let x = t; while (x - ref > 360) x -= 720; while (x - ref < -360) x += 720; return x; };
  const startOf = (b) => ({ velo: b.speedAvg, spin: b.spinAvg, tilt: b.tilt != null ? b.tilt : toClock(moveDir(b)), eff: b.spinEff != null ? b.spinEff : ASSUMED_EFF, seam: seamOf(b) });

  // ---- seam-shifted wake, learned from MLB pitches ------------------------------------------------------------------
  // Hawk-Eye measures every MLB pitch's spin direction, and its movement says where it really went: the gap between the
  // two is what its seams add, the seam-shifted wake (Savant's spin direction leaderboard has both, for each pitcher's
  // pitch). Over every MLB pitch of a type that season, the gap is predicted for any spin direction, spin efficiency and
  // velo from the pitches most like it (a Gaussian-weighted average; a lefty's turned to throw like a righty). A design
  // changes the pitch's own seam effects by the change the model predicts from where it is to where it's designed: so a
  // sinker given more gyro, say, picks up the extra run MLB sinkers like it show.
  const SSW_SCALE = { tilt: 40, eff: 8, velo: 2.5 }; // how far apart two pitches can be and still count as alike: clock minutes, % efficiency, mph
  async function sswModel(codes, year) {
    const rows = (await Promise.all(codes.map((c) => spinDirs(c, year)))).flat();
    return rows.map((r) => {
      const meas = num(r.hawkeye_measured_clock_minutes), inf = num(r.movement_inferred_clock_minutes), eff = num(r.active_spin), velo = num(r.release_speed);
      if (meas == null || inf == null || eff == null || velo == null) return null;
      const L = r.pitch_hand === "L", off = ((((inf - meas) % 720) + 1080) % 720) - 360; // + clockwise from behind the pitcher
      return { tilt: L ? wrapMin(720 - meas) : meas, eff: eff * 100, velo, off: L ? -off : off };
    }).filter(Boolean);
  }
  // the seam effects (clock minutes, + clockwise) of pitches like this one, and how many there are (within 2 of each scale)
  const sswAt = (pts, hand, tilt, eff, velo) => {
    if (!pts || pts.length < 20) return null;
    const L = hand === "L", t = L ? wrapMin(720 - tilt) : wrapMin(tilt);
    let sw = 0, s = 0, n = 0;
    pts.forEach((p) => {
      let dt = Math.abs(p.tilt - t) % 720;
      if (dt > 360) dt = 720 - dt;
      const z = (dt / SSW_SCALE.tilt) ** 2 + ((p.eff - eff) / SSW_SCALE.eff) ** 2 + ((p.velo - velo) / SSW_SCALE.velo) ** 2;
      const w = Math.exp(-z / 2);
      sw += w; s += w * p.off;
      if (z < 4) n++;
    });
    return sw > 1e-9 ? { off: (L ? -1 : 1) * (s / sw), n } : null;
  };

  // the pitcher's pitches on a movement plot, with an arrow from the pitch as it is to the pitch as designed
  function DesignChart({ pitches, base, out }) {
    const vals = [...pitches.flatMap((p) => [p.hb, p.ivb]), out.hb, out.ivb].map(Math.abs);
    const R = Math.max(20, Math.ceil(Math.max(...vals) / 5) * 5 + 5);
    const S = 320, pad = 36, sc = (S - 2 * pad) / (2 * R);
    const X = (v) => pad + (v + R) * sc, Y = (v) => pad + (R - v) * sc;
    const ticks = [];
    for (let t = -Math.floor(R / 10) * 10; t <= R; t += 10) ticks.push(t);
    const col = colorOf(base.type);
    const far = Math.hypot(out.hb - base.hb, out.ivb - base.ivb) > 0.6;
    return (
      <svg className="pd-chart" viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`Movement: ${base.type} now ${base.ivb} IVB, ${base.hb} HB; designed ${out.ivb.toFixed(1)} IVB, ${out.hb.toFixed(1)} HB`}>
        <defs><marker id="pd-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={col} /></marker></defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={X(t)} x2={X(t)} y1={pad} y2={S - pad} stroke="var(--chart-grid)" strokeWidth={t === 0 ? 1.5 : 0.6} />
            <line x1={pad} x2={S - pad} y1={Y(t)} y2={Y(t)} stroke="var(--chart-grid)" strokeWidth={t === 0 ? 1.5 : 0.6} />
            <text x={X(t)} y={S - pad + 14} textAnchor="middle" fontSize="10" fill="var(--text-dim)">{t}</text>
            <text x={pad - 6} y={Y(t) + 3} textAnchor="end" fontSize="10" fill="var(--text-dim)">{t}</text>
          </g>
        ))}
        <text x={S / 2} y={S - 4} textAnchor="middle" fontSize="11" fill="var(--text-dim)">Horz. break (in), pitcher's view</text>
        <text x={11} y={S / 2} textAnchor="middle" fontSize="11" fill="var(--text-dim)" transform={`rotate(-90 11 ${S / 2})`}>Induced vert. break (in)</text>
        {pitches.filter((p) => p !== base).map((p) => (
          <g key={p.type}><circle cx={X(p.hb)} cy={Y(p.ivb)} r="6" fill={colorOf(p.type)} opacity="0.4" /><title>{`${p.type}: ${p.ivb} IVB, ${p.hb} HB`}</title></g>
        ))}
        {far && <line x1={X(base.hb)} y1={Y(base.ivb)} x2={X(out.hb)} y2={Y(out.ivb)} stroke={col} strokeWidth="2" markerEnd="url(#pd-arrow)" />}
        <circle cx={X(base.hb)} cy={Y(base.ivb)} r="8" fill={col} stroke="var(--panel)" strokeWidth="2" />
        <circle cx={X(out.hb)} cy={Y(out.ivb)} r="9" fill="none" stroke={col} strokeWidth="3" strokeDasharray="4 3" />
      </svg>
    );
  }

  // ---- pitch design goals: each pitch either changed (the pitch now, and as designed) or kept as it is ------------
  // Kept on the pitcher as one record, kind "pitchdesign": { goals: [{ type, mode: "change" | "maintain", source, now,
  // goal, note, savedAt, savedBy }] }, now and goal each { velo, spin, tilt, eff, seam, ivb, hb } (break in the
  // pitcher's view). One goal per pitch type: saving another replaces it.
  const clockAt = (m) => { const w = ((Math.round(m) % 720) + 720) % 720, h = Math.floor(w / 60); return `${h === 0 ? 12 : h}:${String(w % 60).padStart(2, "0")}`; };
  const inch = (v) => `${Math.abs(v).toFixed(1)}"`;
  const listOf = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  // horizontal break in words, from the pitcher's-view number and his throwing hand
  const sideOf = (hb, throws) => { const arm = throws === "L" ? -hb : hb; return { arm, words: `${inch(arm)} of ${arm >= 0 ? "arm-side run" : "glove-side sweep"}` }; };
  const vertOf = (ivb) => (ivb >= 0 ? `${inch(ivb)} of induced vertical break` : `${inch(ivb)} of drop below a spinless pitch`);
  const seamWords = (m) => (Math.abs(m) < 3 ? "none" : `${Math.round(Math.abs(m) / 2)}° ${m > 0 ? "clockwise" : "counterclockwise"}`);
  // the goal in plain words, for the printed plan
  function goalSummary(g, throws) {
    const t = g.type.toLowerCase(), n = g.now, G = g.goal;
    const shape = (m) => `${m.velo.toFixed(1)} mph with ${Math.round(m.spin).toLocaleString()} rpm spinning toward ${clockAt(m.tilt)} (${Math.round(m.eff)}% efficient, ${100 - Math.round(m.eff)}% gyro)`;
    const grip = gripById(g.grip);
    const gripLine = grip ? `Grip to try: ${grip.name.toLowerCase()} (${grip.grip.charAt(0).toLowerCase()}${grip.grip.slice(1).replace(/\.$/, "")}). Cues: ${grip.cues.join("; ").toLowerCase()}.` : null;
    if (g.isNew) {
      return [
        `A new ${t}: ${shape(G)}, for ${vertOf(G.ivb)} and ${sideOf(G.hb, throws).words}.`,
        `It starts from a typical ${t} at his fastball's speed and is shaped from there; its first bullpens show what his hand actually gives it.`,
        gripLine,
      ].filter(Boolean).join(" ");
    }
    if (g.mode === "maintain") {
      return [
        `Keep the ${t} where it is: ${shape(n)}, for ${vertOf(n.ivb)} and ${sideOf(n.hb, throws).words}.`,
        Math.abs(n.seam) >= 6 ? `Its seams move it about ${Math.round(Math.abs(n.seam) / 2)}° off where its spin alone would send it (about ${seamInches(Math.hypot(n.hb, n.ivb), n.seam).toFixed(1)}" of its movement), so keep the grip and release that give it that.` : null,
        "The goal is consistency: the same velo, spin direction and efficiency from one bullpen to the next.",
      ].filter(Boolean).join(" ");
    }
    const asks = [], why = [];
    const dt = G.tilt - n.tilt, de = G.eff - n.eff, dv = G.velo - n.velo, ds = G.seam - n.seam;
    if (Math.abs(dt) >= 3) {
      asks.push(`move the spin direction from ${clockAt(n.tilt)} to ${clockAt(G.tilt)} (about ${Math.round(Math.abs(dt) / 2)}° ${dt > 0 ? "clockwise" : "counterclockwise"}, seen from behind the pitcher)`);
      why.push("a change in spin direction usually comes from the hand and wrist position at release, or the arm slot");
    }
    if (Math.abs(de) >= 1) {
      asks.push(de < 0 ? `add gyro (from ${Math.round(n.eff)}% to ${Math.round(G.eff)}% efficient, so ${100 - Math.round(G.eff)}% gyro)` : `clean up the spin (from ${Math.round(n.eff)}% to ${Math.round(G.eff)}% efficient, ${100 - Math.round(G.eff)}% gyro)`);
      why.push(de < 0 ? "more gyro usually means getting more to the side of the ball at release, toward bullet spin" : "more efficiency usually means staying behind the ball through release, so more of the spin moves it");
    }
    if (Math.abs(dv) >= 0.3) asks.push(`${dv > 0 ? "add" : "take off"} ${Math.abs(dv).toFixed(1)} mph (${n.velo.toFixed(1)} to ${G.velo.toFixed(1)})`);
    if (Math.abs(ds) >= 4) asks.push(`${Math.abs(G.seam) > Math.abs(n.seam) ? "get more" : "get less"} from seam effects (${seamWords(n.seam)} to ${seamWords(G.seam)} off its spin)`);
    const sN = sideOf(n.hb, throws), sG = sideOf(G.hb, throws), dArm = sG.arm - sN.arm, dIvb = G.ivb - n.ivb;
    const moves = [];
    if (Math.abs(dIvb) >= 0.3) moves.push(`${inch(dIvb)} ${dIvb > 0 ? "more" : "less"} vertical break`);
    if (Math.abs(dArm) >= 0.3) moves.push(`${inch(dArm)} more ${dArm > 0 ? "to the arm side" : "to the glove side"}`);
    return [
      g.model ? `Modeled on ${g.model}.` : null,
      asks.length ? `Goal for the ${t}: ${listOf(asks)}.` : `Goal for the ${t}: no change to its spin, velo or seam effects yet.`,
      `Predicted, that takes it from ${vertOf(n.ivb)} and ${sN.words} to ${vertOf(G.ivb)} and ${sG.words}${moves.length ? ` (${listOf(moves)})` : ""}; total break ${inch(Math.hypot(n.hb, n.ivb))} to ${inch(Math.hypot(G.hb, G.ivb))}.`,
      Math.abs(dt) >= 3 || Math.abs(de) >= 1 ? `The spin rate stays about ${Math.round(n.spin).toLocaleString()} rpm: the change is in how the spin is put on the ball, not how much of it there is.` : null,
      why.length ? `For reference: ${why.join("; ")}.` : null,
      gripLine,
    ].filter(Boolean).join(" ");
  }
  const STILL = { paused: true, speed: 1, pov: "pitcher", flip: false }; // printed balls: one still frame, from behind the pitcher

  // ---- a new pitch, and grips to try --------------------------------------------------------------------------------
  // A pitch he doesn't throw yet starts from a typical one of its kind (a righty's, mirrored for a lefty): its Savant
  // code, its velo off his fastball, spin, spin direction (clock minutes), efficiency, IVB and horizontal break (the
  // pitcher's view), then is designed like any other.
  const NEW_SHAPES = {
    fourSeam: ["FF", 0, 2300, 75, 95, 16, 8], sinker: ["SI", -1, 2150, 105, 90, 8, 15], cutter: ["FC", -5, 2400, 705, 50, 9, -3],
    bulletSlider: ["SL", -8, 2450, 600, 25, 2, -3], sweeper: ["ST", -11, 2600, 540, 75, 1, -15], verticalSlider: ["SL", -7, 2450, 420, 35, -4, -2],
    curveball: ["CU", -15, 2600, 435, 80, -12, -9], knuckleCurve: ["KC", -12, 2500, 450, 75, -10, -8], changeup: ["CH", -8, 1750, 120, 85, 7, 14],
    kickChange: ["CH", -5, 1300, 165, 60, 2, 9], splitter: ["FS", -7, 1350, 140, 55, 3, 9], splitChange: ["FS", -8, 1500, 130, 70, 5, 12],
  };
  function newPitchBase(key, throws, pitches) {
    const s = NEW_SHAPES[key], t = window.PITCH_GRIPS && window.PITCH_GRIPS.types.find((x) => x.key === key);
    if (!s || !t) return null;
    const fbs = pitches.filter((p) => /fastball|four|sinker|two/i.test(p.type));
    const fb = fbs.length ? fbs.reduce((a, b) => (b.speedAvg > a.speedAvg ? b : a)) : pitches[0] || { speedAvg: 90 };
    const [code, dv, spin, tilt, eff, ivb, hb] = s, L = throws === "L";
    return { type: t.name, key, code, isNew: true, speedAvg: Math.round((fb.speedAvg + dv) * 10) / 10, spinAvg: spin, tilt: L ? wrapMin(720 - tilt) : tilt, spinEff: eff, ivb, hb: L ? -hb : hb, qty: 0, relHeight: fb.relHeight, relSide: fb.relSide, extension: fb.extension, vaa: null, armAngle: fb.armAngle };
  }
  // ---- another pitcher's pitch, as the design --------------------------------------------------------------------------
  // Every MLB pitcher who threw this kind of pitch that season (Baseball Savant), and every other DST athlete with it in
  // his TrackMan bullpens, by name: picking one shows his real pitch where the design would be. Each comes as
  // { label, hand, velo, spin, tilt (clock minutes, pitcher's view), eff, ivb, hb (pitcher's view), relHeight, relSide,
  // extension, vaa, armAngle }.
  // The pitches a comp can come from: his kind and its neighbors, so a pitcher changing the style of a pitch can model
  // another's (a slider off a sweeper or a cutter, a splitter off a changeup). Savant's names for them differ (most
  // hard, short sliders are SL, the big ones ST).
  const PITCH_FAMILIES = [["FF", "SI"], ["FC", "SL"], ["SL", "ST", "SV"], ["CU", "KC", "SV"], ["CH", "FS"]];
  const relatedCodes = (codes) => [...new Set((codes || []).flatMap((c) => [c, ...PITCH_FAMILIES.filter((f) => f.includes(c)).flat()]))];
  function TargetPicker({ codes: own, year, type, athleteId, onPick }) {
    const [list, setList] = useState(null);
    const [q, setQ] = useState("");
    const codes = relatedCodes(own);
    const kinds = codes.map((c) => CODE_TYPE[c] || c).join(", ").toLowerCase().replace(/, ([^,]*)$/, " or $1");
    useEffect(() => {
      let off = false;
      const same = (t) => String(t || "").toLowerCase() === String(type || "").toLowerCase() || (codes.length && codesOf(t) && codesOf(t).some((c) => codes.includes(c)));
      const dst = [];
      (window.AthleteStore.allAthletes ? window.AthleteStore.allAthletes() : []).forEach((a) => {
        if (String(a.id) === String(athleteId)) return;
        const ss = getBullpens(a.id);
        if (!ss.length) return;
        const st = typeStats({ pitches: ss.flatMap(livePitches) }).find((s) => s.type !== UNTAGGED && same(s.type) && s.ivb != null && s.hb != null && s.speedAvg);
        if (st) dst.push({ label: `${a.name} (DST bullpens, ${st.type}, ${st.qty} pitches)`, hand: a.throws === "L" ? "L" : "R", velo: st.speedAvg, spin: st.spinAvg, tilt: st.tilt, eff: st.spinEff, ivb: st.ivb, hb: st.hb, relHeight: st.relHeight, relSide: st.relSide, extension: st.extension, vaa: st.vaa, armAngle: null });
      });
      setList(dst);
      if (codes.length) mlbPitchers(codes, year).then((rows) => {
        if (off) return;
        const mlb = rows.filter((r) => r.velo && r.ivb != null && r.hb != null).map((r) => ({ label: `${r.name} (${r.team || "MLB"} ${year}, ${CODE_TYPE[r.code] || r.code})`, hand: r.hand === "L" ? "L" : "R", velo: r.velo, spin: r.spin, tilt: r.tilt, eff: r.eff, ivb: r.ivb, hb: r.hand === "L" ? -r.hb : r.hb, relHeight: r.relHeight, relSide: r.relSide, extension: r.ext, vaa: r.vaa, armAngle: r.armAngle, code: r.code }));
        // his own kind of pitch first, then its neighbors (each labeled with Savant's name for it)
        const mine = (x) => ((own || []).includes(x.code) ? 0 : 1);
        setList([...dst, ...mlb.sort((a, b) => mine(a) - mine(b) || a.label.localeCompare(b.label))]);
      }, () => {});
      return () => { off = true; };
    }, [type, year, codes.join("+")]); // eslint-disable-line
    const hits = list && q.trim().length >= 2 ? list.filter((x) => x.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 12) : [];
    return (
      <div className="pd-target-pick">
        <input type="search" value={q} placeholder={list ? `Search ${list.length} pitches (${kinds || String(type || "").toLowerCase()})…` : "Loading pitchers…"} aria-label="Find a pitcher" onChange={(e) => setQ(e.target.value)} />
        {hits.length > 0 && <div className="pd-target-hits">{hits.map((x) => <button key={x.label} type="button" onClick={() => { onPick(x); setQ(""); }}>{x.label} <small>{x.hand === "L" ? "LHP" : "RHP"} · {x.velo} mph · {x.ivb}" IVB</small></button>)}</div>}
        {list && q.trim().length >= 2 && !hits.length && <p className="timestamp-note">No pitcher with a {kinds || String(type || "").toLowerCase()} matches that.</p>}
      </div>
    );
  }
  const gripById = (id) => { const G = window.PITCH_GRIPS; if (!G || !id) return null; for (const t of G.types) { const g = t.grips.find((x) => x.id === id); if (g) return { ...g, typeName: t.name }; } return null; };
  // our own photo of a grip from the library (the public grips storage, lib-<grip id>), shared by every pitcher
  function LibGripPhoto({ id, label }) {
    const key = `lib-${id}`;
    const [file, setFile] = useState(null);
    const [stamp, setStamp] = useState(0);
    const [busy, setBusy] = useState(false);
    const ref = useRef(null);
    useEffect(() => { let off = false; gripIndex().then((m) => { if (!off) setFile(m.get(key) || null); }); return () => { off = true; }; }, [key]);
    const url = file ? `${window.supabaseClient.storage.from(GRIPS).getPublicUrl(file).data.publicUrl}${stamp ? `?v=${stamp}` : ""}` : null;
    const add = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      setBusy(true);
      const ext = (((f.name || "").match(/\.(\w{2,4})$/) || [])[1] || "jpg").toLowerCase(), path = `${key}.${ext}`;
      const { error } = await window.supabaseClient.storage.from(GRIPS).upload(path, f, { upsert: true, contentType: f.type || "image/jpeg" });
      setBusy(false);
      if (error) { window.alert("Couldn't add the photo. Check your connection and try again."); return; }
      await gripIndex(true);
      setFile(path); setStamp(Date.now());
    };
    return (
      <span className="pd-grip-photo">
        {url ? <a href={url} target="_blank" rel="noopener noreferrer" title={label}><img src={url} alt={label} /></a> : <span className="pd-grip-nophoto">No photo yet</span>}
        <button type="button" className="bp-grip-btn" disabled={busy} title={url ? "Replace our photo of this grip" : "Add our photo of this grip (every pitcher sees it)"} onClick={() => ref.current && ref.current.click()}>📷</button>
        <input ref={ref} type="file" accept="image/*" hidden onChange={add} />
      </span>
    );
  }
  // three grips to try for a pitch type, with cues, what each does, a fix, and where to read or watch more
  function GripLibrary({ type, chosen, onChoose }) {
    const G = window.PITCH_GRIPS, t = G && G.forType(type);
    if (!t) return null;
    return (
      <div className="pd-grips">
        <h3>Grips to try: {t.name}</h3>
        <div className="pd-grip-cards">
          {t.grips.map((g) => {
            const on = chosen === g.id;
            return (
              <div key={g.id} className={`pd-grip-card${on ? " on" : ""}`}>
                <div className="pd-grip-top"><b>{g.name}</b><LibGripPhoto id={g.id} label={`${t.name}: ${g.name}`} /></div>
                <p className="pd-grip-hold">{g.grip}</p>
                <p className="pd-grip-does">{g.does}</p>
                <div className="pd-grip-cues"><b>Cues</b><ul>{g.cues.map((c) => <li key={c}>{c}</li>)}</ul></div>
                <p className="pd-grip-fix"><b>If it isn't working:</b> {g.fix}</p>
                <div className="pd-grip-links">{[...g.refs, ...G.searches(t, g)].map(([label, url]) => <a key={url} href={url} target="_blank" rel="noopener noreferrer">{label}</a>)}</div>
                <button type="button" className={`btn ${on ? "btn-primary" : "btn-secondary"} pd-grip-use`} onClick={() => onChoose(on ? null : g.id)}>{on ? "✓ Using this grip" : "Use this grip"}</button>
              </div>
            );
          })}
        </div>
        <p className="timestamp-note">Grips and cues written from Driveline's grip guides and How to Throw articles and reporting on the kick change and split-change (linked on each), in our own words. Their photos and videos stay on their sites: open them from the links, and add our own photo of a grip with 📷 (it shows for every pitcher). The grip you use goes on the goal and the printed plan.</p>
      </div>
    );
  }

  // the plan: every goal, with its balls standing still, the numbers and the summary; it's what prints from this tab
  function PitchPlan({ athlete, plan, onRemove, onNote, onOpen }) {
    const goals = (plan && plan.goals) || [];
    if (!goals.length) return null;
    const ballOf = (g, m) => ({ type: g.type, spinAvg: Math.round(m.spin), tilt: m.tilt, spinEff: Math.round(m.eff), speedAvg: Math.round(m.velo * 10) / 10 });
    const row = (label, f, g) => <tr><td>{label}</td><td>{f(g.now)}</td>{g.mode === "change" && <td><b>{f(g.goal)}</b></td>}</tr>;
    return (
      <div className="panel pd-plan">
        <div className="pd-plan-head">
          <h2>Pitch Design Plan <small>{athlete.name}</small></h2>
          <button type="button" className="btn btn-secondary no-print" onClick={() => window.print()}>Print plan</button>
        </div>
        {goals.map((g) => (
          <div key={g.type} className="pd-goal">
            <div className="pd-goal-head">
              <h3><span className="bp-dot" style={{ background: colorOf(g.type) }} />{g.type}</h3>
              <span className={`pd-badge ${g.mode}`}>{g.isNew ? "New pitch" : g.mode === "change" ? "Change" : "Maintain shape and qualities"}</span>
              <span className="timestamp-note">set {g.savedAt ? shortDate(g.savedAt.slice(0, 10)) : ""}{g.source ? ` from ${g.source}` : ""}</span>
              <span className="pd-goal-btns no-print">
                <button type="button" className="bp-mod-btn" onClick={() => onOpen(g)}>Open in designer</button>
                <button type="button" className="bp-mod-btn" onClick={() => onRemove(g)}>Remove</button>
              </span>
            </div>
            <div className="pd-goal-body">
              <div className="pd-goal-balls">
                <div><div className="pd-goal-cap">{g.isNew ? "Typical start" : g.mode === "change" ? "Now" : "Keep"}</div><SpinBall s={ballOf(g, g.now)} ctl={STILL} size={130} /></div>
                {g.mode === "change" && <div><div className="pd-goal-cap">Goal</div><SpinBall s={ballOf(g, g.goal)} ctl={STILL} size={130} /></div>}
              </div>
              <table className="assess-table bp-table pd-goal-table">
                <thead><tr><th></th><th>{g.isNew ? "Typical start" : g.mode === "change" ? "Now" : "Keep"}</th>{g.mode === "change" && <th>Goal</th>}</tr></thead>
                <tbody>
                  {row("Velo", (m) => `${m.velo.toFixed(1)} mph`, g)}
                  {row("Spin", (m) => `${Math.round(m.spin)} rpm`, g)}
                  {row("Spin direction", (m) => clockAt(m.tilt), g)}
                  {row("Efficiency / gyro", (m) => `${Math.round(m.eff)}% / ${100 - Math.round(m.eff)}%`, g)}
                  {row("IVB", (m) => `${m.ivb.toFixed(1)}"`, g)}
                  {row("Horz. break", (m) => sideOf(m.hb, athlete.throws).words.replace(" of ", " "), g)}
                  {row("Seam effects", (m) => seamWords(m.seam), g)}
                </tbody>
              </table>
            </div>
            <p className="pd-summary">{goalSummary(g, athlete.throws)}</p>
            {gripById(g.grip) && (() => { const gr = gripById(g.grip); return (
              <div className="pd-goal-grip"><LibGripPhoto id={gr.id} label={`${gr.typeName}: ${gr.name}`} /><div><b>Grip: {gr.name}</b><p>{gr.grip}</p><p><b>Cues:</b> {gr.cues.join(" · ")}</p></div></div>
            ); })()}
            <textarea className="bp-notes-box no-print" rows={2} value={g.note || ""} placeholder="Cues, grip notes, what to work on…" onChange={(e) => onNote(g, e.target.value)} />
            {g.note ? <p className="print-only pd-note-print"><b>Notes:</b> {g.note}</p> : null}
          </div>
        ))}
        <p className="timestamp-note">Goal movement is predicted from the change in Magnus lift, scaled from the pitch's own measured break and keeping (or setting) its seam effects; it's a guide for the work, not a guarantee. Horizontal break is described from the pitcher's arm side.</p>
      </div>
    );
  }

  // ---- a bullpen against the pitcher's pitch design goals ----------------------------------------------------------
  // For each pitch with a goal: this session's averages beside the goal, how far its movement is from the goal's (in
  // inches, IVB and horizontal break together), whether that's closer or further than his bullpen before, and for a
  // change goal how much of the planned change has happened; for a "maintain" goal, whether it's holding its shape.
  const CLOSE_IN = 0.5; // movement within half an inch counts as no change
  const minutesApart = (a, b) => { let d = Math.round(a - b) % 720; if (d > 360) d -= 720; if (d < -360) d += 720; return d; };
  function GoalStatus({ session, sessions, goals, throws }) {
    // the session's figures for a goal's pitch: the same name, or failing that the same kind of pitch
    const statOf = (s, type) => {
      const all = typeStats(s).filter((x) => x.type !== UNTAGGED && x.ivb != null && x.hb != null);
      const codes = codesOf(type) || [];
      return all.find((x) => x.type === type) || all.find((x) => (codesOf(x.type) || []).some((c) => codes.includes(c))) || null;
    };
    const apart = (a, b) => Math.hypot(a.hb - b.hb, a.ivb - b.ivb);
    const ordered = [...(sessions || [])].sort((a, b) => (a.date || "").localeCompare(b.date || "") || String(a.id).localeCompare(String(b.id)));
    const idx = ordered.findIndex((s) => s.id === session.id);
    return (
      <div className="pd-status-list">
        {goals.map((g) => {
          const st = statOf(session, g.type);
          const head = (
            <div className="pd-status-head">
              <h4><span className="bp-dot" style={{ background: colorOf(g.type) }} />{g.type}</h4>
              <span className={`pd-badge ${g.mode}`}>{g.mode === "change" ? "Change" : "Maintain"}</span>
            </div>
          );
          if (!st) return <div key={g.type} className="pd-status">{head}<p className="assess-row-note">Not thrown in this bullpen.</p></div>;
          const G = g.goal, N = g.now, dNow = apart(st, G);
          // the same pitch in the bullpens before this one, newest last, for the trend and the history
          const history = ordered.slice(0, idx + 1).map((s) => ({ s, st: statOf(s, g.type) })).filter((x) => x.st).slice(-6);
          const prev = history.length > 1 ? history[history.length - 2] : null;
          const dPrev = prev ? apart(prev.st, G) : null;
          const trend = dPrev == null ? null : dNow < dPrev - CLOSE_IN / 2 ? "closer" : dNow > dPrev + CLOSE_IN / 2 ? "further" : "same";
          const dTilt = st.tilt != null ? minutesApart(st.tilt, G.tilt) : null;
          const dEff = st.spinEff != null ? st.spinEff - G.eff : null;
          const dVelo = st.speedAvg != null ? st.speedAvg - G.velo : null;
          let status, tone, progress = null;
          if (g.mode === "change") {
            const d0 = apart(N, G);
            progress = d0 > CLOSE_IN ? Math.max(0, Math.min(1, (d0 - dNow) / d0)) : null;
            if (dNow <= 1 || (progress != null && progress >= 0.85)) { status = "At goal"; tone = "good"; }
            else if (trend === "closer") { status = "Getting closer"; tone = "good"; }
            else if (trend === "further") { status = "Moving away"; tone = "bad"; }
            else if (progress != null && progress >= 0.25) { status = "Partway there"; tone = "mid"; }
            else { status = trend === "same" ? "No change since last" : "Not there yet"; tone = "mid"; }
          } else {
            const holding = dNow <= 1.5 && (dTilt == null || Math.abs(dTilt) <= 15) && (dVelo == null || Math.abs(dVelo) <= 1.5);
            status = holding ? "Holding its shape" : trend === "closer" ? "Drifting, coming back" : "Drifting";
            tone = holding ? "good" : trend === "closer" ? "mid" : "bad";
          }
          const side = (hb) => sideOf(hb, throws);
          const chips = [
            [`IVB ${st.ivb.toFixed(1)}"`, `goal ${G.ivb.toFixed(1)}"`],
            [`${side(st.hb).words.replace(" of ", " ")}`, `goal ${inch(side(G.hb).arm)}`],
            st.tilt != null ? [`spin dir. ${clockAt(st.tilt)}`, `goal ${clockAt(G.tilt)}${Math.abs(dTilt) >= 8 ? ` (${Math.round(Math.abs(dTilt) / 2)}° ${dTilt > 0 ? "clockwise" : "counterclockwise"} of it)` : ""}`] : null,
            st.spinEff != null ? [`${st.spinEff}% eff.`, `goal ${Math.round(G.eff)}%`] : null,
            st.speedAvg != null ? [`${st.speedAvg} mph`, `goal ${G.velo.toFixed(1)}`] : null,
          ].filter(Boolean);
          return (
            <div key={g.type} className="pd-status">
              {head}
              <span className={`pd-status-pill ${tone}`}>{status}</span>
              <p className="pd-status-line">
                {g.mode === "change" ? `${inch(dNow)} from the goal's movement` : `${inch(dNow)} off the shape he's keeping`}
                {trend && dPrev != null ? ` · ${trend === "closer" ? "closer than" : trend === "further" ? "further than" : "about the same as"} his last bullpen (${inch(dPrev)}${prev.s.date ? `, ${shortDate(prev.s.date)}` : ""})` : " · his first bullpen with this pitch since the goal"}
              </p>
              {progress != null && (
                <div className="pd-progress" title={`${Math.round(progress * 100)}% of the planned change in movement`}>
                  <i style={{ width: `${Math.max(2, progress * 100)}%` }} /><span>{Math.round(progress * 100)}% of the way there</span>
                </div>
              )}
              <div className="pd-status-chips">{chips.map(([a, b]) => <span key={a} className="pd-status-chip"><b>{a}</b> <small>{b}</small></span>)}</div>
              {history.length > 1 && (
                <p className="timestamp-note">Distance to goal, bullpen by bullpen: {history.map((x) => `${inch(apart(x.st, G))}${x.s.id === session.id ? " (this one)" : ""}`).join(" → ")}</p>
              )}
            </div>
          );
        })}
        <p className="timestamp-note">Movement is compared as induced vertical and horizontal break together; within about an inch counts as at goal (an inch and a half for a pitch being kept). Goals are set on the Pitch Design tab.</p>
      </div>
    );
  }

  // ---- handles on the designed ball: shape the spin by hand ------------------------------------------------------
  // Two, drawn over the ball, from whichever side it's seen:
  //   the solid knob on the ring: the spin direction (the way spin pushes the ball), dragged round the clock
  //   the white knob on the axis line: the spin axis as you see it. Pulled in toward the middle it points at you (all
  //     gyro); pushed out to the edge it lies flat across the ball (all efficient); dragged round, it turns the spin.
  // The axis knob is the end facing you. Spin efficiency e leans the axis between flat (e = 1) and pointing at you
  // (e = 0) as spinAxis does, so the knob sits sin(lean) of the way out: ρ = e / √(e² + (1 − e)²), and back again
  // e = ρ / (ρ + √(1 − ρ²)).
  function DesignHandles({ size, tilt, eff, pov, color, onChange }) {
    const svgRef = useRef(null);
    const drag = useRef(null);
    const c = size / 2, rBall = size * 0.38, rRing = size * 0.47;
    const th = clockRad(tilt), mine = pov === "pitcher";
    // the ring: an angle clockwise from 12 on screen, for a clock angle (the catcher sees the pitcher's clock mirrored)
    const screenA = (rad) => (mine ? rad : -rad);
    const onRing = (a) => [c + rRing * Math.sin(a), c - rRing * Math.cos(a)];
    const [sx, sy] = onRing(screenA(th));
    // the axis knob: the axis end facing you, as far out as the axis lies flat
    const e = Math.max(0, Math.min(1, eff / 100)), rho = e / (Math.hypot(e, 1 - e) || 1);
    const kx = c - rBall * rho * Math.cos(th), ky = c - rBall * rho * (mine ? Math.sin(th) : -Math.sin(th));
    const at = (ev) => {
      const b = svgRef.current.getBoundingClientRect(), k = size / b.width;
      return [(ev.clientX - b.left) * k - c, (ev.clientY - b.top) * k - c];
    };
    const toMin = (rad) => (rad / (2 * Math.PI)) * 720;
    const move = (ev) => {
      if (!drag.current) return;
      const [dx, dy] = at(ev), a = Math.atan2(dx, -dy); // clockwise from 12 on screen
      if (drag.current === "spin") {
        onChange({ tilt: Math.round(nearTo(toMin(mine ? a : -a), tilt)) });
      } else {
        const r = Math.min(1, Math.hypot(dx, dy) / rBall);
        const patch = { eff: Math.round((100 * r) / (r + Math.sqrt(Math.max(0, 1 - r * r)))) };
        if (r > 0.08) { // far enough out to have a direction: the knob's angle sets the spin direction too
          // the knob sits at (−cos θ, sin θ) from behind the pitcher and (−cos θ, −sin θ) from the catcher (y up)
          const t = mine ? Math.atan2(-dy, -dx) : Math.atan2(dy, -dx);
          patch.tilt = Math.round(nearTo(toMin(t), tilt));
        }
        onChange(patch);
      }
    };
    const start = (which) => (ev) => { ev.preventDefault(); drag.current = which; svgRef.current.setPointerCapture(ev.pointerId); };
    const end = () => { drag.current = null; };
    const knob = (x, y, which, title, body) => (
      <g className={`pd-h pd-h-${which}`} onPointerDown={start(which)}><title>{title}</title>{body(x, y)}<circle cx={x} cy={y} r={size * 0.075} fill="transparent" /></g>
    );
    return (
      <svg ref={svgRef} className="pd-handles" viewBox={`0 0 ${size} ${size}`} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <circle cx={c} cy={c} r={rRing} fill="none" stroke="var(--chart-grid)" strokeDasharray="3 4" />
        <line x1={2 * c - kx} y1={2 * c - ky} x2={kx} y2={ky} stroke="rgba(20, 20, 20, 0.55)" strokeWidth="2" strokeDasharray="5 3" />
        {knob(sx, sy, "spin", "Spin direction: drag around the clock", (x, y) => <circle cx={x} cy={y} r={size * 0.04} fill={color} stroke="var(--panel)" strokeWidth="2" />)}
        {knob(kx, ky, "axis", "Spin axis: pull in for more gyro, push out for more efficiency, drag around to turn it", (x, y) => (
          <g><circle cx={x} cy={y} r={size * 0.042} fill="#fff" stroke="#222" strokeWidth="2" /><circle cx={x} cy={y} r={size * 0.012} fill="#222" /></g>
        ))}
      </svg>
    );
  }

  // Pitch Design's video: an Edgertronic clip of the pitch (uploaded here, or one of his bullpens' clips of the same
  // pitch type) played slowed down beside the designed ball, with a spin clock put on the ball in the video: the spin
  // direction and axis as designed, where it is now, and (a bullpen clip) where TrackMan had that very pitch. The axis
  // line is drawn as long as the axis lies flat (short: gyro), as the ball above shows it. Clips uploaded here go to
  // Google Drive (or storage here) and are kept on his pitch design record: videos: [{ id, type, file, label, date,
  // addedBy, mark }], mark being where the clock sits on the ball ({ x, y, r }, fractions of the picture's width/height).
  // The clips Pitch Design has of a pitch type: those uploaded to it (newest first), then his bullpens' clips of it
  function designClips(type, sessions, videos) {
    const mine = (videos || []).filter((v) => v.type === type).slice().reverse();
    const pen = [];
    sessions.slice().reverse().forEach((s) => {
      if (!s.video || !s.video.clips || !s.video.files || pen.length >= 60) return;
      livePitches(s).filter((p) => p.type === type && s.video.clips[p.no] && s.video.files[s.video.clips[p.no].f]).forEach((p) => {
        const c = s.video.clips[p.no];
        pen.push({ key: `bp|${s.id}|${p.no}`, label: [`Bullpen ${shortDate(s.date)} · #${p.no}`, p.speed != null && `${p.speed} mph`, p.spin != null && `${p.spin} rpm`, p.tilt && `tilt ${p.tilt}`].filter(Boolean).join(" · "), file: s.video.files[c.f], start: c.start, end: c.end, tilt: tiltMinutes(p.tilt), eff: p.spinEff != null ? p.spinEff : null, date: s.date, rpm: p.spin != null ? p.spin : null });
      });
    });
    // an uploaded clip's view: "release" (the ball and his hand from behind: grip and release) or "mechanics" (the
    // side view of his delivery); clips uploaded before the choice was asked count as release
    const clips = [...mine.map((v) => ({ key: `up|${v.id}`, id: v.id, view: v.view === "mechanics" ? "mechanics" : "release", label: `${v.label || (v.file && v.file.name) || "Video"} · ${v.view === "mechanics" ? "Mechanics" : "Release / grip"} · ${shortDate(v.date)}`, file: v.file, mark: v.mark, date: v.date })), ...pen];
    return { mine, pen, clips };
  }
  function DesignVideo({ athlete, type, sessions, videos, onVideos, ballNow, ballNew, ctl, color }) {
    const BC = window.BullpenCut;
    const { mine, pen, clips } = designClips(type, sessions, videos);
    const [key, setKey] = useState("");
    const sel = clips.find((c) => c.key === key) || clips[0] || null;
    const fileId = sel && sel.file ? sel.file.drive || sel.file.path || sel.file.url : "";
    const [src, setSrc] = useState({ id: "", url: "", err: "" });
    useEffect(() => {
      if (!fileId || !BC) return undefined;
      let off = false;
      setSrc({ id: fileId, url: "", err: "" });
      BC.linkOf(sel.file).then((u) => { if (!off) setSrc({ id: fileId, url: u, err: "" }); }, (e) => { if (!off) setSrc({ id: fileId, url: "", err: e.message || String(e) }); });
      return () => { off = true; };
    }, [fileId]); // eslint-disable-line
    // the player: its stretch of the file (a bullpen clip can be part of one long video), slowed, a frame at a time
    const vref = useRef(null);
    const [dims, setDims] = useState(null);
    const [shownW, setShownW] = useState(0); // the picture's width on screen, so the clock's lines and labels read the same at any size
    useEffect(() => {
      const v = vref.current;
      if (!v || !window.ResizeObserver) return undefined;
      const ro = new ResizeObserver(() => setShownW(v.clientWidth));
      ro.observe(v);
      return () => ro.disconnect();
    }, [src.url, !!dims]); // eslint-disable-line
    const [t, setT] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [rate, setRate] = useState(1);
    const [loop, setLoop] = useState(true);
    const start = sel && sel.start != null ? sel.start : 0;
    const end = sel && sel.end != null ? sel.end : dims ? dims.dur : null;
    const toStart = () => { const v = vref.current; if (v && v.readyState >= 1) { v.currentTime = start; setT(start); } };
    useEffect(() => { toStart(); }, [sel && sel.key]); // eslint-disable-line
    useEffect(() => { if (vref.current) vref.current.playbackRate = rate; }, [rate, src.url]);
    const onTime = () => {
      const v = vref.current;
      if (!v) return;
      if (end != null && v.currentTime >= end - 0.02) { if (loop && !v.paused) v.currentTime = start; else { v.pause(); v.currentTime = Math.max(start, end - 0.02); } }
      else if (v.currentTime < start - 0.05) v.currentTime = start;
      setT(v.currentTime);
    };
    const playPause = () => { const v = vref.current; if (!v) return; if (v.paused) { if (end != null && v.currentTime >= end - 0.05) v.currentTime = start; v.play().catch(() => {}); } else v.pause(); };
    const step = (n) => { const v = vref.current; if (!v) return; v.pause(); v.currentTime = Math.max(start, Math.min(end != null ? end : v.duration || 0, v.currentTime + n / 30)); setT(v.currentTime); };
    // the spin clock on the ball: dragged onto it, sized to it, seen from behind the pitcher or facing him
    const [marks, setMarks] = useState({});
    const mark = marks[sel ? sel.key : ""] || (sel && sel.mark) || null;
    const [view, setView] = useState(() => { try { return localStorage.getItem("pdVideoView") === "front" ? "front" : "behind"; } catch (e) { return "behind"; } });
    const setViewKept = (v) => { setView(v); try { localStorage.setItem("pdVideoView", v); } catch (e) { /* not kept */ } };
    // a ball release / grip clip is filmed from behind him: its clock reads that way
    useEffect(() => { if (sel && sel.id && sel.view !== "mechanics") setView("behind"); }, [sel && sel.key]); // eslint-disable-line
    const [showClock, setShowClock] = useState(true);
    const saveTimer = useRef(null);
    const putMark = (m) => {
      if (!sel) return;
      setMarks((x) => ({ ...x, [sel.key]: m }));
      if (sel.id) { // an uploaded clip keeps where its clock sits
        const id = sel.id;
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => onVideos((vs) => vs.map((v) => (v.id === id ? { ...v, mark: m } : v))), 800);
      }
    };
    const svgRef = useRef(null);
    const dragging = useRef(false);
    const at = (ev) => { const b = svgRef.current.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (ev.clientX - b.left) / b.width)), y: Math.max(0, Math.min(1, (ev.clientY - b.top) / b.height)) }; };
    const down = (ev) => { ev.preventDefault(); dragging.current = true; svgRef.current.setPointerCapture(ev.pointerId); putMark({ r: 0.08, ...(mark || {}), ...at(ev) }); };
    const moveTo = (ev) => { if (dragging.current) putMark({ r: 0.08, ...(mark || {}), ...at(ev) }); };
    const up = () => { dragging.current = false; };
    // uploading: one or more clips, for this pitch type, each marked with what it shows (asked before the files
    // are chosen): the ball and hand from behind (release / grip) or the side view of the delivery (mechanics)
    const fileRef = useRef(null);
    const upView = useRef("release");
    const [askView, setAskView] = useState(false);
    const chooseView = (v) => { upView.current = v; setAskView(false); if (fileRef.current) fileRef.current.click(); };
    const setClipView = (id, v) => onVideos((vs) => vs.map((x) => (x.id === id ? { ...x, view: v } : x)));
    const [busy, setBusy] = useState("");
    const [msg, setMsg] = useState("");
    const pick = async (e) => {
      const files = [...(e.target.files || [])].filter((f) => /^video\//i.test(f.type || "video/") || /\.(mov|mp4|m4v)$/i.test(f.name));
      e.target.value = "";
      setMsg("");
      if (!files.length || !BC) return;
      const added = [];
      try {
        const where = (await BC.useDrive()) ? " to Google Drive" : "";
        for (let i = 0; i < files.length; i++) {
          const label = `Uploading ${files.length > 1 ? `${i + 1} of ${files.length}` : BC.mb(files[i].size)}${where}`;
          setBusy(`${label}…`);
          const stored = await BC.upload(files[i], athlete, "pitch-design", (f) => setBusy(`${label}… ${Math.round(f * 100)}%`));
          added.push({ id: uid(), type, view: upView.current, file: stored, label: files[i].name.replace(/\.\w{2,4}$/, ""), date: new Date().toISOString().slice(0, 10), addedBy: (window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "" });
        }
      } catch (err) {
        setMsg(err.message || String(err));
      }
      setBusy("");
      if (added.length) {
        onVideos((vs) => [...vs, ...added]);
        setKey(`up|${added[added.length - 1].id}`);
        setMsg(upView.current === "mechanics"
          ? `Added ${added.length === 1 ? "the mechanics video" : `${added.length} mechanics videos`} to his ${type.toLowerCase()}.`
          : `Added ${added.length === 1 ? "the release / grip video" : `${added.length} release / grip videos`} to his ${type.toLowerCase()}. Drag the spin clock onto the ball to compare it with the design, or read its seams below.`);
      }
    };
    const remove = async () => {
      if (!sel || !sel.id) return;
      const ok = await window.askConfirm({ title: "Remove this video?", text: `${sel.label} comes off Pitch Design${sel.file && sel.file.drive ? " and goes to the Google Drive trash" : " and out of storage"}.`, ok: "Remove", danger: true });
      if (!ok) return;
      const v = (videos || []).find((x) => x.id === sel.id);
      const gone = sel.id;
      onVideos((vs) => vs.filter((x) => x.id !== gone));
      setKey("");
      if (v && BC) BC.removeFiles({ files: [v.file] });
    };
    // the clock's lines: a spin direction (clock minutes, the pitcher's view) as an angle on screen, clockwise from 12
    const W = dims ? dims.w : 16, H = dims ? dims.h : 9;
    const scr = (min) => { const a = clockRad(min); return view === "behind" ? a : -a; };
    const lines = mark && showClock ? (() => {
      const cx = mark.x * W, cy = mark.y * H, r = mark.r * W, px = shownW ? W / shownW : W / 400, sw = 1.5 * px;
      const ray = (min, len) => { const a = scr(min); return [cx + len * Math.sin(a), cy - len * Math.cos(a)]; };
      const axis = (min, eff) => { const a = scr(min), e = Math.max(0, Math.min(1, (eff != null ? eff : ASSUMED_EFF) / 100)), rho = e / (Math.hypot(e, 1 - e) || 1), l = r * 0.8 * rho; return [cx - l * Math.cos(a), cy - l * Math.sin(a), cx + l * Math.cos(a), cy + l * Math.sin(a)]; };
      const out = [];
      out.push(<circle key="ring" cx={cx} cy={cy} r={r} fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth={sw} />);
      for (let h = 0; h < 12; h++) { const [x1, y1] = ray(h * 60, r * 0.88), [x2, y2] = ray(h * 60, r); out.push(<line key={`h${h}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(255,255,255,0.8)" strokeWidth={h % 3 === 0 ? sw * 2 : sw} />); }
      const arrow = (k, min, eff, stroke, dash, label, lr) => { // lr: how far out its label sits (staggered, so close ones don't overlap)
        if (min == null) return;
        const [x, y] = ray(min, r * 1.18), [tx, ty] = ray(min, r * lr), [ax1, ay1, ax2, ay2] = axis(min, eff);
        out.push(<g key={k}>
          <line x1={cx} y1={cy} x2={x} y2={y} stroke={stroke} strokeWidth={sw * 2.2} strokeDasharray={dash ? `${sw * 4} ${sw * 3}` : undefined} />
          <circle cx={x} cy={y} r={sw * 3} fill={stroke} />
          <line x1={ax1} y1={ay1} x2={ax2} y2={ay2} stroke={stroke} strokeWidth={sw * 1.4} strokeDasharray={`${sw * 2} ${sw * 2}`} opacity="0.9" />
          <text x={tx} y={ty + 4 * px} fill={stroke} fontSize={12 * px} fontWeight="700" textAnchor="middle" stroke="rgba(0,0,0,0.6)" strokeWidth={sw * 0.8} paintOrder="stroke">{label}</text>
        </g>);
      };
      if (sel && sel.tilt != null) arrow("tm", sel.tilt, sel.eff, "#f5c518", false, "This pitch", 1.55);
      if (ballNow && ballNow.tilt != null) arrow("now", ballNow.tilt, ballNow.spinEff, "rgba(255,255,255,0.85)", true, "Now", 1.8);
      if (ballNew) arrow("new", ballNew.tilt, ballNew.spinEff, color, false, "Design", 1.3);
      out.push(<circle key="c" cx={cx} cy={cy} r={sw * 1.6} fill="#fff" />);
      return out;
    })() : null;
    return (
      <div className="pd-video">
        <div className="pd-video-head">
          <h3>Video <small>an Edgertronic clip of his {type.toLowerCase()} beside the design</small></h3>
          <input ref={fileRef} type="file" accept="video/*,.mov,.mp4,.m4v" multiple hidden onChange={pick} />
          {BC && !askView && <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => setAskView(true)}>⬆ Upload Edgertronic video</button>}
          {BC && askView && (
            <span className="pd-upload-view" role="group" aria-label="What the video shows">
              <span className="pd-upload-q">What does it show?</span>
              <button type="button" className="btn btn-secondary" onClick={() => chooseView("release")} title="The ball and his hand from behind: the grip and the release (used to read the seams)">Ball release / grip <small>from behind</small></button>
              <button type="button" className="btn btn-secondary" onClick={() => chooseView("mechanics")} title="The side view of his delivery">Mechanics <small>side view</small></button>
              <button type="button" className="bp-mod-btn" onClick={() => setAskView(false)}>Cancel</button>
            </span>
          )}
          {clips.length > 0 && (
            <select className="bp-tag pd-video-pick" value={sel ? sel.key : ""} aria-label="Video to compare" onChange={(e) => setKey(e.target.value)}>
              {mine.length > 0 && <optgroup label="Uploaded to Pitch Design">{clips.filter((c) => c.id).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>}
              {pen.length > 0 && <optgroup label="From his bullpens">{pen.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>}
            </select>
          )}
          {sel && sel.id && (
            <select className="bp-tag" value={sel.view} aria-label="What this video shows" title="What this video shows: only release / grip clips are used to read the seams" onChange={(e) => setClipView(sel.id, e.target.value)}>
              <option value="release">Ball release / grip (behind)</option>
              <option value="mechanics">Mechanics (side)</option>
            </select>
          )}
          {sel && sel.id && <button type="button" className="bp-mod-btn" title="Remove this video" onClick={remove}>✕ Remove</button>}
        </div>
        {busy && <p className="assess-row-note" role="status">{busy}</p>}
        {msg && <p className="assess-row-note" role="status">{msg}</p>}
        {!clips.length && !busy && <p className="timestamp-note">Upload an Edgertronic clip (or a few) of his {type.toLowerCase()}, then drag the spin clock onto the ball: it shows the spin direction and axis as designed, and where they are now, to line up against the seams in the video. His bullpens' clips of the pitch show up here too.</p>}
        {sel && (
          <div className="pd-video-grid">
            <div className="pd-video-main">
              {src.err ? <p className="assess-row-note">{src.err}</p> : !src.url || src.id !== fileId ? <p className="assess-row-note">Loading the video…</p> : (
                <div className="pd-video-stage">
                  <video key={src.url} ref={vref} className="pd-video-el" src={src.url} muted playsInline preload="auto"
                    onLoadedMetadata={(e) => { const v = e.currentTarget; setDims({ w: v.videoWidth || 16, h: v.videoHeight || 9, dur: v.duration || 0 }); v.playbackRate = rate; toStart(); }}
                    onTimeUpdate={onTime} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
                  {dims && (
                    <svg ref={svgRef} className={`pd-video-svg${showClock ? " on" : ""}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerDown={showClock ? down : undefined} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={up}>
                      {lines}
                    </svg>
                  )}
                </div>
              )}
              <div className="bp-video-ctl">
                <button type="button" className="bp-mod-btn" onClick={playPause}>{playing ? "❚❚ Pause" : "▶ Play"}</button>
                <button type="button" className="bp-mod-btn" onClick={() => step(-1)} title="Back a frame">◀ Frame</button>
                <button type="button" className="bp-mod-btn" onClick={() => step(1)} title="Forward a frame">Frame ▶</button>
                <select className="bp-tag" value={rate} aria-label="Playback speed" onChange={(e) => setRate(Number(e.target.value))}>
                  <option value={0.1}>Speed 0.1×</option><option value={0.25}>Speed ¼×</option><option value={0.5}>Speed ½×</option><option value={1}>Speed 1×</option><option value={2}>Speed 2×</option>
                </select>
                <label className="bp-video-loop"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Loop</label>
                {end != null && end > start && <input type="range" className="pd-video-scrub" min={start} max={end} step={1 / 60} value={Math.max(start, Math.min(end, t))} aria-label="Scrub" onChange={(e) => { const v = vref.current; if (v) { v.pause(); v.currentTime = Number(e.target.value); setT(v.currentTime); } }} />}
              </div>
              <div className="bp-video-ctl">
                <label className="bp-video-loop"><input type="checkbox" checked={showClock} onChange={(e) => setShowClock(e.target.checked)} /> Spin clock</label>
                {showClock && (
                  <React.Fragment>
                    <span className="pill-tabs bp-scope" role="group" aria-label="The camera">
                      <button type="button" className={`pill-tab ${view === "behind" ? "active" : ""}`} onClick={() => setViewKept("behind")}>Camera behind him</button>
                      <button type="button" className={`pill-tab ${view === "front" ? "active" : ""}`} onClick={() => setViewKept("front")}>Camera facing him</button>
                    </span>
                    {mark && <label className="pd-video-size">Clock size <input type="range" min={0.02} max={0.4} step={0.005} value={mark.r} onChange={(e) => putMark({ ...mark, r: Number(e.target.value) })} /></label>}
                    <span className="timestamp-note">{mark ? "Drag to move it onto the ball; pause on a frame where the seams show the axis." : "Click the ball in the video to put the spin clock on it."}</span>
                  </React.Fragment>
                )}
              </div>
              {showClock && mark && <p className="pd-video-key"><b style={{ color }}>●</b> Design ({tiltText(ballNew.tilt)}, {ballNew.spinEff}% eff.){ballNow && ballNow.tilt != null ? <React.Fragment> · <b className="pd-vk-now">●</b> Now ({tiltText(ballNow.tilt)})</React.Fragment> : null}{sel.tilt != null ? <React.Fragment> · <b className="pd-vk-tm">●</b> This pitch, TrackMan ({tiltText(sel.tilt)})</React.Fragment> : null}. The solid line is the spin direction, the dotted one the spin axis: the shorter it is, the more gyro.</p>}
            </div>
            <div className="pd-col">
              <h3>Designed</h3>
              <SpinBall key={`vid-${type}`} s={ballNew} ctl={ctl} size={200} />
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---- seam orientation (seam_lab.js): read from his Edgertronic clips, a goal on the map, and the goal sheet -------
  // DST grade, 20-80: how the MLB pitches most like this one (its type, his hand: the same likeness as the comps)
  // did, their run value per 100 and whiff rate weighted toward the 25 closest, set against the same worked out for
  // every MLB pitch of the type. 50 is average; each 10 is a standard deviation.
  const graders = new Map();
  function makeGrader(pool) {
    const ok = pool.filter((p) => p.res && p.res.rv100 != null && p.res.whiff != null);
    if (ok.length < 40) return null;
    const zOf = (xs) => { const m = xs.reduce((s, x) => s + x, 0) / xs.length, sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) || 1; return (x) => (x - m) / sd; };
    const zr = zOf(ok.map((p) => p.res.rv100)), zw = zOf(ok.map((p) => p.res.whiff));
    const val = ok.map((p) => 0.6 * zr(p.res.rv100) + 0.4 * zw(p.res.whiff));
    const smooth = (me, skip) => {
      const ms = [];
      for (let i = 0; i < ok.length; i++) { if (i === skip) continue; const m = matchOf(me, ok[i]); if (m) ms.push([m, val[i]]); }
      if (ms.length < 10) return null;
      ms.sort((a, b) => b[0] - a[0]);
      let s = 0, w = 0;
      ms.slice(0, 25).forEach(([m, v]) => { s += m * m * v; w += m * m; });
      return w ? s / w : null;
    };
    const zRef = zOf(ok.map((p, i) => smooth(p, i)).filter((x) => x != null));
    return (me, raw) => { const s = smooth(withSlot(me), -1); return s == null ? null : raw ? 50 + 10 * zRef(s) : Math.max(20, Math.min(80, Math.round(50 + 10 * zRef(s)))); };
  }
  // a pitch's numbers on the comps' footing (break by arm side, release side from the middle)
  const compMe = (x, hand, heightIn) => ({
    velo: x.speedAvg, ivb: x.ivb, hb: x.hb == null ? null : hand === "L" ? -x.hb : x.hb, spin: x.spinAvg, relHeight: x.relHeight,
    relSide: x.relSide != null ? Math.abs(x.relSide) : null, ext: x.extension, vaa: x.vaa,
    armAngle: x.armAngle != null ? x.armAngle : armAngleOf([{ relHeight: x.relHeight, relSide: x.relSide }], heightIn || 74),
  });
  function useGrader(type, hand, myId) {
    const codes = codesOf(type), year = defaultSeason(), key = codes ? `${codes.join("+")}|${year}|${hand}` : "";
    const [g, setG] = useState(() => graders.get(key) || null);
    const [state, setState] = useState(key && !graders.has(key) ? "loading" : "");
    useEffect(() => {
      if (!key) { setG(null); setState(""); return undefined; }
      if (graders.has(key)) { setG(() => graders.get(key)); setState(graders.get(key) ? "" : "none"); return undefined; }
      let off = false;
      setState("loading");
      mlbPitchers(codes, year).then((list) => {
        const fn = makeGrader(list.filter((p) => p.hand === hand && p.id !== myId).map(withSlot));
        graders.set(key, fn);
        if (!off) { setG(() => fn); setState(fn ? "" : "none"); }
      }, () => { if (!off) setState("none"); });
      return () => { off = true; };
    }, [key]); // eslint-disable-line
    return [g, state];
  }
  // the season, for a pitcher training in the offseason: since October 1st
  const seasonStartKey = () => { const d = new Date(); return `${d.getMonth() >= 9 ? d.getFullYear() : d.getFullYear() - 1}-10-01`; };
  const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const r3 = (v) => Math.round(v * 1000) / 1000;
  // a picture of a ball (PNG data), seen from behind the pitcher, its seams set on the axis as `s.seamAxis` says
  async function ballPicture(s, size) {
    await loadDecals();
    const cv = document.createElement("canvas");
    cv.width = size * 2; cv.height = size * 2;
    const g = cv.getContext("2d");
    const u = spinAxis(s.tilt, s.spinEff), seamAxis = s.seamAxis || (isTwoSeam(s.type) ? SEAM_AXIS.two : SEAM_AXIS.four);
    drawBall(g, size * 2, mulM(POV_M.pitcher, mulM(alignM(seamAxis, u), rotM(seamAxis, 0.6))), colorOf(s.type), s.tilt != null ? (s.tilt / 720) * 2 * Math.PI : null, false);
    return cv.toDataURL("image/png");
  }

  // ---- the grip: the seams under his fingers, and the ball turned in his hand ----------------------------------------
  // From one frame of a ball release / grip clip (filmed from behind him, the ball still in his fingers): the coach
  // marks the ball and his finger pads, the seam is fitted to what shows between the fingers and turned by eye until it
  // sits on the stitches, and TrackMan's spin axis for the pitch is drawn through the ball as this camera sees it. The
  // seam orientation is where that axis comes out of the ball (u = Rᵀw, R the ball's turn in the camera's frame). In
  // design, the ball turns under the finger pads and the axis, both kept where they are: a new pitch shape from the
  // same hand. Kept on the pitch type's seams record as grip: { clipKey, label, t, circle, dots, R, tilt, eff,
  // readingId, setAt }, with the seam orientation it gives saved as one of the readings (quality "grip").
  const GRIP_PADS = [["I", "Index"], ["M", "Middle"], ["T", "Thumb"], ["R", "Ring"]];
  const GRIP_S = 280; // the pictures (CSS pixels); the ball's radius in them is 0.38 of that, as drawBall draws it
  const trM3 = (M) => [[M[0][0], M[1][0], M[2][0]], [M[0][1], M[1][1], M[2][1]], [M[0][2], M[1][2], M[2][2]]];
  const turnDeg = (A, B) => { const M = mulM(A, trM3(B)); return (Math.acos(Math.max(-1, Math.min(1, (M[0][0] + M[1][1] + M[2][2] - 1) / 2))) * 180) / Math.PI; };
  const r4 = (v) => Math.round(v * 10000) / 10000;
  // on a picture of the ball (S across, the ball 0.38·S in radius, in the middle): the seam turned by R (yellow), the
  // spin axis w (red: the near end solid, the far end dashed), the ball's rim and the finger pads
  function paintGripMarks(ctx, S, { R = null, w = null, dots = [], rim = false }) {
    const cx = S / 2, cy = S / 2, r = S * 0.38;
    const X = (v) => cx + v[0] * r, Y = (v) => cy - v[1] * r;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (rim) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.strokeStyle = "rgba(255, 255, 255, 0.55)"; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.stroke(); ctx.setLineDash([]); }
    if (R) {
      ctx.beginPath();
      let pen = false;
      SEAM.line.forEach(({ p }) => { const q = app(R, p); if (q[2] < 0.02) { pen = false; return; } if (pen) ctx.lineTo(X(q), Y(q)); else { ctx.moveTo(X(q), Y(q)); pen = true; } });
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)"; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = "rgba(255, 196, 0, 0.95)"; ctx.lineWidth = 2; ctx.stroke();
    }
    if (w) {
      const f = w[2] >= 0 ? w : w.map((v) => -v), L = 1.32;
      ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(215, 38, 61, 0.8)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx - f[0] * r * L, cy + f[1] * r * L); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + f[0] * r * L, cy - f[1] * r * L);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.8)"; ctx.lineWidth = 5; ctx.stroke();
      ctx.strokeStyle = "#d7263d"; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(X(f), Y(f), 4.5, 0, 2 * Math.PI); ctx.fillStyle = "#d7263d"; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke();
    }
    dots.forEach((d) => {
      const x = cx + d.x * r, y = cy + d.y * r, rad = r * 0.13;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 2 * Math.PI);
      ctx.fillStyle = "rgba(30, 110, 220, 0.6)"; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.font = `700 ${Math.round(rad * 1.1)}px "Open Sans", Arial, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(d.k, x, y + 0.5);
    });
  }

  function GripLab({ clip, type, tilt, eff, rec, saveSeams, saveGoalU, uGoal, flightU, statAt, gradeOf, ref0 }) {
    const SL = window.SeamLab;
    const saved = rec.grip && rec.grip.clipKey === clip.key ? rec.grip : null;
    // TrackMan's spin axis, as the camera behind him sees it (x to the right, y up, z back toward the camera)
    const wCam = app(POV_M.pitcher, spinAxis(tilt, eff));
    const uOf = (R) => (R ? SL.unit(app(trM3(R), wCam)) : null);
    const [open, setOpen] = useState(!!saved);
    const [url, setUrl] = useState("");
    const [step, setStep] = useState(saved ? "seams" : "video");
    const [frameT, setFrameT] = useState(saved ? saved.t : null);
    const [frameOk, setFrameOk] = useState(0);
    const [clicks, setClicks] = useState([]);
    const [circle, setCircle] = useState(saved ? saved.circle : null); // the ball in the frame, in the video's pixels
    const [dots, setDots] = useState(saved ? saved.dots || [] : []);
    const [pad, setPad] = useState("I");
    const [showDots, setShowDots] = useState(true);
    const [gripR, setGripR] = useState(saved ? saved.R : null);
    const [designR, setDesignR] = useState(null);
    const [mode, setMode] = useState("grip");
    const [cands, setCands] = useState(null);
    const [ci, setCi] = useState(0);
    const [busy, setBusy] = useState("");
    const [err, setErr] = useState("");
    const [, setDecals] = useState(0);
    const vref = useRef(null), frameRef = useRef(null), wholeRef = useRef(null), cropRef = useRef(null), ballRef = useRef(null), drag = useRef(null);
    useEffect(() => {
      if (!open || url) return undefined;
      let off = false;
      window.BullpenCut.linkOf(clip.file).then((u) => { if (!off) setUrl(u); }).catch((e) => { if (!off) setErr(`The clip wouldn't open: ${e.message || e}`); });
      return () => { off = true; };
    }, [open]); // eslint-disable-line
    useEffect(() => { const f = () => setDecals((n) => n + 1); window.addEventListener("bp-ball-decals", f); loadDecals(); return () => window.removeEventListener("bp-ball-decals", f); }, []);
    // the frame: the video's picture now, kept whole at its own size
    const grab = () => {
      const v = vref.current;
      if (!v || !v.videoWidth) return false;
      const c = frameRef.current || (frameRef.current = document.createElement("canvas"));
      c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(v, 0, 0);
      try { g.getImageData(0, 0, 1, 1); } catch (e) { setErr("The browser won't let this page read the video's frames (it's stored somewhere that doesn't allow it)."); return false; }
      setFrameOk((n) => n + 1);
      return true;
    };
    const onLoaded = () => {
      const v = vref.current;
      if (!v || frameT == null || frameOk) return;
      v.addEventListener("seeked", () => grab(), { once: true });
      v.currentTime = frameT;
    };
    const stepFrame = (n) => { const v = vref.current; if (!v) return; v.pause(); v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + n / 30)); };
    const useFrame = () => { const v = vref.current; if (!v) return; v.pause(); setErr(""); if (grab()) { setFrameT(Math.round(v.currentTime * 1000) / 1000); setClicks([]); setStep("ball"); } };
    // the whole frame, to click the ball on: its middle, then its edge
    useEffect(() => {
      const cv = wholeRef.current, src = frameRef.current;
      if (step !== "ball" || !cv || !src) return;
      cv.width = src.width; cv.height = src.height;
      const g = cv.getContext("2d");
      g.drawImage(src, 0, 0);
      if (clicks[0]) { const s = Math.max(4, src.width / 160); g.strokeStyle = "#ffd400"; g.lineWidth = s / 2; g.beginPath(); g.moveTo(clicks[0].x - 2 * s, clicks[0].y); g.lineTo(clicks[0].x + 2 * s, clicks[0].y); g.moveTo(clicks[0].x, clicks[0].y - 2 * s); g.lineTo(clicks[0].x, clicks[0].y + 2 * s); g.stroke(); }
    }, [step, frameOk, clicks]);
    const ballClick = (ev) => {
      const cv = wholeRef.current, b = cv.getBoundingClientRect();
      const p = { x: ((ev.clientX - b.left) / b.width) * cv.width, y: ((ev.clientY - b.top) / b.height) * cv.height };
      if (!clicks.length) { setClicks([p]); return; }
      const o = clicks[0], r = Math.hypot(p.x - o.x, p.y - o.y);
      if (r < 6) return;
      const c = SL.gripCircle(frameRef.current, { x: o.x, y: o.y, r });
      setCircle(c.edge >= 6 ? { x: r3(c.x), y: r3(c.y), r: r3(c.r) } : { x: r3(o.x), y: r3(o.y), r: r3(r) });
      setClicks([]); setStep("fingers");
    };
    // the ball close up, from the frame, and the same ball drawn: the seam, the axis and the finger pads on both
    const Rshown = mode === "design" && designR ? designR : gripR;
    useEffect(() => {
      const dpr = window.devicePixelRatio || 1;
      const ready = (cv) => { cv.width = GRIP_S * dpr; cv.height = GRIP_S * dpr; const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); return g; };
      const marks = { w: wCam, dots: showDots || step === "fingers" ? dots : [] };
      const cv = cropRef.current, src = frameRef.current;
      if (cv && src && circle && (step === "fingers" || step === "seams")) {
        const g = ready(cv), k = circle.r / (GRIP_S * 0.38), half = (GRIP_S / 2) * k;
        g.fillStyle = "#000"; g.fillRect(0, 0, GRIP_S, GRIP_S);
        g.drawImage(src, circle.x - half, circle.y - half, 2 * half, 2 * half, 0, 0, GRIP_S, GRIP_S);
        paintGripMarks(g, GRIP_S, { ...marks, R: step === "seams" ? Rshown : null, rim: step === "fingers" });
      }
      const bc = ballRef.current;
      if (bc && Rshown && step === "seams") {
        const g = ready(bc);
        drawBall(g, GRIP_S, Rshown, colorOf(type), null, false);
        paintGripMarks(g, GRIP_S, marks);
      }
    });
    // finger pads: pick the finger, click its pad on the ball
    const placeDot = (ev) => {
      const b = cropRef.current.getBoundingClientRect(), rr = b.width * 0.38;
      const x = (ev.clientX - b.left - b.width / 2) / rr, y = (ev.clientY - b.top - b.height / 2) / rr;
      if (x * x + y * y > 1.3) return;
      const next = [...dots.filter((d) => d.k !== pad), { k: pad, x: r3(x), y: r3(y) }];
      setDots(next);
      const free = GRIP_PADS.map(([k]) => k).find((k) => !next.some((d) => d.k === k));
      if (free && GRIP_PADS.findIndex(([k]) => k === free) < 3) setPad(free);
    };
    // turning the ball: drag it (or the arrow keys); the finger pads and the axis stay where they are
    const turn = (Q) => {
      if (mode === "design") setDesignR((R) => mulM(Q, R || gripR));
      else setGripR((R) => (R ? mulM(Q, R) : R));
    };
    const down = (ev) => {
      if (step === "fingers" && ev.currentTarget === cropRef.current) { placeDot(ev); return; }
      if (step !== "seams" || !Rshown) return;
      ev.preventDefault();
      ev.currentTarget.setPointerCapture(ev.pointerId);
      drag.current = { x: ev.clientX, y: ev.clientY };
    };
    const move = (ev) => {
      if (!drag.current) return;
      const dx = ev.clientX - drag.current.x, dy = ev.clientY - drag.current.y, l = Math.hypot(dx, dy);
      if (l < 0.5) return;
      drag.current = { x: ev.clientX, y: ev.clientY };
      const rr = ev.currentTarget.getBoundingClientRect().width * 0.38;
      turn(rotM([dy / l, dx / l, 0], l / rr));
    };
    const up = () => { drag.current = null; };
    const key = (ev) => {
      if (step !== "seams" || !Rshown) return;
      const a = (3 * Math.PI) / 180, m = { ArrowLeft: [[0, 1, 0], -a], ArrowRight: [[0, 1, 0], a], ArrowUp: [[1, 0, 0], -a], ArrowDown: [[1, 0, 0], a] }[ev.key];
      if (!m) return;
      ev.preventDefault();
      turn(rotM(m[0], m[1]));
    };
    // the seam fitted to what shows between his fingers; the usual orientation when nothing fits
    const usual = () => { const s = isTwoSeam(type) ? SEAM_AXIS.two : SEAM_AXIS.four; return mulM(alignM(s, wCam), rotM(s, 0.6)); };
    const findSeams = async () => {
      setErr(""); setBusy("Fitting the seam between his fingers…"); setMode("grip");
      try {
        const res = await SL.gripFit({ src: frameRef.current, circle, dots });
        setCands(res.cands); setCi(0); setGripR(res.cands[0].R);
      } catch (e) { setErr(e.message || String(e)); setCands(null); setGripR((R) => R || usual()); }
      setBusy(""); setStep("seams");
    };
    const nextFit = () => { if (!cands || !cands.length) return; const i = (ci + 1) % cands.length; setCi(i); setGripR(cands[i].R); setMode("grip"); };
    const keepGrip = () => {
      if (!gripR) return;
      const id = (saved && saved.readingId) || uid(), at = new Date().toISOString(), u = uOf(gripR).map(r3);
      const g = { clipKey: clip.key, label: clip.label, t: frameT, circle, dots, R: gripR.map((row) => row.map(r4)), tilt, eff, readingId: id, setAt: at, setBy: (window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "" };
      saveSeams(type, (x) => ({ ...x, grip: g, readings: [...(x.readings || []).filter((y) => y.id !== id), { id, date: clip.date || dayKey(Date.now()), at, clipKey: clip.key, label: `Grip · ${clip.label}`, u, quality: "grip", source: "grip" }] }));
    };
    const isSaved = !!(saved && gripR && saved.R && turnDeg(gripR, saved.R) < 0.5 && JSON.stringify(saved.dots || []) === JSON.stringify(dots) && saved.t === frameT);
    const saveGrip = () => { keepGrip(); setDesignR(null); setMode("design"); };
    // a design set as the goal keeps the grip it was turned from, too
    const setGoal = () => { if (!isSaved) keepGrip(); saveGoalU(uOf(designR), designR); };
    // design: start from the goal, if there is one (the smallest turn in his hand that puts it on the axis)
    const startDesign = () => {
      setMode("design");
      if (designR || !gripR) return;
      if (rec.goal && rec.goal.R) { setDesignR(rec.goal.R); return; }
      if (uGoal) { const g = SL.nearestCopy(uGoal, uOf(gripR)); setDesignR(mulM(alignM(app(gripR, g), wCam), gripR)); }
    };
    // the numbers
    const uGrip = uOf(gripR), uDesign = mode === "design" && designR ? uOf(designR) : null;
    const sign = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`;
    const dDesign = uGrip && uDesign ? SL.predictChange(uGrip, uDesign, tilt, eff) : null;
    const gGrip = uGrip ? gradeOf(statAt(uGrip)) : null, gDesign = uDesign ? gradeOf(statAt(uDesign)) : null;
    const turned = designR && gripR && mode === "design" ? Math.round(turnDeg(designR, gripR)) : 0;
    // checked against TrackMan: the seams' push this grip implies, as a turn of the movement off the spin direction,
    // beside the turn TrackMan shows between its spin direction (tilt) and the movement
    const wrap = (m) => { let x = m % 720; if (x > 360) x -= 720; if (x < -360) x += 720; return x; };
    const ssw = uGrip ? SL.sswBreak(uGrip, tilt, eff) : null;
    const gripOff = ssw && ref0 && ref0.hb != null && ref0.ivb != null ? Math.round(wrap(((Math.atan2(ref0.hb, ref0.ivb) - Math.atan2(ref0.hb - ssw.hb, ref0.ivb - ssw.ivb)) / (2 * Math.PI)) * 720)) : null;
    const tmOff = ref0 && ref0.hb != null && ref0.ivb != null && tilt != null ? seamOf({ hb: ref0.hb, ivb: ref0.ivb, tilt }) : null;
    const flightGap = uGrip && flightU ? Math.round(SL.gapDeg(uGrip, flightU)) : null;
    const offText = (m) => (m === 0 ? "none" : `${Math.abs(m)} min ${m > 0 ? "clockwise" : "counterclockwise"}`);
    const STEPS = [["video", "1 · Release frame"], ["ball", "2 · The ball"], ["fingers", "3 · Finger pads"], ["seams", "4 · Seams"]];
    const can = (s) => s === "video" || (s === "ball" && frameOk > 0) || (s === "fingers" && frameOk > 0 && circle) || (s === "seams" && frameOk > 0 && circle && gripR);
    return (
      <details className="sl-grip" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary><b>Grip: the seams under his fingers</b> <small>mark his finger pads on the release frame, line the seam up, then turn the ball in his hand</small></summary>
        {open && (
          <div className="sl-grip-body">
            <div className="sl-grip-steps" role="tablist" aria-label="Grip steps">
              {STEPS.map(([s, l]) => <button key={s} type="button" role="tab" aria-selected={step === s} className={`sl-grip-step${step === s ? " on" : ""}`} disabled={!can(s)} onClick={() => setStep(s)}>{l}</button>)}
            </div>
            {err && <p className="assess-row-note sl-err" role="alert">{err}</p>}
            <div className="sl-grip-video" hidden={step !== "video"}>
              {url ? <video ref={vref} src={url} controls muted playsInline preload="auto" crossOrigin="anonymous" onLoadedData={onLoaded} /> : <p className="timestamp-note">Opening the clip…</p>}
              <span className="sl-actions">
                <button type="button" className="btn btn-small-grey" onClick={() => stepFrame(-1)}>◀ 1 frame</button>
                <button type="button" className="btn btn-small-grey" onClick={() => stepFrame(1)}>1 frame ▶</button>
                <button type="button" className="btn btn-primary" disabled={!url} onClick={useFrame}>Use this frame</button>
              </span>
              <p className="timestamp-note">Stop on the last frame with the ball still in his fingers, where some stitches show between them.</p>
            </div>
            {step === "ball" && (
              <div className="sl-grip-whole">
                <p className="timestamp-note"><b>{clicks.length ? "Now click the edge of the ball." : "Click the middle of the ball."}</b> It's then fitted to the ball's edge.</p>
                <canvas ref={wholeRef} onClick={ballClick} role="img" aria-label="The release frame: click the middle of the ball, then its edge" />
              </div>
            )}
            {(step === "fingers" || step === "seams") && (
              <div className="sl-grip-pics">
                <figure>
                  <canvas ref={cropRef} tabIndex={0} style={{ width: GRIP_S, height: GRIP_S }} className={step === "fingers" ? "placing" : "turning"}
                    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}
                    role="img" aria-label={step === "fingers" ? "The ball in his hand: click each finger pad" : "The ball in his hand with the fitted seam: drag to turn the ball"} />
                  <figcaption>{step === "fingers" ? "The release frame: click each finger pad" : mode === "design" ? "The design's seams under his fingers" : "The release frame: drag until the yellow seam sits on the stitches"}</figcaption>
                </figure>
                {step === "seams" && Rshown && (
                  <figure>
                    <canvas ref={ballRef} tabIndex={0} style={{ width: GRIP_S, height: GRIP_S }} className="turning" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}
                      role="img" aria-label="The ball drawn as the camera sees it: drag to turn it under the finger pads" />
                    <figcaption>{mode === "design" ? "Design: drag to turn the ball in his hand" : "His grip, drawn"}</figcaption>
                  </figure>
                )}
                <div className="sl-grip-side">
                  {step === "fingers" && (
                    <React.Fragment>
                      <p className="timestamp-note">Pick a finger, then click the middle of its pad on the ball.</p>
                      <span className="sl-actions sl-grip-pads">
                        {GRIP_PADS.map(([k, l]) => <button key={k} type="button" className={`bp-tag${pad === k ? " on" : ""}`} aria-pressed={pad === k} onClick={() => setPad(k)}>{l}{dots.some((d) => d.k === k) ? " ✓" : ""}</button>)}
                      </span>
                      <span className="sl-actions">
                        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={findSeams}>{busy ? "Fitting…" : "Find the seams"}</button>
                        <button type="button" className="btn btn-small-grey" disabled={!dots.length} onClick={() => setDots([])}>Clear pads</button>
                      </span>
                      {busy && <span className="assess-row-note" role="status">{busy}</span>}
                    </React.Fragment>
                  )}
                  {step === "seams" && (
                    <React.Fragment>
                      <label className="sl-grip-check"><input type="checkbox" checked={showDots} onChange={(e) => setShowDots(e.target.checked)} /> Show finger placement</label>
                      <div className="sl-grip-modes" role="group" aria-label="What dragging turns">
                        <button type="button" className={`bp-tag${mode === "grip" ? " on" : ""}`} aria-pressed={mode === "grip"} onClick={() => setMode("grip")}>His grip (match the video)</button>
                        <button type="button" className={`bp-tag${mode === "design" ? " on" : ""}`} aria-pressed={mode === "design"} disabled={!gripR} onClick={startDesign}>Design (turn the ball)</button>
                      </div>
                      {mode === "grip" ? (
                        <React.Fragment>
                          <p className="timestamp-note">Drag either ball (or use the arrow keys) until the yellow seam sits on the stitches showing between his fingers. {cands && cands.length > 1 ? `Fit ${ci + 1} of ${cands.length} (score ${cands[ci].z}): with so much of the ball covered, another fit can be the right one.` : ""}</p>
                          <span className="sl-actions">
                            {cands && cands.length > 1 && <button type="button" className="btn btn-small-grey" onClick={nextFit}>Next fit</button>}
                            <button type="button" className="btn btn-small-grey" disabled={!!busy} onClick={findSeams}>{busy ? "Fitting…" : "Fit again"}</button>
                            <button type="button" className="btn btn-primary" disabled={isSaved} onClick={saveGrip}>{isSaved ? "Grip saved" : "Save his grip"}</button>
                          </span>
                        </React.Fragment>
                      ) : (
                        <React.Fragment>
                          <p className="timestamp-note">Drag the ball to turn it in his hand. His finger pads and TrackMan's spin axis stay put, so only the seams move under them.</p>
                          {dDesign ? <p className="sl-mix">Turned {turned}° · {sign(dDesign.ivb)}" IVB · {sign(dDesign.hb)}" HB{gGrip != null && gDesign != null ? ` · grade ${gGrip} → ${gDesign}` : ""}</p> : <p className="sl-mix">Drag the ball to design.</p>}
                          <span className="sl-actions">
                            <button type="button" className="btn btn-primary" disabled={!uDesign} onClick={setGoal}>Set as the goal</button>
                            <button type="button" className="btn btn-small-grey" disabled={!designR} onClick={() => setDesignR(null)}>Back to his grip</button>
                          </span>
                        </React.Fragment>
                      )}
                    </React.Fragment>
                  )}
                </div>
              </div>
            )}
            {step === "seams" && uGrip && (
              <div className="sl-grip-check-tm">
                <b>Checked against TrackMan</b>
                <ul>
                  <li>The red line is TrackMan's spin axis for his {type.toLowerCase()} ({tilt != null ? tiltText(tilt) : "no tilt"}, {Math.round(eff)}% efficient, {gyroOf(eff)}% gyro), drawn through the ball as this camera sees it. With the seam on the stitches, where it comes out of the ball is his seam orientation.</li>
                  {gripOff != null && <li>This grip's seams should push the pitch <b>{offText(gripOff)}</b> off its spin direction ({sign(ssw.ivb)}" IVB, {sign(ssw.hb)}" HB, a DST estimate). {tmOff == null ? "" : Math.abs(tmOff) <= 4 ? "TrackMan's tilt on file follows the movement (the observed tilt), so it can't show that gap by itself: a report with the measured spin axis can." : `TrackMan shows ${offText(tmOff)} between its tilt and the movement: ${Math.sign(tmOff) === Math.sign(gripOff) ? "the same way as the grip says" : "the other way from the grip, so check the seam line"}.`}</li>}
                  {flightGap != null && <li>The seam reading from the ball in flight is {flightGap}° from this grip{flightGap <= 25 ? ": they agree." : ": check that the seam sits on the stitches."}</li>}
                  <li className="timestamp-note">Taken as the camera looking straight down the line he throws on, from behind him.</li>
                </ul>
              </div>
            )}
          </div>
        )}
      </details>
    );
  }

  // The seam orientation of one pitch type: readings from his clips, where it sits on the ball now, a goal, and what
  // turning the ball in his hand to the goal would do (the same spin direction, efficiency and rate). Kept on his
  // pitch design record: seams: { [type]: { readings: [{ id, date, at, clipKey, label, u, quality, z, frames,
  // degPerFrame, fps }], goal: { u, setAt, setBy, note } } }, u being the spin axis in the ball's own frame.
  function SeamPanel({ athlete, base, sessions, plan, saveSeams, ctl }) {
    const SL = window.SeamLab;
    const type = base.type, hand = athlete.throws === "L" ? "L" : "R";
    const rec = (plan && plan.seams && plan.seams[type]) || { readings: [] };
    const readings = rec.readings || [];
    // mechanics clips (the side view of the delivery) don't show the seams: only release / grip clips and bullpen videos
    const clips = designClips(type, sessions, plan && plan.videos).clips.filter((c) => c.view !== "mechanics");
    const [clipKey, setClipKey] = useState("");
    const clip = clips.find((c) => c.key === clipKey) || clips[0] || null;
    const [busy, setBusy] = useState("");
    const [read, setRead] = useState(null);
    const [err, setErr] = useState("");
    const [draft, setDraft] = useState(null);
    const [mix, setMix] = useState(1);
    const [hover, setHover] = useState(null);
    const [heat, setHeat] = useState({ key: "", pic: null });
    const [printing, setPrinting] = useState("");
    useEffect(() => { setDraft(null); setRead(null); setErr(""); setMix(1); }, [type]);
    const [grader, gradeState] = useGrader(type, hand, String(mlbIdOf(athlete)));
    const today = dayKey(Date.now()), weekAgo = dayKey(Date.now() - 7 * 864e5), monthAgo = dayKey(Date.now() - 30 * 864e5), seasonStart = seasonStartKey();
    // where the seams sit: the season's readings and the last week's (weak reads only when there's nothing better)
    const usable = (list) => { const good = list.filter((r) => r.quality !== "weak"); return good.length ? good : list; };
    const inSeason = readings.filter((r) => (r.date || "") >= seasonStart), recent = readings.filter((r) => (r.date || "") >= weekAgo);
    const uSeason = SL.meanAxis(usable(inSeason.length ? inSeason : readings).map((r) => r.u));
    const uRecent = SL.meanAxis(usable(recent).map((r) => r.u));
    const assumed = !uSeason && !uRecent;
    const uNow = uRecent || uSeason || (isTwoSeam(type) ? SEAM_AXIS.two : SEAM_AXIS.four);
    const uRef = uSeason || uNow;
    const uGoal = draft || (rec.goal && rec.goal.u) || null;
    // the pitch's numbers: his bullpens this season (all of them, if none since October), the last week's, and the
    // last 30 days' sessions for the trend; the pitch as Pitch Design has it when there are no bullpens
    const statOf = (list) => { const st = list.length ? typeStats({ pitches: list.flatMap(livePitches) }).find((s) => s.type === type) : null; return st && st.ivb != null && st.hb != null && st.speedAvg ? st : null; };
    const seasonSess = sessions.filter((s) => (s.date || "") >= seasonStart);
    const stSeason = statOf(seasonSess.length ? seasonSess : sessions);
    const stRecent = statOf(sessions.filter((s) => (s.date || "") >= weekAgo));
    const ref = stSeason || base;
    const seasonLabel = stSeason ? (seasonSess.length ? "Season" : "All bullpens") : (base.qty ? "Now" : "Typical");
    const tilt = ref.tilt != null ? ref.tilt : base.tilt, eff = ref.spinEff != null ? ref.spinEff : base.spinEff != null ? base.spinEff : ASSUMED_EFF;
    const at = (u) => { const d = SL.predictChange(uRef, u, tilt, eff); return { ...ref, ivb: r1(ref.ivb + d.ivb), hb: r1(ref.hb + d.hb), d }; };
    const gradeOf = (st) => (grader && st ? grader(compMe(st, hand, athlete.heightIn)) : null);
    const slotOf = (st) => (st ? armAngleOf([{ relHeight: st.relHeight, relSide: st.relSide }], athlete.heightIn || 74) : null);
    const goalStat = uGoal ? at(uGoal) : null;
    const mixU = uGoal ? SL.slerp(uNow, uGoal, mix) : uNow, mixStat = uGoal ? at(mixU) : null;
    // the heat on the map: how much the grade would change with the seams sitting there, from how he holds it now
    // (±10 points spans the colors; worked out a row at a time)
    const heatKey = grader ? `${type}|${uRef.map((v) => v.toFixed(3))}|${ref.ivb}|${ref.hb}|${tilt}|${eff}|${ref.speedAvg}` : "";
    useEffect(() => {
      if (!heatKey || heat.key === heatKey) return undefined;
      let alive = true;
      const g0 = grader(compMe(ref, hand, athlete.heightIn), true);
      if (g0 == null) return undefined;
      SL.heatGrid((u) => { const g = grader(compMe(at(u), hand, athlete.heightIn), true); return g == null ? null : 50 + 3 * (g - g0); }, 8, () => alive).then((grid) => { if (alive && grid) setHeat({ key: heatKey, pic: SL.heatPicture(grid, 360, 180) }); });
      return () => { alive = false; };
    }, [heatKey]); // eslint-disable-line
    const heatPic = heat.key === heatKey ? heat.pic : null;
    // the rows of the goal table
    const rowsOf = () => {
      const seam = (u) => (u ? SL.sswBreak(u, tilt, eff) : null);
      const slot0 = slotOf(ref);
      const out = [];
      if (goalStat) out.push({ key: "goal", label: "Goal · estimate", st: goalStat, u: uGoal, seam: seam(uGoal), slot: null });
      out.push({ key: "season", label: seasonLabel, sub: assumed ? "orientation assumed" : `${(inSeason.length ? inSeason : readings).length} read${(inSeason.length ? inSeason : readings).length === 1 ? "" : "s"}`, st: ref, u: assumed ? null : uRef, seam: assumed ? null : seam(uRef), slot: 0 });
      if (stRecent || uRecent) out.push({ key: "recent", label: "Last 7 days", sub: `${shortDate(weekAgo)}–${shortDate(today)}`, st: stRecent, u: uRecent, seam: seam(uRecent), slot: stRecent && slot0 != null && slotOf(stRecent) != null ? r1(slotOf(stRecent) - slot0) : null });
      return out;
    };
    const rows = rowsOf();
    const COLS = [
      ["grade", "DST grade", "20–80", (r) => gradeOf(r.st)],
      ["gap", "Goal gap", "degrees", (r) => (r.u && uGoal ? r1(SL.gapDeg(r.u, uGoal)) : null)],
      ["eff", "Spin eff.", "%", (r) => (r.st && r.st.spinEff != null ? r.st.spinEff : null)],
      ["velo", "Velocity", "mph", (r) => (r.st ? r.st.speedAvg : null)],
      ["spin", "Spin rate", "rpm", (r) => (r.st ? r.st.spinAvg : null)],
      ["ivb", "IVB", "in", (r) => (r.st ? r.st.ivb : null)],
      ["hb", "HB", "in · pitcher's view", (r) => (r.st ? r.st.hb : null)],
      ["sivb", "Seam IVB", "in · est.", (r) => (r.seam ? r1(r.seam.ivb) : null)],
      ["shb", "Seam HB", "in · est.", (r) => (r.seam ? r1(r.seam.hb) : null)],
      ["slot", "Arm slot Δ", "degrees", (r) => r.slot],
    ];
    // the last 30 days, a point a bullpen
    const trendSess = sessions.filter((s) => (s.date || "") >= monthAgo).slice().sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const trend = (() => {
      const slot0 = slotOf(ref);
      const pts = trendSess.map((s) => {
        const st = statOf([s]), u = SL.meanAxis(usable(readings.filter((r) => r.date === s.date)).map((r) => r.u));
        return { key: "t", st, u, seam: u ? SL.sswBreak(u, tilt, eff) : null, slot: st && slot0 != null && slotOf(st) != null ? slotOf(st) - slot0 : null };
      });
      return Object.fromEntries(COLS.map(([k, , , f]) => [k, SL.sparkSvg(pts.map((p) => { const v = f(p); return v == null ? null : Number(v); }))]));
    })();
    const fmt = (k, v) => (v == null ? "—" : k === "spin" ? Math.round(v).toLocaleString() : k === "grade" || k === "eff" ? String(Math.round(v)) : Number(v).toFixed(1));
    const gradeClass = (v) => (v == null ? "" : v >= 55 ? " sl-good" : v <= 45 ? " sl-poor" : "");
    // reading a clip
    const runRead = async () => {
      if (!clip) return;
      setErr(""); setRead(null); setBusy("Opening the video…");
      try {
        const url = await window.BullpenCut.linkOf(clip.file);
        const res = await SL.readClip({ url, start: clip.start, end: clip.end, mark: clip.mark || null, rpm: clip.rpm || base.spinAvg || null, onProgress: (m) => setBusy(m) });
        setRead({ ...res, clip });
      } catch (e) { setErr(e.message || String(e)); }
      setBusy("");
    };
    const keepRead = () => {
      if (!read) return;
      const r = read;
      saveSeams(type, (x) => ({ ...x, readings: [...(x.readings || []), { id: uid(), date: r.clip.date || today, at: new Date().toISOString(), clipKey: r.clip.key, label: r.clip.label, u: r.u.map(r3), quality: r.quality, z: r.z, frames: r.frames, degPerFrame: r.degPerFrame, fps: r.fps }] }));
      setRead(null);
    };
    const dropReading = async (r) => {
      const ok = await window.askConfirm({ title: "Remove this reading?", text: `The seam reading from ${r.label || "this clip"} comes off his ${type.toLowerCase()}. The video stays.`, ok: "Remove", danger: true });
      if (ok) saveSeams(type, (x) => ({ ...x, readings: (x.readings || []).filter((y) => y.id !== r.id) }));
    };
    const saveGoal = () => {
      if (!uGoal) return;
      saveSeams(type, (x) => ({ ...x, goal: { u: uGoal.map(r3), setAt: new Date().toISOString(), setBy: (window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "", note: (x.goal && x.goal.note) || "" } }));
      setDraft(null);
    };
    // a goal designed on the grip: the seam orientation, and the ball's turn in his hand that shows it
    const saveGoalU = (u, R) => {
      if (!u) return;
      saveSeams(type, (x) => ({ ...x, goal: { u: u.map(r3), R: R ? R.map((row) => row.map((v) => Math.round(v * 10000) / 10000)) : undefined, setAt: new Date().toISOString(), setBy: (window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "", note: (x.goal && x.goal.note) || "" } }));
      setDraft(null); setMix(1);
    };
    const flightU = SL.meanAxis(usable(readings.filter((r) => r.source !== "grip")).map((r) => r.u));
    const clearGoal = async () => {
      const ok = await window.askConfirm({ title: `Clear the ${type.toLowerCase()} seam goal?`, text: "The readings stay.", ok: "Clear", danger: true });
      if (ok) { saveSeams(type, (x) => { const rest = { ...x }; delete rest.goal; return rest; }); setDraft(null); }
    };
    const noteTimer = useRef(null);
    const [noteText, setNoteText] = useState(null);
    useEffect(() => { setNoteText(null); }, [type]);
    const note = noteText != null ? noteText : (rec.goal && rec.goal.note) || "";
    const putNote = (v) => { setNoteText(v); clearTimeout(noteTimer.current); noteTimer.current = setTimeout(() => saveSeams(type, (x) => (x.goal ? { ...x, goal: { ...x.goal, note: v } } : x)), 700); };
    // the map: click to set the goal, hover to see what an orientation would do
    const mapRef = useRef(null);
    const pickAt = (ev) => { const b = mapRef.current.getBoundingClientRect(); return SL.mapPick((ev.clientX - b.left) / b.width, (ev.clientY - b.top) / b.height); };
    const points = [
      ...readings.filter((r) => !recent.includes(r)).map((r) => ({ u: r.u, kind: "season", label: `${r.label || "Reading"} (${r.quality})` })),
      ...recent.map((r) => ({ u: r.u, kind: "recent", label: `${r.label || "Reading"} (${r.quality})` })),
      ...(assumed ? [] : [{ u: uNow, kind: "now", label: uRecent ? "Last 7 days, averaged" : "Season, averaged" }]),
      ...(uGoal ? [{ u: uGoal, kind: "goal", label: "Goal" }] : []),
    ];
    const mapHtml = SL.mapSvg({ W: 520, heat: heatPic, points });
    const pen = (list) => list.flatMap((s) => livePitches(s).filter((p) => p.type === type && p.ivb != null && p.hb != null));
    const movePts = [...pen(seasonSess.length ? seasonSess.filter((s) => (s.date || "") < weekAgo) : sessions.filter((s) => (s.date || "") < weekAgo)).map((p) => ({ hb: p.hb, ivb: p.ivb, kind: "season" })), ...pen(sessions.filter((s) => (s.date || "") >= weekAgo)).map((p) => ({ hb: p.hb, ivb: p.ivb, kind: "recent" }))];
    const moveHtml = SL.moveSvg({ W: 300, pts: movePts, now: { hb: ref.hb, ivb: ref.ivb }, goal: goalStat ? { hb: goalStat.hb, ivb: goalStat.ivb } : null });
    const hoverStat = hover ? at(hover) : null;
    const sign = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`;
    const gap = uGoal ? Math.round(SL.gapDeg(uNow, uGoal)) : null;
    const cue = !uGoal ? "Click the map to set a goal: where the spin axis should come out of the ball. The heat shows how the pitch's DST grade would change with the seams sitting there (green better, red worse), his spin, velo and release kept as they are."
      : `Same grip pressure and release (spin toward ${tiltText(tilt)}, ${Math.round(eff)}% efficient), with the ball turned about ${gap}° in his hand so the seams sit like the goal ball. Estimated: ${sign(goalStat.d.ivb)}" IVB, ${sign(goalStat.d.hb)}" HB. Check it on video: a new reading should close the goal gap.`;
    const ballOf = (u) => ({ type, spinAvg: ref.spinAvg, tilt, spinEff: eff, speedAvg: ref.speedAvg, seamAxis: u });
    // the goal sheet, one page, printed from a tab of its own
    const printSheet = async () => {
      const tab = window.open("", "_blank");
      if (!tab) { setPrinting("The browser blocked the new tab: allow pop-ups for this site."); return; }
      setPrinting("");
      tab.document.title = "Building the goal sheet…";
      const [nowPng, goalPng] = await Promise.all([ballPicture(ballOf(uNow), 150), uGoal ? ballPicture(ballOf(uGoal), 150) : null]);
      const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      const head = COLS.map(([, l, u]) => `<th>${esc(l)}<small>${esc(u)}</small></th>`).join("");
      const body = rows.map((r) => `<tr class="${r.key}"><td><b>${esc(r.label)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</td>${COLS.map(([k, , , f]) => { const v = f(r); return `<td class="${k === "grade" ? gradeClass(v).trim() : ""}">${fmt(k, v)}</td>`; }).join("")}</tr>`).join("")
        + `<tr class="trend"><td><b>30-day trend</b></td>${COLS.map(([k]) => `<td>${trend[k] || "<small>—</small>"}</td>`).join("")}</tr>`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(athlete.name)} · ${esc(type)} · Pitch goal</title>
<style>
@page { size: letter portrait; margin: 0.4in; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "Open Sans", Arial, sans-serif; color: #1a1a1a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.hd { display: flex; align-items: center; gap: 14px; background: #1a1a1a; color: #fff; padding: 10px 14px; border-bottom: 4px solid #a52a34; }
.hd img { height: 38px; } .hd h1 { margin: 0; font-size: 22px; letter-spacing: 0.3px; } .hd .t { margin-left: auto; font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; }
table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 11.5px; }
th { font-size: 9.5px; text-align: center; padding: 5px 3px; border-bottom: 2px solid #1a1a1a; text-transform: uppercase; letter-spacing: 0.3px; }
th small, td small { display: block; font-weight: 400; color: #666; text-transform: none; letter-spacing: 0; font-size: 8.5px; }
td { text-align: center; padding: 7px 3px; border-bottom: 1px solid #e2e2e2; font-weight: 700; font-size: 13px; }
td:first-child, th:first-child { text-align: left; font-size: 11px; }
tr.goal td { background: #f6e9ea; } td.sl-good { color: #1b7a48; } td.sl-poor { color: #a52a34; }
tr.trend td { padding: 3px; }
.box { border: 1px solid #ddd; border-radius: 6px; padding: 8px 12px; margin-top: 10px; font-size: 11.5px; line-height: 1.45; }
.box h3, .card h3 { margin: 0 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
.row2 { display: grid; grid-template-columns: 1.35fr 1fr; gap: 10px; margin-top: 10px; }
.card { border: 1px solid #ddd; border-radius: 6px; padding: 8px; text-align: center; }
.card img { width: 150px; height: 150px; } .card svg { width: 100%; height: auto; }
.legend { font-size: 10px; color: #444; margin-top: 2px; } .legend i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin: 0 3px -1px 8px; }
.scale { display: inline-block; width: 120px; height: 8px; vertical-align: middle; margin: 0 4px; background: linear-gradient(90deg, rgb(192,57,43), rgb(231,140,120), rgb(246,243,236), rgb(130,196,150), rgb(27,122,72)); }
.foot { margin-top: 8px; font-size: 8.5px; color: #666; line-height: 1.35; }
</style></head><body onload="setTimeout(function(){window.print()},400)">
<div class="hd"><img src="${location.origin}/assets/dst-logo.png" alt=""><h1>${esc(athlete.name)}</h1><span class="t">${esc(type)} · Pitch goal</span></div>
<table><thead><tr><th>Comparison</th>${head}</tr></thead><tbody>${body}</tbody></table>
<div class="box"><h3>Cues to test</h3>${esc(cue)}${note ? `<br><b>Coach:</b> ${esc(note)}` : ""}</div>
<div class="row"><div class="card"><h3>${assumed ? "Usual orientation (no video read yet)" : "His seams now"}</h3><img src="${nowPng}" alt=""></div>
<div class="card"><h3>Goal</h3>${goalPng ? `<img src="${goalPng}" alt="">` : "<p>No goal set.</p>"}</div></div>
<div class="row2"><div class="card"><h3>Seam orientation</h3>${mapHtml}<div class="legend">Grade change −10<span class="scale"></span>+10 <i style="background:#9db8d6"></i>Season <i style="background:#13315c"></i>Last 7 days <i style="background:#d7263d;border-radius:0;transform:rotate(45deg)"></i>Goal</div></div>
<div class="card"><h3>Total movement</h3>${moveHtml}<div class="legend"><i style="background:#9db8d6"></i>Season <i style="background:#13315c"></i>Last 7 days <i style="background:#d7263d;border-radius:0;transform:rotate(45deg)"></i>Goal</div></div></div>
<p class="foot">Seam orientation is where the spin axis comes out of the ball, read from Edgertronic video (the map shows the ball's seam; each orientation appears in its symmetric copies). Seam IVB/HB and the goal's movement are DST estimates of the seam-shifted wake, added to his measured movement, with his spin direction, efficiency, rate and velo kept as they are. DST grade: how the MLB pitches most like his (type, hand, shape, release) did by run value and whiff rate, on a 20–80 scale (50 average). Dynamic Sports Training · ${esc(shortDate(today))}</p>
</body></html>`;
      tab.document.open(); tab.document.write(html); tab.document.close();
    };
    return (
      <div className="pd-video sl-wrap">
        <div className="pd-video-head">
          <h3>Seam orientation <small>read from his Edgertronic clips; set a goal; see what turning the ball in his hand would do</small></h3>
          <button type="button" className="btn btn-secondary" onClick={printSheet}>🖨 Print goal sheet</button>
        </div>
        {printing && <p className="assess-row-note" role="status">{printing}</p>}
        <div className="sl-read">
          {clips.length ? (
            <React.Fragment>
              <select className="bp-tag pd-video-pick" value={clip ? clip.key : ""} aria-label="Clip to read" onChange={(e) => { setClipKey(e.target.value); setRead(null); setErr(""); }}>
                {clips.some((c) => c.id) && <optgroup label="Edgertronic release / grip clips">{clips.filter((c) => c.id).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>}
                {clips.some((c) => !c.id) && <optgroup label="Bullpen videos (wide: usually too small to read)">{clips.filter((c) => !c.id).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>}
              </select>
              <button type="button" className="btn btn-primary" disabled={!!busy} onClick={runRead}>{busy ? "Reading…" : "Read the seams"}</button>
              {!clips.some((c) => c.id) && <span className="timestamp-note">For a good read, upload an Edgertronic clip of his ball release / grip above (⬆ Upload Edgertronic video, then Ball release / grip).</span>}
            </React.Fragment>
          ) : <span className="timestamp-note">Upload an Edgertronic clip of his {type.toLowerCase()} above (or import a bullpen with video) to read its seams.</span>}
          {busy && <span className="assess-row-note" role="status">{busy}</span>}
        </div>
        {err && <p className="assess-row-note sl-err" role="alert">{err}</p>}
        {read && (
          <div className={`sl-result sl-q-${read.quality}`}>
            <div className="sl-pics">{read.pictures.map((p, i) => <img key={i} src={p} alt={`Frame ${i + 1} with the fitted seam`} />)}</div>
            <div className="sl-result-text">
              <p><b>{read.quality === "strong" ? "Clear read" : read.quality === "fair" ? "Fair read" : "Weak read: check the frames"}</b> · {read.frames} frames · {read.degPerFrame}° a frame{read.fps ? ` (≈${read.fps.toLocaleString()} fps for ${(read.clip.rpm || base.spinAvg || 0).toLocaleString()} rpm)` : ""}{uGoal ? ` · ${Math.round(SL.gapDeg(read.u, uGoal))}° from the goal` : ""}</p>
              <p className="timestamp-note">The yellow line is the seam where the fit puts it: it should sit on the stitches in each frame. A camera speed far from what it was set to (often 1,000–3,000 fps) means a poor read.</p>
              <span className="sl-actions"><button type="button" className="btn btn-primary" onClick={keepRead}>Save reading</button><button type="button" className="btn btn-small-grey" onClick={() => setRead(null)}>Discard</button></span>
            </div>
          </div>
        )}
        {readings.length > 0 && (
          <details className="sl-readings">
            <summary>{readings.length} reading{readings.length === 1 ? "" : "s"} saved</summary>
            <table className="assess-table bp-table"><thead><tr><th>Date</th><th>Clip</th><th>Read</th><th>Spin a frame</th><th>Camera</th>{uGoal && <th>To goal</th>}<th></th></tr></thead>
              <tbody>{readings.slice().reverse().map((r) => <tr key={r.id}><td>{shortDate(r.date)}</td><td>{r.label}</td><td>{r.quality === "grip" ? "grip, by eye" : r.quality}</td><td>{r.degPerFrame != null ? `${r.degPerFrame}°` : "—"}</td><td>{r.fps ? `≈${r.fps.toLocaleString()} fps` : "—"}</td>{uGoal && <td>{Math.round(SL.gapDeg(r.u, uGoal))}°</td>}<td><button type="button" className="bp-mod-btn" title="Remove this reading" onClick={() => dropReading(r)}>✕</button></td></tr>)}</tbody>
            </table>
          </details>
        )}
        {clip && <GripLab key={`grip-${type}-${clip.key}`} clip={clip} type={type} tilt={tilt} eff={eff} rec={rec} saveSeams={saveSeams} saveGoalU={saveGoalU} uGoal={uGoal} flightU={flightU} statAt={at} gradeOf={gradeOf} ref0={ref} />}
        <div className="sl-grid">
          <div className="sl-card">
            <h4>Seam orientation <small>click to set the goal</small></h4>
            <div ref={mapRef} className="sl-map-box" role="button" tabIndex={0} aria-label="Seam orientation map: click to set the goal"
              onClick={(ev) => { const u = pickAt(ev); if (u) { setDraft(u); setMix(1); } }}
              onMouseMove={(ev) => setHover(pickAt(ev))} onMouseLeave={() => setHover(null)}
              dangerouslySetInnerHTML={{ __html: mapHtml }} />
            <p className="sl-legend">{grader ? <React.Fragment>Grade change −10<span className="sl-scale" />+10 · </React.Fragment> : gradeState === "loading" ? "Loading MLB pitches for the grade… · " : "No grade (Baseball Savant didn't load) · "}<i className="sl-dot season" />all reads <i className="sl-dot recent" />last 7 days <i className="sl-dia" />goal</p>
            <p className="sl-hover">{hoverStat ? `Here: ${sign(hoverStat.d.ivb)}" IVB, ${sign(hoverStat.d.hb)}" HB${gradeOf(hoverStat) != null ? ` · grade ${gradeOf(hoverStat)}` : ""}` : assumed ? `No video read yet: his ${type.toLowerCase()} is taken to sit the usual ${isTwoSeam(type) ? "two" : "four"}-seam way.` : " "}</p>
          </div>
          <div className="sl-card">
            <h4>Total movement <small>his {type.toLowerCase()}s, pitcher's view</small></h4>
            <div className="sl-move-box" dangerouslySetInnerHTML={{ __html: moveHtml }} />
          </div>
          <div className="sl-card sl-goal">
            <h4>{uGoal ? "Observed → goal" : "As he holds it"}</h4>
            <SpinBall key={`seam-${type}`} s={ballOf(mixU)} ctl={ctl} size={170} />
            {uGoal && (
              <React.Fragment>
                <input type="range" min={0} max={1} step={0.01} value={mix} aria-label="From his seams now to the goal" onChange={(e) => setMix(Number(e.target.value))} />
                <span className="pd-slider-ends"><span>Observed</span><span>Goal</span></span>
                <p className="sl-mix">{mixStat.ivb.toFixed(1)}" IVB · {mixStat.hb.toFixed(1)}" HB{gradeOf(mixStat) != null ? ` · grade ${gradeOf(mixStat)}` : ""}</p>
                <span className="sl-actions">
                  {draft ? <button type="button" className="btn btn-primary" onClick={saveGoal}>Save goal</button> : <span className="timestamp-note">Goal saved{rec.goal && rec.goal.setAt ? ` ${shortDate(rec.goal.setAt.slice(0, 10))}` : ""}</span>}
                  {draft && rec.goal && <button type="button" className="btn btn-small-grey" onClick={() => setDraft(null)}>Back to the saved goal</button>}
                  {!draft && rec.goal && <button type="button" className="bp-mod-btn" onClick={clearGoal}>✕ Clear goal</button>}
                </span>
              </React.Fragment>
            )}
          </div>
        </div>
        <div className="bp-table-wrap">
          <table className="assess-table bp-table sl-table">
            <thead><tr><th>Comparison</th>{COLS.map(([k, l, u]) => <th key={k}>{l}<small>{u}</small></th>)}</tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.key} className={`sl-row-${r.key}`}><td><b>{r.label}</b>{r.sub && <small>{r.sub}</small>}</td>{COLS.map(([k, , , f]) => { const v = f(r); return <td key={k} className={k === "grade" ? gradeClass(v) : ""}>{fmt(k, v)}</td>; })}</tr>)}
              <tr className="sl-row-trend"><td><b>30-day trend</b></td>{COLS.map(([k]) => <td key={k} dangerouslySetInnerHTML={{ __html: trend[k] || "—" }} />)}</tr>
            </tbody>
          </table>
        </div>
        <div className="sl-cues"><b>Cues to test</b><p>{cue}</p>{rec.goal && <textarea className="sl-note" rows={2} placeholder="Coach's note for the sheet (optional)" value={note} onChange={(e) => putNote(e.target.value)} />}</div>
        <p className="timestamp-note">Seam orientation is where the spin axis comes out of the ball, read from the video: the ball is found as it flies, the seam's real curve is fitted to the stitches in each frame, and the frames are fitted together as one steady spin. On the map each orientation shows in its symmetric copies (the ball looks the same turned a half turn three ways). Seam IVB/HB and the goal's movement are a DST estimate of the seam-shifted wake (the seams' time where the air leaves the ball, averaged over a turn), added to his measured movement as a change; spin direction, efficiency, rate and velo are kept as they are. DST grade: how the MLB pitches most like his (type, hand, shape, release, as in the comps) did by run value and whiff rate, 20–80 with 50 average.</p>
      </div>
    );
  }

  function PitchDesignTab({ athlete, mlbId }) {
    const id = String(mlbId || mlbIdOf(athlete));
    const sessions = getBullpens(athlete.id);
    const latest = sessions[sessions.length - 1] || null;
    const sources = [
      ...(latest ? [{ key: "latest", label: `Latest bullpen (${shortDate(latest.date)})` }] : []),
      ...(sessions.length > 1 ? [{ key: "all", label: `All bullpens (${sessions.length})` }] : []),
      ...(id ? [{ key: "mlb", label: "MLB games" }] : []),
    ];
    const [source, setSource] = useState(sources.length ? sources[0].key : "");
    const [season, setSeason] = useState(defaultSeason);
    const [mlb, setMlb] = useState({ loading: false, rows: [] });
    useEffect(() => {
      if (source !== "mlb" || !id) return undefined;
      let off = false;
      setMlb({ loading: true, rows: [] });
      mlbArsenal(id, athlete.throws, season).then((rows) => { if (!off) setMlb({ loading: false, rows }); }, () => { if (!off) setMlb({ loading: false, rows: [] }); });
      return () => { off = true; };
    }, [source, id, season]); // eslint-disable-line
    // the pitches to start from, each with velo, spin, spin direction, efficiency and its break (pitcher's view)
    const usable = (p) => p.type && p.ivb != null && p.hb != null && p.spinAvg && p.speedAvg;
    const pitches = (source === "mlb"
      ? mlb.rows.filter((r) => CODE_TYPE[r.code]).map((r) => {
        const left = (r.hand || athlete.throws) === "L";
        return { type: CODE_TYPE[r.code], code: r.code, speedAvg: r.velo, spinAvg: r.spin != null ? Math.round(r.spin) : r.spinRate, tilt: r.tilt, spinEff: r.spinEff, ivb: r.ivb, hb: r.hb != null ? (left ? -r.hb : r.hb) : null, qty: r.res.pitches, relHeight: r.relHeight, relSide: r.relSide, extension: r.ext, vaa: r.vaa, armAngle: r.armAngle };
      })
      : source ? typeStats(source === "all" ? { pitches: sessions.flatMap(livePitches) } : latest).filter((s) => s.type !== UNTAGGED).map((s) => ({ type: s.type, speedAvg: s.speedAvg, spinAvg: s.spinAvg, tilt: s.tilt, spinEff: s.spinEff, ivb: s.ivb, hb: s.hb, qty: s.qty, relHeight: s.relHeight, relSide: s.relSide, extension: s.extension, vaa: s.vaa }))
      : []).filter(usable);
    const [pick, setPick] = useState("");
    // a pitch he doesn't throw yet, started from a typical one of its kind (+ New pitch)
    const [newKey, setNewKey] = useState(null);
    const newBase = newKey ? newPitchBase(newKey, athlete.throws, pitches) : null;
    const choices = newBase ? [...pitches.filter((p) => p.type !== newBase.type), newBase] : pitches;
    const base = choices.find((p) => p.type === pick) || pitches[0] || choices[0] || null;
    const baseKey = base ? `${source}|${season}|${base.type}|${base.speedAvg}|${base.spinAvg}` : "";
    const [d, setD] = useState(null);
    const opening = useRef(null); // a saved goal being opened: its design, once its pitch is picked
    useEffect(() => {
      const o = opening.current;
      setD(base ? (o && o.type === base.type ? { ...o.d, tilt: nearTo(o.d.tilt, startOf(base).tilt) } : startOf(base)) : null);
      opening.current = null;
    }, [baseKey]); // eslint-disable-line
    // the design as another pitcher's real pitch instead of the dials (null: custom), mirrored to his hand if wanted
    const [target, setTarget] = useState(null);
    const [mirrorTarget, setMirrorTarget] = useState(true);
    const [designMode, setDesignMode] = useState("custom");
    useEffect(() => { setTarget(null); }, [base && base.type]); // eslint-disable-line
    const [spinCtl, setSpinCtl] = useSpinCtl();
    // the seam-shifted wake model for this pitch type: every MLB pitch of the type that season (the bullpen's, last season's)
    const sswCodes = base ? (base.code ? [base.code] : codesOf(base.type)) : null;
    const sswYear = source === "mlb" ? season : defaultSeason();
    const sswKey = sswCodes ? `${sswCodes.join("+")}|${sswYear}` : "";
    const [ssw, setSsw] = useState({ key: "", pts: null });
    useEffect(() => {
      if (!sswKey) return undefined;
      let off = false;
      sswModel(sswCodes, sswYear).then((pts) => { if (!off) setSsw({ key: sswKey, pts }); }, () => { if (!off) setSsw({ key: sswKey, pts: [] }); });
      return () => { off = true; };
    }, [sswKey]); // eslint-disable-line
    const sswPts = ssw.key === sswKey ? ssw.pts : null;
    // the goals, kept on the pitcher
    const store = window.AthleteStore;
    const [plan, setPlan] = useState(() => (store.getPitchDesign ? store.getPitchDesign(athlete.id) : null));
    const [goalMsg, setGoalMsg] = useState("");
    const planNow = useRef(plan); // the record as last saved, for a save that lands after another (a video's spin clock)
    planNow.current = plan;
    const savePlan = (patch) => {
      const cur = planNow.current;
      const rec = cur ? { ...cur, ...patch } : { id: uid(), kind: "pitchdesign", athleteId: athlete.id, date: new Date().toISOString().slice(0, 10), goals: [], ...patch };
      store.saveAssessment(rec);
      planNow.current = rec;
      setPlan(rec);
    };
    const saveGoals = (goals) => savePlan({ goals });
    // the Edgertronic clips uploaded to Pitch Design (DesignVideo): a new list, or a change to the latest one
    const saveVideos = (next) => savePlan({ videos: typeof next === "function" ? next((planNow.current && planNow.current.videos) || []) : next });
    // a pitch type's seam readings and goal (SeamPanel), changed from what's saved now
    const saveSeams = (type, fn) => { const cur = (planNow.current && planNow.current.seams) || {}; savePlan({ seams: { ...cur, [type]: fn(cur[type] || { readings: [] }) } }); };
    const putGoal = (g) => saveGoals([...((plan && plan.goals) || []).filter((x) => x.type !== g.type), g].sort((a, b) => byType(a.type, b.type)));
    const removeGoal = async (g) => {
      const ok = await window.askConfirm({ title: `Remove the ${g.type.toLowerCase()} goal?`, text: "It comes off the plan; the pitch itself isn't touched.", ok: "Remove", danger: true });
      if (ok) saveGoals(plan.goals.filter((x) => x.type !== g.type));
    };
    const noteTimer = useRef(null);
    const noteGoal = (g, note) => {
      const goals = plan.goals.map((x) => (x.type === g.type ? { ...x, note } : x));
      setPlan({ ...plan, goals });
      clearTimeout(noteTimer.current);
      noteTimer.current = setTimeout(() => saveGoals(goals), 600);
    };
    const openGoal = (g) => {
      const design = { velo: g.goal.velo, spin: g.goal.spin, tilt: g.goal.tilt, eff: g.goal.eff, seam: g.goal.seam, grip: g.grip || null };
      const lib = g.isNew && window.PITCH_GRIPS ? window.PITCH_GRIPS.forType(g.type) : null;
      if (base && base.type === g.type) setD({ ...design, tilt: nearTo(design.tilt, startOf(base).tilt) });
      else if (lib) { opening.current = { type: g.type, d: design }; setNewKey(lib.key); setPick(g.type); }
      else if (pitches.some((p) => p.type === g.type)) { opening.current = { type: g.type, d: design }; setPick(g.type); }
      else { setGoalMsg(`There's no ${g.type.toLowerCase()} in ${(sources.find((s) => s.key === source) || {}).label || "this source"} to open it on; pick another source.`); return; }
      setGoalMsg("");
      window.scrollTo({ top: 0, behavior: "smooth" });
    };

    if (!sources.length) {
      return <div className="panel"><h2>Pitch Design</h2><div className="empty-state">Import a TrackMan bullpen, or link this pitcher to MLB, to design from one of his pitches.</div></div>;
    }
    const start = base ? startOf(base) : null;
    const dd0 = d && base && d.velo != null ? d : start;
    // the design's seam effects: the pitch's own, changed by what the MLB model predicts for the change (held where they
    // are when the model hasn't loaded, or too few MLB pitches are like the design to say)
    const hand = athlete.throws === "L" ? "L" : "R";
    const sswNow = base && sswPts ? sswAt(sswPts, hand, start.tilt, start.eff, start.velo) : null;
    const sswNew = base && dd0 && sswPts ? sswAt(sswPts, hand, dd0.tilt, dd0.eff, dd0.velo) : null;
    const sswOk = !!(sswNow && sswNew && sswNew.n >= 5);
    const sswDelta = sswOk ? Math.round(sswNew.off - sswNow.off) : 0;
    const ddCustom = dd0 && { ...dd0, seam: start.seam + sswDelta };
    // another pitcher's pitch, when one is shown: his real numbers and movement, in this pitcher's hand if mirrored
    const myHand = athlete.throws === "L" ? "L" : "R";
    const tgt = base && target ? (() => {
      const flip = mirrorTarget && target.hand !== myHand, tilt = target.tilt != null ? (flip ? wrapMin(720 - target.tilt) : target.tilt) : null, hb = flip ? -target.hb : target.hb;
      return { ...target, flip, hb, tilt, shape: { velo: target.velo, spin: target.spin || base.spinAvg, tilt: nearTo(tilt != null ? tilt : toClock(Math.atan2(hb, target.ivb)), start.tilt), eff: target.eff != null ? target.eff : ASSUMED_EFF, seam: tilt != null ? seamOf({ hb, ivb: target.ivb, tilt }) : 0, grip: ddCustom && ddCustom.grip } };
    })() : null;
    const dd = tgt ? tgt.shape : ddCustom;
    const out = base && dd ? (tgt ? { hb: tgt.hb, ivb: tgt.ivb, m: Math.hypot(tgt.hb, tgt.ivb), dirMin: toClock(Math.atan2(tgt.hb, tgt.ivb)) } : designed(base, dd)) : null;
    const set = (k, v) => setD({ ...dd, [k]: v });
    const sign = (v, dp = 1) => { const r = Number(v.toFixed(dp)); return r === 0 ? "–" : `${r > 0 ? "+" : ""}${r.toFixed(dp)}`; };
    // a dial: drag for big moves, − / + for the finest step it takes; `ends` labels its two ends
    const slider = ({ label, k, min, max, step, fmt, deltaFmt, ends, note }) => {
      const changed = Math.abs(dd[k] - start[k]) > 1e-9;
      const dp = String(step).includes(".") ? String(step).split(".")[1].length : 0;
      const nudge = (dir) => set(k, Math.max(min, Math.min(max, Number((dd[k] + dir * step).toFixed(dp)))));
      return (
        <div className="pd-slider">
          <span className="pd-slider-top"><span>{label}</span><b>{fmt(dd[k])}</b><small className={changed ? "on" : ""}>{changed ? deltaFmt(dd[k] - start[k]) : "as is"}</small></span>
          <span className="pd-slider-row">
            <button type="button" className="pd-nudge" aria-label={`${label}: a little less`} onClick={() => nudge(-1)}>−</button>
            <input type="range" min={min} max={max} step={step} value={dd[k]} aria-label={label} onChange={(e) => set(k, Number(e.target.value))} />
            <button type="button" className="pd-nudge" aria-label={`${label}: a little more`} onClick={() => nudge(1)}>+</button>
          </span>
          {ends && <span className="pd-slider-ends"><span>{ends[0]}</span><span>{ends[1]}</span></span>}
          {note && <span className="pd-slider-note">{note}</span>}
        </div>
      );
    };
    // the spin direction to the minute (the fine steps would vanish rounded to the quarter hour)
    const clockExact = (m) => { const w = wrapMin(m), h = Math.floor(w / 60); return `${h === 0 ? 12 : h}:${String(w % 60).padStart(2, "0")}`; };
    const effB = base && base.spinEff != null ? base.spinEff : ASSUMED_EFF;
    const seamText = (m) => (Math.abs(m) < 3 ? "none" : `${Math.round(Math.abs(m) / 2)}° ${m > 0 ? "clockwise" : "counterclockwise"}`);
    const mNow = base ? Math.hypot(base.hb, base.ivb) : 0;
    const rows = base && out ? [
      ["IVB", `${base.ivb.toFixed(1)}"`, `${out.ivb.toFixed(1)}"`, sign(out.ivb - base.ivb)],
      ["Horz. break", `${base.hb.toFixed(1)}"`, `${out.hb.toFixed(1)}"`, sign(out.hb - base.hb)],
      ["Total break", `${Math.hypot(base.hb, base.ivb).toFixed(1)}"`, `${out.m.toFixed(1)}"`, sign(out.m - Math.hypot(base.hb, base.ivb))],
      ["Moves toward", tiltText(toClock(moveDir(base))), tiltText(out.dirMin), ""],
      ["Velo", `${base.speedAvg} mph`, `${dd.velo.toFixed(1)} mph`, sign(dd.velo - base.speedAvg)],
      ["Spin", `${base.spinAvg} rpm`, `${Math.round(dd.spin)} rpm`, sign(dd.spin - base.spinAvg, 0)],
      ["Spin direction", base.tilt != null ? clockExact(base.tilt) : "–", clockExact(dd.tilt), ""],
      ["Spin eff. / gyro", `${effB}% / ${100 - effB}%`, `${Math.round(dd.eff)}% / ${100 - Math.round(dd.eff)}%`, sign(dd.eff - effB, 0)],
      ["Active spin", `${Math.round((base.spinAvg * effB) / 100)} rpm`, `${Math.round((dd.spin * dd.eff) / 100)} rpm`, sign((dd.spin * dd.eff) / 100 - (base.spinAvg * effB) / 100, 0)],
      ["Seam effects", seamText(start.seam), seamText(dd.seam), Math.abs(dd.seam - start.seam) < 2 ? "–" : `${dd.seam - start.seam > 0 ? "+" : "−"}${Math.round(Math.abs(dd.seam - start.seam) / 2)}°`],
      ["Break from seams", `${seamInches(mNow, start.seam).toFixed(1)}"`, `${seamInches(out.m, dd.seam).toFixed(1)}"`, sign(seamInches(out.m, dd.seam) - seamInches(mNow, start.seam))],
    ] : [];
    const ballNow = base && { type: base.type, spinAvg: base.spinAvg, tilt: base.tilt, spinEff: base.spinEff, speedAvg: base.speedAvg };
    const ballNew = base && { type: base.type, spinAvg: Math.round(dd.spin), tilt: wrapMin(dd.tilt), spinEff: Math.round(dd.eff), speedAvg: Math.round(dd.velo * 10) / 10 };
    // the designed pitch for its rarity and comps: its new velo, break, spin direction and efficiency, and otherwise as
    // he releases it now (its VAA moved by the change in velo and IVB, worked out the way a bullpen's is)
    const vaaAt = (v, ivb) => (window.TrackmanImport && window.TrackmanImport.vaaOf ? window.TrackmanImport.vaaOf({ speed: v, ivb, relHeight: base.relHeight || 6, plateHeight: 2.5, extension: base.extension }) : null);
    const shifted = base && out && base.vaa != null && vaaAt(dd.velo, out.ivb) != null && vaaAt(base.speedAvg, base.ivb) != null ? r1(base.vaa + vaaAt(dd.velo, out.ivb) - vaaAt(base.speedAvg, base.ivb)) : base && base.vaa;
    const goalStat = base && out && { type: base.isNew ? CODE_TYPE[base.code] || base.type : base.type, speedAvg: r1(dd.velo), ivb: r1(out.ivb), hb: r1(out.hb), spinAvg: Math.round(dd.spin), relHeight: base.relHeight, relSide: base.relSide, extension: base.extension, vaa: shifted, tilt: wrapMin(dd.tilt), spinEff: Math.round(dd.eff), armAngle: base.armAngle };
    const nowStat = base && { type: base.type, speedAvg: base.speedAvg, ivb: base.ivb, hb: base.hb, spinAvg: base.spinAvg, relHeight: base.relHeight, relSide: base.relSide, extension: base.extension, vaa: base.vaa, tilt: base.tilt, spinEff: base.spinEff, armAngle: base.armAngle };
    // saving the pitch as a goal: changed (now and as designed), or kept where it is
    const goalFor = (type) => ((plan && plan.goals) || []).find((x) => x.type === type) || null;
    const srcText = source === "mlb" ? `${season} MLB games` : ((sources.find((s) => s.key === source) || {}).label || "").toLowerCase();
    const nowM = base && { velo: base.speedAvg, spin: base.spinAvg, tilt: start.tilt, eff: effB, seam: start.seam, ivb: base.ivb, hb: base.hb };
    const stamp = () => ({ note: (goalFor(base.type) || {}).note || "", savedAt: new Date().toISOString(), savedBy: (store.currentUserEmail && store.currentUserEmail()) || "" });
    const saveChange = () => {
      putGoal({ type: base.type, mode: "change", ...(base.isNew ? { isNew: true } : {}), ...(tgt ? { model: `${tgt.label.replace(/ \(.*$/, "")}'s ${base.type.toLowerCase()}${tgt.flip ? " (mirrored)" : ""}` } : {}), grip: dd.grip || null, source: base.isNew ? "a typical pitch of its kind" : srcText, now: nowM, goal: { velo: Math.round(dd.velo * 10) / 10, spin: dd.spin, tilt: wrapMin(dd.tilt), eff: Math.round(dd.eff), seam: dd.seam, ivb: r1(out.ivb), hb: r1(out.hb) }, ...stamp() });
      setGoalMsg(`Saved: the ${base.type.toLowerCase()} goal is on the plan below.`);
    };
    const saveMaintain = () => {
      putGoal({ type: base.type, mode: "maintain", grip: dd.grip || null, source: srcText, now: nowM, goal: nowM, ...stamp() });
      setGoalMsg(`Saved: keep the ${base.type.toLowerCase()} as it is. It's on the plan below.`);
    };
    return (
      <React.Fragment>
      <div className="panel pd-wrap no-print">
        <h2>Pitch Design <small>change the spin, see what it would do to the movement</small></h2>
        <div className="bp-comps-bar">
          <span className="pill-tabs bp-scope" role="group" aria-label="Start from">
            {sources.map((s) => <button key={s.key} type="button" className={`pill-tab ${source === s.key ? "active" : ""}`} onClick={() => { setSource(s.key); setPick(""); }}>{s.label}</button>)}
          </span>
          {source === "mlb" && (
            <select className="bp-tag" value={season} aria-label="MLB season" onChange={(e) => setSeason(Number(e.target.value))}>
              {seasons().map((y) => <option key={y} value={y}>{y} MLB season</option>)}
            </select>
          )}
          {source === "mlb" && mlb.loading && <span className="timestamp-note">Loading Baseball Savant…</span>}
        </div>
        {choices.length > 0 && (
          <div className="bp-key" role="group" aria-label="Pitch to design from">
            {choices.map((p) => (
              <button key={p.type} type="button" className={`bp-key-chip${base && base.type === p.type ? " on" : ""}${p.isNew ? " pd-new-chip" : ""}`} aria-pressed={base && base.type === p.type} onClick={() => setPick(p.type)}>
                <span className="bp-dot" style={{ background: colorOf(p.type) }} />{p.type} <small>{p.isNew ? "new" : p.qty}</small>
                {goalFor(p.type) && <span className={`pd-chip-goal ${goalFor(p.type).mode}`}>{goalFor(p.type).isNew ? "new" : goalFor(p.type).mode === "change" ? "goal" : "keep"}</span>}
                {p.isNew && <span className="pd-new-x" role="button" title="Take the new pitch off" onClick={(e) => { e.stopPropagation(); setNewKey(null); setPick(""); }}>✕</span>}
              </button>
            ))}
            {window.PITCH_GRIPS && (
              <select className="bp-tag pd-new-pick" value="" aria-label="Design a new pitch" title="Design a pitch he doesn't throw yet, starting from a typical one of its kind" onChange={(e) => { const k = e.target.value; if (!k) return; const t = window.PITCH_GRIPS.types.find((x) => x.key === k); setNewKey(k); setPick(t.name); }}>
                <option value="">+ New pitch</option>
                {window.PITCH_GRIPS.types.filter((t) => NEW_SHAPES[t.key]).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
              </select>
            )}
          </div>
        )}
        {!pitches.length && !(source === "mlb" && mlb.loading) && <p className="assess-row-note">No pitches here with velo, spin and movement to design from.</p>}
        {base && out && (
          <React.Fragment>
            <div className="pd-top">
              <SpinControls ctl={spinCtl} set={setSpinCtl} />
              <button type="button" className="btn btn-small-grey" onClick={() => setD(startOf(base))}>{base.isNew ? "Reset to a typical one" : `Reset to his ${base.type.toLowerCase()}`}</button>
              <span className="pd-save">
                <button type="button" className="btn btn-primary" onClick={saveChange}>{base.isNew ? "Save as goal: new pitch" : "Save as goal: change"}</button>
                {!base.isNew && <button type="button" className="btn btn-secondary" onClick={saveMaintain}>Goal: maintain shape and qualities</button>}
              </span>
              {goalMsg && <span className="assess-row-note" role="status">{goalMsg}</span>}
            </div>
            <div className="pd-grid">
              <div className="pd-col">
                <h3>{base.isNew ? "Typical start" : "Now"}</h3>
                <SpinBall key={`now-${baseKey}`} s={ballNow} ctl={spinCtl} size={200} />
              </div>
              <div className="pd-col">
                <div className="pd-design-head">
                  <h3>{tgt ? tgt.label.replace(/ \(.*$/, "") : "Designed"}</h3>
                  <span className="pill-tabs bp-scope" role="group" aria-label="The design">
                    <button type="button" className={`pill-tab ${designMode === "custom" ? "active" : ""}`} onClick={() => { setDesignMode("custom"); setTarget(null); }}>Custom</button>
                    <button type="button" className={`pill-tab ${designMode === "pitcher" ? "active" : ""}`} onClick={() => setDesignMode("pitcher")}>Another pitcher's</button>
                  </span>
                </div>
                {designMode === "pitcher" && (
                  <React.Fragment>
                    <TargetPicker codes={base.code ? [base.code] : codesOf(base.type)} year={source === "mlb" ? season : defaultSeason()} type={base.isNew ? CODE_TYPE[base.code] || base.type : base.type} athleteId={athlete.id} onPick={setTarget} />
                    {tgt && <p className="pd-target-note">{tgt.label} · {tgt.hand === "L" ? "lefty" : "righty"}{tgt.hand !== myHand ? <label className="pd-mirror"><input type="checkbox" checked={mirrorTarget} onChange={(e) => setMirrorTarget(e.target.checked)} /> mirrored to {athlete.name ? athlete.name.split(" ")[0] : "his"}'s hand</label> : null}</p>}
                  </React.Fragment>
                )}
                <SpinBall key={`new-${baseKey}`} s={ballNew} ctl={spinCtl} size={200}
                  overlay={tgt ? undefined : (sz) => <DesignHandles size={sz} tilt={dd.tilt} eff={dd.eff} pov={spinCtl.pov} color={colorOf(base.type)} onChange={(patch) => setD((p) => ({ ...(p && p.velo != null ? p : dd), ...patch }))} />} />
                {!tgt && <p className="pd-handles-key">Drag on the ball: <b className="pd-k-spin">●</b> spin direction · <b className="pd-k-axis">◉</b> the spin axis: pull in for gyro, push out for efficiency, drag around to turn it</p>}
              </div>
              {tgt ? (
                <div className="pd-col pd-controls">
                  <h3>Their pitch</h3>
                  <p className="pd-target-note">Shown as it really is: {tgt.velo} mph, {tgt.spin ? `${Math.round(tgt.spin).toLocaleString()} rpm, ` : ""}{tgt.tilt != null ? `spin toward ${clockExact(tgt.tilt)}, ` : ""}{tgt.eff != null ? `${Math.round(tgt.eff)}% efficient, ` : ""}{tgt.ivb}" IVB and {Math.abs(tgt.hb)}" of {(myHand === "L" ? -tgt.hb : tgt.hb) >= 0 ? "arm-side run" : "glove-side sweep"}{tgt.flip ? ", mirrored to his hand" : ""}.</p>
                  <button type="button" className="btn btn-secondary" title="Put their velo, spin direction, efficiency and seam effects on the dials, to shape from" onClick={() => { const s = tgt.shape; setTarget(null); setDesignMode("custom"); setD({ velo: s.velo, spin: dd0 ? dd0.spin : start.spin, tilt: s.tilt, eff: s.eff, seam: s.seam, grip: s.grip }); }}>Start custom from this</button>
                  <p className="timestamp-note">Custom keeps his spin rate and predicts from his own break, so the dials won't land exactly on their movement: it's where he'd be with their spin direction, efficiency and velo.</p>
                </div>
              ) : (
              <div className="pd-col pd-controls">
                <h3>Change it</h3>
                {slider({ label: "Velo", k: "velo", min: Math.round(start.velo - 10), max: Math.round(start.velo + 10), step: 0.1, fmt: (v) => `${v.toFixed(1)} mph`, deltaFmt: (v) => `${sign(v)} mph` })}
                {slider({ label: "Spin direction", k: "tilt", min: start.tilt - 360, max: start.tilt + 360, step: 1, fmt: clockExact, deltaFmt: (v) => `${v > 0 ? "+" : "−"}${Math.floor(Math.abs(v) / 60)}:${String(Math.round(Math.abs(v) % 60)).padStart(2, "0")}`, note: `${Math.round(Math.abs(dd.tilt - start.tilt) / 2)}° ${dd.tilt >= start.tilt ? "clockwise" : "counterclockwise"} of where it is (behind the pitcher); the spin rate stays ${Math.round(dd.spin)} rpm` })}
                {slider({ label: "Gyro ⇄ efficiency", k: "eff", min: 0, max: 100, step: 1, fmt: (v) => `${Math.round(v)}% eff. · ${100 - Math.round(v)}% gyro`, deltaFmt: (v) => `${sign(v, 0)}% eff.`, ends: ["← more gyro (cut, bullet spin)", "more efficient (ride, run) →"], note: `${Math.round((dd.spin * dd.eff) / 100)} rpm active (moves the ball) · ${Math.round(dd.spin - (dd.spin * dd.eff) / 100)} rpm gyro (doesn't)` })}
              </div>
              )}
            </div>
            <DesignVideo athlete={athlete} type={base.type} sessions={sessions} videos={plan && plan.videos} onVideos={saveVideos}
              ballNow={base.isNew ? null : ballNow} ballNew={ballNew} ctl={spinCtl} color={colorOf(base.type)} />
            {!base.isNew && window.SeamLab && <SeamPanel athlete={athlete} base={base} sessions={sessions} plan={plan} saveSeams={saveSeams} ctl={spinCtl} />}
            <div className="pd-grid pd-results">
              <div className="bp-table-wrap">
                <table className="assess-table bp-table pd-table">
                  <thead><tr><th></th><th>{base.isNew ? "Typical start" : "Now"}</th><th>{tgt ? tgt.label.replace(/ \(.*$/, "").split(" ").slice(-1)[0] : "Designed"}</th><th>Change</th></tr></thead>
                  <tbody>{rows.map(([k, a, b, c]) => <tr key={k}><td>{k}</td><td>{a}</td><td><b>{b}</b></td><td className={c && c !== "–" ? "pd-chg" : ""}>{c}</td></tr>)}</tbody>
                </table>
              </div>
              <DesignChart pitches={choices} base={base} out={out} />
            </div>
            <GripLibrary type={base.type} chosen={dd.grip || null} onChoose={(id) => setD((p) => ({ ...(p && p.velo != null ? p : dd), grip: id }))} />
            {base.isNew && <p className="timestamp-note">A new {base.type.toLowerCase()} starts from a typical one of its kind for a {athlete.throws === "L" ? "lefty" : "righty"}, its velo set off his fastball ({base.speedAvg} mph): shape it with the dials, pick a grip to try, and save it as a goal. Its first bullpens show what his hand actually gives it.</p>}
            {goalStat && (
              <div className="pd-goal-comps">
                <h3>The designed pitch: its rarity and 5 closest MLB pitches</h3>
                <CompsModule athlete={athlete} stats={[goalStat]} meLabel="designed" nowStat={base.isNew ? undefined : nowStat} />
              </div>
            )}
            <p className="timestamp-note">
              Predicted from the change in Magnus lift (Alan Nathan's model of how lift grows with active spin for the speed), scaled from this pitch's own measured break, so leaving everything as is predicts no change. Spin direction is the pitcher's clock, as TrackMan's tilt; horizontal break is the pitcher's view (+ to his right).
              {source === "mlb"
                ? ` Seam effects (the seam-shifted wake): his ${base.type.toLowerCase()} moves ${seamText(start.seam)} of where its measured spin sends it (seen from behind the pitcher), about ${seamInches(mNow, start.seam).toFixed(1)}" of its movement.`
                : ` Seam effects (the seam-shifted wake): TrackMan's tilt here is worked out from the movement, so this pitch's own seam effects read as none; the design adds the change the MLB model predicts.`}
              {sswOk
                ? ` As the design changes, its seam effects change as MLB ${base.type.toLowerCase()}s with a similar spin direction, efficiency and velo do (${sswNew.n} of them in ${sswYear}, from Baseball Savant's measured spin against where each went): ${Math.abs(sswDelta) < 2 ? "no change for this design" : `they shift ${Math.round(Math.abs(sswDelta) / 2)}° ${sswDelta > 0 ? "clockwise" : "counterclockwise"}`}.`
                : sswPts ? ` Too few MLB ${base.type.toLowerCase()}s are like the design to predict its seam effects, so they're held where his are.` : " The MLB seam effects model is loading."}
              {base.spinEff == null ? ` This pitch has no spin efficiency on file, so ${ASSUMED_EFF}% is assumed.` : ""}
              {" "}It's a guide for small changes: a big change in grip or axis can change the seam effects too, which no model of spin alone can see.
            </p>
          </React.Fragment>
        )}
      </div>
      <PitchPlan athlete={athlete} plan={plan} onRemove={removeGoal} onNote={noteGoal} onOpen={openGoal} />
      </React.Fragment>
    );
  }

  // Motion Capture (under Pitching, Hitting / Fielding, and Movement's Sprint and Jump): the tool from mocap.js (plain
  // JavaScript, shared with the phone app) for the movement given, mounted here and saving with his other records
  function MoCapTab({ athlete, kind = "pitching", openId = null }) { // openId: open at that saved session (from Sprint Assessment)
    const ref = useRef(null);
    useEffect(() => {
      const box = ref.current;
      if (!box || !window.MoCap) return undefined;
      const store = window.AthleteStore;
      const forceTests = () => (store.getForceTests ? store.getForceTests(athlete.id) : []);
      // his weight, for force and power: the most recent of a force plate test (system weight, newtons), a body comp
      // scan and a pre-weight logged in his program ("bw-YYYYMMDD")
      const weights = [];
      forceTests().forEach((t) => { if (t.date && typeof t.systemWeight === "number" && t.systemWeight > 300) weights.push({ date: String(t.date).slice(0, 10), lb: t.systemWeight / 4.44822, from: "force plate test" }); });
      (store.getBodyComp ? store.getBodyComp(athlete.id) : []).forEach((s) => { const lb = s.weightLb || (s.weightKg ? s.weightKg * 2.20462 : 0); if (s.date && lb > 50) weights.push({ date: s.date, lb, from: "body comp scan" }); });
      (store.athleteLogEntries ? store.athleteLogEntries(athlete.id, store.getPeriodization(athlete.id)) : []).forEach((e) => { const m = /^bw-(\d{4})(\d{2})(\d{2})\|0$/.exec(e.key || ""), lb = parseFloat(e.value); if (m && lb > 50) weights.push({ date: `${m[1]}-${m[2]}-${m[3]}`, lb, from: "logged weight in his program" }); });
      weights.sort((a, b) => a.date.localeCompare(b.date));
      const latest = weights[weights.length - 1];
      const weightLb = latest ? latest.lb : null, weightFrom = latest ? `${latest.from} (${latest.date})` : "";
      // results sent to his biomechanical assessment: his latest from the last two weeks, or a new one dated today
      const fillAssessment = async (entries) => {
        const today = new Date().toISOString().slice(0, 10), recent = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
        const list = store.getAssessments ? store.getAssessments(athlete.id) : [];
        const last = list.slice().sort((a, b) => (a.date || "").localeCompare(b.date || "")).pop();
        const base = last && (last.date || "") >= recent ? last : { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, athleteId: athlete.id, date: today, coach: "" };
        store.saveAssessment(window.MoCap.lib.applyToAssessment(base, entries));
        return base === last ? `the ${last.date} assessment` : `a new assessment dated ${today}`;
      };
      window.MoCap.mount(box, {
        kind, openId, forceTests, fillAssessment, athlete: { id: athlete.id, name: athlete.name, throws: athlete.throws, bats: athlete.bats, email: athlete.email || "", weightLb, weightFrom, heightIn: Number(athlete.heightIn) || null },
        // a height entered here for someone whose profile has none is kept on the profile
        saveHeight: (h) => { const now = store.allAthletes().find((x) => x.id === athlete.id); if (now && !now.heightIn) store.updateAthlete(athlete.id, { heightIn: h }); },
        onSave: async (rec) => { store.saveAssessment({ ...rec, athleteId: athlete.id }); },
        onDelete: async (rec) => { store.deleteAssessment(rec.id); },
        saveAny: async (rec) => { store.saveAssessment(rec); }, // another pitcher's session, re-run (it keeps its own athleteId)
        history: () => (store.getMocap ? store.getMocap(athlete.id) : []),
      });
      return () => box.replaceChildren();
    }, [athlete.id, kind, openId]); // eslint-disable-line
    return (
      <div className="panel">
        {window.MoCap ? <div ref={ref} /> : <div className="empty-state">Motion capture didn't load. Reload the page.</div>}
      </div>
    );
  }

  window.BullpensTab = BullpensTab;
  window.MoCapTab = MoCapTab; // the Pitching tab's Motion Capture (index.html)
  window.PitchDesignTab = PitchDesignTab; // the Pitching tab's Pitch Design (index.html)
  window.MlbArsenalPanel = MlbArsenal; // the Statcast tab's Savant arsenal, spin and comps (index.html)
  window.BullpenKit = { importReports, typeStats, resultText, FASTBALLS, livePitches, SpinBall };
  // one pitch's ball, as Pitch Design draws it, onto a canvas at `size` px, turned `turned` radians about its spin
  // axis, from behind the pitcher (the video export's panel, video_export.js via bullpen_video.js)
  const ballCanvas = document.createElement("canvas");
  window.BullpenBall = {
    colorOf, tiltMinutes, tiltText,
    paint(g, x, y, size, p, turned) {
      loadDecals();
      const tilt = typeof p.tilt === "number" ? p.tilt : tiltMinutes(p.tilt);
      const u = spinAxis(tilt, effOf(p));
      const seamAxis = p.seamAxis || (isTwoSeam(p.type) ? SEAM_AXIS.two : SEAM_AXIS.four);
      const start = mulM(alignM(seamAxis, u), rotM(seamAxis, 0.6));
      // drawn at the canvas's real resolution (the export draws scaled up for a 1440p or 4K file), so it stays sharp
      const k = (g.getTransform && g.getTransform().a) || 1, n = Math.round(size * k);
      if (ballCanvas.width !== n) { ballCanvas.width = n; ballCanvas.height = n; }
      drawBall(ballCanvas.getContext("2d"), n, mulM(POV_M.pitcher, mulM(rotM(u, turned || 0), start)), colorOf(p.type), tilt == null ? null : (tilt / 720) * 2 * Math.PI, false);
      g.drawImage(ballCanvas, x, y, size, size);
    },
  };
})();
