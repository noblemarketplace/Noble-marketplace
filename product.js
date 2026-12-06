(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const formatNaira = (value) => window.NobleCurrency?.formatNgn
    ? window.NobleCurrency.formatNgn(value)
    : new Intl.NumberFormat("en-NG", {
      style: "currency", currency: "NGN", maximumFractionDigits: 0
    }).format(Number(value || 0));
  let loadedProduct = null;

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


  async function loadProductReviews(db,productId){
    const summary=$("productReviewSummary"),list=$("productReviewList");
    summary.textContent="Loading verified-purchase reviews…";list.replaceChildren();
    const {data,error}=await db.from("reviews")
      .select("id,rating,comment,service_rating,delivery_rating,seller_comment,photo_paths,order_item_id,created_at")
      .eq("product_id",productId).not("order_item_id","is",null)
      .order("created_at",{ascending:false}).limit(50);
    if(error){summary.textContent="Reviews are temporarily unavailable.";return;}
    const reviews=data||[];
    if(!reviews.length){summary.textContent="No verified-purchase reviews yet. Be the first buyer to share your experience after a completed purchase.";return;}
    const average=reviews.reduce((sum,review)=>sum+Number(review.rating||0),0)/reviews.length;
    const serviceAverage=reviews.reduce((sum,review)=>sum+Number(review.service_rating||0),0)/reviews.length;
    const deliveryAverage=reviews.reduce((sum,review)=>sum+Number(review.delivery_rating||0),0)/reviews.length;
    summary.textContent=average.toFixed(1)+" / 5 product rating · "+reviews.length+" verified review"+(reviews.length===1?"":"s")+" · Seller service "+serviceAverage.toFixed(1)+" / 5 · Delivery "+deliveryAverage.toFixed(1)+" / 5";
    reviews.forEach(review=>{
      const card=document.createElement("article");card.className="product-review-card";
      const top=document.createElement("div");top.className="product-review-top";
      const badge=document.createElement("span");badge.className="verified-badge";badge.textContent="✓ Verified purchase";
      const time=document.createElement("time");const created=new Date(review.created_at);time.textContent=Number.isNaN(created.getTime())?"":new Intl.DateTimeFormat("en-NG",{dateStyle:"medium"}).format(created);
      top.append(badge,time);
      const rating=document.createElement("strong");rating.className="product-review-stars";rating.textContent="★".repeat(Number(review.rating))+"☆".repeat(5-Number(review.rating))+" "+review.rating+"/5";
      const comment=document.createElement("p");comment.className="product-review-comment";comment.textContent=review.comment||"No product comment supplied.";
      card.append(top,rating,comment);
      const experience=document.createElement("p");experience.className="product-review-experience";
      experience.textContent="Seller service: "+(review.service_rating||"—")+"/5 · Delivery: "+(review.delivery_rating||"—")+"/5";
      card.append(experience);
      if(review.seller_comment){const sellerComment=document.createElement("p");sellerComment.className="product-review-seller-comment";sellerComment.textContent="Seller and delivery comment: "+review.seller_comment;card.append(sellerComment);}
      if(Array.isArray(review.photo_paths)&&review.photo_paths.length){
        const photos=document.createElement("div");photos.className="product-review-photos";
        review.photo_paths.slice(0,4).forEach(path=>{
          const {data}=db.storage.from("noble-review-photos").getPublicUrl(path);
          if(!data?.publicUrl)return;
          const img=document.createElement("img");img.src=data.publicUrl;img.alt="Customer photo of the received product";img.loading="lazy";photos.append(img);
        });
        if(photos.childElementCount)card.append(photos);
      }
      list.append(card);
    });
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
    await loadProductReviews(db,product.id);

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