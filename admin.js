
(() => {
  "use strict";

  const SUPABASE_URL = window.NOBLE_SUPABASE_URL;
  const SUPABASE_KEY = window.NOBLE_SUPABASE_PUBLISHABLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_KEY || !window.supabase) {
    document.getElementById("accessMessage").textContent =
      "Supabase configuration is missing. Check config.js.";
    return;
  }

  const db = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_KEY
  );

  const $ = (id) => document.getElementById(id);

  let currentSection = "overview";
  let cachedSellers = [];
  let cachedProducts = [];
  let cachedOrders = [];
  let cachedPayouts = [];
  let cachedReviews = [];
  let cachedCommissions = [];

  const escapeHTML = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);

  const money = (amount) =>
    "₦" + Number(amount || 0).toLocaleString("en-NG");

  function message(text, isError = false) {
    const element = $("adminMessage");
    element.hidden = false;
    element.textContent = text;
    element.style.borderLeft = isError
      ? "4px solid #ef7777"
      : "4px solid #c6ff4d";
  }

  function clearMessage() {
    $("adminMessage").hidden = true;
  }

  function table(headers, rows) {
    if (!rows.length) {
      return '<p class="admin-empty">No records found.</p>';
    }

    return `
      <table class="admin-table">
        <thead>
          <tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr>
        </thead>
        <tbody>${rows.join("")}</tbody>
      </table>
    `;
  }

  function status(value) {
    return `<span class="admin-status">${escapeHTML(value)}</span>`;
  }

  async function callAdminFunction(name, args) {
    const { data, error } = await db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async function requireAdmin() {
    const { data: sessionData, error: sessionError } =
      await db.auth.getSession();

    if (sessionError) throw sessionError;

    const user = sessionData.session?.user;

    if (!user) {
      $("accessMessage").textContent =
        "Please sign in to your Noble Marketplace administrator account.";
      return false;
    }

    const { data: adminRecord, error } = await db
      .from("noble_admins")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      $("accessMessage").textContent =
        "Unable to verify administrator access. Please try again.";
      throw error;
    }

    if (!adminRecord) {
      $("accessMessage").textContent =
        "Access denied. This account is not a registered administrator.";
      return false;
    }

    $("adminUserName").textContent =
      user.user_metadata?.full_name ||
      user.email ||
      "Administrator";

    $("adminAccessState").hidden = true;
    $("adminApp").hidden = false;

    return true;
  }

  async function loadOverview() {
    const [
      productsResult,
      ordersResult,
      sellersResult,
      salesResult,
      recentResult,
      pendingResult
    ] = await Promise.all([
      db.from("products").select("id", { count: "exact", head: true }),
      db.from("orders").select("id", { count: "exact", head: true }),
      db.from("seller_applications").select("id", { count: "exact", head: true }),
      db.from("orders").select("total_ngn").in("payment_status", ["paid"]),
      db.from("orders")
        .select("id,buyer_id,total_ngn,status,payment_status,created_at")
        .order("created_at", { ascending: false })
        .limit(8),
      db.from("seller_applications")
        .select("id,full_name,business_name,phone,status,created_at")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(8)
    ]);

    for (const result of [
      productsResult, ordersResult, sellersResult,
      salesResult, recentResult, pendingResult
    ]) {
      if (result.error) throw result.error;
    }

    $("statProducts").textContent = productsResult.count ?? 0;
    $("statOrders").textContent = ordersResult.count ?? 0;
    $("statSellers").textContent = sellersResult.count ?? 0;

    const totalSales = (salesResult.data || [])
      .reduce((sum, order) => sum + Number(order.total_ngn || 0), 0);

    $("statSales").textContent = money(totalSales);

    $("recentOrders").innerHTML = table(
      ["Order ID", "Total", "Status", "Payment"],
      (recentResult.data || []).map(order => `
        <tr>
          <td>${escapeHTML(order.id.slice(0, 8))}</td>
          <td>${money(order.total_ngn)}</td>
          <td>${status(order.status)}</td>
          <td>${status(order.payment_status)}</td>
        </tr>
      `)
    );

    $("pendingSellers").innerHTML = table(
      ["Applicant", "Business", "Phone", "Status"],
      (pendingResult.data || []).map(seller => `
        <tr>
          <td>${escapeHTML(seller.full_name)}</td>
          <td>${escapeHTML(seller.business_name || "—")}</td>
          <td>${escapeHTML(seller.phone)}</td>
          <td>${status(seller.status)}</td>
        </tr>
      `)
    );
  }

  async function loadSellers() {
    const filter = $("sellerFilter").value;

    let query = db
      .from("seller_applications")
      .select("id,user_id,full_name,phone,business_name,business_description,status,created_at")
      .order("created_at", { ascending: false });

    if (filter !== "all") query = query.eq("status", filter);

    const { data, error } = await query;
    if (error) throw error;

    cachedSellers = data || [];

    const emailResult = await db.functions.invoke("noble-seller-approval-email", {
      body: { action: "list", user_ids: cachedSellers.map(seller => seller.user_id) }
    });
    if (emailResult.error) throw emailResult.error;
    const sellerEmails = emailResult.data?.emails || {};

    $("sellerTable").innerHTML = table(
      ["Applicant", "Business", "Phone", "Email", "Status", "Actions"],
      cachedSellers.map(seller => {
        const email = sellerEmails[seller.user_id] || "";
        return `
        <tr>
          <td>
            ${escapeHTML(seller.full_name)}
            <br><small>${escapeHTML(seller.user_id)}</small>
          </td>
          <td>
            ${escapeHTML(seller.business_name || "—")}
            <br><small>${escapeHTML(seller.business_description || "")}</small>
          </td>
          <td>${escapeHTML(seller.phone)}</td>
          <td>${email
            ? `<a href="mailto:${escapeHTML(email)}">${escapeHTML(email)}</a>`
            : '<span class="admin-muted">Not available</span>'}</td>
          <td>${status(seller.status)}</td>
          <td>
            <button class="admin-button"
              data-seller="${seller.id}" data-status="approved">
              Approve
            </button>
            <button class="admin-button secondary"
              data-seller="${seller.id}" data-status="rejected">
              Reject
            </button>
            <button class="admin-button secondary"
              data-seller="${seller.id}" data-status="pending">
              Pending
            </button>
            ${seller.status === "approved" && email ? `
              <button class="admin-button secondary"
                data-send-seller-approval="${seller.id}">
                Send approval email
              </button>` : ""}
          </td>
        </tr>
      `;
      })
    );
  }

  async function updateSeller(id, newStatus) {
    if (!confirm(`Change this application to ${newStatus}?`)) return;

    await callAdminFunction("admin_update_seller_application", {
      p_application_id: id,
      p_status: newStatus
    });

    message("Seller application updated successfully.");
    await loadSellers();
    await loadOverview();
  }

  async function sendSellerApprovalEmail(id) {
    if (!confirm("Send the seller approval email now?")) return;
    const { data, error } = await db.functions.invoke("noble-seller-approval-email", {
      body: { action: "send-approval", application_id: id }
    });
    if (error) throw error;
    if (!data?.success) throw new Error(data?.error || "Approval email could not be sent.");
    message("Seller approval email sent successfully.");
  }

  async function loadProducts() {
    const filter = $("productFilter").value;
    const search = $("productSearch").value.trim();

    let query = db
      .from("products")
      .select("id,seller_id,title,category,condition,price_ngn,stock,status,created_at,listing_details")
      .order("created_at", { ascending: false })
      .limit(300);

    if (filter !== "all") query = query.eq("status", filter);
    if (search) query = query.ilike("title", `%${search}%`);

    const { data, error } = await query;
    if (error) throw error;

    cachedProducts = data || [];

    $("productTable").innerHTML = table(
      ["Product", "Category", "Price", "Stock", "Status", "Actions"],
      cachedProducts.map(product => `
        <tr>
          <td>
            ${escapeHTML(product.title)}
            <br><small>${escapeHTML(product.id)}</small>
            ${product.listing_details?.noble_moderation?.status === "needs_review"
              ? `<br><small style="display:inline-block;margin-top:7px;padding:6px 8px;border-radius:7px;background:#fff0d6;color:#8a5700;white-space:normal">⚠ Keyword check: manual review recommended — ${escapeHTML((product.listing_details.noble_moderation.matched_terms || []).join(", ") || "Potentially restricted wording")}</small>`
              : ""}
          </td>
          <td>${escapeHTML(product.category)}</td>
          <td>${money(product.price_ngn)}</td>
          <td>${escapeHTML(product.stock)}</td>
          <td>${status(product.status)}</td>
          <td>
            <button class="admin-button"
              data-product="${product.id}" data-status="active">
              Approve
            </button>
            <button class="admin-button secondary"
              data-product="${product.id}" data-status="rejected">
              Reject
            </button>
            <button class="admin-button secondary"
              data-delete-product="${product.id}">
              Delete
            </button>
          </td>
        </tr>
      `)
    );
  }

  async function updateProduct(id, newStatus) {
    if (!confirm(`Change product status to ${newStatus}?`)) return;

    const { error } = await db
      .from("products")
      .update({ status: newStatus })
      .eq("id", id);

    if (error) throw error;

    try {
      await db.functions.invoke("noble-push-notify", { body: { event_type: "product_review", entity_id: id } });
    } catch (notificationError) {
      console.warn("Seller product decision notification was not sent:", notificationError);
    }

    message("Product updated successfully.");
    await loadProducts();
    await loadOverview();
  }

  async function deleteProduct(id) {
    if (!confirm("Permanently delete this product listing?")) return;

    const { error } = await db
      .from("products")
      .delete()
      .eq("id", id);

    if (error) throw error;

    message("Product listing deleted.");
    await loadProducts();
    await loadOverview();
  }

  async function loadOrders() {
    const filter = $("orderFilter").value;

    let query = db
      .from("orders")
      .select("id,buyer_id,total_ngn,status,payment_status,payment_method,created_at")
      .order("created_at", { ascending: false })
      .limit(300);

    if (filter !== "all") query = query.eq("status", filter);

    const { data, error } = await query;
    if (error) throw error;

    cachedOrders = data || [];

    $("orderTable").innerHTML = table(
      ["Order", "Total", "Payment Method", "Payment", "Fulfilment", "Update"],
      cachedOrders.map(order => `
        <tr>
          <td>
            ${escapeHTML(order.id.slice(0, 8))}
            <br><small>${escapeHTML(order.buyer_id)}</small>
          </td>
          <td>${money(order.total_ngn)}</td>
          <td>${escapeHTML(order.payment_method || "—")}</td>
          <td>${status(order.payment_status)}</td>
          <td>${status(order.status)}</td>
          <td>
            <select data-order-status="${order.id}">
              ${[
                "pending","paid","processing","shipped",
                "delivered","cancelled","refunded"
              ].map(value => `
                <option value="${value}"
                  ${order.status === value ? "selected" : ""}>
                  ${value}
                </option>
              `).join("")}
            </select>
            <button class="admin-button"
              data-save-order="${order.id}">
              Save
            </button>
          </td>
        </tr>
      `)
    );
  }

  async function updateOrder(id) {
    const select = document.querySelector(
      `[data-order-status="${id}"]`
    );

    if (!select) return;

    await callAdminFunction("admin_update_order_status", {
      p_order_id: id,
      p_status: select.value
    });

    message("Order fulfilment status updated.");
    await loadOrders();
    await loadOverview();
  }

  async function loadCommissions() {
    const { data, error } = await db
      .from("commission_rates")
      .select("id,category,commission_percent,updated_at")
      .order("category");

    if (error) throw error;

    cachedCommissions = data || [];

    const selected = $("commissionCategory").value;
    const current = cachedCommissions.find(
      row => row.category === selected
    );

    $("commissionPercent").value =
      current ? current.commission_percent : "";

    $("commissionTable").innerHTML = table(
      ["Category", "Commission", "Last Updated"],
      cachedCommissions.map(row => `
        <tr>
          <td>${escapeHTML(row.category)}</td>
          <td>${escapeHTML(row.commission_percent)}%</td>
          <td>${new Date(row.updated_at).toLocaleString()}</td>
        </tr>
      `)
    );
  }

  async function saveCommission(event) {
    event.preventDefault();

    const category = $("commissionCategory").value;
    const percent = Number($("commissionPercent").value);

    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw new Error("Enter a commission between 0 and 100.");
    }

    await callAdminFunction("admin_update_commission", {
      p_category: category,
      p_commission_percent: percent
    });

    message(`${category} commission updated to ${percent}%.`);
    await loadCommissions();
  }

  async function loadPayouts() {
    const filter = $("payoutFilter").value;

    let query = db
      .from("seller_payouts")
      .select("id,seller_id,amount_ngn,status,payout_reference,admin_note,created_at")
      .order("created_at", { ascending: false })
      .limit(300);

    if (filter !== "all") query = query.eq("status", filter);

    const { data, error } = await query;
    if (error) throw error;

    cachedPayouts = data || [];

    $("payoutTable").innerHTML = table(
      ["Payout", "Seller", "Amount", "Status", "Reference", "Actions"],
      cachedPayouts.map(payout => `
        <tr>
          <td>${escapeHTML(payout.id.slice(0, 8))}</td>
          <td>${escapeHTML(payout.seller_id)}</td>
          <td>${money(payout.amount_ngn)}</td>
          <td>${status(payout.status)}</td>
          <td>${escapeHTML(payout.payout_reference || "—")}</td>
          <td>
            <select data-payout-status="${payout.id}">
              ${[
                "pending","approved","processing","paid","rejected"
              ].map(value => `
                <option value="${value}"
                  ${payout.status === value ? "selected" : ""}>
                  ${value}
                </option>
              `).join("")}
            </select>
            <input data-payout-reference="${payout.id}"
              placeholder="Payment reference">
            <input data-payout-note="${payout.id}"
              placeholder="Admin note">
            <button class="admin-button"
              data-save-payout="${payout.id}">
              Save
            </button>
          </td>
        </tr>
      `)
    );
  }

  async function updatePayout(id) {
    const statusInput = document.querySelector(
      `[data-payout-status="${id}"]`
    );
    const referenceInput = document.querySelector(
      `[data-payout-reference="${id}"]`
    );
    const noteInput = document.querySelector(
      `[data-payout-note="${id}"]`
    );

    await callAdminFunction("admin_update_seller_payout", {
      p_payout_id: id,
      p_status: statusInput.value,
      p_payout_reference: referenceInput.value.trim() || null,
      p_admin_note: noteInput.value.trim() || null
    });

    message("Seller payout record updated.");
    await loadPayouts();
  }

  async function loadReviews() {
    const { data, error } = await db
      .from("reviews")
      .select("id,buyer_id,product_id,rating,comment,created_at")
      .order("created_at", { ascending: false })
      .limit(300);

    if (error) throw error;

    cachedReviews = data || [];

    $("reviewTable").innerHTML = table(
      ["Rating", "Comment", "Buyer", "Product", "Action"],
      cachedReviews.map(review => `
        <tr>
          <td>${escapeHTML(review.rating)} / 5</td>
          <td>${escapeHTML(review.comment || "—")}</td>
          <td>${escapeHTML(review.buyer_id)}</td>
          <td>${escapeHTML(review.product_id)}</td>
          <td>
            <button class="admin-button secondary"
              data-delete-review="${review.id}">
              Delete
            </button>
          </td>
        </tr>
      `)
    );
  }

  async function deleteReview(id) {
    if (!confirm("Delete this review permanently?")) return;

    const { error } = await db
      .from("reviews")
      .delete()
      .eq("id", id);

    if (error) throw error;

    message("Review deleted.");
    await loadReviews();
  }

  const sectionLoaders = {
    overview: loadOverview,
    sellers: loadSellers,
    products: loadProducts,
    orders: loadOrders,
    commissions: loadCommissions,
    payouts: loadPayouts,
    reviews: loadReviews
  };

  async function showSection(section) {
    if (!sectionLoaders[section]) return;

    currentSection = section;

    document.querySelectorAll(".admin-section").forEach(el => {
      el.classList.toggle("active", el.id === section);
    });

    document.querySelectorAll("[data-section]").forEach(button => {
      button.classList.toggle(
        "active",
        button.dataset.section === section
      );
    });

    const titles = {
      overview: "Dashboard Overview",
      sellers: "Seller Applications",
      products: "Product Management",
      orders: "Order Management",
      commissions: "Commission Settings",
      payouts: "Seller Payouts",
      reviews: "Review Moderation"
    };

    $("sectionTitle").textContent = titles[section];

    clearMessage();

    try {
      await sectionLoaders[section]();
    } catch (error) {
      console.error(error);
      message(error.message || "Unable to load this section.", true);
    }
  }

  document.addEventListener("click", async event => {
    const target = event.target.closest("button");
    if (!target) return;

    try {
      if (target.dataset.section) {
        await showSection(target.dataset.section);
      } else if (target.dataset.sendSellerApproval) {
        await sendSellerApprovalEmail(target.dataset.sendSellerApproval);
      } else if (target.dataset.seller) {
        await updateSeller(
          target.dataset.seller,
          target.dataset.status
        );
      } else if (target.dataset.product) {
        await updateProduct(
          target.dataset.product,
          target.dataset.status
        );
      } else if (target.dataset.deleteProduct) {
        await deleteProduct(target.dataset.deleteProduct);
      } else if (target.dataset.saveOrder) {
        await updateOrder(target.dataset.saveOrder);
      } else if (target.dataset.savePayout) {
        await updatePayout(target.dataset.savePayout);
      } else if (target.dataset.deleteReview) {
        await deleteReview(target.dataset.deleteReview);
      }
    } catch (error) {
      console.error(error);
      message(error.message || "Action failed.", true);
    }
  });

  $("sellerFilter").addEventListener("change", () =>
    showSection("sellers")
  );

  $("productFilter").addEventListener("change", () =>
    showSection("products")
  );

  $("productSearch").addEventListener("input", () =>
    showSection("products")
  );

  $("orderFilter").addEventListener("change", () =>
    showSection("orders")
  );

  $("payoutFilter").addEventListener("change", () =>
    showSection("payouts")
  );

  $("commissionCategory").addEventListener("change", () => {
    const current = cachedCommissions.find(
      row => row.category === $("commissionCategory").value
    );

    $("commissionPercent").value =
      current ? current.commission_percent : "";
  });

  $("commissionForm").addEventListener("submit", async event => {
    try {
      await saveCommission(event);
    } catch (error) {
      console.error(error);
      message(error.message || "Could not save commission.", true);
    }
  });

  $("adminRefresh").addEventListener("click", () =>
    showSection(currentSection)
  );

  $("adminLogout").addEventListener("click", async () => {
    const { error } = await db.auth.signOut();

    if (error) {
      message(error.message, true);
      return;
    }

    window.location.href = "index.html";
  });

  async function start() {
    try {
      const allowed = await requireAdmin();
      if (!allowed) return;

      await showSection("overview");
    } catch (error) {
      console.error(error);
      $("accessMessage").textContent =
        "Could not verify administrator access. Check your connection and Supabase settings.";
    }
  }

  start();
})();
