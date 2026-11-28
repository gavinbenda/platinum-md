import Vue from 'vue'

const bus = new Vue()
// Development only: reachable from the debugger for checking event-driven
// features (e.g. WLED) without a recorder
if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') window.__pmdBus = bus

export default bus
