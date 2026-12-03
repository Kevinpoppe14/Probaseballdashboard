// Exercise search by tag, for re-ed work.
//
// The exercise library's tags (Re-Ed, Mobility, Corrective, Hip, Thoracic, ER, Scap…, taken from DST's Fytt library)
// make it searchable by what an exercise is for: "hip er mobility" finds the hip external-rotation mobility drills,
// "thoracic mobility" the T-spine ones. Every word typed has to match a word in the exercise's name, another name,
// a tag, its tier or its pattern (the start of a word is enough for 3 letters or more: "mob" finds Mobility).
//
//   ExerciseSearch.find(query, { family, limit, exclude })  the library's matches, best first
//   ReedPick       a Re-Ed placeholder in an athlete's program: their re-ed drills, a line, then other re-ed /
//                  mobility / corrective exercises from the library, all searchable (StandardProgramEditor)
//   TagSuggest     under an exercise name box in a re-education program: the library's matches for what's typed,
//                  tags included (SpeedProgramEditor, kind "reed")
//
// Plain script (no JSX), loaded before the dashboard's own code.
(function () {
  const h = React.createElement;
  const { useState, useEffect, useRef } = React;

  // what a re-ed slot is for: an exercise with one of these tags, or in one of these tiers
  const FAMILY = ["re-ed", "corrective", "rehab", "mobility", "soft tissue", "activation", "stability", "reflexive", "arm care", "breathing", "warm-up", "elbow enforcer"];
  const FAMILY_TIERS = ["Mobility / Prep", "Arm Care"];
  const inFamily = (e) => FAMILY_TIERS.includes(e.tier) || (e.tags || []).some((t) => FAMILY.includes(`${t}`.toLowerCase()));

  // the same spelling for the query and the library: T-spine is thoracic, re-ed / reed / re-education one word,
  // external / internal rotation ER / IR
  const clean = (s) => ` ${`${s || ""}`.toLowerCase()} `
    .replace(/t[\s-]?spine/g, " thoracic ")
    .replace(/re[\s-]?ed(ucation)?s?\b|\breeds?\b/g, " reed ")
    .replace(/external[\s-]+rotation/g, " er external ")
    .replace(/internal[\s-]+rotation/g, " ir internal ")
    .replace(/correctives\b/g, "corrective")
    .replace(/warm[\s-]?ups?\b/g, " warmup ");
  const words = (s) => clean(s).split(/[^a-z0-9]+/).filter(Boolean);

  // the library, indexed once per version of it
  let indexed = null, indexedOf = null, byEx = new Map();
  const index = () => {
    const all = window.AthleteStore.allExercises();
    if (indexedOf === all && indexed) return indexed;
    indexedOf = all;
    indexed = all.map((e) => ({
      e,
      name: new Set(words([e.name, ...(e.aliases || [])].join(" "))),
      tag: new Set(words([...(e.tags || []), e.tier, e.pattern].filter(Boolean).join(" "))),
      family: inFamily(e),
      key: clean(e.name).trim(),
    }));
    byEx = new Map(indexed.map((x) => [x.e, x]));
    return indexed;
  };
  // a word typed matches a whole word, or the start of one if it is 3 letters or more or the last word (still being typed)
  const hit = (set, tok, last) => set.has(tok) || ((last || tok.length >= 3) && [...set].some((w) => w.startsWith(tok)));

  // how well one exercise matches the words typed: null if any word is missing
  const score = (x, toks, q) => {
    let s = 0;
    for (let i = 0; i < toks.length; i += 1) {
      const t = toks[i], last = i === toks.length - 1;
      const inTag = hit(x.tag, t, last), inName = hit(x.name, t, last);
      if (!inTag && !inName) return null;
      s += (inTag ? 2 : 0) + (inName ? 1 : 0);
    }
    if (q && x.key.startsWith(q)) s += 3;
    if (x.family) s += 1;
    return s;
  };

  const find = (query, opts) => {
    const o = opts || {};
    const toks = words(query), q = clean(query).trim();
    if (!toks.length) return [];
    const skip = o.exclude || new Set();
    return index()
      .filter((x) => (!o.family || x.family) && !skip.has(x.e.name.trim().toLowerCase()))
      .map((x) => ({ x, s: score(x, toks, q) }))
      .filter((r) => r.s !== null)
      .sort((a, b) => b.s - a.s || a.x.e.name.localeCompare(b.x.e.name))
      .slice(0, o.limit || 30)
      .map((r) => r.x.e);
  };
  // whether an exercise matches every word typed (the library list's search)
  const matches = (e, query) => {
    const toks = words(query);
    if (!toks.length) return true;
    index();
    const x = byEx.get(e) || { name: new Set(words([e.name, ...(e.aliases || [])].join(" "))), tag: new Set(words([...(e.tags || []), e.tier, e.pattern].filter(Boolean).join(" "))), key: "" };
    return score(x, toks, "") !== null;
  };
  // the tags worth showing beside a result: the ones the search is about, not the tier or equipment
  const tagLine = (e) => (e.tags || []).slice(0, 5).join(" · ");

  window.ExerciseSearch = { find, matches, inFamily, words };

  // ---- the list both pickers draw: rows, with section headings and a line between --------------------------
  // items: [{ kind: "head", text } | { kind: "line" } | { kind: "note", text } | { kind: "pick", label, sub, value }]
  function PickList({ items, at, setAt, onPick }) {
    const listRef = useRef(null);
    useEffect(() => {
      const el = listRef.current && listRef.current.querySelector(".rs-item.on");
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    }, [at]);
    let n = -1;
    return h("div", { className: "rs-list", ref: listRef },
      items.map((it, i) => {
        if (it.kind === "head") return h("div", { key: i, className: `rs-head${it.cls ? ` ${it.cls}` : ""}` }, it.text);
        if (it.kind === "line") return h("div", { key: i, className: "rs-line" });
        if (it.kind === "note") return h("div", { key: i, className: "rs-note" }, it.text);
        n += 1;
        const k = n;
        return h("div", {
          key: i, className: `rs-item${k === at ? " on" : ""}${it.cls ? ` ${it.cls}` : ""}`,
          onMouseDown: (ev) => { ev.preventDefault(); onPick(it.value); },
          onMouseEnter: () => setAt(k),
        }, h("span", { className: "rs-name" }, it.label), it.sub ? h("span", { className: "rs-sub" }, it.sub) : null);
      }));
  }
  const picksOf = (items) => items.filter((it) => it.kind === "pick");

  // where a pop-up sits: under the box it belongs to, kept on screen, following it as the page scrolls
  function usePlace(anchor, open) {
    const [pos, setPos] = useState(null);
    useEffect(() => {
      if (!open || !anchor) { setPos(null); return undefined; }
      const place = () => {
        const r = anchor.getBoundingClientRect();
        const width = Math.max(300, Math.min(440, r.width));
        const left = Math.max(6, Math.min(r.left, window.innerWidth - width - 6));
        const below = window.innerHeight - r.bottom;
        setPos(below >= 220 || below >= r.top ? { left, top: r.bottom + 2, width, maxHeight: Math.max(160, below - 12) } : { left, bottom: window.innerHeight - r.top + 2, width, maxHeight: Math.max(160, r.top - 12) });
      };
      place();
      window.addEventListener("scroll", place, true);
      window.addEventListener("resize", place);
      return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
    }, [anchor, open]);
    return pos;
  }
  const popup = (pos, children, ref) => ReactDOM.createPortal(
    h("div", { className: "rs-pop", ref, style: { position: "fixed", zIndex: 4000, ...pos }, onMouseDown: (ev) => { if (ev.target.tagName !== "INPUT") ev.preventDefault(); } }, children),
    document.body);

  // ---- ReedPick --------------------------------------------------------------------------------------------
  // drills: the athlete's re-ed drills ({ name, sets, reps, group }); onPick(drill); onTypeOwn(button) to type
  // something else in the exercise's own box
  function ReedPick({ drills, first, onPick, onTypeOwn, className }) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState("");
    const [at, setAt] = useState(0);
    const btn = useRef(null), pop = useRef(null);
    const pos = usePlace(btn.current, open);
    useEffect(() => {
      if (!open) return undefined;
      const away = (ev) => { if (!(pop.current && pop.current.contains(ev.target)) && !(btn.current && btn.current.contains(ev.target))) setOpen(false); };
      document.addEventListener("mousedown", away, true);
      return () => document.removeEventListener("mousedown", away, true);
    }, [open]);
    useEffect(() => setAt(0), [q, open]);

    const toks = words(q);
    // the athlete's own, filtered by what's typed (their library tags count too)
    const lib = new Map(window.AthleteStore.allExercises().map((e) => [e.name.trim().toLowerCase(), e]));
    const ownMatch = (d) => {
      if (!toks.length) return true;
      const e = lib.get(d.name.trim().toLowerCase());
      const x = { name: new Set(words(d.name)), tag: new Set(e ? words([...(e.tags || []), e.tier, e.pattern].filter(Boolean).join(" ")) : []), key: "" };
      return score(x, toks, "") !== null;
    };
    const own = (drills || []).filter(ownMatch);
    const ownNames = new Set((drills || []).map((d) => d.name.trim().toLowerCase()));
    const more = toks.length ? find(q, { family: true, limit: 40, exclude: ownNames }) : [];
    const items = [];
    if ((drills || []).length) {
      items.push({ kind: "head", text: `${first}'s re-eds` });
      if (!own.length) items.push({ kind: "note", text: "None of theirs match" });
      [...new Set(own.map((d) => d.group))].forEach((g) => {
        items.push({ kind: "head", text: g, cls: "sub" });
        own.filter((d) => d.group === g).forEach((d) => {
          const sr = `${d.sets || ""}${d.reps || ""}`.trim() ? `${d.sets ? `${d.sets}x` : ""}${d.reps || ""}` : "";
          items.push({ kind: "pick", label: d.name, sub: sr, value: d });
        });
      });
    } else {
      items.push({ kind: "note", text: `No re-ed program on ${first}'s plan yet` });
    }
    items.push({ kind: "line" });
    items.push({ kind: "head", text: "Other re-ed, mobility & corrective exercises" });
    if (!toks.length) items.push({ kind: "note", text: "Type what it's for: hip ER mobility, thoracic, scap, ankle…" });
    else if (!more.length) items.push({ kind: "note", text: "Nothing tagged that way in the library" });
    more.forEach((e) => items.push({ kind: "pick", label: e.name, sub: tagLine(e), value: { name: e.name, sets: "", reps: "" } }));
    items.push({ kind: "line" });
    items.push({ kind: "pick", label: "✎ Type something else…", value: "__type__", cls: "rs-own" });
    const picks = picksOf(items);

    const choose = (v) => {
      setOpen(false);
      setQ("");
      if (v === "__type__") { if (onTypeOwn) onTypeOwn(btn.current); return; }
      onPick(v);
    };
    const keys = (ev) => {
      if (ev.key === "ArrowDown") { ev.preventDefault(); setAt((a) => Math.min(picks.length - 1, a + 1)); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
      else if (ev.key === "Enter") { ev.preventDefault(); if (picks[at]) choose(picks[at].value); }
      else if (ev.key === "Escape") { ev.preventDefault(); setOpen(false); }
      ev.stopPropagation();
    };

    return h(React.Fragment, null,
      h("button", {
        type: "button", ref: btn, className: `reed-pick ${className || ""}`,
        title: `Put one of ${first}'s re-ed drills here, search the library's re-ed / mobility / corrective exercises, or type your own`,
        onClick: () => setOpen((o) => !o),
      }, `Pick ${first}'s re-ed or search ▾`),
      open && pos ? popup(pos, [
        h("input", { key: "q", className: "rs-search", autoFocus: true, value: q, placeholder: "Search: hip ER mobility, thoracic…", onChange: (ev) => setQ(ev.target.value), onKeyDown: keys }),
        h(PickList, { key: "l", items, at, setAt, onPick: choose }),
      ], pop) : null);
  }
  window.ReedPick = ReedPick;

  // ---- TagSuggest -------------------------------------------------------------------------------------------
  // Watches the exercise name boxes (list="exercise-library-names") inside rootRef and, as one is typed in, lists
  // the library's matches under it, tags included: arrows and Enter (or a click) put one in the box.
  const setBox = (el, v) => {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  function TagSuggest({ rootRef }) {
    const [box, setBoxEl] = useState(null);
    const [q, setQ] = useState("");
    const [at, setAt] = useState(-1);
    const [shut, setShut] = useState(false);
    const st = useRef({});
    const pos = usePlace(box, !!box);
    const names = new Set(window.AthleteStore.allExercises().map((e) => e.name.trim().toLowerCase()));
    const exact = names.has(q.trim().toLowerCase());
    const results = !box || shut || exact || q.trim().length < 2 ? [] : find(q, { limit: 12 });
    st.current = { results, at, box };
    useEffect(() => setAt(-1), [q]);

    useEffect(() => {
      const root = rootRef && rootRef.current;
      if (!root) return undefined;
      const isName = (el) => el && el.getAttribute && el.getAttribute("list") === "exercise-library-names";
      const onIn = (ev) => { if (isName(ev.target)) { setBoxEl(ev.target); setQ(ev.target.value || ""); setShut(true); } };
      const onInput = (ev) => { if (isName(ev.target)) { setBoxEl(ev.target); setQ(ev.target.value || ""); setShut(false); } };
      const onOut = (ev) => { if (isName(ev.target)) setTimeout(() => { if (document.activeElement !== ev.target) setBoxEl((b) => (b === ev.target ? null : b)); }, 0); };
      const onKey = (ev) => {
        const s = st.current;
        if (!isName(ev.target) || ev.target !== s.box || !s.results.length) return;
        if (ev.key === "ArrowDown") { ev.preventDefault(); ev.stopPropagation(); setAt((a) => Math.min(s.results.length - 1, a + 1)); }
        else if (ev.key === "ArrowUp" && s.at >= 0) { ev.preventDefault(); ev.stopPropagation(); setAt((a) => a - 1); }
        else if (ev.key === "Enter" && s.at >= 0) { ev.preventDefault(); ev.stopPropagation(); setBox(ev.target, s.results[s.at].name); setShut(true); }
        else if (ev.key === "Escape") { ev.stopPropagation(); setShut(true); }
      };
      root.addEventListener("focusin", onIn);
      root.addEventListener("input", onInput);
      root.addEventListener("focusout", onOut);
      root.addEventListener("keydown", onKey, true);
      return () => { root.removeEventListener("focusin", onIn); root.removeEventListener("input", onInput); root.removeEventListener("focusout", onOut); root.removeEventListener("keydown", onKey, true); };
    }, [rootRef]);

    if (!box || !pos || !results.length) return null;
    const items = [{ kind: "head", text: "From the library (name or tag)" }, ...results.map((e) => ({ kind: "pick", label: e.name, sub: tagLine(e), value: e.name }))];
    return popup(pos, h(PickList, { items, at, setAt, onPick: (v) => { setBox(box, v); setShut(true); } }));
  }
  window.TagSuggest = TagSuggest;

  // the look, kept with the code
  if (!document.getElementById("rs-style")) {
    const css = document.createElement("style");
    css.id = "rs-style";
    css.textContent = `
.rs-pop { display: flex; flex-direction: column; background: var(--panel, #1b1f27); color: var(--text, #e8e8e8); border: 1px solid var(--border, rgba(255,255,255,0.15)); border-radius: 8px; box-shadow: 0 10px 28px rgba(0,0,0,0.35); overflow: hidden; font-size: 12.5px; }
.rs-search { margin: 6px; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border, rgba(255,255,255,0.2)); background: var(--bg, #11141a); color: inherit; font-size: 13px; }
.rs-list { overflow-y: auto; padding: 2px 0 6px; }
.rs-head { padding: 6px 10px 2px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-dim, #9aa3b2); }
.rs-head.sub { text-transform: none; letter-spacing: 0; font-weight: 600; padding-top: 3px; }
.rs-line { height: 1px; margin: 6px 8px; background: var(--border, rgba(255,255,255,0.18)); }
.rs-note { padding: 3px 10px; font-style: italic; color: var(--text-dim, #9aa3b2); }
.rs-item { display: flex; gap: 8px; align-items: baseline; justify-content: space-between; padding: 4px 10px; cursor: pointer; }
.rs-item.on { background: rgba(34, 197, 94, 0.18); }
.rs-name { font-weight: 600; }
.rs-sub { font-size: 11px; color: var(--text-dim, #9aa3b2); text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 55%; }
.rs-own .rs-name { font-weight: 500; font-style: italic; }
button.reed-pick { cursor: pointer; text-align: left; }
`;
    document.head.appendChild(css);
  }
})();
