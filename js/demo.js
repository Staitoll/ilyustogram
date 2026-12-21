/*
 * Демо-бэкенд «Илюстограма».
 *
 * Повторяет интерфейс AppCloud (js/cloud.js), но хранит данные
 * в localStorage браузера. Нужен, чтобы посмотреть интерфейс
 * без Firebase. Демо-данные никогда не попадают в Firebase.
 *
 * Данные общие для всех вкладок браузера, а активный пользователь
 * у каждой вкладки свой (sessionStorage). Поэтому можно открыть
 * две вкладки, войти разными людьми и переписываться между ними.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ilyustogram:demo:data:v2';
  var SESSION_KEY = 'ilyustogram:demo:uid';
  var DEFAULT_UID = 'u_ilya';
  var DEMO_PASSWORD = 'ilyustogram123';
  var MAX_FILE = 1.5 * 1024 * 1024;
  var NICKNAME_RE = /^[a-z][a-z0-9_]{2,19}$/;

  var AVATAR_COLORS = [
    ['#5b5bd6', '#8b5cf6'],
    ['#0ea5a4', '#22c55e'],
    ['#f97316', '#ef4444'],
    ['#ec4899', '#8b5cf6'],
    ['#3b82f6', '#06b6d4'],
    ['#eab308', '#f97316'],
    ['#14b8a6', '#3b82f6'],
    ['#a855f7', '#ec4899'],
    ['#ef4444', '#f59e0b'],
    ['#06b6d4', '#6366f1']
  ];

  var DEMO_USERS = [
    { uid: 'u_ilya', name: 'Илья Соколов', nickname: 'ilya', email: 'ilya@ilyustogram.app' },
    { uid: 'u_masha', name: 'Маша Крылова', nickname: 'masha', email: 'masha@ilyustogram.app' },
    { uid: 'u_anton', name: 'Антон Громов', nickname: 'anton', email: 'anton@ilyustogram.app' },
    { uid: 'u_sonya', name: 'Соня Белова', nickname: 'sonya', email: 'sonya@ilyustogram.app' }
  ];
  // В демо-режиме админ-панель показывается у Ильи — так удобно её посмотреть.
  var DEMO_ADMINS = ['u_ilya'];

  var currentUser = null;
  var currentProfile = null;
  var initialized = false;
  var initPromise = null;
  var memoryOnly = false;
  var memoryData = null;

  var authListeners = [];
  var statusListeners = [];
  var userListeners = [];
  var chatListeners = [];
  var messageListeners = [];
  var announcementListeners = [];

  /* ============================================================
     Утилиты
     ============================================================ */

  function colorFor(seed) {
    var hash = 0;
    var value = String(seed || 'ilyustogram');
    for (var i = 0; i < value.length; i += 1) {
      hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
    }
    return AVATAR_COLORS[hash % AVATAR_COLORS.length][0];
  }

  function normalizeNickname(raw) {
    var value = String(raw == null ? '' : raw).trim().replace(/^@+/, '').toLowerCase();
    if (!value) return { ok: false, value: '', error: 'Введите никнейм.' };
    if (!NICKNAME_RE.test(value)) {
      return {
        ok: false,
        value: value,
        error: 'Никнейм — от 3 до 20 символов: латинские буквы, цифры и _, начинается с буквы.'
      };
    }
    return { ok: true, value: value, error: '' };
  }

  function validNickname(nick) {
    return NICKNAME_RE.test(String(nick || ''));
  }

  function codedError(code, message) {
    var error = new Error(message || code);
    error.code = code;
    return error;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function isQuotaError(error) {
    if (!error) return false;
    return error.name === 'QuotaExceededError' ||
      error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      error.code === 22 ||
      error.code === 1014;
  }

  function safeCall(callback, value) {
    try { callback(value); } catch (error) { console.error(error); }
  }

  function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function requireUid() {
    if (!currentUser) throw new Error('Нет активного входа');
    return currentUser.uid;
  }

  function mockImage() {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 720 480">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop stop-color="#5b5bd6"/><stop offset="1" stop-color="#0ea5a4"/></linearGradient>' +
      '<linearGradient id="h" x1="0" y1="1" x2="1" y2="0">' +
      '<stop stop-color="#ec4899"/><stop offset="1" stop-color="#f97316"/></linearGradient></defs>' +
      '<rect width="720" height="480" fill="#0f1220"/>' +
      '<circle cx="560" cy="90" r="190" fill="url(#g)" opacity=".55"/>' +
      '<circle cx="650" cy="420" r="220" fill="url(#h)" opacity=".28"/>' +
      '<rect x="52" y="58" width="116" height="22" rx="11" fill="#ffffff" opacity=".55"/>' +
      '<rect x="52" y="100" width="300" height="34" rx="17" fill="#ffffff" opacity=".92"/>' +
      '<rect x="52" y="150" width="220" height="16" rx="8" fill="#ffffff" opacity=".35"/>' +
      '<rect x="52" y="212" width="284" height="196" rx="26" fill="#ffffff" opacity=".1"/>' +
      '<rect x="76" y="238" width="150" height="18" rx="9" fill="#ffffff" opacity=".7"/>' +
      '<rect x="76" y="270" width="212" height="12" rx="6" fill="#ffffff" opacity=".3"/>' +
      '<rect x="76" y="292" width="180" height="12" rx="6" fill="#ffffff" opacity=".22"/>' +
      '<rect x="76" y="334" width="108" height="42" rx="21" fill="url(#g)"/>' +
      '<rect x="364" y="212" width="304" height="90" rx="22" fill="url(#g)" opacity=".8"/>' +
      '<rect x="388" y="240" width="140" height="16" rx="8" fill="#ffffff" opacity=".85"/>' +
      '<rect x="388" y="266" width="200" height="10" rx="5" fill="#ffffff" opacity=".4"/>' +
      '<rect x="364" y="318" width="304" height="90" rx="22" fill="#ffffff" opacity=".08"/>' +
      '<circle cx="406" cy="363" r="22" fill="url(#h)"/>' +
      '<rect x="444" y="346" width="150" height="14" rx="7" fill="#ffffff" opacity=".65"/>' +
      '<rect x="444" y="372" width="110" height="10" rx="5" fill="#ffffff" opacity=".3"/>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  /* ============================================================
     Начальные данные
     ============================================================ */

  function seed() {
    var now = Date.now();
    var day = 24 * 60 * 60 * 1000;
    var hour = 60 * 60 * 1000;
    var minute = 60 * 1000;

    var users = {
      u_ilya: {
        uid: 'u_ilya',
        name: 'Илья Соколов',
        nickname: 'ilya',
        email: 'ilya@ilyustogram.app',
        photoURL: '',
        about: 'Люблю музыку, кофе и долгие прогулки.',
        color: colorFor('u_ilya'),
        online: true,
        lastSeen: now,
        createdAt: now - 40 * day,
        updatedAt: now
      },
      u_masha: {
        uid: 'u_masha',
        name: 'Маша Крылова',
        nickname: 'masha',
        email: 'masha@ilyustogram.app',
        photoURL: '',
        about: 'Фотографирую всё подряд 📷',
        color: colorFor('u_masha'),
        online: true,
        lastSeen: now - 2 * minute,
        createdAt: now - 38 * day,
        updatedAt: now
      },
      u_anton: {
        uid: 'u_anton',
        name: 'Антон Громов',
        nickname: 'anton',
        email: 'anton@ilyustogram.app',
        photoURL: '',
        about: 'Разработчик. Люблю чистый код и крепкий кофе.',
        color: colorFor('u_anton'),
        online: false,
        lastSeen: now - 3 * hour,
        createdAt: now - 35 * day,
        updatedAt: now
      },
      u_sonya: {
        uid: 'u_sonya',
        name: 'Соня Белова',
        nickname: 'sonya',
        email: 'sonya@ilyustogram.app',
        photoURL: '',
        about: 'Рисую и пеку лучшие круассаны 🥐',
        color: colorFor('u_sonya'),
        online: true,
        lastSeen: now - 4 * minute,
        createdAt: now - 30 * day,
        updatedAt: now
      }
    };

    function message(id, senderId, text, createdAt, attachment) {
      var sender = users[senderId];
      return {
        id: id,
        senderId: senderId,
        senderName: sender.name,
        senderPhoto: '',
        text: text,
        attachment: attachment || null,
        replyTo: null,
        mentions: [],
        reactions: {},
        createdAt: createdAt
      };
    }

    var imageAttachment = {
      url: mockImage(),
      path: 'demo/moodboard.svg',
      name: 'макет-главной.svg',
      size: 184320,
      contentType: 'image/svg+xml',
      kind: 'image'
    };

    var chats = {};
    var messages = {};

    var dm1 = 'dm_u_ilya_u_masha';
    messages[dm1] = [
      message('m_dm1_1', 'u_masha', 'Привет! Ты уже слышал новый альбом? 🎧', now - 2 * day - 3 * hour),
      message('m_dm1_2', 'u_ilya', 'Ещё нет, но уже качаю. Говорят, огонь 🔥', now - 2 * day - 2 * hour),
      message('m_dm1_3', 'u_masha', 'Не то слово. Особенно третий трек', now - 2 * day - hour),
      message('m_dm1_4', 'u_ilya', 'Тогда вечером устрою прослушивание ✨', now - 2 * day - 30 * minute),
      message('m_dm1_5', 'u_masha', 'Кстати, в субботу гуляем? Погода обещает быть классной ☀️', now - 40 * minute)
    ];
    chats[dm1] = {
      id: dm1,
      type: 'direct',
      title: '',
      members: ['u_ilya', 'u_masha'],
      createdBy: 'u_ilya',
      createdAt: now - 21 * day,
      lastMessageAt: now - 40 * minute,
      lastMessage: {
        text: 'Кстати, в субботу гуляем? Погода обещает быть классной ☀️',
        senderId: 'u_masha',
        senderName: 'Маша Крылова',
        type: 'text',
        createdAt: now - 40 * minute
      },
      reads: {
        u_ilya: now - 20 * minute,
        u_masha: now - 35 * minute
      },
      typing: {}
    };

    var dm2 = 'dm_u_anton_u_ilya';
    messages[dm2] = [
      message('m_dm2_1', 'u_ilya', 'Антон, привет! Скинь, пожалуйста, макет главной', now - day - 4 * hour),
      message('m_dm2_2', 'u_anton', 'Привет! Сейчас отправлю', now - day - 3 * hour - 58 * minute),
      message('m_dm2_3', 'u_anton', 'Вот, посмотри. Это ещё черновик', now - day - 3 * hour - 50 * minute, imageAttachment),
      message('m_dm2_4', 'u_ilya', 'Огонь, спасибо! Особенно понравился градиент', now - day - 3 * hour - 45 * minute),
      message('m_dm2_5', 'u_anton', 'Если что, я на связи', now - 3 * hour)
    ];
    chats[dm2] = {
      id: dm2,
      type: 'direct',
      title: '',
      members: ['u_anton', 'u_ilya'],
      createdBy: 'u_anton',
      createdAt: now - 14 * day,
      lastMessageAt: now - 3 * hour,
      lastMessage: {
        text: 'Если что, я на связи',
        senderId: 'u_anton',
        senderName: 'Антон Громов',
        type: 'text',
        createdAt: now - 3 * hour
      },
      reads: {
        u_ilya: now - day - 3 * hour - 30 * minute,
        u_anton: now - 3 * hour
      },
      typing: {}
    };

    var group = 'g_nashi';
    messages[group] = [
      message('m_g1_1', 'u_masha', 'Всем привет! Теперь мы можем болтать тут ☕', now - 5 * hour),
      message('m_g1_2', 'u_sonya', 'Ура! Наконец-то общий чат 🎉', now - 4 * hour - 50 * minute),
      message('m_g1_3', 'u_anton', 'Добавьте сюда ещё Колю', now - 4 * hour - 40 * minute),
      message('m_g1_4', 'u_masha', 'Его пока нет в Илюстограме, позовём позже', now - 4 * hour - 30 * minute),
      message('m_g1_5', 'u_sonya', 'Кто в субботу на прогулку?', now - 30 * minute)
    ];
    chats[group] = {
      id: group,
      type: 'group',
      title: 'Наши',
      members: ['u_ilya', 'u_masha', 'u_anton', 'u_sonya'],
      createdBy: 'u_masha',
      createdAt: now - 10 * day,
      lastMessageAt: now - 30 * minute,
      lastMessage: {
        text: 'Кто в субботу на прогулку?',
        senderId: 'u_sonya',
        senderName: 'Соня Белова',
        type: 'text',
        createdAt: now - 30 * minute
      },
      reads: {
        u_ilya: now - 20 * minute,
        u_masha: now - 25 * minute,
        u_anton: now - 2 * hour,
        u_sonya: now - 28 * minute
      },
      typing: {}
    };

    var dm3 = 'dm_u_masha_u_sonya';
    messages[dm3] = [
      message('m_dm3_1', 'u_masha', 'Соня, скинь рецепт круассанов 🙏', now - day - 2 * hour),
      message('m_dm3_2', 'u_sonya', 'Конечно! Вечером напишу подробно 🥐', now - 23 * hour)
    ];
    chats[dm3] = {
      id: dm3,
      type: 'direct',
      title: '',
      members: ['u_masha', 'u_sonya'],
      createdBy: 'u_sonya',
      createdAt: now - 8 * day,
      lastMessageAt: now - 23 * hour,
      lastMessage: {
        text: 'Конечно! Вечером напишу подробно 🥐',
        senderId: 'u_sonya',
        senderName: 'Соня Белова',
        type: 'text',
        createdAt: now - 23 * hour
      },
      reads: {
        u_masha: now - 20 * hour,
        u_sonya: now - 20 * hour
      },
      typing: {}
    };

    return {
      version: 1,
      users: users,
      chats: chats,
      messages: messages,
      stickerPacks: {},
      announcement: ''
    };
  }

  /* ============================================================
     Хранилище
     ============================================================ */

  // Данные прошлых версий демо-хранилища не содержат полей групп, ответов,
  // упоминаний и реакций — дополняем их при каждом чтении.
  function normalizeStoredData(data) {
    if (!data || !data.chats) return data;
    Object.keys(data.chats).forEach(function (chatId) {
      var chat = data.chats[chatId];
      if (!chat) return;
      if (typeof chat.description !== 'string') chat.description = '';
      if (typeof chat.photoURL !== 'string') chat.photoURL = '';
      if (!Array.isArray(chat.admins)) chat.admins = [];
      if (typeof chat.pinned === 'undefined') chat.pinned = null;
      if (!chat.updatedAt) chat.updatedAt = chat.createdAt || Date.now();
      if (!chat.reads || typeof chat.reads !== 'object') chat.reads = {};
      if (!chat.typing || typeof chat.typing !== 'object') chat.typing = {};
      if (!chat.unread || typeof chat.unread !== 'object') chat.unread = {};
      var list = (data.messages && data.messages[chatId]) || [];
      list.forEach(function (message) {
        if (!message || typeof message !== 'object') return;
        if (typeof message.replyTo === 'undefined') message.replyTo = null;
        if (!Array.isArray(message.mentions)) message.mentions = [];
        if (!message.reactions || typeof message.reactions !== 'object') message.reactions = {};
      });
      if (chat.lastMessage && !chat.lastMessage.messageId && list.length) {
        var last = list[list.length - 1];
        if (last && last.senderId === chat.lastMessage.senderId && last.createdAt === chat.lastMessage.createdAt) {
          chat.lastMessage.messageId = last.id;
        }
      }
    });
    return data;
  }

  function readStore() {
    if (memoryOnly) {
      if (!memoryData) memoryData = seed();
      return clone(normalizeStoredData(memoryData));
    }

    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (error) { raw = null; }

    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && parsed.users && parsed.chats && parsed.messages) {
          if (!parsed.stickerPacks || typeof parsed.stickerPacks !== 'object' || Array.isArray(parsed.stickerPacks)) parsed.stickerPacks = {};
          if (typeof parsed.announcement !== 'string') parsed.announcement = '';
          return clone(normalizeStoredData(parsed));
        }
      } catch (error) { /* повреждённые данные заменим */ }
    }

    var fresh = normalizeStoredData(seed());
    memoryData = clone(fresh);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    } catch (error) {
      memoryOnly = true;
    }
    return clone(fresh);
  }

  function writeStore(data) {
    if (!memoryOnly) {
      var json = JSON.stringify(data);
      try {
        localStorage.setItem(STORAGE_KEY, json);
      } catch (error) {
        if (isQuotaError(error)) {
          throw new Error('Демо-хранилище заполнено. Откройте «О приложении» → «Сбросить демо-данные».');
        }
        memoryOnly = true;
      }
    }
    memoryData = clone(data);
  }

  function tryWrite(data) {
    try {
      writeStore(data);
      return true;
    } catch (error) {
      return false;
    }
  }

  /* ============================================================
     Снимки данных для интерфейса
     ============================================================ */

  function publicUser(user, includeEmail) {
    var online = user.online === true;
    var result = {
      id: user.uid,
      uid: user.uid,
      name: user.name || 'Участник',
      nickname: user.nickname || '',
      photoURL: user.photoURL || '',
      about: user.about || '',
      color: user.color || colorFor(user.uid),
      online: online,
      lastSeen: online ? Date.now() : (user.lastSeen || null),
      createdAt: user.createdAt || null
    };
    // Демо повторяет приватность настоящего профиля: email видит только владелец.
    if (includeEmail) result.email = user.email || '';
    return result;
  }

  function usersSnapshot() {
    var data = readStore();
    var viewer = currentUser && currentUser.uid;
    return Object.keys(data.users).map(function (uid) {
      return publicUser(data.users[uid], uid === viewer);
    });
  }

  function chatsSnapshot(uid) {
    var data = readStore();
    return Object.keys(data.chats)
      .map(function (id) { return data.chats[id]; })
      .filter(function (chat) {
        return chat && Array.isArray(chat.members) && chat.members.indexOf(uid) !== -1;
      })
      .map(function (chat) {
        return {
          id: chat.id,
          type: chat.type,
          title: chat.title || '',
          description: chat.description || '',
          photoURL: chat.photoURL || '',
          members: chat.members.slice(),
          admins: Array.isArray(chat.admins) ? chat.admins.slice() : [],
          createdBy: chat.createdBy,
          createdAt: chat.createdAt,
          updatedAt: chat.updatedAt || chat.createdAt || null,
          lastMessageAt: chat.lastMessageAt || null,
          lastMessage: chat.lastMessage ? Object.assign({}, chat.lastMessage) : null,
          pinned: chat.pinned ? Object.assign({}, chat.pinned) : null,
          reads: Object.assign({}, chat.reads || {}),
          typing: Object.assign({}, chat.typing || {}),
          unread: Object.assign({}, chat.unread || {})
        };
      });
  }

  function messagesSnapshot(chatId) {
    var data = readStore();
    return (data.messages[chatId] || [])
      .slice()
      .sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); })
      .map(function (message) { return Object.assign({}, message); });
  }

  /* ============================================================
     Подписки
     ============================================================ */

  function emitUsers() {
    if (!userListeners.length) return;
    var snapshot = usersSnapshot();
    userListeners.slice().forEach(function (callback) {
      safeCall(callback, snapshot);
    });
  }

  function emitChats() {
    if (!chatListeners.length) return;
    chatListeners.slice().forEach(function (entry) {
      safeCall(entry.callback, chatsSnapshot(entry.uid));
    });
  }

  function emitMessages(chatId) {
    var targets = messageListeners.filter(function (entry) { return entry.chatId === chatId; });
    if (!targets.length) return;
    var snapshot = messagesSnapshot(chatId);
    targets.forEach(function (entry) {
      safeCall(entry.callback, snapshot);
    });
  }

  function emitAnnouncement() {
    if (!announcementListeners.length) return;
    var text = '';
    try { text = readStore().announcement || ''; } catch (error) { text = ''; }
    announcementListeners.slice().forEach(function (callback) {
      safeCall(callback, text);
    });
  }

  function emitAll() {
    emitUsers();
    emitChats();
    var seen = {};
    messageListeners.slice().forEach(function (entry) {
      if (seen[entry.chatId]) return;
      seen[entry.chatId] = true;
      emitMessages(entry.chatId);
    });
    emitAnnouncement();
  }

  function isAdmin(uid) {
    var id = uid || (currentUser && currentUser.uid) || '';
    return DEMO_ADMINS.indexOf(id) !== -1;
  }

  function emitStatus(status) {
    statusListeners.slice().forEach(function (callback) {
      safeCall(callback, status);
    });
  }

  function notifyAuth(user) {
    authListeners.slice().forEach(function (callback) {
      safeCall(callback, user);
    });
  }

  function onAuthChange(callback) {
    authListeners.push(callback);
    if (initialized) {
      setTimeout(function () { safeCall(callback, currentUser); }, 0);
    }
    return function () {
      var index = authListeners.indexOf(callback);
      if (index !== -1) authListeners.splice(index, 1);
    };
  }

  function onStatus(callback) {
    statusListeners.push(callback);
    return function () {
      var index = statusListeners.indexOf(callback);
      if (index !== -1) statusListeners.splice(index, 1);
    };
  }

  function watchUsers(callback) {
    userListeners.push(callback);
    setTimeout(function () {
      if (userListeners.indexOf(callback) !== -1) {
        safeCall(callback, usersSnapshot());
      }
    }, 30);
    return Promise.resolve(function () {
      var index = userListeners.indexOf(callback);
      if (index !== -1) userListeners.splice(index, 1);
    });
  }

  function watchChats(uid, callback) {
    var entry = { uid: uid, callback: callback };
    chatListeners.push(entry);
    setTimeout(function () {
      if (chatListeners.indexOf(entry) !== -1) {
        safeCall(callback, chatsSnapshot(uid));
      }
    }, 30);
    return Promise.resolve(function () {
      var index = chatListeners.indexOf(entry);
      if (index !== -1) chatListeners.splice(index, 1);
    });
  }

  function watchMessages(chatId, callback) {
    var entry = { chatId: chatId, callback: callback };
    messageListeners.push(entry);
    setTimeout(function () {
      if (messageListeners.indexOf(entry) !== -1) {
        safeCall(callback, messagesSnapshot(chatId));
      }
    }, 30);
    return Promise.resolve(function () {
      var index = messageListeners.indexOf(entry);
      if (index !== -1) messageListeners.splice(index, 1);
    });
  }

  window.addEventListener('storage', function (event) {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
    if (memoryOnly) return;
    emitAll();
  });

  /* ============================================================
     Сессия
     ============================================================ */

  function setCurrent(uid) {
    var data = readStore();
    var user = data.users[uid];
    if (!user) return null;
    currentUser = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.name || 'Участник',
      photoURL: user.photoURL || ''
    };
    currentProfile = publicUser(user, true);
    currentProfile.online = true;
    currentProfile.lastSeen = Date.now();
    notifyAuth(currentUser);
    return currentUser;
  }

  function init() {
    if (initPromise) return initPromise;
    initPromise = new Promise(function (resolve, reject) {
      setTimeout(function () {
        try {
          var data = readStore();
          var uid = null;
          try { uid = sessionStorage.getItem(SESSION_KEY); } catch (error) { uid = null; }
          if (!uid || !data.users[uid]) uid = DEFAULT_UID;
          try { sessionStorage.setItem(SESSION_KEY, uid); } catch (error) { /* приватный режим */ }

          data.users[uid].online = true;
          data.users[uid].lastSeen = Date.now();
          tryWrite(data);

          initialized = true;
          var user = setCurrent(uid);
          emitStatus({ fromCache: false, pending: false });
          emitAll();
          resolve(user);
        } catch (error) {
          initPromise = null;
          reject(error);
        }
      }, 160);
    });
    return initPromise;
  }

  function getProfile() {
    return currentProfile;
  }

  function switchUser(uid) {
    return new Promise(function (resolve, reject) {
      delay(120).then(function () {
        try {
          var data = readStore();
          if (!data.users[uid]) {
            reject(new Error('Демо-пользователь не найден'));
            return;
          }
          // Не гасим прежнего пользователя: в другой вкладке он может
          // оставаться активным. Демо — не настоящий presence.
          data.users[uid].online = true;
          data.users[uid].lastSeen = Date.now();
          writeStore(data);
          try { sessionStorage.setItem(SESSION_KEY, uid); } catch (error) { /* приватный режим */ }
          var user = setCurrent(uid);
          emitAll();
          resolve(user);
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  function signIn(email, password) {
    return delay(200).then(function () {
      var data = readStore();
      var found = Object.keys(data.users)
        .map(function (uid) { return data.users[uid]; })
        .filter(function (user) {
          return String(user.email || '').toLowerCase() === String(email || '').toLowerCase();
        })[0];
      if (!found || password !== DEMO_PASSWORD) {
        var error = new Error('Неверный email или пароль.');
        error.code = 'auth/invalid-credential';
        throw error;
      }
      return switchUser(found.uid);
    });
  }

  function signUp() {
    return Promise.reject(new Error('В демо-режиме регистрация не нужна: выберите пользователя внизу слева.'));
  }

  function signOutUser() {
    try {
      var data = readStore();
      if (currentUser && data.users[currentUser.uid]) {
        data.users[currentUser.uid].online = false;
        data.users[currentUser.uid].lastSeen = Date.now();
        tryWrite(data);
      }
    } catch (error) { /* демо-данные могли быть сброшены */ }
    currentUser = null;
    currentProfile = null;
    try { sessionStorage.removeItem(SESSION_KEY); } catch (error) { /* приватный режим */ }
    notifyAuth(null);
    emitAll();
    return Promise.resolve();
  }

  function resetPassword() {
    return delay(220);
  }

  /* ============================================================
     Чаты
     ============================================================ */

  function getChat(chatId) {
    return delay(40).then(function () {
      var data = readStore();
      var chat = data.chats[chatId];
      if (!chat) return null;
      return chatsSnapshot(currentUser ? currentUser.uid : DEFAULT_UID)
        .filter(function (item) { return item.id === chatId; })[0] || null;
    });
  }

  function createDirectChat(otherUid) {
    return delay(140).then(function () {
      var data = readStore();
      var uid = requireUid();
      if (!data.users[otherUid]) throw new Error('Пользователь не найден');
      if (otherUid === uid) throw new Error('Нельзя создать чат с собой');

      var members = [uid, otherUid].sort();
      var chatId = 'dm_' + members.join('_');
      if (!data.chats[chatId]) {
        var reads = {};
        reads[uid] = Date.now();
        data.chats[chatId] = {
          id: chatId,
          type: 'direct',
          title: '',
          description: '',
          photoURL: '',
          members: members,
          admins: [],
          createdBy: uid,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          lastMessageAt: null,
          lastMessage: null,
          pinned: null,
          reads: reads,
          typing: {},
          unread: {}
        };
        writeStore(data);
        emitChats();
      }
      return chatId;
    });
  }

  function createGroupChat(title, memberUids, options) {
    return delay(160).then(function () {
      var data = readStore();
      var uid = requireUid();
      var cleanTitle = String(title || '').trim().slice(0, 60);
      if (!cleanTitle) throw new Error('Введите название группы');
      var cleanDescription = String((options && options.description) || '').trim().slice(0, 300);

      var members = [uid];
      (memberUids || []).forEach(function (id) {
        if (id && members.indexOf(id) === -1 && data.users[id]) members.push(id);
      });
      if (members.length < 2) throw new Error('Выберите хотя бы одного участника');
      if (members.length > 50) throw codedError('app/group-full', 'В группе уже 50 участников — больше добавить нельзя.');

      var chatId = 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      var reads = {};
      reads[uid] = Date.now();
      data.chats[chatId] = {
        id: chatId,
        type: 'group',
        title: cleanTitle,
        description: cleanDescription,
        photoURL: '',
        members: members,
        admins: [],
        createdBy: uid,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastMessageAt: null,
        lastMessage: null,
        pinned: null,
        reads: reads,
        typing: {},
        unread: {}
      };
      writeStore(data);
      emitChats();
      return chatId;
    });
  }

  /* ============================================================
     Сообщения
     ============================================================ */

  function isImageType(type) {
    return /^image\/(jpeg|jpg|png|webp|gif|avif|bmp)$/i.test(String(type || ''));
  }

  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('Не удалось прочитать файл')); };
      reader.readAsDataURL(file);
    });
  }

  function isStickerUrl(url) {
    return typeof url === 'string' &&
      /^(data:image\/(png|jpe?g|webp|gif|svg\+xml)[;,]|https?:\/\/|stickers\/[a-z0-9_.-]+$)/i.test(url);
  }

  function buildAttachment(file, url, kindOverride, duration) {
    var forced = kindOverride === 'voice' || kindOverride === 'video' ? kindOverride : '';
    var kind = forced || (isImageType(file.type) ? 'image' : 'file');
    var fallback = kind === 'voice' ? 'Голосовое сообщение' : (kind === 'video' ? 'Видеосообщение' : 'Файл');
    var attachment = {
      url: url,
      path: '',
      name: String(file.name || fallback).slice(0, 180),
      size: Number(file.size) || 0,
      contentType: file.type || (kind === 'voice' ? 'audio/webm' : (kind === 'video' ? 'video/webm' : 'application/octet-stream')),
      kind: kind
    };
    if (forced) attachment.duration = Math.max(0, Math.round((Number(duration) || 0) * 10) / 10);
    return attachment;
  }

  function stickerAttachment(sticker) {
    var url = String((sticker && sticker.url) || '');
    if (!isStickerUrl(url)) throw codedError('app/sticker-invalid', 'Некорректный стикер');
    return {
      kind: 'sticker',
      id: String(sticker.id || '').slice(0, 60),
      packId: String(sticker.packId || '').slice(0, 60),
      name: String(sticker.name || 'Стикер').slice(0, 60),
      url: url,
      path: '',
      contentType: String(sticker.contentType || '').slice(0, 80),
      size: url.length
    };
  }

  function messagePreview(text, attachment) {
    if (!attachment) return { text: text.replace(/\s+/g, ' ').slice(0, 160), type: 'text' };
    if (attachment.kind === 'sticker') {
      return {
        text: 'Стикер' + (attachment.name ? ' «' + String(attachment.name).slice(0, 40) + '»' : ''),
        type: 'sticker'
      };
    }
    if (text) return { text: text.replace(/\s+/g, ' ').slice(0, 160), type: 'mixed' };
    if (attachment.kind === 'voice') return { text: 'Голосовое сообщение', type: 'voice' };
    if (attachment.kind === 'video') return { text: 'Видеосообщение', type: 'video' };
    if (attachment.kind === 'image') return { text: 'Фото', type: 'image' };
    return { text: attachment.name || 'Файл', type: attachment.kind || 'file' };
  }

  function sendMessage(chatId, options) {
    var opts = options || {};
    return delay(120).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = data.chats[chatId];
      if (!chat) throw new Error('Чат не найден');
      if (!Array.isArray(chat.members) || chat.members.indexOf(uid) === -1) {
        throw new Error('Вы не участник этого чата');
      }

      var text = String(opts.text || '').trim().slice(0, 4000);
      var file = opts.file || null;
      var sticker = opts.sticker || null;
      var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

      var attachmentPromise = Promise.resolve(null);
      if (sticker) {
        if (!isStickerUrl(sticker.url)) throw codedError('app/sticker-invalid', 'Некорректный стикер');
        attachmentPromise = Promise.resolve(stickerAttachment(sticker));
      } else if (file) {
        if (file.size > MAX_FILE) {
          throw new Error('В демо-режиме файлы больше 1,5 МБ не сохраняются. В полной версии можно отправлять до 20 МБ.');
        }
        if (onProgress) onProgress(12);
        attachmentPromise = readFileAsDataURL(file).then(function (url) {
          if (onProgress) onProgress(100);
          return buildAttachment(file, url, opts.kind, opts.duration);
        });
      }

      return attachmentPromise.then(function (attachment) {
        if (!text && !attachment) throw new Error('Сообщение пустое');

        var sender = data.users[uid] || { name: 'Участник', photoURL: '' };
        var createdAt = Date.now();
        var messageId = 'm_' + createdAt.toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        var preview = messagePreview(text, attachment);
        var replyTo = null;
        if (opts.replyTo && opts.replyTo.messageId) {
          replyTo = {
            messageId: String(opts.replyTo.messageId).slice(0, 128),
            senderId: String(opts.replyTo.senderId || '').slice(0, 128),
            senderName: String(opts.replyTo.senderName || 'Участник').slice(0, 80),
            text: String(opts.replyTo.text || 'Сообщение').slice(0, 300)
          };
        }
        var mentions = [];
        if (Array.isArray(opts.mentions)) {
          opts.mentions.forEach(function (id) {
            var value = String(id || '');
            if (value && mentions.indexOf(value) === -1 && mentions.length < 50 && chat.members.indexOf(value) !== -1) {
              mentions.push(value);
            }
          });
        }

        var message = {
          id: messageId,
          senderId: uid,
          senderName: sender.name,
          senderPhoto: sender.photoURL || '',
          text: text,
          attachment: attachment || null,
          replyTo: replyTo,
          mentions: mentions,
          reactions: {},
          createdAt: createdAt
        };

        data.messages[chatId] = data.messages[chatId] || [];
        data.messages[chatId].push(message);
        chat.lastMessageAt = createdAt;
        chat.lastMessage = {
          messageId: messageId,
          text: preview.text,
          senderId: uid,
          senderName: sender.name,
          type: preview.type,
          mentions: mentions.slice(),
          createdAt: createdAt
        };
        chat.reads = chat.reads || {};
        chat.reads[uid] = createdAt;
        chat.unread = chat.unread || {};
        chat.unread[uid] = 0;
        (chat.members || []).forEach(function (memberId) {
          if (memberId && memberId !== uid) {
            chat.unread[memberId] = (Number(chat.unread[memberId]) || 0) + 1;
          }
        });
        chat.typing = chat.typing || {};
        delete chat.typing[uid];

        writeStore(data);
        emitMessages(chatId);
        emitChats();
        return messageId;
      });
    });
  }

  function markRead(chatId) {
    return delay(50).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = data.chats[chatId];
      if (!chat) return;
      chat.reads = chat.reads || {};
      chat.reads[uid] = Date.now();
      chat.unread = chat.unread || {};
      chat.unread[uid] = 0;
      if (tryWrite(data)) emitChats();
    });
  }

  function setTyping(chatId, isTyping) {
    return delay(30).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = data.chats[chatId];
      if (!chat) return;
      chat.typing = chat.typing || {};
      if (isTyping) chat.typing[uid] = Date.now();
      else delete chat.typing[uid];
      if (tryWrite(data)) emitChats();
    });
  }

  var REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢'];

  function findMessage(data, chatId, messageId) {
    var list = data.messages[chatId] || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === messageId) return list[i];
    }
    return null;
  }

  function requireGroupChat(data, chatId, uid) {
    var chat = data.chats[chatId];
    if (!chat || chat.type !== 'group') throw codedError('app/group-not-found', 'Группа не найдена — возможно, она уже удалена.');
    if (!Array.isArray(chat.members) || chat.members.indexOf(uid) === -1) {
      throw codedError('app/message-forbidden', 'Вы не участник этой группы.');
    }
    return chat;
  }

  function emitChatsAndMessages(chatId) {
    emitChats();
    emitMessages(chatId);
  }

  function editMessage(chatId, messageId, rawText) {
    return delay(80).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = data.chats[chatId];
      if (!chat) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      var message = findMessage(data, chatId, messageId);
      if (!message || message.deleted) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      if (message.senderId !== uid) throw codedError('app/message-forbidden', 'Редактировать можно только свои сообщения.');
      var text = String(rawText == null ? '' : rawText).trim().slice(0, 4000);
      if (!text && !message.attachment) throw codedError('app/message-empty', 'Текст сообщения не может быть пустым.');

      var preview = messagePreview(text, message.attachment || null);
      message.text = text;
      message.editedAt = Date.now();
      if (chat.lastMessage && chat.lastMessage.messageId === messageId) {
        chat.lastMessage.text = preview.text;
        chat.lastMessage.type = preview.type;
      }
      if (chat.pinned && chat.pinned.messageId === messageId) {
        chat.pinned.text = preview.text || 'Сообщение';
      }
      writeStore(data);
      emitChatsAndMessages(chatId);
      return { text: text, preview: preview };
    });
  }

  function deleteMessage(chatId, messageId) {
    return delay(80).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = data.chats[chatId];
      if (!chat) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      var message = findMessage(data, chatId, messageId);
      if (!message) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      if (message.deleted) return true;
      var isModerator = chat.type === 'group' && (
        chat.createdBy === uid
        || (Array.isArray(chat.admins) && chat.admins.indexOf(uid) !== -1)
      );
      if (message.senderId !== uid && !isModerator) {
        throw codedError('app/message-forbidden', 'Удалить можно только своё сообщение.');
      }
      message.text = '';
      message.attachment = null;
      message.deleted = true;
      message.deletedAt = Date.now();
      message.reactions = {};
      if (chat.lastMessage && chat.lastMessage.messageId === messageId) {
        chat.lastMessage.text = 'Сообщение удалено';
        chat.lastMessage.type = 'text';
      }
      if (chat.pinned && chat.pinned.messageId === messageId) chat.pinned = null;
      writeStore(data);
      emitChatsAndMessages(chatId);
      return true;
    });
  }

  function setReaction(chatId, messageId, emoji) {
    return delay(50).then(function () {
      var data = readStore();
      var uid = requireUid();
      if (REACTION_EMOJIS.indexOf(emoji) === -1) throw codedError('app/reaction-invalid', 'Неизвестная реакция.');
      var chat = data.chats[chatId];
      if (!chat || !Array.isArray(chat.members) || chat.members.indexOf(uid) === -1) {
        throw codedError('app/message-forbidden', 'Вы не участник этого чата.');
      }
      var message = findMessage(data, chatId, messageId);
      if (!message || message.deleted) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      message.reactions = Object.assign({}, message.reactions || {});
      var next = message.reactions[uid] === emoji ? null : emoji;
      if (next) message.reactions[uid] = next;
      else delete message.reactions[uid];
      writeStore(data);
      emitMessages(chatId);
      return next;
    });
  }

  function updateGroup(chatId, input) {
    return delay(100).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = requireGroupChat(data, chatId, uid);
      if (chat.createdBy !== uid) throw codedError('app/group-forbidden', 'Это действие доступно только создателю группы.');
      var changes = input || {};
      var changed = false;
      if (typeof changes.title === 'string') {
        var title = changes.title.trim().slice(0, 60);
        if (!title) throw codedError('app/group-title', 'Введите название группы (до 60 символов).');
        chat.title = title;
        changed = true;
      }
      if (typeof changes.description === 'string') {
        chat.description = changes.description.trim().slice(0, 300);
        changed = true;
      }
      if (typeof changes.photoURL === 'string') {
        var photo = changes.photoURL;
        if (photo.length > 300000) throw codedError('app/group-photo', 'Не удалось сохранить фото группы. Выберите другое изображение.');
        if (photo && !/^(data:image\/(png|jpeg|jpg|webp)[;,]|https?:\/\/)/i.test(photo)) {
          throw codedError('app/group-photo', 'Не удалось сохранить фото группы. Выберите другое изображение.');
        }
        chat.photoURL = photo;
        changed = true;
      }
      if (!changed) throw codedError('app/group-empty', 'Нет изменений для сохранения.');
      chat.updatedAt = Date.now();
      writeStore(data);
      emitChats();
    });
  }

  function deleteGroup(chatId) {
    return delay(140).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = data.chats[chatId];
      if (!chat) throw codedError('app/group-not-found', 'Группа не найдена — возможно, она уже удалена.');
      if (chat.type !== 'group' || chat.createdBy !== uid) {
        throw codedError('app/group-forbidden', 'Удалить группу может только её создатель.');
      }
      delete data.chats[chatId];
      if (data.messages) delete data.messages[chatId];
      writeStore(data);
      emitChats();
    });
  }

  function leaveGroup(chatId) {
    return delay(90).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = requireGroupChat(data, chatId, uid);
      if (chat.createdBy === uid) {
        throw codedError('app/group-forbidden', 'Создатель не может выйти из группы — её можно только удалить.');
      }
      chat.members = chat.members.filter(function (id) { return id !== uid; });
      chat.admins = (chat.admins || []).filter(function (id) { return id !== uid; });
      if (chat.unread) delete chat.unread[uid];
      chat.updatedAt = Date.now();
      writeStore(data);
      emitChats();
    });
  }

  function addGroupMember(chatId, memberUid) {
    return delay(90).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = requireGroupChat(data, chatId, uid);
      var isModerator = chat.createdBy === uid || (chat.admins || []).indexOf(uid) !== -1;
      if (!isModerator) throw codedError('app/group-forbidden', 'Добавлять участников могут создатель и администраторы группы.');
      var target = String(memberUid || '');
      if (!target || !data.users[target]) throw codedError('app/group-member', 'Пользователь не найден.');
      if (chat.members.indexOf(target) !== -1) throw codedError('app/group-member', 'Этот человек уже в группе.');
      if (chat.members.length >= 50) throw codedError('app/group-full', 'В группе уже 50 участников — больше добавить нельзя.');
      chat.members.push(target);
      chat.updatedAt = Date.now();
      writeStore(data);
      emitChats();
    });
  }

  function removeGroupMember(chatId, memberUid) {
    return delay(90).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = requireGroupChat(data, chatId, uid);
      var target = String(memberUid || '');
      var isCreator = chat.createdBy === uid;
      var isAdmin = (chat.admins || []).indexOf(uid) !== -1;
      if (!isCreator && !isAdmin) throw codedError('app/group-forbidden', 'Удалять участников могут создатель и администраторы группы.');
      if (!target || chat.members.indexOf(target) === -1) throw codedError('app/group-member', 'Участник не найден.');
      if (target === chat.createdBy) throw codedError('app/group-forbidden', 'Нельзя удалить создателя группы.');
      if (!isCreator && (chat.admins || []).indexOf(target) !== -1) {
        throw codedError('app/group-forbidden', 'Администратор не может удалить другого администратора.');
      }
      chat.members = chat.members.filter(function (id) { return id !== target; });
      chat.admins = (chat.admins || []).filter(function (id) { return id !== target; });
      if (chat.unread) delete chat.unread[target];
      chat.updatedAt = Date.now();
      writeStore(data);
      emitChats();
    });
  }

  function setGroupAdmin(chatId, memberUid, makeAdmin) {
    return delay(90).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = requireGroupChat(data, chatId, uid);
      if (chat.createdBy !== uid) throw codedError('app/group-admin', 'Назначать администраторов может только создатель группы.');
      var target = String(memberUid || '');
      if (!target || chat.members.indexOf(target) === -1) throw codedError('app/group-member', 'Участник не найден.');
      if (target === chat.createdBy) throw codedError('app/group-admin', 'Создатель уже управляет группой.');
      chat.admins = (chat.admins || []).filter(function (id) { return id !== target; });
      if (makeAdmin) chat.admins.push(target);
      chat.updatedAt = Date.now();
      writeStore(data);
      emitChats();
    });
  }

  function setPinned(chatId, message) {
    return delay(70).then(function () {
      var data = readStore();
      var uid = requireUid();
      var chat = requireGroupChat(data, chatId, uid);
      if (!message) {
        chat.pinned = null;
      } else {
        var messageId = String(message.id || message.messageId || '').slice(0, 128);
        if (!messageId) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
        var preview = message.deleted
          ? { text: 'Сообщение удалено' }
          : messagePreview(message.text || '', message.attachment || null);
        chat.pinned = {
          messageId: messageId,
          senderId: String(message.senderId || '').slice(0, 128),
          senderName: String(message.senderName || 'Участник').slice(0, 80),
          text: String(preview.text || 'Сообщение').slice(0, 300),
          createdAt: Date.now()
        };
      }
      chat.updatedAt = Date.now();
      writeStore(data);
      emitChats();
    });
  }

  function setPresence(online) {
    if (!currentUser) return Promise.resolve();
    return Promise.resolve().then(function () {
      try {
        var data = readStore();
        var user = data.users[currentUser.uid];
        if (!user) return;
        user.online = !!online;
        user.lastSeen = Date.now();
        if (tryWrite(data)) {
          emitUsers();
          emitChats();
        }
      } catch (error) { /* присутствие не критично */ }
    });
  }

  /* ============================================================
     Профиль
     ============================================================ */

  function updateProfile(input) {
    var dataIn = input || {};
    return delay(140).then(function () {
      var data = readStore();
      var uid = requireUid();
      var user = data.users[uid];
      if (!user) throw new Error('Профиль не найден');

      if (typeof dataIn.name === 'string' && dataIn.name.trim()) {
        user.name = dataIn.name.trim().slice(0, 40);
      }
      if (typeof dataIn.about === 'string') {
        user.about = dataIn.about.trim().slice(0, 160);
      }
      if (typeof dataIn.photoURL === 'string') {
        user.photoURL = dataIn.photoURL;
      }
      if (typeof dataIn.nickname === 'string') {
        var norm = normalizeNickname(dataIn.nickname);
        if (!norm.ok) throw codedError('app/nickname-invalid', norm.error);
        var taken = Object.keys(data.users).some(function (id) {
          return id !== uid && String(data.users[id].nickname || '').toLowerCase() === norm.value;
        });
        if (taken) throw codedError('app/nickname-taken', 'Этот никнейм уже занят. Придумайте другой.');
        user.nickname = norm.value;
      }
      if (!validNickname(user.nickname)) {
        throw codedError('app/nickname-required', 'Придумайте никнейм, чтобы вас могли найти.');
      }
      user.updatedAt = Date.now();

      writeStore(data);

      DEMO_USERS.forEach(function (item) {
        if (item.uid === uid) {
          item.name = user.name;
          item.nickname = user.nickname;
        }
      });
      if (currentUser) {
        currentUser.displayName = user.name;
        currentUser.photoURL = user.photoURL || '';
      }
      currentProfile = publicUser(user, true);

      emitUsers();
      emitChats();
      return currentProfile;
    });
  }

  function uploadAvatar(file, onProgress, extra) {
    if (!file) return Promise.resolve(null);
    if (!isImageType(file.type)) return Promise.reject(new Error('Выберите изображение'));
    if (file.size > 5 * 1024 * 1024) return Promise.reject(new Error('Фото профиля должно быть меньше 5 МБ'));
    if (onProgress) onProgress(10);
    return readFileAsDataURL(file).then(function (url) {
      if (onProgress) onProgress(100);
      var payload = Object.assign({}, extra || {}, { photoURL: url });
      return updateProfile(payload);
    });
  }

  /* ============================================================
     Стикеры, админ-панель, объявление
     ============================================================ */

  function listStickerPacks() {
    return delay(40).then(function () {
      var data = readStore();
      return Object.keys(data.stickerPacks || {}).map(function (id) {
        var pack = data.stickerPacks[id] || {};
        return {
          id: id,
          title: String(pack.title || 'Стикеры').slice(0, 40),
          builtin: false,
          order: Number(pack.order) || 0,
          stickers: Array.isArray(pack.stickers) ? pack.stickers.filter(function (item) {
            return item && isStickerUrl(item.url);
          }).map(function (item) {
            return {
              id: String(item.id || ''),
              name: String(item.name || 'Стикер').slice(0, 60),
              url: String(item.url),
              contentType: String(item.contentType || '')
            };
          }) : []
        };
      }).filter(function (pack) { return pack.stickers.length; })
        .sort(function (a, b) { return a.order - b.order; });
    });
  }

  function saveStickerPack(pack) {
    return delay(140).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var title = String((pack && pack.title) || '').trim().slice(0, 40);
      if (!title) throw codedError('app/sticker-pack-title', 'Введите название коллекции');
      var stickers = [];
      ((pack && pack.stickers) || []).forEach(function (item, index) {
        if (!item || !isStickerUrl(item.url)) return;
        stickers.push({
          id: 's' + (index + 1) + '_' + Date.now().toString(36),
          name: String(item.name || ('Стикер ' + (index + 1))).trim().slice(0, 40) || ('Стикер ' + (index + 1)),
          url: String(item.url),
          contentType: String(item.contentType || '')
        });
      });
      if (!stickers.length) throw codedError('app/sticker-pack-empty', 'Добавьте хотя бы один стикер');
      if (stickers.length > 24) throw codedError('app/sticker-pack-many', 'В одной коллекции может быть не больше 24 стикеров');
      var totalChars = stickers.reduce(function (sum, item) { return sum + item.url.length + item.name.length + 80; }, 0);
      if (stickers.some(function (item) { return item.url.length > 200000; }) || totalChars > 900000) {
        throw codedError('app/sticker-pack-large', 'Коллекция слишком большая для сохранения. Уменьшите картинки или уберите часть стикеров.');
      }

      var data = readStore();
      var id = 'sp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      var now = Date.now();
      data.stickerPacks[id] = {
        title: title,
        stickers: stickers,
        builtin: false,
        order: now,
        createdBy: uid,
        createdAt: now,
        updatedAt: now
      };
      writeStore(data);
      return Object.assign({ id: id }, data.stickerPacks[id]);
    });
  }

  function deleteStickerPack(packId) {
    return delay(100).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var data = readStore();
      if (data.stickerPacks && data.stickerPacks[packId]) {
        delete data.stickerPacks[packId];
        writeStore(data);
      }
    });
  }

  function listAllChats() {
    return delay(60).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var data = readStore();
      return Object.keys(data.chats).map(function (id) {
        var chat = data.chats[id];
        return {
          id: chat.id,
          type: chat.type,
          title: chat.title || '',
          members: (chat.members || []).slice(),
          createdBy: chat.createdBy,
          createdAt: chat.createdAt,
          lastMessageAt: chat.lastMessageAt || null
        };
      });
    });
  }

  function watchAnnouncement(callback) {
    announcementListeners.push(callback);
    setTimeout(function () {
      if (announcementListeners.indexOf(callback) !== -1) {
        try { callback(readStore().announcement || ''); } catch (error) { /* хранилище недоступно */ }
      }
    }, 30);
    return Promise.resolve(function () {
      var index = announcementListeners.indexOf(callback);
      if (index !== -1) announcementListeners.splice(index, 1);
    });
  }

  function getAnnouncement() {
    return delay(30).then(function () { return readStore().announcement || ''; });
  }

  function setAnnouncement(text) {
    return delay(120).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var data = readStore();
      data.announcement = String(text || '').trim().slice(0, 240);
      writeStore(data);
      emitAnnouncement();
    });
  }

  /* ============================================================
     Ошибки и сброс
     ============================================================ */

  function errorText(error) {
    var code = error && error.code ? String(error.code) : '';
    var messages = {
      'auth/email-already-in-use': 'Этот email уже зарегистрирован. Войдите или восстановите пароль.',
      'auth/invalid-email': 'Проверьте адрес email.',
      'auth/weak-password': 'Пароль должен быть не короче 6 символов.',
      'auth/user-not-found': 'Аккаунт с таким email не найден.',
      'auth/wrong-password': 'Неверный пароль.',
      'auth/invalid-credential': 'Неверный email или пароль.',
      'auth/too-many-requests': 'Слишком много попыток. Подождите несколько минут.',
      'app/name-invalid': 'Имя должно быть от 2 до 40 символов.',
      'app/nickname-invalid': 'Никнейм — от 3 до 20 символов: латинские буквы, цифры и _, начинается с буквы.',
      'app/nickname-taken': 'Этот никнейм уже занят. Придумайте другой.',
      'app/nickname-required': 'Придумайте никнейм, чтобы вас могли найти.',
      'app/sticker-invalid': 'Не удалось отправить стикер. Обновите страницу и попробуйте снова.',
      'app/sticker-pack-title': 'Введите название коллекции стикеров.',
      'app/sticker-pack-empty': 'Добавьте хотя бы один стикер.',
      'app/sticker-pack-many': 'В одной коллекции может быть не больше 24 стикеров.',
      'app/sticker-pack-large': 'Коллекция слишком большая. Уменьшите картинки или уберите часть стикеров.',
      'app/admin-only': 'Это действие доступно только администраторам.',
      'app/message-missing': 'Сообщение не найдено или уже удалено.',
      'app/message-forbidden': 'Это действие с сообщением недоступно.',
      'app/message-empty': 'Текст сообщения не может быть пустым.',
      'app/reaction-invalid': 'Не удалось поставить реакцию. Обновите страницу.',
      'app/group-title': 'Введите название группы (до 60 символов).',
      'app/group-description': 'Описание группы — не длиннее 300 символов.',
      'app/group-photo': 'Не удалось сохранить фото группы. Выберите другое изображение.',
      'app/group-empty': 'Нет изменений для сохранения.',
      'app/group-not-found': 'Группа не найдена — возможно, она уже удалена.',
      'app/group-forbidden': 'Это действие недоступно для вашей роли в группе.',
      'app/group-member': 'Не удалось изменить участников группы.',
      'app/group-admin': 'Назначать администраторов может только создатель группы.',
      'app/group-full': 'В группе уже 50 участников — больше добавить нельзя.'
    };
    if (code && messages[code]) return messages[code];
    if (error && error.message) return String(error.message);
    return 'Не удалось выполнить действие. Попробуйте ещё раз.';
  }

  function resetDemo() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (error) { /* приватный режим */ }
    try { sessionStorage.removeItem(SESSION_KEY); } catch (error) { /* приватный режим */ }
    memoryData = null;
    memoryOnly = false;
  }

  window.AppCloudDemo = {
    configured: true,
    demo: true,
    maxFileSize: MAX_FILE,
    demoUsers: DEMO_USERS,
    init: init,
    onAuthChange: onAuthChange,
    onStatus: onStatus,
    signIn: signIn,
    signUp: signUp,
    signOut: signOutUser,
    resetPassword: resetPassword,
    getProfile: getProfile,
    watchUsers: watchUsers,
    watchChats: watchChats,
    watchMessages: watchMessages,
    getChat: getChat,
    createDirectChat: createDirectChat,
    createGroupChat: createGroupChat,
    sendMessage: sendMessage,
    markRead: markRead,
    setTyping: setTyping,
    editMessage: editMessage,
    deleteMessage: deleteMessage,
    setReaction: setReaction,
    updateGroup: updateGroup,
    deleteGroup: deleteGroup,
    leaveGroup: leaveGroup,
    addGroupMember: addGroupMember,
    removeGroupMember: removeGroupMember,
    setGroupAdmin: setGroupAdmin,
    setPinned: setPinned,
    setPresence: setPresence,
    updateProfile: updateProfile,
    uploadAvatar: uploadAvatar,
    listStickerPacks: listStickerPacks,
    saveStickerPack: saveStickerPack,
    deleteStickerPack: deleteStickerPack,
    listAllChats: listAllChats,
    watchAnnouncement: watchAnnouncement,
    getAnnouncement: getAnnouncement,
    setAnnouncement: setAnnouncement,
    isAdmin: isAdmin,
    errorText: errorText,
    colorFor: colorFor,
    normalizeNickname: normalizeNickname,
    switchUser: switchUser,
    resetDemo: resetDemo
  };
})();
