const { createPrivateKey, createPublicKey, sign } = require('crypto')
const { writeFileSync } = require('fs')
const { version } = require('../package.json')
const { signingPayload } = require('../src/main/linux-update')
const { publicKey } = require('../src/main/linux-update-key.json')

async function main () {
  if (!process.env.LINUX_UPDATE_PRIVATE_KEY) {
    console.warn('No Linux update key. Only manual Linux downloads will be available.')
    return
  }
  if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + version) {
    throw new Error('Release tag must match v' + version)
  }
  const key = createPrivateKey(process.env.LINUX_UPDATE_PRIVATE_KEY)
  if (!createPublicKey(key).equals(createPublicKey(publicKey))) throw new Error('Wrong Linux update signing key')
  for (const format of ['AppImage', 'deb']) {
    const name = 'Platinum-MD-' + version + '-linux.' + format
    const file = 'downloads/' + name
    writeFileSync(file + '.sig', sign(null, await signingPayload(file, name), key))
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
