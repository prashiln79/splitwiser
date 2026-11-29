import { Platform } from 'react-native';
import { Expense, Group, GroupBudget, GroupBudgetStatusSummary } from '../types';
import {
  getGroupBudgetLocal,
  getNotifiedBudgetThresholds,
  markBudgetThresholdsNotified,
} from '../repositories/budgetRepository';
import { getGroupExpensesLocal } from '../repositories/expenseRepository';
import { getLocalGroupById } from '../repositories/groupRepository';
import { calculateGroupBudgetStatus } from '../utils/budgetCalculator';
import { formatCurrency } from '../utils/currency';

let Notifications: any = null;
try {
  Notifications = require('expo-notifications');
} catch {
  Notifications = null;
}

export interface BudgetAlertEvaluationResult {
  triggeredThreshold: number | null;
  summary: GroupBudgetStatusSummary | null;
  alertTitle?: string;
  alertMessage?: string;
}

/**
 * Evaluates a group's active budget after expense mutations (add/edit) and emits
 * at most one local/in-app warning notification per crossed threshold per period.
 * Does NOT use FCM or block expense creation.
 */
export async function evaluateGroupBudgetAlerts(
  groupId: string,
  expensesOverride?: Expense[],
  groupOverride?: Group | null,
  budgetOverride?: GroupBudget | null
): Promise<BudgetAlertEvaluationResult> {
  try {
    const [group, budget, expenses] = await Promise.all([
      groupOverride !== undefined ? Promise.resolve(groupOverride) : getLocalGroupById(groupId),
      budgetOverride !== undefined ? Promise.resolve(budgetOverride) : getGroupBudgetLocal(groupId),
      expensesOverride !== undefined ? Promise.resolve(expensesOverride) : getGroupExpensesLocal(groupId),
    ]);

    if (!budget || !group || group.isPersonal || group.type === 'personal') {
      return { triggeredThreshold: null, summary: null };
    }

    const summary = calculateGroupBudgetStatus(budget, expenses, new Date(), [], {
      isPersonalGroup: false,
    });

    if (summary.crossedThresholds.length === 0) {
      return { triggeredThreshold: null, summary };
    }

    const alreadyNotified = await getNotifiedBudgetThresholds(
      budget.id,
      summary.window.periodKey
    );
    const newlyCrossed = summary.crossedThresholds.filter(
      (t) => !alreadyNotified.includes(t)
    );

    if (newlyCrossed.length === 0) {
      return { triggeredThreshold: null, summary };
    }

    const highestNewThreshold = newlyCrossed[newlyCrossed.length - 1];
    // Mark all crossed thresholds up to this point so lower thresholds don't fire later
    await markBudgetThresholdsNotified(budget.id, summary.window.periodKey, newlyCrossed);

    const spentStr = formatCurrency(summary.totalSpent, summary.currency);
    const budgetStr = formatCurrency(summary.budgetAmount, summary.currency);

    const alertTitle =
      summary.status === 'over'
        ? `${group.name} Exceeded Budget`
        : summary.status === 'reached'
        ? `${group.name} Reached Budget`
        : `${group.name} Budget Alert (${highestNewThreshold}%)`;

    const alertMessage =
      summary.status === 'over'
        ? `Spending is ${spentStr} against the ${budgetStr} limit (${formatCurrency(summary.overBudgetAmount, summary.currency)} over budget).`
        : summary.status === 'reached'
        ? `Spending has reached 100% of your ${budgetStr} limit.`
        : `Used ${summary.percentageConsumed.toFixed(0)}% (${spentStr} of ${budgetStr}). ${formatCurrency(summary.remainingAmount, summary.currency)} remaining.`;

    // Schedule local foreground notification only if OS permission was already granted
    if (Platform.OS !== 'web' && Notifications) {
      try {
        const perm = await Notifications.getPermissionsAsync();
        if (perm?.status === 'granted') {
          await Notifications.scheduleNotificationAsync({
            content: {
              title: alertTitle,
              body: alertMessage,
              data: {
                screen: 'GroupBudget',
                groupId,
              },
              sound: 'default',
            },
            trigger: null,
          });
        }
      } catch {
        // Non-blocking notification attempt
      }
    }

    return {
      triggeredThreshold: highestNewThreshold,
      summary,
      alertTitle,
      alertMessage,
    };
  } catch (err) {
    console.warn('[BudgetAlertService] evaluate failed:', err);
    return { triggeredThreshold: null, summary: null };
  }
}
