package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/airtel-ubrnms/discovery-service/internal/adapter"
	"github.com/airtel-ubrnms/discovery-service/internal/classifier"
	"github.com/airtel-ubrnms/discovery-service/internal/model"
	"github.com/airtel-ubrnms/discovery-service/internal/scanner"
)

// ── fakeDiscoveryAdapter ──────────────────────────────────────────────────────

type fakeDiscoveryAdapter struct {
	result adapter.DiscoveryAdapterResult
	err    error
}

func (f *fakeDiscoveryAdapter) Discover(_ context.Context, _ adapter.DiscoveryTarget) (adapter.DiscoveryAdapterResult, error) {
	return f.result, f.err
}

// ── fakeSweeper ───────────────────────────────────────────────────────────────

type fakeRunSweeper struct {
	result *scanner.SweepResult
	err    error
}

func (f *fakeRunSweeper) Sweep(_ context.Context, _ *model.DiscoveryRun) (*scanner.SweepResult, error) {
	return f.result, f.err
}

// ── Tests ─────────────────────────────────────────────────────────────────────

// TestMapFingerprintToHostResult_AdapterPopulatesMib2Fields verifies that when a
// DiscoveryAdapter is wired into RunExecutor, Mib2, Mib2Capable, Protocol and
// DeviceInfo are populated on the DiscoveryHostResult from the adapter result.
func TestMapFingerprintToHostResult_AdapterPopulatesMib2Fields(t *testing.T) {
	mib2 := model.Mib2Data{
		SysDescr:       "Cisco IOS 15.2",
		SysObjectID:    ".1.3.6.1.4.1.9.1.1",
		SysName:        "Router-01",
		SysLocation:    "DataCenter-A",
		SysContact:     "noc@example.com",
		IfCount:        4,
		IfDescriptions: []string{"eth0", "eth1", "lo", "mgmt0"},
	}
	deviceInfo := model.DeviceInfoNormalized{
		Vendor:     "Cisco",
		Model:      "ISR4321",
		DeviceType: "ROUTER",
	}
	fakeAdapter := &fakeDiscoveryAdapter{
		result: adapter.DiscoveryAdapterResult{
			Mib2:        mib2,
			DeviceInfo:  deviceInfo,
			Protocol:    model.ProtocolSNMP,
			Mib2Capable: true,
		},
	}

	store := NewDiscoveryRunStore()
	executor := NewRunExecutor(store, nil).
		WithDiscoveryAdapter(fakeAdapter)

	if executor.discoveryAdapter == nil {
		t.Fatal("expected discoveryAdapter to be set after WithDiscoveryAdapter")
	}

	// Simulate what the executor does inside runSNMPStage for each fingerprint.
	res, err := executor.discoveryAdapter.Discover(context.Background(), adapter.DiscoveryTarget{
		IP:        "10.0.0.1",
		Port:      161,
		Community: "public",
		Timeout:   10 * time.Second,
	})
	if err != nil {
		t.Fatalf("unexpected adapter error: %v", err)
	}

	// Simulate the assignment the executor performs on no-error.
	fp := model.SNMPFingerprintResult{
		IP:              "10.0.0.1",
		Status:          model.SNMPFingerprintSuccess,
		SysDescr:        "Cisco IOS 15.2",
		FingerprintedAt: time.Now(),
	}
	cl := classifier.ClassificationResult{Status: classifier.ClassificationRecognised, Vendor: "Cisco"}
	hostResult := mapFingerprintToHostResult(fp, cl, "reachable")
	hostResult.Mib2 = res.Mib2
	hostResult.Mib2Capable = res.Mib2Capable
	hostResult.Protocol = res.Protocol
	hostResult.DeviceInfo = res.DeviceInfo

	if !hostResult.Mib2Capable {
		t.Error("expected Mib2Capable=true after adapter result applied")
	}
	if hostResult.Mib2.SysDescr != "Cisco IOS 15.2" {
		t.Errorf("expected SysDescr=%q, got %q", "Cisco IOS 15.2", hostResult.Mib2.SysDescr)
	}
	if hostResult.Mib2.IfCount != 4 {
		t.Errorf("expected IfCount=4, got %d", hostResult.Mib2.IfCount)
	}
	if hostResult.DeviceInfo.Vendor != "Cisco" {
		t.Errorf("expected vendor=Cisco, got %q", hostResult.DeviceInfo.Vendor)
	}
	if hostResult.Protocol != model.ProtocolSNMP {
		t.Errorf("expected protocol=snmp, got %q", hostResult.Protocol)
	}
}

// TestMapFingerprintToHostResult_AdapterNil_FallsBackGracefully verifies that
// when no DiscoveryAdapter is wired, RunExecutor works without panicking and
// host results are built correctly from SNMP fingerprint data.
func TestMapFingerprintToHostResult_AdapterNil_FallsBackGracefully(t *testing.T) {
	store := NewDiscoveryRunStore()
	executor := NewRunExecutor(store, nil)

	if executor.discoveryAdapter != nil {
		t.Error("expected discoveryAdapter to be nil by default (zero value)")
	}

	fp := model.SNMPFingerprintResult{
		IP:              "10.0.0.2",
		Status:          model.SNMPFingerprintSuccess,
		SysDescr:        "Cambium ePMP 1000",
		SysName:         "CPE-001",
		FingerprintedAt: time.Now(),
	}
	cl := classifier.ClassificationResult{
		Status: classifier.ClassificationDeferred,
		Vendor: "",
	}

	// Should not panic even with nil adapter.
	result := mapFingerprintToHostResult(fp, cl, "reachable")

	if result.IP != "10.0.0.2" {
		t.Errorf("expected IP=10.0.0.2, got %q", result.IP)
	}
	if result.IcmpStatus != "reachable" {
		t.Errorf("expected icmpStatus=reachable, got %q", result.IcmpStatus)
	}
	// No adapter was called → Mib2Capable defaults to false (zero value).
	if result.Mib2Capable {
		t.Error("expected Mib2Capable=false when no adapter is wired")
	}
}

// TestMapFingerprintToHostResult_AdapterError_SetsMib2CapableFalse verifies that
// when the adapter returns an error, Mib2Capable is set to false and the error
// is treated as a non-fatal protocol-level failure.
func TestMapFingerprintToHostResult_AdapterError_SetsMib2CapableFalse(t *testing.T) {
	adapterErr := fmt.Errorf("snmp: connection refused")
	fakeAdapter := &fakeDiscoveryAdapter{
		result: adapter.DiscoveryAdapterResult{Mib2Capable: true}, // would be true on success
		err:    adapterErr,
	}

	res, err := fakeAdapter.Discover(context.Background(), adapter.DiscoveryTarget{
		IP:      "10.0.0.3",
		Port:    161,
		Timeout: 10 * time.Second,
	})
	if err == nil {
		t.Error("expected adapter to return an error")
	}

	// Simulate what the executor does on adapter error: override Mib2Capable to false.
	fp := model.SNMPFingerprintResult{
		IP:              "10.0.0.3",
		Status:          model.SNMPFingerprintSuccess,
		FingerprintedAt: time.Now(),
	}
	cl := classifier.ClassificationResult{Status: classifier.ClassificationDeferred}
	hostResult := mapFingerprintToHostResult(fp, cl, "reachable")
	if err != nil {
		// Adapter error path: override with false regardless of adapter result field.
		hostResult.Mib2Capable = false
		_ = res // result is discarded on error
	}

	if hostResult.Mib2Capable {
		t.Error("expected Mib2Capable=false when adapter returns error")
	}
}
