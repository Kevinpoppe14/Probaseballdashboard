// Bullpen Video, a queue of pitchers: from the Coach tab of a coach's own phone app (athlete.html, "Coach tools"), and
// full screen from the dashboard's Bullpens tab. For each pitcher in the queue:
//   his TrackMan report: the PDF (trackman_import.js), saved as one of his bullpens at once, or one already on file
//   one long video of the whole bullpen, filmed on a phone
// and the queue works through them one at a time (bullpen_cut.js): the pitches found in the video, each pitch's clip
// from 1.2 s before each release to 1.5 s after, matched to the report's pitches in order; the
// video into Google Drive (shared by link) and the clips onto the bullpen, so they play on the dashboard too. Then for
// each: Check the clips (the clips beside the pitches, to move, delete or put gaps in, saved as they change), Make the
// video (the MP4 of the pitches with their TrackMan numbers, video_export.js, from the video on this device), and
// Email the report (bullpen_pdf.js, with the video's link). A video made here is emailed to its pitcher by itself (its
// link, bullpen_cut.js emailMade) when his email is on file, unless "Email each pitcher" is unticked. "Make every video" queues every video still to be made.
// It runs while the page is open: on a phone, with the screen on and the page in front.
//   window.BullpenApp.open({ overlay, close })   the phone app: its sheet layer and its close
//   window.BullpenApp.mountQueue(box)            the dashboard (AthleteStore holds its data)
(function () {
  const sb = window.supabaseClient;
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    });
    kids.flat().forEach((c) => { if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return n;
  };
  const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const lastFirst = (name) => { const p = (name || "").trim().split(/\s+/); return p.length > 1 ? `${p[p.length - 1]}, ${p.slice(0, -1).join(" ")}` : name || ""; };
  const nameKey = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
  const BC = () => window.BullpenCut;
  const store = () => window.AthleteStore; // on the dashboard

  // ---- the data: the dashboard's store when it's there, else straight from the database ----
  const data = {
    async pitchers() {
      if (store()) {
        const all = store().allAthletes().filter((a) => (a.status || "active").toLowerCase() === "active" && (a.name || "").trim());
        const p = all.filter((a) => /pitcher/i.test(a.position || "") || a.rosterGroup === "coaches");
        return (p.length ? p : all).map((a) => ({ id: a.id, name: a.name, throws: a.throws, email: a.email, heightIn: a.heightIn })).sort((a, b) => lastFirst(a.name).localeCompare(lastFirst(b.name)));
      }
      const rows = [];
      for (let from = 0; ; from += 1000) {
        const { data: page, error } = await sb.from("athletes").select("id, name:data->>name, status:data->>status, position:data->>position, throws:data->>throws, email:data->>email, height:data->heightIn, group:data->>rosterGroup").range(from, from + 999);
        if (error) throw error;
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return rows.filter((p) => (p.status || "active").toLowerCase() === "active" && (p.name || "").trim() && (/pitcher/i.test(p.position || "") || p.group === "coaches"))
        .map((p) => ({ id: /^\d+$/.test(String(p.id)) ? Number(p.id) : p.id, name: p.name, throws: p.throws, email: p.email, heightIn: Number(p.height) || null }))
        .sort((a, b) => lastFirst(a.name).localeCompare(lastFirst(b.name)));
    },
    async bullpens(id) {
      if (store()) return store().getBullpens(id).slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      const { data: rows, error } = await sb.from("assessments").select("id,data").eq("athlete_id", String(id)).eq("data->>kind", "bullpen").limit(500);
      if (error) throw error;
      return (rows || []).map((r) => ({ ...r.data, id: r.data.id || r.id })).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    },
    async save(rec) {
      if (store()) { store().saveAssessment(rec); return; }
      const res = await sb.from("assessments").upsert({ id: rec.id, athlete_id: String(rec.athleteId), data: rec });
      if (res.error) throw new Error("It didn't save: check your connection and try again.");
    },
    async me() {
      if (store() && store().currentUserEmail) return store().currentUserEmail() || "";
      const { data: d } = await sb.auth.getSession();
      return (d && d.session && d.session.user && d.session.user.email) || "";
    },
  };

  // ---- the phone app: sign in, then the queue, full screen ----
  let ctx = null;
  async function open(options) {
    ctx = { ...(ctx || {}), ...options };
    const { data: d } = await sb.auth.getSession();
    if (!d || !d.session) { signIn(); return; }
    ctx.close();
    const box = el("div");
    const layer = el("div", { class: "mc-app-layer" },
      el("div", { class: "mc-app-bar" }, el("span"), el("button", { class: "mc-app-close", "aria-label": "Close", onclick: () => { if (q.busy() && !window.confirm("The queue is still working. Stop it and close?")) return; q.stop(); layer.remove(); document.body.classList.remove("mc-app-open"); } }, "×")),
      box);
    document.body.append(layer);
    document.body.classList.add("mc-app-open");
    const q = mountQueue(box);
  }
  function signIn() {
    const sheet = (...kids) => { ctx.overlay.replaceChildren(el("div", { class: "sheet" }, el("button", { class: "close", "aria-label": "Close", onclick: ctx.close }, "×"), ...kids)); ctx.overlay.className = "overlay show"; };
    const email = el("input", { type: "email", autocomplete: "username", placeholder: "Email", "aria-label": "Email" });
    const password = el("input", { type: "password", autocomplete: "current-password", placeholder: "Password", "aria-label": "Password" });
    const msg = el("div", { class: "swap-note" });
    const go = async (e) => {
      e.preventDefault();
      msg.textContent = "Signing in…";
      const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
      if (error) { msg.textContent = error.message || "Sign-in failed."; return; }
      open({});
    };
    sheet(el("h2", null, "Sign in"), el("div", { class: "swap-coach" }, "Sign in with your dashboard account."),
      el("form", { class: "qa-signin", onsubmit: go }, email, password, msg, el("div", { class: "swap-actions" }, el("button", { class: "primary", type: "submit" }, "Sign in"))));
  }

  // ---- the queue ----
  function mountQueue(box) {
    let pitchers = null, stopped = false, working = null, wake = null;
    const entries = []; // each pitcher's: see blank()
    // where it was when the page last went away mid-step (Safari reloading a page that ran out of memory), within the hour
    let reloaded = (() => { try { const r = JSON.parse(localStorage.getItem("bpaLastStep") || "null"); localStorage.removeItem("bpaLastStep"); return r && Date.now() - r.at < 3600000 ? r : null; } catch (err) { return null; } })();
    const exp = { layout: window.VideoExport && window.VideoExport.isPhone() ? "vertical" : "horizontal", title: true, plot: true, rate: 1, auto: false, mail: true };
    const blank = () => ({
      id: uid(), p: null, sessions: null, session: null, fresh: false, file: null, url: null, scan: null, cut: null, clips: null,
      stage: "", f: 0, err: "", uploaded: false, link: "", wantVideo: false, made: null, open: "", mail: null, cancel: false,
      form: "long", // "long": the whole bullpen in one recording (the pitch finder); "pre": already cut down to the pitches
    });
    const awake = async (on) => { try { if (on && !wake && navigator.wakeLock) wake = await navigator.wakeLock.request("screen"); else if (!on && wake) { await wake.release(); wake = null; } } catch (e) { wake = null; } };
    const thrown = (e) => (e.session ? (e.session.pitches || []).slice().sort((a, b) => a.no - b.no) : []);
    // the clips found, in order onto the pitches in order (extra clips kept as spares, to line up in Check the clips)
    const clipsFrom = (e, segs) => { const r = BC().clipsOfSegs(e.session, segs); e.spare = r.spare; return r.clips; };
    const filePick = (accept, label, on, primary, disabled) => {
      const input = el("input", { type: "file", accept, hidden: true, onchange: (ev) => { const f = ev.target.files && ev.target.files[0]; ev.target.value = ""; if (f) on(f); } });
      return el("span", null, input, el("button", { type: "button", class: `bpa-btn${primary ? " primary" : ""}`, disabled, onclick: () => input.click() }, label));
    };
    // what an entry is waiting for, or doing
    const needs = (e) => (!e.p ? "Pick the pitcher" : !e.session ? "Choose his report" : !e.file ? "Choose the video" : "");
    // The whole way to the finished video, step by step: the ones done, the one going (with its own progress), and
    // the ones left. e.step is the step working now (set as each starts); the overall bar is the steps done plus this
    // one's share. (Check the clips is the coach's own step: done once the clips have been looked at.)
    const STEPS = ["Find the pitches", "Find each release", "Upload the video", "Check the clips", "Make the video", "Save it to Drive"];
    // the steps a video goes through (their numbers in STEPS): a pre-cut one has no releases to find, and its first
    // step finds the cuts
    const ks = (e) => (e.form === "pre" ? [0, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5]);
    const label = (e, k) => (k === 0 && e.form === "pre" ? "Find the cuts" : STEPS[k]);
    const stepDone = (e, k) => {
      if (working === e && e.step != null) return k < e.step;
      if (k <= 2) return !!e.uploaded;
      if (k === 3) return !!(e.checked || e.made);
      return !!e.made;
    };
    const overall = (e) => { const list = ks(e); return working === e && e.step != null ? (list.indexOf(e.step) + Math.min(1, e.f || 0)) / list.length : list.filter((k) => stepDone(e, k)).length / list.length; };
    const pct = (v) => `${Math.round(Math.max(0, Math.min(1, v || 0)) * 100)}%`;
    // the progress while it works: the whole way (every step) and the step going now, each as a number
    const busyOverall = (e) => (e.step != null ? overall(e) : e.f || 0);
    const stepName = (e) => (e.step != null ? `Step ${ks(e).indexOf(e.step) + 1} of ${ks(e).length} · ${label(e, e.step)}` : (e.stage || "").replace(/…$/, ""));
    const bar = (v, cls) => el("div", { class: `bpa-bar${cls ? ` ${cls}` : ""}`, role: "presentation" }, el("i", { style: `width:${pct(v)}` }));
    // the steps as segments: done (green), going (red), to come
    const segs = (e) => el("ol", { class: "bpa-segs", "aria-hidden": "true" }, ks(e).map((k) => el("li", { class: stepDone(e, k) ? "done" : working === e && e.step === k ? "now" : "" })));
    // the steps, a circle each: ✓ when done, the one going in red (pulsing, with its own %), then the ones left
    const stepper = (e, big) => el("ol", { class: `bpa-steps${big ? " big" : ""}` }, ks(e).map((k, i) => {
      const done = stepDone(e, k), now = working === e && e.step === k;
      return el("li", { class: done ? "done" : now ? "now" : "" }, el("b", null, done ? "✓" : i + 1), el("span", null, label(e, k)), now ? el("em", { class: "bpa-step-pct" }, pct(e.f)) : null);
    }));
    // pinned to the top of the screen while one is working, so where it's up to is always in sight; tap it to go to him
    const pin = () => {
      const e = working;
      if (!e || !e.stage) return null;
      const n = entries.indexOf(e) + 1;
      return el("button", { type: "button", class: "bpa-pin", "aria-label": "Go to the pitcher being worked on", onclick: () => { const c = box.querySelector(".bpa-step.working"); if (c) c.scrollIntoView({ behavior: "smooth", block: "start" }); } },
        el("span", { class: "bpa-pin-who" }, `${e.p ? e.p.name : "Pitcher"}${entries.length > 1 ? ` · ${n} of ${entries.length}` : ""}`),
        el("b", { class: "bpa-pin-pct" }, pct(e.f)),
        el("span", { class: "bpa-pin-text" }, `${stepName(e)} · ${pct(busyOverall(e))} of the way`),
        bar(e.f));
    };
    const status = (e) => {
      if (e.err) return el("div", null, e.file ? stepper(e) : null, el("p", { class: "bpa-err" }, e.err));
      // (the big number and bar are the step going now, the one that moves; the six steps are the segments under it.
      // The whole way as the big number crept along a sixth at a time, and it was hard to tell anything was happening.)
      if (working === e && e.stage) return el("div", { class: "bpa-prog", role: "status" },
        el("div", { class: "bpa-prog-top" },
          el("div", { class: "bpa-prog-pct" }, pct(e.f)),
          el("div", { class: "bpa-prog-what" }, el("b", { class: "bpa-prog-name" }, stepName(e)), el("span", { class: "bpa-prog-stage" }, e.stage)),
          el("button", { type: "button", class: "bpa-btn", onclick: () => { e.cancel = true; } }, "Stop")),
        bar(e.f, "big"),
        e.step != null ? segs(e) : null,
        el("div", { class: "bpa-prog-sub" }, e.step != null ? `${pct(busyOverall(e))} of the way to his finished video` : ""),
        e.step != null ? stepper(e, true) : null);
      if (needs(e)) return el("p", { class: "bpa-hint" }, `${needs(e)}.`);
      if (!e.uploaded) return el("div", null, stepper(e), el("p", { class: "bpa-hint" }, working ? "Waiting its turn." : "Ready to go."));
      const have = Object.keys(e.clips || {}).length, spare = (e.spare || []).length;
      const left = ks(e).filter((k) => !stepDone(e, k)).length;
      return el("div", null, stepper(e), bar(overall(e), left ? "" : "done"),
        el("p", { class: have < thrown(e).length ? "bpa-warn" : "bpa-done" }, `${left ? `${left} step${left === 1 ? "" : "s"} left to the finished video. ` : "Done. "}Saved: ${have} of ${thrown(e).length} pitches have a clip${spare ? `, ${spare} spare clip${spare === 1 ? "" : "s"} with no pitch` : ""}, the video's in ${e.where || "Google Drive"}.${e.cut && e.form !== "pre" && e.cut.segs.some((s) => !s.found) ? ` ${e.cut.segs.filter((s) => !s.found).length} cut around the motion (he wasn't clear in the picture).` : ""}`));
    };

    function render() {
      const parts = [pin(), el("h2", null, "Bullpen Video ", el("small", null, "a queue of pitchers"))].filter(Boolean);
      parts.push(el("p", { class: "bpa-hint" }, "Add a pitcher, his TrackMan report and his video, then the next. Long-form is one recording of his whole bullpen (a phone on a tripod, normal speed): each pitch's clip is found from 1.2 s before the release to 1.5 s after. Pre-cut is a video already edited down to the pitches: it's split where it cuts from one to the next. They're worked through one at a time: the video into Google Drive, the clips onto his bullpen. Keep this page open (on a phone, the screen on and the page in front) until it's done."));
      if (reloaded) parts.push(el("p", { class: "bpa-warn" }, `The page reloaded while it was on ${reloaded.name ? `${reloaded.name}, ` : ""}${(reloaded.stage || "").replace(/…$/, "")}${reloaded.who ? ` for ${reloaded.who}` : ""}: the phone most likely ran out of memory. Add him again; if it stops at the same step, close the other apps and Safari tabs first, or do that step on a computer.`, " ", el("button", { type: "button", class: "bpa-btn", onclick: () => { reloaded = null; render(); } }, "OK")));
      entries.forEach((e, i) => parts.push(card(e, i)));
      parts.push(el("div", { class: "bpa-row" },
        el("button", { type: "button", class: "bpa-btn primary", onclick: () => { entries.push(blank()); render(); } }, entries.length ? "+ Add another pitcher" : "+ Add a pitcher")));
      // the videos
      const VE = window.VideoExport;
      if (entries.some((e) => e.uploaded) && VE && VE.supported()) {
        const toggle = (label, on, set) => el("label", { class: "bpa-check" }, el("input", { type: "checkbox", checked: on, onchange: (ev) => { set(ev.target.checked); render(); } }), ` ${label}`);
        const left = entries.filter((e) => e.uploaded && !e.made && !e.wantVideo);
        const redo = entries.filter((e) => e.uploaded && e.made && !e.wantVideo && e.made.layout !== exp.layout);
        parts.push(el("section", { class: "bpa-step" }, el("h3", null, "The videos"),
          el("div", { class: "bpa-row" }, el("b", null, "Shape"),
            [["vertical", "Vertical (phone)"], ["horizontal", "Horizontal (TV)"]].map(([k, t]) => el("button", { type: "button", class: `bpa-btn${exp.layout === k ? " on" : ""}`, "aria-pressed": exp.layout === k ? "true" : "false", onclick: () => { exp.layout = k; render(); } }, t))),
          el("div", { class: "bpa-row" }, el("b", null, "Show"), toggle("Title card", exp.title, (on) => { exp.title = on; }), toggle("Movement plot", exp.plot, (on) => { exp.plot = on; }),
            el("select", { "aria-label": "Speed", onchange: (ev) => { exp.rate = Number(ev.target.value); } }, [[1, "Speed as filmed"], [0.5, "½ speed"], [0.25, "¼ speed"]].map(([v, t]) => el("option", { value: v, selected: exp.rate === v }, t)))),
          el("div", { class: "bpa-row" }, el("b", null, "Email"), toggle("Email each pitcher the link when his video is made", exp.mail, (on) => { exp.mail = on; })),
          el("p", { class: "bpa-hint" }, `Each is every pitch with its TrackMan numbers, made on this ${VE.isPhone() ? "phone" : "computer"} from the video here, one at a time.${VE.isPhone() ? " Save video on each then puts it in Photos." : " Each goes to your downloads."}`),
          left.length ? el("button", { type: "button", class: "bpa-btn primary", onclick: () => { left.forEach((e) => { e.wantVideo = true; }); pump(); } }, `Make every video (${left.length})`) : null,
          redo.length ? el("button", { type: "button", class: "bpa-btn", onclick: () => { redo.forEach((e) => { e.made = null; e.wantVideo = true; }); pump(); render(); } }, `Make them again: ${exp.layout} (${redo.length})`) : null));
      }
      box.replaceChildren(el("div", { class: "bpa" }, ...parts));
    }

    function card(e, i) {
      const kids = [el("h3", null, el("span", { class: "bpa-n" }, i + 1), e.p ? e.p.name : "Pitcher",
        working !== e ? el("button", { type: "button", class: "bpa-x", "aria-label": "Take this pitcher out of the queue", onclick: () => { if (e.uploaded || window.confirm("Take him out of the queue?")) { entries.splice(entries.indexOf(e), 1); if (e.url) URL.revokeObjectURL(e.url); render(); } } }, "✕") : null)];
      const locked = working === e || e.uploaded;
      // who
      if (!e.p) {
        const results = el("div", { class: "qa-list" });
        const search = el("input", { type: "search", class: "bpa-search", placeholder: "Search for a pitcher", "aria-label": "Search for a pitcher", autocomplete: "off" });
        const show = () => {
          const qs = search.value.trim().toLowerCase();
          const hits = (pitchers || []).filter((p) => !qs || p.name.toLowerCase().includes(qs)).slice(0, qs ? 8 : 5);
          results.replaceChildren(...(pitchers ? hits.map((p) => el("button", { type: "button", class: "qa-row", onclick: () => pick(e, p) }, lastFirst(p.name))) : [el("div", { class: "qa-empty" }, "Loading the pitchers…")]),
            ...(qs && pitchers && !hits.length ? [el("div", { class: "qa-empty" }, "No active pitcher matches that.")] : []));
        };
        search.addEventListener("input", show);
        show();
        kids.push(search, results);
        if (i === entries.length - 1) setTimeout(() => search.focus(), 30);
        return el("section", { class: "bpa-step" }, ...kids);
      }
      // his report
      kids.push(el("div", { class: "bpa-line" }, el("b", null, "Report"),
        e.session ? el("span", { class: "bpa-done" }, `${BC().fmtDay(e.session.date)}${e.session.facility ? ` · ${e.session.facility}` : ""} · ${thrown(e).length} pitches${e.fresh ? " (imported)" : ""}`) : null,
        !locked ? filePick("application/pdf,.pdf", e.session ? "Another PDF" : "Choose the TrackMan PDF", (f) => readReport(e, f), !e.session) : null,
        !locked && e.sessions && e.sessions.length ? el("select", { "aria-label": "Or a bullpen on file", onchange: (ev) => { const s = e.sessions.find((x) => x.id === ev.target.value); if (s) { e.session = s; e.fresh = false; e.replace = false; e.err = ""; render(); pump(); } } },
          el("option", { value: "" }, "Or one on file…"), e.sessions.slice(0, 30).map((s) => el("option", { value: s.id, selected: e.session && e.session.id === s.id && !e.fresh }, `${s.date} · ${(s.pitches || []).length} pitches${s.video && s.video.files && s.video.files.length ? " · has video" : ""}`))) : null));
      // the video: a new one (found, cut, uploaded), or, for a bullpen with its video and clips already, that one again
      const onFile = e.session && e.session.video && e.session.video.files && e.session.video.files.length === 1 && Object.keys(e.session.video.clips || {}).length ? e.session.video : null;
      if (onFile && !e.uploaded && !e.replace && working !== e) {
        const f0 = onFile.files[0];
        kids.push(el("p", { class: "bpa-hint" }, `This bullpen has its video already (${f0.name || "video"}, ${BC().mb(f0.size || 0)}) and ${Object.keys(onFile.clips).length} pitches' clips. Use it again to check the clips, make the video and email the report: choose the same video from this device (quickest), or get it from Drive.`),
          el("div", { class: "bpa-row" },
            filePick("video/*", "Choose it from this device", (f) => reuse(e, f), true),
            f0.drive || f0.path ? el("button", { type: "button", class: "bpa-btn", onclick: () => fromFile(e) }, `Get it from Drive (${BC().mb(f0.size || 0)})`) : null,
            el("button", { type: "button", class: "bpa-btn", onclick: () => { e.replace = true; render(); } }, "Replace it with a new video")));
      } else if (e.session) {
        if (onFile && !e.uploaded) kids.push(el("p", { class: "bpa-warn" }, "The new video replaces the one on file (its clips and made videos with it)."));
        // pre-cut (already edited down to the pitches) or long-form (the whole bullpen), chosen before the video
        if (!locked) kids.push(el("div", { class: "bpa-row" }, el("b", null, "Kind"),
          [["long", "Long-form (whole bullpen)"], ["pre", "Pre-cut (one clip per pitch)"]].map(([k, t]) => el("button", { type: "button", class: `bpa-btn${e.form === k ? " on" : ""}`, "aria-pressed": e.form === k ? "true" : "false", title: k === "pre" ? "Already edited down to the pitches: split where it cuts from one to the next, no pitch finder" : "One recording of the whole bullpen: the pitch finder finds each delivery and its release", onclick: () => { e.form = k; e.cut = null; render(); } }, t))));
        kids.push(el("div", { class: "bpa-line" }, el("b", null, "Video"),
          e.file ? el("span", { class: "bpa-done" }, `${e.file.name || "Video"} · ${BC().mb(e.file.size)}${e.reused ? " (the one on file)" : ""}`) : e.reused ? el("span", { class: "bpa-done" }, "The one on file, from Drive") : null,
          !locked ? filePick("video/*", e.file ? "Another video" : "Choose the video", (f) => { e.file = f; if (e.url) URL.revokeObjectURL(e.url); e.url = URL.createObjectURL(f); e.scan = null; e.cut = null; e.err = ""; render(); pump(); }, !e.file) : null));
      }
      kids.push(status(e));
      // once it's saved
      if (e.uploaded) {
        const VE = window.VideoExport;
        kids.push(el("div", { class: "bpa-row" },
          el("button", { type: "button", class: `bpa-btn${e.open === "match" ? " on" : ""}`, onclick: () => { e.open = e.open === "match" ? "" : "match"; if (e.open) e.checked = true; render(); } }, "Check the clips"),
          VE && VE.supported() ? (e.made ? el("button", { type: "button", class: `bpa-btn${e.made.tap ? " primary" : ""}`, onclick: async () => { const how = await VE.download(e.made.blob, e.made.name, { share: VE.isPhone() }); if (how !== "tap") { e.made.tap = false; e.made.files = how === "files"; } e.made.said = VE.shareError(); render(); } }, VE.isPhone() ? "Save to camera roll" : "Download again")
            : e.wantVideo ? el("span", { class: "bpa-hint" }, working === e ? "" : "Video: waiting its turn")
              : el("button", { type: "button", class: "bpa-btn", onclick: () => { e.wantVideo = true; pump(); render(); } }, "Make the video")) : null,
          !e.made && !e.wantVideo && VE && VE.isPhone() && madeOnFile(e) ? el("button", { type: "button", class: "bpa-btn", title: "Bring the video already made (in Drive) to this phone, to save it to the camera roll", onclick: () => fetchMade(e) }, `Get the ${madeOnFile(e).layout} video to save`) : null,
          e.made && VE && VE.isPhone() ? el("button", { type: "button", class: "bpa-btn", title: "The video in a tab of its own: Share there, then Save Video", onclick: () => VE.view(e.made.blob) }, "Open it") : null,
          (() => { const m = ((e.session.video && e.session.video.made) || []).find((x) => x.layout === (e.made ? e.made.layout : exp.layout)); return m && m.link ? el("a", { class: "bpa-btn bpa-a", href: m.link, target: "_blank", rel: "noopener" }, "In Drive") : null; })(),
          e.made && !e.wantVideo ? el("button", { type: "button", class: `bpa-btn${e.made.layout !== exp.layout ? " primary" : ""}`, title: "Make it again with the shape and options set below", onclick: () => { e.made = null; e.wantVideo = true; pump(); render(); } }, e.made.layout !== exp.layout ? `Make it again: ${exp.layout}` : "Make it again") : null,
          window.BullpenPdf ? el("button", { type: "button", class: `bpa-btn${e.open === "mail" ? " on" : ""}`, onclick: () => { e.open = e.open === "mail" ? "" : "mail"; if (!e.mail) e.mail = { to: e.p.email || "", body: window.BullpenPdf.mailText({ athlete: e.p, session: e.session, link: e.link }), msg: "", busy: false, sent: false }; render(); } }, "Email the report") : null));
        if (!e.made && VE && VE.supported()) kids.push(el("p", { class: "bpa-hint" }, !BC().emailOf(e.p) ? `No email on file for ${e.p.name}, so the video won't be emailed.` : exp.mail ? `When the video is made, its link is emailed to ${BC().emailOf(e.p)}.` : "The video won't be emailed (turned off below)."));
        if (e.made && e.mailed) kids.push(el("p", { class: e.mailed.ok ? "bpa-done" : "bpa-warn" }, e.mailed.msg));
        if (e.made) kids.push(el("p", { class: "bpa-done" }, e.made.tap ? `Video saved to ${e.savedTo || "Google Drive"} and his bullpen (${BC().mb(e.made.blob.size)}). For your Photos: tap Save to camera roll, then Save Video in the share sheet. No Save Video there? Tap Open it, then Share › Save Video.${e.made.said ? ` (The phone said: ${e.made.said})` : ""}` : e.made.files ? `Saved to ${e.savedTo || "Google Drive"} and his bullpen. On this phone it went to Files › Downloads instead of Photos: open it in Files, tap Share, then Save Video.` : `Video done and saved to ${e.savedTo || "Google Drive"} (on his bullpen too): ${e.made.name}, ${BC().mb(e.made.blob.size)}.`));
        if (e.open === "match") {
          // mounted once and kept (its undo history and player with it) however often the page is drawn again
          if (!e.holder) {
            e.holder = el("div", { class: "bpa-match" });
            e.matcher = BC().matchClips(e.holder, { session: { ...e.session, video: { files: [{ url: e.url }], clips: e.clips, spare: e.spare || [] } }, src: e.url, onChange: (clips, spare) => { e.clips = clips; e.spare = spare; const had = e.made; e.made = null; saveClips(e); if (had) render(); }, onRetag: (no, type) => { e.session = { ...e.session, pitches: (e.session.pitches || []).map((q) => (q.no === no ? { ...q, type, typeGuessed: false, retagged: true } : q)) }; const had = e.made; e.made = null; data.save(e.session).catch((err) => { e.err = err.message; render(); }); if (had) render(); } });
          }
          kids.push(e.holder);
        } else if (e.matcher) { e.matcher.destroy(); e.matcher = null; e.holder = null; }
        if (e.open === "mail") kids.push(mailBox(e));
      }
      return el("section", { class: `bpa-step${working === e ? " working" : ""}` }, ...kids);
    }

    // the video already made for this bullpen (kept in Drive), the newest, to bring to the phone for its camera roll
    const madeOnFile = (e) => ((e.session && e.session.video && e.session.video.made) || []).filter((m) => m.drive || m.path).sort((a, b) => (b.madeAt || "").localeCompare(a.madeAt || ""))[0] || null;
    async function fetchMade(e) {
      if (working) { e.err = "Wait for the queue to finish what it's doing, then get the video."; render(); return; }
      const m = madeOnFile(e);
      working = e; e.err = ""; e.stage = "Getting the video from Drive…"; e.f = 0; render(); awake(true);
      try {
        const url = await BC().fetchVideo(m, progress(e, "Getting the video from Drive…"));
        const blob = await fetch(url).then((r) => r.blob());
        URL.revokeObjectURL(url);
        e.made = { blob: new Blob([blob], { type: "video/mp4" }), name: m.name, tap: true, layout: m.layout };
        e.savedTo = "Google Drive";
      } catch (err) { e.err = (err && err.message) || String(err); }
      working = null; e.stage = ""; awake(false); render(); pump();
    }
    // the video a bullpen has on file, used again: its clips kept, nothing found, cut or uploaded again. From the same
    // file on this device (it should be the same size), or brought down from Drive.
    function useOnFile(e) {
      const v = e.session.video, f0 = v.files[0];
      e.uploaded = true; e.reused = true; e.err = ""; e.clips = { ...v.clips }; e.spare = [...(v.spare || [])]; e.where = f0.drive ? "Google Drive" : "the dashboard's storage"; e.link = f0.link || "";
      if (!e.link && f0.drive) BC().shareLink(f0).then((l) => { e.link = l; e.session = { ...e.session, video: { ...e.session.video, files: [{ ...f0, link: l }] } }; data.save(e.session).catch(() => {}); render(); }, () => {});
    }
    function reuse(e, f) {
      const f0 = e.session.video.files[0];
      if (f0.size && Math.abs(f.size - f0.size) > 1024 && !window.confirm(`That video is ${BC().mb(f.size)}, the one on file ${BC().mb(f0.size)}: it may not be the same video, and the saved clips' times may not line up with it. Use it anyway?`)) return;
      e.file = f; if (e.url) URL.revokeObjectURL(e.url); e.url = URL.createObjectURL(f);
      useOnFile(e); render(); pump();
    }
    async function fromFile(e) {
      if (working) { e.err = "Wait for the queue to finish what it's doing, then get it from Drive."; render(); return; }
      working = e; e.err = ""; e.stage = "Getting the video from Drive…"; e.f = 0; render(); awake(true);
      try { e.url = await BC().fetchVideo(e.session.video.files[0], progress(e, "Getting the video from Drive…")); useOnFile(e); }
      catch (err) { e.err = (err && err.message) || String(err); }
      working = null; e.stage = ""; render(); pump();
    }
    async function pick(e, p) {
      e.p = p; e.err = ""; render();
      try { e.sessions = await data.bullpens(p.id); } catch (err) { e.sessions = []; e.err = "Couldn't read his bullpens. Check your connection."; }
      render();
    }
    async function readReport(e, f) {
      e.err = ""; e.stage = ""; render();
      try {
        if (!window.TrackmanImport) throw new Error("The TrackMan reader didn't load. Reload the page.");
        const r = await window.TrackmanImport.parse(f);
        if (r.athleteName && nameKey(r.athleteName) !== nameKey(e.p.name) && !window.confirm(`The report is for ${r.athleteName}, not ${e.p.name}. Use it for ${e.p.name} anyway?`)) return;
        const first = r.pitches[0] || {};
        const dup = (e.sessions || []).find((b) => b.date === r.date && (b.pitches || []).length === r.pitches.length && ((b.pitches || [])[0] || {}).speed === first.speed);
        if (dup) { e.session = dup; e.fresh = false; }
        else {
          const rec = {
            id: `bp-${uid()}`, kind: "bullpen", athleteId: e.p.id, date: r.date, sessionType: r.sessionType, facility: r.facility,
            reportName: r.athleteName, summary: r.summary, pitches: r.pitches, source: "trackman-pdf", fileName: f.name || "",
            importedAt: new Date().toISOString(), importedBy: await data.me(), notes: "",
          };
          await data.save(rec); // the report is his bullpen now, video or not
          e.session = rec; e.fresh = true;
          e.sessions = [rec, ...(e.sessions || [])];
        }
      } catch (err) { e.err = `Couldn't read that PDF: ${(err && err.message) || err}`; }
      render();
      pump();
    }

    // ---- the work, one thing at a time: an entry's video (found, cut, uploaded, saved), then the videos asked for ----
    async function pump() {
      if (working || stopped) return;
      const next = entries.find((e) => !e.err && e.p && e.session && e.file && !e.uploaded) || entries.find((e) => e.uploaded && e.wantVideo && !e.made && !e.err);
      if (!next) { awake(false); render(); return; }
      working = next; next.cancel = false; awake(true);
      try {
        if (!next.uploaded) await process(next); else await makeVideo(next);
      } catch (err) {
        if ((err && err.message) === "cancelled") { next.err = "Stopped. Choose the video again to start it over."; next.file = null; next.wantVideo = false; }
        else next.err = (err && err.message) || String(err);
      }
      next.stage = ""; next.step = null; working = null; crumb(null); render();
      setTimeout(pump, 50);
    }
    // (Stop takes effect between the steps, and within finding the releases and making the video)
    const progress = (e, stage) => (x) => { e.stage = stage; e.f = x; paint(e); };
    // just the numbers and bars (the card's and the pinned one's), not the whole page, while it works
    const paint = (e) => {
      const b = box.querySelector(".bpa-step.working .bpa-prog"), p = box.querySelector(".bpa-pin");
      if (!b || !p || (e.step != null && !b.querySelector(`.bpa-steps li:nth-child(${ks(e).indexOf(e.step) + 1}).now`))) { render(); return; } // (a new step: the list redrawn)
      const all = pct(busyOverall(e)), now = pct(e.f);
      b.querySelector(".bpa-prog-pct").textContent = now;
      b.querySelector(".bpa-prog-name").textContent = stepName(e);
      b.querySelector(".bpa-prog-stage").textContent = e.stage;
      b.querySelector(".bpa-bar i").style.width = now;
      const sub = b.querySelector(".bpa-prog-sub");
      if (sub && e.step != null) sub.textContent = `${all} of the way to his finished video`;
      const sp = b.querySelector(".bpa-steps li.now .bpa-step-pct");
      if (sp) sp.textContent = now;
      p.querySelector(".bpa-pin-pct").textContent = now;
      p.querySelector(".bpa-pin-text").textContent = `${stepName(e)} · ${all} of the way`;
      p.querySelector(".bpa-bar i").style.width = now;
    };
    // which step is going, kept on this device as it starts: if the phone runs out of memory and Safari reloads the page,
    // the queue says where it was when it comes back
    const crumb = (e) => { try { if (e) localStorage.setItem("bpaLastStep", JSON.stringify({ who: e.p ? e.p.name : "", step: e.step, name: e.step != null ? stepName(e) : "", stage: e.stage, at: Date.now() })); else localStorage.removeItem("bpaLastStep"); } catch (err) { /* not kept */ } };
    const startStep = (e, k, stage) => { e.step = k; e.stage = stage; e.f = 0; crumb(e); render(); };
    async function process(e) {
      const pre = e.form === "pre";
      const finding = pre ? "Finding the cuts…" : "Finding the pitches…";
      startStep(e, 0, finding);
      if (!e.scan) e.scan = await BC().scanVideo(e.file, progress(e, finding));
      if (e.cancel) throw new Error("cancelled");
      if (pre) e.cut = BC().splitPreCut(e.scan, thrown(e).length); // already cut down to the pitches: split where it cuts
      else {
        startStep(e, 1, "Finding each release…");
        e.cut = await BC().cueClips(e.file, e.scan, thrown(e), { onProgress: progress(e, "Finding each release…"), cancelled: () => e.cancel });
      }
      e.clips = clipsFrom(e, e.cut.segs);
      const where = (await BC().useDrive()) ? "Google Drive" : "the dashboard's storage";
      startStep(e, 2, `Uploading ${BC().mb(e.file.size)} to ${where}…`);
      const stored = await BC().upload(e.file, e.p, e.session.id, progress(e, `Uploading ${BC().mb(e.file.size)} to ${where}…`));
      const old = e.session.video;
      const rec = { ...e.session, video: { files: [stored], clips: e.clips, spare: e.spare || [], camera: "phone", cut: e.form === "pre" ? "pre" : "long", cued: e.form !== "pre", addedAt: new Date().toISOString(), addedBy: await data.me() } };
      try { await data.save(rec); } catch (err) { BC().removeFiles({ files: [stored] }); throw err; }
      if (old && old.files && old.files.length) BC().removeFiles(old);
      e.session = rec; e.uploaded = true; e.where = where; e.link = stored.link || "";
      if (e.mail && e.link && !e.mail.sent) e.mail.body = window.BullpenPdf.mailText({ athlete: e.p, session: e.session, link: e.link });
      if (exp.auto) e.wantVideo = true;
    }
    // a change in the matching, saved a moment after the last one
    function saveClips(e) {
      clearTimeout(e.saveTimer);
      e.saveTimer = setTimeout(() => { e.session = { ...e.session, video: { ...e.session.video, clips: e.clips, spare: e.spare || [] } }; data.save(e.session).catch((err) => { e.err = err.message; render(); }); }, 600);
    }
    async function makeVideo(e) {
      const VE = window.VideoExport;
      startStep(e, 4, "Making the video…");
      const live = thrown(e).filter((q) => !q.removed && e.clips[q.no]);
      if (!live.length) throw new Error("No pitch has a clip to put in the video.");
      const local = { ...e.session, video: { files: [{ url: e.url }], clips: e.clips } };
      const segments = live.map((q, i) => BC().pitchSegment({ session: local, athlete: e.p, p: q, i, count: live.length, url: e.url, rate: exp.rate, ball: false, plot: exp.plot }));
      const blob = await VE.render({
        layout: exp.layout, fill: false, segments, cancelled: () => e.cancel,
        title: exp.title ? { lines: [e.p.name || "", `Bullpen · ${BC().fmtDay(e.session.date)}`, `${live.length} pitch${live.length === 1 ? "" : "es"}${e.session.facility ? ` · ${e.session.facility}` : ""}`] } : null,
        onProgress: (text, f) => { e.stage = text; e.f = f; paint(e); },
      });
      const name = VE.fileName(e.p.name, `bullpen-${exp.layout}`, e.session.date, blob);
      // kept in his Drive folder (shared by link) and on his bullpen before anything else, so it's saved however the
      // phone's own save goes
      const where = (await BC().useDrive()) ? "Google Drive" : "the dashboard's storage";
      startStep(e, 5, `Saving the video to ${where}…`);
      const before = e.session, madeList = await BC().saveMade(blob, name, e.p, e.session, exp.layout, progress(e, `Saving the video to ${where}…`));
      e.session = { ...e.session, video: { ...e.session.video, made: madeList } };
      await data.save(e.session);
      e.savedTo = where; e.mailed = null;
      if (exp.mail && !e.cancel) { e.stage = "Emailing the link…"; paint(e); e.mailed = await BC().emailMade(e.p, before, madeList, live.length); }
      if (e.mail && !e.mail.sent) e.mail.body = window.BullpenPdf.mailText({ athlete: e.p, session: e.session, link: e.link });
      const how = await VE.download(blob, name, { share: VE.isPhone() });
      e.made = { blob, name, tap: how === "tap", files: how === "files", layout: exp.layout };
      e.wantVideo = false;
    }

    // emailing his report (the PDF attached, the video's link in the message), from the coach's address
    function mailBox(e) {
      const m = e.mail;
      const to = el("input", { class: "bpa-in", type: "email", value: m.to, placeholder: "his email", "aria-label": "To", oninput: (ev) => { m.to = ev.target.value; } });
      const body = el("textarea", { class: "bpa-text", rows: 6, "aria-label": "Message", oninput: (ev) => { m.body = ev.target.value; } });
      body.value = m.body;
      const send = async () => {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.to.trim())) { m.msg = "Put in his email address."; render(); return; }
        m.busy = true; m.msg = "Sending…"; render();
        try {
          await window.BullpenPdf.email({ athlete: e.p, session: e.session, notes: "" }, { to: m.to.trim(), subject: `Your bullpen report · ${BC().fmtDay(e.session.date)}`, body: m.body });
          m.sent = true; m.msg = `Sent to ${m.to.trim()}.`;
        } catch (err) { m.msg = (err && err.message) || String(err); }
        m.busy = false; render();
      };
      return el("div", { class: "bpa-mail" }, el("label", { class: "bpa-line" }, el("b", null, "To"), to), body,
        el("p", { class: "bpa-hint" }, `From your own address, his bullpen report (PDF) attached${e.link ? ", the video's link in the message (anyone with it can watch)" : ""}.`),
        el("div", { class: "bpa-row" }, el("button", { type: "button", class: "bpa-btn primary", disabled: m.busy || m.sent, onclick: send }, m.sent ? "Sent" : "Send it"), m.msg ? el("span", { class: "bpa-hint", role: "status" }, m.msg) : null));
    }

    entries.push(blank());
    render();
    data.pitchers().then((list) => { pitchers = list; render(); }, () => { pitchers = []; entries[0].err = "Couldn't load the pitchers. Check your connection and try again."; render(); });
    return { busy: () => !!working, stop: () => { stopped = true; entries.forEach((e) => { e.cancel = true; if (e.matcher) e.matcher.destroy(); if (e.url) URL.revokeObjectURL(e.url); }); awake(false); } };
  }

  window.BullpenApp = { open, mountQueue };
})();
