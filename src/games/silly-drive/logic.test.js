import { describe, it, expect } from 'vitest';
import {
  KNOBS,
  knobsFor,
  centreX,
  createSteering,
  stepCar,
  propOffset,
  createJar,
  STEER_SURFACE_TOP,
  HELD_FALLBACK_S,
  JAR_CAPACITY,
} from './logic.js';

const LAYOUT = { w: 1000, h: 800 };
const belowSurface = LAYOUT.h * STEER_SURFACE_TOP + 10;

describe('knobs', () => {
  it('every table covers every rung', () => {
    const lengths = Object.values(KNOBS).map((t) => t.length);
    expect(new Set(lengths).size).toBe(1);
  });

  it('gets harder in the right direction', () => {
    const easy = knobsFor(0);
    const hard = knobsFor(4);
    expect(hard.speed).toBeGreaterThan(easy.speed);
    expect(hard.roadWidth).toBeLessThan(easy.roadWidth);
    expect(hard.starCollectRadius).toBeLessThan(easy.starCollectRadius);
    expect(hard.steerAssist).toBeLessThan(easy.steerAssist);
  });

  it('the assist reaches exactly zero at the top', () => {
    expect(knobsFor(4).steerAssist).toBe(0);
  });

  it('clamps levels outside the table', () => {
    expect(knobsFor(-3)).toEqual(knobsFor(0));
    expect(knobsFor(99)).toEqual(knobsFor(KNOBS.speed.length - 1));
  });
});

describe('exactly one pointer steers', () => {
  it('the newest press takes control from an earlier one', () => {
    // A palm, a thumb on the bezel, or a finger simply left on the glass would
    // otherwise hold the wheel for the whole session while the child's other
    // finger does nothing — worse than losing, because nothing explains it.
    const s = createSteering();
    s.press(1, 200, belowSurface, LAYOUT, 0);
    expect(s.pointerId).toBe(1);
    s.press(2, 700, belowSurface, LAYOUT, 0.5);
    expect(s.pointerId).toBe(2);
  });

  it('ignores moves from any pointer that is not in control', () => {
    const s = createSteering();
    s.press(1, 500, belowSurface, LAYOUT, 0);
    s.move(9, 900); // a stray finger dragging elsewhere
    s.tick(1, 0.1, null, LAYOUT);
    expect(s.steer).toBeCloseTo(0, 3);
  });

  it('ignores presses above the steering surface', () => {
    // The top of the screen is where the home button lives.
    const s = createSteering();
    expect(s.press(1, 500, LAYOUT.h * STEER_SURFACE_TOP - 5, LAYOUT, 0)).toBe(false);
    expect(s.pointerId).toBeNull();
  });

  it('releasing a pointer that is not in control changes nothing', () => {
    const s = createSteering();
    s.press(1, 500, belowSurface, LAYOUT, 0);
    s.release(7);
    expect(s.pointerId).toBe(1);
  });

  it('steer eases back to zero after the finger lifts', () => {
    const s = createSteering();
    s.press(1, 500, belowSurface, LAYOUT, 0);
    s.move(1, 700);
    s.tick(0.5, 0.5, null, LAYOUT);
    expect(Math.abs(s.steer)).toBeGreaterThan(0.2);

    s.release(1);
    for (let i = 0; i < 200; i++) s.tick(0.016, 1 + i * 0.016, null, LAYOUT);
    expect(s.steer).toBe(0);
  });
});

describe('steering response', () => {
  it('has a dead zone, so a shaky finger does not twitch the car', () => {
    const s = createSteering();
    s.press(1, 500, belowSurface, LAYOUT, 0);
    s.move(1, 505);
    s.tick(1, 0.1, null, LAYOUT);
    expect(Math.abs(s.steer)).toBeLessThan(0.05);
  });

  it('is signed correctly and clamps to full lock', () => {
    const right = createSteering();
    right.press(1, 500, belowSurface, LAYOUT, 0);
    right.move(1, 5000);
    for (let i = 0; i < 60; i++) right.tick(0.016, 0.1, null, LAYOUT);
    expect(right.steer).toBeGreaterThan(0.9);
    expect(right.steer).toBeLessThanOrEqual(1.0001);

    const left = createSteering();
    left.press(1, 500, belowSurface, LAYOUT, 0);
    left.move(1, -5000);
    for (let i = 0; i < 60; i++) left.tick(0.016, 0.1, null, LAYOUT);
    expect(left.steer).toBeLessThan(-0.9);
  });
});

describe('the held-side fallback', () => {
  const outerLeft = { x: LAYOUT.w * 0.1 };

  it('steers for a child who presses instead of dragging', () => {
    const s = createSteering();
    s.press(1, outerLeft.x, belowSurface, LAYOUT, 0);
    for (let i = 0; i < 40; i++) s.tick(0.016, 0.1 + i * 0.016, outerLeft, LAYOUT);
    expect(s.steer).toBeLessThan(-0.1);
  });

  it('expires, so a forgotten finger cannot steer forever', () => {
    const s = createSteering();
    s.press(1, outerLeft.x, belowSurface, LAYOUT, 0);
    for (let i = 0; i < 40; i++) s.tick(0.016, 0.1 + i * 0.016, outerLeft, LAYOUT);
    expect(s.steer).toBeLessThan(-0.1);

    // Past the window, it must let go.
    for (let i = 0; i < 400; i++) {
      s.tick(0.016, HELD_FALLBACK_S + 1 + i * 0.016, outerLeft, LAYOUT);
    }
    expect(Math.abs(s.steer)).toBeLessThan(0.02);
  });

  it('does not apply to a finger resting in the middle of the screen', () => {
    const middle = { x: LAYOUT.w / 2 };
    const s = createSteering();
    s.press(1, middle.x, belowSurface, LAYOUT, 0);
    for (let i = 0; i < 60; i++) s.tick(0.016, 0.1 + i * 0.016, middle, LAYOUT);
    expect(Math.abs(s.steer)).toBeLessThan(0.02);
  });
});

describe('the car cannot fail', () => {
  const knobs = knobsFor(0);

  it('drives itself down the road with no input at all', () => {
    // The whole game must work for a child who never touches the screen.
    let x = 6;
    let travelled = 0;
    for (let i = 0; i < 600; i++) {
      travelled += knobs.speed * 0.016;
      const centre = centreX(travelled, knobs.curveAmplitude);
      x = stepCar(x, 0.016, 0, centre, knobs).x;
    }
    const centre = centreX(travelled, knobs.curveAmplitude);
    expect(Math.abs(x - centre)).toBeLessThan(knobs.roadWidth / 2);
  });

  it('never leaves the road, even at full lock forever', () => {
    let x = 0;
    let travelled = 0;
    for (let i = 0; i < 3000; i++) {
      travelled += knobs.speed * 0.016;
      const centre = centreX(travelled, knobs.curveAmplitude);
      const r = stepCar(x, 0.016, 1, centre, knobs);
      x = r.x;
      // The shoulder is a spring, never a wall — the car slows but never stops.
      expect(Math.abs(x - centre)).toBeLessThan(knobs.roadWidth);
    }
  });

  it('reports the shoulder so dust and rumble can fire', () => {
    const knobsHard = knobsFor(4);
    let x = 0;
    let onShoulder = false;
    for (let i = 0; i < 400; i++) {
      const r = stepCar(x, 0.016, 1, 0, knobsHard);
      x = r.x;
      onShoulder = onShoulder || r.onShoulder;
    }
    expect(onShoulder).toBe(true);
  });
});

describe('props are never on the road', () => {
  it('sit outside the drivable band at every level', () => {
    // This is why the game needs no collision test at all.
    for (let level = 0; level < KNOBS.speed.length; level++) {
      const knobs = knobsFor(level);
      const driveable = knobs.roadWidth / 2;
      for (let hash = 0; hash < 200; hash++) {
        expect(Math.abs(propOffset(hash, knobs)), `level ${level} hash ${hash}`).toBeGreaterThan(
          driveable,
        );
      }
    }
  });

  it('uses both sides of the road', () => {
    const knobs = knobsFor(2);
    const sides = new Set();
    for (let hash = 0; hash < 40; hash++) sides.add(Math.sign(propOffset(hash, knobs)));
    expect(sides.size).toBe(2);
  });
});

describe('the centreline', () => {
  it('stays within a sane band, so the road never wanders off-world', () => {
    const knobs = knobsFor(4);
    for (let s = 0; s < 20000; s += 7) {
      expect(Math.abs(centreX(s, knobs.curveAmplitude))).toBeLessThan(8);
    }
  });

  it('is smooth — no jumps between adjacent samples', () => {
    const knobs = knobsFor(4);
    let previous = centreX(0, knobs.curveAmplitude);
    for (let s = 0.5; s < 4000; s += 0.5) {
      const v = centreX(s, knobs.curveAmplitude);
      expect(Math.abs(v - previous)).toBeLessThan(0.5);
      previous = v;
    }
  });
});

describe('the star jar', () => {
  it('fills, fires the silly event, and empties', () => {
    const jar = createJar();
    for (let i = 0; i < JAR_CAPACITY - 1; i++) expect(jar.add()).toBe(false);
    expect(jar.add()).toBe(true);
    expect(jar.held).toBe(0);
  });

  it('never gets stuck full', () => {
    const jar = createJar();
    for (let i = 0; i < 300; i++) jar.add();
    expect(jar.held).toBeLessThan(JAR_CAPACITY);
  });
});
