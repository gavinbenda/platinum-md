<template>
  <!-- One selectable row in the settings window: a radio or checkbox with a label and optional hint -->
  <label class="flex items-start gap-3 px-3 py-2.5 mb-1.5 border cursor-pointer transition-colors select-none"
         :class="[
           checked ? 'border-cyan-500/50 bg-cyan-500/[0.07]'
             : highlight ? 'border-red-500 bg-red-500/[0.06] shadow-[0_0_12px_rgba(239,68,68,0.25)]'
               : 'border-slate-800 bg-slate-900/40 hover:border-slate-600',
           disabled ? 'opacity-40 cursor-not-allowed' : ''
         ]">
    <input :type="type" class="sr-only" :name="name" :value="value" :checked="checked" :disabled="disabled" @change="onChange">
    <span class="mt-0.5 w-3.5 h-3.5 shrink-0 flex items-center justify-center border"
          :class="[type === 'radio' ? 'rounded-full' : '', checked ? 'border-cyan-400 bg-cyan-400' : 'border-slate-500']">
      <i v-if="checked && type === 'checkbox'" class="fas fa-check text-[8px] text-black"></i>
      <span v-else-if="checked" class="w-1.5 h-1.5 rounded-full bg-black"></span>
    </span>
    <span class="flex flex-col min-w-0">
      <span class="text-[12px] font-bold" :class="checked ? 'text-white' : 'text-slate-300'">
        {{ label }}
        <span v-if="tag" class="ml-1.5 px-1 py-px text-[8px] font-black tracking-wider uppercase border" :class="tagClass">{{ tag }}</span>
      </span>
      <span v-if="hint" class="text-[11px] text-slate-500 leading-snug mt-0.5">{{ hint }}</span>
    </span>
  </label>
</template>

<script>
export default {
  name: 'setting-option',
  // v-model binds the selected value (radio) or the boolean (checkbox)
  model: { prop: 'model', event: 'change' },
  props: {
    model: { type: [String, Boolean, Number], default: null },
    value: { type: [String, Boolean, Number], default: true },
    type: { type: String, default: 'radio' },
    name: { type: String, default: '' },
    label: { type: String, required: true },
    hint: { type: String, default: '' },
    tag: { type: String, default: '' },
    tagVariant: { type: String, default: 'info' },
    disabled: { type: Boolean, default: false },
    // Draws the eye to an option the user was sent here to change (until it's on)
    highlight: { type: Boolean, default: false }
  },
  computed: {
    checked () {
      return this.type === 'checkbox' ? this.model === true : this.model === this.value
    },
    tagClass () {
      return {
        info: 'text-cyan-400 border-cyan-500/40',
        warn: 'text-amber-400 border-amber-500/40',
        danger: 'text-red-400 border-red-500/40'
      }[this.tagVariant]
    }
  },
  methods: {
    onChange (event) {
      this.$emit('change', this.type === 'checkbox' ? event.target.checked : this.value)
    }
  }
}
</script>
