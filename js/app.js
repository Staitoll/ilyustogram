(function () {
  'use strict';

  var UI = window.AppUI;
  var esc = UI.esc;

  var THEME_KEY = 'ilyustogram:theme';
  var DEMO_KEY = 'ilyustogram:demo';
  var MAX_FILE = 20 * 1024 * 1024;
  var MAX_IMAGE = 12 * 1024 * 1024;
  var MAX_AVATAR = 5 * 1024 * 1024;
  var TYPING_INTERVAL = 5000;
  var TYPING_IDLE = 4500;
  var PRESENCE_HEARTBEAT = 4 * 60 * 1000;
  var READ_THROTTLE = 1500;
  var BOOT_TIMEOUT = 20000;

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
    dropDepth: 0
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
      'auth-submit', 'auth-forgot', 'modal-root', 'toasts', 'file-input', 'avatar-input'
    ].forEach(function (id) {
      dom[id.replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); })] = $(id);
    });
  }

  function toast(message, type) {
    if (!dom.toasts) return;
    var kind = type || 'info';
    var iconName = kind === 'error' ? 'info' : (kind === 'success' ? 'check' : 'sparkles');
    var el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.innerHTML = UI.icon(iconName, 16) + '<span>' + esc(message) + '</span>';
    dom.toasts.appendChild(el);
    while (dom.toasts.children.length > 4) dom.toasts.removeChild(dom.toasts.firstChild);
    setTimeout(function () {
      el.classList.add('is-out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, kind === 'error' ? 5200 : 3600);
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

    cloud.watchChats(state.user.uid, function (chats) {
      if (token !== state.sessionToken) return;
      state.chats = chats;
      state.chatsReady = true;
      var active = state.activeChatId ? chats.filter(function (chat) { return chat.id === state.activeChatId; })[0] : null;
      if (state.activeChatId && !active) {
        closeChat();
      } else if (active) {
        state.activeChat = active;
        var signature = readsSignature(active);
        if (signature !== state.lastReadsSignature) {
          state.lastReadsSignature = signature;
          if (state.messages.length) renderMessages({ preserveScroll: true });
        }
        renderHeader();
        markActiveRead();
      }
      renderChatList();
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
    if (state.unsubChats) { try { state.unsubChats(); } catch (error) {} state.unsubChats = null; }
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (error) {} state.unsubMessages = null; }
    if (state.heartbeatTimer) { clearInterval(state.heartbeatTimer); state.heartbeatTimer = null; }
    if (state.refreshTimer) { clearInterval(state.refreshTimer); state.refreshTimer = null; }
    if (state.readTimer) { clearTimeout(state.readTimer); state.readTimer = null; }
    if (state.nicknameRetryTimer) { clearTimeout(state.nicknameRetryTimer); state.nicknameRetryTimer = null; }
    if (!keepAuth && state.user) {
      cloud.setPresence(false).catch(function () {});
    }
    state.activeChatId = null;
    state.activeChat = null;
    state.messages = [];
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
    clearAttachment();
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
    if (!dom.meChip || !state.profile) return;
    dom.meChip.innerHTML = UI.avatarWrap(state.profile, { size: 'md', online: true });
    dom.meChip.title = state.profile.name || 'Мой профиль';
    dom.meChip.setAttribute('aria-label', 'Мой профиль: ' + (state.profile.name || ''));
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
    if (dom.chatPersonName) dom.chatPersonName.textContent = name;
    if (dom.chatPersonStatus) {
      dom.chatPersonStatus.className = statusClass;
      dom.chatPersonStatus.innerHTML = status;
    }
    if (dom.chatPerson) dom.chatPerson.setAttribute('aria-label', 'Информация о чате: ' + name);
  }

  function onMessages(messages) {
    if (!state.activeChatId) return;
    state.messages = messages;
    renderMessages({});
    markActiveRead();
  }

  function renderMessages(options) {
    if (!dom.messages || !state.activeChat || !state.user) return;
    var opts = options || {};
    var wrap = dom.messagesWrap;
    var nearBottom = wrap ? (wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 160) : true;
    var wasEmpty = !dom.messages.innerHTML.trim();
    var meUid = state.user.uid;
    var chat = state.activeChat;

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
        prev: prev
      });
      prev = view;
    });
    dom.messages.innerHTML = html;
    bindMessageImageLoads();
    hydrateAttachments();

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

  function renderPendingAttachment(el, attachment, mode) {
    var isImage = attachment.kind === 'image';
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
    if (attachment.kind === 'image') {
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
    stopTyping();
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (error) {} state.unsubMessages = null; }
    if (state.activeChatId) state.drafts[state.activeChatId] = dom.messageInput.value;

    state.activeChatId = chatId;
    state.activeChat = state.chats.filter(function (chat) { return chat.id === chatId; })[0] || null;
    state.messages = [];
    state.firstMessagesLoaded = false;
    state.stickToBottom = true;
    state.lastReadsSignature = '';
    state.lastReadSentAt = 0;
    state.readTimer = null;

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
    closeEmoji();
    clearAttachment();
    if (dom.messages) {
      dom.messages.classList.remove('is-empty');
      dom.messages.innerHTML = '<div class="chat-list-loading messages-loading"><span class="mini-spinner"></span><span>Загружаем сообщения…</span></div>';
    }
    var draft = state.drafts[chatId] || '';
    dom.messageInput.value = draft;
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
    if (state.activeChatId) state.drafts[state.activeChatId] = dom.messageInput.value;
    if (state.unsubMessages) { try { state.unsubMessages(); } catch (error) {} state.unsubMessages = null; }
    state.activeChatId = null;
    state.activeChat = null;
    state.messages = [];
    state.firstMessagesLoaded = false;
    state.stickToBottom = true;
    state.lastReadsSignature = '';
    state.lastReadSentAt = 0;
    if (state.readTimer) { clearTimeout(state.readTimer); state.readTimer = null; }
    if (dom.appFrame) dom.appFrame.classList.remove('chat-open');
    document.body.classList.remove('chat-open');
    if (dom.conversation) dom.conversation.hidden = true;
    if (dom.chatEmpty) dom.chatEmpty.hidden = false;
    if (dom.messages) dom.messages.innerHTML = '';
    if (dom.chatPersonName) dom.chatPersonName.textContent = '';
    if (dom.chatPersonStatus) dom.chatPersonStatus.textContent = '';
    if (dom.chatPersonAvatar) dom.chatPersonAvatar.innerHTML = '';
    closeEmoji();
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
     Отправка сообщений
     ============================================================ */
  function updateComposer() {
    if (!dom.sendBtn) return;
    var text = dom.messageInput.value.trim();
    var has = !!(text || state.pendingFile);
    dom.sendBtn.disabled = state.sending || !has;
    if (dom.charCount) {
      var length = dom.messageInput.value.length;
      if (length > 3200) {
        dom.charCount.hidden = false;
        dom.charCount.textContent = length + ' / 4000';
      } else {
        dom.charCount.hidden = true;
      }
    }
    if (state.activeChatId) state.drafts[state.activeChatId] = dom.messageInput.value;
  }

  function autoResize() {
    if (!dom.messageInput) return;
    dom.messageInput.style.height = 'auto';
    var height = Math.min(Math.max(dom.messageInput.scrollHeight, 38), 142);
    dom.messageInput.style.height = height + 'px';
  }

  function scheduleTyping() {
    if (!state.activeChatId || state.sending) return;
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
    var text = dom.messageInput.value.trim();
    var file = state.pendingFile;
    if (!text && !file) return;

    state.sending = true;
    closeEmoji();
    updateComposer();
    setSendSpinner(true);
    var preparedFile = file;
    var previewCard = dom.attachmentPreview ? dom.attachmentPreview.querySelector('.attach-card') : null;

    var prepare = Promise.resolve(file);
    if (file && isSafeImage(file.type) && file.size <= MAX_IMAGE) {
      if (previewCard) setAttachmentStatus(previewCard, 'Готовим фото…', 4);
      prepare = compressImage(file, 1600, .82).catch(function () { return file; });
    }

    prepare.then(function (uploadFile) {
      preparedFile = uploadFile;
      if (previewCard) setAttachmentStatus(previewCard, 'Отправка…', 8);
      return cloud.sendMessage(state.activeChatId, {
        text: text,
        file: uploadFile,
        onProgress: function (percent) {
          if (previewCard) setAttachmentStatus(previewCard, 'Отправка ' + percent + '%', percent);
        }
      });
    }).then(function () {
      if (state.activeChatId) delete state.drafts[state.activeChatId];
      dom.messageInput.value = '';
      state.pendingFile = null;
      if (state.pendingPreviewUrl) URL.revokeObjectURL(state.pendingPreviewUrl);
      state.pendingPreviewUrl = null;
      renderAttachmentPreview();
      autoResize();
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
    var limit = Number(cloud.maxFileSize) || MAX_FILE;
    if (file.size > limit) {
      toast(cloud.demo
        ? 'В демо-режиме файлы до 1,5 МБ. В Firebase можно отправлять до 20 МБ.'
        : 'Файл больше 20 МБ. Выберите файл поменьше.', 'error');
      return;
    }
    if (isSafeImage(file.type) && file.size > MAX_IMAGE) {
      toast('Фото больше 12 МБ. Выберите фото поменьше.', 'error');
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
        try {
          resolve(new File([blob], name, { type: 'image/webp', lastModified: Date.now() }));
        } catch (error) {
          resolve(blob);
        }
      }, 'image/webp', quality);
    });
  }

  function compressImage(file, maxSize, quality) {
    if (!isSafeImage(file.type) || file.type === 'image/gif') return Promise.resolve(file);
    return loadImage(file).then(function (img) {
      var scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      if (scale >= 1 && file.size <= 1.5 * 1024 * 1024) return file;
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var name = String(file.name || 'photo').replace(/\.[^.]+$/, '') + '.webp';
      return canvasToFile(canvas, name, quality).then(function (out) {
        if (!out || out.size >= file.size) return file;
        return out;
      });
    }).catch(function () { return file; });
  }

  function prepareAvatar(file) {
    if (!file) return Promise.resolve(null);
    if (!isSafeImage(file.type)) return Promise.reject(new Error('Выберите изображение'));
    if (file.size > MAX_AVATAR) return Promise.reject(new Error('Фото профиля должно быть меньше 5 МБ'));
    return loadImage(file).then(function (img) {
      var side = Math.min(img.width, img.height);
      var sx = (img.width - side) / 2;
      var sy = (img.height - side) / 2;
      var canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, side, side, 0, 0, 512, 512);
      var name = 'avatar.webp';
      return canvasToFile(canvas, name, .88).then(function (out) {
        return out || file;
      });
    });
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
    closeEmoji();
    state.newChat = {
      tab: 'direct',
      query: '',
      selected: {},
      groupName: '',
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
      if (input) { input.value = state.newChat.groupName; setTimeout(function () { input.focus(); }, 30); }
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
    if (!state.newChat || state.newChat.busy) return;
    var existing = findDirectChat(uid);
    if (existing) {
      closeModal();
      openChat(existing.id);
      return;
    }
    state.newChat.busy = true;
    updateNewChatFooter();
    cloud.createDirectChat(uid).then(function (chatId) {
      return ensureChat(chatId);
    }).then(function (chat) {
      closeModal();
      openChat(chat.id);
    }).catch(function (error) {
      toast(cloud.errorText(error), 'error');
      state.newChat.busy = false;
      updateNewChatFooter();
    });
  }

  function createGroup() {
    if (!state.newChat || state.newChat.busy) return;
    var title = state.newChat.groupName.trim();
    var selected = Object.keys(state.newChat.selected).filter(function (uid) { return state.newChat.selected[uid]; });
    if (!title) { toast('Введите название группы', 'error'); return; }
    if (!selected.length) { toast('Выберите хотя бы одного участника', 'error'); return; }
    state.newChat.busy = true;
    updateNewChatFooter();
    cloud.createGroupChat(title, selected).then(function (chatId) {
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
          '<div class="profile-avatar-wrap">' +
            '<button class="profile-avatar-btn" type="button" data-action="pick-avatar" title="Сменить фото" aria-label="Сменить фото профиля" id="profile-avatar-preview">' + avatarPreview + '</button>' +
            '<span class="profile-avatar-edit">' + UI.icon('camera', 14) + '</span>' +
          '</div>' +
          '<div class="profile-avatar-meta"><strong>' + esc(profile.name || 'Участник') + '</strong>' +
            '<span>' + esc(nickLabel) + '</span>' +
            '<button class="link-btn" type="button" data-action="pick-avatar">Сменить фото</button></div>' +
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
    if (needsNickname) {
      setTimeout(function () {
        var nickInput = $('profile-nickname');
        if (nickInput) { nickInput.focus(); nickInput.select(); }
      }, 45);
    }
  }

  function pickAvatar() {
    if (dom.avatarInput) dom.avatarInput.click();
  }

  function handleAvatarFile(file) {
    if (!file) return;
    prepareAvatar(file).then(function (prepared) {
      state.profileDraft = prepared;
      if (state.profilePreviewUrl) URL.revokeObjectURL(state.profilePreviewUrl);
      state.profilePreviewUrl = URL.createObjectURL(prepared);
      var preview = $('profile-avatar-preview');
      if (preview) {
        preview.innerHTML = '<span class="avatar" style="background:linear-gradient(135deg,#5b5bd6,#8b5cf6)">' +
          '<img src="' + esc(state.profilePreviewUrl) + '" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></span>';
      }
      var metaName = document.querySelector('.profile-avatar-meta strong');
      if (metaName) metaName.textContent = $('profile-name') ? $('profile-name').value || metaName.textContent : metaName.textContent;
    }).catch(function (error) {
      toast(error.message || 'Не удалось подготовить фото', 'error');
    });
    if (dom.avatarInput) dom.avatarInput.value = '';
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
  function openChatInfo() {
    if (!state.activeChat || !state.user) return;
    var chat = state.activeChat;
    var meUid = state.user.uid;
    var html;
    if (chat.type === 'group') {
      var members = (chat.members || []).map(function (uid) {
        return state.users[uid] || { uid: uid, name: 'Участник', online: false };
      }).sort(function (a, b) {
        if (a.uid === chat.createdBy) return -1;
        if (b.uid === chat.createdBy) return 1;
        return String(a.name || '').localeCompare(String(b.name || ''), 'ru');
      });
      html = '<div class="modal narrow">' +
        '<header class="modal-head"><div><div class="modal-title">О группе</div>' +
        '<div class="modal-sub">' + esc(members.length + ' ' + UI.plural(members.length, ['участник', 'участника', 'участников'])) + '</div></div>' +
        '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
        '<div class="modal-body">' +
          '<div class="info-hero">' + UI.groupAvatar(chat, { size: 'xl' }) +
            '<h3>' + esc(chat.title || 'Группа') + '</h3>' +
            '<p>' + esc(members.length + ' ' + UI.plural(members.length, ['участник', 'участника', 'участников'])) + '</p></div>' +
          '<div class="info-section-title">Участники</div>' +
          '<div class="member-list">' + members.map(function (user) {
            return UI.memberRowHTML(user, { meUid: meUid, createdBy: chat.createdBy });
          }).join('') + '</div>' +
        '</div>' +
        '<footer class="modal-foot"><span class="modal-note">Нажмите на участника, чтобы написать лично.</span>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
        '</div>';
    } else {
      var peer = UI.peerOf(chat, state.users, meUid) || { name: 'Диалог', about: '', online: false };
      html = '<div class="modal narrow">' +
        '<header class="modal-head"><div><div class="modal-title">Собеседник</div>' +
        '<div class="modal-sub">Личный чат</div></div>' +
        '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
        '<div class="modal-body">' +
          '<div class="info-hero">' + UI.avatarWrap(peer, { size: '2xl', online: UI.isOnline(peer) }) +
            '<h3>' + esc(peer.name || 'Диалог') + '</h3>' +
            '<p>' + esc(UI.presenceText(peer)) + '</p></div>' +
          '<div class="info-about">' + esc(peer.about || 'Пока без описания.') + '</div>' +
          '<div class="info-section-title">Аккаунт</div>' +
          '<div class="about-item">' + UI.icon('user', 18) + '<div><strong>' + esc(peer.nickname ? '@' + peer.nickname : 'Никнейм не указан') + '</strong><span>Никнейм для поиска в Илюстограме</span></div></div>' +
        '</div>' +
        '<footer class="modal-foot"><span class="modal-note">Сообщения видят только вы двое.</span>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
        '</div>';
    }
    openModal(html);
  }

  function openAbout() {
    var html = '<div class="modal narrow">' +
      '<header class="modal-head"><div><div class="modal-title">О приложении</div>' +
      '<div class="modal-sub">Илюстограм · версия 1.0</div></div>' +
      '<button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="Закрыть">' + UI.icon('x', 18) + '</button></header>' +
      '<div class="modal-body">' +
        '<div class="about-hero"><span class="brand-mark">' + UI.icon('logo', 26) + '</span>' +
          '<div><h3>Илюстограм</h3><p>Мессенджер для своих</p></div></div>' +
        '<div class="about-list">' +
          '<div class="about-item">' + UI.icon('chat', 18) + '<div><strong>Личные и групповые чаты</strong><span>Общайтесь один на один или собирайте группы до 50 человек.</span></div></div>' +
          '<div class="about-item">' + UI.icon('image', 18) + '<div><strong>Фото и файлы</strong><span>Отправляйте изображения и документы до 20 МБ. Фото сжимаются автоматически.</span></div></div>' +
          '<div class="about-item">' + UI.icon('check', 18) + '<div><strong>Онлайн и прочитано</strong><span>Видно, кто в сети, кто печатает и прочитано ли сообщение.</span></div></div>' +
          '<div class="about-item">' + UI.icon('shield', 18) + '<div><strong>Только участники</strong><span>Доступ к чатам и файлам закрыт правилами Firebase.</span></div></div>' +
        '</div>' +
        '<p class="about-footer">Горячие клавиши: Enter — отправить, Shift+Enter — новая строка, Esc — закрыть окно. ' +
          (cloud.demo ? 'Сейчас открыт демо-режим: данные хранятся только в этом браузере.' : 'Данные синхронизируются через Firebase.') + '</p>' +
        (cloud.demo ? '<div class="setup-actions"><button class="btn btn-ghost btn-sm" type="button" data-action="reset-demo">Сбросить демо-данные</button></div>' : '') +
      '</div>' +
      '<footer class="modal-foot"><span class="modal-note">Сделано для близких разговоров.</span>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-action="close-modal">Закрыть</button></footer>' +
      '</div>';
    openModal(html);
  }

  function openLightbox(src, name) {
    if (!/^(https?:\/\/|data:image\/|blob:)/i.test(String(src || ''))) return;
    var el = document.createElement('div');
    el.className = 'lightbox';
    el.innerHTML = '<button class="lightbox-close" type="button" aria-label="Закрыть">' + UI.icon('x', 21) + '</button>' +
      '<img src="' + esc(src) + '" alt="' + esc(name || 'Фото') + '">' +
      '<div class="lightbox-name">' + esc(name || '') + '</div>';
    document.body.appendChild(el);
    state.modal = { type: 'lightbox', element: el, previousFocus: document.activeElement };
    el.addEventListener('click', function (event) {
      if (event.target === el || event.target.closest('.lightbox-close')) closeModal();
    });
    setTimeout(function () {
      var btn = el.querySelector('.lightbox-close');
      if (btn) btn.focus();
    }, 20);
  }

  /* ============================================================
     Модальные окна
     ============================================================ */
  function openModal(html, options) {
    closeModal();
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

  function closeModal() {
    var modal = state.modal;
    if (!modal) return;
    state.modal = null;
    if (modal.element && modal.element.parentNode) modal.element.parentNode.removeChild(modal.element);
    document.body.classList.remove('modal-open');
    if (modal.type === 'modal') {
      state.newChat = null;
      state.profileDraft = null;
      if (state.profilePreviewUrl) { URL.revokeObjectURL(state.profilePreviewUrl); state.profilePreviewUrl = null; }
    }
    if (modal.previousFocus && typeof modal.previousFocus.focus === 'function') {
      try { modal.previousFocus.focus({ preventScroll: true }); } catch (error) {}
    }
  }

  function trapFocus(event) {
    if (!state.modal || !state.modal.element || event.key !== 'Tab') return;
    var focusables = state.modal.element.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]');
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
    if (dom.messageInput) {
      dom.messageInput.addEventListener('paste', handlePaste);
    }
    if (dom.messageInput) {
      dom.messageInput.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          sendCurrentMessage();
        }
      });
    }
  }

  function handleClick(event) {
    var pendingFile = event.target.closest('a.file-card[data-attachment-id]');
    if (pendingFile && pendingFile.getAttribute('data-state') !== 'ready') {
      event.preventDefault();
      var fileState = pendingFile.getAttribute('data-state');
      if (fileState === 'error' || fileState === 'idle') retryAttachmentElement(pendingFile);
      return;
    }
    var actionEl = event.target.closest('[data-action]');
    if (state.emojiOpen) {
      var picker = dom.emojiPicker;
      var toggle = event.target.closest('[data-action="emoji-toggle"]');
      if (picker && !picker.contains(event.target) && !toggle) closeEmoji();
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
      case 'pick-avatar':
        pickAvatar();
        break;
      case 'sign-out':
        performSignOut();
        break;
      case 'attach':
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
          openLightbox(actionEl.getAttribute('data-src'), actionEl.getAttribute('data-name'));
        } else if (actionEl.getAttribute('data-state') === 'error') {
          retryAttachmentElement(actionEl);
        }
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
      if (target.value.trim()) scheduleTyping();
      else stopTyping();
    } else if (target.id === 'new-chat-search' && state.newChat) {
      state.newChat.query = target.value;
      refreshNewChatList();
    } else if (target.id === 'group-name' && state.newChat) {
      state.newChat.groupName = target.value;
      updateNewChatFooter();
    }
  }

  function handleChange(event) {
    var target = event.target;
    if (target.id === 'file-input') {
      pickAttachment(target.files && target.files[0]);
    } else if (target.id === 'avatar-input') {
      handleAvatarFile(target.files && target.files[0]);
    } else if (target.id === 'demo-user-select') {
      switchDemoUser(target.value);
    } else if (target.getAttribute('data-action') === 'toggle-member' && state.newChat) {
      var uid = target.getAttribute('data-uid');
      if (uid) state.newChat.selected[uid] = target.checked;
      updateNewChatFooter();
    }
  }

  function handleKeydown(event) {
    if (event.key === 'Escape') {
      if (state.modal) {
        closeModal();
        return;
      }
      if (state.emojiOpen) {
        closeEmoji();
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
    applyTheme();
    renderEmojiGrid();
    bindEvents();
    updateNetworkUI();

    if (!cloud) {
      showAuthError(new Error('Не удалось загрузить модуль Firebase'));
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
        setSync('Локальные данные', 'connecting');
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
