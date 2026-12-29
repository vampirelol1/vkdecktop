import { useState } from 'react';
import type {
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  FocusLayout,
  LyricsAlign,
  LyricsSize,
  SettingsPatch,
  VisualizerMode,
  VkApiDomain,
} from '../../shared/types';
import { AudioVisualizer } from './AudioVisualizer';
import { CrossfadeControl } from './CrossfadeControl';
import {
  IconDownload,
  IconFolder,
  IconMiniPlayer,
  IconMusic,
  IconRefresh,
  IconShield,
  IconSparkles,
  IconThumbDown,
  IconUpload,
  IconVolume,
  IconWand,
} from './Icons';
import {
  M3Button,
  M3LinearProgress,
  M3ListGroup,
  M3SectionHeader,
  M3SegmentedButtons,
  M3SwitchRow,
} from './M3Controls';

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 МБ';
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} МБ`;
}

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error';

export interface DislikedTrackItem {
  key: string;
  title: string;
  artist: string;
}

interface Props {
  settings: AppSettings;
  visualizerMode: VisualizerMode;
  getAnalyser: () => AnalyserNode | null;
  isPlaying: boolean;
  dislikedItems: DislikedTrackItem[];
  onRestoreDisliked: (key: string) => void;
  onClearDisliked: () => void;
  appVersion: string;
  updateState: UpdateState;
  updateInfo: AppUpdateInfo | null;
  updateProgress: AppUpdateProgress | null;
  updateError: string | null;
  onUpdateSettings: (patch: SettingsPatch) => Promise<AppSettings>;
  onUpdateCrossfade: (nextSec: number) => void;
  onPickDownloadsDir: () => void;
  onExportBackup: () => void;
  onImportBackup: () => void;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
}

const HOTKEYS: Array<{ label: string; keys: string[] }> = [
  { label: 'Воспроизведение / пауза', keys: ['Space'] },
  { label: 'Предыдущий / следующий трек', keys: ['Ctrl', '← / →'] },
  { label: 'Перемотка ±5 секунд', keys: ['← / →'] },
  { label: 'Громкость', keys: ['↑ / ↓'] },
  { label: 'Без звука', keys: ['M'] },
  { label: 'Лайк / в «Мою музыку»', keys: ['H'] },
  { label: 'Не нравится (скрыть и пропустить)', keys: ['D'] },
  { label: 'Перемешать / повтор', keys: ['S', 'R'] },
  { label: 'Поиск по VK Музыке', keys: ['Ctrl', 'K'] },
  { label: 'Мини-плеер', keys: ['Ctrl', 'M'] },
  { label: 'Назад / вперёд по страницам', keys: ['Mouse4 / 5'] },
  { label: 'Караоке / текст / эквалайзер', keys: ['F', 'L', 'E'] },
];

export function SettingsPage({
  settings,
  visualizerMode,
  getAnalyser,
  isPlaying,
  dislikedItems,
  onRestoreDisliked,
  onClearDisliked,
  appVersion,
  updateState,
  updateInfo,
  updateProgress,
  updateError,
  onUpdateSettings,
  onUpdateCrossfade,
  onPickDownloadsDir,
  onExportBackup,
  onImportBackup,
  onCheckUpdate,
  onInstallUpdate,
}: Props) {
  const [dislikedOpen, setDislikedOpen] = useState(false);
  const statusText =
    updateState === 'idle'
      ? 'Нажмите «Проверить обновления», чтобы узнать о новых версиях.'
      : updateState === 'checking'
      ? 'Проверяем обновления на GitHub...'
      : updateState === 'up-to-date'
      ? `Установлена последняя версия (v${appVersion}).`
      : updateState === 'available' && updateInfo?.version
      ? `Доступна новая версия: Vexa v${updateInfo.version}!`
      : updateState === 'downloading'
      ? `Скачивание обновления... ${updateProgress?.percent ?? 0}%`
      : updateState === 'installing'
      ? 'Установка обновления и перезапуск Vexa...'
      : updateError || 'Не удалось проверить обновления.';

  return (
    <div className="page m3-page" key="page-settings">
      <div className="m3-page-head">
        <div>
          <h1>Настройки</h1>
          <p className="m3-page-sub">Воспроизведение, интерфейс, резервные копии и обновления</p>
        </div>
        <span className="m3-version-chip">Vexa v{appVersion}</span>
      </div>

      <div className="m3-settings-columns">
        {/* Left Column */}
        <div className="m3-col">
          <section className="m3-section">
            <M3SectionHeader>Кроссфейд и воспроизведение</M3SectionHeader>
            <M3ListGroup>
              <div className="m3-item m3-item-cf">
                <CrossfadeControl
                  embedded
                  value={settings.crossfadeSec ?? 0}
                  onChange={onUpdateCrossfade}
                />
              </div>

              <M3SwitchRow
                icon={<IconVolume size={17} />}
                title="Нормализация громкости"
                subtitle="Выравнивает тихие и слишком громкие треки в VK Миксе"
                checked={Boolean(settings.normalizeVolume)}
                onToggle={() =>
                  void onUpdateSettings({ normalizeVolume: !settings.normalizeVolume })
                }
              />

              <M3SwitchRow
                icon={<IconMusic size={17} />}
                title="Трансляция музыки в статус VK"
                subtitle="Текущий трек отображается в вашем профиле ВКонтакте"
                checked={Boolean(settings.broadcastStatus)}
                onToggle={() =>
                  void onUpdateSettings({ broadcastStatus: !settings.broadcastStatus })
                }
              />

              <M3SwitchRow
                icon={<IconSparkles size={17} />}
                title="Визуализатор спектра"
                subtitle="Логарифмический анализатор частот в панели, караоке и мини-плеере"
                checked={settings.visualizer !== false}
                onToggle={() => void onUpdateSettings({ visualizer: settings.visualizer === false })}
              />

              <div className="m3-item m3-stack-row">
                <div className="m3-row-text">
                  <span className="m3-row-title">Стиль визуализатора</span>
                  <span className="m3-row-sub">Применяется в нижней панели, караоке и мини-плеере</span>
                </div>
                <M3SegmentedButtons<VisualizerMode>
                  ariaLabel="Стиль визуализатора"
                  value={visualizerMode}
                  options={[
                    { value: 'bars', label: 'Спектр' },
                    { value: 'wave', label: 'Волна' },
                    { value: 'halo', label: 'Ореол' },
                    { value: 'mirror', label: 'Зеркало' },
                  ]}
                  onChange={(next) => void onUpdateSettings({ visualizerMode: next })}
                />
                <div className="m3-viz-preview-box">
                  <AudioVisualizer
                    getAnalyser={getAnalyser}
                    isPlaying={isPlaying}
                    enabled={true}
                    variant="preview"
                    mode={visualizerMode}
                  />
                </div>
              </div>

              <div className="m3-item m3-stack-row">
                <div className="m3-row-text">
                  <span className="m3-row-title">Размер текста в караоке</span>
                  <span className="m3-row-sub">Обычный, крупный или жирный стиль строк</span>
                </div>
                <M3SegmentedButtons<LyricsSize>
                  ariaLabel="Размер текста в караоке"
                  value={(settings.lyricsSize as LyricsSize) || 'normal'}
                  options={[
                    { value: 'normal', label: 'Обычный' },
                    { value: 'large', label: 'Крупный' },
                    { value: 'bold', label: 'Жирный' },
                  ]}
                  onChange={(next) => void onUpdateSettings({ lyricsSize: next })}
                />
              </div>

              <div className="m3-item m3-stack-row">
                <div className="m3-row-text">
                  <span className="m3-row-title">Выравнивание текста в караоке</span>
                  <span className="m3-row-sub">По левому краю или по центру экрана</span>
                </div>
                <M3SegmentedButtons<LyricsAlign>
                  ariaLabel="Выравнивание текста в караоке"
                  value={(settings.lyricsAlign as LyricsAlign) || 'left'}
                  options={[
                    { value: 'left', label: 'По левому краю' },
                    { value: 'center', label: 'По центру' },
                  ]}
                  onChange={(next) => void onUpdateSettings({ lyricsAlign: next })}
                />
              </div>

              <div className="m3-item m3-stack-row">
                <div className="m3-row-text">
                  <span className="m3-row-title">Вид полноэкранного плеера</span>
                  <span className="m3-row-sub">Классическое караоке или «Кино» с клипом и пословным текстом</span>
                </div>
                <M3SegmentedButtons<FocusLayout>
                  ariaLabel="Вид полноэкранного плеера"
                  value={(settings.focusLayout as FocusLayout) || 'classic'}
                  options={[
                    { value: 'classic', label: 'Классика' },
                    { value: 'cinema', label: 'Кино' },
                  ]}
                  onChange={(next) => void onUpdateSettings({ focusLayout: next })}
                />
              </div>

              <M3SwitchRow
                title="Пульсация свечения в такт басу"
                subtitle="Мягкое свечение слов под ритм музыки в режиме «Кино»"
                checked={settings.cinemaBeatGlow !== false}
                onToggle={() =>
                  void onUpdateSettings({ cinemaBeatGlow: settings.cinemaBeatGlow === false })
                }
              />

              <M3SwitchRow
                title="∞ Автопродолжение похожими треками"
                subtitle="Когда заканчивается плейлист или альбом, Vexa сама добавляет похожие"
                checked={settings.autoplaySimilar !== false}
                onToggle={() =>
                  void onUpdateSettings({ autoplaySimilar: settings.autoplaySimilar === false })
                }
              />
            </M3ListGroup>
          </section>

          <section className="m3-section">
            <M3SectionHeader>Подключение и хранилище</M3SectionHeader>
            <M3ListGroup>
              <div className="m3-item m3-stack-row">
                <div className="m3-row-text">
                  <span className="m3-row-title">Домен VK API</span>
                  <span className="m3-row-sub">Сервер для запросов к библиотеке и каталогу VK</span>
                </div>
                <M3SegmentedButtons<VkApiDomain>
                  ariaLabel="Домен VK API"
                  value={settings.apiDomain}
                  options={[
                    { value: 'api.vk.com', label: 'api.vk.com' },
                    { value: 'api.vk.ru', label: 'api.vk.ru' },
                  ]}
                  onChange={(next) => void onUpdateSettings({ apiDomain: next })}
                />
              </div>

              <div className="m3-item m3-action-row">
                <span className="m3-row-icon"><IconFolder size={17} /></span>
                <div className="m3-row-text">
                  <span className="m3-row-title">Папка для скачанных треков</span>
                  <span className="m3-row-sub m3-ellipsis">
                    {settings.downloadsDir || 'По умолчанию (Музыка/Vexa)'}
                  </span>
                </div>
                <M3Button variant="tonal" onClick={onPickDownloadsDir}>
                  Выбрать
                </M3Button>
              </div>

              <div className="m3-item m3-stack-row">
                <div className="m3-row-text">
                  <span className="m3-row-title">Резервная копия</span>
                  <span className="m3-row-sub">Настройки, подборки, история и статистика</span>
                </div>
                <div className="m3-btn-group">
                  <M3Button variant="tonal" onClick={onExportBackup}>
                    <IconDownload size={15} /> Экспорт (.json)
                  </M3Button>
                  <M3Button variant="outlined" onClick={onImportBackup}>
                    <IconUpload size={15} /> Импорт
                  </M3Button>
                </div>
              </div>
            </M3ListGroup>
          </section>

          <section className="m3-section">
            <M3SectionHeader>Окно и поведение</M3SectionHeader>
            <M3ListGroup>
              <M3SwitchRow
                icon={<IconWand size={17} />}
                title="Адаптивный цвет под обложку"
                subtitle="Подстраивает акцент Material You под текущий трек"
                checked={settings.dynamicAccent !== false}
                onToggle={() =>
                  void onUpdateSettings({ dynamicAccent: settings.dynamicAccent === false })
                }
              />

              <M3SwitchRow
                icon={<IconMiniPlayer size={17} />}
                title="Сворачивать в трей при закрытии"
                subtitle="Музыка продолжит играть в фоновом режиме"
                checked={settings.minimizeToTray}
                onToggle={() =>
                  void onUpdateSettings({ minimizeToTray: !settings.minimizeToTray })
                }
              />

              <M3SwitchRow
                icon={<IconMusic size={17} />}
                title="Глобальные медиа-клавиши"
                subtitle="Аппаратные клавиши Play / Next / Prev на клавиатуре и наушниках в фоне"
                checked={settings.globalMediaKeys}
                onToggle={() =>
                  void onUpdateSettings({ globalMediaKeys: !settings.globalMediaKeys })
                }
              />

              <M3SwitchRow
                icon={<IconRefresh size={17} />}
                title="Запускать вместе с Windows"
                subtitle="Добавляет Vexa в автозагрузку текущего пользователя"
                checked={Boolean(settings.autostart)}
                onToggle={() =>
                  void onUpdateSettings({ autostart: !settings.autostart })
                }
              />

              <M3SwitchRow
                icon={<IconMiniPlayer size={17} />}
                title="Запускать свёрнутым в трей"
                subtitle="Удобно при автозапуске Windows — окно откроется из трея"
                checked={Boolean(settings.startMinimized)}
                onToggle={() =>
                  void onUpdateSettings({ startMinimized: !settings.startMinimized })
                }
              />
            </M3ListGroup>
          </section>
        </div>

        {/* Right Column */}
        <div className="m3-col">
          <section className="m3-section">
            <M3SectionHeader>Обновления программы</M3SectionHeader>
            <M3ListGroup>
              <div className="m3-item m3-update-hero">
                <div className="m3-update-top">
                  <span className="m3-row-icon accent"><IconShield size={18} /></span>
                  <div className="m3-row-text">
                    <span className="m3-row-title">Vexa Desktop</span>
                    <span className="m3-row-sub">Текущая версия v{appVersion}</span>
                  </div>
                  <span className={`m3-status-pill state-${updateState}`}>
                    {updateState === 'available'
                      ? 'Есть новая'
                      : updateState === 'up-to-date'
                      ? 'Актуальна'
                      : updateState === 'checking'
                      ? 'Проверка...'
                      : updateState === 'downloading'
                      ? 'Загрузка'
                      : updateState === 'installing'
                      ? 'Установка'
                      : updateState === 'error'
                      ? 'Ошибка'
                      : 'Готово'}
                  </span>
                </div>

                <div className={`m3-update-msg status-${updateState}`}>{statusText}</div>

                {updateInfo?.available && updateInfo.notes && (
                  <div className="m3-update-notes">{updateInfo.notes}</div>
                )}

                {(updateState === 'downloading' || updateState === 'installing') &&
                  updateProgress && (
                    <div className="m3-update-progress-box">
                      <M3LinearProgress percent={updateProgress.percent} />
                      <div className="m3-update-progress-meta">
                        <span>
                          {updateProgress.total > 0
                            ? `${formatBytesMb(updateProgress.downloaded)} / ${formatBytesMb(updateProgress.total)}`
                            : formatBytesMb(updateProgress.downloaded)}
                        </span>
                        <span>{updateProgress.percent}%</span>
                      </div>
                    </div>
                  )}

                <div className="m3-btn-group">
                  <M3Button
                    variant="tonal"
                    disabled={
                      updateState === 'checking' ||
                      updateState === 'downloading' ||
                      updateState === 'installing'
                    }
                    onClick={onCheckUpdate}
                  >
                    <IconRefresh size={15} /> Проверить обновления
                  </M3Button>
                  {updateInfo?.available &&
                    updateInfo.version &&
                    updateState !== 'downloading' &&
                    updateState !== 'installing' && (
                      <M3Button variant="filled" onClick={onInstallUpdate}>
                        <IconDownload size={15} /> Обновить до v{updateInfo.version}
                      </M3Button>
                    )}
                </div>
              </div>

              <M3SwitchRow
                title="Проверять обновления при запуске"
                subtitle="Автоматический поиск новых релизов при старте Vexa"
                checked={settings.autoCheckUpdates !== false}
                onToggle={() =>
                  void onUpdateSettings({ autoCheckUpdates: settings.autoCheckUpdates === false })
                }
              />
            </M3ListGroup>
          </section>

          <section className="m3-section">
            <M3SectionHeader>Скрытые треки (Не нравится)</M3SectionHeader>
            <M3ListGroup>
              <div className="m3-item m3-action-row">
                <span className="m3-row-icon"><IconThumbDown size={17} /></span>
                <div className="m3-row-text">
                  <span className="m3-row-title">Исключено из рекомендаций: {dislikedItems.length}</span>
                  <span className="m3-row-sub">
                    {dislikedItems.length === 0
                      ? 'Скрытые треки появятся здесь (кнопка D или дизлайк)'
                      : 'Нажмите «Показать», чтобы вернуть отдельные треки'}
                  </span>
                </div>
                {dislikedItems.length > 0 && (
                  <div className="m3-btn-group">
                    <M3Button variant="tonal" onClick={() => setDislikedOpen((v) => !v)}>
                      {dislikedOpen ? 'Свернуть' : 'Показать'}
                    </M3Button>
                    <M3Button variant="danger" onClick={onClearDisliked}>
                      Очистить
                    </M3Button>
                  </div>
                )}
              </div>
              {dislikedOpen && dislikedItems.length > 0 && (
                <div className="m3-item m3-disliked-list">
                  {dislikedItems.map((it) => (
                    <div key={it.key} className="m3-disliked-row">
                      <div className="m3-disliked-meta">
                        <span className="m3-disliked-title">{it.title}</span>
                        <span className="m3-disliked-artist">{it.artist}</span>
                      </div>
                      <M3Button variant="outlined" onClick={() => onRestoreDisliked(it.key)}>
                        Вернуть
                      </M3Button>
                    </div>
                  ))}
                </div>
              )}
            </M3ListGroup>
          </section>

          <section className="m3-section">
            <M3SectionHeader>Горячие клавиши</M3SectionHeader>
            <M3ListGroup>
              {HOTKEYS.map((hk) => (
                <div className="m3-item m3-hotkey-row" key={hk.label}>
                  <span className="m3-row-title">{hk.label}</span>
                  <div className="m3-kbd-group">
                    {hk.keys.map((k) => (
                      <kbd key={k} className="m3-kbd">
                        {k}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </M3ListGroup>
          </section>
        </div>
      </div>
    </div>
  );
}
