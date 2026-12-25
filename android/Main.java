package local.termux.codexdesk;
import android.app.*;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
public class Main extends Activity {
 static final String HOME="http://127.0.0.1:8787/";
 WebView view;
 ValueCallback<Uri[]> files;
 boolean offline;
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
  s.setUserAgentString(s.getUserAgentString()+" CodexDesk/1");
  view.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){return !req.getUrl().toString().equals(HOME);}
   public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError err){
    if(!req.isForMainFrame()||offline||isFinishing())return;
    offline=true;
    new AlertDialog.Builder(Main.this).setTitle("本机服务未启动").setMessage("请在 Termux 中运行 sh ~/chrome-chat/start.sh 后重试。").setCancelable(false)
    .setPositiveButton("重试",(d,i)->{offline=false;view.loadUrl(HOME);}).setNegativeButton("退出",(d,i)->finish()).show();
   }
  });
  view.setWebChromeClient(new WebChromeClient(){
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
