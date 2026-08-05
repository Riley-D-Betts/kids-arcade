// Turning a finger position into "the thing the child meant".
//
// A plain raycast is the wrong tool for this audience. A 2-year-old aims
// badly, their fingertip covers a disc roughly 40 CSS px across, and they
// cannot see what is under it. Every helper here is built around a
// forgiveness radius: if the ray misses, take the nearest candidate within
// that radius in SCREEN space, because that is the space the child is
// actually aiming in.

import * as THREE from 'three';

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const projected = new THREE.Vector3();

function toNdc(x, y, layout) {
  ndc.set((x / layout.w) * 2 - 1, -(y / layout.h) * 2 + 1);
  return ndc;
}

/**
 * @param {{getCamera: () => THREE.Camera, layout: object}} deps
 *   getCamera is a GETTER for the same reason createLayout takes one: the app
 *   swaps the camera on every mount, and destructuring one here would freeze
 *   this module to whichever camera happened to be active at construction.
 */
export function createPicking({ getCamera, layout }) {
  return {
    /**
     * Strict raycast. Use when the target is large and unambiguous.
     * @returns {THREE.Intersection|null}
     */
    rayAt(x, y, objects, recursive = true) {
      const camera = getCamera();
      ray.setFromCamera(toNdc(x, y, layout), camera);
      const hits = ray.intersectObjects(objects, recursive);
      return hits.length ? hits[0] : null;
    },

    /**
     * Forgiving pick. Tries a real raycast first; if that misses, returns the
     * nearest candidate whose screen position is within `forgivenessPx`.
     *
     * The forgiveness radius is the single most important difficulty knob in
     * the arcade — it is what makes a game playable by a 2-year-old at one
     * setting and interesting to a 5-year-old at another, without changing
     * anything the child can perceive.
     *
     * @param {number} x screen x in CSS px
     * @param {number} y screen y in CSS px
     * @param {THREE.Object3D[]} candidates
     * @param {number} forgivenessPx
     * @returns {THREE.Object3D|null}
     */
    pick(x, y, candidates, forgivenessPx = 0) {
      if (!candidates.length) return null;
      const camera = getCamera();

      ray.setFromCamera(toNdc(x, y, layout), camera);
      const hits = ray.intersectObjects(candidates, true);
      if (hits.length) {
        // Walk up to whichever ancestor is actually in the candidate list —
        // targets are usually Groups with several child meshes.
        let node = hits[0].object;
        while (node && !candidates.includes(node)) node = node.parent;
        if (node) return node;
      }

      if (forgivenessPx <= 0) return null;

      let best = null;
      let bestDist = forgivenessPx;
      for (const object of candidates) {
        if (!object.visible) continue;
        object.getWorldPosition(projected);
        projected.project(camera);
        // Behind the camera: project() wraps the sign and would otherwise
        // report an off-screen object as a near hit.
        if (projected.z > 1) continue;

        const sx = ((projected.x + 1) / 2) * layout.w;
        const sy = ((-projected.y + 1) / 2) * layout.h;
        const d = Math.hypot(sx - x, sy - y);
        if (d < bestDist) {
          bestDist = d;
          best = object;
        }
      }
      return best;
    },

    /**
     * Where the finger meets a horizontal plane at height y. Used for placing
     * things on a table or the ground.
     */
    planeY(x, y, height = 0) {
      const camera = getCamera();
      ray.setFromCamera(toNdc(x, y, layout), camera);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height);
      const out = new THREE.Vector3();
      return ray.ray.intersectPlane(plane, out) ? out : null;
    },

    /**
     * Where the finger meets a plane at distance z in front of the camera.
     * Used by anything that lives in a flat layer — balloons, fireworks.
     */
    planeZ(x, y, distance) {
      const camera = getCamera();
      ray.setFromCamera(toNdc(x, y, layout), camera);
      const normal = camera.getWorldDirection(new THREE.Vector3());
      const point = camera.position.clone().addScaledVector(normal, distance);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point);
      const out = new THREE.Vector3();
      return ray.ray.intersectPlane(plane, out) ? out : null;
    },

    /** Screen position of a world point, in CSS px. */
    toScreen(worldPosition) {
      const camera = getCamera();
      projected.copy(worldPosition).project(camera);
      return {
        x: ((projected.x + 1) / 2) * layout.w,
        y: ((-projected.y + 1) / 2) * layout.h,
        behind: projected.z > 1,
      };
    },

    /**
     * How many world units correspond to `px` screen pixels at `distance`.
     * Lets a game express a hit radius in the units a child actually aims in.
     */
    pxToWorld(px, distance) {
      const camera = getCamera();
      if (camera.isOrthographicCamera) {
        return (px / layout.h) * (camera.top - camera.bottom);
      }
      const worldHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * distance;
      return (px / layout.h) * worldHeight;
    },
  };
}
