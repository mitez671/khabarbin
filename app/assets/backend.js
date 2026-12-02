"use strict";

(function (global) {
 const PAGE_SIZE = 12;
 let batchSeq = 0;
 let hiddenSeq = 0;
 const pendingBatches = new Map();
 const pendingHidden = new Map();

 global._onFetchBatch = (batchId, idsJson) => {
  const resolver = pendingBatches.get(batchId);
  if (!resolver) return;
  pendingBatches.delete(batchId);
  try {
   const ids = JSON.parse(idsJson || "[]");
   const results = Object.create(null);
   for (const id of ids) {
    const raw = global.NativeNews.takeResponse(batchId, id);
    if (!raw) continue;
    try { results[id] = JSON.parse(raw); } catch (_) {}
   }
   resolver.resolve(results);
  } catch (err) {
   resolver.reject(err);
  }
 };

 global._onHiddenDone = (reqId, resJson) => {
  const resolver = pendingHidden.get(reqId);
  if (!resolver) return;
  pendingHidden.delete(reqId);
  try {
   resolver.resolve(JSON.parse(resJson || "{}"));
  } catch (err) {
   resolver.resolve({ ok: false, error: err && err.message ? err.message : "خطا در خواندن پاسخ" });
  }
 };

 function nativeFetchBatch(requests, timeoutMs) {
  const entries = Object.keys(requests || {});
  if (!entries.length) return Promise.resolve(Object.create(null));
  if (!global.NativeNews || typeof global.NativeNews.fetchBatch !== "function") {
   return Promise.reject(new Error("دریافت زندهٔ خبرها فقط در برنامهٔ اندروید در دسترس است."));
  }
  return new Promise((resolve, reject) => {
   const id = ++batchSeq;
   pendingBatches.set(id, { resolve, reject });
   const payload = JSON.stringify(requests);
   try {
    if (timeoutMs && typeof global.NativeNews.fetchBatchWithin === "function") {
     global.NativeNews.fetchBatchWithin(payload, id, timeoutMs);
    } else {
     global.NativeNews.fetchBatch(payload, id);
    }
   } catch (error) {
    pendingBatches.delete(id);
    reject(error);
   }
  });
 }

 function nativeHiddenPage(url) {
  if (!global.NativeNews || typeof global.NativeNews.hiddenTranslatePage !== "function") {
   return Promise.resolve({ ok: false });
  }
  return new Promise(resolve => {
   const id = ++hiddenSeq;
   pendingHidden.set(id, { resolve });
   global.NativeNews.hiddenTranslatePage(url, id);
  });
 }

 function nativeHiddenSite(domain) {
  if (!global.NativeNews || typeof global.NativeNews.hiddenBrowseSite !== "function") {
   return Promise.reject(new Error("مرور مخفی سایت فقط در برنامهٔ اندروید در دسترس است."));
  }
  return new Promise(resolve => {
   const id = ++hiddenSeq;
   pendingHidden.set(id, { resolve });
   global.NativeNews.hiddenBrowseSite(domain, id);
  });
 }

 class LocalCache {
  constructor() {
   this.memory = new Map();
  }

  get(type, key, ttlSeconds) {
   if (global.NativeNews && typeof global.NativeNews.cacheGet === "function") {
    const raw = global.NativeNews.cacheGet(type, key, ttlSeconds);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
   }
   const entry = this.memory.get(type + ":" + key);
   if (!entry || Date.now() - entry.time > ttlSeconds * 1000) return null;
   return entry.value;
  }

  put(type, key, value) {
   if (global.NativeNews && typeof global.NativeNews.cachePut === "function") {
    try { global.NativeNews.cachePut(type, key, JSON.stringify(value)); } catch (_) {}
    return;
   }
   this.memory.set(type + ":" + key, { time: Date.now(), value });
  }

  clear() {
   this.memory.clear();
   if (global.NativeNews && typeof global.NativeNews.cacheClear === "function") {
    global.NativeNews.cacheClear();
   }
  }

  async memoAsync(prefix, key, produce) {
   const fullKey = prefix + ":" + key;
   const saved = this.get("translation", fullKey, 900);
   if (saved !== null) return saved;
   const result = await produce();
   this.put("translation", fullKey, result);
   return result;
  }
 }

 class LocalBackend {
  constructor(catalogData, customFetcher) {
   this.catalog = catalogData;
   this.cache = new LocalCache();
   this.translator = new global.KhabarbinTranslator();
   this.fetchBatch = customFetcher || nativeFetchBatch;
   this.pendingFeeds = new Map();
   this.feedSnapshots = new Map();
  }

  hasCategory(category) {
   return Boolean(this.catalog && Object.prototype.hasOwnProperty.call(this.catalog, category));
  }

  clearCache() {
   this.cache.clear();
   this.feedSnapshots.clear();
  }

  async browseSite(source) {
   const { domain } = source;
   const cached = this.cache.get("source-items", domain, 480);
   if (Array.isArray(cached) && cached.length) return cached;

   let items = source.feed ? await this._fetchFeeds([source], 5000).catch(()=>[]) : [];
   if (!items.length) {
    const { publisherDomains, Publishers } = global.KhabarbinPublishers;
    const url = "https://" + domain + "/";
    const result = await this.fetchBatch({home:{url,domains:publisherDomains(domain)}}, 5000).catch(()=>({}));
    if (result.home?.body) {
     const extracted = Publishers.site(result.home.body,source,result.home.url || url);
     items = extracted.items;
     if (!items.length && extracted.feed && extracted.feed !== source.feed) {
      items = await this._fetchFeeds([{...source,feed:extracted.feed}],5000).catch(()=>[]);
     }
    }
   }
   if (!items.length) {
    const res = await nativeHiddenSite(domain).catch(()=>null);
    const { httpsUrl, onPublisher, publisherDomains, photoUrls, sha256 } = global.KhabarbinPublishers;
    const allowed = publisherDomains(domain);
    items = (res?.items || []).flatMap(item=>{
     const url = httpsUrl(item.url);
     if (!url || !item.title || !onPublisher(url, allowed)) return [];
     return [{ id:sha256(url).slice(0,20),url,domain,source:source.name,
      title:item.originalTitle || "",translatedTitle:item.title,published:"",photos:photoUrls(item.photos || []) }];
    });
   }
   if (!items.length) {
    const saved = this.cache.get("source-items", domain, 86400);
    if (saved?.length) return saved;
    throw new Error("فعلاً خبری از این ناشر دریافت نشد.");
   }
   items.sort((a,b)=>(b.published || "").localeCompare(a.published || ""));
   this.cache.put("source-items", domain, items);
   return items;
  }

  async openUrlStory(card) {
   const items = this.cache.get("source-items", card.domain, 86400) || [];
   const raw = items.find(item=>item.id===card.id);
   return this._story(raw || {...card,title:card.originalTitle || ""}, card.title);
  }

  async _fetchFeeds(sources, timeoutMs) {
   const { httpsUrl, publisherDomains, Publishers } = global.KhabarbinPublishers;
   const requests = Object.create(null);
   const byDomain = Object.create(null);
   for (const source of sources) {
    const url = httpsUrl(source.feed);
    if (!url) continue;
    const domain = source.domain;
    byDomain[domain] = source;
    requests[domain] = {url,domains:[new URL(url).hostname,...publisherDomains(domain)]};
   }
   const data = await this.fetchBatch(requests,timeoutMs);
   return Object.keys(data).flatMap(domain=>{
    const response = data[domain];
    return response?.body && byDomain[domain]
     ? Publishers.feed(response.body,byDomain[domain],response.url || requests[domain].url) : [];
   });
  }

  async _recent(category, refresh = false, timeoutMs) {
   const cached = this.cache.get("feed-v2",category,480);
   if (!refresh && Array.isArray(cached)) return cached;
   if (!refresh && this.pendingFeeds.has(category)) return this.pendingFeeds.get(category);
   const load = (async ()=>{
    const articles = await this._fetchFeeds(this.catalog[category].sources,timeoutMs);
    const previous = this.cache.get("feed-v2",category,86400) || this.cache.get("feed",category,86400) || [];
    if (!articles.length) return previous;
    const unique = new Map(articles.map(item=>[item.id,item]));
    for (const item of previous) if (!unique.has(item.id)) unique.set(item.id,item);
    const result = [...unique.values()].sort((a,b)=>b.published.localeCompare(a.published)).slice(0,240);
    this.cache.put("feed-v2",category,result);
    return result;
   })();
   this.pendingFeeds.set(category,load);
   try { return await load; }
   finally { if (this.pendingFeeds.get(category)===load) this.pendingFeeds.delete(category); }
  }

  _article(category,id) {
   const current = this.feedSnapshots.get(category) || [];
   return current.find(item=>item.id===id) ||
    this.cache.get("feed-v2",category,86400)?.find(item=>item.id===id) ||
    this.cache.get("article-index",category,86400)?.[id];
  }

  async _pages(items, timeoutMs) {
   const { publisherDomains, Publishers } = global.KhabarbinPublishers;
   const pages = Object.create(null);
   const requests = Object.create(null);
   for (const item of items) {
    const id = item.id;
    const cached = this.cache.get("page", id, 900);
    if (cached !== null) { pages[id] = cached; continue; }
    pages[id] = { body: "", photos: [], blocked: false };
    requests[id] = { url: item.url, domains: publisherDomains(item.domain) };
   }

   const responses = await this.fetchBatch(requests, timeoutMs);
   for (const id of Object.keys(responses)) {
    const response = responses[id];
    if (!response || !/^(text\/html|application\/xhtml\+xml)\b/i.test(response.type || "")) continue;
    const parsed = Publishers.page(response.body || "", response.url || requests[id].url);
    pages[id] = parsed;
    if (parsed.originalTitle || parsed.body !== "" || parsed.photos.length || parsed.blocked) {
     this.cache.put("page", id, parsed);
    }
   }
   return pages;
  }

  _publicItem(item, title, photos) {
   return { id:item.id,url:item.url,domain:item.domain,source:item.source,title,originalTitle:item.title,published:item.published,photos };
  }

  _ensurePersianTitle(translated, original) {
   const { persian } = global.KhabarbinPublishers;
   return persian(translated) ? translated : "خبر: " + original;
  }

  async headlines(category, refresh = false, offset = 0) {
   if (!this.hasCategory(category)) throw new Error("بخش پیدا نشد.");
   const all = (offset > 0 && this.feedSnapshots.get(category)) || await this._recent(category,refresh);
   if (offset === 0) this.feedSnapshots.set(category,all);
   return this.pageCards(all,offset);
  }

  async pageCards(all, offset) {
   return {
    items:await this._translatedCards(all.slice(offset,offset+PAGE_SIZE)),
    next:all.length > offset + PAGE_SIZE ? offset+PAGE_SIZE : null
   };
  }

  async _translatedCards(articles) {
   if (!articles.length) return [];
   const { sha256 } = global.KhabarbinPublishers;
   const engine = this.translator.activeEngine();
   const translated = Object.create(null);
   const waiting = [];
   for (const item of articles) {
    if (item.translatedTitle) { translated[item.id] = item.translatedTitle; continue; }
    const key = engine + ":headline-v1:" + sha256(item.title);
    const saved = this.cache.get("translation",key,900);
    if (typeof saved === "string") translated[item.id] = saved;
    else waiting.push({item,key});
   }
   if (waiting.length) {
    const batch = await this.translator.translateBatch(waiting.map(entry=>entry.item.title));
    waiting.forEach(({item,key},index)=>{
     const title = this._ensurePersianTitle(batch.texts[index] || "",item.title);
     translated[item.id] = title;
     // Keep a fallback translation separate so a recovered web engine can retry.
     if (batch.engine === engine || (engine === "google-v1" && batch.engine === "google") ||
         (engine.startsWith("gemini-") && batch.engine === "gemini")) this.cache.put("translation",key,title);
    });
   }

   const result = [];
   for (const item of articles) {
    const id = item.id;
    if (translated[id] !== undefined) {
     result.push({...this._publicItem(item,translated[id],(item.photos || []).slice(0,1)),category:item.category});
    }
   }
   return result;
  }

  async favoriteArticles(categories, tags, refresh = false) {
   const tagger = global.KhabarbinTags, compiled = tagger.rules(tags);
   const translatedSearch = tags.some(tag=>/[\u0600-\u06ff]/u.test(tag));
   const batches = await Promise.allSettled(categories.map(category=>this._recent(category,refresh,12000)));
   if (batches.every(result=>result.status==="rejected")) throw new Error("دریافت خبرهای مرتبط ممکن نشد.");
   if (translatedSearch) await this.translator.ensureLoaded().catch(()=>{});
   const matches = new Map();
   for (const [index,result] of batches.entries()) {
    if (result.status!=="fulfilled") continue;
    for (const article of result.value) {
     if (matches.has(article.id)) continue;
     const original = [article.title,article.source,article.excerpt || ""].join(" ");
     if (tagger.matches(original,compiled) ||
         (translatedSearch && this.translator.loaded && tagger.matches(this.translator.translate(article.title),compiled))) {
      matches.set(article.id,{...article,category:categories[index]});
     }
    }
   }
   return [...matches.values()].sort((a,b)=>b.published.localeCompare(a.published));
  }

  async originalHeadline(url, domain) {
   const { httpsUrl, onPublisher, publisherDomains, sha256 } = global.KhabarbinPublishers;
   const address = httpsUrl(url);
   if (!address || !domain || !onPublisher(address, publisherDomains(domain))) return "";
   const id = sha256(address).slice(0,20);
   const pages = await this._pages([{id, url:address, domain}], 3200);
   return pages[id]?.originalTitle || "";
  }

  async articlePhotos(item) {
   const { onPublisher, publisherDomains, photoUrls } = global.KhabarbinPublishers;
   if (!item.id || !item.domain || !onPublisher(item.url,publisherDomains(item.domain))) return [];
   const pages = await this._pages([item],3200);
   return photoUrls(pages[item.id]?.photos || []);
  }

  async story(category, id) {
   if (!this.hasCategory(category)) throw new Error("بخش پیدا نشد.");
   if (!/^[a-f0-9]{20}$/.test(id || "")) throw new Error("شناسهٔ خبر معتبر نیست.");

   let item = this._article(category,id);
   if (!item) {
    await this._recent(category);
    item = this._article(category,id);
   }
   if (!item) throw new Error("این خبر از فهرست خارج شده است. خوراک را تازه کنید.");
   return this._story(item);
  }

  async _story(item, fallbackTitle = "") {
   const { persian, photoUrls, sha256 } = global.KhabarbinPublishers;
   const { id } = item;
   const cfg = this.translator.getConfig();
   if (cfg.engine === "hidden" && item.url) {
    const cachedHidden = this.cache.get("hidden-story", id, 1800);
    if (cachedHidden) return {...cachedHidden,originalTitle:item.title};
    const hiddenRes = await nativeHiddenPage(item.url);
    if (hiddenRes && hiddenRes.ok && Array.isArray(hiddenRes.body) && hiddenRes.body.length) {
     const fullStory = {
      ...this._publicItem(
       item,
       this._ensurePersianTitle(hiddenRes.title || fallbackTitle, item.title),
       photoUrls([...(hiddenRes.photos || []), ...(item.photos || [])])
      ),
      body: hiddenRes.body,
      coverage: "full"
     };
     this.cache.put("hidden-story", id, fullStory);
     return fullStory;
    }
   }

   const page = (await this._pages([item]))[id] || { body: "", photos: [], blocked: false };
   if (!item.title && page.originalTitle) item = {...item,title:page.originalTitle};
   let original = item.excerpt || "";
   let coverage = original !== "" ? "excerpt" : "headline";
   if (!page.blocked && !persian(item.full || "") && (item.full || "").length >= Math.max(350, 1.2 * original.length)) {
    original = item.full;
    coverage = "full";
   }
   if ((page.body || "").length > original.length) {
    original = page.body;
    coverage = original.length >= 240 ? "full" : "excerpt";
   }

   const key = "story" + id + sha256(item.title + "\n" + fallbackTitle + "\n" + original);
   const engine = this.translator.activeEngine();
   const result = await this.cache.memoAsync(engine, key, async () => {
    const paragraphs = original.split(/\r?\n/).map(p => p.trim()).filter(Boolean);
    if (this.translator.useNeural()) {
     const batch = await this.translator.translateBatch([item.title, ...paragraphs]);
     if (batch.engine !== "rules-v1") {
      return {
       title: fallbackTitle || this._ensurePersianTitle(batch.texts[0] || "", item.title),
       body: batch.texts.slice(1).filter(Boolean)
      };
     }
    }
    await this.translator.ensureLoaded();
    const body = [];
    let unknown = 0;
    let converted = 0;
    for (const paragraph of paragraphs) {
     const part = this.translator.passage(paragraph);
     unknown += part.unknown;
     converted += part.translated;
     if (part.text !== "") body.push(part.text);
    }
    if (unknown >= 4 && unknown / Math.max(1, unknown + converted) >= 0.16) {
     body.unshift("یادداشت ترجمه: نام‌ها و واژه‌های ناشناخته با املای گزارش اصلی آمده‌اند.");
    }
    return { title: fallbackTitle || this._ensurePersianTitle(this.translator.translate(item.title), item.title), body };
   });

   const baseItem = this._publicItem(item, result.title, photoUrls([...(page.photos || []), ...(item.photos || [])]));
   return { ...baseItem, body: result.body, coverage };
  }


 }

 global.KhabarbinBackend = LocalBackend;
 if (typeof module !== "undefined" && module.exports) {
  module.exports = { LocalBackend, LocalCache };
 }
})(typeof window !== "undefined" ? window : globalThis);
