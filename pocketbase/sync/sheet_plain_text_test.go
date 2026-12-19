package sync

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"google.golang.org/api/option"
	"google.golang.org/api/sheets/v4"
)

func TestPlainSheetValue(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name string
		in   any
		want any
	}{
		{"formula", "=SUM(A1)", "'=SUM(A1)"},
		{"plus", "+A1", "'+A1"},
		{"minus", "-A1", "'-A1"},
		{"at", "@x", "'@x"},
		{"tab", "\tfoo", "'\tfoo"},
		{"carriage return", "\rfoo", "'\rfoo"},
		{"sum expression", "-1+2", "'-1+2"},
		{"negative number", "-12", "-12"},
		{"signed decimal", "+3.5", "+3.5"},
		{"zero", "0", "0"},
		{"exponent", "-1e5", "-1e5"},
		{"infinity", "-Inf", "'-Inf"},
		{"hex float", "-0x1p-2", "'-0x1p-2"},
		{"plain text", "hello", "hello"},
		{"empty", "", ""},
		{"already apostrophe", "'already", "'already"},
		{"int", 5, 5},
		{"float", 2.5, 2.5},
		{"bool", true, true},
		{"nil", nil, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, plainSheetValue(tt.in))
		})
	}
}

func TestRealSheetsWriter_WriteToSheet_WritesTextAsEntered(t *testing.T) {
	t.Parallel()
	var gotBody []byte
	var gotOption string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
		gotOption = r.URL.Query().Get("valueInputOption")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{}`))
	}))
	defer srv.Close()

	svc, err := sheets.NewService(context.Background(),
		option.WithEndpoint(srv.URL), option.WithoutAuthentication())
	require.NoError(t, err)

	data := [][]any{{"=SUM(A1)", "-12", 7, "hello", nil}}
	require.NoError(t, NewRealSheetsWriter(svc).WriteToSheet(context.Background(), "id", "Tab", data))

	assert.Equal(t, "USER_ENTERED", gotOption)
	var sent sheets.ValueRange
	require.NoError(t, json.Unmarshal(gotBody, &sent))
	require.Len(t, sent.Values, 1)
	assert.Equal(t, []any{"'=SUM(A1)", "-12", float64(7), "hello", nil}, sent.Values[0])
	// The caller's data is not modified.
	assert.Equal(t, "=SUM(A1)", data[0][0])
}

func TestRealSheetsWriter_WriteToSheet_KeepsDeliberateFormula(t *testing.T) {
	t.Parallel()
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{}`))
	}))
	defer srv.Close()
	svc, err := sheets.NewService(context.Background(),
		option.WithEndpoint(srv.URL), option.WithoutAuthentication())
	require.NoError(t, err)

	link := sheetFormula(`=HYPERLINK("u","Open")`)
	require.NoError(t, NewRealSheetsWriter(svc).WriteToSheet(context.Background(), "id", "Tab", [][]any{{link}}))
	var sent sheets.ValueRange
	require.NoError(t, json.Unmarshal(gotBody, &sent))
	assert.Equal(t, []any{`=HYPERLINK("u","Open")`}, sent.Values[0])
}
