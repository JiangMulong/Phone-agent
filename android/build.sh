set -eu
umask 077
aapt package -f -M AndroidManifest.xml -S res -I android.jar -F unsigned.apk
javac --release 8 -classpath android.jar -d classes Main.java
d8 --min-api 26 --lib android.jar --output . classes/local/termux/codexdesk/*.class
zip -q -0 unsigned.apk classes.dex
if ! test -f signing.p12;then
 node -p 'require("crypto").randomBytes(32).toString("hex")' >.pass
 keytool -genkeypair -keystore signing.p12 -storepass:file .pass -alias codexdesk -keyalg RSA -keysize 3072 -validity 9125 -dname "CN=Local Codex Desk"
fi
apksigner sign --ks signing.p12 --ks-pass file:.pass --out Codex.apk unsigned.apk
apksigner verify --verbose Codex.apk
aapt dump badging Codex.apk |head -12
cp Codex.apk ../install/Codex.apk
