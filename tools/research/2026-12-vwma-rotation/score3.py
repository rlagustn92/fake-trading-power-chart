# 거가중 순환매 3차 채점: 양방향 + 역추세 조심 (규칙: RULES.md "3차" — 결과 보기 전에 정함)
# 돌리기: python -X utf8 tools/research/2026-12-vwma-rotation/score3.py   (봉은 fetch.py로)
# 결과: 화면 + tools/research/_data/vwrot/result3.txt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import score as S  # noqa: E402
import score2 as S2  # noqa: E402

VARIANTS = (("C0 그대로", True, "zero", False), ("C1 대응 없이", False, "zero", False),
            ("C2 대응 없이 + 익절 짧게", False, "p50", False), ("C3 대응 없이 + 끝내기 당김", False, "zero", True))


def play(B, L, start, d, th, rule, shift=0.0):
    reserve, tp, pull = rule
    if pull:
        R, TB, TX, P50 = th
        th = (R, TB, TB, P50)  # 끝내기 = 대응 자리
    return S2.run2(B, L, start, d, th, tp, reserve, shift)


TREND = (True, "zero", False)


def kind_of(reg, d):
    if reg == "강세":
        return "추세" if d > 0 else "역추세"
    if reg == "약세":
        return "추세" if d < 0 else "역추세"
    return "전환"


def episodes3(B, L, thr, reg, care):
    g = L["g"]
    out = []
    i = 1
    while i < B["n"]:
        th = thr[i]
        if th is None or g[i] is None or g[i - 1] is None:
            i += 1
            continue
        R1 = th[0][0]
        d = -1 if (g[i] >= R1 and g[i - 1] < R1) else +1 if (-g[i] >= R1 and -g[i - 1] < R1) else None
        if d is None:
            i += 1
            continue
        k = kind_of(reg[i], d)
        r = play(B, L, i, d, th, TREND if k == "추세" else care)
        if r is None:
            break
        r["kind"] = k
        out.append(r)
        i = r["end"] + 1
    return out


def randoms3(B, L, thr, reg, care):
    g = L["g"]
    out = []
    first = next(i for i in range(B["n"]) if thr[i] is not None)
    for i in range(first, B["n"], S.EVERY):
        if thr[i] is None or g[i] is None or g[i] == 0:
            continue
        rg = reg[i]
        if rg == "강세" and g[i] > 0:
            d = -1
        elif rg == "약세" and g[i] < 0:
            d = +1
        elif rg not in ("강세", "약세"):
            d = -1 if g[i] > 0 else +1
        else:
            continue
        r = play(B, L, i, d, thr[i], care, shift=abs(g[i]) - thr[i][0][0])
        if r is not None:
            out.append(r)
    return out


def selftest():
    B = dict(t=[0] * 5, o=[102000, 102000, 104000, 106000, 104900], h=[102000, 104100, 106200, 106100, 105000],
             l=[102000, 101900, 103900, 104700, 100900], c=[102000, 104000, 106000, 104900, 101000], v=[1] * 5, n=5)
    L = dict(kind="vwma", g=None, vw=[100000.0] * 5)
    th = ([2, 2.5, 3, 3.5, 4], 6, 8, 1)
    r = play(B, L, 0, -1, th, (False, "zero", True))
    # 대응 없이, 끝내기 = 대응 자리 106,000 → 평단 103,000 × 5개 → −15,000
    assert r["why"] == "끝내기" and r["adds"] == 0 and abs(r["gross"] + 15000 / 1020000 * 100) < 1e-9, r
    print("계산 확인 OK (끝내기 당김)")


f = lambda x: "—" if x is None else f"{x:+.2f}"


def st(rs):
    if not rs:
        return None
    xs = sorted(r["net"] for r in rs)
    return dict(n=len(xs), mean=sum(xs) / len(xs), sum=sum(xs), worst=xs[0], mae=min(r["mae"] for r in rs),
                win=sum(x > 0 for x in xs) / len(xs) * 100)


def part(name, rs):
    s = st(rs)
    if not s:
        return f"{name} 0판"
    return f"{name} {s['n']}판 평균 {f(s['mean'])}% (이김 {s['win']:.0f}%, 가장 나쁜 판 {f(s['worst'])}%, 크게 물림 {f(s['mae'])}%)"


def main():
    selftest()
    out = []
    verdict = {}
    for sym in ("BTCUSDT", "ETHUSDT", "SOLUSDT"):
        B = S.load(sym)
        reg = S.regimes(B)
        L = S2.line(B, "vwma")
        thr = S2.thresholds2(L["g"])
        only, _ = S2.episodes2(B, L, thr, reg, "zero")
        so = st(only)
        out.append(f"\n== {sym} · VWMA 100 · 2차 (추세 방향만): {so['n']}판 합계 {f(so['sum'])}% · 평균 {f(so['mean'])}%")
        for vname, *rule in VARIANTS:
            care = tuple(rule)
            eps = episodes3(B, L, thr, reg, care)
            rnd = randoms3(B, L, thr, reg, care)
            tr = [r for r in eps if r["kind"] == "추세"]
            ct = [r for r in eps if r["kind"] != "추세"]
            sa, sc, sall = st(rnd), st(ct), st(eps)
            h1 = st([r for r in ct if r["t"] < S2.HALF]); h2 = st([r for r in ct if r["t"] >= S2.HALF])
            out.append(f"\n  [{vname}] 전체 {sall['n']}판 합계 {f(sall['sum'])}% (2차 대비 {f(sall['sum'] - so['sum'])}%p) · 평균 {f(sall['mean'])}%")
            out.append("    " + part("추세 몫", tr))
            out.append("    " + part("역추세+전환 몫", ct) + f" · 아무 때나 {sa['n'] if sa else 0}판 {f(sa and sa['mean'])}% → 차이 {f(sa and sc and sc['mean'] - sa['mean'])}%p")
            out.append("      " + part("역추세", [r for r in ct if r["kind"] == "역추세"]) + " · " + part("전환", [r for r in ct if r["kind"] == "전환"]))
            out.append(f"      2024 전 {h1['n'] if h1 else 0}판 {f(h1 and h1['mean'])}% · 2024~ {h2['n'] if h2 else 0}판 {f(h2 and h2['mean'])}%")
            verdict[(sym, vname)] = (sc, sa, sall, so)
    out.append("\n== 판정 (BTC · ETH 둘 다)")
    for vname, *_ in VARIANTS:
        ok = helps = True
        for sym in ("BTCUSDT", "ETHUSDT"):
            sc, sa, sall, so = verdict[(sym, vname)]
            if not sc or sc["mean"] <= 0 or (sa and sc["mean"] <= sa["mean"]):
                ok = False
            if sall["sum"] <= so["sum"]:
                helps = False
        out.append(f"  {vname}: 역추세 몫 {'합격' if ok else '불합격'} · 양방이 도움 {'예' if helps else '아니오'}")
    text = "\n".join(out)
    print(text)
    (S.DATA / "result3.txt").write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
