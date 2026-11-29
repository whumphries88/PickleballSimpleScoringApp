// Firebase browser modules; this file is served directly by GitHub Pages.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';
import { getFirestore, collection, doc, getDoc, onSnapshot, writeBatch, getDocs, setDoc, runTransaction } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js';

const app = initializeApp({
  apiKey: 'AIzaSyALKkRqv8Ezv94AVYoMwfJbRi-muI-hkgw',
  authDomain: 'pickle-pae-dev.firebaseapp.com',
  projectId: 'pickle-pae-dev',
  storageBucket: 'pickle-pae-dev.firebasestorage.app',
  messagingSenderId: '489379105508',
  appId: '1:489379105508:web:38ad41ea902082e568baf1'
});
const auth = getAuth(app);
const db = getFirestore(app);
const GROUP = 'pickle-pae';
const BOOTSTRAP_UID = 'HPB6Eu4m6JT5AOMX6MqxpbP2XfE2';
const BOOTSTRAP_MODE = new URLSearchParams(location.search).get('setup') === '1';
const base = ['groups', GROUP];
const provider = new GoogleAuthProvider();
const button = document.getElementById('auth-button');
const status = document.getElementById('auth-status');
const gate = document.getElementById('cloud-gate');
const tools = document.getElementById('cloud-tools');
const syncLabel = document.getElementById('cloud-sync');
const importButton = document.getElementById('cloud-import-button');
const importFile = document.getElementById('cloud-import-file');
const bridge = window.PickleAppBridge;
let unsubscribers = [];
let current = null;
let ready = false;
let busy = false;
let pending = Promise.resolve();
let lastCloud = null;
let snapshots = { players: null, sessions: null, games: null, settings: null };
const collections = ['players', 'sessions', 'games'];
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const clone = value => JSON.parse(JSON.stringify(value));
const groupDoc = (...segments) => doc(db, ...base, ...segments);

function lock(message) {
  ready = false;
  bridge.disableCloud();
  document.body.classList.remove('cloud-unlocked');
  tools.hidden = true;
  gate.textContent = message;
}
window.PickleCloud = { lock, writeChanges };

function cleanData(data) {
  return { players: data.players || [], sessions: data.sessions || [], games: data.games || [], settings: data.settings || { scale: 1.5, rankBy: 'total' } };
}
function fromSnapshots() {
  return cleanData({
    players: snapshots.players.docs.map(d => d.data()),
    sessions: snapshots.sessions.docs.map(d => d.data()),
    games: snapshots.games.docs.map(d => d.data()),
    settings: snapshots.settings.exists() ? snapshots.settings.data() : undefined
  });
}
function updateCloud() {
  if (Object.values(snapshots).some(s => !s)) return;
  const next = fromSnapshots();
  lastCloud = clone(next);
  if (!ready) {
    bridge.applyCloud(next);
    ready = true;
    document.body.classList.add('cloud-unlocked');
    tools.hidden = false;
    syncLabel.textContent = 'Cloud connected';
    importButton.hidden = current?.role !== 'admin';
  } else {
    // Wait for outstanding writes before applying server changes so pending edits
    // are not accidentally overwritten by an older listener snapshot.
    bridge.whenIdle().then(() => pending).then(() => {
      if (!ready) return;
      bridge.applyCloud(lastCloud);
      syncLabel.textContent = 'Cloud connected';
    });
  }
}
function startListeners() {
  for (const name of collections) {
    unsubscribers.push(onSnapshot(collection(db, ...base, name), snap => {
      snapshots[name] = snap;
      updateCloud();
    }, error => lock('Cannot read shared ' + name + ': ' + error.message)));
  }
  unsubscribers.push(onSnapshot(groupDoc('settings','shared'), snap => {
    snapshots.settings = snap;
    updateCloud();
  }, error => lock('Cannot read shared settings: ' + error.message)));
}
async function writeChanges(before, after) {
  if (!ready || !auth.currentUser) throw new Error('Not connected to the shared database');
  syncLabel.textContent = 'Saving…';
  const operations = [];
  for (const name of collections) {
    const old = new Map((before[name] || []).map(item => [item.id, item]));
    const next = new Map((after[name] || []).map(item => [item.id, item]));
    for (const [id, value] of next) {
      if (!equal(old.get(id), value)) operations.push({type:'set', ref:groupDoc(name,id), value});
    }
    for (const id of old.keys()) {
      if (!next.has(id)) operations.push({type:'delete', ref:groupDoc(name,id)});
    }
  }
  if (!equal(before.settings, after.settings)) operations.push({type:'set', ref:groupDoc('settings','shared'), value:after.settings});
  if (!operations.length) return;
  // Firestore write batches are limited to 500 operations.
  if (operations.length > 450) throw new Error('Too many changes at once; use the admin importer');
  const batch = writeBatch(db);
  for (const op of operations) op.type === 'delete' ? batch.delete(op.ref) : batch.set(op.ref, op.value);
  const write = pending.then(() => batch.commit());
  pending = write;
  await write;
  syncLabel.textContent = 'Cloud connected';
}
function reset() {
  unsubscribers.forEach(unsub => unsub());
  unsubscribers = [];
  snapshots = { players: null, sessions: null, games: null, settings: null };
  lastCloud = null;
  current = null;
  pending = Promise.resolve();
  lock('Sign in with an approved Google account to load shared scores.');
}
async function handleUser(user) {
  reset();
  button.disabled = false;
  button.textContent = user ? 'Sign out' : 'Google sign-in';
  status.textContent = user ? (user.displayName || user.email || 'Signed in') : 'Not signed in';
  if (!user) return;
  gate.textContent = 'Checking group membership…';
  try {
    if (BOOTSTRAP_MODE) {
      if (user.uid !== BOOTSTRAP_UID) {
        lock('Setup is only permitted for the designated administrator.');
        return;
      }
      gate.textContent = 'Initializing group…';
      try {
        // Only the exact UID can create its own first membership, as enforced by rules.
        const membershipRef = groupDoc('members', user.uid);
        const existing = await getDoc(membershipRef);
        if (!existing.exists()) {
          await setDoc(membershipRef, {
            role: 'admin',
            name: user.displayName || 'Administrator',
            email: user.email || ''
          });
        } else if (existing.data().role !== 'admin') {
          throw new Error('Existing membership is not admin; setup will not overwrite it.');
        }
        const groupRef = doc(db, ...base);
        if (!(await getDoc(groupRef)).exists()) {
          await setDoc(groupRef, { name: 'Pickle PAE' });
        }
        const settingsRef = groupDoc('settings', 'shared');
        if (!(await getDoc(settingsRef)).exists()) {
          await setDoc(settingsRef, { scale: 1.5, rankBy: 'total' });
        }
        gate.textContent = 'Setup complete. Loading shared scores…';
        history.replaceState(null, '', location.pathname);
      } catch (error) {
        console.error('Bootstrap failed', error);
        lock('Setup failed: ' + error.message);
        return;
      }
    }
    const member = await getDoc(groupDoc('members',user.uid));
    if (auth.currentUser?.uid !== user.uid) return;
    if (!member.exists() || !['admin','editor'].includes(member.data().role)) {
      gate.textContent = `Account not approved. Ask the group admin to add your Firebase UID: ${user.uid}`;
      return;
    }
    current = { uid:user.uid, role:member.data().role };
    gate.textContent = 'Loading shared scores…';
    startListeners();
  } catch (error) {
    console.error(error);
    lock('Membership check failed: ' + error.message);
  }
}
button.disabled = true;
onAuthStateChanged(auth, handleUser, error => lock('Authentication failed: ' + error.message));
button.addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  button.disabled = true;
  try {
    if (auth.currentUser) await signOut(auth);
    else await signInWithPopup(auth, provider);
  } catch (error) {
    if (!['auth/popup-closed-by-user','auth/cancelled-popup-request'].includes(error.code)) {
      gate.textContent = 'Google sign-in failed: ' + error.message;
    }
  } finally { busy = false; button.disabled = false; }
});

// Admin-only, additive import: preflight collisions, then create records with
// deterministic original IDs. Existing records are never overwritten or deleted.
importButton.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file || !ready || current?.role !== 'admin') return;
  try {
    const raw = JSON.parse(await file.text());
    const normalized = bridge.previewImport(raw);
    const existing = await Promise.all(collections.map(n => getDocs(collection(db, ...base, n))));
    const existingIds = Object.fromEntries(collections.map((n,i) => [n,new Set(existing[i].docs.map(d => d.id))]));
    const counts = collections.map(n => `${normalized[n].length} ${n} (${normalized[n].filter(x => existingIds[n].has(x.id)).length} existing IDs)`);
    if (!confirm(`Import ${file.name}?\n${counts.join('\n')}\n\nExisting IDs will be skipped, never replaced. New IDs will be added. Continue?`)) return;
    const operations = [];
    for (const n of collections) for (const item of normalized[n]) {
      if (!existingIds[n].has(item.id)) operations.push({ ref:groupDoc(n,item.id), value:item });
    }
    // Transactions ensure a concurrent import cannot overwrite a document.
    // For small recreational groups this per-document approach is adequate.
    let added = 0;
    for (const op of operations) {
      await runTransaction(db, async tx => {
        const old = await tx.get(op.ref);
        if (!old.exists()) { tx.set(op.ref, op.value); added++; }
      });
    }
    alert(`Imported ${added} new records. Existing records were not overwritten. Shared settings were left unchanged.`);
  } catch (error) {
    console.error(error);
    alert('Import stopped: ' + error.message + '. Earlier successful additions may remain; repeating the import is safe.');
  }
});
