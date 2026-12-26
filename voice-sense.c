// Read mono 24 kHz S16LE PCM from stdin. Run with the model directory as cwd.
#include <stdio.h>
#include "c-api.h"

enum { RATE = 24000, MAX = RATE * 60 };
static int16_t pcm[MAX];
enum { PAD = RATE / 4 };
static float samples[MAX + 2 * PAD];

// Reject silence and isolated clicks before inference, even in long clips.
static int audible(int start, int len) {
    int frames = 0;
    const int width = RATE / 50;
    for (int i = start; i + width <= start + len; i += width) {
        uint64_t energy = 0;
        for (int j = i; j < i + width; ++j) {
            int x = pcm[j];
            energy += x * x;
        }
        if (energy > 32 * 32 * width && ++frames >= 4) return 1;
    }
    return 0;
}

// For long messages, split near a quiet 100 ms window to bound attention memory.
static int segment(int start, int left) {
    if (left <= 25 * RATE) return left;
    int cut = 20 * RATE;
    uint64_t lowest = UINT64_MAX;
    for (int i = 15 * RATE; i < 22 * RATE; i += RATE / 20) {
        uint64_t energy = 0;
        for (int j = i; j < i + RATE / 10; ++j) {
            int x = pcm[start + j];
            energy += x * x;
        }
        if (energy < lowest) {
            lowest = energy;
            cut = i + RATE / 20;
        }
    }
    return cut;
}

int main(void) {
    int n = fread(pcm, sizeof(*pcm), MAX, stdin);
    if (ferror(stdin) || n < RATE / 4 || getchar() != EOF) return 1;
    if (!audible(0, n)) return 0;
    SherpaOnnxOfflineRecognizerConfig config = {0};
    config.feat_config.sample_rate = 16000;
    config.feat_config.feature_dim = 80;
    config.model_config.sense_voice.model = "model.int8.onnx";
    config.model_config.sense_voice.language = "auto";
    config.model_config.sense_voice.use_itn = 1;
    config.model_config.tokens = "tokens.txt";
    config.model_config.num_threads = 3;
    config.model_config.provider = "cpu";
    config.decoding_method = "greedy_search";
    const SherpaOnnxOfflineRecognizer *rec = SherpaOnnxCreateOfflineRecognizer(&config);
    if (!rec) return 2;
    for (int start = 0; start < n;) {
        int len = segment(start, n - start);
        if (!audible(start, len)) {
            start += len;
            continue;
        }
        for (int i = 0; i < len; ++i) samples[PAD + i] = pcm[start + i] / 32768.0f;
        for (int i = 0; i < PAD; ++i) samples[PAD + len + i] = 0;
        const SherpaOnnxOfflineStream *s = SherpaOnnxCreateOfflineStream(rec);
        if (!s) return 3;
        SherpaOnnxAcceptWaveformOffline(s, RATE, samples, len + 2 * PAD);
        SherpaOnnxDecodeOfflineStream(rec, s);
        const SherpaOnnxOfflineRecognizerResult *r = SherpaOnnxGetOfflineStreamResult(s);
        if (!r || !r->text) return 4;
        if (*r->text) puts(r->text);
        SherpaOnnxDestroyOfflineRecognizerResult(r);
        SherpaOnnxDestroyOfflineStream(s);
        start += len;
    }
    SherpaOnnxDestroyOfflineRecognizer(rec);
    return 0;
}
