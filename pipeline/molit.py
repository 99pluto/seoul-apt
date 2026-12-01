# -*- coding: utf-8 -*-
"""국토교통부 아파트 매매 실거래가 상세 API 클라이언트 + XML 파서.

신규 API(영문 태그: aptNm, dealAmount ...)와 구 API(한글 태그: 아파트, 거래금액 ...)를 모두 인식한다.
"""
import time
import xml.etree.ElementTree as ET
import urllib.error
import urllib.parse
import urllib.request

# 표준 필드명 -> 가능한 태그명들
FIELDS = {
    "apt": ["aptNm", "아파트"],
    "apt_seq": ["aptSeq"],
    "dong": ["umdNm", "법정동"],
    "jibun": ["jibun", "지번"],
    "amount": ["dealAmount", "거래금액"],
    "year": ["dealYear", "년"],
    "month": ["dealMonth", "월"],
    "day": ["dealDay", "일"],
    "area": ["excluUseAr", "전용면적"],
    "floor": ["floor", "층"],
    "build_year": ["buildYear", "건축년도"],
    "cancel": ["cdealType", "해제여부"],
    "deal_type": ["dealingGbn", "거래유형"],
}

RAW_COLUMNS = ["dong", "apt", "apt_seq", "jibun", "ymd", "amount", "area", "floor", "build_year", "deal_type"]

# 전월세 API (RTMSDataSvcAptRent)
FIELDS_RENT = {
    "apt": ["aptNm", "아파트"],
    "apt_seq": ["aptSeq"],
    "dong": ["umdNm", "법정동"],
    "jibun": ["jibun", "지번"],
    "deposit": ["deposit", "보증금액", "보증금"],
    "rent": ["monthlyRent", "월세금액", "월세"],
    "year": ["dealYear", "년"],
    "month": ["dealMonth", "월"],
    "day": ["dealDay", "일"],
    "area": ["excluUseAr", "전용면적"],
    "contract_type": ["contractType", "계약구분"],
}
RAW_COLUMNS_RENT = ["dong", "apt", "apt_seq", "jibun", "ymd", "deposit", "rent", "area", "contract_type"]


class ApiError(Exception):
    pass


def _text(item, names):
    for n in names:
        el = item.find(n)
        if el is not None and el.text is not None:
            return el.text.strip()
    return ""


def _check(root):
    code = (root.findtext(".//resultCode") or "").strip()
    if code and code not in ("00", "000"):
        raise ApiError(f"API 오류 {code}: {root.findtext('.//resultMsg')}")
    auth = root.findtext(".//returnAuthMsg")
    if auth:
        raise ApiError(f"인증 오류: {auth} ({root.findtext('.//returnReasonCode')})")
    return int(root.findtext(".//totalCount") or 0)


def parse_rent_items(xml_text):
    """전월세 XML -> (rows, total_count)."""
    root = ET.fromstring(xml_text)
    total = _check(root)
    rows = []
    for it in root.iter("item"):
        r = {k: _text(it, v) for k, v in FIELDS_RENT.items()}
        try:
            deposit = int(r["deposit"].replace(",", ""))
            rent = int((r["rent"] or "0").replace(",", ""))
            area = float(r["area"])
            ymd = f"{int(r['year']):04d}{int(r['month']):02d}{int(r['day'] or 1):02d}"
        except ValueError:
            continue
        rows.append({"dong": r["dong"], "apt": r["apt"], "apt_seq": r["apt_seq"], "jibun": r["jibun"],
                     "ymd": ymd, "deposit": deposit, "rent": rent, "area": area,
                     "contract_type": r["contract_type"]})
    return rows, total


def parse_items(xml_text):
    """XML 응답 -> (rows, total_count). 해제(취소)된 거래는 제외."""
    root = ET.fromstring(xml_text)
    code = (root.findtext(".//resultCode") or "").strip()
    if code and code not in ("00", "000"):
        raise ApiError(f"API 오류 {code}: {root.findtext('.//resultMsg')}")
    # 공공데이터포털 게이트웨이 오류(키 미등록 등)
    auth = root.findtext(".//returnAuthMsg")
    if auth:
        raise ApiError(f"인증 오류: {auth} ({root.findtext('.//returnReasonCode')})")
    total = int(root.findtext(".//totalCount") or 0)
    rows = []
    for it in root.iter("item"):
        r = {k: _text(it, v) for k, v in FIELDS.items()}
        if r["cancel"] in ("O", "o"):
            continue
        try:
            amount = int(r["amount"].replace(",", ""))
            area = float(r["area"])
            ymd = f"{int(r['year']):04d}{int(r['month']):02d}{int(r['day'] or 1):02d}"
        except ValueError:
            continue
        rows.append({
            "dong": r["dong"], "apt": r["apt"], "apt_seq": r["apt_seq"], "jibun": r["jibun"],
            "ymd": ymd, "amount": amount, "area": area, "floor": r["floor"],
            "build_year": r["build_year"], "deal_type": r["deal_type"],
        })
    return rows, total


def fetch_month(api_url, service_key, lawd_cd, deal_ym, rows_per_page=1000, retries=3, parser=None):
    """한 구·한 달치 전체 거래(페이지 반복)."""
    parser = parser or parse_items
    out, page = [], 1
    while True:
        # 포털 발급 '디코딩' 키를 넣으면 여기서 인코딩됨. 이미 인코딩된 키면 그대로 사용.
        key = service_key if "%" in service_key else urllib.parse.quote(service_key, safe="")
        qs = urllib.parse.urlencode({"LAWD_CD": lawd_cd, "DEAL_YMD": deal_ym,
                                     "pageNo": page, "numOfRows": rows_per_page})
        url = f"{api_url}?serviceKey={key}&{qs}"
        for attempt in range(retries):
            try:
                try:
                    with urllib.request.urlopen(url, timeout=30) as resp:
                        body = resp.read().decode("utf-8")
                except urllib.error.HTTPError as e:
                    # 키 미등록 등은 403 + XML 본문으로 옴 → 파서가 ApiError로 바꿔 즉시 중단
                    body = e.read().decode("utf-8", "replace")
                    if "<" not in body:
                        raise
                rows, total = parser(body)
                break
            except ApiError:
                raise
            except Exception:
                if attempt == retries - 1:
                    raise
                time.sleep(2 * (attempt + 1))
        out.extend(rows)
        if page * rows_per_page >= total or total == 0:
            return out
        page += 1
