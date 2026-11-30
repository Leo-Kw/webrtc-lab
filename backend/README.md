# WebRTC Learning Lab Backend

独立的 Go + `gorilla/websocket` WebSocket 信令服务。它只负责：

- 房间管理，每个房间最多两人
- 转发 `offer`、`answer`、`ice-candidate`
- 广播 `waiting`、`peer-ready`、`peer-left`
- 提供 `/healthz` 健康检查

服务端不会读取、保存或转发音视频媒体。SDP / ICE 协商完成后，音视频由浏览器通过 WebRTC P2P 传输。

## 启动

```powershell
go mod download
go run ./cmd/server
```

默认监听 `0.0.0.0:8787`，可通过环境变量修改：

```powershell
$env:HOST="127.0.0.1"
$env:PORT=8788
$env:MAX_PEERS_PER_ROOM=2
go run ./cmd/server
```

可选配置：`WS_READ_LIMIT_BYTES` 限制单条 WebSocket 消息大小；`ALLOWED_ORIGINS` 使用逗号分隔的 Origin 白名单。未配置白名单时保持开发环境兼容，生产环境建议显式配置。

WebSocket：`ws://localhost:8787/ws`

健康检查：`http://localhost:8787/healthz`

## 消息格式

客户端加入：

```json
{"type":"join","roomId":"demo","name":"browser-a"}
```

信令转发：

```json
{"type":"offer","payload":{"type":"offer","sdp":"..."}}
```

验证：

```powershell
gofmt -w .\cmd .\internal
go test ./...
go vet ./...
go build -o .\bin\webrtc-signaling.exe .\cmd\server
```
