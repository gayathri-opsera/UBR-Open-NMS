/**
 * TagCategorySelect — REQ-05 tag category picker: Location (primary) first, then Device type, Network, and a custom key.
 * Shared by the New/Edit Dashboard dialog and the dashboard view's filter editor.
 */
import React from 'react';

export const TAG_KEYS = {
  location: ['city', 'circle', 'site', 'state', 'country'],
  type: ['type'],
  network: ['network'],
};
const KNOWN = [...TAG_KEYS.location, ...TAG_KEYS.type, ...TAG_KEYS.network];

export const TagCategorySelect: React.FC<{
  value: string;
  onChange: (category: string) => void;
  style?: React.CSSProperties;
}> = ({ value, onChange, style }) => {
  const isCustom = value !== '' && !KNOWN.includes(value.toLowerCase());
  return (
    <>
      <select
        aria-label="Tag category"
        value={isCustom ? '__custom' : value.toLowerCase()}
        onChange={(e) => onChange(e.target.value === '__custom' ? 'custom' : e.target.value)}
        style={style}
      >
        <option value="">Select category…</option>
        <optgroup label="Location (primary)">
          {TAG_KEYS.location.map((k) => <option key={k} value={k}>{k}</option>)}
        </optgroup>
        <optgroup label="Device type"><option value="type">type</option></optgroup>
        <optgroup label="Network"><option value="network">network</option></optgroup>
        <optgroup label="Custom"><option value="__custom">custom key…</option></optgroup>
      </select>
      {isCustom && (
        <input
          type="text" aria-label="Custom tag key" placeholder="key"
          value={value === 'custom' ? '' : value}
          onChange={(e) => onChange(e.target.value.trim() || 'custom')}
          style={{ width: 90, ...style }}
        />
      )}
    </>
  );
};
