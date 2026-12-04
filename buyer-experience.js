/* Noble Marketplace buyer navigation and compact shopping controls */
(() => {
  "use strict";
  const $ = (selector, root=document) => root.querySelector(selector);
  const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
  const search = $("#buyerSearchInput"), existingSearch = $("#searchInput");
  const promoVideo = $("#buyerPromoVideo"), soundButton = $("#buyerPromoSound"), playbackButton = $("#buyerPromoPlayback");
  const youBackdrop = $("#buyerYouBackdrop"), youButton = $("#buyerYouButton"), youClose = $("#buyerYouClose");
  const categoriesButton = $("#buyerCategoriesButton"), categoriesPage = $("#categories"), homeButton = $(".buyer-bottom-nav a[href=\"#home\"]");
  function goToShop(){ $("#shop")?.scrollIntoView({behavior:"smooth",block:"start"}); existingSearch?.focus({preventScroll:true}); }
  categoriesButton?.addEventListener("click",event=>{event.preventDefault();categoriesPage?.classList.toggle("open");if(categoriesPage?.classList.contains("open"))categoriesPage.scrollIntoView({behavior:"smooth",block:"start"});else $("#home")?.scrollIntoView({behavior:"smooth",block:"start"});});
  homeButton?.addEventListener("click",()=>categoriesPage?.classList.remove("open"));
  function applyCategory(category){
    const card = $$(".category-card[data-category]").find(node=>node.dataset.category===category);
    if(card) card.click();
    $("#shop")?.scrollIntoView({behavior:"smooth",block:"start"});
  }
  if(search && existingSearch){
    search.addEventListener("input",()=>{existingSearch.value=search.value;existingSearch.dispatchEvent(new Event("input",{bubbles:true}));});
    search.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();goToShop();}});
    $("#buyerSearchButton")?.addEventListener("click",goToShop);
  }
  $$(".buyer-category-chip").forEach(button=>button.addEventListener("click",()=>applyCategory(button.dataset.category)));
  const tabs=$$(".buyer-section-tabs button");
  tabs.forEach(button=>button.addEventListener("click",()=>{
    tabs.forEach(item=>item.classList.toggle("active",item===button));
    const action=button.dataset.buyerFilter;
    if(action==="all"){if(existingSearch)existingSearch.value="";if(search)search.value="";const condition=$("#conditionFilter");if(condition)condition.value="";const sort=$("#sortFilter");if(sort)sort.value="newest";const selected=$(".category-card.selected");selected?.click();existingSearch?.dispatchEvent(new Event("input",{bubbles:true}));$("#shop")?.scrollIntoView({behavior:"smooth",block:"start"});}
    else if(action==="new"){const sort=$("#sortFilter");if(sort){sort.value="newest";sort.dispatchEvent(new Event("change",{bubbles:true}));}$("#shop")?.scrollIntoView({behavior:"smooth",block:"start"});}
    else if(action==="rated")$("#recommendations")?.scrollIntoView({behavior:"smooth",block:"start"});
    else if(action==="vehicles")applyCategory("Cars & Trucks");
    else if(action==="property")applyCategory("Real Estate");
  }));
  if(promoVideo){
    const play=()=>promoVideo.play().then(()=>{if(playbackButton)playbackButton.textContent="Pause advert";}).catch(()=>{const status=$("#buyerPromoStatus");if(status)status.textContent="Tap Play to start the advert";if(playbackButton)playbackButton.textContent="Play advert";});
    if(document.visibilityState==="visible")play();
    document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&promoVideo.paused)play();});
  }
  playbackButton?.addEventListener("click",()=>{if(!promoVideo)return;if(promoVideo.paused){promoVideo.play().then(()=>{playbackButton.textContent="Pause advert";}).catch(()=>{playbackButton.textContent="Play advert";});}else{promoVideo.pause();playbackButton.textContent="Play advert";}});
  soundButton?.addEventListener("click",()=>{if(!promoVideo)return;promoVideo.muted=!promoVideo.muted;soundButton.textContent=promoVideo.muted?"Sound off":"Sound on";soundButton.setAttribute("aria-pressed",String(!promoVideo.muted));});
  function openYou(){if(!youBackdrop)return;youBackdrop.classList.add("open");youBackdrop.setAttribute("aria-hidden","false");document.body.style.overflow="hidden";youClose?.focus();}
  function closeYou(){youBackdrop?.classList.remove("open");youBackdrop?.setAttribute("aria-hidden","true");document.body.style.overflow="";youButton?.focus();}
  youButton?.addEventListener("click",openYou);youClose?.addEventListener("click",closeYou);
  youBackdrop?.addEventListener("click",event=>{if(event.target===youBackdrop)closeYou();});
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&youBackdrop?.classList.contains("open"))closeYou();});
  $$("[data-close-you]").forEach(link=>link.addEventListener("click",closeYou));
  $("#buyerYouSignIn")?.addEventListener("click",()=>{$("#accountBtn")?.click();closeYou();});
  const cartCount=$("#buyerBottomCartCount"),headerCart=$("[data-cart-count]");
  function updateCartCount(){const count=window.NobleCart?.get?.().reduce((sum,item)=>sum+item.quantity,0)||0;if(cartCount){cartCount.textContent=String(count);cartCount.hidden=count<1;}}
  updateCartCount();window.addEventListener("storage",updateCartCount);
  if(headerCart)new MutationObserver(updateCartCount).observe(headerCart,{childList:true,characterData:true,subtree:true});
})();