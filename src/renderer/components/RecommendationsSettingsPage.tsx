import { useEffect, useMemo, useRef, useState } from 'react';
import type { VkArtistSummary } from '../../shared/types';
import { IconChevronRight, IconClose, IconHeart, IconHeartFilled, IconSearch } from './Icons';

const FAVORITE_ARTISTS_KEY = 'vexa_favorite_artists_v1';
const MIN_SELECTION = 5;

interface Props {
  onBack: () => void;
  onSaved: (selected: VkArtistSummary[]) => void;
  onNotify?: (msg: string, kind: 'ok' | 'info' | 'err') => void;
}

function artistKey(a: VkArtistSummary): string {
  return (a.id && a.id.trim()) || `name:${a.name.trim().toLowerCase()}`;
}

function loadSavedFavorites(): VkArtistSummary[] {
  try {
    const raw = localStorage.getItem(FAVORITE_ARTISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.name === 'string') : [];
  } catch {
    return [];
  }
}

export function RecommendationsSettingsPage({ onBack, onSaved, onNotify }: Props) {
  const [suggested, setSuggested] = useState<VkArtistSummary[]>([]);
  const [searchResults, setSearchResults] = useState<VkArtistSummary[]>([]);
  const [selected, setSelected] = useState<VkArtistSummary[]>(() => loadSavedFavorites());
  const [initialFollowedIds, setInitialFollowedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const searchReqRef = useRef(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    window.vkDesktop
      .getRecommendationArtists()
      .then((res) => {
        if (!alive) return;
        setSuggested(res.suggested ?? []);
        const fol = res.followed ?? [];
        if (fol.length > 0) {
          setInitialFollowedIds(new Set(fol.map((a) => a.id || '').filter(Boolean)));
          setSelected((prev) => {
            if (prev.length > 0) return prev;
            return fol;
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    const reqId = ++searchReqRef.current;
    setSearching(true);
    const t = window.setTimeout(() => {
      window.vkDesktop
        .searchArtists(trimmed, 20)
        .then((items) => {
          if (searchReqRef.current === reqId) {
            setSearchResults(items ?? []);
          }
        })
        .catch(() => {
          if (searchReqRef.current === reqId) {
            setSearchResults([]);
          }
        })
        .finally(() => {
          if (searchReqRef.current === reqId) {
            setSearching(false);
          }
        });
    }, 240);
    return () => window.clearTimeout(t);
  }, [query]);

  const selectedKeys = useMemo(() => new Set(selected.map(artistKey)), [selected]);

  const toggleArtist = (artist: VkArtistSummary) => {
    const k = artistKey(artist);
    setSelected((prev) => {
      const exists = prev.some((x) => artistKey(x) === k);
      if (exists) return prev.filter((x) => artistKey(x) !== k);
      return [artist, ...prev];
    });
  };

  const displayedArtists = query.trim().length >= 2 ? searchResults : suggested;
  const ready = selected.length >= MIN_SELECTION;
  const pct = Math.min(100, Math.round((selected.length / MIN_SELECTION) * 100));

  const handleSave = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      try {
        localStorage.setItem(FAVORITE_ARTISTS_KEY, JSON.stringify(selected));
      } catch {
        // ignore quota errors
      }
      const nextIds = new Set(selected.map((a) => a.id || '').filter(Boolean));
      const toFollow = Array.from(nextIds).filter((id) => !initialFollowedIds.has(id)).slice(0, 20);
      const toUnfollow = Array.from(initialFollowedIds).filter((id) => !nextIds.has(id)).slice(0, 15);
      await Promise.allSettled([
        ...toFollow.map((id) => window.vkDesktop.followArtist(id, true)),
        ...toUnfollow.map((id) => window.vkDesktop.followArtist(id, false)),
      ]);
      onNotify?.('Настройки рекомендаций сохранены', 'ok');
      onSaved(selected);
    } catch {
      onNotify?.('Не удалось сохранить часть подписок', 'err');
      onSaved(selected);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page recoms-settings-page" key="page-recoms-settings">
      <div className="recoms-settings-breadcrumbs">
        <button type="button" className="recoms-crumb-link" onClick={onBack}>
          Главная
        </button>
        <IconChevronRight size={14} />
        <span className="recoms-crumb-current">Настройки рекомендаций</span>
      </div>

      <div className="recoms-settings-layout">
        <section className="recoms-settings-main">
          <h1 className="recoms-settings-title">Кого вы слушаете?</h1>
          <p className="recoms-settings-sub">
            Выберите минимум {MIN_SELECTION} артистов, чтобы собрать свои рекомендации. Чем больше, тем лучше!
          </p>

          <div className="recoms-settings-search">
            <IconSearch size={16} />
            <input
              type="text"
              placeholder="Поиск по музыкантам"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="recoms-search-clear"
                aria-label="Очистить поиск"
                onClick={() => setQuery('')}
              >
                <IconClose size={14} />
              </button>
            )}
          </div>

          {loading || searching ? (
            <div className="recoms-artists-grid">
              {Array.from({ length: 15 }).map((_, i) => (
                <div key={i} className="recoms-artist-tile skeleton">
                  <div className="recoms-artist-circle shimmer" />
                  <div className="recoms-artist-name-skel shimmer" />
                </div>
              ))}
            </div>
          ) : displayedArtists.length === 0 ? (
            <div className="empty-state">
              {query.trim().length >= 2 ? 'Музыканты не найдены' : 'Не удалось загрузить список артистов'}
            </div>
          ) : (
            <div className="recoms-artists-grid">
              {displayedArtists.map((artist) => {
                const k = artistKey(artist);
                const isSelected = selectedKeys.has(k);
                return (
                  <button
                    key={k}
                    type="button"
                    className={`recoms-artist-tile ${isSelected ? 'selected' : ''}`}
                    onClick={() => toggleArtist(artist)}
                  >
                    <div className="recoms-artist-circle">
                      {artist.photoUrl ? (
                        <img src={artist.photoUrl} alt={artist.name} loading="lazy" />
                      ) : (
                        <span className="recoms-artist-initial">
                          {artist.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      {isSelected && (
                        <span className="recoms-artist-badge" aria-hidden="true">
                          <IconHeartFilled size={13} />
                        </span>
                      )}
                    </div>
                    <span className="recoms-artist-name">{artist.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <aside className="recoms-settings-aside">
          <div className="recoms-fav-card">
            <div className="recoms-fav-head">
              <span>Любимые артисты</span>
              <span className="recoms-fav-count">{selected.length}</span>
            </div>
            {selected.length === 0 ? (
              <div className="recoms-fav-empty">
                Нажимайте на артистов слева, чтобы добавить их в свои предпочтения.
              </div>
            ) : (
              <div className="recoms-fav-list">
                {selected.map((artist) => (
                  <div key={artistKey(artist)} className="recoms-fav-row">
                    {artist.photoUrl ? (
                      <img className="recoms-fav-avatar" src={artist.photoUrl} alt="" />
                    ) : (
                      <span className="recoms-fav-avatar fallback">
                        {artist.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="recoms-fav-name">{artist.name}</span>
                    <button
                      type="button"
                      className="recoms-fav-heart"
                      title="Убрать из любимых"
                      onClick={() => toggleArtist(artist)}
                    >
                      {selectedKeys.has(artistKey(artist)) ? (
                        <IconHeartFilled size={18} />
                      ) : (
                        <IconHeart size={18} />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="recoms-progress-pill" aria-label={`Выбрано ${selected.length} из ${MIN_SELECTION}`}>
            <div className="recoms-progress-fill" style={{ width: `${pct}%` }} />
            <span className="recoms-progress-label">
              {ready ? 'Готово! Можно продолжить' : 'Настраиваемся на вас...'}
            </span>
          </div>

          <button
            type="button"
            className={`recoms-continue-btn ${ready ? 'ready' : ''}`}
            disabled={!ready || saving}
            onClick={() => void handleSave()}
          >
            {saving ? 'Сохраняем...' : 'Продолжить'}
          </button>
        </aside>
      </div>
    </div>
  );
}
