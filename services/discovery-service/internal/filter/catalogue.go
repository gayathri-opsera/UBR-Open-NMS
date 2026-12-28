// Package filter provides the YAML-driven filter field catalogue and validation
// logic for the discovery-service post-walk filter system (WO-015, REQ-02).
//
// Usage:
//
//	cat, err := filter.LoadCatalogue("/path/to/mib2_filter_fields.yaml")
//	if err != nil {
//	    // fall back to empty catalogue; IP/CIDR filtering still works
//	    cat = filter.FilterCatalogue{}
//	}
//	if err := filter.ValidateFilters(req.Filters, cat); err != nil { ... }
package filter

import (
	"fmt"
	"os"
	"slices"

	"github.com/airtel-ubrnms/discovery-service/internal/model"
	"gopkg.in/yaml.v3"
)

// ── Types ─────────────────────────────────────────────────────────────────────

// FilterFieldDef describes a single filterable field loaded from the YAML catalogue.
type FilterFieldDef struct {
	// FieldKey is the snake_case API identifier matching DiscoveryFilter.Field.
	FieldKey    string
	// DisplayName is the human-readable label shown in the UI.
	DisplayName string
	// OID is the MIB-II OID for this field, or empty when not MIB-II sourced.
	OID         string
	// ValueType is "string", "integer", or "enum".
	ValueType   string
	// Operators is the list of valid operator keys for this field's value type.
	Operators   []string
	// EnumValues lists the allowed values when ValueType is "enum".
	EnumValues  []string
}

// FilterCatalogue holds all loaded filter field definitions, keyed by field_key.
// A zero-value FilterCatalogue (nil Fields map) is valid — it means no MIB-II
// filter fields are configured; only IP/CIDR filtering will function.
type FilterCatalogue struct {
	Fields map[string]FilterFieldDef
}

// ── YAML deserialization structs (unexported) ─────────────────────────────────

type catalogueFile struct {
	FilterFields []catalogueEntry `yaml:"filter_fields"`
}

type catalogueEntry struct {
	FieldKey    string   `yaml:"field_key"`
	DisplayName string   `yaml:"display_name"`
	OID         *string  `yaml:"oid"`          // nullable in YAML
	ValueType   string   `yaml:"value_type"`
	Operators   []string `yaml:"operators"`
	EnumValues  []string `yaml:"enum_values,omitempty"`
}

// ── LoadCatalogue ─────────────────────────────────────────────────────────────

// LoadCatalogue parses the YAML filter field catalogue at path and returns a
// FilterCatalogue containing all field definitions.
//
// Returns a wrapped error when:
//   - the file does not exist or cannot be read
//   - the YAML is syntactically invalid
//
// When the file contains zero filter_fields entries, an empty catalogue is
// returned with nil error — this is a valid degenerate configuration.
//
// Callers should fall back to an empty FilterCatalogue on error so that
// existing IP/CIDR discovery runs continue to function.
func LoadCatalogue(path string) (FilterCatalogue, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return FilterCatalogue{}, fmt.Errorf("filter: failed to read catalogue file %q: %w", path, err)
	}

	var raw catalogueFile
	if err := yaml.Unmarshal(data, &raw); err != nil {
		return FilterCatalogue{}, fmt.Errorf("filter: failed to parse catalogue file %q: %w", path, err)
	}

	fields := make(map[string]FilterFieldDef, len(raw.FilterFields))
	for _, e := range raw.FilterFields {
		if e.FieldKey == "" {
			continue // skip entries with empty field_key
		}
		oid := ""
		if e.OID != nil {
			oid = *e.OID
		}
		fields[e.FieldKey] = FilterFieldDef{
			FieldKey:    e.FieldKey,
			DisplayName: e.DisplayName,
			OID:         oid,
			ValueType:   e.ValueType,
			Operators:   e.Operators,
			EnumValues:  e.EnumValues,
		}
	}

	return FilterCatalogue{Fields: fields}, nil
}

// ── ValidateFilters ───────────────────────────────────────────────────────────

// ValidateFilters checks that every filter in filters references a known field
// and uses a valid operator for that field's value type.
//
// An empty slice (len == 0) always passes — it means no additional filters.
// Returns the first validation error encountered, or nil when all filters are valid.
func ValidateFilters(filters []model.DiscoveryFilter, cat FilterCatalogue) error {
	for _, f := range filters {
		// Empty value is not allowed — the caller must supply a non-empty string.
		if f.Value == "" {
			return fmt.Errorf("filter: field %q has empty value — a non-empty value is required", f.Field)
		}

		def, ok := cat.Fields[f.Field]
		if !ok {
			return fmt.Errorf("filter: unknown field %q — not present in filter catalogue", f.Field)
		}

		if !slices.Contains(def.Operators, f.Operator) {
			return fmt.Errorf("filter: operator %q is not valid for field %q (valid: %v)", f.Operator, f.Field, def.Operators)
		}
	}
	return nil
}
