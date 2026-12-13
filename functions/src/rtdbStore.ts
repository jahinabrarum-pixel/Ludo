export interface TransactionResult<T> {
  committed: boolean;
  value: T | null;
}

export interface RtdbStore {
  get<T = unknown>(path: string): Promise<T | null>;
  set(path: string, value: unknown): Promise<void>;
  update(path: string, updates: Record<string, unknown>): Promise<void>;
  remove(path: string): Promise<void>;
  transaction<T = unknown>(
    path: string,
    updater: (current: T | null) => T | undefined
  ): Promise<TransactionResult<T>>;
}

function deepClone<T>(val: T): T {
  if (val === null || val === undefined) return val;
  return JSON.parse(JSON.stringify(val)) as T;
}

function stripUndefined(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefined(item));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out;
  }
  return val;
}

export class InMemoryRtdbStore implements RtdbStore {
  private root: Record<string, unknown> = {};
  private listeners = new Set<(changedPaths: string[]) => void>();

  public subscribe(listener: (changedPaths: string[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(paths: string[]) {
    for (const fn of this.listeners) {
      try {
        fn(paths);
      } catch {
        // ignore listener errors
      }
    }
  }

  private splitPath(path: string): string[] {
    return path.split('/').filter(Boolean);
  }

  private readRaw(segments: string[]): unknown {
    let curr: unknown = this.root;
    for (const seg of segments) {
      if (curr === null || curr === undefined || typeof curr !== 'object') {
        return null;
      }
      curr = (curr as Record<string, unknown>)[seg];
    }
    return curr === undefined ? null : deepClone(curr);
  }

  private writeRaw(segments: string[], value: unknown): void {
    const clean = stripUndefined(deepClone(value));
    if (segments.length === 0) {
      this.root = (clean && typeof clean === 'object' ? clean : {}) as Record<string, unknown>;
      return;
    }
    if (clean === null) {
      this.deleteRaw(segments);
      return;
    }
    let curr: Record<string, unknown> = this.root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      if (!curr[seg] || typeof curr[seg] !== 'object' || Array.isArray(curr[seg])) {
        curr[seg] = {};
      }
      curr = curr[seg] as Record<string, unknown>;
    }
    curr[segments[segments.length - 1]] = clean;
  }

  private deleteRaw(segments: string[]): void {
    if (segments.length === 0) {
      this.root = {};
      return;
    }
    let curr: unknown = this.root;
    for (let i = 0; i < segments.length - 1; i++) {
      if (!curr || typeof curr !== 'object') return;
      curr = (curr as Record<string, unknown>)[segments[i]];
    }
    if (curr && typeof curr === 'object') {
      delete (curr as Record<string, unknown>)[segments[segments.length - 1]];
    }
  }

  public async get<T = unknown>(path: string): Promise<T | null> {
    return this.readRaw(this.splitPath(path)) as T | null;
  }

  public async set(path: string, value: unknown): Promise<void> {
    this.writeRaw(this.splitPath(path), value);
    this.emit([path]);
  }

  public async update(path: string, updates: Record<string, unknown>): Promise<void> {
    const base = this.splitPath(path);
    const touched: string[] = [];
    for (const [subPath, val] of Object.entries(updates)) {
      const fullSegments = [...base, ...this.splitPath(subPath)];
      if (val === null || val === undefined) {
        this.deleteRaw(fullSegments);
      } else {
        this.writeRaw(fullSegments, val);
      }
      touched.push('/' + fullSegments.join('/'));
    }
    this.emit(touched);
  }

  public async remove(path: string): Promise<void> {
    this.deleteRaw(this.splitPath(path));
    this.emit([path]);
  }

  public async transaction<T = unknown>(
    path: string,
    updater: (current: T | null) => T | undefined
  ): Promise<TransactionResult<T>> {
    const segments = this.splitPath(path);
    const current = this.readRaw(segments) as T | null;
    const next = updater(current);
    if (next === undefined) {
      return { committed: false, value: current };
    }
    this.writeRaw(segments, next);
    this.emit([path]);
    return { committed: true, value: deepClone(next) };
  }
}
