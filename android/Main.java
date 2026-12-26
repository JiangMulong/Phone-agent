package local.termux.codexdesk;
import android.app.*;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Base64;
import android.content.Intent;
import android.net.Uri;
import android.content.pm.*;
import android.widget.Toast;
import android.os.Bundle;
import android.webkit.*;
public class Main extends Activity {
 static final String HOME="http://127.0.0.1:8787/";
 WebView view;
 ValueCallback<Uri[]> files;
 boolean offline;
 PermissionRequest mic;
 boolean localMic(PermissionRequest r){
  Uri origin=r.getOrigin();
  return "http".equals(origin.getScheme())&&"127.0.0.1".equals(origin.getHost())&&origin.getPort()==8787
   &&HOME.equals(view.getUrl())&&r.getResources().length==1
   &&PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r.getResources()[0]);
 }
 void grantMic(PermissionRequest r){
  if(localMic(r)&&checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
   r.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
  else r.deny();
 }
 @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
  super.onRequestPermissionsResult(code,permissions,results);
  if(code==3&&waiting!=null){
   String id=waiting;waiting=null;
   if(allowed())startRecording(id);
   else reply(id,"denied");
  }
  if(code==2&&mic!=null){PermissionRequest r=mic;mic=null;grantMic(r);}
 }
 // Only the local top-level document receives the recording port.
 WebMessagePort recorder;
 String waiting;
 volatile String active;
 boolean allowed(){
  return checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED;
 }
 boolean localPage(){
  return recorder!=null&&HOME.equals(view.getUrl())&&!isFinishing()&&!isDestroyed();
 }
 void reply(String id,String data){
  if(localPage())recorder.postMessage(new WebMessage(id+":"+data));
 }
 void disconnectRecorder(){
  active=waiting=null;
  if(recorder!=null){recorder.close();recorder=null;}
 }
 void connectRecorder(){
  disconnectRecorder();
  WebMessagePort[] ports=view.createWebMessageChannel();
  recorder=ports[0];
  recorder.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
   @Override public void onMessage(WebMessagePort port,WebMessage message){
    if(port!=recorder||!localPage())return;
    String cmd=message.getData();
    if(cmd==null||!cmd.matches("(start|stop):[0-9]{1,16}"))return;
    String id=cmd.substring(cmd.indexOf(':')+1);
    if(cmd.startsWith("stop:")){
     if(id.equals(active))active=null;
     if(id.equals(waiting))waiting=null;
    }else if(active!=null||waiting!=null||mic!=null)reply(id,"busy");
    else if(allowed())startRecording(id);
    else{waiting=id;requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},3);}
   }
  });
  view.postWebMessage(new WebMessage("codex-recorder",new WebMessagePort[]{ports[1]}),Uri.parse(HOME));
 }
 void startRecording(String id){
  if(!localPage()||!view.isShown()){reply(id,"closed");return;}
  active=id;
  new Thread(()->{
   String result="unavailable";
   for(int hz:new int[]{48000,44100,24000,16000}){
    if(active!=id)return;
    AudioRecord r=null;
    boolean received=false;
    try{
     int mono=AudioFormat.CHANNEL_IN_MONO,pcm=AudioFormat.ENCODING_PCM_16BIT;
     int min=AudioRecord.getMinBufferSize(hz,mono,pcm);
     if(min<=0)continue;
     r=new AudioRecord(MediaRecorder.AudioSource.MIC,hz,mono,pcm,Math.max(min*2,hz/2));
     if(r.getState()!=AudioRecord.STATE_INITIALIZED)continue;
     r.startRecording();
     if(r.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)continue;
     byte[] buf=new byte[hz/5];
     int remaining=hz*120;
     while(active==id&&remaining>0){
      int n=r.read(buf,0,Math.min(buf.length,remaining));
      if(n<=0){result="readError";break;}
      received=true;
      remaining-=n;
      String data=hz+":"+Base64.encodeToString(buf,0,n,Base64.NO_WRAP);
      runOnUiThread(()->{if(active==id)reply(id,data);});
     }
     if(remaining==0)result="limit";
    }catch(SecurityException e){result="denied";break;}
    catch(RuntimeException e){result="unavailable";}
    finally{if(r!=null)r.release();}
    if(received)break;
   }
   String end=result;
   runOnUiThread(()->{if(active==id){active=null;reply(id,end);}});
  },"CodexRecorder").start();
 }
 @Override protected void onPause(){
  if(active!=null){reply(active,"closed");active=null;}
  super.onPause();
 }
 @Override protected void onDestroy(){disconnectRecorder();super.onDestroy();}
 // Launch only browser activities. Keep the authenticated WebView on HOME.
 void openPage(Uri url){
  PackageManager pm=getPackageManager();
  Intent probe=new Intent(Intent.ACTION_VIEW,Uri.parse("https://example.org/")).addCategory(Intent.CATEGORY_BROWSABLE);
  ResolveInfo preferred=pm.resolveActivity(probe,PackageManager.MATCH_DEFAULT_ONLY);
  String browser=null;
  for(ResolveInfo r:pm.queryIntentActivities(probe,PackageManager.MATCH_DEFAULT_ONLY)){
   String pkg=r.activityInfo.packageName;
   Intent tabs=new Intent("android.support.customtabs.action.CustomTabsService").setPackage(pkg);
   if(pm.resolveService(tabs,0)==null)continue;
   if(preferred!=null&&pkg.equals(preferred.activityInfo.packageName)){browser=pkg;break;}
   if(browser==null||"com.android.chrome".equals(pkg))browser=pkg;
  }
  Intent intent=new Intent(Intent.ACTION_VIEW,url).addCategory(Intent.CATEGORY_BROWSABLE);
  if(browser!=null){
   // A null session binder requests a Custom Tab without a prewarmed session.
   Bundle extras=new Bundle();
   extras.putBinder("android.support.customtabs.extra.SESSION",null);
   extras.putInt("android.support.customtabs.extra.TITLE_VISIBILITY",1);
   intent.setPackage(browser).putExtras(extras);
  }
  try{startActivity(intent);}
  catch(android.content.ActivityNotFoundException|SecurityException e){
   Toast.makeText(this,"无法打开网页，请检查浏览器是否可用",Toast.LENGTH_LONG).show();
  }
 }
 @Override public void onCreate(Bundle b){
  super.onCreate(b);
  view=new WebView(this);
  view.setBackgroundColor(0xff151515);
  setContentView(view);
  WebSettings s=view.getSettings();
  s.setJavaScriptEnabled(true);
  s.setDomStorageEnabled(true);
  s.setAllowFileAccess(false);
  s.setAllowContentAccess(false);
  s.setUserAgentString(s.getUserAgentString()+" CodexDesk/1 WebTabs/1 Voice/1 NativeMic/1");
  view.setWebViewClient(new WebViewClient(){
   @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){disconnectRecorder();}
   @Override public void onPageFinished(WebView v,String url){
    if(HOME.equals(url)&&HOME.equals(v.getUrl())&&recorder==null)connectRecorder();
   }
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
    Uri url=req.getUrl();
    if(!req.isForMainFrame())return true;
    if(HOME.equals(url.toString()))return false;
    String scheme=url.getScheme();
    if(req.hasGesture()&&!req.isRedirect()&&HOME.equals(v.getUrl())&&url.getHost()!=null&&url.getUserInfo()==null
       &&("https".equals(scheme)||"http".equals(scheme)))openPage(url);
    return true;
   }
   public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError err){
    if(!req.isForMainFrame()||offline||isFinishing())return;
    offline=true;
    new AlertDialog.Builder(Main.this).setTitle("本机服务未启动").setMessage("请在 Termux 中运行 sh ~/chrome-chat/start.sh 后重试。").setCancelable(false)
    .setPositiveButton("重试",(d,i)->{offline=false;view.loadUrl(HOME);}).setNegativeButton("退出",(d,i)->finish()).show();
   }
  });
  view.setWebChromeClient(new WebChromeClient(){
   @Override public void onPermissionRequest(PermissionRequest r){
    if(mic!=null||!localMic(r)){r.deny();return;}
    if(checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)grantMic(r);
    else{mic=r;requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},2);}
   }
   @Override public void onPermissionRequestCanceled(PermissionRequest r){if(mic==r)mic=null;}
   public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams p){
    if(files!=null)files.onReceiveValue(null);
    files=cb;
    Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
    try{startActivityForResult(pick,1);}catch(Exception e){files=null;cb.onReceiveValue(null);}
    return true;
   }
  });
  view.loadUrl(HOME);
 }
 protected void onActivityResult(int r,int c,Intent data){
  super.onActivityResult(r,c,data);
  if(r!=1||files==null)return;
  Uri[] items=WebChromeClient.FileChooserParams.parseResult(c,data);
  if(c==RESULT_OK&&data!=null&&data.getClipData()!=null){
   android.content.ClipData clip=data.getClipData();
   items=new Uri[Math.min(5,clip.getItemCount())];
   for(int i=0;i<items.length;i++)items[i]=clip.getItemAt(i).getUri();
  }
  files.onReceiveValue(items);files=null;
 }
 public void onBackPressed(){
  view.evaluateJavascript("(function(){const a=document.querySelectorAll('dialog[open]');if(!a.length)return false;a[a.length-1].close();return true})()",x->{if(!"true".equals(x))moveTaskToBack(true);});
 }
}
