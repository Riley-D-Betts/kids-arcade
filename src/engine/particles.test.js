import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createParticles } from './particles.js';
import { createCameraFx, MAX_AMPLITUDE } from './camera-fx.js';

const at = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tier = (particleBudget) => ({ particleBudget });

describe('particle pools', () => {
  it('sizes both pools from the quality budget', () => {
    const high = createParticles({ quality: tier(1200) });
    const low = createParticles({ quality: tier(300) });
    expect(high.capacity.spark).toBe(1200);
    expect(low.capacity.spark).toBeLessThan(high.capacity.spark);
    expect(low.capacity.flake).toBeLessThan(high.capacity.flake);
  });

  it('keeps a floor so a LOW tier still has something to celebrate with', () => {
    const tiny = createParticles({ quality: tier(1) });
    expect(tiny.capacity.spark).toBeGreaterThanOrEqual(120);
    expect(tiny.capacity.flake).toBeGreaterThanOrEqual(60);
  });

  it('emitting makes particles live', () => {
    const p = createParticles({ quality: tier(1200) });
    expect(p.live).toBe(0);
    p.sparks({ position: at(0, 2, 0), count: 40 });
    p.update(0.016);
    expect(p.live).toBe(40);
  });

  it('particles die once their life runs out', () => {
    const p = createParticles({ quality: tier(1200) });
    p.sparks({ position: at(), count: 20, life: 0.2 });
    p.update(0.016);
    expect(p.live).toBeGreaterThan(0);
    // maxLife is randomised up to 1.6x, so run well past the nominal life.
    for (let i = 0; i < 60; i++) p.update(0.016);
    expect(p.live).toBe(0);
  });

  it('an over-capacity burst recycles instead of dropping the emission', () => {
    // A burst that silently thins out reads as the app stuttering, which is
    // worse than recycling the oldest particles.
    const p = createParticles({ quality: tier(200) });
    p.sparks({ position: at(), count: 500 });
    p.update(0.016);
    expect(p.live).toBe(p.capacity.spark);
  });

  it('flake and spark pools are independent', () => {
    const p = createParticles({ quality: tier(1200) });
    p.burst({ position: at(), count: 30 });
    p.update(0.016);
    const afterFlake = p.live;
    p.sparks({ position: at(), count: 50 });
    p.update(0.016);
    expect(p.live).toBeGreaterThan(afterFlake);
  });

  it('clear kills everything without disposing the pools', () => {
    const p = createParticles({ quality: tier(1200) });
    p.sparks({ position: at(), count: 100 });
    p.update(0.016);
    expect(p.live).toBeGreaterThan(0);

    p.clear();
    expect(p.live).toBe(0);
    // Still usable afterwards — a game switch must not break the shared pool.
    p.sparks({ position: at(), count: 10 });
    p.update(0.016);
    expect(p.live).toBe(10);
  });

  it('materials must not set vertexColors', () => {
    // REGRESSION. `vertexColors: true` defines USE_COLOR, which makes the
    // shader multiply by a per-vertex `color` attribute these geometries do
    // not have. An unbound WebGL attribute reads as (0,0,0), so every particle
    // renders black — and on the additive spark pool black is exactly
    // invisible. The system reported 1200 live particles and drew nothing.
    const p = createParticles({ quality: tier(1200) });
    for (const mesh of p.group.children) {
      expect(mesh.material.vertexColors).toBe(false);
      // instanceColor alone is what enables per-instance tint.
      expect(mesh.instanceColor).not.toBeNull();
    }
  });

  it('pools are marked shared so teardown leaves them alone', () => {
    const p = createParticles({ quality: tier(1200) });
    for (const mesh of p.group.children) {
      expect(mesh.userData.shared).toBe(true);
    }
  });

  it('accepts a colour array and a single colour', () => {
    const p = createParticles({ quality: tier(1200) });
    expect(() => p.sparks({ position: at(), count: 5, color: 0xff0000 })).not.toThrow();
    expect(() => p.sparks({ position: at(), count: 5, color: [0xff0000, 0x00ff00] })).not.toThrow();
  });
});

describe('camera shake', () => {
  const makeWorld = () => {
    const world = new THREE.Group();
    world.position.set(1, 2, 3);
    return world;
  };

  it('never exceeds the maximum amplitude', () => {
    // On a tablet held close, a screen that lurches is not exciting — it is
    // alarming, and genuinely nauseating.
    const world = makeWorld();
    const fx = createCameraFx({ world });
    fx.shake(99, 200, 0);
    for (let i = 0; i < 10; i++) {
      fx.update(0.016);
      expect(Math.abs(world.position.x - 1)).toBeLessThanOrEqual(MAX_AMPLITUDE);
      expect(Math.abs(world.position.y - 2)).toBeLessThanOrEqual(MAX_AMPLITUDE);
    }
  });

  it('rapid repeats reinforce rather than stack into something violent', () => {
    const world = makeWorld();
    const fx = createCameraFx({ world });
    for (let i = 0; i < 20; i++) fx.shake(1, 200, i * 5);
    for (let i = 0; i < 5; i++) {
      fx.update(0.016);
      expect(Math.abs(world.position.x - 1)).toBeLessThanOrEqual(MAX_AMPLITUDE);
    }
  });

  it('restores the exact original position when it settles', () => {
    const world = makeWorld();
    const fx = createCameraFx({ world });
    fx.shake(0.5, 100, 0);
    for (let i = 0; i < 30; i++) fx.update(0.016);
    expect(fx.active).toBe(false);
    expect(world.position.toArray()).toEqual([1, 2, 3]);
  });

  it('never touches z, so picking depth is unaffected', () => {
    const world = makeWorld();
    const fx = createCameraFx({ world });
    fx.shake(1, 200, 0);
    for (let i = 0; i < 6; i++) {
      fx.update(0.016);
      expect(world.position.z).toBe(3);
    }
  });

  it('does nothing at all under reduced motion', () => {
    const world = makeWorld();
    const fx = createCameraFx({ world, reducedMotion: true });
    fx.shake(1, 300, 0);
    for (let i = 0; i < 10; i++) fx.update(0.016);
    expect(world.position.toArray()).toEqual([1, 2, 3]);
    expect(fx.active).toBe(false);
  });

  it('is a no-op with no world group', () => {
    const fx = createCameraFx({});
    expect(() => {
      fx.shake(1, 100, 0);
      fx.update(0.016);
    }).not.toThrow();
  });
});
