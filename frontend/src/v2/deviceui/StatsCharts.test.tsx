import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { cloneElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { liveTickLabel, liveTicks } from './statsChartsModel';
vi.mock('recharts', async (orig) => {
  const m = await orig<typeof import('recharts')>();
  return { ...m, ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 700, height: 220 } as object) };
});
import StatsCharts, { LIVE_WINDOW_MS, liveDomain, trimLive } from './StatsCharts';
import type { UiChartsConfig } from '../../api/uiBuilder.api';

const CONFIG: UiChartsConfig = { row: '2', charts: [
  { id: 'tp', title: 'Throughput', unit: 'Mbps', export: { formats: ['csv', 'xlsx'] }, series: [{ param: 'tx', label: 'Tx' }, { param: 'rx', label: 'Rx' }] },
  { id: 'rtx', title: 'RTX', unit: '%', export: { formats: ['csv'] }, series: [{ param: 'rtx', label: 'RTX %' }] },
] };
const EMPTY = { from: 0, to: 1, bucketSeconds: 300, source: 'raw' as const, samples: 0, series: [] };

describe('Monitor > Graphs', () => {
  it('draws a card per chart, each with the SkyPoint ranges plus Custom', async () => {
    const fetcher = vi.fn().mockResolvedValue(EMPTY);
    render(<StatsCharts config={CONFIG} group="g1" fetcher={fetcher} />);
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Throughput (Mbps)', 'RTX (%)']);
    const group = screen.getByRole('group', { name: 'Throughput range' });
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['1 Hour', '1 Day', '1 Week', '1 Month', '3 Months', '6 Months', 'Custom']);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
  });
  it('asks for one day first, only the parameters of that chart', async () => {
    const fetcher = vi.fn().mockResolvedValue(EMPTY);
    render(<StatsCharts config={CONFIG} group="g1" fetcher={fetcher} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(fetcher).toHaveBeenCalledWith({ group: 'g1', range: '1d', params: ['tx', 'rx'] });
    expect(fetcher).toHaveBeenCalledWith({ group: 'g1', range: '1d', params: ['rtx'] });
  });
  it('a chart changes its own range and nobody else’s (6 months reads the hourly history)', async () => {
    const fetcher = vi.fn().mockResolvedValue(EMPTY);
    render(<StatsCharts config={CONFIG} group="g1" fetcher={fetcher} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    fetcher.mockClear();
    await act(async () => { fireEvent.click(screen.getByRole('group', { name: 'Throughput range' }).querySelectorAll('button')[5]); });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(fetcher).toHaveBeenCalledWith({ group: 'g1', range: '6m', params: ['tx', 'rx'] });
    expect(screen.getByRole('group', { name: 'Throughput range' }).querySelector('.on')?.textContent).toBe('6 Months');
    expect(screen.getByRole('group', { name: 'RTX range' }).querySelector('.on')?.textContent).toBe('1 Day');
  });
  it('Custom asks for the dates chosen', async () => {
    const fetcher = vi.fn().mockResolvedValue(EMPTY);
    render(<StatsCharts config={CONFIG} group="g1" fetcher={fetcher} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    fetcher.mockClear();
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Custom' })[0]); });
    const from = screen.getByLabelText(/From/) as HTMLInputElement;
    await act(async () => { fireEvent.change(from, { target: { value: '2026-06-01T08:00' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Apply')); });
    const last = fetcher.mock.calls[fetcher.mock.calls.length - 1][0];
    expect(last.group).toBe('g1');
    expect(last.from).toBe(new Date('2026-06-01T08:00').toISOString());
    expect(last.range).toBeUndefined();
  });
  it('says there is no history yet instead of drawing an empty frame', async () => {
    render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} />);
    expect((await screen.findAllByText(/No history for this period yet/)).length).toBe(2);
  });
  it('a chart with several parameters lets you pick which are drawn (one or several, all by default)', async () => {
    render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} />);
    const group = await screen.findByRole('group', { name: 'Throughput parameters' });
    const [tx, rx] = Array.from(group.querySelectorAll('input')) as HTMLInputElement[];
    expect(tx.checked && rx.checked).toBe(true);
    expect(screen.queryByRole('group', { name: 'RTX parameters' })).toBeNull();   // a single-parameter chart has nothing to pick
    fireEvent.click(tx);
    expect(tx.checked).toBe(false);
    expect(rx.checked).toBe(true);
    fireEvent.click(rx);
    expect(screen.getByText(/Select at least one parameter/)).toBeTruthy();
    fireEvent.click(tx);
    expect(screen.queryByText(/Select at least one parameter/)).toBeNull();
  });
  it('a failed read says so', async () => {
    render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockRejectedValue(new Error('x'))} />);
    expect((await screen.findAllByText(/could not be loaded/)).length).toBe(2);
  });
  it('without a device (builder preview) it shows a preview note, not a request', () => {
    render(<StatsCharts config={CONFIG} group="g1" />);
    expect(screen.getAllByText(/Chart preview/).length).toBe(2);
  });

  describe('live stream', () => {
    const sample = (ts: number) => ({ ts, values: { 'tx~2': 1, 'rx~2': 2, 'rtx~2': 3 } });
    it('is not live by default; choosing Live in the universal selector starts it and follows the frequency', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let t = Date.now();
      const live = vi.fn().mockImplementation(async () => sample((t += 5000)));
      render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} liveFetcher={live} />);
      expect(screen.getByRole('group', { name: 'Throughput range' }).querySelector('.on')?.textContent).toBe('1 Day');
      expect((screen.getByLabelText('Universal live frequency') as HTMLSelectElement).value).toBe('');
      expect(screen.queryByLabelText('Throughput frequency')).toBeNull();   // one universal selector only
      expect(live).not.toHaveBeenCalled();
      await act(async () => { fireEvent.change(screen.getByLabelText('Universal live frequency'), { target: { value: 'live-5' } }); });
      await waitFor(() => expect(live).toHaveBeenCalledWith('2'));
      await act(async () => { fireEvent.change(screen.getByLabelText('Universal live frequency'), { target: { value: 'live-10' } }); });
      expect((screen.getByLabelText('Universal live frequency') as HTMLSelectElement).value).toBe('live-10');
      vi.useRealTimers();
    });
    it('picking a history range stops the live reading for that chart', async () => {
      render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} liveFetcher={vi.fn().mockResolvedValue(null)} />);
      await act(async () => { fireEvent.change(screen.getByLabelText('Universal live frequency'), { target: { value: 'live-5' } }); });
      await act(async () => { fireEvent.click(screen.getByRole('group', { name: 'Throughput range' }).querySelectorAll('button')[2]); });
      expect(screen.getByRole('group', { name: 'Throughput range' }).querySelector('.on')?.textContent).toBe('1 Day');
      expect(screen.getByRole('group', { name: 'RTX range' }).querySelector('.on')?.textContent).toBe('Live');
    });
    it('the universal selector offers Live 5 s / 10 s and every history range, and sets every graph', async () => {
      const fetcher = vi.fn().mockResolvedValue(EMPTY);
      render(<StatsCharts config={CONFIG} group="g1" fetcher={fetcher} liveFetcher={vi.fn().mockResolvedValue(null)} />);
      const sel = screen.getByLabelText('Universal live frequency') as HTMLSelectElement;
      expect([...sel.options].map((o) => o.textContent)).toEqual(['Not selected', 'Live · 3 s', 'Live · 5 s', 'Live · 10 s', '1 Hour', '1 Day', '1 Week', '1 Month', '3 Months', '6 Months']);
      await act(async () => { fireEvent.change(sel, { target: { value: '1w' } }); });
      await waitFor(() => expect(fetcher).toHaveBeenCalledWith({ group: 'g1', range: '1w', params: ['tx', 'rx'] }));
      expect(fetcher).toHaveBeenCalledWith({ group: 'g1', range: '1w', params: ['rtx'] });
      expect(screen.getByRole('group', { name: 'RTX range' }).querySelector('.on')?.textContent).toBe('1 Week');
      await act(async () => { fireEvent.change(sel, { target: { value: 'live-5' } }); });
      expect(screen.getByRole('group', { name: 'RTX range' }).querySelector('.on')?.textContent).toBe('Live');
    })
    it('a graph switched to Live after a history range keeps polling, at the last live frequency, and draws on its own live axis', async () => {
      const calls: number[] = [];
      let t = Date.now();
      const live = vi.fn().mockImplementation(async () => { calls.push(Date.now()); return { ts: (t += 10000), values: { 'tx~2': 1, 'rx~2': 2 } }; });
      render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} liveFetcher={live} />);
      const sel = screen.getByLabelText('Universal live frequency') as HTMLSelectElement;
      await act(async () => { fireEvent.change(sel, { target: { value: 'live-10' } }); });
      await act(async () => { fireEvent.change(sel, { target: { value: '1h' } }); });
      live.mockClear();
      await act(async () => { fireEvent.click(screen.getByRole('group', { name: 'Throughput range' }).querySelectorAll('button')[0]); });
      expect(screen.getByRole('group', { name: 'Throughput range' }).querySelector('.on')?.textContent).toBe('Live');
      expect(screen.getByRole('group', { name: 'RTX range' }).querySelector('.on')?.textContent).toBe('1 Hour');
      await waitFor(() => expect(live).toHaveBeenCalledWith('2'));
      expect(await screen.findByText(/Live · a reading every 10 s/)).toBeTruthy();
    });
  });
});

import { smooth } from './StatsCharts';
describe('live smoothing', () => {
  it('plots each point as the average of itself and the two readings before it', () => {
    expect(smooth([[1, 0], [2, 6], [3, 3], [4, 9]])).toEqual([[1, 0], [2, 3], [3, 3], [4, 6]]);
  });
});

describe('live window', () => {
  it('starts at the first reading (left edge), fills to the right over 5 minutes, then slides left', () => {
    expect(liveDomain(1_000, 1_000)).toEqual([1_000, 1_000 + LIVE_WINDOW_MS]);
    expect(liveDomain(1_000, 1_000 + 120_000)).toEqual([1_000, 1_000 + LIVE_WINDOW_MS]);
    const latest = 1_000 + LIVE_WINDOW_MS + 30_000;
    expect(liveDomain(1_000, latest)).toEqual([latest - LIVE_WINDOW_MS, latest]);
  });
  it('keeps only the last 5 minutes of readings', () => {
    const now = 10 * LIVE_WINDOW_MS;
    expect(trimLive([[now - LIVE_WINDOW_MS - 1, 1], [now - LIVE_WINDOW_MS, 2], [now, 3]], now)).toEqual([[now - LIVE_WINDOW_MS, 2], [now, 3]]);
  });
  it('a graph taken off Live and back starts from an empty graph', async () => {
    let t = 1_000_000;
    const live = vi.fn().mockImplementation(async () => ({ ts: (t += 5000), values: { 'tx~2': 1, 'rx~2': 2 } }));
    render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} liveFetcher={live} />);
    const sel = screen.getByLabelText('Universal live frequency') as HTMLSelectElement;
    await act(async () => { fireEvent.change(sel, { target: { value: 'live-5' } }); });
    await waitFor(() => expect(document.querySelector('[data-chart="tp"] .dv-chart-foot')).not.toBeNull());
    await act(async () => { fireEvent.click(document.querySelector('[data-chart="tp"] button[aria-pressed="false"]:not(:first-child)') as HTMLElement); });
    await act(async () => { fireEvent.click(document.querySelector('[data-chart="tp"] .dv-chart-ranges button') as HTMLElement); });   // Live again
    expect(document.querySelector('[data-chart="tp"] .dv-chart-foot')).toBeNull();
    expect(screen.getAllByText(/Waiting for the first readings/).length).toBeGreaterThan(0);
  });
});

describe('live axis', () => {
  it('labels seconds like SkyPoint (h:mm:ss am/pm) with a tick every 15 s', () => {
    expect(liveTickLabel(new Date(2026, 11, 2, 5, 49, 13).getTime())).toBe('5:49:13 am');
    expect(liveTickLabel(new Date(2026, 11, 2, 0, 5, 0).getTime())).toBe('12:05:00 am');
    expect(liveTickLabel(new Date(2026, 11, 2, 17, 0, 9).getTime())).toBe('5:00:09 pm');
    expect(liveTicks(1_000, 61_000)).toEqual([15_000, 30_000, 45_000, 60_000]);
  });
});

describe('averages', () => {
  it('shows the average and peak of each drawn parameter and says how a point is averaged', async () => {
    const data = { from: 0, to: 600_000, bucketSeconds: 300, source: 'raw' as const, samples: 10, series: [
      { param: 'tx', instance: '2', points: [[0, 2], [300_000, 4]] as [number, number][] }, { param: 'rx', instance: '2', points: [[0, 1], [300_000, 1]] as [number, number][] }] };
    render(<StatsCharts config={{ row: '2', charts: [CONFIG.charts[0]] }} group="g1" fetcher={vi.fn().mockResolvedValue(data)} />);
    const bar = await screen.findByLabelText('Averages');
    expect(bar.textContent).toContain('Tx avg 3.00 Mbps · peak 4.00');
    expect(bar.textContent).toContain('Rx avg 1.00 Mbps · peak 1.00');
    expect(screen.getByText(/Collected every minute · each point is the average of the 1-minute samples in 5 min/)).toBeTruthy();
  });
});

describe('export of one graph', () => {
  it('each graph the template gives an export has its own buttons (only the formats it lists) that ask only for that graph’s parameters over its own range', async () => {
    const fetcher = vi.fn().mockResolvedValue(EMPTY);
    render(<StatsCharts config={CONFIG} group="g1" fetcher={fetcher} />);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    fetcher.mockClear();
    const rtx = screen.getByRole('group', { name: 'RTX export' });
    expect(rtx.querySelectorAll('button').length).toBe(1);   // the template lists only CSV for RTX
    await act(async () => { fireEvent.click(rtx.querySelector('button')!); });          // CSV of the RTX graph
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(fetcher.mock.calls[0][0]).toEqual({ group: 'g1', range: '1d', params: ['rtx'], full: true });
    expect(await screen.findByText(/No stored data in this period/)).toBeTruthy();
    fetcher.mockClear();
    const tp = screen.getByRole('group', { name: 'Throughput export' });
    await act(async () => { fireEvent.click(tp.querySelector('button')!); });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(fetcher.mock.calls[0][0].params).toEqual(['tx', 'rx']);
  });
  it('a graph on Live cannot be exported', async () => {
    render(<StatsCharts config={CONFIG} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} liveFetcher={vi.fn().mockResolvedValue(null)} />);
    await act(async () => { fireEvent.change(screen.getByLabelText('Universal live frequency'), { target: { value: 'live-5' } }); });
    const buttons = screen.getByRole('group', { name: 'Throughput export' }).querySelectorAll('button');
    expect(Array.from(buttons).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });
});

describe('export is a template setting', () => {
  it('a graph without `export` in the template has no export buttons, and there is no export-all bar', () => {
    render(<StatsCharts config={{ row: '2', charts: [{ id: 'x', title: 'Plain', series: [{ param: 'a', label: 'A' }, { param: 'b', label: 'B' }] }] }} group="g1" fetcher={vi.fn().mockResolvedValue(EMPTY)} />);
    expect(screen.queryByRole('group', { name: 'Plain export' })).toBeNull();
    expect(screen.queryByLabelText('Export format')).toBeNull();
  });
});

describe('designer: labels are editable in place', () => {
  it('double-click edits a graph title and a line legend and reports the change', async () => {
    const onEdit = vi.fn();
    render(<StatsCharts config={CONFIG} group="g1" onEditChart={onEdit} />);
    fireEvent.doubleClick(screen.getByText('Throughput'));
    const title = document.querySelector('input.dv-ed-input') as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Data rate' } });
    fireEvent.keyDown(title, { key: 'Enter' });
    expect(onEdit).toHaveBeenCalledWith('tp', { title: 'Data rate' });
    fireEvent.doubleClick(screen.getByText('Tx'));
    const leg = document.querySelector('input.dv-ed-input') as HTMLInputElement;
    fireEvent.change(leg, { target: { value: 'Download' } });
    fireEvent.keyDown(leg, { key: 'Enter' });
    expect(onEdit).toHaveBeenLastCalledWith('tp', { series: [{ param: 'tx', label: 'Download' }, { param: 'rx', label: 'Rx' }] });
  });
  it('a single-line graph also shows its legend in the designer (to edit it)', () => {
    render(<StatsCharts config={CONFIG} group="g1" onEditChart={vi.fn()} />);
    expect(screen.getByText('RTX %')).toBeTruthy();
  });
});

describe('multi Y-axis chart', () => {
  const MULTI: UiChartsConfig = { row: '2', charts: [
    { id: 'combined', title: 'Combined View', multiAxis: true, export: { formats: ['csv'] }, series: [
      { param: 'tx', label: 'Tx Throughput', unit: 'Mbps', axis: 'left' }, { param: 'lat', label: 'Avg Latency', unit: 'ms', axis: 'right' },
      { param: 'drop', label: 'Drop', unit: 'frames', axis: 'left2' }, { param: 'cpu', label: 'CPU', unit: '%', axis: 'right2' }] },
    { id: 'single', title: 'Single', unit: 'Mbps', series: [{ param: 'tx', label: 'Tx' }, { param: 'lat', label: 'Lat' }] }] };
  const DATA = { from: 0, to: 600_000, bucketSeconds: 60, source: 'raw' as const, samples: 3, series: ['tx', 'lat', 'drop', 'cpu'].map((p, i) => ({ param: p, instance: '2', points: [[0, i + 1], [300_000, i + 2]] as [number, number][] })) };
  const yAxes = (chart: string) => document.querySelectorAll(`[data-chart="${chart}"] .recharts-yAxis`).length;

  it('draws one Y axis per axis used (up to four), each labelled with its unit', async () => {
    render(<StatsCharts config={MULTI} group="g1" fetcher={vi.fn().mockResolvedValue(DATA)} />);
    await waitFor(() => expect(yAxes('combined')).toBe(4));
    const labels = Array.from(document.querySelectorAll('[data-chart="combined"] .recharts-label')).map((l) => l.textContent);
    for (const u of ['Mbps', 'ms', 'frames', '%']) expect(labels).toContain(u);   // each axis carries its own unit
  });
  it('a single-axis chart still has exactly one Y axis (regression)', async () => {
    render(<StatsCharts config={MULTI} group="g1" fetcher={vi.fn().mockResolvedValue(DATA)} />);
    await waitFor(() => expect(yAxes('single')).toBe(1));
  });
  it('groups the parameter buttons by axis side and keeps every axis when a group is switched off', async () => {
    render(<StatsCharts config={MULTI} group="g1" fetcher={vi.fn().mockResolvedValue(DATA)} />);
    await waitFor(() => expect(yAxes('combined')).toBe(4));
    const left = screen.getByRole('group', { name: 'Left axis' });
    const right = screen.getByRole('group', { name: 'Right axis' });
    expect(Array.from(left.querySelectorAll('label')).map((l) => l.textContent)).toEqual(['Tx Throughput', 'Drop']);
    expect(Array.from(right.querySelectorAll('label')).map((l) => l.textContent)).toEqual(['Avg Latency', 'CPU']);
    for (const cb of Array.from(right.querySelectorAll('input'))) fireEvent.click(cb);   // the whole right side off
    expect(yAxes('combined')).toBe(4);                                                 // scales do not collapse
    for (const cb of Array.from(left.querySelectorAll('input'))) fireEvent.click(cb);   // nothing left to draw
    expect(screen.getByText(/Select at least one parameter/)).toBeTruthy();            // no crash, empty state
    fireEvent.click(left.querySelector('input')!);
    expect(screen.queryByText(/Select at least one parameter/)).toBeNull();
  });
});

describe('Monitor > Graphs full screen', () => {
  it('every chart has an Expand button; it fills the window, keeps its range, closes with the button and with Esc', async () => {
    const fetcher = vi.fn().mockResolvedValue(EMPTY);
    render(<StatsCharts config={CONFIG} group="g1" fetcher={fetcher} />);
    const btns = screen.getAllByRole('button', { name: /to full screen/ });
    expect(btns.length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Expand Throughput to full screen' }));
    const dlg = screen.getByRole('dialog', { name: 'Throughput — full screen' });
    expect(dlg.classList.contains('dv-chart-full')).toBe(true);
    expect(document.querySelectorAll('.dv-chart-full').length).toBe(1);          // only that chart
    fireEvent.click(screen.getByRole('button', { name: 'Close full screen of Throughput' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand RTX to full screen' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).not.toBe('hidden');                      // page scroll is given back
  });
});
