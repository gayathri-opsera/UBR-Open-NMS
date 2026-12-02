import React, { useState } from 'react';

/** Text that turns into an input on double-click when editing is enabled. */
export const Ed: React.FC<{
  value: string; onCommit?: (v: string) => void; placeholder?: string; multiline?: boolean;
  className?: string; children?: React.ReactNode;
}> = ({ value, onCommit, placeholder, multiline, className, children }) => {
  const [on, setOn] = useState(false);
  const [txt, setTxt] = useState(value);
  if (!onCommit) return <>{children ?? value}</>;
  const done = (commit: boolean) => { setOn(false); if (commit && txt !== value) onCommit(txt); };
  if (on) {
    const common = {
      className: 'dv-ed-input', value: txt, autoFocus: true,
      onClick: (e: React.SyntheticEvent) => e.stopPropagation(),
      onDoubleClick: (e: React.SyntheticEvent) => e.stopPropagation(),
      onBlur: () => done(true),
    };
    return multiline
      ? <textarea {...common} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) done(true); }} />
      : <input {...common} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} />;
  }
  const shown = children ?? value;            // a bound / computed value passed as children wins over the empty typed text
  const empty = !shown;
  return (
    <span className={`dv-ed ${empty ? 'dv-ed-empty' : ''} ${className ?? ''}`} title="Double-click to edit"
      onDoubleClick={(e) => { e.stopPropagation(); setTxt(value); setOn(true); }}>
      {empty ? (placeholder ?? 'edit') : shown}
    </span>
  );
};
