import { useEffect, useState, type ReactNode } from 'react';
import type {
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  FocusLayout,
  LyricsAlign,
  LyricsSize,
  SettingsPatch,
  VisualizerMode,
} from '../../shared/types';
import { AudioVisualizer } from './AudioVisualizer';
import { CrossfadeControl } from './CrossfadeControl';
import {
  IconChevronLeft,
  IconChevronRight,
  IconDiscord,
  IconDownload,
  IconFolder,
  IconMiniPlayer,
  IconMusic,
  IconPalette,
  IconRefresh,
  IconSettings,
  IconShield,
  IconSparkles,
  IconThumbDown,
  IconUpload,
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

export type SettingsCategory =
  | 'root'
  | 'general'
  | 'appearance'
  | 'now-playing'
  | 'playback'
  | 'storage'
  | 'fckcensor'
  | 'discord'
  | 'updates';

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
  initialCategory?: SettingsCategory;
  onCategoryChange?: (cat: SettingsCategory) => void;
  appearanceSlot?: ReactNode;
  fckCensorSlot?: ReactNode;
  discordSlot?: ReactNode;
  fckBadge?: string;
  discordBadge?: string;
}

const CATEGORY_TITLES: Record<Exclude<SettingsCategory, 'root'>, { title: string; sub: string }> = {
  general: {
    title: 'Общие',
    sub: 'Автозапуск, трей и медиа-клавиши',
  },
  appearance: {
    title: 'Внешний вид',
    sub: 'Темы, акцентный цвет, стиль плеера и гирлянда',
  },
  'now-playing': {
    title: '«Сейчас играет»',
    sub: 'Полноэкранный режим, визуализатор и стиль текста',
  },
  playback: {
    title: 'Воспроизведение и звук',
    sub: 'Кроссфейд, автопродолжение, статус VK и скрытые треки',
  },
  storage: {
    title: 'Библиотека и хранилище',
    sub: 'Папка загрузок и резервные копии',
  },
  fckcensor: {
    title: 'FckCensor',
    sub: 'Обход цензуры, база подмен и ручные замены',
  },
  discord: {
    title: 'Discord RPC',
    sub: 'Трансляция текущего трека в профиль Discord',
  },
  updates: {
    title: 'Обновления приложения',
    sub: 'Проверка и установка новых версий Vexa',
  },
};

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
  initialCategory = 'root',
  onCategoryChange,
  appearanceSlot,
  fckCensorSlot,
  discordSlot,
  fckBadge,
  discordBadge,
}: Props) {
  const [category, setCategory] = useState<SettingsCategory>(initialCategory);
  const [dislikedOpen, setDislikedOpen] = useState(false);

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  const goCategory = (next: SettingsCategory) => {
    setCategory(next);
    onCategoryChange?.(next);
  };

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

  const directoryItems: Array<{
    id: Exclude<SettingsCategory, 'root'>;
    icon: ReactNode;
    title: string;
    subtitle: string;
    badge?: string;
  }> = [
    {
      id: 'general',
      icon: <IconSettings size={18} />,
      title: 'Общие',
      subtitle: 'Автозапуск, трей и медиа-клавиши',
    },
    {
      id: 'appearance',
      icon: <IconPalette size={18} />,
      title: 'Внешний вид',
      subtitle: 'Тема, акцент, панель плеера, гирлянда и интерфейс',
    },
    {
      id: 'now-playing',
      icon: <IconSparkles size={18} />,
      title: '«Сейчас играет»',
      subtitle: 'Режим полноэкранного плеера, визуализатор и караоке',
    },
    {
      id: 'playback',
      icon: <IconMusic size={18} />,
      title: 'Воспроизведение и звук',
      subtitle: 'Кроссфейд, автопродолжение, статус VK и скрытые треки',
    },
    {
      id: 'storage',
      icon: <IconDownload size={18} />,
      title: 'Библиотека и хранилище',
      subtitle: 'Папка загрузок и резервные копии',
    },
    {
      id: 'fckcensor',
      icon: <IconShield size={18} />,
      title: 'FckCensor',
      subtitle: 'Обход цензуры, база замен и ручные подмены треков',
      badge: fckBadge,
    },
    {
      id: 'discord',
      icon: <IconDiscord size={18} />,
      title: 'Discord RPC',
      subtitle: 'Отображение играющего трека в профиле Discord',
      badge: discordBadge,
    },
    {
      id: 'updates',
      icon: <IconRefresh size={18} />,
      title: 'Обновления приложения',
      subtitle: `Vexa v${appVersion} — проверка и установка обновлений`,
      badge: updateState === 'available' ? 'Есть новая' : undefined,
    },
  ];

  if (category === 'root') {
    return (
      <div className="page m3-page settings-hub-page" key="page-settings-hub">
        <div className="m3-page-head">
          <div>
            <h1>Настройки</h1>
            <p className="m3-page-sub">Категории параметров Vexa</p>
          </div>
          <span className="m3-version-chip">Vexa v{appVersion}</span>
        </div>

        <M3ListGroup>
          {directoryItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className="m3-item settings-dir-row"
              data-settings-cat={item.id}
              onClick={() => goCategory(item.id)}
            >
              <span className="settings-dir-icon">{item.icon}</span>
              <span className="settings-dir-text">
                <span className="settings-dir-title">{item.title}</span>
                <span className="settings-dir-sub">{item.subtitle}</span>
              </span>
              {item.badge && <span className="settings-dir-badge">{item.badge}</span>}
              <span className="settings-dir-chevron" aria-hidden="true">
                <IconChevronRight size={16} />
              </span>
            </button>
          ))}
        </M3ListGroup>
      </div>
    );
  }

  const meta = CATEGORY_TITLES[category];

  return (
    <div className="page m3-page settings-hub-page" key={`page-settings-${category}`}>
      <div className="settings-cat-head">
        <button
          type="button"
          className="settings-back-btn"
          onClick={() => goCategory('root')}
        >
          <IconChevronLeft size={16} />
          <span>Настройки</span>
        </button>
        <div>
          <h1>{meta.title}</h1>
          <p className="m3-page-sub">{meta.sub}</p>
        </div>
      </div>

      {category === 'general' && (
        <div className="m3-col">
          <section className="m3-section">
            <M3SectionHeader>Окно и запуск</M3SectionHeader>
            <M3ListGroup>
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
                subtitle="Аппаратные клавиши Play / Next / Prev на клавиатуре и наушниках"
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
      )}

      {category === 'appearance' && appearanceSlot}

      {category === 'now-playing' && (
        <div className="m3-col">
          <section className="m3-section">
            <M3SectionHeader>Полноэкранный плеер</M3SectionHeader>
            <M3ListGroup>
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
            </M3ListGroup>
          </section>

          <section className="m3-section">
            <M3SectionHeader>Визуализатор</M3SectionHeader>
            <M3ListGroup>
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
                  <span className="m3-row-sub">Демо-анимация предпросмотра для всех четырёх режимов</span>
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
            </M3ListGroup>
          </section>
        </div>
      )}

      {category === 'playback' && (
        <div className="m3-col">
          <section className="m3-section">
            <M3SectionHeader>Кроссфейд и очередь</M3SectionHeader>
            <M3ListGroup>
              <div className="m3-item m3-item-cf">
                <CrossfadeControl
                  embedded
                  value={settings.crossfadeSec ?? 0}
                  onChange={onUpdateCrossfade}
                />
              </div>

              <M3SwitchRow
                title="∞ Автопродолжение похожими треками"
                subtitle="Заранее подгружает похожие треки перед концом плейлиста или альбома"
                checked={settings.autoplaySimilar !== false}
                onToggle={() =>
                  void onUpdateSettings({ autoplaySimilar: settings.autoplaySimilar === false })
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
                      ? 'Скрытые треки появятся здесь'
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
        </div>
      )}

      {category === 'storage' && (
        <div className="m3-col">
          <section className="m3-section">
            <M3SectionHeader>Хранилище и резервные копии</M3SectionHeader>
            <M3ListGroup>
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
        </div>
      )}

      {category === 'fckcensor' && fckCensorSlot}

      {category === 'discord' && discordSlot}

      {category === 'updates' && (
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
        </div>
      )}
    </div>
  );
}
