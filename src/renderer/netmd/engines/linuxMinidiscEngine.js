import { netmdcliPath } from '@/binaries'
import { halfWidthTitle } from '@/titles'

function spawnCli (args, onStdout) {
  return new Promise((resolve, reject) => {
    let output = ''
    let stderr = ''
    const child = require('child_process').spawn(netmdcliPath, args)

    child.on('error', (error) => {
      reject(new Error('Failed to start netmdcli: ' + error.message +
        '. Ensure the binary exists at: ' + netmdcliPath))
    })

    child.stdout.on('data', (data) => {
      const message = data.toString()
      output += message
      if (onStdout) {
        onStdout(message)
      }
    })

    child.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve(output)
        return
      }
      if (signal) {
        reject(new Error('netmdcli was killed by signal ' + signal +
          (stderr ? ': ' + stderr.trim() : '') +
          '. The binary may be missing a required library or be the wrong architecture.'))
        return
      }
      reject(new Error('netmdcli failed with exit code ' + code +
        (stderr ? ': ' + stderr.trim() : '')))
    })
  })
}

export function createLinuxMinidiscEngine () {
  return {
    id: 'linux-minidisc',
    async readDisc () {
      const output = await spawnCli(['-v'])
      if (!output || !output.trim()) {
        throw new Error('Linux-Minidisc returned empty output')
      }

      let jsonData
      try {
        jsonData = JSON.parse(output)
      } catch (error) {
        if (output.includes('no NetMD device')) {
          throw new Error('No NetMD devices found')
        }
        throw new Error('Linux-Minidisc did not return valid JSON')
      }

      const trackList = Object.keys(jsonData.tracks || {}).map((key) => jsonData.tracks[key])

      // Sanity checks for stale/invalid data from netmdcli
      if ((jsonData.recordedTime !== '00:00:00.00' && trackList.length === 0) ||
          (jsonData.recordedTime === '00:00:00.00' && jsonData.availableTime === '00:00:00.00')) {
        throw new Error('Device not ready, recordedTime: ' + jsonData.recordedTime +
          ' availableTime: ' + jsonData.availableTime + ' Tracks: ' + trackList.length)
      }
      if (trackList.length > 0) {
        const first = trackList[0]
        if (first.protect === 'UNKNOWN' && first.bitrate === 'UNKNOWN' && first.name === '') {
          throw new Error('Device not ready, returned placeholder data')
        }
      }

      return {
        info: jsonData,
        tracks: trackList,
        groups: [],
        deviceName: jsonData.device || ''
      }
    },
    async deleteTrack (from, to) {
      await spawnCli(['delete', String(from), String(to)])
    },
    async renameTrack (trackNo, title) {
      await spawnCli(['rename', String(trackNo), halfWidthTitle(title)])
    },
    async renameDisc (title) {
      await spawnCli(['settitle', String(title)])
    },
    async eraseDisc () {
      const { tracks } = await this.readDisc()
      if (tracks.length) await spawnCli(['delete', '0', String(tracks.length - 1)])
      await spawnCli(['settitle', ''])
    },
    async moveTrack (from, to) {
      await spawnCli(['move', String(from), String(to)])
    },
    async runAction (action, trackNo = 0) {
      await spawnCli([String(action), String(trackNo)])
    },
    async sendTrack (file, trackTitle, onProgress, conversionMode) {
      await spawnCli(['-v', 'send', file, halfWidthTitle(trackTitle)], (message) => {
        if (!onProgress) return
        if (message.includes('%) transferred')) {
          onProgress(message.split('bytes (').pop().split(') transferred')[0])
        }
      })
    },
    async recvTrack (trackNo, downloadFile, onProgress) {
      await spawnCli(['-v', 'recv', String(trackNo), downloadFile], (message) => {
        if (!onProgress) return
        if (message.match(/\d\d\.\d/)) {
          onProgress(message)
        }
      })
      return downloadFile
    }
  }
}
