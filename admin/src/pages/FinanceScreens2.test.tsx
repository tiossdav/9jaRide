import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Payout } from './FinanceScreens';
import Trips from './Trips';
import { CustomerProfile } from './CustomerProfile';

const asked: string[] = [];
function serve(map: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    const hit = Object.keys(map).find((k) => url.includes(k));
    return new Response(JSON.stringify(hit ? map[hit] : []), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
}
beforeEach(() => { asked.length = 0; });
afterEach(() => vi.unstubAllGlobals());

const totals = { totalKobo: 0, totalCount: 0, awaitingKobo: 0, awaitingCount: 0, approvedUnpaidKobo: 0, approvedUnpaidCount: 0, paidKobo: 0, paidCount: 0 };

describe('payout screen', () => {
  it('has Stakeholder and Driver tabs, four totals and the filters, and switches tabs', async () => {
    serve({ 'payouts/summary': totals, '/admin/stakeholders': [] });
    render(<MemoryRouter initialEntries={['/finances/payout']}><Routes><Route path="/finances/payout" element={<Payout />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Approve and track payouts to stakeholders and drivers')).toBeInTheDocument();
    for (const l of ['Total payouts', 'Awaiting approval', 'Approved, unpaid']) expect(await screen.findByText(l)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Stakeholder Payouts/ })).toHaveAttribute('aria-selected', 'true');
    expect(asked.some((u) => u.includes('kind=stakeholder'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    expect(screen.getByLabelText('Approvals')).toBeInTheDocument();
    expect(screen.getByLabelText('Payments')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Driver Payouts/ }));
    await waitFor(() => expect(asked.some((u) => u.includes('kind=driver'))).toBe(true));
    expect(await screen.findByText('No payouts with this status.')).toBeInTheDocument();
  });
});

describe('trip logs', () => {
  it('opens already filtered by the day and the failed payments it was linked with, and shows rider and driver phones', async () => {
    serve({ '/admin/console/trips?': { total: 1, page: 1, pageSize: 10, items: [{ id: 't1', code: '1790985290768', status: 'TRIP_COMPLETED', paymentStatus: 'UNPAID', method: 'wallet', category: 'regular', at: '2026-10-03T11:54:00Z', scheduled: false, rider: 'Olushola', riderPhone: '00000000045', driver: 'Olushola D', driverPhone: '08036907447', totalKobo: 180_000 }] } });
    render(<MemoryRouter initialEntries={['/trips/logs?from=2026-10-03&to=2026-10-03&charge=failed']}><Routes><Route path="/trips/logs" element={<Trips tab="logs" />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('1790985290768')).toBeInTheDocument();
    expect(screen.getByText('00000000045')).toBeInTheDocument();
    expect(screen.getByText('08036907447')).toBeInTheDocument();
    const url = asked.find((u) => u.includes('/admin/console/trips?'))!;
    expect(url).toContain('from=2026-10-03'); expect(url).toContain('to=2026-10-03'); expect(url).toContain('charge=failed');
    expect(screen.getByRole('tab', { name: 'Logs' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('customer profile', () => {
  const c = { id: 'c1', name: 'Olushola Babatunde', phone: '00000000045', email: 'olusholababz@gmail.com', referralCode: '9ja3WN7UZY', homeAddress: null, status: 'suspended' as const, joinedAt: '2026-10-01T10:00:00Z', completedTrips: 27, cancelledTrips: 0, riderRating: 4, riderRatings: 3 };
  it('has the header, the tabs, the verification status and the personal details', async () => {
    serve({});
    render(<MemoryRouter><CustomerProfile c={c} onSuspend={() => undefined} onReinstate={() => undefined} onAdjust={() => undefined} /></MemoryRouter>);
    expect(screen.getByText('27 Total Trips')).toBeInTheDocument();
    expect(screen.getByText(/4 Rating/)).toBeInTheDocument();
    expect(screen.getByText('Suspended')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Activate' })).toBeInTheDocument();
    for (const t of ['Profile', 'Trips', 'Ratings', 'Referrals']) expect(screen.getByRole('tab', { name: t })).toBeInTheDocument();
    expect(screen.getByText('Verification Status')).toBeInTheDocument();
    expect(screen.getByText('Personal Details')).toBeInTheDocument();
    expect(screen.getByText('9ja3WN7UZY')).toBeInTheDocument();
    expect(screen.getByText('Profile Complete')).toBeInTheDocument(); // no address, so not complete
  });
  it('loads each tab from the server when it is opened', async () => {
    serve({ '/ratings': [{ stars: 4, tags: ['Polite'], at: '2026-10-02T10:00:00Z', rideId: 'r1', code: 'ABC123', from: 'Driver Dan' }], '/referrals': [] });
    render(<MemoryRouter><CustomerProfile c={c} onSuspend={() => undefined} onReinstate={() => undefined} onAdjust={() => undefined} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('tab', { name: 'Ratings' }));
    expect(await screen.findByText('Driver Dan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Referrals' }));
    expect(await screen.findByText('No referrals.')).toBeInTheDocument();
  });
});
