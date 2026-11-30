const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
if (JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).name !== 'loopcat') throw new Error('Wrong application.');
const rows = [
  ['native.saved', 'File saved and verified.', 'Dosya kaydedildi ve doğrulandı.', 'S’ha desat i verificat el fitxer.'],
  ['native.download', 'File download requested. Check the downloaded file.', 'Dosya indirme isteği gönderildi. İndirilen dosyayı kontrol edin.', 'S’ha sol·licitat la baixada del fitxer. Comproveu el fitxer baixat.'],
  ['worker.cancelled', 'Package operation canceled', 'Paket işlemi iptal edildi', 'S’ha cancel·lat l’operació del paquet'],
  ['worker.retry', 'Package worker stopped responding. Retry the operation.', 'Paket işleyicisi yanıt vermiyor. İşlemi yeniden deneyin.', 'El procés del paquet ha deixat de respondre. Torneu a provar l’operació.'],
  ['copy.source', 'The copied document source changed.', 'Kopyalanan belgenin kaynağı değişti.', 'Ha canviat l’original del document copiat.'],
  ['recovery.update', 'Update Loopcat to restore this translation-package backup.', 'Bu çeviri paketi yedeğini geri yüklemek için Loopcat’i güncelleyin.', 'Actualitzeu el Loopcat per restaurar aquesta còpia de seguretat del paquet de traducció.'],
];
const sourceFile = path.join(root, 'i18n/source.en-US.json');
const source = JSON.parse(fs.readFileSync(sourceFile, 'utf8'));
const catalogs = ['en-US', 'tr-TR', 'ca-ES', 'es-ES', 'ar'].map(locale => {
  const file = path.join(root, 'i18n/locales', locale + '.json');
  return { file, value: JSON.parse(fs.readFileSync(file, 'utf8')) };
});
for (const [id, english, turkish, catalan] of rows) {
  const key = Object.keys(source.messages).find(key => source.messages[key].message === english) || 'packages.' + id;
  source.messages[key] ||= { message: english, description: 'Translation package exchange and recovery.', locations: ['src/features/assignments/package-exchange-client.js'] };
  [english, turkish, catalan].forEach((value, index) => { catalogs[index].value.messages[key] = value; });
  // Existing additional locales keep an explicit English fallback until localized.
  for (const catalog of catalogs.slice(3)) catalog.value.messages[key] ||= english;
}
fs.writeFileSync(sourceFile, JSON.stringify(source, null, 2) + '\n');
for (const catalog of catalogs) fs.writeFileSync(catalog.file, JSON.stringify(catalog.value, null, 2) + '\n');
console.log('Registered package exchange messages in English, Turkish and Catalan.');
