/* 사이트 설정 — 배포 환경에 맞게 이 파일만 고치면 됩니다. */
const SITE_CONFIG = {
  // 배포 주소 (공유 링크 생성에 사용). 비워두면 현재 주소를 사용.
  siteUrl: 'https://99pluto.github.io/seoul-apt/',

  // 지도 타일. Esri Dark Gray Canvas — 키 없이 사용 가능(소규모·비상업, 출처 표기 필수).
  // (CARTO basemaps는 2026년부터 API 키가 필요해져 교체함.)
  // 상업 서비스 또는 트래픽 증가 시 MapTiler / Stadia / VWorld 등 키 발급 타일로 교체하세요.
  tiles: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors',
    maxZoom: 16,
  },
  // 예) MapTiler: url: 'https://api.maptiler.com/maps/dataviz-dark/{z}/{x}/{y}.png?key=YOUR_KEY'

  // 서울 구 경계(GeoJSON, WGS84). 등고선을 서울 경계 안으로 잘라내고 구 경계선을 그립니다.
  // 로컬 파일(assets/seoul_gu.geojson)을 먼저 찾고, 없으면 CDN에서 받습니다. 둘 다 실패하면 경계 없이 표시.
  boundary: [
    'assets/seoul_gu.geojson',
    'https://cdn.jsdelivr.net/gh/southkorea/seoul-maps@master/kostat/2013/json/seoul_municipalities_geo_simple.json',
  ],

  // 방문자 분석 (값을 넣으면 활성화). 둘 다 쿠키 없는 개인정보 친화형 서비스입니다.
  analytics: {
    goatcounter: '',        // 예) 'seoul-apt'  → https://seoul-apt.goatcounter.com
    cloudflareToken: '',    // Cloudflare Web Analytics 토큰
  },
};
