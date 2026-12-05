// Device test helper (#36/#21): adds a synthetic trip whose single day is in progress
// right now, so «تأخرتم؟ رتّب بقية اليوم» can be tried on a phone against device:fixture.
// Synthetic data only; refuses anything that is not the fixture server.
//
// Usage (from the repository):
//   node mobile/tools/seed-active-trip.mjs http://127.0.0.1:8788 <token-from-the-fixture-terminal>
// For a LAN TLS server signed by a local CA (e.g. mkcert):
//   NODE_EXTRA_CA_CERTS="$(mkcert -CAROOT)/rootCA.pem" node mobile/tools/seed-active-trip.mjs https://192.168.1.20:8788 <token>
import active from '../active-form.cjs';

const [base, token] = process.argv.slice(2);
if (!base || !token) {
  console.error('الاستخدام: node mobile/tools/seed-active-trip.mjs <عنوان خادم الاختبار> <الرمز المؤقت>');
  process.exit(2);
}
const url = new URL(base);
if (url.port !== '8788') {
  console.error('يُستخدم مع خادم الاختبار على المنفذ 8788 فقط (device:fixture).');
  process.exit(2);
}
const headers = {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'};
const health = await fetch(new URL('/health', url), {headers}).then(r => r.json()).catch(() => null);
if (health?.fixture !== true) {
  console.error('الخادم ليس device:fixture أو لا يمكن الوصول إليه؛ لم يُرسل شيء.');
  process.exit(1);
}
const trip = active.fixtureActiveTrip(Date.now());
trip.destination = 'مدينة اختبار (اصطناعية)';
const response = await fetch(new URL('/trips', url), {method: 'POST', headers, body: JSON.stringify(trip)});
const body = await response.json().catch(() => ({}));
if (!response.ok) {
  console.error(`رفض الخادم الرحلة (${response.status}): ${body.error ?? ''}`);
  process.exit(1);
}
const day = trip.days[0];
console.log(`أُضيفت رحلة اصطناعية جارية الآن: ${body.trip?.id}`);
console.log(`اليوم ${day.date} بتوقيت ${day.zone}، من ${Math.floor(day.start / 60)}:${String(day.start % 60).padStart(2, '0')} إلى ${Math.floor(day.end / 60)}:${String(day.end % 60).padStart(2, '0')} بتوقيت ذلك اليوم.`);
console.log('افتح الواجهة الجديدة ← الآن ← «تأخرتم؟ رتّب بقية اليوم». مكانك: اكتب fixture-station.');
