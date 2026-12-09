// Pro Scout Day: the coaches' section (DST staff only: the tab shows for a dynamicsportstraining.com account, and the
// tables only answer to one, see supabase/migration_036_scout_day.sql).
//
//   Applications   every player who applied (scoutday.html, the public form): DST athletes are accepted on their own
//                  and free; anyone else's card is saved with Stripe, and Accept charges it ($ per date) through
//                  api/scout-day.js. If the bank wants the player to approve it, a payment link comes back to send.
//   Schedule       each date's time slots, filled from the accepted players (their preferred times first), with the
//                  type (bullpen / live) and catcher, and the schedule email to copy, as the scouts get it
//   Scouts         the scout list the emails go to
//   Setup          the scout days themselves: dates, times, slot length, spots, fee, where, the application's intro,
//                  and whether applications are open (the public link)
(function () {
  const { useState, useEffect, useRef } = React;
  const db = () => window.supabaseClient;
  const STATUS = {
    card_pending: ["No card yet", "#9a6b00"], pending: ["New", "#2563eb"], accepted: ["Accepted", "#15803d"],
    payment_due: ["Payment due", "#b45309"], declined: ["Declined", "#6b7280"], withdrawn: ["Withdrawn", "#6b7280"],
  };
  const money = (n) => `$${Number(n || 0).toLocaleString("en-US")}`;
  const shortDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const longDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const clock = (hm, short) => { const [h, m] = hm.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${short ? (h < 12 ? "a" : "p") : h < 12 ? " AM" : " PM"}`; };
  const slotsOf = (d) => {
    const out = [], step = Number(d.slotMinutes) || 15;
    const [sh, sm] = (d.start || "10:00").split(":").map(Number), [eh, em] = (d.end || "13:00").split(":").map(Number);
    for (let t = sh * 60 + sm; t + step <= eh * 60 + em; t += step) out.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
    // plus any slots added by hand in the Schedule tab
    return [...new Set([...out, ...(d.extraSlots || [])])].sort();
  };
  const addMinutes = (hm, n) => { const [h, m] = hm.split(":").map(Number), t = h * 60 + m + n; return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  const newId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const DEFAULT_INTRO = "We will have two Free Agent Pro Scout Days. Current DST athletes are registered free of charge but still need to fill out this application. All other athletes have a registration fee of $500 per date, charged only if your application is accepted. We send a pitch repertoire report and video to all pro teams, and you get a copy to share as you wish.\n\nPitchers get 30 pitches to showcase their stuff in a bullpen. Live at-bats are (6) 5-pitch at-bats. Half and half is 15 pitches followed by 3 at-bats.\n\nQuestions? Email info@dynamicsportstraining.com.";
  const NEW_EVENT = () => ({
    id: newId("sd"),
    data: {
      name: "Free Agent Pro Scout Day 2027", location: "Premier Baseball of Texas (Premier Training Facility building)", address: "20230 Cypress Rosehill Rd., Tomball, TX 77377",
      feePerDate: 500, open: false, intro: DEFAULT_INTRO,
      dates: [{ date: "2027-01-13", start: "10:00", end: "13:00", slotMinutes: 15, capacity: 12 }, { date: "2027-01-20", start: "10:00", end: "13:00", slotMinutes: 15, capacity: 12 }],
    },
  });
  // another location's scout day (DST Arizona, say): the fee and application text carried over from the one open in
  // the tab, everything else to fill in, closed until it's ready
  const BLANK_EVENT = (from) => ({
    id: newId("sd"),
    data: { name: "Free Agent Pro Scout Day", location: "", address: "", slug: "", feePerDate: from ? from.feePerDate : 500, open: false, intro: from ? from.intro : DEFAULT_INTRO, dates: [] },
  });
  const slugify = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // each scout day's own links: by its link name, or its id when it has none (the plain /scoutday and /scoutrsvp list
  // every open scout day for the player or scout to pick)
  const keyOf = (ev) => encodeURIComponent(ev.data.slug || ev.id);
  const publicUrl = (ev) => `${location.origin}/scoutday/${keyOf(ev)}`;
  const rsvpUrl = (ev) => `${location.origin}/scoutrsvp/${keyOf(ev)}`;
  const ALL = "all";
  const LISTS_ID = "sd_lists"; // the scout_events row that holds the Send tab's lists, not a scout day
  const HISTORY_ID = "sd_history"; // the scout_events row with the email history (written by api/scout-day.js), not a scout day
  const CHARGE_DAYS = 2; // api/scout-day.js CHARGE_AFTER_DAYS: an accepted player's card is charged this long after the email
  const chargeDay = (iso) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const DST_LOCATIONS = ["DST North", "DST West", "DST South", "DST Arizona", "DST Remote Training"];
  const firstDate = (ev) => ((ev.data.dates || [])[0] || {}).date || "9999";
  const placeOf = (ev) => (ev.data.location || ev.data.name || "").split("(")[0].trim();
  // the applicants as a spreadsheet: one row per player per date, sorted by location, then date, then time slot
  const downloadCsv = (groups, name) => {
    const cols = ["Location", "Scout day", "Date", "Time", "Name", "Status", "DST", "Position", "Bats", "Throws", "Age", "Height", "Weight", "Highest level", "Most recent level", "Type", "Arsenal", "Email", "Phone", "Agent", "Agency", "Agent email", "Agent phone", "Video", "Notes", "Questions", "Fee", "Paid"];
    const rows = [];
    groups.forEach(({ ev, apps }) => apps.forEach((a) => {
      const d = a.data, fee = d.dst ? 0 : (Number(ev.data.feePerDate) || 0) * (d.dates || []).length;
      (d.dates && d.dates.length ? d.dates : [""]).forEach((date) => rows.push([
        placeOf(ev), ev.data.name || "", date, ((d.slots || {})[date] || ""), d.fullName, (STATUS[a.status] || [a.status])[0], d.dst ? d.dstLocation || "Yes" : "",
        d.position, d.bats, d.throws, d.age, d.height, d.weight, d.highestLevel, d.recentLevel, d.pitchType, (d.arsenal || []).join("; "),
        d.email, d.phone, d.agent, d.agency, d.agentEmail, d.agentPhone, d.videoLink, d.notes, d.questions, fee ? fee : "Free", d.paid ? d.paid.amount : "",
      ]));
    }));
    rows.sort((x, y) => x[0].localeCompare(y[0]) || String(x[2]).localeCompare(String(y[2])) || String(x[3] || "99").localeCompare(String(y[3] || "99")) || String(x[4]).localeCompare(String(y[4])));
    const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [cols, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const authHeader = async () => {
    const { data } = await db().auth.getSession();
    return data && data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
  };
  // a player on the roster with this name (a DST athlete applying)
  const rosterMatch = (name) => {
    const S = window.AthleteStore;
    if (!S || !S.findAthleteByName) return null;
    try { return S.findAthleteByName(name); } catch (e) { return null; }
  };

  function ScoutDayPage() {
    const [events, setEvents] = useState(null);
    const [apps, setApps] = useState([]);
    const [scouts, setScouts] = useState([]);
    const [evId, setEvId] = useState("");
    const [lists, setLists] = useState({});
    const [tab, setTab] = useState("apps");
    const [err, setErr] = useState("");
    const load = async () => {
      setErr("");
      const [e, a, s] = await Promise.all([
        db().from("scout_events").select("*").neq("id", HISTORY_ID).order("created_at", { ascending: false }),
        db().from("scout_applications").select("*").order("created_at", { ascending: true }),
        db().from("scouts").select("*").order("created_at", { ascending: true }),
      ]);
      if (e.error) { setErr(/relation|does not exist/i.test(e.error.message) ? "The Scout Day tables aren't set up yet (supabase/migration_036_scout_day.sql)." : e.error.message); setEvents([]); return; }
      // the Send tab's lists (who's ticked, who was added) are kept in one row of their own, not a scout day
      const rows = e.data || [];
      setLists((rows.find((r) => r.id === LISTS_ID) || {}).data || {});
      setEvents(rows.filter((r) => r.id !== LISTS_ID));
      setApps(a.data || []);
      setScouts(s.data || []);
      setEvId((cur) => cur || (rows.find((r) => r.id !== LISTS_ID) || {}).id || "");
    };
    useEffect(() => { load(); }, []);
    if (!events) return <div className="panel"><div className="empty-state">Loading Pro Scout Day…</div></div>;
    const all = evId === ALL && events.length > 1;
    const ev = all ? null : events.find((x) => x.id === evId) || null;
    const evApps = apps.filter((a) => ev && a.event_id === ev.id);
    // the soonest scout day still to come (All locations' Send tab keeps its sent list there)
    const soonest = [...events].sort((a, b) => firstDate(a).localeCompare(firstDate(b))).find((x) => (x.data.dates || []).some((d) => d.date >= new Date().toISOString().slice(0, 10))) || events[0];
    // every location's scout day, soonest first, each with its own applicants
    const groups = [...events].sort((a, b) => firstDate(a).localeCompare(firstDate(b))).map((x) => ({ ev: x, apps: apps.filter((a) => a.event_id === x.id) }));
    const saveEvent = async (rec) => {
      const { error } = await db().from("scout_events").upsert({ id: rec.id, data: rec.data });
      if (error) { setErr(error.message); return false; }
      setEvId(rec.id);
      await load();
      return true;
    };
    const tabs = [["apps", `Applications${evApps.length ? ` (${evApps.length})` : ""}`], ["schedule", "Schedule"], ["coming", "Scouts coming"], ["scouts", `Scouts${scouts.length ? ` (${scouts.length})` : ""}`], ["send", "Send links"], ["history", "Email history"], ["setup", "Setup"]];
    return (
      <div className="panel scout-day">
        <div className="sd-top">
          <h2>Pro Scout Day</h2>
          {events.length > 0 && (
            <select value={all ? ALL : evId} onChange={(e) => { setEvId(e.target.value); if (e.target.value === ALL && !["apps", "coming", "scouts", "send", "history"].includes(tab)) setTab("apps"); }}>
              {events.length > 1 && <option value={ALL}>All locations</option>}
              {events.map((x) => <option key={x.id} value={x.id}>{x.data.name || "Scout day"}{x.data.location ? ` · ${x.data.location.split("(")[0].trim()}` : ""}{(x.data.dates || [])[0] ? ` · ${shortDate(x.data.dates[0].date)}` : ""}</option>)}
            </select>
          )}
        </div>
        {ev && <PublicLink ev={ev} othersOpen={events.filter((x) => x.id !== ev.id && x.data.open).length} />}
        {all && <AllLinks events={groups.map((g) => g.ev)} />}
        {err && <div className="facility-note">{err}</div>}
        {!events.length && !err && (
          <div className="empty-state">
            No scout day set up yet.{" "}
            <button className="btn" onClick={() => saveEvent(NEW_EVENT()).then(() => setTab("setup"))}>Set up the 2027 Scout Days (Jan 13 &amp; 20)</button>
          </div>
        )}
        {all && (
          <React.Fragment>
            <div className="sd-tabs pill-tabs tabbar">
              {[["apps", `Applications (${apps.length})`], ["scouts", `Scouts (${scouts.length})`], ["send", "Send links"], ["history", "Email history"]].map(([k, l]) => <button key={k} className={`pill-tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{l}</button>)}
              {tab === "apps" && <button className="btn btn-secondary" style={{ marginLeft: "auto" }} onClick={() => downloadCsv(groups, "scout-day-applicants-all-locations")}>Download all (CSV)</button>}
            </div>
            {tab === "apps" && groups.map((g) => (
              <div key={g.ev.id} className="sd-group">
                <h3><button className="program-name-link" title="Open this scout day" onClick={() => setEvId(g.ev.id)}>{g.ev.data.location ? g.ev.data.location.split("(")[0].trim() : g.ev.data.name}</button>
                  <span className="sd-dim"> {g.ev.data.name} · {(g.ev.data.dates || []).map((d) => shortDate(d.date)).join(" & ") || "no dates yet"} · {g.apps.length} applicant{g.apps.length === 1 ? "" : "s"}</span></h3>
                <Applications key={g.ev.id} ev={g.ev} apps={g.apps} reload={load} />
              </div>
            ))}
            {tab === "send" && soonest && <Send key="all" ev={soonest} allView apps={apps} events={events} scouts={scouts} lists={lists} reload={load} />}
            {tab === "coming" && <ScoutsComing events={all ? events : [ev]} scouts={scouts} />}
            {tab === "history" && <EmailHistory events={events} />}
            {tab === "scouts" && <Scouts scouts={scouts} events={events} reload={load} />}
          </React.Fragment>
        )}
        {ev && (
          <React.Fragment>
            <div className="sd-tabs pill-tabs tabbar">{tabs.map(([k, l]) => <button key={k} className={`pill-tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{l}</button>)}</div>
            {tab === "apps" && <Applications key={ev.id} ev={ev} apps={evApps} reload={load} />}
            {tab === "schedule" && <Schedule key={ev.id} ev={ev} apps={evApps} scouts={scouts} reload={load} saveEvent={saveEvent} />}
            {tab === "coming" && <ScoutsComing events={all ? events : [ev]} scouts={scouts} />}
            {tab === "history" && <EmailHistory events={events} />}
            {tab === "scouts" && <Scouts scouts={scouts} events={events} reload={load} />}
            {tab === "send" && <Send key={ev.id} ev={ev} apps={apps} events={events} scouts={scouts} lists={lists} reload={load} />}
            {tab === "setup" && <Setup key={ev.id} ev={ev} events={events} onSave={saveEvent} onNew={() => saveEvent(BLANK_EVENT(ev.data))} />}
          </React.Fragment>
        )}
      </div>
    );
  }

  // this scout day's own application link (/scoutday/arizona). The plain /scoutday shows the only open one, or a
  // choice when more than one location is taking applications.
  function PublicLink({ ev, othersOpen }) {
    const [copied, setCopied] = useState("");
    const copy = (k, url) => { navigator.clipboard.writeText(url); setCopied(k); setTimeout(() => setCopied(""), 1500); };
    const links = [
      ["players", "For players", "Application", publicUrl(ev), ev.data.open ? "Open" : "Closed", ev.data.open, ev.data.open && othersOpen > 0 ? `+${othersOpen} other location open` : ""],
      ["scouts", "For scouts", "RSVP", rsvpUrl(ev), ev.data.rsvpOpen === false ? "Off" : "On", ev.data.rsvpOpen !== false, ""],
    ];
    return (
      <div className="sd-links">
        {links.map(([k, who, what, url, state, on, extra]) => (
          <div key={k} className={`sd-linkcard ${k}`}>
            <div className="sd-linkhead"><b>{who}</b> · {what} link <span className={`sd-open ${on ? "on" : ""}`}>{state}</span>{extra && <span className="sd-dim"> {extra}</span>}</div>
            <div className="sd-linkrow">
              <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, "")}</a>
              <button className="btn btn-small-grey" onClick={() => copy(k, url)}>{copied === k ? "Copied" : "Copy"}</button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  // All locations: every link in one place. The main link (players choose a scout day there, scouts see them all),
  // then each location's own, led by its state (TX, AZ) like the players' choose-a-scout-day page.
  function AllLinks({ events }) {
    const [copied, setCopied] = useState("");
    const copy = (k, url) => { navigator.clipboard.writeText(url); setCopied(k); setTimeout(() => setCopied(""), 1500); };
    const stateOf = (x) => ((x.data.address || "").match(/,\s*([A-Z]{2})\s*\d{5}/) || [])[1] || "";
    const where = (x) => (x.data.location || "").split("(")[0].trim() || ((x.data.address || "").match(/,\s*([^,]+),\s*[A-Z]{2}\b/) || [])[1] || x.data.name || "Scout day";
    const cards = [
      ["players", "For players", "Application", `${location.origin}/scoutday`, publicUrl, (x) => [x.data.open ? "Open" : "Closed", !!x.data.open]],
      ["scouts", "For scouts", "RSVP", `${location.origin}/scoutrsvp`, rsvpUrl, (x) => [x.data.rsvpOpen === false ? "Off" : "On", x.data.rsvpOpen !== false]],
    ];
    const row = (k, label, url, state) => (
      <div key={k} className="sd-linkrow">
        <span className="sd-linkwhere">{label}</span>
        <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, "")}</a>
        {state && <span className={`sd-open ${state[1] ? "on" : ""}`}>{state[0]}</span>}
        <button className="btn btn-small-grey" onClick={() => copy(k, url)}>{copied === k ? "Copied" : "Copy"}</button>
      </div>
    );
    return (
      <div className="sd-links">
        {cards.map(([k, who, what, main, urlOf, statusOf]) => (
          <div key={k} className={`sd-linkcard ${k}`}>
            <div className="sd-linkhead"><b>{who}</b> · {what} links</div>
            {row(`${k}-all`, <b>All locations</b>, main)}
            {events.map((x) => row(`${k}-${x.id}`, <React.Fragment>{stateOf(x) && <b>{stateOf(x)}</b>} {where(x)}</React.Fragment>, urlOf(x), statusOf(x)))}
          </div>
        ))}
      </div>
    );
  }

  // ---- Applications ---------------------------------------------------------------------------------------------
  function Applications({ ev, apps, reload }) {
    const [open, setOpen] = useState(null);
    const [busy, setBusy] = useState("");
    const [note, setNote] = useState(null); // { id, text, url }
    const [filter, setFilter] = useState("all");
    const [onDate, setOnDate] = useState("");
    const dates = ev.data.dates || [];
    const setStatus = async (a, status) => {
      await db().from("scout_applications").update({ status, updated_at: new Date().toISOString() }).eq("id", a.id);
      reload();
    };
    // declined or withdrawn applications, gone for good. Nothing in Stripe changes: a declined player was never charged,
    // and a withdrawn player's payment (and any refund) stays in Stripe.
    const removeApps = async (list) => {
      if (!list.length) return;
      const kind = list.every((a) => a.status === "withdrawn") ? "withdrawn" : list.every((a) => a.status === "declined") ? "declined" : "declined and withdrawn";
      const stripe = list.some((a) => a.status === "withdrawn") ? " Any payment or refund stays in Stripe." : "";
      if (!window.confirm(list.length === 1 ? `Delete ${list[0].data.fullName}'s ${kind} application for good? This can't be undone.${stripe}` : `Delete all ${list.length} ${kind} applications for good? This can't be undone.${stripe}`)) return;
      const { error } = await db().from("scout_applications").delete().in("id", list.map((a) => a.id)).in("status", ["declined", "withdrawn"]);
      if (error) window.alert(error.message);
      reload();
    };
    const me = ((window.AthleteStore && window.AthleteStore.currentUserEmail && window.AthleteStore.currentUserEmail()) || "").toLowerCase();
    const isKevin = me === "kevin@dynamicsportstraining.com";
    // accept / charge-now / waive-decide, through api/scout-day.js (it emails the player)
    const act = async (a, action, extra) => {
      setBusy(a.id);
      setNote(null);
      const first = (a.data.fullName || "").split(" ")[0];
      try {
        const r = await fetch("/api/scout-day", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify({ action, id: a.id, ...(extra || {}) }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "That didn't work");
        const mail = j.emailed === false ? " The email to them didn't send, so let them know yourself." : "";
        if (j.scheduled) setNote({ id: a.id, text: `Accepted. ${first} has been emailed, and their card is charged ${money(j.fee)} on ${chargeDay(j.scheduled)} unless they ask not to be.${mail}` });
        else if (j.waived) setNote({ id: a.id, text: `Approved: their card won't be charged. ${first} has been emailed.${mail}` });
        else if (j.status === "accepted") setNote({ id: a.id, text: `${j.charged ? `${money(j.charged)} charged to the saved card.` : "Accepted (no charge)."} ${first} has been emailed.${mail}` });
        else setNote({ id: a.id, text: `The saved card couldn't be charged${j.reason ? ` (${j.reason})` : ""}. ${j.emailed ? `${first} has been emailed this payment link` : `Send ${first} this payment link`} for ${j.amount}; they're paid once it's done.`, url: j.url });
      } catch (e) { setNote({ id: a.id, text: e.message }); }
      setBusy("");
      reload();
    };
    const accept = (a) => {
      const fee = a.data.dst ? 0 : (Number(ev.data.feePerDate) || 0) * (a.data.dates || []).length;
      const card = a.data.stripe && a.data.stripe.paymentMethod;
      const msg = !fee ? `Accept ${a.data.fullName}? They'll get an email saying they're in.`
        : card ? `Accept ${a.data.fullName}? They'll get an email saying they're in and that the card they saved will be charged ${money(fee)} in ${CHARGE_DAYS} days, unless they ask not to be (you approve or deny that).`
          : `Accept ${a.data.fullName}? No card was saved, so they'll be emailed a ${money(fee)} payment link.`;
      if (window.confirm(msg)) act(a, "accept");
    };
    const counts = {};
    apps.forEach((a) => { counts[a.status] = (counts[a.status] || 0) + 1; });
    const perDate = dates.map((d) => ({ d, n: apps.filter((a) => ["accepted", "payment_due"].includes(a.status) && (a.data.dates || []).includes(d.date)).length }));
    const shown = apps.filter((a) => (filter === "all" || a.status === filter) && (!onDate || (a.data.dates || []).includes(onDate)));
    return (
      <div>
        <div className="sd-summary">
          {perDate.map(({ d, n }) => (
            <button key={d.date} className={`sd-pill ${onDate === d.date ? "on" : ""}`} title={onDate === d.date ? "Show every date" : "Show only the players for this date"} onClick={() => setOnDate(onDate === d.date ? "" : d.date)}>
              {shortDate(d.date)}: <b>{n}</b>{d.capacity ? ` / ${d.capacity}` : ""} in · {apps.filter((a) => (a.data.dates || []).includes(d.date)).length} applied
            </button>
          ))}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All ({apps.length})</option>
            {Object.keys(STATUS).filter((k) => counts[k]).map((k) => <option key={k} value={k}>{STATUS[k][0]} ({counts[k]})</option>)}
          </select>
          {counts.declined > 0 && <button className="btn-link sd-del" onClick={() => removeApps(apps.filter((a) => a.status === "declined"))}>Delete {counts.declined} declined</button>}
          {counts.withdrawn > 0 && <button className="btn-link sd-del" onClick={() => removeApps(apps.filter((a) => a.status === "withdrawn"))}>Delete {counts.withdrawn} withdrawn</button>}
          {apps.length > 0 && <button className="btn-link" onClick={() => downloadCsv([{ ev, apps }], `scout-day-applicants-${slugify(placeOf(ev)) || "list"}`)}>Download list (CSV)</button>}
        </div>
        {!apps.length && <div className="empty-state">No applications yet. Once applications are open (Setup), the public link takes them.</div>}
        <table className="sd-table">
          {shown.length > 0 && <thead><tr><th>Player</th><th>Dates</th><th>Pos</th><th>Level</th><th>Ht / Wt</th><th>Type</th><th>Fee</th><th>Status</th><th></th></tr></thead>}
          <tbody>
            {shown.map((a) => {
              const d = a.data, st = STATUS[a.status] || [a.status, "#666"];
              const match = d.dst ? rosterMatch(d.fullName) : null;
              return (
                <React.Fragment key={a.id}>
                  <tr className={open === a.id ? "open" : ""}>
                    <td>
                      <button className="program-name-link" onClick={() => setOpen(open === a.id ? null : a.id)}>{d.fullName}</button>
                      {d.dst && <span className="sd-dst" title={match ? "On the roster" : "Says DST athlete, but no one on the roster has this name: check"}>{d.dstLocation || "DST"}{match ? "" : " ?"}</span>}
                    </td>
                    <td>{(d.dates || []).map(shortDate).join(", ")}</td>
                    <td>{d.position}{d.throws ? ` (${d.bats || "?"}/${d.throws})` : ""}</td>
                    <td>{d.highestLevel}</td>
                    <td>{d.height}{d.weight ? ` / ${d.weight}` : ""}</td>
                    <td>{d.pitchType}</td>
                    <td>{d.dst ? "Free" : money((Number(ev.data.feePerDate) || 0) * (d.dates || []).length)}{d.paid ? " ✓" : ""}</td>
                    <td>
                      <span className="sd-status" style={{ background: st[1] }}>{st[0]}</span>
                      {a.status === "accepted" && d.charge && d.charge.state === "scheduled" && <div className="sd-dim">Card charged {chargeDay(d.charge.chargeAt)}</div>}
                      {a.status === "accepted" && d.charge && d.charge.state === "waived" && <div className="sd-dim">Paying another way (approved)</div>}
                      {a.status === "accepted" && d.charge && d.charge.state === "requested" && <div className="sd-ask">Asked not to be charged: “{d.charge.reason}”</div>}
                    </td>
                    <td className="sd-actions">
                      {["pending", "card_pending"].includes(a.status) && <button className="btn" disabled={busy === a.id} onClick={() => accept(a)}>{busy === a.id ? "…" : "Accept"}</button>}
                      {a.status === "accepted" && d.charge && d.charge.state === "requested" && (isKevin
                        ? <React.Fragment>
                            <button className="btn" disabled={busy === a.id} title="Their card isn't charged; they pay another way" onClick={() => window.confirm(`Approve: don't charge ${d.fullName}'s card? They'll be emailed.`) && act(a, "waive-decide", { approve: true })}>Approve</button>
                            <button className="btn-link" disabled={busy === a.id} onClick={() => window.confirm(`Deny: charge ${d.fullName}'s card ${money(d.charge.fee || d.fee || 0)} now? They'll be emailed.`) && act(a, "waive-decide", { approve: false })}>Deny &amp; charge</button>
                          </React.Fragment>
                        : <span className="sd-dim">Kevin decides</span>)}
                      {a.status === "accepted" && d.charge && d.charge.state === "scheduled" && <button className="btn-link" disabled={busy === a.id} onClick={() => window.confirm(`Charge ${d.fullName}'s card ${money(d.charge.fee || d.fee || 0)} now, instead of on ${chargeDay(d.charge.chargeAt)}?`) && act(a, "charge-now")}>Charge now</button>}
                      {a.status === "payment_due" && d.stripe && d.stripe.payUrl && <button className="btn-link" onClick={() => navigator.clipboard.writeText(d.stripe.payUrl)}>Copy pay link</button>}
                      {["pending", "card_pending", "payment_due"].includes(a.status) && <button className="btn-link" onClick={() => setStatus(a, "declined")}>Decline</button>}
                      {a.status === "accepted" && <button className="btn-link" title="Takes them off the list (refunds are done in Stripe)" onClick={() => { if (window.confirm(`Mark ${d.fullName} as withdrawn? Any refund is done in Stripe.`)) setStatus(a, "withdrawn"); }}>Withdraw</button>}
                      {["declined", "withdrawn"].includes(a.status) && <button className="btn-link" onClick={() => setStatus(a, d.stripe && d.stripe.paymentMethod ? "pending" : d.dst ? "accepted" : "card_pending")}>Undo</button>}
                      {["declined", "withdrawn"].includes(a.status) && <button className="btn-link sd-del" onClick={() => removeApps([a])}>Delete</button>}
                    </td>
                  </tr>
                  {note && note.id === a.id && <tr><td colSpan={9} className="sd-note">{note.text}{note.url && <> <a href={note.url} target="_blank" rel="noreferrer">Payment link</a> <button className="btn-link" onClick={() => navigator.clipboard.writeText(note.url)}>Copy</button></>}</td></tr>}
                  {open === a.id && (
                    <tr><td colSpan={9} className="sd-detail">
                      <div><b>Email</b> {d.email} · <b>Phone</b> {d.phone} · <b>Age</b> {d.age}</div>
                      <div><b>Most recent</b> {d.recentLevel}{d.agent || d.agentEmail ? <> · <b>Agent</b> {[d.agent, d.agency && `(${d.agency})`, d.agentEmail, d.agentPhone].filter(Boolean).join(" ")}</> : ""}</div>
                      {d.arsenal && d.arsenal.length > 0 && <div><b>Arsenal</b> {d.arsenal.join(", ")}</div>}
                      {d.preferredSlots && d.preferredSlots.length > 0 && <div><b>Preferred times</b> {d.preferredSlots.map((s) => clock(s)).join(", ")}</div>}
                      {d.videoLink && <div><b>Video</b> <a href={d.videoLink} target="_blank" rel="noreferrer">{d.videoLink}</a></div>}
                      {d.notes && <div><b>Notes</b> {d.notes}</div>}
                      {d.questions && <div><b>Questions</b> {d.questions}</div>}
                      <div className="sd-dim">Applied {new Date(a.created_at).toLocaleString()}{d.acceptedBy ? ` · accepted by ${d.acceptedBy}` : ""}{d.paid ? ` · paid ${money(d.paid.amount)} (${d.paid.via})` : ""}{a.status === "card_pending" ? " · no card saved yet: Accept sends a payment link instead" : ""}</div>
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  // ---- Schedule -------------------------------------------------------------------------------------------------
  function Schedule({ ev, apps, scouts, reload, saveEvent }) {
    const dates = ev.data.dates || [];
    const [date, setDate] = useState(dates[0] ? dates[0].date : "");
    const [copied, setCopied] = useState(false);
    const [newSlot, setNewSlot] = useState("");
    const [told, setTold] = useState(""); // who was just emailed their time
    const day = dates.find((d) => d.date === date);
    if (!day) return <div className="empty-state">Add the dates in Setup first.</div>;
    const slots = slotsOf(day);
    // extra slots for this date (kept on the date in the scout day's setup); the default is the one after the last
    const nextSlot = slots.length ? addMinutes(slots[slots.length - 1], Number(day.slotMinutes) || 15) : day.start || "10:00";
    const saveExtra = (list) => saveEvent({ ...ev, data: { ...ev.data, dates: dates.map((d) => (d.date === date ? { ...d, extraSlots: [...new Set(list)].sort() } : d)) } });
    const addSlot = async () => {
      const t = newSlot || nextSlot;
      if (slots.includes(t)) return;
      await saveExtra([...(day.extraSlots || []), t]);
      setNewSlot("");
    };
    const removeSlot = (s) => saveExtra((day.extraSlots || []).filter((x) => x !== s));
    const going = apps.filter((a) => ["accepted", "payment_due"].includes(a.status) && (a.data.dates || []).includes(date));
    const slotOf = (a) => (a.data.slots || {})[date] || "";
    const bySlot = {};
    going.forEach((a) => { if (slotOf(a)) bySlot[slotOf(a)] = a; });
    const unplaced = going.filter((a) => !slotOf(a) || !slots.includes(slotOf(a)));
    const put = async (a, slot, extra) => {
      const data = { ...a.data, slots: { ...(a.data.slots || {}), [date]: slot }, ...(extra || {}) };
      await db().from("scout_applications").update({ data, updated_at: new Date().toISOString() }).eq("id", a.id);
    };
    // a player given a time, or a new one, is emailed it right away (api/scout-day.js "slot-notice" sends only when
    // their time is new or different from the last one they were sent). Someone taken out of a slot hears nothing
    // until they're given their next one.
    const tellSlots = async (ids) => {
      const names = [];
      for (const id of [...new Set(ids)]) {
        try {
          const r = await fetch("/api/scout-day", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify({ action: "slot-notice", id }) });
          const j = await r.json();
          if (r.ok && j.sent && j.sent.length) names.push(`${j.name} (${j.sent.map((x) => `${x.was ? "changed to " : ""}${clock(x.slot)}`).join(", ")})`);
          else if (!r.ok) names.push(`couldn't email ${j.name || "one player"}: ${j.error || "error"}`);
        } catch (e) { names.push(`couldn't email: ${e.message}`); }
      }
      setTold(names.length ? `Emailed their time: ${names.join("; ")}` : "");
    };
    const assign = async (slot, appId) => {
      const cur = bySlot[slot];
      if (cur && cur.id !== appId) await put(cur, "");
      const a = going.find((x) => x.id === appId);
      if (a) { await put(a, slot); await tellSlots([a.id]); }
      reload();
    };
    const setCatcher = async (a, v) => { await put(a, slotOf(a), { catcher: { ...(a.data.catcher || {}), [date]: v } }); reload(); };
    // the unplaced players into open slots: each one's preferred times first (in the order they applied), then the
    // first open slot
    const autoFill = async () => {
      const used = new Set(Object.keys(bySlot)), placed = [];
      for (const a of unplaced) {
        const pick = (a.data.preferredSlots || []).find((s) => slots.includes(s) && !used.has(s)) || slots.find((s) => !used.has(s));
        if (!pick) break;
        used.add(pick);
        await put(a, pick);
        placed.push(a.id);
      }
      await tellSlots(placed);
      reload();
    };
    const emailText = () => {
      const lines = slots.filter((s) => bySlot[s]).map((s) => `${clock(s, true)}- ${bySlot[s].data.fullName}`);
      return `Hello All-\n\nPlease find our schedule below for our scout day this ${longDate(date)} at ${ev.data.location || ""}:\n\n${ev.data.address || ""}\n\nIf you have any questions at all, please let me know!\n\n${lines.join("\n")}\n`;
    };
    return (
      <div>
        <div className="sd-summary">
          {dates.map((d) => <button key={d.date} className={`btn btn-small-grey ${d.date === date ? "on" : ""}`} onClick={() => setDate(d.date)}>{shortDate(d.date)}</button>)}
          <span className="sd-dim">{going.length} going · {slots.length} slots of {day.slotMinutes || 15} min</span>
          <span className="sd-addslot">
            <input type="time" step="300" value={newSlot || nextSlot} onChange={(e) => setNewSlot(e.target.value)} />
            <button className="btn btn-small-grey" onClick={addSlot} disabled={slots.includes(newSlot || nextSlot)}>+ Add slot</button>
          </span>
          {unplaced.length > 0 && <button className="btn" onClick={autoFill}>Fill {unplaced.length} into open slots</button>}
          <button className="btn btn-secondary" onClick={() => { navigator.clipboard.writeText(emailText()); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy schedule email"}</button>
          <span className="sd-dim" style={{ flexBasis: "100%" }}>{told || "Players are emailed their time as soon as they're put in a slot, and again if it changes."}</span>
        </div>
        <table className="sd-table">
          <thead><tr><th>Time</th><th>Player</th><th>Pos</th><th>Level</th><th>Type</th><th>Catcher</th><th>Phone</th></tr></thead>
          <tbody>
            {slots.map((s) => {
              const a = bySlot[s];
              return (
                <tr key={s}>
                  <td>{clock(s)}{(day.extraSlots || []).includes(s) && !a && <button className="sd-x" title="Remove this added slot" onClick={() => removeSlot(s)}>×</button>}</td>
                  <td>
                    <select value={a ? a.id : ""} onChange={(e) => assign(s, e.target.value)}>
                      <option value="">—</option>
                      {going.map((x) => <option key={x.id} value={x.id}>{x.data.fullName}{slotOf(x) && slotOf(x) !== s ? ` (${clock(slotOf(x))})` : ""}{(x.data.preferredSlots || []).includes(s) ? " ★" : ""}</option>)}
                    </select>
                  </td>
                  <td>{a ? a.data.position : ""}</td>
                  <td>{a ? a.data.highestLevel : ""}</td>
                  <td>{a ? a.data.pitchType : ""}</td>
                  <td>{a && <input className="sd-catcher" defaultValue={(a.data.catcher || {})[date] || ""} placeholder="Catcher" onBlur={(e) => e.target.value !== ((a.data.catcher || {})[date] || "") && setCatcher(a, e.target.value)} />}</td>
                  <td>{a ? a.data.phone : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {unplaced.length > 0 && <div className="sd-dim" style={{ marginTop: 8 }}>Not in a slot yet: {unplaced.map((a) => a.data.fullName).join(", ")}</div>}
        <div className="sd-dim" style={{ marginTop: 6 }}>★ a time the player asked for</div>
        {(() => {
          // the scouts who RSVP'd for this date (the scout RSVP form, /scoutrsvp)
          const coming = (scouts || []).map((s) => ({ s, r: (s.data.rsvps || []).find((r) => r.eventId === ev.id && (r.dates || []).includes(date)) })).filter((x) => x.r);
          const heads = coming.reduce((n, x) => n + (Number(x.r.attendees) || 1), 0);
          return (
            <div className="sd-group">
              <h3>Scouts coming: {coming.length}{heads > coming.length ? ` (${heads} people)` : ""}</h3>
              {!coming.length && <div className="sd-dim">No RSVPs for this date yet. Scouts RSVP at {rsvpUrl(ev).replace(/^https?:\/\//, "")}.</div>}
              {coming.length > 0 && (
                <table className="sd-table">
                  <thead><tr><th>Name</th><th>Organization</th><th>Email</th><th>Phone</th><th>Group</th><th>Notes</th></tr></thead>
                  <tbody>{coming.map(({ s, r }) => <tr key={s.id}><td>{s.data.name}{s.data.title ? <div className="sd-dim">{s.data.title}</div> : null}</td><td>{s.data.organization}</td><td>{s.data.email}</td><td>{s.data.phone}</td><td>{r.attendees || 1}</td><td className="sd-dim">{r.notes}</td></tr>)}</tbody>
                </table>
              )}
            </div>
          );
        })()}
      </div>
    );
  }

  // ---- Scouts coming ---------------------------------------------------------------------------------------------
  // Who has RSVP'd (/scoutrsvp) for each date, one location or all of them, for when an agent or a player asks which
  // clubs will be there: each date with its clubs and scouts, and a Copy button for a line naming just the clubs
  // (no scouts' names or emails) to paste into a reply. Dates still to come; past ones behind "Show past dates".
  function ScoutsComing({ events, scouts }) {
    const [past, setPast] = useState(false);
    const [copied, setCopied] = useState("");
    const today = new Date().toISOString().slice(0, 10);
    const days = [];
    (events || []).forEach((ev) => (ev.data.dates || []).forEach((d) => { if (d.date && (past || d.date >= today)) days.push({ ev, date: d.date }); }));
    days.sort((a, b) => a.date.localeCompare(b.date));
    const hasPast = (events || []).some((ev) => (ev.data.dates || []).some((d) => d.date && d.date < today));
    const orgOf = (s) => (s.data.organization || "").trim() || "No club given";
    const copy = (key, text) => { navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(""), 1500); };
    return (
      <div>
        <div className="sd-dim" style={{ marginBottom: 8 }}>Scouts who have RSVP'd for each date. Copy clubs gives a line with just the clubs, to paste into a reply to an agent or a player.</div>
        {hasPast && <label className="sd-dim"><input type="checkbox" checked={past} onChange={(e) => setPast(e.target.checked)} /> Show past dates</label>}
        {!days.length && <div className="sd-dim" style={{ marginTop: 10 }}>No scout day dates {past ? "" : "coming up "}yet.</div>}
        {days.map(({ ev, date }) => {
          const coming = (scouts || []).map((s) => ({ s, r: (s.data.rsvps || []).find((r) => r.eventId === ev.id && (r.dates || []).includes(date)) })).filter((x) => x.r);
          const heads = coming.reduce((n, x) => n + (Number(x.r.attendees) || 1), 0);
          const clubs = {};
          coming.forEach((x) => { (clubs[orgOf(x.s)] = clubs[orgOf(x.s)] || []).push(x); });
          const names = Object.keys(clubs).sort((a, b) => a.localeCompare(b));
          const real = names.filter((n) => n !== "No club given");
          const key = `${ev.id}|${date}`;
          const line = `Scouts committed for ${longDate(date)} (${placeOf(ev)}): ${real.length ? real.join(", ") : "none yet"}${real.length ? ` (${real.length} club${real.length === 1 ? "" : "s"})` : ""}.`;
          return (
            <div key={key} className={`sd-group ${date < today ? "sd-faded" : ""}`}>
              <h3>{longDate(date)} · {placeOf(ev)} <span className="sd-dim">{coming.length ? `${coming.length} scout${coming.length === 1 ? "" : "s"}${heads > coming.length ? ` (${heads} people)` : ""} from ${real.length} club${real.length === 1 ? "" : "s"}` : "no RSVPs yet"}</span>
                {coming.length > 0 && <button className="btn btn-secondary" style={{ marginLeft: 10 }} title={line} onClick={() => copy(key, line)}>{copied === key ? "Copied" : "Copy clubs"}</button>}</h3>
              {coming.length > 0 && (
                <table className="sd-table">
                  <thead><tr><th>Club</th><th>Scout</th><th>Group</th><th>Email / phone</th><th>Notes</th></tr></thead>
                  <tbody>{names.flatMap((n) => clubs[n].map(({ s, r }, i) => (
                    <tr key={s.id}><td>{i === 0 ? <b>{n}</b> : ""}</td><td>{s.data.name || s.data.email}{s.data.title ? <div className="sd-dim">{s.data.title}</div> : null}</td><td>{r.attendees || 1}</td><td>{s.data.email}{s.data.phone ? <div className="sd-dim">{s.data.phone}</div> : null}</td><td className="sd-dim">{r.notes}</td></tr>
                  )))}</tbody>
                </table>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // ---- Scouts ---------------------------------------------------------------------------------------------------
  // The contact lists, kept apart (MLB scouts, scouting directors, NPB, KBO, independent managers and pitching
  // coaches, agents): filter to one and Copy emails gives just that list. Scouts who RSVP on /scoutrsvp land here
  // with the days they're coming. "Outdated" or "Bounced" entries stay for the record but aren't copied.
  const LISTS = ["MLB scouts", "MLB scouting directors", "NPB (Japan)", "KBO (Korea)", "Independent managers", "Independent pitching coaches", "Agents", "Agents & industry", "Other"];
  const MLB_CLUBS = /diamondbacks|athletics|braves|orioles|red sox|cubs|white sox|reds\b|guardians|rockies|tigers|astros|royals|angels|dodgers|marlins|brewers|twins|mets\b|yankees|phillies|pirates|padres|giants|mariners|cardinals|rays\b|rangers|blue jays|nationals/i;
  const listOf = (s) => s.data.list || (/industry/i.test(s.data.status || "") ? "Agents & industry" : /kbo|lions \(/i.test(s.data.organization || "") ? "KBO (Korea)" : MLB_CLUBS.test(s.data.organization || "") ? "MLB scouts" : "Other");
  const inactive = (s) => /outdated|bounced/i.test(s.data.status || "");
  function Scouts({ scouts, events, reload }) {
    const [paste, setPaste] = useState("");
    const [pasteList, setPasteList] = useState("MLB scouts");
    const [msg, setMsg] = useState("");
    const [q, setQ] = useState("");
    const [list, setList] = useState("");
    const [copied, setCopied] = useState(false);
    const evName = (id) => { const e = (events || []).find((x) => x.id === id); return e ? placeOf(e) : "Scout day"; };
    // pasted rows: a CSV with Name, Organization, Email, Status, Note (the scout list's own columns), or just emails
    const addPasted = async () => {
      const have = new Set(scouts.map((s) => (s.data.email || "").toLowerCase()));
      const rows = paste.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).filter((l) => !/^name\s*,/i.test(l));
      const recs = [];
      rows.forEach((l) => {
        const cells = l.split(/,|\t/).map((c) => c.trim());
        const email = (cells.find((c) => /\S+@\S+\.\S+/.test(c)) || "").replace(/^.*<|>.*$/g, "").toLowerCase();
        if (!email || have.has(email)) return;
        have.add(email);
        const [name, organization, , status, note] = cells.length >= 3 ? cells : ["", "", email];
        recs.push({ id: newId("sc"), data: { name: name || "", organization: organization || "", email, status: status || "Scout", note: note || "", list: pasteList } });
      });
      if (!recs.length) { setMsg("Nothing new to add (no new email addresses)."); return; }
      const { error } = await db().from("scouts").insert(recs);
      setMsg(error ? error.message : `Added ${recs.length} to ${pasteList}.`);
      setPaste("");
      reload();
    };
    const save = async (s, patch) => { await db().from("scouts").update({ data: { ...s.data, ...patch } }).eq("id", s.id); reload(); };
    const remove = async (s) => { if (window.confirm(`Take ${s.data.email} off the scout list for good?`)) { await db().from("scouts").delete().eq("id", s.id); reload(); } };
    const counts = {};
    scouts.forEach((s) => { counts[listOf(s)] = (counts[listOf(s)] || 0) + 1; });
    const inList = scouts.filter((s) => !list || listOf(s) === list);
    const shown = inList.filter((s) => !q || [s.data.name, s.data.organization, s.data.email, s.data.title].join(" ").toLowerCase().includes(q.toLowerCase()));
    const active = inList.filter((s) => !inactive(s) && s.data.email);
    return (
      <div>
        <div className="sd-summary">
          <button className={`sd-pill ${!list ? "on" : ""}`} onClick={() => setList("")}>All ({scouts.length})</button>
          {LISTS.filter((l) => counts[l] || l === list).map((l) => <button key={l} className={`sd-pill ${list === l ? "on" : ""}`} onClick={() => setList(l)}>{l} ({counts[l] || 0})</button>)}
        </div>
        <div className="sd-summary">
          <input className="facility-search" value={q} placeholder="Search scouts" onChange={(e) => setQ(e.target.value)} />
          <button className="btn btn-secondary" title="Not the Outdated or Bounced ones" onClick={() => { navigator.clipboard.writeText(active.map((s) => s.data.email).join(", ")); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : `Copy ${active.length} ${list ? `${list} ` : ""}emails`}</button>
          <a className="btn-link" href="/scoutrsvp" target="_blank" rel="noreferrer">Scout RSVP form ↗</a>
        </div>
        <table className="sd-table">
          <thead><tr><th>Name</th><th>Organization</th><th>Email</th><th>List</th><th>Status</th><th>Coming</th><th>Note</th><th></th></tr></thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id} className={inactive(s) ? "sd-faded" : ""}>
                <td>{s.data.name}{s.data.title ? <div className="sd-dim">{s.data.title}</div> : null}</td><td>{s.data.organization}</td><td>{s.data.email}{s.data.phone ? <div className="sd-dim">{s.data.phone}</div> : null}</td>
                <td><select value={listOf(s)} onChange={(e) => save(s, { list: e.target.value })}>{LISTS.map((l) => <option key={l}>{l}</option>)}</select></td>
                <td><select value={inactive(s) ? (/bounced/i.test(s.data.status) ? "Bounced" : "Outdated") : s.data.status || "Scout"} onChange={(e) => save(s, { status: e.target.value })}>{["Scout", "Industry", "Check", "Bounced", "Outdated"].map((x) => <option key={x}>{x}</option>)}</select></td>
                <td>{(s.data.rsvps || []).map((r) => <div key={r.eventId} className="sd-rsvp">{evName(r.eventId)}: {(r.dates || []).map(shortDate).join(", ")}{r.attendees > 1 ? ` (${r.attendees})` : ""}</div>)}</td>
                <td className="sd-dim">{s.data.note}</td>
                <td><button className="btn-link" onClick={() => remove(s)}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="facility-field wide" style={{ marginTop: 14 }}><span>Add contacts: paste rows (Name, Organization, Email, Status, Note) or just email addresses, one per line, into</span>
          <select value={pasteList} onChange={(e) => setPasteList(e.target.value)} style={{ maxWidth: 260 }}>{LISTS.map((l) => <option key={l}>{l}</option>)}</select>
          <textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} />
          <div><button className="btn" disabled={!paste.trim()} onClick={addPasted}>Add</button> <span className="sd-dim">{msg}</span></div>
        </div>
      </div>
    );
  }

  // ---- Send links -----------------------------------------------------------------------------------------------
  // Three lists, kept apart: current DST athletes (the roster, with an email) and past participants (players accepted
  // at another scout day) get the player application; scouts (the Scouts tab, not Bounced or Outdated) get the RSVP
  // link. Untick someone to leave them off (it's remembered), add people by hand, and send: one email per person, from
  // Kevin, through api/scout-day.js. Who got it for this scout day is kept, so a second send skips them.
  const SEND_LISTS = [["athletes", "Current DST athletes", "application"], ["past", "Past participants", "application"], ["scouts", "Scouts", "RSVP"], ["agents", "Agents", "application"]];
  const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || "");
  // "January 13th"
  const dayNth = (iso) => {
    const d = new Date(`${iso}T12:00:00`), n = d.getDate(), s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
    return `${d.toLocaleDateString("en-US", { month: "long" })} ${n}${s}`;
  };
  const NUMS = ["no", "one", "2", "3", "4", "5"];
  // The emails start from Kevin's own announcement (the one sent to scouts on Dec 29, 2024, "DST Free Agent Pro
  // Scout Day 2025"), filled in with this scout day's dates, times, place and links; the player version follows it.
  // {first} becomes each person's first name, {players} the players accepted so far (see playerList).
  const WORDS = ["no", "one", "two", "three", "four", "five", "six"];
  const defaultText = (ev, list, kind, date, evs) => {
    const d = ev.data, dates = d.dates || [], n = dates.length;
    const name = d.name || "Free Agent Pro Scout Day";
    // the scouts' Friday updates and day-before order: informative, not selling ({count}, {players}, {schedule} fill in)
    const spot = [d.location, d.address].filter(Boolean).join(", ");
    if (list === "scouts" && kind === "friday") return { subject: `${name}: update ({count} pitchers registered)`, message: `Hello All-\n\nA quick update on the ${name} on ${dates.map((x) => dayNth(x.date)).join(" and ") || "the dates coming soon"}${spot ? ` at ${spot}` : ""}.\n\n{count} pitchers are registered so far:\n\n{players}\n\n[Add this week's notes here: new names, anyone throwing well, schedule news. Or delete this line.]\n\nEvery pitch will be on TrackMan, and each pitcher gets a pitch repertoire video that we'll send out after the day. The official order and time slots go out the day before.\n\nIf you haven't RSVP'd yet, the link is below. Please let me know if there are any questions!` };
    if (list === "scouts" && kind === "final") {
      const x = dates.find((y) => y.date === date) || dates[0] || {};
      const hrs = x.start ? `${ampm(x.start)}-${ampm(x.end || "13:00")}` : "10:00am-1:00pm";
      return { subject: `${name}: order and times for ${dayNth(date)}`, message: `Hello All-\n\nHere is the official order and time slots for tomorrow, ${dayNth(date)}${d.location ? `, at ${d.location}` : ""}:\n\n${String(d.address || "").replace(/,\s*/, "\n")}\n\n{schedule}\n\nWe'll run ${hrs}: bullpens and some live AB's, with every pitch on TrackMan. Food will be provided for all scouts in attendance. Times can shift a little on the day.\n\nIf you have any questions at all, please let me know!` };
    }
    // The announcement covers every upcoming scout day, all locations, one line per date. The scouts' version follows
    // the one Kevin sent on Dec 3, 2026 (short, RSVP at the link); the players' follows last year's.
    const all = evs && evs.length ? evs : [ev];
    const rows = all.flatMap((e) => (e.data.dates || []).map((x) => ({ e, x }))).sort((a, b) => a.x.date.localeCompare(b.x.date));
    const hrs = (x) => (x.start ? `${ampm(x.start)}-${ampm(x.end || "13:00")}` : "10:00am-1:00pm");
    const where = (e) => [(e.data.location || "").split("(")[0].trim(), e.data.address].filter(Boolean).join(", ");
    const lines = rows.map(({ e, x }) => `- ${new Date(`${x.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" })}, ${dayNth(x.date)}, ${hrs(x)}: ${where(e)}`).join("\n") || "- Dates coming soon";
    const title = ((all.find((e) => /20\d\d/.test(e.data.name || "")) || ev).data.name) || name;
    const many = rows.length > 1;
    const nm = many ? title.replace(/Scout Day\b/, "Scout Days") : title;
    const howMany = `${WORDS[rows.length] || rows.length} ${many ? "dates" : "date"}`;
    if (list === "scouts") return { subject: `${nm}: RSVP`, message: `Hi {first},\n\nWe're holding our ${nm} on ${howMany}:\n\n${lines}\n\nFree agent pitchers throw bullpens and live at-bats, with every pitch on TrackMan. Food will be provided for all scouts in attendance.\n\nWe also are aware things can be an issue with the lockout, so we will be strictly enforcing compliance on these days with no covered players present.\n\nIf you or anyone from your club plans to come, please RSVP at the link below (pick the day or days you're coming) and we'll send you the player schedule before the day.` };
    const fee = list === "athletes"
      ? "As a current DST athlete, you're registered free of charge, but you still need to fill out the application at the link below to get a spot."
      : `The registration fee is ${money(d.feePerDate || 0)} per date, charged only if your application is accepted (free for current DST athletes). Apply at the link below.`;
    const cap = Math.max(0, ...all.flatMap((e) => (e.data.dates || []).map((x) => Number(x.capacity) || 0)));
    // agents: the same dates, written for passing along to their free agent pitchers
    if (list === "agents") return { subject: `DST ${nm}: for your free agent pitchers`, message: `Hi {first},\n\nWe're holding our ${nm} on ${howMany}:\n\n${lines}\n\nIf you represent free agent pitchers looking for their next job, this is a chance for them to be seen. They throw bullpens and live at-bats in front of pro scouts, with every pitch on TrackMan. Each pitcher gets a pitch repertoire video, which goes to all 30 MLB teams with his data, and he gets a copy to keep and share.\n\nThe registration fee is ${money(d.feePerDate || 0)} per date, charged only if the application is accepted. Players apply at the link below${all.length > 1 ? " and pick their location and date(s)" : ""}.\n\n${cap ? `Spots are limited (${cap} per day). ` : ""}Please pass this along to any of your guys it would be good for, and let me know if there are any questions!` };
    return { subject: `DST ${nm}`, message: `Hello {first}-\n\nI would like to announce that we will have ${many ? `${WORDS[rows.length] || rows.length} Free Agent Scout Days` : "a Free Agent Scout Day"} as we have done the past couple of years:\n\n${lines}\n\nThe days will follow the normal structure of bullpens and some live AB's while we collect video, TrackMan data, etc. Every pitcher gets a pitch repertoire video, which goes to all 30 MLB teams with your data, and you get a copy to keep and share.\n\n${fee}${all.length > 1 ? " Pick your location and date(s) on the application." : ""}\n\n${cap ? `Spots are limited (${cap} per day), so please apply soon. ` : ""}Please let me know if there are any questions!` };
  };
  // the players accepted so far for this scout day, by date when there's more than one (for {players}), each with
  // what a scout wants at a glance: "Jake Smith (RHP, 24, Frontier League)"
  const goingOf = (ev, apps) => apps.filter((a) => a.event_id === ev.id && ["accepted", "payment_due"].includes(a.status));
  const who = (a) => {
    const d = a.data, pos = /hp\b/i.test(d.position || "") || !d.throws ? d.position : `${d.throws}HP`;
    const bits = [pos, d.age, d.recentLevel || d.highestLevel].filter(Boolean);
    return `${d.fullName}${bits.length ? ` (${bits.join(", ")})` : ""}`;
  };
  const playerList = (ev, apps) => {
    const going = goingOf(ev, apps);
    const dates = ev.data.dates || [];
    if (!going.length) return "(more to come)";
    if (dates.length < 2) return going.map(who).join("\n");
    return dates.map((d) => { const on = going.filter((a) => (a.data.dates || []).includes(d.date)); return on.length ? `${dayNth(d.date)}\n${on.map(who).join("\n")}` : ""; }).filter(Boolean).join("\n\n");
  };
  // every upcoming scout day's players, by date with its place (the all-locations announcement's {players})
  const playerListAll = (evs, apps) => evs.flatMap((e) => (e.data.dates || []).map((x) => ({ e, date: x.date }))).sort((a, b) => a.date.localeCompare(b.date))
    .map(({ e, date }) => { const on = goingOf(e, apps).filter((a) => (a.data.dates || []).includes(date)); return on.length ? `${dayNth(date)} (${(e.data.location || e.data.name || "").split("(")[0].trim()})\n${on.map(who).join("\n")}` : ""; })
    .filter(Boolean).join("\n\n") || "(more to come)";
  // the order and times (for {schedule}): one date's, or every date's under its day
  const ampm = (hm) => clock(hm, true).replace(/a$/, "am").replace(/p$/, "pm");
  const scheduleList = (ev, apps, only) => {
    const going = goingOf(ev, apps);
    const days = (ev.data.dates || []).filter((d) => !only || d.date === only);
    const one = (d) => going.map((a) => ({ a, s: (a.data.slots || {})[d.date] })).filter((x) => x.s && (x.a.data.dates || []).includes(d.date))
      .sort((x, y) => x.s.localeCompare(y.s)).map((x) => `${ampm(x.s)} - ${who(x.a)}`).join("\n") || "(times coming soon)";
    return days.length === 1 ? one(days[0]) : days.map((d) => `${dayNth(d.date)}\n${one(d)}`).join("\n\n");
  };
  // The scouts' emails for a scout day: the announcement, an update each Friday until the first date, and the order and
  // times the day before each date. Each keeps its own sent list, so no one gets the same one twice. The Fridays start
  // from the week the announcement first went out (or this week, before it has).
  const isoDay = (dt) => new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const scoutEmails = (ev) => {
    const dates = (ev.data.dates || []).map((d) => d.date).sort();
    const out = [{ key: "", kind: "announcement", label: "Announcement" }];
    if (!dates.length) return out;
    const firstSent = Object.values((ev.data.sent || {}).scouts || {}).sort()[0];
    const from = firstSent ? firstSent.slice(0, 10) : isoDay(new Date());
    const f = new Date(`${from}T12:00:00`);
    f.setDate(f.getDate() + ((5 - f.getDay() + 7) % 7)); // the Friday on or after
    for (; isoDay(f) < dates[0]; f.setDate(f.getDate() + 7)) out.push({ key: `friday-${isoDay(f)}`, kind: "friday", label: `Friday update · ${shortDate(isoDay(f))}` });
    dates.forEach((d) => {
      const b = new Date(`${d}T12:00:00`);
      b.setDate(b.getDate() - 1);
      out.push({ key: `final-${d}`, kind: "final", date: d, label: `Order & times · ${shortDate(isoDay(b))}${dates.length > 1 ? ` (for ${shortDate(d)})` : ""}` });
    });
    return out;
  };
  // Every Scout Day email, newest first (api/scout-day.js records them): each send from the Send tab (to agents,
  // scouts or players) as one entry with everyone it went to and the message, and every automatic email
  // (acceptances, time slots, payments, RSVP confirmations, the notes to staff) on its own. Click one for the details.
  // ---- the message editor: bold, italics, underline, text colors, links and lists. A message with formatting is
  // kept as HTML (api/scout-day.js cleans it before sending); one without (the prepared drafts, older templates) stays
  // plain text, one paragraph per blank line, and becomes HTML once it's formatted.
  const isHtml = (s) => /<\/?(b|strong|i|em|u|br|p|div|span|font|a|ul|ol|li)\b/i.test(s || "");
  const escHtml = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const toHtml = (s) => (isHtml(s) ? s : String(s || "").split(/\n\s*\n/).map((p) => `<p>${escHtml(p).replace(/\n/g, "<br>")}</p>`).join(""));
  const TEXT_COLORS = [["Black", "#222222"], ["DST red", "#c8102e"], ["Blue", "#1a56db"], ["Green", "#15803d"], ["Orange", "#c2410c"], ["Gray", "#6b7280"]];
  function RichText({ value, resetKey, onChange }) {
    const ref = useRef(null);
    // loads the message when it's a different one (another list or email, or Start over), not on every keystroke
    useEffect(() => { if (ref.current) ref.current.innerHTML = toHtml(value); }, [resetKey]);
    const run = (cmd, arg) => {
      if (!ref.current) return;
      ref.current.focus();
      document.execCommand("styleWithCSS", false, cmd === "foreColor");
      document.execCommand(cmd, false, arg);
      onChange(ref.current.innerHTML);
    };
    const keep = (e) => e.preventDefault(); // so a toolbar click doesn't lose the selected text
    const link = () => {
      const u = window.prompt("Link to (https://…)", "https://");
      if (u && /^(https?:\/\/|mailto:)\S+$/i.test(u.trim())) run("createLink", u.trim());
    };
    return (
      <div className="sd-rt">
        <div className="sd-rt-bar">
          <button type="button" title="Bold" onMouseDown={keep} onClick={() => run("bold")}><b>B</b></button>
          <button type="button" title="Italics" onMouseDown={keep} onClick={() => run("italic")}><i>I</i></button>
          <button type="button" title="Underline" onMouseDown={keep} onClick={() => run("underline")}><u>U</u></button>
          <span className="sd-rt-sep" />
          {TEXT_COLORS.map(([n, c]) => <button type="button" key={c} title={`${n} text`} className="sd-rt-swatch" style={{ background: c }} onMouseDown={keep} onClick={() => run("foreColor", c)} />)}
          <span className="sd-rt-sep" />
          <button type="button" title="Make the selected text a link" onMouseDown={keep} onClick={link}>Link</button>
          <button type="button" title="Bulleted list" onMouseDown={keep} onClick={() => run("insertUnorderedList")}>• List</button>
          <button type="button" title="Take the formatting off the selected text" onMouseDown={keep} onClick={() => { run("removeFormat"); run("unlink"); }}>Clear formatting</button>
        </div>
        <div ref={ref} className="sd-rt-body" contentEditable suppressContentEditableWarning onInput={() => onChange(ref.current.innerHTML)} />
      </div>
    );
  }
  const HISTORY_KINDS = [["all", "All"], ["agents", "Agents"], ["scouts", "Scouts"], ["players", "Players"], ["auto", "Automatic to players & scouts"], ["staff", "To staff"]];
  const historyGroup = (m) => (m.list === "agents" ? "agents" : m.list === "scouts" ? "scouts" : m.list ? "players" : /^To staff/.test(m.kind || "") ? "staff" : "auto");
  const whenSent = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  function EmailHistory({ events }) {
    const [rows, setRows] = useState(null);
    const [f, setF] = useState("all");
    const [q, setQ] = useState("");
    const [open, setOpen] = useState("");
    const load = async () => {
      const { data, error } = await db().from("scout_events").select("data").eq("id", HISTORY_ID).maybeSingle();
      setRows(error ? [] : (data && data.data && data.data.entries) || []);
    };
    useEffect(() => { load(); }, []);
    if (!rows) return <div className="empty-state">Loading the email history…</div>;
    const evName = (id) => { const e = events.find((x) => x.id === id); return e ? placeOf(e) : ""; };
    const shown = rows.filter((m) => (f === "all" || historyGroup(m) === f) && (!q || `${m.kind} ${m.subject} ${(m.to || []).join(" ")} ${(m.failed || []).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
    return (
      <div>
        <div className="sd-summary">
          {HISTORY_KINDS.map(([k, l]) => <button key={k} className={`sd-pill ${f === k ? "on" : ""}`} onClick={() => setF(k)}>{l} ({k === "all" ? rows.length : rows.filter((m) => historyGroup(m) === k).length})</button>)}
          <input className="facility-search" value={q} placeholder="Search a name, email or subject" onChange={(e) => setQ(e.target.value)} />
          <button className="btn-link" onClick={load}>Refresh</button>
        </div>
        <table className="sd-table">
          <thead><tr><th>Sent</th><th>Email</th><th>Subject</th><th>To</th><th>Scout day</th><th>By</th></tr></thead>
          <tbody>
            {shown.map((m) => {
              const to = m.to || [], failed = m.failed || [];
              return (
                <React.Fragment key={m.id}>
                  <tr style={{ cursor: "pointer" }} title="Click for the details" onClick={() => setOpen(open === m.id ? "" : m.id)}>
                    <td className="sd-dim" style={{ whiteSpace: "nowrap" }}>{whenSent(m.at)}</td>
                    <td>{m.kind}</td>
                    <td>{m.subject}</td>
                    <td>{to.length === 1 ? to[0] : `${to.length} people`}{failed.length ? <span style={{ color: "#c8102e" }}> · {failed.length} didn't send</span> : ""}</td>
                    <td className="sd-dim">{m.eventId ? evName(m.eventId) : m.list ? "All locations" : ""}</td>
                    <td className="sd-dim">{m.by ? m.by.split("@")[0] : "Automatic"}</td>
                  </tr>
                  {open === m.id && (
                    <tr><td colSpan={6}>
                      <div className="sd-preview">
                        <div className="sd-dim">{whenSent(m.at)}{m.via ? ` · from ${m.via}` : ""}{m.link ? <> · button to <a href={m.link} target="_blank" rel="noreferrer">{m.link.replace(/^https?:\/\//, "")}</a></> : ""}{m.note ? ` · ${m.note}` : ""}</div>
                        <b>{m.subject}</b>
                        {m.html ? <div className="sd-previewbody sd-rich" dangerouslySetInnerHTML={{ __html: m.html }} /> : m.text && <div className="sd-previewbody">{m.text}</div>}
                        <div><b>Sent to ({to.length}):</b> {to.join(", ") || "no one"}</div>
                        {failed.length > 0 && <div style={{ color: "#c8102e" }}><b>Didn't send ({failed.length}):</b> {failed.join(", ")}{m.error ? ` (${m.error})` : ""}</div>}
                      </div>
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
            {!shown.length && <tr><td colSpan={6} className="sd-dim">{rows.length ? "Nothing matches." : "No emails recorded yet. Every Scout Day email is recorded here from now on."}</td></tr>}
          </tbody>
        </table>
      </div>
    );
  }
  // allView: All locations is picked, so every list sends the all-locations announcement (ev is just the soonest
  // scout day, where the sent list is kept); the scouts' Friday updates and day-before order stay with each scout day
  function Send({ ev, apps, events, scouts, lists, reload, allView }) {
    const [list, setList] = useState("athletes");
    const [store, setStore] = useState(lists);
    const [athletes, setAthletes] = useState(null);
    const [text, setText] = useState({});
    const [q, setQ] = useState("");
    const [scoutLists, setScoutLists] = useState([]); // none picked: every list
    const [camp, setCamp] = useState(""); // which scout email: "" the announcement, else friday-<date> / final-<date>
    const [preview, setPreview] = useState(false);
    const [resend, setResend] = useState(false);
    const [add, setAdd] = useState("");
    const [addTo, setAddTo] = useState("MLB scouts");
    const [busy, setBusy] = useState("");
    const [msg, setMsg] = useState("");
    useEffect(() => {
      db().from("athletes").select("id,name:data->>name,email:data->>email,loc:data->>dstLocation,grp:data->>rosterGroup,status:data->>status,league:data->>league,team:data->>team")
        .then(({ data }) => setAthletes((data || []).filter((a) => a.grp !== "coaches" && a.grp !== "hs-youth" && (a.status || "active").toLowerCase() === "active" && a.loc && emailOk((a.email || "").trim()))));
    }, []);
    const mine = store[list] || {};
    const off = new Set(mine.off || []);
    // who starts ticked: everyone, except current DST athletes, where only the free agents do. "off" holds the ones
    // unticked by hand, "on" the ones ticked by hand that start unticked (athletes under contract)
    const on = new Set(mine.on || []);
    const ticked = (p) => (p.startOff ? on.has(p.email) : !off.has(p.email));
    const saveStore = async (patch) => {
      const next = { ...store, [list]: { ...mine, ...patch } };
      setStore(next);
      const { error } = await db().from("scout_events").upsert({ id: LISTS_ID, data: next });
      if (error) setMsg(error.message);
    };
    // every scout day still to come, soonest first
    const today = isoDay(new Date());
    const upcoming = [...events.filter((e) => (e.data.dates || []).some((x) => x.date >= today)), ...(events.some((e) => e.id === ev.id) ? [] : [ev])]
      .sort((a, b) => ((a.data.dates || [])[0] || {}).date > ((b.data.dates || [])[0] || {}).date ? 1 : -1);
    // everyone on this list: { email, name, info, extra }
    const evName = (id) => { const e = events.find((x) => x.id === id); return e ? placeOf(e) : "Scout day"; };
    // the players who start ticked: free agents, and players on a Mexican League (LMB) roster
    const isFa = (a) => a.league === "Free Agent" || /^free agents?$/i.test((a.team || "").trim());
    const isMex = (a) => a.league === "LMB";
    const base = list === "athletes" ? (athletes || []).map((a) => ({ email: a.email.trim().toLowerCase(), name: a.name || "", info: `${a.loc}${isFa(a) ? " · Free agent" : isMex(a) ? " · Mexico (LMB)" : ""}`, startOff: !isFa(a) && !isMex(a) }))
      : list === "past" ? apps.filter((a) => !upcoming.some((e) => e.id === a.event_id) && ["accepted", "payment_due"].includes(a.status) && emailOk(a.data.email)).map((a) => ({ email: a.data.email.trim().toLowerCase(), name: a.data.fullName || "", info: `${evName(a.event_id)} ${(a.data.dates || []).map(shortDate).join(", ")}` }))
        : list === "agents" ? scouts.filter((s) => !inactive(s) && emailOk(s.data.email) && listOf(s) === "Agents").map((s) => ({ email: s.data.email.trim().toLowerCase(), name: s.data.name || "", info: s.data.organization || "" }))
        // (agents have their own list and email, so the scouts' never go to them)
        : scouts.filter((s) => !inactive(s) && emailOk(s.data.email) && listOf(s) !== "Agents" && (!scoutLists.length || scoutLists.includes(listOf(s)))).map((s) => ({ email: s.data.email.trim().toLowerCase(), name: s.data.name || "", info: [s.data.organization, listOf(s)].filter(Boolean).join(" · ") }));
    const seen = new Set();
    const onTab = list === "scouts" || list === "agents"; // these two lists are the Scouts tab's people
    const people = [...base, ...(onTab ? [] : (mine.extra || []).map((p) => ({ ...p, info: p.info || "Added", extra: true })))].filter((p) => !seen.has(p.email) && seen.add(p.email));
    // which email: the players' lists have the one; scouts pick from the announcement, the Friday updates and the
    // day-before order. Each is logged (and its text kept) under its own key: "scouts" for the announcement,
    // "scouts:friday-2026-12-11" and so on for the rest.
    const emails = list === "scouts" && !allView ? scoutEmails(ev) : [{ key: "", kind: "announcement", label: "" }];
    const cur = emails.find((e) => e.key === camp) || emails[0];
    const logKey = cur.key ? `${list}:${cur.key}` : list;
    // The announcement is one email for every location: it lists all the upcoming dates, links to the all-locations
    // RSVP / application page, and counts as sent if it went out from any scout day's Send tab.
    const announce = !cur.key;
    const merged = (k) => Object.assign({}, ...(announce ? events : [ev]).map((e) => (e.data.sent || {})[k] || {}));
    // already sent this email (the application, by either player list)
    const sentLog = merged(logKey);
    const otherLog = onTab ? {} : merged(list === "athletes" ? "past" : "athletes");
    const sentOn = (e) => sentLog[e] || otherLog[e] || "";
    const shown = people.filter((p) => !q || `${p.name} ${p.email} ${p.info}`.toLowerCase().includes(q.toLowerCase()));
    const going = people.filter((p) => ticked(p) && (resend || !sentOn(p.email)));
    // the message: what's being edited, else the template saved for this list, else what went out last for this
    // scout day, else the announcement built from last year's
    // (the announcement's template is the list's; each Friday / day-before draft is its own, for this scout day)
    const tplKey = cur.key ? `${logKey}@${ev.id}` : list;
    const saved = (store.templates || {})[tplKey];
    // (the announcement starts from the all-locations text, not what went out last from one scout day)
    const t = text[logKey] || saved || (announce ? null : (ev.data.inviteText || {})[logKey]) || defaultText(ev, list, cur.kind, cur.date, upcoming);
    const setT = (k, v) => setText({ ...text, [logKey]: { ...t, [k]: v } });
    // {players}, {count} and {schedule} are filled in here, from the dashboard, when it's sent; {first} by the server
    const count = String(announce ? upcoming.reduce((n, e) => n + goingOf(e, apps).length, 0) : goingOf(ev, apps).length);
    // (in a formatted message the lists go in as lines of text: escaped, one per line)
    const fillOut = (s, html) => {
      const v = (x) => (html ? escHtml(x).replace(/\n/g, "<br>") : x);
      return s.replace(/\{players\}/g, () => v(announce && upcoming.length > 1 ? playerListAll(upcoming, apps) : playerList(ev, apps))).replace(/\{count\}/g, count).replace(/\{schedule\}/g, () => v(scheduleList(ev, apps, cur.date)));
    };
    const fill = (s, name, html) => fillOut(s, html).replace(/\{first\}/g, () => { const f = (name || "").trim().split(/\s+/)[0] || "there"; return html ? escHtml(f) : f; });
    const [rtVer, setRtVer] = useState(0); // bumped to load a fresh message into the editor (Start over)
    const saveTemplate = async () => {
      const next = { ...store, templates: { ...(store.templates || {}), [tplKey]: { subject: t.subject, message: t.message } } };
      setStore(next);
      const { error } = await db().from("scout_events").upsert({ id: LISTS_ID, data: next });
      setMsg(error ? error.message : cur.key ? "Draft saved." : "Saved as this list's template.");
    };
    // tick / untick a list of people: a hand-made choice goes in "on" or "off", and going back to how they start clears it
    const setTicks = (ps, yes) => {
      const o = new Set(off), n = new Set(on);
      ps.forEach((p) => { if (p.startOff) { if (yes) n.add(p.email); else n.delete(p.email); } else if (yes) o.delete(p.email); else o.add(p.email); });
      saveStore({ off: [...o], on: [...n] });
    };
    const toggle = (p) => setTicks([p], !ticked(p));
    const setAll = (yes) => setTicks(shown, yes);
    // back to how everyone starts (current athletes: just the free agents ticked)
    const resetTicks = () => { const s = new Set(shown.map((p) => p.email)); saveStore({ off: [...off].filter((e) => !s.has(e)), on: [...on].filter((e) => !s.has(e)) }); };
    // pasted lines: "Name, email" or just an email; scouts go onto the Scouts tab's list, players onto this list
    const addPeople = async () => {
      const have = new Set(onTab ? scouts.map((s) => (s.data.email || "").toLowerCase()) : people.map((p) => p.email));
      const rows = [];
      add.split(/\r?\n/).forEach((l) => {
        const email = ((l.match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/) || [])[0] || "").toLowerCase();
        if (!email || have.has(email)) return;
        have.add(email);
        const rest = l.replace(/<?[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+>?/, "").split(/,|\t/).map((c) => c.trim()).filter(Boolean);
        rows.push({ email, name: rest[0] || "", organization: rest[1] || "" });
      });
      if (!rows.length) { setMsg("No new email addresses in that."); return; }
      if (onTab) {
        const { error } = await db().from("scouts").insert(rows.map((r) => ({ id: newId("sc"), data: { name: r.name, organization: r.organization, email: r.email, status: list === "agents" ? "Industry" : "Scout", note: "", list: list === "agents" ? "Agents" : addTo } })));
        if (error) { setMsg(error.message); return; }
        reload();
      } else await saveStore({ extra: [...(mine.extra || []), ...rows.map((r) => ({ email: r.email, name: r.name }))] });
      setMsg(`Added ${rows.length}.`);
      setAdd("");
    };
    const removeExtra = (e) => saveStore({ extra: (mine.extra || []).filter((p) => p.email !== e) });
    const label = SEND_LISTS.find((l) => l[0] === list);
    const link = announce ? `${location.origin}/${list === "scouts" ? "scoutrsvp" : "scoutday"}` : list === "scouts" ? rsvpUrl(ev) : publicUrl(ev);
    const send = async () => {
      if (!going.length || !t.subject.trim() || !t.message.trim()) return;
      // (the announcement's link is every scout day's page, so it's closed only when every one of them is)
      const live = announce ? upcoming : [ev];
      if (list !== "scouts" && !live.some((e) => e.data.open) && !window.confirm(`Applications are closed for ${live.length > 1 ? "every scout day" : "this scout day"} (Setup), so the link won't take applications yet. Send anyway?`)) return;
      if (list === "scouts" && live.every((e) => e.data.rsvpOpen === false) && !window.confirm(`Scout RSVPs are off for ${live.length > 1 ? "every scout day" : "this scout day"} (Setup). Send anyway?`)) return;
      if (/\[Add /.test(t.message) && !window.confirm("The message still has the [Add this week's notes…] line in it. Send anyway?")) return;
      if (!window.confirm(cur.key ? `Email "${cur.label}" to ${going.length} scouts? Each gets their own email from info@dynamicsportstraining.com.` : `Email the ${label[2]} link to ${going.length} ${label[1].toLowerCase()}? Each gets their own email from info@dynamicsportstraining.com.`)) return;
      setMsg("");
      const batch = newId("b"); // this send, as one entry in the email history
      let sent = 0;
      const failed = [];
      for (let i = 0; i < going.length; i += 8) {
        setBusy(`Sending… ${sent} of ${going.length}`);
        try {
          const r = await fetch("/api/scout-day", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeader()) }, body: JSON.stringify({ action: "invite", batch, eventId: ev.id, list, key: cur.key, all: announce && upcoming.length > 1, subject: fillOut(t.subject.replace(/\{players\}|\{schedule\}/g, "")), message: fillOut(t.message, isHtml(t.message)), recipients: going.slice(i, i + 8).map((p) => ({ email: p.email, name: p.name })) }) });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || "That didn't work");
          sent += j.sent.length;
          failed.push(...j.failed.map((f) => f.email));
        } catch (e) { failed.push(...going.slice(i, i + 8).map((p) => p.email)); setMsg(e.message); break; }
      }
      setBusy("");
      setMsg(`Sent to ${sent}.${failed.length ? ` Didn't send to ${failed.length}: ${failed.join(", ")}` : ""}`);
      reload();
    };
    return (
      <div>
        <div className="sd-summary">
          {SEND_LISTS.map(([k, l, what]) => <button key={k} className={`sd-pill ${list === k ? "on" : ""}`} onClick={() => { setList(k); setQ(""); setMsg(""); }}>{l} <span className="sd-dim">→ {what}</span></button>)}
        </div>
        {allView && <div className="sd-dim" style={{ marginBottom: 8 }}>All locations: each list gets the announcement with every upcoming date and place, linking to the page with every scout day. The scouts' Friday updates and day-before order are on each location's own Send links.</div>}
        {list === "scouts" && (
          <div className="sd-summary">
            <span className="sd-dim">Send to:</span>
            <button className={`sd-pill ${!scoutLists.length ? "on" : ""}`} onClick={() => setScoutLists([])}>All lists</button>
            {LISTS.filter((l) => l !== "Agents" && scouts.some((s) => listOf(s) === l)).map((l) => <button key={l} className={`sd-pill ${scoutLists.includes(l) ? "on" : ""}`} title="Pick as many as you like" onClick={() => setScoutLists(scoutLists.includes(l) ? scoutLists.filter((x) => x !== l) : [...scoutLists, l])}>{l} ({scouts.filter((s) => listOf(s) === l && !inactive(s) && emailOk(s.data.email)).length})</button>)}
          </div>
        )}
        {list === "scouts" && (
          <div className="sd-summary">
            <span className="sd-dim">Email:</span>
            {emails.map((e) => {
              const n = Object.keys(e.key ? (ev.data.sent || {})[`scouts:${e.key}`] || {} : Object.assign({}, ...events.map((x) => (x.data.sent || {}).scouts || {}))).length;
              return <button key={e.key || "announce"} className={`sd-pill ${cur.key === e.key ? "on" : ""}`} onClick={() => { setCamp(e.key); setMsg(""); setPreview(false); }}>{e.label}<span className="sd-dim"> · {n ? `sent to ${n}` : "ready"}</span></button>;
            })}
          </div>
        )}
        <div className="sd-send">
          <div>
            <div className="sd-summary">
              <input className="facility-search" value={q} placeholder="Search" onChange={(e) => setQ(e.target.value)} />
              <button className="btn-link" onClick={() => setAll(true)}>Tick all</button>
              <button className="btn-link" onClick={() => setAll(false)}>Untick all</button>
              {list === "athletes" && <button className="btn-link" title="Tick just the free agents and Mexico (LMB) players, as the list starts" onClick={resetTicks}>Free agents + Mexico only</button>}
              <label className="sd-dim"><input type="checkbox" checked={resend} onChange={(e) => setResend(e.target.checked)} /> Include people already sent this email</label>
              {!resend && people.some((p) => ticked(p) && sentOn(p.email)) && <span className="sd-dim">{people.filter((p) => ticked(p) && sentOn(p.email)).length} ticked already got this email, so they're skipped</span>}
            </div>
            {list === "athletes" && !athletes ? <div className="empty-state">Loading the roster…</div> : (
              <table className="sd-table">
                <thead><tr><th></th><th>Name</th><th>Email</th><th>{list === "athletes" ? "Location" : list === "past" ? "Scout day" : list === "agents" ? "Agency" : "Organization"}</th><th>Sent</th><th></th></tr></thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.email} className={ticked(p) ? "" : "sd-faded"}>
                      <td><input type="checkbox" checked={ticked(p)} onChange={() => toggle(p)} /></td>
                      <td>{p.name}</td><td>{p.email}</td><td className="sd-dim">{p.info}</td>
                      <td className="sd-dim">{sentOn(p.email) ? shortDate(sentOn(p.email).slice(0, 10)) : ""}</td>
                      <td>{p.extra && <button className="btn-link" onClick={() => removeExtra(p.email)}>Remove</button>}</td>
                    </tr>
                  ))}
                  {!shown.length && <tr><td colSpan={6} className="sd-dim">{list === "past" ? "No past participants yet. Players accepted at an earlier scout day show up here, or add them below." : "No one on this list yet."}</td></tr>}
                </tbody>
              </table>
            )}
            <div className="facility-field wide" style={{ marginTop: 12 }}>
              <span>Add to {label[1]}: one per line, "Name, email"{list === "scouts" ? ', or "Name, email, Organization". They also go on the Scouts tab, in this list:' : list === "agents" ? ', or "Name, email, Agency". They also go on the Scouts tab, in the Agents list.' : ""}</span>
              {list === "scouts" && <select value={addTo} onChange={(e) => setAddTo(e.target.value)} style={{ maxWidth: 260 }}>{LISTS.map((l) => <option key={l}>{l}</option>)}</select>}
              <textarea rows={3} value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Jake Smith, jake@email.com" />
              <div><button className="btn btn-secondary" disabled={!add.trim()} onClick={addPeople}>Add</button></div>
            </div>
          </div>
          <div className="sd-compose">
            <label className="facility-field wide"><span>Subject</span><input value={t.subject} onChange={(e) => setT("subject", e.target.value)} /></label>
            <label className="facility-field wide"><span>Message <small className="sd-dim">({"{first}"} becomes their first name, {"{players}"} the players accepted so far, {"{count}"} how many, {"{schedule}"} the order and times)</small></span></label>
            <RichText value={t.message} resetKey={`${logKey}|${rtVer}`} onChange={(html) => setT("message", html)} />
            <div className="sd-dim">Under the message: a <b>{list === "scouts" ? "RSVP" : "Apply now"}</b> button to <a href={link} target="_blank" rel="noreferrer">{link.replace(/^https?:\/\//, "")}</a>, "Add to your calendar" links for each date, then "Kevin Poppe, Dynamic Sports Training" and the contact line (info@ or (713) 899-2114, ext. 3). From info@dynamicsportstraining.com.</div>
            <div className="sd-summary" style={{ marginTop: 6 }}>
              <button className="btn btn-secondary" onClick={() => setPreview(!preview)}>{preview ? "Hide preview" : "Preview"}</button>
              <button className="btn btn-secondary" onClick={saveTemplate} title={cur.key ? "Keep this draft for this email" : "Use this subject and message for this list from now on"}>{cur.key ? "Save draft" : "Save as template"}</button>
              <button className="btn-link" onClick={() => { setText({ ...text, [logKey]: defaultText(ev, list, cur.kind, cur.date, upcoming) }); setRtVer(rtVer + 1); }} title={cur.key ? "Back to the prepared draft" : "Back to the announcement built from last year's"}>{cur.key ? "Start over" : "Start over from last year's"}</button>
            </div>
            {preview && (
              <div className="sd-preview">
                <div className="sd-dim">To {going[0] ? going[0].email : "(no one ticked)"}{going.length > 1 ? ` and ${going.length - 1} more, each their own email` : ""}</div>
                <b>{fill(t.subject, going[0] && going[0].name)}</b>
                {isHtml(t.message) ? <div className="sd-previewbody sd-rich" dangerouslySetInnerHTML={{ __html: fill(t.message, going[0] && going[0].name, true) }} />
                  : <div className="sd-previewbody">{fill(t.message, going[0] && going[0].name)}</div>}
                <div><span className="sd-previewbtn">{list === "scouts" ? "RSVP" : "Apply now"}</span></div>
                {(announce ? upcoming : [ev]).some((e) => (e.data.dates || []).length) && (
                  <div className="sd-previewcal"><b>Add to your calendar</b>{(announce ? upcoming : [ev]).flatMap((e) => (e.data.dates || []).map((d) => ({ e, d }))).sort((a, b) => a.d.date.localeCompare(b.d.date)).map(({ e, d }) => <div key={e.id + d.date}>{longDate(d.date)}{announce && upcoming.length > 1 ? ` (${(e.data.location || e.data.name || "").split("(")[0].trim()})` : ""}: <u>Google Calendar</u> · <u>Apple / Outlook</u></div>)}</div>
                )}
                <div>Kevin Poppe<br />Dynamic Sports Training</div>
                <div className="sd-dim">Questions? Email info@dynamicsportstraining.com or call (713) 899-2114, extension 3 (DST North).</div>
              </div>
            )}
            <button className="btn sd-sendbtn" disabled={!!busy || !going.length} onClick={send}>{busy || `Send to ${going.length}`}</button>
            {msg && <div className="sd-dim" style={{ marginTop: 6 }}>{msg}</div>}
          </div>
        </div>
      </div>
    );
  }

  // ---- Setup ----------------------------------------------------------------------------------------------------
  function Setup({ ev, events, onSave, onNew }) {
    const [d, setD] = useState(() => JSON.parse(JSON.stringify(ev.data)));
    const [saved, setSaved] = useState(true);
    const slugTaken = !!d.slug && events.some((x) => x.id !== ev.id && x.data.slug === d.slug);
    const set = (k, v) => { setD((x) => ({ ...x, [k]: v })); setSaved(false); };
    const setDate = (i, k, v) => set("dates", d.dates.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
    return (
      <div className="facility-form-grid">
        <label className="facility-field wide"><span>Name</span><input value={d.name || ""} onChange={(e) => set("name", e.target.value)} /></label>
        <label className="facility-field"><span>Where</span><input value={d.location || ""} placeholder="DST Arizona" onChange={(e) => set("location", e.target.value)} /></label>
        <label className="facility-field"><span>Link name (its own application link)</span>
          <input value={d.slug || ""} placeholder="arizona" onChange={(e) => set("slug", slugify(e.target.value))} />
          <small className="sd-dim">{slugTaken ? "Another scout day already uses this link name." : `${location.origin.replace(/^https?:\/\//, "")}/scoutday${d.slug ? `/${d.slug}` : ""}`}</small></label>
        <label className="facility-field"><span>Address</span><input value={d.address || ""} onChange={(e) => set("address", e.target.value)} /></label>
        <label className="facility-field"><span>Fee per date for non-DST athletes ($)</span><input type="number" min="0" value={d.feePerDate || 0} onChange={(e) => set("feePerDate", Number(e.target.value) || 0)} /></label>
        <div className="facility-field"><span>Email new applications to Kevin and the coaches at</span>
          <div className="sd-checks">
            {DST_LOCATIONS.map((l) => (
              <label key={l}><input type="checkbox" checked={(d.notifyLocations || []).includes(l)} onChange={(e) => set("notifyLocations", e.target.checked ? [...(d.notifyLocations || []), l] : (d.notifyLocations || []).filter((x) => x !== l))} /> {l}</label>
            ))}
          </div>
          <small className="sd-dim">{(d.notifyLocations || []).length ? "Coaches with one of these locations on their coach record." : "None ticked: every coach with a location on their coach record."}</small>
        </div>
        <label className="facility-field"><span>Applications</span>
          <select value={d.open ? "1" : ""} onChange={(e) => set("open", !!e.target.value)}><option value="">Closed</option><option value="1">Open (the public link takes applications)</option></select></label>
        <label className="facility-field"><span>Scout RSVPs (/scoutrsvp)</span>
          <select value={d.rsvpOpen === false ? "" : "1"} onChange={(e) => set("rsvpOpen", !!e.target.value)}><option value="1">On (scouts can RSVP for its dates)</option><option value="">Off</option></select></label>
        <div className="facility-field wide"><span>Dates</span>
          <table className="sd-table">
            <thead><tr><th>Date</th><th>Start</th><th>End</th><th>Slot (min)</th><th>Spots</th><th></th></tr></thead>
            <tbody>
              {(d.dates || []).map((x, i) => (
                <tr key={i}>
                  <td><input type="date" value={x.date} onChange={(e) => setDate(i, "date", e.target.value)} /></td>
                  <td><input type="time" value={x.start} onChange={(e) => setDate(i, "start", e.target.value)} /></td>
                  <td><input type="time" value={x.end} onChange={(e) => setDate(i, "end", e.target.value)} /></td>
                  <td><input type="number" min="5" step="5" value={x.slotMinutes} onChange={(e) => setDate(i, "slotMinutes", Number(e.target.value) || 15)} style={{ width: 70 }} /></td>
                  <td><input type="number" min="0" value={x.capacity || ""} placeholder="no limit" onChange={(e) => setDate(i, "capacity", Number(e.target.value) || 0)} style={{ width: 80 }} /></td>
                  <td><button className="btn-link" onClick={() => set("dates", d.dates.filter((_, j) => j !== i))}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn-link" onClick={() => set("dates", [...(d.dates || []), { date: "", start: "10:00", end: "13:00", slotMinutes: 15, capacity: 12 }])}>+ Date</button>
        </div>
        <label className="facility-field wide"><span>Headline on the application page <small className="sd-dim">(blank: the scout day's name)</small></span><input value={d.headline || ""} placeholder={ev.data.name || "Free Agent Pro Scout Day"} onChange={(e) => set("headline", e.target.value)} /></label>
        <label className="facility-field wide"><span>The pitch under it <small className="sd-dim">(blank: the standard one about TrackMan, video and pro clubs)</small></span><textarea rows={2} value={d.pitch || ""} placeholder="One session in front of the people who sign players. Every pitch tracked on TrackMan, filmed, and sent to pro clubs, so your stuff gets seen even by the teams that can't be there." onChange={(e) => set("pitch", e.target.value)} /></label>
        <label className="facility-field wide"><span>The details (under How it works)</span><textarea rows={7} value={d.intro || ""} onChange={(e) => set("intro", e.target.value)} /></label>
        <div className="facility-form-actions">
          <button className="btn" disabled={saved || slugTaken} onClick={async () => { if (await onSave({ id: ev.id, data: { ...d, dates: (d.dates || []).filter((x) => x.date).sort((a, b) => a.date.localeCompare(b.date)) } })) setSaved(true); }}>{saved ? "Saved" : "Save"}</button>
          <button className="btn-link" style={{ marginLeft: "auto" }} title="Another location or another year: its own dates, link, applications and schedule" onClick={onNew}>+ New scout day (another location)</button>
        </div>
      </div>
    );
  }

  window.ScoutDayPage = ScoutDayPage;

  if (!document.getElementById("sd-style")) {
    const css = document.createElement("style");
    css.id = "sd-style";
    css.textContent = `
.scout-day .sd-top { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
.scout-day .sd-top h2 { margin: 0; }
.scout-day .sd-link { display: inline-flex; gap: 8px; align-items: center; font-size: 13px; margin-left: auto; }
.scout-day .sd-open { padding: 2px 8px; border-radius: 10px; background: rgba(107,114,128,0.2); font-weight: 600; font-size: 12px; }
.scout-day .sd-open.on { background: rgba(21,128,61,0.2); color: #15803d; }
.scout-day .sd-tabs { display: flex; gap: 6px; margin: 14px 0 10px; }
.scout-day .sd-summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
.scout-day .sd-pill { padding: 3px 10px; border-radius: 12px; background: rgba(127,127,127,0.15); font-size: 13px; border: 0; color: inherit; cursor: pointer; }
.scout-day .sd-pill.on { outline: 2px solid var(--accent, #b3181f); }
.scout-day .sd-group { margin-top: 18px; }
.scout-day .sd-rsvp { font-size: 12px; white-space: nowrap; }
.scout-day .sd-del { color: #b91c1c; }
.scout-day .sd-links { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 10px; margin-top: 12px; }
.scout-day .sd-linkcard { padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(128,128,128,0.3); border-left: 4px solid #c8102e; }
.scout-day .sd-linkcard.scouts { border-left-color: #1d4ed8; }
.scout-day .sd-linkhead { font-size: 13px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.scout-day .sd-linkhead b { text-transform: uppercase; letter-spacing: 0.06em; font-size: 12px; }
.scout-day .sd-linkcard.players .sd-linkhead b { color: #c8102e; }
.scout-day .sd-linkcard.scouts .sd-linkhead b { color: #1d4ed8; }
.scout-day .sd-linkrow { display: flex; gap: 8px; align-items: center; margin-top: 6px; font-size: 14px; }
.scout-day .sd-linkrow a { font-weight: 600; overflow-wrap: anywhere; }
.scout-day .sd-linkwhere { min-width: 150px; font-size: 13px; }
.scout-day .sd-linkwhere b { color: inherit; }
.scout-day .sd-send { display: grid; grid-template-columns: minmax(0, 3fr) minmax(280px, 2fr); gap: 18px; align-items: start; }
@media (max-width: 900px) { .scout-day .sd-send { grid-template-columns: 1fr; } }
.scout-day .sd-compose { position: sticky; top: 10px; display: flex; flex-direction: column; gap: 8px; }
.scout-day .sd-compose textarea { width: 100%; font: inherit; }
.scout-day .sd-preview { border: 1px solid rgba(128,128,128,0.35); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px; font-size: 14px; }
.scout-day .sd-previewbody { white-space: pre-wrap; line-height: 1.5; }
.scout-day .sd-rich { white-space: normal; background: #fff; color: #222; padding: 10px 12px; border-radius: 6px; }
.scout-day .sd-rich p, .scout-day .sd-rt-body p { margin: 0 0 1em; }
.scout-day .sd-rt { border: 1px solid rgba(128,128,128,0.45); border-radius: 8px; overflow: hidden; margin-bottom: 8px; }
.scout-day .sd-rt-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 6px; border-bottom: 1px solid rgba(128,128,128,0.3); background: rgba(128,128,128,0.08); }
.scout-day .sd-rt-bar button { border: 1px solid rgba(128,128,128,0.4); background: transparent; color: inherit; border-radius: 5px; padding: 3px 9px; font-size: 13px; cursor: pointer; }
.scout-day .sd-rt-bar button:hover { background: rgba(128,128,128,0.18); }
.scout-day .sd-rt-bar .sd-rt-swatch { width: 20px; height: 20px; padding: 0; border-radius: 50%; border: 2px solid rgba(255,255,255,0.7); }
.scout-day .sd-rt-sep { width: 1px; align-self: stretch; background: rgba(128,128,128,0.35); margin: 0 4px; }
.scout-day .sd-rt-body { min-height: 300px; background: #fff; color: #222; max-height: 560px; overflow-y: auto; padding: 10px 12px; line-height: 1.5; font-size: 14px; outline: none; }
.scout-day .sd-previewcal { padding: 10px 12px; border-radius: 8px; background: rgba(128,128,128,0.12); font-size: 13px; line-height: 1.6; }
.scout-day .sd-previewbtn { display: inline-block; background: #c8102e; color: #fff; font-weight: 700; padding: 9px 18px; border-radius: 6px; }
.scout-day .sd-sendbtn { margin-top: 6px; padding: 12px; font-size: 15px; font-weight: 700; }
.scout-day .sd-addslot { display: inline-flex; gap: 6px; align-items: center; }
.scout-day .sd-addslot input { padding: 4px 6px; }
.scout-day .sd-x { margin-left: 6px; border: 0; background: none; color: #b91c1c; font-size: 15px; line-height: 1; cursor: pointer; }
.scout-day .sd-ask { color: #c8102e; font-size: 12px; font-weight: 600; max-width: 260px; margin-top: 3px; }
.scout-day .sd-checks { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13px; }
.scout-day .sd-checks label { display: inline-flex; gap: 5px; align-items: center; }
.scout-day .sd-group h3 { margin: 0 0 8px; font-size: 16px; }
.scout-day .sd-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.scout-day .sd-table th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; color: var(--text-dim); padding: 6px; border-bottom: 1px solid var(--border); }
.scout-day .sd-table td { padding: 6px; border-bottom: 1px solid var(--border); vertical-align: top; }
.scout-day .sd-table tr.open td { background: rgba(127,127,127,0.08); }
.scout-day .sd-status { color: #fff; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 700; white-space: nowrap; }
.scout-day .sd-dst { margin-left: 6px; padding: 1px 6px; border-radius: 8px; background: rgba(179,24,31,0.15); color: #b3181f; font-size: 11px; font-weight: 700; }
.scout-day .sd-actions { white-space: nowrap; display: flex; gap: 6px; align-items: center; }
.scout-day .sd-detail div { margin: 2px 0; }
.scout-day .sd-note { background: rgba(37,99,235,0.08); }
.scout-day .sd-dim { color: var(--text-dim); font-size: 12px; }
.scout-day .sd-faded td { opacity: 0.5; }
.scout-day .sd-catcher { width: 120px; }
.scout-day .btn-small-grey.on { outline: 2px solid var(--accent, #b3181f); }
`;
    document.head.appendChild(css);
  }
})();
