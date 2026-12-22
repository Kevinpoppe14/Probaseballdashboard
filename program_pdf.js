// The program PDF: a program drawn as a landscape page (or pages) of weeks and days, as the DST training sheets look.
// Shared by the dashboard (index.html: Print / Save PDF in the builder and on the Player Plan) and the athlete's phone
// app (athlete.js: Print / Save PDF on the Program page). Plain JavaScript; needs jsPDF (window.jspdf) and
// program_rx.js (window.ProgramRx, window.exerciseLabels) loaded first.
(function () {
  // Draws a program as a landscape PDF: athlete and program name top left, logo top middle, then one row per
  // week with its days side by side. It stays on one page while the text can remain readable; a longer program
  // runs onto more pages, with whole weeks kept together. Returns { pdf, fontSize, fits, pages }.
  // `into`: an existing PDF to add this program to, starting on a new page (Print all on the Player Plan).
  // `maxFs`: the largest text size (10 for the all-weeks sheet; larger for a day to a page, which has room)
  async function buildProgramPdf(program, athleteName, cubsLogo = false, into = null, maxFs = 10) {
    const { jsPDF } = window.jspdf;
    const pdf = into || new jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight();
    const M = 28, headH = 44, gutter = 46, pad = 4;
  
    // Cubs-only athletes get the Cubs logo; everyone else gets DST's. The Cubs logo is an SVG, which the PDF
    // library can't place directly, so it's drawn onto a canvas first. If it can't be loaded, DST's is used.
    const loadImg = (src, cors) => new Promise((res, rej) => { const im = new Image(); if (cors) im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = rej; im.src = src; });
    let logo = null, logoRatio = 1;
    if (cubsLogo) {
      try {
        const im = await loadImg("https://www.mlbstatic.com/team-logos/112.svg", true);
        const c = document.createElement("canvas");
        c.width = 400; c.height = Math.round((400 * (im.naturalHeight || 1)) / (im.naturalWidth || 1));
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
        logo = c.toDataURL("image/png");
        logoRatio = c.width / c.height;
      } catch (e) { logo = null; }
    }
    if (!logo) {
      try {
        const im = await loadImg("assets/dst-logo.png");
        logo = im;
        logoRatio = im.naturalWidth / im.naturalHeight;
      } catch (e) { /* no logo file: the page still exports without it */ }
    }
    const logoW = logo ? 38 * logoRatio : 0;
    const leftW = (W - logoW) / 2 - M - 12; // names stay clear of the centered logo
    const oneLine = (text) => pdf.splitTextToSize(text, leftW)[0];
    // Colors. DST follows its training sheets: black week blocks, red day bars, red accents and a bright cyan
    // cell for the prescribed intensity. Cubs-only athletes get Cubs blue and red instead.
    const C = cubsLogo
      ? { week: [14, 51, 134], weekText: 255, day: [204, 52, 51], dayText: 255, accent: [14, 51, 134], pct: [214, 226, 247], label: [14, 51, 134] }
      : { week: [0, 0, 0], weekText: 255, day: [200, 16, 46], dayText: 255, accent: [200, 16, 46], pct: [0, 255, 255], label: [0, 0, 0] };
    const theme = C.accent;
    // Page header, repeated on every page: names top left, logo top middle, page number top right when there's more than one.
    const drawHeader = (pageNo, pageCount) => {
      if (logo) pdf.addImage(logo, "PNG", (W - logoW) / 2, M, logoW, 38);
      pdf.setTextColor(...theme);
      pdf.setFont("helvetica", "bold"); pdf.setFontSize(15);
      pdf.text(oneLine(athleteName || program.name), M, M + 15);
      if (athleteName) {
        pdf.setFont("helvetica", "normal"); pdf.setFontSize(11); pdf.setTextColor(70);
        pdf.text(oneLine(program.name), M, M + 31);
      }
      if (pageCount > 1) {
        pdf.setFont("helvetica", "normal"); pdf.setFontSize(9); pdf.setTextColor(110);
        pdf.text(`Page ${pageNo} of ${pageCount}`, W - M, M + 12, { align: "right" });
      }
      pdf.setDrawColor(...theme); pdf.setLineWidth(1.5);
      pdf.line(M, M + headH + 3, W - M, M + headH + 3);
    };
  
    const Rx = window.ProgramRx;
    // first line of an exercise: label, name, tempo just right of the name, then rest and notes
    const exText = (e, label) => `${label} ${e.name}${e.tempo ? `  ${e.tempo}` : ""}${e.notes ? ` (${e.notes})` : ""}`;
  
    const weeks = program.weeks || [];
    const maxDays = Math.max(1, ...weeks.map((w) => (w.sessions || []).length));
    const top = M + headH + 8;
    const availH = H - M - top;
    const colW = (W - 2 * M - gutter) / maxDays;
  
    // Beside each exercise name, every set group is its reps ("5", or "3x1") followed by a line for writing in
    // the weight used, with the prescribed intensity in a colored cell under the line. A rule is drawn between
    // superset groups (A, B, C…).
    const layout = (fs) => {
      pdf.setFont("helvetica", "normal"); pdf.setFontSize(fs);
      // each set group is its reps followed by a write-in line, with the intensity in a colored cell under the line
      const lineH = fs * 1.25, rowH = fs * 1.6, pctH = fs * 1.05, lineW = fs * 4.6, sp = fs * 0.9, bandH = lineH + 3, gap = Math.max(2, fs * 0.35);
      const nameFs = fs * 1.12, nameLH = nameFs * 1.2, noteLH = fs * 1.0;
      const textW = colW - 2 * pad;
      // A speed or throwing day (program_rx.js speedSections): its sections, each a heading with its time and description,
      // its series, and each drill with its sets, reps and distance ("4 × 10 yd"), as the app shows them.
      const speedItems = (s) => {
        const out = [];
        window.speedSections(s).forEach((sec) => {
          const series = sec.series.map((sr) => ({ name: sr.name, drills: sr.drills.map((d) => d.e).filter((e) => (e.name || "").trim()) })).filter((sr) => sr.drills.length);
          const desc = (sec.description || "").trim();
          if (!series.length && !desc) return;
          pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs);
          const lines = pdf.splitTextToSize(`${sec.name}${sec.time ? ` · ${sec.time}` : ""}`.toUpperCase(), textW - 4);
          pdf.setFont("helvetica", "italic"); pdf.setFontSize(fs * 0.85);
          const noteLines = desc ? pdf.splitTextToSize(desc, textW) : [];
          out.push({ kind: "section", lines, noteLines, bodyH: lines.length * lineH + 3 + noteLines.length * noteLH, rxLines: [], newGroup: true });
          series.forEach((sr) => {
            if (sr.name) {
              pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs);
              const sl = pdf.splitTextToSize(sr.name, textW);
              out.push({ kind: "series", lines: sl, noteLines: [], bodyH: sl.length * lineH, rxLines: [] });
            }
            sr.drills.forEach((e) => {
              const copy = window.speedNormalize(JSON.parse(JSON.stringify(e)));
              if ("level" in s && /^\d+(\.\d+)?$/.test(`${copy.distance || ""}`.trim())) copy.distance = `${copy.distance.trim()} ft`;
              const rx = [window.speedText(copy), (e.weight || "").trim()].filter(Boolean).join(" · ").replace(/×/g, "x");
              pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs);
              const rxT = rx ? pdf.splitTextToSize(rx, textW * 0.48) : [];
              const rxW = Math.max(0, ...rxT.map((t) => pdf.getTextWidth(t)));
              const nameW = textW - (rxW ? rxW + 6 : 0);
              const dl = pdf.splitTextToSize(e.name.trim(), nameW);
              pdf.setFont("helvetica", "italic"); pdf.setFontSize(fs * 0.85);
              const note = [(e.notes || "").trim(), (e.rest || "").trim() ? `Rest ${e.rest.trim()}` : "", Rx.extrasText(e)].filter(Boolean).join(" · ");
              const nl = note ? pdf.splitTextToSize(note, nameW) : [];
              out.push({ kind: "drill", lines: dl, noteLines: nl, rxT, rxLines: [], bodyH: Math.max(dl.length * lineH + nl.length * noteLH, rxT.length * lineH) + 1 });
            });
          });
        });
        pdf.setFont("helvetica", "normal"); pdf.setFontSize(fs);
        return out;
      };
      const rows = weeks.map((w) => {
        const cells = (w.sessions || []).map((s, si) => {
          const named = (s.exercises || []).filter((e) => (e.name || "").trim());
          const labels = window.exerciseLabels(named);
          const items = window.isSpeedSession && window.isSpeedSession(s) ? speedItems(s) : named.map((e, i) => {
            // The write-in lines always sit at the right of the day column, never under the name. Set groups wrap
            // onto more rows once a row would pass rxMax, and every row is pushed against the right edge.
            const rxMax = textW * 0.62;
            const rxLines = [];
            let cur = [], x = 0;
            const gs = Rx.groups(e).map((g) => ({ reps: Rx.repsText(g), int: Rx.intensityText(e, g) }));
            gs.forEach((g) => { g.rw = pdf.getTextWidth(g.reps) * 1.08 + 2.5; }); // reps are drawn bold
            // With several set groups the lines shorten (to no less than 70%) so they still fit on one row.
            const fixed = gs.reduce((t, g) => t + g.rw + sp, 0) - sp;
            const lw = gs.length ? Math.max(lineW * 0.7, Math.min(lineW, (rxMax - fixed) / gs.length)) : lineW;
            gs.forEach((g) => {
              const bw = g.rw + lw + sp;
              if (cur.length && x + bw - sp > rxMax + 0.5) { rxLines.push(cur); cur = []; x = 0; }
              cur.push({ reps: g.reps, int: g.int, x, bw, rw: g.rw, lw });
              x += bw;
            });
            if (cur.length) rxLines.push(cur);
            const rowWs = rxLines.map((ln) => ln.reduce((t, b) => t + b.bw, 0) - sp);
            rxLines.forEach((ln, k) => ln.forEach((b) => { b.x += textW - rowWs[k]; }));
            const rxW = Math.max(0, ...rowWs);
            const hasInt = rxLines.some((ln) => ln.some((b) => b.int));
            const rxH = rowH + (hasInt ? pctH : 0) + 2;
            // the name: bold capitals a little larger than the rest, in the space left of the lines
            const nameW = textW - (rxW ? rxW + 5 : 0);
            pdf.setFont("helvetica", "bold"); pdf.setFontSize(nameFs);
            const lines = pdf.splitTextToSize(`${labels[i]} ${e.name.trim().toUpperCase()}${e.tempo ? `  ${e.tempo}` : ""}`, nameW);
            pdf.setFont("helvetica", "normal"); pdf.setFontSize(fs * 0.85);
            const noteLines = (e.notes || "").trim() ? pdf.splitTextToSize(e.notes.trim(), nameW) : [];
            pdf.setFontSize(fs);
            // rest goes at the bottom right, under the exercise's sets and reps
            const rest = [(e.rest || "").trim() ? `Rest ${e.rest.trim()}` : "", window.ProgramRx.extrasText(e), window.ProgramRx.tagText(e)].filter(Boolean).join(" · "); // with any extra boxes (Time, Distance…)
            const restH = rest ? fs * 1.05 + 2 : 0;
            const bodyH = Math.max(lines.length * nameLH + noteLines.length * noteLH, rxLines.length * rxH + restH) + 1;
            return { label: labels[i], lines, noteLines, rxLines, rxH, bodyH, hasInt, rest, newGroup: i > 0 && !e.linked };
          });
          // optional warm-up for the day, printed above the first superset
          const warm = (s.warmup || "").trim();
          const warmLines = warm ? pdf.splitTextToSize(`WARM-UP: ${warm}`, textW) : [];
          const warmH = warmLines.length ? warmLines.length * lineH + gap * 2 : 0;
          const h = warmH + items.reduce((t, it, k) => t + it.bodyH + (k > 0 ? gap * 2 : 0), 0);
          return { name: s.name || `Day ${si + 1}`, items, h, warmLines };
        });
        return { name: w.name || "", cells, h: bandH + pad * 2 + Math.max(lineH, ...cells.map((c) => c.h)) };
      });
      return { rows, lineH, rowH, pctH, lineW, bandH, gap, nameFs, nameLH, noteLH, total: rows.reduce((t, r) => t + r.h, 0) };
    };
  
    // One page when everything fits at a readable size (READABLE pt or larger). Otherwise the weeks are spread
    // over as few pages as a readable size allows, and the text is then made as large as that page count permits.
    const READABLE = 6;
    const paginate = (p) => {
      let page = 1, used = 0;
      p.rows.forEach((row) => { if (used > 0 && used + row.h > availH) { page += 1; used = 0; } row.page = page; used += row.h; });
      return page;
    };
    let fs = maxFs, plan = layout(fs);
    while (plan.total > availH && fs > READABLE) { fs -= 0.5; plan = layout(fs); }
    let pages = 1;
    if (plan.total > availH) {
      // a single week taller than a page keeps shrinking, so no week is ever cut off
      while (Math.max(...plan.rows.map((r) => r.h)) > availH && fs > 3.5) { fs -= 0.5; plan = layout(fs); }
      pages = paginate(plan);
      for (let bigger = fs + 0.5; bigger <= maxFs; bigger += 0.5) {
        const tryPlan = layout(bigger);
        if (Math.max(...tryPlan.rows.map((r) => r.h)) > availH || paginate(tryPlan) > pages) break;
        fs = bigger; plan = tryPlan;
      }
      pages = paginate(plan);
    } else plan.rows.forEach((row) => { row.page = 1; });
    const fits = Math.max(0, ...plan.rows.map((r) => r.h)) <= availH;
    const { lineH, rowH, pctH, lineW, bandH, gap, nameFs, nameLH, noteLH } = plan;
    pdf.setFont("helvetica", "normal"); pdf.setFontSize(fs);
  
    if (into) pdf.addPage(); // after the programs already in it
    drawHeader(1, pages);
    let y = top, pageNo = 1;
    plan.rows.forEach((row) => {
      if (row.page !== pageNo) { pdf.addPage(); pageNo = row.page; drawHeader(pageNo, pages); y = top; }
      // week name: solid colored block down the left
      pdf.setFillColor(...C.week); pdf.rect(M, y, gutter, row.h, "F");
      pdf.setTextColor(C.weekText); pdf.setFont("helvetica", "bold"); pdf.setFontSize(Math.min(fs + 1, 10));
      pdf.text(pdf.splitTextToSize(row.name, gutter - 2 * pad), M + pad, y + pad + lineH * 0.8);
      for (let i = 0; i < maxDays; i++) {
        const x = M + gutter + i * colW;
        const cell = row.cells[i];
        if (cell) {
          // day name centered on a solid bar
          pdf.setFillColor(...C.day); pdf.rect(x, y, colW, bandH, "F");
          pdf.setTextColor(C.dayText); pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs);
          pdf.text(pdf.splitTextToSize(cell.name.toUpperCase(), colW - 2 * pad)[0], x + colW / 2, y + lineH * 0.8 + 1.5, { align: "center" });
          pdf.setFontSize(fs);
          let cy = y + bandH + pad;
          if (cell.warmLines.length) {
            pdf.setFont("helvetica", "bolditalic"); pdf.setTextColor(20);
            cell.warmLines.forEach((line) => { pdf.text(line, x + pad, cy + lineH * 0.8); cy += lineH; });
            cy += gap;
            pdf.setDrawColor(...theme); pdf.setLineWidth(1);
            pdf.line(x, cy, x + colW, cy);
            cy += gap;
          }
          cell.items.forEach((it, k) => {
            if (it.kind) { // a speed or throwing day's section, series or drill
              if (k > 0) {
                cy += gap;
                if (it.kind === "drill" && cell.items[k - 1].kind === "drill") { pdf.setDrawColor(190); pdf.setLineWidth(0.35); pdf.line(x + pad, cy, x + colW - pad, cy); }
                cy += gap;
              }
              const t0 = cy;
              if (it.kind === "section") {
                const h = it.lines.length * lineH + 3;
                pdf.setFillColor(...C.label); pdf.rect(x + pad, cy, colW - 2 * pad, h, "F");
                pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs); pdf.setTextColor(255);
                it.lines.forEach((line, li) => pdf.text(line, x + pad + 3, cy + lineH * 0.82 + li * lineH + 0.8));
                cy += h;
              } else {
                pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs);
                if (it.kind === "series") pdf.setTextColor(...theme); else pdf.setTextColor(20);
                it.lines.forEach((line) => { pdf.text(line, x + pad, cy + lineH * 0.8); cy += lineH; });
                (it.rxT || []).forEach((line, li) => { pdf.setTextColor(...theme); pdf.text(line, x + colW - pad, t0 + lineH * 0.8 + li * lineH, { align: "right" }); });
              }
              pdf.setFont("helvetica", "italic"); pdf.setFontSize(fs * 0.85); pdf.setTextColor(70);
              it.noteLines.forEach((line) => { pdf.text(line, x + pad, cy + noteLH * 0.78); cy += noteLH; });
              pdf.setFontSize(fs);
              cy = t0 + it.bodyH;
              return;
            }
            if (k > 0) {
              cy += gap;
              if (it.newGroup) {
                // a solid colored rule across the whole day column separates one superset from the next
                pdf.setDrawColor(...theme); pdf.setLineWidth(1);
              } else {
                // a thin black line separates the exercises inside a superset (A1 from A2)
                pdf.setDrawColor(0); pdf.setLineWidth(0.35);
              }
              pdf.line(x, cy, x + colW, cy);
              cy += gap;
            }
            const itemTop = cy;
            pdf.setFont("helvetica", "bold"); pdf.setFontSize(nameFs);
            it.lines.forEach((line, li) => {
              const base = cy + nameLH * 0.8;
              if (li === 0) {
                // superset label as a small solid tag, like the label cells on the sheets
                const tag = it.label.replace(/\.$/, "");
                const tagW = pdf.getTextWidth(tag) + 3;
                pdf.setFillColor(...C.label); pdf.rect(x + pad, base - nameFs * 0.82, tagW, nameFs * 1.08, "F");
                pdf.setTextColor(255); pdf.text(tag, x + pad + 1.5, base);
                const lw = pdf.getTextWidth(`${it.label} `);
                pdf.setTextColor(20);
                pdf.text(line.slice(it.label.length).trimStart(), x + pad + Math.max(lw, tagW + 2.5), base);
              } else {
                pdf.setTextColor(20);
                pdf.text(line, x + pad, base);
              }
              cy += nameLH;
            });
            pdf.setFont("helvetica", "italic"); pdf.setFontSize(fs * 0.85); pdf.setTextColor(70);
            it.noteLines.forEach((line) => { pdf.text(line, x + pad, cy + noteLH * 0.78); cy += noteLH; });
            pdf.setFontSize(fs);
            // set groups at the right: reps, a line for the weight used, and the intensity in a colored cell under it
            cy = itemTop;
            it.rxLines.forEach((boxes) => {
              pdf.setDrawColor(40); pdf.setLineWidth(0.5);
              boxes.forEach((b) => {
                const bx = x + pad + b.x, lx = bx + b.rw, base = cy + rowH - 2;
                pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs); pdf.setTextColor(20);
                pdf.text(b.reps, bx, base);
                pdf.setDrawColor(40); pdf.setLineWidth(0.6);
                pdf.line(lx, base + 1, lx + b.lw, base + 1);
                if (b.int) {
                  pdf.setFillColor(...C.pct); pdf.rect(lx, base + 1.6, b.lw, pctH, "F");
                  pdf.setFont("helvetica", "bolditalic"); pdf.setFontSize(fs * 0.85); pdf.setTextColor(0);
                  pdf.text(b.int, lx + b.lw / 2, base + 1.6 + pctH * 0.76, { align: "center" });
                }
              });
              pdf.setFontSize(fs);
              cy += it.rxH;
            });
            if (it.rest) {
              pdf.setFont("helvetica", "italic"); pdf.setFontSize(fs * 0.85); pdf.setTextColor(70);
              pdf.text(it.rest, x + colW - pad, cy + fs * 0.75, { align: "right" });
              pdf.setFontSize(fs);
            }
            cy = itemTop + it.bodyH;
          });
        }
        pdf.setDrawColor(170); pdf.setLineWidth(0.5);
        pdf.rect(x, y, colW, row.h);
      }
      y += row.h;
    });
    return { pdf, fontSize: fs, fits, pages };
  }
  window.buildProgramPdf = buildProgramPdf;

  // The same program a day to a page (the phone's Print / PDF): Day 1 in every week on the first page, Day 2 in every
  // week on the next, and so on, with the weeks side by side. Up to five weeks go across; more run in rows of up to
  // five (a 10-week program is weeks 1-5 over weeks 6-10). A day is the same place in each week, or on a throwing
  // program laid over the progression, the same weekday. Drawn with buildProgramPdf, one page (or more) per day.
  // `into`: a PDF to add the pages to (after what is already in it), as buildProgramPdf
  async function buildProgramPdfByDay(program, athleteName, cubsLogo, into = null) {
    const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const weeks = program.weeks || [];
    const byKey = new Map();
    weeks.forEach((w, wi) => (w.sessions || []).forEach((s, si) => {
      const key = s.tpDay != null ? `t${s.tpDay}` : `i${si}`;
      if (!byKey.has(key)) byKey.set(key, { name: s.tpDay != null ? DAYS[s.tpDay] : (s.name || `Day ${si + 1}`), sort: s.tpDay != null ? s.tpDay : si, cells: [] });
      byKey.get(key).cells[wi] = s;
    }));
    const days = [...byKey.values()].sort((a, b) => a.sort - b.sort);
    const per = weeks.length <= 5 ? weeks.length : Math.ceil(weeks.length / Math.ceil(weeks.length / 5));
    let pdf = into, pages = 0, fits = true;
    for (const d of days) {
      const rows = [];
      for (let i = 0; i < weeks.length; i += per) {
        const span = weeks.slice(i, i + per);
        rows.push({
          name: weeks.length > per ? `Wk ${i + 1}-${i + span.length}` : "",
          // each week's session for this day under the week's name (a throwing day keeps its "L-2x25"); a week without the day is left empty
          sessions: span.map((w, k) => {
            const s = d.cells[i + k], wk = w.name || `Week ${i + k + 1}`;
            return Object.assign({}, s || { exercises: [] }, { name: s && s.tpDay != null && s.name ? `${wk} · ${s.name.replace(/^\w+ · /, "")}` : wk });
          }),
        });
      }
      const built = await buildProgramPdf({ name: `${program.name} · ${d.name}`, weeks: rows }, athleteName, cubsLogo, pdf, 13);
      pdf = built.pdf; pages += built.pages; fits = fits && built.fits;
    }
    if (!pdf || (pdf === into && !pages)) return buildProgramPdf(program, athleteName, cubsLogo, into);
    return { pdf, pages, fits };
  }
  window.buildProgramPdfByDay = buildProgramPdfByDay;

  // ---- Progression Sheet ------------------------------------------------------------------------------------------------
  // The other program layout (the Calendar Sheet above is weeks down the page with the days side by side). Here each day
  // is its own table down a portrait page: a row an exercise (A1, A2... under a "Section A · Rest" bar), and a column a
  // week, so one exercise's progression reads across the row (2x3, 3x3, 4x3...). The warm-up is the first row, and each
  // day ends with a line for notes. A day is the same place in each week (or the same weekday on a throwing program).
  // Programs of more than six weeks get a second table under the first (Weeks 7-12). Speed and series programs, laid
  // out in sections rather than A1/A2, print as the Calendar Sheet. Same arguments and result as buildProgramPdf.
  async function buildProgramPdfProgression(program, athleteName, cubsLogo = false, into = null) {
    const weeks = program.weeks || [];
    const speedish = (window.isSpeedProgram && window.isSpeedProgram(program)) || (window.isSeriesProgram && window.isSeriesProgram(program));
    if (!weeks.length || speedish) return buildProgramPdf(program, athleteName, cubsLogo, into);
    const { jsPDF } = window.jspdf;
    let pdf = into;
    if (pdf) pdf.addPage("letter", "portrait"); else pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "letter" });
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), M = 30;
    const C = cubsLogo ? { accent: [14, 51, 134], ink: [14, 51, 134], tint: [228, 234, 246] } : { accent: [200, 16, 46], ink: [26, 26, 26], tint: [251, 234, 236] };
    const loadImg = (src, cors) => new Promise((res, rej) => { const im = new Image(); if (cors) im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = rej; im.src = src; });
    let logo = null, logoRatio = 1;
    if (cubsLogo) {
      try {
        const im = await loadImg("https://www.mlbstatic.com/team-logos/112.svg", true);
        const c = document.createElement("canvas"); c.width = 400; c.height = Math.round((400 * (im.naturalHeight || 1)) / (im.naturalWidth || 1));
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); logo = c.toDataURL("image/png"); logoRatio = c.width / c.height;
      } catch (e) { logo = null; }
    }
    if (!logo) { try { const im = await loadImg("assets/dst-logo.png"); logo = im; logoRatio = im.naturalWidth / im.naturalHeight; } catch (e) { /* no logo: still prints */ } }
    const Rx = window.ProgramRx;
    const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const clean = (t) => String(t == null ? "" : t).replace(/[×✕]/g, "x").replace(/[–—]/g, "-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x00-\xFF]/g, "");
    const pageStart = pdf.internal.getNumberOfPages();

    // the days: each session in the same place (or on the same weekday) in every week
    const byKey = new Map();
    weeks.forEach((w, wi) => (w.sessions || []).forEach((s, si) => {
      const key = s.tpDay != null ? `t${s.tpDay}` : `i${si}`;
      if (!byKey.has(key)) byKey.set(key, { sort: s.tpDay != null ? s.tpDay : si, cells: [], no: si + 1, tp: s.tpDay });
      byKey.get(key).cells[wi] = s;
    }));
    const days = [...byKey.values()].sort((a, b) => a.sort - b.sort);
    const dayTitle = (d, i) => {
      const first = d.cells.find(Boolean) || {};
      const nm = String(first.name || "").replace(/^\s*day\s*\d+\s*[-–—:·.]*\s*/i, "").trim();
      return { head: d.tp != null ? DAYS[d.tp].toUpperCase() : `DAY ${i + 1}`, name: nm };
    };

    // page header: program name (and athlete) top left, logo top right with name and date lines under it, a rule
    const headH = 54;
    const drawHeader = (cont) => {
      const lw = logo ? 26 * logoRatio : 0;
      if (logo) pdf.addImage(logo, "PNG", W - M - lw, M - 4, lw, 26);
      pdf.setFont("helvetica", "bold"); pdf.setFontSize(15); pdf.setTextColor(...C.ink);
      const maxT = W - 2 * M - lw - 20;
      pdf.text(pdf.splitTextToSize(clean(program.name || "Program").toUpperCase(), maxT)[0], M, M + 10);
      pdf.setFont("helvetica", "normal"); pdf.setFontSize(8.5); pdf.setTextColor(95);
      const nd = days.length, nw = weeks.length;
      const sub = cont ? "Continued" : [`${nw} week${nw === 1 ? "" : "s"} · ${nd} day${nd === 1 ? "" : "s"} a week`, clean(program.description || "").split(/\n/)[0]].filter(Boolean).join(" · ");
      pdf.text(pdf.splitTextToSize(sub, maxT)[0], M, M + 23);
      pdf.setFont("helvetica", "bold"); pdf.setFontSize(8); pdf.setTextColor(...C.ink);
      const y = M + 38, xr = W - M;
      pdf.text("DATE:", xr - 110, y); pdf.setDrawColor(120); pdf.setLineWidth(0.6); pdf.line(xr - 84, y + 1.5, xr, y + 1.5);
      pdf.text("NAME:", M, y);
      if (athleteName) { pdf.setFont("helvetica", "normal"); pdf.text(clean(athleteName), M + 32, y); }
      else pdf.line(M + 32, y + 1.5, M + 210, y + 1.5);
      pdf.setDrawColor(...C.accent); pdf.setLineWidth(2); pdf.line(M, M + headH - 6, W - M, M + headH - 6);
    };
    drawHeader(false);
    let y = M + headH + 4;
    const bottom = H - M;
    const newPage = () => { pdf.addPage("letter", "portrait"); drawHeader(true); y = M + headH + 4; };

    const CHUNK = 6;
    const fs = 7.6, lh = fs * 1.18, padX = 4, padY = 3.2;
    const blkW = 30;
    days.forEach((d, di) => {
      const t = dayTitle(d, di);
      for (let w0 = 0; w0 < weeks.length; w0 += CHUNK) {
        const wks = weeks.slice(w0, w0 + CHUNK).map((w, k) => ({ w, i: w0 + k }));
        const n = wks.length;
        const exW = n <= 3 ? 230 : n <= 4 ? 196 : n <= 5 ? 172 : 150;
        const wkW = (W - 2 * M - blkW - exW) / n;
        const xEx = M + blkW, xWk = (k) => M + blkW + exW + k * wkW;
        // the rows: warm-up, then each exercise place, with a section bar where a new letter starts
        const sess = wks.map(({ i }) => d.cells[i] || null);
        const rows = [];
        const warm = sess.map((s) => clean((s && s.warmup) || "").trim());
        if (warm.some(Boolean)) rows.push({ kind: "warm", cells: warm });
        const len = Math.max(0, ...sess.map((s) => ((s && s.exercises) || []).length));
        const ref = sess.reduce((a, s) => (((s && s.exercises) || []).length > ((a && a.exercises) || []).length ? s : a), null) || { exercises: [] };
        const labels = window.exerciseLabels(ref.exercises);
        for (let r = 0; r < len; r++) {
          const ex = sess.map((s) => ((s && s.exercises) || [])[r] || null);
          const base = ref.exercises[r] || ex.find(Boolean);
          if (!base || !(String(base.name || "").trim())) continue;
          const label = (labels[r] || "").replace(/\.$/, "");
          const letter = label.replace(/\d+$/, "");
          if (!rows.length || rows[rows.length - 1].letter !== letter) {
            // the section's rest: the first one written among its exercises
            let rest = "";
            for (let q = r; q < len && (labels[q] || "").replace(/\d+\.$/, "") === letter; q++) { const e = ref.exercises[q]; if (e && String(e.rest || "").trim()) { rest = String(e.rest).trim(); break; } }
            rows.push({ kind: "section", letter, text: `SECTION ${letter}${rest ? `  ·  REST: ${clean(rest).toUpperCase()}` : ""}` });
          }
          const note = [base.tempo ? `Tempo ${base.tempo}` : "", String(base.notes || "").trim()].filter(Boolean).join(" · ");
          const cells = ex.map((e) => {
            if (!e || !String(e.name || "").trim()) return "";
            const rx = [Rx.text(e), Rx.extrasText(e)].filter(Boolean).join(" · ");
            const other = window.exerciseNameKey && window.exerciseNameKey(e.name) !== window.exerciseNameKey(base.name) ? `${e.name}: ` : "";
            return clean(`${other}${rx}`).replace(/(\d)x(\d)/g, "$1 x $2").trim() || "-";
          });
          rows.push({ kind: "ex", letter, label, name: clean(base.name), note: clean(note), cells });
        }
        // measure each row
        const wrap = (txt, w, size, style) => { pdf.setFont("helvetica", style); pdf.setFontSize(size); return txt ? pdf.splitTextToSize(txt, w - 2 * padX) : []; };
        rows.forEach((row) => {
          if (row.kind === "section") { row.h = 13; return; }
          if (row.kind === "warm") {
            const same = row.cells.every((c) => c === row.cells.find(Boolean));
            row.same = same;
            row.nameL = wrap("Warm-up", exW, fs + 0.6, "bold");
            row.noteL = same ? wrap(row.cells.find(Boolean), exW, fs - 0.6, "normal") : [];
            row.cellL = row.cells.map((c) => (same ? [] : wrap(c, wkW, fs - 0.4, "bold"))); // the same every week: written once, the cells left to write in
          } else {
            row.nameL = wrap(row.name, exW, fs + 0.6, "bold");
            row.noteL = wrap(row.note, exW, fs - 0.8, "normal");
            row.cellL = row.cells.map((c) => wrap(c, wkW, fs, "bold"));
          }
          const left = row.nameL.length * (fs + 0.6) * 1.18 + row.noteL.length * (fs - 0.8) * 1.2;
          const right = Math.max(0, ...row.cellL.map((l) => l.length * lh));
          row.h = Math.max(left, right, lh) + 2 * padY;
        });
        const titleH = 17, thH = 14, notesH = 18;
        // table title bar and the week heading, repeated when the table runs onto a new page
        const drawTitle = (cont) => {
          pdf.setDrawColor(...C.ink); pdf.setLineWidth(0.8); pdf.rect(M, y, W - 2 * M, titleH);
          pdf.setFillColor(...C.accent); pdf.rect(M, y, 5, titleH, "F");
          pdf.setFont("helvetica", "bold"); pdf.setFontSize(10); pdf.setTextColor(...C.ink);
          const h1 = `${t.head} -`;
          pdf.text(h1, M + 11, y + 11.8);
          const x2 = M + 11 + pdf.getTextWidth(h1) + 4;
          pdf.text(t.name ? t.name.toUpperCase() : "", x2, y + 11.8);
          const tail = [weeks.length > CHUNK ? `Weeks ${w0 + 1}-${w0 + n}` : "", cont ? "(continued)" : ""].filter(Boolean).join(" ");
          if (tail) { pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(95); pdf.text(tail, W - M - 6, y + 11.5, { align: "right" }); }
          y += titleH;
          pdf.setFillColor(242, 242, 242); pdf.rect(M, y, W - 2 * M, thH, "F");
          pdf.setFont("helvetica", "bold"); pdf.setFontSize(7.5); pdf.setTextColor(...C.ink);
          pdf.text("BLK", M + blkW / 2, y + 9.6, { align: "center" });
          pdf.text("EXERCISE", xEx + padX, y + 9.6);
          wks.forEach(({ w, i }, k) => pdf.text(clean(/^week\s*\d+$/i.test(String(w.name || "").trim()) || !w.name ? `WK ${i + 1}` : String(w.name)).toUpperCase().slice(0, 14), xWk(k) + wkW / 2, y + 9.6, { align: "center" }));
          pdf.setDrawColor(190); pdf.setLineWidth(0.5); pdf.rect(M, y, W - 2 * M, thH);
          y += thH;
        };
        if (y + titleH + thH + (rows[0] ? rows[0].h : 0) + 14 > bottom) newPage();
        else if (di > 0 || w0 > 0) y += 10;
        drawTitle(false);
        rows.forEach((row) => {
          if (y + row.h > bottom) { newPage(); drawTitle(true); }
          if (row.kind === "section") {
            pdf.setFillColor(...C.tint); pdf.rect(M, y, W - 2 * M, row.h, "F");
            pdf.setFont("helvetica", "bold"); pdf.setFontSize(7.6); pdf.setTextColor(...C.accent);
            pdf.text(row.text, M + padX, y + 9.2);
            pdf.setDrawColor(190); pdf.setLineWidth(0.5); pdf.rect(M, y, W - 2 * M, row.h);
            y += row.h; return;
          }
          // the label cell, the exercise, then a cell a week
          pdf.setFont("helvetica", "bold"); pdf.setFontSize(row.kind === "warm" ? 6.8 : 8.5); pdf.setTextColor(...C.accent);
          pdf.text(row.kind === "warm" ? "WARM" : row.label, M + blkW / 2, y + row.h / 2 + 3, { align: "center" });
          let ty = y + padY + (fs + 0.6) * 0.9;
          pdf.setFont("helvetica", "bold"); pdf.setFontSize(fs + 0.6); pdf.setTextColor(...C.ink);
          row.nameL.forEach((l) => { pdf.text(l, xEx + padX, ty); ty += (fs + 0.6) * 1.18; });
          pdf.setFont("helvetica", "normal"); pdf.setFontSize(fs - 0.8); pdf.setTextColor(105);
          row.noteL.forEach((l) => { pdf.text(l, xEx + padX, ty - 1); ty += (fs - 0.8) * 1.2; });
          row.cellL.forEach((lines, k) => {
            pdf.setFont("helvetica", "bold"); pdf.setFontSize(row.kind === "warm" && !row.same ? fs - 0.4 : fs);
            if (row.kind === "warm") pdf.setTextColor(...C.accent); else pdf.setTextColor(...C.ink);
            const blockH = lines.length * lh;
            let cy = y + (row.h - blockH) / 2 + lh * 0.78;
            lines.forEach((l) => { pdf.text(l, xWk(k) + padX, cy); cy += lh; });
          });
          pdf.setDrawColor(190); pdf.setLineWidth(0.5);
          pdf.rect(M, y, W - 2 * M, row.h);
          pdf.line(xEx, y, xEx, y + row.h);
          wks.forEach((_, k) => pdf.line(xWk(k), y, xWk(k), y + row.h));
          y += row.h;
        });
        // a line for notes under the day
        if (y + notesH > bottom) { newPage(); drawTitle(true); }
        pdf.setDrawColor(...C.ink); pdf.setLineWidth(0.8); pdf.rect(M, y, W - 2 * M, notesH);
        pdf.setFont("helvetica", "bold"); pdf.setFontSize(7.5); pdf.setTextColor(...C.accent);
        pdf.text("NOTES:", M + padX, y + 11.5);
        y += notesH;
      }
    });
    // page numbers, once the page count is known
    const end = pdf.internal.getNumberOfPages(), count = end - pageStart + 1;
    if (count > 1) for (let p = pageStart; p <= end; p++) {
      pdf.setPage(p); pdf.setFont("helvetica", "normal"); pdf.setFontSize(7.5); pdf.setTextColor(120);
      pdf.text(`Page ${p - pageStart + 1} of ${count}`, W - M, H - 14, { align: "right" });
    }
    pdf.setPage(end);
    return { pdf, pages: count, fits: true, fontSize: fs };
  }
  window.buildProgramPdfProgression = buildProgramPdfProgression;

  // The two layouts by name, for the layout pickers beside Print / Save PDF. The last one picked is remembered on this
  // computer (localStorage), so Print all and the other print buttons use it too.
  const PROGRAM_LAYOUTS = [
    { id: "calendar", name: "Calendar Sheet", hint: "Landscape, usually one page: the weeks down the page, each week's days side by side." },
    { id: "progression", name: "Progression Sheet", hint: "Portrait: a table a day, exercises down the side and the weeks across, so each exercise's progression reads along its row." },
  ];
  const LAYOUT_KEY = "dst-program-pdf-layout";
  window.PROGRAM_PDF_LAYOUTS = PROGRAM_LAYOUTS;
  window.programPdfLayout = () => { try { const v = localStorage.getItem(LAYOUT_KEY); return PROGRAM_LAYOUTS.some((l) => l.id === v) ? v : "calendar"; } catch (e) { return "calendar"; } };
  window.setProgramPdfLayout = (v) => { try { localStorage.setItem(LAYOUT_KEY, v); } catch (e) { /* private mode: just not remembered */ } };
  window.buildProgramPdfAs = (layout, program, athleteName, cubsLogo, into) => ((layout || window.programPdfLayout()) === "progression" ? buildProgramPdfProgression(program, athleteName, cubsLogo, into) : buildProgramPdf(program, athleteName, cubsLogo, into));

  // The layout picker beside a Print / Save PDF button (dashboard only: the phone page has no React)
  if (window.React) {
    window.ProgramLayoutPicker = function ProgramLayoutPicker() {
      const [v, setV] = window.React.useState(window.programPdfLayout());
      const cur = PROGRAM_LAYOUTS.find((l) => l.id === v) || PROGRAM_LAYOUTS[0];
      return window.React.createElement("select", {
        className: "program-layout-pick", value: v, "aria-label": "PDF layout", title: `PDF layout: ${cur.name}. ${cur.hint}`,
        onChange: (e) => { setV(e.target.value); window.setProgramPdfLayout(e.target.value); },
      }, PROGRAM_LAYOUTS.map((l) => window.React.createElement("option", { key: l.id, value: l.id, title: l.hint }, l.name)));
    };
  }
})();
