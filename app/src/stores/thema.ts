import { defineStore } from 'pinia'
import { ref } from 'vue'

export type Thema = 'dark' | 'light'

function huidig(): Thema {
  const gezet = document.documentElement.dataset.theme
  if (gezet === 'dark' || gezet === 'light') return gezet
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export const useThema = defineStore('thema', () => {
  const thema = ref<Thema>(huidig())
  /** Telt op bij elke wissel; grafieken lezen hun kleuren dan opnieuw uit de tokens. */
  const versie = ref(0)

  function wissel() {
    thema.value = thema.value === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = thema.value
    try { localStorage.setItem('thema', thema.value) } catch { /* privémodus: dan onthouden we het niet */ }
    versie.value += 1
  }

  return { thema, versie, wissel }
})

/** Leest een ontwerptoken (--surface, --serie-1, ...) uit de pagina. */
export function token(naam: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(naam).trim()
}
