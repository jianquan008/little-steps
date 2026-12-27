# 用真人录音生成所有拼音音频。
#
# 录音来源：hugolpz/audio-cmn（https://github.com/hugolpz/audio-cmn）
#   - 音节录音 64k/syllabs/cmn-{拼音}{声调}.mp3，录音人 Chen Wang，CC BY-SA
#   - 词语录音 64k/hsk/cmn-{词语}.mp3，录音人 Yue Tan，CC BY-SA
#
# 生成内容：
#   audio/{key}.m4a     拼音表、听音选声母/韵母、辨别声调用到的单个音
#   audio/zi/uXXXX.m4a  识字表每个字的拼读：数声调 → 声母 + (介母) + 带调韵母 → 字 → 词语
#   audio/yin/uXXXX.m4a 单个字的读音（识字表和常用字），选字、选拼音的闯关用
#
# 用法：python3 make_audio.py   （需要 macOS 的 afconvert、curl，以及 numpy）
import json, os, subprocess, unicodedata, urllib.parse, wave
import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(ROOT, '.audio-cache')
BASE = 'https://raw.githubusercontent.com/hugolpz/audio-cmn/master/64k/'
SR = 22050

# ---------- 拼音规则 ----------
TONE_MARK = {'\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4}
INITS = ['zh', 'ch', 'sh'] + list('bpmfdtnlgkhjqxrzcsyw')
WHOLE = {'zhi', 'chi', 'shi', 'ri', 'zi', 'ci', 'si', 'yi', 'wu', 'yu', 'ye', 'yue', 'yuan', 'yin', 'yun', 'ying'}
MEDIAL = dict(ia=('i', 'a'), ian=('i', 'an'), iang=('i', 'ang'), iao=('i', 'ao'),
              ua=('u', 'a'), uan=('u', 'an'), uo=('u', 'o'))
# 声母呼读音用的音节
INIT_SYL = dict(b='bo1', p='po1', m='mo1', f='fo1', d='de1', t='te1', n='ne1', l='le1', g='ge1', k='ke1',
                h='he1', j='ji1', q='qi1', x='xi1', zh='zhi1', ch='chi1', sh='shi1', r='ri4', z='zi1',
                c='ci1', s='si1', y='yi1', w='wu1')
# 韵母单独读时用的音节（i、u、ü 等单独读和 yi、wu、yu 同音）
FIN_SYL = {'i': 'yi', 'u': 'wu', 'ü': 'yu', 'ie': 'ye', 'iu': 'you', 'ui': 'wei', 'in': 'yin', 'ing': 'ying',
           'üe': 'yue', 'un': 'wen', 'ün': 'yun', 'uo': 'wo', 'ia': 'ya', 'ua': 'wa', 'iao': 'yao',
           'ian': 'yan', 'iang': 'yang', 'uan': 'wan'}

# 词语的实际读音（已按变调、轻声标好），录音库里没有这个词时，用音节拼起来
WORD_PY = {
    '天空': 'tian1 kong1', '大地': 'da4 di4', '大人': 'da4 ren2', '你好': 'ni2 hao3', '我们': 'wo3 men5',
    '他们': 'ta1 men5', '一个': 'yi2 ge4', '二月': 'er4 yue4', '三个': 'san1 ge4', '四个': 'si4 ge4',
    '五个': 'wu3 ge4', '上学': 'shang4 xue2', '下雨': 'xia4 yu3', '门口': 'men2 kou3', '耳朵': 'er3 duo5',
    '目光': 'mu4 guang1', '小手': 'xiao2 shou3', '足球': 'zu2 qiu2', '车站': 'che1 zhan4', '坐下': 'zuo4 xia4',
    '日出': 'ri4 chu1', '月亮': 'yue4 liang5', '河水': 'he2 shui3', '火车': 'huo3 che1', '大山': 'da4 shan1',
    '石头': 'shi2 tou5', '田地': 'tian2 di4', '禾苗': 'he2 miao2', '对不对': 'dui4 bu5 dui4', '白云': 'bai2 yun2',
    '大风': 'da4 feng1', '小花': 'xiao3 hua1', '小鸟': 'xiao2 niao3', '小虫': 'xiao3 chong2', '六个': 'liu4 ge4',
    '七天': 'qi1 tian1', '八月': 'ba1 yue4', '九个': 'jiu3 ge4', '十个': 'shi2 ge4', '爸爸': 'ba4 ba5',
    '妈妈': 'ma1 ma5', '下棋': 'xia4 qi2', '小鸡': 'xiao3 ji1', '小马': 'xiao2 ma3', '泥土': 'ni2 tu3',
    '不是': 'bu2 shi4', '汉字': 'han4 zi4', '词语': 'ci2 yu3', '句子': 'ju4 zi5', '孩子': 'hai2 zi5',
    '画画': 'hua4 hua4', '打球': 'da3 qiu2', '桌子': 'zhuo1 zi5', '白纸': 'bai2 zhi3', '语文': 'yu3 wen2',
    '数学': 'shu4 xue2', '学习': 'xue2 xi2', '声音': 'sheng1 yin1', '音乐': 'yin1 yue4', '妹妹': 'mei4 mei5',
    '奶奶': 'nai3 nai5', '白色': 'bai2 se4', '皮球': 'pi2 qiu2', '小草': 'xiao2 cao3', '家人': 'jia1 ren2',
    '是的': 'shi4 de5', '大小': 'da4 xiao3', '小桥': 'xiao3 qiao2', '阳台': 'yang2 tai2', '小羊': 'xiao3 yang2',
    '走路': 'zou3 lu4', '也是': 'ye3 shi4', '下雪': 'xia4 xue3', '女儿': 'nv3 er2', '秋天': 'qiu1 tian1',
    '天气': 'tian1 qi4', '好了': 'hao3 le5', '大树': 'da4 shu4', '树叶': 'shu4 ye4', '照片': 'zhao4 pian4',
    '飞机': 'fei1 ji1', '我会': 'wo3 hui4', '我的': 'wo3 de5', '小船': 'xiao3 chuan2', '两个': 'liang3 ge4',
    '头发': 'tou2 fa5', '在家': 'zai4 jia1', '里面': 'li3 mian4', '看见': 'kan4 jian4', '再见': 'zai4 jian4',
    '闪光': 'shan3 guang1', '星星': 'xing1 xing5',
}


def parse(py):
    """'dì' -> ('di', 4)；ü 写作 ü，轻声为 0。"""
    d = unicodedata.normalize('NFD', py).replace('u\u0308', 'ü')
    tone = 0
    for m, n in TONE_MARK.items():
        if m in d:
            tone = n
            d = d.replace(m, '')
    return unicodedata.normalize('NFC', d), tone


def split(p):
    init = next((i for i in INITS if p.startswith(i)), '')
    fin = p[len(init):]
    if init in ('j', 'q', 'x') and fin.startswith('u'):
        fin = 'ü' + fin[1:]
    return init, fin


# ---------- 下载与解码 ----------
def fetch(sub, name):
    os.makedirs(CACHE, exist_ok=True)
    local = os.path.join(CACHE, sub + '-' + name + '.mp3')
    if not os.path.exists(local):
        url = BASE + sub + '/' + urllib.parse.quote('cmn-' + name + '.mp3')
        r = subprocess.run(['curl', '-sfL', '-o', local, url])
        if r.returncode != 0:
            if os.path.exists(local):
                os.remove(local)
            return None
    wav = local[:-4] + '.wav'
    if not os.path.exists(wav):
        subprocess.run(['afconvert', '-f', 'WAVE', '-d', 'LEI16@%d' % SR, '-c', '1', local, wav],
                       check=True, capture_output=True)
    w = wave.open(wav)
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(float)
    return level(trim(x))


def trim(x, th=500):
    idx = np.where(np.abs(x) > th)[0]
    return x[idx[0]:idx[-1] + 1] if len(idx) else x


def level(x, target=4000.0):
    """统一响度（两位录音人的音量不同）。"""
    loud = x[np.abs(x) > 300]
    rms = np.sqrt((loud ** 2).mean()) if len(loud) else 1
    y = x * (target / rms)
    peak = np.abs(y).max()
    return y * (30000 / peak) if peak > 30000 else y


def syl(name):
    """一个音节，如 'di4'。ü 用 v；ju/qu/xu 在库里有时写成 jv。"""
    name = name.replace('ü', 'v')
    cands = [name]
    if name[:1] in 'jqx' and name[1:2] == 'v':
        cands.append(name[0] + 'u' + name[2:])
    if name[:1] in 'jqx' and name[1:2] == 'u':
        cands.append(name[0] + 'v' + name[2:])
    for n in cands:
        x = fetch('syllabs', n)
        if x is not None:
            return x
    if name.endswith('5'):
        # 库里大多没有轻声录音：取第一声的前半段，读得短而轻
        x = syl(name[:-1] + '1')
        x = x[:int(len(x) * 0.55)].copy()
        f = int(SR * 0.04)
        x[-f:] *= np.linspace(1, 0, f)
        return x * 0.6
    raise SystemExit('录音库里找不到音节：' + name)


def final_tone(fin, tone):
    """韵母的第 tone 声。ong 没有单独的音节，取 dong 去掉开头的 d。"""
    if fin == 'ong':
        x = syl('dong%d' % tone)
        return x[int(SR * 0.035):]
    return syl(FIN_SYL.get(fin, fin) + str(tone))


def word_audio(word):
    x = fetch('hsk', word)
    if x is not None:
        return x
    if word not in WORD_PY:
        raise SystemExit('没有词语录音，也没有在 WORD_PY 里写读音：' + word)
    parts = []
    for s in WORD_PY[word].split():
        y = syl(s)
        if s.endswith('5'):
            y = y * 0.7                          # 轻声读得轻一些
        parts += [y, gap(40)]
    return np.concatenate(parts)


def gap(ms):
    return np.zeros(int(SR * ms / 1000))


def save(path, y):
    y = np.clip(y, -32767, 32767).astype(np.int16)
    tmp = path[:-4] + '.wav'
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(y.tobytes())
    subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', tmp, path], check=True)
    os.remove(tmp)


# ---------- 拼音表、听音游戏用的单个音 ----------
def chart_audio():
    src = open(os.path.join(ROOT, 'data.js'), encoding='utf-8').read()
    data = json.loads(subprocess.check_output(['node', '-e', src.replace('const ', 'var ') +
                                               ';console.log(JSON.stringify(CHART))']))
    for key, grp in data.items():
        for py, _ in grp['items']:
            p, tone = parse(py)
            fname = p.replace('ü', 'v') + (str(tone) if tone else '')
            if key == 'sm':
                y = syl(INIT_SYL[p])
            elif key == 'ym':
                y = final_tone(p, 1)
            elif key == 'zt' or p in WHOLE:      # 整体认读
                y = syl(p + str(tone or 1))
            else:                               # 声调表：韵母的四个声调
                y = final_tone(p, tone)
            save(os.path.join(ROOT, 'audio', fname + '.m4a'), y)
    print('拼音表录音完成')


# ---------- 识字表 ----------
def zi_audio():
    chars = json.loads(subprocess.check_output(
        ['node', '-e', "eval(require('fs').readFileSync('textbook.js','utf8').replace(/const /g,'var '));"
                       "console.log(JSON.stringify(TB_CHARS))"], cwd=ROOT))
    os.makedirs(os.path.join(ROOT, 'audio', 'zi'), exist_ok=True)
    for c in chars:
        p, tone = parse(c['py'])
        whole_syl = syl(p + str(tone or 5))     # 这个字的读音
        parts = []
        if p in WHOLE:
            for t in range(1, tone + 1):        # 整体认读：音节本身数声调
                parts += [syl(p + str(t)), gap(300)]
            parts.append(gap(300))
        else:
            init, fin = split(p)
            med, main = MEDIAL.get(fin, (None, fin))
            if tone:
                for t in range(1, tone + 1):    # 数声调：ī í ǐ ì
                    parts += [final_tone(main, t), gap(300)]
                parts.append(gap(300))
            if init:                            # 拼音节：d - ì
                parts += [syl(INIT_SYL[init]), gap(250)]
            if med:
                parts += [final_tone(med, 1), gap(250)]
            parts += [final_tone(main, tone or 1), gap(450)]
        parts += [whole_syl, gap(600), word_audio(c['word'])]
        save(os.path.join(ROOT, 'audio', 'zi', 'u%04x.m4a' % ord(c['c'])), np.concatenate(parts))
    print('识字表录音完成：', len(chars), '个字')


def yin_audio():
    chars = json.loads(subprocess.check_output(
        ['node', '-e', "eval(require('fs').readFileSync('textbook.js','utf8').replace(/const /g,'var '));"
                       "console.log(JSON.stringify(TB_CHARS))"], cwd=ROOT))
    # 再加上 data.js 里“看拼音选字”“听音选字”用的常用字
    src = open(os.path.join(ROOT, 'data.js'), encoding='utf-8').read()
    more = json.loads(subprocess.check_output(['node', '-e', src.replace('const ', 'var ') +
                                               ';console.log(JSON.stringify(CHARS))']))
    have = {c['c'] for c in chars}
    chars += [{'c': c, 'py': py} for c, py in more if c not in have]
    os.makedirs(os.path.join(ROOT, 'audio', 'yin'), exist_ok=True)
    for c in chars:
        p, tone = parse(c['py'])
        save(os.path.join(ROOT, 'audio', 'yin', 'u%04x.m4a' % ord(c['c'])), syl(p + str(tone or 5)))
    print('单字读音完成：', len(chars), '个字')


if __name__ == '__main__':
    chart_audio()
    zi_audio()
    yin_audio()
