// Het register van pagina's: één plek voor adres, naam, icoon en toegang.
// Menu en router lezen allebei hieruit.
//
// 'toegang' zegt wie de pagina mag zien. Alles wat een uitslag is, ook per
// kandidaat, is openbaar; 'partij' is het campagnedeel, voor wie is ingelogd.
// De schil verbergt alleen wat je niet mag zien; of je de data krijgt
// beslissen nginx en de api.

import type { Component } from 'vue'
import { ChartColumn, Landmark, LineChart, Map as Kaart, Target, UserCheck, Users, Layers } from '@lucide/vue'

export interface Pagina {
  id: string
  /** Het stuk adres na /<gemeente>/ (openbaar) of na /<gemeente>/partij/<partij>/ (campagnedeel); leeg voor de eerste pagina. */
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
  { id: 'voorkeur', pad: 'voorkeur', naam: 'Voorkeurstemmen', icoon: UserCheck, toegang: 'openbaar', component: () => import('../pages/Voorkeurstemmen.vue') },
  { id: 'wijken', pad: 'wijken', naam: 'Wijkprofiel', icoon: Users, toegang: 'openbaar', component: () => import('../pages/Wijken.vue') },
  { id: 'kansen', pad: 'kansen', naam: 'Kansenkaart', icoon: Target, toegang: 'partij', component: () => import('../pages/Kansenkaart.vue') },
  { id: 'duiding', pad: 'duiding', naam: 'Wijkduiding', icoon: Layers, toegang: 'partij', component: () => import('../pages/Wijkduiding.vue') },
]

/** Het adres van een pagina binnen een gemeente. */
export function routepad(pagina: Pagina): string {
  return pagina.toegang === 'partij' ? `partij/:partij([a-z0-9-]+)/${pagina.pad}` : pagina.pad
}
