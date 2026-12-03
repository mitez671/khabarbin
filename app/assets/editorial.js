"use strict";

const newsRegions = {
 east:"شرق آسیا",south:"جنوب آسیا",southeast:"جنوب‌شرق آسیا",middle:"خاورمیانه",
 africa:"آفریقا",europe:"اروپا",americas:"قارهٔ آمریکا",oceania:"اقیانوسیه"
};

const editorialSections = {
 regional:{label:"رسانه‌های محلی",sources:regionalSources},
 weekend:{label:"خواندنی‌های آخر هفته",sources:weekendSources}
};
Object.assign(catalog,editorialSections);

function editorialBatch(category,sources,rotation) {
 const groups = category==="regional"&&sources.length>16
  ? Object.keys(newsRegions).map(region=>sources.filter(source=>source.region===region)).filter(group=>group.length)
  : [sources];
 const size = Math.floor(16/groups.length);
 return groups.flatMap(group=>{
  if(group.length<=size)return group;
  const start=(rotation*size)%group.length;
  return Array.from({length:size},(_,i)=>group[(start+i)%group.length]);
 });
}

function readingMinutes(text) {
 const count=String(text||"").trim().split(/\s+/).filter(Boolean).length;
 return count>=140?Math.max(1,Math.round(count/200)):0;
}

function weekendArticle(article,curated) {
 const labels=article.labels||[];
 const metadata=labels.join(" ").toLowerCase();
 const title=article.title.toLowerCase();
 if(/^(?:podcast|newsletter|live updates|daily briefing|quiz)[:\s]/.test(title) ||
    labels.some(label=>/^(?:podcasts?|videos?|newsletters?|live blog|sponsored(?: content)?)$/i.test(label.trim())))return null;
 const minutes=readingMinutes(article.full);
 const format=metadata+" "+title;
 let readingKind="";
 if(/\b(?:photo essay|photo story|in pictures|photojournalism|photostory)\b/.test(format) ||
    (article.photos.length>=4&&article.excerpt.length>=110))readingKind="photo";
 else if(/\b(?:interviews?|q\s*&\s*a|in conversation with)\b/.test(format))readingKind="interview";
 else if(/\b(?:essays?|personal narrative|first person)\b/.test(metadata))readingKind="essay";
 else if(/\b(?:features?|long[ -]?reads?|long[ -]?form|investigations?|in[ -]?depth|reportage|deep dives?)\b/.test(metadata) ||
    minutes>=3)readingKind="report";
 else if(curated&&article.excerpt.length>=90)readingKind=curated;
 if(!readingKind)return null;
 return {...article,readingKind,readingMinutes:minutes};
}

function editorialOrder(articles,byRegion) {
 const publishers=new Map(), regions=new Map(), rounds=[];
 for(const item of articles){
  const publisherCount=publishers.get(item.domain)||0;
  const regionCount=byRegion?(regions.get(item.region)||0):0;
  const rank=Math.max(publisherCount,Math.floor(regionCount/2));
  if(!rounds[rank])rounds[rank]=[];
  rounds[rank].push(item);
  publishers.set(item.domain,publisherCount+1);
  regions.set(item.region,regionCount+1);
 }
 return rounds.flat();
}
