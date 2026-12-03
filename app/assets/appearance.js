"use strict";

const appearance = {
 theme: {ice:"آبی یخی",indigo:"آبی و بنفش",jade:"سبز یشمی",sunset:"غروب مرجانی",plum:"آلویی و یاسی"},
 motion: {glide:"لغزش نرم",fade:"محو شدن",zoom:"بزرگ‌نمایی ملایم",none:"بدون افکت"}
};
function applyAppearance(key,value){
 const root=document.documentElement;
 const options=appearance[key];
 root.dataset[key]=Object.prototype.hasOwnProperty.call(options,value)?value:Object.keys(options)[0];
 if(key==="theme")document.querySelector('meta[name="theme-color"]').content=({ice:"#b5dfef",indigo:"#131845",jade:"#c3eee0",sunset:"#ffdbc9",plum:"#332344"})[root.dataset.theme];
}
for(const key of Object.keys(appearance))applyAppearance(key,localStorage.getItem("appearance-"+key));

function animateNews(element){
 const mode=document.documentElement.dataset.motion;
 if(mode==="none"||matchMedia("(prefers-reduced-motion: reduce)").matches||!element.animate)return;
 const from={glide:"translateY(14px)",zoom:"scale(.974)",fade:"none"}[mode];
 element.animate([{opacity:.55,transform:from},{opacity:1,transform:"none"}],
  {duration:280,easing:"cubic-bezier(.2,.7,.25,1)"});
}
const enteringNews=new IntersectionObserver(entries=>{
 for(const entry of entries){
  if(entry.isIntersecting){
   enteringNews.unobserve(entry.target);
   animateNews(entry.target);
  }
 }
},{threshold:.08});

function appearanceSettings(){
 const form=node("section","","form");
 form.append(node("h2","ظاهر و حرکت"));
 for(const [key,caption] of [["theme","رنگ‌بندی"],["motion","افکت جابه‌جایی خبرها"]]){
  const label=node("label",caption),select=node("select");
  for(const [id,name] of Object.entries(appearance[key]))select.add(new Option(name,id));
  select.value=document.documentElement.dataset[key];
  select.onchange=()=>{
   applyAppearance(key,select.value);
   localStorage.setItem("appearance-"+key,select.value);
   if(key==="motion")animateNews(form);
  };
  label.append(select);form.append(label);
 }
 return form;
}

function newsLoader(compact=false){
 const el=node("div","",compact?"news-loader compact":"news-loader");
 el.setAttribute("role","status");
 el.append(node("span","در حال دریافت خبر","sr-only"));
 for(const cls of ["skeleton-byline","skeleton-title","skeleton-subtitle","skeleton-picture"]){
  const shape=node("i","",cls);
  shape.setAttribute("aria-hidden","true");el.append(shape);
 }
 return el;
}
