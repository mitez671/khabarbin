"use strict";

(function (global) {
 const STRIP_PHOTO_PARAMS = new Set([
  "w", "h", "width", "height", "q", "quality", "fit", "auto", "format", "dpr", "resize", "itok"
 ]);

 function normalizeText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
 }

 function persian(text) {
  const s = String(text || "");
  if (/[آپچژگکی]/.test(s)) return true;
  const fa = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  return fa > en;
 }

 function httpsUrl(value, base = "") {
  let raw = String(value || "").trim();
  if (!raw || raw[0] === "#" || /[\x00-\x20\\]/.test(raw)) return "";
  try {
   let url;
   if (!/^[a-z][a-z0-9+.-]*:/i.test(raw) && base) {
    url = new URL(raw, base);
   } else {
    url = new URL(raw);
   }
   if (url.protocol !== "https:" || !url.hostname || !/^[a-z0-9.-]+$/i.test(url.hostname)) return "";
   if (url.username || url.password) return "";
   if (url.port && url.port !== "443") return "";
   return url.href;
  } catch (_) {
   return "";
  }
 }

 function publisherDomains(domain) {
  if (domain === "bbc.com") return ["bbc.com", "bbc.co.uk"];
  if (domain === "espncricinfo.com") return ["espncricinfo.com", "cricinfo.com"];
  return [domain];
 }

 function onPublisher(url, domains) {
  const valid = httpsUrl(url);
  if (!valid) return false;
  const host = new URL(valid).hostname.toLowerCase();
  for (const domain of domains) {
   const d = String(domain || "").toLowerCase();
   if (host === d || host.endsWith("." + d)) return true;
  }
  return false;
 }

 function photoUrls(urls) {
  const seen = new Set();
  const result = [];
  for (const candidate of urls || []) {
   const url = httpsUrl(candidate);
   if (!url) continue;
   const parsed = new URL(url);
   const path = parsed.pathname || "";
   if (/(?:[/_.-])(logo|icon|avatar|placeholder|pixel|sprite)(?:[/_.-]|$)|\.(svg|ico)$/i.test(path)) {
    continue;
   }
   const entries = [];
   let identity = parsed.hostname + path;
   if (parsed.hostname === "dims.apnews.com" && parsed.searchParams.get("url")) {
    identity = parsed.searchParams.get("url");
   } else {
    for (const [k, v] of parsed.searchParams.entries()) {
     if (!STRIP_PHOTO_PARAMS.has(k)) entries.push([k, v]);
    }
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
   }
   const qs = entries.map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
   identity += "?" + qs;
   if (!seen.has(identity)) {
    seen.add(identity);
    result.push(url.replace(/#.*$/, ""));
   }
  }
  return result;
 }

 function decodeEntities(str) {
  if (!str || !str.includes("&")) return str || "";
  if (typeof DOMParser !== "undefined") {
   const doc = new DOMParser().parseFromString(str, "text/html");
   return doc.documentElement ? (doc.documentElement.textContent || "") : str;
  }
  return str
   .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
   .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ");
 }

 function childByLocalNames(node, names) {
  const out = [];
  const children = node.children || node.childNodes || [];
  for (let i = 0; i < children.length; i++) {
   const el = children[i];
   if (el.nodeType === 1 && names.includes((el.localName || el.nodeName || "").toLowerCase())) {
    out.push(el);
   }
  }
  return out;
 }

 function firstChildText(node, names) {
  const list = childByLocalNames(node, names);
  return list.length ? String(list[0].textContent || "").trim() : "";
 }

 function parseHtml(raw) {
  if (!raw || typeof DOMParser === "undefined") return null;
  try {
   return new DOMParser().parseFromString(raw, "text/html");
  } catch (_) {
   return null;
  }
 }

 function paragraphs(scope) {
  if (!scope) return [];
  const seen = new Set();
  const list = [];
  const nodes = scope.querySelectorAll("p, h2, h3, blockquote");
  for (let i = 0; i < nodes.length; i++) {
   const text = normalizeText(nodes[i].textContent);
   if (text.length >= 15 && !seen.has(text)) {
    seen.add(text);
    list.push(text);
   }
  }
  return list;
 }

 function inlinePhotos(scope, base) {
  if (!scope) return [];
  const photos = [];
  const imgs = scope.querySelectorAll("img");
  for (let i = 0; i < imgs.length; i++) {
   const img = imgs[i];
   const alt = img.getAttribute("alt") || "";
   if (/\b(logo|avatar|icon)\b/i.test(alt)) continue;
   const width = img.getAttribute("width") || "";
   if (/^[0-9]+$/.test(width) && parseInt(width, 10) < 100) continue;

   const sources = [img];
   const picture = img.closest ? img.closest("picture") : null;
   if (picture) {
    const picSources = picture.querySelectorAll("source");
    for (let j = 0; j < picSources.length; j++) sources.push(picSources[j]);
   }
   let bestUrl = "";
   let bestScore = -1;
   for (const node of sources) {
    const srcset = node.getAttribute("data-srcset") || node.getAttribute("srcset") || "";
    if (!srcset) continue;
    for (const candidate of srcset.split(",")) {
     const parts = candidate.trim().split(/\s+/);
     if (!parts[0]) continue;
     let score = 0;
     if (parts[1]) {
      const m = parts[1].match(/^(\d+)(w|x)$/);
      if (m) score = parseInt(m[1], 10) * (m[2] === "x" ? 10000 : 1);
     }
     const address = httpsUrl(parts[0], base);
     if (address && score > bestScore) {
      bestScore = score;
      bestUrl = address;
     }
    }
   }
   if (bestUrl) {
    photos.push(bestUrl);
   } else {
    const fallback = img.getAttribute("data-original") || img.getAttribute("data-src") || img.getAttribute("src") || "";
    const resolved = httpsUrl(fallback, base);
    if (resolved) photos.push(resolved);
   }
  }
  return photos;
 }

 function fragment(raw, url) {
  const doc = parseHtml(raw);
  if (!doc || !doc.body) return ["", []];
  const blocks = paragraphs(doc.body);
  const plain = blocks.length ? blocks.join("\n") : normalizeText(doc.body.textContent);
  return [plain, inlinePhotos(doc.body, url)];
 }

 function structuredPhotos(value, base) {
  if (Array.isArray(value)) {
   const out = [];
   for (const item of value) out.push(...structuredPhotos(item, base));
   return out;
  }
  if (value && typeof value === "object") {
   value = value.contentUrl || value.url || null;
  }
  return typeof value === "string" ? [httpsUrl(value, base)] : [];
 }

 function sha256Prefix20(str) {
  if (global.NativeNews && typeof global.NativeNews.sha256 === "function") {
   return global.NativeNews.sha256(str).slice(0, 20);
  }
  return fallbackSha256(str).slice(0, 20);
 }

 function fallbackSha256(ascii) {
  const utf8 = unescape(encodeURIComponent(ascii));
  const words = [];
  for (let i = 0; i < utf8.length; i++) {
   words[i >> 2] |= utf8.charCodeAt(i) << (24 - (i % 4) * 8);
  }
  const bitLen = utf8.length * 8;
  words[bitLen >> 5] |= 0x80 << (24 - (bitLen % 32));
  words[((bitLen + 64 >> 9) << 4) + 15] = bitLen;

  const K = [
   0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
   0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
   0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
   0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
   0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
   0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
   0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
   0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const W = new Array(64);
  for (let i = 0; i < words.length; i += 16) {
   let [a, b, c, d, e, f, g, h] = H;
   for (let j = 0; j < 64; j++) {
    if (j < 16) W[j] = words[i + j] | 0;
    else {
     const s0 = ((W[j - 15] >>> 7) | (W[j - 15] << 25)) ^ ((W[j - 15] >>> 18) | (W[j - 15] << 14)) ^ (W[j - 15] >>> 3);
     const s1 = ((W[j - 2] >>> 17) | (W[j - 2] << 15)) ^ ((W[j - 2] >>> 19) | (W[j - 2] << 13)) ^ (W[j - 2] >>> 10);
     W[j] = (W[j - 16] + s0 + W[j - 7] + s1) | 0;
    }
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + K[j] + W[j]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0;
    d = c; c = b; b = a; a = (t1 + t2) | 0;
   }
   H = [(H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d) | 0, (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
  }
  return H.map(x => (x >>> 0).toString(16).padStart(8, "0")).join("");
 }

 const Publishers = {
  feed(xml, source, base, onNext) {
   if (!xml || /<!\s*(DOCTYPE|ENTITY)/i.test(xml)) return [];
   if (typeof DOMParser === "undefined") return [];
   const cleaned = String(xml).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
   const doc = new DOMParser().parseFromString(cleaned, "text/xml");
   if (!doc || !doc.documentElement || doc.getElementsByTagName("parsererror").length > 0) return [];
   const root = doc.documentElement;
   const rootName = (root.localName || root.nodeName || "").toLowerCase();
   if (rootName !== "rss" && rootName !== "rdf" && rootName !== "feed") return [];

   let language = root.getAttribute("xml:lang") || root.getAttribute("lang") || "";
   if (!language) {
    const channels = childByLocalNames(root, ["channel"]);
    if (channels.length) language = firstChildText(channels[0], ["language"]);
   }
   if (/^(fa|per|prs)/i.test(language)) return [];

   if(onNext){
    const channel=childByLocalNames(root,["channel"])[0]||root;
    const link=childByLocalNames(channel,["link"]).find(el=>el.getAttribute("rel")==="next");
    let next=httpsUrl(link?.getAttribute("href")||"",base);
    if(!next && /wordpress/i.test(firstChildText(channel,["generator"]))){
     const page=new URL(base);
     const index=Number(page.searchParams.get("paged")||1);
     if(Number.isInteger(index)&&index>0&&index<1000){page.searchParams.set("paged",String(index+1));next=page.href;}
    }
    onNext(next);
   }
   let entries = childByLocalNames(root, ["entry", "item"]);
   if (!entries.length) {
    const channels = childByLocalNames(root, ["channel"]);
    for (const ch of channels) {
     entries.push(...childByLocalNames(ch, ["item"]));
    }
   }

   const articles = [];
   for (const item of entries.slice(0, 100)) {
    let url = "";
    for (const link of childByLocalNames(item, ["link"])) {
     const rel = link.getAttribute("rel") || "";
     if (rel === "" || rel === "alternate") {
      url = httpsUrl(link.getAttribute("href") || link.textContent || "", base);
      if (url) break;
     }
    }
    const title = normalizeText(decodeEntities(firstChildText(item, ["title"])));
    const [excerpt, excerptPhotos] = fragment(firstChildText(item, ["description", "summary"]), url);
    const [full, bodyPhotos] = fragment(firstChildText(item, ["encoded", "content"]), url);
    if (!title || !url || persian(title) || persian(excerpt)) continue;
    if (source.editorial && !onPublisher(url,publisherDomains(source.domain))) continue;

    const photos = [];
    const allNodes = item.getElementsByTagName("*");
    for (let i = 0; i < allNodes.length; i++) {
     const media = allNodes[i];
     const lname = (media.localName || media.nodeName || "").toLowerCase();
     if (lname !== "thumbnail" && lname !== "content" && lname !== "enclosure" && lname !== "link") continue;
     const mime = media.getAttribute("type") || "";
     const medium = media.getAttribute("medium") || "";
     if (medium === "image" || mime.startsWith("image/") || lname === "thumbnail") {
      const candidate = httpsUrl(media.getAttribute("url") || media.getAttribute("href") || "", url);
      if (candidate) photos.push(candidate);
     }
    }

    const rawDate = firstChildText(item, ["pubdate", "published", "updated", "date"]);
    const parsedTime = rawDate ? Date.parse(rawDate) : NaN;
    const published = Number.isNaN(parsedTime) ? "" : new Date(parsedTime).toISOString().replace(/\.\d{3}Z$/, "Z");

    const labels = source.editorial ? childByLocalNames(item,["category"]).slice(0,12)
     .map(category=>normalizeText(category.getAttribute("term") || category.textContent).slice(0,90)).filter(Boolean) : [];
    articles.push({
     id: sha256Prefix20(url),
     url,
     source: source.name,
     domain: source.domain,
     title,
     excerpt: excerpt.slice(0, 2200),
     full: full.slice(0,16000),
     photos: photoUrls([...photos, ...excerptPhotos, ...bodyPhotos]),
     published,
     ...(source.editorial?{labels,region:source.region || ""}:{})
    });
   }
   return articles;
  },

  site(raw, source, base) {
   const doc = parseHtml(raw);
   const htmlLang = doc?.documentElement?.getAttribute("lang") || "";
   if (!doc?.body || /^(fa|per|prs)/i.test(htmlLang)) return {items:[],feed:""};
   doc.querySelectorAll("nav,header,footer,aside,form,[hidden]").forEach(node=>node.remove());
   const domains = publisherDomains(source.domain);
   const advertised = Array.from(doc.querySelectorAll('link[rel~="alternate"][href]')).find(link=>{
    const format = link.getAttribute("type") || "";
    const url = httpsUrl(link.getAttribute("href"),base);
    return /application\/(rss|atom)\+xml/i.test(format) && onPublisher(url,domains);
   });
   const feed = advertised ? httpsUrl(advertised.getAttribute("href"),base) : "";
   const found = new Map();
   const headings = doc.querySelectorAll('h2,h3,article h4,main h4,[role="heading"],a[itemprop="headline"]');
   for (const heading of headings) {
    const anchor = heading.closest("a[href]") || heading.querySelector("a[href]") ||
     heading.closest("article")?.querySelector("a[href]");
    const address = httpsUrl(anchor?.getAttribute("href"),base);
    if (!address || !onPublisher(address,domains)) continue;
    const link = new URL(address);
    if (link.pathname.length < 8 || /\/(?:tag|tags|category|author|topics?|about|contact|privacy|subscribe)\b/i.test(link.pathname)) continue;
    link.hash = "";
    const url = link.href;
    const title = normalizeText(heading.textContent);
    if (title.length < 16 || title.length > 240 || persian(title) || found.has(url)) continue;
    const region = heading.closest("article") || anchor;
    const stamp = Date.parse(region.querySelector("time[datetime]")?.getAttribute("datetime") || "");
    found.set(url,{
     id:sha256Prefix20(url),url,domain:source.domain,source:source.name,title,
     published:Number.isNaN(stamp)?"":new Date(stamp).toISOString(),
     photos:photoUrls(inlinePhotos(region,base))
    });
    if (found.size >= 30) break;
   }
   const nextLink=doc.querySelector('link[rel~="next"][href],a[rel~="next"][href]');
   const next=httpsUrl(nextLink?.getAttribute("href")||"",base);
   return {items:[...found.values()],feed,next:onPublisher(next,domains)?next:""};
  },

  page(raw, base) {
   const result = { body: "", photos: [], blocked: false, originalTitle: "" };
   const doc = parseHtml(raw);
   if (!doc || !doc.documentElement) return result;
   const htmlLang = doc.documentElement.getAttribute("lang") || "";
   if (/^(fa|per|prs)/i.test(htmlLang)) return result;

   const head = doc.querySelector('meta[property="og:title"], meta[name="twitter:title"]');
   const h1 = doc.querySelector("article h1, main h1, h1");
   const candidates = [head?.getAttribute("content"), h1?.textContent, doc.title];
   result.originalTitle = candidates.map(value=>normalizeText(value || "")).find(value=>value && !persian(value)) || "";

   const images = [];
   const metas = doc.querySelectorAll('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"]');
   for (let i = 0; i < metas.length; i++) {
    const content = metas[i].getAttribute("content") || "";
    if (content) images.push(httpsUrl(content, base));
   }

   let structured = "";
   const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
   for (let i = 0; i < scripts.length; i++) {
    let parsed;
    try {
     parsed = JSON.parse(scripts[i].textContent || "");
    } catch (_) {
     continue;
    }
    const pending = [parsed];
    while (pending.length) {
     const data = pending.pop();
     if (!data || typeof data !== "object") continue;
     if (Array.isArray(data)) {
      for (const entry of data) pending.push(entry);
      continue;
     }
     if (data["@graph"]) pending.push(data["@graph"]);
     let types = data["@type"] || [];
     if (typeof types === "string") types = [types];
     if (!Array.isArray(types) || !types.some(t => typeof t === "string" && /(Article|BlogPosting)$/.test(t))) {
      continue;
     }
     if (typeof data.headline === "string" && !persian(data.headline)) {
      result.originalTitle = normalizeText(data.headline) || result.originalTitle;
     }
     const access = data.isAccessibleForFree !== undefined ? data.isAccessibleForFree : true;
     if (access === false || access === 0 || access === "0" || (typeof access === "string" && access.toLowerCase() === "false")) {
      result.blocked = true;
     }
     let body = data.articleBody || "";
     if (typeof body === "string" && body) {
      body = /<(p|br|div)\b/i.test(body) ? fragment(body, base)[0] : body.trim();
      if (body.length > structured.length) structured = body;
     }
     if (data.image) images.push(...structuredPhotos(data.image, base));
    }
   }

   const noiseSelector = 'script, nav, footer, header, aside, form, style, [hidden], [class*="related"], [class*="recirc"], [class*="newsletter"], [class*="paywall"]';
   const noise = doc.querySelectorAll(noiseSelector);
   for (let i = 0; i < noise.length; i++) {
    if (noise[i].parentNode) noise[i].parentNode.removeChild(noise[i]);
   }

   let scopes = doc.querySelectorAll('[itemprop="articleBody"], [class*="article-body"], [class*="story-body"], [class*="entry-content"], [data-testid="article-body"]');
   if (!scopes.length) {
    scopes = doc.querySelectorAll('article, main, [role="main"]');
   }
   let visible = "";
   let chosen = null;
   for (let i = 0; i < scopes.length; i++) {
    const text = paragraphs(scopes[i]).join("\n");
    if (text.length > visible.length) {
     visible = text;
     chosen = scopes[i];
    }
   }
   if (chosen) {
    images.push(...inlinePhotos(chosen, base));
   }
   const best = visible.length >= 0.8 * structured.length ? visible : structured;
   if (!result.blocked && !persian(best)) {
    result.body = best;
   }
   result.photos = photoUrls(images);
   return result;
  }
 };

 global.KhabarbinPublishers = {
  normalizeText,
  persian,
  httpsUrl,
  onPublisher,
  publisherDomains,
  photoUrls,
  Publishers,
  sha256: str => (global.NativeNews && typeof global.NativeNews.sha256 === "function")
   ? global.NativeNews.sha256(str)
   : fallbackSha256(str)
 };
 if (typeof module !== "undefined" && module.exports) {
  module.exports = global.KhabarbinPublishers;
 }
})(typeof window !== "undefined" ? window : globalThis);
