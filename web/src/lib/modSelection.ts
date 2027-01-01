import { useSyncExternalStore } from 'react';
import { CONSOLE_PRESETS } from './storageProfile';
import { gbToBytes } from './formatBytes';

/** Reforger mods picked for a server config. Kept in this browser only. */
export interface SelectedMod {
  id: string;
  name: string;
  /** null = the Workshop size is not known yet. */
  sizeBytes: number | null;
}

type ModInput = { id: string; name: string; sizeBytes?: number | null };

const STORAGE_KEY = 'armamods:config-mods:reforger';
const listeners = new Set<() => void>();
let current: SelectedMod[] | null = null;

function toSelected(mod: ModInput): SelectedMod {
  return { id: mod.id.toUpperCase(), name: mod.name, sizeBytes: mod.sizeBytes || null };
}

function read(): SelectedMod[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m): m is ModInput => typeof m?.id === 'string' && typeof m?.name === 'string')
      .map(toSelected);
  } catch {
    return [];
  }
}

export function getSelection(): SelectedMod[] {
  current ??= read();
  return current;
}

function update(next: SelectedMod[]): void {
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage is full or blocked: the list still works until the page is closed.
  }
  listeners.forEach((listener) => listener());
}

export function toggleSelected(mod: ModInput): void {
  const picked = toSelected(mod);
  const list = getSelection();
  update(list.some((m) => m.id === picked.id) ? list.filter((m) => m.id !== picked.id) : [...list, picked]);
}

export function addSelected(mods: ModInput[]): void {
  const list = getSelection();
  const present = new Set(list.map((m) => m.id));
  update([...list, ...mods.map(toSelected).filter((m) => !present.has(m.id))]);
}

export function clearSelection(): void {
  update([]);
}

/** Takes over newer names and sizes from mods that are on screen anyway. */
export function refreshSelection(mods: ModInput[]): void {
  const seen = new Map(mods.map((m) => [m.id.toUpperCase(), toSelected(m)]));
  let changed = false;
  const next = getSelection().map((mod) => {
    const fresh = seen.get(mod.id);
    const sizeBytes = fresh?.sizeBytes ?? mod.sizeBytes;
    if (!fresh || (fresh.name === mod.name && sizeBytes === mod.sizeBytes)) return mod;
    changed = true;
    return { ...fresh, sizeBytes };
  });
  if (changed) update(next);
}

function subscribe(listener: () => void): () => void {
  // Another tab changed the list.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    current = null;
    listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useModSelection(): SelectedMod[] {
  return useSyncExternalStore(subscribe, getSelection);
}

export interface SelectionSummary {
  bytes: number;
  unknownSizes: number;
  /** Consoles whose Workshop limit the known sizes already exceed. */
  tooBigFor: Array<{ label: string; gb: number }>;
}

export function summarizeSelection(mods: SelectedMod[]): SelectionSummary {
  const bytes = mods.reduce((sum, mod) => sum + (mod.sizeBytes ?? 0), 0);
  return {
    bytes,
    unknownSizes: mods.filter((mod) => mod.sizeBytes === null).length,
    tooBigFor: CONSOLE_PRESETS.filter((c) => c.id !== 'custom' && bytes > gbToBytes(c.gb))
      .map(({ label, gb }) => ({ label, gb }))
      .sort((a, b) => a.gb - b.gb),
  };
}
