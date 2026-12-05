// Hands the traveler their export (#30): a JSON file they save or send themselves.
// Native: written to the app cache, then the system share sheet; nothing is uploaded by us.
// Web: a browser download. The copy in the cache is replaced on the next export.
import {Platform} from 'react-native';
import {File, Paths} from 'expo-file-system';
import * as Sharing from 'expo-sharing';

export function exportFileName(data) {
  const day = String(data?.generatedAt ?? '').slice(0, 10) || 'export';
  return `rihla-data-${day}.json`;
}

export async function saveExport(data) {
  const name = exportFileName(data);
  const text = JSON.stringify(data, null, 2);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(text);
  if (!(await Sharing.isAvailableAsync())) throw new Error('لا يدعم هذا الجهاز مشاركة الملفات.');
  await Sharing.shareAsync(file.uri, {mimeType: 'application/json', dialogTitle: 'نسخة بياناتي من رِحلة', UTI: 'public.json'});
}
