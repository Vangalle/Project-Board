package runner

import (
	"bytes"
	"context"
	"os/exec"
	"runtime"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/Vangalle/Project-Board/internal/model"
)

// NormalizeRuntime returns "wsl" or "native" (default).
func NormalizeRuntime(rt string) string {
	if strings.EqualFold(strings.TrimSpace(rt), "wsl") {
		return "wsl"
	}
	return "native"
}

// HostOS returns the host operating system ("windows", "darwin", "linux").
func HostOS() string {
	return runtime.GOOS
}

// DetectWSLDistros lists installed WSL distributions on Windows via `wsl.exe -l -q`.
// On non-Windows hosts it returns (nil, false).
func DetectWSLDistros() ([]string, bool) {
	if runtime.GOOS != "windows" {
		return nil, false
	}
	wslExe, err := exec.LookPath("wsl.exe")
	if err != nil {
		wslExe = "wsl.exe"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, wslExe, "-l", "-q")
	out, err := cmd.Output()
	if err != nil {
		return nil, false
	}
	decoded := decodeWSLOutput(out)
	var distros []string
	for _, line := range strings.Split(decoded, "\n") {
		name := strings.TrimSpace(strings.TrimPrefix(line, "\uFEFF"))
		if name != "" {
			distros = append(distros, name)
		}
	}
	return distros, true
}

// decodeWSLOutput handles Windows wsl.exe UTF-16LE output as well as plain UTF-8.
func decodeWSLOutput(raw []byte) string {
	if len(raw) >= 2 && (bytes.Contains(raw, []byte{0x00}) || (raw[0] == 0xFF && raw[1] == 0xFE)) {
		b := raw
		if len(b) >= 2 && b[0] == 0xFF && b[1] == 0xFE {
			b = b[2:]
		}
		if len(b)%2 == 1 {
			b = b[:len(b)-1]
		}
		u16 := make([]uint16, len(b)/2)
		for i := 0; i < len(u16); i++ {
			u16[i] = uint16(b[2*i]) | uint16(b[2*i+1])<<8
		}
		return strings.ReplaceAll(string(utf16.Decode(u16)), "\r\n", "\n")
	}
	return strings.ReplaceAll(string(raw), "\r\n", "\n")
}

// WindowsToWSLPath converts Windows paths or WSL UNC paths into Linux paths usable inside WSL.
// Examples:
//   - `C:\Users\alice\proj`                  -> `/mnt/c/Users/alice/proj`
//   - `D:/Projects/Board`                    -> `/mnt/d/Projects/Board`
//   - `\\wsl.localhost\Ubuntu\home\me\proj`  -> `/home/me/proj`
//   - `\\wsl$\Ubuntu\home\me\proj`           -> `/home/me/proj`
//   - `/home/me/proj`                        -> `/home/me/proj`
func WindowsToWSLPath(p string) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return ""
	}
	// Already a Linux path
	if strings.HasPrefix(p, "/") && !strings.HasPrefix(p, "//") {
		return p
	}

	norm := strings.ReplaceAll(p, "\\", "/")

	// Handle //wsl.localhost/<distro>/... or //wsl$/<distro>/...
	lower := strings.ToLower(norm)
	for _, prefix := range []string{"//wsl.localhost/", "//wsl$/"} {
		if strings.HasPrefix(lower, prefix) {
			rest := norm[len(prefix):]
			if slashIdx := strings.Index(rest, "/"); slashIdx >= 0 {
				return rest[slashIdx:]
			}
			return "/"
		}
	}

	// Handle Windows drive letter: C:/... or C:
	if len(norm) >= 2 && norm[1] == ':' && isASCIIAlpha(norm[0]) {
		drive := strings.ToLower(string(norm[0]))
		rest := strings.TrimPrefix(norm[2:], "/")
		if rest == "" {
			return "/mnt/" + drive
		}
		return "/mnt/" + drive + "/" + rest
	}

	return norm
}

func isASCIIAlpha(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

// BuildWSLInvocation wraps a Linux command and argv inside wsl.exe using a login bash shell
// so nvm/homebrew/local PATH inside WSL is loaded while preserving exact argv without quoting issues.
func BuildWSLInvocation(distro, wslWorkDir, binary string, engineArgs []string) (string, []string) {
	wslExe := "wsl.exe"
	if p, err := exec.LookPath("wsl.exe"); err == nil {
		wslExe = p
	}
	var args []string
	if strings.TrimSpace(distro) != "" {
		args = append(args, "-d", strings.TrimSpace(distro))
	}
	script := `export PATH="$HOME/.local/bin:$HOME/.codex/packages/standalone/current/bin:/home/linuxbrew/.linuxbrew/bin:$PATH"; cd "$1" || exit 1; shift; exec "$@"`
	args = append(args, "--", "bash", "-lc", script, "_", wslWorkDir, binary)
	args = append(args, engineArgs...)
	return wslExe, args
}

// ProbeWSLEngine checks whether codex or pi is installed inside WSL (default or specified distro).
func ProbeWSLEngine(engine, distro, overridePath string) model.EngineProbe {
	probe := model.EngineProbe{
		Engine:    engine,
		Runtime:   "wsl",
		WSLDistro: strings.TrimSpace(distro),
	}
	if runtime.GOOS != "windows" {
		probe.Available = false
		probe.Error = "WSL runtime is only available on Windows hosts"
		return probe
	}

	wslExe, err := exec.LookPath("wsl.exe")
	if err != nil {
		probe.Available = false
		probe.Error = "wsl.exe not found on Windows PATH"
		return probe
	}

	target := strings.TrimSpace(overridePath)
	if target == "" {
		target = engine
	}

	script := `export PATH="$HOME/.local/bin:$HOME/.codex/packages/standalone/current/bin:/home/linuxbrew/.linuxbrew/bin:$PATH"; ` +
		`p=$(command -v "$1" 2>/dev/null || true); ` +
		`if [ -z "$p" ] && [ -x "$1" ]; then p="$1"; fi; ` +
		`if [ -z "$p" ]; then exit 127; fi; ` +
		`echo "PATH=$p"; ` +
		`echo "VER=$("$p" --version 2>&1 | head -n 1)"`

	var args []string
	if probe.WSLDistro != "" {
		args = append(args, "-d", probe.WSLDistro)
	}
	args = append(args, "--", "bash", "-lc", script, "_", target)

	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, wslExe, args...)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if err := cmd.Run(); err != nil {
		probe.Available = false
		msg := strings.TrimSpace(out.String())
		if msg == "" {
			msg = engine + " not found inside WSL"
		}
		probe.Error = msg
		return probe
	}

	for _, line := range strings.Split(strings.ReplaceAll(out.String(), "\r\n", "\n"), "\n") {
		if strings.HasPrefix(line, "PATH=") {
			probe.Path = strings.TrimSpace(strings.TrimPrefix(line, "PATH="))
		} else if strings.HasPrefix(line, "VER=") {
			probe.Version = strings.TrimSpace(strings.TrimPrefix(line, "VER="))
		}
	}
	probe.Available = probe.Path != ""
	if !probe.Available {
		probe.Error = engine + " not found inside WSL"
	}
	return probe
}
