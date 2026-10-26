# 验证记录 · 2026-10-23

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
