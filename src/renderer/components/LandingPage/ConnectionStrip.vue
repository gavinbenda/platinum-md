<template>
  <span role="status" class="connection-strip" :class="phase" :title="label">
    <span class="sr-only">{{ label }}</span>
    <svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke-linecap="round">
      <path :d="bend" stroke="#393c45" stroke-width="5.5"/>
      <path :d="bend" stroke="#090b10" stroke-width="4.5"/>
      <g class="strip-light">
        <path :d="bend" stroke="var(--edge)" stroke-width="3.2"/>
        <path :d="bend" stroke="var(--light)" stroke-width="2.2"/>
        <path :d="bend" stroke="var(--core)" stroke-width=".8"/>
      </g>
      <path v-if="phase === 'connecting' || celebrate" class="strip-sweep" :d="bend"
            pathLength="100" stroke-width="2.4" stroke-dasharray="24 116"
            @animationend="celebrate = false"/>
      <path v-else-if="phase === 'online' || phase === 'offline'" :key="phase"
            class="strip-scan" :d="bend" pathLength="100" stroke="var(--core)"
            stroke-width="2.4" stroke-dasharray="18 122"/>
    </svg>
  </span>
</template>

<script>
export default {
  name: 'connection-strip',
  props: {
    status: { type: String, required: true },
    busy: Boolean,
    corner: { type: String, required: true }
  },
  data () {
    return { celebrate: false }
  },
  computed: {
    bend () {
      if (this.corner === 'round') return 'M5 35.5 H22 A13.5 13.5 0 0 0 35.5 22 V5'
      if (this.corner === 'small') return 'M5 35.5 H32 A3.5 3.5 0 0 0 35.5 32 V5'
      return 'M5 35.5 H33.5 Q35.5 35.5 35.5 33.5 V5'
    },
    phase () {
      if (this.status === 'connecting') return 'connecting'
      if (this.busy || ['working', 'transferring'].includes(this.status)) return 'working'
      return ['ready', 'no-disc'].includes(this.status) ? 'online' : 'offline'
    },
    label () {
      if (this.phase === 'connecting') return 'Connecting'
      if (this.phase === 'working') return this.status === 'transferring' ? 'Transferring' : 'Busy'
      if (this.phase === 'offline') return 'Disconnected'
      return this.status === 'no-disc' ? 'Connected without a disc' : 'Connected'
    }
  },
  watch: {
    phase (next, previous) {
      // Only greet a new connection, never the end of a routine edit or poll.
      this.celebrate = previous === 'connecting' && next === 'online' &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    }
  }
}
</script>

<style scoped>
.connection-strip {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 40px;
  height: 40px;
  clip-path: polygon(0 100%, 0 78%, 55% 78%, 78% 55%, 78% 0, 100% 0, 100% 100%);
  --edge: #9b0a13;
  --light: #ff3930;
  --core: #ffd6b4;
}
svg { display: block; width: 100%; height: 100%; }
.online { --edge: #006343; --light: #26f477; --core: #caffdd; }
.connecting, .working { --edge: #993000; --light: #ffa32b; --core: #fff3bf; }
.strip-sweep, .strip-scan { display: none; }
@media (prefers-reduced-motion: no-preference) {
  .strip-scan { display: block; animation: strip-scan 4s linear infinite; }
  .working .strip-light { animation: strip-activity 1.6s step-end infinite; }
  .connecting .strip-light { opacity: .52; }
  .strip-sweep { display: block; stroke: #fff3bf; }
  .connecting .strip-sweep { animation: strip-travel 1.45s linear infinite; }
  .online .strip-sweep { animation: strip-travel .85s linear, strip-colour .85s linear; }
}
/* Rest off the path for 3.2 seconds, then scan once in 800 ms. */
@keyframes strip-scan {
  0%, 80% { stroke-dashoffset: 22; opacity: 0; }
  84% { opacity: .8; }
  96% { opacity: .8; }
  100% { stroke-dashoffset: -104; opacity: 0; }
}
/* Simulate drive activity in uneven bursts. Keep amber visible between hits. */
@keyframes strip-activity {
  0%, 7%, 23%, 39%, 47%, 70%, 86%, 100% { opacity: 1; }
  17%, 63%, 92% { opacity: .78; }
  4%, 12%, 20%, 31%, 44%, 51%, 66%, 78%, 89%, 95% { opacity: .32; }
}
@keyframes strip-travel {
  from { stroke-dashoffset: 26; }
  to { stroke-dashoffset: -104; }
}
@keyframes strip-colour {
  0% { stroke: #ff69c0; }
  33% { stroke: #9c81ff; }
  66% { stroke: #46dfff; }
  100% { stroke: #72ff98; }
}
</style>
