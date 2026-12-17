import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from './api';
import Layout from './Layout';

// Component test: each role sees only the parts of the portal it can use.
async function open(role: 'support' | 'finance' | 'admin', path = '/live') {
  vi.spyOn(api, 'get').mockResolvedValue({ id: '1', name: 'Test Person', role, email: 't@example.test', mustChangePassword: false });
  render(<MemoryRouter initialEntries={[path]}><Layout toggleTheme={() => undefined} /></MemoryRouter>);
  await screen.findByText('Test Person');
  return within(screen.getByRole('navigation', { hidden: true, name: '' }).closest('aside') as HTMLElement);
}

describe('sidebar by role', () => {
  beforeEach(() => localStorage.clear());

  it('shows an admin everything, including the team and activity logs', async () => {
    const side = await open('admin');
    for (const name of ['Dashboard', 'Live operations', 'Safety Center', 'Trips', 'Finances', 'Team', 'Activity Logs']) expect(side.getByText(name)).toBeInTheDocument();
  });

  it('keeps support out of the money and the team', async () => {
    const side = await open('support');
    expect(side.getByText('Safety Center')).toBeInTheDocument();
    for (const name of ['Finances', 'Team', 'Activity Logs', 'Promo']) expect(side.queryByText(name)).not.toBeInTheDocument();
  });

  it('shows finance only the money', async () => {
    const side = await open('finance', '/finances/wallet');
    expect(side.getByText('Finances')).toBeInTheDocument();
    for (const name of ['Dashboard', 'Live operations', 'Safety Center', 'Trips', 'Team']) expect(side.queryByText(name)).not.toBeInTheDocument();
  });

  it('keeps only Wallet, Revenue, Reconciliation and Payout under Finances', async () => {
    const side = await open('finance', '/finances/wallet');
    for (const name of ['Wallet', 'Revenue', 'Reconciliation', 'Payout']) expect(side.getAllByText(name).length).toBeGreaterThan(0);
    for (const name of ['Stakeholder payouts', 'Driver payouts', 'Driver debts', 'Vehicle plans', 'Vehicle savings', 'Adjustments', 'Ledger']) expect(side.queryByText(name)).not.toBeInTheDocument();
  });

  it('lets finance reach the revenue rules but not the trip fees', async () => {
    const side = await open('finance', '/finances/wallet');
    await userEvent.click(side.getByRole('button', { name: /Setup/ }));
    expect(side.getByText('Revenue Setup')).toBeInTheDocument();
    expect(side.queryByText('Trip Fees')).not.toBeInTheDocument();
  });

  it('has a real page behind every entry, the bonus ones included: nothing is left as coming soon', async () => {
    const side = await open('admin');
    expect(side.getByText('Referrals').closest('[aria-disabled="true"]')).toBeNull();
    expect(side.getByText('Support').closest('[aria-disabled="true"]')).toBeNull();
    await userEvent.click(side.getByText('Setup'));
    for (const name of ['Bonus Rules', 'Bonus Awards']) expect(side.getByText(name).closest('a')).not.toBeNull();
  });

  it('keeps the bonus pages from support, who cannot open them', async () => {
    const side = await open('support');
    await userEvent.click(side.getByText('Setup'));
    expect(side.queryByText('Bonus Awards')).not.toBeInTheDocument();
    expect(side.queryByText('Referrals')).not.toBeInTheDocument();
  });

  it('asks before signing out', async () => {
    await open('admin');
    await userEvent.click(screen.getByRole('button', { name: /Test Person/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Sign out/ }));
    expect(screen.getByText('Sign out?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yes, sign out' })).toBeInTheDocument();
  });

  it('collapses to icons and remembers it', async () => {
    const side = await open('admin');
    await userEvent.click(side.getByRole('button', { name: 'Collapse sidebar' }));
    expect(localStorage.getItem('side')).toBe('1');
    expect(side.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });
});

describe('a newly invited person', () => {
  const show = async (mustChangePassword: boolean) => {
    vi.spyOn(api, 'get').mockResolvedValue({ id: '1', name: 'New Person', role: 'support', email: 'n@example.test', mustChangePassword });
    render(<MemoryRouter initialEntries={['/']}><Routes><Route element={<Layout toggleTheme={() => undefined} />}><Route index element={<div>THE PAGE</div>} /></Route></Routes></MemoryRouter>);
    await screen.findByText('New Person');
  };

  it('is asked for their own password first, and the page behind waits (it would load into an error the server gives until then)', async () => {
    await show(true);
    expect(await screen.findByText('Choose your own password')).toBeInTheDocument();
    expect(screen.queryByText('THE PAGE')).not.toBeInTheDocument();
  });

  it('sees the page at once when no password change is waiting', async () => {
    await show(false);
    expect(await screen.findByText('THE PAGE')).toBeInTheDocument();
    expect(screen.queryByText('Choose your own password')).not.toBeInTheDocument();
  });
});
