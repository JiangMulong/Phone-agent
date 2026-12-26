const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const src=fs.readFileSync(path.join(__dirname,'android/Main.java'),'utf8')
const manifest=fs.readFileSync(path.join(__dirname,'android/AndroidManifest.xml'),'utf8')
assert.match(manifest,/android:versionCode="14" android:versionName="1\.10\.2"/)
assert.match(src,/"open-termux-files"\.equals\(cmd\).*openTermuxFiles\(\)/)
assert.match(src,/DocumentsContract\.buildRootUri[\s\S]*?Root\.MIME_TYPE_ITEM[\s\S]*?MATCH_SYSTEM_ONLY[\s\S]*?MANAGE_DOCUMENTS/)
assert.deepEqual([...manifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map(m=>m[1]),[
 'android.permission.INTERNET','android.permission.RECORD_AUDIO','android.permission.REQUEST_INSTALL_PACKAGES'
])
assert.match(src,/ChatFiles\/1 ProjectImport\/1/)
assert.match(src,/port!=recorder\|\|!localPage\(\)\)return;[\s\S]+?finishImport\(cmd\.substring\(IMPORT_FINISH\.length\(\)\)\)/)
assert.match(src,/new Intent\(Intent\.ACTION_OPEN_DOCUMENT\)\.addCategory\(Intent\.CATEGORY_OPENABLE\)[\s\S]+?EXTRA_ALLOW_MULTIPLE,p\.getMode\(\)==FileChooserParams\.MODE_OPEN_MULTIPLE/)
assert.match(src,/if\(pick==null\|\|r!=pick\.code\)return;[\s\S]+?pick\.importPort==recorder&&localPage\(\)/)
const projectImport=src.slice(src.indexOf(' private static final String IMPORT_FINISH'),src.indexOf(' private void cancelFilePick()'))
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'project-import-'))
try{
 const test=path.join(dir,'ProjectImportTest.java')
 // Execute the actual native verification and confirmation flow against simulated SAF and UI callbacks.
 fs.writeFileSync(test,String.raw`
import java.io.*;
import java.security.*;
import java.util.*;
class ProjectImportTest {
 static final String HOME="http://127.0.0.1:8787/";
 static final String SHA="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
 static final String STORAGE="com.android.externalstorage.documents";
 static class SystemClock {static long now;static long elapsedRealtime(){return now;}}
 static class android {static class os {static class Process {static int myPid(){return 1;}static int myUid(){return 1;}}}}
 static class Uri {
  final String scheme,authority,route;
  Uri(String scheme,String authority,String route){this.scheme=scheme;this.authority=authority;this.route=route;}
  String getScheme(){return scheme;}
  String getAuthority(){return authority;}
  public boolean equals(Object other){
   if(!(other instanceof Uri))return false;
   Uri u=(Uri)other;return scheme.equals(u.scheme)&&authority.equals(u.authority)&&route.equals(u.route);
  }
 }
 static class Intent {
  static final int FLAG_GRANT_READ_URI_PERMISSION=1,FLAG_GRANT_WRITE_URI_PERMISSION=2;
  Uri uri;ClipData clip;
  Uri getData(){return uri;} ClipData getClipData(){return clip;}
 }
 static class ClipData {
  final Uri[] items;
  ClipData(Uri... items){this.items=items;}
  int getItemCount(){return items.length;}
  Item getItemAt(int i){return ()->items[i];}
  interface Item {Uri getUri();}
 }
 static class WebChromeClient {static class FileChooserParams {
  static final int MODE_OPEN=0,MODE_OPEN_MULTIPLE=1;
  int mode;boolean capture;
  int getMode(){return mode;} boolean isCaptureEnabled(){return capture;}
 }}
 static class PackageManager {
  static final int PERMISSION_GRANTED=0;
  ProviderInfo provider=new ProviderInfo();
  ProviderInfo resolveContentProvider(String authority,int flags){return provider;}
 }
 static class ApplicationInfo {static final int FLAG_SYSTEM=1,FLAG_UPDATED_SYSTEM_APP=2;int flags=FLAG_SYSTEM;}
 static class ProviderInfo {ApplicationInfo applicationInfo=new ApplicationInfo();}
 static class Document {
  static final String COLUMN_DOCUMENT_ID="id",COLUMN_DISPLAY_NAME="name",COLUMN_MIME_TYPE="mime",COLUMN_FLAGS="flags",COLUMN_SIZE="size",COLUMN_LAST_MODIFIED="modified",MIME_TYPE_DIR="directory";
  static final int FLAG_SUPPORTS_DELETE=4,FLAG_VIRTUAL_DOCUMENT=512,FLAG_PARTIAL=8192;
 }
 static class DocumentsContract {
  static boolean isDocumentUri(ProjectImportTest a,Uri u){return "content".equals(u.scheme)&&u.route.contains("document/");}
  static String getDocumentId(Uri u){return u.route.substring(u.route.indexOf("document/")+9);}
  static Uri buildDocumentUri(String authority,String id){return new Uri("content",authority,"document/"+id);}
  static boolean deleteDocument(Resolver r,Uri u)throws IOException {
   assert u.equals(r.uri);r.deletes++;
   if(r.throwOnDelete)throw new IOException();
   return !r.declineDelete;
  }
 }
 static class Resolver {
  final Uri uri=DocumentsContract.buildDocumentUri(STORAGE,"primary:Download/test.txt");
  String mime="text/plain",name="test.txt";
  int flags=Document.FLAG_SUPPORTS_DELETE,deletes,opens;
  Long size=3L;
  byte[] bytes={97,98,99};
  boolean throwOnDelete,declineDelete,brokenStream;
  Cursor query(Uri u,String[] columns,Object a,Object b,Object c){assert u.equals(uri);return new Cursor(this);}
  InputStream openInputStream(Uri u)throws IOException {
   assert u.equals(uri);opens++;
   if(brokenStream)throw new IOException();
   return new ByteArrayInputStream(bytes);
  }
 }
 static class Cursor implements AutoCloseable {
  final Resolver r;
  Cursor(Resolver r){this.r=r;}
  boolean moveToFirst(){return true;} boolean moveToNext(){return false;}
  String getString(int i){return i==0?DocumentsContract.getDocumentId(r.uri):i==1?r.name:r.mime;}
  int getInt(int i){return r.flags;}
  boolean isNull(int i){return i==4&&r.size==null;}
  long getLong(int i){return i==4?r.size:10;}
  public void close(){}
 }
 static class AlertDialog {
  interface Click {void run(AlertDialog dialog,int index);}
  interface Cancel {void run(AlertDialog dialog);}
  String title,message;Click positive,negative;Cancel cancel;
  void dismiss(){}
  static class Builder {
   final AlertDialog dialog=new AlertDialog();
   Builder(ProjectImportTest a){}
   Builder setTitle(String title){dialog.title=title;return this;}
   Builder setMessage(String message){dialog.message=message;return this;}
   Builder setNegativeButton(String text,Click click){dialog.negative=click;return this;}
   Builder setPositiveButton(String text,Click click){dialog.positive=click;return this;}
   Builder setOnCancelListener(Cancel cancel){dialog.cancel=cancel;return this;}
   AlertDialog show(){return dialog;}
  }
 }
 final Resolver resolver=new Resolver();
 final PackageManager pm=new PackageManager();
 Resolver getContentResolver(){return resolver;}
 PackageManager getPackageManager(){return pm;}
 int grants=3;
 int checkUriPermission(Uri u,int pid,int uid,int flags){return (grants&flags)==flags?0:-1;}
 final ArrayDeque<Runnable> ui=new ArrayDeque<>();
 static final ArrayDeque<Runnable> workers=new ArrayDeque<>();
 static class Thread {
  final Runnable runnable;
  Thread(Runnable r,String name){runnable=r;}
  void start(){workers.add(runnable);}
 }
 void runOnUiThread(Runnable callback){ui.add(callback);}
 void flush(){workers.remove().run();ui.remove().run();}
 static class View {
  final List<String> results=new ArrayList<>();
  void removeCallbacks(Runnable callback){}
  void evaluateJavascript(String script,Object callback){
   assert script.contains("window.projectImportResult&&window.projectImportResult('");
   results.add(script.substring(script.lastIndexOf("('")+2,script.length()-2));
  }
 }
 final View view=new View();
 boolean localPage(){return true;}
 ${projectImport}
 void expect(ImportResult result,int deletes){
  assert resolver.deletes==deletes;
  assert view.results.get(view.results.size()-1).equals(result.name()):view.results;
 }
 void select(Uri uri){resumed=true;selectedImport=new ImportSelection(uri);}
 void prompt(){select(resolver.uri);finishImport(SHA);flush();assert importDialog!=null;}
 void accept(){AlertDialog d=importDialog;d.positive.run(d,0);}
 static void picking(){
  WebChromeClient.FileChooserParams p=new WebChromeClient.FileChooserParams();
  assert projectImportPicker(p,new String[0])&&projectImportPicker(p,new String[]{""});
  assert !projectImportPicker(p,new String[]{"image/*"})&&projectImportPicker(p,new String[]{"*/*"});
  p.capture=true;assert !projectImportPicker(p,new String[0]);
  p.capture=false;p.mode=p.MODE_OPEN_MULTIPLE;assert !projectImportPicker(p,new String[0]);
  Intent i=new Intent();Uri local=DocumentsContract.buildDocumentUri(STORAGE,"test");
  assert singleImportUri(i)==null;
  i.uri=local;assert singleImportUri(i)==local;
  i.clip=new ClipData(local);assert singleImportUri(i)==local;
  i.clip=new ClipData(local,local);assert singleImportUri(i)==null;
  i.clip=new ClipData(DocumentsContract.buildDocumentUri(STORAGE,"different"));assert singleImportUri(i)==null;
  i.uri=null;assert singleImportUri(i)==i.clip.getItemAt(0).getUri();
  i.clip=null;i.uri=new Uri("file",STORAGE,"document/test");assert singleImportUri(i)==null;
 }
 static void maxSize() throws Exception {
  byte[] input=new byte[10000001];
  MessageDigest d=MessageDigest.getInstance("SHA-256");
  assert hashImport(new ByteArrayInputStream(input,0,10000000),d)==10000000;
  try{hashImport(new ByteArrayInputStream(input),d);throw new AssertionError();}catch(IOException expected){}
  assert hashImport(new ByteArrayInputStream(new byte[0]),d)==0;
  try{hashImport(new InputStream(){public int read(){return 0;}public int read(byte[] b,int off,int len){return 0;}},d);throw new AssertionError();}
  catch(IOException expected){}
 }
 public static void main(String[] args)throws Exception {
  picking();maxSize();
  ProjectImportTest t=new ProjectImportTest();
  t.select(t.resolver.uri);t.finishImport(SHA.toUpperCase(Locale.ROOT));assert workers.isEmpty();
  t.finishImport(SHA);t.finishImport(SHA);t.flush();
  assert t.importDialog.message.contains(t.resolver.name)&&t.importDialog.message.contains(STORAGE)&&t.resolver.deletes==0;
  t.accept();t.finishImport(SHA);t.flush();t.expect(ImportResult.deleted,1);assert t.resolver.opens==2;
  t.finishImport(SHA);t.expect(ImportResult.kept,1);assert workers.isEmpty();
  t=new ProjectImportTest();t.prompt();t.importDialog.cancel.run(t.importDialog);t.expect(ImportResult.kept,0);
  t=new ProjectImportTest();t.prompt();t.resolver.bytes[0]=0;t.accept();t.flush();t.expect(ImportResult.kept,0);
  t=new ProjectImportTest();t.prompt();t.resolver.name="changed";t.accept();t.flush();t.expect(ImportResult.kept,0);
  t=new ProjectImportTest();t.prompt();t.resolver.throwOnDelete=true;t.accept();t.flush();t.expect(ImportResult.unknown,1);
  t=new ProjectImportTest();t.prompt();t.resolver.declineDelete=true;t.accept();t.flush();t.expect(ImportResult.unknown,1);
  t=new ProjectImportTest();t.prompt();t.accept();t.clearImport();t.flush();assert t.resolver.deletes==0&&t.view.results.isEmpty();
  t=new ProjectImportTest();t.select(t.resolver.uri);t.finishImport(SHA);workers.remove().run();t.clearImport();t.ui.remove().run();
  assert t.importDialog==null&&t.view.results.isEmpty();
  t=new ProjectImportTest();t.prompt();AlertDialog stale=t.importDialog;t.clearImport();t.prompt();stale.positive.run(stale,0);
  assert workers.isEmpty()&&t.resolver.deletes==0;
  t=new ProjectImportTest();t.prompt();SystemClock.now+=120000;t.expireSelection.run();t.expect(ImportResult.kept,0);assert t.importDialog==null;
  t=new ProjectImportTest();t.select(t.resolver.uri);SystemClock.now+=120000;t.finishImport(SHA);t.expect(ImportResult.kept,0);
  for(int reason=0;reason<12;reason++){
   t=new ProjectImportTest();Uri uri=t.resolver.uri;String digest=SHA;
   switch(reason){
    case 0:t.resolver.mime=Document.MIME_TYPE_DIR;break;
    case 1:t.resolver.flags|=Document.FLAG_VIRTUAL_DOCUMENT;break;
    case 2:t.resolver.flags|=Document.FLAG_PARTIAL;break;
    case 3:t.resolver.flags=0;break;
    case 4:t.grants=1;break;
    case 5:t.resolver.size=10000001L;break;
    case 6:uri=DocumentsContract.buildDocumentUri("cloud.example","test");break;
    case 7:uri=new Uri("content",STORAGE,"tree/test/document/test");break;
    case 8:t.pm.provider.applicationInfo.flags=0;break;
    case 9:digest=SHA.replace('a','b');break;
    case 10:t.resolver.brokenStream=true;break;
    case 11:uri=new Uri("content",STORAGE,"non-document");break;
   }
   t.select(uri);t.finishImport(digest);t.flush();t.expect(ImportResult.kept,0);assert t.importDialog==null;
  }
 }
}`)
 execFileSync('javac',['-encoding','UTF-8','--release','8','-classpath',path.join(__dirname,'android/android.jar'),'-d',dir,path.join(__dirname,'android/Main.java'),test],{stdio:'inherit'})
 execFileSync('java',['-ea','-cp',dir,'ProjectImportTest'],{stdio:'inherit'})
}finally{fs.rmSync(dir,{recursive:true,force:true})}
console.log('项目导入原件保护模拟通过：单选、授权、摘要、尺寸、原生确认、重验、过期、重放与删除结果')
