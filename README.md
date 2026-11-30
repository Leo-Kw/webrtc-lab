# WebRTC Learning Lab

一个拆分为两个独立工程的 WebRTC 教学项目：

```text
webrtc-learning-lab/
├─ frontend/   React + TypeScript + Vite
└─ backend/    Go + WebSocket signaling server
```

## 1. 启动后端

```powershell
cd D:\code\webrtc-learning-lab\backend
go mod download
go run ./cmd/server
```

前端开发服务器默认使用 HTTPS，打开 `https://localhost:5173`。首次启动会使用本机的 `mkcert` 自动生成开发证书。

如需让局域网内的另一台电脑加入：

1. 在运行后端和前端的电脑上启动两个服务，并用 `ipconfig` 查看该电脑的局域网 IPv4 地址。
2. 另一台电脑访问 `https://<主机局域网IP>:5173`，例如 `https://192.168.14.125:5173`。
3. 首次访问时接受该开发证书；如果浏览器不信任证书，在另一台电脑安装主机上的 mkcert 根证书，或改用受信任的局域网证书。
4. 两台电脑在页面中输入相同房间号并加入。前端的 `/ws` 会由 Vite 转发到主机上的 `8787` 信令服务。

如果无法访问 `5173`，请在主机防火墙中放行 TCP 端口 `5173`；后端的 `8787` 不需要对局域网暴露，因为它由 Vite 代理访问。

后端默认监听 `http://localhost:8787`，WebSocket 地址是 `ws://localhost:8787/ws`。

健康检查地址：`http://localhost:8787/healthz`

后端只做三件事：维护最多两人的房间、转发 `offer / answer / ice-candidate`、通知加入和离开事件。它不读取或转发音视频媒体。

## 2. 启动前端

```powershell
cd D:\code\webrtc-learning-lab\frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

前端通过 `VITE_SIGNALING_URL` 连接后端；开发环境不配置时默认使用当前页面的 `/ws`，由 Vite 代理到本机的 `8787` 端口。

打开两个浏览器标签页，输入相同房间号并点击“加入房间并开始”。允许摄像头和麦克风权限后，两端会建立真实 WebRTC 连接。

## 3. 生产构建

前端和后端分别构建、部署：

```powershell
cd frontend
npm run build

cd ..\backend
go build -o bin\webrtc-signaling.exe .\cmd\server
bin\webrtc-signaling.exe
```

生产环境只需要把前端静态文件部署到静态站点，把后端部署为 Go 二进制，并把前端的 `VITE_SIGNALING_URL` 指向后端的 `wss://.../ws`。

## 4. WebRTC 流程

1. 前端用 `getUserMedia()` 采集音视频。
2. 每个浏览器创建一个 `RTCPeerConnection`，用 `addTrack()` 注册发送轨道。
3. 房间第一个浏览器创建 offer，通过 WebSocket 发给后端。
4. 后端把 offer 转发给第二个浏览器；第二个浏览器创建 answer 并返回。
5. 双方通过后端转发 ICE candidate，寻找可用网络路径。
6. SDP 与 ICE 完成后，音视频走 WebRTC RTP / SRTP，DataChannel 走 WebRTC 数据通道，不经过 WebSocket 服务。

## 验证

```powershell
cd frontend
npm run build
npm run lint

cd ..\backend
go test ./...
go vet ./...
```
