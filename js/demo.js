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
      messages: messages
    };
  }

  /* ============================================================
     Хранилище
     ============================================================ */

  function readStore() {
    if (memoryOnly) {
      if (!memoryData) memoryData = seed();
      return clone(memoryData);
    }

    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (error) { raw = null; }

    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && parsed.users && parsed.chats && parsed.messages) {
          return parsed;
        }
      } catch (error) { /* повреждённые данные заменим */ }
    }

    var fresh = seed();
    memoryData = clone(fresh);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    } catch (error) {
      memoryOnly = true;
    }
    return fresh;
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
          members: chat.members.slice(),
          createdBy: chat.createdBy,
          createdAt: chat.createdAt,
          lastMessageAt: chat.lastMessageAt || null,
          lastMessage: chat.lastMessage ? Object.assign({}, chat.lastMessage) : null,
          reads: Object.assign({}, chat.reads || {}),
          typing: Object.assign({}, chat.typing || {})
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

  function emitAll() {
    emitUsers();
    emitChats();
    var seen = {};
    messageListeners.slice().forEach(function (entry) {
      if (seen[entry.chatId]) return;
      seen[entry.chatId] = true;
      emitMessages(entry.chatId);
    });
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
          members: members,
          createdBy: uid,
          createdAt: Date.now(),
          lastMessageAt: null,
          lastMessage: null,
          reads: reads,
          typing: {}
        };
        writeStore(data);
        emitChats();
      }
      return chatId;
    });
  }

  function createGroupChat(title, memberUids) {
    return delay(160).then(function () {
      var data = readStore();
      var uid = requireUid();
      var cleanTitle = String(title || '').trim().slice(0, 60);
      if (!cleanTitle) throw new Error('Введите название группы');

      var members = [uid];
      (memberUids || []).forEach(function (id) {
        if (id && members.indexOf(id) === -1 && data.users[id]) members.push(id);
      });
      if (members.length < 2) throw new Error('Выберите хотя бы одного участника');

      var chatId = 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      var reads = {};
      reads[uid] = Date.now();
      data.chats[chatId] = {
        id: chatId,
        type: 'group',
        title: cleanTitle,
        members: members,
        createdBy: uid,
        createdAt: Date.now(),
        lastMessageAt: null,
        lastMessage: null,
        reads: reads,
        typing: {}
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

  function buildAttachment(file, url) {
    return {
      url: url,
      path: '',
      name: String(file.name || 'Файл').slice(0, 180),
      size: Number(file.size) || 0,
      contentType: file.type || 'application/octet-stream',
      kind: isImageType(file.type) ? 'image' : 'file'
    };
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
      var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

      var attachmentPromise = Promise.resolve(null);
      if (file) {
        if (file.size > MAX_FILE) {
          throw new Error('В демо-режиме файлы больше 1,5 МБ не сохраняются. В Firebase можно отправлять до 20 МБ.');
        }
        if (onProgress) onProgress(12);
        attachmentPromise = readFileAsDataURL(file).then(function (url) {
          if (onProgress) onProgress(100);
          return buildAttachment(file, url);
        });
      }

      return attachmentPromise.then(function (attachment) {
        if (!text && !attachment) throw new Error('Сообщение пустое');

        var sender = data.users[uid] || { name: 'Участник', photoURL: '' };
        var createdAt = Date.now();
        var messageId = 'm_' + createdAt.toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        var preview = text
          ? text.replace(/\s+/g, ' ').slice(0, 160)
          : (attachment.kind === 'image' ? 'Фото' : attachment.name);
        var lastType = text && attachment ? 'mixed' : (attachment ? attachment.kind : 'text');

        var message = {
          id: messageId,
          senderId: uid,
          senderName: sender.name,
          senderPhoto: sender.photoURL || '',
          text: text,
          attachment: attachment || null,
          createdAt: createdAt
        };

        data.messages[chatId] = data.messages[chatId] || [];
        data.messages[chatId].push(message);
        chat.lastMessageAt = createdAt;
        chat.lastMessage = {
          text: preview,
          senderId: uid,
          senderName: sender.name,
          type: lastType,
          createdAt: createdAt
        };
        chat.reads = chat.reads || {};
        chat.reads[uid] = createdAt;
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
      'app/nickname-required': 'Придумайте никнейм, чтобы вас могли найти.'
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
    setPresence: setPresence,
    updateProfile: updateProfile,
    uploadAvatar: uploadAvatar,
    errorText: errorText,
    colorFor: colorFor,
    normalizeNickname: normalizeNickname,
    switchUser: switchUser,
    resetDemo: resetDemo
  };
})();
