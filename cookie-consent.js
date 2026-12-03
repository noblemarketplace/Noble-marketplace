/* Noble Marketplace privacy and cookie preferences */
(() => {
  "use strict";
  const KEY="noble_cookie_preferences_v1";
  const read=()=>{try{return JSON.parse(localStorage.getItem(KEY)||"null")}catch(_){return null}};
  const save=value=>{try{localStorage.setItem(KEY,JSON.stringify({...value,essential:true,updatedAt:new Date().toISOString(),version:1}));return true}catch(_){return false}};
  const existing=read();
  const backdrop=document.createElement("div");
  backdrop.className="cookie-backdrop";
  backdrop.id="nobleCookieBackdrop";
  backdrop.setAttribute("aria-hidden","true");
  backdrop.innerHTML=`
    <section class="cookie-panel" role="dialog" aria-modal="true" aria-labelledby="nobleCookieTitle">
      <div class="cookie-panel-head"><h2 id="nobleCookieTitle">Privacy &amp; cookie settings</h2></div>
      <p id="nobleCookieIntro">We use essential browser storage to keep Noble Marketplace working. You can choose whether to allow optional analytics and advertising storage. Your choice can be changed at any time.</p>
      <div class="cookie-actions" id="nobleCookieMainActions">
        <button class="cookie-action" type="button" data-cookie-action="accept">Accept all</button>
        <button class="cookie-action" type="button" data-cookie-action="reject">Reject optional cookies</button>
        <button class="cookie-action text" type="button" data-cookie-action="customise">Customise cookies</button>
      </div>
      <div id="nobleCookiePreferences" hidden>
        <details class="cookie-accordion" open>
          <summary>Essential storage <span class="cookie-always">Always on</span></summary>
          <p>Required for core site functions such as keeping your cookie choice, supporting secure sign-in sessions, and remembering necessary shopping or checkout state. These cannot be switched off in this panel.</p>
        </details>
        <details class="cookie-accordion">
          <summary>Analytics cookies <label class="cookie-toggle"><input id="nobleAnalyticsChoice" type="checkbox" aria-label="Allow optional analytics cookies"><span></span></label></summary>
          <p>Would allow measurement of how visitors use Noble so we can improve the website. Optional analytics are not activated by this setting today.</p>
        </details>
        <details class="cookie-accordion">
          <summary>Advertising cookies <label class="cookie-toggle"><input id="nobleAdsChoice" type="checkbox" aria-label="Allow optional advertising cookies"><span></span></label></summary>
          <p>Would allow advertising measurement or personalisation if Noble introduces those services. Third-party advertising cookies are not activated by this setting today.</p>
        </details>
        <button class="cookie-action" type="button" data-cookie-action="save">Confirm my choice</button>
        <button class="cookie-action text" type="button" data-cookie-action="back">Back</button>
      </div>
      <p style="margin:14px 0 0;font-size:10px">Read our <a href="privacy.html">Privacy &amp; Cookie Policy</a>. You can reopen these settings using the button at the bottom of the page.</p>
    </section>`;
  document.body.appendChild(backdrop);
  const openButton=document.createElement("button");
  openButton.type="button";openButton.className="cookie-setting-link";openButton.textContent="Privacy & cookies";
  openButton.setAttribute("aria-label","Open privacy and cookie settings");
  document.body.appendChild(openButton);
  const mainActions=backdrop.querySelector("#nobleCookieMainActions");
  const preferences=backdrop.querySelector("#nobleCookiePreferences");
  const analytics=backdrop.querySelector("#nobleAnalyticsChoice");
  const ads=backdrop.querySelector("#nobleAdsChoice");
  const close=()=>{backdrop.classList.remove("open");backdrop.setAttribute("aria-hidden","true");document.body.style.overflow="";};
  const open=(custom=false)=>{const choice=read()||{};analytics.checked=!!choice.analytics;ads.checked=!!choice.advertising;mainActions.hidden=custom;preferences.hidden=!custom;backdrop.classList.add("open");backdrop.setAttribute("aria-hidden","false");document.body.style.overflow="hidden";};
  const persist=(a,d)=>{if(save({analytics:a,advertising:d,essential:true})){close();openButton.textContent="Privacy & cookies";}};
  openButton.addEventListener("click",()=>open(true));
  backdrop.addEventListener("click",event=>{const action=event.target.closest("[data-cookie-action]")?.dataset.cookieAction;if(!action)return;
    if(action==="accept")persist(true,true);
    if(action==="reject")persist(false,false);
    if(action==="customise"){mainActions.hidden=true;preferences.hidden=false;}
    if(action==="save")persist(analytics.checked,ads.checked);
    if(action==="back"){preferences.hidden=true;mainActions.hidden=false;}
  });
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&backdrop.classList.contains("open")&&read())close();});
  if(!existing)open(false);
  window.NobleCookiePreferences={open:()=>open(true),get:()=>read()};
})();