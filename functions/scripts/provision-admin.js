#!/usr/bin/env node
'use strict';

/**
 * Trusted Firebase Admin SDK Custom Claim provisioning CLI.
 * Grants or revokes `{ admin: true }` custom claims on Firebase Authentication users
 * (never stored or granted via client-editable Firestore documents).
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json node functions/scripts/provision-admin.js --email owner@example.com
 *   node functions/scripts/provision-admin.js --uid <uid> --revoke
 *   node functions/scripts/provision-admin.js --list
 */

const admin = require('firebase-admin');
const { countAdminUsers } = require('../adminAuth');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--email') args.email = argv[++i];
    else if (k === '--uid') args.uid = argv[++i];
    else if (k === '--revoke') args.revoke = true;
    else if (k === '--list') args.list = true;
    else if (k === '--project') args.project = argv[++i];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const projectId = args.project || process.env.GCLOUD_PROJECT || 'money-manager-b394e';

  admin.initializeApp({ projectId });
  const authAdmin = admin.auth();

  if (args.list) {
    const { adminCount, adminUids } = await countAdminUsers(authAdmin);
    console.log(`Active admins (${adminCount}):`, adminUids);
    return;
  }

  if (!args.email && !args.uid) {
    console.error('Provide --email <email> or --uid <uid> (or --list)');
    process.exit(1);
  }

  const targetUser = args.email
    ? await authAdmin.getUserByEmail(args.email.trim())
    : await authAdmin.getUser(args.uid.trim());

  const currentClaims = targetUser.customClaims || {};

  if (args.revoke) {
    const { adminCount } = await countAdminUsers(authAdmin);
    if (currentClaims.admin === true && adminCount <= 1) {
      console.error('Blocked: cannot revoke the last active administrator account.');
      process.exit(1);
    }
    const { admin: _removed, ...rest } = currentClaims;
    await authAdmin.setCustomUserClaims(targetUser.uid, rest);
    await authAdmin.revokeRefreshTokens(targetUser.uid);
    console.log(`Revoked admin claim for ${targetUser.email || targetUser.uid} (${targetUser.uid}).`);
  } else {
    await authAdmin.setCustomUserClaims(targetUser.uid, {
      ...currentClaims,
      admin: true,
    });
    console.log(`Granted { admin: true } custom claim to ${targetUser.email || targetUser.uid} (${targetUser.uid}).`);
    console.log('The user must sign out/in or call user.getIdTokenResult(true) to pick up the refreshed claim.');
  }
}

main().catch((err) => {
  console.error('provision-admin error:', err?.message || err);
  process.exit(1);
});
