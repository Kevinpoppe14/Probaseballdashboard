// Bullpen video, the parts without React, shared by the dashboard's bullpens (bullpen_video.js) and a coach's phone
// app (bullpen_app.js): keeping the video (Google Drive, or storage here), finding the pitches in one long video,
// cutting each pitch's clip from 1.2 s before its release to 1.5 s after, and the video
// export's panel for a pitch.
//   window.BullpenCut = { matchClips, upload, saveMade, emailMade, emailOf, removeFiles, linkOf, fetchVideo, useDrive, shareLink, scanVideo, splitByMotion, cueClips, shiftClips,
//     pitchSegment, colorOf, fmtDay, flightOf }
(function () {
  const BUCKET = "bullpen-videos";
  const sb = () => window.supabaseClient;
  const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const mb = (n) => `${Math.round(n / 1048576)} MB`;
  const pitchNos = (session) => (session.pitches || []).map((p) => p.no).sort((a, b) => a - b);

  // ---- Google Drive (api/drive-video.js) -----------------------------------------------------------------------------
  // Once it's set up, new video goes to the company's Google Drive (any size, a folder per athlete) instead of storage
  // here; a file kept there is { drive: id, name, size }. Video already in storage stays there and plays as before.
  async function driveApi(body) {
    const { data } = await sb().auth.getSession();
    const token = data && data.session && data.session.access_token;
    if (!token) throw new Error("Sign in with your dashboard account to add video.");
    const res = await fetch("/api/drive-video", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Google Drive didn't answer (${res.status}).`);
    return out;
  }
  let driveOn = null; // whether Drive is set up: asked once
  const useDrive = () => driveOn || (driveOn = driveApi({ action: "status" }).then((r) => !!r.configured, () => false));
  // the athlete's folder in Google Drive (the whole video folder if they have none yet), for Open in Google Drive
  const driveFolder = (athleteId) => driveApi({ action: "folder", athleteId: athleteId == null ? "" : String(athleteId) }).then((r) => r.link);
  let readToken = null;
  const driveToken = async () => {
    if (readToken && readToken.expiresAt - Date.now() > 120000) return readToken.accessToken;
    readToken = await driveApi({ action: "token" });
    return readToken.accessToken;
  };
  // sent straight to Drive from here, 32 MB at a time (a dropped connection picks up where it got to)
  // into the athlete's folder for that type of video (folder: "Bullpens", "Sprints"…)
  async function driveUpload(file, athleteId, athleteName, sessionId, onProgress, folder = "Bullpens") {
    const type = file.type || (/\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4");
    const { uploadUrl } = await driveApi({ action: "start", name: file.name || "video.mp4", mimeType: type, size: file.size, athleteId, athleteName, sessionId, folder });
    const CHUNK = 32 * 1024 * 1024;
    const put = (from, to, tries = 0) => new Promise((ok, bad) => {
      const x = new XMLHttpRequest();
      x.open("PUT", uploadUrl);
      if (file.size) x.setRequestHeader("Content-Range", `bytes ${from}-${to - 1}/${file.size}`);
      x.upload.onprogress = (e) => onProgress && onProgress((from + e.loaded) / file.size);
      x.onload = () => ok(x);
      x.onerror = () => (tries < 3 ? setTimeout(() => put(from, to, tries + 1).then(ok, bad), 2000 * (tries + 1)) : bad(new Error(`Couldn't upload ${file.name} to Google Drive. Check your connection and try again.`)));
      x.send(file.slice(from, to));
    });
    let from = 0;
    for (;;) {
      const x = await put(from, Math.min(file.size, from + CHUNK));
      if (x.status === 200 || x.status === 201) { const f = JSON.parse(x.responseText); return { drive: f.id, name: file.name, size: file.size }; }
      if (x.status !== 308) throw new Error(`Google Drive stopped the upload of ${file.name} (${x.status}).`);
      const got = x.getResponseHeader("Range"); // "bytes=0-N": what it has so far
      from = got ? Number(got.split("-")[1]) + 1 : from;
    }
  }

  // a watchable link for a stored clip: storage's lasts an hour (kept until shortly before it runs out); a Drive
  // file is brought down once with a token (Drive won't take one in a link) and played from memory
  const links = new Map();
  async function linkOf(file) {
    if (file.url) return file.url; // not uploaded yet (a preview), or a file on this device
    if (file.drive) {
      if (!links.has(file.drive)) {
        const p = (async () => {
          const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.drive)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await driveToken()}` } });
          if (res.status === 404) throw new Error("The video isn't in Google Drive any more.");
          if (!res.ok) throw new Error("Couldn't open the video from Google Drive. Check your connection.");
          return URL.createObjectURL(await res.blob());
        })();
        links.set(file.drive, p);
        p.catch(() => links.delete(file.drive));
      }
      return links.get(file.drive);
    }
    const hit = links.get(file.path);
    if (hit && hit.until > Date.now()) return hit.url;
    const { data, error } = await sb().storage.from(BUCKET).createSignedUrl(file.path, 3600);
    if (error || !data) throw new Error(/not found/i.test((error && error.message) || "") ? "The video file isn't in storage any more." : "Couldn't open the video. Check your connection.");
    links.set(file.path, { url: data.signedUrl, until: Date.now() + 50 * 60 * 1000 });
    return data.signedUrl;
  }
  // a Drive video opened to anyone with its link, and the link (for sending it to the athlete)
  async function shareLink(file) {
    if (file.link) return file.link;
    if (!file.drive) throw new Error("Only a video kept in Google Drive has a link to send.");
    return (await driveApi({ action: "share", id: file.drive })).link;
  }
  // a stored video brought down to this device, with its progress (0..1), for the queue to make a video from the one
  // a bullpen has on file: a link to it here
  async function fetchVideo(file, onProgress = () => {}) {
    if (!file.drive) return linkOf(file);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.drive)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await driveToken()}` } });
    if (res.status === 404) throw new Error("The video isn't in Google Drive any more.");
    if (!res.ok || !res.body) throw new Error("Couldn't get the video from Google Drive. Check your connection.");
    const total = Number(res.headers.get("content-length")) || file.size || 0, reader = res.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (total) onProgress(Math.min(1, got / total));
    }
    return URL.createObjectURL(new Blob(parts, { type: /\.mov$/i.test(file.name || "") ? "video/quicktime" : "video/mp4" }));
  }
  // into Google Drive once it's set up, otherwise into storage here
  // A video made from the bullpen (the MP4 with each pitch's numbers), kept in his Drive folder beside the bullpen's
  // own video, shared by link: { drive, name, size, link, layout, madeAt }, for session.video.made (one per shape; the
  // one it replaces goes to the Drive's trash)
  async function saveMade(blob, name, athlete, session, layout, onProgress) {
    const file = new File([blob], name, { type: /webm/.test(blob.type || "") ? "video/webm" : "video/mp4" });
    const stored = await upload(file, athlete, session.id, onProgress);
    const made = { ...stored, layout, madeAt: new Date().toISOString() };
    const before = ((session.video && session.video.made) || []);
    const old = before.filter((m) => m.layout === layout);
    if (old.length) removeFiles({ files: old });
    return [...before.filter((m) => m.layout !== layout), made];
  }
  // The athlete's email on file, or "" (none, or not an address)
  const emailOf = (athlete) => { const t = String((athlete && athlete.email) || "").trim(); return /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(t) ? t : ""; };
  // The video just made, emailed to the athlete: its link (a video is far too big to attach), from the coach's own
  // address. `madeList` is what saveMade gave back (the new one last), `session` the bullpen as it was before it, `count`
  // how many pitches are in it. The video is saved already, so this never throws: { ok, msg }, msg saying what happened.
  async function emailMade(athlete, session, madeList, count) {
    const made = (madeList || [])[(madeList || []).length - 1], to = emailOf(athlete), name = (athlete && athlete.name) || "this athlete";
    if (!to) return { ok: false, msg: `Not emailed: there's no email on file for ${name}.` };
    if (!made || !made.link) return { ok: false, msg: `Not emailed to ${name}: the video has no share link.` };
    try {
      const { data } = await sb().auth.getSession();
      const token = data && data.session && data.session.access_token;
      if (!token) throw new Error("you're not signed in");
      const again = ((session.video && session.video.made) || []).some((m) => m.layout === made.layout); // (the one it replaces is gone, and its link with it)
      const body = [
        `Hi ${String(name).trim().split(/\s+/)[0]},`,
        `Here's your bullpen video from ${fmtDay(session.date)}${session.facility ? ` at ${session.facility}` : ""}: ${count} pitch${count === 1 ? "" : "es"} with the TrackMan numbers.\n${made.link}`,
        ...(again ? ["This is a new version. If you were sent an earlier one, use this link instead."] : []),
        "If it says the video is still processing, give it a few minutes, or download it from that page to watch it now.",
        "Dynamic Sports Training",
      ].join("\n\n");
      const res = await fetch("/api/send-athlete-email", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ to, subject: `Your bullpen video · ${fmtDay(session.date)}`, body, kind: "bullpen-video", athleteName: name, tab: "Bullpens" }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `the server said ${res.status}`);
      return { ok: true, msg: `Emailed to ${to}.` };
    } catch (e) { return { ok: false, msg: `The video is saved, but the email to ${to} didn't send: ${(e && e.message) || e}` }; }
  }
  async function upload(file, athlete, sessionId, onProgress) {
    if (await useDrive()) {
      const stored = await driveUpload(file, athlete.id, athlete.name, sessionId, onProgress);
      try { stored.link = await shareLink(stored); } catch (e) { /* kept private: shared when it's sent */ }
      return stored;
    }
    const athleteId = athlete.id;
    const ext = ((file.name || "").match(/\.(\w{2,4})$/) || [])[1] || (/quicktime/i.test(file.type) ? "mov" : "mp4");
    const path = `${athleteId}/${sessionId}/${uid()}.${ext.toLowerCase()}`;
    const { error } = await sb().storage.from(BUCKET).upload(path, file, { contentType: file.type || (ext.toLowerCase() === "mov" ? "video/quicktime" : "video/mp4"), cacheControl: "31536000", upsert: false });
    if (error) {
      const m = error.message || "";
      if (/bucket not found/i.test(m)) throw new Error("Video storage isn't set up yet: run supabase/migration_031_bullpen_videos.sql in the SQL Editor.");
      if (/maximum allowed size|too large|413/i.test(m)) throw new Error(`${file.name} is ${mb(file.size)}, more than storage here takes for one file. Set up Google Drive video storage (api/drive-video.js) for any size, or export it smaller.`);
      if (/row-level security|unauthorized|jwt/i.test(m)) throw new Error("Sign in with your dashboard account to add video.");
      throw new Error(`Couldn't upload ${file.name}. Check your connection and try again.`);
    }
    return { path, name: file.name, size: file.size };
  }
  async function removeFiles(video) {
    const files = [...((video && video.files) || []), ...((video && video.made) || [])]; // (the videos made from it go with it)
    const paths = files.map((f) => f.path).filter(Boolean), ids = files.map((f) => f.drive).filter(Boolean);
    if (paths.length) await sb().storage.from(BUCKET).remove(paths).catch(() => null);
    if (ids.length) await driveApi({ action: "delete", ids }).catch(() => null); // to the Drive's trash
  }


  // ---- finding the cuts in one long video ----------------------------------------------------------------------
  // The video plays, muted and fast, into a small canvas; each frame shown is compared with the one before it (mean
  // brightness change per pixel). Within a clip that change is small (a pitcher moving); at a cut the whole picture
  // jumps. Returns every frame it saw: { t, d }.
  // (An iPhone or iPad doesn't load a video's picture until it's asked for one, so this waits only for its length,
  // then asks for the first frame. If playing it fast hands over no frames, or stops handing them over, it steps
  // through the video instead.)
  const seekWait = (v, t) => new Promise((ok) => {
    const done = () => { clearTimeout(timer); v.removeEventListener("seeked", done); ok(); };
    const timer = setTimeout(done, 4000);
    v.addEventListener("seeked", done);
    v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 0.001));
  });
  async function openForReading(v) {
    await new Promise((ok, bad) => {
      const timer = setTimeout(() => bad(new Error("The video didn't open. On an iPhone, set Settings › Camera › Formats to Most Compatible for the next one, or try it on a computer.")), 30000);
      v.addEventListener("loadedmetadata", () => { clearTimeout(timer); ok(); }, { once: true });
      v.addEventListener("error", () => { clearTimeout(timer); bad(new Error("This browser can't play that video file. Export it as an MP4 (H.264).")); }, { once: true });
      v.load();
    });
    await seekWait(v, 0.01);
  }
  async function scanVideo(file, onProgress) { // (file: the File, or a link to it: a video brought down from Drive)
    const url = typeof file === "string" ? file : URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = "auto";
    v.setAttribute("muted", ""); v.setAttribute("playsinline", ""); v.setAttribute("webkit-playsinline", "");
    v.style.cssText = "position:fixed;left:-10000px;top:0;width:4px;height:4px;opacity:0;pointer-events:none";
    document.body.append(v); // (Safari on an iPhone or iPad won't play a video that isn't on the page)
    v.src = url;
    try {
      await openForReading(v);
      let dur = v.duration;
      if (dur === Infinity) { // some files (browser recordings) don't say: running off the end makes it find out
        dur = await new Promise((ok) => { v.ontimeupdate = () => { v.ontimeupdate = null; ok(v.duration); }; v.currentTime = 1e9; });
        await seekWait(v, 0);
      }
      if (!Number.isFinite(dur) || dur <= 0) throw new Error("Couldn't tell how long that video is.");
      const W = 64, H = 36, cv = document.createElement("canvas");
      cv.width = W; cv.height = H;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      const out = [];
      let prev = null;
      const grab = (t) => {
        ctx.drawImage(v, 0, 0, W, H);
        const px = ctx.getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
        let d = 0;
        for (let i = 0; i < g.length; i++) { g[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114; if (prev) d += Math.abs(g[i] - prev[i]); }
        out.push({ t, d: prev ? d / g.length : 0 });
        prev = g;
      };
      if (v.requestVideoFrameCallback && document.visibilityState === "visible") {
        await new Promise((ok) => {
          let last = Date.now(), over = false;
          const finish = () => { if (over) return; over = true; clearInterval(watch); v.pause(); ok(); };
          const onFrame = (now, meta) => { if (over) return; last = Date.now(); grab(meta.mediaTime); onProgress(Math.min(1, meta.mediaTime / dur)); if (!v.ended) v.requestVideoFrameCallback(onFrame); };
          const watch = setInterval(() => { if (Date.now() - last > 5000) finish(); }, 1000); // no frames for 5 s: step through it instead
          v.requestVideoFrameCallback(onFrame);
          v.onended = finish;
          v.onerror = finish;
          v.playbackRate = 4; // fast enough to scan a long video in a quarter of its length, slow enough to see most frames
          v.play().catch(finish);
        });
      }
      // a window that's hidden or behind another one (or a phone) hands over few frames as it plays: step through it
      if (out.length < dur * 6 || out[out.length - 1].t < dur - 2) {
        out.length = 0; prev = null;
        const step = dur > 240 ? 0.15 : 0.1;
        for (let t = 0; t < dur; t += step) {
          await seekWait(v, t);
          grab(t); onProgress(t / dur);
        }
      }
      return { dur, frames: out };
    } finally {
      v.removeAttribute("src"); v.load(); v.remove();
      if (typeof file !== "string") URL.revokeObjectURL(url);
    }
  }

  // A phone left recording the whole bullpen has no cuts to find: each pitch is where the picture moves most (the
  // delivery), the n busiest moments at least a few seconds apart, each taken from `before` seconds ahead of it to
  // `after` seconds past it.
  function splitByMotion(scan, n, before = 2.5, after = 1.5) {
    const { frames, dur } = scan;
    const sm = frames.map((f, i) => {
      let s = 0, c = 0;
      for (let j = i; j >= 0 && f.t - frames[j].t <= 0.25; j--) { s += frames[j].d; c++; }
      for (let j = i + 1; j < frames.length && frames[j].t - f.t <= 0.25; j++) { s += frames[j].d; c++; }
      return { t: f.t, m: s / c };
    });
    const minGap = Math.max(3, Math.min(8, (dur / Math.max(1, n)) * 0.5));
    const peaks = sm.filter((p, i) => i > 0 && i < sm.length - 1 && p.m >= sm[i - 1].m && p.m >= sm[i + 1].m).sort((a, b) => b.m - a.m);
    const picked = [];
    for (const p of peaks) { if (picked.length >= n) break; if (picked.every((q) => Math.abs(q.t - p.t) >= minGap)) picked.push(p); }
    picked.sort((a, b) => a.t - b.t);
    return { segs: picked.map((p) => ({ start: Math.max(0, p.t - before), end: Math.min(dur, p.t + after) })), clear: 99, seems: picked.length };
  }

  // moves the clip on pitch `fromNo`, and every one after it, a pitch later (d = 1) or earlier (d = -1)
  function shiftClips(session, fromNo, d) {
    const nos = pitchNos(session), i0 = nos.indexOf(fromNo), video = session.video;
    if (i0 < 0 || (d < 0 && i0 === 0)) return null;
    const clips = { ...video.clips };
    const tail = nos.slice(i0).map((n) => video.clips[n] || null);
    nos.slice(i0).forEach((n) => { delete clips[n]; });
    tail.forEach((c, k) => { const n = nos[i0 + k + d]; if (c && n != null) clips[n] = c; });
    return { ...video, clips };
  }


  // ---- each pitch from 1.2 s before its release to 1.5 s after (a phone left recording) --------------------------
  // The busiest moments in the video (splitByMotion's way, a few more than there are pitches) are each looked at with
  // the pose model, 12 frames a second from 2.6 s before to 0.8 s after: the throwing hand is the one that moves
  // fastest, its fastest moment is the release, and the other side's knee at its highest before that is the top of
  // the leg lift. The moments that look most like a pitch (a fast hand, a high knee) are kept, one per pitch, in order,
  // so a walk back to the rubber isn't taken for one (but never fewer clips than pitches while there's a moment left:
  // a spare clip is easy to delete, a missed pitch isn't). Each pitch's clip is anchored on its release, the surest
  // thing the pose model sees: from `before` (1.2 s) ahead of it, most of the leg lift, to `after` (1.5 s) past it,
  // the catch and a beat more. The leg lift only helps tell a pitch from a walk-back; a delivery whose knee isn't seen
  // still counts, from the hand. A moment where he can't be found at all keeps a clip around its motion the same way.
  const TASKS = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
  const POSE = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
  // (a phone: the lite model on the CPU, at a smaller size, and let go of once the cutting's done. The full model on
  // the GPU with the long video open ran an iPhone out of memory, and Safari reloaded the page partway through.)
  const POSE_LITE = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
  const onPhone = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "") || (/Macintosh/.test(navigator.userAgent || "") && navigator.maxTouchPoints > 1);
  let poseP = null;
  function poseModel() {
    if (!poseP) {
      const phone = onPhone();
      poseP = (async () => {
        const vision = await import(`${TASKS}/vision_bundle.mjs`);
        const files = await vision.FilesetResolver.forVisionTasks(`${TASKS}/wasm`);
        for (const delegate of phone ? ["CPU", "GPU"] : ["GPU", "CPU"]) {
          try { return await vision.PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: phone ? POSE_LITE : POSE, delegate }, runningMode: "IMAGE", numPoses: 3, minPoseDetectionConfidence: 0.4, minPosePresenceConfidence: 0.4 }); } catch (e) { /* the next way */ }
        }
        throw new Error("Couldn't load the pose model. Check the connection and try again.");
      })().catch((e) => { poseP = null; throw e; });
    }
    return poseP;
  }
  // frees the pose model's memory (a phone, once a video's clips are found)
  async function freePose() {
    const p = poseP;
    poseP = null;
    if (p) { try { (await p).close(); } catch (e) { /* already gone */ } }
  }
  const seekTo = (v, t) => new Promise((ok) => {
    const done = () => { clearTimeout(timer); v.removeEventListener("seeked", done); ok(); };
    const timer = setTimeout(done, 4000);
    v.addEventListener("seeked", done);
    v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 0.001));
  });
  // the ball's flight from release to the plate, seconds
  const flightOf = (p) => {
    const mph = Number(p && p.speed) > 30 ? Number(p.speed) : 85, ext = Number(p && p.extension) > 2 ? Number(p.extension) : 6;
    return (60.5 - ext) / (mph * 1.46667 * 0.955);
  };
  // the busiest moments, at least `gap` seconds apart, the busiest first
  function busiest(scan, count, gap) {
    const { frames } = scan;
    const sm = frames.map((f, i) => {
      let s = 0, c = 0;
      for (let j = i; j >= 0 && f.t - frames[j].t <= 0.25; j--) { s += frames[j].d; c++; }
      for (let j = i + 1; j < frames.length && frames[j].t - f.t <= 0.25; j++) { s += frames[j].d; c++; }
      return { t: f.t, m: s / c };
    });
    const peaks = sm.filter((p, i) => i > 0 && i < sm.length - 1 && p.m >= sm[i - 1].m && p.m >= sm[i + 1].m).sort((a, b) => b.m - a.m);
    const out = [];
    for (const p of peaks) { if (out.length >= count) break; if (out.every((q) => Math.abs(q.t - p.t) >= gap)) out.push(p); }
    return out;
  }
  // the people in one moment's frames ({ t, ps: [pose…] }), each followed from frame to frame by where their hips
  // are (the nearest to where they were last), as frames of their own ({ t, p }) for readDelivery
  function tracksOf(frames, W) {
    const hip = (p) => [(p[23][0] + p[24][0]) / 2, (p[23][1] + p[24][1]) / 2];
    const tracks = [];
    frames.forEach((f, i) => {
      const taken = new Set();
      (f.ps || []).forEach((p) => {
        const h = hip(p);
        let best = null, bd = W * 0.2;
        tracks.forEach((tr) => { if (taken.has(tr)) return; const d = Math.hypot(h[0] - tr.h[0], h[1] - tr.h[1]); if (d < bd) { bd = d; best = tr; } });
        if (!best) { best = { f: frames.map((g) => ({ t: g.t, p: null })), h }; tracks.push(best); }
        best.f[i].p = p; best.h = h; taken.add(best);
      });
    });
    return tracks.map((tr) => tr.f);
  }
  const middle = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
  // where one person stands through a moment, and how big: { x, y (the middle of the hips, as a share of the
  // picture's width and height), size (nose to lower ankle, a share of its height) }, or null if he's hardly seen
  function bodyOf(frames, W, H) {
    const on = frames.filter((f) => f.p);
    if (on.length < frames.length * 0.5) return null;
    const size = middle(on.map((f) => (Math.max(f.p[27][1], f.p[28][1]) - f.p[0][1]) / H));
    if (!(size > 0)) return null;
    return { x: middle(on.map((f) => (f.p[23][0] + f.p[24][0]) / 2 / W)), y: middle(on.map((f) => (f.p[23][1] + f.p[24][1]) / 2 / H)), size };
  }
  // one moment through the pose model: { lift (top of the leg lift, s, or null if the knee wasn't seen), release (s),
  // high, score } or null if he wasn't found
  function readDelivery(frames) {
    const ok = (q) => q && q[2] > 0.3;
    const seen = frames.filter((f) => f.p);
    if (seen.length < frames.length * 0.5) return null;
    // his size in the picture: nose to lower ankle, the middle of the frames
    const sizes = seen.map((f) => Math.max(f.p[27][1], f.p[28][1]) - f.p[0][1]).filter((x) => x > 0).sort((a, b) => a - b);
    const size = sizes[sizes.length >> 1];
    if (!size) return null;
    // each wrist's speed between frames (heights a second), a peak only counted if a frame beside it is fast too
    const speed = (w) => {
      const s = frames.map((f, i) => {
        const a = frames[i - 1];
        if (!i || !a.p || !f.p || !ok(a.p[w]) || !ok(f.p[w])) return 0;
        return Math.hypot(f.p[w][0] - a.p[w][0], f.p[w][1] - a.p[w][1]) / size / (f.t - a.t);
      });
      return s.map((x, i) => Math.min(x, Math.max(s[i - 1] || 0, s[i + 1] || 0)));
    };
    const best = (s) => s.reduce((b, x, i) => (x > s[b] ? i : b), 0);
    const sL = speed(15), sR = speed(16), iL = best(sL), iR = best(sR);
    const right = sR[iR] >= sL[iL], iRel = right ? iR : iL, top = right ? sR[iR] : sL[iL];
    if (!(top > 0)) return null;
    const release = (frames[iRel].t + frames[iRel - 1].t) / 2;
    // the lead knee (the glove side's) above the hips, at its highest from 2.2 s to 0.25 s before the release
    const knee = right ? 25 : 26;
    let lift = null, high = -Infinity;
    frames.forEach((f) => {
      if (!f.p || !ok(f.p[knee]) || f.t < release - 2.2 || f.t > release - 0.25) return;
      const h = ((f.p[23][1] + f.p[24][1]) / 2 - f.p[knee][1]) / size;
      if (h > high) { high = h; lift = f.t; }
    });
    // (the knee not seen: still a delivery, from the hand alone; the clip is cut around the release either way)
    if (lift == null) return { lift: null, release, high: null, score: top * 1.2 };
    return { lift, release, high, score: top * (1 + Math.max(0, Math.min(0.6, high + 0.3))) };
  }
  // the clips for `pitches` (in the order thrown) in `file`: [{ start, end, found }] (found: by the pose model, or
  // false for one kept around the motion), with `seems` (how many moments looked like a pitch)
  async function cueClips(file, scan, pitches, { before = 1.2, after = 1.5, onProgress = () => {}, cancelled = () => false } = {}) {
    const n = pitches.length;
    if (!n) return { segs: [], seems: 0 };
    // Well over twice as many moments as pitches are looked at, only 2.5 s apart: a coach walking past the camera, a
    // walk back to the rubber or a toss back from the catcher makes as much motion as a delivery, and a delivery a few
    // seconds from a busier moment like that mustn't be crowded out before the pose model sees it. (They were kept up
    // to 8 s apart, and a pitch with a busier walk-back just after it was never looked at: a pitch missed.)
    const moments = busiest(scan, Math.ceil(n * 2.5) + 10, 2.5).sort((a, b) => a.t - b.t);
    const lm = await poseModel();
    const url = typeof file === "string" ? file : URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto";
    v.setAttribute("muted", ""); v.setAttribute("playsinline", "");
    v.style.cssText = "position:fixed;left:-10000px;top:0;width:4px;height:4px;opacity:0;pointer-events:none";
    document.body.append(v);
    v.src = url;
    try {
      await openForReading(v);
      const W = onPhone() ? 416 : 640, H = Math.round((W * v.videoHeight) / Math.max(1, v.videoWidth)), cv = document.createElement("canvas");
      cv.width = W; cv.height = H;
      const g = cv.getContext("2d");
      const STEP = 1 / 12, per = Math.round(3.4 / STEP) + 1;
      const seen = []; // (each moment: the people in it)
      for (let k = 0; k < moments.length; k++) {
        const m = moments[k], frames = [];
        for (let j = 0; j < per; j++) {
          if (cancelled()) throw new Error("cancelled");
          const t = m.t - 2.6 + j * STEP;
          if (t < 0 || t > scan.dur) continue;
          await seekTo(v, t);
          g.drawImage(v, 0, 0, W, H);
          const res = lm.detect(cv);
          frames.push({ t, ps: (res.landmarks || []).map((q) => q.map((a) => [a.x * W, a.y * H, a.visibility == null ? 1 : a.visibility])) });
          onProgress((k + j / per) / moments.length);
        }
        // everyone in the picture (up to three: the pitcher, a coach, the catcher), each followed through the moment:
        // where they stand, how big, and the delivery each makes (if any)
        seen.push(tracksOf(frames, W).map((tr) => ({ body: bodyOf(tr, W, H), d: readDelivery(tr) })).filter((q) => q.body));
      }
      // Only the pitcher's release counts. The catcher throwing the ball back makes a quick arm too, and from a squat
      // his knees are above his hips as a leg lift's are: far down the tunnel he's small in the picture, but speeds are
      // measured against each person's own size, so his throw back read as a pitch and a clip was cut around it. The
      // pitcher is the one standing in the same place at the same size moment after moment (on the mound), the
      // biggest of those in the picture and the one making the most deliveries; a delivery by anyone not where he
      // stands, and about his size, isn't taken.
      const all = seen.flatMap((ps, k) => ps.map((q) => ({ ...q.body, k, d: q.d })));
      const like = (a, b, tol) => Math.hypot(a.x - b.x, a.y - b.y) <= tol && a.size <= b.size * 1.6 && b.size <= a.size * 1.6;
      let him = null, most = 0;
      all.forEach((a) => {
        const same = all.filter((b) => like(a, b, 0.15)), often = new Set(same.map((b) => b.k)).size;
        const w = often * a.size * (1 + same.filter((b) => b.d).length / Math.max(1, often));
        if (w > most) { most = w; him = a; }
      });
      if (him) { const same = all.filter((b) => like(him, b, 0.15)); him = { x: middle(same.map((b) => b.x)), y: middle(same.map((b) => b.y)), size: middle(same.map((b) => b.size)) }; }
      const found = seen.map((ps, k) => {
        let d = null;
        ps.forEach((q) => { if (q.d && (!him || like(q.body, him, 0.22)) && (!d || q.d.score > d.score)) d = q.d; });
        return d ? { ...d, t: moments[k].t, m: moments[k].m } : { t: moments[k].t, m: moments[k].m, score: null };
      });
      // Every delivery found, however many that is (more than the report's pitches, or fewer: the matching sorts
      // them out): the same release seen from two moments counted once (no two pitches are 2.5 s apart), and only
      // moments with a hand about as quick as the pitches' (not a walk back to the rubber or a toss back to the catcher)
      const real = found.filter((f) => f.score != null).sort((a, b) => b.score - a.score);
      const deliveries = [];
      real.forEach((f) => { if (deliveries.every((q) => Math.abs(q.release - f.release) > 2.5)) deliveries.push(f); });
      const top = deliveries.slice(0, Math.max(1, Math.min(n, deliveries.length)));
      const typical = top.length ? top[top.length >> 1].score : 0;
      // and some leg lift: only a lead knee far below where his pitches have it (the middle of the best ones) is left
      // out. A slide step from the stretch lifts much less than a full windup, and a lift held to his usual one dropped
      // those pitches.
      const highs = top.map((f) => f.high).filter((h) => h != null).sort((a, b) => a - b), usualLift = highs.length ? highs[highs.length >> 1] : -Infinity;
      const kept = deliveries.filter((f) => f.score >= typical * 0.35 && (f.high == null || f.high >= usualLift - 0.4));
      // Two "deliveries" under 7 s apart aren't two pitches: the second is him catching the ball thrown back (a quick
      // glove arm, little or no leg lift; on Peyton Fosher's 12/11 bullpen three of them read as pitches). The one with
      // the real leg lift stays, or the earlier one if a knee wasn't seen (the pitch comes before the catch).
      kept.sort((a, b) => a.release - b.release);
      for (let i = 1; i < kept.length; i++) {
        const a = kept[i - 1], b = kept[i];
        if (b.release - a.release >= 7) continue;
        kept.splice(a.high != null && b.high != null && b.high > a.high ? i - 1 : i, 1);
        i--;
      }
      // Never fewer clips than pitches if there's anything left to make one from: a clip too many (a walk back, a toss)
      // is deleted in the matching, but a pitch with no clip is lost. Short, the best of the deliveries left out go back
      // in, then the busiest moments where he wasn't found (the camera's angle, the light), kept around their motion.
      const near = (f) => kept.some((q) => Math.abs((q.release != null ? q.release : q.t) - (f.release != null ? f.release : f.t)) < 7);
      deliveries.filter((f) => !kept.includes(f)).forEach((f) => { if (kept.length < n && !near(f)) kept.push(f); });
      found.filter((f) => f.score == null).sort((a, b) => b.m - a.m).forEach((f) => { if (kept.length < n && !near(f)) kept.push(f); });
      kept.sort((a, b) => (a.release != null ? a.release : a.t) - (b.release != null ? b.release : b.t));
      // every clip the same length around its release (a moment where he wasn't found: around its motion)
      const segs = kept.map((f) => {
        const at = f.score != null ? f.release : f.t;
        return { start: Math.max(0, at - before), end: Math.min(scan.dur, at + after), found: f.score != null };
      });
      return { segs, seems: deliveries.length };
    } finally {
      v.removeAttribute("src"); v.load(); v.remove();
      if (typeof file !== "string") URL.revokeObjectURL(url);
      if (onPhone()) await freePose();
    }
  }

  // ---- matching the clips to the pitches ----------------------------------------------------------------------------
  // The video's clips down the left in the order they were filmed, the report's pitches down the right in the order
  // thrown, each row a pair. The pitches are what move: a pitch goes up or down a row (trading places with the one
  // there), a gap goes above a pitch (a clip with no pitch: the pitches below move down), or a pitch comes out of the
  // matching (no video for it: the pitches below move up; it stays in his bullpen). A clip can be deleted (not a
  // pitch at all: the clips below move up) or have a gap put above it (a pitch the video missed). The two lists needn't
  // be the same length: a clip left without a pitch is kept as a spare (video.spare), and a pitch without a clip just
  // has no video. Undo and Redo step back and forth through every change. Tap a clip to watch it, looping, above.
  //   matchClips(box, { session, src, onSave(clips, spare), onCancel })  with Save and Cancel (the dashboard)
  //   matchClips(box, { session, src, onChange(clips, spare) })           every change passed on at once (the phone app)
  // src: the video to play the clips from (all of a session's clips are in its one video)
  function matchClips(box, { session, src, onSave, onCancel, onChange, onRetag }) {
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
    const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
    // (copies: a pitch re-tagged here shows its new type at once; onRetag(no, type) keeps it on the bullpen)
    const pitches = (session.pitches || []).map((p) => ({ ...p })).sort((a, b) => a.no - b.no);
    const TYPES = ["Fastball", "Sinker", "Cutter", "Slider", "Sweeper", "Slurve", "Curveball", "ChangeUp", "Splitter", "Knuckleball"];
    const num1 = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v).toFixed(1));
    // a pitch's numbers after its type: velo, then its movement (induced vertical and horizontal break, inches)
    const numbers = (p) => [num1(p.speed) != null ? `${num1(p.speed)} mph` : "", num1(p.ivb) != null ? `IVB ${num1(p.ivb)}″` : "", num1(p.hb) != null ? `HB ${num1(p.hb)}″` : ""].filter(Boolean).join(" · ");
    const typePick = (p) => {
      if (!onRetag) return ` ${p.type || "Untagged"}`;
      const all = [...new Set([...TYPES, ...pitches.map((q) => q.type).filter(Boolean)])];
      const s = el("select", { class: "bpm-type", "aria-label": `Pitch #${p.no} type`, title: `Re-tag pitch #${p.no}` },
        el("option", { value: "" }, "Untagged"), ...all.map((t) => el("option", { value: t }, t)), el("option", { value: "__other" }, "Other…"));
      s.value = p.type || "";
      s.addEventListener("change", () => {
        let t = s.value;
        if (t === "__other") { t = (window.prompt("The pitch type's name, e.g. Gyro Slider.", "") || "").trim().slice(0, 30); if (!t) { s.value = p.type || ""; return; } }
        p.type = t; p.typeGuessed = false; p.retagged = true;
        onRetag(p.no, t);
        render();
      });
      return s;
    };
    const pitchOf = new Map(pitches.map((p) => [p.no, p]));
    const order = new Map(pitches.map((p, i) => [p.no, i]));
    const given = (session.video && session.video.clips) || {};
    const spareGiven = (session.video && session.video.spare) || [];
    const keyOf = (c) => `${c.f || 0}:${c.start}`;
    // the rows to start from: every clip in the order filmed with the pitch it's on (or none), and each pitch without a
    // clip put in after the pitch before it. A clip saved as locked to its pitch (locked: a number typed) stays locked.
    const initial = (() => {
      const all = [...Object.entries(given).filter(([no]) => pitchOf.has(Number(no))).map(([no, c]) => ({ c, no: Number(no) })), ...spareGiven.map((c) => ({ c, no: null }))]
        .sort((a, b) => (a.c.f || 0) - (b.c.f || 0) || (a.c.start || 0) - (b.c.start || 0));
      const cl = all.map((x) => x.c), pl = all.map((x) => x.no), lk = {};
      all.forEach((x) => { if (x.no != null && x.c.locked) lk[keyOf(x.c)] = x.no; });
      pitches.forEach((p) => {
        if (pl.includes(p.no)) return;
        let at = -1;
        pl.forEach((no, i) => { if (no != null && order.get(no) < order.get(p.no)) at = i; });
        cl.splice(at + 1, 0, null); pl.splice(at + 1, 0, p.no);
      });
      return { cl, pl, lk };
    })();
    let past = [], future = [], playing = null;
    const pad = (a, i) => { while (a.length <= i) a.push(null); };
    const tidy = (s) => {
      const cl = s.cl.slice(), pl = s.pl.slice();
      while (cl.length && !cl[cl.length - 1]) cl.pop();
      while (pl.length && pl[pl.length - 1] == null) pl.pop();
      return { cl, pl, lk: { ...(s.lk || {}) } };
    };
    // The locks: a pitch number typed against a clip keeps that pitch beside that clip whatever else is moved, gapped or
    // deleted, until the number is changed or cleared (lk: clip -> pitch number). After every change each locked pitch
    // is put back on its clip's row, trading places with whatever is there; a lock whose clip or pitch has gone (deleted,
    // or taken out of the matching) goes with it.
    const rowOf = (s, k) => s.cl.findIndex((c) => c && keyOf(c) === k);
    const enforce = (s) => {
      const lk = { ...(s.lk || {}) };
      Object.entries(lk).forEach(([k, no]) => { if (rowOf(s, k) < 0 || !s.pl.includes(no)) delete lk[k]; });
      for (let guard = 0; guard < 1000; guard++) {
        let moved = false;
        Object.entries(lk).forEach(([k, no]) => {
          const i = rowOf(s, k), j = s.pl.indexOf(no);
          if (i !== j) { pad(s.pl, i); [s.pl[i], s.pl[j]] = [s.pl[j], s.pl[i]]; moved = true; }
        });
        if (!moved) break;
      }
      s.lk = lk;
      return s;
    };
    const lockedAt = (s, i) => !!(s.cl[i] && s.pl[i] != null && s.lk[keyOf(s.cl[i])] === s.pl[i]);
    let state = tidy(enforce(initial)); // (a spare clip last on the list isn't a gap in the pitches)
    const out = () => {
      const clips = {}, spare = [];
      const rows = Math.max(state.cl.length, state.pl.length);
      for (let i = 0; i < rows; i++) {
        const c = state.cl[i], no = state.pl[i];
        if (!c) continue;
        const { locked, ...plain } = c; // (kept on the saved clip, so it's still locked the next time)
        if (no != null) clips[no] = lockedAt(state, i) ? { ...plain, locked: true } : plain;
        else spare.push(plain);
      }
      return { clips, spare };
    };
    const tell = () => { if (onChange) { const o = out(); onChange(o.clips, o.spare); } };
    const commit = (next) => { past.push(state); future = []; state = tidy(next); render(); tell(); };
    const undo = () => { if (!past.length) return; future.push(state); state = past.pop(); render(); tell(); };
    const redo = () => { if (!future.length) return; past.push(state); state = future.pop(); render(); tell(); };
    const edit = (fn) => { const s = { cl: state.cl.slice(), pl: state.pl.slice(), lk: { ...state.lk } }; fn(s); commit(enforce(s)); };
    // the pitches (a pitch moved up or down skips over a locked row)
    const movePitch = (i, d) => edit((s) => { let j = i + d; while (j >= 0 && lockedAt(s, j)) j += d; if (j < 0) return; pad(s.pl, Math.max(i, j)); [s.pl[i], s.pl[j]] = [s.pl[j], s.pl[i]]; });
    const gapPitch = (i) => edit((s) => { pad(s.pl, i); s.pl.splice(i, 0, null); });
    const dropPitch = (i) => edit((s) => { s.pl.splice(i, 1); });
    // a pitch number typed against a clip: that pitch onto its row, locked there. On another row, the two trade places;
    // taken out of the matching, it comes back in here (a pitch already on this row moves down a row with the ones
    // below). A pitch is locked to one clip at a time, and a clip to one pitch.
    let focusRow = null; // the row whose number box takes the typing next (down the list, one clip after another)
    const lockPitch = (i, no) => edit((s) => {
      Object.keys(s.lk).forEach((k) => { if (s.lk[k] === no) delete s.lk[k]; });
      s.lk[keyOf(s.cl[i])] = no;
      pad(s.pl, i);
      const j = s.pl.indexOf(no);
      if (j === i) return;
      if (j >= 0) [s.pl[i], s.pl[j]] = [s.pl[j], s.pl[i]];
      else if (s.pl[i] == null) s.pl[i] = no;
      else s.pl.splice(i, 0, no);
    });
    const unlock = (i) => edit((s) => { delete s.lk[keyOf(s.cl[i])]; });
    // the clips
    const gapClip = (i) => edit((s) => { pad(s.cl, i); s.cl.splice(i, 0, null); });
    const dropClip = (i) => edit((s) => { s.cl.splice(i, 1); });

    // the player: the clip tapped, looping
    const player = el("video", { class: "bpm-video", muted: true, playsinline: true, controls: true, preload: "auto", src });
    player.muted = true;
    player.addEventListener("timeupdate", () => { if (playing && playing.end != null && player.currentTime >= playing.end - 0.02) player.currentTime = playing.start; showHead(); });
    const play = (c) => {
      playing = c;
      const go = () => { player.currentTime = c.start || 0; player.play().catch(() => {}); };
      if (player.readyState >= 1) go(); else player.addEventListener("loadedmetadata", go, { once: true });
      render();
    };
    const caption = el("div", { class: "bpm-caption" });

    // The whole video along a timeline under the player, each clip found marked on it, so a pitch the finding missed
    // shows as a hole: click or drag on it to go there (the clip stops looping), mark a start and an end, and add that
    // stretch as a clip. It goes into the list in the order filmed (into a gap left just there, or pushing the clips
    // below it down a row), so the pitches below it line up again. (A bullpen filmed in one video only.)
    const oneVideo = !(session.video && session.video.files && session.video.files.length > 1);
    let markIn = null, markOut = null;
    const dur = () => (Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0);
    const pct = (t) => `${Math.max(0, Math.min(100, (t / (dur() || 1)) * 100))}%`;
    function showHead() {
      const h = box.querySelector(".bpm-tl-head"), now = box.querySelector(".bpm-now");
      if (h) h.style.left = pct(player.currentTime || 0);
      if (now) now.textContent = `${clock(player.currentTime || 0)} / ${clock(dur())}`;
      paintZoom();
    }
    // Under the whole video, the 20 seconds around where it's at, close up: a tick a second, the clips on it, the
    // stretch marked. Drag on it to go a little either way (it holds still while dragged, then follows the video).
    const ZOOM = 20;
    let zoomHold = null; // (the close-up's start, held while it's dragged)
    // (it moves on a whole second at a time, so while a clip plays it's drawn again about once a second, the playhead
    // just slid along in between: drawn afresh four times a second, a slower computer's video stuttered)
    const zoomFrom = () => (zoomHold != null ? zoomHold : Math.max(0, Math.min(dur() - Math.min(ZOOM, dur()), Math.floor((player.currentTime || 0) - ZOOM / 2))));
    function paintZoom() {
      const z = box.querySelector(".bpm-zm");
      if (!z || !dur()) return;
      const Z = Math.min(ZOOM, dur()), z0 = zoomFrom(), at = (t) => `${((t - z0) / Z) * 100}%`, kids = [];
      const key = [z0, Z, playing ? keyOf(playing) : "", markIn, markOut, state.cl.length].join("|");
      const head = z.querySelector(".bpm-tl-head");
      if (z.__key === key && z.__state === state && head) { head.style.left = at(player.currentTime || 0); return; }
      z.__key = key; z.__state = state;
      for (let s = Math.ceil(z0); s <= z0 + Z; s++) kids.push(el("span", { class: `bpm-zm-tick${s % 5 ? "" : " big"}`, style: `left:${at(s)}` }, s % 5 ? null : el("small", null, clock(s).replace(/\.0$/, ""))));
      state.cl.forEach((c, i) => {
        if (!c || c.start == null || (c.end || c.start + 2) < z0 || c.start > z0 + Z) return;
        kids.push(el("span", { class: `bpm-zm-clip${playing && keyOf(playing) === keyOf(c) ? " on" : ""}`, style: `left:${at(Math.max(z0, c.start))};width:${(((Math.min(z0 + Z, c.end || c.start + 2) - Math.max(z0, c.start)) / Z) * 100)}%` }, el("small", null, `Clip ${i + 1}`)));
      });
      if (markIn != null) kids.push(el("span", { class: "bpm-tl-mark", style: `left:${at(Math.max(z0, markIn))};width:${markOut != null && markOut > markIn ? `${((Math.min(z0 + Z, markOut) - Math.max(z0, markIn)) / Z) * 100}%` : "3px"}` }));
      kids.push(el("span", { class: "bpm-tl-head", style: `left:${at(player.currentTime || 0)}` }));
      z.replaceChildren(...kids);
    }
    player.addEventListener("loadedmetadata", () => { if (oneVideo) render(); });
    const freeRoam = () => { if (playing) { playing = null; box.querySelectorAll(".bpm-clip.on").forEach((n) => n.classList.remove("on")); caption.textContent = "The whole video: mark a start and an end to add a clip."; } };
    const seekBar = (e, bar) => {
      const r = bar.getBoundingClientRect(), x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
      freeRoam();
      player.currentTime = Math.max(0, Math.min(dur(), (x / r.width) * dur()));
      showHead();
    };
    const addClip = () => {
      const c = { f: 0, start: Math.round(markIn * 1000) / 1000, end: Math.round(markOut * 1000) / 1000 };
      edit((s) => {
        let i = s.cl.findIndex((x) => x && (x.start || 0) > c.start);
        if (i < 0) i = s.cl.length;
        if (i > 0 && !s.cl[i - 1]) s.cl[i - 1] = c; // a gap left there for a pitch the video missed: filled
        else s.cl.splice(i, 0, c);
      });
      markIn = markOut = null;
      play(c);
    };
    // The clip playing, moved a little: a pitch whose front (or finish) was cut off gets its start (or end) half a
    // second earlier or later at a time. It stays on its row (and its lock, if it has one), and plays again from its
    // new start.
    const nudge = (edge, by) => {
      if (!playing) return;
      const k = keyOf(playing);
      let moved = null;
      edit((s) => {
        const i = s.cl.findIndex((c) => c && keyOf(c) === k);
        if (i < 0) return;
        const c = { ...s.cl[i] }, end = c.end != null ? c.end : (c.start || 0) + 2.7, r = (t) => Math.round(t * 1000) / 1000;
        if (edge === "start") c.start = r(Math.max(0, Math.min(end - 0.5, (c.start || 0) + by)));
        else c.end = r(Math.max((c.start || 0) + 0.5, Math.min(dur() || Infinity, end + by)));
        if (s.lk[k] != null) { s.lk[keyOf(c)] = s.lk[k]; if (keyOf(c) !== k) delete s.lk[k]; }
        s.cl[i] = c; moved = c;
      });
      if (moved) play(moved);
    };
    function adjuster() {
      if (!playing || !oneVideo || playing.start == null) return null;
      const i = state.cl.findIndex((c) => c && keyOf(c) === keyOf(playing));
      if (i < 0) return null;
      const c = state.cl[i], end = c.end != null ? c.end : c.start + 2.7;
      const b = (label, title, onclick) => el("button", { type: "button", class: "bpm-btn", title, "aria-label": title, onclick }, label);
      return el("div", { class: "bpm-adjust" },
        el("span", { class: "bpm-adjust-what" }, el("b", null, `Clip ${i + 1}`), ` ${clock(c.start)} to ${clock(end)} · ${(end - c.start).toFixed(1)} s`),
        el("span", { class: "bpm-adjust-group" }, el("small", null, "Start"),
          b("◀ ½s", "Start this clip half a second earlier (the front of the pitch was cut off)", () => nudge("start", -0.5)),
          b("½s ▶", "Start this clip half a second later", () => nudge("start", 0.5))),
        el("span", { class: "bpm-adjust-group" }, el("small", null, "End"),
          b("◀ ½s", "End this clip half a second earlier", () => nudge("end", -0.5)),
          b("½s ▶", "End this clip half a second later (the finish was cut off)", () => nudge("end", 0.5))));
    }
    // (on a phone, behind a button: open all the time, the video, its timelines and their buttons left the clips and
    // pitches hardly any of the screen)
    let cutOpen = !onPhone();
    function cutter() {
      if (!oneVideo || !dur()) return null;
      if (!cutOpen) return el("div", { class: "bpm-cut-tools" }, el("button", { type: "button", class: "bpm-btn", onclick: () => { cutOpen = true; render(); } }, "✂ Cut a pitch the finding missed"));
      const bar = el("div", { class: "bpm-tl", title: "The whole video: click or drag to go there", role: "slider", "aria-label": "The whole video", "aria-valuemin": 0, "aria-valuemax": Math.round(dur()) });
      state.cl.forEach((c, i) => { if (c && c.start != null) bar.append(el("span", { class: `bpm-tl-clip${playing && keyOf(playing) === keyOf(c) ? " on" : ""}`, style: `left:${pct(c.start)};width:${pct((c.end || c.start + 2) - c.start)}`, title: `Clip ${i + 1} · ${clock(c.start)}` })); });
      if (markIn != null) bar.append(el("span", { class: "bpm-tl-mark", style: `left:${pct(markIn)};width:${markOut != null && markOut > markIn ? pct(markOut - markIn) : "2px"}` }));
      bar.append(el("span", { class: "bpm-tl-head", style: `left:${pct(player.currentTime || 0)}` }));
      let dragging = false;
      bar.addEventListener("pointerdown", (e) => { dragging = true; try { bar.setPointerCapture(e.pointerId); } catch (err) { /* not one to hold */ } seekBar(e, bar); });
      bar.addEventListener("pointermove", (e) => { if (dragging) seekBar(e, bar); });
      bar.addEventListener("pointerup", () => { dragging = false; });
      bar.addEventListener("pointercancel", () => { dragging = false; });
      // the close-up
      const zm = el("div", { class: "bpm-zm", title: "Close up: the 20 seconds around where the video's at. Drag to go a little either way.", role: "slider", "aria-label": "The 20 seconds around where the video is" });
      const seekZoom = (e) => {
        const r = zm.getBoundingClientRect(), x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
        freeRoam();
        player.currentTime = Math.max(0, Math.min(dur(), zoomFrom() + (x / r.width) * Math.min(ZOOM, dur())));
        showHead();
      };
      zm.addEventListener("pointerdown", (e) => { zoomHold = zoomFrom(); try { zm.setPointerCapture(e.pointerId); } catch (err) { /* not one to hold */ } seekZoom(e); });
      zm.addEventListener("pointermove", (e) => { if (zoomHold != null) seekZoom(e); });
      const letGo = () => { zoomHold = null; paintZoom(); };
      zm.addEventListener("pointerup", letGo);
      zm.addEventListener("pointercancel", letGo);
      const len = markIn != null && markOut != null ? markOut - markIn : null, okLen = len != null && len >= 0.5 && len <= 20;
      const b = (label, title, onclick, disabled, cls = "") => el("button", { type: "button", class: `bpm-btn${cls}`, title, "aria-label": title, disabled, onclick }, label);
      setTimeout(paintZoom, 0);
      return el("div", { class: "bpm-cut" },
        el("div", { class: "bpm-cut-label" }, el("b", null, "Whole video"), el("span", { class: "bpm-now" }, `${clock(player.currentTime || 0)} / ${clock(dur())}`)), bar,
        el("div", { class: "bpm-cut-label" }, el("b", null, "Close up"), el("span", null, "20 seconds")), zm,
        el("div", { class: "bpm-cut-tools" },
          b("−1s", "Back a second", () => { freeRoam(); player.currentTime = Math.max(0, player.currentTime - 1); showHead(); }),
          b("+1s", "Ahead a second", () => { freeRoam(); player.currentTime = Math.min(dur(), player.currentTime + 1); showHead(); }),
          b("⇤ Start", "Start a new clip here", () => { freeRoam(); markIn = player.currentTime; if (markOut != null && markOut <= markIn) markOut = null; render(); }),
          b("End ⇥", "End the new clip here", () => { freeRoam(); markOut = player.currentTime; if (markIn != null && markIn >= markOut) markIn = null; render(); }),
          b(okLen ? `+ Add clip (${len.toFixed(1)} s)` : "+ Add clip", okLen ? `Add ${clock(markIn)} to ${clock(markOut)} as a clip, in the order filmed` : "Mark a start and an end first (half a second to 20 seconds)", addClip, !okLen, okLen ? " primary" : ""),
          markIn != null || markOut != null ? b("Clear", "Clear the start and end", () => { markIn = markOut = null; render(); }) : null,
          onPhone() ? b("Done", "Put the cutting away", () => { cutOpen = false; markIn = markOut = null; render(); }) : null));
    }

    // a still of each clip (about its release), made one at a time from a second copy of the video. Not on a phone:
    // a second copy of a long video open at once is more than an iPhone has the memory for.
    const thumbs = new Map(), wanted = [];
    let thumbing = false;
    const phone = onPhone();
    const still = phone ? null : el("video", { muted: true, playsinline: true, preload: "auto", src, style: "position:fixed;left:-10000px;top:0;width:4px;height:4px;opacity:0;pointer-events:none" });
    if (still) { still.muted = true; document.body.append(still); }
    const thumbAt = (c) => (c.start || 0) + Math.min(1.1, ((c.end || 2) - (c.start || 0)) * 0.45);
    async function makeThumbs() {
      if (thumbing || !still) return;
      thumbing = true;
      try {
        if (still.readyState < 1) await new Promise((ok) => { still.addEventListener("loadedmetadata", ok, { once: true }); setTimeout(ok, 15000); });
        while (wanted.length && still.isConnected) {
          // (made while the player is stopped: two copies of a long video decoding at once made a slower computer's
          // clip stutter. A clip playing waits them out; they carry on when it's paused or the list is open idle.)
          while (!player.paused && !player.ended && still.isConnected) await new Promise((ok) => setTimeout(ok, 500));
          if (!still.isConnected) break;
          const c = wanted.shift(), k = keyOf(c);
          if (thumbs.has(k)) continue;
          await seekTo(still, thumbAt(c));
          const w = 112, h = Math.round((w * (still.videoHeight || 9)) / (still.videoWidth || 16));
          const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
          try { cv.getContext("2d").drawImage(still, 0, 0, w, h); thumbs.set(k, cv.toDataURL("image/jpeg", 0.7)); } catch (e) { thumbs.set(k, ""); }
          box.querySelectorAll(`img[data-k="${k}"]`).forEach((im) => { im.src = thumbs.get(k); });
        }
      } finally { thumbing = false; }
    }

    // (drawn afresh after each change or tap: wherever the list, and the page or dialog around it, was scrolled to stays put)
    const keepScroll = () => {
      const at = [];
      for (let n = box; n; n = n.parentElement) if (n.scrollTop) at.push([n, n.scrollTop]);
      const se = document.scrollingElement;
      if (se && se.scrollTop && !at.some(([n]) => n === se)) at.push([se, se.scrollTop]);
      const rows = box.querySelector(".bpm-rows"), inner = rows ? rows.scrollTop : 0;
      return () => { at.forEach(([n, t]) => { n.scrollTop = t; }); const r = box.querySelector(".bpm-rows"); if (r && inner) r.scrollTop = inner; };
    };
    function render() {
      const restore = keepScroll();
      const { cl, pl } = state;
      const rows = Math.max(cl.length, pl.length);
      const o = out();
      const have = Object.keys(o.clips).length, spare = o.spare.length;
      const btn = (label, title, onclick, disabled, cls = "") => el("button", { type: "button", class: `bpm-btn${cls}`, title, "aria-label": title, disabled, onclick }, label);
      const list = [];
      for (let i = 0; i < rows; i++) {
        const c = cl[i], no = pl[i], p = no != null ? pitchOf.get(no) : null;
        if (c && still && !thumbs.has(keyOf(c)) && !wanted.some((w) => keyOf(w) === keyOf(c))) wanted.push(c);
        const left = c
          ? el("div", { class: `bpm-clip${playing && keyOf(playing) === keyOf(c) ? " on" : ""}` },
            el("button", { type: "button", class: "bpm-thumb", "aria-label": `Watch clip ${i + 1}`, onclick: () => play(c) }, still ? el("img", { "data-k": keyOf(c), alt: "", src: thumbs.get(keyOf(c)) || null }) : el("b", { class: "bpm-play" }, "▶"), el("span", null, c.start != null ? `${clock(c.start)} · ${((c.end || c.start) - c.start).toFixed(1)} s` : `Clip ${i + 1}`)),
            el("div", { class: "bpm-tools" },
              btn("+ gap", "Put a gap above this clip (a pitch the video missed): this clip and the ones below move down", () => gapClip(i)),
              btn("✕", "Delete this clip (not a pitch): the clips below move up", () => dropClip(i), false, " bpm-del")))
          : el("div", { class: "bpm-clip bpm-none" }, el("span", null, i < cl.length ? "No video (a gap)" : "No video"),
            i < cl.length ? el("div", { class: "bpm-tools" }, btn("✕", "Take the gap out: the clips below move up", () => dropClip(i), false, " bpm-del")) : null);
        // a clip's row: type the pitch number it is (Enter) and it's locked to that pitch (🔒) until the number is
        // changed or cleared; the box on the next clip's row is then ready for the next
        const locked = lockedAt(state, i), lockNo = c ? state.lk[keyOf(c)] : null;
        const typeNo = c ? el("input", { class: `bpm-no${locked ? " locked" : ""}`, type: "text", inputmode: "numeric", enterkeyhint: "next", autocomplete: "off", placeholder: "#", value: lockNo != null ? String(lockNo) : null, "data-row": i, "aria-label": `Pitch number for clip ${i + 1}`, title: locked ? `Locked to pitch #${lockNo}: nothing else moves it off this clip. Change the number, or clear it to unlock.` : "Type the pitch number this clip is, then Enter: it's locked to this clip" }) : null;
        if (typeNo) typeNo.addEventListener("change", () => {
          const typed = typeNo.value.trim();
          const next = cl.findIndex((x, k) => k > i && x);
          if (!typed) { if (lockNo != null) unlock(i); return; }
          const n = parseInt(typed.replace(/[^\d]/g, ""), 10);
          if (!pitchOf.has(n)) { typeNo.classList.add("bad"); typeNo.title = `There's no pitch #${typed} in this bullpen (1 to ${pitches.length ? pitches[pitches.length - 1].no : 0}).`; typeNo.select(); return; }
          focusRow = next >= 0 ? next : null;
          if (locked && lockNo === n) render(); else lockPitch(i, n);
        });
        const right = p
          ? el("div", { class: `bpm-pitch${locked ? " locked" : ""}` },
            el("span", { class: "bpm-pitch-name" }, el("b", null, `#${p.no}`), el("i", { style: `background:${colorOf(p.type)}` }), typePick(p), numbers(p) ? el("small", null, ` ${numbers(p)}`) : null, p.removed ? el("small", null, " (taken out)") : null, locked ? el("span", { class: "bpm-lock", title: "Locked to this clip" }, "🔒") : null),
            el("div", { class: "bpm-tools" }, typeNo,
              btn("↑", locked ? `Pitch #${p.no} is locked to this clip` : `Move pitch #${p.no} up a row`, () => movePitch(i, -1), locked || i === 0),
              btn("↓", locked ? `Pitch #${p.no} is locked to this clip` : `Move pitch #${p.no} down a row`, () => movePitch(i, 1), locked || i >= rows - 1),
              btn("+ gap", locked ? `Pitch #${p.no} is locked to this clip` : `Put a gap above pitch #${p.no} (a clip that isn't a pitch in the report): this pitch and the ones below move down`, () => gapPitch(i), locked),
              btn("✕", `Take pitch #${p.no} out of the matching (no video for it; it stays in his bullpen): the pitches below move up`, () => dropPitch(i), false, " bpm-del")))
          : el("div", { class: "bpm-pitch bpm-extra" }, el("span", null, i < pl.length ? "No pitch (a gap)" : c ? "No pitch: a spare clip" : "No pitch"),
            typeNo || i < pl.length ? el("div", { class: "bpm-tools" }, typeNo, i < pl.length ? btn("✕", "Take the gap out: the pitches below move up", () => dropPitch(i), false, " bpm-del") : null) : null);
        list.push(el("div", { class: `bpm-row${c && !p ? " extra" : ""}` }, el("span", { class: "bpm-i" }, i + 1), left, right));
      }
      const playIdx = playing ? cl.findIndex((c) => c && keyOf(c) === keyOf(playing)) : -1;
      const pp = playIdx >= 0 && pl[playIdx] != null ? pitchOf.get(pl[playIdx]) : null;
      caption.textContent = playIdx >= 0 ? `Clip ${playIdx + 1}${pp ? `: pitch #${pp.no} ${pp.type || "Untagged"}${numbers(pp) ? `, ${numbers(pp)}` : ""}${lockedAt(state, playIdx) ? " 🔒" : ""}` : ": no pitch (a spare clip)"}` : "Tap a clip to watch it.";
      box.replaceChildren(el("div", { class: "bpm" },
        el("div", { class: "bpm-stage" }, player, caption, adjuster(), cutter()),
        el("div", { class: "bpm-list" }, el("div", { class: "bpm-bar" },
          el("button", { type: "button", class: "bpm-btn", disabled: !past.length, onclick: undo }, "↶ Undo"),
          el("button", { type: "button", class: "bpm-btn", disabled: !future.length, onclick: redo }, "↷ Redo"),
          el("span", { class: "bpm-sum" }, `${have} of ${pitches.length} pitches have a clip${spare ? ` · ${spare} spare clip${spare === 1 ? "" : "s"} (no pitch: kept, not in the video)` : ""}`),
          onSave ? el("span", { class: "bpm-end" },
            onCancel ? el("button", { type: "button", class: "bpm-btn", onclick: () => { cleanup(); onCancel(); } }, "Cancel") : null,
            el("button", { type: "button", class: "bpm-btn primary", disabled: !past.length, onclick: () => { cleanup(); onSave(o.clips, o.spare); } }, "Save the matching")) : null),
        el("div", { class: "bpm-head" }, el("span", null, ""), el("span", null, "Video (in the order filmed)"), el("span", null, "TrackMan (in the order thrown): move these to line up")),
        el("div", { class: "bpm-rows" }, list))));
      restore();
      if (focusRow != null) { const nx = box.querySelector(`.bpm-no[data-row="${focusRow}"]`); focusRow = null; if (nx) { nx.focus({ preventScroll: true }); const b = nx.getBoundingClientRect(); if (b.bottom > window.innerHeight - 20 || b.top < 0) nx.scrollIntoView({ block: "center" }); } }
      makeThumbs();
    }
    const cleanup = () => { if (still) { still.removeAttribute("src"); still.load(); still.remove(); } player.pause(); player.removeAttribute("src"); player.load(); };
    render();
    return { destroy: cleanup, clips: () => out().clips, spare: () => out().spare };
  }

  // ---- the video export's panel for one pitch (video_export.js) -------------------------------------------------------
  // its TrackMan numbers, and the ball spinning as Pitch Design draws it (the dashboard only) and where its movement
  // sits among the session's
  const colorOf = (t) => window.BullpenStats.colorOf(t);
  const fmtDay = (key) => { const d = new Date(`${key}T00:00:00`); return isNaN(d) ? key || "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
  const numOrNull = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const inches = (v, d = 1) => (numOrNull(v) == null ? null : `${Number(v).toFixed(d)}"`);
  const ftIn = (v) => { const n = numOrNull(v); if (n == null) return null; const ft = Math.floor(Math.abs(n)), inch = Math.round((Math.abs(n) - ft) * 12); return `${n < 0 ? "-" : ""}${inch === 12 ? ft + 1 : ft}' ${inch === 12 ? 0 : inch}"`; };
  const plotWidget = (session, p) => (g, x, y, s) => {
    g.fillStyle = "rgba(255,255,255,0.04)"; g.fillRect(x, y, s, s);
    g.strokeStyle = "rgba(255,255,255,0.14)"; g.lineWidth = 1.5;
    const cx = x + s / 2, cy = y + s / 2, k = (s / 2 - 10) / 25; // ±25 inches across
    g.beginPath(); g.moveTo(x + 6, cy); g.lineTo(x + s - 6, cy); g.moveTo(cx, y + 6); g.lineTo(cx, y + s - 6); g.stroke();
    g.fillStyle = "rgba(255,255,255,0.55)"; g.font = `600 ${Math.round(s / 16)}px Arial, sans-serif`; g.textAlign = "left";
    g.fillText("IVB", cx + 6, y + s / 14 + 6); g.textAlign = "right"; g.fillText("HB", x + s - 8, cy - 8); g.textAlign = "left";
    const at = (q) => [cx + Math.max(-25, Math.min(25, numOrNull(q.hb) || 0)) * k, cy - Math.max(-25, Math.min(25, numOrNull(q.ivb) || 0)) * k];
    (session.pitches || []).filter((q) => !q.removed).forEach((q) => { if (numOrNull(q.ivb) == null || numOrNull(q.hb) == null) return; const [px, py] = at(q); g.globalAlpha = 0.45; g.fillStyle = colorOf(q.type); g.beginPath(); g.arc(px, py, s / 55, 0, 2 * Math.PI); g.fill(); });
    g.globalAlpha = 1;
    if (numOrNull(p.ivb) != null && numOrNull(p.hb) != null) { const [px, py] = at(p); g.fillStyle = colorOf(p.type); g.beginPath(); g.arc(px, py, s / 26, 0, 2 * Math.PI); g.fill(); g.strokeStyle = "#fff"; g.lineWidth = 3; g.stroke(); }
  };
  // the export's segment for pitch p, the i-th of `count`, from the video at `url`
  function pitchSegment({ session, athlete, p, i, count, url, rate = 1, ball = false, plot = true }) {
    const VE = window.VideoExport, B = window.BullpenBall, clip = session.video.clips[p.no];
    const revPerSec = numOrNull(p.spin) ? p.spin / 9600 : 0; // as Pitch Design spins it at 1x
    return {
      url, start: clip.start || 0, end: clip.end != null ? clip.end : null, rate,
      panel: (g, box, info) => VE.panel(g, box, {
        name: athlete.name, sub: [fmtDay(session.date), session.facility].filter(Boolean).join(" · "),
        tag: [p.type || "Pitch", colorOf(p.type)], tagNote: `#${p.no} · ${i + 1} of ${count}`,
        big: numOrNull(p.speed) != null ? [Number(p.speed).toFixed(1), "mph"] : null,
        rows: [["Spin", numOrNull(p.spin) != null ? `${Math.round(p.spin)} rpm` : null], ["Tilt", p.tilt || null], ["IVB", inches(p.ivb)], ["HB", inches(p.hb)],
          ["Spin eff.", numOrNull(p.spinEff) != null ? `${Math.round(p.spinEff)}%` : null], ["Extension", ftIn(p.extension)], ["Rel. height", ftIn(p.relHeight)], ["Rel. side", ftIn(p.relSide)],
          ["VAA", numOrNull(p.vaa) != null ? `${Number(p.vaa).toFixed(1)}°` : null]],
        widgets: [ball && B ? (gg, x, y, s) => B.paint(gg, x, y, s, p, info.elapsed * revPerSec * 2 * Math.PI) : null, plot ? plotWidget(session, p) : null],
      }),
    };
  }

  // a long video's clips, in the order filmed, onto the pitches in the order thrown: the first clip on the first
  // pitch and so on, the clips past the last pitch kept as spares (to line up in the matching). { clips, spare }
  function clipsOfSegs(session, segs) {
    const clips = {}, spare = [], nos = pitchNos(session), at = (s) => ({ f: 0, start: Math.round(s.start * 1000) / 1000, end: Math.round(s.end * 1000) / 1000 });
    (segs || []).forEach((s, i) => { if (i < nos.length) clips[nos[i]] = at(s); else spare.push(at(s)); });
    return { clips, spare };
  }

  // ---- a pre-cut video: clips already edited together, one per pitch, so it's split where the picture jumps ----
  // the n - 1 biggest jumps, no two too close together, as n stretches of the video. Each stretch starts on the first
  // frame seen after its cut and ends on the last one seen before the next, so no pitch shows a flash of another.
  // `clear` is how much the weakest cut taken stands out from the strongest one left out (under ~2: check them).
  // A jump is scored against the frames around it (how many times the usual change there), since slow-motion
  // footage of one pitcher against one background can have cuts that are small in themselves but sudden.
  function splitAt(scan, n) {
    const { frames, dur } = scan;
    const minGap = Math.max(1, (dur / Math.max(1, n)) * 0.4);
    const around = (i) => {
      const xs = [];
      for (let k = i - 6; k <= i + 6; k++) if (k !== i && k > 0 && k < frames.length) xs.push(frames[k].d);
      xs.sort((a, b) => a - b);
      return xs.length ? xs[Math.floor(xs.length / 2)] : 0;
    };
    const peaks = frames.map((f, i) => ({ i, t: f.t, d: f.d, s: f.d / (around(i) + 0.5) }))
      .filter((p) => p.i > 0 && p.d >= frames[p.i - 1].d && p.d >= (frames[p.i + 1] ? frames[p.i + 1].d : 0) && p.t >= minGap && p.t <= dur - minGap)
      .sort((a, b) => b.s - a.s);
    const far = (list, p) => list.every((c) => Math.abs(c.t - p.t) >= minGap);
    const cuts = [];
    for (const p of peaks) {
      if (cuts.length >= n - 1) break;
      if (far(cuts, p)) cuts.push(p);
    }
    const left = peaks.find((p) => !cuts.includes(p) && far(cuts, p));
    const weakest = cuts.length ? Math.min(...cuts.map((c) => c.s)) : 0;
    cuts.sort((a, b) => a.t - b.t);
    const segs = [];
    let start = 0;
    cuts.forEach((c) => { segs.push({ start, end: frames[c.i - 1].t }); start = c.t; });
    segs.push({ start, end: dur });
    // how many clips the video itself seems to have: jumps many times the change around them
    const big = [];
    peaks.forEach((p) => { if (p.s > 5 && p.d > 2 && far(big, p)) big.push(p); });
    return { segs, clear: left && left.s > 0 ? weakest / left.s : 99, seems: big.length + 1 };
  }
  // A pre-cut video onto a report of n pitches: split at its cuts. The video's own count of clear cuts is used when it's
  // close to the report's (a clip left out, or one extra: the spare goes to the matching instead of two clips being run
  // together); otherwise the report's count, the n - 1 biggest jumps. { segs, seems, clear, n } (n: the clips made)
  function splitPreCut(scan, n) {
    const first = splitAt(scan, n);
    const near = first.seems > 1 && first.seems !== n && Math.abs(first.seems - n) <= Math.max(2, Math.round(n / 4));
    const out = near ? { ...splitAt(scan, first.seems), seems: first.seems } : first;
    return { ...out, n: out.segs.length };
  }
  // whether a bullpen's video is one long recording (each pitch found by the pitch finder) rather than pre-cut clips.
  // Saved since 12/2026 as video.cut ("long" or "pre"); before that a phone video was long and an Edgertronic one pre-cut.
  const isLongForm = (v) => !!v && (v.cut ? v.cut === "long" : v.camera === "phone");
  window.BullpenCut = { matchClips, clipsOfSegs, splitAt, splitPreCut, isLongForm, upload, saveMade, emailMade, emailOf, removeFiles, linkOf, fetchVideo, useDrive, shareLink, driveUpload, driveFolder, scanVideo, splitByMotion, cueClips, shiftClips, pitchSegment, colorOf, fmtDay, flightOf, mb };
})();
