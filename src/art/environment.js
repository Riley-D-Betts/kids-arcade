// Environments.
//
// The single biggest thing separating this from a prototype was that every
// game sat on the same infinite flat green disc under a flat blue rectangle.
// A flat plane gives a child no horizon, no depth, and no sense of place — the
// objects float in a void, and the void is the same void in all eight games.
//
// The direction here is layered paper-cutout depth, the way a pop-up book or a
// felt play-mat works: a graduated sky, two or three bands of hills receding
// into haze, a ground with a soft vignette that pulls the eye to the middle,
// and set dressing at the edges. It is cheap — a handful of flattened domes
// and two canvas gradients — and it does more for the look than anything else
// available at this budget.
//
// Every preset is a palette shift of the same construction, so eight games
// still read as one product.

import * as THREE from 'three';
import { PALETTE } from './palette.js';

/** Cached so eight games do not each build the same gradient. */
const gradientCache = new Map();

function gradientTexture(key, stops, { width = 4, height = 256 } = {}) {
  if (gradientCache.has(key)) return gradientCache.get(key);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, height);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  g.fillStyle = grad;
  g.fillRect(0, 0, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  gradientCache.set(key, tex);
  return tex;
}

/**
 * A radial vignette, painted onto the ground.
 *
 * Without it a large ground disc is a single flat colour across the whole
 * screen, which reads as emptiness. Darkening the rim by a few percent makes
 * the centre feel like a lit stage and gives the composition a middle.
 */
function vignetteTexture(inner, outer) {
  const key = `vig:${inner}:${outer}`;
  if (gradientCache.has(key)) return gradientCache.get(key);

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.55, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  gradientCache.set(key, tex);
  return tex;
}

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

/**
 * Mix toward the sky colour to fake aerial perspective. Distant hills losing
 * saturation is most of what makes layered depth read as distance rather than
 * as stacked shapes.
 */
function haze(color, skyColor, amount) {
  const a = new THREE.Color(color);
  const b = new THREE.Color(skyColor);
  return a.lerp(b, amount).getHex();
}

export const PRESETS = {
  /** Balloon Pop. Bright day, high horizon, soft hills far below. */
  meadow: {
    sky: [
      [0, '#5fc4f5'],
      [0.55, '#9fe0ff'],
      [1, '#dff4ff'],
    ],
    ground: PALETTE.grass,
    hills: [PALETTE.green, PALETTE.lime],
    // Low, so the game is sky with a strip of ground rather than a field.
    horizonY: -8.5,
  },

  /** Memory Match, Shape Sorter, Color Mixer. A warm play-mat interior. */
  playroom: {
    sky: [
      [0, '#a9dcf5'],
      [0.55, '#d9f0ff'],
      [1, '#fff2dc'],
    ],
    ground: 0x9dc47a,
    hills: [0x9ec97a, 0x86b465],
    horizonY: -0.02,
    mat: { color: 0xf0d9b4, rim: 0xd8b98a, radius: 11, z: 0.5 },
  },

  /** Counting Zoo. A farm paddock with a fence line. */
  paddock: {
    sky: [
      [0, '#7fd0f0'],
      [0.6, '#c4ecff'],
      [1, '#ecf9e8'],
    ],
    ground: 0x8fd45c,
    hills: [PALETTE.green, 0x6fbf46],
    horizonY: -0.02,
    // Bare earth against grass. A mat the same hue as the ground is not a mat.
    mat: { color: 0xd9b781, rim: 0xb08f5e, radius: 12, z: -0.5 },
  },

  /** Fish Catch. Seen through the glass: deep water, a sandy floor. */
  tank: {
    sky: [
      [0, '#0f6f9e'],
      [0.45, '#2ea8d8'],
      [1, '#6fd0ec'],
    ],
    ground: 0xe0c48f,
    hills: [0x2f8fb8, 0x2478a0],
    horizonY: -6.4,
  },

  /** Silly Drive. Late afternoon, warm and open. */
  countryside: {
    sky: [
      [0, '#68c8f2'],
      [0.5, '#b9e8ff'],
      [1, '#ffe9bd'],
    ],
    ground: 0x86cf55,
    hills: [0x63b843, 0x4f9c38],
    horizonY: 0,
  },
};

/**
 * Build a full environment: sky dome, hill bands, ground.
 *
 * @param {object} ctx the game ctx (for res, quality, world)
 * @param {keyof PRESETS} name
 * @param {{hills?: boolean, groundRadius?: number}} [opts]
 */
export function buildEnvironment(
  ctx,
  name,
  { hills = true, groundRadius = 70, vignette = true } = {},
) {
  const preset = PRESETS[name] ?? PRESETS.meadow;
  const group = new THREE.Group();
  group.name = 'environment';

  // --- sky ---------------------------------------------------------------
  // A large gradient PLANE, not a dome.
  //
  // A sphere maps the gradient onto latitude bands, so every colour stop
  // becomes a visible arc across the sky at any segment count that is
  // affordable — the first build of this showed a hard blue circle overhead.
  // A plane set well behind everything and generously oversized has no seams
  // and no edge the camera can reach.
  const skyTex = gradientTexture(`sky:${name}`, preset.sky);
  const sky = new THREE.Mesh(
    ctx.res.geo(new THREE.PlaneGeometry(560, 320)),
    ctx.res.mat(new THREE.MeshBasicMaterial({ map: skyTex, depthWrite: false })),
  );
  sky.position.set(0, 44, -175);
  sky.renderOrder = -100;
  group.add(sky);

  const skyHex = preset.sky[preset.sky.length - 1][1];

  // --- hills -------------------------------------------------------------
  // Two bands, each hazier and further back. Flattened domes, not geometry —
  // at this distance the silhouette is the entire point.
  if (hills && ctx.quality.decor) {
    preset.hills.forEach((color, band) => {
      const depth = -60 - band * 34;
      const tint = haze(color, skyHex, 0.28 + band * 0.26);
      const mat = ctx.res.mat(new THREE.MeshBasicMaterial({ color: tint }));
      const geo = ctx.res.geo(new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2));

      const count = 5 - band;
      for (let i = 0; i < count; i++) {
        const hill = new THREE.Mesh(geo, mat);
        const spread = 150;
        hill.position.set(
          -spread / 2 + (i / Math.max(1, count - 1)) * spread + ctx.rng.range(-12, 12),
          preset.horizonY - 1,
          depth,
        );
        hill.scale.set(
          ctx.rng.range(30, 52),
          ctx.rng.range(9, 17) - band * 2,
          20,
        );
        group.add(hill);
      }
    });
  }

  // --- ground ------------------------------------------------------------
  //
  // Flat colour, always. The first version painted a radial vignette here to
  // pull the eye inward, and it failed in both directions: with a horizon
  // camera you see the darkened rim edge-on as a hard stripe, and with a
  // top-down camera the darkened region covers most of the screen and the
  // whole game turns into a murky field. Depth comes from the hills and the
  // mat instead, which are objects rather than a paint effect.
  const ground = new THREE.Mesh(
    ctx.res.geo(new THREE.CircleGeometry(groundRadius, 56)),
    ctx.res.mat(new THREE.MeshLambertMaterial({ color: preset.ground })),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = preset.horizonY;
  ground.receiveShadow = true;
  group.add(ground);

  // --- play mat ----------------------------------------------------------
  //
  // A bounded surface under the toys, for the games whose camera looks down at
  // a table. Without it the play area is an infinite field and there is
  // nothing to say where the game is — the objects sit on nowhere. With it the
  // toys sit ON something, the horizon shows beyond its edge, and the
  // composition has a foreground, a subject and a background.
  let mat = null;
  if (preset.mat) {
    mat = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(preset.mat.radius, 48)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: preset.mat.color })),
    );
    mat.rotation.x = -Math.PI / 2;
    mat.position.set(0, preset.horizonY + 0.02, preset.mat.z ?? 0);
    mat.receiveShadow = true;
    group.add(mat);

    // A rim, so the mat reads as a physical object with thickness rather than
    // as a differently-coloured patch of the same ground.
    const rim = new THREE.Mesh(
      ctx.res.geo(new THREE.TorusGeometry(preset.mat.radius, 0.22, 8, 48)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: preset.mat.rim })),
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.copy(mat.position);
    group.add(rim);
  }

  ctx.world.add(group);
  return { group, ground, sky, mat, preset };
}

/**
 * Scatter set dressing around the play area.
 *
 * Placed in a ring with a hole in the middle, so it frames the action rather
 * than sitting in front of it — a child must never have to look past a bush to
 * see the thing they are meant to touch.
 */
export function scatterProps(ctx, { count = 14, inner = 12, outer = 34, y = 0, build }) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + ctx.rng.range(-0.2, 0.2);
    const r = ctx.rng.range(inner, outer);
    const prop = build(i);
    if (!prop) continue;
    prop.position.set(Math.cos(a) * r, y, Math.sin(a) * r - 6);
    const s = ctx.rng.range(0.75, 1.35);
    prop.scale.setScalar(s);
    prop.rotation.y = ctx.rng.range(0, Math.PI * 2);
    ctx.world.add(prop);
    out.push(prop);
  }
  return out;
}

/** A simple bush or tree, for scatterProps. */
export function makeShrub(ctx, geo, mats, kind = 'bush') {
  const g = new THREE.Group();
  if (kind === 'tree') {
    const trunk = new THREE.Mesh(geo.trunk, mats.trunk);
    trunk.position.y = 0.9;
    g.add(trunk);
    const crown = new THREE.Mesh(geo.crown, mats.leaf);
    crown.position.y = 2.1;
    crown.castShadow = true;
    g.add(crown);
  } else {
    for (let i = 0; i < 3; i++) {
      const lump = new THREE.Mesh(geo.crown, mats.leaf);
      lump.position.set((i - 1) * 0.55, 0.35 + (i === 1 ? 0.2 : 0), 0);
      lump.scale.setScalar(0.5 + (i === 1 ? 0.16 : 0));
      lump.castShadow = true;
      g.add(lump);
    }
  }
  return g;
}

export { gradientTexture, vignetteTexture, haze };
