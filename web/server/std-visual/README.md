# STD 绘图服务

从 WQN 的 `web` 目录构建独立镜像。

```sh
docker build -f server/std-visual/Dockerfile -t wqn-std-visual .
```

在私有网络给 App 提供 `POST /render`。渲染容器以普通用户运行，宿主需要允许 Chromium 沙箱创建用户命名空间，并对渲染容器设置 CPU、内存、进程和网络限制。为容器配置共享密钥 `WQN_STD_VISUAL_RENDER_SECRET`，避免挂载凭据或业务数据。脚本、外部资源和 Service Worker 由渲染器拒绝。

App 配置 `WQN_ESP32_STD_PROGRESSIVE_DISCLOSURE=true`、`WQN_ESP32_STD_VISUALS=true`、私网 `WQN_STD_VISUAL_RENDER_URL` 和同一密钥。绘图开关默认关闭，只有声明 `X-WQN-Ai-Visual: 1` 的已确认 STD 请求可发现绘图能力。

位图临时保存在单个 App 进程中，按账号和设备授权，有 30 分钟有效期及容量上限。生成和下载需要路由到同一 App 实例。进程重启或过期后界面使用替代说明。

`node --test server/std-visual/render.test.mjs` 验证静态内容约束。安装 Chromium 后，可用 `node server/std-visual/smoke.mjs` 验证真实 SVG/HTML 栅格化。
