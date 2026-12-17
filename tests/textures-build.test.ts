import { describe, expect, it } from 'vitest';
import { MAP_SIZE, neutralMaps, packMaps } from '@/lib/texture-pack';
import { floorField, grayBytes, woodField } from '@/lib/wood-grain';
import { fillMaps, floorMaps, prepareTextures, subscribeTextures, texturesStatus, woodMaps } from '@/lib/textures';

describe('texture bytes', () => {
  it('the worker and the inline path build the same bytes: the seeded fields', () => {
    expect(packMaps('wood', 32).map).toEqual(grayBytes(woodField(32, 1).tone));
    expect(packMaps('floor', 32).roughnessMap).toEqual(grayBytes(floorField(32, 2).rough));
  });

  it('a neutral set changes nothing: white modulation, flat normal, roughness ×1', () => {
    const n = neutralMaps(2);
    expect([...n.map]).toEqual(Array(16).fill(255));
    expect([...n.roughnessMap]).toEqual(Array(16).fill(255));
    expect([...n.normalMap.slice(0, 4)]).toEqual([128, 128, 255, 255]);
  });
});

describe('building the textures', () => {
  it('with no worker (node), builds inline: ready, and the real bytes are in the textures', async () => {
    let heard = 0;
    const off = subscribeTextures(() => heard++);
    prepareTextures();
    expect(texturesStatus()).toBe('ready');
    const wood = woodMaps();
    const want = packMaps('wood');
    expect((wood.map.image.data as Uint8Array).subarray(0, 4096)).toEqual(want.map.subarray(0, 4096));
    expect(wood.map.image.width).toBe(MAP_SIZE);
    await Promise.resolve();
    expect(heard).toBeGreaterThan(0);
    off();
  });

  it('fills in place: same texture, same size, new bytes, flagged for upload', () => {
    const m = floorMaps();
    const before = m.normalMap;
    const v = m.normalMap.version;
    fillMaps(m, neutralMaps());
    expect(m.normalMap).toBe(before);
    expect(m.normalMap.image.width).toBe(MAP_SIZE);
    expect(m.normalMap.version).toBeGreaterThan(v);
    expect((m.normalMap.image.data as Uint8Array)[2]).toBe(255);
    fillMaps(m, packMaps('floor')); // put the real floor back for later tests
  });
});
