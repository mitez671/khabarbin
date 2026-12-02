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
  }

  hasCategory(category) {
   return Boolean(this.catalog && Object.prototype.hasOwnProperty.call(this.catalog, category));
  }

  clearCache() {
   this.cache.clear();
  }

  async browseSite(domain, name) {
   const cleanDom = String(domain || "").trim().toLowerCase();
   if (!cleanDom) throw new Error("نام دامنه معتبر نیست.");
   const cached = this.cache.get("site", cleanDom, 480);
   if (cached && Array.isArray(cached.items) && cached.items.length) {
    return cached;
   }
   const res = await nativeHiddenSite(cleanDom);
   if (!res || !res.ok || !Array.isArray(res.items) || !res.items.length) {
    throw new Error((res && res.error) || "استخراج خبرهای فارسی از این سایت ممکن نشد.");
   }
   const { photoUrls } = global.KhabarbinPublishers;
   const result = {
    domain: cleanDom,
    source: name || cleanDom,
    siteTitle: res.siteTitle || name || cleanDom,
    items: res.items.map(it => ({
     url: it.url,
     source: name || cleanDom,
     domain: cleanDom,
     title: it.title,
     originalTitle: typeof it.originalTitle === "string" ? it.originalTitle : "",
     published: "",
     photos: photoUrls(it.photos || []).slice(0, 1)
    }))
   };
   this.cache.put("site", cleanDom, result);
   return result;
  }

  async openUrlStory(url, fallbackTitle, sourceName, fallbackPhotos) {
   const { photoUrls } = global.KhabarbinPublishers;
   const cached = this.cache.get("url-story", url, 1800);
   if (cached) return cached;
   const res = await nativeHiddenPage(url);
   if (!res || !res.ok || !Array.isArray(res.body) || !res.body.length) {
    throw new Error((res && res.error) || "دریافت و ترجمهٔ این صفحه از طریق وب‌ویو مخفی ممکن نشد.");
   }
   const story = {
    id: "",
    source: sourceName || "",
    title: res.title || fallbackTitle || "",
    published: "",
    photos: photoUrls([...(res.photos || []), ...(fallbackPhotos || [])]),
    body: res.body,
    coverage: "full"
   };
   this.cache.put("url-story", url, story);
   return story;
  }

  async _recent(category, refresh = false) {
   const { httpsUrl, publisherDomains, Publishers } = global.KhabarbinPublishers;
   const cached = this.cache.get("feed", category, 480);
   if (!refresh && Array.isArray(cached)) return cached;

   const requests = Object.create(null);
   const sources = Object.create(null);
   for (const source of this.catalog[category].sources) {
    const url = httpsUrl(source.feed);
    if (!url) continue;
    const id = source.domain;
    sources[id] = source;
    const feedHost = new URL(url).hostname;
    requests[id] = {
     url,
     domains: [feedHost, ...publisherDomains(id)]
    };
   }

   const data = await this.fetchBatch(requests);
   const all = [];
   for (const id of Object.keys(data)) {
    const response = data[id];
    if (!response || !response.body || !sources[id]) continue;
    all.push(...Publishers.feed(response.body, sources[id], response.url || requests[id].url));
   }

   all.sort((a, b) => (b.published < a.published ? -1 : b.published > a.published ? 1 : 0));

   const items = [];
   const seen = Object.create(null);
   const counts = Object.create(null);
   for (const article of all) {
    const domain = article.domain;
    if (seen[article.id] || (counts[domain] || 0) >= 3) continue;
    items.push(article);
    seen[article.id] = article;
    counts[domain] = (counts[domain] || 0) + 1;
   }

   const previous = this.cache.get("feed", category, 86400);
   if (!items.length && Array.isArray(previous) && previous.length) return previous;

   const older = this.cache.get("article-index", category, 86400) || Object.create(null);
   const merged = Object.create(null);
   let total = 0;
   for (const id of Object.keys(seen)) {
    if (total >= 180) break;
    merged[id] = seen[id];
    total++;
   }
   for (const id of Object.keys(older)) {
    if (total >= 180) break;
    if (!merged[id]) { merged[id] = older[id]; total++; }
   }
   this.cache.put("article-index", category, merged);
   this.cache.put("feed", category, items);
   return items;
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
   return { id: item.id, source: item.source, title, originalTitle: item.title, published: item.published, photos };
  }

  _ensurePersianTitle(translated, original) {
   const { persian } = global.KhabarbinPublishers;
   return persian(translated) ? translated : "خبر: " + original;
  }

  async headlines(category, refresh = false, offset = 0) {
   if (!this.hasCategory(category)) throw new Error("بخش پیدا نشد.");
   const all = await this._recent(category, refresh);
   const articles = all.slice(offset, offset + PAGE_SIZE);
   if (!articles.length) {
    return { items: [], next: null, notice: offset === 0 ? "فعلاً خبری در دسترس نیست." : "" };
   }
   return { items: await this._translatedCards(articles), next: all.length > offset + PAGE_SIZE ? offset + PAGE_SIZE : null };
  }

  async _translatedCards(articles) {
   if (!articles.length) return [];
   const { sha256 } = global.KhabarbinPublishers;
   const engine = this.translator.activeEngine();
   const translated = Object.create(null);
   const waiting = [];
   for (const item of articles) {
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
     result.push(this._publicItem(item, translated[id], (item.photos || []).slice(0, 1)));
    }
   }
   return result;
  }

  async favoriteHeadlines(category, tags, refresh = false, cachedOnly = false) {
   if (!tags.length || !this.hasCategory(category)) return [];
   const tagger = global.KhabarbinTags;
   const compiled = tagger.rules(tags);
   const items = cachedOnly ? (this.cache.get("feed", category, 86400) || []) : await this._recent(category, refresh);
   if (!items.length) return [];
   const translatedSearch = tags.some(tag=>/[\u0600-\u06ff]/u.test(tag));
   if (translatedSearch) await this.translator.ensureLoaded().catch(()=>{});
   const matches = [];
   for (const article of items) {
    const original = [article.title, article.source, article.excerpt || ""].join(" ");
    if (tagger.matches(original, compiled) ||
        (translatedSearch && this.translator.loaded && tagger.matches(this.translator.translate(article.title), compiled))) {
     matches.push(article);
    }
    if (matches.length >= PAGE_SIZE) break;
   }
   return (await this._translatedCards(matches)).map(item=>({...item,category}));
  }

  async originalHeadline(url, domain) {
   const { httpsUrl, onPublisher, publisherDomains, sha256 } = global.KhabarbinPublishers;
   const address = httpsUrl(url);
   if (!address || !domain || !onPublisher(address, publisherDomains(domain))) return "";
   const id = sha256(address).slice(0,20);
   const pages = await this._pages([{id, url:address, domain}], 3200);
   return pages[id]?.originalTitle || "";
  }

  async coverPhotos(category, ids) {
   if (!this.hasCategory(category)) return [];
   const lookup = this.cache.get("article-index", category, 86400) || Object.create(null);
   const items = [...new Set(ids)].filter(id => /^[a-f0-9]{20}$/.test(id) && lookup[id])
    .slice(0, 2).map(id => lookup[id]);
   if (!items.length) return [];
   const pages = await this._pages(items, 3200);
   return global.KhabarbinPublishers.photoUrls(items.flatMap(item => [
    ...(pages[item.id]?.photos || []), ...(item.photos || [])
   ]));
  }

  async story(category, id) {
   if (!this.hasCategory(category)) throw new Error("بخش پیدا نشد.");
   if (!/^[a-f0-9]{20}$/.test(id || "")) throw new Error("شناسهٔ خبر معتبر نیست.");

   const { persian, photoUrls, sha256 } = global.KhabarbinPublishers;
   let lookup = this.cache.get("article-index", category, 86400) || Object.create(null);
   if (!lookup[id]) {
    await this._recent(category, false);
    lookup = this.cache.get("article-index", category, 86400) || Object.create(null);
   }
   const item = lookup[id] || null;
   if (!item) throw new Error("این خبر از فهرست خارج شده است. خوراک را تازه کنید.");

   const cfg = this.translator.getConfig();
   if (cfg.engine === "hidden" && item.url) {
    const cachedHidden = this.cache.get("hidden-story", id, 1800);
    if (cachedHidden) return {...cachedHidden,originalTitle:item.title};
    const hiddenRes = await nativeHiddenPage(item.url);
    if (hiddenRes && hiddenRes.ok && Array.isArray(hiddenRes.body) && hiddenRes.body.length) {
     const fullStory = {
      ...this._publicItem(
       item,
       this._ensurePersianTitle(hiddenRes.title || "", item.title),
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

   const key = "story" + id + sha256(item.title + "\n" + original);
   const engine = this.translator.activeEngine();
   const result = await this.cache.memoAsync(engine, key, async () => {
    const paragraphs = original.split(/\r?\n/).map(p => p.trim()).filter(Boolean);
    if (this.translator.useNeural()) {
     const batch = await this.translator.translateBatch([item.title, ...paragraphs]);
     if (batch.engine !== "rules-v1") {
      return {
       title: this._ensurePersianTitle(batch.texts[0] || "", item.title),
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
    return { title: this._ensurePersianTitle(this.translator.translate(item.title), item.title), body };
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
