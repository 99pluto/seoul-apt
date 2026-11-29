/* 서울 아파트 시세 지도 — 앱 로직 */
(() => {
'use strict';
const DATA = SEOUL_APT_DATA, META = DATA.meta, YEARS = META.years, DONGS = DATA.dongs;
const REAL = META.source === 'molit';
const CONF = META.confidence || {high: 5, low: 2};
const LAST = YEARS.length - 1;
const CMP_COLORS = ['#ff6b6b', '#ffd166', '#3ddc97', '#c084fc'];
const $ = id => document.getElementById(id);
const keyOf = d => `${d.gu}/${d.dong}`;
const BY_KEY = new Map(DONGS.map(d => [keyOf(d), d]));

const state = {size: 'm', idx: LAST, mode: 'price', sel: null, tab: 'ppy', cmp: [], policy: true};

// ================= 포맷 =================
function fmtPeriod(p, short){
  const m = String(p).match(/^(\d{4})(상|하)$/);
  if(!m) return String(p);
  const partial = META.partial_last && p === YEARS[LAST];
  return (short ? `${m[1]} ${m[2]}반기` : `${m[1]}년 ${m[2]}반기`) + (partial ? '*' : '');
}
const fmtEok = v => v == null ? '–' : v.toFixed(1) + '억';
const fmtPct = (v, signed) => v == null ? '–' : (signed && v > 0 ? '+' : '') + v.toFixed(0) + '%';
function fmtKRW(won){
  if(won == null || isNaN(won)) return '–';
  const neg = won < 0; won = Math.abs(Math.round(won / 1e4) * 1e4);
  const eok = Math.floor(won / 1e8), man = Math.round((won % 1e8) / 1e4);
  const s = (eok ? `${eok}억` : '') + (man ? `${eok ? ' ' : ''}${man.toLocaleString()}만` : (eok ? '' : '0')) + '원';
  return (neg ? '-' : '') + s;
}
const sizeLabel = (k = state.size) => META.sizes.find(s => s.key === k).label;
const confClass = n => n == null ? '' : n >= CONF.high ? 'h' : n >= CONF.low ? 'm' : 'l';
const confText = n => ({h: '신뢰 높음', m: '표본 적음', l: '표본 매우 적음'})[confClass(n)] || '';
const clamp01 = t => Math.max(0, Math.min(1, t));
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

// ================= 정책 이벤트 =================
const periodOfDate = s => `${s.slice(0, 4)}${+s.slice(5, 7) <= 6 ? '상' : '하'}`;
const EVENTS = POLICY_EVENTS.map(e => ({...e, p: YEARS.indexOf(periodOfDate(e.date))})).filter(e => e.p >= 0);
const eventsAt = i => EVENTS.filter(e => e.p === i);

// ================= 값 계산 =================
function valAt(d, i, key = state.size){
  const p = d.prices[key];
  for(let j = i; j >= 0; j--)
    if(p.ppy[j] != null) return {ppy: p.ppy[j], avg: p.avg[j], n: p.n ? p.n[j] : null, at: j, stale: j !== i};
  return null;
}
function jeonseAt(d, i, key = state.size){
  const j = d.prices[key].jeonse;
  if(!j) return null;
  for(let k = i; k >= 0; k--)
    if(j.dep[k] != null) return {dep: j.dep[k], n: j.n ? j.n[k] : null, at: k, stale: k !== i};
  return null;
}
function jrAt(d, i, key = state.size){
  const j = jeonseAt(d, i, key);
  if(!j) return null;
  const v = valAt(d, j.at, key);
  return v && v.avg ? j.dep / v.avg * 100 : null;
}
const PEAK = [YEARS.indexOf('2021상'), YEARS.indexOf('2022상')];
function peakOf(d, key = state.size){
  if(PEAK[0] < 0) return null;
  const a = d.prices[key].ppy.slice(PEAK[0], (PEAK[1] < 0 ? PEAK[0] + 2 : PEAK[1]) + 1).filter(v => v != null);
  return a.length ? Math.max(...a) : null;
}
function recAt(d, i, key = state.size){
  const v = valAt(d, i, key), pk = peakOf(d, key);
  return v && pk ? v.ppy / pk * 100 : null;
}
function yoyAt(d, i, key = state.size){
  if(i < 2) return null;
  const v = valAt(d, i, key), w = valAt(d, i - 2, key);
  return v && w ? (v.ppy / w.ppy - 1) * 100 : null;
}
function firstLast(d, key = state.size){
  const a = d.prices[key].ppy;
  const f = a.findIndex(v => v != null);
  let l = -1; for(let j = a.length - 1; j >= 0; j--) if(a[j] != null){ l = j; break; }
  return f < 0 || l <= f ? null : {f, l, chg: (a[l] / a[f] - 1) * 100};
}

// ================= 지도 지표 =================
const priceColor = v => d3.interpolateTurbo(0.08 + clamp01((Math.log(v) - Math.log(2200)) / (Math.log(17000) - Math.log(2200))) * 0.84);
const MODES = {
  price: {label: '평당가', title: '평당가 등고선', get: (d, i) => valAt(d, i)?.ppy ?? null,
    th: [1500, 2500, 3500, 4500, 5500, 7000, 9000, 12000, 15000], color: priceColor,
    fmt: v => `${Math.round(v).toLocaleString()}만/평`, th_fmt: v => v.toLocaleString(), unit: '만/평'},
  recovery: {label: '전고점 대비 (2021~22상)', title: '전고점 대비 수준', get: (d, i) => recAt(d, i),
    th: [50, 60, 70, 80, 90, 100, 110, 120, 140], color: v => d3.interpolateRdBu(1 - clamp01((v - 55) / 90)),
    fmt: v => `${v.toFixed(0)}%`, th_fmt: v => v + '%', unit: '', note: '100% 이상 = 2021~22년 고점 돌파'},
  jeonse: {label: '전세가율', title: '전세가율 (전세÷매매)', get: (d, i) => jrAt(d, i),
    th: [30, 35, 40, 45, 50, 55, 60, 65, 70], color: v => d3.interpolateViridis(clamp01((v - 28) / 47)),
    fmt: v => `${v.toFixed(0)}%`, th_fmt: v => v + '%', unit: '', note: '높을수록 매매가 대비 전세가가 높음'},
  yoy: {label: '전년 동기 대비', title: '전년 동기 대비 변동률', get: (d, i) => yoyAt(d, i),
    th: [-20, -10, -5, 0, 5, 10, 20, 30], color: v => d3.interpolateRdBu(1 - (v < 0 ? 0.5 * (1 + Math.max(v, -25) / 25) : 0.5 + 0.5 * Math.min(v, 35) / 35)),
    fmt: v => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`, th_fmt: v => (v > 0 ? '+' : '') + v + '%', unit: '', note: '같은 반기 1년 전 대비'},
};
function bandColor(M, i){
  const t = M.th[i], n = M.th[i + 1];
  return M.color(n != null ? (t + n) / 2 : t + (t - M.th[i - 1]) / 2);
}

// ================= 지도 =================
const T = SITE_CONFIG.tiles;
const map = L.map('map', {zoomControl: true}).setView([37.552, 126.99], 12);
L.tileLayer(T.url, {attribution: T.attribution, maxZoom: T.maxZoom || 18, subdomains: T.subdomains || 'abc'}).addTo(map);
window.addEventListener('resize', () => map.invalidateSize());

// IDW 격자 + 서울 경계 마스크
const BB = {lng0: 126.76, lng1: 127.21, lat0: 37.41, lat1: 37.72}, NX = 130, NY = 100;
const gx2lng = x => BB.lng0 + x / NX * (BB.lng1 - BB.lng0);
const gy2lat = y => BB.lat1 - y / NY * (BB.lat1 - BB.lat0);
let mask = null, guLayer = null;

function ringsOf(geom){
  if(!geom) return [];
  if(geom.type === 'Polygon') return geom.coordinates;
  if(geom.type === 'MultiPolygon') return geom.coordinates.flat();
  return [];
}
function inRings(rings, x, y){  // even-odd ray casting
  let inside = false;
  for(const ring of rings){
    for(let i = 0, j = ring.length - 1; i < ring.length; j = i++){
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if(((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
  }
  return inside;
}
function buildMask(geojson){
  const polys = geojson.features.map(f => ringsOf(f.geometry)).filter(r => r.length);
  if(!polys.length) return null;
  const m = new Uint8Array(NX * NY);
  for(let j = 0; j < NY; j++){
    const lat = gy2lat(j + .5);
    for(let i = 0; i < NX; i++){
      const lng = gx2lng(i + .5);
      m[j * NX + i] = polys.some(r => inRings(r, lng, lat)) ? 1 : 0;
    }
  }
  return m;
}
async function loadBoundary(){
  for(const src of SITE_CONFIG.boundary || []){
    try{
      const res = await fetch(src);
      if(!res.ok) continue;
      const gj = await res.json();
      if(!gj.features || !gj.features.length) continue;
      const m = buildMask(gj);
      if(!m || !m.some(Boolean)) continue;
      mask = m;
      guLayer = L.geoJSON(gj, {style: {color: '#6b7699', weight: 1, opacity: .55, fill: false}, interactive: false}).addTo(map);
      drawContours();
      return true;
    }catch(e){ /* 다음 소스 시도 */ }
  }
  return false;
}

function computeGrid(){
  const M = MODES[state.mode], pts = [];
  DONGS.forEach(d => { const v = M.get(d, state.idx); if(v != null && isFinite(v)) pts.push({x: d.lng, y: d.lat, v}); });
  const vals = new Float64Array(NX * NY).fill(NaN);
  if(!pts.length) return vals;
  for(let j = 0; j < NY; j++){
    const lat = gy2lat(j + .5);
    for(let i = 0; i < NX; i++){
      const k = j * NX + i;
      if(mask && !mask[k]) continue;
      const lng = gx2lng(i + .5);
      let sw = 0, swv = 0, nearest = 1e9;
      for(const p of pts){
        const dx = (p.x - lng) * 0.79, dy = p.y - lat, d2 = dx * dx + dy * dy;
        if(d2 < nearest) nearest = d2;
        const w = 1 / Math.pow(d2 + 1e-7, 1.3);
        sw += w; swv += w * p.v;
      }
      if(Math.sqrt(nearest) <= (mask ? 0.06 : 0.045)) vals[k] = swv / sw;
    }
  }
  return vals;
}
let contourLayer = null;
function drawContours(){
  const M = MODES[state.mode];
  const cons = d3.contours().size([NX, NY]).thresholds(M.th)(computeGrid());
  if(contourLayer) contourLayer.remove();
  contourLayer = L.layerGroup();
  cons.forEach((c, i) => {
    if(!c.coordinates.length) return;
    const ll = c.coordinates.map(poly => poly.map(ring => ring.map(pt => [gy2lat(pt[1]), gx2lng(pt[0])])));
    const col = bandColor(M, i);
    L.polygon(ll, {color: col, weight: 1.1, opacity: .7, fillColor: col, fillOpacity: .17, interactive: false}).addTo(contourLayer);
  });
  contourLayer.addTo(map);
  if(guLayer) guLayer.bringToFront();
}

// 마커
const markers = new Map();
DONGS.forEach(d => {
  const m = L.circleMarker([d.lat, d.lng], {radius: 7, weight: 1.5, color: '#0f1420', fillOpacity: .95})
    .addTo(map).on('click', () => selectDong(d));
  m.bindTooltip('', {direction: 'top', offset: [0, -6]});
  markers.set(d, m);
});
function refreshMarkers(){
  const M = MODES[state.mode];
  DONGS.forEach(d => {
    const m = markers.get(d), v = M.get(d, state.idx), base = valAt(d, state.idx);
    const isSel = state.sel === d, inCmp = state.cmp.includes(keyOf(d));
    m.setStyle({weight: isSel ? 3.5 : inCmp ? 2.5 : 1.5, color: isSel ? '#ffffff' : inCmp ? CMP_COLORS[state.cmp.indexOf(keyOf(d))] : '#0f1420'});
    if(v == null || !isFinite(v)){
      m.setStyle({fillColor: '#4a5168', fillOpacity: .5});
      m.setTooltipContent(`${esc(d.dong)} · 데이터 없음`);
      return;
    }
    const weak = REAL && base && (base.stale || (base.n != null && base.n < CONF.low));
    m.setStyle({fillColor: M.color(v), fillOpacity: weak ? .45 : .95});
    let tip = `${esc(d.dong)} · ${M.fmt(v)}`;
    if(REAL && base) tip += base.stale ? ` (${fmtPeriod(YEARS[base.at], true)} 기준)` : ` · ${base.n}건`;
    m.setTooltipContent(tip);
  });
}

// ================= 차트 공통 =================
Chart.register({
  id: 'policyLines',
  afterDatasetsDraw(chart){
    const x = chart.scales.x, a = chart.chartArea, ctx = chart.ctx;
    if(!x || !a) return;
    ctx.save();
    // 현재 선택 시점
    const cx = x.getPixelForValue(state.idx);
    ctx.fillStyle = 'rgba(77,163,255,.10)';
    ctx.fillRect(cx - 5, a.top, 10, a.bottom - a.top);
    if(state.policy){
      const seen = new Set();
      EVENTS.forEach(e => {
        const px = x.getPixelForValue(e.p);
        if(px < a.left || px > a.right) return;
        const off = seen.has(e.p) ? 3 : 0; seen.add(e.p);
        ctx.strokeStyle = POLICY_TYPES[e.type].color; ctx.globalAlpha = .55;
        ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px + off, a.top + 6); ctx.lineTo(px + off, a.bottom); ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha = .95; ctx.fillStyle = POLICY_TYPES[e.type].color;
        ctx.beginPath(); ctx.moveTo(px + off - 4, a.top); ctx.lineTo(px + off + 4, a.top); ctx.lineTo(px + off, a.top + 6); ctx.fill();
      });
    }
    ctx.restore();
  },
});
const LABELS = YEARS.map(p => fmtPeriod(p, true));
function chartOpts(labelFmt, extra = {}){
  return Object.assign({responsive: true, maintainAspectRatio: false, animation: false, interaction: {mode: 'index', intersect: false},
    onClick: (evt, els, chart) => {
      const i = chart.scales.x.getValueForPixel(evt.x);
      if(i != null && i >= 0 && i <= LAST) setIdx(Math.round(i));
    },
    plugins: {legend: {labels: {color: '#c6cede', boxWidth: 12, font: {size: 11}}},
      tooltip: {callbacks: {label: labelFmt,
        footer: items => state.policy && items.length ? eventsAt(items[0].dataIndex).map(e => `▶ ${e.name}: ${e.desc}`) : []}}},
    scales: {x: {ticks: {color: '#8b96b0', font: {size: 10}, maxRotation: 0, autoSkip: true, maxTicksLimit: 7}, grid: {color: '#242e48'}},
      y: {ticks: {color: '#8b96b0', font: {size: 10}, callback: v => v.toLocaleString()}, grid: {color: '#242e48'}}}}, extra);
}
const charts = {};
function setChart(id, cfg){
  if(charts[id]) charts[id].destroy();
  charts[id] = new Chart($(id), cfg);
}

// ================= 상세 =================
function selectDong(d, opts = {}){
  state.sel = d;
  $('detTitle').textContent = `${d.gu} ${d.dong} — ${d.apt}`;
  $('detStats').style.display = 'flex';
  if(!opts.noPan) map.panTo([d.lat, d.lng]);
  updateDetail(); refreshMarkers(); resetCalc(); writeHash();
}
function updateDetail(){
  const d = state.sel;
  if(!d) return;
  const v = valAt(d, state.idx);
  let sub = `${esc(sizeLabel())} 기준 · ${fmtPeriod(YEARS[state.idx])}`;
  if(v && v.stale) sub += ` <span class="conf l">거래 없음 → ${fmtPeriod(YEARS[v.at], true)} 값</span>`;
  else if(REAL && v) sub += ` <span class="conf ${confClass(v.n)}">${confText(v.n)} · ${v.n}건</span>`;
  if(REAL){
    const how = {auto: '자동 선정', override: '수동 지정', hint: '힌트 매칭', fallback: '기준 미달 → 최다 거래 단지'}[d.selection] || '';
    sub += `<br>${d.build_year ? esc(d.build_year) + '년 준공 · ' : ''}${how}`;
    if(d.candidates && d.candidates.length > 1)
      sub += ` · 후보: ${d.candidates.slice(1).map(c => `${esc(c.apt)}(${c.median_ppy.toLocaleString()})`).join(', ')}`;
  }
  $('detSub').innerHTML = sub;
  $('stPpy').textContent = v ? v.ppy.toLocaleString() : '–';
  $('stAvg').textContent = v ? fmtEok(v.avg) : '–';
  $('stAvgK').textContent = REAL ? '중위 매매가' : '평균 매매가';
  $('stJr').textContent = fmtPct(jrAt(d, state.idx));
  $('stRec').textContent = fmtPct(recAt(d, state.idx));
  document.querySelectorAll('#detTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === state.tab));

  if(state.tab === 'ppy'){
    const colors = ['#7dd3fc', '#4da3ff', '#c084fc'];
    setChart('detChart', {type: 'line', data: {labels: LABELS, datasets: META.sizes.map((s, i) => ({
        label: s.label.split(' ')[0], data: d.prices[s.key].ppy, spanGaps: true,
        borderColor: colors[i], backgroundColor: colors[i], borderWidth: s.key === state.size ? 3 : 1.5, pointRadius: 1.5, tension: .3}))},
      options: chartOpts(ctx => {
        const p = d.prices[META.sizes[ctx.datasetIndex].key], i = ctx.dataIndex;
        return ` ${ctx.dataset.label}: ${ctx.parsed.y.toLocaleString()}만/평 (${fmtEok(p.avg[i])}${p.n ? ', ' + p.n[i] + '건' : ''})`;
      })});
  } else {
    const p = d.prices[state.size], dep = p.jeonse ? p.jeonse.dep : YEARS.map(() => null);
    const jr = YEARS.map((_, i) => dep[i] != null && p.avg[i] ? +(dep[i] / p.avg[i] * 100).toFixed(1) : null);
    const opts = chartOpts(ctx => ctx.dataset.yAxisID === 'y2' ? ` 전세가율: ${ctx.parsed.y}%` : ` ${ctx.dataset.label}: ${ctx.parsed.y.toFixed(1)}억`);
    opts.scales.y.ticks.callback = v => v + '억';
    opts.scales.y2 = {position: 'right', min: 20, max: 90, ticks: {color: '#8b96b0', font: {size: 10}, callback: v => v + '%'}, grid: {display: false}};
    setChart('detChart', {type: 'line', data: {labels: LABELS, datasets: [
      {label: '매매', data: p.avg, spanGaps: true, borderColor: '#4da3ff', backgroundColor: '#4da3ff', borderWidth: 2.5, pointRadius: 1.5, tension: .3},
      {label: '전세', data: dep, spanGaps: true, borderColor: '#3ddc97', backgroundColor: '#3ddc97', borderWidth: 2.5, pointRadius: 1.5, tension: .3},
      {label: '전세가율', data: jr, yAxisID: 'y2', spanGaps: true, borderColor: '#ffd166', backgroundColor: '#ffd166', borderWidth: 1.2, borderDash: [4, 3], pointRadius: 0, tension: .3},
    ]}, options: opts});
  }
}
$('detTabs').addEventListener('click', e => {
  const t = e.target.dataset.t;
  if(t){ state.tab = t; updateDetail(); writeHash(); }
});

// ================= 비교 =================
function drawCompare(){
  const ds = state.cmp.map(k => BY_KEY.get(k)).filter(Boolean);
  $('cmpSize').textContent = sizeLabel();
  $('cmpChips').innerHTML = '';
  ds.forEach((d, i) => {
    const c = document.createElement('span');
    c.className = 'chip'; c.style.borderLeftColor = CMP_COLORS[i];
    c.innerHTML = `${esc(d.dong)} <small style="color:var(--sub)">${esc(d.apt)}</small>`;
    const x = document.createElement('button'); x.textContent = '×'; x.title = '비교에서 제거';
    x.onclick = () => { state.cmp = state.cmp.filter(k => k !== keyOf(d)); drawCompare(); refreshMarkers(); writeHash(); };
    c.appendChild(x); $('cmpChips').appendChild(c);
  });
  $('cmpEmpty').style.display = ds.length ? 'none' : 'block';
  $('cmpBox').style.display = ds.length ? 'block' : 'none';
  if(!ds.length){ if(charts.cmpChart){ charts.cmpChart.destroy(); delete charts.cmpChart; } return; }
  setChart('cmpChart', {type: 'line', data: {labels: LABELS, datasets: ds.map((d, i) => ({
      label: d.dong, data: d.prices[state.size].ppy, spanGaps: true,
      borderColor: CMP_COLORS[i], backgroundColor: CMP_COLORS[i], borderWidth: 2, pointRadius: 1.5, tension: .3}))},
    options: chartOpts(ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y.toLocaleString()}만/평`)});
}
$('cmpAddBtn').onclick = () => {
  if(!state.sel) return toast('먼저 동을 선택하세요');
  const k = keyOf(state.sel);
  if(state.cmp.includes(k)) return toast('이미 비교 목록에 있습니다');
  if(state.cmp.length >= 4) return toast('최대 4곳까지 비교할 수 있습니다');
  state.cmp.push(k); drawCompare(); refreshMarkers(); writeHash();
  $('compareCard').scrollIntoView?.({behavior: 'smooth', block: 'nearest'});
};

// ================= 권역 차트 =================
const REGIONS = {'강남3구': ['강남구', '서초구', '송파구'], '마용성': ['마포구', '용산구', '성동구'], '노도강': ['노원구', '도봉구', '강북구'], '서울 평균': null};
const REG_COLORS = {'강남3구': '#ff6b6b', '마용성': '#ffd166', '노도강': '#4da3ff', '서울 평균': '#9aa5bf'};
function drawRegionChart(){
  setChart('regChart', {type: 'line', data: {labels: LABELS, datasets: Object.entries(REGIONS).map(([name, gus]) => {
      const pool = gus ? DONGS.filter(d => gus.includes(d.gu)) : DONGS;
      const data = YEARS.map((_, i) => {
        const vs = pool.map(d => valAt(d, i)).filter(Boolean).map(v => v.ppy);
        return vs.length ? Math.round(vs.reduce((a, b) => a + b, 0) / vs.length) : null;
      });
      return {label: name, data, spanGaps: true, borderColor: REG_COLORS[name], backgroundColor: REG_COLORS[name],
        borderWidth: 2, pointRadius: 1.5, tension: .3, borderDash: gus ? [] : [5, 4]};
    })}, options: chartOpts(ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y.toLocaleString()}만/평`)});
}

// ================= 정책 연표 =================
function drawTimeline(){
  const ul = $('timeline'); ul.innerHTML = '';
  [...EVENTS].reverse().forEach(e => {
    const li = document.createElement('li');
    if(e.p === state.idx) li.className = 'cur';
    const t = POLICY_TYPES[e.type];
    li.innerHTML = `<span class="dt">${e.date.slice(0, 7).replace('-', '.')}</span>
      <span class="tg" style="background:${t.color}22;color:${t.color}">${t.label}</span>
      <span class="nm"><b>${esc(e.name)}</b> · ${esc(e.desc)}</span>`;
    li.onclick = () => setIdx(e.p);
    ul.appendChild(li);
  });
}

// ================= 랭킹 =================
function drawRank(){
  $('rankSize').textContent = sizeLabel() + ' 평당가, 첫 거래 시점 대비';
  const ol = $('rank'); ol.innerHTML = '';
  DONGS.map(d => ({d, fl: firstLast(d)})).filter(r => r.fl).sort((a, b) => b.fl.chg - a.fl.chg).slice(0, 10)
    .forEach((r, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="n">${i + 1}</span><span class="d">${esc(r.d.gu)} ${esc(r.d.dong)}<small>${esc(r.d.apt)} · ${fmtPeriod(YEARS[r.fl.f], true)}~</small></span><span class="pct">${fmtPct(r.fl.chg, true)}</span>`;
      li.onclick = () => selectDong(r.d);
      ol.appendChild(li);
    });
}

// ================= 매수 비용 계산기 =================
function resetCalc(){
  const d = state.sel;
  $('calcTarget').textContent = d ? `${d.dong} ${sizeLabel().split(' ')[0]}` : '';
  const v = d ? valAt(d, LAST) : null;
  if(v) $('cPrice').value = v.avg.toFixed(1);
  else if(!$('cPrice').value) $('cPrice').value = '10.0';
  $('cArea').value = state.size === 'l' ? 'gt85' : 'le85';
  calc();
}
function acqTax(P, own, area){
  const R = RULES.acqTax;
  let base, edu, rural, label;
  if(own === 'one_keep'){ base = R.surcharge2; edu = 0.004; rural = area === 'gt85' ? 0.006 : 0; label = '2주택 중과 8%'; }
  else if(own === 'multi'){ base = R.surcharge3; edu = 0.004; rural = area === 'gt85' ? 0.01 : 0; label = '3주택 이상 중과 12%'; }
  else {
    base = P <= 6e8 ? 0.01 : P <= 9e8 ? (P / 1e8 * 2 / 3 - 3) / 100 : 0.03;
    edu = base * 0.1; rural = area === 'gt85' ? 0.002 : 0;
    label = `1주택 세율 ${(base * 100).toFixed(2)}%` + (own === 'one_dispose' ? ' (일시적 2주택)' : '');
  }
  return {acq: P * base, edu: P * edu, rural: P * rural, label};
}
function brokerage(P){
  const t = RULES.brokerage.find(b => P <= b.upTo);
  const fee = P * t.rate;
  return t.max ? Math.min(fee, t.max) : fee;
}
function calc(){
  const P = (+$('cPrice').value || 0) * 1e8;
  const own = $('cOwn').value, area = $('cArea').value;
  const firstEl = $('cFirst');
  firstEl.disabled = own !== 'none';
  if(firstEl.disabled) firstEl.checked = false;
  const first = firstEl.checked;
  const income = (+$('cIncome').value || 0) * 1e4, debt = (+$('cDebt').value || 0) * 1e4;
  const rate = +$('cRate').value || RULES.defaultRate, term = +$('cTerm').value || 30;

  const ltvRate = own === 'none' ? (first ? RULES.ltv.first : RULES.ltv.none) : own === 'one_dispose' ? RULES.ltv.oneDispose : RULES.ltv.multi;
  const ltvLimit = P * ltvRate;
  const cap = RULES.priceCaps.find(c => P <= c.upTo).cap;
  const n = term * 12, rs = (rate + RULES.stressRate) / 100 / 12, r = rate / 100 / 12;
  const allowed = income * RULES.dsr - debt;
  const dsrLimit = allowed > 0 ? allowed / 12 * (1 - Math.pow(1 + rs, -n)) / rs : 0;
  const loan = Math.max(0, Math.min(ltvLimit, cap, dsrLimit));
  const binding = loan === 0 && ltvRate === 0 ? 'ltv0' : loan === ltvLimit ? 'ltv' : loan === cap ? 'cap' : 'dsr';
  const pmt = loan > 0 ? loan * r / (1 - Math.pow(1 + r, -n)) : 0;

  const tx = acqTax(P, own, area);
  const relief = first && P <= RULES.firstBuyerRelief.maxPrice ? Math.min(tx.acq, RULES.firstBuyerRelief.maxRelief) : 0;
  const fee = brokerage(P), misc = P * RULES.miscRate;
  const costs = tx.acq + tx.edu + tx.rural - relief + fee + misc;
  const cash = P - loan + costs;

  const row = (k, v, cls = '') => `<tr class="${cls}"><td>${k}</td><td>${v}</td></tr>`;
  $('cResult').innerHTML =
    row('매수가', fmtKRW(P)) +
    row('대출 가능액 (추정)', fmtKRW(loan)) +
    (loan ? row(`월 상환액 · 금리 ${rate}%, ${term}년 원리금균등`, fmtKRW(pmt), 'sub') : '') +
    row(`취득세 · ${tx.label}`, fmtKRW(tx.acq)) +
    row('지방교육세 + 농어촌특별세', fmtKRW(tx.edu + tx.rural), 'sub') +
    (relief ? row('생애최초 취득세 감면', '-' + fmtKRW(relief), 'sub') : '') +
    row('중개보수 상한 (부가세 별도)', fmtKRW(fee), 'sub') +
    row('등기·법무사 등 기타 (추정)', fmtKRW(misc), 'sub') +
    row('필요 자기자금', fmtKRW(cash), 'sum');

  const why = {
    ltv0: `${own === 'one_keep' ? '기존 주택을 유지하는 1주택자는' : '2주택 이상 보유자는'} 규제지역 주담대가 금지되어 대출 가능액이 0원입니다.`,
    ltv: `LTV ${ltvRate * 100}% 한도(${fmtKRW(ltvLimit)})가 가장 작아 적용됐습니다.`,
    cap: `시가별 주담대 한도(${fmtKRW(cap)})가 가장 작아 적용됐습니다.`,
    dsr: `스트레스 DSR(금리 ${rate}% + 가산 ${RULES.stressRate}%p, DSR ${RULES.dsr * 100}%) 한도가 가장 작아 적용됐습니다.`,
  }[binding];
  $('cWhy').innerHTML = `대출 가능액 = min(LTV ${ltvRate * 100}% ${fmtKRW(ltvLimit)}, 시가별 한도 ${fmtKRW(cap)}, 스트레스 DSR ${fmtKRW(dsrLimit)}). ${why}`;
  $('cCheck').innerHTML = RULES.checklist.map(c => `<li>${esc(c)}</li>`).join('');
  $('cAsOf').textContent = `규정 기준일 ${RULES.asOf} · ${RULES.region}. 실제 한도·세액은 은행 심사와 개인 요건에 따라 다릅니다.`;
}
['cPrice', 'cOwn', 'cArea', 'cFirst', 'cIncome', 'cDebt', 'cRate', 'cTerm'].forEach(id => $(id).addEventListener('input', calc));
$('cRate').value = RULES.defaultRate;
// 보유 주택 옵션을 규정 모델에 맞게 구성
$('cOwn').innerHTML = `<option value="none">무주택</option>
  <option value="one_dispose">1주택 (기존주택 6개월 내 처분)</option>
  <option value="one_keep">1주택 (처분 안 함 → 2주택)</option>
  <option value="multi">2주택 이상 (3주택째 취득)</option>`;
$('calcBtn').onclick = () => $('calcCard').scrollIntoView?.({behavior: 'smooth', block: 'start'});

// ================= 범례·출처 =================
function drawLegend(){
  const M = MODES[state.mode];
  const rows = M.th.map((t, i) => {
    const n = M.th[i + 1];
    return `<div class="row"><span class="sw" style="background:${bandColor(M, i)}"></span>${M.th_fmt(t)}${n != null ? ' ~ ' + M.th_fmt(n) : ' 이상'}${M.unit ? ' ' + M.unit : ''}</div>`;
  }).join('');
  let foot = M.note ? `${M.note}<br>` : '';
  if(REAL) foot += `흐린 원: 해당 반기 거래 없음(직전 값) 또는 ${CONF.low}건 미만`;
  if(!REAL && state.mode === 'jeonse') foot += '전세가는 추정치';
  $('legend').innerHTML = `<div class="t">${M.title}</div>${rows}${foot ? `<div class="foot">${foot}</div>` : ''}`;
}
function drawSource(){
  const b = $('srcBadge');
  b.className = 'srcbadge ' + (REAL ? 'real' : 'est');
  b.textContent = REAL ? `국토부 실거래 · ${META.last_month} 거래까지` : '추정 데이터 (실거래 연동 전)';
  $('methodBody').innerHTML = REAL
    ? `<p><b>대장 선정</b> · ${esc(META.criteria)}. 동별 후보와 선정 방식은 상세 카드에 표시됩니다.</p>
       <p><b>산출 방식</b> · ${esc(META.method)}</p>
       <p><b>신뢰도</b> · 반기 거래 ${CONF.high}건 이상 <span class="conf h">신뢰 높음</span>, ${CONF.low}~${CONF.high - 1}건 <span class="conf m">표본 적음</span>, ${CONF.low}건 미만 <span class="conf l">표본 매우 적음</span></p>
       ${META.partial_last ? '<p class="small">* 표시 반기는 진행 중이며 신고기한(30일) 내 거래가 계속 추가됩니다.</p>' : ''}
       ${META.skipped && META.skipped.length ? `<p class="small">거래 데이터가 없어 제외된 동: ${esc(META.skipped.join(', '))}</p>` : ''}
       <p class="small">${esc(META.note)} · 갱신일 ${esc(META.updated)}</p>`
    : `<p>현재 표시 중인 매매·전세 값은 실제 시장 흐름을 반영한 <b>추정치</b>입니다. 국토교통부 실거래가 API를 연동하면 자동으로 실거래 데이터로 바뀝니다.</p>
       <p class="small">실거래가 확인: 국토교통부 실거래가 공개시스템(rt.molit.go.kr)</p>`;
  $('footerData').textContent = `데이터: 동별 대장아파트 ${DONGS.length}곳 · ${fmtPeriod(YEARS[0], true)}~${fmtPeriod(YEARS[LAST], true)} 반기별 ` +
    (REAL ? '실거래 중위값 (국토교통부)' : '추정치');
  $('infoSource').textContent = REAL
    ? `국토교통부 아파트 매매·전월세 실거래가(공공데이터포털, 이용허락범위 제한 없음). 최신 거래월 ${META.last_month}, 갱신일 ${META.updated}.`
    : '현재는 실제 시장 흐름을 반영한 추정 데이터이며, 국토교통부 실거래가 API 연동 시 실거래 데이터로 교체됩니다.';
}

// ================= 검색 =================
const SEARCH = DONGS.map(d => ({d, key: (d.dong + d.apt + d.gu).replace(/\s/g, '').toLowerCase()}));
let searchHits = [], searchPos = -1;
function renderSearch(q){
  const ul = $('searchList');
  q = q.replace(/\s/g, '').toLowerCase();
  searchHits = q ? SEARCH.filter(s => s.key.includes(q)).slice(0, 12).map(s => s.d) : [];
  searchPos = searchHits.length ? 0 : -1;
  ul.innerHTML = searchHits.length ? searchHits.map((d, i) =>
    `<li data-i="${i}" class="${i === 0 ? 'on' : ''}">${esc(d.dong)} · ${esc(d.apt)}<small>${esc(d.gu)}</small></li>`).join('')
    : (q ? '<li style="color:var(--sub);cursor:default">결과 없음</li>' : '');
  ul.classList.toggle('open', !!q);
}
function pickSearch(i){
  const d = searchHits[i];
  if(!d) return;
  $('searchInput').value = ''; $('searchList').classList.remove('open');
  selectDong(d, {noPan: true});
  map.flyTo([d.lat, d.lng], 14, {duration: .6});
}
$('searchInput').addEventListener('input', e => renderSearch(e.target.value));
$('searchInput').addEventListener('keydown', e => {
  const lis = $('searchList').querySelectorAll('li[data-i]');
  if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){
    e.preventDefault();
    if(!lis.length) return;
    searchPos = (searchPos + (e.key === 'ArrowDown' ? 1 : -1) + lis.length) % lis.length;
    lis.forEach((li, i) => li.classList.toggle('on', i === searchPos));
  } else if(e.key === 'Enter'){ pickSearch(searchPos); }
  else if(e.key === 'Escape'){ $('searchList').classList.remove('open'); }
});
$('searchList').addEventListener('mousedown', e => {
  const li = e.target.closest('li[data-i]');
  if(li){ e.preventDefault(); pickSearch(+li.dataset.i); }
});
$('searchInput').addEventListener('blur', () => setTimeout(() => $('searchList').classList.remove('open'), 150));

// ================= URL 상태 =================
let hashLock = false;
function writeHash(){
  if(hashLock) return;
  const q = new URLSearchParams();
  if(state.sel) q.set('d', keyOf(state.sel));
  if(state.size !== 'm') q.set('s', state.size);
  if(state.idx !== LAST) q.set('p', YEARS[state.idx]);
  if(state.mode !== 'price') q.set('m', state.mode);
  if(state.tab !== 'ppy') q.set('t', state.tab);
  if(state.cmp.length) q.set('c', state.cmp.join(','));
  if(!state.policy) q.set('pol', '0');
  const h = q.toString();
  history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
}
function readHash(){
  const q = new URLSearchParams(location.hash.slice(1));
  if(q.get('s') && META.sizes.some(s => s.key === q.get('s'))) state.size = q.get('s');
  if(q.get('p') && YEARS.includes(q.get('p'))) state.idx = YEARS.indexOf(q.get('p'));
  if(q.get('m') && MODES[q.get('m')]) state.mode = q.get('m');
  if(q.get('t') === 'jeonse') state.tab = 'jeonse';
  state.cmp = (q.get('c') || '').split(',').filter(k => BY_KEY.has(k)).slice(0, 4);
  state.policy = q.get('pol') !== '0';
  return q.get('d') && BY_KEY.get(q.get('d'));
}
function toast(msg){
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 1800);
}
$('shareBtn').onclick = async () => {
  writeHash();
  const url = (SITE_CONFIG.siteUrl || location.href.split('#')[0]) + location.hash;
  try { await navigator.clipboard.writeText(url); toast('현재 화면 링크를 복사했습니다'); }
  catch(e){ window.prompt('아래 링크를 복사하세요', url); }
};

// ================= 이용 안내 =================
const openInfo = e => { if(e) e.preventDefault(); $('infoModal').classList.add('open'); };
$('infoBtn').onclick = openInfo; $('footerInfo').onclick = openInfo;
$('infoClose').onclick = () => $('infoModal').classList.remove('open');
$('infoModal').addEventListener('click', e => { if(e.target.id === 'infoModal') $('infoModal').classList.remove('open'); });
document.addEventListener('keydown', e => { if(e.key === 'Escape') $('infoModal').classList.remove('open'); });

// ================= 방문자 분석 (설정 시) =================
(function analytics(){
  const A = SITE_CONFIG.analytics || {};
  if(A.goatcounter){
    const s = document.createElement('script');
    s.async = true; s.src = 'https://gc.zgo.at/count.js';
    s.dataset.goatcounter = `https://${A.goatcounter}.goatcounter.com/count`;
    document.head.appendChild(s);
  }
  if(A.cloudflareToken){
    const s = document.createElement('script');
    s.defer = true; s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    s.setAttribute('data-cf-beacon', JSON.stringify({token: A.cloudflareToken}));
    document.head.appendChild(s);
  }
})();

// ================= 컨트롤 =================
META.sizes.forEach(s => {
  const b = document.createElement('button');
  b.textContent = s.label; b.dataset.key = s.key;
  b.onclick = () => { state.size = s.key; refreshAll(); resetCalc(); writeHash(); };
  $('sizeBtns').appendChild(b);
});
$('modeSel').innerHTML = Object.entries(MODES).map(([k, m]) => `<option value="${k}">지도: ${m.label}</option>`).join('');
$('modeSel').onchange = e => { state.mode = e.target.value; drawLegend(); drawContours(); refreshMarkers(); writeHash(); };
$('policyChk').onchange = e => { state.policy = e.target.checked; Object.values(charts).forEach(c => c.update()); writeHash(); };
const slider = $('yearSlider');
slider.max = LAST;
slider.oninput = () => setIdx(+slider.value);
let playing = null;
$('playBtn').onclick = () => {
  if(playing){ clearInterval(playing); playing = null; $('playBtn').textContent = '▶ 재생'; return; }
  $('playBtn').textContent = '⏸ 정지';
  if(state.idx >= LAST) setIdx(0);
  playing = setInterval(() => {
    setIdx(state.idx + 1);
    if(state.idx >= LAST){ clearInterval(playing); playing = null; $('playBtn').textContent = '▶ 재생'; }
  }, 600);
};

function setIdx(i){
  state.idx = Math.max(0, Math.min(LAST, i));
  slider.value = state.idx;
  $('yearLabel').textContent = fmtPeriod(YEARS[state.idx], true);
  drawContours(); refreshMarkers(); updateDetail(); drawTimeline();
  Object.entries(charts).forEach(([id, c]) => { if(id !== 'detChart') c.update(); });
  writeHash();
}
function refreshAll(){
  $('sizeBtns').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.key === state.size));
  $('modeSel').value = state.mode;
  $('policyChk').checked = state.policy;
  drawLegend(); drawRegionChart(); drawRank(); drawCompare();
  setIdx(state.idx);
}

// ================= 초기화 =================
hashLock = true;
const initSel = readHash();
drawSource();
refreshAll();
selectDong(initSel || DONGS.find(d => d.dong === '반포동') || DONGS[0], {noPan: !initSel});
if(initSel) map.setView([initSel.lat, initSel.lng], 13);
hashLock = false;
writeHash();
window.addEventListener('hashchange', () => {
  hashLock = true;
  const d = readHash();
  refreshAll();
  if(d && d !== state.sel) selectDong(d);
  hashLock = false;
});
loadBoundary();

window.__app = {state, MODES, calc, setIdx, selectDong, valAt, jrAt, recAt, acqTax, brokerage};  // 디버깅용
})();
