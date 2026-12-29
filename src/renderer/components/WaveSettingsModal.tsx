import { useEffect, useState } from 'react';
import type { VkMixCategory } from '../../shared/types';
import { IconClose, IconRefresh, IconWave } from './Icons';

interface Props {
  open: boolean;
  title?: string;
  categories: VkMixCategory[];
  selected: Record<string, string[]>;
  onApply: (next: Record<string, string[]>) => void;
  onClose: () => void;
}

const DEFAULT_CATEGORIES: VkMixCategory[] = [
  {
    id: 'vibes',
    title: 'Настроение',
    type: 'pictured_button_horizontal_group',
    options: [
      { id: 'happy', title: 'Радостно', selected: false },
      { id: 'sad', title: 'Грустно', selected: false },
      { id: 'active', title: 'Активно', selected: false },
      { id: 'calm', title: 'Спокойно', selected: false },
      { id: 'love', title: 'Любовь', selected: false },
    ],
  },
  {
    id: 'recognitions',
    title: 'Узнаваемость',
    type: 'button_horizontal_group',
    options: [
      { id: 'known', title: 'Знакомое', selected: false },
      { id: 'unknown', title: 'Незнакомое', selected: false },
      { id: 'fresh', title: 'Новинки', selected: false },
    ],
  },
  {
    id: 'langs',
    title: 'Язык',
    type: 'button_horizontal_group',
    options: [
      { id: 'ru', title: 'Русский', selected: false },
      { id: 'international', title: 'Иностранный', selected: false },
      { id: 'instrumental', title: 'Без слов', selected: false },
    ],
  },
];

const VIBE_VISUALS: Record<string, { icon: string; gradient: string }> = {
  happy: { icon: '☀', gradient: 'linear-gradient(135deg, #ff9f1c, #ffbf69)' },
  sad: { icon: '💧', gradient: 'linear-gradient(135deg, #3b82f6, #1d4ed8)' },
  active: { icon: '⚡', gradient: 'linear-gradient(135deg, #f97316, #ef4444)' },
  calm: { icon: '✦', gradient: 'linear-gradient(135deg, #8b5cf6, #6366f1)' },
  love: { icon: '♥', gradient: 'linear-gradient(135deg, #ec4899, #f43f5e)' },
  holiday: { icon: '❄', gradient: 'linear-gradient(135deg, #ff4b6e, #3f8ae0)' },
  party: { icon: '♪', gradient: 'linear-gradient(135deg, #d946ef, #ec4899)' },
};

export function describeMixSettings(
  selected: Record<string, string[]>,
  categories: VkMixCategory[]
): string[] {
  const cats = categories.length > 0 ? categories : DEFAULT_CATEGORIES;
  const labels: string[] = [];
  for (const cat of cats) {
    const chosen = selected[cat.id] ?? [];
    for (const id of chosen) {
      const opt = cat.options.find((o) => o.id === id);
      labels.push(opt?.title || id);
    }
  }
  return labels;
}

export function hasSelectedMixSettings(selected: Record<string, string[]>): boolean {
  return Object.values(selected).some((arr) => Array.isArray(arr) && arr.length > 0);
}

export function WaveSettingsModal({
  open,
  title,
  categories,
  selected,
  onApply,
  onClose,
}: Props) {
  const [draft, setDraft] = useState<Record<string, string[]>>(selected);
  const activeCategories = categories.length > 0 ? categories : DEFAULT_CATEGORIES;

  useEffect(() => {
    if (open) {
      const copy: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(selected)) {
        if (Array.isArray(v) && v.length > 0) copy[k] = [...v];
      }
      setDraft(copy);
    }
  }, [open, selected]);

  if (!open) return null;

  const toggleOption = (catId: string, optId: string) => {
    setDraft((prev) => {
      const cur = prev[catId] ?? [];
      const nextVals = cur.includes(optId) ? [] : [optId];
      const next = { ...prev };
      if (nextVals.length > 0) next[catId] = nextVals;
      else delete next[catId];
      return next;
    });
  };

  const hasAny = hasSelectedMixSettings(draft);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wave-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="wave-modal-icon">
              <IconWave size={18} />
            </span>
            <div>
              <div className="modal-title">{title || 'Настроить VK Микс'}</div>
              <div className="row-sub">Прямые настройки потока VK Музыки</div>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} title="Закрыть">
            <IconClose size={16} />
          </button>
        </div>

        {activeCategories.map((cat) => {
          const isPictured = cat.type === 'pictured_button_horizontal_group' || cat.id === 'vibes';
          const chosen = draft[cat.id] ?? [];
          return (
            <div className="wave-section" key={cat.id}>
              <div className="wave-section-label">{cat.title}</div>
              {isPictured ? (
                <div
                  className="wave-mood-tiles"
                  style={{
                    gridTemplateColumns: `repeat(${Math.min(7, Math.max(3, cat.options.length))}, minmax(0, 1fr))`,
                  }}
                >
                  {cat.options.map((opt) => {
                    const active = chosen.includes(opt.id);
                    const vis = VIBE_VISUALS[opt.id] ?? {
                      icon: '♪',
                      gradient: 'linear-gradient(135deg, #3f8ae0, #6366f1)',
                    };
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`wave-mood-tile ${active ? 'active' : ''}`}
                        onClick={() => toggleOption(cat.id, opt.id)}
                      >
                        <span className="wave-mood-emoji" style={{ background: vis.gradient }}>
                          {vis.icon}
                        </span>
                        <span className="wave-mood-name">{opt.title}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  className={cat.options.length <= 4 ? 'wave-seg-row' : 'wave-genre-chips'}
                  style={
                    cat.options.length <= 4
                      ? { gridTemplateColumns: `repeat(${Math.max(1, cat.options.length)}, minmax(0, 1fr))` }
                      : undefined
                  }
                >
                  {cat.options.map((opt) => {
                    const active = chosen.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={
                          cat.options.length <= 4
                            ? `wave-seg-btn ${active ? 'active' : ''}`
                            : `wave-chip ${active ? 'active' : ''}`
                        }
                        onClick={() => toggleOption(cat.id, opt.id)}
                      >
                        {opt.title}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        <div className="wave-modal-footer">
          <button
            type="button"
            className="btn"
            disabled={!hasAny}
            onClick={() => setDraft({})}
          >
            <IconRefresh size={14} /> Сбросить
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              Отменить
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
            >
              Применить и слушать
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
