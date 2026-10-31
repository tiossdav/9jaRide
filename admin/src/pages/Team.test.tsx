import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import { Members } from './Team';

describe('inviting a team member', () => {
  beforeEach(() => { api.get.mockReset(); api.get.mockResolvedValue([]); });

  it('starts names in capitals as they are typed, and leaves the email as typed', async () => {
    render(<MemoryRouter><Members /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: /Invite/ }));
    await userEvent.type(screen.getByLabelText('First name'), 'ada');
    await userEvent.type(screen.getByLabelText('Last name'), 'okonkwo');
    await userEvent.type(screen.getByLabelText('Email address'), 'ada.okonkwo@9jaridepro.com');
    expect(screen.getByLabelText('First name')).toHaveValue('Ada');
    expect(screen.getByLabelText('Last name')).toHaveValue('Okonkwo');
    expect(screen.getByLabelText('Email address')).toHaveValue('ada.okonkwo@9jaridepro.com');
  });
});
