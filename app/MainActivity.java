package app.khabarbin;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    private static final String ASSETS = "appassets.androidplatform.net";
    private static final int SAVE = 31, MAX_PHOTO = 40_000_000;
    private final ExecutorService work = Executors.newFixedThreadPool(3);
    private WebView web;
    private File image;
    private boolean loading, closed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null && state.getString("photo") != null) image = new File(getCacheDir(), state.getString("photo"));
        int green = Color.rgb(23,39,32);
        getWindow().setStatusBarColor(green);
        getWindow().setNavigationBarColor(green);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(green);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, inset) -> {
                Insets pad=inset.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                view.setPadding(pad.left,pad.top,pad.right,pad.bottom);
                return inset;
            });
        }
        web=new WebView(this);
        web.setBackgroundColor(Color.rgb(245,243,235));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
                Uri u=r.getUrl();
                if(!ASSETS.equals(u.getHost())) return null;
                String name=u.getLastPathSegment();
                if(name!=null && ("/"+name).equals(u.getPath()) && name.matches("[a-z0-9_]+\\.(html|css|js|jpg)")) {
                    String mime=name.endsWith(".js")?"application/javascript":name.endsWith(".html")?"text/html":
                        name.endsWith(".css")?"text/css":"image/jpeg";
                    try { return new WebResourceResponse(mime,name.endsWith(".jpg")?null:"UTF-8",getAssets().open(name)); }
                    catch(IOException ignored) {}
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(),"NativeNews");
        root.addView(web,new FrameLayout.LayoutParams(-1,-1));
        setContentView(root);
        web.loadUrl("https://"+ASSETS+"/index.html");
    }

    private final class Bridge {
        @JavascriptInterface public void request(String server,String token,String path,int id) {
            runOnUiThread(() -> {
                if(closed)return;
                work.execute(() -> {
                    String result=fetch(server,token,path).toString();
                    runOnUiThread(() -> {
                        if(!closed)web.evaluateJavascript("window.returnNews("+id+",JSON.parse("+JSONObject.quote(result)+"))",null);
                    });
                });
            });
        }
        @JavascriptInterface public void save(String url) { runOnUiThread(() -> preparePhoto(url)); }
    }

    private static boolean https(URI u) {
        return "https".equals(u.getScheme())&&u.getHost()!=null&&u.getUserInfo()==null;
    }

    private static JSONObject fetch(String server,String token,String path) {
        HttpURLConnection conn=null;
        try {
            URI base=new URI(server);
            if(!https(base)||base.getQuery()!=null||base.getFragment()!=null||
                !("".equals(base.getPath())||"/".equals(base.getPath()))||token.length()>300||
                !path.matches("/api/(headlines|summaries|story)\\?category=[a-z]+(&id=[a-f0-9]{20}|&refresh=1|&offset=[0-9]{1,3})?"))
                return error("نشانی یا درخواست معتبر نیست.");
            conn=(HttpURLConnection)base.resolve(path).toURL().openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(300000);
            conn.setRequestProperty("Accept","application/json");
            if(!token.isEmpty())conn.setRequestProperty("Authorization","Bearer "+token);
            try(InputStream in=conn.getResponseCode()>=400?conn.getErrorStream():conn.getInputStream();
                ByteArrayOutputStream out=new ByteArrayOutputStream()) {
                if(in==null) return error("سرور پاسخی نداد.");
                copy(in,out,3_000_000);
                return new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));
            }
        } catch(Exception problem){return error("ارتباط با سرور برقرار نشد.");}
        finally{if(conn!=null)conn.disconnect();}
    }
    private static JSONObject error(String message) {
        try{return new JSONObject().put("error",message);}
        catch(org.json.JSONException impossible){throw new IllegalStateException(impossible);}
    }

    private void preparePhoto(String url) {
        if(closed||loading||image!=null)return;
        loading=true;
        toast("در حال دریافت عکس…");
        work.execute(()->{
            File temp=null;
            try {
                temp=File.createTempFile("photo-",".part",getCacheDir());
                String[] format=download(url,temp);
                File result=temp;
                if(result.length()==0)throw new IOException("Empty photo");
                runOnUiThread(()->{
                    loading=false;
                    if(closed){result.delete();return;}
                    image=result;
                    Intent picker=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(format[0]).putExtra(Intent.EXTRA_TITLE,"Khabarbin-"+System.currentTimeMillis()+"."+format[1]);
                    try{startActivityForResult(picker,SAVE);}
                    catch(android.content.ActivityNotFoundException failure){image=null;result.delete();toast("انتخاب محل ذخیره در دسترس نیست.");}
                });
            }catch(Exception failure){
                if(temp!=null)temp.delete();
                runOnUiThread(()->{loading=false;if(!closed)toast("دریافت عکس ممکن نشد.");});
            }
        });
    }

    private String[] download(String raw,File out) throws Exception {
        if(raw.matches("webb(_comparison)?\\.jpg")){
            try(InputStream in=getAssets().open(raw);OutputStream file=new FileOutputStream(out)){copy(in,file,MAX_PHOTO);}
            return new String[]{"image/jpeg","jpg"};
        }
        URI url=new URI(raw);
        for(int hops=0;hops<5;hops++){
            if(!https(url)||(url.getPort()!=-1&&url.getPort()!=443))throw new IOException("Non-HTTPS");
            HttpURLConnection conn=(HttpURLConnection)url.toURL().openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(9000);
            conn.setReadTimeout(19000);
            conn.setRequestProperty("Accept","image/*");
            conn.setRequestProperty("User-Agent","Mozilla/5.0 (Android) Khabarbin");
            try{
                int code=conn.getResponseCode();
                if(code>=300&&code<400){url=url.resolve(conn.getHeaderField("Location"));continue;}
                String type=conn.getContentType();
                if(type==null||code!=200||conn.getContentLengthLong()>MAX_PHOTO)throw new IOException("Image unavailable");
                type=type.split(";",2)[0].toLowerCase(java.util.Locale.ROOT).trim();
                if(!type.matches("image/(jpeg|png|gif|webp|avif|heic)"))throw new IOException("Invalid format");
                try(InputStream in=conn.getInputStream();OutputStream file=new FileOutputStream(out)){copy(in,file,MAX_PHOTO);}
                return new String[]{type,type.equals("image/jpeg")?"jpg":type.substring(6)};
            }finally{conn.disconnect();}
        }
        throw new IOException("Too many redirects");
    }
    private static void copy(InputStream in,OutputStream out,int max) throws IOException {
        byte[] buffer=new byte[16384];
        int total=0;
        for(int count;(count=in.read(buffer))!=-1;){
            total+=count;
            if(total>max)throw new IOException("Response too large");
            out.write(buffer,0,count);
        }
    }

    @Override protected void onSaveInstanceState(Bundle state){
        super.onSaveInstanceState(state);
        if(image!=null)state.putString("photo",image.getName());
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request!=SAVE||image==null)return;
        File photo=image;
        image=null;
        Uri destination=data==null?null:data.getData();
        if(result!=RESULT_OK||destination==null){photo.delete();return;}
        work.execute(()->{
            boolean ok=false;
            try(InputStream in=new FileInputStream(photo);OutputStream out=getContentResolver().openOutputStream(destination,"w")){
                if(out==null)throw new IOException("Missing output");
                copy(in,out,MAX_PHOTO);ok=true;
            }catch(IOException|SecurityException ignored){}
            finally{photo.delete();}
            boolean success=ok;
            runOnUiThread(()->{if(!closed)toast(success?"عکس ذخیره شد.":"ذخیرهٔ عکس کامل نشد.");});
        });
    }
    private void toast(String message){Toast.makeText(this,message,Toast.LENGTH_SHORT).show();}
    @Override public void onBackPressed(){web.evaluateJavascript("window.backNews()",answer->{if(!closed&&!"true".equals(answer))finish();});}
    @Override protected void onDestroy(){
        closed=true;if(isFinishing()&&image!=null)image.delete();work.shutdownNow();web.destroy();super.onDestroy();
    }
}
