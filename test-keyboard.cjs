const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const src=fs.readFileSync('android/Main.java','utf8')
assert(src.includes('viewport.setOnApplyWindowInsetsListener(this::applyInsets)'))
assert(fs.readFileSync('android/AndroidManifest.xml','utf8').includes('android:windowSoftInputMode="adjustResize"'))
const method=src.slice(src.indexOf(' WindowInsets applyInsets('),src.indexOf(' // Updates have'))
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'keyboard-'))
try{
 // Run the production listener against synthetic platform events on the host JVM.
 fs.writeFileSync(path.join(dir,'KeyboardTest.java'),`
class KeyboardTest {
 static class android {
  static class os {static class Build {static class VERSION {static int SDK_INT;}}}
  static class graphics {static class Insets {int top,left,right,bottom;}}
 }
 static class WindowInsets extends android.graphics.Insets {
  static final WindowInsets CONSUMED=new WindowInsets();
  static class Type {static int systemBars(){return 1;} static int displayCutout(){return 2;} static int ime(){return 4;}}
  android.graphics.Insets getInsets(int mask){assert mask==7;return this;}
  int getSystemWindowInsetLeft(){return left;}
  int getSystemWindowInsetTop(){return top;}
  int getSystemWindowInsetRight(){return right;}
  int getSystemWindowInsetBottom(){return bottom;}
  WindowInsets consumeSystemWindowInsets(){return CONSUMED;}
 }
 class View {
  int bottom,updates;
  void setPadding(int l,int t,int r,int b){assert l==8&&t==0&&r==12;bottom=b;}
  void evaluateJavascript(String script,Object cb){updates++;assert script.contains("--system-top");}
 }
 View view=new View();
 int lastTop=-1;
 boolean localPage(){return true;}
 ${method}
 void run(){
  WindowInsets e=new WindowInsets();e.top=88;e.left=8;e.right=12;
  for(int bottom:new int[]{40,653,653,720,40,0}){
   e.bottom=bottom;
   assert applyInsets(view,e)==WindowInsets.CONSUMED;
   assert view.bottom==bottom&&lastTop==88&&view.updates==1;
  }
  e.top=0;
  applyInsets(view,e);
  assert lastTop==0&&view.updates==2;
 }
 public static void main(String[] args){
  for(int sdk:new int[]{26,29,30,33,35}){
   android.os.Build.VERSION.SDK_INT=sdk;
   new KeyboardTest().run();
  }
 }
}`)
 execFileSync('javac',['--release','8','-classpath','android/android.jar','-d',dir,'android/Main.java',path.join(dir,'KeyboardTest.java')])
 execFileSync('java',['-ea','-cp',dir,'KeyboardTest'])
}finally{fs.rmSync(dir,{recursive:true,force:true})}
console.log('安卓窗口回调模拟通过，覆盖键盘开合、高度改变、重复通知、侧边和顶部变化')
