// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { GameType } from '../api/client';
import type { Mod } from '../types';
import { ModLeaderboardRow } from './ModLeaderboardRow';
import { ModLeaderboardHead } from './ui/ModLeaderboardHead';

const mod: Mod = {
  id: '629B2BA37EFFD577',
  name: 'WCS_Armaments',
  author: 'Worst Case Scenario',
  totalPlayers: 8134,
  serverCount: 3951,
  overallRank: 1,
  marketShare: 59.7,
  sizeBytes: 356400497,
  workshopStatus: 'available',
};

function renderTable(game: GameType, onToggleFavorite = vi.fn()) {
  render(
    <MemoryRouter>
      <table>
        <ModLeaderboardHead game={game} sortBy="overall" sortDir="asc" onSort={vi.fn()} />
        <tbody>
          <ModLeaderboardRow mod={mod} rank={1} game={game} isFavorite={false} onToggleFavorite={onToggleFavorite} priority="eager" />
        </tbody>
      </table>
    </MemoryRouter>
  );
}

describe('ModLeaderboardRow', () => {
  it.each(['reforger', 'arma3'] as const)('has one cell per header column (%s)', (game) => {
    renderTable(game);
    expect(screen.getAllByRole('cell')).toHaveLength(screen.getAllByRole('columnheader').length);
  });

  it('copies the GUID and the config snippet', async () => {
    const user = userEvent.setup();
    renderTable('reforger');

    await user.click(screen.getByRole('button', { name: 'Copy GUID of WCS_Armaments' }));
    expect(await navigator.clipboard.readText()).toBe(mod.id);

    await user.click(screen.getByRole('button', { name: 'Copy WCS_Armaments config snippet' }));
    const snippet = await navigator.clipboard.readText();
    expect(snippet).toContain(mod.id);
    expect(snippet).toContain(mod.name);
  });

  it('offers no config snippet for Arma 3', () => {
    renderTable('arma3');
    expect(screen.queryByRole('button', { name: /config snippet/ })).toBeNull();
  });

  it('toggles the favorite', async () => {
    const onToggle = vi.fn();
    renderTable('reforger', onToggle);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add WCS_Armaments to favorites' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
