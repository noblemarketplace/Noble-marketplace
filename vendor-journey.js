(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const details = {
    1: {
      title: "Create your account",
      text: "Start your seller registration here. Choose your country and whether your business is Local (Africa) or International (outside Africa). Then enter your contact details and create a password.",
      target: "vendorRegistrationForm",
      step: 1,
      button: "Go to country and account registration"
    },
    2: {
      title: "Submit your shop",
      text: "Complete the final registration stage with your shop name and a description of the products you sell. Submit the form so Noble can review your seller application.",
      target: "vendorRegistrationForm",
      step: 4,
      button: "Go to shop details"
    },
    3: {
      title: "Get approved",
      text: "Noble reviews your submitted seller application. Product listing and seller management tools are enabled after approval. Sign in to your seller account to check whether seller access is available.",
      target: "seller-workspace",
      button: "Go to seller access"
    },
    4: {
      title: "Start selling",
      text: "After approval, open your seller workspace to submit products for review, manage customer orders and update shipment information.",
      target: "seller-workspace",
      button: "Open seller workspace"
    }
  };

  function showNotice(item) {
    let panel = byId("vendorJourneyNotice");
    if (!panel) {
      panel = document.createElement("section");
      panel.id = "vendorJourneyNotice";
      panel.className = "vendor-journey-notice";
      panel.setAttribute("role", "status");
      const section = document.querySelector(".vendor-how-section");
      if (section) section.appendChild(panel);
    }
    if (!panel) return;
    panel.innerHTML = "";
    const heading = document.createElement("h3");
    heading.textContent = item.title;
    const paragraph = document.createElement("p");
    paragraph.textContent = item.text;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    close.addEventListener("click", () => panel.remove());
    panel.append(heading, paragraph, close);
    panel.scrollIntoView({behavior:"smooth", block:"center"});
  }

  function goToStep(step) {
    const form = byId("vendorRegistrationForm");
    const target = byId("vendor-register") || form;
    if (step && window.NobleVendorRegistration && typeof window.NobleVendorRegistration.goToStep === "function") {
      window.NobleVendorRegistration.goToStep(step);
    }
    if (form) {
      form.scrollIntoView({behavior:"smooth", block:"center"});
      const first = step === 4 ? byId("vendorShopName") : byId("vendorCountry");
      window.setTimeout(() => first?.focus({preventScroll:true}), 450);
    } else {
      target?.scrollIntoView({behavior:"smooth", block:"center"});
    }
  }

  function handleJourneyClick(event) {
    const card = event.target.closest("[data-journey]");
    if (!card) return;
    event.preventDefault();
    event.stopPropagation();
    const item = details[Number(card.getAttribute("data-journey"))];
    if (!item) return;

    if (item.step) {
      goToStep(item.step);
      showNotice(item);
      return;
    }

    showNotice(item);
    const workspace = byId(item.target);
    if (workspace) {
      window.setTimeout(() => workspace.scrollIntoView({behavior:"smooth", block:"start"}), 80);
    }
    if (Number(card.getAttribute("data-journey")) === 4) {
      window.setTimeout(() => byId("sellerBannerBtn")?.click(), 500);
    } else if (Number(card.getAttribute("data-journey")) === 3) {
      window.setTimeout(() => byId("sellerBtn")?.click(), 500);
    }
  }

  document.addEventListener("click", handleJourneyClick, true);
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("[data-journey]").forEach(card => {
      card.setAttribute("role", "button");
      card.setAttribute("tabindex", "0");
      card.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          card.click();
        }
      });
    });
  });
  // The script is loaded at the end of the page, so initialize existing cards immediately too.
  document.querySelectorAll("[data-journey]").forEach(card => {
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        card.click();
      }
    });
  });
})();