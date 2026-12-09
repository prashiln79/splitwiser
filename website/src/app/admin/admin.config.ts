export interface FirebaseWebConfig {
  readonly apiKey: string;
  readonly authDomain: string;
  readonly projectId: string;
  readonly storageBucket: string;
  readonly messagingSenderId: string;
  readonly appId: string;
  readonly measurementId?: string;
}

export interface ActivityThresholdsConfig {
  activeMaxDays: number;
  recentInactiveMaxDays: number;
  inactiveMaxDays: number;
  deletionCandidateDays: number;
  recentlyCreatedGraceDays: number;
}

export type AdminBackendMode = 'backend' | 'direct_firestore';

export const ADMIN_FIREBASE_WEB_CONFIG: FirebaseWebConfig = {
  apiKey: 'AIzaSyCbi9w0M2U4jtO6tkf78SHvXrgvL4TbyqI',
  authDomain: 'money-manager-b394e.firebaseapp.com',
  projectId: 'money-manager-b394e',
  storageBucket: 'money-manager-b394e.firebasestorage.app',
  messagingSenderId: '844099376199',
  appId: '1:844099376199:web:d778d53279e65258b48d62',
  measurementId: 'G-G75KP504VD',
};

/**
 * Built-in owner/admin emails authorized after Firebase Auth verification
 * (matching Goa-SolarTrack's allowlist pattern when operating on Spark Direct Firestore mode,
 * while Cloud Functions mode additionally requires server-side `admin: true` claims).
 */
export const ADMIN_ALLOWED_EMAILS: readonly string[] = [
  'prashiln79@gmail.com',
];

export const DEFAULT_ADMIN_API_BASE_URL =
  'https://us-central1-money-manager-b394e.cloudfunctions.net/adminApi';

export const ADMIN_API_URL_STORAGE_KEY = 'splitwiser_admin_api_url_v1';
export const ADMIN_THRESHOLDS_STORAGE_KEY = 'splitwiser_admin_thresholds_v1';

export const DEFAULT_ACTIVITY_THRESHOLDS: ActivityThresholdsConfig = {
  activeMaxDays: 29,
  recentInactiveMaxDays: 89,
  inactiveMaxDays: 179,
  deletionCandidateDays: 90,
  recentlyCreatedGraceDays: 14,
};
