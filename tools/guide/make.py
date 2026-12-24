"""쉬운 설명서(docs/guide/) 도우미.

  python tools/guide/make.py index          목록 페이지 · 앱의 단추 목록 · 체크 목록을 지금 있는 페이지에 맞춘다
  python tools/guide/make.py new 글.txt     짧게 적은 글을 웹페이지로 만든다 (끝나면 index도 한다)

진짜 원본은 docs/guide/<지표 id>.html이다. 만든 뒤에 고칠 때는 HTML을 바로 고친다 ("new"는 처음 만들 때 틀을 안 쓰려고 있는 것).

글.txt 모양 (한 파일에 여러 장, 글에는 HTML 태그를 써도 된다):
  @@ rsi
  T 제목
  ONE 한 문장
  ALT 큰 그림을 말로
  KEY 큰 글자 | 작은 글자
  STEPS 제목
  - 화면 글자 | 할 일 | 설명
  SPOT 제목                         (그림 gL · gS)
  LONG 제목 | 조건 ; 조건
  SHORT 제목 | 조건 ; 조건
  NODIR 제목 | 글                   (방향을 모르는 지표: SPOT 대신. 그림 a · b)
  A 제목 | 글
  B 제목 | 글
  REST 제목 | 그림을 말로           (그림 pRest, 없으면 | 뒤를 뺀다)
  - 이름 | 설명
  STOP 제목 | 그림을 말로           (그림 pStop)
  아래 줄마다 문단 하나
  QUIZ 제목
  ? 문제
  + 맞는 답
  - 틀린 답
  = 풀이
  SCORE 제목
  MORE 제목
  JS
  그림 그리는 코드 (draw.js의 함수는 저절로 불러온다)
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "guide"
EXPLAIN = (ROOT / "web" / "indicators" / "explain.js").read_text(encoding="utf-8")
CHECK = ROOT / "docs" / "쉬운설명서_목록.md"
# 목록 페이지의 묶음 (순서 = explain.js 순서)
GROUPS = [
    ("방향과 자리를 알려 주는 표", "nanyotti ichimoku regime vwrot cycleset"),
    ("들어갈 자리 · 손절 · 익절을 그려 주는 것", "wonyotti connors wanbro rplan sixma pull20 setup50 pistol lshape vwapswing barread"),
    ("이평선 (평균 가격 선)", "sma ema kama vwma mtfma dualma"),
    ("띠와 밴드", "bb vwbb disparity"),
    ("추세만 보는 차트", "linebreak renko kagi"),
    ("박스 · 삼각형 · 되돌림", "box_auto triangle_auto autofib fractals"),
    ("거래량", "volume rvol vpvr footprint delta"),
    ("힘과 과열", "rsi rsi_div macd stoch"),
    ("평균 단가 선 (VWAP)", "vwap pvwap"),
    ("기준 가격 선", "hlpct hl52 orb pdhl pivots"),
    ("크기만 재는 것", "atr drawdown splits"),
]


def ids():
    body = EXPLAIN[: EXPLAIN.index("\n  trend: {")]
    return re.findall(r"^  ([a-z0-9_]+): \{", body, re.M)


def app_name(i):
    m = re.search(rf"^  {i}: \{{\s*name: \"(.*?)\",", EXPLAIN, re.M)
    return m.group(1)


def split(s, n):
    p = [x.strip() for x in s.split("|", n - 1)]
    return p + [""] * (n - len(p))


def para(lines):
    return "\n".join(x if x.startswith("<") and not re.match(r"<(b|small|span|i)\b", x) else f"<p>{x}</p>" for x in lines if x.strip())


def svg(i, alt):
    assert alt, f"그림 {i} 설명이 비었어요"
    return f'<svg id="{i}" viewBox="0 0 400 280" role="img" aria-label="{html.escape(re.sub("<.*?>", "", alt))}"></svg>'


def parse(text):
    pages = []
    for chunk in re.split(r"^@@ ", text, flags=re.M)[1:]:
        head, _, body = chunk.partition("\n")
        body, _, js = body.partition("\nJS\n")
        pg = {"id": head.strip(), "js": js.strip(), "s": {}}
        cur = None
        for ln in body.split("\n"):
            m = re.match(r"(T|ONE|ALT|KEY|STEPS|SPOT|LONG|SHORT|NODIR|A|B|REST|STOP|QUIZ|SCORE|MORE|HEADER)(?: (.*))?$", ln)
            if m:
                cur = m.group(1)
                pg["s"][cur] = [m.group(2) or "", []]
            elif ln.strip():
                pg["s"][cur][1].append(ln.strip())
        pages.append(pg)
    return pages


PUFF = '<svg class="puff" viewBox="0 0 1600 44" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path d="M0 44V30' + "".join(f"a{34 + (i * 7) % 5 * 3} {30 + (i * 5) % 4 * 3} 0 0 1 50 0" for i in range(32)) + 'V44Z"/></svg>'


def build(pg):
    s, i = pg["s"], pg["id"]
    assert i in ids(), f"모르는 지표: {i}"
    h = lambda k: s.get(k, [""])[0]
    tint = [False]

    def sec(sid, title, inner):
        t = ' class="tint"' if tint[0] else ""
        tint[0] = not tint[0]
        return f'<section id="{sid}"{t}><div class="w">\n<h2>{title}</h2>\n{inner}\n</div></section>\n'

    if "HEADER" in s:
        top = "\n".join(s["HEADER"][1]).replace("{{PUFF}}", PUFF)
    else:
        kb, kt = split(h("KEY"), 2)
        top = f"""<header>
<div class="sky"><div class="w">
<a class="home" href="index.html">☰ 목록으로</a>
<div class="hero"><div><h1>{h("T")}</h1>
<p class="one">{h("ONE")}</p>
<p class="app">앱에서 찾는 이름: {html.escape(app_name(i))}</p></div>
<figure>{svg("big", h("ALT"))}</figure></div>
</div>{PUFF}</div>
<div class="fog"><div class="w"><div class="big">{kb}</div><p>{kt}</p></div></div>
</header>"""
    out = []
    li = []
    for x in s["STEPS"][1]:
        tag, ti, tx = split(x.removeprefix("- "), 3)
        li.append(f'<li><span class="row">{tag}</span><h3>{ti}</h3><p>{tx}</p></li>')
    out.append(sec("steps", h("STEPS") or "이 순서로 봐요", "<ol>\n" + "\n".join(li) + "\n</ol>"))
    if "NODIR" in s:
        t, tx = split(h("NODIR"), 2)
        figs = []
        for k, sid in (("A", "a"), ("B", "b")):
            ft, fx = split(h(k), 2)
            figs.append(f"<figure>{svg(sid, ft + ': ' + fx)}\n<figcaption><h3>{ft}</h3><p>{fx}</p></figcaption></figure>")
        out.append(sec("spots", t, f'<p>{tx}</p>\n<div class="pair">\n' + "\n".join(figs) + '\n</div>\n<p class="fake">모양을 알려 주려고 그린 가짜 그림이에요.</p>' + ("\n" + para(s["NODIR"][1]) if s["NODIR"][1] else "")))
    else:
        figs = []
        for k, sid, cl in (("LONG", "gL", "up"), ("SHORT", "gS", "dn")):
            ft, fx = split(h(k), 2)
            lis = "".join(f"<li>{x.strip()}</li>" for x in fx.split(" ; "))
            figs.append(f'<figure>{svg(sid, ft + ": " + fx.replace(" ; ", ", "))}\n<figcaption><h3 class="{cl}">{ft}</h3><ul>{lis}</ul></figcaption></figure>')
        out.append(sec("spots", h("SPOT") or "롱 자리와 숏 자리는 거울이에요", para(s.get("SPOT", ["", []])[1]) + '\n<div class="pair">\n' + "\n".join(figs) + '\n</div>\n<p class="fake">모양을 알려 주려고 그린 가짜 봉이에요. 진짜 차트에서는 이대로 안 되는 일도 아주 많아요.</p>'))
    t, alt = split(h("REST"), 2)
    cells = "\n".join("<div><b>{}</b>{}</div>".format(*split(x.removeprefix("- "), 2)) for x in s["REST"][1])
    rest = f'<div class="rest">\n{cells}\n</div>'
    out.append(sec("rest", t or "이럴 때는 쉬어요", f'<div class="half">\n<figure>{svg("pRest", alt)}</figure>\n{rest}\n</div>' if alt else rest))
    t, alt = split(h("STOP"), 2)
    body = para(s["STOP"][1])
    out.append(sec("stop", t or "손절은 어디에?", f'<div class="half">\n<figure>{svg("pStop", alt)}</figure>\n<div>{body}</div>\n</div>' if alt else body))
    qs, cur = [], None
    for x in s["QUIZ"][1]:
        k, v = x[0], x[2:].strip()
        if k == "?":
            cur = [v, [], ""]  # "문제 || 표 같은 HTML"도 된다
            qs.append(cur)
        elif k in "+-":
            cur[1].append((k == "+", v))
        elif k == "=":
            cur[2] = v
    assert len(qs) == 3 and all(sum(a for a, _ in q[1]) == 1 and q[2] for q in qs), f"{i}: 퀴즈가 이상해요"
    qh = "\n".join(f'<div class="q"><h3>{n}. {q.partition(" || ")[0]}</h3>{q.partition(" || ")[2]}<div class="btns">' + "".join(f'<button{" data-ok" if ok else ""}>{v}</button>' for ok, v in a) + f'</div><p class="say" hidden><b class="mark">답</b> {why}</p></div>' for n, (q, a, why) in enumerate(qs, 1))
    out.append(sec("quiz", h("QUIZ") or "퀴즈 세 개", f'<div class="quiz">\n{qh}\n</div>'))
    out.append(sec("score", h("SCORE") or "솔직한 성적", para(s["SCORE"][1])))
    if "MORE" in s:
        out.append(sec("more", h("MORE"), para(s["MORE"][1])))
    names = re.findall(r"export (?:const|function) (\w+)", (OUT / "draw.js").read_text(encoding="utf-8"))
    used = [n for n in names if re.search(rf"(?<![\w.]){n}\b", pg["js"])]
    plain = re.sub("<.*?>", "", h("T"))
    page = f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>{plain} · 쉬운 설명서</title>
<link rel="stylesheet" href="guide.css">
</head>
<body>
{top}
{"".join(out)}<footer class="w" style="padding-block:28px 48px"><a class="home" href="index.html">☰ 목록으로</a><p><small>모의매매 연습용 설명서예요. 사라 · 팔라는 말이 아니에요.</small></p></footer>
<script type="module">
import {{ {", ".join(used)} }} from "./draw.js";
{pg["js"]}
</script>
</body>
</html>
"""
    (OUT / f"{i}.html").write_text(page, encoding="utf-8", newline="\n")
    print("만듦:", i)


def index():
    all_ids = ids()
    have = [i for i in all_ids if (OUT / f"{i}.html").exists()]
    assert sorted(" ".join(g for _, g in GROUPS).split()) == sorted(all_ids), "GROUPS와 explain.js의 지표가 달라요"
    secs = []
    for k, (name, g) in enumerate(GROUPS):
        rows = []
        for i in g.split():
            if i not in have:
                continue
            p = (OUT / f"{i}.html").read_text(encoding="utf-8")
            t = re.sub("<.*?>", "", re.search(r"<h1>(.*?)</h1>", p, re.S).group(1))
            one = re.sub("<.*?>", "", re.search(r'<p class="one"[^>]*>(.*?)</p>', p, re.S).group(1))
            rows.append(f'<li><a href="{i}.html"><b>{t}</b><span>{one}</span></a></li>')
        if rows:
            secs.append(f'<section{" class=tint" if len(secs) % 2 else ""}><div class="w"><h2>{name}</h2>\n<ul class="list">\n' + "\n".join(rows) + "\n</ul></div></section>")
    (OUT / "index.html").write_text(f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>지표 쉬운 설명서 전체 목록</title>
<link rel="stylesheet" href="guide.css">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jua&family=Noto+Sans+KR:wght@400;700&display=swap">
</head>
<body>
<header><div class="sky"><div class="w" style="padding-bottom:10px"><h1>지표 쉬운 설명서</h1><p class="one">모의매매 앱에 있는 지표 {len(have)}개를 그림으로 쉽게 풀었어요. 궁금한 이름을 누르세요.</p></div>{PUFF}</div></header>
{chr(10).join(secs)}
<footer class="w" style="padding-block:28px 48px"><p><small>모의매매 연습용 설명서예요. 사라 · 팔라는 말이 아니에요.</small></p></footer>
</body>
</html>
""", encoding="utf-8", newline="\n")
    (ROOT / "web" / "indicators" / "guidepages.js").write_text(
        "// 쉬운 설명서 웹페이지(docs/guide/<id>.html)가 있는 지표. tools/guide/make.py가 쓴다 (손으로 고치지 않기).\n"
        "// 여기 있는 지표에만 지표＋ 창에 노란 \"📖 쉬운 설명\" 단추가 보인다.\n"
        f"export const GUIDE_PAGES = {json.dumps(have)};\n", encoding="utf-8", newline="\n")
    if CHECK.exists():
        t = CHECK.read_text(encoding="utf-8")
        t = re.sub(r"^- \[[ x]\] `([a-z0-9_]+)`", lambda m: f"- [{'x' if m.group(1) in have else ' '}] `{m.group(1)}`", t, flags=re.M)
        t = re.sub(r"다 된 것 \d+ / \d+", f"다 된 것 {len(have)} / {len(all_ids)}", t)
        CHECK.write_text(t, encoding="utf-8", newline="\n")
    print(f"목록: {len(have)} / {len(all_ids)}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["new"]:
        for pg in parse(Path(sys.argv[2]).read_text(encoding="utf-8")):
            build(pg)
    elif sys.argv[1:] != ["index"]:
        sys.exit(__doc__)
    index()
