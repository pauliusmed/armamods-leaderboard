import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  isFeaturedServer,
  type FeaturedServer,
} from '../web/src/lib/featuredServers.ts';

const NOW = new Date('2027-01-15T00:00:00Z');
const SERVERS: FeaturedServer[] = [
  { id: 'active', game: 'reforger', expiresAt: '2027-02-01' },
  { id: 'expired', game: 'reforger', expiresAt: '2027-01-01' },
  { id: 'invalid-date', game: 'reforger', expiresAt: 'not-a-date' },
  { id: 'manual', game: 'reforger' },
  { id: 'arma3-active', game: 'arma3', expiresAt: '2027-02-01' },
];

describe('isFeaturedServer expiresAt', () => {
  it('shows a paid placement until its expiresAt', () => {
    assert.equal(isFeaturedServer('active', 'reforger', NOW, SERVERS), true);
  });

  it('hides an expired placement automatically', () => {
    assert.equal(isFeaturedServer('expired', 'reforger', NOW, SERVERS), false);
  });

  it('treats an unparseable expiresAt as expired (fail closed)', () => {
    assert.equal(isFeaturedServer('invalid-date', 'reforger', NOW, SERVERS), false);
  });

  it('keeps legacy entries without expiresAt visible (manual removal)', () => {
    assert.equal(isFeaturedServer('manual', 'reforger', NOW, SERVERS), true);
  });

  it('date-only expiresAt is inclusive through the whole UTC day', () => {
    const servers: FeaturedServer[] = [
      { id: 'due', game: 'reforger', expiresAt: '2027-01-15' },
    ];
    assert.equal(
      isFeaturedServer('due', 'reforger', new Date('2027-01-15T23:59:59Z'), servers),
      true
    );
    assert.equal(
      isFeaturedServer('due', 'reforger', new Date('2027-01-16T00:00:00Z'), servers),
      false
    );
  });

  it('still requires the game to match', () => {
    assert.equal(isFeaturedServer('arma3-active', 'reforger', NOW, SERVERS), false);
    assert.equal(isFeaturedServer('arma3-active', 'arma3', NOW, SERVERS), true);
  });
});
