/* 幼小衔接 语文数学 - 纯前端，无需构建，进度保存在浏览器 localStorage */
(function () {
  const $app = document.getElementById('app');
  const QUESTIONS_PER_LEVEL = 10;
  const STORE_KEY = 'stu_progress_v1';

  // ---------- 工具 ----------
  const rnd = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
  const pick = arr => arr[rnd(0, arr.length - 1)];
  const shuffle = arr => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = rnd(0, i);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const sample = (arr, n, exclude) => shuffle(arr.filter(x => x !== exclude)).slice(0, n);

  const CN_NUM = ['零','一','二','三','四','五','六','七','八','九','十'];
  function toCn(n) {
    if (n <= 10) return CN_NUM[n];
    if (n < 20) return '十' + CN_NUM[n - 10];
    return '二十';
  }

  // ---------- 进度 ----------
  function loadProgress() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; }
  }
  function saveStars(levelId, stars) {
    const p = loadProgress();
    if ((p[levelId] || 0) < stars) p[levelId] = stars;
    localStorage.setItem(STORE_KEY, JSON.stringify(p));
  }
  function totalStars() {
    return Object.values(loadProgress()).reduce((s, n) => s + n, 0);
  }

  // ---------- 声音 ----------
  let audioCtx;
  function beep(freqs) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      let t = audioCtx.currentTime;
      freqs.forEach(f => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.frequency.value = f;
        o.connect(g); g.connect(audioCtx.destination);
        g.gain.setValueAtTime(0.15, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        o.start(t); o.stop(t + 0.15);
        t += 0.12;
      });
    } catch (e) {}
  }
  // 拼音 -> 录音文件名，如 mǎ -> ma3，ü -> v
  function audioKey(py) {
    let s = py.normalize('NFD').replace(/u\u0308/g, 'v');
    const tones = { '\u0304': '1', '\u0301': '2', '\u030c': '3', '\u0300': '4' };
    let tone = '';
    for (const c in tones) if (s.indexOf(c) >= 0) { s = s.split(c).join(''); tone = tones[c]; }
    return s.normalize('NFC') + tone;
  }
  let curAudio;
  function tts(text) {
    if (!('speechSynthesis' in window) || !text) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.85;
    speechSynthesis.speak(u);
  }
  // 朗读一段话，读完后回调；语音不可用时延时回调
  function speakThen(text, done) {
    let finished = false;
    const finish = () => { if (!finished) { finished = true; done(); } };
    if (!('speechSynthesis' in window)) return setTimeout(finish, 1500);
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.85;
    u.onend = finish;
    u.onerror = finish;
    speechSynthesis.speak(u);
    setTimeout(finish, 1500 + text.length * 350);   // 设备没有中文语音时也会自动往下走
  }
  // ---------- 拼读：把拼音拆成声母 + 韵母 ----------
  const WHOLE_SYL = ['zhi','chi','shi','ri','zi','ci','si','yi','wu','yu','ye','yue','yuan','yin','yun','ying'];
  const ALL_INITS = ['zh','ch','sh','b','p','m','f','d','t','n','l','g','k','h','j','q','x','r','z','c','s','y','w'];
  function splitPinyin(py) {
    const p = py.normalize('NFD').replace(/u\u0308/g, '\u00fc').replace(/[\u0304\u0301\u030c\u0300]/g, '').normalize('NFC');
    if (WHOLE_SYL.indexOf(p) >= 0) return { whole: p };
    const init = ALL_INITS.find(i => p.indexOf(i) === 0);
    if (!init) return { init: '', fin: p };
    let fin = p.slice(init.length);
    if ('jqx'.indexOf(init) >= 0 && fin[0] === 'u') fin = '\u00fc' + fin.slice(1);   // ju qu xu 写作 u，实际是 ü
    return { init: init, fin: fin };
  }

  // 三拼音节：声母 + 介母(i/u) + 韵母，如 t-i-an
  const MEDIAL = { ia: ['i','a'], ian: ['i','an'], iang: ['i','ang'], iao: ['i','ao'], ua: ['u','a'], uan: ['u','an'], uo: ['u','o'] };
  // 识字表单个字的真人读音
  const yinKey = ch => 'yin/u' + ch.charCodeAt(0).toString(16).padStart(4, '0');

  // 声调：1~4，轻声为 0
  function toneNum(py) {
    const d = py.normalize('NFD');
    const m = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 };
    for (const k in m) if (d.indexOf(k) >= 0) return m[k];
    return 0;
  }
  // 给不带调的韵母标上第 n 声：a > o/e > i/u/ü（iu 标在 u，ui 标在 i）
  const addTone = toneMark;   // 定义在 data.js

  let listToken = 0;
  function playList(keys, done) {
    const token = ++listToken;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (curAudio) { curAudio.pause(); curAudio = null; }
    const run = i => {
      if (token !== listToken) return;
      if (i >= keys.length) { if (done) done(); return; }
      let moved = false;
      const next = () => { if (!moved) { moved = true; setTimeout(() => run(i + 1), 300); } };
      const a = new Audio('audio/' + keys[i] + '.m4a');
      curAudio = a;
      a.addEventListener('ended', next);
      a.addEventListener('error', next);
      a.play().catch(next);
    };
    run(0);
  }

  // 有录音(audio/拼音.m4a)就播录音，没有就用系统语音朗读
  function speak(text, pyKey) {
    listToken++;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (curAudio) { curAudio.pause(); curAudio = null; }
    if (pyKey) {
      const a = new Audio('audio/' + pyKey + '.m4a');
      curAudio = a;
      a.addEventListener('error', () => tts(text));
      a.play().catch(() => {});
      return;
    }
    tts(text);
  }

  // ---------- 拼读练习用的工具 ----------
  // 有真人单字录音的字：识字表 + 常用字
  const SYL_CHARS = (() => {
    const m = new Map();
    TB_CHARS.forEach(x => m.set(x.c, x.py));
    CHARS.forEach(x => { if (!m.has(x[0])) m.set(x[0], x[1]); });
    return [...m].map(([c, py]) => ({ c, py }));
  })();
  // 录音库的音节名：ü 写作 v；j q x y 后面统一写作 u
  const sylKey = (spelled, tone) => spelled.replace(/^([jqxy])ü/, '$1u').replace(/ü/g, 'v') + tone;
  const VALID = new Set([...VALID_SYL].map(k => k.replace(/^([jqxy])v/, '$1u')));
  // 声母 + 韵母 写成音节：j q x y 后的 ü 去掉两点
  const spell = (init, fin) => init + (/^[jqxy]$/.test(init) ? fin.replace(/^ü/, 'u') : fin);
  // 给整个音节标调
  function markSyl(p, tone) {
    if (!tone) return p;
    let i = p.indexOf('a');
    if (i < 0) i = p.indexOf('o');
    if (i < 0) i = p.indexOf('e');
    if (i < 0 && p.indexOf('iu') >= 0) i = p.indexOf('iu') + 1;
    if (i < 0 && p.indexOf('ui') >= 0) i = p.indexOf('ui') + 1;
    if (i < 0) i = Math.max(p.lastIndexOf('i'), p.lastIndexOf('u'), p.lastIndexOf('ü'));
    const marks = ['\u0304', '\u0301', '\u030c', '\u0300'];
    return (p.slice(0, i + 1) + marks[tone - 1] + p.slice(i + 1)).normalize('NFC');
  }
  const plainPy = py => py.normalize('NFD').replace(/u\u0308/g, '\u00fc').replace(/[\u0304\u0301\u030c\u0300]/g, '').normalize('NFC');

  // 容易混的声母、韵母，用来出干扰项
  const CONF_I = { b: ['p', 'd'], p: ['b', 't'], d: ['t', 'b'], t: ['d', 'p'], n: ['l', 'm'], l: ['n', 'r'], m: ['n'],
    f: ['h'], h: ['f', 'k'], g: ['k'], k: ['g', 'h'], j: ['q', 'x'], q: ['j', 'x'], x: ['q', 'j'],
    z: ['zh', 'c'], zh: ['z', 'ch'], c: ['ch', 'z'], ch: ['c', 'zh'], s: ['sh'], sh: ['s'], r: ['l'], y: ['w'], w: ['y'] };
  const CONF_F = { an: ['ang'], ang: ['an'], en: ['eng'], eng: ['en'], in: ['ing'], ing: ['in'], ie: ['üe'], 'üe': ['ie'],
    ui: ['iu'], iu: ['ui'], ou: ['uo', 'ao'], uo: ['ou'], ei: ['ai'], ai: ['ei'], ao: ['ou'], i: ['ü'], 'ü': ['i'],
    ian: ['iang', 'an'], iang: ['ian'], uan: ['an'], ua: ['a'], a: ['o'], o: ['e'], e: ['o'], u: ['o'], ia: ['a'], iao: ['ao'],
    un: ['en'], 'ün': ['in'], ong: ['eng'], er: ['e'] };
  // 给一个字的读音找 3 个“像但不对”的拼音（换声调、换声母、换韵母），都必须是真实存在的音节
  function pinyinDistractors(py) {
    const p = plainPy(py), tone = toneNum(py);
    const sp = splitPinyin(py);
    const init = sp.whole ? '' : sp.init, fin = sp.whole ? '' : sp.fin;
    const ok = (sy, t) => VALID.has(sylKey(sy, t)) && !(sy === p && t === tone);
    const byTone = [1, 2, 3, 4].filter(t => t !== tone && ok(p, t)).map(t => markSyl(p, t));
    const byInit = sp.whole ? [] : (CONF_I[init] || []).map(i => spell(i, fin)).filter(sy => ok(sy, tone)).map(sy => markSyl(sy, tone));
    const byFin = sp.whole ? [] : (CONF_F[fin] || []).map(f => spell(init, f)).filter(sy => ok(sy, tone)).map(sy => markSyl(sy, tone));
    const out = [];
    [shuffle(byTone), shuffle(byInit), shuffle(byFin)].forEach(g => { if (g.length) out.push(g.shift()); });
    shuffle(byTone.concat(byInit, byFin)).forEach(x => { if (out.indexOf(x) < 0) out.push(x); });
    return [...new Set(out)].filter(x => x !== markSyl(p, tone)).slice(0, 3);
  }
  // 能拆开拼的字：有声母、有声调、不是整体认读；three=true 时只要三拼音节
  function spellPool(three) {
    return SYL_CHARS.filter(x => {
      const sp = splitPinyin(x.py);
      if (sp.whole || !sp.init || !toneNum(x.py)) return false;
      return three ? !!MEDIAL[sp.fin] : !MEDIAL[sp.fin];
    });
  }
  function spellQ(used, three) {
    const pool = spellPool(three);
    const x = pick(pool.filter(c => !used.has(c.c)).concat(pool.length <= used.size ? pool : []));
    used.add(x.c);
    const sp = splitPinyin(x.py), tone = toneNum(x.py);
    const med = MEDIAL[sp.fin];
    const main = med ? med[1] : sp.fin;
    const parts = [sp.init].concat(med ? [med[0]] : []).concat([toneMark(main, tone)]);
    const answer = markSyl(plainPy(x.py), tone);
    return {
      prompt: '拼一拼，读作什么？',
      speak: '', playKeys: [sp.init].concat(med ? [med[0] + '1'] : []).concat([audioKey(toneMark(main, tone))]),
      visual: parts.join(' + ') + ' = ?', visualClass: 'py',
      options: shuffle([answer].concat(pinyinDistractors(x.py))), answer: answer,
      after: yinKey(x.c), afterText: x.c
    };
  }

  // ---------- 十格图（数学图形辅助） ----------
  // cells：每格的样式，'r' 红点，'b' 蓝点，'m' 刚移过来的蓝点，'x' 划掉的点，'' 空格
  function frame(cells) {
    const c = cells.concat(Array(10).fill('')).slice(0, 10);
    return '<span class="tf">' + c.map(k => '<i class="' + k + '"></i>').join('') + '</span>';
  }
  const fill = (n, k) => Array(n).fill(k);
  function pic(frames, caption) {
    return '<div class="pic">' + frames.map(frame).join('') + (caption ? '<div class="cap">' + caption + '</div>' : '') + '</div>';
  }

  // ---------- 题目生成 ----------
  // 题目结构: { prompt, speak, visual, visualClass, options: [字符串], answer: 字符串 }
  function makeOptions(answer, pool) {
    return shuffle([answer].concat(sample(pool, 3, answer)));
  }
  function numOptions(ans, min, max) {
    const set = new Set([ans]);
    let guard = 0;
    while (set.size < 4 && guard++ < 100) {
      const v = ans + pick([-3, -2, -1, 1, 2, 3]);
      if (v >= min && v <= max) set.add(v);
    }
    return shuffle([...set].map(String));
  }

  const gens = {
    shengmu(used) {
      const w = pick(WORDS.filter(x => !used.has(x[1])));
      used.add(w[1]);
      return {
        prompt: '第一个字的声母是哪个？',
        speak: w[1] + '，第一个字的声母是哪个？',
        visual: w[0] + '<br>' + w[1] + ' ' + w[2],
        options: makeOptions(w[3], INITIALS), answer: w[3]
      };
    },
    yunmu(used) {
      const w = pick(WORDS.filter(x => !used.has(x[1])));
      used.add(w[1]);
      return {
        prompt: '第一个字的韵母是哪个？',
        speak: w[1] + '，第一个字的韵母是哪个？',
        visual: w[0] + '<br>' + w[1] + ' ' + w[2],
        options: makeOptions(w[4], FINALS), answer: w[4]
      };
    },
    pinyin2char(used) {
      const c = pick(CHARS.filter(x => !used.has(x[0])));
      used.add(c[0]);
      return {
        prompt: '这个拼音是哪个字？',
        speak: c[0], audio: yinKey(c[0]),
        visual: c[1], visualClass: 'py',
        options: makeOptions(c[0], CHARS.map(x => x[0])), answer: c[0]
      };
    },
    pic2word(used) {
      const w = pick(WORDS.filter(x => !used.has(x[1])));
      used.add(w[1]);
      return {
        prompt: '图片是什么？',
        speak: '图片是什么？',
        visual: w[0], visualClass: 'big',
        options: makeOptions(w[1], WORDS.map(x => x[1])), answer: w[1]
      };
    },
    listen(used) {
      const c = pick(CHARS.filter(x => !used.has(x[0])));
      used.add(c[0]);
      return {
        prompt: '听一听，选出你听到的字',
        speak: c[0], audio: yinKey(c[0]),
        visual: '🔊', visualClass: 'big',
        options: makeOptions(c[0], CHARS.map(x => x[0])), answer: c[0]
      };
    },

    tbPy(used) {
      const t = pick(TB_CHARS.filter(x => !used.has(x.c)));
      used.add(t.c);
      const pool = TB_CHARS.map(x => x.py).filter(p => p !== t.py);
      return {
        prompt: '这个字怎么读？',
        speak: t.c, audio: yinKey(t.c),
        visual: t.c, visualClass: 'big',
        options: shuffle([t.py].concat(sample([...new Set(pool)], 3))), answer: t.py
      };
    },
    tbChar(used) {
      const t = pick(TB_CHARS.filter(x => !used.has(x.c)));
      used.add(t.c);
      // 同音字不能做干扰项（如 月/乐、语/雨、石/十）
      const pool = TB_CHARS.filter(x => x.py !== t.py).map(x => x.c);
      return {
        prompt: '这个拼音是哪个字？',
        speak: t.c, audio: yinKey(t.c),
        visual: t.py, visualClass: 'py',
        options: shuffle([t.c].concat(sample(pool, 3))), answer: t.c
      };
    },
    tbWord(used) {
      const t = pick(TB_CHARS.filter(x => !used.has(x.c)));
      used.add(t.c);
      const pool = TB_CHARS.filter(x => x.py !== t.py).map(x => x.c);
      return {
        prompt: '听一听，选出你听到的字',
        speak: t.c, audio: yinKey(t.c),
        visual: '🔊', visualClass: 'big',
        options: shuffle([t.c].concat(sample(pool, 3))), answer: t.c
      };
    },
    spell2(used) { return spellQ(used, false); },
    spell3(used) { return spellQ(used, true); },
    // 听音选拼音：听一个字的读音，选出正确的拼音
    listenPy(used) {
      const pool = SYL_CHARS.filter(x => toneNum(x.py));
      const x = pick(pool.filter(c => !used.has(c.c)));
      used.add(x.c);
      const answer = markSyl(plainPy(x.py), toneNum(x.py));
      return {
        prompt: '听一听，是哪个拼音？',
        speak: '', audio: yinKey(x.c),
        visual: '🔊', visualClass: 'big',
        options: shuffle([answer].concat(pinyinDistractors(x.py))), answer: answer
      };
    },
    listenSm(used) { return listenChart('sm', '声母', used); },
    listenYm(used) { return listenChart('ym', '韵母', used); },
    tone(used) {
      let py, n, guard = 0;
      do { py = pick(CHART.sd.items)[0]; n = toneNum(py); } while (used.has(py) && guard++ < 50);
      used.add(py);
      const names = ['第一声', '第二声', '第三声', '第四声'];
      return {
        prompt: '听一听，这是第几声？',
        speak: '', audio: audioKey(py),
        visual: '🔊', visualClass: 'big',
        options: names.slice(), answer: names[n - 1]
      };
    },

    count(max) {
      return function (used) {
        let n, guard = 0;
        do { n = rnd(max === 10 ? 1 : 11, max); } while (used.has(n) && guard++ < 20);
        used.add(n);
        const e = pick(['🍎','⭐','🐟','🚗','🌸','🐥','🎈','🍪']);
        return {
          prompt: '数一数，有几个？',
          speak: '数一数，有几个？',
          visual: (e + ' ').repeat(n).trim(),
          options: numOptions(n, 1, max + 3), answer: String(n)
        };
      };
    },
    compare() {
      const nums = sample(Array.from({ length: 21 }, (_, i) => i), 3);
      const big = Math.random() < 0.5;
      const ans = big ? Math.max(...nums) : Math.min(...nums);
      const word = big ? '大' : '小';
      return {
        prompt: '哪个数最' + word + '？',
        speak: nums.map(toCn).join('，') + '。哪个数最' + word + '？',
        visual: nums.join('　'),
        options: shuffle(nums.map(String)).concat([]), answer: String(ans)
      };
    },
    add10() {
      const a = rnd(1, 9), b = rnd(1, 10 - a);
      const q = mathQ(a + ' + ' + b + ' = ?', toCn(a) + '加' + toCn(b) + '等于几？', a + b, 0, 10);
      q.pic = pic([fill(a, 'r').concat(fill(b, 'b'))]);
      return q;
    },
    sub10() {
      const a = rnd(2, 10), b = rnd(1, a - 1);
      const q = mathQ(a + ' − ' + b + ' = ?', toCn(a) + '减' + toCn(b) + '等于几？', a - b, 0, 10);
      q.pic = pic([fill(a - b, 'r').concat(fill(b, 'x'))], '划掉 ' + b + ' 个');
      return q;
    },
    make10() {
      const a = rnd(1, 9), b = 10 - a;
      const q = mathQ(a + ' + ? = 10', toCn(a) + '加几等于十？', b, 0, 10);
      q.pic = pic([fill(a, 'r')], '空格填满就是 10');
      return q;
    },
    mixed20() {
      if (Math.random() < 0.5) {
        const a = rnd(2, 18), b = rnd(1, 20 - a);
        return mathQ(a + ' + ' + b + ' = ?', toCn(a) + '加' + toCn(b) + '等于几？', a + b, 0, 20);
      }
      const a = rnd(11, 20), b = rnd(1, a - 1);
      return mathQ(a + ' − ' + b + ' = ?', toCn(a) + '减' + toCn(b) + '等于几？', a - b, 0, 20);
    },
    // 进位加法（凑十法）：9 + 5 -> 9 + 1 + 4 -> 10 + 4
    carryAdd() {
      const a = rnd(6, 9), b = rnd(11 - a, 9), x = 10 - a, y = b - x;
      const q = stepQ(a + ' + ' + b + ' = ?', toCn(a) + '加' + toCn(b) + '等于几？', a + b, 11, 18);
      return carryPics(q, a, b, x, y);
    },
    carryAddSplit() {
      const a = rnd(6, 9), b = rnd(11 - a, 9), x = 10 - a, y = b - x;
      const q = stepQ(
        a + ' + ' + b + '<br>要先凑成十：<br>把 ' + b + ' 分成 ' + x + ' 和 ?',
        toCn(a) + '加' + toCn(b) + '，要先凑成十。' + toCn(a) + '加' + toCn(x) + '等于十，所以把' + toCn(b) + '分成' + toCn(x) + '和几？',
        y, 1, 9, '凑十法');
      return carryPics(q, a, b, x, y);
    },
    carryAddSteps() {
      const a = rnd(6, 9), b = rnd(11 - a, 9), x = 10 - a, y = b - x;
      const q = stepQ(
        a + ' + ' + b + '<br>= ' + a + ' + ' + x + ' + ' + y + '<br>= 10 + ' + y + ' = ?',
        toCn(a) + '加' + toCn(b) + '，等于' + toCn(a) + '加' + toCn(x) + '加' + toCn(y) + '，等于十加' + toCn(y) + '，等于几？',
        a + b, 11, 18, '凑十法');
      return carryPics(q, a, b, x, y);
    },
    // 退位减法（借十法 / 破十法）：13 - 5 -> 10 - 5 = 5, 5 + 3 = 8
    borrowSub() {
      const a = rnd(11, 18), u = a - 10, b = rnd(u + 1, 9);
      const q = stepQ(a + ' − ' + b + ' = ?', toCn(a) + '减' + toCn(b) + '等于几？', a - b, 2, 9);
      return borrowPics(q, a, b, u);
    },
    borrowSubFirst() {
      const a = rnd(11, 18), u = a - 10, b = rnd(u + 1, 9);
      const q = stepQ(
        a + ' − ' + b + '<br>先借十：<br>10 − ' + b + ' = ?',
        toCn(a) + '减' + toCn(b) + '，个位不够减，先从十里面借十。十减' + toCn(b) + '等于几？',
        10 - b, 1, 9, '借十法');
      return borrowPics(q, a, b, u);
    },
    borrowSubSteps() {
      const a = rnd(11, 18), u = a - 10, b = rnd(u + 1, 9);
      const q = stepQ(
        a + ' − ' + b + '<br>= 10 − ' + b + ' + ' + u + '<br>= ' + (10 - b) + ' + ' + u + ' = ?',
        toCn(a) + '减' + toCn(b) + '，等于十减' + toCn(b) + '加' + toCn(u) + '，等于' + toCn(10 - b) + '加' + toCn(u) + '，等于几？',
        a - b, 2, 9, '借十法');
      return borrowPics(q, a, b, u);
    },
    shape() {
      const shapes = {
        '圆形': '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" fill="#ff8a65"/></svg>',
        '正方形': '<svg viewBox="0 0 100 100"><rect x="12" y="12" width="76" height="76" fill="#4dd0e1"/></svg>',
        '三角形': '<svg viewBox="0 0 100 100"><polygon points="50,10 92,88 8,88" fill="#aed581"/></svg>',
        '长方形': '<svg viewBox="0 0 100 100"><rect x="6" y="25" width="88" height="50" fill="#ffd54f"/></svg>'
      };
      const names = Object.keys(shapes);
      const ans = pick(names);
      return {
        prompt: '这是什么图形？',
        speak: '这是什么图形？',
        visual: shapes[ans],
        options: shuffle(names), answer: ans
      };
    },
    // 象形字：古人照着样子画出来的字，看图猜是哪个字
    picto(used) {
      const avail = PICTO.filter(x => !used.has(x[0]));
      const p = pick(avail.length ? avail : PICTO);
      used.add(p[0]);
      const others = shuffle(PICTO.filter(x => x[0] !== p[0])).slice(0, 3);
      return {
        prompt: '看图猜一猜，这是哪个字？',
        speak: '看图猜一猜，这是哪个字？',
        visual: '<svg viewBox="0 0 100 100" class="glyph">' + p[2] + '</svg>', visualClass: 'picto-box',
        options: shuffle([p, ...others].map(x => x[0])), answer: p[0],
        after: yinKey(p[0]), explain: p[1] + '。',
        explainPic: '<div class="picto-reveal">' + p[0] + '</div>'
      };
    }
  };

  function listenChart(key, label, used) {
    const items = CHART[key].items.filter(x => !used.has(x[0]));
    const it = pick(items);
    used.add(it[0]);
    return {
      prompt: '听一听，这是哪个' + label + '？',
      speak: it[1], audio: audioKey(it[0]),
      visual: '🔊', visualClass: 'big',
      options: makeOptions(it[0], CHART[key].items.map(x => x[0])), answer: it[0]
    };
  }

  // 凑十法：题目先画出 a 个和 b 个；答完后画出“从 b 里拿 x 个凑成 10，还剩 y 个”
  function carryPics(q, a, b, x, y) {
    q.explain = carryAddSpeech(a, b, x, y);
    q.pic = pic([fill(a, 'r'), fill(b, 'b')]);
    q.explainPic = pic([fill(a, 'r').concat(fill(x, 'm')), fill(y, 'b')],
      '从 ' + b + ' 里拿 ' + x + ' 个，和 ' + a + ' 凑成 10，还剩 ' + y + ' 个：10 + ' + y + ' = ' + (a + b));
    return q;
  }
  // 借十法：题目画出 10 个和 u 个；答完后从 10 个里划掉 b 个
  function borrowPics(q, a, b, u) {
    q.explain = borrowSpeech(a, b, u);
    q.pic = pic([fill(10, 'r'), fill(u, 'r')]);
    q.explainPic = pic([fill(b, 'x').concat(fill(10 - b, 'r')), fill(u, 'r')],
      '从 10 里划掉 ' + b + ' 个，剩 ' + (10 - b) + ' 个，再加上 ' + u + ' 个：' + (10 - b) + ' + ' + u + ' = ' + (a - b));
    return q;
  }

  // 答对后朗读完整算式
  function carryAddSpeech(a, b, x, y) {
    return toCn(a) + '加' + toCn(b) + '，等于' + toCn(a) + '加' + toCn(x) + '加' + toCn(y) +
      '，' + toCn(a) + '加' + toCn(x) + '等于十，十加' + toCn(y) + '等于' + toCn(a + b) + '。所以' +
      toCn(a) + '加' + toCn(b) + '等于' + toCn(a + b) + '。';
  }
  function borrowSpeech(a, b, u) {
    return toCn(a) + '减' + toCn(b) + '，等于十减' + toCn(b) + '加' + toCn(u) +
      '，十减' + toCn(b) + '等于' + toCn(10 - b) + '，' + toCn(10 - b) + '加' + toCn(u) + '等于' + toCn(a - b) +
      '。所以' + toCn(a) + '减' + toCn(b) + '等于' + toCn(a - b) + '。';
  }

  function stepQ(visual, speakText, ans, min, max, title) {
    return {
      prompt: title || '算一算',
      speak: speakText,
      visual: visual, visualClass: 'steps',
      options: numOptions(ans, min, max), answer: String(ans)
    };
  }

  function mathQ(visual, speakText, ans, min, max) {
    return {
      prompt: '算一算',
      speak: speakText,
      visual: visual, visualClass: 'py',
      options: numOptions(ans, min, max), answer: String(ans)
    };
  }

  // ---------- 关卡 ----------
  // 关卡按单元分组，只是推荐的学习顺序，全部可以直接玩，没有锁。
  const SUBJECTS = {
    cn: {
      name: '语文', icon: '📖',
      units: [
        { name: '拼音', levels: [
          { id: 'cn-lsm', icon: '🎧', name: '听音选声母', gen: gens.listenSm },
          { id: 'cn-sm', icon: '🔤', name: '认声母', gen: gens.shengmu },
          { id: 'cn-lym', icon: '🎵', name: '听音选韵母', gen: gens.listenYm },
          { id: 'cn-ym', icon: '🔠', name: '认韵母', gen: gens.yunmu },
          { id: 'cn-tone', icon: '📈', name: '辨别声调', gen: gens.tone },
          { id: 'cn-sp2', icon: '🧩', name: '拼一拼：两拼音节', gen: gens.spell2 },
          { id: 'cn-sp3', icon: '🧱', name: '拼一拼：三拼音节', gen: gens.spell3 },
          { id: 'cn-lpy', icon: '👂', name: '听音选拼音', gen: gens.listenPy }
        ] },
        { name: '识字', levels: [
          { id: 'cn-pic', icon: '🖼️', name: '看图识词', gen: gens.pic2word },
          { id: 'cn-ls', icon: '👂', name: '听音选字', gen: gens.listen },
          { id: 'cn-py', icon: '✏️', name: '看拼音选字', gen: gens.pinyin2char },
          { id: 'cn-picto', icon: '🏺', name: '象形字猜一猜', gen: gens.picto },
          { id: 'tb-wd', icon: '📕', name: '课本字：听音选字', gen: gens.tbWord },
          { id: 'tb-ch', icon: '📗', name: '课本字：看拼音选字', gen: gens.tbChar },
          { id: 'tb-py', icon: '📚', name: '课本字：看字选拼音', gen: gens.tbPy }
        ] }
      ]
    },
    math: {
      name: '数学', icon: '🔢',
      units: [
        { name: '数数和比较', levels: [
          { id: 'm-c10', icon: '🍎', name: '数一数 10以内', gen: gens.count(10) },
          { id: 'm-c20', icon: '🐟', name: '数一数 20以内', gen: gens.count(20) },
          { id: 'm-cmp', icon: '⚖️', name: '比大小', gen: gens.compare },
          { id: 'm-shp', icon: '🔷', name: '认识图形', gen: gens.shape }
        ] },
        { name: '10以内加减法', levels: [
          { id: 'm-a10', icon: '➕', name: '10以内加法', gen: gens.add10 },
          { id: 'm-s10', icon: '➖', name: '10以内减法', gen: gens.sub10 },
          { id: 'm-t10', icon: '🔟', name: '凑十', gen: gens.make10 }
        ] },
        { name: '20以内进位加法（凑十法）', levels: [
          { id: 'm-cas', icon: '✂️', name: '凑十法：分一分', gen: gens.carryAddSplit },
          { id: 'm-cat', icon: '🪜', name: '凑十法：一步步算', gen: gens.carryAddSteps },
          { id: 'm-ca', icon: '🚀', name: '进位加法', gen: gens.carryAdd }
        ] },
        { name: '20以内退位减法（借十法）', levels: [
          { id: 'm-bsf', icon: '🏦', name: '借十法：先借十', gen: gens.borrowSubFirst },
          { id: 'm-bst', icon: '🪜', name: '借十法：一步步算', gen: gens.borrowSubSteps },
          { id: 'm-bs', icon: '🔙', name: '退位减法', gen: gens.borrowSub },
          { id: 'm-m20', icon: '🧮', name: '20以内加减混合', gen: gens.mixed20 }
        ] }
      ]
    }
  };
  const allLevels = key => SUBJECTS[key].units.reduce((a, u) => a.concat(u.levels), []);

  function buildQuestions(level) {
    const used = new Set();
    const qs = [], seen = new Set();
    let guard = 0;
    while (qs.length < QUESTIONS_PER_LEVEL && guard++ < 200) {
      const q = level.gen(used);
      const key = q.prompt + '|' + q.visual + '|' + q.speak + '|' + q.answer + '|' + (q.audio || '');
      if (seen.has(key)) continue;
      seen.add(key);
      qs.push(q);
    }
    // 题目种类少的关卡（如认识图形只有 4 种），允许重复，凑满一关；相邻两题不重复
    guard = 0;
    while (qs.length < QUESTIONS_PER_LEVEL && guard++ < 200) {
      const q = level.gen(new Set());
      const last = qs[qs.length - 1];
      if (last && q.answer === last.answer && q.visual === last.visual) continue;
      qs.push(q);
    }
    return qs;
  }

  // ---------- 界面 ----------
  let game = null;
  // 每换一个页面加一；答题后的延时跳转只在还停留在原页面时才执行
  let view = 0;
  function leave() {
    view++;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    listToken++;
    if (curAudio) { curAudio.pause(); curAudio = null; }
  }

  function starsText(n) { return '★'.repeat(n) + '☆'.repeat(3 - n); }

  function renderHome() {
    leave();
    $app.innerHTML = `
      <div class="topbar"><span></span><span class="pill">⭐ ${totalStars()}</span></div>
      <h1>幼小衔接乐园</h1>
      <div class="sub">选一个科目开始吧</div>
      <div class="subjects">
        <div class="subject cn" data-subject="cn">📖 语文<small>拼音 · 识字</small></div>
        <div class="subject math" data-subject="math">🔢 数学<small>数数 · 加减 · 图形</small></div>
      </div>
      <div class="reset"><a data-act="reset">清除学习记录</a></div>`;
  }

  function renderLevels(key) {
    leave();
    const sub = SUBJECTS[key];
    const p = loadProgress();
    $app.innerHTML = `
      <div class="topbar">
        <button class="btn" data-act="home">⬅ 返回</button>
        <span class="pill">⭐ ${totalStars()}</span>
      </div>
      <h1>${sub.icon} ${sub.name}</h1>
      <div class="sub">每关 ${QUESTIONS_PER_LEVEL} 题，答对越多星星越多</div>
      ${key === 'cn' ? '<button class="btn primary chart-entry" data-act="chart">📋 拼音表（点一点，听读音）</button><button class="btn primary chart-entry" data-act="words">📚 识字表（一年级上册）</button>' : ''}
      ${key === 'cn' ? '<button class="btn primary chart-entry" data-act="match">🎮 识字游戏：字和拼音配对 <span class="ent-stars">' + starsText(p[MATCH_ID] || 0) + '</span></button>' : ''}
      ${sub.units.map(u => `
        <h3 class="lesson">${u.name}</h3>
        <div class="levels">
          ${u.levels.map(l => `
            <div class="level" data-level="${l.id}" data-subject="${key}">
              <div class="ic">${l.icon}</div>
              <div class="nm">${l.name}</div>
              <div class="stars">${starsText(p[l.id] || 0)}</div>
            </div>`).join('')}
        </div>`).join('')}`;
  }

  // 声调表：每行一个韵母，点左边的韵母按钮依次读四个声调
  function renderToneRows(cur) {
    return cur.groups.map(g => `
      <h3 class="lesson">${g[0]}</h3>
      ${g[1].map(b => `
        <div class="tone-row">
          <button class="tone-base" data-row="${b}">${b} ▶</button>
          ${[1, 2, 3, 4].map(n => `<button class="cell" data-py="${toneMark(b, n)}" data-ch="">${toneMark(b, n)}</button>`).join('')}
        </div>`).join('')}`).join('');
  }

  function renderChart(tab) {
    leave();
    tab = tab || 'sm';
    const cur = CHART[tab];
    $app.innerHTML = `
      <div class="topbar">
        <button class="btn" data-act="levels-cn">⬅ 返回</button>
        <span class="pill">📋 拼音表</span>
      </div>
      <div class="tabs">
        ${Object.keys(CHART).map(k => `<button class="tab ${k === tab ? 'on' : ''}" data-tab="${k}">${CHART[k].name}</button>`).join('')}
      </div>
      <div class="card sticky"><div class="visual big py" id="chart-show">点一个试试</div><div id="chart-note" class="prompt">&nbsp;</div></div>
      ${tab === 'sd' ? renderToneRows(cur) : `<div class="chart">
        ${cur.items.map(it => `<button class="cell" data-py="${it[0]}" data-ch="${it[1]}">${it[0]}</button>`).join('')}
      </div>`}
      </div>`;
  }

  function renderWords() {
    leave();
    $app.innerHTML = `
      <div class="topbar">
        <button class="btn" data-act="levels-cn">⬅ 返回</button>
        <span class="pill">📚 识字表 ${TB_CHARS.length} 字</span>
      </div>
      <div class="card sticky"><div class="visual big py" id="w-show">点一个字</div><div id="w-note" class="prompt">&nbsp;</div></div>
      ${TEXTBOOK.map(g => `
        <h3 class="lesson">${g[0]}</h3>
        <div class="chart">${g[1].map(c => `<button class="cell wcell" data-c="${c[0]}">${c[0]}</button>`).join('')}</div>`).join('')}`;
  }

  // ---------- 识字游戏：字和拼音配对 ----------
  // 点一个字 -> 播放它的读音 -> 找出右边对应的拼音。配错一次扣分，全对 3 颗星。
  const MATCH_PAIRS = 6;
  const MATCH_ID = 'game-match';
  let match = null;

  function renderMatch() {
    leave();
    // 同音字（月/乐、石/十、雨/语、数/树）不同时出现，否则拼音一样没法配
    const picks = [], seenPy = new Set();
    for (const x of shuffle(TB_CHARS)) {
      if (seenPy.has(x.py)) continue;
      seenPy.add(x.py);
      picks.push(x);
      if (picks.length === MATCH_PAIRS) break;
    }
    match = { done: 0, wrong: 0, sel: null };
    $app.innerHTML = `
      <div class="topbar">
        <button class="btn" data-act="levels-cn">⬅ 返回</button>
        <span class="pill" id="m-score">0/${MATCH_PAIRS}</span>
      </div>
      <h1>🎮 字和拼音配对</h1>
      <div class="sub">点一个字，听一听，再点它的拼音</div>
      <div class="match">
        <div class="col">${shuffle(picks).map(x => `<button class="mcard zi" data-c="${x.c}">${x.c}</button>`).join('')}</div>
        <div class="col">${shuffle(picks).map(x => `<button class="mcard py" data-p="${x.c}">${x.py}</button>`).join('')}</div>
      </div>
      <div class="msg" id="msg">先点左边的字</div>`;
    tts('点一个字，听一听，再点它的拼音');
  }

  function onMatch(t) {
    if (!match || t.disabled) return;
    const msg = document.getElementById('msg');
    if (t.dataset.c) {                     // 点了左边的字：读出来
      document.querySelectorAll('.mcard.zi').forEach(b => b.classList.remove('on'));
      t.classList.add('on');
      match.sel = t.dataset.c;
      msg.textContent = '找一找它的拼音';
      return speak('', yinKey(t.dataset.c));
    }
    if (!match.sel) {                      // 还没选字
      msg.textContent = '先点左边的字';
      return tts('先点左边的字');
    }
    const w = TB_CHARS.find(x => x.c === match.sel);
    if (t.dataset.p === match.sel) {       // 配对成功
      const z = document.querySelector('.mcard.zi[data-c="' + match.sel + '"]');
      [z, t].forEach(b => { b.classList.add('ok'); b.classList.remove('on'); b.disabled = true; });
      match.done++;
      match.sel = null;
      document.getElementById('m-score').textContent = match.done + '/' + MATCH_PAIRS;
      beep([523, 659, 784]);
      msg.innerHTML = '🎉 ' + w.c + '　' + w.py + '　' + w.word;
      const v = view;
      setTimeout(() => { if (view === v) [z, t].forEach(b => b.classList.add('gone')); }, 500);
      if (match.done === MATCH_PAIRS) setTimeout(() => { if (view === v) matchResult(); }, 800);
      else speak('', yinKey(w.c));
    } else {                               // 配错了
      match.wrong++;
      t.classList.add('bad');
      const v = view;
      setTimeout(() => { if (view === v) t.classList.remove('bad'); }, 400);
      beep([220]);
      msg.textContent = '不对哦，再找找～';
    }
  }

  function matchResult() {
    leave();
    const w = match.wrong;
    const stars = w === 0 ? 3 : w <= 2 ? 2 : w <= 4 ? 1 : 0;
    saveStars(MATCH_ID, stars);
    const text = stars === 3 ? '全对！太厉害了！' : stars >= 1 ? '不错哦，继续加油！' : '没关系，再玩一次！';
    beep(stars ? [523, 659, 784, 1047] : [330, 262]);
    tts(text);
    $app.innerHTML = `
      <div class="result">
        <div class="big">${stars === 3 ? '🏆' : stars ? '😊' : '💪'}</div>
        <h1>${text}</h1>
        <div class="stars" style="font-size:3rem">${starsText(stars)}</div>
        <p style="font-size:1.4rem">配对 ${MATCH_PAIRS} 对，点错 ${w} 次</p>
        <div class="row">
          <button class="btn" data-act="levels-cn">返回</button>
          <button class="btn primary" data-act="match">再来一局</button>
        </div>
      </div>`;
  }

  function startLevel(subjectKey, levelId) {
    const level = allLevels(subjectKey).find(l => l.id === levelId);
    game = { subjectKey, level, qs: buildQuestions(level), i: 0, correct: 0, locked: false };
    renderQuestion();
  }

  function renderQuestion() {
    leave();
    const q = game.qs[game.i];
    game.locked = false;
    $app.innerHTML = `
      <div class="topbar">
        <button class="btn" data-act="quit">✖</button>
        <div class="progress"><div style="width:${(game.i / game.qs.length) * 100}%"></div></div>
        <span class="pill">${game.i + 1}/${game.qs.length}</span>
      </div>
      <div class="card">
        <div class="prompt">${q.prompt}</div>
        <div class="visual ${q.visualClass || ''}">${q.visual}</div>
        <div id="pic">${q.pic || ''}</div>
        <button class="btn" data-act="speak">🔊 再听一遍</button>
      </div>
      <div class="options">
        ${q.options.map(o => `<button class="opt" data-val="${o}">${o}</button>`).join('')}
      </div>
      <div class="msg" id="msg"></div>`;
    playPrompt(q);
  }
  function playPrompt(q) {
    if (q.playKeys) return playList(q.playKeys);
    speak(q.speak, q.audio);
  }

  // 鼓励的话
  const PRAISE = ['真棒！', '答对了，你真厉害！', '太好了！', '你真聪明！', '好样的！', '对啦，继续加油！'];
  const CHEER = ['没关系，下次一定行！', '差一点点，加油！', '别着急，记住它就好啦。', '没关系，我们一起记住它。'];

  // 每道题只有一次机会：答对就表扬，答错就鼓励并告诉正确答案，然后进入下一题
  function onAnswer(btn) {
    if (game.locked || btn.disabled) return;
    game.locked = true;
    const q = game.qs[game.i];
    const msg = document.getElementById('msg');
    const ok = btn.dataset.val === q.answer;
    document.querySelectorAll('.opt').forEach(b => {
      b.disabled = true;
      if (b.dataset.val === q.answer) b.classList.add('right');
    });
    let words;
    if (ok) {
      game.correct++;
      words = pick(PRAISE);
      msg.innerHTML = '🎉 ' + words;
      beep([523, 659, 784]);
    } else {
      btn.classList.add('wrong');
      const cheer = pick(CHEER);
      msg.innerHTML = '💪 ' + cheer + '<br>正确答案是 <b>' + q.answer + '</b>';
      // 拼音答案用浏览器语音读不准，改为提示看绿色的答案
      words = cheer + (/[a-zü]/i.test(q.answer) ? '看，绿色的就是正确答案。' : '正确答案是' + q.answer + '。');
      beep([220]);
    }
    msg.innerHTML += ' <button class="btn" data-act="next" style="padding:6px 14px;font-size:1rem">下一题 ➡</button>';
    if (q.explainPic) document.getElementById('pic').innerHTML = q.explainPic;
    // 凑十法、借十法：不管对错，都把完整算式读一遍
    const v = view;
    const talk = () => { if (view === v) speakThen(words + (q.explain || ''), () => { if (view === v) nextQuestion(); }); };
    // 拼读题：先把拼好的音读出来（如“bà”），再说表扬或鼓励的话
    if (q.after) playList(q.after ? [q.after] : [], talk); else talk();
  }



  function nextQuestion() {
    // 中途退出或已离开本题时不再跳转
    if (!game || !game.locked) return;
    game.i++;
    if (game.i >= game.qs.length) renderResult(); else renderQuestion();
  }

  function renderResult() {
    leave();
    const c = game.correct;
    const stars = c >= 9 ? 3 : c >= 7 ? 2 : c >= 5 ? 1 : 0;
    const units = SUBJECTS[game.subjectKey].units;
    const unit = units.find(u => u.levels.indexOf(game.level) >= 0);
    const nextLv = unit.levels[unit.levels.indexOf(game.level) + 1];
    saveStars(game.level.id, stars);
    const text = stars === 3 ? '太厉害了！' : stars >= 1 ? '不错哦，继续加油！' : '没关系，再试一次！';
    beep(stars ? [523, 659, 784, 1047] : [330, 262]);
    speak(text);
    $app.innerHTML = `
      <div class="result">
        <div class="big">${stars === 3 ? '🏆' : stars ? '😊' : '💪'}</div>
        <h1>${text}</h1>
        <div class="stars" style="font-size:3rem">${starsText(stars)}</div>
        <p style="font-size:1.4rem">答对 ${c} / ${game.qs.length} 题</p>
        <div class="row">
          <button class="btn" data-act="levels">返回关卡</button>
          <button class="btn" data-act="again">再来一次</button>
          ${nextLv ? `<button class="btn primary" data-act="nextlevel">下一关 ➡</button>` : ''}
        </div>
      </div>`;
  }

  // ---------- 事件 ----------
  $app.addEventListener('click', e => {
    const t = e.target.closest('[data-act],[data-subject],[data-level],[data-tab],[data-row],.cell,.opt,.mcard');
    if (!t) return;
    if (t.dataset.tab) return renderChart(t.dataset.tab);
    if (t.classList.contains('wcell')) {
      const w = TB_CHARS.find(x => x.c === t.dataset.c);
      document.getElementById('w-show').textContent = w.c;
      const sp = splitPinyin(w.py);
      const tn = toneNum(w.py);
      const med = !sp.whole && MEDIAL[sp.fin];
      const main = sp.whole ? sp.whole : (med ? med[1] : sp.fin);
      const count = [1, 2, 3, 4].slice(0, tn).map(n => addTone(main, n)).join('　');
      const spell = sp.whole ? w.py
        : [sp.init].concat(med ? [med[0]] : []).concat([addTone(main, tn)]).filter(Boolean).join(' - ') + ' → ' + w.py;
      document.getElementById('w-note').innerHTML =
        (tn ? '<span class="count">' + count + '</span><br>' : '') + spell + '<br>' + w.word;
      // 整段拼读录音（真人）：数声调 → 声母 + (介母) + 带调韵母 → 字 → 词语
      return speak(w.word, 'zi/u' + w.c.charCodeAt(0).toString(16).padStart(4, '0'));

    }
    if (t.dataset.row) {
      const b = t.dataset.row;
      document.getElementById('chart-show').textContent = [1, 2, 3, 4].map(n => toneMark(b, n)).join(' ');
      document.getElementById('chart-note').textContent = '一声、二声、三声、四声';
      return playList([1, 2, 3, 4].map(n => audioKey(toneMark(b, n))));
    }
    if (t.classList.contains('cell')) {
      document.getElementById('chart-show').textContent = t.dataset.py;
      const tn = toneNum(t.dataset.py);
      document.getElementById('chart-note').textContent = tn ? ['第一声', '第二声', '第三声', '第四声'][tn - 1] : '\u00a0';
      return speak(t.dataset.ch, audioKey(t.dataset.py));
    }
    if (t.classList.contains('mcard')) return onMatch(t);
    if (t.classList.contains('opt')) return onAnswer(t);
    if (t.dataset.level) return startLevel(t.dataset.subject, t.dataset.level);
    if (t.dataset.act === undefined && t.dataset.subject) return renderLevels(t.dataset.subject);
    switch (t.dataset.act) {
      case 'next': if ('speechSynthesis' in window) speechSynthesis.cancel(); return nextQuestion();
      case 'home': return renderHome();
      case 'chart': return renderChart('sm');
      case 'words': return renderWords();
      case 'match': return renderMatch();
      case 'levels-cn': return renderLevels('cn');
      case 'speak': return playPrompt(game.qs[game.i]);
      case 'quit': return renderLevels(game.subjectKey);
      case 'levels': return renderLevels(game.subjectKey);
      case 'again': return startLevel(game.subjectKey, game.level.id);
      case 'nextlevel': {
        const u = SUBJECTS[game.subjectKey].units.find(x => x.levels.indexOf(game.level) >= 0);
        return startLevel(game.subjectKey, u.levels[u.levels.indexOf(game.level) + 1].id);
      }
      case 'reset':
        if (confirm('确定清除所有星星和学习记录吗？')) {
          localStorage.removeItem(STORE_KEY);
          localStorage.removeItem('stu_unlock_all');
          renderHome();
        }
    }
  });

  renderHome();
})();
