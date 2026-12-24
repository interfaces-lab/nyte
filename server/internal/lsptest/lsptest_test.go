package lsptest

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestTheFakeSaysWhatItOffersAndWhatIsWrongInAFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	file := filepath.Join(dir, "main.ts")
	if err := os.WriteFile(file, []byte("def greet\nuse greet\nuse missing\nbad type\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	toServer, client := io.Pipe()
	server, fromServer := io.Pipe()
	go func() {
		(&fake{open: map[string]string{}, late: map[string]bool{}}).serve(toServer, fromServer)
		_ = fromServer.Close()
	}()
	answers := bufio.NewReader(server)
	ask := func(id int, method string, params any) jsontext.Value {
		t.Helper()
		body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fmt.Fprintf(client, "Content-Length: %d\r\n\r\n%s", len(body), body); err != nil {
			t.Fatal(err)
		}
		answer, err := frame(answers)
		if err != nil {
			t.Fatal(err)
		}
		var read struct {
			Result jsontext.Value `json:"result"`
		}
		if err := json.Unmarshal(answer, &read); err != nil {
			t.Fatal(err)
		}
		return read.Result
	}

	var started struct {
		Capabilities map[string]jsontext.Value `json:"capabilities"`
	}
	if err := json.Unmarshal(ask(1, "initialize", map[string]any{}), &started); err != nil {
		t.Fatal(err)
	}
	for _, offered := range []string{"definitionProvider", "referencesProvider", "renameProvider", "diagnosticProvider"} {
		if started.Capabilities[offered] == nil {
			t.Errorf("the fake started with the capabilities %v, want %s among them", started.Capabilities, offered)
		}
	}
	if started.Capabilities["codeActionProvider"] != nil {
		t.Errorf("without NYTE_TEST_ACTS the fake offers to change code: %v", started.Capabilities)
	}

	var report struct {
		Items []struct {
			Range   span   `json:"range"`
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"items"`
	}
	if err := json.Unmarshal(ask(2, "textDocument/diagnostic", map[string]any{"textDocument": map[string]string{"uri": "file://" + file}}), &report); err != nil {
		t.Fatal(err)
	}
	var found []string
	for _, item := range report.Items {
		found = append(found, fmt.Sprintf("%d:%d %s: %s", item.Range.Start.Line, item.Range.Start.Character, item.Code, item.Message))
	}
	if want := []string{"3:0 bad: type", "2:4 undefined: undefined: missing"}; fmt.Sprint(found) != fmt.Sprint(want) {
		t.Errorf("the fake finds %q in the file, want %q", found, want)
	}
	if err := client.Close(); err != nil {
		t.Fatal(err)
	}
}
