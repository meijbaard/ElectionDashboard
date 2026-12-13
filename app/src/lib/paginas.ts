// Het register van pagina's: één plek voor adres, naam, icoon en toegang.
// Menu, router en (straks) de poort lezen allemaal hieruit.
//
// 'toegang' zegt wie de pagina mag zien. De schil verbergt alleen wat je niet
// mag zien; of je de data krijgt beslissen nginx en de api.

import type { Component } from 'vue'
import { ChartColumn, Landmark, LineChart, Map as Kaart, Users } from '@lucide/vue'

export interface Pagina {
  id: string
  /** Het stuk adres na /<gemeente>/ ; leeg voor de eerste pagina. */
  pad: string
  naam: string
  icoon: Component
  toegang: 'openbaar' | 'partij'
  component: () => Promise<unknown>
}

export const PAGINAS: Pagina[] = [
  { id: 'uitslag', pad: '', naam: 'Uitslag', icoon: ChartColumn, toegang: 'openbaar', component: () => import('../pages/Uitslag.vue') },
  { id: 'kaart', pad: 'kaart', naam: 'Kaart', icoon: Kaart, toegang: 'openbaar', component: () => import('../pages/KaartPagina.vue') },
  { id: 'jaren', pad: 'jaren', naam: 'Door de jaren', icoon: LineChart, toegang: 'openbaar', component: () => import('../pages/Jaren.vue') },
  { id: 'zetels', pad: 'zetels', naam: 'Zetels', icoon: Landmark, toegang: 'openbaar', component: () => import('../pages/Zetels.vue') },
  { id: 'wijken', pad: 'wijken', naam: 'Wijkprofiel', icoon: Users, toegang: 'openbaar', component: () => import('../pages/Wijken.vue') },
]
