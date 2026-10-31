import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rec = {
  id: 'r1', rideId: 'ride1', tripCode: 'AB12CD34', segmentNo: 0, startedAt: '2026-10-10T10:00:00Z', endedAt: '2026-10-10T10:10:00Z', durationS: 600, sizeBytes: 2_400_000,
  status: 'AVAILABLE', incidentRef: null, uploadedAt: '2026-10-10T10:11:00Z', expiresAt: '2027-01-08T10:11:00Z',
  driver: { id: 'd1', name: 'Tunde Bello', phone: '+2348030000001' }, rider: { id: 'u1', name: 'Ada Obi', phone: '+2348030000002' },
};

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), blobUrl: vi.fn(), download: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import Recordings from './Recordings';

describe('Trip Recordings', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    api.get.mockResolvedValue({ total: 1, items: [rec] });
    api.blobUrl.mockResolvedValue('blob:audio');
    URL.revokeObjectURL = vi.fn();
  });
  const show = () => render(<MemoryRouter><Recordings /></MemoryRouter>);

  it('lists what was recorded with who, when and how long, and when it will be deleted', async () => {
    show();
    expect(await screen.findByText('AB12CD34')).toBeInTheDocument();
    expect(screen.getByText('Tunde Bello')).toBeInTheDocument();
    expect(screen.getByText('Ada Obi')).toBeInTheDocument();
    expect(screen.getByText(/10m 00s/)).toBeInTheDocument();
    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(expect.stringContaining('grouped=1'));
    expect(screen.getByText(/Deleted/)).toBeInTheDocument();
  });

  it('plays a recording from a private fetch, and downloads one through the signed-in download', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'View recordings' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Play piece 1' }));
    await waitFor(() => expect(api.blobUrl).toHaveBeenCalledWith('/admin/recordings/r1/audio', 'recording'));
    expect(await screen.findByLabelText(/Recording of trip AB12CD34/)).toHaveAttribute('src', 'blob:audio');
    await userEvent.click(screen.getByRole('button', { name: 'Download piece 1' }));
    await waitFor(() => expect(api.download).toHaveBeenCalledWith('/admin/recordings/r1/audio?download=1', 'trip-AB12CD34-part-1.m4a'));
  });

  it('links a recording to an incident', async () => {
    api.post.mockResolvedValue({});
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'View recordings' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Link incident' }));
    await userEvent.type(screen.getByLabelText('Incident reference'), 'SOS-42');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/recordings/r1/incident', { reference: 'SOS-42' }));
  });

  it('says so when nothing matches, and does not offer play on a deleted recording', async () => {
    api.get.mockResolvedValue({ total: 1, items: [{ ...rec, status: 'DELETED' }] });
    show();
    expect(await screen.findByText('Deleted')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'View recordings' }));
    expect(screen.queryByRole('button', { name: /^Play/ })).toBeNull();
  });

  it('shows a trip with several pieces as one row, and opens to every piece in order', async () => {
    const parts = [0, 1, 2, 3].map((n) => ({ ...rec, id: `p${n}`, segmentNo: n, startedAt: `2026-10-10T10:${String(n * 10).padStart(2, '0')}:00Z` }));
    api.get.mockResolvedValue({ total: 1, items: parts });
    show();
    expect(await screen.findAllByText('AB12CD34')).toHaveLength(1);
    expect(screen.getByText('4')).toBeInTheDocument(); // pieces
    expect(screen.getByText(/40m 00s/)).toBeInTheDocument(); // the whole trip
    expect(screen.queryByText('Piece 1')).toBeNull(); // closed until asked for
    await userEvent.click(screen.getByRole('button', { name: 'View recordings' }));
    const rows = within(screen.getByRole('table', { name: 'Recordings of trip AB12CD34' })).getAllByText(/^Piece \d$/).map((e) => e.textContent);
    expect(rows).toEqual(['Piece 1', 'Piece 2', 'Piece 3', 'Piece 4']);
    await userEvent.click(screen.getByRole('button', { name: 'Download all' }));
    await waitFor(() => expect(api.download).toHaveBeenCalledTimes(4));
    expect(api.download.mock.calls.map((c) => c[1])).toEqual([1, 2, 3, 4].map((n) => `trip-AB12CD34-part-${n}.m4a`));
    await userEvent.click(screen.getByRole('button', { name: 'Hide recordings' }));
    expect(screen.queryByText('Piece 1')).toBeNull();
  });
});
