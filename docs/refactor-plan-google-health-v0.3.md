# 日常有节（youjie-health）全项目审查与 Google Health UI 重构最终方案

- 评审方：Antigravity + 本机 Claude Code（`claude-opus-5-6`，`xhigh` 思考强度）
- 执行方：Codex（按互斥文件白名单分波实现与自测，每波后经 Claude Code 独立复核）
- 日期：2026-12-30
- 执行状态：**Wave P0（含原生 A/B 双文件持久化补丁 P0-E）与 Wave P1（Google Health M3 界面重构）已完成并发布 `v0.2.0`（正式独立 Release Keystore）；随后按产品定位收敛为纯移动端下载体验，已关闭 GitHub Pages 并移除在线/本地示例数据、Web PWA 发布脚本与 `840px` 桌面侧栏/双栏布局（本地仅保留 Expo Web 供开发预览与 Playwright 测试）。**
- 已确认的默认决策：开源许可证采用 **Apache License 2.0**；Pages 工作流支持默认 `/youjie-health` 子路径及通过仓库变量 `PAGES_CUSTOM_DOMAIN` / `PAGES_BASE_PATH` 切至独立域名；热量状态全站采用统一三态（`within` / `crossing` / `over` + `incomplete`）；Android 构建保留 `YOUJIE_UPLOAD_*` 外部正式签名接入钩子（未配置时带明确警告回退旧签名）；`meal-form.tsx` 按展示层子组件内联拆出（未另建新文件，总行数仍约 1000 行）。

---

## 一、总战略结论

**分两阶段推进：先完成 P0 止血与发布收口上线 `v0.2.0`，再执行 P1 的 `v0.3` Google Health 风格 UI 重构，最后在 P2 落地进阶折线与备份 v2。**

原因很直接：联合审查复现了 4 个会导致数据丢失或表单永久卡死的隐患，且其中两项已经存在于已发布的 `v0.1.8` 中；同时当前工作树已积压 Phase 1/2、Wave 1/2 与 Growth Wave 3（在线 Demo + PWA + README），若与大规模 UI 重构混在一起改，一旦出现回归极难定位，也会拖延社区获客窗口。

---

## 二、开工前需用户拍板的 5 项决策

下列 5 项直接决定具体波次的契约与配置；**`P0-0`、`P0-A`、`P0-B` 不受阻塞，批准即可先行启动**：

| 序号 | 决策项 | 联合建议 | 阻塞波次 |
| --- | --- | --- | --- |
| 1 | **Web 线上域名** | 上线前定好**独立自定义域名**（配合根路径 `/` 构建与 CSP），避开 `github.io` 同账号多项目共享 Origin 暴露本地健康数据与 Web 端 AI Key 的风险；以后换域名，用户的浏览器 IndexedDB 数据不会自动迁移。 | 阻塞 `P0-C`（决定 `--base-path` 是 `/` 还是 `/youjie-health`） |
| 2 | **Android 发布签名与包名** | `v0.1.8` 下载量很小，建议趁早更换**正式独立 Release Keystore + 新 `applicationId`**（新旧包并存，老用户导出 ZIP 导入新版再卸旧版；AI Key 需重填），彻底消除公开 `debug.keystore` 被恶意覆盖安装的风险。 | 阻塞 `P0-D` |
| 3 | **开源许可证（`LICENSE`）** | 仓库目前缺少 `LICENSE`，法律上尚不算开源。偏向社区传播与复用选 **MIT**；希望约束他人闭源改版选 **AGPL-3.0**。 | 阻塞 `P0-D` |
| 4 | **热量超标三态规则** | 全站统一三态：`within`（上界 `<= 目标`）、`crossing`（区间跨越目标，温和提示“可能超出”，不标警报色）、`over`（下界 `> 目标`，使用独立超标色并按下限算超出量）。会改变此前首页按中点标红的行为。 | 阻塞 `P1-0` |
| 5 | **发布节奏** | 先做完 P0 止血并发 `v0.2.0` + 上线在线 Demo/PWA，收集 Linux.do 与 GitHub 反馈后再推进 `v0.3` Google Health 重构。 | 决定是否拆版本发布 |

---

## 三、全项目深度审查结论与指导建议

### 1. 数据一致性、性能与可靠性（P0 最高优先级）

| 级别 | 状态 | 问题与代码位置 | 修复方案 |
| --- | --- | --- | --- |
| **P0** | 已复现 | **累计取消 100 次新建表单后永久无法记餐/记训练**：`App.tsx:235-236` 每次新建生成唯一草稿键，关闭必存且不清理；`src/backup.ts:384` 硬限制草稿数 `<= 100`，第 101 次打开后表单既存不了也关不掉（`v0.1.8` 已有此问题）。 | 未发生实际编辑不写入草稿；`saveDraft` 对新建草稿键按 LRU 只保留最近若干份（如 5 份），超出自动清理。 |
| **P0** | 已复现 | **Web 双标签页静默覆盖数据**：`src/storage.ts:204` 全量写入快照，旧标签页后写入会直接抹掉另一标签页新记的所有记录。 | 浏览器端引入 Web Locks API 串行跨标签页读写并在写入前校验存储快照版本（或广播同步）。 |
| **P0** | 已复现 | **PWA 首次安装/更新强刷页面导致填写中表单丢失**：`scripts/build-web-pwa.mjs:80,97` 在 `install` 立刻 `skipWaiting()` 并 `clients.claim()`，配合 `src/pwa-web.ts:134-138` 监听 `controllerchange` 直接 `window.location.reload()`，同时让设置页“有新版本可更新”按钮形同虚设。 | 移除 `install` 内的 `skipWaiting()`；仅在用户主动点击设置页“更新”按钮发出 `SKIP_WAITING` 后才触发 `controllerchange` 刷新。 |
| **P0** | 已复现 | **保存耗时随记录天数平方级恶化**：`src/domain.ts:16`（及 `:35`）每次调用重新创建 `Intl.DateTimeFormat`，90 天数据单次提交约创建 6.5 万个实例，桌面 Node 耗时约 5 秒（实机更慢）。 | 按 `timezone` 缓存 `Intl.DateTimeFormat` 实例（复现验证单次提交从 ~5 秒降至 ~0.37 秒，摘要输出逐字一致）。 |
| **P0** | 代码确认 | **Android 单行 `AsyncStorage` 逼近 2MB 上限**：全部记录、分析与草稿存于同一键，按每天 3 顿三菜照片餐推算约 84–90 天达 ~2.15 MiB，可能触发 SQLite `CursorWindow` 读取失败；`App.tsx:854` 的读失败页只有“重新读取”。 | **P0 不急于迁移底层存储**：先新增约 **1.5 MB 快照体积预警**提示用户导出 ZIP + 为 JSON 损坏/校验失败场景在 `readFailure` 页补原始数据导出兜底 + **在 P0 阶段直接上 Android 模拟器实测 2.2 MB 阈值**；一旦复现，将 A/B 双文件持久化（AsyncStorage 仅存指针）提升为 **`v0.2.x` 专项补丁排在 P1 之前**。 |
| **P0** | 代码确认 | **“清空示例”会误删真实记录**：`App.tsx:798-821` 直接调用 `clearAll()`，用户在示例模式下新增的真实记录也会被一并抹掉且无提示。 | 改为仅移除 `demo-` 前缀的记录与关联派生摘要，保留用户自己创建的真实记录与资料改动。 |
| **P0** | 代码确认 | **后台识别中断后“（AI 识别中…）”占位名残留**：`bgMealJobs` 仅存于内存（`App.tsx:154`），刷新/杀进程后占位名永久留存，且部分取消分支未还原（`App.tsx:334-341`）。 | 应用启动恢复数据与取消后台任务时，统一调用现成的 `revertBackgroundMealPlaceholderName`。 |
| **P1** | 代码确认 | **缺时长有氧记录摘要异常**：`src/domain.ts:395,252` 对无 `durationMinutes` 的旧/导入记录会输出 `undefined 分钟` 和 `已完成 0 分钟`。 | 补全空值分支，统一展示“时长未填写”。 |
| **P2** | 代码确认 | **恢复备份对非空设备过于严格**：`src/backup.ts:705-709` 任一资料字段（如体重）不同即拒绝整包导入，实际只适合空设备。 | 在 P2 增加显式“覆盖本机数据恢复”选项（二次确认），并随备份 v2 补齐 `updatedAt` 与软删标记（tombstone），为后续云同步预留底座。 |

### 2. 跨平台构建、安全与发布卫生

1. **iOS 白名单 16 文件漂移（P0）**：`scripts/ios-source-policy.mjs` 的 `IOS_SOURCE_FILES` 缺少 16 个新增 `src/` 文件，且 `ios:check` 仅扫描白名单内文件、未验证 import 可达性。根治方案：在 `ios-source-policy.mjs` 加入**从 `index.ts` 出发的 import 图遍历门禁**，任何可达源文件不在白名单即直接报错；同时把 `src/demo-data.ts:190` 的 `170 + 5` 规避写法改为策略里的显式豁免规则。
2. **远端分支与 Pages 工作流错配（P0）**：实测 `git ls-remote --symref origin HEAD` 指向 `refs/heads/codex/health-recording-updates`（远端已无 `master`，本地 `origin/master` 是过时追踪引用），且本地 `HEAD` 落后远端提交；`.github/workflows/deploy-pages.yml` 监听 `master` 导致永远不触发。需在 `P0-0` 先 fetch 并干净合入远端改动，并修正 Pages 触发分支（或统一仓库默认分支）。
3. **Web 端智谱 CORS 兼容（P0）**：实测 6 家预设中，智谱（`open.bigmodel.cn`）在浏览器预检未返回跨域放行头，Web 端无法直连。在 `P0-C` 保留智谱供原生 App 使用，但在 Web 端明确标注“仅 Android/iOS 原生直连（浏览器跨域受限）”。
4. **CI 门禁补齐（P0）**：`.github/workflows/ci.yml` 增加 `npm run ios:check`（随 `P0-D` 生效）、`npm run build:web:pages`（或按最终域名构建）与 PWA 冒烟检查；同步 `package.json` 版本号至 `0.2.0`；补齐根目录 `LICENSE`。
5. **代码拆分边界（务实克制）**：
   - **值得拆**：`App.tsx` 抽出 `useBackgroundMeals` 和 `useDemoData` 两个 Hook；`src/ui/training-form.tsx`（1240 行）抽出纯状态/校验模块与动作卡片子组件；`src/ui/meal-form.tsx`（1004 行）仅拆渲染子视图。
   - **暂不动**：`src/ai-provider.ts`、`shared/nutrition.mjs`、`meal-form` 的核心识别状态机；`src/backup.ts` 留到 P2 备份 v2 时再拆；`server/` 保持冻结，不要改造成云后端。
   - **本地磁盘提示**：`artifacts/` 约占 5.1 GB（未进 git），可按需清理旧归档；无关个人文件 `docs/media/brand-manual/` 与 `personal-timetable.html` 保持不碰。

### 3. 长期架构预留（面向后续云同步 / 内置 AI 额度）

- **当前保留**：`SnapshotStore` 抽象接口、`AiConnection` / provider 分层。
- **P2 随备份 v2 补齐**：记录级 `updatedAt` 与删除墓碑标记（否则无法做跨设备增量同步）。
- **现阶段不要提前做**：账号体系、CRDT 同步引擎、内置 AI 计费额度、把开发用 `server/` 改成生产网关。

---

## 四、Google Health 参考的前端与 UI 重构最终方案（v0.3 / Wave P1）

> 设计立场说明：参考 Google Health 温和、低焦虑、分层清晰、无穿戴设备不编造指标的信息原则，采用 Material 3 表面层级与动效规范；但不照搬穿戴设备专属的“三环闭合”或“综合健康分”，严格守住本项目**数据诚实性（未知不补零、区间显式表达、非设备测量透明标注）**。

### 1. 视觉与排版系统（Design Tokens）

- **表面与圆角**：收敛为 4 级表面角色，**移除普通内容卡片的 1px 描边**，同时把**输入框描边对比度从 `1.24:1` 提升至 `>= 3.9:1`**；卡片圆角 `24px`、内层容器 `16px`、输入框 `12px`。
- **主色与语义色**：
  - 放弃与训练青绿冲突的 Teal，主品牌色改用低饱和**深松绿**（浅 `#2F4A3F` / 深 `#B4CDBF`），彩色仅留给数据域与状态。
  - 拆分独立的 `success` 语义色（不再挪用训练色充当 Toast 成功、BMI 正常、头像色）。
  - 把 **体重** 正式纳入 `moduleTone`（`#5B7083` / `#9DB3C6`），修复体重表单眉标误显示 `SETTINGS` 与设置页总数漏算体重。
  - 热量饮食图形色拆出高对比值（`#B8761A` / `#E8A547`，对轨道对比度 `3.18:1 / 6.98:1`，修复原琥珀色 `1.84:1` 对比度不足）。
  - 超标色（`#A84817` / `#F2A27C`）与报错红 `danger` 分离，且必须配文字说明。

| Token 角色 | 浅色模式 | 深色模式 | 说明 |
| --- | --- | --- | --- |
| 页面背景 (`paper`) | `#F4F5F1` | `#101311` | 同步更新 PWA `theme-color` |
| 主卡片 (`surface`) | `#FFFFFF` | `#1A1E1B` | 无边框，靠表面色差与轻阴影区分 |
| 内层 / 轨道 (`sunken`) | `#ECEEE8` | `#242925` | 宏量卡槽、进度轨道、分组底 |
| 选中 / 按压 (`pressed`) | `#E2E5DD` | `#2E342F` | 交互反馈面 |
| 输入框描边 (`inputBorder`) | `#7C8178` | `#858B81` | 对比度 `3.99:1 / 4.82:1` |
| 品牌主色 (`primary`) | `#2F4A3F` | `#B4CDBF` | 深松绿（配反差前景色） |
| 饮食图形 (`mealGraphic`) | `#B8761A` | `#E8A547` | 区间条与图表专用 |
| 训练图形 (`training`) | `#2F8475` | `#5BBFA9` | |
| 睡眠图形 (`sleep`) | `#4854B8` | `#8E98EC` | |
| 体重图形 (`weight`) | `#5B7083` | `#9DB3C6` | 正式纳入 `moduleTone` |
| 确认超标 (`overTarget`) | `#A84817` | `#F2A27C` | 独立于错误红，必配文案 |

- **排版收敛**：全站 328 处字号（原 30 种、155 处 `<12px`）收敛为 **6 级阶梯：`40 / 28 / 22 / 16 / 14 / 12`**（`11` 仅限图表坐标轴）；**取消所有健康主读数的等宽代码字体**（解决中文“次/天/已摄入”回退宋体缺陷），统一无衬线字体 + `tabular-nums`；移除全站装饰性英文编号眉标（`DAILY PROTOCOL`、`01 / NUTRITION` 等）。
- **共用 UI 原语层**：先在 `src/ui/components.tsx`（及配套原语文件）抽出统一 `Card`、`SectionHeader`、`SegmentedControl`、`StatusChip`、`InfoDisclosure`（`ⓘ` 方法说明折叠）与 `RangeCalorieBar`，消除当前 4 处重复 `pill` 与 5 套分段控件实现。

### 2. 核心页面信息架构升级

1. **「今天」页（`src/ui/today.tsx`）**：
   - 信息顺序：① 问候语 → ② **热量主卡（区间条 + 三大营养素 + 一行实时数据状态 + 点击直达饮食历史，保留 `testID="today-kpi-meal"` 并让读屏标签包含数值）** → ③ 记录按钮条（保持单一 `"记饮食"` 入口直达餐食表单，不强弹相机、不同屏重复文本） → ④ **训练 / 睡眠 / 体重三张核心卡**（体重无论当天是否称重都显示最近一次与日期，点击可记/编） → ⑤ 后台识别队列与待补餐食 → ⑥ 24h 节律时间线 → ⑦ 本地摘要与 AI 总结。
   - **区间条设计**：实色画至已知热量下界 `min`，半透明浅色延展至上界 `max`，目标刻度线固定在约 `80%` 处为超标留出直观视觉余量；把“不确定性区间”直接图形化，静态方法免责小字全部收进 `ⓘ` 折叠说明，动态状态（如“2 餐已估算 · 1 餐待补”）常显。
   - **全站统一热量状态纯函数（新 `src/calorie-status.ts`）**：统一输出 `within / crossing / over / noTarget / unknown` + 独立 `incomplete` 标记（不完整时只称“已知小计未超”而非“已达标”）；超标差值统一按下界 `min - target` 计算；`src/domain.ts:352` 的 10% 缓冲仅用于决定今日关注提示优先级，不改动状态判定。
2. **「趋势」与「模块历史」（`trends.tsx`、`module-history*.tsx`）**：
   - 趋势页每张卡片保持“1 个核心读数 + 1 张图 + 1 个 `ⓘ` 口径说明”，增加点击单日柱子/数据点查看该日读数的交互。
   - 柱状图继续使用 `View`（保留逐日 `testID`、读屏标签与虚线目标线）；`react-native-svg` 延后至 P2，经 Expo SDK 57 + RN 0.86 三端验证通过后仅用于体重/入睡实测折线（**缺测处断开，禁止平滑曲线插值**）以及可选弧形截图对比。
   - 模块历史保留现有高效架构，统一替换共用组件与新 Token；体重暂不强行并入三模块历史页。
3. **「餐食核对页」（`src/ui/meal-review.tsx`）**：
   - 首屏聚焦“菜品名称/做法 + 快捷克数与份数 + 本菜实时营养预览”，底部常驻本餐营养合计与“确认并保存”。
   - **每 100 g 营养上下限默认折叠**；当数值缺失、校验失败或用户改过菜名/做法触发参考过期时**自动展开**；为受影响的 46 行（11 个文件）E2E 测试封装统一展开 helper。
4. **导航、桌面适配与动效（`tab-bar.tsx`、`App.tsx`、`motion.tsx`、`toast.tsx`）**：
   - 底部 4 个 Tab 固定保留「今天 / 趋势 / 我的 / 设置」（锁死 56 处 E2E 定位），改用 M3 风格圆角药丸激活背板。
   - 桌面端断点采用 **`840px`**（对齐 Android M3 Expanded 断点）：`>= 840px` 启用左侧 Navigation Rail + 双栏仪表盘（左列热量主卡与时间线，右列训练/睡眠/体重与总结），按内容可用宽度自适应，彻底解除首页被锁在 `430px` 的单列浪费。
   - **Tab 状态保活**：采用**状态上提保活**（如趋势时间范围、筛选态），**不用 `display: none` 隐藏挂载**，避免隐藏页仍被 Playwright `getByText`/`getByLabel` 误命中及后台图表重复计算。
   - **动效与减弱动效闭环**：实现响应式 `useReducedMotion()`（监听原生变更与 Web `prefers-reduced-motion`），全面接入 `motion.tsx`、`App.tsx` 切页动画与 `toast.tsx`；`Reveal` 每次启动仅首屏播放一次且总时长 `<= 260ms`。

### 3. E2E 冻结契约（重构严禁破坏）

- 四个 Tab 的无障碍角色与名称（`今天 / 趋势 / 我的 / 设置`）。
- 趋势与历史图表逐日节点的 `testID` 与无障碍标签。
- 餐食核对页三个操作按钮文案：`确认填入`、`确认并保存`、`AI 复核`。
- 同一屏幕内 `"记饮食"` 文本**只允许出现一次**（45 行测试依赖精确文本匹配；桌面 Navigation Rail 与任何快捷按钮不得重复该文案）。
- `today-kpi-meal` 保留 `testID`，`tests/phase2-history-trends-ui.e2e.ts:135` 改为正则匹配带数值的新读屏标签。

---

## 五、面向 Codex 的分波并行执行契约

> 派发纪律：每波遵循“先定薄公共契约 → 同轮并行互斥白名单包 → 集成与验收”，每波完成后由独立审查复核真实改动与测试证据。

### Wave P0：`v0.2.0` 止血与发布收口（先发线上版本）

| 包 ID | 顺序 | 独占文件白名单 | 核心交付物与验收 |
| --- | --- | --- | --- |
| **P0-0 基线** | 1（串行前置） | Git 分支操作（拉取远端 `codex/health-recording-updates` 8 个提交、解决 README 冲突、提交当前 Phase1/2+Wave1/2/3 基线） | 干净工作树，`npm run test:all` 全绿。 |
| **P0-A 数据与性能** | 2（与 B/C 并行） | `src/domain.ts`、`src/storage.ts`、`src/storage-web.ts`、`src/local-store.ts`、`src/backup.ts`、`src/ui/useAppData.ts`、`src/ui/useFormDraft.ts` + 归属测试（含 101 草稿、90 天耗时、多标签页 E2E、1.5MB 预警与大快照测试） | ① 未编辑不存草稿 + 新建草稿 LRU 封顶；② Web Locks 防双标签覆盖；③ `Intl.DateTimeFormat` 按时区缓存；④ 有氧缺时长修复；⑤ 导出 `readRawSnapshotForRecovery()` 给 P0-B，新增 ~1.5MB 体积预警；⑥ Android 模拟器实测 2.2MB 阈值（若复现，立即排插 `v0.2.x` 双文件补丁）。 |
| **P0-B 生命周期与拆分** | 2（与 A/C 并行） | `App.tsx`、`src/meal-background.ts`、新增 `src/ui/useBackgroundMeals.ts` & `src/ui/useDemoData.ts` + 占位名还原测试 | ① 从 `App.tsx` 抽出后台识别与示例数据 Hook；② 启动/取消自动还原“（AI 识别中…）”；③ “清空示例”仅删 `demo-` 前缀记录；④ `readFailure` 页接入 P0-A 原始数据导出按钮。 |
| **P0-C Web PWA 与 CI** | 2（与 A/B 并行，**待定域名**） | `src/pwa-web.ts`、`scripts/build-web-pwa*`、`.github/workflows/ci.yml`、`.github/workflows/deploy-pages.yml`、`src/demo-data.ts`、`src/ai-presets.ts`、`src/ui/settings-forms.tsx` + SW 不强刷 E2E | ① 移除 SW `install` 阶段 `skipWaiting()`，仅用户点击更新后刷新；② 按拍板域名配置构建根/子路径与触发分支；③ Web 端智谱预设标注跨域受限提示；④ 去掉 `demo-data.ts` 的 `170 + 5` 规避写法；⑤ CI 补构建与 PWA 冒烟（`ios:check` 门禁随 P0-D 激活）。 |
| **P0-D 发布与 iOS 门禁** | 3（汇总收尾，**待定签名与 LICENSE**） | `scripts/ios-source-policy*`、`.easignore`、`app.json`、`package.json`、`android/app/build.gradle`、`scripts/prepare-android.ps1`、`README.md`、`LICENSE` | ① `ios-source-policy.mjs` 新增 `index.ts` import 图遍历门禁并登记全部新增 `src/` 文件 + `demo-data` 显式豁免；② 同步 `package.json` 至 `0.2.0`、补 `LICENSE`；③ 按拍板落地 Android 新签名/包名并通过 `apksigner verify --print-certs`；④ 验证一次 iOS 工作流与 Pages 部署。 |

### Wave P1：`v0.3` Google Health M3 界面重构

| 包 ID | 顺序 | 独占文件白名单 | 核心交付物与验收 |
| --- | --- | --- | --- |
| **P1-0 公共契约** | 1（串行前置，**待定三态规则**） | `src/ui/theme.ts`、`src/ui/components.tsx`、`src/ui/motion.tsx`、`src/domain.ts`、新增 `src/calorie-status.ts`、按页拆分 `tests/phase2-history-trends-ui.e2e.ts` | 深松绿 4 级表面 Token、6 级排版、`moduleTone.weight`、`success`/`overTarget`、共用 Card/Segmented/InfoDisclosure/RangeCalorieBar、响应式 `useReducedMotion`、`calorie-status.ts` 三态纯函数。 |
| **P1-A 首页域** | 2（5 路并行） | `src/ui/today.tsx`、`src/ui/rhythm.tsx`、`src/ui/toast.tsx` + 对应 E2E | 热量主卡区间条与 `ⓘ` 折叠、训练/睡眠/体重三卡、保留 `today-kpi-meal` 并补数值读屏标签、Toast 接入减弱动效。 |
| **P1-B 趋势与历史** | 2（5 路并行） | `src/ui/trends*`、`src/ui/module-history*` + 对应 E2E | 统一三态超标与单日点击读数、去英文眉标、换用共用组件与新字号体系。 |
| **P1-C 饮食表单域** | 2（5 路并行） | `src/ui/meal-form.tsx`、`src/ui/meal-review.tsx`、`src/ui/meal-analysis.tsx` + 饮食 E2E 统一展开 helper | 拆出 `meal-form` 视图子组件；核对页默认折叠每 100 g 营养参考（缺/错/改名自动展开）、底栏常显合计；统一适配 11 个 E2E 文件。 |
| **P1-D 训练/睡眠/体重表单** | 2（5 路并行） | `src/ui/training-form.tsx`、`src/ui/sleep-form.tsx`、`src/ui/weight-form.tsx` + 拆分纯状态/卡片文件与对应 E2E | 拆出训练表单纯状态模块与动作卡片；体重表单接入 `moduleTone.weight` 修复 `SETTINGS` 眉标；统一输入框高对比边框。 |
| **P1-E 我的/设置/导航** | 2（5 路并行） | `src/ui/me.tsx`、`src/ui/settings-*`、`src/ui/profile-health.tsx`、`src/ui/tab-bar.tsx` + 对应 E2E | 修正设置页记录总数漏算体重、统一新 Token 与去英文眉标、M3 风格底栏（保留 4 Tab 角色/名称）。 |
| **P1-F 桌面布局与集成** | 3（汇总收尾） | `App.tsx`、更新 `IOS_SOURCE_FILES` / `.easignore`、PWA `theme-color` 同步 | `840px` 断点左侧 Navigation Rail + 双栏仪表盘、Tab 状态上提保活、`App.tsx` 切页接入减弱动效、Reveal 首屏 `<=260ms`、更新截图与全套回归。 |

> **iOS 白名单集成纪律**：自 `P0-D` 开启 import 图门禁后，P1 每个并行包在交付说明中列出新增 `src/` 文件清单，由集成者在合并时立即同步登记到 `IOS_SOURCE_FILES` 与 `.easignore`，确保 CI 始终为绿。

### Wave P2：进阶可视化与同步底座（后续迭代）

1. **`react-native-svg` 三端试验与实测折线图**：先独立验证 Expo SDK 57（`15.15.4`）在 Android、iOS、Web 三端的编译与渲染，通过后为体重和入睡时间增加实测点 + 直线段折线（缺测日期断开，不做平滑插值），并截屏对比热量弧形与区间条。
2. **替换式恢复与备份 v2**：备份恢复新增“替换本机数据”模式；为各记录引入 `updatedAt` 与软删标记（tombstone），并按需完成 Android A/B 双文件持久化（若 P0 实测已触发，则该项提前至 `v0.2.x`）。
