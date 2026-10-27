import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), call: vi.fn(), openFile: vi.fn(), blobUrl: vi.fn(), download: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));
// The real map needs a browser's drawing surface; this stand-in lists what the page puts on it.
vi.mock('../ui', async (orig) => ({
  ...(await orig<typeof import('../ui')>()),
  LiveMap: ({ dots, lines }: { dots: { label?: string }[]; lines: unknown[] }) => <div data-testid="map" data-lines={lines.length}>{dots.map((d, i) => <span key={i}>{d.label}</span>)}</div>,
}));

import TripDetail from './TripDetail';

const trip = (extra: object = {}) => ({
  id: 'trip-1', code: 'EG4VM4QX', status: 'TRIP_COMPLETED', paymentStatus: 'PAID', method: 'cash', category: 'regular', createdAt: '2026-10-26T00:08:00Z', scheduledFor: null,
  pickup: { address: 'Akobo, Oyo' }, dropoff: { address: 'Lagelu, Oyo' },
  rider: { id: 'r1', name: 'Ana Ade', phone: '+2348025802580' }, driver: { id: 'd1', name: 'Taiwo Ifeoluwa', phone: '+2348167696221', vehicle: 'Gold Toyota ABC-123GH' },
  tracking: { pickupLegM: 0, tripM: 1000, acceptedPoints: 28, ignoredPoints: 22, final: true, ignoredBecause: { noise: 14, inaccurate: 5, jump: 2, duplicate: 1 } },
  check: { endedFarM: 3300, flagged: true },
  fare: null, estimate: null, timeline: [], ...extra,
});
const trail = (extra: object = {}) => ({
  source: 'live', reason: null, held: false, retentionDays: 7, total: 3, status: 'TRIP_COMPLETED',
  pickup: { lat: 6.5, lng: 3.3 }, dropoff: { lat: 6.4, lng: 3.4 },
  points: [{ lat: 6.5, lng: 3.3, at: '2026-10-26T00:09:00Z', accuracyM: 8, speedKmh: 30 }, { lat: 6.49, lng: 3.31, at: '2026-10-26T00:10:00Z', accuracyM: 8, speedKmh: 30 }, { lat: 6.48, lng: 3.32, at: '2026-10-26T00:11:00Z', accuracyM: 8, speedKmh: 30 }], ...extra,
});

const open = (t: object, tr: object) => {
  api.get.mockImplementation(async (path: string) => (path.endsWith('/trail') ? tr : t));
  render(<MemoryRouter initialEntries={['/trips/trip-1']}><Routes><Route path="/trips/:id" element={<TripDetail />} /></Routes></MemoryRouter>);
};

describe('a trip\'s GPS on the trip page', () => {
  beforeEach(() => { api.get.mockReset(); api.call.mockReset(); });

  it('says why readings were ignored and that the trip ended short of the drop-off', async () => {
    open(trip(), trail());
    expect(await screen.findByText('28 / 22')).toBeInTheDocument();
    expect(screen.getByText(/14 standing still or crawling/)).toBeInTheDocument();
    expect(screen.getByText(/5 weak signal/)).toBeInTheDocument();
    expect(screen.getByText(/2 jumped/)).toBeInTheDocument();
    expect(screen.getByText(/1 repeated/)).toBeInTheDocument();
    expect(screen.getByText(/3\.3 km away/)).toBeInTheDocument();
    expect(screen.getByText('Ended short')).toBeInTheDocument();
  });

  it('says so for a trip from before the reasons were recorded, and is quiet about a trip that ended at its drop-off', async () => {
    open(trip({ tracking: { pickupLegM: 0, tripM: 1000, acceptedPoints: 28, ignoredPoints: 22, final: true }, check: { endedFarM: 80, flagged: false } }), trail());
    expect(await screen.findByText('not recorded for this trip')).toBeInTheDocument();
    expect(screen.getByText(/80 m away/)).toBeInTheDocument();
    expect(screen.queryByText('Ended short')).not.toBeInTheDocument();
  });

  it('draws the route with its pickup, drop-off and last reading, and keeps it when asked', async () => {
    open(trip(), trail());
    expect(await screen.findByText(/3 readings/)).toBeInTheDocument();
    expect(screen.getByTestId('map')).toHaveAttribute('data-lines', '1');
    expect(screen.getByText(/Pickup: Akobo, Oyo/)).toBeInTheDocument();
    expect(screen.getByText(/Drop-off: Lagelu, Oyo/)).toBeInTheDocument();
    expect(screen.getByText(/Last reading/)).toBeInTheDocument();
    expect(screen.getByText(/Kept for 7 days, then cleared unless the trip is flagged/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep this route' }));
    await waitFor(() => expect(api.call).toHaveBeenCalledWith('POST', '/admin/console/trips/trip-1/keep-trail', {}));
  });

  it('says plainly that no route is stored once the points have been cleared', async () => {
    open(trip(), trail({ source: 'none', total: 0, points: [] }));
    expect(await screen.findByText(/No route is stored for this trip/)).toBeInTheDocument();
    expect(screen.getByText(/cleared 7 days after they are taken/)).toBeInTheDocument();
    expect(screen.queryByTestId('map')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep this route' })).not.toBeInTheDocument();
  });

  it('shows why an archived route was kept, and offers no second keep', async () => {
    open(trip(), trail({ source: 'archive', reason: 'sos' }));
    expect(await screen.findByText(/because this trip had an SOS/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep this route' })).not.toBeInTheDocument();
    expect(screen.getByTestId('map')).toBeInTheDocument();
  });

  it('shows a route that staff kept as kept', async () => {
    open(trip(), trail({ held: true }));
    expect(await screen.findByText('Kept by staff')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep this route' })).not.toBeInTheDocument();
  });
});
