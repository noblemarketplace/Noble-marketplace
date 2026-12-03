(() => {
  "use strict";

  const COUNTRY_STORAGE_KEY = "noble_marketplace_country_v1";
  const RATE_STORAGE_KEY = "noble_marketplace_ngn_rates_v1";
  const FALLBACK_COUNTRIES = [
    { code: "NG", name: "Nigeria", currency: "NGN" },
    { code: "US", name: "United States", currency: "USD" },
    { code: "GB", name: "United Kingdom", currency: "GBP" },
    { code: "CA", name: "Canada", currency: "CAD" },
    { code: "AU", name: "Australia", currency: "AUD" },
    { code: "DE", name: "Germany", currency: "EUR" },
    { code: "FR", name: "France", currency: "EUR" },
    { code: "IE", name: "Ireland", currency: "EUR" },
    { code: "GH", name: "Ghana", currency: "GHS" },
    { code: "KE", name: "Kenya", currency: "KES" },
    { code: "ZA", name: "South Africa", currency: "ZAR" },
    { code: "IN", name: "India", currency: "INR" },
    { code: "AE", name: "United Arab Emirates", currency: "AED" },
    { code: "SA", name: "Saudi Arabia", currency: "SAR" },
    { code: "EG", name: "Egypt", currency: "EGP" },
    { code: "CN", name: "China", currency: "CNY" },
    { code: "JP", name: "Japan", currency: "JPY" },
    { code: "SG", name: "Singapore", currency: "SGD" },
    { code: "NZ", name: "New Zealand", currency: "NZD" },
    { code: "CH", name: "Switzerland", currency: "CHF" },
    { code: "BR", name: "Brazil", currency: "BRL" },
    { code: "MX", name: "Mexico", currency: "MXN" },
    { code: "SE", name: "Sweden", currency: "SEK" },
    { code: "NO", name: "Norway", currency: "NOK" },
    { code: "DK", name: "Denmark", currency: "DKK" },
    { code: "PK", name: "Pakistan", currency: "PKR" },
    { code: "BD", name: "Bangladesh", currency: "BDT" },
    { code: "UG", name: "Uganda", currency: "UGX" },
    { code: "TZ", name: "Tanzania", currency: "TZS" },
    { code: "RW", name: "Rwanda", currency: "RWF" },
    { code: "ET", name: "Ethiopia", currency: "ETB" },
    { code: "MA", name: "Morocco", currency: "MAD" },
    { code: "TR", name: "Türkiye", currency: "TRY" },
    { code: "KR", name: "South Korea", currency: "KRW" },
    { code: "TH", name: "Thailand", currency: "THB" },
    { code: "MY", name: "Malaysia", currency: "MYR" },
    { code: "ID", name: "Indonesia", currency: "IDR" },
    { code: "PH", name: "Philippines", currency: "PHP" },
    { code: "HK", name: "Hong Kong", currency: "HKD" },
    { code: "QA", name: "Qatar", currency: "QAR" },
    { code: "KW", name: "Kuwait", currency: "KWD" },
    { code: "OM", name: "Oman", currency: "OMR" },
    { code: "IL", name: "Israel", currency: "ILS" },
    { code: "PL", name: "Poland", currency: "PLN" },
    { code: "CZ", name: "Czechia", currency: "CZK" },
    { code: "HU", name: "Hungary", currency: "HUF" },
    { code: "RO", name: "Romania", currency: "RON" },
    { code: "UA", name: "Ukraine", currency: "UAH" },
    { code: "AR", name: "Argentina", currency: "ARS" },
    { code: "CL", name: "Chile", currency: "CLP" },
    { code: "CO", name: "Colombia", currency: "COP" },
    { code: "PE", name: "Peru", currency: "PEN" },
    { code: "FJ", name: "Fiji", currency: "FJD" },
    { code: "IS", name: "Iceland", currency: "ISK" }
  ];

  let countries = FALLBACK_COUNTRIES.slice();
  let selectedCountry = "NG";
  let rates = { NGN: 1 };
  let ratesLoaded = false;

  function safeRead(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function safeWrite(key, value) {
    try { localStorage.setItem(key, value); } catch (_) {}
  }

  function localeCountry() {
    const locale = navigator.language || "";
    const match = locale.match(/-([A-Z]{2})(?:-|$)/i);
    return match ? match[1].toUpperCase() : "NG";
  }

  function currentCountry() {
    return countries.find(country => country.code === selectedCountry) || countries[0];
  }

  function currentCurrency() {
    return currentCountry()?.currency || "NGN";
  }

  function formatNgn(amount) {
    const value = Number(amount || 0);
    const currency = currentCurrency();
    const rate = Number(rates[currency]);
    if (!Number.isFinite(value)) return "—";
    if (currency !== "NGN" && (!ratesLoaded || !Number.isFinite(rate) || rate <= 0)) {
      return new Intl.NumberFormat("en-NG", {
        style: "currency", currency: "NGN", maximumFractionDigits: 0
      }).format(value);
    }
    const converted = currency === "NGN" ? value : value * rate;
    const locale = currency === "NGN" ? "en-NG" : "en-" + selectedCountry;
    try {
      const formatted = new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        maximumFractionDigits: 2
      }).format(converted);
      return currency === "NGN" ? formatted : "≈ " + formatted;
    } catch (_) {
      return currency + " " + converted.toFixed(2);
    }
  }

  function toNgn(displayAmount) {
    const amount = Number(displayAmount || 0);
    const currency = currentCurrency();
    const rate = Number(rates[currency]);
    if (currency === "NGN") return amount;
    if (!ratesLoaded || !Number.isFinite(rate) || rate <= 0) return amount;
    return amount / rate;
  }

  function renderCountrySelector() {
    const header = document.querySelector(".topbar");
    if (!header || document.getElementById("nobleCountryCurrency")) return;

    const wrapper = document.createElement("label");
    wrapper.className = "noble-currency-control";
    wrapper.htmlFor = "nobleCountryCurrency";
    const caption = document.createElement("span");
    caption.textContent = "COUNTRY / CURRENCY";
    const select = document.createElement("select");
    select.id = "nobleCountryCurrency";
    select.setAttribute("aria-label", "Select your country and display currency");

    countries.slice().sort((a, b) => a.name.localeCompare(b.name)).forEach(country => {
      const option = document.createElement("option");
      option.value = country.code;
      option.textContent = country.name + " (" + country.currency + ")";
      select.appendChild(option);
    });
    select.value = selectedCountry;
    select.addEventListener("change", () => {
      selectedCountry = select.value;
      safeWrite(COUNTRY_STORAGE_KEY, selectedCountry);
      updateSelectorLabel();
      window.dispatchEvent(new CustomEvent("noble:currencychange", {
        detail: { country: currentCountry(), currency: currentCurrency() }
      }));
    });
    const note = document.createElement("small");
    note.id = "nobleCurrencyNote";
    note.textContent = "Converted display estimate";
    const attribution = document.createElement("a");
    attribution.href = "https://www.exchangerate-api.com";
    attribution.target = "_blank";
    attribution.rel = "noopener noreferrer";
    attribution.className = "noble-currency-attribution";
    attribution.textContent = "Rates by Exchange Rate API";
    wrapper.append(caption, select, note, attribution);
    header.appendChild(wrapper);
  }

  function updateSelectorLabel() {
    const select = document.getElementById("nobleCountryCurrency");
    if (select && select.value !== selectedCountry) select.value = selectedCountry;
    const note = document.getElementById("nobleCurrencyNote");
    if (note) {
      note.textContent = currentCurrency() === "NGN"
        ? "Prices shown in Nigerian naira"
        : (ratesLoaded && Number(rates[currentCurrency()]) > 0
          ? "Approximate local-currency display"
          : "Currency rate unavailable; showing NGN");
    }
  }

  async function loadCountries() {
    try {
      const response = await fetch("https://restcountries.com/v3.1/all?fields=name,cca2,currencies");
      if (!response.ok) throw new Error("Country list unavailable");
      const data = await response.json();
      const parsed = data.map(item => {
        const currency = Object.keys(item.currencies || {})[0];
        return {
          code: String(item.cca2 || "").toUpperCase(),
          name: item.name?.common || item.cca2,
          currency: currency || "NGN"
        };
      }).filter(item => /^[A-Z]{2}$/.test(item.code) && item.name && item.currency);
      if (parsed.length > 150) countries = parsed.sort((a, b) => a.name.localeCompare(b.name));
    } catch (_) {
      countries = FALLBACK_COUNTRIES.slice();
    }

    const stored = safeRead(COUNTRY_STORAGE_KEY);
    const preferred = stored || localeCountry();
    selectedCountry = countries.some(country => country.code === preferred)
      ? preferred
      : (countries.some(country => country.code === "NG") ? "NG" : countries[0].code);
    renderCountrySelector();
    updateSelectorLabel();
  }

  async function loadRates() {
    const cached = safeRead(RATE_STORAGE_KEY);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (parsed && Date.now() - parsed.savedAt < 12 * 60 * 60 * 1000 && parsed.rates?.NGN === 1) {
          rates = parsed.rates;
          ratesLoaded = true;
          updateSelectorLabel();
          window.dispatchEvent(new CustomEvent("noble:currencychange", {
            detail: { country: currentCountry(), currency: currentCurrency(), ratesUpdated: true }
          }));
          return;
        }
      } catch (_) {}
    }

    try {
      const response = await fetch("https://open.er-api.com/v6/latest/NGN");
      if (!response.ok) throw new Error("Exchange rates unavailable");
      const data = await response.json();
      if (data.result !== "success" || !data.rates || !Number.isFinite(Number(data.rates.USD))) {
        throw new Error("Invalid exchange-rate response");
      }
      rates = { ...data.rates, NGN: 1 };
      ratesLoaded = true;
      safeWrite(RATE_STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), rates }));
      updateSelectorLabel();
      window.dispatchEvent(new CustomEvent("noble:currencychange", {
        detail: { country: currentCountry(), currency: currentCurrency(), ratesUpdated: true }
      }));
    } catch (_) {
      rates = { NGN: 1 };
      ratesLoaded = false;
      updateSelectorLabel();
      const note = document.getElementById("nobleCurrencyNote");
      if (note && currentCurrency() !== "NGN") note.textContent = "Rates unavailable; showing NGN";
    }
  }

  window.NobleCurrency = {
    formatNgn,
    toNgn,
    getCountry: currentCountry,
    getCurrency: currentCurrency,
    getRates: () => ({ ...rates }),
    isRatesLoaded: () => ratesLoaded
  };

  const storedCountry = safeRead(COUNTRY_STORAGE_KEY);
  selectedCountry = storedCountry || localeCountry();
  loadCountries().then(loadRates);
})();
