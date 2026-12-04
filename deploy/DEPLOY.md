# WQN 最低内存占用 Standalone 部署指南

> Supabase 迁移到 `data.helema.cn` 的数据库、Storage、OpenResty/Kong、密钥轮换和回滚流程见 [supabase-selfhost/README.md](./supabase-selfhost/README.md)。

## Web 发布与运行时配置

Windows 运行 `deploy/web-deploy.bat`，选择源码工作树。WSL 在相应工作树运行 `bash deploy/release.sh`。两个入口默认从 Git 主工作树读取 `web/.env.production`。使用其他配置时显式传入 `--env-file PATH`。主源缺失会终止操作。所选旧工作树需先取得独立发布脚本。生产配置位于构建上下文之外或使用被排除的根目录 `.env.*` 文件名。

运行 `bash deploy/update-env.sh --check` 做本地校验，`--preview` 查看 ECS 上的实际差异。省略选项进入默认 No 的确认菜单。`--service app|realtime|all` 选择组件，默认 all。预览列出键名、操作及容器影响。策略标记为可显示的非敏感项会显示前后值。完整发布使用同一策略直接装入最新配置。热更新使用正在运行的本地镜像 ID。第一次使用旧镜像时先完整发布一次以建立可验证的构建记录。涉及共享凭证时同时选择两端。基础镜像、Server Actions 密钥或站点构建配置变化需要重新发布对应镜像。

远端按操作保存受限权限的配置备份，并在确认健康之前保留旧容器。连接中断后先查看预览，若提示存在遗留事务，运行 `bash deploy/update-env.sh --recover`，确认后恢复上次操作。实际 ENV 和备份位于 ECS 登录账号的 home 下。App 默认为 `.env.wqn-app`，Realtime 为 `.env.wqn-realtime`。

Node 基础镜像在两个 Dockerfile 中按同一摘要固定。更新摘要作为独立依赖变更验证。原来的官方浮动标签配置使用仓库固定值；显式私有镜像可用 `BASE_NODE_IMAGE` 指定。构建代理和 BuildKit 配置相同的工作树复用同一 builder。`--no-deploy` 表示构建并推送，纯本地镜像验证使用 Buildx 的 `--load`。

手工 Compose 使用同一份策略。每次从主源重新生成权限受限的临时目录；Compose 需要支持 `env_file.format: raw`。将 `WQN_COMPOSE_ENV_DIR` 设为该目录后，同时传入基础文件和生成的构建参数：

```bash
export WQN_COMPOSE_ENV_DIR="$(mktemp -d)/inputs"
bash deploy/update-env.sh --render-compose "$WQN_COMPOSE_ENV_DIR"
docker compose --env-file "$(python3 deploy/release_config.py path)" -f web/docker-compose.yml -f "$WQN_COMPOSE_ENV_DIR/inputs.json" config --quiet
```

主工作树当前的旧 App 版本支持统一的 OpenCode 主模型配置。启用 OpenCode 回退需要选择实现回退的源码工作树。

## 架构概览

```
┌──────────────────────────┐     ┌─────────────────────────────┐
│   阿里云 ECS (2GB)        │     │     阿里云 ECS (2GB)        │
│   架构: x86_64 (amd64)   │     │     架构: x86_64 (amd64)   │
│   Docker 容器 (1024m)     │     │     Docker 容器 (1024m)     │
└─────▲──────────▲──────────┘     └───────▲───────────▲──────────┘
      │          │                        │           │
      └──────────┴────────────────────────┴───────────┘
                          │
                   ┌───────▼───────┐
                   │   Supabase    │
                   │ data.helema.cn│
                   │  PostgreSQL  │
                   │   Auth       │
                   │   Storage    │
                   └──────────────┘
```

**关键设计原则：**

- 所有持久化数据存储在 `data.helema.cn` 自托管 Supabase
- 每台机器只运行一个 Docker 容器，内存严格隔离
- 阿里云 ACR 作为镜像中转站，机器从 ACR 拉取镜像

---

## 系统要求

### 阿里云 ECS

- 架构：**x86_64 (amd64)**
- 内存：2GB RAM
- 系统：Ubuntu 22.04+ / Debian 12+
- Docker 版本：20.10+
- 网络：公网访问

---

## 第一步：在阿里云控制台配置 ACR（容器镜像服务）

1. 登录 [阿里云容器镜像服务控制台](https://cr.console.aliyun.com)
2. 创建**企业版**或**个人版**实例
3. 创建**命名空间**（Namespace），如 `wqn`
4. 创建**镜像仓库**，如 `wqn`
5. 设置**访问凭证**（固定密码）
6. 记录以下信息：
   - 登录服务器：`registry.cn-<region>.aliyuncs.com`
   - 命名空间：`wqn`
   - 仓库名：`wqn`
   - 用户名：你的阿里云 AccessKey ID
   - 密码：你的 AccessKey Secret

---

## 第二步：在本地构建并推送镜像

### 前置条件

- Windows/macOS/Linux 开发机
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) 已安装并运行
- **Docker Desktop 设置**：勾选 `Settings → General → "Enable container images"`

### 凭证配置

脚本从 `web/.env.production` 读取 ACR 凭证。

1. 创建配置文件：

```powershell
cd D:\projects\Ali\Wrong-Question-Notebook
cp web\.env.production.template web\.env.production
```

2. 编辑 `web/.env.production`，填入你的 ACR 信息：

```bash
ACR_SERVER=crpi-xxxxxxxxxxxx.cn-hangzhou.personal.cr.aliyuncs.com
ACR_NAMESPACE=your-namespace
ACR_REPO=wqn
ACR_USERNAME=your-username          # 你的阿里云用户名
ACR_PASSWORD=your-acr-password       # 你在 ACR 里设置的固定密码
```

> `.env.production` 已被 `.gitignore` 排除，不会提交到 Git。

### 构建镜像

```powershell
# 默认 latest tag
.\deploy\build-and-push.ps1

# 指定版本 tag（推荐，方便回滚）
.\deploy\build-and-push.ps1 -Tag "v1.0.0"

# 构建推送后自动部署到 SSH Host `aliyun`
.\deploy\build-and-push.ps1 -DeployAliyun

# 或使用双击友好的 bat 入口：选 worktree，然后构建、推送并部署到 SSH Host `aliyun`
.\deploy\web-deploy.bat
```

### 可选：自动推送到阿里云 ECS

本地 OpenSSH 配置需要包含 `aliyun` Host：

```sshconfig
Host aliyun
    HostName your-ecs-ip
    User root
    IdentityFile ~/.ssh/your-key.pem
```

完整发布先拉取已经推送的镜像摘要，核对构建输入与当前 ENV，再创建新的目标容器。健康检查和 ENV 校验成功后，清理此次替换保留的旧容器。

远程部署只会从本地配置生成主应用运行时白名单文件；
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` 仅通过 BuildKit secret 参与构建，不会进入容器环境。
Realtime 发布同样从本地配置派生独立的 `~/.env.wqn-realtime`，不会上传 ACR 凭证、
主应用 AI key 或整份 `.env.production`。两个容器通过私有 `wqn-runtime` 网络通信，
Realtime 的 `WQN_INTERNAL_API_BASE` 应设为 `http://wqn:3000`。

可选参数：

```powershell
.\deploy\build-and-push.ps1 -DeployAliyun `
  -AliyunSshHost aliyun `
  -AliyunContainerName wqn-app `
  -AliyunPortMap 3000:3000 `
  -AliyunNetworkName wqn-runtime
```

### 验证镜像已推送

在阿里云 ACR 控制台 → 镜像仓库 → 查看镜像版本，确认镜像已推送。

---

## 第三步：部署到目标机器

### 3.1 配置环境变量

在目标机器的 `web/` 目录下：

```bash
cd /path/to/Wrong-Question-Notebook/web
cp .env.production.template .env.production
nano .env.production   # 填写真实值
```

必需的配置项：

```bash
# ACR 凭证（部署时用来登录和拉取镜像）
ACR_SERVER=registry.cn-hangzhou.aliyuncs.com
ACR_NAMESPACE=your-namespace
ACR_REPO=wqn
ACR_USERNAME=your-access-key-id
ACR_PASSWORD=your-access-key-secret

# 镜像
IMAGE=registry.cn-hangzhou.aliyuncs.com/your-namespace/wqn:latest

# 自托管 Supabase
NEXT_PUBLIC_SUPABASE_URL=https://data.helema.cn
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY=sb_publishable_xxx
WQN_SUPABASE_EXPECTED_HOST=data.helema.cn
# HTTPS 部署留空；私网 HTTP 部署必须填写与 URL 完全相同的 origin。
WQN_ALLOW_HTTP_SUPABASE_ORIGIN=
SUPABASE_SECRET_KEY=sb_secret_xxx

# Gemini AI（从 Google AI Studio 获取）
GEMINI_API_KEY=your-gemini-api-key

# 站点 URL（用于 sitemap 和规范 URL）
SITE_URL=https://your-domain.com
```

### 3.2 部署由发布主机驱动

不再需要把 `deploy` 目录同步到目标机器上执行脚本：发布主机通过 SSH 直接完成
（`deploy\web-deploy.bat` → `deploy/release.sh` → ECS 上的容器替换流程）。
目标机器只需要 Docker、ACR 登录凭证和 `wqn-runtime` 网络。

回滚不需要额外机制：ACR 保留每一次发布推送过的镜像，用旧 tag 重新发布即可。

### 3.3 手动 Docker 部署（备用）

```bash
cd /path/to/Wrong-Question-Notebook/web

# 登录 ACR
docker login registry.cn-hangzhou.aliyuncs.com -u YOUR_ACCESS_KEY_ID -p YOUR_ACCESS_KEY_SECRET

# 拉取镜像
docker pull registry.cn-hangzhou.aliyuncs.com/your-namespace/wqn:latest

# 启动容器
docker run -d \
  --name wqn \
  --restart unless-stopped \
  -p 3000:3000 \
  -e NODE_ENV=production \
  -e NEXT_TELEMETRY_DISABLED=1 \
  -e NEXT_PUBLIC_SUPABASE_URL="https://data.helema.cn" \
  -e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY="xxx" \
  -e WQN_SUPABASE_EXPECTED_HOST="data.helema.cn" \
  -e WQN_ALLOW_HTTP_SUPABASE_ORIGIN="" \
  -e SUPABASE_SECRET_KEY="xxx" \
  -e GEMINI_API_KEY="xxx" \
  -e SITE_URL="http://localhost:3000" \
  registry.cn-hangzhou.aliyuncs.com/your-namespace/wqn:latest

# 验证
curl http://localhost:3000/api/health
```

---

## 第四步：配置域名和反向代理（可选但推荐）

### 阿里云 ECS 配置

1. **反向代理**：使用 Nginx/Caddy 将 HTTPS 请求转发到 Docker 容器

示例 Nginx 配置：

```nginx
server {
    listen 443 ssl;
    server_name wqn.your-domain.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        # Never append client-supplied X-Forwarded-For values: rate limiting
        # and logs read the left-most entry as the client address.
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

---

## 内存占用估算

| 组件         | 阿里云 ECS (2GB) |
| ------------ | ---------------- |
| 宿主机预留   | ~600MB           |
| WQN 容器限制 | 1024MB           |
| Node.js 堆   | 512MB            |
| 共享内存     | 64MB             |
| 估算总占用   | ~1100MB          |
| **安全余量** | **~900MB**       |

---

## 常见问题

### Q: Docker 构建失败，提示 `node: command not found`

确保在 `web/` 目录下运行构建脚本，而不是项目根目录。

### Q: 容器启动后立即退出

检查日志：`docker logs wqn`，通常是环境变量缺失导致的。

### Q: 如何更新到新版本？

```bash
# 更新镜像
./deploy.sh --restart   # 会自动拉取最新镜像并重启

# 或手动
docker pull registry.cn-hangzhou.aliyuncs.com/wqn/wqn:latest
docker compose -f docker-compose.yml -f "$WQN_COMPOSE_ENV_DIR/inputs.json" up -d
```

### Q: 如何回滚到旧版本？

使用版本标签构建不同版本：

```powershell
.\deploy\build-and-push.ps1 ... -Tag "v1.2.3"
```

目标机器上修改 `.env.production` 中的 `IMAGE_VERSION=v1.2.3`，然后重启。

### Q: 健康检查失败

```bash
docker exec wqn wget -qO- http://localhost:3000/api/health
```

确认 API 端点返回 `{"status":"ok"}`。

---

## 维护命令

```bash
# 查看容器资源使用
docker stats

# 进入容器调试
docker exec -it wqn sh

# 查看 Next.js 日志
docker logs wqn --tail 100

# 完全重建
docker compose -f docker-compose.yml down --rmi all
docker compose -f docker-compose.yml -f "$WQN_COMPOSE_ENV_DIR/inputs.json" up -d --build
```
