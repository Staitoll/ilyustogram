(function () {
  'use strict';

  var SDK_BASE = new URL('js/vendor/firebase/', document.baseURI).href;
  var SDK_TIMEOUT = 15000;
  var AUTH_TIMEOUT = 15000;
  var PROFILE_TIMEOUT = 10000;
  var config = window.FIREBASE_CONFIG || {};
  var configured = !!(config.apiKey && config.authDomain && config.projectId && config.appId);

  var CHUNK_SIZE = 700 * 1024;
  var MAX_CHUNKS = 32;
  var MAX_FILE_SIZE = 20 * 1024 * 1024;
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

  var authListeners = [];
  var statusListeners = [];

  // Ссылки на уже скачанные вложения (blob: URL) и идущие загрузки.
  var attachmentUrls = {};
  var attachmentPromises = {};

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

  function loadSdk() {
    if (sdk) return Promise.resolve(sdk);
    if (!configured) return Promise.reject(new Error('Firebase не настроен'));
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
    return withTimeout(request, SDK_TIMEOUT, 'app/sdk-timeout', 'Не удалось загрузить модули Firebase');
  }

  function init() {
    if (!configured) return Promise.resolve(null);
    if (initPromise) return initPromise;

    initPromise = withTimeout(loadSdk(), SDK_TIMEOUT + 1000, 'app/sdk-timeout', 'Не удалось загрузить модули Firebase').then(function (m) {
      var existing = m.app.getApps().filter(function (item) { return item.name === '[DEFAULT]'; })[0];
      app = existing || m.app.initializeApp(config);
      auth = m.auth.getAuth(app);
      db = m.db.getFirestore(app);

      var firstAuth = new Promise(function (resolve, reject) {
        var settled = false;
        m.auth.onAuthStateChanged(auth, function (user) {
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

            withTimeout(ensureProfile(user), PROFILE_TIMEOUT, 'app/profile-timeout', 'Профиль не загрузился вовремя').then(function () {
              settled = true;
              if (signupFailedUid === user.uid) { notifyAuth(null); resolve(null); return; }
              notifyAuth(user);
              resolve(user);
            }).catch(function (error) {
              emitStatus({ error: error });
              settled = true;
              if (signupFailedUid === user.uid) { notifyAuth(null); resolve(null); return; }
              notifyAuth(user);
              resolve(user);
            });
            return;
          }

          if (!user) {
            currentProfile = null;
            clearAttachmentUrls();
            notifyAuth(null);
            return;
          }

          withTimeout(ensureProfile(user), PROFILE_TIMEOUT, 'app/profile-timeout', 'Профиль не загрузился вовремя').then(function () {
            if (signupFailedUid === user.uid) return;
            notifyAuth(user);
          }).catch(function (error) {
            emitStatus({ error: error });
            if (signupFailedUid === user.uid) return;
            notifyAuth(user);
          });
        }, function (error) {
          emitStatus({ error: error });
          if (!settled) {
            settled = true;
            reject(error);
          }
        });
      });

      return withTimeout(firstAuth, AUTH_TIMEOUT, 'app/auth-timeout', 'Firebase Authentication не ответил вовремя');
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
      return m.auth.signInWithEmailAndPassword(auth, email, password);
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
          return data;
        });
        emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        try { onData(users, snap.metadata); } catch (error) { console.error(error); }
      }, function (error) {
        emitStatus({ error: error });
        if (onError) onError(error);
      });
    });
  }

  /* ===== Chats ===== */

  function watchChats(uid, onData, onError) {
    return requireSdk().then(function (m) {
      var chatsRef = m.db.collection(db, 'chats');
      var q = m.db.query(chatsRef, m.db.where('members', 'array-contains', uid));
      return m.db.onSnapshot(q, function (snap) {
        var chats = snap.docs.map(function (docSnap) { return normalizeChat(mapDoc(docSnap)); });
        emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        try { onData(chats, snap.metadata); } catch (error) { console.error(error); }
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
      return m.db.onSnapshot(q, function (snap) {
        var messages = snap.docs.map(mapDoc).reverse();
        emitStatus({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        try { onData(messages, snap.metadata); } catch (error) { console.error(error); }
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
    return chat;
  }

  function getChat(chatId) {
    return requireSdk().then(function (m) {
      return m.db.getDoc(m.db.doc(db, 'chats', chatId)).then(function (snap) {
        return snap.exists() ? normalizeChat(mapDoc(snap)) : null;
      });
    });
  }

  function createDirectChat(otherUid) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var members = [uid, otherUid].sort();
      var chatId = 'dm_' + members.join('_');
      var chatRef = m.db.doc(db, 'chats', chatId);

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

  function uploadToFirestore(m, uploadId, chatId, file, onProgress, kindOverride, duration) {
    var uid = requireUid();
    var size = Number(file.size) || 0;
    var chunks = size > 0 ? Math.ceil(size / CHUNK_SIZE) : 0;
    if (chunks > MAX_CHUNKS || size > MAX_FILE_SIZE) {
      return Promise.reject(codedError('app/file-too-large', 'Файл больше 20 МБ'));
    }
    var contentType = String(file.type || 'application/octet-stream').slice(0, 120);
    var forcedKind = kindOverride === 'voice' || kindOverride === 'video' ? kindOverride : '';
    var kind = forcedKind || (isImageType(file.type) ? 'image' : 'file');
    var fallbackName = kind === 'voice' ? 'Голосовое сообщение' : (kind === 'video' ? 'Видеосообщение' : 'Файл');
    var name = String(file.name || fallbackName).trim().slice(0, 180) || fallbackName;
    var durationValue = Math.max(0, Math.round((Number(duration) || 0) * 10) / 10);
    var uploadRef = m.db.doc(db, 'uploads', uploadId);
    var parentCreated = false;
    var createdChunks = 0;

    function report(percent) {
      if (!onProgress) return;
      try { onProgress(percent); } catch (error) { console.error(error); }
    }

    report(1);
    return m.db.setDoc(uploadRef, {
      ownerId: uid,
      chatId: chatId,
      name: name,
      size: size,
      contentType: contentType,
      kind: kind,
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
            return fileToDataUrl(file.slice(start, end)).then(function (dataUrl) {
              var comma = dataUrl.indexOf(',');
              var base64 = comma !== -1 ? dataUrl.slice(comma + 1) : '';
              return m.db.setDoc(m.db.doc(db, 'uploads', uploadId, 'chunks', String(index)), {
                index: index,
                data: base64
              });
            }).then(function () {
              createdChunks = index + 1;
              report(Math.min(99, Math.round((createdChunks / chunks) * 100)));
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
  }

  function decodeChunks(m, uploadId, total, contentType) {
    var parts = [];
    var index = 0;
    function nextBatch() {
      if (index >= total) {
        return Promise.resolve(new Blob(parts, { type: contentType || 'application/octet-stream' }));
      }
      var start = index;
      var end = Math.min(total, start + 4);
      var tasks = [];
      for (var i = start; i < end; i += 1) {
        tasks.push(m.db.getDoc(m.db.doc(db, 'uploads', uploadId, 'chunks', String(i))).then(function (snap) {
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
        var contentType = String(attachment.contentType || '');
        var blobType = 'application/octet-stream';
        if (attachment.kind === 'image' && isImageType(contentType)) blobType = contentType;
        else if (attachment.kind === 'voice' && isVoiceType(contentType)) blobType = contentType;
        else if (attachment.kind === 'video' && isVideoType(contentType)) blobType = contentType;
        var timeoutMs = 25000 + Math.max(0, Number(count) || 0) * 6000;
        return withTimeout(
          decodeChunks(m, id, count, blobType),
          timeoutMs,
          'app/attachment-timeout',
          'Вложение не загрузилось вовремя'
        );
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

  function stickerAttachment(sticker) {
    var url = String((sticker && sticker.url) || '');
    if (!isStickerUrl(url)) throw codedError('app/sticker-invalid', 'Некорректный стикер');
    return {
      kind: 'sticker',
      id: String(sticker.id || '').slice(0, 60),
      packId: String(sticker.packId || '').slice(0, 60),
      name: String(sticker.name || 'Стикер').slice(0, 60),
      url: url,
      contentType: String(sticker.contentType || '').slice(0, 80),
      size: url.length
    };
  }

  function messagePreview(text, attachment) {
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
      var onProgress = options.onProgress || null;
      var kind = options.kind || '';
      var duration = options.duration || 0;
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

      if (sticker && !isStickerUrl(sticker.url)) {
        return Promise.reject(codedError('app/sticker-invalid', 'Некорректный стикер'));
      }

      return m.db.getDoc(chatRef).then(function (chatSnap) {
        if (!chatSnap.exists()) throw codedError('app/group-not-found', 'Чат не найден');
        var chatData = chatSnap.data() || {};
        var members = Array.isArray(chatData.members) ? chatData.members : [];
        if (members.indexOf(uid) === -1) {
          throw codedError('app/message-forbidden', 'Вы не участник этого чата');
        }

        var uploadPromise = Promise.resolve(null);
        if (!sticker && file) {
          uploadPromise = uploadToFirestore(m, uploadId, chatId, file, onProgress, kind, duration);
        }

        return uploadPromise.then(function (uploaded) {
          var attachment = sticker ? stickerAttachment(sticker) : uploaded;
          if (!text && !attachment) throw new Error('Сообщение пустое');

          var preview = messagePreview(text, attachment);

          var message = {
            senderId: uid,
            senderName: profile.name,
            // Аватары теперь хранятся в профиле как data URL (до ~300 КБ).
            // В сообщениях оставляем только короткие ссылки, чтобы не тратить квоту.
            senderPhoto: (profile.photoURL && profile.photoURL.length <= 2000) ? profile.photoURL : '',
            text: text,
            attachment: attachment || null,
            replyTo: replyTo,
            mentions: mentions,
            reactions: {},
            createdAt: m.db.serverTimestamp()
          };

          var chatUpdate = {
            lastMessage: {
              messageId: messageRef.id,
              text: preview.text,
              senderId: uid,
              senderName: profile.name,
              type: preview.type,
              mentions: mentions.slice(),
              createdAt: m.db.serverTimestamp()
            },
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
          batch.set(messageRef, message);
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

  var REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢'];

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
          if (message.deleted) {
            throw codedError('app/message-missing', 'Сообщение уже удалено');
          }
          if (message.senderId !== uid) {
            throw codedError('app/message-forbidden', 'Редактировать можно только свои сообщения');
          }
          if (!text && !message.attachment) {
            throw codedError('app/message-empty', 'Текст сообщения не может быть пустым');
          }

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
          if (message.deleted) return { attachment: null };
          var chat = chatSnap.exists() ? (chatSnap.data() || {}) : {};
          if (message.senderId !== uid && !isGroupModerator(chat, uid)) {
            throw codedError('app/message-forbidden', 'Удалить можно только своё сообщение');
          }

          var now = m.db.serverTimestamp();
          transaction.update(messageRef, {
            text: '',
            attachment: null,
            deleted: true,
            deletedAt: now,
            reactions: {}
          });

          var chatUpdate = {};
          if (chat.lastMessage && chat.lastMessage.messageId === messageId) {
            chatUpdate.lastMessage = Object.assign({}, chat.lastMessage, {
              text: 'Сообщение удалено',
              type: 'text'
            });
          }
          if (chat.pinned && chat.pinned.messageId === messageId) {
            chatUpdate.pinned = null;
          }
          if (Object.keys(chatUpdate).length) transaction.update(chatRef, chatUpdate);
          return { attachment: message.attachment || null };
        });
      }).then(function (result) {
        var attachment = result && result.attachment;
        if (attachment && attachment.storage === 'firestore' && attachment.uploadId) {
          return cleanupUpload(m, attachment.uploadId, Number(attachment.chunks) || 0).then(function () {
            return true;
          });
        }
        return true;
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
        var messagesRef = m.db.collection(db, 'chats', chatId, 'messages');
        return m.db.getDocs(messagesRef).then(function (messagesSnap) {
          var docs = messagesSnap.docs;
          var uploads = [];
          docs.forEach(function (docSnap) {
            var attachment = (docSnap.data() || {}).attachment;
            if (attachment && attachment.storage === 'firestore' && attachment.uploadId) {
              uploads.push(attachment);
            }
          });
          return Promise.all(uploads.map(function (attachment) {
            return cleanupUpload(m, attachment.uploadId, Number(attachment.chunks) || 0);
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
      });
    });
  }

  function leaveGroup(chatId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      var update = {
        members: m.db.arrayRemove(uid),
        admins: m.db.arrayRemove(uid),
        updatedAt: m.db.serverTimestamp()
      };
      update['unread.' + uid] = m.db.deleteField();
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), update);
    });
  }

  function addGroupMember(chatId, memberUid) {
    return requireSdk().then(function (m) {
      requireUid();
      var target = String(memberUid || '');
      if (!target) return Promise.reject(codedError('app/group-member', 'Выберите участника'));
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), {
        members: m.db.arrayUnion(target),
        updatedAt: m.db.serverTimestamp()
      });
    });
  }

  function removeGroupMember(chatId, memberUid) {
    return requireSdk().then(function (m) {
      requireUid();
      var target = String(memberUid || '');
      if (!target) return Promise.reject(codedError('app/group-member', 'Выберите участника'));
      var update = {
        members: m.db.arrayRemove(target),
        admins: m.db.arrayRemove(target),
        updatedAt: m.db.serverTimestamp()
      };
      update['unread.' + target] = m.db.deleteField();
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), update);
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
      var patch = { updatedAt: m.db.serverTimestamp() };
      if (!message) {
        patch.pinned = null;
      } else {
        var preview = message.deleted
          ? { text: 'Сообщение удалено' }
          : messagePreview(message.text || '', message.attachment || null);
        var messageId = String(message.id || message.messageId || '').slice(0, 128);
        if (!messageId) return Promise.reject(codedError('app/message-missing', 'Сообщение не найдено'));
        patch.pinned = {
          messageId: messageId,
          senderId: String(message.senderId || '').slice(0, 128),
          senderName: String(message.senderName || 'Участник').slice(0, 80),
          text: String(preview.text || 'Сообщение').slice(0, 300),
          createdAt: m.db.serverTimestamp()
        };
      }
      return m.db.updateDoc(m.db.doc(db, 'chats', chatId), patch);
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
            updatedAt: null
          });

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
        }).filter(function (pack) { return pack.stickers.length; });
        packs.sort(function (a, b) { return a.order - b.order; });
        return packs;
      });
    });
  }

  function saveStickerPack(pack) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      var title = String((pack && pack.title) || '').trim().slice(0, 40);
      if (title.length < 1) return Promise.reject(codedError('app/sticker-pack-title', 'Введите название коллекции'));
      var stickers = [];
      ((pack && pack.stickers) || []).forEach(function (item, index) {
        if (!item) return;
        var url = String(item.url || '');
        if (!isStickerUrl(url)) return;
        var name = String(item.name || ('Стикер ' + (index + 1))).trim().slice(0, 40) || ('Стикер ' + (index + 1));
        stickers.push({
          id: 's' + (index + 1) + '_' + Date.now().toString(36),
          name: name,
          url: url,
          contentType: String(item.contentType || '')
        });
      });
      if (!stickers.length) return Promise.reject(codedError('app/sticker-pack-empty', 'Добавьте хотя бы один стикер'));
      if (stickers.length > 24) return Promise.reject(codedError('app/sticker-pack-many', 'В одной коллекции может быть не больше 24 стикеров'));
      var totalChars = stickers.reduce(function (sum, item) { return sum + item.url.length + item.name.length + 80; }, 0);
      if (stickers.some(function (item) { return item.url.length > 180000; }) || totalChars > 860000) {
        return Promise.reject(codedError('app/sticker-pack-large', 'Коллекция слишком большая для сохранения в Firestore. Уменьшите картинки или уберите часть стикеров.'));
      }
      var packRef = m.db.doc(m.db.collection(db, 'stickers'));
      var nowTs = m.db.serverTimestamp();
      var data = {
        title: title,
        stickers: stickers,
        builtin: false,
        order: Date.now(),
        createdBy: uid,
        createdAt: nowTs,
        updatedAt: nowTs
      };
      return m.db.setDoc(packRef, data).then(function () {
        return Object.assign({ id: packRef.id }, data, { order: data.order });
      });
    });
  }

  function deleteStickerPack(packId) {
    return requireSdk().then(function (m) {
      var uid = requireUid();
      if (!isAdmin(uid)) return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
      if (!packId) return Promise.resolve();
      return m.db.deleteDoc(m.db.doc(db, 'stickers', packId));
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

  /* ===== Errors ===== */

  function errorText(error) {
    var raw = error && (error.code || error.message) ? String(error.code || error.message) : '';
    var messages = [
      ['app/sdk-timeout', 'Не удалось загрузить Firebase за 15 секунд. Проверьте интернет-соединение и нажмите «Попробовать снова».'],
      ['dynamically imported module', 'Не удалось загрузить файлы Firebase. Проверьте интернет-соединение и нажмите «Попробовать снова».'],
      ['Importing a module script failed', 'Не удалось загрузить файлы Firebase. Проверьте интернет-соединение и нажмите «Попробовать снова».'],
      ['app/auth-timeout', 'Firebase не ответил вовремя. Проверьте интернет-соединение и нажмите «Попробовать снова».'],
      ['app/boot-timeout', 'Приложение не смогло запуститься за 20 секунд. Проверьте интернет-соединение и нажмите «Попробовать снова».'],
      ['app/profile-timeout', 'Профиль не загрузился вовремя. Проверьте интернет-соединение.'],
      ['app/file-too-large', 'Файл больше 20 МБ. Выберите файл поменьше.'],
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
      ['auth/email-already-in-use', 'Этот email уже зарегистрирован. Войдите или восстановите пароль.'],
      ['auth/api-key-not-valid', 'Неверный apiKey в js/firebase-config.js. Скопируйте конфиг из Firebase заново.'],
      ['auth/invalid-api-key', 'Неверный apiKey в js/firebase-config.js. Скопируйте конфиг из Firebase заново.'],
      ['auth/configuration-not-found', 'Проект Firebase настроен не полностью. Проверьте конфиг и включите Authentication.'],
      ['auth/invalid-email', 'Проверьте адрес email.'],
      ['auth/missing-email', 'Введите email.'],
      ['auth/weak-password', 'Пароль должен быть не короче 6 символов.'],
      ['auth/user-not-found', 'Аккаунт с таким email не найден.'],
      ['auth/wrong-password', 'Неверный пароль.'],
      ['auth/invalid-credential', 'Неверный email или пароль.'],
      ['auth/invalid-login-credentials', 'Неверный email или пароль.'],
      ['auth/too-many-requests', 'Слишком много попыток. Подождите несколько минут.'],
      ['auth/network-request-failed', 'Нет связи с Firebase. Проверьте интернет.'],
      ['auth/unauthorized-domain', 'Этот домен не разрешён в Firebase. Добавьте его в Authentication → Settings → Authorized domains.'],
      ['auth/operation-not-allowed', 'В Firebase не включён вход Email/Password. Включите его в Authentication → Sign-in method.'],
      ['auth/requires-recent-login', 'Войдите заново и повторите действие.'],
      ['auth/user-disabled', 'Этот аккаунт отключён в Firebase.'],
      ['permission-denied', 'Нет доступа к базе или файлу. Проверьте, что в Firestore опубликованы правила из firestore.rules.'],
      ['resource-exhausted', 'Закончилась бесплатная квота Firebase (место или запросы). Попробуйте позже.'],
      ['unavailable', 'Firebase временно недоступен. Проверьте интернет.'],
      ['failed-precondition', 'Firestore ещё не создан или не настроен.'],
      ['not-found', 'Проект Firebase не найден. Проверьте projectId в конфиге.']
    ];
    for (var i = 0; i < messages.length; i += 1) {
      if (raw.indexOf(messages[i][0]) !== -1) return messages[i][1];
    }
    if (error && error.message) return 'Ошибка Firebase: ' + error.message;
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
    loadAttachmentUrl: loadAttachmentUrl,
    cachedAttachmentUrl: cachedAttachmentUrl,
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
