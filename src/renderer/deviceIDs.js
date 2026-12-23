/* eslint-disable no-unused-vars */

export const sonyVid = 0x054c
export const sharpVid = 0x04dd

export const sonyMDPids = {
  0x34: 'Sony PCLK-XX',
  0x36: 'Sony (unknown model)',
  0x6F: 'Sony NW-E7',
  0x75: 'Sony MZ-N1',
  0x7c: 'Sony (unknown model)',
  0x80: 'Sony LAM-1',
  0x81: 'Sony MDS-JE780/JB980',
  0x84: 'Sony MZ-N505',
  0x85: 'Sony MZ-S1',
  0x86: 'Sony MZ-N707',
  0x8e: 'Sony CMT-C7NT',
  0x97: 'Sony PCGA-MDN1',
  0xad: 'Sony CMT-L7HD',
  0xc6: 'Sony MZ-N10',
  0xc7: 'Sony MZ-N910',
  0xc8: 'Sony MZ-N710/NE810/NF810',
  0xc9: 'Sony MZ-N510/NF610',
  0xca: 'Sony MZ-NE410/DN430/NF520',
  0xeb: 'Sony MZ-NE810/NE910',
  0xe7: 'Sony CMT-M333NT/M373NT',
  0x101: 'Sony LAM-10',
  0x113: 'Aiwa AM-NX1',
  0x119: 'Sony CMT-SE9',
  0x13f: 'Sony MDS-S500',
  0x14c: 'Aiwa AM-NX9',
  0x17e: 'Sony MZ-NH1 MD',
  0x180: 'Sony MZ-NH3D MD',
  0x182: 'Sony MZ-NH900 MD',
  0x184: 'Sony MZ-NH700/800 MD',
  0x186: 'Sony MZ-NH600/600D MD',
  0x188: 'Sony MZ-N920 MD',
  0x18a: 'Sony LAM-3 MD',
  0x1e9: 'Sony MZ-DH10P MD',
  0x219: 'Sony MZ-RH10 MD',
  0x21b: 'Sony MZ-RH910 MD',
  0x21d: 'Sony CMT-AH10 MD',
  0x22c: 'Sony CMT-AH10 MD',
  0x23c: 'Sony DS-HMD1 MD',
  0x286: 'Sony MZ-RH1 MD'
}

// These are mostly a guess. RH1 and NH700 are confirmed
export const sonyHiMDPids = {
  0x17f: 'Sony MZ-NH1 HiMD',
  0x181: 'Sony MZ-NH3D HiMD',
  0x183: 'Sony MZ-NH900 HiMD',
  0x185: 'Sony MZ-NH700/800 HiMD',
  0x187: 'Sony MZ-NH600/600D HiMD',
  0x189: 'Sony MZ-N920 HiMD',
  0x18b: 'Sony LAM-3 HiMD',
  0x1ea: 'Sony MZ-DH10P HiMD',
  0x21a: 'Sony MZ-RH10 HiMD',
  0x21c: 'Sony MZ-RH910 HiMD',
  0x21e: 'Sony CMT-AH10 HiMD',
  0x22d: 'Sony CMT-AH10 HiMD',
  0x23d: 'Sony DS-HMD1 HiMD',
  0x287: 'Sony MZ-RH1 MD HiMD'
}

export const sharpPids = {
  0x7202: 'Sharp IM-MT880H/MT899H',
  0x9013: 'Sharp IM-DR400/DR410',
  0x9014: 'Sharp IM-DR80/DR420/DR580 or Kenwood DMC-S9NET'
}

// Names shown instead of netmd-js's, where a model sharing the USB ID is missing
// from its name. Only for display: feature checks use netmd-js's own name.
const CORRECTED_NAMES = {
  'Sony MZ-NE410/NF520D': 'Sony MZ-NE410/N420D/NF520D'
}
export function displayName (name) {
  return CORRECTED_NAMES[name] || name
}

// Which recorder is this USB device? NetMD models come from netmd-js's own
// table (about 70 Sony, Sharp, Panasonic, Aiwa and Kenwood units), so anything
// the engine can talk to is also auto-detected when it's plugged in. Hi-MD
// mode product IDs aren't in that table and come from sonyHiMDPids above.
// Returns { mode: 'md' | 'himd', name } or null.
let netmdDevices = null
export function identifyDevice (vendorId, productId) {
  if (vendorId === sonyVid && productId in sonyHiMDPids) {
    return { mode: 'himd', name: sonyHiMDPids[productId] }
  }
  if (!netmdDevices) {
    try {
      netmdDevices = require('netmd-js/dist/netmd').DevicesIds
    } catch (error) {
      netmdDevices = []
    }
  }
  const known = netmdDevices.find(device => device.vendorId === vendorId && device.deviceId === productId)
  if (known) return { mode: 'md', name: displayName(known.name) }
  // Older entries kept for anything netmd-js doesn't list
  if (vendorId === sonyVid && productId in sonyMDPids) return { mode: 'md', name: sonyMDPids[productId] }
  if (vendorId === sharpVid && productId in sharpPids) return { mode: 'md', name: sharpPids[productId] }
  return null
}

// Manufacturer by USB vendor ID, for the Settings > Help device list. Reading
// the manufacturer string would mean opening every USB device on the machine.
const VENDOR_NAMES = {
  0x054c: 'Sony',
  0x04dd: 'Sharp',
  0x04da: 'Panasonic',
  0x0b28: 'Kenwood',
  0x0411: 'Buffalo'
}
// Sony/Aiwa portables that can't send tracks back with the standard NetMD
// command (only the MZ-RH1 and M200 can), but can through their service mode
// (Settings > Experiments > Download from other recorders). Decks, the PC
// and Walkman units and other makes aren't offered it.
export function needsServiceModeDownload (name) {
  return /^(Sony|Aiwa)\b/i.test(name || '') && !/RH1\b|M200|LAM|CMT|MDS|DS-HMD|PCGA|NW-|PCLK/i.test(name)
}

// Candidates for Faster SP (netmd-exploits): Sony/Aiwa portables that aren't
// Hi-MD units. Type-S chips get the speed-up; others transfer as usual.
export function fasterSpCandidate (name) {
  return needsServiceModeDownload(name) && !/NH\d|RH\d|DH10/i.test(name)
}

export function vendorName (vendorId) {
  return VENDOR_NAMES[vendorId] || ''
}
