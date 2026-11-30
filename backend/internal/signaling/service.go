package signaling

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

type ServiceOptions struct {
	MaxPeersPerRoom int
	ReadLimit       int64
	AllowedOrigins  []string
	Logger          *slog.Logger
}

type Service struct {
	rooms           map[string]*room
	mu              sync.RWMutex
	maxPeersPerRoom int
	readLimit       int64
	allowedOrigins  map[string]struct{}
	logger          *slog.Logger
	upgrader        websocket.Upgrader
	peerCount       atomic.Int64
}

type room struct{ peers map[*peer]struct{} }

type peer struct {
	id     string
	name   string
	roomID string
	conn   *websocket.Conn
	write  sync.Mutex
}

func NewService(options ServiceOptions) *Service {
	logger := options.Logger
	if logger == nil {
		logger = slog.Default()
	}
	if options.MaxPeersPerRoom < 2 {
		options.MaxPeersPerRoom = 2
	}
	if options.ReadLimit < 1024 {
		options.ReadLimit = 1 << 20
	}
	origins := make(map[string]struct{}, len(options.AllowedOrigins))
	for _, origin := range options.AllowedOrigins {
		origins[strings.TrimRight(strings.TrimSpace(origin), "/")] = struct{}{}
	}
	return &Service{
		rooms:           make(map[string]*room),
		maxPeersPerRoom: options.MaxPeersPerRoom,
		readLimit:       options.ReadLimit,
		allowedOrigins:  origins,
		logger:          logger,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  1024,
			WriteBufferSize: 1024,
			CheckOrigin: func(request *http.Request) bool {
				if len(origins) == 0 {
					return true
				}
				_, ok := origins[strings.TrimRight(request.Header.Get("Origin"), "/")]
				return ok
			},
		},
	}
}

func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", s.healthz)
	mux.HandleFunc("/ws", s.websocket)
	mux.HandleFunc("/", func(response http.ResponseWriter, request *http.Request) {
		http.Error(response, `{"error":"Not found"}`, http.StatusNotFound)
	})
	return mux
}

func (s *Service) healthz(response http.ResponseWriter, _ *http.Request) {
	s.mu.RLock()
	rooms := len(s.rooms)
	s.mu.RUnlock()
	writeJSON(response, http.StatusOK, ServerMessage{
		"ok":        true,
		"rooms":     rooms,
		"peers":     s.peerCount.Load(),
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
	})
}

func (s *Service) websocket(response http.ResponseWriter, request *http.Request) {
	connection, err := s.upgrader.Upgrade(response, request, nil)
	if err != nil {
		s.logger.Warn("websocket upgrade failed", "error", err)
		return
	}
	peer := &peer{id: newID(), name: "访客", conn: connection}
	s.peerCount.Add(1)
	defer func() {
		s.removePeer(peer)
		s.peerCount.Add(-1)
		_ = connection.Close()
	}()
	connection.SetReadLimit(s.readLimit)
	_ = s.send(peer, ServerMessage{"type": "connected", "peerId": peer.id})
	for {
		messageType, data, readErr := connection.ReadMessage()
		if readErr != nil {
			return
		}
		if messageType != websocket.TextMessage {
			_ = s.send(peer, ServerMessage{"type": "error", "message": "消息必须是文本 JSON"})
			continue
		}
		s.handleMessage(peer, data)
	}
}

func (s *Service) handleMessage(client *peer, data []byte) {
	message, err := parseClientMessage(data)
	if err != nil {
		_ = s.send(client, ServerMessage{"type": "error", "message": err.Error()})
		return
	}
	switch message.Type {
	case TypeJoin:
		s.joinRoom(client, message)
	case TypeLeave:
		_ = client.conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, "leave"), time.Now().Add(time.Second))
		_ = client.conn.Close()
	default:
		s.relaySignal(client, message)
	}
}

func (s *Service) joinRoom(client *peer, message ClientMessage) {
	roomID := stringValue(message.RoomID, "", 64)
	name := stringValue(message.Name, "访客", 32)
	if roomID == "" {
		_ = s.send(client, ServerMessage{"type": "error", "message": "roomId 不能为空"})
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if client.roomID != "" {
		return
	}
	current := s.rooms[roomID]
	if current == nil {
		current = &room{peers: make(map[*peer]struct{})}
		s.rooms[roomID] = current
	}
	if len(current.peers) >= s.maxPeersPerRoom {
		_ = s.send(client, ServerMessage{"type": "room-full", "roomId": roomID})
		return
	}
	client.roomID, client.name = roomID, name
	current.peers[client] = struct{}{}
	_ = s.send(client, ServerMessage{"type": "joined", "roomId": roomID, "peerId": client.id, "peerCount": len(current.peers)})
	if len(current.peers) == 1 {
		_ = s.send(client, ServerMessage{"type": "waiting", "roomId": roomID})
		return
	}
	peers := make([]*peer, 0, len(current.peers))
	for item := range current.peers {
		peers = append(peers, item)
	}
	_ = s.send(peers[0], ServerMessage{"type": "peer-ready", "peerId": peers[1].id, "shouldCreateOffer": true})
	_ = s.send(peers[1], ServerMessage{"type": "peer-ready", "peerId": peers[0].id, "shouldCreateOffer": false})
}

func (s *Service) relaySignal(client *peer, message ClientMessage) {
	s.mu.RLock()
	current := s.rooms[client.roomID]
	if current == nil {
		s.mu.RUnlock()
		_ = s.send(client, ServerMessage{"type": "error", "message": "请先加入房间"})
		return
	}
	for item := range current.peers {
		if item != client {
			_ = s.send(item, ServerMessage{"type": message.Type, "from": client.id, "payload": json.RawMessage(message.Payload)})
		}
	}
	s.mu.RUnlock()
}

func (s *Service) removePeer(client *peer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if client.roomID == "" {
		return
	}
	current := s.rooms[client.roomID]
	if current == nil {
		return
	}
	delete(current.peers, client)
	for item := range current.peers {
		_ = s.send(item, ServerMessage{"type": "peer-left", "peerId": client.id})
	}
	if len(current.peers) == 0 {
		delete(s.rooms, client.roomID)
	}
	client.roomID = ""
}

func (s *Service) send(target *peer, message ServerMessage) error {
	target.write.Lock()
	defer target.write.Unlock()
	return target.conn.WriteJSON(message)
}

func writeJSON(response http.ResponseWriter, status int, value any) {
	response.Header().Set("Content-Type", "application/json; charset=utf-8")
	response.WriteHeader(status)
	_ = json.NewEncoder(response).Encode(value)
}

func newID() string {
	var bytes [16]byte
	if _, err := rand.Read(bytes[:]); err == nil {
		return fmt.Sprintf("%x-%x-%x-%x-%x", bytes[0:4], bytes[4:6], bytes[6:8], bytes[8:10], bytes[10:16])
	}
	return time.Now().UTC().Format("20060102T150405.000000000")
}
