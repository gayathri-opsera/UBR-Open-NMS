// Package filter implements the post-walk device filter engine for discovery runs.
// WO-048: Filters are AND-chained — a device must pass all filters to be included.
package filter

import (
	"fmt"
	"net"
	"strconv"
	"strings"

	"github.com/airtel-ubrnms/discovery-service/internal/model"
)

// Engine evaluates DiscoveryFilter slices against discovery results.
type Engine struct {
	catalogue FilterCatalogue
}

// NewEngine creates a filter engine backed by the given catalogue.
func NewEngine(cat FilterCatalogue) *Engine {
	return &Engine{catalogue: cat}
}

// Apply returns only those hosts that pass ALL filters (AND semantics).
// An empty filter slice passes all hosts.
func (e *Engine) Apply(hosts []model.DiscoveryHostResult, filters []model.DiscoveryFilter) ([]model.DiscoveryHostResult, error) {
	if len(filters) == 0 {
		return hosts, nil
	}
	var out []model.DiscoveryHostResult
	for _, host := range hosts {
		passes := true
		for _, f := range filters {
			ok, err := e.matchFilter(host, f)
			if err != nil {
				return nil, fmt.Errorf("filter engine: %w", err)
			}
			if !ok {
				passes = false
				break
			}
		}
		if passes {
			out = append(out, host)
		}
	}
	return out, nil
}

func (e *Engine) matchFilter(host model.DiscoveryHostResult, f model.DiscoveryFilter) (bool, error) {
	switch f.Field {
	case "ip_cidr":
		return matchIPCIDR(host.IP, f.Operator, f.Value)
	case "sys_descr":
		val := host.Mib2.SysDescr
		return matchString(val, f.Operator, f.Value)
	case "sys_name":
		val := host.Mib2.SysName
		return matchString(val, f.Operator, f.Value)
	case "sys_location":
		val := host.Mib2.SysLocation
		return matchString(val, f.Operator, f.Value)
	case "device_type":
		return matchString(host.DeviceRole, f.Operator, f.Value)
	case "interface_count":
		count := host.Mib2.IfCount
		return matchInteger(count, f.Operator, f.Value)
	default:
		return false, fmt.Errorf("unsupported filter field: %s", f.Field)
	}
}

func matchIPCIDR(ip, operator, value string) (bool, error) {
	switch operator {
	case "equals":
		return ip == value, nil
	case "in_range":
		_, ipNet, err := net.ParseCIDR(value)
		if err != nil {
			return false, fmt.Errorf("invalid CIDR %q: %w", value, err)
		}
		parsed := net.ParseIP(ip)
		if parsed == nil {
			return false, nil
		}
		return ipNet.Contains(parsed), nil
	}
	return false, fmt.Errorf("unsupported ip_cidr operator: %s", operator)
}

func matchString(fieldVal, operator, filterVal string) (bool, error) {
	switch operator {
	case "equals", "not_equals":
		match := strings.EqualFold(fieldVal, filterVal)
		if operator == "not_equals" {
			return !match, nil
		}
		return match, nil
	case "contains":
		return strings.Contains(strings.ToLower(fieldVal), strings.ToLower(filterVal)), nil
	case "starts_with":
		return strings.HasPrefix(strings.ToLower(fieldVal), strings.ToLower(filterVal)), nil
	}
	return false, fmt.Errorf("unsupported string operator: %s", operator)
}

func matchInteger(fieldVal int, operator, filterVal string) (bool, error) {
	threshold, err := strconv.Atoi(filterVal)
	if err != nil {
		return false, fmt.Errorf("invalid integer filter value %q: %w", filterVal, err)
	}
	switch operator {
	case "gt":
		return fieldVal > threshold, nil
	case "lt":
		return fieldVal < threshold, nil
	case "eq":
		return fieldVal == threshold, nil
	}
	return false, fmt.Errorf("unsupported integer operator: %s", operator)
}
