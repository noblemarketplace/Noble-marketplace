
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const url = window.NOBLE_SUPABASE_URL;
  const key = window.NOBLE_SUPABASE_PUBLISHABLE_KEY;

  let supabase = null;
  let authMode = "login";
  let selectedCategory = "";
  let currentUser = null;

  const authModal = $("authModal");
  const sellerModal = $("sellerModal");

  const isConfigured = () =>
    url && key &&
    !url.includes("PASTE_") &&
    !key.includes("PASTE_") &&
    window.supabase &&
    typeof window.supabase.createClient === "function";

  function showToast(message) {
    const toast = $("cartToast");
    toast.textContent = message;
    toast.classList.remove("hidden");
    window.setTimeout(() => toast.classList.add("hidden"), 3000);
  }

  function setAuthMessage(message, isError = false) {
    $("authMessage").textContent = message;
    $("authMessage").style.color = isError ? "#ff9d9d" : "#c6ff4d";
  }

  function setSellerMessage(message, isError = false) {
    $("sellerMessage").textContent = message;
    $("sellerMessage").style.color = isError ? "#ff9d9d" : "";
  }

  function openAuth(nextMode = "login") {
    setAuthMode(nextMode);
    authModal.classList.remove("hidden");
    sellerModal.classList.add("hidden");
  }

  function setAuthMode(nextMode) {
    authMode = nextMode;
    $("loginTab").classList.toggle("active", authMode === "login");
    $("signupTab").classList.toggle("active", authMode === "signup");
    $("nameLabel").classList.toggle("hidden", authMode === "login");
    $("fullName").required = authMode === "signup";
    $("authTitle").textContent =
      authMode === "login" ? "Welcome back" : "Create your account";
    $("authSubmit").textContent =
      authMode === "login" ? "Sign in →" : "Create account →";
    $("password").autocomplete =
      authMode === "login" ? "current-password" : "new-password";
    setAuthMessage("");
  }

  function formatNaira(value) {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0
    }).format(Number(value || 0));
  }

  function makeProductCard(product) {
    const card = document.createElement("article");
    card.className = "product-card";

    const image = document.createElement("div");
    image.className = "product-image product-gallery";

    const photos = Array.isArray(product.image_urls) && product.image_urls.length
      ? product.image_urls
      : (product.image_url ? [product.image_url] : []);

    let photoIndex = 0;

    const img = document.createElement("img");
    img.alt = product.title || "Product image";
    img.loading = "lazy";

    if (photos[0] && /^https?:\/\//i.test(photos[0])) {
      img.src = photos[0];
    } else {
      image.textContent = "✧";
    }

    if (photos.length) image.appendChild(img);

    if (photos.length > 1) {
      const controls = document.createElement("div");
      controls.className = "gallery-controls";

      const previous = document.createElement("button");
      previous.type = "button";
      previous.className = "gallery-arrow";
      previous.setAttribute("aria-label", "Previous product photo");
      previous.textContent = "‹";

      const count = document.createElement("span");
      count.className = "gallery-count";
      count.textContent = `1 / ${photos.length}`;

      const next = document.createElement("button");
      next.type = "button";
      next.className = "gallery-arrow";
      next.setAttribute("aria-label", "Next product photo");
      next.textContent = "›";

      const showPhoto = (step) => {
        photoIndex = (photoIndex + step + photos.length) % photos.length;
        img.src = photos[photoIndex];
        count.textContent = `${photoIndex + 1} / ${photos.length}`;
      };

      previous.addEventListener("click", (event) => {
        event.stopPropagation();
        showPhoto(-1);
      });

      next.addEventListener("click", (event) => {
        event.stopPropagation();
        showPhoto(1);
      });

      controls.append(previous, count, next);
      image.appendChild(controls);
    }

    const info = document.createElement("div");
    info.className = "product-info";

    const title = document.createElement("h3");
    title.textContent = product.title || "Untitled product";

    const detail = document.createElement("p");
    detail.textContent =
      `${product.category || "Tech"} • ${product.condition === "new" ? "New" : "Fairly used"}`;

    const price = document.createElement("div");
    price.className = "price";
    price.textContent = formatNaira(product.price_ngn);

    info.append(title, detail, price);
    card.append(image, info);

    return card;
  }

  async function loadProducts() {
    const grid = $("productGrid");
    const status = $("productStatus");
    grid.replaceChildren();

    if (!supabase) {
      status.textContent =
        "Connect Supabase in config.js to display marketplace products.";
      return;
    }

    status.textContent = "Loading available products…";

    let query = supabase
      .from("products")
      .select("id,title,category,condition,price_ngn,image_url,image_urls")
      .eq("status", "active")
      .order("created_at", { ascending: false });

    if (selectedCategory) {
      query = query.eq("category", selectedCategory);
    }

    const term = $("searchInput").value.trim();

    if (term) {
      query = query.ilike("title", `%${term}%`);
    }

    const { data, error } = await query.limit(40);

    if (error) {
      status.textContent =
        "Products could not be loaded. Please check the Supabase connection and product viewing policies.";
      return;
    }

    if (!data || data.length === 0) {
      status.textContent =
        "No active products yet. Products appear here after they are approved.";
      return;
    }

    status.textContent =
      `${data.length} product${data.length === 1 ? "" : "s"} available`;

    data.forEach((product) => {
      grid.appendChild(makeProductCard(product));
    });
  }

  async function updateAccountButton(sessionOverride) {
    if (!supabase) {
      $("accountBtn").textContent = "Sign in";
      currentUser = null;
      return;
    }

    let session = sessionOverride;

    if (typeof sessionOverride === "undefined") {
      const { data, error } = await supabase.auth.getSession();

      if (error) {
        $("accountBtn").textContent = "Sign in";
        return;
      }

      session = data.session;
    }

    currentUser = session?.user || null;

    $("accountBtn").textContent = currentUser ? "Sign out" : "Sign in";
    $("sellerBtn").textContent =
      currentUser ? "Seller dashboard" : "Sell on Noble";
  }

  function showSellerView(viewName) {
    $("sellerAccessMessage").classList.toggle(
      "hidden",
      viewName !== "message"
    );

    $("sellerDashboardContent").classList.toggle(
      "hidden",
      viewName !== "dashboard"
    );
  }

  async function loadSellerProducts(userId) {
    const list = $("sellerProducts");
    const status = $("sellerProductsStatus");

    list.replaceChildren();
    status.textContent = "Loading your products…";

    const { data, error } = await supabase
      .from("products")
      .select("id,title,category,condition,price_ngn,stock,status,created_at")
      .eq("seller_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      status.textContent =
        "We couldn't load your products. Please check the seller viewing policy.";
      return;
    }

    if (!data || data.length === 0) {
      status.textContent = "You haven't submitted any products yet.";
      return;
    }

    status.textContent =
      `${data.length} product${data.length === 1 ? "" : "s"} in your seller account.`;

    data.forEach((product) => {
      const item = document.createElement("article");
      item.className = "seller-product-row";

      const details = document.createElement("div");
      details.className = "seller-product-details";

      const name = document.createElement("strong");
      name.textContent = product.title;

      const meta = document.createElement("span");
      meta.textContent =
        `${product.category} • Stock: ${product.stock} • ${formatNaira(product.price_ngn)}`;

      details.append(name, meta);

      const badge = document.createElement("span");
      badge.className =
        `status-pill status-${String(product.status || "pending").toLowerCase()}`;

      badge.textContent = product.status || "pending";

      item.append(details, badge);
      list.appendChild(item);
    });
  }

  async function openSellerDashboard() {
    sellerModal.classList.remove("hidden");
    authModal.classList.add("hidden");

    showSellerView("message");

    $("sellerAccessMessage").textContent =
      "Checking your seller account…";

    setSellerMessage("");

    if (!supabase) {
      $("sellerAccessMessage").textContent =
        "The website is not connected to Supabase. Please check config.js.";
      return;
    }

    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError || !sessionData.session?.user) {
      sellerModal.classList.add("hidden");
      openAuth("login");
      setAuthMessage("Please sign in to open your seller dashboard.");
      return;
    }

    const user = sessionData.session.user;
    currentUser = user;

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role,seller_status")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      $("sellerAccessMessage").textContent =
        "We couldn't verify your seller approval. Please check that your profiles table allows a signed-in user to read their own profile. No product upload has been enabled.";
      return;
    }

    if (
      !profile ||
      profile.role !== "seller" ||
      profile.seller_status !== "approved"
    ) {
      $("sellerAccessMessage").textContent =
        "Your account is not currently marked as an approved seller. Product uploads are only available after an administrator approves your seller profile.";
      return;
    }

    showSellerView("dashboard");

    setSellerMessage(
      "Your seller account is approved. New products are submitted for review before appearing in the public shop."
    );

    await loadSellerProducts(user.id);
  }

  async function submitProduct(event) {
    event.preventDefault();

    if (!supabase) {
      setSellerMessage(
        "Supabase is not connected. Check config.js.",
        true
      );
      return;
    }

    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError || !sessionData.session?.user) {
      setSellerMessage(
        "Your session has expired. Please sign in again.",
        true
      );
      return;
    }

    const user = sessionData.session.user;
    const title = $("productTitle").value.trim();
    const description = $("productDescription").value.trim();
    const category = $("productCategory").value;
    const condition = $("productCondition").value;
    const price = Number($("productPrice").value);
    const stock = Number($("productStock").value);

    const files = Array.from($("productImage").files || []);

    if (
      !title ||
      !category ||
      !condition ||
      !Number.isInteger(price) ||
      price < 1 ||
      !Number.isInteger(stock) ||
      stock < 1 ||
      files.length < 1
    ) {
      setSellerMessage(
        "Please complete all fields and choose at least one product photo.",
        true
      );
      return;
    }

    if (files.length > 5) {
      setSellerMessage(
        "You can upload a maximum of 5 photos per product.",
        true
      );
      return;
    }

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    for (const file of files) {
      if (!allowedTypes.includes(file.type)) {
        setSellerMessage(
          "All photos must be JPG, PNG, or WebP images.",
          true
        );
        return;
      }

      if (file.size > 5 * 1024 * 1024) {
        setSellerMessage(
          "Each photo must be 5 MB or smaller.",
          true
        );
        return;
      }
    }

    const submitButton = $("productSubmit");
    submitButton.disabled = true;
    submitButton.textContent = "Uploading product…";

    setSellerMessage(
      `Uploading ${files.length} photo${files.length === 1 ? "" : "s"} and submitting your product…`
    );

    const uploadedPaths = [];

    try {
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role,seller_status")
        .eq("id", user.id)
        .maybeSingle();

      if (profileError) {
        throw new Error("We couldn't verify your seller approval.");
      }

      if (
        !profile ||
        profile.role !== "seller" ||
        profile.seller_status !== "approved"
      ) {
        throw new Error("Only approved sellers can submit products.");
      }

      const imageUrls = [];

      for (const file of files) {
        const safeName = file.name
          .toLowerCase()
          .replace(/[^a-z0-9._-]/g, "-")
          .slice(-90);

        const uniquePart = window.crypto?.randomUUID
          ? window.crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

        const uploadedPath =
          `${user.id}/${uniquePart}-${safeName}`;

        const { error: uploadError } = await supabase.storage
          .from("product-images")
          .upload(uploadedPath, file, {
            cacheControl: "3600",
            upsert: false,
            contentType: file.type
          });

        if (uploadError) {
          throw uploadError;
        }

        uploadedPaths.push(uploadedPath);

        const { data: publicData } = supabase.storage
          .from("product-images")
          .getPublicUrl(uploadedPath);

        imageUrls.push(publicData.publicUrl);
      }

      const { error: insertError } = await supabase
        .from("products")
        .insert({
          seller_id: user.id,
          title,
          description,
          category,
          condition,
          price_ngn: price,
          stock,
          image_url: imageUrls[0],
          image_urls: imageUrls,
          status: "pending"
        });

      if (insertError) {
        await supabase.storage
          .from("product-images")
          .remove(uploadedPaths);

        uploadedPaths.length = 0;
        throw insertError;
      }

      $("productForm").reset();

      setSellerMessage(
        "Product submitted successfully. It is pending review and will appear in the shop after approval."
      );

      showToast("Product submitted for review.");

      await loadSellerProducts(user.id);
      await loadProducts();

    } catch (error) {
      if (uploadedPaths.length) {
        await supabase.storage
          .from("product-images")
          .remove(uploadedPaths);
      }

      setSellerMessage(
        error?.message ||
        "We couldn't submit the product. Please try again.",
        true
      );

    } finally {
      submitButton.disabled = false;
      submitButton.textContent =
        "Submit product for review →";
    }
  }

  // General navigation and storefront.
  $("year").textContent = new Date().getFullYear();

  $("menuBtn").addEventListener("click", () => {
    $("nav").classList.toggle("open");
  });

  $("nav").querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      $("nav").classList.remove("open");
    });
  });

  $("accountBtn").addEventListener("click", async () => {
    if (!supabase) {
      openAuth("login");
      return;
    }

    const { data } = await supabase.auth.getSession();

    if (data.session) {
      await supabase.auth.signOut();
      showToast("You have signed out.");
      sellerModal.classList.add("hidden");
      await updateAccountButton(null);
    } else {
      openAuth("login");
    }
  });

  $("sellerBtn").addEventListener("click", openSellerDashboard);
  $("sellerBannerBtn").addEventListener("click", openSellerDashboard);

  document.querySelectorAll("[data-close]").forEach((button) => {
    button.addEventListener("click", () => {
      authModal.classList.add("hidden");
      sellerModal.classList.add("hidden");
    });
  });

  [authModal, sellerModal].forEach((modal) => {
    modal.addEventListener("click", (event) => {
      if (event.target === modal) {
        modal.classList.add("hidden");
      }
    });
  });

  $("loginTab").addEventListener("click", () => {
    setAuthMode("login");
  });

  $("signupTab").addEventListener("click", () => {
    setAuthMode("signup");
  });

  $("sellerAuthBtn").addEventListener("click", () => {
    openAuth("signup");
  });

  $("searchInput").addEventListener("input", loadProducts);

  document.querySelectorAll(".category-card").forEach((button) => {
    button.addEventListener("click", () => {
      selectedCategory =
        selectedCategory === button.dataset.category
          ? ""
          : button.dataset.category;

      document.querySelectorAll(".category-card").forEach((card) => {
        card.classList.toggle(
          "selected",
          card.dataset.category === selectedCategory &&
          Boolean(selectedCategory)
        );
      });

      $("shop").scrollIntoView({ behavior: "smooth" });
      loadProducts();
    });
  });

  $("authForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!supabase) {
      setAuthMessage(
        "The website is not connected. Check the Supabase details in config.js.",
        true
      );
      return;
    }

    const email = $("email").value.trim();
    const password = $("password").value;
    const submit = $("authSubmit");

    submit.disabled = true;

    setAuthMessage(
      authMode === "login"
        ? "Signing in…"
        : "Creating your account…"
    );

    try {
      if (authMode === "signup") {
        const fullName = $("fullName").value.trim();

        if (!fullName) {
          throw new Error("Please enter your full name.");
        }

        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName }
          }
        });

        if (error) throw error;

        if (data.session) {
          authModal.classList.add("hidden");
          showToast("Your Noble account has been created.");
          await updateAccountButton(data.session);
        } else {
          setAuthMessage(
            "Account created. Check your email for the confirmation link."
          );
        }

      } else {
        const { data, error } =
          await supabase.auth.signInWithPassword({
            email,
            password
          });

        if (error) throw error;

        authModal.classList.add("hidden");
        showToast("Welcome to Noble Marketplace.");
        await updateAccountButton(data.session);
      }

    } catch (error) {
      setAuthMessage(
        error?.message || "Something went wrong. Please try again.",
        true
      );

    } finally {
      submit.disabled = false;
    }
  });

  // Allow sellers to select up to five product photos.
  $("productImage").multiple = true;
  $("productImage").setAttribute("multiple", "multiple");

  if ($("productImage").previousElementSibling) {
    $("productImage").previousElementSibling.textContent =
      "Product photos (select up to 5; JPG, PNG or WebP; max 5 MB each)";
  }

  $("productForm").addEventListener("submit", submitProduct);

  if (isConfigured()) {
    supabase = window.supabase.createClient(url, key);

    supabase.auth.onAuthStateChange((_event, session) => {
      currentUser = session?.user || null;
      updateAccountButton(session || null);
    });

  } else {
    $("productStatus").textContent =
      "Your storefront is ready. Add your Supabase Project URL and Publishable key in config.js to connect accounts and products.";
  }

  updateAccountButton();
  loadProducts();
})();
