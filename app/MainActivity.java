package app.khabarbin;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private static final String ASSETS = "appassets.androidplatform.net";
    private static final int SAVE = 31;
    private static final int MAX_PHOTO = 40_000_000;
    private static final int MAX_FETCH_BYTES = 3_000_000;
    private static final int MAX_LOGO_BYTES = 128 * 1024;
    private static final Pattern LOGO_PATH = Pattern.compile("/logos/([a-z0-9][a-z0-9.-]{1,125}[a-z0-9])\\.png");
    private static final long BATCH_DEADLINE_MS = 32_000L;
    private static final long PRUNE_INTERVAL_MS = 3_600_000L;
    private static final long PRUNE_AGE_MS = 172_800_000L;
    private static final long WEEKEND_ARCHIVE_AGE_MS = 45L * 86_400_000L;
    private static final long HIDDEN_TIMEOUT_MS = 15_000L;
    private static final long HIDDEN_SETTLE_MS = 1_300L;
    private static final Pattern CHARSET_PATTERN = Pattern.compile("charset\\s*=\\s*\"?([A-Za-z0-9._-]+)\"?", Pattern.CASE_INSENSITIVE);
    private static final Pattern HOST_PATTERN = Pattern.compile("\\A[a-zA-Z0-9.-]+\\z");

    private static final String NOTIFY_PREFS = "khabarbin_notify";
    private static final String NOTIFY_CHANNEL_ID = "khabarbin_smart_news";
    private static final int NOTIFY_JOB_ID = 7101;
    private static final int REQ_POST_NOTIFICATIONS = 42;
    private static final String DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
    private static final String STUDIO_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
    private static final String VERTEX_BASE = "https://aiplatform.googleapis.com/v1beta1/publishers/google/models/";

    private final ExecutorService work = Executors.newFixedThreadPool(4);
    private final ExecutorService netPool = Executors.newFixedThreadPool(8);
    private final ConcurrentHashMap<String, String> pendingResponses = new ConcurrentHashMap<>();
    private final Object cacheLock = new Object();
    private final Object logoLock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ArrayDeque<HiddenJob> hiddenQueue = new ArrayDeque<>();

    private WebView web;
    private WebView hiddenWeb;
    private HiddenJob activeHiddenJob;
    private Runnable hiddenTimeoutTask;
    private Runnable hiddenSettleTask;
    private int hiddenToken;

    private File image;
    private File newsCacheDir;
    private File logoDir;
    private volatile boolean closed;
    private boolean loading;
    private TextToSpeech tts;
    private volatile boolean ttsReady;
    private volatile boolean ttsPersian;
    private String pendingTtsText;
    private String pendingTtsId;
    private float pendingTtsRate = 1.0f;

    private static final class HiddenJob {
        final int reqId;
        final String mode;
        final String targetUrl;
        final String domain;
        HiddenJob(int reqId, String mode, String targetUrl, String domain) {
            this.reqId = reqId;
            this.mode = mode;
            this.targetUrl = targetUrl;
            this.domain = domain;
        }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null && state.getString("photo") != null) {
            image = new File(getCacheDir(), state.getString("photo"));
        }
        logoDir = new File(getFilesDir(), "publisher_logos");
        newsCacheDir = new File(getCacheDir(), "news_cache");
        if (!newsCacheDir.exists()) newsCacheDir.mkdirs();
        createNotificationChannel(this);

        int green = Color.rgb(23, 39, 32);
        getWindow().setStatusBarColor(green);
        getWindow().setNavigationBarColor(green);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(green);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, inset) -> {
                Insets pad = inset.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(pad.left, pad.top, pad.right, pad.bottom);
                return inset;
            });
        }

        hiddenWeb = createHiddenWebView();
        root.addView(hiddenWeb, new FrameLayout.LayoutParams(1, 1));

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(245, 243, 235));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!ASSETS.equals(u.getHost())) return null;
                String path = u.getPath();
                Matcher logo = LOGO_PATH.matcher(path == null ? "" : path);
                if (logo.matches()) {
                    WebResourceResponse result = publisherLogo(logo.group(1));
                    if (result != null) return result;
                }
                String name = u.getLastPathSegment();
                if (name != null && ("/" + name).equals(u.getPath()) && name.matches("[a-z0-9_]+\\.(html|css|js|jpg|tsv)")) {
                    String mime = name.endsWith(".js") ? "application/javascript"
                        : name.endsWith(".html") ? "text/html"
                        : name.endsWith(".css") ? "text/css"
                        : name.endsWith(".tsv") ? "text/tab-separated-values"
                        : "image/jpeg";
                    try {
                        return new WebResourceResponse(mime, name.endsWith(".jpg") ? null : "UTF-8", getAssets().open(name));
                    } catch (IOException ignored) {}
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(), "NativeNews");
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        web.loadUrl("https://" + ASSETS + "/index.html");
    }

    private static String logoType(byte[] bytes) {
        if (bytes.length < 12) return null;
        if ((bytes[0] & 255) == 137 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G') return "image/png";
        if (bytes[0] == 0 && bytes[1] == 0 && bytes[2] == 1 && bytes[3] == 0) return "image/x-icon";
        if ((bytes[0] & 255) == 255 && (bytes[1] & 255) == 216 && (bytes[2] & 255) == 255) return "image/jpeg";
        if (bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F' &&
            bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') return "image/webp";
        return null;
    }

    private static byte[] downloadLogo(String domain) {
        byte[] icon = fetchLogo("https://" + domain + "/favicon.ico", Collections.singletonList(domain));
        if (icon != null) return icon;
        return fetchLogo("https://www.google.com/s2/favicons?sz=64&domain=" + domain,
            Arrays.asList("google.com","gstatic.com","googleusercontent.com"));
    }

    private static byte[] fetchLogo(String url, List<String> allowed) {
        for (int hop = 0; hop < 3 && onPublisher(url, allowed); hop++) {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URI(url).toURL().openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(2000);
                conn.setReadTimeout(2000);
                int status = conn.getResponseCode();
                if (status >= 300 && status < 400) {
                    String target = conn.getHeaderField("Location");
                    if (target == null) return null;
                    url = resolveHttps(target, url);
                    continue;
                }
                if (status != 200) return null;
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                try (InputStream input = conn.getInputStream()) {
                    copy(input, data, MAX_LOGO_BYTES);
                }
                byte[] bytes = data.toByteArray();
                return logoType(bytes) == null ? null : bytes;
            } catch (Exception ignored) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return null;
    }

    private WebResourceResponse publisherLogo(String domain) {
        synchronized (logoLock) {
            File cached = new File(logoDir, domain + ".icon");
            try {
                byte[] bytes;
                if (cached.isFile()) {
                    if (cached.length() == 0) {
                        if (System.currentTimeMillis() - cached.lastModified() < 86_400_000L) return null;
                        cached.delete();
                    } else {
                        ByteArrayOutputStream data = new ByteArrayOutputStream();
                        try (InputStream input = new FileInputStream(cached)) {
                            copy(input, data, MAX_LOGO_BYTES);
                        }
                        bytes = data.toByteArray();
                        if (logoType(bytes) != null) return logoResponse(bytes);
                        cached.delete();
                    }
                }
                bytes = downloadLogo(domain);
                if (logoDir.isDirectory() || logoDir.mkdirs()) {
                    android.util.AtomicFile file = new android.util.AtomicFile(cached);
                    FileOutputStream output = file.startWrite();
                    try {
                        if (bytes != null) output.write(bytes);
                        file.finishWrite(output);
                    } catch (IOException error) {
                        file.failWrite(output);
                    }
                }
                if (bytes != null) return logoResponse(bytes);
            } catch (IOException ignored) {}
            return null;
        }
    }

    private static WebResourceResponse logoResponse(byte[] bytes) {
        return new WebResourceResponse(logoType(bytes), null, 200, "OK",
            Collections.singletonMap("Cache-Control", "public, max-age=31536000, immutable"),
            new ByteArrayInputStream(bytes));
    }

    private WebView createHiddenWebView() {
        WebView hw = new WebView(this);
        hw.setVisibility(View.INVISIBLE);
        hw.setAlpha(0f);
        hw.setFocusable(false);
        hw.setClickable(false);
        WebSettings s = hw.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setLoadsImagesAutomatically(false);
        s.setBlockNetworkImage(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString("Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36");
        hw.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (closed || activeHiddenJob == null || "about:blank".equals(url)) return;
                final int token = hiddenToken;
                final HiddenJob job = activeHiddenJob;
                if (hiddenSettleTask != null) mainHandler.removeCallbacks(hiddenSettleTask);
                hiddenSettleTask = () -> {
                    if (closed || token != hiddenToken || activeHiddenJob != job) return;
                    String script = "site".equals(job.mode) ? buildSiteExtractScript(job.domain) : buildArticleExtractScript();
                    view.evaluateJavascript(script, value -> {
                        if (closed || token != hiddenToken || activeHiddenJob != job) return;
                        finishHiddenJob(job, decodeEvalResult(value));
                    });
                };
                mainHandler.postDelayed(hiddenSettleTask, HIDDEN_SETTLE_MS);
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (closed || activeHiddenJob == null || !request.isForMainFrame()) return;
                finishHiddenJob(activeHiddenJob, "{\"ok\":false,\"error\":\"صفحه در وب‌ویو مخفی باز نشد.\"}");
            }
        });
        return hw;
    }

    private void enqueueHiddenJob(HiddenJob job) {
        mainHandler.post(() -> {
            if (closed) return;
            hiddenQueue.addLast(job);
            if (activeHiddenJob == null) startNextHiddenJob();
        });
    }

    private void startNextHiddenJob() {
        if (closed || activeHiddenJob != null) return;
        HiddenJob next = hiddenQueue.pollFirst();
        if (next == null) return;

        String translateUrl = toTranslateGoogUrl(next.targetUrl);
        if (translateUrl == null) {
            deliverHiddenResult(next.reqId, "{\"ok\":false,\"error\":\"نشانی معتبر نیست.\"}");
            startNextHiddenJob();
            return;
        }

        activeHiddenJob = next;
        final int token = ++hiddenToken;
        if (hiddenTimeoutTask != null) mainHandler.removeCallbacks(hiddenTimeoutTask);
        if (hiddenSettleTask != null) mainHandler.removeCallbacks(hiddenSettleTask);
        hiddenTimeoutTask = () -> {
            if (closed || token != hiddenToken || activeHiddenJob != next) return;
            finishHiddenJob(next, "{\"ok\":false,\"error\":\"زمان بارگذاری صفحه به پایان رسید.\"}");
        };
        mainHandler.postDelayed(hiddenTimeoutTask, "site".equals(next.mode) ? 8500L : HIDDEN_TIMEOUT_MS);
        hiddenWeb.stopLoading();
        hiddenWeb.loadUrl(translateUrl);
    }

    private void finishHiddenJob(HiddenJob job, String resultJson) {
        if (activeHiddenJob != job) return;
        activeHiddenJob = null;
        hiddenToken++;
        if (hiddenTimeoutTask != null) {
            mainHandler.removeCallbacks(hiddenTimeoutTask);
            hiddenTimeoutTask = null;
        }
        if (hiddenSettleTask != null) {
            mainHandler.removeCallbacks(hiddenSettleTask);
            hiddenSettleTask = null;
        }
        hiddenWeb.stopLoading();
        hiddenWeb.loadUrl("about:blank");
        deliverHiddenResult(job.reqId, resultJson);
        startNextHiddenJob();
    }

    private void deliverHiddenResult(int reqId, String resultJson) {
        if (closed) return;
        String safe = (resultJson == null || resultJson.isEmpty()) ? "{\"ok\":false}" : resultJson;
        web.evaluateJavascript("window._onHiddenDone(" + reqId + "," + JSONObject.quote(safe) + ")", null);
    }

    private static String decodeEvalResult(String raw) {
        if (raw == null || "null".equals(raw)) return "{\"ok\":false,\"error\":\"خروجی خالی بود.\"}";
        try {
            if (raw.startsWith("\"") && raw.endsWith("\"")) {
                return new JSONArray("[" + raw + "]").getString(0);
            }
            return raw;
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":\"پارس خروجی ممکن نشد.\"}";
        }
    }

    private static String toTranslateGoogUrl(String rawUrl) {
        try {
            URI u = new URI(rawUrl);
            if (!https(u)) return null;
            String host = u.getHost().toLowerCase(Locale.ROOT);
            String translatedHost = host.replace("-", "--").replace(".", "-") + ".translate.goog";
            String path = (u.getRawPath() == null || u.getRawPath().isEmpty()) ? "/" : u.getRawPath();
            String query = u.getRawQuery();
            String trParams = "_x_tr_sl=en&_x_tr_tl=fa&_x_tr_hl=fa&_x_tr_pto=wapp";
            String fullQuery = (query == null || query.isEmpty()) ? trParams : (query + "&" + trParams);
            return "https://" + translatedHost + path + "?" + fullQuery;
        } catch (Exception e) {
            return null;
        }
    }

    private static String buildArticleExtractScript() {
        return "(function(){"
            + "try{"
            + "function clean(s){return (s||'').replace(/\\s+/g,' ').trim();}"
            + "function unwrap(u){try{var x=new URL(u,location.href);if(x.hostname.endsWith('.translate.goog')){var h=x.hostname.slice(0,-15).replace(/--/g,'\\x01').replace(/-/g,'.').replace(/\\x01/g,'-');x.hostname=h;['_x_tr_sl','_x_tr_tl','_x_tr_hl','_x_tr_pto','_x_tr_hist'].forEach(function(k){x.searchParams.delete(k);});}return x.protocol==='https:'?x.href:'';}catch(e){return '';}}"
            + "var h1=document.querySelector('article h1, main h1, h1');"
            + "var title=clean(h1?h1.innerText:document.title);"
            + "var photos=[];var seenImg={};"
            + "function addImg(u){var r=unwrap(u);if(!r||seenImg[r]||/(logo|icon|avatar|sprite|pixel)|\\.(svg|ico)$/i.test(r))return;seenImg[r]=1;photos.push(r);}"
            + "document.querySelectorAll('meta[property=\"og:image\"],meta[property=\"og:image:secure_url\"],meta[name=\"twitter:image\"]').forEach(function(m){addImg(m.getAttribute('content'));});"
            + "var clone=document.body?document.body.cloneNode(true):null;"
            + "if(!clone)return JSON.stringify({ok:false,error:'بدنهٔ صفحه خالی است.'});"
            + "clone.querySelectorAll('script,style,nav,footer,header,aside,form,[hidden],[class*=\"related\"],[class*=\"recirc\"],[class*=\"newsletter\"],[class*=\"paywall\"],.goog-te-banner-frame,#gt-nvframe').forEach(function(n){n.remove();});"
            + "var scopes=clone.querySelectorAll('[itemprop=\"articleBody\"],[class*=\"article-body\"],[class*=\"story-body\"],[class*=\"entry-content\"],[data-testid=\"article-body\"]');"
            + "if(!scopes.length)scopes=clone.querySelectorAll('article,main,[role=\"main\"]');"
            + "if(!scopes.length)scopes=[clone];"
            + "var best=[];var bestLen=0;var bestScope=null;"
            + "scopes.forEach(function(sc){var arr=[];var seen={};var len=0;sc.querySelectorAll('p,h2,h3,blockquote').forEach(function(el){var t=clean(el.innerText||el.textContent);if(t.length>=18&&!seen[t]){seen[t]=1;arr.push(t);len+=t.length;}});if(len>bestLen){bestLen=len;best=arr;bestScope=sc;}});"
            + "if(bestScope){bestScope.querySelectorAll('img').forEach(function(im){var w=parseInt(im.getAttribute('width')||'0',10);if(w>0&&w<100)return;addImg(im.getAttribute('data-original')||im.getAttribute('data-src')||im.getAttribute('src'));});}"
            + "var joined=best.join(' ');"
            + "var hasFa=/[\\u0600-\\u06FF]/.test(title+' '+joined);"
            + "if(!hasFa||bestLen<60)return JSON.stringify({ok:false,error:'متن فارسی کافی از صفحه استخراج نشد.'});"
            + "return JSON.stringify({ok:true,title:title,body:best,photos:photos.slice(0,12)});"
            + "}catch(e){return JSON.stringify({ok:false,error:String(e)});}"
            + "})();";
    }

    private static String buildSiteExtractScript(String domain) {
        String safeDom = JSONObject.quote(domain == null ? "" : domain.toLowerCase(Locale.ROOT));
        return "(function(){"
            + "try{"
            + "var dom=" + safeDom + ";"
            + "function clean(s){return (s||'').replace(/\\s+/g,' ').trim();}"
            + "function unwrap(u){try{var x=new URL(u,location.href);if(x.hostname.endsWith('.translate.goog')){var h=x.hostname.slice(0,-15).replace(/--/g,'\\x01').replace(/-/g,'.').replace(/\\x01/g,'-');x.hostname=h;['_x_tr_sl','_x_tr_tl','_x_tr_hl','_x_tr_pto','_x_tr_hist'].forEach(function(k){x.searchParams.delete(k);});}return x.protocol==='https:'?x.href:'';}catch(e){return '';}}"
            + "var items=[];var seen={};"
            + "var links=document.querySelectorAll('article a, main a, h1 a, h2 a, h3 a, a h2, a h3, a');"
            + "for(var i=0;i<links.length&&items.length<25;i++){"
            + "var node=links[i];var a=node.tagName==='A'?node:node.closest('a');if(!a)continue;"
            + "var href=unwrap(a.getAttribute('href')||'');if(!href||seen[href])continue;"
            + "var u;try{u=new URL(href);}catch(e){continue;}"
            + "if(dom&&!(u.hostname===dom||u.hostname.endsWith('.'+dom)))continue;"
            + "if(u.pathname.length<8||/\\/(tag|tags|author|category|topics?|login|signup|subscribe|about|contact|privacy|terms)\\b/i.test(u.pathname))continue;"
            + "var text=clean(node.innerText||node.textContent);"
            + "if(text.length<22||text.length>220||!/[\\u0600-\\u06FF]/.test(text))continue;"
            + "seen[href]=1;"
            + "var img='';var card=a.closest('article,li,section,div');if(card){var im=card.querySelector('img');if(im){img=unwrap(im.getAttribute('data-original')||im.getAttribute('data-src')||im.getAttribute('src')||'');}}"
            + "items.push({title:text,url:href,photos:img?[img]:[]});"
            + "}"
            + "return JSON.stringify({ok:items.length>0,siteTitle:clean(document.title),items:items,error:items.length?'':'خبری با ترجمهٔ فارسی از این سایت پیدا نشد.'});"
            + "}catch(e){return JSON.stringify({ok:false,error:String(e)});}"
            + "})();";
    }

    private final class Bridge {
        @JavascriptInterface public String defaultGeminiModel() {
            return DEFAULT_GEMINI_MODEL;
        }

        @JavascriptInterface public void hiddenTranslatePage(String url, int reqId) {
            enqueueHiddenJob(new HiddenJob(reqId, "article", url, ""));
        }

        @JavascriptInterface public void hiddenBrowseSite(String domain, int reqId) {
            String cleanDom = domain == null ? "" : domain.trim().toLowerCase(Locale.ROOT);
            enqueueHiddenJob(new HiddenJob(reqId, "site", "https://" + cleanDom + "/", cleanDom));
        }

        @JavascriptInterface public void fetchBatch(final String requestsJson, final int batchId) {
            startFetchBatch(requestsJson, batchId, BATCH_DEADLINE_MS);
        }

        @JavascriptInterface public void fetchBatchWithin(final String requestsJson, final int batchId, final int timeoutMs) {
            startFetchBatch(requestsJson, batchId, Math.max(1000L, Math.min(BATCH_DEADLINE_MS, timeoutMs)));
        }

        @JavascriptInterface public String takeResponse(int batchId, String id) {
            return pendingResponses.remove(batchId + ":" + id);
        }

        @JavascriptInterface public void translateAsync(final String payloadJson, final int reqId) {
            if (closed) return;
            work.execute(() -> {
                JSONObject res = executeTranslate(payloadJson);
                final String resJson = res.toString();
                runOnUiThread(() -> {
                    if (!closed) {
                        web.evaluateJavascript("window._onTranslateDone(" + reqId + "," + JSONObject.quote(resJson) + ")", null);
                    }
                });
            });
        }

        @JavascriptInterface public String cacheGet(String type, String key, int ttlSeconds) {
            return readCache(type, key, ttlSeconds);
        }

        @JavascriptInterface public void cachePut(String type, String key, String value) {
            writeCache(type, key, value);
        }

        @JavascriptInterface public void cacheClear() {
            clearCacheDir();
        }

        @JavascriptInterface public String sha256(String input) {
            return sha256Hex(input == null ? "" : input);
        }

        @JavascriptInterface public void save(String url) {
            runOnUiThread(() -> preparePhoto(url));
        }

        @JavascriptInterface public String ttsSpeak(final String text, final String utteranceId, final float rate) {
            JSONObject res = new JSONObject();
            try {
                final String clean = text == null ? "" : text.trim();
                if (clean.isEmpty()) {
                    res.put("ok", false);
                    res.put("message", "متنی برای خواندن وجود ندارد.");
                    return res.toString();
                }
                final float safeRate = Math.max(0.6f, Math.min(2.0f, rate <= 0f ? 1.0f : rate));
                runOnUiThread(() -> startTtsSpeak(clean, utteranceId == null ? "kb" : utteranceId, safeRate));
                res.put("ok", true);
                res.put("persianAvailable", ttsPersian);
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("message", "خطا در راه‌اندازی پخش صوتی.");
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        @JavascriptInterface public void ttsStop() {
            runOnUiThread(() -> {
                pendingTtsText = null;
                pendingTtsId = null;
                if (tts != null) {
                    try { tts.stop(); } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface public boolean ttsIsSpeaking() {
            try { return tts != null && tts.isSpeaking(); } catch (Exception ignored) { return false; }
        }

        @JavascriptInterface public String getNotificationConfig() {
            SharedPreferences p = getSharedPreferences(NOTIFY_PREFS, MODE_PRIVATE);
            JSONObject obj = new JSONObject();
            try {
                obj.put("enabled", p.getBoolean("enabled", false));
                obj.put("intervalMin", p.getInt("interval_min", 60));
                obj.put("quietHours", p.getBoolean("quiet_hours", true));
                obj.put("permissionGranted", hasNotificationPermission(MainActivity.this));
                obj.put("lastCheck", p.getLong("last_check", 0L));
            } catch (Exception ignored) {}
            return obj.toString();
        }

        @JavascriptInterface public void setNotificationConfig(final String configJson) {
            runOnUiThread(() -> {
                try {
                    JSONObject cfg = new JSONObject(configJson == null ? "{}" : configJson);
                    boolean enabled = cfg.optBoolean("enabled", false);
                    int intervalMin = Math.max(15, Math.min(720, cfg.optInt("intervalMin", 60)));
                    boolean quiet = cfg.optBoolean("quietHours", true);
                    getSharedPreferences(NOTIFY_PREFS, MODE_PRIVATE).edit()
                        .putBoolean("enabled", enabled)
                        .putInt("interval_min", intervalMin)
                        .putBoolean("quiet_hours", quiet)
                        .apply();
                    if (enabled && Build.VERSION.SDK_INT >= 33 && !hasNotificationPermission(MainActivity.this)) {
                        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_POST_NOTIFICATIONS);
                    }
                    scheduleOrCancelJob(MainActivity.this, enabled, intervalMin);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface public void syncNotificationContext(final String payloadJson) {
            if (payloadJson == null || payloadJson.trim().isEmpty()) return;
            try {
                JSONObject obj = new JSONObject(payloadJson);
                JSONArray feeds = obj.optJSONArray("feeds");
                JSONArray keywords = obj.optJSONArray("keywords");
                SharedPreferences.Editor ed = getSharedPreferences(NOTIFY_PREFS, MODE_PRIVATE).edit();
                if (feeds != null) ed.putString("feeds_json", feeds.toString());
                if (keywords != null) ed.putString("keywords_json", keywords.toString());
                ed.apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface public void testSmartNotification() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && !hasNotificationPermission(MainActivity.this)) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_POST_NOTIFICATIONS);
                    toast("لطفاً مجوز نمایش اعلان را تایید کنید.");
                    return;
                }
                postNotification(
                    MainActivity.this,
                    "نوتیفیکیشن هوشمند خبربین فعال است",
                    "خبرهای تازه و مرتبط با هشتگ‌های شما به‌صورت خودکار در پس‌زمینه بررسی و اطلاع‌رسانی می‌شوند.",
                    9101
                );
            });
        }
    }

    private void startTtsSpeak(String text, String utteranceId, float rate) {
        if (closed) return;
        pendingTtsText = text;
        pendingTtsId = utteranceId;
        pendingTtsRate = rate;
        if (tts == null) {
            ttsReady = false;
            tts = new TextToSpeech(getApplicationContext(), status -> {
                if (closed) return;
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    int r = tts.setLanguage(new Locale("fa", "IR"));
                    if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                        r = tts.setLanguage(new Locale("fa"));
                    }
                    ttsPersian = (r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED);
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) { deliverRadioEvent("start", id); }
                        @Override public void onDone(String id) { deliverRadioEvent("done", id); }
                        @Override public void onError(String id) { deliverRadioEvent("error", id); }
                    });
                    ttsReady = true;
                    runOnUiThread(() -> {
                        if (!closed && pendingTtsText != null) {
                            String t = pendingTtsText;
                            String u = pendingTtsId;
                            float rt = pendingTtsRate;
                            pendingTtsText = null;
                            pendingTtsId = null;
                            speakNow(t, u, rt);
                        }
                    });
                } else {
                    deliverRadioEvent("error", pendingTtsId);
                    pendingTtsText = null;
                    pendingTtsId = null;
                }
            });
            return;
        }
        if (ttsReady) {
            pendingTtsText = null;
            pendingTtsId = null;
            speakNow(text, utteranceId, rate);
        }
    }

    private void speakNow(String text, String utteranceId, float rate) {
        if (closed || tts == null) return;
        try {
            tts.setSpeechRate(rate);
            Bundle params = new Bundle();
            params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, utteranceId);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
        } catch (Exception e) {
            deliverRadioEvent("error", utteranceId);
        }
    }

    private void deliverRadioEvent(String type, String id) {
        if (closed) return;
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", type);
            ev.put("id", id == null ? "" : id);
        } catch (Exception ignored) {}
        final String json = ev.toString();
        runOnUiThread(() -> {
            if (!closed && web != null) {
                web.evaluateJavascript("if(window._onRadioEvent)window._onRadioEvent(" + JSONObject.quote(json) + ")", null);
            }
        });
    }

    private static void createNotificationChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(
            NOTIFY_CHANNEL_ID,
            "اعلان هوشمند خبرها",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        ch.setDescription("ارسال خودکار خبرهای مهم و مرتبط با هشتگ‌های انتخابی شما");
        nm.createNotificationChannel(ch);
    }

    private static boolean hasNotificationPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < 33) return true;
        return ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private static void scheduleOrCancelJob(Context ctx, boolean enabled, int intervalMin) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        if (!enabled) {
            js.cancel(NOTIFY_JOB_ID);
            return;
        }
        long intervalMs = Math.max(15L, intervalMin) * 60_000L;
        JobInfo info = new JobInfo.Builder(NOTIFY_JOB_ID, new ComponentName(ctx, NewsCheckJobService.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(intervalMs)
            .setPersisted(true)
            .build();
        js.schedule(info);
    }

    private static void postNotification(Context ctx, String title, String body, int notifyId) {
        if (!hasNotificationPermission(ctx)) return;
        createNotificationChannel(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            ctx,
            notifyId,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        int icon = ctx.getApplicationInfo().icon;
        if (icon == 0) icon = android.R.drawable.ic_dialog_info;
        Notification n = new Notification.Builder(ctx, NOTIFY_CHANNEL_ID)
            .setSmallIcon(icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build();
        nm.notify(notifyId, n);
    }

    private JSONObject executeTranslate(String payloadJson) {
        JSONObject out = new JSONObject();
        try {
            JSONObject req = new JSONObject(payloadJson);
            String engine = req.optString("engine", "hidden");
            String apiKey = req.optString("apiKey", "").trim();
            String model = req.optString("model", "").trim();
            if (model.isEmpty()) model = DEFAULT_GEMINI_MODEL;
            String customBase = req.optString("baseUrl", "").trim();
            String mode = req.optString("mode", "translate");
            JSONArray texts = req.optJSONArray("texts");
            if (texts == null || texts.length() == 0) {
                out.put("ok", true);
                out.put("engine", engine);
                out.put("translations", new JSONArray());
                return out;
            }

            String geminiError = null;
            if ("gemini".equals(engine) && !apiKey.isEmpty()) {
                try {
                    JSONArray translated = callGemini(apiKey, model, customBase, texts);
                    if (translated != null && translated.length() == texts.length()) {
                        out.put("ok", true);
                        out.put("engine", "gemini");
                        out.put("translations", translated);
                        return out;
                    }
                    geminiError = "تعداد پاسخ‌های Gemini با ورودی همخوانی نداشت.";
                } catch (Exception e) {
                    geminiError = e.getMessage();
                }
                if ("test".equals(mode)) {
                    out.put("ok", false);
                    out.put("error", geminiError != null ? geminiError : "خطا در اتصال به Gemini");
                    return out;
                }
            }

            if ("hidden".equals(engine) || "google".equals(engine) || "gemini".equals(engine)) {
                try {
                    JSONArray translated = callGoogleTranslate(texts);
                    if (translated != null && translated.length() == texts.length()) {
                        out.put("ok", true);
                        out.put("engine", "google");
                        out.put("translations", translated);
                        if (geminiError != null) out.put("warning", geminiError);
                        return out;
                    }
                } catch (Exception e) {
                    out.put("ok", false);
                    out.put("error", geminiError != null ? geminiError : e.getMessage());
                    return out;
                }
            }

            out.put("ok", false);
            out.put("error", geminiError != null ? geminiError : "موتور ترجمه در دسترس نیست.");
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", e.getMessage() != null ? e.getMessage() : "خطای نامشخص در ترجمه");
            } catch (Exception ignored) {}
        }
        return out;
    }

    private JSONArray callGemini(String apiKey, String model, String customBase, JSONArray texts) throws Exception {
        String safeModel = model.replaceAll("[^a-zA-Z0-9._-]", "");
        if (safeModel.isEmpty()) safeModel = DEFAULT_GEMINI_MODEL;

        String instruction = "You are a professional Persian news translator. Translate each English string in the input JSON array into natural, fluent, accurate journalistic Persian (Farsi). Keep proper nouns accurate, use Persian digits where natural, and return ONLY a JSON array of translated strings with the exact same length and order as the input.";

        JSONObject body = new JSONObject();
        JSONObject sysInst = new JSONObject();
        sysInst.put("parts", new JSONArray().put(new JSONObject().put("text", instruction)));
        body.put("system_instruction", sysInst);

        JSONObject userContent = new JSONObject();
        userContent.put("role", "user");
        userContent.put("parts", new JSONArray().put(new JSONObject().put("text", texts.toString())));
        body.put("contents", new JSONArray().put(userContent));

        JSONObject genCfg = new JSONObject();
        genCfg.put("temperature", 0.2);
        genCfg.put("responseMimeType", "application/json");
        body.put("generationConfig", genCfg);

        List<String> endpoints = new ArrayList<>();
        if (!customBase.isEmpty()) {
            String base = customBase.endsWith("/") ? customBase : (customBase + "/");
            if (base.contains(":generateContent")) {
                endpoints.add(customBase);
            } else if (base.endsWith("/models/")) {
                endpoints.add(base + safeModel + ":generateContent");
            } else {
                endpoints.add(base + "v1beta/models/" + safeModel + ":generateContent");
            }
        } else {
            endpoints.add(STUDIO_BASE + safeModel + ":generateContent");
            if (apiKey.startsWith("AQ.")) {
                endpoints.add(VERTEX_BASE + safeModel + ":generateContent");
            }
        }

        String payload = body.toString();
        Exception lastErr = null;
        for (String endpoint : endpoints) {
            try {
                String raw = postJson(endpoint, apiKey, payload);
                return parseGeminiResponse(raw, texts.length());
            } catch (HttpStatusException hse) {
                lastErr = hse;
                if (hse.status != 403 && hse.status != 401 && hse.status != 404) throw hse;
            } catch (Exception e) {
                lastErr = e;
                throw e;
            }
        }
        throw lastErr != null ? lastErr : new IOException("اتصال به Gemini برقرار نشد.");
    }

    private static final class HttpStatusException extends IOException {
        final int status;
        HttpStatusException(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private static String postJson(String urlStr, String apiKey, String jsonBody) throws Exception {
        URI uri = new URI(urlStr);
        if (!https(uri)) throw new IOException("نشانی API باید HTTPS باشد.");
        HttpURLConnection conn = (HttpURLConnection) uri.toURL().openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(45000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        conn.setRequestProperty("x-goog-api-key", apiKey);
        conn.setRequestProperty("User-Agent", "Khabarbin/0.6");
        try {
            byte[] bytes = jsonBody.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            int code = conn.getResponseCode();
            InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (stream != null) {
                try (InputStream in = stream) {
                    copy(in, out, MAX_FETCH_BYTES);
                }
            }
            String resp = new String(out.toByteArray(), StandardCharsets.UTF_8);
            if (code < 200 || code >= 300) {
                throw new HttpStatusException(code, extractApiError(resp, code));
            }
            return resp;
        } finally {
            conn.disconnect();
        }
    }

    private static String extractApiError(String body, int code) {
        try {
            JSONObject obj = new JSONObject(body);
            JSONObject err = obj.optJSONObject("error");
            if (err != null) {
                String msg = err.optString("message", "");
                if (!msg.isEmpty()) return "HTTP " + code + ": " + msg;
            }
        } catch (Exception ignored) {}
        return "HTTP " + code;
    }

    private static JSONArray parseGeminiResponse(String rawJson, int expectedLen) throws Exception {
        JSONObject root = new JSONObject(rawJson);
        JSONArray candidates = root.optJSONArray("candidates");
        if (candidates == null || candidates.length() == 0) throw new IOException("پاسخی از Gemini دریافت نشد.");
        JSONObject content = candidates.getJSONObject(0).optJSONObject("content");
        JSONArray parts = content != null ? content.optJSONArray("parts") : null;
        if (parts == null || parts.length() == 0) throw new IOException("متن ترجمه در پاسخ Gemini خالی بود.");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length(); i++) {
            JSONObject p = parts.optJSONObject(i);
            if (p != null && !p.optBoolean("thought", false)) sb.append(p.optString("text", ""));
        }
        String text = sb.toString().trim();
        if (text.startsWith("```")) {
            text = text.replaceAll("^```[a-zA-Z]*\\s*", "").replaceAll("\\s*```$", "").trim();
        }
        int start = text.indexOf('[');
        int end = text.lastIndexOf(']');
        if (start >= 0 && end > start) text = text.substring(start, end + 1);
        JSONArray arr = new JSONArray(text);
        if (arr.length() != expectedLen) throw new IOException("تعداد جمله‌های ترجمه‌شده با ورودی برابر نیست.");
        JSONArray clean = new JSONArray();
        for (int i = 0; i < arr.length(); i++) clean.put(arr.optString(i, "").trim());
        return clean;
    }

    private JSONArray callGoogleTranslate(JSONArray texts) throws Exception {
        JSONArray out = new JSONArray();
        List<Future<String>> futures = new ArrayList<>();
        for (int i = 0; i < texts.length(); i++) {
            final String item = texts.optString(i, "");
            futures.add(netPool.submit(() -> {
                if (item.trim().isEmpty()) return "";
                return googleTranslateSingle(item);
            }));
        }
        for (Future<String> f : futures) out.put(f.get(20, TimeUnit.SECONDS));
        return out;
    }

    private static String googleTranslateSingle(String text) throws Exception {
        String encoded = URLEncoder.encode(text, "UTF-8");
        String urlStr = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=fa&dt=t&q=" + encoded;
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(15000);
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Android) Khabarbin/0.6");
        try {
            int code = conn.getResponseCode();
            if (code != 200) throw new IOException("Google Translate HTTP " + code);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                copy(in, out, 1_000_000);
            }
            JSONArray root = new JSONArray(new String(out.toByteArray(), StandardCharsets.UTF_8));
            JSONArray segments = root.optJSONArray(0);
            if (segments == null) return text;
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < segments.length(); i++) {
                JSONArray seg = segments.optJSONArray(i);
                if (seg != null && !seg.isNull(0)) sb.append(seg.optString(0, ""));
            }
            return sb.toString().trim();
        } finally {
            conn.disconnect();
        }
    }

    private void startFetchBatch(String requestsJson, int batchId, long timeoutMs) {
        if (closed) return;
        work.execute(() -> {
            JSONArray completedIds = executeFetchBatch(requestsJson, batchId, timeoutMs);
            final String idsJson = completedIds.toString();
            runOnUiThread(() -> {
                if (!closed) {
                    web.evaluateJavascript("window._onFetchBatch(" + batchId + "," + JSONObject.quote(idsJson) + ")", null);
                }
            });
        });
    }

    private static final class FetchResult {
        final String id;
        final String json;

        FetchResult(String id, String json) {
            this.id = id;
            this.json = json;
        }
    }

    private JSONArray executeFetchBatch(String requestsJson, int batchId, long timeoutMs) {
        JSONArray completed = new JSONArray();
        if (closed) return completed;
        try {
            JSONObject obj = new JSONObject(requestsJson);
            Iterator<String> keys = obj.keys();
            List<String> ids = new ArrayList<>();
            while (keys.hasNext()) ids.add(keys.next());
            if (ids.isEmpty()) return completed;

            final long deadline = System.currentTimeMillis() + timeoutMs;
            List<Future<FetchResult>> futures = new ArrayList<>();
            ExecutorCompletionService<FetchResult> ready = new ExecutorCompletionService<>(netPool);

            for (final String id : ids) {
                JSONObject req = obj.optJSONObject(id);
                if (req == null) continue;
                final String url = req.optString("url", "");
                JSONArray domArr = req.optJSONArray("domains");
                final List<String> domains = new ArrayList<>();
                if (domArr != null) {
                    for (int i = 0; i < domArr.length(); i++) {
                        String d = domArr.optString(i, "").toLowerCase(Locale.ROOT).trim();
                        if (!d.isEmpty()) domains.add(d);
                    }
                }
                if (url.isEmpty() || domains.isEmpty()) continue;

                futures.add(ready.submit(() -> {
                    if (closed || System.currentTimeMillis() >= deadline) return null;
                    JSONObject res = fetchSingle(url, domains, deadline);
                    return res == null ? null : new FetchResult(id, res.toString());
                }));
            }

            try {
                for (int i = 0; i < futures.size() && !closed; i++) {
                    long remaining = deadline - System.currentTimeMillis();
                    Future<FetchResult> future = remaining > 0
                        ? ready.poll(remaining, TimeUnit.MILLISECONDS) : ready.poll();
                    if (future == null) break;
                    try {
                        FetchResult result = future.get();
                        if (result != null) {
                            pendingResponses.put(batchId + ":" + result.id, result.json);
                            completed.put(result.id);
                        }
                    } catch (ExecutionException | CancellationException ignored) {}
                }
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
            } finally {
                for (Future<FetchResult> future : futures) {
                    if (!future.isDone()) future.cancel(true);
                }
            }
        } catch (Exception ignored) {}
        return completed;
    }

    private static JSONObject fetchSingle(String startUrl, List<String> domains, long deadline) {
        String current = startUrl;
        for (int hop = 0; hop < 4; hop++) {
            long remaining = deadline - System.currentTimeMillis();
            if (remaining <= 500) return null;
            if (!onPublisher(current, domains)) return null;

            HttpURLConnection conn = null;
            try {
                URI uri = new URI(current);
                conn = (HttpURLConnection) uri.toURL().openConnection();
                conn.setInstanceFollowRedirects(false);
                int timeoutMs = (int) Math.min(9000L, Math.max(1000L, remaining));
                conn.setConnectTimeout(Math.min(5000, timeoutMs));
                conn.setReadTimeout(timeoutMs);
                conn.setRequestProperty("User-Agent", "Khabarbin/0.6 (news reader)");
                conn.setRequestProperty("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html, application/xhtml+xml;q=0.9, */*;q=0.8");

                int status = conn.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.trim().isEmpty()) return null;
                    String resolved = resolveHttps(loc.trim(), current);
                    if (resolved == null || !onPublisher(resolved, domains)) return null;
                    current = resolved;
                    continue;
                }
                if (status < 200 || status >= 300) return null;

                String contentType = conn.getContentType();
                if (contentType == null) contentType = "";

                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (InputStream in = conn.getInputStream()) {
                    if (in == null) return null;
                    copy(in, out, MAX_FETCH_BYTES);
                }
                byte[] bytes = out.toByteArray();
                if (bytes.length == 0) return null;

                Charset charset = detectCharset(contentType);
                String body = new String(bytes, charset);

                JSONObject result = new JSONObject();
                result.put("status", status);
                result.put("type", contentType);
                result.put("url", current);
                result.put("body", body);
                return result;
            } catch (Exception ignored) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return null;
    }

    private static Charset detectCharset(String contentType) {
        if (contentType != null) {
            Matcher m = CHARSET_PATTERN.matcher(contentType);
            if (m.find()) {
                try { return Charset.forName(m.group(1)); } catch (Exception ignored) {}
            }
        }
        return StandardCharsets.UTF_8;
    }

    private static boolean https(URI u) {
        return u != null
            && "https".equalsIgnoreCase(u.getScheme())
            && u.getHost() != null
            && HOST_PATTERN.matcher(u.getHost()).matches()
            && u.getUserInfo() == null
            && (u.getPort() == -1 || u.getPort() == 443);
    }

    private static String resolveHttps(String raw, String base) {
        try {
            if (raw.isEmpty() || raw.startsWith("#")) return null;
            URI resolved = new URI(base).resolve(raw);
            return https(resolved) ? resolved.toString() : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static boolean onPublisher(String url, List<String> domains) {
        try {
            URI u = new URI(url);
            if (!https(u)) return false;
            String host = u.getHost().toLowerCase(Locale.ROOT);
            for (String d : domains) {
                if (host.equals(d) || host.endsWith("." + d)) return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private File cacheFile(String type, String key) {
        String safeType = type.replaceAll("[^a-zA-Z0-9_-]", "");
        return new File(newsCacheDir, safeType + "-" + sha256Hex(key) + ".json");
    }

    private String readCache(String type, String key, int ttlSeconds) {
        if (type == null || key == null || ttlSeconds <= 0) return null;
        synchronized (cacheLock) {
            File file = cacheFile(type, key);
            if (!file.isFile()) return null;
            long ageMs = System.currentTimeMillis() - file.lastModified();
            if (ageMs < 0 || ageMs > ttlSeconds * 1000L) return null;
            try (InputStream in = new FileInputStream(file);
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                copy(in, out, 6_000_000);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            } catch (IOException ignored) {
                return null;
            }
        }
    }

    private void writeCache(String type, String key, String value) {
        if (type == null || key == null || value == null) return;
        synchronized (cacheLock) {
            if (!newsCacheDir.exists() && !newsCacheDir.mkdirs()) return;
            File target = cacheFile(type, key);
            File temp = null;
            try {
                temp = File.createTempFile("news-", ".tmp", newsCacheDir);
                try (OutputStream out = new FileOutputStream(temp)) {
                    out.write(value.getBytes(StandardCharsets.UTF_8));
                }
                if (!temp.renameTo(target)) {
                    target.delete();
                    temp.renameTo(target);
                }
            } catch (IOException ignored) {
            } finally {
                if (temp != null && temp.exists()) temp.delete();
            }
            pruneCacheLocked();
        }
    }

    private void pruneCacheLocked() {
        File marker = new File(newsCacheDir, ".pruned");
        long now = System.currentTimeMillis();
        if (marker.isFile() && now - marker.lastModified() < PRUNE_INTERVAL_MS) return;
        try {
            if (!marker.exists()) marker.createNewFile();
            else marker.setLastModified(now);
        } catch (IOException ignored) {}
        File[] files = newsCacheDir.listFiles();
        if (files == null) return;
        for (File f : files) {
            String name = f.getName();
            long age = name.startsWith("weekend-feed-") ? WEEKEND_ARCHIVE_AGE_MS : PRUNE_AGE_MS;
            if (name.endsWith(".json") && f.lastModified() < now - age) f.delete();
        }
    }

    private void clearCacheDir() {
        synchronized (cacheLock) {
            File[] files = newsCacheDir.listFiles();
            if (files != null) {
                for (File f : files) f.delete();
            }
        }
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(Character.forDigit((b >>> 4) & 0xF, 16));
                sb.append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (Exception impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void preparePhoto(String url) {
        if (closed || loading || image != null) return;
        loading = true;
        toast("در حال دریافت عکس…");
        work.execute(() -> {
            File temp = null;
            try {
                temp = File.createTempFile("photo-", ".part", getCacheDir());
                String[] format = download(url, temp);
                File result = temp;
                if (result.length() == 0) throw new IOException("Empty photo");
                runOnUiThread(() -> {
                    loading = false;
                    if (closed) { result.delete(); return; }
                    image = result;
                    Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(format[0]).putExtra(Intent.EXTRA_TITLE, "Khabarbin-" + System.currentTimeMillis() + "." + format[1]);
                    try { startActivityForResult(picker, SAVE); }
                    catch (android.content.ActivityNotFoundException failure) {
                        image = null; result.delete(); toast("انتخاب محل ذخیره در دسترس نیست.");
                    }
                });
            } catch (Exception failure) {
                if (temp != null) temp.delete();
                runOnUiThread(() -> { loading = false; if (!closed) toast("دریافت عکس ممکن نشد."); });
            }
        });
    }

    private String[] download(String raw, File out) throws Exception {
        if (raw.matches("webb(_comparison)?\\.jpg")) {
            try (InputStream in = getAssets().open(raw); OutputStream file = new FileOutputStream(out)) {
                copy(in, file, MAX_PHOTO);
            }
            return new String[]{"image/jpeg", "jpg"};
        }
        URI url = new URI(raw);
        for (int hops = 0; hops < 5; hops++) {
            if (!https(url)) throw new IOException("Non-HTTPS");
            HttpURLConnection conn = (HttpURLConnection) url.toURL().openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(9000);
            conn.setReadTimeout(19000);
            conn.setRequestProperty("Accept", "image/*");
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Android) Khabarbin");
            try {
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    url = url.resolve(conn.getHeaderField("Location"));
                    continue;
                }
                String type = conn.getContentType();
                if (type == null || code != 200 || conn.getContentLengthLong() > MAX_PHOTO) {
                    throw new IOException("Image unavailable");
                }
                type = type.split(";", 2)[0].toLowerCase(Locale.ROOT).trim();
                if (!type.matches("image/(jpeg|png|gif|webp|avif|heic)")) throw new IOException("Invalid format");
                try (InputStream in = conn.getInputStream(); OutputStream file = new FileOutputStream(out)) {
                    copy(in, file, MAX_PHOTO);
                }
                return new String[]{type, type.equals("image/jpeg") ? "jpg" : type.substring(6)};
            } finally {
                conn.disconnect();
            }
        }
        throw new IOException("Too many redirects");
    }

    private static void copy(InputStream in, OutputStream out, int max) throws IOException {
        byte[] buffer = new byte[16384];
        int total = 0;
        for (int count; (count = in.read(buffer)) != -1;) {
            total += count;
            if (total > max) throw new IOException("Response too large");
            out.write(buffer, 0, count);
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (image != null) state.putString("photo", image.getName());
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != SAVE || image == null) return;
        File photo = image;
        image = null;
        Uri destination = data == null ? null : data.getData();
        if (result != RESULT_OK || destination == null) { photo.delete(); return; }
        work.execute(() -> {
            boolean ok = false;
            try (InputStream in = new FileInputStream(photo);
                 OutputStream out = getContentResolver().openOutputStream(destination, "w")) {
                if (out == null) throw new IOException("Missing output");
                copy(in, out, MAX_PHOTO);
                ok = true;
            } catch (IOException | SecurityException ignored) {}
            finally { photo.delete(); }
            boolean success = ok;
            runOnUiThread(() -> { if (!closed) toast(success ? "عکس ذخیره شد." : "ذخیرهٔ عکس کامل نشد."); });
        });
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.backNews()", answer -> {
            if (!closed && !"true".equals(answer)) finish();
        });
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_POST_NOTIFICATIONS) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (!closed && web != null) {
                web.evaluateJavascript("if(window._onNotifyPermResult)window._onNotifyPermResult(" + granted + ")", null);
            }
        }
    }

    @Override protected void onDestroy() {
        closed = true;
        if (hiddenTimeoutTask != null) mainHandler.removeCallbacks(hiddenTimeoutTask);
        if (hiddenSettleTask != null) mainHandler.removeCallbacks(hiddenSettleTask);
        hiddenQueue.clear();
        activeHiddenJob = null;
        if (tts != null) {
            try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
            tts = null;
        }
        if (isFinishing() && image != null) image.delete();
        pendingResponses.clear();
        netPool.shutdownNow();
        work.shutdownNow();
        if (hiddenWeb != null) hiddenWeb.destroy();
        web.destroy();
        super.onDestroy();
    }

    public static final class NewsCheckJobService extends JobService {
        private static final Pattern ITEM_BLOCK = Pattern.compile("<(?:item|entry)\b[^>]*>(.*?)</(?:item|entry)>", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);
        private static final Pattern TITLE_TAG = Pattern.compile("<title[^>]*>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</title>", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);
        private static final Pattern LINK_TAG = Pattern.compile("<link[^>]*>(?:<!\[CDATA\[)?(https?://[^<\s]+)(?:\]\]>)?</link>|<link[^>]+href=["'](https?://[^"']+)["']", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);
        private ExecutorService bg;

        @Override public boolean onStartJob(final JobParameters params) {
            final SharedPreferences prefs = getSharedPreferences(NOTIFY_PREFS, MODE_PRIVATE);
            if (!prefs.getBoolean("enabled", false) || !hasNotificationPermission(this)) {
                return false;
            }
            if (prefs.getBoolean("quiet_hours", true)) {
                int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
                if (hour >= 23 || hour < 7) return false;
            }
            bg = Executors.newSingleThreadExecutor();
            bg.execute(() -> {
                try {
                    runCheck(prefs);
                } catch (Exception ignored) {
                } finally {
                    prefs.edit().putLong("last_check", System.currentTimeMillis()).apply();
                    jobFinished(params, false);
                }
            });
            return true;
        }

        @Override public boolean onStopJob(JobParameters params) {
            if (bg != null) bg.shutdownNow();
            return false;
        }

        private void runCheck(SharedPreferences prefs) {
            String feedsRaw = prefs.getString("feeds_json", "[]");
            String kwRaw = prefs.getString("keywords_json", "[]");
            Set<String> seen = new LinkedHashSet<>();
            try {
                JSONArray sArr = new JSONArray(prefs.getString("seen_ids", "[]"));
                for (int i = 0; i < sArr.length(); i++) seen.add(sArr.optString(i, ""));
            } catch (Exception ignored) {}

            List<String> keywords = new ArrayList<>();
            try {
                JSONArray kArr = new JSONArray(kwRaw);
                for (int i = 0; i < kArr.length(); i++) {
                    String k = kArr.optString(i, "").trim().toLowerCase(Locale.ROOT);
                    if (k.length() >= 2) keywords.add(k);
                }
            } catch (Exception ignored) {}

            JSONArray feeds;
            try { feeds = new JSONArray(feedsRaw); } catch (Exception e) { feeds = new JSONArray(); }
            if (feeds.length() == 0) return;

            String bestTitle = null;
            String bestSource = null;
            String bestId = null;
            String matchedKeyword = null;

            int maxFeeds = Math.min(feeds.length(), 6);
            long deadline = System.currentTimeMillis() + 14_000L;
            for (int i = 0; i < maxFeeds && System.currentTimeMillis() < deadline; i++) {
                JSONObject f = feeds.optJSONObject(i);
                if (f == null) continue;
                String url = f.optString("url", "");
                String domain = f.optString("domain", "");
                String sourceName = f.optString("source", domain);
                if (url.isEmpty() || domain.isEmpty()) continue;

                JSONObject res = fetchSingle(url, Collections.singletonList(domain.toLowerCase(Locale.ROOT)), deadline);
                if (res == null) continue;
                String xml = res.optString("body", "");
                if (xml.isEmpty()) continue;

                Matcher m = ITEM_BLOCK.matcher(xml);
                int count = 0;
                while (m.find() && count < 6) {
                    count++;
                    String block = m.group(1);
                    Matcher tm = TITLE_TAG.matcher(block);
                    if (!tm.find()) continue;
                    String rawTitle = stripEntities(tm.group(1)).trim();
                    if (rawTitle.length() < 12) continue;

                    Matcher lm = LINK_TAG.matcher(block);
                    String link = lm.find() ? (lm.group(1) != null ? lm.group(1) : lm.group(2)) : rawTitle;
                    String hid = sha256Hex(link == null ? rawTitle : link).substring(0, 16);
                    if (seen.contains(hid)) continue;

                    String lower = rawTitle.toLowerCase(Locale.ROOT);
                    String hit = null;
                    for (String kw : keywords) {
                        if (lower.contains(kw)) { hit = kw; break; }
                    }
                    if (hit != null) {
                        bestTitle = rawTitle;
                        bestSource = sourceName;
                        bestId = hid;
                        matchedKeyword = hit;
                        break;
                    }
                    if (bestTitle == null) {
                        bestTitle = rawTitle;
                        bestSource = sourceName;
                        bestId = hid;
                    }
                }
                if (matchedKeyword != null) break;
            }

            if (bestTitle == null || bestId == null) return;

            String displayTitle = bestTitle;
            if (!bestTitle.matches(".*[\u0600-\u06FF].*")) {
                try {
                    String tr = googleTranslateSingle(bestTitle);
                    if (tr != null && !tr.trim().isEmpty()) displayTitle = tr.trim();
                } catch (Exception ignored) {}
            }

            String header = matchedKeyword != null
                ? ("خبر مرتبط با #" + matchedKeyword + " · " + bestSource)
                : ("خبر تازه از " + bestSource);
            postNotification(this, header, displayTitle, 9200);

            seen.add(bestId);
            List<String> list = new ArrayList<>(seen);
            if (list.size() > 120) list = list.subList(list.size() - 120, list.size());
            JSONArray outSeen = new JSONArray();
            for (String s : list) outSeen.put(s);
            prefs.edit().putString("seen_ids", outSeen.toString()).apply();
        }

        private static String stripEntities(String s) {
            if (s == null) return "";
            return s.replaceAll("<[^>]+>", " ")
                .replace("&amp;", "&")
                .replace("&quot;", """)
                .replace("&#39;", "'")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replaceAll("\s+", " ");
        }
    }
}
