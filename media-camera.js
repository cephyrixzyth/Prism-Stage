const subscribers = new Set();
let stream = null,
  owners = 0,
  generation = 0,
  requesting = false;
function emit() {
  for (const listener of subscribers) listener(stream);
}
export function cameraStatus() {
  return { stream, requesting };
}
export function stopCamera() {
  generation++;
  requesting = false;
  const old = stream;
  stream = null;
  for (const track of old?.getTracks() || []) {
    track.onended = null;
    track.stop();
  }
  emit();
}
export function keepCamera(listener) {
  owners++;
  subscribers.add(listener);
  listener(stream);
  let alive = true;
  return () => {
    if (!alive) return;
    alive = false;
    subscribers.delete(listener);
    owners--;
    // A compositor creates the replacement player before disposing its old slot.
    queueMicrotask(() => {
      if (!owners) stopCamera();
    });
  };
}
// This is called only by the explicit Enable camera button.
export async function enableCamera() {
  if (stream || requesting) return;
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('Camera input needs a secure localhost or HTTPS page and browser camera support.');
  const ticket = ++generation;
  requesting = true;
  emit();
  try {
    const obtained = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (ticket !== generation || !owners) {
      obtained.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = obtained;
    for (const track of stream.getVideoTracks()) track.onended = stopCamera;
  } catch (e) {
    if (ticket !== generation) return;
    const note =
      e.name === 'NotAllowedError'
        ? 'Camera access was denied. Allow video for this local studio, then click Enable camera.'
        : e.name === 'NotFoundError'
          ? 'No camera was found. Connect a camera and try again.'
          : 'The camera could not start. Check the device and its availability.';
    throw new Error(note);
  } finally {
    if (ticket === generation) {
      requesting = false;
      emit();
    }
  }
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', stopCamera);
