"use strict";

(function (global) {
 const STORAGE_KEY = "khabarbin-related-pool-v1";
 const MAX_POOL = 260;

 const FA_STOP = new Set([
  "در","به","از","که","می","این","آن","است","را","با","برای","های","شد","شود","کرد","کردن","یک",
  "هم","تا","بر","یا","اما","نیز","وی","او","خود","دیگر","پس","پیش","بین","روی","زیر","کنار",
  "طی","گزارش","خبر","اخبار","تازه","جدید","درباره","مورد","بسیار","خیلی","همه","فقط","حتی",
  "چند","چگونه","چرا","چه","کجا","وقتی","اگر","ولی","بلکه","چون","زیرا","بدون","توسط","سوی",
  "اعلام","گفت","داد","داشت","بود","هست","نیست","شدند","کردند","می‌شود","می‌کند","خواهد",
  "باید","نباید","مقابل","براساس","طبق","نسبت","حال","حالا","امروز","دیروز","فردا","سال","ماه",
  "روز","هفته","ساعت","دقیقه","بیشتر","کمتر","اول","دوم","سوم","آخر","جدیدترین","مهم","فوری"
 ]);

 const EN_STOP = new Set([
  "the","and","for","that","with","from","this","are","was","were","has","have","had","not",
  "but","you","all","can","her","his","its","our","out","who","get","now","new","one","two",
  "after","over","into","says","said","say","more","about","than","then","them","they","their",
  "will","would","could","should","what","when","where","which","while","been","being","also",
  "just","only","some","most","very","much","many","such","how","why","news","report","latest",
  "update","live","breaking","watch","video","photo","photos","amid","around","near","year","years"
 ]);

 const pool = new Map();
 let loaded = false;

 function normalizeText(text) {
  return String(text || "")
   .toLowerCase()
   .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
   .replace(/[يئ]/g, "ی")
   .replace(/ك/g, "ک")
   .replace(/[أإآ]/g, "ا")
   .replace(/ة/g, "ه")
   .replace(/\u200c/g, " ")
   .replace(/[^\u0600-\u06FFa-z0-9\s]/g, " ")
   .replace(/\s+/g, " ")
   .trim();
 }

 function tokenize(text) {
  const clean = normalizeText(text);
  if (!clean) return [];
  const raw = clean.split(" ");
  const words = [];
  for (let i = 0; i < raw.length; i++) {
   const w = raw[i];
   if (w.length < 2) continue;
   if (/^\d+$/.test(w)) continue;
   const isEn = /^[a-z0-9]+$/.test(w);
   if (isEn) {
    if (w.length < 3 || EN_STOP.has(w)) continue;
   } else {
    if (FA_STOP.has(w)) continue;
   }
   words.push(w);
  }
  const tokens = words.slice();
  for (let i = 0; i < words.length - 1; i++) {
   tokens.push(words[i] + "_" + words[i + 1]);
  }
  return tokens;
 }

 function itemKey(item) {
  if (!item) return "";
  if (item.id) return String(item.id);
  if (item.url) return String(item.url);
  return normalizeText(item.title || item.originalTitle || "");
 }

 function extractSnippet(item) {
  const parts = [item.title || "", item.originalTitle || ""];
  if (Array.isArray(item.body) && item.body.length) {
   parts.push(item.body.slice(0, 2).join(" "));
  }
  return parts.join(" ");
 }

 function loadPool() {
  if (loaded) return;
  loaded = true;
  try {
   const raw = localStorage.getItem(STORAGE_KEY);
   if (!raw) return;
   const arr = JSON.parse(raw);
   if (!Array.isArray(arr)) return;
   for (const entry of arr) {
    if (!entry || !entry.key || !entry.item || !entry.item.title) continue;
    pool.set(entry.key, entry);
   }
  } catch (_) {}
 }

 function savePool() {
  try {
   const arr = Array.from(pool.values())
    .sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))
    .slice(0, MAX_POOL);
   pool.clear();
   for (const e of arr) pool.set(e.key, e);
   localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
  } catch (_) {}
 }

 function compactItem(item) {
  return {
   id: item.id || "",
   title: item.title || "",
   originalTitle: item.originalTitle || "",
   url: item.url || "",
   source: item.source || "",
   domain: item.domain || "",
   published: item.published || "",
   region: item.region || "",
   readingKind: item.readingKind || "",
   readingMinutes: item.readingMinutes || 0,
   photos: Array.isArray(item.photos) ? item.photos.slice(0, 2) : [],
   body: Array.isArray(item.body) ? item.body.slice(0, 2) : []
  };
 }

 function ingest(items, category) {
  loadPool();
  if (!Array.isArray(items) || !items.length) return;
  const now = Date.now();
  let changed = false;
  for (const item of items) {
   if (!item || !item.title) continue;
   const key = itemKey(item);
   if (!key) continue;
   const prev = pool.get(key);
   const merged = prev ? {
    ...prev.item,
    ...compactItem(item),
    body: (Array.isArray(item.body) && item.body.length) ? item.body.slice(0, 2) : (prev.item.body || [])
   } : compactItem(item);
   pool.set(key, {
    key,
    category: category || item.category || (prev && prev.category) || "",
    seenAt: now,
    item: merged
   });
   changed = true;
  }
  if (changed) savePool();
 }

 function termFreq(tokens) {
  const tf = new Map();
  for (const t of tokens) {
   tf.set(t, (tf.get(t) || 0) + 1);
  }
  return tf;
 }

 function findRelated(targetItem, targetCategory, options) {
  loadPool();
  if (!targetItem) return [];
  const opts = options || {};
  const limit = opts.limit || 4;
  const minScore = typeof opts.minScore === "number" ? opts.minScore : 0.13;
  const extraItems = Array.isArray(opts.extraItems) ? opts.extraItems : [];

  const targetKey = itemKey(targetItem);
  const targetUrl = (targetItem.url || "").trim();
  const targetNormTitle = normalizeText(targetItem.title || "");

  const candidates = new Map();
  for (const [k, entry] of pool.entries()) {
   candidates.set(k, entry);
  }
  for (const ex of extraItems) {
   if (!ex || !ex.item || !ex.item.title) continue;
   const k = itemKey(ex.item);
   if (k && !candidates.has(k)) {
    candidates.set(k, { key: k, category: ex.category || "", item: ex.item });
   }
  }

  const targetTokens = tokenize(extractSnippet(targetItem));
  if (!targetTokens.length) return [];

  const docs = [];
  const df = new Map();

  const targetUnique = new Set(targetTokens);
  for (const tok of targetUnique) df.set(tok, (df.get(tok) || 0) + 1);

  for (const entry of candidates.values()) {
   const it = entry.item;
   if (!it || !it.title) continue;
   if (entry.key === targetKey) continue;
   if (targetUrl && it.url && it.url.trim() === targetUrl) continue;
   const normTitle = normalizeText(it.title);
   if (!normTitle || normTitle === targetNormTitle) continue;

   const toks = tokenize(extractSnippet(it));
   if (!toks.length) continue;
   const uniq = new Set(toks);
   for (const tok of uniq) df.set(tok, (df.get(tok) || 0) + 1);
   docs.push({ entry, toks });
  }

  if (!docs.length) return [];

  const totalDocs = docs.length + 1;
  const idf = tok => Math.log((totalDocs + 1) / ((df.get(tok) || 0) + 1)) + 1;

  const targetTf = termFreq(targetTokens);
  const targetVec = new Map();
  let targetNormSq = 0;
  for (const [tok, count] of targetTf.entries()) {
   const isBigram = tok.includes("_");
   const w = (1 + Math.log(count)) * idf(tok) * (isBigram ? 1.35 : 1.0);
   targetVec.set(tok, w);
   targetNormSq += w * w;
  }
  const targetNorm = Math.sqrt(targetNormSq) || 1;

  const scored = [];
  for (const doc of docs) {
   const tf = termFreq(doc.toks);
   let dot = 0;
   let docNormSq = 0;
   const shared = [];

   for (const [tok, count] of tf.entries()) {
    const isBigram = tok.includes("_");
    const w = (1 + Math.log(count)) * idf(tok) * (isBigram ? 1.35 : 1.0);
    docNormSq += w * w;
    const tw = targetVec.get(tok);
    if (tw) {
     dot += tw * w;
     if (!isBigram && tok.length >= 3) shared.push({ tok, weight: tw * w });
    }
   }
   if (dot <= 0) continue;

   let score = dot / (targetNorm * (Math.sqrt(docNormSq) || 1));

   // Soft boost for same category or region, plus cross-source diversity bonus
   const sameCat = targetCategory && doc.entry.category && targetCategory === doc.entry.category;
   const sameReg = targetItem.region && doc.entry.item.region && targetItem.region === doc.entry.item.region;
   const diffSource = targetItem.domain && doc.entry.item.domain && targetItem.domain !== doc.entry.item.domain;

   if (sameCat) score += 0.03;
   if (sameReg) score += 0.025;
   if (diffSource && score >= minScore) score += 0.04;

   if (score < minScore) continue;

   shared.sort((a, b) => b.weight - a.weight);
   const sharedTerms = shared.slice(0, 3).map(s => s.tok);

   scored.push({
    item: doc.entry.item,
    category: doc.entry.category || targetCategory || "",
    score: Math.min(0.99, score),
    percent: Math.min(99, Math.round(score * 100)),
    sharedTerms,
    samePublisher: !diffSource
   });
  }

  scored.sort((a, b) => b.score - a.score);

  // Deduplicate near-identical titles among results
  const picked = [];
  const pickedTitles = [];
  for (const cand of scored) {
   if (picked.length >= limit) break;
   const norm = normalizeText(cand.item.title);
   const tooClose = pickedTitles.some(prev => prev === norm);
   if (tooClose) continue;
   pickedTitles.push(norm);
   picked.push(cand);
  }
  return picked;
 }

 global.KhabarbinRelated = {
  ingest,
  findRelated,
  normalizeText,
  tokenize
 };
})(window);
