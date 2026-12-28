import { createRouter, createWebHashHistory } from 'vue-router'
import { useAppStore } from './store'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: () => import('./views/LoginView.vue') },
    { path: '/e/:code', redirect: (to) => ({ path: '/', query: { e: String(to.params.code) } }) },
    // Enlace por perfil: /#/q/<quizId> abre el login con ese quiz ya seleccionado
    { path: '/q/:quizId', component: () => import('./views/LoginView.vue') },
    // Enlace de candidato (un solo intento): /#/i/<token>
    { path: '/i/:token', component: () => import('./views/InviteView.vue') },
    {
      path: '/exam',
      component: () => import('./views/ExamView.vue'),
      meta: { requiresAttempt: true },
    },
    { path: '/admin/login', component: () => import('./views/AdminLoginView.vue') },
    {
      path: '/admin',
      component: () => import('./views/AdminListView.vue'),
      meta: { requiresAdmin: true },
    },
    {
      path: '/admin/quiz/:id',
      component: () => import('./views/AdminQuizView.vue'),
      meta: { requiresAdmin: true },
    },
    {
      path: '/admin/results',
      component: () => import('./views/AdminResultsView.vue'),
      meta: { requiresAdmin: true },
    },
    {
      path: '/admin/users',
      component: () => import('./views/AdminUsersView.vue'),
      meta: { requiresAdmin: true, requiresEditor: true },
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach((to) => {
  const store = useAppStore()
  if (to.meta.requiresAttempt && !store.attempt) return '/'
  if (to.meta.requiresAdmin && !store.isAdmin) return '/admin/login'
  if (to.meta.requiresEditor && !store.canEdit) return '/admin'
})

export default router
