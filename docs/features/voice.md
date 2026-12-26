# 语音消息与本机转写

[使用说明](../../README.md#直接发送语音) · [开发指南](../DEVELOPMENT.md) · [测试规范](../CONTRIBUTING.md) · [生效与重载](../DEVELOPMENT.md#生效与重载)

录音有两条发送路径。原音需要目标引擎和模型支持，转文字走本机识别。Claude Code 只接收转写文字，任一路径失败都保留用户对发送方式的选择。

## Android 与浏览器采集

Android 1.5 通过 NativeMic/1 标识原生录音能力。Main.java 仅向本机主页顶层窗口传递 WebMessagePort，接收带编号的 start 和 stop。授权后通过 AudioRecord 的 MIC 源采集单声道 PCM，每约 100 毫秒传递一次采样率和 Base64 数据。最多 60 秒，页面导航、暂停或退出时停止录音。网页忽略旧编号的数据，启动失败时保留错误提示并允许重试。

Chrome 和 1.4 通过 getUserMedia 请求默认麦克风，NotReadableError 时延迟重试一次，再用 AudioWorklet 或 ScriptProcessor 采集。voice.js 按实际采样率转换，在内存中封装成 24 kHz、16 位 WAV。

## 原音发送与轮次校验

Codex 录音前由 voiceCheck 查询在线共享线程及模型 audio 输入能力，检查失败时仅提供转文字选项，发送前复核引擎、对话、epoch 和模型。send 只带音频数据 URL 与路由信息，voice.cjs 校验格式及 0.25 至 60 秒长度，Codex 路径压缩为 Ogg Opus 后复核模型和状态，以原生 audio 项调用 turn/start、thread/queue/add 或 turn/steer。历史中可用的内嵌 WAV 通过 audio 控件播放。禁止将音频写入日志。Android 1.4 通过 Voice/1 标识录音能力，仅为本机主页的单项音频采集请求申请 RECORD_AUDIO。

Antigravity 另见 [ACP 媒体通道](../DEVELOPMENT.md#antigravity)。

## 编码与回放

原始 WAV 为 24 kHz 单声道 16 位，Base64 约 64 kB/秒。Codex 和 Antigravity 共用 voice.cjs 及 voice-codec.py 通过标准输入输出在内存编码为 20 kbps 单声道 Opus，20 ms 帧。voice-ogg.cjs 负责封装及校验 Ogg 页、时长与 CRC。含 Base64 约 3.44 kB/秒。需要 Python、libopus.so，解码 MP3 另需 libmpg123.so。voiceCheck 返回 codec，压缩失败不改发 WAV。旧 WAV、MP3 均可播放。Antigravity 的 ACP 接口按实际格式传 MIME 类型，Claude Code 仍使用本机转写。

聊天记录按引擎、对话和消息内容匹配已渲染节点。轮询时保持未变化的语音行连接，避免移动或重建 audio 元素中断播放。历史语音 preload 为 none，按需加载。

历史附件的读取、容量计算与续聊见[附件专题](media.md)。

## 转文字与失败处理

三个引擎的「转文字发送」都通过已认证的公共 voiceText 接口提交 WAV，不经过 Claude 路由。voice.cjs 校验后通过标准输入把 PCM 传给 voice-transcribe.py，优先调用 .voice/sense/recognize，运行失败或未安装时才使用已有 Vosk。一次仅处理一条录音，桥接超时 60 秒，不保存录音文件。接口只返回识别文本。页面复核对话、引擎、epoch 和可见状态后用 send 或 steer 提交纯文字。插入绑定录音开始时的 turnId，转写结束后再核对一次。后端明确拒绝过期轮次时保留录音，不自动改发。连接超时或发送结果不明时保留录音，手动重发前确认重复风险。取消会丢弃结果，本机识别可能继续到完成或超时。识别失败不会改发原音。

### SenseVoice 离线识别

setup-voice.sh 校验固定版本的 sherpa-onnx Android ARM64 运行库、C 接口头文件和 SenseVoice 2024-07-17 标准 INT8 模型，编译 voice-sense.c。在临时目录通过 test-sense.py 后原子替换 .voice/sense 软链接。Python 每次转写启动独立进程，模型更新无需重载桥接。默认安装不删除旧模型。

voice-sense.c 读取 24 kHz 单声道有符号 16 位小端 PCM，拒绝静音，长于 25 秒的录音在 15 至 22 秒之间寻找低能量切点。各段两端补静音，交由 sherpa-onnx 重采样和识别，自动判断语言并开启数字与标点处理。连续讲话可能在切点处出现错漏。识别器超时 45 秒，回退时仍受桥接总超时约束。禁止记录录音、转写结果或将其发送给外部转写服务。

## 专项回归

以下命令从项目根目录运行。

运行 `node test-voice-encoding.cjs` 验证 Opus 和旧录音解码。

在 jsdom 26 下运行 `node test-voice.cjs`，模拟麦克风、AudioWorklet 和 Android 录音消息端口，验证 NotReadableError 重试、旧编号隔离、切后台停止和不同采样率转换，检查运行中默认排队、原音插入、转文字插入、轮次变更与拒绝时保留录音、三引擎转文字、Antigravity 原音路由、无音频能力的模型、空结果、转写中取消、静音、附件与草稿隔离、格式校验和模型限制。

部署本机中文模型后，可用合成普通话及静音 WAV 单独调用 voiceText 核对文字返回和静音拒绝，无需向真实对话发送消息。

运行 `node test-voice.cjs --cli` 会启动独立临时 Codex 后台和回环模拟接口，用合成音频核对 input_audio 负载与 turn/steer 返回的轮次。

真机另测 Chrome 和 APK 权限拒绝、授权、录音中退出、60 秒上限、排队和回放，避免使用真实用户录音作为样例。

安装 SenseVoice 后运行 `python3 -I test-sense.py`，用模型自带的公开普通话样本和静音验证本机推理。修改分段或重采样时，另用公开样本拼接 60 秒 WAV 调用 voiceText 检查分段、耗时和空结果。回退测试在临时目录复制 voice-transcribe.py，提供空的 .voice/sense 和备用 Vosk 资源链接，禁止挪动在线模型。

运行 `node test-voice-steer.cjs`，在独立临时 Codex 后台与回环接口验证发送、排队、插入和首请求 503 重试场景。核对同一轮后续模型请求中包含完整原音并正常结束。test-voice.cjs 另覆盖发送确认丢失后保留录音，取消重发时不得再次请求。

涉及队列插入时，另测[排队与插入](../CONTRIBUTING.md#排队与插入)。
