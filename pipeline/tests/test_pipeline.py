# -*- coding: utf-8 -*-
"""API 키 없이 파이프라인 전체를 검증하는 테스트.

실제 API와 같은 형식의 XML을 돌려주는 모의 서버를 띄워 collect.py -> build.py 를 임시 폴더에서 실행한다.
  python pipeline/tests/test_pipeline.py
"""
import json, os, random, shutil, subprocess, sys, tempfile, threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(PROJECT, "pipeline"))
from molit import ApiError, fetch_month, parse_items

NEW_XML = """<?xml version="1.0" encoding="UTF-8"?><response><header><resultCode>000</resultCode><resultMsg>OK</resultMsg></header>
<body><items>
<item><aptNm>테스트자이</aptNm><aptSeq>11650-1</aptSeq><umdNm>반포동</umdNm><jibun>1</jibun><dealAmount>  250,000</dealAmount>
<dealYear>2025</dealYear><dealMonth>3</dealMonth><dealDay>7</dealDay><excluUseAr>84.97</excluUseAr><floor>12</floor>
<buildYear>2016</buildYear><cdealType> </cdealType><dealingGbn>중개거래</dealingGbn></item>
<item><aptNm>테스트자이</aptNm><aptSeq>11650-1</aptSeq><umdNm>반포동</umdNm><jibun>1</jibun><dealAmount>260,000</dealAmount>
<dealYear>2025</dealYear><dealMonth>3</dealMonth><dealDay>9</dealDay><excluUseAr>84.97</excluUseAr><floor>3</floor>
<buildYear>2016</buildYear><cdealType>O</cdealType><dealingGbn>중개거래</dealingGbn></item>
</items><numOfRows>10</numOfRows><pageNo>1</pageNo><totalCount>2</totalCount></body></response>"""

OLD_XML = """<response><header><resultCode>00</resultCode></header><body><items>
<item><거래금액>   95,000</거래금액><건축년도>2008</건축년도><년>2019</년><월>11</월><일>2</일><법정동> 잠실동</법정동>
<아파트>엘스</아파트><전용면적>84.8</전용면적><지번>19</지번><층>20</층><해제여부></해제여부></item>
</items><totalCount>1</totalCount></body></response>"""

ERR_XML = """<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg>
<returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>"""


def test_parse():
    rows, total = parse_items(NEW_XML)
    assert total == 2 and len(rows) == 1, "해제 거래는 제외돼야 함"
    r = rows[0]
    assert r["amount"] == 250000 and r["ymd"] == "20250307" and r["area"] == 84.97 and r["apt_seq"] == "11650-1"
    rows, _ = parse_items(OLD_XML)
    assert rows[0]["dong"] == "잠실동" and rows[0]["amount"] == 95000 and rows[0]["ymd"] == "20191102"
    try:
        parse_items(ERR_XML); assert False
    except ApiError:
        pass
    print("✓ XML 파싱 (신규·구 형식, 해제거래 제외, 인증오류 감지)")


# ---------------- 모의 API 서버 ----------------
def synth_trades():
    """추정 데이터의 가격 흐름으로 구·월별 가짜 실거래 생성 (대장 1 + 일반 2 + 거래 적은 고가 1 단지)."""
    rnd = random.Random(7)
    cfg = json.load(open(os.path.join(PROJECT, "pipeline/config/settings.json"), encoding="utf-8"))
    dongs = json.load(open(os.path.join(PROJECT, "pipeline/config/dongs.json"), encoding="utf-8"))["dongs"]
    # 시드는 추정 데이터 생성기로 임시 폴더에 만든다 (저장소의 seoul_apt_data.json은 실데이터로 바뀌므로 쓰지 않음).
    # gen_data.py는 JSON을 먼저 쓰고 마지막에 openpyxl로 xlsx를 쓰므로, openpyxl이 없어 실패해도 JSON은 남는다.
    seed_dir = tempfile.mkdtemp(prefix="seed_")
    subprocess.run([sys.executable, os.path.join(PROJECT, "gen_data.py")], cwd=seed_dir,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    est = {d["dong"]: d for d in json.load(open(os.path.join(seed_dir, "seoul_apt_data.json"), encoding="utf-8"))["dongs"]}
    shutil.rmtree(seed_dir, ignore_errors=True)
    areas = {"s": 59.97, "m": 84.95, "l": 114.8}
    by = {}
    for d in dongs:
        lawd = cfg["gu_codes"][d["gu"]]
        e = est[d["dong"]]
        cxs = [(d["hint"], 1.0, 3), (d["dong"][:2] + "현대", 0.8, 3), (d["dong"][:2] + "한신", 0.7, 2), (d["dong"][:2] + "펜트하우스", 1.6, 0.05)]
        for k, (name, mult, rate) in enumerate(cxs):
            for y in range(2016, 2027):
                for m in range(1, 13):
                    ym = f"{y}{m:02d}"
                    if ym > "202610":
                        continue
                    hi = min((y - 2016) * 2 + (0 if m <= 6 else 1), 19)
                    for sk, area in areas.items():
                        base = e["prices"][sk]["ppy"][hi] * (0.95 if y == 2026 else 1)
                        for _ in range(rnd.choices([0, 1, 2], [1, rate, rate / 2])[0] if rate >= 1 else int(rnd.random() < rate)):
                            ppy = base * mult * rnd.uniform(0.93, 1.07)
                            amt = int(ppy * area * 1.33 / 3.3058)
                            by.setdefault((lawd, ym), []).append(dict(
                                # 실제 매매(일반) API는 aptSeq를 주지 않음 → 단지명|지번으로 식별
                                aptNm=name, umdNm=d["dong"], jibun=str(k + 1),
                                dealAmount=f"{amt:,}", dealYear=y, dealMonth=m, dealDay=rnd.randint(1, 28),
                                excluUseAr=area, floor=rnd.randint(1, 30), buildYear=2000 + k,
                                cdealType="O" if rnd.random() < 0.03 else "",
                                dealingGbn="직거래" if rnd.random() < 0.05 else "중개거래"))
                        # 전월세: 전세(신규/갱신) + 월세
                        if rate >= 1 and rnd.random() < 0.8:
                            avg = base * mult * area * 1.33 / 3.3058
                            for ctype, ratio, mrent in [("신규", 0.5, 0), ("갱신", 0.35, 0), ("신규", 0.3, 150)]:
                                by.setdefault(("rent", lawd, ym), []).append(dict(
                                    aptNm=name, aptSeq=f"{lawd}-{d['dong']}-{k}", umdNm=d["dong"], jibun=str(k + 1),
                                    deposit=f"{int(avg * ratio * rnd.uniform(0.95, 1.05)):,}", monthlyRent=mrent,
                                    dealYear=y, dealMonth=m, dealDay=rnd.randint(1, 28), excluUseAr=area,
                                    contractType=ctype))
    return by


def make_handler(store):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            q = urllib.parse.parse_qs(u.query)
            k = (q["LAWD_CD"][0], q["DEAL_YMD"][0])
            items = store.get(("rent",) + k if u.path.endswith("/rent") else k, [])
            page, n = int(q["pageNo"][0]), int(q["numOfRows"][0])
            chunk = items[(page - 1) * n: page * n]
            body = "".join("<item>" + "".join(f"<{k}>{v}</{k}>" for k, v in it.items()) + "</item>" for it in chunk)
            xml = (f"<response><header><resultCode>000</resultCode></header><body><items>{body}</items>"
                   f"<totalCount>{len(items)}</totalCount></body></response>")
            self.send_response(200); self.end_headers(); self.wfile.write(xml.encode())
    return H


def test_end_to_end():
    store = synth_trades()
    srv = HTTPServer(("127.0.0.1", 0), make_handler(store))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_port}/api"

    # 페이지 반복 확인
    key = max((k for k in store if k[0] != "rent"), key=lambda k: len(store[k]))
    rows = fetch_month(url, "TESTKEY", key[0], key[1], rows_per_page=20)
    assert len(rows) == sum(1 for it in store[key] if it["cdealType"] != "O"), "페이지 반복 수집 누락"
    print(f"✓ 페이지 반복 수집 ({len(store[key])}건 / 20건씩)")

    tmp = tempfile.mkdtemp()
    try:
        for f in ["seoul_apt_data.json"]:
            shutil.copy(os.path.join(PROJECT, f), tmp)
        shutil.copytree(os.path.join(PROJECT, "pipeline"), os.path.join(tmp, "pipeline"),
                        ignore=shutil.ignore_patterns("tests", "__pycache__"))
        env = dict(os.environ, MOLIT_API_KEY="TESTKEY", MOLIT_API_URL=url, MOLIT_RENT_API_URL=url + "/rent")
        run = lambda *a: subprocess.run([sys.executable, *a], cwd=tmp, env=env, check=True, capture_output=True, text=True)
        out = run("pipeline/collect.py", "--end", "202610", "--max-calls", "3000")
        assert "남은 백필" in out.stdout
        out = run("pipeline/collect.py", "--end", "202610")      # 이어받기
        print("✓ 증분 수집 + 한도 분할 이어받기")
        out = run("pipeline/build.py")
        print("  " + out.stdout.strip())
        data = json.load(open(os.path.join(tmp, "seoul_apt_data.json"), encoding="utf-8"))
        m = data["meta"]
        assert m["source"] == "molit" and m["years"][-1] == "2026하" and m["partial_last"] and m["last_month"] == "2026.10"
        assert len(m["years"]) == 22 and m["count"] == 124
        sel = {}
        for d in data["dongs"]:
            sel[d["selection"]] = sel.get(d["selection"], 0) + 1
            assert "펜트하우스" not in d["apt"], f"거래 적은 단지가 대장으로 뽑힘: {d['dong']}"
            for s in d["prices"].values():
                assert len(s["ppy"]) == len(s["n"]) == 22
        ban = next(d for d in data["dongs"] if d["dong"] == "반포동")
        assert ban["apt"] == "아크로리버파크", ban["apt"]
        print(f"✓ 대장 자동 선정 {sel} — 거래 적은 고가 단지 제외, 반포동={ban['apt']}")
        print(f"  반포동 30평대 평당가: {ban['prices']['m']['ppy'][-6:]} / 거래수 {ban['prices']['m']['n'][-6:]}")
        pm = ban["prices"]["m"]
        ratios = [j / a for j, a in zip(pm["jeonse"]["dep"], pm["avg"]) if j and a]
        assert ratios and 0.4 < sum(ratios) / len(ratios) < 0.6, f"전세가율 이상(갱신·월세 혼입?): {sum(ratios)/len(ratios):.2f}"
        print(f"✓ 전세 집계(신규 전세만) — 반포동 평균 전세가율 {100*sum(ratios)/len(ratios):.0f}% (모의 기대값 50%)")
        if os.environ.get("KEEP_MOCK"):
            shutil.copy(os.path.join(tmp, "seoul_apt_data.js"), os.environ["KEEP_MOCK"])
        assert os.path.exists(os.path.join(tmp, "seoul_apt_data.xlsx"))
        print("✓ JSON/JS/XLSX 생성")
    finally:
        srv.shutdown()
        shutil.rmtree(tmp)


if __name__ == "__main__":
    test_parse()
    test_end_to_end()
    print("모든 테스트 통과")
