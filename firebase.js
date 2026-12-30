import { auth, firebaseApp } from './core/firebase-auth.js';
import { accountStorage, selectAccount, storageFor, finishGuestTransfer } from './core/account-storage.js';
import { applyEdits, equalData } from './core/sync-data.js';
import { normalizeWages, schedule2027 } from './domain/wage-history.js';
import { mkds } from './core/dates.js';
import { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged }
                                                      from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, runTransaction, setDoc, deleteDoc, serverTimestamp,
         collection, query, where, getDocs, Timestamp }
                                                      from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { generateShareCode } from './share.js';
import { normLang }          from './translations.js';

// ── Init ──────────────────────────────────────────────────────────────────────
const db          = getFirestore(firebaseApp);
const provider    = new GoogleAuthProvider();

// Keys we sync between localStorage and Firestore
// These must match the localStorage keys used in app.js
const SYNC_KEYS = {
  logs:     'wt4_logs',
  shifts:   'wt4_shifts',
  wages:    'wt4_wages',
  wage2027Handled: 'wt4_mig_wage_2027',
  lang:     'wt4_lang',
  theme:    'wt4_theme',
  weekStart:'wt4_week_start',
  holAuto:  'wt4_hol_auto',
  taxRate:  'wt4_tax_rate',
  dedMode:  'wt4_deduction_mode',
  insurance:'wt4_insurance',
  profile:   'wt4_profile',   // pay profile — joined AFTER merge:true rollout (v46+)
  targetDefaults: 'wt4_target_defaults',
  monthlyTargets: 'wt4_monthly_targets',
  targetSalary: 'wt4_target_salary', // monthly net salary goal (KRW)
};


function readSnapshot() {
  const snapshot = {};
  for (const [field, key] of Object.entries(SYNC_KEYS)) {
    const raw = accountStorage.getItem(key);
    if (raw !== null) snapshot[field] = JSON.parse(raw);
  }
  if (!snapshot.wages && accountStorage.getItem('wt4_wage') !== null) {
    const legacy = JSON.parse(accountStorage.getItem('wt4_wage'));
    snapshot.wages = normalizeWages(null, legacy).wages;
  }
  return snapshot;
}

function cloudSnapshot(data) {
  const snapshot = {};
  for (const field of Object.keys(SYNC_KEYS)) {
    if (data[field] !== undefined && data[field] !== null) snapshot[field] = data[field];
  }
  if ('lang' in snapshot) snapshot.lang = normLang(snapshot.lang);
  return snapshot;
}

function userDoc(uid) { return doc(db, 'users', uid); }

await auth.authStateReady();
const _currentUser = auth.currentUser;
const uid = _currentUser?.uid;
selectAccount(uid);

function prepareAccount() {
  finishGuestTransfer();
  if (!uid || accountStorage.getItem('wt4_account_ready')) return;
  const guest = storageFor(null);
  const hasRecords = guest.getItem('wt4_onboarding') === 'done' ||
    ['wt4_logs', 'wt4_shifts', 'wt4_wage', 'wt4_wages'].some(k => guest.getItem(k) !== null);
  const draft = guest.getItem('wt4_ob_state');
  const onlyDraft = draft && !guest.getItem('wt4_onboarding') &&
    !guest.getItem('wt4_logs') && !guest.getItem('wt4_shifts') && !guest.getItem('wt4_syncedAt');
  if ((hasRecords || draft) && window.confirm(
    'Move the work records and settings saved on this browser into ' +
    (_currentUser.email || uid) + '? Local records on matching dates take precedence. ' +
    'Choose Cancel to keep these records in the signed-out tracker.'
  )) {
    accountStorage.setItem('wt4_sync_dirty', '1');
    localStorage.setItem('shiftr.transfer', uid);
    finishGuestTransfer();
    if (onlyDraft) {
      // A pending wizard is not a set of work records to upload.
      accountStorage.removeItem('wt4_sync_dirty');
      try {
        const setup = JSON.parse(draft);
        if (setup.step === 1) setup.step = 2;
        accountStorage.setItem('wt4_ob_state', JSON.stringify(setup));
      } catch { accountStorage.removeItem('wt4_ob_state'); }
    }
  }
  accountStorage.setItem('wt4_account_ready', '1');
}
if (navigator.locks) await navigator.locks.request('shiftr.guest-transfer', prepareAccount);
else prepareAccount();

let _syncStatus = 'idle';
let _syncTimer;
let retryDelay = 2000;
let syncQueue = Promise.resolve();
let stopping = false;
let resetting = false;
function active() { return uid && !stopping && auth.currentUser?.uid === uid; }
function status(value) {
  _syncStatus = value;
  window._appBridge?.updateSyncUI?.();
}

async function reconcile() {
  if (!active()) return;
  const start = readSnapshot();
  const savedBase = accountStorage.getItem('wt4_sync_base');
  const dirty = accountStorage.getItem('wt4_sync_dirty');
  const base = dirty ? JSON.parse(savedBase || '{}') : start;
  const ref = userDoc(uid);
  const result = await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    if (!active()) throw new Error('Account changed');
    const data = snap.exists() ? snap.data() : {};
    const remote = cloudSnapshot(data);
    const merged = applyEdits(base, start, remote);
    // Decide against the latest timeline inside the transaction. A stale
    // device must never overwrite an increase scheduled on another device.
    const now=new Date();
    const scheduled=!merged.wage2027Handled && schedule2027(merged.wages,
      mkds(now.getFullYear(),now.getMonth(),now.getDate()));
    if(scheduled){
      merged.wages=scheduled;
      merged.wage2027Handled=true;
    }
    if (!equalData(merged, remote)) {
      // Replace the maps atomically so removed dates stay removed.
      // Carry forward fields owned by other versions of the app.
      const document = { ...data, updatedAt: serverTimestamp() };
      for (const key of Object.keys(SYNC_KEYS)) delete document[key];
      tx.set(ref, { ...document, ...merged });
    }
    return { merged, addedIncrease:!!scheduled, hadSetup: !!Object.keys(remote.shifts || {}).length };
  });
  if (!active()) return;
  const current = readSnapshot();
  // Rebase edits made while Firestore was waiting or retrying.
  const next = applyEdits(start, current, result.merged);
  for (const [field, key] of Object.entries(SYNC_KEYS)) {
    if (equalData(current[field], next[field])) continue;
    if (field in next) accountStorage.setItem(key, JSON.stringify(next[field]));
    else accountStorage.removeItem(key);
  }
  accountStorage.setItem('wt4_sync_base', JSON.stringify(result.merged));
  if(result.addedIncrease) accountStorage.setItem('wt4_wage_notice_2027','true');
  accountStorage.setItem('wt4_syncedAt', String(Date.now()));
  if (equalData(next, result.merged)) accountStorage.removeItem('wt4_sync_dirty');
  if (result.hadSetup && !accountStorage.getItem('wt4_onboarding') &&
      !accountStorage.getItem('wt4_cloud_pulled')) {
    const draft = accountStorage.getItem('wt4_ob_state');
    if (draft) {
      const setup = JSON.parse(draft);
      setup.step = 6;
      setup.restored = true;
      accountStorage.setItem('wt4_cloud_pulled', 'true');
      accountStorage.setItem('wt4_ob_state', JSON.stringify(setup));
    } else {
      accountStorage.setItem('wt4_onboarding', 'done');
    }
    if (window._appBridge) { location.reload(); return; }
  }
  if (!equalData(next, current)) window._appBridge?.refreshSyncedData(
    Object.keys(SYNC_KEYS).filter(key=>!equalData(next[key],current[key]))
  );
  if (!equalData(next, result.merged)) scheduleSync();
  else status('synced');
}

function syncNow() {
  if (!active()) return Promise.resolve();
  clearTimeout(_syncTimer);
  if (!navigator.onLine) { status('offline'); return Promise.resolve(); }
  status('pending');
  const run = () => navigator.locks
    ? navigator.locks.request('shiftr.sync.' + uid, reconcile)
    : reconcile();
  syncQueue = syncQueue.then(run).then(() => { retryDelay = 2000; }).catch(error => {
    if (!active()) return;
    console.warn('[firebase] Sync pending:', error.message);
    status(navigator.onLine ? 'pending' : 'offline');
    if (navigator.onLine && ['unavailable', 'aborted', 'deadline-exceeded'].includes(error.code)) {
      clearTimeout(_syncTimer);
      _syncTimer = setTimeout(syncNow, retryDelay);
      retryDelay = Math.min(60000, retryDelay * 2);
    }
  });
  return syncQueue;
}

function scheduleSync() {
  if (!active()) return;
  accountStorage.setItem('wt4_sync_dirty', '1');
  status(navigator.onLine ? 'pending' : 'offline');
  clearTimeout(_syncTimer);
  if (navigator.onLine) _syncTimer = setTimeout(syncNow, 1500);
}

// ── Auth: Sign in with Google ─────────────────────────────────────────────────
async function signInWithGoogle() {
  // Guard: Google auth requires a live network connection.
  if (!navigator.onLine) {
    alert('You\'re offline. Please reconnect to the internet and try signing in again.');
    return;
  }
  try {
    await signInWithPopup(auth, provider);
    // onAuthStateChanged will handle the rest
  } catch(e) {
    if (e.code === 'auth/popup-blocked') {
      alert('Popup was blocked. Please allow popups for this site and try again.');
    } else if (e.code !== 'auth/popup-closed-by-user') {
      console.error('[firebase] Sign-in error:', e);
    }
  }
}

// ── Auth: Sign out ────────────────────────────────────────────────────────────
async function signOutUser() {
  await syncNow();
  await signOut(auth);
}

onAuthStateChanged(auth, user => {
  if ((user?.uid || null) !== (uid || null)) {
    stopping = true;
    clearTimeout(_syncTimer);
    if (!resetting) location.reload();
  }
});
window.addEventListener('online', syncNow);
window.addEventListener('offline', () => status('offline'));

// Restore first-time accounts before the wizard can seed its defaults.
if (uid && !accountStorage.getItem('wt4_sync_base')) await syncNow();
else if (uid) void syncNow();

export async function resetSignedInData(wipeCloud) {
  if (!active()) throw new Error('Account changed');
  clearTimeout(_syncTimer);
  if (!wipeCloud) {
    await syncNow();
    if (accountStorage.getItem('wt4_sync_dirty')) {
      throw new Error('Your latest changes have not synced. Reconnect and retry to keep the cloud copy.');
    }
  }
  stopping = true;
  resetting = true;
  try {
    await syncQueue;
    if (wipeCloud) await deleteDoc(userDoc(uid));
    await signOut(auth);
    for (const key of accountStorage.keys()) accountStorage.removeItem(key);
  } finally {
    stopping = auth.currentUser?.uid !== uid;
    resetting = false;
  }
}

export function currentAccount() { return _currentUser; }

// ── Workplace sharing — transport for share.js envelopes (Phase 6.2) ─────────
// This layer is DUMB on purpose: it moves envelopes between the client and
// shares/{code}, nothing more. All packing, stripping, validation, and
// migration lives in share.js — anything read from shares/ is UNTRUSTED and
// must go through unpackShare() before it is shown or stored. Access control
// lives in firestore.rules (get-only, no enumeration, immutable after create,
// owner-only list/delete).
const SHARE_TTL_DAYS = 180;   // shares are snapshots; stale pay rules expire

// Publish an envelope (from packShare) under a fresh random code.
// Returns { code, expiresAtMs }. Throws 'auth-required' when signed out —
// creating shares needs an accountable owner (rules enforce it server-side).
async function createShare(envelope){
  if(!_currentUser) throw new Error('auth-required');
  let lastErr = null;
  for(let attempt = 0; attempt < 3; attempt++){
    const code = generateShareCode();
    const expiresAt = Timestamp.fromMillis(Date.now() + SHARE_TTL_DAYS * 86400000);
    try{
      await setDoc(doc(db, 'shares', code), {
        ...envelope,                       // fmt, schemaV, profile, name?
        ownerUid: _currentUser.uid,
        createdAt: serverTimestamp(),
        expiresAt,
      });
      return { code, expiresAtMs: expiresAt.toMillis() };
    }catch(e){
      // permission-denied here is either the 1-in-2⁴⁰ code collision (the
      // create-only rule refuses to overwrite) or a rules/payload mismatch;
      // a fresh code retries the former and can't worsen the latter.
      if(e.code === 'permission-denied'){ lastErr = e; continue; }
      throw e;
    }
  }
  throw lastErr;
}

// Fetch one share by CANONICAL code (callers normalize via normalizeShareCode).
// Returns the raw envelope doc or null (missing/expired). No auth required —
// importers are typically brand-new users. Result is UNTRUSTED by contract.
async function fetchShare(code){
  const snap = await getDoc(doc(db, 'shares', code));
  if(!snap.exists()) return null;
  const data = snap.data();
  // Client-side expiry guard — Firestore TTL deletion can lag by hours/days.
  const exp = data.expiresAt?.toMillis?.() ?? 0;
  if(exp && exp < Date.now()) return null;
  return data;
}

// Revoke one of the caller's own shares (rules verify ownership).
async function deleteShare(code){
  if(!_currentUser) throw new Error('auth-required');
  await deleteDoc(doc(db, 'shares', code));
}

// The caller's live shares, for the Settings share list. The ownerUid filter
// is REQUIRED — it is the exact condition firestore.rules' list clause proves,
// so an unfiltered query would be denied, not merely slow.
async function listMyShares(){
  if(!_currentUser) return [];
  const q = query(collection(db, 'shares'), where('ownerUid', '==', _currentUser.uid));
  const snaps = await getDocs(q);
  const now = Date.now();
  return snaps.docs.map(d => {
    const v = d.data();
    return {
      code: d.id,
      name: typeof v.name === 'string' ? v.name : null,
      createdAtMs: v.createdAt?.toMillis?.() ?? 0,
      expiresAtMs: v.expiresAt?.toMillis?.() ?? 0,
    };
  }).filter(s => !s.expiresAtMs || s.expiresAtMs > now);
}

// ── Public API ────────────────────────────────────────────────────────────────
// Exported so app.js can call these without knowing Firebase internals.
// getSyncStatus() — read by app.js during render to show sync badge
function getSyncStatus() { return _syncStatus; }

export {
  signInWithGoogle,
  signOutUser,
  scheduleSync,      // call after any data mutation
  getSyncStatus,     // read current sync status for header badge
  createShare,       // publish a share envelope → { code, expiresAtMs }
  fetchShare,        // code → raw envelope (UNTRUSTED — run unpackShare)
  deleteShare,       // revoke one of the caller's shares
  listMyShares,      // the caller's live shares for the Settings list
};
