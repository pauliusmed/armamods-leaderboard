/**
 * Modo puslapio serverių sąrašas be pasikartojančių modų pavadinimų.
 *
 * Tie patys modai kartojasi beveik kiekviename serveryje (RHS: 12 130 įrašų,
 * 3 068 skirtingi modai), todėl vardai siunčiami vieną kartą, o serveris laiko
 * tik jų numerius. Formatas įjungiamas `?packed=1`: seni klientai jo nežino.
 */
export interface PackedMods {
  /** [ID, vardas] — `mods` numeriai rodo į šį sąrašą. */
  modNames: Array<[id: string, name: string]>;
}

type NamedMod = { id: string; name: string };

export function packServers<T extends { mods?: NamedMod[] | null }>(
  servers: T[]
): PackedMods & { servers: Array<Omit<T, 'mods'> & { mods: number[] }> } {
  const indexById = new Map<string, number>();
  const modNames: PackedMods['modNames'] = [];
  const packed = servers.map((server) => ({
    ...server,
    mods: (server.mods ?? []).map((mod) => {
      let index = indexById.get(mod.id);
      if (index === undefined) {
        index = modNames.length;
        indexById.set(mod.id, index);
        modNames.push([mod.id, mod.name]);
      }
      return index;
    }),
  }));
  return { servers: packed, modNames };
}

export function unpackServers<T extends { mods: number[] }>(
  servers: T[],
  modNames: PackedMods['modNames']
): Array<Omit<T, 'mods'> & { mods: NamedMod[] }> {
  const mods = modNames.map(([id, name]) => ({ id, name }));
  return servers.map((server) => ({ ...server, mods: server.mods.map((index) => mods[index]) }));
}
