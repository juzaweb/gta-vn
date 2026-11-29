import { describe, expect, it } from 'vitest';
import { makeAabb } from '../shared/math';
import type { Aabb } from '../shared/math';
import { ColliderGrid } from '../shared/sim/colliderGrid';

/** Brute-force reference: every box whose XZ footprint overlaps the circle box. */
function linearQuery(boxes: readonly Aabb[], x: number, z: number, r: number): Aabb[] {
  const minX = x - r;
  const maxX = x + r;
  const minZ = z - r;
  const maxZ = z + r;
  return boxes.filter(
    (box) => box.minX <= maxX && box.maxX >= minX && box.minZ <= maxZ && box.maxZ >= minZ,
  );
}

function buildGrid(boxes: readonly Aabb[]): ColliderGrid {
  const grid = new ColliderGrid(32);
  for (const box of boxes) grid.insert(box);
  return grid;
}

describe('ColliderGrid', () => {
  it('returns a superset of the linear footprint filter', () => {
    const boxes: Aabb[] = [];
    for (let i = 0; i < 400; i++) {
      const x = (i % 20) * 40 - 400;
      const z = Math.floor(i / 20) * 40 - 400;
      boxes.push(makeAabb(x, z, 6, 8, 10));
    }
    boxes.push(makeAabb(500, 500, 120, 4, 12));
    const grid = buildGrid(boxes);

    const probes: Array<[number, number, number]> = [
      [0, 0, 4],
      [37, -12, 2.5],
      [-399, -399, 1],
      [420, 420, 30],
      [500, 500, 6],
      [1000, 1000, 5],
    ];
    for (const [x, z, r] of probes) {
      const expected = linearQuery(boxes, x, z, r);
      const got = grid.query(x, z, r);
      const gotSet = new Set(got);
      for (const box of expected) expect(gotSet.has(box)).toBe(true);
    }
  });

  it('never loses a box that spans many cells', () => {
    const long = makeAabb(0, 0, 400, 8, 6);
    const grid = buildGrid([long]);
    for (let x = -200; x <= 200; x += 37) {
      expect(grid.query(x, 0, 1)).toContain(long);
    }
    expect(grid.query(320, 0, 1)).not.toContain(long);
  });

  it('returns each box once even when it sits in several queried cells', () => {
    const box = makeAabb(0, 0, 50, 50, 8);
    const grid = buildGrid([box]);
    const result = grid.query(0, 0, 40);
    expect(result).toEqual([box]);
  });

  it('includes boxes straddling a cell border', () => {
    const box = makeAabb(32, 0, 8, 8, 4);
    const grid = buildGrid([box]);
    expect(grid.query(30, 0, 0.5)).toContain(box);
    expect(grid.query(34, 0, 0.5)).toContain(box);
  });

  it('honours the caller-supplied out array without keeping stale entries', () => {
    const boxes = [makeAabb(0, 0, 4, 4, 4), makeAabb(200, 0, 4, 4, 4)];
    const grid = buildGrid(boxes);
    const out: Aabb[] = [];
    expect(grid.query(0, 0, 2, out)).toBe(out);
    expect(out).toEqual([boxes[0]]);
    grid.query(200, 0, 2, out);
    expect(out).toEqual([boxes[1]]);
  });

  it('querySegment returns the boxes along the swept path only', () => {
    const near = makeAabb(0, 0, 8, 8, 6);
    const far = makeAabb(600, 0, 8, 8, 6);
    const offPath = makeAabb(100, 200, 8, 8, 6);
    const grid = buildGrid([near, far, offPath]);

    const along = grid.querySegment(-20, 0, 140, 0, 2);
    expect(along).toContain(near);
    expect(along).not.toContain(offPath);
    expect(along).not.toContain(far);
  });

  it('querySegment covers a diagonal sweep and deduplicates', () => {
    const boxes = [
      makeAabb(0, 0, 10, 10, 5),
      makeAabb(60, 60, 10, 10, 5),
      makeAabb(120, 120, 10, 10, 5),
    ];
    const grid = buildGrid(boxes);
    const hits = grid.querySegment(-30, -30, 150, 150, 2);
    for (const box of boxes) expect(hits).toContain(box);
    expect(new Set(hits).size).toBe(hits.length);
  });

  it('collapses a segment to a point when both ends match', () => {
    const box = makeAabb(0, 0, 8, 8, 5);
    const grid = buildGrid([box]);
    expect(grid.querySegment(1, 1, 1, 1, 0.5)).toContain(box);
  });

  it('does not leak boxes from earlier queries after the stamp wraps', () => {
    const box = makeAabb(0, 0, 8, 8, 5);
    const grid = buildGrid([box]);
    for (let i = 0; i < 50; i++) {
      expect(grid.query(0, 0, 4)).toEqual([box]);
      expect(grid.query(900, 900, 4)).toEqual([]);
    }
  });
});
