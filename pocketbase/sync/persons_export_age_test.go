package sync

import "testing"

// PocketBase stores a missing number as 0, so a person with no birthdate used to reach the Persons
// tab as a 0-year-old. Without a birthdate there is no age to write.
func TestPersonsExportAgeNeedsABirthdate(t *testing.T) {
	t.Parallel()
	var persons *ExportConfig
	configs := GetReadableYearExports()
	for i := range configs {
		if configs[i].Collection == "persons" {
			persons = &configs[i]
		}
	}
	if persons == nil {
		t.Fatal("no persons export")
	}
	ageColumn := -1
	for i := range persons.Columns {
		if persons.Columns[i].Header == "Age" {
			ageColumn = i
		}
	}
	if ageColumn == -1 {
		t.Fatal("persons export has no Age column")
	}

	for _, tt := range []struct {
		name      string
		birthdate any
		age       float64
		want      any
	}{
		{"no birthdate", "", 0, ""},
		{"blank birthdate", "  ", 0, ""},
		{"birthdate column never set", nil, 0, ""},
		{"birthdate and age", "2015-03-09", 11.06, 11},
		{"a baby is a real 0", "2026-06-01", 0, 0},
		{"a birthdate typed in the future is a typo, not a missing one", "2115-03-09", 0, 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			record := map[string]any{"birthdate": tt.birthdate, "age": tt.age}
			rows := BuildDataMatrix([]map[string]any{record}, persons.Columns, NewFieldResolver())
			if got := rows[1][ageColumn]; got != tt.want {
				t.Errorf("Age cell = %#v, want %#v", got, tt.want)
			}
		})
	}
}
