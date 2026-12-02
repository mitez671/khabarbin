"use strict";
const $=id=>document.getElementById(id);
const number=new Intl.NumberFormat("fa-IR");
const dates=new Intl.DateTimeFormat("fa-IR",{year:"numeric",month:"short",day:"numeric",timeZone:"Asia/Tehran"});
let topic="science", panel="", epoch=0, gallery=null, before=0, panelBack=null;
let next=null, busy=false, loadingMore=false;
const cache=new Map(), favoriteCache=new Map();
const backend=new window.KhabarbinBackend(catalog);
const isDemo=()=>localStorage.getItem("mode")==="demo"||!window.NativeNews;

function node(tag,text="",cls=""){
 const n=document.createElement(tag); n.textContent=text;if(cls)n.className=cls;return n;
}
function btn(text,fn,cls=""){const b=node("button",text,cls);b.type="button";b.onclick=fn;return b;}
async function api(path){
 const u=new URL(path,"https://local.khabarbin");
 const category=u.searchParams.get("category")||"";
 const fresh=u.searchParams.get("refresh")==="1";
 if(u.pathname==="/api/story"){
  return backend.story(category,u.searchParams.get("id")||"");
 }
 if(u.pathname==="/api/headlines"){
  const offset=parseInt(u.searchParams.get("offset")||"0",10)||0;
  return backend.headlines(category,fresh,offset);
 }
 throw new Error("مسیر درخواست معتبر نیست.");
}
function showPanel(kind,back=()=>showPanel("")){
 if(gallery)closeGallery();
 const returning=panel&&!kind;
 if(panel||kind)resetPhotoQueue();
 if(!panel&&kind)before=window.scrollY;
 panel=kind;panelBack=kind?back:null;$("refresh").hidden=!!kind&&kind!=="tags";$("feed").hidden=!!kind;$("panel").hidden=!kind;$("panel").replaceChildren();
 for(const [id,current] of [["feedlink",!kind],["favorites",kind==="tags"],["directory",kind==="directory"]]){
  if(current)$(id).setAttribute("aria-current","page");else $(id).removeAttribute("aria-current");
 }
 if(kind){$("panel").append(btn("→ بازگشت",back,"panel-back"));window.scrollTo(0,0);}
 else if(returning){window.scrollTo(0,before);queueCardPhotos($("cards").children);}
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

function placeholderPhoto(card,item,category){
 const frame=node("div","","feed-photo");
 const placeholder=node("span","","feed-photo-placeholder");
 placeholder.append(node("span","◫","feed-photo-icon"),node("span","عکس خبر"));
 placeholder.firstChild.setAttribute("aria-hidden","true");
 frame.append(placeholder);
 card.append(frame);
 photoJobs.set(card,{frame,placeholder,item,category,done:false,signal:null});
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
 const ids=[job.item.id].filter(Boolean);
 if(!job.category||!ids.length||signal.aborted)return Promise.resolve([]);
 return new Promise(resolve=>{
  const finish=photos=>{
   clearTimeout(timer);
   signal.removeEventListener("abort",cancel);
   resolve(photos);
  };
  const cancel=()=>finish([]);
  const timer=setTimeout(cancel,3600);
  signal.addEventListener("abort",cancel,{once:true});
  backend.coverPhotos(job.category,ids).then(finish,cancel);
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
 const galleryUrls=[...new Set([url,...declared])];
 const credits=galleryUrls.map(src=>(job.item.credit||[])[declared.indexOf(src)]||"");
 const button=btn("",()=>displayGallery(galleryUrls,credits,0),"cover");
 button.setAttribute("aria-label","باز کردن عکس‌های خبر");
 button.append(loaded);
 if(galleryUrls.length>1)button.append(node("b",number.format(galleryUrls.length)+" عکس"));
 job.frame.replaceChildren(button);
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

function meta(item){
 const row=node("div","","meta"), name=item.source;
 if(name)row.append(node("span",name.charAt(0),"avatar"),node("bdi",name));
 const stamp=new Date(item.published);
 if(item.published&&!Number.isNaN(stamp.valueOf()))row.append(node("time",dates.format(stamp)));return row;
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

function renderStoryView(article,item,loaderFn){
 const title=node("h1",item.title||"در حال دریافت خبر…"),original=originalLine(item);
 const info=node("div"), pics=node("div"), body=node("div","","story");
 article.append(title,original,info,pics,body);
 function renderHeader(result){
  title.textContent=result.title;
  setOriginal(original,{title:result.title,originalTitle:item.originalTitle||result.originalTitle});
  info.replaceChildren(meta(result));
  const galleryView=storyGallery(result);pics.replaceChildren();
  if(galleryView)pics.append(galleryView);
 }
 function renderStory(result){
  renderHeader(result);
  const labels={full:"ترجمهٔ متن کامل",excerpt:"ترجمهٔ گزیده",headline:"ترجمهٔ تیتر"};
  body.replaceChildren(node("span",labels[result.coverage]||labels.excerpt,"badge"),
   ...(result.body?.length?result.body:["متن خبر در دسترس نیست."]).map(p=>node("p",p)));
 }
 if(!loaderFn){renderStory(item);return;}
 const load=()=>{body.replaceChildren(node("p","در حال بارگذاری و ترجمهٔ فارسی صفحه در پس‌زمینه…","notice"));
  loaderFn().then(result=>{if(article.isConnected)renderStory(result);}).catch(e=>
   body.replaceChildren(node("p",e.message,"notice"),btn("تلاش دوباره",load)));};
 renderHeader(item);load();
 if(item.url&&!item.originalTitle)void fillOriginals([[original,item]]);
}
function openStory(category,item){
 const back=panel==="tags"?()=>openFavorites():undefined;
 showPanel("story",back);
 const article=node("article","","detail");
 $("panel").append(article);
 renderStoryView(article,item,isDemo()?null:()=>api("/api/story?category="+category+"&id="+item.id));
}
function openUrlStory(item,source){
 showPanel("story",()=>openSite(source));
 const article=node("article","","detail");
 $("panel").append(article);
 renderStoryView(article,item,()=>backend.openUrlStory(item.url,item.title,item.source,item.photos));
}
function openSite(source){
 showPanel("site",directory);
 const title=node("h1",source.name||source.domain), list=node("div","","post-list");
 list.id="site-cards";
 $("panel").append(title,list);
 const load=()=>{
  list.replaceChildren(node("p","در حال باز کردن مخفی "+source.domain+" و ترجمهٔ فارسی تیترها…","notice"));
  backend.browseSite(source.domain,source.name).then(res=>{
   if(!list.isConnected)return;
   const originals=[];
   const cards=res.items.map(item=>{
    const post=card(item,null,()=>openUrlStory(item,source));
    originals.push([post.querySelector(".original-title"),item]);
    return post;
   });
   list.replaceChildren(...cards);
   queueCardPhotos(cards);
   void fillOriginals(originals);
  }).catch(e=>{if(list.isConnected)list.replaceChildren(node("p",e.message,"notice"),btn("تلاش دوباره",load));});
 };
 load();
}
function card(item,category,open=()=>openStory(category,item)){
 const post=node("article","","card");post.dataset.id=item.id||"";post.append(meta(item));
 placeholderPhoto(post,item,category);
 const content=node("div","","inner");content.append(node("h2",item.title),originalLine(item),btn("ادامهٔ خبر ←",open,"action"));
 post.append(content);return post;
}
function modePath(category){return "/api/headlines?category="+category;}
function pagination(){
 $("more").replaceChildren();if(next===null)return;
 const b=btn(loadingMore?"در حال دریافت…":"خبرهای بیشتر",more);b.disabled=loadingMore;$("more").append(b);
}
async function more(){
 if(panel||next===null||busy||loadingMore)return;
 const seq=epoch, category=topic;loadingMore=true;pagination();
 try{
  const result=await api(modePath(category)+"&offset="+next);
  if(seq!==epoch)return;
  const seen=new Set([...$("cards").children].map(n=>n.dataset.id));
  const fresh=[];
  for(const item of result.items)if(!seen.has(item.id)){fresh.push(card(item,category));seen.add(item.id);}
  $("cards").append(...fresh);
  if(!panel)queueCardPhotos(fresh);
  next=result.next??null;
 }catch(e){if(seq===epoch){loadingMore=false;pagination();$("more").append(node("p",e.message,"notice"));}return;}
 if(seq===epoch){loadingMore=false;pagination();}
}
async function refresh(force=false){
 if(force&&busy)return;
 const seq=++epoch,category=topic,feed=$("cards"),demo=isDemo();
 if(!panel)resetPhotoQueue();
 $("topic-title").textContent=catalog[category].label;
 for(const b of $("topics").children)b.setAttribute("aria-pressed",b.dataset.id===category);
 next=null;loadingMore=false;pagination();busy=force;$("refresh").disabled=force;$("pull").hidden=!force;
 if(force)$("pull").textContent=demo?"آرشیو تازه شد":"در حال دریافت و ترجمهٔ خبرها…";
 try{
  if(demo){
   const sample=archive[category];
   const cards=[card(sample,category)];
   feed.replaceChildren(...cards);
   if(!panel)queueCardPhotos(cards);
   return;
  }
  const path=modePath(category),engineKey=backend.translator.activeEngine(),cacheKey=engineKey+":"+path,cached=cache.get(cacheKey);
  const valid=cached&&Date.now()-cached.time<480000;
  if(!force&&!valid)feed.replaceChildren(node("p","در حال دریافت و ترجمهٔ خبرها…","notice"));
  const result=!force&&valid?cached.result:await api(path+(force?"&refresh=1":""));
  if(seq!==epoch)return;
  const cards=result.items.map(item=>card(item,category));
  if(!panel)resetPhotoQueue();
  cache.set(cacheKey,{time:Date.now(),result});
  feed.replaceChildren(...cards);
  if(!panel)queueCardPhotos(cards);
  if(result.notice)feed.append(node("p",result.notice,"notice"));
  next=result.next??null;pagination();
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
  if(!tags.includes(tag))localStorage.setItem(favoriteKey,JSON.stringify([...tags,tag]));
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
 chips.append(filterChip("همه",""),...tags.map(tag=>filterChip(label(tag),tag)));
 if(selectedTag){
  const tools=node("div","","tag-tools"),remove=btn("حذف "+label(selectedTag),()=>{
   localStorage.setItem(favoriteKey,JSON.stringify(tags.filter(tag=>tag!==selectedTag)));
   selectedTag="";openFavorites();
  });
  tools.append(remove);status.before(tools);
 }

 const filters=selectedTag?[selectedTag]:tags;
 const demo=isDemo(),key=JSON.stringify([demo,backend.translator.activeEngine(),...filters]);
 const snapshot=favoriteCache.get(key),seen=new Set(),shown=[];
 function append(items){
  if(!list.isConnected)return;
  const posts=[];
  for(const item of items){
   const id=item.id||item.originalTitle||item.title;
   if(seen.has(id))continue;
   seen.add(id);shown.push(item);posts.push(card(item,item.category));
  }
  list.append(...posts);
  queueCardPhotos(posts);
 }
 function finish(){
  status.textContent=shown.length?"":"هنوز خبری برای این هشتگ‌ها پیدا نشد.";
  favoriteCache.set(key,{items:shown,time:Date.now()});
 }
 if(demo){
  const compiled=KhabarbinTags.rules(filters);
  append(Object.entries(archive).filter(([,item])=>
   KhabarbinTags.matches([item.title,item.originalTitle,...item.body].join(" "),compiled)
  ).map(([category,item])=>({...item,category})));
  finish();return;
 }
 if(!force&&snapshot&&Date.now()-snapshot.time<300000){
  append(snapshot.items);status.textContent=shown.length?"":"هنوز خبری برای این هشتگ‌ها پیدا نشد.";return;
 }

 status.textContent="در حال جست‌وجوی خبرهای مرتبط…";
 const categories=KhabarbinTags.categories(filters,Object.keys(catalog),topic);
 void (async()=>{
  let failed=0;
  for(const cachedOnly of (force?[false]:[true,false])){
   for(const category of categories){
    if(!list.isConnected)return;
    try{append(await backend.favoriteHeadlines(category,filters,force,cachedOnly));}
    catch(_){if(!cachedOnly)failed++;}
   }
  }
  if(!list.isConnected)return;
  if(failed===categories.length&&shown.length===0){
   status.textContent="دریافت خبرهای مرتبط ممکن نشد.";
   list.append(btn("تلاش دوباره",()=>openFavorites(true)));return;
  }
  finish();
 })();
}

function settings(){
 showPanel("settings");
 const panelEl=$("panel");
 panelEl.append(node("h1","تنظیمات برنامه"));

 const cfg=backend.translator.getConfig();
 const aiBox=node("div","","form");
 aiBox.append(node("h2","موتور ترجمه"));
 aiBox.append(node("p","در حالت پیش‌فرض، خبرها و کل ۲۵۰ سایت بخش «منابع» در یک وب‌ویو مخفی با موتور ترجمهٔ کروم (translate.goog) به فارسی تبدیل می‌شوند و نیازی به کلید API نیست."));

 const engineSel=document.createElement("select");
 engineSel.style.cssText="display:block;width:100%;border:1px solid var(--line);padding:8px;border-radius:6px;margin-top:3px;background:white";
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
 $("panel").append(node("h1","۲۵۰ وب‌سایت انگلیسی‌زبان"),node("p","روی هر سایت بزنید تا به‌صورت مخفی با موتور ترجمهٔ کروم به فارسی باز و خبرهایش استخراج شود.","notice"),area);
 for(const [id,group] of Object.entries(catalog)){
  const d=node("details"),list=node("ul");d.open=id===topic;
  d.append(node("summary",group.label+" · "+number.format(group.sources.length)),list);
  for(const s of group.sources){
   const row=node("li");
   row.append(node("bdi",s.domain),btn("مرور فارسی ←",()=>openSite(s),"badge"));
   list.append(row);
  }area.append(d);
 }
}
$("home").onclick=$("feedlink").onclick=()=>{showPanel("");window.scrollTo(0,0);};
$("settings").onclick=settings;$("directory").onclick=directory;$("refresh").onclick=()=>panel==="tags"?openFavorites(true):refresh(true);
$("favorites").onclick=()=>openFavorites();
for(const [id,group] of Object.entries(catalog)){
 const b=btn(group.label,()=>{topic=id;refresh();});b.dataset.id=id;$("topics").append(b);
}
let pull=null,swipe;
window.addEventListener("touchstart",e=>{if(!panel&&!gallery&&window.scrollY===0&&!busy&&e.touches.length===1&&!e.target.closest("#topics,.bottom")){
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
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&gallery)closeGallery();});
if("IntersectionObserver" in window)new IntersectionObserver(items=>{if(items.some(i=>i.isIntersecting))more();},{rootMargin:"0px 0px 150px"}).observe($("more"));
refresh();
