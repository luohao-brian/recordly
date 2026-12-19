# 本机版使用说明

## 本机版（macOS、Linux 和 Windows）

应用启动后显示「你的项目」。点「新建录制」打开控制条，选择窗口、区域或屏幕。录制结束后进入时间线，可编辑场景、光标、缩放和字幕，导出视频。点「主页」返回项目列表。

录制、剪辑、添加字幕和导出可直接在本机完成，无需登录或配置模型。自动转写需要另行准备兼容的本地模型。此构建关闭云分享、自动更新和远程资源访问。保留工程引用的原片及光标文件，否则无法重剪。

- 开发者在仓库根目录运行 `npm run build:local`。初次构建需要安装依赖。保存工作并退出应用后运行 `npm run install:local`。在原用户下[原位升级](README.md#安装与升级)会沿用各客户端授权，包含 Linux 和 Windows 云桌面的 CLI 和 MCP。macOS 同时核对主程序和录制助手签名。
- Linux 从应用菜单打开 Recordly。Windows 从开始菜单打开 Recordly Local。录制前先打开控制条，保持目标在前台。麦克风、系统音频和摄像头默认应关闭。
- macOS 应用位于 `/Applications/Recordly.app`。首次录屏请在「设置 → 权限」操作。录屏与辅助功能由 macOS 分开管理。
- 默认资料库在 `~/Movies/Recordly`，其中 `Media/Projects` 保存工程，`Media` 保存原片，`Exports` 保存导出的视频和图片。已有资料库可以在用户配置目录的 `library.json` 中通过 `root` 指定绝对路径，设置后重启。
- 在「设置 → Agent 接入」为每个客户端分别授权。连接「本机命令行」后运行 `recordly doctor`。详见 [Skill](./skills/recordly/SKILL.md) 和 [MCP 接入说明](./services/recordly-mcp/README.md)。

## 验证前台录制、缩放和波纹

使用不含私人内容、有持续动画和三个相隔较远按钮的窗口。录制期间关掉音频和摄像头。只选择这个窗口。用 `recordly doctor` 核对连接和资料库，再按 [Skill](./skills/recordly/SKILL.md) 的平台步骤操作。

1. 用 `recordly record 6 -` 从标准输入读取 UTF-8 的窗口参数，核对工程和原片都已保存。用 `check_video` 检查时长、画面和音轨。
2. 在同一个 MCP 会话内，依次用 `list_windows`、`start_recording`、`recording_status`、`stop_recording` 录制约 40 秒。查询和开始都指定 `background: false`。让目标窗口保持在前台，依次单击三个按钮，每次间隔至少四秒。
3. 检查按钮状态、光标轨迹中三组按下与松开事件、工程中的镜头及其焦点。用 `inspect_project` 读取已保存的工程。需要生成镜头时，在副本中使用 `edit_timeline` 的 `auto_zoom`，避免覆盖手动镜头。
4. 在 Linux 本地 X11 下选择单个窗口，关闭系统音频。检查原片中没有系统箭头，`showCursor` 为 `true`，平滑指针落在刚才的按钮上。旧工程和浏览器录制的原片可能已带系统箭头，这时让 `showCursor` 保持 `false`，避免双指针。
5. 先导出原工程。用 `save_edited_copy` 创建副本，将 `changes` 设为 `{"cursorClickEffect":"none"}`，再创建另一份副本，同时设 `showCursor` 为 `false`。用 `inspect_project` 确认副本的片段和镜头与原工程相同。每次打开工程后，等 `get_editor_state` 返回 `ready`，再用当前版本调用 `export_mp4`。三份导出使用相同分辨率和帧率。对比指针运动、波纹消退和缩放焦点，确认原工程版本未变。

### Linux X11 帧率回归

测试窗口应持续显示可辨认的帧编号。分别记录原片和 60 fps 导出视频的解码帧数、首尾时间戳、相邻帧间隔和帧编号。平均帧率按「帧数减一」除以首尾时间差（秒）计算。另统计不同画面的数量。窗口本身的刷新速度会影响后一个指标。缩放期间若计数区离开画面，只比较可见区间。

暂停数秒再恢复，检查暂停期间的画面和鼠标事件都未进入成片。录制片段使用每秒 60000 个时间单位，每个采集周期正好占 1000 个单位。检查拼接处时间戳严格递增，非缩放区段导出帧编号与原片对应。同一幅画面可以持续多个采集周期，导出时应保留它的时长。

完整构建、同步与发布说明见 [项目首页](README.md)。
