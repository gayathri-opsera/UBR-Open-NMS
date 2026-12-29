/**
 * DeviceTagEditor — REQ-04 tag editing for one device.
 *   • tags are key:value pairs in four categories: Location (required, at least one), Device type, Network, Custom
 *   • GPS-derived location suggestions can be accepted, edited into the form, or ignored
 *   • saving calls PUT /devices/:id/tags; the server recomputes taggingIncomplete
 */
import React, { useEffect, useState } from 'react';
import { fetchDevice, fetchTagSuggestions, updateDeviceTags } from '../../../api/devices.api';
import type { Device, DeviceTag } from '../../../api/devices.types';
import { Button } from '../common/Button';

export const LOCATION_KEYS = ['city', 'circle', 'site', 'state', 'country'] as const;
const CATEGORIES: Array<{ label: string; keys: readonly string[]; custom?: boolean }> = [
  { label: 'Location (primary)', keys: LOCATION_KEYS },
  { label: 'Device type', keys: ['type'] },
  { label: 'Network', keys: ['network'] },
  { label: 'Custom', keys: [], custom: true },
];

export const isLocationTag = (t: DeviceTag) => (LOCATION_KEYS as readonly string[]).includes(t.key);
const same = (a: DeviceTag, b: DeviceTag) => a.key === b.key && a.value.toLowerCase() === b.value.toLowerCase();

const field: React.CSSProperties = { background: 'var(--vf-input-bg)', border: '1px solid var(--vf-border-default)', borderRadius: 'var(--vf-radius-md)', color: 'var(--vf-text-primary)', fontSize: 12, padding: '6px 8px' };

export interface DeviceTagEditorProps {
  /** `tags` undefined = unknown: the editor loads the device's current tags first so saving never drops any. */
  device: Pick<Device, 'id'> & { tags?: Device['tags'] };
  /** Called with the saved device (server state). */
  onSaved?: (d: Device) => void;
  /** Load and offer GPS-derived suggestions (default true). */
  suggest?: boolean;
}

export const DeviceTagEditor: React.FC<DeviceTagEditorProps> = ({ device, onSaved, suggest = true }) => {
  const [tags, setTags] = useState<DeviceTag[]>(() => (device.tags ?? []).filter((t) => t && typeof t === 'object'));
  const [catIdx, setCatIdx] = useState(0);
  const [key, setKey] = useState<string>(LOCATION_KEYS[0]);
  const [customKey, setCustomKey] = useState('');
  const [value, setValue] = useState('');
  const [suggestions, setSuggestions] = useState<DeviceTag[]>([]);
  const [suggestNote, setSuggestNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { setTags((device.tags ?? []).filter((t) => t && typeof t === 'object')); }, [device.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (device.tags !== undefined || !device.id) return;
    let live = true;
    fetchDevice(device.id).then((d) => { if (live) setTags((d.tags ?? []).filter((t) => t && typeof t === 'object')); }).catch(() => { /* start empty */ });
    return () => { live = false; };
  }, [device.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!suggest || !device.id) return;
    let live = true;
    fetchTagSuggestions(device.id)
      .then((r) => {
        if (!live) return;
        setSuggestions(r.suggestions);
        setSuggestNote(!r.hasGps ? 'No GPS coordinates on this device, so no location tags can be suggested.'
          : !r.enabled ? 'GPS tag suggestions are switched off on the server (GPS_GEOCODING_ENABLED).'
          : r.suggestions.length === 0 ? 'No location could be derived from this device’s coordinates.' : '');
      })
      .catch(() => { if (live) setSuggestNote(''); });
    return () => { live = false; };
  }, [device.id, suggest]);

  const cat = CATEGORIES[catIdx];
  const effectiveKey = (cat.custom ? customKey : key).trim().toLowerCase();
  const hasLocation = tags.some(isLocationTag);
  const pending = suggestions.filter((s) => !tags.some((t) => same(t, s)));

  const add = (t: DeviceTag) => setTags((cur) => (cur.some((x) => same(x, t)) ? cur : [...cur, t]));
  const addTyped = () => {
    if (!effectiveKey || !value.trim()) return;
    add({ key: effectiveKey, value: value.trim() });
    setValue('');
  };

  const save = async (next: DeviceTag[] = tags) => {
    setBusy(true); setMsg(null);
    try {
      const saved = await updateDeviceTags(device.id, next);
      setTags((saved.tags ?? next).filter((t) => t && typeof t === 'object'));
      setMsg({ ok: true, text: saved.taggingIncomplete ? 'Saved — still no location tag.' : 'Saved.' });
      onSaved?.(saved);
    } catch {
      setMsg({ ok: false, text: 'Could not save tags.' });
    } finally { setBusy(false); }
  };

  return (
    <div data-testid="device-tag-editor" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {tags.length === 0 && <span style={{ fontSize: 12, color: 'var(--vf-text-muted)' }}>No tags yet.</span>}
        {tags.map((t) => (
          <span key={`${t.key}:${t.value}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '3px 8px', borderRadius: 999, border: `1px solid ${isLocationTag(t) ? 'rgba(34,197,94,0.5)' : 'var(--vf-border-default)'}`, color: 'var(--vf-text-primary)' }}>
            {t.key}:{t.value}
            <button type="button" aria-label={`Remove ${t.key}:${t.value}`} onClick={() => setTags((c) => c.filter((x) => !same(x, t)))}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--vf-text-muted)', padding: 0 }}>×</button>
          </span>
        ))}
      </div>

      {!hasLocation && (
        <div style={{ fontSize: 11, color: '#f59e0b' }}>⚠ At least one location tag (city, circle, site, state or country) is required.</div>
      )}

      {(pending.length > 0 || suggestNote) && (
        <div data-testid="tag-suggestions" style={{ border: '1px dashed var(--vf-border-default)', borderRadius: 8, padding: '8px 10px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--vf-text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Suggested from GPS</div>
          {pending.length > 0 ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {pending.map((s) => (
                  <span key={`${s.key}:${s.value}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '3px 8px', borderRadius: 999, background: 'rgba(99,102,241,0.1)', color: 'var(--vf-text-primary)' }}>
                    {s.key}:{s.value}
                    <button type="button" title="Accept" aria-label={`Accept ${s.key}:${s.value}`} onClick={() => add(s)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#22c55e' }}>✓</button>
                    <button type="button" title="Edit" aria-label={`Edit ${s.key}:${s.value}`} onClick={() => { const i = CATEGORIES.findIndex((c) => c.keys.includes(s.key)); setCatIdx(i < 0 ? 3 : i); if (i < 0) setCustomKey(s.key); else setKey(s.key); setValue(s.value); setSuggestions((c) => c.filter((x) => !same(x, s))); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--vf-text-muted)' }}>✎</button>
                    <button type="button" title="Ignore" aria-label={`Ignore ${s.key}:${s.value}`} onClick={() => setSuggestions((c) => c.filter((x) => !same(x, s)))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--vf-text-muted)' }}>×</button>
                  </span>
                ))}
              </div>
              <Button size="sm" variant="secondary" onClick={() => pending.forEach(add)}>Accept all</Button>
            </>
          ) : <div style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>{suggestNote}</div>}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <select aria-label="Tag category" value={catIdx} onChange={(e) => { const i = Number(e.target.value); setCatIdx(i); if (CATEGORIES[i].keys[0]) setKey(CATEGORIES[i].keys[0]); }} style={field}>
          {CATEGORIES.map((c, i) => <option key={c.label} value={i}>{c.label}</option>)}
        </select>
        {cat.custom
          ? <input aria-label="Tag key" placeholder="key (e.g. customer)" value={customKey} onChange={(e) => setCustomKey(e.target.value)} style={{ ...field, width: 130 }} />
          : cat.keys.length > 1
            ? <select aria-label="Tag key" value={key} onChange={(e) => setKey(e.target.value)} style={field}>{cat.keys.map((k) => <option key={k} value={k}>{k}</option>)}</select>
            : <span style={{ fontSize: 12, color: 'var(--vf-text-secondary)' }}>{cat.keys[0]}</span>}
        <input aria-label="Tag value" placeholder="value (e.g. Mumbai)" value={value} onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } }} style={{ ...field, width: 170 }} />
        <Button size="sm" variant="secondary" onClick={addTyped} disabled={!effectiveKey || !value.trim()}>Add</Button>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save tags'}</Button>
        {msg && <span role="status" style={{ fontSize: 12, color: msg.ok ? '#22c55e' : '#ef4444' }}>{msg.text}</span>}
      </div>
    </div>
  );
};

export default DeviceTagEditor;
