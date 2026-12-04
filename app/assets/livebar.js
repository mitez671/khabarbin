"use strict";

(function (global) {
 const ENABLED_KEY = "khabarbin-livebar-enabled";
 const CITY_KEY = "khabarbin-livebar-city";
 const CACHE_TTL = 600; // 10 minutes

 const CITIES = [
  { id: "tehran", name: "تهران", lat: 35.6892, lon: 51.3890 },
  { id: "urmia", name: "ارومیه", lat: 37.5527, lon: 45.0761 },
  { id: "mashhad", name: "مشهد", lat: 36.2605, lon: 59.6168 },
  { id: "isfahan", name: "اصفهان", lat: 32.6546, lon: 51.6680 },
  { id: "shiraz", name: "شیراز", lat: 29.5918, lon: 52.5837 },
  { id: "tabriz", name: "تبریز", lat: 38.0962, lon: 46.2738 },
  { id: "karaj", name: "کرج", lat: 35.8400, lon: 50.9391 },
  { id: "ahvaz", name: "اهواز", lat: 31.3183, lon: 48.6706 },
  { id: "rasht", name: "رشت", lat: 37.2808, lon: 49.5832 },
  { id: "qom", name: "قم", lat: 34.6416, lon: 50.8746 },
  { id: "kermanshah", name: "کرمانشاه", lat: 34.3142, lon: 47.0650 },
  { id: "kerman", name: "کرمان", lat: 30.2839, lon: 57.0834 },
  { id: "yazd", name: "یزد", lat: 31.8974, lon: 54.3569 },
  { id: "sari", name: "ساری", lat: 36.5633, lon: 53.0601 },
  { id: "hamedan", name: "همدان", lat: 34.7989, lon: 48.5150 },
  { id: "sanandaj", name: "سنندج", lat: 35.3149, lon: 46.9988 },
  { id: "bandarabbas", name: "بندرعباس", lat: 27.1865, lon: 56.2808 },
  { id: "kish", name: "کیش", lat: 26.5578, lon: 53.9803 }
 ];

 const faNum = new Intl.NumberFormat("fa-IR");
 const faDec = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
 let loading = false;
 let lastData = null;

 function isEnabled() {
  return localStorage.getItem(ENABLED_KEY) !== "0";
 }

 function setEnabled(val) {
  localStorage.setItem(ENABLED_KEY, val ? "1" : "0");
 }

 function getCity() {
  const id = localStorage.getItem(CITY_KEY) || "tehran";
  return CITIES.find(c => c.id === id) || CITIES[0];
 }

 function setCity(id) {
  const found = CITIES.find(c => c.id === id);
  if (found) localStorage.setItem(CITY_KEY, found.id);
 }

 function weatherInfo(code) {
  if (code === 0) return { icon: "☀️", label: "صاف" };
  if (code === 1 || code === 2) return { icon: "⛅", label: "نیمه‌ابری" };
  if (code === 3) return { icon: "☁️", label: "ابری" };
  if (code === 45 || code === 48) return { icon: "🌫️", label: "مه‌آلود" };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { icon: "🌧️", label: "بارانی" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: "❄️", label: "برفی" };
  if (code >= 95) return { icon: "⛈️", label: "رعدوبرق" };
  return { icon: "🌤️", label: "معتدل" };
 }

 function formatChange(pct) {
  if (typeof pct !== "number" || Number.isNaN(pct)) return null;
  const sign = pct > 0 ? "+" : "";
  return {
   text: sign + faDec.format(pct) + "٪",
   cls: pct > 0.05 ? "up" : (pct < -0.05 ? "down" : "")
  };
 }

 function readLocalCache(cityId) {
  try {
   if (global.NativeNews && typeof global.NativeNews.cacheGet === "function") {
    const raw = global.NativeNews.cacheGet("livebar", cityId, CACHE_TTL);
    if (raw) return JSON.parse(raw);
   }
  } catch (_) {}
  return null;
 }

 function writeLocalCache(cityId, data) {
  try {
   if (global.NativeNews && typeof global.NativeNews.cachePut === "function") {
    global.NativeNews.cachePut("livebar", cityId, JSON.stringify(data));
   }
  } catch (_) {}
 }

 async function fetchLiveData(backend, force) {
  const city = getCity();
  if (!force) {
   const cached = readLocalCache(city.id);
   if (cached) return cached;
  }

  // Demo fallback when running outside Android WebView
  if (!global.NativeNews || typeof global.NativeNews.fetchBatch !== "function") {
   return {
    demo: true,
    city: city.name,
    weather: { temp: 16, icon: "⛅", label: "نیمه‌ابری" },
    usdtToman: null,
    btcUsd: null,
    goldUsd: null
   };
  }

  const weatherUrl =
   "https://api.open-meteo.com/v1/forecast?latitude=" + city.lat +
   "&longitude=" + city.lon +
   "&current=temperature_2m,weather_code&timezone=Asia%2FTehran";
  const nobitexUrl = "https://api.nobitex.ir/market/stats?srcCurrency=usdt&dstCurrency=rls";
  const coingeckoUrl = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,pax-gold&vs_currencies=usd&include_24hr_change=true";

  const reqs = {
   weather: { url: weatherUrl, domains: ["api.open-meteo.com"] },
   nobitex: { url: nobitexUrl, domains: ["api.nobitex.ir"] },
   crypto: { url: coingeckoUrl, domains: ["api.coingecko.com"] }
  };

  let batch = {};
  try {
   batch = await backend.fetchBatch(reqs, 7500);
  } catch (_) {
   batch = {};
  }

  const data = {
   demo: false,
   city: city.name,
   updatedAt: Date.now(),
   weather: null,
   usdtToman: null,
   usdtChange: null,
   btcUsd: null,
   btcChange: null,
   goldUsd: null,
   goldChange: null
  };

  if (batch.weather && batch.weather.body) {
   try {
    const w = JSON.parse(batch.weather.body);
    if (w && w.current && typeof w.current.temperature_2m === "number") {
     const info = weatherInfo(w.current.weather_code);
     data.weather = {
      temp: Math.round(w.current.temperature_2m),
      icon: info.icon,
      label: info.label
     };
    }
   } catch (_) {}
  }

  if (batch.nobitex && batch.nobitex.body) {
   try {
    const n = JSON.parse(batch.nobitex.body);
    const st = n && n.stats && n.stats["usdt-rls"];
    if (st && st.latest) {
     const rls = parseFloat(st.latest);
     if (rls > 0) {
      data.usdtToman = Math.round(rls / 10);
      const ch = parseFloat(st.dayChange);
      if (!Number.isNaN(ch)) data.usdtChange = ch;
     }
    }
   } catch (_) {}
  }

  if (batch.crypto && batch.crypto.body) {
   try {
    const c = JSON.parse(batch.crypto.body);
    if (c && c.bitcoin && typeof c.bitcoin.usd === "number") {
     data.btcUsd = Math.round(c.bitcoin.usd);
     if (typeof c.bitcoin.usd_24h_change === "number") data.btcChange = c.bitcoin.usd_24h_change;
    }
    if (c && c["pax-gold"] && typeof c["pax-gold"].usd === "number") {
     data.goldUsd = Math.round(c["pax-gold"].usd);
     if (typeof c["pax-gold"].usd_24h_change === "number") data.goldChange = c["pax-gold"].usd_24h_change;
    }
   } catch (_) {}
  }

  if (data.weather || data.usdtToman || data.btcUsd || data.goldUsd) {
   writeLocalCache(city.id, data);
  }
  return data;
 }

 function pill(icon, title, value, change, onClick) {
  const el = document.createElement(onClick ? "button" : "span");
  if (onClick) {
   el.type = "button";
   el.onclick = onClick;
  }
  el.className = "live-pill";
  const ic = document.createElement("span");
  ic.className = "live-pill-icon";
  ic.setAttribute("aria-hidden", "true");
  ic.textContent = icon;
  const lbl = document.createElement("span");
  lbl.className = "live-pill-label";
  lbl.textContent = title;
  const val = document.createElement("strong");
  val.className = "live-pill-value";
  val.textContent = value;
  el.append(ic, lbl, val);

  const ch = formatChange(change);
  if (ch) {
   const badge = document.createElement("span");
   badge.className = "live-pill-change " + ch.cls;
   badge.dir = "ltr";
   badge.textContent = ch.text;
   el.append(badge);
  }
  return el;
 }

 function openCityQuickSwitch(container, backend) {
  const existing = container.querySelector(".city-picker");
  if (existing) {
   existing.remove();
   return;
  }
  const wrap = document.createElement("div");
  wrap.className = "city-picker";
  const current = getCity().id;
  for (const c of CITIES) {
   const b = document.createElement("button");
   b.type = "button";
   b.textContent = c.name;
   b.setAttribute("aria-pressed", String(c.id === current));
   b.onclick = () => {
    setCity(c.id);
    wrap.remove();
    refresh(backend, true);
   };
   wrap.append(b);
  }
  container.append(wrap);
 }

 function render(container, data, backend) {
  if (!container) return;
  if (!isEnabled()) {
   container.hidden = true;
   container.replaceChildren();
   return;
  }
  const row = document.createElement("div");
  row.className = "live-strip-row";

  if (data && data.weather) {
   row.append(
    pill(
     data.weather.icon,
     data.city,
     faNum.format(data.weather.temp) + "°",
     null,
     () => openCityQuickSwitch(container, backend)
    )
   );
  } else {
   row.append(
    pill("🌤️", getCity().name, "انتخاب شهر", null, () => openCityQuickSwitch(container, backend))
   );
  }

  if (data && data.usdtToman) {
   row.append(pill("💵", "تتر", faNum.format(data.usdtToman) + " ت", data.usdtChange));
  }
  if (data && data.btcUsd) {
   row.append(pill("₿", "بیت‌کوین", "$" + faNum.format(data.btcUsd), data.btcChange));
  }
  if (data && data.goldUsd) {
   row.append(pill("🪙", "انس طلا", "$" + faNum.format(data.goldUsd), data.goldChange));
  }

  const refBtn = document.createElement("button");
  refBtn.type = "button";
  refBtn.className = "live-pill live-refresh";
  refBtn.title = "به‌روزرسانی بازار و آب‌وهوا";
  refBtn.setAttribute("aria-label", "به‌روزرسانی نوار زنده");
  refBtn.textContent = loading ? "…" : "↻";
  refBtn.disabled = loading;
  refBtn.onclick = () => refresh(backend, true);
  row.append(refBtn);

  container.hidden = false;
  container.replaceChildren(row);
 }

 async function refresh(backend, force) {
  const container = document.getElementById("live-strip");
  if (!container) return;
  if (!isEnabled()) {
   container.hidden = true;
   container.replaceChildren();
   return;
  }
  if (loading && !force) return;
  loading = true;
  if (lastData) render(container, lastData, backend);
  else {
   container.hidden = false;
   const sk = document.createElement("div");
   sk.className = "live-strip-row";
   sk.append(pill("🌤️", getCity().name, "در حال دریافت…"));
   container.replaceChildren(sk);
  }
  try {
   const data = await fetchLiveData(backend, force);
   lastData = data;
   loading = false;
   render(container, data, backend);
  } catch (_) {
   loading = false;
   render(container, lastData, backend);
  }
 }

 global.KhabarbinLiveBar = {
  CITIES,
  isEnabled,
  setEnabled,
  getCity,
  setCity,
  refresh
 };
})(window);
