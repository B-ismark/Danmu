import { describe, expect, it } from 'vitest';
import { registerCutAwayHider, withCutAwayRevealed } from '@/lib/cut-away-reveal';

/** A hider that records whether its piece is shown, as CutAway's materials would. */
function piece() {
  const p = { shown: false, log: [] as string[] };
  const off = registerCutAwayHider({
    reveal: () => {
      p.shown = true;
      p.log.push('reveal');
    },
    hide: () => {
      p.shown = false;
      p.log.push('hide');
    },
  });
  return { p, off };
}

describe('a mirror pass sees the cut-away', () => {
  it('shows every piece during the pass and hides it again after', () => {
    const a = piece();
    const b = piece();
    const seen = withCutAwayRevealed(() => [a.p.shown, b.p.shown]);
    expect(seen).toEqual([true, true]);
    expect([a.p.shown, b.p.shown]).toEqual([false, false]);
    a.off();
    b.off();
  });

  it('returns what the pass returns', () => {
    expect(withCutAwayRevealed(() => 42)).toBe(42);
  });

  it('a mirror inside a mirror keeps the piece shown for the rest of the outer pass', () => {
    const a = piece();
    const after = withCutAwayRevealed(() => {
      withCutAwayRevealed(() => undefined);
      return a.p.shown;
    });
    expect(after).toBe(true);
    // one reveal and one hide in all, not one pair per mirror
    expect(a.p.log).toEqual(['reveal', 'hide']);
    a.off();
  });

  it('puts the cut-away back even when the pass throws', () => {
    const a = piece();
    expect(() =>
      withCutAwayRevealed(() => {
        throw new Error('lost context');
      }),
    ).toThrow('lost context');
    expect(a.p.shown).toBe(false);
    // and the next pass still reveals (the depth was not left raised)
    expect(withCutAwayRevealed(() => a.p.shown)).toBe(true);
    a.off();
  });

  it('a piece that has unmounted is left alone', () => {
    const a = piece();
    a.off();
    withCutAwayRevealed(() => undefined);
    expect(a.p.log).toEqual([]);
  });
});
