// The studio has two places that map MIDI: the MIDI controller panel (8 fixed
// actions per device) and Learn on the Performance panel (any control). This
// registry keeps them from both answering the same knob: Learn wins at run
// time, and learning a source in either place removes it from the other.
const owners = new Map();

export const midiSource = (m) => m.kind + ':' + m.channel + ':' + m.address;

/** api: { has(source) -> bool, forget(source) -> label of what was removed, or '' } */
export function registerMidiOwner(name, api) {
  owners.set(name, api);
  return () => owners.get(name) === api && owners.delete(name);
}

/** True when an owner other than `by` already uses this source. */
export function claimedElsewhere(source, by) {
  for (const [name, api] of owners) if (name !== by && api.has(source)) return true;
  return false;
}

/** `by` takes the source: other owners drop it. Returns the labels they removed. */
export function claimMidi(source, by) {
  const removed = [];
  for (const [name, api] of owners) {
    if (name === by || !api.has(source)) continue;
    const label = api.forget(source);
    if (label) removed.push(label);
  }
  return removed;
}
