(()=>{"use strict";
const $=id=>document.getElementById(id),db=window.supabase?.createClient?.(window.NOBLE_SUPABASE_URL,window.NOBLE_SUPABASE_PUBLISHABLE_KEY);
let user=null;const money=v=>new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(v||0));
function msg(t,b=false){$("settlementMessage").textContent=t;$("settlementMessage").style.color=b?"#b42332":"#6844c4";}
function bankMsg(t,b=false){$("sellerBankMessage").textContent=t;$("sellerBankMessage").style.color=b?"#b42332":"#16845c";}
function secMsg(t,b=false){$("sellerSecurityMessage").textContent=t;$("sellerSecurityMessage").style.color=b?"#b42332":"#16845c";}
function show(id,on){$(id)?.classList.toggle("hidden",!on);}
async function bankCall(body){const{data,error}=await db.functions.invoke("seller-bank-account",{body});if(error)throw error;if(data?.error)throw new Error(data.error);return data;}
async function loadBank(){
 const{data,error}=await db.rpc("get_my_seller_payout_destination");if(error){bankMsg("Bank verification service is unavailable. Please contact Noble support.",true);return;}
 const saved=Array.isArray(data)?data[0]:data;
 if(saved){show("sellerBankSaved",true);show("sellerBankForm",false);$("sellerBankAccountName").textContent=saved.account_name;$("sellerBankSummary").textContent=saved.bank_name+" · Account ending "+saved.account_number_last4+" · "+saved.verification_status;bankMsg("Your payout destination is locked. Only an authorized Noble administrator can approve a change.");return;}
 show("sellerBankSaved",false);show("sellerBankForm",true);
 try{const result=await bankCall({action:"banks"}),select=$("sellerBankSelect");select.replaceChildren(new Option("Choose your bank",""));(result.banks||[]).sort((a,b)=>a.name.localeCompare(b.name)).forEach(b=>select.add(new Option(b.name,b.code)));}
 catch(e){$("sellerBankSelect").replaceChildren(new Option("Bank list unavailable — refresh later",""));bankMsg(e.message||"Could not load banks.",true);}
}
async function loadSecurity(){
 const{data,error}=await db.rpc("get_my_seller_payout_security_status");if(error){secMsg("Security status could not be loaded. Contact Noble support.",true);return;}
 const state=Array.isArray(data)?data[0]:data,button=$("sellerEmergencyFreezeButton");
 if(state?.payouts_frozen){button.disabled=true;button.textContent="Payouts Frozen";secMsg("Emergency payout freeze is active. Noble administrator review is required before payouts can resume.");}
 else{button.disabled=false;button.textContent="Freeze Account";secMsg(state?.payout_hold_until&&new Date(state.payout_hold_until)>new Date()?"A security hold is active until "+new Date(state.payout_hold_until).toLocaleString("en-NG")+".":"No active payout freeze or security hold.");}
}
async function load(){
 if(!user)return;show("settlementSignIn",false);show("settlementDashboard",true);
 const{data:profile,error:profileError}=await db.from("seller_applications").select("full_name,business_name,status").eq("user_id",user.id).maybeSingle();
 if(profileError){msg("Seller profile could not be loaded. "+profileError.message,true);return;}
 if(!profile){show("settlementDashboard",false);show("settlementSignIn",true);msg("This account has no seller application. Sign in with the account used for seller registration.",true);return;}
 $("settlementSellerName").textContent=profile.full_name||profile.business_name||"Seller account";
 if(profile.status!=="approved")msg("Seller application status: "+(profile.status||"pending")+". Payout security actions require an approved seller account.",true);
 await Promise.all([loadBank(),loadSecurity()]);
 const{data:items,error}=await db.from("order_items").select("id,order_id,quantity,unit_price_ngn,commission_amount_ngn,seller_processing_fee_ngn,seller_net_ngn,orders!inner(status,payment_status,created_at)").eq("seller_id",user.id).eq("orders.payment_status","paid").neq("orders.status","cancelled").neq("orders.status","refunded").order("order_id",{ascending:false}).limit(300);
 if(error){msg("Settlement details could not be loaded. "+error.message,true);return;}
 const rows=items||[],sum=k=>rows.reduce((v,r)=>v+Number(r[k]||0),0);
 $("settlementGross").textContent=money(rows.reduce((v,r)=>v+Number(r.unit_price_ngn||0)*Number(r.quantity||0),0));$("settlementCommission").textContent=money(sum("commission_amount_ngn"));$("settlementFees").textContent=money(sum("seller_processing_fee_ngn"));$("settlementNet").textContent=money(sum("seller_net_ngn"));
 const list=$("settlementOrders");list.replaceChildren();const head=document.createElement("div");head.className="settlement-row settlement-head";["Order / status","Gross","Commission","Seller fee deducted","Seller net"].forEach(t=>{const n=document.createElement("strong");n.textContent=t;head.append(n)});list.append(head);
 if(!rows.length)list.append("No paid seller order items are recorded yet.");
 rows.forEach(r=>{const line=document.createElement("div");line.className="settlement-row";const order=document.createElement("strong");order.textContent=(r.order_id||"").slice(0,8)+"…";const sub=document.createElement("small");sub.textContent=(r.orders?.status||"pending")+" · "+(r.orders?.payment_status||"unpaid");order.append(sub);line.append(order);[Number(r.unit_price_ngn||0)*Number(r.quantity||0),r.commission_amount_ngn,r.seller_processing_fee_ngn,r.seller_net_ngn].forEach(v=>{const cell=document.createElement("span");cell.textContent=money(v);line.append(cell)});list.append(line)});
 const{data:payouts,error:payoutError}=await db.from("seller_payouts").select("id,order_id,amount_ngn,status,payout_reference,created_at").eq("seller_id",user.id).order("created_at",{ascending:false}).limit(100),root=$("settlementPayoutsList");root.replaceChildren();
 if(payoutError){root.textContent="Payout history is currently unavailable.";return;}if(!payouts?.length){root.textContent="No payout records yet.";return;}
 payouts.forEach(p=>{const line=document.createElement("div");line.className="settlement-row";const a=document.createElement("strong");a.textContent=(p.order_id||"").slice(0,8)+"… · "+p.status;const b=document.createElement("span");b.textContent=money(p.amount_ngn);const c=document.createElement("span");c.textContent=p.payout_reference||"Reference not recorded";line.append(a,b,c);root.append(line)});
}
$("settlementSignInButton").onclick=async()=>{const email=$("settlementEmail").value.trim(),password=$("settlementPassword").value;if(!email||!password)return msg("Enter your seller account email and password.",true);const button=$("settlementSignInButton");button.disabled=true;button.textContent="Signing in…";const{data,error}=await db.auth.signInWithPassword({email,password});button.disabled=false;button.textContent="Sign in";if(error)return msg(error.message,true);user=data.user;await load();};
window.NobleLoadSellerSettlement = load;
$("sellerBankForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("sellerBankVerifyButton");button.disabled=true;button.textContent="Verifying account…";bankMsg("");try{const result=await bankCall({action:"verify-and-save",bank_code:$("sellerBankSelect").value,account_number:$("sellerBankAccountNumber").value.trim()});show("sellerBankSaved",true);show("sellerBankForm",false);$("sellerBankAccountName").textContent=result.account_name;$("sellerBankSummary").textContent=result.bank_name+" · Account ending "+result.account_number_last4+" · Verified";bankMsg("Bank account verified and saved. It is now locked against self-service replacement.");}catch(err){bankMsg(err.message||"We could not verify this bank account.",true);}finally{button.disabled=false;button.textContent="Verify and save bank account";}});
$("sellerEmergencyFreezeButton").addEventListener("click",async()=>{if(!confirm("Freeze all seller payouts now? Noble administrator review will be required to release this freeze."))return;const button=$("sellerEmergencyFreezeButton");button.disabled=true;button.textContent="Freezing payouts…";try{const{data,error}=await db.functions.invoke("seller-security",{body:{action:"emergency-freeze"}});if(error)throw error;if(data?.error)throw new Error(data.error);button.textContent="Payouts Frozen";secMsg(data?.message||data?.warning||"Payouts are frozen. Noble administrator review is required.");await db.auth.signOut({scope:"local"});user=null;show("settlementDashboard",false);show("settlementSignIn",true);msg("Emergency freeze is active. You have been signed out locally. Sign in only from a trusted device.");}catch(e){button.disabled=false;button.textContent="Freeze Account";secMsg(e.message||"Could not freeze payouts. Contact Noble support immediately.",true);}});
if(!db)msg("Marketplace connection unavailable. Please refresh this page.",true);else {
 db.auth.onAuthStateChange((event,session)=>{
   if(event==="SIGNED_IN"&&session?.user){
     user=session.user;
     window.setTimeout(()=>{if(!$("sellerModal")?.classList.contains("hidden"))load();},0);
   }
   if(event==="SIGNED_OUT"){user=null;show("settlementDashboard",false);show("settlementSignIn",true);}
 });
 db.auth.getSession().then(async({data,error})=>{if(error){msg(error.message,true);return;}user=data.session?.user||null;show("settlementSignIn",!user);if(user)await load();});
}
})();