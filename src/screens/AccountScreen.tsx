import React, { useState, useEffect, useMemo } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  Platform,
  Modal,
  Switch,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import {
  Mail,
  Bell,
  Lock,
  Palette,
  QrCode,
  CircleQuestionMark,
  MessageSquare,
  Search,
  Camera,
  Check,
  ChevronRight,
  LogOut,
  X,
  Sparkles,
  Shield,
  Smartphone,
  Share2,
  Vibrate,
  VibrateOff,
  Globe,
  Coins,
  FileSpreadsheet,
  Trash2,
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { SUPPORTED_LOCALES, LOCALE_NATIVE_NAMES, LOCALE_DISPLAY_NAMES } from '../i18n';
import { MemberAvatar } from '../components/common/MemberAvatar';
import { compressAvatarPhoto } from '../utils/imageCompressor';
import { resolveProfilePicture } from '../utils/profilePhotoHelper';
import { ConfirmationDialog } from '../components/common/ConfirmationDialog';
import { TypedConfirmDialog } from '../components/common/TypedConfirmDialog';
import { signInWithNativeGoogle } from '../services/useGoogleAuth';
import { QrCodeModal } from '../components/common/QrCodeModal';
import { ProfilePhotoModal } from '../components/common/ProfilePhotoModal';
import { useAppTheme, ThemeColors } from '../theme';
import { useNotifications } from '../context/NotificationContext';
import { useSecurity } from '../context/SecurityContext';
import { SecuritySettingsModal } from '../components/security/SecuritySettingsModal';
import { CurrencySelectorModal } from '../components/groupSettings/CurrencySelectorModal';
import { getCurrencySymbol, getCurrencyName } from '../utils/currency';
import { submitSupportTicket } from '../services/support';
import { hapticsService } from '../services/hapticsService';
import { shareService } from '../services/shareService';
import { generateAllUserDataCsv } from '../services/exportService';
import { getAllUserExpensesLocal } from '../repositories/expenseRepository';

export const AccountScreen = ({ navigation }: any) => {
  const { user, signOut, deleteAccount, updateProfile } = useAuth();
  const { isSecurityEnabled, isBiometricsEnabled, biometricType } = useSecurity();
  const { colors, isDark, themeMode, setThemeMode } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const switchTrackColor = useMemo(
    () => ({ false: isDark ? '#4B5563' : '#D1D5DB', true: '#A7F3D0' }),
    [isDark]
  );
  const getSwitchThumbColor = (val: boolean) =>
    val ? '#059669' : (isDark ? '#9CA3AF' : '#F4F3F4');
  const { currentLocale, isSystemLanguage, changeLanguage } = useI18n();
  const { unreadCount, preferences, updatePreferences, markAllAsRead } = useNotifications();
  const { t } = useTranslation(['settings', 'common', 'auth']);
  const insets = useSafeAreaInsets();

  const [confirmSignOutVisible, setConfirmSignOutVisible] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [confirmDeleteVisible, setConfirmDeleteVisible] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [reauthPasswordVisible, setReauthPasswordVisible] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');

  // Scan / QR Code Modal
  const [qrModalVisible, setQrModalVisible] = useState(false);
  const [profilePhotoModalVisible, setProfilePhotoModalVisible] = useState(false);
  const [languageModalVisible, setLanguageModalVisible] = useState(false);

  // Preferences Modals
  const [currencyModalVisible, setCurrencyModalVisible] = useState(false);
  const [emailSettingsVisible, setEmailSettingsVisible] = useState(false);
  const [notificationSettingsVisible, setNotificationSettingsVisible] = useState(false);
  const [securitySettingsVisible, setSecuritySettingsVisible] = useState(false);
  const [appearanceVisible, setAppearanceVisible] = useState(false);
  const [helpCenterVisible, setHelpCenterVisible] = useState(false);
  const [supportModalVisible, setSupportModalVisible] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const handleExportData = async () => {
    if (!user?.uid) return;
    setIsExporting(true);
    try {
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      const expenses = await getAllUserExpensesLocal(user.uid);
      const csv = generateAllUserDataCsv(expenses, user.uid);
      await shareService.shareNative(csv, 'Splitwiser Complete Financial Export');
    } catch (e: any) {
      Alert.alert('Export Failed', e?.message || 'Could not export financial data.');
    } finally {
      setIsExporting(false);
    }
  };

  // Search in Account
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Preference switches state — read from persisted NotificationPreferences
  const emailWeeklySummary = preferences.emailWeeklySummary ?? true;
  const emailExpenseAdded = preferences.emailExpenseAdded ?? true;
  const emailSettledUp = preferences.emailSettledUp ?? true;

  // Global Haptic Feedback preference
  const [hapticsEnabled, setHapticsEnabled] = useState(hapticsService.isEnabled());

  useEffect(() => {
    const unsub = hapticsService.subscribe(setHapticsEnabled);
    return unsub;
  }, []);

  const handleShareApp = async () => {
    hapticsService.impact(Haptics.ImpactFeedbackStyle.Light);
    const message = shareService.buildAppShareMessage();
    await shareService.shareWithOptions({
      message,
      title: 'Tapit - Share Expenses Easily',
      dialogTitle: 'Share Tapit',
    });
  };

  const handleSelectDefaultCurrency = async (newCode: string) => {
    try {
      await updateProfile({ currency: newCode });
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      Alert.alert(
        'Default Currency Updated',
        `Your account default currency is now set to ${newCode} (${getCurrencyName(newCode)}).\n\nChanging your default currency does not modify historical expenses, existing payments, or group balances.`
      );
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to update currency preference.');
    }
  };

  const handleToggleHaptics = (val: boolean) => {
    setHapticsEnabled(val);
    hapticsService.setEnabled(val);
  };

  const [feedbackText, setFeedbackText] = useState('');
  const [isSendingFeedback, setIsSendingFeedback] = useState(false);

  const handleSendFeedback = async () => {
    if (!feedbackText.trim()) {
      Alert.alert('Message Required', 'Please enter your message or question before sending.');
      return;
    }

    setIsSendingFeedback(true);
    try {
      await submitSupportTicket({
        userId: user?.uid || 'anonymous',
        userName: user?.name || 'User',
        userEmail: user?.email,
        message: feedbackText.trim(),
      });

      hapticsService.notification(Haptics.NotificationFeedbackType.Success);

      setSupportModalVisible(false);
      setFeedbackText('');
      Alert.alert(
        'Ticket Submitted',
        'Thank you for reaching out! Your support ticket has been received and our team will review it shortly.'
      );
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to submit ticket. Please try again.');
    } finally {
      setIsSendingFeedback(false);
    }
  };

  const isGoogleLinked = !user?.isAnonymous && user?.authProvider === 'google';

  // Resolve the best available profile photo (custom → google → initials)
  const { displayUrl: resolvedPhotoUrl } = resolveProfilePicture(user);

  const handlePickAvatar = () => {
    hapticsService.impact(Haptics.ImpactFeedbackStyle.Light);
    setProfilePhotoModalVisible(true);
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
      setConfirmSignOutVisible(false);
    } catch (err: any) {
      Alert.alert('Sign Out Failed', err.message || 'Could not sign out.');
    } finally {
      setIsSigningOut(false);
    }
  };

  const handleDeleteAccountConfirm = async () => {
    setIsDeletingAccount(true);
    try {
      await deleteAccount();
      setConfirmDeleteVisible(false);
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/requires-recent-login') {
        setConfirmDeleteVisible(false);
        if (isGoogleLinked) {
          const res = await signInWithNativeGoogle();
          if (res.type === 'success') {
            try {
              await deleteAccount({
                googleIdToken: res.tokens.idToken,
                googleAccessToken: res.tokens.accessToken,
              });
              return;
            } catch (retryErr: any) {
              Alert.alert('Delete Account Failed', retryErr?.message || 'Could not delete account.');
            }
          } else if (res.type === 'error') {
            Alert.alert('Re-authentication Failed', res.error?.message || 'Please log out and log back in, then try deleting your account.');
          }
        } else if (user?.email) {
          setReauthPassword('');
          setReauthPasswordVisible(true);
        } else {
          Alert.alert(
            'Recent Sign-In Required',
            'Please log out and sign back in, then confirm account deletion.'
          );
        }
      } else {
        Alert.alert('Delete Account Failed', err?.message || 'Could not delete account.');
      }
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const handlePasswordReauthDelete = async () => {
    if (!reauthPassword.trim()) {
      Alert.alert('Password Required', 'Please enter your current password to confirm account deletion.');
      return;
    }
    setIsDeletingAccount(true);
    try {
      await deleteAccount({ password: reauthPassword });
      setReauthPasswordVisible(false);
      setReauthPassword('');
    } catch (err: any) {
      Alert.alert('Verification Failed', err?.message || 'Incorrect password or failed to delete account.');
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isFilteringSettings = normalizedSearch.length > 0;
  const matchesSetting = (...terms: string[]) =>
    !isFilteringSettings || terms.some((term) => term.toLowerCase().includes(normalizedSearch));

  const showScanCode = matchesSetting('Scan code', 'QR');
  const showHaptics = matchesSetting('Haptic feedback', 'vibration');
  const showEmail = matchesSetting('Email settings', 'weekly summary');
  const showNotifications = matchesSetting('Notification settings', 'alerts', 'banners');
  const showSecurity = matchesSetting('Security', 'passcode', 'biometrics', 'face id', 'fingerprint');
  const showAppearance = matchesSetting(
    t('settings:appearance', { defaultValue: 'Appearance' }),
    'theme',
    'dark',
    'light'
  );
  const showCurrency = matchesSetting('Default Currency', 'currency');
  const showLanguage = matchesSetting(
    t('settings:language', { defaultValue: 'Language' }),
    'language',
    'locale'
  );
  const showExportData = matchesSetting('Export All Data', 'export', 'data', 'backup', 'csv');
  const showPreferencesSection =
    showHaptics ||
    showEmail ||
    showNotifications ||
    showSecurity ||
    showAppearance ||
    showCurrency ||
    showLanguage ||
    showExportData;

  const showShareApp = matchesSetting('Share Tapit', 'invite');
  const showHelpCenter = matchesSetting('Help Center', 'faq', 'offline');
  const showSupport = matchesSetting('Contact Splitwise support', 'support', 'feedback', 'contact');
  const showSupportSection = showHelpCenter || showSupport;
  const showDeleteAccount =
    Boolean(user) &&
    matchesSetting(
      t('settings:deleteAccount', { defaultValue: 'Delete Account' }),
      'delete',
      'account',
      'remove'
    );
  const hasAnySearchMatches = showScanCode || showPreferencesSection || showShareApp || showSupportSection || showDeleteAccount;

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) }]}>
        {isSearchActive ? (
          <View style={styles.searchBar}>
            <Search size={18} color={colors.textMuted} style={{ marginRight: 8 }} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search settings..."
              placeholderTextColor={colors.textMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoFocus
            />
            <TouchableOpacity
              onPress={() => {
                setIsSearchActive(false);
                setSearchQuery('');
              }}
            >
              <X size={18} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={styles.headerTitle}>Account</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <TouchableOpacity
                onPress={() => {
                  hapticsService.impact(Haptics.ImpactFeedbackStyle.Light);
                  navigation.navigate('NotificationCenter');
                }}
                style={styles.headerBellBtn}
                accessibilityLabel="Notifications"
                accessibilityRole="button"
              >
                <Bell size={22} color={colors.textPrimary} strokeWidth={2.2} />
                {unreadCount > 0 && (
                  <View style={[styles.headerBellBadge, { backgroundColor: colors.danger || '#EF4444' }]}>
                    <Text style={styles.headerBellBadgeText}>
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setIsSearchActive(true)}
                style={styles.headerSearchBtn}
                accessibilityLabel="Search settings"
                accessibilityRole="button"
              >
                <Search size={22} color={colors.textPrimary} strokeWidth={2.2} />
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Profile Card matching Screen 01 */}
        {!isFilteringSettings && (
        <View style={styles.profileSection}>
          <TouchableOpacity
            style={styles.avatarContainer}
            onPress={handlePickAvatar}
            activeOpacity={0.8}
            accessibilityLabel="Change profile photo"
            accessibilityRole="button"
          >
            <MemberAvatar
              name={user?.name || 'User'}
              imageUrl={resolvedPhotoUrl ?? user?.imageUrl}
              size={64}
            />
            <View style={styles.cameraIconBadge}>
              <Camera size={13} color="#FFFFFF" strokeWidth={2.2} />
            </View>
          </TouchableOpacity>

          <View style={styles.profileDetails}>
            <Text style={styles.profileName} numberOfLines={1}>
              {user?.name || 'Anonymous User'}
            </Text>
            <Text style={styles.profileSub} numberOfLines={1}>
              {user?.email || (user?.phone ? user.phone : 'Guest Account')}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.editProfileBtn}
            onPress={() => {
              hapticsService.impact(Haptics.ImpactFeedbackStyle.Light);
              navigation.navigate('EditProfile');
            }}
            accessibilityRole="button"
            accessibilityLabel="Edit Account"
          >
            <Text style={styles.editProfileBtnText}>Edit</Text>
          </TouchableOpacity>
        </View>
        )}

        {/* Top Quick Actions */}
        {showScanCode && (
        <View style={styles.quickActionsContainer}>
          <TouchableOpacity
            style={[styles.quickActionRow, { borderBottomWidth: 0 }]}
            onPress={() => setQrModalVisible(true)}
            activeOpacity={0.7}
          >
            <View style={styles.quickActionLeft}>
              <QrCode size={20} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
              <Text style={styles.quickActionText}>Scan code</Text>
            </View>
            <ChevronRight size={18} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
        )}

        {/* Section: Preferences */}
        {showPreferencesSection && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Preferences</Text>
          <View style={styles.sectionBody}>
            {/* Haptic feedback */}
            {showHaptics && (
            <TouchableOpacity
              style={styles.settingItemRow}
              onPress={() => handleToggleHaptics(!hapticsEnabled)}
              activeOpacity={0.8}
            >
              <View style={styles.settingItemLeft}>
                {hapticsEnabled ? (
                  <Vibrate size={19} color="#059669" strokeWidth={2} style={styles.rowIcon} />
                ) : (
                  <VibrateOff size={19} color="#9CA3AF" strokeWidth={2} style={styles.rowIcon} />
                )}
                <View style={styles.settingItemTextCol}>
                  <Text style={styles.settingItemTitle}>Haptic feedback</Text>
                  <Text style={styles.settingItemSubtitle}>Vibration on buttons, tabs and settlements</Text>
                </View>
              </View>
              <Switch
                value={hapticsEnabled}
                onValueChange={handleToggleHaptics}
                trackColor={switchTrackColor}
                thumbColor={getSwitchThumbColor(hapticsEnabled)}
              />
            </TouchableOpacity>
            )}

            {/* Email settings */}
            {showEmail && (
            <TouchableOpacity
              style={styles.settingItemRow}
              onPress={() => setEmailSettingsVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <Mail size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Email settings</Text>
              </View>
              <ChevronRight size={18} color={colors.textMuted} />
            </TouchableOpacity>
            )}

            {/* Notification settings */}
            {showNotifications && (
            <TouchableOpacity
              style={styles.settingItemRow}
              onPress={() => setNotificationSettingsVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <Bell size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Notification settings</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                {unreadCount > 0 && (
                  <View style={[styles.unreadBadgeSmall, { backgroundColor: colors.danger || '#EF4444' }]}>
                    <Text style={styles.unreadBadgeSmallText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                  </View>
                )}
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </TouchableOpacity>
            )}

            {/* Security */}
            {showSecurity && (
            <TouchableOpacity
              style={styles.settingItemRow}
              onPress={() => setSecuritySettingsVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <Lock size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Security</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 14, color: colors.textMuted, marginRight: 6 }}>
                  {isSecurityEnabled
                    ? isBiometricsEnabled
                      ? biometricType === 'face'
                        ? 'Face ID'
                        : 'Fingerprint'
                      : 'Passcode'
                    : 'Off'}
                </Text>
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </TouchableOpacity>
            )}

            {/* Appearance */}
            {showAppearance && (
            <TouchableOpacity
              style={styles.settingItemRow}
              onPress={() => setAppearanceVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <Palette size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>{t('settings:appearance', { defaultValue: 'Appearance' })}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 14, color: colors.textMuted, marginRight: 6 }}>
                  {themeMode === 'system'
                    ? t('settings:system', { defaultValue: 'System default' })
                    : themeMode === 'light'
                    ? t('settings:light', { defaultValue: 'Light mode' })
                    : t('settings:dark', { defaultValue: 'Dark mode' })}
                </Text>
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </TouchableOpacity>
            )}

            {/* Default Currency */}
            {showCurrency && (
            <TouchableOpacity
              style={styles.settingItemRow}
              onPress={() => setCurrencyModalVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <Coins size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Default Currency</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 14, color: colors.textMuted, marginRight: 6 }}>
                  {getCurrencySymbol(user?.currency || 'INR')} {user?.currency || 'INR'}
                </Text>
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </TouchableOpacity>
            )}

            {/* Language */}
            {showLanguage && (
            <TouchableOpacity
              style={[styles.settingItemRow, !showExportData && { borderBottomWidth: 0 }]}
              onPress={() => setLanguageModalVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <Globe size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>{t('settings:language', { defaultValue: 'Language' })}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 14, color: colors.textMuted, marginRight: 6 }}>
                  {isSystemLanguage
                    ? t('common:systemDefault', { defaultValue: 'System Default' })
                    : LOCALE_NATIVE_NAMES[currentLocale] || currentLocale}
                </Text>
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </TouchableOpacity>
            )}

            {/* Export All Data */}
            {showExportData && (
            <TouchableOpacity
              style={[styles.settingItemRow, { borderBottomWidth: 0 }]}
              onPress={handleExportData}
              activeOpacity={0.7}
              disabled={isExporting}
            >
              <View style={styles.settingItemLeft}>
                <FileSpreadsheet size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Export All Data (CSV)</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                {isExporting ? (
                  <ActivityIndicator size="small" color={colors.brandAccent || colors.primary} />
                ) : (
                  <ChevronRight size={18} color={colors.textMuted} />
                )}
              </View>
            </TouchableOpacity>
            )}
          </View>
        </View>
        )}

        {/* Section: Spread the Word */}
        {showShareApp && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Spread the Word</Text>
          <View style={styles.sectionBody}>
            <TouchableOpacity
              style={[styles.settingItemRow, { borderBottomWidth: 0 }]}
              onPress={handleShareApp}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Share Tapit"
            >
              <View style={styles.settingItemLeft}>
                <Share2 size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Share Tapit</Text>
              </View>
              <ChevronRight size={18} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        </View>
        )}

        {/* Section: Help & Support */}
        {showSupportSection && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Help & Support</Text>
          <View style={styles.sectionBody}>
            {showHelpCenter && (
            <TouchableOpacity
              style={styles.settingItemRow}
              onPress={() => setHelpCenterVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <CircleQuestionMark size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Help Center</Text>
              </View>
              <ChevronRight size={18} color={colors.textMuted} />
            </TouchableOpacity>
            )}

            {showSupport && (
            <TouchableOpacity
              style={[styles.settingItemRow, { borderBottomWidth: 0 }]}
              onPress={() => setSupportModalVisible(true)}
              activeOpacity={0.7}
            >
              <View style={styles.settingItemLeft}>
                <MessageSquare size={19} color={colors.textPrimary} strokeWidth={2} style={styles.rowIcon} />
                <Text style={styles.settingItemTitle}>Contact Splitwise support</Text>
              </View>
              <ChevronRight size={18} color={colors.textMuted} />
            </TouchableOpacity>
            )}
          </View>
        </View>
        )}

        {isFilteringSettings && !hasAnySearchMatches && (
          <View style={{ padding: 32, alignItems: 'center' }}>
            <Text style={{ fontSize: 14, color: colors.textMuted, textAlign: 'center' }}>
              No settings matching "{searchQuery.trim()}"
            </Text>
          </View>
        )}


        {/* Log Out Button (Available for all signed-in users including guests) */}
        {Boolean(user) && (
          <TouchableOpacity
            style={styles.logOutBtn}
            onPress={() => setConfirmSignOutVisible(true)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Log out"
          >
            <LogOut size={18} color="#E11D48" strokeWidth={2} style={{ marginRight: 8 }} />
            <Text style={styles.logOutBtnText}>
              {user?.isAnonymous ? 'Log Out (Guest)' : 'Log Out'}
            </Text>
          </TouchableOpacity>
        )}

        {/* Delete Account Button (Play Store Compliance & User Control) */}
        {showDeleteAccount && (
          <TouchableOpacity
            style={styles.deleteAccountBtn}
            onPress={() => setConfirmDeleteVisible(true)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={t('settings:deleteAccount', { defaultValue: 'Delete Account' })}
          >
            <Trash2 size={17} color="#DC2626" strokeWidth={2} style={{ marginRight: 8 }} />
            <Text style={styles.deleteAccountBtnText}>
              {t('settings:deleteAccount', { defaultValue: 'Delete Account' })}
            </Text>
          </TouchableOpacity>
        )}

        {/* App Version */}
        <Text style={styles.versionText}>Tapit v2.0.1</Text>
      </ScrollView>

      {/* ── Scan Code / QR Modal ───────────────────────────────────────────── */}
      <QrCodeModal
        visible={qrModalVisible}
        onClose={() => setQrModalVisible(false)}
      />

      {/* ── Default Currency Modal ────────────────────────────────────────── */}
      <CurrencySelectorModal
        visible={currencyModalVisible}
        currentCurrency={user?.currency || 'INR'}
        title="Default Currency"
        requireConfirmation={false}
        onClose={() => setCurrencyModalVisible(false)}
        onSelect={handleSelectDefaultCurrency}
      />

      {/* ── Language Modal ─────────────────────────────────────────────────── */}
      <Modal
        visible={languageModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setLanguageModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setLanguageModalVisible(false)}
          />
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>Language</Text>
            <Text style={styles.dialogSub}>Select your preferred app language.</Text>

            <ScrollView
              style={{ maxHeight: 300 }}
              contentContainerStyle={{ paddingBottom: 12 }}
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled={true}
              keyboardShouldPersistTaps="handled"
            >
              {/* System default option */}
              <TouchableOpacity
                style={[
                  styles.themeOptionRow,
                  isSystemLanguage && styles.themeOptionRowSelected,
                ]}
                onPress={async () => {
                  try {
                    await Haptics.selectionAsync();
                  } catch {
                    // ignore
                  }
                  await changeLanguage(null, user?.uid);
                }}
                activeOpacity={0.7}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.themeOptionText,
                      isSystemLanguage && { color: colors.primary, fontWeight: '700' },
                    ]}
                  >
                    Device default
                  </Text>
                  <Text style={styles.themeOptionSubText}>System Default</Text>
                </View>
                {isSystemLanguage && <Check size={18} color={colors.primary} strokeWidth={2.5} />}
              </TouchableOpacity>

              {/* Supported Languages */}
              {SUPPORTED_LOCALES.map((locale) => {
                const isSelected = !isSystemLanguage && currentLocale === locale;
                return (
                  <TouchableOpacity
                    key={locale}
                    style={[
                      styles.themeOptionRow,
                      isSelected && styles.themeOptionRowSelected,
                    ]}
                    onPress={async () => {
                      try {
                        await Haptics.selectionAsync();
                      } catch {
                        // ignore
                      }
                      await changeLanguage(locale, user?.uid);
                    }}
                    activeOpacity={0.7}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.themeOptionText,
                          isSelected && { color: colors.primary, fontWeight: '700' },
                        ]}
                      >
                        {LOCALE_NATIVE_NAMES[locale]}
                      </Text>
                      <Text style={styles.themeOptionSubText}>
                        {LOCALE_DISPLAY_NAMES[locale]}
                      </Text>
                    </View>
                    {isSelected && (
                      <Check size={18} color={colors.primary} strokeWidth={2.5} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <TouchableOpacity
              style={styles.dialogPrimaryBtn}
              onPress={() => setLanguageModalVisible(false)}
            >
              <Text style={styles.dialogPrimaryBtnText}>Apply Language</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Email Settings Modal ───────────────────────────────────────────── */}
      <Modal
        visible={emailSettingsVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEmailSettingsVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setEmailSettingsVisible(false)}
          />
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>Email Preferences</Text>
            <Text style={styles.dialogSub}>
              Choose what notifications and summaries you want sent to {user?.email || 'your email'}.
            </Text>

            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Weekly spending summary</Text>
              <Switch
                value={emailWeeklySummary}
                onValueChange={(val) => updatePreferences({ emailWeeklySummary: val })}
                trackColor={switchTrackColor}
                thumbColor={getSwitchThumbColor(emailWeeklySummary)}
              />
            </View>

            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>When someone adds an expense</Text>
              <Switch
                value={emailExpenseAdded}
                onValueChange={(val) => updatePreferences({ emailExpenseAdded: val })}
                trackColor={switchTrackColor}
                thumbColor={getSwitchThumbColor(emailExpenseAdded)}
              />
            </View>

            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>When someone records a settlement</Text>
              <Switch
                value={emailSettledUp}
                onValueChange={(val) => updatePreferences({ emailSettledUp: val })}
                trackColor={switchTrackColor}
                thumbColor={getSwitchThumbColor(emailSettledUp)}
              />
            </View>

            <TouchableOpacity
              style={styles.dialogPrimaryBtn}
              onPress={() => {
                setEmailSettingsVisible(false);
                hapticsService.notification(Haptics.NotificationFeedbackType.Success);
              }}
            >
              <Text style={styles.dialogPrimaryBtnText}>Save Preferences</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Notification Settings Modal ───────────────────────────────────── */}
      <Modal
        visible={notificationSettingsVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setNotificationSettingsVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setNotificationSettingsVisible(false)}
          />
          <View style={styles.dialogCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Text style={styles.dialogTitle}>Notification Settings</Text>
              <TouchableOpacity
                onPress={() => setNotificationSettingsVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={18} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.dialogSub}>
              Manage in-app notifications and real-time banner alerts.
            </Text>

            {/* Quick Actions: Inbox & Mark All Read */}
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
              <TouchableOpacity
                style={[styles.notifInboxBtn, { backgroundColor: colors.primary }]}
                onPress={() => {
                  setNotificationSettingsVisible(false);
                  navigation.navigate('NotificationCenter');
                }}
                activeOpacity={0.8}
              >
                <Bell size={15} color="#FFFFFF" strokeWidth={2.2} style={{ marginRight: 6 }} />
                <Text style={styles.notifInboxBtnText}>View Inbox</Text>
                {unreadCount > 0 && (
                  <View style={styles.notifInboxBadge}>
                    <Text style={styles.notifInboxBadgeText}>{unreadCount}</Text>
                  </View>
                )}
              </TouchableOpacity>

              {unreadCount > 0 && (
                <TouchableOpacity
                  style={[styles.notifMarkAllBtn, { borderColor: colors.border }]}
                  onPress={async () => {
                    await markAllAsRead();
                    hapticsService.notification(Haptics.NotificationFeedbackType.Success);
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.notifMarkAllBtnText, { color: colors.textSecondary }]}>Mark all read</Text>
                </TouchableOpacity>
              )}
            </View>

            <ScrollView
              style={{ maxHeight: 340 }}
              contentContainerStyle={{ paddingBottom: 14 }}
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled={true}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchLabel}>In-App Banners</Text>
                  <Text style={styles.switchSubLabel}>Show real-time toast banner at top of screen</Text>
                </View>
                <Switch
                  value={preferences.inAppBanners}
                  onValueChange={(val) => updatePreferences({ inAppBanners: val })}
                  trackColor={switchTrackColor}
                  thumbColor={getSwitchThumbColor(preferences.inAppBanners)}
                />
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchLabel}>Expense Added</Text>
                  <Text style={styles.switchSubLabel}>When someone records a new expense with you</Text>
                </View>
                <Switch
                  value={preferences.expenseAdded}
                  onValueChange={(val) => updatePreferences({ expenseAdded: val })}
                  trackColor={switchTrackColor}
                  thumbColor={getSwitchThumbColor(preferences.expenseAdded)}
                />
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchLabel}>Expense Edited or Deleted</Text>
                  <Text style={styles.switchSubLabel}>When an expense is modified</Text>
                </View>
                <Switch
                  value={preferences.expenseUpdated}
                  onValueChange={(val) => updatePreferences({ expenseUpdated: val, expenseDeleted: val })}
                  trackColor={switchTrackColor}
                  thumbColor={getSwitchThumbColor(preferences.expenseUpdated)}
                />
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchLabel}>Settlements & Payments</Text>
                  <Text style={styles.switchSubLabel}>When someone records a settlement</Text>
                </View>
                <Switch
                  value={preferences.settlements}
                  onValueChange={(val) => updatePreferences({ settlements: val })}
                  trackColor={switchTrackColor}
                  thumbColor={getSwitchThumbColor(preferences.settlements)}
                />
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchLabel}>Group Activity & Invites</Text>
                  <Text style={styles.switchSubLabel}>Invitations and new members joining</Text>
                </View>
                <Switch
                  value={preferences.groupInvites}
                  onValueChange={(val) => updatePreferences({ groupInvites: val, memberActivity: val })}
                  trackColor={switchTrackColor}
                  thumbColor={getSwitchThumbColor(preferences.groupInvites)}
                />
              </View>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchLabel}>Payment Reminders</Text>
                  <Text style={styles.switchSubLabel}>Friendly reminders from group members</Text>
                </View>
                <Switch
                  value={preferences.paymentReminders}
                  onValueChange={(val) => updatePreferences({ paymentReminders: val })}
                  trackColor={switchTrackColor}
                  thumbColor={getSwitchThumbColor(preferences.paymentReminders)}
                />
              </View>

              <View style={[styles.switchRow, { borderBottomWidth: 0 }]}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.switchLabel}>Comments & Mentions</Text>
                  <Text style={styles.switchSubLabel}>When tagged or mentioned in notes</Text>
                </View>
                <Switch
                  value={preferences.comments}
                  onValueChange={(val) => updatePreferences({ comments: val })}
                  trackColor={switchTrackColor}
                  thumbColor={getSwitchThumbColor(preferences.comments)}
                />
              </View>
            </ScrollView>

            <TouchableOpacity
              style={styles.dialogPrimaryBtn}
              onPress={() => {
                setNotificationSettingsVisible(false);
                hapticsService.notification(Haptics.NotificationFeedbackType.Success);
              }}
            >
              <Text style={styles.dialogPrimaryBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Security Modal ─────────────────────────────────────────────────── */}
      <SecuritySettingsModal
        visible={securitySettingsVisible}
        onClose={() => setSecuritySettingsVisible(false)}
      />

      {/* ── Appearance Modal ───────────────────────────────────────────────── */}
      <Modal
        visible={appearanceVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAppearanceVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setAppearanceVisible(false)}
          />
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>Appearance</Text>
            <Text style={styles.dialogSub}>Select your preferred app theme.</Text>

            {(['system', 'light', 'dark'] as const).map((t) => {
              const isSelected = themeMode === t;
              return (
                <TouchableOpacity
                  key={t}
                  style={[
                    styles.themeOptionRow,
                    isSelected && styles.themeOptionRowSelected,
                  ]}
                  onPress={async () => {
                    try {
                      await Haptics.selectionAsync();
                    } catch {
                      // ignore
                    }
                    await setThemeMode(t, user?.uid);
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.themeOptionText,
                      isSelected && { color: colors.primary, fontWeight: '700' },
                    ]}
                  >
                    {t === 'system'
                      ? 'System default'
                      : t === 'light'
                      ? 'Light mode'
                      : 'Dark mode'}
                  </Text>
                  {isSelected && (
                    <Check size={18} color={colors.primary} strokeWidth={2.5} />
                  )}
                </TouchableOpacity>
              );
            })}

            <TouchableOpacity
              style={styles.dialogPrimaryBtn}
              onPress={() => setAppearanceVisible(false)}
            >
              <Text style={styles.dialogPrimaryBtnText}>Apply Theme</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Help Center Modal ──────────────────────────────────────────────── */}
      <Modal
        visible={helpCenterVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setHelpCenterVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setHelpCenterVisible(false)}
          />
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>Help Center</Text>
            <Text style={styles.dialogSub}>Common questions and guides for Tapit.</Text>

            <ScrollView
              style={{ maxHeight: 280 }}
              contentContainerStyle={{ paddingBottom: 12 }}
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled={true}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.faqItem}>
                <Text style={styles.faqQ}>How does balance simplification work?</Text>
                <Text style={styles.faqA}>
                  Tapit automatically minimizes the total number of transactions needed so everyone can settle debts in the fewest payments.
                </Text>
              </View>
              <View style={styles.faqItem}>
                <Text style={styles.faqQ}>Can I use Tapit offline?</Text>
                <Text style={styles.faqA}>
                  Yes! All expenses and settlements are saved locally on your device and automatically synced once an internet connection is available.
                </Text>
              </View>
              <View style={styles.faqItem}>
                <Text style={styles.faqQ}>How do I add friends directly?</Text>
                <Text style={styles.faqA}>
                  Go to the Friends tab and tap the + icon at the top right to invite or add any friend by email or shareable link.
                </Text>
              </View>
            </ScrollView>

            <TouchableOpacity
              style={styles.dialogPrimaryBtn}
              onPress={() => setHelpCenterVisible(false)}
            >
              <Text style={styles.dialogPrimaryBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Contact Support Modal ──────────────────────────────────────────── */}
      <Modal
        visible={supportModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSupportModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setSupportModalVisible(false)}
          />
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>Contact Support</Text>
            <Text style={styles.dialogSub}>Send feedback, report bugs, or ask our team a question.</Text>

            <TextInput
              style={styles.feedbackInput}
              placeholder="Type your message or feedback here..."
              placeholderTextColor={colors.textMuted}
              value={feedbackText}
              onChangeText={setFeedbackText}
              multiline
              numberOfLines={4}
              editable={!isSendingFeedback}
            />

            <TouchableOpacity
              style={[styles.dialogPrimaryBtn, isSendingFeedback && { opacity: 0.7 }]}
              onPress={handleSendFeedback}
              disabled={isSendingFeedback}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Send message"
            >
              {isSendingFeedback ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.dialogPrimaryBtnText}>Send Message</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.dialogCancelBtn}
              onPress={() => setSupportModalVisible(false)}
              disabled={isSendingFeedback}
            >
              <Text style={styles.dialogCancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>


      {/* Confirmation Sign Out Dialog */}
      <ConfirmationDialog
        visible={confirmSignOutVisible}
        onDismiss={() => setConfirmSignOutVisible(false)}
        onConfirm={handleSignOut}
        title={user?.isAnonymous ? 'Log Out as Guest?' : 'Log Out?'}
        message={
          user?.isAnonymous
            ? 'You are currently signed in as a guest. Logging out will end this guest session on this device. If you want to keep your groups and expenses, you can link an account before signing out. Are you sure you want to log out?'
            : 'Are you sure you want to log out of your Tapit account?'
        }
        confirmLabel="Log Out"
        isDestructive
        isLoading={isSigningOut}
        icon="logout"
      />

      {/* Profile Photo Modal */}
      <ProfilePhotoModal
        visible={profilePhotoModalVisible}
        onClose={() => setProfilePhotoModalVisible(false)}
      />

      {/* Permanent Account Deletion Confirmation */}
      <TypedConfirmDialog
        visible={confirmDeleteVisible}
        title={t('settings:deleteAccount', { defaultValue: 'Delete Account' })}
        description="This permanently deletes your profile, login credentials, and personal workspace. Shared groups with other members will remain intact for remaining members without your account."
        expectedWord="DELETE"
        confirmLabel={t('settings:deleteAccount', { defaultValue: 'Delete Account' })}
        isLoading={isDeletingAccount}
        onCancel={() => {
          if (!isDeletingAccount) setConfirmDeleteVisible(false);
        }}
        onConfirm={handleDeleteAccountConfirm}
      />

      {/* Password Re-authentication Modal for Account Deletion */}
      <Modal
        visible={reauthPasswordVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isDeletingAccount) setReauthPasswordVisible(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>Verify Password</Text>
            <Text style={styles.dialogSub}>
              Enter your current password to permanently delete {user?.email || 'your account'}.
            </Text>
            <TextInput
              style={[styles.feedbackInput, { minHeight: 46, textAlignVertical: 'center' }]}
              placeholder="Current password"
              placeholderTextColor={colors.textMuted}
              value={reauthPassword}
              onChangeText={setReauthPassword}
              secureTextEntry
              editable={!isDeletingAccount}
            />
            <TouchableOpacity
              style={[styles.dialogPrimaryBtn, { backgroundColor: '#DC2626', marginTop: 12 }, isDeletingAccount && { opacity: 0.7 }]}
              onPress={handlePasswordReauthDelete}
              disabled={isDeletingAccount}
            >
              {isDeletingAccount ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.dialogPrimaryBtnText}>Delete Account Permanently</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.dialogCancelBtn}
              onPress={() => setReauthPasswordVisible(false)}
              disabled={isDeletingAccount}
            >
              <Text style={styles.dialogCancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingBottom: 14,
      backgroundColor: colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    headerTitle: {
      fontSize: 24,
      lineHeight: 30,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    headerSearchBtn: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerBellBtn: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
      marginRight: 4,
    },
    headerBellBadge: {
      position: 'absolute',
      top: 4,
      right: 4,
      minWidth: 17,
      height: 17,
      borderRadius: 8.5,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    headerBellBadgeText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '700',
    },
    unreadBadgeSmall: {
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
      marginRight: 6,
    },
    unreadBadgeSmallText: {
      color: '#FFFFFF',
      fontSize: 11,
      fontWeight: '700',
    },
    notifInboxBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 8,
    },
    notifInboxBtnText: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '700',
    },
    notifInboxBadge: {
      backgroundColor: 'rgba(255,255,255,0.3)',
      borderRadius: 10,
      paddingHorizontal: 6,
      paddingVertical: 1,
      marginLeft: 6,
    },
    notifInboxBadgeText: {
      color: '#FFFFFF',
      fontSize: 11,
      fontWeight: '700',
    },
    notifMarkAllBtn: {
      borderWidth: 1,
      borderRadius: 8,
      paddingVertical: 10,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    notifMarkAllBtnText: {
      fontSize: 13,
      fontWeight: '600',
    },
    searchBar: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
      borderRadius: 8,
      paddingHorizontal: 12,
      height: 40,
    },
    searchInput: {
      flex: 1,
      fontSize: 15,
      color: colors.textPrimary,
      paddingVertical: 0,
    },
    scrollContent: {
      paddingTop: 14,
    },
    // Profile Section
    profileSection: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface,
      paddingHorizontal: 20,
      paddingVertical: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    avatarContainer: {
      position: 'relative',
      marginRight: 14,
    },
    cameraIconBadge: {
      position: 'absolute',
      right: -2,
      bottom: -2,
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: colors.surface,
    },
    profileDetails: {
      flex: 1,
    },
    profileName: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 2,
    },
    profileSub: {
      fontSize: 13,
      color: colors.textMuted,
    },
    editProfileBtn: {
      paddingVertical: 6,
      paddingHorizontal: 12,
    },
    editProfileBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.primary,
    },
    // Quick Actions (Scan code)
    quickActionsContainer: {
      backgroundColor: colors.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      marginBottom: 18,
    },
    quickActionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    quickActionLeft: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    quickActionText: {
      fontSize: 15,
      fontWeight: '500',
      color: colors.textPrimary,
    },
    rowIcon: {
      marginRight: 14,
    },
    // Sections (Preferences, Help & Support)
    section: {
      marginBottom: 20,
    },
    sectionHeader: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textMuted,
      paddingHorizontal: 20,
      marginBottom: 6,
    },
    sectionBody: {
      backgroundColor: colors.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    settingItemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    settingItemLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      marginRight: 10,
    },
    settingItemTitle: {
      fontSize: 15,
      fontWeight: '500',
      color: colors.textPrimary,
    },
    settingItemTextCol: {
      flex: 1,
    },
    settingItemSubtitle: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    // Log Out
    logOutBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
      marginHorizontal: 20,
      marginBottom: 16,
      paddingVertical: 13,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? '#7F1D1D' : '#FECDD3',
    },
    logOutBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: '#E11D48',
    },
    deleteAccountBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(220, 38, 38, 0.12)' : '#FEF2F2',
      marginHorizontal: 20,
      marginBottom: 16,
      paddingVertical: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? '#991B1B' : '#FECACA',
    },
    deleteAccountBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: '#DC2626',
    },
    versionText: {
      fontSize: 12,
      color: colors.textMuted,
      textAlign: 'center',
      marginBottom: 20,
    },
    // Modals common styles
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.55)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    dialogCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 22,
      width: '100%',
      maxWidth: 360,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.4 : 0.15,
      shadowRadius: 10,
      elevation: 8,
    },
    dialogTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 6,
    },
    dialogSub: {
      fontSize: 13,
      color: colors.textMuted,
      lineHeight: 18,
      marginBottom: 16,
    },
    dialogPrimaryBtn: {
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 14,
    },
    dialogPrimaryBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    dialogCancelBtn: {
      paddingVertical: 10,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 4,
    },
    dialogCancelBtnText: {
      fontSize: 14,
      color: colors.textMuted,
      fontWeight: '600',
    },
    // QR modal
    qrCodeBox: {
      alignItems: 'center',
      justifyContent: 'center',
      padding: 18,
      backgroundColor: isDark ? colors.surfaceSecondary : '#F9FAFB',
      borderRadius: 12,
      marginVertical: 10,
      borderWidth: 1,
      borderColor: colors.border,
    },
    qrUidText: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 10,
      fontWeight: '600',
    },
    // Switches
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    switchLabel: {
      fontSize: 14,
      color: colors.textPrimary,
      flex: 1,
      marginRight: 10,
    },
    switchSubLabel: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    // Theme options
    themeOptionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 12,
      paddingHorizontal: 8,
      borderRadius: 8,
    },
    themeOptionRowSelected: {
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : '#ECFDF5',
    },
    themeOptionText: {
      fontSize: 15,
      color: colors.textPrimary,
      fontWeight: '500',
    },
    themeOptionSubText: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    // Help Center FAQs
    faqItem: {
      marginBottom: 14,
    },
    faqQ: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 2,
    },
    faqA: {
      fontSize: 13,
      color: colors.textMuted,
      lineHeight: 18,
    },
    // Feedback input
    feedbackInput: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      padding: 12,
      fontSize: 14,
      color: colors.textPrimary,
      backgroundColor: colors.inputBackground,
      minHeight: 80,
      textAlignVertical: 'top',
    },
  });

export default AccountScreen;
