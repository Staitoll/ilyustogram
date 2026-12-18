/*
 * Встроенные стикеры «Илюстограма».
 *
 * Каждый стикер — квадратная картинка 256×256 (SVG data URL), поэтому
 * для неё не нужны отдельные файлы и Firebase Storage.
 *
 * Чтобы добавить свои стикеры:
 *  - положите файлы в папку stickers/ и укажите путь в url: 'stickers/имя.webp';
 *  - или добавьте data URL в массив ниже;
 *  - или загрузите стикеры через админ-панель (они попадут в Firestore).
 */
(function () {
  'use strict';

  function makeStickerDataUrl(emoji, colorA, colorB) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop stop-color="' + colorA + '"/><stop offset="1" stop-color="' + colorB + '"/>' +
      '</linearGradient></defs>' +
      '<rect width="256" height="256" rx="58" fill="url(#g)"/>' +
      '<circle cx="212" cy="48" r="62" fill="#ffffff" opacity=".14"/>' +
      '<circle cx="36" cy="218" r="56" fill="#ffffff" opacity=".12"/>' +
      '<circle cx="128" cy="128" r="88" fill="#ffffff" opacity=".16"/>' +
      '<text x="128" y="132" font-size="122" text-anchor="middle" dominant-baseline="central" ' +
      'font-family="Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif">' + emoji + '</text>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function sticker(id, name, emoji, colorA, colorB, keywords) {
    return {
      id: id,
      name: name,
      keywords: keywords,
      contentType: 'image/svg+xml',
      url: makeStickerDataUrl(emoji, colorA, colorB)
    };
  }

  var builtinPacks = [
    {
      id: 'ilyustiki',
      title: 'Илюстики',
      builtin: true,
      stickers: [
        sticker('hi', 'Привет', '👋', '#5b5bd6', '#8b5cf6', 'привет здравствуйте приветствие рука'),
        sticker('love', 'Любовь', '❤️', '#ec4899', '#f43f5e', 'любовь сердце сердечко'),
        sticker('fire', 'Огонь', '🔥', '#f97316', '#ef4444', 'огонь жара класс'),
        sticker('cool', 'Круто', '😎', '#0ea5a4', '#3b82f6', 'круто очки улыбка'),
        sticker('laugh', 'Смех', '😂', '#f59e0b', '#f97316', 'смех смешно ахаха'),
        sticker('yay', 'Ура', '🥳', '#8b5cf6', '#d946ef', 'ура праздник день рождения'),
        sticker('hmm', 'Хм', '🤔', '#14b8a6', '#0ea5a4', 'хм задумался вопрос'),
        sticker('thanks', 'Спасибо', '🙏', '#0ea5e9', '#6366f1', 'спасибо благодарю пожалуйста'),
        sticker('cry', 'Слёзы', '😭', '#3b82f6', '#06b6d4', 'плачу слёзы грустно'),
        sticker('sleep', 'Спокойной ночи', '😴', '#6366f1', '#8b5cf6', 'спать ночь устал'),
        sticker('rocket', 'Вперёд', '🚀', '#f43f5e', '#8b5cf6', 'вперёд ракета поехали'),
        sticker('coffee', 'Кофе', '☕', '#a16207', '#d97706', 'кофе чай бодрость')
      ]
    }
  ];

  window.AppStickers = {
    builtinPacks: builtinPacks,
    makeStickerDataUrl: makeStickerDataUrl,
    builtinCount: function () {
      return builtinPacks.reduce(function (sum, pack) { return sum + pack.stickers.length; }, 0);
    }
  };
})();
