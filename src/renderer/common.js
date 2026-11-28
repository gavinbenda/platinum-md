import bus from '@/bus'
const fs = require('fs-extra')
// Our own audio-only, LGPL ffmpeg (scripts/build-ffmpeg.sh), one per OS/arch
const { ffmpegPath } = require('./ffmpeg-path')
const ffmpeg = require('fluent-ffmpeg')
ffmpeg.setFfmpegPath(ffmpegPath())

/**
  * Convert audio file to WAV file using ffmpeg
  * This MUST be 44100 and 16bit for the atrac encoder to work
  */
// tags: a title string (MP3 only, as before), or an object of
// { title, artist, album, albumArtist, track, tracks } written into the
// output file's tags (FLAC, MP3 and WAV)
function tagOptions (tags) {
  if (!tags || typeof tags !== 'object') return []
  const values = {
    title: tags.title,
    artist: tags.artist,
    album: tags.album,
    album_artist: tags.albumArtist,
    track: tags.track ? (tags.tracks ? `${tags.track}/${tags.tracks}` : String(tags.track)) : ''
  }
  return Object.entries(values).filter(([, value]) => value).flatMap(([key, value]) => ['-metadata', `${key}=${value}`])
}

export async function convertAudio (source, dest, format, title = null) {
  return new Promise((resolve, reject) => {
    // Start conversion
    let codec = ['-acodec', 'pcm_s16le', ...tagOptions(title)]
    console.log('Starting WAV conversion process using ffmpeg: ' + source + ' --> ' + dest)
    switch (format) {
      case ('FLAC'):
        codec = ['-acodec', 'flac', ...tagOptions(title)]
        break
      case ('MP3'):
        if (title && typeof title === 'object') {
          codec = [...tagOptions(title), '-acodec', 'mp3', '-b:a', '256k', '-ar', '44100']
        } else if (title !== null) {
          codec = ['-metadata', 'title=' + title, '-acodec', 'mp3', '-b:a', '256k', '-ar', '44100']
        } else {
          codec = ['-acodec', 'mp3', '-b:a', '256k', '-ar', '44100']
        }
        break
    }
    ffmpeg(source)
      .output(dest)
      // As separate arguments: given one array, fluent-ffmpeg splits any
      // option with exactly one space in two ("album=State Champs")
      .outputOptions(...codec)
      .audioFrequency(44100)
      .audioChannels(2)
      .on('start', function (commandLine) {
        console.log('Spawned Ffmpeg with command: ', commandLine)
      })
      .on('progress', function (progress) {
        console.log('Processing: ' + progress.timemark + ' done ' + progress.targetSize + ' kilobytes')
        bus.$emit('netmd-status', { progress: 'Converting Track', progressPercent: Math.round(progress.percent) + '%' })
      })
      // If successful, resolve
      .on('end', function () {
        console.log('ffmpeg completed successfully')
        bus.$emit('netmd-status', { progress: 'Idle', progressPercent: 0 })
        resolve()
      })
      // Reject if we get any errors
      .on('error', function (err) {
        console.log('ffmpeg error: ' + err.message)
        reject(err)
      })
      .run()
  })
}

/**
  * Strip ID3v2 tag from mp3 file
  */
export async function stripID3 (source, dest) {
  return new Promise((resolve, reject) => {
    // Start conversion
    let codec = ['-acodec', 'pcm_s16le']
    console.log('Starting ID3 strip using ffmpeg: ' + source + ' --> ' + dest)
    codec = ['-codec:a', 'copy', '-map', 'a']
    ffmpeg(source)
      .output(dest)
      // As separate arguments: given one array, fluent-ffmpeg splits any
      // option with exactly one space in two ("album=State Champs")
      .outputOptions(...codec)
      .on('start', function (commandLine) {
        console.log('Spawned Ffmpeg with command: ', commandLine)
      })
      .on('progress', function (progress) {
        console.log('Processing: ' + progress.timemark + ' done ' + progress.targetSize + ' kilobytes')
      })
      // If successful, resolve
      .on('end', function () {
        console.log('ffmpeg completed successfully')
        resolve()
      })
      // Reject if we get any errors
      .on('error', function (err) {
        console.log('ffmpeg error: ' + err.message)
        reject(err)
      })
      .run()
  })
}

/**
  * Make sure temp directory actually exists, if not create it
  */
export function ensureDirSync (dirpath) {
  try {
    fs.mkdirSync(dirpath, { recursive: true })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
}
