# 앱 계산 맞춤 확인용: 채점 스크립트(score2 · score3 · score4)가 낸 판을 JSON으로 꺼낸다 → match.html이 앱의 web/indicators/vwrot.js와 판 단위로 비교
# 돌리기: python -X utf8 tools/research/2026-12-vwma-rotation/dump.py   (봉은 fetch.py로) → tools/research/_data/vwrot/py_rounds.json
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import score as S  # noqa: E402
import score2 as S2  # noqa: E402
import score3 as S3  # noqa: E402
import score4 as S4  # noqa: E402

WHY = {"익절": "tp", "끝내기": "exit", "시간": "time"}


def rows(eps):
    return [[r["start"], r["end"], r["d"], WHY[r["why"]], round(r["gross"], 9), round(r["net"], 9), round(r["mae"], 9), r["base"], r["adds"], r["trims"]] for r in eps]


def main():
    out = {}
    for sym in ("BTCUSDT", "ETHUSDT", "SOLUSDT"):
        B = S.load(sym)
        reg = S.regimes(B)
        L = S2.line(B, "vwma")
        thr = S2.thresholds2(L["g"])
        Q = S4.quantiles(L["g"])
        ap = S4.atr_pct(B, L)
        trend, open2 = S2.episodes2(B, L, thr, reg, "zero")  # 2차: 추세 방향만, 대응 넣음, 익절 VWMA
        noreserve, _ = S2.episodes2(B, L, thr, reg, "zero", reserve=False)  # 2차 (B) 대응 없이
        both = S3.episodes3(B, L, thr, reg, S4.CARE)  # 3차 C3: 양방, 역추세 · 전환은 대응 없이 + 끝내기 = 대응 자리
        p70 = S4.episodes4(B, L, S4.make_th(Q, ap, "q", 0.7), reg)  # 4차 시작 자리 상위 30 %
        p60 = S4.episodes4(B, L, S4.make_th(Q, ap, "q", 0.6), reg)  # 4차 시작 자리 상위 40 %
        g = L["g"]
        # 칸 맞춤: 몇 봉에서 1년 분위수 (80 · 95 · 99 %) 값
        th_probe = []
        for i in range(len(g)):
            if thr[i] is not None and (i % 997 == 0 or i == len(g) - 1):
                R, TB, TX, _ = thr[i]
                th_probe.append([i, R[0], R[4], TB, TX])
        out[sym] = dict(n=B["n"], trend=rows(trend), open2=[o["start"] for o in open2], noreserve=rows(noreserve), both=rows(both),
                        both_kind=[r["kind"] for r in both], p70=rows(p70), p60=rows(p60), th=th_probe,
                        first=next(i for i in range(len(thr)) if thr[i] is not None))
        print(sym, "추세", len(trend), "· 대응 없이", len(noreserve), "· 양방", len(both), "· 30 %", len(p70), "· 40 %", len(p60), flush=True)
    (S.DATA / "py_rounds.json").write_text(json.dumps(out), encoding="utf-8")
    print("→", S.DATA / "py_rounds.json")


if __name__ == "__main__":
    main()
