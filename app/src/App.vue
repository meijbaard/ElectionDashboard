<script setup lang="ts">
import { BarChart3, Moon, Sun } from '@lucide/vue'
import { RouterLink, RouterView } from 'vue-router'
import { useThema } from './stores/thema.ts'

const thema = useThema()
</script>

<template>
  <a class="skip-link" href="#inhoud">Naar de inhoud</a>
  <header class="kop geen-druk">
    <div class="kop-binnen">
      <RouterLink to="/" class="merk">
        <BarChart3 :size="18" aria-hidden="true" />
        <span>Verkiezingsdashboard</span>
      </RouterLink>
      <div id="kop-midden" class="kop-midden"></div>
      <RouterLink to="/over" class="knop kaal">Over de cijfers</RouterLink>
      <button
        class="knop kaal" type="button" @click="thema.wissel()"
        :aria-label="thema.thema === 'dark' ? 'Licht thema' : 'Donker thema'"
        :title="thema.thema === 'dark' ? 'Licht thema' : 'Donker thema'"
      >
        <Sun v-if="thema.thema === 'dark'" :size="16" aria-hidden="true" />
        <Moon v-else :size="16" aria-hidden="true" />
      </button>
    </div>
  </header>
  <main id="inhoud" tabindex="-1">
    <RouterView />
  </main>
  <footer class="voet">
    <div class="voet-binnen">
      Uitslagen: Kiesraad (CC0). Grenzen en kerncijfers: CBS. Kaart: PDOK.
      <RouterLink to="/over">Bronnen en uitleg</RouterLink>
    </div>
  </footer>
</template>

<style scoped>
.kop { position: sticky; top: 0; z-index: 1100; background: var(--surface); border-bottom: 1px solid var(--border); }
.kop-binnen { max-width: var(--breedte); margin: 0 auto; padding: 8px 20px; display: flex; align-items: center; gap: 10px; }
.merk { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; text-decoration: none; white-space: nowrap; }
.kop-midden { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; }
.knop.kaal { border-color: transparent; background: transparent; white-space: nowrap; }
.knop.kaal:hover { background: var(--hover); }
.knop.kaal.router-link-active { background: var(--kies); }
main:focus { outline: none; }
.voet { border-top: 1px solid var(--border); color: var(--text-muted); font-size: 12.5px; }
.voet-binnen { max-width: var(--breedte); margin: 0 auto; padding: 16px 20px 28px; }
@media (max-width: 640px) { .merk span { display: none; } }
</style>
