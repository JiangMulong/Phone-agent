#!/data/data/com.termux/files/usr/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p .voice
cd .voice
work=$(mktemp -d ./setup.XXXXXXXX)
trap 'find "$work" -depth -delete' EXIT
if [ "${1:-}" != "--vosk" ]; then
  mkdir "$work/sense"
  download(){
    if [ -n "${VOICE_CACHE:-}" ] && [ -f "$VOICE_CACHE/$1" ]; then
      cp "$VOICE_CACHE/$1" "$work/$1"
    else
      curl -fsSL --retry 2 --max-time 420 "$2" -o "$work/$1"
    fi
    echo "$3  $work/$1" | sha256sum -c -
  }
  base=https://github.com/k2-fsa/sherpa-onnx/releases/download
  model=sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17
  download model.tar.bz2 "$base/asr-models/$model.tar.bz2" 7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e
  download libs.tar.bz2 "$base/v1.12.23/sherpa-onnx-v1.12.23-android.tar.bz2" 74ed3079808f6fda2fe035bf52e22f90c7ff5fc2e7c3dbf4eecd7c9e4df2c07b
  download c-api.h https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v1.12.23/sherpa-onnx/c-api/c-api.h e89d4b3c3b1c580bccea132654b077aca939d5301f6fefb7c003eaa47dba618e
  tar -xjf "$work/model.tar.bz2" -C "$work/sense" --strip-components=1 "$model/model.int8.onnx" "$model/tokens.txt" "$model/LICENSE" "$model/test_wavs/zh.wav"
  tar -xjf "$work/libs.tar.bz2" -C "$work/sense" --strip-components=3 ./jniLibs/arm64-v8a/libonnxruntime.so ./jniLibs/arm64-v8a/libsherpa-onnx-c-api.so
  clang -O2 -Wall -I"$work" ../voice-sense.c -L"$work/sense" -lsherpa-onnx-c-api -lonnxruntime -Wl,-rpath,'$ORIGIN' -o "$work/sense/recognize"
  python3 -I ../test-sense.py "$work/sense"
  mv "$work/sense" "$work-installed"
  ln -s "$(basename "$work-installed")" "$work/current"
  mv -Tf "$work/current" sense
  echo "SenseVoice 已启用"
  exit 0
fi
curl -fsSL --retry 2 --max-time 180 https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip -o "$work/model.zip"
curl -fsSL --retry 2 --max-time 150 https://repo.maven.apache.org/maven2/com/alphacephei/vosk-android/0.3.47/vosk-android-0.3.47.aar -o "$work/library.aar"
echo "3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba  $work/model.zip" | sha256sum -c -
echo "e3b82bb877753569f5e5f007807e4bc6165c34ba04e772d1df93552af0d27ffa  $work/library.aar" | sha256sum -c -
unzip -jo "$work/library.aar" 'jni/arm64-v8a/libvosk.so' -d "$work"
unzip -qo "$work/model.zip" -d "$work"
mv "$work/libvosk.so" .
if ! test -d vosk-model-small-cn-0.22;then mv "$work/vosk-model-small-cn-0.22" .;fi
python3 -c "import ctypes;ctypes.CDLL('./libvosk.so');print('语音库已加载')"
