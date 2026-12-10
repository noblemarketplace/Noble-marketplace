(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const normalizePromoterCode = value => String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11);
  const fromUrl = new URLSearchParams(window.location.search).get("ref");
  if (fromUrl) localStorage.setItem("noble_promoter_ref", normalizePromoterCode(fromUrl));
  const linkedPromoterCode = normalizePromoterCode(fromUrl || localStorage.getItem("noble_promoter_ref"));
  const form = $("vendorRegistrationForm");
  if (!form) return;

  const url = window.NOBLE_SUPABASE_URL;
  const key = window.NOBLE_SUPABASE_PUBLISHABLE_KEY;
  const configured = url && key && !url.includes("PASTE_") && !key.includes("PASTE_") &&
    window.supabase && typeof window.supabase.createClient === "function";
  const db = configured ? window.supabase.createClient(url, key) : null;
  const pendingKey = "noble_vendor_application_pending";
  let step = 1;

  const message = (text, error = false) => {
    const node = $("vendorRegistrationMessage");
    node.textContent = text;
    node.classList.toggle("error", error);
  };

  function showStep(next) {
    step = Math.max(1, Math.min(4, next));
    document.querySelectorAll(".vendor-form-step").forEach(node => {
      node.classList.toggle("active", Number(node.dataset.step) === step);
    });
    document.querySelectorAll("[data-step-label]").forEach(node => {
      node.classList.toggle("active", Number(node.dataset.stepLabel) <= step);
    });
    $("vendorProgressFill").style.width = (step * 25) + "%";
    $("vendorBack").disabled = step === 1;
    $("vendorNext").hidden = step === 4;
    $("vendorSubmit").hidden = step !== 4;
    message("");
  }

  window.NobleVendorRegistration = { goToStep: showStep };
  if ($("vendorReferralCode") && !$("vendorReferralCode").value) $("vendorReferralCode").value = linkedPromoterCode;

  async function validatePromoterCode(code) {
    if (!code) return;
    const { data, error } = await db.rpc("validate_noble_promoter_code", { p_referral_code: code });
    if (error) throw error;
    if (data !== true) throw new Error("That referral code is invalid or inactive. Check the code or leave the field blank.");
  }

  function value(id) { return $(id).value.trim(); }
  function validateStep() {
    if (step === 1) {
      if (!value("vendorCountry")) return "Please choose your business country.";
      return "";
    }
    if (step === 2) {
      if (!value("vendorFullName")) return "Please enter the contact person's full name.";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value("vendorEmail"))) return "Please enter a valid email address.";
      if (value("vendorPhone").replace(/[\s()+-]/g, "").length < 7) return "Please enter a valid phone number with country code.";
      return "";
    }
    if (step === 3) {
      if (value("vendorPassword").length < 8) return "Your password must contain at least 8 characters.";
      if (value("vendorPassword") !== value("vendorPasswordConfirm")) return "The passwords do not match.";
      return "";
    }
    if (step === 4) {
      if (!value("vendorShopName")) return "Please enter your shop or business name.";
      if (!value("vendorShopDescription")) return "Please describe the products your business sells.";
      if (!$("vendorCommissionAccept")?.checked) return "Please read and agree to the Seller Commission & Settlement Terms before creating your seller account. If you do not agree, you can leave this registration page.";
      return "";
    }
    return "";
  }

  function applicationData() {
    const region = document.querySelector('input[name="vendorRegion"]:checked')?.value || "Local";
    return {
      full_name: value("vendorFullName"),
      phone: value("vendorPhone"),
      business_name: value("vendorShopName"),
      business_description:
        "Business location: " + value("vendorCountry") + " (" + region + ").\n\n" + value("vendorShopDescription"),
      country: value("vendorCountry"),
      region,
      termsAccepted: $("vendorCommissionAccept")?.checked === true,
      termsVersion: "2026-12-04-v2"
    };
  }

  async function submitApplication(user, data) {
    if (!data.termsAccepted || data.termsVersion !== "2026-12-04-v2") throw new Error("Please accept the current Noble seller commission terms before submitting your application.");
    const { error: agreementError } = await db.rpc("accept_seller_fee_terms", { p_terms_version: data.termsVersion });
    if (agreementError) throw agreementError;
    const { data: existing, error: lookupError } = await db
      .from("seller_applications")
      .select("id,status")
      .eq("user_id", user.id)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (existing) {
      localStorage.removeItem(pendingKey);
      showSubmitted(existing.status || "pending", true);
      return;
    }

    const { error } = await db.from("seller_applications").insert({
      user_id: user.id,
      full_name: data.full_name,
      phone: data.phone,
      business_name: data.business_name,
      business_description: data.business_description
    });
    if (error) throw error;
    localStorage.removeItem(pendingKey);
    showSubmitted("pending", false);
  }

  function showEmailVerification(email) {
    form.innerHTML =
      '<div class="vendor-application-success">' +
      '<div class="vendor-success-icon">✉</div>' +
      '<p class="eyebrow">ONE MORE STEP</p>' +
      '<h3>Your Noble account has been created!</h3>' +
      '<p>We have sent an email verification link to <strong id="vendorVerificationEmail"></strong>.</p>' +
      '<p><strong>1.</strong> Open your inbox and confirm your email address.</p>' +
      '<p><strong>2.</strong> Return to Noble Vendor Hub and sign in using the same email and password. If verification signs you in automatically, your saved seller application will be submitted.</p>' +
      '<p><strong>3.</strong> Noble will review your seller application and send you another email when your seller account is approved. You cannot list products until approval.</p>' +
      '<button type="button" id="vendorVerifySignIn" class="vendor-next-btn">I have verified my email — sign in →</button>' +
      '</div>';
    $("vendorVerificationEmail").textContent = email;
    $("vendorVerifySignIn").addEventListener("click", openLogin);
    message("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showSubmitted(status, alreadyExists) {
    form.innerHTML =
      '<div class="vendor-application-success">' +
      '<div class="vendor-success-icon">✓</div>' +
      '<p class="eyebrow">APPLICATION RECEIVED</p>' +
      '<h3>' + (alreadyExists ? "Your seller application is already on file." : "Thank you for registering as a Noble seller!") + '</h3>' +
      '<p>Your seller application has been received and is awaiting review by the Noble team.</p>' +
      '<p>We will send you an email when your seller application has been reviewed and approved. Email verification alone does not mean seller approval. You can start listing products after Noble approves your application.</p>' +
      '<p>Application status: <strong>' + String(status).replace(/[<>]/g, "") + '</strong>.</p>' +
      '<button type="button" id="vendorGoWorkspace" class="vendor-next-btn">Go to seller workspace →</button>' +
      '</div>';
    $("vendorGoWorkspace").addEventListener("click", () => {
      $("sellerBannerBtn").click();
      $("seller-workspace").scrollIntoView({ behavior: "smooth" });
    });
    message("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  $("vendorNext").addEventListener("click", () => {
    const error = validateStep();
    if (error) { message(error, true); return; }
    showStep(step + 1);
  });
  $("vendorBack").addEventListener("click", () => showStep(step - 1));

  const openLogin = () => {
    // Open the authentication modal directly. The sellerBtn launches the
    // seller dashboard workflow and is not the sign-in entry point.
    if (typeof window.NobleOpenSellerLogin === "function") {
      window.NobleOpenSellerLogin();
    } else {
      const modal = document.getElementById("authModal");
      modal?.classList.remove("hidden");
      document.getElementById("loginTab")?.click();
    }
    document.getElementById("authModal")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  $("vendorExistingLogin").addEventListener("click", openLogin);
  $("vendorSignInLink").addEventListener("click", openLogin);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const error = validateStep();
    if (error) { message(error, true); return; }
    if (!db) { message("Noble accounts are not connected yet. Please try again later.", true); return; }

    const submit = $("vendorSubmit");
    submit.disabled = true;
    submit.textContent = "Creating account…";
    const details = applicationData();

    try {
      const { data: sessionData, error: sessionError } = await db.auth.getSession();
      if (sessionError) throw sessionError;
      let user = sessionData.session?.user;
      const promoterCode = normalizePromoterCode($("vendorReferralCode")?.value || linkedPromoterCode);

      if (!user) {
        await validatePromoterCode(promoterCode);
        const { data, error: signUpError } = await db.auth.signUp({
          email: value("vendorEmail"),
          password: value("vendorPassword"),
          options: {
            data: {
              full_name: details.full_name,
              phone: details.phone,
              account_type: "seller",
              business_name: details.business_name,
              promoter_code: promoterCode || null
            }
          }
        });
        if (signUpError) throw signUpError;
        user = data.user;
        localStorage.removeItem("noble_promoter_ref");
        if (!data.session) {
          localStorage.setItem(pendingKey, JSON.stringify(details));
          showEmailVerification(value("vendorEmail"));
          submit.disabled = false;
          submit.textContent = "Create seller account →";
          return;
        }
      } else if (promoterCode) {
        throw new Error("Referral codes can only be applied when creating a new Noble account. Please sign out and register a new account to use this code.");
      }

      await submitApplication(user, details);
    } catch (err) {
      message(err?.message || "We could not submit your application. Please try again.", true);
    } finally {
      submit.disabled = false;
      submit.textContent = "Create seller account →";
    }
  });

  if (db) {
    db.auth.onAuthStateChange((_event, session) => {
      if (!session?.user) return;
      const pending = localStorage.getItem(pendingKey);
      if (!pending) return;
      window.setTimeout(async () => {
        try {
          const data = JSON.parse(pending);
          await submitApplication(session.user, data);
        } catch (err) {
          message(err?.message || "Your account is signed in, but we could not submit the saved seller application. Please complete the form again.", true);
        }
      }, 0);
    });
  }

  showStep(1);
})();