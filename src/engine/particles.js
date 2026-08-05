// One pooled particle system, shared by every game.
//
// Two InstancedMesh pools:
//   flake — opaque Lambert boxes. Confetti, splashes, dust, crumbs.
//   spark — additive unlit spheres. Fireworks, sparkles, glints.
//
// THREE.Points is banned in this project and this is the replacement. Point
// sprites are culled when their CENTRE leaves the viewport, so a firework
// visibly loses its outer particles at the screen edges — which is exactly
// where children aim — and Apple's GPUs additionally cap gl_PointSize, so a
// close burst stops growing. Instanced meshes have neither problem, share one
// pre-compiled program, and let a single pool serve all eight games.
//
// Nothing here allocates during play. Both pools are sized once from the
// quality tier and then reused.

import * as THREE from 'three';

const GRAVITY = -9.5;
const DUMMY = new THREE.Object3D();
const COLOR = new THREE.Color();

function makePool({ geometry, material, capacity }) {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  mesh.frustumCulled = false; // one draw call; the pool spans the whole scene
  mesh.count = capacity;
  mesh.userData.shared = true;

  const parts = Array.from({ length: capacity }, () => ({
    alive: false,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    life: 0,
    maxLife: 1,
    size: 1,
    spin: 0,
    rot: 0,
    drag: 0.02,
    gravity: 1,
  }));

  return { mesh, parts, cursor: 0, capacity };
}

export function createParticles({ quality, res }) {
  const budget = quality?.particleBudget ?? 1200;
  const flakeCap = Math.max(60, Math.round(budget * 0.34));
  const sparkCap = Math.max(120, budget);

  // NO `vertexColors: true` on either material, deliberately.
  //
  // It looks like the right flag for per-instance colour and it is not. It
  // defines USE_COLOR, which makes the shader do `vColor *= color` against a
  // per-VERTEX attribute these geometries do not have — and an unbound WebGL
  // attribute reads as (0,0,0), so every particle renders black. On the
  // additive spark pool black is exactly invisible, so the system runs
  // perfectly, reports 1200 live particles, and draws nothing at all.
  //
  // Assigning instanceColor is sufficient on its own: three sets
  // USE_INSTANCING_COLOR from `object.instanceColor !== null`, and that alone
  // initialises vColor to white before multiplying by the instance colour.
  const flakeGeo = new THREE.BoxGeometry(1, 1, 0.35);
  const flakeMat = new THREE.MeshLambertMaterial();
  const sparkGeo = new THREE.SphereGeometry(0.5, 6, 4);
  const sparkMat = new THREE.MeshBasicMaterial({
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });

  const flake = makePool({ geometry: flakeGeo, material: flakeMat, capacity: flakeCap });
  const spark = makePool({ geometry: sparkGeo, material: sparkMat, capacity: sparkCap });

  const group = new THREE.Group();
  group.name = 'particles';
  group.add(flake.mesh, spark.mesh);

  // Everything starts hidden rather than at the origin, where a pile of
  // unused instances would sit as a visible clump.
  for (const pool of [flake, spark]) {
    DUMMY.position.set(0, -9999, 0);
    DUMMY.scale.setScalar(0.0001);
    DUMMY.updateMatrix();
    for (let i = 0; i < pool.capacity; i++) pool.mesh.setMatrixAt(i, DUMMY.matrix);
    pool.mesh.instanceMatrix.needsUpdate = true;
  }

  res?.onDispose(() => {
    flakeGeo.dispose();
    flakeMat.dispose();
    sparkGeo.dispose();
    sparkMat.dispose();
    flake.mesh.dispose();
    spark.mesh.dispose();
  });

  /**
   * Claim a slot and return its INDEX. When the pool is full the oldest slot
   * is recycled rather than dropping the emission — a burst that silently
   * thins out reads as the app stuttering rather than as a design choice.
   *
   * Returns the index, not the object: looking the index up afterwards with
   * parts.indexOf() would make a 1200-spark burst quadratic, which is 1.4M
   * comparisons in a single frame on the exact frame that is already the
   * heaviest one in the game.
   */
  function claim(pool) {
    for (let n = 0; n < pool.capacity; n++) {
      const i = (pool.cursor + n) % pool.capacity;
      if (!pool.parts[i].alive) {
        pool.cursor = (i + 1) % pool.capacity;
        return i;
      }
    }
    const i = pool.cursor;
    pool.cursor = (i + 1) % pool.capacity;
    return i;
  }

  function emit(pool, opts) {
    const {
      position,
      count = 12,
      color = 0xffffff,
      speed = 4,
      spread = 1,
      size = 0.16,
      life = 0.9,
      gravity = 1,
      drag = 0.02,
      spin = 6,
      direction = null,
    } = opts;

    for (let i = 0; i < count; i++) {
      const index = claim(pool);
      const p = pool.parts[index];
      p.alive = true;
      p.x = position.x;
      p.y = position.y;
      p.z = position.z;

      // Random point on a sphere, biased toward `direction` when supplied.
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      let dx = Math.sin(phi) * Math.cos(theta);
      let dy = Math.cos(phi);
      let dz = Math.sin(phi) * Math.sin(theta);
      if (direction) {
        dx = dx * spread + direction.x;
        dy = dy * spread + direction.y;
        dz = dz * spread + direction.z;
        const len = Math.hypot(dx, dy, dz) || 1;
        dx /= len;
        dy /= len;
        dz /= len;
      }

      const v = speed * (0.55 + Math.random() * 0.75);
      p.vx = dx * v;
      p.vy = dy * v;
      p.vz = dz * v;
      p.life = 0;
      p.maxLife = life * (0.7 + Math.random() * 0.6);
      p.size = size * (0.7 + Math.random() * 0.7);
      p.spin = (Math.random() - 0.5) * spin;
      p.rot = Math.random() * Math.PI;
      p.drag = drag;
      p.gravity = gravity;

      const c = Array.isArray(color) ? color[(Math.random() * color.length) | 0] : color;
      COLOR.set(c);
      pool.mesh.instanceColor.setXYZ(index, COLOR.r, COLOR.g, COLOR.b);
    }
  }

  function update(pool, dt) {
    let live = 0;
    for (let i = 0; i < pool.capacity; i++) {
      const p = pool.parts[i];
      if (!p.alive) continue;

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.alive = false;
        DUMMY.position.set(0, -9999, 0);
        DUMMY.scale.setScalar(0.0001);
        DUMMY.updateMatrix();
        pool.mesh.setMatrixAt(i, DUMMY.matrix);
        continue;
      }

      const damp = 1 - p.drag;
      p.vx *= damp;
      p.vz *= damp;
      p.vy = p.vy * damp + GRAVITY * p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;

      // Shrink over the second half of life. Fading via opacity would need a
      // per-instance alpha and a transparent sort; scaling is free.
      const t = p.life / p.maxLife;
      const scale = p.size * (t < 0.5 ? 1 : 1 - (t - 0.5) * 2);

      DUMMY.position.set(p.x, p.y, p.z);
      DUMMY.rotation.set(p.rot, p.rot * 0.7, p.rot * 0.4);
      DUMMY.scale.setScalar(Math.max(scale, 0.0001));
      DUMMY.updateMatrix();
      pool.mesh.setMatrixAt(i, DUMMY.matrix);
      live++;
    }
    pool.mesh.instanceMatrix.needsUpdate = true;
    if (live) pool.mesh.instanceColor.needsUpdate = true;
    return live;
  }

  let liveCount = 0;

  return {
    group,

    get capacity() {
      return { flake: flake.capacity, spark: spark.capacity };
    },
    get live() {
      return liveCount;
    },

    /** Opaque confetti. */
    burst(opts) {
      emit(flake, opts);
    },

    /** Additive glints. Used for anything that should look like light. */
    sparks(opts) {
      emit(spark, opts);
    },

    update(dt) {
      liveCount = update(flake, dt) + update(spark, dt);
      return liveCount;
    },

    /** Kill everything without disposing. Used when a game is torn down. */
    clear() {
      for (const pool of [flake, spark]) {
        for (let i = 0; i < pool.capacity; i++) pool.parts[i].alive = false;
        DUMMY.position.set(0, -9999, 0);
        DUMMY.scale.setScalar(0.0001);
        DUMMY.updateMatrix();
        for (let i = 0; i < pool.capacity; i++) pool.mesh.setMatrixAt(i, DUMMY.matrix);
        pool.mesh.instanceMatrix.needsUpdate = true;
      }
      liveCount = 0;
    },
  };
}

export { GRAVITY };
