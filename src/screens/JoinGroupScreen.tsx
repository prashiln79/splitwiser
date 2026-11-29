import React, { useState, useEffect, useMemo } from 'react';
import {
  Alert,
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Hash } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { joinGroup } from '../services/groups';
import { useAuth } from '../context/AuthContext';
import { resolveProfilePicture } from '../utils/profilePhotoHelper';
import { AppHeader } from '../components/common/AppHeader';
import { useAppTheme, ThemeColors } from '../theme';

const JoinGroupScreen = ({ navigation, route }: any) => {
  const { user, finishOnboarding } = useAuth();
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();

  const initialCode = (route?.params?.code || route?.params?.joinCode || '').toUpperCase();
  const [joinCode, setJoinCode] = useState(initialCode);
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    const paramCode = route?.params?.code || route?.params?.joinCode;
    if (paramCode && typeof paramCode === 'string') {
      setJoinCode(paramCode.trim().toUpperCase());
    }
  }, [route?.params?.code, route?.params?.joinCode]);

  const handleJoinGroup = async () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      Alert.alert('Code Required', 'Please enter a 6-character group join code.');
      return;
    }
    if (!user) return;

    setIsJoining(true);
    try {
      const userPhoto =
        resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl;
      const group = await joinGroup(code, user.uid, user.name, userPhoto || undefined);
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      if (route?.params?.isOnboarding) {
        await finishOnboarding();
      }
      Alert.alert('Welcome!', `You have successfully joined "${group.name}".`);
      navigation.goBack();
    } catch (error: any) {
      Alert.alert('Unable to Join', error.message || 'No group found with that code. Please verify and try again.');
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <View style={styles.container}>
      <AppHeader
        title="Join a Group"
        showBack
        onBack={() => navigation.goBack()}
      />

      <View style={[styles.content, { paddingBottom: Math.max(insets.bottom + 24, 32) }]}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Hash size={28} color={colors.primary} strokeWidth={2.4} />
          </View>

          <Text style={styles.cardTitle}>
            Enter Group Code
          </Text>
          <Text style={styles.cardSubtitle}>
            Enter the 6-character code shared by the group creator.
          </Text>

          <View style={styles.inputContainer}>
            <TextInput
              style={styles.codeInput}
              value={joinCode}
              onChangeText={(text) => setJoinCode(text.toUpperCase())}
              placeholder="e.g. 7X8K2M"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={8}
              returnKeyType="done"
              onSubmitEditing={handleJoinGroup}
              autoFocus
              accessibilityLabel="Group Join Code"
            />
          </View>

          <TouchableOpacity
            style={[
              styles.joinButton,
              {
                backgroundColor: joinCode.trim().length >= 4 ? colors.primary : colors.border,
              },
            ]}
            onPress={handleJoinGroup}
            disabled={isJoining || joinCode.trim().length < 4}
            activeOpacity={0.85}
            accessibilityRole="button"
          >
            {isJoining ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text
                style={[
                  styles.joinButtonText,
                  { color: joinCode.trim().length >= 4 ? '#FFFFFF' : colors.textMuted },
                ]}
              >
                Join Group
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    content: {
      padding: 16,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 24,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      marginTop: 12,
    },
    iconCircle: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : '#F0FAF6',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 16,
    },
    cardTitle: {
      fontSize: 20,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 6,
      textAlign: 'center',
    },
    cardSubtitle: {
      fontSize: 14,
      color: colors.textMuted,
      textAlign: 'center',
      lineHeight: 20,
      marginBottom: 24,
      paddingHorizontal: 8,
    },
    inputContainer: {
      width: '100%',
      marginBottom: 24,
    },
    codeInput: {
      backgroundColor: colors.inputBackground,
      borderWidth: 1.5,
      borderColor: colors.border,
      borderRadius: 10,
      paddingVertical: 14,
      paddingHorizontal: 16,
      fontSize: 22,
      lineHeight: 28,
      fontWeight: '700',
      fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
      letterSpacing: 4,
      textAlign: 'center',
      color: colors.textPrimary,
    },
    joinButton: {
      width: '100%',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 14,
      borderRadius: 10,
    },
    joinButtonText: {
      fontSize: 15,
      fontWeight: '700',
    },
  });

export default JoinGroupScreen;
