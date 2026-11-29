import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { WifiOff, RefreshCw } from 'lucide-react-native';
import { networkMonitor } from '../../sync/networkMonitor';
import { syncQueue } from '../../sync/syncQueue';
import { useAppTheme } from '../../theme';

/**
 * Compact status strip shown only when the device is offline or has pending
 * local mutations waiting to sync with Firestore.
 */
export const OfflineSyncBanner: React.FC = () => {
  const { colors } = useAppTheme();
  const [isOnline, setIsOnline] = useState<boolean>(() => networkMonitor.isCurrentlyOnline());
  const [pendingCount, setPendingCount] = useState<number>(0);

  useEffect(() => {
    let mounted = true;
    syncQueue
      .getPendingCount()
      .then((count) => {
        if (mounted) setPendingCount(count);
      })
      .catch(() => {});

    const unsubNet = networkMonitor.subscribe((online) => {
      if (mounted) setIsOnline(online);
    });
    const unsubQueue = syncQueue.subscribe((count) => {
      if (mounted) setPendingCount(count);
    });

    return () => {
      mounted = false;
      unsubNet();
      unsubQueue();
    };
  }, []);

  if (isOnline && pendingCount === 0) {
    return null;
  }

  const isOffline = !isOnline;

  return (
    <TouchableOpacity
      activeOpacity={isOffline ? 1 : 0.7}
      disabled={isOffline}
      onPress={() => {
        syncQueue.processQueue().catch(() => {});
      }}
      style={[
        styles.container,
        {
          backgroundColor: isOffline ? colors.warningLight : colors.infoLight,
          borderBottomColor: colors.border,
        },
      ]}
      accessibilityRole={isOffline ? 'text' : 'button'}
      accessibilityLabel={
        isOffline
          ? `Offline mode. ${pendingCount > 0 ? `${pendingCount} changes saved locally.` : 'Changes saved locally.'}`
          : `Syncing ${pendingCount} pending changes. Tap to retry.`
      }
    >
      {isOffline ? (
        <WifiOff size={14} color={colors.warning} strokeWidth={2.2} style={styles.icon} />
      ) : (
        <RefreshCw size={14} color={colors.info} strokeWidth={2.2} style={styles.icon} />
      )}
      <Text
        style={[
          styles.text,
          { color: isOffline ? colors.textPrimary : colors.textPrimary },
        ]}
        numberOfLines={1}
      >
        {isOffline
          ? pendingCount > 0
            ? `Offline · ${pendingCount} ${pendingCount === 1 ? 'change' : 'changes'} saved locally`
            : 'Offline · Viewing cached data'
          : `Syncing ${pendingCount} pending ${pendingCount === 1 ? 'change' : 'changes'}…`}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  icon: {
    marginRight: 6,
  },
  text: {
    fontSize: 12,
    fontWeight: '600',
  },
});
