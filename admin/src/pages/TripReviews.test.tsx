import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import TripReviews from './TripReviews';

const review = {
  id: 'v1', kind: 'no_response', title: 'Car stopped for 5 minutes and nobody answered the safety check', severity: 'critical', level: 'alert',
  detail: { askedAt: '2026-10-30T10:00:00Z' },
  createdAt: '2026-10-30T10:06:00Z', resolvedAt: null, resolution: null,
  trip: { id: 'r1', code: 'AB12CD34', status: 'IN_TRANSIT' }, driver: { name: 'Tunde Bello', phone: '+2348030000001' }, rider: { name: 'Ada Obi', phone: '+2348030000002' },
};

describe('Trip Reviews', () => {
  beforeEach(() => { api.get.mockReset(); api.post.mockReset(); api.get.mockResolvedValue([review]); api.post.mockResolvedValue({}); });
  const show = () => render(<MemoryRouter><TripReviews /></MemoryRouter>);

  it('shows what happened with the proof the server recorded', async () => {
    show();
    expect(await screen.findByText(/nobody answered the safety check/)).toBeInTheDocument();
    expect(screen.getByText('Urgent')).toBeInTheDocument();
    expect(screen.getByText(/Both phones were asked/)).toBeInTheDocument();
    expect(screen.getByText('AB12CD34')).toBeInTheDocument();
    expect(screen.getByText('Tunde Bello')).toBeInTheDocument();
  });

  it('needs a note to resolve one, and sends it', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    const buttons = screen.getAllByRole('button', { name: 'Resolve' });
    const send = buttons[buttons.length - 1];
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Resolution note'), 'Spoke to the driver, fare stands.');
    await userEvent.click(send);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/trip-reviews/v1/resolve', { note: 'Spoke to the driver, fare stands.' }));
  });

  it('shows what the system settled as recorded, not as something to do', async () => {
    api.get.mockResolvedValue([{ ...review, id: 'v2', kind: 'destination_wait', title: 'Driver waited at the destination before the trip was ended', severity: 'info', level: 'log',
      detail: { arrivedAt: '2026-10-30T10:00:00Z', savedAt: '2026-10-30T10:20:00Z', failedAttempts: ['2026-10-30T10:05:00Z'] }, resolvedAt: '2026-10-30T10:20:00Z', resolution: 'Recorded by the system' }]);
    show();
    expect(await screen.findByText('Recorded')).toBeInTheDocument();
    expect(screen.getByText(/GPS reached the destination/)).toBeInTheDocument();
    expect(screen.getByText(/End trip could not be sent at/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
  });

  it('says so when nothing needs a decision', async () => {
    api.get.mockResolvedValue([]);
    show();
    expect(await screen.findByText('Nothing needs a decision.')).toBeInTheDocument();
  });
});
