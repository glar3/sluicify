// Where an action menu goes, as plain geometry (viewport coordinates), so it can be unit tested.
// It opens under its trigger, flips above when there is more room there, slides sideways to stay on
// screen, and caps its height to the room left so every item stays reachable by scrolling inside it.

export const GAP = 6;
export const EDGE = 8;
export const MIN_HEIGHT = 96;

// trigger: { left, right, top, bottom }. view: { left, top, width, height } (the visible area).
// size: { width, height } the menu would have with no limits. Returns { left, top, width, height, flipped, scrolls }.
export function placeMenu({ trigger, view, size, align = "end" }) {
  const width = Math.min(size.width, Math.max(0, view.width - EDGE * 2));
  const roomBelow = view.top + view.height - trigger.bottom - GAP - EDGE;
  const roomAbove = trigger.top - GAP - EDGE - view.top;
  const flipped = size.height > roomBelow && roomAbove > roomBelow;
  const room = Math.max(MIN_HEIGHT, Math.min(flipped ? roomAbove : roomBelow, view.height - EDGE * 2));
  const height = Math.min(size.height, room);

  let top = flipped ? trigger.top - GAP - height : trigger.bottom + GAP;
  top = Math.min(Math.max(top, view.top + EDGE), view.top + view.height - EDGE - height);

  let left = align === "start" ? trigger.left : trigger.right - width;
  left = Math.min(Math.max(left, view.left + EDGE), view.left + view.width - EDGE - width);

  return { left, top, width, height, flipped, scrolls: size.height > height };
}
