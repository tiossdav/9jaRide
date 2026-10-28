import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchFile: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), ...api }));

import { DocumentViewer } from './bits';

describe('DocumentViewer', () => {
  beforeEach(() => { api.fetchFile.mockReset(); URL.revokeObjectURL = vi.fn(); });

  it('shows a picture inside a window, with a Close button', async () => {
    api.fetchFile.mockResolvedValue({ url: 'blob:licence', type: 'image/jpeg' });
    const onClose = vi.fn();
    render(<DocumentViewer path="/files/f1" title="Driver's licence" onClose={onClose} />);
    expect(await screen.findByRole('img', { name: "Driver's licence" })).toHaveAttribute('src', 'blob:licence');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a PDF in a frame and closes on Escape', async () => {
    api.fetchFile.mockResolvedValue({ url: 'blob:papers', type: 'application/pdf' });
    const onClose = vi.fn();
    render(<DocumentViewer path="/files/f2" title="Vehicle papers" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTitle('Vehicle papers')).toHaveAttribute('src', 'blob:papers'));
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('says so when the file cannot be opened', async () => {
    api.fetchFile.mockRejectedValue(new Error('You are not allowed to open this file.'));
    render(<DocumentViewer path="/files/f3" title="NIN" onClose={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('not allowed');
  });
});
