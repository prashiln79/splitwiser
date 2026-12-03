import * as Crypto from 'expo-crypto';
import { getDatabase, runInTransaction } from '../db/sqlite';
import { Group, GroupMember, MemberRole, GroupCoverPhoto, GroupSettings } from '../types';
import { syncQueue } from '../sync/syncQueue';
import { mergeInitialCategorySettings } from '../services/categoryDetector/groupTemplates';

export interface LocalGroupRow {
  id: string;
  name: string;
  currency: string;
  join_code: string | null;
  created_by: string;
  created_at: number;
  image_url: string | null;
  banner_url: string | null;
  icon: string | null;
  group_type?: string | null;
  is_personal?: number;
  member_ids_json: string;
  settings_json?: string | null;
  updated_at: number;
  sync_status: string;
  is_deleted: number;
}

export interface LocalMemberRow {
  group_id: string;
  user_id: string;
  user_name: string;
  role: MemberRole;
  joined_at: number;
  image_url: string | null;
}

function rowToGroup(row: LocalGroupRow): Group {
  let memberIds: string[] = [];
  try {
    memberIds = JSON.parse(row.member_ids_json);
  } catch {
    memberIds = [];
  }

  let settings: Group['settings'] = undefined;
  if (row.settings_json) {
    try {
      settings = JSON.parse(row.settings_json);
    } catch {
      settings = undefined;
    }
  }

  let coverPhoto = undefined;
  if (row.banner_url) {
    if (row.banner_url.startsWith('{')) {
      try {
        coverPhoto = JSON.parse(row.banner_url);
      } catch {
        coverPhoto = { type: 'preset' as const, imageUrl: row.banner_url };
      }
    } else {
      coverPhoto = { type: 'preset' as const, imageUrl: row.banner_url };
    }
  }

  const rawType = ((row.group_type || row.icon || 'home') as string).toLowerCase() as any;
  const isPersonal = Boolean(row.is_personal) || rawType === 'personal' || row.icon === 'personal';

  return {
    id: row.id,
    name: row.name,
    type: rawType,
    currency: row.currency || 'INR',
    joinCode: row.join_code ?? '',
    createdBy: row.created_by,
    createdAt: new Date(row.created_at),
    imageUrl: row.image_url ?? undefined,
    bannerUrl: coverPhoto?.imageUrl || row.banner_url || undefined,
    coverPhoto,
    icon: row.icon ?? undefined,
    isPersonal,
    memberIds,
    settings,
    updatedAt: new Date(row.updated_at),
    syncStatus: row.sync_status as any,
    isDeleted: Boolean(row.is_deleted),
  };
}

function rowToMember(row: LocalMemberRow): GroupMember {
  return {
    userId: row.user_id,
    userName: row.user_name,
    role: row.role,
    joinedAt: new Date(row.joined_at),
    imageUrl: row.image_url ?? undefined,
  };
}

/**
 * Returns groups for a user from local SQLite.
 */
export async function getLocalGroups(userId: string): Promise<Group[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalGroupRow>(
    `SELECT * FROM local_groups 
     WHERE is_deleted = 0 
     ORDER BY updated_at DESC`
  );

  const results: Group[] = [];
  for (const r of rows) {
    if (typeof r.member_ids_json === 'string' && !r.member_ids_json.includes(userId)) {
      continue;
    }
    const g = rowToGroup(r);
    if (g.memberIds.includes(userId)) {
      results.push(g);
    }
  }
  return results;
}

/**
 * Returns a specific group by ID from local SQLite.
 */
export async function getLocalGroupById(groupId: string): Promise<Group | null> {
  const database = await getDatabase();
  const row = await database.getFirstAsync<LocalGroupRow>(
    `SELECT * FROM local_groups WHERE id = ? AND is_deleted = 0`,
    [groupId]
  );
  return row ? rowToGroup(row) : null;
}

/**
 * Returns members of a group from local SQLite.
 */
export async function getLocalGroupMembers(groupId: string): Promise<GroupMember[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalMemberRow>(
    `SELECT * FROM local_group_members WHERE group_id = ? ORDER BY joined_at ASC`,
    [groupId]
  );
  return rows.map(rowToMember);
}

/**
 * Batch-loads members grouped by `group_id` in a single SQLite query.
 */
export async function getAllLocalGroupMembersGrouped(
  groupIds?: string[]
): Promise<Map<string, GroupMember[]>> {
  const result = new Map<string, GroupMember[]>();
  if (groupIds && groupIds.length === 0) return result;

  const database = await getDatabase();
  const useInClause = groupIds && groupIds.length <= 400;
  const rows = useInClause
    ? await database.getAllAsync<LocalMemberRow>(
        `SELECT * FROM local_group_members
         WHERE group_id IN (${groupIds.map(() => '?').join(',')})
         ORDER BY joined_at ASC`,
        groupIds
      )
    : await database.getAllAsync<LocalMemberRow>(
        `SELECT * FROM local_group_members ORDER BY joined_at ASC`
      );

  const allowedSet = groupIds && !useInClause ? new Set(groupIds) : null;
  for (const row of rows) {
    if (allowedSet && !allowedSet.has(row.group_id)) continue;
    const member = rowToMember(row);
    const list = result.get(row.group_id);
    if (list) {
      list.push(member);
    } else {
      result.set(row.group_id, [member]);
    }
  }
  return result;
}

/**
 * Returns a Map of userId -> userName for all members across all groups from SQLite.
 */
export async function getAllLocalMemberNames(): Promise<Map<string, string>> {
  try {
    const database = await getDatabase();
    const rows = await database.getAllAsync<{ user_id: string; user_name: string }>(
      `SELECT user_id, user_name FROM local_group_members WHERE user_name IS NOT NULL AND user_name != ''`
    );
    const map = new Map<string, string>();
    for (const r of rows) {
      if (r.user_name && !/^[a-zA-Z0-9_-]{20,}$/.test(r.user_name.trim())) {
        map.set(r.user_id, r.user_name.trim());
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

/**
 * Creates a group locally and enqueues sync.
 */
export async function createGroupLocal(
  name: string,
  creatorUid: string,
  creatorName: string,
  currency = 'INR',
  imageUrl?: string,
  icon?: string,
  coverPhoto?: GroupCoverPhoto,
  creatorPhotoUrl?: string,
  isPersonal?: boolean,
  settings?: GroupSettings
): Promise<Group> {
  const database = await getDatabase();
  const id = Crypto.randomUUID();
  const joinCode = Math.random().toString(36).substring(2, 8).toUpperCase();
  const now = Date.now();
  const personalFlag = Boolean(isPersonal || icon === 'personal');
  const groupType = (icon as any) || (personalFlag ? 'personal' : 'home');
  const resolvedSettings = mergeInitialCategorySettings(settings, groupType);
  const settingsJson = JSON.stringify(resolvedSettings);

  const group: Group = {
    id,
    name: name.trim(),
    type: groupType,
    currency,
    joinCode,
    createdBy: creatorUid,
    createdAt: new Date(now),
    imageUrl: imageUrl || undefined,
    bannerUrl: coverPhoto?.imageUrl || undefined,
    coverPhoto,
    icon: icon || undefined,
    isPersonal: personalFlag,
    memberIds: [creatorUid],
    settings: resolvedSettings,
    updatedAt: new Date(now),
    syncStatus: 'pending',
    isDeleted: false,
  };

  await database.runAsync(
    `INSERT INTO local_groups (
      id, name, currency, join_code, created_by, created_at, image_url, banner_url, icon, group_type, is_personal, member_ids_json, settings_json, updated_at, sync_status, is_deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
    [
      id,
      name.trim(),
      currency,
      joinCode,
      creatorUid,
      now,
      imageUrl ?? null,
      coverPhoto?.imageUrl ?? null,
      icon ?? null,
      groupType,
      personalFlag ? 1 : 0,
      JSON.stringify([creatorUid]),
      settingsJson,
      now,
    ]
  );

  await database.runAsync(
    `INSERT INTO local_group_members (
      group_id, user_id, user_name, role, joined_at, image_url
    ) VALUES (?, ?, ?, 'admin', ?, ?)`,
    [id, creatorUid, creatorName, now, creatorPhotoUrl ?? null]
  );

  await syncQueue.enqueue('group', id, 'CREATE_GROUP', {
    id,
    name: name.trim(),
    currency,
    joinCode,
    createdBy: creatorUid,
    creatorName,
    imageUrl: imageUrl || null,
    bannerUrl: coverPhoto?.imageUrl || null,
    coverPhoto: coverPhoto || null,
    icon: icon || null,
    type: groupType,
    isPersonal: personalFlag,
    memberIds: [creatorUid],
    settings: resolvedSettings,
    createdAt: now,
  });

  return group;
}

/**
 * Returns an existing personal group for the user or creates one.
 */
export async function getOrCreatePersonalGroup(
  uid: string,
  userName: string,
  currency = 'INR'
): Promise<Group> {
  const localGroups = await getLocalGroups(uid);
  const existing = localGroups.find(
    (g) => (g.type === 'personal' || g.isPersonal) && !g.isDeleted
  );
  if (existing) {
    return existing;
  }

  return createGroupLocal(
    'Personal Expenses',
    uid,
    userName,
    currency,
    undefined,
    'personal',
    undefined,
    undefined,
    true
  );
}

/**
 * Updates a group locally in SQLite immediately.
 */
export async function updateGroupLocal(
  groupId: string,
  updates: Partial<Group>
): Promise<void> {
  const database = await getDatabase();
  const fields: string[] = [];
  const params: any[] = [];

  if (updates.name !== undefined) {
    fields.push('name = ?');
    params.push(updates.name);
  }
  if (updates.currency !== undefined) {
    fields.push('currency = ?');
    params.push(updates.currency);
  }
  if (updates.imageUrl !== undefined) {
    fields.push('image_url = ?');
    params.push(updates.imageUrl);
  }
  if (updates.coverPhoto !== undefined) {
    fields.push('banner_url = ?');
    params.push(updates.coverPhoto?.imageUrl || null);
  } else if (updates.bannerUrl !== undefined) {
    fields.push('banner_url = ?');
    params.push(updates.bannerUrl);
  }
  if (updates.icon !== undefined) {
    fields.push('icon = ?');
    params.push(updates.icon);
  }
  if (updates.type !== undefined) {
    fields.push('group_type = ?');
    params.push(updates.type);
  }
  if (updates.settings !== undefined) {
    fields.push('settings_json = ?');
    params.push(updates.settings ? JSON.stringify(updates.settings) : null);
  }
  if (updates.isDeleted !== undefined) {
    fields.push('is_deleted = ?');
    params.push(updates.isDeleted ? 1 : 0);
  }

  if (fields.length > 0) {
    fields.push('updated_at = ?');
    params.push(Date.now());
    params.push(groupId);

    await database.runAsync(
      `UPDATE local_groups SET ${fields.join(', ')} WHERE id = ?`,
      params
    );
  }
}

/**
 * Deletes a group locally immediately (soft delete) and cascades deletion to local expenses.
 * Enqueues a DELETE_GROUP operation for background/online synchronization.
 */
export async function deleteGroupLocal(groupId: string): Promise<void> {
  const database = await getDatabase();
  const now = Date.now();

  // 1. Mark group as deleted in local SQLite immediately
  await database.runAsync(
    `UPDATE local_groups SET is_deleted = 1, sync_status = 'pending', updated_at = ? WHERE id = ?`,
    [now, groupId]
  );

  // 2. Mark its local expenses as deleted
  await database.runAsync(
    `UPDATE local_expenses SET is_deleted = 1, updated_at = ? WHERE group_id = ?`,
    [now, groupId]
  );

  // 3. Mark its local settlements as cleaned
  await database.runAsync(
    `DELETE FROM local_settlements WHERE group_id = ?`,
    [groupId]
  );

  // 4. Clean up cached group budgets
  await database.runAsync(
    `UPDATE local_group_budgets SET is_deleted = 1, updated_at = ? WHERE group_id = ?`,
    [now, groupId]
  );

  // 5. Clean up cached comments belonging to this group
  await database.runAsync(
    `UPDATE local_expense_comments SET is_deleted = 1, sync_status = 'synced', updated_at = ? WHERE group_id = ?`,
    [now, groupId]
  );

  // 6. Remove cached members
  await database.runAsync(
    `DELETE FROM local_group_members WHERE group_id = ?`,
    [groupId]
  );

  // 7. Enqueue remote deletion
  await syncQueue.enqueue('group', groupId, 'DELETE_GROUP', {
    groupId,
  });
}

export async function addMemberDirectLocal(
  groupId: string,
  user: { uid: string; name: string; email?: string; photoUrl?: string },
  role: MemberRole = 'member'
): Promise<void> {
  const now = Date.now();
  let groupName: string | undefined;

  await runInTransaction(async (txDb) => {
    const groupRow = await txDb.getFirstAsync<LocalGroupRow>(
      `SELECT name, is_personal, group_type, member_ids_json FROM local_groups WHERE id = ?`,
      [groupId]
    );
    if (groupRow && (groupRow.is_personal === 1 || groupRow.group_type === 'personal')) {
      throw new Error('Cannot add members to a personal group.');
    }
    groupName = groupRow?.name;

    if (groupRow) {
      const existingIds: string[] = JSON.parse(groupRow.member_ids_json || '[]');
      if (!existingIds.includes(user.uid)) {
        const updatedIds = [...existingIds, user.uid];
        await txDb.runAsync(
          `UPDATE local_groups SET member_ids_json = ?, updated_at = ? WHERE id = ?`,
          [JSON.stringify(updatedIds), now, groupId]
        );
      }
    }

    await txDb.runAsync(
      `INSERT INTO local_group_members (
        group_id, user_id, user_name, role, joined_at, image_url
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(group_id, user_id) DO UPDATE SET
        user_name = excluded.user_name,
        role = excluded.role,
        image_url = COALESCE(excluded.image_url, local_group_members.image_url)`,
      [groupId, user.uid, user.name, role, now, user.photoUrl ?? null]
    );

    await syncQueue.enqueueInTransaction(
      txDb,
      'group',
      `${groupId}_add_${user.uid}`,
      'ADD_MEMBER',
      {
        groupId,
        groupName,
        user: {
          uid: user.uid,
          name: user.name,
          email: user.email || null,
          photoUrl: user.photoUrl || null,
        },
        role,
      }
    );
  });

  syncQueue.kick();
}

export async function updateMemberRoleLocal(
  groupId: string,
  memberUid: string,
  role: MemberRole
): Promise<void> {
  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `UPDATE local_group_members SET role = ? WHERE group_id = ? AND user_id = ?`,
      [role, groupId, memberUid]
    );

    await syncQueue.enqueueInTransaction(
      txDb,
      'group',
      `${groupId}_role_${memberUid}`,
      'UPDATE_MEMBER_ROLE',
      {
        groupId,
        memberUid,
        role,
      }
    );
  });

  syncQueue.kick();
}

export async function transferOwnershipLocal(
  groupId: string,
  currentAdminUid: string,
  newAdminUid: string
): Promise<void> {
  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `UPDATE local_group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?`,
      [groupId, newAdminUid]
    );
    if (currentAdminUid && currentAdminUid !== newAdminUid) {
      await txDb.runAsync(
        `UPDATE local_group_members SET role = 'member' WHERE group_id = ? AND user_id = ?`,
        [groupId, currentAdminUid]
      );
    }

    await syncQueue.enqueueInTransaction(
      txDb,
      'group',
      `${groupId}_owner_${newAdminUid}`,
      'TRANSFER_OWNERSHIP',
      {
        groupId,
        currentAdminUid,
        newAdminUid,
      }
    );
  });

  syncQueue.kick();
}

/**
 * Removes a member from a group locally.
 */
export async function removeMemberLocal(groupId: string, memberUid: string): Promise<void> {
  const database = await getDatabase();
  const now = Date.now();

  const row = await database.getFirstAsync<LocalGroupRow>(
    `SELECT * FROM local_groups WHERE id = ?`,
    [groupId]
  );
  if (row) {
    const memberIds: string[] = JSON.parse(row.member_ids_json || '[]');
    const updatedMemberIds = memberIds.filter((id) => id !== memberUid);
    await database.runAsync(
      `UPDATE local_groups SET member_ids_json = ?, updated_at = ? WHERE id = ?`,
      [JSON.stringify(updatedMemberIds), now, groupId]
    );
  }

  await database.runAsync(
    `DELETE FROM local_group_members WHERE group_id = ? AND user_id = ?`,
    [groupId, memberUid]
  );
}

/**
 * Leaves a group locally.
 */
export async function leaveGroupLocal(groupId: string, uid: string): Promise<void> {
  const database = await getDatabase();
  const now = Date.now();

  // 1. Soft-delete the group locally so it no longer appears in local_groups for this user
  await database.runAsync(
    `UPDATE local_groups 
     SET is_deleted = 1, updated_at = ? 
     WHERE id = ?`,
    [now, groupId]
  );

  // 2. Remove member from local_groups member_ids_json and local_group_members
  await removeMemberLocal(groupId, uid);

  // 3. Clean up cached local expenses & settlements for this group
  await database.runAsync(
    `DELETE FROM local_expenses WHERE group_id = ?`,
    [groupId]
  );
  await database.runAsync(
    `DELETE FROM local_settlements WHERE group_id = ?`,
    [groupId]
  );
  await database.runAsync(
    `DELETE FROM local_group_budgets WHERE group_id = ?`,
    [groupId]
  );
}

/**
 * Saves remote groups into SQLite cache.
 */
export async function upsertRemoteGroups(remoteGroups: Group[], userId?: string): Promise<void> {
  const database = await getDatabase();

  const localRows = await database.getAllAsync<LocalGroupRow>(
    `SELECT * FROM local_groups`
  );
  const localMap = new Map<string, LocalGroupRow>();
  for (const row of localRows) {
    localMap.set(row.id, row);
  }

  const pendingUpserts: any[][] = [];
  for (const group of remoteGroups) {
    const local = localMap.get(group.id);
    if (local && local.sync_status === 'pending') {
      continue;
    }

    const createdAtMs = group.createdAt.getTime();
    const updatedAtMs = group.updatedAt ? group.updatedAt.getTime() : createdAtMs;
    const memberIdsJson = JSON.stringify(group.memberIds || []);
    const settingsJson = group.settings ? JSON.stringify(group.settings) : null;

    // Change detection: skip SQLite write if nothing has changed
    if (
      local &&
      local.sync_status === 'synced' &&
      local.is_deleted === 0 &&
      local.updated_at === updatedAtMs &&
      local.name === group.name &&
      local.currency === (group.currency || 'INR') &&
      (local.join_code ?? '') === (group.joinCode ?? '') &&
      (local.image_url ?? null) === (group.imageUrl ?? null) &&
      (local.banner_url ?? null) === (group.bannerUrl ?? null) &&
      (local.icon ?? null) === (group.icon ?? null) &&
      (local.settings_json ?? null) === settingsJson &&
      local.member_ids_json === memberIdsJson
    ) {
      continue;
    }

    const isPersonalVal = group.isPersonal || group.type === 'personal' || group.icon === 'personal' ? 1 : 0;
    const groupTypeVal = group.type || group.icon || (isPersonalVal ? 'personal' : 'home');

    pendingUpserts.push([
      group.id,
      group.name,
      group.currency || 'INR',
      group.joinCode,
      group.createdBy,
      createdAtMs,
      group.imageUrl ?? null,
      group.bannerUrl ?? null,
      group.icon ?? null,
      groupTypeVal,
      isPersonalVal,
      memberIdsJson,
      settingsJson,
      updatedAtMs,
    ]);
  }

  // Identify local synced groups that no longer exist on remote
  const idsToSoftDelete: string[] = [];
  if (userId) {
    const remoteIdSet = new Set(remoteGroups.map((g) => g.id));
    const userToken = `"${userId}"`;
    for (const local of localRows) {
      if (
        local.sync_status === 'synced' &&
        local.is_deleted === 0 &&
        !remoteIdSet.has(local.id) &&
        ((typeof local.member_ids_json === 'string' && local.member_ids_json.includes(userToken)) ||
          local.created_by === userId)
      ) {
        idsToSoftDelete.push(local.id);
      }
    }
  }

  if (pendingUpserts.length === 0 && idsToSoftDelete.length === 0) {
    return;
  }

  await runInTransaction(async (txDb) => {
    for (const params of pendingUpserts) {
      await txDb.runAsync(
        `INSERT INTO local_groups (
          id, name, currency, join_code, created_by, created_at, image_url, banner_url, icon, group_type, is_personal, member_ids_json, settings_json, updated_at, sync_status, is_deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          currency = excluded.currency,
          join_code = excluded.join_code,
          image_url = excluded.image_url,
          banner_url = excluded.banner_url,
          icon = excluded.icon,
          group_type = excluded.group_type,
          is_personal = excluded.is_personal,
          member_ids_json = excluded.member_ids_json,
          settings_json = excluded.settings_json,
          updated_at = excluded.updated_at,
          sync_status = 'synced',
          is_deleted = 0
        WHERE local_groups.sync_status != 'pending'
          AND local_groups.updated_at <= excluded.updated_at`,
        params
      );
    }

    if (idsToSoftDelete.length > 0) {
      const now = Date.now();
      for (const deleteId of idsToSoftDelete) {
        await txDb.runAsync(
          `UPDATE local_groups SET is_deleted = 1, updated_at = ? WHERE id = ?`,
          [now, deleteId]
        );
      }
    }
  });
}

/**
 * Updates a user's name and image across all local group memberships in SQLite.
 */
export async function updateLocalMemberProfile(
  userId: string,
  newName?: string,
  newImageUrl?: string
): Promise<void> {
  const database = await getDatabase();
  if (newName && newImageUrl !== undefined) {
    await database.runAsync(
      `UPDATE local_group_members SET user_name = ?, image_url = ? WHERE user_id = ?`,
      [newName, newImageUrl, userId]
    );
  } else if (newName) {
    await database.runAsync(
      `UPDATE local_group_members SET user_name = ? WHERE user_id = ?`,
      [newName, userId]
    );
  } else if (newImageUrl !== undefined) {
    await database.runAsync(
      `UPDATE local_group_members SET image_url = ? WHERE user_id = ?`,
      [newImageUrl, userId]
    );
  }
}

/**
 * Saves remote group members into SQLite cache.
 */
export async function upsertRemoteMembers(groupId: string, members: GroupMember[]): Promise<void> {
  const database = await getDatabase();
  const remoteUserIds = new Set(members.map((m) => m.userId));

  const localMembers = await database.getAllAsync<LocalMemberRow>(
    `SELECT * FROM local_group_members WHERE group_id = ?`,
    [groupId]
  );
  const localMap = new Map<string, LocalMemberRow>();
  for (const lm of localMembers) {
    localMap.set(lm.user_id, lm);
  }

  const pendingParams: any[][] = [];
  for (const member of members) {
    const local = localMap.get(member.userId);
    // Change detection: skip SQLite write if identical
    if (
      local &&
      local.user_name === member.userName &&
      local.role === (member.role || 'member') &&
      (local.image_url ?? null) === (member.imageUrl ?? null)
    ) {
      continue;
    }

    const joinedAtMs = member.joinedAt ? member.joinedAt.getTime() : Date.now();
    pendingParams.push([
      groupId,
      member.userId,
      member.userName,
      member.role || 'member',
      joinedAtMs,
      member.imageUrl ?? null,
    ]);
  }

  const userIdsToDelete: string[] = [];
  for (const local of localMembers) {
    if (!remoteUserIds.has(local.user_id)) {
      userIdsToDelete.push(local.user_id);
    }
  }

  if (pendingParams.length === 0 && userIdsToDelete.length === 0) return;

  await runInTransaction(async (txDb) => {
    for (const params of pendingParams) {
      await txDb.runAsync(
        `INSERT INTO local_group_members (
          group_id, user_id, user_name, role, joined_at, image_url
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(group_id, user_id) DO UPDATE SET
          user_name = excluded.user_name,
          role = excluded.role,
          image_url = excluded.image_url`,
        params
      );
    }

    for (const uid of userIdsToDelete) {
      await txDb.runAsync(
        `DELETE FROM local_group_members WHERE group_id = ? AND user_id = ?`,
        [groupId, uid]
      );
    }
  });
}

