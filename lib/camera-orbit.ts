// Where the 3D camera goes when it turns about what it is looking at. Offsets are
// camera − target, in metres. The limits are the ones OrbitControls is given, so a key
// and a drag stop in the same place.

import { MathUtils, Spherical, Vector3 } from 'three';

export const CAMERA_LIMITS = { near: 2.2, far: 14, minPolar: 0.15, maxPolar: Math.PI - 0.15 } as const;

/** Turn an offset about the target. `yaw` > 0 carries the camera to its own right,
 *  `rise` > 0 lifts it, `zoom` multiplies the distance. */
export function orbitOffset(offset: Vector3, yaw: number, rise = 0, zoom = 1): Vector3 {
  const s = new Spherical().setFromVector3(offset);
  s.theta += yaw;
  // Only what was asked for is limited: a plain turn never nudges the height.
  if (rise !== 0) s.phi = MathUtils.clamp(s.phi - rise, CAMERA_LIMITS.minPolar, CAMERA_LIMITS.maxPolar);
  if (zoom !== 1) s.radius = MathUtils.clamp(s.radius * zoom, CAMERA_LIMITS.near, CAMERA_LIMITS.far);
  return new Vector3().setFromSpherical(s);
}

/** One step of a flight from `offset` towards `goal`, going AROUND the target.
 *
 *  A straight line between two opposite views runs through the middle of the room,
 *  where OrbitControls holds the camera at its nearest distance: each step in is pushed
 *  straight back out, and the flight stops halfway for good. */
export function easeOffset(offset: Vector3, goal: Vector3, k: number): Vector3 {
  const a = new Spherical().setFromVector3(offset);
  const b = new Spherical().setFromVector3(goal);
  let turn = (b.theta - a.theta) % (2 * Math.PI);
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn < -Math.PI) turn += 2 * Math.PI;
  a.theta += turn * k;
  a.phi += (b.phi - a.phi) * k;
  a.radius += (b.radius - a.radius) * k;
  return new Vector3().setFromSpherical(a);
}
