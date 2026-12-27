(function () {
  'use strict';

  var UI = window.AppUI;
  var esc = UI.esc;

  var THEME_KEY = 'ilyustogram:theme';
  var DEMO_KEY = 'ilyustogram:demo';
  var MAX_FILE = 20 * 1024 * 1024;
  var MAX_IMAGE = 20 * 1024 * 1024;
  // Фото перед отправкой переводим в WebP с высоким качеством, сохраняя
  // разрешение до 4096 px по длинной стороне (12-мегапиксельные снимки
  // телефонов 4032×3024 помещаются без уменьшения). Небольшие фото до
  // 1,5 МБ отправляются как есть. В демо целевой размер меньше из-за
  // ограничения localStorage.
  var PHOTO_MAX_SIDE = 4096;
  var PHOTO_QUALITY = 0.9;
  var PHOTO_KEEP_ORIGINAL = 1.5 * 1024 * 1024;
  var PHOTO_TARGET_CLOUD = 6 * 1024 * 1024;
  var PHOTO_TARGET_DEMO = 1.2 * 1024 * 1024;
  var MAX_AVATAR = 5 * 1024 * 1024;
  var TYPING_INTERVAL = 5000;
  var TYPING_IDLE = 4500;
  var PRESENCE_HEARTBEAT = 4 * 60 * 1000;
  var READ_THROTTLE = 1500;
  var BOOT_TIMEOUT = 20000;
  var VOICE_MAX_SECONDS = 180;
  var VIDEO_MAX_SECONDS = 15;
  var VOICE_BITRATE = 32000;
  var VIDEO_BITRATE = 600000;
  var CROP_SIZE = 512;
  var STICKER_MAX_PER_PACK = 24;
  var STICKER_URL_MAX = 180000;
  var STICKER_PACK_MAX_CHARS = 860000;
  // Живые (видео-) стикеры: из видео берём первые 3 секунды, сжимаем
  // в квадрат 320×320 без звука. Размеры согласованы с js/cloud.js,
  // js/demo.js и firestore.rules.
  var STICKER_VIDEO_MAX_SECONDS = 3;
  var STICKER_VIDEO_SIZE = 320;
  var STICKER_VIDEO_POSTER_SIZE = 256;
  var STICKER_VIDEO_FPS = 24;
  var STICKER_VIDEO_BITRATE = 620000;
  var STICKER_VIDEO_MAX_BYTES = 1200000;
  var STICKER_VIDEO_SOURCE_MAX = 40 * 1024 * 1024;
  var NOTIFY_PREFS_KEY = 'ilyustogram:notify-prefs';
  var NOTIFY_ASKED_KEY = 'ilyustogram:notify-asked';
  var MSG_LONGPRESS = 520;
  var GROUP_MAX_MEMBERS = 50;
  var BASE_TITLE = document.title;
  var ROLE_COLORS = ['#5b5bd6', '#0ea5a4', '#ec4899', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6', '#ef4444', '#64748b'];
  var ADMIN_TABS = ['users', 'chats', 'reports', 'roles', 'stickers', 'stats', 'announcement'];
  var ADMIN_TAB_LABELS = {
    users: 'Пользователи',
    chats: 'Чаты',
    reports: 'Жалобы',
    roles: 'Роли',
    stickers: 'Стикеры',
    stats: 'Статистика',
    announcement: 'Объявление'
  };
  var REPORT_REASON_LABELS = {
    spam: 'Спам',
    abuse: 'Оскорбления',
    scam: 'Мошенничество',
    inappropriate: 'Неприемлемый контент',
    other: 'Другое'
  };
  var REPORT_ATTACHMENT_LABELS = {
    image: 'Фото',
    file: 'Файл',
    voice: 'Голосовое сообщение',
    video: 'Видеосообщение',
    sticker: 'Стикер'
  };
  var REPORT_STATUS_LABELS = {
    open: 'Новая',
    in_progress: 'В работе',
    resolved: 'Решена',
    dismissed: 'Отклонена'
  };
  var REPORT_STATUS_FLOW = ['open', 'in_progress', 'resolved', 'dismissed'];
  var PUNISHMENT_TYPE_LABELS = {
    warning: 'Предупреждение',
    mute: 'Мут',
    ban: 'Бан'
  };
  var PUNISHMENT_TYPE_HINTS = {
    warning: 'Предупреждение видит только автор сообщения и администраторы. Оно не ограничивает отправку сообщений и действует до снятия администратором.',
    mute: 'Запрещает писать и редактировать сообщения, ставить реакции, прикреплять файлы, записывать голосовые и видео, отправлять стикеры.',
    ban: 'Действует как мут, а ещё запрещает создавать новые чаты и отправлять жалобы.'
  };
  var PUNISHMENT_DURATION_OPTIONS = {
    warning: [['none', 'Бессрочно — до снятия администратором']],
    mute: [['1h', '1 час'], ['24h', '24 часа'], ['7d', '7 дней'], ['30d', '30 дней']],
    ban: [['1d', '1 день'], ['7d', '7 дней'], ['30d', '30 дней'], ['forever', 'Навсегда']]
  };
  var PUNISHMENT_COMMENT_MAX = 300;
  var STATS_PERIODS = [7, 14, 30];
  var MONTHS_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  var demoAllowed = window.ILYUSTOGRAM_DEMO_ALLOWED !== false && !!window.AppCloudDemo;
  var demoRequested = demoAllowed && (
    new URLSearchParams(window.location.search).get('demo') === '1' ||
    sessionStorage.getItem(DEMO_KEY) === '1'
  );
  var cloud = demoRequested && window.AppCloudDemo ? window.AppCloudDemo : window.AppCloud;

  var state = {
    user: null,
    profile: null,
    users: {},
    chats: [],
    activeChatId: null,
    activeChat: null,
    messages: [],
    drafts: {},
    filter: '',
    authMode: 'login',
    sessionToken: 0,
    usersReady: false,
    chatsReady: false,
    firstMessagesLoaded: false,
    stickToBottom: true,
    unsubUsers: null,
    unsubChats: null,
    unsubMessages: null,
    heartbeatTimer: null,
    refreshTimer: null,
    readTimer: null,
    lastReadSentAt: 0,
    lastReadsSignature: '',
    typingTimer: null,
    typingSentAt: 0,
    typingActive: false,
    sending: false,
    pendingFile: null,
    pendingPreviewUrl: null,
    emojiOpen: false,
    newChat: null,
    profileDraft: null,
    profilePreviewUrl: null,
    modal: null,
    lastStatusError: '',
    signingOut: false,
    nicknamePrompted: false,
    nicknameRetryTimer: null,
    dropDepth: 0,
    lightbox: null,
    avatarCrop: null,
    stickerPacks: [],
    activeStickerPack: null,
    stickerOpen: false,
    stickerBusy: false,
    recording: null,
    mediaBusy: false,
    admin: null,
    announcement: '',
    unsubAnnouncement: null,
    roles: [],
    userRoles: {},
    unsubRoles: null,
    unsubUserRoles: null,
    reports: [],
    reportsReady: false,
    reportsError: '',
    unsubReports: null,
    myPunishment: null,
    myPunishmentReady: false,
    unsubMyPunishment: null,
    punishments: {},
    punishmentsReady: false,
    punishmentsError: '',
    unsubPunishments: null,
    punishmentTimer: null,
    savedItems: [],
    savedReady: false,
    savedError: '',
    unsubSaved: null,
    savedNoteDraft: '',
    savedBusy: false,
    savedClearing: false,
    pendingJump: null,
    subModal: null,
    reportDraft: null,
    startingDirect: false,
    notifyPrefs: { browser: true, sound: true },
    notifyAskBusy: false,
    swRegistration: null,
    audioCtx: null,
    lastSeenMsg: {},
    lastPinnedId: '',
    msgMenu: null,
    replyTo: null,
    editing: null,
    mentionState: null,
    groupInfo: null,
    avatarTarget: 'profile',
    avatarTargetChatId: null,
    pendingChatHash: '',
    chatBaselineReady: false,
    longPress: null,
    suppressClick: false,
    reactionBusy: false,
    groupInfoSeq: 0
  };

  var dom = {};
  var bootGuard = null;

  /* ============================================================
     Утилиты
     ============================================================ */
  function $(id) { return document.getElementById(id); }

  function cacheDom() {
    [
      'boot-screen', 'app-frame', 'sidebar', 'me-chip', 'chat-count', 'chat-filter', 'filter-clear',
      'chat-list', 'demo-bar', 'demo-user-select', 'sync-status', 'chat-pane', 'offline-banner',
      'chat-empty', 'conversation', 'chat-person', 'chat-person-avatar', 'chat-person-name',
      'chat-person-status', 'messages-wrap', 'messages', 'scroll-down', 'scroll-badge',
      'composer-wrap', 'composer', 'message-input', 'char-count', 'send-btn', 'attachment-preview',
      'emoji-picker', 'emoji-grid', 'drop-overlay', 'auth-screen', 'auth-main', 'auth-setup',
      'auth-error-state', 'auth-error-state-text', 'auth-title', 'auth-lead', 'auth-form',
      'auth-name-field', 'auth-name', 'auth-nickname-field', 'auth-nickname', 'auth-email',
      'auth-password', 'auth-error', 'auth-notice',
      'auth-submit', 'auth-forgot', 'modal-root', 'toasts', 'file-input', 'avatar-input',
      'sticker-picker', 'sticker-packs', 'sticker-grid', 'recording-bar', 'mic-btn',
      'video-rec', 'video-rec-preview', 'video-rec-time', 'crop-root', 'admin-link',
      'announce-banner', 'announce-text', 'pinned-banner', 'composer-banner',
      'mention-pop', 'msg-menu-root', 'notif-btn', 'notif-dot', 'group-avatar-input', 'saved-count',
      'punish-banner', 'punish-lock'
    ].forEach(function (id) {
      dom[id.replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); })] = $(id);
    });
  }

  function toast(message, type, options) {
    if (!dom.toasts) return;
    var kind = type || 'info';
    var opts = options || {};
    var iconName = kind === 'error' ? 'info' : (kind === 'success' ? 'check' : 'sparkles');
    var el = document.createElement('div');
    el.className = 'toast ' + kind + (opts.chatId ? ' is-clickable' : '');
    if (opts.chatId) {
      el.setAttribute('data-action', 'open-chat');
      el.setAttribute('data-id', opts.chatId);
      el.setAttribute('role', 'button');
      el.setAttribute('tabindex', '0');
    }
    el.innerHTML = UI.icon(iconName, 16) + '<span>' + esc(message) + '</span>';
    dom.toasts.appendChild(el);
    while (dom.toasts.children.length > 4) dom.toasts.removeChild(dom.toasts.firstChild);
    setTimeout(function () {
      el.classList.add('is-out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, kind === 'error' ? 5200 : (opts.chatId ? 5600 : 3600));
  }

  function setSync(text, mode) {
    if (!dom.syncStatus) return;
    dom.syncStatus.className = 'sync-status' + (mode ? ' ' + mode : '');
    var textEl = dom.syncStatus.querySelector('.sync-text');
    if (textEl) textEl.textContent = text;
  }

  function updateNetworkUI() {
    var online = navigator.onLine !== false;
    if (dom.offlineBanner) dom.offlineBanner.hidden = online;
    if (online) {
      setSync('Синхронизировано', '');
    } else {
      setSync('Нет сети', 'offline');
    }
  }

  function applyTheme() {
    var theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0c0e14' : '#5b5bd6');
    });
  }

  function toggleTheme() {
    var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch (error) {}
    applyTheme();
  }

  /* ============================================================
     Уведомления и звук
     ============================================================ */
  function loadNotifyPrefs() {
    var prefs = { browser: true, sound: true };
    try {
      var raw = localStorage.getItem(NOTIFY_PREFS_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        if (saved && typeof saved === 'object') {
          if (typeof saved.browser === 'boolean') prefs.browser = saved.browser;
          if (typeof saved.sound === 'boolean') prefs.sound = saved.sound;
        }
      }
    } catch (error) {}
    state.notifyPrefs = prefs;
  }

  function saveNotifyPrefs() {
    try { localStorage.setItem(NOTIFY_PREFS_KEY, JSON.stringify(state.notifyPrefs)); } catch (error) {}
  }

  function notificationPermission() {
    if (typeof window.Notification === 'undefined') return 'unsupported';
    try {
      var value = window.Notification.permission;
      return value === 'granted' || value === 'denied' ? value : 'default';
    } catch (error) {
      return 'unsupported';
    }
  }

  function updateNotifyUI() {
    if (!dom.notifBtn) return;
    var prefs = state.notifyPrefs || { browser: true, sound: true };
    var perm = notificationPermission();
    var active = !!(prefs.browser && perm === 'granted');
    dom.notifBtn.classList.toggle('is-on', active);
    dom.notifBtn.classList.toggle('is-off', !prefs.browser || perm === 'unsupported' || perm === 'denied');
    if (dom.notifDot) dom.notifDot.hidden = !(prefs.browser && perm === 'default');
    var use = document.getElementById('notif-icon');
    if (use) use.setAttribute('href', prefs.browser && perm !== 'unsupported' ? '#i-bell' : '#i-bell-off');
    var labels = {
      granted: 'Уведомления разрешены',
      denied: 'Уведомления заблокированы в браузере',
      default: 'Уведомления: нужно разрешение',
      unsupported: 'Системные уведомления не поддерживаются'
    };
    dom.notifBtn.title = 'Уведомления · ' + (labels[perm] || labels.default) + (prefs.sound ? ' · звук вкл' : ' · звук выкл');
  }

  function notifyStatusHTML() {
    var perm = notificationPermission();
    var prefs = state.notifyPrefs || { browser: true, sound: true };
    if (perm === 'granted') {
      return '<div class="notify-status ok">' + UI.icon('bell', 17) + '<div><strong>Системные уведомления разрешены</strong>' +
        '<span>Браузер будет показывать их, пока Илюстограм открыт — даже если вкладка в фоне.</span></div></div>';
    }
    if (perm === 'denied') {
      return '<div class="notify-status warn">' + UI.icon('bell-off', 17) + '<div><strong>Уведомления заблокированы в браузере</strong>' +
        '<span>Откройте настройки сайта (значок слева от адреса) и разрешите уведомления, затем обновите страницу. Внутри сайта счётчики и звук продолжат работать.</span></div></div>';
    }
    if (perm === 'unsupported') {
      return '<div class="notify-status warn">' + UI.icon('bell-off', 17) + '<div><strong>Браузер не поддерживает системные уведомления</strong>' +
        '<span>Внутри сайта счётчики непрочитанных, заголовок вкладки и звук всё равно работают.</span></div></div>';
    }
    return '<div class="notify-status">' + UI.icon('bell', 17) + '<div><strong>Разрешите уведомления браузера</strong>' +
      '<span>Браузер спросит один раз. После разрешения вы увидите системные уведомления, даже когда вкладка свёрнута.</span></div>' +
      '<button class="btn btn-primary btn-sm" type="button" data-action="notify-request"' + (state.notifyAskBusy ? ' disabled' : '') + '>' +
      (state.notifyAskBusy ? 'Спрашиваем…' : 'Разрешить') + '</button></div>';
  }

  function notifySettingsBodyHTML() {
    var prefs = state.notifyPrefs || { browser: true, sound: true };
    var perm = notificationPermission();
    var browserDisabled = perm === 'unsupported';
    return notifyStatusHTML() +
      '<div class="notify-options">' +
        '<label class="notify-option">' +
          '<span class="notify-option-ic">' + UI.icon('bell', 18) + '</span>' +
          '<span class="notify-option-text"><strong>Уведомления в браузере</strong>' +
            '<span>Всплывающие уведомления о новых сообщениях и упоминаниях, когда сайт открыт.</span></span>' +
          '<input type="checkbox" id="notify-browser"' + (prefs.browser ? ' checked' : '') + (browserDisabled ? ' disabled' : '') + '>' +
        '</label>' +
        '<label class="notify-option">' +
          '<span class="notify-option-ic">' + UI.icon(prefs.sound ? 'volume' : 'volume-off', 18) + '</span>' +
          '<span class="notify-option-text"><strong>Звук новых сообщений</strong>' +
            '<span>Короткий мягкий сигнал при входящем сообщении. Можно выключить в любой момент.</span></span>' +
          '<input type="checkbox" id="notify-sound"' + (prefs.sound ? ' checked' : '') + '>' +
        '</label>' +
      '</div>' +
      '<div class="notify-actions">' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="notify-test">' + UI.icon('volume', 15) + ' Проверить звук</button>' +
        '<span class="notify-note">' + (cloud && cloud.demo
          ? 'Демо-режим: уведомления работают для демо-чатов в этом браузере.'
          : 'Уведомления работают, пока сайт открыт в браузере. Если браузер закрыть, они не придут.') + '</span>' +
      '</div>';
  }

  function renderNotifySettingsBody() {
    var body = $('notify-settings-body');
    if (!body) return;
    body.innerHTML = notifySettingsBodyHTML();
    updateNotifyUI();
  }

  function openNotifySettings() {
    closeEmoji();
    closeSticker();
    closeMsgMenu();
    var html = '<div class="modal narrow notify-modal">' +
      '<header class="modal-head"><div><div class="modal-title">Уведомления</div>' +
      '<div class="modal-sub">Пока Илюстограм открыт в браузере — вкладка может быть в фоне</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body" id="notify-settings-body">' + notifySettingsBodyHTML() + '</div>' +
      '<footer class="modal-foot"><span class="modal-note">Непрочитанные видны в списке чатов и в заголовке вкладки.</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
      '</div>';
    openModal(html);
    updateNotifyUI();
  }

  function requestNotifyPermission() {
    if (state.notifyAskBusy) return;
    var perm = notificationPermission();
    if (perm === 'unsupported') {
      toast('Этот браузер не поддерживает системные уведомления.', 'info');
      return;
    }
    if (perm === 'denied') {
      toast('Уведомления заблокированы в настройках браузера для этого сайта.', 'info');
      return;
    }
    if (perm === 'granted') {
      state.notifyPrefs.browser = true;
      saveNotifyPrefs();
      renderNotifySettingsBody();
      return;
    }
    state.notifyAskBusy = true;
    renderNotifySettingsBody();
    var settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      state.notifyAskBusy = false;
      try { localStorage.setItem(NOTIFY_ASKED_KEY, '1'); } catch (error) {}
      if (result === 'granted') {
        state.notifyPrefs.browser = true;
        saveNotifyPrefs();
        toast('Уведомления браузера включены', 'success');
      } else if (result === 'denied') {
        toast('Браузер запретил уведомления. Разрешите их в настройках сайта.', 'info');
      }
      renderNotifySettingsBody();
    }
    try {
      var request = window.Notification.requestPermission(finish);
      if (request && typeof request.then === 'function') {
        request.then(finish).catch(function () { finish(notificationPermission()); });
      }
    } catch (error) {
      finish(notificationPermission());
    }
  }

  function ensureAudioContext() {
    if (state.audioCtx) return state.audioCtx;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      state.audioCtx = new Ctx();
    } catch (error) {
      state.audioCtx = null;
    }
    return state.audioCtx;
  }

  function primeAudio() {
    var ctx = ensureAudioContext();
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try { ctx.resume().catch(function () {}); } catch (error) {}
    }
  }

  function playNotifySound() {
    if (!state.notifyPrefs || !state.notifyPrefs.sound) return;
    var ctx = ensureAudioContext();
    if (!ctx) return;
    function tones() {
      try {
        var now = ctx.currentTime + 0.02;
        [660, 880].forEach(function (freq, index) {
          var osc = ctx.createOscillator();
          var gain = ctx.createGain();
          var start = now + index * 0.12;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(0.13, start + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + 0.22);
        });
      } catch (error) {}
    }
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        ctx.resume().then(tones).catch(function () {});
        return;
      } catch (error) {}
    }
    tones();
  }

  function testNotifySound() {
    if (!state.notifyPrefs || !state.notifyPrefs.sound) {
      toast('Сначала включите звук новых сообщений.', 'info');
      return;
    }
    playNotifySound();
  }

  function previewByType(type, rawText) {
    var text = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 180);
    var kind = type || '';
    if (kind === 'image') return 'Фото';
    if (kind === 'file') return 'Файл';
    if (kind === 'voice') return 'Голосовое сообщение';
    if (kind === 'video') return 'Видеосообщение';
    if (kind === 'sticker') return 'Стикер';
    return 'Сообщение';
  }

  function messageKey(chat) {
    var lm = chat && chat.lastMessage;
    if (!lm) return '';
    var stamp = UI.toDate(chat.lastMessageAt || lm.createdAt);
    return String(lm.messageId || '') + '|' + (stamp ? stamp.getTime() : '') + '|' + String(lm.senderId || '');
  }

  function notifyNewMessage(chat, message, options) {
    if (!chat || !message || !state.user) return;
    var meUid = state.user.uid;
    if (message.senderId === meUid) return;
    var opts = options || {};
    var group = chat.type === 'group';
    var sender = state.users[message.senderId] || {};
    var senderName = message.senderName || sender.name || 'Участник';
    var chatTitle = group ? (chat.title || 'Группа') : senderName;
    var mention = group && Array.isArray(message.mentions) && message.mentions.indexOf(meUid) !== -1;
    var type = message.type || (message.attachment && message.attachment.kind) || '';
    var brief = previewByType(type, message.text);
    var toastText = mention
      ? 'Вас упомянули в «' + chatTitle + '»: ' + senderName + ' — ' + brief
      : (group ? chatTitle + ' · ' + senderName + ': ' + brief : senderName + ': ' + brief);
    toast(toastText.slice(0, 220), 'info', { chatId: chat.id });
    if (opts.sound) playNotifySound();

    if (!state.notifyPrefs || !state.notifyPrefs.browser) return;
    if (notificationPermission() !== 'granted') return;
    try {
      var title = mention ? 'Упоминание · ' + chatTitle : chatTitle;
      var body = (group || mention ? senderName + ': ' : '') + brief;
      var notice = new window.Notification(title, {
        body: body,
        tag: 'ilyustogram-chat-' + chat.id
      });
      notice.onclick = function () {
        try { window.focus(); } catch (error) {}
        openChat(chat.id);
        try { notice.close(); } catch (error) {}
      };
    } catch (error) {}
  }

  function detectNewMessages(chats) {
    if (!Array.isArray(chats)) return;
    if (!state.chatBaselineReady) {
      state.chatBaselineReady = true;
      state.lastSeenMsg = {};
      chats.forEach(function (chat) {
        var key = messageKey(chat);
        if (key) state.lastSeenMsg[chat.id] = key;
      });
      return;
    }
    var incoming = [];
    chats.forEach(function (chat) {
      var key = messageKey(chat);
      var previous = state.lastSeenMsg[chat.id];
      if (key) state.lastSeenMsg[chat.id] = key;
      if (!key || key === previous) return;
      var last = chat.lastMessage;
      if (!last || !state.user || last.senderId === state.user.uid) return;
      if (chat.id === state.activeChatId && document.visibilityState === 'visible') return;
      incoming.push(chat);
    });
    incoming.forEach(function (chat, index) {
      notifyNewMessage(chat, chat.lastMessage, { sound: index === 0 });
    });
  }

  function updateUnreadTitle() {
    var total = 0;
    if (state.user && Array.isArray(state.chats)) {
      state.chats.forEach(function (chat) { total += UI.unreadCount(chat, state.user.uid); });
    }
    document.title = total > 0 ? '(' + (total > 999 ? '999+' : total) + ') ' + BASE_TITLE : BASE_TITLE;
  }

  function clearBootGuard() {
    if (bootGuard) {
      clearTimeout(bootGuard);
      bootGuard = null;
    }
  }

  function showBoot() {
    if (!dom.bootScreen) return;
    dom.bootScreen.hidden = false;
    dom.bootScreen.classList.remove('is-hidden');
  }

  function hideBoot() {
    if (!dom.bootScreen) return;
    dom.bootScreen.classList.add('is-hidden');
    setTimeout(function () {
      if (dom.bootScreen && dom.bootScreen.classList.contains('is-hidden')) dom.bootScreen.hidden = true;
    }, 280);
  }

  function showAuth() {
    clearBootGuard();
    if (dom.appFrame) dom.appFrame.hidden = true;
    if (dom.authScreen) dom.authScreen.hidden = false;
    hideBoot();
    if (!cloud || !cloud.configured) {
      showSetup();
      return;
    }
    if (dom.authMain) dom.authMain.hidden = false;
    if (dom.authSetup) dom.authSetup.hidden = true;
    if (dom.authErrorState) dom.authErrorState.hidden = true;
    setAuthMode(state.authMode);
  }

  function showSetup() {
    if (dom.authMain) dom.authMain.hidden = true;
    if (dom.authSetup) dom.authSetup.hidden = false;
    if (dom.authErrorState) dom.authErrorState.hidden = true;
    document.querySelectorAll('[data-action="start-demo"]').forEach(function (el) {
      el.hidden = !demoAllowed;
    });
  }

  function showAuthError(error) {
    clearBootGuard();
    if (dom.appFrame) dom.appFrame.hidden = true;
    if (dom.authScreen) dom.authScreen.hidden = false;
    if (dom.authMain) dom.authMain.hidden = true;
    if (dom.authSetup) dom.authSetup.hidden = true;
    if (dom.authErrorState) dom.authErrorState.hidden = false;
    if (dom.authErrorStateText) {
      dom.authErrorStateText.textContent = cloud && cloud.errorText ? cloud.errorText(error) : 'Не удалось запустить приложение.';
    }
    hideBoot();
  }

  function showApp() {
    clearBootGuard();
    if (dom.authScreen) dom.authScreen.hidden = true;
    if (dom.appFrame) dom.appFrame.hidden = false;
    hideBoot();
  }

  function setAuthMode(mode) {
    state.authMode = mode === 'register' ? 'register' : 'login';
    var register = state.authMode === 'register';
    document.querySelectorAll('[data-action="auth-tab"]').forEach(function (tab) {
      var active = tab.getAttribute('data-tab') === state.authMode;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (dom.authNameField) dom.authNameField.hidden = !register;
    if (dom.authName) dom.authName.required = register;
    if (dom.authNicknameField) dom.authNicknameField.hidden = !register;
    if (dom.authNickname) dom.authNickname.required = register;
    if (dom.authTitle) dom.authTitle.textContent = register ? 'Создайте аккаунт' : 'С возвращением';
    if (dom.authLead) dom.authLead.textContent = register
      ? 'Имя, никнейм, email и пароль — и можно общаться.'
      : 'Войдите, чтобы продолжить общение.';
    if (dom.authSubmit) dom.authSubmit.textContent = register ? 'Зарегистрироваться' : 'Войти';
    if (dom.authPassword) dom.authPassword.autocomplete = register ? 'new-password' : 'current-password';
    hideAuthMessages();
  }

  function hideAuthMessages() {
    if (dom.authError) { dom.authError.hidden = true; dom.authError.textContent = ''; }
    if (dom.authNotice) { dom.authNotice.hidden = true; dom.authNotice.textContent = ''; }
  }

  function showAuthMessage(text, kind) {
    var el = kind === 'error' ? dom.authError : dom.authNotice;
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
  }

  function setAuthLoading(loading, label) {
    if (!dom.authSubmit) return;
    if (loading) {
      dom.authSubmit.dataset.label = dom.authSubmit.textContent;
      dom.authSubmit.textContent = label || 'Подождите…';
      dom.authSubmit.disabled = true;
    } else {
      dom.authSubmit.disabled = false;
      dom.authSubmit.textContent = dom.authSubmit.dataset.label || (state.authMode === 'register' ? 'Зарегистрироваться' : 'Войти');
    }
  }

  /* ============================================================
     Сессия
     ============================================================ */
  function handleAuth(user) {
    if (!user) {
      if (state.user) stopSession();
      state.user = null;
      state.profile = null;
      state.nicknamePrompted = false;
      showAuth();
      return;
    }

    if (state.user && state.user.uid === user.uid && dom.appFrame && !dom.appFrame.hidden) {
      state.user = user;
      return;
    }

    if (state.user && state.user.uid !== user.uid) {
      stopSession();
      state.nicknamePrompted = false;
    }

    state.user = user;
    state.profile = cloud.getProfile() || {
      uid: user.uid,
      name: user.displayName || (user.email ? user.email.split('@')[0] : 'Участник'),
      nickname: '',
      email: user.email || '',
      photoURL: user.photoURL || '',
      about: '',
      color: cloud.colorFor ? cloud.colorFor(user.uid) : '#5b5bd6',
      online: true,
      lastSeen: null
    };
    state.users[user.uid] = state.profile;
    state.authMode = 'login';
    showApp();
    renderMe();
    updateDemoBar();
    startSession();
  }

  function startSession() {
    stopSession(true);
    state.usersReady = false;
    state.chatsReady = false;
    state.chatBaselineReady = false;
    state.lastSeenMsg = {};
    state.lastPinnedId = '';
    state.reports = [];
    state.reportsReady = false;
    state.reportsError = '';
    state.myPunishment = null;
    state.myPunishmentReady = false;
    state.punishments = {};
    state.punishmentsReady = false;
    state.punishmentsError = '';
    if (state.punishmentTimer) { clearTimeout(state.punishmentTimer); state.punishmentTimer = null; }
    applyPunishmentState();
    state.savedItems = [];
    state.savedReady = false;
    state.savedError = '';
    state.pendingJump = null;
    var token = ++state.sessionToken;

    cloud.watchUsers(function (users) {
      if (token !== state.sessionToken) return;
      var map = {};
      users.forEach(function (user) { if (user && user.id) map[user.id] = user; });
      state.users = map;
      if (state.user && map[state.user.uid]) state.profile = map[state.user.uid];
      state.usersReady = true;
      renderMe();
      renderChatList();
      renderHeader();
      if (state.newChat) refreshNewChatList();
      maybePromptNickname();
    }, function (error) {
      if (token !== state.sessionToken) return;
      toast(cloud.errorText(error), 'error');
    }).then(function (unsub) {
      if (token !== state.sessionToken) { if (typeof unsub === 'function') unsub(); return; }
      state.unsubUsers = unsub;
    }).catch(function (error) {
      if (token !== state.sessionToken) return;
      toast(cloud.errorText(error), 'error');
    });

    watchRolesAndAssignments(token);
    watchMyPunishment();

    cloud.watchChats(state.user.uid, function (chats) {
      if (token !== state.sessionToken) return;
      state.chats = chats;
      state.chatsReady = true;
      detectNewMessages(chats);
      var active = state.activeChatId ? chats.filter(function (chat) { return chat.id === state.activeChatId; })[0] : null;
      if (state.activeChatId && !active) {
        closeChat();
      } else if (active) {
        state.activeChat = active;
        var signature = readsSignature(active);
        var pinnedId = active.pinned && active.pinned.messageId ? active.pinned.messageId : '';
        var pinChanged = pinnedId !== state.lastPinnedId;
        state.lastPinnedId = pinnedId;
        if (signature !== state.lastReadsSignature || pinChanged) {
          state.lastReadsSignature = signature;
          if (state.messages.length) renderMessages({ preserveScroll: true });
        }
        renderHeader();
        markActiveRead();
      }
      renderChatList();
      if (state.groupInfo) syncGroupInfoFromChats();
    }, function (error) {
      if (token !== state.sessionToken) return;
      toast(cloud.errorText(error), 'error');
    }).then(function (unsub) {
      if (token !== state.sessionToken) { if (typeof unsub === 'function') unsub(); return; }
      state.unsubChats = unsub;
    }).catch(function (error) {
      if (token !== state.sessionToken) return;
      toast(cloud.errorText(error), 'error');
    });

    startPresence();
    updateAdminVisibility();
    if (isAdminNow()) watchReportsForAdmin();
    watchPunishmentsForAdmin();
    updateNotifyUI();
    loadStickerPacks();
    watchAnnouncement();
    subscribeSaved(token);
    state.refreshTimer = setInterval(function () {
      if (state.activeChat) renderHeader();
      if (state.chats.some(function (chat) { return UI.typingUsers(chat, state.users, state.user.uid).length; })) {
        renderChatList();
      }
    }, 30000);

    renderChatList();
    updateNetworkUI();
  }

  function stopSession(keepAuth) {
    state.sessionToken += 1;
    stopTyping();
    if (state.unsubUsers) { try { state.unsubUsers(); } catch (error) {} state.unsubUsers = null; }
    if (state.unsubRoles) { try { state.unsubRoles(); } catch (error) {} state.unsubRoles = null; }
    if (state.unsubUserRoles) { try { state.unsubUserRoles(); } catch (error) {} state.unsubUserRoles = null; }
    if (state.unsubReports) { try { state.unsubReports(); } catch (error) {} state.unsubReports = null; }
    if (state.unsubMyPunishment) { try { state.unsubMyPunishment(); } catch (error) {} state.unsubMyPunishment = null; }
    if (state.unsubPunishments) { try { state.unsubPunishments(); } catch (error) {} state.unsubPunishments = null; }
    if (state.punishmentTimer) { clearTimeout(state.punishmentTimer); state.punishmentTimer = null; }
    if (state.unsubSaved) { try { state.unsubSaved(); } catch (error) {} state.unsubSaved = null; }
    if (state.unsubChats) { try { state.unsubChats(); } catch (error) {} state.unsubChats = null; }
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (error) {} state.unsubMessages = null; }
    if (state.heartbeatTimer) { clearInterval(state.heartbeatTimer); state.heartbeatTimer = null; }
    if (state.refreshTimer) { clearInterval(state.refreshTimer); state.refreshTimer = null; }
    if (state.readTimer) { clearTimeout(state.readTimer); state.readTimer = null; }
    state.nicknamePrompted = false;
    if (state.nicknameRetryTimer) { clearTimeout(state.nicknameRetryTimer); state.nicknameRetryTimer = null; }
    if (!keepAuth && state.user) {
      cloud.setPresence(false).catch(function () {});
    }
    if (state.longPress && state.longPress.timer) { clearTimeout(state.longPress.timer); state.longPress = null; }
    state.suppressClick = false;
    closeMsgMenu();
    resetComposerModes(false);
    state.chatBaselineReady = false;
    state.lastSeenMsg = {};
    state.lastPinnedId = '';
    state.groupInfo = null;
    document.title = BASE_TITLE;
    state.startingDirect = false;
    state.activeChatId = null;
    state.activeChat = null;
    state.messages = [];
    resetComposerModes(true);
    renderPinnedBanner();
    state.chats = [];
    state.users = {};
    state.usersReady = false;
    state.chatsReady = false;
    state.lastReadsSignature = '';
    state.lastReadSentAt = 0;
    state.firstMessagesLoaded = false;
    state.stickToBottom = true;
    if (dom.appFrame) dom.appFrame.classList.remove('chat-open');
    document.body.classList.remove('chat-open');
    if (dom.conversation) dom.conversation.hidden = true;
    if (dom.chatEmpty) dom.chatEmpty.hidden = false;
    if (dom.chatList) dom.chatList.innerHTML = '';
    if (dom.messages) dom.messages.innerHTML = '';
    if (dom.chatPersonName) dom.chatPersonName.textContent = '';
    if (dom.chatPersonStatus) dom.chatPersonStatus.textContent = '';
    if (dom.chatPersonAvatar) dom.chatPersonAvatar.innerHTML = '';
    closeEmoji();
    closeSticker();
    cancelRecording(true, true);
    clearAttachment();
    closeAvatarCrop();
    closeLightbox();
    closeSubModal();
    state.reportDraft = null;
    if (state.unsubAnnouncement) { try { state.unsubAnnouncement(); } catch (error) {} state.unsubAnnouncement = null; }
    state.announcement = '';
    applyAnnouncement('');
    state.roles = [];
    state.userRoles = {};
    state.reports = [];
    state.reportsReady = false;
    state.reportsError = '';
    state.myPunishment = null;
    state.myPunishmentReady = false;
    state.punishments = {};
    state.punishmentsReady = false;
    state.punishmentsError = '';
    applyPunishmentState();
    state.savedItems = [];
    state.savedReady = false;
    state.savedError = '';
    state.savedNoteDraft = '';
    state.savedBusy = false;
    state.savedClearing = false;
    state.pendingJump = null;
    updateSavedCount();
    UI.setRoleData([], {});
    updateAdminVisibility();
  }

  function startPresence() {
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
    cloud.setPresence(true).catch(function () {});
    state.heartbeatTimer = setInterval(function () {
      if (document.visibilityState === 'visible') cloud.setPresence(true).catch(function () {});
    }, PRESENCE_HEARTBEAT);
  }

  function performSignOut() {
    if (state.signingOut) return;
    if (cloud.demo) {
      exitDemo();
      return;
    }
    state.signingOut = true;
    stopTyping();
    cloud.signOut().then(function () {
      state.signingOut = false;
    }).catch(function (error) {
      state.signingOut = false;
      toast(cloud.errorText(error), 'error');
    });
  }

  function exitDemo() {
    try { sessionStorage.removeItem(DEMO_KEY); } catch (error) {}
    var path = window.location.pathname;
    window.location.href = path;
  }

  /* ============================================================
     Пользователи и чаты
     ============================================================ */
  function renderMe() {
    updateAdminVisibility();
    if (!dom.meChip || !state.profile) return;
    dom.meChip.innerHTML = UI.avatarWrap(state.profile, { size: 'md', online: true, zoom: false });
    dom.meChip.title = state.profile.name || 'Мой профиль';
    dom.meChip.setAttribute('aria-label', 'Мой профиль: ' + (state.profile.name || ''));
  }

  function isAdminNow() {
    return !!(state.user && cloud && typeof cloud.isAdmin === 'function' && cloud.isAdmin(state.user.uid));
  }

  function updateAdminVisibility() {
    var admin = isAdminNow();
    if (dom.adminLink) dom.adminLink.hidden = !admin;
  }

  /* ============================================================
     Объявление для всех пользователей
     ============================================================ */
  function announceStorageKey() { return 'ilyustogram:announce-dismissed'; }

  function readDismissedAnnouncement() {
    try { return localStorage.getItem(announceStorageKey()) || ''; } catch (error) { return ''; }
  }

  function applyAnnouncement(text) {
    var clean = String(text || '').trim().slice(0, 240);
    state.announcement = clean;
    if (!dom.announceBanner || !dom.announceText) return;
    if (!clean) {
      dom.announceBanner.hidden = true;
      dom.announceText.textContent = '';
      return;
    }
    dom.announceText.textContent = clean;
    dom.announceBanner.hidden = readDismissedAnnouncement() === clean;
  }

  function dismissAnnouncement() {
    if (!state.announcement) return;
    try { localStorage.setItem(announceStorageKey(), state.announcement); } catch (error) {}
    if (dom.announceBanner) dom.announceBanner.hidden = true;
  }

  function watchAnnouncement() {
    if (!cloud || typeof cloud.watchAnnouncement !== 'function') return;
    var token = state.sessionToken;
    Promise.resolve(cloud.watchAnnouncement(function (text) {
      if (token !== state.sessionToken) return;
      applyAnnouncement(text);
    }, function () {})).then(function (unsub) {
      if (typeof unsub !== 'function') return;
      if (token !== state.sessionToken) {
        try { unsub(); } catch (error) {}
        return;
      }
      state.unsubAnnouncement = unsub;
    }).catch(function () {});
  }

  /* ============================================================
     Роли пользователей и жалобы
     ============================================================ */
  function safeRoleColor(color) {
    return /^#[0-9a-f]{6}$/i.test(String(color || '')) ? String(color).toLowerCase() : '#5b5bd6';
  }

  function applyRoleData() {
    UI.setRoleData(state.roles, state.userRoles);
  }

  // Перерисовывает всё, где показываются бейджи ролей, не сбрасывая
  // открытые формы и введённый текст.
  function refreshRolesUI() {
    if (!state.user) return;
    if (state.chatsReady || state.chats.length) renderChatList();
    if (state.activeChat) {
      renderHeader();
      if (state.messages.length) renderMessages({ preserveScroll: true });
    }
    var profileBadges = $('profile-role-badges');
    if (profileBadges && state.profile) {
      profileBadges.innerHTML = UI.roleBadgesHTML(state.profile.uid || state.user.uid);
    }
    var peerBadges = $('chat-info-role-badges');
    if (peerBadges && state.modal && state.modal.kind === 'chat-info') {
      var infoChat = chatById(state.modal.chatId);
      var infoPeer = infoChat ? UI.peerOf(infoChat, state.users, state.user.uid) : null;
      peerBadges.innerHTML = infoPeer ? UI.roleBadgesHTML(infoPeer.uid) : '';
    }
    if (state.newChat) refreshNewChatList();
    if (state.groupInfo) refreshGroupInfoModal();
    if (state.admin) refreshAdminForRoleData();
  }

  function watchRolesAndAssignments(token) {
    if (typeof cloud.watchRoles === 'function') {
      Promise.resolve(cloud.watchRoles(function (roles) {
        if (token !== state.sessionToken) return;
        state.roles = Array.isArray(roles) ? roles.slice() : [];
        applyRoleData();
        refreshRolesUI();
      }, function () {})).then(function (unsub) {
        if (typeof unsub !== 'function') return;
        if (token !== state.sessionToken) { try { unsub(); } catch (error) {} return; }
        state.unsubRoles = unsub;
      }).catch(function () {});
    }
    if (typeof cloud.watchUserRoles === 'function') {
      Promise.resolve(cloud.watchUserRoles(function (list) {
        if (token !== state.sessionToken) return;
        var map = {};
        (Array.isArray(list) ? list : []).forEach(function (entry) {
          if (!entry || !entry.id) return;
          map[entry.id] = Array.isArray(entry.roleIds) ? entry.roleIds.slice() : [];
        });
        state.userRoles = map;
        applyRoleData();
        refreshRolesUI();
      }, function () {})).then(function (unsub) {
        if (typeof unsub !== 'function') return;
        if (token !== state.sessionToken) { try { unsub(); } catch (error) {} return; }
        state.unsubUserRoles = unsub;
      }).catch(function () {});
    }
  }

  function watchReportsForAdmin() {
    if (!isAdminNow() || state.unsubReports || typeof cloud.watchReports !== 'function') return;
    var token = state.sessionToken;
    function onReports(reports) {
      if (token !== state.sessionToken) return;
      state.reports = Array.isArray(reports) ? reports.slice() : [];
      state.reportsReady = true;
      state.reportsError = '';
      if (state.admin) {
        updateAdminTabs();
        if (state.admin.tab === 'reports' || state.admin.tab === 'stats') renderAdminBody();
      }
    }
    function onReportsError(error) {
      if (token !== state.sessionToken) return;
      state.reportsReady = true;
      state.reportsError = cloud.errorText(error);
      if (state.admin) {
        updateAdminTabs();
        if (state.admin.tab === 'reports' || state.admin.tab === 'stats') renderAdminBody();
      }
    }
    Promise.resolve(cloud.watchReports(onReports, onReportsError)).then(function (unsub) {
      if (typeof unsub !== 'function') return;
      if (token !== state.sessionToken) { try { unsub(); } catch (error) {} return; }
      state.unsubReports = unsub;
    }).catch(function (error) {
      onReportsError(error);
    });
  }

  /* ============================================================
     Наказания: предупреждения, мут и бан
     ============================================================ */
  function punishmentTime(value) {
    if (value == null || value === '') return 0;
    if (typeof value === 'number') return isFinite(value) ? value : 0;
    if (value instanceof Date) return isNaN(value.getTime()) ? 0 : value.getTime();
    if (typeof value.toMillis === 'function') {
      try {
        var millis = Number(value.toMillis());
        return isFinite(millis) ? millis : 0;
      } catch (error) {}
    }
    if (typeof value.toDate === 'function') {
      try {
        var fromFn = value.toDate();
        return fromFn && !isNaN(fromFn.getTime()) ? fromFn.getTime() : 0;
      } catch (error) {}
    }
    if (typeof value.seconds === 'number') {
      return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1000000);
    }
    return 0;
  }

  // Состояние наказания на момент now (мс). Предупреждение активно до снятия,
  // мут и бан действуют до истечения срока (или бессрочно при permanent).
  function punishmentStatus(punishment, now) {
    var empty = { exists: false, active: false, restriction: '', expired: false, permanent: false, type: '', expiresAt: 0, issuedAt: 0 };
    if (!punishment || typeof punishment !== 'object' || !PUNISHMENT_TYPE_LABELS[punishment.type]) return empty;
    var type = punishment.type;
    var issuedAt = punishmentTime(punishment.issuedAt);
    if (type === 'warning') {
      return { exists: true, active: true, restriction: '', expired: false, permanent: false, type: type, expiresAt: 0, issuedAt: issuedAt };
    }
    if (punishment.permanent === true) {
      return { exists: true, active: true, restriction: type, expired: false, permanent: true, type: type, expiresAt: 0, issuedAt: issuedAt };
    }
    var expiresAt = punishmentTime(punishment.expiresAt);
    var current = typeof now === 'number' ? now : Date.now();
    var active = expiresAt > current;
    return {
      exists: true,
      active: active,
      restriction: active ? type : '',
      expired: !active,
      permanent: false,
      type: type,
      expiresAt: expiresAt,
      issuedAt: issuedAt
    };
  }

  function myPunishmentStatus(now) {
    return punishmentStatus(state.myPunishment, now);
  }

  function myRestriction(now) {
    return myPunishmentStatus(now).restriction;
  }

  // true, если действие заблокировано текущим наказанием (и показан тост).
  function blockIfRestricted(banOnly) {
    var restriction = myRestriction();
    if (!restriction) return false;
    if (banOnly && restriction !== 'ban') return false;
    toast(cloud.errorText({ code: restriction === 'ban' ? 'app/banned' : 'app/muted' }), 'error');
    return true;
  }

  function formatPunishmentLeft(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    if (total <= 0) return '0 сек';
    var days = Math.floor(total / 86400);
    var hours = Math.floor((total % 86400) / 3600);
    var minutes = Math.floor((total % 3600) / 60);
    var seconds = total % 60;
    if (days > 0) return days + ' ' + UI.plural(days, ['день', 'дня', 'дней']) + (hours > 0 ? ' ' + hours + ' ч' : '');
    if (hours > 0) return hours + ' ч ' + (minutes < 10 ? '0' : '') + minutes + ' мин';
    if (minutes > 0) return minutes + ' мин ' + (seconds < 10 ? '0' : '') + seconds + ' сек';
    return seconds + ' сек';
  }

  function punishmentDateTimeLabel(value) {
    var date = UI.toDate(value);
    if (!date) return '';
    return UI.dayLabel(date) + ', ' + UI.formatTime(date);
  }

  function punishmentUntilLabel(punishment) {
    var status = punishmentStatus(punishment, Date.now());
    if (!status.exists) return '';
    if (status.type === 'warning') return 'до снятия администратором';
    if (status.permanent) return 'бессрочно';
    var label = punishmentDateTimeLabel(punishment && punishment.expiresAt);
    return label ? 'до ' + label : '';
  }

  function watchMyPunishment() {
    if (!state.user || !cloud || typeof cloud.watchMyPunishment !== 'function') return;
    var token = state.sessionToken;
    var uid = state.user.uid;
    Promise.resolve(cloud.watchMyPunishment(uid, function (punishment) {
      if (token !== state.sessionToken) return;
      state.myPunishment = punishment && PUNISHMENT_TYPE_LABELS[punishment.type] ? punishment : null;
      state.myPunishmentReady = true;
      applyPunishmentState();
    }, function () {
      if (token !== state.sessionToken) return;
      state.myPunishmentReady = true;
      applyPunishmentState();
    })).then(function (unsub) {
      if (typeof unsub !== 'function') return;
      if (token !== state.sessionToken) { try { unsub(); } catch (error) {} return; }
      state.unsubMyPunishment = unsub;
    }).catch(function () {
      if (token !== state.sessionToken) return;
      state.myPunishmentReady = true;
      applyPunishmentState();
    });
  }

  function watchPunishmentsForAdmin() {
    if (!isAdminNow() || state.unsubPunishments || typeof cloud.watchPunishments !== 'function') return;
    var token = state.sessionToken;
    function onPunishments(list) {
      if (token !== state.sessionToken) return;
      var map = {};
      (Array.isArray(list) ? list : []).forEach(function (item) {
        if (item && item.targetUid) map[item.targetUid] = item;
      });
      state.punishments = map;
      state.punishmentsReady = true;
      state.punishmentsError = '';
      applyPunishmentState();
    }
    function onPunishmentsError(error) {
      if (token !== state.sessionToken) return;
      state.punishmentsReady = true;
      state.punishmentsError = cloud.errorText(error);
      applyPunishmentState();
    }
    Promise.resolve(cloud.watchPunishments(onPunishments, onPunishmentsError)).then(function (unsub) {
      if (typeof unsub !== 'function') return;
      if (token !== state.sessionToken) { try { unsub(); } catch (error) {} return; }
      state.unsubPunishments = unsub;
    }).catch(function (error) {
      onPunishmentsError(error);
    });
  }

  function renderPunishmentBanner() {
    var el = dom.punishBanner;
    if (!el) return;
    var p = state.myPunishment;
    var status = myPunishmentStatus();
    if (!p || !status.active) {
      el.hidden = true;
      el.className = 'punish-banner';
      el.innerHTML = '';
      return;
    }
    var comment = String(p.comment || '').trim().slice(0, PUNISHMENT_COMMENT_MAX);
    var title = status.type === 'warning'
      ? 'Предупреждение от администрации'
      : (status.type === 'mute'
        ? 'Мут: отправка сообщений ограничена'
        : 'Бан: отправка сообщений и создание чатов ограничены');
    var meta = status.type === 'warning'
      ? 'Действует до снятия администратором'
      : (status.permanent
        ? 'Бессрочно'
        : (status.expiresAt > Date.now() ? 'Осталось: ' + formatPunishmentLeft(status.expiresAt - Date.now()) : 'Срок истёк'));
    el.className = 'punish-banner is-' + status.type;
    el.innerHTML = '<span class="punish-banner-icon" aria-hidden="true">' + UI.icon(status.type === 'warning' ? 'info' : 'lock', 16) + '</span>' +
      '<span class="punish-banner-main">' +
        '<strong class="punish-banner-title">' + esc(title) + '</strong>' +
        (comment ? '<span class="punish-banner-comment">' + esc(comment) + '</span>' : '') +
        '<span class="punish-banner-meta">' + esc(meta) + '</span>' +
      '</span>';
    el.hidden = false;
  }

  function renderPunishmentLock() {
    var el = dom.punishLock;
    var wrap = dom.composerWrap;
    var status = myPunishmentStatus();
    var restricted = !!status.restriction;
    if (wrap) wrap.classList.toggle('is-locked', restricted);
    if (!el) return;
    if (!restricted) {
      el.hidden = true;
      el.className = 'punish-lock';
      el.innerHTML = '';
      return;
    }
    var p = state.myPunishment || {};
    var comment = String(p.comment || '').trim().slice(0, PUNISHMENT_COMMENT_MAX);
    var ban = status.restriction === 'ban';
    var title = ban ? 'Вы забанены' : 'Вы в муте';
    var remaining = status.permanent
      ? 'Наказание действует бессрочно.'
      : 'Осталось: ' + formatPunishmentLeft(status.expiresAt - Date.now()) + '.';
    var detail = ban
      ? 'Вы можете читать чаты, но не можете писать и редактировать сообщения, ставить реакции, отправлять вложения и стикеры, создавать новые чаты и жалобы.'
      : 'Вы можете читать чаты, создавать новые и отправлять жалобы, но не можете писать и редактировать сообщения, ставить реакции, отправлять вложения и стикеры.';
    el.className = 'punish-lock is-' + status.restriction;
    el.innerHTML = '<span class="punish-lock-icon" aria-hidden="true">' + UI.icon('lock', 22) + '</span>' +
      '<div class="punish-lock-main">' +
        '<strong class="punish-lock-title">' + esc(title) + '</strong>' +
        '<span class="punish-lock-remaining">' + esc(remaining) + '</span>' +
        (comment ? '<span class="punish-lock-comment">' + esc(comment) + '</span>' : '') +
        '<span class="punish-lock-detail">' + esc(detail) + '</span>' +
      '</div>';
    el.hidden = false;
  }

  // Тикает раз в секунду, пока действует срочный мут/бан: обновляет таймер
  // в баннере и панели блокировки, а по истечении срока возвращает композер.
  function schedulePunishmentTick() {
    if (state.punishmentTimer) { clearTimeout(state.punishmentTimer); state.punishmentTimer = null; }
    var status = myPunishmentStatus();
    if (!status.active || !status.restriction || status.permanent) return;
    var left = status.expiresAt - Date.now();
    if (left <= 0) return;
    var token = state.sessionToken;
    state.punishmentTimer = setTimeout(function () {
      state.punishmentTimer = null;
      if (token !== state.sessionToken) return;
      var next = myPunishmentStatus();
      if (next.restriction) {
        renderPunishmentBanner();
        renderPunishmentLock();
        if (state.user) updateComposer();
        schedulePunishmentTick();
      } else {
        applyPunishmentState();
      }
    }, Math.max(250, Math.min(left + 30, 1000)));
  }

  function applyPunishmentState() {
    if (state.punishmentTimer) { clearTimeout(state.punishmentTimer); state.punishmentTimer = null; }
    var status = myPunishmentStatus();
    if (status.restriction) {
      if (state.typingActive) stopTyping();
      if (state.editing) cancelEdit();
      if (state.recording) cancelRecording(true);
      closeEmoji();
      closeSticker();
      closeMentionPop();
      closeMsgMenu();
      clearAttachment();
      if (state.replyTo) {
        state.replyTo = null;
        renderComposerBanner();
      }
    }
    renderPunishmentBanner();
    renderPunishmentLock();
    if (state.user) updateComposer();
    schedulePunishmentTick();
    if (state.admin && (state.admin.tab === 'reports' || state.admin.tab === 'stats')) renderAdminBody();
  }

  /* ============================================================
     Стикеры
     ============================================================ */
  function builtinStickerPacks() {
    var list = window.AppStickers && Array.isArray(window.AppStickers.builtinPacks)
      ? window.AppStickers.builtinPacks : [];
    return list.filter(function (pack) {
      return pack && pack.id && Array.isArray(pack.stickers) && pack.stickers.length;
    });
  }

  function loadStickerPacks() {
    var builtin = builtinStickerPacks();
    state.stickerPacks = builtin.slice();
    if (!state.activeStickerPack || !state.stickerPacks.some(function (pack) { return pack.id === state.activeStickerPack; })) {
      state.activeStickerPack = state.stickerPacks.length ? state.stickerPacks[0].id : null;
    }
    renderStickerPicker();
    if (!cloud || typeof cloud.listStickerPacks !== 'function') return Promise.resolve(state.stickerPacks);
    var token = state.sessionToken;
    return cloud.listStickerPacks().then(function (packs) {
      if (token !== state.sessionToken) return state.stickerPacks;
      var extras = (packs || []).filter(function (pack) {
        return pack && pack.id && Array.isArray(pack.stickers) && pack.stickers.length;
      });
      state.stickerPacks = builtin.slice().concat(extras);
      if (!state.stickerPacks.some(function (pack) { return pack.id === state.activeStickerPack; })) {
        state.activeStickerPack = state.stickerPacks.length ? state.stickerPacks[0].id : null;
      }
      renderStickerPicker();
      return state.stickerPacks;
    }).catch(function () {
      // Если правила Firestore ещё не разрешают коллекцию stickers,
      // просто показываем встроенные стикеры.
      return state.stickerPacks;
    });
  }

  function toggleSticker() {
    if (state.stickerOpen) closeSticker();
    else openSticker();
  }

  function openSticker() {
    if (!dom.stickerPicker) return;
    if (blockIfRestricted(false)) return;
    closeEmoji();
    state.stickerOpen = true;
    dom.stickerPicker.hidden = false;
    var btn = document.querySelector('[data-action="sticker-toggle"]');
    if (btn) btn.classList.add('active');
    renderStickerPicker();
  }

  function closeSticker() {
    if (!dom.stickerPicker) return;
    state.stickerOpen = false;
    dom.stickerPicker.hidden = true;
    var btn = document.querySelector('[data-action="sticker-toggle"]');
    if (btn) btn.classList.remove('active');
  }

  function isAnimatedSticker(sticker) {
    return !!(sticker && sticker.animated === true && sticker.fileId &&
      (sticker.contentType === 'video/webm' || sticker.contentType === 'video/mp4'));
  }

  function stickerButtonInner(sticker, cachedUrl) {
    var name = sticker.name || 'Стикер';
    if (isAnimatedSticker(sticker) && cachedUrl) {
      return '<video class="sticker-thumb-video" src="' + esc(cachedUrl) + '" poster="' + esc(sticker.url) + '" autoplay loop muted playsinline preload="auto" aria-hidden="true"></video>';
    }
    return '<img src="' + esc(sticker.url) + '" alt="' + esc(name) + '" loading="lazy">';
  }

  function renderStickerPicker() {
    if (!dom.stickerPacks || !dom.stickerGrid) return;
    var packs = state.stickerPacks || [];
    if (!packs.length) {
      dom.stickerPacks.innerHTML = '';
      dom.stickerGrid.innerHTML = '<div class="sticker-empty">Стикеры пока не загрузились</div>';
      return;
    }
    var active = packs.filter(function (pack) { return pack.id === state.activeStickerPack; })[0] || packs[0];
    state.activeStickerPack = active.id;
    dom.stickerPacks.innerHTML = packs.map(function (pack) {
      var selected = pack.id === active.id;
      return '<button class="sticker-pack-tab' + (selected ? ' active' : '') + '" type="button" role="tab" aria-selected="' + (selected ? 'true' : 'false') + '" data-action="sticker-pack" data-pack-id="' + esc(pack.id) + '">' +
        esc(pack.title || 'Стикеры') + '</button>';
    }).join('');
    dom.stickerGrid.innerHTML = active.stickers.map(function (sticker) {
      if (!sticker || !sticker.url) return '';
      var name = sticker.name || 'Стикер';
      var animated = isAnimatedSticker(sticker);
      var cached = animated && cloud && typeof cloud.cachedStickerMediaUrl === 'function' ? cloud.cachedStickerMediaUrl(sticker) : '';
      return '<button class="sticker-btn' + (animated ? ' is-animated' : '') + (cached ? ' is-ready' : '') + '" type="button" data-action="send-sticker" data-pack-id="' + esc(active.id) + '" data-sticker-id="' + esc(sticker.id || '') + '"' +
        (animated ? ' data-animated="1" data-file-id="' + esc(sticker.fileId) + '" data-content-type="' + esc(sticker.contentType) + '" data-file-size="' + esc(String(sticker.fileSize || 1)) + '" data-file-chunks="' + esc(String(sticker.fileChunks || 1)) + '" data-poster="' + esc(sticker.url) + '"' + (cached ? ' data-media-state="ready"' : '') : '') +
        ' title="' + esc(name) + '" aria-label="' + esc(name) + '">' +
        stickerButtonInner(sticker, cached) +
        (animated ? '<span class="sticker-play-badge" aria-hidden="true">' + UI.icon('play', 10) + '</span>' : '') +
        '</button>';
    }).join('');
    if (state.stickerOpen) startPlayback(dom.stickerGrid);
    hydratePickerStickers();
  }

  function setStickerPack(packId) {
    if (!packId) return;
    state.activeStickerPack = packId;
    renderStickerPicker();
  }

  function sendSticker(packId, stickerId) {
    if (state.stickerBusy || state.sending || !state.activeChatId || !cloud) return;
    if (blockIfRestricted(false)) { closeSticker(); return; }
    if (state.editing) {
      closeSticker();
      toast('Во время редактирования нельзя отправлять стикеры. Сохраните или отмените изменение.', 'info');
      return;
    }
    var pack = (state.stickerPacks || []).filter(function (item) { return item.id === packId; })[0];
    var sticker = pack && (pack.stickers || []).filter(function (item) { return item && item.id === stickerId; })[0];
    if (!sticker) return;
    var chatId = state.activeChatId;
    var payload = {
      id: sticker.id,
      packId: pack.id,
      name: sticker.name || 'Стикер',
      url: sticker.url,
      contentType: sticker.contentType || ''
    };
    if (isAnimatedSticker(sticker)) {
      payload.animated = true;
      payload.fileId = sticker.fileId;
      payload.fileSize = sticker.fileSize;
      payload.fileChunks = sticker.fileChunks;
    }
    state.stickerBusy = true;
    cloud.sendMessage(chatId, { sticker: payload }).then(function () {
      if (state.activeChatId === chatId && state.stickToBottom) scrollToBottom(true);
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    }).then(function () {
      state.stickerBusy = false;
    });
  }

  /* ===== Живые (видео-) стикеры: загрузка роликов и отрисовка ===== */

  function stickerMediaMetaFromEl(el) {
    return {
      animated: true,
      fileId: el.getAttribute('data-file-id') || '',
      contentType: el.getAttribute('data-content-type') || '',
      fileSize: Number(el.getAttribute('data-file-size')) || 0,
      fileChunks: Number(el.getAttribute('data-file-chunks')) || 1,
      url: el.getAttribute('data-poster') || ''
    };
  }

  function startPlayback(root) {
    if (!root || !root.querySelectorAll) return;
    var videos = root.querySelectorAll('video.sticker-thumb-video, video.msg-sticker-video, video.admin-pending-video');
    Array.prototype.forEach.call(videos, function (video) {
      video.muted = true;
      video.defaultMuted = true;
      video.loop = true;
      video.playsInline = true;
      try {
        var promise = video.play();
        if (promise && typeof promise.catch === 'function') promise.catch(function () {});
      } catch (error) {}
    });
  }

  function applyStickerVideo(el, url) {
    var poster = el.getAttribute('data-poster') || '';
    var isMessage = el.classList.contains('msg-sticker-btn');
    var videoClass = isMessage ? 'msg-sticker-video' : 'sticker-thumb-video';
    el.classList.add('is-ready');
    el.classList.remove('is-media-error', 'is-media-loading');
    el.setAttribute('data-media-state', 'ready');
    el.innerHTML = '<video class="' + videoClass + '" src="' + esc(url) + '" poster="' + esc(poster) + '" autoplay loop muted playsinline preload="auto" aria-hidden="true"></video>' +
      '<span class="sticker-play-badge" aria-hidden="true">' + UI.icon('play', 10) + '</span>';
    startPlayback(el);
  }

  function stickerButtonLoading(el) {
    el.classList.add('is-media-loading');
    el.setAttribute('data-media-state', 'loading');
  }

  function stickerButtonFailed(el) {
    el.classList.remove('is-media-loading');
    el.classList.add('is-media-error');
    el.setAttribute('data-media-state', 'error');
  }

  function hydrateStickerButton(el) {
    if (!el || !el.getAttribute) return;
    var mediaState = el.getAttribute('data-media-state');
    if (mediaState === 'ready' || mediaState === 'loading') return;
    if (mediaState === 'error') return;
    var meta = stickerMediaMetaFromEl(el);
    if (!isAnimatedSticker(meta)) return;
    if (!cloud || typeof cloud.loadStickerMedia !== 'function') {
      stickerButtonFailed(el);
      return;
    }
    var cached = typeof cloud.cachedStickerMediaUrl === 'function' ? cloud.cachedStickerMediaUrl(meta) : '';
    if (cached) {
      applyStickerVideo(el, cached);
      return;
    }
    var token = state.sessionToken;
    stickerButtonLoading(el);
    cloud.loadStickerMedia(meta).then(function (url) {
      if (token !== state.sessionToken) return;
      if (!el.isConnected) return;
      if (!url) { stickerButtonFailed(el); return; }
      applyStickerVideo(el, url);
    }).catch(function () {
      if (token !== state.sessionToken) return;
      if (!el.isConnected) return;
      stickerButtonFailed(el);
    });
  }

  function hydrateMessageStickers() {
    if (!dom.messages || !dom.messages.querySelectorAll) return;
    var nodes = dom.messages.querySelectorAll('.msg-sticker-btn.is-animated');
    if (!nodes.length) return;
    Array.prototype.forEach.call(nodes, hydrateStickerButton);
  }

  function hydratePickerStickers() {
    if (!state.stickerOpen) return;
    if (!dom.stickerGrid || !dom.stickerGrid.querySelectorAll) return;
    var nodes = dom.stickerGrid.querySelectorAll('.sticker-btn.is-animated');
    if (!nodes.length) return;
    Array.prototype.forEach.call(nodes, hydrateStickerButton);
  }

  function openStickerLightbox(el) {
    if (!el) return;
    var mediaState = el.getAttribute('data-media-state');
    if (mediaState === 'ready') {
      var video = el.querySelector('video');
      var src = video ? (video.currentSrc || video.getAttribute('src') || '') : '';
      if (src) {
        openLightbox(el.getAttribute('data-poster') || '', el.getAttribute('data-name') || 'Стикер', { sticker: true, video: src });
        return;
      }
    }
    if (mediaState === 'error') {
      toast('Этот стикер больше недоступен.', 'info');
      return;
    }
    hydrateStickerButton(el);
  }

  function sortChats(chats) {
    return chats.slice().sort(function (a, b) {
      var da = UI.toDate(a.lastMessageAt || (a.lastMessage && a.lastMessage.createdAt) || a.createdAt);
      var db = UI.toDate(b.lastMessageAt || (b.lastMessage && b.lastMessage.createdAt) || b.createdAt);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });
  }

  function chatMatchesFilter(chat, query) {
    if (!query) return true;
    var name = UI.chatName(chat, state.users, state.user.uid).toLowerCase();
    var preview = UI.previewFor(chat, state.user.uid, state.users).text.toLowerCase();
    return name.indexOf(query) !== -1 || preview.indexOf(query) !== -1;
  }

  function renderChatList() {
    if (!dom.chatList) return;
    updateUnreadTitle();
    var scrollTop = dom.chatList.scrollTop;
    var query = state.filter.trim().toLowerCase();
    var chats = sortChats(state.chats).filter(function (chat) { return chatMatchesFilter(chat, query); });

    if (dom.filterClear) dom.filterClear.hidden = !query;

    if (!state.chatsReady && !state.chats.length) {
      dom.chatList.innerHTML = '<div class="chat-list-loading"><span class="mini-spinner"></span><span>Загружаем чаты…</span></div>';
      if (dom.chatCount) dom.chatCount.textContent = 'Загрузка…';
      dom.chatList.scrollTop = scrollTop;
      return;
    }

    if (!chats.length) {
      if (!state.chats.length) {
        dom.chatList.innerHTML = UI.chatEmptyHTML();
      } else {
        dom.chatList.innerHTML = '<div class="chat-list-empty"><div>' + UI.icon('search', 28) + '</div><strong>Ничего не найдено</strong><p>Попробуйте другое имя или слово.</p></div>';
      }
    } else {
      dom.chatList.innerHTML = chats.map(function (chat) {
        return UI.chatItemHTML(chat, {
          meUid: state.user.uid,
          users: state.users,
          activeId: state.activeChatId
        });
      }).join('');
    }

    if (dom.chatCount) {
      var count = state.chats.length;
      dom.chatCount.textContent = count
        ? count + ' ' + UI.plural(count, ['чат', 'чата', 'чатов'])
        : 'Пока пусто';
    }
    dom.chatList.scrollTop = scrollTop;
  }

  function readsSignature(chat) {
    if (!chat || !chat.reads) return '';
    return Object.keys(chat.reads).sort().map(function (uid) {
      var date = UI.toDate(chat.reads[uid]);
      return uid + ':' + (date ? date.getTime() : 0);
    }).join('|');
  }

  function renderHeader() {
    if (!state.activeChat || !state.user) return;
    var chat = state.activeChat;
    var meUid = state.user.uid;
    var peer = UI.peerOf(chat, state.users, meUid);
    var name = UI.chatName(chat, state.users, meUid);
    var typing = UI.typingUsers(chat, state.users, meUid);
    var status = '';
    var statusClass = 'chat-person-status';

    if (typing.length) {
      status = esc(UI.typingLabel(typing)) + '<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
      statusClass += ' is-typing';
    } else if (chat.type === 'group') {
      var members = chat.members || [];
      var onlineCount = members.filter(function (uid) {
        return UI.isOnline(state.users[uid]);
      }).length;
      status = members.length + ' ' + UI.plural(members.length, ['участник', 'участника', 'участников']);
      if (onlineCount) status += ' · ' + onlineCount + ' онлайн';
    } else {
      status = UI.presenceText(peer);
      if (peer && UI.isOnline(peer)) statusClass += ' is-online';
    }

    if (dom.chatPersonAvatar) {
      dom.chatPersonAvatar.innerHTML = chat.type === 'group'
        ? UI.groupAvatar(chat, { size: 'md' })
        : UI.avatarWrap(peer || { name: name }, { size: 'md', online: !!(peer && UI.isOnline(peer)) });
    }
    if (dom.chatPersonName) {
      dom.chatPersonName.innerHTML = '<span class="chat-person-name-text">' + esc(name) + '</span>' +
        (peer ? UI.roleBadgesHTML(peer.uid, { limit: 2, className: 'role-badges-header' }) : '');
    }
    if (dom.chatPersonStatus) {
      dom.chatPersonStatus.className = statusClass;
      dom.chatPersonStatus.innerHTML = status;
    }
    if (dom.chatPerson) dom.chatPerson.setAttribute('aria-label', 'Информация о чате: ' + name);
    renderPinnedBanner();
  }

  function onMessages(messages) {
    if (!state.activeChatId) return;
    state.messages = messages;
    renderMessages({});
    markActiveRead();
    if (state.pendingJump && state.pendingJump.chatId === state.activeChatId) {
      var jump = state.pendingJump;
      state.pendingJump = null;
      jumpToMessage(jump.messageId);
    }
  }

  function renderMessages(options) {
    if (!dom.messages || !state.activeChat || !state.user) return;
    var opts = options || {};
    var wrap = dom.messagesWrap;
    var nearBottom = wrap ? (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 160) : true;
    var wasEmpty = !dom.messages.innerHTML.trim();
    var meUid = state.user.uid;
    var chat = state.activeChat;
    if (state.msgMenu) closeMsgMenu();

    if (!state.messages.length) {
      dom.messages.classList.add('is-empty');
      var peer = UI.peerOf(chat, state.users, meUid);
      var avatarBlock = chat.type === 'group'
        ? UI.groupAvatar(chat, { size: 'xl' })
        : UI.avatar(peer || { name: UI.chatName(chat, state.users, meUid) }, { size: 'xl' });
      dom.messages.innerHTML = '<div class="chat-start">' + avatarBlock +
        '<h3>' + esc(chat.type === 'group' ? (chat.title || 'Группа') : (peer ? peer.name : 'Диалог')) + '</h3>' +
        '<p>' + (chat.type === 'group' ? 'Группа создана. Напишите первое сообщение — его увидят все участники.' : 'Это начало вашей переписки. Напишите первое сообщение.') + '</p>' +
        '</div>';
      state.firstMessagesLoaded = true;
      updateScrollButton();
      return;
    }

    dom.messages.classList.remove('is-empty');
    var html = '';
    var prevDateKey = '';
    var prev = null;
    state.messages.forEach(function (message) {
      var view = enrichMessageAttachment(message);
      var date = UI.toDate(view.createdAt);
      var dateKey = date ? (date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate()) : '';
      if (dateKey && dateKey !== prevDateKey) {
        html += '<div class="day-divider"><span>' + esc(UI.dayLabel(date)) + '</span></div>';
        prevDateKey = dateKey;
      }
      html += UI.messageHTML(view, {
        meUid: meUid,
        chat: chat,
        users: state.users,
        prev: prev,
        pinnedId: pinnedIdOf(chat)
      });
      prev = view;
    });
    dom.messages.innerHTML = html;
    bindMessageImageLoads();
    bindVoiceDurations();
    hydrateAttachments();
    hydrateMessageStickers();

    var last = state.messages[state.messages.length - 1];
    var ownLast = last && last.senderId === meUid;
    if (opts.forceBottom || (!opts.preserveScroll && (wasEmpty || nearBottom || ownLast)) || !state.firstMessagesLoaded) {
      scrollToBottom(false);
    } else if (opts.preserveScroll) {
      var previousTop = wrap ? wrap.scrollTop : 0;
      if (wrap) wrap.scrollTop = previousTop;
    }
    state.firstMessagesLoaded = true;
    updateScrollButton();
  }

  function enrichMessageAttachment(message) {
    var attachment = message && message.attachment;
    if (!attachment || attachment.url) return message;
    if (attachment.storage !== 'firestore' || !attachment.uploadId) return message;
    if (!cloud || typeof cloud.cachedAttachmentUrl !== 'function') return message;
    var url = cloud.cachedAttachmentUrl(attachment);
    if (!url) return message;
    return Object.assign({}, message, { attachment: Object.assign({}, attachment, { url: url }) });
  }

  function attachmentById(id) {
    if (!id) return null;
    for (var i = state.messages.length - 1; i >= 0; i -= 1) {
      var attachment = state.messages[i] && state.messages[i].attachment;
      if (attachment && attachment.uploadId === id) return attachment;
    }
    return null;
  }

  function voicePendingInner(duration, mode) {
    if (mode === 'loading') {
      return '<span class="voice-play"><span class="mini-spinner"></span></span>' +
        '<span class="voice-info"><span class="voice-title">Голосовое сообщение</span><span class="voice-sub">' + esc(UI.formatDuration(duration)) + ' · загрузка…</span></span>';
    }
    return '<span class="voice-play">' + UI.icon('refresh', 16) + '</span>' +
      '<span class="voice-info"><span class="voice-title">Голосовое сообщение</span><span class="voice-sub">' + esc(UI.formatDuration(duration)) + ' · не загрузилось, повторить</span></span>';
  }

  function videoPendingInner(duration, mode) {
    if (mode === 'loading') {
      return '<span class="mini-spinner"></span><span class="video-idle-text">Видеосообщение</span>' +
        '<span class="video-idle-sub">' + esc(UI.formatDuration(duration)) + ' · загрузка…</span>';
    }
    return UI.icon('refresh', 26) + '<span class="video-idle-text">Видеосообщение</span>' +
      '<span class="video-idle-sub">' + esc(UI.formatDuration(duration)) + ' · повторить</span>';
  }

  function renderPendingAttachment(el, attachment, mode) {
    var kind = attachment.kind || 'file';
    if (kind === 'voice') {
      el.setAttribute('data-state', mode === 'error' ? 'error' : 'loading');
      el.classList.toggle('is-error', mode === 'error');
      el.classList.toggle('is-pending', mode !== 'error');
      el.classList.remove('is-ready');
      el.innerHTML = voicePendingInner(attachment.duration, mode);
      return;
    }
    if (kind === 'video') {
      el.setAttribute('data-state', mode === 'error' ? 'error' : 'loading');
      el.classList.toggle('is-error', mode === 'error');
      el.classList.toggle('is-pending', mode !== 'error');
      el.classList.remove('is-ready');
      el.innerHTML = videoPendingInner(attachment.duration, mode);
      return;
    }
    var isImage = kind === 'image';
    if (mode === 'error') {
      el.setAttribute('data-state', 'error');
      el.classList.remove('is-pending', 'is-idle');
      el.classList.add('is-error');
      if (isImage) {
        el.innerHTML = '<span class="msg-image-placeholder is-error">' + UI.icon('refresh', 18) +
          '<span class="msg-image-note">Фото не загрузилось · Повторить</span></span>';
      } else {
        var size = el.querySelector('.file-size');
        if (size) size.textContent = 'Не загрузилось · Повторить';
      }
      return;
    }
    el.setAttribute('data-state', 'loading');
    el.classList.remove('is-error', 'is-idle');
    el.classList.add('is-pending');
    if (isImage) {
      el.innerHTML = '<span class="msg-image-placeholder"><span class="mini-spinner"></span><span class="msg-image-note">Загрузка фото…</span></span>';
    } else {
      var sizeLoading = el.querySelector('.file-size');
      if (sizeLoading) sizeLoading.textContent = UI.formatBytes(attachment.size) + ' · загрузка…';
    }
  }

  function applyAttachmentUrl(el, attachment, url) {
    var kind = attachment.kind || 'file';
    if (kind === 'voice') {
      el.classList.remove('is-pending', 'is-error');
      el.classList.add('is-ready');
      el.setAttribute('data-state', 'ready');
      el.removeAttribute('role');
      el.removeAttribute('tabindex');
      el.innerHTML = '<audio class="voice-audio" controls preload="metadata" src="' + esc(url) + '"></audio>';
      fixVoiceDuration(el.querySelector('audio.voice-audio'));
      if (state.stickToBottom) scrollToBottom(false);
      else updateScrollButton();
      return;
    }
    if (kind === 'video') {
      el.classList.remove('is-pending', 'is-error');
      el.classList.add('is-ready');
      el.setAttribute('data-state', 'ready');
      el.removeAttribute('role');
      el.removeAttribute('tabindex');
      el.innerHTML = '<video controls playsinline preload="metadata" src="' + esc(url) + '"></video>';
      if (state.stickToBottom) scrollToBottom(false);
      else updateScrollButton();
      return;
    }
    if (kind === 'image') {
      el.classList.remove('is-pending', 'is-error', 'is-idle');
      el.setAttribute('data-src', url);
      el.setAttribute('data-state', 'ready');
      el.innerHTML = '<img src="' + esc(url) + '" alt="' + esc(attachment.name || 'Фото') + '" loading="lazy">';
      if (state.stickToBottom) scrollToBottom(false);
      else updateScrollButton();
      bindImageLoad(el.querySelector('img'));
      return;
    }
    el.classList.remove('is-pending', 'is-error', 'is-idle');
    el.setAttribute('href', url);
    el.removeAttribute('target');
    el.setAttribute('download', attachment.name || 'file');
    el.setAttribute('data-state', 'ready');
    var size = el.querySelector('.file-size');
    if (size) size.textContent = UI.formatBytes(attachment.size);
  }

  function loadAttachmentInto(el, attachment) {
    if (!el || !attachment) return;
    if (el.getAttribute('data-state') === 'ready' || el.__attachmentLoading) return;
    if (!cloud || typeof cloud.loadAttachmentUrl !== 'function') {
      renderPendingAttachment(el, attachment, 'error');
      return;
    }
    el.__attachmentLoading = true;
    renderPendingAttachment(el, attachment, 'loading');
    var chatId = state.activeChatId;
    var token = state.sessionToken;
    cloud.loadAttachmentUrl(attachment).then(function (url) {
      el.__attachmentLoading = false;
      if (token !== state.sessionToken) return;
      if (chatId && state.activeChatId !== chatId) return;
      applyAttachmentUrl(el, attachment, url);
    }).catch(function () {
      el.__attachmentLoading = false;
      if (token !== state.sessionToken) return;
      if (chatId && state.activeChatId !== chatId) return;
      renderPendingAttachment(el, attachment, 'error');
    });
  }

  function hydrateAttachments() {
    if (!dom.messages || !dom.messages.querySelectorAll) return;
    var nodes = dom.messages.querySelectorAll('[data-attachment-id]');
    if (!nodes.length) return;
    Array.prototype.forEach.call(nodes, function (el) {
      // Фото догружаются сразу, файлы — по нажатию, чтобы не тратить трафик и квоту.
      if (el.getAttribute('data-state') !== 'loading' || el.__attachmentLoading) return;
      var attachment = attachmentById(el.getAttribute('data-attachment-id'));
      if (!attachment) return;
      loadAttachmentInto(el, attachment);
    });
  }

  function retryAttachmentElement(el) {
    if (!el) return;
    var attachment = attachmentById(el.getAttribute('data-attachment-id'));
    if (attachment) loadAttachmentInto(el, attachment);
  }

  function bindImageLoad(img) {
    if (!img || img.complete) return;
    if (img.dataset && img.dataset.loadBound === '1') return;
    if (img.dataset) img.dataset.loadBound = '1';
    img.addEventListener('load', function () {
      if (!state.activeChatId) return;
      if (state.stickToBottom) scrollToBottom(false);
      else updateScrollButton();
    }, { once: true });
  }

  // Chrome не записывает длительность в заголовок WebM из MediaRecorder,
  // поэтому нативный плеер показывает «0:00», пока запись не запустят.
  // Хитрый seek заставляет браузер посчитать длительность заранее.
  function fixVoiceDuration(audio) {
    if (!audio || audio.__durationFix) return;
    if (isFinite(audio.duration) && audio.duration > 0) return;
    if (audio.readyState < 1) return;
    audio.__durationFix = true;
    var settled = false;
    function restore() {
      if (settled) return;
      settled = true;
      audio.removeEventListener('durationchange', onDuration);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      try { audio.currentTime = 0; } catch (error) {}
    }
    function onDuration() {
      if (isFinite(audio.duration) && audio.duration > 0) restore();
    }
    function onTimeUpdate() {
      if (audio.currentTime > 5) restore();
    }
    audio.addEventListener('durationchange', onDuration);
    audio.addEventListener('timeupdate', onTimeUpdate);
    try { audio.currentTime = 1e101; } catch (error) { restore(); }
    setTimeout(function () { if (!settled) restore(); }, 1500);
  }

  function bindVoiceDurations() {
    if (!dom.messages || !dom.messages.querySelectorAll) return;
    Array.prototype.forEach.call(dom.messages.querySelectorAll('audio.voice-audio'), fixVoiceDuration);
  }

  function bindMessageImageLoads() {
    if (!dom.messages || !dom.messages.querySelectorAll) return;
    Array.prototype.forEach.call(dom.messages.querySelectorAll('.msg-image-btn img'), bindImageLoad);
  }

  function scrollToBottom(smooth) {
    if (!dom.messagesWrap) return;
    state.stickToBottom = true;
    var top = dom.messagesWrap.scrollHeight;
    if (smooth && dom.messagesWrap.scrollTo) {
      dom.messagesWrap.scrollTo({ top: top, behavior: 'smooth' });
    } else {
      dom.messagesWrap.scrollTop = top;
    }
    setTimeout(updateScrollButton, 60);
  }

  function updateScrollButton() {
    if (!dom.scrollDown || !dom.messagesWrap) return;
    var distance = dom.messagesWrap.scrollHeight - dom.messagesWrap.scrollTop - dom.messagesWrap.clientHeight;
    dom.scrollDown.hidden = distance < 180;
  }

  function handleMessagesScroll() {
    updateScrollButton();
    if (!dom.messagesWrap) return;
    var distance = dom.messagesWrap.scrollHeight - dom.messagesWrap.scrollTop - dom.messagesWrap.clientHeight;
    state.stickToBottom = distance < 180;
  }

  function ensureChat(chatId) {
    var existing = state.chats.filter(function (chat) { return chat.id === chatId; })[0];
    if (existing) return Promise.resolve(existing);
    return cloud.getChat(chatId).then(function (chat) {
      if (!chat) throw new Error('Чат не найден');
      if (!state.chats.some(function (item) { return item.id === chat.id; })) state.chats.push(chat);
      renderChatList();
      return chat;
    });
  }

  function openChat(chatId) {
    if (!state.user || !chatId) return;
    if (state.activeChatId === chatId) {
      if (window.innerWidth <= 760) dom.appFrame.classList.add('chat-open');
      return;
    }
    if (state.pendingJump && state.pendingJump.chatId !== chatId) state.pendingJump = null;
    stopTyping();
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (error) {} state.unsubMessages = null; }
    if (state.activeChatId) state.drafts[state.activeChatId] = draftValueForSave();
    resetComposerModes(false);

    state.activeChatId = chatId;
    state.activeChat = state.chats.filter(function (chat) { return chat.id === chatId; })[0] || null;
    state.lastPinnedId = pinnedIdOf(state.activeChat);
    state.messages = [];
    state.firstMessagesLoaded = false;
    state.stickToBottom = true;
    state.lastReadsSignature = '';
    state.lastReadSentAt = 0;
    state.readTimer = null;
    renderPinnedBanner();

    if (!state.activeChat) {
      ensureChat(chatId).then(function (chat) {
        state.activeChat = chat;
        renderHeader();
        renderChatList();
        subscribeMessages(chatId);
      }).catch(function (error) {
        toast(cloud.errorText(error), 'error');
        closeChat();
      });
    } else {
      renderHeader();
      renderChatList();
      subscribeMessages(chatId);
    }

    if (dom.conversation) dom.conversation.hidden = false;
    if (dom.chatEmpty) dom.chatEmpty.hidden = true;
    if (dom.appFrame) dom.appFrame.classList.add('chat-open');
    document.body.classList.add('chat-open');
    cancelRecording(true, true);
    closeEmoji();
    closeSticker();
    clearAttachment();
    if (dom.messages) {
      dom.messages.classList.remove('is-empty');
      dom.messages.innerHTML = '<div class="chat-list-loading messages-loading"><span class="mini-spinner"></span><span>Загружаем сообщения…</span></div>';
    }
    var draft = state.drafts[chatId] || '';
    dom.messageInput.value = draft;
    renderComposerBanner();
    updateComposer();
    autoResize();
    setTimeout(function () { dom.messageInput.focus({ preventScroll: true }); }, 80);
    markActiveRead();
  }

  function subscribeMessages(chatId) {
    var token = state.sessionToken;
    cloud.watchMessages(chatId, function (messages) {
      if (token !== state.sessionToken || state.activeChatId !== chatId) return;
      onMessages(messages);
    }, function (error) {
      if (token !== state.sessionToken) return;
      toast(cloud.errorText(error), 'error');
    }).then(function (unsub) {
      if (token !== state.sessionToken || state.activeChatId !== chatId) {
        if (typeof unsub === 'function') unsub();
        return;
      }
      state.unsubMessages = unsub;
    }).catch(function (error) {
      if (token !== state.sessionToken) return;
      toast(cloud.errorText(error), 'error');
    });
  }

  function closeChat() {
    stopTyping();
    if (state.activeChatId) state.drafts[state.activeChatId] = draftValueForSave();
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (error) {} state.unsubMessages = null; }
    state.activeChatId = null;
    state.activeChat = null;
    state.messages = [];
    state.pendingJump = null;
    state.firstMessagesLoaded = false;
    state.stickToBottom = true;
    state.lastReadsSignature = '';
    state.lastReadSentAt = 0;
    state.lastPinnedId = '';
    if (state.readTimer) { clearTimeout(state.readTimer); state.readTimer = null; }
    resetComposerModes(true);
    renderPinnedBanner();
    if (dom.appFrame) dom.appFrame.classList.remove('chat-open');
    document.body.classList.remove('chat-open');
    if (dom.conversation) dom.conversation.hidden = true;
    if (dom.chatEmpty) dom.chatEmpty.hidden = false;
    if (dom.messages) dom.messages.innerHTML = '';
    if (dom.chatPersonName) dom.chatPersonName.textContent = '';
    if (dom.chatPersonStatus) dom.chatPersonStatus.textContent = '';
    if (dom.chatPersonAvatar) dom.chatPersonAvatar.innerHTML = '';
    cancelRecording(true, true);
    closeEmoji();
    closeSticker();
    clearAttachment();
    renderChatList();
  }

  function markActiveRead() {
    if (!state.activeChat || !state.user) return;
    if (document.visibilityState !== 'visible' || navigator.onLine === false) return;
    var chat = state.activeChat;
    var last = UI.toDate(chat.lastMessageAt || (chat.lastMessage && chat.lastMessage.createdAt));
    if (!last) return;
    var read = UI.toDate(chat.reads && chat.reads[state.user.uid]);
    if (read && read.getTime() >= last.getTime()) return;
    var now = Date.now();
    if (now - state.lastReadSentAt < READ_THROTTLE) {
      if (!state.readTimer) {
        state.readTimer = setTimeout(function () {
          state.readTimer = null;
          markActiveRead();
        }, READ_THROTTLE);
      }
      return;
    }
    state.lastReadSentAt = now;
    cloud.markRead(chat.id).catch(function () {});
  }

  /* ============================================================
     Действия с сообщениями: меню, ответы, реакции, закрепление
     ============================================================ */
  function chatById(id) {
    if (!id) return null;
    return state.chats.filter(function (chat) { return chat.id === id; })[0] ||
      (state.activeChat && state.activeChat.id === id ? state.activeChat : null);
  }

  function pinnedIdOf(chat) {
    return chat && chat.pinned && chat.pinned.messageId ? chat.pinned.messageId : '';
  }

  function messageById(messageId) {
    if (!messageId) return null;
    for (var i = state.messages.length - 1; i >= 0; i -= 1) {
      if (state.messages[i] && state.messages[i].id === messageId) return state.messages[i];
    }
    return null;
  }

  function messageSummary(message) {
    if (!message) return 'Сообщение';
    if (message.deleted) return 'Сообщение удалено';
    var text = String(message.text || '').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 300);
    var attachment = message.attachment || null;
    if (!attachment) return 'Сообщение';
    if (attachment.kind === 'sticker') return 'Стикер' + (attachment.name ? ' «' + attachment.name + '»' : '');
    if (attachment.kind === 'voice') return 'Голосовое сообщение';
    if (attachment.kind === 'video') return 'Видеосообщение';
    if (attachment.kind === 'image') return attachment.name ? 'Фото: ' + attachment.name : 'Фото';
    return attachment.name ? 'Файл: ' + attachment.name : 'Файл';
  }

  function canModerateChat(chat) {
    if (!chat || !state.user) return false;
    return chat.type === 'group' && (
      chat.createdBy === state.user.uid ||
      (Array.isArray(chat.admins) && chat.admins.indexOf(state.user.uid) !== -1)
    );
  }

  function cancelLongPress() {
    if (!state.longPress) return;
    if (state.longPress.timer) clearTimeout(state.longPress.timer);
    state.longPress = null;
    if (dom.messages) dom.messages.classList.remove('is-pressing');
  }

  function closeMsgMenu() {
    cancelLongPress();
    state.msgMenu = null;
    var root = dom.msgMenuRoot;
    if (root) {
      root.hidden = true;
      root.innerHTML = '';
    }
    if (dom.messages) {
      Array.prototype.forEach.call(dom.messages.querySelectorAll('.msg-more.is-open'), function (el) {
        el.classList.remove('is-open');
      });
    }
  }

  function msgMenuHTML(message, chat) {
    var meUid = state.user.uid;
    var own = message.senderId === meUid;
    var restricted = !!myRestriction();
    var mine = (message.reactions || {})[meUid];
    var reactions = restricted ? '' : UI.REACTION_EMOJIS.map(function (emoji) {
      return '<button type="button" class="msg-menu-react' + (mine === emoji ? ' active' : '') + '" data-action="msg-react" data-emoji="' + esc(emoji) + '" data-msg-id="' + esc(message.id) + '" aria-label="Реакция ' + esc(emoji) + '">' + emoji + '</button>';
    }).join('');
    var items = '<button type="button" class="msg-menu-item" data-action="reply-msg" data-msg-id="' + esc(message.id) + '">' + UI.icon('reply', 16) + '<span>Ответить</span></button>';
    if (chat.type === 'group') {
      var pinned = !!(chat.pinned && chat.pinned.messageId === message.id);
      items += '<button type="button" class="msg-menu-item" data-action="' + (pinned ? 'unpin-msg' : 'pin-msg') + '" data-msg-id="' + esc(message.id) + '">' + UI.icon('pin', 16) + '<span>' + (pinned ? 'Открепить' : 'Закрепить') + '</span></button>';
    }
    var inSaved = savedItemsForMessage(chat.id, message.id).length > 0;
    items += '<button type="button" class="msg-menu-item" data-action="save-msg" data-msg-id="' + esc(message.id) + '">' + UI.icon('bookmark', 16) + '<span>' + (inSaved ? 'Убрать из избранного' : 'В избранное') + '</span></button>';
    if (own && !restricted) {
      items += '<button type="button" class="msg-menu-item" data-action="edit-msg" data-msg-id="' + esc(message.id) + '">' + UI.icon('edit', 16) + '<span>Изменить</span></button>';
    }
    if (message.text) {
      items += '<button type="button" class="msg-menu-item" data-action="copy-msg" data-msg-id="' + esc(message.id) + '">' + UI.icon('copy', 16) + '<span>Копировать текст</span></button>';
    }
    if (own || canModerateChat(chat)) {
      items += '<button type="button" class="msg-menu-item danger" data-action="delete-msg" data-msg-id="' + esc(message.id) + '">' + UI.icon('trash', 16) + '<span>Удалить</span></button>';
    }
    if (!own) {
      items += '<button type="button" class="msg-menu-item" data-action="report-msg" data-msg-id="' + esc(message.id) + '">' + UI.icon('flag', 16) + '<span>Пожаловаться</span></button>';
    }
    return '<div class="msg-menu" role="menu" aria-label="Действия с сообщением">' +
      (reactions ? '<div class="msg-menu-reactions">' + reactions + '</div>' : '') +
      '<div class="msg-menu-items">' + items + '</div></div>';
  }

  function openMsgMenu(messageId, anchor) {
    if (!state.activeChat || !state.user) return;
    var message = messageById(messageId);
    if (!message || message.deleted) return;
    closeEmoji();
    closeSticker();
    closeMentionPop();
    var root = dom.msgMenuRoot;
    if (!root) return;
    if (state.msgMenu && state.msgMenu.messageId === messageId) {
      closeMsgMenu();
      return;
    }
    closeMsgMenu();
    root.innerHTML = msgMenuHTML(message, state.activeChat);
    root.hidden = false;
    var menu = root.querySelector('.msg-menu');
    var rect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var width = menu ? menu.offsetWidth : 230;
    var height = menu ? menu.offsetHeight : 280;
    var left = rect ? rect.right - width : (vw - width) / 2;
    var top = rect ? rect.bottom + 8 : (vh - height) / 2;
    if (rect && top + height > vh - 8) top = Math.max(8, rect.top - height - 8);
    left = Math.max(8, Math.min(left, vw - width - 8));
    top = Math.max(8, Math.min(top, vh - height - 8));
    if (menu) {
      menu.style.left = Math.round(left) + 'px';
      menu.style.top = Math.round(top) + 'px';
    }
    state.msgMenu = { messageId: messageId, chatId: state.activeChat.id };
    if (anchor && anchor.classList) anchor.classList.add('is-open');
    var first = root.querySelector('.msg-menu-item');
    if (first) first.focus({ preventScroll: true });
  }

  function toggleReaction(messageId, emoji) {
    if (state.reactionBusy || !state.activeChatId) return;
    if (blockIfRestricted(false)) { closeMsgMenu(); return; }
    var message = messageById(messageId);
    if (!message || message.deleted) return;
    state.reactionBusy = true;
    var chatId = state.activeChatId;
    closeMsgMenu();
    cloud.setReaction(chatId, messageId, emoji).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    }).then(function () {
      state.reactionBusy = false;
    });
  }

  function copyMessageText(messageId) {
    var message = messageById(messageId);
    if (!message || !message.text) return;
    closeMsgMenu();
    copyText(message.text, 'Текст скопирован');
  }

  function deleteMessageById(messageId) {
    var message = messageById(messageId);
    if (!message || !state.activeChat || message.deleted) return;
    var own = state.user && message.senderId === state.user.uid;
    if (!own && !canModerateChat(state.activeChat)) return;
    var question = own ? 'Удалить сообщение у всех?' : 'Удалить чужое сообщение у всех?';
    if (!window.confirm(question + '\nВместо него останется пометка «Сообщение удалено».')) return;
    var chatId = state.activeChatId;
    closeMsgMenu();
    cloud.deleteMessage(chatId, messageId).then(function () {
      toast('Сообщение удалено', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    });
  }

  /* ===== Жалобы на сообщения ===== */

  function reportAttachmentInfo(message) {
    var attachment = message && !message.deleted ? message.attachment : null;
    if (!attachment) return { type: '', name: '' };
    var kind = String(attachment.kind || '');
    if (['image', 'file', 'voice', 'video', 'sticker'].indexOf(kind) === -1) kind = 'file';
    var labels = { image: 'Фото', file: 'Файл', voice: 'Голосовое сообщение', video: 'Видеосообщение', sticker: 'Стикер' };
    var name = String(attachment.name || '').trim().slice(0, 120);
    if (!name) name = labels[kind] || 'Вложение';
    return { type: kind, name: name };
  }

  function openReportModal(messageId) {
    if (!state.activeChat || !state.user) return;
    if (blockIfRestricted(true)) { closeMsgMenu(); return; }
    var message = messageById(messageId);
    if (!message || message.deleted) return;
    if (message.senderId === state.user.uid) {
      toast('На свои сообщения жаловаться не нужно.', 'info');
      return;
    }
    var author = state.users[message.senderId] || {};
    var attachment = reportAttachmentInfo(message);
    var reason = 'spam';
    state.reportDraft = {
      messageId: message.id,
      chatId: state.activeChat.id,
      reason: reason,
      comment: '',
      sending: false
    };
    var reasonsHTML = ['spam', 'abuse', 'scam', 'inappropriate', 'other'].map(function (key) {
      return '<label class="report-reason">' +
        '<input type="radio" name="report-reason" value="' + key + '"' + (key === reason ? ' checked' : '') + '>' +
        '<span class="report-reason-text">' + esc(REPORT_REASON_LABELS[key]) + '</span>' +
      '</label>';
    }).join('');
    var fullText = String(message.text || '');
    var previewText = fullText
      ? '<div class="report-preview-text">' + esc(fullText.slice(0, 280)) + (fullText.length > 280 ? '…' : '') + '</div>'
      : '';
    var attachmentIcon = attachment.type === 'image' ? 'image' : (attachment.type === 'voice' ? 'mic' : (attachment.type === 'video' ? 'video-note' : (attachment.type === 'sticker' ? 'sticker' : 'paperclip')));
    var previewAttachment = attachment.type
      ? '<div class="report-preview-attachment">' + UI.icon(attachmentIcon, 14) + '<span>' + esc(attachment.name) + '</span></div>'
      : '';
    var html = '<div class="modal narrow report-modal">' +
      '<header class="modal-head"><div><div class="modal-title">Пожаловаться на сообщение</div>' +
      '<div class="modal-sub">Жалоба попадёт администраторам вместе со снимком этого сообщения</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<form class="report-form" id="report-form" autocomplete="off">' +
        '<div class="modal-body">' +
          '<div class="report-preview">' +
            '<div class="report-preview-head"><strong>' + esc(author.name || message.senderName || 'Участник') + '</strong><span>' + esc(UI.formatTime(message.createdAt)) + '</span></div>' +
            previewText + previewAttachment +
          '</div>' +
          '<div class="field"><label>Причина жалобы</label>' +
            '<div class="report-reasons" role="radiogroup" aria-label="Причина жалобы">' + reasonsHTML + '</div></div>' +
          '<div class="field"><label for="report-comment">Комментарий <span class="field-optional">необязательно</span></label>' +
            '<textarea id="report-comment" maxlength="300" rows="3" placeholder="Что не так с этим сообщением?"></textarea>' +
            '<span class="field-hint"><span id="report-comment-count">0</span> / 300</span></div>' +
          '<p class="admin-help report-privacy-note">' + UI.icon('shield', 14) + '<span>Администраторы увидят только это сообщение и ваш комментарий. Доступ к остальной переписке чата у них не появится.</span></p>' +
        '</div>' +
        '<footer class="modal-foot"><span class="modal-note">Жалоба отправляется один раз.</span>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Отмена</button>' +
          '<button class="btn btn-primary btn-sm" type="submit" id="report-submit">Отправить жалобу</button></footer>' +
      '</form>' +
      '</div>';
    closeEmoji();
    closeSticker();
    closeMsgMenu();
    openModal(html);
    if (state.modal) state.modal.kind = 'report';
  }

  function submitReport() {
    var draft = state.reportDraft;
    if (!draft || draft.sending || !state.user) return;
    if (blockIfRestricted(true)) return;
    var message = messageById(draft.messageId);
    var chat = chatById(draft.chatId);
    if (!message || message.deleted || !chat) {
      toast('Сообщение не найдено или уже удалено.', 'error');
      closeModal();
      return;
    }
    var comment = String(draft.comment || '').trim().slice(0, 300);
    var attachment = reportAttachmentInfo(message);
    var author = state.users[message.senderId] || {};
    var chatTitle = chat.type === 'group' ? String(chat.title || 'Группа').slice(0, 80) : '';
    var btn = $('report-submit');
    draft.sending = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Отправляем…'; }
    cloud.createReport({
      chatId: chat.id,
      chatType: chat.type === 'group' ? 'group' : 'direct',
      chatTitle: chatTitle,
      messageId: message.id,
      authorUid: message.senderId,
      authorName: (author.name || message.senderName || 'Участник').slice(0, 80),
      text: String(message.text || '').slice(0, 1000),
      attachmentType: attachment.type,
      attachmentName: attachment.name,
      reason: draft.reason,
      comment: comment
    }).then(function () {
      if (state.reportDraft === draft) state.reportDraft = null;
      if (state.modal && state.modal.kind === 'report') closeModal();
      toast('Жалоба отправлена', 'success');
    }).catch(function (error) {
      draft.sending = false;
      if (state.reportDraft === draft && state.modal && state.modal.kind === 'report') {
        var button = $('report-submit');
        if (button) { button.disabled = false; button.textContent = 'Отправить жалобу'; }
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  /* ============================================================
     Избранное: личные заметки и сохранённые сообщения
     ============================================================ */

  var savedSubSeq = 0;

  function savedItemsForMessage(chatId, messageId) {
    if (!chatId || !messageId) return [];
    return state.savedItems.filter(function (item) {
      return !!(item && item.kind === 'message' && item.chatId === chatId && item.messageId === messageId);
    });
  }

  function savedItemById(itemId) {
    if (!itemId) return null;
    for (var i = 0; i < state.savedItems.length; i += 1) {
      if (state.savedItems[i] && state.savedItems[i].id === itemId) return state.savedItems[i];
    }
    return null;
  }

  function savedAttachmentById(uploadId, itemId) {
    var item = savedItemById(itemId);
    if (!item || !item.attachment) return null;
    if (uploadId && item.attachment.uploadId !== uploadId) return null;
    return item.attachment;
  }

  function savedDateText(value) {
    var date = UI.toDate(value);
    if (!date) return '';
    var label = UI.dayLabel(date);
    var time = UI.formatTime(date);
    if (label === 'Сегодня') return 'сегодня в ' + time;
    if (label === 'Вчера') return 'вчера в ' + time;
    return time ? label + ', ' + time : label;
  }

  function updateSavedCount() {
    if (!dom.savedCount) return;
    var count = Array.isArray(state.savedItems) ? state.savedItems.length : 0;
    dom.savedCount.textContent = count > 99 ? '99+' : String(count);
    dom.savedCount.hidden = count <= 0;
  }

  function subscribeSaved(token) {
    if (state.unsubSaved) { try { state.unsubSaved(); } catch (error) {} state.unsubSaved = null; }
    var seq = ++savedSubSeq;
    var current = token || state.sessionToken;
    state.savedReady = false;
    state.savedError = '';
    if (!cloud || typeof cloud.watchSaved !== 'function') {
      state.savedReady = true;
      state.savedError = 'Раздел «Избранное» недоступен. Обновите страницу.';
      updateSavedCount();
      if (state.modal && state.modal.kind === 'saved') renderSavedList();
      return;
    }
    function onItems(items) {
      if (seq !== savedSubSeq || current !== state.sessionToken) return;
      state.savedItems = (Array.isArray(items) ? items : []).filter(function (item) {
        return !!(item && typeof item === 'object' && item.id);
      }).slice(0, 200);
      state.savedReady = true;
      state.savedError = '';
      updateSavedCount();
      if (state.modal && state.modal.kind === 'saved') renderSavedList();
    }
    function onError(error) {
      if (seq !== savedSubSeq || current !== state.sessionToken) return;
      state.savedReady = true;
      state.savedError = cloud.errorText(error);
      updateSavedCount();
      if (state.modal && state.modal.kind === 'saved') renderSavedList();
    }
    cloud.watchSaved(onItems, onError).then(function (unsub) {
      if (seq !== savedSubSeq || current !== state.sessionToken) {
        if (typeof unsub === 'function') { try { unsub(); } catch (error) {} }
        return;
      }
      state.unsubSaved = unsub;
    }).catch(onError);
    updateSavedCount();
    if (state.modal && state.modal.kind === 'saved') renderSavedList();
  }

  function retrySaved() {
    if (!state.user) return;
    subscribeSaved(state.sessionToken);
  }

  function loadSavedAttachmentElement(el) {
    if (!el) return;
    var card = el.closest('.saved-item');
    var itemId = card ? card.getAttribute('data-saved-id') : '';
    var uploadId = el.getAttribute('data-attachment-id') || '';
    var attachment = savedAttachmentById(uploadId, itemId);
    if (!attachment) {
      var kind = el.classList.contains('msg-image-btn') ? 'image'
        : (el.classList.contains('voice-msg') ? 'voice'
          : (el.classList.contains('video-note') ? 'video' : 'file'));
      renderPendingAttachment(el, { kind: kind, duration: 0, size: 0 }, 'error');
      return;
    }
    loadAttachmentInto(el, attachment);
  }

  function savedAttachmentBlockHTML(item) {
    var attachment = item && item.attachment;
    if (!attachment || typeof attachment !== 'object') return '';
    var kind = String(attachment.kind || 'file');
    if (kind !== 'image' && kind !== 'file' && kind !== 'voice' && kind !== 'video' && kind !== 'sticker') return '';
    var hasUrl = typeof attachment.url === 'string' && !!attachment.url;
    var canLoad = attachment.storage === 'firestore' && !!attachment.uploadId;
    if (kind !== 'sticker' && !hasUrl && !canLoad) return '';
    var html = UI.attachmentHTML(attachment);
    if (!html) return '';
    return '<div class="saved-attachment saved-attachment-' + esc(kind) + '" data-saved-attachment="1">' + html + '</div>';
  }

  function savedItemHTML(item) {
    var id = String((item && item.id) || '');
    if (!id) return '';
    var text = String(item.text || '');
    var savedFull = savedDateText(item.savedAt);
    var savedShort = UI.chatTime(item.savedAt);
    if (item.kind === 'note') {
      return '<article class="saved-item saved-item-note" data-saved-id="' + esc(id) + '">' +
        '<header class="saved-item-head">' +
          '<span class="saved-kind saved-kind-note">' + UI.icon('edit', 13) + '<span>Заметка</span></span>' +
          '<time class="saved-time" title="' + esc(savedFull) + '">' + esc(savedShort) + '</time>' +
        '</header>' +
        '<div class="saved-text">' + esc(text) + '</div>' +
        '<footer class="saved-item-foot">' +
          '<span class="saved-meta">Сохранено ' + esc(savedFull) + '</span>' +
          '<div class="saved-item-actions">' +
            '<button class="btn btn-ghost btn-sm saved-delete-btn" type="button" data-action="saved-delete" data-item-id="' + esc(id) + '">' + UI.icon('trash', 14) + '<span>Удалить</span></button>' +
          '</div>' +
        '</footer>' +
      '</article>';
    }
    var meUid = state.user ? state.user.uid : '';
    var isGroup = item.chatType === 'group';
    var chatTitle = String(item.chatTitle || (isGroup ? 'Группа' : 'Личный чат')).slice(0, 80) || 'Чат';
    var authorName = String(item.authorName || 'Участник').slice(0, 80) || 'Участник';
    var authorText = (meUid && item.authorUid === meUid) ? 'Вы' : authorName;
    var sourceFull = savedDateText(item.sourceCreatedAt);
    var sourceShort = UI.chatTime(item.sourceCreatedAt);
    var attachment = savedAttachmentBlockHTML(item);
    var canOpen = !!(item.chatId && item.messageId);
    return '<article class="saved-item saved-item-message" data-saved-id="' + esc(id) + '">' +
      '<header class="saved-item-head">' +
        '<span class="saved-kind saved-kind-message">' + UI.icon(isGroup ? 'users' : 'chat', 13) + '<span>' + esc(chatTitle) + '</span></span>' +
        '<time class="saved-time" title="' + esc(savedFull) + '">' + esc(savedShort) + '</time>' +
      '</header>' +
      '<div class="saved-author"><strong>' + esc(authorText) + '</strong>' +
        (sourceFull ? '<span title="' + esc(sourceFull) + '"> · ' + esc(sourceShort) + '</span>' : '') + '</div>' +
      (text ? '<div class="saved-text">' + esc(text) + '</div>' : '') +
      attachment +
      '<footer class="saved-item-foot">' +
        '<span class="saved-meta">Сохранено ' + esc(savedFull) + '</span>' +
        '<div class="saved-item-actions">' +
          (canOpen
            ? '<button class="btn btn-ghost btn-sm saved-open-btn" type="button" data-action="saved-open" data-chat-id="' + esc(item.chatId) + '" data-msg-id="' + esc(item.messageId) + '">' + UI.icon('chat', 14) + '<span>Открыть в чате</span></button>'
            : '') +
          '<button class="btn btn-ghost btn-sm saved-delete-btn" type="button" data-action="saved-delete" data-item-id="' + esc(id) + '">' + UI.icon('trash', 14) + '<span>Удалить</span></button>' +
        '</div>' +
      '</footer>' +
    '</article>';
  }

  function hydrateSavedAttachments() {
    var list = $('saved-list');
    if (!list || !list.querySelectorAll) return;
    Array.prototype.forEach.call(list.querySelectorAll('.msg-image-btn[data-attachment-id][data-state="loading"]'), loadSavedAttachmentElement);
    Array.prototype.forEach.call(list.querySelectorAll('.msg-sticker-btn.is-animated'), hydrateStickerButton);
  }

  function renderSavedList() {
    var list = $('saved-list');
    if (!list) return;
    var clearBtn = $('saved-clear');
    var count = state.savedItems.length;
    if (clearBtn) {
      clearBtn.hidden = count <= 0;
      clearBtn.disabled = !!state.savedClearing;
      clearBtn.textContent = state.savedClearing ? 'Очищаем…' : 'Очистить всё';
    }
    var body = list.parentNode;
    var scrollTop = body && typeof body.scrollTop === 'number' ? body.scrollTop : 0;
    if (!state.savedReady && !count) {
      list.innerHTML = '<div class="saved-empty saved-empty-loading"><span class="mini-spinner"></span><span>Загружаем избранное…</span></div>';
      return;
    }
    if (state.savedError && !count) {
      list.innerHTML = '<div class="saved-empty saved-empty-error">' + UI.icon('info', 28) +
        '<strong>Не удалось загрузить избранное</strong><p>' + esc(state.savedError) + '</p>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="saved-retry">Попробовать снова</button></div>';
      return;
    }
    if (!count) {
      list.innerHTML = '<div class="saved-empty">' + UI.icon('bookmark', 28) +
        '<strong>Пока пусто</strong><p>Нажмите «⋯» у сообщения и выберите «В избранное» или напишите заметку выше — всё это увидите только вы.</p></div>';
      return;
    }
    var warn = state.savedError ? '<span class="saved-list-warn">' + esc(state.savedError) + '</span>' : '';
    list.innerHTML = '<div class="saved-list-head"><span>' + count + ' ' + UI.plural(count, ['запись', 'записи', 'записей']) + '</span>' + warn + '</div>' +
      '<div class="saved-cards">' + state.savedItems.map(savedItemHTML).join('') + '</div>';
    if (body) body.scrollTop = scrollTop;
    hydrateSavedAttachments();
  }

  function openSaved() {
    if (!state.user) return;
    closeEmoji();
    closeSticker();
    closeMsgMenu();
    if (state.modal && state.modal.kind === 'saved') { renderSavedList(); return; }
    var draft = String(state.savedNoteDraft || '');
    var busy = !!state.savedBusy;
    var html = '<div class="modal wide saved-modal">' +
      '<header class="modal-head"><div><div class="modal-title">Избранное</div>' +
      '<div class="modal-sub">Личные заметки и сохранённые сообщения. Видны только вам.</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body saved-body">' +
        '<form class="saved-note-form" id="saved-note-form" autocomplete="off">' +
          '<div class="saved-note-label"><label class="saved-note-title" for="saved-note-input">' + UI.icon('edit', 15) + '<span>Новая заметка</span></label>' +
          '<span class="saved-note-hint">Мысль, ссылка или список — сохраню только для вас</span></div>' +
          '<textarea class="saved-note-input" id="saved-note-input" rows="3" maxlength="4000" placeholder="Напишите заметку…">' + esc(draft) + '</textarea>' +
          '<div class="saved-note-foot"><span class="saved-note-count" id="saved-note-count">' + draft.length + ' / 4000</span>' +
            '<button class="btn btn-primary btn-sm" type="submit" id="saved-note-submit"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Сохраняем…' : 'Сохранить заметку') + '</button></div>' +
        '</form>' +
        '<div class="saved-list" id="saved-list"></div>' +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note saved-privacy-note">' + UI.icon('lock', 13) +
        '<span>Хранится в вашем аккаунте и никому не показывается — даже администраторам.</span></span>' +
        '<div class="modal-actions">' +
          '<button class="btn btn-ghost btn-sm saved-clear-btn" type="button" id="saved-clear" data-action="saved-clear" hidden>Очистить всё</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button>' +
        '</div></footer>' +
      '</div>';
    openModal(html);
    if (state.modal) state.modal.kind = 'saved';
    state.savedNoteDraft = draft;
    renderSavedList();
  }

  function toggleSavedMessage(message) {
    var chat = state.activeChat;
    if (!message || !chat || !state.user) return;
    closeMsgMenu();
    if (message.deleted) {
      toast('Сообщение удалено — его нельзя сохранить.', 'info');
      return;
    }
    var existing = savedItemsForMessage(chat.id, message.id);
    if (existing.length) {
      Promise.all(existing.map(function (item) { return cloud.deleteSavedItem(item.id); })).then(function () {
        toast('Убрано из избранного', 'success');
      }).catch(function (error) {
        toast(cloud.errorText(error), 'error');
      });
      return;
    }
    var meUid = state.user.uid;
    var author = state.users[message.senderId] || {};
    var peer = chat.type === 'group' ? null : UI.peerOf(chat, state.users, meUid);
    var chatTitle = chat.type === 'group'
      ? String(chat.title || 'Группа').slice(0, 80)
      : String((peer && peer.name) || chat.title || 'Личный чат').slice(0, 80);
    var snapshot = message.attachment ? Object.assign({}, message.attachment) : null;
    cloud.createSavedItem({
      kind: 'message',
      text: String(message.text || '').slice(0, 4000),
      authorUid: String(message.senderId || '').slice(0, 128),
      authorName: String(message.senderName || author.name || 'Участник').slice(0, 80),
      chatId: chat.id,
      chatType: chat.type === 'group' ? 'group' : 'direct',
      chatTitle: chatTitle,
      messageId: message.id,
      sourceCreatedAt: message.createdAt || new Date(),
      attachment: snapshot
    }).then(function () {
      toast('Сообщение добавлено в избранное', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    });
  }

  function submitSavedNote() {
    if (!state.user || state.savedBusy) return;
    var input = $('saved-note-input');
    var raw = String((input ? input.value : state.savedNoteDraft) || '');
    var text = raw.trim();
    if (!text) {
      toast('Введите текст заметки.', 'info');
      if (input) input.focus();
      return;
    }
    if (text.length > 4000) {
      toast('Заметка получилась слишком длинной — до 4000 символов.', 'info');
      return;
    }
    state.savedNoteDraft = raw;
    state.savedBusy = true;
    var btn = $('saved-note-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Сохраняем…'; }
    cloud.createSavedItem({ kind: 'note', text: text }).then(function () {
      state.savedBusy = false;
      state.savedNoteDraft = '';
      var currentInput = $('saved-note-input');
      if (currentInput) currentInput.value = '';
      var noteCount = $('saved-note-count');
      if (noteCount) noteCount.textContent = '0 / 4000';
      var button = $('saved-note-submit');
      if (button) { button.disabled = false; button.textContent = 'Сохранить заметку'; }
      toast('Заметка сохранена в избранном', 'success');
      if (currentInput) currentInput.focus({ preventScroll: true });
    }).catch(function (error) {
      state.savedBusy = false;
      var button = $('saved-note-submit');
      if (button) { button.disabled = false; button.textContent = 'Сохранить заметку'; }
      toast(cloud.errorText(error), 'error');
    });
  }

  function deleteSavedItem(itemId) {
    if (!itemId || !state.user) return;
    if (!savedItemById(itemId)) return;
    cloud.deleteSavedItem(itemId).then(function () {
      toast('Удалено из избранного', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
      if (state.modal && state.modal.kind === 'saved') renderSavedList();
    });
  }

  function clearSavedItems() {
    if (state.savedClearing || !state.savedItems.length) return;
    if (!window.confirm('Очистить всё избранное?\nЗаметки и сохранённые сообщения будут удалены без возможности восстановления.')) return;
    state.savedClearing = true;
    if (state.modal && state.modal.kind === 'saved') renderSavedList();
    cloud.clearSaved().then(function () {
      state.savedClearing = false;
      toast('Избранное очищено', 'success');
      if (state.modal && state.modal.kind === 'saved') renderSavedList();
    }).catch(function (error) {
      state.savedClearing = false;
      if (state.modal && state.modal.kind === 'saved') renderSavedList();
      toast(cloud.errorText(error), 'error');
    });
  }

  function openSavedOriginal(chatId, messageId) {
    if (!chatId || !messageId || !state.user) return;
    state.pendingJump = { chatId: chatId, messageId: messageId };
    closeModal();
    if (state.activeChatId === chatId) {
      if (state.firstMessagesLoaded) {
        state.pendingJump = null;
        if (window.innerWidth <= 760) {
          if (dom.appFrame) dom.appFrame.classList.add('chat-open');
          document.body.classList.add('chat-open');
        }
        jumpToMessage(messageId);
      }
      return;
    }
    openChat(chatId);
  }

  function startReply(message) {
    if (!message || message.deleted || !state.activeChat) return;
    if (blockIfRestricted(false)) { closeMsgMenu(); return; }
    if (state.editing) cancelEdit();
    state.replyTo = {
      chatId: state.activeChatId,
      messageId: message.id,
      senderId: message.senderId,
      senderName: message.senderName || (state.users[message.senderId] && state.users[message.senderId].name) || 'Участник',
      text: messageSummary(message)
    };
    closeMsgMenu();
    renderComposerBanner();
    updateComposer();
    if (dom.messageInput) {
      dom.messageInput.focus({ preventScroll: true });
      var end = dom.messageInput.value.length;
      dom.messageInput.setSelectionRange(end, end);
    }
  }

  function startEditMessage(message) {
    if (!message || message.deleted || !state.user || message.senderId !== state.user.uid) return;
    if (state.sending || !state.activeChat) return;
    if (blockIfRestricted(false)) { closeMsgMenu(); return; }
    state.replyTo = null;
    state.editing = {
      chatId: state.activeChatId,
      messageId: message.id,
      prevDraft: dom.messageInput ? dom.messageInput.value : ''
    };
    if (state.pendingFile) removeAttachment();
    closeMsgMenu();
    dom.messageInput.value = message.text || '';
    autoResize();
    renderComposerBanner();
    updateComposer();
    dom.messageInput.focus({ preventScroll: true });
    var end = dom.messageInput.value.length;
    dom.messageInput.setSelectionRange(end, end);
  }

  function cancelReply() {
    state.replyTo = null;
    renderComposerBanner();
    updateComposer();
  }

  function cancelEdit() {
    if (!state.editing) return;
    var previous = state.editing.prevDraft || '';
    state.editing = null;
    if (dom.messageInput) {
      dom.messageInput.value = previous;
      autoResize();
      dom.messageInput.focus({ preventScroll: true });
      var end = dom.messageInput.value.length;
      dom.messageInput.setSelectionRange(end, end);
    }
    renderComposerBanner();
    updateComposer();
  }

  function resetComposerModes(clearInput) {
    state.replyTo = null;
    state.editing = null;
    closeMentionPop();
    closeMsgMenu();
    renderComposerBanner();
    if (clearInput && dom.messageInput) {
      dom.messageInput.value = '';
      autoResize();
      updateComposer();
    }
  }

  function draftValueForSave() {
    if (state.editing && state.editing.chatId === state.activeChatId) return state.editing.prevDraft || '';
    return dom.messageInput ? dom.messageInput.value : '';
  }

  function renderComposerBanner() {
    var banner = dom.composerBanner;
    var input = dom.messageInput;
    if (!banner) return;
    if (state.editing) {
      var editingMessage = messageById(state.editing.messageId);
      banner.hidden = false;
      banner.className = 'composer-banner editing';
      banner.innerHTML = UI.icon('edit', 16) +
        '<div class="composer-banner-main"><span class="composer-banner-label">Редактирование</span>' +
        '<span class="composer-banner-text">' + esc(messageSummary(editingMessage)) + '</span></div>' +
        '<button class="composer-banner-close" type="button" data-action="cancel-edit" aria-label="Отменить редактирование">' + UI.icon('x', 15) + '</button>';
      if (input) input.placeholder = 'Изменить сообщение…';
      return;
    }
    if (state.replyTo) {
      banner.hidden = false;
      banner.className = 'composer-banner replying';
      banner.innerHTML = UI.icon('reply', 16) +
        '<div class="composer-banner-main"><span class="composer-banner-label">Ответ · ' + esc(state.replyTo.senderName) + '</span>' +
        '<span class="composer-banner-text">' + esc(state.replyTo.text || 'Сообщение') + '</span></div>' +
        '<button class="composer-banner-close" type="button" data-action="cancel-reply" aria-label="Отменить ответ">' + UI.icon('x', 15) + '</button>';
      if (input) input.placeholder = 'Ответить ' + (state.replyTo.senderName || '') + '…';
      return;
    }
    banner.hidden = true;
    banner.className = 'composer-banner';
    banner.innerHTML = '';
    if (input) input.placeholder = 'Написать сообщение…';
  }

  function submitEdit() {
    if (!state.editing || state.sending) return;
    if (blockIfRestricted(false)) return;
    var editing = state.editing;
    var message = messageById(editing.messageId);
    if (!message) {
      cancelEdit();
      toast(cloud.errorText({ code: 'app/message-missing' }), 'error');
      return;
    }
    var text = dom.messageInput ? dom.messageInput.value.trim() : '';
    var original = String(message.text || '').trim();
    if (!text && !message.attachment) {
      toast('Текст сообщения не может быть пустым.', 'error');
      if (dom.messageInput) dom.messageInput.focus();
      return;
    }
    if (text === original) {
      cancelEdit();
      return;
    }
    state.sending = true;
    setSendSpinner(true);
    updateComposer();
    var token = state.sessionToken;
    cloud.editMessage(editing.chatId, editing.messageId, text).then(function () {
      if (token !== state.sessionToken) return;
      if (state.editing && state.editing.messageId === editing.messageId && state.activeChatId === editing.chatId) {
        var previous = state.editing.prevDraft || '';
        state.editing = null;
        if (dom.messageInput) {
          dom.messageInput.value = previous;
          autoResize();
          dom.messageInput.focus({ preventScroll: true });
        }
        renderComposerBanner();
      }
      toast('Сообщение изменено', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    }).then(function () {
      state.sending = false;
      setSendSpinner(false);
      updateComposer();
    });
  }

  function pinMessage(message) {
    if (!state.activeChat || state.activeChat.type !== 'group' || !message || message.deleted) return;
    var chatId = state.activeChatId;
    closeMsgMenu();
    cloud.setPinned(chatId, message).then(function () {
      toast('Сообщение закреплено', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    });
  }

  function unpinMessage() {
    if (!state.activeChat || state.activeChat.type !== 'group') return;
    var chatId = state.activeChatId;
    closeMsgMenu();
    cloud.setPinned(chatId, null).then(function () {
      toast('Сообщение откреплено', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    });
  }

  function togglePinMessage(messageId) {
    var message = messageById(messageId);
    var chat = state.activeChat;
    if (!message || !chat || chat.type !== 'group') return;
    if (chat.pinned && chat.pinned.messageId === messageId) unpinMessage();
    else pinMessage(message);
  }

  function renderPinnedBanner() {
    var el = dom.pinnedBanner;
    if (!el) return;
    var chat = state.activeChat;
    if (!chat || chat.type !== 'group' || !chat.pinned || !chat.pinned.messageId) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    var pin = chat.pinned;
    el.hidden = false;
    el.innerHTML = '<button class="pinned-main" type="button" data-action="jump-message" data-msg-id="' + esc(pin.messageId) + '" title="Перейти к сообщению">' +
      '<span class="pinned-ic">' + UI.icon('pin', 15) + '</span>' +
      '<span class="pinned-info"><span class="pinned-label">Закреплено · ' + esc(pin.senderName || 'Участник') + '</span>' +
      '<span class="pinned-text">' + esc(pin.text || 'Сообщение') + '</span></span></button>' +
      '<button class="pinned-close" type="button" data-action="unpin-pinned" aria-label="Открепить сообщение" title="Открепить">' + UI.icon('x', 14) + '</button>';
  }

  function jumpToMessage(messageId) {
    if (!dom.messages || !messageId) return;
    var row = null;
    Array.prototype.forEach.call(dom.messages.querySelectorAll('.msg-row'), function (el) {
      if (!row && el.getAttribute('data-msg-id') === messageId) row = el;
    });
    if (!row) {
      toast('Сообщение не найдено в истории чата.', 'info');
      return;
    }
    state.stickToBottom = false;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('is-flash');
    void row.offsetWidth;
    row.classList.add('is-flash');
    setTimeout(function () { row.classList.remove('is-flash'); }, 1800);
  }

  /* ============================================================
     Упоминания в групповом чате
     ============================================================ */
  function closeMentionPop() {
    state.mentionState = null;
    if (dom.mentionPop) {
      dom.mentionPop.hidden = true;
      dom.mentionPop.innerHTML = '';
    }
  }

  function mentionCandidates(chat, query) {
    if (!chat || chat.type !== 'group') return [];
    var map = UI.mentionMap(state.users, chat);
    var needle = String(query || '').toLowerCase();
    return Object.keys(map).filter(function (nick) {
      return !needle || nick.indexOf(needle) === 0;
    }).sort().slice(0, 8).map(function (nick) {
      var uid = map[nick];
      var user = state.users[uid] || { uid: uid, name: 'Участник' };
      return {
        uid: uid,
        nickname: nick,
        name: user.name || 'Участник',
        photoURL: user.photoURL || '',
        online: UI.isOnline(user)
      };
    });
  }

  function renderMentionPop() {
    var pop = dom.mentionPop;
    var mention = state.mentionState;
    if (!pop) return;
    if (!mention || !mention.items.length) {
      pop.hidden = true;
      pop.innerHTML = '';
      return;
    }
    pop.hidden = false;
    pop.innerHTML = '<div class="mention-head">Упомянуть</div>' + mention.items.map(function (item, index) {
      return '<button type="button" class="mention-item' + (index === mention.index ? ' active' : '') + '" data-action="mention-pick" data-index="' + index + '" role="option" aria-selected="' + (index === mention.index ? 'true' : 'false') + '">' +
        UI.avatar(item, { size: 'sm', zoom: false }) +
        '<span class="mention-main"><span class="mention-name">' + esc(item.name) + '</span>' +
        '<span class="mention-nick">@' + esc(item.nickname) + '</span></span></button>';
    }).join('');
  }

  function detectMention() {
    if (!dom.messageInput || !state.activeChat || state.activeChat.type !== 'group' || state.editing) {
      closeMentionPop();
      return;
    }
    var input = dom.messageInput;
    var caret = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    var before = input.value.slice(0, caret);
    var match = before.match(/(^|[\s(])@([a-z0-9_]{0,19})$/);
    if (!match) {
      closeMentionPop();
      return;
    }
    var query = match[2];
    var start = caret - query.length - 1;
    var items = mentionCandidates(state.activeChat, query);
    if (!items.length) {
      closeMentionPop();
      return;
    }
    var previous = state.mentionState;
    var index = 0;
    if (previous && previous.start === start && previous.query === query) {
      index = Math.min(previous.index, items.length - 1);
    }
    state.mentionState = {
      chatId: state.activeChatId,
      start: start,
      end: caret,
      query: query,
      items: items,
      index: index
    };
    renderMentionPop();
  }

  function moveMention(delta) {
    var mention = state.mentionState;
    if (!mention || !mention.items.length) return;
    mention.index = (mention.index + delta + mention.items.length) % mention.items.length;
    renderMentionPop();
  }

  function pickMention(index) {
    var mention = state.mentionState;
    if (!mention || !dom.messageInput) return;
    var item = mention.items[typeof index === 'number' ? index : mention.index];
    if (!item) return;
    var input = dom.messageInput;
    var value = input.value;
    var insert = '@' + item.nickname + ' ';
    input.value = value.slice(0, mention.start) + insert + value.slice(mention.end);
    var caret = mention.start + insert.length;
    closeMentionPop();
    input.focus({ preventScroll: true });
    input.setSelectionRange(caret, caret);
    updateComposer();
    autoResize();
    scheduleTyping();
  }

  function collectMentions(text) {
    if (!state.activeChat || state.activeChat.type !== 'group' || !text) return [];
    var map = UI.mentionMap(state.users, state.activeChat);
    var found = [];
    var re = /(^|[\s(])@([a-z][a-z0-9_]{2,19})(?![a-z0-9_])/g;
    var match;
    while ((match = re.exec(text))) {
      var uid = map[match[2]];
      if (uid && found.indexOf(uid) === -1) found.push(uid);
    }
    return found;
  }

  function startLongPress(event) {
    if (!event || event.pointerType === 'mouse') return;
    if (event.button && event.button !== 0) return;
    var target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('button, a, audio, video, input, textarea, .msg-deleted')) return;
    var row = target.closest('.msg-row');
    if (!row) return;
    var messageId = row.getAttribute('data-msg-id');
    if (!messageId || row.classList.contains('deleted')) return;
    cancelLongPress();
    var anchor = row.querySelector('.msg-more');
    state.longPress = {
      timer: setTimeout(function () {
        var press = state.longPress;
        if (!press) return;
        press.timer = null;
        state.suppressClick = true;
        if (dom.messages) dom.messages.classList.remove('is-pressing');
        if (navigator.vibrate) {
          try { navigator.vibrate(12); } catch (error) {}
        }
        openMsgMenu(messageId, anchor || row);
        setTimeout(function () { state.suppressClick = false; }, 450);
      }, MSG_LONGPRESS),
      startX: event.clientX,
      startY: event.clientY,
      messageId: messageId
    };
    if (dom.messages) dom.messages.classList.add('is-pressing');
  }

  function moveLongPress(event) {
    var press = state.longPress;
    if (!press || !press.timer) return;
    if (Math.abs(event.clientX - press.startX) > 10 || Math.abs(event.clientY - press.startY) > 10) {
      cancelLongPress();
    }
  }

  function endLongPress() {
    var press = state.longPress;
    if (!press) return;
    if (press.timer) clearTimeout(press.timer);
    state.longPress = null;
    if (dom.messages) dom.messages.classList.remove('is-pressing');
  }

  /* ============================================================
     Отправка сообщений
     ============================================================ */
  function updateComposer() {
    if (!dom.sendBtn || !dom.messageInput) return;
    var restricted = !!myRestriction();
    var text = dom.messageInput.value.trim();
    var has = !!(text || state.pendingFile);
    var showSend = !restricted && (has || state.sending);
    dom.sendBtn.hidden = !showSend;
    dom.sendBtn.disabled = state.sending || !has;
    if (dom.micBtn) dom.micBtn.hidden = restricted || showSend;
    if (dom.charCount) {
      var length = dom.messageInput.value.length;
      if (length > 3200) {
        dom.charCount.hidden = false;
        dom.charCount.textContent = length + ' / 4000';
      } else {
        dom.charCount.hidden = true;
      }
    }
    if (state.activeChatId && !state.editing) state.drafts[state.activeChatId] = dom.messageInput.value;
  }

  function autoResize() {
    if (!dom.messageInput) return;
    dom.messageInput.style.height = 'auto';
    var height = Math.min(Math.max(dom.messageInput.scrollHeight, 38), 142);
    dom.messageInput.style.height = height + 'px';
  }

  function scheduleTyping() {
    if (!state.activeChatId || state.sending || state.editing) return;
    var now = Date.now();
    if (!state.typingActive || now - state.typingSentAt > TYPING_INTERVAL) {
      state.typingActive = true;
      state.typingSentAt = now;
      cloud.setTyping(state.activeChatId, true).catch(function () {});
    }
    if (state.typingTimer) clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(stopTyping, TYPING_IDLE);
  }

  function stopTyping() {
    if (state.typingTimer) { clearTimeout(state.typingTimer); state.typingTimer = null; }
    if (state.typingActive && state.activeChatId) {
      cloud.setTyping(state.activeChatId, false).catch(function () {});
    }
    state.typingActive = false;
    state.typingSentAt = 0;
  }

  function sendCurrentMessage() {
    if (state.sending || !state.activeChatId) return;
    if (blockIfRestricted(false)) return;
    if (state.editing && state.editing.chatId === state.activeChatId) {
      submitEdit();
      return;
    }
    var text = dom.messageInput.value.trim();
    var file = state.pendingFile;
    if (!text && !file) return;

    var chatId = state.activeChatId;
    var reply = state.replyTo && state.replyTo.chatId === chatId ? {
      messageId: state.replyTo.messageId,
      senderId: state.replyTo.senderId,
      senderName: state.replyTo.senderName,
      text: state.replyTo.text
    } : null;
    var mentions = collectMentions(text);

    state.sending = true;
    closeEmoji();
    closeSticker();
    closeMentionPop();
    updateComposer();
    setSendSpinner(true);
    var preparedFile = file;
    var previewCard = dom.attachmentPreview ? dom.attachmentPreview.querySelector('.attach-card') : null;

    var prepare = Promise.resolve(file);
    if (file && isSafeImage(file.type) && file.size <= MAX_IMAGE) {
      if (previewCard) setAttachmentStatus(previewCard, 'Готовим фото…', 4);
      prepare = compressImage(file).catch(function () { return file; });
    }

    prepare.then(function (uploadFile) {
      preparedFile = uploadFile;
      if (previewCard) setAttachmentStatus(previewCard, 'Отправка…', 8);
      return cloud.sendMessage(chatId, {
        text: text,
        file: uploadFile,
        replyTo: reply,
        mentions: mentions,
        onProgress: function (percent) {
          if (previewCard) setAttachmentStatus(previewCard, 'Отправка ' + percent + '%', percent);
        }
      });
    }).then(function () {
      if (state.activeChatId === chatId) {
        delete state.drafts[chatId];
        dom.messageInput.value = '';
        if (reply && state.replyTo && state.replyTo.chatId === chatId && state.replyTo.messageId === reply.messageId) {
          state.replyTo = null;
          renderComposerBanner();
        }
        autoResize();
      }
      if (state.pendingFile === file) {
        state.pendingFile = null;
        if (state.pendingPreviewUrl) URL.revokeObjectURL(state.pendingPreviewUrl);
        state.pendingPreviewUrl = null;
      }
      renderAttachmentPreview();
      updateComposer();
      stopTyping();
      scrollToBottom(true);
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
      if (previewCard) setAttachmentStatus(previewCard, 'Готов к отправке', 0);
    }).then(function () {
      state.sending = false;
      setSendSpinner(false);
      updateComposer();
    });
  }

  function setSendSpinner(on) {
    if (!dom.sendBtn) return;
    if (on) {
      dom.sendBtn.innerHTML = '<span class="spinner"></span>';
    } else {
      dom.sendBtn.innerHTML = UI.icon('send', 20);
    }
  }

  function setAttachmentStatus(card, text, percent) {
    if (!card) return;
    card.classList.toggle('sending', percent > 0);
    card.style.setProperty('--progress', Math.max(0, Math.min(100, percent)) + '%');
    var sub = card.querySelector('.attach-sub');
    if (sub) sub.textContent = text;
    var remove = card.querySelector('.attach-remove');
    if (remove) remove.hidden = percent > 0;
  }

  function pickAttachment(file) {
    if (!file) return;
    // Сбрасываем поле сразу: иначе после ошибки повторный выбор того же
    // файла не вызовет change.
    if (dom.fileInput) dom.fileInput.value = '';
    if (blockIfRestricted(false)) return;
    if (state.editing) {
      toast('Во время редактирования нельзя прикреплять файлы. Сохраните или отмените изменение.', 'info');
      return;
    }
    var limit = Number(cloud.maxFileSize) || MAX_FILE;
    var image = isSafeImage(file.type);
    var compressiblePhoto = image && file.type !== 'image/gif';
    if (image && file.size > MAX_IMAGE) {
      toast('Фото больше 20 МБ. Выберите фото поменьше.', 'error');
      return;
    }
    // Крупное фото не отклоняем сразу: перед отправкой оно уменьшится
    // до целевого размера (в демо — чтобы поместиться в localStorage).
    if (file.size > limit && !compressiblePhoto) {
      toast(cloud.demo
        ? 'В демо-режиме файлы до 1,5 МБ. В полной версии — до 20 МБ.'
        : 'Файл больше 20 МБ. Выберите файл поменьше.', 'error');
      return;
    }
    if (state.pendingPreviewUrl) URL.revokeObjectURL(state.pendingPreviewUrl);
    state.pendingFile = file;
    state.pendingPreviewUrl = isSafeImage(file.type) ? URL.createObjectURL(file) : null;
    renderAttachmentPreview();
    updateComposer();
    closeEmoji();
    if (dom.fileInput) dom.fileInput.value = '';
  }

  function removeAttachment() {
    if (state.sending) return;
    if (state.pendingPreviewUrl) URL.revokeObjectURL(state.pendingPreviewUrl);
    state.pendingFile = null;
    state.pendingPreviewUrl = null;
    renderAttachmentPreview();
    updateComposer();
    if (dom.fileInput) dom.fileInput.value = '';
  }

  function renderAttachmentPreview() {
    if (!dom.attachmentPreview) return;
    if (!state.pendingFile) {
      dom.attachmentPreview.hidden = true;
      dom.attachmentPreview.innerHTML = '';
      return;
    }
    var file = state.pendingFile;
    var image = isSafeImage(file.type);
    var thumb = image && state.pendingPreviewUrl
      ? '<img src="' + esc(state.pendingPreviewUrl) + '" alt="">'
      : UI.icon(image ? 'image' : 'file', 21);
    dom.attachmentPreview.hidden = false;
    dom.attachmentPreview.innerHTML = '<div class="attach-card">' +
      '<span class="attach-thumb">' + thumb + '</span>' +
      '<span class="attach-info"><span class="attach-name">' + esc(file.name || 'Файл') + '</span>' +
      '<span class="attach-sub">' + esc(UI.formatBytes(file.size)) + ' · готов к отправке</span></span>' +
      '<button class="attach-remove" type="button" data-action="remove-attachment" aria-label="Убрать файл">' + UI.icon('x', 16) + '</button>' +
      '<span class="attach-progress"></span></div>';
  }

  function clearAttachment() {
    if (state.pendingPreviewUrl) URL.revokeObjectURL(state.pendingPreviewUrl);
    state.pendingFile = null;
    state.pendingPreviewUrl = null;
    if (dom.attachmentPreview) {
      dom.attachmentPreview.hidden = true;
      dom.attachmentPreview.innerHTML = '';
    }
    if (dom.fileInput) dom.fileInput.value = '';
  }

  function isSafeImage(type) {
    return /^image\/(jpeg|jpg|png|webp|gif|avif|bmp)$/i.test(String(type || ''));
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Не удалось прочитать изображение'));
      };
      img.src = url;
    });
  }

  function canvasToFile(canvas, name, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) {
        if (!blob) { resolve(null); return; }
        // Некоторые браузеры (например, старые Safari) не умеют кодировать WebP
        // и молча возвращают PNG — подставляем правильный тип и расширение.
        var type = blob.type || 'image/webp';
        var ext = type === 'image/png' ? '.png' : (type === 'image/jpeg' ? '.jpg' : '.webp');
        var base = String(name || 'image').replace(/\.[^.]+$/, '');
        try {
          resolve(new File([blob], base + ext, { type: type, lastModified: Date.now() }));
        } catch (error) {
          resolve(blob);
        }
      }, 'image/webp', quality);
    });
  }

  function photoTargetBytes() {
    return cloud.demo ? PHOTO_TARGET_DEMO : PHOTO_TARGET_CLOUD;
  }

  function drawPhotoCanvas(img, scale) {
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  // Готовит фото к отправке: сохраняет исходник, если он небольшой и не
  // превышает PHOTO_MAX_SIDE; иначе переводит в WebP качества 0.9 и подбирает
  // максимальное разрешение, при котором файл укладывается в target
  // (размер WebP примерно пропорционален числу пикселей).
  function compressImage(file) {
    if (!isSafeImage(file.type) || file.type === 'image/gif') return Promise.resolve(file);
    var target = photoTargetBytes();
    var keepOriginal = Math.min(PHOTO_KEEP_ORIGINAL, target);
    return loadImage(file).then(function (img) {
      var iw = img.naturalWidth || img.width || 1;
      var ih = img.naturalHeight || img.height || 1;
      var longest = Math.max(iw, ih);
      var baseScale = Math.min(1, PHOTO_MAX_SIDE / longest);
      if (baseScale >= 1 && file.size <= keepOriginal) return file;
      var name = String(file.name || 'photo').replace(/\.[^.]+$/, '') + '.webp';
      var bestFit = null;     // наибольшее разрешение, уложившееся в target
      var smallest = null;    // самый лёгкий вариант, если в target не уложились
      var failedScale = 0;    // наименьший масштаб, при котором не уложились
      var attempts = 0;
      var scale = baseScale;

      function finish() {
        var out = bestFit ? bestFit.file : smallest;
        if (!out || out.size >= file.size) return file;
        return out;
      }

      function next() {
        attempts += 1;
        var canvas = drawPhotoCanvas(img, scale);
        var currentScale = scale;
        return canvasToFile(canvas, name, PHOTO_QUALITY).then(function (out) {
          if (!out || !out.size) return finish();
          if (!smallest || out.size < smallest.size) smallest = out;
          if (out.size <= target) {
            if (!bestFit || currentScale > bestFit.scale) bestFit = { file: out, scale: currentScale };
            // Если файл заметно легче цели, пробуем вернуть часть разрешения,
            // но не заходим за масштаб, который уже не поместился.
            var up = Math.sqrt(target / out.size) * 0.97;
            var limit = failedScale ? failedScale * 0.98 : baseScale;
            var candidate = Math.min(limit, currentScale * up);
            if (up >= 1.08 && candidate >= currentScale * 1.06 && attempts < 8) {
              scale = candidate;
              return next();
            }
            return finish();
          }
          failedScale = failedScale ? Math.min(failedScale, currentScale) : currentScale;
          if (bestFit) return finish();
          if (Math.max(canvas.width, canvas.height) <= 1280 || attempts >= 8) return finish();
          var ratio = Math.sqrt(target / out.size) * 0.96;
          ratio = Math.max(0.45, Math.min(0.9, ratio));
          var nextScale = currentScale * ratio;
          if (longest * nextScale < Math.min(1280, longest)) return finish();
          scale = nextScale;
          return next();
        });
      }

      return next().catch(function () { return file; });
    }).catch(function () { return file; });
  }

  /* ============================================================
     Кадрирование аватара
     ============================================================ */
  function avatarCropMetrics() {
    var crop = state.avatarCrop;
    if (!crop || !crop.img) return null;
    var iw = crop.img.naturalWidth || crop.img.width || 1;
    var ih = crop.img.naturalHeight || crop.img.height || 1;
    var swapped = crop.rotation % 180 !== 0;
    var rw = swapped ? ih : iw;
    var rh = swapped ? iw : ih;
    var cover = Math.max(CROP_SIZE / rw, CROP_SIZE / rh);
    var scale = cover * crop.zoom;
    return {
      iw: iw,
      ih: ih,
      rw: rw,
      rh: rh,
      scale: scale,
      maxX: Math.max(0, (rw * scale - CROP_SIZE) / 2),
      maxY: Math.max(0, (rh * scale - CROP_SIZE) / 2)
    };
  }

  function clampAvatarCrop() {
    var crop = state.avatarCrop;
    var m = avatarCropMetrics();
    if (!crop || !m) return;
    crop.offsetX = Math.max(-m.maxX, Math.min(m.maxX, crop.offsetX));
    crop.offsetY = Math.max(-m.maxY, Math.min(m.maxY, crop.offsetY));
  }

  function drawAvatarCrop(canvas) {
    var crop = state.avatarCrop;
    var m = avatarCropMetrics();
    if (!crop || !m || !canvas) return;
    var size = canvas.width || CROP_SIZE;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2 + crop.offsetX, size / 2 + crop.offsetY);
    ctx.rotate(crop.rotation * Math.PI / 180);
    ctx.scale(m.scale, m.scale);
    ctx.drawImage(crop.img, -m.iw / 2, -m.ih / 2, m.iw, m.ih);
    ctx.restore();
  }

  function renderAvatarCrop() {
    var canvas = $('crop-canvas');
    if (canvas) drawAvatarCrop(canvas);
    var range = $('crop-zoom');
    if (range && state.avatarCrop) range.value = String(state.avatarCrop.zoom);
  }

  function setAvatarCropZoom(value) {
    var crop = state.avatarCrop;
    if (!crop) return;
    var next = Math.max(1, Math.min(4, Math.round((Number(value) || 1) * 100) / 100));
    crop.zoom = next;
    clampAvatarCrop();
    renderAvatarCrop();
  }

  function rotateAvatarCrop() {
    var crop = state.avatarCrop;
    if (!crop) return;
    crop.rotation = (crop.rotation + 90) % 360;
    crop.offsetX = 0;
    crop.offsetY = 0;
    clampAvatarCrop();
    renderAvatarCrop();
  }

  function resetAvatarCrop() {
    var crop = state.avatarCrop;
    if (!crop) return;
    crop.zoom = 1;
    crop.rotation = 0;
    crop.offsetX = 0;
    crop.offsetY = 0;
    renderAvatarCrop();
  }

  function bindAvatarCropStage() {
    var stage = $('crop-stage');
    if (!stage) return;
    stage.addEventListener('pointerdown', function (event) {
      var crop = state.avatarCrop;
      if (!crop) return;
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      crop.dragging = true;
      crop.pointerId = event.pointerId;
      crop.startX = event.clientX;
      crop.startY = event.clientY;
      crop.startOffsetX = crop.offsetX;
      crop.startOffsetY = crop.offsetY;
      try { stage.setPointerCapture(event.pointerId); } catch (error) {}
      stage.classList.add('is-dragging');
    });
    stage.addEventListener('pointermove', function (event) {
      var crop = state.avatarCrop;
      if (!crop || !crop.dragging || event.pointerId !== crop.pointerId) return;
      var rect = stage.getBoundingClientRect();
      var k = rect.width ? CROP_SIZE / rect.width : 1;
      crop.offsetX = crop.startOffsetX + (event.clientX - crop.startX) * k;
      crop.offsetY = crop.startOffsetY + (event.clientY - crop.startY) * k;
      clampAvatarCrop();
      renderAvatarCrop();
    });
    function endDrag(event) {
      var crop = state.avatarCrop;
      if (!crop) return;
      if (event && crop.pointerId !== null && event.pointerId !== crop.pointerId) return;
      crop.dragging = false;
      crop.pointerId = null;
      stage.classList.remove('is-dragging');
    }
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    stage.addEventListener('lostpointercapture', endDrag);
    stage.addEventListener('wheel', function (event) {
      var crop = state.avatarCrop;
      if (!crop) return;
      event.preventDefault();
      setAvatarCropZoom(crop.zoom + (event.deltaY < 0 ? 0.12 : -0.12));
    }, { passive: false });
    stage.addEventListener('dblclick', function () {
      var crop = state.avatarCrop;
      if (crop) setAvatarCropZoom(crop.zoom >= 2 ? 1 : 2);
    });
  }

  function openAvatarCrop(img) {
    closeAvatarCrop(true);
    var isGroup = state.avatarTarget === 'group';
    state.avatarCrop = {
      img: img,
      zoom: 1,
      rotation: 0,
      offsetX: 0,
      offsetY: 0,
      dragging: false,
      pointerId: null,
      startX: 0,
      startY: 0,
      startOffsetX: 0,
      startOffsetY: 0
    };
    var root = $('crop-root');
    if (!root) return;
    root.innerHTML = '<div class="crop-backdrop">' +
      '<div class="crop-modal" role="dialog" aria-modal="true" aria-label="Кадрирование фото">' +
        '<header class="crop-head"><div><strong>' + (isGroup ? 'Фото группы' : 'Фото профиля') + '</strong>' +
          '<span>' + (isGroup ? 'Перетащите фото и выберите масштаб — квадрат станет обложкой группы' : 'Перетащите фото и выберите масштаб — в аватар попадёт квадрат') + '</span></div>' +
          '<button class="icon-btn" type="button" data-crop-action="cancel" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
        '<div class="crop-stage" id="crop-stage">' +
          '<canvas id="crop-canvas" width="' + CROP_SIZE + '" height="' + CROP_SIZE + '"></canvas>' +
          '<span class="crop-hint">' + UI.icon('image', 14) + ' Перетаскивайте мышью или пальцем</span>' +
        '</div>' +
        '<div class="crop-toolbar">' +
          '<button class="crop-tool" type="button" data-crop-action="zoom-out" aria-label="Уменьшить">−</button>' +
          '<input type="range" id="crop-zoom" min="1" max="4" step="0.01" value="1" aria-label="Масштаб">' +
          '<button class="crop-tool" type="button" data-crop-action="zoom-in" aria-label="Увеличить">+</button>' +
          '<span class="crop-tool-sep"></span>' +
          '<button class="crop-tool" type="button" data-crop-action="rotate" title="Повернуть на 90°" aria-label="Повернуть">' + UI.icon('rotate', 18) + '</button>' +
          '<button class="crop-tool" type="button" data-crop-action="reset" title="Сбросить" aria-label="Сбросить">' + UI.icon('refresh', 17) + '</button>' +
        '</div>' +
        '<footer class="crop-foot">' +
          '<button class="btn btn-ghost" type="button" data-crop-action="cancel">Отмена</button>' +
          '<button class="btn btn-primary" type="button" data-crop-action="apply">Готово</button>' +
        '</footer>' +
      '</div></div>';
    root.hidden = false;
    document.body.classList.add('crop-open');
    bindAvatarCropStage();
    renderAvatarCrop();
    var applyBtn = root.querySelector('[data-crop-action="apply"]');
    if (applyBtn) applyBtn.focus({ preventScroll: true });
  }

  function closeAvatarCrop(keepTarget) {
    var root = $('crop-root');
    if (state.avatarCrop) state.avatarCrop = null;
    if (!keepTarget) {
      state.avatarTarget = 'profile';
      state.avatarTargetChatId = null;
    }
    if (root) {
      root.hidden = true;
      root.innerHTML = '';
    }
    document.body.classList.remove('crop-open');
  }

  function handleCropAction(action) {
    if (!state.avatarCrop) return;
    if (action === 'cancel') {
      closeAvatarCrop();
    } else if (action === 'zoom-in') {
      setAvatarCropZoom(state.avatarCrop.zoom + 0.25);
    } else if (action === 'zoom-out') {
      setAvatarCropZoom(state.avatarCrop.zoom - 0.25);
    } else if (action === 'rotate') {
      rotateAvatarCrop();
    } else if (action === 'reset') {
      resetAvatarCrop();
    } else if (action === 'apply') {
      applyAvatarCrop();
    }
  }

  function groupAvatarDataUrl(canvas) {
    var attempts = [
      ['image/webp', .86], ['image/webp', .72],
      ['image/jpeg', .84], ['image/jpeg', .68], ['image/jpeg', .5]
    ];
    for (var i = 0; i < attempts.length; i += 1) {
      try {
        var url = canvas.toDataURL(attempts[i][0], attempts[i][1]);
        if (/^data:image\/(webp|jpeg|png);base64,/.test(url) && url.length <= 300000) return url;
      } catch (error) {}
    }
    return '';
  }

  function applyAvatarCrop() {
    var crop = state.avatarCrop;
    var canvas = $('crop-canvas');
    if (!crop || !canvas) return;
    drawAvatarCrop(canvas);
    var isGroup = state.avatarTarget === 'group';
    var targetChatId = state.avatarTargetChatId || state.activeChatId;
    var groupPhoto = '';
    if (isGroup) {
      groupPhoto = groupAvatarDataUrl(canvas);
      if (!groupPhoto || !targetChatId) {
        toast('Не удалось подготовить фото группы. Выберите другое изображение.', 'error');
        return;
      }
      closeAvatarCrop();
      cloud.updateGroup(targetChatId, { photoURL: groupPhoto }).then(function () {
        toast('Фото группы обновлено', 'success');
      }).catch(function (error) {
        toast(cloud.errorText(error), 'error');
      });
      return;
    }
    var applyBtn = document.querySelector('[data-crop-action="apply"]');
    if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = 'Готовим…'; }
    canvasToFile(canvas, 'avatar.webp', .9).then(function (out) {
      if (!out) {
        toast('Не удалось обработать фото. Попробуйте другое.', 'error');
        if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = 'Готово'; }
        return;
      }
      closeAvatarCrop();
      setAvatarDraft(out);
    }).catch(function () {
      toast('Не удалось обработать фото. Попробуйте другое.', 'error');
      if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = 'Готово'; }
    });
  }

  /* ============================================================
     Голосовые и видеосообщения
     ============================================================ */
  function recordingSupported(kind) {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof window.MediaRecorder === 'undefined') {
      toast(kind === 'video'
        ? 'Запись видео не поддерживается этим браузером.'
        : 'Запись голоса не поддерживается этим браузером.', 'error');
      return false;
    }
    return true;
  }

  function mediaErrorText(error, kind) {
    var name = error && error.name ? error.name : '';
    var device = kind === 'video' ? 'камере и микрофону' : 'микрофону';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return 'Разрешите доступ к ' + device + ' в настройках браузера и попробуйте снова.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return kind === 'video' ? 'Камера не найдена.' : 'Микрофон не найден.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return kind === 'video' ? 'Камера занята другим приложением.' : 'Микрофон занят другим приложением.';
    }
    return error && error.message ? error.message : 'Не удалось начать запись.';
  }

  function pickRecorderMime(kind) {
    if (typeof window.MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
    var list = kind === 'video'
      ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4', 'video/quicktime']
      : ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    for (var i = 0; i < list.length; i += 1) {
      if (MediaRecorder.isTypeSupported(list[i])) return list[i];
    }
    return '';
  }

  function baseMime(mime, kind) {
    var clean = String(mime || '').split(';')[0].trim().toLowerCase();
    if (clean) return clean;
    return kind === 'video' ? 'video/webm' : 'audio/webm';
  }

  function recordingFile(blob, mime, kind) {
    var type = baseMime(mime, kind);
    var ext = 'webm';
    if (type === 'audio/ogg' || type === 'video/ogg') ext = 'ogg';
    else if (type === 'audio/mp4') ext = 'm4a';
    else if (type === 'video/mp4') ext = 'mp4';
    else if (type === 'video/quicktime') ext = 'mov';
    var name = (kind === 'video' ? 'video-note.' : 'voice.') + ext;
    try {
      return new File([blob], name, { type: type, lastModified: Date.now() });
    } catch (error) {
      blob.name = name;
      return blob;
    }
  }

  function stopMediaStream(stream) {
    if (!stream || typeof stream.getTracks !== 'function') return;
    try {
      stream.getTracks().forEach(function (track) {
        try { track.stop(); } catch (error) {}
      });
    } catch (error) {}
  }

  function recordingElapsed(rec) {
    return Math.max(0, Math.floor((Date.now() - rec.startedAt) / 1000));
  }

  function updateRecordingBar() {
    var rec = state.recording;
    if (!rec || rec.type !== 'voice' || !dom.recordingBar) return;
    var time = $('rec-time');
    var label = $('rec-label');
    if (time) time.textContent = UI.formatDuration(rec.sending ? rec.duration : rec.elapsed);
    if (label) label.textContent = rec.sending ? ('Отправляем… ' + rec.progress + '%') : 'Запись голосового…';
  }

  function tickRecording() {
    var rec = state.recording;
    if (!rec || rec.sending) return;
    var elapsed = recordingElapsed(rec);
    rec.elapsed = elapsed;
    if (rec.type === 'voice') {
      updateRecordingBar();
    } else if (dom.videoRecTime) {
      dom.videoRecTime.textContent = UI.formatDuration(elapsed);
    }
    var max = rec.type === 'video' ? VIDEO_MAX_SECONDS : VOICE_MAX_SECONDS;
    if (elapsed >= max) {
      if (rec.type === 'video') stopVideoRecording();
      else stopVoiceRecording();
    }
  }

  function resetRecordingUI(skipComposer) {
    if (dom.composerWrap) {
      dom.composerWrap.classList.remove('is-recording');
      dom.composerWrap.classList.remove('is-sending-media');
    }
    if (dom.recordingBar) {
      dom.recordingBar.classList.remove('is-sending');
      dom.recordingBar.hidden = true;
      dom.recordingBar.innerHTML = '';
    }
    if (dom.videoRec) {
      dom.videoRec.classList.remove('is-sending');
      dom.videoRec.hidden = true;
    }
    if (dom.videoRecPreview) {
      try { dom.videoRecPreview.pause(); } catch (error) {}
      try { dom.videoRecPreview.srcObject = null; } catch (error) {}
    }
    if (!skipComposer) updateComposer();
  }

  function startVoiceRecording() {
    if (state.mediaBusy || state.recording || state.sending || !state.activeChatId) return;
    if (blockIfRestricted(false)) return;
    if (state.editing) {
      toast('Во время редактирования нельзя записывать голосовые. Сохраните или отмените изменение.', 'info');
      return;
    }
    if (!recordingSupported('voice')) return;
    if (state.pendingFile) {
      toast('Сначала отправьте или уберите вложение, затем запишите голосовое.', 'info');
      return;
    }
    closeEmoji();
    closeSticker();
    state.mediaBusy = true;
    var chatId = state.activeChatId;
    navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    }).then(function (stream) {
      if (!state.activeChatId || state.activeChatId !== chatId) {
        stopMediaStream(stream);
        state.mediaBusy = false;
        return;
      }
      var mime = pickRecorderMime('voice');
      var recorder = null;
      try {
        recorder = mime
          ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: VOICE_BITRATE })
          : new MediaRecorder(stream);
      } catch (firstError) {
        try {
          recorder = new MediaRecorder(stream);
        } catch (secondError) {
          stopMediaStream(stream);
          state.mediaBusy = false;
          toast('Не удалось запустить запись голоса.', 'error');
          return;
        }
      }
      var rec = {
        type: 'voice',
        chatId: chatId,
        stream: stream,
        recorder: recorder,
        chunks: [],
        mime: recorder.mimeType || mime || 'audio/webm',
        startedAt: Date.now(),
        elapsed: 0,
        duration: 0,
        progress: 0,
        timer: null,
        sending: false,
        cancelled: false
      };
      state.recording = rec;
      recorder.ondataavailable = function (event) {
        if (event.data && event.data.size) rec.chunks.push(event.data);
      };
      recorder.onerror = function () {
        if (state.recording === rec && !rec.cancelled) {
          toast('Ошибка записи. Попробуйте ещё раз.', 'error');
          cancelRecording(true);
        }
      };
      recorder.onstop = function () { finishRecorder(rec); };
      try {
        recorder.start(250);
      } catch (error) {
        stopMediaStream(stream);
        state.recording = null;
        state.mediaBusy = false;
        toast('Не удалось запустить запись голоса.', 'error');
        return;
      }
      if (dom.recordingBar) {
        dom.recordingBar.innerHTML =
          '<span class="rec-dot" aria-hidden="true"></span>' +
          '<span class="rec-time" id="rec-time">0:00</span>' +
          '<span class="rec-label" id="rec-label">Запись голосового…</span>' +
          '<span class="rec-actions">' +
            '<button class="rec-btn cancel" type="button" data-action="voice-cancel" title="Отменить" aria-label="Отменить запись">' + UI.icon('trash', 18) + '</button>' +
            '<button class="rec-btn send" type="button" data-action="voice-send" title="Отправить" aria-label="Отправить голосовое">' + UI.icon('send', 18) + '</button>' +
          '</span>';
        dom.recordingBar.hidden = false;
      }
      if (dom.composerWrap) dom.composerWrap.classList.add('is-recording');
      rec.timer = setInterval(tickRecording, 250);
    }).catch(function (error) {
      state.mediaBusy = false;
      toast(mediaErrorText(error, 'voice'), 'error');
    });
  }

  function stopVoiceRecording() {
    var rec = state.recording;
    if (!rec || rec.type !== 'voice' || rec.sending) return;
    rec.sending = true;
    rec.duration = Math.min(VOICE_MAX_SECONDS, Math.max(1, recordingElapsed(rec)));
    rec.progress = 0;
    updateRecordingBar();
    if (dom.recordingBar) dom.recordingBar.classList.add('is-sending');
    try {
      if (rec.recorder && rec.recorder.state !== 'inactive') rec.recorder.stop();
      else finishRecorder(rec);
    } catch (error) {
      finishRecorder(rec);
    }
  }

  function startVideoRecording() {
    if (state.mediaBusy || state.recording || state.sending || !state.activeChatId) return;
    if (blockIfRestricted(false)) return;
    if (state.editing) {
      toast('Во время редактирования нельзя записывать видео. Сохраните или отмените изменение.', 'info');
      return;
    }
    if (!recordingSupported('video')) return;
    closeEmoji();
    closeSticker();
    state.mediaBusy = true;
    var chatId = state.activeChatId;
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 }, aspectRatio: { ideal: 1 } },
      audio: true
    }).catch(function (error) {
      var name = error && error.name ? error.name : '';
      if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
        return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      }
      throw error;
    }).then(function (stream) {
      if (!state.activeChatId || state.activeChatId !== chatId) {
        stopMediaStream(stream);
        state.mediaBusy = false;
        return;
      }
      var hasAudio = false;
      try { hasAudio = stream.getAudioTracks().length > 0; } catch (error) {}
      var mime = pickRecorderMime('video');
      var options = { videoBitsPerSecond: VIDEO_BITRATE };
      if (hasAudio) options.audioBitsPerSecond = VOICE_BITRATE;
      var recorder = null;
      try {
        if (mime) options.mimeType = mime;
        recorder = new MediaRecorder(stream, options);
      } catch (firstError) {
        try {
          recorder = new MediaRecorder(stream);
        } catch (secondError) {
          stopMediaStream(stream);
          state.mediaBusy = false;
          toast('Не удалось запустить запись видео.', 'error');
          return;
        }
      }
      var rec = {
        type: 'video',
        chatId: chatId,
        stream: stream,
        recorder: recorder,
        chunks: [],
        mime: recorder.mimeType || mime || 'video/webm',
        startedAt: Date.now(),
        elapsed: 0,
        duration: 0,
        progress: 0,
        timer: null,
        sending: false,
        cancelled: false
      };
      state.recording = rec;
      recorder.ondataavailable = function (event) {
        if (event.data && event.data.size) rec.chunks.push(event.data);
      };
      recorder.onerror = function () {
        if (state.recording === rec && !rec.cancelled) {
          toast('Ошибка записи видео. Попробуйте ещё раз.', 'error');
          cancelRecording(true);
        }
      };
      recorder.onstop = function () { finishRecorder(rec); };
      try {
        recorder.start(250);
      } catch (error) {
        stopMediaStream(stream);
        state.recording = null;
        state.mediaBusy = false;
        toast('Не удалось запустить запись видео.', 'error');
        return;
      }
      if (dom.videoRec) dom.videoRec.classList.remove('is-sending');
      if (dom.videoRecPreview) {
        dom.videoRecPreview.srcObject = stream;
        try { dom.videoRecPreview.play().catch(function () {}); } catch (error) {}
      }
      if (dom.videoRecTime) dom.videoRecTime.textContent = '0:00';
      var hint = dom.videoRec ? dom.videoRec.querySelector('.video-rec-hint') : null;
      if (hint) hint.textContent = 'Видеосообщение';
      if (dom.videoRec) dom.videoRec.hidden = false;
      rec.timer = setInterval(tickRecording, 250);
    }).catch(function (error) {
      state.mediaBusy = false;
      toast(mediaErrorText(error, 'video'), 'error');
    });
  }

  function stopVideoRecording() {
    var rec = state.recording;
    if (!rec || rec.type !== 'video' || rec.sending) return;
    rec.sending = true;
    rec.duration = Math.min(VIDEO_MAX_SECONDS, Math.max(1, recordingElapsed(rec)));
    rec.progress = 0;
    if (dom.videoRec) dom.videoRec.classList.add('is-sending');
    if (dom.videoRecTime) dom.videoRecTime.textContent = 'Отправляем…';
    var hint = dom.videoRec ? dom.videoRec.querySelector('.video-rec-hint') : null;
    if (hint) hint.textContent = 'Готовим видео…';
    try {
      if (rec.recorder && rec.recorder.state !== 'inactive') rec.recorder.stop();
      else finishRecorder(rec);
    } catch (error) {
      finishRecorder(rec);
    }
  }

  function finishRecorder(rec) {
    if (!rec) return;
    if (rec.timer) { clearInterval(rec.timer); rec.timer = null; }
    stopMediaStream(rec.stream);
    if (rec.cancelled || state.recording !== rec) return;
    var duration = rec.duration || Math.max(1, Math.round((Date.now() - rec.startedAt) / 1000));
    if (rec.type === 'voice') duration = Math.min(VOICE_MAX_SECONDS, duration);
    else duration = Math.min(VIDEO_MAX_SECONDS, duration);
    var type = baseMime(rec.mime, rec.type);
    var blob = null;
    try { blob = new Blob(rec.chunks, { type: type }); } catch (error) { blob = null; }
    if (!blob || !blob.size) {
      toast(rec.type === 'video' ? 'Видео не записалось. Попробуйте ещё раз.' : 'Голосовое не записалось. Попробуйте ещё раз.', 'error');
      state.recording = null;
      state.mediaBusy = false;
      resetRecordingUI();
      return;
    }
    sendRecordedMedia(rec, recordingFile(blob, rec.mime, rec.type), rec.type, duration);
  }

  function sendRecordedMedia(rec, file, kind, duration) {
    if (!rec || rec.cancelled) return;
    var limit = Number(cloud && cloud.maxFileSize) || MAX_FILE;
    if (file && file.size > limit) {
      toast(cloud && cloud.demo
        ? 'В демо-режиме вложения до 1,5 МБ. Запишите сообщение покороче.'
        : 'Запись слишком большая. Попробуйте покороче.', 'error');
      if (state.recording === rec) {
        state.recording = null;
        state.mediaBusy = false;
        resetRecordingUI();
      }
      return;
    }
    rec.sending = true;
    rec.progress = 0;
    function showProgress(percent) {
      rec.progress = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
      if (state.recording !== rec) return;
      if (kind === 'voice') {
        updateRecordingBar();
      } else {
        if (dom.videoRecTime) dom.videoRecTime.textContent = 'Отправка ' + rec.progress + '%';
        var hint = dom.videoRec ? dom.videoRec.querySelector('.video-rec-hint') : null;
        if (hint) hint.textContent = 'Отправляем видеосообщение…';
      }
    }
    showProgress(1);
    cloud.sendMessage(rec.chatId, {
      file: file,
      kind: kind,
      duration: duration,
      onProgress: showProgress
    }).then(function () {
      if (state.activeChatId === rec.chatId && state.stickToBottom) scrollToBottom(true);
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    }).then(function () {
      if (state.recording === rec) {
        state.recording = null;
        state.mediaBusy = false;
        resetRecordingUI();
      }
    });
  }

  function cancelRecording(silent, skipComposer) {
    var rec = state.recording;
    if (!rec) {
      resetRecordingUI(skipComposer);
      return;
    }
    rec.cancelled = true;
    if (rec.timer) { clearInterval(rec.timer); rec.timer = null; }
    stopMediaStream(rec.stream);
    try {
      if (rec.recorder && rec.recorder.state !== 'inactive') rec.recorder.stop();
    } catch (error) {}
    state.recording = null;
    state.mediaBusy = false;
    resetRecordingUI(skipComposer);
  }

  /* ============================================================
     Эмодзи
     ============================================================ */
  function renderEmojiGrid() {
    if (dom.emojiGrid) dom.emojiGrid.innerHTML = UI.emojiGridHTML();
  }

  function toggleEmoji() {
    if (state.emojiOpen) closeEmoji();
    else openEmoji();
  }

  function openEmoji() {
    if (!dom.emojiPicker) return;
    if (blockIfRestricted(false)) return;
    closeSticker();
    state.emojiOpen = true;
    dom.emojiPicker.hidden = false;
    var btn = document.querySelector('[data-action="emoji-toggle"]');
    if (btn) btn.classList.add('active');
  }

  function closeEmoji() {
    if (!dom.emojiPicker) return;
    state.emojiOpen = false;
    dom.emojiPicker.hidden = true;
    var btn = document.querySelector('[data-action="emoji-toggle"]');
    if (btn) btn.classList.remove('active');
  }

  function insertEmoji(emoji) {
    if (!dom.messageInput) return;
    if (blockIfRestricted(false)) return;
    var input = dom.messageInput;
    var start = input.selectionStart || 0;
    var end = input.selectionEnd || 0;
    var value = input.value;
    input.value = value.slice(0, start) + emoji + value.slice(end);
    var pos = start + emoji.length;
    input.setSelectionRange(pos, pos);
    input.focus();
    updateComposer();
    autoResize();
    scheduleTyping();
  }

  /* ============================================================
     Новый чат
     ============================================================ */
  function openNewChat() {
    if (blockIfRestricted(true)) return;
    closeEmoji();
    closeSticker();
    state.newChat = {
      tab: 'direct',
      query: '',
      selected: {},
      groupName: '',
      description: '',
      busy: false
    };
    var html = '<div class="modal new-chat-modal">' +
      '<header class="modal-head"><div><div class="modal-title">Новый чат</div>' +
      '<div class="modal-sub">Личная переписка или группа</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body">' +
        '<div class="modal-tabs">' +
          '<button class="modal-tab active" type="button" data-action="new-tab" data-tab="direct">Личный чат</button>' +
          '<button class="modal-tab" type="button" data-action="new-tab" data-tab="group">Группа</button>' +
        '</div>' +
        '<div class="new-chat-search">' + UI.icon('search', 16) +
          '<input id="new-chat-search" type="search" placeholder="Найти по имени или @никнейму" autocomplete="off" aria-label="Найти человека по имени или никнейму">' +
        '</div>' +
        '<div class="group-name-field" id="group-name-field" hidden>' +
          '<div class="field"><label for="group-name">Название группы</label>' +
          '<input id="group-name" type="text" maxlength="60" placeholder="Например, «Друзья»" autocomplete="off"></div>' +
          '<div class="field"><label for="group-description">Описание <span class="field-optional">необязательно</span></label>' +
          '<textarea id="group-description" maxlength="300" rows="2" placeholder="О чём группа? Например, «Наши встречи и прогулки»"></textarea>' +
          '<span class="field-hint">До 300 символов. Участники увидят описание в информации о группе.</span></div>' +
        '</div>' +
        '<div class="new-chat-list" id="new-chat-list"></div>' +
      '</div>' +
      '<footer class="modal-foot new-chat-foot" id="new-chat-foot"></footer>' +
      '</div>';
    openModal(html, { className: 'modal-backdrop' });
    refreshNewChatList();
    updateNewChatFooter();
  }

  function otherUsers() {
    if (!state.user) return [];
    return Object.keys(state.users).map(function (uid) { return state.users[uid]; })
      .filter(function (user) { return user && user.uid !== state.user.uid; })
      .sort(function (a, b) {
        var oa = UI.isOnline(a) ? 0 : 1;
        var ob = UI.isOnline(b) ? 0 : 1;
        if (oa !== ob) return oa - ob;
        return String(a.name || '').localeCompare(String(b.name || ''), 'ru');
      });
  }

  function refreshNewChatList() {
    if (!state.newChat) return;
    var list = $('new-chat-list');
    if (!list) return;
    var query = state.newChat.query.trim().toLowerCase().replace(/^@+/, '');
    var users = otherUsers().filter(function (user) {
      if (!query) return true;
      return String(user.name || '').toLowerCase().indexOf(query) !== -1 ||
        String(user.nickname || '').toLowerCase().indexOf(query) !== -1;
    });

    if (!otherUsers().length) {
      list.innerHTML = UI.noUsersHTML();
      return;
    }
    if (!users.length) {
      list.innerHTML = '<div class="new-chat-empty"><div>' + UI.icon('search', 30) + '</div><strong>Никого не нашли</strong><p>Попробуйте другое имя или @никнейм.</p></div>';
      return;
    }
    list.innerHTML = users.map(function (user) {
      return UI.userRowHTML(user, {
        meUid: state.user.uid,
        mode: state.newChat.tab === 'group' ? 'group' : 'direct',
        selected: !!state.newChat.selected[user.uid]
      });
    }).join('');
  }

  function updateNewChatFooter() {
    var foot = $('new-chat-foot');
    if (!foot || !state.newChat) return;
    if (state.newChat.tab !== 'group') {
      foot.hidden = true;
      foot.innerHTML = '';
      return;
    }
    foot.hidden = false;
    var count = Object.keys(state.newChat.selected).filter(function (uid) { return state.newChat.selected[uid]; }).length;
    var canCreate = !!state.newChat.groupName.trim() && count > 0 && !state.newChat.busy;
    foot.innerHTML = '<span class="selected-count">Выбрано: <strong>' + count + '</strong></span>' +
      '<button class="btn btn-primary btn-sm" type="button" data-action="create-group"' + (canCreate ? '' : ' disabled') + '>' +
      (state.newChat.busy ? 'Создаём…' : 'Создать группу') + '</button>';
  }

  function setNewChatTab(tab) {
    if (!state.newChat) return;
    state.newChat.tab = tab === 'group' ? 'group' : 'direct';
    document.querySelectorAll('[data-action="new-tab"]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === state.newChat.tab);
    });
    var field = $('group-name-field');
    if (field) field.hidden = state.newChat.tab !== 'group';
    refreshNewChatList();
    updateNewChatFooter();
    if (state.newChat.tab === 'group') {
      var input = $('group-name');
      var desc = $('group-description');
      if (input) { input.value = state.newChat.groupName; setTimeout(function () { input.focus(); }, 30); }
      if (desc) desc.value = state.newChat.description || '';
    }
  }

  function findDirectChat(uid) {
    if (!state.user) return null;
    return state.chats.filter(function (chat) {
      return chat.type === 'direct' && Array.isArray(chat.members) &&
        chat.members.indexOf(state.user.uid) !== -1 && chat.members.indexOf(uid) !== -1;
    })[0] || null;
  }

  function startDirect(uid) {
    if (!uid || state.startingDirect) return;
    var existing = findDirectChat(uid);
    if (existing) {
      closeModal();
      openChat(existing.id);
      return;
    }
    if (blockIfRestricted(true)) return;
    var token = state.sessionToken;
    state.startingDirect = true;
    if (state.newChat) {
      state.newChat.busy = true;
      updateNewChatFooter();
    }
    cloud.createDirectChat(uid).then(function (chatId) {
      if (token !== state.sessionToken) return null;
      return ensureChat(chatId);
    }).then(function (chat) {
      if (!chat || token !== state.sessionToken) return;
      state.startingDirect = false;
      closeModal();
      openChat(chat.id);
    }).catch(function (error) {
      if (token !== state.sessionToken) return;
      state.startingDirect = false;
      if (state.newChat) {
        state.newChat.busy = false;
        updateNewChatFooter();
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  function createGroup() {
    if (!state.newChat || state.newChat.busy) return;
    if (blockIfRestricted(true)) return;
    var title = state.newChat.groupName.trim();
    var description = String(state.newChat.description || '').trim().slice(0, 300);
    var selected = Object.keys(state.newChat.selected).filter(function (uid) { return state.newChat.selected[uid]; });
    if (!title) { toast('Введите название группы', 'error'); return; }
    if (!selected.length) { toast('Выберите хотя бы одного участника', 'error'); return; }
    state.newChat.busy = true;
    updateNewChatFooter();
    cloud.createGroupChat(title, selected, { description: description }).then(function (chatId) {
      return ensureChat(chatId);
    }).then(function (chat) {
      closeModal();
      openChat(chat.id);
      toast('Группа создана', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
      state.newChat.busy = false;
      updateNewChatFooter();
    });
  }

  /* ============================================================
     Профиль
     ============================================================ */
  function maybePromptNickname() {
    if (state.nicknamePrompted || !state.profile || state.profile.nickname) return;
    if (state.modal) {
      if (!state.nicknameRetryTimer) {
        state.nicknameRetryTimer = setTimeout(function () {
          state.nicknameRetryTimer = null;
          maybePromptNickname();
        }, 900);
      }
      return;
    }
    state.nicknamePrompted = true;
    setTimeout(function () {
      if (state.modal || !state.profile || state.profile.nickname) return;
      openProfile({ needsNickname: true });
    }, 250);
  }

  function openProfile(options) {
    if (!state.profile) return;
    closeEmoji();
    closeSticker();
    var profile = state.profile;
    var needsNickname = !profile.nickname;
    state.profileDraft = null;
    if (state.profilePreviewUrl) { URL.revokeObjectURL(state.profilePreviewUrl); state.profilePreviewUrl = null; }
    var avatarPreview = UI.avatar(profile, { size: '2xl' });
    var nickLabel = profile.nickname ? '@' + profile.nickname : 'Никнейм не задан';
    var html = '<div class="modal narrow">' +
      '<header class="modal-head"><div><div class="modal-title">Профиль</div>' +
      '<div class="modal-sub">Как вас видят другие участники</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body">' +
        (needsNickname
          ? '<div class="profile-note">' + UI.icon('sparkles', 15) + '<span>Придумайте никнейм — по нему вас будут находить в «Новом чате». Email останется виден только вам.</span></div>'
          : '') +
        '<div class="profile-top">' +
          '<div class="profile-avatar-col">' +
            '<button class="profile-avatar-btn" type="button" data-action="profile-avatar-click" title="' + (profile.photoURL ? 'Увеличить фото' : 'Добавить фото') + '" aria-label="Фото профиля" id="profile-avatar-preview">' + avatarPreview + '</button>' +
            '<button class="profile-photo-btn" type="button" data-action="pick-avatar" title="Сменить фото" aria-label="Сменить фото">' + UI.icon('camera', 15) + '<span>Сменить фото</span></button>' +
          '</div>' +
          '<div class="profile-avatar-meta"><strong>' + esc(profile.name || 'Участник') + '</strong>' +
            '<span class="profile-role-badges" id="profile-role-badges">' + UI.roleBadgesHTML(profile.uid || (state.user && state.user.uid)) + '</span>' +
            '<span>' + esc(nickLabel) + '</span>' +
            '<span class="profile-avatar-hint" id="profile-avatar-hint">' + (profile.photoURL ? 'Нажмите на фото, чтобы увеличить' : 'Нажмите «Сменить фото», чтобы добавить') + '</span></div>' +
        '</div>' +
        '<form class="profile-form" id="profile-form">' +
          '<div class="field"><label for="profile-name">Имя</label>' +
            '<input id="profile-name" type="text" maxlength="40" value="' + esc(profile.name || '') + '" required></div>' +
          '<div class="field"><label for="profile-nickname">Никнейм</label>' +
            '<div class="nickname-field"><span aria-hidden="true">@</span>' +
            '<input id="profile-nickname" type="text" maxlength="21" value="' + esc(profile.nickname || '') + '" placeholder="nickname" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" required></div>' +
            '<span class="field-hint">По никнейму вас находят в поиске. Латинские буквы, цифры и _, от 3 до 20 символов.</span></div>' +
          '<div class="field"><label for="profile-about">О себе</label>' +
            '<textarea id="profile-about" maxlength="160" placeholder="Пара слов о себе">' + esc(profile.about || '') + '</textarea>' +
            '<span class="field-hint">До 160 символов. Видно всем, кто открыл ваш профиль.</span></div>' +
          '<div class="field"><label>Email</label><div class="profile-email" id="profile-email">' + esc(profile.email || '') + '</div>' +
            '<span class="field-hint">Виден только вам. Другие участники его не видят.</span></div>' +
          '<div class="profile-signout"><button class="btn btn-danger" type="button" data-action="sign-out">' +
            UI.icon('logout', 16) + (cloud.demo ? ' Выйти из демо' : ' Выйти из аккаунта') + '</button></div>' +
        '</form>' +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note">Имя, @никнейм и фото видны в чатах.</span>' +
        '<button class="btn btn-primary" type="submit" form="profile-form" id="profile-save">Сохранить</button></footer>' +
      '</div>';
    openModal(html);
    if (state.modal) state.modal.kind = 'profile';
    if (needsNickname) {
      setTimeout(function () {
        var nickInput = $('profile-nickname');
        if (nickInput) { nickInput.focus(); nickInput.select(); }
      }, 45);
    }
  }

  function pickAvatar() {
    state.avatarTarget = 'profile';
    state.avatarTargetChatId = null;
    if (dom.avatarInput) dom.avatarInput.click();
  }

  function pickGroupAvatar(chatId) {
    if (!chatId) return;
    state.avatarTarget = 'group';
    state.avatarTargetChatId = chatId;
    if (dom.groupAvatarInput) {
      dom.groupAvatarInput.click();
    } else {
      state.avatarTarget = 'profile';
      state.avatarTargetChatId = null;
    }
  }

  function renderProfileAvatarPreview() {
    var preview = $('profile-avatar-preview');
    if (!preview || !state.profile) return;
    var src = state.profilePreviewUrl || state.profile.photoURL || '';
    var shown = Object.assign({}, state.profile, { photoURL: src });
    preview.innerHTML = UI.avatar(shown, { size: '2xl' });
    preview.title = src ? 'Увеличить фото' : 'Добавить фото';
    var hint = $('profile-avatar-hint');
    if (hint) hint.textContent = src ? 'Нажмите на фото, чтобы увеличить' : 'Нажмите «Сменить фото», чтобы добавить';
  }

  function setAvatarDraft(file) {
    if (!file) return;
    state.profileDraft = file;
    if (state.profilePreviewUrl) URL.revokeObjectURL(state.profilePreviewUrl);
    state.profilePreviewUrl = URL.createObjectURL(file);
    renderProfileAvatarPreview();
  }

  function handleAvatarFile(file, target, chatId) {
    if (dom.avatarInput) dom.avatarInput.value = '';
    if (dom.groupAvatarInput) dom.groupAvatarInput.value = '';
    if (!file) {
      state.avatarTarget = 'profile';
      state.avatarTargetChatId = null;
      return;
    }
    var dest = target === 'group' ? 'group' : 'profile';
    var destChatId = dest === 'group' ? (chatId || state.avatarTargetChatId || state.activeChatId) : null;
    if (dest === 'group' && !destChatId) return;
    if (!isSafeImage(file.type)) {
      toast(dest === 'group'
        ? 'Для фото группы выберите изображение: JPG, PNG, WebP или GIF.'
        : 'Для аватара выберите изображение: JPG, PNG, WebP или GIF.', 'error');
      return;
    }
    if (file.size > MAX_AVATAR) {
      toast(dest === 'group' ? 'Фото группы должно быть меньше 5 МБ' : 'Фото профиля должно быть меньше 5 МБ', 'error');
      return;
    }
    loadImage(file).then(function (img) {
      state.avatarTarget = dest;
      state.avatarTargetChatId = destChatId;
      openAvatarCrop(img);
    }).catch(function () {
      state.avatarTarget = 'profile';
      state.avatarTargetChatId = null;
      toast('Не удалось прочитать изображение. Попробуйте другое фото.', 'error');
    });
  }

  function copyText(text, okMessage) {
    var value = String(text || '');
    if (!value) return;
    function done() { toast(okMessage || 'Скопировано', 'success'); }
    function fallback() {
      var area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); done(); } catch (error) { toast('Не удалось скопировать', 'error'); }
      document.body.removeChild(area);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  function saveProfile() {
    if (!state.profile) return;
    var name = $('profile-name') ? $('profile-name').value.trim() : '';
    var about = $('profile-about') ? $('profile-about').value.trim() : '';
    var nickInput = $('profile-nickname');
    var nickCheck = cloud.normalizeNickname(nickInput ? nickInput.value : '');
    if (!nickCheck.ok) {
      toast(nickCheck.error, 'error');
      if (nickInput) nickInput.focus();
      return;
    }
    if (name.length < 2) { toast('Имя должно быть не короче 2 символов', 'error'); return; }
    if (name.length > 40) { toast('Имя должно быть не длиннее 40 символов', 'error'); return; }
    var button = $('profile-save');
    if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
    var payload = { name: name, about: about, nickname: nickCheck.value };
    // Если выбран новый аватар, сохраняем его вместе с остальными полями
    // одним обновлением профиля — так никнейм и аватар применяются атомарно.
    var request = state.profileDraft
      ? cloud.uploadAvatar(state.profileDraft, function (percent) {
          if (button) button.textContent = 'Фото ' + percent + '%';
        }, payload)
      : cloud.updateProfile(payload);

    request.then(function (profile) {
      if (profile) state.profile = Object.assign({}, state.profile, profile);
      if (state.user) state.users[state.user.uid] = state.profile;
      closeModal();
      renderMe();
      renderChatList();
      renderHeader();
      if (state.newChat) refreshNewChatList();
      toast('Профиль обновлён', 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
      if (button) { button.disabled = false; button.textContent = 'Сохранить'; }
    });
  }

  /* ============================================================
     Информация о чате / о приложении / лайтбокс
     ============================================================ */
  function groupInfoSignature(chat) {
    if (!chat) return '';
    return JSON.stringify({
      title: chat.title || '',
      description: chat.description || '',
      photoURL: chat.photoURL || '',
      members: chat.members || [],
      admins: chat.admins || [],
      createdBy: chat.createdBy || ''
    });
  }

  function sortedGroupMembers(chat) {
    var admins = Array.isArray(chat.admins) ? chat.admins : [];
    return (chat.members || []).map(function (uid) {
      return state.users[uid] || { uid: uid, name: 'Участник', nickname: '', online: false };
    }).sort(function (a, b) {
      if (a.uid === chat.createdBy && b.uid !== chat.createdBy) return -1;
      if (b.uid === chat.createdBy && a.uid !== chat.createdBy) return 1;
      var aAdmin = admins.indexOf(a.uid) !== -1 ? 0 : 1;
      var bAdmin = admins.indexOf(b.uid) !== -1 ? 0 : 1;
      if (aAdmin !== bAdmin) return aAdmin - bAdmin;
      var aOnline = UI.isOnline(a) ? 0 : 1;
      var bOnline = UI.isOnline(b) ? 0 : 1;
      if (aOnline !== bOnline) return aOnline - bOnline;
      return String(a.name || '').localeCompare(String(b.name || ''), 'ru');
    });
  }

  function groupAddResults(chat, query) {
    var needle = String(query || '').trim().toLowerCase().replace(/^@+/, '');
    if (!needle) return [];
    return otherUsers().filter(function (user) {
      return String(user.name || '').toLowerCase().indexOf(needle) !== -1 ||
        String(user.nickname || '').toLowerCase().indexOf(needle) !== -1;
    }).slice(0, 12);
  }

  function groupAddListHTML(chat, info) {
    var gi = info || state.groupInfo || {};
    var query = String(gi.query || '').trim();
    if (!query) {
      return '<div class="group-add-hint">Введите имя или @никнейм, чтобы найти человека.</div>';
    }
    var members = chat.members || [];
    if (members.length >= GROUP_MAX_MEMBERS) {
      return '<div class="group-add-hint">В группе уже ' + GROUP_MAX_MEMBERS + ' участников — больше добавить нельзя.</div>';
    }
    var users = groupAddResults(chat, query);
    if (!users.length) {
      return '<div class="group-add-hint">Никого не нашли. Проверьте имя или @никнейм.</div>';
    }
    return '<div class="group-add-list">' + users.map(function (user) {
      return UI.userRowHTML(user, {
        meUid: state.user.uid,
        mode: 'add-member',
        alreadyMember: members.indexOf(user.uid) !== -1
      });
    }).join('') + '</div>';
  }

  function renderGroupAddResults() {
    var list = $('group-add-list');
    if (!list || !state.groupInfo) return;
    var chat = chatById(state.groupInfo.chatId);
    if (!chat) return;
    list.innerHTML = groupAddListHTML(chat, state.groupInfo);
  }

  function groupInfoHTML(chat, info) {
    var gi = info || state.groupInfo || {};
    var meUid = state.user.uid;
    var members = chat.members || [];
    var admins = Array.isArray(chat.admins) ? chat.admins : [];
    var isCreator = chat.createdBy === meUid;
    var isAdmin = admins.indexOf(meUid) !== -1;
    var canManage = isCreator || isAdmin;
    var editing = !!(gi.editing && isCreator);
    var busy = !!gi.busy;
    var countLabel = members.length + ' ' + UI.plural(members.length, ['участник', 'участника', 'участников']);
    var titleDraft = editing && gi.titleDraft != null ? gi.titleDraft : (chat.title || '');
    var descDraft = editing && gi.descriptionDraft != null ? gi.descriptionDraft : (chat.description || '');

    var avatarBlock = isCreator
      ? '<div class="group-avatar-edit">' + UI.groupAvatar(chat, { size: 'xl', zoom: false }) +
          '<button class="group-avatar-btn" type="button" data-action="group-avatar-change" title="Сменить фото группы" aria-label="Сменить фото группы">' + UI.icon('camera', 16) + '</button>' +
        '</div>'
      : UI.groupAvatar(chat, { size: 'xl' });

    var descriptionBlock;
    if (editing) {
      descriptionBlock = '<form class="group-edit-form" id="group-edit-form" autocomplete="off">' +
        '<div class="field"><label for="group-edit-title">Название группы</label>' +
          '<input id="group-edit-title" type="text" maxlength="60" value="' + esc(titleDraft) + '" placeholder="Название группы" required' + (busy ? ' disabled' : '') + '></div>' +
        '<div class="field"><label for="group-edit-description">Описание <span class="field-optional">необязательно</span></label>' +
          '<textarea id="group-edit-description" maxlength="300" rows="3" placeholder="О чём группа?"' + (busy ? ' disabled' : '') + '>' + esc(descDraft) + '</textarea>' +
          '<span class="field-hint">До 300 символов.</span></div>' +
        '<div class="group-edit-actions">' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="group-edit-cancel"' + (busy ? ' disabled' : '') + '>Отмена</button>' +
          '<button class="btn btn-primary btn-sm" type="submit"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Сохраняем…' : 'Сохранить') + '</button>' +
        '</div></form>';
    } else {
      var hasDesc = !!(chat.description && chat.description.trim());
      descriptionBlock = '<div class="group-info-desc">' +
        '<div class="group-info-desc-head"><span class="info-section-title">Описание</span>' +
          (isCreator ? '<button class="link-btn" type="button" data-action="group-edit-start">' + UI.icon('edit', 13) + ' Редактировать</button>' : '') +
        '</div>' +
        '<p class="group-info-desc-text' + (hasDesc ? '' : ' is-empty') + '">' + (hasDesc ? esc(chat.description) : 'Описание пока не добавлено.') + '</p>' +
      '</div>';
    }

    var memberRows = sortedGroupMembers(chat).map(function (user) {
      return UI.groupMemberRowHTML(user, { meUid: meUid, createdBy: chat.createdBy, admins: admins });
    }).join('');

    var addBlock = '';
    if (canManage) {
      var full = members.length >= GROUP_MAX_MEMBERS;
      addBlock = '<div class="group-add">' +
        '<div class="info-section-title group-add-title">Добавить участника' + (full ? '<span class="group-full-badge">уже 50</span>' : '') + '</div>' +
        '<div class="group-add-search">' + UI.icon('search', 15) +
          '<input id="group-add-search" type="search" placeholder="Имя или @никнейм" autocomplete="off" aria-label="Найти участника для добавления" value="' + esc(gi.query || '') + '"' + (full ? ' disabled' : '') + '>' +
        '</div>' +
        '<div class="group-add-results" id="group-add-list">' + groupAddListHTML(chat, gi) + '</div>' +
      '</div>';
    }

    var footerActions;
    if (isCreator) {
      footerActions = '<div class="group-danger-zone">' +
        '<div class="group-danger-text"><strong>Удалить группу</strong><span>Группа и все её сообщения исчезнут у всех участников. Это действие нельзя отменить.</span></div>' +
        '<button class="btn btn-danger btn-sm" type="button" data-action="group-delete"' + (busy ? ' disabled' : '') + '>' + UI.icon('trash', 14) + ' Удалить группу</button>' +
      '</div>';
    } else {
      footerActions = '<div class="group-leave-zone">' +
        '<button class="btn btn-danger-outline btn-sm" type="button" data-action="group-leave"' + (busy ? ' disabled' : '') + '>' + UI.icon('logout', 14) + ' Выйти из группы</button>' +
        (isAdmin
          ? '<span class="group-role-note">Вы администратор группы: можете удалять участников и их сообщения. Менять название, фото и удалять группу может только создатель.</span>'
          : '') +
      '</div>';
    }

    var roleLine = isCreator ? 'вы создатель' : (isAdmin ? 'вы администратор' : '');

    return '<div class="modal narrow group-info-modal">' +
      '<header class="modal-head"><div><div class="modal-title">О группе</div>' +
      '<div class="modal-sub">' + esc(countLabel + (roleLine ? ' · ' + roleLine : '')) + '</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body group-info-body">' +
        '<div class="info-hero group-info-hero">' + avatarBlock +
          '<h3>' + esc(chat.title || 'Группа') + '</h3>' +
          '<p>' + esc(countLabel) + '</p></div>' +
        descriptionBlock +
        '<div class="info-section-title">Участники <span class="group-count-badge">' + members.length + '</span></div>' +
        '<div class="member-list group-member-list">' + memberRows + '</div>' +
        (isCreator ? '<div class="group-role-note group-role-note-creator">Вы создатель: можете менять название, описание и фото, назначать администраторов и удалять участников.</div>' : '') +
        addBlock +
        footerActions +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note">' + (isCreator ? 'Только создатель может переименовать или удалить группу.' : 'Выйти из группы можно в любой момент.') + '</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
      '</div>';
  }

  function refreshGroupInfoModal() {
    if (!state.groupInfo || !state.modal || state.modal.type !== 'modal') return;
    var chat = chatById(state.groupInfo.chatId);
    if (!chat || chat.type !== 'group') {
      closeModal();
      return;
    }
    var backdrop = state.modal.element;
    if (!backdrop) return;
    var active = document.activeElement;
    var focusId = active && active.id ? active.id : '';
    var selectionStart = null;
    var selectionEnd = null;
    if (focusId) {
      try {
        if (typeof active.selectionStart === 'number') {
          selectionStart = active.selectionStart;
          selectionEnd = active.selectionEnd;
        }
      } catch (error) {}
    }
    var oldBody = backdrop.querySelector('.modal-body');
    var scrollTop = oldBody ? oldBody.scrollTop : 0;
    backdrop.innerHTML = groupInfoHTML(chat, state.groupInfo);
    var newBody = backdrop.querySelector('.modal-body');
    if (newBody) newBody.scrollTop = scrollTop;
    state.groupInfo.signature = groupInfoSignature(chat);
    if (focusId) {
      var next = document.getElementById(focusId);
      if (next && !next.disabled) {
        try {
          next.focus({ preventScroll: true });
          if (selectionStart !== null) next.setSelectionRange(selectionStart, selectionEnd);
        } catch (error) {}
      }
    }
  }

  function syncGroupInfoFromChats() {
    if (!state.groupInfo) return;
    if (!state.modal || state.modal.type !== 'modal') {
      state.groupInfo = null;
      return;
    }
    var chat = chatById(state.groupInfo.chatId);
    if (!chat || chat.type !== 'group') {
      closeModal();
      return;
    }
    if (state.groupInfo.editing || state.groupInfo.busy) return;
    if (groupInfoSignature(chat) === state.groupInfo.signature) return;
    refreshGroupInfoModal();
  }

  function groupEditStart() {
    if (!state.groupInfo) return;
    var chat = chatById(state.groupInfo.chatId);
    if (!chat || !state.user || chat.createdBy !== state.user.uid) return;
    state.groupInfo.editing = true;
    state.groupInfo.titleDraft = chat.title || '';
    state.groupInfo.descriptionDraft = chat.description || '';
    refreshGroupInfoModal();
    var input = $('group-edit-title');
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
    }
  }

  function groupEditCancel() {
    if (!state.groupInfo || state.groupInfo.busy) return;
    state.groupInfo.editing = false;
    state.groupInfo.titleDraft = '';
    state.groupInfo.descriptionDraft = '';
    refreshGroupInfoModal();
  }

  function saveGroupEdit() {
    if (!state.groupInfo || !state.modal) return;
    var gi = state.groupInfo;
    if (gi.busy) return;
    var chat = chatById(gi.chatId);
    if (!chat || !state.user || chat.createdBy !== state.user.uid) return;
    var titleInput = $('group-edit-title');
    var descInput = $('group-edit-description');
    var title = (titleInput ? titleInput.value : gi.titleDraft || '').trim();
    var description = (descInput ? descInput.value : gi.descriptionDraft || '').trim();
    gi.titleDraft = titleInput ? titleInput.value : gi.titleDraft;
    gi.descriptionDraft = descInput ? descInput.value : gi.descriptionDraft;
    if (!title || title.length > 60) {
      toast(cloud.errorText({ code: 'app/group-title' }), 'error');
      if (titleInput) titleInput.focus();
      return;
    }
    if (description.length > 300) {
      toast(cloud.errorText({ code: 'app/group-description' }), 'error');
      if (descInput) descInput.focus();
      return;
    }
    if (title === (chat.title || '') && description === (chat.description || '')) {
      gi.editing = false;
      gi.titleDraft = '';
      gi.descriptionDraft = '';
      refreshGroupInfoModal();
      return;
    }
    gi.busy = true;
    refreshGroupInfoModal();
    var chatId = gi.chatId;
    cloud.updateGroup(chatId, { title: title, description: description }).then(function () {
      if (!state.groupInfo || state.groupInfo.chatId !== chatId) return;
      state.groupInfo.busy = false;
      state.groupInfo.editing = false;
      state.groupInfo.titleDraft = '';
      state.groupInfo.descriptionDraft = '';
      refreshGroupInfoModal();
      toast('Информация о группе обновлена', 'success');
    }).catch(function (error) {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        refreshGroupInfoModal();
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  function groupToggleAdmin(uid, makeAdmin) {
    if (!state.groupInfo || !state.user || !uid) return;
    var gi = state.groupInfo;
    if (gi.busy) return;
    var chat = chatById(gi.chatId);
    if (!chat || chat.type !== 'group' || chat.createdBy !== state.user.uid) return;
    if (uid === chat.createdBy || (chat.members || []).indexOf(uid) === -1) return;
    gi.busy = true;
    var chatId = gi.chatId;
    function finish(error) {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        refreshGroupInfoModal();
      }
      if (error) toast(cloud.errorText(error), 'error');
      else toast(makeAdmin ? 'Права администратора выданы' : 'Права администратора сняты', 'success');
    }
    cloud.setGroupAdmin(chatId, uid, !!makeAdmin).then(function () { finish(null); }).catch(finish);
  }

  function groupRemoveMember(uid) {
    if (!state.groupInfo || !state.user || !uid) return;
    var gi = state.groupInfo;
    if (gi.busy) return;
    var chat = chatById(gi.chatId);
    if (!chat || chat.type !== 'group') return;
    var meUid = state.user.uid;
    var admins = Array.isArray(chat.admins) ? chat.admins : [];
    var viewerIsCreator = chat.createdBy === meUid;
    var viewerIsAdmin = admins.indexOf(meUid) !== -1;
    if (!viewerIsCreator && !viewerIsAdmin) return;
    if (uid === chat.createdBy) return;
    if (!viewerIsCreator && admins.indexOf(uid) !== -1) {
      toast(cloud.errorText({ code: 'app/group-forbidden' }), 'error');
      return;
    }
    var target = state.users[uid] || { name: 'Участник' };
    var chatTitle = chat.title || 'Группа';
    if (uid === meUid) {
      groupLeave();
      return;
    }
    if (!window.confirm('Удалить ' + (target.name || 'участника') + ' из группы «' + chatTitle + '»?\nУчастник потеряет доступ к переписке.')) return;
    gi.busy = true;
    var chatId = gi.chatId;
    cloud.removeGroupMember(chatId, uid).then(function () {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        refreshGroupInfoModal();
      }
      toast('Участник удалён из группы', 'success');
    }).catch(function (error) {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        refreshGroupInfoModal();
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  function groupAddMember(uid) {
    if (!state.groupInfo || !state.user || !uid) return;
    var gi = state.groupInfo;
    if (gi.busy) return;
    var chat = chatById(gi.chatId);
    if (!chat || chat.type !== 'group') return;
    var admins = Array.isArray(chat.admins) ? chat.admins : [];
    if (chat.createdBy !== state.user.uid && admins.indexOf(state.user.uid) === -1) return;
    var members = chat.members || [];
    if (members.indexOf(uid) !== -1) return;
    if (members.length >= GROUP_MAX_MEMBERS) {
      toast(cloud.errorText({ code: 'app/group-full' }), 'error');
      return;
    }
    gi.busy = true;
    var chatId = gi.chatId;
    cloud.addGroupMember(chatId, uid).then(function () {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        state.groupInfo.query = '';
        refreshGroupInfoModal();
        var search = $('group-add-search');
        if (search && !search.disabled) search.focus({ preventScroll: true });
      }
      toast('Участник добавлен в группу', 'success');
    }).catch(function (error) {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        refreshGroupInfoModal();
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  function groupLeave() {
    if (!state.groupInfo || !state.user) return;
    var gi = state.groupInfo;
    if (gi.busy) return;
    var chat = chatById(gi.chatId);
    if (!chat || chat.type !== 'group') return;
    if (chat.createdBy === state.user.uid) return;
    var chatId = gi.chatId;
    if (!window.confirm('Выйти из группы «' + (chat.title || 'Группа') + '»?\nВы перестанете получать сообщения этой группы.')) return;
    gi.busy = true;
    cloud.leaveGroup(chatId).then(function () {
      if (state.groupInfo && state.groupInfo.chatId === chatId) closeModal();
      if (state.activeChatId === chatId) closeChat();
      toast('Вы вышли из группы', 'success');
    }).catch(function (error) {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        refreshGroupInfoModal();
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  function groupDelete() {
    if (!state.groupInfo || !state.user) return;
    var gi = state.groupInfo;
    if (gi.busy) return;
    var chat = chatById(gi.chatId);
    if (!chat || chat.type !== 'group' || chat.createdBy !== state.user.uid) return;
    var chatId = gi.chatId;
    if (!window.confirm('Удалить группу «' + (chat.title || 'Группа') + '» навсегда?\nВсе сообщения и файлы исчезнут у всех участников. Это действие нельзя отменить.')) return;
    gi.busy = true;
    cloud.deleteGroup(chatId).then(function () {
      if (state.groupInfo && state.groupInfo.chatId === chatId) closeModal();
      if (state.activeChatId === chatId) closeChat();
      toast('Группа удалена', 'success');
    }).catch(function (error) {
      if (state.groupInfo && state.groupInfo.chatId === chatId) {
        state.groupInfo.busy = false;
        refreshGroupInfoModal();
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  function openChatInfo() {
    if (!state.activeChat || !state.user) return;
    closeEmoji();
    closeSticker();
    closeMsgMenu();
    closeMentionPop();
    var chat = state.activeChat;
    var meUid = state.user.uid;
    var html;
    if (chat.type === 'group') {
      var info = {
        chatId: chat.id,
        query: '',
        editing: false,
        busy: false,
        titleDraft: '',
        descriptionDraft: '',
        signature: groupInfoSignature(chat)
      };
      html = groupInfoHTML(chat, info);
      openModal(html);
      if (state.modal) state.modal.kind = 'group-info';
      state.groupInfo = info;
      return;
    }
    var peer = UI.peerOf(chat, state.users, meUid) || { name: 'Диалог', about: '', online: false };
    html = '<div class="modal narrow">' +
      '<header class="modal-head"><div><div class="modal-title">Собеседник</div>' +
      '<div class="modal-sub">Личный чат</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body">' +
        '<div class="info-hero">' + UI.avatarWrap(peer, { size: '2xl', online: UI.isOnline(peer) }) +
          '<h3>' + esc(peer.name || 'Диалог') + '</h3>' +
          '<div class="info-hero-roles" id="chat-info-role-badges">' + UI.roleBadgesHTML(peer.uid) + '</div>' +
          '<p>' + esc(UI.presenceText(peer)) + '</p></div>' +
        '<div class="info-about">' + esc(peer.about || 'Пока без описания.') + '</div>' +
        '<div class="info-section-title">Аккаунт</div>' +
        '<div class="about-item">' + UI.icon('user', 18) + '<div><strong>' + esc(peer.nickname ? '@' + peer.nickname : 'Никнейм не указан') + '</strong><span>Никнейм для поиска в Илюстограме</span></div></div>' +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note">Сообщения видят только вы двое.</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
      '</div>';
    openModal(html);
    if (state.modal) {
      state.modal.kind = 'chat-info';
      state.modal.chatId = chat.id;
    }
  }

  function openAbout() {
    closeEmoji();
    closeSticker();
    var html = '<div class="modal narrow">' +
      '<header class="modal-head"><div><div class="modal-title">О приложении</div>' +
      '<div class="modal-sub">Мессенджер для своих</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body">' +
        '<div class="about-hero"><span class="brand-mark"><img src="icons/icon-192.png" alt="Илюстограм" width="54" height="54"></span>' +
          '<div><h3>Илюстограм</h3><p>Мессенджер для своих</p></div></div>' +
        '<div class="about-list">' +
          '<div class="about-item">' + UI.icon('chat', 18) + '<div><strong>Личные и групповые чаты</strong><span>Общайтесь один на один или собирайте группы до 50 человек.</span></div></div>' +
          '<div class="about-item">' + UI.icon('image', 18) + '<div><strong>Фото и файлы</strong><span>Отправляйте изображения и документы до 20 МБ. Фото сохраняют высокое качество: до 4096 px, большие сжимаются автоматически.</span></div></div>' +
          '<div class="about-item">' + UI.icon('bookmark', 18) + '<div><strong>Избранное</strong><span>Сохраняйте сообщения и ведите личные заметки — их видите только вы.</span></div></div>' +
          '<div class="about-item">' + UI.icon('check', 18) + '<div><strong>Онлайн и прочитано</strong><span>Видно, кто в сети, кто печатает и прочитано ли сообщение.</span></div></div>' +
          '<div class="about-item">' + UI.icon('shield', 18) + '<div><strong>Только участники</strong><span>Доступ к чатам и файлам открыт только их участникам.</span></div></div>' +
        '</div>' +
        '<p class="about-footer">Горячие клавиши: Enter — отправить, Shift+Enter — новая строка, Esc — закрыть окно.' +
          (cloud.demo ? ' Сейчас открыт демо-режим: данные хранятся только в этом браузере.' : '') + '</p>' +
        (cloud.demo ? '<div class="setup-actions"><button class="btn btn-ghost btn-sm" type="button" data-action="reset-demo">Сбросить демо-данные</button></div>' : '') +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note">Сделано для близких разговоров.</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
      '</div>';
    openModal(html);
  }

  function openLightbox(src, name, options) {
    if (!/^(https?:\/\/|data:image\/|blob:)/i.test(String(src || ''))) return;
    closeLightbox();
    var opts = options || {};
    var videoSrc = opts.video && /^(blob:|https?:\/\/|data:video\/)/i.test(String(opts.video)) ? String(opts.video) : '';
    var el = document.createElement('div');
    el.className = 'lightbox' + (opts.avatar ? ' is-avatar' : '') + (opts.sticker ? ' is-sticker' : '');
    el.innerHTML = '<button class="lightbox-close" type="button" aria-label="Закрыть">' + UI.icon('x', 21) + '</button>' +
      (videoSrc
        ? '<video class="lightbox-video" src="' + esc(videoSrc) + '" poster="' + esc(src) + '" autoplay loop muted playsinline controls></video>'
        : '<img src="' + esc(src) + '" alt="' + esc(name || 'Фото') + '">') +
      '<div class="lightbox-name">' + esc(name || '') + '</div>';
    document.body.appendChild(el);
    if (videoSrc) startPlayback(el);
    state.lightbox = { element: el, previousFocus: document.activeElement };
    el.addEventListener('click', function (event) {
      if (event.target === el || event.target.closest('.lightbox-close')) closeLightbox();
    });
    setTimeout(function () {
      var btn = el.querySelector('.lightbox-close');
      if (btn) btn.focus();
    }, 20);
  }

  function closeLightbox() {
    var lb = state.lightbox;
    if (!lb) return;
    state.lightbox = null;
    if (lb.element) {
      var video = lb.element.querySelector('video');
      if (video) { try { video.pause(); } catch (error) {} }
    }
    if (lb.element && lb.element.parentNode) lb.element.parentNode.removeChild(lb.element);
    if (lb.previousFocus && typeof lb.previousFocus.focus === 'function') {
      try { lb.previousFocus.focus({ preventScroll: true }); } catch (error) {}
    }
  }

  /* ============================================================
     Админ-панель
     ============================================================ */
  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('Не удалось прочитать файл')); };
      reader.readAsDataURL(blob);
    });
  }

  function stickerDataUrl(img, iw, ih, size, quality) {
    var canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext('2d');
    if (!ctx) return Promise.reject(new Error('Нет canvas'));
    var scale = Math.min(size / iw, size / ih);
    var w = Math.max(1, Math.round(iw * scale));
    var h = Math.max(1, Math.round(ih * scale));
    if (ctx.imageSmoothingEnabled !== undefined) ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h);
    return canvasToFile(canvas, 'sticker.webp', quality).then(function (out) {
      if (!out) throw new Error('Не удалось обработать картинку');
      return blobToDataUrl(out);
    });
  }

  function prepareStickerFile(file) {
    if (!file) return Promise.reject(new Error('Нет файла'));
    var type = String(file.type || '').toLowerCase();
    if (/^video\//.test(type)) return prepareVideoSticker(file);
    if (file.size > 8 * 1024 * 1024) return Promise.reject(new Error('Файл слишком большой'));
    if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return Promise.reject(new Error('Неподходящий формат'));
    var base = String(file.name || 'Стикер').replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim().slice(0, 40) || 'Стикер';
    if (type === 'image/gif') {
      if (file.size > 120000) return Promise.reject(new Error('GIF слишком большой'));
      return blobToDataUrl(file).then(function (url) {
        if (!/^data:image\/gif[;,]/.test(url) || url.length > STICKER_URL_MAX) throw new Error('GIF слишком большой');
        return { name: base, url: url, contentType: 'image/gif', size: url.length };
      });
    }
    return loadImage(file).then(function (img) {
      var iw = img.naturalWidth || img.width;
      var ih = img.naturalHeight || img.height;
      if (!iw || !ih) throw new Error('Не удалось прочитать картинку');
      // Пробуем несколько размеров и качеств: стикер должен уместиться
      // в документ Firestore (лимит 1 МиБ на документ вместе с остальными стикерами).
      var attempts = [
        [256, 0.9], [256, 0.76], [256, 0.6],
        [200, 0.8], [160, 0.8], [128, 0.78], [96, 0.75]
      ];
      var index = 0;
      function tryNext() {
        if (index >= attempts.length) return Promise.reject(new Error('Картинка слишком большая'));
        var attempt = attempts[index];
        index += 1;
        return stickerDataUrl(img, iw, ih, attempt[0], attempt[1]).then(function (url) {
          if (!/^data:image\/(png|jpeg|webp)[;,]/.test(url)) throw new Error('Неподходящий формат');
          if (url.length > STICKER_URL_MAX) return tryNext();
          var match = /^data:(image\/[a-z]+)/.exec(url);
          return { name: base, url: url, contentType: match ? match[1] : 'image/webp', size: url.length };
        });
      }
      return tryNext();
    });
  }

  /* ===== Видео-стикеры: обработка видео в браузере ===== */

  function pickStickerRecorderMime() {
    if (typeof window.MediaRecorder === 'undefined') return '';
    // Сначала MP4 (H.264) — он воспроизводится и в Safari на iPhone,
    // потом WebM (VP9/VP8) — запасной вариант для остальных браузеров.
    var candidates = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    for (var i = 0; i < candidates.length; i += 1) {
      try {
        if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (error) { /* пробуем следующий */ }
    }
    return '';
  }

  function loadStickerVideo(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var video = document.createElement('video');
      var done = false;
      var timer = setTimeout(function () { fail(); }, 15000);
      function finish() {
        clearTimeout(timer);
      }
      function fail() {
        if (done) return;
        done = true;
        finish();
        try { URL.revokeObjectURL(url); } catch (error) {}
        reject(new Error('Не удалось прочитать видео'));
      }
      video.preload = 'auto';
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.addEventListener('error', fail);
      video.addEventListener('loadeddata', function () {
        if (done) return;
        if (!video.videoWidth || !video.videoHeight) { fail(); return; }
        done = true;
        finish();
        resolve({ video: video, url: url });
      });
      video.src = url;
      try { video.load(); } catch (error) {}
    });
  }

  function seekStickerVideo(video, time) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = null;
      function seekDone() {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        video.removeEventListener('seeked', seekDone);
        resolve();
      }
      timer = setTimeout(seekDone, 900);
      try {
        if (Math.abs((Number(video.currentTime) || 0) - time) < 0.02) { seekDone(); return; }
        video.addEventListener('seeked', seekDone);
        video.currentTime = time;
      } catch (error) {
        seekDone();
      }
    });
  }

  // Рисует кадр видео квадратом «по центру» (лишние края обрезаются).
  function drawStickerVideoFrame(ctx, video, size) {
    var vw = video.videoWidth || 0;
    var vh = video.videoHeight || 0;
    if (!vw || !vh) return false;
    var scale = Math.max(size / vw, size / vh);
    var w = vw * scale;
    var h = vh * scale;
    if (ctx.imageSmoothingEnabled !== undefined) ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, (size - w) / 2, (size - h) / 2, w, h);
    return true;
  }

  function stickerVideoPoster(video) {
    var attempts = [[STICKER_VIDEO_POSTER_SIZE, 0.86], [220, 0.8], [180, 0.76], [140, 0.72]];
    var index = 0;
    function tryNext() {
      if (index >= attempts.length) return Promise.reject(new Error('Не удалось сделать обложку стикера'));
      var attempt = attempts[index];
      index += 1;
      var size = attempt[0];
      var canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      var ctx = canvas.getContext('2d');
      if (!ctx) return Promise.reject(new Error('Нет canvas'));
      drawStickerVideoFrame(ctx, video, size);
      return canvasToFile(canvas, 'sticker-poster.webp', attempt[1]).then(function (out) {
        if (!out) throw new Error('Не удалось обработать картинку');
        return blobToDataUrl(out);
      }).then(function (url) {
        if (!/^data:image\/(png|jpeg|webp)[;,]/.test(url)) return tryNext();
        if (url.length > STICKER_URL_MAX) return tryNext();
        return url;
      });
    }
    return tryNext();
  }

  // Перерисовывает видео на квадратный canvas и записывает его заново
  // без звука: короткий лёгкий ролик, который помещается в Firestore.
  function recordStickerVideo(video, clipDuration, mime) {
    return new Promise(function (resolve, reject) {
      var canvas = document.createElement('canvas');
      canvas.width = STICKER_VIDEO_SIZE;
      canvas.height = STICKER_VIDEO_SIZE;
      var ctx = canvas.getContext('2d');
      if (!ctx || typeof canvas.captureStream !== 'function') {
        reject(new Error('Браузер не умеет создавать видео-стикеры'));
        return;
      }
      var stream;
      var videoTrack = null;
      var manualFrames = false;
      try {
        // Рисуем кадры вручную через requestFrame (режим captureStream(0)):
        // так запись идёт даже если вкладка не перерисовывается (например,
        // свернута или в фоне). Если браузер не умеет requestFrame —
        // обычный автоматический захват с частотой кадров.
        stream = canvas.captureStream(0);
        videoTrack = stream.getVideoTracks ? (stream.getVideoTracks()[0] || null) : null;
        manualFrames = !!(videoTrack && typeof videoTrack.requestFrame === 'function');
        if (!manualFrames) {
          try { stream.getTracks().forEach(function (track) { track.stop(); }); } catch (e) {}
          stream = canvas.captureStream(STICKER_VIDEO_FPS);
        }
      } catch (error) {
        reject(new Error('Браузер не умеет создавать видео-стикеры'));
        return;
      }
      var recorder;
      try {
        recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: STICKER_VIDEO_BITRATE });
      } catch (error) {
        try {
          recorder = new MediaRecorder(stream);
        } catch (error2) {
          try { stream.getTracks().forEach(function (track) { track.stop(); }); } catch (e) {}
          reject(new Error('Браузер не умеет создавать видео-стикеры'));
          return;
        }
      }
      // Тип записанного ролика определяем по фактическому MIME рекордера:
      // если браузер не поддержал выбранный формат и включил свой обычный,
      // файл всё равно получит правильный тип.
      var actualMime = String(recorder.mimeType || mime || '').toLowerCase();
      var baseType = /mp4/i.test(actualMime) ? 'video/mp4' : (/webm/i.test(actualMime) ? 'video/webm' : '');
      var chunks = [];
      var finished = false;
      var drawTimer = null;
      var checkTimer = null;

      function cleanupTimers() {
        if (drawTimer) { clearInterval(drawTimer); drawTimer = null; }
        if (checkTimer) { clearTimeout(checkTimer); checkTimer = null; }
      }
      function stopTracks() {
        try { stream.getTracks().forEach(function (track) { track.stop(); }); } catch (error) {}
      }
      function fail(error) {
        if (finished) return;
        finished = true;
        cleanupTimers();
        try { if (recorder.state !== 'inactive') recorder.stop(); } catch (e) {}
        stopTracks();
        try { video.pause(); } catch (e) {}
        reject(error instanceof Error ? error : new Error('Не удалось записать видео'));
      }
      function draw() {
        if (!ctx || video.readyState < 2) return;
        drawStickerVideoFrame(ctx, video, STICKER_VIDEO_SIZE);
        if (manualFrames && videoTrack) {
          try { videoTrack.requestFrame(); } catch (error) {}
        }
      }
      function finish() {
        if (finished) return;
        cleanupTimers();
        try { video.pause(); } catch (error) {}
        try {
          if (recorder.state !== 'inactive') recorder.stop();
          else fail(new Error('Не удалось записать видео'));
        } catch (error) {
          fail(error);
        }
      }

      recorder.ondataavailable = function (event) {
        if (event.data && event.data.size) chunks.push(event.data);
      };
      recorder.onerror = function () { fail(new Error('Не удалось записать видео')); };
      recorder.onstop = function () {
        stopTracks();
        if (finished) return;
        finished = true;
        cleanupTimers();
        if (!baseType) { reject(new Error('Неподходящий формат видео')); return; }
        var blob = null;
        try { blob = new Blob(chunks, { type: baseType }); } catch (error) { blob = null; }
        if (!blob || !blob.size) { reject(new Error('Не удалось записать видео')); return; }
        if (blob.size > STICKER_VIDEO_MAX_BYTES) { reject(new Error('Видео-стикер получился слишком большим')); return; }
        resolve(blob);
      };

      // Первый кадр рисуем до старта записи, чтобы ролик не начинался с пустого кадра.
      draw();
      try {
        recorder.start(120);
      } catch (error) {
        fail(error);
        return;
      }
      drawTimer = setInterval(draw, Math.max(16, Math.round(1000 / STICKER_VIDEO_FPS)));
      draw();
      // Страховка на случай, если видео зависло или вкладка ушла в фон.
      checkTimer = setTimeout(finish, Math.round(clipDuration * 1000) + 2500);

      var playPromise = null;
      try { playPromise = video.play(); } catch (error) { playPromise = null; }
      if (!playPromise || typeof playPromise.then !== 'function') {
        fail(new Error('Не удалось воспроизвести видео'));
        return;
      }
      playPromise.then(function () {
        if (finished) return;
        var startedAt = Date.now();
        function check() {
          if (finished) return;
          if (video.ended || video.currentTime >= clipDuration - 0.02 || Date.now() - startedAt >= clipDuration * 1000) {
            finish();
            return;
          }
          checkTimer = setTimeout(check, 40);
        }
        if (checkTimer) clearTimeout(checkTimer);
        checkTimer = setTimeout(check, 40);
      }).catch(function () {
        fail(new Error('Не удалось воспроизвести видео'));
      });
    });
  }

  function prepareVideoSticker(file) {
    if (file.size > STICKER_VIDEO_SOURCE_MAX) return Promise.reject(new Error('Видео слишком большое'));
    var name = String(file.name || 'Стикер').replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim().slice(0, 40) || 'Стикер';
    var mime = pickStickerRecorderMime();
    if (!mime) return Promise.reject(new Error('Браузер не умеет создавать видео-стикеры'));
    return loadStickerVideo(file).then(function (loaded) {
      var video = loaded.video;
      var url = loaded.url;
      function cleanupSource() {
        try { video.pause(); } catch (error) {}
        try { video.removeAttribute('src'); video.load(); } catch (error) {}
        try { URL.revokeObjectURL(url); } catch (error) {}
      }
      var rawDuration = Number(video.duration);
      var hasDuration = isFinite(rawDuration) && rawDuration > 0;
      var clipDuration = hasDuration ? Math.min(rawDuration, STICKER_VIDEO_MAX_SECONDS) : STICKER_VIDEO_MAX_SECONDS;
      clipDuration = Math.max(0.3, clipDuration);
      // Кадр для обложки берём чуть дальше начала: первый кадр часто чёрный.
      var posterTime = hasDuration ? Math.min(0.25, Math.max(0, rawDuration / 2)) : 0;
      return seekStickerVideo(video, posterTime).then(function () {
        return stickerVideoPoster(video);
      }).then(function (posterUrl) {
        return seekStickerVideo(video, 0).then(function () {
          return recordStickerVideo(video, clipDuration, mime);
        }).then(function (blob) {
          cleanupSource();
          var baseType = blob.type === 'video/mp4' ? 'video/mp4' : (blob.type === 'video/webm' ? 'video/webm' : '');
          if (!baseType) throw new Error('Неподходящий формат видео');
          var previewUrl = '';
          try { previewUrl = URL.createObjectURL(blob); } catch (error) { previewUrl = ''; }
          return {
            name: name,
            url: posterUrl,
            contentType: baseType,
            size: posterUrl.length,
            animated: true,
            videoBlob: blob,
            videoSize: blob.size,
            previewUrl: previewUrl
          };
        });
      }).catch(function (error) {
        cleanupSource();
        throw error;
      });
    });
  }

  function adminTabCount(tab) {
    var admin = state.admin;
    if (tab === 'users') {
      var usersCount = state.users ? Object.keys(state.users).length : 0;
      return usersCount > 0 ? usersCount : null;
    }
    if (tab === 'chats') {
      var chatsCount = admin && Array.isArray(admin.chats) ? admin.chats.length : 0;
      return chatsCount > 0 ? chatsCount : null;
    }
    if (tab === 'reports') {
      var openCount = (state.reports || []).filter(function (report) {
        return report && report.status === 'open';
      }).length;
      return openCount > 0 ? openCount : null;
    }
    if (tab === 'roles') {
      var rolesCount = (state.roles || []).length;
      return rolesCount > 0 ? rolesCount : null;
    }
    if (tab === 'stickers') {
      var packsCount = admin && Array.isArray(admin.packs) ? admin.packs.length : 0;
      return packsCount > 0 ? packsCount : null;
    }
    return null;
  }

  function adminTabsHTML(admin) {
    return ADMIN_TABS.map(function (tab) {
      var active = admin.tab === tab;
      return '<button class="admin-tab' + (active ? ' active' : '') + '" type="button" role="tab" aria-selected="' + (active ? 'true' : 'false') + '" data-action="admin-tab" data-tab="' + tab + '">' +
        '<span class="admin-tab-label">' + esc(ADMIN_TAB_LABELS[tab] || tab) + '</span>' +
        '<span class="admin-tab-count" data-tab-count="' + tab + '" hidden></span></button>';
    }).join('');
  }

  function updateAdminTabs() {
    var admin = state.admin;
    if (!admin) return;
    document.querySelectorAll('[data-action="admin-tab"]').forEach(function (btn) {
      var tab = btn.getAttribute('data-tab');
      var active = tab === admin.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      var badge = btn.querySelector('.admin-tab-count');
      if (!badge) return;
      var count = adminTabCount(tab);
      badge.textContent = count === null || count === undefined ? '' : String(count);
      badge.hidden = badge.textContent === '';
      badge.classList.toggle('is-alert', tab === 'reports' && typeof count === 'number' && count > 0);
    });
  }

  function openAdmin() {
    if (!isAdminNow()) {
      toast('Это действие доступно только администраторам.', 'error');
      return;
    }
    closeEmoji();
    closeSticker();
    var html = '<div class="modal wide admin-modal">' +
      '<header class="modal-head"><div><div class="modal-title">Админ-панель</div>' +
      '<div class="modal-sub">Люди, чаты, жалобы, роли, стикеры и статистика</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="admin-tabs" role="tablist" id="admin-tabs">' + adminTabsHTML({ tab: 'stickers' }) + '</div>' +
      '<div class="modal-body admin-body" id="admin-body"></div>' +
      '<footer class="modal-foot"><span class="modal-note">Доступ только у администраторов. Личная переписка и файлы пользователей остаются приватными.</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
      '</div>';
    openModal(html);
    state.admin = {
      tab: 'stickers',
      loading: true,
      loadError: '',
      packs: [],
      editingPackId: '',
      pending: [],
      title: '',
      processing: false,
      saving: false,
      savePercent: 0,
      deleting: '',
      announcement: state.announcement || '',
      announcementTouched: false,
      savingAnnouncement: false,
      chats: null,
      chatsError: '',
      usersQuery: '',
      chatsQuery: '',
      chatsFilter: 'all',
      reportsFilter: 'open',
      statsPeriod: 14,
      reportBusy: '',
      rolesEditingId: '',
      rolesName: '',
      rolesColor: ROLE_COLORS[0],
      roleSaving: false,
      roleDeleting: '',
      roleEditor: null,
      punishmentEditor: null,
      punishBusy: ''
    };
    watchReportsForAdmin();
    watchPunishmentsForAdmin();
    renderAdminBody();
    loadAdminData();
  }

  function loadAdminData() {
    var admin = state.admin;
    if (!admin) return;
    var token = state.sessionToken;
    admin.loading = true;
    admin.loadError = '';
    admin.chatsError = '';
    watchReportsForAdmin();
    watchPunishmentsForAdmin();
    renderAdminBody();
    var stickersJob = (typeof cloud.listStickerPacks === 'function' ? cloud.listStickerPacks() : Promise.resolve([]))
      .then(function (packs) { if (state.admin === admin) admin.packs = packs || []; })
      .catch(function (error) { if (state.admin === admin) admin.loadError = cloud.errorText(error); });
    var chatsJob = (typeof cloud.listAllChats === 'function' ? cloud.listAllChats() : Promise.resolve(null))
      .then(function (chats) { if (state.admin === admin) admin.chats = chats || []; })
      .catch(function (error) { if (state.admin === admin) { admin.chats = []; admin.chatsError = cloud.errorText(error); } });
    var announcementJob = (!admin.announcementTouched && typeof cloud.getAnnouncement === 'function'
      ? cloud.getAnnouncement()
      : Promise.resolve(admin.announcement))
      .then(function (text) {
        if (state.admin === admin && !admin.announcementTouched) admin.announcement = String(text || '');
      })
      .catch(function () {});
    Promise.all([stickersJob, chatsJob, announcementJob]).then(function () {
      if (state.admin !== admin || token !== state.sessionToken) return;
      admin.loading = false;
      renderAdminBody();
    });
  }

  function refreshAdminPacks() {
    var admin = state.admin;
    if (!admin || typeof cloud.listStickerPacks !== 'function') return;
    cloud.listStickerPacks().then(function (packs) {
      if (state.admin !== admin) return;
      admin.packs = packs || [];
      renderAdminBody();
    }).catch(function () {});
  }

  function setAdminTab(tab) {
    if (!state.admin) return;
    if (ADMIN_TABS.indexOf(tab) === -1) return;
    state.admin.tab = tab;
    if (tab === 'reports') {
      watchReportsForAdmin();
      watchPunishmentsForAdmin();
    }
    renderAdminBody();
    var body = $('admin-body');
    if (body) body.scrollTop = 0;
  }

  function setAdminStatsPeriod(period) {
    var admin = state.admin;
    if (!admin) return;
    var days = Number(period);
    if (STATS_PERIODS.indexOf(days) === -1) return;
    admin.statsPeriod = days;
    renderAdminBody();
    var btn = document.querySelector('#admin-body [data-action="admin-chart-period"][data-period="' + days + '"]');
    if (btn) btn.focus();
  }

  /* ===== Админ-панель: общие помощники ===== */

  function adminDateLabel(value) {
    var date = UI.toDate(value);
    if (!date) return '—';
    var label = UI.dayLabel(date);
    if (label === 'Сегодня' || label === 'Вчера') return label + ', ' + UI.formatTime(date);
    return label;
  }

  function adminWithinDays(value, days) {
    var date = UI.toDate(value);
    if (!date) return false;
    var diff = Date.now() - date.getTime();
    return diff >= -60000 && diff <= days * 24 * 60 * 60 * 1000;
  }

  function adminBodyBusyTyping() {
    var body = $('admin-body');
    var active = document.activeElement;
    return !!(body && active && body.contains(active) &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT'));
  }

  function normalizeRoleNameInput(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 24);
  }

  function roleById(roleId) {
    if (!roleId) return null;
    var roles = state.roles || [];
    for (var i = 0; i < roles.length; i += 1) {
      if (roles[i] && roles[i].id === roleId) return roles[i];
    }
    return null;
  }

  function roleMemberCount(roleId) {
    var map = state.userRoles || {};
    var users = state.users || {};
    var count = 0;
    Object.keys(map).forEach(function (uid) {
      if (!users[uid]) return;
      var ids = Array.isArray(map[uid]) ? map[uid] : [];
      if (ids.indexOf(roleId) !== -1) count += 1;
    });
    return count;
  }

  function refreshAdminForRoleData() {
    var admin = state.admin;
    if (!admin) return;
    updateAdminTabs();
    if (admin.tab === 'users') refreshAdminUsersList();
    else if (admin.tab === 'roles') refreshAdminRolesView();
    else if (admin.tab === 'stats' && !adminBodyBusyTyping()) renderAdminBody();
  }

  /* ===== Админ-панель: пользователи ===== */

  function adminVisibleUsers(admin) {
    var users = state.users || {};
    var query = String((admin && admin.usersQuery) || '').trim().toLowerCase().replace(/^@+/, '');
    var list = Object.keys(users).map(function (uid) {
      var user = users[uid];
      if (!user) return null;
      return { uid: user.uid || uid, user: user };
    }).filter(Boolean);
    list.sort(function (a, b) {
      var oa = UI.isOnline(a.user) ? 0 : 1;
      var ob = UI.isOnline(b.user) ? 0 : 1;
      if (oa !== ob) return oa - ob;
      return String(a.user.name || '').localeCompare(String(b.user.name || ''), 'ru');
    });
    if (query) {
      list = list.filter(function (entry) {
        var user = entry.user;
        return String(user.name || '').toLowerCase().indexOf(query) !== -1 ||
          String(user.nickname || '').toLowerCase().indexOf(query) !== -1 ||
          entry.uid.toLowerCase().indexOf(query) !== -1;
      });
    }
    return list;
  }

  function adminUsersListHTML(admin) {
    var total = state.users ? Object.keys(state.users).length : 0;
    if (!state.usersReady && !total) {
      return '<div class="admin-processing"><span class="mini-spinner"></span><span>Загружаем пользователей…</span></div>';
    }
    if (!total) return '<div class="admin-empty">Пользователей пока нет.</div>';
    var list = adminVisibleUsers(admin);
    if (!list.length) return '<div class="admin-empty">Никого не нашли. Попробуйте другое имя, @никнейм или ID.</div>';
    return '<div class="admin-list-head"><h4>Найдено: ' + esc(list.length) + (list.length !== total ? ' из ' + esc(total) : '') + '</h4></div>' +
      '<div class="admin-user-list">' + list.map(function (entry) {
        var user = entry.user;
        var uid = entry.uid;
        var online = UI.isOnline(user);
        var rolesCount = UI.rolesForUser(uid).length;
        var isMe = !!(state.user && state.user.uid === uid);
        var created = user.createdAt ? adminDateLabel(user.createdAt) : '';
        return '<div class="admin-user-card">' +
          UI.avatarWrap(user, { size: 'md', online: online }) +
          '<div class="admin-user-main">' +
            '<div class="admin-user-top"><strong class="admin-user-name">' + esc(user.name || 'Участник') + '</strong>' +
              (isMe ? '<span class="user-you">вы</span>' : '') +
              UI.roleBadgesHTML(uid, { limit: 6 }) + '</div>' +
            '<div class="admin-user-meta"><span>' + esc(user.nickname ? '@' + user.nickname : 'без никнейма') + '</span>' +
              '<span class="admin-dot">·</span>' +
              '<span class="' + (online ? 'admin-presence is-online' : 'admin-presence') + '">' + esc(online ? 'онлайн' : UI.presenceText(user)) + '</span></div>' +
            '<div class="admin-user-meta admin-user-meta-sub">' +
              (created ? '<span>Регистрация: ' + esc(created) + '</span><span class="admin-dot">·</span>' : '') +
              '<span class="admin-mono" title="ID пользователя">ID: ' + esc(uid) + '</span></div>' +
          '</div>' +
          '<button class="btn btn-ghost btn-sm admin-user-roles-btn" type="button" data-action="admin-user-roles" data-uid="' + esc(uid) + '">' +
            UI.icon('shield', 14) + '<span>Роли' + (rolesCount ? ' · ' + rolesCount : '') + '</span></button>' +
        '</div>';
      }).join('') + '</div>';
  }

  function adminUsersHTML(admin) {
    var total = state.users ? Object.keys(state.users).length : 0;
    var hasRoles = (state.roles || []).length > 0;
    return '<div class="admin-section">' +
      '<div class="admin-card">' +
        '<div class="admin-card-head"><h4>Пользователи</h4><span class="admin-badge">' + esc(total) + '</span></div>' +
        '<p class="admin-help">Публичные профили: имя, никнейм, статус онлайн и дата регистрации. Email пользователей доступен только самим пользователям. Здесь же можно назначать роли.</p>' +
        '<div class="new-chat-search admin-search">' + UI.icon('search', 16) +
          '<input id="admin-users-search" type="search" placeholder="Поиск по имени, @никнейму или ID" autocomplete="off" aria-label="Поиск пользователей" value="' + esc(admin.usersQuery || '') + '">' +
        '</div>' +
        (hasRoles ? '' : '<p class="admin-inline-note">' + UI.icon('info', 14) + '<span>Ролей пока нет — создать их можно во вкладке «Роли».</span></p>') +
      '</div>' +
      '<div id="admin-users-list">' + adminUsersListHTML(admin) + '</div>' +
    '</div>';
  }

  function refreshAdminUsersList() {
    var admin = state.admin;
    if (!admin) return;
    var list = $('admin-users-list');
    if (list) list.innerHTML = adminUsersListHTML(admin);
    updateAdminTabs();
  }

  /* ===== Админ-панель: чаты (только метаданные) ===== */

  function adminChatTitle(chat) {
    if (!chat) return 'Чат';
    var users = state.users || {};
    var members = Array.isArray(chat.members) ? chat.members : [];
    if (chat.type === 'group') return String(chat.title || 'Группа');
    var names = members.map(function (uid) {
      return (users[uid] && users[uid].name) || 'Участник';
    });
    return names.length ? names.join(' и ') : 'Диалог';
  }

  function adminVisibleChats(admin) {
    var chats = Array.isArray(admin.chats) ? admin.chats.slice() : [];
    var filter = admin.chatsFilter || 'all';
    if (filter === 'direct') chats = chats.filter(function (chat) { return chat && chat.type === 'direct'; });
    else if (filter === 'group') chats = chats.filter(function (chat) { return chat && chat.type === 'group'; });
    var query = String(admin.chatsQuery || '').trim().toLowerCase().replace(/^@+/, '');
    if (query) {
      var users = state.users || {};
      chats = chats.filter(function (chat) {
        var members = Array.isArray(chat.members) ? chat.members : [];
        var memberHay = members.map(function (uid) {
          var user = users[uid] || {};
          return String(user.name || '') + ' ' + String(user.nickname || '');
        }).join(' ');
        var haystack = [adminChatTitle(chat), String(chat.title || ''), String(chat.id || ''), String(chat.description || ''), memberHay].join(' ').toLowerCase();
        return haystack.indexOf(query) !== -1;
      });
    }
    chats.sort(function (a, b) {
      var da = UI.toDate(a.lastMessageAt || a.updatedAt || a.createdAt);
      var db = UI.toDate(b.lastMessageAt || b.updatedAt || b.createdAt);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });
    return chats;
  }

  function adminChatCardHTML(chat) {
    var users = state.users || {};
    var isGroup = chat.type === 'group';
    var members = Array.isArray(chat.members) ? chat.members.slice() : [];
    var admins = Array.isArray(chat.admins) ? chat.admins : [];
    var title = adminChatTitle(chat);
    var creator = users[chat.createdBy] || null;
    var peer = !isGroup && members.length ? (users[members[0]] || { name: 'Участник' }) : null;
    var avatarHTML = isGroup ? UI.groupAvatar(chat, { size: 'lg' }) : UI.avatarWrap(peer || { name: title }, { size: 'lg', zoom: false });
    var reads = 0;
    if (chat.reads && typeof chat.reads === 'object') {
      reads = Object.keys(chat.reads).filter(function (uid) { return members.indexOf(uid) !== -1; }).length;
    }
    var unreadSum = 0;
    var unreadMap = chat.unread && typeof chat.unread === 'object' ? chat.unread : {};
    members.forEach(function (uid) {
      var n = Number(unreadMap[uid]) || 0;
      if (n > 0) unreadSum += n;
    });
    var pinned = !!(chat.pinned && chat.pinned.messageId);
    var memberChips = members.map(function (uid) {
      var user = users[uid];
      var label = user && user.name ? user.name : 'Участник';
      if (uid === chat.createdBy) label += ' — создатель';
      else if (admins.indexOf(uid) !== -1) label += ' — админ';
      return '<span class="admin-member-chip">' + esc(label) + '</span>';
    }).join('');
    return '<div class="admin-chat-card">' +
      '<div class="admin-chat-head">' + avatarHTML +
        '<div class="admin-chat-title"><strong>' + esc(title) + '</strong>' +
          '<div class="admin-chat-tags">' +
            '<span class="admin-tag' + (isGroup ? ' is-group' : '') + '">' + (isGroup ? 'Группа' : 'Личный чат') + '</span>' +
            '<span class="admin-tag">' + esc(members.length) + ' ' + esc(UI.plural(members.length, ['участник', 'участника', 'участников'])) + '</span>' +
            (pinned ? '<span class="admin-tag">Закреплено сообщение</span>' : '') +
            (unreadSum > 0 ? '<span class="admin-tag is-accent">Непрочитанных отметок: ' + esc(unreadSum) + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="admin-chat-meta">' +
        '<span><b>Создатель:</b> ' + esc(creator ? (creator.name || 'Участник') : '—') + '</span>' +
        '<span><b>Создан:</b> ' + esc(adminDateLabel(chat.createdAt)) + '</span>' +
        '<span><b>Обновлён:</b> ' + esc(adminDateLabel(chat.updatedAt || chat.createdAt)) + '</span>' +
        '<span><b>Последнее сообщение:</b> ' + esc(chat.lastMessageAt ? adminDateLabel(chat.lastMessageAt) : 'ещё не было') + '</span>' +
        '<span><b>Прочитали:</b> ' + esc(reads + ' из ' + members.length) + '</span>' +
        (chat.description ? '<span class="admin-chat-desc"><b>Описание:</b> ' + esc(String(chat.description).slice(0, 200)) + '</span>' : '') +
      '</div>' +
      '<div class="admin-chat-members"><b>Участники:</b> ' + (memberChips || '—') + '</div>' +
    '</div>';
  }

  function adminChatsListHTML(admin) {
    if (admin.loading && admin.chats === null) {
      return '<div class="admin-processing"><span class="mini-spinner"></span><span>Загружаем чаты…</span></div>';
    }
    if (admin.chatsError) {
      return '<div class="admin-warn">' + UI.icon('info', 16) + '<span>Не удалось загрузить чаты: ' + esc(admin.chatsError) + '. Проверьте, что правила Firestore опубликованы.</span></div>';
    }
    var all = Array.isArray(admin.chats) ? admin.chats : [];
    if (!all.length) return '<div class="admin-empty">Чатов пока нет.</div>';
    var list = adminVisibleChats(admin);
    if (!list.length) return '<div class="admin-empty">Чаты не найдены. Измените запрос или фильтр.</div>';
    return '<div class="admin-list-head"><h4>Показано: ' + esc(list.length) + (list.length !== all.length ? ' из ' + esc(all.length) : '') + '</h4></div>' +
      '<div class="admin-chat-list">' + list.map(adminChatCardHTML).join('') + '</div>';
  }

  function adminChatsHTML(admin) {
    var all = Array.isArray(admin.chats) ? admin.chats : [];
    var filter = admin.chatsFilter || 'all';
    var directs = all.filter(function (chat) { return chat && chat.type === 'direct'; }).length;
    var groups = all.filter(function (chat) { return chat && chat.type === 'group'; }).length;
    var chips = [
      ['all', 'Все', admin.chatsError ? '—' : all.length],
      ['direct', 'Личные', admin.chatsError ? '—' : directs],
      ['group', 'Группы', admin.chatsError ? '—' : groups]
    ].map(function (entry) {
      return '<button class="admin-chip' + (filter === entry[0] ? ' active' : '') + '" type="button" data-action="admin-chats-filter" data-filter="' + entry[0] + '">' +
        esc(entry[1]) + ' <span>' + esc(entry[2]) + '</span></button>';
    }).join('');
    return '<div class="admin-section">' +
      '<div class="admin-card">' +
        '<div class="admin-card-head"><h4>Чаты</h4><span class="admin-badge">' + esc(admin.chatsError ? '—' : all.length) + '</span></div>' +
        '<p class="admin-help">Только общие сведения: тип, название, участники и даты. Текст переписки и содержимое вложений администраторам недоступны.</p>' +
        '<div class="admin-chips" role="group" aria-label="Фильтр чатов">' + chips + '</div>' +
        '<div class="new-chat-search admin-search">' + UI.icon('search', 16) +
          '<input id="admin-chats-search" type="search" placeholder="Поиск по названию или участнику" autocomplete="off" aria-label="Поиск чатов" value="' + esc(admin.chatsQuery || '') + '">' +
        '</div>' +
      '</div>' +
      '<div id="admin-chats-list">' + adminChatsListHTML(admin) + '</div>' +
    '</div>';
  }

  function refreshAdminChatsList() {
    var admin = state.admin;
    if (!admin || admin.tab !== 'chats') return;
    var chips = document.querySelectorAll('#admin-body [data-action="admin-chats-filter"]');
    Array.prototype.forEach.call(chips, function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-filter') === (admin.chatsFilter || 'all'));
    });
    var list = $('admin-chats-list');
    if (list) list.innerHTML = adminChatsListHTML(admin);
  }

  function setAdminChatsFilter(filter) {
    var admin = state.admin;
    if (!admin) return;
    if (filter !== 'all' && filter !== 'direct' && filter !== 'group') return;
    admin.chatsFilter = filter;
    refreshAdminChatsList();
  }

  /* ===== Админ-панель: жалобы ===== */

  function adminReportCounts() {
    var counts = { all: 0, open: 0, in_progress: 0, resolved: 0, dismissed: 0 };
    (state.reports || []).forEach(function (report) {
      if (!report) return;
      counts.all += 1;
      var status = REPORT_STATUS_LABELS[report.status] ? report.status : 'open';
      counts[status] += 1;
    });
    return counts;
  }

  function adminReportCardHTML(report, admin) {
    var reasonKey = REPORT_REASON_LABELS[report.reason] ? report.reason : 'other';
    var status = REPORT_STATUS_LABELS[report.status] ? report.status : 'open';
    var busy = !!(admin && admin.reportBusy === report.id);
    var chatTitle = String(report.chatTitle || '').trim();
    var chatLabel = report.chatType === 'group'
      ? ('Группа' + (chatTitle ? ' «' + chatTitle + '»' : ''))
      : 'Личный чат';
    var text = String(report.text || '');
    var comment = String(report.comment || '').trim();
    var attachmentType = String(report.attachmentType || '');
    var attachmentLabel = REPORT_ATTACHMENT_LABELS[attachmentType] || '';
    var attachmentName = String(report.attachmentName || '').trim();
    var attachmentIcon = attachmentType === 'image' ? 'image'
      : (attachmentType === 'voice' ? 'mic'
        : (attachmentType === 'video' ? 'video-note' : (attachmentType === 'sticker' ? 'sticker' : 'paperclip')));
    var resolverName = '';
    if (report.resolvedBy) {
      resolverName = (state.users && state.users[report.resolvedBy] && state.users[report.resolvedBy].name) || 'Администратор';
    }
    var authorUid = String(report.authorUid || '');
    var authorPunishment = authorUid && state.punishments ? state.punishments[authorUid] : null;
    var authorStatus = authorPunishment ? punishmentStatus(authorPunishment, Date.now()) : null;
    var authorPunished = !!(authorPunishment && authorStatus && authorStatus.exists);
    var punishBusy = !!(admin && admin.punishBusy && admin.punishBusy === authorUid);
    var punishHTML = '';
    if (authorPunished) {
      var pType = authorStatus.type;
      var pComment = String(authorPunishment.comment || '').trim();
      var pMeta = '';
      if (pType === 'warning') {
        pMeta = 'Действует до снятия администратором';
      } else if (authorStatus.permanent) {
        pMeta = authorStatus.active ? 'Бессрочно' : 'Срок истёк';
      } else {
        var pUntil = punishmentDateTimeLabel(authorPunishment.expiresAt);
        pMeta = authorStatus.active
          ? (pUntil ? 'Действует до ' + pUntil : 'Действует')
          : (pUntil ? 'Срок истёк: ' + pUntil : 'Срок истёк');
      }
      punishHTML = '<div class="admin-report-punish' + (authorStatus.active ? ' is-active' : ' is-expired') + ' is-' + esc(pType) + '">' +
        '<div class="admin-punish-head">' +
          '<span class="admin-punish-pill is-' + esc(pType) + (authorStatus.active ? '' : ' is-expired') + '">' +
            UI.icon(pType === 'warning' ? 'info' : 'lock', 13) +
            '<span>' + esc(PUNISHMENT_TYPE_LABELS[pType]) + (authorStatus.active ? '' : ' · истёк') + '</span>' +
          '</span>' +
          '<span class="admin-punish-meta">' + esc(pMeta) + '</span>' +
        '</div>' +
        (pComment ? '<div class="admin-punish-comment"><b>Комментарий к наказанию:</b> ' + esc(pComment) + '</div>' : '') +
      '</div>';
    }
    var targetIsAdmin = !!(authorUid && typeof cloud.isAdmin === 'function' && cloud.isAdmin(authorUid));
    var authorKnown = !!(authorUid && state.users && state.users[authorUid]);
    var canPunish = !!authorUid && authorKnown && !targetIsAdmin && status !== 'dismissed';
    // Снять наказание можно и в отклонённой жалобе, если оно уже выдано
    // по другой жалобе на этого же автора.
    var canRevoke = authorPunished && !!authorUid && authorKnown && !targetIsAdmin;
    var punishActions = '';
    if (canPunish || canRevoke) {
      var punishActive = authorPunished && authorStatus.active;
      punishActions = '<div class="admin-report-punish-actions">' +
        (canPunish
          ? '<button class="btn btn-sm ' + (punishActive ? 'btn-ghost' : 'btn-primary') + ' admin-punish-btn" type="button" data-action="admin-punish" data-report-id="' + esc(report.id) + '" data-uid="' + esc(authorUid) + '"' + (busy || punishBusy ? ' disabled' : '') + '>' +
              UI.icon('shield', 14) + '<span>' + (punishActive ? 'Изменить наказание' : 'Наказать') + '</span></button>'
          : '') +
        (canRevoke
          ? '<button class="btn btn-ghost btn-sm admin-punish-revoke" type="button" data-action="admin-punish-revoke" data-uid="' + esc(authorUid) + '"' + (busy || punishBusy ? ' disabled' : '') + '>' +
              (punishBusy ? 'Снимаем…' : 'Снять наказание') + '</button>'
          : '') +
      '</div>';
    }
    var attachmentHTML = attachmentLabel
      ? '<div class="admin-report-attachment">' + UI.icon(attachmentIcon, 14) +
          '<span><b>Вложение:</b> ' + esc(attachmentLabel) + (attachmentName && attachmentName !== attachmentLabel ? ' — ' + esc(attachmentName) : '') + '</span></div>'
      : '';
    function actionButton(label, nextStatus, extraClass) {
      return '<button class="btn btn-ghost btn-sm' + (extraClass ? ' ' + extraClass : '') + '" type="button" data-action="admin-report-status" data-report-id="' + esc(report.id) + '" data-status="' + nextStatus + '"' + (busy ? ' disabled' : '') + '>' + esc(label) + '</button>';
    }
    var actions = '';
    if (status === 'open') {
      actions += actionButton('В работу', 'in_progress');
      actions += actionButton('Решена', 'resolved', 'admin-report-resolve');
      actions += actionButton('Отклонить', 'dismissed');
    } else if (status === 'in_progress') {
      actions += actionButton('Решена', 'resolved', 'admin-report-resolve');
      actions += actionButton('Отклонить', 'dismissed');
      actions += actionButton('Вернуть в новые', 'open');
    } else {
      actions += actionButton('Вернуть в новые', 'open');
      if (status !== 'resolved') actions += actionButton('Решена', 'resolved', 'admin-report-resolve');
      if (status !== 'dismissed') actions += actionButton('Отклонить', 'dismissed');
    }
    actions += '<button class="btn btn-ghost btn-sm admin-delete-btn" type="button" data-action="admin-report-delete" data-report-id="' + esc(report.id) + '"' + (busy ? ' disabled' : '') + '>' +
      UI.icon('trash', 14) + ' Удалить</button>';
    return '<div class="admin-report-card status-' + status + '">' +
      '<div class="admin-report-head">' +
        '<span class="admin-tag is-reason">Причина: ' + esc(REPORT_REASON_LABELS[reasonKey]) + '</span>' +
        '<span class="admin-status-pill status-' + status + '">' + esc(REPORT_STATUS_LABELS[status]) + '</span>' +
        (busy ? '<span class="admin-report-busy"><span class="mini-spinner"></span>Сохраняем…</span>' : '') +
        '<span class="admin-report-date">' + esc(adminDateLabel(report.createdAt)) + '</span>' +
      '</div>' +
      '<div class="admin-report-people">' +
        '<span><b>От:</b> ' + esc(report.reporterName || 'Участник') + '</span>' +
        '<span><b>На сообщение:</b> ' + esc(report.authorName || 'Участник') + '</span>' +
        '<span><b>Чат:</b> ' + esc(chatLabel) + '</span>' +
      '</div>' +
      '<div class="admin-report-snapshot">' +
        '<div class="admin-report-snapshot-label">Снимок сообщения</div>' +
        (text ? '<div class="admin-report-text">' + esc(text) + '</div>' : '<div class="admin-report-text is-empty">Без текста</div>') +
        attachmentHTML +
      '</div>' +
      (comment ? '<div class="admin-report-comment"><b>Комментарий:</b> ' + esc(comment) + '</div>' : '') +
      '<div class="admin-report-meta">' +
        '<span>Жалоба отправлена: ' + esc(adminDateLabel(report.createdAt)) + '</span>' +
        (resolverName ? '<span> · Закрыл(а): ' + esc(resolverName) + (report.resolvedAt ? ' (' + esc(adminDateLabel(report.resolvedAt)) + ')' : '') + '</span>' : '') +
      '</div>' +
      punishHTML +
      punishActions +
      '<div class="admin-report-actions">' + actions + '</div>' +
    '</div>';
  }

  function adminReportsHTML(admin) {
    var reports = Array.isArray(state.reports) ? state.reports.slice() : [];
    reports.sort(function (a, b) {
      var da = UI.toDate(a.createdAt);
      var db = UI.toDate(b.createdAt);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });
    var counts = adminReportCounts();
    var filter = admin.reportsFilter || 'open';
    if (filter !== 'all' && !REPORT_STATUS_LABELS[filter]) filter = 'open';
    var filterList = [['all', 'Все'], ['open', 'Новые'], ['in_progress', 'В работе'], ['resolved', 'Решены'], ['dismissed', 'Отклонены']];
    var chips = filterList.map(function (entry) {
      return '<button class="admin-chip' + (filter === entry[0] ? ' active' : '') + '" type="button" data-action="admin-reports-filter" data-filter="' + entry[0] + '">' +
        esc(entry[1]) + ' <span>' + esc(counts[entry[0]] || 0) + '</span></button>';
    }).join('');
    var visible = filter === 'all' ? reports : reports.filter(function (report) {
      var status = REPORT_STATUS_LABELS[report.status] ? report.status : 'open';
      return status === filter;
    });
    var html = '<div class="admin-section">' +
      '<div class="admin-card">' +
        '<div class="admin-card-head"><h4>Жалобы на сообщения</h4><span class="admin-badge">' + esc(counts.open) + ' ' + esc(UI.plural(counts.open, ['новая', 'новые', 'новых'])) + '</span></div>' +
        '<p class="admin-help">В каждой жалобе — только снимок пожалованного сообщения (текст и имя вложения) и комментарий отправителя. Остальная переписка и файлы администраторам недоступны. По жалобе можно выдать предупреждение, мут или бан её автору.</p>' +
        '<div class="admin-chips" role="group" aria-label="Фильтр жалоб">' + chips + '</div>' +
      '</div>';
    if (state.reportsError) {
      html += '<div class="admin-warn">' + UI.icon('info', 16) + '<span>Не удалось загрузить жалобы: ' + esc(state.reportsError) + '. Проверьте, что firestore.rules опубликованы.</span></div>';
    }
    if (state.punishmentsError) {
      html += '<div class="admin-warn">' + UI.icon('info', 16) + '<span>Не удалось загрузить наказания: ' + esc(state.punishmentsError) + '. Проверьте, что firestore.rules опубликованы.</span></div>';
    }
    if (!state.reportsReady && !reports.length) {
      html += '<div class="admin-processing"><span class="mini-spinner"></span><span>Загружаем жалобы…</span></div>';
    } else if (!reports.length) {
      html += '<div class="admin-empty">Жалоб пока нет. Если пользователь пожалуется на сообщение, она появится здесь.</div>';
    } else if (!visible.length) {
      html += '<div class="admin-empty">Жалоб с таким статусом нет.</div>';
    } else {
      html += '<div class="admin-report-list">' + visible.map(function (report) {
        return adminReportCardHTML(report, admin);
      }).join('') + '</div>';
    }
    html += '</div>';
    return html;
  }

  function setAdminReportsFilter(filter) {
    var admin = state.admin;
    if (!admin) return;
    if (filter !== 'all' && !REPORT_STATUS_LABELS[filter]) return;
    admin.reportsFilter = filter;
    renderAdminBody();
    var body = $('admin-body');
    if (body) body.scrollTop = 0;
  }

  function setAdminReportStatus(reportId, status) {
    var admin = state.admin;
    if (!admin || !reportId || admin.reportBusy) return;
    if (!REPORT_STATUS_LABELS[status]) return;
    admin.reportBusy = reportId;
    renderAdminBody();
    cloud.updateReport(reportId, status).then(function () {
      if (state.admin !== admin) return;
      admin.reportBusy = '';
      if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
      toast('Статус жалобы изменён', 'success');
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.reportBusy = '';
      if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
      toast(cloud.errorText(error), 'error');
    });
  }

  function deleteAdminReport(reportId) {
    var admin = state.admin;
    if (!admin || !reportId || admin.reportBusy) return;
    if (!window.confirm('Удалить жалобу без возможности восстановления?')) return;
    admin.reportBusy = reportId;
    renderAdminBody();
    cloud.deleteReport(reportId).then(function () {
      if (state.admin !== admin) return;
      admin.reportBusy = '';
      if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
      toast('Жалоба удалена', 'success');
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.reportBusy = '';
      if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
      toast(cloud.errorText(error), 'error');
    });
  }

  /* ===== Админ-панель: наказания по жалобам ===== */

  function defaultPunishmentDuration(type) {
    var options = PUNISHMENT_DURATION_OPTIONS[type] || PUNISHMENT_DURATION_OPTIONS.warning;
    return options[0][0];
  }

  function punishmentEditorHTML(editor) {
    var target = (state.users && state.users[editor.targetUid]) || {};
    var targetName = target.name || 'Участник';
    var type = PUNISHMENT_TYPE_LABELS[editor.type] ? editor.type : 'warning';
    var durations = PUNISHMENT_DURATION_OPTIONS[type] || [];
    var duration = durations.some(function (entry) { return entry[0] === editor.duration; })
      ? editor.duration : durations[0][0];
    editor.type = type;
    editor.duration = duration;
    var existing = state.punishments ? state.punishments[editor.targetUid] : null;
    var existingStatus = existing ? punishmentStatus(existing, Date.now()) : null;
    var hasExisting = !!(existing && existingStatus && existingStatus.exists);
    var existingActive = hasExisting && existingStatus.active;
    var existingBlock = '';
    if (hasExisting) {
      var until = existingStatus.type === 'warning'
        ? 'до снятия администратором'
        : (existingStatus.permanent ? 'бессрочно' : (punishmentDateTimeLabel(existing.expiresAt) || 'срок истёк'));
      existingBlock = '<div class="punish-current' + (existingActive ? ' is-active' : ' is-expired') + '">' +
        UI.icon('shield', 14) +
        '<span><b>Сейчас:</b> ' + esc(PUNISHMENT_TYPE_LABELS[existingStatus.type]) + ' — ' + esc(until) +
        (existingActive ? '' : ' (срок истёк)') + '</span></div>';
    }
    var typeButtons = ['warning', 'mute', 'ban'].map(function (key) {
      var active = key === type;
      var sub = key === 'warning' ? 'Без ограничений' : (key === 'mute' ? 'Нельзя писать и реагировать' : 'Как мут + нельзя создавать чаты и жалобы');
      return '<button class="punish-type is-' + key + (active ? ' active' : '') + '" type="button" role="radio" aria-checked="' + (active ? 'true' : 'false') + '" data-action="admin-punish-type" data-type="' + key + '">' +
        '<span class="punish-type-icon" aria-hidden="true">' + UI.icon(key === 'warning' ? 'info' : 'lock', 16) + '</span>' +
        '<span class="punish-type-text"><strong>' + esc(PUNISHMENT_TYPE_LABELS[key]) + '</strong><small>' + esc(sub) + '</small></span>' +
      '</button>';
    }).join('');
    var durationBlock = '';
    if (type !== 'warning') {
      var durationButtons = durations.map(function (entry) {
        var active = entry[0] === duration;
        return '<button class="punish-duration' + (active ? ' active' : '') + '" type="button" role="radio" aria-checked="' + (active ? 'true' : 'false') + '" data-action="admin-punish-duration" data-duration="' + esc(entry[0]) + '">' + esc(entry[1]) + '</button>';
      }).join('');
      durationBlock = '<div class="field"><label id="punish-duration-label">Срок наказания</label>' +
        '<div class="punish-duration-grid" role="radiogroup" aria-labelledby="punish-duration-label">' + durationButtons + '</div></div>';
    }
    var comment = String(editor.comment || '').slice(0, PUNISHMENT_COMMENT_MAX);
    var saving = !!editor.saving;
    var saveLabel = type === 'warning' ? 'Вынести предупреждение' : (type === 'mute' ? 'Выдать мут' : 'Выдать бан');
    return '<div class="modal narrow punish-modal" role="dialog" aria-modal="true" aria-label="Наказание автора сообщения">' +
      '<header class="modal-head"><div><div class="modal-title">' + (existingActive ? 'Изменить наказание' : 'Наказать автора сообщения') + '</div>' +
      '<div class="modal-sub">' + esc(targetName) + '</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-sub-modal" aria-label="Закрыть"' + (saving ? ' disabled' : '') + '>' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body">' +
        existingBlock +
        '<div class="field"><label id="punish-type-label">Тип наказания</label>' +
          '<div class="punish-type-list" role="radiogroup" aria-labelledby="punish-type-label">' + typeButtons + '</div>' +
          '<span class="field-hint">' + esc(PUNISHMENT_TYPE_HINTS[type]) + '</span>' +
        '</div>' +
        durationBlock +
        '<div class="field"><label for="punish-comment">Комментарий для пользователя <span class="field-optional">необязательно</span></label>' +
          '<textarea id="punish-comment" maxlength="300" rows="3" placeholder="Коротко объясните причину наказания"' + (saving ? ' disabled' : '') + '>' + esc(comment) + '</textarea>' +
          '<span class="field-hint"><span id="punish-comment-count">' + comment.length + '</span> / 300</span></div>' +
        '<p class="admin-help">Наказание увидит только автор сообщения и администраторы. Если жалоба ещё не закрыта, после выдачи она станет «Решена».</p>' +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note">' + (type === 'ban' && duration === 'forever'
          ? 'Бан будет действовать бессрочно до снятия администратором.'
          : 'Наказание можно изменить или снять в любой момент.') + '</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-sub-modal"' + (saving ? ' disabled' : '') + '>Отмена</button>' +
        '<button class="btn btn-primary btn-sm" type="button" data-action="admin-punish-save"' + (saving ? ' disabled' : '') + '>' + (saving ? 'Сохраняем…' : saveLabel) + '</button></footer>' +
      '</div>';
  }

  function refreshPunishmentModal(focusSelector) {
    var admin = state.admin;
    var editor = admin && admin.punishmentEditor;
    if (!editor) return;
    var html = punishmentEditorHTML(editor);
    var layer = state.subModal && state.subModal.element;
    var modalEl = layer ? layer.querySelector('.punish-modal') : null;
    if (modalEl) {
      modalEl.outerHTML = html;
      if (focusSelector) {
        var target = layer.querySelector(focusSelector);
        if (target) { try { target.focus({ preventScroll: true }); } catch (error) {} }
      }
    } else {
      openSubModal(html);
    }
  }

  function openPunishmentModal(reportId, uid) {
    var admin = state.admin;
    if (!admin || !reportId || !uid) return;
    var report = (state.reports || []).filter(function (item) { return item && item.id === reportId; })[0];
    if (!report) {
      toast('Жалоба не найдена — возможно, она уже удалена.', 'error');
      return;
    }
    var status = REPORT_STATUS_LABELS[report.status] ? report.status : 'open';
    if (status === 'dismissed') {
      toast('Жалоба отклонена — наказание по ней выдать нельзя.', 'error');
      return;
    }
    if (String(report.authorUid || '') !== uid) {
      toast('Наказание можно выдать только автору сообщения из жалобы.', 'error');
      return;
    }
    if (typeof cloud.isAdmin === 'function' && cloud.isAdmin(uid)) {
      toast('Администратора нельзя наказать.', 'error');
      return;
    }
    var existing = state.punishments ? state.punishments[uid] : null;
    var existingStatus = existing ? punishmentStatus(existing, Date.now()) : null;
    var hasExisting = !!(existing && existingStatus && existingStatus.exists);
    var type = hasExisting ? existingStatus.type : 'warning';
    var duration = defaultPunishmentDuration(type);
    if (hasExisting && type === 'ban' && existingStatus.permanent) duration = 'forever';
    admin.punishmentEditor = {
      reportId: reportId,
      targetUid: uid,
      type: type,
      duration: duration,
      comment: hasExisting ? String(existing.comment || '').slice(0, PUNISHMENT_COMMENT_MAX) : '',
      saving: false
    };
    refreshPunishmentModal();
  }

  function setPunishmentEditorType(type) {
    var admin = state.admin;
    var editor = admin && admin.punishmentEditor;
    if (!editor || editor.saving || !PUNISHMENT_TYPE_LABELS[type]) return;
    if (editor.type === type) return;
    editor.type = type;
    editor.duration = defaultPunishmentDuration(type);
    refreshPunishmentModal('[data-action="admin-punish-type"][data-type="' + type + '"]');
  }

  function setPunishmentEditorDuration(duration) {
    var admin = state.admin;
    var editor = admin && admin.punishmentEditor;
    if (!editor || editor.saving) return;
    var options = PUNISHMENT_DURATION_OPTIONS[editor.type] || [];
    var known = options.some(function (entry) { return entry[0] === duration; });
    if (!known || editor.duration === duration) return;
    editor.duration = duration;
    refreshPunishmentModal('[data-action="admin-punish-duration"][data-duration="' + duration + '"]');
  }

  function updatePunishmentComment(value) {
    var admin = state.admin;
    var editor = admin && admin.punishmentEditor;
    if (!editor || editor.saving) return;
    editor.comment = String(value || '').slice(0, PUNISHMENT_COMMENT_MAX);
    var count = $('punish-comment-count');
    if (count) count.textContent = String(editor.comment.length);
  }

  function savePunishmentModal() {
    var admin = state.admin;
    var editor = admin && admin.punishmentEditor;
    if (!admin || !editor || editor.saving) return;
    editor.saving = true;
    refreshPunishmentModal();
    var reportId = editor.reportId;
    var targetUid = editor.targetUid;
    var comment = String(editor.comment || '').replace(/\s+/g, ' ').trim().slice(0, PUNISHMENT_COMMENT_MAX);
    cloud.issuePunishment({
      reportId: reportId,
      targetUid: targetUid,
      type: editor.type,
      duration: editor.duration,
      comment: comment
    }).then(function (result) {
      if (state.admin !== admin) return;
      state.punishments = state.punishments || {};
      if (result) state.punishments[targetUid] = result;
      else delete state.punishments[targetUid];
      if (state.myPunishment && state.user && state.user.uid === targetUid) state.myPunishment = result || null;
      closeSubModal();
      var report = (state.reports || []).filter(function (item) { return item && item.id === reportId; })[0];
      var needResolve = !!(report && report.status !== 'resolved' && report.status !== 'dismissed');
      var doneLabel = result && result.type === 'warning' ? 'Предупреждение выдано' : (result && result.type === 'mute' ? 'Мут выдан' : 'Бан выдан');
      if (!needResolve) {
        if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
        toast(doneLabel, 'success');
        return;
      }
      admin.reportBusy = reportId;
      if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
      cloud.updateReport(reportId, 'resolved').then(function () {
        if (state.admin !== admin) return;
        admin.reportBusy = '';
        state.reports = (state.reports || []).map(function (item) {
          if (!item || item.id !== reportId) return item;
          var copy = Object.assign({}, item);
          copy.status = 'resolved';
          copy.resolvedBy = state.user ? state.user.uid : item.resolvedBy;
          copy.resolvedAt = new Date();
          return copy;
        });
        if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
        toast(doneLabel + ', жалоба переведена в «Решена»', 'success');
      }).catch(function (error) {
        if (state.admin !== admin) return;
        admin.reportBusy = '';
        if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
        toast(doneLabel + ', но жалобу не удалось закрыть автоматически: ' + cloud.errorText(error), 'error');
      });
    }).catch(function (error) {
      if (state.admin !== admin) return;
      if (admin.punishmentEditor === editor) {
        editor.saving = false;
        refreshPunishmentModal('[data-action="admin-punish-save"]');
      }
      toast(cloud.errorText(error), 'error');
    });
  }

  function revokePunishmentByAdmin(uid) {
    var admin = state.admin;
    if (!admin || !uid || admin.punishBusy) return;
    var target = (state.users && state.users[uid]) || {};
    var name = target.name || 'пользователь';
    var existing = state.punishments ? state.punishments[uid] : null;
    var status = existing ? punishmentStatus(existing, Date.now()) : null;
    var question = existing && status && status.exists
      ? 'Снять наказание «' + PUNISHMENT_TYPE_LABELS[status.type] + '»? Пользователь ' + name + ' снова сможет писать сообщения и совершать действия, которые были ограничены.'
      : 'Снять наказание с пользователя ' + name + '?';
    if (!window.confirm(question)) return;
    admin.punishBusy = uid;
    if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
    cloud.revokePunishment(uid).then(function () {
      if (state.admin !== admin) return;
      admin.punishBusy = '';
      if (state.punishments) delete state.punishments[uid];
      if (state.myPunishment && state.user && state.user.uid === uid) state.myPunishment = null;
      if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
      toast('Наказание снято', 'success');
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.punishBusy = '';
      if (admin.tab === 'reports' || admin.tab === 'stats') renderAdminBody();
      toast(cloud.errorText(error), 'error');
    });
  }

  /* ===== Админ-панель: роли ===== */

  function resetAdminRoleForm(admin) {
    if (!admin) return;
    admin.rolesEditingId = '';
    admin.rolesName = '';
    admin.rolesColor = ROLE_COLORS[0];
  }

  function adminRolesListHTML(admin) {
    var roles = state.roles || [];
    if (!roles.length) {
      return '<div class="admin-empty">Ролей пока нет. Придумайте первую — например, «Художник» или «Администратор».</div>';
    }
    return '<div class="admin-role-list">' + roles.map(function (role) {
      var color = safeRoleColor(role.color);
      var members = roleMemberCount(role.id);
      var busy = !!(admin && admin.roleDeleting === role.id);
      var editing = !!(admin && admin.rolesEditingId === role.id);
      return '<div class="admin-role-row' + (editing ? ' is-editing' : '') + '">' +
        '<div class="admin-role-info">' +
          '<span class="role-badge" style="background:' + color + ';color:' + UI.contrastText(color) + '">' + esc(role.name) + '</span>' +
          '<span class="admin-role-meta">' + esc(members + ' ' + UI.plural(members, ['пользователь', 'пользователя', 'пользователей'])) + ' · <span class="admin-mono">' + esc(color) + '</span></span>' +
        '</div>' +
        '<div class="admin-role-actions">' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="admin-role-edit" data-role-id="' + esc(role.id) + '"' + (busy ? ' disabled' : '') + '>' +
            UI.icon('edit', 14) + ' Изменить</button>' +
          '<button class="btn btn-ghost btn-sm admin-delete-btn" type="button" data-action="admin-role-delete" data-role-id="' + esc(role.id) + '"' + (busy ? ' disabled' : '') + '>' +
            UI.icon('trash', 14) + (busy ? ' Удаляем…' : ' Удалить') + '</button>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  function adminRolesHTML(admin) {
    var editing = !!admin.rolesEditingId;
    var color = safeRoleColor(admin.rolesColor);
    var rolesCount = (state.roles || []).length;
    var name = normalizeRoleNameInput(admin.rolesName);
    var swatches = ROLE_COLORS.map(function (item) {
      return '<button type="button" class="role-swatch' + (item === color ? ' active' : '') + '" style="background:' + item + '" data-action="admin-role-color" data-color="' + item + '" aria-label="Цвет ' + item + '" title="' + item + '"' + (admin.roleSaving ? ' disabled' : '') + '></button>';
    }).join('');
    return '<div class="admin-section">' +
      '<div class="admin-card">' +
        '<div class="admin-card-head"><h4>' + (editing ? 'Изменить роль' : 'Новая роль') + '</h4>' +
          '<span class="admin-badge">' + esc(rolesCount + ' ' + UI.plural(rolesCount, ['роль', 'роли', 'ролей'])) + '</span></div>' +
        '<p class="admin-help">Название и цвет задаёте вы. Бейдж роли появится рядом с именем пользователя в чатах, списке чатов, профиле и составе групп.</p>' +
        '<div class="field"><label for="admin-role-name">Название роли</label>' +
          '<input id="admin-role-name" type="text" maxlength="24" placeholder="Например, «Художник»" autocomplete="off" value="' + esc(admin.rolesName || '') + '"' + (admin.roleSaving ? ' disabled' : '') + '>' +
          '<span class="field-hint">От 2 до 24 символов. Названия не должны повторяться.</span></div>' +
        '<div class="field"><label>Цвет роли</label>' +
          '<div class="role-color-row">' +
            '<span class="role-badge role-badge-preview" id="admin-role-preview" style="background:' + color + ';color:' + UI.contrastText(color) + '">' + esc(name || 'Роль') + '</span>' +
            '<div class="role-swatches" id="admin-role-swatches">' + swatches + '</div>' +
            '<label class="role-custom-color" title="Выбрать свой цвет"><input type="color" id="admin-role-color" value="' + color + '"' + (admin.roleSaving ? ' disabled' : '') + ' aria-label="Свой цвет роли"><span>Свой цвет</span></label>' +
          '</div></div>' +
        '<div class="admin-save-row">' +
          (editing ? '<button class="btn btn-ghost btn-sm" type="button" data-action="admin-role-cancel"' + (admin.roleSaving ? ' disabled' : '') + '>Отмена</button>' : '') +
          '<button class="btn btn-primary btn-sm" type="button" id="admin-role-save" data-action="admin-role-save"' + (admin.roleSaving || name.length < 2 ? ' disabled' : '') + '>' +
            (admin.roleSaving ? 'Сохраняем…' : (editing ? 'Сохранить изменения' : 'Создать роль')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="admin-list-head"><h4>Все роли</h4></div>' +
      '<div id="admin-roles-list">' + adminRolesListHTML(admin) + '</div>' +
      '<p class="admin-inline-note">' + UI.icon('info', 14) + '<span>При удалении роли она автоматически снимется у всех пользователей. Назначить роли можно во вкладке «Пользователи».</span></p>' +
    '</div>';
  }

  function updateAdminRoleFormControls() {
    var admin = state.admin;
    if (!admin || admin.tab !== 'roles') return;
    var name = normalizeRoleNameInput(admin.rolesName);
    var color = safeRoleColor(admin.rolesColor);
    var saveBtn = $('admin-role-save');
    if (saveBtn) {
      saveBtn.disabled = admin.roleSaving || name.length < 2;
      saveBtn.textContent = admin.roleSaving ? 'Сохраняем…' : (admin.rolesEditingId ? 'Сохранить изменения' : 'Создать роль');
    }
    var preview = $('admin-role-preview');
    if (preview) {
      preview.textContent = name || 'Роль';
      preview.style.background = color;
      preview.style.color = UI.contrastText(color);
    }
    var swatches = document.querySelectorAll('#admin-role-swatches .role-swatch');
    Array.prototype.forEach.call(swatches, function (btn) {
      btn.classList.toggle('active', String(btn.getAttribute('data-color') || '').toLowerCase() === color);
    });
    var colorInput = $('admin-role-color');
    if (colorInput && String(colorInput.value || '').toLowerCase() !== color) colorInput.value = color;
    var nameInput = $('admin-role-name');
    if (nameInput && nameInput.value !== String(admin.rolesName || '')) nameInput.value = String(admin.rolesName || '');
  }

  function refreshAdminRolesView() {
    var admin = state.admin;
    if (!admin || admin.tab !== 'roles') return;
    if (admin.roleDeleting && !roleById(admin.roleDeleting)) admin.roleDeleting = '';
    if (admin.rolesEditingId && !roleById(admin.rolesEditingId)) {
      resetAdminRoleForm(admin);
      var body = $('admin-body');
      if (body) body.innerHTML = adminRolesHTML(admin);
      return;
    }
    var list = $('admin-roles-list');
    if (list) list.innerHTML = adminRolesListHTML(admin);
    updateAdminRoleFormControls();
  }

  function setAdminRoleColor(color) {
    var admin = state.admin;
    if (!admin || admin.roleSaving) return;
    if (!/^#[0-9a-f]{6}$/i.test(String(color || ''))) return;
    admin.rolesColor = String(color).toLowerCase();
    updateAdminRoleFormControls();
  }

  function editAdminRole(roleId) {
    var admin = state.admin;
    var role = roleById(roleId);
    if (!admin || !role || admin.roleSaving) return;
    admin.rolesEditingId = role.id;
    admin.rolesName = role.name;
    admin.rolesColor = safeRoleColor(role.color);
    renderAdminBody();
    var body = $('admin-body');
    if (body) body.scrollTop = 0;
    var input = $('admin-role-name');
    if (input) {
      input.focus();
      try { input.select(); } catch (error) {}
    }
  }

  function cancelAdminRoleEdit() {
    var admin = state.admin;
    if (!admin || admin.roleSaving) return;
    resetAdminRoleForm(admin);
    renderAdminBody();
  }

  function saveAdminRole() {
    var admin = state.admin;
    if (!admin || admin.roleSaving) return;
    var name = normalizeRoleNameInput(admin.rolesName);
    if (name.length < 2) {
      toast('Название роли — от 2 до 24 символов.', 'error');
      var input = $('admin-role-name');
      if (input) input.focus();
      return;
    }
    var editingId = admin.rolesEditingId || '';
    admin.roleSaving = true;
    renderAdminBody();
    cloud.saveRole({ id: editingId, name: name, color: safeRoleColor(admin.rolesColor) }).then(function () {
      if (state.admin !== admin) return;
      admin.roleSaving = false;
      resetAdminRoleForm(admin);
      renderAdminBody();
      toast(editingId ? 'Роль обновлена' : 'Роль создана', 'success');
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.roleSaving = false;
      renderAdminBody();
      if (error && error.code === 'app/role-not-found' && editingId) resetAdminRoleForm(admin);
      toast(cloud.errorText(error), 'error');
    });
  }

  function deleteAdminRole(roleId) {
    var admin = state.admin;
    if (!admin || !roleId || admin.roleDeleting || admin.roleSaving) return;
    var role = roleById(roleId);
    if (!role) return;
    var members = roleMemberCount(roleId);
    var question = 'Удалить роль «' + role.name + '»?' +
      (members ? ' Она автоматически снимется у ' + members + ' ' + UI.plural(members, ['пользователя', 'пользователей', 'пользователей']) + '.' : '');
    if (!window.confirm(question)) return;
    admin.roleDeleting = roleId;
    renderAdminBody();
    cloud.deleteRole(roleId).then(function () {
      if (state.admin !== admin) return;
      admin.roleDeleting = '';
      if (admin.rolesEditingId === roleId) resetAdminRoleForm(admin);
      renderAdminBody();
      toast('Роль удалена', 'success');
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.roleDeleting = '';
      renderAdminBody();
      toast(cloud.errorText(error), 'error');
    });
  }

  function openUserRolesModal(uid) {
    var admin = state.admin;
    var target = state.users && state.users[uid];
    if (!admin || !target) {
      toast('Пользователь не найден.', 'error');
      return;
    }
    var roles = state.roles || [];
    if (!roles.length) {
      toast('Сначала создайте хотя бы одну роль во вкладке «Роли».', 'info');
      return;
    }
    var assigned = Array.isArray(state.userRoles && state.userRoles[uid]) ? state.userRoles[uid] : [];
    var rows = roles.map(function (role) {
      var color = safeRoleColor(role.color);
      var checked = assigned.indexOf(role.id) !== -1;
      return '<label class="role-check-row">' +
        '<input type="checkbox" name="user-role" value="' + esc(role.id) + '"' + (checked ? ' checked' : '') + '>' +
        '<span class="role-badge" style="background:' + color + ';color:' + UI.contrastText(color) + '">' + esc(role.name) + '</span>' +
      '</label>';
    }).join('');
    var html = '<div class="modal narrow user-roles-modal">' +
      '<header class="modal-head"><div><div class="modal-title">Роли пользователя</div>' +
      '<div class="modal-sub">' + esc(target.name || 'Участник') + (target.nickname ? ' · @' + esc(target.nickname) : '') + '</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-sub-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body">' +
        '<p class="admin-help">Отметьте роли, которые будут видны рядом с именем пользователя в чатах, профиле и списках. Если снять все отметки, роли исчезнут.</p>' +
        '<div class="role-check-list" id="user-roles-list">' + rows + '</div>' +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note">Изменения сразу появятся в чатах и профиле.</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-sub-modal">Отмена</button>' +
        '<button class="btn btn-primary btn-sm" type="button" data-action="admin-user-roles-save" data-uid="' + esc(uid) + '">Сохранить</button></footer>' +
      '</div>';
    openSubModal(html);
    admin.roleEditor = { uid: uid, saving: false };
  }

  function saveUserRolesModal(uid) {
    var admin = state.admin;
    if (!admin || !admin.roleEditor || admin.roleEditor.saving) return;
    if (admin.roleEditor.uid !== uid) return;
    var layer = state.subModal && state.subModal.element;
    if (!layer) return;
    var ids = Array.prototype.slice.call(layer.querySelectorAll('input[name="user-role"]:checked')).map(function (input) {
      return input.value;
    });
    if (ids.length > 20) {
      toast('У одного пользователя может быть не больше 20 ролей.', 'error');
      return;
    }
    admin.roleEditor.saving = true;
    var btn = layer.querySelector('[data-action="admin-user-roles-save"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Сохраняем…'; }
    cloud.setUserRoles(uid, ids).then(function () {
      if (state.admin !== admin) return;
      state.userRoles = state.userRoles || {};
      if (ids.length) state.userRoles[uid] = ids.slice();
      else delete state.userRoles[uid];
      applyRoleData();
      closeSubModal();
      refreshRolesUI();
      toast(ids.length ? 'Роли сохранены' : 'Роли сняты', 'success');
    }).catch(function (error) {
      if (state.admin !== admin) return;
      if (admin.roleEditor) admin.roleEditor.saving = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Сохранить'; }
      toast(cloud.errorText(error), 'error');
    });
  }

  function pendingStickersHTML(admin) {
    if (admin.processing) {
      return '<div class="admin-processing"><span class="mini-spinner"></span><span>Обрабатываем стикеры…</span></div>';
    }
    if (!admin.pending.length) return '';
    return '<div class="admin-pending-grid">' + admin.pending.map(function (item, index) {
      var animated = item && item.animated === true;
      var media;
      if (animated && item.previewUrl) {
        media = '<video class="admin-pending-video" src="' + esc(item.previewUrl) + '" poster="' + esc(item.url) + '" autoplay loop muted playsinline preload="auto" aria-hidden="true"></video>' +
          '<span class="sticker-play-badge" aria-hidden="true">' + UI.icon('play', 9) + '</span>';
      } else {
        media = '<img src="' + esc(item.url) + '" alt="' + esc(item.name) + '">' +
          (animated ? '<span class="sticker-play-badge" aria-hidden="true">' + UI.icon('play', 9) + '</span>' : '');
      }
      return '<div class="admin-pending-item' + (animated ? ' is-animated' : '') + (animated && item.previewUrl ? ' is-ready' : '') + '">' +
        '<div class="admin-pending-thumb">' + media + '</div>' +
        '<span class="admin-pending-name">' + esc(item.name) + '</span>' +
        '<button class="admin-pending-remove" type="button" data-action="admin-remove-sticker" data-index="' + index + '" aria-label="Убрать стикер" title="Убрать">' + UI.icon('x', 13) + '</button>' +
        '</div>';
    }).join('') + '</div>';
  }

  function adminStickersHTML(admin) {
    var title = String(admin.title || '');
    var editing = !!admin.editingPackId;
    var canSave = admin.pending.length > 0 && title.trim().length > 0 && !admin.saving && !admin.processing;
    var packs = admin.packs || [];
    var editBusy = admin.saving || admin.processing || !!admin.deleting;
    var saveLabel = admin.saving
      ? (admin.savePercent > 0 ? 'Сохраняем… ' + admin.savePercent + '%' : 'Сохраняем…')
      : (editing ? 'Сохранить изменения' : 'Сохранить коллекцию');
    var html = '<div class="admin-section">';
    if (admin.loadError) {
      html += '<div class="admin-warn">' + UI.icon('info', 16) + '<span>Не удалось загрузить ваши коллекции: ' + esc(admin.loadError) + '. Проверьте, что правила Firestore опубликованы.</span></div>';
    }
    html += '<div class="admin-card">' +
      '<div class="admin-card-head"><h4>' + (editing ? 'Редактирование коллекции' : 'Новая коллекция стикеров') + '</h4>' +
      '<span class="admin-badge">' + esc(admin.pending.length) + ' / ' + STICKER_MAX_PER_PACK + '</span></div>' +
      '<p class="admin-help">' + (editing
        ? 'Меняйте название, убирайте стикеры или добавляйте новые. Неизменённые стикеры и их видео останутся на месте, а убранные исчезнут у всех пользователей.'
        : 'Загрузите картинки PNG, WebP, JPG или GIF — или короткое видео MP4, WebM. Картинки уменьшатся до 256×256, из видео получится живой стикер 320×320 без звука (возьмём первые 3 секунды). Всё сохранится в Firestore и сразу появится у всех в разделе «Стикеры».') + '</p>' +
      '<div class="field"><label for="admin-pack-title">Название коллекции</label>' +
        '<input id="admin-pack-title" type="text" maxlength="40" placeholder="Например, «Мои стикеры»" value="' + esc(title) + '" autocomplete="off"' + (admin.saving ? ' disabled' : '') + '></div>' +
      '<input type="file" id="admin-sticker-files" accept="image/png,image/webp,image/jpeg,image/gif,video/mp4,video/webm,video/quicktime,video/ogg,video/*" multiple hidden>' +
      '<div class="admin-pack-actions">' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="admin-pick-stickers"' + (admin.processing || admin.saving || admin.pending.length >= STICKER_MAX_PER_PACK ? ' disabled' : '') + '>' + UI.icon('plus', 15) + ' Выбрать картинки или видео</button>' +
        (admin.pending.length ? '<button class="link-btn admin-clear-pending" type="button" data-action="admin-clear-pending"' + (admin.saving ? ' disabled' : '') + '>' + (editing ? 'Убрать все стикеры' : 'Очистить') + '</button>' : '') +
      '</div>' +
      pendingStickersHTML(admin) +
      '<div class="admin-save-row">' +
        (editing ? '<button class="btn btn-ghost btn-sm" type="button" data-action="admin-cancel-edit-pack"' + (admin.saving ? ' disabled' : '') + '>Отменить редактирование</button>' : '') +
        '<button class="btn btn-primary btn-sm" type="button" data-action="admin-save-pack"' + (canSave ? '' : ' disabled') + '>' + esc(saveLabel) + '</button>' +
      '</div>' +
    '</div>';

    html += '<div class="admin-list-head"><h4>Загруженные коллекции</h4>' +
      '<button class="link-btn" type="button" data-action="admin-refresh">Обновить</button></div>';
    if (!packs.length) {
      html += '<div class="admin-empty">Своих коллекций пока нет. В разделе стикеров показывается встроенная коллекция «Илюстики».</div>';
    } else {
      html += '<div class="admin-pack-list">' + packs.map(function (pack) {
        var count = (pack.stickers || []).length;
        var liveCount = (pack.stickers || []).filter(function (sticker) { return isAnimatedSticker(sticker); }).length;
        var deleting = admin.deleting === pack.id;
        var isEditing = admin.editingPackId === pack.id;
        return '<div class="admin-pack-row' + (isEditing ? ' is-editing' : '') + '">' +
          '<div class="admin-pack-thumbs">' + (pack.stickers || []).slice(0, 4).map(function (sticker) {
            var animatedThumb = isAnimatedSticker(sticker);
            return '<span class="admin-pack-thumb' + (animatedThumb ? ' is-animated' : '') + '">' +
              '<img src="' + esc(sticker.url) + '" alt="" loading="lazy">' +
              (animatedThumb ? '<span class="admin-pack-thumb-badge" aria-hidden="true">' + UI.icon('play', 8) + '</span>' : '') +
              '</span>';
          }).join('') + '</div>' +
          '<div class="admin-pack-info"><strong>' + esc(pack.title || 'Стикеры') + '</strong>' +
            '<span>' + esc(count + ' ' + UI.plural(count, ['стикер', 'стикера', 'стикеров']) + (liveCount ? ' · живых: ' + liveCount : '') + (isEditing ? ' · редактируется' : '')) + '</span></div>' +
          '<div class="admin-pack-buttons">' +
            '<button class="btn btn-ghost btn-sm" type="button" data-action="admin-edit-pack" data-pack-id="' + esc(pack.id) + '"' + (editBusy ? ' disabled' : '') + '>' +
              UI.icon('edit', 14) + ' Изменить</button>' +
            '<button class="btn btn-ghost btn-sm admin-delete-btn" type="button" data-action="admin-delete-pack" data-pack-id="' + esc(pack.id) + '"' + (deleting || admin.saving || admin.processing ? ' disabled' : '') + '>' +
              UI.icon('trash', 14) + (deleting ? ' Удаляем…' : ' Удалить') + '</button>' +
          '</div>' +
        '</div>';
      }).join('') + '</div>';
    }
    html += '</div>';
    return html;
  }

  function adminAnnouncementHTML(admin) {
    return '<div class="admin-section">' +
      '<div class="admin-card">' +
        '<h4>Объявление вверху списка чатов</h4>' +
        '<p class="admin-help">Короткий текст до 240 символов. Его увидят все пользователи вверху списка чатов, пока не скроют крестиком. Пустое поле — убрать объявление.</p>' +
        '<div class="field"><label for="admin-announce">Текст объявления</label>' +
          '<textarea id="admin-announce" maxlength="240" rows="3" placeholder="Например: «В пятницу в 20:00 обновляем стикеры — загляните!»">' + esc(admin.announcement || '') + '</textarea>' +
          '<span class="field-hint" id="admin-announce-state">Сейчас: ' + (admin.announcement && admin.announcement.trim() ? 'объявление опубликовано' : 'объявления нет') + '</span></div>' +
        '<div class="admin-save-row">' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="admin-announce-clear"' + (admin.savingAnnouncement || !String(admin.announcement || '').trim() ? ' disabled' : '') + '>Убрать объявление</button>' +
          '<button class="btn btn-primary btn-sm" type="button" data-action="admin-announce-save"' + (admin.savingAnnouncement || !String(admin.announcement || '').trim() ? ' disabled' : '') + '>' + (admin.savingAnnouncement ? 'Сохраняем…' : 'Опубликовать') + '</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function adminStatCard(label, value, hint) {
    return '<div class="admin-stat"><span class="admin-stat-label">' + esc(label) + '</span>' +
      '<strong class="admin-stat-value">' + esc(value) + '</strong>' +
      '<span class="admin-stat-hint">' + esc(hint || '') + '</span></div>';
  }

  /* ===== Админ-панель: графики статистики ===== */

  function adminChartDateKey(date) {
    return date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate();
  }

  function adminChartRangeLabel(buckets) {
    if (!buckets || !buckets.length) return '';
    var first = buckets[0].date;
    var last = buckets[buckets.length - 1].date;
    if (first.getFullYear() !== last.getFullYear()) {
      return first.getDate() + ' ' + MONTHS_GENITIVE[first.getMonth()] + ' ' + first.getFullYear() +
        ' — ' + last.getDate() + ' ' + MONTHS_GENITIVE[last.getMonth()] + ' ' + last.getFullYear();
    }
    if (first.getMonth() === last.getMonth()) {
      if (first.getDate() === last.getDate()) return last.getDate() + ' ' + MONTHS_GENITIVE[last.getMonth()];
      return first.getDate() + '–' + last.getDate() + ' ' + MONTHS_GENITIVE[last.getMonth()];
    }
    return first.getDate() + ' ' + MONTHS_GENITIVE[first.getMonth()] +
      ' — ' + last.getDate() + ' ' + MONTHS_GENITIVE[last.getMonth()];
  }

  function adminChartScale(maxValue) {
    var max = Math.max(0, Number(maxValue) || 0);
    if (max <= 4) return { max: 4, ticks: [0, 1, 2, 3, 4] };
    var rough = max / 4;
    var pow = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
    var norm = rough / pow;
    var factor = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    var step = factor * pow;
    var top = Math.ceil(max / step) * step;
    var ticks = [];
    for (var value = 0; value <= top + step / 1000; value += step) {
      ticks.push(Math.round(value * 100) / 100);
    }
    return { max: top, ticks: ticks };
  }

  function adminStatsSeries(users, chats, reports, days) {
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var buckets = [];
    var byKey = {};
    for (var i = days - 1; i >= 0; i -= 1) {
      var date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      var bucket = { date: date, key: adminChartDateKey(date), users: 0, chats: 0, reports: 0 };
      buckets.push(bucket);
      byKey[bucket.key] = bucket;
    }
    function add(items, field) {
      (Array.isArray(items) ? items : []).forEach(function (item) {
        var date = UI.toDate(item && item.createdAt);
        if (!date) return;
        var target = byKey[adminChartDateKey(date)];
        if (target) target[field] += 1;
      });
    }
    add(users, 'users');
    add(chats, 'chats');
    add(reports, 'reports');
    return buckets;
  }

  function adminChartPeriodButtons(activeDays) {
    return '<div class="admin-chart-periods" role="group" aria-label="Период графика">' +
      STATS_PERIODS.map(function (days) {
        var active = days === activeDays;
        return '<button class="admin-chart-period' + (active ? ' active' : '') + '" type="button" data-action="admin-chart-period" data-period="' + days + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
          esc(days + ' ' + UI.plural(days, ['день', 'дня', 'дней'])) + '</button>';
      }).join('') +
    '</div>';
  }

  function adminActivityChartHTML(users, chats, reports, days, flags) {
    var known = flags || {};
    var chatsKnown = known.chats !== false;
    var reportsKnown = known.reports !== false;
    var buckets = adminStatsSeries(users, chatsKnown ? chats : [], reportsKnown ? reports : [], days);
    var totals = { users: 0, chats: 0, reports: 0 };
    var maxValue = 0;
    buckets.forEach(function (bucket) {
      totals.users += bucket.users;
      if (chatsKnown) totals.chats += bucket.chats;
      if (reportsKnown) totals.reports += bucket.reports;
      maxValue = Math.max(maxValue, bucket.users, chatsKnown ? bucket.chats : 0, reportsKnown ? bucket.reports : 0);
    });
    var allKnown = chatsKnown && reportsKnown;
    var dense = days > 14;
    var html = '<div class="admin-card admin-chart-card admin-chart-wide">' +
      '<div class="admin-chart-head">' +
        '<div><h4>Новые пользователи, чаты и жалобы</h4>' +
          '<p class="admin-chart-sub">По дням · ' + esc(adminChartRangeLabel(buckets)) + '</p></div>' +
        adminChartPeriodButtons(days) +
      '</div>' +
      '<div class="admin-chart-legend">' +
        '<span class="admin-chart-legend-item"><i class="admin-chart-dot tone-users"></i>Пользователи <b>+' + totals.users + '</b></span>' +
        '<span class="admin-chart-legend-item"><i class="admin-chart-dot tone-chats"></i>Чаты <b>' + (chatsKnown ? '+' + totals.chats : '—') + '</b></span>' +
        '<span class="admin-chart-legend-item"><i class="admin-chart-dot tone-reports"></i>Жалобы <b>' + (reportsKnown ? '+' + totals.reports : '—') + '</b></span>' +
      '</div>';
    if (!maxValue) {
      html += '<div class="admin-chart-empty">' + (allKnown
        ? 'За выбранный период новых пользователей, чатов и жалоб нет. Выберите период побольше или загляните позже.'
        : 'Часть данных ещё не загружена или недоступна — график появится, когда все сведения будут готовы.') + '</div>';
    } else {
      var scale = adminChartScale(maxValue);
      var axis = '';
      var lines = '';
      scale.ticks.forEach(function (value) {
        var top = 100 - (value / scale.max) * 100;
        axis += '<span class="admin-bars-axis-label" style="top:' + top.toFixed(2) + '%">' + esc(String(value)) + '</span>';
        lines += '<i></i>';
      });
      var cols = '';
      buckets.forEach(function (bucket, index) {
        var dayTitle = UI.dayLabel(bucket.date) +
          ': пользователи — ' + bucket.users +
          ', чаты — ' + (chatsKnown ? bucket.chats : 'нет данных') +
          ', жалобы — ' + (reportsKnown ? bucket.reports : 'нет данных');
        var showTick = !dense || index === 0 || index === buckets.length - 1 || index % 5 === 0;
        function bar(field, tone, isKnown) {
          if (!isKnown || !bucket[field]) return '<span class="admin-bar is-zero ' + tone + '" style="height:0%"></span>';
          var height = Math.max(2, Math.min(100, (bucket[field] / scale.max) * 100));
          return '<span class="admin-bar ' + tone + '" style="height:' + height.toFixed(2) + '%"></span>';
        }
        cols += '<div class="admin-bar-day" title="' + esc(dayTitle) + '">' +
          '<div class="admin-bar-group">' +
            bar('users', 'tone-users', true) +
            bar('chats', 'tone-chats', chatsKnown) +
            bar('reports', 'tone-reports', reportsKnown) +
          '</div>' +
          '<span class="admin-bar-tick' + (showTick ? '' : ' is-empty') + '">' + esc(showTick ? String(bucket.date.getDate()) : '') + '</span>' +
        '</div>';
      });
      var aria = 'Столбчатый график за ' + days + ' ' + UI.plural(days, ['день', 'дня', 'дней']) + ': новые пользователи — ' + totals.users +
        ', новые чаты — ' + (chatsKnown ? totals.chats : 'нет данных') +
        ', новые жалобы — ' + (reportsKnown ? totals.reports : 'нет данных') + '.';
      html += '<div class="admin-bars' + (dense ? ' is-dense' : '') + '">' +
        '<div class="admin-bars-axis" aria-hidden="true">' + axis + '</div>' +
        '<div class="admin-bars-main">' +
          '<div class="admin-bars-grid" aria-hidden="true">' + lines + '</div>' +
          '<div class="admin-bars-cols" style="--chart-days:' + buckets.length + '" role="img" aria-label="' + esc(aria) + '">' + cols + '</div>' +
        '</div>' +
      '</div>';
      if (!allKnown) {
        html += '<p class="admin-chart-note">Часть данных о чатах или жалобах ещё не загружена либо недоступна — такие столбцы не показаны.</p>';
      }
    }
    html += '</div>';
    return html;
  }

  function adminChartPercent(value, total) {
    if (!total) return 0;
    return Math.round((value / total) * 100);
  }

  function adminDonutSVG(segments, total, centerValue, centerCaption, ariaLabel) {
    var radius = 42;
    var circumference = 2 * Math.PI * radius;
    var visible = segments.filter(function (segment) { return segment.value > 0; });
    var gap = visible.length > 1 ? 2.2 : 0;
    var rings = '';
    var offset = 0;
    visible.forEach(function (segment) {
      var length = (segment.value / total) * circumference;
      var draw = Math.max(length - gap, 0.8);
      rings += '<circle class="admin-donut-seg tone-' + segment.tone + '" cx="50" cy="50" r="' + radius + '"' +
        ' stroke-dasharray="' + draw.toFixed(2) + ' ' + (circumference - draw).toFixed(2) + '"' +
        ' stroke-dashoffset="' + (-(offset + gap / 2)).toFixed(2) + '">' +
        '<title>' + esc(segment.label + ': ' + segment.value + ' (' + adminChartPercent(segment.value, total) + '%)') + '</title></circle>';
      offset += length;
    });
    var valueY = centerCaption ? '48' : '56.5';
    return '<svg class="admin-donut" viewBox="0 0 100 100" role="img" aria-label="' + esc(ariaLabel) + '">' +
      '<circle class="admin-donut-track" cx="50" cy="50" r="' + radius + '"></circle>' +
      rings +
      '<text class="admin-donut-value" x="50" y="' + valueY + '" text-anchor="middle">' + esc(String(centerValue)) + '</text>' +
      (centerCaption ? '<text class="admin-donut-caption" x="50" y="59.5" text-anchor="middle">' + esc(centerCaption) + '</text>' : '') +
    '</svg>';
  }

  function adminDonutCardHTML(title, segments, options) {
    var opts = options || {};
    var html = '<div class="admin-card admin-chart-card admin-donut-card">' +
      '<div class="admin-chart-head"><div><h4>' + esc(title) + '</h4>' +
        (opts.subtitle ? '<p class="admin-chart-sub">' + esc(opts.subtitle) + '</p>' : '') +
      '</div></div>';
    if (opts.unavailable) {
      return html + '<div class="admin-chart-empty">' + esc(opts.unavailable) + '</div></div>';
    }
    var total = 0;
    segments.forEach(function (segment) { total += Math.max(0, Number(segment.value) || 0); });
    var aria = title + ': ' + segments.map(function (segment) {
      return segment.label + ' — ' + segment.value + ' (' + adminChartPercent(segment.value, total) + '%)';
    }).join(', ') + '.';
    var legend = segments.map(function (segment) {
      var pct = adminChartPercent(segment.value, total);
      var hint = segment.label + ': ' + segment.value + ' (' + pct + '%)';
      return '<div class="admin-donut-item" title="' + esc(hint) + '">' +
        '<i class="admin-chart-dot tone-' + segment.tone + '"></i>' +
        '<span class="admin-donut-label">' + esc(segment.label) + '</span>' +
        '<strong class="admin-donut-num">' + esc(String(segment.value)) + '</strong>' +
        '<span class="admin-donut-pct">' + pct + '%</span>' +
      '</div>';
    }).join('');
    html += '<div class="admin-donut-body">' +
      '<div class="admin-donut-visual">' + adminDonutSVG(segments, total, total, opts.centerCaption || 'всего', aria) + '</div>' +
      '<div class="admin-donut-legend">' + legend + '</div>' +
    '</div>';
    if (opts.emptyText && total === 0) html += '<p class="admin-chart-note">' + esc(opts.emptyText) + '</p>';
    html += '</div>';
    return html;
  }

  function adminRolesChartHTML(users) {
    var roles = Array.isArray(state.roles) ? state.roles : [];
    var html = '<div class="admin-card admin-chart-card admin-roles-chart-card">' +
      '<div class="admin-chart-head"><div><h4>Роли пользователей</h4>' +
        '<p class="admin-chart-sub">Сколько человек состоит в каждой роли</p></div></div>';
    if (!roles.length) {
      return html + '<div class="admin-chart-empty">Ролей пока нет. Создайте их на вкладке «Роли» и назначьте пользователям.</div></div>';
    }
    var userIds = users.map(function (user) { return user && (user.uid || user.id); }).filter(Boolean);
    var hasRole = {};
    var items = roles.map(function (role) {
      var roleId = role && role.id;
      var count = 0;
      userIds.forEach(function (uid) {
        var ids = state.userRoles && Array.isArray(state.userRoles[uid]) ? state.userRoles[uid] : [];
        if (roleId && ids.indexOf(roleId) !== -1) {
          count += 1;
          hasRole[uid] = true;
        }
      });
      return {
        id: roleId,
        name: (role && role.name) || 'Роль',
        color: safeRoleColor(role && role.color),
        count: count,
        muted: false
      };
    });
    var withoutRole = userIds.filter(function (uid) { return !hasRole[uid]; }).length;
    items.push({ id: '__none__', name: 'Без роли', color: '', count: withoutRole, muted: true });
    items.sort(function (a, b) {
      return (b.count - a.count) || String(a.name).localeCompare(String(b.name), 'ru');
    });
    var maxCount = 1;
    items.forEach(function (item) { if (item.count > maxCount) maxCount = item.count; });
    var rows = items.map(function (item) {
      var pct = item.count > 0 ? (item.count / maxCount) * 100 : 0;
      var hint = item.name + ': ' + item.count + ' ' + UI.plural(item.count, ['пользователь', 'пользователя', 'пользователей']) + ' (' + adminChartPercent(item.count, userIds.length) + '% от всех)';
      var fillStyle = 'width:' + pct.toFixed(2) + '%' + (item.muted ? '' : ';background:' + item.color);
      return '<div class="admin-hbar-row" title="' + esc(hint) + '">' +
        '<span class="admin-hbar-name"><i class="admin-hbar-dot"' + (item.muted ? '' : ' style="background:' + item.color + '"') + '></i><span>' + esc(item.name) + '</span></span>' +
        '<span class="admin-hbar-track"><span class="admin-hbar-fill' + (item.count > 0 ? '' : ' is-zero') + '" style="' + fillStyle + '"></span></span>' +
        '<strong class="admin-hbar-num">' + esc(String(item.count)) + '</strong>' +
      '</div>';
    }).join('');
    var aria = 'Пользователи по ролям: ' + items.map(function (item) {
      return item.name + ' — ' + item.count;
    }).join(', ') + '.';
    html += '<div class="admin-roles-bars" role="img" aria-label="' + esc(aria) + '">' + rows + '</div></div>';
    return html;
  }

  function adminStatsHTML(admin) {
    var users = state.users ? Object.keys(state.users).map(function (uid) { return state.users[uid]; }).filter(Boolean) : [];
    var usersCount = users.length;
    var onlineCount = users.filter(function (user) { return UI.isOnline(user); }).length;
    var newUsers = users.filter(function (user) { return adminWithinDays(user.createdAt, 7); }).length;
    var chats = Array.isArray(admin.chats) ? admin.chats : [];
    var chatsKnown = !admin.chatsError && !(admin.loading && admin.chats === null);
    var directs = chats.filter(function (chat) { return chat && chat.type === 'direct'; }).length;
    var groups = chats.filter(function (chat) { return chat && chat.type === 'group'; }).length;
    var newChats = chats.filter(function (chat) { return adminWithinDays(chat.createdAt, 7); }).length;
    var largestGroup = { count: 0, title: '' };
    chats.forEach(function (chat) {
      if (!chat || chat.type !== 'group') return;
      var count = Array.isArray(chat.members) ? chat.members.length : 0;
      if (count > largestGroup.count) {
        largestGroup = { count: count, title: String(chat.title || 'Группа') };
      }
    });
    var packs = admin.packs || [];
    var customPacks = packs.length;
    var customStickers = 0;
    var liveStickers = 0;
    packs.forEach(function (pack) {
      (Array.isArray(pack.stickers) ? pack.stickers : []).forEach(function (sticker) {
        customStickers += 1;
        if (isAnimatedSticker(sticker)) liveStickers += 1;
      });
    });
    var builtin = window.AppStickers && typeof window.AppStickers.builtinCount === 'function'
      ? window.AppStickers.builtinCount() : 0;
    var rolesCount = (state.roles || []).length;
    var usersWithRoles = Object.keys(state.userRoles || {}).filter(function (uid) {
      return !!(state.users && state.users[uid] && Array.isArray(state.userRoles[uid]) && state.userRoles[uid].length);
    }).length;
    var counts = adminReportCounts();
    var reportsKnown = state.reportsReady && !state.reportsError;
    var announcementText = String(state.announcement || '').trim();
    var largestHint = 'Групп пока нет';
    if (chatsKnown && largestGroup.count) {
      largestHint = largestGroup.title + ' · ' + largestGroup.count + ' ' + UI.plural(largestGroup.count, ['участник', 'участника', 'участников']);
    }
    var statsPeriod = STATS_PERIODS.indexOf(Number(admin.statsPeriod)) !== -1 ? Number(admin.statsPeriod) : 14;
    var reports = Array.isArray(state.reports) ? state.reports : [];
    var chatsUnavailable = '';
    if (!chatsKnown) {
      chatsUnavailable = admin.chatsError
        ? 'Данные о чатах недоступны. Проверьте правила Firestore.'
        : 'Загружаем данные о чатах…';
    }
    var reportsUnavailable = '';
    if (!reportsKnown) {
      reportsUnavailable = state.reportsError
        ? 'Жалобы недоступны. Проверьте правила Firestore.'
        : 'Загружаем жалобы…';
    }
    var chartChats = adminDonutCardHTML('Типы чатов', [
      { label: 'Личные', value: directs, tone: 'direct' },
      { label: 'Группы', value: groups, tone: 'group' }
    ], {
      centerCaption: 'всего',
      unavailable: chatsUnavailable,
      emptyText: 'Чатов пока нет — создайте личный или групповой чат, и диаграмма заполнится.'
    });
    var chartReports = adminDonutCardHTML('Жалобы по статусам', [
      { label: 'Новые', value: counts.open, tone: 'open' },
      { label: 'В работе', value: counts.in_progress, tone: 'progress' },
      { label: 'Решены', value: counts.resolved, tone: 'resolved' },
      { label: 'Отклонены', value: counts.dismissed, tone: 'dismissed' }
    ], {
      centerCaption: 'всего',
      unavailable: reportsUnavailable,
      emptyText: 'Жалоб пока нет — как только пользователи начнут сообщать о нарушениях, они появятся здесь.'
    });
    var chartsHTML = '<div class="admin-charts">' +
      '<div class="admin-charts-title"><h4>Графики</h4><span>Только счётчики и метаданные — без чтения переписки</span></div>' +
      adminActivityChartHTML(users, chats, reports, statsPeriod, { chats: chatsKnown, reports: reportsKnown }) +
      '<div class="admin-chart-grid">' + chartChats + chartReports + '</div>' +
      adminRolesChartHTML(users) +
    '</div>';
    var html = '<div class="admin-section">';
    if (admin.loading) {
      html += '<div class="admin-processing"><span class="mini-spinner"></span><span>Считаем данные…</span></div>';
    }
    if (admin.chatsError) {
      html += '<div class="admin-warn">' + UI.icon('info', 16) + '<span>Список всех чатов недоступен: ' + esc(admin.chatsError) + '. Опубликуйте firestore.rules с правами администратора.</span></div>';
    }
    if (state.reportsError) {
      html += '<div class="admin-warn">' + UI.icon('info', 16) + '<span>Жалобы недоступны: ' + esc(state.reportsError) + '. Опубликуйте firestore.rules с правилами для reports.</span></div>';
    }
    html += '<div class="admin-stats">' +
      adminStatCard('Пользователи', usersCount, 'Онлайн: ' + onlineCount + ' · новые за 7 дней: ' + newUsers) +
      adminStatCard('Чаты', chatsKnown ? chats.length : '—', chatsKnown
        ? ('Личных: ' + directs + ' · групп: ' + groups + ' · новые за 7 дней: ' + newChats)
        : 'Данные о чатах недоступны') +
      adminStatCard('Открытые жалобы', reportsKnown ? counts.open : '—', reportsKnown
        ? ('В работе: ' + counts.in_progress + ' · всего: ' + counts.all + ' · решено: ' + counts.resolved)
        : 'Жалобы недоступны') +
      adminStatCard('Роли', rolesCount, 'Пользователей с ролями: ' + usersWithRoles) +
      adminStatCard('Свои стикеры', customStickers, 'Коллекций: ' + customPacks + ' · живых: ' + liveStickers) +
      adminStatCard('Встроенные стикеры', builtin, 'Коллекция «Илюстики»') +
      adminStatCard('Крупнейшая группа', chatsKnown ? (largestGroup.count || '—') : '—', chatsKnown ? largestHint : 'Данные о чатах недоступны') +
      adminStatCard('Объявление', announcementText ? 'Есть' : 'Нет', announcementText
        ? announcementText.slice(0, 70) + (announcementText.length > 70 ? '…' : '')
        : 'Вверху списка чатов пусто') +
    '</div>' +
    chartsHTML +
    '<div class="admin-card admin-about-card">' +
      '<h4>Как это работает</h4>' +
      '<p class="admin-help">«Илюстограм» работает на бесплатном тарифе Firebase Spark: фото, файлы, голосовые и видеосообщения хранятся частями в Firestore, без Firebase Storage. Стикеры из этой панели — обычные и живые видео-стикеры — тоже сохраняются в Firestore и доступны всем пользователям.</p>' +
      '<p class="admin-help">Графики строятся по тем же открытым счётчикам: датам регистрации публичных профилей, метаданным чатов, жалобам и ролям. Личная переписка и файлы для них не читаются.</p>' +
      '<p class="admin-help">Администраторы задаются списком UID: в <code>js/firebase-config.js</code> и в функции <code>adminUids()</code> файла <code>firestore.rules</code>. Администраторы не видят личную переписку, файлы и email пользователей — только публичные профили, метаданные чатов, жалобы и стикеры.</p>' +
    '</div>' +
    '<div class="admin-save-row"><button class="btn btn-ghost btn-sm" type="button" data-action="admin-refresh">' + UI.icon('refresh', 15) + ' Обновить данные</button></div>' +
    '</div>';
    return html;
  }

  function renderAdminBody() {
    var admin = state.admin;
    var body = $('admin-body');
    if (!admin || !body) return;
    updateAdminTabs();
    if (admin.tab === 'users') body.innerHTML = adminUsersHTML(admin);
    else if (admin.tab === 'chats') body.innerHTML = adminChatsHTML(admin);
    else if (admin.tab === 'reports') body.innerHTML = adminReportsHTML(admin);
    else if (admin.tab === 'roles') body.innerHTML = adminRolesHTML(admin);
    else if (admin.tab === 'announcement') body.innerHTML = adminAnnouncementHTML(admin);
    else if (admin.tab === 'stats') body.innerHTML = adminStatsHTML(admin);
    else {
      body.innerHTML = adminStickersHTML(admin);
      startPlayback(body);
    }
  }

  function updateAdminStickersControls() {
    var admin = state.admin;
    if (!admin || admin.tab !== 'stickers') return;
    var btn = document.querySelector('#admin-body [data-action="admin-save-pack"]');
    if (!btn) return;
    btn.disabled = !(admin.pending.length > 0 && String(admin.title || '').trim().length > 0 && !admin.saving && !admin.processing);
  }

  function updateAdminAnnouncementControls() {
    var admin = state.admin;
    if (!admin || admin.tab !== 'announcement') return;
    var hasText = !!String(admin.announcement || '').trim();
    var busy = !!admin.savingAnnouncement;
    var clearBtn = document.querySelector('#admin-body [data-action="admin-announce-clear"]');
    var saveBtn = document.querySelector('#admin-body [data-action="admin-announce-save"]');
    if (clearBtn) clearBtn.disabled = busy || !hasText;
    if (saveBtn) saveBtn.disabled = busy || !hasText;
    var hint = $('admin-announce-state');
    if (hint) {
      hint.textContent = 'Сейчас: ' + (state.announcement && state.announcement.trim() ? 'объявление опубликовано' : 'объявления нет');
    }
  }

  function startAdminEditPack(packId) {
    var admin = state.admin;
    if (!admin || !packId || admin.saving || admin.processing) return;
    var pack = (admin.packs || []).filter(function (item) { return item && item.id === packId; })[0];
    if (!pack) {
      toast('Коллекция не найдена — обновите список.', 'error');
      return;
    }
    admin.pending.forEach(releasePendingSticker);
    admin.editingPackId = pack.id;
    admin.title = String(pack.title || '');
    admin.pending = (Array.isArray(pack.stickers) ? pack.stickers : []).map(function (sticker) {
      return {
        id: String(sticker.id || ''),
        name: String(sticker.name || 'Стикер'),
        url: String(sticker.url || ''),
        contentType: String(sticker.contentType || ''),
        animated: sticker.animated === true,
        fileId: sticker.fileId || '',
        fileSize: sticker.fileSize || 0,
        fileChunks: sticker.fileChunks || 0,
        videoBlob: null,
        previewUrl: ''
      };
    });
    renderAdminBody();
    startPlayback($('admin-body'));
    var body = $('admin-body');
    if (body) body.scrollTop = 0;
    var input = $('admin-pack-title');
    if (input) {
      input.focus();
      try { input.select(); } catch (error) {}
    }
  }

  function cancelAdminEditPack() {
    var admin = state.admin;
    if (!admin || admin.saving || admin.processing) return;
    admin.pending.forEach(releasePendingSticker);
    admin.pending = [];
    admin.title = '';
    admin.editingPackId = '';
    renderAdminBody();
    startPlayback($('admin-body'));
    var body = $('admin-body');
    if (body) body.scrollTop = 0;
  }

  function releasePendingSticker(item) {
    if (item && item.previewUrl) {
      try { URL.revokeObjectURL(item.previewUrl); } catch (error) {}
      item.previewUrl = '';
    }
  }

  function handleAdminStickerFiles(files) {
    var admin = state.admin;
    if (!admin || admin.processing || admin.saving) return;
    var list = (files || []).slice();
    if (!list.length) return;
    var supported = list.filter(function (file) {
      var type = String((file && file.type) || '').toLowerCase();
      return /^image\/(png|jpeg|webp|gif)$/.test(type) || /^video\//.test(type);
    });
    if (supported.length !== list.length) {
      toast('Некоторые файлы пропущены: подходят картинки PNG, WebP, JPG, GIF и видео MP4 или WebM.', 'info');
    }
    if (!supported.length) {
      toast('Выберите картинки PNG, WebP, JPG, GIF или видео MP4, WebM.', 'error');
      return;
    }
    var free = STICKER_MAX_PER_PACK - admin.pending.length;
    if (free <= 0) {
      toast('В коллекции уже ' + STICKER_MAX_PER_PACK + ' стикера — это максимум.', 'error');
      return;
    }
    if (supported.length > free) {
      supported = supported.slice(0, free);
      toast('В коллекцию поместилось только ' + free + ' ' + UI.plural(free, ['новый стикер', 'новых стикера', 'новых стикеров']) + '.', 'info');
    }
    admin.processing = true;
    renderAdminBody();
    Promise.all(supported.map(function (file) {
      return prepareStickerFile(file).then(function (item) { return item; }).catch(function () { return null; });
    })).then(function (results) {
      if (state.admin !== admin) {
        results.forEach(releasePendingSticker);
        return;
      }
      admin.processing = false;
      var good = results.filter(Boolean);
      var failed = results.length - good.length;
      good.forEach(function (item) {
        if (admin.pending.length < STICKER_MAX_PER_PACK) admin.pending.push(item);
        else releasePendingSticker(item);
      });
      renderAdminBody();
      startPlayback($('admin-body'));
      if (failed) {
        toast('Не удалось обработать ' + failed + ' ' + UI.plural(failed, ['файл', 'файла', 'файлов']) + '. Картинки — до 8 МБ (GIF — до 120 КБ), видео — до 3 секунд в формате MP4 или WebM.', 'error');
      } else if (good.length) {
        var liveCount = good.filter(function (item) { return item && item.animated === true; }).length;
        toast('Добавлено ' + good.length + ' ' + UI.plural(good.length, ['стикер', 'стикера', 'стикеров']) + (liveCount ? ' (живых: ' + liveCount + ')' : '') + (admin.editingPackId ? '. Нажмите «Сохранить изменения».' : '. Нажмите «Сохранить коллекцию».'), 'success');
      }
    });
  }

  function removeAdminPendingSticker(index) {
    var admin = state.admin;
    if (!admin || admin.saving) return;
    var idx = Number(index);
    if (isNaN(idx) || idx < 0 || idx >= admin.pending.length) return;
    releasePendingSticker(admin.pending[idx]);
    admin.pending.splice(idx, 1);
    renderAdminBody();
    startPlayback($('admin-body'));
  }

  function clearAdminPendingStickers() {
    var admin = state.admin;
    if (!admin || admin.saving) return;
    admin.pending.forEach(releasePendingSticker);
    admin.pending = [];
    renderAdminBody();
  }

  function saveAdminPack() {
    var admin = state.admin;
    if (!admin || admin.saving || admin.processing) return;
    var title = String(admin.title || '').trim();
    if (!title) {
      toast('Введите название коллекции', 'error');
      var input = $('admin-pack-title');
      if (input) input.focus();
      return;
    }
    if (!admin.pending.length) {
      toast('Добавьте хотя бы один стикер', 'error');
      return;
    }
    var total = admin.pending.reduce(function (sum, item) {
      return sum + String(item.url || '').length + String(item.name || '').length + (item.animated === true ? 160 : 80);
    }, 0);
    if (total > STICKER_PACK_MAX_CHARS) {
      toast('Коллекция получилась слишком большой для Firestore. Уберите несколько стикеров или загрузите картинки поменьше.', 'error');
      return;
    }
    var editingPackId = admin.editingPackId || '';
    admin.saving = true;
    admin.savePercent = 0;
    admin.loadError = '';
    renderAdminBody();
    cloud.saveStickerPack({ packId: editingPackId, title: title, stickers: admin.pending }, function (percent) {
      if (state.admin !== admin) return;
      admin.savePercent = percent;
      var btn = document.querySelector('#admin-body [data-action="admin-save-pack"]');
      if (btn) btn.textContent = 'Сохраняем… ' + percent + '%';
    }).then(function () {
      if (state.admin !== admin) {
        admin.pending.forEach(releasePendingSticker);
        return;
      }
      admin.saving = false;
      admin.savePercent = 0;
      admin.pending.forEach(releasePendingSticker);
      admin.pending = [];
      admin.title = '';
      admin.editingPackId = '';
      toast(editingPackId ? 'Коллекция обновлена' : 'Коллекция стикеров сохранена', 'success');
      renderAdminBody();
      loadStickerPacks();
      refreshAdminPacks();
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.saving = false;
      admin.savePercent = 0;
      renderAdminBody();
      startPlayback($('admin-body'));
      toast(cloud.errorText(error), 'error');
      refreshAdminPacks();
    });
  }

  function deleteAdminPack(packId) {
    var admin = state.admin;
    if (!admin || !packId || admin.deleting) return;
    var pack = admin.packs.filter(function (item) { return item.id === packId; })[0];
    if (!pack) return;
    if (!window.confirm('Удалить коллекцию «' + (pack.title || 'Стикеры') + '»? Она исчезнет у всех пользователей.')) return;
    admin.deleting = packId;
    renderAdminBody();
    cloud.deleteStickerPack(packId).then(function () {
      if (state.admin !== admin) return;
      admin.deleting = '';
      if (state.activeStickerPack === packId) state.activeStickerPack = null;
      if (admin.editingPackId === packId) {
        admin.pending.forEach(releasePendingSticker);
        admin.pending = [];
        admin.title = '';
        admin.editingPackId = '';
      }
      toast('Коллекция удалена', 'success');
      loadStickerPacks();
      refreshAdminPacks();
      renderAdminBody();
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.deleting = '';
      renderAdminBody();
      toast(cloud.errorText(error), 'error');
    });
  }

  function saveAdminAnnouncement(text) {
    var admin = state.admin;
    if (!admin || admin.savingAnnouncement) return;
    var clean = String(text === undefined || text === null ? admin.announcement : text).trim().slice(0, 240);
    admin.announcement = clean;
    admin.announcementTouched = false;
    admin.savingAnnouncement = true;
    renderAdminBody();
    cloud.setAnnouncement(clean).then(function () {
      if (state.admin !== admin) return;
      admin.savingAnnouncement = false;
      applyAnnouncement(clean);
      renderAdminBody();
      toast(clean ? 'Объявление опубликовано' : 'Объявление убрано', 'success');
    }).catch(function (error) {
      if (state.admin !== admin) return;
      admin.savingAnnouncement = false;
      renderAdminBody();
      toast(cloud.errorText(error), 'error');
    });
  }

  /* ============================================================
     Модальные окна
     ============================================================ */
  function openModal(html, options) {
    closeModal();
    closeMsgMenu();
    closeMentionPop();
    var backdrop = document.createElement('div');
    backdrop.className = (options && options.className) || 'modal-backdrop';
    backdrop.innerHTML = html;
    dom.modalRoot.appendChild(backdrop);
    document.body.classList.add('modal-open');
    state.modal = {
      type: 'modal',
      element: backdrop,
      previousFocus: document.activeElement
    };
    backdrop.addEventListener('mousedown', function (event) {
      if (event.target === backdrop) closeModal();
    });
    setTimeout(function () {
      var focusable = backdrop.querySelector('[autofocus], input, textarea, select, button:not([disabled])');
      if (focusable) focusable.focus({ preventScroll: true });
    }, 30);
  }

  // Вложенное окно поверх текущего (например, выбор ролей пользователя
  // в админ-панели). Не сбрасывает state.modal и состояние админки.
  function openSubModal(html) {
    closeSubModal();
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop sub-modal-backdrop';
    backdrop.innerHTML = html;
    dom.modalRoot.appendChild(backdrop);
    state.subModal = {
      element: backdrop,
      previousFocus: document.activeElement
    };
    backdrop.addEventListener('mousedown', function (event) {
      if (event.target === backdrop) closeSubModal();
    });
    setTimeout(function () {
      var focusable = backdrop.querySelector('[autofocus], input:not([disabled]), textarea:not([disabled]), button:not([disabled])');
      if (focusable) focusable.focus({ preventScroll: true });
    }, 30);
  }

  function closeSubModal() {
    var sub = state.subModal;
    if (!sub) return;
    state.subModal = null;
    if (state.admin) {
      state.admin.roleEditor = null;
      state.admin.punishmentEditor = null;
    }
    if (sub.element && sub.element.parentNode) sub.element.parentNode.removeChild(sub.element);
    if (sub.previousFocus && typeof sub.previousFocus.focus === 'function' && document.body.contains(sub.previousFocus)) {
      try { sub.previousFocus.focus({ preventScroll: true }); } catch (error) {}
    }
  }

  function closeModal() {
    var modal = state.modal;
    if (!modal) return;
    state.modal = null;
    closeSubModal();
    state.reportDraft = null;
    closeLightbox();
    closeAvatarCrop();
    if (modal.element && modal.element.parentNode) modal.element.parentNode.removeChild(modal.element);
    document.body.classList.remove('modal-open');
    if (modal.type === 'modal') {
      state.newChat = null;
      if (state.admin && Array.isArray(state.admin.pending)) state.admin.pending.forEach(releasePendingSticker);
      state.admin = null;
      state.profileDraft = null;
      state.savedNoteDraft = '';
      state.groupInfo = null;
      if (state.profilePreviewUrl) { URL.revokeObjectURL(state.profilePreviewUrl); state.profilePreviewUrl = null; }
    }
    if (modal.previousFocus && typeof modal.previousFocus.focus === 'function') {
      try { modal.previousFocus.focus({ preventScroll: true }); } catch (error) {}
    }
  }

  function trapFocus(event) {
    if (event.key !== 'Tab') return;
    var activeLayer = state.subModal && state.subModal.element ? state.subModal : state.modal;
    if (!activeLayer || !activeLayer.element) return;
    var focusables = activeLayer.element.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]');
    if (!focusables.length) return;
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ============================================================
     Демо
     ============================================================ */
  function updateDemoBar() {
    if (!dom.demoBar) return;
    var isDemo = !!(cloud && cloud.demo);
    dom.demoBar.hidden = !isDemo;
    if (!isDemo) return;
    var users = cloud.demoUsers || [];
    if (dom.demoUserSelect) {
      dom.demoUserSelect.innerHTML = users.map(function (user) {
        return '<option value="' + esc(user.uid) + '"' + (state.user && state.user.uid === user.uid ? ' selected' : '') + '>' + esc(user.name) + '</option>';
      }).join('');
    }
  }

  function switchDemoUser(uid) {
    if (!cloud.demo || !cloud.switchUser) return;
    cloud.switchUser(uid).then(function (user) {
      if (user) toast('Вы вошли как ' + (user.displayName || user.email || 'демо-пользователь'), 'success');
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
    });
  }

  function resetDemo() {
    if (!cloud.demo || !cloud.resetDemo) return;
    cloud.resetDemo();
    try { sessionStorage.setItem(DEMO_KEY, '1'); } catch (error) {}
    window.location.reload();
  }

  /* ============================================================
     События
     ============================================================ */
  function bindEvents() {
    document.addEventListener('click', handleClick);
    document.addEventListener('submit', handleSubmit);
    document.addEventListener('input', handleInput);
    document.addEventListener('change', handleChange);
    document.addEventListener('keydown', handleKeydown);
    window.addEventListener('online', function () {
      updateNetworkUI();
      if (state.user) cloud.setPresence(true).catch(function () {});
      markActiveRead();
    });
    window.addEventListener('offline', function () {
      updateNetworkUI();
    });
    document.addEventListener('visibilitychange', function () {
      if (!state.user) return;
      if (document.visibilityState === 'visible') {
        cloud.setPresence(true).catch(function () {});
        markActiveRead();
      } else {
        stopTyping();
        cloud.setPresence(false).catch(function () {});
      }
    });
    window.addEventListener('pagehide', function () {
      if (state.user) {
        stopTyping();
        if (state.recording) cancelRecording(true);
        cloud.setPresence(false).catch(function () {});
      }
    });
    if (dom.messagesWrap) {
      dom.messagesWrap.addEventListener('scroll', handleMessagesScroll, { passive: true });
    }
    if (dom.conversation) {
      dom.conversation.addEventListener('dragenter', handleDragEnter);
      dom.conversation.addEventListener('dragover', handleDragOver);
      dom.conversation.addEventListener('dragleave', handleDragLeave);
      dom.conversation.addEventListener('drop', handleDrop);
    }
    document.addEventListener('loadedmetadata', function (event) {
      var target = event.target;
      if (target && target.classList && target.classList.contains('voice-audio')) fixVoiceDuration(target);
    }, true);
    if (dom.messageInput) {
      dom.messageInput.addEventListener('paste', handlePaste);
      dom.messageInput.addEventListener('keydown', function (event) {
        var mention = state.mentionState;
        if (mention && mention.items.length) {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            moveMention(1);
            return;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            moveMention(-1);
            return;
          }
          if ((event.key === 'Enter' || event.key === 'Tab') && !event.isComposing) {
            event.preventDefault();
            pickMention(mention.index);
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeMentionPop();
            return;
          }
        }
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          if (state.editing) submitEdit();
          else sendCurrentMessage();
        }
      });
      dom.messageInput.addEventListener('keyup', function (event) {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
          detectMention();
        }
      });
    }
    if (dom.messages) {
      dom.messages.addEventListener('pointerdown', startLongPress);
      dom.messages.addEventListener('pointermove', moveLongPress);
      dom.messages.addEventListener('pointerup', endLongPress);
      dom.messages.addEventListener('pointercancel', cancelLongPress);
      dom.messages.addEventListener('pointerleave', cancelLongPress);
    }
    function primeOnGesture() { primeAudio(); }
    document.addEventListener('pointerdown', primeOnGesture, { passive: true });
    document.addEventListener('keydown', primeOnGesture, { passive: true });
  }

  function handleClick(event) {
    if (state.suppressClick) {
      state.suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    var cropBtn = event.target.closest('[data-crop-action]');
    if (cropBtn) {
      if (cropBtn.disabled) return;
      handleCropAction(cropBtn.getAttribute('data-crop-action'));
      return;
    }
    if (state.avatarCrop && event.target.classList && event.target.classList.contains('crop-backdrop')) {
      closeAvatarCrop();
      return;
    }
    var zoomEl = event.target.closest('[data-avatar-zoom]');
    if (zoomEl) {
      var zoomSrc = zoomEl.getAttribute('data-src');
      if (zoomSrc) {
        event.preventDefault();
        openLightbox(zoomSrc, zoomEl.getAttribute('data-name') || 'Фото', { avatar: true });
        return;
      }
    }
    var savedScope = event.target.closest('.saved-item[data-saved-id]');
    if (savedScope) {
      var savedFile = event.target.closest('a.file-card[data-attachment-id]');
      if (savedFile) {
        if (savedFile.getAttribute('data-state') !== 'ready') {
          event.preventDefault();
          var savedFileState = savedFile.getAttribute('data-state');
          if (savedFileState === 'error' || savedFileState === 'idle') loadSavedAttachmentElement(savedFile);
        }
        return;
      }
      var savedMedia = event.target.closest('.voice-msg, .video-note');
      if (savedMedia) {
        var savedMediaState = savedMedia.getAttribute('data-state');
        if (savedMediaState !== 'ready') {
          if (savedMediaState === 'idle' || savedMediaState === 'error') {
            event.preventDefault();
            loadSavedAttachmentElement(savedMedia);
          }
          return;
        }
        return;
      }
      var savedImage = event.target.closest('.msg-image-btn[data-attachment-id]');
      if (savedImage && !savedImage.getAttribute('data-src')) {
        if (savedImage.getAttribute('data-state') === 'error') {
          event.preventDefault();
          loadSavedAttachmentElement(savedImage);
        }
        return;
      }
    }
    var pendingFile = event.target.closest('a.file-card[data-attachment-id]');
    if (pendingFile && pendingFile.getAttribute('data-state') !== 'ready') {
      event.preventDefault();
      var fileState = pendingFile.getAttribute('data-state');
      if (fileState === 'error' || fileState === 'idle') retryAttachmentElement(pendingFile);
      return;
    }
    var mediaPending = event.target.closest('.voice-msg, .video-note');
    if (mediaPending && mediaPending.getAttribute('data-state') !== 'ready') {
      var mediaState = mediaPending.getAttribute('data-state');
      if (mediaState === 'idle' || mediaState === 'error') {
        event.preventDefault();
        retryAttachmentElement(mediaPending);
      }
      return;
    }
    var actionEl = event.target.closest('[data-action]');
    if (state.msgMenu) {
      var inMsgMenu = event.target.closest('#msg-menu-root');
      var msgMenuToggle = event.target.closest('[data-action="msg-menu"]');
      if (!inMsgMenu && !msgMenuToggle) closeMsgMenu();
    }
    if (state.mentionState) {
      var inMentionPop = event.target.closest('#mention-pop');
      if (!inMentionPop && event.target !== dom.messageInput) closeMentionPop();
    }
    if (state.emojiOpen) {
      var picker = dom.emojiPicker;
      var toggle = event.target.closest('[data-action="emoji-toggle"]');
      if (picker && !picker.contains(event.target) && !toggle) closeEmoji();
    }
    if (state.stickerOpen) {
      var stickerPicker = dom.stickerPicker;
      var stickerToggle = event.target.closest('[data-action="sticker-toggle"]');
      if (stickerPicker && !stickerPicker.contains(event.target) && !stickerToggle) closeSticker();
    }
    if (!actionEl) return;
    var action = actionEl.getAttribute('data-action');
    if (actionEl.disabled) return;

    switch (action) {
      case 'toggle-theme':
        toggleTheme();
        break;
      case 'auth-tab':
        setAuthMode(actionEl.getAttribute('data-tab'));
        break;
      case 'forgot':
        requestPasswordReset();
        break;
      case 'start-demo':
        startDemo();
        break;
      case 'exit-demo':
        exitDemo();
        break;
      case 'reload':
        window.location.reload();
        break;
      case 'new-chat':
        openNewChat();
        break;
      case 'notify-settings':
      case 'open-notify-settings':
        openNotifySettings();
        break;
      case 'notify-request':
        requestNotifyPermission();
        break;
      case 'notify-test':
        testNotifySound();
        break;
      case 'msg-menu':
        openMsgMenu(actionEl.getAttribute('data-msg-id'), actionEl);
        break;
      case 'msg-react':
      case 'reaction-chip':
        toggleReaction(actionEl.getAttribute('data-msg-id'), actionEl.getAttribute('data-emoji'));
        break;
      case 'reply-msg': {
        var replyMessage = messageById(actionEl.getAttribute('data-msg-id'));
        if (replyMessage) startReply(replyMessage);
        break;
      }
      case 'edit-msg': {
        var editMessage = messageById(actionEl.getAttribute('data-msg-id'));
        if (editMessage) startEditMessage(editMessage);
        break;
      }
      case 'delete-msg':
        deleteMessageById(actionEl.getAttribute('data-msg-id'));
        break;
      case 'report-msg':
        openReportModal(actionEl.getAttribute('data-msg-id'));
        break;
      case 'copy-msg':
        copyMessageText(actionEl.getAttribute('data-msg-id'));
        break;
      case 'save-msg': {
        var savedTarget = messageById(actionEl.getAttribute('data-msg-id'));
        if (savedTarget) toggleSavedMessage(savedTarget);
        break;
      }
      case 'open-saved':
        openSaved();
        break;
      case 'saved-retry':
        retrySaved();
        break;
      case 'saved-delete':
        deleteSavedItem(actionEl.getAttribute('data-item-id'));
        break;
      case 'saved-clear':
        clearSavedItems();
        break;
      case 'saved-open':
        openSavedOriginal(actionEl.getAttribute('data-chat-id'), actionEl.getAttribute('data-msg-id'));
        break;
      case 'pin-msg': {
        var pinMessageItem = messageById(actionEl.getAttribute('data-msg-id'));
        if (pinMessageItem) pinMessage(pinMessageItem);
        break;
      }
      case 'unpin-msg':
      case 'unpin-pinned':
        unpinMessage();
        break;
      case 'cancel-reply':
        cancelReply();
        break;
      case 'cancel-edit':
        cancelEdit();
        break;
      case 'jump-message':
        jumpToMessage(actionEl.getAttribute('data-msg-id'));
        break;
      case 'mention-pick':
        pickMention(Number(actionEl.getAttribute('data-index')));
        break;
      case 'group-avatar-change': {
        var groupAvatarChat = state.groupInfo ? chatById(state.groupInfo.chatId) : null;
        if (groupAvatarChat && state.user && groupAvatarChat.createdBy === state.user.uid) pickGroupAvatar(groupAvatarChat.id);
        break;
      }
      case 'group-edit-start':
        groupEditStart();
        break;
      case 'group-edit-cancel':
        groupEditCancel();
        break;
      case 'group-toggle-admin':
        groupToggleAdmin(actionEl.getAttribute('data-uid'), actionEl.getAttribute('data-admin') === '1');
        break;
      case 'group-remove-member':
        groupRemoveMember(actionEl.getAttribute('data-uid'));
        break;
      case 'group-add-member':
        groupAddMember(actionEl.getAttribute('data-uid'));
        break;
      case 'group-leave':
        groupLeave();
        break;
      case 'group-delete':
        groupDelete();
        break;
      case 'open-chat':
        openChat(actionEl.getAttribute('data-id'));
        break;
      case 'close-chat':
        closeChat();
        break;
      case 'chat-info':
        openChatInfo();
        break;
      case 'open-profile':
        openProfile();
        break;
      case 'profile-avatar-click':
        var currentAvatarSrc = state.profilePreviewUrl || (state.profile && state.profile.photoURL) || '';
        if (currentAvatarSrc) {
          openLightbox(currentAvatarSrc, (state.profile && state.profile.name) || 'Фото', { avatar: true });
        } else {
          pickAvatar();
        }
        break;
      case 'pick-avatar':
        pickAvatar();
        break;
      case 'sign-out':
        performSignOut();
        break;
      case 'attach':
        if (state.editing) {
          toast('Во время редактирования нельзя прикреплять файлы. Сохраните или отмените изменение.', 'info');
          break;
        }
        if (dom.fileInput) dom.fileInput.click();
        break;
      case 'emoji-toggle':
        toggleEmoji();
        break;
      case 'emoji-close':
        closeEmoji();
        break;
      case 'emoji':
        insertEmoji(actionEl.getAttribute('data-emoji'));
        break;
      case 'sticker-toggle':
        toggleSticker();
        break;
      case 'sticker-close':
        closeSticker();
        break;
      case 'sticker-pack':
        setStickerPack(actionEl.getAttribute('data-pack-id'));
        break;
      case 'send-sticker':
        sendSticker(actionEl.getAttribute('data-pack-id'), actionEl.getAttribute('data-sticker-id'));
        break;
      case 'voice-start':
        startVoiceRecording();
        break;
      case 'voice-cancel':
        cancelRecording();
        break;
      case 'voice-send':
        stopVoiceRecording();
        break;
      case 'video-note-start':
        startVideoRecording();
        break;
      case 'video-cancel':
        cancelRecording();
        break;
      case 'video-send':
        stopVideoRecording();
        break;
      case 'open-admin':
        openAdmin();
        break;
      case 'admin-tab':
        setAdminTab(actionEl.getAttribute('data-tab'));
        break;
      case 'admin-chart-period':
        setAdminStatsPeriod(actionEl.getAttribute('data-period'));
        break;
      case 'admin-pick-stickers':
        var adminFiles = $('admin-sticker-files');
        if (adminFiles) adminFiles.click();
        break;
      case 'admin-remove-sticker':
        removeAdminPendingSticker(actionEl.getAttribute('data-index'));
        break;
      case 'admin-clear-pending':
        clearAdminPendingStickers();
        break;
      case 'admin-save-pack':
        saveAdminPack();
        break;
      case 'admin-delete-pack':
        deleteAdminPack(actionEl.getAttribute('data-pack-id'));
        break;
      case 'admin-announce-save':
        saveAdminAnnouncement();
        break;
      case 'admin-announce-clear':
        saveAdminAnnouncement('');
        break;
      case 'admin-refresh':
        if (state.admin) loadAdminData();
        break;
      case 'admin-edit-pack':
        startAdminEditPack(actionEl.getAttribute('data-pack-id'));
        break;
      case 'admin-cancel-edit-pack':
        cancelAdminEditPack();
        break;
      case 'admin-user-roles':
        openUserRolesModal(actionEl.getAttribute('data-uid'));
        break;
      case 'admin-user-roles-save':
        saveUserRolesModal(actionEl.getAttribute('data-uid'));
        break;
      case 'admin-role-color':
        setAdminRoleColor(actionEl.getAttribute('data-color'));
        break;
      case 'admin-role-save':
        saveAdminRole();
        break;
      case 'admin-role-cancel':
        cancelAdminRoleEdit();
        break;
      case 'admin-role-edit':
        editAdminRole(actionEl.getAttribute('data-role-id'));
        break;
      case 'admin-role-delete':
        deleteAdminRole(actionEl.getAttribute('data-role-id'));
        break;
      case 'admin-report-status':
        setAdminReportStatus(actionEl.getAttribute('data-report-id'), actionEl.getAttribute('data-status'));
        break;
      case 'admin-report-delete':
        deleteAdminReport(actionEl.getAttribute('data-report-id'));
        break;
      case 'admin-reports-filter':
        setAdminReportsFilter(actionEl.getAttribute('data-filter'));
        break;
      case 'admin-punish':
        openPunishmentModal(actionEl.getAttribute('data-report-id'), actionEl.getAttribute('data-uid'));
        break;
      case 'admin-punish-type':
        setPunishmentEditorType(actionEl.getAttribute('data-type'));
        break;
      case 'admin-punish-duration':
        setPunishmentEditorDuration(actionEl.getAttribute('data-duration'));
        break;
      case 'admin-punish-save':
        savePunishmentModal();
        break;
      case 'admin-punish-revoke':
        revokePunishmentByAdmin(actionEl.getAttribute('data-uid'));
        break;
      case 'admin-chats-filter':
        setAdminChatsFilter(actionEl.getAttribute('data-filter'));
        break;
      case 'close-sub-modal':
        closeSubModal();
        break;
      case 'dismiss-announcement':
        dismissAnnouncement();
        break;
      case 'remove-attachment':
        removeAttachment();
        break;
      case 'scroll-down':
        scrollToBottom(true);
        break;
      case 'close-modal':
        closeModal();
        break;
      case 'new-tab':
        setNewChatTab(actionEl.getAttribute('data-tab'));
        break;
      case 'start-direct':
        startDirect(actionEl.getAttribute('data-uid'));
        break;
      case 'create-group':
        createGroup();
        break;
      case 'message-member':
        closeModal();
        startDirect(actionEl.getAttribute('data-uid'));
        break;
      case 'view-image':
        if (actionEl.getAttribute('data-src')) {
          openLightbox(actionEl.getAttribute('data-src'), actionEl.getAttribute('data-name'), {
            sticker: actionEl.classList.contains('msg-sticker-btn')
          });
        } else if (actionEl.getAttribute('data-state') === 'error') {
          retryAttachmentElement(actionEl);
        }
        break;
      case 'view-sticker':
        openStickerLightbox(actionEl);
        break;
      case 'copy-link':
        copyInviteLink();
        break;
      case 'about':
        openAbout();
        break;
      case 'reset-demo':
        resetDemo();
        break;
      case 'clear-filter':
        state.filter = '';
        if (dom.chatFilter) dom.chatFilter.value = '';
        renderChatList();
        if (dom.chatFilter) dom.chatFilter.focus();
        break;
      default:
        break;
    }
  }

  function handleSubmit(event) {
    var form = event.target;
    if (form.id === 'auth-form') {
      event.preventDefault();
      submitAuth();
    } else if (form.id === 'composer') {
      event.preventDefault();
      sendCurrentMessage();
    } else if (form.id === 'profile-form') {
      event.preventDefault();
      saveProfile();
    } else if (form.id === 'group-edit-form') {
      event.preventDefault();
      saveGroupEdit();
    } else if (form.id === 'report-form') {
      event.preventDefault();
      submitReport();
    } else if (form.id === 'saved-note-form') {
      event.preventDefault();
      submitSavedNote();
    }
  }

  function handleInput(event) {
    var target = event.target;
    if (target.id === 'chat-filter') {
      state.filter = target.value;
      renderChatList();
    } else if (target.id === 'message-input') {
      updateComposer();
      autoResize();
      detectMention();
      if (target.value.trim()) scheduleTyping();
      else stopTyping();
    } else if (target.id === 'new-chat-search' && state.newChat) {
      state.newChat.query = target.value;
      refreshNewChatList();
    } else if (target.id === 'group-name' && state.newChat) {
      state.newChat.groupName = target.value;
      updateNewChatFooter();
    } else if (target.id === 'group-description' && state.newChat) {
      state.newChat.description = target.value;
    } else if (target.id === 'group-add-search' && state.groupInfo) {
      state.groupInfo.query = target.value;
      renderGroupAddResults();
    } else if (target.id === 'group-edit-title' && state.groupInfo) {
      state.groupInfo.titleDraft = target.value;
    } else if (target.id === 'group-edit-description' && state.groupInfo) {
      state.groupInfo.descriptionDraft = target.value;
    } else if (target.id === 'crop-zoom') {
      setAvatarCropZoom(target.value);
    } else if (target.id === 'admin-pack-title' && state.admin) {
      state.admin.title = target.value;
      updateAdminStickersControls();
    } else if (target.id === 'admin-announce' && state.admin) {
      state.admin.announcement = target.value;
      state.admin.announcementTouched = true;
      updateAdminAnnouncementControls();
    } else if (target.id === 'report-comment' && state.reportDraft) {
      state.reportDraft.comment = String(target.value || '').slice(0, 300);
      var reportCount = $('report-comment-count');
      if (reportCount) reportCount.textContent = String(state.reportDraft.comment.length);
    } else if (target.id === 'punish-comment' && state.admin && state.admin.punishmentEditor) {
      updatePunishmentComment(target.value);
    } else if (target.id === 'saved-note-input') {
      var savedNoteValue = String(target.value || '').slice(0, 4000);
      if (savedNoteValue !== target.value) target.value = savedNoteValue;
      state.savedNoteDraft = savedNoteValue;
      var savedNoteCount = $('saved-note-count');
      if (savedNoteCount) savedNoteCount.textContent = savedNoteValue.length + ' / 4000';
    } else if (target.id === 'admin-users-search' && state.admin) {
      state.admin.usersQuery = target.value;
      refreshAdminUsersList();
    } else if (target.id === 'admin-chats-search' && state.admin) {
      state.admin.chatsQuery = target.value;
      refreshAdminChatsList();
    } else if (target.id === 'admin-role-name' && state.admin) {
      state.admin.rolesName = target.value;
      updateAdminRoleFormControls();
    }
  }

  function handleChange(event) {
    var target = event.target;
    if (target.id === 'file-input') {
      pickAttachment(target.files && target.files[0]);
    } else if (target.id === 'avatar-input') {
      handleAvatarFile(target.files && target.files[0], 'profile', null);
    } else if (target.id === 'group-avatar-input') {
      handleAvatarFile(target.files && target.files[0], 'group', state.avatarTargetChatId || state.activeChatId);
    } else if (target.id === 'notify-browser') {
      if (!state.notifyPrefs) state.notifyPrefs = { browser: true, sound: true };
      state.notifyPrefs.browser = !!target.checked;
      saveNotifyPrefs();
      updateNotifyUI();
      if (state.notifyPrefs.browser) {
        var perm = notificationPermission();
        if (perm === 'default') {
          requestNotifyPermission();
          return;
        }
        if (perm === 'denied') toast('Уведомления заблокированы в настройках браузера для этого сайта.', 'info');
        else if (perm === 'unsupported') toast('Этот браузер не поддерживает системные уведомления.', 'info');
      }
      renderNotifySettingsBody();
    } else if (target.id === 'notify-sound') {
      if (!state.notifyPrefs) state.notifyPrefs = { browser: true, sound: true };
      state.notifyPrefs.sound = !!target.checked;
      saveNotifyPrefs();
      renderNotifySettingsBody();
      if (state.notifyPrefs.sound) {
        primeAudio();
        playNotifySound();
      }
    } else if (target.id === 'demo-user-select') {
      switchDemoUser(target.value);
    } else if (target.getAttribute('data-action') === 'toggle-member' && state.newChat) {
      var uid = target.getAttribute('data-uid');
      if (uid) state.newChat.selected[uid] = target.checked;
      updateNewChatFooter();
    } else if (target.id === 'admin-sticker-files' && state.admin) {
      var pickedStickers = Array.prototype.slice.call(target.files || []);
      target.value = '';
      handleAdminStickerFiles(pickedStickers);
    } else if (target.id === 'admin-role-color' && state.admin) {
      setAdminRoleColor(target.value);
    } else if (target.name === 'report-reason' && state.reportDraft) {
      if (REPORT_REASON_LABELS[target.value]) state.reportDraft.reason = target.value;
    }
  }

  function handleKeydown(event) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && event.target && event.target.id === 'saved-note-input') {
      event.preventDefault();
      submitSavedNote();
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && event.target && event.target.closest) {
      var keyboardToast = event.target.closest('.toast.is-clickable');
      if (keyboardToast) {
        event.preventDefault();
        keyboardToast.click();
        return;
      }
      var mediaEl = event.target.closest('.voice-msg[role="button"], .video-note[role="button"]');
      if (mediaEl) {
        event.preventDefault();
        retryAttachmentElement(mediaEl);
        return;
      }
    }
    if (event.key === 'Escape') {
      if (state.avatarCrop) {
        closeAvatarCrop();
        return;
      }
      if (state.lightbox) {
        closeLightbox();
        return;
      }
      if (state.msgMenu) {
        closeMsgMenu();
        return;
      }
      if (state.subModal) {
        closeSubModal();
        return;
      }
      if (state.modal) {
        closeModal();
        return;
      }
      if (state.mentionState) {
        closeMentionPop();
        return;
      }
      if (state.recording) {
        cancelRecording();
        return;
      }
      if (state.emojiOpen) {
        closeEmoji();
        return;
      }
      if (state.stickerOpen) {
        closeSticker();
        return;
      }
      if (window.innerWidth <= 760 && state.activeChatId) {
        closeChat();
      }
      return;
    }
    trapFocus(event);
  }

  function handleDragEnter(event) {
    if (!state.activeChatId) return;
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    state.dropDepth += 1;
    if (dom.dropOverlay) dom.dropOverlay.hidden = false;
  }

  function handleDragOver(event) {
    if (!state.activeChatId) return;
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(event) {
    if (!state.activeChatId) return;
    state.dropDepth = Math.max(0, state.dropDepth - 1);
    if (!state.dropDepth && dom.dropOverlay) dom.dropOverlay.hidden = true;
  }

  function handleDrop(event) {
    if (!state.activeChatId) return;
    event.preventDefault();
    state.dropDepth = 0;
    if (dom.dropOverlay) dom.dropOverlay.hidden = true;
    var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) pickAttachment(file);
  }

  function handlePaste(event) {
    var items = event.clipboardData && event.clipboardData.items;
    if (!items) return;
    for (var i = 0; i < items.length; i += 1) {
      if (items[i].kind === 'file') {
        var file = items[i].getAsFile();
        if (file) {
          event.preventDefault();
          pickAttachment(file);
          return;
        }
      }
    }
  }

  /* ============================================================
     Авторизация
     ============================================================ */
  function submitAuth() {
    if (!cloud || !cloud.configured) { showSetup(); return; }
    hideAuthMessages();
    var register = state.authMode === 'register';
    var name = dom.authName ? dom.authName.value.trim() : '';
    var email = dom.authEmail ? dom.authEmail.value.trim() : '';
    var password = dom.authPassword ? dom.authPassword.value : '';
    var nickname = '';

    if (register) {
      if (name.length < 2 || name.length > 40) {
        showAuthMessage('Имя должно быть от 2 до 40 символов.', 'error');
        if (dom.authName) dom.authName.focus();
        return;
      }
      var nickCheck = cloud.normalizeNickname(dom.authNickname ? dom.authNickname.value : '');
      if (!nickCheck.ok) {
        showAuthMessage(nickCheck.error, 'error');
        if (dom.authNickname) dom.authNickname.focus();
        return;
      }
      nickname = nickCheck.value;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAuthMessage('Введите корректный email.', 'error');
      if (dom.authEmail) dom.authEmail.focus();
      return;
    }
    if (password.length < 6) {
      showAuthMessage('Пароль должен быть не короче 6 символов.', 'error');
      if (dom.authPassword) dom.authPassword.focus();
      return;
    }

    setAuthLoading(true, register ? 'Создаём…' : 'Входим…');
    var request = register
      ? cloud.signUp(email, password, name, nickname)
      : cloud.signIn(email, password);

    request.then(function () {
      setAuthLoading(false);
      if (dom.authPassword) dom.authPassword.value = '';
      hideAuthMessages();
    }).catch(function (error) {
      setAuthLoading(false);
      showAuthMessage(cloud.errorText(error), 'error');
    });
  }

  function requestPasswordReset() {
    hideAuthMessages();
    var email = dom.authEmail ? dom.authEmail.value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAuthMessage('Сначала введите email, на который зарегистрирован аккаунт.', 'error');
      if (dom.authEmail) dom.authEmail.focus();
      return;
    }
    if (dom.authForgot) { dom.authForgot.disabled = true; dom.authForgot.textContent = 'Отправляем…'; }
    cloud.resetPassword(email).then(function () {
      showAuthMessage('Письмо для восстановления отправлено на ' + email + '.', 'notice');
    }).catch(function (error) {
      showAuthMessage(cloud.errorText(error), 'error');
    }).then(function () {
      if (dom.authForgot) { dom.authForgot.disabled = false; dom.authForgot.textContent = 'Забыли пароль?'; }
    });
  }

  function startDemo() {
    if (!demoAllowed) return;
    try { sessionStorage.setItem(DEMO_KEY, '1'); } catch (error) {}
    var url = new URL(window.location.href);
    url.searchParams.set('demo', '1');
    window.location.href = url.toString();
  }

  function copyInviteLink() {
    var text = window.location.origin + window.location.pathname;
    function done() { toast('Ссылка скопирована', 'success'); }
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); done(); } catch (error) { toast('Не удалось скопировать ссылку', 'error'); }
      document.body.removeChild(area);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  /* ============================================================
     Запуск
     ============================================================ */
  function boot() {
    cacheDom();
    loadNotifyPrefs();
    applyTheme();
    renderEmojiGrid();
    bindEvents();
    updateNetworkUI();
    updateNotifyUI();

    if (!cloud) {
      showAuthError(new Error('Не удалось загрузить приложение'));
      return;
    }

    if (!cloud.configured) {
      showAuth();
      return;
    }

    showBoot();
    clearBootGuard();
    bootGuard = setTimeout(function () {
      bootGuard = null;
      if (dom.bootScreen && !dom.bootScreen.hidden) {
        showAuthError({ code: 'app/boot-timeout', message: 'app/boot-timeout' });
      }
    }, BOOT_TIMEOUT);
    cloud.onAuthChange(handleAuth);
    cloud.onStatus(function (status) {
      if (status && status.error) {
        var text = cloud.errorText(status.error);
        if (text !== state.lastStatusError) {
          state.lastStatusError = text;
          toast(text, 'error');
        }
        setSync('Ошибка синхронизации', 'offline');
        return;
      }
      if (status && status.fromCache) {
        setSync('Синхронизация…', 'connecting');
      } else if (status && status.pending) {
        setSync('Отправляем…', 'connecting');
      } else {
        updateNetworkUI();
      }
    });

    cloud.init().then(function (user) {
      if (!user) showAuth();
    }).catch(function (error) {
      showAuthError(error);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
