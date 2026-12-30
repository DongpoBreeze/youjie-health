# CLAUDE.md — 日常有节 (`youjie-health`) 项目同步与协作指南

> 最后同步日期：2026-12-30（分支 `codex/health-recording-updates`，`v0.2.0 / code 10` 包含 Wave P0 + Wave P1 + 路线 1 营养诚实性与体验加固，经多轮 Claude Code `claude-opus-5-6` / `xhigh` 独立代码审查收口）。

## 1. 项目定位与技术栈

- **产品名称**：日常有节（移动端桌面简称“有节”，仓库 `https://github.com/DongpoBreeze/youjie-health`，许可证 Apache License 2.0）。
- **核心定位**：Local-first（本地优先）+ BYOK（自配多模态 AI Key、无订阅）+ 饮食 / 训练 / 睡眠 / 体重一站式记录 + 完整 ZIP 备份迁移，优先服务轻健身与减脂用户。
- **技术栈**：Expo SDK 57 (`~57.0.27`) / React 19.2 / React Native 0.86 / React Native Web (`^0.21.2`) / TypeScript 6 / Zod 4 / JSZip / Playwright E2E，单仓支持 Android、iOS（未签名 IPA 工作流 + EAS 源码白名单）与 Web PWA。
- **协作分工**：Antigravity 负责拆解、契约与集成；Codex 按互斥文件白名单执行编码与测试；Claude Code（`claude-opus-5-6`，`xhigh`）负责方案评审与只读代码审查。

## 2. 已落地能力（相对远端 `v0.1.8`）

### A. 功能迭代（基线提交 `930babe`）
1. **核心功能升级**：训练逐动作历史匹配与进阶参考、趋势页重构（热量/蛋白质/力量容量/动作 PR/有氧/睡眠与 24h 入睡规律/体重）、独立体重记录与 `kg / 斤 / lb` 单位切换、AI 总结精确依赖失效判定、饮食/训练/睡眠专属模块历史页（`ModuleHistory`）。
2. **内测反馈升级**：AI 授权按服务商 host 记忆、自动消失 `Toast`、力量动作快捷切「自重」、AI 总结单条删除、拍照 + 一句话后台异步识别自动以估算态入账、移除硬编码第三方中转域名并内置 6 家主流服务商模板（协议与推理强度折叠进「高级设置」）。
3. **Web 试用与 PWA**：7 天在线 Demo（`?demo=1` 与首页一键加载）、Web PWA（manifest + Service Worker + IndexedDB 持久化保护面板）、GitHub Pages 工作流与新版 README。

### B. Wave P0 数据可靠性、性能与工程门禁（提交 `2c28b55`）
1. **表单草稿与多标签页安全**：未编辑表单不落盘草稿，仅持久化实际编辑过的字段并对未编辑字段保持与最新记录同步；草稿实行 LRU 封顶（新建 8 / 编辑 60），修复累计取消 100 次新建表单后卡死的漏洞。Web 端引入 Web Locks API 串行跨标签页读写与 BroadcastChannel 同步，防止双标签页静默覆盖。
2. **性能与存储兜底**：按时区缓存 `Intl.DateTimeFormat` 实例（90 天数据单次提交由约 5 秒降至 ~0.23 秒）；在 Android API 35 模拟器复现 2 MiB `CursorWindow` 读取上限后，落地 `src/storage-native.ts` 原生 A/B 双文件原子存储（AsyncStorage 仅保存 `<256B` 指针与 SHA-256 校验，兼容旧版单键自动迁移）；`readFailure` 页补齐原始损坏数据导出按钮；快照体积预警调整为每次启动最多提示一次（原生 8 MB / Web 20 MB）。
3. **生命周期与边界修复**：从 `App.tsx` 拆出 `src/ui/useBackgroundMeals.ts` 与 `src/ui/useDemoData.ts`；启动与取消路径自动还原孤立的「（AI 识别中…）」占位名；「清空示例」仅删除 `demo-` 前缀记录并按字段清理示例资料，不误删用户真实记录；补齐缺时长有氧记录的「时长未填写」展示。
4. **PWA、iOS 门禁与发布卫生**：移除 Service Worker `install` 阶段的 `skipWaiting()`，仅在用户主动点击更新时刷新；`scripts/ios-source-policy.mjs` 新增从 `index.ts` 出发的静态 import 图可达性门禁，`src/demo-data.ts` 使用显式策略豁免并同步 `.easignore`；补齐根目录 `LICENSE`（Apache-2.0）、同步 `package.json` 版本号至 `0.2.0`、`scripts/prepare-android.ps1` 增加 `YOUJIE_UPLOAD_*` 可选外部正式签名接入钩子（未配置时带明确警告回退旧签名）；Web 端标注智谱预设受浏览器 CORS 限制仅限原生 App。

### C. Wave P1 Google Health M3 界面重构与 840px 桌面布局（随 `v0.2.0` 发布）
1. **视觉与排版系统**：`src/ui/theme.ts` 切换至深松绿品牌主色（`#2F4A3F` / `#B4CDBF`）、4 级表面角色（`paper` `#F4F5F1` / `#101311`、`surface`、`sunken`、`pressed`）、高对比输入框描边、独立 `success` 与 `overTarget` 语义色、`moduleTone.weight` 正式归位；移除装饰性英文眉标与健康主读数的等宽代码字体，统一无衬线 + `tabular-nums` 排版；同步更新 `app.json` 与 Web PWA `theme-color`。
2. **统一热量三态与共用原语**：新增 `src/calorie-status.ts` 统一判定 `within / crossing / over / no-target / unknown` + `incomplete` 标记，首页、趋势、饮食历史与本地摘要共用同一规则；`src/ui/components.tsx` 提供 `Card`、`SectionHeader`、`SegmentedControl`、`InfoDisclosure`（`ⓘ` 折叠说明）与 `RangeCalorieBar`。
3. **页面与交互升级**：
   - 首页（`today.tsx`）：热量主卡区间条 + 三大营养素 + 实时数据状态，训练/睡眠/体重三张核心卡常驻，屏幕内仅保留单一「记饮食」按钮；
   - 趋势与历史（`trends.tsx`、`module-history*.tsx`）：支持受控 `days`（7/30 日）状态上提保活、点击单日柱子查看当日读数、日均与当日口径区分；
   - 餐食核对页（`meal-review.tsx`）：每 100 g 营养参考默认折叠，仅在营养参考缺失、非法或改名/改做法过期时自动展开（逐键输入小数份数不误触展开），底部常驻本餐合计；
   - 表单拆分：`training-form.tsx` 拆出 `src/ui/training-form-state.ts` 与 `src/ui/training-exercise-card.tsx`；`weight-form.tsx` 显式使用 `tone="weight"`；
   - 桌面与动效：`App.tsx` 与 `tab-bar.tsx` 在 `width >= 840` 启用左侧 `NavigationRail`（含左侧安全区留白）+ 首页双栏布局；`motion.tsx` 提供响应式 `useReducedMotion()` 并接入 `App.tsx`、`Reveal` 与 `Toast`；`deploy-pages.yml` 部署前先跑离线门禁。

### D. 路线 1 营养诚实性、减脂体验与 UI 细节加固
1. **营养诚实性与热量口径**：区分「按目标建议量预填（`origin: 'estimated'`）」与「用户核对/手填」，未核对建议量不再误判超标或记入超标天数，同时当已核对部分单独超过 `target × 1.05` 时保留超标判定；新增 5% 超标容差带与「克数无误」原值确认按钮；「再吃一次」严格拒绝对不完整小计或未核对记录复用营养，并忠实标注复用自 AI 核对记录的来源；`applyBackgroundMealAnalysis` 在已有已确认营养时仅将识别结果存入审计历史且仍替换占位菜名；补齐蛋白质参考区间（`calculateProteinReference`）与每 100 g 热量-三大宏量非阻塞一致性提醒。
2. **核心体验与趋势统计**：新增新建饮食「再吃一次」快捷复用（保留当前餐次与用户手写备注）与 `DateTimeField` 进食时间选择；新建餐食跳转「去配置 AI」前持久化草稿并在设置关闭后回到原草稿；日均热量/蛋白质排除尚未结束的今天（仅今天有值时回退）；体重趋势与保存 Toast 统一按日取最后一次测量的 7 日滚动均值（超 6 天未称重改为「截至 MM-DD 的 7 日均值」）；称重不再暗改热量目标或使早期 AI 总结失效；训练恢复提示与当日睡眠采用当日有效睡眠总时长，避免午睡误报。
3. **UI 细节与原生底栏修复**：全面清除 `src/ui/` 残留的 `fontWeight: "800"`（避免 Windows Segoe UI 跳变 Black 900），加深浅色训练主按钮对比度至 `#1F6F62`；饮食核对底栏改为两行布局并避免四位数折行；移动 Web 底部渐隐遮罩缩至 `48 + insets.bottom`，Android/iOS 原生端底栏改用不透明表面 + 边框并补齐零依赖三段遮罩，消除悬浮底栏穿透与下缘漏字。

### E. 直接预置食物克重与客户端下线本地食物库

1. **常规份量**由 `src/meal-portion-reference.ts` 直接按克数估算，支持主食、面点、荤菜、蔬菜、一碗成餐、干式成餐、汤饮、水果和坚果零食 9 种份量类型。相关类型的克数随体格、目标与餐次调整，再按同类菜品分配份量并限制整餐固体总量。整颗蛋的默认参考为 50 g。每 100 g 热量用于检查份量类型与能量密度是否冲突，计入营养时按当前克数换算。
2. **餐食核对**保留已显示和已保存的克数，只有可估算的空白项才会在确认时补填。单菜「克数无误」将当前克数标为用户已核对，角色切换重估所选菜品。旧家用份数按保存的换算快照转为克数。
3. **旧食物库**已迁移到 `server/legacy-nutrition/`，供服务端历史计算和离线测试使用。客户端复用旧记录保存的快照。iOS 源码白名单现为 97 个文件。
4. **验证入口**包括 `npm run ios:check`、`npm run typecheck`、`npm test`、`npm run test:server`、`npm run test:scripts` 和 `npm run test:ios`。更新后的用例覆盖直接克重、旧营养快照、确认与重开，以及移动端和桌面端的餐食审核流程。

## 3. 代码结构与重点文件

- **核心业务与存储**：`src/domain.ts`、`src/calorie-status.ts`、`src/backup.ts`、`src/storage.ts`、`src/storage-native.ts`、`src/storage-web.ts`、`src/local-store.ts`、`src/ai-provider.ts`、`src/meal-background.ts`、`src/demo-data.ts`。
- **界面骨架与设计系统**：`App.tsx`、`src/ui/theme.ts`、`src/ui/components.tsx`、`src/ui/motion.tsx`、`src/ui/tab-bar.tsx`、`src/ui/today.tsx`、`src/ui/trends.tsx`、`src/ui/module-history*.tsx`、`src/ui/meal-review.tsx`、`src/ui/training-form.tsx`、`src/ui/training-form-state.ts`、`src/ui/training-exercise-card.tsx`。
- **仍较大的文件（按计划留待后续演进）**：`src/ui/meal-form.tsx`（约 1000 行，已内联拆出展示子视图，暂未动核心识别状态机）、`src/backup.ts`（留待 P2 备份 v2 时再拆）、`src/ai-provider.ts`、`server/`（仅本地开发诊断网关，保持冻结）。
- **设计方案与历史文档**：完整审查与重构规格见 `docs/refactor-plan-google-health-v0.3.md`；旧版方案 A 约定已归档至 `docs/ui-design-a.md`。

## 4. 验证边界与待办事项

- **离线与 Web 自动化验证已覆盖**：`npm run ios:check`（含 `index.ts` 导入图遍历，97 个白名单文件）、`npm run typecheck`、`npm test`（含 P0 数据可靠性/生命周期/原生 A/B 双文件存储与热量三态单测）、`npm run test:scripts`、`npm run build:web:pages`，以及移动（390px）+ 桌面（1440px）Playwright E2E 回归（涵盖首页、趋势、历史、饮食核对、训练/睡眠/体重表单、设置、多标签页与桌面布局）。
- **尚未验证（发布前需人工/真机确认）**：
  - Android / iOS 实体真机（深色启动、系统栏、键盘遮挡、相机/视频、减弱动效、平板横屏分屏与接近 2 MB 快照的旧包覆盖升级迁移）；
  - iOS 当前版本云端/Xcode 原生编译与安装；
  - 真实外部 AI 服务的视觉识别准确率与线上 GitHub Pages 部署访问；
  - 发布前决策：版本号是否分 `v0.2.0` / `v0.3.0` 发布、是否启用独立自定义域名、Android 是否切换正式 Release Keystore、以及更新 `README.md` 截图与 Release 标签引用。
- **P2 后续计划**：`react-native-svg` 三端验证后的体重/入睡实测折线（缺测断开、不插值）、替换式备份恢复与备份 v2（记录级 `updatedAt` 与软删墓碑）。
- **本地无关文件**：`docs/media/brand-manual/`、`personal-timetable.html` 为用户个人未跟踪文件，严禁修改或误提交（禁止使用 `git add -A`）；`artifacts/` 为本地忽略目录。

## 5. 不可妥协的产品与工程不变量

1. **隐私与本地优先**：`emptyData()` 必须以空资料启动；绝不硬编码个人身高/体重/第三方 AI 域名；AI Key 存于原生安全存储或独立本地键，绝不进入健康 ZIP 备份。
2. **数据诚实性**：未知营养/睡眠/体重绝不补零；区分「AI 估算」「用户手填」「已知小计」与「设备测量」；保留未成年/老年 BMI 分龄保护。
3. **跨端与白名单纪律**：新增或移动任何从 `index.ts` 可达的客户端文件时，必须同步登记 `scripts/ios-source-policy.mjs` 的 `IOS_SOURCE_FILES` 并运行 `node scripts/ios-source-policy.mjs --write-easignore` 与 `npm run ios:check`。
4. **E2E 冻结契约**：4 个 Tab 无障碍名称（今天/趋势/我的/设置）、同屏单一「记饮食」文案、核对页三按钮（AI 复核 / 确认填入 / 确认并保存）及图表逐日 `testID` 不可随意破坏。
