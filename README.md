# LumeMusic 0.5.10

Windows x64、Android 与 iOS 三端发布的跨平台聚合播放器。项目使用 React 19、严格模式 TypeScript 5、Tailwind CSS 4、Vite、Tauri 2、Zustand + Immer、TanStack Query 和 SQLite。页面展示的十首器乐曲在设备上合成。歌名、艺名、专辑和插图是为这个项目创作的演示内容。

![Windows 测试版截图](docs/windows.png)

## 从这里开始

LumeMusic 账号支持加密资料库同步。新版客户端固定连接 103.185.249.95，注册时可点击「获取邀请码」自动填入一次性邀请码。已有服务器需要先[更新账号服务](server/README.md)。

Windows 安装了 WebView2 Runtime 后可以直接运行发布目录中的 `LumeMusic.exe`。当前构建没有代码签名。首次使用可在首页点击「立即播放」验证离线音频。按 Ctrl+K 聚焦搜索，按空格播放或暂停，点击底部封面查看频谱和歌词。播放页右上方可以关联本地 LRC、YRC 或 KRC 文件。点击时间轴可跳转，点击歌词行可定位到对应时间。

「本地音乐」接受多选文件，将音频副本保存在当前客户端的 IndexedDB 中，按文件名、大小和修改时间区分文件。按「歌手 - 歌曲名」命名可以自动拆分歌手。软件不修改原始音乐文件。SQLite 存储歌单、收藏、历史、歌词、插件及偏好。Windows 正式版数据库位于应用配置目录下的 `com.lumemusic.player/lumemusic.db`。

源码、问题反馈和下载地址见 [Zero-zl-0/LumeMusic](https://github.com/Zero-zl-0/LumeMusic)。

## Android 后台播放

播放后可在通知栏和锁屏媒体卡片上切换上一首、暂停或继续、切换下一首。支持进度条的系统界面还能直接拖动定位。点击卡片可回到 LumeMusic，在播放页打开「通知栏歌词」可显示当前歌词。卡片布局和可见内容取决于系统与锁屏隐私设置。

播放期间由 Android 前台服务管理播放器，已预载的下一首可直接接播。手动暂停一分钟后服务退出前台，系统可以回收空闲播放器。手动强行停止应用会结束播放。若锁屏时经常中断，可从「设置 → 常规 → 播放 → 后台播放 → 系统设置」进入应用信息，检查通知权限和电池限制。

## 0.5.4

### Windows、Android 和 iOS

- 网易云热榜会补取缺失的歌曲信息，跳过无法读取的单曲。刷新失败时保留本次使用中已加载的榜单。

### Android

- 在线播放时提前缓冲当前歌曲和已预载的下一首，网络中断后尝试续传。频繁切歌可能增加流量消耗，音频临时文件随播放会话释放。
- 允许降低音量的通知不再暂停音乐。来电等临时中断期间保留播放服务，音频焦点恢复后继续播放。
- 运行日志区分音频焦点变化、输出设备断开、分段读取失败和解码异常。

## 0.5.3

### Windows、Android 和 iOS

- 在「设置 → 版本与关于 → 检查更新」中查看最新版本的更新内容和发布日期。已是最新版或暂时没有本平台安装包时也可以阅读。

### Android

- 通知栏和锁屏媒体卡片支持上一首、播放或暂停、下一首和进度调节。
- 由原生前台服务管理后台播放和预载切歌，增加系统电池与通知设置入口。
- 手动检查更新时可先阅读更新内容，再决定是否安装。启动时仍遵循自动更新设置。

## 0.5.2

### iOS

- 改用原生播放器解码和播放音乐，减少锁屏切歌和返回前台时的音频加载超时。
- 已预载的下一首可直接接播，返回应用时同步歌曲和实际进度。
- 优化来电中断、耳机断开和恢复播放时的处理，细化音频故障日志。

## 0.5.0 修复了一些bug

- 修复旧版导入的网易云等歌单缺少 VIP 标记时，开启「仅播放 VIP 歌曲时使用洛雪音源解析」后这些 VIP 曲目无法播放：缺少 VIP 标记的曲目现在先尝试平台公开音源，没有可用地址时再回退洛雪音源；显式标记为非 VIP 的曲目行为不变。
- 修复 iOS 点击播放后停在 0 秒无法播放：iOS 的 WKWebView 媒体元素无法稳定读取自定义协议的分段响应，iOS 改回通过 `media_bytes` 整首缓冲后再播放（与加入分段流式播放前的路径一致），Windows 与 Android 继续使用分段会话。
- 修复移动端开启 VPN 后无法播放在线音乐：系统 VPN（Clash/Mihomo、Surge、Shadowrocket 等的 fake-IP 或局域网 DNS 中继）常把域名解析为 198.18.x.x 等保留地址，原来的公网地址校验会拦截所有请求。Android 与 iOS 现在交给系统解析器按当前网络逐次解析，不再固定缓存解析结果；Windows 保留原有的公网地址校验与固定。

## 查看和导出运行日志

在 Windows、Android 或 iOS 上打开「设置 → 运行日志」。最新记录排在最前面，列表顶部每 3 秒自动检查更新。可以按级别、模块和关键词组合筛选。排查播放缓慢时，可以搜索同一个播放编号（例如 `播放 #3`），查看取址、预载、换源和开始播放的耗时。播放编号在每次启动后重新计数。

点击「导出全部」可保存一份 UTF-8 文本，包含当前保留的全部可读记录，不受筛选和分页影响。界面显示本地时间，导出使用 UTC 时间。Windows 保存到系统下载目录，Android 保存到「下载 / LumeMusic」，iOS 保存到「文件」App 的 LumeMusic 文件夹。操作完成后页面会提示保存位置。

运行日志只保存在本机。客户端使用两个最大 256 KiB 的文件轮换记录，写入失败时会提示并在内存中临时保留最近 500 条未写入的记录。日志包含应用版本、平台、操作、错误分类和耗时，不保存搜索词、曲名、登录凭据、完整网址、请求正文或本地文件路径。点击「清空日志」并确认后会删除当前和历史运行日志，保留已导出的文件、播放历史和歌单。后续操作仍会产生新记录。

## 播放体验更新（开发版）

- Windows、Android 和 iOS 默认开启四个官方音源和九个内置 LX 音源，在线音质首选 320k。原有的「仅播放 VIP 歌曲时使用洛雪音源解析」开关仍决定普通歌曲是否使用 LX。
- 点击播放页歌名旁的音质按钮，可选 128k、320k、FLAC 或 Hi-Res。播放时切换会保留进度，暂停时选择会在继续播放时生效。音源返回较低档位时，按钮下方显示音源报告的档位。下载音质单独设置。
- 在手机播放页左右滑动或点击底部按钮，按顺序切换封面、歌词、评论和队列。拖动时间轴可快进或后退，拖动队列左侧手柄可调整顺序。
- 列表循环时，播放器会预载下一首在线曲目的开头。暂停、改序或切换音源后会取消失效的预载。同档 LX 音源按顺序错开启动，最多同时解析三个。
- 首次升级会恢复旧版默认关闭的七个内置音源，手动修改过这组开关的用户保留已有选择。旧版设置无法区分默认与手选的 Hi-Res，升级时统一切换为 320k，之后可随时改回。

## 0.4.7 播放性能优化与仅 VIP 歌曲使用 LX 解析

- 新增播放设置「仅播放 VIP 歌曲时使用洛雪音源解析」，默认开启。普通歌曲不再等待 LX 脚本，直接使用平台公开音源；仍可手动关闭该选项恢复所有歌曲优先尝试 LX，或开启「在线歌曲仅使用洛雪音源播放」让所有歌曲都走 LX。
- 三端播放预加载：当前歌曲开始播放约 1 秒后，后台解析并下载队列下一首普通歌曲；切歌时直接复用已下载的音频，不再重复请求平台和下载。预加载只保留一首、在暂停或切歌后自动取消，不会预载 VIP 歌曲或高音质 LX 大文件。
- 播放来源标签会同步显示「LX · VIP 优先」；搜索、下载和音源的音频响应缓冲也减少了不必要的内存复制。

## 0.4.6 网易云歌单同步、Android 滑动与 iOS 透明标题栏修复

- 修复网易云音乐网页登录后点击「我的音乐」无法同步歌单：歌单读取改为调用账号歌单 API，不再依赖易变的网页 DOM。
- 导入歌单弹窗新增提示：登录平台账号后，打开「我的音乐」即可自动导入自己的歌单。
- 修复 Android 发现音乐页面只能在每日推荐大卡片上左右滑动切换平台：改用触控事件并让平台页禁用手势冲突。
- 修复 Windows 端 QQ 音乐登录后显示昵称占位而不是头像：QQ 头像改用 q.qlogo.cn 规范域名并补充对应的请求来源。
- iOS 顶部标题栏改为完全透明的悬浮样式，不再使用磨砂背景，同时延伸覆盖系统状态栏安全区，让状态栏也随内容透明。

## 0.4.5 移动端滑动切换、透明标题栏与 iOS 后台播放修复

- 移动端音乐库的「我的歌单」和「精选歌单」卡片与发现音乐页面采用相同的紧凑尺寸和列数。
- 移动端各页面的顶部标题栏改为透明悬浮标题栏：标题和右侧按钮浮在内容上方，下滑时可以看到下层的歌单卡片。
- 发现音乐和排行榜支持左右滑动，在网易云音乐、QQ 音乐、酷狗音乐、酷我音乐四个平台之间循环切换。
- 修复 iOS 进入后台后歌曲暂停：iOS 播放改用原生 HTMLAudioElement 音频路径，不再经过会被 WebKit 后台挂起的 Web Audio 图；同时提前配置 AVAudioSession playback 类别。

## 0.4.4 移动端图标、QQ 登录与界面修复

- 修复 iOS 应用图标与 Android 不一致：iOS 图标改用 Android 图标相同的紫色背景，并在 CI 初始化 iOS 工程后复制到 AppIcon.appiconset。
- 修复 iOS 端 QQ 音乐网页登录时 QQ 登录二维码不显示：放行 QQ 登录使用的 graph.qq.com、xui/ui/ssl.ptlogin2.qq.com 等域名，并允许登录组件 iframe 加载。
- Android 与 iOS 登录平台账号成功后显示原生登录成功提示，不再只依赖网页内提示。
- 移动端底部导航「资料库」更名为「音乐库」。
- 三端发现音乐页的歌单卡片缩小，桌面端和移动端每行显示更多歌单；卡片补充显示作者、播放量和歌曲数量。

## 0.4.3 GitHub 镜像更新源与 iOS IPA 下载

- 新增「GitHub 镜像」更新源，Windows、Android 与 iOS 通用：在「设置 → 版本与关于」或更新弹窗中可以在「GitHub 官方」与「GitHub 镜像」之间切换。镜像模式通过 gh-proxy.com、gh-proxy.org、ghfast.top 等第三方 GitHub 加速服务并发获取最新 Release 信息和安装包，全部不可用时自动回退到 GitHub 官方源；下载完成后按 Release API 的 `digest`（SHA-256）字段校验安装包完整性。
- Android 下载更新时保留安装包原始文件名 `LumeMusic_<版本>_android.apk` 并交给系统安装器；Windows 更新流程保持不变。
- iOS 更新改为在应用内下载 IPA：更新弹窗现在提供「下载 IPA」，按所选更新源下载后通过本地 Swift 插件复制到「文件」App 的 LumeMusic 文件夹，并提示使用 AltStore、轻松签等工具签名安装。此前 iOS 检查更新不会匹配 iOS 安装包，只会提示前往发布页。
- 0.4.2 的 IPA 无法直接安装的原因：Actions 未配置 iOS 签名密钥，CI 走 `--no-sign` 生成的是未签名的 arm64 真机包，缺少 `LC_CODE_SIGNATURE`、`_CodeSignature/CodeResources` 与 `embedded.mobileprovision`，iOS 会拒绝安装未签名应用。要发布可直接安装的签名 IPA，请配置 `IOS_CERTIFICATE`、`IOS_CERTIFICATE_PASSWORD`、`IOS_MOBILE_PROVISION` 等签名 Secret（描述文件需包含目标设备 UDID）；也可以继续使用未签名 IPA 配合 AltStore、Sideloadly、轻松签等自签工具安装。
- 补充更新源、各平台安装包选择、文件名校验和摘要校验的 Rust 测试，以及 Windows、Android、iOS 更新流程与更新源参数的 Vitest 测试；修复浏览器冒烟测试中过期的内置音源、VIP 外链和移动端导航断言。

## 0.4.0 iOS 客户端与 IPA 发布

- 新增 iOS 端：使用 Tauri iOS 工程和本地 Swift 插件提供应用内平台账号 WebView 登录/歌单同步/每日推荐、下载与歌曲导出（保存到「文件」App 的 LumeMusic 文件夹）、后台音频、系统媒体信息和锁屏歌词；iOS 更新检查会跳转发布页。界面按 iOS 安全区和毛玻璃风格适配。
- CI 在 `xcode-27` 任务中初始化 iOS 工程并构建 IPA，Swift 插件由 Rust 构建脚本自动编译链接；生成的 `LumeMusic_<版本>_ios.ipa` 会随 Release 发布。配置 `IOS_CERTIFICATE`、`IOS_CERTIFICATE_PASSWORD`、`IOS_MOBILE_PROVISION` 后构建签名 IPA；未配置时构建未签名 IPA，真机安装前需要自行签名。

## 0.3.10

- Android 端检查到新版本后自动下载 APK 并打开系统安装界面，无需再手动点击「下载并安装」；可在「设置 → 版本与关于」关闭「检查到新版本后自动下载并安装」。Android 最终安装仍需系统确认。

## 0.3.9

- Android 底部导航改为悬浮胶囊卡片样式，页面入口调整为「发现 / 榜单 / 喜欢 / 歌单 / 设置」；「歌单」页展示我的歌单和默认精选歌单，不再默认空白。
- Android 设置页新增「账号与音源」分页，将四个平台的登录状态、登录入口、自动同步开关和音源选择/开关集中到设置内；底部导航不再保留独立的「音源」入口。
- 修复 PC 与 Android 端 QQ 音乐登录后不显示头像的问题：登录检测使用当前网页会话请求 QQ 音乐用户资料接口，读取头像和昵称；接口不可用时回退到 QQ 头像地址。头像地址统一转换为 HTTPS。

## 0.3.8 Android 功能对齐 Windows 端

- Android 端补齐与 Windows 端对应的功能：在应用内原生 WebView 中登录平台账号并同步歌单/账号每日推荐、下载管理（保存到系统下载目录 LumeMusic，支持音频校验、取消和打开下载目录）、应用内检查并下载新版 APK 后调用系统安装器、歌单导出到系统下载目录。平台账号登录信息和 Cookie 仍只留在应用的原生平台 WebView 中，不向播放器主页面或自定义音源暴露。
- Android 端播放时使用前台服务通知保持后台播放，并新增通知栏歌词；Windows 端的桌面歌词、关闭到托盘、窗口控制和全局快捷键在 Android 上分别对应通知栏歌词、后台播放通知、系统导航和应用内快捷键。

## 0.3.5 登录反馈更明显，发现音乐顶部新增每日推荐大卡片，内置音源

- 平台网页登录增加明显反馈：登录成功后会在平台网页窗口内弹出提示，窗口标题显示「请登录 / 已登录」，平台账号列表显示登录状态，主窗口也会提示返回「发现音乐」查看每日推荐。
- 「发现音乐」顶部新增账号每日推荐大卡片，直接展示歌单封面、歌曲数量与立即播放、查看歌单按钮；登录成功后自动刷新。网易云音乐和 QQ 音乐支持账号每日推荐，酷狗与酷我继续显示公开推荐。
- 软件内置 9 个 LX 音源：独家音源 v9、栖弦Dev1.1.2蛊、HYWmusic、K×H、豆包定制、星澜、屿溪、玉宁熙和长青。默认只开启独家音源 v9、栖弦和四个官方音源，其余内置 LX 音源默认关闭；音源管理按「已开启 LX → 已开启自定义 → 官方 → 未开启」排列，内置音源不可删除或覆盖。

## 0.3.4 实现当前登录账号的每日推荐功能

- 「发现音乐」新增当前登录账号的每日推荐（桌面端）：网易云音乐读取账号每日推荐歌曲，QQ 音乐读取「今日私享」每日歌单，需要先在「平台账号」中登录对应平台。数据在平台独立的网页登录窗口内获取，只向主窗口返回歌曲元数据，不暴露 Cookie 或登录凭证；酷狗、酷我网页登录暂不支持账号每日推荐，继续使用公开推荐歌单。

## 0.3.3 发现音乐接入各平台推荐歌单并升级到 0.3.3

- 「发现音乐」在原生客户端中展示网易云、QQ 音乐、酷狗和酷我的公开推荐歌单，支持切换平台、查看每日推荐歌单详情、立即播放和刷新；这些公开接口无需登录，浏览器预览继续显示离线演示内容。

## 0.3.2 快捷键、播放队列与数据标识更新

- 应用标识由 `com.glassmusic.player` 改为 `com.lumemusic.player`，SQLite 数据库名改为 `lumemusic.db`，浏览器本地键改为 `lumemusic-`，本地音频 IndexedDB 改为 `lumemusic-media`。Windows 桌面端首次启动会整体迁移旧标识目录中的配置、WebView 数据和平台登录数据，并重命名数据库；Android 包名变化后旧版数据不会自动迁移。
- 播放队列支持清空、批量选择和移除歌曲，以及长按歌曲、鼠标直接拖动或拖动手柄调整队列中的播放顺序；清空后或移除后队列为空时停止播放。
- 设置新增「快捷键」：可自定义播放/暂停、上一首和下一首快捷键，并可单独清除。桌面端在窗口失焦时也会全局生效，其他平台在应用内获得键盘焦点时生效；快捷键至少需要一个 Ctrl、Alt 或 Win/Cmd 修饰键，录制时按 Esc 取消。原有媒体键与空格播放/暂停保持可用。

## 0.3.1 Android 启动图标

- Android 启动器图标改用 LumeMusic 标志：使用自适应图标（白色声波前景与品牌紫背景），并保留圆角与圆形旧式图标供 Android 7 使用。删除 Tauri 模板自带的默认图标资源。

## 0.3.0 Android 客户端与双端发布

- 新增 Android 客户端。Tauri Android 工程位于 `src-tauri/gen/android`，使用 compileSdk 37、minSdk 24 和 NDK 27 构建，采用底部导航、迷你播放条和触屏布局；内容在状态栏和手势条之间按系统安全区避让。
- Android 版支持搜索、排行榜、歌单、本地音乐、评论、洛雪音源解析与播放、播放队列、音质、音量、交叉淡化和播放顺序。平台账号网页登录与歌单同步、账号每日推荐、下载管理、应用内 APK 更新、后台播放通知和通知栏歌词已在后续开发版补齐。
- Android 打开外部链接改为调用系统浏览器：关于作者的 GitHub 链接、VIP 曲目的官方歌曲页；评论按钮和评论里的「官方歌曲页」在 Android 也可用。桌面端仍然打开应用内平台窗口。
- 发布工作流改为 Windows 与 Android 两个构建任务，再由独立的发布任务汇总资产：Windows 安装包 `LumeMusic_<版本>_x64-setup.exe` 和通用 APK `LumeMusic_<版本>_android.apk`（arm64-v8a、armeabi-v7a、x86、x86_64），以及合并后的 `SHA256SUMS.txt`。APK 使用保存在仓库 Secret 中的固定签名密钥，可覆盖升级。
- 0.3.0 版自动更新当时只支持 Windows；Android 端的应用内更新在后续开发版补齐。新增 mobile.rs 与 platform.rs 共用平台页面地址和链接校验；补充 Android 构建所需的 `tauri-plugin-opener` 依赖。

## 0.2.12 Windows 歌单封面补齐

- 网易云搜索接口只返回专辑封面 ID 而不返回封面地址，导致搜到的歌曲以及由它们加入歌单、收藏、最近播放的曲目没有封面。搜索结果现在通过歌曲详情接口补齐封面和音质大小。
- 已保存但缺少封面的曲目在列表、播放队列、底部播放器和听歌页显示时按平台重新获取封面并缓存：网易云使用歌曲详情，QQ 音乐用专辑 mid 拼接封面地址，酷狗和酷我使用对应接口。QQ 曲库中确实没有专辑的歌曲仍显示默认图标。
- 新增缺失封面补齐与平台封面解析的单元测试，并同步更新搜索响应测试的模拟数据。

## 0.2.11 Windows 窗口四角与弹窗滚动修复

- 移除 Windows 的 Mica 与 Acrylic 系统背景。窗口四角改为透明显示桌面，页面底色改为不透明，统一深浅两套配色，不再在圆角外露出浅色系统背景的白边。听歌页与主界面的圆角状态一致，最大化时仍取消圆角。
- 弹窗（设置、音源管理、播放队列、评论、导入歌单等）的标题栏与右侧关闭按钮固定，只有内容区域滚动，滚动内容不会再把标题一起带走。

## 0.2.10 Windows 听歌页与歌曲评论

- 听歌页改为唱片转盘：封面印在唱片上随播放旋转，暂停时停转，唱臂按播放进度移动，下方显示歌曲、歌手、专辑、音量和播放控制。只有开启「背景和封面动效」且系统未启用减少动态效果时才播放动画。
- 听歌页顶部提供收起、迷你频谱、播放状态、歌词/评论切换、导入本地歌词和窗口控制。歌词面板支持点按跳转，手动滚动浏览约 3.2 秒后恢复自动居中；评论面板首次打开时才加载。主窗口内容在听歌页打开时不可聚焦，搜索快捷键暂停响应。
- 新增歌曲评论：支持网易云音乐、QQ 音乐、酷狗和酷我，区分热门与最新，显示头像、昵称、正文、回复、日期和赞数，可翻页、刷新和打开官方歌曲页。QQ 音乐最新评论按游标翻页并防止重复页，评论内容按纯文本显示。桌面端的歌曲列表新增评论按钮，听歌页同样可以查看。
- 听歌页改为按需加载；方形封面若有成对的黑边，圆形唱片会放大裁掉黑边。新增评论解析和封面裁切测试，浏览器回归覆盖唱片动效、评论空状态和小窗口布局。

## 0.2.9 Windows 播放顺序修复

- 修复播放顺序按钮的提示与图标和实际行为相反的问题：原来点亮「列表循环」时实际执行的是单曲循环，而列表循环却显示为「单曲循环」。现在同一个按钮按 列表循环 → 单曲循环 → 随机播放 循环切换，图标和提示始终对应当前模式。
- 列表循环播完队列最后一首后回到第一首；单曲循环只在自动续播时重复当前歌曲，手动上一首、下一首照常切歌；随机播放跳到队列中的其他歌曲，单曲队列保持不变。
- 「播放全部」、点击列表中的任意歌曲和播放队列弹窗都把所在列表作为播放队列，自动续播和回绕使用同一套逻辑。新增播放顺序单元测试。

## 0.2.8 Windows 默认窗口尺寸

- 启动时按网易云音乐的默认窗口打开：逻辑尺寸 1056×752（比例约 1.40:1），在当前显示器的工作区内居中。该值来自本机网易云音乐 3.1.30 的实测（1920×1080、125% 缩放下为 1321×940 物理像素）。
- 屏幕放不下时按比例缩小，最多占工作区的 93%，最小窗口仍为 820×500。窗口创建尺寸同步写入 `src-tauri/tauri.conf.json`，实际尺寸、最小尺寸与位置由 `src-tauri/src/frame.rs` 在显示前按显示器工作区和缩放比例计算。
- 其他平台保持原布局，标题栏、侧栏和卡片布局未改动。

## 0.2.7 Windows 自动更新与关于作者

- 每次启动约 2.5 秒后在后台请求 GitHub 仓库 `Zero-zl-0/LumeMusic` 的最新 Release，并与当前版本比较。发现更高版本时弹出更新窗口，显示版本号、发布日期和发布说明，可直接从 GitHub 下载 Windows 安装包并安装，下载过程有进度和百分比。
- 安装包按 `LumeMusic_<版本>_x64-setup.exe` 匹配，下载到系统临时目录的 `LumeMusic/update`。下载时核对文件大小，完成后启动安装程序，LumeMusic 随即退出，安装结束后重新打开。下载、连接或安装失败会在窗口中提示原因，可以重试。非 Windows 平台、离线或检查失败时不影响软件正常使用。
- 「设置 → 版本与关于」新增「检查更新」和「关于作者」按钮。手动检查时，已是最新版本、尚未提供安装包或检查失败都会给出提示；「关于作者」显示作者 Zero-zl-0 的 GitHub 主页和项目仓库地址，站内链接只允许打开 `github.com/Zero-zl-0` 下的页面。
- 界面显示的版本号来自 `package.json`，与 `src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 保持一致。发布时推送 `v0.2.7` 形式的标签，GitHub Actions 会校验标签与版本号、执行 `npm run installer` 并创建 Release，上传 NSIS 安装包和 `SHA256SUMS.txt`。
- 更新检查使用 GitHub 公开接口，未登录时每个 IP 每小时 60 次。仅检查正式版本，草稿和预发布不计入。更新请求优先使用系统代理（环境变量或 Windows 系统代理设置），代理不可用时自动改为直连；其他联网功能仍然直连。
- `LUME_TEST_UPDATE_VERSION` 环境变量只对开发构建生效，用于在调试更新流程时把当前版本当作更低的版本。

## 0.2.6 Windows 洛雪音源下载

1. 在「音源管理」导入可信的洛雪 JS 脚本，并启用支持目标平台的音源。
2. 在搜索、歌单、收藏、最近播放或队列里，点击在线歌曲旁的下载箭头。普通曲目与标有 VIP 的曲目使用相同入口。选择标准 128 kbps、高品质 320 kbps、无损 FLAC 或 Hi-Res 24 bit FLAC，点击「开始下载」。默认选中可用的 320 kbps。列表中的大小来自曲库，只作估算。
3. 可以让任务在后台继续，切换页面或播放其他歌曲。在侧栏「下载管理」里查看本次运行的队列、取消、重试或改选音质。点击目录路径打开系统下载文件夹中的 `LumeMusic` 子目录。重名文件自动编号。清除记录只移除已结束的任务，本地文件保留。退出程序会停止未完成的下载，不支持跨次启动续传。

沿用 [LX Music 下载任务](https://github.com/lyswhut/lx-music-desktop/blob/master/src/renderer/store/download/action.ts) 中按所选档位获取地址的做法。按[自定义音源协议](https://lxmusic.toside.cn/desktop/custom-source)读取每个平台的 `qualitys`，将原平台的歌曲信息和档位发送给 `musicUrl`。任务只尝试已启用且支持该平台和音质的洛雪脚本。解析或传输失败时可换同档脚本，短暂网络异常可有限重试。不会改用其他平台、官方播放源或较低音质。下载音质与播放设置相互独立。

Rust 通过受限 HTTPS 代理串行下载，单文件上限 256 MiB。临时文件先经 Symphonia 解码，核对时长、编码、平均音频码率或位深。文件名显示实测信息。FLAC 若有校验和，需通过校验。部分文件在末帧之后附带额外标签，校验器会识别末帧 CRC 边界并核对完整采样数和 MD5，保存时保留原始字节。音源返回试听、显式禁止下载、文件损坏或档位不符时会提示原因。检测的是实际文件编码，无法鉴别源音频制作前是否经过有损转换。

请只下载你有权保存的内容。VIP 是平台曲库给出的标记，能否保存取决于脚本服务提供的文件和相应授权。应用不向脚本传送平台登录凭据，不解密受保护文件。发行包不含外部脚本和测试歌曲。

### Windows 下载实测

在独立测试配置中只启用星澜 v4.0.2 和独家音源 V9，搜索金莎《不可思议》。下表是同一轮测试的六份文件。原生端逐帧解码后，测试程序在 WebView2 里重新打开本地文件，跳到时长的 80% 处并检测播放时间是否继续前进。另一次下载进行中点击取消，确认任务停止且临时文件已清理。测试目录和测试歌曲已清理。截图中的临时路径仅用于测试。

| 平台 | 曲库标记 | 音频实测 | 时长 | 跳转后的进度 |
| --- | --- | --- | --- | --- |
| QQ 音乐 | VIP | FLAC 16 bit / 44.1 kHz | 264.51 秒 | 212.66 秒 |
| 网易云音乐 | VIP | FLAC 16 bit / 44.1 kHz | 264.51 秒 | 212.66 秒 |
| 酷狗音乐 | VIP | FLAC 24 bit / 44.1 kHz | 261.43 秒 | 210.18 秒 |
| 酷我音乐 | VIP | FLAC 16 bit / 44.1 kHz | 261.43 秒 | 210.18 秒 |
| QQ 音乐 | VIP | MP3 320 kbps | 264.51 秒 | 212.66 秒 |
| 网易云音乐 | 无 VIP 标记 | MP3 128 kbps | 264.51 秒 | 212.66 秒 |

[选择音质](docs/download-quality.png) · [下载管理](docs/downloads.png)

## 0.2.5 Windows VIP 标记曲目播放

启用支持当前平台的洛雪脚本后，点击歌名或 VIP 标签均可在应用内播放，VIP 右边的外链按钮打开官方歌曲页。没有启用支持该平台的洛雪脚本时，VIP 标签仍通往官方歌曲页。点击正在播放曲目的 VIP 标签可暂停。

按 [LX Music 的曲库检索实现](https://github.com/lyswhut/lx-music-desktop/blob/master/src/renderer/utils/musicSdk/index.js) 和 [自定义源接口说明](https://lxmusic.toside.cn/desktop/custom-source)，播放器查询平台曲库，将对应平台代号、歌曲信息和音质交给脚本的 `musicUrl` 事件。网页登录信息不传入脚本，实际播放能力取决于脚本返回的媒体及相应服务的授权。脚本未提供可用地址时可通过外链使用官方网页会员权益。

- [网易云](https://github.com/lyswhut/lx-music-desktop/blob/master/src/renderer/utils/musicSdk/wy/musicSearch.js)的歌曲详情用于同时补齐封面和各音质大小。[QQ 音乐](https://github.com/lyswhut/lx-music-desktop/blob/master/src/renderer/utils/musicSdk/tx/musicSearch.js)区分歌曲、专辑和媒体的 mid。
- [酷狗](https://github.com/lyswhut/lx-music-desktop/blob/master/src/renderer/utils/musicSdk/kg/musicSearch.js)按音质传递哈希和文件大小。[酷我](https://github.com/lyswhut/lx-music-desktop/blob/master/src/renderer/utils/musicSdk/kw/musicSearch.js)的搜索支持返回带会员标记的曲目，按 `N_MINFO` 识别音质。未列出的格式放到后面尝试。

### Windows 客户端实测

在独立测试配置中只启用星澜 v4.0.2 和洛雪独家 V9，关闭内置播放源和跨平台换源。搜索金莎《不可思议》，逐个平台点击带 VIP 标记的首条结果的 VIP 按钮。核对脚本名称和平台，使用 Web Audio 分析器在开始播放以及跳至约 80% 后测量信号，并确认播放进度继续前进。

| 平台与截图 | 解析脚本 | 媒体时长 | 跳转后读数 |
| --- | --- | --- | --- |
| [网易云](docs/vip-test/netease.png) | V9 | 264.51 秒 | 213.24 秒 |
| [QQ 音乐](docs/vip-test/qq.png) | 星澜 | 264.51 秒 | 213.24 秒 |
| [酷狗](docs/vip-test/kugou.png) | V9 | 261.43 秒 | 211.29 秒 |
| [酷我](docs/vip-test/kuwo.png) | V9 | 261.43 秒 | 211.22 秒 |

另一次启用四个内置播放源与跨平台换源，关闭「仅用 LX」后点击同样四条结果的歌名，每首先播放 12 秒，再跳到约 94% 处。四次均由所选平台的 LX 脚本提供音频，跳转后仍有非静音信号。

仅测试上述样本，未逐首播放到结束。不同脚本、曲目版本或服务状态可能影响结果。发行文件不含第三方脚本。

## 0.2.4 Windows 洛雪播放修复

本版以 0.2.2 源码为基础，沿用原来的搜索标签、歌曲列表、播放条和搜索历史。更新后沿用原有配置及用户导入的脚本。

1. 在「音源管理」导入并启用可信的洛雪脚本。关闭所有内置播放源，仍可搜索脚本支持的平台。多个脚本支持同一平台时只查一次。
2. 平台公开曲库返回曲目信息。洛雪脚本接收对应平台和曲目 ID，负责解析播放地址。关闭的播放源不会用于播放，跨平台匹配时也遵守此限制。无需重新启用官方播放源。
3. 只开洛雪时，高音质无响应会给较低音质预留时间。媒体地址下载超时时，后续候选仍可继续解析。脚本一次调用最多发出 8 次网络请求。并行取址超过限额时，先拒绝超额请求，保留已发出的请求，超过 32 条请求消息时终止调用。
4. 酷狗使用独立的歌曲编号、专辑歌曲编号和各音质文件哈希。原有收藏和歌单仍使用之前的文件哈希标识。字段映射参考 [LX Music 的酷狗曲库实现](https://github.com/lyswhut/lx-music-desktop/blob/master/src/renderer/utils/musicSdk/kg/musicSearch.js)。

Windows 播放测试关闭了全部内置播放源和跨平台换源。只测未标记 VIP 的搜索结果，核对播放来源、进度与 Web Audio 输出。第三方脚本和各曲目的可用性会变动，应用不附带第三方脚本。

只启用星澜 v4.0.2 时，搜索「不可思议」后成功播放了[金莎《不可思议》](docs/lx-test/jinsha.png)（第六届全球华语歌曲排行榜颁奖典礼）。另一次[仅启用 V9 和星澜](docs/lx-test/sources.png)，搜索 [piano](docs/lx-test/search.png)，四个平台各返回 20 条。下表记录每个平台选测一首的结果。进度为试播结束时的时间，峰值取自播放器的 AnalyserNode。

| 平台与截图 | 曲目 | LX 脚本 | 进度 | 信号峰值 |
| --- | --- | --- | --- | --- |
| [网易云音乐](docs/lx-test/1.png) | betcover!!《piano》 | V9 | 3.25 秒 | 0.665 |
| [QQ 音乐](docs/lx-test/2.png) | Luna Luma《Piano》 | 星澜 | 3.31 秒 | 0.466 |
| [酷狗音乐](docs/lx-test/3.png) | Top Barry、小宇-宋念宇《过渡期》 | V9 | 3.27 秒 | 0.414 |
| [酷我音乐](docs/lx-test/4.png) | 范逸臣《Piano》 | 星澜 | 3.27 秒 | 0.135 |

## 0.2.2 Windows 搜索和播放

- 搜索结果默认按网易云音乐、QQ 音乐、酷狗音乐、酷我音乐分组。「全部」每组展示最多三首，页内优先展示完整歌名匹配。点击平台标签或「查看更多」单独翻页。「我的曲库」会搜索歌单、本地音乐、喜欢、最近播放和内置演示曲。
- 点击搜索框或按 Ctrl+K 查看最近 20 个搜索词。支持点击重搜、键盘上下选择和回车确认、删除单条、确认清空。大小写和全半角不同的同一关键词只保留最近一次。搜索历史存放在本机，停用「设置 → 记录搜索历史」会停止新增记录。可在搜索框内清空已有历史。
- 结果页的分组名称表示歌曲所属曲库。右上角的「LX 优先」表示解析策略。只有实际解析并加载成功后，歌曲行和播放条才显示 LX 或具体平台标识。鼠标悬停可查看完整来源和音质。
- 「音源管理 → 仅用 LX 播放在线歌曲」默认为关闭。原平台的 LX 播放失败后，如果开启了跨平台换源，会在限时内匹配其他平台的同一版本并优先交给 LX，之后再尝试内置播放地址。切换到内置音源时会提示原因。开启「仅用 LX」后不请求官方播放地址，LX 不可用时会显示原因。曲目检索、封面、歌词及主动打开的官方网页仍由平台提供。
- 已用独立 Windows 测试配置核对「不可思议」四个平台的分组、翻页、历史读写、LX 成功、解析失败回退与仅用 LX 模式。实测的非会员曲目为金莎《不可思议》（第六届全球华语歌曲排行榜颁奖典礼）。其他版本与脚本服务状态可能不同。

![分平台搜索](docs/search.png)

## 0.2.1 Windows 更新

- 主窗口在创建时读取当前显示器的工作区，宽、高各取 86%，避开任务栏并居中。小屏幕按实际可用尺寸降低最小窗口限制。关闭无边框窗口的系统阴影预留区，保留 20 px 圆角。最大化时内容铺满工作区。
- 「音源管理 → 本地脚本」导入可信的洛雪 JS 脚本。已启用的洛雪音源在列表顶部显示「LX · 优先」。应用不会扫描硬盘或默认安装外部脚本。
- 播放在线歌曲时先用支持该平台的 LX 脚本。在设定音质及以下优先尝试曲库已列出的格式，同音质按 LX 列表顺序尝试。无法解析、地址失效、解码失败或曲目仅供试听时，播放器会尝试下一候选。没有可用的 LX 完整音频时，使用曲目原来源和平台内置适配器。跨平台搜索开关控制同曲匹配。底栏显示播放来源和请求的音质，悬停可查看完整来源。脚本自行降级时，实际音质以返回的媒体为准。
- 单次 LX 解析最多等待 7 秒，各个 LX 脚本和音质共享 12 秒的解析时间。0.2.4 最多额外补偿 16 秒媒体加载耗时。LX 媒体下载单独限时 16 秒。切歌会停止当前解析脚本。已经进入 Rust 代理的网络请求可能持续到返回或超时。
- 修复包含零字节的 Base64 结果在 QuickJS 和宿主之间被截断的问题。仅使用 HTTPS，请求或流地址如果是 HTTP 会先尝试将协议升级为 HTTPS。对不支持的请求回传错误，脚本可继续选择其他接口。
- 本版仅发布 Windows x64。Android 真机适配留到后续版本。

## 0.2 版使用指南

- 首次启动采用浅色外观。应用标识、数据库名、本地键和本地音频 IndexedDB 已改用 LumeMusic 命名；Windows 首次启动新版本时会从旧版 GlassMusic 的 `com.glassmusic.player` 目录迁移歌单、历史、偏好、本地音频和平台登录数据。旧版保存的深色外观可从「设置」切换。桌面主窗口、侧栏、播放条和大卡片使用 20 px 圆角，专辑封面使用 16 px。最大化时取消外窗裁切。
- 侧栏底部「设置」提供外观、背景动效、关闭到托盘、音质、音量、交叉淡化、自动换源、历史记录和网页同步开关。已保存的偏好在下次启动时生效，关闭历史记录不会删除此前的记录。
- 在「我的歌单」旁按加号创建本地歌单。点击任一歌曲旁的文件夹加号，或在列表顶部选择「全部加入歌单」。同一歌单可以保存四个平台、脚本曲目、本地音乐和演示曲。混合歌单支持改名和移除曲目。同步和导入的列表可复制进混合歌单再编辑。
- 在列表顶部「导出歌单」选择目标平台，按「导出 TXT」或「复制文本」。Windows 版写入下载目录并显示路径，同名文件自动编号。每行一条「歌名 - 歌手」。只保留目标平台的歌曲并按 ID 去重。不同平台、本地曲目、重复项和资料不全的条目都列在跳过清单中。关闭对话框前可以核对明细。导出不会修改云端歌单，仍需在目标平台提供的导入界面完成操作，具体格式和匹配结果取决于平台。
- 点击标题栏头像或「设置 → 管理平台账号」。登录和退出均通过平台官方网页进行。每个平台有独立的网页数据目录，主窗口及用户音源脚本无法读取登录凭证；账号每日推荐命令只返回歌曲元数据。只有主窗口可调用本地代理、歌单读取、账号每日推荐和文件导出命令。
- 登录后在官网进入自己的音乐或歌单页并保持打开。自动同步开启时，程序每隔约 4 秒检查一次已加载的个人页歌单链接，每次最多识别 500 个 ID。用公开接口获取详情，成功后单独保存为本地快照。页面滚动加载后可继续发现新列表。再次读取已有歌单请点账号行的刷新按钮。关闭自动同步可改为手动读取。云端删除、退出登录或切换账号不会清除本地快照。页面改版、第三方授权弹窗、私密歌单或官网要求使用原生 App 时可能无法读取。
- 「发现音乐」的「账号每日推荐」使用平台网页登录态：网易云音乐读取每日推荐歌曲，QQ 音乐读取「今日私享」每日歌单；需要先在平台账号中登录对应平台。数据在独立的平台网页窗口中获取，只把歌曲列表返回播放器；酷狗、酷我网页登录暂不支持该功能。
- VIP 标签根据网易云的 fee、QQ 的 payplay、酷狗的 Privilege 和酷我的 payInfo 等播放字段判定。字段不足时保留未标注状态，不能据此判断歌曲一定免费。0.2.5 的 VIP 按钮行为见上方更新说明。软件不会读取会员令牌或向自定义脚本提供登录状态。站内音频内核没有接入平台会员 SDK。

![混合歌单按平台导出预览](docs/export.png)

## 1. 工程目录

单一应用仓库采用 Tauri 标准布局。下列目录覆盖工程源文件，省略编译缓存、机器专属工具和生成的图标变体。

```text
LumeMusic/
├─ package.json · package-lock.json · .npmrc    Node 依赖、锁文件与构建入口
├─ tsconfig.json · vite.config.ts · index.html  类型约束、开发服务和入口
├─ .gitignore · .prettierrc.json
├─ README.md · docs/windows.png · docs/export.png · docs/search.png
├─ scripts/tauri.mjs                            选择本机或项目内 Rust 工具链
├─ public/mark.svg · moon.jpg · 0.jpg…8.jpg     图标、横幅和封面
├─ examples/diagnostic.js · lx-diagnostic.js    两种脚本协议的离线自检
├─ src-tauri/
│  ├─ Cargo.toml · Cargo.lock · build.rs        Rust 依赖与编译
│  ├─ tauri.conf.json · tauri.android.conf.json 窗口、CSP 和 Android 覆盖
│  ├─ gen/android/                              Android Gradle 工程、签名配置与资源
│  ├─ capabilities/main.json · desktop.json    IPC 权限
│  ├─ icons/                                    Windows 和移动端图标
│  └─ src/
│     ├─ main.rs                                Windows 入口
│     ├─ lib.rs                                 桌面托盘、特效、插件和移动入口
│     ├─ desktop.rs · library.js · daily.js · login.js     官网窗口、歌单识别、账号每日推荐、登录检测和 TXT 导出
│     ├─ mobile.rs · platform.rs                Android 外部链接与平台页面地址校验
│     ├─ downloads.rs                           分块接收、文件校验、取消与保存
│     ├─ frame.rs                               Windows DPI 感知的圆角裁切
│     ├─ migrate.rs                             旧版标识数据目录与数据库迁移
│     └─ http_proxy.rs                          HTTPS 代理与媒体字节传输
├─ src/
│  ├─ builtin-sources.ts · builtin-sources/       内置 LX 音源清单与脚本
│  ├─ core/
│  │  ├─ source-engine/
│  │  │  ├─ types.ts                            领域类型、运行时契约、超时与重试
│  │  │  ├─ sandbox.ts                          脚本导入、校验及消息分发
│  │  │  ├─ sandbox.worker.ts · vm.ts           QuickJS WASM 运行时和桥接
│  │  │  ├─ lx.ts · lx-runtime.ts               洛雪曲目适配、事件和工具桥接
│  │  │  └─ fallback-resolver.ts                评分、候选流和试听降级
│  │  ├─ playlist/importer.ts · mixed.ts        分享解析、并发分页、合并和按平台筛选
│  │  ├─ downloads.ts                           洛雪下载档位、重试和同平台换源
│  │  ├─ search.ts                              关键词、分平台检索、匹配和历史去重
│  │  ├─ lyrics.ts                              LRC、逐字与翻译时间轴
│  │  ├─ artwork.ts                             方形封面成对黑边检测与圆形裁切
│  │  ├─ playback.ts                            列表循环、单曲循环、随机播放的顺序计算
│  │  ├─ queue.ts                               队列批量移除与拖动排序计算
│  │  ├─ shortcuts.ts                           快捷键序列化、保留键校验与展示格式
│  │  └─ studio.ts · studio.worker.ts           离线器乐编排与 WAV 合成
│  ├─ adapters/
│  │  ├─ official.ts                            四个平台的网页数据映射
│  │  ├─ daily.ts                               账号每日推荐读取与歌曲映射
│  │  ├─ comments.ts                            四个平台的评论抓取、清洗与分页
│  │  ├─ downloads.ts                           原生任务与进度通道
│  │  ├─ platform.ts                            IPC、存储、窗口与媒体键
│  │  ├─ sites.ts                               平台网页、同步和导出适配器
│  │  └─ audio.ts                               双播放器、音量、频谱和淡化
│  ├─ main.tsx · App.tsx · store.ts             页面、查询缓存、队列与播放协调
│  ├─ downloads.ts · downloads.css              下载队列与界面样式
│  ├─ accounts.ts                               个人页观察、同步和失败重试
│  ├─ styles.css · immersive.css · layers.css · library.css · search.css · queue.css · shortcuts.css · discover.css     玻璃色板、听歌页、布局、动效和窄屏规则
│  └─ components/
│     ├─ AmbientFluidBackground.tsx             专辑色彩提取与动效
│     ├─ Sidebar.tsx · TitleBar.tsx             导航、搜索和窗口操作
│     ├─ SearchBar.tsx · SearchResults.tsx      搜索历史下拉框、平台标签和分组分页
│     ├─ Downloads.tsx                          下载音质面板与任务列表
│     ├─ SourceManagerModal.tsx                 导入、更新、启用与检测
│     ├─ Preferences.tsx · CollectionDialogs.tsx 设置、平台账号、歌单编辑和导出
│     ├─ PlaylistImportModal.tsx                导入进度、取消和错误提示
│     ├─ FloatingPlayerDock.tsx · Immersive.tsx 播放控制、唱片转盘、歌词与评论
│     ├─ PlayQueue.tsx                          播放队列管理、批量移除与拖动排序
│     ├─ ShortcutSettings.tsx                   自定义快捷键录制、清除与校验
│     ├─ Discover.tsx                           平台推荐歌单、账号每日推荐与发现页
│     ├─ SongComments.tsx                       评论列表、排序、翻页和歌曲评论弹窗
│     └─ common.tsx                             歌曲列表、封面、对话框和控件
└─ tests/engine.test.ts · lume.test.ts · lx-playback.test.ts · search.test.ts · downloads.test.ts · playback.test.ts · queue.test.ts · shortcuts.test.ts · discover.test.ts · daily.test.ts · comments.test.ts · covers.test.ts · browser_smoke.py  单元测试与浏览器回归
```

## 2. 原生代理和权限

平台搜索、榜单、歌单、歌词、封面、在线音频和订阅请求都通过 Rust 代理。浏览器预览不会从页面发起外部平台请求。Rust 使用 tauri-plugin-http 导出的 reqwest，前端没有直通 HTTP 插件的权限。

- `http_proxy` 支持 HTTPS GET / HEAD / POST。超时限制为 0.5 至 30 秒。默认最大响应 4 MiB，上限 8 MiB。文本按响应字符集解码，二进制用 Base64 返回。
- 代理按平台域名设置来源头和标识客户端的 User-Agent。每次重定向重新校验主机，固定已解析的公网 IP，拒绝 URL 凭据、IP 字面量、非 443 端口和明文降级。最多五次跳转。支持 Accept、Accept-Language、Content-Type、Range、If-None-Match、Cache-Control 与 X- 开头的自定义头。
- 在线播放通过 `open_audio` 建立临时会话。支持分段的服务器先提供最多 128 KiB，播放器通过 `lumeaudio` 协议按需读取后续数据。遇到不兼容的 WebView 或无法确定长度的响应时，播放器可整首缓冲。`media_bytes` 保留用于封面和中断恢复。封面上限 5 MiB，音频上限 96 MiB。
- Windows 主窗口四角透明显示桌面，页面使用不透明底色，不启用 Mica 或 Acrylic 系统背景；圆角由 `frame.rs` 按显示器和缩放比例裁切，最大化时取消。「隐藏到托盘」可通过托盘左键恢复，右上角关闭按钮默认退出程序，在设置中可改为隐藏到托盘。全局媒体键可能已被其他应用占用。

## 3. 音源和沙盒

内置适配器对接网易云音乐、QQ 音乐、酷狗和酷我的公开网页接口，未获平台官方认证。实际曲库、地域、可播时长及音质取决于平台响应。网页账号与内置音频请求隔离。平台变更可能影响某个接口。内置源和常规脚本的检测按钮只验证搜索。

在「音源管理」选择本地 UTF-8 JS，或填写指向原始脚本的 HTTPS 地址。确认元数据与 SHA-256 后保存。订阅更新手动触发，ID 必须一致，内容变化需要重新确认。摘要用于检查内容变化，无法证明作者身份。启用的脚本可收到搜索词、曲目信息并请求公网地址，请只使用可信脚本。

### 洛雪音乐助手的 JS 音源

「音源管理 → 本地脚本」选择洛雪的 `.js` 文件，或直接填写 HTTPS 订阅链接。核对名称、作者、版本、平台、音质和摘要后确认导入。已导入的脚本会显示 LX 徽标。状态检测只验证沙盒初始化和协议注册，不会试播歌曲。离线自检可用 `examples/lx-diagnostic.js`，它没有在线播放能力。未捆绑第三方音源。

按[洛雪音乐助手自定义源说明](https://lxmusic.toside.cn/desktop/custom-source)适配了 `globalThis.lx` 和旧写法 `window.lx`。脚本用 `send(EVENT_NAMES.inited, …)` 声明平台和音质，用 `on(EVENT_NAMES.request, …)` 接收 `musicUrl`。LumeMusic 从内置或常规源获取歌曲，由已启用的 LX 脚本优先解析。搜索、歌词和图片由常规源负责。支持 wy、tx、kg、kw 四个平台，128k、320k、flac 和 flac24bit 分别映射到程序内对应音质，flac24bit 对应 Hi-Res。

提供受限的 HTTPS 请求回调、字符串表单、缓冲区、摘要、AES/RSA、zlib 和定时器。导入校验阶段不向脚本开放联网。仅提供咪咕或本地源、依赖 DOM 或 Node 模块、需要联网才能完成注册、要求明文 HTTP、依赖跨调用状态或特殊权限的脚本可能不兼容。本次实际检查的 9 个外部样本均能在 Windows 客户端进入导入预览。在线测试验证了星澜在一首网易云公开曲目上的播放，自检脚本报错后也能切换到网易云播放同一首歌。脚本能注册并不保证其所有平台和曲目都可用。更新提醒不会自动安装脚本。请使用自己有权访问的内容。

### LumeMusic 原生脚本协议

先导入 `examples/diagnostic.js`，按「状态检测」可以验证隔离和加密结果。该脚本只做自检。自定义脚本使用 CommonJS 的 `module.exports` 导出对象。协议在 `src/core/source-engine/types.ts` 中定义。

| 字段或方法 | 契约 |
| --- | --- |
| meta | id、name、author、version、homepage、supportedPlatforms、qualities。版本形如 1.0.0，主页使用 HTTPS |
| search(keyword, platform, page, limit) | 返回歌曲数组。platform 为 netease、qq、kugou 或 kuwo。页码从 1 开始，歌曲 duration 以秒为单位 |
| getMusicUrl(song, quality) | 返回 HTTPS 字符串或带 url、quality、可选 preview、duration 的对象。音质按 hires、flac、320k、128k 排序 |
| getLyric(song) | 返回原始歌词文本或带 original、可选 translation 与 format 的对象。格式可用 lrc、krc、yrc |
| getPic(song) | 返回 HTTPS 封面地址 |

每次调用创建独立 Worker 和 QuickJS 上下文。脚本上限 512 KiB，虚拟机堆限 16 MiB，栈限 512 KiB。单轮计算约 1.2 秒中断，外部总时限为初始化 5 秒或方法调用 15 秒。初始化禁止请求，每次方法调用最多 8 次、单次响应 1 MiB。脚本不能依赖跨调用全局变量。此隔离设计尚未经过独立安全审计。

- `globalThis.$glassApi.request(url, options)` 返回含 status、url、headers、body、binary 的对象。
- `crypto.md5(text)`、`sha256(text)` 返回十六进制摘要。MD5 仅为兼容协议提供。AES 使用 `aesEncrypt(text,key,iv,mode)` 和 `aesDecrypt(base64,key,iv,mode)`，字符串密钥按 UTF-8 取 16、24 或 32 字节。CBC 使用 16 字节 IV，ECB 传空字符串。RSA 为 `rsaEncrypt(text,pem)`，采用 OAEP 和 SHA-256，返回 Base64。
- `utils.base64Encode(text)`、`base64Decode(value)`、`buffer(text)`、`text(bytes)` 提供 UTF-8 编解码。

原音源不可播、只有试听或解码失败时，播放器在其他已启用来源搜索。时长偏差大于 3 秒、缺少时长、歌手未知或版本标签冲突会被排除。其余候选按标题 52%、歌手 33%、时长 15% 计分，最低总分 0.82。优先请求目标音质及以下的可用完整音频，最后保留标注过的试听片段。音质切换成功后沿用当前时间。

## 4. 歌单导入

支持分享文本、平台链接、HTTP 重定向短链和数字 ID。纯数字 ID 需选择平台。示例为 `https://music.163.com/#/playlist?id=3778678`。本地按平台与歌单 ID 更新同一条记录，原曲目顺序保留，重复曲目按平台、来源、ID 合并。

每页 50 首，首批读取总数，之后最多四页同时请求。单页失败重试两次，检查总数和每页长度，成功后一次写入 SQLite。上限 50,000 条。取消阻止写入，已发出的网络请求可能继续到超时。QQ 和酷狗会在公开数据返回后再本地切页，网易云按 ID 批次请求详情，酷我按页请求。酷狗公开网页可能只展示部分歌曲，会标记「公开曲目」。仅有酷狗码或需要应用内动态跳转的分享须先在原平台转换成公开网址。

## 5. 构建和验证

安装 Node.js 22.12+、Rust stable MSVC、Visual Studio C++ 工具、Windows SDK 和 WebView2。构建脚本优先使用项目内已配置的 Rust 工具链，源码包使用系统 Rust。首次构建需访问 npm、crates.io 和打包工具下载站。

```powershell
npm ci
npm run check
npm test
npm run build
npm run desktop
```

| 命令 | 用途 |
| --- | --- |
| npm run dev | 浏览器预览，桌面联网功能不可用 |
| npm run bundle | 生成内嵌前端资源的 Windows EXE |
| npm run installer | 生成 NSIS 安装程序 |
| cargo test --manifest-path src-tauri/Cargo.toml | 运行下载校验、代理、平台隔离和窗口尺寸测试 |
| python tests/browser_smoke.py | 使用已安装 Chromium 的 Python Playwright 检查 dist 构建 |

Android 客户端使用 `src-tauri/gen/android` 中的 Gradle 工程，已在仓库中提交。安装 JDK 17、Android SDK（platform android-37.0、build-tools 37.0.0）、NDK 27.3 和 Rust 的四个 Android 目标（aarch64-linux-android、armv7-linux-androideabi、i686-linux-android、x86_64-linux-android），设置 `ANDROID_HOME`、`NDK_HOME`、`JAVA_HOME` 后执行 `npm run tauri -- android build --apk`。发布版签名读取 `src-tauri/gen/android/keystore.properties`（keyAlias、password、storeFile），文件不入库；CI 从 Secret `ANDROID_KEY_BASE64`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` 还原后写入。没有签名配置时只能构建 debug APK。Android 后台播放使用前台服务通知，桌面歌词对应为通知栏歌词，应用内更新通过系统安装器安装 APK；这些能力仍需在真机上逐项验证。

iOS 客户端使用 `src-tauri/gen/apple` 工程，在 macOS 上执行 `npm run tauri -- ios init --ci` 初始化。`src-tauri/ios` 是本地 Swift 插件包，由 `src-tauri/build.rs` 通过 `tauri-utils` 的 Swift 链接器编译并链接，插件源码位于 `src-tauri/ios/Sources/MobileExtrasPlugin.swift`，对应的 Tauri Swift API 已随仓库放在 `src-tauri/ios/tauri-api`。构建命令为 `npm run tauri -- ios build --ci --no-sign`（未签名）或 `npm run tauri -- ios build --ci --export-method debugging`（已配置 Apple 证书与描述文件）。CI 在初始化后把 `src-tauri/icons/ios` 复制到 `gen/apple/Assets.xcassets/AppIcon.appiconset`。iOS 的 `Info.ios.plist` 声明后台音频和「文件」App 文档访问。由于 WebKit 会在后台挂起 AudioContext，iOS 的音频输出使用 HTMLAudioElement 原生路径，并在 iOS 插件加载时提前设置 AVAudioSession 的 playback 类别，避免进入后台时暂停。真机安装前需要配置 `IOS_CERTIFICATE`、`IOS_CERTIFICATE_PASSWORD`、`IOS_MOBILE_PROVISION` 后由 CI 签名（开发/调试描述文件需要包含设备 UDID），或使用 AltStore、Sideloadly、轻松签等工具自签后安装。

发布工作流 `.github/workflows/release.yml` 在推送 `v*` 标签或手动指定标签后校验版本，并行构建 Windows、Android 和 iOS 安装包。每端成功后立即触发自己的发布任务。首个成功的平台创建公开 Release，其他平台随后补齐。发布写入依次执行并合并 `SHA256SUMS.txt`，保留已上传的安装包与发布说明。补发旧版本不会将其提升为 Latest。

单端补发时，在 GitHub Actions 的 Release 页面选择 Run workflow，使用 main 分支，输入已有标签并选择对应平台。补发读取原标签的应用代码，新功能需要发布新标签。

iOS 默认按下表第一行调度，手动补发可通过 `ios_runner` 选择首选构建机。

| 首选构建机 | 第一次重试 | 第二次重试 |
| --- | --- | --- |
| `macos-26` | `macos-26-intel` | `xcode-27` |
| `macos-26-intel` | `macos-26` | `xcode-27` |
| `xcode-27` | `macos-26-intel` | `macos-26` |

只有 GitHub 明确报告未能分配托管构建机，且该任务没有运行器、没有执行任何步骤时，CI 才会自动切换。重试只针对 iOS，沿用原标签。手动取消、编译或签名失败、无法确认调度原因时都会停止重试。确认补发结果时，查看 `publish-ios` 和 Release 附件，先前的调度失败仍会留在运行记录中。

自动更新读取最新 Release 中名为 `LumeMusic_<版本>_x64-setup.exe`、`LumeMusic_<版本>_android.apk` 和 `LumeMusic_<版本>_ios.ipa` 的安装包，请保持这些命名。更新源默认使用 GitHub 官方 API / 下载地址；选择「GitHub 镜像」后，版本查询与安装包下载都会并发尝试内置的 GitHub 加速镜像（镜像前缀为 `https://<镜像域名>/https://github.com/...`），失败后回退到官方源，并通过 Release 资产摘要校验下载内容。iOS 的下载结果保存到「文件」App，需要用户自行签名安装，应用内不会静默安装。

0.2 版还增加了混合歌单、跳过明细、VIP 字段、LX 事件与个人页识别测试。未使用真实账号验证登录后的会员权益或完整个人歌单同步。浏览器回归会校验下载内容、脚本导入及外观持久化。

第一阶段验证覆盖 Windows 测试标识下的 WebView2 窗口、80 条跨源搜索结果、网易云 200 首歌单导入、免费曲目播放和本地历史。大歌单采用 1,035 条模拟记录测试并发和重试。各平台授权、全部在线音质、全局媒体键争用、安装升级和跨机兼容性尚未逐项验证。
