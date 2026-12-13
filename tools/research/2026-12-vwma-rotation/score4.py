# 거가중 순환매 4차 채점: 시작 자리 넓히기 (규칙: RULES.md "4차" — 결과 보기 전에 정함)
# 돌리기: python -X utf8 tools/research/2026-12-vwma-rotation/score4.py   (봉은 fetch.py로)
# 결과: 화면 + tools/research/_data/vwrot/result4.txt
import bisect
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import score as S  # noqa: E402
import score2 as S2  # noqa: E402
import score3 as S3  # noqa: E402

QS = (0.5, 0.6, 0.7, 0.8, 0.95, 0.99)
VARIANTS = (("P80 상위 20 % (지금)", "q", 0.8), ("P70 상위 30 %", "q", 0.7), ("P60 상위 40 %", "q", 0.6),
            ("A2 ATR 2배", "atr", 2.0), ("A15 ATR 1.5배", "atr", 1.5))
TREND = (True, "zero", False)
CARE = (False, "zero", True)  # 3차 C3: 대응 없이 + 끝내기 = 대응 자리
MONTH = 30.4375 * 86400


def quantiles(g):
    """봉 i: 봉 i−2190 … i−1의 |g| 분위수 dict (1차 thresholds와 같은 창 · 같은 계산), 모자라면 None"""
    n = len(g)
    out = [None] * n
    win, vals = [], []
    for i in range(n):
        if i >= 1:
            x = g[i - 1]
            vals.append(x)
            if x is not None:
                bisect.insort(win, abs(x))
            if len(vals) > S.YEAR:
                y = vals[-S.YEAR - 1]
                if y is not None:
                    win.pop(bisect.bisect_left(win, abs(y)))
        if len(vals) < S.YEAR or len(win) < S.YEAR:
            continue
        m = len(win)
        out[i] = {q: win[math.ceil(q * m) - 1] for q in QS}
    return out


def atr_pct(B, L):
    h, l, c, n = B["h"], B["l"], B["c"], B["n"]
    tr = [h[0] - l[0]] + [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, n)]
    a = S.rma(tr, 14)
    return [None if a[i] is None or L["vw"][i] is None else a[i] / L["vw"][i] * 100 for i in range(n)]


def make_th(Q, ap, kind, x):
    """봉 i → (R, TB, TX, P50) · 'hi'(s ≥ T5라 시작 안 함) · None"""
    def th(i):
        q = Q[i]
        if q is None:
            return None
        if kind == "q":
            s = q[x]
        else:
            if ap[i] is None:
                return None
            s = x * ap[i]
        t5, tb = q[0.95], q[0.99]
        if not (t5 < tb):
            return None
        if s >= t5:
            return "hi"
        return ([s + (t5 - s) * k / 4 for k in range(5)], tb, tb + (tb - t5), q[0.5])
    return th


def episodes4(B, L, th, reg):
    g = L["g"]
    out, hi = [], 0
    i = 1
    while i < B["n"]:
        t = th(i)
        if t is None or g[i] is None or g[i - 1] is None:
            i += 1
            continue
        if t == "hi":
            i += 1
            continue
        s = t[0][0]
        d = -1 if (g[i] >= s and g[i - 1] < s) else +1 if (-g[i] >= s and -g[i - 1] < s) else None
        if d is None:
            i += 1
            continue
        k = S3.kind_of(reg[i], d)
        r = S3.play(B, L, i, d, t, TREND if k == "추세" else CARE)
        if r is None:
            break
        r["kind"] = k
        out.append(r)
        i = r["end"] + 1
    return out


def randoms4(B, L, th, reg):
    """같은 모양을 37봉마다: 추세 몫(강세 && g<0 → 롱, 약세 && g>0 → 숏)과 역추세 몫(나머지, 전환은 g 반대)"""
    g = L["g"]
    tr, ct = [], []
    first = next(i for i in range(B["n"]) if th(i) not in (None, "hi"))
    for i in range(first, B["n"], S.EVERY):
        t = th(i)
        if t in (None, "hi") or g[i] is None or g[i] == 0:
            continue
        rg = reg[i]
        d = +1 if g[i] < 0 else -1  # VWMA 쪽으로 돌아오는 방향
        k = S3.kind_of(rg, d)
        r = S3.play(B, L, i, d, t, TREND if k == "추세" else CARE, shift=abs(g[i]) - t[0][0])
        if r is not None:
            (tr if k == "추세" else ct).append(r)
    return tr, ct


f = lambda x: "—" if x is None else f"{x:+.2f}"


def main():
    S2.selftest()
    S3.selftest()
    out, res = [], {}
    for sym in ("BTCUSDT", "ETHUSDT", "SOLUSDT"):
        B = S.load(sym)
        reg = S.regimes(B)
        L = S2.line(B, "vwma")
        Q = quantiles(L["g"])
        ap = atr_pct(B, L)
        valid = [i for i in range(B["n"]) if Q[i] is not None and reg[i] is not None]
        months = (B["t"][valid[-1]] - B["t"][valid[0]]) / MONTH
        if sym == "BTCUSDT":  # 맞춤 확인: P80 = 3차 C3와 판 단위로 같아야 한다
            old = S3.episodes3(B, L, S2.thresholds2(L["g"]), reg, CARE)
            new = episodes4(B, L, make_th(Q, ap, "q", 0.8), reg)
            assert [(r["start"], r["end"], round(r["net"], 9)) for r in old] == [(r["start"], r["end"], round(r["net"], 9)) for r in new], "P80 ≠ 3차"
            print(f"맞춤 확인 OK: P80 = 3차 C3 ({len(new)}판 똑같음)")
        med = sorted(x for x in ap[valid[0]:] if x is not None)
        out.append(f"\n== {sym} · 채점 {months:.0f}달 · 4시간봉 ATR 중간값 {med[len(med) // 2]:.2f}% (ATR 2배 ≈ {2 * med[len(med) // 2]:.1f}%) · 지금 1년 순위: "
                   + " · ".join(f"{int(q * 100)}% {Q[valid[-1]][q]:.2f}" for q in QS))
        for vname, kind, x in VARIANTS:
            th = make_th(Q, ap, kind, x)
            eps = episodes4(B, L, th, reg)
            rt, rc = randoms4(B, L, th, reg)
            hi = sum(1 for i in valid if th(i) == "hi")
            tr = [r for r in eps if r["kind"] == "추세"]
            ct = [r for r in eps if r["kind"] != "추세"]
            s_all, s_tr, s_ct = S3.st(eps), S3.st(tr), S3.st(ct)
            a_tr, a_ct = S3.st(rt), S3.st(rc)
            res[(sym, vname)] = (s_tr, a_tr, s_ct, a_ct)
            h = lambda rs, a: S3.st([r for r in rs if (r["t"] < S2.HALF) == a])
            days = sorted(r["days"] for r in eps)
            out.append(f"\n  [{vname}] 한 달 {len(eps) / months:.1f}판 (추세 {len(tr) / months:.1f}) · 전체 {len(eps)}판 합계 {f(s_all and s_all['sum'])}% · 한 판 보통 {days[len(days) // 2]:.0f}일"
                       + (f" · 상위 5 % 넘어 시작 안 한 봉 {hi}" if hi else ""))
            for name, s, a, rs in (("추세 몫", s_tr, a_tr, tr), ("역추세+전환 몫", s_ct, a_ct, ct)):
                if not s:
                    out.append(f"    {name} 0판"); continue
                b1, b2 = h(rs, True), h(rs, False)
                out.append(f"    {name} {s['n']}판 평균 {f(s['mean'])}% (이김 {s['win']:.0f}%) · 아무 때나 {f(a and a['mean'])}% → 차이 {f(a and s['mean'] - a['mean'])}%p"
                           f" · 가장 나쁜 판 {f(s['worst'])}% · 크게 물림 {f(s['mae'])}% · 2024 전 {f(b1 and b1['mean'])} / 뒤 {f(b2 and b2['mean'])}")
    out.append("\n== 판정 (BTC · ETH 둘 다: 수수료 뺀 평균 > 0 이고 아무 때나보다 높음)")
    for vname, *_ in VARIANTS:
        ok = {0: True, 1: True}
        for sym in ("BTCUSDT", "ETHUSDT"):
            s_tr, a_tr, s_ct, a_ct = res[(sym, vname)]
            for k, (s, a) in enumerate(((s_tr, a_tr), (s_ct, a_ct))):
                if not s or s["mean"] <= 0 or (a and s["mean"] <= a["mean"]):
                    ok[k] = False
        half = all(res[(sym, vname)][0] and res[(sym, "P80 상위 20 % (지금)")][0]
                   and res[(sym, vname)][0]["mean"] < res[(sym, "P80 상위 20 % (지금)")][0]["mean"] / 2 for sym in ("BTCUSDT", "ETHUSDT"))
        out.append(f"  {vname}: 추세 몫 {'합격' if ok[0] else '불합격'} · 역추세 몫 {'합격' if ok[1] else '불합격'}"
                   + (" · 질이 절반 아래로 (BTC · ETH 둘 다)" if half else ""))
    text = "\n".join(out)
    print(text)
    (S.DATA / "result4.txt").write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
