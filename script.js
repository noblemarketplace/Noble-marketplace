
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const normalizePromoterCode = value => String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11);
  const referralFromLink = (() => { const fromUrl = new URLSearchParams(window.location.search).get("ref"); if (fromUrl) localStorage.setItem("noble_promoter_ref", normalizePromoterCode(fromUrl)); return normalizePromoterCode(fromUrl || localStorage.getItem("noble_promoter_ref")); })();
  const getPromoterCode = inputId => normalizePromoterCode($(inputId)?.value || referralFromLink);
  async function validatePromoterCode(client, code) {
    if (!code) return;
    const { data, error } = await client.rpc("validate_noble_promoter_code", { p_referral_code: code });
    if (error) throw error;
    if (data !== true) throw new Error("That referral code is invalid or inactive. Check the code or leave the field blank.");
  }
  const url = window.NOBLE_SUPABASE_URL;
  const key = window.NOBLE_SUPABASE_PUBLISHABLE_KEY;

  let supabase = null;
  let authMode = "login";
  let selectedCategory = "";
  let currentUser = null;
  let productLoadVersion = 0;

  const authModal = $("authModal");
  const sellerModal = $("sellerModal");

  const isConfigured = () =>
    Boolean(
      window.NOBLE_SUPABASE_URL &&
      window.NOBLE_SUPABASE_PUBLISHABLE_KEY &&
      !window.NOBLE_SUPABASE_URL.includes("PASTE_") &&
      !window.NOBLE_SUPABASE_PUBLISHABLE_KEY.includes("PASTE_") &&
      window.supabase &&
      typeof window.supabase.createClient === "function"
    );

  function initializeSupabaseClient() {
    if (supabase) return true;
    const projectUrl = window.NOBLE_SUPABASE_URL || url;
    const publishableKey = window.NOBLE_SUPABASE_PUBLISHABLE_KEY || key;
    if (
      !projectUrl ||
      !publishableKey ||
      !window.supabase ||
      typeof window.supabase.createClient !== "function"
    ) return false;
    try {
      supabase = window.supabase.createClient(projectUrl, publishableKey);
      return true;
    } catch (error) {
      console.error("Noble Supabase client could not be initialized:", error);
      return false;
    }
  }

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

  // Compatibility entry points used by seller registration and seller shortcuts.
  window.NobleOpenSellerLogin = () => openAuth("login");
  window.NobleSellerShortcutTarget = null;

  function setAuthMode(nextMode) {
    authMode = nextMode;
    $("loginTab").classList.toggle("active", authMode === "login");
    $("signupTab").classList.toggle("active", authMode === "signup");
    $("nameLabel").classList.toggle("hidden", authMode === "login");
    $("phoneLabel").classList.toggle("hidden", authMode === "login");
    $("signupAddresses")?.classList.toggle("hidden", authMode === "login");
    $("buyerReferralLabel")?.classList.toggle("hidden", authMode === "login");
    if (authMode === "signup" && $("buyerReferralCode") && !$("buyerReferralCode").value) $("buyerReferralCode").value = referralFromLink;
    $("fullName").required = authMode === "signup";
    $("accountPhone").required = authMode === "signup";
    $("authTitle").textContent =
      authMode === "login" ? "Welcome back" : "Create your account";
    $("authSubmit").textContent =
      authMode === "login" ? "Sign in →" : "Create account →";
    $("password").autocomplete =
      authMode === "login" ? "current-password" : "new-password";
    setAuthMessage("");
  }

  function formatNaira(value) {
    if (window.NobleCurrency?.formatNgn) return window.NobleCurrency.formatNgn(value);
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0
    }).format(Number(value || 0));
  }

  function formatNairaBase(value) {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0
    }).format(Number(value || 0));
  }

  function makeProductCard(product, rating) {
    const card=document.createElement("article"); card.className="product-card product-link"; card.dataset.productId=product.id;
    const href="product.html?id="+encodeURIComponent(product.id);
    const photos=Array.isArray(product.image_urls)&&product.image_urls.length?product.image_urls:(product.image_url?[product.image_url]:[]);
    const photo=photos.find(item=>typeof item==="string"&&(item.startsWith("http://")||item.startsWith("https://")));
    const image=document.createElement("a"); image.className="product-image product-image-link"; image.href=href;
    if(photo){const img=document.createElement("img");img.src=photo;img.alt=product.title||"Product photo";img.loading="lazy";image.appendChild(img);}else image.textContent="✧";
    const info=document.createElement("div");info.className="product-info";
    const category=document.createElement("span");category.className="product-category";category.textContent=product.category||"Marketplace";
    const titleLink=document.createElement("a");titleLink.className="product-title-link";titleLink.href=href;
    const title=document.createElement("h3");title.textContent=product.title||"Untitled product";titleLink.appendChild(title);
    const detail=document.createElement("p");detail.textContent=product.condition==="new"?"Brand new":"Fairly used";
    const ratingLine=document.createElement("div");ratingLine.className="product-rating";
    if(rating&&rating.count){const stars=document.createElement("span");stars.className="rating-stars";stars.textContent="★".repeat(Math.round(rating.average))+"☆".repeat(5-Math.round(rating.average));const score=document.createElement("strong");score.textContent=rating.average.toFixed(1);const count=document.createElement("span");count.textContent="("+rating.count+")";ratingLine.append(stars,score,count);}else{ratingLine.textContent="No reviews yet";ratingLine.classList.add("no-rating");}
    const footer=document.createElement("div");footer.className="product-card-footer";const priceWrap=document.createElement("div");priceWrap.className="product-price-wrap";
    const price=document.createElement("strong");price.className="price";price.textContent=formatNaira(product.price_ngn);priceWrap.appendChild(price);
    const deal=product.listing_details||{};const compare=Number(deal.compare_at_price_ngn);const end=deal.deal_ends_at?Date.parse(deal.deal_ends_at):NaN;
    if(compare>Number(product.price_ngn)&&Number.isFinite(end)&&end>Date.now()){const old=document.createElement("del");old.className="compare-price";old.textContent=formatNaira(compare);const pct=document.createElement("span");pct.className="deal-percent";pct.textContent="-"+Math.round((compare-Number(product.price_ngn))/compare*100)+"%";priceWrap.append(old,pct);}
    const view=document.createElement("a");view.className="view-product";view.href=href;view.textContent="Details →";footer.append(priceWrap,view);
    const actions=document.createElement("div");actions.className="product-card-actions";
    if(product.category==="Cars & Trucks"||product.category==="Real Estate"){const link=document.createElement("a");link.className="quick-add-button";link.href=href;link.textContent="View listing";actions.appendChild(link);}
    else if(Number(product.stock)>0){const add=document.createElement("button");add.type="button";add.className="quick-add-button";add.dataset.quickAdd=product.id;add.textContent="＋ Add to cart";actions.appendChild(add);}
    info.append(category,titleLink,detail,ratingLine,footer,actions);card.append(image,info);return card;
  }
  async function loadProducts() {
    const loadVersion = ++productLoadVersion;
    const grid = $("productGrid");
    const status = $("productStatus");
    grid.replaceChildren();

    if (!supabase) {
      status.textContent =
        "Connect Supabase in config.js to display marketplace products.";
      return;
    }

    status.textContent = "Finding products…";
    let query = supabase
      .from("products")
      .select("id,title,description,category,condition,price_ngn,stock,image_url,image_urls,listing_details,created_at")
      .eq("status", "active");

    if (selectedCategory) {
      const legacyCategoryValues = {
        "Phones & Electronics": ["Phones & Electronics", "Phones", "Accessories"],
        "Computers & Accessories": ["Computers & Accessories", "Computers"],
        "Gaming & Entertainment": ["Gaming & Entertainment", "Gaming"]
      };
      const categoryValues = legacyCategoryValues[selectedCategory] || [selectedCategory];
      query = query.in("category", categoryValues);
    }

    const term = $("searchInput").value.trim();
    if (term) query = query.ilike("title", `%${term}%`);

    const condition = $("conditionFilter").value;
    if (condition) query = query.eq("condition", condition);

    const minPrice = Number($("minPriceFilter").value);
    const maxPrice = Number($("maxPriceFilter").value);
    if ($("minPriceFilter").value !== "" && Number.isFinite(minPrice) && minPrice >= 0) {
      query = query.gte("price_ngn", minPrice);
    }
    if ($("maxPriceFilter").value !== "" && Number.isFinite(maxPrice) && maxPrice >= 0) {
      query = query.lte("price_ngn", maxPrice);
    }

    const sort = $("sortFilter").value;
    if (sort === "price_low") query = query.order("price_ngn", { ascending: true });
    else if (sort === "price_high") query = query.order("price_ngn", { ascending: false });
    else if (sort === "name") query = query.order("title", { ascending: true });
    else query = query.order("created_at", { ascending: false });

    const { data, error } = await query.limit(60);
    if (loadVersion !== productLoadVersion) return;

    if (error) {
      status.textContent =
        "Products could not be loaded. Please check the Supabase connection and product viewing policies.";
      return;
    }

    const uniqueProducts = Array.from(
      new Map((data || []).filter(product => product?.id).map(product => [product.id, product])).values()
    );

    if (uniqueProducts.length === 0) {
      status.textContent =
        "No products match those filters. Try changing your search or clearing a filter.";
      return;
    }

    const ratingMap=new Map();
    const {data:reviewRows}=await supabase.from("reviews").select("product_id,rating").not("order_item_id","is",null).in("product_id",uniqueProducts.map(product=>product.id));
    if (loadVersion !== productLoadVersion) return;
    (reviewRows||[]).forEach(review=>{const value=Number(review.rating);if(value<1||value>5)return;const stats=ratingMap.get(review.product_id)||{total:0,count:0};stats.total+=value;stats.count+=1;ratingMap.set(review.product_id,stats);});
    window.NobleProductCache=new Map(uniqueProducts.map(product=>[product.id,{id:product.id,title:product.title,price_ngn:product.price_ngn,image:product.image_urls?.[0]||product.image_url,category:product.category,condition:product.condition,stock:product.stock}]));
    status.textContent=`Showing ${uniqueProducts.length} product${uniqueProducts.length===1?"":"s"}`;
    uniqueProducts.forEach(product=>{const stats=ratingMap.get(product.id);grid.appendChild(makeProductCard(product,stats?{average:stats.total/stats.count,count:stats.count}:null));});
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

    $("accountBtn").textContent = currentUser ? "My account" : "Sign in";
    $("sellerBtn").textContent =
      currentUser ? "Seller dashboard" : "Sell on Noble";

    const workspaceHint = document.querySelector(".vendor-workspace-heading p:not(.eyebrow)");
    const workspaceButton = $("sellerBannerBtn");
    if (workspaceHint) workspaceHint.textContent = currentUser
      ? "You are signed in. Open your seller workspace to manage products, orders and deliveries."
      : "Sign in to access products, orders and delivery management.";
    if (workspaceButton) workspaceButton.textContent = currentUser
      ? "Open seller workspace →" : "Sign in to Vendor Hub →";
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
        `${product.category} • Stock: ${product.stock} • ${formatNairaBase(product.price_ngn)}`;

      details.append(name, meta);

      const badge = document.createElement("span");
      badge.className =
        `status-pill status-${String(product.status || "pending").toLowerCase()}`;

      badge.textContent = product.status || "pending";

      item.append(details, badge);
      list.appendChild(item);
    });
  }

  async function loadSellerOrders(userId) {
    const list = $("sellerOrders");
    const status = $("sellerOrdersStatus");
    if (!list || !status) return;

    list.replaceChildren();
    status.textContent = "Loading your customer orders…";

    const { data, error } = await supabase
      .from("orders")
      .select("id,status,payment_status,created_at,delivery_full_name,delivery_phone,delivery_address,delivery_city,delivery_state,delivery_notes,order_items!inner(id,seller_id,quantity,unit_price_ngn,commission_percent,seller_net_ngn,products(title,category)),order_shipments(id,seller_id,delivery_method,courier_name,tracking_number,tracking_url,status,dispatch_notes,dispatched_at,delivered_at,dispatch_photo_path,delivery_photo_path)")
      .eq("order_items.seller_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      status.textContent =
        "We couldn't load your orders. Please refresh or contact Noble support.";
      return;
    }

    if (!data || data.length === 0) {
      status.textContent = "No customer orders for your products yet. New orders will appear here.";
      return;
    }

    status.textContent =
      `${data.length} customer order${data.length === 1 ? "" : "s"} found.`;

    data.forEach((order) => {
      const card = document.createElement("article");
      card.className = "seller-product-row";
      card.style.display = "block";
      card.style.padding = "14px";
      card.style.marginBottom = "12px";
      card.style.border = "1px solid rgba(255,255,255,.12)";
      card.style.borderRadius = "12px";

      const heading = document.createElement("strong");
      heading.textContent = "Order " + String(order.id).slice(0, 8).toUpperCase();
      card.appendChild(heading);

      const orderMeta = document.createElement("p");
      orderMeta.textContent =
        "Placed: " + new Date(order.created_at).toLocaleString("en-NG") +
        " • Order: " + String(order.status || "pending").replaceAll("_", " ") +
        " • Payment: " + String(order.payment_status || "pending").replaceAll("_", " ");
      card.appendChild(orderMeta);

      (order.order_items || []).forEach((item) => {
        if (item.seller_id !== userId) return;
        const product = Array.isArray(item.products) ? item.products[0] : item.products;
        const line = document.createElement("p");
        line.textContent =
          (product?.title || "Your product") +
          " • Qty: " + item.quantity +
          " • " + formatNairaBase(Number(item.unit_price_ngn || 0) * Number(item.quantity || 0));
        card.appendChild(line);
      });

      const buyer = document.createElement("p");
      buyer.textContent =
        "Deliver to: " + (order.delivery_full_name || "Customer") +
        " • " + (order.delivery_phone || "Phone not provided");
      card.appendChild(buyer);

      const address = document.createElement("p");
      address.textContent =
        "Address: " + [order.delivery_address, order.delivery_city, order.delivery_state]
          .filter(Boolean).join(", ");
      card.appendChild(address);

      if (order.delivery_notes) {
        const notes = document.createElement("p");
        notes.textContent = "Delivery notes: " + order.delivery_notes;
        card.appendChild(notes);
      }

      const paymentNotice = document.createElement("p");
      paymentNotice.className = "muted";
      paymentNotice.textContent =
        order.payment_status === "paid"
          ? "Payment confirmed by Noble Marketplace."
          : "Payment is not confirmed. Do not dispatch goods until Noble confirms payment.";
      card.appendChild(paymentNotice);

      const shipment = (order.order_shipments || []).find((entry) => entry.seller_id === userId);
      if (shipment) {
        const tracking = document.createElement("div");
        tracking.style.cssText = "margin-top:12px;padding:12px;border:1px solid rgba(255,255,255,.14);border-radius:10px";
        const title = document.createElement("strong");
        title.textContent = "Your delivery record";
        tracking.appendChild(title);
        const info = document.createElement("p");
        info.textContent = "Status: " + String(shipment.status || "processing").replaceAll("_", " ") +
          (shipment.courier_name ? " • Delivery provider: " + shipment.courier_name : "") +
          (shipment.tracking_number ? " • Tracking: " + shipment.tracking_number : "");
        tracking.appendChild(info);

        const appendEvidencePhotoControl = (kind, label, existingPath) => {
          const wrap = document.createElement("div");
          wrap.style.cssText = "display:grid;gap:7px;margin-top:12px;padding:10px;border:1px solid rgba(255,255,255,.1);border-radius:9px";
          const caption = document.createElement("strong");
          caption.textContent = label;
          wrap.appendChild(caption);
          if (existingPath) {
            const saved = document.createElement("p");
            saved.textContent = "Photo uploaded and saved to this shipment.";
            wrap.appendChild(saved);
            supabase.storage.from("noble-delivery-evidence").createSignedUrl(existingPath, 3600).then(({ data: signed }) => {
              if (!signed?.signedUrl) return;
              const preview = document.createElement("img");
              preview.src = signed.signedUrl;
              preview.alt = label;
              preview.loading = "lazy";
              preview.style.cssText = "width:100%;max-width:240px;max-height:190px;object-fit:contain;border-radius:8px";
              wrap.appendChild(preview);
            });
          } else {
            const hint = document.createElement("small");
            hint.textContent = kind === "dispatch"
              ? "Upload a clear photo of the packed item before dispatch."
              : "Upload a clear photo taken at the actual buyer handover. Do not photograph people without consent.";
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "image/jpeg,image/png,image/webp";
            input.setAttribute("aria-label", label);
            input.addEventListener("change", async () => {
              const file = input.files?.[0];
              if (!file) return;
              if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
                setSellerMessage("Choose a JPG, PNG or WebP image no larger than 5 MB.", true);
                input.value = "";
                return;
              }
              input.disabled = true;
              hint.textContent = "Uploading secure evidence photo…";
              const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
              const unique = (window.crypto?.randomUUID?.() || (Date.now() + "-" + Math.random().toString(36).slice(2)));
              const objectPath = order.id + "/" + shipment.id + "/" + kind + "/" + unique + "." + extension;
              const { error: uploadError } = await supabase.storage.from("noble-delivery-evidence").upload(objectPath, file, { contentType: file.type, upsert: false });
              if (uploadError) {
                input.disabled = false;
                hint.textContent = "Upload failed. Please try again.";
                setSellerMessage(uploadError.message || "Could not upload shipment evidence.", true);
                return;
              }
              const updateValues = {};
              updateValues[kind + "_photo_path"] = objectPath;
              updateValues[kind + "_photo_uploaded_at"] = new Date().toISOString();
              const { error: saveError } = await supabase.from("order_shipments").update(updateValues).eq("id", shipment.id).eq("seller_id", userId);
              if (saveError) {
                input.disabled = false;
                hint.textContent = "Photo uploaded, but the shipment record could not be updated. Contact Noble support.";
                setSellerMessage(saveError.message || "Could not save the shipment photo record.", true);
                return;
              }
              setSellerMessage(label + " saved securely.");
              await loadSellerOrders(userId);
            });
            wrap.append(hint, input);
          }
          tracking.appendChild(wrap);
        };

        const evidenceHeading = document.createElement("strong");
        evidenceHeading.textContent = "Photos for delivery verification";
        evidenceHeading.style.cssText = "display:block;margin-top:14px";
        const evidenceHelp = document.createElement("p");
        evidenceHelp.className = "muted";
        evidenceHelp.textContent = "Upload a clear photo of the packed product before dispatch, then a photo showing the product handover. These photos are stored securely with this order.";
        tracking.append(evidenceHeading, evidenceHelp);
        appendEvidencePhotoControl("dispatch", "Dispatch package photo", shipment.dispatch_photo_path);
        appendEvidencePhotoControl("delivery", "Proof-of-delivery photo", shipment.delivery_photo_path);

        if (shipment.dispatch_notes) {
          const dispatchNote = document.createElement("p");
          dispatchNote.textContent = "Dispatch note: " + shipment.dispatch_notes;
          tracking.appendChild(dispatchNote);
        }
        const deliveryRule = document.createElement("p");
        deliveryRule.className = "muted";
        deliveryRule.textContent = "You can update processing and dispatch progress here. Only Noble Marketplace or a verified courier update can confirm delivery.";
        tracking.appendChild(deliveryRule);

        if (shipment.tracking_url) {
          const trackingLink = document.createElement("a");
          trackingLink.href = shipment.tracking_url;
          trackingLink.target = "_blank";
          trackingLink.rel = "noopener noreferrer";
          trackingLink.textContent = "Open courier tracking";
          tracking.appendChild(trackingLink);
        }

        if (shipment.status !== "delivered") {
          const updateForm = document.createElement("form");
          updateForm.style.cssText = "display:grid;gap:8px;margin-top:12px";
          const statusLabel = document.createElement("label");
          statusLabel.textContent = "Update delivery progress";
          updateForm.appendChild(statusLabel);
          const statusSelect = document.createElement("select");
          [
            ["processing", "Processing"],
            ["shipped", "Shipped / dispatched"],
            ["out_for_delivery", "Out for delivery"],
            ["delivery_issue", "Delivery issue — contact Noble"]
          ].forEach(([value, label]) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            statusSelect.appendChild(option);
          });
          statusSelect.value = shipment.status || "processing";
          updateForm.appendChild(statusSelect);

          const courierInput = document.createElement("input");
          courierInput.placeholder = "Courier / delivery company";
          courierInput.maxLength = 100;
          courierInput.value = shipment.courier_name || "";
          updateForm.appendChild(courierInput);

          const numberInput = document.createElement("input");
          numberInput.placeholder = "Tracking number";
          numberInput.maxLength = 120;
          numberInput.value = shipment.tracking_number || "";
          updateForm.appendChild(numberInput);

          const urlInput = document.createElement("input");
          urlInput.type = "url";
          urlInput.placeholder = "Tracking link (https://...)";
          urlInput.value = shipment.tracking_url || "";
          updateForm.appendChild(urlInput);

          const dispatchNotesInput = document.createElement("input");
          dispatchNotesInput.placeholder = "Dispatch note for the buyer (optional)";
          dispatchNotesInput.maxLength = 500;
          dispatchNotesInput.value = shipment.dispatch_notes || "";
          updateForm.appendChild(dispatchNotesInput);

          const saveUpdate = document.createElement("button");
          saveUpdate.type = "submit";
          saveUpdate.textContent = "Update shipment";
          updateForm.appendChild(saveUpdate);

          updateForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (urlInput.value.trim() && !/^https?:\/\//i.test(urlInput.value.trim())) {
              setSellerMessage("Tracking links must start with http:// or https://.", true);
              return;
            }
            if (statusSelect.value === "shipped" && !shipment.dispatch_photo_path) {
              setSellerMessage("Upload the dispatch package photo before marking this order as shipped.", true);
              return;
            }
            saveUpdate.disabled = true;
            saveUpdate.textContent = "Updating…";
            const updateValues = {
              status: statusSelect.value,
              courier_name: courierInput.value.trim() || null,
              tracking_number: numberInput.value.trim() || null,
              tracking_url: urlInput.value.trim() || null,
              dispatch_notes: dispatchNotesInput.value.trim() || null,
              updated_at: new Date().toISOString()
            };
            if (statusSelect.value === "shipped" && !shipment.dispatched_at) {
              updateValues.dispatched_at = new Date().toISOString();
            }
            const { error: updateError } = await supabase
              .from("order_shipments")
              .update(updateValues)
              .eq("id", shipment.id)
              .eq("seller_id", userId);
            if (updateError) {
              saveUpdate.disabled = false;
              saveUpdate.textContent = "Update shipment";
              setSellerMessage(updateError.message || "We couldn't update this shipment.", true);
              return;
            }
            setSellerMessage("Shipment progress updated. The buyer can see the latest status.");
            await loadSellerOrders(userId);
          });
          tracking.appendChild(updateForm);
        } else {
          const locked = document.createElement("p");
          locked.textContent = "This shipment has been marked delivered. Contact Noble support if a correction is needed.";
          tracking.appendChild(locked);
        }
        card.appendChild(tracking);
      } else if (order.payment_status === "paid" && order.status !== "cancelled") {
        const form = document.createElement("form");
        form.style.cssText = "display:grid;gap:8px;margin-top:14px;padding:12px;border:1px solid rgba(25,189,117,.35);border-radius:10px";
        const heading = document.createElement("strong");
        heading.textContent = "Set up a manual shipment";
        const explanation = document.createElement("p");
        explanation.textContent = "This creates a courier-independent delivery record. You can add a delivery company and tracking details now; Noble can connect a courier service to this same record later. Sellers cannot mark an order delivered.";
        form.appendChild(explanation);
        form.appendChild(heading);
        const method = document.createElement("select");
        method.required = true;
        method.innerHTML = '<option value="seller_arranged">I arranged delivery</option><option value="noble_arranged">Noble arranged delivery</option>';
        form.appendChild(method);
        const courier = document.createElement("input");
        courier.placeholder = "Delivery company / courier (optional)";
        courier.maxLength = 100;
        form.appendChild(courier);
        const trackingNumber = document.createElement("input");
        trackingNumber.placeholder = "Tracking number (if available)";
        trackingNumber.maxLength = 120;
        form.appendChild(trackingNumber);
        const trackingUrl = document.createElement("input");
        trackingUrl.placeholder = "Tracking website link (optional, https://...)";
        trackingUrl.type = "url";
        form.appendChild(trackingUrl);
        const dispatchNotes = document.createElement("input");
        dispatchNotes.placeholder = "Dispatch note for the buyer (optional)";
        dispatchNotes.maxLength = 500;
        form.appendChild(dispatchNotes);
        const submit = document.createElement("button");
        submit.type = "submit";
        submit.textContent = "Save delivery details";
        form.appendChild(submit);
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          submit.disabled = true;
          submit.textContent = "Saving…";
          const { error: saveError } = await supabase.from("order_shipments").insert({
            order_id: order.id,
            seller_id: userId,
            delivery_method: method.value,
            courier_name: courier.value.trim() || null,
            tracking_number: trackingNumber.value.trim() || null,
            tracking_url: trackingUrl.value.trim() || null,
            dispatch_notes: dispatchNotes.value.trim() || null,
            status: "processing"
          });
          if (saveError) {
            submit.disabled = false;
            submit.textContent = "Save delivery details";
            setSellerMessage(saveError.message || "We couldn't save the delivery details.", true);
            return;
          }
          setSellerMessage("Delivery details saved. The buyer can now see this shipment in My Orders.");
          await loadSellerOrders(userId);
        });
        card.appendChild(form);
      }

      list.appendChild(card);
    });
  }

  async function loadSellerInsights(userId) {
    const money = value => new Intl.NumberFormat("en-NG", {
      style: "currency", currency: "NGN", maximumFractionDigits: 0
    }).format(Number(value || 0));
    const revenueNode = $("sellerMetricRevenue");
    const ordersNode = $("sellerMetricOrders");
    const productsNode = $("sellerMetricProducts");
    const pendingNode = $("sellerMetricPending");
    const chart = $("sellerSalesChart");
    if (!chart) return;

    const [productsResult, ordersResult] = await Promise.all([
      supabase.from("products")
        .select("id,status")
        .eq("seller_id", userId)
        .limit(500),
      supabase.from("orders")
        .select("id,payment_status,created_at,order_items!inner(seller_id,quantity,unit_price_ngn)")
        .eq("order_items.seller_id", userId)
        .order("created_at", { ascending: false })
        .limit(500)
    ]);

    if (productsResult.error || ordersResult.error) {
      [revenueNode,ordersNode,productsNode,pendingNode].forEach(node => {
        if (node) node.textContent = "—";
      });
      chart.textContent = "Sales insights are unavailable right now. Please refresh later.";
      return;
    }

    const products = productsResult.data || [];
    const orders = ordersResult.data || [];
    const paid = orders.filter(order => String(order.payment_status || "").toLowerCase() === "paid");
    const gross = order => (order.order_items || []).reduce((sum,item) =>
      sum + Number(item.unit_price_ngn || 0) * Number(item.quantity || 0), 0);
    const totalRevenue = paid.reduce((sum,order) => sum + gross(order), 0);
    const pending = products.filter(product =>
      ["pending","pending_review","under_review","submitted"].includes(String(product.status || "").toLowerCase())
    ).length;

    revenueNode.textContent = money(totalRevenue);
    ordersNode.textContent = String(orders.length);
    productsNode.textContent = String(products.length);
    pendingNode.textContent = String(pending);
    $("sellerSalesChartTotal").textContent = money(totalRevenue);

    const now = new Date();
    const months = [];
    for (let offset = 5; offset >= 0; offset--) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      months.push({
        key: date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2,"0"),
        label: date.toLocaleDateString("en-NG",{month:"short"})
      });
    }
    const values = months.map(month => paid.reduce((sum,order) => {
      const date = new Date(order.created_at);
      const key = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2,"0");
      return sum + (key === month.key ? gross(order) : 0);
    },0));
    const max = Math.max(...values,1);
    chart.replaceChildren();
    months.forEach((month,index) => {
      const column = document.createElement("div");
      column.className = "seller-sales-column";
      const value = document.createElement("strong");
      value.textContent = values[index] ? money(values[index]) : "₦0";
      const bar = document.createElement("span");
      bar.className = "seller-sales-bar";
      bar.style.height = Math.max(4,(values[index] / max) * 100) + "%";
      bar.setAttribute("aria-label",month.label + ": " + money(values[index]));
      const label = document.createElement("small");
      label.textContent = month.label;
      column.append(value,bar,label);
      chart.append(column);
    });
  }

  async function openSellerDashboard() {
    // Always start the seller workspace with its mobile navigation closed.
    document.body.classList.remove("seller-menu-open");
    document.getElementById("sellerMenuToggle")?.setAttribute("aria-expanded","false");

    sellerModal.classList.remove("hidden");
    authModal.classList.add("hidden");

    showSellerView("message");

    $("sellerAccessMessage").textContent =
      "Checking your seller account…";

    setSellerMessage("");

    if (!initializeSupabaseClient()) {
      openAuth("login");
      setAuthMessage(
        "The sign-in service could not start. Please refresh this page and try again. If the problem continues, contact Noble support.",
        true
      );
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
    $("sellerWorkspaceName").textContent = user.user_metadata?.full_name || user.email || "Seller account";

    const { data: sellerApplication } = await supabase
      .from("seller_applications")
      .select("full_name,business_name,phone,status")
      .eq("user_id", user.id)
      .maybeSingle();
    if (sellerApplication) {
      $("sellerWorkspaceName").textContent = sellerApplication.full_name || sellerApplication.business_name || $("sellerWorkspaceName").textContent;
      $("sellerSettingsLegalName").textContent = sellerApplication.full_name || "Not provided";
      $("sellerSettingsBusinessName").textContent = sellerApplication.business_name || "Not provided";
      $("sellerSettingsStatus").textContent = sellerApplication.status || "Pending";
      $("sellerSettingsPhone").textContent = sellerApplication.phone || "Not provided";
    }

    // Seller profile creation/approval can briefly lag behind Auth sign-in.
    // Keep the workspace in its "Checking" state and retry before showing a rejection.
    let profile = null;
    let profileError = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const result = await supabase
        .from("profiles")
        .select("role,seller_status")
        .eq("id", user.id)
        .maybeSingle();
      profile = result.data;
      profileError = result.error;
      if (!profileError && profile?.role === "seller" && profile.seller_status === "approved") {
        break;
      }
      if (attempt < 3) {
        await new Promise((resolve) => window.setTimeout(resolve, 700));
      }
    }

    if (profileError) {
      $("sellerAccessMessage").textContent =
        "We couldn't verify your seller approval after several attempts. Please refresh or contact Noble support. Product uploads remain disabled until verification succeeds.";
      return;
    }

    if (!profile || profile.role !== "seller" || profile.seller_status !== "approved") {
      $("sellerAccessMessage").textContent =
        "Your account is not currently marked as an approved seller. Product uploads are only available after an administrator approves your seller profile.";
      return;
    }

    const sellerTopbar = document.querySelector(".seller-topbar");
    if (sellerTopbar) sellerTopbar.style.display = "";

    showSellerView("dashboard");

    // Ensure the current seller terms acceptance panel is checked whenever the dashboard opens.
    // This prevents the product form from asking sellers to accept terms without showing the control.
    window.NobleLoadSellerSettlement?.();

    setSellerMessage(
      "Your seller account is approved. New products are submitted for review before appearing in the public shop."
    );

    await Promise.all([
      loadSellerProducts(user.id),
      loadSellerOrders(user.id),
      loadSellerInsights(user.id)
    ]);

    const shortcut = window.NobleSellerShortcutTarget;
    window.NobleSellerShortcutTarget = null;
    const targetId = shortcut === "products" ? "productForm"
      : shortcut === "orders" || shortcut === "delivery" ? "sellerOrdersHeading" : null;
    if (targetId) window.setTimeout(() => $(targetId)?.scrollIntoView({behavior:"smooth",block:"start"}), 100);
  }
  window.NobleOpenSellerWorkspace = openSellerDashboard;

  let productSubmissionInProgress = false;

  async function submitProduct(event) {
    event.preventDefault();
    if (productSubmissionInProgress) {
      setSellerMessage("Your listing is already being submitted. Please wait for the result.");
      return;
    }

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
    const isVehicle = category === "Cars & Trucks";
    const isProperty = category === "Real Estate";
    const stock = isVehicle || isProperty ? 1 : Number($("productStock").value);
    const listingDetails = isVehicle ? {
      listing_type: "vehicle", vehicle_type: $("vehicleType").value,
      make: $("vehicleMake").value.trim(), model: $("vehicleModel").value.trim(),
      year: $("vehicleYear").value ? Number($("vehicleYear").value) : null,
      mileage_km: $("vehicleMileage").value ? Number($("vehicleMileage").value) : null,
      location_country: $("vehicleLocationCountry").value.trim(), city: $("vehicleCity").value.trim(),
      origin_country: $("vehicleOriginCountry").value.trim(),
      destination_country: $("vehicleDestinationCountry").value,
      import_status: $("vehicleImportStatus").value
    } : isProperty ? {
      listing_type: "property", transaction_type: $("propertyListingType").value,
      property_type: $("propertyType").value, country: $("propertyCountry").value.trim(),
      state: $("propertyState").value.trim(), city: $("propertyCity").value.trim(),
      area: $("propertyArea").value.trim(),
      bedrooms: $("propertyBedrooms").value ? Number($("propertyBedrooms").value) : null,
      bathrooms: $("propertyBathrooms").value ? Number($("propertyBathrooms").value) : null,
      size: $("propertySize").value ? Number($("propertySize").value) : null,
      size_unit: $("propertySizeUnit").value,
      rent_period: $("propertyListingType").value === "for_rent" ? $("propertyRentPeriod").value : null
    } : {};

    const comparePrice=Number($("productComparePrice")?.value||0),dealEndValue=$("productDealEnds")?.value||"";
    if(!isVehicle&&!isProperty&&comparePrice>0){listingDetails.compare_at_price_ngn=comparePrice;listingDetails.deal_ends_at=dealEndValue?new Date(dealEndValue).toISOString():null;}

    const files = Array.from($("productImage").files || []);

    if (
      !title ||
      !category ||
      !condition ||
      !Number.isInteger(price) ||
      price < 1 ||
      !Number.isInteger(stock) ||
      stock < 1 ||
      (isVehicle && (!$("vehicleType").value || !$("vehicleMake").value.trim() || !$("vehicleModel").value.trim() || !$("vehicleYear").value || !$("vehicleLocationCountry").value.trim() || !$("vehicleOriginCountry").value.trim() || !$("vehicleImportStatus").value)) ||
      (isProperty && (!$("propertyListingType").value || !$("propertyType").value || !$("propertyCountry").value.trim() || !$("propertyState").value.trim() || !$("propertyCity").value.trim())) ||
      files.length < 1 ||
      (!isVehicle && !isProperty && comparePrice > 0 && (comparePrice <= price || !dealEndValue || !Number.isFinite(Date.parse(dealEndValue)) || Date.parse(dealEndValue) <= Date.now()))
    ) {
      setSellerMessage(
        "Please complete all fields and choose at least one product photo. A deal price must be below the regular price and have a future end date.",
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
    productSubmissionInProgress = true;
    let submissionStage = "checking seller permissions";
    let currentPhotoName = "";
    const form = $("productForm");
    const formControls = Array.from(form.querySelectorAll("input, textarea, select, button"));
    const previousDisabledStates = formControls.map(control => control.disabled);
    formControls.forEach(control => { control.disabled = true; });
    submitButton.disabled = true;
    const preventLeave = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventLeave);
    const sellerModal = $("sellerModal");
    const guardSellerExit = (event) => {
      if (!productSubmissionInProgress) return;
      const exitControl = event.target.closest(".seller-exit-button, .close-btn, [data-close]");
      if (exitControl) {
        event.preventDefault();
        event.stopPropagation();
        setSellerMessage("Please wait. Your listing is still being submitted.");
      }
    };
    sellerModal?.addEventListener("click", guardSellerExit, true);
    submitButton.textContent = "Uploading product…";

    setSellerMessage(
      `Uploading ${files.length} photo${files.length === 1 ? "" : "s"} and submitting your product…`
    );

    const uploadedPaths = [];
    let listingSaved = false;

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

      // Require the seller to accept the current settlement terms before
      // uploading product photos or submitting a listing.
      const { data: feeAgreement, error: feeAgreementError } = await supabase
        .from("seller_fee_agreements")
        .select("user_id")
        .eq("user_id", user.id)
        .eq("terms_version", "2026-12-04-v2")
        .maybeSingle();

      if (feeAgreementError) {
        throw new Error("We couldn't verify your seller settlement agreement. Please try again.");
      }
      if (!feeAgreement) {
        throw new Error("Please open Earnings & Settlements, read the Seller Commission & Settlement Terms, tick the confirmation box and accept them before submitting a product.");
      }

      const imageUrls = [];

      for (const file of files) {
        currentPhotoName = file.name;
        submissionStage = "uploading photo";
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

      submissionStage = "saving listing details";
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
          listing_details: listingDetails,
          status: "pending"
        });

      if (insertError) {
        await supabase.storage
          .from("product-images")
          .remove(uploadedPaths);

        uploadedPaths.length = 0;
        throw insertError;
      }

      listingSaved = true;
      submissionStage = "refreshing seller listings";
      $("productForm").reset();

      setSellerMessage(
        "Product submitted successfully. It is pending review and will appear in the shop after approval."
      );

      showToast("Product submitted for review.");

      await loadSellerProducts(user.id);
      await loadProducts();

    } catch (error) {
      if (!listingSaved && uploadedPaths.length) {
        await supabase.storage
          .from("product-images")
          .remove(uploadedPaths);
      }

      const detail = error?.message ? String(error.message) : "No further error details were returned.";
      if (listingSaved) {
        setSellerMessage("Your product was saved successfully and is pending review. The seller list could not refresh; please refresh this page to see it. " + detail);
      } else {
        setSellerMessage(
          `Listing was not submitted while ${submissionStage}${currentPhotoName ? " (" + currentPhotoName + ")" : ""}. Your entered details have been kept. ${detail}`,
          true
        );
      }

    } finally {
      productSubmissionInProgress = false;
      window.removeEventListener("beforeunload", preventLeave);
      sellerModal?.removeEventListener("click", guardSellerExit, true);
      formControls.forEach((control, index) => { control.disabled = previousDisabledStates[index]; });
      submitButton.disabled = false;
      submitButton.textContent = "Submit product for review →";
    }
  }

  function updateListingFields() {
    const category = $("productCategory").value;
    const vehicle = category === "Cars & Trucks";
    const property = category === "Real Estate";
    $("vehicleFields").classList.toggle("hidden", !vehicle);
    $("propertyFields").classList.toggle("hidden", !property);
    $("productStockField").classList.toggle("hidden", vehicle || property);
    $("productStock").required = !vehicle && !property;
    $("vehicleType").required = vehicle;
    $("vehicleMake").required = vehicle;
    $("vehicleModel").required = vehicle;
    $("vehicleYear").required = vehicle;
    $("vehicleLocationCountry").required = vehicle;
    $("vehicleOriginCountry").required = vehicle;
    $("vehicleImportStatus").required = vehicle;
    $("propertyListingType").required = property;
    $("propertyType").required = property;
    $("propertyCountry").required = property;
    $("propertyState").required = property;
    $("propertyCity").required = property;
    $("rentPeriodField").classList.toggle("hidden", $("propertyListingType").value !== "for_rent" || !property);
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

    const { data, error } = await supabase.auth.getSession();
    if (error) {
      showToast("We couldn't check your sign-in status. Please try again.");
      return;
    }

    if (data.session?.user) {
      await openAccountProfile(data.session.user);
      return;
    }

    openAuth("login");
  });

  $("refreshSellerOrders")?.addEventListener("click", async () => {
    if (currentUser?.id) await loadSellerOrders(currentUser.id);
  });

  // Seller management lives on the separate Noble Vendor Hub.
  // Keep the existing dashboard workflow active only on the Vendor Hub page.
  if (document.body.classList.contains("vendor-hub-page")) {
    $("sellerBtn").addEventListener("click", openSellerDashboard);
    $("sellerBannerBtn").addEventListener("click", openSellerDashboard);
  }

  document.querySelectorAll("[data-close]").forEach((button) => {
    button.addEventListener("click", () => {
      authModal.classList.add("hidden");
      sellerModal.classList.add("hidden");
      $("accountModal")?.classList.add("hidden");
      document.body.classList.remove("seller-menu-open");
      // Closing a dialog only hides it; it never signs the user out.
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

  $("productGrid")?.addEventListener("click",event=>{const button=event.target.closest("[data-quick-add]");if(!button)return;event.preventDefault();event.stopPropagation();const product=window.NobleProductCache?.get(button.dataset.quickAdd);if(!product||!window.NobleCart?.add){showToast("Please open the product page to add this item.");return;}showToast(window.NobleCart.add(product).message);});
  ["searchInput", "conditionFilter", "minPriceFilter", "maxPriceFilter", "sortFilter"].forEach((id) => {
    $(id).addEventListener(id === "searchInput" ? "input" : "change", loadProducts);
  });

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


  async function nobleReverseGeocode(latitude,longitude){
    const response=await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat="+encodeURIComponent(latitude)+"&lon="+encodeURIComponent(longitude)+"&zoom=18&addressdetails=1",{headers:{"Accept":"application/json"}});
    if(!response.ok)throw new Error("Address lookup is unavailable. Please enter your address manually.");
    const result=await response.json(),a=result.address||{};
    const city=a.city||a.town||a.village||a.municipality||a.county||"",state=a.state||a.region||"";
    const street=[a.house_number,a.road||a.pedestrian||a.residential].filter(Boolean).join(" ");
    const area=[a.suburb||a.neighbourhood||a.quarter,a.city_district].filter(Boolean).join(", ");
    return {address:[street,area].filter(Boolean).join(", ")||result.display_name||"",city,state};
  }
  function nobleLocateAndFill(type,prefix,status){
    if(!navigator.geolocation){status.textContent="Location is not supported. Please enter the address manually.";return;}
    status.textContent="Requesting your location permission…";
    navigator.geolocation.getCurrentPosition(async position=>{
      status.textContent="Finding the address…";
      try{const p=await nobleReverseGeocode(position.coords.latitude,position.coords.longitude),cap=type[0].toUpperCase()+type.slice(1);$(prefix+cap+"Address").value=p.address;$(prefix+cap+"City").value=p.city;$(prefix+cap+"State").value=p.state;status.textContent="Location filled in. Please check it and add a landmark if needed.";}
      catch(e){status.textContent=e.message||"Could not find the address. Enter it manually.";}
    },e=>{status.textContent=e.code===1?"Location permission was denied. Allow location access in browser settings or enter it manually.":"Could not detect your location. Please enter it manually.";},{enableHighAccuracy:true,timeout:15000,maximumAge:60000});
  }
  document.querySelectorAll("[data-geolocate]").forEach(b=>b.addEventListener("click",()=>nobleLocateAndFill(b.dataset.geolocate,"account",$("accountProfileMessage"))));

  async function openAccountProfile(userOverride) {
    if (!supabase) { openAuth("login"); return; }
    const user = userOverride || (await supabase.auth.getUser()).data.user;
    if (!user) { openAuth("login"); return; }
    currentUser = user;
    const metadata = user.user_metadata || {};
    $("accountDisplayName").textContent = metadata.full_name || "Marketplace buyer";
    $("accountProfileName").value = metadata.full_name || "";
    $("accountProfilePhone").value = metadata.phone || "";
    $("accountProfileEmail").value = user.email || "";
    const savedAddresses = metadata.buyer_addresses || {};
    ["home","work"].forEach(type => { const a=savedAddresses[type]||{}; const cap=type[0].toUpperCase()+type.slice(1); $("account"+cap+"Address").value=a.address||""; $("account"+cap+"City").value=a.city||""; $("account"+cap+"State").value=a.state||""; $("account"+cap+"Notes").value=a.notes||""; });
    $("accountMemberSince").textContent = user.created_at
      ? "Member since " + new Date(user.created_at).toLocaleDateString("en-NG", {day:"numeric",month:"long",year:"numeric"})
      : "Noble Marketplace member";
    $("accountProfileMessage").textContent = "";
    $("accountEmailMessage").textContent = "";
    $("accountModal").classList.remove("hidden");
    authModal.classList.add("hidden");
    sellerModal.classList.add("hidden");
  }

  if ($("accountProfileForm")) $("accountProfileForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!currentUser || !supabase) { $("accountProfileMessage").textContent = "Please sign in again."; return; }
    const fullName = $("accountProfileName").value.trim();
    const phone = $("accountProfilePhone").value.trim();
    const digits = phone.replace(/[\s()+-]/g, "");
    if (!fullName) { $("accountProfileMessage").textContent = "Enter your full name."; return; }
    if (!/^(?:0\d{10}|234\d{10})$/.test(digits)) { $("accountProfileMessage").textContent = "Enter a valid Nigerian phone number, for example 08012345678."; return; }
    const button = $("accountProfileSave"); button.disabled = true; button.textContent = "Saving…";
    try {
      const buyerAddresses = {home:{address:$("accountHomeAddress").value.trim(),city:$("accountHomeCity").value.trim(),state:$("accountHomeState").value.trim(),notes:$("accountHomeNotes").value.trim()},work:{address:$("accountWorkAddress").value.trim(),city:$("accountWorkCity").value.trim(),state:$("accountWorkState").value.trim(),notes:$("accountWorkNotes").value.trim()}};
      const { data, error } = await supabase.auth.updateUser({ data: { full_name: fullName, phone: digits, buyer_addresses: buyerAddresses } });
      if (error) throw error;
      currentUser = data.user || currentUser;
      $("accountDisplayName").textContent = fullName;
      $("accountProfilePhone").value = digits;
      $("accountProfileMessage").textContent = "Your personal details and saved delivery addresses have been saved.";
      await updateAccountButton({user: currentUser});
    } catch (error) {
      $("accountProfileMessage").textContent = error.message || "Could not save your details. Please try again.";
    } finally { button.disabled = false; button.textContent = "Save personal details"; }
  });

  if ($("accountEmailForm")) $("accountEmailForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!currentUser || !supabase) { $("accountEmailMessage").textContent = "Please sign in again."; return; }
    const email = $("accountProfileEmail").value.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $("accountEmailMessage").textContent = "Enter a valid email address."; return; }
    if (email.toLowerCase() === String(currentUser.email || "").toLowerCase()) { $("accountEmailMessage").textContent = "This is already your account email."; return; }
    const button = $("accountEmailSave"); button.disabled = true; button.textContent = "Requesting change…";
    try {
      const { error } = await supabase.auth.updateUser({ email });
      if (error) throw error;
      $("accountEmailMessage").textContent = "Confirmation requested. Check the new email inbox and follow the verification link. Your current email stays active until confirmation.";
    } catch (error) {
      $("accountEmailMessage").textContent = error.message || "Could not update your email. Please try again.";
    } finally { button.disabled = false; button.textContent = "Update email address"; }
  });

  if ($("accountSignOut")) $("accountSignOut").addEventListener("click", async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) { $("accountEmailMessage").textContent = error.message || "Could not sign out."; return; }
    currentUser = null;
    $("accountModal").classList.add("hidden");
    await updateAccountButton(null);
    showToast("You have signed out.");
  });

  if ($("marketTogglePassword")) $("marketTogglePassword").addEventListener("click", () => {
    const field = $("password");
    const reveal = field.type === "password";
    field.type = reveal ? "text" : "password";
    $("marketTogglePassword").setAttribute("aria-label", reveal ? "Hide password" : "Show password");
    $("marketTogglePassword").setAttribute("aria-pressed", String(reveal));
    $("marketTogglePassword").textContent = reveal ? "◎" : "◉";
  });

  $("authForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!initializeSupabaseClient()) {
      setAuthMessage(
        "The sign-in service could not start. Please refresh this page and try again.",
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
        const phone = $("accountPhone").value.trim();
        const promoterCode = getPromoterCode("buyerReferralCode");
                const digits = phone.replace(/[\s()+-]/g, "");

        if (!fullName) throw new Error("Please enter your full name.");
                if (!/^(?:0\d{10}|234\d{10})$/.test(digits)) {
          throw new Error("Enter a valid Nigerian phone number, for example 08012345678.");
        }

        await validatePromoterCode(supabase, promoterCode);
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {full_name:fullName,phone:digits,promoter_code:promoterCode || null,buyer_addresses:{home:{address:$("signupHomeAddress").value.trim(),city:$("signupHomeCity").value.trim(),state:$("signupHomeState").value.trim(),notes:""},work:{address:$("signupWorkAddress").value.trim(),city:$("signupWorkCity").value.trim(),state:$("signupWorkState").value.trim(),notes:""}}}
          }
        });

        if (error) throw error;
        localStorage.removeItem("noble_promoter_ref");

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
        if (document.body.classList.contains("vendor-hub-page")) {
          await openSellerDashboard();
          window.NobleLoadSellerSettlement?.();
        }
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

  $("productCategory").addEventListener("change", updateListingFields);
  $("propertyListingType").addEventListener("change", updateListingFields);
  updateListingFields();
  // Direct click handling prevents an unintended native form navigation on mobile Safari.
  $("productSubmit").addEventListener("click", () => submitProduct({ preventDefault() {} }));
  $("productForm").addEventListener("submit", submitProduct);

  if (initializeSupabaseClient()) {
    supabase.auth.onAuthStateChange((_event, session) => {
      currentUser = session?.user || null;
      updateAccountButton(session || null);
    });

  } else {
    $("productStatus").textContent =
      "Your storefront is ready. Add your Supabase Project URL and Publishable key in config.js to connect accounts and products.";
  }

  updateAccountButton().then(async () => {
    if (document.body.classList.contains("vendor-hub-page") && currentUser) {
      await openSellerDashboard();
      window.NobleLoadSellerSettlement?.();
    }
  });

  window.NobleSignOutSeller = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      showToast(error.message || "Could not sign out. Please try again.");
      return;
    }
    currentUser = null;
    sellerModal.classList.add("hidden");
    authModal.classList.add("hidden");
    document.body.classList.remove("seller-menu-open");
    await updateAccountButton(null);
    showToast("You have signed out.");
  };

  document.querySelectorAll("[data-seller-shortcut]").forEach(card => {
    card.addEventListener("click", async () => {
      window.NobleSellerShortcutTarget = card.dataset.sellerShortcut;
      await openSellerDashboard();
    });
  });

  window.addEventListener("noble:currencychange", loadProducts);
  loadProducts();
})();
