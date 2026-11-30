import { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";

type LogKind = "system" | "signal" | "media" | "data";
type LogEntry = {
  id: number;
  time: string;
  label: string;
  message: string;
  kind: LogKind;
};
type SignalType = "offer" | "answer" | "ice-candidate";
type SignalMessage = {
  type: string;
  roomId?: string;
  peerId?: string;
  peerCount?: number;
  shouldCreateOffer?: boolean;
  from?: string;
  payload?: RTCSessionDescriptionInit | RTCIceCandidateInit;
  message?: string;
};

const initialLogs: LogEntry[] = [
  {
    id: 0,
    time: "就绪",
    label: "SYSTEM",
    message: "输入房间号后点击「加入房间」，等待另一位浏览器连接",
    kind: "system",
  },
];
const flowSteps = [
  ["01", "获取媒体", "getUserMedia"],
  ["02", "创建连接", "RTCPeerConnection"],
  ["03", "交换描述", "offer / answer"],
  ["04", "交换候选", "ICE candidates"],
  ["05", "建立通道", "track + DataChannel"],
];

function App() {
  // Each browser owns one peer connection. The server only forwards signaling messages.
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const candidateQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const peerIdRef = useRef<string | null>(null);
  const logIdRef = useRef(1);
  const [logs, setLogs] = useState<LogEntry[]>(initialLogs);
  const [isRunning, setIsRunning] = useState(false);
  const [isMediaReady, setIsMediaReady] = useState(false);
  const [roomId, setRoomId] = useState("webrtc-demo");
  const [socketState, setSocketState] = useState("未连接");
  const [roomState, setRoomState] = useState("未加入");
  const [connectionState, setConnectionState] = useState("未连接");
  const [iceState, setIceState] = useState("等待候选");
  const [dataState, setDataState] = useState("未建立");
  const [message, setMessage] = useState("Hello WebRTC");
  const [chatMessages, setChatMessages] = useState<string[]>([]);

  const addLog = useCallback((label: string, text: string, kind: LogKind) => {
    const time = new Date().toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    setLogs((current) => [
      ...current.slice(-18),
      { id: logIdRef.current++, time, label, message: text, kind },
    ]);
  }, []);

  const stopExperiment = useCallback(() => {
    // Stop both network and media resources so a second run starts cleanly.
    pcRef.current?.close();
    wsRef.current?.close();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    pcRef.current = null;
    wsRef.current = null;
    channelRef.current = null;
    localStreamRef.current = null;
    candidateQueueRef.current = [];
    peerIdRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    setIsRunning(false);
    setIsMediaReady(false);
    setSocketState("未连接");
    setRoomState("未加入");
    setConnectionState("未连接");
    setIceState("等待候选");
    setDataState("未建立");
    setChatMessages([]);
  }, []);
  useEffect(() => stopExperiment, [stopExperiment]);

  const startMedia = useCallback(async () => {
    if (localStreamRef.current) return localStreamRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      addLog("MEDIA", "当前浏览器不支持 getUserMedia", "media");
      throw new Error("media-unavailable");
    }
    // getUserMedia is the capture step; it does not send anything by itself.
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: true,
    });
    localStreamRef.current = stream;
    if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    setIsMediaReady(true);
    addLog("MEDIA", "拿到本地音视频轨道（1 video + 1 audio）", "media");
    return stream;
  }, [addLog]);

  const sendSignal = useCallback((type: SignalType, payload: RTCSessionDescriptionInit | RTCIceCandidateInit) => {
    const socket = wsRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type, payload }));
  }, []);

  const applyQueuedCandidates = useCallback(async (pc: RTCPeerConnection) => {
    // ICE can arrive before the remote SDP. Hold it until setRemoteDescription finishes.
    const candidates = candidateQueueRef.current.splice(0);
    await Promise.all(candidates.map((candidate) => pc.addIceCandidate(candidate)));
  }, []);

  const handleSignal = useCallback(async (message: SignalMessage, pc: RTCPeerConnection) => {
    if (message.type === "peer-ready" && message.shouldCreateOffer) {
      // Only the first peer creates the data channel and starts offer/answer negotiation.
      addLog("ROOM", "房间内已有另一位浏览器，Peer A 创建 offer", "signal");
      const channel = pc.createDataChannel("demo-chat");
      channelRef.current = channel;
      channel.onopen = () => { setDataState("已打开"); addLog("DATA", "DataChannel「demo-chat」已打开", "data"); };
      channel.onclose = () => setDataState("已关闭");
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendSignal("offer", offer);
      addLog("SIGNAL", "通过 WebSocket 转发 offer", "signal");
      return;
    }
    if (message.type === "offer" && message.payload) {
      // The answerer applies the offer, creates an answer, and sends it back via WebSocket.
      await pc.setRemoteDescription(message.payload as RTCSessionDescriptionInit);
      await applyQueuedCandidates(pc);
      addLog("SIGNAL", "收到 offer，设置远端描述", "signal");
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal("answer", answer);
      addLog("SIGNAL", "创建 answer 并通过 WebSocket 返回", "signal");
      return;
    }
    if (message.type === "answer" && message.payload) {
      await pc.setRemoteDescription(message.payload as RTCSessionDescriptionInit);
      await applyQueuedCandidates(pc);
      addLog("SIGNAL", "收到 answer，SDP 协商完成", "signal");
      return;
    }
    if (message.type === "ice-candidate" && message.payload) {
      // addIceCandidate completes the network-path exchange after SDP is known.
      if (pc.remoteDescription) await pc.addIceCandidate(message.payload as RTCIceCandidateInit);
      else candidateQueueRef.current.push(message.payload as RTCIceCandidateInit);
      addLog("ICE", "通过 WebSocket 转发 ICE candidate", "signal");
    }
  }, [addLog, applyQueuedCandidates, sendSignal]);

  const connectPeers = useCallback(async () => {
    if (isRunning || !roomId.trim()) return;
    try {
      const stream = await startMedia();
      const pc = new RTCPeerConnection();
      pcRef.current = pc;
      // ICE candidates are signaling data; media never passes through this WebSocket.
      pc.onicecandidate = (event) => { if (event.candidate) sendSignal("ice-candidate", event.candidate.toJSON()); };
      pc.ontrack = (event) => {
        if (remoteVideoRef.current && event.streams[0]) remoteVideoRef.current.srcObject = event.streams[0];
        addLog("MEDIA", "收到远端 ontrack，媒体来自另一台浏览器", "media");
      };
      pc.onconnectionstatechange = () => { setConnectionState(pc.connectionState); if (pc.connectionState === "connected") addLog("SYSTEM", "P2P 连接状态：connected", "system"); };
      pc.oniceconnectionstatechange = () => setIceState(pc.iceConnectionState);
      // addTrack hands captured audio/video tracks to WebRTC's RTP sender.
      stream.getTracks().forEach((track) => { pc.addTrack(track, stream); addLog("MEDIA", `addTrack(${track.kind})：媒体轨道进入 PeerConnection`, "media"); });
      pc.ondatachannel = (event) => { const channel = event.channel; channelRef.current = channel; channel.onopen = () => { setDataState("已打开"); addLog("DATA", "收到对端 DataChannel，通道已打开", "data"); }; channel.onclose = () => setDataState("已关闭"); channel.onmessage = (messageEvent) => { setChatMessages((current) => [...current, `对方收到：${messageEvent.data}`]); addLog("DATA", `收到 DataChannel 消息：${messageEvent.data}`, "data"); }; };
      const signalingProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const signalingUrl = import.meta.env.VITE_SIGNALING_URL || `${signalingProtocol}//${window.location.host}/ws`;
      const socket = new WebSocket(signalingUrl);
      wsRef.current = socket;
      socket.onopen = () => { setSocketState("已连接"); socket.send(JSON.stringify({ type: "join", roomId: roomId.trim(), name: "WebRTC 学习者" })); addLog("ROOM", `通过 WebSocket 加入房间：${roomId.trim()}`, "signal"); };
      // The server sends room events and forwards offer/answer/candidate payloads.
      socket.onmessage = (event) => { const incoming = JSON.parse(event.data) as SignalMessage; if (incoming.type === "connected") peerIdRef.current = incoming.peerId ?? null; if (incoming.type === "joined") { setRoomState(`房间 ${incoming.roomId}`); setIsRunning(true); } if (incoming.type === "waiting") { addLog("ROOM", "已加入房间，等待第二个浏览器", "system"); } if (incoming.type === "peer-ready") addLog("ROOM", "第二个浏览器已加入，开始交换 SDP", "signal"); if (incoming.type === "room-full") { addLog("SYSTEM", "房间已满，请换一个房间号", "system"); stopExperiment(); } if (incoming.type === "peer-left") { addLog("ROOM", "对方已离开房间", "system"); setConnectionState("对方已离开"); } void handleSignal(incoming, pc); };
      socket.onerror = () => addLog("SYSTEM", "WebSocket 连接失败，请确认信令服务已启动", "system");
      socket.onclose = () => setSocketState("已断开");
    } catch (error) {
      addLog("SYSTEM", error instanceof Error && error.message === "media-unavailable" ? "浏览器不支持媒体设备" : "启动失败，请检查摄像头权限", "system");
      stopExperiment();
    }
  }, [addLog, handleSignal, isRunning, roomId, sendSignal, startMedia, stopExperiment]);

  const sendMessage = () => {
    const trimmed = message.trim();
    if (!trimmed || channelRef.current?.readyState !== "open") return;
    channelRef.current.send(trimmed);
    setChatMessages((current) => [...current, `Peer A 发送：${trimmed}`]);
    addLog("DATA", `Peer A send()：${trimmed}`, "data");
    setMessage("");
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div>
            <p className="eyebrow">BROWSER LAB / 01</p>
            <h1>WebRTC 工作原理实验室</h1>
          </div>
        </div>
        <div className="topbar-meta">
          <span className={`status-dot ${isRunning ? "active" : ""}`} />
          <span>{isRunning ? "实验运行中" : "等待开始"}</span>
          <span className="secure-chip">WS SIGNALING</span>
        </div>
      </header>
      <section className="intro-band">
        <div>
          <p className="eyebrow accent">INTERACTIVE EXPLAINER</p>
          <h2>把一次 WebRTC 连接拆开看。</h2>
          <p className="intro-copy">
            打开两个浏览器标签页加入同一个房间，观察媒体采集、SDP 协商、ICE
            穿透与 DataChannel 如何串成一条实时链路。
          </p>
        </div>
        <div className="intro-note">
          <span>TIP</span>
          <p>
            真实应用里的 offer / answer 和 candidate 会通过 WebSocket
            等信令服务器转发。
          </p>
        </div>
      </section>
      <div className="workspace-grid">
        <aside className="control-column">
          <section className="panel control-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">CONTROL DECK</p>
                <h3>实验控制台</h3>
              </div>
              <span className="panel-number">A1</span>
            </div>
            <label className="room-field"><span>房间号</span><input value={roomId} onChange={(event) => setRoomId(event.target.value)} placeholder="例如：team-01" disabled={isRunning} /></label>
            <button
              className="primary-button"
              type="button"
              onClick={() => void connectPeers()}
              disabled={isRunning}
            >
              <span className="button-icon">▶</span>
              {isRunning ? "已加入房间" : "加入房间并开始"}
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={stopExperiment}
              disabled={!isRunning && !isMediaReady}
            >
              <span className="button-icon">■</span>重置实验
            </button>
            <div className="metric-list">
              <div>
                <span>PeerConnection</span>
                <strong>{connectionState}</strong>
              </div>
              <div>
                <span>ICE 状态</span>
                <strong>{iceState}</strong>
              </div>
              <div>
                <span>DataChannel</span>
                <strong>{dataState}</strong>
              </div>
              <div>
                <span>WebSocket</span>
                <strong>{socketState}</strong>
              </div>
              <div>
                <span>房间</span>
                <strong>{roomState}</strong>
              </div>
            </div>
          </section>
          <section className="panel flow-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">THE SEQUENCE</p>
                <h3>连接五步</h3>
              </div>
              <span className="panel-number">FLOW</span>
            </div>
            <ol className="flow-list">
              {flowSteps.map(([number, title, detail]) => (
                <li key={number}>
                  <span className="step-number">{number}</span>
                  <span>
                    <strong>{title}</strong>
                    <small>{detail}</small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <section className="panel log-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">EVENT STREAM</p>
                <h3>信令时间线</h3>
              </div>
              <span className="live-label">● LIVE</span>
            </div>
            <div className="log-list">
              {logs.map((entry) => (
                <div className={`log-entry ${entry.kind}`} key={entry.id}>
                  <div className="log-meta">
                    <span>{entry.label}</span>
                    <time>{entry.time}</time>
                  </div>
                  <p>{entry.message}</p>
                </div>
              ))}
            </div>
          </section>
        </aside>
        <section className="stage-column">
          <section className="panel video-panel">
            <div className="panel-heading stage-heading">
              <div>
            <p className="eyebrow">MEDIA PIPELINE / P2P</p>
                <h3>媒体轨道</h3>
              </div>
              <div className="track-badges">
                <span>VIDEO</span>
                <span>AUDIO</span>
              </div>
            </div>
            <div className="video-grid">
              <div className="video-card">
                <div className="video-label">
                  <span className="video-dot local" />
                  LOCAL <small>本地摄像头</small>
                </div>
                <video ref={localVideoRef} autoPlay muted playsInline />
                {!isMediaReady && (
                  <div className="video-placeholder">
                    <span>等待本地媒体</span>
                    <small>getUserMedia()</small>
                  </div>
                )}
              </div>
              <div className="video-card">
                <div className="video-label">
                  <span className="video-dot remote" />
                  REMOTE <small>另一浏览器</small>
                </div>
                <video ref={remoteVideoRef} autoPlay playsInline />
                {!isRunning && (
                  <div className="video-placeholder">
                    <span>等待远端轨道</span>
                    <small>ontrack</small>
                  </div>
                )}
              </div>
            </div>
            <div className="route-rail">
              <span>addTrack()</span>
              <i />
              <span>RTP / SRTP</span>
              <i />
              <span>ontrack</span>
            </div>
          </section>
          <section className="panel channel-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">DIRECT DATA PATH</p>
                <h3>DataChannel 小聊天室</h3>
              </div>
              <span
                className={`channel-status ${dataState === "已打开" ? "open" : ""}`}
              >
                {dataState}
              </span>
            </div>
            <div className="chat-body">
              <div className="chat-empty">
                {chatMessages.length === 0 ? (
                  <>
                    <span className="chat-glyph">↗</span>
                    <p>连接成功后，从 Peer A 发一条消息</p>
                  </>
                ) : (
                  chatMessages.map((item, index) => (
                    <p className="chat-message" key={`${item}-${index}`}>
                      {item}
                    </p>
                  ))
                )}
              </div>
              <div className="chat-compose">
                <input
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") sendMessage();
                  }}
                  placeholder="输入一条消息..."
                  disabled={dataState !== "已打开"}
                />
                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={dataState !== "已打开"}
                  aria-label="发送消息"
                >
                  ↗
                </button>
              </div>
            </div>
          </section>
          <section className="insight-grid">
            <div className="insight-card coral">
              <span>01 / SIGNALING</span>
              <h4>信令不是 WebRTC 本身</h4>
              <p>浏览器只负责生成和应用 SDP。当前项目用 WebSocket 服务端转发 offer、answer 和 ICE，不转发音视频。</p>
            </div>
            <div className="insight-card teal">
              <span>02 / ICE</span>
              <h4>候选地址让两端找到彼此</h4>
              <p>
                ICE 会收集 host、srflx、relay 地址，再通过 STUN / TURN
                选择可用路径。
              </p>
            </div>
          </section>
        </section>
        <aside className="principle-column">
          <section className="panel principle-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">UNDER THE HOOD</p>
                <h3>发生了什么？</h3>
              </div>
              <span className="panel-number">MAP</span>
            </div>
            <div className="peer-map">
              <div className="peer-node peer-a">
                <span className="node-ring" />
                <strong>Peer A</strong>
                <small>发起方</small>
                <em>offer</em>
              </div>
              <div className="map-lines">
                <span />
                <span />
                <span />
              </div>
              <div className="peer-node peer-b">
                <span className="node-ring" />
                <strong>Peer B</strong>
                <small>接收方</small>
                <em>answer</em>
              </div>
            </div>
            <div className="map-legend">
              <span>
                <i className="legend-signal" />
                SDP / ICE
              </span>
              <span>
                <i className="legend-media" />
                媒体轨道
              </span>
              <span>
                <i className="legend-data" />
                数据通道
              </span>
            </div>
          </section>
          <section className="panel glossary-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">GLOSSARY</p>
                <h3>三个关键词</h3>
              </div>
            </div>
            <dl>
              <div>
                <dt>SDP</dt>
                <dd>描述「我支持什么编码、地址和能力」。</dd>
              </div>
              <div>
                <dt>ICE</dt>
                <dd>寻找两端之间真正能走通的网络路径。</dd>
              </div>
              <div>
                <dt>RTP</dt>
                <dd>承载音视频包；DataChannel 则走 SCTP。</dd>
              </div>
            </dl>
          </section>
          <section className="panel browser-panel">
            <p className="eyebrow">TRY IT YOURSELF</p>
            <h3>打开 DevTools</h3>
            <p>
              在 Console 里查看 <code>RTCPeerConnection</code>，在 Network →
              WebRTC 观察候选地址和编码器。
            </p>
            <a
              href="https://developer.mozilla.org/zh-CN/docs/Web/API/WebRTC_API"
              target="_blank"
              rel="noreferrer"
            >
              阅读 MDN WebRTC 文档 <span>↗</span>
            </a>
          </section>
        </aside>
      </div>
      <footer>
        <span>WEBRTC LEARNING LAB</span>
        <span>用浏览器理解浏览器</span>
        <span>V 1.0 / WS SIGNALING DEMO</span>
      </footer>
    </main>
  );
}

export default App;
