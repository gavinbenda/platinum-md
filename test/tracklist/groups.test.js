const test = require('node:test')
const assert = require('node:assert')
const { discNameFrom, groupTracks, renameGroup, ungroup } = require('../../src/renderer/groups')

const discGroups = [{ title: 'Side A', tracks: [0, 1, 2, 3] }, { title: 'Side B', tracks: [6, 7] }]

test('groups consecutive tracks, keeping groups in disc order', () => {
  const next = groupTracks(discGroups, [4, 5], 'Interlude')
  assert.deepStrictEqual(next.map(g => [g.title, g.tracks]), [['Side A', [0, 1, 2, 3]], ['Interlude', [4, 5]], ['Side B', [6, 7]]])
})

test('refuses tracks that are not consecutive', () => {
  assert.throws(() => groupTracks(discGroups, [4, 6], 'X'), /consecutive/)
})

test('takes tracks from the edge of an existing group', () => {
  const next = groupTracks(discGroups, [2, 3, 4], 'Mix')
  assert.deepStrictEqual(next.map(g => [g.title, g.tracks]), [['Side A', [0, 1]], ['Mix', [2, 3, 4]], ['Side B', [6, 7]]])
})

test('refuses to split an existing group in two', () => {
  assert.throws(() => groupTracks(discGroups, [1, 2], 'Middle'), /split the group "Side A"/)
})

test('swallowing a whole group removes it', () => {
  const next = groupTracks(discGroups, [5, 6, 7, 8], 'All of B')
  assert.deepStrictEqual(next.map(g => g.title), ['Side A', 'All of B'])
})

test('rename and ungroup', () => {
  assert.strictEqual(renameGroup(discGroups, 1, 'Flip side')[1].title, 'Flip side')
  assert.strictEqual(renameGroup(discGroups, 1, '  ')[1].title, 'Side B')
  assert.deepStrictEqual(ungroup(discGroups, 0).map(g => g.title), ['Side B'])
})

test('a new track moved to the end of a group joins it; later groups shift', () => {
  const { insertIntoGroup } = require('../../src/renderer/groups')
  // Disc: Side A = 1-4, Side B = 7-8; a new 10th track is moved to position 4 (after Side A)
  const next = insertIntoGroup(discGroups, 0, 4)
  assert.deepStrictEqual(next.map(g => [g.title, g.tracks]), [['Side A', [0, 1, 2, 3, 4]], ['Side B', [7, 8]]])
  // Into the last group: nothing after it moves
  assert.deepStrictEqual(insertIntoGroup(discGroups, 1, 8).map(g => g.tracks), [[0, 1, 2, 3], [6, 7, 8]])
})

test('deleting tracks shifts later groups up and drops emptied groups', () => {
  const { afterTracksDeleted } = require('../../src/renderer/groups')
  // Delete all of Side A (tracks 1-4): Side B moves from 7-8 to 3-4
  assert.deepStrictEqual(afterTracksDeleted(discGroups, [0, 1, 2, 3]).map(g => [g.title, g.tracks]), [['Side B', [2, 3]]])
  // Delete one ungrouped track (6th) and one from Side A
  assert.deepStrictEqual(afterTracksDeleted(discGroups, [5, 1]).map(g => [g.title, g.tracks]), [['Side A', [0, 1, 2]], ['Side B', [4, 5]]])
})

test('moving a track re-numbers the groups like the disc', () => {
  const { afterTrackMoved } = require('../../src/renderer/groups')
  // 9 tracks: Side A 1-4, ungrouped 5-6, Side B 7-8, ungrouped 9
  // Move ungrouped track 9 to the start, ungrouped: both groups shift down one
  assert.deepStrictEqual(afterTrackMoved(discGroups, 9, 8, 0, null).map(g => [g.title, g.tracks]), [['Side A', [1, 2, 3, 4]], ['Side B', [7, 8]]])
  // Move track 9 into Side B (dropped on it): Side B grows
  assert.deepStrictEqual(afterTrackMoved(discGroups, 9, 8, 7, 1).map(g => [g.title, g.tracks]), [['Side A', [0, 1, 2, 3]], ['Side B', [6, 7, 8]]])
  // Move Side A's first track out to the end, ungrouped
  assert.deepStrictEqual(afterTrackMoved(discGroups, 9, 0, 8, null).map(g => [g.title, g.tracks]), [['Side A', [0, 1, 2]], ['Side B', [5, 6]]])
  // Landing between two Side A tracks with no group given joins Side A
  assert.deepStrictEqual(afterTrackMoved(discGroups, 9, 5, 2).map(g => [g.title, g.tracks]), [['Side A', [0, 1, 2, 3, 4]], ['Side B', [6, 7]]])
})

test('a move that would split a group is refused', () => {
  const { afterTrackMoved } = require('../../src/renderer/groups')
  // Dropping an ungrouped track in the middle of Side A but explicitly ungrouped
  assert.throws(() => afterTrackMoved(discGroups, 9, 5, 2, null), /split the group "Side A"/)
})

test('untitled discs keep group ranges out of the disc name', () => {
  assert.equal(discNameFrom('1-2;Group A//3;B//'), '')
  assert.equal(discNameFrom('１－２；音楽／／', true), '')
  assert.equal(discNameFrom('０；／／１；音楽／／', true), '')
  assert.equal(discNameFrom('0;Mix//1;Group A//'), 'Mix')
  assert.equal(discNameFrom('1;Plain title'), '1;Plain title')
})

test('groups with the same name are kept apart', () => {
  const { groupRef, findGroup, insertIntoGroup, afterTrackMoved } = require('../../src/renderer/groups')
  const twins = [{ title: 'New group', tracks: [0, 1] }, { title: 'New group', tracks: [4, 5] }]
  assert.deepStrictEqual(insertIntoGroup(twins, 0, 2).map(g => g.tracks), [[0, 1, 2], [5, 6]])
  assert.deepStrictEqual(afterTrackMoved(twins, 7, 6, 6, 1).map(g => g.tracks), [[0, 1], [4, 5, 6]])
  const second = groupRef(twins, 1)
  assert.deepStrictEqual(second, { title: 'New group', nth: 1 })
  assert.equal(findGroup(twins, second), 1)
  assert.equal(findGroup([...twins].reverse(), second), 0, 'by place on the disc, not in the list')
  assert.equal(findGroup(twins.slice(0, 1), second), -1)
  assert.equal(findGroup(twins, null), -1)
})

test('a full-width disc name is replaced without losing its groups', () => {
  const { renamedFullWidth } = require('../../src/renderer/groups')
  assert.equal(renamedFullWidth('０；古い／／１－２；音楽／／', '新'), '０；新／／１－２；音楽／／')
  assert.equal(renamedFullWidth('１；音楽／／', '新'), '０；新／／１；音楽／／')
  assert.equal(renamedFullWidth('０；古い／／１；音楽／／', ''), '１；音楽／／')
  assert.equal(renamedFullWidth('古い', '新'), '新')
  assert.equal(renamedFullWidth('古い', ''), '')
})
