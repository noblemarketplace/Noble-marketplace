
(() => {
  const $ = (id) => document.getElementById(id);
  const url = window.NOBLE_SUPABASE_URL;
  const key = window.NOBLE_SUPABASE_PUBLISHABLE_KEY;
  let supabase = null, mode = "login", selectedCategory = "";

  const authModal = $("authModal"), sellerModal = $("sellerModal");

  const setMessage = (message, error = false) => {
    $("authMessage").textContent = message;
    $("authMessage").style.color = error ? "#ff9d9d" : "#c6ff4d";
  };

  const connected = () => url && key &&
    !url.includes("PASTE_") &&
    !key.includes("PASTE_") &&
    window.supabase &&
    window.supabase.createClient;

  function openAuth(nextMode = "login") {
    setMode(nextMode);
    authModal.classList.remove("hidden");
    sellerModal.classList.add("hidden");
  }

  function setMode(nextMode) {
    mode = nextMode;
    $("loginTab").classList.toggle("active", mode === "login");
    $("signupTab").classList.toggle("active", mode === "signup");
    $("nameLabel").classList.toggle("hidden", mode === "login");
    $("authTitle").textContent = mode === "login" ? "Welcome back" : "Create your account";
    $("authSubmit").innerHTML = mode === "login"
      ? 'Sign in <span>→</span>'
      : 'Create account <span>→</span>';
    $("password").autocomplete = mode === "login"
      ? "current-password"
      : "new-password";
    setMessage("");
  }

  function showToast(message) {
    $("cartToast").textContent = message;
    $("cartToast").classList.remove("hidden");
    setTimeout(() => $("cartToast").classList.add("hidden"), 2800);
  }

  function formatNaira(value) {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0
    }).format(Number(value));
  }

  function makeProductCard(product) {
    const card = document.createElement("article");
    card.className = "product-card";

    const image = document.createElement("div");
    image.className = "product-image";
    image.textContent = "✧";

    if (product.image_url && /^https?:\/\//i.test(product.image_url)) {
      const img = document.createElement("img");
      img.src = product.image_url;
      img.alt = product.title;
      img.style.cssText = "width:100%;height:100%;object-fit:cover";
      img.onerror = () => {
        img.remove();
      };
      image.textContent = "";
      image.appendChild(img);
    }

    const info = document.createElement("div");
    info.className = "product-info";

    const title = document.createElement("h3");
    title.textContent = product.title;

    const detail = document.createElement("p");
    detail.textContent = `${product.category} • ${product.condition === "new" ? "New" : "Fairly used"}`;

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
      status.textContent = "Add your Supabase URL and Publishable key in config.js, then refresh this page.";
      return;
    }

    status.textContent = "Loading available products…";

    let query = supabase
      .from("products")
      .select("id,title,category,condition,price_ngn,image_url")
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
      status.textContent = "We couldn't load products. Please check your Supabase connection and database policies.";
      return;
    }

    if (!data || data.length === 0) {
      status.textContent = "No active products yet. Approved sellers' products will appear here.";
      return;
    }

    status.textContent = `${data.length} product${data.length === 1 ? "" : "s"} available`;

    data.forEach(p => grid.appendChild(makeProductCard(p)));
  }

  async function updateAccountButton() {
    if (!supabase) {
      $("accountBtn").textContent = "Sign in";
      return;
    }

    const { data: { session } } = await supabase.auth.getSession();

    $("accountBtn").textContent = session ? "Sign out" : "Sign in";
  }

  $("year").textContent = new Date().getFullYear();

  $("menuBtn").addEventListener("click", () => {
    $("nav").classList.toggle("open");
  });

  $("nav").querySelectorAll("a").forEach(a => {
    a.addEventListener("click", () => $("nav").classList.remove("open"));
  });

  $("accountBtn").addEventListener("click", async () => {
    if (!supabase) {
      openAuth();
      return;
    }

    const { data: { session } } = await supabase.auth.getSession();

    if (session) {
      await supabase.auth.signOut();
      showToast("You have signed out.");
      updateAccountButton();
    } else {
      openAuth();
    }
  });

  $("sellerBtn").addEventListener("click", () => {
    sellerModal.classList.remove("hidden");
  });

  $("sellerAuthBtn").addEventListener("click", () => {
    openAuth("signup");
  });

  document.querySelectorAll("[data-close]").forEach(b => {
    b.addEventListener("click", () => {
      authModal.classList.add("hidden");
      sellerModal.classList.add("hidden");
    });
  });

  [authModal, sellerModal].forEach(m => {
    m.addEventListener("click", e => {
      if (e.target === m) m.classList.add("hidden");
    });
  });

  $("loginTab").addEventListener("click", () => setMode("login"));
  $("signupTab").addEventListener("click", () => setMode("signup"));

  $("searchInput").addEventListener("input", () => loadProducts());

  document.querySelectorAll(".category-card").forEach(b => {
    b.addEventListener("click", () => {
      selectedCategory = selectedCategory === b.dataset.category
        ? ""
        : b.dataset.category;

      document.querySelectorAll(".category-card").forEach(x => {
        x.classList.toggle(
          "selected",
          x.dataset.category === selectedCategory
        );
      });

      $("shop").scrollIntoView({ behavior: "smooth" });
      loadProducts();
    });
  });

  // SIGN UP AND SIGN IN
  $("authForm").addEventListener("submit", async e => {
    e.preventDefault();

    if (!supabase) {
      setMessage("The website is not connected yet. Add the Supabase details in config.js.", true);
      return;
    }

    const email = $("email").value.trim();
    const password = $("password").value;

    $("authSubmit").disabled = true;

    setMessage(
      mode === "login"
        ? "Signing in…"
        : "Creating your account…"
    );

    try {
      if (mode === "signup") {
        const fullName = $("fullName").value.trim();

        if (!fullName) {
          throw new Error("Please enter your full name.");
        }

        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: fullName
            }
          }
        });

        if (error) throw error;

        if (data.session) {
          authModal.classList.add("hidden");

          const firstName = fullName.split(/\s+/)[0];

          showToast(`Welcome, ${firstName}! 👋`);

          await updateAccountButton();
        } else {
          setMessage("Account created. Check your email for a confirmation link.");
        }

      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password
        });

        if (error) throw error;

        const fullName = data.user?.user_metadata?.full_name || "";

        const firstName = fullName.trim().split(/\s+/)[0]
          || data.user?.email?.split("@")[0]
          || "there";

        authModal.classList.add("hidden");

        showToast(`Welcome back, ${firstName}! 👋`);

        await updateAccountButton();
      }

    } catch (err) {
      setMessage(
        err.message || "Something went wrong. Please try again.",
        true
      );

    } finally {
      $("authSubmit").disabled = false;
    }
  });

  // CONNECT TO SUPABASE
  if (connected()) {
    supabase = window.supabase.createClient(url, key);

    supabase.auth.onAuthStateChange(() => {
      updateAccountButton();
    });

  } else {
    $("productStatus").textContent = "Your storefront is ready. Add your Supabase Project URL and Publishable key in config.js to connect accounts and products.";
  }

  updateAccountButton();
  loadProducts();

})();
