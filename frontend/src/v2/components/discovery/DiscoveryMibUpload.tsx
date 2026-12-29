/**
 * DiscoveryMibUpload — "Upload MIB" step of the discovery workflow:
 *   1. upload the vendor MIB here,  2. discover devices,  3. provision — the template picker at provisioning
 *   scores published Node View templates against the device AND the MIBs uploaded here.
 */
import React, { useRef, useState } from 'react';
import { extractApiError, parseMibFile } from '../../../api/productDefinitions.api';
import { addDiscoveryMib, loadDiscoveryMibs, removeDiscoveryMib, type DiscoveryMib } from './discoveryMibs';

const btn: React.CSSProperties = { fontSize: 12, padding: '6px 12px', borderRadius: 6, border: '1px solid var(--vf-border-default)', background: 'var(--vf-elevated)', color: 'var(--vf-text-primary)', cursor: 'pointer' };

export const DiscoveryMibUpload: React.FC = () => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [mibs, setMibs] = useState<DiscoveryMib[]>(loadDiscoveryMibs);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const upload = async (files: FileList | null | undefined) => {
    if (!files || files.length === 0) return;
    setBusy(true); setMsg(null);
    const done: string[] = [];
    const failed: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const r = await parseMibFile(file);
        setMibs(addDiscoveryMib({
          moduleName: r.moduleName, vendor: r.vendor, productLine: r.productLine, enterpriseOid: r.enterpriseOid,
          objectCount: r.statistics?.totalObjects ?? r.objects.length, uploadedAt: new Date().toISOString(), fileName: file.name,
        }));
        done.push(r.moduleName);
      } catch (e) {
        failed.push(`${file.name}: ${extractApiError(e)?.error?.message ?? 'could not be parsed'}`);
      }
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
    setMsg({ ok: failed.length === 0, text: [done.length ? `Uploaded ${done.join(', ')}.` : '', ...failed].filter(Boolean).join(' ') });
  };

  return (
    <div data-testid="discovery-mib-upload" style={{ background: 'var(--vf-surface-raised)', border: '1px solid var(--vf-border-subtle)', borderRadius: 8, padding: '12px 14px', marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--vf-text-primary)' }}>Device MIBs</div>
          <div style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>
            Upload the vendor MIB before discovering. At provisioning, the Node View template that best matches the
            device and its MIB is suggested — you can always override it.
          </div>
        </div>
        <input ref={fileRef} type="file" multiple accept=".mib,.my,.txt,.smi" style={{ display: 'none' }}
          aria-label="Upload MIB file" onChange={(e) => void upload(e.target.files)} />
        <button type="button" style={btn} disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? 'Parsing…' : '⬆ Upload MIB'}
        </button>
      </div>
      {msg && <div role="status" style={{ marginTop: 8, fontSize: 11, color: msg.ok ? '#22c55e' : '#ef4444' }}>{msg.text}</div>}
      {mibs.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {mibs.map((m) => (
            <div key={m.moduleName} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11, padding: '5px 8px', border: '1px solid var(--vf-border-subtle)', borderRadius: 6 }}>
              <strong style={{ color: 'var(--vf-text-primary)' }}>{m.moduleName}</strong>
              <span style={{ color: 'var(--vf-text-muted)' }}>{m.vendor}{m.productLine ? ` · ${m.productLine}` : ''}</span>
              <span style={{ color: 'var(--vf-text-muted)', fontFamily: 'var(--vf-font-mono)' }}>{m.enterpriseOid}</span>
              <span style={{ color: 'var(--vf-text-muted)' }}>{m.objectCount} objects</span>
              <button type="button" aria-label={`Remove ${m.moduleName}`} onClick={() => setMibs(removeDiscoveryMib(m.moduleName))}
                style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--vf-text-muted)', cursor: 'pointer', fontSize: 14 }}>×</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
