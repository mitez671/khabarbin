"use strict";

(function (global) {
 const STOP = new Set([
  "a", "about", "across", "after", "all", "also", "an", "and", "another", "are", "as", "at", "back", "be", "been", "before",
  "being", "between", "both", "but", "by", "can", "could", "day", "did", "do", "does", "down", "during", "each", "first",
  "for", "four", "from", "get", "good", "had", "has", "have", "he", "her", "here", "his", "how", "in", "into", "is", "it",
  "its", "latest", "last", "make", "may", "more", "most", "must", "near", "new", "news", "next", "not", "now", "of", "off",
  "on", "one", "only", "or", "other", "our", "out", "over", "people", "report", "reports", "said", "say", "says", "second",
  "she", "should", "some", "take", "the", "their", "them", "then", "there", "these", "they", "three", "this", "those", "time",
  "to", "two", "under", "up", "us", "very", "was", "way", "we", "were", "what", "when", "where", "which", "while", "who", "why",
  "will", "with", "would", "year", "years", "you", "your", "world", "live", "updates", "today", "yesterday", "afterward"
 ]);

 function normalizeText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
 }

 function isPersian(text) {
  const s = String(text || "");
  if (/[آپچژگکی]/.test(s)) return true;
  const fa = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const en = (s.match(/[A-Za-z]/g) || []).length;
  return fa > en;
 }

 function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
   curr[0] = i;
   const ca = a.charCodeAt(i - 1);
   for (let j = 1; j <= n; j++) {
    const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
    const del = prev[j] + 1;
    const ins = curr[j - 1] + 1;
    const sub = prev[j - 1] + cost;
    curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
   }
   const tmp = prev;
   prev = curr;
   curr = tmp;
  }
  return prev[n];
 }

 function intersectSet(a, b) {
  const out = new Set();
  for (const item of a) {
   if (b.has(item)) out.add(item);
  }
  return out;
 }

 class Summary {
  _rankPairs(reportsMap) {
   const ids = Object.keys(reportsMap);
   const topics = Object.create(null);
   const terms = Object.create(null);
   for (const id of ids) {
    topics[id] = this._terms(reportsMap[id].title);
    terms[id] = this._terms(reportsMap[id].excerpt);
   }
   const frequency = Object.create(null);
   for (const id of ids) {
    for (const term of topics[id]) {
     frequency[term] = (frequency[term] || 0) + 1;
    }
   }
   const weights = Object.create(null);
   const totalReports = ids.length;
   for (const term of Object.keys(frequency)) {
    weights[term] = 1 + Math.log((1 + totalReports) / (1 + frequency[term]));
   }

   const pairs = [];
   for (let i = 0; i < ids.length; i++) {
    const first = ids[i];
    for (let j = i + 1; j < ids.length; j++) {
     const second = ids[j];
     const one = reportsMap[first];
     const two = reportsMap[second];
     if (one.domain === two.domain || this._tooFarApart(one, two) || this._duplicate(one.excerpt, two.excerpt)) {
      continue;
     }
     const common = intersectSet(topics[first], topics[second]);
     if (common.size < 2) continue;
     const combined = intersectSet(terms[first], terms[second]);
     const overlap = this._weighted(common, weights) /
      Math.max(1.0, Math.min(this._weighted(topics[first], weights), this._weighted(topics[second], weights)));
     if (overlap < 0.60 || (common.size < 3 && combined.size < 4)) continue;
     pairs.push({
      ids: [first, second],
      common,
      score: overlap + Math.min(6, common.size) * 0.09 + Math.min(10, combined.size) * 0.01
     });
    }
   }
   pairs.sort((a, b) => b.score - a.score);
   return pairs;
  }

  groups(reportsMap, translator) {
   const pairs = this._rankPairs(reportsMap);
   const used = new Set();
   const out = [];
   for (const pair of pairs) {
    const [first, second] = pair.ids;
    if (used.has(first) || used.has(second)) continue;
    const left = reportsMap[first];
    const right = reportsMap[second];
    const title = translator.translate(left.title);
    const selected = [];
    for (const report of [left, right]) {
     const sentence = this._pickSentence(report.excerpt, report.title, pair.common);
     const passage = translator.passage(sentence);
     if (passage.translated < 2 || !isPersian(passage.text)) continue;
     selected.push(report.source + " | " + passage.text);
    }
    if (selected.length !== 2 || !isPersian(title)) continue;
    used.add(first);
    used.add(second);
    out.push({ ids: pair.ids, title, body: selected });
    if (out.length >= 4) break;
   }
   return out;
  }

  async groupsAsync(reportsMap, translator) {
   if (!translator.useNeural || !translator.useNeural()) {
    return this.groups(reportsMap, translator);
   }
   const pairs = this._rankPairs(reportsMap);
   const used = new Set();
   const candidates = [];
   for (const pair of pairs) {
    const [first, second] = pair.ids;
    if (used.has(first) || used.has(second)) continue;
    const left = reportsMap[first];
    const right = reportsMap[second];
    const s1 = this._pickSentence(left.excerpt, left.title, pair.common);
    const s2 = this._pickSentence(right.excerpt, right.title, pair.common);
    used.add(first);
    used.add(second);
    candidates.push({ ids: pair.ids, left, right, s1, s2 });
    if (candidates.length >= 4) break;
   }
   if (!candidates.length) return [];

   const batch = [];
   for (const c of candidates) {
    batch.push(c.left.title, c.s1, c.s2);
   }
   const translated = await translator.translateBatch(batch, "summary");
   const out = [];
   for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const title = translated.texts[i * 3] || "";
    const p1 = translated.texts[i * 3 + 1] || "";
    const p2 = translated.texts[i * 3 + 2] || "";
    if (!isPersian(title) || !isPersian(p1) || !isPersian(p2)) continue;
    out.push({
     ids: c.ids,
     title,
     body: [c.left.source + " | " + p1, c.right.source + " | " + p2]
    });
   }
   return out;
  }

  _terms(text) {
   const matches = String(text || "").toLowerCase().match(/[a-z][a-z0-9-]{2,}|[0-9]{2,}/g) || [];
   const words = new Set();
   for (let term of matches) {
    if (STOP.has(term)) continue;
    if (term.length >= 6 && term.endsWith("ies")) {
     term = term.slice(0, -3) + "y";
    } else if (term.length >= 5 && term.endsWith("s") && !term.endsWith("ss")) {
     term = term.slice(0, -1);
    }
    words.add(term);
   }
   return words;
  }

  _weighted(termSet, weights) {
   let sum = 0.0;
   for (const term of termSet) {
    sum += weights[term] !== undefined ? weights[term] : 1.0;
   }
   return sum;
  }

  _tooFarApart(one, two) {
   const first = Date.parse(one.published || "");
   const second = Date.parse(two.published || "");
   return !Number.isNaN(first) && !Number.isNaN(second) && Math.abs(first - second) > 259200000;
  }

  _duplicate(oneRaw, twoRaw) {
   const one = normalizeText(String(oneRaw || "").toLowerCase());
   const two = normalizeText(String(twoRaw || "").toLowerCase());
   if (one === two) return true;
   const a = this._terms(one);
   const b = this._terms(two);
   const commonCount = intersectSet(a, b).size;
   if (Math.min(one.length, two.length) < 100 || commonCount < Math.max(a.size, b.size) * 0.9) {
    return false;
   }
   return levenshtein(one.slice(0, 360), two.slice(0, 360)) < Math.min(one.length, two.length, 360) * 0.10;
  }

  _pickSentence(text, title, common) {
   const raw = String(text || "");
   const sentences = raw.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z0-9“"])/);
   let best = title;
   let maximum = -1;
   for (const item of sentences.slice(0, 12)) {
    const sentence = normalizeText(item);
    const len = sentence.length;
    if (len < 30 || len > 450 || /^(Read more|Continue reading|Sign up|Subscribe)/i.test(sentence)) {
     continue;
    }
    const matches = intersectSet(common, this._terms(sentence)).size;
    if (matches > maximum && matches > 0) {
     best = sentence;
     maximum = matches;
    }
   }
   return best;
  }
 }

 global.KhabarbinSummary = Summary;
 if (typeof module !== "undefined" && module.exports) {
  module.exports = { Summary };
 }
})(typeof window !== "undefined" ? window : globalThis);
