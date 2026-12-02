"use strict";
const $=id=>document.getElementById(id);
const number=new Intl.NumberFormat("fa-IR");
const dates=new Intl.DateTimeFormat("fa-IR",{year:"numeric",month:"short",day:"numeric",timeZone:"Asia/Tehran"});
let topic="science", summary=false, panel="", epoch=0, request=0, gallery=null, before=0;
let next=null, busy=false, loadingMore=false;
const callbacks=new Map(), cache=new Map();
const server=()=>localStorage.getItem("server")||"";

function node(tag,text="",cls=""){
 const n=document.createElement(tag); n.textContent=text;if(cls)n.className=cls;return n;
}
function btn(text,fn,cls=""){const b=node("button",text,cls);b.type="button";b.onclick=fn;return b;}
function api(path){
 return new Promise((resolve,reject)=>{
  if(!window.NativeNews){reject(new Error("اتصال زنده از برنامهٔ اندروید در دسترس است."));return;}
  const id=++request;callbacks.set(id,{resolve,reject});
  window.NativeNews.request(server(),localStorage.getItem("token")||"",path,id);
 });
}
window.returnNews=(id,result)=>{
 const fn=callbacks.get(id);if(!fn)return;callbacks.delete(id);
 if(result.error)fn.reject(new Error(result.error));else fn.resolve(result);
};
function showPanel(kind){
 if(gallery)closeGallery();
 const returning=panel&&!kind;
 if(!panel&&kind)before=window.scrollY;
 panel=kind;$("feed").hidden=!!kind;$("panel").hidden=!kind;$("panel").replaceChildren();
 for(const [id,current] of [["feedlink",!kind],["directory",kind==="directory"]]){
  if(current)$(id).setAttribute("aria-current","page");else $(id).removeAttribute("aria-current");
 }
 if(kind){$("panel").append(btn("→ بازگشت",()=>showPanel("")));window.scrollTo(0,0);}
 else if(returning)window.scrollTo(0,before);
}
window.backNews=()=>{
 if(gallery){closeGallery();return true;}if(panel){showPanel("");return true;}return false;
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
function cover(item,lazy=false){
 const list=images(item);if(!list.length)return null;
 const b=btn("",()=>displayGallery(list,item.credit,0),"cover"),pic=photo(list[0]);
 b.setAttribute("aria-label","باز کردن عکس‌های خبر");if(lazy)pic.loading="lazy";
 pic.onerror=()=>b.remove();b.append(pic);if(list.length>1)b.append(node("b",number.format(list.length)+" عکس"));return b;
}
function meta(item,isSummary=false){
 const row=node("div","","meta"), name=isSummary?"خلاصهٔ "+number.format(item.references.length)+" منبع":item.source;
 if(name)row.append(node("span",isSummary?"≋":name.charAt(0),"avatar"),node("bdi",name));
 const stamp=new Date(item.published);
 if(item.published&&!Number.isNaN(stamp.valueOf()))row.append(node("time",dates.format(stamp)));return row;
}
function openStory(category,item){
 showPanel("story");const article=node("article","","detail"),title=node("h1",item.title||"در حال دریافت خبر…");
 const info=node("div"), pics=node("div"), body=node("div","","story");
 article.append(title,info,pics,body);$("panel").append(article);
 function renderStory(result){
  title.textContent=result.title;info.replaceChildren(meta(result));pics.replaceChildren();
  const hero=cover(result),urls=images(result);
  if(hero)pics.append(hero);
  if(urls.length>1){
   const tiles=node("div","","tiles");
   urls.forEach((url,i)=>{
    const b=btn("",()=>displayGallery(urls,result.credit,i)),im=photo(url);
    b.setAttribute("aria-label","عکس "+number.format(i+1));im.loading="lazy";im.onerror=()=>b.remove();
    b.append(im);tiles.append(b);
   });pics.append(tiles);
  }
  const labels={full:"ترجمهٔ متن کامل",excerpt:"ترجمهٔ گزیده",headline:"ترجمهٔ تیتر"};
  body.replaceChildren(node("span",labels[result.coverage]||labels.excerpt,"badge"),
   ...(result.body?.length?result.body:["متن خبر در دسترس نیست."]).map(p=>node("p",p)));
 }
 if(!server()){renderStory(item);return;}
 const load=()=>{body.replaceChildren(node("p","در حال دریافت متن و عکس‌ها و ترجمهٔ خبر…","notice"));
  api("/api/story?category="+category+"&id="+item.id).then(renderStory).catch(e=>
   body.replaceChildren(node("p",e.message,"notice"),btn("تلاش دوباره",load)));};
 const hero=cover(item);if(hero)pics.append(hero);load();
}
function card(item,category,isSummary){
 const card=node("article","","card");card.dataset.id=item.id||"";card.append(meta(item,isSummary));
 const hero=cover(item,true);if(hero)card.append(hero);
 const content=node("div","","inner");content.append(node("h2",item.title));
 if(isSummary){
  for(const p of item.body)content.append(node("p",p));
  const links=node("div","","refs");
  for(const r of item.references)links.append(r.id?btn(r.source,()=>openStory(category,r)):node("bdi",r.source,"badge"));
  content.append(links);
 }else content.append(btn("ادامهٔ خبر ←",()=>openStory(category,item),"action"));
 card.append(content);return card;
}
function modePath(category,brief){return "/api/"+(brief?"summaries":"headlines")+"?category="+category;}
function pagination(){
 $("more").replaceChildren();if(next===null)return;
 const b=btn(loadingMore?"در حال دریافت…":"خبرهای بیشتر",more);b.disabled=loadingMore;$("more").append(b);
}
async function more(){
 if(panel||next===null||summary||busy||loadingMore)return;
 const seq=epoch, category=topic;loadingMore=true;pagination();
 try{
  const result=await api(modePath(category,false)+"&offset="+next);
  if(seq!==epoch)return;
  const seen=new Set([...$("cards").children].map(n=>n.dataset.id));
  for(const item of result.items)if(!seen.has(item.id)){$("cards").append(card(item,category,false));seen.add(item.id);}
  next=result.next??null;
 }catch(e){if(seq===epoch){loadingMore=false;pagination();$("more").append(node("p",e.message,"notice"));}return;}
 if(seq===epoch){loadingMore=false;pagination();}
}
async function refresh(force=false){
 if(force&&busy)return;
 const seq=++epoch,category=topic,brief=summary,feed=$("cards");
 $("status").textContent=server()?"خوراک زنده":"آرشیو نمونه";
 $("topic-title").textContent=catalog[category].label;
 $("translate").setAttribute("aria-pressed",!brief);$("summarize").setAttribute("aria-pressed",brief);
 for(const b of $("topics").children)b.setAttribute("aria-pressed",b.dataset.id===category);
 next=null;loadingMore=false;pagination();busy=force;$("refresh").disabled=force;$("pull").hidden=!force;
 if(force)$("pull").textContent=server()?"در حال تازه‌سازی…":"آرشیو تازه شد";
 try{
  if(!server()){
   const sample=archive[category];
   const item=brief?{...sample,body:[sample.summary],references:[{source:sample.source},{source:sample.other}]}:sample;
   feed.replaceChildren(card(item,category,brief));return;
  }
  const path=modePath(category,brief),cached=cache.get(path);
  const valid=cached&&Date.now()-cached.time<480000;
  if(!force&&!valid)feed.replaceChildren(node("p","در حال دریافت و ترجمهٔ خبرها…","notice"));
  const result=!force&&valid?cached.result:await api(path+(force?"&refresh=1":""));
  if(seq!==epoch)return;
  cache.set(path,{time:Date.now(),result});feed.replaceChildren(...result.items.map(i=>card(i,category,brief)));
  if(result.notice)feed.append(node("p",result.notice,"notice"));
  next=result.next??null;pagination();
 }catch(e){if(seq===epoch){
  const n=node("p",e.message,"notice");if(force&&feed.querySelector(".card"))feed.prepend(n);else feed.replaceChildren(n);
 }}finally{if(seq===epoch){
  busy=false;$("refresh").disabled=false;
  if(force&&!server())setTimeout(()=>{if(seq===epoch)$("pull").hidden=true;},550);else $("pull").hidden=true;
 }}
}
function settings(){
 showPanel("settings");const form=node("div","","form");
 $("panel").append(node("h1","تنظیمات اتصال"),form);
 form.append(node("p","برای دریافت خبرهای زنده، نشانی HTTPS سرور خبربین و رمز دسترسی آن را وارد کنید."));
 const url=node("input"),token=node("input"),feedback=node("p");url.type="url";url.value=server();url.placeholder="https://news.example.org";
 token.type="password";token.value=localStorage.getItem("token")||"";token.autocomplete="off";feedback.setAttribute("role","status");
 for(const [label,field] of [["نشانی سرور",url],["رمز دسترسی",token]]){const l=node("label",label);l.append(field);form.append(l);}
 const done=()=>{cache.clear();showPanel("");refresh();};
 form.append(btn("ذخیره و اتصال",()=>{
  try{
   const u=new URL(url.value.trim());
   if(u.protocol!=="https:"||u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw new Error();
   localStorage.setItem("server",u.origin);localStorage.setItem("token",token.value.trim());done();
  }catch{feedback.textContent="نشانی HTTPS معتبر بدون مسیر وارد کنید.";}
 },"primary"),btn("نمایش آرشیو",()=>{localStorage.removeItem("server");localStorage.removeItem("token");done();}),feedback);
}
function directory(){
 showPanel("directory");const area=node("div","","directory");
 $("panel").append(node("h1","۲۵۰ وب‌سایت انگلیسی‌زبان"),area);
 for(const [id,group] of Object.entries(catalog)){
  const d=node("details"),list=node("ul");d.open=id===topic;
  d.append(node("summary",group.label+" · "+number.format(group.sources.length)),list);
  for(const s of group.sources){
   const row=node("li");row.append(node("bdi",s.domain),node("small",s.feed?"خوراک تنظیم‌شده":"فقط در فهرست"));list.append(row);
  }area.append(d);
 }
}
$("home").onclick=$("feedlink").onclick=()=>{showPanel("");window.scrollTo(0,0);};
$("settings").onclick=settings;$("directory").onclick=directory;$("refresh").onclick=()=>refresh(true);
$("translate").onclick=()=>{summary=false;refresh();};$("summarize").onclick=()=>{summary=true;refresh();};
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
