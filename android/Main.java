package local.termux.codexdesk;
import android.app.*;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Base64;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ClipData;
import android.content.pm.*;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.widget.Toast;
import android.widget.FrameLayout;
import android.view.WindowInsetsController;
import android.os.Bundle;
import android.os.SystemClock;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import android.webkit.*;
import android.view.View;
import android.view.WindowInsets;
public class Main extends Activity {
 static final String HOME="http://127.0.0.1:8787/";
 WebView view;
 private static class FilePick {
  final int code;
  final ValueCallback<Uri[]> callback;
  final WebMessagePort importPort;
  FilePick(int code,ValueCallback<Uri[]> callback,WebMessagePort importPort){
   this.code=code;this.callback=callback;this.importPort=importPort;
  }
 }
 private FilePick filePick;
 private int nextPickCode=100;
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
 // The content root owns insets. Only the top edge extends under system UI.
 FrameLayout viewport;
 int lastTop=-1;
 void statusTheme(boolean light){
  getWindow().setStatusBarColor(light?0x66fafbf9:0x66151515);
  if(android.os.Build.VERSION.SDK_INT>=30){
   getWindow().setDecorFitsSystemWindows(false);
   int icons=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
   getWindow().getInsetsController().setSystemBarsAppearance(light?icons:0,icons);
  }else{
   getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
     |View.SYSTEM_UI_FLAG_LAYOUT_STABLE|(light?View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR:0));
  }
  viewport.requestApplyInsets();
 }
 WindowInsets applyInsets(View root,WindowInsets insets){
  // Use the remaining insets delivered to this view, not raw window coordinates.
  int left,top,right,bottom;
  if(android.os.Build.VERSION.SDK_INT>=30){
   android.graphics.Insets safe=insets.getInsets(WindowInsets.Type.systemBars()
     |WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
   left=safe.left;top=safe.top;right=safe.right;bottom=safe.bottom;
  }else{
   left=insets.getSystemWindowInsetLeft();top=insets.getSystemWindowInsetTop();
   right=insets.getSystemWindowInsetRight();bottom=insets.getSystemWindowInsetBottom();
  }
  root.setPadding(left,0,right,bottom);
  if(top!=lastTop&&localPage()){
   lastTop=top;
   view.evaluateJavascript("document.documentElement.style.setProperty('--system-top',("+top+"/window.devicePixelRatio)+'px')",null);
  }
  return android.os.Build.VERSION.SDK_INT>=30?WindowInsets.CONSUMED:insets.consumeSystemWindowInsets();
 }
 // Updates have one fixed local source. The page can request a check, never
 // supply bytes, an installer intent, a package name or an arbitrary URL.
 boolean checking,installing;
 java.io.File candidate;
 int updateGeneration;
 static int signatureFlags(){
  return android.os.Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
 }
 static Signature[] signers(PackageInfo p){
  if(android.os.Build.VERSION.SDK_INT<28)return p.signatures;
  return p.signingInfo==null?null:p.signingInfo.getApkContentsSigners();
 }
 static long version(PackageInfo p){
  return android.os.Build.VERSION.SDK_INT>=28?p.getLongVersionCode():p.versionCode;
 }
 PackageInfo installed() throws PackageManager.NameNotFoundException{
  return getPackageManager().getPackageInfo(getPackageName(),signatureFlags());
 }
 PackageInfo verifyUpdate(java.io.File file) throws Exception{
  PackageInfo old=installed();
  PackageInfo next=getPackageManager().getPackageArchiveInfo(file.getPath(),signatureFlags());
  if(next==null||!getPackageName().equals(next.packageName)||next.versionName==null||
     !next.versionName.matches("[0-9.]{1,32}")||signers(old)==null||signers(old).length!=1||
     !java.util.Arrays.equals(signers(old),signers(next)))throw new SecurityException();
  return version(next)>version(old)?next:null;
 }
 void updateState(String state,String name){
  if(localPage())view.evaluateJavascript("window.apkState&&window.apkState('"+state+"','"+name+"')",null);
 }
 void checkUpdate(){
  if(checking||installing)return;
  checking=true;
  int generation=++updateGeneration;
  if(candidate!=null){candidate.delete();candidate=null;}
  updateState("checking","");
  new Thread(()->{
   java.io.File file=null;
   try{
    file=java.io.File.createTempFile("update-",".apk",getCacheDir());
    java.net.HttpURLConnection c=(java.net.HttpURLConnection)new java.net.URL(HOME+"Codex.apk").openConnection(java.net.Proxy.NO_PROXY);
    c.setConnectTimeout(4000);c.setReadTimeout(8000);c.setInstanceFollowRedirects(false);c.setUseCaches(false);
    try{
     if(c.getResponseCode()!=200)throw new java.io.IOException();
     try(java.io.InputStream in=c.getInputStream();java.io.FileOutputStream out=new java.io.FileOutputStream(file)){
      byte[] buf=new byte[16384];int total=0;
      for(int n;(n=in.read(buf))!=-1;){
       if((total+=n)>16*1024*1024)throw new java.io.IOException();
       out.write(buf,0,n);
      }
     }
    }finally{c.disconnect();}
    PackageInfo newer=verifyUpdate(file);
    java.io.File ready=file;
    runOnUiThread(()->{
     if(generation!=updateGeneration||!localPage()){ready.delete();return;}
     checking=false;
     if(newer==null){ready.delete();updateState("current","");}
     else{candidate=ready;updateState("available",newer.versionName);}
    });
   }catch(Exception e){
    if(file!=null)file.delete();
    runOnUiThread(()->{
     if(generation==updateGeneration){checking=false;updateState(e instanceof SecurityException?"invalid":"error","");}
    });
   }
  },"LocalUpdateCheck").start();
 }
 void installUpdate(){
  if(!localPage()||candidate==null||installing||checking)return;
  if(!getPackageManager().canRequestPackageInstalls()){
   updateState("permission","");
   try{startActivityForResult(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
      Uri.parse("package:"+getPackageName())),4);}
   catch(RuntimeException e){updateState("error","");}
   return;
  }
  installing=true;
  java.io.File file=candidate;
  updateState("starting","");
  new Thread(()->{
   PackageInstaller pi=getPackageManager().getPackageInstaller();
   int sessionId=-1;
   try{
    if(verifyUpdate(file)==null)throw new SecurityException();
    PackageInstaller.SessionParams p=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
    p.setAppPackageName(getPackageName());
    if(android.os.Build.VERSION.SDK_INT>=31)p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
    sessionId=pi.createSession(p);
    try(PackageInstaller.Session session=pi.openSession(sessionId)){
     try(java.io.InputStream in=new java.io.FileInputStream(file);
         java.io.OutputStream out=session.openWrite("base.apk",0,file.length())){
      byte[] buf=new byte[16384];
      for(int n;(n=in.read(buf))!=-1;)out.write(buf,0,n);
      session.fsync(out);
     }
     Intent result=new Intent(this,UpdateResult.class);
     int flags=android.os.Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0;
     session.commit(PendingIntent.getBroadcast(this,sessionId,result,flags).getIntentSender());
    }
    runOnUiThread(()->{installing=false;candidate=null;updateState("submitted","");});
   }catch(Exception e){
    if(sessionId>=0)try{pi.abandonSession(sessionId);}catch(RuntimeException ignored){}
    runOnUiThread(()->{installing=false;candidate=null;updateState("error","");});
   }finally{file.delete();}
  },"LocalUpdateInstall").start();
 }
 public static class UpdateResult extends android.content.BroadcastReceiver {
  @Override public void onReceive(android.content.Context context,Intent result){
   int status=result.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
   if(status==PackageInstaller.STATUS_PENDING_USER_ACTION){
    Intent confirm=result.getParcelableExtra(Intent.EXTRA_INTENT);
    if(confirm!=null)try{context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));return;}
    catch(RuntimeException ignored){}
   }
   if(status!=PackageInstaller.STATUS_SUCCESS)
    Toast.makeText(context,status==PackageInstaller.STATUS_FAILURE_ABORTED?"已取消更新":"未能更新，请检查安装权限和可用空间",Toast.LENGTH_LONG).show();
  }
 }
 // Project import can delete only the one document selected by this page via SAF.
 private static final String IMPORT_FINISH="finish-import:";
 private static final int IMPORT_MAX_BYTES=10000000;
 private static final long IMPORT_LEASE_MS=120000;
 private enum ImportResult { deleted, kept, unknown }
 private static class ImportSelection {
  final Uri uri;
  final long deadline=SystemClock.elapsedRealtime()+IMPORT_LEASE_MS;
  boolean dispatched; // guarded by this selection's monitor
  ImportSelection(Uri uri){this.uri=uri;}
  boolean fresh(){return SystemClock.elapsedRealtime()<deadline;}
 }
 private ImportSelection selectedImport;
 private volatile ImportSelection activeImport;
 private AlertDialog importDialog;
 private boolean importBusy,resumed;
 private long importPage;
 private final Runnable expireSelection=()->{
  ImportSelection selection=activeImport;
  if(selection==null){selectedImport=null;return;}
  ImportResult result=cancelImport(selection);
  clearImport();
  importResult(result);
 };
 private void clearImport(){
  view.removeCallbacks(expireSelection);
  selectedImport=null;
  ImportSelection selection=activeImport;
  if(selection!=null)cancelImport(selection);
  if(importDialog!=null){importDialog.dismiss();importDialog=null;}
 }
 private ImportResult cancelImport(ImportSelection selection){
  synchronized(selection){
   activeImport=null;
   return selection.dispatched?ImportResult.unknown:ImportResult.kept;
  }
 }
 private boolean dispatchImport(ImportSelection selection){
  synchronized(selection){
   if(activeImport!=selection||!selection.fresh()||selection.dispatched)return false;
   return selection.dispatched=true;
  }
 }
 private void importResult(ImportResult result){
  if(resumed&&localPage())view.evaluateJavascript("if(location.href==='"+HOME+"'&&window.__projectImportPage==='"+importPage+"')window.projectImportResult&&window.projectImportResult('"+result+"')",null);
 }
 private static boolean projectImportPicker(WebChromeClient.FileChooserParams p,String[] types){
  return p.getMode()==WebChromeClient.FileChooserParams.MODE_OPEN&&!p.isCaptureEnabled()
    &&(types==null||types.length==0||(types.length==1&&("".equals(types[0])||"*/*".equals(types[0]))));
 }
 private static Uri singleImportUri(Intent data){
  if(data==null)return null;
  Uri uri=data.getData();
  ClipData clip=data.getClipData();
  if(clip!=null){
   if(clip.getItemCount()!=1)return null;
   Uri item=clip.getItemAt(0).getUri();
   if(uri!=null&&!uri.equals(item))return null;
   uri=item;
  }
  return uri!=null&&"content".equals(uri.getScheme())?uri:null;
 }
 private static String importSource(Uri uri){
  // Only known local DocumentsProviders. Other SAF providers remain copy-only.
  if("com.android.externalstorage.documents".equals(uri.getAuthority()))return "设备存储（含外接存储）";
  if("com.android.providers.downloads.documents".equals(uri.getAuthority()))return "下载内容";
  if("com.android.providers.media.documents".equals(uri.getAuthority()))return "设备媒体";
  return null;
 }
 private static class ImportDocument {
  final String name,mime;
  final long size,modified;
  ImportDocument(String name,String mime,long size,long modified){
   this.name=name;this.mime=mime;this.size=size;this.modified=modified;
  }
  boolean same(ImportDocument other){
   return name.equals(other.name)&&mime.equals(other.mime)&&size==other.size&&modified==other.modified;
  }
 }
 private ImportDocument inspectImport(Uri uri) throws IOException {
  if(importSource(uri)==null||!DocumentsContract.isDocumentUri(this,uri))throw new IOException();
  ProviderInfo provider=getPackageManager().resolveContentProvider(uri.getAuthority(),0);
  if(provider==null||provider.applicationInfo==null||(provider.applicationInfo.flags&
     (ApplicationInfo.FLAG_SYSTEM|ApplicationInfo.FLAG_UPDATED_SYSTEM_APP))==0)throw new IOException();
  String id=DocumentsContract.getDocumentId(uri);
  if(id.isEmpty()||!uri.equals(DocumentsContract.buildDocumentUri(uri.getAuthority(),id)))throw new IOException();
  int grants=Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
  if(checkUriPermission(uri,android.os.Process.myPid(),android.os.Process.myUid(),grants)
     !=PackageManager.PERMISSION_GRANTED)throw new IOException();
  String[] columns={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_MIME_TYPE,
    Document.COLUMN_FLAGS,Document.COLUMN_SIZE,Document.COLUMN_LAST_MODIFIED};
  try(Cursor c=getContentResolver().query(uri,columns,null,null,null)){
   if(c==null||!c.moveToFirst()||!id.equals(c.getString(0)))throw new IOException();
   String name=c.getString(1),mime=c.getString(2);
   int flags=c.getInt(3);
   long size=c.isNull(4)?-1:c.getLong(4),modified=c.isNull(5)?-1:c.getLong(5);
   if(name==null||name.trim().isEmpty()||name.length()>1024||name.matches("(?s).*[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}].*")
      ||mime==null||mime.isEmpty()||Document.MIME_TYPE_DIR.equals(mime)
      ||(flags&(Document.FLAG_VIRTUAL_DOCUMENT|Document.FLAG_PARTIAL))!=0
      ||(flags&Document.FLAG_SUPPORTS_DELETE)==0||size>IMPORT_MAX_BYTES||c.moveToNext())throw new IOException();
   return new ImportDocument(name,mime,size,modified);
  }
 }
 private static long hashImport(InputStream in,MessageDigest digest) throws IOException {
  if(in==null)throw new IOException();
  byte[] buf=new byte[16384];
  int total=0;
  for(int n;(n=in.read(buf,0,Math.min(buf.length,IMPORT_MAX_BYTES-total+1)))!=-1;){
   if(n<=0||(total+=n)>IMPORT_MAX_BYTES)throw new IOException();
   digest.update(buf,0,n);
  }
  return total;
 }
 private ImportDocument verifyImport(ImportSelection selection,String sha) throws Exception {
  if(activeImport!=selection||!selection.fresh())throw new IOException();
  Uri uri=selection.uri;
  ImportDocument doc=inspectImport(uri);
  MessageDigest digest=MessageDigest.getInstance("SHA-256");
  long size;
  try(InputStream in=getContentResolver().openInputStream(uri)){size=hashImport(in,digest);}
  byte[] actual=digest.digest();
  StringBuilder hex=new StringBuilder(64);
  for(byte b:actual)hex.append(Character.forDigit((b>>>4)&15,16)).append(Character.forDigit(b&15,16));
  if((doc.size>=0&&size!=doc.size)||!sha.contentEquals(hex)||!doc.same(inspectImport(uri)))throw new IOException();
  return doc;
 }
 private void completeImport(ImportSelection selection,ImportResult result){
  if(activeImport!=selection)return;
  clearImport();
  importResult(result);
 }
 private void finishImport(String sha){
  if(!sha.matches("[0-9a-f]{64}")||activeImport!=null)return;
  ImportSelection selection=selectedImport;
  selectedImport=null;
  if(!resumed||selection==null||!selection.fresh()||importBusy){importResult(ImportResult.kept);return;}
  activeImport=selection;
  importBusy=true;
  new Thread(()->{
   ImportDocument doc;
   try{doc=verifyImport(selection,sha);}catch(Exception e){doc=null;}
   ImportDocument verified=doc;
   runOnUiThread(()->{
    importBusy=false;
    if(activeImport!=selection)return;
    if(verified==null||!selection.fresh()||!resumed||!localPage())completeImport(selection,ImportResult.kept);
    else confirmImport(selection,sha,verified);
   });
  },"ProjectImportCheck").start();
 }
 private void confirmImport(ImportSelection selection,String sha,ImportDocument doc){
  Uri uri=selection.uri;
  try{
   importDialog=new AlertDialog.Builder(this).setTitle("永久删除手机原件？")
    .setMessage("文件名："+doc.name+"\n来源："+importSource(uri)+"（"+uri.getAuthority()+"）\n\n此操作只删除手机原件，无法撤销。")
    .setNegativeButton("保留原件",(d,i)->completeImport(selection,ImportResult.kept))
    .setOnCancelListener(d->completeImport(selection,ImportResult.kept))
    .setPositiveButton("永久删除",(d,i)->deleteImport(selection,sha,doc)).show();
  }catch(RuntimeException e){completeImport(selection,ImportResult.kept);}
 }
 private void deleteImport(ImportSelection selection,String sha,ImportDocument confirmed){
  if(activeImport!=selection||importBusy)return;
  importDialog=null;
  if(!resumed||!localPage()||!selection.fresh()){completeImport(selection,ImportResult.kept);return;}
  importBusy=true;
  new Thread(()->{
   ImportResult result=ImportResult.kept;
   try{
    if(confirmed.same(verifyImport(selection,sha))&&dispatchImport(selection)){
     // SAF has no atomic compare-and-delete. Check immediately before dispatch;
     // after dispatch the provider may have acted even if its response is lost.
     result=ImportResult.unknown;
     if(DocumentsContract.deleteDocument(getContentResolver(),selection.uri))result=ImportResult.deleted;
    }
   }catch(Exception ignored){}
   ImportResult outcome=result;
   runOnUiThread(()->{importBusy=false;completeImport(selection,outcome);});
  },"ProjectImportDelete").start();
 }
 private void cancelFilePick(){
  FilePick pick=filePick;filePick=null;
  if(pick!=null)pick.callback.onReceiveValue(null);
 }
 // Termux uses its absolute home path as the DocumentsProvider root ID.
 // Only launch the system file manager. No tree grant, URI from JS or third-party fallback.
 private void openTermuxFiles(){
  try{
   PackageManager pm=getPackageManager();
   ProviderInfo provider=pm.resolveContentProvider("com.termux.documents",0);
   if(provider!=null&&"com.termux".equals(provider.packageName)&&provider.enabled){
    String home="/data/data/com.termux/files/home";
    Uri root=DocumentsContract.buildRootUri(provider.authority,home);
    Intent browse=new Intent(Intent.ACTION_VIEW).setDataAndType(root,DocumentsContract.Root.MIME_TYPE_ITEM);
    for(ResolveInfo match:pm.queryIntentActivities(browse,PackageManager.MATCH_SYSTEM_ONLY|PackageManager.MATCH_DEFAULT_ONLY)){
     ActivityInfo a=match.activityInfo;
     if(a==null||!a.exported||pm.checkPermission("android.permission.MANAGE_DOCUMENTS",a.packageName)!=PackageManager.PERMISSION_GRANTED)continue;
     try{
      startActivity(browse.setComponent(new ComponentName(a.packageName,a.name)));
      return;
     }catch(RuntimeException ignored){}
    }
   }
  }catch(RuntimeException ignored){}
  Toast.makeText(this,"系统文件管理器无法打开 Termux，请在应用内长按管理。",Toast.LENGTH_LONG).show();
 }
 void disconnectRecorder(){
  clearImport();
  ++updateGeneration;
  checking=false;
  if(candidate!=null&&!installing){candidate.delete();candidate=null;}
  lastTop=-1;
  active=waiting=null;
  if(recorder!=null){recorder.close();recorder=null;}
  cancelFilePick();
 }
 void connectRecorder(){
  disconnectRecorder();
  WebMessagePort[] ports=view.createWebMessageChannel();
  recorder=ports[0];
  recorder.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
   @Override public void onMessage(WebMessagePort port,WebMessage message){
    if(port!=recorder||!localPage())return;
    String cmd=message.getData();
    if(cmd!=null&&cmd.startsWith(IMPORT_FINISH)){
     if(cmd.length()==IMPORT_FINISH.length()+64)finishImport(cmd.substring(IMPORT_FINISH.length()));
     return;
    }
    if("open-termux-files".equals(cmd)){if(resumed&&view.isShown())openTermuxFiles();return;}
    if("check-update".equals(cmd)){checkUpdate();return;}
    if("theme:light".equals(cmd)||"theme:dark".equals(cmd)){
     statusTheme("theme:light".equals(cmd));
     return;
    }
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
  view.evaluateJavascript("window.__projectImportPage='"+(++importPage)+"'",null);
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
 @Override protected void onResume(){super.onResume();resumed=true;}
 @Override protected void onPause(){
  ImportSelection selection=activeImport;
  if(selection!=null){
   ImportResult outcome=cancelImport(selection);
   importResult(outcome);
  }
  resumed=false;
  clearImport();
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
  viewport=new FrameLayout(this);
  viewport.addView(view,new FrameLayout.LayoutParams(-1,-1));
  viewport.setOnApplyWindowInsetsListener(this::applyInsets);
  setContentView(viewport);
  WebSettings s=view.getSettings();
  s.setJavaScriptEnabled(true);
  s.setDomStorageEnabled(true);
  s.setAllowFileAccess(false);
  s.setAllowContentAccess(false);
  s.setUserAgentString(s.getUserAgentString()+" CodexDesk/1 WebTabs/1 Voice/1 NativeMic/1 StatusBar/1 ChatFiles/1 ProjectImport/1 SystemFiles/1");
  try{s.setUserAgentString(s.getUserAgentString()+" AppUpdate/1 AppVersion/"+installed().versionName);}
  catch(PackageManager.NameNotFoundException ignored){}
  view.setWebViewClient(new WebViewClient(){
   @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){disconnectRecorder();}
   @Override public void doUpdateVisitedHistory(WebView v,String url,boolean reload){
    if(!HOME.equals(url)){clearImport();cancelFilePick();}
   }
   @Override public void onPageFinished(WebView v,String url){
    if(HOME.equals(url)&&HOME.equals(v.getUrl())&&recorder==null)connectRecorder();
   }
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
    Uri url=req.getUrl();
    if(!req.isForMainFrame())return true;
    if(HOME.equals(url.toString()))return false;
    if((HOME+"update-app").equals(url.toString())){
     if(req.hasGesture()&&!req.isRedirect()&&localPage())installUpdate();
     return true;
    }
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
    if(v!=view||!HOME.equals(v.getUrl())||filePick!=null||nextPickCode>0xffff){cb.onReceiveValue(null);return true;}
    ImportSelection selection=activeImport;
    if(selection!=null)importResult(cancelImport(selection));
    clearImport();
    String[] types=p.getAcceptTypes();
    boolean images=types!=null&&types.length==1&&"image/*".equals(types[0]);
    Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
      .setType(images?"image/*":"*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,p.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
    try{
     WebMessagePort importPort=null;
     if(projectImportPicker(p,types)&&localPage()){
      // A third-party activity must not be able to substitute the deletion target.
      ResolveInfo picker=getPackageManager().resolveActivity(pick,PackageManager.MATCH_SYSTEM_ONLY|PackageManager.MATCH_DEFAULT_ONLY);
      if(picker!=null&&picker.activityInfo!=null&&picker.activityInfo.applicationInfo!=null
         &&(picker.activityInfo.applicationInfo.flags&(ApplicationInfo.FLAG_SYSTEM|ApplicationInfo.FLAG_UPDATED_SYSTEM_APP))!=0
         &&!"android".equals(picker.activityInfo.packageName)){
       pick.setComponent(new ComponentName(picker.activityInfo.packageName,picker.activityInfo.name));
       importPort=recorder;
      }
     }
     FilePick request=new FilePick(nextPickCode++,cb,importPort);
     filePick=request;
     startActivityForResult(pick,request.code);
    }catch(RuntimeException e){filePick=null;cb.onReceiveValue(null);}
    return true;
   }
  });
  view.loadUrl(HOME);
 }
 protected void onActivityResult(int r,int c,Intent data){
  super.onActivityResult(r,c,data);
  if(r==4){
   if(getPackageManager().canRequestPackageInstalls())installUpdate();
   else updateState("denied","");
   return;
  }
  FilePick pick=filePick;
  if(pick==null||r!=pick.code)return;
  filePick=null;
  Uri[] items=null;
  if(c==RESULT_OK&&data!=null&&HOME.equals(view.getUrl()))try{
   if(pick.importPort!=null){
    Uri uri=singleImportUri(data);
    if(uri!=null&&pick.importPort==recorder&&localPage()){
     items=new Uri[]{uri};
     // Do not retain a deletion candidate if the picker did not grant write access.
     if(importSource(uri)!=null&&DocumentsContract.isDocumentUri(this,uri)
        &&(data.getFlags()&Intent.FLAG_GRANT_WRITE_URI_PERMISSION)!=0){
      selectedImport=new ImportSelection(uri);
      view.postDelayed(expireSelection,IMPORT_LEASE_MS);
     }
    }
   }else{
    items=WebChromeClient.FileChooserParams.parseResult(c,data);
    ClipData clip=data.getClipData();
    if(clip!=null){
     // Let the composer reject an oversized selection instead of silently dropping files.
     items=new Uri[Math.min(6,clip.getItemCount())];
     for(int i=0;i<items.length;i++)items[i]=clip.getItemAt(i).getUri();
    }
    if(items!=null)for(Uri uri:items)if(uri==null||!"content".equals(uri.getScheme())){items=null;break;}
   }
  }catch(RuntimeException e){clearImport();items=null;}
  pick.callback.onReceiveValue(items);
 }
 public void onBackPressed(){
  view.evaluateJavascript("(function(){const a=document.querySelectorAll('dialog[open]');if(!a.length)return false;a[a.length-1].close();return true})()",x->{if(!"true".equals(x))moveTaskToBack(true);});
 }
}
