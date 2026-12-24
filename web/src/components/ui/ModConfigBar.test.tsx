// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { clearSelection, getSelection, refreshSelection, summarizeSelection, toggleSelected } from '../../lib/modSelection';
import { gbToBytes } from '../../lib/formatBytes';
import { ModConfigBar } from './ModConfigBar';
import { ModSelectBox } from './ModSelectBox';

const alpha = { id: '629B2BA37EFFD577', name: 'Alpha "One"', sizeBytes: gbToBytes(1) };
const beta = { id: '5E389BB9F58B79A6', name: 'Beta', sizeBytes: null };

function renderPage(path = '/mods') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ModSelectBox mod={alpha} />
      <ModSelectBox mod={beta} />
      <ModConfigBar />
    </MemoryRouter>
  );
}

beforeEach(() => {
  cleanup();
  clearSelection();
});

describe('server config list', () => {
  it('copies the ticked mods as valid config.json entries', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole('region', { name: 'Server config' })).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: 'Add Alpha "One" to config' }));
    await user.click(screen.getByRole('checkbox', { name: 'Add Beta to config' }));
    await user.click(screen.getByRole('button', { name: /^Copy/ }));

    expect(JSON.parse(`[${await navigator.clipboard.readText()}]`)).toEqual([
      { modId: alpha.id, name: alpha.name },
      { modId: beta.id, name: beta.name },
    ]);
    expect(screen.getByText(/Paste between/)).toBeInTheDocument();
  });

  it('removes one mod or all of them from the list view', async () => {
    const user = userEvent.setup();
    act(() => { toggleSelected(alpha); toggleSelected(beta); });
    renderPage();
    await user.click(screen.getByRole('button', { name: /List/ }));
    await user.click(screen.getByRole('button', { name: 'Remove Beta' }));
    expect(getSelection().map((m) => m.id)).toEqual([alpha.id]);
    expect(screen.getByRole('checkbox', { name: 'Add Beta to config' })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Remove all 1 mod' }));
    expect(getSelection()).toEqual([]);
  });

  it('stays off pages where no mods are picked', () => {
    act(() => toggleSelected(alpha));
    renderPage('/servers');
    expect(screen.queryByRole('region', { name: 'Server config' })).toBeNull();
  });

  it('names the consoles a list is too big for and counts unknown sizes', () => {
    const big = { ...alpha, sizeBytes: gbToBytes(26) };
    expect(summarizeSelection([big, beta])).toEqual({
      bytes: big.sizeBytes,
      unknownSizes: 1,
      tooBigFor: [{ label: 'Xbox Series S', gb: 20 }, { label: 'PlayStation 5', gb: 25 }],
    });
    expect(summarizeSelection([{ ...alpha, sizeBytes: gbToBytes(20) }]).tooBigFor).toEqual([]);
  });

  it('is saved, takes over newer sizes and never drops a known one', () => {
    toggleSelected(beta);
    refreshSelection([{ ...beta, sizeBytes: 500 }]);
    refreshSelection([{ ...beta, name: 'Beta 2' }]);
    const saved = [{ id: beta.id, name: 'Beta 2', sizeBytes: 500 }];
    expect(getSelection()).toEqual(saved);
    expect(JSON.parse(localStorage.getItem('armamods:config-mods:reforger')!)).toEqual(saved);
  });
});
