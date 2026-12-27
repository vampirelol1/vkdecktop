import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { VkClientProfile } from '../../shared/types';
import { IconQr, IconRefresh, IconShield } from './Icons';

interface Props {
  onSuccess?: () => void;
}

export function LoginScreen({ onSuccess }: Props) {
  const [mode, setMode] = useState<'qr' | 'password' | 'token'>('qr');
  const [profile, setProfile] = useState<VkClientProfile>('kate');

  // QR State
  const [qrImg, setQrImg] = useState('');
  const [qrHash, setQrHash] = useState('');
  const [qrDeviceCode, setQrDeviceCode] = useState('');
  const [qrStatus, setQrStatus] = useState<'loading' | 'waiting' | 'scanned' | 'need_code' | 'expired' | 'error'>('loading');
  const [qrMessage, setQrMessage] = useState('Генерируем QR-код...');
  const [qrCodeInput, setQrCodeInput] = useState('');
  const [showQrCodeBox, setShowQrCodeBox] = useState(false);
  const [qrVerifying, setQrVerifying] = useState(false);
  const [qrCodeError, setQrCodeError] = useState<string | null>(null);

  // Password State
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [need2fa, setNeed2fa] = useState(false);
  const [phoneMask, setPhoneMask] = useState('');
  const [captchaSid, setCaptchaSid] = useState('');
  const [captchaImg, setCaptchaImg] = useState('');
  const [captchaKey, setCaptchaKey] = useState('');

  // Token State
  const [tokenInput, setTokenInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qrReqIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const startQr = useCallback(async () => {
    const reqId = ++qrReqIdRef.current;
    setQrStatus('loading');
    setQrMessage('Создаём безопасный QR-код...');
    setQrImg('');
    setQrHash('');
    setQrDeviceCode('');
    setQrCodeInput('');
    setShowQrCodeBox(false);
    setQrCodeError(null);
    const res = await window.vkDesktop.qrStart();
    if (!mountedRef.current || qrReqIdRef.current !== reqId) return;
    if (!res.ok || !res.qrDataUrl || !res.authHash) {
      setQrStatus('error');
      setQrMessage(res.error || 'Не удалось создать QR-код');
      return;
    }
    setQrImg(res.qrDataUrl);
    setQrHash(res.authHash);
    setQrDeviceCode(res.authCode || res.authId || '');
    setQrStatus('waiting');
    setQrMessage('Наведите камеру телефона или сканер в приложении VK');
  }, []);

  // Auto-generate QR when on QR tab
  useEffect(() => {
    if (mode !== 'qr') {
      qrReqIdRef.current += 1;
      return;
    }
    void startQr();
  }, [mode, startQr]);

  // Poll QR status every 2s without overlapping requests
  useEffect(() => {
    if (mode !== 'qr' || !qrHash || (qrStatus !== 'waiting' && qrStatus !== 'scanned')) return;
    let active = true;
    let timer: number | null = null;
    const pollOnce = async () => {
      if (!active) return;
      const res = await window.vkDesktop.qrPoll(qrHash);
      if (!active) return;
      if (res.status === 'waiting') {
        setQrStatus('waiting');
      } else if (res.status === 'scanned') {
        setQrStatus('scanned');
        setShowQrCodeBox(true);
        setQrMessage(res.detail || 'QR отсканирован — введите код с телефона или подтвердите вход');
      } else if (res.status === 'need_code') {
        setQrStatus('need_code');
        setShowQrCodeBox(true);
        setQrMessage(res.detail || 'Введите код подтверждения с телефона');
        return;
      } else if (res.status === 'confirmed') {
        setQrMessage('Вход выполнен!');
        onSuccess?.();
        return;
      } else if (res.status === 'expired') {
        setQrStatus('expired');
        setQrMessage('Время QR-кода истекло. Нажмите «Обновить QR».');
        return;
      } else if (res.status === 'error') {
        setQrStatus('error');
        setQrMessage(res.error || 'Ошибка входа по QR');
        return;
      }
      if (active) {
        timer = window.setTimeout(() => void pollOnce(), 2000);
      }
    };
    timer = window.setTimeout(() => void pollOnce(), 2000);
    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [mode, qrHash, qrStatus, onSuccess]);

  const submitQrCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!qrHash || !qrCodeInput.trim()) return;
    setQrVerifying(true);
    setQrCodeError(null);
    const res = await window.vkDesktop.qrVerifyCode(qrHash, qrCodeInput.trim());
    setQrVerifying(false);
    if (res.status === 'confirmed') {
      onSuccess?.();
    } else if (res.status === 'scanned' || res.status === 'waiting') {
      setQrStatus('scanned');
      setQrMessage(res.detail || 'Код принят! Завершаем вход...');
      setQrCodeError(null);
    } else if (res.status === 'expired') {
      setQrStatus('expired');
      setQrMessage(res.error || 'QR-код истёк — обновите его');
    } else if (res.status === 'error') {
      setQrStatus('error');
      setQrMessage(res.error || 'Ошибка входа по QR');
      setQrCodeError(res.error || null);
    } else {
      setQrCodeError(res.error || 'Неверный код');
    }
  };

  const submitPassword = async (e?: FormEvent, forceSms = false) => {
    e?.preventDefault();
    if (!username.trim() || !password) {
      setError('Введите телефон/почту и пароль');
      return;
    }
    setLoading(true);
    setError(null);
    const res = await window.vkDesktop.loginWithPassword({
      username: username.trim(),
      password,
      profile,
      code: need2fa ? code.trim() : undefined,
      captchaSid: captchaSid || undefined,
      captchaKey: captchaSid ? captchaKey.trim() : undefined,
      forceSms,
    });
    setLoading(false);

    if (res.ok) {
      onSuccess?.();
      return;
    }
    if (res.need2fa) {
      setNeed2fa(true);
      setPhoneMask(res.phoneMask || '');
      setCaptchaSid('');
      setCaptchaImg('');
      setError(res.error || 'Введите код 2FA');
      return;
    }
    if (res.needCaptcha && res.captchaImg && res.captchaSid) {
      setCaptchaSid(res.captchaSid);
      setCaptchaImg(res.captchaImg);
      setCaptchaKey('');
      setError(res.error || 'Введите код с картинки');
      return;
    }
    setError(res.error || 'Не удалось войти');
  };

  const submitToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) {
      setError('Вставьте токен или ссылку после авторизации');
      return;
    }
    setLoading(true);
    setError(null);
    const res = await window.vkDesktop.loginWithToken(tokenInput.trim(), profile);
    setLoading(false);
    if (res.ok) onSuccess?.();
    else setError(res.error || 'Неверный токен');
  };

  return (
    <div className="login-screen">
      <div className="login-glow" />
      <div className="login-card">
        <div className="login-hero">
          <div className="login-logo">V</div>
          <div>
            <h1>Vexa</h1>
            <p className="login-desc">Чистый ПК-плеер VK Музыки · FckCensor VK 0.5.6 внутри</p>
          </div>
        </div>

        <div className="login-tabs login-tabs-3">
          <button
            className={`login-tab ${mode === 'qr' ? 'active' : ''}`}
            onClick={() => { setMode('qr'); setError(null); }}
          >
            <IconQr size={14} /> QR-код
          </button>
          <button
            className={`login-tab ${mode === 'password' ? 'active' : ''}`}
            onClick={() => { setMode('password'); setError(null); }}
          >
            Пароль
          </button>
          <button
            className={`login-tab ${mode === 'token' ? 'active' : ''}`}
            onClick={() => { setMode('token'); setError(null); }}
          >
            Токен
          </button>
        </div>

        {mode === 'qr' ? (
          <div className="qr-panel">
            <div className={`qr-frame ${qrStatus === 'scanned' || qrStatus === 'need_code' ? 'scanned' : ''}`}>
              {qrImg ? (
                <img src={qrImg} alt="VK QR" className="qr-img" />
              ) : (
                <div className="qr-placeholder">
                  {qrStatus === 'loading' ? <div className="spinner" /> : <IconQr size={44} />}
                </div>
              )}
              {qrStatus === 'scanned' && <div className="qr-overlay">QR отсканирован</div>}
            </div>

            {qrDeviceCode && (
              <div className="qr-device-code">
                Код устройства: <span>{qrDeviceCode}</span>
              </div>
            )}

            <div className={`badge ${qrStatus === 'scanned' || qrStatus === 'need_code' ? 'badge-ok' : qrStatus === 'expired' || qrStatus === 'error' ? 'badge-err' : 'badge-info'}`}>
              {qrMessage}
            </div>

            {showQrCodeBox ? (
              <form className="qr-code-form" onSubmit={(e) => void submitQrCode(e)}>
                <input
                  className="input qr-code-input"
                  placeholder="Код с телефона (6 цифр)"
                  value={qrCodeInput}
                  onChange={(e) => {
                    setQrCodeInput(e.target.value);
                    if (qrCodeError) setQrCodeError(null);
                  }}
                  autoFocus
                />
                {qrCodeError && <div className="alert-err">{qrCodeError}</div>}
                <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} type="submit" disabled={qrVerifying}>
                    {qrVerifying ? 'Проверяем...' : 'Подтвердить код'}
                  </button>
                  <button className="btn" type="button" onClick={() => setMode('token')}>
                    Токен
                  </button>
                </div>
              </form>
            ) : qrStatus === 'waiting' ? (
              <button className="link-btn" onClick={() => setShowQrCodeBox(true)}>
                На телефоне появился код? Ввести код
              </button>
            ) : null}

            <button className="btn" onClick={() => void startQr()} disabled={qrStatus === 'loading'}>
              <IconRefresh size={14} /> Обновить QR-код
            </button>
          </div>
        ) : mode === 'password' ? (
          <form className="login-form" onSubmit={(e) => void submitPassword(e)}>
            <div className="field">
              <label>Профиль API</label>
              <select className="select" value={profile} onChange={(e) => setProfile(e.target.value as VkClientProfile)}>
                <option value="kate">Kate Mobile (рекомендуется)</option>
                <option value="vk_android">VK Android Official</option>
              </select>
            </div>
            <input
              className="input"
              placeholder="Телефон или email"
              autoComplete="username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (need2fa || captchaSid) {
                  setNeed2fa(false);
                  setCode('');
                  setPhoneMask('');
                  setCaptchaSid('');
                  setCaptchaImg('');
                  setCaptchaKey('');
                }
              }}
            />
            <input
              className="input"
              type="password"
              placeholder="Пароль"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (need2fa || captchaSid) {
                  setNeed2fa(false);
                  setCode('');
                  setPhoneMask('');
                  setCaptchaSid('');
                  setCaptchaImg('');
                  setCaptchaKey('');
                }
              }}
            />

            {need2fa && (
              <div className="field">
                <label>Код 2FA {phoneMask ? `(${phoneMask})` : ''}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="input" placeholder="Код из SMS/приложения" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
                  <button type="button" className="btn" onClick={() => void submitPassword(undefined, true)}>SMS</button>
                </div>
              </div>
            )}

            {captchaImg && (
              <div className="field">
                <img className="captcha-img" src={captchaImg} alt="captcha" />
                <input className="input" placeholder="Символы с картинки" value={captchaKey} onChange={(e) => setCaptchaKey(e.target.value)} />
              </div>
            )}

            {error && <div className="alert-err">{error}</div>}
            <button className="btn btn-primary login-btn" type="submit" disabled={loading}>
              {loading ? 'Входим...' : need2fa ? 'Подтвердить код' : 'Войти'}
            </button>
          </form>
        ) : (
          <form className="login-form" onSubmit={(e) => void submitToken(e)}>
            <div className="token-steps">
              <div>1. Откройте OAuth в <b>своём обычном браузере</b>.</div>
              <div>2. Нажмите «Разрешить» и скопируйте ссылку из адресной строки (<span className="code-inline">access_token=...</span>).</div>
              <div>3. Вставьте её ниже и нажмите «Войти».</div>
            </div>
            <button type="button" className="btn" style={{ width: '100%' }} onClick={() => void window.vkDesktop.openOAuthInBrowser(profile)}>
              Открыть OAuth в браузере ↗
            </button>
            <input
              className="input"
              placeholder="Вставьте ссылку или access_token..."
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
            />
            {error && <div className="alert-err">{error}</div>}
            <button className="btn btn-primary login-btn" type="submit" disabled={loading}>
              {loading ? 'Проверяем...' : 'Войти по токену'}
            </button>
          </form>
        )}

        <div className="login-foot">
          <IconShield size={13} /> Без сайта VK · прямое подключение к API
        </div>
      </div>
    </div>
  );
}
