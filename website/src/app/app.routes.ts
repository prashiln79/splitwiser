import { Routes } from '@angular/router';
import { HomePageComponent } from './pages/home-page.component';

export const routes: Routes = [
  { path: '', component: HomePageComponent },
  {
    path: 'about',
    loadComponent: () => import('./pages/about-page.component').then((m) => m.AboutPageComponent),
  },
  {
    path: 'features',
    loadComponent: () => import('./pages/features-page.component').then((m) => m.FeaturesPageComponent),
  },
  {
    path: 'blog',
    loadComponent: () => import('./pages/blog-list-page.component').then((m) => m.BlogListPageComponent),
  },
  {
    path: 'blog/:slug',
    loadComponent: () => import('./pages/blog-detail-page.component').then((m) => m.BlogDetailPageComponent),
  },
  {
    path: 'privacy-policy',
    loadComponent: () => import('./pages/privacy-policy-page.component').then((m) => m.PrivacyPolicyPageComponent),
  },
  {
    path: 'contact',
    loadComponent: () => import('./pages/contact-page.component').then((m) => m.ContactPageComponent),
  },
  {
    path: 'delete-account',
    loadComponent: () => import('./pages/delete-account-page.component').then((m) => m.DeleteAccountPageComponent),
  },
  {
    path: 'download',
    loadComponent: () => import('./pages/download-page.component').then((m) => m.DownloadPageComponent),
  },
  {
    path: 'admin',
    data: { adminSection: 'dashboard' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/users',
    data: { adminSection: 'users' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/active',
    data: { adminSection: 'active' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/inactive',
    data: { adminSection: 'inactive' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/guests',
    data: { adminSection: 'guests' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/user',
    data: { adminSection: 'user-detail' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/users/:uid',
    data: { adminSection: 'user-detail' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/deletion-review',
    data: { adminSection: 'deletion-review' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/audit-logs',
    data: { adminSection: 'audit-logs' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: 'admin/settings',
    data: { adminSection: 'settings' },
    loadComponent: () => import('./pages/admin-page.component').then((m) => m.AdminPageComponent),
  },
  {
    path: '404',
    loadComponent: () => import('./pages/not-found-page.component').then((m) => m.NotFoundPageComponent),
  },
  {
    path: '**',
    loadComponent: () => import('./pages/not-found-page.component').then((m) => m.NotFoundPageComponent),
  },
];
