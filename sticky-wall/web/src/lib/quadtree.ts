export interface Bounds { x: number; y: number; w: number; h: number }
export interface SpatialItem { id: string; bounds: Bounds }

const MAX_ITEMS = 8
const MAX_DEPTH = 8

export class Quadtree {
  private items: SpatialItem[] = []
  private nodes: Quadtree[] | null = null

  constructor(private bounds: Bounds, private depth = 0) {}

  clear() { this.items = []; this.nodes = null }

  insert(item: SpatialItem): boolean {
    if (!intersects(this.bounds, item.bounds)) return false
    if (!this.nodes && this.items.length >= MAX_ITEMS && this.depth < MAX_DEPTH) this.split()
    if (this.nodes && this.nodes.some((n) => n.insert(item))) return true
    this.items.push(item)
    return true
  }

  query(bounds: Bounds, out: SpatialItem[] = []): SpatialItem[] {
    if (!intersects(this.bounds, bounds)) return out
    for (const it of this.items) if (intersects(it.bounds, bounds)) out.push(it)
    if (this.nodes) for (const n of this.nodes) n.query(bounds, out)
    return out
  }

  private split() {
    const { x, y, w, h } = this.bounds
    const hw = w / 2, hh = h / 2, d = this.depth + 1
    this.nodes = [
      new Quadtree({ x, y, w: hw, h: hh }, d),
      new Quadtree({ x: x + hw, y, w: hw, h: hh }, d),
      new Quadtree({ x, y: y + hh, w: hw, h: hh }, d),
      new Quadtree({ x: x + hw, y: y + hh, w: hw, h: hh }, d),
    ]
    const moved = this.items
    this.items = []
    moved.forEach((it) => this.insert(it))
  }
}

export function intersects(a: Bounds, b: Bounds) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}
