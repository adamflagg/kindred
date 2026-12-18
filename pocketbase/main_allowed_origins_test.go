package main

import (
	"reflect"
	"testing"
)

func TestWithAllowedOrigins(t *testing.T) {
	serve := []string{"pocketbase", "serve", "--http=0.0.0.0:8090"}

	tests := []struct {
		name  string
		args  []string
		value string
		want  []string
	}{
		{"unset leaves serve untouched", serve, "", serve},
		{"blank leaves serve untouched", serve, "   ", serve},
		{
			"set adds the flag to serve",
			serve, "https://app.example.test",
			[]string{"pocketbase", "serve", "--http=0.0.0.0:8090", "--origins=https://app.example.test"},
		},
		{
			"list is trimmed",
			serve, " https://a.example.test , https://b.example.test ",
			[]string{"pocketbase", "serve", "--http=0.0.0.0:8090", "--origins=https://a.example.test,https://b.example.test"},
		},
		{
			"explicit flag wins",
			[]string{"pocketbase", "serve", "--origins=https://x.example.test"}, "https://app.example.test",
			[]string{"pocketbase", "serve", "--origins=https://x.example.test"},
		},
		{
			"explicit separate-value flag wins",
			[]string{"pocketbase", "serve", "--origins", "https://x.example.test"}, "https://app.example.test",
			[]string{"pocketbase", "serve", "--origins", "https://x.example.test"},
		},
		{
			"flag goes before a double-dash terminator",
			[]string{"pocketbase", "serve", "--", "example.test"}, "https://app.example.test",
			[]string{"pocketbase", "serve", "--origins=https://app.example.test", "--", "example.test"},
		},
		{
			"other subcommands untouched",
			[]string{"pocketbase", "migrate", "up"}, "https://app.example.test",
			[]string{"pocketbase", "migrate", "up"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			in := append([]string(nil), tc.args...)
			got := withAllowedOrigins(in, tc.value)
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
			if !reflect.DeepEqual(in, tc.args) {
				t.Fatalf("input slice was modified: %v", in)
			}
		})
	}
}
