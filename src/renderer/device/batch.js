// A batch also owns time between USB commands (encoding, tagging and cleanup).
let active
let closing = false

function beginBatch () {
  if (closing || active) return null
  let finish
  active = {
    stopped: false,
    done: new Promise(resolve => { finish = resolve }),
    finish () {
      if (active === this) active = null
      finish()
    }
  }
  return active
}

async function finishForClose (confirm) {
  const batch = active
  if (batch && !batch.stopped && !await confirm()) return false
  // The user may have started another batch while the dialog was open.
  if (active && active !== batch) return false
  closing = true
  if (batch) {
    batch.stopped = true
    await batch.done
  }
  return true
}

module.exports = { beginBatch, finishForClose }
