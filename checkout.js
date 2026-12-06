(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const formatNaira = (value) => window.NobleCurrency?.formatNgn
    ? window.NobleCurrency.formatNgn(value)
    : new Intl.NumberFormat("en-NG", {
      style: "currency", currency: "NGN", maximumFractionDigits: 0
    }).format(Number(value || 0));

  let db = null;
  let signedInUser = null;
  let deliveryDetails = null;
  let submitting = false;
  let authMode = "login";
  let deliveryMethod = "pickup";
  const DELIVERY_STORAGE_KEY = "noble_checkout_delivery_v1";

  $("year").textContent = new Date().getFullYear();

  function setOrderMessage(message, isError = false) {
    $("orderStatus").textContent = message;
    $("orderStatus").style.color = isError ? "#ff9d9d" : "";
  }

  function updateAuthView() {
    $("checkoutAuth").classList.toggle("hidden", Boolean(signedInUser));
    $("placeOrder").classList.toggle("hidden", !signedInUser);
    if (signedInUser) $("placeOrder").textContent = "Place order →";
  }

  function setAuthMode(mode) {
    authMode = mode;
    const login = mode === "login";
    $("checkoutLoginTab").classList.toggle("active", login);
    $("checkoutSignupTab").classList.toggle("active", !login);
    $("checkoutLoginTab").setAttribute("aria-selected", String(login));
    $("checkoutSignupTab").setAttribute("aria-selected", String(!login));
    $("checkoutSignupNameWrap").classList.toggle("hidden", login);
    $("checkoutFullName").required = !login;
    $("checkoutAccountPhone").required = !login;
    $("checkoutPassword").autocomplete = login ? "current-password" : "new-password";
    $("checkoutAuthTitle").textContent = login ? "Sign in to place your order" : "Create your Noble account";
    $("checkoutSignIn").textContent = login ? "Sign in" : "Create account";
    $("checkoutAuthHint").textContent = login
      ? "New to Noble? Choose Create account above. It only takes a moment."
      : "Already have an account? Choose Sign in above.";
    setOrderMessage("");
  }

  function updateDeliveryChoiceView() {
    const pickup = deliveryMethod === "pickup";
    $("preferredCourierWrap").classList.toggle("hidden", pickup);
    $("deliveryAddress").required = !pickup;
    $("deliveryAddressLabel").textContent = pickup ? "Pickup area or address (optional)" : "Full delivery address";
    $("deliveryAddress").placeholder = pickup
      ? "Optional: add your preferred pickup area or landmark"
      : "Enter the address where you want the order delivered";
  }

  document.querySelectorAll('input[name="deliveryMethod"]').forEach(input => {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      deliveryMethod = input.value;
      updateDeliveryChoiceView();
    });
  });
  updateDeliveryChoiceView();

  function saveDeliveryDetails(details) {
    try { localStorage.setItem(DELIVERY_STORAGE_KEY, JSON.stringify(details)); } catch (_) {}
  }

  function restoreDeliveryDetails() {
    try {
      const saved = JSON.parse(localStorage.getItem(DELIVERY_STORAGE_KEY) || "null");
      if (!saved || !saved.full_name || !saved.phone || !saved.city || !saved.state) return;
      deliveryMethod = saved.delivery_method === "independent_courier" ? "independent_courier" : "pickup";
      deliveryDetails = saved;
      const savedMethod = document.querySelector('input[name="deliveryMethod"][value="' + deliveryMethod + '"]');
      if (savedMethod) savedMethod.checked = true;
      $("preferredCourier").value = saved.preferred_courier || "";
      updateDeliveryChoiceView();
      $("deliveryName").value = saved.full_name;
      $("deliveryPhone").value = saved.phone;
      $("deliveryAddress").value = saved.address || "";
      $("deliveryAddress").required = deliveryMethod !== "pickup";
      $("deliveryAddressLabel").textContent = deliveryMethod === "pickup" ? "Pickup area or address (optional)" : "Full delivery address";
      $("deliveryCity").value = saved.city;
      $("deliveryState").value = saved.state;
      $("deliveryNotes").value = saved.notes || "";
      $("reviewName").textContent = saved.full_name;
      $("reviewPhone").textContent = saved.phone;
      $("reviewMethod").textContent = deliveryMethod === "pickup" ? "Customer pickup requested — seller confirmation required" : "Independent courier requested: " + (saved.preferred_courier || "to be agreed with seller");
      $("reviewAddress").textContent = saved.address || "Pickup location to be confirmed by seller";
      $("reviewLocation").textContent = saved.city + ", " + saved.state;
      $("reviewNotes").textContent = saved.notes || "";
      $("reviewNotesRow").classList.toggle("hidden", !saved.notes);
      $("deliveryForm").classList.add("hidden");
      $("deliveryReview").classList.remove("hidden");
    } catch (_) {}
  }


  async function reverseGeocode(latitude,longitude){
    const response=await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat="+encodeURIComponent(latitude)+"&lon="+encodeURIComponent(longitude)+"&zoom=18&addressdetails=1",{headers:{"Accept":"application/json"}});
    if(!response.ok)throw new Error("Address lookup is unavailable. Please enter your address manually.");
    const result=await response.json(),a=result.address||{};
    return {address:[[a.house_number,a.road||a.pedestrian||a.residential].filter(Boolean).join(" "),a.suburb||a.neighbourhood||a.quarter].filter(Boolean).join(", ")||result.display_name||"",city:a.city||a.town||a.village||a.municipality||a.county||"",state:a.state||a.region||""};
  }
  function applySavedAddress(type){
    const saved=signedInUser?.user_metadata?.buyer_addresses?.[type];
    if(!saved||!saved.address){$("checkoutLocationMessage").textContent="No saved "+type+" address found. Add it in My account first.";return;}
    $("deliveryName").value=signedInUser.user_metadata?.full_name||"";$("deliveryPhone").value=signedInUser.user_metadata?.phone||"";
    $("deliveryAddress").value=saved.address||"";$("deliveryCity").value=saved.city||"";$("deliveryNotes").value=saved.notes||"";
    const state=String(saved.state||"").toLowerCase(),match=Array.from($("deliveryState").options).find(o=>o.text.toLowerCase()===state||o.value.toLowerCase()===state);$("deliveryState").value=match?match.value:"";
    $("checkoutLocationMessage").textContent=type[0].toUpperCase()+type.slice(1)+" address loaded. Please check it before continuing.";
  }
  $("savedAddressChoice").addEventListener("change",()=>{if($("savedAddressChoice").value)applySavedAddress($("savedAddressChoice").value);});
  $("checkoutUseLocation").addEventListener("click",()=>{
    const status=$("checkoutLocationMessage");if(!navigator.geolocation){status.textContent="Location is not supported. Please enter your address manually.";return;}
    status.textContent="Requesting your location permission…";
    navigator.geolocation.getCurrentPosition(async position=>{
      status.textContent="Finding your address…";
      try{const p=await reverseGeocode(position.coords.latitude,position.coords.longitude);$("deliveryAddress").value=p.address;$("deliveryCity").value=p.city;const state=String(p.state||"").toLowerCase(),match=Array.from($("deliveryState").options).find(o=>o.text.toLowerCase()===state||o.value.toLowerCase()===state);if(match)$("deliveryState").value=match.value;status.textContent="Address filled from your location. Please verify it and add a landmark if needed.";}
      catch(e){status.textContent=e.message||"Could not look up your address.";}
    },e=>{status.textContent=e.code===1?"Location permission was denied. Allow it in browser settings or enter manually.":"Could not detect your location. Please enter it manually.";},{enableHighAccuracy:true,timeout:15000,maximumAge:60000});
  });
  $("checkoutTogglePassword").addEventListener("click",()=>{const field=$("checkoutPassword"),reveal=field.type==="password";field.type=reveal?"text":"password";$("checkoutTogglePassword").textContent=reveal?"◎":"◉";$("checkoutTogglePassword").setAttribute("aria-label",reveal?"Hide password":"Show password");});

  async function refreshSession() {
    if (!db) return;
    const { data, error } = await db.auth.getSession();
    if (error) {
      signedInUser = null;
      setOrderMessage("We couldn't verify your sign-in. Please sign in again.", true);
    } else {
      signedInUser = data.session?.user || null;
      if (signedInUser) {
        const addresses = signedInUser.user_metadata?.buyer_addresses || {};
        const preferred = addresses.home?.address ? "home" : addresses.work?.address ? "work" : "";
        if (!$("savedAddressChoice").value && preferred) $("savedAddressChoice").value = preferred;
        if ($("savedAddressChoice").value) applySavedAddress($("savedAddressChoice").value);
      }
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
    const preferredCourier = $("preferredCourier").value.trim();
    if (deliveryMethod === "independent_courier" && !preferredCourier) {
      $("checkoutMessage").textContent = "Enter the courier service you would like to use.";
      $("preferredCourier").focus();
      return;
    }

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
      address: deliveryMethod === "pickup"
        ? ($("deliveryAddress").value.trim() || "Customer pickup requested — seller to confirm pickup location")
        : $("deliveryAddress").value.trim(),
      city: $("deliveryCity").value.trim(),
      state: $("deliveryState").value,
      notes: [
        deliveryMethod === "pickup"
          ? "DELIVERY PREFERENCE: CUSTOMER PICKUP REQUESTED. Seller must confirm availability, pickup address and time before collection."
          : "DELIVERY PREFERENCE: BUYER-ARRANGED COURIER. Preferred service: " + preferredCourier + ". Buyer and seller must agree on availability, fee and handover before dispatch.",
        $("deliveryNotes").value.trim()
      ].filter(Boolean).join(" | ").slice(0, 300),
      delivery_method: deliveryMethod,
      preferred_courier: deliveryMethod === "independent_courier" ? preferredCourier : ""
    };
    saveDeliveryDetails(deliveryDetails);

    $("reviewName").textContent = deliveryDetails.full_name;
    $("reviewPhone").textContent = phone;
    $("reviewMethod").textContent = deliveryMethod === "pickup"
      ? "Customer pickup requested — seller confirmation required"
      : "Independent courier requested: " + preferredCourier;
    $("reviewAddress").textContent = deliveryMethod === "pickup"
      ? ( $("deliveryAddress").value.trim() || "Pickup location to be confirmed by seller" )
      : deliveryDetails.address;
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

  $("checkoutLoginTab").addEventListener("click", () => setAuthMode("login"));
  $("checkoutSignupTab").addEventListener("click", () => setAuthMode("signup"));

  $("checkoutSignIn").addEventListener("click", async () => {
    if (!db) {
      setOrderMessage("The marketplace connection is unavailable. Please try again later.", true);
      return;
    }
    const email = $("checkoutEmail").value.trim();
    const password = $("checkoutPassword").value;
    const fullName = $("checkoutFullName").value.trim();
    const accountPhone = $("checkoutAccountPhone").value.trim();
    const accountPhoneDigits = accountPhone.replace(/[\s()+-]/g, "");
    if (!email || !password) {
      setOrderMessage("Enter your email address and password.", true);
      return;
    }
    if (password.length < 6) {
      setOrderMessage("Your password must contain at least 6 characters.", true);
      return;
    }
    if (authMode === "signup" && !fullName) {
      setOrderMessage("Enter your full name to create your account.", true);
      $("checkoutFullName").focus();
      return;
    }
    if (authMode === "signup" && !/^(?:0\d{10}|234\d{10})$/.test(accountPhoneDigits)) {
      setOrderMessage("Enter a valid Nigerian phone number, for example 08012345678.", true);
      $("checkoutAccountPhone").focus();
      return;
    }

    const button = $("checkoutSignIn");
    button.disabled = true;
    button.textContent = authMode === "login" ? "Signing in…" : "Creating account…";
    setOrderMessage("");
    try {
      if (authMode === "signup") {
        const { data, error } = await db.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName, phone: accountPhoneDigits }
          }
        });
        if (error) throw error;
        if (data.session?.user) {
          signedInUser = data.session.user;
          const saved = {...(signedInUser.user_metadata?.buyer_addresses || {})};
          const addressType = $("savedAddressChoice").value || "home";
          saved[addressType] = {address:deliveryDetails.address,city:deliveryDetails.city,state:deliveryDetails.state,notes:deliveryDetails.notes};
          const {data:updatedUser,error:profileError}=await db.auth.updateUser({data:{buyer_addresses:saved}});
          if(!profileError&&updatedUser.user)signedInUser=updatedUser.user;
          updateAuthView();
          setOrderMessage("Your account is ready. You can now place your order.");
        } else {
          setAuthMode("login");
          setOrderMessage("Your account has been created. Please check your email and confirm your address. Then return to checkout and sign in to place your order.");
        }
      } else {
        const { data, error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
        signedInUser = data.user || data.session?.user || null;
        updateAuthView();
        setOrderMessage("You're signed in. You can now place your order.");
      }
    } catch (error) {
      setOrderMessage(error?.message || "We couldn't complete that account action. Please try again.", true);
    } finally {
      button.disabled = false;
      button.textContent = authMode === "login" ? "Sign in" : "Create account";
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

      let paymentUrl = null;
      let paymentConfirmed = false;
      let paymentFailure = "";

      try {
        const { data: paymentData, error: paymentError } = await db.functions.invoke("initialize-paystack", {
          body: { order_id: data.order.order_id }
        });

        if (paymentError) {
          let message = paymentData?.error || paymentError.message || "We couldn't start secure payment.";
          if (paymentError.context && typeof paymentError.context.json === "function") {
            try {
              const body = await paymentError.context.json();
              if (body?.error) message = body.error;
            } catch (_) {}
          }
          throw new Error(message);
        }

        if (paymentData?.success && paymentData?.paid) {
          paymentConfirmed = true;
        } else if (paymentData?.success && paymentData?.authorization_url) {
          paymentUrl = paymentData.authorization_url;
        } else {
          throw new Error(paymentData?.error || "Paystack did not return a secure payment link.");
        }
      } catch (error) {
        paymentFailure = error?.message || "Secure payment could not be started.";
      }

      // An order now exists in My Orders, so clear the cart to prevent a
      // second order being created for the same items. Unpaid orders can be
      // retried safely from the existing order card in My Orders.
      localStorage.removeItem("noble_marketplace_cart_v1");
      localStorage.removeItem(DELIVERY_STORAGE_KEY);
      window.NobleCart?.updateBadge?.();
      $("checkoutLayout").classList.add("hidden");
      $("checkoutEmpty").classList.remove("hidden");
      $("checkoutEmpty").replaceChildren();

      const heading = document.createElement("h2");
      heading.textContent = paymentConfirmed
        ? "Payment confirmed!"
        : paymentUrl
          ? "Your order is ready for payment"
          : "Your order has been created";

      const paragraph = document.createElement("p");
      paragraph.className = "muted";
      paragraph.textContent = "Order reference: " + data.order.order_id;

      const amount = document.createElement("p");
      amount.className = "checkout-order-amount";
      amount.textContent = "Product total: " + formatNaira(Number(data.order.total_ngn || 0));

      const status = document.createElement("p");
      status.textContent = paymentConfirmed
        ? "Paystack has confirmed your payment. Your order is marked as paid."
        : paymentUrl
          ? "Continue to Paystack to complete your secure payment."
          : "Your order is saved, but payment has not been completed. " +
            "Payment setup message: " + paymentFailure +
            " Open My Orders and use “Continue to secure payment” to retry this same order. Do not place the order again.";

      const ordersLink = document.createElement("a");
      ordersLink.className = "primary-btn";
      ordersLink.href = "my-orders.html";
      ordersLink.textContent = paymentUrl ? "View my orders →" : "Open My Orders to retry payment →";
      ordersLink.style.marginRight = "10px";

      const browseLink = document.createElement("a");
      browseLink.className = "secondary-btn";
      browseLink.href = "index.html#shop";
      browseLink.textContent = "Continue browsing";

      $("checkoutEmpty").append(heading, paragraph, amount, status);

      if (paymentUrl) {
        const payLink = document.createElement("a");
        payLink.className = "primary-btn";
        payLink.href = paymentUrl;
        payLink.textContent = "Continue to secure payment →";
        payLink.style.marginRight = "10px";
        $("checkoutEmpty").append(payLink, ordersLink, browseLink);
        window.location.assign(paymentUrl);
      } else {
        $("checkoutEmpty").append(ordersLink, browseLink);
      }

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
      if (signedInUser) {
        const addresses = signedInUser.user_metadata?.buyer_addresses || {};
        const preferred = addresses.home?.address ? "home" : addresses.work?.address ? "work" : "";
        if (!$("savedAddressChoice").value && preferred) $("savedAddressChoice").value = preferred;
        if ($("savedAddressChoice").value) applySavedAddress($("savedAddressChoice").value);
      }
      updateAuthView();
    });
    refreshSession();
  } else {
    $("checkoutAuth").classList.remove("hidden");
    $("checkoutSignIn").disabled = true;
    setOrderMessage("The marketplace connection is unavailable. Please try again later.", true);
  }

  window.addEventListener("noble:currencychange", renderOrder);
  renderOrder();
  restoreDeliveryDetails();
  updateDeliveryChoiceView();
  updateAuthView();
  setAuthMode("login");
  window.addEventListener("storage", (event) => {
    if (event.key === "noble_marketplace_cart_v1") renderOrder();
  });
})();