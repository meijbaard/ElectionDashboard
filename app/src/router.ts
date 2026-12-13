import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { PAGINAS, routepad } from './lib/paginas.ts'

// Gemeenten staan in het adres als pad (/baarn/kaart), niet als subdomein:
// 342 subdomeinen schalen niet, en een passkey hoort bij één domein.
const routes: RouteRecordRaw[] = [
  { path: '/', name: 'start', component: () => import('./pages/Start.vue') },
  { path: '/over', name: 'over', component: () => import('./pages/Over.vue') },
  // Vóór /:gemeente: 'login' en 'account' zijn geen gemeenten.
  { path: '/login', name: 'login', component: () => import('./pages/Inloggen.vue') },
  { path: '/account', name: 'account', component: () => import('./pages/Account.vue') },
  {
    path: '/:gemeente([a-z0-9-]+)',
    component: () => import('./pages/GemeenteSchil.vue'),
    // Alleen de gemeente: de partij uit het adres is van de pagina eronder.
    props: (route) => ({ gemeente: route.params.gemeente }),
    children: PAGINAS.map((pagina) => ({ path: routepad(pagina), name: pagina.id, component: pagina.component, props: pagina.toegang === 'partij' })),
  },
  { path: '/:rest(.*)*', name: 'niet-gevonden', component: () => import('./pages/NietGevonden.vue') },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: (naar, van, bewaard) => bewaard ?? (naar.path === van.path ? undefined : { top: 0 }),
})
