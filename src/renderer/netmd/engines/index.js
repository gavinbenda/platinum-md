import { HIMD_ACCESS_DIRECT, HIMD_ACCESS_FILESYSTEM, createHiMdJsEngine } from './himdJsEngine'
import { createLinuxMinidiscEngine } from './linuxMinidiscEngine'
import { createNetMdJsEngine } from './netmdJsEngine'

export const MD_ENGINE_NETMD_JS = 'netmd-js'
export const MD_ENGINE_LINUX_MINIDISC = 'linux-minidisc'
export { HIMD_ACCESS_DIRECT, HIMD_ACCESS_FILESYSTEM }

export function createMdEngine (engineId) {
  if (engineId === MD_ENGINE_LINUX_MINIDISC) {
    return createLinuxMinidiscEngine()
  }

  if (engineId === MD_ENGINE_NETMD_JS) {
    return createNetMdJsEngine()
  }

  throw new Error('Unknown MD engine: ' + engineId)
}

export function createHiMdEngine (himdPath, himdAccessMode) {
  return createHiMdJsEngine(himdPath, himdAccessMode || HIMD_ACCESS_FILESYSTEM)
}

export function getEngine (mode, mdEngine, himdPath, himdAccessMode) {
  if (mode === 'himd') {
    return createHiMdEngine(himdPath, himdAccessMode)
  }
  return createMdEngine(mdEngine)
}
