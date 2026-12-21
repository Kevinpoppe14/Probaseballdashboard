// "Email to Athlete" — a coach reviews/edits a subject+message on a specific tab (Biomechanical
// Assessment or Player Plan), the browser renders that tab to a PDF itself (see renderTabToPdf in
// index.html — html2canvas snapshotting the already-signed-in coach's own live view, no
// server-side rendering needed), and this endpoint just sends the result through Gmail.
//
// Sending "as the coach" uses Gmail API domain-wide delegation: a Google Cloud service account is
// authorized in the Workspace Admin Console (Security > API Controls > Domain-wide Delegation) to
// impersonate any address in the domain for the gmail.send scope. That means no per-coach OAuth or
// password is ever stored here — only the service account's own key (GMAIL_SERVICE_ACCOUNT_JSON).
//
// The one email here with no PDF is kind "bullpen-video": a message with the link to a bullpen video that was just
// exported, sent by itself when the export is done (bullpen_cut.js, emailMade).

const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2Z2Z4d2h4Z2xmdGZ0bWx5ZGl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxMTc3NzcsImV4cCI6MjEwNTY5Mzc3N30.-g6HIvyDfsCIiVt4fIhswKqhLNMY8jqSDFbAN2pOHYs";

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

// Verifies the bearer token against Supabase's own auth endpoint (not just "some string was sent")
// and returns the real signed-in coach's email — that's the identity Gmail will send as, so it must
// come from a verified session, never from the request body.
async function getSignedInCoachEmail(bearerToken) {
  if (!bearerToken) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${bearerToken}` },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return (user && user.email) || null;
  } catch (e) {
    return null;
  }
}

// The message as MIME text (the PDF base64 in 76-character lines, as mail expects)
function buildMimeEmail({ from, to, cc, subject, bodyText, filename, pdfBase64 }) {
  const boundary = `dst_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const encodeHeader = (s) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
  if (!pdfBase64) {
    return [
      `From: ${from}`, `To: ${to}`, ...(cc ? [`Cc: ${cc}`] : []), `Subject: ${encodeHeader(subject)}`,
      "MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "",
      Buffer.from(bodyText, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"), "",
    ].join("\r\n");
  }
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 7bit",
    "",
    bodyText,
    "",
    `--${boundary}`,
    `Content-Type: application/pdf; name="${filename}"`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${filename}"`,
    "",
    pdfBase64.replace(/\s+/g, "").replace(/.{76}/g, "$&\r\n"),
    `--${boundary}--`,
    "",
  ];
  return lines.join("\r\n");
}

async function sendAsCoach({ coachEmail, to, cc, subject, bodyText, filename, pdfBase64 }) {
  const { google } = require("googleapis");
  const creds = JSON.parse(requireEnv("GMAIL_SERVICE_ACCOUNT_JSON"));
  const jwtClient = new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: ["https://www.googleapis.com/auth/gmail.send"],
    subject: coachEmail, // domain-wide delegation: send AS this coach, not as the service account
  });
  const gmail = google.gmail({ version: "v1", auth: jwtClient });
  // Sent as an upload (message/rfc822) rather than as a base64 "raw" field: the plain request tops out at 4 MiB, and
  // base64-ing the message again pushed a 3 MB nutrition plan past it; an upload can be up to 35 MB.
  const mime = buildMimeEmail({ from: coachEmail, to, cc, subject, bodyText, filename, pdfBase64 });
  try {
    await gmail.users.messages.send({ userId: "me", requestBody: {}, media: { mimeType: "message/rfc822", body: mime } });
  } catch (e) {
    // should the upload be refused, a message small enough for the plain request goes that way instead
    const raw = Buffer.from(mime, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (raw.length > 4000000) throw e;
    await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
  }
}

// Best-effort — a logging failure shouldn't turn an email that already sent successfully into a
// user-facing error. Uses the service-role key (bypasses RLS) since a coach's own session has no
// insert grant on email_log — see migration_003_email_log.sql.
async function logEmailSent({ coachEmail, to, cc, subject, kind, athleteName, tab }) {
  try {
    const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
    await fetch(`${SUPABASE_URL}/rest/v1/email_log`, {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify([{ sent_by: coachEmail, to_email: to, cc_email: cc || null, subject, kind: kind || null, athlete_name: athleteName || null, tab: tab || null }]),
    });
  } catch (e) {
    console.error("email_log insert failed (email itself still sent):", e.message || e);
  }
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "method not allowed" });
    return;
  }
  const auth = req.headers.authorization || "";
  const coachEmail = await getSignedInCoachEmail(auth.replace(/^Bearer\s+/i, ""));
  if (!coachEmail) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  const { to, cc, subject, body: bodyText, filename, pdfBase64, kind, athleteName, tab } = req.body || {};
  const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (!to || !emailRe.test(to)) {
    res.status(400).json({ error: "a valid recipient email is required" });
    return;
  }
  const ccList = (cc || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (ccList.some((addr) => !emailRe.test(addr))) {
    res.status(400).json({ error: "one of the CC addresses is not a valid email" });
    return;
  }
  if (!subject || !bodyText) {
    res.status(400).json({ error: "subject and body are required" });
    return;
  }
  if (!pdfBase64 && kind !== "bullpen-video") {
    res.status(400).json({ error: "pdfBase64 is required" });
    return;
  }

  try {
    await sendAsCoach({ coachEmail, to, cc: ccList.join(", "), subject, bodyText, filename: filename || "attachment.pdf", pdfBase64 });
    await logEmailSent({ coachEmail, to, cc: ccList.join(", "), subject, kind, athleteName, tab });
    res.status(200).json({ ok: true, sentAs: coachEmail, to, cc: ccList });
  } catch (e) {
    res.status(500).json({ error: e.message || String(e) });
  }
};
