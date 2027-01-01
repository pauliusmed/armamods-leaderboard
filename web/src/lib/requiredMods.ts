import { useEffect, useState } from 'react';
import type { ModNeeds } from '../../functions/lib/mod-needs';
import { modNeedsApi } from '../api/client';
import type { SelectedMod } from './modSelection';

export interface RequiredMod extends SelectedMod {
  /** Name of the mod in the list that brings it in. */
  neededBy: string;
}

export interface RequiredMods {
  /** Mods that the list needs but does not hold. */
  required: RequiredMod[];
  /** Mods (picked or required) whose own needs are not known. */
  unchecked: number;
}

/** Follows the whole chain: a required mod can need further mods. */
export function findRequiredMods(mods: SelectedMod[], needs: ModNeeds | null): RequiredMods {
  const seen = new Set(mods.map((mod) => mod.id));
  const required: RequiredMod[] = [];
  let unchecked = 0;
  const queue = mods.map((mod) => ({ id: mod.id, root: mod.name }));
  for (const { id, root } of queue) {
    const ids = needs?.checked[id]?.[1];
    if (!ids) {
      unchecked++;
      continue;
    }
    for (const needId of ids) {
      if (seen.has(needId)) continue;
      seen.add(needId);
      const [name, sizeBytes] = needs?.info[needId] ?? [needId, null];
      required.push({ id: needId, name, sizeBytes, neededBy: root });
      queue.push({ id: needId, root });
    }
  }
  return { required, unchecked };
}

/** Names in a config.json are often outdated and it has no sizes, so known ones are filled in. */
export function withKnownInfo(mods: SelectedMod[], needs: ModNeeds | null): SelectedMod[] {
  return mods.map((mod) => {
    const known = needs?.info[mod.id];
    return known ? { ...mod, name: known[0], sizeBytes: mod.sizeBytes ?? known[1] } : mod;
  });
}

/** Loads the requirements file once something is picked. */
export function useRequiredMods(mods: SelectedMod[]): RequiredMods & { listed: SelectedMod[]; loading: boolean } {
  const [needs, setNeeds] = useState<ModNeeds | null>(null);
  const [settled, setSettled] = useState(false);
  const active = mods.length > 0;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    modNeedsApi.get()
      .then((data) => { if (!cancelled) setNeeds(data); })
      .catch(() => {}) // Without the file every mod counts as unknown.
      .finally(() => { if (!cancelled) setSettled(true); });
    return () => { cancelled = true; };
  }, [active]);

  const listed = withKnownInfo(mods, needs);
  return { ...findRequiredMods(listed, needs), listed, loading: active && !settled };
}
