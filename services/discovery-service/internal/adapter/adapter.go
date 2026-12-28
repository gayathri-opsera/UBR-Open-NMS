// Package adapter defines the pluggable DiscoveryAdapter interface and shared
// types used by all protocol-specific discovery adapters (WO-013).
//
// The adapter layer sits between the discovery pipeline (run_executor.go) and
// the low-level protocol clients (scanner.GoSNMPClient, etc.).  Each adapter
// implements Discover(ctx, target) → DiscoveryAdapterResult so the pipeline
// does not need to know which protocol was used.
//
// Layer boundary rule: this package may import internal/model and internal/scanner
// (for the SNMPClient interface type alias only). It MUST NOT import internal/fingerprint,
// internal/service, or internal/handler to avoid circular dependencies.
package adapter

import (
	"context"
	"time"

	"github.com/airtel-ubrnms/discovery-service/internal/model"
)

// ── Target and result types ───────────────────────────────────────────────────

// DiscoveryTarget describes a single host to be probed by an adapter.
// Credential fields (Community) must never appear in log output.
type DiscoveryTarget struct {
	// IP is the IPv4 or IPv6 address of the target host.
	IP string
	// Port is the protocol-specific management port (161 for SNMP, 830 for NETCONF, etc.).
	// Zero means use the adapter's default port.
	Port int
	// Community is the SNMPv1/v2c community string.
	// NEVER log this field.
	Community string
	// Timeout is the per-adapter request timeout.
	// Zero means use the adapter's configured default.
	Timeout time.Duration
}

// DiscoveryAdapterResult is the protocol-agnostic result returned by any adapter.
// All fields have safe zero values so callers can use the struct without nil checks.
type DiscoveryAdapterResult struct {
	// Mib2 contains the MIB-II system group and ifTable data retrieved during discovery.
	// Fields are empty strings / zero values when the device did not respond on MIB-II OIDs.
	Mib2 model.Mib2Data
	// DeviceInfo contains the vendor/model identity extracted from Mib2 fields.
	DeviceInfo model.DeviceInfoNormalized
	// Protocol identifies which discovery protocol produced this result.
	Protocol model.DiscoveryProtocol
	// Mib2Capable is true when at least sysDescr and sysObjectID returned valid responses.
	// False when the device did not respond on any MIB-II OID.
	Mib2Capable bool
}

// ── Interface ─────────────────────────────────────────────────────────────────

// DiscoveryAdapter is the pluggable protocol discovery interface.
// Implementations:
//   - SnmpAdapter  — wraps scanner.GoSNMPClient to perform MIB-II walks (this package)
//   - Future: RestAdapter, NetconfAdapter, TR069Adapter
//
// Implementations MUST:
//   - Never log credential material (community strings, passwords, tokens).
//   - Return Mib2Capable=false (not an error) when the device is unreachable via this protocol.
//   - Honour context cancellation / deadline.
type DiscoveryAdapter interface {
	// Discover probes a single target and returns a populated DiscoveryAdapterResult.
	// A protocol-level failure (e.g. SNMP timeout) is surfaced as Mib2Capable=false,
	// NOT as an error — errors are reserved for unexpected infrastructure failures.
	Discover(ctx context.Context, target DiscoveryTarget) (DiscoveryAdapterResult, error)
}

// ── Minimal SNMP client interface (for SnmpAdapter dependency injection) ──────

// SNMPClient is the minimal interface that SnmpAdapter needs from a low-level SNMP client.
// scanner.GoSNMPClient satisfies this interface.
// Defining it here (not in scanner/) keeps the adapter package free of circular imports.
type SNMPClient interface {
	// GetOIDs retrieves string values for the given OIDs from host.
	// Returns a map of normalised-OID → string value.
	// A returned map entry is an empty string when the OID is not supported by the agent.
	GetOIDs(ctx context.Context, host string, oids []string) (map[string]string, error)
}

// SNMPWalker extends SNMPClient with bulk-walk support (implemented by scanner.GoSNMPClient).
// SnmpAdapter checks for this interface at runtime; adapters that only implement SNMPClient
// will return 0 interfaces (IfCount=0) rather than failing the discovery.
type SNMPWalker interface {
	SNMPClient
	// WalkOID performs an SNMP BulkWalk from rootOID and returns all sub-tree entries.
	WalkOID(ctx context.Context, host string, rootOID string) ([]WalkEntry, error)
}

// WalkEntry is a single (OID, value) pair returned by SNMPWalker.WalkOID.
// It mirrors scanner.WalkEntry so callers in this package don't import scanner/.
type WalkEntry struct {
	OID   string
	Bytes []byte
	Value string
}
