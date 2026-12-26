"""Offline smoke test using the distributed Mandarin sample only."""
import array
import subprocess
import sys
import wave
from pathlib import Path

root = Path(sys.argv[1] if len(sys.argv) > 1 else '.voice/sense').resolve()
with wave.open(str(root / 'test_wavs/zh.wav')) as w:
    assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2)
    data = array.array('h', w.readframes(w.getnframes()))
clip = array.array('h', (data[i * 2 // 3] for i in range(len(data) * 3 // 2))).tobytes()

def decode(pcm):
    return subprocess.run(['./recognize'], cwd=root, input=pcm, stdout=subprocess.PIPE,
                          timeout=45, check=True).stdout.decode().strip()

assert not decode(bytes(48000))
assert '开放时间' in decode(clip)
print('SenseVoice 普通话与静音测试通过')
