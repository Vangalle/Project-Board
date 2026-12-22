package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/Vangalle/Project-Board/internal/model"
)

// ScanModels discovers available models supported by "pi" or "codex" on either "native" or "wsl" runtime.
func ScanModels(engine, rt, wslDistro, binaryOverride string) model.ModelScanResult {
	engine = strings.ToLower(strings.TrimSpace(engine))
	rt = NormalizeRuntime(rt)
	wslDistro = strings.TrimSpace(wslDistro)

	switch engine {
	case "pi":
		return scanPiModels(rt, wslDistro, binaryOverride)
	case "codex":
		return scanCodexModels(rt, wslDistro)
	default:
		return model.ModelScanResult{
			Engine:    engine,
			Runtime:   rt,
			WSLDistro: wslDistro,
			Models:    []model.ModelInfo{},
			Error:     "unsupported engine: only codex and pi are supported",
		}
	}
}

func scanPiModels(rt, wslDistro, binaryOverride string) model.ModelScanResult {
	res := model.ModelScanResult{
		Engine:    "pi",
		Runtime:   rt,
		WSLDistro: wslDistro,
		Source:    "pi --list-models",
		Models:    []model.ModelInfo{},
	}

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	var cmd *exec.Cmd
	if rt == "wsl" {
		if runtime.GOOS != "windows" {
			res.Error = "WSL model scan is only available on Windows hosts"
			return res
		}
		target := strings.TrimSpace(binaryOverride)
		if target == "" {
			target = "pi"
		}
		wslExe, wslArgs := BuildWSLInvocation(wslDistro, ".", target, []string{"--list-models"})
		cmd = exec.CommandContext(ctx, wslExe, wslArgs...)
	} else {
		bin, ok := ResolveBinary("pi", binaryOverride)
		if !ok {
			res.Error = "pi binary not found"
			return res
		}
		cmd = exec.CommandContext(ctx, bin, "--list-models")
		cmd.Env = append(os.Environ(), "PATH="+EnrichedPATH())
	}

	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if err := cmd.Run(); err != nil {
		res.Error = strings.TrimSpace(out.String())
		if res.Error == "" {
			res.Error = err.Error()
		}
		return res
	}

	res.Models = ParsePiListModels(out.String())
	return res
}

// ParsePiListModels parses the tabular output of `pi --list-models`.
func ParsePiListModels(output string) []model.ModelInfo {
	var models []model.ModelInfo
	seen := make(map[string]bool)

	for _, line := range strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		// Skip header row
		if strings.EqualFold(fields[0], "provider") && strings.EqualFold(fields[1], "model") {
			continue
		}
		// Skip separator or status lines
		if strings.HasPrefix(fields[0], "-") || strings.HasPrefix(fields[0], "=") {
			continue
		}

		provider := fields[0]
		modelName := fields[1]
		fullID := provider + "/" + modelName
		if seen[fullID] {
			continue
		}
		seen[fullID] = true

		info := model.ModelInfo{
			ID:       fullID,
			Provider: provider,
			Name:     modelName,
		}
		if len(fields) >= 3 {
			info.Context = fields[2]
		}
		if len(fields) >= 4 {
			info.MaxOut = fields[3]
		}
		if len(fields) >= 5 {
			info.Thinking = strings.EqualFold(fields[4], "yes") || strings.EqualFold(fields[4], "true")
		}
		if len(fields) >= 6 {
			info.Images = strings.EqualFold(fields[5], "yes") || strings.EqualFold(fields[5], "true")
		}
		models = append(models, info)
	}
	return models
}

func scanCodexModels(rt, wslDistro string) model.ModelScanResult {
	res := model.ModelScanResult{
		Engine:    "codex",
		Runtime:   rt,
		WSLDistro: wslDistro,
		Source:    "~/.codex/config.toml + models_cache.json",
		Models:    []model.ModelInfo{},
	}

	var configTomlText string
	var cacheJSON []byte

	if rt == "wsl" {
		if runtime.GOOS != "windows" {
			res.Error = "WSL model scan is only available on Windows hosts"
			return res
		}
		wslExe, err := exec.LookPath("wsl.exe")
		if err != nil {
			res.Error = "wsl.exe not found"
			return res
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		// Read ONLY non-secret model keys from config.toml and models_cache.json inside WSL
		script := `cdir="${CODEX_HOME:-$HOME/.codex}"; ` +
			`if [ -f "$cdir/config.toml" ]; then grep -E '^[[:space:]]*model[[:space:]]*=' "$cdir/config.toml" 2>/dev/null || true; fi; ` +
			`echo "---MODELS_CACHE_JSON---"; ` +
			`if [ -f "$cdir/models_cache.json" ]; then cat "$cdir/models_cache.json" 2>/dev/null || true; fi`

		var args []string
		if wslDistro != "" {
			args = append(args, "-d", wslDistro)
		}
		args = append(args, "--", "bash", "-lc", script)
		out, err := exec.CommandContext(ctx, wslExe, args...).Output()
		if err != nil {
			res.Error = fmt.Sprintf("failed to inspect ~/.codex inside WSL: %v", err)
			return res
		}
		parts := strings.SplitN(string(out), "---MODELS_CACHE_JSON---", 2)
		configTomlText = parts[0]
		if len(parts) == 2 {
			cacheJSON = []byte(strings.TrimSpace(parts[1]))
		}
	} else {
		codexHome := os.Getenv("CODEX_HOME")
		if codexHome == "" {
			if home, err := os.UserHomeDir(); err == nil {
				codexHome = filepath.Join(home, ".codex")
			}
		}
		if codexHome == "" {
			res.Error = "could not resolve ~/.codex directory"
			return res
		}
		if b, err := os.ReadFile(filepath.Join(codexHome, "config.toml")); err == nil {
			configTomlText = string(b)
		}
		if b, err := os.ReadFile(filepath.Join(codexHome, "models_cache.json")); err == nil {
			cacheJSON = b
		}
	}

	res.Models = ParseCodexModels(configTomlText, cacheJSON)
	if len(res.Models) == 0 {
		res.Error = "no cached models found in ~/.codex (run codex once to populate models_cache.json)"
	}
	return res
}

var tomlModelRe = regexp.MustCompile(`(?m)^\s*model\s*=\s*["']([^"']+)["']`)

// ParseCodexModels extracts configured model(s) from config.toml (only `model = "..."`)
// and discovered catalog models from Codex's models_cache.json.
func ParseCodexModels(configTomlText string, cacheJSON []byte) []model.ModelInfo {
	configured := []string{}
	for _, m := range tomlModelRe.FindAllStringSubmatch(configTomlText, -1) {
		if len(m) >= 2 && strings.TrimSpace(m[1]) != "" {
			configured = append(configured, strings.TrimSpace(m[1]))
		}
	}
	defaultModel := ""
	if len(configured) > 0 {
		defaultModel = configured[0]
	}

	byID := make(map[string]model.ModelInfo)
	order := []string{}
	add := func(info model.ModelInfo) {
		if info.ID == "" {
			return
		}
		if existing, ok := byID[info.ID]; ok {
			if info.IsDefault {
				existing.IsDefault = true
			}
			if existing.Description == "" && info.Description != "" {
				existing.Description = info.Description
			}
			if len(existing.Efforts) == 0 && len(info.Efforts) > 0 {
				existing.Efforts = info.Efforts
			}
			byID[info.ID] = existing
			return
		}
		byID[info.ID] = info
		order = append(order, info.ID)
	}

	// 1. Add models explicitly referenced in config.toml first
	for i, slug := range configured {
		add(model.ModelInfo{
			ID:        slug,
			Provider:  "codex-config",
			Name:      slug,
			IsDefault: i == 0,
		})
	}

	// 2. Parse models_cache.json
	if len(cacheJSON) > 0 {
		var payload struct {
			Models []struct {
				Slug                     string `json:"slug"`
				DisplayName              string `json:"display_name"`
				Description              string `json:"description"`
				ContextWindow            int    `json:"context_window"`
				SupportedReasoningLevels []struct {
					Effort string `json:"effort"`
				} `json:"supported_reasoning_levels"`
			} `json:"models"`
		}
		if err := json.Unmarshal(cacheJSON, &payload); err == nil {
			for _, m := range payload.Models {
				if strings.TrimSpace(m.Slug) == "" {
					continue
				}
				var efforts []string
				for _, r := range m.SupportedReasoningLevels {
					if r.Effort != "" {
						efforts = append(efforts, r.Effort)
					}
				}
				ctxStr := ""
				if m.ContextWindow >= 1000000 {
					ctxStr = fmt.Sprintf("%.1fM", float64(m.ContextWindow)/1000000.0)
				} else if m.ContextWindow >= 1000 {
					ctxStr = fmt.Sprintf("%dK", m.ContextWindow/1000)
				}
				name := m.DisplayName
				if name == "" {
					name = m.Slug
				}
				add(model.ModelInfo{
					ID:          m.Slug,
					Provider:    "codex",
					Name:        name,
					Description: m.Description,
					Context:     ctxStr,
					Thinking:    len(efforts) > 0,
					Efforts:     efforts,
					IsDefault:   m.Slug == defaultModel,
				})
			}
		}
	}

	out := make([]model.ModelInfo, 0, len(order))
	for _, id := range order {
		out = append(out, byID[id])
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].IsDefault != out[j].IsDefault {
			return out[i].IsDefault
		}
		return false
	})
	return out
}
