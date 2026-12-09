import { RenderMode, ServerRoute } from '@angular/ssr';
import { BLOG_POSTS } from './data/generated-blogs';

export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Prerender },
  { path: 'about', renderMode: RenderMode.Prerender },
  { path: 'features', renderMode: RenderMode.Prerender },
  { path: 'blog', renderMode: RenderMode.Prerender },
  {
    path: 'blog/:slug',
    renderMode: RenderMode.Prerender,
    async getPrerenderParams() {
      return BLOG_POSTS.map((post) => ({ slug: post.slug }));
    },
  },
  { path: 'privacy-policy', renderMode: RenderMode.Prerender },
  { path: 'contact', renderMode: RenderMode.Prerender },
  { path: 'delete-account', renderMode: RenderMode.Prerender },
  { path: 'download', renderMode: RenderMode.Prerender },
  { path: 'admin', renderMode: RenderMode.Prerender },
  { path: 'admin/users', renderMode: RenderMode.Prerender },
  { path: 'admin/active', renderMode: RenderMode.Prerender },
  { path: 'admin/inactive', renderMode: RenderMode.Prerender },
  { path: 'admin/guests', renderMode: RenderMode.Prerender },
  { path: 'admin/user', renderMode: RenderMode.Prerender },
  { path: 'admin/deletion-review', renderMode: RenderMode.Prerender },
  { path: 'admin/audit-logs', renderMode: RenderMode.Prerender },
  { path: 'admin/settings', renderMode: RenderMode.Prerender },
  { path: '404', renderMode: RenderMode.Prerender },
  { path: '**', renderMode: RenderMode.Client },
];
