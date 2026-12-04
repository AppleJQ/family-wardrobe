# 英语学习接入与验证

英语学习使用 MP-001 现有家庭账号、微信云函数和四端 `multiPlatformApi` 网关。微信端调用 `translation` 云函数；H5、Android、鸿蒙通过网关的 `translation` group 访问相同服务。页面入口和交互按 Figma 英语学习设计实现。

## 已实现

- 输入翻译和拍照翻译；英语→中文、中文→英语可切换，方向按账号与家庭记忆。
- 拍照确认支持本地画布旋转90°和四角区域裁剪；识别请求只使用确认后的裁剪结果，图片不加入家庭历史。
- 翻译结果保存为家庭共享记录；同家庭成员可查看、修改、删除，版本冲突会提示刷新。
- 结果页支持点选单词或输入短语查询语境释义/双语例句，按所选句子请求讲解，并明确标注AI内容；可主动保存到家庭单词本。家庭单词本和学习记录默认显示同一家庭全部成员的内容；记录保留创建人标注，学习记录仍可按翻译方向筛选。
- 家庭单词本支持保存语境释义、原句快照、搜索、编辑、删除和英文朗读。
- 口语学习入口支持场景和难度选择、文字对练、分段录音转写、英文语音回应、中文帮助和练后反馈；录音每轮最多60秒，属于轮次式语音。
- 用户确认对话转写不持久化；转写只用于当次陪练和练后反馈，不写入家庭共享记录。
- AI 请求记录幂等，未确认结果可查询；照片只以 Base64 随请求发送，不写入长期记录。

## 云端准备

新建 `translation_entries`、`translation_ai_requests` 集合，客户端禁止直接读写。为 `translation_entries` 建立 `familyId ASC,type ASC,status ASC,createdAt DESC,_id DESC` 索引；为 `translation_ai_requests` 建立 `familyId ASC,createdAt DESC,_id DESC` 索引。按项目已有 ADMINONLY 规则配置集合后部署 `.cloudbuild/translation`，同时更新 `.cloudbuild/multiPlatformApi`。

服务端复用 `DEEPSEEK_API_KEY`；可选 `TRANSLATION_AI_DAILY_LIMIT`。DeepSeek Flash 支持 Chat Completions 的 `image_url` data URL，图片仅做本次识别。照片请求在客户端先压缩到网关限制内；未配置密钥或上游余额不足时返回可理解错误。部署前不得把本地构建当作云端集合或供应商已开通。

2026-11-30 已在 `wardrobe-dev-cloude-d5bv128b6099` 创建两个集合、配置 `ADMINONLY` 和分页索引，并部署 `translation`、更新 `speech` 与 `multiPlatformApi`。函数均为 Active，代码状态为 success；`translation` 复用了多端函数的服务端 `DEEPSEEK_API_KEY`。此次未调用真实 AI 或语音供应商，也未改 HTTP 网关路由或发布客户端。`speech` 与 `multiPlatformApi` 还需补充腾讯语音环境变量后才能使用 ASR/TTS。

语音识别/合成复用 `speech` 的腾讯云适配：英语识别使用 `16k_en`，中英混说使用 `16k_zh-PY`；英文朗读使用英文音色 `101050` 和 `PrimaryLanguage=2`。当前单轮录音最长60秒，识别后自动开启下一轮，体验上连续收音但不等同于流式 ASR/全双工通话；真实连续延迟、打断和回声需逐端验收。

## 本地验证

- `npm run check:cloud`
- `npm run check:uni`
- `node --test .tmp/translation-domain.test.cjs`：4项通过，覆盖同家庭共享、跨家庭隔离、版本冲突、幂等、撤权、双向 AI、图片输入校验和英文语音参数。
- `npm run build:cloud`：已生成 16 个云函数包，包含 `translation` 及共享网关依赖。
- 2026-11-30，`check:cloud`、`check:uni` 和 4 项领域测试通过；HBuilderX Node 22.22.2 执行 `scripts/build-uniapp.cjs all`，H5、微信小程序、Android、Harmony 均资源编译通过。

## 待执行验收

云端已部署后，用真实英文菜单和中文通知检查数字、价格、否定词及中英混排；使用两个同家庭账号验证记录和单词本互改互删，异家庭拒绝。随后在微信、H5、Android、鸿蒙分别检查相机/相册、旋转方向、裁剪坐标与质量、照片压缩、复制、播放、英文录音、暂停、切后台和原始音频清理。真实供应商和设备未联调前不标记为完成。英语口语当前使用最长60秒的轮次录音、识别、AI与语音回应，不支持流式收音或无按钮语音打断；`speech` 和 `multiPlatformApi` 需配置 `TENCENTCLOUD_SECRETID` / `TENCENTCLOUD_SECRETKEY`（临时凭据另需 `TENCENTCLOUD_SESSIONTOKEN`）后才能实际调用 ASR/TTS。对话转写按用户选择仅用于当次反馈，不保存。
