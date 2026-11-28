<template>
  <b-modal ref="modal" size="lg" centered hide-header hide-footer body-class="!p-0" content-class="cyber-ui settings-shell" @hidden="reset">
    <div class="flex flex-col max-h-[85vh] text-slate-200 font-mono bg-[#060a14]">
      <header class="px-8 pt-6 pb-4 border-b border-cyan-500/10">
        <p class="m-0 text-[10px] font-black tracking-[0.35em] text-cyan-500 uppercase">{{ view === 'export' ? 'Export track list' : 'Import titles' }}</p>
        <p class="m-0 mt-1 text-[11px] text-slate-500">{{ discLabel }} · {{ tracks.length }} {{ tracks.length === 1 ? 'track' : 'tracks' }}</p>
      </header>

      <!-- Export -->
      <div v-if="view === 'export'" class="flex-1 overflow-auto custom-scrollbar px-8 py-6">
        <div class="grid grid-cols-4 gap-2 mb-4">
          <button v-for="(exporter, key) in exporters" :key="key" @click="format = key"
                  class="px-3 py-2.5 text-[10px] font-black tracking-wider uppercase border transition-colors"
                  :class="format === key ? 'border-cyan-400 bg-cyan-400/10 text-white' : 'border-slate-700 text-slate-400 hover:text-white hover:border-slate-500'">
            {{ exporter.label }}
          </button>
        </div>
        <p class="settings-note mt-0 mb-3">{{ formatHints[format] }}</p>
        <pre class="m-0 p-4 bg-black/50 border border-slate-800 text-[11px] leading-relaxed text-slate-300 max-h-[300px] overflow-auto custom-scrollbar whitespace-pre-wrap">{{ exportPreview }}</pre>
      </div>

      <!-- Import: pick a source -->
      <div v-else-if="!plan" class="flex-1 overflow-auto custom-scrollbar px-8 py-6">
        <p class="settings-note mt-0 mb-4">Titles are matched to the disc by position: the first title goes on track 1, and so on. Only titles change; audio is not touched. You'll see every change before anything is written.</p>
        <div class="grid grid-cols-2 gap-3">
          <button @click="importFromFile" class="settings-btn justify-center py-4"><i class="fas fa-file-import mr-2"></i>From a file…</button>
          <button @click="importFromFiles" :disabled="!fileTitles.length" class="settings-btn justify-center py-4 disabled:opacity-30 disabled:cursor-not-allowed"
                  :title="fileTitles.length ? '' : 'Open a folder in the left panel first'">
            <i class="fas fa-folder-open mr-2"></i>From the left panel ({{ fileTitles.length }})
          </button>
        </div>
        <p class="settings-note">Files can be a CUE sheet, plain text (one title per line), CSV with a Title column, or JSON exported from here. The left panel uses the selected files, or every file if none are selected, with your title format from Settings.</p>
        <textarea v-model="pasted" rows="5" placeholder="…or paste a track list here" class="settings-input mt-4 font-mono resize-y"></textarea>
        <button @click="importFromPaste" :disabled="!pasted.trim()" class="settings-btn mt-2 disabled:opacity-30 disabled:cursor-not-allowed">Use pasted list</button>
        <p v-if="error" class="settings-callout settings-callout-danger mt-4 mb-0">{{ error }}</p>
      </div>

      <!-- Import: preview -->
      <div v-else class="flex-1 overflow-auto custom-scrollbar px-8 py-6">
        <p class="settings-note mt-0 mb-3">
          From {{ source }}: {{ changedCount }} of {{ tracks.length }} titles will change.
          <span v-if="imported.tracks.length !== tracks.length" class="text-amber-400">The list has {{ imported.tracks.length }} {{ imported.tracks.length === 1 ? 'title' : 'titles' }}, the disc has {{ tracks.length }} tracks.</span>
        </p>
        <label v-if="hasPerformers" class="flex items-center gap-2 text-[11px] text-slate-400 mb-2 cursor-pointer">
          <input type="checkbox" v-model="includePerformer" class="accent-cyan-400"> Add the artist: "Artist - Title"
        </label>
        <label v-if="imported.title" class="flex items-center gap-2 text-[11px] text-slate-400 mb-3 cursor-pointer">
          <input type="checkbox" v-model="setDiscTitle" class="accent-cyan-400"> Set the disc title to "{{ imported.title }}"
        </label>
        <div class="border border-slate-800 max-h-[320px] overflow-auto custom-scrollbar">
          <div v-for="row in plan" :key="row.no" class="flex items-baseline gap-3 px-3 py-1.5 border-b border-slate-800/60 text-[11px]">
            <span class="w-6 text-right text-slate-600 tabular-nums">{{ row.no + 1 }}</span>
            <span class="flex-1 truncate" :class="row.changed ? 'text-slate-500 line-through' : 'text-slate-300'">{{ row.current || 'Untitled' }}</span>
            <i class="fas fa-arrow-right text-[9px]" :class="row.changed ? 'text-cyan-500' : 'text-transparent'"></i>
            <span class="flex-1 truncate" :title="row.next" :class="row.changed ? 'text-white' : 'text-slate-600'">{{ row.changed ? row.next : 'unchanged' }}</span>
          </div>
        </div>
        <p v-if="error" class="settings-callout settings-callout-danger mt-4 mb-0">{{ error }}</p>
      </div>

      <footer class="px-8 py-4 border-t border-cyan-500/10 flex items-center justify-between bg-black/40">
        <span class="text-[10px] text-slate-500">{{ status }}</span>
        <div class="flex gap-2">
          <button @click="close" class="settings-btn">{{ view === 'import' && plan ? 'Cancel' : 'Close' }}</button>
          <template v-if="view === 'export'">
            <button @click="copyExport" class="settings-btn"><i class="fas fa-copy mr-2"></i>Copy</button>
            <button @click="saveExport" class="settings-btn settings-btn-primary"><i class="fas fa-save mr-2"></i>Save…</button>
          </template>
          <template v-else-if="plan">
            <button @click="plan = null" :disabled="applying" class="settings-btn">Back</button>
            <button @click="apply" :disabled="applying || (changedCount === 0 && !(setDiscTitle && imported.title))" class="settings-btn settings-btn-primary disabled:opacity-30 disabled:cursor-not-allowed">
              {{ applying ? 'Writing…' : 'Apply to disc' }}
            </button>
          </template>
        </div>
      </footer>
    </div>
  </b-modal>
</template>

<script>
import path from 'path'
import { buildListing, exportListing, EXPORTERS, parseListing, planTitles } from '@/tracklist'
import { history } from '@/history'
const fs = require('fs')
const { dialog, clipboard } = require('@electron/remote')

export default {
  props: {
    info: { type: Object, required: true },
    tracks: { type: Array, required: true },
    groups: { type: Array, default: () => [] },
    defaultDir: { type: String, default: '' },
    // ({ renames: [{ no, title }], discTitle }) => Promise
    applyTitles: { type: Function, required: true },
    // () => [title, ...] from the file panel
    getFileTitles: { type: Function, default: () => [] }
  },
  data () {
    return {
      view: 'export',
      format: 'cue',
      exporters: EXPORTERS,
      formatHints: {
        cue: 'Standard CUE sheet with each track\'s start time. Its FILE line is a placeholder, since a disc has no single audio file.',
        txt: 'Numbered list with durations, good for pasting into a post or printing a label.',
        csv: 'Spreadsheet-friendly: number, title, duration, format and group.',
        json: 'Everything, including groups. Reads back in with Import titles.'
      },
      status: '',
      error: '',
      pasted: '',
      fileTitles: [],
      imported: null,
      source: '',
      includePerformer: false,
      setDiscTitle: false,
      applying: false
    }
  },
  computed: {
    discLabel () {
      return (this.info.title || '').trim() || 'Untitled disc'
    },
    listing () {
      return buildListing({ info: this.info, tracks: this.tracks, groups: this.groups })
    },
    exportPreview () {
      return exportListing(this.listing, this.format)
    },
    plan: {
      get () {
        return this.imported ? planTitles(this.tracks, this.imported, { includePerformer: this.includePerformer }) : null
      },
      set (value) {
        if (!value) this.imported = null
      }
    },
    changedCount () {
      return this.plan ? this.plan.filter(row => row.changed).length : 0
    },
    hasPerformers () {
      return Boolean(this.imported && this.imported.tracks.some(track => track.performer))
    }
  },
  methods: {
    open (view) {
      this.reset()
      this.view = view
      if (view === 'import') this.fileTitles = this.getFileTitles() || []
      this.$refs.modal.show()
    },
    close () {
      this.$refs.modal.hide()
    },
    reset () {
      this.status = ''
      this.error = ''
      this.pasted = ''
      this.imported = null
      this.includePerformer = false
      this.setDiscTitle = false
      this.applying = false
    },
    safeName (name) {
      // eslint-disable-next-line no-control-regex
      return String(name || 'Untitled disc').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Untitled disc'
    },
    copyExport () {
      clipboard.writeText(this.exportPreview)
      this.status = 'Copied to the clipboard'
    },
    async saveExport () {
      const exporter = EXPORTERS[this.format]
      const result = await dialog.showSaveDialog({
        defaultPath: path.join(this.defaultDir || '', this.safeName(this.info.title) + '.' + exporter.extension),
        filters: [{ name: exporter.label, extensions: [exporter.extension] }]
      })
      if (result.canceled || !result.filePath) return
      try {
        fs.writeFileSync(result.filePath, this.exportPreview)
        history().record('export', { format: exporter.label, file: result.filePath })
        this.status = 'Saved ' + path.basename(result.filePath)
      } catch (error) {
        this.status = 'Could not save: ' + error.message
      }
    },
    useImport (parsed, source) {
      this.error = ''
      if (!parsed.tracks.length || !parsed.tracks.some(track => track.title)) {
        this.error = 'No titles found in ' + source + '.'
        return
      }
      this.imported = parsed
      this.source = source
      this.setDiscTitle = Boolean(parsed.title) && parsed.title !== (this.info.title || '').trim()
    },
    async importFromFile () {
      const result = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'Track lists', extensions: ['cue', 'txt', 'csv', 'json'] }, { name: 'All files', extensions: ['*'] }]
      })
      if (result.canceled || !result.filePaths.length) return
      const file = result.filePaths[0]
      try {
        this.useImport(parseListing(fs.readFileSync(file, 'utf8'), file), path.basename(file))
      } catch (error) {
        this.error = 'Could not read ' + path.basename(file) + ': ' + error.message
      }
    },
    importFromFiles () {
      this.useImport({ title: '', tracks: this.fileTitles.map((title, i) => ({ number: i + 1, title })) }, 'the left panel')
    },
    importFromPaste () {
      try {
        this.useImport(parseListing(this.pasted, ''), 'the pasted list')
      } catch (error) {
        this.error = 'Could not read the pasted list: ' + error.message
      }
    },
    async apply () {
      this.applying = true
      this.error = ''
      const renames = this.plan.filter(row => row.changed).map(row => ({ no: row.no, title: row.next }))
      const discTitle = this.setDiscTitle ? this.imported.title : null
      try {
        await this.applyTitles({ renames, discTitle })
        history().record('titles', { count: renames.length, source: this.source, ok: true })
        this.close()
      } catch (error) {
        history().record('titles', { count: renames.length, source: this.source, ok: false, error: error.message || String(error) })
        this.error = 'Stopped part way: ' + (error.message || String(error)) + '. Titles already written stay on the disc.'
      } finally {
        this.applying = false
      }
    }
  }
}
</script>
