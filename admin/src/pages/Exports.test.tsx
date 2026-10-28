import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), call: vi.fn(), download: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import Drivers from './Drivers';
import Customers from './Customers';

const drivers = {
  counts: { total: 2, active: 2, suspended: 0, pendingApplications: 0 }, total: 1, page: 1, pageSize: 20,
  items: [{ id: 'd1', name: 'Tunde Bello', phone: '+2348055550001', email: 'a.very.long.address.for.a.driver@some-long-company-domain.example.com', emailVerified: false, status: 'active', joinedAt: '2026-10-20T10:00:00Z', trips: 3, rating: 5, arrangement: null, vehicle: null }],
};
const customers = {
  total: 1, active: 1, suspended: 0, sameNames: [], registrations: [],
  top: [{ id: 'r1', name: 'Ada Obi', phone: '+2348008720102', email: 'ada@example.com', status: 'active', trips: 2, spentKobo: 450_000 }],
};

describe('exporting the lists', () => {
  beforeEach(() => { api.get.mockReset(); api.download.mockReset(); api.download.mockResolvedValue(undefined); });

  it('exports the drivers the status filter shows, not just the page on screen', async () => {
    api.get.mockResolvedValue(drivers);
    render(<MemoryRouter><Drivers /></MemoryRouter>);
    await screen.findByText('Tunde Bello');
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(api.download).toHaveBeenLastCalledWith('/admin/console/drivers.csv', 'drivers.csv');
    await userEvent.click(screen.getByRole('button', { name: 'Suspended' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(api.download).toHaveBeenLastCalledWith('/admin/console/drivers.csv?status=suspended', 'drivers.csv'));
  });

  it('has a filter for each stage of a driver, and the export follows whichever is on', async () => {
    api.get.mockResolvedValue(drivers);
    const { container } = render(<MemoryRouter><Drivers /></MemoryRouter>);
    await screen.findByText('Tunde Bello');
    const filters = within(container.querySelector('.seg') as HTMLElement);
    for (const name of ['Onboarding', 'Waiting for review', 'Approved', 'Active', 'Suspended']) expect(filters.getByRole('button', { name })).toBeInTheDocument();
    await userEvent.click(filters.getByRole('button', { name: 'Waiting for review' }));
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('status=submitted')));
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(api.download).toHaveBeenLastCalledWith('/admin/console/drivers.csv?status=submitted', 'drivers.csv'));
    await userEvent.click(filters.getByRole('button', { name: 'Onboarding' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(api.download).toHaveBeenLastCalledWith('/admin/console/drivers.csv?status=onboarding', 'drivers.csv'));
  });

  it('shows a long email cut to fit, with the whole address on hover, and keeps the "not verified" note', async () => {
    api.get.mockResolvedValue(drivers);
    render(<MemoryRouter><Drivers /></MemoryRouter>);
    const email = await screen.findByText(drivers.items[0].email);
    expect(email).toHaveClass('clip');
    expect(email).toHaveAttribute('title', drivers.items[0].email);
    expect(screen.getByText('Not verified yet')).toBeInTheDocument();
  });

  it('exports every customer from the customers page', async () => {
    api.get.mockResolvedValue(customers);
    render(<MemoryRouter><Customers /></MemoryRouter>);
    await screen.findByText('Ada Obi');
    await userEvent.click(screen.getByRole('button', { name: /Export all customers/ }));
    expect(api.download).toHaveBeenCalledWith('/admin/console/customers.csv', 'customers.csv');
  });
});
