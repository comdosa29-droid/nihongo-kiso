"""일본어 문장 → 채점용 가나 / 한글 발음 (pyopenjtalk 사용)"""
import re, pyopenjtalk

BASE = {
 'ア':'아','イ':'이','ウ':'우','エ':'에','オ':'오','カ':'카','キ':'키','ク':'쿠','ケ':'케','コ':'코',
 'サ':'사','シ':'시','ス':'스','セ':'세','ソ':'소','タ':'타','チ':'치','ツ':'츠','テ':'테','ト':'토',
 'ナ':'나','ニ':'니','ヌ':'누','ネ':'네','ノ':'노','ハ':'하','ヒ':'히','フ':'후','ヘ':'헤','ホ':'호',
 'マ':'마','ミ':'미','ム':'무','メ':'메','モ':'모','ヤ':'야','ユ':'유','ヨ':'요',
 'ラ':'라','リ':'리','ル':'루','レ':'레','ロ':'로','ワ':'와','ヲ':'오',
 'ガ':'가','ギ':'기','グ':'구','ゲ':'게','ゴ':'고','ザ':'자','ジ':'지','ズ':'즈','ゼ':'제','ゾ':'조',
 'ダ':'다','ヂ':'지','ヅ':'즈','デ':'데','ド':'도','バ':'바','ビ':'비','ブ':'부','ベ':'베','ボ':'보',
 'パ':'파','ピ':'피','プ':'푸','ペ':'페','ポ':'포','ヴ':'부',
}
COMBO = {
 'キャ':'캬','キュ':'큐','キョ':'쿄','シャ':'샤','シュ':'슈','ショ':'쇼','チャ':'차','チュ':'추','チョ':'초',
 'ニャ':'냐','ニュ':'뉴','ニョ':'뇨','ヒャ':'햐','ヒュ':'휴','ヒョ':'효','ミャ':'먀','ミュ':'뮤','ミョ':'묘',
 'リャ':'랴','リュ':'류','リョ':'료','ギャ':'갸','ギュ':'규','ギョ':'교','ジャ':'자','ジュ':'주','ジョ':'조',
 'ビャ':'뱌','ビュ':'뷰','ビョ':'뵤','ピャ':'퍄','ピュ':'퓨','ピョ':'표',
 'ティ':'티','ディ':'디','トゥ':'투','ファ':'파','フィ':'피','フェ':'페','フォ':'포','ウィ':'위','ウェ':'웨','ウォ':'워',
 'チェ':'체','シェ':'셰','ジェ':'제','ヴァ':'바','ヴィ':'비','デュ':'듀',
}
PUNCT = {'。':'.', '、':',', '？':'?', '?':'?', '！':'!', '!':'!', '，':',', '…':'…'}

def _add_batchim(s, jong):
    if not s: return s
    c = ord(s[-1]) - 0xAC00
    if c < 0 or c > 11171 or c % 28: return s
    return s[:-1] + chr(0xAC00 + c + jong)

def kata_to_hangul(k):
    """공백·문장부호가 섞인 가타카나 발음 → 한글"""
    out = ''; i = 0
    def next_kana(j):
        while j < len(k) and k[j] == ' ': j += 1
        return k[j] if j < len(k) else ''
    while i < len(k):
        two = k[i:i+2]
        if two in COMBO: out += COMBO[two]; i += 2; continue
        ch = k[i]
        if ch == 'ッ': out = _add_batchim(out, 19); i += 1; continue  # ㅅ
        if ch == 'ン':
            nxt = next_kana(i + 1)
            if nxt and nxt in 'マミムメモバビブベボパピプペポ': out = _add_batchim(out, 16)  # ㅁ
            elif not nxt or nxt in 'カキクケコガギグゲゴ.,?!…': out = _add_batchim(out, 21)  # ㅇ
            else: out = _add_batchim(out, 4)  # ㄴ
            i += 1; continue
        if ch == 'ー': out += '-'; i += 1; continue
        if ch in BASE: out += BASE[ch]; i += 1; continue
        small = {'ャ':'야','ュ':'유','ョ':'요','ァ':'아','ィ':'이','ゥ':'우','ェ':'에','ォ':'오'}
        out += small.get(ch, ch); i += 1
    return out

CONTENT = {'名詞','動詞','形容詞','副詞','感動詞','連体詞','接頭詞','形容動詞'}
SPACE_AFTER = {'格助詞','係助詞','接続助詞'}

def analyze(jp):
    """반환: (채점용 히라가나, 한글 발음)"""
    text = jp.replace('（이름）', 'キム')
    text = re.sub(r'(XL|S|M|L)(?=サイズ)', lambda m: {'XL': 'エックスエル', 'S': 'エス', 'M': 'エム', 'L': 'エル'}[m.group(1)], text)
    words = pyopenjtalk.run_frontend(text)
    read = ''; seq = ''; prev = None
    for w in words:
        s, pos, g1 = w['string'], w['pos'], w['pos_group1']
        if pos == '記号' or s in PUNCT:
            seq = seq.rstrip() + PUNCT.get(s, '') + ' '; prev = None; continue
        pron = w['pron'].replace('’', '')
        if prev is not None and pos in CONTENT and g1 not in ('接尾',) and not (g1 == '数' and prev[2] == '数') and prev[1] != '接頭詞' and not seq.endswith(' '):
            seq += ' '
        seq += pron
        if pos == '助詞' and g1 in SPACE_AFTER: seq += ' '
        read += w['read']; prev = (s, pos, g1)
    ko = kata_to_hangul(seq)
    hira = ''.join(chr(ord(c) - 0x60) if 'ァ' <= c <= 'ヶ' else c for c in read)
    hira = re.sub(r'[、。？！\s]', '', hira)
    if '（이름）' in jp:
        hira = hira.replace('きむ', '*')
        ko = ko.replace('키무', '(이름)')
    ko = re.sub(r'\s+', ' ', ko).strip()
    ko = re.sub(r' ([.,?!])', r'\1', ko)
    return hira, ko

if __name__ == '__main__':
    for t in ['はい、どうぞ。', 'すみません、駅はどこですか。', 'コーヒーを一つください。', '私は（이름）です。', 'こんばんは。', 'ありがとうございます。', '3000円です。', 'いいえ、ありません。', 'ちょっと高いですね。', 'こんにちは、田中さん。']:
        print(t, analyze(t))
