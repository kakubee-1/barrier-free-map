'use strict';
/* =========================================================
   画面の動き：場所を決める → 「探す」で1回だけ検索 → 地図とリスト
   ========================================================= */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const KINDS = {
  toilet: { icon: '🚻', label: 'トイレ', color: '#2563eb', travel: 'walking' },
  parking: { icon: '🅿️', label: '駐車場', color: '#7c3aed', travel: 'driving' },
  food: { icon: '🍴', label: '飲食店', color: '#ea580c', travel: 'walking' },
};
const PAGE = 60; // リストは60件ずつ表示

const state = {
  radius: +(localStorage.getItem('bf-radius') || 1000),
  center: null,        // { lat, lng, title }
  places: [],
  tab: 'all',
  onlyBest: false,
  shown: PAGE,
  busy: false,
  lastKey: '', lastAt: 0,
};

/* ---------- 地図 ---------- */
const inJapan = (c) => c.lat > 20 && c.lat < 46 && c.lng > 122 && c.lng < 154;
const map = window.L ? L.map('map', { zoomSnap: 0.5, tap: true }).setView([35.681, 139.767], 13) : null;
let baseLayer = null, markerLayer = null, circle = null, centerMark = null, markers = {};
const OSM_ATTR = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';

function setBase(c) {
  if (!map) return;
  const jp = !c || inJapan(c);
  const want = jp ? 'gsi' : 'osm';
  if (baseLayer && baseLayer._kind === want) return;
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = jp
    ? L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', { maxZoom: 18, attribution: `${OSM_ATTR}｜<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>` })
    : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTR });
  baseLayer._kind = want;
  baseLayer.addTo(map);
}
if (map) {
  setBase(null);
  map.attributionControl.setPrefix(false);
  markerLayer = L.layerGroup().addTo(map);
  const zoomClass = () => {
    const z = map.getZoom(), many = Object.keys(markers).length > 40, el = map.getContainer();
    el.classList.toggle('zoom-far', many ? z < 15 : z < 13);
    el.classList.toggle('zoom-mid', many ? z >= 15 && z < 16.5 : z >= 13 && z < 14.5);
  };
  map.on('zoomend', zoomClass);
  map._zoomClass = zoomClass;
  map.on('moveend', () => {
    if (!state.center || state.busy) return;
    const c = map.getCenter();
    $('#againBtn').hidden = distM(state.center, { lat: c.lat, lng: c.lng }) < Math.max(150, state.radius * 0.25);
  });
} else {
  $('#map').innerHTML = '<p class="map-off">地図を読み込めませんでした（電波の弱い場所かもしれません）</p>';
}

function pinIcon(p) {
  const k = KINDS[p.kind];
  const cls = `pin pin-${p.kind}${p.level === 2 ? ' best' : ''}${p.kind === 'parking' && p.level < 1 ? ' plain' : ''}`;
  return L.divIcon({ className: cls, html: `<span style="--c:${k.color}">${k.icon}</span>`, iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -14] });
}

function navUrl(p) {
  return `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=${KINDS[p.kind].travel}`;
}

function popupHtml(p) {
  const k = KINDS[p.kind];
  const tags = p.tags.filter((t) => t[0]).map((t) => `<span class="tag ${t[0]}">${esc(t[1])}</span>`).join(' ');
  return `<div class="pop"><b>${k.icon} ${esc(p.name)}</b><br><small>${p.sub ? esc(p.sub) + '・' : ''}${fmtDist(p.dist)}</small>
    ${tags ? `<div class="pop-tags">${tags}</div>` : ''}
    <a class="pop-nav" href="${navUrl(p)}" target="_blank" rel="noopener">🧭 Googleマップでナビ</a>
    <button type="button" class="pop-list" data-id="${esc(p.id)}">リストで見る ↓</button></div>`;
}

/* ---------- 絞り込み ---------- */
function visible() {
  return state.places.filter((p) => (state.tab === 'all' || p.kind === state.tab) && (!state.onlyBest || p.level === 2));
}

function drawMarkers() {
  if (!map) return;
  markerLayer.clearLayers();
  markers = {};
  // 遠いものから置く → 近いものが上に重なる
  visible().slice().reverse().forEach((p) => {
    const m = L.marker([p.lat, p.lng], { icon: pinIcon(p), title: p.name, zIndexOffset: p.level * 300 })
      .bindPopup(() => popupHtml(p), { maxWidth: 260 });
    m.addTo(markerLayer);
    markers[p.id] = m;
  });
  map._zoomClass();
}

function renderTabs() {
  const n = { all: state.places.length, toilet: 0, parking: 0, food: 0 };
  state.places.forEach((p) => n[p.kind]++);
  $$('#tabs button').forEach((b) => {
    b.querySelector('b').textContent = n[b.dataset.k];
    b.setAttribute('aria-selected', String(b.dataset.k === state.tab));
  });
  $('#onlyText').textContent = state.tab === 'parking' ? '♿ 車いす用区画ありだけ表示' : state.tab === 'all' ? 'いちばん条件のいいもの（◎・♿区画あり）だけ' : '◎（車いすでOK）だけ表示';
  $('#onlyBest').checked = state.onlyBest;
}

function itemHtml(p) {
  const k = KINDS[p.kind];
  const tags = p.tags.map((t) => `<span class="tag ${t[0]}">${esc(t[1])}</span>`).join('');
  const tel = p.phone ? `<a class="btn act" href="tel:${esc(p.phone.split(/[;,]/)[0].replace(/[^\d+]/g, ''))}">📞 電話で確認</a>` : '';
  const web = p.web ? `<a class="btn act" href="${esc(/^https?:/.test(p.web) ? p.web : 'https://' + p.web)}" target="_blank" rel="noopener">🌐 サイト</a>` : '';
  return `<li class="item k-${p.kind}" data-id="${esc(p.id)}" style="--c:${k.color}">
    <div class="item-head">
      <span class="ico" aria-hidden="true">${k.icon}</span>
      <div class="item-title"><h3>${esc(p.name)}</h3>${p.sub ? `<small>${esc(p.sub)}</small>` : ''}</div>
      <span class="dist" title="まっすぐ測った距離">${fmtDist(p.dist)}</span>
    </div>
    ${tags ? `<div class="tags">${tags}</div>` : ''}
    ${p.hours ? `<p class="hours">🕒 ${esc(p.hours)}</p>` : ''}
    <div class="acts">
      <a class="btn act nav" href="${navUrl(p)}" target="_blank" rel="noopener">🧭 Googleマップでナビ</a>
      <button type="button" class="btn act show">🗺️ 地図で見る</button>
      ${tel}${web}
    </div>
    <a class="osm" href="${p.osmUrl}" target="_blank" rel="noopener">OpenStreetMapで見る・直す</a>
  </li>`;
}

function renderList() {
  const v = visible();
  const list = $('#list');
  list.innerHTML = v.slice(0, state.shown).map(itemHtml).join('');
  $('#moreBtn').hidden = v.length <= state.shown;
  $('#moreBtn').textContent = `もっと見る（あと${v.length - state.shown}件）`;
  const empty = $('#empty');
  if (!state.center) { empty.hidden = false; }
  else if (!v.length) {
    empty.hidden = false;
    const what = state.tab === 'all' ? '' : KINDS[state.tab].label;
    empty.innerHTML = `<p>この範囲には、登録されている${esc(what) || '場所'}が見つかりませんでした。</p><p><small>範囲を広げるか、${state.onlyBest ? '「だけ表示」のチェックを外すか、' : ''}場所を変えてみてください。</small></p>`;
  } else empty.hidden = true;
}

function renderAll() { renderTabs(); renderList(); drawMarkers(); }

/* ---------- 検索 ---------- */
function setStatus(html, kind = '') { const s = $('#status'); s.className = 'status ' + kind; s.innerHTML = html; }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }
function setBusy(b) {
  state.busy = b;
  ['#searchBtn', '#hereBtn', '#againBtn'].forEach((s) => { $(s).disabled = b; });
  document.body.classList.toggle('busy', b);
}

async function runSearch(center) {
  if (state.busy) return;
  const key = `${center.lat.toFixed(4)},${center.lng.toFixed(4)},${state.radius}`;
  state.center = center;
  $('#againBtn').hidden = true;
  setBase(center);
  if (map) {
    if (circle) circle.remove();
    if (centerMark) centerMark.remove();
    circle = L.circle([center.lat, center.lng], { radius: state.radius, color: '#0f766e', weight: 2, fillOpacity: 0.04, interactive: false }).addTo(map);
    centerMark = L.marker([center.lat, center.lng], { icon: L.divIcon({ className: 'center-pin', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] }), zIndexOffset: 2000, interactive: false }).addTo(map);
    map.invalidateSize();
    map.fitBounds(circle.getBounds(), { padding: [6, 6] });
  }
  // 同じ場所・同じ範囲を5分以内にもう一度押したときは、前の結果を使う（サーバーに負担をかけない）
  if (key === state.lastKey && Date.now() - state.lastAt < 5 * 60 * 1000) {
    showResultStatus(); renderAll(); return;
  }
  setBusy(true);
  const msg = `<span class="spin"></span>「${esc(center.title)}」のまわり ${fmtDist(state.radius)} を探しています…`;
  setStatus(`${msg}<br><small>（10〜30秒ほどかかることがあります）</small>`);
  try {
    const els = await overpass(center, state.radius, (n, max) => setStatus(`${msg}<br><small>（検索サーバーが混み合っているので、もう一度ためしています… ${n}/${max}回目）</small>`));
    state.places = organize(els, center, state.radius);
    state.lastKey = key; state.lastAt = Date.now();
    state.shown = PAGE;
    showResultStatus();
    // スマホでは、結果が出たら地図が見えるところまで送る
    if (window.innerWidth < 900) $('#status').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    console.warn('search failed:', e.message);
    state.places = [];
    const busy = e.status === 429 || e.status >= 500 || e.name === 'AbortError';
    setStatus(busy ? '😥 検索サーバーが混み合っています。1分ほど待ってから、もう一度「探す」を押してください。'
      : '😥 うまく検索できませんでした。電波の良いところで、もう一度お試しください。', 'err');
  } finally {
    setBusy(false);
    renderAll();
  }
}

function showResultStatus() {
  const c = state.center, n = { toilet: 0, parking: 0, food: 0 };
  state.places.forEach((p) => n[p.kind]++);
  setStatus(`📍 <b>${esc(c.title)}</b> のまわり ${fmtDist(state.radius)}：トイレ ${n.toilet}・駐車場 ${n.parking}・飲食店 ${n.food} 件`, 'ok');
}

function showCandidates(list, picked) {
  const box = $('#candidates');
  if (list.length < 2) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = '<span>ちがう場所なら：</span>' + list.map((c, i) =>
    `<button type="button" data-i="${i}" class="${i === picked ? 'on' : ''}">${esc(c.title)}<small>${esc(c.sub || '')}</small></button>`).join('');
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || state.busy) return;
    const i = +b.dataset.i;
    showCandidates(list, i);
    runSearch(list[i]);
  };
}

let lastQuery = '', lastCands = [];
$('#searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#q').value.trim();
  $('#q').blur();
  if (!q) {
    if (state.center) runSearch(state.center); // 空欄なら今の場所で探しなおす
    else { toast('地名・駅名を入れてください'); $('#q').focus(); }
    return;
  }
  if (state.busy) return;
  localStorage.setItem('bf-q', q);
  if (q === lastQuery && lastCands.length) {
    const i = Math.max(0, lastCands.findIndex((c) => c === state.center));
    return runSearch(lastCands[i]);
  }
  setBusy(true);
  setStatus(`<span class="spin"></span>「${esc(q)}」の場所を調べています…`);
  const cands = await findPlaces(q).catch(() => []);
  setBusy(false);
  if (!cands.length) {
    setStatus(`😥「${esc(q)}」が見つかりませんでした。駅名や「市町村名＋施設名」で試してください。`, 'err');
    showCandidates([], 0);
    return;
  }
  lastQuery = q; lastCands = cands;
  showCandidates(cands, 0);
  runSearch(cands[0]);
});

$('#hereBtn').addEventListener('click', () => {
  if (state.busy) return;
  if (!navigator.geolocation) { setStatus('😥 この端末では現在地が使えません。地名で探してください。', 'err'); return; }
  setBusy(true);
  setStatus('<span class="spin"></span>現在地を調べています…（「位置情報を許可」を押してください）');
  navigator.geolocation.getCurrentPosition((pos) => {
    setBusy(false);
    $('#candidates').hidden = true;
    lastQuery = ''; lastCands = [];
    runSearch({ lat: pos.coords.latitude, lng: pos.coords.longitude, title: '現在地' });
  }, (err) => {
    setBusy(false);
    setStatus(err.code === 1 ? '📍 位置情報が許可されていません。スマホの設定でブラウザの位置情報をオンにするか、地名で探してください。'
      : '😥 現在地がわかりませんでした。地名・駅名で探してください。', 'err');
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
});

$('#againBtn').addEventListener('click', () => {
  if (!map) return;
  const c = map.getCenter();
  $('#candidates').hidden = true;
  lastQuery = ''; lastCands = [];
  runSearch({ lat: c.lat, lng: c.lng, title: '地図の真ん中' });
});

/* 範囲 */
function renderRadius() {
  $$('.radius button').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.r === state.radius)));
}
$('.radius').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-r]');
  if (!b || state.busy) return;
  state.radius = +b.dataset.r;
  localStorage.setItem('bf-radius', state.radius);
  renderRadius();
  if (state.center) runSearch(state.center); // 場所が決まっていれば、その範囲で探しなおす
});

/* タブ・チェック */
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-k]');
  if (!b) return;
  state.tab = b.dataset.k; state.shown = PAGE;
  renderAll();
});
$('#onlyBest').addEventListener('change', (e) => { state.onlyBest = e.target.checked; state.shown = PAGE; renderAll(); });
$('#moreBtn').addEventListener('click', () => { state.shown += PAGE; renderList(); });

/* リスト ↔ 地図 */
function focusOnMap(id) {
  const m = markers[id];
  if (!m || !map) return;
  $('.map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  map.setView(m.getLatLng(), Math.max(map.getZoom(), 17), { animate: true });
  setTimeout(() => m.openPopup(), 300);
}
$('#list').addEventListener('click', (e) => {
  const b = e.target.closest('.show');
  if (b) focusOnMap(b.closest('.item').dataset.id);
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('.pop-list');
  if (!b) return;
  const id = b.dataset.id, v = visible();
  const idx = v.findIndex((p) => p.id === id);
  if (idx >= state.shown) { state.shown = idx + 1; renderList(); }
  const li = [...$$('#list .item')].find((x) => x.dataset.id === id);
  if (li) { li.scrollIntoView({ behavior: 'smooth', block: 'center' }); li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 1600); }
});

/* ---------- はじめに ---------- */
$('#q').value = localStorage.getItem('bf-q') || '';
renderRadius();
renderAll();

/* ホーム画面に追加 */
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('#installBtn').hidden = false; });
$('#installBtn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installBtn').hidden = true; });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
