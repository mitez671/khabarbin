"use strict";

const baseSources=Object.fromEntries(Object.entries(catalog).map(([id,group])=>[id,group.sources.slice()]));
let sourcePrefs;
try{sourcePrefs=JSON.parse(localStorage.getItem("publisher-choices"))||{};}catch(_){sourcePrefs={};}
if(!Array.isArray(sourcePrefs.custom))sourcePrefs.custom=[];
if(!Array.isArray(sourcePrefs.hidden))sourcePrefs.hidden=[];
function applySources(){
 for(const [id,group] of Object.entries(catalog)){
  group.sources=[...baseSources[id],...sourcePrefs.custom.filter(s=>s.section===id)]
   .filter(s=>!sourcePrefs.hidden.includes(s.domain));
 }
}
applySources();
function changeSources(){
 localStorage.setItem("publisher-choices",JSON.stringify(sourcePrefs));
 applySources();rebuildSources();cache.clear();favoriteCache.clear();backend.clearCache();
 refresh();directory();
}
function sourceManager(){
 const form=node("form","","form");
 const name=node("input"),url=node("input"),section=node("select"),feedback=node("p");
 name.required=url.required=true;url.type="url";name.maxLength=80;
 for(const [id,group] of Object.entries(catalog)){
  if(!["regional","weekend"].includes(id))section.add(new Option(group.label,id));
 }
 for(const [label,control] of [["نام خبرگزاری",name],["نشانی خوراک RSS یا Atom",url],["بخش خبری",section]]){
  const field=node("label",label);field.append(control);form.append(field);
 }
 const add=node("button","افزودن خبرگزاری","primary");add.type="submit";form.append(add,feedback);
 feedback.setAttribute("role","status");
 form.onsubmit=async event=>{
  event.preventDefault();
  const address=KhabarbinPublishers.httpsUrl(url.value.trim());
  if(!address||!name.value.trim()){feedback.textContent="نام و نشانی HTTPS خوراک را وارد کنید.";return;}
  const domain=new URL(address).hostname.replace(/^www\./,"");
  const source={domain,name:name.value.trim(),feed:address,section:section.value};
  if(catalog[source.section].sources.some(s=>s.domain===domain)){feedback.textContent="این ناشر در این بخش وجود دارد.";return;}
  add.disabled=true;
  try{
   const articles=await backend._fetchFeeds([source],8000);
   if(!articles.length)throw Error("خبر غیرفارسی در این خوراک پیدا نشد.");
   if(!form.isConnected)return;
   sourcePrefs.hidden=sourcePrefs.hidden.filter(d=>d!==domain);
   if(!baseSources[source.section].some(s=>s.domain===domain))sourcePrefs.custom.push(source);
   changeSources();
  }catch(e){feedback.textContent=e.message;}finally{add.disabled=false;}
 };
 return form;
}
