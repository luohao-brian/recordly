# 本机版使用说明

## 本机版（macOS、Linux 和 Windows）

应用启动后显示「你的项目」。点「新建录制」打开控制条，选择窗口、区域或屏幕。录制结束后进入时间线，可编辑场景、光标、缩放和字幕，导出视频。点「主页」返回项目列表。

录制、剪辑、添加字幕和导出可直接在本机完成，无需登录或配置模型。自动转写需要另行准备兼容的本地模型。此构建关闭云分享、自动更新和远程资源访问。保留工程引用的原片及光标文件，否则无法重剪。

- 开发者在仓库根目录运行 `npm run build:local`。初次构建需要安装依赖。保存工作并退出应用后运行 `npm run install:local`。macOS 安装脚本校验签名，保留原有签名身份和应用数据。
- Linux 从应用菜单打开 Recordly。Windows 从开始菜单打开 Recordly Local。录制前先打开控制条，保持目标在前台。麦克风、系统音频和摄像头默认应关闭。
- macOS 应用位于 `/Applications/Recordly.app`。首次录屏请在「设置 → 权限」操作。录屏与辅助功能由 macOS 分开管理。
- 默认资料库在 `~/Movies/Recordly`，其中 `Media/Projects` 保存工程，`Media` 保存原片，`Exports` 保存导出的视频和图片。已有资料库可以在用户配置目录的 `library.json` 中通过 `root` 指定绝对路径，设置后重启。
- 在「设置 → Agent 接入」为每个客户端分别授权。连接「本机命令行」后运行 `recordly doctor`。详见 [Skill](./skills/recordly/SKILL.md) 和 [MCP 接入说明](./services/recordly-mcp/README.md)。

## 验证前台录制、缩放和波纹

使用不含私人内容、有持续动画和三个相隔较远按钮的窗口。录制期间关掉音频和摄像头。只选择这个窗口。用 `recordly doctor` 核对连接和资料库，再按 [Skill](./skills/recordly/SKILL.md) 的平台步骤操作。

1. 用 `recordly record 6 -` 从标准输入读取 UTF-8 的窗口参数，核对工程和原片都已保存。用 `check_video` 检查时长、画面和音轨。
2. 在同一个 MCP 会话内，依次用 `list_windows`、`start_recording`、`recording_status`、`stop_recording` 录制约 40 秒。查询和开始都指定 `background: false`。让目标窗口保持在前台，依次单击三个按钮，每次间隔至少四秒。
3. 检查按钮状态、光标轨迹中三组按下与松开事件、工程中的镜头及其焦点。用 `inspect_project` 读取已保存的工程。需要生成镜头时，在副本中使用 `edit_timeline` 的 `auto_zoom`，避免覆盖手动镜头。
4. 先播放原片，确认是否已录入系统箭头。桌面录制沿用编辑器的点击效果设置。需要波纹时，给 `save_edited_copy` 传入原工程的 `name`、刚读取的 `revision`、新 `title` 和 `changes` 值 `{"showCursor":false,"cursorClickEffect":"ripple","cursorClickBounce":0}`。原片已带箭头时保持 `showCursor: false`，只叠加波纹。原片没有箭头时改为 `true`，用轨迹绘制光标。核对副本沿用原片、保留了缩放时间与焦点，原工程版本未变。
5. 分别打开两个工程，等 `get_editor_state` 返回 `ready` 后，使用各自的实时版本调用 `export_mp4`。按相同设置导出并用 `check_video` 核对成片。原生比例下，1080p 档的长边为 1920 像素，短边等比例向下取偶数。对照点击前后的画面，确认焦点、波纹出现和消退的时机。

完整构建、同步与发布说明见 [项目首页](README.md)。
