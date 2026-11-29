import type { Aabb } from '../math';

/**
 * Static uniform grid over AABB colliders. Built once when a room boots, then
 * queried every tick, so the cell lists are never mutated after `insert`.
 *
 * Both queries return a superset of the boxes that could touch the shape; the
 * caller still runs the exact circle/ray test on the candidates.
 */
export class ColliderGrid {
  private readonly cellSize: number;
  private readonly boxes: Aabb[] = [];
  private readonly cells = new Map<number, number[]>();
  /** Query generation per box, so a box in several cells is returned once. */
  private readonly stamps: number[] = [];
  private queryId = 0;

  constructor(cellSize = 32) {
    this.cellSize = cellSize > 0 ? cellSize : 32;
  }

  private key(ix: number, iz: number): number {
    return (ix + 32768) * 65536 + (iz + 32768);
  }

  /** Insert a box into every cell its footprint touches. */
  insert(box: Aabb): void {
    const index = this.boxes.length;
    this.boxes.push(box);
    this.stamps.push(0);
    const minIx = Math.floor(box.minX / this.cellSize);
    const maxIx = Math.floor(box.maxX / this.cellSize);
    const minIz = Math.floor(box.minZ / this.cellSize);
    const maxIz = Math.floor(box.maxZ / this.cellSize);
    for (let ix = minIx; ix <= maxIx; ix++) {
      for (let iz = minIz; iz <= maxIz; iz++) {
        const key = this.key(ix, iz);
        const bucket = this.cells.get(key);
        if (bucket) bucket.push(index);
        else this.cells.set(key, [index]);
      }
    }
  }

  private stamp(): number {
    this.queryId++;
    if (this.queryId >= 0xffffffff) {
      this.queryId = 1;
      this.stamps.fill(0);
    }
    return this.queryId;
  }

  /** Gather the unique boxes stored in the cells spanning the given rect. */
  private collect(minX: number, minZ: number, maxX: number, maxZ: number, out: Aabb[]): Aabb[] {
    const id = this.stamp();
    const minIx = Math.floor(minX / this.cellSize);
    const maxIx = Math.floor(maxX / this.cellSize);
    const minIz = Math.floor(minZ / this.cellSize);
    const maxIz = Math.floor(maxZ / this.cellSize);
    for (let ix = minIx; ix <= maxIx; ix++) {
      for (let iz = minIz; iz <= maxIz; iz++) {
        const bucket = this.cells.get(this.key(ix, iz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const index = bucket[i];
          if (this.stamps[index] === id) continue;
          this.stamps[index] = id;
          out.push(this.boxes[index]);
        }
      }
    }
    return out;
  }

  /** Candidate boxes whose cells overlap the circle footprint. */
  query(x: number, z: number, r: number, out: Aabb[] = []): Aabb[] {
    out.length = 0;
    return this.collect(x - r, z - r, x + r, z + r, out);
  }

  /** Candidate boxes for a swept capsule along a segment (vehicles at speed). */
  querySegment(x0: number, z0: number, x1: number, z1: number, r: number): Aabb[] {
    return this.collect(
      Math.min(x0, x1) - r,
      Math.min(z0, z1) - r,
      Math.max(x0, x1) + r,
      Math.max(z0, z1) + r,
      [],
    );
  }
}
