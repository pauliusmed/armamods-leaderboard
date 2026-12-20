import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractEntitiesFromChunkJson,
  modDetailUrl,
  renderSitemapIndex,
  renderUrlset,
  serverDetailUrl,
  sitemapIndexEntries,
  staticSitemapUrls,
  urlsFromIds,
} from '../web/functions/lib/sitemap.ts';

describe('extractEntitiesFromChunkJson', () => {
  it('reads ids ir valid lastChangedAt iš list chunk array', () => {
    const entities = extractEntitiesFromChunkJson(
      JSON.stringify([
        { id: 'AAA', lastChangedAt: '2026-12-01T00:00:00.000Z' },
        { id: 'BBB', name: 'Beta', lastChangedAt: 'not-a-date' },
        { id: '0' },
        { name: 'no-id' },
      ])
    );
    assert.deepEqual(entities, [
      { id: 'AAA', lastChangedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'BBB' },
    ]);
  });

  it('throws on invalid JSON', () => {
    assert.throws(() => extractEntitiesFromChunkJson('{'), /Invalid sitemap chunk JSON/);
  });
});

describe('urlsFromIds', () => {
  it('dedupes, builds locs ir perkelia lastmod', () => {
    const urls = urlsFromIds(
      [
        { id: 'a', lastChangedAt: '2026-12-01T00:00:00.000Z' },
        { id: 'a', lastChangedAt: '2026-12-02T00:00:00.000Z' },
        { id: 'b' },
      ],
      (id) => modDetailUrl(id, 'reforger'),
      'daily',
      0.7
    );
    assert.equal(urls.length, 2);
    assert.equal(urls[0].loc, 'https://reforgermods.com/mod/a');
    assert.equal(urls[0].lastmod, '2026-12-01T00:00:00.000Z');
    assert.equal(urls[1].loc, 'https://reforgermods.com/mod/b');
    assert.equal(urls[1].lastmod, undefined);
  });
});

describe('detail urls', () => {
  it('prefixes arma3 theater', () => {
    assert.equal(modDetailUrl('X', 'arma3'), 'https://reforgermods.com/arma3/mod/X');
    assert.equal(serverDetailUrl('9', 'arma3'), 'https://reforgermods.com/arma3/server/9');
  });
});

describe('renderUrlset / index', () => {
  it('escapes XML entities in loc', () => {
    const xml = renderUrlset([{ loc: 'https://reforgermods.com/mod/a&b', priority: 0.5 }]);
    assert.match(xml, /a&amp;b/);
    assert.match(xml, /<urlset /);
  });

  it('renders sitemap index children', () => {
    const xml = renderSitemapIndex(sitemapIndexEntries('https://reforgermods.com', '2026-07-25'));
    assert.match(xml, /sitemap\/pages\.xml/);
    assert.match(xml, /sitemap\/mods\.xml/);
    assert.match(xml, /sitemap\/servers\.xml/);
  });

  it('includes core hub pages', () => {
    const locs = staticSitemapUrls().map((u) => u.loc);
    assert.ok(locs.includes('https://reforgermods.com/mods'));
    assert.ok(!locs.includes('https://reforgermods.com/'));
    assert.ok(locs.includes('https://reforgermods.com/arma3/servers'));
    assert.ok(locs.includes('https://reforgermods.com/how-to-find-popular-arma-reforger-mods'));
    assert.ok(!locs.some((l) => l.includes('/admin')));
    assert.ok(!locs.some((l) => l.endsWith('/status') || l.includes('/status')));
  });
});
