"""Decode one validated mono PCM clip on stdin. No recording is written to disk."""
import ctypes as c
import io
import json
import subprocess
import re
import sys
from pathlib import Path

assets = Path(__file__).resolve().parent / '.voice'
pcm = sys.stdin.buffer.read(2880001)
if not 12000 <= len(pcm) <= 2880000 or len(pcm) % 2:
    raise ValueError('invalid audio length')

# Empty results are final. Only a missing or failed runtime permits fallback.
sense = assets / 'sense'
if sense.is_dir():
    try:
        result = subprocess.run(['./recognize'], cwd=sense, input=pcm,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                timeout=45, check=True)
    except (OSError, subprocess.SubprocessError):
        if not (assets / 'libvosk.so').exists():
            raise
    else:
        text = result.stdout.decode().strip()
        if any(char.isalnum() for char in text):
            print(text)
        sys.exit(0)

source = io.BytesIO(pcm)
lib = c.CDLL(str(assets / 'libvosk.so'))
ptr = c.c_void_p

def bind(name, result, *args):
    f = getattr(lib, 'vosk_' + name)
    f.restype, f.argtypes = result, args
    return f

bind('set_log_level', None, c.c_int)(-1)
model = bind('model_new', ptr, c.c_char_p)(bytes(assets / 'vosk-model-small-cn-0.22'))
if not model:
    raise RuntimeError('model unavailable')
rec = bind('recognizer_new', ptr, ptr, c.c_float)(model, 24000)
if not rec:
    raise RuntimeError('recognizer unavailable')
accept = bind('recognizer_accept_waveform', c.c_int, ptr, c.c_char_p, c.c_int)
result = bind('recognizer_result', c.c_char_p, ptr)
final = bind('recognizer_final_result', c.c_char_p, ptr)
parts = []
while chunk := source.read(12000):
    state = accept(rec, chunk, len(chunk))
    if state < 0:
        raise RuntimeError('invalid samples')
    if state:
        parts.append(json.loads(result(rec))['text'])
parts.append(json.loads(final(rec))['text'])
parts = [part.replace('[unk]', '…').strip(' …') for part in parts]
text = '，'.join(part.strip() for part in parts if part.strip())
print(re.sub(r'(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])', '', text))
