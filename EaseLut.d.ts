/**
 * Core mathematical easing function signature.
 */
export type EasingFunction = (t: number) => number;

/**
 * Hint type to survive minifier mangling.
 */
export type EasingHint = string | { family?: string };

/**
 * A baked easing closure that maintains drop-in compatibility with `(t) => number`,
 * but exposes internal introspection properties for debugging and testing.
 */
export interface BakedEasing extends EasingFunction {
    /** The underlying Lookup Table. Null if optimized away (e.g., linear). */
    lut: Float32Array | null;
    /** The number of segments the curve was divided into. */
    segments: number;
    /** The starting index of this curve's data within the LUT. */
    offset: number;
}

/**
 * Configuration options for the batch baking process.
 */
export interface BakeAllOptions {
    /** Force all easings in the batch to use this specific segment count. */
    segments?: number;
    /** A caller-provided Float32Array to write the batch data into. */
    shared?: Float32Array;
    /** The starting index to write to if a custom shared buffer is provided. Defaults to 0. */
    offset?: number;
    /** A dictionary of minifier hints mapped to the keys of the provided easings map. */
    hints?: Record<string, EasingHint>;
}

/**
 * The resulting structure from a `bakeAll` operation.
 */
export interface BakeAllResult {
    /** A dictionary of the baked easing closures, ready for hot-path use. */
    easings: Record<string, BakedEasing>;
    /** The contiguous memory block containing all LUT data. */
    shared: Float32Array;
    /** A parallel array containing the starting offset for each curve in the batch. */
    offsets: Int32Array;
    /** A parallel array containing the segment count for each curve in the batch. */
    segments: Int32Array;
    /**
     * Advisory teardown method. Zeros out the owned slice of the shared buffer
     * to prevent memory leaks in long-running applications before GC sweeps the closures.
     */
    dispose: () => void;
}

export function recommendedSegments(ease: string | EasingFunction, hint?: EasingHint): number;

export function evalLUT(lut: Float32Array, offset: number, segments: number, t: number): number;

export function fillLUT(easeFn: EasingFunction, outFloat32: Float32Array, offset: number, segments: number): number;

export function bakeLUT(easeFn: EasingFunction, segments?: number, hint?: EasingHint): BakedEasing;

export function bakeAll(easingsMap: Record<string, EasingFunction>, options?: BakeAllOptions): BakeAllResult;