# 在飞牛 NAS（fnOS / Debian）上部署后端

飞牛是 Debian 底座，所以这套东西就是标准 Docker 部署，没有特殊适配。
下面按"从零到能用"的顺序写，每条命令都能直接粘。假定应用目录是 `/vol1/apps/fastapp`（你的存储池可能叫 vol2，用 `df -h` 看一眼）。

---

## 第 0 步：确认三件事

在 NAS 的 SSH 里执行：

```bash
uname -m                 # 要 x86_64 或 aarch64（两者都能跑，镜像都是多架构）
df -h | grep -E "vol[0-9]"   # 确认存储池挂在哪
free -g                  # 内存；2G 能跑，4G 舒服
```

## 第 1 步：装 Docker（在飞牛界面里）

**应用中心 → 搜索 Docker → 安装**。装完在 SSH 里验证：

```bash
sudo docker --version
sudo docker compose version      # 有输出就说明是 compose v2
```

如果只有 `docker-compose`（带横线）也能用，把后面命令里的 `docker compose` 换成 `docker-compose` 即可。

### 拉镜像慢的话先配加速

飞牛界面里 Docker 应用一般有"镜像加速"设置；或者 SSH 里改：

```bash
sudo mkdir -p /etc/docker
sudo tee /etc/docker/daemon.json >/dev/null <<'EOF'
{
  "registry-mirrors": ["https://docker.m.daocloud.io", "https://dockerproxy.net"]
}
EOF
sudo systemctl restart docker
```

## 第 2 步：开 SSH

**设置 → 远程访问 → SSH**，打开并记住端口（默认 22）。然后用 Windows 的 PowerShell 连：

```powershell
ssh 你的用户名@192.168.100.249
```

## 第 3 步：把代码传到 NAS

**方式 A（推荐，不用 scp）**：在 Windows 上打包，用飞牛的文件管理器上传。

```powershell
cd "D:\Saas(DeepSeek)"
tar -czf fastapp-server.tgz --exclude=node_modules --exclude=dist --exclude=data --exclude=.env FastAPP_Server
```

上传到 NAS 的某个共享文件夹（比如 `/vol1/1000/downloads`），然后在 SSH 里：

```bash
sudo mkdir -p /vol1/apps
cd /vol1/apps
sudo tar -xzf /vol1/1000/downloads/fastapp-server.tgz
sudo mv FastAPP_Server fastapp
sudo chown -R $(id -u):$(id -g) fastapp
cd fastapp
```

**方式 B**：Windows 上直接 `scp fastapp-server.tgz 用户名@192.168.100.249:/vol1/1000/downloads/`。

## 第 4 步：写 .env（唯一需要你动手改的文件）

```bash
cd /vol1/apps/fastapp
cp .env.docker.example .env
```

生成两个随机串（**不要手打字**）：

```bash
openssl rand -hex 32      # 复制结果给 JWT_SECRET
openssl rand -hex 16      # 复制结果给 MYSQL_ROOT_PASSWORD 和 DB_PASSWORD
```

用 `nano .env`（或 `vi`）改这五行：

```ini
MYSQL_ROOT_PASSWORD=<上面第2个随机串>
DB_PASSWORD=<上面第2个随机串>
JWT_SECRET=<上面第1个随机串>
PUBLIC_BASE=http://192.168.100.249:3000
NPM_REGISTRY=https://registry.npmmirror.com
```

`PUBLIC_BASE` 决定上传图片返回的地址，**内网就写内网 IP**，写错的典型现象是"图片传上去了但打不开"。

## 第 5 步：起容器

```bash
cd /vol1/apps/fastapp
sudo docker compose up -d --build
```

首次会做三件事，**5–15 分钟**（取决于网络）：

1. 拉 `node:22-bookworm-slim` 与 `mysql:8.0`（约 800MB）
2. 容器内 `pnpm install` + `tsc` 编译
3. 起 MySQL → 等健康检查通过 → 自动跑 `sql/*.sql` 迁移 → 灌演示数据 → 启动 API

看进度：

```bash
sudo docker compose logs -f api
```

健康日志长这样（看到这几行就是成功了）：

```
[entrypoint] 等待 MySQL db:3306 …
[entrypoint] 执行迁移（已执行过的文件会跳过）
[db] 已连接 mysql://…@db:3306/fastapp
服务已启动  0.0.0.0:3000
   本机    http://127.0.0.1:3000
   内网    http://<容器IP>:3000
   健康检查 http://<IP>:3000/api/site/health
```

## 第 6 步：验证（这一步不通过，别急着开小程序）

在**你的 Windows** 上：

```powershell
curl http://192.168.100.249:3000/api/site/health
```

返回 `{"data":{"ok":true,...}}` 就通了。

再看数据库里有没有数据：

```bash
sudo docker compose exec db sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "select count(*) from packages; select count(*) from orders;"'
```

## 第 7 步：建管理员账号

```bash
cd /vol1/apps/fastapp
sudo docker compose exec api npm run admin:create -- --phone 17333537970 --role admin --name 林同学
```

要再建一个摄影师：

```bash
sudo docker compose exec api npm run admin:create -- --phone 183xxxxxxxx --role photographer --photographer xiaqi --name 夏七
```

## 第 8 步：让三个端都指过来

| 端 | 改什么 |
| --- | --- |
| 小程序 `FastAPP_New/.env` | `TARO_APP_API_BASE=http://192.168.100.249:3000`、`TARO_APP_USE_MOCK=0` |
| 安卓 `FastAPP_Merchant` | 登录页「改地址」填 `http://192.168.100.249:3000`，不用重新打包 |
| 后台 `FastAPP_Console/.env` | `VITE_API_TARGET=http://192.168.100.249:3000`，然后 `pnpm dev` |

小程序在开发者工具里还要勾"不校验合法域名"（内网 IP 不可能进合法域名列表）。

## 第 9 步：备份（NAS 的最大优势，别浪费）

```bash
cd /vol1/apps/fastapp
chmod +x deploy/backup.sh
./deploy/backup.sh          # 先手动跑一次，确认能出文件
ls -lh data/backups/
```

然后加进 cron（`sudo crontab -e`）：

```
0 3 * * * APP_DIR=/vol1/apps/fastapp /vol1/apps/fastapp/deploy/backup.sh >> /vol1/apps/fastapp/data/backup.log 2>&1
```

**再开一个 ZFS 定时快照**（你本来就强制 ZFS）：快照 `/vol1/apps/fastapp/data` 一个目录，就等于把 MySQL 数据文件 + 图片 + 备份一起进快照。数据库一致性靠 `mysqldump`，其余靠快照，两层都在。

## 第 10 步：卸载（你要的"好卸载"）

```bash
cd /vol1/apps/fastapp
sudo docker compose down            # 停，data/ 还在
sudo docker compose down --rmi all  # 连镜像一起删
sudo rm -rf /vol1/apps/fastapp      # 连数据一起删（确认已经备份）
```

宿主机上不留 mysql、不留 node、不留依赖目录——这是选 Docker 的全部理由。

---

## 排错表

| 现象 | 原因 | 动作 |
| --- | --- | --- |
| `permission denied ... docker.sock` | 当前用户不在 docker 组 | 命令前加 `sudo`，或 `sudo usermod -aG docker $USER` 后重新登录 |
| 拉镜像卡住 / `TLS handshake timeout` | 国内直连 Docker Hub | 配第 1 步的镜像加速 |
| `pnpm install` 卡在 `resolving` | npm 源慢 | `.env` 里 `NPM_REGISTRY=https://registry.npmmirror.com` 后重新 `up -d --build` |
| `db` 一直 `unhealthy` | 首次初始化慢，或磁盘权限 | `docker compose logs db`，等 2 分钟；还不行看是不是 `/vol1` 不支持 `chown` |
| `port is already allocated` | 3000 被占 | `ss -lntp \| grep 3000` 找出占用者，或改 `.env` 的 `API_PORT=3001` |
| 迁移报 SQL 语法错 | `sql/*.sql` 有问题 | 把 `docker compose logs api` 里 `[migrate]` 那段发我，我改文件 |
| `curl` 通但小程序连不上 | 小程序没勾"不校验合法域名"，或手机不在同一网段 | 开发者工具详情 → 本地设置 → 勾选；手机连同一个 Wi-Fi |
| 图片 404 | `PUBLIC_BASE` 写错 | 改成 `http://192.168.100.249:3000` 后 `docker compose up -d` |
| 后台登录 401 | 没建账号 / 验证码过期 | 跑第 7 步；验证码 5 分钟有效 |

## 三个"别做"

1. **别把 3306 映射到宿主机**。数据库只在 compose 内网，外网碰不到；要连库用 `docker compose exec db mysql ...`。
2. **别关掉 `DEV_LOGIN` 就直接放公网**。现在是双重开关（`DEV_LOGIN=1` + `ALLOW_DEV_LOGIN=1`），验证码固定 1234，等于任何人知道手机号就能登录。内网测试完，两个都删。
3. **别用 `cp -r` 备份正在运行的 MySQL**。数据文件在运行中复制出来的往往是坏的，用 `deploy/backup.sh` 里的 mysqldump。
