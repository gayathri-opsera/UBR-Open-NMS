import type { DiscoveryResult, DiscoveryFilter } from '../../../api/discovery.api';

/** Active column filters for discovery results (WO-029). */
export interface DiscoveryResultFilters {
  icmpStatus: string[];
  snmpStatus: string[];
  vendor: string[];
  deviceType: string[];
  globalSearch: string;
}

export const EMPTY_FILTERS: DiscoveryResultFilters = {
  icmpStatus: [],
  snmpStatus: [],
  vendor: [],
  deviceType: [],
  globalSearch: '',
};

function includesIgnoreCase(haystack: string | undefined, needle: string): boolean {
  if (!needle) return true;
  return (haystack ?? '').toLowerCase().includes(needle.toLowerCase());
}

/**
 * Client-side AND filter over discovery results.
 * Empty filter arrays mean "no restriction" for that dimension.
 */
export function filterDiscoveryResults(
  results: DiscoveryResult[],
  filters: DiscoveryResultFilters,
): DiscoveryResult[] {
  return results.filter((row) => {
    if (filters.icmpStatus.length > 0 && !filters.icmpStatus.includes(row.icmpStatus)) {
      return false;
    }
    if (filters.snmpStatus.length > 0 && !filters.snmpStatus.includes(row.snmpStatus)) {
      return false;
    }
    if (filters.vendor.length > 0 && !filters.vendor.includes(row.vendor ?? '')) {
      return false;
    }
    if (filters.deviceType.length > 0 && !filters.deviceType.includes(row.genericDeviceType ?? '')) {
      return false;
    }
    if (filters.globalSearch.trim()) {
      const q = filters.globalSearch.trim();
      const searchable = [
        row.ip,
        row.vendor,
        row.model,
        row.genericDeviceType,
        row.sysObjectID,
        row.sysDescr,
        row.sysName,
        row.sysContact,
        row.sysLocation,
        row.classificationStatus,
        row.deferReason,
      ];
      if (!searchable.some((v) => includesIgnoreCase(v, q))) {
        return false;
      }
    }
    return true;
  });
}

/** Collect unique non-empty string values for a result field. */
export function uniqueFilterOptions(
  results: DiscoveryResult[],
  pick: (r: DiscoveryResult) => string | undefined,
): string[] {
  const seen = new Set<string>();
  for (const r of results) {
    const v = pick(r)?.trim();
    if (v) seen.add(v);
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

// ── WO-059: Filter preset persistence ────────────────────────────────────────

const FILTER_PRESETS_KEY = 'nms:discovery:filter-presets';

/** A saved set of DiscoveryFilter rows with a user-visible name. */
export interface FilterPreset {
  id: string;
  name: string;
  description: string;
  filters: DiscoveryFilter[];
  createdAt: string;
}

/** Save a filter preset to localStorage. */
export function saveFilterPreset(preset: Omit<FilterPreset, 'id' | 'createdAt'>): FilterPreset {
  const existing = loadFilterPresets();
  const created: FilterPreset = {
    ...preset,
    id: `preset-${Date.now()}`,
    createdAt: new Date().toISOString(),
  };
  const updated = [...existing.filter((p) => p.name !== preset.name), created];
  try { localStorage.setItem(FILTER_PRESETS_KEY, JSON.stringify(updated)); } catch { /* storage full */ }
  return created;
}

/** Load all saved filter presets from localStorage. */
export function loadFilterPresets(): FilterPreset[] {
  try {
    const raw = localStorage.getItem(FILTER_PRESETS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as FilterPreset[];
  } catch {
    return [];
  }
}

/** Delete a filter preset by id. */
export function deleteFilterPreset(id: string): void {
  const updated = loadFilterPresets().filter((p) => p.id !== id);
  try { localStorage.setItem(FILTER_PRESETS_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
}

/** Returns the DiscoveryFilter[] from a preset, ready to pass to a form. */
export function applyPresetToForm(preset: FilterPreset): DiscoveryFilter[] {
  return [...preset.filters];
}
