import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import QoreIdInspection from './QoreIdInspection';

const inspection = {
  mode: 'testing', checksOn: true, applicationStatus: 'SUBMITTED',
  driver: { name: 'Taye Taiwo', dateOfBirth: '2000-03-31', licenceNumber: 'BDJ73535AA48', licenceExpiry: '2028-10-26' },
  nin: { number: '91484350009', comparison: [{ field: 'NIN', driver: '91484350009', record: null, result: 'not_compared', note: null }] },
  stored: null,
  comparison: [{ field: 'Full name', driver: 'Taye Taiwo', record: null, result: 'not_compared', note: null }],
};
const run = {
  checkedAt: '2026-10-22T10:00:00Z', provider: 'qoreid', endpoint: 'POST /v1/ng/identities/drivers-license/{number}', outcome: 'found', statusLabel: 'Found in the official record',
  httpStatus: 200, rawAnswer: '{"id":"ref-1"}', reference: 'ref-1', note: null, record: { firstName: 'Taye', lastName: 'Taiwo', birthdate: '2000-03-31', expiryDate: '2028-10-26' },
  comparison: [{ field: 'Full name', driver: 'Taye Taiwo', record: 'Taye Taiwo', result: 'match', note: null }],
};

function Outlet() {
  return <MemoryRouter initialEntries={['/onboarding/a1/qoreid']}><Routes><Route path="/onboarding/:id/qoreid" element={<QoreIdInspection />} /></Routes></MemoryRouter>;
}

// the page reads the signed-in person from the layout's outlet context
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useOutletContext: () => ({ me: { role: mockRole } }) }));
let mockRole = 'admin';

describe('QoreID inspection page', () => {
  beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); api.get.mockResolvedValue(inspection); api.post.mockResolvedValue(run); mockRole = 'admin'; });

  it('shows the driver details, asks nobody on opening, and asks for confirmation before the paid check', async () => {
    render(<Outlet />);
    expect(await screen.findByText('BDJ73535AA48')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Run both checks' }));
    expect(await screen.findByText('Run both QoreID checks now?')).toBeInTheDocument(); // the dialog really appears
    expect(api.post).not.toHaveBeenCalled(); // and nothing is asked until it is confirmed
    await userEvent.click(screen.getByRole('button', { name: 'Yes, run it' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/driver-applications/a1/qoreid/run-nin', {}));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/driver-applications/a1/qoreid/run', {}));
    expect((await screen.findAllByText('Found in the official record')).length).toBe(2); // one for each check
    expect(screen.getAllByText('HTTP status').length).toBe(2);
    expect(screen.getAllByText('Match').length).toBe(2);
  });

  it('is closed to anyone who is not an administrator', async () => {
    mockRole = 'support';
    render(<Outlet />);
    expect(await screen.findByText(/Only administrators/)).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });
});
