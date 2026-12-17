// Electron's default Squirrel.Mac feed is one JSON document per signed ZIP.
// Only request it after checking the release version and channel ourselves.
const REPO = 'gavinbenda/platinum-md'
const RELEASES_URL = `https://github.com/${REPO}/releases`

function macFiles (tag, arch) {
  if (!['arm64', 'x64'].includes(arch) || !/^v\d+\.\d+\.\d+(-[a-zA-Z0-9]+(\.[a-zA-Z0-9]+)*)?$/.test(tag)) return null
  const base = `Platinum-MD-${tag.slice(1)}-mac-${arch}`
  const zip = base + '.zip'
  const feed = base + '.json'
  const root = RELEASES_URL + '/download/' + tag + '/'
  return { zip, feed, url: root + zip, feedUrl: root + feed }
}

function macFeed (release, arch) {
  const files = macFiles(release.tag_name, arch)
  const assets = release.assets || []
  if (!files || ![files.zip, files.feed].every(name =>
    assets.some(asset => asset.name === name && asset.state === 'uploaded' && asset.size > 0))) return null
  return files.feedUrl
}

module.exports = { REPO, RELEASES_URL, macFiles, macFeed }
