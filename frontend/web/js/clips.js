// Recorded answers, in memory only: closing or reloading the page deletes them.

const clips = new Map();
let nextId = 1;

export function addClip({ blob, frames }) {
  const id = `${Date.now()}-${nextId++}`;
  clips.set(id, { url: URL.createObjectURL(blob), type: blob.type, frames });
  return id;
}
export const getClip = (id) => clips.get(id);
export function dropClip(id) {
  if (clips.has(id)) URL.revokeObjectURL(clips.get(id).url);
  clips.delete(id);
}
export const dropAllClips = () => [...clips.keys()].forEach(dropClip);
