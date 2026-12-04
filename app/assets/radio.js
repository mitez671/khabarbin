"use strict";

(function (global) {
 const SPEED_KEY = "khabarbin-radio-speed";
 const SPEEDS = [0.85, 1.0, 1.2, 1.4];

 let mode = ""; // "article" | "feed" | ""
 let queue = []; // [{title, text, source}]
 let index = 0;
 let playing = false;
 let utteranceSeq = 0;
 let activeUtteranceId = "";
 let rate = parseFloat(localStorage.getItem(SPEED_KEY) || "1.0");
 if (!SPEEDS.includes(rate)) rate = 1.0;

 function cleanSpeechText(s) {
  return String(s || "")
   .replace(/https?:\/\/\S+/g, "")
   .replace(/\s+/g, " ")
   .trim();
 }

 function splitChunks(text, maxLen) {
  const clean = cleanSpeechText(text);
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const sentences = clean.split(/(?<=[.!؟\n])\s+/);
  const chunks = [];
  let buf = "";
  for (const sent of sentences) {
   if ((buf + " " + sent).trim().length <= maxLen) {
    buf = (buf ? buf + " " : "") + sent;
   } else {
    if (buf) chunks.push(buf);
    if (sent.length > maxLen) {
     for (let i = 0; i < sent.length; i += maxLen) {
      chunks.push(sent.slice(i, i + maxLen));
     }
     buf = "";
    } else {
     buf = sent;
    }
   }
  }
  if (buf) chunks.push(buf);
  return chunks;
 }

 function hasNativeTts() {
  return Boolean(global.NativeNews && typeof global.NativeNews.ttsSpeak === "function");
 }

 function hasWebTts() {
  return Boolean(global.speechSynthesis && typeof global.SpeechSynthesisUtterance === "function");
 }

 function speakCurrent() {
  if (!playing || index < 0 || index >= queue.length) {
   stop();
   return;
  }
  const current = queue[index];
  const text = cleanSpeechText(current.text);
  if (!text) {
   next();
   return;
  }
  activeUtteranceId = "kb_tts_" + (++utteranceSeq);
  renderBar();
  syncButtons();

  if (hasNativeTts()) {
   try {
    const resRaw = global.NativeNews.ttsSpeak(text, activeUtteranceId, rate);
    const res = resRaw ? JSON.parse(resRaw) : { ok: true };
    if (res && res.ok === false) {
     showNotice(res.message || "موتور گفتار در دستگاه آماده نیست.");
     stop();
    }
   } catch (_) {
    stop();
   }
   return;
  }

  if (hasWebTts()) {
   try {
    global.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fa-IR";
    u.rate = rate;
    const myId = activeUtteranceId;
    u.onend = () => {
     if (playing && activeUtteranceId === myId) advance();
    };
    u.onerror = () => {
     if (playing && activeUtteranceId === myId) stop();
    };
    global.speechSynthesis.speak(u);
   } catch (_) {
    stop();
   }
   return;
  }

  showNotice("پخش صوتی خبر فقط در برنامهٔ اندروید یا مرورگرهای دارای گفتار پشتیبانی می‌شود.");
  stop();
 }

 function showNotice(msg) {
  const bar = document.getElementById("radio-bar");
  if (!bar) return;
  bar.hidden = false;
  bar.replaceChildren();
  const p = document.createElement("span");
  p.className = "radio-title";
  p.textContent = msg;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "radio-btn";
  close.textContent = "×";
  close.onclick = () => { bar.hidden = true; };
  bar.append(p, close);
 }

 function stopNative() {
  if (hasNativeTts()) {
   try { global.NativeNews.ttsStop(); } catch (_) {}
  } else if (hasWebTts()) {
   try { global.speechSynthesis.cancel(); } catch (_) {}
  }
 }

 function advance() {
  if (!playing) return;
  if (index + 1 < queue.length) {
   index++;
   speakCurrent();
  } else {
   playing = false;
   activeUtteranceId = "";
   renderBar();
   syncButtons();
  }
 }

 function prev() {
  if (!queue.length) return;
  index = Math.max(0, index - 1);
  playing = true;
  speakCurrent();
 }

 function next() {
  if (!queue.length) return;
  if (index + 1 < queue.length) {
   index++;
   playing = true;
   speakCurrent();
  } else {
   stop();
  }
 }

 function togglePlayPause() {
  if (!queue.length) return;
  if (playing) {
   playing = false;
   activeUtteranceId = "";
   stopNative();
   renderBar();
   syncButtons();
  } else {
   playing = true;
   speakCurrent();
  }
 }

 function cycleSpeed() {
  const i = SPEEDS.indexOf(rate);
  rate = SPEEDS[(i + 1) % SPEEDS.length];
  localStorage.setItem(SPEED_KEY, String(rate));
  if (playing) speakCurrent();
  else renderBar();
 }

 function stop() {
  playing = false;
  mode = "";
  queue = [];
  index = 0;
  activeUtteranceId = "";
  stopNative();
  const bar = document.getElementById("radio-bar");
  if (bar) {
   bar.hidden = true;
   bar.replaceChildren();
  }
  syncButtons();
 }

 function playArticle(item) {
  if (!item) return;
  const parts = [];
  const headline = cleanSpeechText(item.title || "");
  if (headline) {
   const src = item.source ? "از " + item.source + ". " : "";
   parts.push({ title: headline, text: src + headline });
  }
  if (Array.isArray(item.body)) {
   for (const p of item.body) {
    const chunks = splitChunks(p, 520);
    for (const ch of chunks) {
     parts.push({ title: headline || "متن خبر", text: ch });
    }
   }
  }
  if (!parts.length) return;
  mode = "article";
  queue = parts;
  index = 0;
  playing = true;
  speakCurrent();
 }

 function playFeed(items, topicLabel) {
  if (!Array.isArray(items) || !items.length) {
   showNotice("فعلاً خبری در فید برای پخش صوتی نیست.");
   return;
  }
  const tracks = [];
  for (let i = 0; i < Math.min(items.length, 25); i++) {
   const it = items[i];
   const t = cleanSpeechText(it.title || "");
   if (!t) continue;
   const prefix = it.source ? "از " + it.source + ": " : "";
   tracks.push({
    title: t,
    source: it.source || topicLabel || "رادیو خبربین",
    text: prefix + t
   });
  }
  if (!tracks.length) return;
  mode = "feed";
  queue = tracks;
  index = 0;
  playing = true;
  speakCurrent();
 }

 function syncButtons() {
  const topBtn = document.getElementById("radio-toggle");
  if (topBtn) {
   topBtn.setAttribute("aria-pressed", String(playing && mode === "feed"));
   topBtn.textContent = playing ? "■" : "▶";
   topBtn.title = playing ? "توقف رادیو خبربین" : "رادیو خبربین (پخش تیترها)";
  }
  document.querySelectorAll(".story-audio-btn").forEach(btn => {
   const active = playing && mode === "article";
   btn.setAttribute("aria-pressed", String(active));
   btn.textContent = active ? "⏹ توقف پخش صوتی" : "🔊 شنیدن خبر";
  });
 }

 function renderBar() {
  const bar = document.getElementById("radio-bar");
  if (!bar) return;
  if (!queue.length) {
   bar.hidden = true;
   bar.replaceChildren();
   return;
  }
  bar.hidden = false;
  const current = queue[index] || queue[0];
  const info = document.createElement("div");
  info.className = "radio-info";

  const label = document.createElement("span");
  label.className = "radio-label";
  const faNum = new Intl.NumberFormat("fa-IR");
  label.textContent = (mode === "feed" ? "رادیو خبربین · " : "پخش خبر · ") +
   faNum.format(index + 1) + " از " + faNum.format(queue.length);

  const title = document.createElement("span");
  title.className = "radio-title";
  title.textContent = current.title;
  info.append(label, title);

  const controls = document.createElement("div");
  controls.className = "radio-controls";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "radio-btn";
  prevBtn.textContent = "⏮";
  prevBtn.title = "قبلی";
  prevBtn.disabled = index <= 0;
  prevBtn.onclick = prev;

  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "radio-btn radio-main";
  playBtn.textContent = playing ? "⏸" : "▶";
  playBtn.title = playing ? "توقف موقت" : "ادامه پخش";
  playBtn.onclick = togglePlayPause;

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "radio-btn";
  nextBtn.textContent = "⏭";
  nextBtn.title = "بعدی";
  nextBtn.disabled = index >= queue.length - 1;
  nextBtn.onclick = next;

  const speedBtn = document.createElement("button");
  speedBtn.type = "button";
  speedBtn.className = "radio-btn radio-speed";
  speedBtn.textContent = rate + "×";
  speedBtn.title = "سرعت پخش";
  speedBtn.onclick = cycleSpeed;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "radio-btn";
  closeBtn.textContent = "×";
  closeBtn.title = "بستن رادیو";
  closeBtn.onclick = stop;

  controls.append(prevBtn, playBtn, nextBtn, speedBtn, closeBtn);
  bar.replaceChildren(info, controls);
 }

 global._onRadioEvent = function (rawJson) {
  try {
   const ev = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
   if (!ev || !playing) return;
   if (ev.id && activeUtteranceId && ev.id !== activeUtteranceId) return;
   if (ev.type === "done") {
    advance();
   } else if (ev.type === "error") {
    showNotice("خطا در پخش صوتی خبر.");
    stop();
   }
  } catch (_) {}
 };

 global.KhabarbinRadio = {
  playArticle,
  playFeed,
  stop,
  togglePlayPause,
  isPlaying: () => playing,
  getMode: () => mode
 };
})(window);
