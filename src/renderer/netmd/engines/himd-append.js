const { HiMDWriteStream, BLOCK_SIZE } = require('himd-js')

// himd-js 0.2.15 starts an asynchronous USB seek in openWriteStream()
// without waiting for it. The first MP3 block can race that seek.
module.exports = async function openAppendStream (disc) {
  const path = disc.getDatanumDependentName('ATDATA', disc.datanum)
  const file = await disc.filesystem.open(path, 'rw')
  try {
    if (file.length % BLOCK_SIZE !== 0) throw new Error('Incomplete Hi-MD audio block. Cannot append safely.')
    await file.seek(file.length)
    return new HiMDWriteStream(disc, file)
  } catch (error) {
    await file.close()
    throw error
  }
}
