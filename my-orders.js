(() => {
"use strict";
const $=id=>document.getElementById(id);
const ready=window.NOBLE_SUPABASE_URL&&window.NOBLE_SUPABASE_PUBLISHABLE_KEY&&window.supabase?.createClient;
const db=ready?window.supabase.createClient(window.NOBLE_SUPABASE_URL,window.NOBLE_SUPABASE_PUBLISHABLE_KEY):null;
let user=null;
let ordersLoadVersion=0;
let buyerReviewsByItem=new Map();
let buyerReviewsByProduct=new Map();
const money=v=>window.NobleCurrency?.formatNgn?window.NobleCurrency.formatNgn(v):new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",maximumFractionDigits:0}).format(Number(v||0));
const date=v=>{const d=new Date(v);return Number.isNaN(d.getTime())?"Date unavailable":new Intl.DateTimeFormat("en-NG",{dateStyle:"medium",timeStyle:"short"}).format(d)};
function msg(t,bad=false){
 const signInMessage=$("ordersMessage");if(signInMessage){signInMessage.textContent=t||"";signInMessage.classList.toggle("error",bad);}
 const actionMessage=$("ordersActionMessage");if(actionMessage){actionMessage.textContent=t||"";actionMessage.classList.toggle("error",bad);}
}
function text(parent,tag,value,cls){const n=document.createElement(tag);if(cls)n.className=cls;n.textContent=value??"";parent.appendChild(n);return n}
function pill(value){const n=document.createElement("span");n.className="order-pill";n.textContent=String(value||"unknown").replaceAll("_"," ");return n}

function ratingSelect(labelText,name){
 const wrap=document.createElement("label");wrap.className="review-field";wrap.textContent=labelText;
 const select=document.createElement("select");select.name=name;select.required=true;
 [["","Choose 1–5 stars"],["5","★★★★★ — 5 stars"],["4","★★★★☆ — 4 stars"],["3","★★★☆☆ — 3 stars"],["2","★★☆☆☆ — 2 stars"],["1","★☆☆☆☆ — 1 star"]].forEach(([value,label])=>{const option=document.createElement("option");option.value=value;option.textContent=label;select.append(option);});
 wrap.append(select);return wrap;
}
function renderVerifiedReviewForm(item){
 const form=document.createElement("form");form.className="verified-review-form";
 text(form,"strong","Rate and review this purchase");
 text(form,"p","Your review will be marked as a verified purchase and displayed on this product page.","review-form-note");
 const productRating=ratingSelect("Product quality","rating");
 const serviceRating=ratingSelect("Seller service","service_rating");
 const deliveryRating=ratingSelect("Delivery experience","delivery_rating");
 const commentLabel=document.createElement("label");commentLabel.className="review-field";commentLabel.textContent="Your product review";
 const comment=document.createElement("textarea");comment.name="comment";comment.required=true;comment.minLength=10;comment.maxLength=2000;comment.rows=4;comment.placeholder="What was the product like when it arrived? Share an honest review (at least 10 characters).";
 commentLabel.append(comment);
 const photoLabel=document.createElement("label");photoLabel.className="review-field";photoLabel.textContent="Photos of the product you actually received (up to 4)";
 const photoInput=document.createElement("input");photoInput.type="file";photoInput.accept="image/jpeg,image/png,image/webp";photoInput.multiple=true;
 const photoHint=document.createElement("small");photoHint.textContent="JPG, PNG or WebP · maximum 5 MB each. Only your buyer account can submit these review photos.";
 photoLabel.append(photoInput,photoHint);
 const sellerCommentLabel=document.createElement("label");sellerCommentLabel.className="review-field";sellerCommentLabel.textContent="Comment about the seller and delivery (optional)";
 const sellerComment=document.createElement("textarea");sellerComment.name="seller_comment";sellerComment.maxLength=2000;sellerComment.rows=3;sellerComment.placeholder="How was the seller's communication and the delivery experience?";
 sellerCommentLabel.append(sellerComment);
 const note=document.createElement("p");note.className="review-form-message";note.setAttribute("role","status");
 const submit=document.createElement("button");submit.type="submit";submit.className="primary-btn";submit.textContent="Submit verified review";
 form.append(productRating,serviceRating,deliveryRating,commentLabel,photoLabel,sellerCommentLabel,note,submit);
 form.addEventListener("submit",async event=>{
  event.preventDefault();
  const productText=comment.value.trim(),sellerText=sellerComment.value.trim();
  if(productText.length<10){note.textContent="Please write at least 10 characters about the product.";return;}
  const selectedPhotos=Array.from(photoInput.files||[]);
  if(selectedPhotos.length>4){note.textContent="Choose no more than 4 photos.";return;}
  if(selectedPhotos.some(file=>!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024)){note.textContent="Each photo must be JPG, PNG or WebP and no larger than 5 MB.";return;}
  submit.disabled=true;submit.textContent="Uploading photos…";note.textContent="";
  const photoPaths=[];
  for(const file of selectedPhotos){
   const extension=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg";
   const unique=(window.crypto?.randomUUID?.()||(Date.now()+"-"+Math.random().toString(36).slice(2)));
   const path=user.id+"/"+item.id+"/"+unique+"."+extension;
   const {error:uploadError}=await db.storage.from("noble-review-photos").upload(path,file,{contentType:file.type,upsert:false});
   if(uploadError){note.textContent=uploadError.message||"A review photo could not be uploaded.";submit.disabled=false;submit.textContent="Submit verified review";return;}
   photoPaths.push(path);
  }
  submit.textContent="Submitting review…";
  const {error}=await db.rpc("submit_product_review",{
   p_order_item_id:item.id,
   p_rating:Number(productRating.querySelector("select").value),
   p_comment:productText,
   p_service_rating:Number(serviceRating.querySelector("select").value),
   p_delivery_rating:Number(deliveryRating.querySelector("select").value),
   p_seller_comment:sellerText||null,
   p_photo_paths:photoPaths
  });
  if(error){note.textContent=error.message||"We couldn't submit your review. Please try again.";submit.disabled=false;submit.textContent="Submit verified review";return;}
  msg("Your verified-purchase review has been published.");
  await load();
 });
 return form;
}

function render(order){
 const card=document.createElement("article");card.className="order-card";card.dataset.orderId=order.id;card.dataset.paymentStatus=order.payment_status||"";card.dataset.orderStatus=order.status||"";
 const top=document.createElement("div");top.className="order-top";
 const ref=document.createElement("div");ref.className="order-reference";text(ref,"div","ORDER REFERENCE");text(ref,"strong",order.id);text(ref,"div",date(order.created_at));
 const statuses=document.createElement("div");statuses.className="order-statuses";statuses.append(pill(order.status),pill("payment: "+(order.payment_status||"pending")));top.append(ref,statuses);card.append(top);
 if(order.payment_status!=="paid"&&order.status!=="cancelled"&&order.status!=="refunded"&&order.status!=="delivered"){
  const payButton=document.createElement("button");payButton.type="button";payButton.className="primary-btn shipment-feedback-button";payButton.textContent="Continue to secure payment";
  payButton.addEventListener("click",async()=>{
   payButton.disabled=true;payButton.textContent="Preparing secure payment…";msg("");
   try{
    const {data,error}=await db.functions.invoke("initialize-paystack",{body:{order_id:order.id}});
    if(error){
     let detail=data?.error||error.message;
     if(error.context&&typeof error.context.json==="function"){try{const body=await error.context.json();if(body?.error)detail=body.error;}catch(_){}}
     throw new Error(detail||"We couldn't start payment. Please try again.");
    }
    if(data?.paid){msg("This order is already paid and confirmed.");await load();return;}
    if(data?.success&&data?.authorization_url){window.location.assign(data.authorization_url);return;}
    throw new Error(data?.error||"We couldn't start payment. Please try again.");
   }catch(error){msg(error?.message||"We couldn't start payment. Please try again.",true);payButton.disabled=false;payButton.textContent="Continue to secure payment";}
  });
  card.append(payButton);
 }
 const orderItemsForCompletion=order.order_items||[];
 const allItemsReviewedAndConfirmed=orderItemsForCompletion.length>0&&orderItemsForCompletion.every(item=>{
  const shipment=(order.order_shipments||[]).find(s=>String(s.seller_id)===String(item.seller_id));
  const confirmed=(shipment?.shipment_feedback||[]).some(f=>f.buyer_id===user?.id&&f.feedback_type==="delivery_confirmation");
  const reviewed=buyerReviewsByItem.has(item.id)||buyerReviewsByProduct.has(item.product_id);
  return order.payment_status==="paid"&&order.status==="delivered"&&shipment?.status==="delivered"&&confirmed&&reviewed;
 });
 const refund=Array.isArray(order.refund_requests)?order.refund_requests[0]:null;
 if(refund){
  const panel=document.createElement("section");panel.className="order-shipment";
  text(panel,"h3","Refund request");
  text(panel,"p","Status: "+String(refund.status||"submitted").replaceAll("_"," "));
  text(panel,"p","Reason: "+refund.reason);
  if(refund.admin_note)text(panel,"p","Noble update: "+refund.admin_note);
  if(refund.status==="refunded"&&refund.refund_reference)text(panel,"p","Refund reference: "+refund.refund_reference);
  if(refund.status==="approved")text(panel,"p","Approved. The refund is not complete until the actual transfer is processed and recorded.");
  card.append(panel);
 }else if(order.payment_status==="paid"&&order.status!=="cancelled"&&order.status!=="refunded"&&!allItemsReviewedAndConfirmed){
  const form=document.createElement("form");form.className="shipment-feedback-form";
  text(form,"strong","Request a refund");
  const reason=document.createElement("select");reason.required=true;
  [["","Choose a reason"],["Item not received","Item not received"],["Item damaged or defective","Item damaged or defective"],["Wrong item received","Wrong item received"],["Order cancelled","Order cancelled"],["Other","Other"]].forEach(([value,label])=>{const option=document.createElement("option");option.value=value;option.textContent=label;reason.append(option)});
  const details=document.createElement("textarea");details.rows=3;details.maxLength=2000;details.placeholder="Explain what happened (optional)…";
  const submit=document.createElement("button");submit.type="submit";submit.textContent="Submit refund request";
  form.append(reason,details,submit);
  form.addEventListener("submit",async event=>{
   event.preventDefault();if(!reason.value)return msg("Choose a reason for your refund request.",true);
   submit.disabled=true;submit.textContent="Submitting…";
   const {error}=await db.rpc("buyer_request_refund",{p_order_id:order.id,p_reason:reason.value,p_details:details.value.trim()||null});
   if(error){msg(error.message||"We couldn't submit your refund request.",true);submit.disabled=false;submit.textContent="Submit refund request";return;}
   msg("Your refund request has been sent to Noble Marketplace.");await load();
  });
  card.append(form);
 }else if(order.payment_status!=="paid"&&order.status==="pending"){
  const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary-btn shipment-feedback-button";cancel.textContent="Cancel this unpaid order";
  cancel.addEventListener("click",async()=>{
   if(!confirm("Cancel this unpaid order?"))return;
   cancel.disabled=true;cancel.textContent="Cancelling…";
   const {error}=await db.rpc("buyer_cancel_unpaid_order",{p_order_id:order.id,p_reason:"Cancelled by buyer"});
   if(error){msg(error.message||"We couldn't cancel this order.",true);cancel.disabled=false;cancel.textContent="Cancel this unpaid order";return;}
   msg("Your unpaid order has been cancelled.");await load();
  });
  card.append(cancel);
 }
 if(order.payment_status!=="paid"&&order.status!=="cancelled"&&order.status!=="delivered"){
  const countdown=text(card,"div",order.auto_cancel_at?"Time left to pay: calculating…":"No countdown — this order was placed before automatic cancellation was enabled.","order-countdown");
  if(order.auto_cancel_at)countdown.dataset.deadline=order.auto_cancel_at;
 }
 const items=document.createElement("div");items.className="order-items";
 (order.order_items||[]).forEach(item=>{
  const row=document.createElement("div");row.className="order-item";row.dataset.orderItemId=item.id||"";row.dataset.orderId=order.id;row.dataset.sellerId=item.seller_id||"";row.dataset.productId=item.product_id||"";
  const product=Array.isArray(item.products)?item.products[0]:item.products;
  if(product?.image_url){const img=document.createElement("img");img.src=product.image_url;img.alt=product.title||"Ordered product";img.loading="lazy";img.referrerPolicy="no-referrer";img.onerror=()=>{const p=document.createElement("div");p.className="order-image-placeholder";p.textContent="Noble";img.replaceWith(p)};row.append(img)}
  else{text(row,"div","Noble","order-image-placeholder")}
  const details=document.createElement("div");text(details,"h3",product?.title||"Marketplace product");text(details,"p",[product?.category,product?.condition?.replaceAll("_"," ")].filter(Boolean).join(" • ")||"Product details");text(details,"p","Quantity: "+item.quantity);row.append(details);
  text(row,"div",money(Number(item.unit_price_ngn||0)*Number(item.quantity||0)),"order-item-price");items.append(row);
  const matchingShipment=(order.order_shipments||[]).find(shipment=>String(shipment.seller_id)===String(item.seller_id));
  const confirmedReceipt=(matchingShipment?.shipment_feedback||[]).some(feedback=>feedback.buyer_id===user?.id&&feedback.feedback_type==="delivery_confirmation");
  const existingReview=buyerReviewsByItem.get(item.id)||buyerReviewsByProduct.get(item.product_id);
  row.dataset.receiptConfirmed=confirmedReceipt?"yes":"no";
  row.dataset.reviewSubmitted=existingReview?"yes":"no";
  if(existingReview){
   const status=document.createElement("p");status.className="review-status";
   status.textContent="✓ You have already reviewed this product"+(existingReview.rating?" · "+existingReview.rating+"/5 stars":"")+".";
   items.append(status);
   (existingReview.photo_paths||[]).forEach(path=>{const {data}=db.storage.from("noble-review-photos").getPublicUrl(path);if(data?.publicUrl){const img=document.createElement("img");img.src=data.publicUrl;img.alt="Your submitted product review photo";img.loading="lazy";img.style.cssText="width:88px;height:88px;object-fit:cover;border-radius:8px;margin:6px 6px 0 0";items.append(img);}});
  }else if(order.payment_status==="paid"&&order.status==="delivered"&&matchingShipment?.status==="delivered"&&confirmedReceipt){
   items.append(renderVerifiedReviewForm(item));
  }else if(order.payment_status==="paid"&&order.status==="delivered"&&matchingShipment?.status==="delivered"&&!confirmedReceipt){
   text(items,"p","Confirm that you received this delivery above to unlock your verified-purchase review.","review-status");
  }
 });
 if(!(order.order_items||[]).length)text(items,"p","No item details are available for this order.","muted");
 card.append(items);
 const shipments=order.order_shipments||[];
 if(shipments.length){
  const shipmentBox=document.createElement("section");shipmentBox.className="order-shipment";
  text(shipmentBox,"h3","Delivery tracking");
  shipments.forEach((shipment,index)=>{
   const block=document.createElement("div");block.className="shipment-entry";
   text(block,"strong","Shipment "+(index+1));
   text(block,"p","Status: "+String(shipment.status||"processing").replaceAll("_"," "));
   text(block,"p","Delivery arranged by: "+(shipment.delivery_method==="noble_arranged"?"Noble Marketplace":"Seller"));
   if(shipment.courier_name)text(block,"p","Courier: "+shipment.courier_name);
   if(shipment.tracking_number)text(block,"p","Tracking number: "+shipment.tracking_number);
   if(shipment.tracking_url){const link=document.createElement("a");link.href=shipment.tracking_url;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Track shipment";block.append(link)}
   if(shipment.dispatched_at)text(block,"p","Dispatched: "+date(shipment.dispatched_at));
   if(shipment.dispatch_notes)text(block,"p","Seller update: "+shipment.dispatch_notes);
   if(shipment.delivered_at)text(block,"p","Delivered: "+date(shipment.delivered_at));
   [["dispatch_photo_path","Dispatch package photo"],["delivery_photo_path","Proof-of-delivery photo"]].forEach(([field,label])=>{
    if(!shipment[field])return;
    const evidence=document.createElement("div");evidence.className="shipment-evidence";
    text(evidence,"p",label,"shipment-feedback-note");
    db.storage.from("noble-delivery-evidence").createSignedUrl(shipment[field],3600).then(({data})=>{
     if(!data?.signedUrl)return;
     const img=document.createElement("img");img.src=data.signedUrl;img.alt=label;img.loading="lazy";img.style.cssText="width:100%;max-width:220px;max-height:180px;object-fit:contain;border-radius:8px";
     evidence.append(img);
    });
    block.append(evidence);
   });
   const feedback=shipment.shipment_feedback||[];
   const confirmation=feedback.find(item=>item.feedback_type==="delivery_confirmation");
   if(confirmation){
    text(block,"p","You confirmed receipt on "+date(confirmation.created_at)+".","shipment-feedback-note");
   }else if(order.payment_status==="paid"&&["shipped","out_for_delivery","delivered"].includes(shipment.status)){
    const confirmButton=document.createElement("button");
    confirmButton.type="button";confirmButton.className="secondary-btn shipment-feedback-button";
    confirmButton.textContent="Confirm I received this item";
    confirmButton.addEventListener("click",async()=>{
     if(!confirm("Confirm that you have received this item? This records your confirmation for Noble Marketplace; it does not trigger a seller payout."))return;
     confirmButton.disabled=true;confirmButton.textContent="Saving confirmation…";
     const {error}=await db.from("shipment_feedback").insert({shipment_id:shipment.id,buyer_id:user.id,feedback_type:"delivery_confirmation",status:"open"});
     if(error){msg(error.message,true);confirmButton.disabled=false;confirmButton.textContent="Confirm I received this item";return;}
     msg("Your delivery confirmation has been recorded.");await load();
    });
    block.append(confirmButton);
   }
   const issueReports=feedback.filter(item=>item.feedback_type==="delivery_issue");
   issueReports.forEach(report=>text(block,"p","Delivery problem report: "+(report.message||"")+" · "+String(report.status||"open").replaceAll("_"," ")+" · "+date(report.created_at),"shipment-feedback-note"));
   const positiveFeedback=feedback.filter(item=>item.feedback_type==="delivery_feedback");
   positiveFeedback.forEach(entry=>text(block,"p","Your positive delivery feedback: "+(entry.message||"")+" · "+date(entry.created_at),"shipment-feedback-note"));
   const activeIssue=issueReports.some(report=>report.status!=="resolved");
   if(order.payment_status==="paid"&&shipment.status!=="delivered"&&!activeIssue){
    const issueForm=document.createElement("form");issueForm.className="shipment-feedback-form";
    const issueLabel=document.createElement("label");issueLabel.textContent="Report a delivery problem";issueLabel.htmlFor="shipmentIssue"+shipment.id;
    const issueInput=document.createElement("textarea");issueInput.id="shipmentIssue"+shipment.id;issueInput.required=true;issueInput.minLength=10;issueInput.maxLength=2000;issueInput.rows=3;issueInput.placeholder="Describe what went wrong (at least 10 characters)…";
    const issueButton=document.createElement("button");issueButton.type="submit";issueButton.className="secondary-btn";issueButton.textContent="Send delivery report";
    issueForm.append(issueLabel,issueInput,issueButton);
    issueForm.addEventListener("submit",async event=>{
     event.preventDefault();const note=issueInput.value.trim();if(note.length<10)return msg("Please describe the delivery problem in at least 10 characters.",true);
     issueButton.disabled=true;issueButton.textContent="Sending…";
     const {error}=await db.from("shipment_feedback").insert({shipment_id:shipment.id,buyer_id:user.id,feedback_type:"delivery_issue",message:note,status:"open"});
     if(error){msg(error.message,true);issueButton.disabled=false;issueButton.textContent="Send delivery report";return;}
     msg("Your delivery problem has been sent to Noble Marketplace support.");await load();
    });
    block.append(issueForm);
   }
   if(order.payment_status==="paid"&&shipment.status==="delivered"&&!feedback.some(item=>item.feedback_type==="delivery_feedback")){
    const positiveForm=document.createElement("form");positiveForm.className="shipment-feedback-form";
    const positiveLabel=document.createElement("label");positiveLabel.textContent="Share positive delivery feedback";positiveLabel.htmlFor="shipmentPraise"+shipment.id;
    const positiveInput=document.createElement("textarea");positiveInput.id="shipmentPraise"+shipment.id;positiveInput.required=true;positiveInput.minLength=10;positiveInput.maxLength=2000;positiveInput.rows=3;positiveInput.placeholder="Tell us what went well (at least 10 characters)…";
    const positiveButton=document.createElement("button");positiveButton.type="submit";positiveButton.className="secondary-btn";positiveButton.textContent="Send positive feedback";
    positiveForm.append(positiveLabel,positiveInput,positiveButton);
    positiveForm.addEventListener("submit",async event=>{
     event.preventDefault();const note=positiveInput.value.trim();if(note.length<10)return msg("Please enter at least 10 characters.",true);
     positiveButton.disabled=true;positiveButton.textContent="Sending…";
     const {error}=await db.from("shipment_feedback").insert({shipment_id:shipment.id,buyer_id:user.id,feedback_type:"delivery_feedback",message:note,status:"resolved"});
     if(error){msg(error.message,true);positiveButton.disabled=false;positiveButton.textContent="Send positive feedback";return;}
     msg("Your positive delivery feedback has been recorded.");await load();
    });
    block.append(positiveForm);
   }
   shipmentBox.append(block);
  });
  card.append(shipmentBox);
 } else if(order.payment_status==="paid"){
  text(card,"p","Delivery tracking details will appear here when the seller or Noble records dispatch.","muted");
 }
 const bottom=document.createElement("div");bottom.className="order-bottom";const delivery=document.createElement("div");text(delivery,"strong","Delivery information");text(delivery,"p",order.delivery_address||"Delivery address not available");text(delivery,"p","Delivery fee: "+(Number(order.delivery_fee_ngn||0)>0?money(order.delivery_fee_ngn):"To be confirmed"));
 const total=document.createElement("div");text(total,"div","ORDER TOTAL");text(total,"div",money(order.total_ngn),"order-total");bottom.append(delivery,total);card.append(bottom);return card;
}
function updateOrderCountdowns(){
 document.querySelectorAll("#ordersList .order-countdown[data-deadline]").forEach(node=>{
  const remaining=new Date(node.dataset.deadline).getTime()-Date.now();
  if(!Number.isFinite(remaining)){node.textContent="Payment deadline unavailable";return}
  if(remaining<=0){node.textContent="Payment time expired — automatic cancellation is being processed.";node.classList.add("expired");return}
  const total=Math.floor(remaining/1000),days=Math.floor(total/86400),hours=Math.floor((total%86400)/3600),minutes=Math.floor((total%3600)/60),seconds=total%60;
  const parts=[];if(days)parts.push(days+"d");if(days||hours)parts.push(hours+"h");parts.push(minutes+"m",seconds+"s");
  node.textContent="Time left to pay: "+parts.join(" ");
 });
}
async function load(){
 const loadVersion=++ordersLoadVersion;
 const buyerId=user?.id;
 if(!buyerId)return;
 $("ordersLoading").textContent="Loading your orders…";$("ordersLoading").classList.remove("hidden");$("ordersList").replaceChildren();
 const {data,error}=await db.from("orders").select("id,status,payment_status,total_ngn,delivery_fee_ngn,delivery_address,created_at,auto_cancel_at,order_items(id,seller_id,product_id,quantity,unit_price_ngn,products(title,category,condition,image_url)),order_shipments(id,seller_id,delivery_method,courier_name,tracking_number,tracking_url,status,dispatch_notes,dispatched_at,delivered_at,dispatch_photo_path,delivery_photo_path,shipment_feedback(id,buyer_id,feedback_type,message,status,created_at,updated_at)),refund_requests(id,reason,details,amount_ngn,status,admin_note,refund_reference,created_at,updated_at,resolved_at)").eq("buyer_id",buyerId).order("created_at",{ascending:false});
 if(loadVersion!==ordersLoadVersion||user?.id!==buyerId)return;
 $("ordersLoading").classList.add("hidden");
 if(error){$("ordersList").textContent="We couldn't load your orders. Please refresh and try again.";return}
 const uniqueOrders=[...new Map((data||[]).filter(order=>order?.id).map(order=>[order.id,order])).values()];
 buyerReviewsByItem=new Map();buyerReviewsByProduct=new Map();
 const purchasedProductIds=[...new Set(uniqueOrders.flatMap(order=>(order.order_items||[]).map(item=>item.product_id).filter(Boolean)))];
 if(purchasedProductIds.length){
  const {data:buyerReviews}=await db.from("reviews").select("id,product_id,order_item_id,rating,comment,service_rating,delivery_rating,seller_comment,photo_paths,created_at").eq("buyer_id",buyerId).in("product_id",purchasedProductIds);
  if(loadVersion!==ordersLoadVersion||user?.id!==buyerId)return;
  (buyerReviews||[]).forEach(review=>{if(review.order_item_id)buyerReviewsByItem.set(review.order_item_id,review);if(review.product_id)buyerReviewsByProduct.set(review.product_id,review);});
 }
 if(loadVersion!==ordersLoadVersion||user?.id!==buyerId)return;
 $("ordersSignOut").classList.remove("hidden");
 if(!uniqueOrders.length){const empty=document.createElement("div");empty.className="orders-panel orders-empty";text(empty,"h2","No orders yet");text(empty,"p","When you place an order on Noble Marketplace, it will appear here.");const a=document.createElement("a");a.className="primary-btn";a.href="index.html#shop";a.textContent="Explore products →";empty.append(a);$("ordersList").append(empty);return}
 uniqueOrders.forEach(order=>$("ordersList").append(render(order)));
}
async function sync(){
 if(!db){$("ordersLoading").textContent="Marketplace configuration is unavailable. Please try again later.";return}
 const {data,error}=await db.auth.getSession();if(error){$("ordersLoading").textContent="We couldn't verify your sign-in. Please refresh.";return}
 user=data.session?.user||null;$("ordersLoading").classList.add("hidden");$("ordersSignIn").classList.toggle("hidden",!!user);$("ordersSignOut").classList.toggle("hidden",!user);if(user)await load();
}
$("ordersSignInForm").addEventListener("submit",async e=>{e.preventDefault();if(!db)return msg("Marketplace configuration is unavailable.",true);const b=$("ordersSignInButton");b.disabled=true;b.textContent="Signing in…";msg("");try{const {data,error}=await db.auth.signInWithPassword({email:$("ordersEmail").value.trim(),password:$("ordersPassword").value});if(error)throw error;user=data.user||data.session?.user||null;$("ordersSignIn").classList.add("hidden");await load()}catch(err){msg(err?.message||"Sign-in failed. Please check your details.",true)}finally{b.disabled=false;b.textContent="Sign in →"}});
$("ordersSignOut").addEventListener("click",async()=>{const {error}=await db.auth.signOut();if(error)return msg(error.message,true);user=null;$("ordersList").replaceChildren();$("ordersSignIn").classList.remove("hidden");$("ordersSignOut").classList.add("hidden")});
db?.auth.onAuthStateChange((_event,session)=>{user=session?.user||null;$("ordersSignIn").classList.toggle("hidden",!!user);$("ordersSignOut").classList.toggle("hidden",!user);if(user)load();else $("ordersList").replaceChildren()});
window.addEventListener("noble:currencychange",()=>{if(user)load()});
 window.setInterval(updateOrderCountdowns,1000);
$("year").textContent=new Date().getFullYear();sync();
})();