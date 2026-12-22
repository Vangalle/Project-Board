package runner_test

import (
	"strings"
	"testing"

	"github.com/Vangalle/Project-Board/internal/model"
	"github.com/Vangalle/Project-Board/internal/runner"
	"github.com/Vangalle/Project-Board/internal/store"
)

func TestWindowsToWSLPathConversion(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{`C:\Users\alice\Projects\Board`, `/mnt/c/Users/alice/Projects/Board`},
		{`D:/Work/My Repo/src`, `/mnt/d/Work/My Repo/src`},
		{`E:`, `/mnt/e`},
		{`\\wsl.localhost\Ubuntu\home\alice\proj`, `/home/alice/proj`},
		{`\\wsl$\Debian\opt\app`, `/opt/app`},
		{`/Users/alice/Projects/Project-Board`, `/Users/alice/Projects/Project-Board`},
	}

	for _, tc := range cases {
		got := runner.WindowsToWSLPath(tc.in)
		if got != tc.want {
			t.Errorf("WindowsToWSLPath(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestBuildWSLInvocationAndPreview(t *testing.T) {
	dir := t.TempDir()
	_, err := store.InitProject(store.InitOptions{
		Dir:        dir,
		Title:      "Win+WSL Test",
		WithSample: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}

	// Register equal-status Native Pi and WSL Pi agents
	_, err = st.RegisterAgent(model.AgentConfig{
		ID:        "pi-win-native",
		Name:      "Pi Windows Native",
		Engine:    "pi",
		Runtime:   "native",
		Isolation: "shared",
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.RegisterAgent(model.AgentConfig{
		ID:        "pi-wsl-ubuntu",
		Name:      "Pi WSL Ubuntu",
		Engine:    "pi",
		Runtime:   "wsl",
		WSLDistro: "Ubuntu",
		Tools:     "read,write,edit,bash",
		Isolation: "shared",
	})
	if err != nil {
		t.Fatal(err)
	}

	mgr := runner.NewManager(st)

	nativePrev, err := mgr.PreviewTaskRun("pi-win-native", "T-004", "")
	if err != nil {
		t.Fatalf("native preview: %v", err)
	}
	if nativePrev.Runtime != "native" || strings.Contains(nativePrev.Command, "wsl.exe") {
		t.Fatalf("unexpected native preview: %+v", nativePrev)
	}

	wslPrev, err := mgr.PreviewTaskRun("pi-wsl-ubuntu", "T-004", "")
	if err != nil {
		t.Fatalf("wsl preview: %v", err)
	}
	if wslPrev.Runtime != "wsl" || wslPrev.WSLDistro != "Ubuntu" {
		t.Fatalf("unexpected wsl preview meta: %+v", wslPrev)
	}
	if !strings.Contains(wslPrev.Command, "wsl.exe") || !strings.Contains(wslPrev.Command, "-d Ubuntu") || !strings.Contains(wslPrev.Command, "--mode json --no-session") {
		t.Fatalf("expected wsl.exe -d Ubuntu wrapping pi --mode json --no-session, got: %s", wslPrev.Command)
	}
}
