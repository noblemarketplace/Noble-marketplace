(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const formatNaira = (value) => window.NobleCurrency?.formatNgn
    ? window.NobleCurrency.formatNgn(value)
    : new Intl.NumberFormat("en-NG", {
      style: "currency", currency: "NGN", maximumFractionDigits: 0
    }).format(Number(value || 0));
  let loadedProduct = null;
  const AFFILIATE_ATTRIBUTION_KEY = "noble_affiliate_attribution_v1";

  async function recordAffiliateClick(db, productId) {
    const params = new URLSearchParams(window.location.search);
    const code = (params.get("ref") || "").trim().toUpperCase();
    if (!code || !/^[A-F0-9]{10}$/.test(code)) return;
    const token = crypto.randomUUID();
    const { data, error } = await db.functions.invoke("track-affiliate-click", {
      body: { code, product_id: productId, token }
    });
    if (error || !data?.success) return;
    try {
      localStorage.setItem(AFFILIATE_ATTRIBUTION_KEY, JSON.stringify({
        token, product_id: productId, expires_at: data.expires_at
      }));
    } catch (_) {}
  }

  function setupAffiliateLink(db, product) {
    const button = $("createAffiliateLinkBtn");
    const note = $("affiliateLinkMessage");
    if (!button) return;
    button.addEventListener("click", async () => {
      note.textContent = "";
      if (product.category === "Cars & Trucks" || product.category === "Real Estate") {
        note.textContent = "This listing category is not currently included in the affiliate programme.";
        return;
      }
      const { data: session } = await db.auth.getSession();
      if (!session.session?.user) {
        window.location.href = "affiliate.html#affiliateAccount";
        return;
      }
      const { data: affiliate } = await db.from("affiliate_profiles")
        .select("referral_code,status").eq("user_id", session.session.user.id).maybeSingle();
      if (!affiliate || affiliate.status !== "approved") {
        note.textContent = "Apply to NobleRewards and wait for approval before creating affiliate links.";
        return;
      }
      const { data: rate } = await db.from("commission_rates")
        .select("commission_percent").eq("category", product.category).maybeSingle();
      if (!rate || Number(rate.commission_percent) < 4) {
        note.textContent = "This product category is not currently eligible for affiliate commission.";
        return;
      }
      const link = new URL("product.html", window.location.href);
      link.searchParams.set("id", product.id);
      link.searchParams.set("ref", affiliate.referral_code);
      try {
        await navigator.clipboard.writeText(link.toString());
        note.textContent = "Your affiliate link has been copied. Share it with your audience.";
      } catch (_) {
        note.textContent = link.toString();
      }
    });
  }

  $("year").textContent = new Date().getFullYear();

  function showError(message) {
    $("detailStatus").textContent = message;
    $("detailStatus").classList.remove("hidden");
    $("productDetail").classList.add("hidden");
  }

  function setGallery(urls, title) {
    const validUrls = urls.filter((url) => typeof url === "string" && /^https?:\/\//i.test(url));
    const mainImage = $("detailImage");
    const thumbnails = $("detailThumbnails");
    thumbnails.replaceChildren();

    if (!validUrls.length) {
      mainImage.removeAttribute("src");
      mainImage.alt = "No product photo available";
      $("detailThumbnails").classList.add("hidden");
      return;
    }

    mainImage.src = validUrls[0];
    mainImage.alt = title || "Product photo";

    if (validUrls.length > 1) {
      $("detailThumbnails").classList.remove("hidden");
      validUrls.forEach((url, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "detail-thumbnail";
        if (index === 0) button.classList.add("active");
        button.setAttribute("aria-label", `Show product photo ${index + 1}`);
        const image = document.createElement("img");
        image.src = url;
        image.alt = `${title || "Product"} photo ${index + 1}`;
        image.loading = "lazy";
        button.appendChild(image);
        button.addEventListener("click", () => {
          mainImage.src = url;
          thumbnails.querySelectorAll("button").forEach((item) => item.classList.remove("active"));
          button.classList.add("active");
        });
        thumbnails.appendChild(button);
      });
    } else {
      $("detailThumbnails").classList.add("hidden");
    }
  }

  async function loadProduct() {
    const params = new URLSearchParams(window.location.search);
    const productId = params.get("id");
    if (!productId) {
      showError("This product link is incomplete. Return to the marketplace and choose a product.");
      return;
    }

    const url = window.NOBLE_SUPABASE_URL;
    const key = window.NOBLE_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key || !window.supabase || typeof window.supabase.createClient !== "function") {
      showError("The marketplace connection is unavailable right now. Please try again later.");
      return;
    }

    const db = window.supabase.createClient(url, key);
    const { data: product, error } = await db
      .from("products")
      .select("id,seller_id,title,description,category,condition,price_ngn,stock,image_url,image_urls,listing_details")
      .eq("id", productId)
      .eq("status", "active")
      .maybeSingle();

    if (error || !product) {
      showError("We couldn't find this active product. It may have been removed or is no longer available.");
      return;
    }

    loadedProduct = product;
    await recordAffiliateClick(db, product.id);
    setupAffiliateLink(db, product);
    const messageSeller = $("messageSellerBtn");
    if (messageSeller) {
      messageSeller.href = "messages.html?product=" + encodeURIComponent(product.id) + "&seller=" + encodeURIComponent(product.seller_id);
      messageSeller.classList.remove("hidden");
    }
    const photos = Array.isArray(product.image_urls) && product.image_urls.length
      ? product.image_urls
      : (product.image_url ? [product.image_url] : []);

    $("detailCategory").textContent = product.category || "Noble Marketplace";
    $("detailTitle").textContent = product.title || "Product details";
    $("detailPrice").textContent = formatNaira(product.price_ngn);
    $("detailCondition").textContent = product.condition === "new" ? "Brand new" : "Fairly used";
    $("detailStock").textContent = Number(product.stock) > 0 ? "In stock" : "Currently unavailable";
    $("detailDescription").textContent = product.description || "No additional description was provided by the seller.";
    const details = product.listing_details && typeof product.listing_details === "object" ? product.listing_details : {};
    const detailBox = $("detailListingDetails");
    detailBox.replaceChildren();
    const detailEntries = Object.entries(details).filter(([key, value]) => key !== "listing_type" && value !== null && value !== undefined && value !== "");
    if (detailEntries.length) {
      detailBox.classList.remove("hidden");
      const heading = document.createElement("h2");
      heading.textContent = product.category === "Real Estate" ? "Property details" : "Vehicle details";
      detailBox.appendChild(heading);
      detailEntries.forEach(([key, value]) => {
        const line = document.createElement("p");
        const label = key.replaceAll("_", " ").replace(/\\b\\w/g, letter => letter.toUpperCase());
        line.textContent = label + ": " + String(value).replaceAll("_", " ");
        detailBox.appendChild(line);
      });
    } else {
      detailBox.classList.add("hidden");
    }
    const specialListing = product.category === "Cars & Trucks" || product.category === "Real Estate";
    const actionNotice = $("listingActionNotice");
    actionNotice.classList.toggle("hidden", !specialListing);
    if (specialListing) {
      actionNotice.textContent = product.category === "Real Estate"
        ? "Property listings require an enquiry, viewing and verification. Standard cart checkout is not available for property listings yet."
        : "Vehicle listings require an inspection and import or delivery arrangements. Standard cart checkout is not available for vehicles yet.";
    }
    const quantityInput = $("detailQuantity");
    const addControls = $("addCartControls");
    const addButton = $("addToCartBtn");
    if (!specialListing && Number(product.stock) > 0) {
      quantityInput.max = String(product.stock);
      addControls.classList.remove("hidden");
      addButton.addEventListener("click", () => {
        const quantity = Math.floor(Number(quantityInput.value));
        const message = $("cartActionMessage");
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > Number(product.stock)) {
          message.textContent = "Choose a quantity between 1 and " + product.stock + ".";
          return;
        }
        const result = window.NobleCart.add({
          id: product.id, title: product.title, price_ngn: product.price_ngn,
          image: photos[0] || product.image_url, category: product.category,
          condition: product.condition, stock: product.stock
        }, quantity);
        message.textContent = result.message;
        message.style.color = result.ok ? "#c6ff4d" : "#ffb0b0";
      });
    } else {
      addControls.classList.add("hidden");
    }
    document.title = `${product.title || "Product"} | Noble Marketplace`;
    setGallery(photos, product.title);

    $("detailStatus").classList.add("hidden");
    $("productDetail").classList.remove("hidden");
  }

  window.addEventListener("noble:currencychange", () => {
    if (loadedProduct) $("detailPrice").textContent = formatNaira(loadedProduct.price_ngn);
  });

  loadProduct().catch(() => {
    showError("Something went wrong while loading this product. Please try again.");
  });
})();