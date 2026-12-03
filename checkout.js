(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const formatNaira = (value) => new Intl.NumberFormat("en-NG", {
    style: "currency", currency: "NGN", maximumFractionDigits: 0
  }).format(Number(value || 0));

  let db = null;
  let signedInUser = null;
  let deliveryDetails = null;
  let submitting = false;

  $("year").textContent = new Date().getFullYear();

  function setOrderMessage(message, isError = false) {
    $("orderStatus").textContent = message;
    $("orderStatus").style.color = isError ? "#ff9d9d" : "";
  }

  function updateAuthView() {
    $("checkoutAuth").classList.toggle("hidden", Boolean(signedInUser));
    $("placeOrder").classList.toggle("hidden", !signedInUser);
    if (signedInUser) {
      $("placeOrder").textContent = "Place order →";
    }
  }

  async function refreshSession() {
    if (!db) return;
    const { data, error } = await db.auth.getSession();
    if (error) {
      signedInUser = null;
      setOrderMessage("We couldn't verify your sign-in. Please sign in again.", true);
    } else {
      signedInUser = data.session?.user || null;
    }
    updateAuthView();
  }

  function renderOrder() {
    const cart = window.NobleCart?.get?.() || [];
    const empty = $("checkoutEmpty");
    const layout = $("checkoutLayout");
    if (!cart.length) {
      empty.classList.remove("hidden");
      layout.classList.add("hidden");
      return;
    }
    empty.classList.add("hidden");
    layout.classList.remove("hidden");

    const list = $("checkoutItems");
    list.replaceChildren();
    const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

    cart.forEach((item) => {
      const row = document.createElement("div");
      row.className = "checkout-item";
      const name = document.createElement("span");
      name.className = "checkout-item-name";
      name.textContent = item.title;
      const quantity = document.createElement("small");
      quantity.textContent = "Quantity: " + item.quantity;
      name.appendChild(quantity);
      const total = document.createElement("strong");
      total.textContent = formatNaira(item.price * item.quantity);
      row.append(name, total);
      list.appendChild(row);
    });

    $("checkoutSubtotal").textContent = formatNaira(subtotal);
    $("checkoutTotal").textContent = formatNaira(subtotal);
  }

  $("deliveryForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("checkoutMessage").textContent = "";

    const form = $("deliveryForm");
    if (!form.reportValidity()) return;

    const phone = $("deliveryPhone").value.trim();
    const digits = phone.replace(/[\s()+-]/g, "");
    if (!/^(?:0\d{10}|234\d{10})$/.test(digits)) {
      $("checkoutMessage").textContent = "Enter a valid Nigerian phone number, for example 08012345678.";
      $("deliveryPhone").focus();
      return;
    }

    deliveryDetails = {
      full_name: $("deliveryName").value.trim(),
      phone: digits,
      address: $("deliveryAddress").value.trim(),
      city: $("deliveryCity").value.trim(),
      state: $("deliveryState").value,
      notes: $("deliveryNotes").value.trim()
    };

    $("reviewName").textContent = deliveryDetails.full_name;
    $("reviewPhone").textContent = phone;
    $("reviewAddress").textContent = deliveryDetails.address;
    $("reviewLocation").textContent = deliveryDetails.city + ", " + deliveryDetails.state;
    $("reviewNotes").textContent = deliveryDetails.notes;
    $("reviewNotesRow").classList.toggle("hidden", !deliveryDetails.notes);

    $("deliveryForm").classList.add("hidden");
    $("deliveryReview").classList.remove("hidden");
    $("deliveryReview").scrollIntoView({behavior:"smooth", block:"start"});
    setOrderMessage("");
    await refreshSession();
  });

  $("editDelivery").addEventListener("click", () => {
    $("deliveryReview").classList.add("hidden");
    $("deliveryForm").classList.remove("hidden");
    $("deliveryForm").scrollIntoView({behavior:"smooth", block:"start"});
  });

  $("checkoutSignIn").addEventListener("click", async () => {
    if (!db) {
      setOrderMessage("The marketplace connection is unavailable. Please try again later.", true);
      return;
    }
    const email = $("checkoutEmail").value.trim();
    const password = $("checkoutPassword").value;
    if (!email || !password) {
      setOrderMessage("Enter your email address and password.", true);
      return;
    }
    const button = $("checkoutSignIn");
    button.disabled = true;
    button.textContent = "Signing in…";
    setOrderMessage("");
    try {
      const { data, error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      signedInUser = data.user || data.session?.user || null;
      updateAuthView();
      setOrderMessage("You're signed in. You can now place your order.");
    } catch (error) {
      setOrderMessage(error?.message || "Sign-in failed. Please check your details.", true);
    } finally {
      button.disabled = false;
      button.textContent = "Sign in";
    }
  });

  $("placeOrder").addEventListener("click", async () => {
    if (submitting) return;
    if (!db || !deliveryDetails) {
      setOrderMessage("Please review your delivery information first.", true);
      return;
    }
    const cart = window.NobleCart?.get?.() || [];
    if (!cart.length) {
      setOrderMessage("Your cart is empty. Add a product before placing an order.", true);
      return;
    }

    const { data: sessionData, error: sessionError } = await db.auth.getSession();
    if (sessionError || !sessionData.session?.user) {
      signedInUser = null;
      updateAuthView();
      setOrderMessage("Your sign-in session has expired. Please sign in again.", true);
      return;
    }

    const button = $("placeOrder");
    submitting = true;
    button.disabled = true;
    button.textContent = "Creating your order…";
    setOrderMessage("Checking product availability and creating your order…");

    try {
      const items = cart.map(item => ({
        product_id: item.id,
        quantity: item.quantity
      }));
      const { data, error } = await db.functions.invoke("create-order", {
        body: { delivery: deliveryDetails, items }
      });
      if (error) {
        let message = error.message || "We couldn't create your order.";
        if (error.context && typeof error.context.json === "function") {
          try {
            const body = await error.context.json();
            if (body?.error) message = body.error;
          } catch (_) {}
        }
        throw new Error(message);
      }
      if (!data?.success || !data?.order?.order_id) {
        throw new Error(data?.error || "The order service returned an incomplete response.");
      }

      localStorage.removeItem("noble_marketplace_cart_v1");
      window.NobleCart?.updateBadge?.();
      $("checkoutLayout").classList.add("hidden");
      $("checkoutEmpty").classList.remove("hidden");
      $("checkoutEmpty").innerHTML = "";
      const heading = document.createElement("h2");
      heading.textContent = "Your order has been placed!";
      const paragraph = document.createElement("p");
      paragraph.className = "muted";
      paragraph.textContent = "Your order reference: " + data.order.order_id;
      const status = document.createElement("p");
      status.textContent = "Order status: Pending. No payment has been collected. Paystack will be connected after approval.";
      const ordersLink = document.createElement("a");
      ordersLink.className = "primary-btn";
      ordersLink.href = "my-orders.html";
      ordersLink.textContent = "View my orders →";
      ordersLink.style.marginRight = "10px";
      const link = document.createElement("a");
      link.className = "secondary-btn";
      link.href = "index.html#shop";
      link.textContent = "Continue browsing";
      $("checkoutEmpty").append(heading, paragraph, status, ordersLink, link);
      $("checkoutEmpty").classList.remove("hidden");
      $("checkoutEmpty").scrollIntoView({behavior:"smooth", block:"start"});
    } catch (error) {
      setOrderMessage(error?.message || "We couldn't create your order. Please try again.", true);
      button.disabled = false;
      button.textContent = "Try placing order again →";
    } finally {
      submitting = false;
      if (!button.disabled) return;
      if ($("checkoutLayout").classList.contains("hidden")) return;
      button.disabled = false;
      if (button.textContent === "Creating your order…") button.textContent = "Place order →";
    }
  });

  const url = window.NOBLE_SUPABASE_URL;
  const key = window.NOBLE_SUPABASE_PUBLISHABLE_KEY;
  if (url && key && window.supabase?.createClient) {
    db = window.supabase.createClient(url, key);
    db.auth.onAuthStateChange((_event, session) => {
      signedInUser = session?.user || null;
      updateAuthView();
    });
    refreshSession();
  } else {
    $("checkoutAuth").classList.remove("hidden");
    $("checkoutSignIn").disabled = true;
    setOrderMessage("The marketplace connection is unavailable. Please try again later.", true);
  }

  renderOrder();
  updateAuthView();
  window.addEventListener("storage", (event) => {
    if (event.key === "noble_marketplace_cart_v1") renderOrder();
  });
})();