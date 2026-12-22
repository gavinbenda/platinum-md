<template>
  <section class="bg-[#04060c]/[0.78] border border-cyan-500/10 flex flex-col relative overflow-hidden backdrop-blur-md">

    <b-modal v-model="waitingForSpDisc" centered hide-header-close no-close-on-backdrop no-close-on-esc
             title="Waiting for SP track marks">
      <p>The recording is complete. Once the N910 is idle, eject and reinsert the same disc. Keep the USB cable connected.</p>
      <p>Platinum-MD will check the marks and name the tracks automatically.</p>
      <template #modal-footer>
        <button class="btn btn-secondary" @click="stopRequested = true">Stop here</button>
      </template>
    </b-modal>

    <!-- Header: album-style, like a music app (cover, album, artist · year · length) -->
    <div class="h-[88px] shrink-0 px-4 flex items-center justify-between gap-4 border-b border-cyan-500/10 bg-black/40 relative z-30">
      <div class="flex gap-4 items-center min-w-0">
        <div class="w-14 h-14 shrink-0 bg-slate-900 border border-white/10 overflow-hidden flex items-center justify-center shadow-[0_6px_18px_rgba(0,0,0,0.5)]">
          <img v-if="albumArt" :src="albumArt" alt="" class="w-full h-full object-cover">
          <i v-else class="fas fa-music text-slate-600"></i>
        </div>
        <div class="flex flex-col min-w-0">
          <h2 class="m-0 text-sm font-bold text-white leading-tight truncate" :title="dir">{{ browsing ? browserTitle : albumInfo.title }}</h2>
          <p class="m-0 mt-1 text-[11px] truncate" :class="fitPlan && fitPlan.overflow.length ? 'text-amber-400' : (selected.length ? 'text-cyan-400' : 'text-slate-400')">{{ browsing ? browserSubtitle : headerSubtitle }}</p>
        </div>
      </div>

      <div class="flex gap-3 items-center shrink-0">
        <!-- Where tracks come from: a folder, an audio CD, Plex (src/renderer/sources) -->
        <div class="relative flex items-center" v-click-outside="closeSourceMenu">
          <button @click="sourceMenuOpen = !sourceMenuOpen" :disabled="uploading" title="Choose where tracks come from" aria-label="Choose source"
                  class="relative h-9 w-16 flex items-center justify-center skew-x-[-12deg] border transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                  :class="sourceMenuOpen ? 'bg-blue-500/20 border-blue-400 text-white' : 'bg-white/5 border-blue-500/40 text-blue-400 hover:bg-blue-500/15 hover:border-blue-400 hover:text-blue-200'">
            <div class="skew-x-[12deg] flex items-center gap-2 leading-none"><i class="fas" :class="sourceIcon"></i><i class="fas fa-caret-down text-[9px]"></i></div>
          </button>
          <div v-if="sourceMenuOpen" class="absolute right-0 top-full mt-2 w-64 z-50 bg-[#0b0d16] border border-blue-500/30 shadow-[0_12px_30px_rgba(0,0,0,0.6)] py-1">
            <button v-for="item in sourceMenu" :key="item.label" @click="runSource(item)" :disabled="item.disabled"
                    class="w-full flex items-center gap-3 px-4 py-2 text-left transition-colors disabled:opacity-30 disabled:cursor-not-allowed enabled:hover:bg-blue-500/15"
                    :class="item.active ? 'text-white' : 'text-slate-300 enabled:hover:text-white'">
              <i class="fas w-3 text-center text-[10px]" :class="[item.icon, item.active ? 'text-blue-300' : '']"></i>
              <span class="flex flex-col min-w-0">
                <span class="text-[10px] font-black tracking-wider uppercase">{{ item.label }}</span>
                <span v-if="item.hint" class="text-[9px] text-slate-500 truncate normal-case">{{ item.hint }}</span>
              </span>
            </button>
          </div>
        </div>

        <!-- Transfer; becomes Stop while this panel is sending -->
        <button v-if="uploading" @click="stopUpload" :disabled="stopRequested"
                :title="stopRequested ? 'Stopping after the current track' : 'Stop after the current track'"
                aria-label="Stop transfer"
                class="relative h-9 w-12 flex items-center justify-center group overflow-hidden skew-x-[-12deg] border transition-all disabled:cursor-not-allowed bg-red-950/30 border-red-500/60 text-red-400 enabled:hover:bg-red-500 enabled:hover:border-white enabled:hover:text-black">
          <div class="skew-x-[12deg] flex items-center justify-center leading-none">
            <i class="fas" :class="stopRequested ? 'fa-circle-notch animate-spin' : 'fa-stop'"></i>
          </div>
        </button>
        <button v-else @click="upload" :disabled="isBusy || browsing || files.length === 0"
                :title="isBusy ? 'Device busy' : (files.length && !browsing ? 'Transfer ' + (selected.length || 'all ' + files.length) + ((selected.length || files.length) === 1 ? ' track' : ' tracks') + (transferTarget ? ' into the group &quot;' + transferTarget.title + '&quot;' : ' to the disc') : 'Nothing to transfer')"
                aria-label="Transfer selected tracks"
                class="relative h-9 w-12 flex items-center justify-center group overflow-hidden skew-x-[-12deg] border transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                :class="isBusy ? 'bg-slate-900 border-cyan-500/20 text-cyan-700' : 'bg-transparent border-white/80 text-white enabled:hover:bg-white enabled:hover:border-white enabled:hover:text-black enabled:hover:shadow-[0_0_25px_rgba(34,211,238,0.5)]'">
          <div class="skew-x-[12deg] flex items-center justify-center leading-none">
            <i class="fas" :class="isBusy ? 'fa-circle-notch animate-spin' : 'fa-arrow-right group-enabled:group-hover:translate-x-0.5 transition-transform'"></i>
          </div>
        </button>
      </div>
    </div>

    <!-- A browsable source (Plex): its folders, until an album's tracks are loaded -->
    <div v-if="browsing" class="flex-1 overflow-auto custom-scrollbar">
      <div class="sticky top-0 z-20 h-[50px] flex items-center gap-3 px-4 bg-[#0b1121] border-b border-cyan-500/10">
        <i class="fas fa-search text-[10px] text-cyan-800"></i>
        <input v-model="browser.filter" :placeholder="'Filter ' + (browser.items.length || '') + ' ' + browserKindLabel" aria-label="Filter"
               class="flex-1 bg-transparent text-[11px] text-slate-200 placeholder-slate-600 outline-none">
      </div>
      <div v-if="browser.loading" class="flex items-center justify-center gap-2 py-16 text-[11px] text-slate-500">
        <i class="fas fa-circle-notch animate-spin"></i> Loading…
      </div>
      <div v-else-if="browser.error" class="flex flex-col items-center justify-center py-16 px-6 text-center">
        <i class="fas fa-exclamation-triangle text-xl text-amber-400 mb-3"></i>
        <p class="m-0 text-[11px] text-slate-300 max-w-sm">{{ browser.error }}</p>
        <button @click="browseRetry" class="mt-3 text-[10px] text-cyan-500 hover:text-cyan-300 transition-colors">Try again</button>
      </div>
      <template v-else>
        <button v-for="item in browserItems" :key="item.kind + item.key" @click="browseTo(item, browser.trail)"
                class="w-full flex items-center gap-3 px-4 py-3 text-left border-b border-cyan-500/5 hover:bg-cyan-500/[0.05] transition-colors group/item">
          <i class="fas w-4 text-center text-[11px] text-cyan-800 group-hover/item:text-cyan-400" :class="browserIcons[item.kind]"></i>
          <span class="flex-1 min-w-0 flex flex-col">
            <span class="text-[11px] font-bold text-cyan-100 truncate group-hover/item:text-white">{{ item.title }}</span>
            <span v-if="item.subtitle" class="text-[9px] text-slate-500 uppercase tracking-widest truncate">{{ item.subtitle }}</span>
          </span>
          <i class="fas fa-chevron-right text-[9px] text-slate-600 group-hover/item:text-cyan-400"></i>
        </button>
        <p v-if="!browserItems.length" class="m-0 py-16 text-center text-[11px] text-slate-600">{{ browser.items.length ? 'Nothing matches.' : 'Nothing here.' }}</p>
      </template>
    </div>

    <!-- Track table -->
    <div v-else class="flex-1 overflow-auto custom-scrollbar">
      <table class="w-full text-left text-[11px]">
        <thead class="sticky top-0 bg-[#0b1121] border-b border-cyan-500/10 z-20">
          <tr class="text-cyan-700 font-black uppercase tracking-widest">
            <th class="px-4 h-[50px] w-12 text-center">No</th>
            <th class="px-4 h-[50px] w-full">Title</th>
            <th class="px-4 h-[50px] text-right whitespace-nowrap">Time</th>
            <transition enter-active-class="transition duration-300 ease-out" enter-class="opacity-0 translate-x-2" leave-active-class="transition duration-200 ease-in" leave-to-class="opacity-0 translate-x-2">
              <th v-if="showStatus" class="px-4 h-[50px] text-center w-24">Status</th>
            </transition>
          </tr>
        </thead>
        <tbody class="divide-y divide-cyan-500/5">
          <tr v-for="(file, index) in files" :key="file.path || index"
              @click="toggleSelect(index, $event)"
              :draggable="!uploading" @dragstart="rowDragStart(index, $event)" @dragover="rowDragOver(index, $event)"
              @drop="rowDrop(index, $event)" @dragend="rowDragEnd"
              class="group/row hover:bg-cyan-500/[0.04] transition-all cursor-pointer"
              :class="{ 'bg-cyan-500/[0.08]': isSelected(index), 'opacity-40': dragIndex === index, 'shadow-[inset_0_2px_0_#22d3ee]': dropIndex === index && dragIndex !== null && dragIndex > index, 'shadow-[inset_0_-2px_0_#22d3ee]': dropIndex === index && dragIndex !== null && dragIndex < index }">
            <td class="p-4 text-center">
              <span class="w-6 h-6 inline-flex items-center justify-center bg-slate-800 text-[10px] font-black rounded-sm text-slate-400 group-hover/row:bg-cyan-500 group-hover/row:text-black transition-colors">{{ positionNumbers ? index + 1 : (file.trackNo || index + 1) }}</span>
            </td>
            <td class="p-4">
              <div class="flex items-center gap-2">
              <div class="flex-1 min-w-0 flex flex-col" :title="'Sent to the disc as: ' + formatTitle(file)">
                <input v-if="editing && editing.file === file && editing.field === 'title'" v-model="editingValue" ref="fileEdit" @click.stop
                       @keydown.enter.prevent="commitFileEdit(0)" @keydown.tab.prevent="commitFileEdit($event.shiftKey ? -1 : 1)"
                       @keydown.esc.prevent="cancelFileEdit" @blur="commitFileEdit(0, file)" placeholder="Title"
                       class="w-full bg-black border border-cyan-500 text-white font-bold px-1.5 py-0.5 outline-none">
                <span v-else @click.stop="startFileEdit(file, 'title')" title="Click to edit the title sent to the disc"
                      class="self-start max-w-full truncate text-cyan-100 font-bold group-hover/row:text-white hover:underline decoration-cyan-500/60 underline-offset-2 cursor-text">{{ file.title }}</span>
                <input v-if="editing && editing.file === file && editing.field === 'artist'" v-model="editingValue" ref="fileEdit" @click.stop
                       @keydown.enter.prevent="commitFileEdit(0)" @keydown.tab.prevent="commitFileEdit($event.shiftKey ? -1 : 1)"
                       @keydown.esc.prevent="cancelFileEdit" @blur="commitFileEdit(0, file)" placeholder="Artist"
                       class="w-full mt-1 bg-black border border-cyan-500 text-white text-[9px] uppercase font-black tracking-widest px-1.5 py-0.5 outline-none">
                <span v-else-if="file.artist !== albumInfo.artist || (editing && editing.file === file)" @click.stop="startFileEdit(file, 'artist')" title="Click to edit the artist"
                      class="self-start text-[9px] text-slate-500 uppercase font-black tracking-widest hover:underline underline-offset-2 cursor-text">{{ file.artist || 'No artist' }}</span>
              </div>
              <div v-if="!uploading" class="shrink-0 flex items-center gap-1 opacity-0 group-hover/row:opacity-100 transition-opacity">
                <button @click.stop="startFileEdit(file, 'title')" title="Edit title (or click the title or artist)"
                        class="w-5 h-5 flex items-center justify-center text-slate-600 hover:text-white">
                  <i class="fas fa-pencil-alt text-[9px]"></i>
                </button>
                <button @click.stop="removeFile(file)" title="Remove from the list"
                        class="w-5 h-5 flex items-center justify-center text-slate-600 hover:text-red-400">
                  <i class="fas fa-times text-[9px]"></i>
                </button>
              </div>
              </div>
            </td>
            <td class="p-4 text-right whitespace-nowrap">
              <div class="text-cyan-800 font-bold tabular-nums">{{ file.time | timeFormat }}</div>
              <div v-if="qualityLabel(file)" class="mt-0.5 text-[8px] font-black tracking-wider uppercase text-slate-600">{{ qualityLabel(file) }}</div>
            </td>
            <!-- Status, only while transferring or showing results: writing is a thin
                 bar; otherwise a symbol (nothing for a track that isn't going) -->
            <transition enter-active-class="transition duration-300 ease-out" enter-class="opacity-0 translate-x-2" leave-active-class="transition duration-200 ease-in" leave-to-class="opacity-0 translate-x-2">
            <td v-if="showStatus" class="p-4">
              <div v-if="transferringIndex === index" class="mx-auto w-14 h-[3px] bg-red-500/15 overflow-hidden" title="Writing to the disc">
                <div class="h-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.7)] transition-[width] duration-300" :style="{ width: transferProgress + '%' }"></div>
              </div>
              <div v-else class="flex items-center justify-center">
                <span class="w-14 flex items-center justify-center">
                  <i v-if="file._transferred" class="fas fa-check text-[12px] text-emerald-500/70" title="Sent"></i>
                  <span v-else-if="file._failed" class="flex items-center gap-1.5 text-[9px] font-bold tracking-widest uppercase text-red-400" :title="file._failed">
                    <i class="fas fa-xmark text-[11px] text-red-500"></i>Failed
                  </span>
                  <i v-else-if="isQueued(file)" class="fas fa-hourglass-half text-[11px] text-cyan-300/70" title="Queued"></i>
                </span>
              </div>
            </td>
            </transition>
          </tr>
        </tbody>
      </table>

      <!-- Empty state -->
      <div v-if="files.length === 0" class="flex flex-col items-center justify-center py-16 text-slate-600">
        <i class="fas fa-folder-open text-3xl mb-3 text-slate-700"></i>
        <span class="text-[11px]">{{ dir ? 'No audio files in this folder' : 'No folder open' }}</span>
        <span class="text-[11px] mt-1">Drop music files or folders here, or</span>
        <div class="flex gap-3 mt-2">
          <button @click="chooseDir" class="text-[10px] text-cyan-500 hover:text-cyan-400 transition-colors">open a folder</button>
          <button @click="chooseFiles" class="text-[10px] text-cyan-500 hover:text-cyan-400 transition-colors">add files</button>
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div class="h-10 shrink-0 px-4 bg-black/60 border-t border-cyan-500/10 flex items-center justify-between gap-4">
      <div v-if="cd" class="flex items-center gap-3 min-w-0 text-[10px]" :title="cd.disc.name + ' · ' + cdLookupText">
        <i class="fas fa-compact-disc text-cyan-800"></i>
        <span class="text-slate-500 truncate">{{ cdLookupText }}</span>
        <button v-if="cd.releases.length > 1" @click="applyRelease((cd.releaseIndex + 1) % cd.releases.length)"
                :title="'Use another edition of this album (' + (cd.releaseIndex + 1) + ' of ' + cd.releases.length + ')'"
                class="shrink-0 flex items-center gap-1 text-cyan-600 hover:text-cyan-300 transition-colors">
          Edition {{ cd.releaseIndex + 1 }}/{{ cd.releases.length }} <i class="fas fa-chevron-right text-[8px]"></i>
        </button>
      </div>
      <!-- Where in a browsable source the list is from; each level is clickable -->
      <div v-else-if="browser" class="flex items-center gap-1.5 min-w-0 text-[10px]">
        <i class="fas text-cyan-800 mr-1" :class="browserSource.icon"></i>
        <button @click="browseCrumb(-1)" :disabled="uploading" class="shrink-0 text-slate-500 hover:text-white transition-colors">{{ browserSource.label }}</button>
        <template v-for="(crumb, i) in browser.trail">
          <i :key="'sep-' + i" class="fas fa-chevron-right text-[7px] text-slate-700"></i>
          <button :key="'crumb-' + i" @click="browseCrumb(i)" :disabled="uploading" class="truncate transition-colors"
                  :class="i === browser.trail.length - 1 ? 'text-slate-300' : 'text-slate-500 hover:text-white'">{{ crumb.title }}</button>
        </template>
      </div>
      <div v-else class="flex items-center gap-3 min-w-0">
        <i class="fas fa-folder text-[10px] text-cyan-800"></i>
        <span class="text-[10px] text-slate-400 truncate max-w-[360px]" :title="[dir].concat(extraFolders).filter(Boolean).join('\n')">
          {{ dir || (extraFolders.length ? extraFolders[0] : 'No folder selected') }}<template v-if="extraFolderCount"> + {{ extraFolderCount }} more {{ extraFolderCount === 1 ? 'folder' : 'folders' }}</template>
        </span>
      </div>
      <div class="shrink-0 flex items-center gap-4">
        <button v-if="cdDiscs.length && !cd" @click="openCd(cdDiscs[0])" :disabled="isBusy || uploading"
                :title="'Open the audio CD in ' + cdDiscs[0].name" aria-label="Open audio CD"
                class="flex items-center gap-2 text-[9px] font-black uppercase text-cyan-400 hover:text-white transition-colors disabled:opacity-30">
          <i class="fas fa-compact-disc text-[11px] animate-pulse"></i> Open CD
        </button>
        <button v-if="cd || browser" @click="showFolder" :disabled="isBusy || uploading"
                :title="dir ? 'Back to ' + dir : (cd ? 'Close the CD' : 'Close ' + browserSource.label)" aria-label="Back to folder"
                class="flex items-center gap-2 text-[9px] font-black uppercase text-slate-500 hover:text-white transition-colors disabled:opacity-30">
          <i class="fas fa-arrow-left text-[10px]"></i> {{ dir ? 'Back' : 'Close' }}
        </button>
        <button @click="refreshSource" :disabled="isBusy || uploading" :title="cd ? 'Read the CD again' : (browser ? 'Load this again' : 'Re-read the folder')"
                aria-label="Refresh" class="flex items-center text-slate-500 hover:text-white transition-colors disabled:opacity-30 group">
          <i class="fas fa-sync-alt text-[10px] group-hover:rotate-180 transition-transform duration-500"></i>
        </button>
        <button @click="chooseFiles" :disabled="uploading" title="Add files to the list (or drop them here)"
                class="flex items-center gap-2 text-[9px] font-black uppercase text-slate-500 hover:text-white transition-colors disabled:opacity-30">
          <i class="fas fa-plus text-[10px]"></i> Add
        </button>
      </div>
    </div>

    <!-- Shown while files are dragged over the window -->
    <div v-if="dropActive" class="absolute inset-0 z-40 flex items-center justify-center bg-[#04060c]/85 border-2 border-dashed border-cyan-400/70 pointer-events-none">
      <div class="text-center">
        <i class="fas fa-file-import text-3xl text-cyan-400 mb-3"></i>
        <p class="m-0 text-sm font-bold text-white">Drop to add to the list</p>
        <p class="m-0 mt-1 text-[11px] text-slate-400">Files, or folders of music</p>
      </div>
    </div>
  </section>
</template>

<script>
import bus from '@/bus'
import { beginBatch } from '@/device/batch'
import { encodeAtrac3, encodeAtrac3Stream, encodeHiMdAtrac3plus } from '@/atracdenc'
import { convertAudio, stripID3 } from '@/common'
import { device, discLocked } from '@/device'
import { wantsSpAlbum, joinAlbum, waitForSpMarks } from '@/spAlbum'
import { atrac3TrackFrames, savedLpEncoder, supportsGaplessLp } from '@/gapless'
import { history } from '@/history'
import { planFit } from '@/discspace'
import { formatTrackTitle, suggestedDiscName } from '@/titles'
import { findGroup, insertIntoGroup } from '@/groups'
import { SOURCES, fetchTrack } from '@/sources'
import os from 'os'
import path from 'path'
const fs = require('fs-extra')
const readChunk = require('read-chunk')
const fileType = require('file-type')
const mm = require('music-metadata')
const remote = require('@electron/remote')
const { ipcRenderer } = require('electron')
// createWavHeader builds the standard ATRAC3 WAV header; DiscFormat selects LP2/LP4.
const { DiscFormat, createWavHeader } = require('netmd-js')
const Store = require('electron-store')
const store = new Store()
let tempFiles = 0
export default {
  directives: {
    // Closes the source menu when clicking anywhere else
    clickOutside: {
      bind (el, binding) {
        el._clickOutside = event => { if (!el.contains(event.target)) binding.value(event) }
        document.addEventListener('mousedown', el._clickOutside)
      },
      unbind (el) {
        document.removeEventListener('mousedown', el._clickOutside)
      }
    }
  },
  data () {
    return {
      dir: '',
      files: [],
      file: '',
      progress: 'Idle',
      progressPercent: 0,
      isBusy: false,
      isTransferring: false,
      // This panel's own transfer is running, and Stop was pressed
      uploading: false,
      waitingForSpDisc: false,
      stopRequested: false,
      batch: null,
      // Reordered by hand (new files then go on the end), folders added by
      // drag-and-drop beyond the opened one, and the row being dragged
      manualOrder: false,
      extraFolders: [],
      dragIndex: null,
      dropActive: false,
      // Audio CDs in the computer's drives, and the one open in the list:
      // { disc, releases, releaseIndex, status: looking|found|none|off|error }
      cdDiscs: [],
      cd: null,
      // Disc IDs from the last CD poll (null before the first), to spot one going in
      cdSeen: null,
      // A browsable source open in the panel (Plex): { source, trail, items,
      // loading, error, filter }; items is null once an album's tracks are listed
      browser: null,
      plexSignedIn: false,
      sourceMenuOpen: false,
      browserIcons: { server: 'fa-server', library: 'fa-book', artist: 'fa-user', album: 'fa-compact-disc' },
      cdLookupEnabled: true,
      dropIndex: null,
      // The disc group transfers go into, chosen in the disc panel, as a
      // groupRef() (src/renderer/groups.js), or null
      transferTarget: null,
      // SP time left on the connected MD, or null (no disc, or Hi-MD)
      discFreeSeconds: null,
      selected: [],
      // The tracks in the current transfer, fixed when it starts
      sending: [],
      // Settings changed during a transfer; read when it ends
      configChanged: false,
      // Goes up each time the list is replaced (another folder, CD or source),
      // so files still being read for the old one aren't added
      listId: 0,
      processing: 0,
      config: {},
      conversionMode: 'SP',
      atracEncoder: 'atrac-encoder',
      gaplessSpAlbum: false,
      gaplessSP: false,
      albumArt: '',
      albumArtRank: -1,
      himdUploadFormat: 'MP3',
      himdAccessMode: 'filesystem',
      titleFormat: '%title% - %artist%',
      sonicStageNosStrip: 'true',
      // In-place editing of a row's title or artist: { file, field } and its text
      editing: null,
      editingValue: '',
      tempDirectory: null,
      mode: 'md',
      mdEngine: 'netmd-js',
      himdPath: '',
      transferringIndex: -1,
      transferProgress: 0,
      glitchText: '00',
      glitchInterval: null
    }
  },
  created () {
    this.readConfig()
  },
  mounted () {
    this.restoreSource()
    this.refreshPlex()
    // Signing in or out of Plex happens in Settings
    bus.$on('plex-account', () => this.refreshPlex())
    this.pollCd()
    this.cdTimer = setInterval(() => this.pollCd(), 4000)
    // Dropping files anywhere in the window adds them here. Without this,
    // Chromium navigates to the dropped file and the app turns into a player.
    this.onWindowDragOver = event => {
      if (!event.dataTransfer || !Array.from(event.dataTransfer.types).includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = this.uploading ? 'none' : 'copy'
      this.dropActive = !this.uploading
    }
    this.onWindowDragLeave = event => {
      if (!event.relatedTarget) this.dropActive = false
    }
    this.onWindowDrop = event => {
      event.preventDefault()
      this.dropActive = false
      const paths = Array.from((event.dataTransfer && event.dataTransfer.files) || []).map(file => {
        const { webUtils } = require('electron')
        return webUtils ? webUtils.getPathForFile(file) : file.path
      }).filter(Boolean)
      if (paths.length) this.addPaths(paths)
    }
    window.addEventListener('dragover', this.onWindowDragOver)
    window.addEventListener('dragleave', this.onWindowDragLeave)
    window.addEventListener('drop', this.onWindowDrop)
    // Import titles "from the left panel": selected files, or all of them, in
    // list order, formatted the way a transfer would title them
    bus.$on('request-file-titles', reply => {
      const files = this.selected.length ? this.files.filter(file => this.selected.includes(file)) : this.files
      reply(files.map(file => this.formatTitle(file)))
    })
    bus.$on('config-update', () => {
      console.log('config-update recieved.')
      // A transfer keeps the settings it started with: a new mode between
      // converting a track and sending it would record noise
      if (this.uploading) this.configChanged = true
      else this.readConfig()
    })
    bus.$on('netmd-status', (data) => {
      if ('eventType' in data) {
        console.log(data.eventType)
      }
      if ('isBusy' in data) {
        this.isBusy = data.isBusy
        this.isTransferring = data.isBusy
        if (!data.isBusy) {
          this.transferringIndex = -1
          this.transferProgress = 0
          this.stopGlitch()
        } else {
          this.startGlitch()
        }
      }
      if ('transferTarget' in data) {
        this.transferTarget = data.transferTarget
      }
      if ('discFreeSeconds' in data) {
        this.discFreeSeconds = data.discFreeSeconds
      }
      if ('progressPercent' in data) {
        this.transferProgress = parseInt(data.progressPercent) || 0
      }
    })
  },
  beforeDestroy () {
    clearInterval(this.cdTimer)
    this.unwatchFolders()
    window.removeEventListener('dragover', this.onWindowDragOver)
    window.removeEventListener('dragleave', this.onWindowDragLeave)
    window.removeEventListener('drop', this.onWindowDrop)
    this.stopGlitch()
  },
  methods: {
    startGlitch: function () {
      if (this.glitchInterval) return
      this.glitchInterval = setInterval(() => {
        this.glitchText = Math.floor(Math.random() * 256).toString(16).toUpperCase().padStart(2, '0')
      }, 150)
    },
    stopGlitch: function () {
      if (this.glitchInterval) {
        clearInterval(this.glitchInterval)
        this.glitchInterval = null
      }
      this.glitchText = '00'
    },
    toggleSelect: function (index, event) {
      if (event.shiftKey && this.lastSelectedIndex !== undefined) {
        // Range selection
        const start = Math.min(this.lastSelectedIndex, index)
        const end = Math.max(this.lastSelectedIndex, index)
        this.selected = []
        for (let i = start; i <= end; i++) {
          this.selected.push(this.files[i])
        }
      } else if (event.ctrlKey || event.metaKey) {
        // Toggle individual
        const idx = this.selected.indexOf(this.files[index])
        if (idx >= 0) {
          this.selected.splice(idx, 1)
        } else {
          this.selected.push(this.files[index])
        }
      } else {
        // Single selection
        this.selected = [this.files[index]]
      }
      this.lastSelectedIndex = index
    },
    // Metadata parsing finishes in any order, so insert each file at its
    // sorted position (album, then track number, then file name) instead of
    // appending. Upload order follows this list, which matters for albums.
    insertSorted: function (file) {
      const key = f => [f.album || '', Number(f.trackNo) || Infinity, f.fileName]
      const before = (a, b) => {
        const [ka, kb] = [key(a), key(b)]
        if (ka[0] !== kb[0]) return ka[0].localeCompare(kb[0])
        if (ka[1] !== kb[1]) return ka[1] - kb[1]
        return ka[2].localeCompare(kb[2], undefined, { numeric: true })
      }
      const at = this.files.findIndex(existing => before(file, existing) < 0)
      if (at === -1) this.files.push(file)
      else this.files.splice(at, 0, file)
    },
    // Album art, best source wins:
    //   3 embedded front cover, 2 cover/folder/front image in the folder,
    //   1 any other embedded picture, 0 the only image in the folder
    setAlbumArt: function (rank, data, type) {
      if (rank === null) {
        if (this.albumArt) URL.revokeObjectURL(this.albumArt)
        this.albumArt = ''
        this.albumArtRank = -1
        return
      }
      if (rank <= this.albumArtRank) return
      if (this.albumArt) URL.revokeObjectURL(this.albumArt)
      this.albumArt = URL.createObjectURL(new Blob([data], { type }))
      this.albumArtRank = rank
    },
    useEmbeddedCover: function (pictures) {
      if (!pictures || !pictures.length) return
      const front = pictures.find(p => /front/i.test(p.type || ''))
      const picture = front || pictures[0]
      this.setAlbumArt(front ? 3 : 1, picture.data, picture.format)
    },
    useFolderCover: function (folder, names) {
      const images = names.filter(n => /\.(jpe?g|png|webp|gif)$/i.test(n) && !n.startsWith('.'))
      const named = images.find(n => /^(cover|folder|front|album|albumart[^.]*)\.[a-z]+$/i.test(n))
      const pick = named || (images.length === 1 ? images[0] : null)
      if (!pick) return
      try {
        const ext = pick.split('.').pop().toLowerCase()
        const type = 'image/' + (ext === 'jpg' ? 'jpeg' : ext)
        this.setAlbumArt(named ? 2 : 0, fs.readFileSync(path.join(folder, pick)), type)
      } catch (error) {
        console.warn('Could not read folder cover', pick, error.message)
      }
    },
    isSelected: function (index) {
      return this.selected.includes(this.files[index])
    },
    chooseDir: async function () {
      const result = await remote.dialog.showOpenDialog({
        properties: ['openDirectory'],
        defaultPath: this.dir
      })
      if (!result.canceled && result.filePaths.length > 0) {
        console.log('selected directory:' + result.filePaths[0])
        store.set('baseDirectory', result.filePaths[0] + path.sep)
        this.dir = store.get('baseDirectory')
        this.showFolder()
      }
    },
    // The folder view, chosen as the source (remembered for next time)
    showFolder: function () {
      store.set('lastSource', 'folder')
      return this.readDirectory()
    },
    // Start on the source used last, if it's still there; otherwise the folder
    restoreSource: async function () {
      const last = store.get('lastSource', 'folder')
      if (last === 'cd') {
        await this.pollCd()
        if (this.cdDiscs.length) return this.openCd(this.cdDiscs[0])
      } else if (SOURCES[last] && SOURCES[last].browse) {
        await this.refreshPlex()
        if (await SOURCES[last].available()) return this.openBrowser(last, { fallBack: true })
      }
      return this.readDirectory()
    },
    readDirectory: async function () {
      const list = ++this.listId
      const current = () => this.listId === list
      this.cd = null
      this.browser = null
      this.files = []
      this.selected = []
      this.manualOrder = false
      this.extraFolders = []
      this.setAlbumArt(null)
      const folder = this.dir
      let names = []
      try {
        names = await fs.readdir(folder)
      } catch (error) {
        console.log(error)
        return
      }
      if (!current()) return
      bus.$emit('netmd-status', { isBusy: true })
      try {
        this.useFolderCover(folder, names)
        for (const name of names) {
          if (!current()) return
          await this.addFile(path.join(folder, name), false, current)
        }
      } finally {
        // Another folder being read by now is still busy
        if (current() || this.cd || this.browser) bus.$emit('netmd-status', { isBusy: false })
      }
      if (current()) this.watchFolders()
    },
    // Read one audio file's tags and add it to the list; returns the entry, or
    // null for anything that isn't audio (or is already listed), or if the list
    // it was for has been replaced (current() is false)
    addFile: async function (filePath, append = false, current = () => true) {
      if (this.files.some(file => file.path === filePath)) return null
      const entry = await this.readEntry(filePath, current)
      if (!entry || !current() || this.files.some(file => file.path === filePath)) return null
      // Additions to an existing list, or to one reordered by hand, go on the end
      if (append || this.manualOrder) this.files.push(entry)
      else this.insertSorted(entry)
      return entry
    },
    // A list entry for one audio file (tags, length, format), or null
    readEntry: async function (filePath, current = () => true) {
      try {
        const stat = fs.statSync(filePath)
        if (!stat.isFile()) return null
        const fileTypeInfo = await fileType.fromBuffer(readChunk.sync(filePath, 0, 4100))
        if (fileTypeInfo == null) return null
        const metadata = await mm.parseFile(filePath, { native: true })
        if (!current()) return null
        this.useEmbeddedCover(metadata.common.picture)
        const baseName = path.basename(filePath)
        let title = (metadata.common.title !== undefined) ? metadata.common.title : (this.sonicStageNosStrip === true) ? path.parse(baseName).name.replace(/^\d\d\d-/, '') : path.parse(baseName).name
        let artist = (metadata.common.artist !== undefined) ? metadata.common.artist : 'No Artist'
        const album = (metadata.common.album !== undefined) ? metadata.common.album : '-'
        const bitrate = (metadata.format.bitrate !== undefined) ? metadata.format.bitrate : ''
        const codec = (metadata.format.codec !== undefined) ? metadata.format.codec.replace(/^MPEG [12] Layer 3$/, 'MP3') : ''
        const trackNo = (metadata.common.track.no !== undefined) ? metadata.common.track.no : ''
        const time = (metadata.format.duration !== undefined) ? metadata.format.duration : 0
        artist = (artist !== null) ? artist.substring(0, 255) : ''
        title = (title !== null) ? title.substring(0, 255) : ''
        const entry = {
          path: filePath,
          fileName: baseName,
          artist,
          albumArtist: metadata.common.albumartist || '',
          year: metadata.common.year || '',
          title,
          album: (album !== null) ? album : '',
          trackNo: (trackNo !== null) ? trackNo : 0,
          format: fileTypeInfo.ext,
          bitrate: (bitrate !== null) ? Math.round(bitrate / 1000) + 'kbps' : '-',
          codec: (codec !== null) ? codec : '',
          time,
          no_metadata: metadata.common.title,
          _transferred: false,
          // So the folder watcher can tell when a file was still being written
          _size: stat.size,
          _mtime: stat.mtimeMs
        }
        return entry
      } catch (error) {
        console.error('Could not read', filePath, error.message)
        return null
      }
    },
    // ---- Keeping the list in step with the folder --------------------------
    // Watches the opened folder (and folders files were dropped from). New
    // files are added, deleted ones removed, and a file that was still being
    // copied is re-read once it stops changing. Selection, edits and "Sent"
    // marks are kept; nothing is removed mid-transfer.
    watchFolders: function () {
      this.unwatchFolders()
      if (this.cd || this.browser) return
      const folders = [...new Set([this.dir, ...this.extraFolders].filter(Boolean))]
      this.folderWatchers = folders.map(folder => {
        try {
          return fs.watch(folder, { persistent: false }, (_event, name) => this.queueFolderChange(folder, name))
        } catch (error) {
          console.warn('Not watching', folder, error.message)
          return null
        }
      }).filter(Boolean)
    },
    unwatchFolders: function () {
      for (const watcher of this.folderWatchers || []) watcher.close()
      this.folderWatchers = []
      for (const timer of Object.values(this.folderTimers || {})) clearTimeout(timer)
      this.folderTimers = {}
    },
    queueFolderChange: function (folder, name) {
      if (!name || name.startsWith('.')) return
      const filePath = path.join(folder, name.toString())
      this.folderTimers = this.folderTimers || {}
      clearTimeout(this.folderTimers[filePath])
      // Wait for a burst of events (a copy in progress) to settle
      this.folderTimers[filePath] = setTimeout(() => {
        delete this.folderTimers[filePath]
        this.syncPath(folder, filePath)
      }, 700)
    },
    syncPath: async function (folder, filePath) {
      if (this.cd || this.browser) return
      const list = this.listId
      const current = () => this.listId === list
      let stat = null
      try { stat = fs.statSync(filePath) } catch (error) {}
      const existing = this.files.find(file => file.path === filePath)
      // A cover image appearing in the opened folder
      if (stat && /\.(jpe?g|png|webp|gif)$/i.test(filePath) && folder === this.dir) {
        try { this.useFolderCover(folder, fs.readdirSync(folder)) } catch (error) {}
        return
      }
      if (!stat) {
        if (existing && !this.uploading) this.removeFile(existing)
        return
      }
      if (!existing) {
        // Files in the opened folder go in sorted order; others on the end
        await this.addFile(filePath, folder !== this.dir, current)
        return
      }
      // Changed since it was read (still copying, or re-tagged): refresh the
      // details, keeping anything edited by hand and its transfer state
      if (stat.size !== existing._size || stat.mtimeMs !== existing._mtime) {
        const fresh = await this.readEntry(filePath, current)
        if (!fresh) return
        const edited = existing._edited || {}
        for (const [key, value] of Object.entries(fresh)) {
          if (key === '_transferred' || edited[key]) continue
          existing[key] = value
        }
      }
    },
    // Dropped files and folders (or "Add files") join the list and get selected.
    // Folders contribute the audio directly inside them.
    addPaths: async function (paths) {
      if (!paths.length || this.uploading) return
      bus.$emit('netmd-status', { isBusy: true })
      const added = []
      const list = this.listId
      const current = () => this.listId === list
      const append = this.files.length > 0
      try {
        for (const item of paths) {
          if (!current()) return
          let stat
          try { stat = fs.statSync(item) } catch (error) { continue }
          if (stat.isDirectory()) {
            const names = (await fs.readdir(item)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
            if (!this.files.length && !this.dir) this.useFolderCover(item, names)
            for (const name of names) {
              const entry = await this.addFile(path.join(item, name), append, current)
              if (entry) added.push(entry)
            }
          } else {
            const entry = await this.addFile(item, append, current)
            if (entry) added.push(entry)
          }
        }
      } finally {
        bus.$emit('netmd-status', { isBusy: false })
      }
      if (!current()) return
      const folders = new Set(added.map(entry => path.dirname(entry.path) + path.sep))
      for (const folder of folders) if (folder !== this.dir && !this.extraFolders.includes(folder)) this.extraFolders.push(folder)
      if (added.length) this.selected = this.files.filter(file => added.includes(file) || this.selected.includes(file))
      this.watchFolders()
    },
    chooseFiles: async function () {
      const result = await remote.dialog.showOpenDialog({
        properties: ['openFile', 'multiSelections'],
        defaultPath: this.dir,
        filters: [{ name: 'Audio', extensions: ['mp3', 'flac', 'wav', 'aiff', 'aif', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'dsf', 'ape', 'wv'] }, { name: 'All files', extensions: ['*'] }]
      })
      if (!result.canceled) await this.addPaths(result.filePaths)
    },
    removeFile: function (file) {
      if (this.uploading) return
      this.files = this.files.filter(f => f !== file)
      this.selected = this.selected.filter(f => f !== file)
    },
    // Drag a row to reorder; the list then stays in that order
    rowDragStart: function (index, event) {
      this.dragIndex = index
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-pmd-row', String(index))
    },
    rowDragOver: function (index, event) {
      if (this.dragIndex === null) return
      event.preventDefault()
      this.dropIndex = index
    },
    rowDrop: function (index, event) {
      if (this.dragIndex === null) return
      event.preventDefault()
      event.stopPropagation()
      const from = this.dragIndex
      this.dragIndex = null
      this.dropIndex = null
      if (from === index || this.uploading) return
      const files = this.files.slice()
      const [moved] = files.splice(from, 1)
      files.splice(index, 0, moved)
      this.files = files
      this.manualOrder = true
    },
    rowDragEnd: function () {
      this.dragIndex = null
      this.dropIndex = null
    },
    // Audio CDs (src/main/cd). Polls for discs; skipped mid-transfer so
    // ripping has the drive to itself.
    pollCd: async function () {
      if (this.uploading) return
      const known = this.cdSeen
      try {
        this.cdDiscs = await ipcRenderer.invoke('cd-list')
      } catch (error) {
        this.cdDiscs = []
      }
      // A transfer started meanwhile: leave the list alone
      if (this.uploading) return
      this.cdSeen = this.cdDiscs.map(disc => disc.discId)
      // A CD just went in (not one there at startup): show it, unless busy
      const inserted = known && this.cdDiscs.find(disc => !known.includes(disc.discId))
      if (inserted && !this.uploading && !this.isBusy && !(this.cd && this.cd.disc.discId === inserted.discId)) {
        this.openCd(inserted)
        return
      }
      // The open CD was ejected
      if (this.cd && !this.cdDiscs.some(disc => disc.discId === this.cd.disc.discId)) this.readDirectory()
    },
    openCd: async function (disc) {
      this.listId++
      this.browser = null
      this.unwatchFolders()
      this.files = []
      this.selected = []
      this.manualOrder = false
      this.extraFolders = []
      this.setAlbumArt(null)
      this.cd = { disc, releases: [], releaseIndex: 0, status: 'looking' }
      store.set('lastSource', 'cd')
      const pad = n => String(n).padStart(2, '0')
      this.files = disc.tracks.map(track => ({
        path: track.file || null,
        fileName: track.file ? path.basename(track.file) : `Track ${pad(track.number)}.wav`,
        title: 'Track ' + track.number,
        artist: '',
        albumArtist: '',
        album: '',
        year: '',
        trackNo: track.number,
        format: 'cd',
        bitrate: '1411kbps',
        codec: 'CD audio',
        time: track.seconds,
        no_metadata: undefined,
        _transferred: false,
        source: 'cd',
        ref: { drive: disc.drive, number: track.number, lba: track.lba, sectors: track.sectors }
      }))
      try {
        const releases = await ipcRenderer.invoke('cd-lookup', { discId: disc.discId, toc: disc.toc })
        if (!this.cd || this.cd.disc !== disc) return
        this.cd.releases = releases
        this.cd.status = releases.length ? 'found' : (this.cdLookupEnabled ? 'none' : 'off')
        if (releases.length) this.applyRelease(0)
      } catch (error) {
        console.warn('MusicBrainz lookup failed:', error.message)
        if (this.cd && this.cd.disc === disc) this.cd.status = 'error'
      }
    },
    reopenCd: function () {
      const disc = this.cdDiscs.find(d => this.cd && d.discId === this.cd.disc.discId) || this.cdDiscs[0]
      if (disc) this.openCd(disc)
      else this.readDirectory()
    },
    // Titles, artist, year and cover from one MusicBrainz release
    applyRelease: async function (index) {
      const release = this.cd && this.cd.releases[index]
      if (!release) return
      this.cd.releaseIndex = index
      const year = (release.date || '').slice(0, 4)
      this.files.forEach((file, i) => {
        if (file.source !== 'cd') return
        const track = release.tracks[file.ref.number - this.cd.disc.toc.first] || release.tracks[i]
        if (track) {
          const edited = file._edited || {}
          if (!edited.title) file.title = track.title
          if (!edited.artist) file.artist = track.artist
        }
        file.album = release.title
        file.albumArtist = release.artist
        file.year = year
      })
      this.setAlbumArt(null)
      const art = await ipcRenderer.invoke('cd-cover', { id: release.id, cover: release.cover, releaseGroup: release.releaseGroup }).catch(() => null)
      if (art && this.cd && this.cd.releaseIndex === index) this.setAlbumArt(3, art.data, art.type)
    },
    // A local audio file for a list entry, fetched from its source if need be
    // (a CD track read, a Plex track downloaded): src/renderer/sources
    fetchSource: function (file) {
      return fetchTrack(file, {
        tempDir: this.tempDirectory,
        dir: this.dir,
        progress: (label, percent) => bus.$emit('netmd-status', { progress: label, progressPercent: percent }),
        record: (type, details) => history().record(type, details)
      })
    },
    // ---- Sources ---------------------------------------------------------------
    closeSourceMenu: function () {
      this.sourceMenuOpen = false
    },
    runSource: function (item) {
      this.sourceMenuOpen = false
      if (!item.disabled) item.action()
    },
    refreshSource: function () {
      if (this.cd) return this.reopenCd()
      if (this.browser) return this.browseRetry()
      return this.readDirectory()
    },
    refreshPlex: async function () {
      this.plexSignedIn = await SOURCES.plex.available()
    },
    // Open a browsable source at its top level
    // fallBack: when it can't be reached, show the folder instead (restoring
    // the last source at startup: a server that's gone shouldn't greet you)
    openBrowser: function (id, { fallBack = false } = {}) {
      this.listId++
      this.cd = null
      this.unwatchFolders()
      this.setAlbumArt(null)
      store.set('lastSource', id)
      this.browser = { source: id, trail: [], items: [], loading: false, error: '', filter: '', at: null, fallBack }
      this.browseTo(null, [])
    },
    // Show `node` (null: the top), reached through `trail`. An album's tracks
    // replace the list, the way a CD's do.
    browseTo: async function (node, trail, options = {}) {
      const browser = this.browser
      if (!browser) return
      Object.assign(browser, { loading: true, error: '', filter: '', at: { node, trail, options } })
      try {
        const result = await SOURCES[browser.source].browse(node, trail, options)
        if (this.browser !== browser) return
        browser.trail = result.trail
        browser.fallBack = false
        if (result.tracks) {
          this.listId++
          browser.items = null
          this.files = result.tracks
          this.selected = []
          this.manualOrder = false
          this.extraFolders = []
          this.setAlbumArt(null)
          const art = await SOURCES[browser.source].art(result.trail[result.trail.length - 1])
          if (art && this.browser === browser) this.setAlbumArt(3, art.data, art.type)
        } else {
          browser.items = result.items
        }
      } catch (error) {
        if (this.browser === browser && browser.fallBack) {
          console.warn(`${browser.source} isn't available (${error.message}); showing the folder`)
          this.readDirectory()
          return
        }
        if (this.browser === browser) {
          browser.items = browser.items || []
          browser.error = error.message || String(error)
        }
      } finally {
        if (this.browser === browser) browser.loading = false
      }
    },
    browseRetry: function () {
      const at = this.browser && this.browser.at
      if (at) this.browseTo(at.node, at.trail, at.options)
    },
    // A level in the breadcrumb (-1: the source's top, listing all its servers)
    browseCrumb: function (i) {
      const trail = this.browser.trail
      if (i < 0) return this.browseTo(null, [], { choose: true })
      this.browseTo(trail[i], trail.slice(0, i))
    },
    stopUpload: function () {
      this.stopRequested = true
      bus.$emit('netmd-status', { progress: 'Stopping after the current track' })
    },
    // Before sending: if the selection won't fit on the disc, offer to send
    // only the tracks that do. Returns false to cancel.
    confirmFit: async function () {
      const plan = this.fitPlan
      if (!plan || !plan.overflow.length) return true
      const format = this.$options.filters.timeFormat
      const left = this.queue.filter((file, i) => plan.overflow.includes(i))
      const names = left.slice(0, 4).map(file => file.title).join(', ') + (left.length > 4 ? ` and ${left.length - 4} more` : '')
      const message = `These tracks need about ${format(plan.needed)} in ${this.conversionMode}, but the disc has ${format(plan.available)} free. ` +
        (plan.fit.length ? `${names} won't fit.` : 'None of them will fit.')
      if (!plan.fit.length) {
        await this.$bvModal.msgBoxOk(message, { title: 'Not enough space', centered: true, okTitle: 'OK' })
        return false
      }
      const ok = await this.$bvModal.msgBoxConfirm(message, {
        title: 'Not enough space',
        centered: true,
        okTitle: `Send the ${plan.fit.length} that fit`,
        cancelTitle: 'Cancel'
      })
      if (!ok) return false
      this.selected = this.queue.filter((file, i) => plan.fit.includes(i))
      return true
    },
    upload: async function () {
      // Nothing selected: offer to send the whole list
      if (!this.selected.length) {
        if (!this.files.length || this.browsing) return
        const all = await this.$bvModal.msgBoxConfirm(`Nothing is selected. Transfer all ${this.files.length} ${this.files.length === 1 ? 'track' : 'tracks'}?`, {
          title: 'Transfer all tracks?',
          centered: true,
          okTitle: 'Transfer all',
          cancelTitle: 'Cancel'
        })
        if (!all) return
        this.selected = this.files.slice()
      }
      // Send in list order (the order shown, and the one the space check uses)
      this.selected = this.queue
      if (discLocked()) return
      const expectedDisc = device.state.disc
      if (!(await this.confirmFit())) return
      const spAlbum = wantsSpAlbum(this.mode, this.conversionMode, this.gaplessSpAlbum, this.selected.length)
      if (spAlbum) {
        if (!expectedDisc || expectedDisc.tracks.length || this.transferTarget) {
          await this.$bvModal.msgBoxOk('Use a blank standard MD without groups, or turn off Gapless SP in MD settings.')
          return
        }
        const ok = await this.$bvModal.msgBoxConfirm(
          'Record ' + this.selected.length + ' songs as one track and edit the disc table of contents to split them? Use a spare blank MD. An interrupted edit can make the disc unreadable. Keep the MZ-N910 connected and powered until finished.',
          { title: 'Experimental gapless SP', okTitle: 'Record and split', cancelTitle: 'Cancel', centered: true })
        if (!ok) return
      }
      const batch = beginBatch()
      if (!batch) return
      this.batch = batch
      this.expectedDisc = expectedDisc
      // What's being sent, whatever is selected from here on
      const queue = this.selected.slice()
      this.sending = queue
      this.uploading = true
      this.stopRequested = false
      let sent = 0
      bus.$emit('transfer-start', { total: queue.length })
      bus.$emit('netmd-status', { isBusy: true, progress: 'Preparing transfer', progressPercent: 0 })
      // Gapless LP2/LP4: encode the whole selection as one stream first, then
      // send the pieces with the selected streaming encoder
      const gaplessLp = this.mode === 'md' && ['LP2', 'LP4'].includes(this.conversionMode) &&
        this.gaplessSP === true && supportsGaplessLp(this.atracEncoder) && queue.length > 1
      let prepared = null
      let encodingFailure = null
      let offerName = false
      try {
        this.tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-'))
        if (spAlbum) {
          await this.sendSpAlbum(queue)
          sent = queue.length
        } else if (gaplessLp) {
          prepared = await this.prepareGaplessLp(queue, this.conversionMode)
        }
        for (let i = sent, len = queue.length; i < len; i++) {
          if (this.stopRequested || this.batch.stopped) break
          console.log('Processing track: ' + i)
          const file = queue[i]
          this.processing = i + 1
          // Track transferring index for inline progress
          this.transferringIndex = this.files.indexOf(file)
          this.$set(file, '_failed', null)
          const fileName = file.fileName
          const startedAt = Date.now()
          const historyMode = this.mode === 'himd' ? this.himdUploadFormat : this.conversionMode
          let trackTitle = file.title || fileName
          try {
            trackTitle = await this.sendOne(file, fileName, prepared && prepared[i])
            if (trackTitle === null) break // stopped before this one reached the disc
            this.expectedDisc = device.state.disc
            sent++
            history().record('transfer', { title: trackTitle, file: fileName, mode: historyMode, ok: true, seconds: (Date.now() - startedAt) / 1000 })
          } catch (error) {
            history().record('transfer', { title: trackTitle, file: fileName, mode: historyMode, ok: false, error: (error && error.message) || String(error) })
            this.$set(file, '_failed', (error && error.message) || 'Failed')
            throw error
          }
          // Mark as transferred
          file._transferred = true
        }
        if (this.stopRequested || this.batch.stopped) {
          history().record('stopped', { sent, total: queue.length })
          bus.$emit('netmd-status', { eventType: 'transfer-completed', progress: `Stopped: ${sent} of ${queue.length} sent` })
        } else {
          bus.$emit('netmd-status', { eventType: 'transfer-completed', progress: 'Transfer complete' })
          offerName = sent > 0
        }
      } catch (error) {
        const errorMessage = (error && error.message) ? error.message : String(error)
        if (error.himdEncoding) {
          encodingFailure = errorMessage + ' Completed ' + sent + ' of ' + queue.length + ' tracks. Resume with the failed track to avoid duplicates.'
        }
        console.error('Transfer failed:', error)
        bus.$emit('netmd-status', { eventType: 'transfer-error', progress: 'Transfer failed', error: errorMessage })
      } finally {
        const folder = this.tempDirectory
        this.tempDirectory = null
        if (folder) await fs.remove(folder).catch(error => console.warn('Transfer cleanup failed:', error.message))
        this.uploading = false
        this.sending = []
        // Settings changed while sending apply from the next transfer
        if (this.configChanged) this.readConfig()
        this.stopRequested = false
        this.transferringIndex = -1
        this.batch = null
        batch.finish()
        bus.$emit('netmd-status', { isBusy: false })
      }
      if (encodingFailure) {
        await this.$bvModal.msgBoxOk(encodingFailure, { title: 'Transfer stopped', centered: true, okTitle: 'OK' })
      }
      if (offerName && !batch.stopped) await this.offerDiscName(queue.filter(file => file._transferred))
    },
    // An untitled disc that just got one album: offer "Artist - Album" as its name
    offerDiscName: async function (sent) {
      const disc = device.state.disc
      if (!disc || !disc.info || disc.info.title || device.state.status !== 'ready') return
      const name = suggestedDiscName(sent)
      if (!name) return
      const ok = await this.$bvModal.msgBoxConfirm(`"${name}"`, {
        title: 'Name the disc?',
        centered: true,
        okTitle: 'Name it',
        cancelTitle: 'Leave it untitled'
      })
      if (!ok) return
      try {
        await device.run('Naming the disc', engine => engine.renameDisc(name), { expectedDisc: disc })
        history().record('rename-disc', { title: name, ok: true })
      } catch (error) {
        history().record('rename-disc', { title: name, ok: false, error: (error && error.message) || String(error) })
        if (error.name !== 'TimeLimitError' && error.name !== 'LockedError') {
          await this.$bvModal.msgBoxOk((error && error.message) || String(error), { title: 'Naming the disc: that didn\'t work', centered: true })
        }
      }
    },
    sendSpAlbum: async function (tracks) {
      const output = path.join(this.tempDirectory, 'album.wav')
      const titles = tracks.map(track => this.formatTitle(track))
      const stopped = () => this.stopRequested || !this.batch || this.batch.stopped
      const samples = await joinAlbum(output, tracks.length, async i => {
        if (stopped()) throw new Error('Stopped before recording')
        bus.$emit('netmd-status', { progress: 'Preparing SP album ' + (i + 1) + ' of ' + tracks.length })
        const source = await this.fetchSource(tracks[i])
        const wav = path.join(this.tempDirectory, 'pcm-' + i + '.wav')
        await convertAudio(source, wav)
        const data = await fs.readFile(wav)
        await fs.remove(wav)
        return data
      })
      const token = 'PMD-' + require('crypto').randomBytes(6).toString('hex')
      const marked = await device.run('Recording SP album', async (engine, tick) => {
        if (!engine.checkSpAlbum) throw new Error('Select the NetMD JS engine for gapless SP.')
        await engine.checkSpAlbum()
        if (stopped()) throw new Error('Stopped before recording')
        await engine.sendTrack(output, token, progressPercent => {
          tick()
          bus.$emit('netmd-status', { progress: 'Recording SP album', progressPercent })
        }, 'SP', { spAlbum: true })
        if (stopped() || device.state.disc !== this.expectedDisc) throw new Error('Stopped after recording. Check the joined track.')
        tick()
        bus.$emit('netmd-status', { progress: 'Writing SP track marks. Keep the recorder connected.' })
        return engine.markSpAlbum(token, samples, titles, tick)
      }, { kind: 'transfer', expectedDisc: this.expectedDisc })
      if (!marked || stopped()) throw new Error('Stopped before naming the album tracks.')
      bus.$emit('netmd-status', { progress: 'Checking SP track marks' })
      let recorded
      try {
        recorded = await waitForSpMarks(device, token, titles.length, stopped, () => {
          this.waitingForSpDisc = true
        })
      } finally {
        this.waitingForSpDisc = false
      }
      if (stopped()) throw new Error('Stopped before naming the album tracks.')
      bus.$emit('netmd-status', { progress: 'Naming SP tracks' })
      await device.run('Naming SP tracks', (engine, tick) => engine.titleSpAlbum(token, marked, titles, tick),
        { kind: 'transfer', expectedDisc: recorded })
      tracks.forEach((track, i) => {
        track._transferred = true
        history().record('transfer', { title: titles[i], file: track.fileName, mode: 'SP', ok: true })
      })
    },
    // Gapless LP: decode every track to WAV, encode them as one continuous
    // ATRAC3 stream, then cut it at the track boundaries (src/renderer/gapless.js).
    // Returns the WAV-wrapped ATRAC3 file to send for each track.
    prepareGaplessLp: async function (tracks, mode) {
      const dir = this.tempDirectory
      const wavs = []
      for (let i = 0; i < tracks.length; i++) {
        if (this.stopRequested || this.batch.stopped) throw new Error('Stopped before anything was sent')
        const track = tracks[i]
        bus.$emit('netmd-status', { progress: `Preparing ${i + 1} of ${tracks.length} for gapless ${mode}`, progressPercent: 0 })
        const source = await this.fetchSource(track)
        const wav = path.join(dir, `gapless-${i}.wav`)
        await convertAudio(source, wav)
        wavs.push(wav)
      }
      bus.$emit('netmd-status', { progress: `Encoding ${tracks.length} tracks as one gapless ${mode} stream`, progressPercent: 0 })
      const { frames, frameBytes, trackSamples } = await encodeAtrac3Stream(wavs, mode, this.atracEncoder)
      const pieces = atrac3TrackFrames(trackSamples, frames.length / frameBytes, { evenFrames: mode === 'LP4' })
      const discFormat = mode === 'LP2' ? DiscFormat.lp2 : DiscFormat.lp4
      return pieces.map((piece, i) => {
        const raw = frames.subarray(piece.first * frameBytes, (piece.first + piece.count) * frameBytes)
        const out = path.join(dir, `gapless-${i}.at3.wav`)
        fs.writeFileSync(out, Buffer.concat([Buffer.from(createWavHeader(discFormat, raw.length)), raw]))
        return out
      })
    },
    // The recorder always adds a track at the end of the disc. Move it to just
    // after the target group's last track, and widen that group to include it
    // (later groups shift down one). Runs inside the transfer, so it can't
    // overlap the next track being sent.
    placeInGroup: async function (ref) {
      const title = ref.title
      bus.$emit('netmd-status', { progress: `Adding to "${title}"` })
      // The listing was just re-read after the transfer, so it has the new track
      const disc = device.state.disc
      if (!disc) return
      const named = (disc.groups || []).filter(group => group.name).map(group => ({ title: group.name, tracks: group.tracks.map(track => track.id) }))
      const index = findGroup(named, ref)
      const target = named[index]
      if (!target || !target.tracks.length) {
        console.warn('Transfer target group is gone:', title)
        return
      }
      const newTrack = disc.tracks.length - 1
      const position = Math.max(...target.tracks) + 1
      await device.run(`Adding to "${title}"`, async engine => {
        if (!engine.setGroups) return
        if (newTrack !== position) await engine.moveTrack(newTrack, position)
        await engine.setGroups(insertIntoGroup(named, index, position))
      }, { expectedDisc: disc })
    },
    // Waiting its turn in the current transfer
    isQueued: function (file) {
      return this.uploading && !file._transferred && this.sending.includes(file) && this.files.indexOf(file) !== this.transferringIndex
    },
    // "FLAC · 912k", "MP3 · 320k", "CD"
    qualityLabel: function (file) {
      if (file.format === 'cd') return 'CD'
      const type = String(file.codec || file.format || '').replace(/^MPEG-4\/AAC.*/i, 'AAC').toUpperCase()
      const kbps = parseInt(file.bitrate, 10)
      return [type.length <= 6 ? type : String(file.format || '').toUpperCase(), kbps > 0 ? kbps + 'k' : ''].filter(Boolean).join(' · ')
    },
    formatTitle: function (file) {
      return formatTrackTitle(this.titleFormat, file)
    },
    // Convert and send one selected file; returns the title it was sent as
    sendOne: async function (file, fileName, preparedFile) {
      const finalFile = preparedFile || await this.convert(fileName, file)
      const trackTitle = this.formatTitle(file)
      console.log('Title: ' + trackTitle)
      console.log('Conversion Complete: ' + finalFile)
      // Converting can take a while; honour Stop before anything is written
      if (this.stopRequested || this.batch.stopped) return null
      await this.sendToPlayer(finalFile, trackTitle)
      if (this.transferTarget) await this.placeInGroup(this.transferTarget)
      return trackTitle
    },
    convert: async function (fileName, selectedFile) {
      const filePath = await this.fetchSource({ fileName, ...selectedFile })
      console.log(filePath)
      const sourceFile = filePath
      const fileExtension = '.' + sourceFile.split('.').pop()
      // Numbered, not named after the track: titles can hold slashes (AC/DC)
      // or be longer than a file name may be
      const tempName = 'track-' + (++tempFiles)
      const destFile = path.join(this.tempDirectory, tempName + '.raw.wav')
      let finalFile = path.join(this.tempDirectory, tempName + '.wav')
      // Hi-MD has its own upload format setting; MD uses conversionMode.
      // SP and PCM both produce a plain 44.1kHz/16-bit WAV; LP2/LP4 produce
      // WAV-wrapped ATRAC3, which both engines unwrap before upload.
      const targetFormat = this.mode === 'himd' ? this.himdUploadFormat : this.conversionMode
      console.log('Starting conversion in <' + targetFormat + '> mode')
      if (targetFormat === 'SP' || targetFormat === 'SP Mono' || targetFormat === 'PCM') {
        bus.$emit('netmd-status', { progress: 'Converting to Wav' })
        await convertAudio(sourceFile, finalFile, fileExtension)
      } else if (targetFormat === 'Hi-SP' || targetFormat === 'Hi-LP') {
        await convertAudio(sourceFile, destFile)
        bus.$emit('netmd-status', { progress: 'Encoding ' + targetFormat + ' (' + (targetFormat === 'Hi-LP' ? 64 : 256) + ' kbps)', progressPercent: 0 })
        finalFile = path.join(this.tempDirectory, tempName + '.at3')
        const wav = fs.readFileSync(destFile)
        let encoded
        try {
          encoded = await encodeHiMdAtrac3plus(wav, targetFormat)
        } catch (error) {
          const detail = String(error.message || error).replace(/^Error invoking remote method '[^']+': Error: /, '')
          const failure = new Error('Could not encode “' + (selectedFile.title || selectedFile.fileName) + '” as ' + targetFormat + '. This track was not sent. ' + detail.replace(/[.]+$/, '') + '.')
          failure.himdEncoding = true
          throw failure
        }
        fs.writeFileSync(finalFile, encoded)
      } else if (this.mode === 'md' && targetFormat === 'LP2 105') {
        // netmd-js only creates WAV headers for 132/66. Keep the 304-byte frames intact.
        await convertAudio(sourceFile, destFile)
        bus.$emit('netmd-status', { progress: 'Encoding LP2 (105 kbps)', progressPercent: 0 })
        finalFile = path.join(this.tempDirectory, tempName + '.105.raw')
        fs.writeFileSync(finalFile, await encodeAtrac3(fs.readFileSync(destFile), targetFormat, 'atrac-encoder'))
      } else if (targetFormat === 'LP2' || targetFormat === 'LP4') {
        // Decode to stereo 44.1kHz/16-bit WAV, encode with the selected
        // encoder, then wrap raw ATRAC3 in the standard WAV header that
        // every engine unwraps before upload.
        bus.$emit('netmd-status', { progress: 'Converting to Wav' })
        await convertAudio(sourceFile, destFile)
        bus.$emit('netmd-status', { progress: 'Encoding ATRAC3 (' + targetFormat + ')', progressPercent: 0 })
        const wavData = fs.readFileSync(destFile)
        const rawAtrac3 = await encodeAtrac3(wavData, targetFormat, this.atracEncoder)
        const discFormat = targetFormat === 'LP2' ? DiscFormat.lp2 : DiscFormat.lp4
        const header = Buffer.from(createWavHeader(discFormat, rawAtrac3.length))
        fs.writeFileSync(finalFile, Buffer.concat([header, rawAtrac3]))
      } else {
        finalFile = path.join(this.tempDirectory, tempName + '.mp3')
        if (fileExtension.toLowerCase() === '.mp3') {
          await stripID3(sourceFile, finalFile)
        } else {
          bus.$emit('netmd-status', { progress: 'Converting to MP3' })
          const title = (selectedFile.no_metadata === undefined) ? selectedFile.title : null
          await convertAudio(sourceFile, finalFile, 'MP3', title)
        }
      }
      return finalFile
    },
    sendToPlayer: async function (file, trackTitle) {
      // A failed upload may already have written a track. Do not retry it
      // automatically or abandon an active device operation on sparse progress.
      bus.$emit('netmd-status', { progress: 'Sending to Player' })
      await this.sendCommand(file, trackTitle)
    },
    // Send one file through the orchestrator. It gives up (and says the
    // recorder isn't responding) only if the transfer goes quiet for a long
    // time, then re-reads the disc so the new track shows.
    sendCommand: async function (file, trackTitle) {
      const format = this.mode === 'himd' ? this.himdUploadFormat : this.conversionMode
      await device.run('Sending "' + trackTitle + '"', (engine, tick) => engine.sendTrack(file, trackTitle, (progressPercent) => {
        tick()
        bus.$emit('netmd-status', { progress: 'Transferring: ' + trackTitle, progressPercent })
        bus.$emit('transfer-progress', { index: Math.max(0, this.processing - 1), total: this.sending.length, percent: parseInt(progressPercent) || 0 })
      }, format, { fasterSp: store.get('fasterSp', false) === true, expectedId: this.expectedDisc.info.discId }), { kind: 'transfer', expectedDisc: this.expectedDisc })
      bus.$emit('netmd-status', { progress: 'Idle' })
    },
    startFileEdit: function (file, field) {
      if (this.uploading) return
      this.editing = { file, field }
      this.editingValue = file[field] || ''
      this.$nextTick(() => {
        const input = [].concat(this.$refs.fileEdit || [])[0]
        if (input) { input.focus(); input.select() }
      })
    },
    cancelFileEdit: function () {
      this.editing = null
    },
    // Saves, then edits the same field on the next (1) or previous (-1) row,
    // or stops (0). Only what's sent to the disc changes, not the file's tags.
    commitFileEdit: function (step, fromFile) {
      if (!this.editing) return
      const { file, field } = this.editing
      // A blur from an input that's already been replaced (Enter/Tab moved on)
      if (fromFile !== undefined && fromFile !== file) return
      this.editing = null
      const value = this.editingValue.trim()
      if ((value || field === 'artist') && value !== file[field]) {
        file[field] = value
        // A MusicBrainz result arriving later (or another edition) keeps this
        file._edited = { ...file._edited, [field]: true }
      }
      const next = this.files[this.files.indexOf(file) + step]
      if (step && next) this.startFileEdit(next, field)
    },
    readConfig: function () {
      this.configChanged = false
      this.atracEncoder = savedLpEncoder(store.get('atracEncoder', 'atrac-encoder'))
      this.gaplessSpAlbum = store.get('gaplessSpAlbum', false) === true
      this.gaplessSP = store.get('gaplessSP', false)
      this.cdLookupEnabled = store.get('cdLookup', true) !== false
      if (store.has('baseDirectory')) {
        this.dir = store.get('baseDirectory')
      }
      if (store.has('conversionMode')) {
        this.conversionMode = store.get('conversionMode')
      }
      if (store.has('titleFormat')) {
        this.titleFormat = store.get('titleFormat')
      }
      if (store.has('sonicStageNosStrip')) {
        this.sonicStageNosStrip = store.get('sonicStageNosStrip')
      }
      if (store.has('mode')) {
        this.mode = store.get('mode')
      }
      if (store.has('mdEngine')) {
        this.mdEngine = store.get('mdEngine')
      }
      if (store.has('himdPath')) {
        this.himdPath = store.get('himdPath')
      }
      if (store.has('himdUploadFormat')) {
        this.himdUploadFormat = store.get('himdUploadFormat')
      }
      if (store.has('himdAccessMode')) {
        this.himdAccessMode = store.get('himdAccessMode')
      }
    },
    getSelectedTrackTime: function () {
      return this.selected.reduce((acc, data) => {
        console.log(data.time)
        return acc + data.time
      }, 0)
    }
  },
  computed: {
    // A browsable source's folder list is showing (not tracks)
    // The status column: while sending, and afterwards while results show
    showStatus: function () {
      return this.uploading || this.files.some(file => file._transferred || file._failed)
    },
    browsing: function () {
      return !!(this.browser && this.browser.items)
    },
    browserSource: function () {
      return (this.browser && SOURCES[this.browser.source]) || SOURCES.local
    },
    browserItems: function () {
      const items = (this.browser && this.browser.items) || []
      const filter = ((this.browser && this.browser.filter) || '').trim().toLowerCase()
      return filter ? items.filter(item => (item.title + ' ' + item.subtitle).toLowerCase().includes(filter)) : items
    },
    browserKindLabel: function () {
      const kind = this.browser && this.browser.items && this.browser.items[0] && this.browser.items[0].kind
      return { server: 'servers', library: 'libraries', artist: 'artists', album: 'albums' }[kind] || ''
    },
    browserTitle: function () {
      const trail = (this.browser && this.browser.trail) || []
      return trail.length ? trail[trail.length - 1].title : this.browserSource.label
    },
    browserSubtitle: function () {
      if (!this.browser) return ''
      if (this.browser.loading) return 'Loading…'
      const n = this.browser.items.length
      return n ? `${n} ${this.browserKindLabel}` : ''
    },
    sourceIcon: function () {
      if (this.browser) return this.browserSource.icon
      if (this.cd) return 'fa-compact-disc'
      return 'fa-folder-open'
    },
    sourceMenu: function () {
      const disc = this.cdDiscs[0]
      return [
        { label: 'Open folder…', icon: 'fa-folder-open', hint: this.dir || '', active: !this.cd && !this.browser, action: () => this.chooseDir() },
        { label: 'Add files…', icon: 'fa-plus', action: () => this.chooseFiles() },
        { label: 'Audio CD', icon: 'fa-compact-disc', hint: disc ? disc.name : 'No CD in a drive', disabled: !disc || this.isBusy, active: !!this.cd, action: () => this.openCd(disc) },
        { label: 'Plex', icon: SOURCES.plex.icon, hint: this.plexSignedIn ? 'Your music libraries' : 'Sign in under Settings > Music sources', active: !!(this.browser && this.browser.source === 'plex'), action: () => this.plexSignedIn ? this.openBrowser('plex') : bus.$emit('show-settings', { tab: 'Music sources' }) }
      ]
    },
    selectedTrackTime: function () {
      return this.getSelectedTrackTime()
    },
    // The folder as an album: shared album/artist/year, or fallbacks for mixed folders
    albumInfo: function () {
      const unique = values => [...new Set(values.filter(v => v && v !== '-' && v !== 'No Artist'))]
      const albums = unique(this.files.map(f => f.album))
      const artists = unique(this.files.map(f => f.albumArtist || f.artist))
      const years = unique(this.files.map(f => f.year))
      return {
        title: albums.length === 1 ? albums[0] : (this.folderName || 'No folder selected'),
        artist: artists.length === 1 ? artists[0] : (artists.length > 1 ? 'Various artists' : ''),
        year: years.length === 1 ? years[0] : ''
      }
    },
    // Selected tracks, in the order they'd be sent
    queue: function () {
      return this.files.filter(file => this.selected.includes(file))
    },
    fitPlan: function () {
      if (this.mode !== 'md' || this.discFreeSeconds === null || !this.selected.length) return null
      return planFit(this.queue.map(file => ({ seconds: file.time || 0 })), this.discFreeSeconds, this.conversionMode)
    },
    headerSubtitle: function () {
      if (this.stopRequested || (this.batch && this.batch.stopped)) return 'Stopping after the current track…'
      if (this.isTransferring) return 'Transferring…'
      if (this.selected.length) {
        const summary = this.selected.length + ' selected · ' + this.$options.filters.timeFormat(this.selectedTrackTime)
        const fit = this.fitPlan
        if (fit && fit.overflow.length) return summary + ' · ' + this.$options.filters.timeFormat(fit.needed - fit.available) + ' too long for the disc'
        if (fit) return summary + ' · ' + this.$options.filters.timeFormat(fit.available - fit.needed) + ' left after'
        return summary
      }
      if (!this.files.length) return this.dir ? 'No audio files in this folder' : 'Choose a folder to get started'
      const seconds = this.files.reduce((sum, f) => sum + (f.time || 0), 0)
      const duration = seconds < 60 ? Math.round(seconds) + ' sec' : Math.round(seconds / 60) + ' min'
      const length = this.files.length + (this.files.length === 1 ? ' song, ' : ' songs, ') + duration
      return [this.albumInfo.artist, this.albumInfo.year, length].filter(Boolean).join(' · ')
    },
    // A single album shows its tagged track numbers; a mixed or reordered
    // list shows positions, which is the order things will be sent in
    positionNumbers: function () {
      return this.manualOrder || this.extraFolders.length > 0
    },
    extraFolderCount: function () {
      return Math.max(0, this.extraFolders.length - (this.dir ? 0 : 1))
    },
    cdLookupText: function () {
      if (!this.cd) return ''
      const release = this.cd.releases[this.cd.releaseIndex]
      switch (this.cd.status) {
        case 'looking': return 'Looking up on MusicBrainz…'
        case 'found': return 'MusicBrainz' + (release ? ' · ' + [release.country, (release.date || '').slice(0, 4)].filter(Boolean).join(' ') : '') + (release && release.medium.count > 1 ? ` · disc ${release.medium.position} of ${release.medium.count}` : '')
        case 'none': return 'Not found on MusicBrainz'
        case 'off': return 'MusicBrainz lookup is off'
        default: return 'MusicBrainz lookup failed'
      }
    },
    folderName: function () {
      if (this.cd) return 'Audio CD'
      return this.dir ? path.basename(this.dir.replace(/[\\/]+$/, '')) : ''
    }
  }
}
</script>
