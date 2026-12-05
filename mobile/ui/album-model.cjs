// Activity album (#39; contract ActivityAlbum, proposed). Event photos and place photos stay
// apart; sizes of one photo count once; nothing is padded with generic or generated images.
const f = require('./format.cjs');

const SOURCE = {organizer: 'من المنظّم', provider: 'من الشريك', visitor: 'من الزوار', licensed: 'صورة مرخّصة'};

function edition(e) {
  if (!e || e.current) return null;
  return Number.isInteger(e.year) ? `من نسخة ${e.year}` : 'من نسخة سابقة';
}

function imageView(img) {
  return {
    id: img.id, uri: img.url, thumb: img.thumbUrl, alt: img.alt,
    ratio: img.width / img.height,
    credit: [SOURCE[img.source.kind] ?? null, img.license.attribution].filter(Boolean).join(' · '),
    edition: edition(img.edition),
    downloadable: img.license.download === true,
  };
}

// One entry per contentHash, keeping the largest size.
function distinct(images) {
  const best = new Map();
  for (const img of images ?? []) {
    const prev = best.get(img.contentHash);
    if (!prev || img.width * img.height > prev.width * prev.height) best.set(img.contentHash, img);
  }
  return [...best.values()];
}

function countText(n) {
  if (n === 0) return 'لا صور مرخّصة لهذه الفعالية بعد.';
  if (n >= 3) return null;
  return f.arabicCount(n, {one: 'صورة واحدة متاحة فقط.', two: 'صورتان متاحتان فقط.'});
}

function albumView(album) {
  if (!album) return null;
  const event = distinct(album.eventImages).slice(0, 6).map(imageView);
  const place = distinct(album.placeImages).slice(0, 6).map(imageView);
  return {
    cover: event[0] ?? null,
    event, place,
    title: event.length ? `صور الفعالية (${event.length})` : 'صور الفعالية',
    countNote: countText(event.length),
    placeTitle: 'صور المكان',
    placeNote: 'للمكان عمومًا، لا تمثّل هذه الفعالية.',
  };
}

module.exports = {albumView, distinct};
