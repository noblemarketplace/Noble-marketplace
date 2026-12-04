(() => {
"use strict";
const $=id=>document.getElementById(id);
const db=window.supabase?.createClient(window.NOBLE_SUPABASE_URL,window.NOBLE_SUPABASE_PUBLISHABLE_KEY);
let user=null,activeConversation=null,channel=null,conversations=[];
$("year").textContent=new Date().getFullYear();
const params=new URLSearchParams(location.search);
function note(id,text,error=false){const el=$(id);if(!el)return;el.textContent=text;el.style.color=error?"#b42335":"";}
function safeText(el,text){el.textContent=text||"";}
function escapeName(value){return String(value||"").replaceAll("_"," ");}
async function notifySupportMessage(conversationId,messageId){try{const {error}=await db.functions.invoke("noble-message-alert",{body:{conversation_id:conversationId,message_id:messageId}});if(error)console.warn("Noble admin message alert was not sent:",error.message||error);}catch(error){console.warn("Noble admin message alert was not sent:",error);}}
function cleanupChannel(){if(channel&&db)db.removeChannel(channel);channel=null;}
function titleFor(c){return c.conversation_type==="support"?(c.subject||"Noble Customer Support"):(c.product_title||"Buyer–seller conversation");}
function timeLabel(value){return value?new Date(value).toLocaleString():"";}
function showApp(){
 $("chatAuth").classList.toggle("hidden",!!user);
 $("chatApp").classList.toggle("hidden",!user);
 if(!user)$("pushSetup")?.classList.add("hidden");
}
function base64UrlToBytes(value){
 const padding="=".repeat((4-value.length%4)%4);
 const base64=(value+padding).replace(/-/g,"+").replace(/_/g,"/");
 const raw=atob(base64);
 return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
async function configurePushNotifications(){
 const setup=$("pushSetup"),button=$("enablePushButton");
 if(!setup||!button||!user)return;
 const {data:adminRecord,error}=await db.from("noble_admins").select("user_id").eq("user_id",user.id).maybeSingle();
 if(error||!adminRecord)return;
 setup.classList.remove("hidden");
 if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)||!window.NOBLE_VAPID_PUBLIC_KEY){
  note("pushSetupStatus","Push notifications are not supported in this browser or are not configured yet.",true);
  button.disabled=true;
  return;
 }
 if(Notification.permission==="denied"){
  note("pushSetupStatus","Notifications are blocked for Noble. Enable them in your iPhone Settings to continue.",true);
  button.disabled=true;
  return;
 }
 try{
  if(Notification.permission==="granted"){
   const registration=await navigator.serviceWorker.ready;
   const subscription=await registration.pushManager.getSubscription();
   if(subscription){
    note("pushSetupStatus","Push notifications are already enabled on this device.");
    button.textContent="Notifications enabled";
    button.disabled=true;
    return;
   }
  }
  note("pushSetupStatus","Enable alerts to receive new Noble Support messages on this device.");
 }catch(error){
  note("pushSetupStatus","Could not check this device's notification settings. Please try again.",true);
 }
}
async function enablePushNotifications(){
 const button=$("enablePushButton");
 button.disabled=true;
 note("pushSetupStatus","Requesting notification permission…");
 try{
  if(!user)throw new Error("Please sign in to your Noble admin account first.");
  const isAppleMobile=/iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isInstalled=window.matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
  if(isAppleMobile&&!isInstalled)throw new Error("Open Messages using the Noble Marketplace icon on your iPhone Home Screen. iPhone web push works from the installed app.");
  const permission=await Notification.requestPermission();
  if(permission!=="granted")throw new Error("Notification permission was not granted. You can enable it in your device settings.");
  const registration=await navigator.serviceWorker.ready;
  let subscription=await registration.pushManager.getSubscription();
  if(!subscription){
   subscription=await registration.pushManager.subscribe({
    userVisibleOnly:true,
    applicationServerKey:base64UrlToBytes(window.NOBLE_VAPID_PUBLIC_KEY)
   });
  }
  const {error}=await db.from("noble_push_subscriptions").upsert({
   user_id:user.id,
   endpoint:subscription.endpoint,
   subscription:subscription.toJSON(),
   updated_at:new Date().toISOString()
  },{onConflict:"endpoint"});
  if(error)throw error;
  note("pushSetupStatus","Success! This device is registered for Noble Support push notifications.");
  button.textContent="Notifications enabled";
 }catch(error){
  note("pushSetupStatus",error.message||"Could not enable notifications. Please try again.",true);
  button.disabled=false;
 }
}
async function openProductConversation(){
 const productId=params.get("product"),sellerId=params.get("seller");
 if(!productId||!sellerId||!user)return;
 const {data:existing}=await db.from("noble_conversations").select("id").eq("conversation_type","buyer_seller").eq("buyer_id",user.id).eq("seller_id",sellerId).eq("product_id",productId).order("created_at",{ascending:false}).limit(1).maybeSingle();
 let id=existing?.id;
 if(!id){
  const {data,error}=await db.from("noble_conversations").insert({conversation_type:"buyer_seller",buyer_id:user.id,seller_id:sellerId,product_id:productId}).select("id").single();
  if(error){note("chatAuthMessage","We couldn't start this conversation. "+error.message,true);return;}
  id=data.id;
 }
 history.replaceState({}, "", "messages.html?conversation="+encodeURIComponent(id));
 await loadConversations();
 await openConversation(id);
}
async function loadConversations(){
 const {data,error}=await db.from("noble_conversations").select("id,conversation_type,buyer_id,seller_id,product_id,subject,status,last_message_at,created_at").or("buyer_id.eq."+user.id+",seller_id.eq."+user.id).order("last_message_at",{ascending:false}).limit(100);
 if(error){$("chatConversationList").textContent="Unable to load conversations: "+error.message;return;}
 conversations=data||[];
 const productIds=[...new Set(conversations.map(c=>c.product_id).filter(Boolean))];
 const titles={};
 if(productIds.length){const result=await db.from("products").select("id,title").in("id",productIds);(result.data||[]).forEach(p=>titles[p.id]=p.title);}
 conversations.forEach(c=>c.product_title=titles[c.product_id]||"");
 const ids=conversations.map(c=>c.id);
 const readMap={},unreadCounts={};
 if(ids.length){
  const reads=await db.from("noble_conversation_reads").select("conversation_id,last_read_at").eq("user_id",user.id).in("conversation_id",ids);
  (reads.data||[]).forEach(r=>readMap[r.conversation_id]=Date.parse(r.last_read_at)||0);
  const messages=await db.from("noble_messages").select("conversation_id,sender_id,sender_type,created_at").in("conversation_id",ids).order("created_at",{ascending:false}).limit(1000);
  (messages.data||[]).forEach(m=>{if(m.sender_id!==user.id&&Date.parse(m.created_at)>(readMap[m.conversation_id]||0))unreadCounts[m.conversation_id]=(unreadCounts[m.conversation_id]||0)+1;});
 }
 const list=$("chatConversationList");list.replaceChildren();
 if(!conversations.length){const empty=document.createElement("div");empty.className="chat-empty";empty.textContent="No conversations yet. Contact a seller from a product page or start a support request above.";list.appendChild(empty);return;}
 conversations.forEach(c=>{
  const button=document.createElement("button");button.type="button";button.className="chat-conversation"+(activeConversation?.id===c.id?" active":"");
  const strong=document.createElement("strong");strong.textContent=titleFor(c);
  const small=document.createElement("small");small.textContent=(c.conversation_type==="support"?"Noble Support":"Marketplace chat")+" · "+escapeName(c.status)+" · "+timeLabel(c.last_message_at);
  button.append(strong,small);
  if(unreadCounts[c.id]){const badge=document.createElement("span");badge.className="chat-unread-badge";badge.textContent=unreadCounts[c.id]>99?"99+":String(unreadCounts[c.id]);button.appendChild(badge);}
  button.addEventListener("click",()=>openConversation(c.id));list.appendChild(button);
 });
}
async function renderMessages(){
 if(!activeConversation)return;
 const {data,error}=await db.from("noble_messages").select("id,conversation_id,sender_id,sender_type,body,attachment_path,attachment_name,created_at").eq("conversation_id",activeConversation.id).order("created_at",{ascending:true}).limit(300);
 if(error){$("chatMessages").textContent="Unable to load messages: "+error.message;return;}
 const wrap=$("chatMessages");wrap.replaceChildren();
 if(!data?.length){const empty=document.createElement("div");empty.className="chat-empty";empty.textContent="This conversation is ready. Send the first message.";wrap.appendChild(empty);}
 for(const message of data||[]){
  const bubble=document.createElement("article");bubble.className="chat-bubble"+(message.sender_type==="noble_bot"?" noble-bot-bubble":(message.sender_id===user.id?" mine":""));
  if(message.attachment_path){const {data:signed}=await db.storage.from("noble-chat-attachments").createSignedUrl(message.attachment_path,1800);if(signed?.signedUrl){const img=document.createElement("img");img.className="chat-attachment";img.src=signed.signedUrl;img.alt=message.attachment_name||"Chat attachment";bubble.appendChild(img);}}
  if(message.body){const body=document.createElement("p");body.textContent=message.body;bubble.appendChild(body);}
  const time=document.createElement("time");time.textContent=(message.sender_type==="noble_bot"?"Noble Bot":(message.sender_id===user.id?"You":(activeConversation.conversation_type==="support"?"Noble Customer Support":"Message"))) +" · "+timeLabel(message.created_at);bubble.appendChild(time);wrap.appendChild(bubble);
 }
 wrap.scrollTop=wrap.scrollHeight;
}
function otherChatParticipant(){
 if(!activeConversation||activeConversation.conversation_type!=="buyer_seller")return null;
 return activeConversation.buyer_id===user.id?activeConversation.seller_id:activeConversation.buyer_id;
}
let currentChatBlocks=[];
async function refreshChatSafety(){
 const actions=$("chatSafetyActions"),panel=$("chatSafetyReportPanel"),status=$("chatSafetyStatus");
 if(!actions||!activeConversation||activeConversation.conversation_type!=="buyer_seller"){
  actions?.classList.add("hidden");panel?.classList.add("hidden");if(status)status.textContent="";return;
 }
 actions.classList.remove("hidden");
 const other=otherChatParticipant();
 const {data,error}=await db.from("noble_user_blocks").select("blocker_id,blocked_user_id")
  .or("blocker_id.eq."+user.id+",blocked_user_id.eq."+user.id);
 if(error){currentChatBlocks=[];if(error.code==="PGRST205"||error.code==="42P01"){actions.classList.add("hidden");status.textContent="Chat safety controls are awaiting activation. Existing messaging remains available.";return;}$("chatCompose").classList.add("hidden");status.textContent="Chat safety status could not be checked. Messaging is paused until you refresh.";return;}
 currentChatBlocks=data||[];
 const blockedByMe=currentChatBlocks.some(b=>b.blocker_id===user.id&&b.blocked_user_id===other);
 const blockedByThem=currentChatBlocks.some(b=>b.blocker_id===other&&b.blocked_user_id===user.id);
 $("chatBlockButton").textContent=blockedByMe?"Unblock user":"Block user";
 const blocked=blockedByMe||blockedByThem;
 $("chatCompose").classList.toggle("hidden",activeConversation.status==="closed"||blocked);
 status.textContent=blockedByMe?"You blocked this participant. Unblock them to send another message.":blockedByThem?"This participant has blocked this account. Messaging is unavailable.":"Use Report conversation to alert Noble to suspicious or abusive behaviour.";
 panel.classList.add("hidden");
}
async function toggleChatBlock(){
 const other=otherChatParticipant();if(!other)return;
 const existing=currentChatBlocks.find(b=>b.blocker_id===user.id&&b.blocked_user_id===other);
 const button=$("chatBlockButton");button.disabled=true;
 try{
  if(existing){
   const {error}=await db.from("noble_user_blocks").delete().eq("blocker_id",user.id).eq("blocked_user_id",other);
   if(error)throw error;
   note("chatSafetyStatus","You have unblocked this participant.");
  }else{
   const {error}=await db.from("noble_user_blocks").insert({blocker_id:user.id,blocked_user_id:other,reason:"Blocked from Noble Marketplace conversation"});
   if(error)throw error;
   note("chatSafetyStatus","This participant is blocked. New messages and new conversations between these accounts are prevented.");
  }
  await refreshChatSafety();
 }catch(error){note("chatSafetyStatus",error.message||"We couldn't update the block setting.",true);}
 finally{button.disabled=false;}
}
async function submitChatReport(event){
 event.preventDefault();const other=otherChatParticipant();if(!other||!activeConversation)return;
 const reason=$("chatSafetyReason").value,details=$("chatSafetyDetails").value.trim();
 if(!reason||details.length<10){note("chatSafetyReportMessage","Choose a reason and provide at least 10 characters of detail.",true);return;}
 const button=$("chatSafetyReportForm").querySelector('button[type="submit"]');button.disabled=true;
 try{
  const {error}=await db.from("noble_conversation_reports").insert({
   conversation_id:activeConversation.id,reporter_id:user.id,reported_user_id:other,reason,details
  });
  if(error)throw error;
  note("chatSafetyReportMessage","Your report has been sent to Noble for review.");
  $("chatSafetyDetails").value="";
  $("chatSafetyReportPanel").classList.add("hidden");
 }catch(error){note("chatSafetyReportMessage",error.message||"We couldn't submit your report.",true);}
 finally{button.disabled=false;}
}
async function markConversationRead(id){
 if(!user||!id)return;
 await db.from("noble_conversation_reads").upsert({
  conversation_id:id,user_id:user.id,last_read_at:new Date().toISOString()
 },{onConflict:"conversation_id,user_id"});
}
async function openConversation(id){
 const conversation=conversations.find(c=>c.id===id);
 if(!conversation)return;
 activeConversation=conversation;cleanupChannel();
 $("chatRoomTitle").textContent=titleFor(conversation);
 $("chatRoomSubtitle").textContent=(conversation.conversation_type==="support"?"Noble Customer Support":"Private buyer–seller conversation")+" · "+escapeName(conversation.status);
 $("chatCompose").classList.toggle("hidden",conversation.status==="closed");
 $("nobleBotPanel")?.classList.toggle("hidden",conversation.status==="closed");
 await refreshChatSafety();
 await markConversationRead(id);
 await renderMessages();await loadConversations();
 channel=db.channel("noble-chat-"+id).on("postgres_changes",{event:"INSERT",schema:"public",table:"noble_messages",filter:"conversation_id=eq."+id},async payload=>{
  if(payload.new?.sender_id!==user.id){await renderMessages();await markConversationRead(id);}
  await loadConversations();
 }).subscribe();
}
async function createSupportRequest(event){
 event.preventDefault();
 const subject=$("supportSubject").value.trim(),body=$("supportFirstMessage").value.trim();
 if(!subject||!body)return;
 const button=$("supportTicketForm").querySelector("button");button.disabled=true;note("supportCreateMessage","Creating your support conversation…");
 const {data:conversation,error}=await db.from("noble_conversations").insert({conversation_type:"support",buyer_id:user.id,subject}).select("id").single();
 if(error){note("supportCreateMessage","Could not create request: "+error.message,true);button.disabled=false;return;}
 const {data:firstMessage,error:messageError}=await db.from("noble_messages").insert({conversation_id:conversation.id,sender_id:user.id,body}).select("id").single();
 if(messageError){note("supportCreateMessage","Your request was created, but the first message did not send. Open it below and try again.",true);button.disabled=false;await loadConversations();return;}
 $("supportTicketForm").reset();note("supportCreateMessage","Your request has been sent to Noble Support.");await notifySupportMessage(conversation.id,firstMessage.id);
 button.disabled=false;await loadConversations();await openConversation(conversation.id);
}
async function sendMessage(event){
 event.preventDefault();if(!activeConversation)return;
 const body=$("chatMessageText").value.trim(),file=$("chatAttachment").files[0];
 if(!body&&!file)return;
 if(file&&(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024)){note("chatSendStatus","Choose a JPG, PNG or WebP image up to 5 MB.",true);return;}
 const button=$("chatSendButton");button.disabled=true;note("chatSendStatus","Sending…");
 let attachmentPath=null;
 try{
  if(file){const clean=file.name.toLowerCase().replace(/[^a-z0-9._-]/g,"-").slice(-80);attachmentPath=activeConversation.id+"/"+crypto.randomUUID()+"-"+clean;const {error}=await db.storage.from("noble-chat-attachments").upload(attachmentPath,file,{upsert:false,contentType:file.type});if(error)throw error;}
  const {data:sentMessage,error}=await db.from("noble_messages").insert({conversation_id:activeConversation.id,sender_id:user.id,body,attachment_path:attachmentPath,attachment_name:file?.name||null,attachment_mime:file?.type||null}).select("id").single();
  if(error)throw error;
  if(activeConversation.conversation_type==="support")await notifySupportMessage(activeConversation.id,sentMessage.id);
  $("chatMessageText").value="";$("chatAttachment").value="";note("chatSendStatus","");await renderMessages();await loadConversations();
 }catch(error){note("chatSendStatus","Message not sent: "+(error.message||"Please try again."),true);}
 finally{button.disabled=false;}
}

async function askNobleBot(event){
 event.preventDefault();
 if(!activeConversation||activeConversation.status==="closed")return;
 const prompt=$("nobleBotPrompt").value.trim();
 if(!prompt)return;
 const button=$("nobleBotSendButton");button.disabled=true;note("nobleBotStatus","Noble Bot is preparing a reply…");
 try{
  const {data,error}=await db.functions.invoke("noble-chat-bot",{body:{conversation_id:activeConversation.id,prompt}});
  if(error){
   let detail=data?.error||error.message||"Noble Bot is unavailable.";
   if(error.context&&typeof error.context.json==="function"){try{const body=await error.context.json();if(body?.error)detail=body.error;}catch(_){}}
   throw new Error(detail);
  }
  if(!data?.success)throw new Error(data?.error||"Noble Bot could not reply.");
  $("nobleBotPrompt").value="";
  note("nobleBotStatus","Reply added to this conversation.");
  await renderMessages();await loadConversations();
 }catch(error){note("nobleBotStatus",error.message||"Noble Bot is temporarily unavailable.",true);}
 finally{button.disabled=false;}
}

async function signIn(event){
 event.preventDefault();note("chatAuthMessage","Signing in…");
 const {data,error}=await db.auth.signInWithPassword({email:$("chatEmail").value.trim(),password:$("chatPassword").value});
 if(error){note("chatAuthMessage",error.message,true);return;}
 user=data.user;showApp();await configurePushNotifications();await loadConversations();await openProductConversation();
 const wanted=params.get("conversation");if(wanted)await openConversation(wanted);
}
async function start(){
 if(!db){$("chatAuth").classList.remove("hidden");note("chatAuthMessage","Marketplace connection is unavailable. Please try again later.",true);return;}
 const {data}=await db.auth.getSession();user=data.session?.user||null;showApp();
 $("chatAuthForm").addEventListener("submit",signIn);
 $("supportTicketForm").addEventListener("submit",createSupportRequest);
 $("chatCompose").addEventListener("submit",sendMessage);
 $("nobleBotForm")?.addEventListener("submit",askNobleBot);
 $("enablePushButton")?.addEventListener("click",enablePushNotifications);
 $("chatBlockButton")?.addEventListener("click",toggleChatBlock);
 $("chatReportButton")?.addEventListener("click",()=>$("chatSafetyReportPanel")?.classList.remove("hidden"));
 $("chatSafetyReportCancel")?.addEventListener("click",()=>$("chatSafetyReportPanel")?.classList.add("hidden"));
 $("chatSafetyReportForm")?.addEventListener("submit",submitChatReport);
 $("chatSignOut").addEventListener("click",async()=>{cleanupChannel();await db.auth.signOut();user=null;activeConversation=null;showApp();});
 if(user){await configurePushNotifications();await loadConversations();await openProductConversation();const wanted=params.get("conversation");if(wanted)await openConversation(wanted);}
 db.auth.onAuthStateChange(async(event,session)=>{if(event==="SIGNED_OUT"){user=null;activeConversation=null;cleanupChannel();showApp();}else if(event==="SIGNED_IN"&&session?.user){user=session.user;showApp();await configurePushNotifications();await loadConversations();}});
}
start().catch(error=>note("chatAuthMessage",error.message||"Could not open Messages.",true));
})();
