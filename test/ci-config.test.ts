/** Konfigūracijos sargai: testų registracija ir abiejų wrangler failų sutapimas. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

/** Reikšmingos TOML eilutės be komentarų; keliai suvienodinami į web/ atskaitą. */
function wranglerSettings(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.replace('"web/', '"./'));
}

describe('ci config', () => {
  it('kiekvienas test/*.test.ts registruotas package.json `test`', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: { test: string };
    };
    const registered = new Set(scripts.test.split(/\s+/));
    const missing = readdirSync('test')
      .filter((name) => name.endsWith('.test.ts') && !registered.has(`test/${name}`));
    assert.deepEqual(missing, []);
  });

  it('šakninis wrangler.toml sutampa su web/wrangler.toml', () => {
    assert.deepEqual(wranglerSettings('wrangler.toml'), wranglerSettings('web/wrangler.toml'));
  });
});
