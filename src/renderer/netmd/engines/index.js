import { HIMD_ACCESS_DIRECT, HIMD_ACCESS_FILESYSTEM, createHiMdJsEngine } from './himdJsEngine'
import { createNetMdJsEngine } from './netmdJsEngine'

export { HIMD_ACCESS_DIRECT, HIMD_ACCESS_FILESYSTEM }

export function getEngine (mode, himdPath, himdAccessMode) {
  if (mode === 'himd') return createHiMdJsEngine(himdPath, himdAccessMode || HIMD_ACCESS_FILESYSTEM)
  return createNetMdJsEngine()
}
