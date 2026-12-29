import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/devices.api', () => ({
  fetchDevice: vi.fn(),
  fetchTagSuggestions: vi.fn(),
  updateDeviceTags: vi.fn(),
}));
vi.mock('../common/Button', () => ({
  Button: ({ children, onClick, disabled }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean }) => <button onClick={onClick} disabled={disabled}>{children}</button>,
}));

import { fetchDevice, fetchTagSuggestions, updateDeviceTags } from '../../../api/devices.api';
import { DeviceTagEditor } from './DeviceTagEditor';

const mFetch = vi.mocked(fetchDevice); const mSug = vi.mocked(fetchTagSuggestions); const mSave = vi.mocked(updateDeviceTags);

beforeEach(() => {
  vi.clearAllMocks();
  mSug.mockResolvedValue({ hasGps: true, enabled: true, suggestions: [{ key: 'city', value: 'Mumbai' }, { key: 'state', value: 'Maharashtra' }] });
  mSave.mockImplementation(async (_id, tags) => ({ id: 'd1', tags, taggingIncomplete: !tags.some((t) => ['city', 'circle', 'site', 'state', 'country'].includes(t.key)) }) as never);
});

describe('DeviceTagEditor (REQ-04)', () => {
  it('warns when no location tag is present', async () => {
    render(<DeviceTagEditor device={{ id: 'd1', tags: [{ key: 'type', value: 'CPE' }] }} />);
    expect(await screen.findByText(/at least one location tag/i)).toBeInTheDocument();
  });

  it('GPS suggestions can be accepted, then saved with the existing tags', async () => {
    const user = userEvent.setup();
    render(<DeviceTagEditor device={{ id: 'd1', tags: [{ key: 'source', value: 'snmp-discovered' }] }} />);
    await user.click(await screen.findByRole('button', { name: 'Accept city:Mumbai' }));
    expect(screen.queryByText(/at least one location tag/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save tags/i }));
    await waitFor(() => expect(mSave).toHaveBeenCalled());
    expect(mSave.mock.calls[0][1]).toEqual([{ key: 'source', value: 'snmp-discovered' }, { key: 'city', value: 'Mumbai' }]);
  });

  it('a suggestion can be ignored', async () => {
    const user = userEvent.setup();
    render(<DeviceTagEditor device={{ id: 'd1', tags: [] }} />);
    await user.click(await screen.findByRole('button', { name: 'Ignore city:Mumbai' }));
    expect(screen.queryByRole('button', { name: 'Accept city:Mumbai' })).not.toBeInTheDocument();
  });

  it('manual tag: Location category adds city:<value>', async () => {
    const user = userEvent.setup();
    mSug.mockResolvedValue({ hasGps: false, enabled: false, suggestions: [] });
    render(<DeviceTagEditor device={{ id: 'd1', tags: [] }} />);
    await user.type(screen.getByLabelText('Tag value'), 'Pune');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: /save tags/i }));
    await waitFor(() => expect(mSave).toHaveBeenCalledWith('d1', [{ key: 'city', value: 'Pune' }]));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it('loads the device first when its tags are unknown, so saving never drops existing tags', async () => {
    const user = userEvent.setup();
    mFetch.mockResolvedValue({ id: 'd1', tags: [{ key: 'source', value: 'snmp-discovered' }] } as never);
    mSug.mockResolvedValue({ hasGps: false, enabled: false, suggestions: [] });
    render(<DeviceTagEditor device={{ id: 'd1' }} />);
    expect(await screen.findByText('source:snmp-discovered')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Tag value'), 'Delhi');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: /save tags/i }));
    await waitFor(() => expect(mSave.mock.calls[0][1]).toEqual([{ key: 'source', value: 'snmp-discovered' }, { key: 'city', value: 'Delhi' }]));
  });
});
