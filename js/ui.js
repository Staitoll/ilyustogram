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
    var classes = ['avatar'];
    if (opts.size) classes.push('avatar-' + opts.size);
    if (opts.className) classes.push(opts.className);
    return '<span class="' + classes.join(' ') + '" style="background:linear-gradient(135deg,' + esc(gradient[0]) + ',' + esc(gradient[1]) + ')" aria-hidden="true">' +
      esc(initials(title)) + '</span>';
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
    if (!user || user.online !== true) return false;
    var seen = toDate(user.lastSeen);
    if (!seen) return false;
    return Date.now() - seen.getTime() < 10 * 60 * 1000;
  }

  function presenceText(user) {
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

  function ticksHTML(info) {
    if (!info || info.state === 'sent') {
      return '<span class="msg-ticks" title="Отправлено">' + icon('check', 13) + '</span>';
    }
    var title = info.state === 'read'
      ? 'Прочитано'
      : 'Прочитали ' + info.count + ' из ' + info.total;
    return '<span class="msg-ticks ' + info.state + '" title="' + esc(title) + '">' + icon('checks', 14) + '</span>';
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
    return '<button class="msg-sticker-btn" type="button" data-action="view-image" data-src="' + esc(attachment.url) + '" data-name="' + esc(name) + '" aria-label="' + esc(name) + '">' +
      '<img class="msg-sticker-img" src="' + esc(attachment.url) + '" alt="' + esc(name) + '" loading="lazy"></button>';
  }

  function voiceHTML(attachment, url) {
    var id = esc(attachment.uploadId || '');
    if (url) {
      return '<div class="voice-msg is-ready" data-attachment-id="' + id + '" data-state="ready">' +
        '<audio class="voice-audio" controls preload="metadata" src="' + esc(url) + '"></audio></div>';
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
    var attachment = message.attachment || null;
    var isSticker = !!(attachment && attachment.kind === 'sticker');
    var hasMedia = !!attachment && !isSticker;
    var text = message.text ? '<div class="msg-text">' + linkify(message.text) + '</div>' : '';
    var media = attachmentHTML(attachment);
    var meta = '<div class="msg-meta"><span>' + esc(formatTime(message.createdAt)) + '</span>' +
      (own ? ticksHTML(read) : '') + '</div>';

    var classes = ['msg-row'];
    if (own) classes.push('own');
    if (first) classes.push('first');
    if (!first) classes.push('continued');
    if (isSticker) classes.push('sticker-row');

    return '<div class="' + classes.join(' ') + '" data-msg-id="' + esc(message.id || '') + '">' +
      (group && !own ? (showAvatar ? avatar(sender, { size: 'sm', className: 'msg-avatar' }) : '<span class="msg-avatar-spacer"></span>') : '') +
      '<div class="msg-col">' +
        (group && !own && first ? '<span class="msg-sender">' + esc(sender.name || 'Участник') + '</span>' : '') +
        '<div class="msg-bubble' + (hasMedia ? ' has-media' : '') + (isSticker ? ' is-sticker' : '') + '">' + media + text + meta + '</div>' +
      '</div></div>';
  }

  function unreadFor(chat, meUid) {
    if (!chat || !chat.lastMessage || chat.lastMessage.senderId === meUid) return false;
    var last = toDate(chat.lastMessageAt || chat.lastMessage.createdAt);
    var read = toDate(chat.reads && chat.reads[meUid]);
    if (!last) return false;
    if (!read) return true;
    return last.getTime() > read.getTime();
  }

  function previewFor(chat, meUid, users) {
    var typing = typingUsers(chat, users || {}, meUid);
    if (typing.length) return { text: typingLabel(typing) + '…', typing: true };
    var last = chat.lastMessage;
    if (!last) return { text: 'Нет сообщений', typing: false };
    var type = last.type || '';
    var text = String(last.text || '').trim();
    if (!text) {
      if (type === 'image') text = 'Фото';
      else if (type === 'file') text = 'Файл';
      else if (type === 'voice') text = 'Голосовое сообщение';
      else if (type === 'video') text = 'Видеосообщение';
      else if (type === 'sticker') text = 'Стикер';
      else text = 'Сообщение';
    }
    if (type === 'image' && text !== 'Фото') text = '📷 ' + text;
    else if (type === 'file') text = '📎 ' + text;
    else if (type === 'voice' && text !== 'Голосовое сообщение') text = '🎤 ' + text;
    else if (type === 'video' && text !== 'Видеосообщение') text = '🎥 ' + text;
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
    var unread = unreadFor(chat, meUid);
    var active = ctx.activeId === chat.id;
    var avatarHTML = chat.type === 'group'
      ? groupAvatar(chat, { size: 'lg' })
      : avatarWrap(peer || { name: name }, { size: 'lg', online: online, zoom: false });
    var time = chatTime(chat.lastMessageAt || chat.lastMessage && chat.lastMessage.createdAt || chat.createdAt);
    var classes = ['chat-item'];
    if (active) classes.push('active');
    if (unread) classes.push('unread');

    return '<button class="' + classes.join(' ') + '" type="button" data-action="open-chat" data-id="' + esc(chat.id) + '" title="' + esc(name) + '">' +
      avatarHTML +
      '<span class="chat-item-main">' +
        '<span class="chat-item-top"><span class="chat-item-name">' + esc(name) + '</span><span class="chat-item-time">' + esc(time) + '</span></span>' +
        '<span class="chat-item-bottom"><span class="chat-item-preview' + (preview.typing ? ' typing' : '') + '">' + esc(preview.text) + '</span>' +
        (unread ? '<span class="unread-dot" aria-label="Есть непрочитанные"></span>' : '') +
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
      (isMe ? '<span class="user-you">вы</span>' : '') + '</span>' +
      '<span class="user-row-sub">' + esc(contact) + '</span></span>';

    if (options.mode === 'group') {
      return '<label class="user-row selectable">' +
        '<input type="checkbox" data-action="toggle-member" data-uid="' + esc(user.uid) + '"' + (options.selected ? ' checked' : '') + '>' +
        '<span class="user-check" aria-hidden="true"></span>' +
        avatarBlock + main +
        '<span class="user-row-status' + (online ? ' online' : '') + '">' + status + '</span>' +
        '</label>';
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
    var role = options.createdBy === user.uid ? '<span class="member-role">создатель</span>' : '';
    return '<' + tag + ' class="member-row"' + attrs + '>' +
      avatarWrap(user, { size: 'md', online: online }) +
      '<span class="member-main"><span class="member-name">' + esc(user.name || 'Участник') +
        (me ? '<span class="user-you">вы</span>' : '') + role + '</span>' +
      '<span class="member-sub">' + esc(online ? 'онлайн' : presenceText(user)) + '</span></span>' +
      '</' + tag + '>';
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
      '<p>Зарегистрируйте второй аккаунт в другом браузере или отправьте ссылку другу.</p>' +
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
    readInfo: readInfo,
    unreadFor: unreadFor,
    previewFor: previewFor,
    messageHTML: messageHTML,
    chatItemHTML: chatItemHTML,
    userRowHTML: userRowHTML,
    memberRowHTML: memberRowHTML,
    chatEmptyHTML: chatEmptyHTML,
    noUsersHTML: noUsersHTML,
    emojiGridHTML: emojiGridHTML,
    EMOJIS: EMOJIS
  };
})();
