<template>
  <!-- Shown when something would change a disc whose record-protect tab is set (bus 'disc-locked') -->
  <b-modal ref="modal" size="lg" centered hide-header hide-footer body-class="!p-0" content-class="cyber-ui settings-shell">
    <div class="text-slate-200 font-mono bg-[#060a14] px-8 py-6">
      <p class="m-0 text-[10px] font-black tracking-[0.35em] text-amber-400 uppercase"><i class="fas fa-lock mr-2"></i>This disc is locked</p>
      <p class="m-0 mt-3 text-[12px] text-slate-300 leading-relaxed">
        Its record-protect tab is set, so the recorder won't change it{{ action ? ` (${action.toLowerCase()})` : '' }}.
        Take the disc out and turn it to the back (the side without the label). On the thin edge by the corner there's a small tab: slide it across so the hole is covered, then put the disc back in.
      </p>

      <div class="flex items-center justify-center gap-5 my-6">
        <figure v-for="side in sides" :key="side.label" class="m-0 flex flex-col items-center">
          <svg viewBox="0 0 200 140" class="w-56 h-auto" role="img" :aria-label="side.label">
            <defs>
              <clipPath :id="'zoom-' + side.key"><circle cx="150" cy="100" r="34" /></clipPath>
            </defs>
            <text x="8" y="12" class="fill-slate-400 font-mono" font-size="9">Back of the disc</text>
            <!-- The back of the disc (the side without the label), drawn flat at
                 its real 68 x 72 mm from photos and tilted into view. A thin
                 edge below. -->
            <polygon points="68,72 146,44 146,47.5 68,75.5" class="fill-slate-700 stroke-slate-500" stroke-width="1" />
            <polygon points="14,50 68,72 68,75.5 14,53.5" class="fill-slate-700 stroke-slate-500" stroke-width="1" />
            <g transform="matrix(1.147 -0.412 0.75 0.306 14 50)">
              <rect x="0" y="0" width="68" height="72" rx="2.5" class="fill-slate-800 stroke-slate-500" stroke-width="1.2" vector-effect="non-scaling-stroke" />
              <!-- The disc showing through, and its metal hub -->
              <circle cx="35" cy="37" r="30" class="fill-slate-700/50" />
              <circle cx="35" cy="37" r="8" class="fill-slate-700 stroke-slate-500" stroke-width="0.8" vector-effect="non-scaling-stroke" />
              <circle cx="35" cy="37" r="5.5" class="fill-slate-400/80" />
              <circle cx="35" cy="37" r="1.2" class="fill-slate-800" />
              <!-- Metal shutter, in from the left-hand edge -->
              <rect x="0" y="18" width="27" height="27" rx="1" class="fill-slate-400/80 stroke-slate-300/60" stroke-width="0.8" vector-effect="non-scaling-stroke" />
              <!-- Moulded logo top left, grip ridges along the bottom -->
              <rect x="6" y="6" width="11" height="10" rx="1" class="fill-none stroke-slate-600" stroke-width="0.8" vector-effect="non-scaling-stroke" />
              <path d="M24 67 v3 M27 67 v3 M30 67 v3 M33 67 v3 M36 67 v3 M39 67 v3 M42 67 v3" class="stroke-slate-600" stroke-width="0.8" vector-effect="non-scaling-stroke" />
              <!-- The record-protect hole, by the near right-hand corner -->
              <rect x="58" y="61" width="5" height="5" rx="0.6" :class="side.open ? 'fill-black' : 'fill-slate-500'" />
            </g>
            <!-- The tab, in the front edge by the right-hand corner -->
            <polygon points="132,49.4 137,47.6 137,50.6 132,52.4" :class="side.open ? 'fill-black' : 'fill-slate-400'" />
            <path d="M134.5 51 L134.5 68 L122 68" fill="none" class="stroke-slate-500" stroke-width="0.8" />
            <!-- Close-up of that corner -->
            <g :clip-path="'url(#zoom-' + side.key + ')'">
              <rect x="110" y="60" width="90" height="80" class="fill-[#060a14]" />
              <polygon points="110,82 176,82 192,70 192,60 110,60" class="fill-slate-800" />
              <rect x="110" y="82" width="66" height="14" class="fill-slate-700 stroke-slate-500" stroke-width="1" />
              <polygon points="176,82 192,70 192,84 176,96" class="fill-slate-700 stroke-slate-500" stroke-width="1" />
              <!-- The hole: open (locked) or covered by the tab (can record) -->
              <rect x="150" y="84.5" width="14" height="9" :class="side.open ? 'fill-black stroke-amber-400' : 'fill-slate-400 stroke-cyan-400'" stroke-width="1.2" />
              <line v-if="!side.open" x1="154" y1="86" x2="154" y2="92" class="stroke-slate-600" stroke-width="1" />
              <!-- Which way the tab slides -->
              <path v-if="side.open" d="M166 112 h-20 m6 -4 l-6 4 l6 4" fill="none" class="stroke-amber-400" stroke-width="2" />
              <path v-else d="M140 112 h20 m-6 -4 l6 4 l-6 4" fill="none" class="stroke-cyan-400" stroke-width="2" />
            </g>
            <circle cx="150" cy="100" r="34" fill="none" :class="side.open ? 'stroke-amber-400' : 'stroke-cyan-400'" stroke-width="1.5" />
          </svg>
          <figcaption class="mt-2 text-[10px] font-black tracking-wider uppercase" :class="side.open ? 'text-amber-400' : 'text-cyan-400'">
            <i class="fas mr-1" :class="side.open ? 'fa-lock' : 'fa-lock-open'"></i>{{ side.label }}
          </figcaption>
          <p class="m-0 mt-0.5 text-[10px] text-slate-500">{{ side.hint }}</p>
        </figure>
      </div>

      <div class="flex justify-end">
        <button @click="$refs.modal.hide()" class="settings-btn settings-btn-primary px-8">OK</button>
      </div>
    </div>
  </b-modal>
</template>

<script>
import bus from '@/bus'

export default {
  name: 'disc-locked-modal',
  data () {
    return {
      action: '',
      sides: [
        { key: 'locked', label: 'Locked', hint: 'hole open', open: true },
        { key: 'unlocked', label: 'Can record', hint: 'hole covered', open: false }
      ]
    }
  },
  mounted () {
    bus.$on('disc-locked', this.show)
  },
  beforeDestroy () {
    bus.$off('disc-locked', this.show)
  },
  methods: {
    // action: what was being attempted ("Renaming track 3"), if known
    show ({ action = '' } = {}) {
      this.action = action
      this.$refs.modal.show()
    }
  }
}
</script>
