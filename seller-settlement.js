(()=>{"use strict";
const $=id=>document.getElementById(id);
const db=window.supabase?.createClient?.(window.NOBLE_SUPABASE_URL,window.NOBLE_SUPABASE_PUBLISHABLE_KEY);
let user=null;
const money=v=>new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(v||0));
function msg(t,bad=false){$("settlementMessage").textContent=t;$("settlementMessage").style.color=bad?"#b42332":"#6844c4";}
function show(id,on){$(id)?.classList.toggle("hidden",!on);}
async function load(){
 if(!user)return;
 show("settlementSignIn",false);show("settlementDashboard",true);
 const {data:profile,error:profileError}=await db.from("seller_applications").select("full_name,business_name,status").eq("user_id",user.id).maybeSingle();
 if(profileError){msg("Signed in, but seller profile could not be loaded. "+profileError.message,true);return;}
 if(!profile){msg("This login is valid, but no seller application is linked to this account. Please sign in with the account used for seller registration.",true);return;}
 $("settlementSellerName").textContent=profile.full_name||profile.business_name||"Seller account";
 if(profile.status!=="approved")msg("Your seller application status is: "+(profile.status||"pending")+". Some settlement features may be unavailable until approval.");
 const {data:items,error}=await db.from("order_items").select("id,order_id,quantity,unit_price_ngn,commission_amount_ngn,seller_processing_fee_ngn,seller_net_ngn,orders!inner(status,payment_status,created_at)").eq("seller_id",user.id).eq("orders.payment_status","paid").neq("orders.status","cancelled").neq("orders.status","refunded").order("order_id",{ascending:false}).limit(300);
 if(error){msg("Seller account connected, but settlement details could not be loaded. "+error.message,true);return;}
 const rows=items||[],sum=k=>rows.reduce((v,r)=>v+Number(r[k]||0),0);
 $("settlementGross").textContent=money(rows.reduce((v,r)=>v+Number(r.unit_price_ngn||0)*Number(r.quantity||0),0));
 $("settlementCommission").textContent=money(sum("commission_amount_ngn"));
 $("settlementFees").textContent=money(sum("seller_processing_fee_ngn"));
 $("settlementNet").textContent=money(sum("seller_net_ngn"));
 const list=$("settlementOrders");list.replaceChildren();
 const head=document.createElement("div");head.className="settlement-row settlement-head";
 ["Order / status","Gross","Commission","Seller fee deducted","Seller net"].forEach(t=>{const n=document.createElement("strong");n.textContent=t;head.append(n)});list.append(head);
 if(!rows.length)list.append("No paid seller order items are recorded yet.");
 rows.forEach(r=>{const line=document.createElement("div");line.className="settlement-row";const order=document.createElement("strong");order.textContent=(r.order_id||"").slice(0,8)+"…";const sub=document.createElement("small");sub.textContent=(r.orders?.status||"pending")+" · "+(r.orders?.payment_status||"unpaid");order.append(sub);line.append(order);[Number(r.unit_price_ngn||0)*Number(r.quantity||0),r.commission_amount_ngn,r.seller_processing_fee_ngn,r.seller_net_ngn].forEach(v=>{const cell=document.createElement("span");cell.textContent=money(v);line.append(cell)});list.append(line)});
 const {data:payouts,error:payoutError}=await db.from("seller_payouts").select("id,order_id,amount_ngn,status,payout_reference,created_at").eq("seller_id",user.id).order("created_at",{ascending:false}).limit(100);
 const root=$("settlementPayoutsList");root.replaceChildren();
 if(payoutError){root.textContent="Payout history is currently unavailable.";return}
 if(!payouts?.length){root.textContent="No payout records yet.";return}
 payouts.forEach(p=>{const line=document.createElement("div");line.className="settlement-row";const a=document.createElement("strong");a.textContent=(p.order_id||"").slice(0,8)+"… · "+p.status;const b=document.createElement("span");b.textContent=money(p.amount_ngn);const c=document.createElement("span");c.textContent=p.payout_reference||"Reference not recorded";line.append(a,b,c);root.append(line)});
}
$("settlementSignInButton").onclick=async()=>{const email=$("settlementEmail").value.trim(),password=$("settlementPassword").value;if(!email||!password)return msg("Enter your seller account email and password.",true);const button=$("settlementSignInButton");button.disabled=true;button.textContent="Signing in…";const{data,error}=await db.auth.signInWithPassword({email,password});button.disabled=false;button.textContent="Sign in";if(error)return msg(error.message,true);user=data.user;await load()};
$("sellerEmergencyFreezeButton").onclick=()=>msg("Emergency freeze is not active yet. If your account may be compromised, contact Noble support immediately.",true);
if(!db)msg("Marketplace connection unavailable. Please refresh this page.",true);else db.auth.getSession().then(async({data,error})=>{if(error){msg(error.message,true);return}user=data.session?.user||null;show("settlementSignIn",!user);if(user)await load()});
})();