(function () {
  'use strict';

  var AVATAR_GRADIENTS = [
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

  var EMOJIS = [
    '😀', '😄', '😁', '😊', '🙂', '😉', '😍', '🥰',
    '😘', '😜', '🤪', '🤗', '🤔', '🤨', '😐', '😴',
    '😢', '😭', '😤', '😡', '🥺', '😳', '😱', '🤯',
    '👍', '👎', '👏', '🙌', '🤝', '🙏', '💪', '✌️',
    '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '💔',
    '🔥', '✨', '🎉', '🎁', '☀️', '🌙', '⭐', '🌈',
    '☕', '🍕', '🍔', '🍰', '🍿', '🍎', '🍩', '🥳',
    '📷', '📎', '📝', '📌', '💡', '✅', '❌', '👀'
  ];

  var MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  var REACTION_EMOJIS = ['❤️', '🥰', '😍', '😘', '👍', '👏', '😂', '🥳', '😮', '🔥', '🎉', '✨', '😢', '😭', '🙏', '🤝', '💪', '👌', '👎', '😡', '🤔', '🤯', '😱', '💯'];

  // Приватность (v24.3): локальные переключатели отображения.
  // false скрывает статусы и галочки, не затрагивая данные в облаке.
  var privacy = { typing: true, online: true, reads: true };

  function setPrivacy(prefs) {
    var next = prefs && typeof prefs === 'object' ? prefs : {};
    privacy = {
      typing: next.typing !== false,
      online: next.online !== false,
      reads: next.reads !== false
    };
    return privacy;
  }

  function privacyOn(key) {
    return privacy[key] !== false;
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function icon(name, size) {
    var s = size || 18;
    return '<svg class="ic" width="' + s + '" height="' + s + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function hashString(value) {
    var hash = 0;
    var str = String(value || 'ilyustogram');
    for (var i = 0; i < str.length; i += 1) {
      hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    }
    return hash;
  }

  function gradientFor(seed) {
    return AVATAR_GRADIENTS[hashString(seed) % AVATAR_GRADIENTS.length];
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2);
    return (parts[0].charAt(0) + parts[1].charAt(0));
  }

  function safePhoto(url) {
    return typeof url === 'string' && /^(https?:\/\/|data:image\/|blob:)/i.test(url);
  }

  function safeMediaUrl(url) {
    return typeof url === 'string' && /^(https?:\/\/|data:image\/|blob:)/i.test(url);
  }

  function safeFileUrl(url) {
    if (typeof url !== 'string') return false;
    if (/^(https?:\/\/|blob:)/i.test(url)) return true;
    // В демо-режиме файлы хранятся как data URL. Не пускаем исполняемые типы.
    return /^data:(?!text\/html|image\/svg|application\/xhtml|text\/xml|application\/xml|text\/javascript)/i.test(url);
  }

  function safeStickerUrl(url) {
    return typeof url === 'string' &&
      /^(https?:\/\/|data:image\/|blob:|stickers\/[a-z0-9_.-]+$)/i.test(url);
  }

  /* ============================================================
     Роли пользователей (название и цвет задают администраторы)
     ============================================================ */

  var roleRegistry = { roles: {}, userRoles: {} };
  var ROLE_COLOR_RE = /^#[0-9a-f]{6}$/i;

  function cleanRoleList(roles) {
    var map = {};
    (Array.isArray(roles) ? roles : []).forEach(function (role) {
      if (!role || !role.id) return;
      var id = String(role.id);
      var name = String(role.name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!name) return;
      var color = ROLE_COLOR_RE.test(String(role.color || '')) ? String(role.color).toLowerCase() : '#5b5bd6';
      map[id] = { id: id, name: name, color: color };
    });
    return map;
  }

  function cleanRoleAssignments(map, userRoles) {
    var assignments = {};
    function add(uid, ids) {
      var key = String(uid || '');
      if (!key) return;
      var clean = [];
      (Array.isArray(ids) ? ids : []).forEach(function (roleId) {
        var id = String(roleId || '');
        if (map[id] && clean.indexOf(id) === -1) clean.push(id);
      });
      if (clean.length) assignments[key] = clean;
    }
    if (Array.isArray(userRoles)) {
      userRoles.forEach(function (entry) {
        if (!entry || !entry.id) return;
        add(entry.id, entry.roleIds);
      });
    } else if (userRoles && typeof userRoles === 'object') {
      Object.keys(userRoles).forEach(function (uid) {
        var entry = userRoles[uid];
        var ids = Array.isArray(entry) ? entry : (entry && Array.isArray(entry.roleIds) ? entry.roleIds : []);
        add(uid, ids);
      });
    }
    return assignments;
  }

  // Внутренний реестр ролей: приложение передаёт сюда актуальные роли
  // и назначения, а шаблоны ниже сами рисуют бейджи рядом с именами.
  function setRoleData(roles, userRoles) {
    var map = cleanRoleList(roles);
    roleRegistry.roles = map;
    roleRegistry.userRoles = cleanRoleAssignments(map, userRoles);
  }

  function rolesForUser(uid) {
    if (!uid) return [];
    var ids = roleRegistry.userRoles[String(uid)] || [];
    return ids.map(function (id) { return roleRegistry.roles[id]; }).filter(Boolean);
  }

  // Контрастный цвет текста для фона бейджа (формула яркости sRGB).
  function contrastText(hex) {
    var value = String(hex || '').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(value)) return '#ffffff';
    function channel(part) {
      var c = parseInt(part, 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
    var lum = 0.2126 * channel(value.slice(0, 2)) +
      0.7152 * channel(value.slice(2, 4)) +
      0.0722 * channel(value.slice(4, 6));
    return lum > 0.5 ? '#151726' : '#ffffff';
  }

  function roleBadgesHTML(uid, options) {
    var opts = options || {};
    var roles = rolesForUser(uid);
    if (opts.limit && roles.length > opts.limit) roles = roles.slice(0, opts.limit);
    if (!roles.length) return '';
    var classes = ['role-badges'];
    if (opts.className) classes.push(opts.className);
    return '<span class="' + classes.join(' ') + '">' + roles.map(function (role) {
      return '<span class="role-badge" style="background:' + role.color + ';color:' + contrastText(role.color) + '" title="' + esc(role.name) + '">' + esc(role.name) + '</span>';
    }).join('') + '</span>';
  }

  function avatar(user, options) {
    var opts = options || {};
    var name = user && (user.name || user.title) ? (user.name || user.title) : '?';
    var gradient = gradientFor(user && (user.uid || user.id || name));
    var color = user && /^#[0-9a-f]{6}$/i.test(user.color || '') ? user.color : gradient[0];
    var second = gradient[1];
    var hasPhoto = !!(user && safePhoto(user.photoURL));
    var zoomable = hasPhoto && opts.zoom !== false;
    var classes = ['avatar'];
    if (opts.size) classes.push('avatar-' + opts.size);
    if (opts.className) classes.push(opts.className);
    if (zoomable) classes.push('avatar-zoom');
    var img = hasPhoto
      ? '<img src="' + esc(user.photoURL) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">'
      : '';
    var zoomAttrs = zoomable
      ? ' data-avatar-zoom="1" data-src="' + esc(user.photoURL) + '" data-name="' + esc(name) + '" title="Увеличить фото"'
      : '';
    return '<span class="' + classes.join(' ') + '"' + zoomAttrs + ' style="background:linear-gradient(135deg,' + esc(color) + ',' + esc(second) + ')" aria-hidden="true">' +
      esc(initials(name)) + img + '</span>';
  }

  function avatarWrap(user, options) {
    var opts = options || {};
    var online = !!opts.online;
    return '<span class="avatar-wrap">' + avatar(user, opts) +
      (online ? '<span class="online-dot" title="Онлайн"></span>' : '') + '</span>';
  }

  function groupAvatar(chat, options) {
    var opts = options || {};
    var title = chat && chat.title ? chat.title : 'Группа';
    var gradient = gradientFor(chat && (chat.id || title));
    var hasPhoto = !!(chat && safePhoto(chat.photoURL));
    var zoomable = hasPhoto && opts.zoom !== false;
    var classes = ['avatar'];
    if (opts.size) classes.push('avatar-' + opts.size);
    if (opts.className) classes.push(opts.className);
    if (zoomable) classes.push('avatar-zoom');
    var img = hasPhoto
      ? '<img src="' + esc(chat.photoURL) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">'
      : '';
    var zoomAttrs = zoomable
      ? ' data-avatar-zoom="1" data-src="' + esc(chat.photoURL) + '" data-name="' + esc(title) + '" title="Увеличить фото"'
      : '';
    return '<span class="' + classes.join(' ') + '"' + zoomAttrs + ' style="background:linear-gradient(135deg,' + esc(gradient[0]) + ',' + esc(gradient[1]) + ')" aria-hidden="true">' +
      esc(initials(title)) + img + '</span>';
  }

  function toDate(value) {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    if (typeof value.toDate === 'function') {
      try {
        var d = value.toDate();
        return d && !isNaN(d.getTime()) ? d : null;
      } catch (error) {
        return null;
      }
    }
    if (typeof value.seconds === 'number') {
      var millis = value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1000000);
      var fromSeconds = new Date(millis);
      return isNaN(fromSeconds.getTime()) ? null : fromSeconds;
    }
    if (typeof value === 'number') {
      var fromNumber = new Date(value < 1000000000000 ? value * 1000 : value);
      return isNaN(fromNumber.getTime()) ? null : fromNumber;
    }
    if (typeof value === 'string') {
      var parsed = new Date(value);
      return isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
  }

  function sameDay(a, b) {
    return a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function pad(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function formatTime(value) {
    var date = toDate(value);
    if (!date) return '';
    return pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function chatTime(value) {
    var date = toDate(value);
    if (!date) return '';
    var now = new Date();
    if (sameDay(date, now)) return formatTime(date);
    var yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(date, yesterday)) return 'вчера';
    var diff = now.getTime() - date.getTime();
    if (diff < 7 * 24 * 60 * 60 * 1000) return WEEKDAYS_SHORT[date.getDay()];
    var label = date.getDate() + ' ' + MONTHS_SHORT[date.getMonth()];
    if (date.getFullYear() !== now.getFullYear()) label += ' ' + String(date.getFullYear()).slice(2);
    return label;
  }

  function dayLabel(value) {
    var date = toDate(value);
    if (!date) return '';
    var now = new Date();
    if (sameDay(date, now)) return 'Сегодня';
    var yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(date, yesterday)) return 'Вчера';
    var label = date.getDate() + ' ' + MONTHS_SHORT[date.getMonth()];
    if (date.getFullYear() !== now.getFullYear()) label += ' ' + date.getFullYear();
    return label;
  }

  function isOnline(user) {
    if (!privacyOn('online')) return false;
    if (!user || user.online !== true) return false;
    var seen = toDate(user.lastSeen);
    if (!seen) return false;
    return Date.now() - seen.getTime() < 10 * 60 * 1000;
  }

  function presenceText(user) {
    if (!privacyOn('online')) return 'не в сети';
    if (!user) return 'не в сети';
    if (isOnline(user)) return 'онлайн';
    var seen = toDate(user.lastSeen);
    if (!seen) return 'не в сети';
    var diff = Date.now() - seen.getTime();
    if (diff < 60 * 1000) return 'был(а) только что';
    if (diff < 60 * 60 * 1000) return 'был(а) ' + Math.floor(diff / 60000) + ' мин назад';
    var now = new Date();
    if (sameDay(seen, now)) return 'был(а) сегодня в ' + formatTime(seen);
    var yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(seen, yesterday)) return 'был(а) вчера в ' + formatTime(seen);
    return 'был(а) ' + seen.getDate() + ' ' + MONTHS_SHORT[seen.getMonth()];
  }

  function plural(count, forms) {
    var n = Math.abs(Number(count) || 0) % 100;
    var n1 = n % 10;
    if (n > 10 && n < 20) return forms[2];
    if (n1 > 1 && n1 < 5) return forms[1];
    if (n1 === 1) return forms[0];
    return forms[2];
  }

  function formatBytes(bytes) {
    var value = Number(bytes) || 0;
    if (value < 1024) return value + ' Б';
    if (value < 1024 * 1024) return (value / 1024).toFixed(value < 10 * 1024 ? 1 : 0) + ' КБ';
    if (value < 1024 * 1024 * 1024) return (value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0) + ' МБ';
    return (value / (1024 * 1024 * 1024)).toFixed(1) + ' ГБ';
  }

  function formatDuration(seconds) {
    var total = Math.max(0, Math.round(Number(seconds) || 0));
    var minutes = Math.floor(total / 60);
    var rest = total % 60;
    return minutes + ':' + (rest < 10 ? '0' : '') + rest;
  }

  function fileIconName(attachment) {
    var type = String(attachment && attachment.contentType || '');
    var name = String(attachment && attachment.name || '');
    if (type.indexOf('image/') === 0) return 'image';
    if (type.indexOf('pdf') !== -1 || /\.pdf$/i.test(name)) return 'file';
    if (/\.(zip|rar|7z|tar|gz)$/i.test(name)) return 'file';
    return 'file';
  }

  function linkify(text) {
    var safe = esc(text);
    return safe.replace(/(https?:\/\/[^\s<]+)/g, function (match) {
      var clean = match.replace(/[),.!?;:]+$/, '');
      var tail = match.slice(clean.length);
      return '<a href="' + clean + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + tail;
    });
  }

  function peerOf(chat, users, meUid) {
    if (!chat || chat.type === 'group') return null;
    var members = Array.isArray(chat.members) ? chat.members : [];
    var otherId = members.filter(function (uid) { return uid !== meUid; })[0];
    if (!otherId) return null;
    return users[otherId] || { uid: otherId, name: 'Диалог', photoURL: '', online: false };
  }

  function chatName(chat, users, meUid) {
    if (!chat) return 'Чат';
    if (chat.type === 'group') return chat.title || 'Группа';
    var peer = peerOf(chat, users, meUid);
    return peer ? (peer.name || 'Диалог') : 'Диалог';
  }

  function typingUsers(chat, users, meUid) {
    if (!privacyOn('typing')) return [];
    if (!chat || !chat.typing) return [];
    var now = Date.now();
    var result = [];
    (chat.members || []).forEach(function (uid) {
      if (uid === meUid) return;
      var stamp = toDate(chat.typing[uid]);
      if (stamp && now - stamp.getTime() < 8000) {
        result.push(users[uid] || { uid: uid, name: 'Участник' });
      }
    });
    return result;
  }

  function typingLabel(users) {
    if (!users || !users.length) return '';
    if (users.length === 1) return (users[0].name || 'Участник') + ' печатает';
    if (users.length === 2) return (users[0].name || 'Участник') + ' и ' + (users[1].name || 'Участник') + ' печатают';
    return 'Несколько человек печатают';
  }

  function readInfo(message, chat, meUid) {
    var date = toDate(message && message.createdAt);
    if (!date || !chat) return { state: 'sent', count: 0, total: 0 };
    var others = (chat.members || []).filter(function (uid) { return uid !== meUid; });
    if (!others.length) return { state: 'sent', count: 0, total: 0 };
    var count = 0;
    others.forEach(function (uid) {
      var readAt = toDate(chat.reads && chat.reads[uid]);
      if (readAt && readAt.getTime() >= date.getTime()) count += 1;
    });
    if (!count) return { state: 'sent', count: 0, total: others.length };
    if (count === others.length) return { state: 'read', count: count, total: others.length };
    return { state: 'partial', count: count, total: others.length };
  }

  function ticksHTML(info, messageId) {
    if (!privacyOn('reads')) return '';
    var state = info && info.state ? info.state : 'sent';
    var title = state === 'read'
      ? 'Прочитано'
      : (state === 'partial'
        ? 'Прочитали ' + info.count + ' из ' + info.total
        : 'Отправлено');
    var iconName = state === 'sent' ? 'check' : 'checks';
    var iconSize = state === 'sent' ? 13 : 14;
    return '<button type="button" class="msg-ticks' + (state === 'sent' ? '' : ' ' + state) + '" data-action="read-info" data-msg-id="' + esc(messageId || '') + '" title="' + esc(title) + '" aria-label="' + esc(title) + '">' +
      icon(iconName, iconSize) + '</button>';
  }

  function fileCardHTML(attachment, url) {
    return '<a class="file-card" href="' + esc(url) + '" download="' + esc(attachment.name || 'file') + '">' +
      '<span class="file-icon">' + icon(fileIconName(attachment), 19) + '</span>' +
      '<span class="file-info"><span class="file-name">' + esc(attachment.name || 'Файл') + '</span>' +
      '<span class="file-size">' + esc(formatBytes(attachment.size)) + '</span></span></a>';
  }

  function pendingAttachmentHTML(attachment) {
    var id = esc(attachment.uploadId || '');
    var name = esc(attachment.name || (attachment.kind === 'image' ? 'Фото' : 'Файл'));
    if (attachment.kind === 'image') {
      return '<button class="msg-image-btn is-pending" type="button" data-action="view-image" data-attachment-id="' + id + '" data-name="' + name + '" data-state="loading" aria-label="Загрузить фото">' +
        '<span class="msg-image-placeholder"><span class="mini-spinner"></span><span class="msg-image-note">Загрузка фото…</span></span></button>';
    }
    return '<a class="file-card is-idle" href="#" data-attachment-id="' + id + '" data-name="' + name + '" data-state="idle" aria-label="Скачать файл ' + name + '">' +
      '<span class="file-icon">' + icon(fileIconName(attachment), 19) + '</span>' +
      '<span class="file-info"><span class="file-name">' + esc(attachment.name || 'Файл') + '</span>' +
      '<span class="file-size">' + esc(formatBytes(attachment.size)) + ' · нажмите, чтобы скачать</span></span></a>';
  }

  function stickerHTML(attachment) {
    if (!safeStickerUrl(attachment.url)) return '';
    var name = attachment.name || 'Стикер';
    if (attachment.animated === true && attachment.fileId) {
      return '<button class="msg-sticker-btn is-animated" type="button" data-action="view-sticker" data-file-id="' + esc(attachment.fileId) + '" data-content-type="' + esc(attachment.contentType || '') + '" data-file-size="' + esc(String(attachment.fileSize || 1)) + '" data-file-chunks="' + esc(String(attachment.fileChunks || 1)) + '" data-poster="' + esc(attachment.url) + '" data-name="' + esc(name) + '" aria-label="' + esc(name) + '">' +
        '<img class="msg-sticker-img" src="' + esc(attachment.url) + '" alt="' + esc(name) + '" loading="lazy">' +
        '<span class="sticker-play-badge" aria-hidden="true">' + icon('play', 11) + '</span></button>';
    }
    return '<button class="msg-sticker-btn" type="button" data-action="view-image" data-src="' + esc(attachment.url) + '" data-name="' + esc(name) + '" aria-label="' + esc(name) + '">' +
      '<img class="msg-sticker-img" src="' + esc(attachment.url) + '" alt="' + esc(name) + '" loading="lazy"></button>';
  }

  function voiceBarsHTML(seed) {
    var count = 32;
    var hash = hashString(seed || 'voice');
    var parts = [];
    for (var i = 0; i < count; i += 1) {
      hash = (hash * 1664525 + 1013904223) >>> 0;
      var wave = 0.45 + 0.4 * Math.abs(Math.sin((i + 1) * 0.55 + (hash % 7)));
      var jitter = (hash % 100) / 400;
      var percent = Math.max(18, Math.min(100, Math.round((wave + jitter) * 100)));
      parts.push('<span class="voice-bar" style="height:' + percent + '%"></span>');
    }
    return parts.join('');
  }

  function voiceHTML(attachment, url) {
    var id = esc(attachment.uploadId || '');
    if (url) {
      var seed = String(attachment.uploadId || attachment.id || attachment.name || 'voice');
      var bars = voiceBarsHTML(seed);
      var duration = Number(attachment.duration) || 0;
      return '<div class="voice-msg is-ready" data-attachment-id="' + id + '" data-state="ready" data-duration="' + esc(String(duration)) + '">' +
        '<button type="button" class="voice-play" data-action="voice-toggle" aria-label="Воспроизвести голосовое сообщение" title="Воспроизвести">' + icon('play', 16) + '</button>' +
        '<div class="voice-info">' +
          '<button type="button" class="voice-wave" data-action="voice-seek" aria-label="Перемотка голосового сообщения" title="Перемотать">' +
            '<span class="voice-bars voice-bars-base" aria-hidden="true">' + bars + '</span>' +
            '<span class="voice-bars voice-bars-fill" aria-hidden="true">' + bars + '</span>' +
          '</button>' +
          '<div class="voice-meta"><span class="voice-time">0:00</span><span class="voice-duration">' + esc(formatDuration(duration)) + '</span></div>' +
        '</div>' +
        '<audio class="voice-audio" preload="metadata" playsinline src="' + esc(url) + '"></audio></div>';
    }
    return '<div class="voice-msg is-idle" role="button" tabindex="0" data-attachment-id="' + id + '" data-name="' + esc(attachment.name || 'Голосовое сообщение') + '" data-state="idle" aria-label="Загрузить голосовое сообщение">' +
      '<span class="voice-play">' + icon('play', 16) + '</span>' +
      '<span class="voice-info"><span class="voice-title">Голосовое сообщение</span>' +
      '<span class="voice-sub">' + esc(formatDuration(attachment.duration)) + ' · нажмите, чтобы прослушать</span></span></div>';
  }

  function videoHTML(attachment, url) {
    var id = esc(attachment.uploadId || '');
    if (url) {
      return '<div class="video-note is-ready" data-attachment-id="' + id + '" data-state="ready">' +
        '<video controls playsinline preload="metadata" src="' + esc(url) + '"></video></div>';
    }
    return '<div class="video-note is-idle" role="button" tabindex="0" data-attachment-id="' + id + '" data-name="' + esc(attachment.name || 'Видеосообщение') + '" data-state="idle" aria-label="Загрузить видеосообщение">' +
      '<span class="video-idle-icon">' + icon('video-note', 30) + '</span>' +
      '<span class="video-idle-text">Видеосообщение</span>' +
      '<span class="video-idle-sub">' + esc(formatDuration(attachment.duration)) + ' · нажмите, чтобы загрузить</span></div>';
  }

  function attachmentHTML(attachment) {
    if (!attachment) return '';
    var kind = attachment.kind || 'file';
    if (kind === 'sticker') return stickerHTML(attachment);
    if (kind === 'voice') return voiceHTML(attachment, safeFileUrl(attachment.url) ? attachment.url : '');
    if (kind === 'video') return videoHTML(attachment, safeFileUrl(attachment.url) ? attachment.url : '');
    if (kind === 'image') {
      if (safeMediaUrl(attachment.url)) {
        return '<button class="msg-image-btn" type="button" data-action="view-image" data-src="' + esc(attachment.url) + '" data-name="' + esc(attachment.name || 'Фото') + '">' +
          '<img src="' + esc(attachment.url) + '" alt="' + esc(attachment.name || 'Фото') + '" loading="lazy"></button>';
      }
      return pendingAttachmentHTML(attachment);
    }
    if (safeFileUrl(attachment.url)) {
      return fileCardHTML(attachment, attachment.url);
    }
    return pendingAttachmentHTML(attachment);
  }

  function mentionMap(users, chat) {
    var map = {};
    if (!chat || chat.type !== 'group') return map;
    (chat.members || []).forEach(function (uid) {
      var user = users[uid];
      if (user && typeof user.nickname === 'string' && /^[a-z][a-z0-9_]{2,19}$/.test(user.nickname)) {
        map[user.nickname] = uid;
      }
    });
    return map;
  }

  function richText(raw, users, meUid, chat) {
    var html = linkify(raw);
    var map = mentionMap(users || {}, chat);
    if (!Object.keys(map).length) return html;
    return html.replace(/(^|[\s(>.,!?;:])@([a-z][a-z0-9_]{2,19})(?![a-z0-9_])/g, function (match, prefix, nick) {
      if (!Object.prototype.hasOwnProperty.call(map, nick)) return match;
      var isMe = map[nick] === meUid;
      return prefix + '<span class="msg-mention' + (isMe ? ' is-me' : '') + '">@' + nick + '</span>';
    });
  }

  function pollHTML(message, meUid) {
    var poll = message && message.poll;
    if (!poll || !Array.isArray(poll.options)) return '';
    var question = String(poll.question || '').trim();
    var options = [];
    var optionIds = {};
    // Варианты нумеруются по порядку (id = индекс), голоса хранят индексы.
    poll.options.forEach(function (opt, index) {
      if (!opt) return;
      var text = String(opt.text || '').trim();
      if (!text) return;
      var id = String(index);
      optionIds[id] = true;
      options.push({ id: id, text: text });
    });
    if (options.length < 2) return '';
    // Заглушка опроса в зашифрованном сообщении до расшифровки: тексты скрыты.
    var skeleton = !question && options.every(function (opt) { return opt.text === '-' || opt.text === '…'; });
    if (skeleton) return '';
    var votes = poll.votes && typeof poll.votes === 'object' ? poll.votes : {};
    var counts = {};
    var total = 0;
    var mine = [];
    Object.keys(votes).forEach(function (uid) {
      var raw = Array.isArray(votes[uid]) ? votes[uid] : [];
      var seen = {};
      var clean = [];
      raw.forEach(function (optionId) {
        var id = (typeof optionId === 'number' || typeof optionId === 'string') ? String(optionId) : '';
        if (!Object.prototype.hasOwnProperty.call(optionIds, id) || seen[id]) return;
        seen[id] = true;
        clean.push(id);
      });
      if (!clean.length) return;
      total += 1;
      if (uid === meUid) mine = clean;
      clean.forEach(function (id) { counts[id] = (counts[id] || 0) + 1; });
    });
    var maxCount = 0;
    options.forEach(function (opt) {
      var count = counts[opt.id] || 0;
      if (count > maxCount) maxCount = count;
    });
    var multiple = !!poll.multiple;
    var html = '<div class="poll-card">' +
      '<div class="poll-question">' + esc(question || 'Опрос') + '</div>' +
      '<div class="poll-options">';
    options.forEach(function (opt) {
      var count = counts[opt.id] || 0;
      var percent = total ? Math.round((count / total) * 100) : 0;
      var chosen = mine.indexOf(opt.id) !== -1;
      var leading = total > 0 && count > 0 && count === maxCount;
      html += '<button type="button" class="poll-option' + (chosen ? ' is-voted' : '') + (leading ? ' is-leading' : '') + '" data-action="poll-vote" data-msg-id="' + esc(message.id || '') + '" data-option-id="' + esc(opt.id) + '" aria-pressed="' + (chosen ? 'true' : 'false') + '">' +
        '<span class="poll-option-fill" style="width:' + percent + '%" aria-hidden="true"></span>' +
        '<span class="poll-option-row">' +
          '<span class="poll-option-mark" aria-hidden="true">' + (chosen ? icon('check', 12) : '') + '</span>' +
          '<span class="poll-option-text">' + esc(opt.text) + '</span>' +
          '<span class="poll-option-count">' + count + '</span>' +
        '</span></button>';
    });
    html += '</div><div class="poll-foot"><span>' +
      (total ? total + ' ' + plural(total, ['проголосовал', 'проголосовали', 'проголосовали']) : 'Пока никто не голосовал') +
      '</span>' + (multiple ? '<span>Можно выбрать несколько</span>' : '') + '</div></div>';
    return html;
  }

  function reactionsHTML(message, meUid) {
    var reactions = (message && message.reactions) || {};
    var counts = {};
    var mine = {};
    var any = false;
    Object.keys(reactions).forEach(function (uid) {
      var emoji = reactions[uid];
      if (REACTION_EMOJIS.indexOf(emoji) === -1) return;
      counts[emoji] = (counts[emoji] || 0) + 1;
      if (uid === meUid) mine[emoji] = true;
      any = true;
    });
    if (!any) return '';
    return '<div class="msg-reactions">' + REACTION_EMOJIS.filter(function (emoji) {
      return !!counts[emoji];
    }).map(function (emoji) {
      var active = !!mine[emoji];
      return '<button type="button" class="reaction-chip' + (active ? ' active' : '') + '" data-action="reaction-chip" data-emoji="' + esc(emoji) + '" data-msg-id="' + esc((message && message.id) || '') + '" aria-pressed="' + (active ? 'true' : 'false') + '" title="' + (active ? 'Убрать реакцию' : 'Поставить реакцию') + '">' +
        '<span class="reaction-emoji">' + emoji + '</span>' +
        '<span class="reaction-count">' + counts[emoji] + '</span></button>';
    }).join('') + '</div>';
  }

  function messageHTML(message, ctx) {
    var meUid = ctx.meUid;
    var chat = ctx.chat;
    var users = ctx.users || {};
    var own = message.senderId === meUid;
    var sender = users[message.senderId] || {
      uid: message.senderId,
      name: message.senderName || 'Участник',
      photoURL: message.senderPhoto || ''
    };
    var date = toDate(message.createdAt);
    var prev = ctx.prev || null;
    var prevDate = prev ? toDate(prev.createdAt) : null;
    var first = !prev || prev.senderId !== message.senderId || !date || !prevDate ||
      !sameDay(date, prevDate) || (date.getTime() - prevDate.getTime() > 5 * 60 * 1000);
    var group = chat && chat.type === 'group';
    var showAvatar = group && !own && first;
    var read = own ? readInfo(message, chat, meUid) : null;
    var deleted = !!message.deleted;
    var locked = !deleted && !!message.locked;
    var isPoll = !deleted && !locked && !!(message.poll && typeof message.poll === 'object');
    var attachment = (deleted || locked || isPoll) ? null : (message.attachment || null);
    var isSticker = !!(attachment && attachment.kind === 'sticker');
    var hasMedia = !!attachment && !isSticker && attachment.kind !== 'voice';
    var replyHTML = '';
    if (!deleted && !locked && message.replyTo && message.replyTo.messageId) {
      var reply = message.replyTo;
      replyHTML = '<button type="button" class="msg-reply-quote" data-action="jump-message" data-msg-id="' + esc(reply.messageId) + '" title="Перейти к сообщению">' +
        '<span class="msg-reply-bar" aria-hidden="true"></span>' +
        '<span class="msg-reply-body">' +
          '<span class="msg-reply-author">' + esc(reply.senderName || 'Участник') + '</span>' +
          '<span class="msg-reply-text">' + esc(reply.text || 'Сообщение') + '</span>' +
        '</span></button>';
    }
    var text = '';
    if (deleted) {
      text = '<div class="msg-text msg-deleted"><span class="msg-deleted-ic" aria-hidden="true">' + icon('trash', 14) + '</span><span>Сообщение удалено</span></div>';
    } else if (locked) {
      text = '<div class="msg-text msg-locked"><span>Сообщение недоступно</span></div>';
    } else if (!isPoll && message.text) {
      text = '<div class="msg-text">' + richText(message.text, users, meUid, chat) + '</div>';
    }
    var media = isPoll ? pollHTML(message, meUid) : (locked ? '' : attachmentHTML(attachment));
    var more = (!deleted && !locked && message.id)
      ? '<button type="button" class="msg-more" data-action="msg-menu" data-msg-id="' + esc(message.id) + '" aria-label="Действия с сообщением" title="Действия с сообщением">⋯</button>'
      : '';
    var edited = (!deleted && !locked && message.editedAt)
      ? '<span class="msg-edited" title="Сообщение изменено">изменено</span>'
      : '';
    var meta = '<div class="msg-meta">' + edited +
      '<span>' + esc(formatTime(message.createdAt)) + '</span>' +
      (own && !deleted && !locked ? ticksHTML(read, message.id) : '') + more + '</div>';
    var reactions = (deleted || locked) ? '' : reactionsHTML(message, meUid);

    var classes = ['msg-row'];
    if (own) classes.push('own');
    if (first) classes.push('first');
    if (!first) classes.push('continued');
    if (isSticker) classes.push('sticker-row');
    if (isPoll) classes.push('poll-row');
    if (deleted) classes.push('deleted');
    if (locked) classes.push('locked');
    if (ctx.pinnedId && ctx.pinnedId === message.id) classes.push('is-pinned');

    var bubbleClasses = ['msg-bubble'];
    if (hasMedia) bubbleClasses.push('has-media');
    if (isSticker) bubbleClasses.push('is-sticker');
    if (isPoll) bubbleClasses.push('has-poll');
    if (deleted) bubbleClasses.push('is-deleted');
    if (locked) bubbleClasses.push('is-locked');
    if (replyHTML) bubbleClasses.push('has-reply');

    return '<div class="' + classes.join(' ') + '" data-msg-id="' + esc(message.id || '') + '">' +
      (locked ? '' : '<span class="msg-swipe-icon" aria-hidden="true">' +
        '<span class="msg-swipe-icon-reply">' + icon('reply', 18) + '</span>' +
        '<span class="msg-swipe-icon-menu">⋯</span>' +
      '</span>') +
      (group && !own ? (showAvatar ? avatar(sender, { size: 'sm', className: 'msg-avatar' }) : '<span class="msg-avatar-spacer"></span>') : '') +
      '<div class="msg-col">' +
        (group && !own && first ? '<span class="msg-sender">' + esc(sender.name || 'Участник') + roleBadgesHTML(sender.uid || message.senderId) + '</span>' : '') +
        '<div class="' + bubbleClasses.join(' ') + '">' + replyHTML + media + text + meta + '</div>' +
        reactions +
      '</div></div>';
  }

  function unreadFor(chat, meUid) {
    if (!privacyOn('reads')) return false;
    if (!chat || !chat.lastMessage || chat.lastMessage.senderId === meUid) return false;
    var last = toDate(chat.lastMessageAt || chat.lastMessage.createdAt);
    var read = toDate(chat.reads && chat.reads[meUid]);
    if (!last) return false;
    if (!read) return true;
    return last.getTime() > read.getTime();
  }

  // Число непрочитанных: из счётчика unread в документе чата, а для старых
  // чатов без счётчика — хотя бы 1, пока последнее сообщение не прочитано.
  function unreadCount(chat, meUid) {
    if (!chat || !privacyOn('reads')) return 0;
    var map = chat.unread;
    var number = map && typeof map === 'object' ? Number(map[meUid]) : 0;
    if (isFinite(number) && number > 0) return Math.max(1, Math.floor(number));
    if (unreadFor(chat, meUid)) return 1;
    return 0;
  }

  function previewFor(chat, meUid, users) {
    var typing = typingUsers(chat, users || {}, meUid);
    if (typing.length) return { text: typingLabel(typing) + '…', typing: true };
    var last = chat.lastMessage;
    if (!last) return { text: 'Нет сообщений', typing: false };
    if (last.locked) {
      return { text: (last.senderId === meUid ? 'Вы: ' : '') + 'Сообщение недоступно', typing: false };
    }
    var type = last.type || '';
    var text = String(last.text || '').trim();
    if (!text) {
      if (type === 'image') text = 'Фото';
      else if (type === 'file') text = 'Файл';
      else if (type === 'voice') text = 'Голосовое сообщение';
      else if (type === 'video') text = 'Видеосообщение';
      else if (type === 'sticker') text = 'Стикер';
      else if (type === 'poll') text = '📊 Опрос';
      else text = 'Сообщение';
    }
    if (type === 'image' && text !== 'Фото') text = '📷 ' + text;
    else if (type === 'file') text = '📎 ' + text;
    else if (type === 'voice' && text !== 'Голосовое сообщение') text = '🎤 ' + text;
    else if (type === 'video' && text !== 'Видеосообщение') text = '🎥 ' + text;
    else if (type === 'poll' && text.indexOf('📊') !== 0) text = '📊 ' + text;
    if (last.senderId === meUid) text = 'Вы: ' + text;
    return { text: text, typing: false };
  }

  function chatItemHTML(chat, ctx) {
    var meUid = ctx.meUid;
    var users = ctx.users || {};
    var peer = peerOf(chat, users, meUid);
    var name = chatName(chat, users, meUid);
    var online = !!(peer && isOnline(peer));
    var preview = previewFor(chat, meUid, users);
    var gcall = null;
    if (chat.type === 'group' && Array.isArray(ctx.groupCalls)) {
      for (var gi = 0; gi < ctx.groupCalls.length; gi += 1) {
        var gc = ctx.groupCalls[gi];
        if (gc && gc.chatId === chat.id && gc.status === 'active') { gcall = gc; break; }
      }
    }
    if (gcall) {
      preview = {
        text: gcall.kind === 'video' ? 'Идёт видеозвонок' : 'Идёт групповой звонок',
        typing: false,
        call: true
      };
    }
    var unreadCountValue = unreadCount(chat, meUid);
    var unread = unreadCountValue > 0;
    var active = ctx.activeId === chat.id;
    var pref = (ctx.chatPrefs && ctx.chatPrefs[chat.id]) || null;
    var pinned = !!(pref && pref.pinned);
    var muted = !!(pref && pref.muted);
    var avatarHTML = chat.type === 'group'
      ? groupAvatar(chat, { size: 'lg' })
      : avatarWrap(peer || { name: name }, { size: 'lg', online: online, zoom: false });
    var time = chatTime(chat.lastMessageAt || chat.lastMessage && chat.lastMessage.createdAt || chat.createdAt);
    var classes = ['chat-item'];
    if (active) classes.push('active');
    if (unread) classes.push('unread');
    if (pinned) classes.push('pinned');
    if (muted) classes.push('muted');
    var badge = unread
      ? '<span class="unread-badge" aria-label="Непрочитанных: ' + unreadCountValue + '">' + (unreadCountValue > 99 ? '99+' : String(unreadCountValue)) + '</span>'
      : '';
    var pinTag = pinned
      ? '<span class="chat-pref-tag" title="Закреплённый чат" aria-label="Закреплённый чат">' + icon('pin', 12) + '</span>'
      : '';
    var muteTag = muted
      ? '<span class="chat-pref-tag is-muted" title="Уведомления отключены" aria-label="Уведомления отключены">' + icon('bell-off', 12) + '</span>'
      : '';

    return '<button class="' + classes.join(' ') + '" type="button" data-action="open-chat" data-id="' + esc(chat.id) + '" title="' + esc(name) + '">' +
      avatarHTML +
      '<span class="chat-item-main">' +
        '<span class="chat-item-top"><span class="chat-item-name">' + esc(name) + '</span>' +
          (peer ? roleBadgesHTML(peer.uid, { limit: 2, className: 'role-badges-chat' }) : '') +
          pinTag +
          (gcall ? '<span class="chat-call-tag" title="Идёт звонок" aria-label="Идёт звонок">' + icon(gcall.kind === 'video' ? 'video' : 'phone', 13) + '</span>' : '') +
          '<span class="chat-item-time">' + esc(time) + '</span></span>' +
        '<span class="chat-item-bottom"><span class="chat-item-preview' + (preview.typing ? ' typing' : '') + (preview.call ? ' is-call' : '') + '">' + esc(preview.text) + '</span>' +
        muteTag +
        badge +
        '</span>' +
      '</span></button>';
  }

  function userRowHTML(user, opts) {
    var options = opts || {};
    var online = isOnline(user);
    var name = user.name || 'Участник';
    var isMe = options.meUid === user.uid;
    var status = online ? 'онлайн' : 'не в сети';
    var avatarBlock = avatarWrap(user, { size: 'md', online: online, zoom: false });
    var contact = user.nickname ? '@' + user.nickname : (user.about || 'Участник Илюстограма');
    var main = '<span class="user-row-main"><span class="user-row-name">' + esc(name) +
      (isMe ? '<span class="user-you">вы</span>' : '') + roleBadgesHTML(user.uid, { limit: 2 }) + '</span>' +
      '<span class="user-row-sub">' + esc(contact) + '</span></span>';

    if (options.mode === 'group') {
      return '<label class="user-row selectable">' +
        '<input type="checkbox" data-action="toggle-member" data-uid="' + esc(user.uid) + '"' + (options.selected ? ' checked' : '') + '>' +
        '<span class="user-check" aria-hidden="true"></span>' +
        avatarBlock + main +
        '<span class="user-row-status' + (online ? ' online' : '') + '">' + status + '</span>' +
        '</label>';
    }

    if (options.mode === 'add-member') {
      var already = !!options.alreadyMember;
      return '<button class="user-row add-member-row" type="button" data-action="group-add-member" data-uid="' + esc(user.uid) + '"' + (already ? ' disabled' : '') + '>' +
        avatarBlock + main +
        '<span class="user-row-status' + (already ? '' : ' online') + '">' + (already ? 'уже в группе' : 'Добавить') + '</span>' +
        '</button>';
    }

    return '<button class="user-row" type="button" data-action="start-direct" data-uid="' + esc(user.uid) + '">' +
      avatarBlock + main +
      '<span class="user-row-status' + (online ? ' online' : '') + '">' + status + '</span>' +
      '</button>';
  }

  function memberRowHTML(user, opts) {
    var options = opts || {};
    var online = isOnline(user);
    var me = options.meUid === user.uid;
    var tag = me ? 'div' : 'button';
    var attrs = me ? '' : ' type="button" data-action="message-member" data-uid="' + esc(user.uid) + '"';
    var admins = Array.isArray(options.admins) ? options.admins : [];
    var role = '';
    if (options.createdBy === user.uid) role = '<span class="member-role creator">создатель</span>';
    else if (admins.indexOf(user.uid) !== -1) role = '<span class="member-role admin">админ</span>';
    return '<' + tag + ' class="member-row"' + attrs + '>' +
      avatarWrap(user, { size: 'md', online: online }) +
      '<span class="member-main"><span class="member-name">' + esc(user.name || 'Участник') +
        (me ? '<span class="user-you">вы</span>' : '') + role + roleBadgesHTML(user.uid, { limit: 2 }) + '</span>' +
      '<span class="member-sub">' + esc(online ? 'онлайн' : presenceText(user)) + '</span></span>' +
      '</' + tag + '>';
  }

  // Строка участника в окне «Информация о группе»: роли и кнопки управления.
  // Создатель может назначать/снимать админов и удалять участников;
  // админ — удалять обычных участников; остальные видят только состав.
  function groupMemberRowHTML(user, opts) {
    var options = opts || {};
    var online = isOnline(user);
    var me = options.meUid === user.uid;
    var isCreator = options.createdBy === user.uid;
    var admins = Array.isArray(options.admins) ? options.admins : [];
    var isAdmin = admins.indexOf(user.uid) !== -1;
    var viewerIsCreator = options.meUid === options.createdBy;
    var viewerIsAdmin = admins.indexOf(options.meUid) !== -1;
    var role = '';
    if (isCreator) role = '<span class="member-role creator">создатель</span>';
    else if (isAdmin) role = '<span class="member-role admin">админ</span>';
    var actions = '';
    if (!isCreator) {
      if (viewerIsCreator) {
        actions += '<button type="button" class="member-action admin-toggle' + (isAdmin ? ' active' : '') + '" data-action="group-toggle-admin" data-uid="' + esc(user.uid) + '" data-admin="' + (isAdmin ? '0' : '1') + '" title="' + (isAdmin ? 'Снять права администратора' : 'Назначить администратором') + '">' +
          icon('shield', 14) + '<span>' + (isAdmin ? 'Снять админа' : 'Сделать админом') + '</span></button>';
      }
      var canRemove = viewerIsCreator || (viewerIsAdmin && !isAdmin);
      if (canRemove) {
        actions += '<button type="button" class="member-action danger" data-action="group-remove-member" data-uid="' + esc(user.uid) + '" title="Удалить из группы" aria-label="Удалить ' + esc(user.name || 'участника') + ' из группы">' +
          icon('x', 15) + '</button>';
      }
    }
    // Основная часть строки — кнопка: по нажатию открывается профиль участника.
    return '<div class="member-row group-member-row" data-member-uid="' + esc(user.uid) + '">' +
      '<button type="button" class="member-open" data-action="member-profile" data-uid="' + esc(user.uid) + '" title="Открыть профиль" aria-label="Открыть профиль: ' + esc(user.name || 'Участник') + '">' +
        avatarWrap(user, { size: 'md', online: online, zoom: false }) +
        '<span class="member-main"><span class="member-name">' + esc(user.name || 'Участник') +
          (me ? '<span class="user-you">вы</span>' : '') + role + roleBadgesHTML(user.uid, { limit: 2 }) + '</span>' +
        '<span class="member-sub">' + esc((user.nickname ? '@' + user.nickname + ' · ' : '') + (online ? 'онлайн' : presenceText(user))) + '</span></span>' +
      '</button>' +
      (actions ? '<span class="member-actions">' + actions + '</span>' : '') +
      '</div>';
  }

  function chatEmptyHTML() {
    return '<div class="chat-list-empty">' +
      '<div>' + icon('chat', 30) + '</div>' +
      '<strong>Пока нет чатов</strong>' +
      '<p>Начните личную переписку или создайте группу для своих.</p>' +
      '<button class="btn btn-primary btn-sm" type="button" data-action="new-chat">' + icon('plus', 15) + ' Новый чат</button>' +
      '</div>';
  }

  function noUsersHTML() {
    return '<div class="new-chat-empty">' +
      '<div>' + icon('users', 32) + '</div>' +
      '<strong>Пока только вы</strong>' +
      '<p>Пригласите близких — отправьте им ссылку на Илюстограм.</p>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-action="copy-link">' + icon('link', 15) + ' Скопировать ссылку</button>' +
      '</div>';
  }

  function emojiGridHTML() {
    return EMOJIS.map(function (emoji) {
      return '<button class="emoji-btn" type="button" data-action="emoji" data-emoji="' + esc(emoji) + '" aria-label="' + esc(emoji) + '">' + emoji + '</button>';
    }).join('');
  }

  window.AppUI = {
    esc: esc,
    icon: icon,
    avatar: avatar,
    avatarWrap: avatarWrap,
    groupAvatar: groupAvatar,
    initials: initials,
    toDate: toDate,
    sameDay: sameDay,
    formatTime: formatTime,
    chatTime: chatTime,
    dayLabel: dayLabel,
    isOnline: isOnline,
    presenceText: presenceText,
    setPrivacy: setPrivacy,
    plural: plural,
    formatBytes: formatBytes,
    formatDuration: formatDuration,
    safePhoto: safePhoto,
    safeStickerUrl: safeStickerUrl,
    linkify: linkify,
    peerOf: peerOf,
    chatName: chatName,
    typingUsers: typingUsers,
    typingLabel: typingLabel,
    mentionMap: mentionMap,
    setRoleData: setRoleData,
    rolesForUser: rolesForUser,
    roleBadgesHTML: roleBadgesHTML,
    contrastText: contrastText,
    readInfo: readInfo,
    ticksHTML: ticksHTML,
    unreadFor: unreadFor,
    unreadCount: unreadCount,
    previewFor: previewFor,
    messageHTML: messageHTML,
    attachmentHTML: attachmentHTML,
    pendingAttachmentHTML: pendingAttachmentHTML,
    voiceHTML: voiceHTML,
    pollHTML: pollHTML,
    reactionsHTML: reactionsHTML,
    chatItemHTML: chatItemHTML,
    userRowHTML: userRowHTML,
    memberRowHTML: memberRowHTML,
    groupMemberRowHTML: groupMemberRowHTML,
    chatEmptyHTML: chatEmptyHTML,
    noUsersHTML: noUsersHTML,
    emojiGridHTML: emojiGridHTML,
    EMOJIS: EMOJIS,
    REACTION_EMOJIS: REACTION_EMOJIS
  };
})();
