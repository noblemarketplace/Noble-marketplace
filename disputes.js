(() => {
"use strict";
const $=id=>document.getElementById(id);
const db=window.supabase?.createClient(window.NOBLE_SUPABASE_URL,window.NOBLE_SUPABASE_PUBLISHABLE_KEY);
let user=null,selected=null,reports=[];
function el(tag,value,className){const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(className)n.className=className;return n;}
function status(text,bad=false){$("disputeGlobalStatus").textContent=text||"";$("disputeGlobalStatus").style.color=bad?"#c84d60":"#D4AF37";}
function esc(value){return String(value??"");}
function showLogin(message=""){ $("disputeLogin").classList.remove("hidden");$("disputeApp").classList.add("hidden");$("disputeLoginStatus").textContent=message;}
async function verifyAdmin(){
 const {data,error}=await db.auth.getSession();user=data.session?.user||null;
 if(!user){showLogin("Sign in with your Noble administrator account.");return false;}
 const {data:record,error:adminError}=await db.from("noble_admins").select("user_id").eq("user_id",user.id).maybeSingle();
 if(adminError||!record){showLogin("This account is not authorized to access the dispute centre.");return false;}
 $("disputeLogin").classList.add("hidden");$("disputeApp").classList.remove("hidden");return true;
}
async function loadReports(){
 const filter=$("disputeFilter").value;
 let query=db.from("buyer_reports").select("id,order_id,order_item_id,buyer_id,seller_id,product_id,reason,details,status,seller_response,seller_response_at,admin_note,resolution,created_at,updated_at,buyer:profiles!buyer_reports_buyer_id_fkey(full_name),seller:profiles!buyer_reports_seller_id_fkey(full_name),product:products!buyer_reports_product_id_fkey(title)").order("created_at",{ascending:false}).limit(300);
 if(filter!=="all")query=query.eq("status",filter);
 const {data,error}=await query;if(error)throw error;reports=data||[];
 const list=$("disputeList");list.replaceChildren();
 if(!reports.length){list.append(el("p","No buyer reports in this filter.","muted"));$("disputeDetail").replaceChildren(el("h2","No case selected"));selected=null;return;}
 reports.forEach(report=>{
  const button=el("button",undefined,"dispute-item"+(selected?.id===report.id?" active":""));button.type="button";button.dataset.reportId=report.id;
  const buyer=Array.isArray(report.buyer)?report.buyer[0]:report.buyer;
  const product=Array.isArray(report.product)?report.product[0]:report.product;
  button.append(el("strong",product?.title||"Product report"),el("small",String(report.reason).replaceAll("_"," ")+" · "+String(report.status).replaceAll("_"," ")),el("small","Buyer: "+(buyer?.full_name||report.buyer_id.slice(0,8))+" · "+new Date(report.created_at).toLocaleString()));
  button.addEventListener("click",()=>openReport(report.id));list.append(button);
 });
 if(selected&&reports.some(r=>r.id===selected.id))await openReport(selected.id);else await openReport(reports[0].id);
}
async function openReport(id){
 selected=reports.find(r=>r.id===id);if(!selected)return;
 const box=$("disputeDetail");box.replaceChildren();
 const buyer=Array.isArray(selected.buyer)?selected.buyer[0]:selected.buyer;
 const seller=Array.isArray(selected.seller)?selected.seller[0]:selected.seller;
 const product=Array.isArray(selected.product)?selected.product[0]:selected.product;
 box.append(el("h2",product?.title||"Product report"),el("p","Case reference: "+selected.id));
 box.append(el("p","Order: "+selected.order_id),el("p","Buyer: "+(buyer?.full_name||selected.buyer_id)),el("p","Seller: "+(seller?.full_name||selected.seller_id)));
 box.append(el("p","Complaint: "+String(selected.reason).replaceAll("_"," ")),el("p",selected.details));
 if(selected.seller_response)box.append(el("p","Seller response: "+selected.seller_response));
 const evidenceTitle=el("h3","Evidence");box.append(evidenceTitle);
 const evidenceBox=el("div",undefined,"dispute-evidence");box.append(evidenceBox);
 const {data:evidence,error:evidenceError}=await db.from("buyer_report_evidence").select("file_path,file_name,mime_type,created_at").eq("report_id",id).order("created_at");
 if(evidenceError)evidenceBox.append(el("p","Could not load evidence: "+evidenceError.message));
 else if(!evidence?.length)evidenceBox.append(el("p","No photos were attached."));
 else for(const item of evidence){const {data:signed}=await db.storage.from("noble-dispute-evidence").createSignedUrl(item.file_path,900);if(signed?.signedUrl){const a=el("a",item.file_name);a.href=signed.signedUrl;a.target="_blank";a.rel="noopener noreferrer";evidenceBox.append(a);}}
 const statusLabel=el("label","Case status");const statusSelect=el("select");statusSelect.id="caseStatus";
 ["submitted","under_review","awaiting_seller","resolved","rejected"].forEach(value=>{const o=el("option",value.replaceAll("_"," "));o.value=value;o.selected=value===selected.status;statusSelect.append(o)});
 const resolutionLabel=el("label","Recorded outcome");const resolution=el("select");resolution.id="caseResolution";
 [["","No outcome recorded"],["refund_approved","Refund approved"],["replacement","Replacement"],["seller_warned","Seller warned"],["seller_restricted","Seller restricted"],["no_violation","No violation found"],["other","Other"]].forEach(([value,label])=>{const o=el("option",label);o.value=value;o.selected=value===(selected.resolution||"");resolution.append(o)});
 const noteLabel=el("label","Private Noble admin note");const noteInput=el("textarea");noteInput.id="caseAdminNote";noteInput.rows=3;noteInput.maxLength=3000;noteInput.value=selected.admin_note||"";noteInput.placeholder="Internal investigation notes or decision details…";
 const save=el("button","Save case update","primary-btn");save.type="button";save.addEventListener("click",saveCase);
 box.append(statusLabel,statusSelect,resolutionLabel,resolution,noteLabel,noteInput,save);
 box.append(el("h3","Case conversation"));
 const thread=el("div",undefined,"dispute-thread");thread.id="caseThread";box.append(thread);
 const replyForm=el("form");replyForm.id="caseReplyForm";const reply=el("textarea");reply.id="caseReply";reply.rows=3;reply.maxLength=3000;reply.required=true;reply.placeholder="Send a message visible to the buyer and seller…";reply.style.cssText="width:100%;padding:10px;border-radius:8px";
 const send=el("button","Send case message","primary-btn");send.type="submit";replyForm.append(reply,send);replyForm.addEventListener("submit",sendCaseMessage);box.append(replyForm);
 await loadCaseMessages(id,thread);
 const refreshList=$("disputeList");refreshList.querySelectorAll(".dispute-item").forEach(b=>b.classList.toggle("active",b.dataset.reportId===selected.id));
}
async function saveCase(){
 const patch={status:$("caseStatus").value,resolution:$("caseResolution").value||null,admin_note:$("caseAdminNote").value.trim()||null,updated_at:new Date().toISOString()};
 if(["resolved","rejected"].includes(patch.status))patch.resolved_at=new Date().toISOString();else patch.resolved_at=null;
 const {error}=await db.from("buyer_reports").update(patch).eq("id",selected.id);
 if(error){status("Could not save case: "+error.message,true);return;}
 status("Case updated.");await loadReports();
}
async function loadCaseMessages(id,thread){
 const {data,error}=await db.from("buyer_report_messages").select("id,sender_id,body,created_at").eq("report_id",id).order("created_at");
 thread.replaceChildren();
 if(error){thread.append(el("p","Could not load case messages: "+error.message));return;}
 if(!data?.length){thread.append(el("p","No case messages yet."));return;}
 data.forEach(message=>{const item=el("article",undefined,"dispute-message");item.append(el("p",message.body),el("small",(message.sender_id===user.id?"You":"Case participant")+" · "+new Date(message.created_at).toLocaleString()));thread.append(item)});
}
async function sendCaseMessage(event){
 event.preventDefault();const body=$("caseReply").value.trim();if(!body)return;
 const {error}=await db.from("buyer_report_messages").insert({report_id:selected.id,sender_id:user.id,body});
 if(error){status("Message not sent: "+error.message,true);return;}
 $("caseReply").value="";status("Case message sent.");
 await loadCaseMessages(selected.id,$("caseThread"));
}
async function start(){
 if(!db){showLogin("Marketplace connection is unavailable.");return;}
 if(await verifyAdmin())await loadReports();
 $("disputeLoginForm").addEventListener("submit",async event=>{event.preventDefault();const {data,error}=await db.auth.signInWithPassword({email:$("disputeEmail").value.trim(),password:$("disputePassword").value});if(error){showLogin(error.message);return;}user=data.user;if(await verifyAdmin())await loadReports()});
 $("refreshDisputes").addEventListener("click",()=>loadReports().catch(e=>status(e.message,true)));
 $("disputeFilter").addEventListener("change",()=>loadReports().catch(e=>status(e.message,true)));
 db.auth.onAuthStateChange(async(_event,session)=>{user=session?.user||null;if(!user)showLogin("Your administrator session has ended.")});
}
start().catch(error=>status(error.message||"Unable to open the dispute centre.",true));
})();