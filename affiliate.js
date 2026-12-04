(() => {
"use strict";
const $=id=>document.getElementById(id);
const url=window.NOBLE_SUPABASE_URL,key=window.NOBLE_SUPABASE_PUBLISHABLE_KEY;
const db=url&&key&&window.supabase?.createClient?window.supabase.createClient(url,key):null;
let user=null,profile=null,authMode="login",payoutDetails=[];
let settings={affiliate_commission_percent:0.5,minimum_payout_ngn:5000,enabled:true,creator_recruitment_enabled:true,milestone_buyer_count:200,milestone_reward_ngn:20000,milestone_reward_usd:25};
const money=v=>new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",maximumFractionDigits:0}).format(Number(v||0));
const usd=v=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(Number(v||0));
function message(id,text,error=false){const n=$(id);if(n){n.textContent=text||"";n.classList.toggle("error",error);}}
function setAuthMode(mode){authMode=mode;const login=mode==="login";$("affiliateLoginTab").classList.toggle("active",login);$("affiliateSignupTab").classList.toggle("active",!login);$("affiliateNameWrap").classList.toggle("hidden",login);$("affiliatePhoneWrap").classList.toggle("hidden",login);$("affiliateAuthSubmit").textContent=login?"Sign in":"Create free account";$("affiliatePassword").autocomplete=login?"current-password":"new-password";}
function authView(){ $("affiliateAuth").classList.toggle("hidden",!!user);$("affiliateApply").classList.add("hidden");$("affiliateDashboard").classList.add("hidden");if(user){if(profile){$("affiliateDashboard").classList.remove("hidden");renderProfile();}else{$("affiliateApply").classList.remove("hidden");}}}
async function loadSettings(){const{data}=await db.from("affiliate_settings").select("enabled,affiliate_commission_percent,minimum_payout_ngn,creator_recruitment_enabled,milestone_buyer_count,milestone_reward_ngn,milestone_reward_usd").eq("id",true).maybeSingle();if(data)settings={...settings,...data};$("publicAffiliateRate").textContent=Number(settings.affiliate_commission_percent).toFixed(2).replace(/0+$/,"").replace(/\.$/,"")+"%";$("publicMinimumPayout").textContent=money(settings.minimum_payout_ngn);}
async function loadProfile(){if(!user)return;const{data,error}=await db.from("affiliate_profiles").select("user_id,referral_code,status,social_platform,website_url,profile_url,audience_size,follower_count,verified_follower_count,follower_tier,invited_by,country,admin_note,applied_at,approved_at").eq("user_id",user.id).maybeSingle();if(error){message("affiliateAuthMessage","We couldn't load your affiliate profile. Please refresh.",true);return;}profile=data||null;authView();if(profile?.status==="approved")await Promise.all([loadDashboard(),loadPayoutDetails(),loadCreatorVideoSubmissions()]);}
function renderProfile(){const status=profile.status;$("affiliateStatus").textContent=status.replaceAll("_"," ");$("affiliatePendingHelp").classList.toggle("hidden",status==="approved");$("affiliateApprovedTools").classList.toggle("hidden",status!=="approved");if(status!=="approved")$("affiliatePendingHelp").textContent=status==="rejected"?"Your application was not approved. Please review Noble's note or contact support.":status==="suspended"?"Your affiliate access is currently paused. Contact Noble support for details.":"Your application is awaiting Noble's review and audience verification.";if(profile.admin_note)message("affiliateApplyMessage","Noble update: "+profile.admin_note);if($("affiliateVerifiedTier"))$("affiliateVerifiedTier").textContent=profile.follower_tier?profile.follower_tier.toUpperCase()+" · "+Number(profile.verified_follower_count||0).toLocaleString("en-NG")+" verified followers":"Awaiting verification";}
async function loadPayoutDetails(){
  const {data,error}=await db.from("affiliate_payout_details")
    .select("currency,country,bank_name,account_name,account_number,routing_code,swift_bic")
    .eq("user_id",user.id);
  if(error){message("affiliatePayoutDetailsMessage","Payout details could not be loaded. Refresh to try again.",true);return;}
  payoutDetails=data||[];
  renderPayoutDetails();
}
function renderPayoutDetails(){
  const currency=$("affiliatePayoutCurrency").value;
  const detail=payoutDetails.find(item=>item.currency===currency);
  $("affiliatePayoutCountry").value=detail?.country||profile?.country||"Nigeria";
  $("affiliatePayoutBank").value=detail?.bank_name||"";
  $("affiliatePayoutAccountName").value=detail?.account_name||"";
  $("affiliatePayoutAccountNumber").value=detail?.account_number||"";
  $("affiliatePayoutRouting").value=detail?.routing_code||"";
  $("affiliatePayoutSwift").value=detail?.swift_bic||"";
  $("saveAffiliatePayoutDetails").textContent=detail?"Update "+currency+" payout details":"Save "+currency+" payout details";
}
async function loadDashboard(){
$("affiliateCode").textContent=profile.referral_code;
$("affiliatePayoutRule").textContent="NGN minimum payout: "+money(settings.minimum_payout_ngn)+". USD payouts start at $25. Save bank details for the currency you want, then request payment. Noble reviews and transfers approved payouts manually.";
await loadPayoutDetails();
const creatorLink=new URL("affiliate.html",window.location.href);creatorLink.searchParams.set("creator",profile.referral_code);creatorLink.hash="affiliateAccount";$("creatorInviteLinkOutput").value=creatorLink.toString();
const[{data:products},{data:rates}]=await Promise.all([db.from("products").select("id,title,category,price_ngn").eq("status","active").gt("stock",0).order("title").limit(250),db.from("commission_rates").select("category,commission_percent")]);
const eligible=new Map((rates||[]).filter(r=>Number(r.commission_percent)>=4).map(r=>[r.category,true]));
const select=$("affiliateProductSelect");select.replaceChildren();
(products||[]).filter(p=>eligible.has(p.category)&&p.category!=="Cars & Trucks"&&p.category!=="Real Estate").forEach(p=>{const o=document.createElement("option");o.value=p.id;o.textContent=p.title+" · "+p.category+" · "+money(p.price_ngn);select.append(o);});
if(!select.options.length){const o=document.createElement("option");o.value="";o.textContent="No eligible products are available";select.append(o);}
const{data:earnings,error}=await db.from("affiliate_earnings").select("id,sale_amount_ngn,amount_ngn,amount_usd,currency,earning_type,status,created_at,product_id,recruited_creator_id").eq("affiliate_id",user.id).order("created_at",{ascending:false}).limit(200);
if(error){message("affiliatePayoutMessage","Earnings could not be loaded. Refresh to try again.",true);return;}
const rows=earnings||[];
const sum=(currency,status)=>rows.filter(r=>r.currency===currency&&r.status===status).reduce((n,r)=>n+Number(currency==="USD"?r.amount_usd:r.amount_ngn||0),0);
$("affiliatePending").textContent=money(sum("NGN","pending"));
$("affiliateAvailable").textContent=money(sum("NGN","available")+sum("NGN","requested"));
$("affiliatePaid").textContent=money(sum("NGN","paid"));
if($("affiliateAvailableUsd"))$("affiliateAvailableUsd").textContent=usd(sum("USD","available")+sum("USD","requested"));
if($("affiliatePaidUsd"))$("affiliatePaidUsd").textContent=usd(sum("USD","paid"));
const list=$("affiliateEarnings");list.replaceChildren();if(!rows.length)list.textContent="No qualifying rewards recorded yet.";
for(const r of rows){const line=document.createElement("div");line.className="affiliate-row";const left=document.createElement("span");const label=r.earning_type==="creator_recruitment"?"Creator recruitment reward":r.earning_type==="creator_video"?"Creator video advertising reward":r.earning_type==="milestone"?"200-buyer milestone bonus":"First-order affiliate sale";left.textContent=label+" · "+new Date(r.created_at).toLocaleDateString("en-NG")+" · "+r.status;const right=document.createElement("strong");right.textContent=r.currency==="USD"?usd(r.amount_usd):money(r.amount_ngn);line.append(left,right);list.append(line);}
const{data:payouts}=await db.from("affiliate_payout_requests").select("id,amount_ngn,amount_usd,currency,status,payout_reference,created_at,admin_note").eq("affiliate_id",user.id).order("created_at",{ascending:false}).limit(30);
const payoutList=$("affiliatePayouts");payoutList.replaceChildren();(payouts||[]).forEach(p=>{const line=document.createElement("div");line.className="affiliate-row";const left=document.createElement("span");left.textContent="Payout · "+p.status+(p.payout_reference?" · Ref "+p.payout_reference:"");const right=document.createElement("strong");right.textContent=p.currency==="USD"?usd(p.amount_usd):money(p.amount_ngn);line.append(left,right);payoutList.append(line);});
}
async function authenticate(){if(!db)return message("affiliateAuthMessage","Marketplace connection unavailable.",true);const email=$("affiliateEmail").value.trim(),password=$("affiliatePassword").value;if(!email||password.length<6)return message("affiliateAuthMessage","Enter a valid email and a password of at least 6 characters.",true);const button=$("affiliateAuthSubmit");button.disabled=true;try{if(authMode==="login"){const{data,error}=await db.auth.signInWithPassword({email,password});if(error)throw error;user=data.user;}else{const name=$("affiliateName").value.trim(),phone=$("affiliatePhone").value.trim();if(!name||!phone)throw new Error("Enter your full name and phone number.");const{data,error}=await db.auth.signUp({email,password,options:{data:{full_name:name,phone}}});if(error)throw error;if(!data.session?.user){message("affiliateAuthMessage","Account created. Confirm your email, then sign in here.");return;}user=data.user;}await loadProfile();message("affiliateAuthMessage","You're signed in.");}catch(e){message("affiliateAuthMessage",e.message||"We couldn't sign you in.",true);}finally{button.disabled=false;}}
$("affiliateLoginTab").addEventListener("click",()=>setAuthMode("login"));$("affiliateSignupTab").addEventListener("click",()=>setAuthMode("signup"));$("affiliateAuthSubmit").addEventListener("click",authenticate);
const creatorCode=new URLSearchParams(window.location.search).get("creator");if(creatorCode&&$("affiliateInviteCode"))$("affiliateInviteCode").value=creatorCode.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,12);
$("affiliateApplicationForm").addEventListener("submit",async e=>{e.preventDefault();if(!user)return;const website=$("affiliateWebsite").value.trim(),profileUrl=$("affiliateProfileUrl").value.trim(),followers=Number($("affiliateFollowerCount").value),inviteCode=$("affiliateInviteCode").value.trim().toUpperCase();if(!/^https?:\/\//i.test(profileUrl))return message("affiliateApplyMessage","Enter your public social profile URL beginning with https://.",true);if(!Number.isSafeInteger(followers)||followers<1)return message("affiliateApplyMessage","Enter your current follower or subscriber count.",true);if(website&&!/^https?:\/\//i.test(website))return message("affiliateApplyMessage","Enter a full website URL beginning with https://.",true);const payload={user_id:user.id,status:"pending",social_platform:$("affiliatePlatform").value,website_url:website||null,profile_url:profileUrl,audience_size:followers.toLocaleString("en-NG"),follower_count:followers,promotion_channels:$("affiliateChannels").value.trim(),country:$("affiliateCountry").value.trim(),invited_by_code:inviteCode||null};const{error}=await db.from("affiliate_profiles").insert(payload);if(error)return message("affiliateApplyMessage",error.message==="The creator invitation code is invalid or inactive."?error.message:(error.code==="23505"?"An affiliate application already exists for this account.":error.message),true);await loadProfile();message("affiliateApplyMessage","Application submitted. Noble will verify your public audience and approve eligible creators.");});
$("generateAffiliateLink").addEventListener("click",()=>{if(!profile||profile.status!=="approved")return;const id=$("affiliateProductSelect").value;if(!id)return message("affiliatePayoutMessage","Choose an eligible product first.",true);const link=new URL("product.html",window.location.href);link.searchParams.set("id",id);link.searchParams.set("ref",profile.referral_code);$("affiliateLinkOutput").value=link.toString();});
$("copyAffiliateCode").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(profile.referral_code);message("affiliatePayoutMessage","Referral code copied.");}catch(_){message("affiliatePayoutMessage","Select and copy your referral code.");}});
$("copyAffiliateLink").addEventListener("click",async()=>{const value=$("affiliateLinkOutput").value;if(!value)return;try{await navigator.clipboard.writeText(value);message("affiliatePayoutMessage","Affiliate link copied. Share it with your audience.");}catch(_){$("affiliateLinkOutput").select();message("affiliatePayoutMessage","Select and copy your affiliate link.");}});
$("copyCreatorInviteLink").addEventListener("click",async()=>{const value=$("creatorInviteLinkOutput").value;if(!value)return;try{await navigator.clipboard.writeText(value);message("affiliatePayoutMessage","Creator invitation link copied. Share it with other creators.");}catch(_){$("creatorInviteLinkOutput").select();message("affiliatePayoutMessage","Select and copy your creator invitation link.");}});
async function requestPayout(currency){if(!payoutDetails.some(item=>item.currency===currency))return message("affiliatePayoutMessage","Save your "+currency+" bank payout details before requesting payment.",true);const button=currency==="USD"?$("requestAffiliateUsdPayout"):$("requestAffiliatePayout");button.disabled=true;try{const{data,error}=await db.rpc("request_affiliate_payout",{p_currency:currency});if(error)throw error;message("affiliatePayoutMessage",currency+" payout request submitted. Noble will review it and update your payout status.");await loadDashboard();}catch(e){message("affiliatePayoutMessage",e.message||"We couldn't submit your payout request.",true);}finally{button.disabled=false;}}
$("affiliatePayoutCurrency").addEventListener("change",renderPayoutDetails);
$("affiliatePayoutDetailsForm").addEventListener("submit",async event=>{
  event.preventDefault();
  if(!user||profile?.status!=="approved")return;
  const currency=$("affiliatePayoutCurrency").value;
  const payload={
    user_id:user.id,currency,
    country:$("affiliatePayoutCountry").value.trim(),
    bank_name:$("affiliatePayoutBank").value.trim(),
    account_name:$("affiliatePayoutAccountName").value.trim(),
    account_number:$("affiliatePayoutAccountNumber").value.trim(),
    routing_code:$("affiliatePayoutRouting").value.trim()||null,
    swift_bic:$("affiliatePayoutSwift").value.trim().toUpperCase()||null,
    updated_at:new Date().toISOString()
  };
  if(payload.country.length<2||payload.bank_name.length<2||payload.account_name.length<2||payload.account_number.length<4)
    return message("affiliatePayoutDetailsMessage","Complete the country, bank, account holder and account number fields.",true);
  if(currency==="USD"&&!payload.routing_code&&!payload.swift_bic)
    return message("affiliatePayoutDetailsMessage","For USD payouts, enter a routing/sort code or a SWIFT/BIC code.",true);
  if(payload.swift_bic&&!/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(payload.swift_bic))
    return message("affiliatePayoutDetailsMessage","Enter a valid 8- or 11-character SWIFT/BIC code, or leave it blank.",true);
  const button=$("saveAffiliatePayoutDetails");button.disabled=true;
  try{
    const {error}=await db.from("affiliate_payout_details").upsert(payload,{onConflict:"user_id,currency"});
    if(error)throw error;
    message("affiliatePayoutDetailsMessage",currency+" payout details saved securely.");
    await loadPayoutDetails();
  }catch(error){message("affiliatePayoutDetailsMessage",error.message||"Payout details could not be saved.",true);}
  finally{button.disabled=false;}
});
$("requestAffiliatePayout").addEventListener("click",()=>requestPayout("NGN"));$("requestAffiliateUsdPayout").addEventListener("click",()=>requestPayout("USD"));
$("affiliateSignOut").addEventListener("click",async()=>{await db.auth.signOut();user=null;profile=null;authView();setAuthMode("login");});

async function loadCreatorVideoSubmissions(){
  const root=$("creatorVideoSubmissions");if(!root||!user)return;
  const{data,error}=await db.from("affiliate_creator_video_submissions")
    .select("platform,video_url,claimed_views,verified_views,status,reward_percent,submitted_at")
    .eq("affiliate_id",user.id).order("submitted_at",{ascending:false}).limit(20);
  root.replaceChildren();
  if(error){root.textContent="Video submissions are not available until the latest NobleRewards database update is installed.";return;}
  if(!data?.length){root.textContent="No video submissions yet.";return;}
  data.forEach(item=>{const row=document.createElement("p");row.className="affiliate-row";const a=document.createElement("a");a.href=item.video_url;a.target="_blank";a.rel="noopener noreferrer";a.textContent=item.platform+" video";const status=document.createElement("strong");status.textContent=" · "+item.status+" · "+Number(item.verified_views??item.claimed_views).toLocaleString("en-NG")+" views"+(item.status==="approved"?" · +"+item.reward_percent+"%":"");row.append(a,status);root.append(row);});
}
$("creatorVideoForm")?.addEventListener("submit",async event=>{
  event.preventDefault();if(!user||profile?.status!=="approved")return;
  const platform=$("creatorVideoPlatform").value,urlValue=$("creatorVideoUrl").value.trim(),views=Number($("creatorVideoViews").value);
  const minimum={YouTube:1000,Instagram:1000,TikTok:1500,Facebook:1500}[platform];
  if(!minimum||!/^https?:\/\//i.test(urlValue)||!Number.isSafeInteger(views)||views<minimum)
    return message("creatorVideoMessage","Enter a public video URL and meet the minimum views for the selected platform ("+(minimum||"select a platform")+") before submitting.",true);
  const button=event.submitter; if(button)button.disabled=true;
  try{
    const{error}=await db.from("affiliate_creator_video_submissions").insert({affiliate_id:user.id,platform,video_url:urlValue,claimed_views:views});
    if(error)throw error;
    message("creatorVideoMessage","Video submitted. Noble must verify the public view count before any advertising reward is approved.");
    $("creatorVideoForm").reset();await loadCreatorVideoSubmissions();
  }catch(error){message("creatorVideoMessage",error.message||"Video submission failed. If the video system is not installed yet, the database migration is still pending.",true);}
  finally{if(button)button.disabled=false;}
});

$("affiliateYear").textContent=new Date().getFullYear();
if(!db){message("affiliateAuthMessage","Marketplace connection unavailable.",true);}else{setAuthMode("login");Promise.all([loadSettings(),db.auth.getSession()]).then(async([_,session])=>{user=session.data.session?.user||null;authView();if(user)await loadProfile();});db.auth.onAuthStateChange((_event,session)=>{user=session?.user||null;loadProfile();});}
})();