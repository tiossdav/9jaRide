import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DatePicker, parseIso, toIso } from './DatePicker';

describe('the date picker', () => {
  it('turns a date into text and back on the same calendar day, with no time-zone slip', () => {
    expect(toIso(parseIso('2026-03-01')!)).toBe('2026-03-01');
    expect(toIso(parseIso('2026-12-31T23:30')!)).toBe('2026-12-31');
    expect(parseIso('2026-02-30')).toBeUndefined();
    expect(parseIso('')).toBeUndefined();
  });

  it('shows the chosen day and reports a picked day as YYYY-MM-DD', async () => {
    const onChange = vi.fn();
    render(<DatePicker id="d" value="2026-10-22" onChange={onChange} />);
    expect(screen.getByRole('button', { name: /22 October 2026/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /22 October 2026/ }));
    await userEvent.click(await screen.findByRole('button', { name: /October 24th, 2026|24 October 2026|Saturday, October 24th, 2026/ }));
    expect(onChange).toHaveBeenCalledWith('2026-10-24');
  });
});
