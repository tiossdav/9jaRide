import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api', () => ({ ...api, ApiError: class extends Error {}, signedIn: () => true }));

import { SupportQueue } from './SupportDesk';

const row = { id: 't1', code: 'AB12', topic: 'trip', message: 'He threatened me', status: 'OPEN', role: 'rider', person: 'Ada Obi', assignee: null, createdAt: '2026-10-30T10:00:00Z' };

describe('Support desk', () => {
  beforeEach(() => { api.get.mockReset(); });
  it('marks urgent and unhappy tickets and says how many to answer first', async () => {
    api.get.mockResolvedValue({
      counts: { attention: 2, open: 3, inProgress: 0, resolved: 1, medianResolveSeconds: null },
      items: [{ ...row, urgent: true, sentiment: 'negative', source: 'rider_flag' }, { ...row, id: 't2', code: 'CD34', message: 'Very late', sentiment: 'negative', source: 'rating' }, { ...row, id: 't3', code: 'EF56', message: 'Map question', sentiment: 'neutral' }],
    });
    render(<MemoryRouter><SupportQueue /></MemoryRouter>);
    expect(await screen.findByText('Answer first')).toBeInTheDocument();
    expect(screen.getByText('Urgent')).toBeInTheDocument();
    expect(screen.getByText('Unhappy')).toBeInTheDocument();
    expect(screen.getByText('Driver flagged a rider')).toBeInTheDocument();
    expect(screen.getByText('From a rating')).toBeInTheDocument();
  });
});
