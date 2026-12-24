package rbac

import (
	"testing"
)

func TestDecideConfigWrite(t *testing.T) {
	tests := []struct {
		name                  string
		isSuperuser           bool
		isAdmin               bool
		hasRegistrationManage bool
		originalCategory      string // stored category (empty for creates)
		resultCategory        string // post-body category that will be saved
		isCreate              bool
		want                  configWriteDecision
	}{
		{
			// Regression: a PocketBase superuser writing config via the _/ admin
			// dashboard has neither is_admin nor cached_permissions, so without an
			// explicit bypass it was wrongly denied "Missing registration.manage".
			name:        "superuser bypasses all checks",
			isSuperuser: true,
			want:        configWriteAllow,
		},
		{
			name:             "admin bypasses all checks on a solver config",
			isAdmin:          true,
			originalCategory: "solver",
			resultCategory:   "solver",
			want:             configWriteAllow,
		},
		{
			name:             "non-admin without registration.manage is denied",
			originalCategory: "registration",
			resultCategory:   "registration",
			want:             configWriteDenyMissingPermission,
		},
		{
			name:                  "registration.manage editing a registration config is allowed",
			hasRegistrationManage: true,
			originalCategory:      "registration",
			resultCategory:        "registration",
			want:                  configWriteAllow,
		},
		{
			// Eligibility: the STORED category must be registration. Reading the
			// original (not the post-body) value blocks relabelling a solver
			// config to "registration" in the same PATCH to gain edit access.
			name:                  "registration.manage editing a solver config is denied",
			hasRegistrationManage: true,
			originalCategory:      "solver",
			resultCategory:        "solver",
			want:                  configWriteDenyWrongCategory,
		},
		{
			name:                  "registration.manage relabelling a solver config to registration is denied",
			hasRegistrationManage: true,
			originalCategory:      "solver",
			resultCategory:        "registration",
			want:                  configWriteDenyWrongCategory,
		},
		{
			name:                  "registration.manage mutating category to solver is denied",
			hasRegistrationManage: true,
			originalCategory:      "registration",
			resultCategory:        "solver",
			want:                  configWriteDenyCategoryMutation,
		},
		{
			// #1732: blanking the category yields an empty resulting category
			// and must be denied.
			name:                  "registration.manage blanking category is denied",
			hasRegistrationManage: true,
			originalCategory:      "registration",
			resultCategory:        "",
			want:                  configWriteDenyCategoryMutation,
		},
		{
			name:                  "registration.manage editing a participant goal is allowed",
			hasRegistrationManage: true,
			originalCategory:      "budget",
			resultCategory:        "budget",
			want:                  configWriteAllow,
		},
		{
			name:                  "registration.manage editing a grade range is allowed",
			hasRegistrationManage: true,
			originalCategory:      "session_availability",
			resultCategory:        "session_availability",
			want:                  configWriteAllow,
		},
		{
			// Exact match, like the data: a near miss is an unknown category.
			name:                  "registration.manage creating a config with a near-miss category is denied",
			hasRegistrationManage: true,
			resultCategory:        "Registration",
			isCreate:              true,
			want:                  configWriteDenyWrongCategory,
		},
		{
			name:                  "registration.manage creating a registration config is allowed",
			hasRegistrationManage: true,
			resultCategory:        "registration",
			isCreate:              true,
			want:                  configWriteAllow,
		},
		{
			name:                  "registration.manage creating a solver config is denied",
			hasRegistrationManage: true,
			resultCategory:        "solver",
			isCreate:              true,
			want:                  configWriteDenyWrongCategory,
		},
		{
			name:                  "registration.manage creating a category-less config is denied",
			hasRegistrationManage: true,
			resultCategory:        "",
			isCreate:              true,
			want:                  configWriteDenyWrongCategory,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := decideConfigWrite(
				tt.isSuperuser,
				tt.isAdmin,
				tt.hasRegistrationManage,
				tt.originalCategory,
				tt.resultCategory,
				tt.isCreate,
			)
			if got != tt.want {
				t.Errorf("decideConfigWrite() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestFlattenPermissions(t *testing.T) {
	tests := []struct {
		name     string
		roles    [][]string
		expected []string
	}{
		{
			name:     "single role single permission",
			roles:    [][]string{{"bunking.view"}},
			expected: []string{"bunking.view"},
		},
		{
			name:     "multiple roles with overlap",
			roles:    [][]string{{"bunking.view", "bunking.manage"}, {"bunking.view", "metrics.view"}},
			expected: []string{"bunking.manage", "bunking.view", "metrics.view"},
		},
		{
			name:     "empty roles",
			roles:    [][]string{},
			expected: []string{},
		},
		{
			name:     "role with empty permissions",
			roles:    [][]string{{}},
			expected: []string{},
		},
		{
			name:     "all permissions from multiple roles",
			roles:    [][]string{{"sync.run", "solver.configure"}, {"metrics.view", "metrics.financial"}, {"bunking.view"}},
			expected: []string{"bunking.view", "metrics.financial", "metrics.view", "solver.configure", "sync.run"},
		},
		{
			name:     "completely duplicate roles",
			roles:    [][]string{{"bunking.view", "bunking.manage"}, {"bunking.view", "bunking.manage"}},
			expected: []string{"bunking.manage", "bunking.view"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := flattenPermissions(tt.roles)
			if len(result) != len(tt.expected) {
				t.Errorf("expected %d permissions, got %d: %v", len(tt.expected), len(result), result)
				return
			}
			for i, perm := range result {
				if perm != tt.expected[i] {
					t.Errorf("at index %d: expected %q, got %q", i, tt.expected[i], perm)
				}
			}
		})
	}
}
