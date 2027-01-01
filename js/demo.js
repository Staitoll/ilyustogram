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
  var STICKER_VIDEO_MAX_BYTES = 1200000;
  var STICKER_VIDEO_MAX_CHUNKS = 2;
  var NICKNAME_RE = /^[a-z][a-z0-9_]{2,19}$/;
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
  var SAVED_TEXT_MAX = 4000;
  var SAVED_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

  var Crypto = window.AppCrypto || null;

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
  var roleListeners = [];
  var userRoleListeners = [];
  var reportListeners = [];
  var punishmentListeners = [];
  var myPunishmentListeners = [];
  var savedListeners = [];
  var incomingCallListeners = [];
  var callListeners = [];
  var groupCallListListeners = [];
  var groupCallListeners = [];
  var groupParticipantListeners = [];
  var groupSignalListeners = [];

  // Крипто-состояние текущего демо-пользователя. Резервные копии ключей
  // лежат в демо-хранилище в зашифрованном виде, приватные ключи —
  // только в IndexedDB (общий AppCrypto) и в памяти.
  var cryptoState = {
    supported: !!(Crypto && Crypto.supported),
    status: (Crypto && Crypto.supported) ? 'idle' : 'legacy',
    uid: '',
    hasLocalKey: false,
    hasBackup: false,
    error: ''
  };
  var cryptoListeners = [];
  var cryptoIdentity = null;
  var savedAesKey = null;
  var chatKeys = {};
  var chatKeyPromises = {};
  var cryptoEnsurePromise = null;
  var cryptoEnsureUid = '';
  var encryptionUpgrading = {};
  var upgradeAttempted = {};
  var backfillRunning = {};
  var lastRawChats = [];
  var demoPrepPromise = null;
  var attachmentUrlCache = {};
  var attachmentPromises = {};

  /* ============================================================
     Шифрование: состояние и служебные функции
     ============================================================ */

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
    return 'demo:' + uid;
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

  function clearAttachmentCache() {
    attachmentUrlCache = {};
    attachmentPromises = {};
  }

  function resetCryptoSession() {
    cryptoIdentity = null;
    savedAesKey = null;
    chatKeys = {};
    chatKeyPromises = {};
    cryptoEnsurePromise = null;
    cryptoEnsureUid = '';
    encryptionUpgrading = {};
    upgradeAttempted = {};
    backfillRunning = {};
    lastRawChats = [];
    clearAttachmentCache();
    if (Crypto && typeof Crypto.localClearMemory === 'function') {
      try { Crypto.localClearMemory(); } catch (error) { /* ignore */ }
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
    var doc = {
      version: 1,
      publicKey: publicJwk,
      updatedAt: Date.now()
    };
    if (passwordBlock) doc.password = passwordBlock;
    return doc;
  }

  function readBackupDoc(uid) {
    if (!uid) return null;
    try {
      var data = readStore();
      var backup = data.cryptoBackups && data.cryptoBackups[uid];
      return backup && typeof backup === 'object' ? clone(backup) : null;
    } catch (error) {
      return null;
    }
  }

  function writeBackupDoc(uid, docData) {
    var data = readStore();
    if (!isPlainObject(data.cryptoBackups)) data.cryptoBackups = {};
    data.cryptoBackups[uid] = docData;
    writeStore(data);
  }

  function publishPublicKey(uid, jwk) {
    var clean = cleanPublicKey(jwk);
    if (!clean) return Promise.resolve(false);
    if (currentProfile && currentProfile.uid === uid) {
      currentProfile = Object.assign({}, currentProfile, { publicKey: clean });
    }
    return Promise.resolve().then(function () {
      var data = readStore();
      if (!data.users || !data.users[uid]) return false;
      var current = cleanPublicKey(data.users[uid].publicKey);
      if (current && current.x === clean.x && current.y === clean.y) return true;
      data.users[uid].publicKey = clean;
      data.users[uid].updatedAt = Date.now();
      writeStore(data);
      return true;
    }).catch(function () { return false; });
  }

  function publicKeyOf(uid, data) {
    if (!uid) return null;
    if (cryptoIdentity && currentUser && uid === currentUser.uid) {
      return cleanPublicKey(cryptoIdentity.publicJwk);
    }
    var store = data || readStore();
    var user = store.users && store.users[uid];
    return cleanPublicKey(user && user.publicKey);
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

  function backupBelongsTo(backup, publicJwk) {
    return !!(backup && publicJwkEqual(backup.publicKey, publicJwk));
  }

  // Новый демо-пользователь: ключи создаются один раз и сохраняются
  // зашифрованными паролем — незаметно для пользователя.
  function createFreshDemoIdentity(user, accountPassword) {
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
      var docData = backupDocData(publicJwk, passwordBlock);
      var data = readStore();
      if (!isPlainObject(data.cryptoBackups)) data.cryptoBackups = {};
      data.cryptoBackups[uid] = docData;
      if (data.users && data.users[uid]) data.users[uid].publicKey = publicJwk;
      writeStore(data);
      if (currentProfile && currentProfile.uid === uid) {
        currentProfile = Object.assign({}, currentProfile, { publicKey: publicJwk });
      }
      return activateVault(uid, vault, true).then(function () {
        finishCryptoReady(uid, docData);
        return getCryptoState();
      });
    });
  }

  function syncBackupWithLocal(uid, backup, publicJwk, accountPassword) {
    var usableBackup = backupBelongsTo(backup, publicJwk) ? backup : null;
    if (!accountPassword) {
      if (usableBackup && usableBackup.recovery) {
        var cleaned = backupDocData(publicJwk, usableBackup.password || null);
        writeBackupDoc(uid, cleaned);
        finishCryptoReady(uid, cleaned);
        return Promise.resolve(getCryptoState());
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
          writeBackupDoc(uid, docData);
          finishCryptoReady(uid, docData);
          return getCryptoState();
        });
      });
    });
  }

  function activateLocalAndSync(user, local, backup, accountPassword, needPublish) {
    var uid = user.uid;
    var publicJwk = cleanPublicKey(local.publicJwk);
    if (!publicJwk || !local.savedKey) {
      return Promise.reject(codedError('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве.'));
    }
    return Crypto.recordPrivateKey(local).then(function (privateKey) {
      return importSavedAesKey(local.savedKey).then(function (aesKey) {
        cryptoIdentity = { privateKey: privateKey, publicJwk: publicJwk, savedKey: local.savedKey };
        savedAesKey = aesKey;
      });
    }).then(function () {
      var published = (needPublish || !backup || !backupBelongsTo(backup, publicJwk))
        ? publishPublicKey(uid, publicJwk)
        : Promise.resolve(true);
      return published.then(function () {
        return syncBackupWithLocal(uid, backup, publicJwk, accountPassword);
      });
    });
  }

  function ensureCryptoIdentity(user, accountPassword) {
    if (!user) return Promise.resolve(getCryptoState());
    var uid = user.uid;
    if (!Crypto || !Crypto.supported) {
      cryptoState = {
        supported: false,
        status: 'legacy',
        uid: uid,
        hasLocalKey: false,
        hasBackup: false,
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
    clearAttachmentCache();
    setCryptoState({
      status: 'loading', uid: uid, hasLocalKey: false, hasBackup: false, error: ''
    });
    var pwd = typeof accountPassword === 'string' ? accountPassword : '';

    cryptoEnsurePromise = Promise.all([
      Crypto.localGet(cryptoId(uid)),
      Promise.resolve(readBackupDoc(uid))
    ]).then(function (results) {
      var local = results[0];
      var backup = results[1];
      var serverPub = cleanPublicKey(currentProfile && currentProfile.publicKey) || cleanPublicKey(backup && backup.publicKey);
      var localPub = local ? cleanPublicKey(local.publicJwk) : null;

      if (!local) {
        if (!serverPub) return createFreshDemoIdentity(user, pwd);
        if (pwd && backup && backup.password) {
          return Crypto.backupDecrypt(backup.password, pwd).then(function (vault) {
            return activateVault(uid, vault, true).then(function () {
              return publishPublicKey(uid, vault.publicJwk);
            }).then(function () {
              finishCryptoReady(uid, backup);
              return getCryptoState();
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
      // резервную копию паролем.
      if (pwd && backup && backup.password) {
        return Crypto.backupDecrypt(backup.password, pwd).then(function (vault) {
          return activateVault(uid, vault, true).then(function () {
            return publishPublicKey(uid, vault.publicJwk);
          }).then(function () {
            finishCryptoReady(uid, backup);
            return getCryptoState();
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

  function buildEnvelopes(data, epoch, members, senderPrivateKey, chatRawKey) {
    var envelopes = [];
    var pending = [];
    var tasks = [];
    members.forEach(function (memberId) {
      var jwk = publicKeyOf(memberId, data);
      if (!jwk) {
        pending.push(memberId);
        return;
      }
      tasks.push(Crypto.encryptChatKeyFor(chatRawKey, senderPrivateKey, jwk).then(function (wrapped) {
        envelopes.push({
          recipientId: memberId,
          senderId: currentUser.uid,
          epoch: epoch,
          alg: 'ECDH-P256+A256GCM',
          iv: wrapped.iv,
          ct: wrapped.ct,
          createdAt: Date.now()
        });
      }));
    });
    return Promise.all(tasks).then(function () {
      return { envelopes: envelopes, pending: pending };
    });
  }

  function cacheChatKey(chatId, epoch, rawBytes) {
    var raw = Crypto.toUint8(rawBytes);
    if (raw.length !== 32) return Promise.reject(codedError('crypto/key-invalid', 'Некорректный ключ чата'));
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
    var promise = Promise.resolve().then(function () {
      var data = readStore();
      var levels = data.chatKeys && data.chatKeys[chatId];
      var slot = levels && levels[String(ep)];
      var env = slot && slot[uid];
      if (!env) {
        throw codedError('app/crypto-key-missing', 'Сообщения этого чата ещё загружаются. Попробуйте обновить страницу через несколько секунд.');
      }
      if (env.recipientId !== uid || Number(env.epoch) !== ep || typeof env.iv !== 'string' || typeof env.ct !== 'string') {
        throw codedError('app/crypto-key-missing', 'Сообщения этого чата сейчас недоступны. Попробуйте обновить страницу.');
      }
      var senderPub = publicKeyOf(env.senderId, data);
      if (!senderPub) {
        throw codedError('app/crypto-key-missing', 'Сообщения этого чата сейчас недоступны. Попробуйте обновить страницу.');
      }
      return Crypto.decryptChatKey({ iv: env.iv, ct: env.ct }, cryptoIdentity.privateKey, senderPub);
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
    var request = Promise.resolve().then(function () {
      var data = readStore();
      var chat = data.chats && data.chats[chatId];
      if (!chat) return null;
      if (chat.encrypted === true) return null;
      var members = Array.isArray(chat.members) ? chat.members.slice() : [];
      if (!currentUser || members.indexOf(currentUser.uid) === -1) return null;
      var allHaveKeys = members.length > 0 && members.every(function (id) { return !!publicKeyOf(id, data); });
      if (!allHaveKeys) return null;
      var raw = Crypto.generateRawKey();
      var epoch = 1;
      return buildEnvelopes(data, epoch, members, cryptoIdentity.privateKey, raw).then(function (built) {
        if (built.pending.length) return null;
        var fresh = readStore();
        var fchat = fresh.chats && fresh.chats[chatId];
        if (!fchat || fchat.encrypted === true) return null;
        fchat.encrypted = true;
        fchat.keyEpoch = epoch;
        delete fchat.keyPending;
        fchat.updatedAt = Date.now();
        if (!isPlainObject(fresh.chatKeys)) fresh.chatKeys = {};
        if (!isPlainObject(fresh.chatKeys[chatId])) fresh.chatKeys[chatId] = {};
        var map = {};
        built.envelopes.forEach(function (env) { map[env.recipientId] = env; });
        fresh.chatKeys[chatId][String(epoch)] = map;
        try { writeStore(fresh); } catch (error) { return null; }
        return cacheChatKey(chatId, epoch, raw).then(function (record) {
          emitChats();
          return record;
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
      var fresh = readStore();
      var chat = fresh.chats && fresh.chats[chatId];
      if (chat && chat.encrypted === true) {
        return getChatKeyFor(chatId, Number(chat.keyEpoch) || 1).then(function (info) {
          return { encrypted: true, keyInfo: info };
        });
      }
      return { encrypted: false };
    });
  }

  // Ротация ключа при изменении состава группы/чата: новый epoch и конверты
  // только для нового состава. Старые конверты остаются в хранилище.
  function rotateChatMembers(data, chat, newMembers) {
    if (!chat || chat.encrypted !== true) return Promise.resolve(false);
    if (!Crypto || !Crypto.supported) {
      return Promise.reject(codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.'));
    }
    if (cryptoState.status !== 'ready' || !cryptoIdentity) {
      return Promise.reject(codedError('app/crypto-locked', 'Сейчас это действие недоступно. Попробуйте позже.'));
    }
    var chatId = chat.id;
    var newEpoch = (Number(chat.keyEpoch) || 1) + 1;
    var raw = Crypto.generateRawKey();
    return buildEnvelopes(data, newEpoch, newMembers, cryptoIdentity.privateKey, raw).then(function (built) {
      chat.encrypted = true;
      chat.keyEpoch = newEpoch;
      chat.keyPending = built.pending.slice();
      if (!isPlainObject(data.chatKeys)) data.chatKeys = {};
      if (!isPlainObject(data.chatKeys[chatId])) data.chatKeys[chatId] = {};
      var map = {};
      built.envelopes.forEach(function (env) { map[env.recipientId] = env; });
      data.chatKeys[chatId][String(newEpoch)] = map;
      return cacheChatKey(chatId, newEpoch, raw).then(function () { return true; });
    });
  }

  function schedulePendingBackfill(rawChat) {
    if (!rawChat || !rawChat.id || rawChat.encrypted !== true || !Crypto || !Crypto.supported || cryptoState.status !== 'ready' || !cryptoIdentity) return;
    var pending = Array.isArray(rawChat.keyPending) ? rawChat.keyPending.slice() : [];
    if (!pending.length) return;
    var data0;
    try { data0 = readStore(); } catch (error) { return; }
    var readyTargets = pending.filter(function (uid) { return !!publicKeyOf(uid, data0); });
    if (!readyTargets.length) return;
    var chatId = rawChat.id;
    if (backfillRunning[chatId]) return;
    backfillRunning[chatId] = true;
    var epoch = Number(rawChat.keyEpoch) || 1;
    getChatKeyFor(chatId, epoch).then(function (keyInfo) {
      var data = readStore();
      var chat = data.chats && data.chats[chatId];
      if (!chat || chat.encrypted !== true || (Number(chat.keyEpoch) || 1) !== epoch) return null;
      var stillPending = Array.isArray(chat.keyPending) ? chat.keyPending : [];
      var targets = readyTargets.filter(function (uid) {
        return stillPending.indexOf(uid) !== -1 && !!publicKeyOf(uid, data);
      });
      if (!targets.length) return null;
      return buildEnvelopes(data, epoch, targets, cryptoIdentity.privateKey, keyInfo.raw).then(function (built) {
        if (!built.envelopes.length) return null;
        var fresh = readStore();
        var fchat = fresh.chats && fresh.chats[chatId];
        if (!fchat || fchat.encrypted !== true || (Number(fchat.keyEpoch) || 1) !== epoch) return null;
        var currentPending = Array.isArray(fchat.keyPending) ? fchat.keyPending : [];
        var toAdd = built.envelopes.filter(function (env) { return currentPending.indexOf(env.recipientId) !== -1; });
        if (!toAdd.length) return null;
        if (!isPlainObject(fresh.chatKeys)) fresh.chatKeys = {};
        if (!isPlainObject(fresh.chatKeys[chatId])) fresh.chatKeys[chatId] = {};
        if (!isPlainObject(fresh.chatKeys[chatId][String(epoch)])) fresh.chatKeys[chatId][String(epoch)] = {};
        var added = {};
        toAdd.forEach(function (env) {
          fresh.chatKeys[chatId][String(epoch)][env.recipientId] = env;
          added[env.recipientId] = true;
        });
        fchat.keyPending = currentPending.filter(function (id) { return !added[id]; });
        writeStore(fresh);
        emitChats();
        return null;
      });
    }).catch(function () { return null; }).then(function () {
      delete backfillRunning[chatId];
    });
  }

  function scheduleChatUpgrades(rawChats) {
    lastRawChats = rawChats || [];
    if (!Crypto || !Crypto.supported || cryptoState.status !== 'ready' || !cryptoIdentity) return;
    var data;
    try { data = readStore(); } catch (error) { return; }
    lastRawChats.forEach(function (chat) {
      if (!chat || !chat.id) return;
      if (chat.encrypted === true) {
        schedulePendingBackfill(chat);
        return;
      }
      var members = Array.isArray(chat.members) ? chat.members : [];
      if (!members.length) return;
      var allKeys = members.every(function (uid) { return !!publicKeyOf(uid, data); });
      if (!allKeys) return;
      var sig = chat.id + '|' + members.slice().sort().join(',');
      if (encryptionUpgrading[chat.id] || upgradeAttempted[sig]) return;
      upgradeAttempted[sig] = true;
      tryEnableChatEncryption(chat.id).then(function (result) {
        if (!result) delete upgradeAttempted[sig];
      });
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
    if (typeof out.iv === 'string' && out.iv) {
      out._encrypted = true;
      if (!saved) {
        out._chatId = out._chatId || chatId;
        out._keyEpoch = Number(out._keyEpoch) || Number(epoch) || 1;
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
    var chat = Object.assign({}, rawChat);
    if (!chat || typeof chat !== 'object') return Promise.resolve(chat);
    if (typeof chat.encrypted !== 'boolean') chat.encrypted = false;
    if (typeof chat.keyEpoch !== 'number') chat.keyEpoch = chat.encrypted ? 1 : 0;
    if (!Array.isArray(chat.keyPending)) chat.keyPending = [];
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
    if (!plain.uploadId) return null;
    if (!plain.iv && !force) return plain;
    return {
      storage: 'demo',
      uploadId: plain.uploadId,
      name: 'Файл',
      size: Number(plain._encSize) || Number(plain.size) || 0,
      contentType: 'application/octet-stream',
      kind: 'file',
      chunks: Number(plain.chunks) || 1
    };
  }

  function messageAttachmentStub(plain, fallbackUploadId) {
    if (!plain) return null;
    if (plain.kind === 'sticker') return null;
    return {
      storage: 'demo',
      uploadId: plain.uploadId || fallbackUploadId || '',
      name: 'Файл',
      size: Number(plain._encSize) || Number(plain.size) || 0,
      contentType: 'application/octet-stream',
      kind: 'file',
      chunks: Number(plain.chunks) || 1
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
    if (!raw || !raw.enc) return Promise.resolve(Object.assign({}, raw, {
      attachment: raw && raw.attachment ? Object.assign({}, raw.attachment) : null
    }));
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

  function encryptDemoAttachment(keyInfo, uploadId, chatId, attachment, dataUrl) {
    return Crypto.encryptBytes(keyInfo.key, Crypto.utf8Encode(dataUrl)).then(function (result) {
      var size = result.ct.length;
      var plain = {
        storage: 'demo',
        uploadId: uploadId,
        name: attachment.name,
        size: attachment.size,
        contentType: attachment.contentType,
        kind: attachment.kind,
        chunks: 1,
        encrypted: true,
        keyEpoch: keyInfo.epoch,
        iv: result.iv,
        _encSize: size,
        _chatId: chatId
      };
      if (typeof attachment.duration === 'number') plain.duration = attachment.duration;
      return {
        attachment: plain,
        upload: {
          id: uploadId,
          ownerId: currentUser ? currentUser.uid : '',
          chatId: chatId,
          name: 'Файл',
          size: size,
          contentType: 'application/octet-stream',
          kind: 'file',
          chunks: 1,
          createdAt: Date.now(),
          encrypted: true,
          keyEpoch: keyInfo.epoch,
          iv: result.iv,
          data: Crypto.bytesToB64(result.ct)
        }
      };
    });
  }

  function attachmentKeyFor(attachment) {
    if (attachment.keyRaw) {
      var raw;
      try { raw = Crypto.b64ToBytes(attachment.keyRaw); } catch (error) { raw = new Uint8Array(0); }
      if (raw.length !== 32) return Promise.reject(codedError('crypto/key-invalid', 'Повреждён ключ вложения'));
      return Crypto.importRawAes(raw, false);
    }
    var chatId = attachment._chatId || attachment.chatId || '';
    var epoch = Number(attachment._keyEpoch) || Number(attachment.keyEpoch) || 1;
    if (!chatId) return Promise.reject(codedError('app/crypto-key-missing', 'Не удалось открыть ключ вложения.'));
    return getChatKeyFor(String(chatId), epoch).then(function (keyInfo) { return keyInfo.key; });
  }

  function uploadIdOf(attachment) {
    if (!attachment || typeof attachment !== 'object' || attachment.kind === 'sticker') return '';
    return attachment.uploadId ? String(attachment.uploadId) : '';
  }

  function collectUploadIdsFromMessage(message) {
    var ids = [];
    if (!message || typeof message !== 'object') return ids;
    function add(attachment) {
      var id = uploadIdOf(attachment);
      if (id) ids.push(id);
    }
    add(message.attachment);
    if (Array.isArray(message.attachments)) {
      message.attachments.forEach(function (item) {
        if (Array.isArray(item)) item.forEach(add);
        else add(item);
      });
    }
    add(message.attachment2);
    return ids;
  }

  function uploadReferenced(data, uploadId) {
    var chats = data.chats || {};
    var found = false;
    Object.keys(chats).forEach(function (chatId) {
      if (found) return;
      var list = (data.messages && data.messages[chatId]) || [];
      for (var i = 0; i < list.length; i += 1) {
        if (collectUploadIdsFromMessage(list[i]).indexOf(uploadId) !== -1) {
          found = true;
          return;
        }
      }
    });
    if (found) return true;
    Object.keys(data.saved || {}).forEach(function (uid) {
      var items = data.saved[uid];
      if (found || !isPlainObject(items)) return;
      Object.keys(items).forEach(function (itemId) {
        var item = items[itemId];
        if (item && uploadIdOf(item.attachment) === uploadId) found = true;
      });
    });
    return found;
  }

  function cleanupUploads(data, ids) {
    if (!data || !isPlainObject(data.uploads) || !Array.isArray(ids)) return;
    var seen = {};
    ids.forEach(function (rawId) {
      var id = String(rawId || '');
      if (!id || seen[id]) return;
      seen[id] = true;
      if (data.uploads[id] && !uploadReferenced(data, id)) delete data.uploads[id];
    });
  }

  function cleanupDemoUploads(data, messages) {
    var ids = [];
    (messages || []).forEach(function (message) {
      ids = ids.concat(collectUploadIdsFromMessage(message));
    });
    cleanupUploads(data, ids);
  }

  function cleanupSavedUploads(data, items) {
    var ids = [];
    if (isPlainObject(items)) {
      Object.keys(items).forEach(function (itemId) {
        var item = items[itemId];
        var id = item && uploadIdOf(item.attachment);
        if (id) ids.push(id);
      });
    }
    cleanupUploads(data, ids);
  }

  function cachedAttachmentUrl(attachment) {
    if (!attachment) return '';
    if (typeof attachment.url === 'string' && attachment.url) return attachment.url;
    if (attachment.uploadId) return attachmentUrlCache[String(attachment.uploadId)] || '';
    return '';
  }

  function loadAttachmentUrl(attachment) {
    if (!attachment) return Promise.reject(codedError('app/attachment-missing', 'Нет вложения'));
    if (typeof attachment.url === 'string' && /^(data:|https?:\/\/|blob:)/i.test(attachment.url)) {
      return Promise.resolve(attachment.url);
    }
    if (!attachment.uploadId) {
      return Promise.reject(codedError('app/attachment-missing', 'Вложение недоступно'));
    }
    var id = String(attachment.uploadId);
    if (attachmentUrlCache[id]) return Promise.resolve(attachmentUrlCache[id]);
    if (attachmentPromises[id]) return attachmentPromises[id];
    var encrypted = attachment.kind !== 'sticker' && typeof attachment.iv === 'string' && !!attachment.iv;
    if (!encrypted) {
      return Promise.reject(codedError('app/attachment-missing', 'Вложение недоступно'));
    }
    var promise = Promise.resolve().then(function () {
      if (!Crypto || !Crypto.supported) {
        throw codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.');
      }
      var data = readStore();
      var upload = data.uploads && data.uploads[id];
      if (!upload || typeof upload.data !== 'string' || !upload.data) {
        throw codedError('app/attachment-missing', 'Вложение не найдено');
      }
      return attachmentKeyFor(attachment).then(function (key) {
        return Crypto.decryptBytes(key, attachment.iv, Crypto.b64ToBytes(upload.data));
      });
    }).then(function (plainBytes) {
      var url = Crypto.utf8Decode(plainBytes);
      if (!/^(data:|https?:\/\/|blob:)/i.test(url)) {
        throw codedError('crypto/decrypt-failed', 'Не удалось открыть вложение');
      }
      attachmentUrlCache[id] = url;
      delete attachmentPromises[id];
      return url;
    }).catch(function (error) {
      delete attachmentPromises[id];
      throw error;
    });
    attachmentPromises[id] = promise;
    return promise;
  }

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

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function cleanRoleName(raw) {
    return String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim().slice(0, ROLE_NAME_MAX);
  }

  function cleanRoleColor(raw) {
    var value = String(raw || '').trim();
    return ROLE_COLOR_RE.test(value) ? value.toLowerCase() : '';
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

  // Действующее ограничение пользователя uid в демо-хранилище:
  // 'mute', 'ban' или '' (нет ограничения). banOnly — проверить только бан.
  function activeRestrictionInData(data, uid, banOnly) {
    var punishment = data && data.punishments ? data.punishments[uid] : null;
    if (!punishment) return '';
    if (punishment.type !== 'mute' && punishment.type !== 'ban') return '';
    if (banOnly && punishment.type !== 'ban') return '';
    if (punishment.permanent === true) return punishment.type;
    var expires = Number(punishment.expiresAt) || 0;
    return expires > Date.now() ? punishment.type : '';
  }

  function assertNotRestricted(data, uid, banOnly) {
    var restriction = activeRestrictionInData(data, uid, banOnly);
    if (!restriction) return;
    if (restriction === 'ban') throw codedError('app/banned', 'Действует бан: отправка сообщений и создание чатов ограничены.');
    throw codedError('app/muted', 'Действует мут: отправка сообщений ограничена.');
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

  // Роли, назначения ролей и пример жалобы. Используется и при первом
  // запуске демо, и при обновлении данных, сохранённых прошлыми версиями.
  function seedGovernance(now) {
    var day = 24 * 60 * 60 * 1000;
    var hour = 60 * 60 * 1000;
    return {
      roles: {
        r_admin: {
          id: 'r_admin',
          name: 'Администратор',
          color: '#5b5bd6',
          createdAt: now - 40 * day,
          createdBy: 'u_ilya'
        },
        r_developer: {
          id: 'r_developer',
          name: 'Разработчик',
          color: '#0ea5a4',
          createdAt: now - 37 * day,
          createdBy: 'u_ilya'
        },
        r_artist: {
          id: 'r_artist',
          name: 'Художник',
          color: '#ec4899',
          createdAt: now - 33 * day,
          createdBy: 'u_ilya'
        }
      },
      userRoles: {
        u_ilya: { roleIds: ['r_admin'] },
        u_anton: { roleIds: ['r_developer'] },
        u_masha: { roleIds: ['r_artist'] },
        u_sonya: { roleIds: ['r_artist'] }
      },
      reports: {
        r_demo_1: {
          id: 'r_demo_1',
          reporterUid: 'u_masha',
          reporterName: 'Маша Крылова',
          chatId: 'g_nashi',
          chatType: 'group',
          chatTitle: 'Наши',
          messageId: 'm_g1_3',
          authorUid: 'u_anton',
          authorName: 'Антон Громов',
          text: 'Добавьте сюда ещё Колю',
          attachmentType: '',
          attachmentName: '',
          reason: 'other',
          comment: 'Пример новой жалобы для демо-режима.',
          status: 'open',
          createdAt: now - 2 * hour,
          resolvedBy: null,
          resolvedAt: null
        },
        r_demo_2: {
          id: 'r_demo_2',
          reporterUid: 'u_anton',
          reporterName: 'Антон Громов',
          chatId: 'g_nashi',
          chatType: 'group',
          chatTitle: 'Наши',
          messageId: 'm_g1_4',
          authorUid: 'u_masha',
          authorName: 'Маша Крылова',
          text: 'Его пока нет в Илюстограме, позовём позже',
          attachmentType: '',
          attachmentName: '',
          reason: 'spam',
          comment: 'Пример жалобы в работе.',
          status: 'in_progress',
          createdAt: now - 3 * hour,
          resolvedBy: 'u_ilya',
          resolvedAt: now - hour
        },
        r_demo_3: {
          id: 'r_demo_3',
          reporterUid: 'u_masha',
          reporterName: 'Маша Крылова',
          chatId: 'dm_u_masha_u_sonya',
          chatType: 'direct',
          chatTitle: '',
          messageId: 'm_dm3_2',
          authorUid: 'u_sonya',
          authorName: 'Соня Белова',
          text: 'Конечно! Вечером напишу подробно 🥐',
          attachmentType: '',
          attachmentName: '',
          reason: 'other',
          comment: 'Пример решённой жалобы.',
          status: 'resolved',
          createdAt: now - 21 * hour,
          resolvedBy: 'u_ilya',
          resolvedAt: now - 18 * hour
        },
        r_demo_4: {
          id: 'r_demo_4',
          reporterUid: 'u_sonya',
          reporterName: 'Соня Белова',
          chatId: 'dm_u_masha_u_sonya',
          chatType: 'direct',
          chatTitle: '',
          messageId: 'm_dm3_1',
          authorUid: 'u_masha',
          authorName: 'Маша Крылова',
          text: 'Соня, скинь рецепт круассанов 🙏',
          attachmentType: '',
          attachmentName: '',
          reason: 'spam',
          comment: 'Пример отклонённой жалобы.',
          status: 'dismissed',
          createdAt: now - day - hour,
          resolvedBy: 'u_ilya',
          resolvedAt: now - 20 * hour
        }
      },
      // Пример наказания: предупреждение Антону по открытой жалобе r_demo_1.
      punishments: {
        u_anton: {
          id: 'u_anton',
          targetUid: 'u_anton',
          type: 'warning',
          comment: 'Предупреждение за призыв добавить постороннего участника.',
          reportId: 'r_demo_1',
          issuedBy: 'u_ilya',
          issuedAt: now - hour,
          expiresAt: null,
          permanent: false
        }
      }
    };
  }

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
        createdAt: now - 17 * day,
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
        createdAt: now - 9 * day,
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
        createdAt: now - 2 * day,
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
      createdAt: now - 16 * day,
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
      createdAt: now - 8 * day,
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
      createdAt: now - 6 * day,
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
      createdAt: now - 2 * day,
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

    var governance = seedGovernance(now);

    return {
      version: 1,
      users: users,
      chats: chats,
      messages: messages,
      stickerPacks: {},
      stickerFiles: {},
      announcement: '',
      roles: governance.roles,
      userRoles: governance.userRoles,
      reports: governance.reports,
      punishments: governance.punishments,
      saved: {},
      calls: {},
      groupCalls: {},
      cryptoBackups: {},
      chatKeys: {},
      uploads: {}
    };
  }

  /* ============================================================
     Хранилище
     ============================================================ */

  // Данные прошлых версий демо-хранилища не содержат полей групп, ответов,
  // упоминаний и реакций — дополняем их при каждом чтении.
  function normalizeStoredData(data) {
    if (!data) return data;
    if (!isPlainObject(data.roles)) data.roles = {};
    if (!isPlainObject(data.userRoles)) data.userRoles = {};
    if (!isPlainObject(data.reports)) data.reports = {};
    if (!isPlainObject(data.punishments)) data.punishments = {};
    if (!isPlainObject(data.saved)) data.saved = {};
    if (!isPlainObject(data.calls)) data.calls = {};
    if (!isPlainObject(data.groupCalls)) data.groupCalls = {};
    if (!isPlainObject(data.cryptoBackups)) data.cryptoBackups = {};
    if (!isPlainObject(data.chatKeys)) data.chatKeys = {};
    if (!isPlainObject(data.uploads)) data.uploads = {};
    Object.keys(data.groupCalls).forEach(function (callId) {
      var gcall = data.groupCalls[callId];
      if (!isPlainObject(gcall) || !gcall.callerId || !Array.isArray(gcall.members)) {
        delete data.groupCalls[callId];
        return;
      }
      gcall.chatId = callId;
      if (gcall.kind !== 'video') gcall.kind = 'audio';
      if (gcall.status !== 'active' && gcall.status !== 'ended') gcall.status = 'ended';
      if (!isPlainObject(gcall.participants)) gcall.participants = {};
      if (!isPlainObject(gcall.signals)) gcall.signals = {};
      if (typeof gcall.endedBy !== 'string') gcall.endedBy = '';
      if (typeof gcall.endedAt !== 'number') gcall.endedAt = null;
      if (typeof gcall.createdAt !== 'number') gcall.createdAt = Date.now();
      if (typeof gcall.updatedAt !== 'number') gcall.updatedAt = gcall.createdAt;
      Object.keys(gcall.participants).forEach(function (uid) {
        var part = gcall.participants[uid];
        if (!isPlainObject(part)) { delete gcall.participants[uid]; return; }
        part.uid = uid;
        part.muted = part.muted === true;
        part.cameraOn = part.cameraOn === true;
        if (typeof part.joinedAt !== 'number') part.joinedAt = Date.now();
        if (typeof part.updatedAt !== 'number') part.updatedAt = part.joinedAt;
      });
      Object.keys(gcall.signals).forEach(function (sigId) {
        var sig = gcall.signals[sigId];
        if (!isPlainObject(sig) || !sig.from || !sig.to || !sig.sdp) { delete gcall.signals[sigId]; return; }
        if (!Array.isArray(sig.candidates)) sig.candidates = [];
        if (typeof sig.createdAt !== 'number') sig.createdAt = Date.now();
        if (typeof sig.updatedAt !== 'number') sig.updatedAt = sig.createdAt;
      });
    });
    Object.keys(data.calls).forEach(function (callId) {
      var call = data.calls[callId];
      if (!isPlainObject(call) || !call.callerId || !call.calleeId) { delete data.calls[callId]; return; }
      call.id = call.id || callId;
      if (!Array.isArray(call.callerCandidates)) call.callerCandidates = [];
      if (!Array.isArray(call.calleeCandidates)) call.calleeCandidates = [];
      if (typeof call.endedBy !== 'string') call.endedBy = '';
      if (typeof call.updatedAt !== 'number') call.updatedAt = call.createdAt || Date.now();
    });
    Object.keys(data.punishments).forEach(function (uid) {
      var punishment = data.punishments[uid];
      if (!isPlainObject(punishment) || PUNISHMENT_TYPES.indexOf(punishment.type) === -1) {
        delete data.punishments[uid];
        return;
      }
      punishment.id = uid;
      punishment.targetUid = uid;
      if (typeof punishment.comment !== 'string') punishment.comment = '';
      if (typeof punishment.reportId !== 'string') punishment.reportId = '';
      if (typeof punishment.issuedBy !== 'string') punishment.issuedBy = '';
      punishment.permanent = punishment.permanent === true;
      if (typeof punishment.issuedAt !== 'number') punishment.issuedAt = Date.now();
      if (typeof punishment.expiresAt !== 'number') punishment.expiresAt = null;
    });
    Object.keys(data.saved).forEach(function (uid) {
      var items = data.saved[uid];
      if (!isPlainObject(items)) { delete data.saved[uid]; return; }
      Object.keys(items).forEach(function (itemId) {
        var item = items[itemId];
        if (!isPlainObject(item)) { delete items[itemId]; return; }
        item.id = item.id || itemId;
        item.ownerUid = uid;
        if (typeof item.text !== 'string') item.text = '';
        if (typeof item.savedAt !== 'number') item.savedAt = Date.now();
        if (typeof item.sourceCreatedAt !== 'number') item.sourceCreatedAt = item.savedAt;
      });
    });
    Object.keys(data.roles).forEach(function (roleId) {
      var role = data.roles[roleId];
      if (!role || typeof role !== 'object') { delete data.roles[roleId]; return; }
      role.id = role.id || roleId;
      role.name = cleanRoleName(role.name) || 'Роль';
      role.color = cleanRoleColor(role.color) || '#5b5bd6';
      if (!role.createdAt) role.createdAt = Date.now();
      if (typeof role.createdBy !== 'string') role.createdBy = '';
    });
    Object.keys(data.userRoles).forEach(function (uid) {
      var entry = data.userRoles[uid];
      var ids = entry && Array.isArray(entry.roleIds) ? entry.roleIds : [];
      var clean = [];
      ids.forEach(function (id) {
        var value = String(id || '').trim();
        if (value && value.length <= 64 && clean.indexOf(value) === -1) clean.push(value);
      });
      if (!clean.length) { delete data.userRoles[uid]; return; }
      data.userRoles[uid] = { roleIds: clean.slice(0, 20) };
    });
    Object.keys(data.reports).forEach(function (reportId) {
      var report = data.reports[reportId];
      if (!report || typeof report !== 'object') { delete data.reports[reportId]; return; }
      report.id = report.id || reportId;
      if (REPORT_STATUSES.indexOf(report.status) === -1) report.status = 'open';
      if (typeof report.comment !== 'string') report.comment = '';
    });
    if (!data.chats) return data;
    Object.keys(data.chats).forEach(function (chatId) {
      var chat = data.chats[chatId];
      if (!chat) return;
      if (typeof chat.description !== 'string') chat.description = '';
      if (typeof chat.photoURL !== 'string') chat.photoURL = '';
      if (!Array.isArray(chat.admins)) chat.admins = [];
      if (typeof chat.pinned === 'undefined') chat.pinned = null;
      if (typeof chat.encrypted !== 'boolean') chat.encrypted = false;
      if (typeof chat.keyEpoch !== 'number') chat.keyEpoch = chat.encrypted ? (Number(chat.keyEpoch) || 1) : 0;
      if (!Array.isArray(chat.keyPending)) chat.keyPending = [];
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
        if (message.poll && typeof message.poll === 'object') {
          var poll = message.poll;
          if (typeof poll.question !== 'string') poll.question = '';
          if (typeof poll.multiple !== 'boolean') poll.multiple = !!poll.multiple;
          if (!Array.isArray(poll.options)) poll.options = [];
          poll.options = poll.options.filter(function (opt) {
            return opt && typeof opt === 'object' && typeof opt.text === 'string' && opt.text.trim();
          }).slice(0, 10).map(function (opt, index) {
            return { id: index, text: String(opt.text).trim() };
          });
          if (!poll.votes || typeof poll.votes !== 'object' || Array.isArray(poll.votes)) poll.votes = {};
          var optionCount = poll.options.length;
          Object.keys(poll.votes).forEach(function (voter) {
            var rawVotes = Array.isArray(poll.votes[voter]) ? poll.votes[voter] : [];
            var cleanVotes = [];
            rawVotes.forEach(function (optionId) {
              var value = Number(optionId);
              if (isFinite(value) && Math.floor(value) === value && value >= 0 && value < optionCount && cleanVotes.indexOf(value) === -1) {
                cleanVotes.push(value);
              }
            });
            if (cleanVotes.length) poll.votes[voter] = cleanVotes.slice(0, poll.multiple ? 10 : 1);
            else delete poll.votes[voter];
          });
          // У зашифрованного опроса в документе лежит только скелет
          // (варианты «-» и голоса), тексты восстанавливаются из enc.
          var encMessage = !!(message.enc || message.encrypted === true);
          if (poll.options.length < 2 || (!encMessage && !poll.question.trim())) {
            delete message.poll;
          }
        }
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
          if (!parsed.stickerFiles || typeof parsed.stickerFiles !== 'object' || Array.isArray(parsed.stickerFiles)) parsed.stickerFiles = {};
          if (typeof parsed.announcement !== 'string') parsed.announcement = '';
          if (!isPlainObject(parsed.roles) || !isPlainObject(parsed.userRoles) || !isPlainObject(parsed.reports) || !isPlainObject(parsed.punishments)) {
            var governance = seedGovernance(Date.now());
            if (!isPlainObject(parsed.roles)) parsed.roles = governance.roles;
            if (!isPlainObject(parsed.userRoles)) parsed.userRoles = governance.userRoles;
            if (!isPlainObject(parsed.reports)) parsed.reports = governance.reports;
            if (!isPlainObject(parsed.punishments)) parsed.punishments = governance.punishments;
          }
          if (!isPlainObject(parsed.saved)) parsed.saved = {};
          if (!isPlainObject(parsed.calls)) parsed.calls = {};
          if (!isPlainObject(parsed.groupCalls)) parsed.groupCalls = {};
          if (!isPlainObject(parsed.cryptoBackups)) parsed.cryptoBackups = {};
          if (!isPlainObject(parsed.chatKeys)) parsed.chatKeys = {};
          if (!isPlainObject(parsed.uploads)) parsed.uploads = {};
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
      createdAt: user.createdAt || null,
      publicKey: cleanPublicKey(user.publicKey)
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

  function rawChatsFor(uid) {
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
          unread: Object.assign({}, chat.unread || {}),
          encrypted: chat.encrypted === true,
          keyEpoch: Number(chat.keyEpoch) || 0,
          keyPending: Array.isArray(chat.keyPending) ? chat.keyPending.slice() : []
        };
      });
  }

  function chatsSnapshot(uid) {
    var raw = rawChatsFor(uid);
    return Promise.all(raw.map(function (chat) {
      return decryptChatRow(chat).catch(function () {
        var fallback = Object.assign({}, chat);
        if (fallback.lastMessage && fallback.lastMessage.enc) fallback.lastMessage = lockedLastMessage(fallback.lastMessage);
        if (fallback.pinned && fallback.pinned.enc) fallback.pinned = lockedPinned(fallback.pinned);
        fallback.decryptLocked = true;
        return fallback;
      });
    }));
  }

  function messagesSnapshot(chatId) {
    var data = readStore();
    var raw = (data.messages[chatId] || [])
      .slice()
      .sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); })
      .map(function (message) { return Object.assign({}, message); });
    return Promise.all(raw.map(function (message) {
      return decryptMessageRow(chatId, message).catch(function () { return lockedMessageRow(message); });
    }));
  }

  function rolesSnapshot() {
    var data = readStore();
    return Object.keys(data.roles).map(function (id) {
      var role = data.roles[id] || {};
      return {
        id: id,
        name: cleanRoleName(role.name) || 'Роль',
        color: cleanRoleColor(role.color) || '#5b5bd6',
        createdAt: role.createdAt || null,
        createdBy: role.createdBy || ''
      };
    }).sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
  }

  function userRolesSnapshot() {
    var data = readStore();
    return Object.keys(data.userRoles).map(function (uid) {
      var entry = data.userRoles[uid] || {};
      return {
        id: uid,
        roleIds: Array.isArray(entry.roleIds) ? entry.roleIds.slice() : []
      };
    });
  }

  function reportsSnapshot() {
    var data = readStore();
    return Object.keys(data.reports)
      .map(function (id) { return Object.assign({}, data.reports[id], { id: id }); })
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  }

  function punishmentsSnapshot() {
    var data = readStore();
    return Object.keys(data.punishments).map(function (uid) {
      return Object.assign({}, data.punishments[uid], { id: uid, targetUid: uid });
    });
  }

  function myPunishmentSnapshot(uid) {
    var data = readStore();
    var punishment = data.punishments[uid];
    return punishment ? Object.assign({}, punishment, { id: uid, targetUid: uid }) : null;
  }

  function savedSnapshot(uid) {
    var data = readStore();
    var items = (data.saved && isPlainObject(data.saved[uid])) ? data.saved[uid] : {};
    var raw = Object.keys(items)
      .map(function (id) {
        var item = items[id] || {};
        return Object.assign({}, item, {
          id: id,
          attachment: item.attachment ? Object.assign({}, item.attachment) : null
        });
      })
      .sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); })
      .slice(0, 200);
    return Promise.all(raw.map(function (item) {
      return decryptSavedRow(item).catch(function () { return lockedSavedRow(item); });
    }));
  }

  function callSnapshot(callId) {
    var data = readStore();
    var call = data.calls ? data.calls[callId] : null;
    return call ? clone(call) : null;
  }

  function incomingCallsSnapshot(uid) {
    var data = readStore();
    return Object.keys(data.calls || {})
      .map(function (id) { return data.calls[id]; })
      .filter(function (call) {
        return call && call.calleeId === uid && call.status === 'ringing';
      })
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); })
      .map(function (call) { return clone(call); });
  }

  /* ============================================================
     Подписки
     ============================================================ */

  function emitCalls(callId) {
    incomingCallListeners.slice().forEach(function (entry) {
      safeCall(entry.callback, incomingCallsSnapshot(entry.uid));
    });
    callListeners.slice().forEach(function (entry) {
      if (callId && entry.callId !== callId) return;
      safeCall(entry.callback, callSnapshot(entry.callId));
    });
  }

  /* ----- Групповые звонки: снимки и оповещения ----- */

  function groupCallPublic(call) {
    if (!call) return null;
    return {
      id: call.chatId,
      chatId: call.chatId,
      callerId: call.callerId,
      kind: call.kind,
      status: call.status,
      members: Array.isArray(call.members) ? call.members.slice() : [],
      createdAt: call.createdAt,
      updatedAt: call.updatedAt,
      endedAt: call.endedAt,
      endedBy: call.endedBy || ''
    };
  }

  function activeGroupCallsSnapshot(uid) {
    var data = readStore();
    var calls = data.groupCalls || {};
    return Object.keys(calls)
      .map(function (chatId) { return calls[chatId]; })
      .filter(function (call) {
        return call && call.status === 'active' && Array.isArray(call.members) && call.members.indexOf(uid) !== -1;
      })
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); })
      .map(groupCallPublic);
  }

  function groupCallSnapshot(chatId) {
    var data = readStore();
    var call = data.groupCalls ? data.groupCalls[chatId] : null;
    return groupCallPublic(call);
  }

  function groupParticipantsSnapshot(chatId) {
    var data = readStore();
    var call = data.groupCalls ? data.groupCalls[chatId] : null;
    if (!call || !isPlainObject(call.participants)) return [];
    return Object.keys(call.participants).map(function (uid) {
      var part = call.participants[uid];
      return {
        id: uid,
        uid: uid,
        muted: part.muted === true,
        cameraOn: part.cameraOn === true,
        joinedAt: part.joinedAt,
        updatedAt: part.updatedAt
      };
    });
  }

  function groupIncomingSignalsSnapshot(chatId, targetUid) {
    var data = readStore();
    var call = data.groupCalls ? data.groupCalls[chatId] : null;
    if (!call || !isPlainObject(call.signals)) return [];
    return Object.keys(call.signals)
      .map(function (sigId) { return call.signals[sigId]; })
      .filter(function (sig) { return sig && sig.to === targetUid; })
      .map(function (sig) { return clone(sig); });
  }

  function emitGroupCalls(chatId) {
    if (!groupCallListListeners.length && !groupCallListeners.length &&
        !groupParticipantListeners.length && !groupSignalListeners.length) return;
    groupCallListListeners.slice().forEach(function (entry) {
      safeCall(entry.callback, activeGroupCallsSnapshot(entry.uid));
    });
    groupCallListeners.slice().forEach(function (entry) {
      if (chatId && entry.chatId !== chatId) return;
      safeCall(entry.callback, groupCallSnapshot(entry.chatId));
    });
    groupParticipantListeners.slice().forEach(function (entry) {
      if (chatId && entry.chatId !== chatId) return;
      safeCall(entry.callback, groupParticipantsSnapshot(entry.chatId));
    });
    groupSignalListeners.slice().forEach(function (entry) {
      if (chatId && entry.chatId !== chatId) return;
      safeCall(entry.callback, groupIncomingSignalsSnapshot(entry.chatId, entry.uid));
    });
  }

  function emitUsers() {
    if (!userListeners.length) return;
    var snapshot = usersSnapshot();
    userListeners.slice().forEach(function (callback) {
      safeCall(callback, snapshot);
    });
  }

  function pushChats(entry) {
    if (chatListeners.indexOf(entry) === -1) return Promise.resolve();
    var seq = (entry.seq = (entry.seq || 0) + 1);
    var raw;
    try { raw = rawChatsFor(entry.uid); } catch (error) { raw = []; }
    lastRawChats = raw;
    return Promise.all(raw.map(function (chat) {
      return decryptChatRow(chat).catch(function () {
        var fallback = Object.assign({}, chat);
        if (fallback.lastMessage && fallback.lastMessage.enc) fallback.lastMessage = lockedLastMessage(fallback.lastMessage);
        if (fallback.pinned && fallback.pinned.enc) fallback.pinned = lockedPinned(fallback.pinned);
        fallback.decryptLocked = true;
        return fallback;
      });
    })).then(function (snapshot) {
      if (entry.seq !== seq || chatListeners.indexOf(entry) === -1) return;
      safeCall(entry.callback, snapshot);
      scheduleChatUpgrades(raw);
    }).catch(function (error) {
      console.error(error);
    });
  }

  function emitChats() {
    if (!chatListeners.length) return;
    chatListeners.slice().forEach(pushChats);
  }

  function pushMessages(entry) {
    if (messageListeners.indexOf(entry) === -1) return Promise.resolve();
    var seq = (entry.seq = (entry.seq || 0) + 1);
    return messagesSnapshot(entry.chatId).then(function (snapshot) {
      if (entry.seq !== seq || messageListeners.indexOf(entry) === -1) return;
      safeCall(entry.callback, snapshot);
    }).catch(function (error) {
      console.error(error);
    });
  }

  function emitMessages(chatId) {
    var targets = messageListeners.filter(function (entry) { return entry.chatId === chatId; });
    if (!targets.length) return;
    targets.forEach(pushMessages);
  }

  function emitAnnouncement() {
    if (!announcementListeners.length) return;
    var text = '';
    try { text = readStore().announcement || ''; } catch (error) { text = ''; }
    announcementListeners.slice().forEach(function (callback) {
      safeCall(callback, text);
    });
  }

  function emitRoles() {
    if (!roleListeners.length) return;
    var snapshot = rolesSnapshot();
    roleListeners.slice().forEach(function (callback) {
      safeCall(callback, snapshot);
    });
  }

  function emitUserRoles() {
    if (!userRoleListeners.length) return;
    var snapshot = userRolesSnapshot();
    userRoleListeners.slice().forEach(function (callback) {
      safeCall(callback, snapshot);
    });
  }

  function emitReports() {
    if (!reportListeners.length) return;
    var snapshot = reportsSnapshot();
    reportListeners.slice().forEach(function (callback) {
      safeCall(callback, snapshot);
    });
  }

  function emitPunishments() {
    if (!punishmentListeners.length && !myPunishmentListeners.length) return;
    var snapshot = null;
    if (punishmentListeners.length) snapshot = punishmentsSnapshot();
    punishmentListeners.slice().forEach(function (callback) {
      safeCall(callback, snapshot);
    });
    myPunishmentListeners.slice().forEach(function (entry) {
      safeCall(entry.callback, myPunishmentSnapshot(entry.uid));
    });
  }

  function pushSaved(entry) {
    if (savedListeners.indexOf(entry) === -1) return Promise.resolve();
    var seq = (entry.seq = (entry.seq || 0) + 1);
    return savedSnapshot(entry.uid).then(function (snapshot) {
      if (entry.seq !== seq || savedListeners.indexOf(entry) === -1) return;
      safeCall(entry.callback, snapshot);
    }).catch(function (error) {
      console.error(error);
    });
  }

  function emitSaved(uid) {
    if (!savedListeners.length) return;
    savedListeners.slice().forEach(function (entry) {
      if (uid && entry.uid !== uid) return;
      pushSaved(entry);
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
    emitRoles();
    emitUserRoles();
    emitReports();
    emitPunishments();
    emitSaved();
    emitCalls();
    emitGroupCalls();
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
    var entry = { uid: uid, callback: callback, seq: 0 };
    chatListeners.push(entry);
    setTimeout(function () {
      if (chatListeners.indexOf(entry) !== -1) pushChats(entry);
    }, 30);
    return Promise.resolve(function () {
      var index = chatListeners.indexOf(entry);
      if (index !== -1) chatListeners.splice(index, 1);
    });
  }

  function watchMessages(chatId, callback) {
    var entry = { chatId: chatId, callback: callback, seq: 0 };
    messageListeners.push(entry);
    setTimeout(function () {
      if (messageListeners.indexOf(entry) !== -1) pushMessages(entry);
    }, 30);
    return Promise.resolve(function () {
      var index = messageListeners.indexOf(entry);
      if (index !== -1) messageListeners.splice(index, 1);
    });
  }

  function watchRoles(callback) {
    roleListeners.push(callback);
    setTimeout(function () {
      if (roleListeners.indexOf(callback) !== -1) {
        safeCall(callback, rolesSnapshot());
      }
    }, 30);
    return Promise.resolve(function () {
      var index = roleListeners.indexOf(callback);
      if (index !== -1) roleListeners.splice(index, 1);
    });
  }

  function watchUserRoles(callback) {
    userRoleListeners.push(callback);
    setTimeout(function () {
      if (userRoleListeners.indexOf(callback) !== -1) {
        safeCall(callback, userRolesSnapshot());
      }
    }, 30);
    return Promise.resolve(function () {
      var index = userRoleListeners.indexOf(callback);
      if (index !== -1) userRoleListeners.splice(index, 1);
    });
  }

  function watchReports(callback) {
    if (!isAdmin()) {
      return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
    }
    reportListeners.push(callback);
    setTimeout(function () {
      if (reportListeners.indexOf(callback) !== -1) {
        safeCall(callback, reportsSnapshot());
      }
    }, 30);
    return Promise.resolve(function () {
      var index = reportListeners.indexOf(callback);
      if (index !== -1) reportListeners.splice(index, 1);
    });
  }

  function watchMyPunishment(uid, onData, onError) {
    var target = String(uid || (currentUser && currentUser.uid) || '').trim();
    if (!target) {
      var error = codedError('app/user-missing', 'Пользователь не найден.');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { uid: target, callback: onData };
    myPunishmentListeners.push(entry);
    setTimeout(function () {
      if (myPunishmentListeners.indexOf(entry) !== -1) {
        safeCall(onData, myPunishmentSnapshot(target));
      }
    }, 30);
    return Promise.resolve(function () {
      var index = myPunishmentListeners.indexOf(entry);
      if (index !== -1) myPunishmentListeners.splice(index, 1);
    });
  }

  function watchPunishments(callback) {
    if (!isAdmin()) {
      return Promise.reject(codedError('app/admin-only', 'Действие доступно только администраторам'));
    }
    punishmentListeners.push(callback);
    setTimeout(function () {
      if (punishmentListeners.indexOf(callback) !== -1) {
        safeCall(callback, punishmentsSnapshot());
      }
    }, 30);
    return Promise.resolve(function () {
      var index = punishmentListeners.indexOf(callback);
      if (index !== -1) punishmentListeners.splice(index, 1);
    });
  }

  function watchSaved(onData, onError) {
    var uid = currentUser && currentUser.uid;
    if (!uid) {
      var error = codedError('app/saved-invalid', 'Войдите, чтобы открыть «Избранное».');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { uid: uid, callback: onData, seq: 0 };
    savedListeners.push(entry);
    setTimeout(function () {
      if (savedListeners.indexOf(entry) !== -1) pushSaved(entry);
    }, 30);
    return Promise.resolve(function () {
      var index = savedListeners.indexOf(entry);
      if (index !== -1) savedListeners.splice(index, 1);
    });
  }

  function watchIncomingCalls(uid, onData, onError) {
    var target = String(uid || (currentUser && currentUser.uid) || '').trim();
    if (!target) {
      var error = codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { uid: target, callback: onData };
    incomingCallListeners.push(entry);
    setTimeout(function () {
      if (incomingCallListeners.indexOf(entry) !== -1) {
        safeCall(onData, incomingCallsSnapshot(target));
      }
    }, 30);
    return Promise.resolve(function () {
      var index = incomingCallListeners.indexOf(entry);
      if (index !== -1) incomingCallListeners.splice(index, 1);
    });
  }

  function watchCall(callId, onData, onError) {
    var id = String(callId || '').trim();
    if (!id) {
      var error = codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { callId: id, callback: onData };
    callListeners.push(entry);
    setTimeout(function () {
      if (callListeners.indexOf(entry) !== -1) {
        safeCall(onData, callSnapshot(id));
      }
    }, 30);
    return Promise.resolve(function () {
      var index = callListeners.indexOf(entry);
      if (index !== -1) callListeners.splice(index, 1);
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

  function setCurrent(uid, accountPassword) {
    var data = readStore();
    var user = data.users[uid];
    if (!user) return Promise.resolve(null);
    currentUser = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.name || 'Участник',
      photoURL: user.photoURL || ''
    };
    currentProfile = publicUser(user, true);
    currentProfile.online = true;
    currentProfile.lastSeen = Date.now();
    var pwd = typeof accountPassword === 'string' ? accountPassword : '';
    return ensureCryptoIdentity(currentUser, pwd).catch(function () { return null; }).then(function () {
      if (!currentUser || currentUser.uid !== uid) return null;
      notifyAuth(currentUser);
      return currentUser;
    });
  }

  function init() {
    if (initPromise) return initPromise;
    initPromise = new Promise(function (resolve, reject) {
      setTimeout(function () {
        try {
          var data = readStore();
          var uid = null;
          try { uid = sessionStorage.getItem(SESSION_KEY); } catch (error) { uid = null; }
          if (!uid || !data.users[uid]) {
            uid = data.users[DEFAULT_UID] ? DEFAULT_UID : (Object.keys(data.users || {})[0] || null);
          }
          if (!uid) {
            data = normalizeStoredData(seed());
            uid = DEFAULT_UID;
          }
          try { sessionStorage.setItem(SESSION_KEY, uid); } catch (error) { /* приватный режим */ }

          data.users[uid].online = true;
          data.users[uid].lastSeen = Date.now();
          tryWrite(data);

          initialized = true;
          setCurrent(uid, DEMO_PASSWORD).then(function (user) {
            emitStatus({ fromCache: false, pending: false });
            emitAll();
            resolve(user);
          }, function (error) {
            initPromise = null;
            reject(error);
          });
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
          return setCurrent(uid, DEMO_PASSWORD).then(function (user) {
            emitAll();
            resolve(user);
          });
        } catch (error) {
          reject(error);
        }
      }).catch(reject);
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
    resetCryptoSession();
    notifyAuth(null);
    emitAll();
    return Promise.resolve();
  }

  function deleteAccount() {
    return delay(160).then(function () {
      var data = readStore();
      var uid = requireUid();
      if (!data.users || !data.users[uid]) {
        throw codedError('app/auth-required', 'Войдите в аккаунт, чтобы удалить его.');
      }
      var chain = Promise.resolve();
      var candidateUploads = [];
      Object.keys(data.chats || {}).forEach(function (chatId) {
        chain = chain.then(function () {
          var chat = data.chats[chatId];
          if (!chat || !Array.isArray(chat.members) || chat.members.indexOf(uid) === -1) return null;
          if (chat.type === 'group' && chat.createdBy === uid) {
            ((data.messages && data.messages[chatId]) || []).forEach(function (message) {
              candidateUploads = candidateUploads.concat(collectUploadIdsFromMessage(message));
            });
            delete data.chats[chatId];
            if (data.messages) delete data.messages[chatId];
            if (data.chatKeys) delete data.chatKeys[chatId];
            return null;
          }
          var list = (data.messages && data.messages[chatId]) || [];
          var remaining = [];
          var deletedIds = {};
          list.forEach(function (message) {
            if (!message || typeof message !== 'object') return;
            var hasOwnVote = !!(message.poll && message.poll.votes && typeof message.poll.votes === 'object'
              && Object.prototype.hasOwnProperty.call(message.poll.votes, uid));
            if (hasOwnVote) {
              var votes = {};
              Object.keys(message.poll.votes).forEach(function (voter) {
                if (voter !== uid) votes[voter] = message.poll.votes[voter];
              });
              message.poll = Object.assign({}, message.poll, { votes: votes });
            }
            if (message.senderId === uid) {
              deletedIds[message.id] = true;
              candidateUploads = candidateUploads.concat(collectUploadIdsFromMessage(message));
              return;
            }
            remaining.push(message);
          });
          if (data.messages) data.messages[chatId] = remaining;
          if (!remaining.length) {
            chat.lastMessage = null;
            chat.lastMessageAt = null;
            chat.pinned = null;
          } else {
            var stillLast = !!(chat.lastMessage && !deletedIds[chat.lastMessage.messageId]
              && remaining.some(function (message) { return message.id === chat.lastMessage.messageId; }));
            if (!stillLast) {
              var last = remaining[remaining.length - 1];
              var preview = last.enc
                ? { text: 'Сообщение недоступно', type: 'text' }
                : messagePreview(last.text || '', last.attachment || null, last.poll || null);
              chat.lastMessage = {
                messageId: last.id,
                text: preview.text,
                senderId: last.senderId,
                senderName: last.senderName || 'Участник',
                type: preview.type,
                mentions: last.enc ? [] : (Array.isArray(last.mentions) ? last.mentions.slice() : []),
                createdAt: last.createdAt
              };
              chat.lastMessageAt = last.createdAt;
            }
            if (chat.pinned) {
              var pinnedExists = remaining.some(function (message) {
                return message.id === chat.pinned.messageId;
              });
              if (!pinnedExists || deletedIds[chat.pinned.messageId]) chat.pinned = null;
            }
          }
          var newMembers = chat.members.filter(function (id) { return id !== uid; });
          chat.members = newMembers;
          chat.admins = (chat.admins || []).filter(function (id) { return id !== uid; });
          if (chat.reads) delete chat.reads[uid];
          if (chat.typing) delete chat.typing[uid];
          if (chat.unread) delete chat.unread[uid];
          chat.updatedAt = Date.now();
          // Оставшиеся участники получают новый ключ чата: удалённый
          // пользователь не сможет читать новые сообщения.
          return rotateChatMembers(data, chat, newMembers).catch(function () { return null; });
        });
      });
      return chain.then(function () {
        if (data.saved) {
          var savedItems = data.saved[uid];
          if (isPlainObject(savedItems)) {
            Object.keys(savedItems).forEach(function (itemId) {
              var item = savedItems[itemId];
              var uploadId = item && uploadIdOf(item.attachment);
              if (uploadId) candidateUploads.push(uploadId);
            });
          }
          delete data.saved[uid];
        }
        cleanupUploads(data, candidateUploads);
        if (data.cryptoBackups) delete data.cryptoBackups[uid];
        if (data.userRoles) delete data.userRoles[uid];
        Object.keys(data.reports || {}).forEach(function (reportId) {
          var report = data.reports[reportId];
          if (report && report.reporterUid === uid) delete data.reports[reportId];
        });
        Object.keys(data.calls || {}).forEach(function (callId) {
          var call = data.calls[callId];
          if (call && (call.callerId === uid || call.calleeId === uid)) delete data.calls[callId];
        });
        Object.keys(data.groupCalls || {}).forEach(function (chatId) {
          var call = data.groupCalls[chatId];
          if (call && Array.isArray(call.members) && call.members.indexOf(uid) !== -1) {
            delete data.groupCalls[chatId];
          }
        });
        delete data.users[uid];
        writeStore(data);
        var localId = cryptoId(uid);
        var cleanup = Crypto && typeof Crypto.localDelete === 'function'
          ? Crypto.localDelete(localId).catch(function () { return null; })
          : Promise.resolve(null);
        return cleanup.then(function () {
          currentUser = null;
          currentProfile = null;
          try { sessionStorage.removeItem(SESSION_KEY); } catch (error) { /* приватный режим */ }
          resetCryptoSession();
          notifyAuth(null);
          emitAll();
          return true;
        });
      });
    });
  }

  function resetPassword() {
    return delay(220);
  }

  /* ============================================================
     Звонки один на один (сигналинг в localStorage)
     ============================================================ */

  var CALL_TERMINAL = ['ended', 'declined', 'busy', 'cancelled', 'missed'];
  var CALL_MAX_CANDIDATES = 128;

  function cleanCallSdp(raw, type) {
    if (!isPlainObject(raw) || raw.type !== type) return null;
    var sdp = String(raw.sdp || '');
    if (sdp.length < 20 || sdp.length > 120000) return null;
    return { type: type, sdp: sdp };
  }

  function cleanCallCandidates(list) {
    var source = Array.isArray(list) ? list : [list];
    var out = [];
    source.forEach(function (item) {
      if (!isPlainObject(item)) return;
      var candidate = String(item.candidate || '');
      if (!candidate || candidate.length > 3000) return;
      var clean = {
        candidate: candidate,
        sdpMid: item.sdpMid === null || typeof item.sdpMid === 'undefined' ? null : String(item.sdpMid).slice(0, 32),
        sdpMLineIndex: typeof item.sdpMLineIndex === 'number' && isFinite(item.sdpMLineIndex) ? item.sdpMLineIndex : null,
        usernameFragment: item.usernameFragment === null || typeof item.usernameFragment === 'undefined'
          ? null
          : String(item.usernameFragment).slice(0, 128)
      };
      out.push(clean);
    });
    return out;
  }

  function createCall(input) {
    return delay(60).then(function () {
      var data = readStore();
      var uid = requireUid();
      if (!isPlainObject(data.calls)) data.calls = {};
      assertNotRestricted(data, uid, true);
      var src = input || {};
      var chatId = String(src.chatId || '').trim();
      var calleeId = String(src.calleeId || '').trim();
      var kind = src.kind === 'video' ? 'video' : (src.kind === 'audio' ? 'audio' : '');
      var offer = cleanCallSdp(src.offer, 'offer');
      if (!kind || !offer || !chatId || !calleeId || calleeId === uid) {
        throw codedError('app/call-invalid', 'Не удалось начать звонок. Обновите страницу и попробуйте снова.');
      }
      var chat = data.chats[chatId];
      if (!chat || chat.type !== 'direct' || !Array.isArray(chat.members) || chat.members.length !== 2 ||
          chat.members.indexOf(uid) === -1 || chat.members.indexOf(calleeId) === -1) {
        throw codedError('app/call-chat', 'Звонки доступны только в личных чатах.');
      }
      var now = Date.now();
      var id = 'call_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      var call = {
        id: id,
        chatId: chatId,
        callerId: uid,
        calleeId: calleeId,
        kind: kind,
        status: 'ringing',
        offer: offer,
        answer: null,
        callerCandidates: [],
        calleeCandidates: [],
        createdAt: now,
        updatedAt: now,
        answeredAt: null,
        endedAt: null,
        endedBy: ''
      };
      data.calls[id] = call;
      writeStore(data);
      emitCalls();
      return id;
    });
  }

  function acceptCall(callId, answer) {
    return delay(50).then(function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(callId || '').trim();
      var call = data.calls ? data.calls[id] : null;
      if (!call) throw codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      if (call.calleeId !== uid) throw codedError('app/call-forbidden', 'Это действие доступно только участникам звонка.');
      if (call.status !== 'ringing') throw codedError('app/call-ended', 'Звонок уже завершён.');
      var cleanAnswer = cleanCallSdp(answer, 'answer');
      if (!cleanAnswer) throw codedError('app/call-invalid', 'Не удалось принять звонок. Попробуйте ещё раз.');
      var now = Date.now();
      call.answer = cleanAnswer;
      call.status = 'accepted';
      call.answeredAt = now;
      call.updatedAt = now;
      writeStore(data);
      emitCalls(id);
      return true;
    });
  }

  function finishCall(callId, outcome) {
    return delay(45).then(function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(callId || '').trim();
      var call = data.calls ? data.calls[id] : null;
      if (!call) throw codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      if (CALL_TERMINAL.indexOf(call.status) !== -1) {
        throw codedError('app/call-ended', 'Звонок уже завершён.');
      }
      var next = String(outcome || '').trim();
      var allowed = '';
      if (call.callerId === uid) {
        if (call.status === 'ringing' && next === 'cancelled') allowed = 'cancelled';
        else if (call.status === 'accepted' && next === 'ended') allowed = 'ended';
      } else if (call.calleeId === uid) {
        if (call.status === 'ringing' && ['declined', 'busy', 'missed'].indexOf(next) !== -1) allowed = next;
        else if (call.status === 'accepted' && next === 'ended') allowed = 'ended';
      } else {
        throw codedError('app/call-forbidden', 'Это действие доступно только участникам звонка.');
      }
      if (!allowed) throw codedError('app/call-ended', 'Звонок уже завершён.');
      var now = Date.now();
      call.status = allowed;
      call.endedAt = now;
      call.endedBy = uid;
      call.updatedAt = now;
      writeStore(data);
      emitCalls(id);
      return true;
    });
  }

  function addCallCandidates(callId, side, candidates) {
    return delay(30).then(function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(callId || '').trim();
      var call = data.calls ? data.calls[id] : null;
      if (!call) throw codedError('app/call-not-found', 'Звонок не найден или уже завершён.');
      var clean = cleanCallCandidates(candidates);
      if (!clean.length) return 0;
      var field = '';
      if (side === 'caller') {
        if (call.callerId !== uid) throw codedError('app/call-forbidden', 'Это действие доступно только участникам звонка.');
        if (call.status !== 'ringing' && call.status !== 'accepted') throw codedError('app/call-ended', 'Звонок уже завершён.');
        field = 'callerCandidates';
      } else if (side === 'callee') {
        if (call.calleeId !== uid) throw codedError('app/call-forbidden', 'Это действие доступно только участникам звонка.');
        if (call.status !== 'accepted') throw codedError('app/call-ended', 'Звонок уже завершён.');
        field = 'calleeCandidates';
      } else {
        throw codedError('app/call-invalid', 'Не удалось отправить данные звонка.');
      }
      var list = Array.isArray(call[field]) ? call[field] : [];
      var seen = {};
      list.forEach(function (item) { seen[JSON.stringify(item)] = true; });
      clean.forEach(function (item) {
        var key = JSON.stringify(item);
        if (seen[key] || list.length >= CALL_MAX_CANDIDATES) return;
        seen[key] = true;
        list.push(item);
      });
      call[field] = list;
      call.updatedAt = Date.now();
      writeStore(data);
      emitCalls(id);
      return list.length;
    });
  }

  function deleteCall(callId) {
    return delay(40).then(function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(callId || '').trim();
      var call = data.calls ? data.calls[id] : null;
      if (!call) return true;
      if (call.callerId !== uid && call.calleeId !== uid) {
        throw codedError('app/call-forbidden', 'Это действие доступно только участникам звонка.');
      }
      if (CALL_TERMINAL.indexOf(call.status) === -1) {
        throw codedError('app/call-ended', 'Сначала завершите звонок.');
      }
      delete data.calls[id];
      writeStore(data);
      emitCalls(id);
      return true;
    });
  }

  /* ============================================================
     Групповые звонки (mesh-сигналинг в localStorage)
     ============================================================ */

  var GROUP_SIGNAL_NONCE_RE = /^[A-Za-z0-9_-]{8,64}$/;

  function cleanSignalNonce(value) {
    var nonce = String(value || '').trim();
    return GROUP_SIGNAL_NONCE_RE.test(nonce) ? nonce : '';
  }

  function groupCallAccessError(call, uid) {
    if (!call) return codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
    if (call.status !== 'active') return codedError('app/group-call-ended', 'Звонок уже завершён.');
    if (!Array.isArray(call.members) || call.members.indexOf(uid) === -1) {
      return codedError('app/group-call-forbidden', 'Это действие доступно только участникам группы.');
    }
    return null;
  }

  function watchMyGroupCalls(uid, onData, onError) {
    var target = String(uid || (currentUser && currentUser.uid) || '').trim();
    if (!target) {
      var error = codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { uid: target, callback: onData };
    groupCallListListeners.push(entry);
    setTimeout(function () {
      if (groupCallListListeners.indexOf(entry) !== -1) {
        safeCall(onData, activeGroupCallsSnapshot(target));
      }
    }, 30);
    return Promise.resolve(function () {
      var index = groupCallListListeners.indexOf(entry);
      if (index !== -1) groupCallListListeners.splice(index, 1);
    });
  }

  function watchGroupCall(chatId, onData, onError) {
    var id = String(chatId || '').trim();
    if (!id) {
      var error = codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { chatId: id, callback: onData };
    groupCallListeners.push(entry);
    setTimeout(function () {
      if (groupCallListeners.indexOf(entry) !== -1) safeCall(onData, groupCallSnapshot(id));
    }, 30);
    return Promise.resolve(function () {
      var index = groupCallListeners.indexOf(entry);
      if (index !== -1) groupCallListeners.splice(index, 1);
    });
  }

  function watchGroupParticipants(chatId, onData, onError) {
    var id = String(chatId || '').trim();
    if (!id) {
      var error = codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { chatId: id, callback: onData };
    groupParticipantListeners.push(entry);
    setTimeout(function () {
      if (groupParticipantListeners.indexOf(entry) !== -1) safeCall(onData, groupParticipantsSnapshot(id));
    }, 30);
    return Promise.resolve(function () {
      var index = groupParticipantListeners.indexOf(entry);
      if (index !== -1) groupParticipantListeners.splice(index, 1);
    });
  }

  function watchGroupSignals(chatId, uid, onData, onError) {
    var id = String(chatId || '').trim();
    var target = String(uid || (currentUser && currentUser.uid) || '').trim();
    if (!id || !target) {
      var error = codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      if (onError) { try { onError(error); } catch (err) { console.error(err); } }
      return Promise.reject(error);
    }
    var entry = { chatId: id, uid: target, callback: onData };
    groupSignalListeners.push(entry);
    setTimeout(function () {
      if (groupSignalListeners.indexOf(entry) !== -1) safeCall(onData, groupIncomingSignalsSnapshot(id, target));
    }, 30);
    return Promise.resolve(function () {
      var index = groupSignalListeners.indexOf(entry);
      if (index !== -1) groupSignalListeners.splice(index, 1);
    });
  }

  // Межвкладочная блокировка для операций, где важен атомарный
  // «прочитать → проверить → записать» (например, одновременный старт
  // звонка в двух вкладках). В облаке эту роль играет транзакция Firestore.
  function withDemoLock(name, fn) {
    try {
      if (typeof navigator !== 'undefined' && navigator.locks &&
          typeof navigator.locks.request === 'function') {
        return navigator.locks.request('ilyustogram-demo-' + name, function () { return fn(); });
      }
    } catch (error) {}
    return Promise.resolve().then(fn);
  }

  // Все изменения групповых звонков в демо выполняются под одним общим
  // замком: «прочитать → изменить → записать» в localStorage не атомарно
  // между вкладками, а в облаке это обеспечивает транзакция/правила.
  function mutateGroupCall(ms, fn) {
    return delay(ms).then(function () {
      return withDemoLock('group-calls', fn);
    });
  }

  function createGroupCall(input) {
    return mutateGroupCall(55, function () {
      var data = readStore();
      var uid = requireUid();
      assertNotRestricted(data, uid, true);
      var src = input || {};
      var chatId = String(src.chatId || '').trim();
      var kind = src.kind === 'video' ? 'video' : (src.kind === 'audio' ? 'audio' : '');
      if (!kind || !chatId) {
        throw codedError('app/group-call-invalid', 'Не удалось начать групповой звонок. Обновите страницу и попробуйте снова.');
      }
      if (!isPlainObject(data.groupCalls)) data.groupCalls = {};
      var chat = data.chats[chatId];
      if (!chat || chat.type !== 'group' || !Array.isArray(chat.members) || chat.members.length < 2 ||
          chat.members.indexOf(uid) === -1) {
        throw codedError('app/group-call-chat', 'Групповые звонки доступны только в групповых чатах.');
      }
      var existing = data.groupCalls[chatId];
      if (existing && existing.status === 'active') {
        throw codedError('app/group-call-busy', 'В группе уже идёт звонок. Попробуйте присоединиться к нему.');
      }
      var now = Date.now();
      var members = chat.members.filter(function (id) { return typeof id === 'string' && id.length > 0; });
      data.groupCalls[chatId] = {
        chatId: chatId,
        callerId: uid,
        kind: kind,
        status: 'active',
        members: members,
        createdAt: now,
        updatedAt: now,
        endedAt: null,
        endedBy: '',
        participants: {},
        signals: {}
      };
      writeStore(data);
      emitGroupCalls(chatId);
      return chatId;
    });
  }

  function joinGroupCall(chatId, opts) {
    return mutateGroupCall(35, function () {
      var data = readStore();
      var uid = requireUid();
      assertNotRestricted(data, uid, true);
      var id = String(chatId || '').trim();
      var call = data.groupCalls ? data.groupCalls[id] : null;
      var accessError = groupCallAccessError(call, uid);
      if (accessError) throw accessError;
      var src = opts || {};
      var now = Date.now();
      if (!isPlainObject(call.participants)) call.participants = {};
      call.participants[uid] = {
        uid: uid,
        muted: !!src.muted,
        cameraOn: !!src.cameraOn,
        joinedAt: now,
        updatedAt: now
      };
      call.updatedAt = now;
      writeStore(data);
      emitGroupCalls(id);
      return true;
    });
  }

  function updateGroupParticipant(chatId, patch) {
    return mutateGroupCall(25, function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var call = data.groupCalls ? data.groupCalls[id] : null;
      var accessError = groupCallAccessError(call, uid);
      if (accessError) throw accessError;
      var part = call.participants ? call.participants[uid] : null;
      if (!part) throw codedError('app/group-call-ended', 'Звонок уже завершён.');
      var src = patch || {};
      var now = Date.now();
      part.muted = !!src.muted;
      part.cameraOn = !!src.cameraOn;
      part.updatedAt = now;
      call.updatedAt = now;
      writeStore(data);
      emitGroupCalls(id);
      return true;
    });
  }

  function leaveGroupCall(chatId) {
    return mutateGroupCall(30, function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var call = data.groupCalls ? data.groupCalls[id] : null;
      if (!call) return true;
      var changed = false;
      if (isPlainObject(call.participants) && call.participants[uid]) {
        delete call.participants[uid];
        changed = true;
      }
      if (isPlainObject(call.signals)) {
        Object.keys(call.signals).forEach(function (sigId) {
          var sig = call.signals[sigId];
          if (sig && sig.from === uid) {
            delete call.signals[sigId];
            changed = true;
          }
        });
      }
      if (changed) {
        call.updatedAt = Date.now();
        writeStore(data);
        emitGroupCalls(id);
      }
      return true;
    });
  }

  function endGroupCall(chatId) {
    return mutateGroupCall(40, function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var call = data.groupCalls ? data.groupCalls[id] : null;
      if (!call) throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      if (call.status === 'ended') throw codedError('app/group-call-ended', 'Звонок уже завершён.');
      if (!Array.isArray(call.members) || call.members.indexOf(uid) === -1) {
        throw codedError('app/group-call-forbidden', 'Это действие доступно только участникам группы.');
      }
      var now = Date.now();
      call.status = 'ended';
      call.endedAt = now;
      call.endedBy = uid;
      call.updatedAt = now;
      writeStore(data);
      emitGroupCalls(id);
      return true;
    });
  }

  function cleanupGroupCall(chatId) {
    return mutateGroupCall(40, function () {
      var data = readStore();
      requireUid();
      var id = String(chatId || '').trim();
      var call = data.groupCalls ? data.groupCalls[id] : null;
      if (!call) return true;
      if (call.status !== 'ended') return false;
      delete data.groupCalls[id];
      writeStore(data);
      emitGroupCalls(id);
      return true;
    });
  }

  var CALL_CLEANUP_AGE_MS = 24 * 60 * 60 * 1000;

  function cleanupOldCalls(maxAgeMs) {
    return delay(25).then(function () {
      var data = readStore();
      var uid = requireUid();
      var age = Number(maxAgeMs) > 0 ? Number(maxAgeMs) : CALL_CLEANUP_AGE_MS;
      var threshold = Date.now() - age;
      var removed = 0;
      Object.keys(data.calls || {}).forEach(function (callId) {
        var call = data.calls[callId];
        if (!call) return;
        if (call.callerId !== uid && call.calleeId !== uid) return;
        if (CALL_TERMINAL.indexOf(call.status) === -1) return;
        var stamp = Number(call.endedAt || call.updatedAt || call.createdAt) || 0;
        if (stamp > 0 && stamp <= threshold) {
          delete data.calls[callId];
          removed += 1;
        }
      });
      if (removed) {
        writeStore(data);
        emitCalls();
      }
      return removed;
    });
  }

  function cleanupOldGroupCalls(maxAgeMs) {
    return delay(25).then(function () {
      var data = readStore();
      var uid = requireUid();
      var age = Number(maxAgeMs) > 0 ? Number(maxAgeMs) : CALL_CLEANUP_AGE_MS;
      var threshold = Date.now() - age;
      var removedIds = [];
      Object.keys(data.groupCalls || {}).forEach(function (chatId) {
        var call = data.groupCalls[chatId];
        if (!call || call.status !== 'ended') return;
        if (!Array.isArray(call.members) || call.members.indexOf(uid) === -1) return;
        var stamp = Number(call.endedAt || call.updatedAt || call.createdAt) || 0;
        if (stamp > 0 && stamp <= threshold) {
          delete data.groupCalls[chatId];
          removedIds.push(chatId);
        }
      });
      if (removedIds.length) {
        writeStore(data);
        removedIds.forEach(function (chatId) { emitGroupCalls(chatId); });
      }
      return removedIds.length;
    });
  }

  function sendGroupSignal(chatId, input) {
    return mutateGroupCall(30, function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var call = data.groupCalls ? data.groupCalls[id] : null;
      var accessError = groupCallAccessError(call, uid);
      if (accessError) throw accessError;
      var src = input || {};
      var to = String(src.to || '').trim();
      var nonce = cleanSignalNonce(src.nonce);
      var type = src.sdp && src.sdp.type === 'answer' ? 'answer' : 'offer';
      var sdp = cleanCallSdp(src.sdp, type);
      if (!to || to === uid || call.members.indexOf(to) === -1 || !nonce || !sdp) {
        throw codedError('app/group-call-invalid', 'Не удалось отправить данные звонка.');
      }
      if (!isPlainObject(call.signals)) call.signals = {};
      var now = Date.now();
      var sigId = uid + '__' + to;
      call.signals[sigId] = {
        from: uid,
        to: to,
        nonce: nonce,
        sdp: sdp,
        candidates: [],
        createdAt: now,
        updatedAt: now
      };
      call.updatedAt = now;
      writeStore(data);
      emitGroupCalls(id);
      return true;
    });
  }

  function addGroupSignalCandidates(chatId, to, candidates) {
    return mutateGroupCall(25, function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var call = data.groupCalls ? data.groupCalls[id] : null;
      var accessError = groupCallAccessError(call, uid);
      if (accessError) throw accessError;
      var target = String(to || '').trim();
      var clean = cleanCallCandidates(candidates);
      if (!target || !clean.length) return 0;
      var sig = call.signals ? call.signals[uid + '__' + target] : null;
      if (!sig || sig.from !== uid) {
        throw codedError('app/group-call-not-found', 'Звонок не найден или уже завершён.');
      }
      var list = Array.isArray(sig.candidates) ? sig.candidates : [];
      var seen = {};
      list.forEach(function (item) { seen[JSON.stringify(item)] = true; });
      clean.forEach(function (item) {
        var key = JSON.stringify(item);
        if (seen[key] || list.length >= CALL_MAX_CANDIDATES) return;
        seen[key] = true;
        list.push(item);
      });
      sig.candidates = list;
      var now = Date.now();
      sig.updatedAt = now;
      call.updatedAt = now;
      writeStore(data);
      emitGroupCalls(id);
      return list.length;
    });
  }

  // Удаление своего исходящего сигнала собеседнику (он вышел из звонка
  // или перезашёл — старый сигнал больше не нужен).
  function deleteGroupSignal(chatId, to) {
    return mutateGroupCall(20, function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(chatId || '').trim();
      var target = String(to || '').trim();
      if (!id || !target || target === uid) return true;
      var call = data.groupCalls ? data.groupCalls[id] : null;
      if (!call || !isPlainObject(call.signals)) return true;
      var sigId = uid + '__' + target;
      var sig = call.signals[sigId];
      if (sig && sig.from === uid) {
        delete call.signals[sigId];
        call.updatedAt = Date.now();
        writeStore(data);
        emitGroupCalls(id);
      }
      return true;
    });
  }

  /* ============================================================
     Чаты
     ============================================================ */

  function getChat(chatId) {
    return delay(40).then(function () {
      var data = readStore();
      var chat = data.chats[chatId];
      if (!chat) return null;
      var uid = currentUser ? currentUser.uid : DEFAULT_UID;
      var raw = rawChatsFor(uid).filter(function (item) { return item.id === chatId; })[0];
      if (!raw) return null;
      return decryptChatRow(raw).catch(function () {
        var fallback = Object.assign({}, raw);
        if (fallback.lastMessage && fallback.lastMessage.enc) fallback.lastMessage = lockedLastMessage(fallback.lastMessage);
        if (fallback.pinned && fallback.pinned.enc) fallback.pinned = lockedPinned(fallback.pinned);
        fallback.decryptLocked = true;
        return fallback;
      });
    });
  }

  function createDirectChat(otherUid) {
    return delay(140).then(function () {
      var data = readStore();
      var uid = requireUid();
      assertNotRestricted(data, uid, true);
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
      return tryEnableChatEncryption(chatId).catch(function () { return null; }).then(function () {
        return chatId;
      });
    });
  }

  function createGroupChat(title, memberUids, options) {
    return delay(160).then(function () {
      var data = readStore();
      var uid = requireUid();
      assertNotRestricted(data, uid, true);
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
      return tryEnableChatEncryption(chatId).catch(function () { return null; }).then(function () {
        return chatId;
      });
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

  function stickerVideoBaseType(blob, fallback) {
    var raw = String((blob && blob.type) || fallback || '').toLowerCase();
    if (/^video\/webm(;|$)/.test(raw)) return 'video/webm';
    if (/^video\/mp4(;|$)/.test(raw)) return 'video/mp4';
    return '';
  }

  // Видео-стикер: в коллекции и сообщении хранится постер (url) и ссылка
  // на файл в stickerFiles (в демо — data URL в localStorage).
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
    var meta = animatedStickerMeta(sticker);
    if (sticker && sticker.animated === true && !meta) throw codedError('app/sticker-invalid', 'Некорректный стикер');
    var attachment = {
      kind: 'sticker',
      id: String(sticker.id || '').slice(0, 60),
      packId: String(sticker.packId || '').slice(0, 60),
      name: String(sticker.name || 'Стикер').slice(0, 60),
      url: url,
      path: '',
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
      // id варианта — его номер по порядку (0, 1, 2, …), как в облаке.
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
      assertNotRestricted(data, uid, false);

      var text = String(opts.text || '').trim().slice(0, 4000);
      var file = opts.file || null;
      var sticker = opts.sticker || null;
      var poll = null;
      if (opts.poll) {
        if (file || sticker) {
          throw codedError('app/poll-invalid', 'Опрос нельзя прикрепить к файлу или стикеру.');
        }
        poll = cleanPollInput(opts.poll);
        text = '';
      }
      var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
      var createdAt = Date.now();
      var messageId = 'm_' + createdAt.toString(36) + '_' + Math.random().toString(36).slice(2, 7);
      var uploadId = messageId;

      var attachmentPromise = Promise.resolve({ attachment: null, dataUrl: '' });
      if (poll) {
        attachmentPromise = Promise.resolve({ attachment: null, dataUrl: '' });
      } else if (sticker) {
        if (!isStickerUrl(sticker.url) || (sticker.animated === true && !animatedStickerMeta(sticker))) {
          throw codedError('app/sticker-invalid', 'Некорректный стикер');
        }
        attachmentPromise = Promise.resolve({ attachment: stickerAttachment(sticker), dataUrl: '' });
      } else if (file) {
        if (file.size > MAX_FILE) {
          throw new Error('В демо-режиме файлы больше 1,5 МБ не сохраняются. В полной версии можно отправлять до 20 МБ.');
        }
        if (onProgress) onProgress(12);
        attachmentPromise = readFileAsDataURL(file).then(function (url) {
          if (onProgress) onProgress(100);
          return { attachment: buildAttachment(file, url, opts.kind, opts.duration), dataUrl: url };
        });
      }

      return attachmentPromise.then(function (prepared) {
        var attachment = prepared.attachment;
        if (!text && !attachment && !poll) throw new Error('Сообщение пустое');

        return prepareChatForSending(chatId, chat).then(function (cryptoInfo) {
          var encrypted = !!(cryptoInfo && cryptoInfo.encrypted && cryptoInfo.keyInfo);
          var keyInfo = encrypted ? cryptoInfo.keyInfo : null;
          var uploadPromise = Promise.resolve(null);
          if (encrypted && attachment && attachment.kind !== 'sticker') {
            uploadPromise = encryptDemoAttachment(keyInfo, uploadId, chatId, attachment, prepared.dataUrl);
          }

          return uploadPromise.then(function (encUpload) {
            // Перечитываем хранилище: включение шифрования в чате могло
            // переписать его, пока мы читали файл.
            var fresh = readStore();
            var chatNow = fresh.chats && fresh.chats[chatId];
            if (!chatNow) throw new Error('Чат не найден');
            if (!Array.isArray(chatNow.members) || chatNow.members.indexOf(uid) === -1) {
              throw new Error('Вы не участник этого чата');
            }
            var sender = (fresh.users && fresh.users[uid]) || { name: 'Участник', photoURL: '' };
            var preview = messagePreview(text, attachment, poll);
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
                if (value && mentions.indexOf(value) === -1 && mentions.length < 50 && chatNow.members.indexOf(value) !== -1) {
                  mentions.push(value);
                }
              });
            }

            var buildPromise;
            if (encrypted) {
              var plainAttachment = attachment || null;
              if (encUpload && encUpload.attachment) plainAttachment = encUpload.attachment;
              var payload = {
                v: 1,
                text: poll ? '' : text,
                attachment: plainAttachment,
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
                  id: messageId,
                  senderId: uid,
                  senderName: sender.name,
                  senderPhoto: sender.photoURL || '',
                  text: '',
                  attachment: poll ? null : (plainAttachment ? messageAttachmentStub(plainAttachment, uploadId) : null),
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
                    messageId: messageId,
                    text: '',
                    senderId: uid,
                    senderName: sender.name,
                    type: 'text',
                    mentions: [],
                    createdAt: createdAt,
                    encrypted: true,
                    keyEpoch: keyInfo.epoch,
                    enc: encs[1]
                  },
                  upload: encUpload ? encUpload.upload : null
                };
              });
            } else {
              var plainMessage = {
                id: messageId,
                senderId: uid,
                senderName: sender.name,
                senderPhoto: sender.photoURL || '',
                text: poll ? '' : text,
                attachment: poll ? null : (attachment || null),
                replyTo: replyTo,
                mentions: mentions,
                reactions: {},
                createdAt: createdAt
              };
              if (poll) plainMessage.poll = poll;
              buildPromise = Promise.resolve({
                message: plainMessage,
                lastMessage: {
                  messageId: messageId,
                  text: preview.text,
                  senderId: uid,
                  senderName: sender.name,
                  type: preview.type,
                  mentions: mentions.slice(),
                  createdAt: createdAt
                },
                upload: null
              });
            }

            return buildPromise.then(function (built) {
              if (built.upload) {
                if (!isPlainObject(fresh.uploads)) fresh.uploads = {};
                fresh.uploads[built.upload.id] = built.upload;
              }
              fresh.messages[chatId] = fresh.messages[chatId] || [];
              fresh.messages[chatId].push(built.message);
              chatNow.lastMessageAt = createdAt;
              chatNow.lastMessage = built.lastMessage;
              chatNow.reads = chatNow.reads || {};
              chatNow.reads[uid] = createdAt;
              chatNow.unread = chatNow.unread || {};
              chatNow.unread[uid] = 0;
              (chatNow.members || []).forEach(function (memberId) {
                if (memberId && memberId !== uid) {
                  chatNow.unread[memberId] = (Number(chatNow.unread[memberId]) || 0) + 1;
                }
              });
              chatNow.typing = chatNow.typing || {};
              delete chatNow.typing[uid];

              writeStore(fresh);
              emitMessages(chatId);
              emitChats();
              return messageId;
            });
          });
        });
      });
    });
  }

  function votePoll(chatId, messageId, optionId) {
    return delay(60).then(function () {
      var data = readStore();
      var uid = requireUid();
      assertNotRestricted(data, uid, false);
      var chat = data.chats[chatId];
      if (!chat || !Array.isArray(chat.members) || chat.members.indexOf(uid) === -1) {
        throw codedError('app/message-forbidden', 'Вы не участник этого чата.');
      }
      var message = findMessage(data, chatId, String(messageId || '').trim());
      if (!message || message.deleted) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      var poll = message.poll;
      if (!poll || !Array.isArray(poll.options)) throw codedError('app/poll-invalid', 'Опрос не найден.');
      var rawOpt = String(optionId == null ? '' : optionId).trim();
      var optIndex = Number(rawOpt);
      if (!rawOpt || !isFinite(optIndex) || Math.floor(optIndex) !== optIndex || optIndex < 0 || optIndex >= poll.options.length) {
        throw codedError('app/poll-invalid', 'Вариант ответа не найден.');
      }
      var optionCount = poll.options.length;
      poll.votes = Object.assign({}, poll.votes || {});
      var current = Array.isArray(poll.votes[uid]) ? poll.votes[uid] : [];
      var mine = [];
      current.forEach(function (value) {
        var index = Number(value);
        if (isFinite(index) && Math.floor(index) === index && index >= 0 && index < optionCount && mine.indexOf(index) === -1) mine.push(index);
      });
      var next;
      if (poll.multiple) {
        var index = mine.indexOf(optIndex);
        if (index === -1) next = mine.concat([optIndex]);
        else next = mine.filter(function (id) { return id !== optIndex; });
      } else {
        next = [optIndex];
      }
      if (next.length) poll.votes[uid] = next;
      else delete poll.votes[uid];
      writeStore(data);
      emitMessages(chatId);
      return next;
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

  var REACTION_EMOJIS = ['❤️', '🥰', '😍', '😘', '👍', '👏', '😂', '🥳', '😮', '🔥', '🎉', '✨', '😢', '😭', '🙏', '🤝', '💪', '👌', '👎', '😡', '🤔', '🤯', '😱', '💯'];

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
      assertNotRestricted(data, uid, false);
      var chat = data.chats[chatId];
      if (!chat) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      var message = findMessage(data, chatId, messageId);
      if (!message || message.deleted) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      if (message.senderId !== uid) throw codedError('app/message-forbidden', 'Редактировать можно только свои сообщения.');
      if (message.poll) throw codedError('app/message-forbidden', 'Опросы нельзя редактировать.');
      var text = String(rawText == null ? '' : rawText).trim().slice(0, 4000);

      var encryptedContext = !!(message.enc || chat.encrypted === true);
      if (!encryptedContext) {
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
      }

      if (!Crypto || !Crypto.supported) {
        throw codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.');
      }
      if (cryptoState.status !== 'ready' || !cryptoIdentity) {
        throw codedError('app/crypto-locked', 'Сообщения этого чата сейчас недоступны на этом устройстве.');
      }
      var msgEpoch = message.enc ? (Number(message.keyEpoch) || 1) : (Number(chat.keyEpoch) || 1);
      var chatEpoch = Number(chat.keyEpoch) || 1;
      var basePromise = message.enc
        ? getChatKeyFor(chatId, msgEpoch).then(function (keyInfo) {
            return Crypto.decryptJson(keyInfo.key, message.enc);
          }).then(function (payload) {
            return payload && typeof payload === 'object' ? payload : {};
          }).catch(function () {
            throw codedError('app/crypto-key-missing', 'Не удалось открыть сообщение для редактирования. Обновите страницу.');
          })
        : Promise.resolve({
            text: String(message.text || ''),
            attachment: message.attachment || null,
            replyTo: message.replyTo || null,
            mentions: Array.isArray(message.mentions) ? message.mentions : []
          });

      return basePromise.then(function (base) {
        return Promise.all([
          getChatKeyFor(chatId, msgEpoch),
          getChatKeyFor(chatId, chatEpoch)
        ]).then(function (keys) {
          var msgKey = keys[0];
          var chatKey = keys[1];
          var attachment = base.attachment || null;
          if (!text && !attachment) throw codedError('app/message-empty', 'Текст сообщения не может быть пустым.');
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
          return Crypto.encryptJson(msgKey.key, payload).then(function (enc) {
            var fresh = readStore();
            var fchat = fresh.chats && fresh.chats[chatId];
            if (!fchat) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
            var fmessage = findMessage(fresh, chatId, messageId);
            if (!fmessage || fmessage.deleted) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
            if (fmessage.senderId !== uid) throw codedError('app/message-forbidden', 'Редактировать можно только свои сообщения.');
            if (fmessage.poll) throw codedError('app/message-forbidden', 'Опросы нельзя редактировать.');
            var now = Date.now();
            var wasEncrypted = !!fmessage.enc;
            fmessage.enc = enc;
            fmessage.keyEpoch = msgEpoch;
            fmessage.encrypted = true;
            fmessage.text = '';
            fmessage.replyTo = null;
            fmessage.mentions = [];
            fmessage.editedAt = now;
            if (attachment && attachment.kind !== 'sticker') {
              fmessage.attachment = messageAttachmentStub(attachment);
            } else if (!wasEncrypted || (attachment && attachment.kind === 'sticker')) {
              // Стикер живёт только в зашифрованном payload; в документе — null.
              fmessage.attachment = null;
            }

            var chatUpdateJobs = [];
            var chatUpdate = {};
            if (fchat.lastMessage && fchat.lastMessage.messageId === messageId) {
              chatUpdateJobs.push(Crypto.encryptJson(chatKey.key, {
                v: 1,
                text: preview.text,
                type: preview.type,
                mentions: mentions
              }).then(function (lastEnc) {
                chatUpdate.lastMessage = Object.assign({}, fchat.lastMessage, {
                  text: '',
                  type: 'text',
                  mentions: [],
                  encrypted: true,
                  keyEpoch: chatEpoch,
                  enc: lastEnc
                });
              }));
            }
            if (fchat.pinned && fchat.pinned.messageId === messageId) {
              chatUpdateJobs.push(Crypto.encryptJson(chatKey.key, {
                v: 1,
                text: String(preview.text || 'Сообщение').slice(0, 300)
              }).then(function (pinEnc) {
                chatUpdate.pinned = Object.assign({}, fchat.pinned, {
                  text: '',
                  encrypted: true,
                  keyEpoch: chatEpoch,
                  enc: pinEnc
                });
              }));
            }
            return Promise.all(chatUpdateJobs).then(function () {
              if (chatUpdate.lastMessage) fchat.lastMessage = chatUpdate.lastMessage;
              if (chatUpdate.pinned) fchat.pinned = chatUpdate.pinned;
              writeStore(fresh);
              emitChatsAndMessages(chatId);
              return { text: text, preview: preview };
            });
          });
        });
      });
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
      var candidateUploads = collectUploadIdsFromMessage(message);
      message.text = '';
      message.attachment = null;
      delete message.poll;
      delete message.attachments;
      delete message.attachment2;
      delete message.enc;
      delete message.keyEpoch;
      delete message.encrypted;
      message.deleted = true;
      message.deletedAt = Date.now();
      message.reactions = {};
      if (chat.lastMessage && chat.lastMessage.messageId === messageId) {
        chat.lastMessage = systemLastMessage(chat.lastMessage, 'Сообщение удалено');
      }
      if (chat.pinned && chat.pinned.messageId === messageId) chat.pinned = null;
      cleanupUploads(data, candidateUploads);
      writeStore(data);
      emitChatsAndMessages(chatId);
      return true;
    });
  }

  function setReaction(chatId, messageId, emoji) {
    return delay(50).then(function () {
      var data = readStore();
      var uid = requireUid();
      assertNotRestricted(data, uid, false);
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
      return rotateChatMembers(data, chat, chat.members.slice()).then(function () {
        writeStore(data);
        emitChats();
      });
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
      return rotateChatMembers(data, chat, chat.members.slice()).then(function () {
        writeStore(data);
        emitChats();
      });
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
      return rotateChatMembers(data, chat, chat.members.slice()).then(function () {
        writeStore(data);
        emitChats();
      });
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
        chat.updatedAt = Date.now();
        writeStore(data);
        emitChats();
        return;
      }
      var messageId = String(message.id || message.messageId || '').slice(0, 128);
      if (!messageId) throw codedError('app/message-missing', 'Сообщение не найдено или уже удалено.');
      var preview = message.deleted
        ? { text: 'Сообщение удалено', type: 'text' }
        : messagePreview(message.text || '', message.attachment || null, message.poll || null);
      var base = {
        messageId: messageId,
        senderId: String(message.senderId || '').slice(0, 128),
        senderName: String(message.senderName || 'Участник').slice(0, 80),
        createdAt: Date.now()
      };
      if (chat.encrypted === true && !message.deleted) {
        if (message.locked) {
          throw codedError('app/crypto-key-missing', 'Сообщение пока недоступно. Попробуйте обновить страницу.');
        }
        if (!Crypto || !Crypto.supported) {
          throw codedError('app/crypto-unsupported', 'Этот чат сейчас недоступен в этом браузере.');
        }
        if (cryptoState.status !== 'ready' || !cryptoIdentity) {
          throw codedError('app/crypto-locked', 'Сообщения этого чата сейчас недоступны на этом устройстве.');
        }
        var epoch = Number(chat.keyEpoch) || 1;
        return getChatKeyFor(chatId, epoch).then(function (keyInfo) {
          return Crypto.encryptJson(keyInfo.key, {
            v: 1,
            text: String(preview.text || 'Сообщение').slice(0, 300)
          });
        }).then(function (enc) {
          chat.pinned = Object.assign({}, base, {
            text: '',
            encrypted: true,
            keyEpoch: epoch,
            enc: enc
          });
          chat.updatedAt = Date.now();
          writeStore(data);
          emitChats();
        });
      }
      chat.pinned = Object.assign({}, base, { text: String(preview.text || 'Сообщение').slice(0, 300) });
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
      var packId = String((pack && pack.packId) || '').trim();
      if (packId && !/^[A-Za-z0-9_-]{1,64}$/.test(packId)) {
        throw codedError('app/sticker-pack-missing', 'Коллекция не найдена — возможно, она уже удалена.');
      }
      var data = readStore();
      data.stickerPacks = data.stickerPacks || {};
      data.stickerFiles = data.stickerFiles || {};
      var existing = packId ? data.stickerPacks[packId] : null;
      if (packId && !existing) {
        throw codedError('app/sticker-pack-missing', 'Коллекция не найдена — возможно, она уже удалена.');
      }
      var existingFiles = {};
      if (existing) {
        (existing.stickers || []).forEach(function (item) {
          var meta = animatedStickerMeta(item);
          if (meta) existingFiles[meta.fileId] = meta;
        });
      }
      var input = (pack && pack.stickers) || [];
      var stickers = [];
      var newFiles = {};
      var keptFileIds = {};
      var chain = Promise.resolve();
      input.forEach(function (item, index) {
        chain = chain.then(function () {
          if (!item) return null;
          var url = String(item.url || '');
          if (!isStickerUrl(url)) return null;
          var name = String(item.name || ('Стикер ' + (index + 1))).trim().slice(0, 40) || ('Стикер ' + (index + 1));
          var rawId = String(item.id || '');
          var id = /^[A-Za-z0-9_-]{1,60}$/.test(rawId) ? rawId : '';
          if (!id || stickers.some(function (entry) { return entry.id === id; })) {
            id = 's' + (index + 1) + '_' + Date.now().toString(36) + (index ? '_' + index : '');
          }
          if (item.animated === true) {
            if (item.videoBlob) {
              var blob = item.videoBlob;
              var baseType = stickerVideoBaseType(blob, item.contentType);
              var size = Number(blob && blob.size) || 0;
              if (!baseType || size < 1 || size > STICKER_VIDEO_MAX_BYTES) {
                throw codedError('app/sticker-video-invalid', 'Не удалось сохранить видео-стикер');
              }
              return readFileAsDataURL(blob).then(function (dataUrl) {
                var fileId = 'sf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
                newFiles[fileId] = { contentType: baseType, size: size, dataUrl: dataUrl, createdAt: Date.now() };
                stickers.push({
                  id: id,
                  name: name,
                  url: url,
                  contentType: baseType,
                  animated: true,
                  fileId: fileId,
                  fileSize: size,
                  fileChunks: 1
                });
              });
            }
            var existingMeta = animatedStickerMeta(item);
            if (!existingMeta || !existingFiles[existingMeta.fileId]) {
              throw codedError('app/sticker-video-invalid', 'Не удалось сохранить видео-стикер');
            }
            keptFileIds[existingMeta.fileId] = true;
            stickers.push({
              id: id,
              name: name,
              url: url,
              contentType: existingMeta.contentType,
              animated: true,
              fileId: existingMeta.fileId,
              fileSize: existingMeta.fileSize,
              fileChunks: existingMeta.fileChunks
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
        if (stickers.some(function (item) { return item.url.length > 200000; }) || totalChars > 900000) {
          throw codedError('app/sticker-pack-large', 'Коллекция слишком большая для сохранения. Уменьшите картинки или уберите часть стикеров.');
        }

        Object.keys(newFiles).forEach(function (fileId) { data.stickerFiles[fileId] = newFiles[fileId]; });
        Object.keys(existingFiles).forEach(function (fileId) {
          if (!keptFileIds[fileId]) delete data.stickerFiles[fileId];
        });
        var now = Date.now();
        var id = existing ? packId : ('sp_' + now.toString(36) + Math.random().toString(36).slice(2, 6));
        var packData;
        if (existing) {
          packData = {
            title: title,
            stickers: stickers,
            builtin: false,
            order: Number(existing.order) || now,
            createdBy: existing.createdBy || uid,
            createdAt: existing.createdAt || now,
            updatedAt: now
          };
        } else {
          packData = {
            title: title,
            stickers: stickers,
            builtin: false,
            order: now,
            createdBy: uid,
            createdAt: now,
            updatedAt: now
          };
        }
        data.stickerPacks[id] = packData;
        writeStore(data);
        return Object.assign({ id: id }, data.stickerPacks[id]);
      });
    });
  }

  function deleteStickerPack(packId) {
    return delay(100).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var data = readStore();
      var pack = data.stickerPacks && data.stickerPacks[packId];
      if (pack) {
        (pack.stickers || []).forEach(function (item) {
          var meta = animatedStickerMeta(item);
          if (meta && data.stickerFiles) delete data.stickerFiles[meta.fileId];
        });
        delete data.stickerPacks[packId];
        writeStore(data);
      }
    });
  }

  // В демо видео-стикер хранится как data URL в data.stickerFiles[fileId].
  // Читаем только нужный файл, не клонируя всё хранилище целиком.
  function readStickerMediaDataUrl(fileId) {
    if (!fileId) return '';
    if (memoryOnly) {
      var mem = memoryData && memoryData.stickerFiles && memoryData.stickerFiles[fileId];
      return mem && typeof mem.dataUrl === 'string' ? mem.dataUrl : '';
    }
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return '';
      var parsed = JSON.parse(raw);
      var file = parsed && parsed.stickerFiles && parsed.stickerFiles[fileId];
      return file && typeof file.dataUrl === 'string' ? file.dataUrl : '';
    } catch (error) {
      return '';
    }
  }

  function loadStickerMedia(sticker) {
    return delay(20).then(function () {
      var meta = animatedStickerMeta(sticker);
      if (!meta) throw codedError('app/sticker-invalid', 'Некорректный стикер');
      var dataUrl = readStickerMediaDataUrl(meta.fileId);
      if (!dataUrl) throw codedError('app/sticker-media-missing', 'Этот стикер больше недоступен.');
      return dataUrl;
    });
  }

  function cachedStickerMediaUrl(sticker) {
    var meta = animatedStickerMeta(sticker);
    if (!meta) return '';
    return readStickerMediaDataUrl(meta.fileId);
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
          description: chat.description || '',
          photoURL: chat.photoURL || '',
          members: (chat.members || []).slice(),
          admins: Array.isArray(chat.admins) ? chat.admins.slice() : [],
          createdBy: chat.createdBy,
          createdAt: chat.createdAt,
          updatedAt: chat.updatedAt || chat.createdAt || null,
          lastMessageAt: chat.lastMessageAt || null,
          pinned: chat.pinned ? Object.assign({}, chat.pinned) : null,
          reads: Object.assign({}, chat.reads || {}),
          typing: Object.assign({}, chat.typing || {}),
          unread: Object.assign({}, chat.unread || {})
        };
      });
    });
  }

  /* ============================================================
     Роли и жалобы
     ============================================================ */

  function saveRole(input) {
    return delay(120).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var name = cleanRoleName(input && input.name);
      if (name.length < ROLE_NAME_MIN) {
        throw codedError('app/role-name', 'Название роли — от 2 до 24 символов.');
      }
      var color = cleanRoleColor(input && input.color);
      if (!color) throw codedError('app/role-color', 'Выберите цвет роли.');
      var roleId = String((input && input.id) || '').trim();
      if (roleId && !/^[A-Za-z0-9_-]{1,64}$/.test(roleId)) {
        throw codedError('app/role-not-found', 'Роль не найдена.');
      }
      var data = readStore();
      data.roles = data.roles || {};
      var lower = name.toLowerCase();
      var taken = Object.keys(data.roles).some(function (id) {
        return id !== roleId && cleanRoleName(data.roles[id] && data.roles[id].name).toLowerCase() === lower;
      });
      if (taken) throw codedError('app/role-name-taken', 'Роль с таким названием уже есть.');
      if (roleId && !data.roles[roleId]) {
        throw codedError('app/role-not-found', 'Роль не найдена — возможно, она уже удалена.');
      }
      var now = Date.now();
      var old = roleId ? data.roles[roleId] : null;
      var id = roleId || ('r_' + now.toString(36) + Math.random().toString(36).slice(2, 6));
      data.roles[id] = {
        id: id,
        name: name,
        color: color,
        createdBy: old ? (old.createdBy || uid) : uid,
        createdAt: old && old.createdAt ? old.createdAt : now,
        updatedAt: now,
        updatedBy: uid
      };
      writeStore(data);
      emitRoles();
      return {
        id: id,
        name: name,
        color: color,
        createdBy: data.roles[id].createdBy,
        createdAt: data.roles[id].createdAt
      };
    });
  }

  function deleteRole(roleId) {
    return delay(110).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var id = String(roleId || '').trim();
      if (!id) return 0;
      var data = readStore();
      data.roles = data.roles || {};
      data.userRoles = data.userRoles || {};
      var removed = 0;
      Object.keys(data.userRoles).forEach(function (userUid) {
        var entry = data.userRoles[userUid];
        var ids = entry && Array.isArray(entry.roleIds) ? entry.roleIds : [];
        if (ids.indexOf(id) === -1) return;
        var next = ids.filter(function (item) { return item !== id; });
        removed += 1;
        if (next.length) data.userRoles[userUid] = { roleIds: next };
        else delete data.userRoles[userUid];
      });
      var existed = !!data.roles[id];
      delete data.roles[id];
      if (existed || removed) {
        writeStore(data);
        emitRoles();
        emitUserRoles();
      }
      return removed;
    });
  }

  function setUserRoles(uid, roleIds) {
    return delay(110).then(function () {
      var adminUid = requireUid();
      if (!isAdmin(adminUid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var target = String(uid || '').trim();
      var data = readStore();
      if (!target || !data.users[target]) {
        throw codedError('app/user-missing', 'Пользователь не найден.');
      }
      var clean = [];
      (Array.isArray(roleIds) ? roleIds : []).forEach(function (id) {
        var value = String(id || '').trim();
        if (value && value.length <= 64 && data.roles && data.roles[value] && clean.indexOf(value) === -1) {
          clean.push(value);
        }
      });
      if (clean.length > 20) {
        throw codedError('app/role-limit', 'У одного пользователя может быть не больше 20 ролей.');
      }
      data.userRoles = data.userRoles || {};
      if (!clean.length) delete data.userRoles[target];
      else data.userRoles[target] = { roleIds: clean, updatedAt: Date.now(), updatedBy: adminUid };
      writeStore(data);
      emitUserRoles();
      return clean;
    });
  }

  function createReport(input) {
    return delay(120).then(function () {
      var uid = requireUid();
      var src = input || {};
      var chatId = String(src.chatId || '').trim();
      var messageId = String(src.messageId || '').trim();
      var invalid = codedError('app/report-invalid', 'Не удалось отправить жалобу. Откройте чат заново и попробуйте ещё раз.');
      if (!chatId || chatId.length > 128 || !messageId || messageId.length > 128) throw invalid;
      var reason = String(src.reason || '').trim();
      if (REPORT_REASONS.indexOf(reason) === -1) throw codedError('app/report-reason', 'Выберите причину жалобы.');
      var attachmentType = String(src.attachmentType || '').trim();
      if (REPORT_ATTACHMENT_TYPES.indexOf(attachmentType) === -1) attachmentType = '';
      var authorUid = String(src.authorUid || '').slice(0, 128).trim();
      if (!authorUid) throw invalid;
      var data = readStore();
      assertNotRestricted(data, uid, true);
      var chat = data.chats[chatId];
      if (!chat || !Array.isArray(chat.members) || chat.members.indexOf(uid) === -1) throw invalid;
      var reportText = function (value, max) { return String(value == null ? '' : value).slice(0, max); };
      var now = Date.now();
      var id = 'rep_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
      var report = {
        id: id,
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
        createdAt: now,
        resolvedBy: null,
        resolvedAt: null
      };
      data.reports = data.reports || {};
      data.reports[id] = report;
      writeStore(data);
      emitReports();
      return id;
    });
  }

  function updateReport(reportId, status) {
    return delay(90).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var id = String(reportId || '').trim();
      var next = String(status || '').trim();
      if (!id) throw codedError('app/report-invalid', 'Жалоба не найдена.');
      if (REPORT_STATUSES.indexOf(next) === -1) throw codedError('app/report-status', 'Не удалось изменить статус жалобы.');
      var data = readStore();
      var report = data.reports && data.reports[id];
      if (!report) throw codedError('app/report-invalid', 'Жалоба не найдена — возможно, она уже удалена.');
      report.status = next;
      report.resolvedBy = next === 'open' ? null : uid;
      report.resolvedAt = next === 'open' ? null : Date.now();
      writeStore(data);
      emitReports();
      return {
        status: report.status,
        resolvedBy: report.resolvedBy,
        resolvedAt: report.resolvedAt
      };
    });
  }

  function deleteReport(reportId) {
    return delay(90).then(function () {
      var uid = requireUid();
      if (!isAdmin(uid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var id = String(reportId || '').trim();
      if (!id) return;
      var data = readStore();
      if (data.reports && data.reports[id]) {
        delete data.reports[id];
        writeStore(data);
        emitReports();
      }
    });
  }

  function issuePunishment(input) {
    return delay(110).then(function () {
      var adminUid = requireUid();
      if (!isAdmin(adminUid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var src = input || {};
      var targetUid = String(src.targetUid || '').trim();
      if (!targetUid) throw codedError('app/punishment-target', 'Пользователь не найден.');
      if (DEMO_ADMINS.indexOf(targetUid) !== -1) throw codedError('app/punishment-admin', 'Администратора нельзя наказать.');
      var type = String(src.type || '').trim();
      if (PUNISHMENT_TYPES.indexOf(type) === -1) throw codedError('app/punishment-type', 'Выберите тип наказания.');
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
        throw codedError('app/punishment-duration', 'Выберите срок наказания.');
      }
      var reportId = String(src.reportId || '').trim();
      if (!reportId) throw codedError('app/punishment-report', 'Наказание выдаётся только по жалобе. Откройте жалобу заново.');
      var data = readStore();
      if (!data.users[targetUid]) throw codedError('app/punishment-target', 'Пользователь не найден.');
      var report = data.reports && data.reports[reportId];
      if (!report) throw codedError('app/punishment-report', 'Жалоба не найдена — возможно, она уже удалена.');
      if (String(report.authorUid || '') !== targetUid) {
        throw codedError('app/punishment-report', 'Наказание можно выдать только автору сообщения из жалобы.');
      }
      if (report.status === 'dismissed') {
        throw codedError('app/punishment-report', 'Жалоба отклонена — наказание по ней выдать нельзя.');
      }
      var now = Date.now();
      var comment = String(src.comment == null ? '' : src.comment).replace(/\s+/g, ' ').trim().slice(0, PUNISHMENT_COMMENT_MAX);
      var punishment = {
        id: targetUid,
        targetUid: targetUid,
        type: type,
        comment: comment,
        reportId: reportId,
        issuedBy: adminUid,
        issuedAt: now,
        expiresAt: (type === 'warning' || permanent) ? null : now + durationMs,
        permanent: permanent
      };
      data.punishments = data.punishments || {};
      data.punishments[targetUid] = punishment;
      writeStore(data);
      emitPunishments();
      return Object.assign({}, punishment);
    });
  }

  function revokePunishment(targetUid) {
    return delay(90).then(function () {
      var adminUid = requireUid();
      if (!isAdmin(adminUid)) throw codedError('app/admin-only', 'Действие доступно только администраторам');
      var uid = String(targetUid || '').trim();
      if (!uid) return;
      var data = readStore();
      if (data.punishments && data.punishments[uid]) {
        delete data.punishments[uid];
        writeStore(data);
        emitPunishments();
      }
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
     Избранное (демо повторяет облачную логику)
     ============================================================ */

  function savedInvalid() {
    return codedError('app/saved-invalid', 'Не удалось сохранить в «Избранное». Обновите страницу и попробуйте ещё раз.');
  }

  function savedAttachmentSnapshot(src) {
    if (src == null) return null;
    if (!isPlainObject(src)) throw savedInvalid();
    var kind = String(src.kind || '');
    if (kind === 'sticker') {
      var url = String(src.url || '');
      if (!isStickerUrl(url)) throw savedInvalid();
      var meta = animatedStickerMeta(src);
      if (src.animated === true && !meta) throw savedInvalid();
      var size = Number(src.size);
      if (!isFinite(size) || size < 0) size = url.length;
      var sticker = {
        kind: 'sticker',
        id: String(src.id || '').slice(0, 60),
        packId: String(src.packId || '').slice(0, 60),
        name: (String(src.name || '').replace(/\s+/g, ' ').trim() || 'Стикер').slice(0, 60),
        url: url,
        path: typeof src.path === 'string' ? src.path : '',
        contentType: meta ? meta.contentType : String(src.contentType || '').slice(0, 80),
        size: Math.floor(size)
      };
      if (meta) {
        sticker.animated = true;
        sticker.fileId = meta.fileId;
        sticker.fileSize = meta.fileSize;
        sticker.fileChunks = meta.fileChunks;
      }
      return sticker;
    }
    if (kind !== 'image' && kind !== 'file' && kind !== 'voice' && kind !== 'video') throw savedInvalid();
    var hasEnc = typeof src.iv === 'string' && !!src.iv;
    if (hasEnc) {
      // Вложение из зашифрованного сообщения: в хранилище демо лежит
      // шифртекст (uploads/{uploadId}), в payload «Избранного» — ключ.
      var encUploadId = String(src.uploadId || '');
      if (!SAVED_ID_RE.test(encUploadId)) throw savedInvalid();
      var encName = (String(src.name || '').replace(/\s+/g, ' ').trim() || 'Файл').slice(0, 180);
      var origSize = Number(src.size);
      if (!isFinite(origSize) || origSize < 0 || origSize > MAX_FILE) throw savedInvalid();
      var encChunks = Number(src.chunks);
      if (!isFinite(encChunks) || Math.floor(encChunks) !== encChunks || encChunks < 0 || encChunks > 32) throw savedInvalid();
      if (!/^[A-Za-z0-9+/]+=*$/.test(src.iv) || src.iv.length > 64) throw savedInvalid();
      var encSnapshot = {
        storage: 'demo',
        uploadId: encUploadId,
        name: encName,
        size: Math.floor(origSize),
        contentType: String(src.contentType || 'application/octet-stream').slice(0, 120),
        kind: kind,
        chunks: encChunks,
        encrypted: true,
        keyEpoch: Number(src.keyEpoch || src._keyEpoch) || 1,
        iv: src.iv
      };
      var encSize = Number(src._encSize);
      if (isFinite(encSize) && encSize > 0) encSnapshot._encSize = encSize;
      if (kind === 'voice' || kind === 'video') {
        var encDuration = Number(src.duration);
        if (!isFinite(encDuration) || encDuration < 0) encDuration = 0;
        encSnapshot.duration = Math.min(600, Math.round(encDuration * 10) / 10);
      }
      return encSnapshot;
    }
    var fileUrl = String(src.url || '');
    // Демо-картинки из примеров могут быть SVG (например, «макет-главной.svg»).
    // Как и в чате, в «Избранном» они показываются только внутри <img>,
    // поэтому data:image/svg+xml допускаем лишь для kind === 'image'.
    var svgImage = kind === 'image' && /^data:image\/svg\+xml[;,]/.test(fileUrl);
    if (!fileUrl || fileUrl.length > 4000000 ||
        (!svgImage && !/^(data:(?!text\/html|image\/svg|application\/xhtml|text\/xml|application\/xml|text\/javascript)|https?:\/\/|blob:)/i.test(fileUrl))) {
      throw savedInvalid();
    }
    var fileSize = Number(src.size);
    if (!isFinite(fileSize) || fileSize < 0 || fileSize > 20 * 1024 * 1024) throw savedInvalid();
    var snapshot = {
      url: fileUrl,
      path: typeof src.path === 'string' ? src.path.slice(0, 300) : '',
      name: (String(src.name || '').replace(/\s+/g, ' ').trim() || 'Файл').slice(0, 180),
      size: Math.floor(fileSize),
      contentType: String(src.contentType || 'application/octet-stream').slice(0, 120),
      kind: kind
    };
    if (kind === 'voice' || kind === 'video') {
      var duration = Number(src.duration);
      if (!isFinite(duration) || duration < 0) duration = 0;
      snapshot.duration = Math.min(600, Math.round(duration * 10) / 10);
    }
    return snapshot;
  }

  function createSavedItem(input) {
    return delay(80).then(function () {
      var data = readStore();
      var uid = requireUid();
      var src = input || {};
      var kind = src.kind === 'note' ? 'note' : (src.kind === 'message' ? 'message' : '');
      if (!kind) throw savedInvalid();
      var me = data.users[uid] || {};
      var plain;
      if (kind === 'note') {
        var noteText = String(src.text == null ? '' : src.text).slice(0, SAVED_TEXT_MAX + 1).trim();
        if (!noteText) throw codedError('app/saved-note-empty', 'Введите текст заметки.');
        if (noteText.length > SAVED_TEXT_MAX) {
          throw codedError('app/saved-note-long', 'Заметка получилась слишком длинной — до 4000 символов.');
        }
        plain = {
          ownerUid: uid,
          kind: 'note',
          text: noteText,
          authorUid: uid,
          authorName: String(me.name || src.authorName || 'Участник').slice(0, 80).trim() || 'Участник',
          chatId: '',
          chatType: '',
          chatTitle: '',
          messageId: '',
          sourceCreatedAt: Date.now(),
          attachment: null
        };
      } else {
        var chatId = String(src.chatId || '').trim();
        var messageId = String(src.messageId || '').trim();
        if (!SAVED_ID_RE.test(chatId) || !SAVED_ID_RE.test(messageId)) throw savedInvalid();
        var chat = data.chats[chatId];
        if (!chat || !Array.isArray(chat.members) || chat.members.indexOf(uid) === -1) throw savedInvalid();
        var messageText = String(src.text == null ? '' : src.text).slice(0, SAVED_TEXT_MAX);
        var attachment = savedAttachmentSnapshot(src.attachment == null ? null : src.attachment);
        if (!messageText && !attachment) throw savedInvalid();
        var authorUid = String(src.authorUid || '').trim().slice(0, 128);
        if (!authorUid) throw savedInvalid();
        var sourceTime = Number(src.sourceCreatedAt);
        if (!isFinite(sourceTime) || sourceTime <= 0) sourceTime = Date.now();
        plain = {
          ownerUid: uid,
          kind: 'message',
          text: messageText,
          authorUid: authorUid,
          authorName: String(src.authorName || '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Участник',
          chatId: chatId,
          chatType: chat.type === 'group' ? 'group' : 'direct',
          chatTitle: String(src.chatTitle || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          messageId: messageId,
          sourceCreatedAt: Math.floor(sourceTime),
          attachment: attachment
        };
      }
      if (!isPlainObject(data.saved)) data.saved = {};
      if (!isPlainObject(data.saved[uid])) data.saved[uid] = {};
      var itemId = 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      var savedAt = Date.now();

      function writeSaved(docData) {
        data.saved[uid][itemId] = Object.assign({ id: itemId }, docData);
        writeStore(data);
        emitSaved(uid);
        return itemId;
      }

      var shouldEncrypt = !!(Crypto && Crypto.supported);
      if (!shouldEncrypt) {
        return writeSaved(Object.assign({}, plain, { savedAt: savedAt }));
      }
      if (cryptoState.status !== 'ready' || !savedAesKey) {
        throw codedError('app/crypto-locked', 'Сейчас это действие недоступно. Попробуйте позже.');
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
          savedAt: savedAt,
          encrypted: true,
          enc: enc
        });
      });
    });
  }

  function deleteSavedItem(itemId) {
    return delay(60).then(function () {
      var data = readStore();
      var uid = requireUid();
      var id = String(itemId || '').trim();
      if (!SAVED_ID_RE.test(id)) {
        throw codedError('app/saved-not-found', 'Запись не найдена — возможно, она уже удалена.');
      }
      if (!isPlainObject(data.saved)) data.saved = {};
      if (isPlainObject(data.saved[uid]) && Object.prototype.hasOwnProperty.call(data.saved[uid], id)) {
        var removed = data.saved[uid][id];
        var uploadId = removed && uploadIdOf(removed.attachment);
        delete data.saved[uid][id];
        if (uploadId) cleanupUploads(data, [uploadId]);
        writeStore(data);
        emitSaved(uid);
      }
      return true;
    });
  }

  function clearSaved() {
    return delay(80).then(function () {
      var data = readStore();
      var uid = requireUid();
      if (!isPlainObject(data.saved)) data.saved = {};
      var items = isPlainObject(data.saved[uid]) ? data.saved[uid] : {};
      var count = Object.keys(items).length;
      var uploadIds = [];
      Object.keys(items).forEach(function (itemId) {
        var uploadId = items[itemId] && uploadIdOf(items[itemId].attachment);
        if (uploadId) uploadIds.push(uploadId);
      });
      data.saved[uid] = {};
      cleanupUploads(data, uploadIds);
      writeStore(data);
      emitSaved(uid);
      return count;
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
      'app/crypto-unsupported': 'Сейчас это действие недоступно в этом браузере. Откройте Илюстограм в современном браузере.',
      'app/crypto-locked': 'Сейчас это действие недоступно. Попробуйте позже.',
      'app/crypto-key-missing': 'Сообщения этого чата ещё загружаются. Попробуйте обновить страницу через несколько секунд.',
      'app/crypto-bad-secret': 'Неверный пароль.',
      'crypto/decrypt-failed': 'Не удалось открыть данные. Возможно, они устарели — обновите страницу.',
      'crypto/key-invalid': 'Не удалось подготовить данные на этом устройстве. Обновите страницу.',
      'crypto/bad-secret': 'Неверный пароль.',
      'crypto/backup-invalid': 'Не удалось подготовить данные на этом устройстве.',
      'app/name-invalid': 'Имя должно быть от 2 до 40 символов.',
      'app/nickname-invalid': 'Никнейм — от 3 до 20 символов: латинские буквы, цифры и _, начинается с буквы.',
      'app/nickname-taken': 'Этот никнейм уже занят. Придумайте другой.',
      'app/nickname-required': 'Придумайте никнейм, чтобы вас могли найти.',
      'app/sticker-invalid': 'Не удалось отправить стикер. Обновите страницу и попробуйте снова.',
      'app/sticker-pack-title': 'Введите название коллекции стикеров.',
      'app/sticker-pack-empty': 'Добавьте хотя бы один стикер.',
      'app/sticker-pack-many': 'В одной коллекции может быть не больше 24 стикеров.',
      'app/sticker-pack-large': 'Коллекция слишком большая. Уменьшите картинки или уберите часть стикеров.',
      'app/sticker-pack-missing': 'Коллекция не найдена — возможно, она уже удалена.',
      'app/role-name': 'Название роли — от 2 до 24 символов.',
      'app/role-name-taken': 'Роль с таким названием уже есть.',
      'app/role-color': 'Выберите цвет роли.',
      'app/role-not-found': 'Роль не найдена — возможно, она уже удалена.',
      'app/role-limit': 'У одного пользователя может быть не больше 20 ролей.',
      'app/user-missing': 'Пользователь не найден.',
      'app/report-invalid': 'Не удалось отправить жалобу. Откройте чат заново и попробуйте ещё раз.',
      'app/report-reason': 'Выберите причину жалобы.',
      'app/report-status': 'Не удалось изменить статус жалобы.',
      'app/muted': 'Действует мут: отправка сообщений ограничена.',
      'app/banned': 'Действует бан: отправка сообщений и создание чатов ограничены.',
      'app/punishment-target': 'Пользователь не найден.',
      'app/punishment-admin': 'Администратора нельзя наказать.',
      'app/punishment-type': 'Выберите тип наказания.',
      'app/punishment-duration': 'Выберите срок наказания.',
      'app/punishment-report': 'Наказание выдаётся только по жалобе. Откройте жалобу заново.',
      'app/punishment-invalid': 'Не удалось сохранить наказание. Проверьте данные и попробуйте снова.',
      'app/saved-invalid': 'Не удалось сохранить в «Избранное». Обновите страницу и попробуйте ещё раз.',
      'app/saved-note-empty': 'Введите текст заметки.',
      'app/saved-note-long': 'Заметка получилась слишком длинной — до 4000 символов.',
      'app/saved-not-found': 'Запись не найдена — возможно, она уже удалена.',
      'app/sticker-media-missing': 'Этот стикер больше недоступен.',
      'app/sticker-media-timeout': 'Стикер не загрузился вовремя. Проверьте подключение к интернету и попробуйте снова.',
      'app/sticker-video-invalid': 'Не удалось сохранить видео-стикер. Попробуйте другое видео.',
      'app/sticker-video-large': 'Видео-стикер получился слишком большим. Попробуйте видео покороче.',
      'app/sticker-video-type': 'Этот формат видео не поддерживается. Подойдёт MP4 или WebM.',
      'app/admin-only': 'Это действие доступно только администраторам.',
      'app/message-missing': 'Сообщение не найдено или уже удалено.',
      'app/message-forbidden': 'Это действие с сообщением недоступно.',
      'app/message-empty': 'Текст сообщения не может быть пустым.',
      'app/reaction-invalid': 'Не удалось поставить реакцию. Обновите страницу.',
      'app/poll-question': 'Введите вопрос опроса.',
      'app/poll-options': 'Добавьте хотя бы два варианта ответа.',
      'app/poll-invalid': 'Не удалось выполнить действие с опросом. Попробуйте ещё раз.',
      'app/auth-required': 'Войдите в аккаунт, чтобы удалить его.',
      'app/delete-account-invalid': 'Не удалось удалить аккаунт. Попробуйте ещё раз.',
      'app/group-title': 'Введите название группы (до 60 символов).',
      'app/group-description': 'Описание группы — не длиннее 300 символов.',
      'app/group-photo': 'Не удалось сохранить фото группы. Выберите другое изображение.',
      'app/group-empty': 'Нет изменений для сохранения.',
      'app/group-not-found': 'Группа не найдена — возможно, она уже удалена.',
      'app/group-forbidden': 'Это действие недоступно для вашей роли в группе.',
      'app/group-member': 'Не удалось изменить участников группы.',
      'app/group-admin': 'Назначать администраторов может только создатель группы.',
      'app/group-full': 'В группе уже 50 участников — больше добавить нельзя.',
      'app/call-invalid': 'Не удалось начать звонок. Обновите страницу и попробуйте снова.',
      'app/call-chat': 'Звонки доступны только в личных чатах.',
      'app/call-ended': 'Звонок уже завершён.',
      'app/call-not-found': 'Звонок не найден или уже завершён.',
      'app/call-forbidden': 'Это действие доступно только участникам звонка.',
      'app/group-call-invalid': 'Не удалось выполнить действие со звонком. Попробуйте ещё раз.',
      'app/group-call-chat': 'Групповые звонки доступны только в групповых чатах.',
      'app/group-call-busy': 'В группе уже идёт звонок. Попробуйте присоединиться к нему.',
      'app/group-call-ended': 'Звонок уже завершён.',
      'app/group-call-not-found': 'Звонок не найден или уже завершён.',
      'app/group-call-forbidden': 'Это действие доступно только участникам группы.'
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
    var ids = {};
    DEMO_USERS.forEach(function (user) { if (user && user.uid) ids[cryptoId(user.uid)] = true; });
    if (currentUser && currentUser.uid) ids[cryptoId(currentUser.uid)] = true;
    resetCryptoSession();
    if (!Crypto || typeof Crypto.localDelete !== 'function') return Promise.resolve();
    var chain = Promise.resolve();
    Object.keys(ids).forEach(function (id) {
      chain = chain.then(function () {
        return Crypto.localDelete(id).catch(function () { return null; });
      });
    });
    return chain;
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
    deleteAccount: deleteAccount,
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
    normalizeNickname: normalizeNickname,
    switchUser: switchUser,
    resetDemo: resetDemo
  };
})();
