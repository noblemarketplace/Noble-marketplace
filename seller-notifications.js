(() => {
  "use strict";
  const db = window.supabase?.createClient(window.NOBLE_SUPABASE_URL, window.NOBLE_SUPABASE_PUBLISHABLE_KEY);
  const button = document.getElementById("sellerEnableNotifications");
  const status = document.getElementById("sellerNotificationStatus");
  if (!db || !button || !status) return;
  const say = (message, error = false) => { status.textContent = message; status.style.color = error ? "#b42335" : ""; };
  const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!window.NOBLE_VAPID_PUBLIC_KEY;
  function bytes(key) {
    const padded = key + "=".repeat((4 - key.length % 4) % 4);
    const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }
  async function refresh() {
    const { data } = await db.auth.getSession();
    if (!data.session?.user) { button.disabled = true; say("Sign in to your approved seller account to enable alerts."); return; }
    const { data: profile } = await db.from("profiles").select("seller_status").eq("id", data.session.user.id).maybeSingle();
    if (profile?.seller_status !== "approved") { button.disabled = true; say("Notifications are available to approved sellers."); return; }
    if (!supported()) { button.disabled = true; say("This browser does not support web push. On iPhone, add Noble to your Home Screen and open it there.", true); return; }
    if (Notification.permission === "denied") { button.disabled = true; say("Notifications are blocked. Allow them in your device settings.", true); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      const { error } = await db.from("noble_push_subscriptions").upsert({
        user_id: data.session.user.id, endpoint: sub.endpoint,
        subscription: sub.toJSON(), updated_at: new Date().toISOString()
      }, { onConflict: "endpoint" });
      if (error) throw error;
      button.textContent = "Notifications enabled";
      button.disabled = true;
      say("This device is registered for seller notifications.");
    } else {
      button.disabled = false;
      say("Turn on alerts for new paid orders, buyer messages and product decisions.");
    }
  }
  button.addEventListener("click", async () => {
    button.disabled = true;
    say("Enabling notifications…");
    try {
      const { data } = await db.auth.getSession();
      if (!data.session?.user) throw new Error("Please sign in again.");
      const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      const installed = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
      if (isIOS && !installed) throw new Error("First add Noble Marketplace to your iPhone Home Screen, then open it from that icon.");
      if (!supported()) throw new Error("This browser does not support web push notifications.");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notification permission was not granted.");
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(window.NOBLE_VAPID_PUBLIC_KEY) });
      const { error } = await db.from("noble_push_subscriptions").upsert({
        user_id: data.session.user.id, endpoint: subscription.endpoint,
        subscription: subscription.toJSON(), updated_at: new Date().toISOString()
      }, { onConflict: "endpoint" });
      if (error) throw error;
      button.textContent = "Notifications enabled";
      say("Success! This device can receive seller alerts.");
    } catch (error) {
      button.disabled = false;
      say(error.message || "Could not enable notifications. Please try again.", true);
    }
  });
  db.auth.onAuthStateChange(() => refresh().catch(error => say(error.message, true)));
  refresh().catch(error => say(error.message || "Could not check notification settings.", true));
})();