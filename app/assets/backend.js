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
   this.archiveReaders=new Map();
   this.feedSnapshots = new Map();
  }

  hasCategory(category) {
   return Boolean(this.feedGroup(category));
  }

  clearCache() {
   this.pendingFeeds.clear();
   this.cache.clear();
   this.feedSnapshots.clear();
   this.archiveReaders.clear();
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
     if(extracted.next)this.cache.put("archive-html",domain,extracted.next);
     if (!items.length && extracted.feed && extracted.feed !== source.feed) {
      this.cache.put("discovered-feed",domain,extracted.feed);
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
   const history=this.cache.get("source-items",domain,7*86400)||[];
   const byId=new Map(history.map(item=>[item.id,item]));
   for(const item of items)byId.set(item.id,item);
   items=[...byId.values()];
   items.sort((a,b)=>(b.published || "").localeCompare(a.published || ""));
   items=items.slice(0,240);
   this.cache.put("source-items", domain, items);
   return items;
  }

  async openUrlStory(card) {
   const items = this.cache.get("source-items", card.domain, 86400) || [];
   const raw = items.find(item=>item.id===card.id) || this.cache.get("archive-item",card.id,86400);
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
     ? Publishers.feed(response.body,byDomain[domain],response.url || requests[domain].url,
       next=>this.cache.put("archive-link",requests[domain].url,next)) : [];
   });
  }

  feedGroup(category) {
   const [key,region,...extra] = String(category).split(":");
   if (extra.length || !Object.prototype.hasOwnProperty.call(this.catalog,key)) return null;
   const group = this.catalog[key];
   if (region===undefined) return group;
   if (key!=="regional" || !Object.prototype.hasOwnProperty.call(newsRegions,region)) return null;
   return {...group,sources:group.sources.filter(source=>source.region===region)};
  }

  _feedType(category) {
   return category==="weekend"?"weekend-feed":"feed-v2";
  }

  _feedHistory(category) {
   const seconds = category==="weekend"?45*86400:86400;
   return this.cache.get(this._feedType(category),category,seconds) ||
    this.cache.get("feed",category,86400) || [];
  }

  async _readEditorial(category, group, timeoutMs) {
   const { sources } = group;
   const rotation = this.cache.get("editorial-rotation",category,86400) || 0;
   const batch = editorialBatch(category,sources,rotation);
   this.cache.put("editorial-rotation",category,rotation+1);
   const endpoint = timeoutMs || 13000;
   const rows = await this._fetchFeeds(batch,endpoint);
   if (category !== "weekend") return rows;
   const curated = new Map(batch.map(source=>[source.domain,source.curated]));
   return rows.map(item=>weekendArticle(item,curated.get(item.domain))).filter(Boolean);
  }

  async _recent(category, refresh = false, timeoutMs) {
   const cached = this.cache.get(this._feedType(category),category,480);
   if (!refresh && Array.isArray(cached)) return cached;
   if (!refresh && this.pendingFeeds.has(category)) return this.pendingFeeds.get(category);
   const load = (async ()=>{
    const group = this.feedGroup(category);
    const editorial = group.sources[0]?.editorial;
    const articles = editorial ? await this._readEditorial(category,group,timeoutMs)
     : await this._fetchFeeds(group.sources,timeoutMs);
    const previous = this._feedHistory(category);
    if (!articles.length) return previous;
    const unique = new Map(articles.map(item=>[item.id,item]));
    for (const item of previous) if (!unique.has(item.id)) unique.set(item.id,item);
    let result = [...unique.values()].sort((a,b)=>b.published.localeCompare(a.published));
    if (editorial) {
     if (category==="weekend") {
      const oldest = new Date(Date.now()-45*86400000).toISOString();
      result = result.filter(item=>!item.published || item.published>=oldest);
     }
     result = editorialOrder(result,category==="regional");
    }
    const enabled=new Set(this.feedGroup(category).sources.map(source=>source.domain));
    result = result.filter(item=>enabled.has(item.domain)).slice(0,240);
    this.cache.put(this._feedType(category),category,result);
    return result;
   })();
   this.pendingFeeds.set(category,load);
   try { return await load; }
   finally { if (this.pendingFeeds.get(category)===load) this.pendingFeeds.delete(category); }
  }

  _article(category,id) {
   const current = this.feedSnapshots.get(category) || [];
   return current.find(item=>item.id===id) || this.cache.get("archive-item",id,86400) ||
    this._feedHistory(category).find(item=>item.id===id) ||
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
   return {id:item.id,url:item.url,domain:item.domain,source:item.source,title,originalTitle:item.title,
    published:item.published,photos,region:item.region,readingKind:item.readingKind,readingMinutes:item.readingMinutes};
  }

  _ensurePersianTitle(translated, original) {
   const { persian } = global.KhabarbinPublishers;
   return persian(translated) ? translated : "خبر: " + original;
  }

  archiveReader(sources,tags=[]) {
   const queue=[],visited=new Set(),tagger=global.KhabarbinTags,rules=tagger.rules(tags);
   const {onPublisher,publisherDomains,Publishers}=global.KhabarbinPublishers;
   const enqueue=(source,url,html,hosts)=>{
    if(!url||visited.has(url)||!onPublisher(url,hosts))return;
    visited.add(url);queue.push({source,url,html,hosts});
   };
   for(const source of sources){
    const feed=source.feed||this.cache.get("discovered-feed",source.domain,86400);
    const hosts=publisherDomains(source.domain);
    if(feed)hosts.push(new URL(feed).hostname);
    const cursor=feed&&this.cache.get("archive-link",feed,86400);
    if(cursor)enqueue(source,cursor,false,hosts);
    else enqueue(source,this.cache.get("archive-html",source.domain,86400),true,hosts);
   }
   return {queue,read:async seen=>{
    const batch=queue.splice(0,4);
    const requests=Object.fromEntries(batch.map((entry,i)=>[String(i),{url:entry.url,domains:entry.hosts}]));
    let responses;
    try{responses=await this.fetchBatch(requests,7000);}
    catch(e){queue.unshift(...batch);throw e;}
    if(!Object.keys(responses).length){queue.unshift(...batch);throw new Error("دریافت صفحهٔ قدیمی‌تر ممکن نشد.");}
    const fresh=[];
    for(const [i,entry] of batch.entries()){
     const response=responses[String(i)];
     if(!response?.body)continue;
     let next="",rows;
     if(entry.html){
      const page=Publishers.site(response.body,entry.source,response.url||entry.url);
      rows=page.items;next=page.next;
     }else rows=Publishers.feed(response.body,entry.source,response.url||entry.url,value=>{next=value;});
     const unique=rows.filter(item=>!seen.has(item.id));
     if(unique.length)enqueue(entry.source,next,entry.html,entry.hosts);
     for(let item of unique){
      if(seen.has(item.id))continue;
      seen.add(item.id);
      if(entry.source.section==="weekend"){
       item=weekendArticle(item,entry.source.curated);
       if(!item)continue;
      }
      if(tags.length){
       const search=[item.title,item.excerpt,item.source].join(" ");
       if(!tagger.matches(search,rules)&&!(this.translator.loaded&&tagger.matches(this.translator.translate(item.title),rules)))continue;
      }
      item={...item,category:entry.source.section};
      this.cache.put("archive-item",item.id,item);fresh.push(item);
     }
    }
    return fresh.sort((a,b)=>b.published.localeCompare(a.published));
   }};
  }

  async extendedPage(all,offset,reader){
   if(!reader.seen)reader.seen=new Set(all.map(item=>item.id));
   for(let pass=0;pass<3&&offset>=all.length&&reader.queue.length;pass++)all.push(...await reader.read(reader.seen));
   const page=await this.pageCards(all,offset);
   if(page.next===null&&reader.queue.length)page.next=all.length;
   return page;
  }

  async headlines(category, refresh = false, offset = 0) {
   if (!this.hasCategory(category)) throw new Error("بخش پیدا نشد.");
   const all = (offset > 0 && this.feedSnapshots.get(category)) || [...await this._recent(category,refresh)];
   if (offset === 0 || !this.archiveReaders.has(category)){
    this.feedSnapshots.set(category,all);
    this.archiveReaders.set(category,this.archiveReader(this.feedGroup(category).sources.map(s=>({...s,section:category}))));
   }
   return this.extendedPage(all,offset,this.archiveReaders.get(category));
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
   const batches = await Promise.allSettled(categories.map(category=>
    this.catalog[category]?.sources[0]?.editorial
     ? this._feedHistory(category) : this._recent(category,refresh,12000)));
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

  _readingInfo(item,body,coverage) {
   if (!item.readingKind) return {coverage};
   const minutes = coverage==="full" ? readingMinutes(body.join(" ")) : 0;
   return {
    readingKind:item.readingKind,readingMinutes:minutes,
    coverage:coverage==="full" && !minutes && item.readingKind!=="photo" ? "excerpt" : coverage
   };
  }

  async _persianBody(paragraphs) {
   // Leave names inside Persian prose alone. Translate English sentences and
   // longer English passages even when the WebView translated their neighbors.
   const untranslated = text=>/[A-Za-z]{2}/.test(text) &&
    (!/[\u0600-\u06ff]/.test(text) || /(?:[A-Za-z][A-Za-z’'-]*[ ,;:]+){5}[A-Za-z]/.test(text));
   const parts=paragraphs.map(text=>String(text).match(/[^.!?؟。\n]+[.!?؟。]*|[.!?؟。]+/gu)||[]);
   const pending=[];
   for(const sentences of parts){
    for(let i=0;i<sentences.length;i++){
     if(!untranslated(sentences[i]))continue;
     const chunks=sentences[i].match(/.{1,900}(?:\s+|$)|.{1,900}/gs)||[];
     pending.push({sentences,i,chunks});
    }
   }
   const chunks=pending.flatMap(entry=>entry.chunks);
   const translated=[];
   for(let i=0;i<chunks.length;i+=6){
    const batch=await this.translator.translateBatch(chunks.slice(i,i+6));
    if(batch.texts.length!==Math.min(6,chunks.length-i)||!batch.texts.every(t=>t.trim() && !untranslated(t)))
     throw new Error("ترجمهٔ بخشی از متن کامل نشد. دوباره تلاش کنید.");
    translated.push(...batch.texts);
   }
   if(!pending.length)return paragraphs;
   let index=0;
   for(const entry of pending){
    entry.sentences[entry.i]=translated.slice(index,index+entry.chunks.length).join(" ");
    index+=entry.chunks.length;
   }
   return parts.map(sentences=>sentences.map(s=>s.trim()).join(" "));
  }

  async _story(item, fallbackTitle = "") {
   const { persian, photoUrls, sha256 } = global.KhabarbinPublishers;
   const { id } = item;
   const cfg = this.translator.getConfig();
   if (cfg.engine === "hidden" && item.url) {
    const cachedHidden = this.cache.get("hidden-story-fa2", id, 1800);
    if (cachedHidden) {
     const info = this._readingInfo(item,cachedHidden.body,cachedHidden.coverage);
     return {...cachedHidden,...info,originalTitle:item.title,region:item.region};
    }
    const hiddenRes = await nativeHiddenPage(item.url);
    if (hiddenRes && hiddenRes.ok && Array.isArray(hiddenRes.body) && hiddenRes.body.length) {
     const fullStory = {
      ...this._publicItem(
       item,
       this._ensurePersianTitle(hiddenRes.title || fallbackTitle, item.title),
       photoUrls([...(hiddenRes.photos || []), ...(item.photos || [])])
      ),
      body: await this._persianBody(hiddenRes.body),
      coverage: "full"
     };
     Object.assign(fullStory,this._readingInfo(item,fullStory.body,fullStory.coverage));
     this.cache.put("hidden-story-fa2", id, fullStory);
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

   const key = "story-fa2" + id + sha256(item.title + "\n" + fallbackTitle + "\n" + original);
   const engine = this.translator.activeEngine();
   const result = await this.cache.memoAsync(engine, key, async () => {
    const paragraphs = original.split(/\r?\n/).map(p => p.trim()).filter(Boolean);
    const body=await this._persianBody(paragraphs);
    const title=fallbackTitle || (await this.translator.translateBatch([item.title])).texts[0];
    return {title:this._ensurePersianTitle(title,item.title),body};
   });

   const baseItem = this._publicItem(item, result.title, photoUrls([...(page.photos || []), ...(item.photos || [])]));
   return {...baseItem,body:result.body,...this._readingInfo(item,result.body,coverage)};
  }


 }

 global.KhabarbinBackend = LocalBackend;
 if (typeof module !== "undefined" && module.exports) {
  module.exports = { LocalBackend, LocalCache };
 }
})(typeof window !== "undefined" ? window : globalThis);
