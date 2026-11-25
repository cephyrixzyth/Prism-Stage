export function startNavigation(current = -1) {
  return { current, past: [], future: [], visited: current < 0 ? [] : [current] };
}

// Keep a short history of actual takes and a separate bag for the current shuffle cycle.
// Return a proposal so a failed deck preparation cannot consume a cue.
export function nextNavigation(cursor, count, order, direction = 1, random = Math.random) {
  if (!count) return null;
  const { current, past, future } = cursor;
  let { visited } = cursor;
  if (direction < 0) {
    if (!past.length) return null;
    return {
      current: past.at(-1),
      past: past.slice(0, -1),
      future: [...future, current],
      visited,
    };
  }
  let next;
  if (future.length) next = future.at(-1);
  else if (order === 'shuffle') {
    const newCycle = visited.length >= count;
    const exclude = newCycle ? (count > 1 ? [current] : []) : visited;
    const pool = Array.from({ length: count }, (_, i) => i).filter((i) => !exclude.includes(i));
    next = pool[Math.floor(random() * pool.length)];
    visited = newCycle ? [next] : [...visited, next];
  } else next = (current + 1) % count;
  return {
    current: next,
    past: current < 0 ? [] : [...past.slice(-255), current],
    future: future.slice(0, -1),
    visited,
  };
}
