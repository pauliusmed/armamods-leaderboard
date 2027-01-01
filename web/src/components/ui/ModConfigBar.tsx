import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { copyToClipboard } from '../../lib/clipboard';
import { formatBytes } from '../../lib/formatBytes';
import { formatServerModsConfigSnippet } from '../../lib/modConfig';
import { useRequiredMods } from '../../lib/requiredMods';
import { addSelected, clearSelection, summarizeSelection, toggleSelected, useModSelection } from '../../lib/modSelection';
import { BottomSheet } from './BottomSheet';

/** Pages where mods are picked; elsewhere the bar would only cover content. */
function isModPage(pathname: string): boolean {
  return pathname === '/' || pathname === '/mods' || pathname.startsWith('/mod/');
}

/** Bottom bar with the mods picked for a server config: size, console fit and copy. */
export function ModConfigBar() {
  const picked = useModSelection();
  const { pathname } = useLocation();
  const { listed: mods, required, unchecked, loading } = useRequiredMods(picked);
  const [listOpen, setListOpen] = useState(false);
  const [hint, setHint] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!mods.length || !isModPage(pathname)) return null;

  const { bytes, unknownSizes, tooBigFor } = summarizeSelection([...mods, ...required]);
  const count = `${mods.length} ${mods.length === 1 ? 'mod' : 'mods'}`;
  const incomplete = unknownSizes > 0 || unchecked > 0;
  const size = bytes === 0 ? 'Size unknown' : `${incomplete ? 'At least ' : ''}${formatBytes(bytes)}`;
  const fit = tooBigFor.length
    ? `Too big for ${tooBigFor.map((c) => `${c.label} (${c.gb} GB)`).join(', ')}`
    : unknownSizes
      ? `${unknownSizes} ${unknownSizes === 1 ? 'size' : 'sizes'} unknown`
      : loading
        ? 'Checking required mods…'
        : unchecked
          ? `Required mods unknown for ${unchecked}`
          : 'Fits PS5 and Xbox';
  const needed = required.length ? ` · needs ${required.length} more` : '';

  const copy = async () => {
    setHint((await copyToClipboard(formatServerModsConfigSnippet(mods))) ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHint('idle'), 2500);
  };

  return (
    <>
      {/* Keeps the end of the page reachable above the fixed bar. */}
      <div className="h-28 lg:h-20" aria-hidden="true" />
      <section
        aria-label="Server config"
        className="fixed inset-x-0 bottom-[57px] z-40 border-t-2 border-tactical-orange bg-surface-elevated lg:bottom-0"
      >
        <div className="mx-auto flex max-w-screen-2xl items-center gap-3 px-4 py-2.5 sm:gap-6 sm:px-8 lg:py-3">
          <div className="min-w-0 flex-1" aria-live="polite">
            <p className="font-bold text-white">
              {count}<span className="hidden sm:inline"> in your config</span> · {size}
            </p>
            <p className={`text-sm leading-tight ${tooBigFor.length && hint !== 'copied' ? 'text-amber-200' : 'text-gray-300'}`}>
              {hint === 'copied' ? 'Paste between the [ ] of "mods" in config.json' : `${fit}${needed}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setListOpen(true)}
            className="min-h-11 shrink-0 border border-white/20 px-3 text-sm font-medium text-white hover:border-copper-text hover:text-copper-text sm:px-4"
          >
            <span className="sm:hidden">List</span>
            <span className="hidden sm:inline">View list</span>
          </button>
          <button
            type="button"
            onClick={() => void copy()}
            className="min-h-11 min-w-[5rem] shrink-0 bg-tactical-orange px-3 text-sm font-bold text-black hover:bg-white sm:min-w-[11rem] sm:px-5"
          >
            {hint === 'copied' ? 'Copied' : hint === 'failed' ? 'Copy failed' : (
              <>Copy<span className="hidden sm:inline"> config.json mods</span></>
            )}
          </button>
        </div>
      </section>

      <BottomSheet open={listOpen} onClose={() => setListOpen(false)} label={`${count} in your config`}>
        <div className="mx-auto max-w-3xl">
          <ul className="border-t border-white/10">
            {mods.map((mod) => (
              <li key={mod.id} className="flex items-center gap-3 border-b border-white/10 py-1">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-white" title={mod.name}>{mod.name}</p>
                  <p className="text-sm text-gray-400">
                    <span className="font-mono">{mod.id}</span> · {mod.sizeBytes ? formatBytes(mod.sizeBytes) : 'size unknown'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleSelected(mod)}
                  aria-label={`Remove ${mod.name}`}
                  className="min-h-11 shrink-0 px-3 text-sm font-medium text-gray-300 hover:text-copper-text"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          {required.length > 0 && (
            <section aria-label="Required mods" className="mt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold text-white">Also needed by these mods</h3>
                <button
                  type="button"
                  onClick={() => addSelected(required)}
                  className="min-h-11 border border-white/20 px-4 text-sm font-medium text-white hover:border-copper-text hover:text-copper-text"
                >
                  Add {required.length === 1 ? 'it' : `all ${required.length}`} to the list
                </button>
              </div>
              <ul className="mt-3 border-t border-white/10">
                {required.map((mod) => (
                  <li key={mod.id} className="border-b border-white/10 py-2">
                    <p className="truncate font-bold text-white" title={mod.name}>{mod.name}</p>
                    <p className="text-sm text-gray-400">
                      {mod.sizeBytes ? formatBytes(mod.sizeBytes) : 'size unknown'} · needed by {mod.neededBy}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-gray-300">
                Their size is already counted, but they are copied only if you add them.
              </p>
            </section>
          )}
          {!loading && unchecked > 0 && (
            <p className="mt-4 text-sm text-gray-300">
              We do not know yet what other mods {unchecked} of the mods here {unchecked === 1 ? 'needs' : 'need'}, so the total can be larger.
            </p>
          )}
          <p className="mt-4 text-sm text-gray-300">
            Sizes are Workshop downloads. The list is saved in this browser only.
          </p>
          <button
            type="button"
            onClick={() => {
              clearSelection();
              setListOpen(false);
            }}
            className="mt-4 min-h-11 border border-white/20 px-4 text-sm font-medium text-white hover:border-copper-text hover:text-copper-text"
          >
            Remove all {count}
          </button>
        </div>
      </BottomSheet>
    </>
  );
}
