<template>
  <b-modal ref="modal" size="lg" centered hide-header hide-footer body-class="!p-0" content-class="cyber-ui settings-shell" @shown="load">
    <div class="flex flex-col h-[600px] max-h-[85vh] text-slate-200 font-mono bg-[#060a14]">
      <header class="px-8 pt-6 pb-4 border-b border-cyan-500/10 flex items-end justify-between gap-4">
        <div>
          <p class="m-0 text-[10px] font-black tracking-[0.35em] text-cyan-500 uppercase">History</p>
          <p class="m-0 mt-1 text-[11px] text-slate-500">Devices, discs and transfers on this computer, newest first.</p>
        </div>
        <label class="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer shrink-0">
          <input type="checkbox" v-model="problemsOnly" class="accent-cyan-400"> Problems only
        </label>
      </header>

      <div class="flex-1 overflow-auto custom-scrollbar px-8 py-5">
        <div v-if="!visibleSessions.length" class="h-full flex flex-col items-center justify-center text-slate-600 text-[11px]">
          <i class="fas fa-history text-2xl mb-3"></i>
          {{ problemsOnly ? 'No problems recorded.' : 'Nothing yet. Connect a device to start.' }}
        </div>

        <section v-for="session in visibleSessions" :key="session.start + session.device" class="mb-6">
          <div class="flex items-baseline gap-3 pb-2 mb-2 border-b border-slate-800">
            <h3 class="m-0 text-[12px] font-bold text-white truncate">{{ session.device || 'No device' }}</h3>
            <span v-if="session.disc" class="text-[11px] text-slate-400 truncate">{{ session.disc }}</span>
            <span class="ml-auto text-[10px] text-slate-500 whitespace-nowrap tabular-nums">{{ when(session.start) }}</span>
            <span v-if="session.errors" class="text-[9px] font-black uppercase tracking-wider text-red-400 whitespace-nowrap">{{ session.errors }} {{ session.errors === 1 ? 'problem' : 'problems' }}</span>
            <button @click="copy(session)" title="Copy this session, e.g. for a bug report"
                    class="text-[10px] text-slate-500 hover:text-cyan-300 transition-colors"><i class="fas fa-copy"></i></button>
          </div>
          <div v-for="(entry, i) in session.entries" :key="i" v-show="!problemsOnly || isProblem(entry)"
               class="flex gap-3 py-1 text-[11px] leading-snug">
            <span class="w-12 shrink-0 text-slate-600 tabular-nums">{{ clock(entry.t) }}</span>
            <i class="fas w-3 text-center mt-[3px] text-[9px]" :class="icon(entry)"></i>
            <span class="flex-1 min-w-0 break-words" :class="isProblem(entry) ? 'text-red-300' : 'text-slate-300'">{{ describe(entry) }}</span>
          </div>
        </section>
      </div>

      <footer class="px-8 py-4 border-t border-cyan-500/10 flex items-center justify-between bg-black/40">
        <div class="flex gap-2">
          <button @click="reveal" class="settings-btn"><i class="fas fa-folder-open mr-2"></i>Show file</button>
          <button @click="clearAll" :disabled="!sessions.length" class="settings-btn disabled:opacity-30 disabled:cursor-not-allowed">Clear</button>
        </div>
        <div class="flex items-center gap-3">
          <span class="text-[10px] text-slate-500">{{ status }}</span>
          <button @click="$refs.modal.hide()" class="settings-btn settings-btn-primary px-8">Done</button>
        </div>
      </footer>
    </div>
  </b-modal>
</template>

<script>
import { history, groupSessions, describe, sessionText } from '@/history'
const { clipboard, shell } = require('@electron/remote')

const ICONS = {
  connect: 'fa-plug text-cyan-500',
  disconnect: 'fa-plug text-slate-600',
  transfer: 'fa-arrow-right text-cyan-500',
  download: 'fa-download text-cyan-500',
  delete: 'fa-times text-slate-500',
  erase: 'fa-trash-alt text-slate-500',
  titles: 'fa-file-import text-slate-500',
  export: 'fa-file-export text-slate-500',
  groups: 'fa-folder text-slate-500',
  stopped: 'fa-stop text-slate-500',
  mode: 'fa-exchange-alt text-cyan-500'
}

export default {
  data () {
    return { entries: [], problemsOnly: false, status: '', unsubscribe: null }
  },
  computed: {
    sessions () {
      return groupSessions(this.entries)
    },
    visibleSessions () {
      return this.problemsOnly ? this.sessions.filter(session => session.errors) : this.sessions
    }
  },
  mounted () {
    // Keep the list live while the panel is open (e.g. during a transfer)
    this.unsubscribe = history().subscribe(() => { if (this.$refs.modal && this.$refs.modal.isVisible) this.load() })
  },
  beforeDestroy () {
    if (this.unsubscribe) this.unsubscribe()
  },
  methods: {
    describe,
    open () {
      this.status = ''
      this.$refs.modal.show()
    },
    load () {
      this.entries = history().read()
    },
    isProblem (entry) {
      return entry.type === 'error' || entry.ok === false
    },
    icon (entry) {
      if (this.isProblem(entry)) return 'fa-exclamation-triangle text-red-400'
      return ICONS[entry.type] || 'fa-pencil-alt text-slate-500'
    },
    when (iso) {
      const date = new Date(iso)
      return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) +
        ' ' + this.clock(iso)
    },
    clock (iso) {
      return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    },
    copy (session) {
      clipboard.writeText(sessionText(session))
      this.status = 'Copied'
    },
    reveal () {
      shell.showItemInFolder(history().filePath)
    },
    async clearAll () {
      const ok = await this.$bvModal.msgBoxConfirm('Clear all history on this computer?', {
        title: 'Are you sure?', okTitle: 'Clear', okVariant: 'danger', cancelTitle: 'Cancel', centered: true
      })
      if (!ok) return
      history().clear()
      this.load()
    }
  }
}
</script>
