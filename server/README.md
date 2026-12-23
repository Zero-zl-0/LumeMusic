# LumeMusic 账号与同步

适用于个人自建或小范围邀请使用，单进程 Node.js 服务，SQLite 存储。客户端需要包含本次修改的 Tauri 构建。已发布的 0.5.4 安装包没有这个界面。

## 只有公网 IPv4 的全新 Debian 12

此方式使用固定公网 IPv4，无需域名。先更换已泄露的 SSH 密码，最好使用 SSH 密钥。首次连接时在服务商控制台核对 SSH 主机指纹。保留 SSH 管理端口，放通公网 TCP 80、443，无需开放 8787。机器需要使用 systemd，能访问 Debian 软件源、Docker 官方仓库、PyPI 和 Let's Encrypt。

阅读并接受 [Let's Encrypt 订户协议](https://letsencrypt.org/repository/) 后，从 Windows 项目根目录的 PowerShell 执行以下命令，把示例地址替换成实际公网 IP。脚本通过 OpenSSH 上传并安装，可能提示两次输入密码。密码只在本地 SSH 提示中输入。

```powershell
.\server\deploy-ip.ps1 -Ip 203.0.113.42 -AcceptLetsEncryptTos
```

脚本针对空白服务器，会以 root 安装 Docker Engine、Compose、Nginx、Python 虚拟环境及 Certbot，API 使用原来的 Compose 项目和数据卷。公网 80 提供证书验证，443 提供同步 API。脚本先用测试 CA 检查 HTTP 验证，再申请[短期 IP 证书](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)，由 systemd 每六小时检查续期，续期成功后重新加载 Nginx。不修改 SSH 和防火墙，不安装面板。若已有网站或同名部署目录，首次安装会停止。

看到 `Ready` 后即可在新版客户端注册。正式客户端固定连接 `https://103.185.249.95`。若已按本节安装，只更新注册与同步服务时执行以下命令，保留数据库、原邀请码和证书。容器重建时服务会短暂中断。

```powershell
.\server\deploy-ip.ps1 -Ip 103.185.249.95 -UpdateApi
```

如果旧版脚本在第 134 行提示 `lumemusic-renew.time.service does not exist`，请在 Windows 上使用修复版脚本恢复。将示例 IP 换成实际公网 IP。此模式检查部署标记、证书和两个单元文件，启用定时器、执行一次续期检查并验证 HTTPS，跳过上传、安装和重新构建。

```powershell
.\server\deploy-ip.ps1 -Ip 203.0.113.42 -ResumeRenewal
```

同 IP 更新时重跑完整部署命令即可。服务器端排查可使用下面的命令。不要禁用客户端证书校验。

```bash
cd ~/lumemusic-sync
docker compose ps
nginx -t
systemctl list-timers lumemusic-renew.timer
journalctl -u lumemusic-renew.service -n 40 --no-pager
openssl x509 -in /etc/letsencrypt/live/lumemusic-ip/fullchain.pem -noout -dates -ext subjectAltName
```

## 已有域名和 Docker 的服务器

准备一个固定域名，例如 `sync.example.com`，将 A 记录指向服务器。如果有 AAAA 记录，也要确保 IPv6 可以访问。请先轮换泄露过的 SSH 密码，使用可信 SSH 密钥和有 Docker 权限的部署账号。首次连接时对照主机控制台核验 SSH 指纹。

服务器需要 Linux、OpenSSL、Docker Engine 和支持 `--wait` 的 Docker Compose v2。脚本只上传服务文件到远端用户主目录下的 `lumemusic-sync`，更新同名 Compose 项目。请确认目录未被其他项目使用，首次上线前备份已有资料。不会安装 Docker、修改防火墙或接管现有网站。

在项目根目录的 PowerShell 中执行，替换示例主机、域名和端口。

```powershell
.\server\deploy.ps1 -Target deploy@vps.example.com -Domain sync.example.com -Port 22
```

默认模式需要公网 TCP 80、443 可用且未被占用。Caddy 管理 HTTPS 证书。API 只映射到宿主机回环地址 8787，无需开放公网 8787。脚本会请求 `https://sync.example.com/v1/health` 检查服务。

### 已安装宝塔、1Panel 或 Nginx

如果 80 或 443 已被占用，首次部署时加 `-ExistingProxy`，只启动 API。使用宿主机现有网站配置有效 HTTPS 证书，反向代理整个域名到 `http://127.0.0.1:8787`。下面的配置适用于宿主机上的 Nginx，容器内的反向代理需要另行配置容器网络。

```nginx
location / {
    client_max_body_size 13m;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Host $host;
    proxy_pass http://127.0.0.1:8787;
}
```

确认代理不缓存请求，不记录 Authorization 或请求体。用以下命令验证公网入口，预期返回 ok 为 true。

```powershell
Invoke-RestMethod https://sync.example.com/v1/health
```

## 登录

1. 桌面端打开「设置 → 账号与同步」，移动端打开「设置 → 账号与音源」。选择「登录 / 注册 → 注册新账号」。用户名不区分大小写，密码至少 12 个字符。保存好密码，当前没有找回密码功能。
2. 点击「获取邀请码」自动填入，5 分钟内在相同出口 IP 提交注册。每个临时码仅可注册一次，服务器重启后失效。切换网络或失效后可重新获取。旧版服务器仍可手动填写管理员提供的邀请码。
3. 第一次在有歌单的设备上勾选「将本机资料合并到此账号并上传」。未勾选时本机资料库独立保留。登录或退出会暂停并清空播放队列。其他设备使用相同账号登录，无需再次注册。
4. 可在可信设备勾选保持登录。每个会话有效期 30 天，单账号最多保留 20 个会话。退出后本机恢复登录前的资料库。「退出所有设备」撤销服务器会话，离线设备在下次连接后才会获知，不能远程擦除已下载的数据。

**升级后默认开放自助注册。** 能访问服务的人都可以领取邀请码。每个 IP 每分钟最多领取 5 次，每小时最多用临时码发起 5 次有效注册尝试。若只允许受邀用户注册，在服务器 `~/lumemusic-sync/.env` 加入 `LUME_SELF_SIGNUP=0`，再进入该目录运行 `docker compose up -d --wait api`。原来的 `LUME_INVITE` 仍可手动填写，获取接口不会返回它。请勿公开该值。

客户端按服务器地址和用户名派生密钥。自建其他服务器时需同步修改 `src/adapters/cloud.ts` 和 `src-tauri/src/http_proxy.rs` 中的地址并重新构建，变更前请先规划数据迁移。

## 数据边界与故障恢复

- 同步已导入的四平台歌单、自建歌单、收藏、最近播放 200 条、搜索历史 20 条及隐藏的自动同步歌单 ID。未登录时继续使用原资料库。音频文件、插件、下载内容、网页会话和平台令牌不上传。平台会员、推荐和继续拉取私有歌单仍依赖原设备的官方登录。跨设备使用平台权限需要分别对接平台批准的授权接口。
- 变更约 1.8 秒后同步，应用回到前台、网络恢复和前台每分钟也会检查。按版本号提交，冲突时按上次共同版本合并。双方同时改名时当前提交端优先。整张歌单被一端删除、另一端编辑时保留编辑。并发调整顺序可能需要手动整理。
- 服务端只保留最新版本，单账号密文上限 12 MiB，约可容纳 9 MiB 原始 JSON。达到限制时需减少数据后重试。客户端在 IndexedDB 保存加密缓存，退出会移除记住的密钥和会话。清理应用数据会丢失未同步修改。
- Web Crypto 使用 PBKDF2 和 HKDF 分离登录凭据与资料库密钥，AES-GCM 加密并绑定版本。服务器保存用户名、盐、scrypt 验证值、会话摘要、到期时间、版本和密文。选择保持登录的设备会保存不可导出的 CryptoKey。请避免在共享设备上启用。
- 定期备份 Docker 的 library 数据卷。停服备份时先在部署目录执行 `docker compose stop api`，备份整个数据卷后用 `docker compose start api` 恢复。不要删除数据卷。恢复旧备份前保留最新副本。若服务版本低于本机版本，客户端会停止同步，避免直接覆盖。
- 诊断时进入远端部署目录执行 `docker compose ps` 和 `docker compose logs --tail 60 api`。默认 Caddy 模式可用 `docker compose --profile https logs --tail 60 https` 查看证书状态。

## 本地验证

可选双端联调测试需要本机 Chrome 和 playwright-core。关闭已运行的开发服务后执行 `node --experimental-sqlite tests/cloud_smoke.mjs`。测试使用内存数据库，验证两端同步、离线合并、重启恢复、退出及会话撤销。

使用项目自带 Node 22.12 环境。运行 `npm test`、`npm run test:sync`、`npm run build`。开发联调时在 PowerShell 临时设置随机 `LUME_INVITE` 和 `LUME_DEV=1`，运行 `node --experimental-sqlite server/service.mjs`，另一终端运行 `npm run dev`，用两个隔离的浏览器环境访问 `http://127.0.0.1:1420`。开发服务仅监听本机，生产客户端只接受 HTTPS。请使用测试账号。
