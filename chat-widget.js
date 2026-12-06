(() => {
"use strict";
if(document.getElementById("nobleSupportWidget"))return;
const url=window.NOBLE_SUPABASE_URL,key=window.NOBLE_SUPABASE_PUBLISHABLE_KEY;
const style=document.createElement("style");
style.textContent="#nobleSupportWidget{position:fixed;right:18px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:9998;font-family:inherit}#nobleSupportToggle{border:0;border-radius:30px;padding:14px 18px;background:#4d2ca4;color:#fff;font-weight:800;box-shadow:0 8px 28px #24134b55;cursor:pointer}#nobleSupportPanel{display:none;width:min(340px,calc(100vw - 30px));max-height:calc(100dvh - 105px - env(safe-area-inset-bottom,0px));overflow-y:auto;margin-bottom:10px;padding:17px;background:#fff;color:#211a2e;border:1px solid #e4dcef;border-radius:16px;box-shadow:0 12px 40px #21133b33}#nobleSupportPanel.open{display:block}#nobleSupportPanel h3{margin:0 0 5px;font-size:17px}#nobleSupportPanel p{font-size:12px;color:#6b6474;line-height:1.5}#nobleSupportPanel input,#nobleSupportPanel textarea{width:100%;padding:10px;margin:6px 0;border:1px solid #ddd5ed;border-radius:9px;font:inherit;color:#211a2e}#nobleSupportPanel textarea{min-height:82px;resize:vertical}#nobleSupportPanel button{border:0;border-radius:9px;padding:11px 13px;background:#4d2ca4;color:white;font-weight:750;cursor:pointer}#nobleSupportPanel button:disabled{opacity:.5}#nobleSupportStatus{font-size:12px;min-height:18px;color:#4d2ca4}@media(max-width:600px){#nobleSupportWidget{right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px))}#nobleSupportToggle{padding:10px 13px;font-size:12px}#nobleSupportPanel{width:min(320px,calc(100vw - 24px));padding:14px}}";
document.head.appendChild(style);
const root=document.createElement("div");root.id="nobleSupportWidget";
const panel=document.createElement("section");panel.id="nobleSupportPanel";panel.setAttribute("aria-label","Noble Customer Support");
panel.innerHTML='<h3>Chat with Noble Support</h3><p>Send our team a message about an order, payment, delivery or account issue. Sign in is required.</p><form id="nobleSupportForm"><input id="nobleSupportSubject" maxlength="140" placeholder="What do you need help with?" required><textarea id="nobleSupportBody" maxlength="4000" placeholder="Write your message…" required></textarea><button id="nobleSupportSend" type="submit">Send to Noble Support</button></form><p id="nobleSupportStatus" role="status"></p><a href="messages.html">Open Messages and view replies →</a>';
const toggle=document.createElement("button");toggle.id="nobleSupportToggle";toggle.type="button";toggle.textContent="Chat with Noble Support";
toggle.addEventListener("click",()=>panel.classList.toggle("open"));
root.append(panel,toggle);document.body.appendChild(root);
panel.querySelector("#nobleSupportForm").addEventListener("submit",async event=>{
 event.preventDefault();const status=panel.querySelector("#nobleSupportStatus"),button=panel.querySelector("#nobleSupportSend");
 if(!window.supabase||!url||!key){status.textContent="Support is temporarily unavailable.";return;}
 const client=window.supabase.createClient(url,key);button.disabled=true;status.textContent="Sending your request…";
 try{
  const {data:sessionData}=await client.auth.getSession();const user=sessionData.session?.user;
  if(!user){status.textContent="Please sign in first. Opening Messages…";location.href="messages.html?type=support";return;}
  const subject=panel.querySelector("#nobleSupportSubject").value.trim(),body=panel.querySelector("#nobleSupportBody").value.trim();
  let {data:existing}=await client.from("noble_conversations").select("id").eq("conversation_type","support").eq("buyer_id",user.id).in("status",["open","in_progress"]).order("last_message_at",{ascending:false}).limit(1).maybeSingle();
  let conversationId=existing?.id;
  if(!conversationId){const {data,error}=await client.from("noble_conversations").insert({conversation_type:"support",buyer_id:user.id,subject}).select("id").single();if(error)throw error;conversationId=data.id;}
  const {error}=await client.from("noble_messages").insert({conversation_id:conversationId,sender_id:user.id,body});if(error)throw error;
  panel.querySelector("#nobleSupportForm").reset();status.textContent="Message sent. Noble Support will reply in your Messages inbox.";
  let link=panel.querySelector("#nobleSupportContinue");if(!link){link=document.createElement("a");link.id="nobleSupportContinue";panel.appendChild(link);}link.href="messages.html?conversation="+encodeURIComponent(conversationId);link.textContent="Continue this conversation →";
 }catch(error){status.textContent="Could not send: "+(error.message||"Please try again.");}
 finally{button.disabled=false;}
});
})();