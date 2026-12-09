// The development connection remembered on the device (#306), so a dev build opens the new
// shell directly after the first connection. One small file in the app's private document
// directory (OS sandbox), removed when the traveler leaves the shell with «خروج».
// Traveler builds never use it: their session comes from production sign-in (#19).
import {Platform} from 'react-native';
import {Directory, File, Paths} from 'expo-file-system';

let memory = null;// web preview / tests: no persistent storage

function file() {
  const dir = new Directory(Paths.document, 'session');
  if (!dir.exists) dir.create({intermediates: true});
  return new File(dir, 'dev.json');
}

export function loadDevSession() {
  try {
    if (Platform.OS === 'web') return memory;
    const f = file();
    return f.exists ? f.textSync() : null;
  } catch {
    return null;
  }
}

export function saveDevSession(text) {
  try {
    if (Platform.OS === 'web') memory = text;
    else file().write(text);
  } catch {
    // storage unavailable: the next launch shows the connection screen again
  }
}

export function clearDevSession() {
  try {
    if (Platform.OS === 'web') memory = null;
    else {
      const f = file();
      if (f.exists) f.delete();
    }
  } catch {
    // nothing stored, or storage unavailable
  }
}
