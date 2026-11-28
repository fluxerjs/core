import { Collection } from './Collection.js';

/** Options for {@link LimitedCollection}. */
export interface LimitedCollectionOptions<K, V> {
  /**
   * Maximum number of entries. Values `<= 0` or `Infinity` mean unbounded.
   * @default Infinity
   */
  maxSize?: number;
  /** Called after an entry is evicted as least-recently-used to make room for a new key. */
  onEvict?: (key: K, value: V) => void;
}

function resolveMaxSize(maxSize: number | undefined): number {
  if (maxSize === undefined) return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(maxSize) || maxSize <= 0) return Number.POSITIVE_INFINITY;
  return Math.floor(maxSize);
}

/**
 * {@link Collection} with optional LRU eviction when a new key is inserted at capacity.
 * Reads and updates promote an entry to most-recently-used (bounded collections only),
 * so hot cache entries are not evicted ahead of cold ones.
 *
 * Construction is Map-safe: options are never passed to `super()`, so subclasses can call
 * `super({ maxSize, onEvict })` without Map treating the options object as an iterable.
 */
export class LimitedCollection<K, V> extends Collection<K, V> {
  readonly maxSize: number;
  readonly onEvict: ((key: K, value: V) => void) | null;

  /** Guard against re-entrant eviction while `onEvict` runs. */
  private _evicting = false;

  constructor(options: LimitedCollectionOptions<K, V> = {}) {
    super();
    this.maxSize = resolveMaxSize(options.maxSize);
    this.onEvict = options.onEvict ?? null;
  }

  /** Whether this collection enforces a finite capacity. */
  get bounded(): boolean {
    return Number.isFinite(this.maxSize);
  }

  /** Look up an entry, promoting it to most-recently-used when bounded. */
  override get(key: K): V | undefined {
    const value = super.get(key);
    if (value !== undefined && this.bounded && !this._evicting && this.size > 1) {
      // Reinsert at the tail (most-recently-used end).
      super.delete(key);
      super.set(key, value);
    }
    return value;
  }

  /**
   * Insert or update an entry. When at capacity and `key` is new, the
   * least-recently-used entry is removed and `onEvict` is invoked if set.
   */
  override set(key: K, value: V): this {
    if (this.bounded && this.size >= this.maxSize && !this.has(key) && !this._evicting) {
      const firstKey = this.keys().next().value as K | undefined;
      if (firstKey !== undefined) {
        const firstValue = super.get(firstKey)!;
        this._evicting = true;
        try {
          super.delete(firstKey);
          this.onEvict?.(firstKey, firstValue);
        } finally {
          this._evicting = false;
        }
      }
    }
    if (this.bounded && this.has(key)) super.delete(key);
    return super.set(key, value);
  }

  /**
   * Remove entries matching `filter` (or all if omitted). Returns count removed.
   * Does not invoke `onEvict` — callers that need cascade teardown should handle it.
   */
  sweep(filter?: (value: V, key: K) => boolean): number {
    let removed = 0;
    for (const [key, value] of this) {
      if (!filter || filter(value, key)) {
        this.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /** Clone into a new LimitedCollection with the same limits (no `onEvict` callback). */
  override clone(): LimitedCollection<K, V> {
    const out = new LimitedCollection<K, V>({ maxSize: this.maxSize });
    for (const [key, value] of this) out.set(key, value);
    return out;
  }
}
