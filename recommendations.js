(() => {
  "use strict";

  const root = document.getElementById("recommendationSections");
  if (!root) return;

  const RECENT_KEY = "noble_recently_viewed_products";
  const MAX_RECENT = 12;
  let db = null;
  let activeProducts = [];
  let ratingsByProduct = new Map();

  const money = (value) => window.NobleCurrency?.formatNgn
    ? window.NobleCurrency.formatNgn(value)
    : new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(Number(value || 0));

  function readRecent() {
    try {
      const value = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(value) ? value.filter((id) => typeof id === "string").slice(0, MAX_RECENT) : [];
    } catch (_) {
      return [];
    }
  }

  function rememberProduct(product) {
    if (!product?.id) return;
    const next = [product.id, ...readRecent().filter((id) => id !== product.id)].slice(0, MAX_RECENT);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch (_) {}
  }

  function trackProductClicks(container) {
    container.addEventListener("click", (event) => {
      const link = event.target.closest('a[href*="product.html?id="]');
      if (!link) return;
      const id = new URL(link.href, window.location.href).searchParams.get("id");
      const product = activeProducts.find((item) => item.id === id);
      if (product) rememberProduct(product);
    });
  }

  function createCard(product, badgeText) {
    const card=document.createElement("article");card.className="product-card product-link";card.dataset.productId=product.id;
    const href="product.html?id="+encodeURIComponent(product.id),photos=Array.isArray(product.image_urls)&&product.image_urls.length?product.image_urls:(product.image_url?[product.image_url]:[]);
    const photo=photos.find(url=>typeof url==="string"&&(url.startsWith("http://")||url.startsWith("https://")));
    const imageLink=document.createElement("a");imageLink.className="product-image product-image-link";imageLink.href=href;
    if(photo){const image=document.createElement("img");image.src=photo;image.alt=product.title||"Product photo";image.loading="lazy";imageLink.appendChild(image);}else imageLink.textContent="✧";
    const info=document.createElement("div");info.className="product-info";
    if(badgeText){const badge=document.createElement("span");badge.className="recommendation-badge";badge.textContent=badgeText;info.appendChild(badge);}
    const category=document.createElement("span");category.className="product-category";category.textContent=product.category||"Marketplace";
    const titleLink=document.createElement("a");titleLink.className="product-title-link";titleLink.href=href;const title=document.createElement("h3");title.textContent=product.title||"Untitled product";titleLink.appendChild(title);
    const detail=document.createElement("p");detail.textContent=product.condition==="new"?"Brand new":"Fairly used";
    const stats=ratingsByProduct.get(product.id),rating=document.createElement("div");rating.className="product-rating";
    if(stats&&stats.count){const stars=document.createElement("span");stars.className="rating-stars";const avg=stats.total/stats.count;stars.textContent="★".repeat(Math.round(avg))+"☆".repeat(5-Math.round(avg));const score=document.createElement("strong");score.textContent=avg.toFixed(1);const count=document.createElement("span");count.textContent="("+stats.count+")";rating.append(stars,score,count);}else{rating.textContent="No reviews yet";rating.classList.add("no-rating");}
    const footer=document.createElement("div");footer.className="product-card-footer";const priceWrap=document.createElement("div");priceWrap.className="product-price-wrap";const price=document.createElement("strong");price.className="price";price.textContent=money(product.price_ngn);priceWrap.appendChild(price);
    const deal=product.listing_details||{},compare=Number(deal.compare_at_price_ngn),end=deal.deal_ends_at?Date.parse(deal.deal_ends_at):NaN;
    if(compare>Number(product.price_ngn)&&Number.isFinite(end)&&end>Date.now()){const old=document.createElement("del");old.className="compare-price";old.textContent=money(compare);const pct=document.createElement("span");pct.className="deal-percent";pct.textContent="-"+Math.round((compare-Number(product.price_ngn))/compare*100)+"%";priceWrap.append(old,pct);}
    const view=document.createElement("a");view.className="view-product";view.href=href;view.textContent="Details →";footer.append(priceWrap,view);
    const actions=document.createElement("div");actions.className="product-card-actions";
    if(product.category==="Cars & Trucks"||product.category==="Real Estate"){const link=document.createElement("a");link.className="quick-add-button";link.href=href;link.textContent="View listing";actions.appendChild(link);}
    else if(Number(product.stock)>0){const add=document.createElement("button");add.type="button";add.className="quick-add-button";add.dataset.quickAdd=product.id;add.textContent="＋ Add to cart";actions.appendChild(add);}
    info.append(category,titleLink,detail,rating,footer,actions);card.append(imageLink,info);return card;
  }

  function renderRow(title, description, products, badgeText) {
    if (!products?.length) return;
    const section = document.createElement("section");
    section.className = "recommendation-row";
    const heading = document.createElement("div");
    heading.className = "recommendation-row-head";
    const copy = document.createElement("div");
    const h3 = document.createElement("h3");
    h3.textContent = title;
    const p = document.createElement("p");
    p.textContent = description;
    copy.append(h3, p);
    heading.append(copy);
    const grid = document.createElement("div");
    grid.className = "recommendation-products";
    products.slice(0, 8).forEach((product) => grid.appendChild(createCard(product, badgeText)));
    section.append(heading, grid);
    root.appendChild(section);
  }

  function uniqueProducts(products, excludedIds = new Set()) {
    const seen = new Set(excludedIds);
    return products.filter((product) => {
      if (!product?.id || seen.has(product.id) || Number(product.stock ?? 1) <= 0) return false;
      seen.add(product.id);
      return true;
    });
  }

  async function load() {
    if (!window.NOBLE_SUPABASE_URL || !window.NOBLE_SUPABASE_PUBLISHABLE_KEY ||
        !window.supabase?.createClient) {
      root.innerHTML = '<p class="recommendation-empty">Recommendations will appear when the marketplace connection is available.</p>';
      return;
    }

    db = window.supabase.createClient(window.NOBLE_SUPABASE_URL, window.NOBLE_SUPABASE_PUBLISHABLE_KEY);
    const [productResult, reviewResult] = await Promise.all([
      db.from("products")
        .select("id,title,category,condition,price_ngn,stock,image_url,image_urls,created_at,listing_details")
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(120),
      db.from("reviews").select("product_id,rating").limit(2000)
    ]);

    if (productResult.error) {
      root.innerHTML = '<p class="recommendation-empty">Product suggestions are temporarily unavailable. You can still browse the full marketplace below.</p>';
      return;
    }

    activeProducts = productResult.data || [];
    (reviewResult.data || []).forEach((review) => {
      const rating = Number(review.rating);
      if (!review.product_id || !Number.isFinite(rating) || rating < 1 || rating > 5) return;
      const current = ratingsByProduct.get(review.product_id) || { total: 0, count: 0 };
      current.total += rating;
      current.count += 1;
      ratingsByProduct.set(review.product_id, current);
    });

    const recentIds = readRecent();
    const recentSet = new Set(recentIds);
    const byId = new Map(activeProducts.map((product) => [product.id, product]));
    const recentProducts = recentIds.map((id) => byId.get(id)).filter(Boolean);
    const recentCategories = [...new Set(recentProducts.map((product) => product.category).filter(Boolean))];
    const preferredCategory = recentCategories[0] || "";

    const recommended = uniqueProducts(
      activeProducts.filter((product) => preferredCategory && product.category === preferredCategory),
      recentSet
    ).slice(0, 8);
    const fallbackRecommended = recommended.length ? recommended : uniqueProducts(activeProducts, recentSet).slice(0, 8);

    const rated = activeProducts
      .map((product) => ({ product, stats: ratingsByProduct.get(product.id) }))
      .filter((item) => item.stats && item.stats.count > 0)
      .sort((a, b) => (b.stats.total / b.stats.count) - (a.stats.total / a.stats.count) || b.stats.count - a.stats.count)
      .map((item) => item.product);


    root.replaceChildren();

    // Keep the approved buyer-homepage order. Data-dependent sections remain
    // absent until their corresponding verified database source is available.
    const deals=activeProducts.filter(product=>{const d=product.listing_details||{},compare=Number(d.compare_at_price_ngn),end=d.deal_ends_at?Date.parse(d.deal_ends_at):NaN;return Number(product.stock)>0&&compare>Number(product.price_ngn)&&Number.isFinite(end)&&end>Date.now();}).sort((a,b)=>((Number(b.listing_details.compare_at_price_ngn)-Number(b.price_ngn))/Number(b.listing_details.compare_at_price_ngn))-((Number(a.listing_details.compare_at_price_ngn)-Number(a.price_ngn))/Number(a.listing_details.compare_at_price_ngn)));
    renderRow("Clearance & Lightning Deals", "Time-limited seller offers with a listed original price and expiry.", deals, "Limited-time deal");
    renderRow("Recommended for You", preferredCategory
      ? "More products from categories you recently explored."
      : "A starting selection from the latest available marketplace listings.", fallbackRecommended, "Suggested");
    renderRow("Best-Selling Products", "Ranked from completed, paid orders only.", []);
    renderRow("Trending Products", "Ranked from verified recent product-view activity.", []);
    renderRow("New Arrivals", "Recently approved products added to Noble Marketplace.", activeProducts.slice(0, 8), "New");
    renderRow("Top-Rated Products", "Ranked using real customer reviews currently recorded on Noble Marketplace.", rated.slice(0, 8), "Customer rated");
    renderRow("Frequently Bought Together", "Products frequently purchased in the same completed order.", []);
    renderRow("Popular Near You", "Products matched to a buyer-selected location and supported seller location data.", []);
    renderRow("International Best Sellers", "International sales rankings based on verified cross-border orders.", []);
    renderRow("Recently Viewed Products", "Your recent product views on this device only.", recentProducts.slice(0, 8), "Viewed");

    const recommendedIds = new Set(fallbackRecommended.map((product) => product.id));
    const likeProducts = uniqueProducts(activeProducts, new Set([...recentSet, ...recommendedIds])).slice(0, 8);
    renderRow("You May Also Like", "More active products to help you discover something new.", likeProducts);
    renderRow("Similar Products", "Products from a category you recently explored.", preferredCategory
      ? uniqueProducts(activeProducts.filter((product) => product.category === preferredCategory), new Set([...recentSet, ...recommendedIds])).slice(0, 8)
      : []);
    const categoryPicks = [];
    const usedCategories = new Set();
    activeProducts.forEach((product) => {
      if (product.category && !usedCategories.has(product.category)) {
        usedCategories.add(product.category);
        categoryPicks.push(product);
      }
    });
    renderRow("Top Products in Each Category", "A quick discovery row with active products across different categories.", categoryPicks.slice(0, 8));

    const underFiveThousand = uniqueProducts(
      activeProducts.filter((product) => Number(product.price_ngn) > 0 && Number(product.price_ngn) <= 5000)
    ).slice(0, 8);
    renderRow("Best Deals Under ₦5,000", "Available products priced at ₦5,000 or less. This is a price filter, not a claim of a discount.", underFiveThousand);

    // Additional homepage collections powered only by existing, real listing data.
    const latestProducts = uniqueProducts(activeProducts).slice(0, 8);
    renderRow("Daily Discover", "Fresh finds from currently available Noble Marketplace listings.", latestProducts, "Discover");
    renderRow("Today's Top Picks", "A curated starting point based on your recent category interests.", fallbackRecommended, "Top pick");
    renderRow("Just for You", "Suggestions shaped by categories you have recently explored.", recommended, "For you");
    renderRow("Handpicked for You", "More active products selected from your browsing interests.", likeProducts.slice(0, 8), "Picked");

    renderRow("Budget-Friendly Finds", "Available products priced at ₦5,000 or less.", underFiveThousand);
    renderRow("Recently Added Products", "The newest active product listings.", latestProducts, "Recently added");

    const categoryShelves = [
      { title: "Home Essentials", match: /home|furniture|kitchen|appliance/i, description: "Useful finds for your home." },
      { title: "Fashion Trends", match: /fashion|clothing|shoes|bags|jewellery|watches/i, description: "Explore fashion, footwear and accessories." },
      { title: "Tech Gadgets", match: /phone|electronic|computer|accessor|tech|gaming/i, description: "Discover gadgets, devices and technology." },
      { title: "Beauty Favourites", match: /beauty|personal care|skincare|cosmetic/i, description: "Explore beauty and personal-care listings." },
      { title: "Home and Kitchen Picks", match: /home|furniture|kitchen|appliance/i, description: "Products listed in home and kitchen categories." },
      { title: "Gaming Favourites", match: /gaming|entertainment|console|game/i, description: "Gaming products currently available." }
    ];
    categoryShelves.forEach((shelf) => {
      const products = uniqueProducts(activeProducts.filter((product) => shelf.match.test(String(product.category || "")))).slice(0, 8);
      renderRow(shelf.title, shelf.description, products);
    });

    renderRow("Popular Categories", "Categories represented by active product listings. This is a listing count, not a sales ranking.", categoryPicks.slice(0, 8));
    renderRow("Marketplace Collections", "Explore a selection of active listings across different categories.", categoryPicks.slice(0, 8));

    const note = document.createElement("p");
    note.className = "recommendation-note";
    note.textContent = "Collections are based on active listings, available customer reviews, category matches and browsing stored locally on this device. Promotions, verified discounts, sales rankings, trending views, brands, seller verification, wishlists, seller follows, delivery eligibility and nearby recommendations will only be displayed when their supporting data is available and verified.";
    root.appendChild(note);
  root.addEventListener("click",event=>{
    const button=event.target.closest("[data-quick-add]");if(!button)return;
    event.preventDefault();event.stopPropagation();
    const product=activeProducts.find(item=>item.id===button.dataset.quickAdd);
    if(!product||!window.NobleCart?.add){button.textContent="Open product";return;}
    const result=window.NobleCart.add({id:product.id,title:product.title,price_ngn:product.price_ngn,image:product.image_url||product.image_urls?.[0],category:product.category,condition:product.condition,stock:product.stock});
    button.textContent=result.ok?"Added ✓":result.message;
  });
    trackProductClicks(root);
  }

  // Record a buyer's click from the existing marketplace product grid without
  // changing the existing storefront product-loading or cart code.
  const productGrid = document.getElementById("productGrid");
  if (productGrid) {
    productGrid.addEventListener("click", (event) => {
      const link = event.target.closest('a[href*="product.html?id="]');
      if (!link) return;
      const id = new URL(link.href, window.location.href).searchParams.get("id");
      const product = activeProducts.find((item) => item.id === id);
      if (product) rememberProduct(product);
    });
  }

  window.addEventListener("noble:currencychange", () => {
    // The next render will use the active currency formatter; no reload needed.
    root.querySelectorAll(".recommendation-products .price").forEach((node) => {
      const card = node.closest(".product-card");
      const id = card?.dataset.productId || (card?.href ? new URL(card.href).searchParams.get("id") : null);
      const product = activeProducts.find((item) => item.id === id);
      if (product) node.textContent = money(product.price_ngn);
    });
  });

  load().catch(() => {
    root.innerHTML = '<p class="recommendation-empty">Recommendations could not be loaded right now. The main marketplace remains available below.</p>';
  });
})();