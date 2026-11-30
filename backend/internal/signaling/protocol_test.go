package signaling

import "testing"

func TestParseClientMessage(t *testing.T) {
	message, err := parseClientMessage([]byte(`{"type":"join","roomId":"demo"}`))
	if err != nil || message.Type != TypeJoin {
		t.Fatalf("parseClientMessage() = %+v, %v", message, err)
	}
}

func TestParseClientMessageRejectsUnknownType(t *testing.T) {
	if _, err := parseClientMessage([]byte(`{"type":"unknown"}`)); err == nil {
		t.Fatal("parseClientMessage() expected an error")
	}
}

func TestStringValue(t *testing.T) {
	if got := stringValue("  room  ", "fallback", 10); got != "room" {
		t.Fatalf("stringValue() = %q", got)
	}
	if got := stringValue("123456", "fallback", 3); got != "123" {
		t.Fatalf("stringValue() truncation = %q", got)
	}
}
