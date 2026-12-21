// Guest data keeps the original key names. A signed-in tab uses one fixed
// namespace for its lifetime, so even a late event cannot write into another UID.
export function storageFor(uid) {
  const prefix = uid ? 'shiftr.account.' + encodeURIComponent(uid) + ':' : '';
  return {
    getItem: key => localStorage.getItem(prefix + key),
    setItem: (key, value) => localStorage.setItem(prefix + key, value),
    removeItem: key => localStorage.removeItem(prefix + key),
    keys: () => Object.keys(localStorage)
      .filter(key => key.startsWith(prefix + 'wt4_') || key.startsWith(prefix + 'wt3_'))
      .map(key => key.slice(prefix.length)),
  };
}

export let accountStorage = storageFor(null);
export function selectAccount(uid) {
  accountStorage = storageFor(uid);
}

export function isHolidayCache(key) {
  return /^wt4_(gov_|hol_(ko_)?)[0-9]{4}$/.test(key);
}

// Record consent before copying. A quota error or interrupted move can then
// resume to the same account before any guest data is displayed or offered.
export function finishGuestTransfer() {
  const uid = localStorage.getItem('shiftr.transfer');
  if (!uid) return;
  const guest = storageFor(null);
  const target = storageFor(uid);
  target.setItem('wt4_sync_dirty', '1');
  for (const key of guest.keys().filter(key => !isHolidayCache(key))) {
    if (!['wt4_syncedAt', 'wt4_cloud_pulled', 'wt4_sync_base', 'wt4_sync_dirty', 'wt4_account_ready'].includes(key)) {
      target.setItem(key, guest.getItem(key));
    }
    guest.removeItem(key);
  }
  localStorage.removeItem('shiftr.transfer');
}
