/** A value that can be read at any time and watched for changes. */
export interface ReadableValue<T> {
  readonly value: T;
  /** Calls `listener` on every change. Returns a function that stops it. */
  subscribe(listener: (value: T) => void): () => void;
}

/** The writable side of a `ReadableValue`. Setting the value it already has notifies nobody. */
export class ValueStore<T> implements ReadableValue<T> {
  private readonly listeners = new Set<(value: T) => void>();

  constructor(
    private current: T,
    private readonly equal: (a: T, b: T) => boolean = Object.is,
  ) {}

  get value(): T {
    return this.current;
  }

  set(value: T): void {
    if (this.equal(this.current, value)) return;
    this.current = value;
    for (const listener of [...this.listeners]) listener(value);
  }

  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}
