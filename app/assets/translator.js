"use strict";

(function (global) {
 const CONTRACTIONS = {
  "don't": "do not", "doesn't": "does not", "didn't": "did not",
  "isn't": "is not", "aren't": "are not", "wasn't": "was not", "weren't": "were not",
  "hasn't": "has not", "haven't": "have not", "hadn't": "had not",
  "won't": "will not", "wouldn't": "would not", "can't": "cannot",
  "couldn't": "could not", "shouldn't": "should not", "mustn't": "must not",
  "they're": "they are", "it's": "it is", "he's": "he is", "she's": "she is",
  "we're": "we are", "they've": "they have", "we've": "we have"
 };

 const BASE_FORMS = {
  announce: ["اعلام کرد", "اعلام می‌کند"], approve: ["تصویب کرد", "تصویب می‌کند"],
  confirm: ["تأیید کرد", "تأیید می‌کند"], deny: ["تکذیب کرد", "تکذیب می‌کند"],
  find: ["یافت", "می‌یابد"], launch: ["راه‌اندازی کرد", "راه‌اندازی می‌کند"],
  release: ["منتشر کرد", "منتشر می‌کند"], report: ["گزارش داد", "گزارش می‌دهد"],
  say: ["گفت", "می‌گوید"], support: ["حمایت کرد", "حمایت می‌کند"],
  vote: ["رأی داد", "رأی می‌دهد"], win: ["برد", "می‌برد"],
  sign: ["امضا کرد", "امضا می‌کند"], reject: ["رد کرد", "رد می‌کند"],
  increase: ["افزایش یافت", "افزایش می‌یابد"], stop: ["متوقف شد", "متوقف می‌شود"]
 };

 const PLURAL_ACTORS = new Set([
  "they", "we", "researchers", "scientists", "officials", "authorities", "reports", "investors", "voters", "governments",
  "companies", "leaders", "people", "players", "workers", "experts", "police", "teams", "users", "children", "men", "women",
  "negotiators", "analysts", "markets", "shares", "prices", "rates", "temperatures"
 ]);

 const PERSIAN_DIGITS = {
  "0": "۰", "1": "۱", "2": "۲", "3": "۳", "4": "۴",
  "5": "۵", "6": "۶", "7": "۷", "8": "۸", "9": "۹",
  ".": "٫", ",": "٬"
 };

 const PLURAL_VERB_MAP = {
  "کرد": "کردند", "داد": "دادند", "گفت": "گفتند", "دید": "دیدند", "یافت": "یافتند", "برد": "بردند",
  "شد": "شدند", "شده": "شده‌اند", "بود": "بودند", "داشت": "داشتند", "است": "هستند",
  "نکرد": "نکردند", "نداد": "ندادند", "نگفت": "نگفتند", "نبود": "نبودند", "نشد": "نشدند",
  "می‌کند": "می‌کنند", "می‌گوید": "می‌گویند", "می‌یابد": "می‌یابند", "می‌دهد": "می‌دهند"
 };

 const DETERMINERS = new Set(["a", "an", "the", "many", "some", "several"]);
 const END_MARKS = new Set([",", ";", "."]);
 const MAY_PREV = new Set(["in", "of", "during", "since", "last"]);
 const CLAUSE_MARKS = new Set(["،", "؛", "؟", ".", "!", ":"]);
 const RA_BREAK_PREPS = new Set(["در", "در طول", "پس از", "پیش از", "به میزان"]);

 let TOKEN_RE;
 let SINGLE_MARK_RE;
 try {
  TOKEN_RE = new RegExp("https?://[^\\s<>]+|[A-Za-z]+(?:['-][A-Za-z]+)*|[0-9]+(?:[.,][0-9]+)*|[^\\s\\p{L}\\p{N}]|[\\p{L}\\p{N}]+", "gu");
  SINGLE_MARK_RE = new RegExp("^[^\\p{L}\\p{N}]$", "u");
 } catch (_) {
  TOKEN_RE = /https?:\/\/[^\s<>]+|[A-Za-z]+(?:['-][A-Za-z]+)*|[0-9]+(?:[.,][0-9]+)*|[^\sA-Za-z0-9\u00C0-\u024F\u0600-\u06FF]|[A-Za-z0-9\u00C0-\u024F\u0600-\u06FF]+/g;
  SINGLE_MARK_RE = /^[^A-Za-z0-9\u00C0-\u024F\u0600-\u06FF]$/;
 }

 let trSeq = 0;
 const pendingTr = new Map();

 global._onTranslateDone = (reqId, resJson) => {
  const cb = pendingTr.get(reqId);
  if (!cb) return;
  pendingTr.delete(reqId);
  try {
   cb.resolve(JSON.parse(resJson || "{}"));
  } catch (err) {
   cb.reject(err);
  }
 };

 function nativeTranslate(payload) {
  if (!global.NativeNews || typeof global.NativeNews.translateAsync !== "function") {
   return Promise.resolve({ ok: false, error: "Native bridge unavailable" });
  }
  return new Promise((resolve, reject) => {
   const id = ++trSeq;
   pendingTr.set(id, { resolve, reject });
   global.NativeNews.translateAsync(JSON.stringify(payload), id);
  });
 }

 class Translator {
  constructor() {
   this.words = Object.create(null);
   this.loaded = false;
   this._loading = null;
   this.lastUsedEngine = "hidden";
   this.lastWarning = "";
  }

  getConfig() {
   const storage = typeof localStorage !== "undefined" ? localStorage : null;
   const defModel = (global.NativeNews && typeof global.NativeNews.defaultGeminiModel === "function")
    ? global.NativeNews.defaultGeminiModel() : "gemini-2.5-flash";
   const savedKey = storage ? storage.getItem("gemini_key") : null;
   return {
    engine: (storage && storage.getItem("engine")) || "hidden",
    apiKey: savedKey ? savedKey.trim() : "",
    model: (storage && storage.getItem("gemini_model")) || defModel,
    baseUrl: (storage && storage.getItem("gemini_base")) || ""
   };
  }

  useNeural() {
   const cfg = this.getConfig();
   return (cfg.engine === "hidden" || cfg.engine === "gemini" || cfg.engine === "google") &&
    Boolean(global.NativeNews && typeof global.NativeNews.translateAsync === "function");
  }

  activeEngine() {
   const cfg = this.getConfig();
   if (cfg.engine === "dict" || !this.useNeural()) return "rules-v1";
   if (cfg.engine === "hidden" || cfg.engine === "google") return "google-v1";
   return "gemini-" + cfg.model;
  }

  async testConnection() {
   const cfg = this.getConfig();
   return nativeTranslate({
    engine: "gemini",
    apiKey: cfg.apiKey,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    mode: "test",
    texts: ["Hello world"]
   });
  }

  loadFromTexts(wiktionaryText, newsText) {
   this.words = Object.create(null);
   const overrides = Object.create(null);
   const files = [
    { name: "wiktionary.tsv", text: wiktionaryText },
    { name: "news.tsv", text: newsText }
   ];
   for (const file of files) {
    const lines = String(file.text || "").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
     const line = lines[i];
     if (!line || line[0] === "#") continue;
     const first = line.indexOf("|");
     if (first <= 0) continue;
     const second = line.indexOf("|", first + 1);
     if (second === -1) continue;
     const phrase = line.slice(0, first);
     const translation = line.slice(first + 1, second);
     const kind = line.slice(second + 1);
     if (file.name === "news.tsv" && !overrides[phrase]) {
      this.words[phrase] = Object.create(null);
      overrides[phrase] = true;
     }
     if (!this.words[phrase]) {
      this.words[phrase] = Object.create(null);
     }
     this.words[phrase][kind] = translation;
    }
   }
   this.loaded = true;
  }

  async ensureLoaded() {
   if (this.loaded) return;
   if (this._loading) return this._loading;
   this._loading = (async () => {
    const [wRes, nRes] = await Promise.all([fetch("wiktionary.tsv"), fetch("news.tsv")]);
    if (!wRes.ok || !nRes.ok) {
     throw new Error("واژه‌نامهٔ فارسی داخل برنامه پیدا نشد.");
    }
    const [wText, nText] = await Promise.all([wRes.text(), nRes.text()]);
    this.loadFromTexts(wText, nText);
   })();
   try {
    await this._loading;
   } finally {
    this._loading = null;
   }
  }

  async translateBatch(texts, mode = "translate") {
   const list = (texts || []).map(t => String(t || ""));
   if (!list.length) return { texts: [], engine: this.activeEngine() };
   const cfg = this.getConfig();
   if (this.useNeural()) {
    const res = await nativeTranslate({
     engine: cfg.engine,
     apiKey: cfg.apiKey,
     model: cfg.model,
     baseUrl: cfg.baseUrl,
     mode,
     texts: list
    });
    if (res && res.ok && Array.isArray(res.translations) && res.translations.length === list.length) {
     this.lastUsedEngine = res.engine || cfg.engine;
     this.lastWarning = res.warning || "";
     return {
      texts: res.translations.map(s => String(s || "").trim()),
      engine: res.engine || cfg.engine
     };
    }
    this.lastWarning = (res && res.error) ? res.error : "";
   }
   await this.ensureLoaded();
   this.lastUsedEngine = "dict";
   return {
    texts: list.map(t => this.translate(t)),
    engine: "rules-v1"
   };
  }

  translate(text) {
   return this.passage(text).text;
  }

  passage(rawText) {
   let text = String(rawText || "").replace(/[’‘]/g, "'");
   text = text.replace(/\b[A-Za-z]+(?:'[A-Za-z]+)?\b/g, m => CONTRACTIONS[m.toLowerCase()] || m);
   const tokens = text.match(TOKEN_RE) || [];
   const lower = tokens.map(t => t.toLowerCase());
   const parts = [];
   let unknown = 0;
   let translated = 0;
   let openingQuote = true;

   for (let i = 0, max = tokens.length; i < max;) {
    const word = tokens[i];
    const previous = i > 0 ? lower[i - 1] : "";
    const next = i + 1 < max ? lower[i + 1] : "";

    if (lower[i] === "by" && /^[0-9]/.test(next)) {
     parts.push(["p", "به میزان", false]);
     translated++;
     i++;
     continue;
    }

    const verb = this._auxiliary(lower, i);
    if (verb !== null) {
     parts.push(["v", verb[1], false]);
     translated += verb[0];
     i += verb[0];
     continue;
    }

    if (word === "May" && (/^[0-9]+$/.test(tokens[i + 1] || "") || MAY_PREV.has(previous))) {
     parts.push(["n", "مه", false]);
     translated++;
     i++;
     continue;
    }

    if (/^[0-9]/.test(word)) {
     const converted = word.replace(/[0-9.,]/g, ch => PERSIAN_DIGITS[ch] || ch);
     parts.push(["num", converted, false]);
     i++;
     continue;
    }

    let matched = false;
    for (let count = Math.min(5, max - i); count > 0; count--) {
     const phrase = lower.slice(i, i + count).join(" ");
     const entry = this.words[phrase];
     if (!entry) continue;
     const kind = this._kind(entry, previous, next);
     parts.push([kind, entry[kind], kind === "n" && PLURAL_ACTORS.has(phrase)]);
     translated += count;
     i += count;
     matched = true;
     break;
    }
    if (matched) continue;

    if (/^[A-Za-z]/.test(word) && !word.includes("://")) {
     const fallback = this._plural(lower[i]);
     if (fallback !== null) {
      parts.push(["n", fallback, true]);
      translated++;
     } else {
      parts.push(["u", word, false]);
      unknown++;
     }
    } else {
     let mapped = word;
     if (word === ",") mapped = "،";
     else if (word === ";") mapped = "؛";
     else if (word === "?") mapped = "؟";
     else if (word === "%") mapped = "درصد";
     else if (word === "&") mapped = "و";
     else if (word === '"') {
      mapped = openingQuote ? "«" : "»";
      openingQuote = !openingQuote;
     }
     const kind = SINGLE_MARK_RE.test(word) ? "mark" : "u";
     parts.push([kind, mapped, false]);
     if (kind === "u" && !/[\u0600-\u06FF]/.test(word)) {
      unknown++;
     }
    }
    i++;
   }

   const filtered = parts.filter(p => p[1] !== "");
   const ordered = this._order(filtered);
   let out = ordered.map(p => p[1]).join(" ");
   out = out.replace(/\s+([،؛؟.!:])/g, "$1");
   out = out.replace(/([«(\[])\s+|\s+([»)\]])/g, "$1$2");
   return { text: out.trim(), unknown, translated };
  }

  _kind(entry, previous, next) {
   if (entry.v !== undefined || entry.i !== undefined) {
    if (entry.n !== undefined && (DETERMINERS.has(previous) || next === "" || END_MARKS.has(next))) {
     return "n";
    }
    return entry.v !== undefined ? "v" : "i";
   }
   if (entry.a !== undefined && entry.n !== undefined && this.words[next] && this.words[next].n) {
    return "a";
   }
   for (const k in entry) return k;
   return "n";
  }

  _auxiliary(words, i) {
   const helper = words[i];
   const negative = words[i + 1] === "not";
   const base = words[i + (negative ? 2 : 1)] || "";
   const forms = BASE_FORMS[base];
   if (!forms) return null;

   if (helper === "did" || helper === "does" || helper === "do") {
    let value = forms[helper === "did" ? 0 : 1];
    if (negative) {
     value = value.replace(/(?:^| )([^ ]+)$/, m => (m.startsWith(" ") ? " ن" + m.slice(1) : "ن" + m));
    }
    return [negative ? 3 : 2, value];
   }
   if (helper === "will") {
    const bits = forms[0].split(" ");
    const past = bits.pop();
    const future = (negative ? "نخواهد " : "خواهد ") + past;
    bits.push(future);
    return [negative ? 3 : 2, bits.join(" ")];
   }
   return null;
  }

  _plural(word) {
   if (word.length < 4 || !/^[a-z]+s$/.test(word)) return null;
   const forms = [word.slice(0, -1)];
   if (word.endsWith("ies")) forms.push(word.slice(0, -3) + "y");
   if (word.endsWith("es")) forms.push(word.slice(0, -2));
   for (const form of forms) {
    if (this.words[form] && this.words[form].n !== undefined) {
     return this.words[form].n + "‌ها";
    }
   }
   return null;
  }

  _order(inputParts) {
   const parts = inputParts.slice();
   for (let i = 0; i + 1 < parts.length; i++) {
    if (parts[i][0] !== "a") continue;
    let end = i + 1;
    while (end < parts.length && parts[end][0] === "a") end++;
    if (end < parts.length && parts[end][0] === "n") {
     const noun = parts[end].slice();
     const adjectives = parts.slice(i, end).map(p => p[1]).reverse();
     noun[1] += (noun[1].endsWith("ه") ? "ٔ " : " ") + adjectives.join(" ");
     parts.splice(i, end - i + 1, noun);
    }
   }
   const groups = [];
   let segment = [];
   for (const part of parts) {
    if (part[0] === "c" || (part[0] === "mark" && CLAUSE_MARKS.has(part[1]))) {
     groups.push(...this._clause(segment));
     groups.push(part);
     segment = [];
    } else {
     segment.push(part);
    }
   }
   groups.push(...this._clause(segment));
   return groups;
  }

  _clause(parts) {
   const verbs = [];
   for (let i = 0; i < parts.length; i++) {
    if (parts[i][0] === "v" || parts[i][0] === "i") verbs.push(i);
   }
   if (verbs.length !== 1 || verbs[0] < 1 || verbs[0] >= parts.length - 1) return parts;
   const position = verbs[0];
   const verb = parts[position].slice();
   const before = parts.slice(0, position);
   const after = parts.slice(position + 1);

   if (!before.some(p => p[0] === "n" || p[0] === "u") || parts.some(p => p[0] === "mark")) {
    return parts;
   }
   for (const part of before) {
    if (part[2]) {
     verb[1] = this._pluralVerb(verb[1]);
     break;
    }
   }
   const first = after[0][0];
   if (verb[0] === "v" && first !== "p" && first !== "num" && after.some(p => p[0] === "n")) {
    let marker = after.length;
    for (let idx = 0; idx < after.length; idx++) {
     if (after[idx][0] === "p" && RA_BREAK_PREPS.has(after[idx][1])) {
      marker = idx;
      break;
     }
    }
    after.splice(marker, 0, ["x", "را", false]);
   }
   return [...before, ...after, verb];
  }

  _pluralVerb(verb) {
   const parts = verb.split(" ");
   const last = parts.pop();
   if (last === "است" && parts.length > 0 && parts[parts.length - 1].endsWith("ه")) {
    return parts.join(" ") + "‌اند";
   }
   parts.push(PLURAL_VERB_MAP[last] || last);
   return parts.join(" ");
  }
 }

 global.KhabarbinTranslator = Translator;
 if (typeof module !== "undefined" && module.exports) {
  module.exports = { Translator };
 }
})(typeof window !== "undefined" ? window : globalThis);
