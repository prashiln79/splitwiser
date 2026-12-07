import { GENERATED_SITE_ENV } from './generated-blog-summaries';

export interface SiteConfig {
  appName: string;
  shortName: string;
  tagline: string;
  heroHeadline: string;
  packageId: string;
  playStoreUrl: string;
  githubRepoUrl: string;
  githubIssuesUrl: string;
  contactEmail: string;
  developerName: string;
  location: string;
  origin: string;
  baseHref: string;
  siteUrl: string;
  defaultOgImage: string;
  twitterCard: 'summary_large_image';
}

export const SITE_CONFIG: SiteConfig = {
  appName: 'Tapit – Split Expenses',
  shortName: 'Tapit',
  tagline: 'Free group & personal expense tracker for Android with offline sync and zero ads.',
  heroHeadline: 'Split expenses. Not friendships.',
  packageId: 'com.prashiln79.splitwiser',
  playStoreUrl: 'https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser',
  githubRepoUrl: 'https://github.com/prashiln79/splitwiser',
  githubIssuesUrl: 'https://github.com/prashiln79/splitwiser/issues',
  contactEmail: 'prashiln79@gmail.com',
  developerName: 'Prashil Wadkar',
  location: 'Goa, India',
  origin: GENERATED_SITE_ENV.origin,
  baseHref: GENERATED_SITE_ENV.baseHref,
  siteUrl: GENERATED_SITE_ENV.siteUrl,
  defaultOgImage: 'images/tapit-feature-banner.jpg',
  twitterCard: 'summary_large_image',
};

export function buildAbsoluteUrl(routePath: string): string {
  const cleanOrigin = SITE_CONFIG.origin.replace(/\/+$/, '');
  const cleanBase = SITE_CONFIG.baseHref === '/' ? '' : `/${SITE_CONFIG.baseHref.replace(/^\/+|\/+$/g, '')}`;
  const cleanRoute = routePath === '/' ? '' : `/${routePath.replace(/^\/+|\/+$/g, '')}`;
  const joined = `${cleanOrigin}${cleanBase}${cleanRoute}`;
  return routePath === '/' ? `${joined}/` : joined;
}

export function buildAssetUrl(assetPath: string): string {
  const cleanBaseUrl = buildAbsoluteUrl('/');
  const normalizedBase = cleanBaseUrl.endsWith('/') ? cleanBaseUrl : `${cleanBaseUrl}/`;
  return `${normalizedBase}${assetPath.replace(/^\/+/, '')}`;
}
