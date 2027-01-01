/*
 * Криптография «Илюстограма» (v24).
 *
 * Один общий модуль для облачной и демо-версии:
 *  • идентификатор пользователя — ключевая пара ECDH P-256;
 *  • резервная копия ключей шифруется паролем аккаунта
 *    (PBKDF2-SHA256 + AES-GCM 256) — автоматически, без кодов;
 *  • ключи чатов — случайные AES-GCM 256, упакованные в конверты
 *    через ECDH отправителя и открытый ключ получателя;
 *  • вложения и «Избранное» шифруются AES-GCM 256;
 *  • локальное хранилище ключей — IndexedDB (origin-private).
 *
 * Стиль кода — ES5 (var, function, промисы), как во всём проекте.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : this;
  var cryptoObj = root.crypto || null;
  var subtle = cryptoObj && cryptoObj.subtle ? cryptoObj.subtle : null;

  var PBKDF2_ITERATIONS = 250000;
  var DB_NAME = 'ilyustogram-keys';
  var STORE_NAME = 'identities';

  var supported = !!(subtle && root.TextEncoder && root.TextDecoder);

  /* ============================================================
     Кодирование и общие утилиты
     ============================================================ */

  function utf8Encode(value) {
    return new root.TextEncoder().encode(String(value));
  }

  function utf8Decode(bytes) {
    return new root.TextDecoder('utf-8').decode(bytes);
  }

  function bytesToB64(value) {
    var bytes = value instanceof Uint8Array ? value : new Uint8Array(value || []);
    var binary = '';
    var step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) {
      var part = bytes.subarray(i, Math.min(bytes.length, i + step));
      binary += String.fromCharCode.apply(null, part);
    }
    return root.btoa(binary);
  }

  function b64ToBytes(value) {
    var clean = String(value == null ? '' : value).replace(/\s+/g, '');
    if (!clean) return new Uint8Array(0);
    var binary = root.atob(clean);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function randomBytes(length) {
    var bytes = new Uint8Array(length);
    cryptoObj.getRandomValues(bytes);
    return bytes;
  }

  function toUint8(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value && value.buffer instanceof ArrayBuffer) {
      return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
    }
    if (typeof value === 'string') return b64ToBytes(value);
    return new Uint8Array(value || []);
  }

  function fail(code, message) {
    var error = new Error(message || code);
    error.code = code;
    return error;
  }

  function isCryptoKey(value) {
    return !!(value && typeof value === 'object' && value.algorithm && value.type && typeof value.extractable === 'boolean');
  }

  /* ============================================================
     AES-GCM 256
     ============================================================ */

  function importRawAes(raw, extractable) {
    var keyBytes = toUint8(raw);
    if (keyBytes.length !== 32) return Promise.reject(fail('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве'));
    return subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, !!extractable, ['encrypt', 'decrypt']);
  }

  function exportRawAes(key) {
    if (!isCryptoKey(key)) return Promise.resolve(toUint8(key));
    return subtle.exportKey('raw', key).then(function (raw) { return new Uint8Array(raw); });
  }

  function asAesKey(key) {
    if (isCryptoKey(key)) return Promise.resolve(key);
    return importRawAes(key, false);
  }

  function generateRawKey() {
    return randomBytes(32);
  }

  function aesEncryptRaw(key, plainBytes) {
    return Promise.resolve().then(function () {
      if (!supported) throw fail('crypto/unsupported', 'Действие недоступно в этом браузере');
      return asAesKey(key);
    }).then(function (aesKey) {
      var iv = randomBytes(12);
      return subtle.encrypt({ name: 'AES-GCM', iv: iv, tagLength: 128 }, aesKey, toUint8(plainBytes)).then(function (cipher) {
        return { iv: bytesToB64(iv), ct: new Uint8Array(cipher) };
      });
    });
  }

  function aesDecryptRaw(key, ivValue, cipherValue) {
    return Promise.resolve().then(function () {
      if (!supported) throw fail('crypto/unsupported', 'Действие недоступно в этом браузере');
      return asAesKey(key);
    }).then(function (aesKey) {
      var iv = toUint8(ivValue);
      var cipher = toUint8(cipherValue);
      if (iv.length !== 12 || !cipher.length) throw fail('crypto/decrypt-failed', 'Не удалось открыть данные');
      return subtle.decrypt({ name: 'AES-GCM', iv: iv, tagLength: 128 }, aesKey, cipher).catch(function () {
        throw fail('crypto/decrypt-failed', 'Не удалось открыть данные');
      });
    }).then(function (plain) { return new Uint8Array(plain); });
  }

  function encryptJson(key, value) {
    return Promise.resolve().then(function () {
      return aesEncryptRaw(key, utf8Encode(JSON.stringify(value)));
    }).then(function (result) {
      return { v: 1, alg: 'A256GCM', iv: result.iv, ct: bytesToB64(result.ct) };
    });
  }

  function decryptJson(key, enc) {
    return Promise.resolve().then(function () {
      if (!enc || typeof enc !== 'object' || enc.v !== 1 || enc.alg !== 'A256GCM' || typeof enc.iv !== 'string' || typeof enc.ct !== 'string') {
        throw fail('crypto/decrypt-failed', 'Не удалось открыть данные');
      }
      return aesDecryptRaw(key, enc.iv, enc.ct);
    }).then(function (plain) {
      try { return JSON.parse(utf8Decode(plain)); } catch (error) {
        throw fail('crypto/decrypt-failed', 'Не удалось открыть данные');
      }
    });
  }

  // Байты вложения: iv возвращается отдельно (он входит в зашифрованный payload).
  function encryptBytes(key, bytes) {
    return aesEncryptRaw(key, bytes).then(function (result) {
      return { iv: result.iv, ct: result.ct };
    });
  }

  function decryptBytes(key, ivValue, cipherValue) {
    return aesDecryptRaw(key, ivValue, cipherValue);
  }

  /* ============================================================
     Идентификатор пользователя: ECDH P-256
     ============================================================ */

  function cleanPublicJwk(jwk) {
    if (!jwk || typeof jwk !== 'object') return null;
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') return null;
    if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string') return null;
    if (!/^[A-Za-z0-9_-]{40,100}$/.test(jwk.x) || !/^[A-Za-z0-9_-]{40,100}$/.test(jwk.y)) return null;
    return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
  }

  function cleanPrivateJwk(jwk) {
    var pub = cleanPublicJwk(jwk);
    if (!pub || typeof jwk.d !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(jwk.d)) return null;
    return { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, d: jwk.d };
  }

  function generateIdentity() {
    return Promise.resolve().then(function () {
      if (!supported) throw fail('crypto/unsupported', 'Действие недоступно в этом браузере');
      return subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    }).then(function (pair) {
      return Promise.all([
        subtle.exportKey('jwk', pair.publicKey),
        subtle.exportKey('jwk', pair.privateKey)
      ]);
    }).then(function (keys) {
      var publicJwk = cleanPublicJwk(keys[0]);
      var privateJwk = cleanPrivateJwk(keys[1]);
      if (!publicJwk || !privateJwk) throw fail('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве');
      return { publicJwk: publicJwk, privateJwk: privateJwk };
    });
  }

  function importPrivateKey(jwk) {
    var clean = cleanPrivateJwk(jwk);
    if (!clean) return Promise.reject(fail('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве'));
    return subtle.importKey('jwk', clean, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  }

  function exportPrivateJwk(privateKey) {
    return subtle.exportKey('jwk', privateKey).then(function (jwk) {
      var clean = cleanPrivateJwk(jwk);
      if (!clean) throw fail('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве');
      return clean;
    });
  }

  function importPublicKey(jwk) {
    var clean = cleanPublicJwk(jwk);
    if (!clean) return Promise.reject(fail('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве'));
    return subtle.importKey('jwk', clean, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  }

  function sharedAesKey(privateKey, publicJwk) {
    return Promise.all([
      Promise.resolve(privateKey),
      importPublicKey(publicJwk)
    ]).then(function (keys) {
      return subtle.deriveBits({ name: 'ECDH', public: keys[1] }, keys[0], 256);
    }).then(function (bits) {
      return subtle.importKey('raw', new Uint8Array(bits), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    });
  }

  // Конверт ключа чата: шифруем 32 байта ключа общим секретом ECDH.
  function encryptChatKeyFor(chatKeyBytes, senderPrivateKey, recipientPublicJwk) {
    return Promise.resolve().then(function () {
      if (!supported) throw fail('crypto/unsupported', 'Действие недоступно в этом браузере');
      return sharedAesKey(senderPrivateKey, recipientPublicJwk);
    }).then(function (shared) {
      return aesEncryptRaw(shared, toUint8(chatKeyBytes));
    }).then(function (result) {
      return { iv: result.iv, ct: bytesToB64(result.ct) };
    });
  }

  function decryptChatKey(env, recipientPrivateKey, senderPublicJwk) {
    return Promise.resolve().then(function () {
      if (!env || typeof env.iv !== 'string' || typeof env.ct !== 'string') {
        throw fail('crypto/decrypt-failed', 'Не удалось открыть данные');
      }
      return sharedAesKey(recipientPrivateKey, senderPublicJwk);
    }).then(function (shared) {
      return aesDecryptRaw(shared, env.iv, env.ct);
    }).then(function (bytes) {
      if (bytes.length !== 32) throw fail('crypto/key-invalid', 'Не удалось подготовить данные на этом устройстве');
      return bytes;
    });
  }

  /* ============================================================
     Резервная копия ключей: PBKDF2-SHA256 + AES-GCM
     ============================================================ */

  function deriveBackupKey(secret, salt, iterations) {
    return subtle.importKey('raw', utf8Encode(secret), 'PBKDF2', false, ['deriveKey']).then(function (baseKey) {
      return subtle.deriveKey(
        { name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    });
  }

  function backupEncrypt(data, secret) {
    return Promise.resolve().then(function () {
      if (!supported) throw fail('crypto/unsupported', 'Действие недоступно в этом браузере');
      var text = String(secret == null ? '' : secret);
      if (!text) throw fail('crypto/bad-secret', 'Введите пароль.');
      var salt = randomBytes(16);
      var iv = randomBytes(12);
      return deriveBackupKey(text, salt, PBKDF2_ITERATIONS).then(function (key) {
        return subtle.encrypt({ name: 'AES-GCM', iv: iv, tagLength: 128 }, key, utf8Encode(JSON.stringify(data)));
      }).then(function (cipher) {
        return {
          alg: 'PBKDF2-SHA256',
          hash: 'SHA-256',
          iterations: PBKDF2_ITERATIONS,
          salt: bytesToB64(salt),
          iv: bytesToB64(iv),
          ct: bytesToB64(cipher)
        };
      });
    });
  }

  function backupDecrypt(block, secret) {
    return Promise.resolve().then(function () {
      if (!supported) throw fail('crypto/unsupported', 'Действие недоступно в этом браузере');
      if (!block || typeof block !== 'object' || block.alg !== 'PBKDF2-SHA256' || typeof block.salt !== 'string' || typeof block.iv !== 'string' || typeof block.ct !== 'string') {
        throw fail('crypto/backup-invalid', 'Не удалось подготовить данные на этом устройстве');
      }
      var iterations = Number(block.iterations) || PBKDF2_ITERATIONS;
      if (iterations < 10000 || iterations > 2000000) throw fail('crypto/backup-invalid', 'Не удалось подготовить данные на этом устройстве');
      var text = String(secret == null ? '' : secret);
      if (!text) throw fail('crypto/bad-secret', 'Введите пароль.');
      var salt = toUint8(block.salt);
      var iv = toUint8(block.iv);
      var cipher = toUint8(block.ct);
      return deriveBackupKey(text, salt, iterations).then(function (key) {
        return subtle.decrypt({ name: 'AES-GCM', iv: iv, tagLength: 128 }, key, cipher);
      }).then(function (plain) {
        var parsed = JSON.parse(utf8Decode(plain));
        var privateJwk = cleanPrivateJwk(parsed && parsed.privateJwk);
        var publicJwk = cleanPublicJwk(parsed && parsed.publicJwk) || (privateJwk ? cleanPublicJwk(privateJwk) : null);
        var savedKey = parsed && typeof parsed.savedKey === 'string' ? parsed.savedKey : '';
        if (!privateJwk || !publicJwk || !savedKey) throw new Error('bad backup');
        return { privateJwk: privateJwk, publicJwk: publicJwk, savedKey: savedKey };
      }).catch(function () {
        throw fail('crypto/bad-secret', 'Неверный пароль.');
      });
    });
  }

  /* ============================================================
     Локальное хранилище идентификаторов (IndexedDB)
     ============================================================ */

  var memoryRecords = {};
  var dbPromise = null;
  var idbDisabled = false;

  function hasIndexedDb() {
    try { return !!(root.indexedDB && !idbDisabled); } catch (error) { return false; }
  }

  function openDb() {
    if (!hasIndexedDb()) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      var settled = false;
      var finish = function (db) {
        if (settled) return;
        settled = true;
        resolve(db);
      };
      try {
        var request = root.indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = function () {
          var db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        request.onsuccess = function () { finish(request.result); };
        request.onerror = function () { finish(null); };
        request.onblocked = function () { finish(null); };
        setTimeout(function () { finish(null); }, 4000);
      } catch (error) {
        idbDisabled = true;
        finish(null);
      }
    }).then(function (db) {
      if (!db) return null;
      return db;
    });
    return dbPromise;
  }

  function idbGet(db, id) {
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var request = tx.objectStore(STORE_NAME).get(id);
        request.onsuccess = function () { resolve(request.result || null); };
        request.onerror = function () { resolve(null); };
      } catch (error) { resolve(null); }
    });
  }

  function idbPut(db, record) {
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
        tx.onabort = function () { resolve(false); };
      } catch (error) { resolve(false); }
    });
  }

  function idbDelete(db, id) {
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
        tx.onabort = function () { resolve(false); };
      } catch (error) { resolve(false); }
    });
  }

  // Запись: { id: 'cloud:uid' | 'demo:uid', privateKey: CryptoKey,
  //          publicJwk, savedKey (base64), createdAt }
  function localGet(id) {
    if (!id) return Promise.resolve(null);
    if (memoryRecords[id]) return Promise.resolve(memoryRecords[id]);
    return openDb().then(function (db) {
      if (!db) return null;
      return idbGet(db, id).then(function (record) {
        if (record) memoryRecords[id] = record;
        return record || null;
      });
    });
  }

  function localPut(record) {
    if (!record || !record.id) return Promise.resolve(false);
    memoryRecords[record.id] = record;
    return openDb().then(function (db) {
      if (!db) return false;
      return idbPut(db, record).then(function (ok) {
        if (ok) return true;
        // Некоторые браузеры не умеют хранить CryptoKey в IndexedDB —
        // сохраняем экспортированный JWK (хранилище всё равно origin-private).
        if (isCryptoKey(record.privateKey)) {
          return subtle.exportKey('jwk', record.privateKey).then(function (jwk) {
            var fallback = Object.assign({}, record, { privateKey: null, privateJwk: jwk });
            memoryRecords[record.id] = Object.assign({}, record, { privateJwk: jwk });
            return idbPut(db, fallback);
          }).catch(function () { return false; });
        }
        return false;
      });
    });
  }

  function localDelete(id) {
    if (!id) return Promise.resolve();
    delete memoryRecords[id];
    return openDb().then(function (db) {
      if (!db) return null;
      return idbDelete(db, id);
    });
  }

  function localClearMemory() {
    memoryRecords = {};
  }

  // Восстанавливает CryptoKey из локальной записи (или из запасного JWK).
  function recordPrivateKey(record) {
    if (!record) return Promise.reject(fail('crypto/key-missing', 'Данные недоступны на этом устройстве'));
    if (isCryptoKey(record.privateKey)) return Promise.resolve(record.privateKey);
    if (record.privateJwk) return importPrivateKey(record.privateJwk);
    return Promise.reject(fail('crypto/key-missing', 'Данные недоступны на этом устройстве'));
  }

  root.AppCrypto = {
    supported: supported,
    iterations: PBKDF2_ITERATIONS,

    utf8Encode: utf8Encode,
    utf8Decode: utf8Decode,
    bytesToB64: bytesToB64,
    b64ToBytes: b64ToBytes,
    randomBytes: randomBytes,
    toUint8: toUint8,

    generateRawKey: generateRawKey,
    importRawAes: importRawAes,
    exportRawAes: exportRawAes,
    encryptJson: encryptJson,
    decryptJson: decryptJson,
    encryptBytes: encryptBytes,
    decryptBytes: decryptBytes,

    cleanPublicJwk: cleanPublicJwk,
    cleanPrivateJwk: cleanPrivateJwk,
    generateIdentity: generateIdentity,
    importPrivateKey: importPrivateKey,
    exportPrivateJwk: exportPrivateJwk,
    importPublicKey: importPublicKey,
    encryptChatKeyFor: encryptChatKeyFor,
    decryptChatKey: decryptChatKey,

    backupEncrypt: backupEncrypt,
    backupDecrypt: backupDecrypt,

    localGet: localGet,
    localPut: localPut,
    localDelete: localDelete,
    localClearMemory: localClearMemory,
    recordPrivateKey: recordPrivateKey
  };
})();
