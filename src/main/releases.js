// Which GitHub release, if any, is newer than this copy (src/main/updater.js).
// Pure functions, tested in test/updater/releases.test.js.

// "2.0.0-alpha.2" -> { nums: [2, 0, 0], pre: ['alpha', 2] }
function parseVersion (version) {
  const [core, pre] = String(version || '').replace(/^v/, '').split('-')
  return {
    nums: core.split('.').map(n => parseInt(n, 10) || 0),
    pre: pre ? pre.split('.').map(part => (/^\d+$/.test(part) ? parseInt(part, 10) : part)) : []
  }
}

// Semantic version order: 2.0.0-alpha.2 < 2.0.0-alpha.10 < 2.0.0-beta.1 < 2.0.0
function compareVersions (a, b) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  for (let i = 0; i < 3; i++) {
    if ((x.nums[i] || 0) !== (y.nums[i] || 0)) return (x.nums[i] || 0) < (y.nums[i] || 0) ? -1 : 1
  }
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : (x.pre.length ? -1 : 1)
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i]
    const q = y.pre[i]
    if (p === undefined) return -1
    if (q === undefined) return 1
    if (p === q) continue
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1
    if (typeof p === 'number') return -1
    if (typeof q === 'number') return 1
    return p < q ? -1 : 1
  }
  return 0
}

const isPrerelease = version => parseVersion(version).pre.length > 0

// The newest published release (from GitHub's list) newer than `current`.
// Pre-releases are only offered to copies that are themselves a pre-release,
// so people on a stable version aren't moved onto an alpha.
function newerRelease (releases, current) {
  const candidates = (releases || []).filter(release => release && !release.draft && release.tag_name &&
    (isPrerelease(current) || (!release.prerelease && !isPrerelease(release.tag_name))) &&
    compareVersions(release.tag_name, current) > 0)
  candidates.sort((a, b) => compareVersions(b.tag_name, a.tag_name))
  return candidates[0] || null
}

// Release notes are Markdown; the notice shows them as plain text
function plainNotes (markdown) {
  return String(markdown || '')
    .replace(/\r/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

module.exports = { compareVersions, newerRelease, plainNotes, isPrerelease }
