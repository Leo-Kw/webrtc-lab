package signaling

import (
	"encoding/json"
	"fmt"
	"strings"
)

const (
	TypeJoin         = "join"
	TypeLeave        = "leave"
	TypeOffer        = "offer"
	TypeAnswer       = "answer"
	TypeICECandidate = "ice-candidate"
)

type ClientMessage struct {
	Type    string          `json:"type"`
	RoomID  any             `json:"roomId,omitempty"`
	Name    any             `json:"name,omitempty"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

type ServerMessage map[string]any

func parseClientMessage(data []byte) (ClientMessage, error) {
	var message ClientMessage
	if err := json.Unmarshal(data, &message); err != nil {
		return ClientMessage{}, fmt.Errorf("消息必须是合法 JSON")
	}
	switch message.Type {
	case TypeJoin, TypeLeave, TypeOffer, TypeAnswer, TypeICECandidate:
		return message, nil
	default:
		return ClientMessage{}, fmt.Errorf("消息必须是合法 JSON 和已知协议类型")
	}
}

func stringValue(value any, fallback string, maxLength int) string {
	text, ok := value.(string)
	if !ok {
		return fallback
	}
	text = strings.TrimSpace(text)
	if len(text) > maxLength {
		text = text[:maxLength]
	}
	if text == "" {
		return fallback
	}
	return text
}
