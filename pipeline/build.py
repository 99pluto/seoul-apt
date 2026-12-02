# -*- coding: utf-8 -*-
"""원천 실거래(data/raw) -> 동별 대장아파트 반기 시세 데이터(seoul_apt_data.js/json/xlsx).

대장아파트 선정 기준(자동):
  최근 window_months 개월 동안 기준 평형(size_key) 거래가 min_trades 건 이상인 단지 중
  평당가 중위값이 가장 높은 단지. dongs.json 의 override 로 수동 고정 가능.
시세 산출:
  반기(1~6월=상, 7~12월=하)별 대장 단지의 해당 평형 거래만 사용, 중위값.
  평당가 = 거래금액 / (전용면적 x supply_ratio / 3.3058)  -> 공급면적 기준 근사.
"""
import csv, datetime, glob, gzip, json, os, re, statistics, sys
from collections import defaultdict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CFG = json.load(open(os.path.join(ROOT, "pipeline/config/settings.json"), encoding="utf-8"))
DONGS = json.load(open(os.path.join(ROOT, "pipeline/config/dongs.json"), encoding="utf-8"))["dongs"]
RAW_DIR = os.path.join(ROOT, "data/raw")
PY = 3.3058


def norm(s):
    return re.sub(r"[\s\(\)\-·.,]", "", s or "").lower()


def half_of(ymd):
    return f"{ymd[:4]}{'상' if int(ymd[4:6]) <= 6 else '하'}"


def periods_until(last_ym):
    y0 = int(CFG["start_ym"][:4])
    y1, m1 = int(last_ym[:4]), int(last_ym[4:])
    out = []
    for y in range(y0, y1 + 1):
        out.append(f"{y}상")
        if y < y1 or m1 >= 7:
            out.append(f"{y}하")
    return out


def size_of(area):
    for s in CFG["sizes"]:
        if s["min_area"] <= area < s["max_area"]:
            return s["key"]
    return None


def load_rows():
    targets = {(d["gu"], d["dong"]) for d in DONGS}
    rows, last_ym = [], "000000"
    for gu, lawd in CFG["gu_codes"].items():
        for path in sorted(glob.glob(os.path.join(RAW_DIR, lawd, "*.csv.gz"))):
            ym = os.path.basename(path)[:6]
            last_ym = max(last_ym, ym)
            with gzip.open(path, "rt", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if (gu, r["dong"]) not in targets:
                        continue
                    if CFG["exclude_direct_deals"] and r["deal_type"] == "직거래":
                        continue
                    area, amount = float(r["area"]), int(r["amount"])
                    sk = size_of(area)
                    if not sk:
                        continue
                    rows.append({
                        "gu": gu, "dong": r["dong"], "apt": r["apt"], "jibun": r["jibun"],
                        "cx": r["apt_seq"] or f"{r['apt']}|{r['jibun']}",
                        "ymd": r["ymd"], "size": sk, "amount": amount,
                        "ppy": amount / (area * CFG["supply_ratio"] / PY),
                        "build_year": r["build_year"],
                    })
    return rows, last_ym


def load_jeonse():
    """전세(월세 0) 거래 -> {(gu, dong): [row...]}. 신규계약만 사용 옵션."""
    targets = {(d["gu"], d["dong"]) for d in DONGS}
    out = defaultdict(list)
    for gu, lawd in CFG["gu_codes"].items():
        for path in sorted(glob.glob(os.path.join(ROOT, "data/raw_rent", lawd, "*.csv.gz"))):
            with gzip.open(path, "rt", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if (gu, r["dong"]) not in targets or int(r["rent"] or 0) != 0:
                        continue
                    if CFG.get("jeonse_new_only") and r["contract_type"] == "갱신":
                        continue
                    sk = size_of(float(r["area"]))
                    if not sk:
                        continue
                    out[(gu, r["dong"])].append({"apt": r["apt"], "seq": r["apt_seq"], "jibun": r["jibun"],
                                                 "ymd": r["ymd"], "size": sk, "deposit": int(r["deposit"])})
    return out


def months_back(ym, n):
    y, m = int(ym[:4]), int(ym[4:]) - n + 1
    while m <= 0:
        y, m = y - 1, m + 12
    return f"{y:04d}{m:02d}"


def pick_leader(d, cx_rows, window_from):
    L = CFG["leader"]
    stats = []
    for cx, rs in cx_rows.items():
        recent = [r for r in rs if r["size"] == L["size_key"] and r["ymd"][:6] >= window_from]
        stats.append({"cx": cx, "apt": rs[-1]["apt"], "build_year": rs[-1]["build_year"],
                      "n_window": len(recent), "n_total": len(rs),
                      "median_ppy": round(statistics.median([r["ppy"] for r in recent])) if recent else 0})
    if not stats:
        return None, "none", []

    if d.get("override"):
        hit = [s for s in stats if norm(d["override"]) in norm(s["apt"])]
        if hit:
            return max(hit, key=lambda s: s["n_total"]), "override", []

    eligible = sorted([s for s in stats if s["n_window"] >= L["min_trades"]],
                      key=lambda s: s["median_ppy"], reverse=True)
    if L.get("use_hints") and d.get("hint"):
        hit = [s for s in eligible if norm(d["hint"]) in norm(s["apt"]) or norm(s["apt"]) in norm(d["hint"])]
        if hit:
            return hit[0], "hint", eligible[:3]
    if eligible:
        return eligible[0], "auto", eligible[:3]
    # 기준 미달 동: 거래가 가장 많은 단지로 대체(신뢰도 낮음 표시)
    return max(stats, key=lambda s: s["n_total"]), "fallback", []


def build():
    rows, last_ym = load_rows()
    if not rows:
        sys.exit("data/raw 에 데이터가 없습니다. 먼저 collect.py 를 실행하세요.")
    periods = periods_until(last_ym)
    pidx = {p: i for i, p in enumerate(periods)}
    # 마지막 달이 6·12월이 아니거나, 이번 달(아직 신고 진행 중)이면 진행 중 반기
    partial_last = (int(last_ym[4:]) not in (6, 12)
                    or last_ym >= datetime.date.today().strftime("%Y%m"))
    window_from = months_back(last_ym, CFG["leader"]["window_months"])

    by_dong = defaultdict(lambda: defaultdict(list))
    for r in sorted(rows, key=lambda r: r["ymd"]):
        by_dong[(r["gu"], r["dong"])][r["cx"]].append(r)
    jeonse = load_jeonse()

    out, skipped = [], []
    for d in DONGS:
        cx_rows = by_dong.get((d["gu"], d["dong"]), {})
        leader, how, cands = pick_leader(d, cx_rows, window_from)
        if not leader:
            skipped.append(f"{d['gu']} {d['dong']}")
            continue
        # 대장 단지의 전세 거래: 단지코드 일치 → 아니면 단지명(+지번) 일치.
        # 매매 일반 API는 aptSeq를 주지 않아 cx가 '단지명|지번'이고, 전월세는 aptSeq가 있으므로
        # 코드가 서로 다르면 이름·지번으로 맞춘다.
        lrow = cx_rows[leader["cx"]][-1]
        def same_cx(j):
            if j["seq"] and j["seq"] == leader["cx"]:
                return True
            if norm(j["apt"]) != norm(lrow["apt"]):
                return False
            return not (j["jibun"] and lrow["jibun"]) or j["jibun"] == lrow["jibun"]
        jrows = [j for j in jeonse.get((d["gu"], d["dong"]), []) if same_cx(j)]
        prices = {}
        for s in CFG["sizes"]:
            buckets = defaultdict(list)
            for r in cx_rows[leader["cx"]]:
                if r["size"] == s["key"] and half_of(r["ymd"]) in pidx:
                    buckets[pidx[half_of(r["ymd"])]].append(r)
            ppy, avg, n = [None] * len(periods), [None] * len(periods), [0] * len(periods)
            for i, rs in buckets.items():
                ppy[i] = int(round(statistics.median([r["ppy"] for r in rs]) / 10) * 10)
                avg[i] = round(statistics.median([r["amount"] for r in rs]) / 10000, 1)
                n[i] = len(rs)
            jb = defaultdict(list)
            for j in jrows:
                if j["size"] == s["key"] and half_of(j["ymd"]) in pidx:
                    jb[pidx[half_of(j["ymd"])]].append(j["deposit"])
            dep, jn = [None] * len(periods), [0] * len(periods)
            for i, ds in jb.items():
                dep[i] = round(statistics.median(ds) / 10000, 1)
                jn[i] = len(ds)
            prices[s["key"]] = {"ppy": ppy, "avg": avg, "n": n, "jeonse": {"dep": dep, "n": jn}}
        out.append({
            "gu": d["gu"], "dong": d["dong"], "apt": leader["apt"], "lat": d["lat"], "lng": d["lng"],
            "build_year": leader["build_year"], "selection": how,
            "leader_stats": {"n_window": leader["n_window"], "median_ppy": leader["median_ppy"]},
            "candidates": [{"apt": c["apt"], "median_ppy": c["median_ppy"], "n_window": c["n_window"]} for c in cands],
            "prices": prices,
        })

    L = CFG["leader"]
    size_lbl = next(s["label"] for s in CFG["sizes"] if s["key"] == L["size_key"])
    data = {
        "meta": {
            "title": "서울 동별 대장아파트 실거래 시세 추이",
            "source": "molit",
            "years": periods,
            "partial_last": partial_last,
            "last_month": f"{last_ym[:4]}.{last_ym[4:]}",
            "sizes": [{"key": s["key"], "label": s["label"], "py": s["py"]} for s in CFG["sizes"]],
            "unit_ppy": "만원/평", "unit_avg": "억원",
            "updated": datetime.date.today().isoformat(),
            "count": len(out), "skipped": skipped,
            "confidence": CFG["confidence"],
            "criteria": (f"최근 {L['window_months']}개월간 {size_lbl} 거래 {L['min_trades']}건 이상 단지 중 "
                         f"평당가 중위값 1위"),
            "method": (f"반기별 대장 단지의 해당 평형 실거래 중위값. 평당가는 전용면적×{CFG['supply_ratio']}(공급면적 환산) 기준. "
                       f"해제 거래" + (", 직거래" if CFG["exclude_direct_deals"] else "") + " 제외. "
                       f"전세는 월세 0원 계약" + (" 중 신규계약(갱신 제외)" if CFG.get("jeonse_new_only") else "") +
                       "의 보증금 중위값."),
            "note": "출처: 국토교통부 아파트 매매 실거래가(공공데이터포털). 신고기한(30일) 내 미신고분은 추후 반영됩니다.",
        },
        "dongs": out,
    }
    with open(os.path.join(ROOT, "seoul_apt_data.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    with open(os.path.join(ROOT, "seoul_apt_data.js"), "w", encoding="utf-8") as f:
        f.write("const SEOUL_APT_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n")
    write_xlsx(data)
    print(f"빌드 완료: {len(out)}개 동, 기간 {periods[0]}~{periods[-1]}"
          f"{'(진행중)' if partial_last else ''}, 원천 {len(rows):,}건, 제외 동 {len(skipped)}")


def write_xlsx(data):
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill, Alignment
        from openpyxl.utils import get_column_letter
    except ImportError:
        print("openpyxl 미설치: xlsx 생략")
        return
    P = data["meta"]["years"]
    lbl = {s["key"]: s["label"] for s in data["meta"]["sizes"]}
    hdr_fill, hdr_font = PatternFill("solid", start_color="1F4E79"), Font(name="Arial", bold=True, color="FFFFFF")
    base = Font(name="Arial", size=10)
    wb = Workbook()

    def sheet(ws, field, fmt):
        ws.append(["구", "동", "대장아파트", "평형"] + P)
        for d in data["dongs"]:
            for k in lbl:
                p = d["prices"][k]
                vals = p["jeonse"][field[2:]] if field.startswith("j_") else p[field]
                ws.append([d["gu"], d["dong"], d["apt"], lbl[k]] + vals)
        for c in ws[1]:
            c.fill, c.font, c.alignment = hdr_fill, hdr_font, Alignment(horizontal="center")
        for row in ws.iter_rows(min_row=2):
            for c in row:
                c.font = base
                if isinstance(c.value, (int, float)):
                    c.number_format = fmt
        for i, w in enumerate([10, 12, 26, 14] + [8] * len(P), 1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = "E2"

    ws = wb.active; ws.title = "평당가(만원)"; sheet(ws, "ppy", "#,##0")
    sheet(wb.create_sheet("중위매매가(억원)"), "avg", "0.0")
    sheet(wb.create_sheet("거래건수"), "n", "0")
    sheet(wb.create_sheet("전세 중위보증금(억원)"), "j_dep", "0.0")
    sheet(wb.create_sheet("전세 거래건수"), "j_n", "0")
    ws = wb.create_sheet("대장 선정")
    ws.append(["구", "동", "대장아파트", "건축년도", "선정방식", "기준기간 거래수", "기준기간 평당가 중위", "2위 후보", "3위 후보"])
    for d in data["dongs"]:
        c = d["candidates"]
        ws.append([d["gu"], d["dong"], d["apt"], d["build_year"], d["selection"],
                   d["leader_stats"]["n_window"], d["leader_stats"]["median_ppy"],
                   c[1]["apt"] if len(c) > 1 else "", c[2]["apt"] if len(c) > 2 else ""])
    for c in ws[1]:
        c.fill, c.font = hdr_fill, hdr_font
    for i, w in enumerate([10, 12, 26, 10, 10, 14, 18, 26, 26], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws = wb.create_sheet("안내")
    m = data["meta"]
    for line in [m["title"], "", "대장 선정 기준: " + m["criteria"], "산출 방식: " + m["method"], m["note"],
                 f"최신 거래월: {m['last_month']} / 생성일: {m['updated']}"]:
        ws.append([line])
    ws.column_dimensions["A"].width = 110
    wb.save(os.path.join(ROOT, "seoul_apt_data.xlsx"))


if __name__ == "__main__":
    build()
