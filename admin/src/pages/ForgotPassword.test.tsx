import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ForgotPassword, ResetPassword } from './ForgotPassword';

const sent: { url: string; body: any }[] = [];
beforeEach(() => {
  sent.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => { sent.push({ url, body: JSON.parse(init.body) }); return new Response(null, { status: 204 }); }));
});

describe('forgot password', () => {
  it('asks for the link and shows the same answer for any address', async () => {
    render(<MemoryRouter><ForgotPassword /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send reset link/i }));
    await screen.findByText(/check your email/i);
    expect(sent[0].url).toContain('/auth/staff/forgot-password');
    expect(sent[0].body).toEqual({ email: 'a@b.com' });
  });

  it('chooses a new password with the link, only once the rules are met and both match', async () => {
    render(<MemoryRouter initialEntries={['/reset-password?token=abc']}><Routes><Route path="/reset-password" element={<ResetPassword />} /></Routes></MemoryRouter>);
    const button = screen.getByRole('button', { name: /change password/i });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'abcd1234' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'abcd1234' } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => screen.getByText(/password changed/i));
    expect(sent[0].body).toEqual({ token: 'abc', newPassword: 'abcd1234' });
  });

  it('says so when the link has no token', () => {
    render(<MemoryRouter initialEntries={['/reset-password']}><Routes><Route path="/reset-password" element={<ResetPassword />} /></Routes></MemoryRouter>);
    expect(screen.getByText(/not complete/i)).toBeInTheDocument();
  });
});
