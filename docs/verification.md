# 验证记录 · 2026-10-23

## Cage + AGY 合并、统一顶栏与北京时间 · 2026-12-21

- 先将 Cage Claude `/usage` 实现提交为 `a4601fb`，再把 AGY 分支合并到 `master`（`e4b8013`）；
  冲突保留 Cage 的 PTY 读取与 AGY 第三来源。统一显示提交为 `b413551`。
  主工作区原有的 `.gitignore` 修改和 `winter-malatang.html` 未纳入这些提交。
- 三个来源的顶栏统一为来源、账号、可用性、最多两个短窗口、百分比和重置时刻。
  AGY 的 `Gemini Models / Weekly Limit` / `Five Hour Limit` 在顶栏显示为
  `Gemini 周` / `Gemini 5h`，下拉和无障碍名称保留完整服务商窗口名。
- 所有来源提供的重置时间戳统一按北京时间 UTC+8 显示：北京时间当天只显示 `HH:mm`，
  跨天显示 `MM-DD HH:mm`；下拉明确标注“北京时间”。AGY 未返回重置时间时仍显示未知，不编造值。
- 合并后 `npm test`：**64 通过、0 失败、0 跳过**。修改文件语法、Python 编译、schema strict
  dry-run 与 `git diff --check` 通过。Chrome 使用隔离 headless profile / CDP **18745**，完整指针、
  键盘、设置、错误状态、窄视口和额外来源回归通过；宽屏截图为
  `artifacts/chrome-agy-compact.png`。自建浏览器和预览进程已停止。
- 从 `master` 安装前备份完整安装树、实际 unit、显式偏好和源码哈希到
  `~/.local/state/pi-quota-hud/backups/merged-cage-agy-20261221T124616Z/`（0700）。
  `npm run install:gnome` 后，Cage/AGY 读取器、共享展示逻辑、注册表和 metadata 与源码一致，
  没有复制 `__pycache__`；unit 通过 `systemd-analyze --user verify`，服务 active/enabled，
  MainPID **1410164**，运行目录 0700、socket 0600，显式偏好与部署前一致。
- 正式 socket 的脱敏快照同时返回：Codex Plus live（2 窗口）、Cage Claude Pro live（2 窗口）、
  AGY 2 个账户且当前账户 live（4 窗口）。没有切换或修改任何登录。
- 隔离 GNOME 42 / Xephyr `:99` 在 `ensure_isolated_session()` 通过后执行真实输入；最终完整回归通过：
  真实 Cage/Codex/AGY、AGY 视觉短标签、北京时间、悬停/离开、Tab/Enter、跨来源图钉恢复、Esc、
  刷新、设置、停用/启用及后台独立采集。截图为 `artifacts/native-agy-compact.png`。
  首次尝试因使用 `:98` 被安全护栏在输入前拒绝；第二次把按钮无障碍完整名称误当视觉短标签；
  第三次遇到既有悬停时序波动。未放宽护栏或删除交互断言，修正测试层次后完整重跑通过。
- 正式安装文件和后台已更新，扩展 ENABLED 且错误为空；主桌面仍需手动 Shell 重载才能可靠载入
  新 `presentation.js`。本轮未代替用户重载 Shell，也未修改输入法、全局字体、缩放或认证。

## Claude 切换为 Cage `/usage` 终端读取 · 2026-12-15

- Claude 额度来源从 `pi-claude-code` 的 `get_usage` 控制请求切换为 `src/claude-terminal.py` + `src/claude.mjs`：
  在私有 PTY 中进入 `cage-shell`，以 `CAGE_CLAUDE_ACCOUNT_ID` 的 SHA-256 识别账号，启动禁用 hooks/MCP 的官方 `claude`，
  仅在确认 `/usage` 命令建议后提交并解析终端窗口；原始终端流与账号 ID 不输出到 UI 或日志。
- `src/claude.mjs` 在 JS 边界严格校验窗口字段、百分比范围与重置时间；同账号失败保留标旧观测并按 5 → 10 → 20 → 30 分钟退避，
  换号、无身份或非订阅时清除旧观测，取消不计为失败也不清退避；运行 Python 使用 `-B` 避免生成字节码，
  安装器复制 `src/` 时过滤 `__pycache__` 且不再捕获 `PI_CLAUDE_CODE_*` / `CLAUDE_CONFIG_DIR`。
- 同步更新 `extension/sources.json`、`extension/metadata.json`、`scripts/native-check.py`、`AGENTS.md` 与 `README.md`。
- 本轮验证：
  - `npm test`：**59 通过、0 失败、0 跳过**（覆盖 PTY 正常解析、无命令建议不回车、登录页/越界百分比/超限输出/缺身份、取消清理进程、同账号标旧、退避、换号隔离、监控集成及安装器测试）。
  - `node --check`、Python 语法编译、`glib-compile-schemas --strict --dry-run extension/schemas`、`git diff --check` 全部通过。
  - 真实只读验证一次 `createClaudeReader()()`：返回 `status: "live"`、`plan: "pro"`、`five_hour` 与 `seven_day` 两个有效窗口（均含重置时间），无明文账号或额度输出。
- **本机部署（2026-12-15 15:40）**：
  - 部署前将旧安装树、用户 unit 及 dconf 偏好备份至 `~/.local/state/pi-quota-hud/backups/cage-claude-20261215T074049Z/`（目录权限 `0700`，不含认证文件）。
  - 执行 `npm run install:gnome` 并 `gnome-extensions enable pi-quota-hud@local`。
  - 验证结果：`systemd-analyze --user verify` 通过；`pi-quota-hud.service` 为 `active/running` 且 `enabled`（新 MainPID `502465`，旧 `2267`）；运行目录 `0700`、socket `0600`；源码与安装树 `extension/`、`src/` 逐文件一致（无 `__pycache__`）；用户偏好（`poll-seconds=300`、`hover-delay=300`、`notifications=false`）完整保留。
  - 从正式后台 socket 读取脱敏快照：`mode: "live"`、`pollSeconds: 300`，Codex（1 账户 `live`，`5 小时` / `7 天`）与 Claude（`Claude Code · Cage`，`pro`、`live`，`5 小时` / `7 天 · 全部模型`）均返回实时窗口，验证 `systemd --user` 后台可正常调用 `cage-shell`。
  - 顶栏扩展状态 `ENABLED`、`GetExtensionErrors` 为空，但 `extension.js` / `presentation.js` / `sources.json` 更新仍待用户手动重载 Shell（X11 下 Alt+F2 → `r` → 回车）或重新登录加载；未替用户重启 Shell 或输入法，未重跑 Chrome CDP / 隔离原生 GUI 回归。

## AGY 账号池来源 · 2026-12-21

- 新增一个 AGY 顶栏芯片和通用下拉面板。面板列出 `pi-agy-account-pool` 保存的全部账户；
  仅当前 AGY 登录可通过 `agy usage --json` 取得实时额度。其他账户显示本后台同进程中
  按账户保留的旧观测，或明确显示未知。HUD 不为查询额度切换全局登录。
- 新读取器只运行已全局安装到 pi 的账号池 `status` 命令。严格解析有界输出，邮箱脱敏，
  将 remaining fraction 转为已用百分比；不读取、复制或写入钥匙串凭据。
  上游窗口名末尾的 `Remaining` 会移除，避免与 HUD 的“已用”标签矛盾。
- 真实只读查询验证到 **2 个已保存账户**，当前账户返回 **4 个额度窗口**：Gemini 周 / 五小时、
  Claude 和 GPT 模型周 / 五小时。输出到检查记录的账户标签均已脱敏；没有切换账户或发送模型请求。
- `npm test`：**68 通过、0 失败、0 跳过**。新增测试覆盖全部账户枚举、仅当前账户实时额度、
  remaining 到 used 的换算、同账户旧观测、切号后观测不串号、失败脱敏和取消。
  安装树加载、来源失败隔离、schema strict dry-run、修改文件语法和 `git diff --check` 通过。
- Chrome 使用隔离 headless profile 和 CDP **18744**。真实点击 AGY 空数据面板，完整指针、键盘、
  设置、未知/不可用、窄视口和额外来源回归通过。三芯片在 375px 预览中隐藏额度数字以避免横向溢出。
  自建 Chrome 和预览服务已停止。
- 本轮未运行隔离 GNOME 原生交互。浏览器验收不能替代 GNOME 验收。
  本轮没有重载 Shell、修改认证、账号池、全局字体、输入法或桌面设置。

### 后续本机部署 · 2026-12-21

- 部署前再次运行 `npm test`：**68 通过、0 失败、0 跳过**。完整旧安装树、实际用户 unit、
  HUD 显式偏好及源码哈希已备份到
  `~/.local/state/pi-quota-hud/backups/agy-pool-20261221T123413Z/`，目录权限 0700。
- 执行 `npm run install:gnome`，安装器复制扩展和后端、编译 schema、更新 unit 并重启后台；
  随后恢复启用扩展。AGY 读取器、前后端注册表、扩展代码和 metadata 均与源码逐文件一致。
  实际 unit 通过 `systemd-analyze --user verify`，服务 active / enabled，MainPID **1404509**；
  运行目录 0700、socket 0600，HUD 偏好与部署前的显式设置完全一致。
- 部署后真实 socket 返回 Codex 1 个实时账户 / 2 个窗口，AGY 2 个账户，其中当前账户实时返回
  4 个窗口；Claude 本轮未确认到登录。账户标签只以脱敏形式核对，没有切换或修改登录。
- 扩展为 ENABLED，`GetExtensionErrors` 为空。但 `gnome-extensions info` 仍返回旧缓存中的描述，
  证明当前 Shell 尚未载入新 metadata / JavaScript。**后台和安装文件已更新，顶栏 AGY 芯片待 Shell 重载。**
  本轮没有代替用户重载 X11 Shell；用户需保存工作后手动 Alt+F2 → `r` → 回车，再确认 AGY 芯片。

## v0.2.0 本地源码标签 · 2026-10-26

- 用户确认将当前全部改动一起提交，并创建本地 `v0.2.0` 标签。
  范围包含统一来源接口、Claude 查询退避、此前的状态/重置时间/字体更新、
  原生安全操作说明及对应检查工具和文档。不是公开发布，不推送远端。
- `package.json`、lockfile 顶层及根包版本同步为 **0.2.0**；
  `extension/metadata.json` 的整数版本从 1 递增为 **2**，GNOME 支持仍限 42。
- 本轮 `npm test`：**64 通过、0 失败、0 跳过**，完整输出在
  `.tmp/tag-v0.2.0/npm-test.log`。源码、扩展、脚本、预览和测试目录的
  JavaScript 均通过 `node --check`；原生检查与安全脚本通过 Python 编译；
  schema strict dry-run、版本一致性检查和 `git diff --check` 通过。
- 本轮只更新版本元数据和文档，不改变运行逻辑。没有重跑 Chrome 或原生交互；
  同批界面及注册行为的既有验收见下文，不能将历史证据称为本轮重跑。
  尚无公开分发包或独立公开安装验收。
- 不将 `.tmp/`、`artifacts/`、认证文件或真实账户截图纳入提交。
  本次不重新部署，安装版扩展仍为 **1**，后台 PID **2177** 且 active；
  源码版本 2 不等于主桌面已加载版本 2。
  本轮没有停止后台、重载 Shell 或改动输入法。

## 注册架构收尾核对 · 2026-10-26 19:35

- 用户要求继续完成架构，Claude 查询方案保持不变。核对确认上一轮已经完成并部署
  统一注册、模块加载、顶栏及设置页生成，本轮没有重复改造运行代码。
- 新增 `docs/source-interface.md`，完整说明两个接入位置、注册字段、读取器返回结构、
  真实来源校验责任、失败隔离、取消清理和当前展示模型限制；README 增加入口。
- 补充第三来源的非空额度贯通测试：通过实际来源加载器、监控和共享展示逻辑，
  验证注册标题不可被读取器覆盖、别名、32% 合成额度和可用状态。
  另验证第三来源失败时仍保留登记并不隐藏成功的其他来源，以及停止监控将取消信号
  传入第三读取器且不再发布取消结果。这些均为合成测试，不访问认证或网络。
- 本轮 `npm test`：**64 通过、0 失败、0 跳过**。
  输出在 `.tmp/architecture-completion/npm-test.log`；
  `node --check tests/sources.test.mjs` 和 `git diff --check` 通过。
- 对比当前完整扩展及后端源文件：**18 项一致、0 项不匹配**。
  实际后台 PID 2177，服务 active、enabled，扩展 ENABLED。
  这些查询不能证明当前主桌面加载了哪个 JavaScript 缓存版本；
  本轮没有重载 Shell、重启后台、重新安装或追加真实额度请求。
- 本轮只新增测试和文档，没有改界面、IPC 或正式来源实现，因此未重跑 Chrome /
  原生 GUI 验收。上一轮 GUI 证据保留于下文，不将其计为本轮重新通过。

## 来源统一注册与 Claude 查询退避 · 2026-10-26

- 用户授权直接修改当前目录，没有创建 worktree。保留任务开始前已有的未提交改动；
  本节只记录本次新增验证，不覆盖下文历史结论。
- `extension/sources.json` 统一登记来源、读取模块、面板标题、顺序、账号别名和管理提示。
  `src/sources.mjs` 加载统一 `createReader({ env }) → read(signal)` 接口；
  顶栏和设置页从同一注册表生成，不再写死创建两个来源。
  安装器同时复制后台所需的注册表和演示加载模块。仅支持当前账号/百分比窗口型面板，
  不是任意布局插件系统；注册仍需部署和相应 Shell 重载。
- Claude 额度查询失败后按 5、10、20、30 分钟本地退避，后续保持 30 分钟；
  到期后的下一轮刷新重试，成功后清零。冷却期间仍检查登录身份，但不发送额度查询，
  不阻塞 Codex。旧观测标旧，不跨账号借用观测或冷却；取消不增加失败次数。
  UI 显示安全失败分类和最早重试时刻。没有增加直接 OAuth HTTP 或 token 读取。
- 前置排查曾在 CLI 2.1.301 诊断中抓到额度接口 429，随后 `get_usage` 返回空额度；
  `rate_limits_available` 实际表示登录资格，不代表取数成功。
  生产控制响应不暴露可靠的 HTTP 状态或 `Retry-After`，所以本次使用保守本地退避，
  不把每次空结果都称为“限流”，也不声称按服务器建议时间重试。
  后台重启会清空内存冷却与观测；不能用重启规避等待。

### 本次检查

- 先留失败复现：`.tmp/source-retry-check/red.log`，2 通过、4 失败，
  包含尚不存在注册模块的加载失败。后续补齐更多边界测试。
- 最终 `npm test`：**61 通过、0 失败、0 跳过**。实际 TAP 输出在
  `.tmp/source-retry-check/npm-test.log`。工具的自动摘要曾错误报告失败；
  本记录使用完整 TAP 的 tests/pass/fail/skipped 数字，并用 spec reporter 复核。
- 新增检查覆盖退避边界、手动重复刷新、逐级退避及上限、成功恢复、取消、
  冷却期间换号、查询期间换号、安全错误映射、同账号旧观测、Codex 独立刷新。
- 注册测试覆盖第三来源、重复登记、非法模块路径、缺失工厂、返回来源身份错误。
  安装检查把文件实际复制到临时安装树，stub 桌面/systemd 管理命令但真实编译 schema；
  从安装树启动模块验证不依赖源码目录，再新增真实第三模块和一条登记，验证实际导入和监控。
  该检查没有启动、停止或安装正式服务。
- 所有本次修改或新增 JavaScript 通过 `node --check`；原生检查脚本通过 Python 编译；
  schema strict dry-run 和 `git diff --check` 通过。没有修改服务单元生成器或 schema。
- Chrome 使用独立临时 profile、CDP **18743**，没有接管已占用的浏览器。
  首轮 JSON 模块加载被既有 `connect-src 'none'` 阻止，随后改为预览服务从注册 JSON
  生成 JavaScript 模块，保留 CSP 原限制，没有放宽网络权限。
  最终浏览器完整交互回归、退避提示、灰色未知/上次数据、窄视口均通过；
  CDP 仅替换注册模块响应就生成第三来源，真实点击验证空账户面板，不伪造额度。
  截图：`artifacts/chrome-claude-retry.png`、`artifacts/chrome-third-source.png`。
- GNOME 42 在独立 Xephyr、会话 D-Bus、XDG 配置/缓存/数据及 Xauthority 中加载源码副本，
  输入前通过 `ensure_isolated_session()`。连接原正式后台的完整原生回归最终通过：
  真实账户、悬停桥、固定、跨服务恢复、Tab/Enter、指针驻留 Esc、设置及关闭重开、
  顶栏停用/启用后后台继续工作。
  之前尝试分别遇到 AT-SPI 失效对象、周重置断言超时和键盘焦点步骤超时；
  没有删除这些断言，也没有改成静态检查。最终保留全部原检查，另记录实际焦点后通过。
  这表明原生脚本存在时序不稳定，不能把最终单次通过当作长期稳定性证明。
- 另一个**独立运行目录**中的合成后台使用真实 Claude 读取器及监控/私有 socket，
  但注入假 CLI 响应，不访问凭据或网络。原生真实点击验证：
  退避提示、上次额度、再次手动刷新不增加 Claude 查询次数、Codex 继续刷新、
  第三来源面板及原生设置行、合成后台 stop/start 后断开提示与自动重连。
  首次关闭设置窗口的指针操作超时，后改为隔离桌面的 Alt+F4，定向检查完整通过。
  截图：`artifacts/native-claude-retry.png`、`artifacts/native-third-source.png`、
  `artifacts/native-retry-disconnected.png`、`artifacts/native-retry-reconnected.png`。
  不把合成后台测试称为真实服务故障演练。
- 用新版 Claude 读取器、沿用正式后台环境做了一次真实额度查询：
  返回 live、两个窗口、无查询错误。没有发送模型提示词，也没有刻意制造真实 429。
  因此次查询成功，真实故障后的等待/恢复时序仍只由合成测试覆盖。
- 完成后关闭自建 Chrome、预览、Xephyr、隔离 Shell 及合成后台。
  正式后台仍 active/running，MainPID **3014890** 未变；
  刷新 120 秒/通知开启与测试前一致，无需恢复写入。

### 改动完成时边界（部署前）

- **仅源码完成，尚未安装新版。** 正式后台和主桌面仍运行之前的部署版本。
  没有重启主桌面 Shell、修改认证文件、全局字体、缩放或输入法。
- 尚未验证部署后长期运行、真实 429 的退避恢复、注销/重新登录；
  本次不宣称消除服务商限流，也不保证额度每次都能读取。
- 临时详细证据在 `.tmp/source-retry-check/`，截图在 `artifacts/`；
  这些忽略目录及含真实账户的截图不进入公开发布物。版本号未修改，没有发版。

### 后续本机部署 · 2026-10-26 16:10

- 用户确认继续后执行本机部署，未执行公开发布或主桌面 Shell 重载。
  部署前再次 `npm test`：**61 通过、0 失败、0 跳过**；
  JavaScript 语法、schema strict dry-run 和差异空白检查通过。
- 先备份完整旧安装树、实际用户 unit、全部 HUD 偏好及其“未显式设置”状态，
  并记录部署源码各文件 SHA256。持久备份目录：
  `~/.local/state/pi-quota-hud/backups/source-retry-20261026T081012Z-H2hYaw/`。
  目录权限 0700；没有备份或覆盖认证文件。
- 核对旧后台入口、实际安装路径和 unit 路径；保留实际后台的
  `PI_CLAUDE_CODE_COMMAND` 路径，再执行 `npm run install:gnome`。
  安装器完成复制、schema 编译、daemon-reload 及服务启动；随后恢复启用顶栏。
- 安装文件核对 **21 项一致、0 项不匹配**，包括完整扩展/后端源码、后台注册表及演示加载模块。
  实际用户 unit 通过 `systemd-analyze --user verify`。
  后台 active / running 且 enabled，新 PID **3173748**（原 PID 3014890）；
  运行目录 0700、socket 0600；全部 HUD 偏好与备份一致，包含未显式设置状态。
- 部署后的真实 socket 返回 2 个 Codex 账户，各有两个 live 窗口；
  1 个 Claude 账户本次额度查询为空，正确显示 unavailable、0 个观测窗口、
  `queryError=quota_unavailable` 及约 5 分钟后的重试时间。这里的 0 是窗口数量，
  不是 0% 已用；不能据空结果断言本次 HTTP 状态是 429。
- 在真实冷却期间仅发送一次白名单 `refresh`：
  Claude 的重试截止时间和观测状态不变，没有延长为连续失败的下一档；
  Codex 刷新正常完成。这验证了已部署后台的手动刷新冷却路径。
  没有通过额外密集请求制造故障，也未等待完整真实自动重试周期或声称已恢复实时额度。
- 将实际安装树复制到隔离 GNOME 42 会话，仍连接已部署的真实后台，
  通过原生安全检查后实际点击验证：真实账户、空额度的明确未知/重试时刻、
  Codex 独立显示、原生设置来源行、关闭设置后重新打开面板、面板停用/启用及重连。
  全部通过。截图为 `artifacts/native-installed-claude-retry.png` 和
  `artifacts/native-installed-codex.png`。
  隔离 Shell / Xephyr 已停止；主桌面没有自动化输入或截图。
- **后台新版已运行，顶栏文件已更新，但主桌面加载新版 JavaScript 仍待 Shell 重载。**
  当前扩展 ENABLED，`GetExtensionErrors` 返回空列表；这不能证明主桌面已载入新版代码。
  当前会话为 X11，交付用户保存工作后手动 Alt+F2 → `r` → 回车，
  再启用扩展；没有代替用户重启 Shell 或输入法。
- 安装版 Claude 读取器 SHA256：
  `7e603be9c690b3e411c1aa3b64034ceac454bb094ab854b154403faf32914552`。
  注册表 SHA256：
  `903d2b69e8b98c79f75df9e26e65ec1950e7d3965ffad6e7c3d04a196c6b2b38`。
  package 版本仍为 0.1.0，扩展整数版本仍为 1；本次仅本机更新，靠文件校验区分源码/安装内容。

## 状态与重置时间更新 · 2026-10-26

- Codex、Claude Code 的顶栏和账户卡片新增绿色“可用”、红色“不可用”、灰色“未知”；
  圆点使用同一可用性规则。70% / 90% 的百分比风险配色保留，90% 不等于不可用。
- 仅根据最新额度观测判断。明确限额或任一已返回窗口耗尽时不可用；旧观测、失败、
  重置已过或无额度数据不标为可用。没有发送模型请求来验证可用性。
- 两侧“五小时”窗口及对应顶栏重置时间改为本地 `HH:mm 重置`，七天窗口仍显示相对时间。
  Codex 使用来源 `reset_at` 归一化后的时间戳，Claude 使用 CLI `resets_at`；
  旧界面显示的是剩余时长，没有发现后端将固定五小时间隔当成重置时刻。
- 先运行失败复现：显示测试 4 通过、3 失败，记录于 `.tmp/availability-red.log`。
  修复后 `npm test` **47 通过、0 失败、0 跳过**；上海时区和 UTC 下各 8 项显示测试通过。
  修改过的 JavaScript 均通过 `node --check`，原生脚本通过 Python 语法检查。
- Chrome 使用独立 profile / CDP `9335`，没有接管已占用的浏览器。
  真实鼠标及键盘回归通过，新增两侧绿色/红色/灰色文字与颜色、五小时绝对时间、
  七天相对时间断言。截图在 `artifacts/chrome-{codex,claude}.png`、
  `artifacts/chrome-{codex,claude}-unavailable.png` 和 `artifacts/chrome-unavailable.png`。
- GNOME 42 在独立 Xephyr、会话 D-Bus、配置/缓存/数据目录及 Xauthority 中运行源码副本，
  通过 `ensure_isolated_session()` 后才发输入。真实账户、五小时重置时刻、七天原样、
  悬停桥、固定、跨服务恢复、Tab/Enter、指针驻留 Esc、设置及关闭后重新打开均通过；
  停用/启用后能重新连接原后台。设置恢复包含“未显式设置”状态。
- 原生截图：`artifacts/native-claude.png`、`artifacts/native-codex.png`。
  红色耗尽使用合成测试及浏览器演示验证，没有故意耗尽或破坏真实登录。
  两次原生复测遇到 Claude CLI 暂不返回额度，旧观测正确显示灰色“未知”及“上次已用”。
  初版新增断言误要求始终有实时额度，因而失败；后续分别检查实时和明确标旧状态，
  不将该故障改判为可用，也不使用演示数据替代。最终源码的完整原生回归通过。
- 上述原生验收加载的是隔离目录中的源码副本，当时未部署主桌面安装树。
  后续用户授权的本机部署见下节。全程未修改全局字体或真实认证文件。

### 后续本机部署 · 2026-10-26

- 用户确认部署后执行 `npm run install:gnome`，随后恢复启用原顶栏。
  部署前再次执行 `npm test`：47 通过、0 失败、0 跳过。
- 持久备份包含完整安装树、实际用户 unit 及 HUD 偏好（包含未显式设置状态），位于
  `~/.local/state/pi-quota-hud/backups/quota-status-20261026T143223-6QVwFC/`。
  不备份或覆盖认证文件。
- 安装后逐文件核对：7 个扩展源文件、8 个后端源文件均与当前源码一致。
  扩展整数版本仍为 1；本次为本机部署，没有对外发布。
  安装版 `presentation.js` SHA256：
  `3e3e86c180d9128f477952858975d47695a80b4b1aff39b57d28bd0ffc141640`。
- 实际 unit 通过 `systemd-analyze --user verify`。服务 active / enabled；
  socket 返回 live 模式、2 个 Codex 账户及 1 个 Claude 账户，均有实时窗口观测。
  运行目录权限 0700、socket 0600；HUD 偏好与备份一致。
- 用户随后明确授权重载主桌面 Shell。核对主会话为 X11、Shell 由现有用户 unit 管理且
  `Restart=always` 后，向该 unit 的主进程发送 SIGTERM，由会话原有机制自动重启；
  没有启动另一个非托管窗口管理器，也没有注销会话。
- **Shell 已重载，已部署的新版扩展已重新启用。** Shell 主进程从 1603 变为 3036933，
  服务 active / running；扩展 ENABLED，`GetExtensionErrors` 返回空列表。
  HUD 后台主进程保持 3014890，未因重载中断；socket 仍返回 2 个 Codex 及 1 个 Claude
  的 live 观测。源码与安装树一致，新 Shell 不再沿用旧进程的 JavaScript 模块缓存。
- 主桌面只执行用户授权的 Shell 重载和状态查询，没有发送 GUI 自动化输入或截取主桌面。
  GUI 交互验收仍以前述隔离 GNOME 的实际测试为证，不把服务状态查询当作主桌面 GUI 验收。
- 用户随后确认 HUD 已生效，但报告搜狗不可用。只读排查发现：
  Shell unit 的 `KillMode=control-group`，Fcitx / 搜狗进程挂在该 unit 的 cgroup 下；
  14:37:17 的日志同时记录 Shell 重载请求及原 Fcitx 收到信号 15。
  此次 service 级重载存在输入法进程被连带终止的副作用，不能称为对其他应用无影响。
  已在 `AGENTS.md` 增加重载前 cgroup 检查、影响告知及输入法恢复需另行授权的要求。

## 后续更新 · 2026-10-26

以下更新覆盖下文旧版本的进程生命周期描述：

- 全局字体缩放已恢复 **1.0**，分辨率未改。只放大 HUD：顶栏 14px，下拉正文 14px、数字 18px，内容宽度增至 520px。
- 增加并启用 `systemd --user` 服务 `pi-quota-hud.service`，绑定图形会话登录自启动。不是未登录时的开机服务，没有设置 linger。
- 顶栏通过私有 Unix socket 订阅后台；不再直接启动采集器。停用顶栏不终止后台，后台重启后顶栏自动重连。
- 后台负责通知；重连时不重复回放历史提醒。服务启动只读载入已保存的刷新和通知偏好。
- **44 项测试通过，无跳过**。覆盖 socket 权限、多个客户端、旧 socket 崩溃恢复、重复后台拒绝、输入边界、服务配置转义。
- Chrome CDP 流程、放大字体后的原生 GNOME 回归通过。实际执行服务 stop/start，确认断开时明确提示、恢复后自动接入真实账户。
- `systemd-analyze --user verify` 通过，`graphical-session.target.wants` 链接已创建。服务验证时为 enabled / active。
- 没有执行真实注销／重新登录测试，没有声称完成开机启动实测。新版顶栏代码仍需用户重新加载 Shell。

新截图：`artifacts/hud-large-codex.png`、`artifacts/hud-large-claude.png`。
服务管理命令见 `README.md`。历史独立审查结论只针对当时版本，不代表对本次新增服务的独立审查。

## 交付状态

- 已实现并安装 GNOME 顶栏扩展 `pi-quota-hud@local`。
- 当前主桌面尚未发现新扩展；需要用户重启 Shell 或重新登录，然后运行 `npm start`。
- 原生运行验证在独立 Xephyr / GNOME Shell 42.9 / X11 会话完成，不代表主桌面已经激活。
- 测试用 GNOME、Xephyr、额度采集器和预览服务已停止。两个 Herdr 审查 pane 保留。

## 真实账户

验证时实际显示 Codex 账号池的 **#3、#4 两个账户**，以及 **一个 Claude Pro 登录**。账户数量不是硬编码。测试覆盖后续池成员增删、首选变化及同账号凭据更新。

窗口按实际返回数据显示。没有为仅返回周窗口的账户编造五小时窗口。图中的百分比是截图时的观测，不是静态页面中的实时数据。

本地截图：

- `artifacts/final-codex.png`
- `artifacts/final-claude.png`
- `artifacts/native-keyboard.png`
- `artifacts/native-pin-restored.png`
- `artifacts/native-escape-peek-claude.png`
- `artifacts/native-escape-peek-codex.png`

## Standards

独立代码审查者：`hud-review`，模型 `openai-codex/gpt-6-astra`，thinking `xhigh`。

| 发现 | 处理 | 复核 |
|---|---|---|
| stdout 断管直接退出，绕过在途请求清理 | 统一幂等停止流程，取消读取器、清理轮询和输入 | fixed；合成 EPIPE 与启动期 SIGTERM 验证通过 |
| 原生测试只检查 DISPLAY，没有验证总线归属 | 输入前核对 Shell、AT-SPI、dconf 所属环境及权威可访问性总线 | fixed；完整安全检查的合成验证通过 |

未发现新增可行动的 Standards 问题。

## Spec

| 发现 | 处理 | 复核 |
|---|---|---|
| 非法百分比被依赖钳制为实时 0% | 在归一化前对有界原始响应做严格校验 | fixed；别名、边界、超限、分块和取消验证通过 |
| 同账户更新凭据代次后丢失旧观测 | 按稳定账户身份保留最新有效观测，凭据校验仍独立保留 | fixed；不跨账户复用 |
| 临时悬停另一服务会丢失固定状态 | 分离固定服务与临时显示状态 | fixed；代码状态测试和真实双向操作通过 |

未发现新增可行动的 Spec 问题。代码审查者没有把主代理的 GUI 验证冒充自己的验证。

## 实际使用者复测

独立使用者：`hud-user`，同模型、同 thinking。实际使用隔离 GNOME 的真实额度源，不仅重跑既有测试。

| 发现 | 最终结论 |
|---|---|
| Tab 展开后直接 Enter 不能固定 | fixed；Claude、Codex 两侧原生操作均通过 |
| 跨服务临时查看丢失固定（与 Spec 重复） | fixed；两个方向均能恢复原固定服务 |
| 原生刷新反馈较弱 | fixed；实际显示“正在刷新…”并恢复观测时间 |
| 指针停在临时服务芯片上时，Esc 后重新打开 | fixed；两方向驻留 800ms 均保持关闭，原地点击与离开后重新悬停仍正常 |

最终定向截图位于 `artifacts/user-review-round3/`。使用者核对了指针坐标，原地点击阶段没有发送鼠标移动事件。没有修改登录、账号池、源码或主桌面。

## 自动检查

- Node / 合成测试：**36 通过，0 失败，0 跳过**。
- JavaScript、Python 语法检查及 GSettings schema dry-run 通过。
- Chrome CDP：真实鼠标和键盘检查通过，包含悬停桥、固定恢复、Esc、刷新、显示设置、未知/旧数据和窄视口。
- 原生 GNOME：真实账户、Tab/Enter、双向固定恢复、Esc 驻留、点击重开、设置、停用/启用、采集器清理通过。
- 第三轮冻结清单中的 35 个文件经两位审查者确认未变。本记录是检查完成后新增的说明文档。

## 未验证边界

- 未做长期运行、原生多显示器/其他缩放、其他 GNOME 版本或 Wayland 验收。
- 未用真实账户故意制造额度耗尽、断网、授权失效或重置；相关解析和状态逻辑有合成测试，但不等于完成真实故障演练。
- 未触发真实的 90% 系统通知。
- 完整双向“Tab → Space”连续路径未全部验收。使用者记录过一次顶栏焦点入口异常，但没有稳定复现或确认归因，因此未列为已确认 HUD 缺陷。
- 频繁重启测试时，Claude 曾暂不返回额度。面板明确显示未知，正常轮询后曾恢复；不能保证每次查询都可用。

## 环境说明

早期搭建隔离环境时，D-Bus 激活服务继承环境的问题导致主桌面动画开关被临时关闭。该开关现已设为开启，原有三个系统扩展仍启用。随后增加了 Shell / AT-SPI / dconf 的进程归属检查，后续原生测试通过该检查后才操作。

没有自动重启主桌面。HUD 不增删或切换登录，不实现 `/codex_pool use`；Claude CLI 仍按自身机制管理令牌刷新。
