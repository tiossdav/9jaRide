import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import Performance from './Performance';

const row = (name: string, over: object = {}) => ({
  driver: { id: name, name, phone: '+2348030000001' }, area: '6.5,3.4',
  revenue: { kobo: 200_000, trips: 10, hoursOnTrips: 5, perHourKobo: 40_000, peerMedianPerHourKobo: 120_000, peers: 4, vsPeers: 0.33 },
  completion: { completed: 10, accepted: 13, rate: 76.9 }, cancellation: { cancelled: 3, rate: 23.1 }, rating: { average: 3, count: 10 },
  safety: { critical: false, reasons: [] },
  measures: { revenue: 'poor', completion: 'watch', cancellation: 'poor', rating: 'poor', safety: 'good' }, overall: 'poor', ...over,
});

describe('Driver Performance', () => {
  beforeEach(() => api.get.mockReset());
  it('shows each measure with how much stands behind it, and a safety issue apart from the rest', async () => {
    api.get.mockResolvedValue([row('Low Driver'), row('Unsafe Driver', { safety: { critical: true, reasons: ['1 SOS alert on their trips'] }, overall: 'poor', rating: { average: null, count: 0 }, measures: { revenue: 'unknown', completion: 'unknown', cancellation: 'unknown', rating: 'unknown', safety: 'poor' }, revenue: { kobo: 60_000, trips: 1, hoursOnTrips: 0.5, perHourKobo: 120_000, peerMedianPerHourKobo: null, peers: 0, vsPeers: null } })]);
    render(<MemoryRouter><Performance /></MemoryRouter>);
    expect(await screen.findByText('Low Driver')).toBeInTheDocument();
    expect(screen.getByText('33% of peers')).toBeInTheDocument();
    expect(screen.getAllByText('76.9%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('10 ratings').length).toBeGreaterThan(0);
    expect(screen.getByText('Safety issue')).toBeInTheDocument();
    expect(screen.getByText('1 SOS alert on their trips')).toBeInTheDocument();
    expect(screen.getByText(/Too few peers/)).toBeInTheDocument(); // a driver with one trip is not compared
    await userEvent.click(screen.getByLabelText('Only safety issues'));
    expect(screen.queryByText('Low Driver')).toBeNull();
    expect(screen.getByText('Unsafe Driver')).toBeInTheDocument();
  });

  it('asks for the period chosen', async () => {
    api.get.mockResolvedValue([]);
    render(<MemoryRouter><Performance /></MemoryRouter>);
    await screen.findByText('No driver has trips in this period.');
    await userEvent.click(screen.getByRole('button', { name: 'Month' }));
    expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('period=month'));
  });
});
