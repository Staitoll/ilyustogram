(function () {
  'use strict';

  var SDK_BASE = new URL('js/vendor/firebase/', document.baseURI).href;
  var SDK_TIMEOUT = 15000;
  // Ожидание первого ответа Firebase Auth (включая загрузку профиля и ключей).
  // Больше сетевого таймаута самого SDK (30 с), иначе на медленной сети
  // приложение сдаётся раньше, чем SDK успевает восстановить вход из кэша.
  var AUTH_TIMEOUT = 28000;
  var PROFILE_TIMEOUT = 10000;
  // Сколько ждём подготовку ключей при входе, прежде чем открыть приложение:
  // ключи доготовятся в фоне, а чаты перечитаются сами.
  var CRYPTO_BOOT_TIMEOUT = 8000;
  // Если восстановление входа в сети затянулось (запрос к Google не уложился
  // в AUTH_FETCH_BOOT_TIMEOUT), не ждём остальные сетевые шаги слишком долго.
  var AUTH_SLOW_PROFILE_TIMEOUT = 4000;
  var AUTH_SLOW_CRYPTO_TIMEOUT = 2500;
  // Свой таймаут на сетевые запросы Firebase Auth: у SDK он 30–60 с, а нам
  // важно быстро вернуться к сохранённому входу, если сервис не отвечает.
  var AUTH_FETCH_BOOT_TIMEOUT = 5000;
  var AUTH_FETCH_TIMEOUT = 20000;
  var config = window.FIREBASE_CONFIG || {};
  var configured = !!(config.apiKey && config.authDomain && config.projectId && config.appId);

  var CHUNK_SIZE = 700 * 1024;
  var MAX_CHUNKS = 32;
  var MAX_FILE_SIZE = 20 * 1024 * 1024;
  var STICKER_VIDEO_MAX_BYTES = 1200000;
  var STICKER_VIDEO_MAX_CHUNKS = 2;
  var NICKNAME_RE = /^[a-z][a-z0-9_]{2,19}$/;

  var sdk = null;
  var app = null;
  var auth = null;
  var db = null;

  var currentUser = null;
  var currentProfile = null;
  var initialized = false;
  var initPromise = null;
  var profilePromise = null;
  var signupGate = null;
  var signupFailedUid = null;
  var authFetchInstalled = false;
  var authBootPending = true;
  var authRestoreSlow = false;

  var authListeners = [];
  var statusListeners = [];

  // Ссылки на уже скачанные вложения (blob: URL) и идущие загрузки.
  var attachmentUrls = {};
  var attachmentPromises = {};

  /* ===== Шифрование: состояние сессии ===== */
  var Crypto = window.AppCrypto || null;
  var cryptoListeners = [];
  var cryptoState = {
    supported: !!(Crypto && Crypto.supported),
    status: (Crypto && Crypto.supported) ? 'idle' : 'legacy',
    uid: '',
    hasLocalKey: false,
    hasBackup: false,
    error: ''
  };
  // Текущая ключевая пара и ключ «Избранного» (только в памяти).
  var cryptoIdentity = null; // { privateKey, publicJwk, savedKey (base64) }
  var savedAesKey = null;
  var chatKeys = {};         // 'chatId:epoch' -> { raw, rawB64, key, epoch }
  var chatKeyPromises = {};
  var publicKeys = {};      // uid -> очищенный публичный JWK
  var pendingPassword = null;
  var cryptoEnsurePromise = null;
  var cryptoEnsureUid = '';
  var encryptionUpgrading = {};
  var upgradeAttempted = {};
  var backfillRunning = {};
  var lastRawChats = [];

  var AVATAR_COLORS = [
    ['#5b5bd6', '#8b5cf6'],
    ['#0ea5a4', '#22c55e'],
    ['#f97316', '#ef4444'],
    ['#ec4899', '#8b5cf6'],
    ['#3b82f6', '#06b6d4'],
    ['#eab308', '#f97316'],
    ['#14b8a6', '#3b82f6'],
    ['#a855f7', '#ec4899']
  ];

  function colorFor(seed) {
    var hash = 0;
    var value = String(seed || 'ilyustogram');
    for (var i = 0; i < value.length; i += 1) {
      hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
    }
    var pair = AVATAR_COLORS[hash % AVATAR_COLORS.length];
    return pair[0];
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

  function timeoutError(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function withTimeout(promise, ms, code, message) {
    return new Promise(function (resolve, reject) {
      var finished = false;
      var timer = setTimeout(function () {
        if (finished) return;
        finished = true;
        reject(timeoutError(code, message));
      }, ms);
      promise.then(function (value) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve(value);
      }, function (error) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function isAuthRequestUrl(url) {
    return /identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com/i.test(String(url || ''));
  }

  // Оборачиваем fetch только для запросов Firebase Auth: если сервис
  // недоступен или сеть «висит», запрос прерывается по таймауту. SDK считает
  // это сетевой ошибкой и при восстановлении входа берёт пользователя из
  // локального кэша, не заставляя ждать 30–60 секунд.
  function installAuthFetchGuard() {
    if (authFetchInstalled) return;
    var nativeFetch = window.fetch;
    if (typeof nativeFetch !== 'function' || typeof AbortController === 'undefined') return;
    authFetchInstalled = true;
    window.fetch = function (input, init) {
      var url = '';
      try {
        url = typeof input === 'string' ? input : ((input && input.url) || '');
      } catch (error) {
        url = '';
      }
      if (!isAuthRequestUrl(url)) return nativeFetch.call(window, input, init);

      var wait = authBootPending ? AUTH_FETCH_BOOT_TIMEOUT : AUTH_FETCH_TIMEOUT;
      var controller = new AbortController();
      var timer = setTimeout(function () {
        if (authBootPending) authRestoreSlow = true;
        try { controller.abort(); } catch (error) {}
      }, wait);

      var options = {};
      if (init) {
        for (var key in init) {
          if (Object.prototype.hasOwnProperty.call(init, key)) options[key] = init[key];
        }
      }
      options.signal = controller.signal;
      if (init && init.signal) {
        try {
          if (init.signal.aborted) controller.abort();
          else init.signal.addEventListener('abort', function () { try { controller.abort(); } catch (error) {} });
        } catch (error) {}
      }

      return nativeFetch.call(window, input, options).then(function (response) {
        clearTimeout(timer);
        return response;
      }, function (error) {
        clearTimeout(timer);
        throw error;
      });
    };
  }

  function createAuth(m) {
    if (auth) return auth;
    if (typeof m.auth.initializeAuth === 'function'
        && m.auth.indexedDBLocalPersistence
        && m.auth.browserLocalPersistence
        && m.auth.browserSessionPersistence) {
      try {
        // Без popupRedirectResolver: вход по email и паролю его не использует,
        // а на мобильных браузерах он тянет сторонний iframe Google и может
        // задерживать запуск.
        auth = m.auth.initializeAuth(app, {
          persistence: [
            m.auth.indexedDBLocalPersistence,
            m.auth.browserLocalPersistence,
            m.auth.browserSessionPersistence
          ]
        });
        return auth;
      } catch (error) {
        // Провайдер уже инициализирован (повторный запуск) — берём готовый.
      }
    }
    auth = m.auth.getAuth(app);
    return auth;
  }

  function loadSdk() {
    if (sdk) return Promise.resolve(sdk);
    if (!configured) return Promise.reject(new Error('Приложение не настроено'));
    var files = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'];
    var request = Promise.all(files.map(function (name) {
      return import(SDK_BASE + name);
    })).then(function (mods) {
      sdk = {
        app: mods[0],
        auth: mods[1],
        db: mods[2]
      };
      return sdk;
    });
    return withTimeout(request, SDK_TIMEOUT, 'app/sdk-timeout', 'Не удалось загрузить приложение');
  }

  function init() {
    if (!configured) return Promise.resolve(null);
    if (initPromise) return initPromise;

    initPromise = withTimeout(loadSdk(), SDK_TIMEOUT + 1000, 'app/sdk-timeout', 'Не удалось загрузить приложение').then(function (m) {
      var existing = m.app.getApps().filter(function (item) { return item.name === '[DEFAULT]'; })[0];
      app = existing || m.app.initializeApp(config);
      installAuthFetchGuard();
      auth = createAuth(m);
      db = m.db.getFirestore(app);

      var firstAuth = new Promise(function (resolve, reject) {
        var settled = false;

        function profileTimeoutMs() {
          return authRestoreSlow ? AUTH_SLOW_PROFILE_TIMEOUT : PROFILE_TIMEOUT;
        }
        function cryptoTimeoutMs() {
          return authRestoreSlow ? AUTH_SLOW_CRYPTO_TIMEOUT : CRYPTO_BOOT_TIMEOUT;
        }
        function finishFirst(user) {
          if (settled) return;
          settled = true;
          if (signupFailedUid === user.uid) {
            notifyAuth(null);
            resolve(null);
            return;
          }
          notifyAuth(user);
          resolve(user);
        }
        function prepareKeys(user, pwd) {
          return ensureCryptoIdentity(user, pwd).catch(function () { return null; });
        }
        function startFirstUser(user, pwd) {
          withTimeout(ensureProfile(user), profileTimeoutMs(), 'app/profile-timeout', 'Профиль не загрузился вовремя').then(function () {
            var keys = prepareKeys(user, pwd);
            return withTimeout(keys, cryptoTimeoutMs(), 'app/crypto-timeout', 'Подготовка ключей занимает больше времени').then(function () {
              finishFirst(user);
            }, function () {
              finishFirst(user);
            });
          }, function (error) {
            emitStatus({ error: error });
            // Ключи готовим в фоне: даже если сеть медленная, приложение
            // откроется, а когда ключи будут готовы, чаты перечитаются сами.
            try { prepareKeys(user, pwd); } catch (e) {}
            finishFirst(user);
          });
        }

        m.auth.onAuthStateChanged(auth, function (user) {
          authBootPending = false;
          currentUser = user;
          if (user && signupFailedUid && signupFailedUid !== user.uid) signupFailedUid = null;

          // Регистрация не удалась (например, правила не пропустили профиль):
          // не показываем приложение, сейчас аккаунт будет удалён и выполнен выход.
          if (user && signupFailedUid === user.uid) {
            if (!initialized) {
              initialized = true;
              settled = true;
              notifyAuth(null);
              resolve(null);
            }
            return;
          }

          if (!initialized) {
            initialized = true;
            if (!user) {
              settled = true;
              notifyAuth(null);
              resolve(null);
              return;
            }

            var firstPwd = pendingPassword;
            pendingPassword = null;
            startFirstUser(user, firstPwd);
            return;
          }

          if (!user) {
            currentProfile = null;
            clearAttachmentUrls();
            resetCryptoSession();
            notifyAuth(null);
            return;
          }

          var nextPwd = pendingPassword;
          pendingPassword = null;
          var slowProfile = authRestoreSlow;
          withTimeout(ensureProfile(user), slowProfile ? AUTH_SLOW_PROFILE_TIMEOUT : PROFILE_TIMEOUT, 'app/profile-timeout', 'Профиль не загрузился вовремя').then(function () {
            var keys = ensureCryptoIdentity(user, nextPwd).catch(function () { return null; });
            return withTimeout(keys, slowProfile ? AUTH_SLOW_CRYPTO_TIMEOUT : CRYPTO_BOOT_TIMEOUT, 'app/crypto-timeout', 'Подготовка ключей занимает больше времени').then(function () {
              if (signupFailedUid === user.uid) return;
              notifyAuth(user);
            }, function () {
              if (signupFailedUid === user.uid) return;
              notifyAuth(user);
            });
          }).catch(function (error) {
            emitStatus({ error: error });
            if (signupFailedUid === user.uid) return;
            ensureCryptoIdentity(user, nextPwd).catch(function () { return null; });
            notifyAuth(user);
          });
        }, function (error) {
          authBootPending = false;
          emitStatus({ error: error });
          if (!settled) {
            settled = true;
            reject(error);
          }
        });
      });

      return withTimeout(firstAuth, AUTH_TIMEOUT, 'app/auth-timeout', 'Сервис не ответил вовремя').catch(function (error) {
        if (error && error.code === 'app/auth-timeout') {
          // Не тупик: показываем экран входа, а если Firebase Auth всё же
          // ответит позже (например, сохранённый вход), приложение откроется.
          authRestoreSlow = true;
          authBootPending = false;
          if (typeof console !== 'undefined' && console.warn) {
            console.warn('Илюстограм: сервис входа отвечает медленно, показываем экран входа.');
          }
          return null;
        }
        throw error;
      });
    }).catch(function (error) {
      initPromise = null;
      throw error;
    });

    return initPromise;
  }

  function notifyAuth(user) {
    authListeners.slice().forEach(function (callback) {
      try { callback(user); } catch (error) { console.error(error); }
    });
  }

  function onAuthChange(callback) {
    authListeners.push(callback);
    if (initialized) {
      try { callback(currentUser); } catch (error) { console.error(error); }
    }
    return function () {
      var index = authListeners.indexOf(callback);
      if (index !== -1) authListeners.splice(index, 1);
    };
  }

  function emitStatus(status) {
    statusListeners.slice().forEach(function (callback) {
      try { callback(status); } catch (error) { console.error(error); }
    });
  }

  function onStatus(callback) {
    statusListeners.push(callback);
    return function () {
      var index = statusListeners.indexOf(callback);
      if (index !== -1) statusListeners.splice(index, 1);
    };
  }

  function requireSdk() {
    return init().then(function () { return sdk; });
  }

  // Для шагов, которые выполняются внутри init() (загрузка профиля и
  // подготовка ключей при восстановлении входа): ждём только загрузку
  // модулей Firebase, но не завершение init() — иначе восстановление входа
  // ждёт само себя и приложение открывается только по таймауту.
  function requireLoadedSdk() {
    if (sdk) return Promise.resolve(sdk);
    return loadSdk();
  }

  function requireUid() {
    if (!currentUser) throw new Error('Нет активного входа');
    return currentUser.uid;
  }

  function baseProfile(user, name, nickname) {
    var fallbackName = String(name || user.displayName || (user.email ? user.email.split('@')[0] : 'Участник')).slice(0, 40);
    return {
      uid: user.uid,
      name: fallbackName,
      nickname: validNickname(nickname) ? nickname : '',
      // Email хранится только в Firebase Auth и попадает лишь в профиль
      // владельца — в Firebase он больше не записывается.
      email: user.email || '',
      photoURL: user.photoURL || '',
      about: '',
      color: colorFor(user.uid),
      online: true,
      lastSeen: null,
      createdAt: null,
      updatedAt: null
    };
  }

  function ensureProfile(user) {
    if (!user) return Promise.reject(new Error('Нет пользователя'));
    if (signupGate) {
      return signupGate.then(function () {
        return ensureProfileNow(user);
      });
    }
    return ensureProfileNow(user);
  }

  function ensureProfileNow(user) {
    if (currentProfile && currentProfile.uid === user.uid && profilePromise === null) {
      return Promise.resolve(currentProfile);
    }
    if (profilePromise) return profilePromise;

    var m = sdk;
    var userRef = m.db.doc(db, 'users', user.uid);

    profilePromise = m.db.getDoc(userRef).then(function (snap) {
      var data = snap.exists() ? (snap.data() || {}) : null;
      var fallback = baseProfile(user, data && data.name, data && data.nickname);
      var nickname = data && validNickname(data.nickname) ? data.nickname : '';
      var merged = {
        uid: user.uid,
        name: String((data && data.name) || fallback.name).slice(0, 40),
        nickname: nickname,
        email: user.email || '',
        photoURL: String((data && data.photoURL) || ''),
        about: String((data && data.about) || ''),
        color: (data && data.color) || colorFor(user.uid),
        publicKey: cleanPublicKey(data && data.publicKey),
        online: true,
        lastSeen: null,
        createdAt: (data && data.createdAt) || null,
        updatedAt: (data && data.updatedAt) || null
      };
      currentProfile = merged;
      if (!data) return merged;

      // Старый профиль мог содержать email. Пока никнейм не задан,
      // не трогаем документ: правила Firestore не пропустят профиль
      // без никнейма. После сохранения профиля email из документа уйдёт.
      if (!nickname) return merged;

      var hasLegacyEmail = Object.prototype.hasOwnProperty.call(data, 'email');
      if (!hasLegacyEmail) {
        return m.db.updateDoc(userRef, {
          online: true,
          lastSeen: m.db.serverTimestamp()
        }).catch(function (error) {
          emitStatus({ error: error });
        }).then(function () { return merged; });
      }

      var clean = {
        uid: user.uid,
        name: merged.name,
        nickname: merged.nickname,
        photoURL: merged.photoURL,
        about: merged.about,
        color: merged.color,
        online: true,
        lastSeen: m.db.serverTimestamp(),
        createdAt: merged.createdAt || m.db.serverTimestamp(),
        updatedAt: m.db.serverTimestamp()
      };
      if (merged.publicKey) clean.publicKey = merged.publicKey;
      return m.db.getDoc(m.db.doc(db, 'nicknames', merged.nickname)).then(function (nickSnap) {
        if (!nickSnap.exists() || (nickSnap.data() || {}).uid !== user.uid) return merged;
        return m.db.setDoc(userRef, clean).catch(function (error) {
          emitStatus({ error: error });
        }).then(function () { return merged; });
      });
    }).then(function (profile) {
      profilePromise = null;
      return profile;
    }).catch(function (error) {
      profilePromise = null;
      throw error;
    });

    return profilePromise;
  }

  /* ===== Auth ===== */

  function signIn(email, password) {
    return requireSdk().then(function (m) {
      signupFailedUid = null;
      pendingPassword = password;
      return m.auth.signInWithEmailAndPassword(auth, email, password).catch(function (error) {
        pendingPassword = null;
        throw error;
      });
    });
  }

  function signUp(email, password, name, nickname) {
    return requireSdk().then(function (m) {
      var cleanName = String(name || '').trim().slice(0, 40);
      if (cleanName.length < 2) {
        return Promise.reject(codedError('app/name-invalid', 'Имя должно быть от 2 до 40 символов'));
      }
      var norm = normalizeNickname(nickname);
      if (!norm.ok) return Promise.reject(codedError('app/nickname-invalid', norm.error));
      var nick = norm.value;

      return m.db.getDoc(m.db.doc(db, 'nicknames', nick)).then(function (snap) {
        if (snap.exists()) {
          throw codedError('app/nickname-taken', 'Этот никнейм уже занят. Придумайте другой.');
        }

        // Пока профиль создаётся, onAuthStateChanged уже может сработать.
        // Придерживаем загрузку профиля, чтобы не показать его без никнейма.
        var releaseGate;
        signupFailedUid = null;
        signupGate = new Promise(function (resolve) { releaseGate = resolve; });
        var release = function () {
          if (!releaseGate) return;
          var resolve = releaseGate;
          releaseGate = null;
          signupGate = null;
          resolve();
        };

        pendingPassword = password;
        return m.auth.createUserWithEmailAndPassword(auth, email, password).then(function (credential) {
          var user = credential.user;
          var nowTs = m.db.serverTimestamp();
          var publicData = {
            uid: user.uid,
            name: cleanName,
            nickname: nick,
            photoURL: user.photoURL || '',
            about: '',
            color: colorFor(user.uid),
            online: true,
            lastSeen: nowTs,
            createdAt: nowTs,
            updatedAt: nowTs
          };

          return m.auth.updateProfile(user, { displayName: cleanName }).catch(function () {
            return null;
          }).then(function () {
            var batch = m.db.writeBatch(db);
            batch.set(m.db.doc(db, 'nicknames', nick), {
              uid: user.uid,
              nickname: nick,
              createdAt: nowTs
            });
            batch.set(m.db.doc(db, 'users', user.uid), publicData);
            return batch.commit();
          }).then(function () {
            currentProfile = {
              uid: user.uid,
              name: cleanName,
              nickname: nick,
              email: user.email || '',
              photoURL: publicData.photoURL,
              about: '',
              color: publicData.color,
              online: true,
              lastSeen: null,
              createdAt: null,
              updatedAt: null
            };
            release();
            return user;
          });
        }).catch(function (error) {
          pendingPassword = null;
          var failedUser = auth && auth.currentUser ? auth.currentUser : null;
          if (failedUser) signupFailedUid = failedUser.uid;
          release();
          if (!failedUser) throw error;
          // Профиль создать не удалось (например, старые правила Firestore).
          // Удаляем только что созданный аккаунт Auth, чтобы email не «застрял»
          // и регистрацию можно было повторить после исправления причины.
          var cleanup = m.auth.deleteUser
            ? Promise.resolve().then(function () { return m.auth.deleteUser(failedUser); }).catch(function () { return null; })
            : Promise.resolve();
          return cleanup.then(function () {
            if (auth && auth.currentUser) return m.auth.signOut(auth).catch(function () {});
            return null;
          }).then(function () { throw error; });
        });
      });
    });
  }

  function signOutUser() {
    signupFailedUid = null;
    if (!auth) return Promise.resolve();
    var uid = currentUser && currentUser.uid;
    var m = sdk;
    var presence = uid && db
      ? m.db.updateDoc(m.db.doc(db, 'users', uid), {
          online: false,
          lastSeen: m.db.serverTimestamp()
        }).catch(function () { return null; })
      : Promise.resolve();
    return presence.then(function () {
      return m.auth.signOut(auth);
    });
  }

  function resetPassword(email) {
    return requireSdk().then(function (m) {
      return m.auth.sendPasswordResetEmail(auth, email);
    });
  }

  function getProfile() {
    return currentProfile;
  }

  /* ===== Users ===== */

  function mapDoc(snap) {
    var data = snap.data({ serverTimestamps: 'estimate' }) || {};
    data.id = snap.id;
    return data;
  }

  function watchUsers(onData, onError) {
    return requireSdk().then(function (m) {
      var usersRef = m.db.collection(db, 'users');
      return m.db.onSnapshot(usersRef, function (snap) {
        var myUid = currentUser && currentUser.uid;
        var myEmail = (currentUser && currentUser.email) || '';
        var users = snap.docs.map(function (docSnap) {
          var data = mapDoc(docSnap);
          // Email живёт только в Auth. В публичном профиле его нет,
          // а свой email показываем только владельцу аккаунта.
          delete data.email;
          if (myUid && (data.uid === myUid || data.id === myUid)) data.email = myEmail;
          var key = cleanPublicKey(data.publicKey);
          if (key) publicKeys[data.uid || data.id] = key;
          return data;
        });
        emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        try { onData(users, snap.metadata); } catch (error) { console.error(error); }
        rescheduleChatEncryption();
      }, function (error) {
        emitStatus({ error: error });
        if (onError) onError(error);
      });
    });
  }

  /* ===== Роли и жалобы ===== */

  var ROLE_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var ROLE_NAME_MIN = 2;
  var ROLE_NAME_MAX = 24;
  var REPORT_REASONS = ['spam', 'abuse', 'scam', 'inappropriate', 'other'];
  var REPORT_STATUSES = ['open', 'in_progress', 'resolved', 'dismissed'];
  var REPORT_ATTACHMENT_TYPES = ['', 'image', 'file', 'voice', 'video', 'sticker'];
  var PUNISHMENT_TYPES = ['warning', 'mute', 'ban'];
  var PUNISHMENT_COMMENT_MAX = 300;
  var HOUR_MS = 60 * 60 * 1000;
  var DAY_MS = 24 * HOUR_MS;
  var PUNISHMENT_DURATIONS = {
    warning: { none: 0 },
    mute: { '1h': HOUR_MS, '24h': DAY_MS, '7d': 7 * DAY_MS, '30d': 30 * DAY_MS },
    ban: { '1d': DAY_MS, '7d': 7 * DAY_MS, '30d': 30 * DAY_MS, forever: 0 }
  };

  function cleanRoleName(raw) {
    return String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim().slice(0, ROLE_NAME_MAX);
  }

  function cleanRoleColor(raw) {
    var value = String(raw || '').trim();
    return ROLE_COLOR_RE.test(value) ? value.toLowerCase() : '';
  }

  function watchRoles(onData, onError) {
    return requireSdk().then(function (m) {
      var ref = m.db.collection(db, 'roles');
      return m.db.onSnapshot(ref, function (snap) {
        var roles = snap.docs.map(mapDoc).map(function (role) {
          return {
            id: role.id,
            name: cleanRoleName(role.name) || 'Роль',
            color: cleanRoleColor(role.color) || '#5b5bd6',
            createdAt: role.createdAt || null,
            createdBy: role.createdBy || ''
          };
        });
        roles.sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
        try { onData(roles, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function watchUserRoles(onData, onError) {
    return requireSdk().then(function (m) {
      var ref = m.db.collection(db, 'userRoles');
      return m.db.onSnapshot(ref, function (snap) {
        var list = snap.docs.map(function (docSnap) {
          var data = docSnap.data() || {};
          var ids = Array.isArray(data.roleIds) ? data.roleIds.filter(function (id) {
            return typeof id === 'string' && id.length >= 1 && id.length <= 64;
          }).slice(0, 20) : [];
          return { id: docSnap.id, roleIds: ids };
        });
        try { onData(list, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function saveRole(input) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var name = cleanRoleName(input && input.name);
      if (name.length < ROLE_NAME_MIN) {
        return Promise.reject(codedError('app/role-name', 'Название роли — от 2 до 24 символов.'));
      }
      var color = cleanRoleColor(input && input.color);
      if (!color) return Promise.reject(codedError('app/role-color', 'Выберите цвет роли.'));
      var roleId = String((input && input.id) || '').trim();
      if (roleId && !/^[A-Za-z0-9_-]{1,64}$/.test(roleId)) {
        return Promise.reject(codedError('app/role-not-found', 'Роль не найдена.'));
      }
      return m.db.getDocs(m.db.collection(db, 'roles')).then(function (snap) {
        var existing = null;
        var lower = name.toLowerCase();
        snap.docs.forEach(function (docSnap) {
          if (docSnap.id === roleId) existing = docSnap;
          var data = docSnap.data() || {};
          if (docSnap.id !== roleId && cleanRoleName(data.name).toLowerCase() === lower) {
            throw codedError('app/role-name-taken', 'Роль с таким названием уже есть.');
          }
        });
        if (roleId && !existing) {
          throw codedError('app/role-not-found', 'Роль не найдена — возможно, она уже удалена.');
        }
        var old = existing ? (existing.data() || {}) : null;
        var ref = existing ? m.db.doc(db, 'roles', roleId) : m.db.doc(m.db.collection(db, 'roles'));
        var nowTs = m.db.serverTimestamp();
        var data = {
          name: name,
          color: color,
          createdBy: old ? (old.createdBy || uid) : uid,
          createdAt: old && old.createdAt ? old.createdAt : nowTs,
          updatedAt: nowTs,
          updatedBy: uid
        };
        return m.db.setDoc(ref, data).then(function () {
          return {
            id: ref.id,
            name: name,
            color: color,
            createdBy: data.createdBy,
            createdAt: old ? (old.createdAt || null) : null
          };
        });
      });
    });
  }

  function deleteRole(roleId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var id = String(roleId || '').trim();
      if (!id) return Promise.resolve(0);
      return m.db.getDocs(m.db.collection(db, 'userRoles')).then(function (snap) {
        var updates = [];
        snap.docs.forEach(function (docSnap) {
          var data = docSnap.data() || {};
          var ids = Array.isArray(data.roleIds) ? data.roleIds : [];
          if (ids.indexOf(id) === -1) return;
          updates.push({
            uid: docSnap.id,
            roleIds: ids.filter(function (item) { return item !== id; })
          });
        });
        var chain = Promise.resolve();
        updates.forEach(function (item) {
          chain = chain.then(function () {
            if (!item.roleIds.length) {
              return m.db.deleteDoc(m.db.doc(db, 'userRoles', item.uid)).catch(function () {});
            }
            return m.db.setDoc(m.db.doc(db, 'userRoles', item.uid), {
              roleIds: item.roleIds,
              updatedAt: m.db.serverTimestamp(),
              updatedBy: uid
            });
          });
        });
        return chain.then(function () {
          return m.db.deleteDoc(m.db.doc(db, 'roles', id)).catch(function (error) {
            if (error && error.code === 'not-found') return null;
            throw error;
          });
        }).then(function () { return updates.length; });
      });
    });
  }

  function setUserRoles(uid, roleIds) {
    return requireSdk().then(function (m) {
      var adminUid = requireUid();
      if (!isAdmin(adminUid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var target = String(uid || '').trim();
      if (!target || target.length > 128) {
        return Promise.reject(codedError('app/user-missing', 'Пользователь не найден.'));
      }
      var clean = [];
      (Array.isArray(roleIds) ? roleIds : []).forEach(function (id) {
        var value = String(id || '').trim();
        if (value && value.length <= 64 && clean.indexOf(value) === -1) clean.push(value);
      });
      if (clean.length > 20) {
        return Promise.reject(codedError('app/role-limit', 'У одного пользователя может быть не больше 20 ролей.'));
      }
      var ref = m.db.doc(db, 'userRoles', target);
      if (!clean.length) {
        return m.db.deleteDoc(ref).catch(function (error) {
          if (error && error.code === 'not-found') return null;
          throw error;
        }).then(function () { return []; });
      }
      return m.db.setDoc(ref, {
        roleIds: clean,
        updatedAt: m.db.serverTimestamp(),
        updatedBy: adminUid
      }).then(function () { return clean; });
    });
  }

  function watchReports(onData, onError) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var ref = m.db.collection(db, 'reports');
      var q = m.db.query(ref, m.db.orderBy('createdAt', 'desc'), m.db.limit(200));
      return m.db.onSnapshot(q, function (snap) {
        var reports = snap.docs.map(mapDoc);
        try { onData(reports, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function reportText(value, max) {
    return String(value == null ? '' : value).slice(0, max);
  }

  function createReport(input) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var src = input || {};
      var chatId = String(src.chatId || '').trim();
      var messageId = String(src.messageId || '').trim();
      if (!chatId || chatId.length > 128 || !messageId || messageId.length > 128) {
        return Promise.reject(codedError('app/report-invalid', 'Не удалось отправить жалобу. Откройте чат заново и попробуйте ещё раз.'));
      }
      var reason = String(src.reason || '').trim();
      if (REPORT_REASONS.indexOf(reason) === -1) {
        return Promise.reject(codedError('app/report-reason', 'Выберите причину жалобы.'));
      }
      var attachmentType = String(src.attachmentType || '').trim();
      if (REPORT_ATTACHMENT_TYPES.indexOf(attachmentType) === -1) attachmentType = '';
      var authorUid = reportText(src.authorUid, 128).trim();
      if (!authorUid) {
        return Promise.reject(codedError('app/report-invalid', 'Не удалось отправить жалобу. Откройте чат заново и попробуйте ещё раз.'));
      }
      var payload = {
        reporterUid: uid,
        reporterName: reportText((currentProfile && currentProfile.name) || src.reporterName || 'Участник', 80).trim() || 'Участник',
        chatId: chatId,
        chatType: src.chatType === 'group' ? 'group' : 'direct',
        chatTitle: reportText(src.chatTitle, 80).trim(),
        messageId: messageId,
        authorUid: authorUid,
        authorName: reportText(src.authorName, 80).trim() || 'Участник',
        text: reportText(src.text, 1000),
        attachmentType: attachmentType,
        attachmentName: attachmentType ? (reportText(src.attachmentName, 120).trim() || 'Вложение') : '',
        reason: reason,
        comment: reportText(src.comment, 300).trim(),
        status: 'open',
        createdAt: m.db.serverTimestamp(),
        resolvedBy: null,
        resolvedAt: null
      };
      return assertNotRestricted(m, uid, true).then(function () {
        var ref = m.db.doc(m.db.collection(db, 'reports'));
        return m.db.setDoc(ref, payload).then(function () { return ref.id; });
      });
    });
  }

  function updateReport(reportId, status) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var id = String(reportId || '').trim();
      var next = String(status || '').trim();
      if (!id) return Promise.reject(codedError('app/report-invalid', 'Жалоба не найдена.'));
      if (REPORT_STATUSES.indexOf(next) === -1) {
        return Promise.reject(codedError('app/report-status', 'Не удалось изменить статус жалобы.'));
      }
      var data = {
        status: next,
        resolvedBy: next === 'open' ? null : uid,
        resolvedAt: next === 'open' ? null : m.db.serverTimestamp()
      };
      return m.db.updateDoc(m.db.doc(db, 'reports', id), data).then(function () { return data; });
    });
  }

  function deleteReport(reportId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var id = String(reportId || '').trim();
      if (!id) return Promise.resolve();
      return m.db.deleteDoc(m.db.doc(db, 'reports', id)).catch(function (error) {
        if (error && error.code === 'not-found') return null;
        throw error;
      });
    });
  }

  /* ===== Наказания (предупреждения, мут, бан) ===== */

  function timestampMs(value) {
    if (!value) return 0;
    if (value instanceof Date) return value.getTime();
    if (typeof value.toMillis === 'function') {
      try { return value.toMillis(); } catch (error) {}
    }
    if (typeof value.toDate === 'function') {
      try { return value.toDate().getTime(); } catch (error) {}
    }
    if (typeof value.seconds === 'number') return value.seconds * 1000;
    if (typeof value === 'number') return value;
    return 0;
  }

  function normalizePunishment(id, raw) {
    if (!raw || typeof raw !== 'object') return null;
    var targetUid = String(raw.targetUid || id || '');
    var type = String(raw.type || '');
    if (!targetUid || PUNISHMENT_TYPES.indexOf(type) === -1) return null;
    return {
      id: id || targetUid,
      targetUid: targetUid,
      type: type,
      comment: typeof raw.comment === 'string' ? raw.comment.slice(0, PUNISHMENT_COMMENT_MAX) : '',
      reportId: String(raw.reportId || ''),
      issuedBy: String(raw.issuedBy || ''),
      issuedAt: raw.issuedAt || null,
      expiresAt: raw.expiresAt || null,
      permanent: raw.permanent === true
    };
  }

  // Действующее ограничение: 'mute', 'ban' или '' (нет ограничения).
  // Предупреждение (warning) отправлять сообщения не мешает.
  function restrictionType(punishment, now) {
    if (!punishment) return '';
    if (punishment.type !== 'mute' && punishment.type !== 'ban') return '';
    if (punishment.permanent === true) return punishment.type;
    var expires = timestampMs(punishment.expiresAt);
    return expires > (now || Date.now()) ? punishment.type : '';
  }

  function watchMyPunishment(uid, onData, onError) {
    return requireSdk().then(function (m) {
      var target = String(uid || requireUid()).trim();
      var ref = m.db.doc(db, 'punishments', target);
      return m.db.onSnapshot(ref, function (snap) {
        var data = snap.exists() ? normalizePunishment(snap.id, snap.data() || {}) : null;
        try { onData(data, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function watchPunishments(onData, onError) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var ref = m.db.collection(db, 'punishments');
      return m.db.onSnapshot(ref, function (snap) {
        var list = snap.docs.map(function (docSnap) {
          return normalizePunishment(docSnap.id, docSnap.data() || {});
        }).filter(Boolean);
        try { onData(list, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function assertNotRestricted(m, uid, banOnly) {
    return m.db.getDoc(m.db.doc(db, 'punishments', uid)).then(function (snap) {
      if (!snap.exists()) return;
      var punishment = normalizePunishment(snap.id, snap.data() || {});
      var restriction = restrictionType(punishment, Date.now());
      if (!restriction) return;
      if (banOnly && restriction !== 'ban') return;
      if (restriction === 'ban') {
        throw codedError('app/banned', 'Действует бан: отправка сообщений и создание чатов ограничены.');
      }
      throw codedError('app/muted', 'Действует мут: отправка сообщений ограничена.');
    });
  }

  function issuePunishment(input) {
    return requireSdk().then(function (m) {
      var adminUid = requireUid();
      if (!isAdmin(adminUid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var src = input || {};
      var targetUid = String(src.targetUid || '').trim();
      if (!targetUid || !/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)) {
        return Promise.reject(codedError('app/punishment-target', 'Пользователь не найден.'));
      }
      if (adminUids().indexOf(targetUid) !== -1) {
        return Promise.reject(codedError('app/punishment-admin', 'Администратора нельзя наказать.'));
      }
      var type = String(src.type || '').trim();
      if (PUNISHMENT_TYPES.indexOf(type) === -1) {
        return Promise.reject(codedError('app/punishment-type', 'Выберите тип наказания.'));
      }
      var durationKey = String(src.duration || '').trim();
      var permanent = false;
      var durationMs = 0;
      if (type === 'warning') {
        durationKey = 'none';
      } else if (type === 'ban' && durationKey === 'forever') {
        permanent = true;
      } else if (PUNISHMENT_DURATIONS[type] && PUNISHMENT_DURATIONS[type][durationKey]) {
        durationMs = PUNISHMENT_DURATIONS[type][durationKey];
      } else {
        return Promise.reject(codedError('app/punishment-duration', 'Выберите срок наказания.'));
      }
      var reportId = String(src.reportId || '').trim();
      if (!reportId || !/^[A-Za-z0-9_-]{1,128}$/.test(reportId)) {
        return Promise.reject(codedError('app/punishment-report', 'Наказание выдаётся только по жалобе. Откройте жалобу заново.'));
      }
      var comment = String(src.comment == null ? '' : src.comment).replace(/\s+/g, ' ').trim().slice(0, PUNISHMENT_COMMENT_MAX);
      return Promise.all([
        m.db.getDoc(m.db.doc(db, 'users', targetUid)),
        m.db.getDoc(m.db.doc(db, 'reports', reportId))
      ]).then(function (snaps) {
        if (!snaps[0].exists()) throw codedError('app/punishment-target', 'Пользователь не найден.');
        var report = snaps[1].exists() ? (snaps[1].data() || {}) : null;
        if (!report) throw codedError('app/punishment-report', 'Жалоба не найдена — возможно, она уже удалена.');
        if (String(report.authorUid || '') !== targetUid) {
          throw codedError('app/punishment-report', 'Наказание можно выдать только автору сообщения из жалобы.');
        }
        if (report.status === 'dismissed') {
          throw codedError('app/punishment-report', 'Жалоба отклонена — наказание по ней выдать нельзя.');
        }
        var nowMs = Date.now();
        var expiresAt = (type === 'warning' || permanent) ? null : m.db.Timestamp.fromMillis(nowMs + durationMs);
        var payload = {
          targetUid: targetUid,
          type: type,
          comment: comment,
          reportId: reportId,
          issuedBy: adminUid,
          issuedAt: m.db.serverTimestamp(),
          expiresAt: expiresAt,
          permanent: permanent
        };
        return m.db.setDoc(m.db.doc(db, 'punishments', targetUid), payload).then(function () {
          return normalizePunishment(targetUid, {
            targetUid: targetUid,
            type: type,
            comment: comment,
            reportId: reportId,
            issuedBy: adminUid,
            issuedAt: new Date(nowMs),
            expiresAt: expiresAt,
            permanent: permanent
          });
        });
      });
    });
  }

  function revokePunishment(targetUid) {
    return requireSdk().then(function (m) {
      var adminUid = requireUid();
      if (!isAdmin(adminUid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var id = String(targetUid || '').trim();
      if (!id) return Promise.resolve();
      return m.db.deleteDoc(m.db.doc(db, 'punishments', id)).catch(function (error) {
        if (error && error.code === 'not-found') return null;
        throw error;
      });
    });
  }

  /* ===== Шифрование: служебные функции ===== */

  function cleanPublicKey(value) {
    if (!Crypto) return null;
    return Crypto.cleanPublicJwk(value);
  }

  function publicJwkEqual(a, b) {
    var left = cleanPublicKey(a);
    var right = cleanPublicKey(b);
    return !!(left && right && left.x === right.x && left.y === right.y);
  }

  function cryptoId(uid) {
    return 'cloud:' + uid;
  }

  function getCryptoState() {
    return {
      supported: cryptoState.supported,
      status: cryptoState.status,
      uid: cryptoState.uid,
      hasLocalKey: !!cryptoState.hasLocalKey,
      hasBackup: !!cryptoState.hasBackup,
      error: cryptoState.error || ''
    };
  }

  function emitCrypto() {
    var snapshot = getCryptoState();
    cryptoListeners.slice().forEach(function (callback) {
      try { callback(snapshot); } catch (error) { console.error(error); }
    });
  }

  function setCryptoState(patch) {
    cryptoState = Object.assign({}, cryptoState, patch || {});
    emitCrypto();
  }

  function onCryptoChange(callback) {
    if (typeof callback === 'function') cryptoListeners.push(callback);
    return function () {
      var index = cryptoListeners.indexOf(callback);
      if (index !== -1) cryptoListeners.splice(index, 1);
    };
  }

  function resetCryptoSession() {
    cryptoIdentity = null;
    savedAesKey = null;
    chatKeys = {};
    chatKeyPromises = {};
    publicKeys = {};
    pendingPassword = null;
    encryptionUpgrading = {};
    upgradeAttempted = {};
    backfillRunning = {};
    lastRawChats = [];
    if (Crypto && typeof Crypto.localClearMemory === 'function') {
      try { Crypto.localClearMemory(); } catch (error) {}
    }
    cryptoState = {
      supported: !!(Crypto && Crypto.supported),
      status: (Crypto && Crypto.supported) ? 'idle' : 'legacy',
      uid: '',
      hasLocalKey: false,
      hasBackup: false,
      error: ''
    };
    emitCrypto();
  }

  function backupDocData(publicJwk, passwordBlock) {
    var data = {
      version: 1,
      publicKey: publicJwk,
      updatedAt: sdk.db.serverTimestamp()
    };
    if (passwordBlock) data.password = passwordBlock;
    return data;
  }

  function readBackupDoc(uid) {
    return requireLoadedSdk().then(function (m) {
      return m.db.getDoc(m.db.doc(db, 'users', uid, 'private', 'encryption')).then(function (snap) {
        return snap.exists() ? (snap.data() || {}) : null;
      });
    }).catch(function () { return null; });
  }

  function writeBackupDoc(m, uid, data) {
    return m.db.setDoc(m.db.doc(db, 'users', uid, 'private', 'encryption'), data);
  }

  function publishPublicKey(m, uid, jwk) {
    var clean = cleanPublicKey(jwk);
    if (!clean) return Promise.resolve(false);
    publicKeys[uid] = clean;
    if (currentProfile && currentProfile.uid === uid) {
      currentProfile = Object.assign({}, currentProfile, { publicKey: clean });
    }
    return m.db.updateDoc(m.db.doc(db, 'users', uid), { publicKey: clean }).then(function () {
      return true;
    }).catch(function () { return false; });
  }

  function cryptoVaultData() {
    if (!cryptoIdentity) return Promise.reject(codedError('app/crypto-locked', 'Сейчас это действие недоступно. Попробуйте позже.'));
    return Crypto.exportPrivateJwk(cryptoIdentity.privateKey).then(function (privateJwk) {
      return {
        v: 1,
        privateJwk: privateJwk,
        publicJwk: cryptoIdentity.publicJwk,
        savedKey: cryptoIdentity.savedKey
      };
    });
  }

  function importSavedAesKey(savedKeyB64) {
    var bytes = Crypto.b64ToBytes(savedKeyB64);
    if (bytes.length !== 32) return Promise.reject(codedError('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве.'));
    return Crypto.importRawAes(bytes, false);
  }

  function saveLocalIdentity(uid, privateKey, publicJwk, savedKeyB64) {
    return Crypto.localPut({
      id: cryptoId(uid),
      privateKey: privateKey,
      publicJwk: publicJwk,
      savedKey: savedKeyB64,
      createdAt: Date.now()
    });
  }

  // Устанавливает ключи из расшифрованной резервной копии (или только что созданной).
  function activateVault(uid, vault, saveLocal) {
    var publicJwk = cleanPublicKey(vault && vault.publicJwk) || (vault && vault.privateJwk ? cleanPublicKey(vault.privateJwk) : null);
    if (!publicJwk || !vault || !vault.privateJwk || !vault.savedKey) {
      return Promise.reject(codedError('crypto/backup-invalid', 'Не удалось подготовить данные на этом устройстве.'));
    }
    var privateKey;
    return Crypto.importPrivateKey(vault.privateJwk).then(function (key) {
      privateKey = key;
      return importSavedAesKey(vault.savedKey);
    }).then(function (aesKey) {
      cryptoIdentity = { privateKey: privateKey, publicJwk: publicJwk, savedKey: vault.savedKey };
      savedAesKey = aesKey;
      if (saveLocal) {
        return saveLocalIdentity(uid, privateKey, publicJwk, vault.savedKey).then(function () { return true; });
      }
      return true;
    });
  }

  function finishCryptoReady(uid, backup) {
    setCryptoState({
      status: 'ready',
      uid: uid,
      hasLocalKey: true,
      hasBackup: !!backup,
      error: ''
    });
  }

  function setCryptoLocked(uid, backup, reason) {
    cryptoIdentity = null;
    savedAesKey = null;
    chatKeys = {};
    chatKeyPromises = {};
    setCryptoState({
      status: 'locked',
      uid: uid,
      hasLocalKey: false,
      hasBackup: !!backup,
      error: reason || ''
    });
  }

  // Новый аккаунт (или первый вход без ключей): создаём ключевую пару и
  // сразу сохраняем зашифрованную копию паролем аккаунта — без кодов
  // восстановления и без участия пользователя.
  function createFreshCloudIdentity(user, accountPassword) {
    var uid = user.uid;
    var vault;
    var publicJwk;
    var savedKeyB64;
    var passwordBlock = null;
    return Crypto.generateIdentity().then(function (identity) {
      publicJwk = identity.publicJwk;
      savedKeyB64 = Crypto.bytesToB64(Crypto.generateRawKey());
      vault = {
        v: 1,
        privateJwk: identity.privateJwk,
        publicJwk: identity.publicJwk,
        savedKey: savedKeyB64
      };
      if (!accountPassword) return null;
      return Crypto.backupEncrypt(vault, accountPassword).then(function (passBlock) {
        passwordBlock = passBlock;
        return null;
      });
    }).then(function () {
      return requireLoadedSdk();
    }).then(function (m) {
      var data = backupDocData(publicJwk, passwordBlock);
      return writeBackupDoc(m, uid, data).then(function () {
        return publishPublicKey(m, uid, publicJwk);
      }).then(function () {
        return activateVault(uid, vault, true);
      }).then(function () {
        finishCryptoReady(uid, data);
        return getCryptoState();
      });
    });
  }

  function backupBelongsTo(backup, publicJwk) {
    return !!(backup && publicJwkEqual(backup.publicKey, publicJwk));
  }

  // Локальный ключ совпадает с серверным (или серверный ещё не опубликован).
  // Синхронизируем резервную копию: шифруем её паролем аккаунта и
  // перешифровываем после смены пароля — всё автоматически.
  function activateLocalAndSync(user, local, backup, accountPassword, needPublish) {
    var uid = user.uid;
    var publicJwk = cleanPublicKey(local.publicJwk);
    if (!publicJwk || !local.savedKey) return Promise.reject(codedError('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве.'));
    return Crypto.recordPrivateKey(local).then(function (privateKey) {
      return importSavedAesKey(local.savedKey).then(function (aesKey) {
        cryptoIdentity = { privateKey: privateKey, publicJwk: publicJwk, savedKey: local.savedKey };
        savedAesKey = aesKey;
      });
    }).then(function () {
      return requireLoadedSdk();
    }).then(function (m) {
      var published = (needPublish || !backup || !backupBelongsTo(backup, publicJwk))
        ? publishPublicKey(m, uid, publicJwk)
        : Promise.resolve(true);
      return published.then(function () {
        return syncBackupWithLocal(m, uid, backup, publicJwk, accountPassword);
      });
    });
  }

  function syncBackupWithLocal(m, uid, backup, publicJwk, accountPassword) {
    var usableBackup = backupBelongsTo(backup, publicJwk) ? backup : null;
    if (!accountPassword) {
      // Пароля под рукой нет (например, вход по ссылке): ключи уже
      // работают локально, а устаревший блок кода восстановления
      // убираем из резервной копии, если он там остался с прошлых версий.
      if (usableBackup && usableBackup.recovery) {
        var cleaned = backupDocData(publicJwk, usableBackup.password || null);
        return writeBackupDoc(m, uid, cleaned).catch(function () { return null; }).then(function () {
          finishCryptoReady(uid, cleaned);
          return getCryptoState();
        });
      }
      finishCryptoReady(uid, usableBackup || null);
      return Promise.resolve(getCryptoState());
    }

    return cryptoVaultData().then(function (vault) {
      var passwordOk = usableBackup && usableBackup.password
        ? Crypto.backupDecrypt(usableBackup.password, accountPassword).then(function () { return true; }, function () { return false; })
        : Promise.resolve(false);
      return passwordOk.then(function (ok) {
        var needPassword = !ok;
        var passwordPromise = needPassword
          ? Crypto.backupEncrypt(vault, accountPassword)
          : Promise.resolve(usableBackup.password);
        return passwordPromise.then(function (passBlock) {
          if (!needPassword && usableBackup && usableBackup.password && !usableBackup.recovery) {
            finishCryptoReady(uid, usableBackup);
            return getCryptoState();
          }
          var docData = backupDocData(publicJwk, passBlock);
          return writeBackupDoc(m, uid, docData).then(function () {
            finishCryptoReady(uid, docData);
            return getCryptoState();
          });
        });
      });
    });
  }

  function ensureCryptoIdentity(user, accountPassword) {
    if (!user) return Promise.resolve(getCryptoState());
    var uid = user.uid;
    if (!Crypto || !Crypto.supported) {
      cryptoState = {
        supported: false, status: 'legacy', uid: uid, hasLocalKey: false, hasBackup: false,
        error: ''
      };
      emitCrypto();
      return Promise.resolve(getCryptoState());
    }
    if (cryptoEnsurePromise && cryptoEnsureUid === uid) return cryptoEnsurePromise;
    cryptoEnsureUid = uid;
    cryptoIdentity = null;
    savedAesKey = null;
    chatKeys = {};
    chatKeyPromises = {};
    setCryptoState({
      status: 'loading', uid: uid, hasLocalKey: false, hasBackup: false, error: ''
    });
    var pwd = typeof accountPassword === 'string' ? accountPassword : '';

    cryptoEnsurePromise = Promise.all([
      Crypto.localGet(cryptoId(uid)),
      readBackupDoc(uid)
    ]).then(function (results) {
      var local = results[0];
      var backup = results[1];
      var serverPub = cleanPublicKey(currentProfile && currentProfile.publicKey) || cleanPublicKey(backup && backup.publicKey);
      var localPub = local ? cleanPublicKey(local.publicJwk) : null;

      if (!local) {
        if (!serverPub) return createFreshCloudIdentity(user, pwd);
        if (pwd && backup && backup.password) {
          return Crypto.backupDecrypt(backup.password, pwd).then(function (vault) {
            return requireLoadedSdk().then(function (m) {
              return activateVault(uid, vault, true).then(function () {
                return publishPublicKey(m, uid, vault.publicJwk);
              }).then(function () {
                finishCryptoReady(uid, backup);
                return getCryptoState();
              });
            });
          }).catch(function () {
            setCryptoLocked(uid, backup, '');
            return getCryptoState();
          });
        }
        setCryptoLocked(uid, backup, '');
        return getCryptoState();
      }

      if (!serverPub || (localPub && publicJwkEqual(localPub, serverPub))) {
        return activateLocalAndSync(user, local, backup, pwd, !serverPub).catch(function (error) {
          setCryptoLocked(uid, backup, (error && error.code) || 'local-error');
          return getCryptoState();
        });
      }

      // Локальный ключ не совпадает с опубликованным: пробуем открыть
      // резервную копию паролем (например, после переустановки/сброса).
      if (pwd && backup && backup.password) {
        return Crypto.backupDecrypt(backup.password, pwd).then(function (vault) {
          return requireLoadedSdk().then(function (m) {
            return activateVault(uid, vault, true).then(function () {
              return publishPublicKey(m, uid, vault.publicJwk);
            }).then(function () {
              finishCryptoReady(uid, backup);
              return getCryptoState();
            });
          });
        }).catch(function () {
          setCryptoLocked(uid, backup, 'key-mismatch');
          return getCryptoState();
        });
      }
      setCryptoLocked(uid, backup, 'key-mismatch');
      return getCryptoState();
    }).catch(function (error) {
      setCryptoState({
        status: 'error',
        uid: uid,
        error: (error && error.code) || 'crypto/error'
      });
      return getCryptoState();
    }).then(function (state) {
      cryptoEnsurePromise = null;
      cryptoEnsureUid = '';
      rescheduleChatEncryption();
      return state;
    });
    return cryptoEnsurePromise;
  }

  /* ----- Публичные ключи и ключи чатов ----- */

  function getPublicKeyFor(uid) {
    if (!uid) return Promise.resolve(null);
    if (cryptoIdentity && currentUser && uid === currentUser.uid) {
      publicKeys[uid] = cryptoIdentity.publicJwk;
      return Promise.resolve(cryptoIdentity.publicJwk);
    }
    if (publicKeys[uid]) return Promise.resolve(publicKeys[uid]);
    return requireSdk().then(function (m) {
      return m.db.getDoc(m.db.doc(db, 'users', uid));
    }).then(function (snap) {
      if (!snap.exists()) return null;
      var jwk = cleanPublicKey((snap.data() || {}).publicKey);
      if (jwk) publicKeys[uid] = jwk;
      return jwk;
    }).catch(function () { return null; });
  }

  function fetchPublicKeys(uids) {
    var list = [];
    (uids || []).forEach(function (uid) {
      if (uid && list.indexOf(uid) === -1) list.push(uid);
    });
    var result = {};
    var tasks = list.map(function (uid) {
      return getPublicKeyFor(uid).then(function (jwk) { result[uid] = jwk || null; });
    });
    return Promise.all(tasks).then(function () { return result; });
  }

  function buildEnvelopes(m, epoch, members, senderPrivateKey, chatRawKey) {
    return fetchPublicKeys(members).then(function (keysMap) {
      var envelopes = [];
      var pending = [];
      var tasks = [];
      members.forEach(function (memberId) {
        var jwk = keysMap[memberId];
        if (!jwk) {
          pending.push(memberId);
          return;
        }
        tasks.push(Crypto.encryptChatKeyFor(chatRawKey, senderPrivateKey, jwk).then(function (wrapped) {
          envelopes.push({
            recipientId: memberId,
            data: {
              recipientId: memberId,
              senderId: currentUser.uid,
              epoch: epoch,
              alg: 'ECDH-P256+A256GCM',
              iv: wrapped.iv,
              ct: wrapped.ct,
              createdAt: m.db.serverTimestamp()
            }
          });
        }));
      });
      return Promise.all(tasks).then(function () {
        return { envelopes: envelopes, pending: pending };
      });
    });
  }

  function cacheChatKey(chatId, epoch, rawBytes) {
    var raw = Crypto.toUint8(rawBytes);
    if (raw.length !== 32) return Promise.reject(codedError('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве.'));
    var copy = new Uint8Array(raw.length);
    copy.set(raw);
    return Crypto.importRawAes(copy, false).then(function (key) {
      var record = {
        raw: copy,
        rawB64: Crypto.bytesToB64(copy),
        key: key,
        epoch: Number(epoch) || 1
      };
      chatKeys[chatId + ':' + record.epoch] = record;
      return record;
    });
  }

  function getChatKeyFor(chatId, epoch) {
    var ep = Number(epoch) || 1;
    if (!Crypto || !Crypto.supported) return Promise.reject(codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.'));
    if (cryptoState.status !== 'ready' || !cryptoIdentity) {
      return Promise.reject(codedError('app/crypto-locked', 'Сообщения этого чата сейчас недоступны на этом устройстве.'));
    }
    var cacheId = chatId + ':' + ep;
    if (chatKeys[cacheId]) return Promise.resolve(chatKeys[cacheId]);
    if (chatKeyPromises[cacheId]) return chatKeyPromises[cacheId];
    var uid = requireUid();
    var promise = requireSdk().then(function (m) {
      return m.db.getDoc(m.db.doc(db, 'chats', chatId, 'keys', ep + '_' + uid));
    }).then(function (snap) {
      if (!snap.exists()) {
        throw codedError('app/crypto-key-missing', 'Сообщения этого чата ещё загружаются. Попробуйте обновить страницу через несколько секунд.');
      }
      var env = snap.data() || {};
      if (env.recipientId !== uid || Number(env.epoch) !== ep || typeof env.iv !== 'string' || typeof env.ct !== 'string') {
        throw codedError('app/crypto-key-missing', 'Сообщения этого чата сейчас недоступны. Попробуйте обновить страницу.');
      }
      return getPublicKeyFor(env.senderId).then(function (senderPub) {
        if (!senderPub) {
          throw codedError('app/crypto-key-missing', 'Сообщения этого чата сейчас недоступны. Попробуйте обновить страницу.');
        }
        return Crypto.decryptChatKey({ iv: env.iv, ct: env.ct }, cryptoIdentity.privateKey, senderPub);
      });
    }).then(function (raw) {
      return cacheChatKey(chatId, ep, raw);
    }).catch(function (error) {
      delete chatKeyPromises[cacheId];
      if (error && error.code === 'app/crypto-key-missing') throw error;
      throw codedError('app/crypto-key-missing', 'Сообщения этого чата сейчас недоступны. Попробуйте обновить страницу.');
    });
    chatKeyPromises[cacheId] = promise;
    return promise;
  }

  function getChatKeyRawB64(chatId, epoch) {
    return getChatKeyFor(chatId, epoch).then(function (record) { return record.rawB64; });
  }

  // Включает шифрование в существующем (legacy) чате, если у всех участников
  // уже есть открытые ключи. Возвращает запись ключа или null.
  function tryEnableChatEncryption(chatId) {
    if (!Crypto || !Crypto.supported || cryptoState.status !== 'ready' || !cryptoIdentity) return Promise.resolve(null);
    if (encryptionUpgrading[chatId]) return encryptionUpgrading[chatId];
    var request = requireSdk().then(function (m) {
      var chatRef = m.db.doc(db, 'chats', chatId);
      return m.db.getDoc(chatRef).then(function (snap) {
        if (!snap.exists()) return null;
        var chat = snap.data() || {};
        if (chat.encrypted === true) return null;
        var members = Array.isArray(chat.members) ? chat.members.slice() : [];
        if (!currentUser || members.indexOf(currentUser.uid) === -1) return null;
        return fetchPublicKeys(members).then(function (keysMap) {
          var allHaveKeys = members.length > 0 && members.every(function (id) { return !!keysMap[id]; });
          if (!allHaveKeys) return null;
          var raw = Crypto.generateRawKey();
          var epoch = 1;
          return buildEnvelopes(m, epoch, members, cryptoIdentity.privateKey, raw).then(function (built) {
            if (built.pending.length) return null;
            var batch = m.db.writeBatch(db);
            batch.update(chatRef, {
              encrypted: true,
              keyEpoch: epoch,
              updatedAt: m.db.serverTimestamp()
            });
            built.envelopes.forEach(function (env) {
              batch.set(m.db.doc(db, 'chats', chatId, 'keys', epoch + '_' + env.recipientId), env.data);
            });
            return batch.commit().then(function () {
              return cacheChatKey(chatId, epoch, raw);
            }).catch(function () { return null; });
          });
        });
      });
    }).catch(function () { return null; }).then(function (record) {
      delete encryptionUpgrading[chatId];
      return record || null;
    });
    encryptionUpgrading[chatId] = request;
    return request;
  }

  function prepareChatForSending(chatId, chatData) {
    var uid = currentUser ? currentUser.uid : '';
    if (chatData && chatData.encrypted === true) {
      if (!Crypto || !Crypto.supported) {
        return Promise.reject(codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.'));
      }
      if (cryptoState.status !== 'ready' || !cryptoIdentity) {
        return Promise.reject(codedError('app/crypto-locked', 'Сообщения этого чата сейчас недоступны на этом устройстве.'));
      }
      return getChatKeyFor(chatId, Number(chatData.keyEpoch) || 1).then(function (keyInfo) {
        return { encrypted: true, keyInfo: keyInfo };
      });
    }
    if (!Crypto || !Crypto.supported || cryptoState.status !== 'ready' || !cryptoIdentity) {
      return Promise.resolve({ encrypted: false });
    }
    return tryEnableChatEncryption(chatId).then(function (keyInfo) {
      if (keyInfo) return { encrypted: true, keyInfo: keyInfo };
      return requireSdk().then(function (m) {
        return m.db.getDoc(m.db.doc(db, 'chats', chatId));
      }).then(function (snap) {
        var fresh = snap.exists() ? (snap.data() || {}) : {};
        if (fresh.encrypted === true) {
          return getChatKeyFor(chatId, Number(fresh.keyEpoch) || 1).then(function (info) {
            return { encrypted: true, keyInfo: info };
          });
        }
        return { encrypted: false };
      });
    });
  }

  // Ротация ключа при изменении состава группы/чата. Старые конверты
  // остаются в подколлекции (они не дают доступа к новым эпохам).
  function rotateChatMembers(m, rawChat, newMembers, patch) {
    var chatId = rawChat.id;
    var chatRef = m.db.doc(db, 'chats', chatId);
    if (rawChat.encrypted === true) {
      if (!Crypto || !Crypto.supported || cryptoState.status !== 'ready' || !cryptoIdentity) {
        return Promise.reject(codedError('app/crypto-locked', 'Сейчас это действие недоступно. Попробуйте позже.'));
      }
      var newEpoch = (Number(rawChat.keyEpoch) || 1) + 1;
      var raw = Crypto.generateRawKey();
      return buildEnvelopes(m, newEpoch, newMembers, cryptoIdentity.privateKey, raw).then(function (built) {
        var nextPatch = Object.assign({}, patch, {
          encrypted: true,
          keyEpoch: newEpoch,
          keyPending: built.pending.slice()
        });
        var batch = m.db.writeBatch(db);
        batch.update(chatRef, nextPatch);
        built.envelopes.forEach(function (env) {
          batch.set(m.db.doc(db, 'chats', chatId, 'keys', newEpoch + '_' + env.recipientId), env.data);
        });
        return batch.commit().then(function () {
          return cacheChatKey(chatId, newEpoch, raw).then(function () { return true; });
        });
      });
    }
    return m.db.updateDoc(chatRef, patch).then(function () { return false; });
  }

  function schedulePendingBackfill(rawChat) {
    if (!rawChat || !rawChat.id || rawChat.encrypted !== true || !Crypto || !Crypto.supported || cryptoState.status !== 'ready' || !cryptoIdentity) return;
    var pending = Array.isArray(rawChat.keyPending) ? rawChat.keyPending.slice() : [];
    if (!pending.length) return;
    var readyTargets = pending.filter(function (uid) { return !!publicKeys[uid]; });
    if (!readyTargets.length) return;
    var chatId = rawChat.id;
    if (backfillRunning[chatId]) return;
    backfillRunning[chatId] = true;
    var epoch = Number(rawChat.keyEpoch) || 1;
    requireSdk().then(function (m) {
      return getChatKeyFor(chatId, epoch).then(function (keyInfo) {
        return buildEnvelopes(m, epoch, readyTargets, cryptoIdentity.privateKey, keyInfo.raw).then(function (built) {
          if (!built.envelopes.length) return null;
          var batch = m.db.writeBatch(db);
          var foundIds = {};
          built.envelopes.forEach(function (env) {
            foundIds[env.recipientId] = true;
            batch.set(m.db.doc(db, 'chats', chatId, 'keys', epoch + '_' + env.recipientId), env.data);
          });
          batch.update(m.db.doc(db, 'chats', chatId), {
            keyPending: m.db.arrayRemove.apply(null, Object.keys(foundIds)),
            updatedAt: m.db.serverTimestamp()
          });
          return batch.commit().catch(function () { return null; });
        });
      });
    }).catch(function () { return null; }).then(function () {
      delete backfillRunning[chatId];
    });
  }

  function scheduleChatUpgrades(rawChats) {
    lastRawChats = rawChats || [];
    if (!Crypto || !Crypto.supported || cryptoState.status !== 'ready' || !cryptoIdentity) return;
    lastRawChats.forEach(function (chat) {
      if (!chat || !chat.id) return;
      if (chat.encrypted === true) {
        schedulePendingBackfill(chat);
        return;
      }
      var members = Array.isArray(chat.members) ? chat.members : [];
      if (!members.length) return;
      var allKeys = members.every(function (uid) { return !!publicKeys[uid]; });
      if (!allKeys) return;
      var sig = chat.id + '|' + members.slice().sort().join(',');
      if (encryptionUpgrading[chat.id] || upgradeAttempted[sig]) return;
      upgradeAttempted[sig] = true;
      encryptionUpgrading[chat.id] = tryEnableChatEncryption(chat.id);
    });
  }

  function rescheduleChatEncryption() {
    if (cryptoState.status === 'ready' && lastRawChats.length) scheduleChatUpgrades(lastRawChats);
  }

  /* ----- Расшифровка снимков для интерфейса ----- */

  function decoratePlainAttachment(attachment, chatId, epoch, saved) {
    if (!attachment || typeof attachment !== 'object') return attachment || null;
    var out = Object.assign({}, attachment);
    if (out.kind === 'sticker') return out;
    if (out.storage === 'firestore' && out.uploadId) {
      if (typeof out.iv === 'string' && out.iv) {
        out._encrypted = true;
        if (saved) {
          // Ключ чата уже лежит внутри зашифрованного payload «Избранного».
        } else {
          out._chatId = out._chatId || chatId;
          out._keyEpoch = Number(out._keyEpoch) || Number(epoch) || 1;
        }
      }
    }
    return out;
  }

  function lockedLastMessage(lastMessage) {
    if (!lastMessage) return null;
    var out = Object.assign({}, lastMessage, {
      text: 'Сообщение недоступно',
      type: lastMessage.type && lastMessage.type !== 'text' ? lastMessage.type : 'text',
      mentions: [],
      locked: true
    });
    delete out.enc;
    delete out.encrypted;
    delete out.keyEpoch;
    return out;
  }

  function lockedPinned(pinned) {
    if (!pinned) return null;
    var out = Object.assign({}, pinned, { text: 'Сообщение недоступно', locked: true });
    delete out.enc;
    delete out.encrypted;
    delete out.keyEpoch;
    return out;
  }

  function decryptChatRow(rawChat) {
    var chat = normalizeChat(rawChat);
    if (!chat) return Promise.resolve(chat);
    var tasks = [];
    var lastLocked = false;
    var pinnedLocked = false;
    if (chat.lastMessage && chat.lastMessage.enc) {
      var lastEpoch = Number(chat.lastMessage.keyEpoch) || Number(chat.keyEpoch) || 1;
      tasks.push(getChatKeyFor(chat.id, lastEpoch).then(function (keyInfo) {
        return Crypto.decryptJson(keyInfo.key, chat.lastMessage.enc);
      }).then(function (payload) {
        var next = Object.assign({}, chat.lastMessage, {
          text: String((payload && payload.text) || ''),
          type: (payload && payload.type) || 'text',
          mentions: payload && Array.isArray(payload.mentions) ? payload.mentions : []
        });
        delete next.enc;
        delete next.encrypted;
        delete next.keyEpoch;
        delete next.locked;
        chat.lastMessage = next;
      }).catch(function () {
        lastLocked = true;
        chat.lastMessage = lockedLastMessage(chat.lastMessage);
      }));
    }
    if (chat.pinned && chat.pinned.enc) {
      var pinEpoch = Number(chat.pinned.keyEpoch) || Number(chat.keyEpoch) || 1;
      tasks.push(getChatKeyFor(chat.id, pinEpoch).then(function (keyInfo) {
        return Crypto.decryptJson(keyInfo.key, chat.pinned.enc);
      }).then(function (payload) {
        var next = Object.assign({}, chat.pinned, { text: String((payload && payload.text) || 'Сообщение') });
        delete next.enc;
        delete next.encrypted;
        delete next.keyEpoch;
        delete next.locked;
        chat.pinned = next;
      }).catch(function () {
        pinnedLocked = true;
        chat.pinned = lockedPinned(chat.pinned);
      }));
    }
    return Promise.all(tasks).then(function () {
      chat.decryptLocked = lastLocked || pinnedLocked;
      return chat;
    });
  }

  function lockedMessageRow(raw) {
    var out = Object.assign({}, raw, {
      text: '',
      attachment: null,
      replyTo: null,
      mentions: [],
      reactions: raw.reactions && typeof raw.reactions === 'object' ? raw.reactions : {},
      locked: true
    });
    delete out.enc;
    delete out.poll;
    return out;
  }

  function mergeDecryptedPoll(payloadPoll, docPoll) {
    if (!payloadPoll || typeof payloadPoll !== 'object') return null;
    var options = Array.isArray(payloadPoll.options) ? payloadPoll.options.map(function (opt, index) {
      return { id: index, text: String((opt && opt.text) || '') };
    }) : [];
    var votes = docPoll && docPoll.votes && typeof docPoll.votes === 'object' ? docPoll.votes : {};
    return {
      question: String(payloadPoll.question || ''),
      options: options,
      multiple: !!payloadPoll.multiple,
      votes: votes
    };
  }

  function decryptMessageRow(chatId, raw) {
    if (!raw || !raw.enc) return Promise.resolve(Object.assign({}, raw));
    var epoch = Number(raw.keyEpoch) || 1;
    return getChatKeyFor(chatId, epoch).then(function (keyInfo) {
      return Crypto.decryptJson(keyInfo.key, raw.enc);
    }).then(function (payload) {
      var data = payload && typeof payload === 'object' ? payload : {};
      var out = Object.assign({}, raw);
      out.text = typeof data.text === 'string' ? data.text : '';
      out.attachment = decoratePlainAttachment(data.attachment || null, chatId, epoch, false);
      out.replyTo = data.replyTo && typeof data.replyTo === 'object' ? data.replyTo : null;
      out.mentions = Array.isArray(data.mentions) ? data.mentions.slice(0, 50) : [];
      out.reactions = raw.reactions && typeof raw.reactions === 'object' ? raw.reactions : {};
      if (data.poll) out.poll = mergeDecryptedPoll(data.poll, raw.poll);
      else if (raw.poll) out.poll = raw.poll;
      else delete out.poll;
      out.encrypted = true;
      delete out.enc;
      delete out.locked;
      return out;
    }).catch(function () {
      return lockedMessageRow(raw);
    });
  }

  function systemLastMessage(lastMessage, text) {
    var out = Object.assign({}, lastMessage || {}, {
      text: text || 'Сообщение удалено',
      type: 'text',
      mentions: []
    });
    delete out.enc;
    delete out.encrypted;
    delete out.keyEpoch;
    delete out.locked;
    return out;
  }

  function savedAttachmentStub(plain, force) {
    if (!plain) return null;
    if (plain.kind === 'sticker') return plain;
    if (plain.storage !== 'firestore' || !plain.uploadId) return plain;
    if (!plain.iv && !force) return plain;
    return {
      storage: 'firestore',
      uploadId: plain.uploadId,
      name: 'Файл',
      size: Number(plain._encSize) || Math.min(MAX_FILE_SIZE, (Number(plain.size) || 0) + 16),
      contentType: 'application/octet-stream',
      kind: 'file',
      chunks: Number(plain.chunks) || 0
    };
  }

  function messageAttachmentStub(plain) {
    if (!plain) return null;
    if (plain.kind === 'sticker') return null;
    return {
      storage: 'firestore',
      uploadId: plain.uploadId,
      name: 'Файл',
      size: Number(plain._encSize) || Math.min(MAX_FILE_SIZE, (Number(plain.size) || 0) + 16),
      contentType: 'application/octet-stream',
      kind: 'file',
      chunks: Number(plain.chunks) || 0
    };
  }

  function lockedSavedRow(raw) {
    var out = Object.assign({}, raw, {
      text: '',
      authorName: raw.authorName || 'Участник',
      chatTitle: '',
      attachment: null,
      locked: true
    });
    delete out.enc;
    return out;
  }

  function decryptSavedRow(raw) {
    if (!raw || !raw.enc) return Promise.resolve(Object.assign({}, raw));
    if (!savedAesKey) return Promise.resolve(lockedSavedRow(raw));
    return Crypto.decryptJson(savedAesKey, raw.enc).then(function (payload) {
      var data = payload && typeof payload === 'object' ? payload : {};
      var attachment = decoratePlainAttachment(data.attachment || null, '', 1, true);
      var out = Object.assign({}, raw, {
        text: typeof data.text === 'string' ? data.text : '',
        authorName: String(data.authorName || raw.authorName || 'Участник'),
        chatTitle: String(data.chatTitle || ''),
        attachment: attachment,
        encrypted: true
      });
      delete out.enc;
      delete out.locked;
      return out;
    }).catch(function () {
      return lockedSavedRow(raw);
    });
  }

  /* ===== Chats ===== */

  function watchChats(uid, onData, onError) {
    return requireSdk().then(function (m) {
      var chatsRef = m.db.collection(db, 'chats');
      var q = m.db.query(chatsRef, m.db.where('members', 'array-contains', uid));
      var seq = 0;
      return m.db.onSnapshot(q, function (snap) {
        var mySeq = ++seq;
        var rawChats = snap.docs.map(function (docSnap) { return normalizeChat(mapDoc(docSnap)); });
        lastRawChats = rawChats;
        Promise.all(rawChats.map(function (chat) {
          return decryptChatRow(chat).catch(function () {
            var fallback = normalizeChat(Object.assign({}, chat));
            if (fallback.lastMessage && fallback.lastMessage.enc) fallback.lastMessage = lockedLastMessage(fallback.lastMessage);
            if (fallback.pinned && fallback.pinned.enc) fallback.pinned = lockedPinned(fallback.pinned);
            fallback.decryptLocked = true;
            return fallback;
          });
        })).then(function (chats) {
          if (mySeq !== seq) return;
          emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
          try { onData(chats, snap.metadata); } catch (error) { console.error(error); }
          scheduleChatUpgrades(rawChats);
        }).catch(function (error) {
          console.error(error);
        });
      }, function (error) {
        emitStatus({ error: error });
        if (onError) onError(error);
      });
    });
  }

  function watchMessages(chatId, onData, onError) {
    return requireSdk().then(function (m) {
      var messagesRef = m.db.collection(db, 'chats', chatId, 'messages');
      var q = m.db.query(messagesRef, m.db.orderBy('createdAt', 'desc'), m.db.limit(300));
      var seq = 0;
      return m.db.onSnapshot(q, function (snap) {
        var mySeq = ++seq;
        var rawMessages = snap.docs.map(mapDoc).reverse();
        Promise.all(rawMessages.map(function (message) {
          return decryptMessageRow(chatId, message).catch(function () { return lockedMessageRow(message); });
        })).then(function (messages) {
          if (mySeq !== seq) return;
          emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
          try { onData(messages, snap.metadata); } catch (error) { console.error(error); }
        }).catch(function (error) {
          console.error(error);
        });
      }, function (error) {
        emitStatus({ error: error });
        if (onError) onError(error);
      });
    });
  }

  // Поля групповых настроек появились позже первых чатов, поэтому для старых
  // документов подставляем безопасные значения по умолчанию.
  function normalizeChat(chat) {
    if (!chat) return chat;
    if (typeof chat.description !== 'string') chat.description = '';
    if (typeof chat.photoURL !== 'string') chat.photoURL = '';
    if (!Array.isArray(chat.admins)) chat.admins = [];
    if (typeof chat.pinned === 'undefined') chat.pinned = null;
    if (typeof chat.encrypted !== 'boolean') chat.encrypted = false;
    if (typeof chat.keyEpoch !== 'number') chat.keyEpoch = chat.encrypted ? 1 : 0;
    if (!Array.isArray(chat.keyPending)) chat.keyPending = [];
    return chat;
  }

  function getChat(chatId) {
    return requireSdk().then(function (m) {
      return m.db.getDoc(m.db.doc(db, 'chats', chatId)).then(function (snap) {
        if (!snap.exists()) return null;
        return decryptChatRow(normalizeChat(mapDoc(snap)));
      });
    });
  }

  function createDirectChat(otherUid) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var members = [uid, otherUid].sort();
      var chatId = 'dm_' + members.join('_');
      var chatRef = m.db.doc(db, 'chats', chatId);

      return assertNotRestricted(m, uid, true).then(function () {
        return m.db.runTransaction(db, function (transaction) {
          return transaction.get(chatRef).then(function (snap) {
            if (snap.exists()) return chatId;
            var reads = {};
            reads[uid] = m.db.serverTimestamp();
            transaction.set(chatRef, {
              type: 'direct',
              title: '',
              description: '',
              photoURL: '',
              members: members,
              admins: [],
              createdBy: uid,
              createdAt: m.db.serverTimestamp(),
              updatedAt: m.db.serverTimestamp(),
              lastMessageAt: null,
              lastMessage: null,
              pinned: null,
              reads: reads,
              typing: {},
              unread: {}
            });
            return chatId;
          });
        });
      }).then(function () {
        return tryEnableChatEncryption(chatId).catch(function () { return null; });
      }).then(function () {
        return chatId;
      });
    });
  }

  function createGroupChat(title, memberUids, options) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var cleanTitle = String(title || '').trim().slice(0, 60);
      if (!cleanTitle) throw new Error('Введите название группы');
      var cleanDescription = String((options && options.description) || '').trim().slice(0, 300);
      var members = [uid];
      (memberUids || []).forEach(function (id) {
        if (id && members.indexOf(id) === -1) members.push(id);
      });
      if (members.length < 2) throw new Error('Выберите хотя бы одного участника');
      if (members.length > 50) throw new Error('В группе может быть не больше 50 участников');

      var chatsRef = m.db.collection(db, 'chats');
      var chatRef = m.db.doc(chatsRef);
      var reads = {};
      reads[uid] = m.db.serverTimestamp();

      return assertNotRestricted(m, uid, true).then(function () {
        return m.db.setDoc(chatRef, {
          type: 'group',
          title: cleanTitle,
          description: cleanDescription,
          photoURL: '',
          members: members,
          admins: [],
          createdBy: uid,
          createdAt: m.db.serverTimestamp(),
          updatedAt: m.db.serverTimestamp(),
          lastMessageAt: null,
          lastMessage: null,
          pinned: null,
          reads: reads,
          typing: {},
          unread: {}
        });
      }).then(function () {
        return tryEnableChatEncryption(chatRef.id).catch(function () { return null; });
      }).then(function () {
        return chatRef.id;
      });
    });
  }

  /* ===== Messages ===== */

  function isImageType(type) {
    return /^image\/(jpeg|jpg|png|webp|gif|avif|bmp)$/i.test(String(type || ''));
  }

  function isVoiceType(type) {
    return /^audio\/(webm|ogg|mp4|mpeg|aac|wav|x-m4a|opus)(;|$)/i.test(String(type || ''));
  }

  function isVideoType(type) {
    return /^video\/(webm|mp4|ogg|quicktime)(;|$)/i.test(String(type || ''));
  }

  function isStickerUrl(url) {
    return typeof url === 'string' &&
      /^(data:image\/(png|jpe?g|webp|gif|svg\+xml)[;,]|https?:\/\/|stickers\/[a-z0-9_.-]+$)/i.test(url);
  }

  // Видео-стикер (оживлённый стикер): в коллекции и в сообщении хранится
  // только постер (url) и ссылка на файл в stickerFiles/{fileId} с частями.
  function animatedStickerMeta(sticker) {
    if (!sticker || sticker.animated !== true) return null;
    var fileId = String(sticker.fileId || '');
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(fileId)) return null;
    var contentType = String(sticker.contentType || '');
    if (contentType !== 'video/webm' && contentType !== 'video/mp4') return null;
    var fileSize = Number(sticker.fileSize);
    var fileChunks = Number(sticker.fileChunks);
    if (!isFinite(fileSize) || Math.floor(fileSize) !== fileSize || fileSize < 1 || fileSize > STICKER_VIDEO_MAX_BYTES) return null;
    if (!isFinite(fileChunks) || Math.floor(fileChunks) !== fileChunks || fileChunks < 1 || fileChunks > STICKER_VIDEO_MAX_CHUNKS) return null;
    return { fileId: fileId, contentType: contentType, fileSize: fileSize, fileChunks: fileChunks };
  }

  function adminUids() {
    var list = window.ILYUSTOGRAM_ADMIN_UIDS;
    return Array.isArray(list) ? list.map(function (item) { return String(item || '').trim(); }).filter(Boolean) : [];
  }

  function isAdmin(uid) {
    var id = uid || (currentUser && currentUser.uid) || '';
    return !!id && adminUids().indexOf(id) !== -1;
  }

  function fileToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(reader.error || new Error('Не удалось прочитать файл')); };
      reader.readAsDataURL(blob);
    });
  }

  function codedError(code, message) {
    var error = new Error(message || code);
    error.code = code;
    return error;
  }

  function clearAttachmentUrls() {
    Object.keys(attachmentUrls).forEach(function (id) {
      try { URL.revokeObjectURL(attachmentUrls[id]); } catch (error) {}
    });
    attachmentUrls = {};
    attachmentPromises = {};
  }

  function cleanupUpload(m, uploadId, chunks) {
    var chain = Promise.resolve();
    for (var i = 0; i < chunks; i += 1) {
      (function (index) {
        chain = chain.then(function () {
          return m.db.deleteDoc(m.db.doc(db, 'uploads', uploadId, 'chunks', String(index))).catch(function () {});
        });
      })(i);
    }
    return chain.then(function () {
      return m.db.deleteDoc(m.db.doc(db, 'uploads', uploadId)).catch(function () {});
    });
  }

  // Вложения сообщения: основное поле attachment и (для совместимости)
  // возможный список attachments. Стикеры и stickerFiles не трогаем —
  // файлы видео-стикеров общие для всех сообщений и коллекций.
  function collectMessageAttachments(message) {
    var list = [];
    function add(item) {
      if (item && typeof item === 'object' && !Array.isArray(item)) list.push(item);
    }
    if (!message || typeof message !== 'object') return list;
    add(message.attachment);
    if (Array.isArray(message.attachments)) {
      message.attachments.forEach(function (item) {
        if (Array.isArray(item)) item.forEach(add);
        else add(item);
      });
    }
    add(message.attachment2);
    return list;
  }

  function cleanupMessageAttachments(m, message) {
    var tasks = [];
    var seen = {};
    collectMessageAttachments(message).forEach(function (attachment) {
      if (!attachment || attachment.kind === 'sticker') return;
      if (attachment.storage !== 'firestore' || !attachment.uploadId) return;
      var uploadId = String(attachment.uploadId);
      var chunks = Number(attachment.chunks) || 0;
      var key = uploadId + ':' + chunks;
      if (seen[key]) return;
      seen[key] = true;
      tasks.push(cleanupUpload(m, uploadId, chunks));
    });
    return Promise.all(tasks);
  }

  function stickerVideoBaseType(blob) {
    var raw = String((blob && blob.type) || '').toLowerCase();
    if (/^video\/webm(;|$)/.test(raw)) return 'video/webm';
    if (/^video\/mp4(;|$)/.test(raw)) return 'video/mp4';
    return '';
  }

  // Удаляет файл видео-стикера: сначала части, потом описание.
  // Ошибки глушим — очистка не должна ломать основное действие.
  function cleanupStickerFile(m, fileId, chunks) {
    var chain = Promise.resolve();
    for (var i = 0; i < chunks; i += 1) {
      (function (index) {
        chain = chain.then(function () {
          return m.db.deleteDoc(m.db.doc(db, 'stickerFiles', fileId, 'chunks', String(index))).catch(function () {});
        });
      })(i);
    }
    return chain.then(function () {
      return m.db.deleteDoc(m.db.doc(db, 'stickerFiles', fileId)).catch(function () {});
    });
  }

  // Загружает видео-стикер в stickerFiles/{fileId} + chunks/{n}.
  // Возвращает метаданные для коллекции и сообщений.
  function uploadStickerFile(m, blob, onProgress) {
    var uid = requireUid();
    var contentType = stickerVideoBaseType(blob);
    var size = Number(blob && blob.size) || 0;
    if (!contentType) return Promise.reject(codedError('app/sticker-video-type', 'Неподходящий формат видео'));
    if (size < 1) return Promise.reject(codedError('app/sticker-video-invalid', 'Не удалось сохранить видео-стикер'));
    if (size > STICKER_VIDEO_MAX_BYTES) return Promise.reject(codedError('app/sticker-video-large', 'Видео-стикер получился слишком большим'));
    var chunks = Math.ceil(size / CHUNK_SIZE);
    if (chunks > STICKER_VIDEO_MAX_CHUNKS) return Promise.reject(codedError('app/sticker-video-large', 'Видео-стикер получился слишком большим'));
    var fileRef = m.db.doc(m.db.collection(db, 'stickerFiles'));
    var fileId = fileRef.id;
    var parentCreated = false;

    function report(percent) {
      if (!onProgress) return;
      try { onProgress(percent); } catch (error) { console.error(error); }
    }

    report(1);
    return m.db.setDoc(fileRef, {
      ownerId: uid,
      contentType: contentType,
      size: size,
      chunks: chunks,
      chunkSize: CHUNK_SIZE,
      createdAt: m.db.serverTimestamp()
    }).then(function () {
      parentCreated = true;
      var chain = Promise.resolve();
      for (var i = 0; i < chunks; i += 1) {
        (function (index) {
          chain = chain.then(function () {
            var start = index * CHUNK_SIZE;
            var end = Math.min(size, start + CHUNK_SIZE);
            return fileToDataUrl(blob.slice(start, end)).then(function (dataUrl) {
              var comma = dataUrl.indexOf(',');
              var base64 = comma !== -1 ? dataUrl.slice(comma + 1) : '';
              return m.db.setDoc(m.db.doc(db, 'stickerFiles', fileId, 'chunks', String(index)), {
                index: index,
                data: base64
              });
            }).then(function () {
              report(Math.min(99, Math.round(((index + 1) / chunks) * 100)));
            });
          });
        })(i);
      }
      return chain;
    }).then(function () {
      report(100);
      // Свой только что загруженный стикер показываем сразу из локальной
      // blob-ссылки — не тратим лишние чтения Firestore.
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          var key = stickerCacheKey(fileId);
          if (!attachmentUrls[key]) attachmentUrls[key] = URL.createObjectURL(blob);
        } catch (error) {}
      }
      return { fileId: fileId, contentType: contentType, fileSize: size, fileChunks: chunks };
    }).catch(function (error) {
      if (!parentCreated) throw error;
      return cleanupStickerFile(m, fileId, chunks).then(function () { throw error; });
    });
  }

  function readFileArrayBuffer(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(reader.error || new Error('Не удалось прочитать файл')); };
      reader.readAsArrayBuffer(blob);
    });
  }

  function uploadToFirestore(m, uploadId, chatId, file, onProgress, kindOverride, duration, cryptoOptions) {
    var uid = requireUid();
    var size = Number(file.size) || 0;
    var contentType = String(file.type || 'application/octet-stream').slice(0, 120);
    var forcedKind = kindOverride === 'voice' || kindOverride === 'video' ? kindOverride : '';
    var kind = forcedKind || (isImageType(file.type) ? 'image' : 'file');
    var fallbackName = kind === 'voice' ? 'Голосовое сообщение' : (kind === 'video' ? 'Видеосообщение' : 'Файл');
    var name = String(file.name || fallbackName).trim().slice(0, 180) || fallbackName;
    var durationValue = Math.max(0, Math.round((Number(duration) || 0) * 10) / 10);
    var uploadRef = m.db.doc(db, 'uploads', uploadId);
    var parentCreated = false;
    var createdChunks = 0;
    var encKey = cryptoOptions && cryptoOptions.key ? cryptoOptions.key : null;
    var encEpoch = cryptoOptions ? (Number(cryptoOptions.epoch) || 1) : 0;
    var encrypted = !!encKey;
    var chunks = 0;
    var storedSize = size;

    function report(percent) {
      if (!onProgress) return;
      try { onProgress(percent); } catch (error) { console.error(error); }
    }

    if (!encrypted && (size > MAX_FILE_SIZE || Math.ceil(size / CHUNK_SIZE) > MAX_CHUNKS)) {
      return Promise.reject(codedError('app/file-too-large', 'Файл больше 20 МБ'));
    }

    var preparePromise = encrypted
      ? readFileArrayBuffer(file).then(function (buffer) {
          return Crypto.encryptBytes(encKey, new Uint8Array(buffer));
        }).then(function (result) {
          return { bytes: result.ct, iv: result.iv };
        })
      : Promise.resolve(null);

    report(1);
    return preparePromise.then(function (payload) {
      storedSize = encrypted ? payload.bytes.length : size;
      chunks = storedSize > 0 ? Math.ceil(storedSize / CHUNK_SIZE) : 0;
      if (chunks > MAX_CHUNKS || storedSize > MAX_FILE_SIZE) {
        throw codedError('app/file-too-large', 'Файл больше 20 МБ');
      }
      var parentData = encrypted ? {
        ownerId: uid,
        chatId: chatId,
        name: 'Файл',
        size: storedSize,
        contentType: 'application/octet-stream',
        kind: 'file',
        chunks: chunks,
        chunkSize: CHUNK_SIZE,
        createdAt: m.db.serverTimestamp(),
        encrypted: true,
        keyEpoch: encEpoch
      } : {
        ownerId: uid,
        chatId: chatId,
        name: name,
        size: size,
        contentType: contentType,
        kind: kind,
        chunks: chunks,
        chunkSize: CHUNK_SIZE,
        createdAt: m.db.serverTimestamp()
      };
      return m.db.setDoc(uploadRef, parentData).then(function () {
        parentCreated = true;
        var chain = Promise.resolve();
        for (var i = 0; i < chunks; i += 1) {
          (function (index) {
            chain = chain.then(function () {
              var start = index * CHUNK_SIZE;
              var end = Math.min(storedSize, start + CHUNK_SIZE);
              var chunkDataPromise;
              if (encrypted) {
                chunkDataPromise = Promise.resolve(Crypto.bytesToB64(payload.bytes.subarray(start, end)));
              } else {
                chunkDataPromise = fileToDataUrl(file.slice(start, end)).then(function (dataUrl) {
                  var comma = dataUrl.indexOf(',');
                  return comma !== -1 ? dataUrl.slice(comma + 1) : '';
                });
              }
              return chunkDataPromise.then(function (base64) {
                return m.db.setDoc(m.db.doc(db, 'uploads', uploadId, 'chunks', String(index)), {
                  index: index,
                  data: base64
                });
              }).then(function () {
                createdChunks = index + 1;
                report(Math.min(99, Math.round((createdChunks / Math.max(1, chunks)) * 100)));
              });
            });
          })(i);
        }
        return chain;
      }).then(function () {
        report(100);
        var attachment = {
          storage: 'firestore',
          uploadId: uploadId,
          name: name,
          size: size,
          contentType: contentType,
          kind: kind,
          chunks: chunks
        };
        if (forcedKind) attachment.duration = durationValue;
        if (encrypted) {
          attachment.encrypted = true;
          attachment.keyEpoch = encEpoch;
          attachment.iv = payload.iv;
          attachment._encSize = storedSize;
          attachment._chatId = chatId;
        }
        // Свой только что загруженный файл показываем сразу из локальной
        // blob-ссылки — не тратим лишние чтения Firestore на повторную загрузку.
        if ((kind === 'image' || kind === 'voice' || kind === 'video') &&
            typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          try {
            if (!attachmentUrls[uploadId]) attachmentUrls[uploadId] = URL.createObjectURL(file);
          } catch (error) {}
        }
        return attachment;
      }).catch(function (error) {
        if (!parentCreated) throw error;
        return cleanupUpload(m, uploadId, chunks).then(function () { throw error; });
      });
    });
  }

  function safeBlobType(kind, contentType) {
    var type = String(contentType || '');
    if (kind === 'image' && isImageType(type)) return type;
    if (kind === 'voice' && isVoiceType(type)) return type;
    if (kind === 'video' && isVideoType(type)) return type;
    return 'application/octet-stream';
  }

  function attachmentKeyFor(attachment) {
    if (attachment.keyRaw) {
      var raw;
      try { raw = Crypto.b64ToBytes(attachment.keyRaw); } catch (error) { raw = new Uint8Array(0); }
      if (raw.length !== 32) return Promise.reject(codedError('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве.'));
      return Crypto.importRawAes(raw, false);
    }
    var chatId = attachment._chatId || attachment.chatId || '';
    var epoch = Number(attachment._keyEpoch) || Number(attachment.keyEpoch) || 1;
    if (!chatId) return Promise.reject(codedError('app/crypto-key-missing', 'Не удалось открыть вложение. Обновите страницу.'));
    return getChatKeyFor(String(chatId), epoch).then(function (keyInfo) { return keyInfo.key; });
  }

  // binaryMode == true возвращает Uint8Array (для расшифровки), иначе Blob.
  function decodeChunks(m, uploadId, total, contentType, collectionName, binaryMode) {
    var parts = [];
    var totalLength = 0;
    var index = 0;
    var collection = collectionName || 'uploads';
    function finish() {
      if (binaryMode) {
        var joined = new Uint8Array(totalLength);
        var offset = 0;
        parts.forEach(function (part) {
          joined.set(part, offset);
          offset += part.length;
        });
        return Promise.resolve(joined);
      }
      return Promise.resolve(new Blob(parts, { type: contentType || 'application/octet-stream' }));
    }
    function nextBatch() {
      if (index >= total) return finish();
      var start = index;
      var end = Math.min(total, start + 4);
      var tasks = [];
      for (var i = start; i < end; i += 1) {
        tasks.push(m.db.getDoc(m.db.doc(db, collection, uploadId, 'chunks', String(i))).then(function (snap) {
          if (!snap.exists()) throw codedError('app/attachment-missing', 'Часть файла не найдена');
          return String((snap.data() || {}).data || '');
        }));
      }
      index = end;
      return Promise.all(tasks).then(function (list) {
        list.forEach(function (base64) {
          var binary = atob(base64);
          var bytes = new Uint8Array(binary.length);
          for (var j = 0; j < binary.length; j += 1) bytes[j] = binary.charCodeAt(j);
          parts.push(bytes);
          totalLength += bytes.length;
        });
        return nextBatch();
      });
    }
    return nextBatch();
  }

  function cachedAttachmentUrl(attachment) {
    if (!attachment) return '';
    if (attachment.storage === 'firestore' && attachment.uploadId) {
      return attachmentUrls[attachment.uploadId] || '';
    }
    return '';
  }

  function loadAttachmentUrl(attachment) {
    if (!attachment) return Promise.reject(codedError('app/attachment-missing', 'Нет вложения'));
    if (typeof attachment.url === 'string' && /^(https?:\/\/|blob:)/i.test(attachment.url)) {
      return Promise.resolve(attachment.url);
    }
    if (attachment.storage !== 'firestore' || !attachment.uploadId) {
      return Promise.reject(codedError('app/attachment-missing', 'Вложение недоступно'));
    }
    var id = attachment.uploadId;
    if (attachmentUrls[id]) return Promise.resolve(attachmentUrls[id]);
    if (attachmentPromises[id]) return attachmentPromises[id];

    var encrypted = attachment.kind !== 'sticker' && typeof attachment.iv === 'string' && !!attachment.iv;
    var promise = requireSdk().then(function (m) {
      var total = Number(attachment.chunks);
      var chunksPromise;
      if (isFinite(total) && total >= 0) {
        chunksPromise = Promise.resolve(total);
      } else {
        chunksPromise = m.db.getDoc(m.db.doc(db, 'uploads', id)).then(function (snap) {
          if (!snap.exists()) throw codedError('app/attachment-missing', 'Файл не найден');
          return Number((snap.data() || {}).chunks) || 0;
        });
      }
      return chunksPromise.then(function (count) {
        // Не-изображения отдаём как поток байтов: так HTML/JS/SVG из вложения
        // не выполнится в origin приложения при открытии blob:-ссылки.
        // Аудио и видео разрешаем только для голосовых и видеосообщений.
        var blobType = safeBlobType(attachment.kind, attachment.contentType);
        var timeoutMs = 25000 + Math.max(0, Number(count) || 0) * 6000;
        if (!encrypted) {
          return withTimeout(
            decodeChunks(m, id, count, blobType),
            timeoutMs,
            'app/attachment-timeout',
            'Вложение не загрузилось вовремя'
          );
        }
        if (!Crypto || !Crypto.supported) {
          throw codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.');
        }
        return attachmentKeyFor(attachment).then(function (key) {
          return withTimeout(
            decodeChunks(m, id, count, '', undefined, true),
            timeoutMs,
            'app/attachment-timeout',
            'Вложение не загрузилось вовремя'
          ).then(function (cipherBytes) {
            if (!cipherBytes.length) throw codedError('crypto/decrypt-failed', 'Не удалось открыть вложение');
            return Crypto.decryptBytes(key, attachment.iv, cipherBytes);
          });
        }).then(function (plainBytes) {
          return new Blob([plainBytes], { type: blobType });
        });
      });
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      attachmentUrls[id] = url;
      delete attachmentPromises[id];
      return url;
    }).catch(function (error) {
      delete attachmentPromises[id];
      throw error;
    });
    attachmentPromises[id] = promise;
    return promise;
  }

  function stickerCacheKey(fileId) {
    return 'sticker:' + fileId;
  }

  // Загружает видео-стикер из stickerFiles/{fileId}/chunks и возвращает
  // blob:-ссылку (она кэшируется до выхода из аккаунта).
  function loadStickerMedia(sticker) {
    var meta = animatedStickerMeta(sticker);
    if (!meta) return Promise.reject(codedError('app/sticker-invalid', 'Некорректный стикер'));
    var key = stickerCacheKey(meta.fileId);
    if (attachmentUrls[key]) return Promise.resolve(attachmentUrls[key]);
    if (attachmentPromises[key]) return attachmentPromises[key];
    var timeoutMs = 20000 + meta.fileChunks * 6000;
    var promise = requireSdk().then(function (m) {
      return withTimeout(
        decodeChunks(m, meta.fileId, meta.fileChunks, meta.contentType, 'stickerFiles'),
        timeoutMs,
        'app/sticker-media-timeout',
        'Стикер не загрузился вовремя'
      );
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      attachmentUrls[key] = url;
      delete attachmentPromises[key];
      return url;
    }).catch(function (error) {
      delete attachmentPromises[key];
      if (error && error.code === 'app/attachment-missing') {
        throw codedError('app/sticker-media-missing', 'Стикер не найден');
      }
      throw error;
    });
    attachmentPromises[key] = promise;
    return promise;
  }

  function cachedStickerMediaUrl(sticker) {
    var meta = animatedStickerMeta(sticker);
    if (!meta) return '';
    return attachmentUrls[stickerCacheKey(meta.fileId)] || '';
  }

  function stickerAttachment(sticker) {
    var url = String((sticker && sticker.url) || '');
    if (!isStickerUrl(url)) throw codedError('app/sticker-invalid', 'Некорректный стикер');
    var meta = animatedStickerMeta(sticker);
    if (sticker && sticker.animated === true && !meta) throw codedError('app/sticker-invalid', 'Некорректный стикер');
    var attachment = {
      kind: 'sticker',
      id: String(sticker.id || '').slice(0, 60),
      packId: String(sticker.packId || '').slice(0, 60),
      name: String(sticker.name || 'Стикер').slice(0, 60),
      url: url,
      contentType: meta ? meta.contentType : String(sticker.contentType || '').slice(0, 80),
      size: url.length
    };
    if (meta) {
      attachment.animated = true;
      attachment.fileId = meta.fileId;
      attachment.fileSize = meta.fileSize;
      attachment.fileChunks = meta.fileChunks;
    }
    return attachment;
  }

  var POLL_QUESTION_MAX = 300;
  var POLL_OPTION_MAX = 120;
  var POLL_MIN_OPTIONS = 2;
  var POLL_MAX_OPTIONS = 10;

  function cleanPollInput(input) {
    var src = input || {};
    var question = String(src.question == null ? '' : src.question).replace(/\s+/g, ' ').trim().slice(0, POLL_QUESTION_MAX);
    if (!question) throw codedError('app/poll-question', 'Введите вопрос опроса.');
    var rawOptions = Array.isArray(src.options) ? src.options : [];
    var options = [];
    rawOptions.forEach(function (item) {
      if (options.length >= POLL_MAX_OPTIONS) return;
      var rawText = item && typeof item === 'object' ? item.text : item;
      var text = String(rawText == null ? '' : rawText).replace(/\s+/g, ' ').trim().slice(0, POLL_OPTION_MAX);
      if (!text) return;
      // id варианта — его номер по порядку (0, 1, 2, …): так правила
      // проверяют голоса за O(1) и укладываются в лимит выражений.
      options.push({ id: options.length, text: text });
    });
    if (options.length < POLL_MIN_OPTIONS) {
      throw codedError('app/poll-options', 'Добавьте хотя бы два варианта ответа.');
    }
    return { question: question, options: options, multiple: !!src.multiple, votes: {} };
  }

  function messagePreview(text, attachment, poll) {
    if (poll) {
      var question = String(poll.question || '').replace(/\s+/g, ' ').trim() || 'Опрос';
      return { text: ('📊 ' + question).slice(0, 300), type: 'poll' };
    }
    if (!attachment) {
      return { text: text.replace(/\s+/g, ' ').slice(0, 160), type: 'text' };
    }
    if (attachment.kind === 'sticker') {
      return {
        text: 'Стикер' + (attachment.name ? ' «' + String(attachment.name).slice(0, 40) + '»' : ''),
        type: 'sticker'
      };
    }
    if (text) {
      return { text: text.replace(/\s+/g, ' ').slice(0, 160), type: 'mixed' };
    }
    if (attachment.kind === 'voice') return { text: 'Голосовое сообщение', type: 'voice' };
    if (attachment.kind === 'video') return { text: 'Видеосообщение', type: 'video' };
    if (attachment.kind === 'image') return { text: 'Фото', type: 'image' };
    return { text: attachment.name || 'Файл', type: attachment.kind || 'file' };
  }

  function sendMessage(chatId, options) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var text = String(options.text || '').trim().slice(0, 4000);
      var file = options.file || null;
      var sticker = options.sticker || null;
      var pollInput = options.poll || null;
      var onProgress = options.onProgress || null;
      var kind = options.kind || '';
      var duration = options.duration || 0;
      var poll = null;
      if (pollInput) {
        if (file || sticker) {
          return Promise.reject(codedError('app/poll-invalid', 'Опрос нельзя прикрепить к файлу или стикеру.'));
        }
        try {
          poll = cleanPollInput(pollInput);
        } catch (pollError) {
          return Promise.reject(pollError);
        }
        text = '';
      }
      var replyTo = null;
      if (options.replyTo && options.replyTo.messageId) {
        replyTo = {
          messageId: String(options.replyTo.messageId).slice(0, 128),
          senderId: String(options.replyTo.senderId || '').slice(0, 128),
          senderName: String(options.replyTo.senderName || 'Участник').slice(0, 80),
          text: String(options.replyTo.text || 'Сообщение').slice(0, 300)
        };
      }
      var mentions = [];
      if (Array.isArray(options.mentions)) {
        options.mentions.forEach(function (id) {
          var value = String(id || '');
          if (value && mentions.indexOf(value) === -1 && mentions.length < 50) mentions.push(value);
        });
      }
      var profile = currentProfile || baseProfile(currentUser);
      var messageRef = m.db.doc(m.db.collection(db, 'chats', chatId, 'messages'));
      var uploadId = messageRef.id;
      var chatRef = m.db.doc(db, 'chats', chatId);

      if (sticker && (!isStickerUrl(sticker.url) || (sticker.animated === true && !animatedStickerMeta(sticker)))) {
        return Promise.reject(codedError('app/sticker-invalid', 'Некорректный стикер'));
      }

      return Promise.all([
        m.db.getDoc(chatRef),
        assertNotRestricted(m, uid, false)
      ]).then(function (results) {
        var chatSnap = results[0];
        if (!chatSnap.exists()) throw codedError('app/group-not-found', 'Чат не найден');
        var chatData = chatSnap.data() || {};
        var members = Array.isArray(chatData.members) ? chatData.members : [];
        if (members.indexOf(uid) === -1) {
          throw codedError('app/message-forbidden', 'Вы не участник этого чата');
        }

        return prepareChatForSending(chatId, chatData).then(function (cryptoInfo) {
          var encrypted = !!(cryptoInfo && cryptoInfo.encrypted && cryptoInfo.keyInfo);
          var keyInfo = encrypted ? cryptoInfo.keyInfo : null;
          var uploadPromise = Promise.resolve(null);
          if (!sticker && file) {
            uploadPromise = uploadToFirestore(
              m, uploadId, chatId, file, onProgress, kind, duration,
              encrypted ? { key: keyInfo.key, epoch: keyInfo.epoch } : null
            );
          }

          return uploadPromise.then(function (uploaded) {
            var attachment = poll ? null : (sticker ? stickerAttachment(sticker) : uploaded);
            if (!text && !attachment && !poll) throw new Error('Сообщение пустое');

            var preview = messagePreview(text, attachment, poll);
            var createdAt = m.db.serverTimestamp();
            var buildPromise;
            if (encrypted) {
              var payload = {
                v: 1,
                text: poll ? '' : text,
                attachment: attachment || null,
                poll: poll || null,
                replyTo: replyTo,
                mentions: mentions.slice(),
                preview: preview
              };
              var lastPayload = {
                v: 1,
                text: preview.text,
                type: preview.type,
                mentions: mentions.slice()
              };
              buildPromise = Promise.all([
                Crypto.encryptJson(keyInfo.key, payload),
                Crypto.encryptJson(keyInfo.key, lastPayload)
              ]).then(function (encs) {
                var encMessage = {
                  senderId: uid,
                  senderName: profile.name,
                  // Аватары теперь хранятся в профиле как data URL (до ~300 КБ).
                  // В сообщениях оставляем только короткие ссылки, чтобы не тратить квоту.
                  senderPhoto: (profile.photoURL && profile.photoURL.length <= 2000) ? profile.photoURL : '',
                  text: '',
                  attachment: poll ? null : messageAttachmentStub(attachment),
                  replyTo: null,
                  mentions: [],
                  reactions: {},
                  createdAt: createdAt,
                  encrypted: true,
                  keyEpoch: keyInfo.epoch,
                  enc: encs[0]
                };
                if (poll) {
                  encMessage.poll = {
                    question: '',
                    options: poll.options.map(function (opt) { return { id: opt.id, text: '-' }; }),
                    multiple: poll.multiple,
                    votes: {}
                  };
                }
                return {
                  message: encMessage,
                  lastMessage: {
                    messageId: messageRef.id,
                    text: '',
                    senderId: uid,
                    senderName: profile.name,
                    type: 'text',
                    mentions: [],
                    createdAt: m.db.serverTimestamp(),
                    encrypted: true,
                    keyEpoch: keyInfo.epoch,
                    enc: encs[1]
                  }
                };
              });
            } else {
              var plainMessage = {
                senderId: uid,
                senderName: profile.name,
                senderPhoto: (profile.photoURL && profile.photoURL.length <= 2000) ? profile.photoURL : '',
                text: poll ? '' : text,
                attachment: attachment || null,
                replyTo: replyTo,
                mentions: mentions,
                reactions: {},
                createdAt: createdAt
              };
              if (poll) plainMessage.poll = poll;
              buildPromise = Promise.resolve({
                message: plainMessage,
                lastMessage: {
                  messageId: messageRef.id,
                  text: preview.text,
                  senderId: uid,
                  senderName: profile.name,
                  type: preview.type,
                  mentions: mentions.slice(),
                  createdAt: m.db.serverTimestamp()
                }
              });
            }

            return buildPromise.then(function (built) {
              var chatUpdate = {
                lastMessage: built.lastMessage,
                lastMessageAt: m.db.serverTimestamp()
              };
              chatUpdate['reads.' + uid] = m.db.serverTimestamp();
              chatUpdate['typing.' + uid] = m.db.deleteField();
              chatUpdate['unread.' + uid] = 0;
              members.forEach(function (memberId) {
                if (memberId && memberId !== uid) {
                  chatUpdate['unread.' + memberId] = m.db.increment(1);
                }
              });

              var batch = m.db.writeBatch(db);
              batch.set(messageRef, built.message);
              batch.update(chatRef, chatUpdate);
              return batch.commit().then(function () {
                return messageRef.id;
              }).catch(function (error) {
                if (attachment && attachment.storage === 'firestore') {
                  return cleanupUpload(m, uploadId, attachment.chunks || 0).then(function () { throw error; });
                }
                throw error;
              });
            });
          });
        });
      });
    });
  }

  function votePoll(chatId, messageId, optionId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var chat = String(chatId || '').trim();
      var msgId = String(messageId || '').trim();
      var rawOpt = String(optionId == null ? '' : optionId).trim();
      var optIndex = Number(rawOpt);
      if (!chat || !msgId || !rawOpt || !isFinite(optIndex) || Math.floor(optIndex) !== optIndex || optIndex < 0) {
        return Promise.reject(codedError('app/poll-invalid', 'Не удалось проголосовать.'));
      }
      var messageRef = m.db.doc(db, 'chats', chat, 'messages', msgId);
      return assertNotRestricted(m, uid, false).then(function () {
        return m.db.runTransaction(db, function (transaction) {
          return transaction.get(messageRef).then(function (snap) {
            if (!snap.exists()) throw codedError('app/message-missing', 'Сообщение не найдено');
            var message = snap.data() || {};
            if (message.deleted) throw codedError('app/message-missing', 'Сообщение уже удалено');
            var poll = message.poll;
            if (!poll || !Array.isArray(poll.options)) {
              throw codedError('app/poll-invalid', 'Опрос не найден');
            }
            var optionCount = poll.options.length;
            if (optIndex >= optionCount) {
              throw codedError('app/poll-invalid', 'Вариант ответа не найден');
            }
            var oldVotes = poll.votes && typeof poll.votes === 'object' ? poll.votes : {};
            var nextVotes = {};
            Object.keys(oldVotes).forEach(function (key) { nextVotes[key] = oldVotes[key]; });
            var current = Array.isArray(nextVotes[uid]) ? nextVotes[uid] : [];
            var mine = [];
            current.forEach(function (value) {
              var index = Number(value);
              if (isFinite(index) && Math.floor(index) === index && index >= 0 && index < optionCount && mine.indexOf(index) === -1) {
                mine.push(index);
              }
            });
            var next;
            if (poll.multiple) {
              var index = mine.indexOf(optIndex);
              if (index === -1) next = mine.concat([optIndex]);
              else next = mine.filter(function (id) { return id !== optIndex; });
            } else {
              next = [optIndex];
            }
            if (next.length) nextVotes[uid] = next;
            else delete nextVotes[uid];
            var nextPoll = Object.assign({}, poll, { votes: nextVotes });
            transaction.update(messageRef, { poll: nextPoll });
            return next;
          });
        });
      });
    });
  }

  function markRead(chatId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var update = {};
      update['reads.' + uid] = m.db.serverTimestamp();
      update['unread.' + uid] = 0;
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), update);
    });
  }

  function setTyping(chatId, isTyping) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var update = {};
      update['typing.' + uid] = isTyping ? m.db.serverTimestamp() : m.db.deleteField();
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), update);
    });
  }

  var REACTION_EMOJIS = ['❤️', '🥰', '😍', '😘', '👍', '👏', '😂', '🥳', '😮', '🔥', '🎉', '✨', '😢', '😭', '🙏', '🤝', '💪', '👌', '👎', '😡', '🤔', '🤯', '😱', '💯'];

  function isGroupModerator(chat, uid) {
    return !!(chat && chat.type === 'group' && (
      chat.createdBy === uid
      || (Array.isArray(chat.admins) && chat.admins.indexOf(uid) !== -1)
    ));
  }

  // Автор редактирует текст своего сообщения. Если это последнее сообщение
  // чата (или оно закреплено), обновляем и превью в документе чата.
  function editMessage(chatId, messageId, rawText) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var text = String(rawText == null ? '' : rawText).trim().slice(0, 4000);
      var messageRef = m.db.doc(db, 'chats', chatId, 'messages', messageId);
      var chatRef = m.db.doc(db, 'chats', chatId);

      return assertNotRestricted(m, uid, false).then(function () {
        return Promise.all([m.db.getDoc(messageRef), m.db.getDoc(chatRef)]).then(function (snaps) {
          if (!snaps[0].exists()) throw codedError('app/message-missing', 'Сообщение не найдено');
          var message0 = snaps[0].data() || {};
          var chat0 = snaps[1].exists() ? (snaps[1].data() || {}) : {};
          if (message0.deleted) throw codedError('app/message-missing', 'Сообщение уже удалено');
          if (message0.senderId !== uid) throw codedError('app/message-forbidden', 'Редактировать можно только свои сообщения');
          if (message0.poll) throw codedError('app/message-forbidden', 'Опросы нельзя редактировать');

          var encryptedContext = !!(message0.enc || chat0.encrypted === true);
          if (!encryptedContext) {
            return m.db.runTransaction(db, function (transaction) {
              return Promise.all([transaction.get(messageRef), transaction.get(chatRef)]).then(function (tSnaps) {
                if (!tSnaps[0].exists()) throw codedError('app/message-missing', 'Сообщение не найдено');
                var message = tSnaps[0].data() || {};
                var chatSnap = tSnaps[1];
                if (message.deleted) throw codedError('app/message-missing', 'Сообщение уже удалено');
                if (message.senderId !== uid) throw codedError('app/message-forbidden', 'Редактировать можно только свои сообщения');
                if (message.poll) throw codedError('app/message-forbidden', 'Опросы нельзя редактировать');
                if (!text && !message.attachment) throw codedError('app/message-empty', 'Текст сообщения не может быть пустым');

                var now = m.db.serverTimestamp();
                var preview = messagePreview(text, message.attachment || null);
                transaction.update(messageRef, { text: text, editedAt: now });

                if (chatSnap.exists()) {
                  var chat = chatSnap.data() || {};
                  var chatUpdate = {};
                  if (chat.lastMessage && chat.lastMessage.messageId === messageId) {
                    chatUpdate.lastMessage = Object.assign({}, chat.lastMessage, {
                      text: preview.text,
                      type: preview.type
                    });
                  }
                  if (chat.pinned && chat.pinned.messageId === messageId) {
                    chatUpdate.pinned = {
                      messageId: messageId,
                      senderId: chat.pinned.senderId || message.senderId || '',
                      senderName: chat.pinned.senderName || message.senderName || 'Участник',
                      text: preview.text || 'Сообщение',
                      createdAt: chat.pinned.createdAt || now
                    };
                  }
                  if (Object.keys(chatUpdate).length) transaction.update(chatRef, chatUpdate);
                }
                return { text: text, preview: preview };
              });
            });
          }

          if (!Crypto || !Crypto.supported) {
            return Promise.reject(codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.'));
          }
          if (cryptoState.status !== 'ready' || !cryptoIdentity) {
            return Promise.reject(codedError('app/crypto-locked', 'Сообщения этого чата сейчас недоступны на этом устройстве.'));
          }

          var msgEpoch = message0.enc ? (Number(message0.keyEpoch) || 1) : (Number(chat0.keyEpoch) || 1);
          var chatEpoch = Number(chat0.keyEpoch) || 1;
          var basePromise = message0.enc
            ? getChatKeyFor(chatId, msgEpoch).then(function (keyInfo) {
                return Crypto.decryptJson(keyInfo.key, message0.enc);
              }).then(function (payload) {
                return payload && typeof payload === 'object' ? payload : {};
              }).catch(function () {
                throw codedError('app/crypto-key-missing', 'Не удалось открыть сообщение для редактирования. Обновите страницу.');
              })
            : Promise.resolve({
                text: String(message0.text || ''),
                attachment: message0.attachment || null,
                replyTo: message0.replyTo || null,
                mentions: Array.isArray(message0.mentions) ? message0.mentions : []
              });

          return basePromise.then(function (base) {
            return Promise.all([
              getChatKeyFor(chatId, msgEpoch),
              getChatKeyFor(chatId, chatEpoch)
            ]).then(function (keys) {
              var msgKey = keys[0];
              var chatKey = keys[1];
              var attachment = base.attachment || null;
              if (!text && !attachment) throw codedError('app/message-empty', 'Текст сообщения не может быть пустым');
              var replyTo = base.replyTo && typeof base.replyTo === 'object' ? base.replyTo : null;
              var mentions = Array.isArray(base.mentions) ? base.mentions.slice(0, 50) : [];
              var preview = messagePreview(text, attachment, null);
              var payload = {
                v: 1,
                text: text,
                attachment: attachment,
                poll: null,
                replyTo: replyTo,
                mentions: mentions,
                preview: preview
              };

              return m.db.runTransaction(db, function (transaction) {
                return Promise.all([transaction.get(messageRef), transaction.get(chatRef)]).then(function (tSnaps) {
                  if (!tSnaps[0].exists()) throw codedError('app/message-missing', 'Сообщение не найдено');
                  var message = tSnaps[0].data() || {};
                  var chat = tSnaps[1].exists() ? (tSnaps[1].data() || {}) : {};
                  if (message.deleted) throw codedError('app/message-missing', 'Сообщение уже удалено');
                  if (message.senderId !== uid) throw codedError('app/message-forbidden', 'Редактировать можно только свои сообщения');
                  if (message.poll) throw codedError('app/message-forbidden', 'Опросы нельзя редактировать');
                  var now = m.db.serverTimestamp();
                  return Crypto.encryptJson(msgKey.key, payload).then(function (enc) {
                    var messagePatch = {
                      enc: enc,
                      keyEpoch: msgEpoch,
                      encrypted: true,
                      text: '',
                      replyTo: null,
                      mentions: [],
                      editedAt: now
                    };
                    if (attachment && attachment.kind !== 'sticker') {
                      messagePatch.attachment = messageAttachmentStub(attachment);
                    } else if (!message.enc) {
                      messagePatch.attachment = null;
                    }
                    transaction.update(messageRef, messagePatch);

                    var chatUpdate = {};
                    var jobs = [];
                    if (chat.lastMessage && chat.lastMessage.messageId === messageId) {
                      jobs.push(Crypto.encryptJson(chatKey.key, {
                        v: 1,
                        text: preview.text,
                        type: preview.type,
                        mentions: mentions
                      }).then(function (lastEnc) {
                        chatUpdate.lastMessage = Object.assign({}, chat.lastMessage, {
                          text: '',
                          type: 'text',
                          mentions: [],
                          encrypted: true,
                          keyEpoch: chatEpoch,
                          enc: lastEnc
                        });
                      }));
                    }
                    if (chat.pinned && chat.pinned.messageId === messageId) {
                      jobs.push(Crypto.encryptJson(chatKey.key, {
                        v: 1,
                        text: String(preview.text || 'Сообщение').slice(0, 300)
                      }).then(function (pinEnc) {
                        chatUpdate.pinned = Object.assign({}, chat.pinned, {
                          text: '',
                          encrypted: true,
                          keyEpoch: chatEpoch,
                          enc: pinEnc
                        });
                      }));
                    }
                    return Promise.all(jobs).then(function () {
                      if (Object.keys(chatUpdate).length) transaction.update(chatRef, chatUpdate);
                      return { text: text, preview: preview };
                    });
                  });
                });
              });
            });
          });
        });
      });
    });
  }

  // Мягкое удаление: сообщение остаётся в чате как «Сообщение удалено».
  // Автор может удалить своё сообщение, создатель/админ группы — любое.
  function deleteMessage(chatId, messageId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var messageRef = m.db.doc(db, 'chats', chatId, 'messages', messageId);
      var chatRef = m.db.doc(db, 'chats', chatId);

      return m.db.runTransaction(db, function (transaction) {
        return Promise.all([
          transaction.get(messageRef),
          transaction.get(chatRef)
        ]).then(function (snaps) {
          var messageSnap = snaps[0];
          var chatSnap = snaps[1];
          if (!messageSnap.exists()) {
            throw codedError('app/message-missing', 'Сообщение не найдено');
          }
          var message = messageSnap.data() || {};
          if (message.deleted) return { attachments: [] };
          var chat = chatSnap.exists() ? (chatSnap.data() || {}) : {};
          if (message.senderId !== uid && !isGroupModerator(chat, uid)) {
            throw codedError('app/message-forbidden', 'Удалить можно только своё сообщение');
          }

          var now = m.db.serverTimestamp();
          var deletePatch = {
            text: '',
            attachment: null,
            deleted: true,
            deletedAt: now,
            reactions: {}
          };
          deletePatch.poll = m.db.deleteField();
          deletePatch.attachments = m.db.deleteField();
          deletePatch.attachment2 = m.db.deleteField();
          deletePatch.enc = m.db.deleteField();
          deletePatch.keyEpoch = m.db.deleteField();
          deletePatch.encrypted = m.db.deleteField();
          transaction.update(messageRef, deletePatch);

          var chatUpdate = {};
          if (chat.lastMessage && chat.lastMessage.messageId === messageId) {
            chatUpdate.lastMessage = systemLastMessage(chat.lastMessage, 'Сообщение удалено');
          }
          if (chat.pinned && chat.pinned.messageId === messageId) {
            chatUpdate.pinned = null;
          }
          if (Object.keys(chatUpdate).length) transaction.update(chatRef, chatUpdate);
          return { attachments: collectMessageAttachments(message) };
        });
      }).then(function (result) {
        var attachments = (result && result.attachments) || [];
        if (!attachments.length) return true;
        var tasks = [];
        var seen = {};
        attachments.forEach(function (attachment) {
          if (!attachment || attachment.kind === 'sticker') return;
          if (attachment.storage !== 'firestore' || !attachment.uploadId) return;
          var uploadId = String(attachment.uploadId);
          var chunks = Number(attachment.chunks) || 0;
          var key = uploadId + ':' + chunks;
          if (seen[key]) return;
          seen[key] = true;
          tasks.push(cleanupUpload(m, uploadId, chunks));
        });
        return Promise.all(tasks).then(function () { return true; });
      });
    });
  }

  function setReaction(chatId, messageId, emoji) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (REACTION_EMOJIS.indexOf(emoji) === -1) {
        return Promise.reject(codedError('app/reaction-invalid', 'Неизвестная реакция'));
      }
      var messageRef = m.db.doc(db, 'chats', chatId, 'messages', messageId);
      return assertNotRestricted(m, uid, false).then(function () {
        return m.db.runTransaction(db, function (transaction) {
          return transaction.get(messageRef).then(function (snap) {
            if (!snap.exists()) {
              throw codedError('app/message-missing', 'Сообщение не найдено');
            }
            var message = snap.data() || {};
            if (message.deleted) {
              throw codedError('app/message-missing', 'Сообщение уже удалено');
            }
            var reactions = Object.assign({}, message.reactions || {});
            var next = reactions[uid] === emoji ? null : emoji;
            if (next) reactions[uid] = next;
            else delete reactions[uid];
            transaction.update(messageRef, { reactions: reactions });
            return next;
          });
        });
      });
    });
  }

  /* ===== Группы: оформление, участники, роли, закрепление ===== */

  function updateGroup(chatId, data) {
    return requireSdk().then(function (m) {
      requireUid();
      data = data || {};
      var patch = { updatedAt: m.db.serverTimestamp() };
      if (typeof data.title === 'string') {
        var title = data.title.trim().slice(0, 60);
        if (!title) {
          return Promise.reject(codedError('app/group-title', 'Введите название группы'));
        }
        patch.title = title;
      }
      if (typeof data.description === 'string') {
        patch.description = data.description.trim().slice(0, 300);
      }
      if (typeof data.photoURL === 'string') {
        var photo = data.photoURL;
        if (photo.length > 300000) {
          return Promise.reject(codedError('app/group-photo', 'Слишком большой файл изображения'));
        }
        if (photo && !/^(data:image\/(png|jpeg|jpg|webp)[;,]|https?:\/\/)/i.test(photo)) {
          return Promise.reject(codedError('app/group-photo', 'Неподдерживаемый формат изображения'));
        }
        patch.photoURL = photo;
      }
      if (Object.keys(patch).length === 1) {
        return Promise.reject(codedError('app/group-empty', 'Нечего сохранять'));
      }
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), patch);
    });
  }

  function deleteGroupData(m, chatId) {
    var chatRef = m.db.doc(db, 'chats', chatId);
    var messagesRef = m.db.collection(db, 'chats', chatId, 'messages');
    return m.db.getDocs(messagesRef).then(function (messagesSnap) {
      var docs = messagesSnap.docs;
      var uploads = [];
      var seenUploads = {};
      docs.forEach(function (docSnap) {
        collectMessageAttachments(docSnap.data() || {}).forEach(function (attachment) {
          if (!attachment || attachment.kind === 'sticker') return;
          if (attachment.storage !== 'firestore' || !attachment.uploadId) return;
          var uploadId = String(attachment.uploadId);
          var chunks = Number(attachment.chunks) || 0;
          var key = uploadId + ':' + chunks;
          if (seenUploads[key]) return;
          seenUploads[key] = true;
          uploads.push({ uploadId: uploadId, chunks: chunks });
        });
      });
      return Promise.all(uploads.map(function (upload) {
        return cleanupUpload(m, upload.uploadId, upload.chunks);
      })).then(function () {
        var chain = Promise.resolve();
        for (var i = 0; i < docs.length; i += 450) {
          (function (batchDocs) {
            chain = chain.then(function () {
              var batch = m.db.writeBatch(db);
              batchDocs.forEach(function (docSnap) { batch.delete(docSnap.ref); });
              return batch.commit();
            });
          })(docs.slice(i, i + 450));
        }
        return chain;
      });
    }).then(function () {
      return m.db.deleteDoc(chatRef);
    });
  }

  // Удаление группы создателем: сначала вложения и сообщения, затем чат.
  function deleteGroup(chatId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var chatRef = m.db.doc(db, 'chats', chatId);
      return m.db.getDoc(chatRef).then(function (snap) {
        if (!snap.exists()) {
          throw codedError('app/group-not-found', 'Группа не найдена');
        }
        var chat = snap.data() || {};
        if (chat.type !== 'group' || chat.createdBy !== uid) {
          throw codedError('app/group-forbidden', 'Удалить группу может только её создатель');
        }
        return deleteGroupData(m, chatId);
      });
    });
  }

  function leaveGroup(chatId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var chatRef = m.db.doc(db, 'chats', chatId);
      return m.db.getDoc(chatRef).then(function (snap) {
        if (!snap.exists()) throw codedError('app/group-not-found', 'Группа не найдена');
        var rawChat = mapDoc(snap);
        var members = Array.isArray(rawChat.members) ? rawChat.members : [];
        var newMembers = members.filter(function (id) { return id !== uid; });
        var update = {
          members: m.db.arrayRemove(uid),
          admins: m.db.arrayRemove(uid),
          updatedAt: m.db.serverTimestamp()
        };
        update['unread.' + uid] = m.db.deleteField();
        return rotateChatMembers(m, rawChat, newMembers, update).then(function () { return true; });
      });
    });
  }

  function addGroupMember(chatId, memberUid) {
    return requireSdk().then(function (m) {
      requireUid();
      var target = String(memberUid || '');
      if (!target) return Promise.reject(codedError('app/group-member', 'Выберите участника'));
      var chatRef = m.db.doc(db, 'chats', chatId);
      return m.db.getDoc(chatRef).then(function (snap) {
        if (!snap.exists()) throw codedError('app/group-not-found', 'Группа не найдена');
        var rawChat = mapDoc(snap);
        var members = Array.isArray(rawChat.members) ? rawChat.members : [];
        if (members.indexOf(target) !== -1) return true;
        var newMembers = members.concat([target]);
        if (newMembers.length > 50) throw codedError('app/group-full', 'В группе уже 50 участников — больше добавить нельзя.');
        return rotateChatMembers(m, rawChat, newMembers, {
          members: m.db.arrayUnion(target),
          updatedAt: m.db.serverTimestamp()
        }).then(function () { return true; });
      });
    });
  }

  function removeGroupMember(chatId, memberUid) {
    return requireSdk().then(function (m) {
      requireUid();
      var target = String(memberUid || '');
      if (!target) return Promise.reject(codedError('app/group-member', 'Выберите участника'));
      var chatRef = m.db.doc(db, 'chats', chatId);
      return m.db.getDoc(chatRef).then(function (snap) {
        if (!snap.exists()) throw codedError('app/group-not-found', 'Группа не найдена');
        var rawChat = mapDoc(snap);
        var members = Array.isArray(rawChat.members) ? rawChat.members : [];
        if (members.indexOf(target) === -1) return true;
        var newMembers = members.filter(function (id) { return id !== target; });
        var update = {
          members: m.db.arrayRemove(target),
          admins: m.db.arrayRemove(target),
          updatedAt: m.db.serverTimestamp()
        };
        update['unread.' + target] = m.db.deleteField();
        return rotateChatMembers(m, rawChat, newMembers, update).then(function () { return true; });
      });
    });
  }

  function setGroupAdmin(chatId, memberUid, makeAdmin) {
    return requireSdk().then(function (m) {
      requireUid();
      var target = String(memberUid || '');
      if (!target) return Promise.reject(codedError('app/group-member', 'Выберите участника'));
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), {
        admins: makeAdmin ? m.db.arrayUnion(target) : m.db.arrayRemove(target),
        updatedAt: m.db.serverTimestamp()
      });
    });
  }

  function setPinned(chatId, message) {
    return requireSdk().then(function (m) {
      requireUid();
      var chatRef = m.db.doc(db, 'chats', chatId);
      if (!message) {
        return m.db.updateDoc(chatRef, { pinned: null, updatedAt: m.db.serverTimestamp() });
      }
      var messageId = String(message.id || message.messageId || '').slice(0, 128);
      if (!messageId) return Promise.reject(codedError('app/message-missing', 'Сообщение не найдено'));
      var preview = message.deleted
        ? { text: 'Сообщение удалено', type: 'text' }
        : messagePreview(message.text || '', message.attachment || null, message.poll || null);
      return m.db.getDoc(chatRef).then(function (snap) {
        if (!snap.exists()) throw codedError('app/group-not-found', 'Чат не найден');
        var chat = snap.data() || {};
        var base = {
          messageId: messageId,
          senderId: String(message.senderId || '').slice(0, 128),
          senderName: String(message.senderName || 'Участник').slice(0, 80),
          createdAt: m.db.serverTimestamp()
        };
        if (chat.encrypted === true && !message.deleted) {
          if (message.locked) {
            return Promise.reject(codedError('app/crypto-key-missing', 'Сообщение пока недоступно. Попробуйте обновить страницу.'));
          }
          if (!Crypto || !Crypto.supported) {
            return Promise.reject(codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.'));
          }
          if (cryptoState.status !== 'ready' || !cryptoIdentity) {
            return Promise.reject(codedError('app/crypto-locked', 'Сообщения этого чата сейчас недоступны на этом устройстве.'));
          }
          var epoch = Number(chat.keyEpoch) || 1;
          return getChatKeyFor(chatId, epoch).then(function (keyInfo) {
            return Crypto.encryptJson(keyInfo.key, {
              v: 1,
              text: String(preview.text || 'Сообщение').slice(0, 300)
            });
          }).then(function (enc) {
            var pinned = Object.assign({}, base, {
              text: '',
              encrypted: true,
              keyEpoch: epoch,
              enc: enc
            });
            return m.db.updateDoc(chatRef, { pinned: pinned, updatedAt: m.db.serverTimestamp() });
          });
        }
        return m.db.updateDoc(chatRef, {
          pinned: Object.assign({}, base, { text: String(preview.text || 'Сообщение').slice(0, 300) }),
          updatedAt: m.db.serverTimestamp()
        });
      });
    });
  }

  function setPresence(online) {
    if (!currentUser || !db || !sdk) return Promise.resolve();
    var m = sdk;
    return m.db.updateDoc(m.db.doc(db, 'users', currentUser.uid), {
      online: !!online,
      lastSeen: m.db.serverTimestamp()
    });
  }

  /* ===== Profile ===== */

  function updateProfile(data) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var current = currentProfile || baseProfile(currentUser);

      var nextName = current.name || '';
      if (typeof data.name === 'string') {
        nextName = data.name.trim().slice(0, 40);
        if (nextName.length < 2) {
          return Promise.reject(codedError('app/name-invalid', 'Имя должно быть от 2 до 40 символов'));
        }
      }
      var nextAbout = typeof data.about === 'string'
        ? data.about.trim().slice(0, 160)
        : String(current.about || '');
      var nextPhoto = typeof data.photoURL === 'string'
        ? data.photoURL
        : String(current.photoURL || '');

      var oldNick = validNickname(current.nickname) ? current.nickname : '';
      var nextNick = oldNick;
      if (typeof data.nickname === 'string') {
        var norm = normalizeNickname(data.nickname);
        if (!norm.ok) return Promise.reject(codedError('app/nickname-invalid', norm.error));
        nextNick = norm.value;
      }
      if (!nextNick) {
        return Promise.reject(codedError('app/nickname-required', 'Придумайте никнейм, чтобы вас могли найти.'));
      }

      var checks = [];
      if (nextNick !== oldNick) {
        checks.push(m.db.getDoc(m.db.doc(db, 'nicknames', nextNick)).then(function (snap) {
          if (!snap.exists()) return 'create';
          if ((snap.data() || {}).uid !== uid) {
            throw codedError('app/nickname-taken', 'Этот никнейм уже занят. Придумайте другой.');
          }
          return 'exists';
        }));
        if (oldNick) {
          checks.push(m.db.getDoc(m.db.doc(db, 'nicknames', oldNick)).then(function (snap) {
            return snap.exists() && (snap.data() || {}).uid === uid ? 'delete' : 'skip';
          }));
        }
      }

      return Promise.all(checks).then(function (states) {
        var newNickState = states[0] || 'skip';
        var oldNickState = states[1] || 'skip';
        var nowTs = m.db.serverTimestamp();
        var pubKey = cleanPublicKey(current.publicKey) || (cryptoIdentity && cryptoIdentity.publicJwk) || null;
        var publicData = {
          uid: uid,
          name: nextName,
          nickname: nextNick,
          photoURL: nextPhoto || '',
          about: nextAbout,
          color: current.color || colorFor(uid),
          online: true,
          lastSeen: nowTs,
          createdAt: current.createdAt || nowTs,
          updatedAt: nowTs
        };
        if (pubKey) publicData.publicKey = pubKey;

        var batch = m.db.writeBatch(db);
        if (newNickState === 'create') {
          batch.set(m.db.doc(db, 'nicknames', nextNick), {
            uid: uid,
            nickname: nextNick,
            createdAt: nowTs
          });
        }
        if (oldNickState === 'delete') {
          batch.delete(m.db.doc(db, 'nicknames', oldNick));
        }
        batch.set(m.db.doc(db, 'users', uid), publicData);
        return batch.commit().then(function () {
          currentProfile = Object.assign({}, current, {
            uid: uid,
            name: publicData.name,
            nickname: publicData.nickname,
            email: (currentUser && currentUser.email) || '',
            photoURL: publicData.photoURL,
            about: publicData.about,
            color: publicData.color,
            online: true,
            lastSeen: null,
            createdAt: current.createdAt || null,
            updatedAt: null,
            publicKey: pubKey
          });
          if (pubKey) publicKeys[uid] = pubKey;

          var authData = {};
          if (nextName) authData.displayName = nextName;
          // В Firebase Auth photoURL ограничен по длине, поэтому data URL аватара
          // храним только в профиле Firestore, а не в аккаунте Auth.
          if (nextPhoto && nextPhoto.length <= 2000) authData.photoURL = nextPhoto;
          if (!Object.keys(authData).length) return currentProfile;
          return m.auth.updateProfile(auth.currentUser, authData).catch(function () {
            return null;
          }).then(function () { return currentProfile; });
        });
      });
    });
  }

  function avatarFromFile(file) {
    if (!file || (file.type && file.type.indexOf('image/') !== 0)) {
      return Promise.reject(codedError('app/avatar-image', 'Для аватара выберите изображение'));
    }
    return fileToDataUrl(file).then(function (dataUrl) {
      return new Promise(function (resolve, reject) {
        var img = new Image();
        img.onload = function () {
          try {
            var width = img.naturalWidth || img.width;
            var height = img.naturalHeight || img.height;
            if (!width || !height) {
              reject(codedError('app/avatar-read', 'Не удалось прочитать изображение'));
              return;
            }
            var size = 256;
            var canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            var ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(codedError('app/avatar-read', 'Не удалось обработать изображение'));
              return;
            }
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, size, size);
            var side = Math.min(width, height);
            var sx = (width - side) / 2;
            var sy = (height - side) / 2;
            ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
            var out = canvas.toDataURL('image/jpeg', 0.82);
            if (out.length > 200000) out = canvas.toDataURL('image/jpeg', 0.65);
            if (out.length > 200000) out = canvas.toDataURL('image/jpeg', 0.5);
            if (out.length > 300000) {
              reject(codedError('app/avatar-read', 'Не удалось уменьшить изображение'));
              return;
            }
            resolve(out);
          } catch (error) {
            reject(codedError('app/avatar-read', 'Не удалось обработать изображение'));
          }
        };
        img.onerror = function () {
          reject(codedError('app/avatar-read', 'Не удалось прочитать изображение'));
        };
        img.src = dataUrl;
      });
    });
  }

  function uploadAvatar(file, onProgress, extra) {
    return requireSdk().then(function () {
      requireUid();
      if (onProgress) { try { onProgress(20); } catch (error) {} }
      return avatarFromFile(file).then(function (dataUrl) {
        if (onProgress) { try { onProgress(75); } catch (error) {} }
        var payload = Object.assign({}, extra || {}, { photoURL: dataUrl });
        return updateProfile(payload).then(function (profile) {
          if (onProgress) { try { onProgress(100); } catch (error) {} }
          return profile;
        });
      });
    });
  }

  /* ===== Стикеры, админ-панель, объявление ===== */

  function listStickerPacks() {
    return requireSdk().then(function (m) {
      return m.db.getDocs(m.db.collection(db, 'stickers')).then(function (snap) {
        var packs = snap.docs.map(function (docSnap) {
          var data = docSnap.data() || {};
          return {
            id: docSnap.id,
            title: String(data.title || 'Стикеры').slice(0, 40),
            builtin: false,
            order: Number(data.order) || 0,
            stickers: Array.isArray(data.stickers) ? data.stickers.filter(function (item) {
              if (!item || !isStickerUrl(item.url)) return false;
              return item.animated !== true || !!animatedStickerMeta(item);
            }).map(function (item) {
              var mapped = {
                id: String(item.id || ''),
                name: String(item.name || 'Стикер').slice(0, 60),
                url: String(item.url),
                contentType: String(item.contentType || '')
              };
              if (item.animated === true) {
                var meta = animatedStickerMeta(item);
                mapped.animated = true;
                mapped.fileId = meta.fileId;
                mapped.fileSize = meta.fileSize;
                mapped.fileChunks = meta.fileChunks;
              }
              return mapped;
            }) : []
          };
        }).filter(function (pack) { return pack.stickers.length; });
        packs.sort(function (a, b) { return a.order - b.order; });
        return packs;
      });
    });
  }

  // Сохраняет коллекцию. Видео-стикеры (у элементов есть videoBlob)
  // сначала загружаются в stickerFiles, затем создаётся документ коллекции.
  // Если передан packId — обновляет существующую коллекцию: неизменённые
  // стикеры и их видео-файлы сохраняются, а файлы убранных стикеров
  // удаляются после успешного сохранения.
  function saveStickerPack(pack, onProgress) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var title = String((pack && pack.title) || '').trim().slice(0, 40);
      if (title.length < 1) return Promise.reject(codedError('app/sticker-pack-title', 'Введите название коллекции'));
      var packId = String((pack && pack.packId) || '').trim();
      if (packId && !/^[A-Za-z0-9_-]{1,64}$/.test(packId)) {
        return Promise.reject(codedError('app/sticker-pack-missing', 'Коллекция не найдена — возможно, она уже удалена.'));
      }
      var input = (pack && pack.stickers) || [];
      var packRef = packId ? m.db.doc(db, 'stickers', packId) : m.db.doc(m.db.collection(db, 'stickers'));
      var existingData = null;
      var existingFiles = {};
      var keptFileIds = {};
      var createdFiles = [];
      var removedFiles = [];

      function report(percent) {
        if (!onProgress) return;
        try { onProgress(percent); } catch (error) { console.error(error); }
      }

      function cleanupFiles(list) {
        var chain = Promise.resolve();
        list.forEach(function (meta) {
          chain = chain.then(function () { return cleanupStickerFile(m, meta.fileId, meta.fileChunks); });
        });
        return chain;
      }

      function cleanupCreatedBestEffort() {
        cleanupFiles(createdFiles).catch(function () {});
      }

      var chain = packId
        ? m.db.getDoc(packRef).then(function (snap) {
            if (!snap.exists()) {
              throw codedError('app/sticker-pack-missing', 'Коллекция не найдена — возможно, она уже удалена.');
            }
            existingData = snap.data() || {};
            (Array.isArray(existingData.stickers) ? existingData.stickers : []).forEach(function (item) {
              var meta = animatedStickerMeta(item);
              if (meta) existingFiles[meta.fileId] = meta;
            });
          })
        : Promise.resolve();

      var stickers = [];
      input.forEach(function (item, index) {
        chain = chain.then(function () {
          if (!item) return null;
          var url = String(item.url || '');
          if (!isStickerUrl(url)) return null;
          var name = String(item.name || ('Стикер ' + (index + 1))).trim().slice(0, 40) || ('Стикер ' + (index + 1));
          var rawId = String(item.id || '');
          var id = /^[A-Za-z0-9_-]{1,60}$/.test(rawId) ? rawId : ('s' + (index + 1) + '_' + Date.now().toString(36));
          if (stickers.some(function (existing) { return existing.id === id; })) {
            id = 's' + (index + 1) + '_' + Date.now().toString(36) + '_' + index;
          }
          if (item.animated === true) {
            if (item.videoBlob) {
              return uploadStickerFile(m, item.videoBlob, function (percent) {
                var share = 90 / Math.max(1, input.length);
                report(Math.min(92, Math.round(4 + index * share + (percent / 100) * share)));
              }).then(function (meta) {
                createdFiles.push(meta);
                stickers.push({
                  id: id,
                  name: name,
                  url: url,
                  contentType: meta.contentType,
                  animated: true,
                  fileId: meta.fileId,
                  fileSize: meta.fileSize,
                  fileChunks: meta.fileChunks
                });
              });
            }
            var meta = animatedStickerMeta(item);
            if (!meta || !existingFiles[meta.fileId]) {
              return Promise.reject(codedError('app/sticker-video-invalid', 'Не удалось сохранить видео-стикер'));
            }
            keptFileIds[meta.fileId] = true;
            stickers.push({
              id: id,
              name: name,
              url: url,
              contentType: meta.contentType,
              animated: true,
              fileId: meta.fileId,
              fileSize: meta.fileSize,
              fileChunks: meta.fileChunks
            });
            return null;
          }
          stickers.push({
            id: id,
            name: name,
            url: url,
            contentType: String(item.contentType || '')
          });
          return null;
        });
      });

      return chain.then(function () {
        if (!stickers.length) throw codedError('app/sticker-pack-empty', 'Добавьте хотя бы один стикер');
        if (stickers.length > 24) throw codedError('app/sticker-pack-many', 'В одной коллекции может быть не больше 24 стикеров');
        var totalChars = stickers.reduce(function (sum, item) {
          return sum + item.url.length + item.name.length + (item.animated === true ? 160 : 80);
        }, 0);
        if (stickers.some(function (item) { return item.url.length > 180000; }) || totalChars > 860000) {
          throw codedError('app/sticker-pack-large', 'Коллекция слишком большая для сохранения в Firestore. Уменьшите картинки или уберите часть стикеров.');
        }
        Object.keys(existingFiles).forEach(function (fileId) {
          if (!keptFileIds[fileId]) removedFiles.push(existingFiles[fileId]);
        });
        report(94);
        var nowTs = m.db.serverTimestamp();
        var data;
        if (existingData) {
          data = {
            title: title,
            stickers: stickers,
            builtin: false,
            order: Number(existingData.order) || Date.now(),
            createdBy: existingData.createdBy || uid,
            createdAt: existingData.createdAt || nowTs,
            updatedAt: nowTs
          };
        } else {
          data = {
            title: title,
            stickers: stickers,
            builtin: false,
            order: Date.now(),
            createdBy: uid,
            createdAt: nowTs,
            updatedAt: nowTs
          };
        }
        return m.db.setDoc(packRef, data).then(function () {
          report(100);
          // Если коллекцию не удалось сохранить, уже загруженные видео
          // не должны оставаться в Firestore.
          createdFiles.length = 0;
          if (removedFiles.length) cleanupFiles(removedFiles).catch(function () {});
          return Object.assign({ id: packRef.id }, data, { order: data.order });
        });
      }).catch(function (error) {
        cleanupCreatedBestEffort();
        throw error;
      });
    });
  }

  function deleteStickerPack(packId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      if (!packId) return Promise.resolve();
      var packRef = m.db.doc(db, 'stickers', packId);
      return m.db.getDoc(packRef).then(function (snap) {
        var files = [];
        if (snap.exists()) {
          var data = snap.data() || {};
          (Array.isArray(data.stickers) ? data.stickers : []).forEach(function (item) {
            var meta = animatedStickerMeta(item);
            if (meta) files.push(meta);
          });
        }
        return m.db.deleteDoc(packRef).then(function () {
          var chain = Promise.resolve();
          files.forEach(function (meta) {
            chain = chain.then(function () { return cleanupStickerFile(m, meta.fileId, meta.fileChunks); });
          });
          return chain;
        });
      });
    });
  }

  function listAllChats() {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      return m.db.getDocs(m.db.collection(db, 'chats')).then(function (snap) {
        return snap.docs.map(mapDoc);
      });
    });
  }

  function watchAnnouncement(onData, onError) {
    return requireSdk().then(function (m) {
      return m.db.onSnapshot(m.db.doc(db, 'meta', 'announcement'), function (snap) {
        var data = snap.exists() ? (snap.data() || {}) : {};
        try { onData(String(data.text || '')); } catch (error) { console.error(error); }
      }, function (error) {
        // Пока правила Firestore не опубликованы, объявления просто не показываются.
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function getAnnouncement() {
    return requireSdk().then(function (m) {
      return m.db.getDoc(m.db.doc(db, 'meta', 'announcement')).then(function (snap) {
        return snap.exists() ? String((snap.data() || {}).text || '') : '';
      });
    });
  }

  function setAnnouncement(text) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var clean = String(text || '').trim().slice(0, 240);
      var ref = m.db.doc(db, 'meta', 'announcement');
      if (!clean) {
        return m.db.deleteDoc(ref).catch(function (error) {
          if (error && error.code === 'not-found') return null;
          throw error;
        });
      }
      return m.db.setDoc(ref, {
        text: clean,
        updatedAt: m.db.serverTimestamp(),
        updatedBy: uid
      });
    });
  }

  /* ===== Избранное ===== */
  // Личное приватное хранилище: saved/{uid} (документ-владелец) и
  // saved/{uid}/items/{itemId} (снимки сообщений и заметки).
  // Доступ есть только у владельца: правила Firestore не пускают
  // ни других пользователей, ни администраторов.

  var SAVED_TEXT_MAX = 4000;
  var SAVED_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

  function savedText(value, max) {
    return String(value == null ? '' : value).slice(0, max);
  }

  function savedDate(value) {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    if (typeof value.toDate === 'function') {
      var fromTs = value.toDate();
      return fromTs instanceof Date && !isNaN(fromTs.getTime()) ? fromTs : null;
    }
    if (typeof value === 'number' || typeof value === 'string') {
      var parsed = new Date(value);
      return isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
  }

  function savedInvalid() {
    return codedError('app/saved-invalid', 'Не удалось сохранить в «Избранное». Обновите страницу и попробуйте ещё раз.');
  }

  // Снимок вложения для «Избранного»: для файлов из Firestore храним
  // только ссылку на uploads/{uploadId} (uploadId совпадает с id сообщения),
  // для стикера — короткое описание, как в самом сообщении.
  function savedAttachmentSnapshot(src, messageId) {
    if (src == null) return null;
    if (typeof src !== 'object' || Array.isArray(src)) throw savedInvalid();
    var kind = String(src.kind || '');
    if (kind === 'sticker') {
      try {
        return stickerAttachment(src);
      } catch (error) {
        throw savedInvalid();
      }
    }
    if (kind !== 'image' && kind !== 'file' && kind !== 'voice' && kind !== 'video') throw savedInvalid();
    var uploadId = String(src.uploadId || '');
    if (src.storage !== 'firestore' || !SAVED_ID_RE.test(uploadId) || uploadId !== messageId) throw savedInvalid();
    var name = savedText(src.name, 180).trim() || 'Файл';
    var size = Number(src.size);
    if (!isFinite(size) || Math.floor(size) !== size || size < 0 || size > MAX_FILE_SIZE) throw savedInvalid();
    var chunks = Number(src.chunks);
    if (!isFinite(chunks) || Math.floor(chunks) !== chunks || chunks < 0 || chunks > MAX_CHUNKS) throw savedInvalid();
    var snapshot = {
      storage: 'firestore',
      uploadId: uploadId,
      name: name,
      size: size,
      contentType: savedText(src.contentType || 'application/octet-stream', 120),
      kind: kind,
      chunks: chunks
    };
    if (kind === 'voice' || kind === 'video') {
      var duration = Number(src.duration);
      if (!isFinite(duration) || duration < 0) duration = 0;
      snapshot.duration = Math.min(600, Math.round(duration * 10) / 10);
    }
    if (src.iv && typeof src.iv === 'string') {
      if (!/^[A-Za-z0-9+/]+=*$/.test(src.iv) || src.iv.length > 64) throw savedInvalid();
      snapshot.iv = src.iv;
      snapshot.encrypted = true;
      snapshot.keyEpoch = Number(src.keyEpoch || src._keyEpoch) || 1;
      var encSize = Number(src._encSize);
      if (isFinite(encSize) && encSize > 0) snapshot._encSize = encSize;
    }
    return snapshot;
  }

  function watchSaved(onData, onError) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var ref = m.db.collection(db, 'saved', uid, 'items');
      var q = m.db.query(ref, m.db.orderBy('savedAt', 'desc'), m.db.limit(200));
      var seq = 0;
      return m.db.onSnapshot(q, function (snap) {
        var mySeq = ++seq;
        var rawItems = snap.docs.map(mapDoc);
        Promise.all(rawItems.map(function (item) {
          return decryptSavedRow(item).catch(function () { return lockedSavedRow(item); });
        })).then(function (items) {
          if (mySeq !== seq) return;
          try { onData(items, snap.metadata); } catch (error) { console.error(error); }
        }).catch(function (error) {
          console.error(error);
        });
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function createSavedItem(input) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var src = input || {};
      var kind = src.kind === 'note' ? 'note' : (src.kind === 'message' ? 'message' : '');
      if (!kind) return Promise.reject(savedInvalid());
      var profile = currentProfile || {};
      var plain;
      if (kind === 'note') {
        var noteText = savedText(src.text, SAVED_TEXT_MAX + 1).trim();
        if (!noteText) return Promise.reject(codedError('app/saved-note-empty', 'Введите текст заметки.'));
        if (noteText.length > SAVED_TEXT_MAX) {
          return Promise.reject(codedError('app/saved-note-long', 'Заметка получилась слишком длинной — до 4000 символов.'));
        }
        plain = {
          ownerUid: uid,
          kind: 'note',
          text: noteText,
          authorUid: uid,
          authorName: savedText(profile.name || src.authorName || 'Участник', 80).trim() || 'Участник',
          chatId: '',
          chatType: '',
          chatTitle: '',
          messageId: '',
          sourceCreatedAt: new Date(),
          attachment: null
        };
      } else {
        var chatId = String(src.chatId || '').trim();
        var messageId = String(src.messageId || '').trim();
        if (!SAVED_ID_RE.test(chatId) || !SAVED_ID_RE.test(messageId)) return Promise.reject(savedInvalid());
        var messageText = savedText(src.text, SAVED_TEXT_MAX);
        var attachment = savedAttachmentSnapshot(src.attachment == null ? null : src.attachment, messageId);
        if (!messageText && !attachment) return Promise.reject(savedInvalid());
        var authorUid = savedText(src.authorUid, 128).trim();
        if (!authorUid) return Promise.reject(savedInvalid());
        plain = {
          ownerUid: uid,
          kind: 'message',
          text: messageText,
          authorUid: authorUid,
          authorName: savedText(src.authorName, 80).trim() || 'Участник',
          chatId: chatId,
          chatType: src.chatType === 'group' ? 'group' : 'direct',
          chatTitle: savedText(src.chatTitle, 80).trim(),
          messageId: messageId,
          sourceCreatedAt: savedDate(src.sourceCreatedAt) || new Date(),
          attachment: attachment
        };
      }

      function writeSaved(docData) {
        var itemRef = m.db.doc(m.db.collection(db, 'saved', uid, 'items'));
        var ownerRef = m.db.doc(db, 'saved', uid);
        var batch = m.db.writeBatch(db);
        batch.set(itemRef, docData);
        batch.set(ownerRef, { ownerUid: uid, updatedAt: m.db.serverTimestamp() });
        return batch.commit().then(function () { return itemRef.id; });
      }

      var shouldEncrypt = !!(Crypto && Crypto.supported);
      if (!shouldEncrypt) {
        return writeSaved(Object.assign({}, plain, { savedAt: m.db.serverTimestamp() }));
      }
      if (cryptoState.status !== 'ready' || !savedAesKey) {
        return Promise.reject(codedError('app/crypto-locked', 'Сейчас это действие недоступно. Попробуйте позже.'));
      }

      var prep = Promise.resolve();
      if (kind === 'message' && plain.attachment && plain.attachment.iv) {
        var keyChatId = String(src.chatId || '').trim();
        var keyEpoch = Number(plain.attachment.keyEpoch) || 1;
        prep = getChatKeyRawB64(keyChatId, keyEpoch).then(function (rawB64) {
          plain.attachment.keyRaw = rawB64;
        });
      }
      return prep.then(function () {
        return Crypto.encryptJson(savedAesKey, {
          v: 1,
          text: plain.text,
          authorName: plain.authorName,
          chatTitle: plain.chatTitle,
          attachment: plain.attachment
        });
      }).then(function (enc) {
        return writeSaved({
          ownerUid: uid,
          kind: plain.kind,
          text: '',
          authorUid: plain.authorUid,
          authorName: '',
          chatId: plain.chatId,
          chatType: plain.chatType,
          chatTitle: '',
          messageId: plain.messageId,
          sourceCreatedAt: plain.sourceCreatedAt,
          attachment: savedAttachmentStub(plain.attachment, true),
          savedAt: m.db.serverTimestamp(),
          encrypted: true,
          enc: enc
        });
      });
    });
  }

  function deleteSavedItem(itemId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(itemId || '').trim();
      if (!SAVED_ID_RE.test(id)) {
        return Promise.reject(codedError('app/saved-not-found', 'Запись не найдена — возможно, она уже удалена.'));
      }
      return m.db.deleteDoc(m.db.doc(db, 'saved', uid, 'items', id)).catch(function (error) {
        if (error && error.code === 'not-found') return null;
        throw error;
      });
    });
  }

  function clearSaved() {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var col = m.db.collection(db, 'saved', uid, 'items');
      function next(total) {
        return m.db.getDocs(m.db.query(col, m.db.limit(400))).then(function (snap) {
          var docs = snap.docs || [];
          if (!docs.length) return total;
          var batch = m.db.writeBatch(db);
          docs.forEach(function (docSnap) { batch.delete(docSnap.ref); });
          return batch.commit().then(function () {
            return docs.length === 400 ? next(total + docs.length) : total + docs.length;
          });
        });
      }
      return next(0);
    });
  }

  /* ===== Звонки один на один (сигналинг WebRTC) ===== */

  var CALL_MAX_CANDIDATES = 128;

  function normalizeCall(call) {
    if (!call) return null;
    if (typeof call.chatId !== 'string') call.chatId = '';
    if (typeof call.callerId !== 'string') call.callerId = '';
    if (typeof call.calleeId !== 'string') call.calleeId = '';
    if (call.kind !== 'audio' && call.kind !== 'video') call.kind = 'audio';
    if (typeof call.status !== 'string') call.status = 'ringing';
    if (typeof call.endedBy !== 'string') call.endedBy = '';
    if (!Array.isArray(call.callerCandidates)) call.callerCandidates = [];
    if (!Array.isArray(call.calleeCandidates)) call.calleeCandidates = [];
    if (typeof call.answer === 'undefined') call.answer = null;
    if (typeof call.answeredAt === 'undefined') call.answeredAt = null;
    if (typeof call.endedAt === 'undefined') call.endedAt = null;
    return call;
  }

  function cleanCallSdp(raw, type) {
    if (!raw || typeof raw !== 'object' || raw.type !== type) return null;
    var sdp = String(raw.sdp || '');
    if (sdp.length < 20 || sdp.length > 120000) return null;
    return { type: type, sdp: sdp };
  }

  function cleanCallCandidates(list) {
    var source = Array.isArray(list) ? list : [list];
    var out = [];
    source.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      var candidate = String(item.candidate || '');
      if (!candidate || candidate.length > 3000) return;
      out.push({
        candidate: candidate,
        sdpMid: item.sdpMid === null || typeof item.sdpMid === 'undefined' ? null : String(item.sdpMid).slice(0, 32),
        sdpMLineIndex: typeof item.sdpMLineIndex === 'number' && isFinite(item.sdpMLineIndex) ? item.sdpMLineIndex : null,
        usernameFragment: item.usernameFragment === null || typeof item.usernameFragment === 'undefined'
          ? null
          : String(item.usernameFragment).slice(0, 128)
      });
    });
    return out.length > CALL_MAX_CANDIDATES ? out.slice(0, CALL_MAX_CANDIDATES) : out;
  }

  // Входящие звонки: слушаем только документы, адресованные uid
  // (правила разрешают list только при фильтре calleeId == request.auth.uid).
  // Статус проверяем на клиенте, чтобы не требовался составной индекс.
  function watchIncomingCalls(uid, onData, onError) {
    return requireSdk().then(function (m) {
      var target = String(uid || requireUid()).trim();
      if (!target) throw codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      var callsRef = m.db.collection(db, 'calls');
      var q = m.db.query(callsRef, m.db.where('calleeId', '==', target));
      return m.db.onSnapshot(q, function (snap) {
        var calls = snap.docs
          .map(function (docSnap) { return normalizeCall(mapDoc(docSnap)); })
          .filter(function (call) { return call && call.status === 'ringing'; });
        calls.sort(function (a, b) { return timestampMs(b.createdAt) - timestampMs(a.createdAt); });
        emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        try { onData(calls, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function watchCall(callId, onData, onError) {
    return requireSdk().then(function (m) {
      var id = String(callId || '').trim();
      if (!id) throw codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      var ref = m.db.doc(db, 'calls', id);
      return m.db.onSnapshot(ref, function (snap) {
        var call = snap.exists() ? normalizeCall(mapDoc(snap)) : null;
        try { onData(call, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function createCall(input) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var src = input || {};
      var chatId = String(src.chatId || '').trim();
      var calleeId = String(src.calleeId || '').trim();
      var kind = src.kind === 'video' ? 'video' : (src.kind === 'audio' ? 'audio' : '');
      var offer = cleanCallSdp(src.offer, 'offer');
      if (!kind || !offer || !chatId || !calleeId || calleeId === uid) {
        throw codedError('app/call-invalid', 'Не удалось начать звонок. Обновите страницу и попробуйте снова.');
      }
      var callRef = m.db.doc(m.db.collection(db, 'calls'));
      return assertNotRestricted(m, uid, true).then(function () {
        return m.db.setDoc(callRef, {
          chatId: chatId,
          callerId: uid,
          calleeId: calleeId,
          kind: kind,
          status: 'ringing',
          offer: offer,
          answer: null,
          callerCandidates: [],
          calleeCandidates: [],
          createdAt: m.db.serverTimestamp(),
          updatedAt: m.db.serverTimestamp(),
          answeredAt: null,
          endedAt: null,
          endedBy: ''
        });
      }).then(function () {
        return callRef.id;
      });
    });
  }

  function acceptCall(callId, answer) {
    return requireSdk().then(function (m) {
      requireUid();
      var id = String(callId || '').trim();
      if (!id) throw codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      var cleanAnswer = cleanCallSdp(answer, 'answer');
      if (!cleanAnswer) throw codedError('app/call-invalid', 'Не удалось принять звонок. Попробуйте ещё раз.');
      return m.db.updateDoc(m.db.doc(db, 'calls', id), {
        answer: cleanAnswer,
        status: 'accepted',
        answeredAt: m.db.serverTimestamp(),
        updatedAt: m.db.serverTimestamp()
      }).then(function () { return true; });
    });
  }

  function finishCall(callId, outcome) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(callId || '').trim();
      var next = String(outcome || '').trim();
      if (!id) throw codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      if (['cancelled', 'ended', 'declined', 'busy', 'missed'].indexOf(next) === -1) {
        throw codedError('app/call-invalid', 'Не удалось завершить звонок.');
      }
      return m.db.updateDoc(m.db.doc(db, 'calls', id), {
        status: next,
        endedAt: m.db.serverTimestamp(),
        endedBy: uid,
        updatedAt: m.db.serverTimestamp()
      }).then(function () { return true; });
    });
  }

  function addCallCandidates(callId, side, candidates) {
    return requireSdk().then(function (m) {
      requireUid();
      var id = String(callId || '').trim();
      var field = side === 'caller' ? 'callerCandidates' : (side === 'callee' ? 'calleeCandidates' : '');
      if (!id || !field) throw codedError('app/call-invalid', 'Не удалось отправить данные звонка.');
      var clean = cleanCallCandidates(candidates);
      if (!clean.length) return 0;
      var patch = { updatedAt: m.db.serverTimestamp() };
      patch[field] = m.db.arrayUnion.apply(m.db, clean);
      return m.db.updateDoc(m.db.doc(db, 'calls', id), patch).then(function () { return clean.length; });
    });
  }

  function deleteCall(callId) {
    return requireSdk().then(function (m) {
      requireUid();
      var id = String(callId || '').trim();
      if (!id) return true;
      return m.db.deleteDoc(m.db.doc(db, 'calls', id)).catch(function (error) {
        if (error && (error.code === 'not-found' || String(error.code || '').indexOf('not-found') !== -1)) return null;
        throw error;
      }).then(function () { return true; });
    });
  }

  /* ===== Групповые звонки (сигналинг WebRTC, mesh) ===== */
  // Один активный звонок на групповой чат: groupCalls/{chatId}.
  // Присутствие: groupCalls/{chatId}/participants/{uid} (пульс ~10 с).
  // Сигналы: groupCalls/{chatId}/signals/{from}__{to} — пишет только автор
  // (from == request.auth.uid), получатель слушает свои входящие (to == uid).
  // Роль в паре детерминирована: offerer — uid с меньшим лексикографическим
  // значением, answerer — с большим. Звук и видео идут напрямую (P2P mesh).

  var GROUP_SIGNAL_NONCE_RE = /^[A-Za-z0-9_-]{8,64}$/;

  function cleanGroupSignalNonce(value) {
    var nonce = String(value || '').trim();
    return GROUP_SIGNAL_NONCE_RE.test(nonce) ? nonce : '';
  }

  function normalizeGroupCall(raw) {
    if (!raw) return null;
    var call = raw;
    if (typeof call.chatId !== 'string') call.chatId = '';
    if (typeof call.callerId !== 'string') call.callerId = '';
    if (call.kind !== 'audio' && call.kind !== 'video') call.kind = 'audio';
    if (call.status !== 'active' && call.status !== 'ended') call.status = 'ended';
    if (!Array.isArray(call.members)) call.members = [];
    if (typeof call.endedBy !== 'string') call.endedBy = '';
    if (typeof call.endedAt === 'undefined') call.endedAt = null;
    return call;
  }

  function normalizeGroupParticipant(raw) {
    if (!raw) return null;
    var item = raw;
    if (typeof item.uid !== 'string') item.uid = '';
    item.muted = !!item.muted;
    item.cameraOn = !!item.cameraOn;
    if (typeof item.joinedAt === 'undefined') item.joinedAt = null;
    if (typeof item.updatedAt === 'undefined') item.updatedAt = null;
    return item;
  }

  function normalizeGroupSignal(raw) {
    if (!raw) return null;
    var sig = raw;
    if (typeof sig.from !== 'string') sig.from = '';
    if (typeof sig.to !== 'string') sig.to = '';
    if (typeof sig.nonce !== 'string') sig.nonce = '';
    if (!sig.sdp || typeof sig.sdp !== 'object') sig.sdp = null;
    if (!Array.isArray(sig.candidates)) sig.candidates = [];
    return sig;
  }

  // Активные групповые звонки в группах пользователя. Один запрос
  // с array-contains members (без составного индекса); status проверяем
  // на клиенте — завершённые звонки быстро убираются.
  function watchMyGroupCalls(uid, onData, onError) {
    return requireSdk().then(function (m) {
      var target = String(uid || requireUid()).trim();
      if (!target) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      var callsRef = m.db.collection(db, 'groupCalls');
      var q = m.db.query(callsRef, m.db.where('members', 'array-contains', target));
      return m.db.onSnapshot(q, function (snap) {
        var calls = snap.docs
          .map(function (docSnap) { return normalizeGroupCall(mapDoc(docSnap)); })
          .filter(function (call) { return call && call.status === 'active'; });
        calls.sort(function (a, b) { return timestampMs(b.createdAt) - timestampMs(a.createdAt); });
        emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        try { onData(calls, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function watchGroupCall(chatId, onData, onError) {
    return requireSdk().then(function (m) {
      var id = String(chatId || '').trim();
      if (!id) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      var ref = m.db.doc(db, 'groupCalls', id);
      return m.db.onSnapshot(ref, function (snap) {
        var call = snap.exists() ? normalizeGroupCall(mapDoc(snap)) : null;
        try { onData(call, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function watchGroupParticipants(chatId, onData, onError) {
    return requireSdk().then(function (m) {
      var id = String(chatId || '').trim();
      if (!id) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      var ref = m.db.collection(db, 'groupCalls', id, 'participants');
      return m.db.onSnapshot(ref, function (snap) {
        var list = snap.docs
          .map(function (docSnap) { return normalizeGroupParticipant(mapDoc(docSnap)); })
          .filter(Boolean);
        try { onData(list, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  // Входящие сигналы: query to == uid (правила разрешают list только для
  // своих входящих/исходящих сигналов, а после завершения — для уборки).
  function watchGroupSignals(chatId, uid, onData, onError) {
    return requireSdk().then(function (m) {
      var id = String(chatId || '').trim();
      var target = String(uid || requireUid()).trim();
      if (!id || !target) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      var ref = m.db.collection(db, 'groupCalls', id, 'signals');
      var q = m.db.query(ref, m.db.where('to', '==', target));
      return m.db.onSnapshot(q, function (snap) {
        var list = snap.docs
          .map(function (docSnap) { return normalizeGroupSignal(mapDoc(docSnap)); })
          .filter(Boolean);
        try { onData(list, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      });
    });
  }

  function ensureGroupCallChat(m, chatId, uid) {
    return m.db.getDoc(m.db.doc(db, 'chats', chatId)).then(function (chatSnap) {
      if (!chatSnap.exists()) throw codedError('app/group-call-chat', 'Групповые звонки доступны только в групповых чатах.');
      var chat = chatSnap.data() || {};
      var members = Array.isArray(chat.members) ? chat.members.filter(function (id) {
        return typeof id === 'string' && id.length > 0;
      }) : [];
      if (chat.type !== 'group' || members.indexOf(uid) === -1 || members.length < 2) {
        throw codedError('app/group-call-chat', 'Групповые звонки доступны только в групповых чатах.');
      }
      return members;
    });
  }

  function createGroupCall(input) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var src = input || {};
      var chatId = String(src.chatId || '').trim();
      var kind = src.kind === 'video' ? 'video' : (src.kind === 'audio' ? 'audio' : '');
      if (!kind || !chatId) {
        throw codedError('app/group-call-invalid', 'Не удалось начать групповой звонок. Обновите страницу и попробуйте снова.');
      }
      var callRef = m.db.doc(db, 'groupCalls', chatId);
      return assertNotRestricted(m, uid, true).then(function () {
        return ensureGroupCallChat(m, chatId, uid);
      }).then(function (members) {
        function attemptCreate(retry) {
          return m.db.runTransaction(db, function (tx) {
            return tx.get(callRef).then(function (snap) {
              if (snap.exists()) {
                var cur = snap.data() || {};
                if (cur.status === 'active') {
                  throw codedError('app/group-call-busy', 'В группе уже идёт звонок. Попробуйте присоединиться к нему.');
                }
                // Завершённый звонок, оставшийся от сбоя уборки: сначала удаляем.
                throw { __staleGroupCall: true };
              }
              tx.set(callRef, {
                chatId: chatId,
                callerId: uid,
                kind: kind,
                status: 'active',
                members: members,
                createdAt: m.db.serverTimestamp(),
                updatedAt: m.db.serverTimestamp(),
                endedAt: null,
                endedBy: ''
              });
            });
          }).catch(function (error) {
            if (error && error.__staleGroupCall && retry) {
              return m.db.deleteDoc(callRef).catch(function () {}).then(function () {
                return attemptCreate(false);
              });
            }
            throw error;
          });
        }
        return attemptCreate(true);
      }).then(function () { return chatId; });
    });
  }

  function joinGroupCall(chatId, opts) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var src = opts || {};
      if (!id) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      var ref = m.db.doc(db, 'groupCalls', id, 'participants', uid);
      return assertNotRestricted(m, uid, true).then(function () {
        return m.db.setDoc(ref, {
          uid: uid,
          muted: !!src.muted,
          cameraOn: !!src.cameraOn,
          joinedAt: m.db.serverTimestamp(),
          updatedAt: m.db.serverTimestamp()
        });
      }).then(function () { return true; });
    });
  }

  // Пульс присутствия и смена состояния микрофона/камеры своей записи.
  function updateGroupParticipant(chatId, patch) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var src = patch || {};
      if (!id) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      return m.db.updateDoc(m.db.doc(db, 'groupCalls', id, 'participants', uid), {
        muted: !!src.muted,
        cameraOn: !!src.cameraOn,
        updatedAt: m.db.serverTimestamp()
      }).then(function () { return true; });
    });
  }

  // Выход из звонка: убираем запись присутствия и свои исходящие сигналы.
  // Ошибки «уже удалено / звонок уже завершён» не мешают выходу.
  function leaveGroupCall(chatId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(chatId || '').trim();
      if (!id) return true;
      var signalsRef = m.db.collection(db, 'groupCalls', id, 'signals');
      var mySignals = m.db.query(signalsRef, m.db.where('from', '==', uid));
      function swallow() { return null; }
      return m.db.getDocs(mySignals).then(function (snap) {
        return Promise.all(snap.docs.map(function (d) { return m.db.deleteDoc(d.ref).catch(swallow); }));
      }).catch(swallow).then(function () {
        return m.db.deleteDoc(m.db.doc(db, 'groupCalls', id, 'participants', uid)).catch(swallow);
      }).then(function () { return true; });
    });
  }

  // Завершение звонка для всех (доступно любому участнику звонка).
  function endGroupCall(chatId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(chatId || '').trim();
      if (!id) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      return m.db.updateDoc(m.db.doc(db, 'groupCalls', id), {
        status: 'ended',
        endedAt: m.db.serverTimestamp(),
        endedBy: uid,
        updatedAt: m.db.serverTimestamp()
      }).then(function () { return true; });
    });
  }

  // Уборка завершённого звонка: сначала сигналы и участники (пока документ
  // звонка ещё существует — этого требуют правила), затем сам документ.
  function cleanupGroupCall(chatId) {
    return requireSdk().then(function (m) {
      requireUid();
      var id = String(chatId || '').trim();
      if (!id) return true;
      var callRef = m.db.doc(db, 'groupCalls', id);
      function swallow() { return null; }
      function deleteAll(ref) {
        return m.db.getDocs(ref).then(function (snap) {
          return Promise.all(snap.docs.map(function (d) { return m.db.deleteDoc(d.ref).catch(swallow); }));
        }).catch(swallow);
      }
      return deleteAll(m.db.collection(db, 'groupCalls', id, 'signals')).then(function () {
        return deleteAll(m.db.collection(db, 'groupCalls', id, 'participants'));
      }).then(function () {
        return m.db.deleteDoc(callRef).catch(swallow);
      }).then(function () { return true; });
    });
  }

  // Создание/замена своего исходящего сигнала собеседнику (offer или answer).
  // Прежний документ сигнала удаляем: правила позволяют менять только кандидатов.
  function sendGroupSignal(chatId, input) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var src = input || {};
      var to = String(src.to || '').trim();
      var nonce = cleanGroupSignalNonce(src.nonce);
      var type = src.sdp && src.sdp.type === 'answer' ? 'answer' : 'offer';
      var sdp = cleanCallSdp(src.sdp, type);
      if (!id || !to || to === uid || !nonce || !sdp) {
        throw codedError('app/group-call-invalid', 'Не удалось отправить данные звонка.');
      }
      var signalRef = m.db.doc(db, 'groupCalls', id, 'signals', uid + '__' + to);
      return m.db.deleteDoc(signalRef).catch(function () {}).then(function () {
        return m.db.setDoc(signalRef, {
          from: uid,
          to: to,
          nonce: nonce,
          sdp: sdp,
          candidates: [],
          createdAt: m.db.serverTimestamp(),
          updatedAt: m.db.serverTimestamp()
        });
      }).then(function () { return true; });
    });
  }

  function addGroupSignalCandidates(chatId, to, candidates) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var target = String(to || '').trim();
      if (!id || !target) throw codedError('app/group-call-invalid', 'Не удалось отправить данные звонка.');
      var clean = cleanCallCandidates(candidates);
      if (!clean.length) return 0;
      var signalRef = m.db.doc(db, 'groupCalls', id, 'signals', uid + '__' + target);
      return m.db.updateDoc(signalRef, {
        candidates: m.db.arrayUnion.apply(m.db, clean),
        updatedAt: m.db.serverTimestamp()
      }).then(function () { return clean.length; });
    });
  }

  // Удаление своего исходящего сигнала собеседнику (он вышел из звонка
  // или перезашёл — старый сигнал больше не нужен). Ошибки не мешают.
  function deleteGroupSignal(chatId, to) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var target = String(to || '').trim();
      if (!id || !target || target === uid) return true;
      var signalRef = m.db.doc(db, 'groupCalls', id, 'signals', uid + '__' + target);
      return m.db.deleteDoc(signalRef).then(function () { return true; }, function () { return true; });
    });
  }

  /* ===== Автоочистка старых звонков ===== */

  var CALL_CLEANUP_AGE_MS = 24 * 60 * 60 * 1000;
  var CALL_TERMINAL_STATUSES = ['ended', 'declined', 'busy', 'cancelled', 'missed'];

  function fetchCallsForUser(m, uid) {
    var col = m.db.collection(db, 'calls');
    var queries = [
      m.db.query(col, m.db.where('calleeId', '==', uid)),
      m.db.query(col, m.db.where('callerId', '==', uid))
    ];
    return Promise.all(queries.map(function (query) {
      return m.db.getDocs(query).then(function (snap) {
        return snap.docs || [];
      }, function () { return []; });
    })).then(function (groups) {
      var seen = {};
      var list = [];
      groups.forEach(function (docs) {
        docs.forEach(function (docSnap) {
          if (seen[docSnap.id]) return;
          seen[docSnap.id] = true;
          list.push({ id: docSnap.id, ref: docSnap.ref, data: docSnap.data() || {} });
        });
      });
      return list;
    });
  }

  // Удаляет только старые завершённые звонки (ended/cancelled/declined/busy/missed).
  // Активные и недавние звонки не трогаем.
  function cleanupOldCalls(maxAgeMs) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var age = Number(maxAgeMs) > 0 ? Number(maxAgeMs) : CALL_CLEANUP_AGE_MS;
      var threshold = Date.now() - age;
      return fetchCallsForUser(m, uid).then(function (list) {
        var stale = list.filter(function (item) {
          var data = item.data || {};
          if (CALL_TERMINAL_STATUSES.indexOf(data.status) === -1) return false;
          var stamp = timestampMs(data.endedAt || data.updatedAt || data.createdAt);
          return stamp > 0 && stamp <= threshold;
        });
        var count = 0;
        var chain = Promise.resolve();
        stale.forEach(function (item) {
          chain = chain.then(function () {
            return m.db.deleteDoc(item.ref).then(function () { count += 1; }, function () {});
          });
        });
        return chain.then(function () { return count; });
      });
    });
  }

  // Удаляет старые завершённые групповые звонки вместе с сигналами и присутствием.
  function cleanupOldGroupCalls(maxAgeMs) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var age = Number(maxAgeMs) > 0 ? Number(maxAgeMs) : CALL_CLEANUP_AGE_MS;
      var threshold = Date.now() - age;
      var col = m.db.collection(db, 'groupCalls');
      var query = m.db.query(col, m.db.where('members', 'array-contains', uid));
      return m.db.getDocs(query).then(function (snap) {
        var stale = (snap.docs || []).filter(function (docSnap) {
          var data = docSnap.data() || {};
          if (data.status !== 'ended') return false;
          var stamp = timestampMs(data.endedAt || data.updatedAt || data.createdAt);
          return stamp > 0 && stamp <= threshold;
        });
        var count = 0;
        var chain = Promise.resolve();
        stale.forEach(function (docSnap) {
          chain = chain.then(function () {
            return cleanupGroupCall(docSnap.id).then(function () { count += 1; }, function () {});
          });
        });
        return chain.then(function () { return count; });
      }).catch(function () { return 0; });
    });
  }

  /* ===== Удаление аккаунта (клиентская очистка на Spark) ===== */

  function accountSwallow(promise) {
    return Promise.resolve(promise).catch(function (error) {
      if (typeof console !== 'undefined' && console.warn) console.warn('account cleanup step skipped', error && error.code ? error.code : error);
      return null;
    });
  }

  function deleteDocsInBatches(m, docs) {
    var chains = [];
    for (var i = 0; i < docs.length; i += 400) {
      (function (chunk) {
        chains.push(function () {
          var batch = m.db.writeBatch(db);
          chunk.forEach(function (docSnap) { batch.delete(docSnap.ref); });
          return batch.commit();
        });
      })(docs.slice(i, i + 400));
    }
    return chains.reduce(function (chain, step) {
      return chain.then(step);
    }, Promise.resolve());
  }

  function cleanupAccountChat(m, uid, chatDoc) {
    var chatId = chatDoc.id;
    var chat = chatDoc.data() || {};
    var chatRef = chatDoc.ref;
    if (chat.type === 'group' && chat.createdBy === uid) {
      return accountSwallow(deleteGroupData(m, chatId));
    }
    var messagesRef = m.db.collection(db, 'chats', chatId, 'messages');
    var chatUpdate = {};
    return m.db.getDocs(messagesRef).then(function (snap) {
      var chain = Promise.resolve();
      (snap.docs || []).forEach(function (msgDoc) {
        var message = msgDoc.data() || {};
        var isOwn = message.senderId === uid;
        var hasOwnVote = !!(message.poll && message.poll.votes && typeof message.poll.votes === 'object'
          && Object.prototype.hasOwnProperty.call(message.poll.votes, uid));
        if (!isOwn && !hasOwnVote) return;
        chain = chain.then(function () {
          if (isOwn) {
            return accountSwallow(cleanupMessageAttachments(m, message)).then(function () {
              return m.db.deleteDoc(msgDoc.ref).catch(function () {
                var patch = {
                  text: '',
                  attachment: null,
                  deleted: true,
                  deletedAt: m.db.serverTimestamp(),
                  reactions: {}
                };
                patch.poll = m.db.deleteField();
                patch.attachments = m.db.deleteField();
                patch.attachment2 = m.db.deleteField();
                patch.enc = m.db.deleteField();
                patch.keyEpoch = m.db.deleteField();
                patch.encrypted = m.db.deleteField();
                return m.db.updateDoc(msgDoc.ref, patch).catch(function () {});
              });
            }).then(function () {
              if (chat.lastMessage && chat.lastMessage.messageId === msgDoc.id) {
                chatUpdate.lastMessage = systemLastMessage(chat.lastMessage, 'Сообщение удалено');
              }
              if (chat.pinned && chat.pinned.messageId === msgDoc.id) {
                chatUpdate.pinned = null;
              }
            });
          }
          if (hasOwnVote) {
            var nextVotes = {};
            Object.keys(message.poll.votes).forEach(function (voter) {
              if (voter !== uid) nextVotes[voter] = message.poll.votes[voter];
            });
            var nextPoll = Object.assign({}, message.poll, { votes: nextVotes });
            return m.db.updateDoc(msgDoc.ref, { poll: nextPoll }).catch(function () {});
          }
          return null;
        });
      });
      return chain;
    }).then(function () {
      if (!Object.keys(chatUpdate).length) return null;
      return chatRef && m.db.updateDoc(chatRef, chatUpdate).catch(function () {});
    }).then(function () {
      var leaveUpdate = {
        members: m.db.arrayRemove(uid),
        admins: m.db.arrayRemove(uid),
        updatedAt: m.db.serverTimestamp()
      };
      leaveUpdate['unread.' + uid] = m.db.deleteField();
      leaveUpdate['reads.' + uid] = m.db.deleteField();
      leaveUpdate['typing.' + uid] = m.db.deleteField();
      var rawChat = Object.assign({ id: chatId }, chat);
      var members = Array.isArray(chat.members) ? chat.members : [];
      var newMembers = members.filter(function (memberId) { return memberId !== uid; });
      return rotateChatMembers(m, rawChat, newMembers, leaveUpdate).catch(function () {
        return m.db.updateDoc(chatRef, leaveUpdate);
      }).catch(function () {});
    });
  }

  function deleteAccount() {
    return requireSdk().then(function (m) {
      var user = currentUser || (auth && auth.currentUser);
      if (!user) {
        return Promise.reject(codedError('app/auth-required', 'Войдите в аккаунт, чтобы удалить его.'));
      }
      var uid = user.uid;
      var profile = currentProfile || {};
      var nickname = String(profile.nickname || '').trim();

      var chatsRef = m.db.collection(db, 'chats');
      var chatsQuery = m.db.query(chatsRef, m.db.where('members', 'array-contains', uid));

      return accountSwallow(m.db.getDocs(chatsQuery).then(function (snap) {
        var chain = Promise.resolve();
        (snap.docs || []).forEach(function (chatDoc) {
          chain = chain.then(function () {
            return cleanupAccountChat(m, uid, chatDoc);
          });
        });
        return chain;
      })).then(function () {
        // Избранное: записи и документ-владелец.
        return accountSwallow(clearSaved());
      }).then(function () {
        return accountSwallow(m.db.deleteDoc(m.db.doc(db, 'saved', uid)));
      }).then(function () {
        // Назначения ролей (сами роли — общие, их не удаляем).
        return accountSwallow(m.db.deleteDoc(m.db.doc(db, 'userRoles', uid)));
      }).then(function () {
        if (!nickname) return null;
        return accountSwallow(m.db.deleteDoc(m.db.doc(db, 'nicknames', nickname)));
      }).then(function () {
        // Свои жалобы.
        var reportsRef = m.db.collection(db, 'reports');
        var reportsQuery = m.db.query(reportsRef, m.db.where('reporterUid', '==', uid));
        return accountSwallow(m.db.getDocs(reportsQuery).then(function (snap) {
          var docs = snap.docs || [];
          var chain = Promise.resolve();
          docs.forEach(function (docSnap) {
            chain = chain.then(function () {
              return accountSwallow(m.db.deleteDoc(docSnap.ref));
            });
          });
          return chain;
        }));
      }).then(function () {
        // Личные звонки: завершаем активные и удаляем все свои документы.
        return accountSwallow(fetchCallsForUser(m, uid).then(function (list) {
          var chain = Promise.resolve();
          list.forEach(function (item) {
            chain = chain.then(function () {
              var data = item.data || {};
              var finishPatch = null;
              if (data.status === 'accepted') {
                finishPatch = {
                  status: 'ended',
                  endedAt: m.db.serverTimestamp(),
                  endedBy: uid,
                  updatedAt: m.db.serverTimestamp()
                };
              } else if (data.status === 'ringing') {
                finishPatch = {
                  status: data.callerId === uid ? 'cancelled' : 'declined',
                  endedAt: m.db.serverTimestamp(),
                  endedBy: uid,
                  updatedAt: m.db.serverTimestamp()
                };
              }
              var step = finishPatch ? m.db.updateDoc(item.ref, finishPatch).catch(function () {}) : Promise.resolve();
              return step.then(function () {
                return m.db.deleteDoc(item.ref).catch(function () {});
              });
            });
          });
          return chain;
        }));
      }).then(function () {
        // Групповые звонки: завершаем активные и убираем документы/сигналы/присутствие.
        var gcRef = m.db.collection(db, 'groupCalls');
        var gcQuery = m.db.query(gcRef, m.db.where('members', 'array-contains', uid));
        return accountSwallow(m.db.getDocs(gcQuery).then(function (snap) {
          var chain = Promise.resolve();
          (snap.docs || []).forEach(function (docSnap) {
            chain = chain.then(function () {
              var data = docSnap.data() || {};
              var step = Promise.resolve();
              if (data.status === 'active') {
                step = m.db.updateDoc(docSnap.ref, {
                  status: 'ended',
                  endedAt: m.db.serverTimestamp(),
                  endedBy: uid,
                  updatedAt: m.db.serverTimestamp()
                }).catch(function () {});
              }
              return step.then(function () {
                return cleanupGroupCall(docSnap.id).catch(function () {});
              });
            });
          });
          return chain;
        }));
      }).then(function () {
        return accountSwallow(m.db.deleteDoc(m.db.doc(db, 'users', uid, 'private', 'encryption')));
      }).then(function () {
        return accountSwallow(m.db.deleteDoc(m.db.doc(db, 'users', uid)));
      }).then(function () {
        return m.auth.deleteUser(user);
      }).then(function () {
        if (Crypto && typeof Crypto.localDelete === 'function') {
          return Crypto.localDelete(cryptoId(uid)).catch(function () { return null; });
        }
        return null;
      }).then(function () {
        currentProfile = null;
        clearAttachmentUrls();
        resetCryptoSession();
        return true;
      });
    });
  }

  /* ===== Errors ===== */

  function errorText(error) {
    var raw = error && (error.code || error.message) ? String(error.code || error.message) : '';
    var messages = [
      ['app/sdk-timeout', 'Сервис долго не отвечает. Проверьте подключение к интернету и нажмите «Попробовать снова».'],
      ['dynamically imported module', 'Не удалось загрузить приложение. Проверьте подключение к интернету и нажмите «Попробовать снова».'],
      ['Importing a module script failed', 'Не удалось загрузить приложение. Проверьте подключение к интернету и нажмите «Попробовать снова».'],
      ['app/auth-timeout', 'Сервис не ответил вовремя. Проверьте подключение к интернету и нажмите «Попробовать снова».'],
      ['app/boot-timeout', 'Приложение не смогло вовремя запуститься. Проверьте подключение к интернету и нажмите «Попробовать снова».'],
      ['app/profile-timeout', 'Профиль не загрузился вовремя. Проверьте подключение к интернету.'],
      ['app/file-too-large', 'Файл больше 20 МБ. Выберите файл поменьше.'],
      ['app/crypto-unsupported', 'Сейчас это действие недоступно в этом браузере. Откройте Илюстограм в современном браузере.'],
      ['app/crypto-locked', 'Сейчас это действие недоступно. Попробуйте позже.'],
      ['app/crypto-key-missing', 'Сообщения этого чата сейчас недоступны. Попробуйте обновить страницу.'],
      ['app/crypto-bad-secret', 'Неверный пароль.'],
      ['crypto/decrypt-failed', 'Не удалось открыть данные. Возможно, они устарели — обновите страницу.'],
      ['crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве. Обновите страницу.'],
      ['crypto/bad-secret', 'Неверный пароль.'],
      ['crypto/backup-invalid', 'Не удалось подготовить данные на этом устройстве.'],
      ['app/name-invalid', 'Имя должно быть от 2 до 40 символов.'],
      ['app/nickname-invalid', 'Никнейм — от 3 до 20 символов: латинские буквы, цифры и _, начинается с буквы.'],
      ['app/nickname-taken', 'Этот никнейм уже занят. Придумайте другой.'],
      ['app/nickname-required', 'Придумайте никнейм, чтобы вас могли найти.'],
      ['app/attachment-missing', 'Не удалось загрузить вложение. Попробуйте открыть чат заново.'],
      ['app/attachment-timeout', 'Вложение не загрузилось вовремя. Проверьте интернет и нажмите на карточку, чтобы повторить.'],
      ['app/avatar-image', 'Для аватара выберите изображение.'],
      ['app/avatar-read', 'Не удалось обработать изображение. Попробуйте другое фото.'],
      ['app/sticker-invalid', 'Не удалось отправить стикер. Обновите страницу и попробуйте снова.'],
      ['app/sticker-pack-title', 'Введите название коллекции стикеров.'],
      ['app/sticker-pack-empty', 'Добавьте хотя бы один стикер.'],
      ['app/sticker-pack-many', 'В одной коллекции может быть не больше 24 стикеров.'],
      ['app/sticker-pack-large', 'Коллекция слишком большая для Firestore. Уменьшите картинки или уберите часть стикеров.'],
      ['app/sticker-pack-missing', 'Коллекция не найдена — возможно, она уже удалена.'],
      ['app/role-name', 'Название роли — от 2 до 24 символов.'],
      ['app/role-name-taken', 'Роль с таким названием уже есть.'],
      ['app/role-color', 'Выберите цвет роли.'],
      ['app/role-not-found', 'Роль не найдена — возможно, она уже удалена.'],
      ['app/role-limit', 'У одного пользователя может быть не больше 20 ролей.'],
      ['app/user-missing', 'Пользователь не найден.'],
      ['app/report-invalid', 'Не удалось отправить жалобу. Откройте чат заново и попробуйте ещё раз.'],
      ['app/report-reason', 'Выберите причину жалобы.'],
      ['app/report-status', 'Не удалось изменить статус жалобы.'],
      ['app/muted', 'Действует мут: отправка сообщений ограничена.'],
      ['app/banned', 'Действует бан: отправка сообщений и создание чатов ограничены.'],
      ['app/punishment-target', 'Пользователь не найден.'],
      ['app/punishment-admin', 'Администратора нельзя наказать.'],
      ['app/punishment-type', 'Выберите тип наказания.'],
      ['app/punishment-duration', 'Выберите срок наказания.'],
      ['app/punishment-report', 'Наказание выдаётся только по жалобе. Откройте жалобу заново.'],
      ['app/punishment-invalid', 'Не удалось сохранить наказание. Проверьте данные и попробуйте снова.'],
      ['app/saved-invalid', 'Не удалось сохранить в «Избранное». Обновите страницу и попробуйте ещё раз.'],
      ['app/saved-note-empty', 'Введите текст заметки.'],
      ['app/saved-note-long', 'Заметка получилась слишком длинной — до 4000 символов.'],
      ['app/saved-not-found', 'Запись не найдена — возможно, она уже удалена.'],
      ['app/sticker-media-missing', 'Этот стикер больше недоступен.'],
      ['app/sticker-media-timeout', 'Стикер не загрузился вовремя. Проверьте подключение к интернету и попробуйте снова.'],
      ['app/sticker-video-invalid', 'Не удалось сохранить видео-стикер. Попробуйте другое видео.'],
      ['app/sticker-video-large', 'Видео-стикер получился слишком большим. Попробуйте видео покороче.'],
      ['app/sticker-video-type', 'Этот формат видео не поддерживается. Подойдёт MP4 или WebM.'],
      ['app/admin-only', 'Это действие доступно только администраторам.'],
      ['app/recording-too-large', 'Запись получилась слишком большой. Попробуйте покороче.'],
      ['app/message-missing', 'Сообщение не найдено или уже удалено.'],
      ['app/message-forbidden', 'Это действие с сообщением недоступно.'],
      ['app/message-empty', 'Текст сообщения не может быть пустым.'],
      ['app/reaction-invalid', 'Не удалось поставить реакцию. Обновите страницу.'],
      ['app/group-title', 'Введите название группы (до 60 символов).'],
      ['app/group-description', 'Описание группы — не длиннее 300 символов.'],
      ['app/group-photo', 'Не удалось сохранить фото группы. Выберите другое изображение.'],
      ['app/group-empty', 'Нет изменений для сохранения.'],
      ['app/group-not-found', 'Группа не найдена — возможно, она уже удалена.'],
      ['app/group-forbidden', 'Это действие доступно только создателю группы.'],
      ['app/group-member', 'Не удалось изменить участников группы.'],
      ['app/group-admin', 'Назначать администраторов может только создатель группы.'],
      ['app/group-full', 'В группе уже 50 участников — больше добавить нельзя.'],
      ['app/call-invalid', 'Не удалось начать звонок. Обновите страницу и попробуйте снова.'],
      ['app/call-chat', 'Звонки доступны только в личных чатах.'],
      ['app/call-ended', 'Звонок уже завершён.'],
      ['app/call-not-found', 'Звонок не найден или уже завершён.'],
      ['app/call-forbidden', 'Это действие доступно только участникам звонка.'],
      ['app/group-call-invalid', 'Не удалось выполнить действие со звонком. Попробуйте ещё раз.'],
      ['app/group-call-chat', 'Групповые звонки доступны только в групповых чатах.'],
      ['app/group-call-busy', 'В группе уже идёт звонок. Попробуйте присоединиться к нему.'],
      ['app/group-call-ended', 'Звонок уже завершён.'],
      ['app/group-call-not-found', 'Звонок не найден или уже завершён.'],
      ['app/group-call-forbidden', 'Это действие доступно только участникам группы.'],
      ['auth/email-already-in-use', 'Этот email уже зарегистрирован. Войдите или восстановите пароль.'],
      ['auth/api-key-not-valid', 'Вход временно недоступен. Попробуйте позже.'],
      ['auth/invalid-api-key', 'Вход временно недоступен. Попробуйте позже.'],
      ['auth/configuration-not-found', 'Вход временно недоступен. Попробуйте позже.'],
      ['auth/invalid-email', 'Проверьте адрес email.'],
      ['auth/missing-email', 'Введите email.'],
      ['auth/weak-password', 'Пароль должен быть не короче 6 символов.'],
      ['auth/user-not-found', 'Аккаунт с таким email не найден.'],
      ['auth/wrong-password', 'Неверный пароль.'],
      ['auth/invalid-credential', 'Неверный email или пароль.'],
      ['auth/invalid-login-credentials', 'Неверный email или пароль.'],
      ['auth/too-many-requests', 'Слишком много попыток. Подождите несколько минут.'],
      ['auth/network-request-failed', 'Нет подключения к интернету. Проверьте соединение и попробуйте снова.'],
      ['auth/unauthorized-domain', 'Вход с этого адреса недоступен. Откройте сайт по основному адресу.'],
      ['auth/operation-not-allowed', 'Вход по email и паролю временно недоступен. Попробуйте позже.'],
      ['auth/requires-recent-login', 'Войдите заново и повторите действие.'],
      ['auth/user-disabled', 'Этот аккаунт отключён.'],
      ['permission-denied', 'Нет доступа к этому действию. Обновите страницу и попробуйте снова.'],
      ['resource-exhausted', 'Сервис временно перегружен. Попробуйте позже.'],
      ['unavailable', 'Сервис временно недоступен. Проверьте подключение к интернету.'],
      ['failed-precondition', 'Сервис ещё не готов. Попробуйте позже.'],
      ['not-found', 'Сервис временно недоступен. Попробуйте позже.']
    ];
    for (var i = 0; i < messages.length; i += 1) {
      if (raw.indexOf(messages[i][0]) !== -1) return messages[i][1];
    }
    if (error && error.message && /[А-Яа-яЁё]/.test(error.message)) return String(error.message);
    return 'Не удалось выполнить действие. Попробуйте ещё раз.';
  }

  window.AppCloud = {
    configured: configured,
    demo: false,
    maxFileSize: 20 * 1024 * 1024,
    init: init,
    onAuthChange: onAuthChange,
    onStatus: onStatus,
    signIn: signIn,
    signUp: signUp,
    signOut: signOutUser,
    resetPassword: resetPassword,
    getProfile: getProfile,
    watchUsers: watchUsers,
    watchRoles: watchRoles,
    watchUserRoles: watchUserRoles,
    saveRole: saveRole,
    deleteRole: deleteRole,
    setUserRoles: setUserRoles,
    watchReports: watchReports,
    createReport: createReport,
    updateReport: updateReport,
    deleteReport: deleteReport,
    watchMyPunishment: watchMyPunishment,
    watchPunishments: watchPunishments,
    issuePunishment: issuePunishment,
    revokePunishment: revokePunishment,
    getCryptoState: getCryptoState,
    onCryptoChange: onCryptoChange,
    watchSaved: watchSaved,
    createSavedItem: createSavedItem,
    deleteSavedItem: deleteSavedItem,
    clearSaved: clearSaved,
    watchChats: watchChats,
    watchMessages: watchMessages,
    watchIncomingCalls: watchIncomingCalls,
    watchCall: watchCall,
    createCall: createCall,
    acceptCall: acceptCall,
    finishCall: finishCall,
    addCallCandidates: addCallCandidates,
    deleteCall: deleteCall,
    watchMyGroupCalls: watchMyGroupCalls,
    watchGroupCall: watchGroupCall,
    watchGroupParticipants: watchGroupParticipants,
    watchGroupSignals: watchGroupSignals,
    createGroupCall: createGroupCall,
    joinGroupCall: joinGroupCall,
    updateGroupParticipant: updateGroupParticipant,
    leaveGroupCall: leaveGroupCall,
    endGroupCall: endGroupCall,
    cleanupGroupCall: cleanupGroupCall,
    cleanupOldCalls: cleanupOldCalls,
    cleanupOldGroupCalls: cleanupOldGroupCalls,
    deleteAccount: deleteAccount,
    sendGroupSignal: sendGroupSignal,
    addGroupSignalCandidates: addGroupSignalCandidates,
    deleteGroupSignal: deleteGroupSignal,
    getChat: getChat,
    createDirectChat: createDirectChat,
    createGroupChat: createGroupChat,
    sendMessage: sendMessage,
    votePoll: votePoll,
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
    loadAttachmentUrl: loadAttachmentUrl,
    cachedAttachmentUrl: cachedAttachmentUrl,
    loadStickerMedia: loadStickerMedia,
    cachedStickerMediaUrl: cachedStickerMediaUrl,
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
    normalizeNickname: normalizeNickname
  };
})();
