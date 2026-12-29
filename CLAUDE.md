# CLAUDE.md — 日常有节 (`youjie-health`) 项目同步与协作指南

> 最后同步日期：2026-12-30（基于当前工作树，分支 `codex/health-recording-updates`；已完成与本机 Claude Code `claude-opus-5-6` / `xhigh` 三轮联合评审，最终方案见 `docs/refactor-plan-google-health-v0.3.md`）。

## 1. 项目定位与当前状态

- **产品名称**：日常有节（移动端桌面简称“有节”，仓库 `https://github.com/DongpoBreeze/youjie-health`）。
- **核心定位**：**Local-first（本地优先）+ BYOK（自配多模态 AI Key、无订阅）+ 饮食 / 训练 / 睡眠 / 体重一站式记录 + 完整 ZIP 备份迁移**，优先服务轻健身与减脂大众。
- **技术栈**：Expo SDK 57 (`~57.0.27`) / React 19.2 / React Native 0.86 / React Native Web (`^0.21.2`) / TypeScript 6 / Zod 4 / JSZip / Playwright E2E。支持 Android、iOS（未签名 IPA 工作流 + EAS 策略）与 Web PWA。
- **当前协作分工**：
  - **Antigravity + Claude Code（本机 `claude-opus-5-6`，`xhigh` 思考强度）**：架构方案设计、UI/前端重构讨论、全项目技术与产品审查、收敛最终执行计划与验收复核。
  - **Codex**：在最终方案经用户确认后，按互斥文件白名单契约执行代码实现与自测。

## 2. 本次全部更新摘要（相对 `origin/master` `v0.1.8`，当前未提交）

### A. Phase 1 & Phase 2 核心逻辑与页面优化
1. **训练逐动作进阶建议**：匹配历史记录从按整次训练名改为按动作名（忽略大小写与首尾空白），去掉表单已移除字段对建议生成的阻塞，新建与编辑均能准确对比上次同动作表现（`src/domain.ts`, `src/ui/training-form.tsx`）。
2. **趋势页重构**：从仅展示打卡次数升级为热量/蛋白质日均与目标线对比、力量容量/训练次数/有氧时长、单动作历史变化、睡眠均值与 24h 循环入睡规律/波动、体重趋势与阶段目标（`src/ui/trends.tsx`, `src/ui/trends-data.ts`）。
3. **体重独立记录体系**：新增 `WeightRecord`（规范存储 `kg`）、独立体重表单、首页/我的快捷入口、完整 ZIP 备份/恢复兼容及与 `profile.weightKg` 联动（`src/weight-records.ts`, `src/ui/weight-form.tsx`, `src/record-updates.ts`, `src/backup.ts`）。
4. **AI 总结精确待更新判断**：每份 AI 总结绑定当日日期、资料/目标、当日记录版本与力量动作所引用的前次记录版本，修改无关日期不再污染所有 AI 总结（`src/domain.ts`, `tests/summary-dependencies-ui.e2e.ts`）。
5. **热量超标与首页去重**：热量进度条超 100% 时明确显示红色超标态与超出 kcal 差值；消除首页重复数字并统一通顺的 `todayFocusMessage` 优先提示（`src/ui/today.tsx`, `src/domain.ts`）。
6. **三大模块专属历史页**：首页饮食/训练/睡眠 KPI 卡片与「我的」入口均可直达 `ModuleHistory`，支持 7/30/全部切换、搜索、饮食未完整筛选、训练动作芯片档案与 PR 统计、睡眠时间轴（`src/ui/module-history.tsx`, `module-history-cards.tsx`, `module-history-heroes.tsx`, `module-history-data.ts`）。
7. **饮食确认流优化**：`MealReviewPage` 改为食用量优先并支持一键「确认并保存」（`src/ui/meal-review.tsx`, `src/ui/meal-form.tsx`）。

### B. Wave 1 & Wave 2 用户反馈升级（来自 Linux.do 真实内测反馈）
1. **AI 授权按服务商域名记忆**：默认首次或切换 AI 服务商 host 时弹窗确认，后续不再每次拍照都打断；设置页支持开关「每次询问」与清空已记住域名（`src/ai-consent.ts`, `src/ui/preferences-provider.tsx`, `src/ui/settings-page.tsx`）。
2. **顶部自动消失 Toast**：新增 `Toast` 浮层组件替代手动关闭的顶部提示，保留关键错误与进行中任务的 `Banner`（`src/ui/toast.tsx`, `App.tsx`）。
3. **训练快捷「自重」切换**：力量动作支持一键切换自重（无需被迫填 `1 kg`），并内置常见自重动作默认识别（`src/ui/training-form.tsx`）。
4. **AI 总结单条删除 + 今日时间线可点击暗示**：支持单条删除历史 AI 总结，首页时间线与记录项补全 `>` 右箭头（`src/ui/components.tsx`, `src/ui/today.tsx`）。
5. **体重单位切换（`kg` / `斤` / `lb`）**：设置页与表单支持即时切换，底层严格按 `kg` 规范化存储（`src/weight-unit.ts`, `src/ui/preferences-provider.tsx`）。
6. **极速记餐路径（拍照 + 一句话 → 后台异步识别自动以估算态入账）**：保存后立刻返回首页，后台异步识别并套用安全参考量自动估算入账，支持取消/失败重试/事后点入微调克数（`src/meal-background.ts`, `App.tsx`, `src/ui/meal-form.tsx`, `src/ui/today.tsx`）。
7. **零第三方默认域名 + 主流服务商一键预设**：彻底移除硬编码第三方域名（如 `bblabu.ai`），内置 6 家主流视觉模型服务商预设模板（OpenAI、OpenRouter、Gemini、智谱 GLM、通义千问、硅基流动），并将协议与推理强度折叠进「高级设置」（`src/ai-presets.ts`, `src/ui/settings-forms.tsx`）。

### C. Growth Wave 3（零门槛在线 Demo + README 改版 + Web PWA）
1. **零门槛 7 天在线 Demo**：`src/demo-data.ts` 通过正式营养计算链生成通过 `validateAppData` 校验的 7 天饮食/训练/睡眠/体重示例；支持 `?demo=1` 自动加载与 Web 空状态横幅一键体验/随时清空。
2. **Web PWA 与 GitHub Pages**：补齐 `web/icons/*`、`src/pwa-web.ts`、构建脚本 `scripts/build-web-pwa.mjs`（支持 `--base-path /youjie-health` 子路径重写、manifest 与 Service Worker 离线缓存）、`.github/workflows/deploy-pages.yml`，以及设置页「离线与本地存储（IndexedDB 持久化保护与占用）」面板。
3. **README 前三屏改版 + 高清截图**：`docs/media/screenshots/` 新增 5 张 2× Retina 截图，`README.md` 重写前三屏突出 Local-first / BYOK / 一站式 / ZIP 导出与在线 Demo / APK 入口。

## 3. 代码库关键文件与体积热点

- **巨型核心组件（待拆分重点）**：
  - `src/ui/training-form.tsx` (1240 行)
  - `App.tsx` (1140 行 — 同时承担导航、状态编排、后台任务队列、Toast/Banner、6 个表单 Modal 与 Demo 逻辑)
  - `src/ui/meal-form.tsx` (1004 行)
  - `src/backup.ts` (788 行) / `src/ai-provider.ts` (782 行)
  - `src/ui/today.tsx` (720 行) / `src/ui/components.tsx` (652 行)
  - `src/ui/meal-analysis.tsx` (550 行) / `src/ui/settings-forms.tsx` (519 行) / `src/domain.ts` (495 行) / `src/ui/trends.tsx` (468 行)
- **当前视觉底座（方案 A "Daily Protocol"）**：
  - `src/ui/theme.ts` (147 行), `src/ui/theme-provider.tsx` (98 行), `src/ui/motion.tsx` (121 行), `src/ui/tab-bar.tsx` (82 行), `src/ui/rhythm.tsx` (107 行), `src/ui/profile-health.tsx` (247 行)
  - 历史设计文档：`docs/ui-design-a.md`、`docs/product-spec-v0.1.md`、`docs/maintenance-review.md`

## 4. 最新验证基线与已知工程风险

### 已通过的离线与 Web E2E 验证（Wave 3 结束时）
- `npm run typecheck`：0 errors
- `npm test`：435/435 通过
- `npm run test:server`：80/80 通过
- `npm run test:scripts`：153/153 通过
- `npm run build:web:pages` + `tests/web-pwa-demo-ui.e2e.ts`：1/1 通过（子路径零 404、SW 离线刷新与 IndexedDB 持久化）
- `tests/wave1-wave2-ui.e2e.ts`：8/8 通过（mobile + desktop）；9 套核心 UI 回归 E2E：36/36 通过

### 必须直面的已知问题与阻塞（经 Antigravity + Claude Code 联合核验）
1. **数据与稳定性 P0 漏洞（必须先于 UI 重构止血）**：
   - **100 次新建草稿上限卡死**：`App.tsx:235-236` 每次新建生成唯一草稿键，取消关闭时自动落盘且不清理，`backup.ts:384` 限制草稿数 `<= 100`，第 101 次打开饮食/训练表单会彻底无法保存与关闭。
   - **Web 多标签页互相覆盖**：`storage.ts:204` 全量覆盖快照，无跨标签页锁，旧标签页写入会静默抹掉新标签页保存的记录。
   - **PWA 首装/更新强刷丢失填写中表单**：`scripts/build-web-pwa.mjs:80,97` 配合 `src/pwa-web.ts:134-138` 触发 `controllerchange -> location.reload()`，慢网首装或更新时会强刷页面并使“更新”按钮失效。
   - **保存耗时平方级退化**：`src/domain.ts:16` 每次调用新建 `Intl.DateTimeFormat`，90 天数据单次提交约耗时 5 秒；按时区缓存后降至约 0.37 秒。
   - **Android 2MB 单行快照隐患**：`AppData` 与所有草稿/分析同存一行，约 84–90 天三菜照片餐可逼近 2.15 MiB；需先在 P0 增加约 1.5MB 体积预警、补 `readFailure` 导出兜底并在模拟器实测阈值，若复现则作为 v0.2.x 优先于 UI 重构迁移 A/B 双文件。
   - **示例清理误删真实记录**：`App.tsx:798-821` 的“清空示例”调用全库清空，应改为仅删 `demo-` 前缀记录。
   - **后台识别占位餐名残留**：`App.tsx:154, 334-341` 任务仅存内存，重启或取消时未还原“（AI 识别中…）”。
   - **缺时长有氧摘要漏洞**：`src/domain.ts:395, 252` 在旧/导入数据缺时长时会输出 `undefined 分钟` / `0 分钟`。
2. **iOS 构建白名单漂移与发布态阻断**：
   - `scripts/ios-source-policy.mjs` 的 `IOS_SOURCE_FILES` 缺少 16 个新增 `src/` 文件，且 `ios:check` 未校验从 `index.ts` 出发的 import 图；`src/demo-data.ts:190` 用 `170 + 5` 绕过扫描，应改为显式策略豁免。
   - **远端分支真相**：`git ls-remote --symref origin HEAD` 指向 `refs/heads/codex/health-recording-updates`（远端已无 `master`，本地 `origin/master` 为过时追踪引用），且本地 `HEAD` 落后远端提交；`.github/workflows/deploy-pages.yml` 监听 `master` 导致永远不触发。
   - **安全与开源规范**：`android/app/build.gradle` 的 `release` 使用公开 `debug.keystore`；`github.io` 同账号多站共享 Origin 会暴露本地数据与 Web 端明文 AI Key；智谱预设在 Web 端因缺少 CORS 响应头不可用；仓库尚无 `LICENSE` 文件；`package.json` 版本号停留在 `0.1.0`（落后于 `app.json` 的 `0.2.0`）；`ci.yml` 未跑 `ios:check`、`build:web:pages` 与 PWA 冒烟。
3. **最终联合方案入口**：完整 UI 重构规格、全项目审查结论与 Codex 互斥白名单波次契约见 `docs/refactor-plan-google-health-v0.3.md`。
4. **无关未跟踪文件勿动**：`docs/media/brand-manual/`、`personal-timetable.html` 为用户个人文件，严禁修改或误提交；本地 `artifacts/` 约 5.1 GB（未进 git）。

## 5. 不可妥协的架构与产品不变量

1. **隐私与本地优先**：`emptyData()` 必须以空资料启动；绝不硬编码个人身高/体重/第三方 AI 域名；AI Key 存于原生安全存储/独立本地键，绝不进入健康 ZIP 备份。
2. **数据诚实性**：未知营养/睡眠/体重绝不补零；必须区分「AI 估算」「用户手填」「已知小计」与「设备测量」；未成年/老年 BMI 仍保留分龄保护，不套用成人自动推荐。
3. **双端与 Web 兼容**：所有 UI 与依赖变更必须同时兼容 Android、iOS（受 `ios-source-policy` 与 `.easignore` 审查）和 Web/PWA；注意 Windows 非 ASCII 路径（Android Gradle 构建使用 `C:\health-compass` 目录联接）。
4. **E2E 测试契约**：UI 重构必须梳理并保持/同步更新 `tests/*.e2e.ts` 与 `tests/*.spec.ts` 中的 `testID` 与无障碍角色/标签约定，避免大面积测试雪崩。
