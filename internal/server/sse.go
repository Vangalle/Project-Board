package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/Vangalle/Project-Board/internal/store"
)

type sseClient struct {
	ch          chan []byte
	agentFilter string
}

// SSEBroker fans out real-time board and agent events over Server-Sent Events without blocking writers.
type SSEBroker struct {
	mu      sync.RWMutex
	clients map[*sseClient]struct{}
}

func NewSSEBroker() *SSEBroker {
	return &SSEBroker{
		clients: make(map[*sseClient]struct{}),
	}
}

// ClientCount returns the number of currently connected SSE subscribers.
func (b *SSEBroker) ClientCount() int {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return len(b.clients)
}

// Broadcast serializes ev as an SSE frame and pushes it non-blockingly to matching clients.
func (b *SSEBroker) Broadcast(ev store.ChangeEvent) {
	payload, err := json.Marshal(ev)
	if err != nil {
		return
	}
	frame := []byte(fmt.Sprintf("event: %s\ndata: %s\n\n", ev.Type, payload))

	b.mu.RLock()
	defer b.mu.RUnlock()
	for c := range b.clients {
		if c.agentFilter != "" && ev.AgentID != "" && ev.AgentID != "*" && ev.AgentID != c.agentFilter {
			// Still deliver board.reloaded to filtered listeners so they stay synced
			if ev.Type != store.EventBoardReloaded {
				continue
			}
		}
		select {
		case c.ch <- frame:
		default:
			// Slow consumer: drop event rather than blocking the broker
		}
	}
}

// ServeHTTP streams SSE events to a Web UI client or Agent watcher.
func (b *SSEBroker) ServeHTTP(w http.ResponseWriter, r *http.Request, initialVersion int64) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	client := &sseClient{
		ch:          make(chan []byte, 64),
		agentFilter: r.URL.Query().Get("agent"),
	}

	b.mu.Lock()
	b.clients[client] = struct{}{}
	b.mu.Unlock()

	defer func() {
		b.mu.Lock()
		delete(b.clients, client)
		b.mu.Unlock()
	}()

	// Send initial handshake frame
	initMsg, _ := json.Marshal(map[string]any{
		"type":      "connected",
		"version":   initialVersion,
		"timestamp": time.Now().UTC(),
	})
	_, _ = fmt.Fprintf(w, "event: connected\ndata: %s\n\n", initMsg)
	flusher.Flush()

	keepalive := time.NewTicker(25 * time.Second)
	defer keepalive.Stop()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case frame := <-client.ch:
			if _, err := w.Write(frame); err != nil {
				return
			}
			flusher.Flush()
		case <-keepalive.C:
			if _, err := w.Write([]byte(": keepalive\n\n")); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}
