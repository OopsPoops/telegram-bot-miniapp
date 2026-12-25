/* ============================================================
   НОВЫЙ ГОД — описание праздника для движка holidays.js
   Чтобы добавить другой праздник, скопируй этот файл (например holiday-valentine.js), поменяй данные
   и подключи его в index.html после holidays.js. Движок сам добавит праздник в «Оформление».
   ============================================================ */
(function () {
  if (!window.SemaHolidays) return;

  // еловая веточка и снежинка — тонкие линии, цвет берётся из CSS-переменных праздника
  var TWIG = '<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true">'
    + '<path d="M5 35C14 29 24 19 34 6"/>'
    + '<path d="M11 31l-6-1M11 31l-2 6M16 27l-6-2M16 27l-1 7M21 22l-6-3M21 22l0 7M26 16l-5-4M26 16l3 6M31 10l-4-4M31 10l5 4"/>'
    + '</svg>';
  var FLAKE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true">'
    + '<path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/>'
    + '<path d="M12 5.5l-2-1.6M12 5.5l2-1.6M12 18.5l-2 1.6M12 18.5l2 1.6M5.6 9l.4-2.4M5.6 9l2.4.4M18.4 15l-.4 2.4M18.4 15l-2.4-.4M5.6 15l2.4-.4M5.6 15l.4 2.4M18.4 9l-2.4.4M18.4 9l-.4-2.4"/>'
    + '</svg>';

  window.SemaHolidays.register({
    id: 'newyear',
    name: 'Новый год',
    icon: '🎄',
    tint: 'c-green',
    about: 'Снег, гирлянды и мелкие украшения',
    period: { from: '15.12', to: '15.01' },

    // цвета праздника: тёплый свет гирлянд, тонкий провод, едва заметные линии украшений
    cssVars: {
      light: { '--hol-wire': 'rgba(120,98,66,.40)', '--hol-off': '#cfc3ad', '--hol-twig': 'rgba(52,108,86,.20)', '--hol-flake': 'rgba(92,126,196,.24)' },
      dark:  { '--hol-wire': 'rgba(222,204,166,.34)', '--hol-off': '#6e6555', '--hol-twig': 'rgba(184,226,204,.17)', '--hol-flake': 'rgba(208,224,255,.19)' }
    },

    // что настраивается (из этого строится страница праздника в «Оформлении»)
    settings: [
      { key: 'snow', type: 'choice', title: 'Снег', default: 'low',
        options: [['off', 'Выкл'], ['low', 'Немного'], ['mid', 'Средне'], ['high', 'Много']],
        foot: 'Мелкие полупрозрачные снежинки на фоне всех страниц. «Немного» — самый ненавязчивый вариант.' },
      { key: 'lights', type: 'choice', title: 'Мерцание гирлянд', default: 'soft',
        options: [
          ['off', 'Выкл', 'Гирлянда на месте, но не горит'],
          ['steady', 'Ровный свет', 'Без мерцания'],
          ['soft', 'Мягкое мерцание', 'Огоньки медленно «дышат»'],
          ['wave', 'Бегущая волна', 'Свет плавно бежит по гирлянде'],
          ['random', 'Живые огоньки', 'Каждый мерцает сам по себе']
        ] },
      { key: 'colors', type: 'choice', title: 'Цвет гирлянд', default: 'warm',
        options: [['warm', 'Тёплый свет', 'Спокойные жёлто-янтарные огоньки'], ['multi', 'Разноцветная', 'Мягкие красные, жёлтые, зелёные, голубые огоньки']] },
      { key: 'sound', type: 'choice', title: 'Звук нажатий', default: 'soft',
        options: [['off', 'Выкл'], ['soft', 'Тихо', 'Нежный новогодний «дзынь» при нажатии'], ['normal', 'Громче']],
        foot: 'Если на телефоне включён беззвучный режим, звука может не быть.' },
      { key: 'drifts', type: 'switch', title: 'Сугробы', label: 'Снег копится на карточках',
        desc: 'Пока экран не трогаешь, на карточках вырастают сугробики; при листании снег скатывается',
        foot: 'Работает, когда снег не выключен: чем гуще снег, тем быстрее растут сугробы.', default: true },
      { key: 'decor', type: 'switch', title: 'Украшения на карточках', label: 'Снежинки и веточки',
        desc: 'Едва заметные, в углах карточек', default: true }
    ],

    // эффекты: движки живут в holidays.js
    effects: {
      snow: {
        engine: 'particles', setting: 'snow',
        levels: { low: 40, mid: 120, high: 280 },                     // число снежинок на экран 390×844 («много» — настоящая метель)
        flake: { size: [.8, 2.6], speed: [10, 34], sway: [5, 18], alpha: [.24, .66], colorLight: '118,150,222', colorDark: '255,255,255' }
      },
      garland: {
        engine: 'garland', setting: 'lights',
        targets: ['#screen-home .metric', '#screen-home .yd-face'],
        paletteSetting: 'colors',
        palettes: {
          warm: ['#ffd88a', '#ffc470', '#ffe9b8', '#ffb9a0'],          // тёплый жёлтый, янтарь, светлый, чуть розоватый
          multi: ['#ff8f8f', '#ffd36e', '#8fe0a8', '#8cc0ff', '#c9a4ff', '#ff9fcf']   // мягкие красный, жёлтый, зелёный, голубой, сиреневый, розовый
        }
      },
      drifts: {
        engine: 'drift', setting: 'drifts',
        targets: ['#screen-home .yd-card', '#screen-home .metric:not(.yd-face)'],
        rate: { low: .6, mid: 1, high: 1.8 },        // скорость накопления в зависимости от густоты снега
        growSeconds: 22, meltSeconds: .7, idleMs: 1500, maxHeight: 17
      },
      tap: {
        engine: 'chime', setting: 'sound',
        levels: { soft: .09, normal: .22 },                            // громкость
        notes: [1318.5, 1568, 1760, 1975.5, 2349.3, 2637],             // пентатоника: любая последовательность звучит красиво
        partials: [[1, 1, 1.3], [2.01, .26, .8], [2.76, .34, .65], [5.4, .1, .3], [1.004, .5, 1.1]]
      },
      decor: {
        engine: 'decor', setting: 'decor',
        sprites: { twig: TWIG, flake: FLAKE },
        // углы выбраны так, чтобы лежать в пустых местах карточек (не под полями ввода и кнопками);
        // у соседних карточек расположение чередуется — не выглядит штампом
        groups: [
          { targets: ['#screen-home .metric:not(.yd-face)'],
            layouts: [
              [{ sprite: 'flake', corner: 'tr', x: 8, y: 6, size: 19, rot: 14 }],
              [{ sprite: 'twig', corner: 'tr', x: 6, y: 4, size: 32, rot: 78 }]
            ] },
          { targets: ['#screen-home .yd-face'],
            layouts: [
              [{ sprite: 'flake', corner: 'br', x: 10, y: 7, size: 16, rot: -8 }],
              [{ sprite: 'flake', corner: 'bl', x: 10, y: 7, size: 14, rot: 12 }]
            ] }
        ]
      }
    }
  });
})();
