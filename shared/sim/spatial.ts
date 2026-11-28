export class SpatialHash<T> {
  private readonly cellSize: number;
  private readonly cells = new Map<number, T[]>();

  constructor(cellSize: number) {
    this.cellSize = cellSize;
  }

  clear(): void {
    this.cells.clear();
  }

  private key(ix: number, iz: number): number {
    return (ix + 32768) * 65536 + (iz + 32768);
  }

  insert(item: T, x: number, z: number): void {
    const ix = Math.floor(x / this.cellSize);
    const iz = Math.floor(z / this.cellSize);
    const key = this.key(ix, iz);
    const bucket = this.cells.get(key);
    if (bucket) bucket.push(item);
    else this.cells.set(key, [item]);
  }

  query(x: number, z: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const r2 = radius * radius;
    const minIx = Math.floor((x - radius) / this.cellSize);
    const maxIx = Math.floor((x + radius) / this.cellSize);
    const minIz = Math.floor((z - radius) / this.cellSize);
    const maxIz = Math.floor((z + radius) / this.cellSize);
    for (let ix = minIx; ix <= maxIx; ix++) {
      for (let iz = minIz; iz <= maxIz; iz++) {
        const bucket = this.cells.get(this.key(ix, iz));
        if (!bucket) continue;
        for (const item of bucket) out.push(item);
      }
    }
    return out;
  }
}
