# Recordly 中文本地化

在 macOS、Linux 和 Windows 上录制应用窗口。支持独立鼠标轨迹的录制可按点击生成自动缩放镜头，也可以用 MCP 指定镜头。打开本地工程后，可以在时间线上剪辑、调节光标与点击波纹、添加字幕并导出视频。

本仓库是基于 [Recordly 社区项目](https://github.com/webadderallorg/Recordly) 主线及其原生 MCP 的本地化版本，保留 CUA 客户端接入。桌面应用、命令行、MCP 服务和 Skill 都在同一个项目里开发、构建和提交。

## 本地构建

准备 Git 2.43+、Python 3.10+、Node.js 24 和 npm。在目标系统上原生构建。第一次还原和构建需要联网获取公开社区源码及依赖，并在本机编译禁用网络协议的 FFmpeg。

| 系统 | 额外构建要求 | 安装目录 |
| --- | --- | --- |
| macOS arm64 | Xcode 命令行工具、pkg-config | `/Applications/Recordly.app` |
| Linux x64 | GCC、G++、GNU Make、NASM、pkg-config、Perl、binutils、XCB 与 XCB SHM 开发包（Ubuntu 的 `libxcb1-dev`、`libxcb-shm0-dev`）和 Electron 桌面依赖。限制用户命名空间的系统还需要系统管理的 Chromium 沙箱 | `~/.local/opt/recordly` |
| Windows x64 | 从带有 MSVC 和 Windows SDK 的 x64 开发者命令行启动。媒体工具需要 MSYS2 UCRT64 的 GCC、NASM、pkgconf 和 MSYS 的 Bash、Make、Perl、diffutils、tar、gzip、xz。自定义安装路径用 `RECORDLY_MSYS2_ROOT` 指向 MSYS2 根目录 | `%LOCALAPPDATA%\Programs\Recordly Local` |

~~~sh
git clone https://github.com/luohao-brian/recordly.git
cd recordly
npm run setup
npm run build:local
~~~

构建脚本会安装缺失的依赖。无法直接访问社区仓库的构建机，可将 `RECORDLY_RESOURCE_ARCHIVE` 指向仅含锁文件中 `local_files` 路径的 ZIP。脚本会验证资源路径与 Git 内容哈希。依赖包、Electron 和编译 FFmpeg 所需的源码需另行准备。

Windows 的录制、鼠标监测和 GPU 导出程序从本地源码编译到 `.tmp/local-native`，打包时校验构建清单，上游锁定文件原样保留。Linux 的自动化窗口录制以 X11 为准。Wayland 需要通过系统选择器授权，独立鼠标轨迹依赖可选的 PipeWire 组件。Linux 和 Windows 的本机包没有内置 Whisper。

Linux 本机版在本地 X11 会话录制单个窗口且关闭系统音频时，使用内置的离线 FFmpeg 按窗口 ID 取帧，目标为 60 fps。安装 `xwininfo`（Ubuntu 的 `x11-utils`）用于读取窗口几何信息，`xdotool` 可在鼠标静止时读取起始位置。已编译旧版的用户需要重新构建媒体工具和应用。原片不含系统箭头，编辑器依据独立轨迹绘制平滑指针、波纹和自动缩放。保持窗口大小不变，避免最小化或遮挡。实际更新速度取决于应用绘制、桌面合成和硬件负载。

录制显示器、区域或系统音频时沿用原有路径。需要诊断兼容性时可设置 `RECORDLY_X11_CAPTURE=0` 重新启动应用，恢复浏览器录制。旧工程的指针显示设置保持原样。

### 安装与升级

在原桌面、原用户下完成构建，保存工程并退出应用，再运行 `npm run install:local` 原位升级。CLI、MCP 和已接入的客户端沿用各自的授权和范围。已撤销的授权保持撤销。安装器只替换程序、启动器和配套文件，保留原版本备份。

安装器在替换前后比对用户授权和资料库配置，用新版 CLI 离线核对每个客户端的程序路径、服务入口、连接地址和授权范围。检查失败时回退程序，保留用户当前配置。检查无需启动录屏，不会向客户端配置、安装清单或备份写入令牌。

- macOS 沿用主程序与录制助手的签名身份。原签名缺失或身份发生变化时停止升级。录屏、辅助功能、摄像头和麦克风授权由 macOS 管理。
- Linux 和 Windows 沿用当前用户的配置目录、应用位置与命令行入口。Windows 本机构建未签名。系统撤销的权限、换用户和 Wayland 每次选择共享窗口仍受系统控制。

在 my-cua 的 Windows 和 Linux 桌面上，安装器保留用户软件清单中的 Recordly 和 MCP 入口，内容相同时保留原登记。旧版本可在同一源码目录运行 `npm run register:local` 补登记，再查询 `environment_software`。首次使用仍需在应用中授权命令行。升级不修改 Access Hub 或其他云电脑。

退出应用后运行 `npm run uninstall:local` 移除应用、内置 MCP、CLI、桌面入口、配套技能和用户安装记录。检测到外部文件被修改时停止。工程、素材、用户偏好和自行配置的第三方客户端保留。

### 录制与剪辑

1. 打开应用，进入「设置 → 权限」管理录屏和辅助功能。macOS 需要录屏授权，辅助功能可选。录制时若无法监听鼠标事件，将按键状态采样，极短点击可能遗漏。选择「新建录制」，指定要录制的窗口。需要真实鼠标轨迹时保持目标应用在前台。
2. 停止后进入时间线。先完成裁剪和变速，再根据点击生成自动缩放。需要保留全局信息的镜头可以单独调整焦点和倍率。
3. 默认资料库是 `~/Movies/Recordly`。工程引用原片与轨迹文件，重剪需要保留它们。已有资料库可以通过本机配置指定，见[使用说明](README.zh-CN.md)。

录制和剪辑无需登录或模型密钥。桌面端关闭云分享、自动更新与远程资源加载。本地转写需要另行准备兼容的模型。客户端收到的内容由各自的模型和数据策略管理，请按任务需要对可信客户端授权。

### CLI、MCP 和 Skill

在「设置 → Agent 接入」中连接「本机命令行」或需要的 MCP 客户端。每个客户端可以单独撤销。连接后可检查授权及实际可用工具。

~~~sh
recordly doctor
recordly list
~~~

Linux 和 macOS 的命令位于 `~/.local/bin`，Windows 位于 `%APPDATA%\npm`。如果目录不在 PATH 中，请使用完整路径。Linux 和 Windows 先打开「新建录制」控制条。使用 MCP 录制前台操作时，在 `list_windows` 和 `start_recording` 两步都使用 `background: false`。详见 [MCP 使用说明](services/recordly-mcp/README.md) 与 [录制 Skill](skills/recordly/SKILL.md)。

### Windows 远程终端启动

从 PowerShell 或 CUA 的短时终端打开桌面版时，运行 `recordly open`。启动器在创建桌面进程之前就禁止 Electron 连接当前控制台，命令返回即可结束终端。桌面就绪后运行 `recordly doctor` 检查 `desktop.connected`。启动命令不打开工程、不申请权限，也不启动录制。

从开始菜单或直接运行 `Recordly.exe` 时，桌面主进程也会在初始化时脱离控制台。Windows 关闭伪控制台时会向仍连接的应用发送关闭事件，因此终端需要立即退出时优先使用 `recordly open`。CLI 和 `recordly serve cli` 保留标准输入输出，MCP 客户端控制各自服务进程的生命周期。

## 在同一目录维护

直接编辑 [界面](src)、[桌面端](electron)、[CLI 与 MCP](services/recordly-mcp) 和 [Skill](skills/recordly)。本地修改用普通的 `git diff`、`git add`、`git commit` 和 `git push` 管理。新增文件和修改社区代码都只需维护一份源码。

| 在项目根目录运行 | 用途 |
| --- | --- |
| `npm run setup` | 校验并按需补齐固定版本的本地文件 |
| `npm run dev` | 启动开发环境，需先安装构建依赖 |
| `npm run typecheck` | 检查类型 |
| `npm test` 和 `npm run test:mcp` | 测试桌面端和 MCP |
| `npm run test:maintenance` | 用临时仓库验证合并、资源保护和发布检查 |
| `npm run check:compat` | 对照锁定的社区 MCP 工具、参数、行为标记和导出源码 |
| `npm run sync:check` | 验证社区提交、合并树、源码覆盖范围和本地资源 |
| `npm run sync` | 对社区最新版试合并，显示变更统计 |
| `npm run sync -- --write` | 将通过检查的候选合并写回工作区，保留人工审阅及提交步骤 |

### 同步社区

[版本锁](upstream.lock.json) 固定含原生 MCP 的社区主线、源码树和本地资源的 Git 对象 ID。首次准备环境时，同步工具在临时目录读取上游快照，只补齐锁内指定的未跟踪文件。包括图像、字体、原生程序、上游专用服务和包含路径或凭据样例的测试文件。下载内容会按哈希核对，已有本地修改会受到保护。临时目录使用完即释放。

更新时，以旧版社区源码为共同基线，合并当前项目与新社区版本。新增本地文件随项目保留，修改过的代码走 Git 三方合并。遇到合并冲突、脏工作区或已修改的本地资源，会在写入前停止。

[每周检查](.github/workflows/upstream.yml) 在周一 03:17 UTC 读取社区 main，也可以在 Actions 手动运行。相同提交直接结束。发现更新后，先在只读任务中合并候选并运行[现有 CI](.github/workflows/verify.yml)。通过后从个人 main 重新生成候选，核对源码树和主线版本，再推送按两端提交命名的分支。重试复用相同分支。冲突或检查失败时保留当前版本，按失败日志处理。

工作流默认用 GitHub 内置身份申请草稿 PR。仓库限制 Actions 创建 PR 时，运行摘要提供对比分支的链接。需要自动提交草稿时，可为本仓库单独提供有读取源码和写入 PR 权限的 `RECORDLY_SYNC_TOKEN`。候选需人工审阅后合入，安装由用户单独执行。

社区负责录制和编辑命令、参数、权限分类、渲染和编码。CUA 适配层负责绑定现有客户端授权、限制图片和字幕读取、保留离线策略、连接本地录制窗口和注册启动器。新增命令需核对用途和权限后加入准入清单。社区提供等价实现时，先移除对应适配，再核对旧客户端的调用和工程能正常使用。

建议先提交本地工作，再运行 `npm run sync -- --main-only` 试跑。写入时使用输出的完整主线提交 ID。

~~~sh
npm run sync -- --main "$MAIN_SHA" --main-only --write
git status --short
git diff
npm run sync:check
npm ci --prefix services/recordly-mcp --ignore-scripts
npm run check:compat
npm run test:maintenance
~~~

需要离线使用时，`setup`、`sync:check`、`check:compat` 和指定了提交 ID 的 `sync` 都支持追加 `--repo` 指向已有社区克隆。

### 发布保护

安装 Gitleaks 8.30+ 和支持命名钩子的 Git 后，在每个新克隆执行 `npm run guard:install`。更新检查脚本后再执行一次以刷新本机副本。配置 GitHub noreply 提交邮箱，提交前核对 `git diff --cached`，推送前可用 `npm run audit:publish` 检查所有可达提交。

- [忽略规则](.gitignore) 覆盖截图、视频、光标轨迹、录制回执、日志、签名文件、授权配置和本机密钥。
- [提交与推送检查](scripts/publication_guard.py) 直接读取暂存的 Git 对象及历史版本，拦截强制添加和先加入再删除的敏感文件。
- [持续集成](.github/workflows/verify.yml) 从干净检出验证隐私规则、上游还原、类型及核心测试。

使用 `git clean -x` 会移除被忽略的本机文件，请将私人素材和签名身份保存在项目之外。自动扫描仍需要配合人工审阅，尤其注意日志片段、测试数据与提交说明。

## 来源与许可

项目遵循 [GNU AGPLv3](LICENSE.md)，保留[上游商标说明](TRADEMARKS.md)和[第三方声明](THIRD_PARTY_NOTICES.md)。本机签名脚本参考了 Clipy Local，见 [Apache 2.0 许可与声明](docs/licenses/clipy)。本项目独立维护，未代表上游发布官方应用。
