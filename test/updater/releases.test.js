const test = require('node:test')
const assert = require('node:assert')
const { compareVersions, newerRelease, plainNotes } = require('../../src/main/releases')

test('versions sort the semantic way, pre-releases before the release', () => {
  const sorted = ['2.0.0', '1.2.1', '2.0.0-alpha.10', '2.0.0-beta.1', '2.0.0-alpha.2', 'v2.0.1'].sort(compareVersions)
  assert.deepStrictEqual(sorted, ['1.2.1', '2.0.0-alpha.2', '2.0.0-alpha.10', '2.0.0-beta.1', '2.0.0', 'v2.0.1'])
  assert.strictEqual(compareVersions('v2.0.0', '2.0.0'), 0)
})

test('offers the newest published release newer than this copy', () => {
  const releases = [
    { tag_name: 'v2.0.0-alpha.3', prerelease: true },
    { tag_name: 'v2.0.0-alpha.4', prerelease: true, draft: true },
    { tag_name: 'v1.2.1', prerelease: false }
  ]
  // An alpha tester is offered the next alpha, not the draft
  assert.strictEqual(newerRelease(releases, '2.0.0-alpha.2').tag_name, 'v2.0.0-alpha.3')
  // Someone on a stable version isn't moved onto an alpha
  assert.strictEqual(newerRelease(releases, '1.2.1'), null)
  assert.strictEqual(newerRelease(releases.concat({ tag_name: 'v2.0.0', prerelease: false }), '1.2.1').tag_name, 'v2.0.0')
  // Up to date
  assert.strictEqual(newerRelease(releases, '2.0.0-alpha.3'), null)
})

test('release notes become plain text', () => {
  assert.strictEqual(plainNotes('## Changes\r\n- **Faster** transfers\n- See [the docs](https://x)'), 'Changes\n• Faster transfers\n• See the docs')
})
