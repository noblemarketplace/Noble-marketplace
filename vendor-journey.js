(() => {
  "use strict";
  const modal = document.getElementById("vendorJourneyModal");
  if (!modal) return;

  const steps = {
    1: {
      title: "Create your Noble seller account",
      description: "Start by telling Noble where your business is based. Local businesses are based in Africa; International businesses are based outside Africa.",
      bullets: [
        "Choose the country where your business operates.",
        "Select Local or International.",
        "Continue with your contact details, email and phone number.",
        "Create and confirm a secure password."
      ],
      action: "Start registration"
    },
    2: {
      title: "Submit your shop details",
      description: "Noble needs basic information about your shop before the team can review your seller application.",
      bullets: [
        "Enter your shop or business name.",
        "Describe the products you plan to sell.",
        "Review your information and submit the application.",
        "If email confirmation is requested, confirm your email and sign in to finish the application."
      ],
      action: "Complete shop details"
    },
    3: {
      title: "Wait for seller approval",
      description: "After you submit your application, Noble reviews the business information. Seller product tools are available after the seller account is approved.",
      bullets: [
        "Make sure your contact and shop details are correct.",
        "The Noble team reviews the seller application.",
        "You can sign in to check seller access.",
        "If you need help, contact Noble support."
      ],
      action: "Check seller access"
    },
    4: {
      title: "Start selling on Noble",
      description: "Once approved, use the seller workspace to manage your shop activities.",
      bullets: [
        "Submit products for review.",
        "Check customer orders for your products.",
        "Update shipment and delivery information.",
        "Keep product details and stock information accurate."
      ],
      action: "Open seller workspace"
    }
  };

  let previousFocus = null;
  function close() {
    modal.hidden = true;
    document.body.style.overflow = "";
    if (previousFocus) previousFocus.focus();
  }
  function open(step) {
    const item = steps[step];
    if (!item) return;
    previousFocus = document.activeElement;
    document.getElementById("vendorJourneyKicker").textContent = "STEP 0" + step + " OF 04";
    document.getElementById("vendorJourneyTitle").textContent = item.title;
    document.getElementById("vendorJourneyDescription").textContent = item.description;
    const list = document.getElementById("vendorJourneyList");
    list.replaceChildren();
    item.bullets.forEach(text => {
      const li = document.createElement("li");
      li.textContent = text;
      list.appendChild(li);
    });
    const action = document.getElementById("vendorJourneyAction");
    action.textContent = item.action + " →";
    action.onclick = () => {
      close();
      if (step === 1 || step === 2) {
        const targetStep = step === 1 ? 1 : 4;
        window.NobleVendorRegistration?.goToStep(targetStep);
        document.getElementById("vendorRegistrationForm")?.scrollIntoView({behavior:"smooth",block:"center"});
        if (!window.NobleVendorRegistration) document.getElementById("vendor-register")?.scrollIntoView({behavior:"smooth"});
      } else if (step === 3) {
        document.getElementById("sellerBtn")?.click();
      } else {
        document.getElementById("sellerBannerBtn")?.click();
        document.getElementById("seller-workspace")?.scrollIntoView({behavior:"smooth",block:"start"});
      }
    };
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    document.getElementById("vendorJourneyClose").focus();
  }

  document.querySelectorAll("[data-journey]").forEach(button => {
    button.addEventListener("click", () => open(Number(button.dataset.journey)));
  });
  document.getElementById("vendorJourneyClose").addEventListener("click", close);
  document.getElementById("vendorJourneyDismiss").addEventListener("click", close);
  modal.addEventListener("click", event => { if (event.target === modal) close(); });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !modal.hidden) close();
  });
})();