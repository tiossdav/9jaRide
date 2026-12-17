import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssetTypes } from './Catalog';
import Vehicles from './Vehicles';

const asked: { url: string; method: string; body?: string }[] = [];
function serve(map: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    asked.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
    const hit = Object.keys(map).find((k) => url.includes(k));
    return new Response(JSON.stringify(hit ? map[hit] : []), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
}
beforeEach(() => { asked.length = 0; });
afterEach(() => vi.unstubAllGlobals());

const type = (code: string, label: string, over = {}) => ({ code, label, active: false, vehicles: 0, vehiclesInUse: 0, hasFees: true, bookable: false, createdAt: '2026-10-01T00:00:00Z', ...over });

describe('pausing categories', () => {
  it('offers to pause, and says what must be done first when Ride has no fees', async () => {
    serve({ 'asset-types/pause': { paused: false, changedAt: null, rideFeesReady: false }, '/admin/asset-types': [type('regular', 'Regular'), type('comfort', 'Comfort')] });
    render(<MemoryRouter><AssetTypes /></MemoryRouter>);
    expect(await screen.findByText('Categories are on')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause categories' })).toBeInTheDocument();
    expect(screen.getByText(/set the fees for Ride in Trip Fees/)).toBeInTheDocument();
  });

  it('while paused, shows that, stops categories being switched on, and resumes by choosing what comes back', async () => {
    serve({ 'asset-types/pause': { paused: true, changedAt: '2026-12-17T10:00:00Z', rideFeesReady: true }, '/admin/asset-types': [type('regular', 'Regular'), type('comfort', 'Comfort', { hasFees: false })] });
    render(<MemoryRouter><AssetTypes /></MemoryRouter>);
    expect(await screen.findByText('Categories are paused')).toBeInTheDocument();
    for (const b of screen.getAllByRole('button', { name: 'Switch on' })) expect(b).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Resume categories' }));
    expect(await screen.findByText('Choose the categories to switch back on', { exact: false })).toBeInTheDocument();
    expect(screen.getByLabelText(/Comfort/)).toBeDisabled(); // no fees yet
    const resume = screen.getByRole('button', { name: 'Resume' });
    expect(resume).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Regular/));
    expect(resume).toBeEnabled();
    fireEvent.click(resume);
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, resume' }));
    await waitFor(() => expect(asked.some((a) => a.method === 'POST' && a.url.includes('asset-types/pause'))).toBe(true));
    const sent = JSON.parse(asked.find((a) => a.method === 'POST')!.body!);
    expect(sent).toEqual({ paused: false, switchOn: ['regular'] });
  });
});

describe('category columns', () => {
  const vehicles = { counts: { total: 1, active: 1, online: 0, suspended: 0, inactive: 0 }, total: 1, page: 1, pageSize: 20, items: [{ id: 'v1', plate: 'ABC123XY', make: 'Toyota', colour: 'Blue', category: 'general', arrangement: 'own', active: true, suspended: false, driverId: 'd1', driver: 'Ada', driverStatus: 'ACTIVE' }] };
  it('shows the Category column normally and hides it while categories are paused', async () => {
    serve({ '/admin/asset-types/names': [{ code: 'regular', label: 'Regular', active: true }, { code: 'general', label: 'Ride', active: false, system: true }], '/admin/console/vehicles': vehicles });
    const { unmount } = render(<MemoryRouter><Vehicles /></MemoryRouter>);
    expect(await screen.findByRole('columnheader', { name: 'Category' })).toBeInTheDocument();
    unmount();
    serve({ '/admin/asset-types/names': [{ code: 'regular', label: 'Regular', active: false }, { code: 'general', label: 'Ride', active: true, system: true }], '/admin/console/vehicles': vehicles });
    render(<MemoryRouter><Vehicles /></MemoryRouter>);
    expect(await screen.findByRole('columnheader', { name: 'Arrangement' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'Category' })).not.toBeInTheDocument());
  });
});
