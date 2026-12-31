# 日常有节（Youjie Health）

一款本地优先、自带 API Key（BYOK）、无订阅制的日常健康记录工具。在一个界面里管理**饮食、训练、睡眠与体重**，需要时把餐食照片或当日记录直接发给自己配置的 AI 做估算与总结，全部记录和照片随时打包成 ZIP 带走。

| 入口 | 链接 | 说明 |
| --- | --- | --- |
| **Android 安装包** | **[下载最新 APK（Releases）](https://github.com/DongpoBreeze/youjie-health/releases)** | Android 7.0+（`arm64-v8a` / `x86_64`），附 SHA-256 校验文件 |
| **iOS 侧载包** | [查看 iOS 测试说明](docs/ios-testing.md) | 未签名 IPA（iOS 16.4+ / `arm64`），需自签安装 |

---

## 核心定位

- **Local-first 本地优先**：无需注册账号，不依赖自建或第三方云端数据库。Android / iOS 将记录与原图保存在本机应用目录，数据完全掌握在自己手里。
- **BYOK 无订阅**：直连你自己配置的 AI 服务（内置 **OpenAI、Gemini、OpenRouter、硅基流动、智谱、阿里云百炼** 一键预设，兼容任意 OpenAI 协议接口），无内置中转域名、无中间加价；不配置 AI 也能完整记录并查看本地统计与趋势。
- **饮食 / 训练 / 睡眠 / 体重一站式**：
  - **饮食**：支持「拍照 + 一句话描述 → 保存并后台识别」，识别后自动以估算态入账并保留原始 AI 快照，事后随时可点进核对克数；也支持「原地识别并核对」或纯手动记录。
  - **训练**：支持整次多动作训练与复用模板、一键切换「自重」模式，并按同动作历史给出逐动作进阶提示。
  - **睡眠与体重**：自动推算睡眠时长与入睡规律，记录体重变化并结合 BMI 给出本地区间参考；体重显示与输入支持 `kg / 斤 / lb` 随时切换（底层统一按 `kg` 存储）。
- **完整 ZIP 导出与恢复**：全部记录、餐食照片、训练模板、AI 分析版本、未提交草稿和当日 Markdown 摘要可一键导出为标准 ZIP 并在设备间恢复。AI 配置与 Key 严格保存在独立安全存储中，不会进入健康备份。

---

## 界面预览

<table>
  <tr>
    <td align="center" width="20%"><img src="docs/media/screenshots/today-light.png" alt="今日总览（浅色）" /></td>
    <td align="center" width="20%"><img src="docs/media/screenshots/today-dark.png" alt="今日总览（暗色）" /></td>
    <td align="center" width="20%"><img src="docs/media/screenshots/trends-light.png" alt="7 日趋势与热量目标对比" /></td>
    <td align="center" width="20%"><img src="docs/media/screenshots/meal-review.png" alt="餐食逐菜克数核对" /></td>
    <td align="center" width="20%"><img src="docs/media/screenshots/training-bodyweight.png" alt="多动作训练与一键自重" /></td>
  </tr>
  <tr>
    <td align="center"><sub>今日总览（浅色）</sub></td>
    <td align="center"><sub>今日总览（暗色）</sub></td>
    <td align="center"><sub>7/30 日真实指标趋势</sub></td>
    <td align="center"><sub>逐菜份量快速微调</sub></td>
    <td align="center"><sub>整次训练与自重模式</sub></td>
  </tr>
</table>

<details>
<summary>观看 82 秒产品宣传视频（720p，有配乐）</summary>

https://github.com/user-attachments/assets/47463215-2006-49ff-99ef-32e74380905e

也可[下载 1080p 原片](docs/media/youjie-promo.mp4?raw=true)（MP4，约 24 MB）。

</details>

---

## 快速开始

### 方式一：安装 Android APK

前往 **[GitHub Releases](https://github.com/DongpoBreeze/youjie-health/releases)** 下载最新版本 APK（当前版本 `0.4.0 / code 12`，支持 Android 7.0 / API 24 及以上、`arm64-v8a` 与 `x86_64`），同页提供 `.sha256` 校验文件。

> **升级提示（正式独立签名）**：自 `v0.2.0` 起已启用正式独立 Release Keystore（证书 SHA-256 `d9d66cba...836d`）。**已安装 `v0.2.0` 或 `v0.3.0` 的用户可直接覆盖升级到 `v0.4.0`**；若仍停留在 `v0.1.8` 及更早测试版，因签名不同需按顺序操作：① 在旧版「设置 → 导出完整备份」保存 ZIP → ② 卸载旧版 → ③ 安装 `v0.4.0` → ④ 导入 ZIP 备份并重新填写 AI Key。签名细节与设备验收边界见 [Android 测试说明](docs/android-testing.md)。

### 方式二：30 秒配置你自己的 AI（可选）

1. 打开「设置 → AI 服务设置」，从预设里选一家服务商（OpenAI / Gemini / OpenRouter / 硅基流动 / 智谱 / 阿里云百炼，或选「自定义」填写任意 HTTPS OpenAI 兼容地址）。
2. 填入你自己的 API Key，点「获取模型列表」并选择支持视觉识别的模型，保存即可。协议与推理强度默认折叠在「高级设置」里，按需展开。
3. 首次发送到某个服务商域名或更换域名时会弹窗确认一次，之后同一域名不再重复弹窗；随时可在「设置 → AI 服务」改回每次询问或清除已记住的域名。

---

## 功能说明

底部四个纯 Tab（滑动软胶囊高亮，再点当前 Tab 回顶）：**今天**（热量弧形仪表与内嵌「记饮食」按钮、体重变化推算与 30 天估算体重、合并后的训练/睡眠/体重模块卡、后台识别队列与今日记录/可折叠 24h 节律，点饮食/训练/睡眠卡片进入对应模块历史）、**趋势**（记录覆盖度 → 饮食 → 体重与实测/推算对照 → 训练负荷与动作 PR → 睡眠与 24h 入睡规律，各卡标题右侧 `ⓘ` 展开口径说明）、**我的**（目标与资料、BMI 身体参考、紧凑体重入口、训练模板改名/删除管理、全部记录归档）、**设置**（AI 服务与授权记忆、数据与备份含上次导出提醒、紧凑分段外观与 `kg / 斤 / lb` 单位切换、关于与版本）。

- **饮食记录与估算边界**：支持手动填写、「再吃一次」快捷复用手填营养或克数已核对的记录，以及一次选择最多 4 张餐前照片。选图后可补充烹调说明，点「保存并后台识别」或「原地识别并核对」。应用已移除本地食物数据库。AI 识别菜品并给出每 100 g 热量和宏量营养范围，以及主食、荤菜、汤饮等食物形态。本地规则按身高、体重、饮食目标和餐次预填可食用熟重，标准菜品可用 0.5× / 1× / 1.5× / 2× 调整，也可直接填写克数。**核对实际克数后才参与达标与超标判定**。原始 AI 识别快照与本地核对版本分开留存，旧记录中保存的营养快照仍可查看。
- **训练模板与逐动作进阶**：力量训练按整次记录，可从「模板」一键带出整套动作，或把本次训练「存为模板」（仅保存动作结构、组数、单位与负重方式，不复制实际重量与次数）。每个动作支持一键切「自重」，按同动作历史给出对比与进阶参考。
- **身体参考与年龄分组**：在「我的 → 修改目标与资料」填写身高、体重、性别、年龄（均选填）与目标，本地实时计算 BMI、体重区间和每日热量起始建议，并支持切回手动目标。已知未成年或老年时仅保留 BMI 数值，不套用普通成人的分类与默认食量。
- **隐私与数据边界**：核心记录与照片默认只留在本地。AI Key 使用系统 SecureStore 保存，不包含在健康备份 ZIP 中。外部 AI 服务的费用、额度与数据保留政策由所选服务商决定。

---

## 本地开发与验证

技术栈为 Expo、React Native 与 TypeScript，面向 Android 与 iOS 移动客户端；本地开发调试与 UI 自动化测试使用 Expo Web 预览，不提供公开在线网页版。

```powershell
# 启动本地开发预览（仅用于开发调试与 Playwright UI 测试）
npm run dev

# 离线全量检查（类型、客户端单测、网关单测、脚本检查、iOS 源码策略）
npm run typecheck
npm test
npm run test:server
npm run test:scripts
npm run ios:check
```

## iOS 测试版

最近一次 iOS 独立构建为 **0.1.3** 未签名 IPA（build 1，支持 iOS 16.4+ / `arm64`），早于当前 0.2.0 功能集且尚未上传至 GitHub Release。需在 Windows 使用 Sideloadly 与个人 Apple 账号重签安装（免费账号签名通常有效 7 天）。详细步骤、校验值与未完成的真机测试范围见 [iOS 测试说明](docs/ios-testing.md)。

## 文档与边界说明

更多规格、技术架构和历史验收记录见 [文档与验证索引](docs/README.md)，核心文档包括 [产品规格](docs/product-spec-v0.1.md)、[营养实现规格](docs/nutrition-implementation.md)、[AI 服务设置](docs/user-ai-settings.md)、[技术路线图](docs/technical-roadmap.md) 与 [维护审查](docs/maintenance-review.md)。

说明：50 餐人工称重营养真值样本仍在待采集计划中，当前离线单测、模拟 AI 与 Web E2E 仅验证流程与计算一致性，不代表真实食物识别的营养准确率。请勿将个人健康记录、真实 API Key 或导出的备份文件提交到 Git。

## 参与项目

欢迎通过 Issues 反馈问题，或提交 Pull Request。

## Friends

[LINUX DO](https://linux.do/) — a technical community for sincere sharing and friendly discussion, where 日常有节 (Youjie Health)'s discussion and feedback are also published.

## License

本项目采用 Apache License 2.0，全文见 [LICENSE](LICENSE)。
