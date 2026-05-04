/**
 * @module @zakkster/lite-ease-lut
 * @description High-performance, zero-GC lookup table generator for easing functions.
 *
 * This module eliminates the overhead of expensive math operations (Math.sin, Math.pow)
 * in animation hot paths by pre-baking easing curves into contiguous Float32Array
 * lookup tables. Runtime evaluation becomes an O(1) array read with inline linear interpolation.
 *
 * @example
 * 1. Single Easing Usage:
 * Automatically determines optimal segment count and returns a drop-in closure.
 * const bakedBounce = bakeLUT(easeOutBounce);
 * const value = bakedBounce(0.5); // Fast O(1) evaluation
 *
 * 2. Batch Usage (Recommended for Engines):
 * Bakes an entire dictionary of easings into a single shared Float32Array
 * to maximize CPU cache locality.
 * const { easings, dispose } = bakeAll({
 *     quad: easeInQuad,
 *     bounce: easeOutBounce
 * }, { hints: { bounce: 'bounce' }}); // 'hints' protect against minifier mangling
 *
 * 3. The Linear Short-Circuit:
 * If you bake a linear ease (t => t) with 2 segments, the engine bypasses
 * memory allocation entirely and returns the identity function.
 */

const DEFAULT_SEGMENTS = {
    linear: 2, elastic: 256, bounce: 128,
    sine: 64, circ: 64, expo: 64, back: 64
};

/**
 * Derives the optimal segment count based on the mathematical traits of the easing family.
 * Throws if the function name appears minified and no hint is provided.
 *
 * @param {string|Function} ease Easing function or its name.
 * @param {Object|string} [hint] Explicit family hint for minifier safety (e.g., 'bounce').
 * @returns {number} Recommended number of segments.
 * @throws {Error} If the easing name is minified (length <= 2) and no hint is provided.
 */
export function recommendedSegments(ease, hint) {
    const name = typeof ease === 'string' ? ease : (ease.name || '');
    const family = (typeof hint === 'string' ? hint : hint?.family) || name;

    if (!hint && name.length <= 2) {
        throw new Error(`Easing name '${name}' appears minified. You must provide a 'hint'.`);
    }

    const lower = String(family).toLowerCase();
    for (const key in DEFAULT_SEGMENTS) {
        if (lower.includes(key)) return DEFAULT_SEGMENTS[key];
    }

    return 32;
}

/**
 * Raw, zero-allocation evaluator for the hot path.
 * Assumes `lut` is a Float32Array, `offset` is the start index.
 *
 * @param {Float32Array} lut The shared or isolated lookup table.
 * @param {number} offset Start index of this specific curve.
 * @param {number} segments Number of segments (length - 1).
 * @param {number} t Normalized time [0, 1].
 * @returns {number} The evaluated easing value.
 */
export function evalLUT(lut, offset, segments, t) {
    if (t <= 0 || t !== t) return lut[offset];
    if (t >= 1) return lut[offset + segments];

    const f = t * segments;
    let i = f | 0;
    if (i >= segments) i = segments - 1;

    const idx = offset + i;
    return lut[idx] + (lut[idx + 1] - lut[idx]) * (f - i);
}

/**
 * Caller-owned memory variant.
 * Writes `segments + 1` values directly into the provided typed array.
 *
 * @param {Function} easeFn Pure math easing function `(t) => number`.
 * @param {Float32Array} outFloat32 Pre-allocated destination array.
 * @param {number} offset Starting index to write to.
 * @param {number} segments Number of segments to divide the curve into.
 * @returns {number} Total float values written (segments + 1).
 * @throws {Error} If segments is < 1 or the destination buffer is too small.
 */
export function fillLUT(easeFn, outFloat32, offset, segments) {
    if (!Number.isInteger(segments) || segments < 1) throw new Error('segments must be an integer >= 1');
    if (outFloat32.length < offset + segments + 1) throw new Error(`outFloat32 buffer too small.`);

    const step = 1 / segments;
    for (let i = 0; i <= segments; i++) {
        outFloat32[offset + i] = easeFn(i === segments ? 1 : i * step);
    }
    return segments + 1;
}

/**
 * Primary API. Bakes an easing function and returns a drop-in closure compatible
 * with @zakkster/lite-tween or any standard `(t) => number` interface.
 *
 * @param {Function} easeFn Easing function to bake.
 * @param {number} [segments] Override the recommended segment count.
 * @param {Object|string} [hint] Explicit family hint for minifier safety.
 * @returns {Function} High-performance evaluator closure with `.lut`, `.segments`, and `.offset` introspection properties.
 */
export function bakeLUT(easeFn, segments, hint) {
    const s = segments ?? recommendedSegments(easeFn, hint);

    const family = (typeof hint === 'string' ? hint : hint?.family) || easeFn.name || '';
    const isLinear = family.toLowerCase().includes('linear');

    if (s === 2 && isLinear) {
        const fn = (t) => t;
        fn.lut = null;
        fn.segments = 2;
        fn.offset = 0;
        return fn;
    }

    const lut = new Float32Array(s + 1);
    fillLUT(easeFn, lut, 0, s);

    const fn = (t) => evalLUT(lut, 0, s, t);
    fn.lut = lut;
    fn.segments = s;
    fn.offset = 0;

    return fn;
}

/**
 * Batch processor. Bakes an entire dictionary of easings into
 * a single contiguous Float32Array for maximum cache locality.
 *
 * @param {Record<string, Function>} easingsMap A dictionary of easing functions.
 * @param {Object} [options] Configuration options.
 * @param {number} [options.segments] Force all easings to a specific segment count.
 * @param {Float32Array} [options.shared] Provide your own pre-allocated buffer.
 * @param {number} [options.offset=0] Starting index if using a custom shared buffer.
 * @param {Record<string, string|Object>} [options.hints] Map of explicit family hints for minifier safety.
 * @returns {Object} An object containing the baked easings, the shared buffer, metadata arrays, and a dispose method.
 * @throws {Error} If the shared buffer is too small to fit the batch.
 */
export function bakeAll(easingsMap, options = {}) {
    const keys = Object.keys(easingsMap);
    const numKeys = keys.length;

    const segmentsArr = new Int32Array(numKeys);
    const offsetsArr = new Int32Array(numKeys);
    let totalSize = 0;

    for (let i = 0; i < numKeys; i++) {
        const hint = options.hints?.[keys[i]] || keys[i];
        const count = options.segments ?? recommendedSegments(easingsMap[keys[i]], hint);

        segmentsArr[i] = count;
        offsetsArr[i] = totalSize;
        totalSize += (count + 1);
    }

    const startOffset = options.offset || 0;
    const shared = options.shared || new Float32Array(startOffset + totalSize);

    if (shared.length < startOffset + totalSize) throw new Error(`shared buffer too small.`);

    const easings = {};

    for (let i = 0; i < numKeys; i++) {
        const key = keys[i];
        const s = segmentsArr[i];
        const o = startOffset + offsetsArr[i];

        fillLUT(easingsMap[key], shared, o, s);

        const fn = (t) => evalLUT(shared, o, s, t);
        fn.lut = shared;
        fn.segments = s;
        fn.offset = o;
        easings[key] = fn;
    }

    return {
        easings, shared, offsets: offsetsArr, segments: segmentsArr,
        dispose: () => {
            const end = startOffset + totalSize;
            for (let i = startOffset; i < end; i++) shared[i] = 0;
            for (let i = 0; i < numKeys; i++) {
                if (easings[keys[i]]) easings[keys[i]].lut = null;
            }
        }
    };
}