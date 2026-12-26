import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import CashIssues from './CashIssues';

const issue = (status: string) => ({
  rideId: 'r1', rideCode: 'AB12CD34', status, openedAt: '2026-12-26T10:00:00Z', resolvedAt: null, fareKobo: 350000, driver: 'Tunde Bello', driverPhone: '+2348030000001',
  rider: 'Ada Obi', riderPhone: '+2348030000002', ticketId: 't1', ticketCode: 'TK-1', message: 'The rider did not give me the cash', billReason: status === 'BILL_PENDING' ? 'Rider confirmed' : null, decisionNote: null, billRequestedAt: status === 'BILL_PENDING' ? '2026-12-26T11:00:00Z' : null, decidedAt: null, paymentMethod: 'cash', paymentStatus: 'UNPAID', settledVia: null, settledMethod: null, paidOnlineAt: null, payReference: null,
});

describe('Cash not received', () => {
  const show = (role: string, status = 'OPEN') => {
    api.get.mockReset(); api.post.mockReset(); api.post.mockResolvedValue({});
    api.get.mockImplementation(async (path: string) => (path === '/me' ? { role } : { items: [issue(status)] }));
    return render(<MemoryRouter><CashIssues /></MemoryRouter>);
  };

  it('shows the trip, who is involved and what the driver said', async () => {
    show('support');
    expect(await screen.findByText('AB12CD34')).toBeInTheDocument();
    expect(screen.getByText('Tunde Bello')).toBeInTheDocument();
    expect(screen.getByText('Ada Obi')).toBeInTheDocument();
    expect(screen.getByText('Driver says not paid')).toBeInTheDocument();
    expect(screen.getByText(/did not give me the cash/)).toBeInTheDocument();
  });

  it('lets support ask for the rider to be billed, with a reason, and not approve it', async () => {
    show('support');
    await userEvent.click(await screen.findByRole('button', { name: 'Bill the rider' }));
    const send = screen.getByRole('button', { name: 'Send for approval' });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Note'), 'Rider confirmed on the phone');
    await userEvent.click(send);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/cash-issues/r1/bill', { reason: 'Rider confirmed on the phone' }));
  });

  it('lets finance approve a waiting bill, and shows support no approve button', async () => {
    show('support', 'BILL_PENDING');
    expect(await screen.findByText('Bill waiting for approval')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('approves after a confirmation', async () => {
    show('finance', 'BILL_PENDING');
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/cash-issues/r1/approve'));
  });
});
