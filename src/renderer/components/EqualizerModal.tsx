import { EQ_BANDS, EQ_PRESETS } from '../../shared/defaults';
import type { EqSettings } from '../../shared/types';
import { IconClose, IconSliders } from './Icons';

interface Props {
  open: boolean;
  eq: EqSettings;
  normalizeVolume: boolean;
  onToggleNormalizeVolume: () => void;
  onChange: (next: EqSettings) => void;
  onClose: () => void;
}

function formatBand(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : String(hz);
}

export function EqualizerModal({
  open,
  eq,
  normalizeVolume,
  onToggleNormalizeVolume,
  onChange,
  onClose,
}: Props) {
  if (!open) return null;

  const preamp = eq.preamp ?? 0;
  const bassBoost = eq.bassBoost ?? 0;
  const surround = eq.surround ?? 'off';

  const setGain = (index: number, value: number) => {
    const gains = [...eq.gains];
    gains[index] = value;
    onChange({ ...eq, enabled: true, preset: 'custom', gains });
  };

  const applyPreset = (id: string) => {
    const preset = EQ_PRESETS[id];
    if (!preset) return;
    onChange({ ...eq, enabled: true, preset: id, gains: [...preset.gains] });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card eq-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <IconSliders size={18} />
            <div>
              <div className="modal-title">10-полосный эквалайзер</div>
              <div className="row-sub">Работает в реальном времени через Web Audio API</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              className={`toggle ${eq.enabled ? 'on' : ''}`}
              title="Включить/выключить эквалайзер"
              onClick={() => onChange({ ...eq, enabled: !eq.enabled })}
            />
            <button className="icon-btn" onClick={onClose}>
              <IconClose size={16} />
            </button>
          </div>
        </div>

        <div className="eq-presets">
          {Object.entries(EQ_PRESETS).map(([id, def]) => (
            <button
              key={id}
              className={`eq-preset-chip ${eq.preset === id && eq.enabled ? 'active' : ''}`}
              onClick={() => applyPreset(id)}
            >
              {def.label}
            </button>
          ))}
        </div>

        <div className={`eq-fx-row ${!eq.enabled ? 'disabled' : ''}`}>
          <div className="eq-fx-box">
            <div className="eq-fx-head">
              <span>Preamp</span>
              <span className="eq-val">{preamp > 0 ? `+${preamp}` : preamp} dB</span>
            </div>
            <input
              type="range"
              min={-6}
              max={6}
              step={0.5}
              value={preamp}
              onChange={(e) => onChange({ ...eq, enabled: true, preamp: parseFloat(e.target.value) })}
            />
          </div>

          <div className="eq-fx-box">
            <div className="eq-fx-head">
              <span>Bass Boost</span>
              <span className="eq-val">+{bassBoost} dB</span>
            </div>
            <input
              type="range"
              min={0}
              max={10}
              step={0.5}
              value={bassBoost}
              onChange={(e) => onChange({ ...eq, enabled: true, bassBoost: parseFloat(e.target.value) })}
            />
          </div>

          <div className="eq-fx-box">
            <div className="eq-fx-head">
              <span>Объём (Surround)</span>
            </div>
            <div className="surround-pills">
              {[
                { id: 'off' as const, label: 'Выкл' },
                { id: 'studio' as const, label: 'Студия' },
                { id: 'hall' as const, label: 'Зал' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  className={`surround-pill ${surround === opt.id ? 'active' : ''}`}
                  onClick={() => onChange({ ...eq, enabled: true, surround: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className={`eq-sliders ${!eq.enabled ? 'disabled' : ''}`}>
          {EQ_BANDS.map((freq, idx) => {
            const val = eq.gains[idx] ?? 0;
            return (
              <div className="eq-band" key={freq}>
                <span className="eq-val">{val > 0 ? `+${val}` : val}</span>
                <div className="eq-slider-wrap">
                  <input
                    className="eq-slider"
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={val}
                    onChange={(e) => setGain(idx, parseFloat(e.target.value))}
                  />
                </div>
                <span className="eq-hz">{formatBand(freq)}</span>
              </div>
            );
          })}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className={`btn eq-norm-btn ${normalizeVolume ? 'active' : ''}`}
            title="Выравнивает тихие и слишком громкие треки"
            onClick={onToggleNormalizeVolume}
          >
            Нормализация громкости{normalizeVolume ? ' • Вкл' : ''}
          </button>
          <button
            className="btn"
            onClick={() => {
              onChange({ ...eq, enabled: true, preset: 'flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0, bassBoost: 0, surround: 'off' });
            }}
          >
            Сбросить всё
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn btn-primary" onClick={onClose}>
            Готово
          </button>
        </div>
      </div>
    </div>
  );
}
