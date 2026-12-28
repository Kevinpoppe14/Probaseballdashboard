// Seam lab: a pitch's seam orientation, read from an Edgertronic clip, and what turning the ball in the hand would do.
// Plain JavaScript (window.SeamLab), used by Pitch Design (bullpens.js).
//
// Seam orientation is where the spin axis comes out of the ball, in the ball's own frame: the same spin (rate,
// direction, efficiency) can sit anywhere on the ball, and where it sits decides which seams pass through the air
// where they shift the wake (the seam-shifted wake, movement that spin alone doesn't explain). It's drawn on a map
// of the ball (a Hammer projection, the four-seam axis in the middle) with the seam on it.
//
// Reading it from video: the ball is found in each frame (it's the round thing that moves), its seams picked out as
// the thin dark lines on the leather, and the ball's actual seam curve is turned until it lies on them. A ball in
// flight spins at a steady rate about a fixed axis, so the turns from frame to frame are fitted together as one
// spin: the axis, how far it turns a frame, and how the ball sits on it. The axis as the ball sees it is the seam
// orientation; it doesn't depend on where the camera was.
//
// What a new orientation would do is a DST estimate: the seams' time in the band where the air leaves the ball,
// averaged over a turn, pushes the ball away from the side they're on (seams there make the air separate early).
// Its size is set so the largest effect on a ball with no gyro is about 4 inches (more with gyro), about the most MLB pitches show; it's added to the pitch's own
// measured movement as a change, so the orientation he has now predicts what he does now.
(function (root) {
  "use strict";
  const DEG = Math.PI / 180;
  // ---- vectors and rotations ---------------------------------------------------------------------------------------
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const rotM = (u, a) => {
    const x = u[0], y = u[1], z = u[2], c = Math.cos(a), s = Math.sin(a), k = 1 - c;
    return [[c + x * x * k, x * y * k - z * s, x * z * k + y * s], [y * x * k + z * s, c + y * y * k, y * z * k - x * s], [z * x * k - y * s, z * y * k + x * s, c + z * z * k]];
  };
  const mulM = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const app = (M, v) => [M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2], M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2], M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2]];
  const trM = (M) => [[M[0][0], M[1][0], M[2][0]], [M[0][1], M[1][1], M[2][1]], [M[0][2], M[1][2], M[2][2]]];
  const alignM = (a, b) => { // the rotation that carries unit vector a onto unit vector b
    const d = dot(a, b);
    if (d > 0.99999) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    let ax = cross(a, b), l = Math.hypot(ax[0], ax[1], ax[2]);
    if (l < 1e-6) { ax = Math.abs(a[0]) < 0.9 ? [0, -a[2], a[1]] : [-a[2], 0, a[0]]; l = Math.hypot(ax[0], ax[1], ax[2]); }
    return rotM(ax.map((v) => v / l), Math.acos(Math.max(-1, Math.min(1, d))));
  };
  const angleOfM = (M) => Math.acos(Math.max(-1, Math.min(1, (M[0][0] + M[1][1] + M[2][2] - 1) / 2)));
  // a rotation's axis and angle (0..π)
  function axisAngle(Q) {
    const a = angleOfM(Q), s = Math.sin(a);
    if (s > 1e-4) return { axis: unit([(Q[2][1] - Q[1][2]) / (2 * s), (Q[0][2] - Q[2][0]) / (2 * s), (Q[1][0] - Q[0][1]) / (2 * s)]), angle: a };
    if (a < 1e-6) return { axis: [0, 0, 1], angle: 0 };
    // near a half turn: the axis is the longest column of (Q + I)
    const cols = [0, 1, 2].map((j) => [Q[0][j] + (j === 0), Q[1][j] + (j === 1), Q[2][j] + (j === 2)]);
    const best = cols.reduce((m, c) => (Math.hypot(...c) > Math.hypot(...m) ? c : m), cols[0]);
    return { axis: unit(best), angle: a };
  }

  // ---- the ball's seam: the same figure-eight curve Pitch Design draws ---------------------------------------------
  const SA = 0.71, SB = 0.29, SC = 2 * Math.sqrt(SA * SB);
  const seamAt = (t) => [SA * Math.cos(t) + SB * Math.cos(3 * t), SA * Math.sin(t) - SB * Math.sin(3 * t), SC * Math.sin(2 * t)];
  function seamPoints(n) { // n points evenly spaced along the seam
    const N = 4000, pts = [], len = [0];
    for (let i = 0; i <= N; i++) pts.push(seamAt((i / N) * 2 * Math.PI));
    for (let i = 1; i <= N; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const out = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const s = (k / n) * len[N];
      while (j < N - 1 && len[j + 1] < s) j++;
      const f = (s - len[j]) / ((len[j + 1] - len[j]) || 1), p = pts[j], q = pts[j + 1];
      out.push(unit([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f]));
    }
    return out;
  }
  const FIT_PTS = seamPoints(150), DRAW_PTS = seamPoints(720);
  const FOUR_SEAM = [0, 0, 1], TWO_SEAM = [Math.SQRT1_2, -Math.SQRT1_2, 0]; // as bullpens.js sets them on the axis

  // The ball looks the same turned a half turn about any of its three main axes, so an orientation has four copies
  // that are the same thing; distances and averages go by the nearest copy.
  const SYM = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[1, 0, 0], [0, -1, 0], [0, 0, -1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]]];
  const copies = (u) => SYM.map((S) => app(S, u));
  const nearestCopy = (u, ref) => copies(u).reduce((m, c) => (dot(c, ref) > dot(m, ref) ? c : m));
  const gapDeg = (u, v) => (u && v ? Math.acos(Math.max(-1, Math.min(1, dot(nearestCopy(v, u), u)))) / DEG : null);
  function meanAxis(list) { // the average of several readings, each taken at its copy nearest the first
    const us = list.filter(Boolean);
    if (!us.length) return null;
    const s = [0, 0, 0];
    us.forEach((u) => { const c = nearestCopy(u, us[0]); s[0] += c[0]; s[1] += c[1]; s[2] += c[2]; });
    return unit(s);
  }
  function slerp(u, v, t) { // from u toward the nearest copy of v
    const w = nearestCopy(v, u), d = Math.max(-1, Math.min(1, dot(u, w))), a = Math.acos(d);
    if (a < 1e-6) return u;
    const s = Math.sin(a), k0 = Math.sin((1 - t) * a) / s, k1 = Math.sin(t * a) / s;
    return unit([u[0] * k0 + w[0] * k1, u[1] * k0 + w[1] * k1, u[2] * k0 + w[2] * k1]);
  }

  // ---- the map: longitude around from the four-seam axis, latitude up toward the ball's y ---------------------------
  const toMap = (u) => ({ lon: Math.atan2(u[0], u[2]) / DEG, lat: Math.asin(Math.max(-1, Math.min(1, u[1]))) / DEG });
  const fromMap = (lon, lat) => [Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG), Math.cos(lat * DEG) * Math.cos(lon * DEG)];
  const hammer = (lon, lat) => { // → x in [-1, 1], y in [-1, 1] (y up)
    const l = lon * DEG, p = lat * DEG, d = Math.sqrt(1 + Math.cos(p) * Math.cos(l / 2));
    return [(Math.cos(p) * Math.sin(l / 2)) / d, Math.sin(p) / d];
  };
  const unhammer = (x, y) => { // the inverse, or null outside the map
    const X = x * 2 * Math.SQRT2, Y = y * Math.SQRT2;
    if ((X / 4) ** 2 + (Y / 2) ** 2 > 0.5) return null; // outside the ellipse (a little slack for the rim)
    const z = Math.sqrt(1 - (X / 4) ** 2 - (Y / 2) ** 2);
    return { lon: (2 * Math.atan2(z * X, 2 * (2 * z * z - 1))) / DEG, lat: Math.asin(Math.max(-1, Math.min(1, z * Y))) / DEG };
  };

  // ---- the spin axis in the catcher's frame (x to the catcher's right, y up, z toward the catcher) ------------------
  // the same as Pitch Design's: tilt is the pitcher's clock (minutes), efficiency leans the axis onto the line of flight
  function spinAxis(tiltMin, effPct) {
    const th = tiltMin != null ? (tiltMin / 720) * 2 * Math.PI : 0;
    const m = [-Math.sin(th), Math.cos(th), 0], tr = [-m[1], m[0], 0];
    const e = effPct != null ? Math.max(0, Math.min(1, effPct / 100)) : 1;
    return unit([tr[0] * e, tr[1] * e, 1 - e]);
  }

  // ---- the seam-shifted wake, estimated ------------------------------------------------------------------------------
  const BAND = { at: 105 * DEG, sd: 12 * DEG }, PHASES = 24;
  // the push (catcher's frame, across the line of flight) from the seams' time in the separation band over a turn
  function sswRaw(uBody, w) {
    const R0 = alignM(uBody, w);
    let fx = 0, fy = 0;
    for (let k = 0; k < PHASES; k++) {
      const R = mulM(rotM(w, (k / PHASES) * 2 * Math.PI), R0);
      for (let i = 0; i < FIT_PTS.length; i++) {
        const q = app(R, FIT_PTS[i]);
        const th = Math.acos(Math.max(-1, Math.min(1, q[2]))), g = Math.exp(-(((th - BAND.at) / BAND.sd) ** 2) / 2);
        if (g < 0.01) continue;
        const l = Math.hypot(q[0], q[1]) || 1;
        fx -= (g * q[0]) / l; fy -= (g * q[1]) / l; // early separation on the seams' side: pushed the other way
      }
    }
    const n = PHASES * FIT_PTS.length;
    return [fx / n, fy / n];
  }
  // Inches per unit of push, for a spin efficiency: the largest push any orientation makes is 4" on a ball spinning
  // fully efficiently, rising to 6" on pure gyro. (With gyro the seams sit in the same place each turn instead of
  // averaging out, so the raw push grows several times over; real seam effects on gyro pitches run a few inches more
  // than on fastballs, not several times as much.) Kept for each 5% of efficiency; the spin direction doesn't change it.
  const SSW_K = new Map();
  const sswK = (effPct) => {
    const e = Math.round(Math.max(0, Math.min(100, effPct != null ? effPct : 100)) / 5) * 5;
    if (!SSW_K.has(e)) {
      const w = spinAxis(0, e), N = 400;
      let mx = 0;
      for (let i = 0; i < N; i++) { const z = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - z * z), t = i * 2.399963; const f = sswRaw([r * Math.cos(t), r * Math.sin(t), z], w); mx = Math.max(mx, Math.hypot(f[0], f[1])); }
      SSW_K.set(e, (4 + 2 * (1 - e / 100)) / (mx || 1));
    }
    return SSW_K.get(e);
  };
  // the seams' push on a pitch with this spin direction and efficiency, as break in the pitcher's view (inches)
  function sswBreak(uBody, tiltMin, effPct) {
    const f = sswRaw(uBody, spinAxis(tiltMin, effPct)), k = sswK(effPct);
    return { hb: -f[0] * k, ivb: f[1] * k }; // the catcher's right is the pitcher's left
  }
  // what turning the ball in the hand from uFrom to uTo would do to the break, the spin kept as it is
  function predictChange(uFrom, uTo, tiltMin, effPct) {
    const a = sswBreak(uFrom, tiltMin, effPct), b = sswBreak(uTo, tiltMin, effPct);
    return { hb: b.hb - a.hb, ivb: b.ivb - a.ivb };
  }

  // ---- drawing: the map and the movement plot, as SVG text (the page and the printed sheet use the same) -----------
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // the heat under the map: grade(u) → 20..80 on a lon/lat grid, painted to a picture (null without a grade)
  // (async: a row at a time, so the page keeps moving; `alive()` false stops it)
  async function heatGrid(gradeOf, step = 8, alive = () => true) {
    const nx = Math.round(360 / step) + 1, ny = Math.round(180 / step) + 1, g = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) { const v = gradeOf(fromMap(-180 + i * step, -90 + j * step)); g[j * nx + i] = v == null ? NaN : v; }
      await new Promise((r) => setTimeout(r, 0));
      if (!alive()) return null;
    }
    return { step, nx, ny, g };
  }
  const GRADE_STOPS = [[20, [192, 57, 43]], [35, [231, 140, 120]], [50, [246, 243, 236]], [65, [130, 196, 150]], [80, [27, 122, 72]]];
  function gradeRgb(v) {
    const x = Math.max(20, Math.min(80, v));
    for (let k = 1; k < GRADE_STOPS.length; k++) {
      const [a, ca] = GRADE_STOPS[k - 1], [b, cb] = GRADE_STOPS[k];
      if (x <= b) { const f = (x - a) / (b - a); return ca.map((c, i) => Math.round(c + (cb[i] - c) * f)); }
    }
    return GRADE_STOPS[GRADE_STOPS.length - 1][1];
  }
  function heatPicture(grid, W, H) {
    if (!grid || typeof document === "undefined") return null;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d"), img = g.createImageData(W, H), d = img.data;
    const at = (lon, lat) => {
      const fi = (lon + 180) / grid.step, fj = (lat + 90) / grid.step, i = Math.min(grid.nx - 2, Math.floor(fi)), j = Math.min(grid.ny - 2, Math.floor(fj)), a = fi - i, b = fj - j;
      const v = (x, y) => grid.g[y * grid.nx + x];
      const v00 = v(i, j), v10 = v(i + 1, j), v01 = v(i, j + 1), v11 = v(i + 1, j + 1);
      if ([v00, v10, v01, v11].some(Number.isNaN)) return NaN;
      return (v00 * (1 - a) + v10 * a) * (1 - b) + (v01 * (1 - a) + v11 * a) * b;
    };
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      const m = unhammer((px + 0.5) / W * 2 - 1, 1 - ((py + 0.5) / H) * 2);
      if (!m) continue;
      const v = at(m.lon, m.lat);
      if (Number.isNaN(v)) continue;
      const c = gradeRgb(v), o = (py * W + px) * 4;
      d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return cv.toDataURL("image/png");
  }
  // The map: W wide (its height half that), the seam, a grid, and points: [{ u, kind: "season" | "recent" | "goal" |
  // "now", label }], each drawn at all four of its copies
  function mapSvg({ W = 520, heat = null, points = [], labels = true } = {}) {
    const H = W / 2, pad = labels ? 18 : 2, X = (x) => pad + ((x + 1) / 2) * (W - 2 * pad), Y = (y) => pad / 2 + ((1 - y) / 2) * (H - pad);
    const P = (lon, lat) => { const [x, y] = hammer(lon, lat); return [X(x), Y(y)]; };
    const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H + (labels ? 16 : 0)}" class="sl-map" font-family="inherit">`];
    // the outline
    const rim = [];
    for (let a = -90; a <= 90; a += 3) rim.push(P(180, a));
    for (let a = 90; a >= -90; a -= 3) rim.push(P(-180, a));
    const rimD = `M${rim.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L")}Z`;
    out.push(`<defs><clipPath id="sl-clip"><path d="${rimD}"/></clipPath></defs>`);
    out.push(`<path d="${rimD}" fill="#eef1f5"/>`);
    if (heat) out.push(`<image href="${heat}" x="${X(-1)}" y="${Y(1)}" width="${X(1) - X(-1)}" height="${Y(-1) - Y(1)}" preserveAspectRatio="none" clip-path="url(#sl-clip)"/>`);
    // the graticule
    const grid = [];
    for (let lon = -120; lon <= 120; lon += 60) { const ps = []; for (let a = -90; a <= 90; a += 5) ps.push(P(lon, a)); grid.push(`M${ps.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L")}`); }
    for (let lat = -60; lat <= 60; lat += 30) { const ps = []; for (let a = -180; a <= 180; a += 5) ps.push(P(a, lat)); grid.push(`M${ps.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L")}`); }
    out.push(`<path d="${grid.join("")}" fill="none" stroke="rgba(30,42,58,0.18)" stroke-width="0.8"/>`);
    // the seam, broken where it wraps round the map's edge
    const segs = [];
    let cur = [], last = null;
    DRAW_PTS.concat([DRAW_PTS[0]]).forEach((p) => {
      const m = toMap(p);
      if (last && Math.abs(m.lon - last.lon) > 90) { if (cur.length > 1) segs.push(cur); cur = []; }
      cur.push(P(m.lon, m.lat)); last = m;
    });
    if (cur.length > 1) segs.push(cur);
    const seamD = segs.map((s) => `M${s.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L")}`).join("");
    out.push(`<path d="${seamD}" fill="none" stroke="#fff" stroke-width="4.2" stroke-linejoin="round" opacity="0.85"/>`);
    out.push(`<path d="${seamD}" fill="none" stroke="#b3202c" stroke-width="1.6" stroke-dasharray="1.6 2.2" stroke-linejoin="round"/>`);
    out.push(`<path d="${rimD}" fill="none" stroke="rgba(30,42,58,0.45)" stroke-width="1"/>`);
    // the points
    const STYLE = { season: { r: 3, fill: "#9db8d6", stroke: "none" }, recent: { r: 3.6, fill: "#13315c", stroke: "#fff" }, now: { r: 5.5, fill: "#13315c", stroke: "#fff" } };
    const order = { season: 0, recent: 1, now: 2, goal: 3 };
    points.slice().sort((a, b) => (order[a.kind] || 0) - (order[b.kind] || 0)).forEach((pt) => {
      if (!pt.u) return;
      copies(pt.u).forEach((c, i) => {
        const m = toMap(c), [x, y] = P(m.lon, m.lat);
        if (pt.kind === "goal") out.push(`<path d="M${x},${y - 7}L${x + 6},${y}L${x},${y + 7}L${x - 6},${y}Z" fill="#d7263d" stroke="#fff" stroke-width="1.5"><title>${esc(pt.label || "Goal")}</title></path>`);
        else { const s = STYLE[pt.kind] || STYLE.season; out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${s.r}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.2"${i ? ' opacity="0.9"' : ""}>${pt.label ? `<title>${esc(pt.label)}</title>` : ""}</circle>`); }
      });
    });
    if (labels) {
      [-180, -120, -60, 0, 60, 120, 180].forEach((lon) => { const [x] = P(lon, 0); out.push(`<text x="${x.toFixed(1)}" y="${H + 12}" font-size="10" text-anchor="middle" fill="#5b6b7f">${lon}°</text>`); });
      [-60, 60].forEach((lat) => { const [x, y] = P(150, lat); out.push(`<text x="${(x + 26).toFixed(1)}" y="${(y + 3).toFixed(1)}" font-size="10" fill="#5b6b7f">${lat}°</text>`); });
    }
    out.push("</svg>");
    return out.join("");
  }
  // the orientation under a click on the map (fx, fy: fractions of the drawn map's width and height), or null off it
  function mapPick(fx, fy, W = 520, labels = true) {
    const H = W / 2, pad = labels ? 18 : 2, sx = fx * W, sy = fy * (H + (labels ? 16 : 0));
    const m = unhammer(((sx - pad) / (W - 2 * pad)) * 2 - 1, 1 - ((sy - pad / 2) / (H - pad)) * 2);
    return m ? fromMap(m.lon, m.lat) : null;
  }
  // movement: break in the pitcher's view. pts: [{ hb, ivb, kind: "season" | "recent" }], goal: { hb, ivb }
  function moveSvg({ W = 300, pts = [], goal = null, now = null } = {}) {
    const vals = [...pts.flatMap((p) => [p.hb, p.ivb]), ...(goal ? [goal.hb, goal.ivb] : [])].filter((v) => v != null).map(Math.abs);
    const R = Math.max(25, Math.ceil(Math.max(0, ...vals) / 5) * 5);
    const pad = 34, S = W - 2 * pad, X = (v) => pad + ((v + R) / (2 * R)) * S, Y = (v) => pad / 2 + ((R - v) / (2 * R)) * S;
    const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${S + pad + 12}" class="sl-move" font-family="inherit">`];
    out.push(`<rect x="${X(-R)}" y="${Y(R)}" width="${S}" height="${S}" fill="#f6f8fb" stroke="rgba(30,42,58,0.15)"/>`);
    for (let t = -R; t <= R; t += 5) {
      const z = t === 0;
      out.push(`<line x1="${X(t)}" x2="${X(t)}" y1="${Y(R)}" y2="${Y(-R)}" stroke="rgba(30,42,58,${z ? 0.35 : 0.08})"/><line x1="${X(-R)}" x2="${X(R)}" y1="${Y(t)}" y2="${Y(t)}" stroke="rgba(30,42,58,${z ? 0.35 : 0.08})"/>`);
      if (t % 10 === 0 || R <= 25) { out.push(`<text x="${X(t)}" y="${Y(-R) + 12}" font-size="9" text-anchor="middle" fill="#5b6b7f">${t}</text><text x="${X(-R) - 4}" y="${Y(t) + 3}" font-size="9" text-anchor="end" fill="#5b6b7f">${t}</text>`); }
    }
    out.push(`<text x="${X(0)}" y="${Y(-R) + 25}" font-size="10" text-anchor="middle" fill="#5b6b7f">HB (in) · pitcher's view</text>`);
    out.push(`<text x="10" y="${Y(0)}" font-size="10" text-anchor="middle" fill="#5b6b7f" transform="rotate(-90 10 ${Y(0)})">IVB (in)</text>`);
    pts.filter((p) => p.kind !== "recent").forEach((p) => out.push(`<circle cx="${X(p.hb).toFixed(1)}" cy="${Y(p.ivb).toFixed(1)}" r="2.6" fill="#9db8d6" opacity="0.7"/>`));
    pts.filter((p) => p.kind === "recent").forEach((p) => out.push(`<circle cx="${X(p.hb).toFixed(1)}" cy="${Y(p.ivb).toFixed(1)}" r="3" fill="#13315c" opacity="0.85"/>`));
    if (now && goal) out.push(`<line x1="${X(now.hb)}" y1="${Y(now.ivb)}" x2="${X(goal.hb)}" y2="${Y(goal.ivb)}" stroke="#d7263d" stroke-width="1.5" stroke-dasharray="3 2"/>`);
    if (now) out.push(`<circle cx="${X(now.hb)}" cy="${Y(now.ivb)}" r="5" fill="#13315c" stroke="#fff" stroke-width="1.5"/>`);
    if (goal) { const x = X(goal.hb), y = Y(goal.ivb); out.push(`<path d="M${x},${y - 7}L${x + 6},${y}L${x},${y + 7}L${x - 6},${y}Z" fill="#d7263d" stroke="#fff" stroke-width="1.5"/>`); }
    out.push("</svg>");
    return out.join("");
  }
  // a small trend line: values (null for none) over the days
  function sparkSvg(vals, W = 74, H = 20) {
    const xs = vals.map((v, i) => [i, v]).filter(([, v]) => v != null && Number.isFinite(v));
    if (xs.length < 2) return "";
    const lo = Math.min(...xs.map((p) => p[1])), hi = Math.max(...xs.map((p) => p[1])), span = hi - lo || 1, n = vals.length - 1 || 1;
    const pts = xs.map(([i, v]) => `${((i / n) * (W - 4) + 2).toFixed(1)},${(H - 3 - ((v - lo) / span) * (H - 6)).toFixed(1)}`);
    const lastP = pts[pts.length - 1].split(",");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><polyline points="${pts.join(" ")}" fill="none" stroke="#2f6aa3" stroke-width="1.2"/><circle cx="${lastP[0]}" cy="${lastP[1]}" r="1.8" fill="#13315c"/></svg>`;
  }

  // ---- reading the seams from a clip -----------------------------------------------------------------------------------
  const G = 96, GR = 44; // the ball, resampled: G x G pixels, the ball GR pixels across its radius in the middle
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // seeded random, so a clip reads the same every time
  const rng = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let QGRID = null; // rotations spread evenly over every way a ball can sit (Shoemake's uniform quaternions)
  const quatM = (x, y, z, w) => [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
  function qgrid() {
    if (QGRID) return QGRID;
    const r = rng(12345), out = [];
    for (let i = 0; i < 3500; i++) {
      const u1 = r(), u2 = r(), u3 = r(), a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
      out.push(quatM(a * Math.sin(2 * Math.PI * u2), a * Math.cos(2 * Math.PI * u2), b * Math.sin(2 * Math.PI * u3), b * Math.cos(2 * Math.PI * u3)));
    }
    QGRID = out;
    return out;
  }
  // the seams in a resampled ball (Float32 G x G of brightness 0..255, NaN outside the ball): how much darker each
  // pixel is than the leather around it, smoothed so a curve near a seam still finds it
  function boxBlur(src, r) {
    const tmp = new Float32Array(G * G), out = new Float32Array(G * G), cnt = new Float32Array(G * G), tc = new Float32Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      let s = 0, n = 0;
      for (let k = -r; k <= r; k++) { const xx = x + k; if (xx < 0 || xx >= G) continue; const v = src[y * G + xx]; if (!Number.isNaN(v)) { s += v; n++; } }
      tmp[y * G + x] = s; tc[y * G + x] = n;
    }
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      let s = 0, n = 0;
      for (let k = -r; k <= r; k++) { const yy = y + k; if (yy < 0 || yy >= G) continue; s += tmp[yy * G + x]; n += tc[yy * G + x]; }
      out[y * G + x] = n ? s / n : NaN; cnt[y * G + x] = n;
    }
    return out;
  }
  function evidence(ball) {
    const bg = boxBlur(ball, 6), e = new Float32Array(G * G), vals = [];
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const i = y * G + x, dx = (x + 0.5 - G / 2) / GR, dy = (y + 0.5 - G / 2) / GR;
      if (dx * dx + dy * dy > 0.86 || Number.isNaN(ball[i])) { e[i] = 0; continue; }
      const v = Math.max(0, (bg[i] - ball[i]) / (bg[i] + 8));
      e[i] = v; vals.push(v);
    }
    vals.sort((a, b) => a - b);
    const top = vals[Math.floor(vals.length * 0.96)] || 1;
    for (let i = 0; i < e.length; i++) e[i] = Math.min(1, e[i] / (top || 1));
    let b = boxBlur(e, 2);
    b = boxBlur(Array.from(b).map((v) => (Number.isNaN(v) ? 0 : v)), 1);
    const out = new Float32Array(G * G);
    for (let i = 0; i < out.length; i++) out[i] = Number.isNaN(b[i]) ? 0 : b[i];
    return out;
  }
  // how well the seam turned by R (ball → camera: x right, y up, z toward the camera) lies on the dark lines
  function fitScore(E, R) {
    let s = 0, w = 0;
    for (let i = 0; i < FIT_PTS.length; i++) {
      const p = FIT_PTS[i], qz = R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2];
      if (qz < 0.25) continue;
      const qx = R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], qy = R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2];
      const fx = G / 2 + qx * GR - 0.5, fy = G / 2 - qy * GR - 0.5, ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy;
      if (ix < 0 || iy < 0 || ix >= G - 1 || iy >= G - 1) continue;
      const k = iy * G + ix, v = (E[k] * (1 - ax) + E[k + 1] * ax) * (1 - ay) + (E[k + G] * (1 - ax) + E[k + G + 1] * ax) * ay;
      s += v * qz; w += qz;
    }
    return w > 6 ? s / w : 0;
  }
  const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  function climb(R, score, steps = [8, 4, 2, 1]) {
    let cur = R, best = score(R);
    steps.forEach((d) => {
      for (let guard = 0, better = true; better && guard < 25; guard++) {
        better = false;
        for (const ax of AXES) for (const sg of [1, -1]) {
          const C = mulM(rotM(ax, sg * d * DEG), cur), s = score(C);
          if (s > best + 1e-9) { best = s; cur = C; better = true; }
        }
      }
    });
    return { R: cur, s: best };
  }
  const symDist = (R1, R2) => Math.min(...SYM.map((S) => angleOfM(mulM(trM(R1), mulM(R2, S)))));
  // one frame: its baseline (random orientations) and its best few orientations
  function frameFit(E) {
    const r = rng(777), base = [];
    for (let i = 0; i < 200; i++) { const u1 = r(), u2 = r(), u3 = r(), a = Math.sqrt(1 - u1), b = Math.sqrt(u1); base.push(fitScore(E, quatM(a * Math.sin(2 * Math.PI * u2), a * Math.cos(2 * Math.PI * u2), b * Math.sin(2 * Math.PI * u3), b * Math.cos(2 * Math.PI * u3)))); }
    const mean = base.reduce((s, v) => s + v, 0) / base.length, sd = Math.sqrt(base.reduce((s, v) => s + (v - mean) ** 2, 0) / base.length) || 1e-6;
    const scored = qgrid().map((R) => ({ R, s: fitScore(E, R) })).sort((a, b) => b.s - a.s).slice(0, 30);
    const refined = scored.map((c) => climb(c.R, (R) => fitScore(E, R), [6, 3, 1.5])).sort((a, b) => b.s - a.s);
    const cands = [];
    refined.forEach((c) => { if (cands.length < 6 && cands.every((d) => symDist(d.R, c.R) > 14 * DEG)) cands.push(c); });
    return { E, mean, sd, cands, z: (s) => (s - mean) / sd };
  }
  // every frame turned by one steady spin: R_t = rot(w, a·t)·R0
  const at = (h, t) => mulM(rotM(h.w, h.a * t), h.R0);
  function spinFit(frames) {
    const total = (h) => frames.reduce((s, f) => s + Math.min(6, f.fit.z(fitScore(f.fit.E, at(h, f.t)))), 0);
    const hyps = [];
    for (let i = 0; i + 1 < frames.length; i++) for (let j = i + 1; j < Math.min(frames.length, i + 3); j++) {
      const A = frames[i], B = frames[j], dt = B.t - A.t;
      if (dt <= 0) continue;
      A.fit.cands.slice(0, 4).forEach((ca) => B.fit.cands.slice(0, 4).forEach((cb) => SYM.forEach((S) => {
        const { axis, angle } = axisAngle(mulM(mulM(cb.R, S), trM(ca.R)));
        if (angle < 1 * DEG) return;
        const a = angle / dt;
        if (a > 100 * DEG) return; // faster than a frame can show
        hyps.push({ w: axis, a, R0: mulM(rotM(axis, -a * A.t), ca.R) });
      })));
    }
    if (!hyps.length) return null;
    hyps.forEach((h) => { h.s = total(h); });
    hyps.sort((x, y) => y.s - x.s);
    // the best few, polished: the start, the axis and the rate in turn
    const polish = (h0) => {
      let h = { ...h0 }, best = h0.s;
      [4, 2, 1, 0.5].forEach((d) => {
        for (let guard = 0, better = true; better && guard < 20; guard++) {
          better = false;
          const tries = [];
          AXES.forEach((ax) => [1, -1].forEach((sg) => {
            tries.push({ ...h, R0: mulM(rotM(ax, sg * d * DEG), h.R0) });
            tries.push({ ...h, w: unit(app(rotM(ax, sg * d * DEG), h.w)) });
          }));
          [1, -1].forEach((sg) => tries.push({ ...h, a: Math.max(0.2 * DEG, h.a + sg * d * 0.25 * DEG) }));
          tries.forEach((c) => { const s = total(c); if (s > best + 1e-9) { best = s; h = c; better = true; } });
        }
      });
      return { ...h, s: best };
    };
    const top = [];
    hyps.forEach((h) => { if (top.length < 5 && top.every((t) => symDist(t.R0, h.R0) > 10 * DEG || Math.acos(Math.min(1, Math.abs(dot(t.w, h.w)))) > 10 * DEG)) top.push(h); });
    const best = top.map(polish).sort((x, y) => y.s - x.s)[0];
    const zs = frames.map((f) => f.fit.z(fitScore(f.fit.E, at(best, f.t))));
    return { ...best, zs };
  }

  // the clip: its frames, small, to find the ball (the round, bright thing that moves)
  async function openVideo(url) {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.crossOrigin = "anonymous";
    v.setAttribute("muted", ""); v.setAttribute("playsinline", "");
    v.style.cssText = "position:fixed;left:-10000px;top:0;width:4px;height:4px;opacity:0;pointer-events:none";
    document.body.append(v);
    v.src = url;
    await new Promise((ok, bad) => {
      const timer = setTimeout(() => bad(new Error("The video took too long to open.")), 45000);
      v.addEventListener("loadeddata", () => { clearTimeout(timer); ok(); }, { once: true });
      v.addEventListener("error", () => { clearTimeout(timer); bad(new Error("The video wouldn't open in this browser.")); }, { once: true });
    });
    return v;
  }
  const seek = (v, t) => new Promise((ok) => {
    const done = () => { clearTimeout(timer); ok(); };
    const timer = setTimeout(done, 3000);
    v.addEventListener("seeked", done, { once: true });
    v.currentTime = t;
  });
  const lumOf = (d, n) => { const L = new Float32Array(n); for (let i = 0; i < n; i++) { const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], red = Math.max(0, r - (g + b) / 2); L[i] = (r + g + b) / 3 - 0.6 * red; } return L; };
  function blobs(L, bg, W, H, thr) {
    const lab = new Int32Array(W * H), out = [], stack = new Int32Array(W * H);
    let id = 0;
    for (let i = 0; i < W * H; i++) {
      if (lab[i] || Math.abs(L[i] - bg[i]) < thr) continue;
      id++;
      let sp = 0, area = 0, sx = 0, sy = 0, x0 = W, x1 = 0, y0 = H, y1 = 0, lum = 0;
      stack[sp++] = i; lab[i] = id;
      while (sp) {
        const k = stack[--sp], x = k % W, y = (k / W) | 0;
        area++; sx += x; sy += y; lum += L[k];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        const nb = [x > 0 ? k - 1 : -1, x < W - 1 ? k + 1 : -1, y > 0 ? k - W : -1, y < H - 1 ? k + W : -1];
        for (const n of nb) if (n >= 0 && !lab[n] && Math.abs(L[n] - bg[n]) >= thr) { lab[n] = id; stack[sp++] = n; }
      }
      if (area < 8) continue;
      const w = x1 - x0 + 1, h = y1 - y0 + 1, d = Math.max(w, h);
      out.push({ x: sx / area, y: sy / area, r: d / 2, area, aspect: Math.min(w, h) / d, fill: area / (Math.PI * (d / 2) ** 2), lum: lum / area });
    }
    return out;
  }
  // the ball, found in each small frame and followed: [{ t, x, y, r }] in small-frame pixels
  function track(frames, W, H, mark) {
    const n = frames.length, pick = Math.max(1, Math.floor(n / 41)), bg = new Float32Array(W * H), col = [];
    for (let i = 0; i < W * H; i++) { col.length = 0; for (let f = 0; f < n; f += pick) col.push(frames[f].L[i]); col.sort((a, b) => a - b); bg[i] = col[col.length >> 1]; }
    // ball-shaped things that aren't in the background; nothing wider than ~30% of the picture (a body, a shirt)
    const cands = frames.map((f) => blobs(f.L, bg, W, H, 24).filter((b) => b.aspect > 0.62 && b.fill > 0.5 && b.r >= 2 && b.r < W * 0.15).map((b) => ({ ...b, q: b.aspect * b.fill * Math.sqrt(b.area) * (0.4 + b.lum / 255) })));
    const followFrom = (seed) => {
      const path = [{ i: seed.i, ...seed.b }];
      const follow = (dir) => {
        let prev = seed.b, vel = null, miss = 0;
        for (let i = seed.i + dir; i >= 0 && i < n && miss < 3; i += dir) {
          const guess = vel ? { x: prev.x + vel.x * (miss + 1), y: prev.y + vel.y * (miss + 1) } : prev;
          const reach = Math.max(prev.r * 3, 6) + (vel ? Math.hypot(vel.x, vel.y) : prev.r * 4);
          const ok = cands[i].filter((b) => Math.hypot(b.x - guess.x, b.y - guess.y) < reach && b.r > prev.r * 0.6 && b.r < prev.r * 1.5);
          if (!ok.length) { miss++; continue; }
          const b = ok.reduce((m, c) => (c.q - Math.hypot(c.x - guess.x, c.y - guess.y) * 0.3 > m.q - Math.hypot(m.x - guess.x, m.y - guess.y) * 0.3 ? c : m));
          vel = { x: (b.x - prev.x) / (miss + 1), y: (b.y - prev.y) / (miss + 1) };
          prev = b; miss = 0;
          path.push({ i, ...b });
        }
      };
      follow(1); follow(-1);
      return path.sort((a, b) => a.i - b.i);
    };
    // A ball in flight moves across the picture or, filmed from behind the mound or the plate, shrinks or grows as it
    // flies: something that stays put at one size (a light on the wall, a logo) is not the ball.
    const moves = (path) => {
      const rs = path.map((p) => p.r), rMean = rs.reduce((s, r) => s + r, 0) / rs.length;
      const travel = Math.max(...path.map((p) => Math.hypot(p.x - path[0].x, p.y - path[0].y)));
      return travel + (Math.max(...rs) - Math.min(...rs)) >= 0.8 * rMean;
    };
    // where to start: with the spin clock on the ball, the clearest ball near it; otherwise each of the clearest
    // ball-like things in turn, keeping the one that is followed furthest and moves like a pitch
    if (mark) {
      let seed = null;
      cands.forEach((cs, i) => cs.forEach((b) => {
        const d = Math.hypot(b.x - mark.x * W, b.y - mark.y * H);
        if (d > Math.max(3 * mark.r * W, 12) || b.r < 0.45 * mark.r * W || b.r > 1.8 * mark.r * W) return;
        if (!seed || b.q > seed.b.q) seed = { i, b };
      }));
      return seed ? followFrom(seed).map((p) => ({ t: frames[p.i].t, x: p.x, y: p.y, r: p.r })) : [];
    }
    const seeds = [];
    cands.forEach((cs, i) => cs.forEach((b) => seeds.push({ i, b })));
    seeds.sort((a, b) => b.b.q - a.b.q);
    let best = null, tried = 0;
    const used = new Set();
    for (const s of seeds) {
      if (tried >= 24) break;
      if (used.has(`${s.i}|${Math.round(s.b.x)}|${Math.round(s.b.y)}`)) continue; // already on a path tried
      tried++;
      const path = followFrom(s);
      path.forEach((p) => used.add(`${p.i}|${Math.round(p.x)}|${Math.round(p.y)}`));
      if (path.length < 4 || !moves(path)) continue;
      const score = path.reduce((sum, p) => sum + p.q, 0);
      if (!best || score > best.score) best = { path, score };
    }
    return best ? best.path.map((p) => ({ t: frames[p.i].t, x: p.x, y: p.y, r: p.r })) : [];
  }
  // the ball's circle, made exact in a close crop (CW x CW, the ball about CW/2.6 across its radius): the ring where
  // the brightness changes most from inside to out
  function refineCircle(L, CW, guess) {
    const pix = (x, y) => { const ix = Math.max(0, Math.min(CW - 2, x | 0)), iy = Math.max(0, Math.min(CW - 2, y | 0)), ax = x - ix, ay = y - iy, k = iy * CW + ix; return (L[k] * (1 - ax) + L[k + 1] * ax) * (1 - ay) + (L[k + CW] * (1 - ax) + L[k + CW + 1] * ax) * ay; };
    let best = { s: -1, ...guess };
    for (let dy = -6; dy <= 6; dy += 1) for (let dx = -6; dx <= 6; dx += 1) for (let f = 0.8; f <= 1.21; f += 0.025) {
      const cx = guess.x + dx, cy = guess.y + dy, r = guess.r * f;
      let s = 0;
      for (let k = 0; k < 48; k++) { const a = (k / 48) * 2 * Math.PI, c = Math.cos(a), sn = Math.sin(a); s += Math.abs(pix(cx + (r - 2) * c, cy + (r - 2) * sn) - pix(cx + (r + 2) * c, cy + (r + 2) * sn)); }
      s /= 48;
      if (s > best.s) best = { s, x: cx, y: cy, r };
    }
    return best;
  }
  // the ball from a crop, resampled to G x G
  function resample(L, CW, c) {
    const out = new Float32Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const dx = (x + 0.5 - G / 2) / GR, dy = (y + 0.5 - G / 2) / GR;
      if (dx * dx + dy * dy > 1) { out[y * G + x] = NaN; continue; }
      const sx = c.x + dx * c.r, sy = c.y + dy * c.r, ix = Math.max(0, Math.min(CW - 2, sx | 0)), iy = Math.max(0, Math.min(CW - 2, sy | 0)), ax = sx - ix, ay = sy - iy, k = iy * CW + ix;
      out[y * G + x] = (L[k] * (1 - ax) + L[k + 1] * ax) * (1 - ay) + (L[k + CW] * (1 - ax) + L[k + CW + 1] * ax) * ay;
    }
    return out;
  }
  // a picture of the resampled ball with the fitted seam drawn on it (for checking the read by eye)
  function overlayPicture(ball, R) {
    const cv = document.createElement("canvas");
    cv.width = G; cv.height = G;
    const g = cv.getContext("2d"), img = g.createImageData(G, G);
    for (let i = 0; i < G * G; i++) { const v = Number.isNaN(ball[i]) ? 20 : Math.max(0, Math.min(255, ball[i])); img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0);
    g.fillStyle = "rgba(255, 196, 0, 0.95)";
    DRAW_PTS.forEach((p) => { const q = app(R, p); if (q[2] < 0.05) return; g.fillRect(G / 2 + q[0] * GR - 0.6, G / 2 - q[1] * GR - 0.6, 1.3, 1.3); });
    return cv.toDataURL("image/png");
  }

  // Read the seams from a clip. url: a link the page can read frames from; start/end (seconds) its stretch of the
  // file; mark: the spin clock on the ball, if it's been put there ({ x, y, r } as fractions of the picture's width);
  // rpm: TrackMan's spin rate for the pitch, to work out the camera's frame rate as a check. Resolves to
  // { u (the axis in the ball's frame), degPerFrame, fps, frames, quality: "strong" | "fair" | "weak", z, pictures }
  // or throws with a reason a coach can act on.
  async function readClip({ url, start = 0, end = null, mark = null, rpm = null, onProgress = () => {}, debug = null }) {
    if (typeof document === "undefined") throw new Error("Reading seams needs a browser.");
    const v = await openVideo(url);
    try {
      const dur = Number.isFinite(v.duration) ? v.duration : 0, t0 = Math.max(0, start || 0), t1 = Math.min(dur || 1e9, end != null ? end : dur);
      if (!(t1 > t0)) throw new Error("This clip has no length to read.");
      const VW = v.videoWidth, VH = v.videoHeight, SW = 200, SH = Math.round((SW * VH) / VW);
      const small = document.createElement("canvas"); small.width = SW; small.height = SH;
      const sg = small.getContext("2d", { willReadFrequently: true });
      // pass 1: the whole stretch, small, every 1/30 s (fewer if it's long)
      const stepT = Math.max(1 / 30, (t1 - t0) / 240), frames = [];
      for (let t = t0, k = 0; t <= t1 + 1e-6; t += stepT, k++) {
        await seek(v, Math.min(t, Math.max(t0, dur - 0.001)));
        sg.drawImage(v, 0, 0, SW, SH);
        let d;
        try { d = sg.getImageData(0, 0, SW, SH).data; } catch (e) { throw new Error("The browser won't let this page read the video's frames (it's stored somewhere that doesn't allow it)."); }
        frames.push({ t, L: lumOf(d, SW * SH) });
        if (k % 8 === 0) onProgress(`Finding the ball… ${Math.round(((t - t0) / (t1 - t0)) * 100)}%`, 0.3 * ((t - t0) / (t1 - t0)));
      }
      const path = track(frames, SW, SH, mark);
      if (debug) Object.assign(debug, { pass1: frames.length, path: path.map((p) => [Math.round(p.t * 1000) / 1000, Math.round(p.x), Math.round(p.y), Math.round(p.r * 10) / 10]) });
      if (path.length < 4) throw new Error("Couldn't follow the ball through this clip. Reading seams needs an Edgertronic ball release / grip clip, zoomed and focused on his hand and the ball at release: a wide bullpen video shows the ball far too small. With a close-up, putting the spin clock on the ball (click it in the video above) helps find it.");
      const scale = VW / SW, rFull = path.reduce((s, p) => s + p.r, 0) / path.length * scale;
      if (rFull < 14) throw new Error(`The ball is only about ${Math.round(rFull * 2)} pixels across in this clip: too small to see its seams. Zoom the camera in on the release.`);
      // pass 2: full resolution, every distinct frame where the ball is in the air (up to 40)
      const ta = path[0].t, tb = path[path.length - 1].t;
      const posAt = (t) => { let k = 0; while (k < path.length - 2 && path[k + 1].t < t) k++; const a = path[k], b = path[k + 1], f = Math.max(0, Math.min(1, (t - a.t) / ((b.t - a.t) || 1))); return { x: (a.x + (b.x - a.x) * f) * scale, y: (a.y + (b.y - a.y) * f) * scale, r: (a.r + (b.r - a.r) * f) * scale }; };
      const CW = 128, crop = document.createElement("canvas"); crop.width = CW; crop.height = CW;
      const cg = crop.getContext("2d", { willReadFrequently: true });
      const got = [];
      let lastSig = null, idx = -1;
      const step2 = 1 / 60;
      for (let t = ta; t <= tb + 1e-6 && got.length < 40; t += step2) {
        await seek(v, t);
        // the same picture as the last one (a file slower than 60 a second): not a new frame
        sg.drawImage(v, 0, 0, SW, SH);
        const sd = sg.getImageData(0, 0, SW, SH).data;
        let sig = 0; for (let i = 0; i < sd.length; i += 7) sig = (sig * 31 + sd[i]) % 1000000007;
        if (sig === lastSig) continue;
        lastSig = sig; idx++;
        const p = posAt(v.currentTime), half = p.r * 1.3;
        cg.clearRect(0, 0, CW, CW);
        cg.drawImage(v, p.x - half, p.y - half, 2 * half, 2 * half, 0, 0, CW, CW);
        const d = cg.getImageData(0, 0, CW, CW).data;
        const L = lumOf(d, CW * CW), c = refineCircle(L, CW, { x: CW / 2, y: CW / 2, r: CW / 2.6 });
        if (debug) (debug.circles = debug.circles || []).push([idx, Math.round(c.s * 10) / 10, Math.round(c.r)]);
        if (c.s < 6) continue; // no clear edge: the ball's behind something or blurred
        got.push({ t: idx, ball: resample(L, CW, c) });
        onProgress(`Reading the seams… frame ${got.length}`, 0.3 + 0.3 * Math.min(1, got.length / 30));
      }
      if (got.length < 4) throw new Error("Too few clear frames of the ball in the air to read the seams.");
      // each frame's seams, and its best fits
      const fits = [];
      for (let i = 0; i < got.length; i++) {
        const fit = frameFit(evidence(got[i].ball));
        fits.push({ t: got[i].t, ball: got[i].ball, fit });
        onProgress(`Fitting the seams… ${i + 1} of ${got.length}`, 0.6 + (0.3 * (i + 1)) / got.length);
        await sleep(0);
      }
      // the frames that show seams at all (a ball with none showing tells nothing)
      const usable = fits.filter((f) => f.fit.cands.length && f.fit.z(f.fit.cands[0].s) > 1.5);
      if (usable.length < 4) throw new Error("The seams didn't show clearly enough in this clip (lighting, focus or the ball too small). Try another clip.");
      onProgress("Putting the frames together…", 0.92);
      await sleep(0);
      const spin = spinFit(usable);
      if (!spin) throw new Error("Couldn't find one steady spin through the frames. Try another clip.");
      const zMean = spin.zs.reduce((s, z) => s + z, 0) / spin.zs.length, good = spin.zs.filter((z) => z > 2).length / spin.zs.length;
      const quality = zMean >= 3.2 && good >= 0.7 && usable.length >= 8 ? "strong" : zMean >= 2.2 && good >= 0.5 ? "fair" : "weak";
      const u = unit(app(trM(spin.R0), spin.w));
      const degPerFrame = spin.a / DEG, fps = rpm ? Math.round((rpm * 6) / degPerFrame) : null;
      // A pitch turns several degrees a frame even at a few thousand frames a second (2,500 rpm at 2,000 fps is 7.5°).
      // Barely turning means the "seams" fitted are only the ball's blur and shading, the same in every frame.
      if (degPerFrame < 1) throw new Error("The ball looks the same in every frame, so its seams aren't showing: it's out of focus, too small or too far from the camera. Use a ball release / grip clip: from behind him, zoomed and focused on his hand and the ball at release.");
      const showIdx = [0, Math.floor(usable.length / 3), Math.floor((2 * usable.length) / 3), usable.length - 1];
      const pictures = [...new Set(showIdx)].map((i) => overlayPicture(usable[i].ball, at(spin, usable[i].t)));
      onProgress("Done", 1);
      return { u, w: spin.w, degPerFrame: Math.round(degPerFrame * 10) / 10, fps, frames: usable.length, quality, z: Math.round(zMean * 10) / 10, pictures };
    } finally {
      v.removeAttribute("src"); v.load(); v.remove();
    }
  }

  // ---- the grip: the seams under his fingers, in one frame of a ball release / grip clip -------------------------
  // src: a canvas (or video) holding the frame; circle: the ball's middle and radius there, in its pixels, as the coach
  // marked it. Resolves the circle made exact (the ring where the brightness changes most).
  function gripCircle(src, circle) {
    const CW = 160, half = circle.r * 1.3, crop = document.createElement("canvas");
    crop.width = CW; crop.height = CW;
    const cg = crop.getContext("2d", { willReadFrequently: true });
    cg.drawImage(src, circle.x - half, circle.y - half, 2 * half, 2 * half, 0, 0, CW, CW);
    const L = lumOf(cg.getImageData(0, 0, CW, CW).data, CW * CW);
    const c = refineCircle(L, CW, { x: CW / 2, y: CW / 2, r: CW / 2.6 }), k = (2 * half) / CW;
    return { x: circle.x - half + c.x * k, y: circle.y - half + c.y * k, r: c.r * k, edge: Math.round(c.s * 10) / 10 };
  }
  // The seam fitted to what shows between his fingers. dots: the finger pads ({ x, y } in ball radii from the middle, y
  // down). The hand is left out: round each pad, and anywhere on the ball much darker than the leather around it.
  // Resolves to { cands: [{ R, z }], covered (the share of the ball left out) }, the best first: R turns the ball's own
  // frame into the camera's (x right, y up, z toward the camera). With so much of the ball covered, several fits can
  // look alike: the coach picks, and turns it by eye until the seam sits on the stitches.
  async function gripFit({ src, circle, dots = [] }) {
    const CW = 160, half = circle.r * 1.3, crop = document.createElement("canvas");
    crop.width = CW; crop.height = CW;
    const cg = crop.getContext("2d", { willReadFrequently: true });
    cg.drawImage(src, circle.x - half, circle.y - half, 2 * half, 2 * half, 0, 0, CW, CW);
    const L = lumOf(cg.getImageData(0, 0, CW, CW).data, CW * CW);
    const ball = resample(L, CW, { x: CW / 2, y: CW / 2, r: CW / 2.6 });
    const sm = boxBlur(ball, 5), vals = [];
    for (let i = 0; i < G * G; i++) if (!Number.isNaN(ball[i])) vals.push(sm[i]);
    vals.sort((a, b) => a - b);
    const q = (f) => vals[Math.floor(vals.length * f)] || 0, thr = q(0.5) - Math.max(10, 0.8 * (q(0.75) - q(0.25)));
    const hand = new Uint8Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const i = y * G + x;
      if (Number.isNaN(ball[i])) continue;
      const px = (x + 0.5 - G / 2) / GR, py = (y + 0.5 - G / 2) / GR;
      if (sm[i] < thr || dots.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < 0.3 * 0.3)) hand[i] = 1;
    }
    const masked = new Float32Array(ball);
    let left = 0, all = 0;
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const i = y * G + x;
      if (Number.isNaN(ball[i])) continue;
      all++;
      let near = false;
      for (let dy = -3; dy <= 3 && !near; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < G && yy < G && hand[yy * G + xx]) { near = true; break; } }
      if (near) { masked[i] = NaN; left++; }
    }
    const covered = all ? left / all : 1;
    if (covered > 0.75) throw new Error("His hand covers almost all of the ball in this frame: pick a frame where some leather and stitches show between or around his fingers.");
    await sleep(0);
    const fit = frameFit(evidence(masked));
    if (!fit.cands.length) throw new Error("No seam showed between his fingers in this frame. Turn the ball by hand until the yellow seam sits on the stitches.");
    return { cands: fit.cands.map((d) => ({ R: d.R, z: Math.round(fit.z(d.s) * 10) / 10 })), covered: Math.round(covered * 100) / 100 };
  }

  // ---- for testing: a ball drawn turned by R (G x G brightness), with stitches, shading and noise ------------------
  function synthBall(R, noise = 8, seed = 1) {
    const r = rng(seed), out = new Float32Array(G * G), stitch = seamPoints(400);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const dx = (x + 0.5 - G / 2) / GR, dy = (y + 0.5 - G / 2) / GR, rr = dx * dx + dy * dy;
      out[y * G + x] = rr > 1 ? NaN : 215 + 30 * Math.sqrt(1 - rr) - 25 * dx + (r() - 0.5) * noise;
    }
    stitch.forEach((p) => {
      const q = app(R, p);
      if (q[2] < 0.05) return;
      const cx = G / 2 + q[0] * GR, cy = G / 2 - q[1] * GR;
      for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
        const ix = Math.round(cx + ox), iy = Math.round(cy + oy);
        if (ix < 0 || iy < 0 || ix >= G || iy >= G || Number.isNaN(out[iy * G + ix])) continue;
        const d = Math.hypot(ox, oy);
        if (d <= 1.6 * Math.max(0.4, q[2])) out[iy * G + ix] = Math.min(out[iy * G + ix], 120 + 60 * (1 - q[2]));
      }
    });
    return out;
  }

  root.SeamLab = {
    FOUR_SEAM, TWO_SEAM, copies, nearestCopy, gapDeg, meanAxis, slerp, toMap, fromMap, hammer, unhammer, spinAxis,
    sswBreak, predictChange, heatGrid, heatPicture, gradeRgb, mapSvg, mapPick, moveSvg, sparkSvg, readClip, unit, gripCircle, gripFit,
    _test: { synthBall, frameFit, spinFit, evidence, fitScore, rotM, mulM, app, trM, quatM, axisAngle, at, G, GR },
  };
})(typeof window !== "undefined" ? window : globalThis);
