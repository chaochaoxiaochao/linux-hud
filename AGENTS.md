# AGENTS.md

## 项目边界

本项目是 GNOME 原生顶栏额度 HUD。开始任务先读 `README.md`。
查历史验证、已知限制或旧审查结论时，读 `docs/verification.md`；历史通过不等于本次通过。

- 正式运行只展示真实来源：pi Codex 多账号池，以及 pi-claude-code 使用的 Claude Code 登录。
- 账户数量、窗口、重置时间从来源读取。演示数据只用于明确标注的浏览器预览。
- HUD 只读监控；账户增删、登录和 `/codex_pool use` 继续由原工具管理。
- “最近使用”是机器级的最近成功请求记录，不是某个 pi 会话的实时活动账号。
- 未知、过期、查询失败、等待重置分别明确表示；未知不能当作实时 0%。
- 同账户可以保留旧观测；不同账户不能复用观测。凭据代次不等于账户身份。
- 凭据、请求头、原始响应和敏感错误留在后端，不能进入 UI、日志、截图或发布物。
- Codex 刷新令牌仍由 pi 管理；Claude 令牌仍由官方 CLI 管理。额度查询不发送模型提示词。
- HUD 字体单独调整。全局字体、分辨率和桌面缩放只有得到用户明确许可才修改。

支持范围以 `extension/metadata.json` 和安装器检查为准。支持新 GNOME 版本时，
先完成模块/API 迁移与原生验收，再扩大声明；不能只改 `shell-version`。

## 运行模型：后台与顶栏分开

- **后台**：systemd 用户服务 `pi-quota-hud.service`，入口 `src/collector.mjs --serve`。
  登录图形会话后自启动，退出图形会话时停止。不是未登录开机服务，不需要 sudo 或 linger。
- **顶栏**：GNOME 扩展 `pi-quota-hud@local`。由 GNOME 加载，通过私有 Unix socket 订阅后台。
  停用顶栏不停止后台；后台重启后顶栏自动重连。不要再由扩展启动第二个采集器。
- **`npm start`**：便利包装，检查/启动后台并启用扩展，然后退出。不是另一个常驻后台。
  服务已运行时，直接启用扩展即可，不要要求用户再“启动一遍后台”。

```sh
# 后台
systemctl --user status pi-quota-hud.service
systemctl --user restart pi-quota-hud.service
journalctl --user -u pi-quota-hud.service -n 30 --no-pager

# 顶栏；首次发现或 JavaScript 更新可能先需要重载 Shell
gnome-extensions enable pi-quota-hud@local
gnome-extensions disable pi-quota-hud@local
```

路径由 XDG 环境和安装器决定，默认值与管理命令见 `README.md`。
通信使用用户运行目录内的 Unix socket；维持目录 0700、socket 0600。
只接受现有白名单控制命令，不新增任意脚本执行或不必要的网络监听。

## 后续 feature 开发

1. 明确需求、影响层和验收路径。涉及写凭据、切换账号、远程访问或全局设置时先确认新边界。
2. 阅读受影响接口、实现及调用者，再改代码。若目录已纳入 Git，多文件功能先确认是否使用 worktree；
   已在 linked worktree 则不重复询问。目录未纳入 Git 时，不虚构 diff、commit 或远端。
3. 在现有层内实现最小改动：
   - `src/`：真实额度读取、归属与有效性、监控、通知、私有 socket。
   - `extension/`：原生控件、显示设置、GNOME 生命周期。
   - `ui/`：演示预览；共享展示和菜单规则复用 `extension/` 中的纯逻辑。
   - `scripts/`：安装、systemd 单元生成、启动和验证工具。
4. 缺陷先留下可运行的失败复现，再修复。新增 provider 需验证真实授权来源、账户身份、单位、
   窗口和失败状态；OpenAI 协议兼容不代表余额接口兼容。
5. 执行本次相关检查，记录结果和限制，再更新用户文档。没有真实运行的验证必须标为未验证。

## 验证门槛

- 非文档改动运行 `npm test`。使用当前输出报告通过、失败和跳过数量，不复制历史数字。
- 修改 JavaScript 后运行相应 `node --check`；schema 改动运行
  `glib-compile-schemas --strict --dry-run extension/schemas`。
- 修改服务生成器后验证生成的实际单元：
  `systemd-analyze --user verify <实际安装的-unit-path>`。
- 前端改动加载 `web-browser` skill，用真实 Chrome CDP 点击、键盘操作并截图。
  预览启动和浏览器检查命令见 `package.json`；端口冲突时使用独立 CDP 端口，不接管未知浏览器。
- GNOME 交互改动还需原生测试，浏览器预览不能代替。覆盖悬停桥、图钉、跨服务恢复、
  Tab/Enter、指针驻留时 Esc、设置及关闭后的重新打开。
- 后台/IPC 改动覆盖：UI 停用仍采集、服务 stop/start、断开提示和重连、过期与未知状态、
  取消在途请求、子进程清理、重复进程及 socket 权限。
- 原生自动化只操作隔离桌面。先设置独立的 DISPLAY、会话 D-Bus、XDG 配置/缓存及 XAUTHORITY；
  在导入 pyatspi 或发输入前调用 `scripts/native_guard.py` 的 `ensure_isolated_session()`。
  校验失败就停止，不绕过。仅有 `DISPLAY=:99` 不足以证明隔离。
- 测试可能与正式面板共用用户服务。记录并恢复修改过的偏好，包含“未显式设置”状态；
  未经允许不停止主桌面、不制造真实登录失效、不发送付费模型请求。
- 收尾只清理自己创建且确认身份的测试进程。用户要求运行的正式服务保留。

用户要求 Herdr review / 使用者测试时，按其指定的 pane 数量、模型和职责派发。
代码审查与实际使用结论分开；修复可复现发现后针对性复核，不把静态审查写成 GUI 验收。

## 发版

“发版”先确认是**本机部署**还是**对外发布**。当前有本机安装器；`private: true`，
没有约定的公开发布流水线、下载包或自动更新器。缺少这些时先说明，不编造发布命令或链接。

1. 确定发布范围、目标 GNOME 版本和未验证边界。发布版本修改 `package.json` 时同步 lockfile；
   GNOME 扩展发布递增 `extension/metadata.json` 的整数 `version`，不把它当 SemVer 字符串。
2. 完成本次相关验证；凭据、账号池数据、`.tmp/`、测试截图及带私密数据的报告不进入公开发布物。
   发布截图先确认脱敏。依赖按 lockfile 安装，安装时使用 `--ignore-scripts --legacy-peer-deps`。
3. 更新 `README.md` 的用户步骤及 `docs/verification.md` 的本次证据、限制和必要迁移说明。
   明确源码版本、实际安装版本和已加载版本是否一致。
4. 需要部署时走下节流程；区分文件部署和已加载版本，Shell 重载按其中的授权与检查执行。
   若对外发包，先确定真实的分发方式，再验证发布包能独立安装；
   本机源码运行通过不等于发布包通过。
5. 标签、推送、公开上传和 npm 发布依照用户明确授权执行。没有远端或发布权限时报告阻塞，
   不把本机安装、服务 running 或打了标签称为“已公开发布”。

## 本机更新与生效

源码目录不是安装目录。**修改源码或重启服务本身不会部署新代码**。
安装器会复制完整扩展和后端、编译 schema、更新用户单元、daemon-reload 并启用/启动服务；
升级现有安装时也会停用顶栏。

1. 安装前确认运行版本与自定义路径变量，需要回滚时先备份完整安装树及实际用户 unit。
   安装器的临时备份成功后会删除，不能把它当作持久回滚方案。
2. 依赖变化时先按 lockfile 安装：

   ```sh
   npm ci --ignore-scripts --legacy-peer-deps
   ```

3. 验证通过后部署：

   ```sh
   npm run install:gnome
   ```

4. 根据变更类型选择生效动作：
   - **仅后端或 unit**：安装器已启动新后台；检查服务和 socket。恢复被安装器停用的顶栏即可。
   - **仅 CSS**：部署后停用/启用扩展可重新加载样式，不需要为字体修改重启整个桌面。
   - **扩展 JavaScript、原生设置代码或模块**：GNOME 缓存代码，停用/启用不保证载入新版。
     提醒用户保存工作；X11 可用 Alt+F2 → `r` → 回车，其他会话用重新登录。
     未经许可不替用户重启 Shell。之后直接 `gnome-extensions enable pi-quota-hud@local`。
     用户明确授权代为重载时，先核对当前会话为 X11、会话 D-Bus 与 Shell 的 DISPLAY 一致，
     且现有 `org.gnome.Shell@x11.service` 正在托管该 Shell、`Restart=always`。
     还需检查该 unit 的 KillMode 和 cgroup 内其他进程；`control-group` 会在退出时连带清理
     挂在 Shell 下的 Fcitx / 搜狗或其他应用。发现此类进程时先告知影响，取得额外确认或改用
     用户手动 Alt+F2 → `r`；不能把 service 重启当成与 `r` 完全等价的无副作用热加载。
     条件及影响均确认后才可用
     `systemctl --user kill --kill-who=main --signal=SIGTERM org.gnome.Shell@x11.service`
     让原会话机制重启 Shell，不另启非托管窗口管理器；条件不成立时使用前述手动路径。
     等待新的 MainPID 和 active / running，恢复扩展并确认 ENABLED、扩展错误为空；
     对比 HUD 后台 PID、服务与 socket，分别记录重载和后台连续性，不以进程状态冒充 GUI 验收。
   - **schema 或偏好迁移**：重新编译部署并验证原生设置；保留现有用户值，迁移不兼容时先说明。
5. 检查后台 `active`、自启动 `enabled`、顶栏状态、真实账户、断开重连，以及安装文件是否匹配源码。
   若等待用户重载，交付中明确“后台已更新运行，顶栏待重载”，不要说全部已生效。
   Shell 重载后请用户确认搜狗等输入法仍能输入中文；异常先只读排查。
   修改输入法配置、自启动或重启输入法进程需另行确认，不作为 HUD 部署的隐含步骤。

后续登录应由 systemd 和 GNOME 各自自动启动；不要求用户每次登录运行 npm。
升级 Node/Claude 或迁移路径后，重新安装以刷新单元中的绝对路径。

回滚时恢复**匹配版本的完整安装树和 unit**，执行用户 daemon-reload 与服务重启；
扩展代码回滚仍需相应重载。验证真实账户和设置保留情况。回滚不恢复或覆盖认证文件。
