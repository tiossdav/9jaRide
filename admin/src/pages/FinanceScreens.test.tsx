import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Revenue, Wallet, Reconciliation } from './FinanceScreens';
import { payoutMatches, inRange } from '../filters';

const asked: string[] = [];
const summary = {
  tripKobo: 9_970_000, paidKobo: 9_970_000, successKobo: 8_605_000, failedKobo: 1_365_000, promoKobo: 0, year: 2026, years: [2026, 2025],
  months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, successKobo: i === 9 ? 6_000_000 : 0, failedKobo: i === 9 ? 1_000_000 : 0, successTrips: 0, failedTrips: 0 })),
};
function serve(map: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    const hit = Object.keys(map).find((k) => url.includes(k));
    return new Response(JSON.stringify(hit ? map[hit] : {}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
}
const page = (el: JSX.Element) => render(<MemoryRouter initialEntries={['/x']}><Routes><Route path="/x" element={el} /><Route path="/trips/logs" element={<div>TRIPS LOGS</div>} /></Routes></MemoryRouter>);
beforeEach(() => { asked.length = 0; });
afterEach(() => vi.unstubAllGlobals());

describe('revenue', () => {
  it('shows the five totals, the monthly chart and the day-by-day table, and opens that day\'s failed trips', async () => {
    serve({
      'revenue/summary': summary,
      'revenue/days': { total: 1, page: 1, pageSize: 10, items: [{ day: '2026-10-03', trips: 4, successKobo: 525_000, successTrips: 3, failedKobo: 1_365_000, failedTrips: 1, promoKobo: 0 }] },
    });
    page(<Revenue />);
    for (const label of ['Total amount trip', 'Total amount paid', 'Total amount successful', 'Total amount failed', 'Total promo amount']) expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText('Monthly Trips')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Monthly trips 2026/ })).toBeInTheDocument();
    expect(screen.getByText('Trip Revenue Breakdown')).toBeInTheDocument();
    await screen.findByText('Oct 03, 2026');
    fireEvent.click(screen.getByRole('link', { name: '₦13,650' }));
    expect(await screen.findByText('TRIPS LOGS')).toBeInTheDocument();
  });

  it('asks the server for the chosen year and the chosen dates', async () => {
    serve({ 'revenue/summary': summary, 'revenue/days': { total: 0, page: 1, pageSize: 10, items: [] } });
    page(<Revenue />);
    fireEvent.change(await screen.findByLabelText('Year'), { target: { value: '2025' } });
    await waitFor(() => expect(asked.some((u) => u.includes('year=2025'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: /Filter by Date/ }));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-10-01' } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-10-03' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(asked.some((u) => u.includes('from=2026-10-01') && u.includes('to=2026-10-03'))).toBe(true));
  });
});

describe('wallet', () => {
  it('shows the totals and the transaction history, and filters by user and transaction type', async () => {
    serve({
      'wallet/transactions': {
        creditKobo: 15_070_100, fundingKobo: 0, bonusKobo: 0, debitKobo: 2_115_000, unusedKobo: 12_855_100, total: 1, page: 1, pageSize: 10,
        items: [{ id: '1', at: '2026-10-02T22:05:00Z', userId: 'u1', name: 'Olushola Babatunde', userType: 'customer', type: 'credit', amountKobo: 300_000, description: 'Fund Wallet', status: 'Successful' }],
      },
    });
    page(<Wallet />);
    for (const label of ['Total credit', 'Funding', 'Driver bonus', 'Total debit', 'Unused funds']) expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText('Transaction History')).toBeInTheDocument();
    expect(await screen.findByText('Olushola Babatunde')).toBeInTheDocument();
    expect(screen.getByText('+₦3,000')).toBeInTheDocument();
    expect(screen.getByText('Fund Wallet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    fireEvent.change(screen.getByLabelText('User type'), { target: { value: 'driver' } });
    fireEvent.change(screen.getByLabelText('Transaction type'), { target: { value: 'debit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(asked.some((u) => u.includes('userType=driver') && u.includes('type=debit'))).toBe(true));
  });
});

describe('reconciliation', () => {
  it('shows the daily table with a column for every party that shares the service charge', async () => {
    serve({ 'reconciliation/days': { total: 1, page: 1, pageSize: 10, shareNames: ['Vehicle', 'Insurance'], items: [{ day: '2026-09-30', trips: 2, chargedKobo: 0, serviceChargeKobo: 1000, taxKobo: 0, shares: { Vehicle: 600, Insurance: 400 } }] } });
    page(<Reconciliation />);
    expect(await screen.findByText('Reconciliation Breakdown')).toBeInTheDocument();
    const table = within(await screen.findByRole('table'));
    for (const h of ['Total charged', 'Total trips', 'Vehicle', 'Insurance', 'Tax', 'Service charge']) expect(table.getByText(h)).toBeInTheDocument();
    expect(table.getByText('₦6.00')).toBeInTheDocument();
    expect(table.getByText('₦4.00')).toBeInTheDocument();
  });
});

describe('payout filters', () => {
  it('maps approval and payment filters onto the payout states', () => {
    expect(payoutMatches('PENDING_APPROVAL', 'waiting', '')).toBe(true);
    expect(payoutMatches('PAID', 'approved', 'paid')).toBe(true);
    expect(payoutMatches('REJECTED', 'approved', '')).toBe(false);
    expect(payoutMatches('APPROVED', '', 'unpaid')).toBe(true);
    expect(payoutMatches('FAILED', '', 'failed')).toBe(true);
    expect(payoutMatches('PAID', '', 'unpaid')).toBe(false);
  });
  it('compares a moment with a date range by the Lagos day', () => {
    expect(inRange('2026-10-02T23:30:00Z', { from: '2026-10-03', to: '2026-10-03' })).toBe(true); // 00:30 in Lagos
    expect(inRange('2026-10-02T22:30:00Z', { from: '2026-10-03', to: '2026-10-03' })).toBe(false);
    expect(inRange('2026-10-02T22:30:00Z', { from: '', to: '' })).toBe(true);
  });
});
