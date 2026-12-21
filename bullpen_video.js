// Bullpen video — Edgertronic or phone clips synced to a bullpen's pitches (bullpens.js). The clips are kept in the
// company's Google Drive once that's set up (api/drive-video.js: any size, a folder per athlete), otherwise in the
// private "bullpen-videos" storage bucket (supabase/migration_031_bullpen_videos.sql), watched through links that last
// an hour. A session's record carries video: { files: [{ path | drive, name, size }], clips: { [pitch no]: { f, start, end } } }:
// f is which file holds the pitch, start/end (seconds) its stretch of that file when one long video holds them all.
// Two ways in:
//   one clip per pitch, as the Edgertronic saves them: matched to the pitches in order, by file name
//   one long video: scanned in the browser for its cuts (the jump from one frame to the next where a clip ends and
//     the next begins) and split there without re-encoding; each pitch just plays its own stretch
// Every pitch thrown is matched, taken-out ones too (they were still filmed). A clip that lands on the wrong pitch (a
// missed trigger, an extra clip) is fixed from the player by moving it, and every clip after it, a pitch either way.
//   window.BullpenVideo = { VideoBar, PitchVideo, CameraButton, removeFiles, hasClip }
// (keeping the video, finding the pitches and the export's panel are in bullpen_cut.js, shared with the phone app)
(function () {
  const { useState, useRef, useEffect } = React;
  const mb = (n) => `${Math.round(n / 1048576)} MB`;
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  const pitchNos = (session) => (session.pitches || []).map((p) => p.no).sort((a, b) => a - b);
  const hasClip = (session, no) => !!(session && session.video && session.video.clips && session.video.clips[no]);
  // the parts without React, shared with the phone app (bullpen_cut.js)
  const { upload, removeFiles, linkOf, useDrive, scanVideo, splitByMotion, splitAt, isLongForm, cueClips, fmtDay } = window.BullpenCut;

  const CAMERAS = [["edgertronic", "Edgertronic"], ["phone", "Phone"]];
  // what kind of video it is, whatever the camera: pre-cut (clips edited together, split where the picture jumps) or
  // long-form (the whole bullpen recorded, each pitch found by the pitch finder), or individual clips (a file per pitch,
  // added onto the pitch picked, one at a time or several in order)
  const FORMS = [["pre", "Pre-cut video (pitches edited together)"], ["long", "Long-form video (the whole bullpen)"], ["each", "Individual clips (one file per pitch)"]];

  // ---- adding video to a session ---------------------------------------------------------------------------------
  // The progress while a video is worked on, big enough to see across the room: the step going now as a big number
  // and a thick moving bar, which step of how many, and keep the tab open. `text` is the step as it's said
  // ("Step 2 of 3 · Finding each release… 37%"), or `f` (0 to 1) gives the share done.
  function BusyCard({ text, f, onCancel }) {
    const m = /^(?:Step (\d+) of (\d+) · )?(.*?)(?:…?\s*(\d+)%)?$/.exec(String(text || "").trim()) || [];
    const step = m[1] ? Number(m[1]) : null, steps = m[2] ? Number(m[2]) : null, what = (m[3] || text || "").replace(/…$/, "");
    const share = f != null ? Math.max(0, Math.min(1, f)) : m[4] != null ? Number(m[4]) / 100 : null;
    return (
      <div className="bp-busy-card" role="status" aria-live="polite">
        <div className="bp-busy-top">
          <div className="bp-busy-pct">{share != null ? `${Math.round(share * 100)}%` : <span className="bp-busy-spin" aria-hidden="true" />}</div>
          <div className="bp-busy-what">
            <b>{what}…</b>
            <span>{step ? `Step ${step} of ${steps} · ` : ""}Working on the video. Keep this tab open.</span>
          </div>
          {onCancel ? <button type="button" className="btn btn-small-grey" onClick={onCancel}>Cancel</button> : null}
        </div>
        <div className={`bp-busy-bar${share == null ? " unknown" : ""}`}><i style={{ width: share != null ? `${Math.max(2, share * 100)}%` : "100%" }} /></div>
        {steps ? <ol className="bp-busy-steps" aria-hidden="true">{Array.from({ length: steps }, (_, k) => <li key={k} className={k + 1 < step ? "done" : k + 1 === step ? "now" : ""} />)}</ol> : null}
      </div>
    );
  }

  function VideoBar({ session, athlete, onSave, onRetag }) {
    const nos = pitchNos(session);
    const video = session.video && session.video.files && session.video.files.length ? session.video : null;
    const matched = video ? nos.filter((n) => video.clips[n]).length : 0;
    const fileRef = useRef(null);
    const [plan, setPlan] = useState(null); // { kind: "many", files } | { kind: "one", file, scan, n }
    const [busy, setBusy] = useState("");
    const [msg, setMsg] = useState("");
    const [camera, setCamera] = useState((video && video.camera) || "edgertronic");
    const [form, setForm] = useState(video ? (video.cut === "each" ? "each" : isLongForm(video) ? "long" : "pre") : "pre");
    const long = form === "long";
    const [exporting, setExporting] = useState(false);
    const [matching, setMatching] = useState(false);
    // the first pitch without a clip yet (where individual clips start), else the first pitch
    const firstOpen = () => { const n = nos.find((x) => !(video && video.clips && video.clips[x])); return n != null ? n : nos[0]; };
    const pick = async (e) => {
      const files = [...(e.target.files || [])].filter((f) => /^video\//i.test(f.type || "video/") || /\.(mov|mp4|m4v)$/i.test(f.name));
      e.target.value = "";
      setMsg("");
      if (!files.length) return;
      // individual clips: one file per pitch, added onto the pitches from the one picked, the others' clips kept
      if (form === "each") { setPlan({ kind: "each", files: files.sort(byName), from: firstOpen() }); return; }
      if (files.length > 1 || nos.length <= 1) { setPlan({ kind: "many", files: files.sort(byName) }); return; }
      const steps = long ? 3 : 2; // (finding them, the releases in a long-form video, then uploading)
      const finding = `Step 1 of ${steps} · ${long ? "Finding the pitches" : "Finding the cuts"}`;
      setBusy(`${finding}… 0%`);
      try {
        const scan = await scanVideo(files[0], (p) => setBusy(`${finding}… ${Math.round(p * 100)}%`));
        // pre-cut: split at its cuts, as many clips as the video seems to have when that's close to the report's count
        if (!long) { setPlan({ kind: "one", file: files[0], scan, n: window.BullpenCut.splitPreCut(scan, nos.length).n, cued: null }); setBusy(""); return; }
        // long-form: each pitch from 1.2 s before its release to 1.5 s after (the pose model)
        let cued = null;
        {
          const thrown = (session.pitches || []).slice().sort((a, b) => a.no - b.no);
          setBusy(`Step 2 of ${steps} · Finding each release… 0%`);
          cued = await cueClips(files[0], scan, thrown, { onProgress: (p) => setBusy(`Step 2 of ${steps} · Finding each release… ${Math.round(p * 100)}%`) }).then((c) => ({ ...c, n: thrown.length, clear: 99 }), () => null);
        }
        setPlan({ kind: "one", file: files[0], scan, n: nos.length, cued });
      } catch (err) { setMsg(err.message || String(err)); }
      setBusy("");
    };
    const split = plan && plan.kind === "one" ? (long ? (plan.cued && plan.cued.n === plan.n ? plan.cued : splitByMotion(plan.scan, plan.n)) : splitAt(plan.scan, plan.n)) : null;
    // the pitches individual clips go onto: from the one picked, one each, in order
    const eachNos = () => { const i = Math.max(0, nos.indexOf(plan.from)); return nos.slice(i, i + plan.files.length); };
    // each pitch's clip: the files in order (from file `base` on), or the stretches of the one video
    const clipsFor = (files, base = 0) => {
      const clips = {};
      if (plan.kind === "many") nos.forEach((n, i) => { if (i < files.length) clips[n] = { f: i }; });
      else if (plan.kind === "each") eachNos().forEach((n, i) => { clips[n] = { f: base + i }; });
      else return window.BullpenCut.clipsOfSegs(session, split.segs).clips;
      return clips;
    };
    // the clips found past the last pitch (more found than the report has): kept, to line up in Match clips to pitches
    const spareFor = () => (plan && plan.kind === "one" ? window.BullpenCut.clipsOfSegs(session, split.segs).spare : []);
    // Export without uploading: the video stays on this device, read from the file chosen (any size), only for
    // making the MP4; nothing is added to the bullpen
    const [local, setLocal] = useState(null);
    const exportLocal = () => {
      const files = (plan.kind === "one" ? [plan.file] : plan.files).map((f) => ({ url: URL.createObjectURL(f), name: f.name, size: f.size }));
      setLocal({ files, clips: clipsFor(files), camera });
    };
    const closeLocal = () => { local.files.forEach((f) => URL.revokeObjectURL(f.url)); setLocal(null); };
    const save = async () => {
      const files = plan.kind === "one" ? [plan.file] : plan.kind === "each" ? plan.files.slice(0, eachNos().length) : plan.files;
      const stored = [];
      try {
        for (let i = 0; i < files.length; i++) {
          const where = (await useDrive()) ? " to Google Drive" : "";
          const label = files.length > 1 ? `Uploading ${i + 1} of ${files.length}${where}` : `${plan.kind === "one" ? `Last step (${long ? 3 : 2} of ${long ? 3 : 2}) · ` : ""}Uploading ${mb(files[0].size)}${where}`;
          setBusy(`${label}…`);
          stored.push(await upload(files[i], athlete, session.id, (f) => setBusy(`${label}… ${Math.round(f * 100)}%`)));
        }
      } catch (err) {
        await removeFiles({ files: stored });
        setBusy(""); setMsg(err.message || String(err));
        return;
      }
      // individual clips: added to the video already here (its other pitches' clips kept); a file no clip uses any more
      // (a pitch given a new clip) is deleted, and the clips renumbered onto the files left
      if (plan.kind === "each") {
        const all = [...((video && video.files) || []), ...stored];
        const add = clipsFor(stored, all.length - stored.length);
        const merged = { ...((video && video.clips) || {}), ...add }, spareOld = (video && video.spare) || [];
        const used = new Set([...Object.values(merged), ...spareOld].map((c) => c.f || 0));
        const keep = all.map((f, i) => i).filter((i) => used.has(i)), at = new Map(keep.map((i, k) => [i, k]));
        const re = (c) => ({ ...c, f: at.get(c.f || 0) });
        const clips = {};
        Object.keys(merged).forEach((n) => { clips[n] = re(merged[n]); });
        const gone = all.filter((f, i) => !used.has(i));
        onSave({ ...(video || {}), files: keep.map((i) => all[i]), clips, spare: spareOld.map(re), camera, cut: video && video.cut !== "each" ? video.cut || (video.camera === "phone" ? "long" : "pre") : "each", addedAt: (video && video.addedAt) || new Date().toISOString(), addedBy: (video && video.addedBy) || (window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "" });
        if (gone.length) removeFiles({ files: gone });
        setPlan(null); setBusy("");
        const got = Object.keys(add).map(Number).sort((a, b) => a - b);
        setMsg(`${got.length === 1 ? `Pitch ${got[0]} has its clip` : `Pitches ${got[0]} to ${got[got.length - 1]} have their clips`}: ${nos.filter((n) => clips[n]).length} of ${nos.length} pitches have a clip.${nos.some((n) => !clips[n]) ? ` Add video again for the next one (it starts at pitch ${nos.find((n) => !clips[n])}).` : ""}`);
        return;
      }
      const clips = clipsFor(stored), spare = spareFor();
      const old = video;
      onSave({ files: stored, clips, spare, camera, cut: plan.kind === "one" ? form : "pre", addedAt: new Date().toISOString(), addedBy: (window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "" });
      if (old) removeFiles(old);
      setPlan(null); setBusy("");
      setMsg(`Video added: ${Object.keys(clips).length} of ${nos.length} pitches have a clip${spare.length ? `, and ${spare.length} more clip${spare.length === 1 ? " was" : "s were"} found than pitches (kept as spares)` : ""}. ${spare.length || Object.keys(clips).length < nos.length ? "Use Match clips to pitches to line them up." : "Click 🎥 on a pitch to watch it."}`);
    };
    // a phone video already saved (in Drive): each delivery found again from the copy kept there, with the finding as it
    // is now (after it cut coaching moments, or missed pitches), and the clips replaced; the video isn't uploaded again
    // (as "pre": the saved video was pre-cut after all, so it's split at its cuts instead, no pitch finder)
    const recut = async (as) => {
      const pre = as === "pre", steps = pre ? 2 : 3;
      const ok = await window.askConfirm(pre
        ? { title: "Split it at its cuts?", text: "For a video already edited down to the pitches: the saved video is read again and split where it cuts from one pitch to the next, in order onto the report's pitches, and this bullpen's clips are replaced (any matching done by hand is lost). The video stays as it is. Videos already made from it aren't changed: export again afterward.", ok: "Split at its cuts" }
        : { title: "Find the pitches again?", text: "The saved video is read again to find each delivery, and this bullpen's clips are replaced (any matching done by hand is lost). The video stays as it is. Videos already made from it aren't changed: export again afterward.", ok: "Find them again" });
      if (!ok) return;
      setMsg("");
      let url = null;
      try {
        const getting = `Step 1 of ${steps} · Getting the saved video`;
        setBusy(`${getting}… 0%`);
        url = await window.BullpenCut.fetchVideo(video.files[0], (f) => setBusy(`${getting}… ${Math.round(f * 100)}%`));
        const finding = `Step 2 of ${steps} · ${pre ? "Finding the cuts" : "Finding the pitches"}`;
        setBusy(`${finding}… 0%`);
        const scan = await scanVideo(url, (p) => setBusy(`${finding}… ${Math.round(p * 100)}%`));
        if (pre) {
          const sp = window.BullpenCut.splitPreCut(scan, nos.length);
          const { clips, spare } = window.BullpenCut.clipsOfSegs(session, sp.segs);
          onSave({ ...video, clips, spare, cut: "pre" });
          setForm("pre");
          setMsg(`Split at its cuts: ${sp.segs.length} clip${sp.segs.length === 1 ? "" : "s"} for ${nos.length} pitches${spare.length ? ` (${spare.length} more than the pitches: kept as spares)` : sp.segs.length < nos.length ? ` (${nos.length - sp.segs.length} pitch${nos.length - sp.segs.length === 1 ? " has" : "es have"} no clip)` : ""}. Check them in Match clips to pitches.`);
          return;
        }
        const thrown = (session.pitches || []).slice().sort((a, b) => a.no - b.no);
        setBusy("Step 3 of 3 · Finding each release… 0%");
        const cued = await cueClips(url, scan, thrown, { onProgress: (p) => setBusy(`Step 3 of 3 · Finding each release… ${Math.round(p * 100)}%`) });
        const { clips, spare } = window.BullpenCut.clipsOfSegs(session, cued.segs);
        onSave({ ...video, clips, spare, cut: "long" });
        setForm("long");
        setMsg(`Found ${cued.segs.length} deliver${cued.segs.length === 1 ? "y" : "ies"} for ${nos.length} pitches${spare.length ? ` (${spare.length} more than the pitches: kept as spares)` : ""}. Check them in Match clips to pitches.`);
      } catch (err) { setMsg(err.message || String(err)); }
      finally { if (url && url.startsWith("blob:")) URL.revokeObjectURL(url); setBusy(""); }
    };
    // his folder in Google Drive, in a new tab (opened before asking for the link, so it isn't taken for a pop-up)
    const openDrive = async () => {
      const tab = window.open("", "_blank");
      try {
        const link = await window.BullpenCut.driveFolder(athlete.id);
        if (tab) tab.location.href = link; else window.location.href = link;
      } catch (err) { if (tab) tab.close(); setMsg(err.message || String(err)); }
    };
    const drop = async () => {
      const ok = await window.askConfirm({ title: "Remove this bullpen's video?", text: "The clips are deleted from storage. The pitches and their numbers stay.", ok: "Remove video", danger: true });
      if (!ok) return;
      onSave(null);
      removeFiles(video);
      setMsg("Video removed.");
    };
    return (
      <div className="bp-video-bar no-print">
        <span className="bp-video-label"><CamIcon /> {video ? `${(CAMERAS.find((c) => c[0] === (video.camera || "edgertronic")) || CAMERAS[0])[1]} video` : "Video"}</span>
        {video
          ? <span className="timestamp-note">{video.files.length === 1 && nos.length > 1 && video.cut !== "each" ? (isLongForm(video) ? "One long video, split at each delivery" : "One pre-cut video, split at its cuts") : `${video.files.length} clip${video.files.length === 1 ? "" : "s"}`} · {matched} of {nos.length} pitches have a clip</span>
          : !plan && !busy && <span className="timestamp-note">Pick Pre-cut for a video already edited down to the pitches (split where it cuts from one to the next), or Long-form for one recording of the whole bullpen (the pitch finder finds each delivery). Individual clips: one file per pitch, onto the pitch you pick (one at a time, or several in order). To make a video without uploading (any size), choose the file, then Export without uploading.</span>}
        {!plan && !busy && (
          <select className="bp-tag" value={camera} aria-label="Which camera" title="Which camera filmed it (an Edgertronic video can show the ball's spin in the exported video)" onChange={(e) => { const v = e.target.value; setCamera(v); if (!video) setForm((f) => (f === "each" ? f : v === "phone" ? "long" : "pre")); }}>
            {CAMERAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
        {!plan && !busy && (
          <select className="bp-tag" value={form} aria-label="Pre-cut or long-form" title="Pre-cut: already edited down to the pitches, split where it cuts from one to the next. Long-form: the whole bullpen in one recording, each pitch found by the pitch finder." onChange={(e) => setForm(e.target.value)}>
            {FORMS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
        {!plan && !busy && <button type="button" className="btn btn-secondary" onClick={() => fileRef.current && fileRef.current.click()}>{form === "each" ? "Add clips" : video ? "Replace video" : "Add video"}</button>}
        {video && !plan && !busy && window.VideoExport && <button type="button" className="btn btn-primary" title="Make an MP4 of the pitches with their TrackMan numbers beside them, to download" onClick={() => setExporting(true)}>Export video</button>}
        {video && !plan && !busy && <button type="button" className="btn btn-small-grey" onClick={drop}>Remove video</button>}
        {video && video.files.length === 1 && video.cut !== "each" && nos.length > 1 && !plan && !busy && <button type="button" className="btn btn-secondary" title="The clips beside the pitches, to move, delete or put gaps in, with undo" onClick={() => setMatching(true)}>Match clips to pitches</button>}
        {video && !plan && !busy && (video.made || []).some((m) => m.link) && <span className="timestamp-note">Made: {(video.made || []).filter((m) => m.link).map((m, i) => <React.Fragment key={m.drive || i}>{i ? " · " : ""}<a href={m.link} target="_blank" rel="noopener">{m.layout === "vertical" ? "vertical" : "horizontal"} video</a></React.Fragment>)} (in Drive)</span>}
        {video && !plan && !busy && video.cut !== "each" && video.files.length === 1 && (video.files[0].drive || video.files[0].path) && nos.length > 1 && (isLongForm(video)
          ? <React.Fragment>
            <button type="button" className="btn btn-secondary" title="Read the saved video again to find each delivery (it cut moments that weren't pitches, or missed some), and replace the clips" onClick={() => recut("long")}>Find the pitches again</button>
            <button type="button" className="btn btn-secondary" title="The video was already edited down to the pitches: split it where it cuts from one to the next instead, and replace the clips" onClick={() => recut("pre")}>It's pre-cut: split at its cuts</button>
          </React.Fragment>
          : <button type="button" className="btn btn-small-grey" title="The video is one recording of the whole bullpen: find each delivery with the pitch finder instead, and replace the clips" onClick={() => recut("long")}>It's long-form: find the pitches</button>)}
        {video && !plan && !busy && video.files.some((f) => f.drive) && <button type="button" className="btn btn-small-grey" title="His folder in Google Drive: the bullpen video, the videos made from it and his other exports. Every DST coach can open it." onClick={openDrive}>Open in Google Drive</button>}
        {exporting && <ExportDialog session={session} athlete={athlete} onMade={(made) => onSave({ ...video, made })} onClose={() => setExporting(false)} />}
        {matching && <ClipMatcher session={session} onRetag={onRetag} onSave={(clips, spare) => { onSave({ ...video, clips, spare }); setMsg(`Matching saved: ${Object.keys(clips).length} of ${nos.length} pitches have a clip${spare.length ? `, ${spare.length} spare clip${spare.length === 1 ? "" : "s"} with no pitch` : ""}.`); }} onClose={() => setMatching(false)} />}
        <input ref={fileRef} type="file" accept="video/*,.mov,.mp4,.m4v" multiple hidden onChange={pick} />
        {busy && <BusyCard text={busy} />}
        {msg && !busy && <span className="assess-row-note" role="status">{msg}</span>}
        {plan && !busy && (
          <div className="bp-video-plan">
            {plan.kind === "each" ? (
              <React.Fragment>
                <p>
                  <b>{plan.files.length === 1 ? plan.files[0].name : `${plan.files.length} clips`}</b> ({mb(plan.files.reduce((n, f) => n + f.size, 0))}) onto pitch
                  {" "}<select className="bp-tag" value={plan.from} aria-label="The pitch it's for" onChange={(e) => setPlan({ ...plan, from: Number(e.target.value) })}>
                    {nos.map((n) => { const p = (session.pitches || []).find((q) => q.no === n) || {}; return <option key={n} value={n}>{`#${n}${p.type ? ` ${p.type}` : ""}${p.speed != null ? ` · ${Number(p.speed).toFixed(1)}` : ""}${video && video.clips && video.clips[n] ? " (has a clip)" : ""}`}</option>; })}
                  </select>
                  {plan.files.length > 1 ? " onward, one pitch each in order by file name." : "."}
                  {eachNos().some((n) => video && video.clips && video.clips[n]) && <span className="bp-video-warn"> {eachNos().filter((n) => video.clips[n]).map((n) => `#${n}`).join(", ")} already {eachNos().filter((n) => video.clips[n]).length === 1 ? "has a clip: it's" : "have clips: they're"} replaced.</span>}
                  {eachNos().length < plan.files.length && <span className="bp-video-warn"> Only {eachNos().length} pitch{eachNos().length === 1 ? " is" : "es are"} left from there, so the last {plan.files.length - eachNos().length} file{plan.files.length - eachNos().length === 1 ? " isn't" : "s aren't"} added.</span>}
                </p>
                {plan.files.length > 1 && <p className="timestamp-note">{plan.files.slice(0, eachNos().length).map((f, i) => `#${eachNos()[i]} ← ${f.name}`).join(" · ")}</p>}
              </React.Fragment>
            ) : plan.kind === "many" ? (
              <p>
                <b>{plan.files.length} clip{plan.files.length === 1 ? "" : "s"} for {nos.length} pitch{nos.length === 1 ? "" : "es"}</b>, matched in order by file name ({plan.files[0].name}{plan.files.length > 1 ? ` to ${plan.files[plan.files.length - 1].name}` : ""}; {mb(plan.files.reduce((n, f) => n + f.size, 0))}).
                {plan.files.length !== nos.length && <span className="bp-video-warn"> The counts don't match: the first {Math.min(plan.files.length, nos.length)} pitches get a clip{plan.files.length > nos.length ? " and the extra clips go unused" : ""}. If one was missed, move clips from the player afterward.</span>}
              </p>
            ) : (
              <React.Fragment>
                <p>
                  <b>{plan.file.name}</b> ({mb(plan.file.size)}, {Math.round(plan.scan.dur)} s): split into
                  {" "}<input type="number" className="bp-video-n" min={1} max={300} value={plan.n} aria-label="Clips in the video" onChange={(e) => setPlan({ ...plan, n: Math.max(1, Math.min(300, Number(e.target.value) || 1)) })} />{" "}
                  clips for {nos.length} pitches.
                  {long
                    ? <span className="bp-video-warn"> {split === plan.cued ? `Each pitch runs from 1.2 s before its release to 1.5 s after (${split.segs.filter((s) => s.found).length} found from the release${split.segs.some((s) => !s.found) ? ", the rest around the motion" : ""})` : "Each pitch is found by the motion of the delivery (2.5 s before it to 1.5 s after)"}{split.seems < plan.n ? `, and only ${split.seems} were found` : ""}: check a few after it's added, and move clips from the player if one is off.</span>
                    : <React.Fragment>
                      {split.seems !== plan.n && <span className="bp-video-warn"> The video looks like it has about {split.seems} clips. <button type="button" className="bp-link" onClick={() => setPlan({ ...plan, n: split.seems })}>Use {split.seems}</button></span>}
                      {split.seems === plan.n && split.clear < 2 && <span className="bp-video-warn"> Some cuts are faint, so check a few pitches after it's added.</span>}
                    </React.Fragment>}
                </p>
                <p className="timestamp-note">Clip lengths: {split.segs.map((s) => `${(s.end - s.start).toFixed(1)}s`).join(", ")}</p>
              </React.Fragment>
            )}
            <div className="bp-video-actions">
              <button type="button" className="btn btn-primary" onClick={save}>Add to this bullpen</button>
              {window.VideoExport && <button type="button" className="btn btn-secondary" title="Make an MP4 with the TrackMan numbers straight from this file, without uploading it (any size; nothing is kept)" onClick={exportLocal}>Export without uploading</button>}
              <button type="button" className="btn btn-secondary" onClick={() => setPlan(null)}>Cancel</button>
            </div>
            {local && <ExportDialog session={{ ...session, video: { ...local, made: (video && video.made) || [] } }} athlete={athlete} onMade={(made) => onSave({ ...(video || { files: [], clips: {} }), made })} onClose={closeLocal} />}
          </div>
        )}
      </div>
    );
  }

  // ---- an MP4 of the bullpen, to download ----------------------------------------------------------------------------
  // The pitches picked, one after another, each with its TrackMan numbers in a panel (on the right, or along the bottom
  // for a phone), the DST logo, and for an Edgertronic video the pitch's ball spinning as Pitch Design draws it and
  // where its movement sits among the session's. Made in the browser when asked (video_export.js) and downloaded;
  // nothing is stored.
  // the pitch numbers typed ("3, 7, 12-15"), or null for any
  const parseNos = (text) => {
    const s = String(text || "").trim();
    if (!s) return null;
    const out = new Set();
    s.split(/[,\s]+/).forEach((part) => { const m = part.match(/^(\d+)(?:-(\d+))?$/); if (!m) return; const a = Number(m[1]), b = Number(m[2] || m[1]); for (let k = Math.min(a, b); k <= Math.max(a, b); k++) out.add(k); });
    return out;
  };
  function ExportDialog({ session, athlete, onMade, onClose }) {
    const B = window.BullpenBall, VE = window.VideoExport;
    const phone = (session.video && session.video.camera) === "phone";
    const live = (session.pitches || []).filter((p) => !p.removed && hasClip(session, p.no)).sort((a, b) => a.no - b.no);
    const types = [...new Set(live.map((p) => p.type || "Untagged"))];
    const [layout, setLayout] = useState(VE && VE.isPhone() ? "vertical" : "horizontal");
    const [onTypes, setOnTypes] = useState(() => new Set(types));
    const [only, setOnly] = useState("");
    const [rate, setRate] = useState(1);
    const [ball, setBall] = useState(!phone);
    const [plot, setPlot] = useState(true);
    const [title, setTitle] = useState(true);
    const [fill, setFill] = useState(false);
    const mailTo = window.BullpenCut.emailOf(athlete);
    const [mail, setMail] = useState(true); // emailed to him by itself once it's saved, when his email is on file
    // a tall video (a phone held upright) suits the vertical shape: start there unless it's been picked
    const picked = useRef(false);
    useEffect(() => {
      const first = live[0] && session.video.files[session.video.clips[live[0].no].f];
      if (!first) return undefined;
      let off = false;
      linkOf(first).then((u) => {
        const v = document.createElement("video");
        v.preload = "metadata"; v.muted = true;
        v.onloadedmetadata = () => { if (!off && !picked.current && v.videoHeight > v.videoWidth) setLayout("vertical"); v.removeAttribute("src"); v.load(); };
        v.src = u;
      }, () => {});
      return () => { off = true; };
    }, []); // eslint-disable-line
    const [busy, setBusy] = useState(null); // { text, f }
    const [err, setErr] = useState("");
    const [made, setMade] = useState(null); // { blob, name }
    const stop = useRef(false);
    const nos = parseNos(only);
    const chosen = live.filter((p) => onTypes.has(p.type || "Untagged") && (!nos || nos.has(p.no)));
    const color = window.BullpenCut.colorOf;
    const go = async () => {
      setErr(""); setMade(null); stop.current = false;
      setBusy({ text: "Getting the clips…", f: 0 });
      try {
        const segments = [];
        for (let i = 0; i < chosen.length; i++) {
          const p = chosen[i], file = session.video.files[session.video.clips[p.no].f];
          segments.push(window.BullpenCut.pitchSegment({ session, athlete, p, i, count: chosen.length, url: await linkOf(file), rate, ball, plot }));
        }
        const blob = await VE.render({
          layout, fill, segments, cancelled: () => stop.current,
          title: title ? { lines: [athlete.name || "", `Bullpen · ${fmtDay(session.date)}`, `${chosen.length} pitch${chosen.length === 1 ? "" : "es"}${session.facility ? ` · ${session.facility}` : ""}`] } : null,
          onProgress: (text, f) => setBusy({ text, f }),
        });
        const name = VE.fileName(athlete.name, `bullpen-${layout}`, session.date, blob);
        // kept in his Drive folder (shared by link) and on his bullpen first, however the download or phone save goes
        let savedTo = "", mailed = null;
        if (onMade && window.BullpenCut) {
          const where = (await useDrive()) ? "Google Drive" : "the dashboard's storage";
          setBusy({ text: `Saving the video to ${where}…`, f: 0 });
          const madeList = await window.BullpenCut.saveMade(blob, name, athlete, session, layout, (f) => setBusy({ text: `Saving the video to ${where}…`, f }));
          onMade(madeList);
          savedTo = where;
          if (mail && !stop.current) {
            setBusy({ text: "Emailing the link…", f: 1 });
            mailed = await window.BullpenCut.emailMade(athlete, session, madeList, chosen.length);
          }
        }
        setBusy(null);
        // (a phone that won't open its share sheet this long after the tap gets a Save video button instead)
        const how = await VE.download(blob, name, { share: VE.isPhone() });
        setMade({ blob, name, tap: how === "tap", files: how === "files", savedTo, mailed });
      } catch (e) {
        setBusy(null);
        if ((e && e.message) !== "cancelled") setErr((e && e.message) || String(e));
      }
    };
    const box = (label, on, set, title2) => <label className="bp-video-loop" title={title2}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}</label>;
    return ReactDOM.createPortal(
      <div className="bp-zoom" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
        <div className="bp-zoom-card bp-export-card" role="dialog" aria-label="Export a video of this bullpen">
          <div className="bp-zoom-head">
            <h3 className="bp-video-title">Export video <small>{athlete.name} · {fmtDay(session.date)}</small></h3>
            <button type="button" className="bp-mod-btn bp-zoom-close" disabled={!!busy} onClick={onClose}>✕ Close</button>
          </div>
          {!VE || !VE.supported() ? <p className="assess-row-note">This browser can't make videos. Use Chrome or Edge on a computer, Chrome on Android, or a recent iPhone.</p> : (
            <div className="bp-export">
              <div className="bp-export-row">
                <b>Shape</b>
                <span className="bp-export-seg">
                  {[["horizontal", "Horizontal", "16:9, numbers on the right: a computer or TV"], ["vertical", "Vertical", "9:16, numbers along the bottom: a phone"]].map(([k, l, t]) => <button key={k} type="button" className={`bp-mod-btn${layout === k ? " on" : ""}`} aria-pressed={layout === k} title={t} onClick={() => { picked.current = true; setLayout(k); }}>{l}</button>)}
                </span>
              </div>
              <div className="bp-export-row">
                <b>Pitches</b>
                {types.map((t) => <label key={t} className="bp-video-loop" style={{ color: color(t) }}><input type="checkbox" checked={onTypes.has(t)} onChange={(e) => { const n = new Set(onTypes); if (e.target.checked) n.add(t); else n.delete(t); setOnTypes(n); }} /> {t} ({live.filter((p) => (p.type || "Untagged") === t).length})</label>)}
                <input className="bp-export-only" value={only} placeholder="Only #: 3, 7, 12-15" aria-label="Only these pitch numbers" onChange={(e) => setOnly(e.target.value)} />
              </div>
              <div className="bp-export-row">
                <b>Show</b>
                {box("Title card", title, setTitle, "Two seconds of his name, the date and the pitches first")}
                {box("The ball spinning", ball, setBall, "Each pitch's spin as Pitch Design draws it (made for Edgertronic video)")}
                {box("Movement plot", plot, setPlot, "Where this pitch's IVB and HB sit among the session's")}
                {box("Fill the frame", fill, setFill, "Zoom the video in to fill its area, trimming the edges, instead of showing all of it with bars beside it")}
                <select className="bp-tag" value={rate} aria-label="Speed" onChange={(e) => setRate(Number(e.target.value))}>
                  <option value={1}>Speed as filmed</option><option value={0.5}>½ speed</option><option value={0.25}>¼ speed</option>
                </select>
              </div>
              <div className="bp-export-row">
                <b>Email</b>
                {!onMade ? <span className="timestamp-note">Not emailed: this video is only downloaded, so it has no link to send.</span> : mailTo ? box(`Email the link to ${athlete.name} (${mailTo}) when it's done`, mail, setMail, "Sent by itself from your own address once the video is saved. Untick it for a video that's only for you.")
                  : <span className="timestamp-note">No email on file for {athlete.name}, so it won't be emailed.</span>}
              </div>
              <p className="timestamp-note">{chosen.length} pitch{chosen.length === 1 ? "" : "es"} with video. It's made on this {VE.isPhone() ? "phone" : "computer"} (about as long as the video runs, a little longer if this window is behind another; keep this tab open) then saved to his Drive folder (shared by link) and his bullpen, and goes to your {VE.isPhone() ? "phone (Save video)" : "downloads"}.</p>
              {busy ? (
                <BusyCard text={busy.text} f={busy.f || 0} onCancel={() => { stop.current = true; }} />
              ) : (
                <div className="bp-video-actions">
                  <button type="button" className="btn btn-primary" disabled={!chosen.length} onClick={go}>Make the video</button>
                  {made && <button type="button" className={`btn ${made.tap ? "btn-primary" : "btn-secondary"}`} onClick={async () => { const how2 = await VE.download(made.blob, made.name, { share: VE.isPhone() }); setMade({ ...made, tap: how2 === "tap", files: how2 === "files", said: VE.shareError() }); }}>{VE.isPhone() ? "Save to camera roll" : "Download again"}</button>}
                  {made && VE.isPhone() && <button type="button" className="btn btn-secondary" title="The video in a tab of its own: Share there, then Save Video" onClick={() => VE.view(made.blob)}>Open it</button>}
                  {made && <span className="assess-row-note" role="status">{made.savedTo ? `Saved to ${made.savedTo} and his bullpen. ` : ""}{made.tap ? `Ready (${Math.max(1, Math.round(made.blob.size / 1048576))} MB): tap Save to camera roll, then Save Video in the share sheet to put it in Photos. No Save Video there? Tap Open it, then Share › Save Video.${made.said ? ` (The phone said: ${made.said})` : ""}` : made.files ? `It went to Files › Downloads instead of Photos: open it in Files, tap Share, then Save Video.` : `Done: ${made.name} (${Math.max(1, Math.round(made.blob.size / 1048576))} MB)`}</span>}
                </div>
              )}
              {!busy && made && made.mailed && <p className="assess-row-note" role="status" style={made.mailed.ok ? null : { color: "var(--danger)" }}>{made.mailed.msg}</p>}
              {err && <p className="assess-row-note" style={{ color: "var(--danger)" }}>{err}</p>}
            </div>
          )}
        </div>
      </div>,
      document.body
    );
  }

  function CamIcon() {
    return <svg className="bp-cam-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M4 6h10.5A2.5 2.5 0 0 1 17 8.5v1.3l3.6-2.4A.9.9 0 0 1 22 8.2v7.6a.9.9 0 0 1-1.4.8L17 14.2v1.3a2.5 2.5 0 0 1-2.5 2.5H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" /></svg>;
  }
  function CameraButton({ onClick, label, text }) {
    return <button type="button" className={`bp-cam${text ? " with-text" : ""}`} title={label} aria-label={label} onClick={onClick}><CamIcon />{text ? <span>{text}</span> : null}</button>;
  }

  // ---- matching a long video's clips to the pitches (bullpen_cut.js matchClips), in a box over the page --------------
  function ClipMatcher({ session, onSave, onClose, onRetag }) {
    const ref = useRef(null);
    const [err, setErr] = useState("");
    useEffect(() => {
      let off = false, inst = null;
      linkOf(session.video.files[0]).then((src) => {
        if (off || !ref.current) return;
        inst = window.BullpenCut.matchClips(ref.current, { session, src, onSave: (clips, spare) => { onSave(clips, spare); onClose(); }, onCancel: onClose, onRetag });
      }, (e) => { if (!off) setErr(e.message || String(e)); });
      return () => { off = true; if (inst) inst.destroy(); };
    }, []); // eslint-disable-line
    return ReactDOM.createPortal(
      <div className="bp-zoom">
        <div className="bp-zoom-card bp-match-card" role="dialog" aria-label="Match the clips to the pitches">
          <div className="bp-zoom-head">
            <h3 className="bp-video-title">Match clips to pitches</h3>
            <button type="button" className="bp-mod-btn bp-zoom-close" onClick={onClose}>✕ Close</button>
          </div>
          <p className="timestamp-note">Click a clip to watch it. Type its pitch number in the # box and press Enter to lock that pitch to it (🔒). Front of a pitch cut off? Move the clip's Start or End half a second at a time under the video. A pitch with no clip: find it on the whole-video bar or the close-up, mark ⇤ Start and End ⇥, then + Add clip. Nothing changes until Save (a re-tag saves straight away).</p>
          {err ? <p className="assess-row-note">{err}</p> : <div ref={ref}><p className="assess-row-note">Loading the video…</p></div>}
        </div>
      </div>,
      document.body
    );
  }

  // ---- watching a pitch ------------------------------------------------------------------------------------------

  function PitchVideo({ session, no, onNo, onClose, onChange, describe }) {
    const ref = useRef(null);
    const [src, setSrc] = useState("");
    const [err, setErr] = useState("");
    const [rate, setRate] = useState(1);
    const [loop, setLoop] = useState(true);
    const [matching, setMatching] = useState(false);
    const nos = pitchNos(session).filter((n) => hasClip(session, n));
    const clip = hasClip(session, no) ? session.video.clips[no] : null;
    const file = clip ? session.video.files[clip.f] : null;
    useEffect(() => {
      let off = false;
      setErr("");
      if (!file) { setSrc(""); return undefined; }
      linkOf(file).then((u) => { if (!off) setSrc(u); }, (e) => { if (!off) setErr(e.message || String(e)); });
      return () => { off = true; };
    }, [file && (file.path || file.drive || file.url)]); // eslint-disable-line
    // to the pitch's own stretch, and keep it there
    const start = clip && clip.start != null ? clip.start : 0;
    const end = clip && clip.end != null ? clip.end : null;
    const toStart = () => { const v = ref.current; if (v && v.readyState >= 1) { v.currentTime = start; v.play().catch(() => {}); } };
    useEffect(() => { toStart(); }, [no, src]); // eslint-disable-line
    useEffect(() => { if (ref.current) ref.current.playbackRate = rate; }, [rate, src]);
    const onTime = () => {
      const v = ref.current;
      if (!v || end == null) return;
      if (v.currentTime >= end - 0.02) { if (loop) v.currentTime = start; else { v.pause(); v.currentTime = end - 0.02; } }
      else if (v.currentTime < start - 0.05) v.currentTime = start;
    };
    const step = (frames) => { const v = ref.current; if (!v) return; v.pause(); v.currentTime = Math.max(start, Math.min(end != null ? end : v.duration || 0, v.currentTime + frames / 30)); };
    const i = nos.indexOf(no);
    const go = (d) => { if (nos.length) onNo(nos[(i + d + nos.length) % nos.length]); };
    useEffect(() => {
      const key = (e) => {
        if (matching || (e.target && /input|select|textarea/i.test(e.target.tagName))) return;
        if (e.key === "Escape") onClose();
        else if (e.key === "ArrowRight") go(1);
        else if (e.key === "ArrowLeft") go(-1);
        else if (e.key === ".") step(1);
        else if (e.key === ",") step(-1);
      };
      document.addEventListener("keydown", key);
      return () => document.removeEventListener("keydown", key);
    });
    return ReactDOM.createPortal(
      <div className="bp-zoom" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="bp-zoom-card bp-video-card" role="dialog" aria-label={`Pitch ${no} video`}>
          <div className="bp-zoom-head">
            <h3 className="bp-video-title">Pitch #{no}{describe ? <small> {describe(no)}</small> : null}</h3>
            <button type="button" className="bp-mod-btn bp-zoom-close" onClick={onClose}>✕ Close</button>
          </div>
          <div className="bp-video-stage">
            {nos.length > 1 && <button type="button" className="bp-zoom-step" aria-label="Previous pitch with video" onClick={() => go(-1)}>‹</button>}
            {err ? <p className="assess-row-note">{err}</p>
              : !clip ? <p className="assess-row-note">This pitch has no clip.</p>
              : src ? <video key={src} ref={ref} className="bp-video" src={src} controls muted playsInline autoPlay onLoadedMetadata={toStart} onTimeUpdate={onTime} />
              : <p className="assess-row-note">Loading…</p>}
            {nos.length > 1 && <button type="button" className="bp-zoom-step" aria-label="Next pitch with video" onClick={() => go(1)}>›</button>}
          </div>
          <div className="bp-video-ctl">
            <button type="button" className="bp-mod-btn" onClick={() => step(-1)} title="Back a frame (,)">◀ Frame</button>
            <button type="button" className="bp-mod-btn" onClick={() => step(1)} title="Forward a frame (.)">Frame ▶</button>
            <select className="bp-tag" value={rate} aria-label="Playback speed" onChange={(e) => setRate(Number(e.target.value))}>
              <option value={0.25}>Speed ¼×</option><option value={0.5}>Speed ½×</option><option value={1}>Speed 1×</option><option value={2}>Speed 2×</option>
            </select>
            <label className="bp-video-loop"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Loop</label>
            {onChange && session.video.files.length === 1 && (
              <span className="bp-video-shift">
                <span className="timestamp-note">Wrong pitch?</span>
                <button type="button" className="bp-mod-btn" onClick={() => setMatching(true)}>Match clips to pitches</button>
              </span>
            )}
            {matching && <ClipMatcher session={session} onRetag={onRetag} onSave={(clips, spare) => onChange({ ...session.video, clips, spare })} onClose={() => setMatching(false)} />}
          </div>
          <p className="timestamp-note">← → step through the pitches with video, , and . step a frame, Esc closes.</p>
        </div>
      </div>,
      document.body
    );
  }

  window.BullpenVideo = { VideoBar, PitchVideo, CameraButton, ExportDialog, removeFiles, hasClip, splitAt, splitByMotion, scanVideo, linkOf };
})();
