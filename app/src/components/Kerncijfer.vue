<script setup lang="ts">
defineProps<{ label: string; waarde: string; toelichting?: string }>()
</script>

<template>
  <div class="kerncijfer">
    <div class="label">{{ label }}</div>
    <div class="waarde">{{ waarde }}</div>
    <div v-if="toelichting" class="toelichting">{{ toelichting }}</div>
  </div>
</template>

<style scoped>
.kerncijfer { background: var(--surface); border: 1px solid var(--border); border-radius: var(--hoek); padding: 14px 16px; min-width: 0; }
.label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); }
.waarde { font-size: 26px; font-weight: 700; line-height: 1.2; margin-top: 2px; }
.toelichting { font-size: 12.5px; color: var(--text-muted); margin-top: 2px; }
</style>
