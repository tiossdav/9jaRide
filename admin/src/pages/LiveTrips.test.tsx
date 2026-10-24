import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), openFile: vi.fn(), blobUrl: vi.fn(), download: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));
// The real map needs a browser's drawing surface. This stand-in lists what the page puts on the map, and each marker can be pressed like on the real one.
vi.mock('../ui', async (orig) => ({
  ...(await orig<typeof import('../ui')>()),
  LiveMap: ({ dots, lines }: { dots: { label?: string; color: string; place?: boolean; faded?: boolean; onClick?: () => void }[]; lines: unknown[] }) => (
    <div data-testid="map" data-lines={lines.length}>{dots.map((d, i) => <button key={i} data-color={d.color} data-faded={d.faded ? 'yes' : 'no'} onClick={d.onClick} disabled={!d.onClick}>{`marker: ${d.label}`}</button>)}</div>
  ),
}));

import LiveTrips, { ago } from './LiveTrips';

const now = '2026-10-24T10:00:00Z';
const person = (n: string) => ({ id: `${n}-id`, name: n, phone: '+2348030000000' });
const trip = (code: string, signal: string, age: number | null, extra: object = {}) => ({
  id: `trip-${code}`, code, status: 'IN_TRANSIT', category: 'regular',
  pickup: { lat: 6.5, lng: 3.3, address: 'Ikeja City Mall' }, dropoff: { lat: 6.4, lng: 3.4, address: 'Lekki Phase 1' },
  rider: person(`Rider ${code}`), driver: { ...person(`Driver ${code}`), vehicle: 'Silver Toyota ABC-123XY' }, acceptedAt: now, startedAt: now,
  current: age == null ? { lat: null, lng: null, at: null, speedKmh: null, accuracyM: null, ageSeconds: null, signal } : { lat: 6.48, lng: 3.32, at: now, speedKmh: 41.6, accuracyM: 6.4, ageSeconds: age, signal },
  route: [{ lat: 6.5, lng: 3.3 }, { lat: 6.49, lng: 3.31 }, { lat: 6.48, lng: 3.32 }], distanceM: { toPickup: 800, trip: 2400 }, ...extra,
});
const list = (trips: unknown[], counts: object) => ({ at: now, trips, counts: { ongoing: trips.length, live: 0, delayed: 0, stale: 0, none: 0, ...counts } });

const show = (trips: ReturnType<typeof trip>[], counts: object) => {
  api.get.mockImplementation(async (path: string) => {
    if (path === '/admin/console/live-trips') return list(trips, counts);
    const t = trips.find((x) => path.endsWith(x.id));
    return { ...t, ongoing: true, timeline: [{ status: 'DRIVER_ASSIGNED', reason: null, at: now }, { status: 'IN_TRANSIT', reason: null, at: now }] };
  });
  return render(<MemoryRouter><LiveTrips /></MemoryRouter>);
};

describe('live trip GPS monitoring', () => {
  beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); });

  it('says how old a reading is in the fewest words', () => {
    expect(ago(4)).toBe('4s ago');
    expect(ago(90)).toBe('1 min ago');
    expect(ago(7300)).toBe('2 h ago');
    expect(ago(null)).toBe('never');
  });

  it('shows every trip in progress on the map and in a list, each with its signal state', async () => {
    show([trip('A1', 'live', 4), trip('B2', 'delayed', 75), trip('C3', 'stale', 400), trip('D4', 'none', null)], { live: 1, delayed: 1, stale: 1, none: 1 });
    expect(await screen.findByRole('heading', { name: 'Live trip GPS monitoring' })).toBeInTheDocument();
    const rows = within(screen.getByRole('heading', { name: 'Trips in progress' }).closest('.card') as HTMLElement);
    expect(rows.getByText('Live · 4s ago')).toBeInTheDocument();
    expect(rows.getByText('Delayed · 1 min ago')).toBeInTheDocument();
    expect(rows.getByText('Stale · 6 min ago')).toBeInTheDocument();
    expect(rows.getByText('No GPS signal')).toBeInTheDocument();
    // a trip with no position has no marker, the others do; an old reading is drawn faded, and each trip's route is a line
    const markers = screen.getAllByRole('button', { name: /^marker:/ });
    expect(markers).toHaveLength(3);
    expect(markers.find((m) => m.textContent?.includes('C3'))).toHaveAttribute('data-faded', 'yes');
    expect(markers.find((m) => m.textContent?.includes('A1'))).toHaveAttribute('data-faded', 'no');
    expect(screen.getByTestId('map')).toHaveAttribute('data-lines', '4');
    expect(screen.getByRole('status')).toHaveTextContent('3 of 4 trips have a delayed, stale or missing GPS signal');
  });

  it('opens the trip when its marker is pressed, with both people, the journey, live coordinates, speed, accuracy, last update, distance and status', async () => {
    show([trip('A1', 'live', 4)], { live: 1 });
    await userEvent.click(await screen.findByRole('button', { name: /^marker: A1/ }));
    const panel = within(await screen.findByLabelText('Details of trip A1'));
    expect(panel.getByText('Rider A1')).toBeInTheDocument();
    expect(panel.getByText('Driver A1')).toBeInTheDocument();
    expect(panel.getByText('Silver Toyota ABC-123XY')).toBeInTheDocument();
    expect(panel.getByText('Ikeja City Mall')).toBeInTheDocument();
    expect(panel.getByText('Lekki Phase 1')).toBeInTheDocument();
    expect(panel.getByText('6.48000, 3.32000')).toBeInTheDocument();
    expect(panel.getByText('42 km/h')).toBeInTheDocument();
    expect(panel.getByText('±6 m (good)')).toBeInTheDocument();
    expect(panel.getByText(/\(4s ago\)/)).toBeInTheDocument();
    expect(panel.getByText('3.2 km')).toBeInTheDocument(); // 800 m to the pickup + 2400 m on the trip
    expect(panel.getByText('3 points')).toBeInTheDocument();
    expect(panel.getByText('In progress')).toBeInTheDocument();
    // the chosen trip also gets its pickup and destination on the map
    expect(screen.getByRole('button', { name: 'marker: Pickup: Ikeja City Mall' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'marker: Destination: Lekki Phase 1' })).toBeInTheDocument();
    await userEvent.click(panel.getByRole('button', { name: 'Close the trip details' }));
    expect(screen.queryByLabelText('Details of trip A1')).not.toBeInTheDocument();
  });

  it('opens a trip from the list too, and warns plainly when its signal is stale or missing', async () => {
    show([trip('C3', 'stale', 400), trip('D4', 'none', null)], { stale: 1, none: 1 });
    await userEvent.click(await screen.findByRole('button', { name: 'Trip D4' }));
    const panel = within(await screen.findByLabelText('Details of trip D4'));
    expect(panel.getAllByText('No GPS signal').length).toBeGreaterThan(0);
    expect(panel.getByText('No position yet')).toBeInTheDocument();
    expect(panel.getByText('No reading yet')).toBeInTheDocument();
    expect(panel.getAllByText('Not reported')).toHaveLength(2); // speed and accuracy
  });

  it('says so when nothing is in progress', async () => {
    show([], {});
    expect(await screen.findAllByText('No trips in progress.')).not.toHaveLength(0);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
