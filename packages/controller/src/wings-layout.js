import { xboxProfile } from './xbox-profile.js';

/**
 * Wings: the Xbox-style default rearranged for a large, nearly square
 * landscape canvas such as an open iPhone Duo. The open device is held like a
 * book, so each half carries one side of the gamepad and the crease down the
 * middle stays clear. The extra height goes to a shoulder column on each outer
 * edge; the top middle, out of thumb reach, is left for the glance cards the
 * app draws there (see wingsGlance).
 *
 * Only geometry changes. Ids, labels, colours and mappings stay the profile's
 * own, so a remapped or renamed button keeps its meaning when the layout
 * switches between the open and closed screens.
 */
const frames = {
  lt: { x: 0.024, y: 0.085, width: 0.196, height: 0.16 },
  lb: { x: 0.024, y: 0.265, width: 0.196, height: 0.1 },
  rt: { x: 0.78, y: 0.085, width: 0.196, height: 0.16 },
  rb: { x: 0.78, y: 0.265, width: 0.196, height: 0.1 },
  'left-stick': { x: 0.045, y: 0.42, width: 0.21, height: 0.299 },
  'right-stick': { x: 0.54, y: 0.697, width: 0.18, height: 0.256 },
  up: { x: 0.308, y: 0.691, width: 0.064, height: 0.091 },
  left: { x: 0.24, y: 0.788, width: 0.064, height: 0.091 },
  right: { x: 0.376, y: 0.788, width: 0.064, height: 0.091 },
  down: { x: 0.308, y: 0.885, width: 0.064, height: 0.091 },
  y: { x: 0.81, y: 0.45, width: 0.08, height: 0.114 },
  x: { x: 0.728, y: 0.566, width: 0.08, height: 0.114 },
  b: { x: 0.892, y: 0.566, width: 0.08, height: 0.114 },
  a: { x: 0.81, y: 0.683, width: 0.08, height: 0.114 },
  back: { x: 0.404, y: 0.427, width: 0.056, height: 0.08 },
  start: { x: 0.54, y: 0.427, width: 0.056, height: 0.08 },
  ls: { x: 0.07, y: 0.848, width: 0.064, height: 0.091 },
  rs: { x: 0.9, y: 0.853, width: 0.064, height: 0.091 },
};
export const wingsFrames = Object.freeze(Object.fromEntries(Object.entries(frames).map(([id, frame]) => [id, Object.freeze(frame)])));

/** Where the two glance cards sit, as fractions of the canvas. Nothing in
 * wingsFrames enters these rectangles. */
export const wingsGlance = Object.freeze({
  left: Object.freeze({ x: 0.236, y: 0.034, width: 0.228, height: 0.296 }),
  right: Object.freeze({ x: 0.536, y: 0.034, width: 0.228, height: 0.296 }),
});

/** A canvas this big and this square is an open foldable (or a similar large
 * screen). A closed iPhone Duo (about 680 × 470 points) and every slab iPhone
 * in landscape (2:1 or wider) fall outside it and keep the standard layout. */
export const wingsViewport = Object.freeze({ minimumWidth: 800, minimumHeight: 520, maximumAspect: 1.75 });
export function isWingsViewport(viewport) {
  if (!viewport || !(viewport.width > 0) || !(viewport.height > 0)) return false;
  return viewport.width >= wingsViewport.minimumWidth && viewport.height >= wingsViewport.minimumHeight &&
    viewport.width / viewport.height <= wingsViewport.maximumAspect;
}

const same = (a, b) => ['x', 'y', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) < 1e-9);
const standardFrames = new Map(xboxProfile.controls.map(control => [control.id, control.frame]));
/** True while a profile still has the built-in Xbox geometry: the same
 * controls, none moved, resized, added or removed. Remaps and new names
 * don't count; the player placed nothing, so Wings can place it. */
export function hasStandardGeometry(profile) {
  const controls = profile?.controls;
  if (!Array.isArray(controls) || controls.length !== standardFrames.size) return false;
  return controls.every(control => standardFrames.has(control.id) && control.type === xboxProfile.controls.find(item => item.id === control.id)?.type && same(control.frame, standardFrames.get(control.id)));
}

/** The profile to draw and hit-test on this canvas: the Wings arrangement on
 * an open foldable when the player hasn't placed controls themselves,
 * otherwise the profile unchanged. */
export function adaptLayout(profile, viewport) {
  if (!isWingsViewport(viewport) || !hasStandardGeometry(profile)) return { profile, wings: false };
  return { profile: { ...profile, controls: profile.controls.map(control => ({ ...control, frame: { ...wingsFrames[control.id] } })) }, wings: true };
}
