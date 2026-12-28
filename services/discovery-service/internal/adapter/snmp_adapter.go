package adapter

import (
	"context"
	"log/slog"
	"strings"

	"github.com/airtel-ubrnms/discovery-service/internal/model"
)

// ── OID constants ─────────────────────────────────────────────────────────────

const (
	oidSysDescr    = ".1.3.6.1.2.1.1.1.0"
	oidSysObjectID = ".1.3.6.1.2.1.1.2.0"
	oidSysName     = ".1.3.6.1.2.1.1.5.0"
	oidSysLocation = ".1.3.6.1.2.1.1.6.0"
	oidSysContact  = ".1.3.6.1.2.1.1.4.0"

	// oidIfDescrPrefix is the SNMP ifTable ifDescr column (IF-MIB, RFC 2863).
	// Walking this prefix returns one entry per interface: .1.3.6.1.2.1.2.2.1.2.<ifIndex>
	oidIfDescrPrefix = ".1.3.6.1.2.1.2.2.1.2"

	// maxIfDescriptions caps the ifTable walk to prevent memory exhaustion on switches
	// with thousands of interfaces (WO-013 constraint).
	maxIfDescriptions = 256
)

// systemOIDs is the ordered list of MIB-II system group scalar OIDs fetched in one GET.
var systemOIDs = []string{
	oidSysDescr,
	oidSysObjectID,
	oidSysName,
	oidSysLocation,
	oidSysContact,
}

// ── SnmpAdapter ───────────────────────────────────────────────────────────────

// SnmpAdapter implements DiscoveryAdapter using SNMP MIB-II system group GETs
// and ifTable walks.  It wraps an injected SNMPClient so it is fully testable
// without real network access.
//
// Construction: use NewSnmpAdapter(client).
// The client is typically scanner.GoSNMPClient in production and a fake in tests.
type SnmpAdapter struct {
	client SNMPClient
}

// NewSnmpAdapter constructs an SnmpAdapter wrapping the given SNMPClient.
// client must not be nil.
func NewSnmpAdapter(client SNMPClient) *SnmpAdapter {
	if client == nil {
		panic("adapter.NewSnmpAdapter: client must not be nil")
	}
	return &SnmpAdapter{client: client}
}

// Compile-time interface satisfaction check.
var _ DiscoveryAdapter = (*SnmpAdapter)(nil)

// Discover probes target via SNMP MIB-II and returns a DiscoveryAdapterResult.
//
// Steps performed:
//  1. GET sysDescr, sysObjectID, sysName, sysLocation, sysContact in one request.
//  2. WALK ifDescr (.1.3.6.1.2.1.2.2.1.2) up to maxIfDescriptions entries.
//  3. Populate Mib2Data and DeviceInfoNormalized.
//  4. Set Mib2Capable = true iff sysDescr OR sysObjectID returned a non-empty value.
//
// A protocol-level failure (timeout, unreachable) causes Mib2Capable=false and no error.
// Infrastructure failures (e.g. nil context) return a non-nil error.
func (a *SnmpAdapter) Discover(ctx context.Context, target DiscoveryTarget) (DiscoveryAdapterResult, error) {
	result := DiscoveryAdapterResult{
		Protocol: model.ProtocolSNMP,
	}

	// Step 1 — System group GET
	oids, err := a.client.GetOIDs(ctx, target.IP, systemOIDs)
	if err != nil {
		// SNMP protocol failure — not infrastructure failure.
		// Log at debug level (community string never appears in log).
		slog.Debug("snmp_adapter: system group GET failed",
			"ip", target.IP,
			"error", err.Error(), // err msg from gosnmp is safe (no credentials)
		)
		result.Mib2Capable = false
		return result, nil
	}

	sysDescr    := oids[oidSysDescr]
	sysObjectID := oids[oidSysObjectID]
	sysName     := oids[oidSysName]
	sysLocation := oids[oidSysLocation]
	sysContact  := oids[oidSysContact]

	// At least one core OID must respond for the device to be considered Mib2Capable.
	result.Mib2Capable = sysDescr != "" || sysObjectID != ""

	result.Mib2.SysDescr    = sysDescr
	result.Mib2.SysObjectID = sysObjectID
	result.Mib2.SysName     = sysName
	result.Mib2.SysLocation = sysLocation
	result.Mib2.SysContact  = sysContact

	// Step 2 — ifTable walk (optional — requires SNMPWalker)
	ifDescriptions, ifCount := a.walkIfDescr(ctx, target)
	result.Mib2.IfDescriptions = ifDescriptions
	result.Mib2.IfCount        = ifCount

	// Step 3 — Extract vendor/model from sysObjectID + sysDescr
	result.DeviceInfo = extractDeviceInfo(sysObjectID, sysDescr)

	return result, nil
}

// walkIfDescr performs an SNMP walk on the ifDescr OID prefix and returns
// the interface description strings (bounded to maxIfDescriptions).
// Returns ([]string{}, 0) gracefully when:
//   - the client does not implement SNMPWalker, or
//   - the walk fails (non-fatal), or
//   - the device has no interfaces.
func (a *SnmpAdapter) walkIfDescr(ctx context.Context, target DiscoveryTarget) ([]string, int) {
	walker, ok := a.client.(SNMPWalker)
	if !ok {
		// Client does not support walk — return empty slice, not an error.
		return []string{}, 0
	}

	entries, err := walker.WalkOID(ctx, target.IP, oidIfDescrPrefix)
	if err != nil {
		slog.Debug("snmp_adapter: ifDescr walk failed (non-fatal)",
			"ip", target.IP,
			"error", err.Error(),
		)
		return []string{}, 0
	}

	descriptions := make([]string, 0, len(entries))
	for _, e := range entries {
		if len(descriptions) >= maxIfDescriptions {
			slog.Warn("snmp_adapter: ifDescr walk truncated at max",
				"ip", target.IP,
				"max", maxIfDescriptions,
			)
			break
		}
		if e.Value != "" {
			descriptions = append(descriptions, e.Value)
		}
	}
	return descriptions, len(descriptions)
}

// ── Device identity extraction ────────────────────────────────────────────────

// extractDeviceInfo derives vendor, model and device type from sysObjectID and sysDescr
// using enterprise OID prefix matching and sysDescr keyword scanning.
//
// This is a lightweight heuristic — the full scoring logic is in fingerprint/matcher.go.
// The adapter extracts a best-effort identity; callers should re-score via matcher.go
// for high-confidence classification.
func extractDeviceInfo(sysObjectID, sysDescr string) model.DeviceInfoNormalized {
	info := model.DeviceInfoNormalized{
		Description: sysDescr,
	}

	// Known enterprise OID prefixes → vendor
	oidPrefixes := []struct {
		prefix string
		vendor string
	}{
		{".1.3.6.1.4.1.4413", "Ubiquiti"},   // Ubiquiti enterprise OID
		{".1.3.6.1.4.1.10002", "Cambium"},   // Cambium/Motorola
		{".1.3.6.1.4.1.17713", "Cambium"},   // Cambium newer
		{".1.3.6.1.4.1.9",    "Cisco"},
		{".1.3.6.1.4.1.11",   "HP"},
		{".1.3.6.1.4.1.14988", "MikroTik"},
	}

	oidNorm := normaliseAdapterOID(sysObjectID)
	for _, p := range oidPrefixes {
		if strings.HasPrefix(oidNorm, p.prefix) {
			info.Vendor = p.vendor
			break
		}
	}

	// If we still don't have a vendor, try sysDescr keywords
	if info.Vendor == "" {
		descLower := strings.ToLower(sysDescr)
		switch {
		case strings.Contains(descLower, "ubiquiti") || strings.Contains(descLower, "airmax") || strings.Contains(descLower, "unifi"):
			info.Vendor = "Ubiquiti"
		case strings.Contains(descLower, "cambium") || strings.Contains(descLower, "epmp") || strings.Contains(descLower, "pmp"):
			info.Vendor = "Cambium"
		case strings.Contains(descLower, "cisco"):
			info.Vendor = "Cisco"
		case strings.Contains(descLower, "mikrotik") || strings.Contains(descLower, "routeros"):
			info.Vendor = "MikroTik"
		}
	}

	// Device type inference from sysDescr
	descLower := strings.ToLower(sysDescr)
	switch {
	case strings.Contains(descLower, "bts") || strings.Contains(descLower, "base station") ||
		strings.Contains(descLower, "airmax ac") || strings.Contains(descLower, "powerbeam"):
		info.DeviceType = "BTS"
	case strings.Contains(descLower, "cpe") || strings.Contains(descLower, "litebeam") ||
		strings.Contains(descLower, "nanobeam"):
		info.DeviceType = "CPE"
	}

	return info
}

// normaliseAdapterOID ensures the OID has a leading dot for consistent prefix matching.
func normaliseAdapterOID(oid string) string {
	if oid == "" {
		return ""
	}
	if !strings.HasPrefix(oid, ".") {
		return "." + oid
	}
	return oid
}
