# NMS Node View — Implementation Status Summary

**Date:** December 2, 2026  
**Audience:** Leadership / Stakeholders  
**Scope:** UBR655 / UBR660 device node view enhancements delivered in Phase 1

---

> **Phase 1 principle:** All changes delivered in this phase are **read-only** — the NMS displays device parameters correctly, in the right layout, with accurate field mappings. Features that require the NMS to **write configuration back to the device** (dropdowns that push settings, checkboxes that trigger actions, configurable polling intervals, etc.) involve deeper architectural and database changes and are planned for **Phase 2**.

---

## ✅ Delivered — General Node View (UX & Header)

- **Template identification** — The product definition template name used to discover a device is now visible in the node view header, so operators can see which configuration profile is active.
- **Firmware version format** — Firmware is now displayed as `{major}.{minor}.{patch}-{build} SNo. {serial}` (e.g. `0.0.0-1212 SNo. 2411XC813HCK`), assembled correctly from four separate SNMP OIDs rather than showing a raw value.
- **Radio count in header** — Header shows the correct number of radios for the device model: UBR655 shows Radio 1 + Radio 2 + 2.4 GHz; UBR660 (single-radio) shows Radio 1 + 2.4 GHz only; Radio 2 is suppressed for single-radio models.

---

## ✅ Delivered — Wireless

- **Quick Start tabs** — Node view now includes Quick Start navigation tabs matching the device web UI exactly: **Summary, System, Location, Radio 1, Radio 2** (model-dependent)**, 2.4 GHz Radio, Link Statistics, Site Survey**. Fields are pre-mapped where OIDs are known; placeholder labels are shown where OIDs are still to be confirmed.
- **Radio 1 & Radio 2 Properties — cleaned up** — Non-applicable fields removed to match the device UI: OFDMA, Country, Maximum SUs, Supported Bandwidths, Supported Channels, Intra Cell Blocking, Beacon Interval, and DL/UL Ratio are no longer shown.
- **Radio 1 DCS tab removed** — DCS (Dynamic Channel Selection) is not present on UBR655 Radio 1; the tab has been removed. It is retained on Radio 2 where it is applicable.
- **DDRS section** — ATPC Status field removed. Maximum EIRP retained with the correct OID (`.1.3.6.1.4.1.14125.123.1.1.1.1.1.30`).

---

## ✅ Delivered — Network

- **Side menu ordering** — Sub-items now follow the same order as the device web UI: IP Configuration → VLAN → Ethernet → DHCP / Leases. Management no longer appears as a peer of Network.
- **IP Configuration — conditional field display** — Fields shown adapt to the selected Address Type:
  - *Dynamic IPv4:* read-only IPv4 fields only.
  - *Static IPv4/IPv6:* both IPv4 and IPv6 editable fields displayed. MTU and Management VLAN ID fields added.
- **VLAN — mode-driven fields** — Fields displayed adapt to the selected VLAN Mode:
  - *Transparent:* Mode only.
  - *Access:* Mode + VLAN ID.
  - *Trunk:* Mode + Trunk options (no "Trunk VLAN ID" message shown when not applicable).
  - *Q-in-Q:* Mode + SVLAN/CVLAN fields.
- **Ethernet** — OID mapping corrected for Speed and Duplex; MTU moved from Ethernet to IP Configuration to match the device layout. LAN tabs are now generated dynamically based on the number of ports actually discovered on the device.
- **DHCP / Leases** — Manual refresh added; two additional tabs provided (Fixed Leases, Active Leases) matching the device UI. Data was not loading on initial page open — fixed.

---

## ✅ Delivered — Management

- **System > General** — NMS Server IP addresses (up to 2) added; manual refresh required on this section.
- **System > Logging** — Section headings now match the device UI (System Log, Temperature Log); manual refresh added.
- **System > Location** — Label for the first field dynamically switches between "CPE ID" and "BTS ID" based on the current radio operating mode. GPS block and compass bearing field added with correct OIDs; GPS fields reordered to match device layout.
- **Services > SSH** — Displayed as an enable/disable checkbox (was plain text).
- **Services > SNMP** — Section headings added for V1/V2C and V3; Auth Passphrase and Privacy Passphrase are now writable text fields.
- **Upgrade / Reset sub-menu** — New sub-menu added under Management with selective factory reset options (System Config, Network Config, Radio 1 Config, Radio 2 Config).

---

## ✅ Delivered — Monitor / Graphs

- **Graph coverage** — All relevant SkyPoint metrics are now graphed: Latency, Channel Utilisation, Drop Frames, Interference, CPU Usage, Memory Usage — with per-chart parameter selection (Rx, Tx, per-link series toggles).
- **Live vs historical** — Live data graph fills over a 5-minute sliding window with configurable historical ranges; live stream does not auto-start on page open to avoid unnecessary polling.
- **Data collection interval** — Graphs collect one data point per minute; each point represents the average of samples taken within that minute.
- **Average vs instantaneous** — Displayed values are averages; peak value for the period is also shown per graph.
- **Multiple Y-axis (Combined View)** — A new **"Combined View"** chart is available in every radio's Graphs section. It overlays 11 metrics from different units on up to 4 independent Y-axes simultaneously:
  - **Left axis (Mbps):** Tx Throughput, Rx Throughput
  - **Right axis (ms):** Avg Latency, Min Latency, Max Latency
  - **Left 2 axis (frames):** Drop DL, Drop UL
  - **Right 2 axis (%):** RTX %, Channel Utilisation, CPU, Memory
  - Each series can be toggled on/off independently; axis groups are labelled "Left axis" / "Right axis" in the toggle bar.

---

## 🔜 Deferred to Phase 2 — Requires Architectural / DB Changes

The following requirements are **not yet implemented**. They require backend schema changes, new write-path architecture, or device command APIs that go beyond read-only display. The device is currently accessed in **read-only mode**; enabling configuration write-back is the foundational step for Phase 2.

| Area | Requirement | Reason deferred |
|---|---|---|
| **General UX** | Side menu accordion — only one section open at a time | Frontend architectural change; current menu does not enforce single-open state |
| **Data Polling** | Configurable SNMP polling frequency per section (target: 30-second intervals) | Requires per-device polling config stored in DB and respected by the SNMP collector service |
| **Data Polling** | Configurable poll duration (how long historical data is retained per device) | Requires DB retention policy API and storage lifecycle management |
| **Data Polling** | Polling strategy choice — bulk-GET vs per-OID GET selectable per section | Collector service change |
| **Network / Management** | Dropdowns and checkboxes that push config to the device (IP mode, VLAN mode, SSH enable, etc.) | Requires SNMP SET / REST write-back path; device must be accessed in read/write mode |
| **Upgrade / Reset** | Reset bitmap with 4 checkboxes triggering selective factory reset on device | Requires device command API (write access); currently displayed as read-only placeholder |
| **Graphs** | Sample count & poll config — operators configure samples per data point and polling interval | Requires per-device config API and collector changes |
| **Graphs** | History storage — configurable retention period; storage impact estimate per device | Requires DB lifecycle policy feature |
| **Graphs** | Data lifecycle — delete all stored graph/history data when a device node is deleted | Requires cascade-delete hook in the inventory service |
| **Provisioning** | Device type combinations (model + role), role dropdown at provisioning, node view ↔ device type bidirectional sync | Major schema change (`DeviceTypeCombination` entity); see separate requirements doc *NMS – Device Type Configuration at Provisioning Requirements* |
| **Provisioning** | Status transitions with timestamps and reasons (`Discovered`, `Type assigned`, `Re-provisioning`) | Requires new status enum values and audit trail in inventory DB |
| **Provisioning** | Re-apply config + node view on device type change, with confirmation diff | Depends on device type combination entity and write-back path |

---

*Phase 1 delivered a fully corrected, accurate, read-only node view for UBR655 and UBR660 devices. Phase 2 will introduce write access, configurable polling, and the device type provisioning model.*
