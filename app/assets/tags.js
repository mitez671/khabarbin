"use strict";

(function(global) {
 const topics = [
  ["science", "فضا", "space", "astronomy", "نجوم"],
  ["science", "ناسا", "nasa"],
  ["science", "تلسکوپ", "telescope"],
  ["science", "ماهواره", "satellite"],
  ["science", "محیط زیست", "environment"],
  ["science", "اقلیم", "تغییرات اقلیمی", "climate", "climate change"],
  ["science", "سلامت", "health", "public health", "medicine"],
  ["science", "واکسن", "vaccine"],
  ["business", "اقتصاد", "economy", "economic"],
  ["business", "بازار", "market", "markets"],
  ["business", "تورم", "inflation"],
  ["business", "نرخ بهره", "interest rate", "interest rates"],
  ["business", "نفت", "oil", "opec"],
  ["tech", "فناوری", "technology", "tech"],
  ["tech", "گوشی", "smartphone", "smartphones"],
  ["tech", "اندروید", "android"],
  ["tech", "هوش مصنوعی", "artificial intelligence", "ai"],
  ["tech", "یادگیری ماشینی", "machine learning"],
  ["sport", "فوتبال", "football", "soccer"],
  ["sport", "جام جهانی", "world cup"],
  ["sport", "لیگ قهرمانان", "champions league"],
  ["sport", "تنیس", "tennis"],
  ["sport", "المپیک", "olympics"],
  ["world", "سیاست", "politics"],
  ["world", "انتخابات", "election", "elections"],
  ["world", "سازمان ملل", "united nations"],
  ["world", "دیپلماسی", "diplomacy"]
 ];

 function normalize(text) {
  return String(text || "").normalize("NFKC").toLowerCase()
   .replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/[َ-ْٰـ]/g,"")
   .replace(/[\u200c\u200d]/g," ").replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");
 }

 function tag(text) {
  const clean = normalize(text);
  return clean.length <= 60 ? clean : "";
 }

 function terms(wanted) {
  const exact = tag(wanted);
  const related = topics.filter(row=>row.slice(1).some(alias=>normalize(alias)===exact));
  return [...new Set([exact,...related.flatMap(row=>row.slice(1).map(normalize))])].filter(Boolean);
 }

 function rules(tags) { return tags.map(tag).filter(Boolean).map(terms); }
 function matches(text, compiled) {
  const normalized = " " + normalize(text) + " ";
  return compiled.some(group=>group.some(term=>normalized.includes(" "+term+" ")));
 }

 function categories(tags, available, current) {
  const score = new Map(available.map(category=>[category,category===current?1:0]));
  for(const wanted of tags.map(tag)){
   for(const [category,...aliases] of topics){
    if(score.has(category)&&aliases.some(alias=>normalize(alias)===wanted))score.set(category,score.get(category)+3);
   }
  }
  return [...available].sort((a,b)=>score.get(b)-score.get(a));
 }

 global.KhabarbinTags = {tag,rules,matches,categories,suggested:["فضا","فوتبال","هوش مصنوعی","تورم","اقلیم","سیاست"]};
})(typeof window !== "undefined" ? window : globalThis);
