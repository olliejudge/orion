package city

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The city demo (pnpm -C web city:demo) plays the synthetic city's public
// stream from a file: a snapshot, then one line per delta, as the browser
// would receive them. TestDemoReplay writes that file with -update and
// checks it is current otherwise.
const (
	demoSeed   = 2
	demoWarmup = 24 // steps before the snapshot, so the city is already busy
	demoSteps  = 75 // steps recorded after it: 150 s of story, then it loops
)

// demoReplay runs the synthetic city on a fake clock and returns its public
// stream as JSON lines.
func demoReplay(t *testing.T, seed uint64) []byte {
	t.Helper()
	c := newClock()
	f := New(Options{Now: c.now, Version: "demo"})
	s := NewSynthetic(seed, c.now)
	for range demoWarmup {
		s.Step(f)
		c.add(2 * time.Second)
	}
	snap, ch, cancel := f.Subscribe(false)
	defer cancel()
	var out bytes.Buffer
	out.Write(snap.Data)
	out.WriteByte('\n')
	for range demoSteps {
		s.Step(f)
		c.add(2 * time.Second)
		for drained := false; !drained; {
			select {
			case m, ok := <-ch:
				if !ok {
					t.Fatal("demo subscriber was dropped")
				}
				out.Write(m.Data)
				out.WriteByte('\n')
			default:
				drained = true
			}
		}
	}
	return out.Bytes()
}

func TestDemoReplay(t *testing.T) {
	b := demoReplay(t, demoSeed)
	for _, private := range []string{"Synthetic", "synthetic/", "example.invalid", `"private"`, "refs/heads"} {
		if bytes.Contains(b, []byte(private)) {
			t.Errorf("demo replay contains private text %q", private)
		}
	}
	// The story must show the looks the demo is for: a worker waiting on its
	// owner for at least a third of the loop, and the stalled worker.
	waiting, steps := 0, 0
	agents := map[string]Agent{}
	for i, line := range bytes.Split(bytes.TrimSpace(b), []byte("\n")) {
		var m struct {
			Upsert Entities `json:"upsert"`
			Remove struct {
				Agents []string `json:"agents"`
			} `json:"remove"`
			Agents []Agent `json:"agents"`
		}
		if err := json.Unmarshal(line, &m); err != nil {
			t.Fatalf("line %d: %v", i+1, err)
		}
		for _, a := range append(m.Agents, m.Upsert.Agents...) {
			agents[a.ID] = a
		}
		for _, id := range m.Remove.Agents {
			delete(agents, id)
		}
		steps++
		for _, a := range agents {
			if a.Role == "worker" && a.State == Waiting {
				waiting++
				break
			}
		}
	}
	if waiting*3 < steps {
		t.Errorf("a worker waits in only %d of %d lines", waiting, steps)
	}
	p := filepath.Join("..", "..", "web", "src", "city", "demo", "synthetic-public.jsonl")
	if *update {
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(p)
	if err != nil {
		t.Fatalf("%v (run go test ./internal/city -run TestDemoReplay -update)", err)
	}
	if !bytes.Equal(want, b) {
		t.Errorf("%s is stale: run go test ./internal/city -run TestDemoReplay -update", p)
	}
}
