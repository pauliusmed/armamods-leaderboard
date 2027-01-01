// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { clearSelection, getSelection, refreshSelection, summarizeSelection, toggleSelected } from '../../lib/modSelection';
import { gbToBytes } from '../../lib/formatBytes';
import { ModConfigBar } from './ModConfigBar';
import { ModConfigImport } from './ModConfigImport';
import { ModSelectBox } from './ModSelectBox';
import { modNeedsApi } from '../../api/client';
import { findRequiredMods } from '../../lib/requiredMods';

vi.mock('../../api/client', () => ({ modNeedsApi: { get: vi.fn() } }));

const alpha = { id: '629B2BA37EFFD577', name: 'Alpha "One"', sizeBytes: gbToBytes(1) };
const beta = { id: '5E389BB9F58B79A6', name: 'Beta', sizeBytes: null };

function renderPage(path = '/mods') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ModSelectBox mod={alpha} />
      <ModSelectBox mod={beta} />
      <ModConfigImport />
      <ModConfigBar />
    </MemoryRouter>
  );
}

beforeEach(() => {
  cleanup();
  vi.mocked(modNeedsApi.get).mockReset().mockRejectedValue(new Error('offline'));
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

  it('counts required mods and adds them in one click', async () => {
    const user = userEvent.setup();
    vi.mocked(modNeedsApi.get).mockResolvedValue({
      checked: { [alpha.id]: [1, ['PACK']], PACK: [1, ['CORE']], CORE: [1, []] },
      info: { PACK: ['Pack', gbToBytes(20)], CORE: ['Core', gbToBytes(1)] },
    });
    act(() => toggleSelected(alpha));
    renderPage();
    expect(await screen.findByText('Too big for Xbox Series S (20 GB) · needs 2 more')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /List/ }));
    await user.click(screen.getByRole('button', { name: 'Add all 2 to the list' }));
    expect(getSelection().map((m) => m.id)).toEqual([alpha.id, 'PACK', 'CORE']);
    expect(screen.queryByRole('region', { name: 'Required mods' })).toBeNull();
  });

  it('does not claim a fit when requirements are unknown', async () => {
    act(() => toggleSelected(alpha));
    renderPage();
    expect(await screen.findByText('Required mods unknown for 1')).toBeInTheDocument();
    expect(screen.getByText(/At least/)).toBeInTheDocument();
    expect(findRequiredMods([alpha], { checked: { [alpha.id]: [1, null] }, info: {} }).unchecked).toBe(1);
  });

  it('loads an existing config.json and fills in known names and sizes', async () => {
    const user = userEvent.setup();
    vi.mocked(modNeedsApi.get).mockResolvedValue({
      checked: { [alpha.id]: [1, []], [beta.id]: [1, []] },
      info: { [alpha.id]: ['Alpha', gbToBytes(1)], [beta.id]: ['Beta', gbToBytes(2)] },
    });
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Load my config.json' }));
    const box = screen.getByRole('textbox', { name: 'Paste config.json' });
    await user.type(box, 'nothing here');
    await user.click(screen.getByRole('button', { name: 'Add mods to my list' }));
    expect(screen.getByRole('alert')).toHaveTextContent('No mods found');

    await user.clear(box);
    await user.click(box);
    await user.paste(JSON.stringify({ game: { password: 'x', mods: [{ modId: alpha.id }, { modId: beta.id, name: 'Old', version: '1.0' }] } }));
    await user.click(screen.getByRole('button', { name: 'Add mods to my list' }));
    expect(await screen.findByText('Fits PS5 and Xbox')).toBeInTheDocument();
    expect(getSelection()).toEqual([
      { id: alpha.id, name: alpha.id, sizeBytes: null },
      { id: beta.id, name: 'Old', sizeBytes: null },
    ]);
    await user.click(screen.getByRole('button', { name: /^Copy/ }));
    expect(JSON.parse(`[${await navigator.clipboard.readText()}]`)).toEqual([
      { modId: alpha.id, name: 'Alpha' },
      { modId: beta.id, name: 'Beta' },
    ]);
  });

  it('asks for nothing until a mod is ticked', () => {
    renderPage();
    expect(modNeedsApi.get).not.toHaveBeenCalled();
  });
});
