'use strict'

import path from 'path'
import getPlatform from './get-platform'

const remote = require('@electron/remote')

const IS_PROD = process.env.NODE_ENV === 'production'
const root = process.cwd()
const { getAppPath } = remote.app

export const platform = getPlatform()

const binariesPath =
  IS_PROD
    ? path.join(path.dirname(getAppPath()), '..', './Resources', './bin')
    : path.join(root, './resources', platform, './bin')

// ATRAC3 encoding runs in main-process WASM workers; no native encoder is needed.
export const ffmpegPath = path.resolve(path.join(binariesPath, './ffmpeg'))
export const netmdcliPath = path.resolve(path.join(binariesPath, './netmdcli'))
export const himdcliPath = path.resolve(path.join(binariesPath, './himdcli'))
