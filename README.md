# 일본어 기초 톡 (GitHub Pages용)

- 저장소 맨 위(루트)가 GitHub Pages로 올라가는 정적 웹앱 (index.html, app.js, style.css, data/units.json)
- `tools/` : 문장 은행 생성기. `python3 tools/gen.py` → `data/units.json` (tools/gen.py 안의 경로를 ../data 로 맞춰서 실행)
  - units_a.py / units_b.py 에 단원별 문형과 어휘가 있음 (단원당 100세트)
  - jp.py 가 채점용 가나와 한글 발음을 자동으로 만듦 (pyopenjtalk 필요)
- 음성: 기기 내장 일본어 음성(사용료 없음), 인식: 브라우저 음성 인식
