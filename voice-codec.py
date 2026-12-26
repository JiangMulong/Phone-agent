"""Convert 24 kHz mono PCM, Opus speech and legacy MP3 in memory."""
import ctypes as c
import sys

ptr, integer = c.c_void_p, c.c_int


def bind(lib, name, result, *args):
    f = getattr(lib, name)
    f.restype, f.argtypes = result, args
    return f


def checked(n):
    if n < 0:
        raise RuntimeError("MP3 codec failed")
    return n


def encode(pcm):
    if not 12000 <= len(pcm) <= 2880000 or len(pcm) % 2:
        raise ValueError("invalid PCM length")
    lib = c.CDLL("libopus.so")
    err = integer()
    encoder = bind(lib, "opus_encoder_create", ptr, integer, integer, integer, ptr)(24000, 1, 2048, c.byref(err))
    checked(err.value)
    try:
        ctl = bind(lib, "opus_encoder_ctl", integer, ptr, integer)
        checked(ctl(encoder, 4002, 20000))  # OPUS_SET_BITRATE
        checked(ctl(encoder, 4006, 0))  # OPUS_SET_VBR
        delay = integer()
        checked(ctl(encoder, 4027, c.byref(delay)))  # OPUS_GET_LOOKAHEAD
        raw = bytearray((delay.value * 2).to_bytes(2, "little"))
        put = bind(lib, "opus_encode", integer, ptr, ptr, integer, ptr, integer)
        out = c.create_string_buffer(50)
        for i in range(0, len(pcm) + delay.value * 2, 960):
            frame = pcm[i:i+960].ljust(960, b"\0")
            if put(encoder, frame, 480, out, 50) != 50:
                raise ValueError("invalid Opus frame")
            raw.extend(out.raw)
        return raw
    finally:
        bind(lib, "opus_encoder_destroy", None, ptr)(encoder)


def decode_opus(raw):
    if not 2 < len(raw) <= 150052 or (len(raw)-2) % 50:
        raise ValueError("invalid Opus size")
    lib = c.CDLL("libopus.so")
    err = integer()
    decoder = bind(lib, "opus_decoder_create", ptr, integer, integer, ptr)(24000, 1, c.byref(err))
    checked(err.value)
    try:
        read = bind(lib, "opus_decode", integer, ptr, ptr, integer, ptr, integer, integer)
        frame = c.create_string_buffer(960)
        pcm = bytearray()
        for i in range(2, len(raw), 50):
            if read(decoder, raw[i:i+50], 50, frame, 480, 0) != 480:
                raise ValueError("invalid Opus packet")
            pcm.extend(frame.raw)
        skip = int.from_bytes(raw[:2], "little")
        return pcm[skip:skip + 2880000]
    finally:
        bind(lib, "opus_decoder_destroy", None, ptr)(decoder)


def decode(mp3):
    if not 1872 <= len(mp3) <= 360288 or len(mp3) % 144:
        raise ValueError("invalid MP3 length")
    lib = c.CDLL("libmpg123.so")
    checked(bind(lib, "mpg123_init", integer)())
    decoder = bind(lib, "mpg123_new", ptr, ptr, ptr)(None, None)
    if not decoder:
        raise RuntimeError("MP3 decoder unavailable")
    try:
        checked(bind(lib, "mpg123_format_none", integer, ptr)(decoder))
        # MPG123_MONO, MPG123_ENC_SIGNED_16
        checked(bind(lib, "mpg123_format", integer, ptr, c.c_long, integer, integer)(decoder, 24000, 1, 0xd0))
        checked(bind(lib, "mpg123_open_feed", integer, ptr)(decoder))
        checked(bind(lib, "mpg123_feed", integer, ptr, ptr, c.c_size_t)(decoder, mp3, len(mp3)))
        read = bind(lib, "mpg123_read", integer, ptr, ptr, c.c_size_t, ptr)
        # Each MPEG-2 frame has 576 mono samples. Reject truncated frames.
        out = c.create_string_buffer(len(mp3) // 144 * 576 * 2)
        done = c.c_size_t()
        status = read(decoder, out, len(out), c.byref(done))
        if status == -11 and not done.value:  # MPG123_NEW_FORMAT
            status = read(decoder, out, len(out), c.byref(done))
        if status not in (0, -10, -12) or done.value != len(out):
            raise RuntimeError("incomplete MP3")
        # No Xing tag. Remove LAME + decoder delay, then cap at 60 seconds.
        skip = (576 + 529) * 2
        return out.raw[skip:skip + 2880000]
    finally:
        bind(lib, "mpg123_delete", None, ptr)(decoder)


if __name__ == "__main__":
    mode = sys.argv[1]
    if mode == "encode":
        sys.stdout.buffer.write(encode(sys.stdin.buffer.read(2880001)))
    elif mode == "opus-decode":
        sys.stdout.buffer.write(decode_opus(sys.stdin.buffer.read(150053)))
    elif mode == "decode":
        sys.stdout.buffer.write(decode(sys.stdin.buffer.read(360289)))
    else:
        raise ValueError("unknown mode")
