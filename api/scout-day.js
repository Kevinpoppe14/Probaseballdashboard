// Pro Scout Day (scoutday.html, the public application; scout_day.js, the coaches' section).
//
// The public page can't read or write the tables itself (only DST staff can, see migration_036), so it goes through
// here, with the service key, and only for what an applicant needs:
//   GET  ?action=event                    -> { events: [open scout days, with each date's spots left] }
//   POST { action: "apply", eventId, answers, dates, website }
//        a DST athlete: saved as accepted (free). Anyone else: saved as card_pending, and the reply carries
//        { url }: Stripe's own page to save a card (Checkout, setup mode). The card is not charged.
//   POST { action: "card-saved", id, sessionId }   back from Stripe: the saved card noted, status pending
//   POST { action: "card-link", id }               another go at saving a card (they left Stripe's page without one)
//   POST { action: "paid", id, sessionId }         back from a payment link: paid, status accepted
// A coach (a signed-in dynamicsportstraining.com account, its Supabase session as the bearer token):
//   POST { action: "accept", id }   charges the saved card ($ per date x dates) and accepts. If the bank wants the
//        player to approve it, or there is no card, it makes a Stripe payment link instead: status payment_due,
//        { url } to send them. DST athletes are accepted without a charge.
//
// Card numbers never come here: Stripe's page takes them and keeps them; this keeps Stripe's ids for the customer and
// the saved card. Needs STRIPE_SECRET_KEY (a restricted key: Customers, Checkout Sessions, SetupIntents,
// PaymentIntents and PaymentMethods, write) and SUPABASE_SERVICE_ROLE_KEY.

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2Z2Z4d2h4Z2xmdGZ0bWx5ZGl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxMTc3NzcsImV4cCI6MjEwNTY5Mzc3N30.-g6HIvyDfsCIiVt4fIhswKqhLNMY8jqSDFbAN2pOHYs";
const STAFF = /@dynamicsportstraining\.com$/i;
const LIVE = ["pending", "accepted", "payment_due"]; // the applications that hold a spot

// ---- Supabase, with the service key ------------------------------------------------------------------------
const sb = async (path, opts) => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const o = opts || {};
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: o.method || "GET",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  if (!r.ok) throw new Error(`Supabase HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
};
const getApp = async (id) => (await sb(`scout_applications?id=eq.${encodeURIComponent(id)}&select=*`))[0] || null;
const saveApp = (id, status, data) => sb(`scout_applications?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: { status, data, updated_at: new Date().toISOString() } });
const getEvent = async (id) => (await sb(`scout_events?id=eq.${encodeURIComponent(id)}&select=*`))[0] || null;

// ---- Stripe, by its REST API (form-encoded, nested keys as a[b][c]) -------------------------------------------
const flat = (obj, pre, out) => {
  Object.entries(obj).forEach(([k, v]) => {
    const key = pre ? `${pre}[${k}]` : k;
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? flat(x, `${key}[${i}]`, out) : out.push([`${key}[]`, String(x)])));
    else if (typeof v === "object") flat(v, key, out);
    else out.push([key, String(v)]);
  });
  return out;
};
const stripe = async (path, params, opts) => {
  const o = opts || {};
  const method = o.method || (params ? "POST" : "GET");
  const qs = method === "GET" && params ? `?${new URLSearchParams(flat(params, "", []))}` : "";
  const headers = { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" };
  if (o.idempotencyKey) headers["Idempotency-Key"] = o.idempotencyKey;
  const r = await fetch(`https://api.stripe.com/v1/${path}${qs}`, { method, headers, body: method === "GET" ? undefined : new URLSearchParams(flat(params || {}, "", [])) });
  const j = await r.json();
  if (!r.ok) { const e = new Error((j.error && j.error.message) || `Stripe HTTP ${r.status}`); e.stripe = j.error || {}; throw e; }
  return j;
};

const coachEmail = async (req) => {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const u = await r.json();
    return u && u.email && STAFF.test(u.email) ? u.email : null;
  } catch (e) { return null; }
};
const originOf = (req) => {
  const o = req.headers.origin;
  if (o && /^https:\/\/[a-z0-9.-]+$/i.test(o)) return o;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return `https://${host}`;
};
const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n || 300);
const rid = () => `app_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const money = (n) => `$${Number(n).toLocaleString("en-US")}`;

// the spots taken on each date of an event
const taken = async (eventId) => {
  const rows = await sb(`scout_applications?event_id=eq.${encodeURIComponent(eventId)}&status=in.(${LIVE.join(",")})&select=data`);
  const c = {};
  rows.forEach((r) => ((r.data && r.data.dates) || []).forEach((d) => { c[d] = (c[d] || 0) + 1; }));
  return c;
};

// a payment link for what's owed, when the saved card can't be charged (or there isn't one)
const payLink = async (req, app, amount, desc) => {
  const s = await stripe("checkout/sessions", {
    mode: "payment",
    customer: app.data.stripe && app.data.stripe.customer ? app.data.stripe.customer : undefined,
    customer_email: app.data.stripe && app.data.stripe.customer ? undefined : app.data.email || undefined,
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: Math.round(amount * 100), product_data: { name: desc } } }],
    success_url: `${originOf(req)}/scoutday.html?paid=${app.id}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${originOf(req)}/scoutday.html`,
    metadata: { application_id: app.id },
    payment_intent_data: { metadata: { application_id: app.id }, description: desc },
  });
  return s.url;
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { res.status(500).json({ error: "The server isn't set up yet." }); return; }
  const body = req.method === "POST" ? (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {}) : {};
  const action = (req.query && req.query.action) || body.action;
  try {
    // ---- the open scout days, for the application page -------------------------------------------------------
    if (req.method === "GET" && action === "event") {
      const rows = await sb("scout_events?select=id,data&order=created_at.desc");
      const open = rows.filter((r) => r.data && r.data.open);
      const events = await Promise.all(open.map(async (r) => {
        const c = await taken(r.id);
        const d = r.data;
        return {
          id: r.id, slug: d.slug || "", name: d.name || "Pro Scout Day", location: d.location || "", address: d.address || "", intro: d.intro || "",
          feePerDate: Number(d.feePerDate) || 0, contact: d.contact || "",
          dates: (d.dates || []).map((x) => ({ date: x.date, start: x.start, end: x.end, slotMinutes: x.slotMinutes, full: x.capacity ? (c[x.date] || 0) >= Number(x.capacity) : false })),
        };
      }));
      res.status(200).json({ events });
      return;
    }
    if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }

    // ---- an application ---------------------------------------------------------------------------------------
    if (action === "apply") {
      if (body.website) { res.status(200).json({ ok: true }); return; } // the hidden field a bot fills in
      const ev = await getEvent(clean(body.eventId, 80));
      if (!ev || !ev.data.open) { res.status(400).json({ error: "Applications for this scout day are closed." }); return; }
      const a = body.answers || {};
      const answers = {};
      ["fullName", "email", "phone", "age", "dstLocation", "highestLevel", "recentLevel", "position", "bats", "throws", "height", "weight", "agent", "agentPhone", "pitchType", "notes", "questions", "videoLink"].forEach((k) => { answers[k] = clean(a[k], k === "notes" || k === "questions" ? 2000 : 300); });
      answers.arsenal = (Array.isArray(a.arsenal) ? a.arsenal : []).map((x) => clean(x, 40)).filter(Boolean).slice(0, 15);
      answers.preferredSlots = (Array.isArray(a.preferredSlots) ? a.preferredSlots : []).map((x) => clean(x, 10)).filter(Boolean).slice(0, 8);
      if (!answers.fullName || !/^\S+@\S+\.\S+$/.test(answers.email) || !answers.phone) { res.status(400).json({ error: "Please fill in your name, email and phone number." }); return; }
      const valid = new Set((ev.data.dates || []).map((d) => d.date));
      const dates = (Array.isArray(body.dates) ? body.dates : []).filter((d) => valid.has(d));
      if (!dates.length) { res.status(400).json({ error: "Pick at least one date." }); return; }
      const c = await taken(ev.id);
      const full = (ev.data.dates || []).filter((d) => dates.includes(d.date) && d.capacity && (c[d.date] || 0) >= Number(d.capacity));
      if (full.length) { res.status(400).json({ error: `${full.map((d) => d.date).join(" and ")} ${full.length > 1 ? "are" : "is"} full. Pick another date.` }); return; }
      const dst = !!answers.dstLocation && !/^(no|none|n\/a|not)/i.test(answers.dstLocation);
      const fee = dst ? 0 : (Number(ev.data.feePerDate) || 0) * dates.length;
      const id = rid();
      const data = { ...answers, dates, dst, fee, stripe: {}, submittedAt: new Date().toISOString() };
      if (dst || !fee) {
        await sb("scout_applications", { method: "POST", body: { id, event_id: ev.id, status: "accepted", data: { ...data, autoAccepted: true } } });
        res.status(200).json({ ok: true, accepted: true });
        return;
      }
      // no Stripe connection (STRIPE_SECRET_KEY isn't set on this deployment): say so rather than take an application
      // with no card behind it
      if (!process.env.STRIPE_SECRET_KEY) { console.error("scout-day: STRIPE_SECRET_KEY is not set"); res.status(503).json({ error: "Card entry isn't available right now, so your application wasn't sent. Please try again later, or email kevin@dynamicsportstraining.com." }); return; }
      await sb("scout_applications", { method: "POST", body: { id, event_id: ev.id, status: "card_pending", data } });
      const cust = await stripe("customers", { email: answers.email, name: answers.fullName, phone: answers.phone, metadata: { application_id: id, scout_event: ev.id } });
      const s = await stripe("checkout/sessions", {
        mode: "setup", customer: cust.id, payment_method_types: ["card"],
        success_url: `${originOf(req)}/scoutday.html?applied=${id}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${originOf(req)}/scoutday.html?nocard=${id}`,
        metadata: { application_id: id }, setup_intent_data: { metadata: { application_id: id } },
      });
      await saveApp(id, "card_pending", { ...data, stripe: { customer: cust.id } });
      res.status(200).json({ ok: true, url: s.url });
      return;
    }

    // ---- no card added (they left Stripe's page): another try at it, for an application still waiting on one ----
    if (action === "card-link") {
      const app = await getApp(clean(body.id, 60));
      if (!app || app.status !== "card_pending" || !process.env.STRIPE_SECRET_KEY) { res.status(400).json({ error: "This application can't take a card now. Email us and we'll sort it out." }); return; }
      const st = { ...(app.data.stripe || {}) };
      if (!st.customer) st.customer = (await stripe("customers", { email: app.data.email, name: app.data.fullName, metadata: { application_id: app.id } })).id;
      const s = await stripe("checkout/sessions", {
        mode: "setup", customer: st.customer, payment_method_types: ["card"],
        success_url: `${originOf(req)}/scoutday.html?applied=${app.id}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${originOf(req)}/scoutday.html?nocard=${app.id}`,
        metadata: { application_id: app.id }, setup_intent_data: { metadata: { application_id: app.id } },
      });
      await saveApp(app.id, "card_pending", { ...app.data, stripe: st });
      res.status(200).json({ url: s.url });
      return;
    }

    // ---- back from Stripe: the card saved ---------------------------------------------------------------------
    if (action === "card-saved" || action === "paid") {
      const app = await getApp(clean(body.id, 60));
      if (!app) { res.status(404).json({ error: "Application not found." }); return; }
      const s = await stripe(`checkout/sessions/${encodeURIComponent(clean(body.sessionId, 200))}`, { expand: ["setup_intent", "payment_intent"] });
      if (!s.metadata || s.metadata.application_id !== app.id) { res.status(400).json({ error: "That isn't this application's checkout." }); return; }
      const st = { ...(app.data.stripe || {}) };
      if (action === "card-saved") {
        if (s.status !== "complete" || !s.setup_intent) { res.status(400).json({ error: "The card wasn't saved." }); return; }
        st.paymentMethod = typeof s.setup_intent.payment_method === "string" ? s.setup_intent.payment_method : s.setup_intent.payment_method && s.setup_intent.payment_method.id;
        st.customer = st.customer || s.customer;
        await saveApp(app.id, app.status === "card_pending" ? "pending" : app.status, { ...app.data, stripe: st });
        res.status(200).json({ ok: true, name: app.data.fullName, dates: app.data.dates });
      } else {
        if (s.payment_status !== "paid") { res.status(400).json({ error: "The payment didn't go through." }); return; }
        st.paymentIntent = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent && s.payment_intent.id;
        await saveApp(app.id, "accepted", { ...app.data, stripe: st, paid: { amount: s.amount_total / 100, at: new Date().toISOString(), via: "link" } });
        res.status(200).json({ ok: true, paid: true, name: app.data.fullName });
      }
      return;
    }

    // ---- a coach accepts: charge, or a payment link --------------------------------------------------------------
    if (action === "accept") {
      const coach = await coachEmail(req);
      if (!coach) { res.status(401).json({ error: "Sign in with a DST account." }); return; }
      const app = await getApp(clean(body.id, 60));
      if (!app) { res.status(404).json({ error: "Application not found." }); return; }
      const d = app.data || {};
      const ev = await getEvent(app.event_id);
      const fee = d.dst ? 0 : (Number(ev && ev.data.feePerDate) || 0) * (d.dates || []).length;
      const stamp = { acceptedBy: coach, acceptedAt: new Date().toISOString() };
      if (!fee || (d.paid && d.paid.amount >= fee)) {
        await saveApp(app.id, "accepted", { ...d, fee, ...stamp });
        res.status(200).json({ status: "accepted", charged: 0 });
        return;
      }
      if (!process.env.STRIPE_SECRET_KEY) { res.status(500).json({ error: "Stripe isn't connected yet (STRIPE_SECRET_KEY)." }); return; }
      const desc = `${(ev && ev.data.name) || "Pro Scout Day"}: ${d.fullName} (${(d.dates || []).join(", ")})`;
      const st = { ...(d.stripe || {}) };
      if (st.customer && st.paymentMethod) {
        try {
          const pi = await stripe("payment_intents", {
            amount: Math.round(fee * 100), currency: "usd", customer: st.customer, payment_method: st.paymentMethod,
            off_session: true, confirm: true, description: desc, receipt_email: d.email || undefined, metadata: { application_id: app.id },
          }, { idempotencyKey: `scout-accept-${app.id}-${fee}` });
          if (pi.status === "succeeded") {
            st.paymentIntent = pi.id;
            await saveApp(app.id, "accepted", { ...d, fee, stripe: st, paid: { amount: fee, at: new Date().toISOString(), via: "saved card" }, ...stamp });
            res.status(200).json({ status: "accepted", charged: fee });
            return;
          }
        } catch (e) {
          st.lastError = e.message;
          if (e.stripe && e.stripe.payment_intent) st.paymentIntent = e.stripe.payment_intent.id;
        }
      }
      const url = await payLink(req, app, fee, desc);
      st.payUrl = url;
      await saveApp(app.id, "payment_due", { ...d, fee, stripe: st, ...stamp });
      res.status(200).json({ status: "payment_due", url, reason: st.lastError || (st.paymentMethod ? "" : "No card was saved with the application."), amount: money(fee) });
      return;
    }

    res.status(400).json({ error: "Unknown action." });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.stripe ? `Stripe: ${e.message}` : "Something went wrong. Please try again or email us." });
  }
};
