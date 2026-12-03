(() => {
  "use strict";
  const STORAGE_KEY = "noble_marketplace_cart_v1";
  const $ = (id) => document.getElementById(id);
  const formatNaira = (value) => window.NobleCurrency?.formatNgn
    ? window.NobleCurrency.formatNgn(value)
    : new Intl.NumberFormat("en-NG", {
      style: "currency", currency: "NGN", maximumFractionDigits: 0
    }).format(Number(value || 0));

  function readCart() {
    try {
      const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(value)) return [];
      return value.filter(item => item && typeof item.id === "string")
        .map(item => ({
          id: item.id,
          title: String(item.title || "Product"),
          price: Math.max(0, Number(item.price) || 0),
          image: typeof item.image === "string" && /^https?:\/\//i.test(item.image) ? item.image : "",
          category: String(item.category || "Tech"),
          condition: String(item.condition || ""),
          stock: Math.max(0, Number(item.stock) || 0),
          quantity: Math.max(1, Math.floor(Number(item.quantity) || 1))
        }));
    } catch (_) { return []; }
  }

  function saveCart(items) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    updateBadge();
    renderCart();
  }

  function updateBadge() {
    const count = readCart().reduce((sum, item) => sum + item.quantity, 0);
    document.querySelectorAll("[data-cart-count]").forEach(node => {
      node.textContent = String(count);
      node.setAttribute("aria-label", count + " items in cart");
    });
  }

  function add(product, quantity = 1) {
    const stock = Math.max(0, Number(product.stock) || 0);
    if (stock < 1) return { ok: false, message: "This product is currently unavailable." };
    const items = readCart();
    const existing = items.find(item => item.id === String(product.id));
    const requested = Math.max(1, Math.floor(Number(quantity) || 1));
    if (existing) {
      if (existing.quantity + requested > stock) {
        return { ok: false, message: "Only " + stock + " item(s) are currently in stock." };
      }
      existing.quantity += requested;
      existing.stock = stock;
    } else {
      if (requested > stock) return { ok: false, message: "Only " + stock + " item(s) are currently in stock." };
      items.push({
        id: String(product.id),
        title: String(product.title || "Product"),
        price: Math.max(0, Number(product.price_ngn) || 0),
        image: product.image || product.image_url || "",
        category: String(product.category || "Tech"),
        condition: String(product.condition || ""),
        stock,
        quantity: requested
      });
    }
    saveCart(items);
    return { ok: true, message: "Added to your cart." };
  }

  function changeQuantity(id, quantity) {
    const items = readCart();
    const item = items.find(entry => entry.id === id);
    if (!item) return;
    const next = Math.floor(Number(quantity));
    if (!Number.isFinite(next) || next < 1) {
      saveCart(items.filter(entry => entry.id !== id));
      return;
    }
    item.quantity = Math.min(next, Math.max(1, item.stock || next));
    saveCart(items);
  }

  function remove(id) {
    saveCart(readCart().filter(item => item.id !== id));
  }

  function renderCart() {
    const list = $("cartItems");
    if (!list) return;
    const items = readCart();
    const empty = $("cartEmpty");
    const content = $("cartContent");
    const count = items.reduce((sum, item) => sum + item.quantity, 0);
    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    $("cartItemCount").textContent = count + (count === 1 ? " item" : " items");
    $("cartSubtotal").textContent = formatNaira(subtotal);
    list.replaceChildren();
    if (!items.length) {
      empty.classList.remove("hidden");
      content.classList.add("hidden");
      return;
    }
    empty.classList.add("hidden");
    content.classList.remove("hidden");

    items.forEach(item => {
      const row = document.createElement("article");
      row.className = "cart-item";
      const photo = document.createElement("div");
      photo.className = "cart-item-photo";
      if (item.image) {
        const img = document.createElement("img");
        img.src = item.image;
        img.alt = item.title;
        photo.appendChild(img);
      } else photo.textContent = "✧";

      const details = document.createElement("div");
      details.className = "cart-item-details";
      const title = document.createElement("h3");
      title.textContent = item.title;
      const meta = document.createElement("p");
      meta.textContent = item.category + (item.condition ? " • " + (item.condition === "new" ? "Brand new" : "Fairly used") : "");
      const price = document.createElement("strong");
      price.textContent = formatNaira(item.price);
      const controls = document.createElement("div");
      controls.className = "cart-item-controls";
      const quantityLabel = document.createElement("label");
      quantityLabel.textContent = "Quantity";
      const quantity = document.createElement("input");
      quantity.type = "number";
      quantity.min = "1";
      quantity.max = String(Math.max(1, item.stock));
      quantity.value = String(item.quantity);
      quantity.setAttribute("aria-label", "Quantity for " + item.title);
      quantity.dataset.cartQuantity = item.id;
      quantityLabel.appendChild(quantity);
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "cart-remove";
      removeButton.dataset.cartRemove = item.id;
      removeButton.textContent = "Remove";
      controls.append(quantityLabel, removeButton);
      const lineTotal = document.createElement("span");
      lineTotal.className = "cart-line-total";
      lineTotal.textContent = formatNaira(item.price * item.quantity);
      details.append(title, meta, price, controls);
      row.append(photo, details, lineTotal);
      list.appendChild(row);
    });
  }

  window.addEventListener("noble:currencychange", renderCart);

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-cart-remove]");
    if (button) remove(button.dataset.cartRemove);
  });
  document.addEventListener("change", event => {
    const input = event.target.closest("[data-cart-quantity]");
    if (input) changeQuantity(input.dataset.cartQuantity, input.value);
  });

  window.NobleCart = { add, get: readCart, formatNaira, updateBadge };
  updateBadge();
  renderCart();
})();