const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const src=fs.readFileSync('android/Main.java','utf8')
const verify=src.slice(src.indexOf(' static int signatureFlags()'),src.indexOf(' void updateState('))
assert(src.includes('if(req.hasGesture()&&!req.isRedirect()&&localPage())installUpdate()'))
assert(src.includes('setInstanceFollowRedirects(false)'))
assert(src.includes('if(verifyUpdate(file)==null)throw new SecurityException()'))
assert(fs.readFileSync('android/AndroidManifest.xml','utf8').includes('android:name=".Main$UpdateResult" android:exported="false"'))
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'app-update-'))
try{
 fs.writeFileSync(path.join(dir,'UpdateTest.java'),`
class UpdateTest {
 static class android {static class os {static class Build {static class VERSION {static int SDK_INT;}}}}
 static class Signature {}
 static Signature current=new Signature();
 static class PackageInfo {
  String versionName="1.9",packageName="test";
  int versionCode=10;
  long getLongVersionCode(){return versionCode;}
  Signature[] signatures={current};
  PackageInfo signingInfo=this;
  Signature[] getApkContentsSigners(){return signatures;}
 }
 static class PackageManager {
  static final int GET_SIGNATURES=1,GET_SIGNING_CERTIFICATES=2;
  static class NameNotFoundException extends Exception {}
  PackageInfo next=new PackageInfo();
  PackageInfo getPackageInfo(String name,int flags){return new PackageInfo();}
  PackageInfo getPackageArchiveInfo(String path,int flags){return next;}
 }
 PackageManager pm=new PackageManager();
 PackageManager getPackageManager(){return pm;}
 String getPackageName(){return "test";}
 ${verify}
 java.io.File file=new java.io.File("fixture.apk");
 void reject() throws Exception {
  try{verifyUpdate(file);throw new AssertionError();}catch(SecurityException expected){}
 }
 void run() throws Exception {
  assert verifyUpdate(file)==null;
  pm.next.versionCode=9;assert verifyUpdate(file)==null;
  pm.next.versionCode=11;assert verifyUpdate(file)==pm.next;
  pm.next.packageName="other";reject();
  pm.next.packageName="test";pm.next.signatures[0]=new Signature();reject();
  pm.next.signatures=null;reject();
  pm.next=null;reject();
 }
 public static void main(String[] args)throws Exception{
  for(int sdk:new int[]{26,28,33,35}){
   android.os.Build.VERSION.SDK_INT=sdk;new UpdateTest().run();
  }
 }
}`)
 execFileSync('javac',['-d',dir,path.join(dir,'UpdateTest.java')])
 execFileSync('java',['-ea','-cp',dir,'UpdateTest'])
}finally{fs.rmSync(dir,{recursive:true,force:true})}
console.log('更新包模拟通过，仅同包名、同签名、更高版本可更新')
