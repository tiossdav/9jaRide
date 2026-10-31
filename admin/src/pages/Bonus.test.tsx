import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), call: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import { BonusAwards, BonusRules, Referrals } from './Bonus';

const award = { id: 'a1', kind: 'referral', milestone: null, amountKobo: 50_000, status: 'PENDING', note: 'Referral bonus: your first trip with a referral code', createdAt: '2026-10-30T10:00:00Z', decidedAt: null, user: { id: 'u1', name: 'Tola Newrider', phone: '+2348030000001', role: 'rider' } };
const rules = [
  { kind: 'maintenance', amountKobo: 0, thresholdKm: 3500, active: true, updatedAt: '2026-10-30T10:00:00Z' },
  { kind: 'referral', amountKobo: 50_000, thresholdKm: null, active: true, updatedAt: '2026-10-30T10:00:00Z' },
];

const sources = [{ code: 'platform:cash', name: 'Platform cash (default)', balanceKobo: 0, chosen: true }, { code: 'source:gtbank', name: 'gtbank', balanceKobo: -5000, chosen: false }];
const as = (role: string, routes: Record<string, unknown>) => api.get.mockImplementation(async (path: string) => {
  if (path === '/me') return { role };
  const hit = Object.keys(routes).find((k) => path.startsWith(k));
  if (!hit) throw new Error(`unexpected ${path}`);
  return routes[hit];
});

describe('Bonus Awards', () => {
  beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));
  const show = () => render(<MemoryRouter><BonusAwards /></MemoryRouter>);

  it('lists what is waiting and pays it after the team member confirms', async () => {
    as('finance', { '/admin/bonus/awards': { total: 1, items: [award] } });
    api.post.mockResolvedValue({});
    show();
    expect(await screen.findByText('Tola Newrider')).toBeInTheDocument();
    expect(screen.getByText('₦500')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(api.post).not.toHaveBeenCalled(); // asks first
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/bonus/awards/a1/approve', {}));
  });

  it('says so when the bonus account holds too little, and leaves the award waiting', async () => {
    as('finance', { '/admin/bonus/awards': { total: 1, items: [award] } });
    api.post.mockRejectedValue(Object.assign(new Error('The bonus account has ₦0 and this award needs ₦500. Top the account up, then approve it again.'), {}));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, approve' }));
    expect(await screen.findByText(/bonus account has ₦0/)).toBeInTheDocument();
    expect(screen.getByText('Tola Newrider')).toBeInTheDocument();
  });

  it('rejects after asking, and says when nothing is waiting', async () => {
    as('admin', { '/admin/bonus/awards': { total: 1, items: [award] } });
    api.post.mockResolvedValue({});
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, reject' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/bonus/awards/a1/reject', {}));
  });

  it('shows an empty list kindly', async () => {
    as('admin', { '/admin/bonus/awards': { total: 0, items: [] } });
    show();
    expect(await screen.findByText('Nothing is waiting for approval.')).toBeInTheDocument();
  });
});

describe('Bonus Rules', () => {
  beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));
  const show = () => render(<MemoryRouter><BonusRules /></MemoryRouter>);

  it('shows both bonuses and the account, lets an admin set the amount, and tells when nothing is awarded yet', async () => {
    as('admin', { '/admin/bonus/rules': rules, '/admin/bonus/summary': { pendingCount: 2, fundBalanceKobo: 1_000_000 }, '/admin/bonus/sources': sources });
    api.call.mockResolvedValue(undefined);
    show();
    expect(await screen.findByText('Maintenance bonus')).toBeInTheDocument();
    expect(screen.getByText('Referral bonus')).toBeInTheDocument();
    expect(screen.getByText('₦10,000')).toBeInTheDocument(); // the bonus account
    expect(screen.getByText(/Not set: nothing is awarded/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Record a top-up' }));
    expect(await screen.findByLabelText('Reference (transfer or receipt number)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    await userEvent.type(screen.getByLabelText('Amount (₦)'), '10000');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.call).toHaveBeenCalledWith('PUT', '/admin/bonus/rules/maintenance', { amountKobo: 1_000_000, active: true, thresholdKm: 3500 }));
  });

  it('shows finance the rules without the buttons to change them', async () => {
    as('finance', { '/admin/bonus/rules': rules, '/admin/bonus/summary': { pendingCount: 0, fundBalanceKobo: 0 }, '/admin/bonus/sources': sources });
    show();
    await screen.findByText('Maintenance bonus');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/me'));
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record a top-up' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a source account' })).toBeNull();
    expect(screen.getByText('Platform cash (default)')).toBeInTheDocument(); // finance can see where top-ups come from
  });

  it('lets an admin choose where top-ups come from, and add a source account', async () => {
    as('admin', { '/admin/bonus/rules': rules, '/admin/bonus/summary': { pendingCount: 0, fundBalanceKobo: 0 }, '/admin/bonus/sources': sources });
    api.call.mockResolvedValue(undefined); api.post.mockResolvedValue({ code: 'source:new' });
    show();
    await userEvent.selectOptions(await screen.findByLabelText('Top-up source account'), 'source:gtbank');
    await waitFor(() => expect(api.call).toHaveBeenCalledWith('PUT', '/admin/bonus/source', { code: 'source:gtbank' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add a source account' }));
    await userEvent.type(screen.getByLabelText('Account name'), 'Bonus account GTBank');
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/bonus/sources', { name: 'Bonus account GTBank' }));
  });
});

describe('Referrals', () => {
  it('lists who brought whom and whether the first trip is done', async () => {
    api.get.mockResolvedValue({ total: 1, items: [{ id: 'r1', createdAt: '2026-10-29T10:00:00Z', finishedFirstTripAt: null, referrer: { id: 'a', name: 'Ada Obi', role: 'rider' }, referred: { id: 'b', name: 'Bayo Ade', role: 'driver' } }] });
    render(<MemoryRouter><Referrals /></MemoryRouter>);
    expect(await screen.findByText('Ada Obi')).toBeInTheDocument();
    expect(screen.getByText('Bayo Ade')).toBeInTheDocument();
    expect(screen.getByText('Not yet')).toBeInTheDocument();
  });
});
