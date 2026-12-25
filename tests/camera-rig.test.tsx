// @vitest-environment jsdom
//
// The camera's own behaviour, with the canvas stood in for: `useFrame` callbacks are
// collected and called by hand, so a test chooses when a frame lands and how long the
// pause before it was. That is the part a pure function cannot express — the room draws
// on demand, so the first frame of every flight follows a pause of any length.
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { forwardRef, useImperativeHandle } from 'react';
import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScenePart } from '@/lib/scene-spec';

const h = vi.hoisted(() => ({ frames: new Map<number, (s: unknown, d: number) => void>(), camera: null as unknown, ctrl: null as unknown }));

vi.mock('@react-three/fiber', async () => {
  const { useId } = await import('react');
  const ids: string[] = [];
  return {
    useThree: () => ({ camera: h.camera, invalidate: () => {} }),
    useFrame: (cb: (s: unknown, d: number) => void) => {
      const id = useId();
      if (!ids.includes(id)) ids.push(id);
      h.frames.set(ids.indexOf(id), cb);
    },
  };
});
vi.mock('@react-three/drei', () => ({
  OrbitControls: forwardRef(function Controls(_p, ref) {
    useImperativeHandle(ref, () => h.ctrl);
    return null;
  }),
}));
vi.mock('next/navigation', async () => (await import('./helpers/mount')).navigationMock('camera-rig-room', 'model'));

const { CameraRig } = await import('@/components/three/CameraRig');
const { KeyboardShortcuts, STUDIO_SURFACE_ID } = await import('@/components/studio/KeyboardShortcuts');
const { ViewGizmo } = await import('@/components/studio/ViewGizmo');
const { PartTree } = await import('@/components/studio/PartTree');
const { useStudio } = await import('@/lib/store');
const { useScene } = await import('@/lib/scene-store');
const { roomHost } = await import('@/lib/room-host');

let now = 0;
const camera = () => h.camera as PerspectiveCamera;
const target = () => (h.ctrl as { target: Vector3 }).target;
/** One drawn frame, `ms` after the last. */
const frame = (ms: number) => act(() => { now += ms; for (const cb of [...h.frames.values()]) cb({}, ms / 1000); });
const settle = () => { for (let i = 0; i < 60; i++) frame(17); };
const key = (type: 'keyDown' | 'keyUp', code: string, k = '', more = {}) =>
  act(() => { fireEvent[type](document.body, { code, key: k, ...more }); });
const near = (v: Vector3, x: number, y: number, z: number) => expect(v.distanceTo(new Vector3(x, y, z))).toBeLessThan(1e-6);

const sofa = { id: 'sofa', name: 'Sofa', category: 'sofa', shape: 'sofa', dimMM: [2000, 900, 800], pos: [0, 0, 0], rot: 0, locked: false } as ScenePart;

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  h.frames.clear();
  h.camera = new PerspectiveCamera();
  camera().position.set(5, 4.5, 5.5);
  h.ctrl = { target: new Vector3(0, 1, 0), update: () => {} };
  useStudio.setState({ viewPreset: 'iso', selectedPartId: null, selection: [], positions: {}, draggingId: null });
  useScene.setState({ parts: [sofa] });
  roomHost.reset();
  roomHost.mount(document);
  roomHost.attach(document.body.appendChild(document.createElement('div')));
  render(<CameraRig />);
  settle();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('a flight', () => {
  it('eases away from a room that has been still, however long the pause', () => {
    const from = camera().position.clone();
    now += 60_000; // nothing drawn for a minute
    key('keyDown', 'Numpad1');
    act(() => { now += 16; for (const cb of [...h.frames.values()]) cb({}, 60); });
    const whole = from.distanceTo(new Vector3(0, 1.6, 5.8));
    expect(camera().position.distanceTo(from)).toBeGreaterThan(0);
    expect(camera().position.distanceTo(from)).toBeLessThan(whole * 0.15);
  });

  it.each([17, 400])('lands exactly on the view at %i ms a frame', (ms) => {
    key('keyDown', 'Numpad3');
    for (let t = 0; t <= 1000; t += ms) frame(ms);
    near(camera().position, 5.8, 1.6, 0);
    near(target(), 0, 1.2, 0);
  });

  it('9 is the exact opposite, also mid-flight, and twice is home', () => {
    key('keyDown', 'Numpad1');
    frame(17);
    key('keyDown', 'Numpad9');
    settle();
    near(camera().position, 0, 1.6, -5.8);
    key('keyDown', 'Numpad9');
    // Round the room, never through the furniture in the middle of it.
    for (let i = 0; i < 40; i++) {
      frame(17);
      expect(camera().position.distanceTo(target())).toBeCloseTo(Math.hypot(5.8, 0.4), 6);
    }
    settle();
    near(camera().position, 0, 1.6, 5.8);
  });

  it('gives way to a held key', () => {
    key('keyDown', 'Numpad1');
    frame(17);
    key('keyDown', 'Numpad4');
    frame(17);
    key('keyUp', 'Numpad4');
    const at = camera().position.clone();
    settle();
    near(camera().position, at.x, at.y, at.z);
    expect(useStudio.getState().viewPreset).toBe('free');
  });
});

describe('a held key', () => {
  it('nudges on a tap, even as the first frame after a pause', () => {
    const from = camera().position.clone();
    key('keyDown', 'Numpad4');
    frame(30_000);
    key('keyUp', 'Numpad4');
    expect(camera().position.distanceTo(from)).toBeGreaterThan(0);
    expect(camera().position.distanceTo(from)).toBeLessThan(1);
  });

  // From the south-east corner, a swing to the camera's left is towards +z.
  it.each([
    ['Numpad4', (p: Vector3) => p.x < 5 && p.z > 5.5],
    ['Numpad6', (p: Vector3) => p.x > 5 && p.z < 5.5],
    ['Numpad8', (p: Vector3) => p.y > 4.5],
    ['Numpad2', (p: Vector3) => p.y < 4.5],
    ['NumpadAdd', (p: Vector3) => p.length() < Math.hypot(5, 4.5, 5.5)],
    ['NumpadSubtract', (p: Vector3) => p.length() > Math.hypot(5, 4.5, 5.5)],
  ])('%s goes the way the help card says', (code, went) => {
    key('keyDown', code);
    for (let i = 0; i < 10; i++) frame(17);
    key('keyUp', code);
    expect(went(camera().position), camera().position.toArray().join()).toBe(true);
  });

  // [what happens instead of a keyup]
  it.each([
    ['Cmd goes down', () => key('keyDown', 'MetaLeft', 'Meta', { metaKey: true })],
    ['Cmd comes up, having gone down in another window', () => key('keyUp', 'MetaLeft', 'Meta')],
    ['the window lost focus', () => act(() => { window.dispatchEvent(new Event('blur')); })],
    ['a modifier was picked up', () => key('keyUp', 'Numpad4', '4', { ctrlKey: true })],
  ])('stops when %s', (_, instead) => {
    key('keyDown', 'Numpad4', '4');
    frame(17);
    instead();
    const at = camera().position.clone();
    settle();
    near(camera().position, at.x, at.y, at.z);
  });
});

describe('fly to the selection', () => {
  it('goes to where the piece has been dragged to, and lets go of the view', () => {
    act(() => useStudio.setState({ selectedPartId: 'sofa', positions: { sofa: [1.5, 0, -1] } }));
    key('keyDown', 'NumpadDecimal', '.');
    settle();
    near(target(), 1.5, 0.4, -1);
    expect(useStudio.getState().viewPreset).toBe('free');
    key('keyDown', 'Numpad0');
    settle();
    near(camera().position, 5, 4.5, 5.5);
  });

  it('from the plan, leaves the parked camera and its view button alone', () => {
    roomHost.detach(document);
    act(() => { useStudio.setState({ selectedPartId: 'sofa' }); useStudio.getState().frameSelected(); });
    expect(useStudio.getState().viewPreset).toBe('iso');
    settle();
    near(camera().position, 5, 4.5, 5.5);
  });
});

describe("the pad's dot on a Catalog row, Num Lock off", () => {
  const press = (code: string) => {
    const row = document.querySelector('[data-part-id="sofa"]') as HTMLElement;
    row.focus();
    act(() => { fireEvent.keyDown(row, { code, key: 'Delete' }); });
    return useScene.getState().parts.length;
  };

  it('removes nothing while the 3D room is showing; the real Delete still does', () => {
    render(<PartTree />);
    expect(press('NumpadDecimal')).toBe(1);
    expect(press('Delete')).toBe(0);
  });

  it('is an ordinary Delete on the plan', () => {
    roomHost.detach(document);
    render(<PartTree />);
    expect(press('NumpadDecimal')).toBe(0);
  });
});

describe('when the pad is not the camera\'s', () => {
  const still = (code: string, more = {}, on: HTMLElement = document.body) => {
    act(() => { fireEvent.keyDown(on, { code, key: '1', ...more }); });
    settle();
    near(camera().position, 5, 4.5, 5.5);
    expect(useStudio.getState().viewPreset).toBe('iso');
  };

  it('is ignored while a panel control has focus, in a field, and under a dialog', () => {
    for (const tag of ['button', 'input']) {
      const el = document.body.appendChild(document.createElement(tag));
      el.focus();
      still('Numpad1', {}, el);
      still('Numpad4', {}, el);
      el.remove();
    }
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    still('Numpad1');
  });

  it('is ignored on the plan, mid-drag, and as a repeat of a held press', () => {
    still('Numpad1', { repeat: true });
    act(() => useStudio.setState({ draggingId: 'sofa' }));
    still('Numpad1');
    act(() => useStudio.setState({ draggingId: null }));
    roomHost.detach(document);
    still('Numpad1');
    still('Numpad4');
  });
});

describe('with the room focused', () => {
  const surface = () => {
    const el = document.body.appendChild(document.createElement('div'));
    el.id = STUDIO_SURFACE_ID;
    el.tabIndex = -1;
    return el;
  };

  it('the dot flies to the piece and does not remove it; the real Delete does', () => {
    render(<KeyboardShortcuts />);
    const el = surface();
    el.focus();
    act(() => useStudio.getState().setSelection(['sofa'], 'sofa'));
    act(() => { fireEvent.keyDown(el, { code: 'NumpadDecimal', key: 'Delete' }); });
    expect(useScene.getState().parts).toHaveLength(1);
    expect(useStudio.getState().viewPreset).toBe('free');
    act(() => { fireEvent.keyDown(el, { code: 'Delete', key: 'Delete' }); });
    expect(useScene.getState().parts).toHaveLength(0);
  });

  it('a clicked view button hands the keys back; one pressed from the keyboard keeps its place', () => {
    const el = surface();
    const { getByRole } = render(<ViewGizmo />);
    const front = getByRole('button', { name: 'Look straight across the room' });
    front.focus();
    fireEvent.click(front, { detail: 0 });
    expect(document.activeElement).toBe(front);
    fireEvent.click(front, { detail: 1 });
    expect(document.activeElement).toBe(el);
  });
});
