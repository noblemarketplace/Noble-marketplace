(() => {
"use strict";
const byId=id=>document.getElementById(id);
function registration(step){
 const form=byId("vendorRegistrationForm"); if(!form)return;
 window.NobleVendorRegistration?.goToStep?.(step);
 form.scrollIntoView({behavior:"smooth",block:"center"});
 window.setTimeout(()=>(step===4?byId("vendorShopName"):byId("vendorCountry"))?.focus({preventScroll:true}),500);
}
function sellerAccess(){
 byId("seller-workspace")?.scrollIntoView({behavior:"smooth",block:"start"});
 window.setTimeout(()=>byId("sellerBtn")?.click(),450);
}
document.addEventListener("click",event=>{
 const card=event.target instanceof Element?event.target.closest("[data-journey]"):null;
 if(!card)return;
 event.preventDefault();event.stopPropagation();
 const n=Number(card.getAttribute("data-journey"));
 if(n===1)registration(1);else if(n===2)registration(4);else sellerAccess();
},true);
})();