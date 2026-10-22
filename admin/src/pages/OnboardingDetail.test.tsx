import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), openFile: vi.fn(), blobUrl: vi.fn(), download: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));
let mockRole = 'admin';
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useOutletContext: () => ({ me: { role: mockRole } }) }));

import OnboardingDetail from './OnboardingDetail';

// Every way a driver can drive has its own approval button and its own approval box. For an administrator each button first opens the QoreID
// inspection page; "Continue to approval" comes back with ?approve=1 and opens the box that fits. Anyone else goes straight to the box.
const WAYS = [
  { arrangement: 'own', button: 'Inspect and approve', box: 'Inspect and approve Taye Taiwo' },
  { arrangement: 'own_payment_plan', button: 'Confirm payment plan and approve', box: 'Confirm the payment plan and approve Taye Taiwo' },
  { arrangement: 'business_vehicle', button: 'Approve driver', box: 'Inspect and approve Taye Taiwo' },
  { arrangement: 'platform_plan', button: 'Assign vehicle and approve', box: 'Assign a vehicle to Taye Taiwo' },
] as const;

const application = (arrangement: string) => ({
  id: 'a1', driverId: 'd1', driverName: 'Taye Taiwo', phone: '+2348056567878', status: 'SUBMITTED', accountStatus: 'active', arrangement,
  owner: null, deductionBps: arrangement === 'own_payment_plan' ? 2000 : null,
  payment: arrangement === 'own_payment_plan' ? { outstandingKobo: 500_000, requestedBps: 2000 } : null,
  emailVerifiedAt: '2026-10-21T10:00:00Z', agreement: null, vehicle: { category: 'comfort', make: 'Toyota', colour: 'Black', plate: 'ABC123XY' }, approvedCategory: null,
  ninCheck: { status: 'pending', reason: null }, licenceCheck: null,
  personal: { email: 'a@b.co', contactPreference: 'email', dateOfBirth: '2000-03-31', nin: '91484350009', lassdri: 'LAS-1', address: '1 Marina Road', nextOfKin: { name: 'Ngozi', phone: '+2348031230000', relationship: 'Sister', address: '4 Allen Avenue' } },
  reviewNote: null, submittedAt: '2026-10-21T09:14:00Z', reviewedAt: null,
  documents: [{ kind: 'drivers_licence', number: 'BDJ73535AA48', fileId: null, expiresOn: '2028-10-26', expired: false }], missingDocuments: [],
});

const show = (arrangement: string, at = '/onboarding/a1') => {
  api.get.mockImplementation(async (path: string) => (path.includes('/admin/driver-applications/a1') ? application(arrangement) : path.includes('?') || path.endsWith('s') ? { items: [] } : []));
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/onboarding/:id" element={<OnboardingDetail />} />
        <Route path="/onboarding/:id/qoreid" element={<div>THE QOREID PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
};

describe('approving a driver, for every way of driving', () => {
  beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); mockRole = 'admin'; });

  for (const w of WAYS) {
    describe(w.arrangement, () => {
      it(`an administrator is taken to the QoreID page by "${w.button}", and no approval box opens yet`, async () => {
        show(w.arrangement);
        await userEvent.click(await screen.findByRole('button', { name: w.button }));
        expect(await screen.findByText('THE QOREID PAGE')).toBeInTheDocument();
      });

      it('coming back from that page with ?approve=1 opens the box that fits, and only that box', async () => {
        show(w.arrangement, '/onboarding/a1?approve=1');
        expect(await screen.findByRole('heading', { name: w.box })).toBeInTheDocument();
        expect(screen.queryByText('THE QOREID PAGE')).not.toBeInTheDocument();
        for (const other of WAYS) if (other.box !== w.box) expect(screen.queryByRole('heading', { name: other.box })).not.toBeInTheDocument();
      });

      it('someone who is not an administrator goes straight to the approval box (the QoreID page is closed to them)', async () => {
        mockRole = 'support';
        show(w.arrangement);
        await userEvent.click(await screen.findByRole('button', { name: w.button }));
        if (w.arrangement === 'own_payment_plan') expect(await screen.findByRole('heading', { name: 'An admin must approve this' })).toBeInTheDocument(); // a payment plan is an admin's decision
        else expect(await screen.findByRole('heading', { name: w.box })).toBeInTheDocument();
        expect(screen.queryByText('THE QOREID PAGE')).not.toBeInTheDocument();
      });
    });
  }

  it('the licence row has no QoreID buttons: only what is on file, and View', async () => {
    show('own');
    await screen.findByRole('button', { name: 'Inspect and approve' });
    expect(screen.queryByRole('button', { name: /Check now|Check again/ })).not.toBeInTheDocument();
    expect(screen.queryByText('QoreID inspection')).not.toBeInTheDocument();
  });
});
