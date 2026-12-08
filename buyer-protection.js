(() => {
"use strict";
const dbReady=window.NOBLE_SUPABASE_URL&&window.NOBLE_SUPABASE_PUBLISHABLE_KEY&&window.supabase?.createClient;
const db=dbReady?window.supabase.createClient(window.NOBLE_SUPABASE_URL,window.NOBLE_SUPABASE_PUBLISHABLE_KEY):null;
let currentUser=null;
const reasonOptions=[
 ["fake_counterfeit","Fake or counterfeit product"],
 ["wrong_item","Received a different product"],
 ["not_as_described","Product not as described"],
 ["damaged_defective","Damaged or defective product"],
 ["missing_item","Missing item or parts"],
 ["other","Other product problem"]
];
function node(tag,textValue,className){const el=document.createElement(tag);if(textValue!==undefined)el.textContent=textValue;if(className)el.className=className;return el;}
function setStatus(el,text,bad=false){el.textContent=text;el.style.color=bad?"#b42335":"";}
function decorateRows(){
 if(!currentUser)return;
 document.querySelectorAll("#ordersList .order-item[data-order-item-id]").forEach(row=>{
  if(row.dataset.protectionReady==="yes")return;
  const card=row.closest(".order-card");
  if(!card||card.dataset.paymentStatus!=="paid"||["cancelled","refunded"].includes(card.dataset.orderStatus))return;
  row.dataset.protectionReady="yes";
  const panel=node("div",undefined,"buyer-protection-panel");
  panel.style.gridColumn="1 / -1";
  panel.style.padding="10px 12px";
  panel.style.marginTop="7px";
  panel.style.border="1px solid rgba(118,82,214,.22)";
  panel.style.borderRadius="10px";
  panel.style.background="#faf8ff";
  panel.style.color="#302541";
  row.append(panel);
  const completed=row.dataset.receiptConfirmed==="yes"&&row.dataset.reviewSubmitted==="yes";
  loadExistingOrButton(row,panel,completed);
 });
}
async function loadExistingOrButton(row,panel,completed=false){
 const {data:report,error}=await db.from("buyer_reports")
  .select("id,reason,status,resolution,created_at")
  .eq("order_item_id",row.dataset.orderItemId)
  .eq("buyer_id",currentUser.id)
  .maybeSingle();
 if(error){panel.textContent="Buyer protection is temporarily unavailable. Please refresh later.";return;}
 if(report){renderExisting(panel,report);return;}
 if(completed){panel.remove();return;}
 const button=node("button","Report a product problem","secondary-btn");
 button.type="button";
 button.style.marginTop="4px";
 button.addEventListener("click",()=>renderForm(row,panel,button));
 panel.append(node("strong","Buyer protection"));
 panel.append(node("p","Received a fake, wrong, damaged or misdescribed product? Report this item to Noble."));
 panel.append(button);
}
function renderExisting(panel,report){
 panel.replaceChildren();
 const heading=node("strong","Noble Buyer Protection · "+String(report.status).replaceAll("_"," "));
 const detail=node("p","Report reference: "+report.id);
 detail.style.fontSize="11px";detail.style.overflowWrap="anywhere";
 panel.append(heading,detail);
 if(report.resolution)panel.append(node("p","Recorded outcome: "+String(report.resolution).replaceAll("_"," ")));
 const support=node("a","Contact Noble Support","secondary-btn");
 support.href="messages.html";
 support.style.display="inline-block";support.style.marginTop="5px";
 panel.append(support);
}
function renderForm(row,panel,button){
 button.remove();
 const form=node("form",undefined,"buyer-protection-form");
 const reason=node("select");reason.required=true;
 reason.style.cssText="width:100%;padding:10px;border:1px solid #ddd5ed;border-radius:8px;background:white;color:#302541";
 reasonOptions.forEach(([value,label])=>{const option=node("option",label);option.value=value;reason.append(option)});
 const details=node("textarea");details.required=true;details.minLength=10;details.maxLength=3000;details.rows=3;details.placeholder="Explain what you received and how it differs from the listing (at least 10 characters)…";
 details.style.cssText="width:100%;padding:10px;border:1px solid #ddd5ed;border-radius:8px;background:white;color:#302541;font:inherit;resize:vertical;margin-top:8px";
 const evidence=node("input");evidence.type="file";evidence.multiple=true;evidence.accept="image/jpeg,image/png,image/webp";evidence.style.cssText="display:block;margin:9px 0;font-size:12px";
 const help=node("small","Attach up to 3 clear photos (JPG, PNG or WebP; 5 MB each). Keep the product and packaging until Noble gives you instructions.");
 help.style.cssText="display:block;color:#6c6080;line-height:1.5";
 const submit=node("button","Submit report");submit.type="submit";submit.className="primary-btn";
 const cancel=node("button","Cancel");cancel.type="button";cancel.className="secondary-btn";
 const status=node("p","");status.setAttribute("role","status");
 cancel.addEventListener("click",()=>{panel.replaceChildren();loadExistingOrButton(row,panel)});
 form.append(reason,details,evidence,help,submit,cancel,status);
 form.addEventListener("submit",async event=>{
  event.preventDefault();
  const files=Array.from(evidence.files||[]);
  if(details.value.trim().length<10){setStatus(status,"Please explain the issue in at least 10 characters.",true);return;}
  if(files.length>3){setStatus(status,"Choose no more than 3 photos.",true);return;}
  if(files.some(file=>!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024)){setStatus(status,"Each photo must be JPG, PNG or WebP and no larger than 5 MB.",true);return;}
  submit.disabled=true;cancel.disabled=true;setStatus(status,"Submitting your report…");
  const payload={
   order_id:row.dataset.orderId,
   order_item_id:row.dataset.orderItemId,
   buyer_id:currentUser.id,
   seller_id:row.dataset.sellerId,
   product_id:row.dataset.productId,
   reason:reason.value,
   details:details.value.trim()
  };
  const {data:created,error}=await db.from("buyer_reports").insert(payload).select("id,reason,status,created_at").single();
  if(error){setStatus(status,error.message||"We couldn't submit this report. Please try again.",true);submit.disabled=false;cancel.disabled=false;return;}
  let uploaded=0,uploadError="";
  for(const file of files){
   const safeName=file.name.toLowerCase().replace(/[^a-z0-9._-]/g,"-").slice(-70);
   const path=created.id+"/"+crypto.randomUUID()+"-"+safeName;
   const {error:storageError}=await db.storage.from("noble-dispute-evidence").upload(path,file,{upsert:false,contentType:file.type});
   if(storageError){uploadError=storageError.message||"An evidence photo could not be uploaded.";break;}
   const {error:metaError}=await db.from("buyer_report_evidence").insert({
    report_id:created.id,uploaded_by:currentUser.id,file_path:path,file_name:file.name,mime_type:file.type,size_bytes:file.size
   });
   if(metaError){uploadError=metaError.message||"Evidence details could not be saved.";break;}
   uploaded++;
  }
  panel.replaceChildren();
  renderExisting(panel,created);
  if(uploadError){
   const warning=node("p","Your report was submitted, but "+uploaded+" of "+files.length+" photos were attached. Please contact Noble Support and quote your report reference. "+uploadError);
   warning.style.color="#a43e4a";panel.append(warning);
  }else if(files.length){
   const success=node("p",uploaded+" evidence photo(s) attached.");panel.append(success);
  }
 });
 panel.append(form);
}
async function start(){
 if(!db)return;
 const {data}=await db.auth.getSession();currentUser=data.session?.user||null;decorateRows();
 db.auth.onAuthStateChange((_event,session)=>{currentUser=session?.user||null;if(currentUser)decorateRows()});
 const list=document.getElementById("ordersList");
 if(list){new MutationObserver(()=>decorateRows()).observe(list,{childList:true,subtree:true});}
}
start().catch(error=>console.warn("Noble Buyer Protection UI:",error));
})();