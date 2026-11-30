# WebRTC Learning Lab Frontend

React + TypeScript + Vite 客户端。负责：

- `getUserMedia()` 获取本地音视频
- 创建 `RTCPeerConnection`
- 通过 WebSocket 发送和接收信令
- 渲染远端媒体轨道
- 使用 DataChannel 发送文本

## 启动

```powershell
npm install
Copy-Item .env.example .env.local
npm run dev
```

开发服务器默认使用 HTTPS，地址为 `https://localhost:5173`。首次启动会使用本机的 `mkcert` 自动生成 `certs/` 下的开发证书；如果本机没有 `mkcert`，请先安装并加入 PATH。

`.env.local`：开发环境保持 `VITE_SIGNALING_URL` 为空，Vite 会将当前页面的 `/ws` 代理到本机 `8787` 端口的信令服务。

如需连接独立部署的信令服务，再填写：

```env
VITE_SIGNALING_URL=ws://localhost:8787/ws
```

生产构建：

```powershell
npm run build
npm run lint
```

前端不包含信令服务，后端请查看 `../backend`。
