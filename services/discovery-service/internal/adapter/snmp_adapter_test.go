package adapter

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/airtel-ubrnms/discovery-service/internal/model"
)

// ── fakeSNMPClient ────────────────────────────────────────────────────────────

// fakeSNMPClient implements both SNMPClient and SNMPWalker for unit testing.
// Control fields let individual tests inject errors or partial responses.
type fakeSNMPClient struct {
	// oids maps OID → value returned by GetOIDs. Missing keys return "".
	oids map[string]string
	// getErr, if non-nil, is returned by GetOIDs instead of oids.
	getErr error
	// walkEntries are returned by WalkOID.
	walkEntries []WalkEntry
	// walkErr, if non-nil, is returned by WalkOID.
	walkErr error
	// disableWalk makes the client NOT implement SNMPWalker (simulates basic client).
	disableWalk bool
}

func (f *fakeSNMPClient) GetOIDs(_ context.Context, _ string, oids []string) (map[string]string, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	result := make(map[string]string, len(oids))
	for _, oid := range oids {
		result[oid] = f.oids[oid]
	}
	return result, nil
}

func (f *fakeSNMPClient) WalkOID(_ context.Context, _ string, _ string) ([]WalkEntry, error) {
	if f.walkErr != nil {
		return nil, f.walkErr
	}
	return f.walkEntries, nil
}

// walkerFake wraps fakeSNMPClient and conditionally hides the WalkOID method.
type walkerFake struct{ *fakeSNMPClient }

// Confirm compile-time interface satisfaction.
var _ SNMPClient = (*walkerFake)(nil)
var _ SNMPWalker = (*walkerFake)(nil)

// noWalkClient only implements SNMPClient (not SNMPWalker).
type noWalkClient struct{ *fakeSNMPClient }

var _ SNMPClient = (*noWalkClient)(nil)

// ── Helper builders ───────────────────────────────────────────────────────────

func fullMib2OIDs() map[string]string {
	return map[string]string{
		oidSysDescr:    "Ubiquiti airMAX AC BTS v8.7.4",
		oidSysObjectID: ".1.3.6.1.4.1.4413.1.1.1",
		oidSysName:     "BTS-MH-001",
		oidSysLocation: "MH01-Tower-A",
		oidSysContact:  "noc@ubrnms.example",
	}
}

func buildWalkEntries(descriptions []string) []WalkEntry {
	entries := make([]WalkEntry, len(descriptions))
	for i, d := range descriptions {
		entries[i] = WalkEntry{
			OID:   fmt.Sprintf("%s.%d", oidIfDescrPrefix, i+1),
			Value: d,
		}
	}
	return entries
}

// ── Tests ─────────────────────────────────────────────────────────────────────
// WO-046: tests already comprehensive via WO-013 (13 tests covering full success,
// partial OID responses, complete failure, 257-interface truncation at 256, walk
// errors, no-walk degradation, and device info extraction heuristics).

func TestSnmpAdapter_FullSuccess(t *testing.T) {
	fake := &walkerFake{&fakeSNMPClient{
		oids:        fullMib2OIDs(),
		walkEntries: buildWalkEntries([]string{"eth0", "eth1", "lo"}),
	}}
	adapter := NewSnmpAdapter(fake)
	result, err := adapter.Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.1"})

	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Mib2Capable {
		t.Error("expected Mib2Capable=true for full response")
	}
	if result.Protocol != model.ProtocolSNMP {
		t.Errorf("expected protocol=snmp, got %s", result.Protocol)
	}
	if result.Mib2.SysDescr != "Ubiquiti airMAX AC BTS v8.7.4" {
		t.Errorf("unexpected SysDescr: %q", result.Mib2.SysDescr)
	}
	if result.Mib2.SysObjectID != ".1.3.6.1.4.1.4413.1.1.1" {
		t.Errorf("unexpected SysObjectID: %q", result.Mib2.SysObjectID)
	}
	if result.Mib2.SysName != "BTS-MH-001" {
		t.Errorf("unexpected SysName: %q", result.Mib2.SysName)
	}
	if result.Mib2.IfCount != 3 {
		t.Errorf("expected IfCount=3, got %d", result.Mib2.IfCount)
	}
	if len(result.Mib2.IfDescriptions) != 3 {
		t.Errorf("expected 3 IfDescriptions, got %d", len(result.Mib2.IfDescriptions))
	}
	if result.DeviceInfo.Vendor != "Ubiquiti" {
		t.Errorf("expected vendor=Ubiquiti, got %q", result.DeviceInfo.Vendor)
	}
}

func TestSnmpAdapter_PartialResponse_SysDescrOnly(t *testing.T) {
	// sysDescr responds but sysObjectID returns "" — still Mib2Capable.
	fake := &walkerFake{&fakeSNMPClient{
		oids: map[string]string{
			oidSysDescr:    "Cambium ePMP 1000",
			oidSysObjectID: "", // empty — timed out
			oidSysName:     "",
			oidSysLocation: "",
			oidSysContact:  "",
		},
		walkEntries: []WalkEntry{},
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.2"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Mib2Capable {
		t.Error("expected Mib2Capable=true when sysDescr is non-empty")
	}
	if result.Mib2.SysDescr != "Cambium ePMP 1000" {
		t.Errorf("unexpected SysDescr: %q", result.Mib2.SysDescr)
	}
}

func TestSnmpAdapter_PartialResponse_SysObjectIDOnly(t *testing.T) {
	fake := &walkerFake{&fakeSNMPClient{
		oids: map[string]string{
			oidSysDescr:    "",
			oidSysObjectID: ".1.3.6.1.4.1.17713.21",
		},
		walkEntries: []WalkEntry{},
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.3"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Mib2Capable {
		t.Error("expected Mib2Capable=true when sysObjectID is non-empty")
	}
}

func TestSnmpAdapter_CompleteFailure_ReturnsNotCapable(t *testing.T) {
	fake := &walkerFake{&fakeSNMPClient{
		getErr: errors.New("snmp: request timeout"),
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.4"})
	if err != nil {
		t.Fatalf("expected no error (protocol failure should not be surfaced as error), got: %v", err)
	}
	if result.Mib2Capable {
		t.Error("expected Mib2Capable=false when all OIDs timeout")
	}
	if result.Protocol != model.ProtocolSNMP {
		t.Errorf("protocol must still be snmp even on failure, got %s", result.Protocol)
	}
	// All Mib2Data fields should be empty (zero values)
	if result.Mib2.SysDescr != "" || result.Mib2.SysObjectID != "" {
		t.Error("expected empty Mib2Data on complete SNMP failure")
	}
}

func TestSnmpAdapter_AllOIDsEmptyString_NotCapable(t *testing.T) {
	// GetOIDs succeeds but device returns empty strings for all OIDs.
	fake := &walkerFake{&fakeSNMPClient{
		oids:        map[string]string{},
		walkEntries: []WalkEntry{},
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.5"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.Mib2Capable {
		t.Error("expected Mib2Capable=false when all OID values are empty strings")
	}
}

func TestSnmpAdapter_IfTable_MultipleDescriptions(t *testing.T) {
	descs := []string{"eth0", "eth1", "eth2", "lo", "ppp0"}
	fake := &walkerFake{&fakeSNMPClient{
		oids:        fullMib2OIDs(),
		walkEntries: buildWalkEntries(descs),
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.6"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.Mib2.IfCount != 5 {
		t.Errorf("expected IfCount=5, got %d", result.Mib2.IfCount)
	}
}

func TestSnmpAdapter_IfTable_ZeroInterfaces(t *testing.T) {
	fake := &walkerFake{&fakeSNMPClient{
		oids:        fullMib2OIDs(),
		walkEntries: []WalkEntry{},
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.7"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.Mib2.IfCount != 0 {
		t.Errorf("expected IfCount=0, got %d", result.Mib2.IfCount)
	}
	if result.Mib2.IfDescriptions == nil {
		t.Error("IfDescriptions must be non-nil empty slice (not nil)")
	}
}

func TestSnmpAdapter_IfTable_BoundedAt256(t *testing.T) {
	// 257 entries — adapter must truncate at 256.
	descs := make([]string, 257)
	for i := range descs {
		descs[i] = fmt.Sprintf("eth%d", i)
	}
	fake := &walkerFake{&fakeSNMPClient{
		oids:        fullMib2OIDs(),
		walkEntries: buildWalkEntries(descs),
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.8"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.Mib2.IfCount != 256 {
		t.Errorf("expected IfCount=256 (truncated), got %d", result.Mib2.IfCount)
	}
}

func TestSnmpAdapter_IfTable_WalkError_NonFatal(t *testing.T) {
	// Walk fails — discovery still returns Mib2Capable=true from system group GET.
	fake := &walkerFake{&fakeSNMPClient{
		oids:    fullMib2OIDs(),
		walkErr: errors.New("snmp: bulkwalk timeout"),
	}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.9"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Mib2Capable {
		t.Error("expected Mib2Capable=true even when ifTable walk fails")
	}
	if result.Mib2.IfCount != 0 {
		t.Errorf("expected IfCount=0 on walk failure, got %d", result.Mib2.IfCount)
	}
}

func TestSnmpAdapter_NoWalkSupport_GracefulDegradation(t *testing.T) {
	// Client does not implement SNMPWalker — IfCount should be 0.
	fake := &noWalkClient{&fakeSNMPClient{oids: fullMib2OIDs()}}
	result, err := NewSnmpAdapter(fake).Discover(context.Background(), DiscoveryTarget{IP: "10.0.0.10"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Mib2Capable {
		t.Error("expected Mib2Capable=true even without walk support")
	}
	if result.Mib2.IfCount != 0 {
		t.Errorf("expected IfCount=0 without walk support, got %d", result.Mib2.IfCount)
	}
}

func TestSnmpAdapter_extractDeviceInfo_UbiquitiOID(t *testing.T) {
	info := extractDeviceInfo(".1.3.6.1.4.1.4413.1.1.1", "Ubiquiti airMAX BTS")
	if info.Vendor != "Ubiquiti" {
		t.Errorf("expected Ubiquiti, got %q", info.Vendor)
	}
}

func TestSnmpAdapter_extractDeviceInfo_CambiumKeyword(t *testing.T) {
	info := extractDeviceInfo("", "Cambium ePMP 1000 AP")
	if info.Vendor != "Cambium" {
		t.Errorf("expected Cambium, got %q", info.Vendor)
	}
}

func TestSnmpAdapter_extractDeviceInfo_EmptyInputs(t *testing.T) {
	info := extractDeviceInfo("", "")
	if info.Vendor != "" {
		t.Errorf("expected empty vendor for empty inputs, got %q", info.Vendor)
	}
}
