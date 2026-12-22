package runner_test

import (
	"testing"

	"github.com/Vangalle/Project-Board/internal/runner"
)

func TestParsePiListModels(t *testing.T) {
	sample := `
provider      model                  context  max-out  thinking  images
aliyun        qwen3.8-max            1M       131.1K   yes       yes
deepseek      deepseek-v4-pro        1M       384K     yes       no
openai-codex  gpt-6-astra            500K     128K     yes       yes
`
	models := runner.ParsePiListModels(sample)
	if len(models) != 3 {
		t.Fatalf("expected 3 pi models, got %d: %+v", len(models), models)
	}
	if models[0].ID != "aliyun/qwen3.8-max" || models[0].Context != "1M" || !models[0].Thinking || !models[0].Images {
		t.Fatalf("unexpected first pi model: %+v", models[0])
	}
	if models[1].ID != "deepseek/deepseek-v4-pro" || models[1].Images {
		t.Fatalf("unexpected second pi model: %+v", models[1])
	}
}

func TestParseCodexModels(t *testing.T) {
	toml := `
model = "gpt-6.3-astra"
model_reasoning_effort = "high"
`
	cache := []byte(`{
		"models": [
			{
				"slug": "gpt-reserve",
				"display_name": "GPT-Reserve",
				"description": "Fast coding model",
				"context_window": 500000,
				"supported_reasoning_levels": [{"effort":"low"},{"effort":"high"}]
			},
			{
				"slug": "gpt-6.3-astra",
				"display_name": "GPT-6.3 Astra",
				"description": "Flagship coding model",
				"context_window": 1000000,
				"supported_reasoning_levels": [{"effort":"medium"},{"effort":"high"}]
			}
		]
	}`)
	models := runner.ParseCodexModels(toml, cache)
	if len(models) != 2 {
		t.Fatalf("expected 2 deduplicated codex models, got %d: %+v", len(models), models)
	}
	if models[0].ID != "gpt-6.3-astra" || !models[0].IsDefault || len(models[0].Efforts) != 2 {
		t.Fatalf("expected default codex model first with efforts merged, got %+v", models[0])
	}
	if models[1].ID != "gpt-reserve" || models[1].Context != "500K" {
		t.Fatalf("unexpected second codex model: %+v", models[1])
	}
}
