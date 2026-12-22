<template>
  <section class="bg-[#04060c]/[0.78] border border-red-500/10 flex flex-col relative overflow-hidden backdrop-blur-md group">

    <!-- Modals (kept as Bootstrap) -->
    <b-modal @ok="renameTrack" ref="rename-track" title="Rename Track">
      <b-form-input v-model="renameTrackName" placeholder="Track Name"></b-form-input>
    </b-modal>

    <b-modal @ok="renameDisc" ref="rename-disc" title="Rename Disc">
      <b-form-input v-model="info.title" placeholder="Disc Name"></b-form-input>
    </b-modal>

    <b-modal @ok="confirmGroupName" @shown="$refs.groupNameInput && $refs.groupNameInput.focus()" ref="group-name" :title="groupDraft && groupDraft.index !== undefined ? 'Rename group' : 'Group tracks'" ok-title="Save" cancel-title="Cancel">
      <b-form-input ref="groupNameInput" v-model="groupNameDraft" placeholder="Group name" @keydown.enter.native="$refs['group-name'].hide('ok')"></b-form-input>
    </b-modal>

    <b-modal @ok="moveTrack" ref="move-track" title="Move Track">
      <b-form-input v-model="newTrackPosition" placeholder="Move to position (number):"></b-form-input>
    </b-modal>

    <track-list-modal ref="tracklist" :info="info" :tracks="tracks" :groups="groups" :default-dir="downloadDir"
                      :apply-titles="applyTitles" :get-file-titles="getFileTitles"></track-list-modal>

    <!-- Overlay states -->
    <div v-if="showOverlay" class="absolute inset-0 z-20 flex items-center justify-center bg-[#04060c]/80">
      <div class="flex flex-col items-center text-center px-6">
        <!-- Package error -->
        <div v-if="packageError">
          <i class="fas fa-exclamation-triangle text-4xl text-amber-400 mb-4"></i>
          <p class="text-sm text-slate-300 font-bold mb-1">Installation Not Complete</p>
          <p class="text-[11px] text-slate-500 mb-4">Further dependencies are required.</p>
          <button @click="showHelp" class="px-4 py-2 text-[10px] tracking-wider rounded bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/30 transition-colors">
            <i class="fas fa-sync-alt mr-1"></i> RUN TROUBLESHOOTER
          </button>
        </div>

        <div v-else class="max-w-sm">
          <!-- Opening the recorder and reading the disc -->
          <div v-if="status === 'connecting'">
            <img src="~@/assets/minidisc-large.png" alt="" class="w-32 h-32 mx-auto mb-4 object-contain animate-pulse drop-shadow-[0_0_14px_rgba(34,211,238,0.45)]">
            <p v-if="device.state.activity" class="text-sm text-slate-300 mb-1">{{ device.state.activity }}</p>
            <p v-else class="text-sm text-slate-300 mb-1">Connecting to {{ recorderName || 'the recorder' }}…</p>
            <div class="flex gap-[2px] h-1 w-32 mx-auto mt-3 mb-6">
              <div v-for="i in 8" :key="'load-' + i" class="flex-1 rounded-full bg-cyan-400/30 animate-shimmer" :style="{ animationDelay: (i * 0.15) + 's' }"></div>
            </div>
          </div>

          <!-- Reading the disc failed -->
          <div v-else-if="status === 'error'">
            <i class="fas fa-exclamation-triangle text-3xl text-amber-400 mb-4"></i>
            <p class="text-sm text-slate-300 font-bold mb-1">Couldn't read the disc in {{ recorderName || 'the recorder' }}</p>
            <p class="text-[11px] text-slate-500 mb-4 break-words">{{ device.state.error }}</p>
          </div>

          <!-- An operation ran past its time limit -->
          <div v-else-if="status === 'unresponsive'">
            <i class="fas fa-plug text-3xl text-amber-400 mb-4"></i>
            <p class="text-sm text-slate-300 font-bold mb-1">{{ recorderName || 'The recorder' }} isn't responding</p>
            <p class="text-[11px] text-slate-500 mb-1 break-words">{{ device.state.error }}</p>
            <p class="text-[11px] text-slate-400 mb-4">Unplug it and plug it back in (or switch it off and on). It connects again by itself.</p>
          </div>

          <!-- The other kind of recorder for this mode -->
          <div v-else-if="status === 'wrong-mode' && mode === 'md'">
            <p class="text-sm text-slate-300 font-bold mb-1">Hi-MD recorder connected</p>
            <p class="text-[11px] text-slate-500 mb-4">{{ recorderName }} is in Hi-MD mode. Choose Hi-MD in Settings to use it, or format the disc as MD on the recorder.</p>
          </div>
          <div v-else-if="status === 'wrong-mode'">
            <p class="text-sm text-slate-300 font-bold mb-1">NetMD recorder connected</p>
            <p class="text-[11px] text-slate-500 mb-4">{{ recorderName }} is a NetMD recorder. Choose MD in Settings to use it.</p>
          </div>

          <!-- Nothing plugged in -->
          <div v-else>
            <img src="~@/assets/player-rh1.webp" alt="" class="block mx-auto mb-5 w-60 object-contain opacity-80 drop-shadow-[0_0_10px_rgba(34,211,238,0.35)]">
            <p class="text-sm text-slate-300 font-bold mb-1">{{ mode === 'himd' ? 'No Hi-MD recorder connected' : 'No NetMD recorder connected' }}</p>
            <p class="text-[11px] text-slate-500 mb-4">Plug one in and it connects by itself.</p>
          </div>

          <button v-if="mode === 'himd' && directUsb && (status === 'error' || status === 'connecting')" @click="useMountedDrive"
                  class="px-4 py-2 text-[10px] tracking-wider rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 hover:bg-cyan-500/20 transition-colors">
            USE MOUNTED DRIVE
          </button>
          <button v-if="status !== 'connecting'" @click="rescan"
                  class="px-4 py-2 text-[10px] tracking-wider rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 hover:bg-cyan-500/20 transition-colors">
            <i class="fas fa-sync-alt mr-1"></i> {{ status === 'absent' ? 'CHECK AGAIN' : 'TRY AGAIN' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Device header: same structure and height as the file panel's header -->
    <div class="h-[88px] shrink-0 px-4 flex items-center justify-between gap-4 border-b border-red-500/15 bg-black/40 relative z-30">
      <div class="flex gap-4 items-center min-w-0">
        <div class="flex flex-col min-w-0">
          <input v-if="isEditingDisc" v-model="info.title" @blur="finishDiscEdit" @keyup.enter="finishDiscEdit"
                 class="bg-black border border-red-500 text-white text-sm font-bold px-2 py-0.5 outline-none w-64">
          <h2 v-else @click="startDiscEdit" :title="!info.device ? '' : info.writeProtected && !noDisc ? 'Locked: the disc\'s record-protect tab is set. Take it out, slide the tab across, and put it back in.' : 'Rename disc'"
              class="m-0 text-sm font-bold text-white leading-tight truncate max-w-[300px] flex items-center gap-2"
              :class="{ 'cursor-pointer hover:text-red-300': info.device }">
            {{ info.device && !noDisc ? (info.title || 'Untitled disc') : 'No disc' }}
            <i v-if="info.writeProtected && !noDisc" class="fas fa-lock text-[9px] text-amber-400"></i>
            <i v-else-if="info.device" class="fas fa-pencil-alt text-[9px] text-red-800"></i>
          </h2>
          <p class="m-0 mt-1 text-[11px] truncate" :class="selected.length ? 'text-red-300' : 'text-slate-400'">{{ discSubtitle }}</p>
        </div>
      </div>

      <div class="flex gap-3 items-center shrink-0">
        <button @click="rescan" :disabled="isBusy" title="Read the disc again"
                class="relative h-9 w-12 flex items-center justify-center group overflow-hidden skew-x-[-12deg] bg-white/5 border border-white/20 hover:bg-white/10 text-white transition-all disabled:opacity-30">
          <div class="skew-x-[12deg] flex items-center justify-center leading-none">
            <i class="fas fa-sync-alt" :class="{ 'animate-spin': isBusy }"></i>
          </div>
        </button>
        <button @click="eraseDisc" :disabled="isBusy || !info.device || (tracks.length === 0 && !info.title)"
                title="Erase disc" aria-label="Erase disc"
                class="relative h-9 w-12 flex items-center justify-center group/btn overflow-hidden skew-x-[-12deg] bg-red-950/30 border border-red-500/40 text-red-400 enabled:hover:bg-red-500 enabled:hover:border-white enabled:hover:text-black transition-all disabled:opacity-30 disabled:cursor-not-allowed">
          <div class="skew-x-[12deg] flex items-center justify-center leading-none"><i class="fas fa-trash-alt"></i></div>
        </button>
        <!-- Disc actions menu -->
        <div class="relative flex items-center" v-click-outside="closeMenu">
          <button @click="menuOpen = !menuOpen" title="Disc options"
                  class="h-9 w-10 flex items-center justify-center skew-x-[-12deg] border transition-colors"
                  :class="menuOpen ? 'border-red-400 bg-red-500/20 text-white' : 'border-red-500/30 bg-red-950/30 text-red-400 hover:border-red-400 hover:text-red-200'">
            <div class="skew-x-[12deg] flex items-center justify-center leading-none"><i class="fas fa-cog"></i></div>
          </button>
          <div v-if="menuOpen" class="absolute right-0 top-full mt-2 w-56 z-50 bg-[#0b0d16] border border-red-500/30 shadow-[0_12px_30px_rgba(0,0,0,0.6)] py-1">
            <button v-for="item in menuItems" :key="item.label" @click="runMenu(item)" :disabled="item.disabled"
                    class="w-full flex items-center gap-3 px-4 py-2 text-left text-[10px] font-black tracking-wider uppercase transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    :class="item.danger ? 'text-red-400 enabled:hover:bg-red-500 enabled:hover:text-black' : 'text-slate-300 enabled:hover:bg-red-500/15 enabled:hover:text-white'">
              <i class="fas w-3 text-center" :class="item.icon"></i>{{ item.label }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Column header row, mirroring the file panel's table header -->
    <div class="h-[50px] shrink-0 box-border flex items-center bg-[#120a12] border-b border-red-500/10 text-[11px] text-red-800 font-black uppercase tracking-widest relative z-20">
      <span class="w-14 shrink-0 text-center">No</span>
      <span class="flex-1 px-4">Title</span>
      <span class="min-w-[31px] shrink-0 px-4 box-content text-right">Time</span>
      <span class="w-[130px] shrink-0 text-center">Mode</span>
    </div>

    <!-- Track listing -->
    <div class="flex-1 overflow-auto custom-scrollbar relative z-10">
      <!-- One list for grouped and plain discs. Rows match the file panel's
           exactly (57px, same column widths) so the two sides line up. -->
      <template v-for="row in displayRows">
        <div v-if="row.kind === 'group'" :key="row.key" @click="row.name && canTarget ? toggleTarget(row.gIdx) : toggleGroup(row.gIdx)" role="button"
             @dragover="groupDragOver(row, $event)" @drop="trackDrop($event)"
             :title="row.name && canTarget ? (isTarget(row.gIdx) ? 'Click to stop transferring into this group' : 'Click to transfer new tracks into this group') : ''"
             class="group/grp relative w-full h-[57px] box-border flex items-center border-b text-left transition-colors cursor-pointer"
             :class="[isTarget(row.gIdx) ? 'border-red-400/60 bg-red-500/[0.14] shadow-[inset_3px_0_0_#ef4444]' : 'border-red-500/10 bg-red-500/[0.03] hover:bg-red-500/[0.07]', dropAt && dropAt.kind === 'group' && dropAt.gIdx === row.gIdx ? 'outline outline-2 outline-red-500 -outline-offset-2' : '']">
          <span class="w-14 shrink-0 flex justify-center" @click.stop="toggleGroup(row.gIdx)" title="Show or hide the tracks">
            <i class="fas text-[10px]" :class="isGroupExpanded(row.gIdx) ? 'fa-chevron-down text-red-500' : 'fa-chevron-right text-slate-600'"></i>
          </span>
          <span class="flex-1 px-4 text-[10px] font-black uppercase tracking-widest truncate" :class="isGroupExpanded(row.gIdx) ? 'text-white' : 'text-slate-500'">
            <i class="fas fa-folder mr-2" :class="isGroupExpanded(row.gIdx) ? 'text-red-500' : 'text-slate-600'"></i>{{ row.name || 'Ungrouped' }}
            <span v-if="isTarget(row.gIdx)" class="ml-3 px-1.5 py-0.5 text-[8px] tracking-wider bg-red-500 text-black">Transfers go here</span>
          </span>
          <span class="w-[130px] shrink-0 text-center text-[9px] text-red-900 font-black uppercase tabular-nums">{{ row.count }} {{ row.count === 1 ? 'track' : 'tracks' }}</span>
          <div v-if="row.name" class="absolute right-2 top-1/2 -translate-y-1/2 flex gap-1.5 pl-6 bg-gradient-to-r from-transparent via-[#0d0a10] to-[#0d0a10] opacity-0 pointer-events-none group-hover/grp:opacity-100 group-hover/grp:pointer-events-auto transition-opacity">
            <button @click.stop="renameGroupPrompt(row.gIdx)" title="Rename group"
                    class="w-7 h-7 flex items-center justify-center bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-500/40 transition-all">
              <i class="fas fa-pencil-alt text-[10px]"></i>
            </button>
            <button @click.stop="ungroupGroup(row.gIdx)" title="Ungroup (the tracks stay on the disc)"
                    class="w-7 h-7 flex items-center justify-center bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-500/40 transition-all">
              <i class="fas fa-object-ungroup text-[10px]"></i>
            </button>
            <button @click.stop="deleteGroupWithTracks(row.gIdx)" title="Delete the group and its tracks from the disc"
                    class="w-7 h-7 flex items-center justify-center bg-slate-900 border border-slate-800 text-slate-400 hover:text-red-500 hover:border-red-500/40 hover:bg-red-500/10 transition-all">
              <i class="fas fa-trash-alt text-[10px]"></i>
            </button>
          </div>
        </div>
        <div v-else :key="row.key" @click="toggleTrackSelect(row.track.no, $event)"
             :draggable="canDragTracks && editingTrack === null" @dragstart="trackDragStart(row.track.no, $event)" @dragend="trackDragEnd"
             @dragover="trackDragOver(row.track.no, $event)" @drop="trackDrop($event)"
             class="group/track relative h-[57px] box-border flex items-center border-b border-red-500/5 hover:bg-red-500/[0.04] transition-colors cursor-pointer text-[11px]"
             :class="{
               'bg-red-500/[0.08]': isTrackSelected(row.track.no),
               'opacity-40': dragTrack === row.track.no,
               'shadow-[inset_0_2px_0_#ef4444]': dropAt && dropAt.kind === 'track' && dropAt.no === row.track.no && !dropAt.after,
               'shadow-[inset_0_-2px_0_#ef4444]': dropAt && dropAt.kind === 'track' && dropAt.no === row.track.no && dropAt.after
             }">
          <span class="w-14 shrink-0 flex justify-center">
            <span class="w-6 h-6 inline-flex items-center justify-center text-[10px] font-black rounded-sm tabular-nums transition-colors"
                  :class="isTrackSelected(row.track.no) ? 'bg-red-500 text-black' : 'bg-red-950/60 text-red-400 group-hover/track:bg-red-500 group-hover/track:text-black'">{{ row.track.no + 1 }}</span>
          </span>
          <div class="flex-1 min-w-0 px-4">
            <input v-if="editingTrack === row.track.no" v-model="editingName" ref="trackEdit" @click.stop
                   @keydown.enter.prevent="commitTrackEdit(0)" @keydown.tab.prevent="commitTrackEdit($event.shiftKey ? -1 : 1)"
                   @keydown.esc.prevent="cancelTrackEdit" @blur="commitTrackEdit(0, row.track.no)"
                   class="w-full bg-black border border-red-500 text-white font-bold px-1.5 py-0.5 outline-none">
            <p v-else @click.stop="startTrackEdit(row.track.no)" title="Click to rename"
               class="m-0 inline-block max-w-full align-middle truncate text-red-50 font-bold group-hover/track:text-white hover:underline decoration-red-500/60 underline-offset-2 cursor-text transition-colors">{{ row.track.name.trim() || 'Untitled' }}</p>
          </div>
          <span class="min-w-[31px] shrink-0 px-4 box-content text-right text-red-800 font-bold tabular-nums whitespace-nowrap">{{ displayTime(row.track.time) }}</span>
          <span class="w-[130px] shrink-0 flex justify-center">
            <span class="px-2 py-0.5 text-[8px] font-black border bg-red-500/10 text-red-500 border-red-500/25">{{ row.track.format }}</span>
          </span>
            <div class="absolute right-2 top-1/2 -translate-y-1/2 flex gap-1.5 pl-6 bg-gradient-to-r from-transparent via-[#0a0c14] to-[#0a0c14] opacity-0 pointer-events-none group-hover/track:opacity-100 group-hover/track:pointer-events-auto transition-opacity">
              <button @click.stop="startTrackEdit(row.track.no)" title="Rename"
                      class="w-7 h-7 flex items-center justify-center bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-500/40 transition-all">
                <i class="fas fa-pencil-alt text-[10px]"></i>
              </button>
              <button v-if="mode === 'md'" @click.stop="runAction('play', row.track.no)" title="Play"
                      class="w-7 h-7 flex items-center justify-center bg-slate-900 border border-slate-800 text-slate-400 hover:text-cyan-400 hover:border-cyan-500/40 transition-all">
                <i class="fas fa-play-circle text-[10px]"></i>
              </button>
              <button @click.stop="showMoveTrackModal(row.track.no)" title="Move"
                      class="w-7 h-7 flex items-center justify-center bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-500/40 transition-all cursor-grab">
                <i class="fas fa-arrows-alt text-[10px]"></i>
              </button>
              <button @click.stop="deleteTrackSingle(row.track.no)" title="Delete from disc"
                      class="w-7 h-7 flex items-center justify-center bg-slate-900 border border-slate-800 text-slate-400 hover:text-red-500 hover:border-red-500/40 hover:bg-red-500/10 transition-all">
                <i class="fas fa-trash-alt text-[10px]"></i>
              </button>
            </div>
        </div>
      </template>

      <!-- Empty state -->
      <div v-if="tracks.length === 0 && !showOverlay" class="flex flex-col items-center justify-center py-16 text-slate-600">
        <img src="~@/assets/minidisc-large.png" alt="" class="w-24 h-24 mb-3 object-contain opacity-30">
        <span class="text-[11px]">{{ noDisc ? 'Insert a disc' : 'No tracks on disc' }}</span>
      </div>
    </div>

    <!-- Footer: same height as the file panel's footer; disc usage lives here -->
    <footer class="h-10 shrink-0 px-4 bg-black/60 border-t border-red-500/10 flex items-center gap-4 relative z-20">
      <button v-if="download" @click="downloadTracks" :disabled="isBusy || selected.length === 0"
              class="flex items-center gap-2 text-[9px] leading-none font-black uppercase text-slate-500 hover:text-white transition-colors disabled:opacity-30">
        <i class="fas fa-download text-[9px] leading-none relative -top-px"></i><span class="leading-none">Download</span>
      </button>
      <!-- This recorder can only send tracks back through its service mode, which is off: say where to turn it on -->
      <button v-else-if="downloadOffered" @click="offerServiceModeDownload" :disabled="isBusy"
              title="Downloading from this recorder is in Settings > Experiments"
              class="flex items-center gap-2 text-[9px] leading-none font-black uppercase text-slate-500 hover:text-white transition-colors disabled:opacity-30">
        <i class="fas fa-download text-[9px] leading-none relative -top-px"></i><span class="leading-none">Download</span>
      </button>
      <template v-if="info.device">
        <span class="text-[9px] text-red-800 font-black uppercase tracking-wider whitespace-nowrap">{{ storage.percent === null ? '—' : storage.percent + '% used' }}</span>
        <div class="flex-1 h-1 bg-red-900/30 overflow-hidden">
          <div class="h-full bg-red-500 transition-all duration-1000" :class="{ 'animate-pulse': isBusy }" :style="{ width: (storage.percent || 0) + '%' }"></div>
        </div>
        <span class="text-[9px] text-red-400 font-black whitespace-nowrap">{{ device.state.activity || storage.freeText }}</span>
      </template>
      <span v-else class="flex-1"></span>
    </footer>
  </section>
</template>

<script>
import bus from '@/bus'
import { beginBatch } from '@/device/batch'
import { convertAudio, ensureDirSync } from '@/common'
import { needsServiceModeDownload } from '@/deviceIDs'
import { device, start as startDevice, discLocked } from '@/device'
import { history } from '@/history'
import { parseTime, formatDuration } from '@/tracklist'
import { storageMeter } from '@/discspace'
import { parseTrackTitle } from '@/titles'
import { groupRef, findGroup, groupTracks, renameGroup, ungroup, afterTracksDeleted, afterTrackMoved } from '@/groups'
import TrackListModal from './TrackListModal'
import path from 'path'
const { saveDownload } = require('@/downloads')
const homedir = require('os').homedir()
const Store = require('electron-store')
const store = new Store()
const errorText = error => (error && error.message) || String(error)
// The disc listing with one track renamed (after a rename, instead of re-reading).
// name: as the engine read it back, when it does (netmd-js), else as typed
const renamedTrack = (disc, no, name) => ({
  ...disc,
  tracks: disc.tracks.map(track => track.no === no ? { ...track, name } : track),
  groups: (disc.groups || []).map(group => ({ ...group, tracks: group.tracks.map(track => track.id === no ? { ...track, name } : track) }))
})
export default {
  components: { TrackListModal },
  data () {
    return {
      lsmd: [],
      info: { title: '', device: '' },
      tracks: [],
      groups: [],
      expandedGroups: [],
      // Busy with something the file panel started (a transfer)
      busBusy: false,
      device,
      selected: [],
      lastSelectedTrackNo: undefined,
      renameTrackName: '',
      renameTrackId: 0,
      oldTrackPosition: 0,
      newTrackPosition: 0,
      downloadDir: homedir + path.sep + 'pmd-music' + path.sep,
      downloadFormat: 'FLAC',
      download: false,
      // Settings > MD: read tracks from other Sony/Aiwa recorders through
      // their factory mode (netmd-exploits)
      factoryDownload: false,
      connectedName: '',
      downloadOffered: false,
      useSonicStageNos: true,
      progress: 'Idle',
      mode: 'md',
      directUsb: false,
      mdEngine: 'netmd-js',
      packageError: false,
      isEditingDisc: false,
      menuOpen: false,
      // In-place track renaming: the track being edited (0-based) and its text
      editingTrack: null,
      // Dragging a disc track: its number, and where it would land
      // ({ kind: 'track', no, after } or { kind: 'group', gIdx })
      dragTrack: null,
      dropAt: null,
      // Title of the group new transfers go into (click a group heading), or null
      transferTarget: null,
      // Group name dialog: { tracks } for a new group, { index } to rename one
      groupDraft: null,
      groupNameDraft: '',
      editingName: ''
    }
  },
  directives: {
    // Closes the disc actions menu when clicking anywhere else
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
  computed: {
    // The recorder's state, from the orchestrator (src/renderer/device)
    status () {
      return this.device.state.status
    },
    recorderName () {
      return (this.device.state.recorder && this.device.state.recorder.name) || ''
    },
    showOverlay () {
      return !['ready', 'no-disc', 'working', 'transferring'].includes(this.status)
    },
    noDisc () {
      return this.status === 'no-disc'
    },
    isBusy () {
      return this.busBusy || ['working', 'transferring', 'connecting'].includes(this.status)
    },
    menuItems () {
      const connected = this.info.device !== '' && !this.showOverlay
      const noneSelected = this.selected.length === 0
      return [
        { label: 'Rename disc', icon: 'fa-pencil-alt', action: 'startDiscEdit', disabled: !connected },
        { label: 'Group selected tracks', icon: 'fa-folder-plus', action: 'groupSelected', disabled: !connected || noneSelected || this.isBusy || this.mdEngine === 'linux-minidisc' },
        { label: 'Export track list', icon: 'fa-file-export', action: 'openExport', disabled: !connected || this.tracks.length === 0 },
        { label: 'Import titles', icon: 'fa-file-import', action: 'openImport', disabled: !connected || this.tracks.length === 0 || this.isBusy },
        { label: 'Download selected', icon: 'fa-download', action: 'downloadTracks', disabled: !connected || !this.download || noneSelected || this.isBusy },
        { label: 'Delete selected', icon: 'fa-times', action: 'deleteSelectedTracks', disabled: !connected || noneSelected || this.isBusy, danger: true },
        { label: 'Read the disc again', icon: 'fa-sync-alt', action: 'rescan', disabled: this.isBusy }
      ]
    },
    discSubtitle () {
      if (!this.info.device) return this.mode === 'himd' ? 'Connect a Hi-MD recorder' : 'Connect a NetMD recorder or deck'
      if (this.noDisc) return this.info.device + ' · No disc'
      if (this.selected.length) return this.selected.length + ' selected'
      const count = this.tracks.length + (this.tracks.length === 1 ? ' track' : ' tracks')
      const free = this.storage.freeText
      return [this.info.device, count, free].filter(Boolean).join(' · ')
    },
    // "00:32:17+009" from netmd-js as "32:17 free"; Hi-MD reports bytes ("1.2 GB")
    // Only a disc with real groups gets the grouped view; netmd-js reports an
    // ungrouped disc as one nameless group, which is just the plain list
    // Rows to show: group headings (when the disc has real groups) and tracks.
    // Group rows from netmd-js carry their own track copies; use the main
    // track list so both views share fields (no, name, time, format).
    displayRows () {
      if (!this.hasNamedGroups) return this.tracks.map(track => ({ kind: 'track', key: 't-' + track.no, track }))
      const byNo = new Map(this.tracks.map(track => [track.no, track]))
      const rows = []
      this.groups.forEach((group, gIdx) => {
        rows.push({ kind: 'group', key: 'g-' + gIdx, gIdx, name: group.name, count: group.tracks.length })
        if (!this.isGroupExpanded(gIdx)) return
        for (const t of group.tracks) {
          const track = byNo.get(t.id)
          if (track) rows.push({ kind: 'track', key: 'gt-' + t.id, track })
        }
      })
      return rows
    },
    // Reordering by drag: not mid-operation, and with groups only when the
    // engine can rewrite them
    canDragTracks () {
      return !this.isBusy && this.tracks.length > 1 && (this.canTarget || !this.hasNamedGroups)
    },
    // Picking a transfer target needs an engine that can write groups
    canTarget () {
      return this.mode === 'himd' || this.mdEngine === 'netmd-js'
    },
    hasNamedGroups () {
      return this.groups.some(group => group.name)
    },
    storage () {
      return storageMeter(this.info)
    }
  },
  mounted () {
    this.readConfig()
    bus.$on('netmd-status', (data) => {
      if ('isBusy' in data) {
        this.busBusy = data.isBusy
      }
      if ('deviceName' in data) {
        this.connectedName = data.deviceName || ''
        this.updateDownloadable()
      }
      if ('progress' in data) {
        this.progress = data.progress
      }
    })
    bus.$on('track-action', (data) => {
      this.runAction(data.action, data.trackNo)
    })
    bus.$on('config-update', () => {
      this.readConfig()
    })
    bus.$on('package-error', (data) => {
      this.packageError = data
    })
    // The orchestrator watches USB, the window and the settings itself
    startDevice()
    this.showDisc(device.state.disc)
  },
  watch: {
    // Each new reading of the disc (or a removed disc) replaces the listing.
    // The panel keeps its own copies so it can show an edit straight away.
    'device.state.disc': function (disc) {
      this.showDisc(disc)
    },
    'device.state.recorder': function () {
      if (!this.device.state.disc) this.showDisc(null)
    }
  },
  methods: {
    showDisc: function (disc) {
      const before = this.tracks
      const sameDisc = disc && before.length === disc.tracks.length && this.info.title === disc.info.title
      if (!disc) {
        const online = ['ready', 'no-disc', 'working', 'transferring'].includes(this.status)
        this.info = { title: '', device: online && this.recorderName ? this.recorderName : '', availableTime: '', recordedTime: '' }
        this.tracks = []
        this.groups = []
        this.selected = []
        return
      }
      this.info = { ...disc.info }
      this.tracks = disc.tracks.map(track => ({ ...track }))
      this.groups = (disc.groups || []).map(group => ({ ...group, tracks: group.tracks.map(track => ({ ...track })) }))
      this.expandedGroups = this.groups.map((g, i) => i)
      // Keep the selection while it still means the same tracks
      this.selected = sameDisc ? this.selected.map(s => this.tracks.find(t => t.no === s.no)).filter(Boolean) : []
      // A target group that no longer exists (ungrouped, other disc) is dropped
      if (this.transferTarget && findGroup(this.namedGroups(), this.transferTarget) === -1) this.setTarget(null)
    },
    rescan: function () {
      return device.rescan()
    },
    // Run an operation on the recorder through the orchestrator, write it to
    // History, and show what went wrong if it fails. A recorder that stops
    // responding shows in the panel itself, so that needs no extra message.
    // Returns true when it worked.
    perform: async function (label, work, { log, options } = {}) {
      try {
        const run = () => device.run(label, work, options)
        await (log ? this.logged(log.type, log.details, run) : run())
        return true
      } catch (error) {
        console.error(label + ' failed:', error)
        // Not responding and locked discs have their own explanations
        if (error.name !== 'TimeLimitError' && error.name !== 'LockedError') {
          await this.$bvModal.msgBoxOk(errorText(error), { title: label + ': that didn\'t work', centered: true })
        }
        return false
      }
    },
    // ---- Groups --------------------------------------------------------------
    // The disc's named groups as [{ title, tracks: [0-based] }] (src/renderer/groups.js)
    namedGroups: function () {
      return this.groups.filter(group => group.name).map(group => ({ title: group.name, tracks: group.tracks.map(track => track.id) }))
    },
    // this.groups index (shown rows) to namedGroups index
    namedIndex: function (gIdx) {
      return this.groups.slice(0, gIdx + 1).filter(group => group.name).length - 1
    },
    // The group transfers go into: a groupRef() (src/renderer/groups.js), or null
    setTarget: function (target) {
      this.transferTarget = target
      bus.$emit('netmd-status', { transferTarget: target })
    },
    isTarget: function (gIdx) {
      return !!this.transferTarget && !!this.groups[gIdx].name && findGroup(this.namedGroups(), this.transferTarget) === this.namedIndex(gIdx)
    },
    toggleTarget: function (gIdx) {
      this.setTarget(this.isTarget(gIdx) ? null : groupRef(this.namedGroups(), this.namedIndex(gIdx)))
    },
    // Groups are about to change from `before` to `after`. If that adds or
    // removes one titled like the target, which one it means is unclear: drop it
    checkTarget: function (before, after) {
      const title = this.transferTarget && this.transferTarget.title
      const count = groups => groups.filter(group => group.title === title).length
      if (title && count(before) !== count(after)) this.setTarget(null)
    },
    groupSelected: async function () {
      if (discLocked()) return
      const tracks = this.selected.map(track => track.no)
      const expectedDisc = device.state.disc
      try {
        groupTracks(this.namedGroups(), tracks, 'check') // validate before asking for a name
      } catch (error) {
        await this.$bvModal.msgBoxOk(error.message, { title: 'Can\'t group these tracks', centered: true })
        return
      }
      this.groupDraft = { tracks, expectedDisc }
      this.groupNameDraft = ''
      this.$refs['group-name'].show()
    },
    renameGroupPrompt: function (gIdx) {
      if (discLocked()) return
      this.groupDraft = { index: this.namedIndex(gIdx), expectedDisc: device.state.disc }
      this.groupNameDraft = this.groups[gIdx].name
      this.$refs['group-name'].show()
    },
    confirmGroupName: async function () {
      const draft = this.groupDraft
      const title = this.groupNameDraft.trim()
      if (!draft) return
      const named = this.namedGroups()
      if (draft.index !== undefined) {
        const group = named[draft.index]
        if (!group || !title || title === group.title) return
        const next = renameGroup(named, draft.index, title)
        const wasTarget = findGroup(named, this.transferTarget) === draft.index
        const done = this.applyGroups(next, `Renamed a group to "${title}"`, draft.expectedDisc)
        // Keep it as the transfer target under its new name
        if (wasTarget) this.setTarget(groupRef(next, next.findIndex(g => g.tracks.includes(group.tracks[0]))))
        await done
      } else {
        await this.applyGroups(groupTracks(named, draft.tracks, title), `Grouped ${draft.tracks.length} ${draft.tracks.length === 1 ? 'track' : 'tracks'} as "${title || 'New group'}"`, draft.expectedDisc)
      }
    },
    ungroupGroup: async function (gIdx) {
      if (discLocked()) return
      const name = this.groups[gIdx].name
      await this.applyGroups(ungroup(this.namedGroups(), this.namedIndex(gIdx)), `Ungrouped "${name}"`)
    },
    applyGroups: async function (groups, summary, expectedDisc = device.state.disc) {
      this.checkTarget(this.namedGroups(), groups)
      await this.perform('Updating groups', engine => engine.setGroups(groups), { log: { type: 'groups', details: { summary } }, options: { expectedDisc } })
      this.selected = []
    },
    // Runs a disc action and writes how it went to History
    logged: async function (type, details, work) {
      try {
        const value = await work()
        history().record(type, { ...details, ok: true })
        return value
      } catch (error) {
        history().record(type, { ...details, ok: false, error: errorText(error) })
        throw error
      }
    },
    // "00:03:00+128" from the engine as "3:00"; hours appear past an hour
    displayTime: function (time) {
      return formatDuration(parseTime(time))
    },
    startTrackEdit: function (no) {
      const track = this.tracks.find(t => t.no === no)
      if (!track || this.isBusy || discLocked()) return
      this.editingTrack = no
      this.editingDisc = device.state.disc
      this.editingName = track.name.trim()
      // Make sure a collapsed group shows the track being edited
      this.groups.forEach((group, i) => {
        if (group.tracks.some(t => t.id === no) && !this.expandedGroups.includes(i)) this.expandedGroups.push(i)
      })
      this.$nextTick(() => {
        const input = [].concat(this.$refs.trackEdit || [])[0]
        if (input) { input.focus(); input.select() }
      })
    },
    cancelTrackEdit: function () {
      this.editingTrack = null
    },
    // Saves the edit, then moves to the next (1) or previous (-1) track, or
    // stops (0). The new name shows straight away and the orchestrator updates
    // its listing from the rename rather than re-reading the disc, so naming a
    // whole disc is just type, Enter, type, Enter.
    commitTrackEdit: function (step, fromTrack) {
      if (this.editingTrack === null) return
      // A blur from an input that's already been replaced (Enter/Tab moved on)
      if (fromTrack !== undefined && fromTrack !== this.editingTrack) return
      const no = this.editingTrack
      const track = this.tracks.find(t => t.no === no)
      const title = this.editingName.trim()
      this.editingTrack = null
      if (track && title !== track.name.trim()) {
        const name = title || ' '
        track.name = name
        for (const group of this.groups) {
          const grouped = group.tracks.find(t => t.id === no)
          if (grouped) grouped.name = name
        }
        this.perform('Renaming track ' + (no + 1), engine => engine.renameTrack(no, title), {
          log: { type: 'rename', details: { track: no + 1, title } },
          options: { expectedDisc: this.editingDisc, patch: (disc, stored) => renamedTrack(disc, no, stored || name) }
        })
      }
      const next = no + step
      if (step && this.tracks.some(t => t.no === next)) this.startTrackEdit(next)
    },
    openExport: function () {
      this.$refs.tracklist.open('export')
    },
    openImport: function () {
      if (discLocked()) return
      this.importDisc = device.state.disc
      this.$refs.tracklist.open('import')
    },
    getFileTitles: function () {
      let titles = []
      bus.$emit('request-file-titles', list => { titles = list })
      return titles
    },
    // Track list import: errors go back to the import dialog
    applyTitles: async function ({ renames, discTitle }) {
      await device.run('Applying titles', async engine => {
        for (const rename of renames) {
          await engine.renameTrack(rename.no, rename.title)
        }
        if (discTitle) await engine.renameDisc(discTitle)
      }, { expectedDisc: this.importDisc })
    },
    closeMenu: function () {
      this.menuOpen = false
    },
    runMenu: function (item) {
      this.menuOpen = false
      if (!item.disabled) this[item.action]()
    },
    startDiscEdit: function () {
      if (this.info.device === '' || this.noDisc || discLocked()) return
      this.isEditingDisc = true
      this.$nextTick(() => {
        const input = this.$el.querySelector('input.bg-black')
        if (input) input.focus()
      })
    },
    finishDiscEdit: function () {
      if (!this.isEditingDisc) return
      this.isEditingDisc = false
      this.renameDisc()
    },
    // The disc title is edited in place (info.title); the disc is then re-read,
    // which also puts the old title back if the rename failed
    renameDisc: function () {
      const title = this.info.title
      if (device.state.disc && title === device.state.disc.info.title) return
      return this.perform('Renaming the disc', engine => engine.renameDisc(title), { log: { type: 'rename-disc', details: { title } } })
    },
    toggleGroup: function (gIdx) {
      const idx = this.expandedGroups.indexOf(gIdx)
      if (idx >= 0) {
        this.expandedGroups.splice(idx, 1)
      } else {
        this.expandedGroups.push(gIdx)
      }
    },
    isGroupExpanded: function (gIdx) {
      return this.expandedGroups.includes(gIdx)
    },
    toggleTrackSelect: function (trackNo, event) {
      const track = this.tracks.find(t => t.no === trackNo)
      if (!track) return

      if (event.shiftKey && this.lastSelectedTrackNo !== undefined) {
        const start = Math.min(this.lastSelectedTrackNo, trackNo)
        const end = Math.max(this.lastSelectedTrackNo, trackNo)
        this.selected = this.tracks.filter(t => t.no >= start && t.no <= end)
      } else if (event.ctrlKey || event.metaKey) {
        const idx = this.selected.findIndex(t => t.no === trackNo)
        if (idx >= 0) {
          this.selected.splice(idx, 1)
        } else {
          this.selected.push(track)
        }
      } else {
        this.selected = [track]
      }
      this.lastSelectedTrackNo = trackNo
    },
    isTrackSelected: function (trackNo) {
      return this.selected.some(t => t.no === trackNo)
    },
    confirmAction: function (message, okTitle) {
      return this.$bvModal.msgBoxConfirm(message, {
        title: 'Are you sure?',
        okTitle,
        okVariant: 'danger',
        cancelTitle: 'Cancel',
        centered: true
      })
    },
    eraseDisc: async function () {
      if (discLocked()) return
      // The disc being asked about: another may be put in before the answer
      const expectedDisc = device.state.disc
      const count = this.tracks.length
      if (!(await this.confirmAction(`Erase all ${count} ${count === 1 ? 'track' : 'tracks'} and the title from "${this.info.title || 'this disc'}"? This cannot be undone.`, 'Erase disc'))) return
      await this.perform('Erasing the disc', engine => engine.eraseDisc(), { log: { type: 'erase', details: { count } }, options: { expectedDisc } })
    },
    deleteSelectedTracks: async function () {
      if (discLocked()) return
      const count = this.selected.length
      if (count === 0) return
      const expectedDisc = device.state.disc
      const nos = this.selected.map(track => track.no)
      if (!(await this.confirmAction(`Delete ${count} selected ${count === 1 ? 'track' : 'tracks'} from the disc? This cannot be undone.`, 'Delete'))) return
      const numbers = [...nos].sort((a, b) => a - b).map(no => no + 1).join(', ')
      await this.deleteTracksKeepingGroups(nos, count === 1 ? 'Deleting track ' + numbers : `Deleting ${count} tracks`, { count, tracks: numbers }, expectedDisc)
    },
    deleteTrackSingle: async function (trackNo) {
      if (discLocked()) return
      const expectedDisc = device.state.disc
      const track = this.tracks.find(t => t.no === trackNo)
      const name = track && track.name.trim() ? `"${track.name.trim()}"` : 'this track'
      if (!(await this.confirmAction(`Delete track ${trackNo + 1}, ${name}, from the disc? This cannot be undone.`, 'Delete'))) return
      await this.deleteTracksKeepingGroups([trackNo], 'Deleting track ' + (trackNo + 1), { count: 1, tracks: String(trackNo + 1) }, expectedDisc)
    },
    // Delete tracks highest-first (each delete moves later tracks up), then
    // rewrite the groups to match: they're stored as track ranges that don't
    // move by themselves, so later groups would point at the wrong tracks
    deleteTracksKeepingGroups: async function (nos, label, details, expectedDisc) {
      const groupsBefore = this.namedGroups()
      const groupsAfter = afterTracksDeleted(groupsBefore, nos)
      const deleted = await this.perform(label, async engine => {
        for (const no of [...nos].sort((a, b) => b - a)) {
          await engine.deleteTrack(no, no)
        }
        if (groupsBefore.length && engine.setGroups) await engine.setGroups(groupsAfter)
      }, { log: { type: 'delete', details }, options: { expectedDisc } })
      if (deleted) this.checkTarget(groupsBefore, groupsAfter)
      this.selected = []
    },
    // Delete a group and its tracks from the disc (Ungroup keeps the tracks)
    deleteGroupWithTracks: async function (gIdx) {
      if (discLocked()) return
      const group = this.groups[gIdx]
      if (!group) return
      const expectedDisc = device.state.disc
      const nos = group.tracks.map(track => track.id)
      const count = nos.length
      if (!(await this.confirmAction(`Delete the group "${group.name}" and its ${count} ${count === 1 ? 'track' : 'tracks'} from the disc? This cannot be undone.`, 'Delete'))) return
      await this.deleteTracksKeepingGroups(nos, `Deleting "${group.name}"`, { count, group: group.name, tracks: nos.map(no => no + 1).join(', ') }, expectedDisc)
    },
    showRenameModal: function (trackNo, title) {
      if (discLocked()) return
      this.renameTrackName = title
      this.renameTrackId = trackNo
      this.renameTrackDisc = device.state.disc
      this.$refs['rename-track'].show()
    },
    renameTrack: function () {
      const no = parseInt(this.renameTrackId, 10)
      const title = this.renameTrackName
      return this.perform('Renaming track ' + (no + 1), engine => engine.renameTrack(no, title), {
        log: { type: 'rename', details: { track: no + 1, title } },
        options: { expectedDisc: this.renameTrackDisc, patch: (disc, stored) => renamedTrack(disc, no, stored || title.trim() || ' ') }
      })
    },
    showRenameDiscModal: function () {
      if (discLocked()) return
      this.$refs['rename-disc'].show()
    },
    showMoveTrackModal: function (trackNo) {
      if (discLocked()) return
      this.oldTrackPosition = trackNo
      this.moveDisc = device.state.disc
      this.$refs['move-track'].show()
    },
    moveTrack: function () {
      const from = this.oldTrackPosition
      const to = Math.max(0, Math.min(this.tracks.length - 1, this.newTrackPosition - 1))
      return this.moveWithGroups(from, to, undefined, this.moveDisc)
    },
    // Move a track and keep the groups right: they're stored as track ranges
    // that don't follow a move (src/renderer/groups.js afterTrackMoved).
    // join: the group the track should end up in (namedGroups index; null for
    // none), or undefined to join whichever group it lands inside of.
    moveWithGroups: async function (from, to, join, expectedDisc = device.state.disc) {
      const groups = this.namedGroups()
      let next
      try {
        next = afterTrackMoved(groups, this.tracks.length, from, to, join)
      } catch (error) {
        await this.$bvModal.msgBoxOk(error.message, { title: 'Can\'t move it there', centered: true })
        return
      }
      const changedGroups = JSON.stringify(next) !== JSON.stringify(groups)
      if (from === to && !changedGroups) return
      const moved = await this.perform('Moving track ' + (from + 1), async engine => {
        if (from !== to) await engine.moveTrack(from, to)
        if (changedGroups && engine.setGroups) await engine.setGroups(next)
      }, { log: { type: 'move', details: { from: from + 1, to: to + 1 } }, options: { expectedDisc } })
      if (moved) this.checkTarget(groups, next)
      this.selected = []
    },
    // ---- Drag to reorder ----------------------------------------------------
    trackDragStart: function (no, event) {
      if (discLocked()) { event.preventDefault(); return }
      this.dragTrack = no
      this.dragDisc = device.state.disc
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-pmd-disc-track', String(no))
    },
    trackDragEnd: function () {
      this.dragTrack = null
      this.dropAt = null
    },
    trackDragOver: function (no, event) {
      if (this.dragTrack === null) return
      event.preventDefault()
      const rect = event.currentTarget.getBoundingClientRect()
      this.dropAt = { kind: 'track', no, after: event.clientY > rect.top + rect.height / 2 }
    },
    groupDragOver: function (row, event) {
      if (this.dragTrack === null || !row.name) return
      event.preventDefault()
      this.dropAt = { kind: 'group', gIdx: row.gIdx }
    },
    trackDrop: function (event) {
      event.preventDefault()
      const from = this.dragTrack
      const at = this.dropAt
      this.trackDragEnd()
      if (from === null || !at) return
      let insertAt
      let join
      const groupOf = no => {
        const index = this.namedGroups().findIndex(group => group.tracks.includes(no))
        return index === -1 ? null : index
      }
      if (at.kind === 'group') {
        // The end of the group
        const group = this.groups[at.gIdx]
        insertAt = Math.max(...group.tracks.map(t => t.id)) + 1
        join = this.namedIndex(at.gIdx)
      } else {
        insertAt = at.no + (at.after ? 1 : 0)
        join = groupOf(at.no)
      }
      const to = from < insertAt ? insertAt - 1 : insertAt
      this.moveWithGroups(from, to, join, this.dragDisc)
    },
    // Playback buttons. A failure here is logged, not shown in a dialog
    runAction: function (action, trackNo = 0) {
      return device.run(action, engine => engine.runAction(action, trackNo), { kind: 'control', guard: false, reread: false })
        .catch(error => console.warn('Playback ' + action + ' failed:', errorText(error)))
    },
    IsJsonString: function (str) {
      try {
        JSON.parse(str)
      } catch (e) {
        return false
      }
      return true
    },
    downloadTracks: async function () {
      if (this.selected.length < 1) return
      const batch = beginBatch()
      if (!batch) return
      this.expectedDisc = device.state.disc
      bus.$emit('netmd-status', { isBusy: true })
      const selectedTracks = JSON.parse(JSON.stringify(this.selected))
      // Disc and track titles are labels, not filesystem paths.
      // eslint-disable-next-line no-control-regex
      const safeName = name => String(name || 'Untitled').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^[. ]+|[. ]+$/g, '') || 'Untitled'
      const downloadPath = this.info.title && this.info.title !== '<Untitled>'
        ? path.join(this.downloadDir, safeName(this.info.title))
        : this.downloadDir
      let lastSaved = null
      try {
        ensureDirSync(downloadPath)
        for (const track of selectedTracks) {
          if (batch.stopped) break
          const trackno = track.no + 1
          bus.$emit('netmd-status', { progress: 'Downloading track ' + trackno })
          const historyTitle = track.name.trim() || 'Track ' + trackno
          try {
            const prefix = this.useSonicStageNos ? String(trackno).padStart(3, '0') + '-' : ''
            const format = this.downloadFormat
            lastSaved = await saveDownload(downloadPath, prefix + safeName(track.name), format,
              stage => this.fetchTrack(stage, trackno, track.format),
              (raw, output) => convertAudio(raw, output, format, this.downloadTags(track)))
            history().record('download', { title: historyTitle, ok: true })
          } catch (error) {
            history().record('download', { title: historyTitle, ok: false, error: errorText(error) })
            throw error
          }
        }
        // Show where they went, with the last file selected (Finder/Explorer)
        if (!batch.stopped && lastSaved && store.get('openAfterDownload', true) !== false) {
          try { require('electron').shell.showItemInFolder(lastSaved) } catch (error) { console.warn('Could not open the download folder:', error.message) }
        }
      } catch (error) {
        console.error('Download failed:', error)
        bus.$emit('netmd-status', { progress: 'Download failed', error: error.message || String(error) })
      } finally {
        batch.finish()
        bus.$emit('netmd-status', { progress: 'Idle', isBusy: false })
      }
    },
    // Tags for a downloaded track: title and artist split back out of the disc
    // title with the user's title format, album from its group (or the disc),
    // album artist shared by most of that album's tracks
    downloadTags: function (track) {
      const format = store.get('titleFormat', '%title% - %artist%')
      const group = this.groups.find(g => g.name && g.tracks.some(t => t.id === track.no))
      const albumTracks = group ? this.tracks.filter(t => group.tracks.some(g => g.id === t.no)) : this.tracks
      const artists = albumTracks.map(t => parseTrackTitle(format, t.name).artist).filter(Boolean)
      const counts = {}
      artists.forEach(a => { counts[a] = (counts[a] || 0) + 1 })
      const [top] = Object.entries(counts).sort((a, b) => b[1] - a[1])
      const albumArtist = top && top[1] > albumTracks.length / 2 ? top[0] : (artists.length ? 'Various Artists' : '')
      const parsed = parseTrackTitle(format, track.name)
      return {
        title: parsed.title,
        artist: parsed.artist || (albumArtist !== 'Various Artists' ? albumArtist : ''),
        album: (group ? group.name : this.info.title || '').trim(),
        albumArtist,
        track: albumTracks.findIndex(t => t.no === track.no) + 1,
        tracks: albumTracks.length
      }
    },
    fetchTrack: async function (downloadPath, trackNo, trackFormat) {
      const extensions = {
        AT3: '.at3',
        ATRAC3: '.at3',
        'AT3+': '.oma',
        'Hi-SP': '.oma',
        'Hi-LP': '.oma',
        ATRAC3PLUS: '.oma',
        LP2: '.at3',
        LP4: '.at3',
        LPCM: '.pcm',
        PCM: '.pcm',
        MP3: '.mp3',
        SP: '.aea'
      }
      const extension = extensions[trackFormat] || '.aea'
      const downloadFile = path.join(downloadPath, 'recording' + extension)
      const resolvedFile = await device.run('Downloading track ' + trackNo, (engine, tick) => engine.recvTrack(trackNo, downloadFile, (progressPercent) => {
        tick()
        bus.$emit('netmd-status', { progress: 'Downloading track ' + trackNo, progressPercent })
      }, { factoryMode: this.factoryDownload }), { kind: 'download', expectedDisc: this.expectedDisc })
      return resolvedFile || downloadFile
    },
    showHelp: function () {
      bus.$emit('show-troubleshooter')
    },
    // Downloading works on the MZ-RH1/M200 and Hi-MD, and on other Sony/Aiwa
    // portables when factory-mode downloads are switched on
    updateDownloadable: function () {
      const name = this.connectedName
      this.download = /MZ-RH1|MZ-M200/i.test(name) || this.mode === 'himd' ||
        (this.factoryDownload && this.mode === 'md' && this.mdEngine === 'netmd-js' && /^(Sony|Aiwa)/i.test(name))
      this.downloadOffered = !this.download && this.mode === 'md' && this.mdEngine === 'netmd-js' && needsServiceModeDownload(name)
    },
    offerServiceModeDownload: function () {
      bus.$emit('show-settings', { tab: 'Experiments', notice: { kind: 'download', recorder: this.connectedName } })
    },
    useMountedDrive () {
      bus.$emit('use-mounted-drive')
    },
    readConfig: function () {
      this.directUsb = store.get('himdAccessMode', 'filesystem') === 'direct'
      this.factoryDownload = store.get('factoryDownload', false) === true
      this.$nextTick(() => this.updateDownloadable())
      if (store.has('downloadDir')) {
        this.downloadDir = store.get('downloadDir')
      }
      if (store.has('downloadFormat')) {
        this.downloadFormat = store.get('downloadFormat')
        console.log('this.downloadFormat ' + this.downloadFormat)
      }
      if (store.has('useSonicStageNos')) {
        this.useSonicStageNos = store.get('useSonicStageNos')
      }
      if (store.has('mode')) {
        this.mode = store.get('mode')
      }
      if (store.has('mdEngine')) {
        this.mdEngine = store.get('mdEngine')
      }
    }
  }
}
</script>
