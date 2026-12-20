/*
 * Конфиг Firebase для мессенджера «Илюстограм».
 *
 * 1. Создайте отдельный проект: https://console.firebase.google.com/
 * 2. Добавьте web-приложение (значок </>) и скопируйте firebaseConfig.
 * 3. Вставьте значения ниже.
 * 4. Включите Authentication → Email/Password и создайте Firestore.
 * 5. Опубликуйте правила из firestore.rules.
 *
 * Firebase Storage не нужен: фото, файлы и аватары хранятся в Firestore
 * на бесплатном тарифе Spark (частями до ~700 КБ).
 * storageBucket в конфиге можно не указывать.
 *
 * Пока поля пустые, приложение показывает экран настройки и демо-режим.
 * Подробная инструкция — в FIREBASE_SETUP.md.
 *
 * apiKey не является секретом: он виден в коде страницы.
 * Доступ защищают правила Firestore и Firebase Authentication.
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBkA7H5BeLkSHZv89F0fLxgbJwUr9SsIEs",
  authDomain: "ilustogram.firebaseapp.com",
  projectId: "ilustogram",
  messagingSenderId: "71696851248",
  appId: "1:71696851248:web:1536a1c2e9464f9c1a28f5",
  measurementId: "G-8ZGJJTQHZ0"
};

/* Можно отключить демо-режим на боевом сайте. */
window.ILYUSTOGRAM_DEMO_ALLOWED = true;

/*
 * Администраторы (разработчики) «Илюстограма».
 *
 * Впишите сюда UID аккаунтов, которым нужна админ-панель, например:
 *   window.ILYUSTOGRAM_ADMIN_UIDS = ["aBcD1234..."];
 * Свой UID можно скопировать в окне «Профиль» (поле «ID аккаунта»).
 * Этот же список UID нужно указать в firestore.rules в функции adminUids(),
 * иначе Firebase не разрешит админу управлять стикерами и объявлением.
 * В демо-режиме админ-панель доступна пользователю «Илья Соколов».
 */
window.ILYUSTOGRAM_ADMIN_UIDS = [
  "meTAdIlCo2XGH5FimFM3rWdSfGB2",
  "UEhQ9JfJXXdJqD6ZSnIIabqO6992"
];
