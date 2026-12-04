// Noble Marketplace environment configuration.
// Only the dedicated Vercel preview site uses the isolated TEST Supabase project.
// GitHub Pages and all other non-preview hosts continue using LIVE Supabase.
// These are browser-safe publishable keys only; never put service_role/secret keys here.

const nobleHost = window.location.hostname;
// Keep stable project aliases on LIVE. Only deployment/branch preview aliases
// use the isolated preview database.
const nobleProductionAliases = new Set([
  "noble-marketplace-preview.vercel.app",
  "noble-marketplace-preview-noble-marketplace.vercel.app",
  "noble-marketplace-preview-git-main-noble-marketplace.vercel.app"
]);
const isNoblePreview =
  nobleHost.startsWith("noble-marketplace-preview-") &&
  nobleHost.endsWith(".vercel.app") &&
  !nobleProductionAliases.has(nobleHost);

if (isNoblePreview) {
  // TEST Supabase — isolated preview environment.
  window.NOBLE_SUPABASE_URL = "https://srsbuwgumvvdxpvnwhbx.supabase.co";
  window.NOBLE_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_2_iw5hJ-rHWkSTAmzvHPtg_XMl4QOCG";
} else {
  // LIVE Supabase — existing production marketplace.
  window.NOBLE_SUPABASE_URL = "https://fqojhufgxeeezsbkjyvb.supabase.co";
  window.NOBLE_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_RAAGqOfw1TnQcLZEPGMuAQ_E2nugBJJ";
}

// Public VAPID key used by browsers to subscribe to Noble Marketplace push alerts.
// The matching private key is stored only in Supabase Edge Function Secrets.
window.NOBLE_VAPID_PUBLIC_KEY = "BKs4o4H6TuRVRHPkiY1UPG5AcAH_NaMX1j3xOR6EpC00zJTq-4f7A_shxjUoscfgC1doIQlwz2Fwt3onRE7GRFs";
