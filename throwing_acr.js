// Throwing ACR: the throwing progression's maths and its read-only overview, in plain JS so both sides use the same:
// the dashboard (throwing_progression.js: the Throwing Program tab, and the throwing overview above the builder on the
// Programming tab) and the athlete app (athlete.js: Throwing plan, from their throwing program's card).
//   summary(progression, program, log)  -> { weeks, weights, start, loads, actualOf, dateOf, nowWeek }
//   overviewHtml(sum, opts)              -> the calendar, ACR by week, the ACR chart, the key and what ACR means
//   makePdf({ name, progression, program, log, cubs }) -> a jsPDF: the calendar and ACR, what ACR means, then the program
// A progression is the athlete record's `throwingProgression`: { weeks: [{ days: [{ level: "L"|"M"|"H"|"", text }] }],
// weights, start (Week 1's Sunday), programId (the throwing program built from it) }.
(function () {
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const LEVELS = {
    L: { name: "Low Intensity (L)", detail: "60-90ft, 50-60% RPE, 75% Max Velo", cls: "low" },
    M: { name: "Medium Intensity (M)", detail: "90-120ft, 60-75% RPE, 85% Max Velo", cls: "med" },
    H: { name: "High Intensity (H)", detail: "120+ft, 80-100% RPE, 90%+ Max Velo", cls: "high" },
  };
  const LEVEL_COLORS = { L: "#34a853", M: "#fbbc04", H: "#ea4335" };
  // what a day reads as: "L-2x25", just "M" when nothing is typed, "OFF" when it's off
  const label = (d) => (d && d.level ? `${d.level}${d.text ? `-${d.text}` : ""}` : "OFF");

  // ---- ACR (acute:chronic workload ratio) ---------------------------------------------------------
  // A day's throws come from what it says: "2x25" is 50, "1x20-25" is 22.5 (the middle of the range), "Pen 1x30"
  // is 30, a lone "40" is 40. Its load is throws x the intensity's weight. A week's ACR is its load (acute)
  // over the average weekly load of the four weeks ending with it (chronic), or of however many weeks exist so far.
  const DEFAULT_WEIGHTS = { L: 1, M: 2, H: 3 };
  const num = (s) => { const m = /^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/.exec(String(s).trim()); return m ? (m[2] ? (parseFloat(m[1]) + parseFloat(m[2])) / 2 : parseFloat(m[1])) : NaN; };
  function throwsOf(d) {
    if (!d || !d.level) return 0;
    const t = d.text || "";
    const sets = /(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*[x×]\s*(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)/i.exec(t);
    if (sets) return num(sets[1]) * num(sets[2]);
    const lone = /(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)/.exec(t);
    return lone ? num(lone[1]) : 0;
  }
  // `actualOf(week, day)` gives the throws the athlete logged for that day in their throwing program (the Throws boxes
  // in the app), or null: a day with throws logged counts what was actually done, any other day what was prescribed.
  // A day's intensity weight is the progression's either way.
  function dayThrows(d, wi, di, actualOf) {
    const a = actualOf ? actualOf(wi, di) : null;
    return a != null ? a : throwsOf(d);
  }
  function weekLoads(weeks, weights, actualOf) {
    const rows = weeks.map((w, wi) => {
      let throws = 0, load = 0, unknown = 0, logged = 0;
      w.days.forEach((d, di) => {
        const a = actualOf ? actualOf(wi, di) : null;
        const n = a != null ? a : throwsOf(d);
        if (a != null) logged += 1;
        else if (d.level && !n) unknown += 1; // a throwing day with no count typed in
        throws += n;
        load += n * (parseFloat(weights[d.level || "M"]) || 0);
      });
      return { throws, load, unknown, logged };
    });
    rows.forEach((r, i) => {
      const window4 = rows.slice(Math.max(0, i - 3), i + 1);
      const chronic = window4.reduce((t, x) => t + x.load, 0) / window4.length;
      r.chronic = chronic;
      r.acr = chronic > 0 ? r.load / chronic : null;
    });
    // Exponentially weighted ACR, worked day by day: each day's average is today's load x lambda plus yesterday's
    // average x (1 - lambda), with lambda = 2 / (N + 1), N = 7 days for acute and 28 for chronic. Recent days
    // count most and older ones fade out instead of dropping off a cliff. Both averages start at week 1's
    // average daily load (so the ratio starts at 1 rather than being thrown off by starting from zero), and each
    // week shows the ratio as it stands at the end of that week.
    const daily = [];
    weeks.forEach((w, wi) => w.days.forEach((d, di) => daily.push(dayThrows(d, wi, di, actualOf) * (parseFloat(weights[d.level || "M"]) || 0))));
    const lamA = 2 / 8, lamC = 2 / 29;
    let acute = rows.length ? rows[0].load / 7 : 0, chronicE = acute;
    daily.forEach((l, k) => {
      acute = l * lamA + (1 - lamA) * acute;
      chronicE = l * lamC + (1 - lamC) * chronicE;
      if (k % 7 === 6) rows[(k - 6) / 7].ewma = chronicE > 0 ? acute / chronicE : null;
    });
    return rows;
  }
  // under 0.8 is detraining, 0.8-1.3 is the target range, 1.3-1.5 is a caution, above 1.5 is a spike
  const acrClass = (v) => (v == null ? "none" : v > 1.5 ? "spike" : v > 1.3 ? "caution" : v >= 0.8 ? "good" : "under");
  const ACR_COLORS = { under: "#6ea8dc", good: "#34a853", caution: "#fbbc04", spike: "#ea4335", none: "#888" };
  const ACR_KEY = [["under", "Under 0.8: detraining"], ["good", "0.8 to 1.3: target"], ["caution", "1.3 to 1.5: caution"], ["spike", "Over 1.5: spike"]];
  const round = (v) => (Math.round(v * 10) / 10).toString();

  // ---- logged throws against the drills ------------------------------------------------------------------------
  // The drills that count toward a day's throws: those with a Throws box, outside warm-up / arm care and recovery.
  // A day's logged throws are measured against what those same drills prescribed (sets x reps), and the day counts
  // as its progression throws times that ratio: plyo and catch play done as written count as exactly "2x25" = 50,
  // 20% more than written counts as 60. A counted drill left blank on a logged day counts as done as written.
  const countedDrill = (e) => (e.extras || []).some((x) => /^throws$/i.test(`${x.label || ""}`.trim())) && !/warm|arm care|recover/i.test(e.section || "");
  const drillRx = (e) => { const g = ((e && e.groups) || [])[0] || {}; const sets = `${g.sets || ""}`.trim(), reps = num(`${g.reps || ""}`); return Number.isFinite(reps) ? (sets ? num(sets) : 1) * reps : null; };
  // for one day: every throw logged (raw), and the counted drills' throws (logged, blanks as written) against what
  // they prescribed (rx); and what the ACR counts for the day (null: nothing logged, so the prescription)
  function actualsFor(weeks, program, log) {
    log = log || {};
    const loggedOf = (wi, di) => {
      const s = program && ((program.weeks || [])[wi] || { sessions: [] }).sessions.find((x) => x.tpDay === di);
      if (!s) return null;
      let raw = 0, logged = 0, rx = 0, any = false;
      (s.exercises || []).forEach((e) => {
        const v = parseFloat(log[`${e.id}|x|throws`]), has = Number.isFinite(v);
        if (has) { raw += v; any = true; }
        if (!countedDrill(e)) return;
        const p = drillRx(e);
        if (has) { logged += v; rx += p != null ? p : v; } else if (p != null) { logged += p; rx += p; }
      });
      return any ? { raw, logged, rx } : null;
    };
    const actualOf = (wi, di) => {
      const info = loggedOf(wi, di);
      if (!info) return null;
      const planned = throwsOf((weeks[wi] || { days: [] }).days[di]);
      return planned > 0 && info.rx > 0 ? (planned * info.logged) / info.rx : info.raw;
    };
    return { loggedOf, actualOf };
  }

  function summary(progression, program, log) {
    const tp = progression || {};
    const weeks = Array.isArray(tp.weeks) ? tp.weeks.map((w) => ({ ...w, days: DAYS.map((_, di) => (w.days || [])[di] || { level: "", text: "" }) })) : [];
    const weights = { ...DEFAULT_WEIGHTS, ...(tp.weights || {}) };
    const start = tp.start || "";
    const { actualOf } = actualsFor(weeks, program, log);
    const loads = weekLoads(weeks, weights, actualOf);
    const dateOf = (wi, di) => { if (!start) return null; const d = new Date(`${start}T12:00:00`); d.setDate(d.getDate() + wi * 7 + di); return d; };
    const todayIdx = start ? Math.round((new Date().setHours(12, 0, 0, 0) - new Date(`${start}T12:00:00`)) / 864e5) : null;
    const nowWeek = todayIdx != null && todayIdx >= 0 && todayIdx < weeks.length * 7 ? Math.floor(todayIdx / 7) : null;
    return { weeks, weights, start, loads, actualOf, dateOf, nowWeek, todayIdx };
  }
  const md = (d) => (d ? `${d.getMonth() + 1}/${d.getDate()}` : "");
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // ---- the ACR chart, as SVG text: bands (blue under 0.8, green target, yellow caution, red spike), the 4-week ACR
  // as a solid line with circles and the EWMA as a dashed line with squares, each point in its band's color
  function chartSvg(loads, opts) {
    const o = opts || {};
    const pts = loads.map((r, i) => ({ i, v: r.acr })).filter((p) => p.v != null);
    const ewma = loads.map((r, i) => ({ i, v: r.ewma })).filter((p) => p.v != null);
    if (!pts.length) return "";
    const ink = o.ink || "currentColor";
    const W = Math.max(360, loads.length * 56 + 70), H = 230, L = 38, R = 14, T = 14, B = 30;
    const top = Math.max(2, Math.ceil(Math.max(...pts.concat(ewma).map((p) => p.v)) * 5) / 5 + 0.2);
    const x = (i) => L + (loads.length === 1 ? (W - L - R) / 2 : (i / (loads.length - 1)) * (W - L - R));
    const y = (v) => T + (1 - Math.min(v, top) / top) * (H - T - B);
    const band = (from, to, cls) => `<rect x="${L}" y="${y(to)}" width="${W - L - R}" height="${y(from) - y(to)}" fill="${ACR_COLORS[cls]}" opacity="0.22"/>`;
    const ticks = [0, 0.8, 1.3, 1.5].concat(top >= 2 ? [2] : []);
    const t = (x0, y0, s, extra) => `<text x="${x0}" y="${y0}" text-anchor="middle" font-size="10" fill="${ink}" ${extra || ""}>${s}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:none;display:block" role="img" aria-label="ACR by week" font-family="Arial, Helvetica, sans-serif">`
      + band(0, 0.8, "under") + band(0.8, 1.3, "good") + band(1.3, 1.5, "caution") + band(1.5, top, "spike")
      + ticks.map((v) => `<line x1="${L}" y1="${y(v)}" x2="${W - R}" y2="${y(v)}" stroke="${ink}" stroke-opacity="0.18"/><text x="${L - 6}" y="${y(v) + 3}" text-anchor="end" font-size="10" fill="${ink}" fill-opacity="0.7">${v}</text>`).join("")
      + (o.nowWeek != null ? `<rect x="${x(o.nowWeek) - 12}" y="${T}" width="24" height="${H - T - B}" fill="${ink}" opacity="0.08"/>` : "")
      + loads.map((r, i) => t(x(i), H - 10, `Wk ${i + 1}`, `fill-opacity="0.7"${o.nowWeek === i ? ' font-weight="bold"' : ""}`)).join("")
      + `<polyline points="${ewma.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")}" fill="none" stroke="${ink}" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="5 4"/>`
      + ewma.map((p) => `<rect x="${x(p.i) - 4}" y="${y(p.v) - 4}" width="8" height="8" fill="${ACR_COLORS[acrClass(p.v)]}" stroke="${ink}" stroke-opacity="0.5"/>${t(x(p.i), y(p.v) + 17, p.v.toFixed(2), 'font-size="9" fill-opacity="0.65"')}`).join("")
      + `<polyline points="${pts.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")}" fill="none" stroke="${ink}" stroke-width="2"/>`
      + pts.map((p) => `<circle cx="${x(p.i)}" cy="${y(p.v)}" r="5" fill="${ACR_COLORS[acrClass(p.v)]}" stroke="${ink}" stroke-opacity="0.6"/>${t(x(p.i), y(p.v) - 9, p.v.toFixed(2), 'font-weight="bold"')}`).join("")
      + `</svg>`;
  }

  // ---- what ACR means (the same words in the app, on the dashboard and in the PDF) ----
  const EXPLAIN = [
    ["Acute:Chronic Workload Ratio (ACR)", [
      "ACR compares how much has been thrown recently with how much the arm is used to throwing. The acute load is the last week of throwing. The chronic load is the average week over the last four, which stands in for what the arm is prepared for. Dividing the first by the second gives the ratio.",
      "Around 1.0 means the week matches what the arm has been built up to. 0.8 to 1.3 is the target range: enough work to keep building without a jump. Above 1.3 means the week is well beyond recent work, and above 1.5 is a spike. Below 0.8 means doing much less than the arm is prepared for, and losing what was built.",
    ]],
    ["Exponentially Weighted Moving Average (EWMA)", [
      "The four-week average treats a throw from 27 days ago the same as one from yesterday, then drops it completely on day 29. EWMA weights each day instead: yesterday counts most, and every day before it a little less. It reacts sooner to a hard day and doesn't swing when an old week falls out of the window.",
    ]],
    ["How it's worked out", [
      "Each day's throws come from what it says (2x25 is 50 throws). Load is throws times the intensity's weight (Low 1, Medium 2, High 3). Once a day is logged in the app, it counts the throws actually logged.",
    ]],
    ["Why it matters", [
      "Arms adapt to load that builds gradually. Most throwing problems in a build-up come from doing too much too soon, not from the total amount of throwing. ACR puts a number on \"too soon\", and also shows a stretch of time off that leaves the arm under-prepared for the next hard week. It's a planning check, not a verdict: throwing done elsewhere isn't counted, the first weeks read high because there's little history, and how the arm feels and recovers still comes first.",
    ]],
  ];

  // ---- the overview, as HTML with its own inline styles (so it looks the same in the app and on the dashboard) ----
  // opts: { explain: true | "fold" (in a fold), title }
  function overviewHtml(sum, opts) {
    const o = opts || {};
    const { weeks, loads, nowWeek } = sum;
    if (!weeks.length) return "";
    const line = "1px solid rgba(128,128,128,.35)";
    const cellBase = `border:${line};padding:4px 5px;text-align:center;white-space:nowrap;font-size:12px;`;
    const head = weeks.map((w, wi) => `<th style="${cellBase}font-weight:700;${nowWeek === wi ? "box-shadow:inset 0 -3px 0 #f59e0b;" : ""}">Wk ${wi + 1}${sum.start ? `<div style="font-weight:400;font-size:10px;opacity:.7">${md(sum.dateOf(wi, 0))}</div>` : ""}</th>`).join("");
    const rows = DAYS.map((name, di) => `<tr><th style="${cellBase}text-align:left;font-weight:600">${name.slice(0, 3)}</th>${weeks.map((w, wi) => {
      const d = w.days[di] || {}, a = sum.actualOf(wi, di), today = sum.todayIdx === wi * 7 + di;
      const bg = d.level ? `background:${LEVEL_COLORS[d.level]};color:#111;` : "opacity:.55;";
      return `<td style="${cellBase}${bg}${today ? "outline:2px solid #fff;outline-offset:-3px;box-shadow:0 0 0 2px #111 inset;" : ""}" title="${esc(`${name}, Week ${wi + 1}${sum.start ? ` (${md(sum.dateOf(wi, di))})` : ""}`)}">${esc(label(d))}${a != null ? `<div style="font-size:10px;font-weight:700">✓ ${Math.round(a)}</div>` : ""}</td>`;
    }).join("")}</tr>`).join("");
    const acrCell = (v) => `<td style="${cellBase}font-weight:700;${v == null ? "" : `background:${ACR_COLORS[acrClass(v)]};color:#111;`}">${v == null ? "–" : v.toFixed(2)}</td>`;
    const foot = `<tr><th style="${cellBase}text-align:left">Throws</th>${loads.map((r) => `<td style="${cellBase}">${round(r.throws)}${r.unknown ? "*" : ""}</td>`).join("")}</tr>`
      + `<tr><th style="${cellBase}text-align:left">ACR (4-wk)</th>${loads.map((r) => acrCell(r.acr)).join("")}</tr>`
      + `<tr><th style="${cellBase}text-align:left">ACR (EWMA)</th>${loads.map((r) => acrCell(r.ewma)).join("")}</tr>`;
    const chip = (bg, text) => `<span style="display:inline-block;background:${bg};color:#111;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600;margin:2px 4px 2px 0">${esc(text)}</span>`;
    const levels = Object.keys(LEVELS).map((k) => chip(LEVEL_COLORS[k], `${LEVELS[k].name}: ${LEVELS[k].detail}`)).join("");
    const acrKey = ACR_KEY.map(([k, t]) => chip(ACR_COLORS[k], t)).join("");
    const explain = EXPLAIN.map(([h, ps]) => `<div style="font-weight:700;margin:10px 0 3px">${esc(h)}</div>${ps.map((p) => `<p style="margin:0 0 6px;line-height:1.45">${esc(p)}</p>`).join("")}`).join("");
    const chart = chartSvg(loads, { nowWeek });
    return `<div class="tacr" style="font-family:inherit">`
      + (o.title ? `<div style="font-weight:700;font-size:15px;margin-bottom:6px">${esc(o.title)}</div>` : "")
      + `<div style="margin-bottom:6px">${levels}</div>`
      + `<div style="overflow-x:auto;-webkit-overflow-scrolling:touch"><table style="border-collapse:collapse;min-width:100%"><thead><tr><th style="${cellBase}"></th>${head}</tr></thead><tbody>${rows}</tbody><tfoot>${foot}</tfoot></table></div>`
      + `<div style="font-size:11px;opacity:.75;margin:4px 0 10px">${sum.start ? `Week 1 starts Sunday ${md(sum.dateOf(0, 0))}. ` : ""}✓ is the throws logged in the app for that day (what the ACR counts).${loads.some((r) => r.unknown) ? " * a throwing day with no count typed in, left out." : ""}</div>`
      + (chart ? `<div style="font-weight:700;margin:4px 0">ACR by week <span style="font-weight:400;font-size:11px;opacity:.75">solid: 4-week average (circles) · dashed: EWMA (squares)</span></div><div style="overflow-x:auto;-webkit-overflow-scrolling:touch">${chart}</div><div style="margin:4px 0 6px">${acrKey}</div>` : "")
      + (o.explain === "fold" ? `<details style="margin-top:6px"><summary style="cursor:pointer;font-weight:700">What ACR and EWMA mean</summary>${explain}</details>` : o.explain ? `<div style="margin-top:8px">${explain}</div>` : "")
      + `</div>`;
  }

  // ---- the PDF (jsPDF, landscape letter): the calendar with throws and ACR, the chart and what ACR means, then the
  // throwing program day by day (program_pdf.js buildProgramPdfByDay) when there is one ----
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const light = (hex, f) => rgb(hex).map((c) => Math.round(c + (255 - c) * f));
  // the PDF's built-in font has no ≤ or ≥ (they print as junk): "≤82 mph" prints as "max 82 mph"
  const pdfText = (s) => String(s == null ? "" : s).replace(/≤\s*/g, "max ").replace(/≥\s*/g, "min ").replace(/✓/g, "+");
  function drawOverview(pdf, sum, name, subtitle) {
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), M = 28;
    const { weeks, loads } = sum;
    let y = M;
    const header = () => {
      pdf.setTextColor(200, 16, 46); pdf.setFont("helvetica", "bold"); pdf.setFontSize(15);
      pdf.text(name || "Throwing plan", M, y + 13);
      pdf.setFont("helvetica", "normal"); pdf.setFontSize(10.5); pdf.setTextColor(70);
      pdf.text(subtitle, M, y + 28);
      y += 42;
    };
    const room = (h) => { if (y + h > H - M) { pdf.addPage(); y = M; header(); } };
    header();
    // up to 16 weeks across, split evenly into bands (17 weeks: 9 and 8)
    const labelW = 64, n = Math.max(1, weeks.length), per = Math.ceil(n / Math.ceil(n / 16)), colW = (W - 2 * M - labelW) / per, rowH = 17;
    for (let first = 0; first < weeks.length; first += per) {
      const span = weeks.slice(first, first + per);
      room(rowH * 5 + 26 * 7 + 10);
      // a cell's text wraps onto a second line (a size smaller if it still doesn't fit) rather than being cut off
      const cell = (cx, cy, w, text, opt) => {
        const p = opt || {}, h = p.h || rowH;
        if (p.fill) { pdf.setFillColor(...p.fill); pdf.rect(cx, cy, w, h, "F"); }
        pdf.setDrawColor(190); pdf.setLineWidth(0.5); pdf.rect(cx, cy, w, h, "S");
        pdf.setTextColor(p.color != null ? p.color : 20); pdf.setFont("helvetica", p.bold ? "bold" : "normal");
        let fs = p.fs || 7.5;
        const fit = () => { pdf.setFontSize(fs); return pdf.splitTextToSize(pdfText(text), w - 4); };
        const most = () => Math.max(1, Math.floor((h - 3) / (fs + 1.2)));
        let lines = fit();
        if (lines.length > most() && fs > 6.2) { fs -= 1; lines = fit(); }
        lines = lines.slice(0, most());
        const lh = fs + 1.2, top = cy + h / 2 - (lines.length * lh) / 2 + fs * 0.78;
        lines.forEach((t, i) => pdf.text(t, p.left ? cx + 4 : cx + w / 2, top + i * lh, { align: p.left ? "left" : "center" }));
      };
      // a band's day rows are taller when a day's text needs two lines (a speed cap, "LT + FG"...)
      pdf.setFont("helvetica", "bold"); pdf.setFontSize(7.5);
      const dayH = span.some((w) => (w.days || []).some((d) => pdf.getTextWidth(`${pdfText(label(d))} +000`) > colW - 4)) ? 26 : rowH;
      pdf.setDrawColor(190); pdf.setLineWidth(0.5); pdf.rect(M, y, labelW, rowH * 2, "S");
      span.forEach((w, k) => {
        const wi = first + k;
        // the week, and its Sunday under it (a taller row)
        const hx = M + labelW + k * colW;
        pdf.setFillColor(...(sum.nowWeek === wi ? [255, 236, 200] : [235, 235, 235])); pdf.rect(hx, y, colW, rowH * 2, "F");
        pdf.setDrawColor(190); pdf.setLineWidth(0.5); pdf.rect(hx, y, colW, rowH * 2, "S");
        pdf.setTextColor(20); pdf.setFont("helvetica", "bold"); pdf.setFontSize(8.5); pdf.text(`Wk ${wi + 1}${sum.nowWeek === wi ? " (now)" : ""}`, hx + colW / 2, y + 13, { align: "center" });
        if (sum.start) { pdf.setFont("helvetica", "normal"); pdf.setFontSize(7.5); pdf.setTextColor(80); pdf.text(md(sum.dateOf(wi, 0)), hx + colW / 2, y + 25, { align: "center" }); }
      });
      y += rowH * 2;
      DAYS.forEach((dn, di) => {
        cell(M, y, labelW, dn.slice(0, 3), { bold: true, left: true, h: dayH });
        span.forEach((w, k) => {
          const wi = first + k, d = w.days[di] || {}, a = sum.actualOf(wi, di);
          cell(M + labelW + k * colW, y, colW, `${label(d)}${a != null ? ` ✓${Math.round(a)}` : ""}`.replace("✓", "+"), d.level ? { fill: light(LEVEL_COLORS[d.level], 0.15), bold: a != null, h: dayH } : { color: 150, h: dayH });
        });
        y += dayH;
      });
      const acrFill = (v) => (v == null ? null : light(ACR_COLORS[acrClass(v)], 0.1));
      [["Throws", (r) => `${round(r.throws)}${r.unknown ? "*" : ""}`, () => null], ["ACR (4-wk)", (r) => (r.acr == null ? "–" : r.acr.toFixed(2)), (r) => acrFill(r.acr)], ["ACR (EWMA)", (r) => (r.ewma == null ? "–" : r.ewma.toFixed(2)), (r) => acrFill(r.ewma)]].forEach(([lab, val, fill]) => {
        cell(M, y, labelW, lab, { bold: true, left: true });
        span.forEach((w, k) => { const r = loads[first + k]; cell(M + labelW + k * colW, y, colW, val(r), { fill: fill(r), bold: lab !== "Throws" }); });
        y += rowH;
      });
      y += 10;
    }
    pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(90);
    pdf.text(`L / M / H: ${Object.keys(LEVELS).map((k) => `${k} ${LEVELS[k].detail}`).join(" · ")}. "+N" is the throws logged in the app that day.`, M, y); y += 14;
    // the chart
    const pts = loads.map((r, i) => ({ i, v: r.acr })).filter((p) => p.v != null), ew = loads.map((r, i) => ({ i, v: r.ewma })).filter((p) => p.v != null);
    if (pts.length) {
      const cH = 170;
      room(cH + 46);
      pdf.setFont("helvetica", "bold"); pdf.setFontSize(11); pdf.setTextColor(20); pdf.text("ACR by week", M, y + 4);
      pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(90); pdf.text("solid: 4-week average (circles) · dashed: EWMA (squares)", M + 78, y + 4);
      y += 12;
      const L = M + 26, R = W - M, T = y, B = y + cH - 18;
      const top = Math.max(2, Math.ceil(Math.max(...pts.concat(ew).map((p) => p.v)) * 5) / 5 + 0.2);
      const X = (i) => L + (loads.length === 1 ? (R - L) / 2 : (i / (loads.length - 1)) * (R - L));
      const Y = (v) => T + (1 - Math.min(v, top) / top) * (B - T);
      [[0, 0.8, "under"], [0.8, 1.3, "good"], [1.3, 1.5, "caution"], [1.5, top, "spike"]].forEach(([a, b, k]) => { pdf.setFillColor(...light(ACR_COLORS[k], 0.75)); pdf.rect(L, Y(b), R - L, Y(a) - Y(b), "F"); });
      pdf.setFontSize(7.5); pdf.setTextColor(90); pdf.setDrawColor(170); pdf.setLineWidth(0.4);
      [0, 0.8, 1.3, 1.5].concat(top >= 2 ? [2] : []).forEach((v) => { pdf.line(L, Y(v), R, Y(v)); pdf.text(String(v), L - 4, Y(v) + 2.5, { align: "right" }); });
      loads.forEach((r, i) => pdf.text(`Wk ${i + 1}`, X(i), B + 11, { align: "center" }));
      pdf.setDrawColor(90); pdf.setLineWidth(1); pdf.setLineDashPattern([3, 2], 0);
      for (let k = 1; k < ew.length; k += 1) pdf.line(X(ew[k - 1].i), Y(ew[k - 1].v), X(ew[k].i), Y(ew[k].v));
      pdf.setLineDashPattern([], 0); pdf.setDrawColor(20); pdf.setLineWidth(1.5);
      for (let k = 1; k < pts.length; k += 1) pdf.line(X(pts[k - 1].i), Y(pts[k - 1].v), X(pts[k].i), Y(pts[k].v));
      pdf.setLineWidth(0.5);
      ew.forEach((p) => { pdf.setFillColor(...rgb(ACR_COLORS[acrClass(p.v)])); pdf.rect(X(p.i) - 3, Y(p.v) - 3, 6, 6, "FD"); });
      pts.forEach((p) => {
        pdf.setFillColor(...rgb(ACR_COLORS[acrClass(p.v)])); pdf.circle(X(p.i), Y(p.v), 3.5, "FD");
        pdf.setFont("helvetica", "bold"); pdf.setFontSize(7); pdf.setTextColor(20); pdf.text(p.v.toFixed(2), X(p.i), Y(p.v) - 6, { align: "center" });
      });
      y = B + 22;
      let kx = M;
      ACR_KEY.forEach(([k, t]) => { pdf.setFillColor(...rgb(ACR_COLORS[k])); pdf.rect(kx, y - 7, 9, 9, "F"); pdf.setFont("helvetica", "normal"); pdf.setFontSize(8.5); pdf.setTextColor(40); pdf.text(t, kx + 13, y); kx += pdf.getTextWidth(t) + 30; });
      y += 18;
    }
    // what ACR means
    EXPLAIN.forEach(([h, ps]) => {
      room(30);
      pdf.setFont("helvetica", "bold"); pdf.setFontSize(10); pdf.setTextColor(20); pdf.text(h, M, y); y += 12;
      pdf.setFont("helvetica", "normal"); pdf.setFontSize(9); pdf.setTextColor(50);
      ps.forEach((p) => pdf.splitTextToSize(p, W - 2 * M).forEach((ln) => { room(12); pdf.text(ln, M, y); y += 11.5; }));
      y += 4;
    });
  }
  async function makePdf({ name, progression, program, log, cubs }) {
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });
    const sum = summary(progression, program, log);
    const sub = `Throwing plan · ${sum.weeks.length} week${sum.weeks.length === 1 ? "" : "s"}${sum.start ? ` from Sunday ${md(sum.dateOf(0, 0))}` : ""}${program ? ` · ${program.name}` : ""}`;
    drawOverview(pdf, sum, name, sub);
    if (program && (program.weeks || []).length && window.buildProgramPdfByDay) await window.buildProgramPdfByDay(program, name || "", !!cubs, pdf);
    return pdf;
  }

  window.ThrowingACR = { DAYS, LEVELS, LEVEL_COLORS, DEFAULT_WEIGHTS, ACR_COLORS, label, num, throwsOf, dayThrows, weekLoads, acrClass, round, countedDrill, drillRx, actualsFor, summary, chartSvg, overviewHtml, EXPLAIN, makePdf };
})();
