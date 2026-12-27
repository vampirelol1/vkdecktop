# FckCensor Bridge

Этот плагин — готовая точка интеграции для вашего скрипта/репозитория **fckcensor**.

## Что уже работает
- `main.js` — перехват сетевых запросов (`webRequest.onBeforeRequest`) и локальный стриминг аудиофайлов через протокол `vkd-media://` с поддержкой перемотки (HTTP Range).
- `renderer.js` — доступ к `window.__VKDESKTOP__` (текущий трек, подписка на смену трека, хук на `audio.src` и `window.fetch`).
- `overrides.json` — локальные правила подмены (по ID трека VK или подстроке URL).

Пример записи в `overrides.json`:
```json
{
  "overrides": [
    {
      "key": "123456_7890123",
      "target": "./tracks/uncensored.mp3",
      "title": "Название без цензуры"
    }
  ]
}
```
