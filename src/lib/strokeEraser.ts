import { isShapeTool, type InkPoint, type InkStroke, type InkToolType } from '../types.ts';

const EPS = 1e-6;
const MIN_FRAGMENT_LENGTH = 1.5;

export interface PrecisionEraseResult {
  strokes: InkStroke[];
  changed: boolean;
  touchedStrokeIds: string[];
}

function lerpPoint(a: InkPoint, b: InkPoint, t: number): InkPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    p: a.p + (b.p - a.p) * t,
    t: Math.round(a.t + (b.t - a.t) * t),
  };
}

function pushUniquePoint(target: InkPoint[], pt: InkPoint): void {
  const prev = target[target.length - 1];
  if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1e-3) {
    target.push(pt);
  }
}

function polylineLength(pts: InkPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

function computeBounds(pts: InkPoint[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function boundsOverlapCircle(
  pts: InkPoint[],
  cx: number,
  cy: number,
  radius: number
): boolean {
  if (pts.length === 0) return false;
  const b = computeBounds(pts);
  return !(
    b.maxX < cx - radius ||
    b.minX > cx + radius ||
    b.maxY < cy - radius ||
    b.minY > cy + radius
  );
}

function boundsOverlapCapsule(
  pts: InkPoint[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number
): boolean {
  if (pts.length === 0) return false;
  const b = computeBounds(pts);
  const minX = Math.min(ax, bx) - radius;
  const maxX = Math.max(ax, bx) + radius;
  const minY = Math.min(ay, by) - radius;
  const maxY = Math.max(ay, by) + radius;
  return !(b.maxX < minX || b.minX > maxX || b.maxY < minY || b.minY > maxY);
}

/**
 * Subtracts a circular eraser (cx, cy, radius) from a single polyline,
 * computing exact circle-segment intersection points so edges are crisp and smooth.
 */
export function subtractCircleFromPolyline(
  points: InkPoint[],
  cx: number,
  cy: number,
  radius: number
): { fragments: InkPoint[][]; modified: boolean } {
  if (points.length === 0) {
    return { fragments: [], modified: false };
  }

  const r2 = radius * radius;

  if (points.length === 1) {
    const dx = points[0].x - cx;
    const dy = points[0].y - cy;
    if (dx * dx + dy * dy <= r2) {
      return { fragments: [], modified: true };
    }
    return { fragments: [points], modified: false };
  }

  if (!boundsOverlapCircle(points, cx, cy, radius)) {
    return { fragments: [points], modified: false };
  }

  const rawFragments: InkPoint[][] = [];
  let current: InkPoint[] = [];
  let modified = false;

  const flushCurrent = () => {
    if (current.length > 0) {
      rawFragments.push(current);
      current = [];
    }
  };

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - cx;
    const fy = a.y - cy;
    const qa = dx * dx + dy * dy;

    if (qa < 1e-10) {
      if (fx * fx + fy * fy <= r2) {
        modified = true;
        flushCurrent();
      } else {
        pushUniquePoint(current, a);
      }
      continue;
    }

    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - r2;
    const disc = qb * qb - 4 * qa * qc;

    if (disc <= 0) {
      // Check midpoint to guard against floating-point edge cases
      const mx = (a.x + b.x) * 0.5 - cx;
      const my = (a.y + b.y) * 0.5 - cy;
      if (mx * mx + my * my <= r2) {
        modified = true;
        flushCurrent();
      } else {
        pushUniquePoint(current, a);
        pushUniquePoint(current, b);
      }
      continue;
    }

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-qb - sqrtDisc) / (2 * qa);
    const t2 = (-qb + sqrtDisc) / (2 * qa);

    const inStart = Math.max(0, t1);
    const inEnd = Math.min(1, t2);

    if (inStart >= inEnd - EPS) {
      // Segment does not enter the interior of the eraser circle
      pushUniquePoint(current, a);
      pushUniquePoint(current, b);
      continue;
    }

    // Segment intersects the eraser circle on (inStart, inEnd)
    modified = true;

    if (inStart > EPS) {
      pushUniquePoint(current, a);
      pushUniquePoint(current, lerpPoint(a, b, inStart));
    }
    flushCurrent();

    if (inEnd < 1 - EPS) {
      const exitPt = lerpPoint(a, b, inEnd);
      pushUniquePoint(current, exitPt);
      pushUniquePoint(current, b);
    }
  }

  flushCurrent();

  if (!modified) {
    return { fragments: [points], modified: false };
  }

  const cleaned = rawFragments.filter(
    (frag) => frag.length >= 2 && polylineLength(frag) >= MIN_FRAGMENT_LENGTH
  );

  return { fragments: cleaned, modified: true };
}

/**
 * Subtracts a swept circular capsule (ax, ay) -> (bx, by) from a polyline.
 * Steps overlapping circles along the drag path so fast swipes never skip gaps.
 */
export function subtractCapsuleFromPolyline(
  points: InkPoint[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number
): { fragments: InkPoint[][]; modified: boolean } {
  if (points.length === 0) {
    return { fragments: [], modified: false };
  }

  if (!boundsOverlapCapsule(points, ax, ay, bx, by, radius)) {
    return { fragments: [points], modified: false };
  }

  const dist = Math.hypot(bx - ax, by - ay);
  const stepDist = Math.max(2, radius * 0.38);
  const steps = dist < 1e-4 ? 0 : Math.max(1, Math.ceil(dist / stepDist));

  let currentFragments: InkPoint[][] = [points];
  let anyModified = false;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = ax + (bx - ax) * t;
    const cy = ay + (by - ay) * t;

    const nextFragments: InkPoint[][] = [];
    for (let f = 0; f < currentFragments.length; f++) {
      const res = subtractCircleFromPolyline(currentFragments[f], cx, cy, radius);
      if (res.modified) anyModified = true;
      for (let k = 0; k < res.fragments.length; k++) {
        nextFragments.push(res.fragments[k]);
      }
    }
    currentFragments = nextFragments;
    if (currentFragments.length === 0) break;
  }

  return { fragments: currentFragments, modified: anyModified };
}

/**
 * Applies a precision eraser sweep across all strokes on a page.
 * Untouched strokes keep their original object references and IDs.
 * Touched strokes (including geometric shapes) are split cleanly into 0..N surviving strokes.
 */
export function eraseStrokesWithCapsule(
  strokes: InkStroke[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  eraserRadius: number,
  buildShapePoints: (points: InkPoint[], tool: InkToolType) => InkPoint[],
  createId: (prefix: string) => string
): PrecisionEraseResult {
  const safeRadius = Math.max(2, eraserRadius);
  const nextStrokes: InkStroke[] = [];
  const touchedStrokeIds: string[] = [];
  let changed = false;

  for (let i = 0; i < strokes.length; i++) {
    const stroke = strokes[i];
    const shapeStroke = isShapeTool(stroke.tool);
    const sourcePoints = shapeStroke
      ? buildShapePoints(stroke.points, stroke.tool)
      : stroke.points;

    if (sourcePoints.length === 0) {
      nextStrokes.push(stroke);
      continue;
    }

    const effectiveRadius = safeRadius + Math.min(stroke.size * 0.25, 4);
    const res = subtractCapsuleFromPolyline(sourcePoints, ax, ay, bx, by, effectiveRadius);

    if (!res.modified) {
      nextStrokes.push(stroke);
      continue;
    }

    changed = true;
    touchedStrokeIds.push(stroke.id);

    const survivingTool: InkToolType = shapeStroke ? 'pen' : stroke.tool;
    for (let f = 0; f < res.fragments.length; f++) {
      nextStrokes.push({
        ...stroke,
        id: createId('str'),
        tool: survivingTool,
        points: res.fragments[f],
      });
    }
  }

  return { strokes: nextStrokes, changed, touchedStrokeIds };
}
