import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { PAGINAS } from './lib/paginas.ts'

// Gemeenten staan in het adres als pad (/baarn/kaart), niet als subdomein:
// 342 subdomeinen schalen niet, en een passkey hoort bij één domein.
const routes: RouteRecordRaw[] = [
  { path: '/', name: 'start', component: () => import('./pages/Start.vue') },
  { path: '/over', name: 'over', component: () => import('./pages/Over.vue') },
  {
    path: '/:gemeente([a-z0-9-]+)',
    component: () => import('./pages/GemeenteSchil.vue'),
    props: true,
    children: PAGINAS.map((pagina) => ({ path: pagina.pad, name: pagina.id, component: pagina.component })),
  },
  { path: '/:rest(.*)*', name: 'niet-gevonden', component: () => import('./pages/NietGevonden.vue') },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: (naar, van, bewaard) => bewaard ?? (naar.path === van.path ? undefined : { top: 0 }),
})
