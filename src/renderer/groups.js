// Editing a disc's groups. Pure functions, tested in test/tracklist/groups.test.js.
//
// A group is a named run of consecutive tracks (MiniDisc stores them as track
// ranges in the disc title; Hi-MD as start/length records). groups here are
// [{ title, tracks: [0-based track numbers] }], named groups only, in any order;
// tracks not in a group are simply left out.

const sorted = list => [...list].sort((a, b) => a - b)
const consecutive = list => sorted(list).every((n, i, all) => i === 0 || n === all[i - 1] + 1)

function normalise (groups) {
  return groups
    .filter(group => group.tracks.length)
    .map(group => ({ title: group.title, tracks: sorted(group.tracks) }))
    .sort((a, b) => a.tracks[0] - b.tracks[0])
}

// Put these tracks in a new group. They leave any group they were in; that's
// refused if it would split an existing group into two parts.
function groupTracks (groups, tracks, title) {
  if (!tracks.length) throw new Error('Select the tracks to group first.')
  if (!consecutive(tracks)) throw new Error('A group has to be consecutive tracks. Move the tracks next to each other first.')
  const taken = new Set(tracks)
  const remaining = groups.map(group => ({ title: group.title, tracks: group.tracks.filter(n => !taken.has(n)) }))
  const split = remaining.find(group => group.tracks.length && !consecutive(group.tracks))
  if (split) throw new Error(`That would split the group "${split.title}" in two. Choose tracks at its start or end, or ungroup it first.`)
  return normalise([...remaining, { title: String(title || '').trim() || 'New group', tracks }])
}

function renameGroup (groups, index, title) {
  return normalise(groups.map((group, i) => i === index ? { ...group, title: String(title || '').trim() || group.title } : group))
}

function ungroup (groups, index) {
  return normalise(groups.filter((_, i) => i !== index))
}

// Two groups can share a title ("New group" is the default), so a chosen group
// is remembered as { title, nth }: which one of that title, in disc order.
const sameTitle = (groups, title) => groups
  .map((group, index) => ({ index, title: group.title, first: Math.min(...group.tracks) }))
  .filter(group => group.title === title)
  .sort((a, b) => a.first - b.first)

function groupRef (groups, index) {
  const { title } = groups[index]
  return { title, nth: sameTitle(groups, title).findIndex(group => group.index === index) }
}

// The index of the group a groupRef() means, or -1 if it's gone
function findGroup (groups, ref) {
  const found = ref && sameTitle(groups, ref.title)[ref.nth]
  return found ? found.index : -1
}

// A track has been moved to `position` (just after the last track of the group
// at index `target`): tracks from there on shift down one, and it gains it.
function insertIntoGroup (groups, target, position) {
  return normalise(groups.map((group, i) => ({
    title: group.title,
    tracks: [
      ...group.tracks.map(n => n >= position ? n + 1 : n),
      ...(i === target ? [position] : [])
    ]
  })))
}

// After tracks are deleted, later tracks move up; groups are stored as
// track ranges, so shift them to match and drop the deleted tracks.
function afterTracksDeleted (groups, deleted) {
  const gone = sorted(deleted)
  const shift = n => n - gone.filter(d => d < n).length
  return normalise(groups.map(group => ({
    title: group.title,
    tracks: group.tracks.filter(n => !gone.includes(n)).map(shift)
  })))
}

// After moving track `from` to position `to` on a disc of `count` tracks.
// Every track's number changes as in an array splice; the moved track joins
// the group at index `join` (null for none), or, if join is undefined, the group it lands
// inside of (both neighbours in it), else no group. Throws if a group would
// end up split.
function afterTrackMoved (groups, count, from, to, join) {
  const order = Array.from({ length: count }, (_, i) => i)
  order.splice(to, 0, order.splice(from, 1)[0])
  const newIndex = old => order.indexOf(old)
  const moved = groups.map(group => ({ title: group.title, tracks: group.tracks.filter(n => n !== from).map(newIndex) }))
  if (join === undefined) {
    const owner = n => moved.findIndex(group => group.tracks.includes(n))
    const before = owner(to - 1)
    join = before !== -1 && before === owner(to + 1) ? before : null
  }
  if (join !== null && moved[join]) moved[join].tracks.push(to)
  const result = normalise(moved)
  const split = result.find(group => !consecutive(group.tracks))
  if (split) throw new Error(`That would split the group "${split.title}". Drop the track inside the group or outside it.`)
  return result
}

// On an untitled disc the first entry may be a group such as "1-2;Mix//".
// Never write that range back as the disc name when editing another group.
function discNameFrom (raw, fullWidth = false) {
  if (!raw) return ''
  const prefix = fullWidth ? '０；' : '0;'
  const separator = fullWidth ? '／／' : '//'
  const first = raw.split(separator, 1)[0]
  if (first.startsWith(prefix)) return first.slice(prefix.length)
  if (first !== raw && /^[0-9０-９]+(?:[-－][0-9０-９]+)?[;；]/.test(first)) return ''
  return first
}

// The raw full-width disc title with the disc's name replaced ('' for none)
// and its groups kept. Name in full-width characters.
function renamedFullWidth (raw, name) {
  const end = raw.indexOf('／／')
  if (end === -1) return name
  // The first entry is the disc's name, or on an untitled disc a group
  const untitled = !raw.startsWith('０；') && discNameFrom(raw, true) === ''
  const groups = untitled ? raw : raw.slice(end + 2)
  if (!groups) return name
  return name ? `０；${name}／／${groups}` : groups
}

module.exports = { discNameFrom, renamedFullWidth, groupRef, findGroup, groupTracks, renameGroup, ungroup, insertIntoGroup, afterTracksDeleted, afterTrackMoved, normalise, consecutive }
