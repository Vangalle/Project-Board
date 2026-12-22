package runner

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
)

// EnrichedPATH returns an environment PATH that includes common macOS/Linux/Windows tool directories.
func EnrichedPATH() string {
	home, _ := os.UserHomeDir()
	var extra []string

	if runtime.GOOS == "windows" {
		if appData := os.Getenv("APPDATA"); appData != "" {
			extra = append(extra, filepath.Join(appData, "npm"))
		}
		if localAppData := os.Getenv("LOCALAPPDATA"); localAppData != "" {
			extra = append(extra, filepath.Join(localAppData, "pnpm"))
		}
		if home != "" {
			extra = append(extra,
				filepath.Join(home, ".local", "bin"),
				filepath.Join(home, ".codex", "packages", "standalone", "current", "bin"),
				filepath.Join(home, "scoop", "shims"),
			)
		}
	} else {
		extra = append(extra, "/opt/homebrew/bin", "/usr/local/bin")
		if home != "" {
			extra = append(extra,
				filepath.Join(home, ".local", "bin"),
				filepath.Join(home, ".codex", "packages", "standalone", "current", "bin"),
				filepath.Join(home, ".bun", "bin"),
			)
		}
	}

	cur := os.Getenv("PATH")
	parts := append(extra, cur)
	return strings.Join(parts, string(os.PathListSeparator))
}

// ResolveBinary locates the native executable for "codex" or "pi", honoring overridePath first.
func ResolveBinary(engine, overridePath string) (string, bool) {
	engine = strings.ToLower(strings.TrimSpace(engine))
	if overridePath != "" {
		if st, err := os.Stat(overridePath); err == nil && !st.IsDir() {
			return overridePath, true
		}
	}

	home, _ := os.UserHomeDir()
	var candidates []string

	if runtime.GOOS == "windows" {
		names := []string{engine + ".exe", engine + ".cmd", engine + ".bat", engine}
		for _, n := range names {
			if p, err := exec.LookPath(n); err == nil {
				candidates = append(candidates, p)
			}
		}
		appData := os.Getenv("APPDATA")
		localAppData := os.Getenv("LOCALAPPDATA")
		for _, n := range names {
			if appData != "" {
				candidates = append(candidates, filepath.Join(appData, "npm", n))
			}
			if localAppData != "" {
				candidates = append(candidates, filepath.Join(localAppData, "pnpm", n))
			}
			if home != "" {
				candidates = append(candidates,
					filepath.Join(home, ".local", "bin", n),
					filepath.Join(home, ".codex", "packages", "standalone", "current", "bin", n),
					filepath.Join(home, "scoop", "shims", n),
				)
			}
		}
		for _, c := range candidates {
			if st, err := os.Stat(c); err == nil && !st.IsDir() {
				return c, true
			}
		}
		return "", false
	}

	switch engine {
	case "codex":
		if p, err := exec.LookPath("codex"); err == nil {
			candidates = append(candidates, p)
		}
		if home != "" {
			candidates = append(candidates,
				filepath.Join(home, ".codex", "packages", "standalone", "current", "bin", "codex"),
				filepath.Join(home, ".local", "bin", "codex"),
			)
		}
		candidates = append(candidates, "/opt/homebrew/bin/codex", "/usr/local/bin/codex")
	case "pi":
		if p, err := exec.LookPath("pi"); err == nil {
			candidates = append(candidates, p)
		}
		candidates = append(candidates, "/opt/homebrew/bin/pi", "/usr/local/bin/pi")
		if home != "" {
			candidates = append(candidates, filepath.Join(home, ".local", "bin", "pi"))
		}
	default:
		return "", false
	}

	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() && (st.Mode()&0o111 != 0) {
			return c, true
		}
	}
	return "", false
}

// ProbeEngine checks native binary availability and version for codex or pi.
func ProbeEngine(engine, overridePath string) model.EngineProbe {
	path, ok := ResolveBinary(engine, overridePath)
	if !ok {
		return model.EngineProbe{
			Engine:    engine,
			Runtime:   "native",
			Available: false,
			Error:     engine + " binary not found in PATH or standard locations",
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, path, "--version")
	cmd.Env = append(os.Environ(), "PATH="+EnrichedPATH())
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := cmd.Run()
	ver := strings.TrimSpace(strings.Split(strings.TrimSpace(out.String()), "\n")[0])
	if err != nil {
		return model.EngineProbe{
			Engine:    engine,
			Runtime:   "native",
			Available: false,
			Path:      path,
			Error:     ver,
		}
	}
	return model.EngineProbe{
		Engine:    engine,
		Runtime:   "native",
		Available: true,
		Path:      path,
		Version:   ver,
	}
}

// ProbeSupportedEngines probes codex and pi on native host AND (on Windows with WSL) inside WSL as equal first-class targets.
func ProbeSupportedEngines(agents []model.AgentConfig) []model.EngineProbe {
	probes := []model.EngineProbe{
		ProbeEngine("codex", ""),
		ProbeEngine("pi", ""),
	}

	distros, hasWSL := DetectWSLDistros()
	if hasWSL {
		// Always probe default WSL distro for both codex and pi
		probes = append(probes,
			ProbeWSLEngine("codex", "", ""),
			ProbeWSLEngine("pi", "", ""),
		)
		// Also probe any non-default specific wsl_distro configured on registered agents
		seen := map[string]bool{"": true}
		if len(distros) > 0 {
			// Still allow explicit distro match if user configured a second distro
		}
		for _, a := range agents {
			if NormalizeRuntime(a.Runtime) == "wsl" && a.WSLDistro != "" && !seen[a.WSLDistro] {
				seen[a.WSLDistro] = true
				probes = append(probes,
					ProbeWSLEngine("codex", a.WSLDistro, ""),
					ProbeWSLEngine("pi", a.WSLDistro, ""),
				)
			}
		}
	}
	return probes
}
