package protocol

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"gopkg.in/yaml.v3"
)

var ErrMissingFrontmatter = errors.New("markdown file missing YAML frontmatter (--- ... ---)")

// ParseMarkdown extracts YAML frontmatter into T and returns the remaining Markdown body.
func ParseMarkdown[T any](data []byte) (T, string, error) {
	var zero T
	// Strip UTF-8 BOM if present
	data = bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF})
	normalized := strings.ReplaceAll(string(data), "\r\n", "\n")

	if !strings.HasPrefix(normalized, "---\n") && normalized != "---" {
		return zero, "", ErrMissingFrontmatter
	}

	rest := normalized[4:]
	lines := strings.Split(rest, "\n")
	endIdx := -1
	for i, line := range lines {
		if strings.TrimSpace(line) == "---" {
			endIdx = i
			break
		}
	}
	if endIdx == -1 {
		return zero, "", fmt.Errorf("unterminated YAML frontmatter closing delimiter '---'")
	}

	fmText := strings.Join(lines[:endIdx], "\n")
	body := strings.TrimSpace(strings.Join(lines[endIdx+1:], "\n"))

	var meta T
	if err := yaml.Unmarshal([]byte(fmText), &meta); err != nil {
		return zero, "", fmt.Errorf("failed to parse YAML frontmatter: %w", err)
	}
	return meta, body, nil
}

// ParseMarkdownFile reads and parses a Markdown file with YAML frontmatter.
func ParseMarkdownFile[T any](path string) (T, string, error) {
	var zero T
	data, err := os.ReadFile(path)
	if err != nil {
		return zero, "", err
	}
	return ParseMarkdown[T](data)
}

// FormatMarkdown serializes meta as YAML frontmatter followed by Markdown body.
func FormatMarkdown[T any](meta T, body string) ([]byte, error) {
	var yamlBuf bytes.Buffer
	enc := yaml.NewEncoder(&yamlBuf)
	enc.SetIndent(2)
	if err := enc.Encode(meta); err != nil {
		_ = enc.Close()
		return nil, fmt.Errorf("failed to encode YAML frontmatter: %w", err)
	}
	if err := enc.Close(); err != nil {
		return nil, err
	}

	var out bytes.Buffer
	out.WriteString("---\n")
	out.Write(yamlBuf.Bytes())
	out.WriteString("---\n")

	trimmedBody := strings.TrimSpace(body)
	if trimmedBody != "" {
		out.WriteString("\n")
		out.WriteString(trimmedBody)
		out.WriteString("\n")
	}
	return out.Bytes(), nil
}

// AtomicWriteFile writes data atomically via a same-directory temp file and rename.
// This ensures concurrent agents and fsnotify watchers never observe partial files.
func AtomicWriteFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create dir %s: %w", dir, err)
	}

	tmp, err := os.CreateTemp(dir, ".pboard-tmp-*")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write temp file: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("sync temp file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close temp file: %w", err)
	}
	if err := os.Chmod(tmpName, 0o644); err != nil {
		return fmt.Errorf("chmod temp file: %w", err)
	}
	if err := os.Rename(tmpName, path); err != nil {
		return fmt.Errorf("atomic rename to %s: %w", path, err)
	}
	cleanup = false
	return nil
}

// WriteMarkdownFile formats and atomically writes a Markdown frontmatter document.
func WriteMarkdownFile[T any](path string, meta T, body string) error {
	data, err := FormatMarkdown(meta, body)
	if err != nil {
		return err
	}
	return AtomicWriteFile(path, data)
}
