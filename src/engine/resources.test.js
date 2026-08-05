import { describe, it, expect, vi } from 'vitest';
import { createResourcePool } from './resources.js';

const fake = () => ({ disposed: false, dispose() { this.disposed = true; } });

describe('createResourcePool', () => {
  it('disposes everything it tracked', () => {
    const pool = createResourcePool('t');
    const items = [fake(), fake(), fake()];
    pool.geo(items[0]);
    pool.mat(items[1]);
    pool.tex(items[2]);

    expect(pool.size).toBe(3);
    pool.disposeAll();

    expect(items.every((i) => i.disposed)).toBe(true);
    expect(pool.size).toBe(0);
  });

  it('returns the tracked item so it can wrap a constructor', () => {
    const pool = createResourcePool('t');
    const geo = fake();
    expect(pool.geo(geo)).toBe(geo);
  });

  it('tracks each item once even if registered twice', () => {
    const pool = createResourcePool('t');
    const geo = fake();
    pool.geo(geo);
    pool.own(geo);
    expect(pool.size).toBe(1);
  });

  it('is idempotent', () => {
    const pool = createResourcePool('t');
    const item = { count: 0, dispose() { this.count++; } };
    pool.own(item);
    pool.disposeAll();
    pool.disposeAll();
    expect(item.count).toBe(1);
  });

  it('a throwing dispose does not strand the rest', () => {
    // The whole point of the ledger: one bad actor must not leak everything
    // registered after it.
    const pool = createResourcePool('t');
    const before = fake();
    const after = fake();
    pool.own(before);
    pool.own({ dispose() { throw new Error('boom'); } });
    pool.own(after);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    pool.disposeAll();
    warn.mockRestore();

    expect(before.disposed).toBe(true);
    expect(after.disposed).toBe(true);
  });

  it('removes listeners at teardown', () => {
    const pool = createResourcePool('t');
    const target = new EventTarget();
    let hits = 0;
    pool.listener(target, 'ping', () => hits++);

    target.dispatchEvent(new Event('ping'));
    expect(hits).toBe(1);

    pool.disposeAll();
    target.dispatchEvent(new Event('ping'));
    expect(hits).toBe(1);
  });

  it('supports removing a listener early', () => {
    const pool = createResourcePool('t');
    const target = new EventTarget();
    let hits = 0;
    const off = pool.listener(target, 'ping', () => hits++);
    off();
    target.dispatchEvent(new Event('ping'));
    expect(hits).toBe(0);
  });

  it('runs onDispose callbacks before disposing resources', () => {
    // A tween cancelling itself may still touch a material, so the material
    // must not be disposed yet.
    const pool = createResourcePool('t');
    const order = [];
    pool.own({ dispose: () => order.push('resource') });
    pool.onDispose(() => order.push('callback'));
    pool.disposeAll();
    expect(order).toEqual(['callback', 'resource']);
  });

  it('a throwing onDispose callback does not stop disposal', () => {
    const pool = createResourcePool('t');
    const item = fake();
    pool.onDispose(() => { throw new Error('boom'); });
    pool.own(item);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    pool.disposeAll();
    warn.mockRestore();

    expect(item.disposed).toBe(true);
  });

  it('disposes immediately and warns if a resource arrives after teardown', () => {
    // This is a stray timer or a late promise outliving its game. Leaking it
    // silently is how a slow drift becomes a jetsam.
    const pool = createResourcePool('late');
    pool.disposeAll();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const item = fake();
    pool.geo(item);
    warn.mockRestore();

    expect(item.disposed).toBe(true);
    expect(pool.size).toBe(0);
  });

  it('runs an onDispose registered after teardown immediately', () => {
    const pool = createResourcePool('t');
    pool.disposeAll();
    let ran = false;
    pool.onDispose(() => { ran = true; });
    expect(ran).toBe(true);
  });

  it('ignores things with no dispose method', () => {
    const pool = createResourcePool('t');
    pool.own({ notDisposable: true });
    pool.own(null);
    expect(pool.size).toBe(0);
    expect(() => pool.disposeAll()).not.toThrow();
  });
});
