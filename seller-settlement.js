(()=>{"use strict";
const $=id=>document.getElementById(id);
const db=window.supabase?.createClient?.(window.NOBLE_SUPABASE_URL,window.NOBLE_SUPABASE_PUBLISHABLE_KEY);
let user=null;
const money=v=>new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(v||0));
function msg(t,bad=false){$("settlementMessage").textContent=t;$("settlementMessage").style.color=bad?"#b42332":"#6844c4";}
function bankMsg(t,bad=false){$("sellerBankMessage").textContent=t;$("sellerBankMessage").style.color=bad?"#b42332":"#6844c4";}
function show(id,on){const element=$(id);if(element)element.classList.toggle("hidden",!on);}
async function bankAction(payload){const{data,error}=await db.functions.invoke("seller-bank-account",{body:payload});if(error)throw error; if(data?.error)throw new Error(data.error);return data;}
async function loadBankSettings(){
 const select=$("sellerBankSelect");
 try{
  const list=await bankAction({action:"banks"});
  select.replaceChildren(new Option("Choose your bank",""));
  (list.banks||[]).sort((a,b)=>a.name.localeCompare(b.name)).forEach(b=>select.add(new Option(b.name,b.code)));
 }catch(e){select.replaceChildren(new Option("Bank list unavailable — refresh later",""));bankMsg(e.message||"Could not load banks.",true);}
 const{data,error}=await db.rpc("get_my_seller_payout_destination");
 if(error){bankMsg("Bank profile setup is not available yet. Please try again later.",true);return;}
 const saved=Array.isArray(data)?data[0]:data;
 if(saved){
  show("sellerBankSaved",true);show("sellerBankForm",false);
  $("sellerBankAccountName").textContent=saved.account_name;
  $("sellerBankSummary").textContent=saved.bank_name+" · Account ending "+saved.account_number_last4+" · "+saved.verification_status;
 }
}
async function load(){
 const ordersRoot=$("settlementOrders");
 const payoutsRoot=$("settlementPayoutsList");
 try {
  // Refresh the session directly whenever the seller opens Earnings & Settlements.
  // This avoids relying only on an auth event that may have fired before the panel opened.
  const {data:sessionData,error:sessionError}=await db.auth.getSession();
  if(sessionError) throw sessionError;
  user=sessionData.session?.user||user;
  if(!user){
   show("settlementAcceptance",false);
   if(ordersRoot) ordersRoot.textContent="Please sign in to view settlement details.";
   if(payoutsRoot) payoutsRoot.textContent="Please sign in to view payout history.";
   return;
  }

  const {data:agreement,error:agreementError}=await db.from("seller_fee_agreements")
   .select("accepted_at").eq("user_id",user.id)
   .eq("terms_version","2026-12-04-v2").maybeSingle();

  if(agreementError){
   show("settlementAcceptance",true);
   $("settlementAcceptMessage").textContent="We could not verify your seller terms acceptance. Please tick the confirmation box and try again, or refresh the page.";
   if(ordersRoot) ordersRoot.textContent="Settlement details are paused until your seller terms can be verified.";
   if(payoutsRoot) payoutsRoot.textContent="Payout history is paused until your seller terms can be verified.";
   return;
  }
  if(!agreement){
   show("settlementAcceptance",true);
   $("settlementAcceptMessage").textContent="Please read the policy, tick the confirmation box and accept the terms before submitting a product.";
   if(ordersRoot) ordersRoot.textContent="Please accept the Seller Commission & Settlement Terms to view settlement details.";
   if(payoutsRoot) payoutsRoot.textContent="Please accept the Seller Commission & Settlement Terms to view payout history.";
   return;
  }

  show("settlementAcceptance",false);
  // Load settlement rows independently of the bank-list service. A slow bank
  // lookup must never leave the settlement section spinning indefinitely.
  if(ordersRoot) ordersRoot.textContent="Loading settlement details…";
  if(payoutsRoot) payoutsRoot.textContent="Loading payout history…";

  const {data:items,error}=await db.from("order_items")
   .select("id,order_id,quantity,unit_price_ngn,commission_percent,commission_amount_ngn,seller_processing_fee_ngn,seller_net_ngn,orders!inner(status,payment_status,created_at)")
   .eq("seller_id",user.id).eq("orders.payment_status","paid")
   .neq("orders.status","cancelled").neq("orders.status","refunded")
   .order("order_id",{ascending:false}).limit(300);
  if(error) throw error;
  const rows=items||[],sum=key=>rows.reduce((v,r)=>v+Number(r[key]||0),0);
  $("settlementGross").textContent=money(rows.reduce((v,r)=>v+Number(r.unit_price_ngn)*Number(r.quantity),0));
  $("settlementCommission").textContent=money(sum("commission_amount_ngn"));
  $("settlementFees").textContent=money(sum("seller_processing_fee_ngn"));
  $("settlementNet").textContent=money(sum("seller_net_ngn"));
  if(ordersRoot){
   ordersRoot.replaceChildren();
   const head=document.createElement("div");head.className="settlement-row settlement-head";
   ["Order / status","Gross","Commission","Seller fee deducted","Seller net"].forEach(t=>{const n=document.createElement("strong");n.textContent=t;head.append(n);});
   ordersRoot.append(head);
   if(!rows.length) ordersRoot.append("No seller order items are recorded yet.");
   rows.forEach(r=>{
    const line=document.createElement("div");line.className="settlement-row";
    const order=document.createElement("strong");order.textContent=String(r.order_id||"").slice(0,8)+"…";
    const sub=document.createElement("small");sub.textContent=(r.orders?.status||"pending")+" · "+(r.orders?.payment_status||"unpaid");order.append(sub);line.append(order);
    for(const v of [Number(r.unit_price_ngn)*Number(r.quantity),r.commission_amount_ngn,r.seller_processing_fee_ngn,r.seller_net_ngn]){
     const cell=document.createElement("span");cell.textContent=money(v);line.append(cell);
    }
    ordersRoot.append(line);
   });
  }
  const {data:payouts,error:payoutError}=await db.from("seller_payouts")
   .select("id,order_id,amount_ngn,status,payout_reference,created_at")
   .eq("seller_id",user.id).order("created_at",{ascending:false}).limit(100);
  if(payoutError){if(payoutsRoot)payoutsRoot.textContent="Payout history is currently unavailable.";return;}
  if(payoutsRoot){
   payoutsRoot.replaceChildren();
   if(!payouts?.length){payoutsRoot.textContent="No payout records yet.";return;}
   payouts.forEach(p=>{
    const line=document.createElement("div");line.className="settlement-row";
    const a=document.createElement("strong");a.textContent=String(p.order_id||"").slice(0,8)+"… · "+p.status;
    const b=document.createElement("span");b.textContent=money(p.amount_ngn);
    const c=document.createElement("span");c.textContent=p.payout_reference||"Reference not recorded";
    line.append(a,b,c);payoutsRoot.append(line);
   });
  }
  // Bank details are supplementary and must not block settlement rendering.
  loadBankSettings().catch(e=>bankMsg(e?.message||"Bank settings are temporarily unavailable.",true));
 } catch(error) {
  show("settlementAcceptance",true);
  const message=error?.message||"We could not load your settlement information. Please refresh and try again.";
  $("settlementAcceptMessage").textContent=message;
  if(ordersRoot) ordersRoot.textContent="Settlement information could not be loaded. Please refresh and try again.";
  if(payoutsRoot) payoutsRoot.textContent="Payout history could not be loaded. Please refresh and try again.";
  msg(message,true);
 }
}
$("settlementAcceptButton")?.addEventListener("click",async()=>{
 const button=$("settlementAcceptButton"),check=$("settlementAcceptCheck"),message=$("settlementAcceptMessage");
 if(!user){message.textContent="Please sign in to your approved seller account first.";return;}
 if(!check?.checked){message.textContent="Please read the policy and tick the confirmation box before accepting.";return;}
 button.disabled=true;button.textContent="Saving acceptance…";message.textContent="";
 try{
  const{error}=await db.rpc("accept_seller_fee_terms",{p_terms_version:"2026-12-04-v2"});
  if(error)throw error;
  await load();
  msg("Your seller terms acceptance has been saved. You can now submit products for review.");
 }catch(error){message.textContent=error?.message||"We could not save your acceptance. Please try again.";}
 finally{button.disabled=false;button.textContent="Accept terms and continue";}
});
$("sellerBankForm").addEventListener("submit",async e=>{
 e.preventDefault();const button=$("sellerBankVerifyButton");button.disabled=true;button.textContent="Verifying account…";bankMsg("");
 try{
  const result=await bankAction({action:"verify-and-save",bank_code:$("sellerBankSelect").value,account_number:$("sellerBankAccountNumber").value.trim()});
  show("sellerBankSaved",true);show("sellerBankForm",false);
  $("sellerBankAccountName").textContent=result.account_name;
  $("sellerBankSummary").textContent=result.bank_name+" · Account ending "+result.account_number_last4+" · Verified";
  bankMsg("Your bank account has been verified and saved.");
 }catch(err){bankMsg(err.message||"We could not verify this bank account.",true);}
 finally{button.disabled=false;button.textContent="Verify and save bank account";}
});
$("settlementSignInButton").onclick=async()=>{const{data,error}=await db.auth.signInWithPassword({email:$("settlementEmail").value.trim(),password:$("settlementPassword").value});if(error)return msg(error.message,true);user=data.user;await load();};
$("sellerEmergencyFreezeButton").addEventListener("click",async()=>{const button=$("sellerEmergencyFreezeButton");if(!confirm("Freeze all seller payouts now? Noble support must review and release the freeze. This will not close your shop."))return;button.disabled=true;button.textContent="Freezing payouts…";try{const{data,error}=await db.functions.invoke("seller-security",{body:{action:"emergency-freeze"}});if(error)throw error;if(data?.error)throw new Error(data.error);$("sellerSecurityMessage").textContent=data?.warning||"Payouts are frozen and your active sessions have been signed out. Contact Noble support for a security review.";button.textContent="Payouts frozen";}catch(e){$("sellerSecurityMessage").textContent=e.message||"Could not freeze payouts. Please contact Noble support immediately.";}finally{button.disabled=false;}});
window.NobleLoadSellerSettlement = load;

if (!db) {
 msg("Marketplace connection unavailable.",true);
} else {
 db.auth.onAuthStateChange((event,session)=>{
  if(event==="SIGNED_IN"&&session?.user){
   user=session.user;
   window.setTimeout(()=>{
    if(!$("sellerModal")?.classList.contains("hidden")) load();
   },0);
  }
  if(event==="SIGNED_OUT"){
   user=null;
   show("settlementAcceptance",false);
  }
 });
 db.auth.getSession().then(async({data,error})=>{
  if(error){msg(error.message||"Could not restore your seller session.",true);return;}
  user=data.session?.user||null;
  show("settlementSignIn",!user);
  if(user)await load();
 });
}
})();