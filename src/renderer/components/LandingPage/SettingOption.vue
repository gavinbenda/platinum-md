<template>
  <label class="settings-option" :class="{
    selected: checked, disabled, toggle: type === 'checkbox',
    highlighted: highlight && !checked, 'device-choice': name === 'mode'
  }">
    <input :type="type" class="sr-only" :name="name" :value="value" :checked="checked" :disabled="disabled" @change="onChange">
    <span class="option-control" aria-hidden="true"><i v-if="checked" class="fas fa-check"></i></span>
    <span class="option-copy">
      <mode-logo v-if="name === 'mode'" :mode="value"></mode-logo>
      <strong v-else>{{ label }}</strong>
      <small v-if="hint">{{ hint }}</small>
    </span>
    <span v-if="tag" class="option-tag" :class="tagClass">{{ tag }}</span>
  </label>
</template>

<script>
import ModeLogo from './ModeLogo'

export default {
  name: 'setting-option',
  components: { ModeLogo },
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
