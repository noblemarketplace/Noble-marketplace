(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const ready = window.NOBLE_SUPABASE_URL && window.NOBLE_SUPABASE_PUBLISHABLE_KEY && window.supabase?.createClient;
  const db = ready ? window.supabase.createClient(window.NOBLE_SUPABASE_URL, window.NOBLE_SUPABASE_PUBLISHABLE_KEY) : null;
  let user = null;
  let applications = [];

  function message(value, bad = false) {
    $("partnerMessage").textContent = value || "";
    $("partnerMessage").classList.toggle("error", bad);
  }
  function safeText(parent, tag, value, cls) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.textContent = value || "";
    parent.appendChild(node);
    return node;
  }
  function updateAuth() {
    $("partnerAuth").classList.toggle("hidden", !!user);
    $("partnerApplyPanel").classList.toggle("hidden", !user);
    $("partnerSignOut").classList.toggle("hidden", !user);
  }
  function renderApplications() {
    const list = $("myApplications");
    list.replaceChildren();
    if (!applications.length) {
      safeText(list, "p", "You have not submitted a partner application yet.", "muted");
      $("partnerApplicationForm").classList.remove("hidden");
      return;
    }
    const activeTypes = new Set();
    applications.forEach(app => {
      if (app.status !== "rejected") activeTypes.add(app.partner_type);
      const card = document.createElement("div");
      card.className = "application-card";
      safeText(card, "strong", app.business_name);
      safeText(card, "span", app.partner_type.replaceAll("_", " ") + " · " + app.status.replaceAll("_", " "), "status-pill");
      if (app.admin_note) safeText(card, "p", "Noble update: " + app.admin_note, "muted");
      list.appendChild(card);
    });
    const select = $("partnerType");
    const available = [...select.options].find(option => option.value && !activeTypes.has(option.value));
    if (available && activeTypes.has(select.value)) select.value = available.value;
    select.querySelectorAll("option").forEach(option => {
      if (option.value) option.disabled = activeTypes.has(option.value);
    });
    $("partnerApplicationForm").classList.toggle("hidden", !available);
  }
  async function loadApplications() {
    if (!user) return;
    const { data, error } = await db.from("partner_applications")
      .select("id,partner_type,business_name,status,admin_note,created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error) {
      message("We couldn't load your applications. Please refresh.", true);
      return;
    }
    applications = data || [];
    renderApplications();
  }
  function renderPartners(partners) {
    const list = $("partnerDirectory");
    list.replaceChildren();
    if (!partners.length) {
      safeText(list, "p", "No verified partners are listed yet. Approved suppliers and service partners will appear here.", "muted");
      return;
    }
    partners.forEach(partner => {
      const card = document.createElement("article");
      card.className = "partner-card";
      const type = partner.partner_type === "supplier" ? "Supplier" : partner.partner_type === "logistics" ? "Logistics & delivery" : "Service provider";
      safeText(card, "span", type, "partner-type");
      safeText(card, "h3", partner.business_name);
      safeText(card, "p", partner.description, "muted");
      safeText(card, "p", "Location: " + [partner.country, ...(partner.service_areas || [])].filter(Boolean).join(" · "));
      const contact = document.createElement("div");
      contact.className = "partner-contact";
      if (partner.contact_email) {
        const email = document.createElement("a");
        email.href = "mailto:" + partner.contact_email;
        email.textContent = partner.contact_email;
        contact.appendChild(email);
      }
      if (partner.contact_phone) {
        const phone = document.createElement("a");
        phone.href = "tel:" + partner.contact_phone;
        phone.textContent = partner.contact_phone;
        contact.appendChild(phone);
      }
      if (partner.website_url) {
        const website = document.createElement("a");
        website.href = partner.website_url;
        website.target = "_blank";
        website.rel = "noopener noreferrer";
        website.textContent = "Visit website";
        contact.appendChild(website);
      }
      card.appendChild(contact);
      list.appendChild(card);
    });
  }
  async function loadPartners() {
    const { data, error } = await db.from("marketplace_partners")
      .select("id,partner_type,business_name,description,country,service_areas,contact_email,contact_phone,website_url")
      .eq("status", "active")
      .order("business_name", { ascending: true });
    if (error) {
      $("partnerDirectory").textContent = "The partner directory is temporarily unavailable.";
      return;
    }
    const type = $("partnerFilter").value;
    renderPartners((data || []).filter(item => type === "all" || item.partner_type === type));
  }
  $("partnerFilter").addEventListener("change", loadPartners);
  $("partnerType").addEventListener("change", renderApplications);
  $("partnerSignIn").addEventListener("click", async () => {
    if (!db) return message("Marketplace connection is unavailable.", true);
    const email = $("partnerEmail").value.trim();
    const password = $("partnerPassword").value;
    if (!email || !password) return message("Enter your email and password.", true);
    const button = $("partnerSignIn");
    button.disabled = true;
    button.textContent = "Signing in…";
    try {
      const { data, error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      user = data.user || data.session?.user || null;
      updateAuth();
      await loadApplications();
      message("You are signed in.");
    } catch (error) {
      message(error?.message || "Sign-in failed.", true);
    } finally {
      button.disabled = false;
      button.textContent = "Sign in";
    }
  });
  $("partnerSignUp").addEventListener("click", async () => {
    if (!db) return message("Marketplace connection is unavailable.", true);
    const name = $("partnerFullName").value.trim();
    const email = $("partnerEmail").value.trim();
    const password = $("partnerPassword").value;
    const phone = $("partnerAccountPhone").value.trim();
    if (!name || !email || password.length < 6 || !phone) return message("Enter your name, email, phone and a password of at least 6 characters.", true);
    const button = $("partnerSignUp");
    button.disabled = true;
    button.textContent = "Creating account…";
    try {
      const { data, error } = await db.auth.signUp({ email, password, options: { data: { full_name: name, phone } } });
      if (error) throw error;
      if (data.session?.user) {
        user = data.session.user;
        updateAuth();
        await loadApplications();
        message("Your Noble account is ready. You can submit a partner application.");
      } else {
        message("Your account has been created. Confirm your email, then sign in here to apply.");
      }
    } catch (error) {
      message(error?.message || "We couldn't create your account.", true);
    } finally {
      button.disabled = false;
      button.textContent = "Create free account";
    }
  });
  $("partnerSignOut").addEventListener("click", async () => {
    await db.auth.signOut();
    user = null;
    applications = [];
    updateAuth();
    renderApplications();
    message("You have signed out.");
  });
  $("partnerApplicationForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!user) return message("Sign in before submitting an application.", true);
    const website = $("partnerWebsite").value.trim();
    if (website && !/^https?:\/\//i.test(website)) return message("Website links must start with http:// or https://.", true);
    const areas = $("partnerAreas").value.split(",").map(value => value.trim()).filter(Boolean).slice(0, 30);
    const payload = {
      user_id: user.id,
      partner_type: $("partnerType").value,
      business_name: $("partnerBusiness").value.trim(),
      contact_name: $("partnerContactName").value.trim(),
      contact_email: $("partnerContactEmail").value.trim(),
      contact_phone: $("partnerContactPhone").value.trim(),
      country: $("partnerCountry").value.trim(),
      service_areas: areas,
      description: $("partnerDescription").value.trim(),
      website_url: website || null
    };
    const button = $("partnerSubmit");
    button.disabled = true;
    button.textContent = "Submitting…";
    const { error } = await db.from("partner_applications").insert(payload);
    if (error) {
      message(error.code === "23505" ? "You already have an application for this partner type." : error.message || "We couldn't submit your application.", true);
      button.disabled = false;
      button.textContent = "Submit partner application";
      return;
    }
    $("partnerApplicationForm").reset();
    $("partnerCountry").value = "Nigeria";
    message("Your application has been submitted. Noble will review it before your business appears in the verified directory.");
    await loadApplications();
    button.disabled = false;
    button.textContent = "Submit partner application";
  });
  $("year").textContent = new Date().getFullYear();
  if (!db) {
    $("partnerDirectory").textContent = "Marketplace connection is unavailable.";
    message("Please try again later.", true);
  } else {
    db.auth.getSession().then(({ data }) => {
      user = data.session?.user || null;
      updateAuth();
      if (user) loadApplications();
    });
    db.auth.onAuthStateChange((_event, session) => {
      user = session?.user || null;
      updateAuth();
      if (user) loadApplications();
    });
    loadPartners();
  }
})();