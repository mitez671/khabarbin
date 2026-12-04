"use strict";
const $=id=>document.getElementById(id);
const number=new Intl.NumberFormat("fa-IR");
const dates=new Intl.DateTimeFormat("fa-IR",{year:"numeric",month:"short",day:"numeric",timeZone:"Asia/Tehran"});
let topic="science", activeRegion="", panel="", epoch=0, gallery=null, before=0, panelBack=null;
let busy=false, feedPager=null, currentFeedItems=[];
const cache=new Map(), favoriteCache=new Map();
const backend=new window.KhabarbinBackend(catalog);
const isDemo=()=>localStorage.getItem("mode")==="demo"||!window.NativeNews;

function node(tag,text="",cls=""){
 const n=document.createElement(tag); n.textContent=text;if(cls)n.className=cls;return n;
}
function btn(text,fn,cls=""){const b=node("button",text,cls);b.type="button";b.onclick=fn;return b;}
const sources=new Map();
function rebuildSources(){
 sources.clear();
for(const group of Object.values(catalog)){
 for(const source of group.sources){
  if(!sources.has(source.domain)||!sources.get(source.domain).feed)sources.set(source.domain,source);
 }
}
}
rebuildSources();
function storyLink(text,open,cls){
 const link=node("a",text,cls);
 link.href="#story";
 link.onclick=event=>{event.preventDefault();open();};
 return link;
}

function collectCachedItems(){
 const out=[];
 for(const entry of cache.values()){
  if(entry&&entry.result&&Array.isArray(entry.result.items)){
   for(const it of entry.result.items)out.push({item:it,category:it.category||""});
  }
 }
 for(const entry of favoriteCache.values()){
  if(entry&&Array.isArray(entry.articles)){
   for(const it of entry.articles)out.push({item:it,category:it.category||""});
  }
 }
 if(isDemo()&&typeof archive==="object"&&archive){
  for(const [cat,it] of Object.entries(archive)){
   if(it)out.push({item:it,category:cat});
  }
 }
 return out;
}

function syncSmartNotifications(){
 if(!window.NativeNews||typeof window.NativeNews.syncNotificationContext!=="function")return;
 try{
  const feeds=[];
  const seen=new Set();
  const group=catalog[topic];
  const ordered=[...(group?group.sources:[]),...Object.values(catalog).flatMap(g=>g.sources)];
  for(const s of ordered){
   if(!s||!s.feed||seen.has(s.feed))continue;
   seen.add(s.feed);
   feeds.push({url:s.feed,domain:s.domain,source:s.name||s.domain});
   if(feeds.length>=8)break;
  }
  window.NativeNews.syncNotificationContext(JSON.stringify({
   feeds,
   keywords:savedTags()
  }));
 }catch(_){}
}

function showPanel(kind,back=()=>showPanel("")){
 if(gallery)closeGallery();
 const returning=panel&&!kind;
 if(panel||kind)resetPhotoQueue();
 if(!panel&&kind)before=window.scrollY;
 $("topics").hidden=!!kind;
 panel=kind;panelBack=kind?back:null;$("refresh").hidden=!!kind&&kind!=="tags";$("feed").hidden=!!kind;$("panel").hidden=!kind;$("panel").replaceChildren();
 for(const [id,current] of [["feedlink",!kind],["favorites",kind==="tags"],["directory",kind==="directory"]]){
  if(current)$(id).setAttribute("aria-current","page");else $(id).removeAttribute("aria-current");
 }
 if(kind)window.scrollTo(0,0);
 else if(returning){window.scrollTo(0,before);queueCardPhotos($("cards").children);animateNews($("feed"));}
}
function restoreCurrentView(){
 if(!panel)return ()=>showPanel("");
 const kind=panel,back=panelBack,scroll=window.scrollY,content=[...$("panel").childNodes];
 return ()=>{
  showPanel(kind,back);$("panel").append(...content);
  window.scrollTo(0,scroll);
  queueCardPhotos($("panel").querySelectorAll(".card"));
 };
}
window.backNews=()=>{
 if(gallery){closeGallery();return true;}if(panelBack){panelBack();return true;}return false;
};
function images(item){return (item.photos||[]).filter(s=>typeof s==="string"&&(s.startsWith("https://")||/^webb(?:_comparison)?\.jpg$/.test(s)));}
function photo(src){
 const p=node("img");p.src=src;p.alt=src==="webb.jpg"?"تصویر میدان ژرف جیمز وب":"عکس همراه خبر";
 p.referrerPolicy="no-referrer";return p;
}
function displayGallery(items,credit,index){
 gallery={items,credit:credit||[],index,focus:document.activeElement};$("gallery").hidden=false;
 document.body.classList.add("viewing");renderGallery();
}
function closeGallery(){
 const focus=gallery&&gallery.focus;
 gallery=null;$("gallery").hidden=true;$("gallery").replaceChildren();document.body.classList.remove("viewing");
 if(focus&&focus.isConnected)focus.focus();
}
function shift(by){
 if(!gallery)return;
 const i=gallery.index+by;
 if(i>=0&&i<gallery.items.length){gallery.index=i;renderGallery();}
}
function renderGallery(){
 const {items,credit,index}=gallery, bar=node("div","","viewer-bar"), foot=node("div","","viewer-foot");
 const close=btn("بستن",closeGallery);
 const save=btn("↓ ذخیرهٔ عکس",()=>{
  if(window.NativeNews)window.NativeNews.save(items[index]);
  else if(/^webb(?:_comparison)?\.jpg$/.test(items[index])){
   const a=node("a");a.href=items[index];a.download=items[index];a.click();
  }
 },"save");
 bar.append(close,node("span",number.format(index+1)+" از "+number.format(items.length)),save);
 const pic=photo(items[index]);
 pic.onerror=()=>pic.replaceWith(node("p","این عکس در دسترس نیست."));
 const prev=btn("عکس قبلی",()=>shift(-1)),more=btn("عکس بعدی",()=>shift(1));
 prev.disabled=index===0;more.disabled=index===items.length-1;
 if(items.length>1)foot.append(prev);
 foot.append(node("small",credit[index]||""));
 if(items.length>1)foot.append(more);
 $("gallery").replaceChildren(bar,pic,foot);close.focus();
}
const photoJobs=new WeakMap();
let photoController=new AbortController(), photoQueue=Promise.resolve();

function resetPhotoQueue(){
 photoController.abort();
 photoController=new AbortController();
 photoQueue=Promise.resolve();
}

function placeholderPhoto(card,item,open){
 const frame=storyLink("",open,"feed-photo");
 frame.setAttribute("aria-label",item.title);
 const placeholder=node("span","","feed-photo-placeholder");
 placeholder.append(node("span","◫","feed-photo-icon"),node("span","عکس خبر"));
 placeholder.firstChild.setAttribute("aria-hidden","true");
 frame.append(placeholder);
 card.append(frame);
 photoJobs.set(card,{frame,placeholder,item,done:false,signal:null});
}

function loadQueuedPhoto(url,signal){
 return new Promise(resolve=>{
  if(signal.aborted){resolve(null);return;}
  const image=node("img");
  image.alt=url==="webb.jpg"?"تصویر میدان ژرف جیمز وب":"عکس همراه خبر";
  image.referrerPolicy="no-referrer";
  image.decoding="async";
  let settled=false;
  const finish=value=>{
   if(settled)return;
   settled=true;
   clearTimeout(timer);
   signal.removeEventListener("abort",cancel);
   image.onload=image.onerror=null;
   if(!value)image.removeAttribute("src");
   resolve(value);
  };
  const cancel=()=>finish(null);
  const timer=setTimeout(cancel,4000);
  signal.addEventListener("abort",cancel,{once:true});
  image.onload=()=>{
   if(typeof image.decode==="function"){
    image.decode().then(()=>{if(!signal.aborted&&image.naturalWidth)finish(image);},
     ()=>{if(image.naturalWidth)finish(image);else finish(null);});
   }else finish(image);
  };
  image.onerror=cancel;
  image.src=url;
 });
}

function waitForCover(job,signal){
 if(signal.aborted||!job.item.url)return Promise.resolve([]);
 return new Promise(resolve=>{
  const finish=photos=>{
   clearTimeout(timer);
   signal.removeEventListener("abort",cancel);
   resolve(photos);
  };
  const cancel=()=>finish([]);
  const timer=setTimeout(cancel,3600);
  signal.addEventListener("abort",cancel,{once:true});
  backend.articlePhotos(job.item).then(finish,cancel);
 });
}

async function replaceQueuedPhoto(job,signal){
 const declared=images(job.item);
 let url=declared[0], loaded=url?await loadQueuedPhoto(url,signal):null;
 if(signal.aborted)return;
 if(!loaded){
  const fallback=await waitForCover(job,signal);
  if(signal.aborted)return;
  url=images({photos:fallback}).find(candidate=>candidate!==declared[0]);
  if(url)loaded=await loadQueuedPhoto(url,signal);
 }
 if(signal.aborted||!job.frame.isConnected)return;
 job.done=true;
 if(!loaded){
  job.placeholder.lastChild.textContent="تصویر در دسترس نیست";
  return;
 }
 job.frame.replaceChildren(loaded);
 if(declared.length>1)job.frame.append(node("b",number.format(declared.length)+" عکس"));
}

function queueCardPhotos(cards){
 const signal=photoController.signal, jobs=[];
 for(const card of cards){
  const job=photoJobs.get(card);
  if(!job||job.done||job.signal===signal)continue;
  job.signal=signal;
  jobs.push(job);
 }
 if(!jobs.length)return;
 photoQueue=photoQueue.then(async ()=>{
  if(signal.aborted)return;
  // Give the title and placeholder layout a frame before starting image I/O.
  await new Promise(resolve=>requestAnimationFrame(resolve));
  for(const job of jobs){
   if(signal.aborted)return;
   if(job.frame.isConnected)await replaceQueuedPhoto(job,signal);
  }
 }).catch(()=>{});
}

const logoStates=new Map();
let logoQueue=Promise.resolve();
const logoObserver=new IntersectionObserver(entries=>{
 for(const entry of entries){
  if(!entry.isIntersecting)continue;
  const avatar=entry.target;
  logoObserver.unobserve(avatar);
  const domain=avatar.dataset.domain;
  if(!logoStates.has(domain)){
   const address="/logos/"+domain+".png";
   const load=()=>new Promise(resolve=>{
    const icon=node("img");
    icon.onload=()=>resolve(address);icon.onerror=()=>resolve("");
    icon.src=address;
   });
   const idle=()=>new Promise(resolve=>{
    if(window.requestIdleCallback)requestIdleCallback(resolve,{timeout:1000});
    else setTimeout(resolve,200);
   });
   const pending=logoQueue.then(idle).then(load);
   logoStates.set(domain,pending);logoQueue=pending.catch(()=>{});
  }
  logoStates.get(domain).then(address=>{
   if(!address)return;
   const icon=node("img");icon.alt="";icon.src=address;
   avatar.replaceChildren(icon);
  });
 }
});

function publisherAvatar(domain,name){
  const avatar=node("span",name.charAt(0),"avatar");
  avatar.setAttribute("aria-hidden","true");
  if(domain&&window.NativeNews){
   avatar.dataset.domain=domain;logoObserver.observe(avatar);
  }
 return avatar;
}
function meta(item,linkSource=true){
 const row=node("div","","meta"), name=item.source;
 const source=sources.get(item.domain);
 if(name){
  const group=source&&linkSource?btn("",()=>openSite(source),"publisher"):node("span","","publisher");
  const avatar=publisherAvatar(item.domain,name);
  group.append(avatar,node("bdi",name));row.append(group);
 }
 const stamp=new Date(item.published);
 if(item.published&&!Number.isNaN(stamp.valueOf()))row.append(node("time",dates.format(stamp)));return row;
}

const readingLabels={report:"گزارش",interview:"مصاحبه",essay:"جستار",photo:"روایت تصویری"};
function editorialMeta(item){
 const region=newsRegions[item.region], format=readingLabels[item.readingKind];
 const pieces=[region,format,item.readingMinutes?number.format(item.readingMinutes)+" دقیقه مطالعه":""].filter(Boolean);
 const line=node("p",pieces.join(" · "),"editorial-meta");
 line.hidden=!pieces.length;
 return line;
}

function setOriginal(line,item){
 const original=(item.originalTitle||"").trim();
 line.textContent=original;
 line.hidden=!original||original===item.title;
}

function originalLine(item){
 const line=node("p","","original-title");
 line.dir="auto";
 setOriginal(line,item);
 return line;
}

async function fillOriginal(line,item){
 if(item.originalTitle||!item.url||!line.isConnected)return;
 try{
  const title=await backend.originalHeadline(item.url,item.domain);
  if(title){item.originalTitle=title;setOriginal(line,item);}
 }catch(_){}
}

async function fillOriginals(jobs){
 await new Promise(resolve=>requestAnimationFrame(resolve));
 for(const [line,item] of jobs)if(line.isConnected)await fillOriginal(line,item);
}

function storyGallery(item){
 const urls=images(item);
 if(!urls.length)return null;
 const wrap=node("div","","story-gallery"),track=node("div","","story-gallery-track");
 track.dir="ltr";
 track.setAttribute("role","group");
 track.setAttribute("aria-label","عکس‌های خبر");
 urls.forEach((url,index)=>{
  const slide=btn("",()=>displayGallery(urls,item.credit,index),"story-slide"),image=photo(url);
  slide.setAttribute("aria-label","باز کردن عکس "+number.format(index+1));
  image.loading=index?"lazy":"eager";image.decoding="async";
  image.onerror=()=>image.replaceWith(node("span","این عکس در دسترس نیست."));
  slide.append(image);track.append(slide);
 });
 wrap.append(track);
 if(urls.length===1)return wrap;

 const controls=node("div","","story-gallery-controls");
 controls.dir="ltr";
 const counter=node("span","","story-gallery-counter");
 counter.dir="rtl";counter.setAttribute("aria-live","polite");
 const index=()=>Math.round(track.scrollLeft/(track.clientWidth||1));
 const scroll=step=>track.scrollTo({left:(index()+step)*track.clientWidth,behavior:"smooth"});
 const prev=btn("‹",()=>scroll(-1)),next=btn("›",()=>scroll(1));
 prev.setAttribute("aria-label","عکس قبلی");next.setAttribute("aria-label","عکس بعدی");
 const sync=()=>{
  const current=index();
  counter.textContent=number.format(current+1)+" از "+number.format(urls.length);
  prev.disabled=current===0;next.disabled=current===urls.length-1;
 };
 track.addEventListener("scroll",sync,{passive:true});sync();
 controls.append(prev,counter,next);wrap.append(controls);return wrap;
}

function renderStoryView(article,item,loaderFn,itemCategory=""){
 const title=node("h1",item.title||"در حال دریافت خبر…"),original=originalLine(item);
 const info=node("div"), tools=node("div","","story-tools"), pics=node("div"), body=node("div","","story");
 const relatedBox=node("section","","related-news");
 relatedBox.hidden=true;
 let currentStory={...item};

 const audioBtn=btn("🔊 شنیدن خبر",()=>{
  if(!window.KhabarbinRadio)return;
  if(window.KhabarbinRadio.isPlaying()&&window.KhabarbinRadio.getMode()==="article"){
   window.KhabarbinRadio.stop();
  }else{
   window.KhabarbinRadio.playArticle(currentStory);
  }
 },"story-audio-btn");
 audioBtn.setAttribute("aria-pressed","false");
 tools.append(audioBtn);

 article.append(title,original,info,tools,pics,body,relatedBox);

 function renderRelated(target){
  if(!window.KhabarbinRelated)return;
  const matches=window.KhabarbinRelated.findRelated(target,itemCategory||target.category||topic,{
   limit:4,
   extraItems:collectCachedItems()
  });
  if(!matches.length){
   relatedBox.hidden=true;
   relatedBox.replaceChildren();
   return;
  }
  const heading=node("h2","اخبار مشابه");
  const list=node("div","","related-list");
  for(const match of matches){
   const rel=match.item;
   const openRel=()=>{
    if(match.category&&backend.hasCategory(match.category)&&rel.id&&!isDemo()){
     openStory(match.category,rel);
    }else if(rel.url&&!isDemo()){
     openDetail(rel,()=>backend.openUrlStory(rel),match.category||topic);
    }else{
     openDetail(rel,null,match.category||topic);
    }
   };
   const cardBtn=btn("",openRel,"related-card");
   const top=node("div","","related-card-top");
   const srcName=node("span",rel.source||rel.domain||"منبع خبر");
   const badgeText=match.samePublisher
    ? ("شباهت "+number.format(match.percent)+"٪")
    : ("پوشش منبع دیگر · "+number.format(match.percent)+"٪");
   const badge=node("span",badgeText,"related-badge");
   top.append(srcName,badge);
   const h=node("span",rel.title,"related-card-title");
   cardBtn.append(top,h);
   if(match.sharedTerms&&match.sharedTerms.length){
    const terms=node("div","","related-terms");
    for(const term of match.sharedTerms)terms.append(node("span","#"+term,"related-term"));
    cardBtn.append(terms);
   }
   list.append(cardBtn);
  }
  relatedBox.hidden=false;
  relatedBox.replaceChildren(heading,list);
 }

 function renderHeader(result){
  currentStory={...currentStory,...result};
  title.textContent=result.title;
  setOriginal(original,{title:result.title,originalTitle:item.originalTitle||result.originalTitle});
  info.replaceChildren(meta(result),editorialMeta({...item,...result}));
  const galleryView=storyGallery(result);pics.replaceChildren();
  if(galleryView)pics.append(galleryView);
 }
 function renderStory(result){
  renderHeader(result);
  const labels={full:"ترجمهٔ متن کامل",excerpt:"ترجمهٔ گزیده",headline:"ترجمهٔ تیتر"};
  body.replaceChildren(node("span",labels[result.coverage]||labels.excerpt,"badge"),
   ...(result.body?.length?result.body:["متن خبر در دسترس نیست."]).map(p=>node("p",p)));
  if(window.KhabarbinRelated)window.KhabarbinRelated.ingest([currentStory],itemCategory||topic);
  renderRelated(currentStory);
 }
 if(!loaderFn){renderStory(item);return;}
 const load=()=>{body.replaceChildren(newsLoader(true));
  loaderFn().then(result=>{if(article.isConnected)renderStory(result);}).catch(e=>
   body.replaceChildren(node("p",e.message,"notice"),btn("تلاش دوباره",load)));};
 renderHeader(item);renderRelated(item);load();
 if(item.url&&!item.originalTitle)void fillOriginals([[original,item]]);
}
function openStory(category,item){
 openDetail(item,isDemo()?null:()=>backend.story(category,item.id),category);
}
function openDetail(item,load,category=""){
 showPanel("story",restoreCurrentView());
 const article=node("article","","detail");
 $("panel").append(article);animateNews(article);
 renderStoryView(article,item,load,category);
}
function openSite(source){
 showPanel("site",restoreCurrentView());
 const title=node("h1",source.name||source.domain), list=node("div","","post-list");
 const end=node("div","","pagination"),status=node("p","","notice");
 status.setAttribute("role","status");
 list.id="site-cards";
 $("panel").append(title,list,end);
 const load=async()=>{
  end.replaceChildren(newsLoader());
  try{
   const samples=Object.values(archive).filter(item=>item.domain===source.domain);
   if(isDemo()&&samples.length){
    appendCards(list,samples,sample=>card(sample,null,()=>openDetail(sample,null),false));
    end.replaceChildren();return;
   }
   const items=[...await backend.browseSite(source)],reader=backend.archiveReader([source]);
   if(window.KhabarbinRelated)window.KhabarbinRelated.ingest(items,"");
   const more=pager(end,offset=>backend.extendedPage(items,offset,reader),result=>{
    if(window.KhabarbinRelated)window.KhabarbinRelated.ingest(result.items,"");
    const cards=appendCards(list,result.items,item=>card(item,null,()=>openDetail(item,()=>backend.openUrlStory(item)),false));
    void fillOriginals(cards.map((post,i)=>[post.querySelector(".original-title"),result.items[i]]));
   });
   more.start();
  }catch(e){status.textContent=e.message;end.replaceChildren(status,btn("تلاش دوباره",load));}
 };
 void load();
}

function card(item,category,open=()=>openStory(category,item),linkSource=true){
 const post=node("article","","card");post.dataset.id=item.id||"";post.append(meta(item,linkSource));

 const content=node("div","","inner"),title=node("h2");
 title.append(storyLink(item.title,open,"headline-link"));
 content.append(editorialMeta(item),title,originalLine(item));
 post.append(content);placeholderPhoto(post,item,open);enteringNews.observe(post);return post;
}

function appendCards(list,items,makeCard){
 const cards=items.map(makeCard);
 list.append(...cards);
 if(list.isConnected&&!list.closest("[hidden]"))queueCardPhotos(cards);
 return cards;
}

const paginationObserver=new IntersectionObserver(entries=>{
 for(const entry of entries){
  if(entry.isIntersecting)pagers.get(entry.target)?.load();
 }
},{rootMargin:"0px 0px 120px"});
const pagers=new WeakMap();

function pager(end,fetchPage,render,isCurrent=()=>true){
 let offset=0, busy=false;
 const sentinel=node("div","","page-sentinel"), feedback=node("div","","page-feedback");
 feedback.setAttribute("role","status");
 const ready=()=>{
  feedback.replaceChildren();
  if(offset===null){paginationObserver.unobserve(sentinel);return;}
  requestAnimationFrame(()=>{
   if(isCurrent())paginationObserver.observe(sentinel);
  });
 };
 const load=async()=>{
  if(!isCurrent()||busy||offset===null)return;
  paginationObserver.unobserve(sentinel);
  busy=true;feedback.replaceChildren(newsLoader());
  try{
   const result=await fetchPage(offset);
   if(!isCurrent())return;
   render(result);
   offset=result.next;
   ready();
  }catch(e){
   if(isCurrent()){
    feedback.replaceChildren(node("p",e.message,"notice"),btn("تلاش دوباره",load));
   }
  }finally{busy=false;}
 };
 pagers.set(sentinel,{load});
 return {
  start(result){
   end.replaceChildren(feedback,sentinel);
   if(result){offset=result.next;ready();}
   else void load();
  },
  stop(){paginationObserver.unobserve(sentinel);}
 };
}
async function refresh(force=false){
 if(force&&busy)return;
 const section=topic,category=section==="regional"&&activeRegion?section+":"+activeRegion:section;
 const seq=++epoch,feed=$("cards"),demo=isDemo();
 if(!panel)resetPhotoQueue();
 $("topic-title").textContent=catalog[section].label;
 $("region-filter").hidden=section!=="regional";
 for(const b of $("region-filter").children)b.setAttribute("aria-pressed",b.dataset.region===activeRegion);
 for(const b of $("topics").children)b.setAttribute("aria-pressed",b.dataset.id===section);
 if(feedPager)feedPager.stop();
 $("more").replaceChildren();busy=force;$("refresh").disabled=force;$("pull").hidden=!force;
 if(force)$("pull").replaceChildren(demo?"آرشیو تازه شد":newsLoader(true));
 if(window.KhabarbinLiveBar)void window.KhabarbinLiveBar.refresh(backend,force);
 try{
  if(demo){
   const sample=archive[section];
   currentFeedItems=sample?[sample]:[];
   if(window.KhabarbinRelated)window.KhabarbinRelated.ingest(Object.values(archive),section);
   const cards=sample?[card(sample,section)]:[];
   feed.replaceChildren(...(cards.length?cards:[node("p","برای دیدن خبرهای این بخش، خوراک زنده را در تنظیمات فعال کنید.","notice")]));
   if(!panel)queueCardPhotos(cards);
   return;
  }
  const cacheKey=backend.translator.activeEngine()+":"+category,cached=cache.get(cacheKey);
  const valid=cached&&Date.now()-cached.time<480000;
  if(!force&&!valid)feed.replaceChildren(newsLoader());
  const result=!force&&valid?cached.result:await backend.headlines(category,force);
  if(seq!==epoch)return;
  currentFeedItems=[...result.items];
  if(window.KhabarbinRelated)window.KhabarbinRelated.ingest(result.items,category);
  const cards=result.items.map(item=>card(item,category));
  if(!panel)resetPhotoQueue();
  cache.set(cacheKey,{time:Date.now(),result});
  feed.replaceChildren(...cards);
  if(!panel)queueCardPhotos(cards);
  if(!cards.length)feed.append(node("p","فعلاً خبری در دسترس نیست.","notice"));
  syncSmartNotifications();
  feedPager=pager($("more"),offset=>backend.headlines(category,false,offset),page=>{
   currentFeedItems.push(...page.items);
   if(window.KhabarbinRelated)window.KhabarbinRelated.ingest(page.items,category);
   appendCards(feed,page.items,item=>card(item,category));
  },()=>seq===epoch);
  feedPager.start(result);
 }catch(e){if(seq===epoch){
  const n=node("p",e.message,"notice");
  if(force&&feed.querySelector(".card")){
   feed.prepend(n);
   if(!panel)queueCardPhotos(feed.children);
  }else feed.replaceChildren(n);
 }}finally{if(seq===epoch){
  busy=false;$("refresh").disabled=false;
  if(force&&demo)setTimeout(()=>{if(seq===epoch)$("pull").hidden=true;},550);else $("pull").hidden=true;
 }}
}
const favoriteKey="khabarbin-favorite-tags";
let selectedTag="";
function savedTags(){
 try{
  const tags=JSON.parse(localStorage.getItem(favoriteKey)||"[]");
  return Array.isArray(tags)?[...new Set(tags.filter(tag=>typeof tag==="string").map(KhabarbinTags.tag).filter(Boolean))]:[];
 }catch(_){return [];}
}

function openFavorites(force=false){
 const tags=savedTags();
 if(!tags.includes(selectedTag))selectedTag="";
 showPanel("tags");
 const heading=node("h1","هشتگ‌های من"),form=node("form","","tags-form"),field=node("input");
 field.type="text";field.maxLength=61;field.placeholder="مثلاً فوتبال یا NASA";field.dir="auto";
 field.setAttribute("aria-label","هشتگ جدید");field.required=true;
 const addButton=node("button","افزودن","primary");addButton.type="submit";
 form.append(field,addButton);
 function addTag(value){
  const tag=KhabarbinTags.tag(value);
  if(!tag){field.setCustomValidity("یک هشتگ تا ۶۰ نویسه وارد کنید.");field.reportValidity();return;}
  if(!tags.includes(tag)){
   localStorage.setItem(favoriteKey,JSON.stringify([...tags,tag]));
   syncSmartNotifications();
  }
  selectedTag=tag;openFavorites();
 }
 form.onsubmit=event=>{event.preventDefault();addTag(field.value);};
 field.oninput=()=>field.setCustomValidity("");

 const chips=node("div","","tag-list"),status=node("p","","tag-hint"),list=node("div","","post-list");
 status.setAttribute("role","status");
 list.setAttribute("aria-label","خبرهای هشتگ‌های من");
 $("panel").append(heading,form,chips,status,list);
 const label=tag=>"#"+tag.replace(/ /g,"_");
 if(!tags.length){
  status.textContent="یک هشتگ اضافه کنید تا خبرهای مرتبط اینجا نمایش داده شوند.";
  for(const tag of KhabarbinTags.suggested)chips.append(btn(label(tag),()=>addTag(tag),"tag-chip tag-suggestion"));
  return;
 }

 function filterChip(text,value){
  const chip=btn(text,()=>{selectedTag=value;openFavorites();},"tag-chip");
  chip.setAttribute("aria-pressed",String(selectedTag===value));return chip;
 }
 chips.append(filterChip("همه",""));
 for(const tag of tags){
  const chip=node("span","","tag-with-remove"),remove=btn("×",()=>{
   localStorage.setItem(favoriteKey,JSON.stringify(tags.filter(value=>value!==tag)));
   if(selectedTag===tag)selectedTag="";
   syncSmartNotifications();
   openFavorites();
  },"tag-remove");
  remove.setAttribute("aria-label","حذف "+label(tag));
  chip.append(filterChip(label(tag),tag),remove);chips.append(chip);
 }

 const filters=selectedTag?[selectedTag]:tags;
 const end=node("div","","pagination");
 $("panel").append(end);
 if(isDemo()){
  const compiled=KhabarbinTags.rules(filters);
  const items=Object.entries(archive).filter(([,item])=>
   KhabarbinTags.matches([item.title,item.originalTitle,...item.body].join(" "),compiled));
  appendCards(list,items,([category,item])=>card(item,category));
  if(!items.length)status.textContent="هنوز خبری برای این هشتگ‌ها پیدا نشد.";
  return;
 }

 const key=JSON.stringify([...filters].sort());
 const categories=KhabarbinTags.categories(filters,Object.keys(catalog),topic);
 let articles,reader;
 const more=pager(end,async offset=>{
  if(!articles){
   const cached=favoriteCache.get(key);
   if(!force&&cached&&Date.now()-cached.time<300000)articles=cached.articles;
   else{
    articles=await backend.favoriteArticles(categories,filters,force);
    favoriteCache.set(key,{articles,time:Date.now()});
   }
  }
  if(!reader){
   articles=[...articles];
   reader=backend.archiveReader(categories.flatMap(section=>catalog[section].sources.map(s=>({...s,section}))),filters);
  }
  return backend.extendedPage(articles,offset,reader);
 },result=>{
  if(window.KhabarbinRelated)window.KhabarbinRelated.ingest(result.items,"");
  appendCards(list,result.items,item=>card(item,item.category));
  if(!articles.length)status.textContent="هنوز خبری برای این هشتگ‌ها پیدا نشد.";
 });
 more.start();
}

function smartNotificationSettings(){
 const box=node("section","","form");
 box.append(node("h2","نوتیفیکیشن هوشمند"));
 box.append(node("p","بررسی دوره‌ای و سبک در پس‌زمینهٔ اندروید؛ خبرهای مرتبط با هشتگ‌های شما در اولویت اعلان قرار می‌گیرند."));
 const status=node("p");status.setAttribute("role","status");

 if(!window.NativeNews||typeof window.NativeNews.getNotificationConfig!=="function"){
  status.textContent="نوتیفیکیشن هوشمند پس از نصب نسخهٔ اندروید در دسترس است.";
  box.append(status);
  return box;
 }

 let cfg={enabled:false,intervalMin:60,quietHours:true,permissionGranted:true};
 try{cfg=JSON.parse(window.NativeNews.getNotificationConfig()||"{}");}catch(_){}

 const enLabel=node("label","","switch-row");
 const enCheck=document.createElement("input");enCheck.type="checkbox";enCheck.checked=Boolean(cfg.enabled);
 enLabel.append(enCheck,node("span","فعال‌سازی اعلان هوشمند خبرها"));

 const quietLabel=node("label","","switch-row");
 const quietCheck=document.createElement("input");quietCheck.type="checkbox";quietCheck.checked=cfg.quietHours!==false;
 quietLabel.append(quietCheck,node("span","ساعات سکوت شبانه (۲۳ تا ۷ صبح)"));

 const intSel=document.createElement("select");
 for(const [min,lbl] of [[30,"هر ۳۰ دقیقه"],[60,"هر ۱ ساعت (پیشنهادی)"],[120,"هر ۲ ساعت"],[240,"هر ۴ ساعت"],[360,"هر ۶ ساعت"]]){
  const o=document.createElement("option");o.value=String(min);o.textContent=lbl;
  if(Number(cfg.intervalMin||60)===min)o.selected=true;
  intSel.append(o);
 }
 const intLabel=node("label","فاصلهٔ بررسی پس‌زمینه");intLabel.append(intSel);

 const applyNotify=()=>{
  syncSmartNotifications();
  window.NativeNews.setNotificationConfig(JSON.stringify({
   enabled:enCheck.checked,
   intervalMin:parseInt(intSel.value,10)||60,
   quietHours:quietCheck.checked
  }));
  status.textContent=enCheck.checked
   ?"نوتیفیکیشن هوشمند زمان‌بندی شد."
   :"نوتیفیکیشن هوشمند غیرفعال شد.";
 };

 window._onNotifyPermResult=granted=>{
  status.textContent=granted
   ?"مجوز اعلان تایید شد و بررسی هوشمند فعال است."
   :"مجوز نمایش اعلان در اندروید رد شد.";
 };

 const actions=node("div","","refs");
 actions.append(
  btn("ذخیره تنظیمات اعلان",applyNotify,"primary"),
  btn("ارسال اعلان آزمایشی",()=>{
   applyNotify();
   if(typeof window.NativeNews.testSmartNotification==="function"){
    window.NativeNews.testSmartNotification();
    status.textContent="اعلان آزمایشی ارسال شد.";
   }
  })
 );
 box.append(enLabel,quietLabel,intLabel,actions,status);
 return box;
}

function liveBarSettings(){
 const box=node("section","","form");
 box.append(node("h2","نوار زندهٔ آب‌وهوا و بازار"));
 box.append(node("p","نمایش آب‌وهوا، تتر، بیت‌کوین و انس طلا بدون نیاز به کلید API یا ثبت‌نام."));
 if(!window.KhabarbinLiveBar)return box;

 const enLabel=node("label","","switch-row");
 const enCheck=document.createElement("input");enCheck.type="checkbox";enCheck.checked=window.KhabarbinLiveBar.isEnabled();
 enLabel.append(enCheck,node("span","نمایش نوار زنده در بالای فید"));

 const citySel=document.createElement("select");
 const currentCity=window.KhabarbinLiveBar.getCity().id;
 for(const c of window.KhabarbinLiveBar.CITIES){
  const o=document.createElement("option");o.value=c.id;o.textContent=c.name;
  if(c.id===currentCity)o.selected=true;
  citySel.append(o);
 }
 const cityLabel=node("label","شهر پیش‌فرض آب‌وهوا");cityLabel.append(citySel);

 const feedback=node("p");feedback.setAttribute("role","status");
 const actions=node("div","","refs");
 actions.append(btn("ذخیره نوار زنده",()=>{
  window.KhabarbinLiveBar.setEnabled(enCheck.checked);
  window.KhabarbinLiveBar.setCity(citySel.value);
  void window.KhabarbinLiveBar.refresh(backend,true);
  feedback.textContent="تنظیمات نوار زنده ذخیره شد.";
 },"primary"));

 box.append(enLabel,cityLabel,actions,feedback);
 return box;
}

function settings(){
 showPanel("settings",restoreCurrentView());
 const panelEl=$("panel");
 panelEl.append(node("h1","تنظیمات برنامه"),appearanceSettings(),smartNotificationSettings(),liveBarSettings());

 const cfg=backend.translator.getConfig();
 const aiBox=node("div","","form");
 aiBox.append(node("h2","موتور ترجمه"));
 aiBox.append(node("p","در حالت پیش‌فرض، متن خبرها در وب‌ویو مخفی به فارسی ترجمه می‌شود. این حالت نیازی به کلید API ندارد."));

 const engineSel=document.createElement("select");
 for(const [val,label] of [
  ["hidden","وب‌ویو مخفی کروم + Google Translate (پیشنهادی، رایگان)"],
  ["google","Google Translate مستقیم (سریع و رایگان)"],
  ["gemini","Gemini AI (نیازمند کلید Free Tier یا Billing)"],
  ["dict","واژه‌نامهٔ آفلاین داخلی"]
 ]){
  const o=document.createElement("option");o.value=val;o.textContent=label;if(cfg.engine===val)o.selected=true;engineSel.append(o);
 }
 const keyInput=node("input");keyInput.type="password";keyInput.value=cfg.apiKey;keyInput.placeholder="کلید Free Tier از AI Studio";keyInput.autocomplete="off";
 const modelInput=node("input");modelInput.type="text";modelInput.value=cfg.model;modelInput.placeholder="gemini-2.5-flash";
 const baseInput=node("input");baseInput.type="url";baseInput.value=cfg.baseUrl;baseInput.placeholder="اختیاری (آدرس پروکسی HTTPS)";

 for(const [lbl,el] of [["موتور ترجمه",engineSel],["کلید Gemini API (فقط برای حالت Gemini)",keyInput],["نام مدل Gemini",modelInput],["آدرس سرور سفارشی (اختیاری)",baseInput]]){
  const l=node("label",lbl);l.append(el);aiBox.append(l);
 }

 const aiFeedback=node("p");aiFeedback.setAttribute("role","status");
 const saveSettings=()=>{
  localStorage.setItem("engine",engineSel.value);
  localStorage.setItem("gemini_key",keyInput.value.trim());
  localStorage.setItem("gemini_model",modelInput.value.trim()||"gemini-2.5-flash");
  localStorage.setItem("gemini_base",baseInput.value.trim());
  cache.clear();favoriteCache.clear();
 };
 const aiActions=node("div","","refs");
 aiActions.append(
  btn("ذخیره و اعمال",()=>{saveSettings();showPanel("");refresh(true);},"primary"),
  btn("تست اتصال Gemini",async()=>{
   saveSettings();
   aiFeedback.textContent="در حال آزمایش کلید Gemini…";
   try{
    const res=await backend.translator.testConnection();
    if(res&&res.ok&&res.translations&&res.translations[0]){
     aiFeedback.textContent="اتصال موفق! نمونه ترجمه: "+res.translations[0];
    }else{
     aiFeedback.textContent="خطا در اتصال: "+(res&&res.error?res.error:"پاسخی دریافت نشد.");
    }
   }catch(err){
    aiFeedback.textContent="خطا: "+err.message;
   }
  })
 );
 aiBox.append(aiActions,aiFeedback);

 const form=node("div","","form");
 form.append(node("h2","حالت خوراک و حافظهٔ موقت"));
 const feedback=node("p");feedback.setAttribute("role","status");
 const done=()=>{cache.clear();favoriteCache.clear();showPanel("");refresh();};
 const actions=node("div","","refs");
 actions.append(
  btn("حالت خوراک زنده",()=>{localStorage.setItem("mode","live");done();},"primary"),
  btn("نمایش آرشیو نمونه",()=>{localStorage.setItem("mode","demo");done();}),
  btn("پاک‌کردن حافظهٔ موقت",()=>{cache.clear();favoriteCache.clear();backend.clearCache();feedback.textContent="حافظهٔ موقت خبرها و ترجمه‌ها پاک شد.";})
 );
 form.append(actions,feedback);
 panelEl.append(aiBox,form);
}
function directory(){
 showPanel("directory");const area=node("div","","directory");
 $("panel").append(node("h1","منابع انگلیسی‌زبان"),sourceManager(),area);
 for(const [id,group] of Object.entries(catalog)){
  const d=node("details"),list=node("ul");d.open=id===topic;
  d.append(node("summary",group.label+" · "+number.format(group.sources.length)),list);
  for(const s of group.sources){
   const row=node("li");
   const name=node("bdi",s.name);
   const nameArea=node("span");
   nameArea.append(name,node("small",newsRegions[s.region]||s.domain,"directory-subtitle"));
   const remove=btn("حذف",()=>{
    if(sourcePrefs.custom.includes(s))sourcePrefs.custom=sourcePrefs.custom.filter(item=>item!==s);
    else sourcePrefs.hidden.push(s.domain);
    changeSources();
   });
   remove.setAttribute("aria-label","حذف "+s.name);
   row.append(publisherAvatar(s.domain,s.name),nameArea,btn("خبرهای ناشر",()=>openSite(s),"badge"),remove);
   list.append(row);
  }area.append(d);
 }
 if(sourcePrefs.hidden.length){
  const removed=node("details");
  removed.append(node("summary","بازگرداندن ناشران حذف‌شده"));
  for(const domain of sourcePrefs.hidden)removed.append(btn(domain,()=>{
   sourcePrefs.hidden=sourcePrefs.hidden.filter(d=>d!==domain);changeSources();
  }));
  area.append(removed);
 }
}
$("home").onclick=$("feedlink").onclick=()=>{showPanel("");window.scrollTo(0,0);};
$("settings").onclick=settings;$("directory").onclick=directory;$("refresh").onclick=()=>panel==="tags"?openFavorites(true):refresh(true);
$("favorites").onclick=()=>openFavorites();
$("radio-toggle").onclick=()=>{
 if(!window.KhabarbinRadio)return;
 if(window.KhabarbinRadio.isPlaying()){
  window.KhabarbinRadio.stop();
 }else{
  window.KhabarbinRadio.playFeed(currentFeedItems,catalog[topic]?.label||"خبربین");
 }
};
for(const [id,group] of Object.entries(catalog)){
 const b=btn(group.label,()=>{topic=id;refresh();});b.dataset.id=id;$("topics").append(b);
}
for(const [id,label] of [["","همهٔ مناطق"],...Object.entries(newsRegions)]){
 const filter=btn(label,()=>{activeRegion=id;refresh();});
 filter.dataset.region=id;$("region-filter").append(filter);
}
let pull=null,swipe;
window.addEventListener("touchstart",e=>{if(!panel&&!gallery&&window.scrollY===0&&!busy&&e.touches.length===1&&!e.target.closest("#topics,#region-filter,#live-strip,.bottom,#radio-bar")){
 const p=e.touches[0];pull={x:p.clientX,y:p.clientY,ready:false};
}},{passive:true});
window.addEventListener("touchmove",e=>{
 if(!pull||e.touches.length!==1)return;
 const p=e.touches[0],distance=p.clientY-pull.y;
 if(distance<-8||Math.abs(p.clientX-pull.x)>Math.max(25,distance)){pull=null;$("pull").hidden=true;return;}
 if(distance<=12||window.scrollY>0)return;
 if(e.cancelable)e.preventDefault();
 pull.ready=distance>=72;$("pull").hidden=false;$("pull").textContent=pull.ready?"رها کنید تا تازه شود":"برای تازه‌سازی پایین بکشید";
},{passive:false});
window.addEventListener("touchend",()=>{if(!pull)return;const ready=pull.ready;pull=null;$("pull").hidden=true;if(ready&&!panel)refresh(true);},{passive:true});
window.addEventListener("touchcancel",()=>{if(pull)$("pull").hidden=true;pull=null;},{passive:true});
$("gallery").addEventListener("touchstart",e=>{swipe=e.touches[0].clientX;},{passive:true});
$("gallery").addEventListener("touchend",e=>{if(swipe===undefined)return;const delta=e.changedTouches[0].clientX-swipe;swipe=undefined;if(Math.abs(delta)>45)shift(delta>0?1:-1);},{passive:true});
document.addEventListener("keydown",e=>{if(e.key==="Escape")window.backNews();});
refresh();
