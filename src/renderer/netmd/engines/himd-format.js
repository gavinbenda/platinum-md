const names = { AT3: 'AT3', 'A3+': 'AT3+', PCM: 'LPCM', MP3: 'MP3' }

module.exports = function hiMdFormat ({ encoding, bitrate }) {
  if (encoding === 'A3+') {
    if (Number(bitrate) === 256) return 'Hi-SP'
    if (Number(bitrate) === 64) return 'Hi-LP'
  }
  if (encoding === 'AT3') {
    if (Number(bitrate) === 132) return 'LP2'
    if (Number(bitrate) === 66) return 'LP4'
  }
  return names[encoding] || encoding
}
