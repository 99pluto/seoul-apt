# -*- coding: utf-8 -*-
"""실거래 원천 데이터 수집 (증분) — 매매 + 전월세.

사용법:
  export MOLIT_API_KEY="공공데이터포털 인증키"
  python pipeline/collect.py                # 없는 달 + 최근 N개월만 수집
  python pipeline/collect.py --max-calls 500

- 저장 위치: data/raw/<구코드>/<YYYYMM>.csv.gz       (매매, 해제 거래 제외)
             data/raw_rent/<구코드>/<YYYYMM>.csv.gz  (전월세, settings.collect_rent=true 일 때)
- 이미 받은 달은 건너뛰고, 신고 지연·해제를 반영하기 위해 최근 refresh_recent_months 개월은 매번 다시 받는다.
- 개발계정 일일 호출 한도가 있으므로 --max-calls 로 끊어서 여러 날에 걸쳐 백필할 수 있다(중단해도 이어받음).
  매매와 전월세는 API 활용신청이 각각 필요하다.
"""
import argparse, csv, datetime, gzip, json, os, sys

sys.path.insert(0, os.path.dirname(__file__))
from molit import RAW_COLUMNS, RAW_COLUMNS_RENT, ApiError, fetch_month, parse_items, parse_rent_items

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CFG = json.load(open(os.path.join(ROOT, "pipeline/config/settings.json"), encoding="utf-8"))

KINDS = {
    "trade": {"dir": "data/raw", "cols": RAW_COLUMNS, "parser": parse_items,
              "url": lambda: os.environ.get("MOLIT_API_URL", CFG["api_url"]), "name": "매매"},
    "rent": {"dir": "data/raw_rent", "cols": RAW_COLUMNS_RENT, "parser": parse_rent_items,
             "url": lambda: os.environ.get("MOLIT_RENT_API_URL", CFG["rent_api_url"]), "name": "전월세"},
}


def month_range(start_ym, end_ym):
    y, m = int(start_ym[:4]), int(start_ym[4:])
    while f"{y:04d}{m:02d}" <= end_ym:
        yield f"{y:04d}{m:02d}"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def raw_path(kind, lawd, ym):
    return os.path.join(ROOT, KINDS[kind]["dir"], lawd, f"{ym}.csv.gz")


def save_rows(path, rows, cols):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default=CFG["start_ym"])
    ap.add_argument("--end", default=datetime.date.today().strftime("%Y%m"))
    ap.add_argument("--max-calls", type=int, default=9000, help="이번 실행의 최대 구·월 요청 수(매매+전월세 합산)")
    args = ap.parse_args()

    key = os.environ.get("MOLIT_API_KEY")
    if not key:
        sys.exit("환경변수 MOLIT_API_KEY 가 없습니다.")

    kinds = ["trade"] + (["rent"] if CFG.get("collect_rent") else [])
    months = list(month_range(args.start, args.end))
    recent = set(months[-CFG["refresh_recent_months"]:])
    todo = [(k, gu, lawd, ym) for k in kinds for gu, lawd in CFG["gu_codes"].items() for ym in months
            if ym in recent or not os.path.exists(raw_path(k, lawd, ym))]
    # 최근 달 우선 → 매매 우선 → 과거 순
    todo.sort(key=lambda t: (t[3] not in recent, t[0] != "trade", t[3]))

    print(f"수집 대상 {len(todo)}건 (이번 실행 최대 {args.max_calls}건)")
    done, blocked = 0, set()
    for kind, gu, lawd, ym in todo[:args.max_calls]:
        if kind in blocked:
            continue
        K = KINDS[kind]
        try:
            rows = fetch_month(K["url"](), key, lawd, ym, parser=K["parser"])
        except ApiError as e:
            # 키 미등록·일일 한도 초과 등: 해당 종류만 중단, 받은 분은 저장된 상태 유지
            print(f"[중단] {K['name']} {gu} {ym}: {e}")
            blocked.add(kind)
            continue
        except Exception as e:
            print(f"[건너뜀] {K['name']} {gu} {ym}: {e}")
            continue
        save_rows(raw_path(kind, lawd, ym), rows, K["cols"])
        done += 1
        if done % 100 == 0:
            print(f"  {done}/{min(len(todo), args.max_calls)} ...")
    if done == 0 and blocked:
        sys.exit(1)
    left = sum(1 for t in todo if not os.path.exists(raw_path(t[0], t[2], t[3])))
    print(f"완료 {done}건, 남은 백필 {left}건" + (" — 다음 실행에서 이어받습니다." if left else ""))


if __name__ == "__main__":
    main()
