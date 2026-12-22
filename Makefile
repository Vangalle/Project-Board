.PHONY: build build-windows build-web test run-demo clean

BIN := bin/pboard

build:
	go build -trimpath -ldflags="-s -w" -o $(BIN) ./cmd/pboard

build-windows:
	GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/pboard.exe ./cmd/pboard

build-web:
	cd web && pnpm install && pnpm build

test:
	go test -race -v ./...

run-demo: build build-web
	$(BIN) serve --index ./examples/demo-project/project-board.index.md --ui-dir ./web/dist --addr :8080

clean:
	rm -rf bin/ web/dist/
