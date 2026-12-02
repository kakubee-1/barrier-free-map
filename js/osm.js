'use strict';
/* =========================================================
   データの取得と整理
   - 場所の検索：Nominatim（OpenStreetMap）→ 国土地理院
   - 施設の検索：Overpass API（「探す」1回につき1回だけ）
   ========================================================= */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function distM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`);

async function getJSON(url, opt) {
  const r = await fetch(url, opt);
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

/* ---------- 場所の検索 ---------- */
let lastNominatim = 0;
async function nominatim(q, jpOnly) {
  const wait = 1100 - (Date.now() - lastNominatim); // 利用ルール：1秒に1回まで
  if (wait > 0) await sleep(wait);
  lastNominatim = Date.now();
  const p = { q, format: 'jsonv2', limit: '8', addressdetails: '1', 'accept-language': 'ja' };
  if (jpOnly) p.countrycodes = 'jp';
  const j = await getJSON('https://nominatim.openstreetmap.org/search?' + new URLSearchParams(p));
  return j.map((x) => {
    const a = x.address || {};
    const area = [a.province || a.state, a.city || a.town || a.village || a.county, a.city_district || a.suburb].filter(Boolean);
    return {
      lat: +x.lat, lng: +x.lon,
      title: x.name || x.display_name.split(',')[0],
      sub: [...new Set(area)].join(' ') || x.display_name.split(',').slice(1, 3).join(' '),
    };
  });
}
async function gsiSearch(q) {
  const j = await getJSON('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(q));
  return j.slice(0, 5).map((x) => ({ lat: x.geometry.coordinates[1], lng: x.geometry.coordinates[0], title: x.properties.title, sub: '国土地理院' }));
}
// 同じ名前で近い（駅の建物・ホーム・駅前広場など）候補は1つにまとめる
function dedupePlaces(list) {
  const out = [];
  for (const c of list) {
    c.base = c.title.split(/[;；(（]/)[0].trim(); // 「東京駅;日本橋口」「東京駅(改札外)」→「東京駅」
    c.title = c.title.replace(/;/g, ' ');
    if (!out.some((o) => o.base === c.base && distM(o, c) < 800)) out.push(c);
  }
  return out;
}
// 国内 → 地理院（住所に強い）→ 海外も含めて、の順に探す
async function findPlaces(q) {
  const tries = [() => nominatim(q, true), () => gsiSearch(q), () => nominatim(q, false)];
  for (const t of tries) {
    try { const r = await t(); if (r.length) return dedupePlaces(r).slice(0, 5); } catch (e) { console.warn('geocode', e); }
  }
  return [];
}

/* ---------- 施設の検索（Overpass） ---------- */
const OVERPASS = [
  // 公開されている無料のOverpassサーバー（失敗したときだけ交互に聞き直す）
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter', // VK Maps 提供（応答が速い）
  'https://overpass-api.de/api/interpreter',                 // 本家（混み合うことが多い）
];
const OK = '^(yes|limited|designated)$';
const FOOD = '^(restaurant|cafe|fast_food|food_court)$';

function buildQuery(c, r) {
  const a = `(around:${r},${c.lat.toFixed(6)},${c.lng.toFixed(6)})`;
  // 3種類を1つのクエリにまとめる
  return `[out:json][timeout:30];
(
  nwr${a}["amenity"="toilets"]["wheelchair"~"${OK}"];
  nwr${a}["toilets:wheelchair"~"${OK}"];
  nwr${a}["amenity"="parking"]["access"!~"^(private|no|customers_only)$"];
  nwr${a}["amenity"="parking_space"]["parking_space"="disabled"];
  nwr${a}["amenity"~"${FOOD}"]["wheelchair"~"${OK}"];
);
out tags center;`;
}

// 失敗したときだけ、待ち時間をのばしながら（サーバーの案内どおり）2つのサーバーに交互に聞き直す。最大5回
const RETRY_WAIT = [0, 1500, 3000, 6000, 10000];

async function overpass(c, r, onRetry) {
  const body = new URLSearchParams({ data: buildQuery(c, r) });
  let lastErr;
  for (const [i, wait] of RETRY_WAIT.entries()) {
    const url = OVERPASS[i % OVERPASS.length];
    if (i > 0) {
      if (onRetry) onRetry(i + 1, RETRY_WAIT.length);
      await sleep(wait);
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000);
    try {
      const j = await getJSON(url, { method: 'POST', body, signal: ctl.signal });
      if (j.remark && /runtime error/i.test(j.remark) && !(j.elements || []).length) throw new Error(j.remark);
      return j.elements || [];
    } catch (e) {
      lastErr = e; console.warn('overpass', url, e.message);
      // 混雑・一時的な不調（429・5xx・時間切れ・通信エラー）のときだけ聞き直す
      const retryable = !e.status || e.status === 429 || e.status >= 500;
      if (!retryable) break;
    } finally { clearTimeout(timer); }
  }
  throw lastErr;
}

/* ---------- 整理：種類分け・表示用の情報づくり ---------- */
const CUISINE = {
  japanese: '和食', ramen: 'ラーメン', sushi: '寿司', udon: 'うどん', soba: 'そば', noodle: '麺類', curry: 'カレー',
  burger: 'ハンバーガー', pizza: 'ピザ', italian: 'イタリアン', french: 'フレンチ', chinese: '中華', korean: '韓国料理',
  coffee_shop: 'コーヒー', cafe: 'カフェ', cake: 'ケーキ', bakery: 'パン', donut: 'ドーナツ', ice_cream: 'アイス',
  yakiniku: '焼肉', yakitori: '焼き鳥', tonkatsu: 'とんかつ', tempura: '天ぷら', okonomiyaki: 'お好み焼き',
  takoyaki: 'たこ焼き', seafood: '海鮮', fish: '魚料理', steak_house: 'ステーキ', steak: 'ステーキ', western: '洋食',
  sandwich: 'サンドイッチ', chicken: 'チキン', fried_chicken: 'からあげ', beef_bowl: '牛丼', donburi: '丼もの',
  regional: '郷土料理', indian: 'インド料理', thai: 'タイ料理', vietnamese: 'ベトナム料理', asian: 'アジア料理',
  family: 'ファミレス', buffet: 'バイキング', kaiseki: '会席', izakaya: '居酒屋', tea: 'お茶', dessert: 'スイーツ',
};
const FOOD_LABEL = { restaurant: 'レストラン', cafe: 'カフェ', fast_food: 'ファストフード', food_court: 'フードコート' };
const PARK_TYPE = { surface: '平面', 'multi-storey': '立体', underground: '地下', rooftop: '屋上', street_side: '路上', lane: '路上' };

const isYes = (v) => /^(yes|designated)$/.test(v || '');
const isOk = (v) => /^(yes|limited|designated)$/.test(v || '');

function hoursJa(s) {
  if (!s) return '';
  if (s.trim() === '24/7') return '24時間';
  const d = { Mo: '月', Tu: '火', We: '水', Th: '木', Fr: '金', Sa: '土', Su: '日', PH: '祝' };
  return s.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, (m) => d[m])
    .replace(/\boff\b|\bclosed\b/gi, '休み').replace(/;\s*/g, '／').replace(/,\s*/g, '・');
}

function placeKindJa(t) {
  if (t.railway === 'station' || t.public_transport === 'station' || t.station) return '駅';
  if (t.shop === 'convenience') return 'コンビニ';
  if (t.shop === 'mall' || t.shop === 'department_store') return '商業施設';
  if (t.shop) return 'お店';
  if (t.amenity === 'townhall') return '役所';
  if (t.amenity === 'fuel') return 'ガソリンスタンド';
  if (t.tourism) return '観光施設';
  if (t.leisure === 'park') return '公園';
  if (t.amenity && FOOD_LABEL[t.amenity]) return 'お店';
  return '施設';
}

// OSMの要素 → 表示用のデータ（対象外なら null）
function classify(el, center) {
  const t = el.tags || {};
  const lat = el.lat ?? (el.center && el.center.lat), lng = el.lon ?? (el.center && el.center.lon);
  if (lat == null || lng == null) return null;
  const name = t['name:ja'] || t.name || '';
  const p = {
    id: `${el.type}/${el.id}`, osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    lat, lng, dist: distM(center, { lat, lng }), name, tags: [], hours: hoursJa(t.opening_hours),
    phone: t.phone || t['contact:phone'] || '', web: t.website || t['contact:website'] || '', level: 0,
  };
  const status = (v) => (v === 'limited' ? ['some', '△ 一部OK'] : ['good', '◎ 車いすでOK']);

  // 🍴 飲食店
  if (FOOD_LABEL[t.amenity]) {
    if (isOk(t.wheelchair)) {
      p.kind = 'food';
      p.name = name || FOOD_LABEL[t.amenity];
      p.level = t.wheelchair === 'limited' ? 1 : 2;
      p.tags.push(status(t.wheelchair));
      if (isYes(t['toilets:wheelchair'])) p.tags.push(['good', '🚻 店内に車いすトイレ']);
      const cu = (t.cuisine || '').split(';').map((x) => CUISINE[x.trim()]).filter(Boolean);
      p.sub = [FOOD_LABEL[t.amenity], ...cu.slice(0, 2)].join('・');
      if (t.smoking === 'no') p.tags.push(['', '🚭 禁煙']);
      return p;
    }
    if (!isOk(t['toilets:wheelchair'])) return null;
    // 入口は未確認だが、車いすトイレがあるお店 → トイレとして出す
  }

  // 🅿️ 駐車場
  if (t.amenity === 'parking' || t.amenity === 'parking_space') {
    p.kind = 'parking';
    const dis = t['capacity:disabled'];
    const hasDis = t.parking_space === 'disabled' || isYes(t.wheelchair) || (dis && dis !== 'no' && dis !== '0');
    if (t.amenity === 'parking_space') {
      p.name = name || '車いす用の駐車スペース';
      p.sub = '駐車スペース';
    } else {
      const type = PARK_TYPE[t.parking];
      p.name = name || (type ? `駐車場（${type}）` : '駐車場');
      p.sub = name ? ['駐車場', type].filter(Boolean).join('・') : '';
    }
    if (hasDis) {
      p.level = 2;
      p.tags.push(['good', '♿ 車いす用区画あり' + (/^\d+$/.test(dis || '') ? `（${dis}台）` : '')]);
    } else if (t.wheelchair === 'limited') {
      p.level = 1; p.tags.push(['some', '△ 車いすは一部OK']);
    }
    if (/^\d+$/.test(t.capacity || '')) p.tags.push(['', `${t.capacity}台`]);
    if (t.fee === 'no') p.tags.push(['', '無料']);
    else if (t.fee === 'yes') p.tags.push(['', '有料']);
    if (t.maxheight) p.tags.push(['', `高さ制限 ${t.maxheight}m`.replace('mm', 'm')]);
    if (t.access === 'customers') p.tags.push(['', '利用者専用']);
    return p;
  }

  // 🚻 トイレ
  if (t.amenity === 'toilets' ? isOk(t.wheelchair) || isOk(t['toilets:wheelchair']) : isOk(t['toilets:wheelchair'])) {
    p.kind = 'toilet';
    const v = t.amenity === 'toilets' ? (isOk(t['toilets:wheelchair']) ? t['toilets:wheelchair'] : t.wheelchair) : t['toilets:wheelchair'];
    p.level = v === 'limited' ? 1 : 2;
    p.tags.push(v === 'limited' ? ['some', '△ 一部OK'] : ['good', '◎ 車いすで使える']);
    if (t.amenity === 'toilets') {
      p.name = name || '公衆トイレ';
      p.sub = name ? 'トイレ' : '';
      if (t.fee === 'no') p.tags.push(['', '無料']);
      else if (t.fee === 'yes') p.tags.push(['', '有料']);
    } else {
      const k = placeKindJa(t);
      p.name = name ? `${name}` : `${k}のトイレ`;
      p.sub = `${k}の中のトイレ`;
      if (k === 'お店' || k === 'コンビニ') p.tags.push(['', 'お店を利用するときに']);
    }
    if (isYes(t.changing_table) || isYes(t['changing_table:wheelchair'])) p.tags.push(['', '👶 おむつ替え台']);
    if (/ostomy|オストメイト/i.test(JSON.stringify(t))) p.tags.push(['', 'オストメイト対応']);
    if (t.level && /^-?\d+$/.test(t.level)) p.tags.push(['', +t.level < 0 ? `地下${-t.level}階` : `${+t.level + 1}階`]);
    return p;
  }
  return null;
}

function organize(elements, center, radius) {
  const seen = new Set(), out = [];
  for (const el of elements) {
    const p = classify(el, center);
    if (!p || seen.has(p.id) || p.dist > radius * 1.05) continue;
    seen.add(p.id); out.push(p);
  }
  return out.sort((a, b) => a.dist - b.dist);
}
