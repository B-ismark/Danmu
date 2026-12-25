import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { isNumpadCameraKey, numpadHold, numpadPress } from '@/lib/numpad-nav';
import { CAMERA_LIMITS, easeOffset, orbitOffset } from '@/lib/camera-orbit';

const key = (code: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) => ({
  code, ctrlKey: false, metaKey: false, altKey: false, ...mods,
});

describe('the number pad layout', () => {
  it('holds and presses, in the layout 3D tools share', () => {
    const holds = ['Numpad4', 'Numpad6', 'Numpad8', 'Numpad2', 'NumpadAdd', 'NumpadSubtract'];
    expect(holds.map((c) => numpadHold(key(c)))).toEqual([
      'orbit-left', 'orbit-right', 'orbit-up', 'orbit-down', 'zoom-in', 'zoom-out',
    ]);
    const presses = ['Numpad1', 'Numpad3', 'Numpad7', 'Numpad9', 'Numpad0', 'NumpadDecimal'];
    expect(presses.map((c) => numpadPress(key(c)))).toEqual(['front', 'side', 'top', 'opposite', 'iso', 'frame']);
  });

  it('leaves the top-row digits, the arrows and the real Delete alone', () => {
    for (const c of ['Digit4', 'ArrowUp', 'Delete', 'Equal', 'NumpadEnter', 'Numpad5']) {
      expect(isNumpadCameraKey(key(c)), c).toBe(false);
    }
  });

  it('leaves the browser and Alt codes their combinations', () => {
    for (const mod of ['ctrlKey', 'metaKey', 'altKey'] as const) {
      expect(isNumpadCameraKey(key('NumpadAdd', { [mod]: true })), mod).toBe(false);
      expect(isNumpadCameraKey(key('Numpad1', { [mod]: true })), mod).toBe(false);
    }
  });
});

describe('turning about the target', () => {
  // Standing south of the target looking north: the viewer's right is +x.
  const south = new Vector3(0, 1, 5);

  it('goes right for a positive yaw, up for a positive rise, nearer for zoom < 1', () => {
    expect(orbitOffset(south, 0.3).x).toBeGreaterThan(0);
    expect(orbitOffset(south, -0.3).x).toBeLessThan(0);
    expect(orbitOffset(south, 0, 0.3).y).toBeGreaterThan(1);
    expect(orbitOffset(south, 0, -0.3).y).toBeLessThan(1);
    expect(orbitOffset(south, 0, 0, 0.8).length()).toBeCloseTo(south.length() * 0.8, 9);
    expect(orbitOffset(south, 0.3).length()).toBeCloseTo(south.length(), 9);
  });

  it('stops where a drag stops', () => {
    const angle = (v: Vector3) => Math.acos(v.y / v.length());
    expect(angle(orbitOffset(south, 0, 9))).toBeCloseTo(CAMERA_LIMITS.minPolar, 9);
    expect(angle(orbitOffset(south, 0, -9))).toBeCloseTo(CAMERA_LIMITS.maxPolar, 9);
    expect(orbitOffset(south, 0, 0, 0.001).length()).toBeCloseTo(CAMERA_LIMITS.near, 9);
    expect(orbitOffset(south, 0, 0, 1000).length()).toBeCloseTo(CAMERA_LIMITS.far, 9);
  });

  it('flies to the opposite view around the room, never through it', () => {
    const goal = orbitOffset(south, Math.PI);
    expect(goal.distanceTo(new Vector3(0, 1, -5))).toBeLessThan(1e-9);
    let at = south.clone();
    for (let i = 0; i < 200; i++) {
      at = easeOffset(at, goal, 0.08);
      expect(at.length()).toBeCloseTo(south.length(), 6);
    }
    expect(at.distanceTo(goal)).toBeLessThan(1e-3);
  });

  it('takes the short way across the ±180° seam', () => {
    const a = new Vector3(1, 1, -5);
    const b = new Vector3(-1, 1, -5);
    expect(easeOffset(a, b, 0.5).z).toBeLessThan(-4.9);
  });
});
