import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import GraphsEditor from './GraphsEditor';
import type { UiDescriptorSection } from '../../api/uiBuilder.api';

const section = (): UiDescriptorSection => ({
  sectionId: 's1', title: 'Graphs', uiLayout: 'charts', fields: [
    { fieldId: 'f1', elementType: 'table-block', label: 'Tx Throughput', mibObject: 'tx', oid: '.1.3.6.1.4.1.14125.123.1.3.1.1.30', order: 0 },
    { fieldId: 'f2', elementType: 'table-block', label: 'Rx Throughput', mibObject: 'rx', oid: '', order: 1 },
  ],
  uiCharts: { row: '2', charts: [{ id: 'tp', title: 'Throughput', unit: 'Mbps', export: { formats: ['csv'] }, series: [{ param: 'tx', label: 'Tx' }, { param: 'rx', label: 'Rx' }] }] },
} as UiDescriptorSection);

function setup() {
  const patchSection = vi.fn(); const patchField = vi.fn(); const selectField = vi.fn();
  render(<GraphsEditor section={section()} onPatchSection={patchSection} onPatchField={patchField} onSelectField={selectField} />);
  return { patchSection, patchField, selectField };
}

describe('GraphsEditor (Custom UI Builder v2)', () => {
  it('shows every graph parameter with its OID and lets an admin edit it', () => {
    const { patchField } = setup();
    const oid = screen.getByLabelText('OID of Tx Throughput') as HTMLInputElement;
    expect(oid.value).toBe('.1.3.6.1.4.1.14125.123.1.3.1.1.30');
    fireEvent.change(oid, { target: { value: '.1.3.6.1.4.1.14125.123.1.3.1.1.99' } });
    expect(patchField).toHaveBeenCalledWith('f1', { oid: '.1.3.6.1.4.1.14125.123.1.3.1.1.99' });
    expect(screen.getByText(/No OID/)).toBeTruthy();   // Rx has none
  });
  it('renaming a parameter keeps the graph series that draw it', () => {
    const { patchField, patchSection } = setup();
    fireEvent.change(screen.getByLabelText('Parameter name of Tx Throughput'), { target: { value: 'txRate' } });
    expect(patchField).toHaveBeenCalledWith('f1', { mibObject: 'txRate' });
    const cfg = patchSection.mock.calls[0][0].uiCharts;
    expect(cfg.charts[0].series.map((s: { param: string }) => s.param)).toEqual(['txRate', 'rx']);
  });
  it('edits the graph: statistics row, export formats, a series, a new graph', () => {
    const { patchSection } = setup();
    fireEvent.change(screen.getByLabelText('Statistics row'), { target: { value: '3' } });
    expect(patchSection.mock.calls.at(-1)![0].uiCharts.row).toBe('3');
    fireEvent.click(screen.getByLabelText('Excel export of Throughput'));
    expect(patchSection.mock.calls.at(-1)![0].uiCharts.charts[0].export).toEqual({ formats: ['csv', 'xlsx'] });
    fireEvent.click(screen.getByLabelText('CSV export of Throughput'));
    expect(patchSection.mock.calls.at(-1)![0].uiCharts.charts[0].export).toBeUndefined();   // none left = no buttons
    fireEvent.click(screen.getByText('+ Series'));
    expect(patchSection.mock.calls.at(-1)![0].uiCharts.charts[0].series.length).toBe(3);
    fireEvent.click(screen.getByText('+ Graph'));
    const added = patchSection.mock.calls.at(-1)![0].uiCharts.charts[1];
    expect(added.id).toBe('graph-2');
    expect(added.export).toEqual({ formats: ['csv', 'xlsx'] });
  });
  it('adds a parameter with an empty OID to bind', () => {
    const { patchSection } = setup();
    fireEvent.click(screen.getByText('+ Parameter'));
    const fields = patchSection.mock.calls[0][0].fields;
    expect(fields.length).toBe(3);
    expect(fields[2]).toMatchObject({ elementType: 'table-block', widget: 'Data table', oid: '' });
  });
});

describe('GraphsEditor — multi Y-axis', () => {
  it('shows the Multi Y-axis toggle, and per-series Axis / unit once it is on', () => {
    const patchSection = vi.fn();
    const sec = section(); sec.uiCharts!.charts[0].multiAxis = true;
    sec.uiCharts!.charts[0].series[0] = { param: 'tx', label: 'Tx', unit: 'Mbps', axis: 'left' };
    render(<GraphsEditor section={sec} onPatchSection={patchSection} onPatchField={vi.fn()} onSelectField={vi.fn()} />);
    const axis = screen.getByLabelText('Axis of Tx in Throughput') as HTMLSelectElement;
    expect(Array.from(axis.options).map((o) => o.value)).toEqual(['left', 'right', 'left2', 'right2']);
    fireEvent.change(axis, { target: { value: 'right2' } });
    expect(patchSection.mock.calls.at(-1)![0].uiCharts.charts[0].series[0].axis).toBe('right2');
    fireEvent.click(screen.getByLabelText('Multi Y-axis of Throughput'));
    expect(patchSection.mock.calls.at(-1)![0].uiCharts.charts[0].multiAxis).toBeUndefined();   // switched off
  });
  it('a chart without multiAxis has no Axis dropdown but can switch it on', () => {
    const patchSection = vi.fn();
    render(<GraphsEditor section={section()} onPatchSection={patchSection} onPatchField={vi.fn()} onSelectField={vi.fn()} />);
    expect(screen.queryByLabelText('Axis of Tx in Throughput')).toBeNull();
    fireEvent.click(screen.getByLabelText('Multi Y-axis of Throughput'));
    const c = patchSection.mock.calls.at(-1)![0].uiCharts.charts[0];
    expect(c.multiAxis).toBe(true);
    expect(c.series.every((x: { axis?: string }) => x.axis === 'left')).toBe(true);
  });
});
