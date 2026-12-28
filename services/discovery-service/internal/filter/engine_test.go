package filter_test

import (
	"testing"

	"github.com/airtel-ubrnms/discovery-service/internal/filter"
	"github.com/airtel-ubrnms/discovery-service/internal/model"
)

func makeHost(ip, sysDescr, sysName string, ifCount int) model.DiscoveryHostResult {
	return model.DiscoveryHostResult{
		IP: ip,
		Mib2: model.Mib2Data{
			SysDescr: sysDescr,
			SysName:  sysName,
			IfCount:  ifCount,
		},
	}
}

func TestEngine_NoFilters_ReturnsAll(t *testing.T) {
	eng := filter.NewEngine(filter.FilterCatalogue{})
	hosts := []model.DiscoveryHostResult{makeHost("10.0.0.1", "Cisco", "R1", 4)}
	result, err := eng.Apply(hosts, nil)
	if err != nil || len(result) != 1 {
		t.Errorf("expected 1 host, got %d, err=%v", len(result), err)
	}
}

func TestEngine_IpCIDR_FiltersCorrectly(t *testing.T) {
	eng := filter.NewEngine(filter.FilterCatalogue{})
	hosts := []model.DiscoveryHostResult{
		makeHost("192.168.1.10", "Cisco", "R1", 2),
		makeHost("10.0.0.5", "Juniper", "R2", 3),
	}
	filters := []model.DiscoveryFilter{{Field: "ip_cidr", Operator: "in_range", Value: "192.168.1.0/24"}}
	result, err := eng.Apply(hosts, filters)
	if err != nil || len(result) != 1 || result[0].IP != "192.168.1.10" {
		t.Errorf("expected 1 host in CIDR, got %d, err=%v", len(result), err)
	}
}

func TestEngine_SysDescr_ContainsFilter(t *testing.T) {
	eng := filter.NewEngine(filter.FilterCatalogue{})
	hosts := []model.DiscoveryHostResult{
		makeHost("10.0.0.1", "Cisco IOS 15.2", "R1", 2),
		makeHost("10.0.0.2", "Juniper JunOS", "R2", 2),
	}
	filters := []model.DiscoveryFilter{{Field: "sys_descr", Operator: "contains", Value: "cisco"}}
	result, err := eng.Apply(hosts, filters)
	if err != nil || len(result) != 1 {
		t.Errorf("expected 1 Cisco host, got %d", len(result))
	}
}

func TestEngine_InterfaceCount_GtFilter(t *testing.T) {
	eng := filter.NewEngine(filter.FilterCatalogue{})
	hosts := []model.DiscoveryHostResult{
		makeHost("10.0.0.1", "Cisco", "R1", 10),
		makeHost("10.0.0.2", "Cisco", "R2", 2),
	}
	filters := []model.DiscoveryFilter{{Field: "interface_count", Operator: "gt", Value: "5"}}
	result, err := eng.Apply(hosts, filters)
	if err != nil || len(result) != 1 || result[0].IP != "10.0.0.1" {
		t.Errorf("expected only R1 (10 ifaces > 5), got %d", len(result))
	}
}

func TestEngine_AndChaining_BothMustPass(t *testing.T) {
	eng := filter.NewEngine(filter.FilterCatalogue{})
	hosts := []model.DiscoveryHostResult{
		makeHost("192.168.1.1", "Cisco IOS", "R1", 10),
		makeHost("192.168.1.2", "Juniper", "R2", 10),
		makeHost("10.0.0.3", "Cisco IOS", "R3", 10),
	}
	// AND: must be in 192.168.1.0/24 AND contain 'cisco'
	filters := []model.DiscoveryFilter{
		{Field: "ip_cidr", Operator: "in_range", Value: "192.168.1.0/24"},
		{Field: "sys_descr", Operator: "contains", Value: "cisco"},
	}
	result, err := eng.Apply(hosts, filters)
	if err != nil || len(result) != 1 || result[0].IP != "192.168.1.1" {
		t.Errorf("expected only R1 to pass both filters, got %d", len(result))
	}
}

func TestEngine_InvalidCIDR_ReturnsError(t *testing.T) {
	eng := filter.NewEngine(filter.FilterCatalogue{})
	hosts := []model.DiscoveryHostResult{makeHost("10.0.0.1", "", "", 0)}
	filters := []model.DiscoveryFilter{{Field: "ip_cidr", Operator: "in_range", Value: "not-a-cidr"}}
	_, err := eng.Apply(hosts, filters)
	if err == nil {
		t.Error("expected error for invalid CIDR, got nil")
	}
}
