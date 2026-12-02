// How-to-film pictures for Motion Capture: for each movement, where the cameras go (seen from above) and how the
// camera sits and what its picture should hold (seen from the side). Shown above the written filming tips when
// "How to film it" is open (mocap.js). Plain SVG drawn from the page's own colors (mocap.css), no images to load.
//   window.MoCapFilmArt[kind] -> HTML string (kind: pitching, hitting, sprint, jump, screen)
(function () {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // text: anchored at x,y; cls: "" | "dim" | "acc" | "b"
  const T = (x, y, s, cls = "", anchor = "middle", size) => `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}"${size ? ` font-size="${size}"` : ""}>${esc(s)}</text>`;
  // several lines of text
  const TL = (x, y, lines, cls = "", anchor = "middle", lh = 15, size) => lines.map((s, i) => T(x, y + i * lh, s, i === 0 && cls === "" ? "b" : cls, anchor, size)).join("");

  // a camera seen from above at x,y, looking along `deg` (0 = right, 90 = down), with its field of view
  function cam(x, y, deg, reach = 120, spread = 24, n = "1") {
    const r = (a) => (a * Math.PI) / 180;
    const a1 = r(deg - spread), a2 = r(deg + spread);
    const p1 = [x + Math.cos(a1) * reach, y + Math.sin(a1) * reach], p2 = [x + Math.cos(a2) * reach, y + Math.sin(a2) * reach];
    return `<path d="M${x},${y} L${p1[0].toFixed(1)},${p1[1].toFixed(1)} A${reach},${reach} 0 0 1 ${p2[0].toFixed(1)},${p2[1].toFixed(1)} Z" class="fov"/>`
      + `<g transform="translate(${x},${y}) rotate(${deg})"><rect x="-9" y="-13" width="18" height="26" rx="3" class="cam"/><rect x="9" y="-5" width="5" height="10" rx="1" class="cam"/></g>`
      + `<circle cx="${x}" cy="${y}" r="9" class="badge"/>${T(x, y + 4, n, "badge-t", "middle", 11)}`;
  }
  // a person seen from above at x,y, chest facing `deg`
  const top = (x, y, deg, cls = "") => `<g transform="translate(${x},${y}) rotate(${deg})"><ellipse cx="0" cy="0" rx="7" ry="17" class="body ${cls}"/><circle cx="2" cy="0" r="6.5" class="head ${cls}"/><path d="M10,0 L20,0" class="chest"/><path d="M16,-4 L20,0 L16,4" class="chest"/></g>`;
  // a measured distance between two points, with its label
  function dim(x1, y1, x2, y2, label, dx = 0, dy = 0, anchor = "middle") {
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="meas" marker-start="url(#mcA)" marker-end="url(#mcA)"/>${T((x1 + x2) / 2 + dx, (y1 + y2) / 2 + dy, label, "acc", anchor)}`;
  }
  const square = (x, y, deg) => `<g transform="translate(${x},${y}) rotate(${deg})"><path d="M0,-9 L9,-9 L9,0" class="sq"/></g>`;
  const plate = (x, y, pointDeg) => `<g transform="translate(${x},${y}) rotate(${pointDeg})"><path d="M-10,-9 L4,-9 L11,0 L4,9 L-10,9 Z" class="plate"/></g>`;
  const defs = `<defs><marker id="mcA" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 Z" class="arrowhead"/></marker></defs>`;
  const svg = (w, h, body, label) => `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${defs}${body}</svg>`;
  const legend = (items) => `<div class="mc-art-legend">${items.map(([n, s]) => `<span><b class="mc-art-n">${n}</b>${esc(s)}</span>`).join("")}</div>`;

  // ---- side views: the camera on its tripod beside him, and the picture it should take ----------------------------------
  // stick figures, feet at 0, about 150 tall
  const FIG = {
    stand: { head: [0, -140], sh: [0, -122], hip: [0, -76], lines: [[[0, -122], [0, -76]], [[0, -76], [-7, -38], [-9, 0]], [[0, -76], [7, -38], [9, 0]], [[0, -118], [-14, -96], [-12, -74]], [[0, -118], [14, -96], [12, -74]]] },
    pitch: { head: [14, -126], lines: [[[9, -112], [0, -68]], [[0, -68], [34, -42], [58, 0]], [[0, -68], [-26, -36], [-52, -2]], [[9, -110], [-12, -122], [-26, -146]], [[9, -110], [30, -112], [44, -100]]] },
    swing: { head: [-4, -132], lines: [[[-2, -116], [0, -72]], [[0, -72], [-22, -38], [-28, 0]], [[0, -72], [22, -38], [30, 0]], [[-2, -112], [10, -100], [16, -104]], [[16, -104], [-8, -150]]] },
    run: { head: [14, -136], lines: [[[10, -120], [0, -76]], [[0, -76], [24, -60], [20, -30]], [[0, -76], [-14, -40], [-36, -20]], [[10, -116], [26, -96], [38, -108]], [[10, -116], [-8, -96], [-20, -104]]] },
    jump: { head: [0, -182], lines: [[[0, -166], [0, -120]], [[0, -120], [-6, -82], [-6, -44]], [[0, -120], [6, -82], [6, -44]], [[0, -162], [-12, -190], [-14, -214]], [[0, -162], [12, -190], [14, -214]]] },
    reach: { head: [0, -140], lines: [[[0, -122], [0, -76]], [[0, -76], [-7, -38], [-9, 0]], [[0, -76], [7, -38], [9, 0]], [[0, -118], [-14, -96], [-12, -74]], [[0, -118], [8, -146], [10, -176]]] },
  };
  function fig(x, y, k, s = 1) {
    const f = FIG[k];
    const P = (p) => `${(x + p[0] * s).toFixed(1)},${(y + p[1] * s).toFixed(1)}`;
    return f.lines.map((l) => `<polyline points="${l.map(P).join(" ")}" class="stick"/>`).join("") + `<circle cx="${x + f.head[0] * s}" cy="${y + f.head[1] * s}" r="${10 * s}" class="stick-head"/>`;
  }
  // the side view: the tripod at its height beside a figure, then the landscape picture
  function sideView({ figure = "stand", heightLabel = "3–4 ft", heightNote = "about hip height", frameNote, frameFig, frameRoom = 0, steps = false }) {
    const g = 210; // the ground line
    // left: the camera on its tripod, level, at hip height, beside him
    let s = `<line x1="20" y1="${g}" x2="330" y2="${g}" class="ground"/>`;
    s += `<path d="M100,${g} L114,${g - 70} L128,${g} M114,${g - 70} L114,${g - 82}" class="tripod"/><rect x="102" y="${g - 92}" width="26" height="14" rx="2" class="cam"/>`;
    s += `<line x1="128" y1="${g - 85}" x2="252" y2="${g - 85}" class="sight"/>`;
    s += dim(84, g, 84, g - 85, heightLabel, -6, 4, "end");
    s += T(114, g + 18, heightNote, "dim");
    s += fig(262, g, "stand", 1.0);
    s += T(175, 22, "From the side", "b");
    s += T(175, 40, "Level, not tilted · landscape · 1× zoom", "dim");
    // right: what the picture holds
    const fx = 380, fy = 40, fw = 320, fh = 180;
    s += `<rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="10" class="frame"/><rect x="${fx + 16}" y="${fy + 12}" width="${fw - 32}" height="${fh - 24}" rx="4" class="safe"/>`;
    s += T(fx + fw / 2, 22, "What the picture holds", "b");
    s += `<line x1="${fx + 30}" y1="${fy + fh - 18}" x2="${fx + fw - 30}" y2="${fy + fh - 18}" class="ground"/>`;
    if (steps) {
      [0, 1, 2].forEach((i) => { s += fig(fx + 70 + i * 95, fy + fh - 22, "run", 0.85 - 0 * i); });
      s += `<line x1="${fx + 50}" y1="${fy + 26}" x2="${fx + fw - 40}" y2="${fy + 26}" class="meas" marker-end="url(#mcA)"/>`;
    } else {
      s += fig(fx + fw / 2, fy + fh - 18 - (frameRoom ? 0 : 0), frameFig || figure, frameRoom ? 0.62 : 0.85);
    }
    s += TL(fx + fw / 2, fy + fh + 22, [frameNote], "dim");
    return svg(720, 272, s, "Camera height and what the picture should hold");
  }

  // ---- from above, per movement ---------------------------------------------------------------------------------------
  const pitchingTop = svg(720, 330, [
    T(360, 22, "From above (a righty; for a lefty the open side camera goes on the first-base side)", "b"),
    T(120, 52, "1B side", "dim"), T(120, 318, "3B side", "dim"),
    `<circle cx="215" cy="175" r="62" class="mound"/><rect x="200" y="171" width="22" height="7" class="rubber"/>`,
    `<line x1="40" y1="175" x2="420" y2="175" class="axis"/><line x1="470" y1="175" x2="640" y2="175" class="axis"/>`,
    `<path d="M428,165 L440,185 M448,165 L460,185" class="meas"/>`, T(444, 160, "≈ 60 ft", "dim"),
    plate(660, 175, 0), T(660, 205, "Home plate", "dim"),
    top(212, 175, 90), T(212, 92, "Set: his chest faces", "dim"), T(212, 106, "the open side camera", "dim"),
    `<path d="M282,168 L294,182 M294,168 L282,182" class="land"/>`, T(300, 158, "front foot lands", "dim", "start"),
    cam(270, 300, -90, 140, 26, "1"), square(270, 175, 0), dim(304, 293, 304, 182, "20–30 ft", 8, 4, "start"),
    cam(48, 175, 0, 120, 20, "2"), dim(58, 205, 200, 205, "20–30 ft back", 0, 16),
    cam(402, 175, 180, 200, 11, "3"), dim(224, 128, 392, 128, "20–30 ft from the rubber", 0, -7), T(402, 205, "low, about 1 ft up:", "dim"), T(402, 219, "he throws over it", "dim"),
  ].join(""), "Where the cameras go for pitching")
    + legend([["1", "Open side: square to the line from the rubber to the plate, aimed where the front foot lands"], ["2", "Behind (open side + behind): on the line through the plate, the same height"], ["3", "Front (open side + front, better when you can): in front of the mound on the line to the plate, 20 to 30 feet from the rubber, facing him, low to the ground so he throws over it"]]);

  const hittingTop = svg(720, 330, [
    T(360, 22, "From above", "b"),
    `<line x1="40" y1="190" x2="680" y2="190" class="axis"/>`, T(640, 180, "toward the pitcher →", "dim"),
    `<rect x="290" y="118" width="58" height="50" class="box"/><rect x="290" y="212" width="58" height="50" class="box"/>`,
    plate(330, 190, 180),
    top(318, 240, -90), T(372, 248, "Hitter (facing the plate)", "dim", "start"),
    top(240, 190, 0), T(240, 222, "Catcher", "dim"),
    cam(320, 58, 90, 145, 24, "1"), square(320, 190, 180), dim(368, 65, 368, 184, "15–25 ft", 8, 4, "start"),
    T(320, 108, "across the plate (the other box's side)", "dim"),
    cam(62, 190, 0, 150, 18, "2"), dim(72, 160, 226, 160, "15–25 ft behind the catcher", 0, -8),
  ].join(""), "Where the cameras go for hitting")
    + legend([["1", "Open side: facing his chest from across the plate, square to the line to the pitcher, aimed at the plate"], ["2", "Behind (two-camera setup only): behind the catcher on the line to the pitcher"]]);

  const sprintTop = svg(720, 330, [
    T(360, 22, "From above: a still camera, square to the lane (don't follow him)", "b"),
    `<rect x="50" y="88" width="640" height="54" class="lane"/>`,
    ...[[0, 70], [5, 170], [10, 270], [20, 390], [30, 510], [40, 630]].map(([yd, x]) => `<line x1="${x}" y1="88" x2="${x}" y2="142" class="tick"/>${T(x, 80, `${yd} yd`, "dim")}`),
    top(76, 115, 0),
    cam(120, 290, -90, 160, 22, "1"), dim(92, 284, 92, 150, "30–50 ft", -6, 4, "end"),
    cam(570, 290, -90, 160, 22, "2"),
    T(120, 182, "Starts", "b"), T(570, 182, "Max velocity (fly)", "b"),
  ].join(""), "Where the camera goes for sprints")
    + legend([["1", "Linear and 40-yard starts: level with the start line, covering the start and the first 5 yards. Base-stealing: square to the base path at his lead, wide enough for his first three steps"], ["2", "Max velocity: a fly sprint, the camera on the 30 to 40 yard mark, two or three full steps crossing the picture"]]);

  const jumpTop = svg(720, 300, [
    T(360, 22, "From above", "b"),
    top(330, 110, 0), T(330, 74, "Countermovement / single-leg", "dim"),
    `<path d="M352,110 L520,110" class="axis"/><path d="M510,104 L520,110 L510,116" class="axis"/>`, T(470, 98, "broad jump", "dim"),
    cam(330, 262, -90, 165, 20, "1"), square(330, 110, 90), dim(298, 256, 298, 122, "10–15 ft", -6, 4, "end"),
    cam(480, 270, -90, 175, 30, "2"),
  ].join(""), "Where the camera goes for jumps")
    + legend([["1", "Square to him, his whole body and feet in frame, room above for the jump. Single-leg: the jumping leg on the camera's side"], ["2", "Broad jump: farther back, so the takeoff and the landing are both in the picture"]]);

  const screenTop = svg(720, 300, [
    T(360, 22, "From above", "b"),
    top(330, 130, 0, "tested"), T(330, 94, "Tested side toward camera 1", "dim"),
    cam(330, 272, -90, 160, 20, "1"), square(330, 130, 90), dim(296, 266, 296, 144, "8–12 ft", -6, 4, "end"),
    cam(600, 130, 180, 285, 12, "2"), dim(350, 200, 590, 200, "8–12 ft", 0, 16),
  ].join(""), "Where the camera goes for the movement screen")
    + legend([["1", "Side on, for most tests (leg raises, shoulder flexion and rotation, ankle): square to the plane the joint moves in, level with the joint, the tested side nearest"], ["2", "Facing him, for the squat from the front"]]);

  window.MoCapFilmArt = {
    pitching: pitchingTop + sideView({ frameFig: "pitch", frameNote: "His whole body, from his set through the follow-through, feet in" }),
    hitting: hittingTop + sideView({ frameFig: "swing", frameNote: "His whole body, from his stance through the finish, feet in" }),
    sprint: sprintTop + sideView({ heightLabel: "3–4 ft", steps: true, frameNote: "Two or three full steps crossing the picture, feet in the whole way" }),
    jump: jumpTop + sideView({ frameFig: "jump", frameRoom: 1, frameNote: "His whole body and feet, with room above for the jump" }),
    screen: screenTop + sideView({ heightLabel: "joint height", heightNote: "level with the joint tested", frameFig: "reach", frameNote: "The whole limb tested in the picture, nothing in front of it" }),
  };
})();
