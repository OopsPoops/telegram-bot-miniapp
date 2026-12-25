/* ============================================================
   ПРАЗДНИЧНЫЕ ОФОРМЛЕНИЯ — движок

   Здесь нет ничего про конкретный праздник. Каждый праздник — отдельный файл (holiday-newyear.js, потом holiday-…js),
   который вызывает SemaHolidays.register({...}) и описывает себя данными:

     id, name, icon, about          — как показывать в настройках;
     period {from:'15.12', to:'15.01'} — даты по умолчанию (дд.мм; период может переходить через Новый год);
     cssVars {light:{…}, dark:{…}}  — цвета праздника (CSS-переменные);
     settings [...]                  — какие настройки есть у праздника (из них строится страница в «Оформлении»);
     effects  {имя:{engine, …}}      — какие эффекты включать: движки 'particles' (падающие частицы), 'garland'
                                       (гирлянды на верхней границе карточек), 'decor' (мелкие детали в углах), 'chime' (звук при нажатии),
                                       'drift' (снег копится сугробами на верхней границе карточек, пока экран не трогают).

   Настройки ОБЩИЕ для всех пользователей бота (как порядок графиков): хранятся на сервере (действия holiday_settings /
   holiday_settings_set), а в localStorage 'sema-holidays' лежит только копия, чтобы оформление показывалось сразу при открытии.
   Активен не больше одного праздника: первый из включённых, чей период сейчас идёт (или без периода).
   ============================================================ */
(function () {
  'use strict';
  var STORE = 'sema-holidays';
  var HOLIDAYS = [];
  var state = {};            // id → { enabled, auto, from, to, ...значения настроек }
  var running = [];          // запущенные эффекты текущего праздника
  var activeId = null;
  var localSaved = {};       // для каких праздников в localStorage уже были настройки (для разового переноса на сервер)
  var lastChime = null;      // функция «проиграть звук» работающего движка chime (для проверки звука в настройках)
  var reduceMotion = false;
  try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  /* ---------- утилиты ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function seeded(seed) { // маленький детерминированный генератор: огоньки не «прыгают» при перерисовке
    var s = (seed * 2654435761) >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function haptic() { try { if (typeof window.selectionHaptic === 'function') window.selectionHaptic(); } catch (e) {} }
  function isDark() { return document.documentElement.dataset.theme === 'dark'; }

  /* ---------- даты «дд.мм» ---------- */
  var DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  function parseDM(text) {
    var m = /^\s*(\d{1,2})[.\-/](\d{1,2})\s*$/.exec(String(text || ''));
    if (!m) return null;
    var d = +m[1], mo = +m[2];
    if (mo < 1 || mo > 12 || d < 1 || d > DAYS_IN_MONTH[mo - 1]) return null;
    return { d: d, m: mo, key: mo * 100 + d };
  }
  function fmtDM(p) { return (p.d < 10 ? '0' : '') + p.d + '.' + (p.m < 10 ? '0' : '') + p.m; }
  function inPeriod(from, to, now) {
    var a = parseDM(from), b = parseDM(to);
    if (!a || !b) return true;
    var t = (now.getMonth() + 1) * 100 + now.getDate();
    return a.key <= b.key ? (t >= a.key && t <= b.key) : (t >= a.key || t <= b.key); // 15.12 – 15.01
  }

  /* ---------- хранилище ---------- */
  function defaultsFor(h) {
    var s = { enabled: false, auto: false, from: h.period.from, to: h.period.to };
    (h.settings || []).forEach(function (item) { s[item.key] = item.default; });
    return s;
  }
  function load() {
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) {}
    HOLIDAYS.forEach(function (h) {
      var base = defaultsFor(h), mine = (saved.items && saved.items[h.id]) || {};
      localSaved[h.id] = !!(saved.items && saved.items[h.id]);
      state[h.id] = Object.assign(base, mine);
      if (!parseDM(state[h.id].from)) state[h.id].from = h.period.from;
      if (!parseDM(state[h.id].to)) state[h.id].to = h.period.to;
    });
  }
  function saveLocal() { try { localStorage.setItem(STORE, JSON.stringify({ v: 1, items: state })); } catch (e) {} }

  /* ---------- общие настройки на сервере ---------- */
  var pendingSave = {}, saveTimer = 0, saving = 0, lastEdit = 0, remoteTries = 0;
  function toast(text) {
    document.querySelectorAll('[data-hol-toast]').forEach(function (el) {
      if (typeof window.setToast === 'function') window.setToast(el, text, text ? 'error' : '');
      else el.textContent = text;
    });
  }
  function save(id) {                     // записать: сразу в копию на устройстве, через долю секунды — на сервер
    saveLocal(); lastEdit = Date.now();
    if (!id) return;
    pendingSave[id] = true; clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 350);
  }
  function flushSave() {
    var ids = Object.keys(pendingSave); pendingSave = {};
    ids.forEach(function (id) {
      if (typeof api !== 'function') return;
      saving++;
      api('holiday_settings_set', { id: id, values: state[id] }).then(function () { toast(''); })
        .catch(function (e) { toast('Не удалось сохранить для всех: ' + (e && e.message ? e.message : e)); })
        .then(function () { saving--; });
    });
  }
  function adoptRemote(items) {
    var changed = false;
    HOLIDAYS.forEach(function (h) {
      var srv = items[h.id];
      if (!srv) return;
      var next = Object.assign(defaultsFor(h), srv);
      if (!parseDM(next.from)) next.from = h.period.from;
      if (!parseDM(next.to)) next.to = h.period.to;
      if (JSON.stringify(next) !== JSON.stringify(state[h.id])) { state[h.id] = next; changed = true; }
    });
    if (changed) { saveLocal(); apply(); }
  }
  function remoteLoad() {                 // сервер — источник правды: настройки одни на всех
    if (typeof api !== 'function' || saving || Object.keys(pendingSave).length || Date.now() - lastEdit < 2500) return;
    api('holiday_settings').then(function (r) {
      var items = (r && r.items) || {};
      adoptRemote(items);
      HOLIDAYS.forEach(function (h) {     // на сервере про этот праздник ещё ничего нет, а на устройстве уже настроено — переносим
        if (!items[h.id] && localSaved[h.id]) { localSaved[h.id] = false; pendingSave[h.id] = true; clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 100); }
      });
    }).catch(function () {
      if (++remoteTries <= 4) setTimeout(remoteLoad, 2500 * remoteTries);   // Telegram или сеть ещё не готовы
    });
  }

  function isActiveNow(h) {
    var s = state[h.id];
    return !!(s && s.enabled && (!s.auto || inPeriod(s.from, s.to, new Date())));
  }
  function findActive() {
    for (var i = 0; i < HOLIDAYS.length; i++) if (isActiveNow(HOLIDAYS[i])) return HOLIDAYS[i];
    return null;
  }

  /* ============================================================
     ДВИЖОК 1: падающие частицы (снег) — один canvas позади всего приложения
     ============================================================ */
  function particlesEngine(h, cfg, value) {
    var levels = cfg.levels || {};
    var base = levels[value];
    if (!base) return null;
    var f = cfg.flake || {};
    var canvas = document.createElement('canvas');
    canvas.id = 'holParticles';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(canvas, document.body.firstChild);
    var ctx = canvas.getContext('2d');
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5), W = 0, H = 0, flakes = [], sprite = null;
    var raf = 0, last = 0, acc = 0, stopped = false;
    var SZ = f.size || [.8, 2.3], SP = f.speed || [10, 30], SW = f.sway || [5, 16], AL = f.alpha || [.25, .62];

    function makeSprite(rgb) {
      var c = document.createElement('canvas'); c.width = c.height = 32;
      var g = c.getContext('2d'), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, 'rgba(' + rgb + ',1)'); grad.addColorStop(.38, 'rgba(' + rgb + ',.62)'); grad.addColorStop(1, 'rgba(' + rgb + ',0)');
      g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
      return c;
    }
    function palette() { sprite = makeSprite(isDark() ? (f.colorDark || '255,255,255') : (f.colorLight || '120,152,222')); }
    function rnd(a, b) { return a + Math.random() * (b - a); }
    function spawn(first) {
      var size = rnd(SZ[0], SZ[1]), k = (size - SZ[0]) / ((SZ[1] - SZ[0]) || 1);
      return {
        x: Math.random() * W, y: first ? Math.random() * H : -8 - Math.random() * 40,
        r: size, vy: rnd(SP[0], SP[1]) * (.6 + k * .7),
        amp: rnd(SW[0], SW[1]), fr: rnd(.25, .8), ph: Math.random() * 6.28,
        a: rnd(AL[0], AL[1]), t: Math.random() * 100
      };
    }
    function resize() {
      var w = window.innerWidth, hh = window.innerHeight;
      if (w === W && hh === H) return;
      var first = !W;
      W = w; H = hh;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var n = Math.round(base * clamp(W * H / (390 * 844), .7, 1.7));
      if (reduceMotion) n = Math.round(n * .6);
      while (flakes.length < n) flakes.push(spawn(true));
      if (flakes.length > n) flakes.length = n;
      flakes.forEach(function (p) { if (p.y > H) p.y = Math.random() * H; });
      if (first) draw(); else if (reduceMotion) draw();
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < flakes.length; i++) {
        var p = flakes[i], x = p.x + Math.sin(p.t * p.fr + p.ph) * p.amp, d = p.r * 2.6;
        ctx.globalAlpha = p.a;
        ctx.drawImage(sprite, x - d / 2, p.y - d / 2, d, d);
      }
      ctx.globalAlpha = 1;
    }
    function frame(now) {
      if (stopped) return;
      raf = requestAnimationFrame(frame);
      if (document.hidden) { last = 0; return; }
      if (!last) last = now;
      var dt = (now - last) / 1000; last = now;
      acc += dt;
      if (acc < 1 / 30) return;                 // 30 кадров в секунду достаточно и бережёт батарею
      dt = Math.min(acc, .1); acc = 0;
      for (var i = 0; i < flakes.length; i++) {
        var p = flakes[i];
        p.y += p.vy * dt; p.t += dt;
        if (p.y > H + 8) flakes[i] = spawn(false);
      }
      draw();
    }
    palette(); resize();
    var onResize = function () { resize(); };
    var themeMo = new MutationObserver(function () { palette(); if (reduceMotion) draw(); });
    themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('resize', onResize);
    if (!reduceMotion) raf = requestAnimationFrame(frame); else draw();
    return function stop() {
      stopped = true; cancelAnimationFrame(raf); themeMo.disconnect();
      window.removeEventListener('resize', onResize);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
  }

  /* ============================================================
     ДВИЖОК 2: гирлянды на верхней границе карточек
     Тонкий провис провода и маленькие огоньки; режим мерцания — атрибут data-hol-lights на <html>
     ============================================================ */
  function garlandEngine(h, cfg, value, s) {
    var hosts = new Map(), ro = null, mo = null, timer = 0, stopped = false, seq = 0;
    var palette = (cfg.palettes && cfg.paletteSetting && cfg.palettes[s[cfg.paletteSetting]]) || cfg.palette || ['#ffd88a', '#ffc470', '#ffe9b8'];
    var root = document.documentElement;
    root.dataset.holLights = value || 'soft';

    function build(host, rec) {
      var w = Math.round(host.clientWidth);
      if (w < 140 || rec.w === w) return;
      rec.w = w;
      var edge = 24, n = Math.max(1, Math.round((w - edge * 2) / 60)), sw = (w - edge * 2) / n, depth = 9, y0 = 1;
      var rand = seeded(rec.id), wire = '', bulbs = '', anchors = '', idx = 0;
      for (var s = 0; s < n; s++) {
        var x0 = edge + s * sw, x1 = x0 + sw, xm = (x0 + x1) / 2, cy = y0 + depth * 2;
        wire += 'M' + x0.toFixed(1) + ' ' + y0 + 'Q' + xm.toFixed(1) + ' ' + cy + ' ' + x1.toFixed(1) + ' ' + y0;
        anchors += '<circle cx="' + x0.toFixed(1) + '" cy="' + y0 + '" r="1.1"/>';
        var ts = sw >= 52 ? [.2, .5, .8] : [.3, .7];
        for (var k = 0; k < ts.length; k++, idx++) {
          var t = ts[k], mt = 1 - t;
          var bx = mt * mt * x0 + 2 * mt * t * xm + t * t * x1, by = mt * mt * y0 + 2 * mt * t * cy + t * t * y0 + 2.4;
          var col = palette[(idx + s) % palette.length];
          var dur = (3.2 + rand() * 2.6).toFixed(2), off = (-rand() * 6).toFixed(2);
          bulbs += '<g class="b" style="--i:' + idx + ';--d:' + dur + 's;--o:' + off + 's">'
            + '<path class="cap" d="M' + bx.toFixed(1) + ' ' + (by - 2.6).toFixed(1) + 'v1.5"/>'
            + '<circle class="h" cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="4.8" fill="' + col + '"/>'
            + '<circle class="c" cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="1.75" fill="' + col + '"/></g>';
        }
      }
      anchors += '<circle cx="' + (w - edge).toFixed(1) + '" cy="' + y0 + '" r="1.1"/>';
      rec.layer.innerHTML = '<svg viewBox="0 0 ' + w + ' 16" width="' + w + '" height="16" aria-hidden="true" focusable="false">'
        + '<path class="wire" d="' + wire + '"/><g class="anchors">' + anchors + '</g>' + bulbs + '</svg>';
    }
    function attach(host) {
      if (hosts.has(host)) return;
      var layer = host.querySelector(':scope > .hol-garland');
      if (!layer) { layer = document.createElement('div'); layer.className = 'hol-garland'; layer.setAttribute('aria-hidden', 'true'); host.appendChild(layer); }
      host.classList.add('hol-host');
      var rec = { layer: layer, w: 0, id: ++seq };
      hosts.set(host, rec);
      if (ro) ro.observe(host);
      build(host, rec);
    }
    function scan() {
      timer = 0;
      if (stopped) return;
      hosts.forEach(function (rec, host) { if (!host.isConnected || !host.contains(rec.layer)) hosts.delete(host); });
      document.querySelectorAll((cfg.targets || []).join(',')).forEach(attach);
    }
    function queue() { if (!timer) timer = setTimeout(scan, 160); }

    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(function (entries) { entries.forEach(function (e) { var rec = hosts.get(e.target); if (rec) build(e.target, rec); }); });
    }
    scan();
    var area = $(cfg.watch || 'screen-home') || document.body;
    mo = new MutationObserver(queue);
    mo.observe(area, { childList: true, subtree: true });
    return function stop() {
      stopped = true; clearTimeout(timer);
      if (mo) mo.disconnect(); if (ro) ro.disconnect();
      hosts.forEach(function (rec, host) { if (rec.layer.parentNode) rec.layer.parentNode.removeChild(rec.layer); host.classList.remove('hol-host'); });
      hosts.clear();
      delete root.dataset.holLights;
    };
  }

  /* ============================================================
     ДВИЖОК 3: едва заметные детали в углах карточек (снежинки, веточки…)
     Лежат ПОД текстом карточки (isolation + z-index:-1), не ловят нажатия
     ============================================================ */
  function decorEngine(h, cfg) {
    var hosts = new Map(), mo = null, timer = 0, stopped = false;
    var groups = cfg.groups || [];              // [{targets:[селекторы], layouts:[[{sprite, corner, x, y, size, rot, flip}], …]}]
    var seqs = groups.map(function () { return 0; });
    function layerHtml(items) {
      return items.map(function (it) {
        var st = 'width:' + (it.size || 34) + 'px;height:' + (it.size || 34) + 'px;'
          + (it.corner.indexOf('t') >= 0 ? 'top:' : 'bottom:') + (it.y || 0) + 'px;'
          + (it.corner.indexOf('l') >= 0 ? 'left:' : 'right:') + (it.x || 0) + 'px;'
          + 'transform:rotate(' + (it.rot || 0) + 'deg)' + (it.flip ? ' scaleX(-1)' : '') + ';';
        return '<i class="d ' + esc(it.sprite) + '" style="' + st + '">' + (cfg.sprites[it.sprite] || '') + '</i>';
      }).join('');
    }
    function attach(host, gi) {
      var g = groups[gi];
      if (hosts.has(host) || !g.layouts || !g.layouts.length) return;
      var layer = host.querySelector(':scope > .hol-decor');
      var i = seqs[gi]++;
      if (!layer) {
        layer = document.createElement('div'); layer.className = 'hol-decor'; layer.setAttribute('aria-hidden', 'true');
        layer.innerHTML = layerHtml(g.layouts[i % g.layouts.length]);
        host.appendChild(layer);
      }
      host.classList.add('hol-host');
      hosts.set(host, layer);
    }
    function scan() {
      timer = 0;
      if (stopped) return;
      hosts.forEach(function (layer, host) { if (!host.isConnected || !host.contains(layer)) hosts.delete(host); });
      groups.forEach(function (g, gi) { document.querySelectorAll((g.targets || []).join(',')).forEach(function (host) { attach(host, gi); }); });
    }
    function queue() { if (!timer) timer = setTimeout(scan, 200); }
    scan();
    var area = $(cfg.watch || 'screen-home') || document.body;
    mo = new MutationObserver(queue);
    mo.observe(area, { childList: true, subtree: true });
    return function stop() {
      stopped = true; clearTimeout(timer); if (mo) mo.disconnect();
      hosts.forEach(function (layer, host) { if (layer.parentNode) layer.parentNode.removeChild(layer); host.classList.remove('hol-host'); });
      hosts.clear();
    };
  }

  /* ============================================================
     ДВИЖОК 4: звук при нажатии («дзынь» — стеклянный колокольчик, синтезируется на лету, без файлов)
     ============================================================ */
  function chimeEngine(h, cfg, value) {
    var vol = (cfg.levels || {})[value];
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!vol || !AC) return null;
    var ctx = null, last = 0, prev = -1;
    var notes = cfg.notes || [1568, 1760, 2093, 2349];
    var partials = cfg.partials || [[1, 1, 1.2], [2.76, .34, .6], [5.4, .1, .3]];   // [множитель частоты, громкость, затухание сек]
    function audio() {
      if (!ctx) { try { ctx = new AC(); } catch (e) { return null; } }
      if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
      return ctx;
    }
    function play() {
      var now = performance.now();
      if (now - last < 70) return;          // частые нажатия не сливаются в трескотню
      last = now;
      var c = audio();
      if (!c) return;
      var i; do { i = Math.floor(Math.random() * notes.length); } while (notes.length > 1 && i === prev);
      prev = i;
      var f = notes[i] * (1 + (Math.random() - .5) * .004), t0 = c.currentTime + .004;
      var master = c.createGain(); master.gain.value = vol; master.connect(c.destination);
      partials.forEach(function (p) {
        var o = c.createOscillator(), g = c.createGain();
        o.type = 'sine'; o.frequency.value = f * p[0];
        g.gain.setValueAtTime(.0001, t0);
        g.gain.exponentialRampToValueAtTime(p[1], t0 + .004);
        g.gain.exponentialRampToValueAtTime(.0001, t0 + p[2]);
        o.connect(g); g.connect(master);
        o.start(t0); o.stop(t0 + p[2] + .05);
      });
      setTimeout(function () { try { master.disconnect(); } catch (e) {} }, (Math.max.apply(null, partials.map(function (p) { return p[2]; })) + .3) * 1000);
    }
    function onClick() { if (!document.hidden) play(); }
    document.addEventListener('click', onClick, true);
    lastChime = play;
    return function stop() {
      document.removeEventListener('click', onClick, true);
      if (lastChime === play) lastChime = null;
      if (ctx) { try { ctx.close(); } catch (e) {} ctx = null; }
    };
  }

  /* ============================================================
     ДВИЖОК 5: сугробы на верхней границе карточек
     Пока экран не трогают, на карточках понемногу копится снег (разные холмики растут в разное время).
     Стоит начать листать — снег скатывается: холмики быстро тают, а несколько комочков падают вниз.
     Рисуется одним canvas поверх страницы (под нижним меню и окнами); цикл кадров работает, только пока что-то меняется.
     ============================================================ */
  function driftEngine(h, cfg, value, s) {
    if (reduceMotion) return null;
    var snow = s && s.snow;
    var rate = (cfg.rate || { low: .6, mid: 1, high: 1.8 })[snow];
    if (!rate) return null;                        // нет снега — нечему копиться
    var canvas = document.createElement('canvas');
    canvas.id = 'holDrift'; canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    var ctx = canvas.getContext('2d');
    var dpr = Math.min(window.devicePixelRatio || 1, 2), W = 0, H = 0;
    var GROW = (cfg.growSeconds || 22) / rate;     // за сколько секунд сугроб вырастает целиком
    var MELT = cfg.meltSeconds || .7;              // за сколько секунд скатывается
    var IDLE = cfg.idleMs || 1500;                 // сколько ждать после последнего движения
    var MAXH = cfg.maxHeight || 16;                 // высота самого большого холмика, px
    var cards = new Map();                         // элемент → { level, bumps }
    var chunks = [], raf = 0, last = 0, lastMove = 0, moving = false, stopped = false;

    // Сугроб — несколько круглых «куполов» разной ширины и высоты, наложенных друг на друга; растут и расползаются понемногу.
    function newBumps(width) {
      var n = clamp(Math.round(width / 58), 4, 7), out = [];
      for (var i = 0; i < n; i++) out.push({
        c: .09 + Math.random() * .82,                 // положение по ширине карточки
        w: 26 + Math.random() * 50,                   // полуширина купола при полном росте
        a: .32 + Math.random() * .68,                 // высота относительно самой большой
        d: Math.random() * .6                         // с какого момента роста купол начинает расти
      });
      return out;
    }
    function domesOf(rec, width) {
      var out = [];
      for (var i = 0; i < rec.bumps.length; i++) {
        var b = rec.bumps[i], g = clamp((rec.level - b.d) / (1 - b.d), 0, 1);
        if (g <= 0) continue;
        var ease = 1 - Math.pow(1 - g, 3);            // быстро набирает форму, потом оседает
        var cx = b.c * width, ww = b.w * (.35 + .65 * ease);
        ww = Math.min(ww, cx - 20, width - 20 - cx);  // у закруглённых углов снег не лежит
        if (ww < 3) continue;
        out.push({ cx: cx, ww: ww, hh: Math.max(1.5, b.a * ease * MAXH) });
      }
      return out;
    }
    function heightAt(rec, x, width) {              // высота снега в точке x (для комочков, которые срываются вниз)
      var v = 0, d = domesOf(rec, width);
      for (var i = 0; i < d.length; i++) {
        var u = (x - d[i].cx) / d[i].ww;
        if (Math.abs(u) < 1) v = Math.max(v, d[i].hh * Math.sqrt(1 - u * u));
      }
      return v;
    }
    function visibleHosts() {
      var screen = $(cfg.watch || 'screen-home');
      if (!screen || !screen.classList.contains('active')) return [];
      var out = [];
      document.querySelectorAll((cfg.targets || []).join(',')).forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.width < 200 || r.height < 40) return;
        if (r.left < -8 || r.right > W + 8) return;       // карточка в соседней странице карусели
        if (r.top < -2 || r.top > H - 60) return;         // верхний край должен быть на экране
        var hit = document.elementFromPoint(Math.min(W - 1, Math.max(0, r.left + r.width / 2)), r.top + 6);
        if (!hit || !el.contains(hit)) return;            // карточка спрятана или закрыта другой
        out.push({ el: el, r: r });
      });
      return out;
    }
    function resize() {
      W = window.innerWidth; H = window.innerHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function wake() { if (!raf && !stopped) { last = 0; raf = requestAnimationFrame(frame); } }
    function onMove() {
      lastMove = performance.now();
      if (!moving) {
        moving = true;                               // началось листание: снег сползает, часть падает комочками
        cards.forEach(function (rec, el) {
          if (rec.level < .12 || !el.isConnected) return;
          var r = el.getBoundingClientRect();
          if (r.width < 100) return;
          var n = Math.round(rec.level * 7);
          for (var i = 0; i < n; i++) {
            var b = rec.bumps[Math.floor(Math.random() * rec.bumps.length)], x = r.left + b.c * r.width + (Math.random() - .5) * b.w;
            chunks.push({ x: x, y: r.top - heightAt(rec, b.c * r.width, r.width) * .6, vx: (Math.random() - .5) * 38, vy: 10 + Math.random() * 40,
              r: 1.1 + Math.random() * 1.7, life: 0, max: .7 + Math.random() * .5 });
          }
        });
      }
      wake();
    }
    function palette() {
      var dark = isDark();
      return dark
        ? { top: '#ffffff', low: 'rgba(206,219,246,1)', shadow: 'rgba(210,226,255,.32)', blur: 7 }
        : { top: '#ffffff', low: 'rgba(228,235,251,1)', shadow: 'rgba(86,108,170,.34)', blur: 6 };
    }
    function drawSnow(rec, r, pal) {
      var x0 = r.left, w = r.width, y0 = r.top + 2, domes = domesOf(rec, w);
      if (!domes.length && rec.level < .05) return;
      var base = 2.6 * Math.min(1, rec.level * 3.5);               // тонкий ровный слой вдоль всего края
      var grad = ctx.createLinearGradient(0, y0 - MAXH, 0, y0 + 2);
      grad.addColorStop(0, pal.top); grad.addColorStop(.55, pal.top); grad.addColorStop(1, pal.low);
      ctx.save();
      ctx.shadowColor = pal.shadow; ctx.shadowBlur = pal.blur; ctx.shadowOffsetY = 0;
      ctx.fillStyle = grad;
      ctx.beginPath();
      domes.forEach(function (d) {                                 // купола одного направления сливаются в один сугроб
        ctx.moveTo(x0 + d.cx - d.ww, y0);
        ctx.ellipse(x0 + d.cx, y0, d.ww, d.hh, 0, Math.PI, 2 * Math.PI);
        ctx.closePath();
      });
      if (base > .3) {                                             // тонкий слой со скруглёнными краями
        var bx = x0 + 24, bw = w - 48, br = base;
        ctx.moveTo(bx, y0);
        ctx.ellipse(bx + br, y0, br, base, 0, Math.PI, 1.5 * Math.PI);
        ctx.lineTo(bx + bw - br, y0 - base);
        ctx.ellipse(bx + bw - br, y0, br, base, 0, 1.5 * Math.PI, 2 * Math.PI);
        ctx.lineTo(bx, y0); ctx.closePath();
      }
      ctx.fill();
      ctx.restore();
      ctx.save(); ctx.globalAlpha = .9; ctx.fillStyle = '#ffffff'; // белые блики на макушках самых высоких куполов
      domes.forEach(function (d) {
        if (d.hh < 5) return;
        ctx.beginPath(); ctx.ellipse(x0 + d.cx - d.ww * .18, y0 - d.hh * .62, d.ww * .38, d.hh * .2, -.15, 0, 2 * Math.PI); ctx.fill();
      });
      ctx.restore();
    }
    function frame(now) {
      raf = 0;
      if (stopped) return;
      if (document.hidden) return;
      if (!last) last = now;
      var dt = Math.min((now - last) / 1000, .1); last = now;
      if (moving && now - lastMove > IDLE) moving = false;

      var hosts = visibleHosts(), seen = new Set(), busy = moving || chunks.length > 0;
      ctx.clearRect(0, 0, W, H);
      var pal = palette();
      hosts.forEach(function (it) {
        var rec = cards.get(it.el);
        if (!rec) { rec = { level: 0, bumps: newBumps(it.r.width) }; cards.set(it.el, rec); }
        seen.add(it.el);
        var before = rec.level;
        if (moving) rec.level = Math.max(0, rec.level - dt / MELT);
        else rec.level = Math.min(1, rec.level + dt / GROW);
        if (before > 0 && rec.level === 0) rec.bumps = newBumps(it.r.width);   // в следующий раз сугробы лягут иначе
        if (rec.level < 1 && !moving) busy = true;
        if (rec.level > 0 && rec.level < 1 && moving) busy = true;
        if (rec.level <= 0) return;
        drawSnow(rec, it.r, pal);
      });
      cards.forEach(function (rec, el) { if (!seen.has(el) && !el.isConnected) cards.delete(el); });

      // скатившиеся комочки
      for (var i = chunks.length - 1; i >= 0; i--) {
        var c = chunks[i];
        c.life += dt; c.vy += 520 * dt; c.x += c.vx * dt; c.y += c.vy * dt;
        if (c.life >= c.max) { chunks.splice(i, 1); continue; }
        ctx.globalAlpha = 1 - c.life / c.max;
        ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, 6.2832);
        ctx.fillStyle = pal.top; ctx.shadowColor = pal.shadow; ctx.shadowBlur = 3; ctx.fill(); ctx.shadowBlur = 0;   // мягкие белые комочки
        ctx.globalAlpha = 1;
      }
      if (busy || chunks.length) raf = requestAnimationFrame(frame);   // всё улеглось — цикл останавливается
    }

    var onVis = function () { if (!document.hidden) wake(); };
    var onTouch = function () { onMove(); };
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', onTouch, { capture: true, passive: true });
    window.addEventListener('touchmove', onTouch, { passive: true });
    window.addEventListener('wheel', onTouch, { passive: true });
    document.addEventListener('visibilitychange', onVis);
    lastMove = performance.now() - IDLE + 600;     // после включения сугробы начинают расти почти сразу
    wake();
    return function stop() {
      stopped = true; cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', onTouch, true);
      window.removeEventListener('touchmove', onTouch);
      window.removeEventListener('wheel', onTouch);
      document.removeEventListener('visibilitychange', onVis);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
  }

  var ENGINES = { particles: particlesEngine, garland: garlandEngine, decor: decorEngine, chime: chimeEngine, drift: driftEngine };

  /* ---------- применение: что сейчас должно работать ---------- */
  function varsStyle(h) {
    var el = $('holVars');
    if (!h || !h.cssVars) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('style'); el.id = 'holVars'; document.head.appendChild(el); }
    function block(sel, obj) { return sel + '{' + Object.keys(obj || {}).map(function (k) { return k + ':' + obj[k]; }).join(';') + '}'; }
    el.textContent = block(':root', h.cssVars.light) + block(':root[data-theme="dark"]', h.cssVars.dark);
  }
  function stopAll() {
    running.forEach(function (stop) { try { stop(); } catch (e) {} });
    running = [];
  }
  function apply() {
    var h = findActive();
    stopAll();
    activeId = h ? h.id : null;
    var root = document.documentElement;
    if (!h) { delete root.dataset.holiday; varsStyle(null); refreshUi(); return; }
    root.dataset.holiday = h.id;
    varsStyle(h);
    var s = state[h.id];
    Object.keys(h.effects || {}).forEach(function (name) {
      var cfg = h.effects[name], engine = ENGINES[cfg.engine];
      if (!engine) return;
      var value = cfg.setting ? s[cfg.setting] : true;
      if (cfg.engine !== 'garland' && (value === 'off' || value === false)) return; // для гирлянды «выкл» — это погасшая, но видимая (меняется режим, а не наличие)
      try { var stop = engine(h, cfg, value, s); if (stop) running.push(stop); } catch (e) { console.error('Праздничный эффект «' + name + '»:', e); }
    });
    refreshUi();
  }

  /* ============================================================
     НАСТРОЙКИ: строка в «Оформлении» и страница каждого праздника (строятся из описания праздника)
     ============================================================ */
  function statusText(h) {
    var s = state[h.id];
    if (!s.enabled) return 'Выкл';
    if (!s.auto) return 'Вкл';
    return inPeriod(s.from, s.to, new Date()) ? 'Вкл · ' + s.from + '–' + s.to : s.from + '–' + s.to;
  }
  function pageName(h) { return 'hol-' + h.id; }

  function pageHtml(h) {
    var s = state[h.id], id = h.id;
    var out = '<div class="st-bar"><button class="st-back" type="button" onclick="stBack()" aria-label="Назад"><svg><use href="#i-back"/></svg></button><div class="st-title">' + esc(h.name) + '</div></div>';
    out += '<div class="st-card"><div class="st-row two has-ico"><span class="st-ico ' + esc(h.tint || 'c-green') + ' hol-ico">' + h.icon + '</span>'
      + '<div class="st-copy"><div class="st-t">' + esc(h.name) + '</div><div class="st-desc st-s">' + esc(h.about || '') + '</div></div>'
      + '<button class="st-sw" type="button" data-hol="' + id + '" data-key="enabled" aria-pressed="' + !!s.enabled + '" aria-label="Включить оформление: ' + esc(h.name) + '"><span></span></button></div></div>';
    out += '<div class="st-sec">Период</div><div class="st-card">'
      + '<div class="st-row two"><div class="st-copy"><div class="st-t">Включать по датам</div><div class="st-desc st-s">Само включится и выключится</div></div>'
      + '<button class="st-sw" type="button" data-hol="' + id + '" data-key="auto" aria-pressed="' + !!s.auto + '" aria-label="Включать оформление только в период"><span></span></button></div>'
      + '<div class="st-row" data-hol-when="auto"><label class="st-t" for="hol-' + id + '-from">С</label><input class="st-in hol-date" id="hol-' + id + '-from" data-hol="' + id + '" data-key="from" type="text" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="дд.мм" value="' + esc(s.from) + '" aria-label="Начало периода, день и месяц"></div>'
      + '<div class="st-row" data-hol-when="auto"><label class="st-t" for="hol-' + id + '-to">По</label><input class="st-in hol-date" id="hol-' + id + '-to" data-hol="' + id + '" data-key="to" type="text" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="дд.мм" value="' + esc(s.to) + '" aria-label="Конец периода, день и месяц"></div>'
      + '</div><div class="st-foot" data-hol-note="' + id + '"></div>';
    (h.settings || []).forEach(function (item) {
      if (item.type === 'choice') {
        out += '<div class="st-sec">' + esc(item.title) + '</div><div class="st-card" role="radiogroup" aria-label="' + esc(item.title) + '">'
          + item.options.map(function (o) {
            return '<label class="st-row st-pick"><div class="st-copy"><div class="st-t">' + esc(o[1]) + '</div>' + (o[2] ? '<div class="st-desc st-s">' + esc(o[2]) + '</div>' : '') + '</div>'
              + '<input type="radio" name="hol-' + id + '-' + item.key + '" value="' + esc(o[0]) + '" data-hol="' + id + '" data-key="' + item.key + '"' + (s[item.key] === o[0] ? ' checked' : '') + '>'
              + '<svg class="st-ck"><use href="#i-check"/></svg></label>';
          }).join('') + '</div>' + (item.foot ? '<div class="st-foot">' + esc(item.foot) + '</div>' : '');
      } else if (item.type === 'switch') {
        out += '<div class="st-sec">' + esc(item.title) + '</div><div class="st-card"><div class="st-row two"><div class="st-copy"><div class="st-t">' + esc(item.label || item.title) + '</div>'
          + (item.desc ? '<div class="st-desc st-s">' + esc(item.desc) + '</div>' : '') + '</div>'
          + '<button class="st-sw" type="button" data-hol="' + id + '" data-key="' + item.key + '" aria-pressed="' + !!s[item.key] + '" aria-label="' + esc(item.title) + '"><span></span></button></div></div>'
          + (item.foot ? '<div class="st-foot">' + esc(item.foot) + '</div>' : '');
      }
    });
    out += '<div class="st-foot">Настройки общие: меняются сразу у всех пользователей бота.</div><div class="toast st-toast" data-hol-toast></div>';
    return out;
  }

  function navHtml() {
    return HOLIDAYS.map(function (h) {
      return '<button class="st-row has-ico st-nav" type="button" data-hol-open="' + h.id + '"><span class="st-ico ' + esc(h.tint || 'c-green') + ' hol-ico">' + h.icon + '</span>'
        + '<span class="st-t">' + esc(h.name) + '</span><span class="st-val" data-hol-status="' + h.id + '"></span><svg class="st-chev"><use href="#i-chev"/></svg></button>';
    }).join('');
  }

  function refreshUi() {
    HOLIDAYS.forEach(function (h) {
      var s = state[h.id];
      document.querySelectorAll('[data-hol-status="' + h.id + '"]').forEach(function (el) { el.textContent = statusText(h); });
      var page = document.querySelector('.st-page[data-p="' + pageName(h) + '"]');
      if (!page) return;
      page.querySelectorAll('button.st-sw[data-hol="' + h.id + '"]').forEach(function (b) { b.setAttribute('aria-pressed', String(!!s[b.dataset.key])); });
      page.querySelectorAll('input[type=radio][data-hol="' + h.id + '"]').forEach(function (r) { r.checked = s[r.dataset.key] === r.value; });
      page.querySelectorAll('[data-hol-when="auto"]').forEach(function (row) { row.style.opacity = s.auto ? '' : '.45'; });
      page.querySelectorAll('input.hol-date').forEach(function (inp) { inp.disabled = !s.auto; if (document.activeElement !== inp) inp.value = s[inp.dataset.key]; });
      var note = page.querySelector('[data-hol-note="' + h.id + '"]');
      if (note) {
        var now = inPeriod(s.from, s.to, new Date());
        note.textContent = !s.enabled ? 'Оформление выключено.'
          : !s.auto ? 'Включено без ограничений по датам.'
          : now ? 'Сейчас идёт период — оформление включено. Вне периода оно скроется само.'
          : 'Сейчас вне периода — оформление спрятано. Включится ' + s.from + ' само.';
      }
    });
  }

  function mountSettings() {
    var theme = document.querySelector('#screen-settings .st-page[data-p="theme"]');
    var screen = $('screen-settings');
    if (!theme || !screen) return;
    if (!$('holidayNav')) {
      var wrap = document.createElement('div');
      wrap.innerHTML = '<div class="st-sec">Праздники</div><div class="st-card" id="holidayNav"></div><div class="st-foot">Праздничное оформление включается вручную или само — в выбранные даты. Настройки общие для всех.</div>';
      while (wrap.firstChild) theme.appendChild(wrap.firstChild);
    }
    $('holidayNav').innerHTML = navHtml();
    HOLIDAYS.forEach(function (h) {
      var name = pageName(h), page = screen.querySelector('.st-page[data-p="' + name + '"]');
      if (!page) {
        page = document.createElement('div'); page.className = 'st-page'; page.dataset.p = name;
        screen.appendChild(page);
        if (typeof window.stSetParent === 'function') window.stSetParent(name, 'theme');
      }
      page.innerHTML = pageHtml(h);
    });
    refreshUi();
  }

  function onChange(el) {
    var id = el.dataset.hol, h = HOLIDAYS.filter(function (x) { return x.id === id; })[0];
    if (!h) return;
    var s = state[id], key = el.dataset.key;
    if (el.classList.contains('hol-date')) {
      var p = parseDM(el.value);
      if (!p) { el.value = s[key]; return; }
      s[key] = fmtDM(p); el.value = s[key];
    } else if (el.type === 'radio') {
      s[key] = el.value;
    } else {
      s[key] = !s[key];
    }
    save(id); haptic(); apply();
    if (key === 'sound' && s.sound !== 'off' && lastChime) setTimeout(lastChime, 40);   // сразу слышно, как звучит
  }

  function bind() {
    document.addEventListener('click', function (e) {
      var open = e.target.closest && e.target.closest('[data-hol-open]');
      if (open && typeof window.stOpen === 'function') { window.stOpen('hol-' + open.dataset.holOpen); return; }
      var sw = e.target.closest && e.target.closest('button.st-sw[data-hol]');
      if (sw) onChange(sw);
    });
    document.addEventListener('change', function (e) {
      var el = e.target;
      if (el && el.dataset && el.dataset.hol && (el.type === 'radio' || el.classList.contains('hol-date'))) onChange(el);
    });
    document.addEventListener('input', function (e) { // «1512» → «15.12» по ходу ввода
      var el = e.target;
      if (!el || !el.classList || !el.classList.contains('hol-date')) return;
      var d = el.value.replace(/\D/g, '').slice(0, 4);
      el.value = d.length > 2 ? d.slice(0, 2) + '.' + d.slice(2) : d;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('hol-date')) e.target.blur();
    });
    // период мог начаться или закончиться, пока приложение было открыто
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { recheck(); remoteLoad(); } });
    setInterval(recheck, 15 * 60 * 1000);
    setInterval(remoteLoad, 5 * 60 * 1000);          // настройки могли поменять другие пользователи
  }
  function recheck() {
    var h = findActive();
    if ((h ? h.id : null) !== activeId) apply(); else refreshUi();
  }

  /* ---------- публичный интерфейс ---------- */
  var started = false;
  function start() {
    if (started) return;
    started = true;
    load(); mountSettings(); bind(); apply(); remoteLoad();
  }
  window.SemaHolidays = {
    register: function (h) {            // добавить праздник: вызывается из holiday-….js
      HOLIDAYS = HOLIDAYS.filter(function (x) { return x.id !== h.id; });
      HOLIDAYS.push(h);
      if (started) { load(); mountSettings(); apply(); remoteLoad(); }
    },
    refresh: apply,
    active: function () { return activeId; },
    list: function () { return HOLIDAYS.map(function (h) { return h.id; }); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
