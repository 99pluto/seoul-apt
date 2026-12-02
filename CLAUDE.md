# 서울 아파트 시세 지도

서울 124개 동 대장아파트의 평형별 평당가·전세가율·전고점 대비 수준을 지도 등고선과 반기별 추이로 보여주는 정적 웹사이트. GitHub Pages로 배포하고, GitHub Actions가 국토교통부 실거래 API로 데이터를 매일 갱신한다.

## 구조

```
index.html                 화면 마크업, OG 태그 (CDN: Leaflet 1.9.4, d3 7, Chart.js 4)
assets/app.js              앱 로직 전체 (지도·등고선·차트·계산기·검색·URL 상태) — IIFE 하나
assets/policy.js           POLICY_EVENTS(정책 연표), RULES(계산기 규정, asOf 기준일)
assets/config.js           SITE_CONFIG: 타일, 서울 경계 GeoJSON 경로, 방문자 분석
assets/style.css           다크 테마, 900px 이하 모바일 레이아웃
seoul_apt_data.js/.json    화면이 읽는 데이터 (const SEOUL_APT_DATA). 빌드 산출물 — 직접 수정 금지
seoul_apt_data.xlsx        같은 데이터 Excel
gen_data.py                실거래 연동 전 추정 데이터 생성기 (meta.source 없음 → 화면에 '추정' 배지)
pipeline/molit.py          국토부 API 클라이언트·XML 파서 (매매 + 전월세, 신·구 태그 모두 인식)
pipeline/collect.py        증분 수집 → data/raw/<구코드>/<YYYYMM>.csv.gz, data/raw_rent/...
pipeline/build.py          대장 자동 선정 + 반기 중위값 집계 → seoul_apt_data.* (meta.source='molit')
pipeline/config/           settings.json(평형 구간·선정 기준·공급면적 계수 등), dongs.json(대상 동·좌표·override)
pipeline/tests/            API 키 없이 모의 서버로 수집→빌드 end-to-end 테스트
.github/workflows/update-data.yml   매일 06:40 KST 수집·빌드·커밋 (Secret: MOLIT_API_KEY)
```

## 명령

```bash
python3 -m http.server 8000            # 로컬 미리보기 → http://localhost:8000 (file:// 로 열면 경계 GeoJSON fetch 실패)
python3 pipeline/tests/test_pipeline.py   # 파이프라인 테스트 (openpyxl 필요)
MOLIT_API_KEY=... python3 pipeline/collect.py --max-calls 500 && python3 pipeline/build.py
python3 gen_data.py                    # 추정 데이터 재생성 (실데이터를 덮어쓰므로 주의)
```

## 데이터 스키마 (seoul_apt_data.js)

- `meta.years`: 반기 라벨 배열 `"2016상"…"2026하"`. `meta.partial_last`: 마지막 반기 진행 중 여부
- `dongs[].prices[s|m|l]`: `ppy`(만원/평), `avg`(중위 매매가 억), `n`(거래수), `jeonse.dep`(전세 중위 억), `jeonse.n` — 거래 없는 반기는 `null`
- 화면은 `null`을 직전 값으로 대체(carry-forward)하고 흐리게 표시
- 평당가 = 거래금액 ÷ (전용면적 × 1.33 ÷ 3.3058)

## 규칙

- 정책·대출·세제 수치를 바꾸면 `assets/policy.js`의 `RULES.asOf`도 갱신한다. 계산기 화면에 기준일로 표시된다.
- 새 지도 지표는 `app.js`의 `MODES`에 `get/th/color/fmt`를 추가하면 범례·마커·등고선에 자동 반영된다.
- URL 해시로 상태 공유: `#d=구/동&s=&p=&m=&t=&c=&pol=` — 새 상태를 추가하면 `writeHash`/`readHash` 둘 다 고친다.
- 사용자 입력을 innerHTML에 넣을 때는 `esc()`를 쓴다.

## 현재 상태·남은 일

- 실거래 연동 완료(2026-12-02 백필 끝). 매매는 '일반' API(RTMSDataSvcAptTrade) — 승인된 게 이것뿐이라 '상세'(AptTradeDev)는 키 미등록 오류.
  일반 API는 aptSeq가 없어 매매 단지 식별은 '단지명|지번', 전월세(aptSeq 있음)와는 단지명·지번으로 매칭
- Actions 한 번은 120분 제한 — 대량 재수집은 max_calls 1800 안팎으로 나누고, 이전 실행이 커밋한 뒤 다음을 시작(동시 대기열은 옛 커밋을 체크아웃함)
- CARTO 타일은 API 키 필요로 바뀌어 Esri Dark Gray 사용, Chart.js는 jsdelivr(cdnjs 4.4.4 경로 404)
- 배포 주소: https://99pluto.github.io/seoul-apt/ (og 태그·config.siteUrl 반영 완료)
- 토지거래허가구역 지정이 2026-12-31 만료 — 연장 결정(12월 예정) 후 `policy.js` checklist 갱신
- 서울 경계 GeoJSON은 CDN(jsdelivr)에서 받음. 원하면 `assets/seoul_gu.geojson`으로 내려받아 두면 우선 사용
