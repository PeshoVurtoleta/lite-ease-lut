import { describe, it, expect } from 'vitest';
import {
    recommendedSegments,
    evalLUT,
    fillLUT,
    bakeLUT,
    bakeAll
} from './EaseLut.d.ts';

// Pure math fixtures
const linear = (t) => t;
const easeInQuad = (t) => t * t;
const easeOutQuad = (t) => 1 - (1 - t) * (1 - t);

// Penner's bounce - non-trivial curve to verify interpolation accuracy
function easeOutBounce(t) {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
}

function easeInElastic(t) {
    if (t === 0) return 0;
    if (t === 1) return 1;
    const c4 = (2 * Math.PI) / 3;
    return -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * c4);
}

// Simulated minified function (single-letter name)
const a = (t) => t;

describe('@zakkster/lite-ease-lut', () => {

    // ---------- recommendedSegments ----------
    describe('recommendedSegments', () => {
        it('identifies standard families by function name', () => {
            expect(recommendedSegments(linear)).toBe(2);
            expect(recommendedSegments(easeOutBounce)).toBe(128);
            expect(recommendedSegments(easeInElastic)).toBe(256);
        });

        it('identifies families by string ease name', () => {
            expect(recommendedSegments('easeInElastic')).toBe(256);
            expect(recommendedSegments('easeOutBounce')).toBe(128);
            expect(recommendedSegments('easeInOutSine')).toBe(64);
            expect(recommendedSegments('easeInCirc')).toBe(64);
            expect(recommendedSegments('easeOutExpo')).toBe(64);
            expect(recommendedSegments('easeInBack')).toBe(64);
        });

        it('matches family substrings case-insensitively', () => {
            expect(recommendedSegments('FOO_LINEAR_BAR')).toBe(2);
            expect(recommendedSegments('CustomBounceV2')).toBe(128);
        });

        it('falls back to 32 for unknown families', () => {
            expect(recommendedSegments(easeInQuad)).toBe(32);
            expect(recommendedSegments('myCustomEase')).toBe(32);
        });

        it('respects string and object hints', () => {
            expect(recommendedSegments(a, 'elastic')).toBe(256);
            expect(recommendedSegments(a, { family: 'bounce' })).toBe(128);
            expect(recommendedSegments(a, { family: 'linear' })).toBe(2);
        });

        it('hint takes precedence over function name', () => {
            // easeInElastic naturally maps to 256, but hint should override
            expect(recommendedSegments(easeInElastic, 'sine')).toBe(64);
        });

        it('throws if function name is minified and no hint is provided', () => {
            expect(() => recommendedSegments(a)).toThrow(/appears minified/);
            // anonymous arrows have name === ''
            expect(() => recommendedSegments((t) => t)).toThrow(/appears minified/);
        });

        it('does not throw for minified name when hint is provided', () => {
            expect(() => recommendedSegments(a, 'quad')).not.toThrow();
        });
    });

    // ---------- fillLUT ----------
    describe('fillLUT', () => {
        it('throws on invalid segment counts', () => {
            const buf = new Float32Array(10);
            expect(() => fillLUT(easeInQuad, buf, 0, 0)).toThrow(/segments must be an integer/);
            expect(() => fillLUT(easeInQuad, buf, 0, -1)).toThrow(/segments must be an integer/);
            expect(() => fillLUT(easeInQuad, buf, 0, 1.5)).toThrow(/segments must be an integer/);
        });

        it('throws when buffer is too small for offset + segments + 1', () => {
            const buf = new Float32Array(10);
            expect(() => fillLUT(easeInQuad, buf, 0, 10)).toThrow(/buffer too small/);
            expect(() => fillLUT(easeInQuad, buf, 5, 5)).toThrow(/buffer too small/);
        });

        it('returns the number of values written (segments + 1)', () => {
            const buf = new Float32Array(20);
            expect(fillLUT(easeInQuad, buf, 0, 4)).toBe(5);
            expect(fillLUT(easeInQuad, buf, 0, 10)).toBe(11);
        });

        it('writes exactly segments+1 vertices, leaving rest of buffer untouched', () => {
            const buf = new Float32Array(20);
            buf.fill(99);
            fillLUT(easeInQuad, buf, 5, 4);
            // Indices 0..4 untouched
            expect(buf[0]).toBe(99);
            expect(buf[4]).toBe(99);
            // Indices 5..9 written (5 values for 4 segments)
            expect(buf[5]).toBeCloseTo(0);
            expect(buf[9]).toBeCloseTo(1);
            // Indices 10..19 untouched
            expect(buf[10]).toBe(99);
            expect(buf[19]).toBe(99);
        });

        it('forces last vertex to easeFn(1) exactly (no float drift)', () => {
            // For odd segment counts, i * (1/segments) at i=segments may not equal 1 exactly.
            // fillLUT should force i===segments to use literal 1.
            const buf = new Float32Array(8);
            // tracker confirms the final call receives exactly 1
            let lastT = -1;
            const tracker = (t) => { lastT = t; return t; };
            fillLUT(tracker, buf, 0, 7); // 1/7 has no exact float representation
            expect(lastT).toBe(1);
        });
    });

    // ---------- evalLUT ----------
    describe('evalLUT', () => {
        const segments = 64;
        const lut = new Float32Array(segments + 1);
        fillLUT(easeOutBounce, lut, 0, segments);

        it('returns vertex values exactly at boundaries (t=0, t=1)', () => {
            expect(evalLUT(lut, 0, segments, 0)).toBe(lut[0]);
            expect(evalLUT(lut, 0, segments, 1)).toBe(lut[segments]);
        });

        it('clamps t <= 0 to first vertex', () => {
            expect(evalLUT(lut, 0, segments, -0.5)).toBe(lut[0]);
            expect(evalLUT(lut, 0, segments, -100)).toBe(lut[0]);
        });

        it('clamps t >= 1 to last vertex', () => {
            expect(evalLUT(lut, 0, segments, 1.5)).toBe(lut[segments]);
            expect(evalLUT(lut, 0, segments, 100)).toBe(lut[segments]);
        });

        it('returns first vertex for NaN input (zero-allocation guard)', () => {
            expect(evalLUT(lut, 0, segments, NaN)).toBe(lut[0]);
        });

        it('linearly interpolates between vertices', () => {
            // For a linear ease and segments=4, every t should land exactly
            const linLut = new Float32Array(5);
            fillLUT(linear, linLut, 0, 4);
            expect(evalLUT(linLut, 0, 4, 0.125)).toBeCloseTo(0.125);
            expect(evalLUT(linLut, 0, 4, 0.5)).toBeCloseTo(0.5);
            expect(evalLUT(linLut, 0, 4, 0.875)).toBeCloseTo(0.875);
        });

        it('approximates the underlying curve within tolerance', () => {
            // 64 segments should approximate Penner bounce well
            for (const t of [0.1, 0.27, 0.5, 0.73, 0.91]) {
                expect(evalLUT(lut, 0, segments, t)).toBeCloseTo(easeOutBounce(t), 1);
            }
        });

        it('respects offset for shared-buffer scenarios', () => {
            // Pack two curves into one buffer at different offsets
            const big = new Float32Array(10 + 5);
            fillLUT(easeInQuad, big, 0, 9);    // offset 0, 10 vertices
            fillLUT(easeOutQuad, big, 10, 4);  // offset 10, 5 vertices
            expect(evalLUT(big, 0, 9, 0.5)).toBeCloseTo(0.25, 1);
            expect(evalLUT(big, 10, 4, 0.5)).toBeCloseTo(0.75, 1);
        });
    });

    // ---------- bakeLUT ----------
    describe('bakeLUT', () => {
        it('returns an optimized identity for linear (segments=2)', () => {
            const baked = bakeLUT(linear);
            expect(baked.lut).toBeNull();
            expect(baked.segments).toBe(2);
            expect(baked.offset).toBe(0);
            expect(baked(0)).toBe(0);
            expect(baked(0.5)).toBe(0.5);
            expect(baked(1)).toBe(1);
        });

        it('does not optimize when segments are explicitly higher', () => {
            // Even if the function is linear, forcing segments != 2 disables short-circuit
            const baked = bakeLUT(linear, 32);
            expect(baked.lut).toBeInstanceOf(Float32Array);
            expect(baked.segments).toBe(32);
            expect(baked(0.5)).toBeCloseTo(0.5);
        });

        it('returns a closure with introspection properties', () => {
            const baked = bakeLUT(easeInQuad, 10, 'quad');
            expect(baked.lut).toBeInstanceOf(Float32Array);
            expect(baked.lut.length).toBe(11);
            expect(baked.segments).toBe(10);
            expect(baked.offset).toBe(0);
            expect(baked(0.5)).toBeCloseTo(0.25, 1);
        });

        it('uses recommended segments when none provided', () => {
            const baked = bakeLUT(easeOutBounce);
            expect(baked.segments).toBe(128);
            expect(baked.lut.length).toBe(129);
        });

        it('accepts a hint to survive minification', () => {
            // 'a' is the simulated minified name; hint must override
            const baked = bakeLUT(a, undefined, 'linear');
            expect(baked.segments).toBe(2);
            expect(baked.lut).toBeNull(); // optimization triggered via hint
        });

        it('throws via recommendedSegments for minified name without hint', () => {
            expect(() => bakeLUT(a)).toThrow(/appears minified/);
        });

        it('hits boundary vertices exactly (t=0 and t=1)', () => {
            const baked = bakeLUT(easeOutBounce);
            expect(baked(0)).toBe(easeOutBounce(0));
            expect(baked(1)).toBe(easeOutBounce(1));
        });
    });

    // ---------- bakeAll ----------
    describe('bakeAll', () => {
        const easingsMap = {
            quad: easeInQuad,
            lin: linear,
        };

        it('bakes multiple functions into a shared Float32Array', () => {
            const result = bakeAll(easingsMap, { segments: 10 });
            expect(result.shared).toBeInstanceOf(Float32Array);
            expect(result.shared.length).toBe(22); // (10+1) + (10+1)
            expect(result.easings.quad(0.5)).toBeCloseTo(0.25);
            expect(result.easings.lin(0.5)).toBeCloseTo(0.5);
        });

        it('populates parallel offsets/segments arrays', () => {
            const result = bakeAll(easingsMap, { segments: 10 });
            expect(result.offsets).toBeInstanceOf(Int32Array);
            expect(result.segments).toBeInstanceOf(Int32Array);
            expect(Array.from(result.offsets)).toEqual([0, 11]);
            expect(Array.from(result.segments)).toEqual([10, 10]);
        });

        it('produces correct offsets for mixed segment counts', () => {
            const map = { bounce: easeOutBounce, quad: easeInQuad };
            const result = bakeAll(map, { hints: { bounce: 'bounce', quad: 'quad' } });
            // bounce: 128 segments -> 129 vertices
            // quad:    32 segments ->  33 vertices
            expect(Array.from(result.segments)).toEqual([128, 32]);
            expect(Array.from(result.offsets)).toEqual([0, 129]);
            expect(result.shared.length).toBe(129 + 33);
            expect(result.easings.bounce.offset).toBe(0);
            expect(result.easings.quad.offset).toBe(129);
        });

        it('uses caller-provided shared buffer at given offset', () => {
            const buf = new Float32Array(100);
            buf.fill(99);
            const result = bakeAll(
                { quad: easeInQuad },
                { shared: buf, offset: 50, segments: 4, hints: { quad: 'quad' } }
            );
            expect(result.shared).toBe(buf);              // same reference
            expect(result.easings.quad.offset).toBe(50);
            expect(result.easings.quad.lut).toBe(buf);
            // Vertices written in [50, 54], rest untouched
            expect(buf[49]).toBe(99);
            expect(buf[50]).toBeCloseTo(0);
            expect(buf[54]).toBeCloseTo(1);
            expect(buf[55]).toBe(99);
        });

        it('throws if caller-provided shared buffer is too small', () => {
            const tiny = new Float32Array(5);
            expect(() => bakeAll(easingsMap, { shared: tiny })).toThrow(/buffer too small/);
        });

        it('throws if shared buffer + offset overflow', () => {
            const buf = new Float32Array(20);
            // 2 keys * 33 each = 66 floats needed; offset 5 => 71 needed; buffer is 20 => throw
            expect(() => bakeAll(easingsMap, { shared: buf, offset: 5 })).toThrow(/buffer too small/);
        });

        it('respects hints for minified keys (e.g. after bundler mangling)', () => {
            // Map keys like 'A', 'B' don't match any family; hints fix this.
            const map = { A: easeInElastic, B: easeOutBounce };
            const result = bakeAll(map, { hints: { A: 'elastic', B: 'bounce' } });
            expect(Array.from(result.segments)).toEqual([256, 128]);
        });

        it('falls back to 32 segments without hints for non-matching keys', () => {
            const map = { A: easeInQuad };
            const result = bakeAll(map);
            expect(result.segments[0]).toBe(32);
        });

        it('options.segments overrides everything (including hints)', () => {
            const map = { bounce: easeOutBounce };
            const result = bakeAll(map, { segments: 16, hints: { bounce: 'bounce' } });
            expect(result.segments[0]).toBe(16);
            expect(result.shared.length).toBe(17);
        });

        it('accepts an empty easingsMap without throwing', () => {
            const result = bakeAll({});
            expect(result.shared.length).toBe(0);
            expect(Object.keys(result.easings)).toHaveLength(0);
            expect(() => result.dispose()).not.toThrow();
        });

        it('attaches the shared buffer reference (not a slice) to each closure', () => {
            const result = bakeAll(easingsMap, { segments: 10 });
            expect(result.easings.quad.lut).toBe(result.shared);
            expect(result.easings.lin.lut).toBe(result.shared);
        });

        describe('dispose', () => {
            it('zeros owned slice and nullifies lut references', () => {
                const result = bakeAll(easingsMap, { segments: 10 });
                const quadFn = result.easings.quad;
                expect(quadFn.lut).toBe(result.shared);
                expect(result.shared[10]).not.toBe(0);

                result.dispose();
                expect(result.shared[10]).toBe(0);
                expect(result.shared[21]).toBe(0);
                expect(quadFn.lut).toBeNull();
                expect(result.easings.lin.lut).toBeNull();
            });

            it('only zeros its own slice in a shared buffer', () => {
                const buf = new Float32Array(50);
                buf.fill(7); // sentinel outside the slice
                const result = bakeAll(
                    { quad: easeInQuad },
                    { shared: buf, offset: 20, segments: 4, hints: { quad: 'quad' } }
                );
                result.dispose();
                // Outside [20, 24] should still be 7
                expect(buf[0]).toBe(7);
                expect(buf[19]).toBe(7);
                expect(buf[25]).toBe(7);
                expect(buf[49]).toBe(7);
                // Inside [20, 24] should be zero
                for (let i = 20; i <= 24; i++) expect(buf[i]).toBe(0);
            });

            it('is idempotent (safe to call twice)', () => {
                const result = bakeAll(easingsMap, { segments: 10 });
                expect(() => {
                    result.dispose();
                    result.dispose();
                }).not.toThrow();
            });
        });
    });

    // ---------- end-to-end accuracy ----------
    describe('accuracy vs raw math', () => {
        it('bakeLUT produces output close to raw easeOutBounce', () => {
            const baked = bakeLUT(easeOutBounce);
            for (let t = 0; t <= 1; t += 0.01) {
                expect(baked(t)).toBeCloseTo(easeOutBounce(t), 1);
            }
        });

        it('bakeLUT produces output close to raw easeInElastic', () => {
            const baked = bakeLUT(easeInElastic);
            for (let t = 0; t <= 1; t += 0.01) {
                // Elastic has high oscillation; tolerate looser precision but verify trend
                expect(baked(t)).toBeCloseTo(easeInElastic(t), 0);
            }
        });
    });
});