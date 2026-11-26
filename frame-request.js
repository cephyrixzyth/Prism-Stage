// Players that finish loading or seeking asynchronously ask the Studio for one more
// frame, so a paused program does not keep showing a blank or superseded image.
const listeners = new Set();
export function requestFrame() {
  for (const listener of listeners) listener();
}
export function onFrameRequest(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
