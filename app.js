/* 일본어 기초 톡 — 서버 없이 동작하는 웹앱 (음성: 기기 내장 TTS / 인식: 브라우저 음성 인식) */
'use strict';

// ───────── 저장 ─────────
const store = {
  get(k, d) { try { const v = localStorage.getItem('jt.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('jt.' + k, JSON.stringify(v)); } catch {} },
};
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const APP_VER = '11';
const DEFAULT_SET = { count: 20, speed: 'normal', repeat: 1, showKo: true, showMean: true, strict: 'normal', auto: true, wait: 10, order: 'seq', voice: '', mic: 'auto', diag: true, grade: 'on' };
let settings = Object.assign({}, DEFAULT_SET, store.get('settings', {}));
if (store.get('ver', '') !== APP_VER) { settings.grade = 'on'; settings.mic = 'auto'; settings.diag = true; store.set('ver', APP_VER); store.set('settings', settings); }
let progress = store.get('progress', {});   // { unitId: { done: [setIdx...], best: {mode: score} } }
let wrong = store.get('wrong', {});         // { 'unit:idx:part': {unit, idx, part, at} }
let srs = store.get('srs', {});             // { 'unit:idx:part': { step, due } }
let days = store.get('days', []);
const save = () => { store.set('settings', settings); store.set('progress', progress); store.set('wrong', wrong); store.set('srs', srs); store.set('days', days); };

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function streak() {
  const set = new Set(days); let n = 0; const d = new Date();
  if (!set.has(today())) d.setDate(d.getDate() - 1);
  for (;;) { const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; if (!set.has(k)) break; n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ───────── 채점 ─────────
function norm(t) {
  return t.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s。、，,.！!？?「」『』（）()・…〜~-]/g, '').toLowerCase();
}
function dist(a, b) {
  const n = b.length; const d = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i;
    for (let j = 1; j <= n; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return d[n];
}
function sim(a, b) {
  if (!a || !b) return 0;
  if (b.includes('*')) {
    const re = new RegExp('^' + b.split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$');
    if (re.test(a)) return 1;
    return sim(a, b.replace('*', ''));
  }
  return 1 - dist(a, b) / Math.max(a.length, b.length);
}
// 조사 は/を/へ 는 발음대로 들려도 맞게
const soften = s => s.replace(/は/g, 'わ').replace(/を/g, 'お').replace(/へ/g, 'え');
function grade(heard, lines) {
  const h = norm(heard); let best = { score: 0, index: 0 };
  lines.forEach((l, i) => {
    const jp = norm(l.jp.replace(/（[^）]*）/g, '*'));
    const k = norm(l.kana);
    const sc = Math.max(sim(h, jp), sim(h, k), sim(soften(h), soften(k)));
    if (sc > best.score) best = { score: sc, index: i };
  });
  return best;
}
const TH = { easy: [0.65, 0.4], normal: [0.8, 0.5], strict: [0.9, 0.65] };
const verdict = s => s >= TH[settings.strict][0] ? 'good' : s >= TH[settings.strict][1] ? 'close' : 'retry';

// ───────── 음성 (기기 내장) ─────────
let voices = [];
function loadVoices() {
  try { voices = speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().replace('_', '-').startsWith('ja')); } catch { voices = []; }
}
if ('speechSynthesis' in window) { loadVoices(); speechSynthesis.addEventListener?.('voiceschanged', loadVoices); }
function pickVoice() {
  if (!voices.length) loadVoices();
  return voices.find(v => v.name === settings.voice) || voices.find(v => /Kyoko|Otoya|O-Ren|Google 日本語/.test(v.name)) || voices[0] || null;
}
// 아이폰 소리: 무음 스위치를 무시하고 스피커로 나오게 (iOS 16.4+ audioSession)
function audioMode(type) { try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch {} }
function speakOnce(t, slow, end) {
  const u = new SpeechSynthesisUtterance(t); u.lang = 'ja-JP';
  const v = pickVoice(); if (v) u.voice = v;
  u.rate = slow || settings.speed === 'slow' ? 0.7 : 0.9; u.volume = 1;
  let began = false;
  u.onstart = () => { began = true; diag('음성 시작'); };
  u.onend = () => { diag('음성 끝'); end(); };
  u.onerror = e => { diag('음성 오류: ' + (e && e.error)); end(); };
  try { speechSynthesis.resume(); } catch {}
  speechSynthesis.speak(u);
  return () => began;
}
function speak(text, slow = false) {
  return new Promise(res => {
    const t = text.replace(/（이름）/g, 'キム');
    if (!('speechSynthesis' in window)) return res();
    let done = false; const end = () => { if (!done) { done = true; clearTimeout(tm); clearTimeout(chk); res(); } };
    const tm = setTimeout(end, t.length * 380 + 4000);
    let chk;
    const go = () => {
      try {
        const busy = speechSynthesis.speaking || speechSynthesis.pending;
        if (busy) speechSynthesis.cancel();
        const run = () => {
          const began = speakOnce(t, slow, end);
          // 아이폰이 가끔 말을 삼킨다 → 1.5초 안에 시작 안 하면 한 번 더
          chk = setTimeout(() => { if (!began() && !done && TTSC) { diag('Claude 목소리로'); try { speechSynthesis.cancel(); } catch {} TTSC.speak(t, { language: 'ja', rate: slow || settings.speed === 'slow' ? 0.8 : 1 }).then(end, end); return; } if (!began() && !done) { diag('음성 재시도'); try { speechSynthesis.cancel(); } catch {} setTimeout(() => { if (!done) speakOnce(t, slow, end); }, 150); } }, 1500);
        };
        if (busy) setTimeout(run, 120); else run();
      } catch { end(); }
    };
    // 마이크가 아직 켜져 있으면 끄고 나서 말한다(켜진 채로는 소리가 안 나거나 아주 작다)
    if (recLive) { try { REC && REC.abort(); } catch {} recIdle(800).then(() => setTimeout(go, 200)); }
    else go();
  });
}
const stopSpeech = () => { try { speechSynthesis.cancel(); } catch {} };
const Recog = window.SpeechRecognition || window.webkitSpeechRecognition || null;
let audioOn = false;
function silentWav() { const n = 1600, b = new ArrayBuffer(44 + n), v = new DataView(b), w = (o, x) => { for (let k = 0; k < x.length; k++) v.setUint8(o + k, x.charCodeAt(k)); }; w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true); for (let k = 0; k < n; k++) v.setUint8(44 + k, 128); const u = new Uint8Array(b); let x = ''; for (let k = 0; k < u.length; k++) x += String.fromCharCode(u[k]); return 'data:audio/wav;base64,' + btoa(x); }
function unlockAudio() {
  if (audioOn) return; audioOn = true;
  try { const a = new Audio(silentWav()); a.setAttribute('playsinline', ''); const p = a.play(); if (p && p.catch) p.catch(() => { audioOn = false; }); } catch { audioOn = false; }
  try { if (!speechSynthesis.speaking) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch {}
}
document.addEventListener('touchend', unlockAudio, { passive: true });
document.addEventListener('click', unlockAudio);
document.addEventListener('visibilitychange', () => { if (document.hidden) audioOn = false; });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ───────── 데이터 ─────────
let UNITS = [];
const KANA = [['あ아','い이','う우','え에','お오'],['か카','き키','く쿠','け케','こ코'],['さ사','し시','す스','せ세','そ소'],['た타','ち치','つ츠','て테','と토'],['な나','に니','ぬ누','ね네','の노'],['は하','ひ히','ふ후','へ헤','ほ호'],['ま마','み미','む무','め메','も모'],['や야','',  'ゆ유','', 'よ요'],['ら라','り리','る루','れ레','ろ로'],['わ와','','を오','','ん응']];
const MODES = [
  { id: 'words', name: '단어 미리보기', desc: '핵심 단어 10개 듣고 따라 하기' },
  { id: 'shadow', name: '따라 말하기', desc: '하나의 문장을 그대로 따라 하기' },
  { id: 'qa', name: '묻고 답하기', desc: '하나가 묻고 내가 대답하기' },
  { id: 'swap', name: '역할 바꾸기', desc: '내가 묻고 하나가 대답하기' },
  { id: 'quiz', name: '마무리 퀴즈', desc: '뜻만 보고 일본어로 말하기' },
];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $app = document.getElementById('app');
let view = { name: 'home', tab: 'learn' };
let kata = false;

function unitPct(u) { const p = progress[u.id]; return p ? Math.round((new Set(p.done).size / u.sets.length) * 100) : 0; }
function dueList() {
  const now = Date.now();
  return Object.entries(srs).filter(([, v]) => v.due <= now).map(([k]) => k);
}

// ───────── 화면: 홈 ─────────
function render() {
  if (view.name === 'session') return;
  if (view.name === 'unit') return renderUnit();
  const tab = view.tab;
  let body = '';
  if (tab === 'learn') {
    body = `<div class="row"><div><div class="small">하루 한 마디</div><div class="title">일본어 기초 톡</div></div>
      <div class="streak"><b>${streak()}</b><span>일 연속</span></div></div>` +
      UNITS.map((u, i) => { const p = unitPct(u); return `<div class="card"><button class="unit" data-unit="${i}">
        <div class="badge" style="background:${u.color}">${p >= 100 ? '✓' : i + 1}</div>
        <div style="flex:1"><h3>${esc(u.title)}</h3><p>${esc(u.sub)} · 100세트</p><div class="bar"><i style="width:${p}%;background:${u.color}"></i></div></div>
        <div class="pct">${p}%</div></button></div>`; }).join('');
  } else if (tab === 'review') {
    const w = Object.keys(wrong).length, d = dueList().length;
    body = `<div class="title">복습</div>
      <div class="card"><div class="row"><div style="flex:1"><h3 style="margin:0">오답 노트</h3><div class="small">틀리거나 건너뛴 문장 ${w}개</div></div></div>
        <div style="height:12px"></div><button class="btn" data-review="wrong" ${w ? '' : 'disabled style="opacity:.4"'}>오답 연습하기</button></div>
      <div class="card"><div class="row"><div style="flex:1"><h3 style="margin:0">오늘의 복습</h3><div class="small">다시 볼 때가 된 문장 ${d}개 (1·3·7·14일 간격)</div></div></div>
        <div style="height:12px"></div><button class="btn" data-review="srs" ${d ? '' : 'disabled style="opacity:.4"'}>복습 시작</button></div>
      <div class="note">맞힌 문장은 1일, 3일, 7일, 14일 뒤에 다시 나와요.<br>틀린 문장은 오답 노트에 모이고, 연습에서 맞히면 빠져요.</div>`;
  } else if (tab === 'kana') {
    const conv = c => kata ? c.replace(/[ぁ-ゖ]/g, x => String.fromCharCode(x.charCodeAt(0) + 0x60)) : c;
    body = `<div class="title">글자</div><div style="margin-bottom:12px"><button class="pill ${kata ? '' : 'on'}" data-kata="0">히라가나</button><button class="pill ${kata ? 'on' : ''}" data-kata="1">가타카나</button></div>
      <div class="card"><div class="kana">${KANA.flat().map(c => c ? `<button data-say="${c[0]}"><b>${conv(c[0])}</b><span>${c.slice(1)}</span></button>` : '<span></span>').join('')}</div></div>
      <div class="note">글자를 누르면 소리가 나요.</div>`;
  } else {
    body = renderSettings();
  }
  const tabs = [['learn', '📚', '학습'], ['review', '🔁', '복습'], ['kana', 'あ', '글자'], ['settings', '⚙️', '설정']];
  $app.innerHTML = `<div class="page">${body}</div><nav class="tabbar">${tabs.map(([id, ic, nm]) => `<button class="${tab === id ? 'on' : ''}" data-tab="${id}"><span class="ic">${ic}</span>${nm}</button>`).join('')}</nav>`;
}

function seg(key, opts) {
  return `<div class="seg">${opts.map(([v, l]) => `<button class="${String(settings[key]) === String(v) ? 'on' : ''}" data-set="${key}" data-val="${v}">${l}</button>`).join('')}</div>`;
}
function sw(key, label) { return `<div class="toggle">${label}<button class="sw ${settings[key] ? 'on' : ''}" data-toggle="${key}"></button></div>`; }
function renderSettings() {
  loadVoices();
  const vo = voices.length ? `<select data-voice>${['<option value="">자동 선택</option>'].concat(voices.map(v => `<option ${v.name === settings.voice ? 'selected' : ''}>${esc(v.name)}</option>`)).join('')}</select>`
    : '<div class="hint">이 기기에서 일본어 음성을 찾지 못했어요. 설정 &gt; 손쉬운 사용 &gt; 읽기 및 말하기 &gt; 음성에서 일본어를 추가해 주세요.</div>';
  return `<div class="title">설정</div><div class="card">
    <div class="set"><label>한 번에 할 문장 수</label>${seg('count', [[20, '20'], [50, '50'], [100, '100']])}</div>
    <div class="set"><label>말하기 속도</label>${seg('speed', [['slow', '느리게'], ['normal', '보통']])}</div>
    <div class="set"><label>튜터가 문장을 읽는 횟수</label>${seg('repeat', [[1, '1번'], [2, '2번'], [3, '3번']])}</div>
    <div class="set"><label>화면 표시</label>${sw('showKo', '한글 발음')}${sw('showMean', '뜻')}<div class="hint">익숙해지면 하나씩 꺼 보세요. 일본어는 항상 보여요.</div></div>
    <div class="set"><label>발음 채점</label>${seg('grade', [['off', '채점 안 함'], ['on', '채점하기']])}<div class="hint">'채점 안 함'이면 말소리가 들리거나 말할 시간이 지나면 바로 다음 문장으로 넘어가요.</div></div>
    <div class="set"><label>채점 기준 (채점할 때만)</label>${seg('strict', [['easy', '너그럽게'], ['normal', '보통'], ['strict', '엄격하게']])}</div>
    <div class="set"><label>진행 방식</label>${sw('auto', '맞히면 자동으로 다음 문장')}</div>
    <div class="set"><label>대답 기다리는 시간</label>${seg('wait', [[5, '5초'], [10, '10초'], [15, '15초']])}</div>
    <div class="set"><label>문장 순서</label>${seg('order', [['seq', '차례대로'], ['shuffle', '섞기']])}</div>
    <div class="set"><label>튜터 목소리</label>${vo}<div style="height:8px"></div><button class="btn light" data-testvoice>목소리 들어 보기</button></div>
  </div>
  <div class="card"><div class="set"><label>마이크 상태 표시</label>${sw('diag', '말하는 화면에 마이크 기록 보이기')}<div class="hint">안 넘어갈 때 이 기록을 캡처해서 보내 주면 원인을 찾기 쉬워요.</div></div><div class="hint">버전 ${APP_VER}${IOS ? ' · 아이폰' : ''}</div></div>
  <div class="card"><button class="btn light" data-reset style="color:var(--bad)">학습 기록 모두 지우기</button></div>`;
}

// ───────── 화면: 단원 ─────────
function renderUnit() {
  const u = UNITS[view.unit]; const p = progress[u.id] || { done: [], best: {} };
  const done = new Set(p.done).size;
  $app.innerHTML = `<div class="page" style="padding-bottom:30px">
    <div class="row" style="margin-bottom:14px"><button class="back" data-home>←</button></div>
    <div class="small">${done} / 100세트 학습</div><div class="title" style="margin-bottom:6px">${esc(u.title)}</div>
    <div class="bar" style="margin-bottom:20px"><i style="width:${done}%;background:${u.color}"></i></div>
    ${MODES.map((m, i) => `<div class="card"><button class="mode" data-mode="${m.id}"><div class="num" style="color:${u.color}">${i + 1}</div>
      <div style="flex:1"><h4>${m.name}</h4><p>${m.desc}</p></div><div class="pct">${p.best?.[m.id] != null ? p.best[m.id] + '점' : ''}</div></button></div>`).join('')}
    <div class="note">한 번에 ${settings.count}문장씩 (설정에서 바꿀 수 있어요)</div></div>`;
}

// ───────── 세션 만들기 ─────────
function pickSets(u) {
  const p = progress[u.id] || { done: [] }; const doneSet = new Set(p.done);
  let idx = u.sets.map((_, i) => i);
  if (settings.order === 'shuffle') idx.sort(() => Math.random() - 0.5);
  else { const notDone = idx.filter(i => !doneSet.has(i)); idx = notDone.concat(idx.filter(i => doneSet.has(i))); }
  return idx.slice(0, settings.count);
}
// item: { prompt?: line (튜터가 말함), expect: [line] (내가 말할 문장), reply?: line (내가 말한 뒤 튜터 대답), hide: bool, key, unit, idx }
function buildItems(ui, mode) {
  const u = UNITS[ui];
  if (mode === 'words') return u.words.map((w, i) => ({ prompt: w, expect: [w], key: null, unit: u.id, idx: -1 }));
  return pickSets(u).map(i => {
    const s = u.sets[i]; const k = `${u.id}:${i}`;
    if (mode === 'shadow') { const l = i % 2 ? s.a[0] : s.q; return { prompt: l, expect: [l], key: k + (i % 2 ? ':a' : ':q'), unit: u.id, idx: i }; }
    if (mode === 'qa') return { prompt: s.q, expect: s.a, key: k + ':a', unit: u.id, idx: i };
    if (mode === 'swap') return { prompt: null, expect: [s.q], reply: s.a[0], key: k + ':q', unit: u.id, idx: i, lead: '이렇게 물어보세요' };
    return { prompt: null, expect: [s.a[0]], hide: true, key: k + ':a', unit: u.id, idx: i, lead: '뜻을 보고 일본어로 말해 보세요' };
  });
}
function itemsFromKeys(keys) {
  return keys.map(k => { const [uid, i, part] = k.split(':'); const u = UNITS.find(x => x.id === uid); if (!u) return null;
    const s = u.sets[+i]; if (!s) return null;
    return part === 'q' ? { prompt: null, expect: [s.q], reply: s.a[0], key: k, unit: uid, idx: +i, lead: '이렇게 물어보세요' }
      : { prompt: s.q, expect: s.a, key: k, unit: uid, idx: +i };
  }).filter(Boolean);
}

// ───────── 세션 진행 ─────────
let S = null; // 현재 세션
function startSession(items, meta) {
  if (!items.length) return;
  S = { items, i: 0, msgs: [], scores: [], meta, phase: 'idle', heard: '', status: '', tone: '', manual: !Recog, alive: true, tries: 0, silent: 0, cancel: null, decide: null, tapMode: true, fresh: false, restarts: 0, autoFail: 0, listenToken: null };
  view = { name: 'session', prev: view };
  renderSession();
}
function color() { return S.meta.color || '#FF4D6D'; }
function lineHtml(l, hide) {
  return `<div class="jp ${hide ? 'hidden-jp' : ''}">${esc(l.jp)}</div>${settings.showKo && !hide ? `<div class="ko">${esc(l.ko)}</div>` : ''}${settings.showMean || hide ? `<div class="mean">${esc(l.mean)}</div>` : ''}`;
}
function renderSession() {
  const it = S.items[S.i];
  const prog = Math.round((S.phase === 'done' ? 1 : S.i / S.items.length) * 100);
  const msgs = S.msgs.map(m => m.me
    ? `<div class="m-row"><div class="mine"><div class="jp">${esc(m.line.jp)}</div>${settings.showMean ? `<div class="mean">${esc(m.line.mean)}</div>` : ''}</div><span class="mark" style="color:${m.v === 'good' ? 'var(--good)' : m.v === 'close' ? 'var(--close)' : 'var(--bad)'}">${m.v === 'good' ? '✓' : m.v === 'close' ? '△' : '·'}</span></div>`
    : `<div class="t-row"><div class="avatar" style="background:${color()}">はな</div><div class="bubble"><div class="row" style="align-items:flex-start"><div style="flex:1">${lineHtml(m.line)}</div><button class="spk" data-say="${esc(m.line.jp)}">🔊</button></div></div></div>`).join('');
  let panel = '';
  if (S.phase === 'idle') {
    panel = `<button class="btn" style="background:${color()}" data-start>시작하기</button><div class="note">${S.items.length}문장 · ${esc(S.meta.title)}</div>`;
  } else if (S.phase === 'done') {
    const avg = S.scores.length ? Math.round(S.scores.reduce((a, b) => a + b, 0) / S.scores.length * 100) : 0;
    panel = `<div class="result"><div class="small">끝났어요</div><div class="big" style="color:${color()}">${avg}점</div><div class="small">${S.scores.filter(x => x >= 0.5).length} / ${S.items.length} 문장 성공</div></div>
      <div style="height:14px"></div><button class="btn" data-finish="${avg}">완료</button>`;
  } else {
    const showExpect = S.phase !== 'tutor' && it;
    panel = `<div class="status" style="color:${S.tone ? 'var(--' + S.tone + ')' : 'inherit'}">${S.phase === 'listen' ? `<span class="dot" style="background:${color()}"></span>` : ''}${esc(S.status)}</div>
      <div class="heard">${esc(S.heard)}</div>
      ${settings.diag && S.diag && S.diag.length ? `<div class="diag">${S.diag.map(esc).join(' · ')}</div>` : ''}
      ${showExpect ? (it.lead ? `<div class="small" style="margin-top:6px">${it.lead}</div>` : '') + it.expect.map((l, k) => `<button class="expect ${S.manual ? 'tap' : ''}" data-pick="${k}"><div style="flex:1">${lineHtml(l, it.hide && S.phase !== 'judge')}</div><span class="spk" data-say-slow="${esc(l.jp)}">🔊</span></button>`).join('') : ''}
      ${S.phase === 'paused' ? `<div style="height:10px"></div><button class="btn" style="background:${color()}" data-mic>🎤 누르고 말하기</button>` : ''}
      ${S.phase === 'next' ? `<div style="height:10px"></div><button class="btn" data-next>다음</button>` : ''}
      ${S.phase === 'listen' ? `<div class="links"><button data-mic>처음부터 다시 말하기</button><button data-skip>건너뛰기</button></div>` : ''}`;
  }
  $app.innerHTML = `<div class="session"><div class="top"><button class="back" data-close>✕</button><div class="bar"><i style="width:${prog}%;background:${color()}"></i></div><span class="count">${Math.min(S.i + 1, S.items.length)}/${S.items.length}</span></div>
    <div class="chat" id="chat">${msgs}</div><div class="panel">${panel}</div></div>`;
  const c = document.getElementById('chat'); if (c) c.scrollTop = c.scrollHeight;
}
function setStatus(text, tone = '') { S.status = text; S.tone = tone; renderSession(); }

async function sayPrompt(line, first) {
  for (let r = 0; r < settings.repeat; r++) {
    if (!S || !S.alive) return;
    if (r > 0) await sleep(500);
    await speak(line.jp);
  }
}
async function runItem(firstSpoken) {
  if (!S || !S.alive) return;
  const it = S.items[S.i]; if (!it) return finish();
  S.tries = 0; S.silent = 0; S.heard = '';
  if (it.prompt) {
    S.msgs.push({ me: false, line: it.prompt }); S.phase = 'tutor'; setStatus('하나가 말하고 있어요…');
    if (!firstSpoken) await recIdle();
    if (firstSpoken) { await firstSpoken; if (settings.repeat > 1) { for (let r = 1; r < settings.repeat; r++) { await sleep(500); await speak(it.prompt.jp); } } }
    else { await sleep(300); await sayPrompt(it.prompt); }
  }
  if (!S || !S.alive) return;
  if (S.manual) { S.phase = 'manual'; return setStatus('소리 내어 말한 뒤 문장을 누르세요'); }
  listen();
}
// 아이폰 사파리: 인식기를 새로 만들면 두 번째부터 안 켜지는 경우가 있다 → 하나를 만들어 계속 다시 쓴다.
let REC = null, recLive = false, recEndWait = [], H = {};
function makeRec() {
  const r = new Recog();
  // 진단 결과(iOS 18.7): 연속 듣기 모드여야 두 번째 인식기부터도 글자가 돌아온다
  r.lang = 'ja-JP'; r.continuous = true; r.interimResults = true; r.maxAlternatives = IOS ? 1 : 3;
  r.onstart = () => { if (REC === r) recLive = true; H.start?.(); };
  r.onaudiostart = () => H.audio?.();
  r.onspeechstart = () => H.audio?.();
  r.onresult = e => H.result?.(e);
  r.onerror = e => H.error?.(e);
  r.onend = () => { if (REC === r) recEnded(); H.end?.(); };
  return r;
}
function recEnded() { recLive = false; const w = recEndWait; recEndWait = []; w.forEach(f => f()); }
function recIdle(ms = 1500) {
  if (!recLive || !REC) return Promise.resolve();
  return new Promise(res => {
    const t = setTimeout(() => { recLive = false; res(); }, ms);
    recEndWait.push(() => { clearTimeout(t); res(); });
    try { REC.abort(); } catch {}
  });
}
function listen(delay = 450) { setTimeout(() => listenNow(), delay); }
function diag(t) { if (!S) return; S.diag = (S.diag || []).concat(((Date.now() - (S.dt0 || Date.now())) / 1000).toFixed(1) + 's ' + t).slice(-7); if (settings.diag && S.phase !== 'idle' && S.phase !== 'done') renderSession(); }
// 잘 되는 '일본어 톡'과 같은 방식으로 듣는다:
// ① Claude 앱 안이면 Claude 받아쓰기(dictation) ② 아니면 매번 새 인식기, 연속 듣기 끔, 아이폰이 스스로 끝낼 때까지 기다림(강제로 끊지 않음)
let DICT = null, TTSC = null;
if (window.claude && typeof window.claude.use === 'function') {
  window.claude.use('dictation').then(d => { DICT = d || null; }).catch(() => {});
  window.claude.use('tts').then(t => { TTSC = t || null; }).catch(() => {});
}
function listenNow(fromTap) {
  if (!S || !S.alive) return;
  if (!fromTap) { S.phase = 'paused'; return setStatus('🎤 버튼을 누르고 말해 주세요'); }
  if (DICT) return dictListen();
  if (!Recog) { S.manual = true; S.phase = 'manual'; return setStatus('소리 내어 말한 뒤 문장을 누르세요'); }
  S.cancel?.();
  stopSpeech();
  const token = {}; S.listenToken = token;
  const mine = () => S && S.alive && S.listenToken === token;
  let fin = '', heard = '', ended = false;
  S.dt0 = Date.now(); diag('🎤 누름 · 새 인식기');
  const r = new Recog(); r.lang = 'ja-JP'; r.interimResults = true; r.continuous = false;
  r.onstart = () => diag('켜짐');
  r.onaudiostart = () => diag('마이크');
  r.onresult = e => {
    let t = ''; fin = '';
    for (let i = 0; i < e.results.length; i++) { const x = e.results[i]; t += x[0].transcript; if (x.isFinal) fin += x[0].transcript; }
    if (!heard) diag('글자');
    heard = t; if (mine()) { S.heard = t; renderSession(); }
  };
  r.onerror = e => {
    diag('오류:' + e.error);
    if ((e.error === 'not-allowed' || e.error === 'service-not-allowed') && mine()) {
      ended = true; clearTimeout(safety); S.manual = true; S.phase = 'manual';
      setStatus('마이크를 쓸 수 없어요. 설정 > Safari > 마이크를 허용하고, 설정 > 일반 > 키보드 > 받아쓰기를 켜 주세요');
    }
  };
  r.onend = () => {
    if (ended) return; ended = true; clearTimeout(safety); diag('끝');
    if (!mine()) return;
    S.cancel = null;
    const t = (fin || heard).trim();
    if (!t) { S.phase = 'paused'; return setStatus('못 알아들었어요. 🎤 다시 누르고 말해 주세요', 'bad'); }
    if (settings.grade === 'off') { S.heard = '들린 말: ' + t; S.phase = 'judge'; setStatus('좋아요!', 'good'); return afterAnswer(0, 'good', 1); }
    judge([t]);
  };
  // 안전 장치: 15초가 지나도 안 끝나면 '정지'를 부탁한다(강제로 끊지 않음 → 마지막 말까지 받고 끝남)
  const safety = setTimeout(() => { if (!ended) { diag('정지 요청'); try { r.stop(); } catch {} } }, 15000);
  S.cancel = () => { if (ended) return; ended = true; clearTimeout(safety); r.onresult = r.onend = r.onerror = null; try { r.abort(); } catch {} };
  S.phase = 'listen'; S.heard = ''; S.status = '듣고 있어요. 일본어로 말해 보세요'; S.tone = '';
  try { r.start(); }
  catch (e) { ended = true; clearTimeout(safety); diag('start 실패:' + (e && e.name)); S.phase = 'paused'; return setStatus('🎤 한 번 더 눌러 주세요', 'bad'); }
  renderSession();
}
// Claude 앱 받아쓰기: 누르면 듣고, 1.5초 동안 새 말이 없으면 마무리
function dictListen() {
  S.cancel?.(); stopSpeech();
  const d = DICT, token = {}; S.listenToken = token;
  const mine = () => S && S.alive && S.listenToken === token;
  let text = '', part = '', quiet = null, over = false;
  S.dt0 = Date.now(); diag('🎤 누름 · Claude 받아쓰기');
  const done = () => {
    if (over) return; over = true; clearTimeout(quiet);
    if (!mine()) return; S.cancel = null;
    const t = (text + ' ' + part).trim();
    if (!t) { S.phase = 'paused'; return setStatus('못 알아들었어요. 🎤 다시 누르고 말해 주세요', 'bad'); }
    if (settings.grade === 'off') { S.heard = '들린 말: ' + t; S.phase = 'judge'; setStatus('좋아요!', 'good'); return afterAnswer(0, 'good', 1); }
    judge([t]);
  };
  const bump = () => { clearTimeout(quiet); quiet = setTimeout(() => { d.stop().catch(() => {}); }, 1500); };
  d.onPartial(({ text: p }) => { if (over || !mine()) return; part = p || ''; S.heard = (text + ' ' + part).trim(); renderSession(); bump(); });
  d.onFinal(({ text: f }) => { if (over || !mine()) return; text = (text + ' ' + (f || '')).trim(); part = ''; S.heard = text; renderSession(); bump(); });
  d.onState(({ state }) => { diag('받아쓰기:' + state); if (state !== 'listening' && !over) setTimeout(done, 200); });
  S.cancel = () => { over = true; clearTimeout(quiet); d.stop().catch(() => {}); };
  S.phase = 'listen'; S.heard = ''; S.status = '듣고 있어요. 일본어로 말해 보세요'; S.tone = '';
  d.start().catch(e => { diag('받아쓰기 오류:' + (e && e.code)); if (e && e.code === 'not_granted') DICT = null; if (mine() && !over) { over = true; S.phase = 'paused'; setStatus('🎤 한 번 더 눌러 주세요', 'bad'); } });
  quiet = setTimeout(() => { d.stop().catch(() => {}); }, 12000);
  renderSession();
}
function toTapMode() {
  S.tapMode = true;
  if (settings.mic !== 'tap') { settings.mic = 'tap'; save(); }
  S.phase = 'paused'; setStatus('이 기기는 마이크가 저절로 안 켜져요. 🎤 버튼을 누르고 말해 주세요');
}
function onSilence() {
  if (!S || !S.alive) return;
  if (S.silent < 2) { S.silent++; return listen(); }
  S.phase = 'paused'; setStatus('잘 안 들렸어요. 🎤 버튼을 누르고 말해 주세요');
}
async function judge(alts) {
  const it = S.items[S.i];
  let best = { score: 0, index: 0 }, text = alts[0] || '';
  alts.forEach(a => { const g = grade(a, it.expect); if (g.score > best.score) { best = g; text = a; } });
  const v = verdict(best.score);
  S.heard = '들린 말: ' + text;
  if (v !== 'retry') {
    S.phase = 'judge'; setStatus(v === 'good' ? '좋아요!' : '거의 맞았어요!', v === 'good' ? 'good' : 'close');
    return afterAnswer(best.index, v, best.score);
  }
  S.tries++;
  if (S.tries >= 3) { S.phase = 'judge'; setStatus('다음 문장으로 넘어갈게요', 'bad'); return afterAnswer(0, 'retry', 0.2); }
  S.phase = 'judge'; setStatus('한 번 더 말해 볼까요?', 'bad');
  await recIdle(); await sleep(700); if (!S || !S.alive) return;
  if (S.tries === 2) { S.phase = 'model'; setStatus('이렇게 말해요. 따라 해 보세요'); await speak(it.expect[0].jp, true); }
  if (S.tapMode) { S.phase = 'paused'; return setStatus('🎤 버튼을 누르고 말해 주세요'); }
  S.silent = 0; listen();
}
async function afterAnswer(index, v, score) {
  const it = S.items[S.i];
  record(it, v);
  S.scores.push(score);
  await sleep(700); if (!S || !S.alive) return;
  S.msgs.push({ me: true, line: it.expect[index], v });
  if (it.hide) await speak(it.expect[index].jp); // 퀴즈: 정답 들려주기
  await recIdle(); if (!S || !S.alive) return;
  if (it.reply) { S.msgs.push({ me: false, line: it.reply }); S.phase = 'tutor'; setStatus('하나가 대답하고 있어요…'); await sleep(200); await speak(it.reply.jp); }
  if (!S || !S.alive) return;
  if (!settings.auto) { S.phase = 'next'; return setStatus(v === 'good' ? '좋아요!' : v === 'close' ? '거의 맞았어요!' : '다음 문장으로 가요', v === 'good' ? 'good' : v === 'close' ? 'close' : 'bad'); }
  next();
}
function next() { S.i++; S.heard = ''; if (S.i >= S.items.length) return finish(); runItem(); }
function finish() {
  if (S.cancel) S.cancel();
  S.phase = 'done'; S.status = ''; renderSession();
}
function record(it, v) {
  if (!it.key) return;
  if (v === 'retry') { wrong[it.key] = { at: Date.now() }; delete srs[it.key]; }
  else {
    delete wrong[it.key];
    const cur = srs[it.key]; const step = cur ? Math.min(cur.step + 1, 4) : 0;
    srs[it.key] = { step, due: Date.now() + [1, 3, 7, 14, 30][step] * 864e5 };
    const p = progress[it.unit] || (progress[it.unit] = { done: [], best: {} });
    if (it.idx >= 0 && !p.done.includes(it.idx)) p.done.push(it.idx);
  }
  if (!days.includes(today())) days.push(today());
  save();
}
function closeSession() {
  if (S) { S.alive = false; if (S.cancel) S.cancel(); }
  stopSpeech(); S = null;
  view = view.prev && view.prev.name === 'unit' ? view.prev : { name: 'home', tab: view.prev?.tab || 'learn' };
  render();
}

// ───────── 이벤트 ─────────
$app.addEventListener('click', e => {
  const b = e.target.closest('button, [data-say-slow]'); if (!b) return;
  const d = b.dataset;
  if (d.tab) { view = { name: 'home', tab: d.tab }; return render(); }
  if (d.unit) { view = { name: 'unit', unit: +d.unit, tab: 'learn' }; return render(); }
  if (d.home !== undefined) { view = { name: 'home', tab: 'learn' }; return render(); }
  if (d.mode) { const u = UNITS[view.unit]; return startSession(buildItems(view.unit, d.mode), { title: u.title + ' · ' + MODES.find(m => m.id === d.mode).name, color: u.color, unit: u.id, mode: d.mode }); }
  if (d.review) {
    const keys = d.review === 'wrong' ? Object.keys(wrong) : dueList();
    return startSession(itemsFromKeys(keys.slice(0, settings.count)), { title: d.review === 'wrong' ? '오답 노트' : '오늘의 복습', color: '#7B61FF' });
  }
  if (d.kata) { kata = d.kata === '1'; return render(); }
  if (d.say) { e.stopPropagation(); return speak(d.say); }
  if (d.saySlow) { e.stopPropagation(); return speak(d.saySlow, true); }
  if (d.set) { settings[d.set] = isNaN(+d.val) ? d.val : +d.val; save(); return render(); }
  if (d.toggle) { settings[d.toggle] = !settings[d.toggle]; save(); return render(); }
  if (d.testvoice !== undefined) return speak('こんにちは。はなです。よろしくお願いします。');
  if (d.reset !== undefined) {
    if (b.dataset.armed) { progress = {}; wrong = {}; srs = {}; days = []; save(); return render(); }
    b.dataset.armed = '1'; b.textContent = '정말 지울까요? 한 번 더 누르세요'; return;
  }
  // 세션
  if (!S) return;
  if (d.close !== undefined) return closeSession();
  if (d.start !== undefined) {
    const it = S.items[0];
    const p = it.prompt ? speak(it.prompt.jp) : null; // 아이폰: 첫 음성은 누른 순간 바로
    return runItem(p);
  }
  if (d.mic !== undefined) { S.silent = 0; S.restarts = 0; return listenNow(true); }
  if (d.force !== undefined) return S.decide?.();
  if (d.skip !== undefined) { S.cancel?.(); S.phase = 'judge'; return afterAnswer(0, 'retry', 0.2); }
  if (d.next !== undefined) return next();
  if (d.pick !== undefined && S.phase === 'manual') { S.phase = 'judge'; return afterAnswer(+d.pick, 'close', 0.5); }
  if (d.finish !== undefined) {
    const m = S.meta; if (m.unit && m.mode) { const p = progress[m.unit] || (progress[m.unit] = { done: [], best: {} }); p.best = p.best || {}; p.best[m.mode] = Math.max(+d.finish, p.best[m.mode] || 0); save(); }
    return closeSession();
  }
});
$app.addEventListener('change', e => { if (e.target.dataset.voice !== undefined) { settings.voice = e.target.value; save(); speak('こんにちは。'); } });

fetch('data/units.json').then(r => r.json()).then(d => { UNITS = d; render(); })
  .catch(() => { $app.innerHTML = '<div class="empty">학습 자료를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.</div>'; });
