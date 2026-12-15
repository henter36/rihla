// Per-account storage for the offline copy (issue #29). Files live in the app's
// private document directory (OS sandbox + default data protection). The account
// key is a SHA-256 of server + credential, so copies never cross accounts.
import {Platform} from 'react-native';
import * as Crypto from 'expo-crypto';
import {Directory, File, Paths} from 'expo-file-system';

const memory = new Map();// web preview / tests: no persistent storage

async function accountKey(base, token) {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${base}\n${token}`);
}

function fileFor(key, kind) {
  const dir = new Directory(Paths.document, 'offline');
  if (!dir.exists) dir.create({intermediates: true});
  return new File(dir, `${key}.${kind}.json`);
}

function readText(key, kind) {
  if (Platform.OS === 'web') return memory.get(`${key}.${kind}`) ?? null;
  const f = fileFor(key, kind);
  return f.exists ? f.textSync() : null;
}

function writeText(key, kind, text) {
  if (Platform.OS === 'web') {
    memory.set(`${key}.${kind}`, text);
    return;
  }
  fileFor(key, kind).write(text);
}

function remove(key, kind) {
  if (Platform.OS === 'web') {
    memory.delete(`${key}.${kind}`);
    return;
  }
  const f = fileFor(key, kind);
  if (f.exists) f.delete();
}

export async function openOfflineStore({base, token}) {
  const key = await accountKey(base, token);
  return {
    optedIn: () => readText(key, 'optin') === 'true',
    setOptIn(value) {
      if (value) writeText(key, 'optin', 'true');
      else {
        remove(key, 'optin');
        remove(key, 'snapshot');
      }
    },
    load: () => readText(key, 'snapshot'),
    save: text => writeText(key, 'snapshot', text),
    // A new trip still being built (#320): request ID and destination; for a flexible plan also the
    // exact request sent, so it is read back as it was (60 minutes). Not the offline copy.
    loadPending: () => readText(key, 'pending'),
    savePending: text => writeText(key, 'pending', text),
    clearPending: () => remove(key, 'pending'),
    // What the traveler ticked in «ما يهمّك الآن» (#411), kept whether or not the offline copy is on.
    loadChecks: () => readText(key, 'checks'),
    saveChecks: text => writeText(key, 'checks', text),
    clear() {
      remove(key, 'snapshot');
      remove(key, 'optin');
      remove(key, 'pending');
      remove(key, 'checks');
    },
  };
}
