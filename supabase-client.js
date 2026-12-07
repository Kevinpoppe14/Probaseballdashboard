// Supabase project connection. The anon key below is meant to be public in client-side code —
// Supabase's security model relies on Row Level Security (see supabase/schema.sql), not on this
// key being secret. Never put the "service_role" key here or anywhere else in this app; it
// bypasses Row Level Security entirely.
(function () {
  const SUPABASE_URL = "https://avgfxwhxglftftmlydiz.supabase.co";
  const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2Z2Z4d2h4Z2xmdGZ0bWx5ZGl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxMTc3NzcsImV4cCI6MjEwNTY5Mzc3N30.-g6HIvyDfsCIiVt4fIhswKqhLNMY8jqSDFbAN2pOHYs";
  window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // Sign in with Google, for anyone with a @dynamicsportstraining.com Google account (the dashboard's and Coach Mode's
  // login pages). The button shows only once Google is turned on in Supabase (Authentication › Providers), which this
  // asks Supabase for. The Google sign-in is held to the domain three ways: Google's own consent screen (Internal, so
  // only the Workspace's accounts get through), the hint to Google (hd), and here: a Google sign-in from any other
  // address is signed straight back out. (Supabase's "before user created" hook, migration_038, stops the account
  // being made at all.)
  const DOMAIN = "dynamicsportstraining.com";
  const inDomain = (email) => String(email || "").toLowerCase().endsWith(`@${DOMAIN}`);
  let available = null;
  window.DSTGoogleLogin = {
    DOMAIN,
    available() {
      if (!available) {
        available = fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } })
          .then((r) => (r.ok ? r.json() : null)).then((j) => !!(j && j.external && j.external.google)).catch(() => false);
      }
      return available;
    },
    signIn() {
      return window.supabaseClient.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin + window.location.pathname + window.location.search, queryParams: { hd: DOMAIN, prompt: "select_account" } },
      });
    },
    // true for a session that may stay; a Google sign-in from outside the domain is signed out (false), and the login
    // page says why (deniedMessage)
    async allowed(session) {
      const u = (session && session.user) || {};
      const meta = u.app_metadata || {};
      const providers = Array.isArray(meta.providers) ? meta.providers : [meta.provider];
      if (!providers.includes("google") || inDomain(u.email)) return true;
      try { sessionStorage.setItem("dstGoogleDenied", u.email || "that account"); } catch (e) { /* private window */ }
      await window.supabaseClient.auth.signOut();
      return false;
    },
    deniedMessage() {
      let who = "";
      try { who = sessionStorage.getItem("dstGoogleDenied") || ""; sessionStorage.removeItem("dstGoogleDenied"); } catch (e) { /* private window */ }
      return who ? `${who} isn't a @${DOMAIN} account. Sign in with your DST Google account.` : "";
    },
  };
})();
