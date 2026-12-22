/** Camera maths, free of Three.js so the "can I see where I'm going?" requirement is testable. */
export type CameraMode = 'inclinata' | 'piombo' | 'segui' | 'inseguimento';
export const CAMERA_MODES: { id: CameraMode; label: string; pitch: number }[] = [
  { id: 'inclinata', label: 'Inclinata', pitch: 64 },
  { id: 'piombo', label: 'A piombo', pitch: 90 },
  { id: 'segui', label: 'Dall\'alto, ruota con te', pitch: 60 },
  { id: 'inseguimento', label: 'Alle spalle (piano B)', pitch: 24 },
];
export const FOV = 44;
/** Seconds of road the driver must see ahead. */
export const SEE_AHEAD = 2;

export interface Extents { up: number; down: number; side: number }

/** Ground visible around the focus point, in metres, for a camera `dist` away at `pitch` degrees. */
export function extents(dist: number, pitch: number, aspect: number): Extents {
  const p = (pitch * Math.PI) / 180, half = (FOV * Math.PI) / 360;
  const height = dist * Math.sin(p), back = dist * Math.cos(p);
  const hit = (a: number) => height / Math.tan(a); // horizontal distance where a ray at angle a below the horizon lands
  return { up: hit(p - half) - back, down: back - hit(p + half), side: dist * Math.tan(half) * aspect };
}

/**
 * Camera distance. `zoom` (0..1) scales how much speed moves it: less zooming is easier on the stomach,
 * so 0 parks the camera at the far end instead of the near one. You always see the road, seasick or not.
 */
export function distanceFor(speed: number, onFoot: boolean, zoom = 1): number {
  if (onFoot) return 34;
  const far = 98, near = far - 36 * zoom;
  return near + Math.min(1, speed / 36) * (far - near);
}

/** Where to aim, relative to the player, in camera axes (right, up on screen). (dx, dy) = unit travel direction. */
export function lookAhead(speed: number, dx: number, dy: number, e: Extents): { right: number; up: number } {
  const edge = Math.min(Math.abs(dx) > 1e-3 ? e.side / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-3 ? (dy > 0 ? e.up : e.down) / Math.abs(dy) : Infinity);
  const need = SEE_AHEAD * speed + 4 - edge;
  if (need <= 0) return { right: 0, up: 0 };
  // Never push the player closer than 25% to the opposite edge.
  const right = Math.max(-0.75 * e.side, Math.min(0.75 * e.side, dx * need));
  const up = Math.max(-0.75 * e.up, Math.min(0.75 * e.down, dy * need));
  return { right, up };
}

/** Metres of road visible ahead of the player once the look-ahead is applied. */
export function visibleAhead(speed: number, dx: number, dy: number, dist: number, pitch: number, aspect: number): number {
  const e = extents(dist, pitch, aspect), l = lookAhead(speed, dx, dy, e);
  const h = Math.abs(dx) > 1e-3 ? (e.side + Math.sign(dx) * l.right) / Math.abs(dx) : Infinity;
  const v = Math.abs(dy) > 1e-3 ? ((dy > 0 ? e.up : e.down) + Math.sign(dy) * l.up) / Math.abs(dy) : Infinity;
  return Math.min(h, v);
}
