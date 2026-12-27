import { useEffect, useMemo, useRef, useState } from 'react';
import { EQ_PRESETS } from '../../shared/defaults';
import type { AppPage, SleepTimerMode, ThemeInfo, VkTrack } from '../../shared/types';
import { IconCommand, IconMusic, IconPalette, IconPlay, IconSliders } from './Icons';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: 'cmd' | 'track' | 'theme' | 'eq';
  run: () => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  themes: ThemeInfo[];
  tracks: VkTrack[];
  onNavigate: (page: AppPage) => void;
  onPlayTrack: (track: VkTrack) => void;
  onSelectTheme: (themeId: string) => void;
  onApplyEqPreset: (presetId: string) => void;
  onToggleFocus: () => void;
  onToggleMini: () => void;
  onOpenEq: () => void;
  onRefreshFck: () => void;
  onSetSleep: (mode: SleepTimerMode) => void;
}

export function CommandPalette({
  open,
  onClose,
  themes,
  tracks,
  onNavigate,
  onPlayTrack,
  onSelectTheme,
  onApplyEqPreset,
  onToggleFocus,
  onToggleMini,
  onOpenEq,
  onRefreshFck,
  onSetSleep,
}: Props) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIdx(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const allItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      { id: 'cmd-focus', group: 'Действия', label: 'Полноэкранный караоке-плеер', hint: 'F', icon: 'cmd', run: onToggleFocus },
      { id: 'cmd-mini', group: 'Действия', label: 'Переключить мини-плеер', hint: 'Ctrl+M', icon: 'cmd', run: onToggleMini },
      { id: 'cmd-eq', group: 'Действия', label: 'Открыть эквалайзер и Audio FX', hint: 'E', icon: 'eq', run: onOpenEq },
      { id: 'cmd-fck', group: 'Действия', label: 'Обновить базу FckCensor', icon: 'cmd', run: onRefreshFck },
      { id: 'cmd-sleep-30', group: 'Таймер сна', label: 'Таймер сна: 30 минут', icon: 'cmd', run: () => onSetSleep('30') },
      { id: 'cmd-sleep-track', group: 'Таймер сна', label: 'Таймер сна: В конце трека', icon: 'cmd', run: () => onSetSleep('track') },
      { id: 'cmd-sleep-off', group: 'Таймер сна', label: 'Выключить таймер сна', icon: 'cmd', run: () => onSetSleep('off') },

      { id: 'nav-my', group: 'Разделы', label: 'Моя музыка', icon: 'cmd', run: () => onNavigate('my') },
      { id: 'nav-playlists', group: 'Разделы', label: 'Плейлисты', icon: 'cmd', run: () => onNavigate('playlists') },
      { id: 'nav-search', group: 'Разделы', label: 'Поиск', icon: 'cmd', run: () => onNavigate('search') },
      { id: 'nav-recoms', group: 'Разделы', label: 'Рекомендации', icon: 'cmd', run: () => onNavigate('recoms') },
      { id: 'nav-popular', group: 'Разделы', label: 'Чарты', icon: 'cmd', run: () => onNavigate('popular') },
      { id: 'nav-history', group: 'Разделы', label: 'История прослушиваний', icon: 'cmd', run: () => onNavigate('history') },
      { id: 'nav-stats', group: 'Разделы', label: 'Статистика (Wrapped)', icon: 'cmd', run: () => onNavigate('stats') },
      { id: 'nav-downloads', group: 'Разделы', label: 'Скачанные (Офлайн)', icon: 'cmd', run: () => onNavigate('downloads') },
      { id: 'nav-fck', group: 'Разделы', label: 'FckCensor VK', icon: 'cmd', run: () => onNavigate('fckcensor') },
      { id: 'nav-themes', group: 'Разделы', label: 'Дизайн и темы', icon: 'theme', run: () => onNavigate('themes') },
      { id: 'nav-settings', group: 'Разделы', label: 'Настройки', icon: 'cmd', run: () => onNavigate('settings') },
    ];

    for (const t of themes) {
      items.push({
        id: `theme-${t.id}`,
        group: 'Темы',
        label: `Тема: ${t.name}`,
        icon: 'theme',
        run: () => onSelectTheme(t.id),
      });
    }

    for (const [id, preset] of Object.entries(EQ_PRESETS)) {
      items.push({
        id: `eq-${id}`,
        group: 'Эквалайзер',
        label: `Пресет EQ: ${preset.label}`,
        icon: 'eq',
        run: () => onApplyEqPreset(id),
      });
    }

    const seen = new Set<string>();
    for (const track of tracks) {
      if (seen.has(track.key)) continue;
      seen.add(track.key);
      items.push({
        id: `tr-${track.key}`,
        group: 'Треки',
        label: `${track.artist} — ${track.title}`,
        hint: track.isReplaced ? '⇄' : undefined,
        icon: 'track',
        run: () => onPlayTrack(track),
      });
    }

    return items;
  }, [themes, tracks, onToggleFocus, onToggleMini, onOpenEq, onRefreshFck, onSetSleep, onNavigate, onSelectTheme, onApplyEqPreset, onPlayTrack]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 18);
    return allItems
      .filter((item) => item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q))
      .slice(0, 24);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const el = document.querySelector('.cmd-item.active');
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIdx, filtered.length]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      filtered[activeIdx].run();
      onClose();
    }
  };

  return (
    <div className="cmd-backdrop" onClick={onClose}>
      <div className="cmd-card" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="cmd-input-row">
          <IconCommand size={16} />
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="Команда, раздел, тема или трек..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>Esc</kbd>
        </div>

        <div className="cmd-list">
          {filtered.length === 0 ? (
            <div className="empty-state" style={{ padding: '28px 16px' }}>Ничего не найдено</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                className={`cmd-item ${idx === activeIdx ? 'active' : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
              >
                <span className="cmd-icon">
                  {item.icon === 'track' ? (
                    <IconPlay size={13} />
                  ) : item.icon === 'theme' ? (
                    <IconPalette size={13} />
                  ) : item.icon === 'eq' ? (
                    <IconSliders size={13} />
                  ) : (
                    <IconMusic size={13} />
                  )}
                </span>
                <span className="cmd-label">{item.label}</span>
                <span className="cmd-group">{item.hint || item.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
