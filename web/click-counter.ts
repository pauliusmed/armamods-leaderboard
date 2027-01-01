/**
 * @file click-counter.ts
 * @description Vieno egzemplioriaus Durable Object afiliacijos click
 * skaitikliams. KV get→put schema lenktynėse prarasdavo inkrementus;
 * DO serializuoja visus rašymus ir yra vienintelis tiesos šaltinis.
 * Legacy KV reikšmės perduodamos kaip `seed` tik trūkstamiems raktams.
 */

interface ClickCounterStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

interface ClickCounterState {
  storage: ClickCounterStorage;
  blockConcurrencyWhile?: (fn: () => Promise<void>) => Promise<void>;
}

const COUNTS_KEY = 'counts';

function sanitizeCounts(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const n = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(n)) out[key] = Math.trunc(n);
  }
  return out;
}

export class ClickCounter {
  private readonly state: ClickCounterState;
  private counts: Record<string, number> | null = null;
  private loadPromise: Promise<Record<string, number>> | null = null;

  constructor(state: ClickCounterState) {
    this.state = state;
    // Išankstinis įkėlimas po concurrency gate (po eviction/restart nė vienas
    // fetch nepersipina su pradiniu storage skaitymu). Klaida čia tik
    // loguojama — load() ją valdo ir leidžia pakartoti kitame fetch'e.
    state.blockConcurrencyWhile?.(async () => {
      try {
        await this.load();
      } catch (err) {
        console.error('[ClickCounter] initial load failed, will retry on fetch', err);
      }
    });
  }

  private load(): Promise<Record<string, number>> {
    if (this.counts) return Promise.resolve(this.counts);
    // Bendras promise: lygiagretūs load() kvietimai negali sukurti dviejų
    // skirtingų counts objektų ir prarasti vienas kito inkrementų.
    // Rejection'as promise'o NEcache'ina — kitame kvietime bandoma iš naujo.
    this.loadPromise ??= this.state.storage
      .get<unknown>(COUNTS_KEY)
      .then((raw) => {
        this.counts = sanitizeCounts(raw);
        return this.counts;
      })
      .catch((err: unknown) => {
        this.loadPromise = null;
        throw err;
      });
    return this.loadPromise;
  }

  /** Seed'inami tik trūkstami raktai — esami DO skaitikliai niekada neperrašomi. */
  private seed(counts: Record<string, number>, seed: unknown): void {
    if (!seed || typeof seed !== 'object') return;
    for (const [key, value] of Object.entries(seed as Record<string, unknown>)) {
      const n = typeof value === 'number' ? value : Number(value);
      if (!(key in counts) && Number.isFinite(n)) counts[key] = Math.trunc(n);
    }
  }

  private async persist(counts: Record<string, number>): Promise<void> {
    await this.state.storage.put(COUNTS_KEY, { ...counts });
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const counts = await this.load();

    if (request.method === 'POST' && pathname === '/increment') {
      let body: { key?: unknown; dayKey?: unknown; seed?: unknown };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
      }
      const key = String(body.key ?? '');
      const dayKey = String(body.dayKey ?? '');
      if (!key || !dayKey) {
        return Response.json({ error: 'key and dayKey required' }, { status: 400 });
      }
      this.seed(counts, body.seed);
      counts[key] = (counts[key] ?? 0) + 1;
      counts[dayKey] = (counts[dayKey] ?? 0) + 1;
      const result = { count: counts[key], dayCount: counts[dayKey] };
      await this.persist(counts);
      return Response.json(result);
    }

    if (pathname === '/counts') {
      if (request.method === 'POST') {
        let seed: unknown;
        try {
          seed = ((await request.json()) as { seed?: unknown })?.seed;
        } catch {
          seed = undefined;
        }
        const before = Object.keys(counts).length;
        this.seed(counts, seed);
        if (Object.keys(counts).length !== before) await this.persist(counts);
      }
      return Response.json({ ...counts });
    }

    return Response.json({ error: 'Not found' }, { status: 404 });
  }
}
