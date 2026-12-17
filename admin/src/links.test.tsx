import { render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Link } from './links';

const show = (role: string | undefined) => {
  const router = createMemoryRouter([{ path: '/', element: <Outlet context={{ me: role ? { role } : null }} />, children: [{ index: true, element: <div><Link to="/people/abc">Ada Driver</Link><Link to="/trips/1">Trip 1</Link></div> }] }]);
  render(<RouterProvider router={router} />);
};

describe('portal links for a look-only partner', () => {
  it('turns a link to a person or application into plain text, and keeps every other link', () => {
    show('partner');
    expect(screen.queryByRole('link', { name: 'Ada Driver' })).not.toBeInTheDocument();
    expect(screen.getByText('Ada Driver')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Trip 1' })).toBeInTheDocument();
  });

  it('leaves every link alone for anyone else', () => {
    show('support');
    expect(screen.getByRole('link', { name: 'Ada Driver' })).toHaveAttribute('href', '/people/abc');
  });
});
