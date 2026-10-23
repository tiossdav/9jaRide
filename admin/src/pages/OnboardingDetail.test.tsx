import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), openFile: vi.fn(), blobUrl: vi.fn(), download: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));
let mockRole = 'admin';
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useOutletContext: () => ({ me: { role: mockRole } }) }));

import OnboardingDetail from './OnboardingDetail';

// Every way a driver can drive has its own approval button and its own approval box. Approving does not wait for any QoreID check.
const WAYS = [
  { arrangement: 'own', button: 'Inspect and approve', box: 'Inspect and approve Taye Taiwo' },
  { arrangement: 'own_payment_plan', button: 'Confirm payment plan and approve', box: 'Confirm the payment plan and approve Taye Taiwo' },
  { arrangement: 'business_vehicle', button: 'Approve driver', box: 'Inspect and approve Taye Taiwo' },
  { arrangement: 'platform_plan', button: 'Assign vehicle and approve', box: 'Assign a vehicle to Taye Taiwo' },
] as const;

type State = { status: string; reason: string | null; checkedAt: string | null; reference: string | null };
const NOT_YET: State = { status: 'not_verified', reason: null, checkedAt: null, reference: null };
const application = (arrangement: string, nin: State = NOT_YET, licence: State = NOT_YET) => ({
  id: 'a1', driverId: 'd1', driverName: 'Taye Taiwo', phone: '+2348056567878', status: 'SUBMITTED', accountStatus: 'active', arrangement,
  owner: null, deductionBps: arrangement === 'own_payment_plan' ? 2000 : null,
  payment: arrangement === 'own_payment_plan' ? { outstandingKobo: 500_000, requestedBps: 2000 } : null,
  emailVerifiedAt: '2026-10-21T10:00:00Z', agreement: null, vehicle: { category: 'comfort', make: 'Toyota', colour: 'Black', plate: 'ABC123XY' }, approvedCategory: null,
  ninCheck: { status: 'pending', reason: null }, licenceCheck: { status: 'not_checked', nameMatch: null, expiry: null, birthdate: null, checkedAt: null, last4: null },
  verification: { nin, licence },
  personal: { email: 'a@b.co', contactPreference: 'email', dateOfBirth: '2000-03-31', nin: '91484350009', lassdri: 'LAS-1', address: '1 Marina Road', nextOfKin: { name: 'Ngozi', phone: '+2348031230000', relationship: 'Sister', address: '4 Allen Avenue' } },
  reviewNote: null, submittedAt: '2026-10-21T09:14:00Z', reviewedAt: null,
  documents: [{ kind: 'drivers_licence', number: 'BDJ73535AA48', fileId: 'f1', expiresOn: '2028-10-26', expired: false }], missingDocuments: [],
});

const show = (arrangement: string, nin: State = NOT_YET, licence: State = NOT_YET) => {
  api.get.mockImplementation(async (path: string) => (path.includes('/admin/driver-applications/a1') ? application(arrangement, nin, licence) : path.includes('?') || path.endsWith('s') ? { items: [] } : []));
  return render(
    <MemoryRouter initialEntries={['/onboarding/a1']}>
      <Routes><Route path="/onboarding/:id" element={<OnboardingDetail />} /></Routes>
    </MemoryRouter>,
  );
};

describe('approving a driver, for every way of driving', () => {
  beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); mockRole = 'admin'; });

  for (const w of WAYS) {
    describe(w.arrangement, () => {
      for (const role of ['admin', 'support']) {
        it(`"${w.button}" opens its approval box straight away for ${role}`, async () => {
          mockRole = role;
          show(w.arrangement);
          await userEvent.click(await screen.findByRole('button', { name: w.button }));
          if (w.arrangement === 'own_payment_plan' && role === 'support') expect(await screen.findByRole('heading', { name: 'An admin must approve this' })).toBeInTheDocument(); // a payment plan is an admin's decision
          else expect(await screen.findByRole('heading', { name: w.box })).toBeInTheDocument();
        });
      }
    });
  }
});

describe('the NIN and driver\'s licence Verify buttons', () => {
  beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); mockRole = 'admin'; });

  it('sit beside the NIN and the licence number, and the words "Format checked" and "Licence not checked" are gone', async () => {
    show('own');
    expect(await screen.findByRole('button', { name: 'Verify NIN verification' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Verify Driver's licence verification" })).toBeInTheDocument();
    expect(screen.queryByText('Format checked')).not.toBeInTheDocument();
    expect(screen.queryByText('Licence not checked')).not.toBeInTheDocument();
    // the licence row keeps its On file mark and its View button
    expect(screen.getByText('On file')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View' })).toBeInTheDocument();
  });

  it('are not offered to anyone but an administrator', async () => {
    mockRole = 'support';
    show('own');
    await screen.findByRole('button', { name: 'Inspect and approve' });
    expect(screen.queryByRole('button', { name: /Verify/ })).not.toBeInTheDocument();
  });

  it('turn into the plain green word ✓ Verified, not a button, once a document is verified; the other document keeps its Verify button', async () => {
    show('own', { status: 'verified', reason: 'Checked', checkedAt: '2026-10-22T09:00:00Z', reference: 'r1' }, { status: 'failed', reason: 'The official record does not match: date of birth.', checkedAt: '2026-10-22T09:00:00Z', reference: 'r2' });
    expect(await screen.findByText('✓ Verified')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /NIN verification/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /licence verification/ })).toHaveTextContent('Verify');
    expect(screen.queryByText(/Retry Verification/)).not.toBeInTheDocument();
  });

  it('open a window first; its Verify button asks once and shows the record next to what the driver submitted; the administrator then confirms', async () => {
    show('own');
    api.post.mockResolvedValueOnce({
      checkedAt: '2026-10-22T09:00:00Z', provider: 'x', outcome: 'found', statusLabel: 'Found in the official record', httpStatus: 200, reference: 'ref-1', note: null, photo: 'data:image/jpeg;base64,AAAA',
      comparison: [{ field: 'Full name', driver: 'Taye Taiwo', record: 'Taye Taiwo', result: 'match', note: null }],
      verification: { status: 'found', reason: 'Record found.', checkedAt: '2026-10-22T09:00:00Z', reference: 'ref-1' },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Verify NIN verification' }));
    const box = await screen.findByRole('heading', { name: 'NIN verification' });
    const dialog = box.closest('.modal') as HTMLElement;
    expect(api.post).not.toHaveBeenCalled(); // opening the window asks nobody
    expect(within(dialog).getByText('91484350009')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Verify' }));
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][0]).toBe('/admin/driver-applications/a1/qoreid/run-nin');
    expect(await within(dialog).findByText(/Record found\. Look at it next to what the driver submitted/)).toBeInTheDocument();
    expect(within(dialog).getByAltText('Photograph on the official record')).toBeInTheDocument();
    expect(within(dialog).getByText('Match')).toBeInTheDocument();
    expect(dialog.querySelector('table')).toBeNull(); // no table, so nothing scrolls sideways
    expect(dialog.textContent).not.toMatch(/qoreid/i);
    // found is not verified yet: only the administrator's confirmation makes it so
    expect(within(dialog).queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument();
    api.post.mockResolvedValueOnce({ status: 'verified', reason: 'Record found.', checkedAt: null, reference: 'ref-1' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm verified' }));
    expect(api.post.mock.calls[1][0]).toBe('/admin/driver-applications/a1/verification/nin/confirm');
    expect(await within(dialog).findByText(/Confirmed\. This is now shown as Verified/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Confirm verified' })).not.toBeInTheDocument();
  });

  it('a record that was found earlier is labelled Review, and opening it shows what was kept and offers Confirm', async () => {
    show('own', { status: 'found', reason: 'Record found.', checkedAt: '2026-10-22T09:00:00Z', reference: 'r1' });
    api.post.mockResolvedValueOnce({ awaitingConfirmation: true, outcome: 'found', statusLabel: 'Found in the official record', checkedAt: null, provider: null, httpStatus: 200, reference: 'r1', note: null,
      comparison: [{ field: 'NIN', driver: '91484350009', record: '91484350009', result: 'match', note: null }],
      verification: { status: 'found', reason: 'Record found.', checkedAt: null, reference: 'r1' } });
    const review = await screen.findByRole('button', { name: /Review NIN verification/ });
    await userEvent.click(review);
    const dialog = (await screen.findByRole('heading', { name: 'NIN verification' })).closest('.modal') as HTMLElement;
    expect(await within(dialog).findByRole('button', { name: 'Confirm verified' })).toBeInTheDocument();
    expect(screen.queryByText('✓ Verified')).not.toBeInTheDocument();
  });

  it('a technical failure says so, records nothing, and the window\'s Verify button is there to try again', async () => {
    show('own');
    api.post.mockRejectedValueOnce(Object.assign(new Error('The provider did not answer.'), {}));
    await userEvent.click(await screen.findByRole('button', { name: "Verify Driver's licence verification" }));
    const dialog = (await screen.findByRole('heading', { name: "Driver's licence verification" })).closest('.modal') as HTMLElement;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Verify' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The provider did not answer.');
    expect(within(dialog).getByRole('button', { name: 'Verify' })).toBeEnabled();
  });

  it('the licence row: the number with Verify on top, then expiry, On file and View below', async () => {
    show('own');
    const top = (await screen.findByText('BDJ73535AA48')).parentElement as HTMLElement;
    expect(Array.from(top.children).map((c) => c.textContent)).toEqual(['BDJ73535AA48', 'Verify']);
    const below = top.nextElementSibling as HTMLElement;
    expect(Array.from(below.children).map((c) => c.textContent)).toEqual(['expires 2028-10-26', 'On file', 'View']);
  });

  it('say nothing about the provider anywhere on the page', async () => {
    show('own');
    await screen.findByRole('button', { name: 'Inspect and approve' });
    expect(document.body.textContent).not.toMatch(/qoreid/i);
  });
});
