# 本机版使用说明

## 本机版（macOS、Linux 和 Windows）

应用启动后显示「你的项目」。点「新建录制」打开控制条，选择窗口、区域或屏幕。录制结束后进入时间线，可编辑场景、光标、缩放和字幕，导出视频。点「主页」返回项目列表。

录制、剪辑、添加字幕和导出可直接在本机完成，无需登录或配置模型。自动转写需要另行准备兼容的本地模型。此构建关闭云分享、自动更新和远程资源访问。保留工程引用的原片及光标文件，否则无法重剪。

- 开发者在仓库根目录运行 `npm run build:local`。初次构建需要安装依赖。保存工作并退出应用后运行 `npm run install:local`。macOS 安装脚本校验签名，保留原有签名身份和应用数据。
- Linux 从应用菜单打开 Recordly。Windows 从开始菜单打开 Recordly Local。录制前先打开控制条，保持目标在前台。麦克风、系统音频和摄像头默认应关闭。
- macOS 应用位于 `/Applications/Recordly.app`。首次录屏请在「设置 → 权限」操作。录屏与辅助功能由 macOS 分开管理。
- 默认资料库在 `~/Movies/Recordly`，其中 `Media/Projects` 保存工程，`Media` 保存原片，`Exports` 保存导出的视频和图片。已有资料库可以在用户配置目录的 `library.json` 中通过 `root` 指定绝对路径，设置后重启。
- 在「设置 → Agent 接入」为每个客户端分别授权。连接「本机命令行」后运行 `recordly doctor`。详见 [Skill](./skills/recordly/SKILL.md) 和 [MCP 接入说明](./services/recordly-mcp/README.md)。

完整构建、同步与发布说明见 [项目首页](README.md)。
