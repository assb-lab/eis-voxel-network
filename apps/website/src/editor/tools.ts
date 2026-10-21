/** Cells on the line between two cells (Bresenham). */
export function lineCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    out.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
  return out;
}

/** Paint a square brush of `size` cells centred on (x, y). */
export function paintBrush(
  cells: Uint8Array,
  nx: number,
  ny: number,
  x: number,
  y: number,
  size: number,
  value: number,
): void {
  const r0 = -Math.floor((size - 1) / 2);
  for (let dy = r0; dy < r0 + size; dy++)
    for (let dx = r0; dx < r0 + size; dx++) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx >= 0 && cy >= 0 && cx < nx && cy < ny) cells[cy * nx + cx] = value;
    }
}

export function fillRect(
  cells: Uint8Array,
  nx: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  value: number,
): void {
  for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) cells[y * nx + x] = value;
}

/** 4-connected flood fill of the region containing (x, y). */
export function floodFill(
  cells: Uint8Array,
  nx: number,
  ny: number,
  x: number,
  y: number,
  value: number,
): void {
  const target = cells[y * nx + x];
  if (target === value) return;
  const stack = [y * nx + x];
  while (stack.length) {
    const i = stack.pop()!;
    if (cells[i] !== target) continue;
    cells[i] = value;
    const cx = i % nx;
    const cy = (i - cx) / nx;
    if (cx > 0) stack.push(i - 1);
    if (cx < nx - 1) stack.push(i + 1);
    if (cy > 0) stack.push(i - nx);
    if (cy < ny - 1) stack.push(i + nx);
  }
}
