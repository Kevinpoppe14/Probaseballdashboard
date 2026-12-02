// Formatted notes: bold, italic, underline, strikethrough, bullets, numbered lists, headings, links and emoji in the
// dashboard's notes (athlete notes, the plan's action plan, its date notes and block notes). The text is kept as plain
// text with a few markers, so everything saved before still reads the same and nothing else has to change:
//   **bold**   *italic* (or _italic_)   __underline__   ~~strike~~   "- " or "• " a bullet   "1. " numbered
//   "# " a heading line   links (https://...) open in a new tab
// What's here (plain JavaScript, loaded before the pages' own scripts):
//   RichText({ text, inline, className })      React: the text shown formatted (inline: in a line, for short notes)
//   RichTextarea(props)                         React: a <textarea> (same props) with a formatting bar above it
//   RichKit.toDom(text) -> element              the same formatted text for the plain-DOM pages (the athlete app)
//   RichKit.strip(text) -> string               the text without its markers (tooltips, one-line strips)
(function () {
  // ---- reading the text ----------------------------------------------------------------------------------------------
  const BULLET = /^(\s*)([-*•–])\s+(.*)$/;
  const NUMBER = /^(\s*)(\d+)[.)]\s+(.*)$/;
  const HEAD = /^\s*(#{1,3})\s+(.*)$/;
  // lines -> blocks: { t: "ul"|"ol", items: [{ depth, text, n }] } | { t: "h", level, text } | { t: "p", text } | { t: "gap" }
  function blocksOf(text) {
    const out = [];
    String(text || "").replace(/\r\n?/g, "\n").split("\n").forEach((line) => {
      let m;
      const last = out[out.length - 1];
      if ((m = BULLET.exec(line)) && !/^\s*\*\*/.test(line)) {
        const item = { depth: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), text: m[3] };
        if (last && last.t === "ul") last.items.push(item); else out.push({ t: "ul", items: [item] });
      } else if ((m = NUMBER.exec(line))) {
        const item = { depth: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), text: m[3], n: Number(m[2]) };
        if (last && last.t === "ol") last.items.push(item); else out.push({ t: "ol", items: [item] });
      } else if ((m = HEAD.exec(line))) {
        out.push({ t: "h", level: m[1].length, text: m[2] });
      } else if (!line.trim()) {
        if (last && last.t !== "gap") out.push({ t: "gap" });
      } else {
        out.push({ t: "p", text: line });
      }
    });
    while (out.length && out[out.length - 1].t === "gap") out.pop();
    while (out.length && out[0].t === "gap") out.shift();
    return out;
  }
  // inline markers -> spans: [{ k: "text"|"b"|"i"|"u"|"s"|"a", v, kids }]
  const INLINE = /\*\*(\S(?:[^*\n]*?\S)?)\*\*|__(\S(?:[^_\n]*?\S)?)__|~~(\S(?:[^~\n]*?\S)?)~~|(^|[\s(["'])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=$|[\s.,;:!?)"'])|(^|[\s(["'])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=$|[\s.,;:!?)"'])|(https?:\/\/[^\s<>"')]+[^\s<>"').,;:!?])/g;
  function spansOf(s) {
    const out = [];
    let at = 0, m;
    const re = new RegExp(INLINE.source, "g");
    const text = (v) => { if (v) out.push({ k: "text", v }); };
    while ((m = re.exec(s))) {
      const pre = m[4] != null ? m[4] : m[6] != null ? m[6] : "";
      text(s.slice(at, m.index) + pre);
      if (m[1] != null) out.push({ k: "b", kids: spansOf(m[1]) });
      else if (m[2] != null) out.push({ k: "u", kids: spansOf(m[2]) });
      else if (m[3] != null) out.push({ k: "s", kids: spansOf(m[3]) });
      else if (m[5] != null) out.push({ k: "i", kids: spansOf(m[5]) });
      else if (m[7] != null) out.push({ k: "i", kids: spansOf(m[7]) });
      else if (m[8] != null) out.push({ k: "a", v: m[8] });
      at = re.lastIndex;
      if (m[0] === "") re.lastIndex++;
    }
    text(s.slice(at));
    return out;
  }
  const flat = (spans) => spans.map((x) => (x.k === "text" || x.k === "a" ? x.v : flat(x.kids))).join("");
  function strip(text) {
    return blocksOf(text).map((b) => (b.t === "gap" ? "" : b.t === "ul" || b.t === "ol" ? b.items.map((it) => `${b.t === "ul" ? "•" : `${it.n}.`} ${flat(spansOf(it.text))}`).join("\n") : flat(spansOf(b.text)))).join("\n").replace(/\n{3,}/g, "\n\n");
  }

  // ---- showing it: React ----------------------------------------------------------------------------------------------
  const R = () => window.React;
  function reactSpans(spans, key) {
    const h = R().createElement;
    return spans.map((x, i) => {
      const k = `${key}-${i}`;
      if (x.k === "text") return x.v;
      if (x.k === "a") return h("a", { key: k, href: x.v, target: "_blank", rel: "noopener noreferrer" }, x.v);
      const tag = { b: "strong", i: "em", u: "u", s: "s" }[x.k];
      return h(tag, { key: k }, reactSpans(x.kids, k));
    });
  }
  function RichText({ text, inline, className }) {
    const h = R().createElement;
    const blocks = blocksOf(text);
    if (inline) {
      const parts = [];
      blocks.forEach((b, i) => {
        if (b.t === "gap") return;
        if (parts.length) parts.push(h("span", { key: `sep${i}`, className: "rt-sep" }, " · "));
        if (b.t === "ul" || b.t === "ol") b.items.forEach((it, j) => { if (j) parts.push(" "); parts.push(h("span", { key: `l${i}-${j}` }, `${b.t === "ul" ? "• " : `${it.n}. `}`, reactSpans(spansOf(it.text), `l${i}-${j}`))); });
        else parts.push(h(b.t === "h" ? "strong" : "span", { key: `p${i}` }, reactSpans(spansOf(b.text), `p${i}`)));
      });
      return h("span", { className: `rt rt-inline ${className || ""}` }, parts);
    }
    return h("div", { className: `rt ${className || ""}` }, blocks.map((b, i) => {
      if (b.t === "gap") return h("div", { key: i, className: "rt-gap" });
      if (b.t === "h") return h("div", { key: i, className: `rt-h rt-h${b.level}` }, reactSpans(spansOf(b.text), `h${i}`));
      if (b.t === "p") return h("div", { key: i, className: "rt-p" }, reactSpans(spansOf(b.text), `p${i}`));
      return h(b.t, { key: i, className: "rt-list", start: b.t === "ol" ? b.items[0].n : undefined },
        b.items.map((it, j) => h("li", { key: j, className: it.depth ? `rt-d${it.depth}` : undefined, value: b.t === "ol" ? it.n : undefined }, reactSpans(spansOf(it.text), `${i}-${j}`))));
    }));
  }

  // ---- showing it: plain DOM (the athlete app) ------------------------------------------------------------------------
  function domSpans(parent, spans) {
    spans.forEach((x) => {
      if (x.k === "text") { parent.append(document.createTextNode(x.v)); return; }
      if (x.k === "a") { const a = document.createElement("a"); a.href = x.v; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = x.v; parent.append(a); return; }
      const n = document.createElement({ b: "strong", i: "em", u: "u", s: "s" }[x.k]);
      domSpans(n, x.kids);
      parent.append(n);
    });
  }
  function toDom(text, className) {
    const root = document.createElement("div");
    root.className = `rt ${className || ""}`;
    blocksOf(text).forEach((b) => {
      let n;
      if (b.t === "gap") { n = document.createElement("div"); n.className = "rt-gap"; }
      else if (b.t === "h" || b.t === "p") { n = document.createElement("div"); n.className = b.t === "h" ? `rt-h rt-h${b.level}` : "rt-p"; domSpans(n, spansOf(b.text)); }
      else {
        n = document.createElement(b.t); n.className = "rt-list";
        if (b.t === "ol") n.start = b.items[0].n;
        b.items.forEach((it) => { const li = document.createElement("li"); if (it.depth) li.className = `rt-d${it.depth}`; if (b.t === "ol") li.value = it.n; domSpans(li, spansOf(it.text)); n.append(li); });
      }
      root.append(n);
    });
    return root;
  }

  // ---- writing it: the formatting bar ---------------------------------------------------------------------------------
  const EMOJI = ["✅", "❌", "⚠️", "❗", "⭐", "🔥", "💪", "🏋️", "⚾", "🧢", "🏃", "🤸", "🧘", "🎯", "📈", "📉", "📊", "📅", "⏱️", "🩺", "🤕", "🧊", "💤", "🍎", "🥩", "💧", "🧠", "✈️", "🏠", "📝", "💬", "📞", "👍", "👀", "🙌", "🟢", "🟡", "🔴", "➡️", "🔁", "📍", "🚫"];
  // the textarea's value set so React hears it (a controlled box updates its state; an uncontrolled one just keeps it)
  function setValue(el, value, selStart, selEnd) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.focus();
    el.setSelectionRange(selStart, selEnd == null ? selStart : selEnd);
  }
  function wrap(el, mark) {
    const v = el.value, a = el.selectionStart, z = el.selectionEnd;
    let s = a, e = z;
    while (s < e && /\s/.test(v[s])) s++; // the marks hug the words, not the spaces around them
    while (e > s && /\s/.test(v[e - 1])) e--;
    const L = mark.length;
    if (v.slice(s - L, s) === mark && v.slice(e, e + L) === mark) { // already marked: take it off
      setValue(el, v.slice(0, s - L) + v.slice(s, e) + v.slice(e + L), s - L, e - L);
    } else if (s === e) {
      setValue(el, v.slice(0, s) + mark + mark + v.slice(s), s + L);
    } else {
      setValue(el, v.slice(0, s) + mark + v.slice(s, e) + mark + v.slice(e), s + L, e + L);
    }
  }
  function listLines(el, kind) {
    const v = el.value;
    const a = v.lastIndexOf("\n", el.selectionStart - 1) + 1;
    let z = v.indexOf("\n", Math.max(el.selectionEnd - (el.selectionEnd > el.selectionStart && v[el.selectionEnd - 1] === "\n" ? 1 : 0), a));
    if (z < 0) z = v.length;
    const lines = v.slice(a, z).split("\n");
    const isB = (l) => BULLET.test(l) && !/^\s*\*\*/.test(l), isN = (l) => NUMBER.test(l);
    const body = (l) => { const m = BULLET.exec(l) || NUMBER.exec(l); return m && (isB(l) || isN(l)) ? m[1] + m[3] : l; };
    const on = lines.filter((l) => l.trim()).every(kind === "ul" ? isB : isN);
    let n = 0;
    const next = lines.map((l) => {
      if (!l.trim() && lines.length > 1) return l;
      const b = body(l), ind = /^\s*/.exec(b)[0];
      if (on) return b;
      n += 1;
      return `${ind}${kind === "ul" ? "- " : `${n}. `}${b.slice(ind.length)}`;
    }).join("\n");
    setValue(el, v.slice(0, a) + next + v.slice(z), a, a + next.length);
  }
  function insert(el, s) {
    const v = el.value, a = el.selectionStart, z = el.selectionEnd;
    setValue(el, v.slice(0, a) + s + v.slice(z), a + s.length);
  }
  // Enter in a list carries it on ("- " or the next number); Enter on an empty item ends the list. Ctrl/Cmd+B, I, U.
  function onKey(e) {
    const el = e.target;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      const mk = { b: "**", i: "*", u: "__" }[e.key.toLowerCase()];
      if (mk) { e.preventDefault(); wrap(el, mk); return true; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && el.selectionStart === el.selectionEnd) {
      const v = el.value, at = el.selectionStart, ls = v.lastIndexOf("\n", at - 1) + 1, line = v.slice(ls, at);
      const b = BULLET.exec(line), nm = NUMBER.exec(line);
      const m = b && !/^\s*\*\*/.test(line) ? b : nm;
      if (!m) return false;
      e.preventDefault();
      if (!m[3].trim()) { setValue(el, v.slice(0, ls) + v.slice(at), ls); return true; } // an empty item: the list ends
      const mark = m === b ? `${m[1]}${m[2]} ` : `${m[1]}${Number(m[2]) + 1}. `;
      setValue(el, `${v.slice(0, at)}\n${mark}${v.slice(at)}`, at + 1 + mark.length);
      return true;
    }
    return false;
  }

  function RichTextarea(props) {
    const React = R(), h = React.createElement;
    const ref = React.useRef(null);
    const [emoji, setEmoji] = React.useState(false);
    const { onKeyDown, wrapClassName, ...rest } = props;
    const btn = (label, title, fn, cls) => h("button", { type: "button", className: `rt-btn ${cls || ""}`, title, tabIndex: -1, onMouseDown: (e) => { e.preventDefault(); if (ref.current) fn(ref.current); } }, label);
    React.useEffect(() => {
      if (!emoji) return undefined;
      const close = (e) => { if (!(e.target.closest && e.target.closest(".rt-emoji"))) setEmoji(false); };
      document.addEventListener("mousedown", close);
      return () => document.removeEventListener("mousedown", close);
    }, [emoji]);
    return h("div", { className: `rt-edit ${wrapClassName || ""}` },
      h("div", { className: "rt-bar no-print", role: "toolbar", "aria-label": "Formatting" },
        btn(h("b", null, "B"), "Bold (Ctrl+B)", (el) => wrap(el, "**")),
        btn(h("i", null, "I"), "Italic (Ctrl+I)", (el) => wrap(el, "*")),
        btn(h("u", null, "U"), "Underline (Ctrl+U)", (el) => wrap(el, "__")),
        btn(h("s", null, "S"), "Strikethrough", (el) => wrap(el, "~~")),
        h("span", { className: "rt-bar-sep" }),
        btn("• List", "Bullet points", (el) => listLines(el, "ul")),
        btn("1. List", "Numbered list", (el) => listLines(el, "ol")),
        btn("Heading", "Heading line", (el) => { const v = el.value, ls = v.lastIndexOf("\n", el.selectionStart - 1) + 1; if (v.slice(ls, ls + 2) === "# ") setValue(el, v.slice(0, ls) + v.slice(ls + 2), Math.max(ls, el.selectionStart - 2)); else setValue(el, `${v.slice(0, ls)}# ${v.slice(ls)}`, el.selectionStart + 2); }),
        h("span", { className: "rt-bar-sep" }),
        h("span", { className: "rt-emoji" },
          h("button", { type: "button", className: "rt-btn", title: "Emoji", tabIndex: -1, onMouseDown: (e) => { e.preventDefault(); setEmoji(!emoji); } }, "😀"),
          emoji ? h("div", { className: "rt-emoji-pop" },
            EMOJI.map((x) => h("button", { key: x, type: "button", className: "rt-emoji-btn", onMouseDown: (e) => { e.preventDefault(); if (ref.current) insert(ref.current, x); setEmoji(false); } }, x)),
            h("div", { className: "rt-emoji-hint" }, "Every emoji: Windows key + . (period), or Ctrl + Cmd + Space on a Mac")) : null)),
      h("textarea", { ...rest, ref, onKeyDown: (e) => { const done = onKey(e); if (onKeyDown) onKeyDown(e); return done; } }));
  }

  // its look, on whichever page loads it (the dashboard and the athlete app have different style sheets)
  const css = `
.rt { white-space: normal; overflow-wrap: anywhere; }
.rt-p { min-height: 1.2em; }
.rt-gap { height: 0.6em; }
.rt-h { font-weight: 700; margin: 4px 0 2px; }
.rt-h1 { font-size: 1.15em; } .rt-h2 { font-size: 1.07em; }
.rt-list { margin: 2px 0; padding-left: 1.4em; }
.rt-list li { margin: 1px 0; }
.rt-list li.rt-d1 { margin-left: 1.2em; } .rt-list li.rt-d2 { margin-left: 2.4em; } .rt-list li.rt-d3 { margin-left: 3.6em; }
.rt a { color: inherit; text-decoration: underline; }
.rt-edit { position: relative; display: flex; flex-direction: column; gap: 4px; width: 100%; }
.rt-edit > textarea { width: 100%; box-sizing: border-box; }
.rt-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
.rt-btn { font: inherit; font-size: 12px; line-height: 1; padding: 4px 7px; min-width: 26px; border-radius: 5px; border: 1px solid var(--border, rgba(127,127,127,0.35)); background: transparent; color: inherit; cursor: pointer; }
.rt-btn:hover { background: rgba(127,127,127,0.15); }
.rt-bar-sep { width: 1px; height: 16px; margin: 0 4px; background: var(--border, rgba(127,127,127,0.35)); }
.rt-emoji { position: relative; }
.rt-emoji-pop { position: absolute; z-index: 50; top: 28px; left: 0; width: 264px; padding: 6px; display: flex; flex-wrap: wrap; gap: 2px; border-radius: 8px; border: 1px solid var(--border, rgba(127,127,127,0.35)); background: var(--panel, #1e1e1e); box-shadow: 0 6px 20px rgba(0,0,0,0.35); }
.rt-emoji-btn { font-size: 18px; line-height: 1; width: 30px; height: 30px; border: 0; border-radius: 6px; background: transparent; cursor: pointer; }
.rt-emoji-btn:hover { background: rgba(127,127,127,0.2); }
.rt-emoji-hint { width: 100%; font-size: 11px; opacity: 0.7; margin-top: 4px; }
@media print { .rt-bar { display: none !important; } }
`;
  if (typeof document !== "undefined" && !document.getElementById("rt-style")) {
    const st = document.createElement("style");
    st.id = "rt-style";
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  window.RichKit = { blocksOf, spansOf, strip, toDom };
  window.RichText = RichText;
  window.RichTextarea = RichTextarea;
})();
