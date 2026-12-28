// Package model_test contains unit tests for the Discovery Service domain types (WO-001).
//
// Coverage:
//   - JSON marshal/unmarshal round-trips for Mib2Data and DeviceInfoNormalized
//   - Mib2Capable zero-value serialises as false (not omitted)
//   - Existing DiscoveryHostResult fields remain backward-compatible after WO-001 extension
//   - DiscoveryProtocol constants serialise to their expected string values
//   - IfDescriptions serialises as [] (not null) when initialised with make([]string, 0)
//   - Fully-populated DiscoveryHostResult fixture reusable by downstream stories
package model_test

import (
	"encoding/json"
	"testing"

	"github.com/airtel-ubrnms/discovery-service/internal/model"
)

// ── Shared fixture ────────────────────────────────────────────────────────────

// FullDiscoveryHostResultFixture returns a fully-populated DiscoveryHostResult
// that downstream stories can reuse as a stable test fixture. All WO-001 fields
// are set alongside the pre-existing flat fields so that both old and new
// consumers can rely on the same fixture.
func FullDiscoveryHostResultFixture() model.DiscoveryHostResult {
	return model.DiscoveryHostResult{
		// Pre-existing flat fields (backward-compat)
		IP:                   "192.168.1.100",
		IcmpStatus:           "reachable",
		SnmpStatus:           "success",
		Vendor:               "Ubiquiti",
		Model:                "airMAX AC",
		GenericDeviceType:    "BTS",
		SysObjectID:          ".1.3.6.1.4.1.41112.1.4",
		SysDescr:             "airMAX AC 5GHz BaseStation v8.7.1",
		SysName:              "bts-mh-042",
		SysContact:           "noc@example.com",
		SysLocation:          "Mumbai Rooftop Site 04",
		SysUpTimeSeconds:     3600,
		ClassificationStatus: "MATCHED",
		MACAddress:           "aa:bb:cc:dd:ee:ff",
		// WO-001: new MIB-II foundation fields
		Protocol:    model.ProtocolSNMP,
		Mib2Capable: true,
		Mib2: model.Mib2Data{
			SysDescr:       "airMAX AC 5GHz BaseStation v8.7.1",
			SysObjectID:    ".1.3.6.1.4.1.41112.1.4",
			SysName:        "bts-mh-042",
			SysLocation:    "Mumbai Rooftop Site 04",
			SysContact:     "noc@example.com",
			IfCount:        4,
			IfDescriptions: []string{"eth0", "ath0", "ath1", "lo"},
		},
		DeviceInfo: model.DeviceInfoNormalized{
			Vendor:      "Ubiquiti",
			Model:       "airMAX AC",
			DeviceType:  "BTS",
			Description: "airMAX AC 5GHz BaseStation v8.7.1",
		},
	}
}

// ── Mib2Data tests ────────────────────────────────────────────────────────────

func TestMib2Data_JSONRoundTrip(t *testing.T) {
	tests := []struct {
		name  string
		input model.Mib2Data
	}{
		{
			name: "fully populated",
			input: model.Mib2Data{
				SysDescr:       "airMAX AC 5GHz BaseStation v8.7.1",
				SysObjectID:    ".1.3.6.1.4.1.41112.1.4",
				SysName:        "bts-mh-042",
				SysLocation:    "Mumbai Rooftop Site 04",
				SysContact:     "noc@example.com",
				IfCount:        4,
				IfDescriptions: []string{"eth0", "ath0", "ath1", "lo"},
			},
		},
		{
			name: "zero value struct",
			input: model.Mib2Data{
				IfDescriptions: make([]string, 0), // must serialise as [] not null
			},
		},
		{
			name: "partial — only sysDescr and sysObjectID",
			input: model.Mib2Data{
				SysDescr:       "Linux router v5.4",
				SysObjectID:    ".1.3.6.1.4.1.8072.3.2.10",
				IfDescriptions: make([]string, 0),
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			data, err := json.Marshal(tc.input)
			if err != nil {
				t.Fatalf("json.Marshal(%q) failed: %v", tc.name, err)
			}

			var got model.Mib2Data
			if err := json.Unmarshal(data, &got); err != nil {
				t.Fatalf("json.Unmarshal(%q) failed: %v", tc.name, err)
			}

			if got.SysDescr != tc.input.SysDescr {
				t.Errorf("SysDescr: got %q, want %q", got.SysDescr, tc.input.SysDescr)
			}
			if got.SysObjectID != tc.input.SysObjectID {
				t.Errorf("SysObjectID: got %q, want %q", got.SysObjectID, tc.input.SysObjectID)
			}
			if got.SysName != tc.input.SysName {
				t.Errorf("SysName: got %q, want %q", got.SysName, tc.input.SysName)
			}
			if got.SysLocation != tc.input.SysLocation {
				t.Errorf("SysLocation: got %q, want %q", got.SysLocation, tc.input.SysLocation)
			}
			if got.SysContact != tc.input.SysContact {
				t.Errorf("SysContact: got %q, want %q", got.SysContact, tc.input.SysContact)
			}
			if got.IfCount != tc.input.IfCount {
				t.Errorf("IfCount: got %d, want %d", got.IfCount, tc.input.IfCount)
			}
			if len(got.IfDescriptions) != len(tc.input.IfDescriptions) {
				t.Errorf("IfDescriptions length: got %d, want %d", len(got.IfDescriptions), len(tc.input.IfDescriptions))
			}
		})
	}
}

// TestMib2Data_IfDescriptionsNeverNull verifies that an IfDescriptions initialised
// as make([]string, 0) serialises to JSON [] and not null.
func TestMib2Data_IfDescriptionsNeverNull(t *testing.T) {
	m := model.Mib2Data{IfDescriptions: make([]string, 0)}
	data, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}

	var raw map[string]interface{}
	if err := json.Unmarshal(data, &raw); err != nil {
		t.Fatalf("json.Unmarshal to map failed: %v", err)
	}
	ifDesc, ok := raw["ifDescriptions"]
	if !ok {
		t.Fatal("ifDescriptions key absent from JSON output")
	}
	arr, ok := ifDesc.([]interface{})
	if !ok {
		t.Fatalf("ifDescriptions is not a JSON array: %T", ifDesc)
	}
	if len(arr) != 0 {
		t.Errorf("expected empty array [], got length %d", len(arr))
	}
}

// ── DeviceInfoNormalized tests ────────────────────────────────────────────────

func TestDeviceInfoNormalized_JSONRoundTrip(t *testing.T) {
	tests := []struct {
		name  string
		input model.DeviceInfoNormalized
	}{
		{
			name: "fully populated",
			input: model.DeviceInfoNormalized{
				Vendor:      "Ubiquiti",
				Model:       "airMAX AC",
				DeviceType:  "BTS",
				Description: "airMAX AC 5GHz BaseStation v8.7.1",
			},
		},
		{
			name:  "empty / zero value",
			input: model.DeviceInfoNormalized{},
		},
		{
			name: "partial — vendor and model only",
			input: model.DeviceInfoNormalized{
				Vendor: "Cisco",
				Model:  "ISR 4331",
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			data, err := json.Marshal(tc.input)
			if err != nil {
				t.Fatalf("json.Marshal(%q) failed: %v", tc.name, err)
			}

			var got model.DeviceInfoNormalized
			if err := json.Unmarshal(data, &got); err != nil {
				t.Fatalf("json.Unmarshal(%q) failed: %v", tc.name, err)
			}

			if got.Vendor != tc.input.Vendor {
				t.Errorf("Vendor: got %q, want %q", got.Vendor, tc.input.Vendor)
			}
			if got.Model != tc.input.Model {
				t.Errorf("Model: got %q, want %q", got.Model, tc.input.Model)
			}
			if got.DeviceType != tc.input.DeviceType {
				t.Errorf("DeviceType: got %q, want %q", got.DeviceType, tc.input.DeviceType)
			}
			if got.Description != tc.input.Description {
				t.Errorf("Description: got %q, want %q", got.Description, tc.input.Description)
			}
		})
	}
}

// ── DiscoveryProtocol constant tests ─────────────────────────────────────────

func TestDiscoveryProtocol_StringValues(t *testing.T) {
	tests := []struct {
		constant model.DiscoveryProtocol
		want     string
	}{
		{model.ProtocolSNMP, "snmp"},
		{model.ProtocolRestAPI, "rest_api"},
		{model.ProtocolNetconf, "netconf"},
		{model.ProtocolTR069, "tr069"},
		{model.ProtocolUnknown, "unknown"},
	}

	for _, tc := range tests {
		t.Run(string(tc.constant), func(t *testing.T) {
			if string(tc.constant) != tc.want {
				t.Errorf("DiscoveryProtocol constant: got %q, want %q", tc.constant, tc.want)
			}

			// Also verify JSON serialisation produces the expected string
			data, err := json.Marshal(tc.constant)
			if err != nil {
				t.Fatalf("json.Marshal failed: %v", err)
			}
			// json.Marshal for a string type wraps in quotes
			wantJSON := `"` + tc.want + `"`
			if string(data) != wantJSON {
				t.Errorf("JSON: got %s, want %s", data, wantJSON)
			}
		})
	}
}

// ── DiscoveryHostResult backward-compatibility tests ─────────────────────────

// TestDiscoveryHostResult_Mib2CapableDefaultFalse verifies that a zero-value
// DiscoveryHostResult serialises Mib2Capable as false (not omitted), which is
// required so consumers can rely on its presence in the JSON response.
func TestDiscoveryHostResult_Mib2CapableDefaultFalse(t *testing.T) {
	r := model.DiscoveryHostResult{
		IP:                   "10.0.0.1",
		IcmpStatus:           "reachable",
		SnmpStatus:           "timeout",
		ClassificationStatus: "UNKNOWN",
	}

	data, err := json.Marshal(r)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}

	var raw map[string]interface{}
	if err := json.Unmarshal(data, &raw); err != nil {
		t.Fatalf("json.Unmarshal to map failed: %v", err)
	}

	val, ok := raw["mib2Capable"]
	if !ok {
		t.Fatal("mib2Capable key absent from JSON output — field must NOT use omitempty")
	}
	capable, ok := val.(bool)
	if !ok {
		t.Fatalf("mib2Capable is not a bool in JSON: %T", val)
	}
	if capable {
		t.Error("mib2Capable zero-value must be false, got true")
	}
}

// TestDiscoveryHostResult_BackwardCompatibility verifies that the pre-WO-001 flat
// fields (SysDescr, SysObjectID, SysName, etc.) continue to serialise correctly
// and are not shadowed or removed by the new nested Mib2Data fields.
func TestDiscoveryHostResult_BackwardCompatibility(t *testing.T) {
	r := model.DiscoveryHostResult{
		IP:                   "192.168.100.5",
		IcmpStatus:           "reachable",
		SnmpStatus:           "success",
		SysDescr:             "EX2300-C Juniper Networks",
		SysObjectID:          ".1.3.6.1.4.1.2636.1.1.1.4.82",
		SysName:              "sw-core-01",
		SysContact:           "ops@example.com",
		SysLocation:          "Delhi DC Row-3 Rack-7",
		SysUpTimeSeconds:     86400,
		ClassificationStatus: "MATCHED",
		MACAddress:           "11:22:33:44:55:66",
	}

	data, err := json.Marshal(r)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}

	var raw map[string]interface{}
	if err := json.Unmarshal(data, &raw); err != nil {
		t.Fatalf("json.Unmarshal to map failed: %v", err)
	}

	checks := map[string]string{
		"ip":          "192.168.100.5",
		"sysDescr":    "EX2300-C Juniper Networks",
		"sysObjectID": ".1.3.6.1.4.1.2636.1.1.1.4.82",
		"sysName":     "sw-core-01",
		"sysContact":  "ops@example.com",
		"sysLocation": "Delhi DC Row-3 Rack-7",
		"macAddress":  "11:22:33:44:55:66",
	}

	for key, want := range checks {
		got, ok := raw[key]
		if !ok {
			t.Errorf("backward-compat: JSON key %q is absent", key)
			continue
		}
		gotStr, ok := got.(string)
		if !ok {
			t.Errorf("backward-compat: JSON key %q is not a string: %T", key, got)
			continue
		}
		if gotStr != want {
			t.Errorf("backward-compat: key %q: got %q, want %q", key, gotStr, want)
		}
	}
}

// TestDiscoveryHostResult_FullFixtureRoundTrip ensures the shared fixture
// (used by downstream stories) marshals and unmarshals without data loss.
func TestDiscoveryHostResult_FullFixtureRoundTrip(t *testing.T) {
	original := FullDiscoveryHostResultFixture()

	data, err := json.Marshal(original)
	if err != nil {
		t.Fatalf("json.Marshal full fixture failed: %v", err)
	}

	var got model.DiscoveryHostResult
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("json.Unmarshal full fixture failed: %v", err)
	}

	if got.IP != original.IP {
		t.Errorf("IP: got %q, want %q", got.IP, original.IP)
	}
	if got.Protocol != original.Protocol {
		t.Errorf("Protocol: got %q, want %q", got.Protocol, original.Protocol)
	}
	if got.Mib2Capable != original.Mib2Capable {
		t.Errorf("Mib2Capable: got %v, want %v", got.Mib2Capable, original.Mib2Capable)
	}
	if got.Mib2.SysDescr != original.Mib2.SysDescr {
		t.Errorf("Mib2.SysDescr: got %q, want %q", got.Mib2.SysDescr, original.Mib2.SysDescr)
	}
	if got.Mib2.IfCount != original.Mib2.IfCount {
		t.Errorf("Mib2.IfCount: got %d, want %d", got.Mib2.IfCount, original.Mib2.IfCount)
	}
	if len(got.Mib2.IfDescriptions) != len(original.Mib2.IfDescriptions) {
		t.Errorf("Mib2.IfDescriptions length: got %d, want %d",
			len(got.Mib2.IfDescriptions), len(original.Mib2.IfDescriptions))
	}
	if got.DeviceInfo.Vendor != original.DeviceInfo.Vendor {
		t.Errorf("DeviceInfo.Vendor: got %q, want %q", got.DeviceInfo.Vendor, original.DeviceInfo.Vendor)
	}
	// Verify pre-existing flat fields preserved
	if got.SysDescr != original.SysDescr {
		t.Errorf("SysDescr (flat): got %q, want %q", got.SysDescr, original.SysDescr)
	}
	if got.MACAddress != original.MACAddress {
		t.Errorf("MACAddress: got %q, want %q", got.MACAddress, original.MACAddress)
	}
}
