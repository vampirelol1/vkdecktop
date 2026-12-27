import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import QRCode from 'qrcode';
import type {
  AuthState,
  FckCensorSettings,
  LoginRequest,
  LoginResult,
  QrPollResult,
  QrSession,
  ResolvedAudio,
  VkAlbumRef,
  VkApiDomain,
  VkArtistProfile,
  VkArtistRef,
  VkClientProfile,
  VkLyricsResult,
  VkPlaylist,
  VkSectionResult,
  VkTrack,
  VkUser,
} from '../shared/types';
import type { FckCensorMatcher } from './fckcensor-matcher';

const QR_USER_AGENT =
  'VKAndroidApp/8.48-19344 (Android 13; SDK 33; arm64-v8a; Pixel 7; ru; 2400x1080)';

const CLIENT_PROFILES: Record<
  VkClientProfile,
  { clientId: string; clientSecret: string; userAgent: string; label: string }
> = {
  kate: {
    clientId: '2685278',
    clientSecret: 'hHbZxrka2uZ6jB1inYsH',
    userAgent:
      'KateMobileAndroid/56 lite-460 (Android 4.4.2; SDK 19; x86; unknown Android SDK built for x86; en)',
    label: 'Kate Mobile',
  },
  vk_android: {
    clientId: '2274003',
    clientSecret: 'hHbZxrka2uZ6jB1inYsH',
    userAgent:
      'VKAndroidApp/5.52-4543 (Android 5.1.1; SDK 22; x86; unknown Android SDK built for x86; en; 320x240)',
    label: 'VK Android',
  },
};

const API_VERSION = '5.131';

interface SavedAuth {
  accessToken: string;
  userId: number;
  profile: VkClientProfile;
  user: VkUser;
}

interface VkApiClientOptions {
  apiDomain: VkApiDomain;
  matcher: FckCensorMatcher;
  getFckSettings: () => FckCensorSettings;
  resolveMediaUrl: (u: string) => string;
  onAuthChange: (auth: AuthState) => void;
}

function pickLargestPhoto(obj: Record<string, unknown> | undefined): string {
  if (!obj) return '';
  for (const key of ['photo_1200', 'photo_600', 'photo_300', 'photo_270', 'photo_200', 'photo_135', 'photo_100', 'photo_68']) {
    const val = obj[key];
    if (typeof val === 'string' && /^https?:\/\//i.test(val)) return val;
  }
  return '';
}

export function extractTokenFromInput(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/access_token=([^&\s#]+)/i);
  if (match && match[1]) return decodeURIComponent(match[1]);
  return trimmed.replace(/^["'\s]+|["'\s]+$/g, '');
}

export class VkApiClient {
  private readonly authPath: string;
  private readonly options: VkApiClientOptions;
  private apiDomain: VkApiDomain;
  private saved: SavedAuth | null = null;
  private qrSessions = new Map<string, { anonToken: string; deviceId: string; authCode: string; authId: string }>();
  private authState: AuthState = {
    authenticated: false,
    loading: false,
    user: null,
    profile: 'kate',
  };

  constructor(options: VkApiClientOptions) {
    this.options = options;
    this.apiDomain = options.apiDomain;
    this.authPath = path.join(app.getPath('userData'), 'vk-auth.json');
    this.loadAuth();
  }

  private loadAuth(): void {
    try {
      if (!fs.existsSync(this.authPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.authPath, 'utf-8')) as SavedAuth;
      if (parsed?.accessToken && parsed.userId > 0) {
        this.saved = parsed;
        this.authState = {
          authenticated: true,
          loading: false,
          user: parsed.user,
          profile: parsed.profile || 'kate',
        };
      }
    } catch {
      this.saved = null;
    }
  }

  private saveAuth(auth: SavedAuth): void {
    this.saved = auth;
    this.authState = {
      authenticated: true,
      loading: false,
      user: auth.user,
      profile: auth.profile,
    };
    try {
      fs.mkdirSync(path.dirname(this.authPath), { recursive: true });
      fs.writeFileSync(this.authPath, JSON.stringify(auth, null, 2), 'utf-8');
    } catch (err) {
      console.error('[VkApi] Failed to persist auth:', err);
    }
    this.options.onAuthChange(this.authState);
  }

  setApiDomain(domain: VkApiDomain): void {
    this.apiDomain = domain;
  }

  getAuthState(): AuthState {
    return this.authState;
  }

  async logout(): Promise<AuthState> {
    this.saved = null;
    try {
      if (fs.existsSync(this.authPath)) fs.unlinkSync(this.authPath);
    } catch {
      // Ignore
    }
    this.authState = {
      authenticated: false,
      loading: false,
      user: null,
      profile: this.authState.profile,
    };
    this.options.onAuthChange(this.authState);
    return this.authState;
  }

  async qrStart(): Promise<QrSession> {
    const p = CLIENT_PROFILES.vk_android;
    const oauthHost = this.apiDomain === 'api.vk.ru' ? 'oauth.vk.ru' : 'oauth.vk.com';
    const deviceId = `vkx_${crypto.randomBytes(8).toString('hex')}`;

    try {
      // 1. Obtain anonymous token for VK Android client
      const anonRes = await fetch(`https://${oauthHost}/get_anonym_token`, {
        method: 'POST',
        headers: {
          'User-Agent': QR_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: p.clientId,
          client_secret: p.clientSecret,
          device_id: deviceId,
          v: '5.199',
        }).toString(),
      });
      const anonJson = (await anonRes.json()) as { token?: string; error_description?: string };
      if (!anonJson.token) {
        return { ok: false, error: anonJson.error_description || 'Не удалось получить сессию QR' };
      }

      // 2. Request QR auth code
      const qrRes = await fetch(`https://${this.apiDomain}/method/auth.getAuthCode`, {
        method: 'POST',
        headers: {
          'User-Agent': QR_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: p.clientId,
          device_name: 'VK X Desktop',
          auth_code_flow: '0',
          access_token: anonJson.token,
          v: '5.199',
        }).toString(),
      });
      const qrJson = (await qrRes.json()) as {
        response?: { auth_hash?: string; auth_code?: string; auth_id?: string; auth_url?: string; expires_in?: number };
        error?: { error_msg?: string };
      };
      if (!qrJson.response?.auth_hash || !qrJson.response?.auth_url) {
        return { ok: false, error: qrJson.error?.error_msg || 'Не удалось создать QR-код' };
      }

      const {
        auth_hash: authHash,
        auth_code: authCode = '',
        auth_id: authId = '',
        auth_url: authUrl,
        expires_in: expiresIn,
      } = qrJson.response;
      this.qrSessions.set(authHash, { anonToken: anonJson.token, deviceId, authCode, authId });

      const qrDataUrl = await QRCode.toDataURL(authUrl, {
        width: 240,
        margin: 2,
        color: { dark: '#0b0c12', light: '#ffffff' },
      });

      const expiresAt = typeof expiresIn === 'number' && expiresIn > 1_000_000_000
        ? expiresIn * 1000
        : Date.now() + 180_000;

      return { ok: true, authHash, authCode, authId, authUrl, qrDataUrl, expiresAt };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Ошибка создания QR-кода' };
    }
  }

  private async trySaveQrToken(candidate: string): Promise<QrPollResult | null> {
    if (!candidate) return null;
    try {
      const user = await this.fetchUserProfile(candidate, 'vk_android');
      this.saveAuth({
        accessToken: candidate,
        userId: user.id,
        profile: 'vk_android',
        user,
      });
      return { status: 'confirmed', auth: this.authState };
    } catch {
      return null;
    }
  }

  private async exchangeSilentToken(silentToken: string, uuid: string, anonToken: string): Promise<string> {
    const exRes = await fetch(`https://${this.apiDomain}/method/auth.exchangeSilentAuthToken`, {
      method: 'POST',
      headers: {
        'User-Agent': QR_USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        token: silentToken,
        uuid,
        access_token: anonToken,
        v: '5.199',
      }).toString(),
    });
    const exJson = (await exRes.json()) as { response?: { access_token?: string } };
    return typeof exJson.response?.access_token === 'string' ? exJson.response.access_token : '';
  }

  private async finalizeQrToken(
    resp: Record<string, unknown>,
    sess: { anonToken: string; deviceId: string; authCode: string; authId: string }
  ): Promise<QrPollResult | null> {
    const authInfo = resp.auth_info as Record<string, unknown> | undefined;
    const authData = resp.auth_data as Record<string, unknown> | undefined;

    // 1. Direct access_token candidates
    const directCandidates = [
      resp.access_token,
      authInfo?.access_token,
      authData?.access_token,
    ];
    for (const c of directCandidates) {
      if (typeof c === 'string' && c) {
        const saved = await this.trySaveQrToken(c);
        if (saved) return saved;
      }
    }

    // 2. super_app_token (try directly, then connect_code_auth exchange)
    if (typeof resp.super_app_token === 'string' && resp.super_app_token) {
      const directSuper = await this.trySaveQrToken(resp.super_app_token);
      if (directSuper) return directSuper;

      try {
        const loginHost = this.apiDomain === 'api.vk.ru' ? 'login.vk.ru' : 'login.vk.com';
        const exRes = await fetch(`https://${loginHost}/?act=connect_code_auth`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: 'https://id.vk.com',
            Referer: 'https://id.vk.com/',
            'User-Agent': QR_USER_AGENT,
          },
          body: new URLSearchParams({
            token: resp.super_app_token,
            uuid: sess.deviceId,
            app_id: CLIENT_PROFILES.vk_android.clientId,
            version: '1',
          }).toString(),
        });
        const exJson = (await exRes.json()) as Record<string, unknown>;
        const exAuthInfo = exJson.auth_info as Record<string, unknown> | undefined;
        for (const c of [exAuthInfo?.access_token, exJson.access_token]) {
          if (typeof c === 'string' && c) {
            const saved = await this.trySaveQrToken(c);
            if (saved) return saved;
          }
        }
        if (typeof exJson.silent_token === 'string' && exJson.silent_token) {
          const exUuid = typeof exJson.uuid === 'string' && exJson.uuid ? exJson.uuid : sess.deviceId;
          const exchanged = await this.exchangeSilentToken(exJson.silent_token, exUuid, sess.anonToken);
          const saved = await this.trySaveQrToken(exchanged);
          if (saved) return saved;
        }
      } catch {
        // Fall through to silent_token path
      }
    }

    // 3. silent_token exchange
    if (typeof resp.silent_token === 'string' && resp.silent_token) {
      try {
        const uuid = typeof resp.uuid === 'string' && resp.uuid ? resp.uuid : sess.deviceId;
        const exchanged = await this.exchangeSilentToken(resp.silent_token, uuid, sess.anonToken);
        const saved = await this.trySaveQrToken(exchanged);
        if (saved) return saved;
      } catch {
        return null;
      }
    }

    return null;
  }

  async qrPoll(authHash: string): Promise<QrPollResult> {
    const sess = this.qrSessions.get(authHash);
    if (!sess) return { status: 'expired', error: 'QR-код устарел' };

    const p = CLIENT_PROFILES.vk_android;
    try {
      const res = await fetch(`https://${this.apiDomain}/method/auth.checkAuthCode`, {
        method: 'POST',
        headers: {
          'User-Agent': QR_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          auth_hash: authHash,
          client_id: p.clientId,
          access_token: sess.anonToken,
          v: '5.199',
        }).toString(),
      });
      const json = (await res.json()) as {
        response?: Record<string, unknown>;
        error?: { error_msg?: string };
      };

      if (json.error) {
        return { status: 'expired', error: json.error.error_msg };
      }

      const resp = json.response ?? {};
      const finalized = await this.finalizeQrToken(resp, sess);
      if (finalized) {
        this.qrSessions.delete(authHash);
        return finalized;
      }

      const status = Number(resp.status);
      if (status === 0) return { status: 'waiting' };
      if (status === 1) return { status: 'scanned', detail: 'QR отсканирован — подтвердите вход на телефоне' };
      if (status === 5 || Boolean(resp.need_code || resp.need_validation)) {
        return {
          status: 'need_code',
          codeLength: 6,
          detail: 'Введите 6-значный код подтверждения с телефона',
        };
      }
      if (status === 2) {
        this.qrSessions.delete(authHash);
        if (resp.need_password) {
          return {
            status: 'error',
            error: 'VK запросил пароль аккаунта после QR — войдите через вкладку «Пароль» или «Токен».',
          };
        }
        return {
          status: 'error',
          error: `VK подтвердил QR, но не выдал access_token (поля: ${Object.keys(resp).join(', ') || 'пусто'}). Попробуйте вкладку «Токен».`,
        };
      }
      if (status === 3) {
        this.qrSessions.delete(authHash);
        return { status: 'expired', error: 'Вход отклонён на телефоне' };
      }

      this.qrSessions.delete(authHash);
      return { status: 'expired', error: 'Время QR-кода истекло — обновите QR-код' };
    } catch (err) {
      return { status: 'error', error: err instanceof Error ? err.message : 'Ошибка проверки QR' };
    }
  }

  async qrVerifyCode(authHash: string, rawCode: string): Promise<QrPollResult> {
    const sess = this.qrSessions.get(authHash);
    if (!sess) return { status: 'expired', error: 'QR-сессия истекла — обновите QR-код' };

    const code = rawCode.replace(/\s+/g, '').trim();
    if (!code) return { status: 'need_code', error: 'Введите 6-значный код с телефона' };

    try {
      const valRes = await fetch(`https://${this.apiDomain}/method/auth.validateAuthCode`, {
        method: 'POST',
        headers: {
          'User-Agent': QR_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          auth_hash: authHash,
          validation_code: code,
          access_token: sess.anonToken,
          v: '5.199',
        }).toString(),
      });
      const valJson = (await valRes.json()) as {
        response?: Record<string, unknown>;
        error?: { error_msg?: string };
      };

      if (valJson.error) {
        return { status: 'need_code', error: valJson.error.error_msg || 'Ошибка проверки кода' };
      }

      const resp = valJson.response;
      if (resp) {
        const fin = await this.finalizeQrToken(resp, sess);
        if (fin) {
          this.qrSessions.delete(authHash);
          return fin;
        }

        const valStatus = Number(resp.status);
        if (valStatus === 1) {
          return { status: 'need_code', error: 'Неверный код с телефона — проверьте цифры и попробуйте ещё раз.' };
        }
        if (valStatus === 2) {
          this.qrSessions.delete(authHash);
          return { status: 'expired', error: 'Время QR-сессии истекло — нажмите «Обновить QR-код».' };
        }
        if (valStatus === 0) {
          for (let attempt = 0; attempt < 6; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 700));
            const pollRes = await this.qrPoll(authHash);
            if (pollRes.status === 'confirmed' || pollRes.status === 'expired' || pollRes.status === 'error') {
              return pollRes;
            }
          }
          return { status: 'scanned', detail: 'Код принят! Завершаем вход...' };
        }

        return {
          status: 'need_code',
          error: `Код не принят (статус VK: ${valStatus}). Попробуйте обновить QR-код.`,
        };
      }

      return { status: 'need_code', error: 'Пустой ответ от VK при проверке кода — попробуйте ещё раз.' };
    } catch (err) {
      return { status: 'need_code', error: err instanceof Error ? err.message : 'Ошибка проверки кода' };
    }
  }

  async openOAuthInBrowser(profile: VkClientProfile): Promise<void> {
    const p = CLIENT_PROFILES[profile] ?? CLIENT_PROFILES.kate;
    const oauthHost = this.apiDomain === 'api.vk.ru' ? 'oauth.vk.ru' : 'oauth.vk.com';
    const url =
      `https://${oauthHost}/authorize?client_id=${p.clientId}` +
      `&scope=audio,offline&redirect_uri=https://${oauthHost}/blank.html` +
      `&display=page&response_type=token&revoke=1`;
    await shell.openExternal(url);
  }

  private async fetchUserProfile(token: string, profile: VkClientProfile): Promise<VkUser> {
    const p = CLIENT_PROFILES[profile] ?? CLIENT_PROFILES.kate;
    const body = new URLSearchParams({
      fields: 'photo_100,photo_200',
      access_token: token,
      v: API_VERSION,
    });
    const res = await fetch(`https://${this.apiDomain}/method/users.get`, {
      method: 'POST',
      headers: {
        'User-Agent': p.userAgent,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as {
      response?: Array<{ id: number; first_name?: string; last_name?: string; photo_200?: string; photo_100?: string }>;
      error?: { error_msg?: string; error_code?: number };
    };
    if (data.error) {
      throw new Error(data.error.error_msg || `VK API Error ${data.error.error_code}`);
    }
    const u = data.response?.[0];
    if (!u || !u.id) {
      throw new Error('Не удалось получить профиль пользователя VK');
    }
    return {
      id: u.id,
      name: [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || `VK ID ${u.id}`,
      avatarUrl: u.photo_200 || u.photo_100 || '',
    };
  }

  async loginWithPassword(req: LoginRequest): Promise<LoginResult> {
    const profileKey: VkClientProfile = req.profile === 'vk_android' ? 'vk_android' : 'kate';
    const p = CLIENT_PROFILES[profileKey];
    const oauthHost = this.apiDomain === 'api.vk.ru' ? 'oauth.vk.ru' : 'oauth.vk.com';

    const params = new URLSearchParams({
      grant_type: 'password',
      client_id: p.clientId,
      client_secret: p.clientSecret,
      username: req.username.trim(),
      password: req.password,
      '2fa_supported': '1',
      scope: 'audio,offline',
      v: API_VERSION,
    });
    if (req.code?.trim()) params.set('code', req.code.trim());
    if (req.captchaSid && req.captchaKey) {
      params.set('captcha_sid', req.captchaSid);
      params.set('captcha_key', req.captchaKey.trim());
    }
    if (req.forceSms) params.set('force_sms', '1');

    try {
      const res = await fetch(`https://${oauthHost}/token`, {
        method: 'POST',
        headers: {
          'User-Agent': p.userAgent,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });
      const data = (await res.json()) as Record<string, unknown>;

      if (typeof data.access_token === 'string' && data.access_token) {
        const user = await this.fetchUserProfile(data.access_token, profileKey);
        this.saveAuth({
          accessToken: data.access_token,
          userId: user.id,
          profile: profileKey,
          user,
        });
        return { ok: true, auth: this.authState };
      }

      const errCode = typeof data.error === 'string' ? data.error : '';
      const errDesc = typeof data.error_description === 'string' ? data.error_description : '';

      if (errCode === 'need_validation') {
        const validationSid = typeof data.validation_sid === 'string' ? data.validation_sid : undefined;
        const phoneMask = typeof data.phone_mask === 'string' ? data.phone_mask : undefined;
        const validationType = typeof data.validation_type === 'string' ? data.validation_type : '2fa_app';

        if (req.forceSms && validationSid) {
          try {
            const smsBody = new URLSearchParams({ sid: validationSid, v: API_VERSION });
            await fetch(`https://${this.apiDomain}/method/auth.validatePhone`, {
              method: 'POST',
              headers: { 'User-Agent': p.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
              body: smsBody.toString(),
            });
          } catch {
            // Ignore SMS trigger failure
          }
        }

        return {
          ok: false,
          need2fa: true,
          validationType,
          phoneMask,
          validationSid,
          error:
            validationType === '2fa_sms'
              ? `Введите код из SMS${phoneMask ? ` (${phoneMask})` : ''}`
              : 'Введите код подтверждения (2FA) из приложения или SMS',
        };
      }

      if (errCode === 'need_captcha') {
        return {
          ok: false,
          needCaptcha: true,
          captchaSid: String(data.captcha_sid ?? ''),
          captchaImg: String(data.captcha_img ?? ''),
          error: 'VK запросил проверку (капча). Введите символы с картинки.',
        };
      }

      const suggestToken =
        errCode === 'invalid_client' ||
        errCode === 'need_validation' ||
        /pass|vk id|app|2fa|redirect/i.test(errDesc);

      return {
        ok: false,
        needTokenFallback: suggestToken || errCode === 'invalid_grant',
        error: errDesc || 'Неверный логин или пароль. Если у вас вход через VK ID без пароля, используйте вкладку «По токену».',
      };
    } catch (err) {
      return {
        ok: false,
        needTokenFallback: true,
        error: err instanceof Error ? err.message : 'Ошибка соединения с oauth.vk.com',
      };
    }
  }

  async loginWithToken(tokenOrUrl: string, profile: VkClientProfile): Promise<LoginResult> {
    const token = extractTokenFromInput(tokenOrUrl);
    if (!token || token.length < 20) {
      return { ok: false, error: 'Вставьте корректный access_token или полную ссылку после «Разрешить»' };
    }
    try {
      const user = await this.fetchUserProfile(token, profile);
      this.saveAuth({
        accessToken: token,
        userId: user.id,
        profile,
        user,
      });
      return { ok: true, auth: this.authState };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Недействительный токен VK',
      };
    }
  }

  private async callMethod<T>(method: string, params: Record<string, string | number> = {}): Promise<T> {
    if (!this.saved) {
      throw new Error('Требуется вход в VK');
    }
    const p = CLIENT_PROFILES[this.saved.profile] ?? CLIENT_PROFILES.kate;
    const body = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      access_token: this.saved.accessToken,
      v: API_VERSION,
    });

    const res = await fetch(`https://${this.apiDomain}/method/${method}`, {
      method: 'POST',
      headers: {
        'User-Agent': p.userAgent,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const data = (await res.json()) as { response?: T; error?: { error_code: number; error_msg: string } };
    if (data.error) {
      if (data.error.error_code === 5) {
        void this.logout();
        throw new Error('Сессия VK истекла — войдите снова');
      }
      throw new Error(data.error.error_msg || `VK API Error ${data.error.error_code}`);
    }
    return data.response as T;
  }

  private mapTrack(raw: Record<string, unknown>, isInLibrary = false): VkTrack {
    const ownerId = Number(raw.owner_id ?? 0);
    const audioId = Number(raw.id ?? 0);
    const key = `${ownerId}_${audioId}`;
    const albumRaw = raw.album as Record<string, unknown> | undefined;
    const thumb = albumRaw?.thumb as Record<string, unknown> | undefined;
    const coverUrl = pickLargestPhoto(thumb) || pickLargestPhoto(raw.thumb as Record<string, unknown> | undefined);
    const url = typeof raw.url === 'string' ? raw.url : '';
    const isRestricted = Boolean(raw.content_restricted || !url);

    // Parse main_artists + featured_artists for individually clickable Artist Cards
    const artists: VkArtistRef[] = [];
    const seenArtistNames = new Set<string>();
    for (const field of ['main_artists', 'featured_artists'] as const) {
      const list = raw[field];
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!a || typeof a !== 'object') continue;
        const ao = a as Record<string, unknown>;
        const name = typeof ao.name === 'string' ? ao.name.trim() : '';
        if (!name || seenArtistNames.has(name.toLowerCase())) continue;
        seenArtistNames.add(name.toLowerCase());
        artists.push({
          id: typeof ao.id === 'string' && ao.id ? ao.id : undefined,
          name,
        });
      }
    }

    const album: VkAlbumRef | undefined =
      albumRaw && typeof albumRaw.id === 'number' && typeof albumRaw.title === 'string'
        ? {
            id: albumRaw.id,
            ownerId: Number(albumRaw.owner_id ?? ownerId),
            accessKey: typeof albumRaw.access_key === 'string' ? albumRaw.access_key : '',
            title: albumRaw.title,
            coverUrl,
          }
        : undefined;

    const base: VkTrack = {
      key,
      ownerId,
      audioId,
      title: typeof raw.title === 'string' ? raw.title : 'Без названия',
      subtitle: typeof raw.subtitle === 'string' && raw.subtitle.trim() ? raw.subtitle : undefined,
      artist: typeof raw.artist === 'string' ? raw.artist : 'Неизвестный исполнитель',
      artists: artists.length > 0 ? artists : undefined,
      album,
      duration: Number(raw.duration ?? 0),
      coverUrl,
      url,
      accessKey: typeof raw.access_key === 'string' ? raw.access_key : undefined,
      lyricsId: typeof raw.lyrics_id === 'number' ? raw.lyrics_id : undefined,
      isReplaced: false,
      isRestricted,
      isInLibrary,
    };

    return this.options.matcher.applyToTrack(base, this.options.getFckSettings(), this.options.resolveMediaUrl);
  }

  private mapPlaylist(raw: Record<string, unknown>): VkPlaylist {
    const ownerId = Number(raw.owner_id ?? 0);
    const playlistId = Number(raw.id ?? 0);
    const photo = raw.photo as Record<string, unknown> | undefined;
    const thumbs = Array.isArray(raw.thumbs) ? (raw.thumbs[0] as Record<string, unknown> | undefined) : undefined;
    return {
      key: `${ownerId}_${playlistId}`,
      ownerId,
      playlistId,
      accessHash: typeof raw.access_key === 'string' ? raw.access_key : '',
      title: typeof raw.title === 'string' ? raw.title : 'Плейлист',
      subtitle: typeof raw.description === 'string' && raw.description.trim() ? raw.description : undefined,
      authorName: typeof raw.subtitle === 'string' ? raw.subtitle : '',
      coverUrl: pickLargestPhoto(photo) || pickLargestPhoto(thumbs),
      totalCount: Number(raw.count ?? 0),
    };
  }

  async getMyTracks(offset = 0, count = 200): Promise<VkSectionResult> {
    try {
      const res = await this.callMethod<{ count?: number; items?: Array<Record<string, unknown>> }>('audio.get', {
        offset,
        count,
      });
      const items = Array.isArray(res?.items) ? res.items : [];
      const tracks = items.map((item) => this.mapTrack(item, true));
      const total = Number(res?.count ?? tracks.length);
      return {
        tracks,
        playlists: [],
        nextOffset: offset + tracks.length,
        hasMore: offset + tracks.length < total,
      };
    } catch (err) {
      return {
        tracks: [],
        playlists: [],
        nextOffset: offset,
        hasMore: false,
        error: err instanceof Error ? err.message : 'Ошибка загрузки треков',
      };
    }
  }

  async getPlaylists(offset = 0, count = 100): Promise<VkSectionResult> {
    if (!this.saved) {
      return { tracks: [], playlists: [], nextOffset: 0, hasMore: false, error: 'Требуется вход в VK' };
    }
    try {
      const res = await this.callMethod<{ count?: number; items?: Array<Record<string, unknown>> }>(
        'audio.getPlaylists',
        { owner_id: this.saved.userId, offset, count }
      );
      const items = Array.isArray(res?.items) ? res.items : [];
      return {
        tracks: [],
        playlists: items.map((item) => this.mapPlaylist(item)),
        nextOffset: offset + items.length,
        hasMore: offset + items.length < Number(res?.count ?? items.length),
      };
    } catch (err) {
      return {
        tracks: [],
        playlists: [],
        nextOffset: 0,
        hasMore: false,
        error: err instanceof Error ? err.message : 'Ошибка загрузки плейлистов',
      };
    }
  }

  async getPlaylistTracks(
    ownerId: number,
    playlistId: number,
    accessKey: string,
    offset = 0,
    count = 200
  ): Promise<VkSectionResult> {
    try {
      const params: Record<string, string | number> = {
        owner_id: ownerId,
        album_id: playlistId,
        offset,
        count,
      };
      if (accessKey) params.access_key = accessKey;
      const res = await this.callMethod<{ count?: number; items?: Array<Record<string, unknown>> }>('audio.get', params);
      const items = Array.isArray(res?.items) ? res.items : [];
      const tracks = items.map((item) => this.mapTrack(item, ownerId === this.saved?.userId));
      return {
        tracks,
        playlists: [],
        nextOffset: offset + tracks.length,
        hasMore: offset + tracks.length < Number(res?.count ?? tracks.length),
      };
    } catch (err) {
      return {
        tracks: [],
        playlists: [],
        nextOffset: offset,
        hasMore: false,
        error: err instanceof Error ? err.message : 'Ошибка загрузки плейлиста',
      };
    }
  }

  async search(query: string, offset = 0, count = 100): Promise<VkSectionResult> {
    const q = query.trim();
    if (!q) return { tracks: [], playlists: [], nextOffset: 0, hasMore: false };
    try {
      const res = await this.callMethod<{ count?: number; items?: Array<Record<string, unknown>> }>('audio.search', {
        q,
        offset,
        count,
        auto_complete: 1,
        search_own: 1,
      });
      const items = Array.isArray(res?.items) ? res.items : [];
      const tracks = items.map((item) => this.mapTrack(item, false));
      return {
        tracks,
        playlists: [],
        nextOffset: offset + tracks.length,
        hasMore: offset + tracks.length < Number(res?.count ?? tracks.length),
      };
    } catch (err) {
      return {
        tracks: [],
        playlists: [],
        nextOffset: offset,
        hasMore: false,
        error: err instanceof Error ? err.message : 'Ошибка поиска',
      };
    }
  }

  async getRecommendations(offset = 0, count = 100): Promise<VkSectionResult> {
    if (!this.saved) {
      return { tracks: [], playlists: [], nextOffset: 0, hasMore: false, error: 'Требуется вход в VK' };
    }
    try {
      const res = await this.callMethod<{ count?: number; items?: Array<Record<string, unknown>> }>(
        'audio.getRecommendations',
        { user_id: this.saved.userId, offset, count, shuffle: 0 }
      );
      const items = Array.isArray(res?.items) ? res.items : [];
      const tracks = items.map((item) => this.mapTrack(item, false));
      return {
        tracks,
        playlists: [],
        nextOffset: offset + tracks.length,
        hasMore: offset + tracks.length < Number(res?.count ?? tracks.length),
      };
    } catch (err) {
      return {
        tracks: [],
        playlists: [],
        nextOffset: offset,
        hasMore: false,
        error: err instanceof Error ? err.message : 'Ошибка рекомендаций',
      };
    }
  }

  async getPopular(offset = 0, count = 100): Promise<VkSectionResult> {
    try {
      const res = await this.callMethod<Array<Record<string, unknown>>>('audio.getPopular', {
        only_eng: 0,
        offset,
        count,
      });
      const items = Array.isArray(res) ? res : [];
      const tracks = items.map((item) => this.mapTrack(item, false));
      return {
        tracks,
        playlists: [],
        nextOffset: offset + tracks.length,
        hasMore: items.length >= count,
      };
    } catch (err) {
      return {
        tracks: [],
        playlists: [],
        nextOffset: offset,
        hasMore: false,
        error: err instanceof Error ? err.message : 'Ошибка загрузки чарта',
      };
    }
  }

  async getSimilarTracks(targetAudioKey: string, count = 60): Promise<VkSectionResult> {
    if (!this.saved) {
      return { tracks: [], playlists: [], nextOffset: 0, hasMore: false, error: 'Требуется вход в VK' };
    }
    try {
      const res = await this.callMethod<{ count?: number; items?: Array<Record<string, unknown>> }>(
        'audio.getRecommendations',
        { target_audio: targetAudioKey, count, shuffle: 1 }
      );
      const items = Array.isArray(res?.items) ? res.items : [];
      const tracks = items.map((item) => this.mapTrack(item, false));
      return {
        tracks,
        playlists: [],
        nextOffset: tracks.length,
        hasMore: false,
      };
    } catch (err) {
      return {
        tracks: [],
        playlists: [],
        nextOffset: 0,
        hasMore: false,
        error: err instanceof Error ? err.message : 'Не удалось подобрать похожие треки',
      };
    }
  }

  async getArtistProfile(artistName: string, artistId?: string): Promise<VkArtistProfile> {
    const cleanName = artistName.trim();
    const normLower = cleanName.toLowerCase();
    let resolvedId = artistId?.trim() || undefined;
    let resolvedName = cleanName;
    let photoUrl = '';
    let tracks: VkTrack[] = [];
    const albumsMap = new Map<string, VkPlaylist>();

    const pickArtistPhoto = (obj: Record<string, unknown> | undefined): string => {
      if (!obj) return '';
      if (Array.isArray(obj.photo)) {
        let best = '';
        let bestW = -1;
        for (const p of obj.photo) {
          if (p && typeof p === 'object') {
            const po = p as { url?: string; width?: number };
            if (typeof po.url === 'string' && (po.width ?? 0) >= bestW) {
              bestW = po.width ?? 0;
              best = po.url;
            }
          }
        }
        if (best) return best;
      }
      return pickLargestPhoto(obj);
    };

    try {
      // 1. Resolve artist metadata (id, photo, canonical name)
      if (resolvedId) {
        try {
          const info = await this.callMethod<Record<string, unknown>>('audio.getArtistById', {
            artist_id: resolvedId,
          });
          if (info) {
            if (typeof info.name === 'string' && info.name.trim()) resolvedName = info.name.trim();
            photoUrl = pickArtistPhoto(info);
          }
        } catch {
          // Optional endpoint; fall through to searchArtists
        }
      }

      if (!resolvedId || !photoUrl) {
        try {
          const sr = await this.callMethod<{ items?: Array<Record<string, unknown>> }>('audio.searchArtists', {
            q: cleanName,
            count: 8,
          });
          const items = Array.isArray(sr?.items) ? sr.items : [];
          const hit =
            items.find((a) => typeof a.name === 'string' && a.name.toLowerCase() === normLower) ??
            items[0];
          if (hit) {
            if (!resolvedId && typeof hit.id === 'string' && hit.id) resolvedId = hit.id;
            if (typeof hit.name === 'string' && hit.name.trim()) resolvedName = hit.name.trim();
            if (!photoUrl) photoUrl = pickArtistPhoto(hit);
          }
        } catch {
          // Optional endpoint
        }
      }

      // 2. Fetch artist tracks
      if (resolvedId) {
        try {
          const res = await this.callMethod<{ items?: Array<Record<string, unknown>> }>('audio.getAudiosByArtist', {
            artist_id: resolvedId,
            offset: 0,
            count: 100,
          });
          if (Array.isArray(res?.items) && res.items.length > 0) {
            tracks = res.items.map((item) => this.mapTrack(item, false));
          }
        } catch {
          // Fallback to audio.search below
        }
      }

      if (tracks.length === 0) {
        try {
          const res = await this.callMethod<{ items?: Array<Record<string, unknown>> }>('audio.search', {
            q: resolvedName,
            performer_only: 1,
            sort: 2,
            offset: 0,
            count: 100,
          });
          if (Array.isArray(res?.items) && res.items.length > 0) {
            tracks = res.items.map((item) => this.mapTrack(item, false));
          }
        } catch {
          // Ignore
        }
      }

      if (tracks.length === 0) {
        const res = await this.callMethod<{ items?: Array<Record<string, unknown>> }>('audio.search', {
          q: resolvedName,
          offset: 0,
          count: 80,
        });
        if (Array.isArray(res?.items)) {
          tracks = res.items.map((item) => this.mapTrack(item, false));
        }
      }

      // 3. Fetch artist albums / discography
      if (resolvedId) {
        try {
          const res = await this.callMethod<{ items?: Array<Record<string, unknown>> }>('audio.getAlbumsByArtist', {
            artist_id: resolvedId,
            offset: 0,
            count: 24,
          });
          for (const raw of Array.isArray(res?.items) ? res.items : []) {
            const pl = this.mapPlaylist(raw);
            albumsMap.set(pl.key, pl);
          }
        } catch {
          // Fallback below
        }
      }

      if (albumsMap.size === 0) {
        try {
          const res = await this.callMethod<{ items?: Array<Record<string, unknown>> }>('audio.searchAlbums', {
            q: resolvedName,
            offset: 0,
            count: 16,
          });
          for (const raw of Array.isArray(res?.items) ? res.items : []) {
            const pl = this.mapPlaylist(raw);
            albumsMap.set(pl.key, pl);
          }
        } catch {
          // Ignore
        }
      }

      // Merge any albums found in track metadata
      for (const t of tracks) {
        if (t.album) {
          const k = `${t.album.ownerId}_${t.album.id}`;
          if (!albumsMap.has(k)) {
            albumsMap.set(k, {
              key: k,
              ownerId: t.album.ownerId,
              playlistId: t.album.id,
              accessHash: t.album.accessKey,
              title: t.album.title,
              authorName: resolvedName,
              coverUrl: t.album.coverUrl || t.coverUrl,
              totalCount: 0,
            });
          }
        }
      }

      if (!photoUrl) {
        photoUrl = tracks.find((t) => t.coverUrl)?.coverUrl || Array.from(albumsMap.values()).find((a) => a.coverUrl)?.coverUrl || '';
      }

      // 4. Collect collaborating / featured artists
      const relatedSet = new Set<string>();
      const selfLower = resolvedName.toLowerCase();
      for (const t of tracks) {
        const names = t.artists?.map((a) => a.name) ?? t.artist.split(/\s*(?:,|&|feat\.?|ft\.?|×)\s*/i);
        for (const n of names) {
          const clean = n.trim();
          if (!clean) continue;
          if (clean.toLowerCase() === selfLower || clean.toLowerCase() === normLower) continue;
          relatedSet.add(clean);
          if (relatedSet.size >= 14) break;
        }
        if (relatedSet.size >= 14) break;
      }

      return {
        id: resolvedId,
        name: resolvedName,
        photoUrl,
        tracks,
        albums: Array.from(albumsMap.values()),
        relatedArtists: Array.from(relatedSet),
      };
    } catch (err) {
      return {
        id: resolvedId,
        name: resolvedName,
        photoUrl,
        tracks,
        albums: Array.from(albumsMap.values()),
        relatedArtists: [],
        error: err instanceof Error ? err.message : 'Не удалось загрузить карточку артиста',
      };
    }
  }

  async resolveAudio(track: VkTrack, forceRefresh = false): Promise<ResolvedAudio> {
    // 1. Run FckCensorMatcher first (manual overrides + uncensored URLs)
    const matched = this.options.matcher.applyToTrack(
      track,
      this.options.getFckSettings(),
      this.options.resolveMediaUrl
    );
    const hasValidUrl = Boolean(matched.url && (matched.url.startsWith('vkd-media://') || /^https?:\/\//i.test(matched.url)));
    if (hasValidUrl && (matched.isReplaced || !forceRefresh)) {
      return {
        ok: true,
        url: matched.url,
        isHls: /\.m3u8(\?|$)/i.test(matched.url),
        title: matched.title,
        artist: matched.artist,
        coverUrl: matched.coverUrl,
        lyricsUrl: matched.lyricsUrl,
        isReplaced: matched.isReplaced,
      };
    }

    // 2. Refresh audio URL via audio.getById
    try {
      const audioRef = track.accessKey ? `${track.key}_${track.accessKey}` : track.key;
      const items = await this.callMethod<Array<Record<string, unknown>>>('audio.getById', { audios: audioRef });
      const fresh = items?.[0];
      if (!fresh) {
        return { ok: false, error: 'Трек недоступен. Попробуйте подменить его через ⇄' };
      }
      const mapped = this.mapTrack(fresh, track.isInLibrary);
      if (!mapped.url) {
        return { ok: false, error: 'Трек изъят или заблокирован VK. Подмените его через ⇄' };
      }
      return {
        ok: true,
        url: mapped.url,
        isHls: /\.m3u8(\?|$)/i.test(mapped.url),
        title: mapped.title,
        artist: mapped.artist,
        coverUrl: mapped.coverUrl,
        lyricsUrl: mapped.lyricsUrl,
        isReplaced: mapped.isReplaced,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка загрузки аудиопотока',
      };
    }
  }

  async addTrack(track: VkTrack): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.callMethod('audio.add', {
        audio_id: track.audioId,
        owner_id: track.ownerId,
        ...(track.accessKey ? { access_key: track.accessKey } : {}),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Не удалось добавить трек' };
    }
  }

  async deleteTrack(track: VkTrack): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.callMethod('audio.delete', {
        audio_id: track.audioId,
        owner_id: track.ownerId,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Не удалось удалить трек' };
    }
  }

  async getVkLyrics(lyricsId?: number): Promise<VkLyricsResult> {
    if (!lyricsId) return { lines: null, timestamps: [], source: '' };
    try {
      const res = await this.callMethod<{ text?: string }>('audio.getLyrics', { lyrics_id: lyricsId });
      if (res?.text) {
        return {
          lines: res.text.split(/\r?\n/).map((l) => l.trim()),
          timestamps: [],
          source: 'vk',
        };
      }
    } catch {
      // Ignore
    }
    return { lines: null, timestamps: [], source: '' };
  }
}
