(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const formatNaira = (value) => new Intl.NumberFormat("en-NG", {
    style: "currency", currency: "NGN", maximumFractionDigits: 0
  }).format(Number(value || 0));

  $("year").textContent = new Date().getFullYear();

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

  $("deliveryForm").addEventListener("submit", (event) => {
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

    $("reviewName").textContent = $("deliveryName").value.trim();
    $("reviewPhone").textContent = phone;
    $("reviewAddress").textContent = $("deliveryAddress").value.trim();
    $("reviewLocation").textContent = $("deliveryCity").value.trim() + ", " + $("deliveryState").value;
    const notes = $("deliveryNotes").value.trim();
    $("reviewNotes").textContent = notes;
    $("reviewNotesRow").classList.toggle("hidden", !notes);

    $("deliveryForm").classList.add("hidden");
    $("deliveryReview").classList.remove("hidden");
    $("deliveryReview").scrollIntoView({behavior:"smooth", block:"start"});
  });

  $("editDelivery").addEventListener("click", () => {
    $("deliveryReview").classList.add("hidden");
    $("deliveryForm").classList.remove("hidden");
    $("deliveryForm").scrollIntoView({behavior:"smooth", block:"start"});
  });

  renderOrder();
  window.addEventListener("storage", (event) => {
    if (event.key === "noble_marketplace_cart_v1") renderOrder();
  });
})();