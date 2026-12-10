/**
 * Instagram Messaging API + Instagram Login (OAuth) playground.
 * Webhooks, Graph send/receive, and Meta App Dashboard URLs for local testing.
 */

import crypto from 'node:crypto'

function nowIso() {
  return new Date().toISOString()
}

function maskToken(token) {
  if (!token) return null
  if (token.length <= 10) return '••••••••'
  return `${token.slice(0, 4)}…${token.slice(-4)}`
}

const DEFAULT_IG_SCOPES = [
  'instagram_business_basic',
  'instagram_business_manage_messages',
  'instagram_business_manage_comments',
  'instagram_business_content_publish',
].join(',')

/**
 * Parse Meta signed_request (deauthorize / data deletion).
 * @param {string} signedRequest
 * @param {string} appSecret
 */
function parseSignedRequest(signedRequest, appSecret) {
  if (!signedRequest || typeof signedRequest !== 'string') {
    return { ok: false, error: 'Missing signed_request' }
  }
  const parts = signedRequest.split('.', 2)
  if (parts.length !== 2) {
    return { ok: false, error: 'Invalid signed_request format' }
  }
  const [encodedSig, payload] = parts
  const dataJson = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
    'utf8',
  )
  let data
  try {
    data = JSON.parse(dataJson)
  } catch {
    return { ok: false, error: 'Invalid signed_request JSON' }
  }

  if (appSecret) {
    const expected = crypto
      .createHmac('sha256', appSecret)
      .update(payload)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    const given = encodedSig.replace(/=+$/, '')
    if (expected !== given) {
      return { ok: false, error: 'signed_request signature mismatch', data }
    }
  }

  return { ok: true, data, signatureVerified: Boolean(appSecret) }
}

/**
 * @param {object} deps
 * @param {(event: object) => void} deps.pushEvent
 * @param {(data: object) => void} deps.broadcastSse
 * @param {() => string} deps.getPublicBaseUrl
 * @param {() => { appId: string, appSecret: string, scopes: string }} [deps.getMetaApp]
 * @param {(patch: { appId?: string, appSecret?: string, scopes?: string }) => { appId: string, appSecret: string, scopes: string }} [deps.saveMetaApp]
 */
export function registerInstagramRoutes(app, deps) {
  const { pushEvent, broadcastSse, getPublicBaseUrl, getMetaApp, saveMetaApp } = deps

  const seededMeta = typeof getMetaApp === 'function' ? getMetaApp() : null

  const ig = {
    accessToken: process.env.INSTAGRAM_ACCESS_TOKEN || '',
    igUserId: process.env.INSTAGRAM_IG_USER_ID || '',
    pageId: process.env.INSTAGRAM_PAGE_ID || '',
    verifyToken:
      process.env.INSTAGRAM_VERIFY_TOKEN ||
      process.env.WHATSAPP_VERIFY_TOKEN ||
      'mero_instagram_webhook_secret_2026',
    apiVersion: process.env.INSTAGRAM_API_VERSION || process.env.WHATSAPP_API_VERSION || 'v21.0',
    testRecipientIgsid: process.env.INSTAGRAM_TEST_RECIPIENT_IGSID || '',
    // Playground UI settings win; env is only a first-boot seed.
    appId: seededMeta?.appId || process.env.META_APP_ID || process.env.INSTAGRAM_APP_ID || '',
    appSecret:
      seededMeta?.appSecret ||
      process.env.META_APP_SECRET ||
      process.env.INSTAGRAM_APP_SECRET ||
      '',
    scopes: (seededMeta?.scopes || process.env.INSTAGRAM_OAUTH_SCOPES || DEFAULT_IG_SCOPES).trim(),
    oauthState: process.env.INSTAGRAM_OAUTH_STATE || crypto.randomBytes(12).toString('hex'),
  }

  function syncMetaFromStore() {
    if (typeof getMetaApp !== 'function') return
    const meta = getMetaApp()
    ig.appId = meta.appId || ''
    ig.appSecret = meta.appSecret || ''
    ig.scopes = meta.scopes || DEFAULT_IG_SCOPES
  }

  function persistMetaApp() {
    if (typeof saveMetaApp !== 'function') return
    saveMetaApp({
      appId: ig.appId,
      appSecret: ig.appSecret,
      scopes: ig.scopes,
    })
  }

  /** @type {string | null} */
  let connectedAt = null
  /** @type {Record<string, unknown> | null} */
  let connectedAccount = null
  /** @type {string | null} */
  let webhookVerifiedAt = null
  let webhookPostsReceived = 0
  let messagesSent = 0
  let messagesReceived = 0

  /** @type {Array<Record<string, unknown>>} */
  const oauthEvents = []
  /** @type {Array<Record<string, unknown>>} */
  const privacyEvents = []

  function pushOauthEvent(entry) {
    oauthEvents.unshift({ at: nowIso(), ...entry })
    if (oauthEvents.length > 40) oauthEvents.length = 40
  }

  function pushPrivacyEvent(entry) {
    privacyEvents.unshift({ at: nowIso(), ...entry })
    if (privacyEvents.length > 40) privacyEvents.length = 40
  }

  function graphUrl(pathname) {
    const version = ig.apiVersion.replace(/^\/+|\/+$/g, '')
    return `https://graph.facebook.com/${version}${pathname}`
  }

  function graphInstagramUrl(pathname) {
    const version = ig.apiVersion.replace(/^\/+|\/+$/g, '')
    return `https://graph.instagram.com/${version}${pathname}`
  }

  function publicUrls() {
    const base = getPublicBaseUrl().replace(/\/$/, '')
    const webhookCallbackUrl = `${base}/webhooks/instagram`
    const oauthRedirectUri = `${base}/auth/instagram/callback`
    const facebookLoginRedirectUri = `${base}/auth/facebook/callback`
    const deauthorizeCallbackUrl = `${base}/auth/instagram/deauthorize`
    const dataDeletionRequestUrl = `${base}/auth/instagram/data-deletion`
    const loginStartUrl = `${base}/auth/instagram/login`

    const scopes = ig.scopes || DEFAULT_IG_SCOPES
    let instagramLoginUrl = null
    if (ig.appId) {
      const params = new URLSearchParams({
        client_id: ig.appId,
        redirect_uri: oauthRedirectUri,
        scope: scopes,
        response_type: 'code',
        state: ig.oauthState,
      })
      instagramLoginUrl = `https://www.instagram.com/oauth/authorize?${params.toString()}`
    }

    let facebookLoginDialogUrl = null
    if (ig.appId) {
      const params = new URLSearchParams({
        client_id: ig.appId,
        redirect_uri: facebookLoginRedirectUri,
        state: ig.oauthState,
        scope: 'pages_show_list,pages_messaging,instagram_basic,instagram_manage_messages,pages_manage_metadata,business_management',
        response_type: 'code',
      })
      facebookLoginDialogUrl = `https://www.facebook.com/${ig.apiVersion.replace(/^\/+|\/+$/g, '')}/dialog/oauth?${params.toString()}`
    }

    return {
      publicBaseUrl: base,
      webhookCallbackUrl,
      callbackUrl: webhookCallbackUrl,
      oauthRedirectUri,
      facebookLoginRedirectUri,
      deauthorizeCallbackUrl,
      dataDeletionRequestUrl,
      loginStartUrl,
      instagramLoginUrl,
      facebookLoginDialogUrl,
      scopes,
    }
  }

  async function igFetch(pathname, options = {}) {
    if (!ig.accessToken) {
      const error = new Error('INSTAGRAM_ACCESS_TOKEN is not configured')
      error.code = 'NOT_CONFIGURED'
      throw error
    }
    const response = await fetch(graphUrl(pathname), {
      ...options,
      headers: {
        Authorization: `Bearer ${ig.accessToken}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    })
    const text = await response.text()
    let body = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = { raw: text }
    }
    return { ok: response.ok, status: response.status, body }
  }

  function safeConfig() {
    syncMetaFromStore()
    const configured = Boolean(ig.accessToken && ig.igUserId)
    const urls = publicUrls()
    return {
      apiVersion: ig.apiVersion,
      igUserId: ig.igUserId || null,
      pageId: ig.pageId || null,
      testRecipientIgsid: ig.testRecipientIgsid || null,
      verifyToken: ig.verifyToken,
      publicBaseUrl: urls.publicBaseUrl,
      callbackUrl: urls.webhookCallbackUrl,
      webhookCallbackUrl: urls.webhookCallbackUrl,
      oauthRedirectUri: urls.oauthRedirectUri,
      facebookLoginRedirectUri: urls.facebookLoginRedirectUri,
      deauthorizeCallbackUrl: urls.deauthorizeCallbackUrl,
      dataDeletionRequestUrl: urls.dataDeletionRequestUrl,
      loginStartUrl: urls.loginStartUrl,
      instagramLoginUrl: urls.instagramLoginUrl,
      facebookLoginDialogUrl: urls.facebookLoginDialogUrl,
      scopes: urls.scopes,
      appId: ig.appId || null,
      hasAppSecret: Boolean(ig.appSecret),
      appSecretMasked: maskToken(ig.appSecret),
      oauthState: ig.oauthState,
      hasAccessToken: Boolean(ig.accessToken),
      accessTokenMasked: maskToken(ig.accessToken),
      connected: configured,
      connectedAt,
      username:
        typeof connectedAccount?.username === 'string' ? connectedAccount.username : null,
      name: typeof connectedAccount?.name === 'string' ? connectedAccount.name : null,
      webhookVerifiedAt,
      webhookPostsReceived,
      messagesSent,
      messagesReceived,
      recentOauthEvents: oauthEvents.slice(0, 8),
      recentPrivacyEvents: privacyEvents.slice(0, 8),
    }
  }

  function applyBody(body = {}) {
    if (typeof body.apiVersion === 'string' && body.apiVersion.trim()) {
      ig.apiVersion = body.apiVersion.trim()
    }
    if (typeof body.igUserId === 'string') {
      ig.igUserId = body.igUserId.trim()
    }
    if (typeof body.pageId === 'string') {
      ig.pageId = body.pageId.trim()
    }
    if (typeof body.verifyToken === 'string' && body.verifyToken.trim()) {
      ig.verifyToken = body.verifyToken.trim()
    }
    if (typeof body.testRecipientIgsid === 'string') {
      ig.testRecipientIgsid = body.testRecipientIgsid.trim()
    }
    if (typeof body.accessToken === 'string') {
      const next = body.accessToken.trim()
      if (next && !next.includes('•')) {
        ig.accessToken = next
      }
    }
    if (typeof body.appId === 'string') {
      ig.appId = body.appId.trim()
    }
    if (typeof body.appSecret === 'string') {
      const next = body.appSecret.trim()
      if (next && !next.includes('•')) {
        ig.appSecret = next
      }
    }
    if (typeof body.scopes === 'string' && body.scopes.trim()) {
      ig.scopes = body.scopes
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .join(',')
    }
    if (typeof body.oauthState === 'string' && body.oauthState.trim()) {
      ig.oauthState = body.oauthState.trim()
    }
    if (
      typeof body.appId === 'string' ||
      typeof body.appSecret === 'string' ||
      typeof body.scopes === 'string'
    ) {
      persistMetaApp()
    }
  }

  function parseInstagramWebhook(body) {
    if (!body || body.object !== 'instagram') return
    const entries = Array.isArray(body.entry) ? body.entry : []
    for (const entry of entries) {
      const messaging = Array.isArray(entry?.messaging) ? entry.messaging : []
      for (const item of messaging) {
        const text =
          item?.message?.text ||
          item?.message?.attachments?.[0]?.type ||
          null
        const from = item?.sender?.id || null
        if (item?.message && !item?.message?.is_echo) {
          messagesReceived += 1
          pushEvent({
            type: 'incoming_message',
            sender: from,
            messageText: typeof text === 'string' ? text : 'Instagram message',
            direction: 'incoming',
            payload: { channel: 'instagram', ...item },
          })
        } else if (item?.message?.is_echo) {
          pushEvent({
            type: 'outgoing_message',
            recipient: from,
            messageText: typeof text === 'string' ? text : 'Instagram echo',
            direction: 'outgoing',
            payload: { channel: 'instagram', ...item },
          })
        } else {
          pushEvent({
            type: 'raw_webhook',
            messageText: 'Instagram webhook messaging event',
            payload: { channel: 'instagram', ...item },
          })
        }
      }

      const changes = Array.isArray(entry?.changes) ? entry.changes : []
      for (const change of changes) {
        pushEvent({
          type: 'raw_webhook',
          messageText: `Instagram change field=${change?.field || 'unknown'}`,
          payload: { channel: 'instagram', change },
        })
      }
    }
  }

  async function exchangeInstagramCode(code, redirectUri) {
    const form = new URLSearchParams({
      client_id: ig.appId,
      client_secret: ig.appSecret,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      code,
    })
    const response = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    })
    const text = await response.text()
    let body = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = { raw: text }
    }
    return { ok: response.ok, status: response.status, body }
  }

  async function exchangeLongLivedIgToken(shortToken) {
    const params = new URLSearchParams({
      grant_type: 'ig_exchange_token',
      client_secret: ig.appSecret,
      access_token: shortToken,
    })
    const response = await fetch(`https://graph.instagram.com/access_token?${params}`)
    const text = await response.text()
    let body = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = { raw: text }
    }
    return { ok: response.ok, status: response.status, body }
  }

  async function exchangeFacebookCode(code, redirectUri) {
    const params = new URLSearchParams({
      client_id: ig.appId,
      client_secret: ig.appSecret,
      redirect_uri: redirectUri,
      code,
    })
    const response = await fetch(graphUrl(`/oauth/access_token?${params}`))
    const text = await response.text()
    let body = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = { raw: text }
    }
    return { ok: response.ok, status: response.status, body }
  }

  app.get('/api/instagram/config', (_req, res) => {
    res.json(safeConfig())
  })

  app.post('/api/instagram/config', (req, res) => {
    applyBody(req.body || {})
    pushEvent({
      type: 'raw_webhook',
      messageText: 'Instagram configuration updated (secrets never logged)',
      payload: {
        source: 'instagram_config_update',
        igUserId: ig.igUserId || null,
        appId: ig.appId || null,
        hasAccessToken: Boolean(ig.accessToken),
        hasAppSecret: Boolean(ig.appSecret),
      },
    })
    res.json({ ok: true, config: safeConfig() })
  })

  app.post('/api/instagram/connect', async (req, res) => {
    applyBody(req.body || {})
    if (!ig.accessToken || !ig.igUserId) {
      return res.status(400).json({
        ok: false,
        error: 'Access token and Instagram User ID (IG User ID) are required to connect.',
        config: safeConfig(),
      })
    }

    try {
      const result = await igFetch(
        `/${ig.igUserId}?fields=id,username,name,profile_picture_url,account_type`,
      )
      if (!result.ok) {
        return res.status(result.status).json({
          ok: false,
          error: result.body?.error?.message || 'Meta rejected these Instagram credentials',
          meta: result.body,
          config: safeConfig(),
        })
      }

      connectedAt = nowIso()
      connectedAccount = result.body || null

      pushEvent({
        type: 'raw_webhook',
        messageText: 'Instagram integration connected',
        payload: {
          source: 'instagram_connect',
          igUserId: ig.igUserId,
          username: result.body?.username || null,
        },
      })
      broadcastSse({
        kind: 'instagram_connection',
        connected: true,
        connectedAt,
      })

      return res.json({
        ok: true,
        connected: true,
        account: result.body,
        config: safeConfig(),
        note: 'Live Meta Graph API response for Instagram User',
      })
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Connect failed',
        config: safeConfig(),
      })
    }
  })

  app.post('/api/instagram/disconnect', (_req, res) => {
    ig.accessToken = ''
    ig.igUserId = ''
    ig.pageId = ''
    connectedAt = null
    connectedAccount = null
    pushEvent({
      type: 'raw_webhook',
      messageText: 'Instagram integration disconnected',
      payload: { source: 'instagram_disconnect' },
    })
    broadcastSse({ kind: 'instagram_connection', connected: false, connectedAt: null })
    res.json({ ok: true, connected: false, config: safeConfig() })
  })

  app.post('/api/instagram/test-connection', async (_req, res) => {
    if (!ig.accessToken || !ig.igUserId) {
      return res.status(400).json({
        ok: false,
        error: 'Configure Instagram access token and IG User ID first.',
        config: safeConfig(),
      })
    }
    try {
      const result = await igFetch(
        `/${ig.igUserId}?fields=id,username,name,profile_picture_url,account_type`,
      )
      if (!result.ok) {
        return res.status(result.status).json({
          ok: false,
          error: result.body?.error?.message || 'Meta API request failed',
          meta: result.body,
          config: safeConfig(),
        })
      }
      connectedAt = nowIso()
      connectedAccount = result.body || null
      return res.json({ ok: true, account: result.body, config: safeConfig() })
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Test failed',
        config: safeConfig(),
      })
    }
  })

  app.post('/api/instagram/send', async (req, res) => {
    const body = req.body || {}
    const to = String(body.to || ig.testRecipientIgsid || '').trim()
    const text = String(body.text || '').trim()
    if (!ig.accessToken || !ig.igUserId) {
      return res.status(400).json({
        ok: false,
        error: 'Connect Instagram first (token + IG User ID).',
        config: safeConfig(),
      })
    }
    if (!to || !text) {
      return res.status(400).json({
        ok: false,
        error: 'Recipient Instagram-scoped ID (IGSID) and text are required.',
      })
    }

    try {
      const result = await igFetch(`/${ig.igUserId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          recipient: { id: to },
          message: { text },
        }),
      })
      if (!result.ok) {
        return res.status(result.status).json({
          ok: false,
          error: result.body?.error?.message || 'Send failed',
          meta: result.body,
        })
      }
      messagesSent += 1
      pushEvent({
        type: 'outgoing_message',
        recipient: to,
        messageText: text,
        direction: 'outgoing',
        payload: { channel: 'instagram', meta: result.body },
      })
      return res.json({
        ok: true,
        messageId: result.body?.message_id || null,
        meta: result.body,
        config: safeConfig(),
      })
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Send failed',
      })
    }
  })

  app.get('/api/instagram/health', (_req, res) => {
    const urls = publicUrls()
    res.json({
      ok: true,
      connected: Boolean(ig.accessToken && ig.igUserId),
      webhookVerifiedAt,
      webhookPostsReceived,
      messagesSent,
      messagesReceived,
      callbackUrl: urls.webhookCallbackUrl,
      oauthRedirectUri: urls.oauthRedirectUri,
      deauthorizeCallbackUrl: urls.deauthorizeCallbackUrl,
      dataDeletionRequestUrl: urls.dataDeletionRequestUrl,
    })
  })

  // ---- Meta App Dashboard URLs + OAuth / privacy callbacks ----

  app.get('/auth/instagram/login', (req, res) => {
    const urls = publicUrls()
    if (!urls.instagramLoginUrl) {
      return res.status(400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Instagram Login not ready</h1>
  <p>Set <strong>Meta App ID</strong> on Integrations (or META_APP_ID in server/.env), then try again.</p>
  <p>Also set a public HTTPS tunnel base URL so the redirect URI is valid in Meta.</p>
</body></html>`)
    }
    pushOauthEvent({ kind: 'login_start', redirect: urls.oauthRedirectUri })
    pushEvent({
      type: 'raw_webhook',
      messageText: 'Instagram Login started',
      payload: { source: 'instagram_oauth_start', redirectUri: urls.oauthRedirectUri },
    })
    return res.redirect(302, urls.instagramLoginUrl)
  })

  app.get('/auth/instagram/callback', async (req, res) => {
    const urls = publicUrls()
    const code = String(req.query.code || '').trim()
    const state = String(req.query.state || '').trim()
    const error = String(req.query.error || '').trim()
    const errorReason = String(req.query.error_reason || '').trim()
    const errorDescription = String(req.query.error_description || '').trim()

    if (error) {
      pushOauthEvent({
        kind: 'oauth_error',
        error,
        errorReason,
        errorDescription,
      })
      pushEvent({
        type: 'raw_webhook',
        messageText: `Instagram OAuth error: ${error}`,
        payload: { source: 'instagram_oauth', error, errorReason, errorDescription },
      })
      return res.status(400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Instagram Login failed</h1>
  <p>${errorDescription || errorReason || error}</p>
  <p><a href="/">Back to lab</a></p>
</body></html>`)
    }

    if (!code) {
      return res.status(400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Missing code</h1>
  <p>Meta did not return an authorization code.</p>
</body></html>`)
    }

    if (state && state !== ig.oauthState) {
      pushOauthEvent({ kind: 'state_mismatch', state })
      return res.status(400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>State mismatch</h1>
  <p>OAuth state did not match. Copy the redirect URI into Meta and retry Login.</p>
</body></html>`)
    }

    if (!ig.appId || !ig.appSecret) {
      pushOauthEvent({ kind: 'missing_app_credentials', hasCode: true })
      return res.status(400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>App secret required</h1>
  <p>Code received. Save Meta App ID + App Secret on Integrations, then run Login again.</p>
  <pre style="white-space:pre-wrap;word-break:break-all">code=${code.slice(0, 12)}…</pre>
</body></html>`)
    }

    try {
      const short = await exchangeInstagramCode(code, urls.oauthRedirectUri)
      if (!short.ok) {
        pushOauthEvent({
          kind: 'token_exchange_failed',
          status: short.status,
          body: short.body,
        })
        return res.status(short.status).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Token exchange failed</h1>
  <pre>${JSON.stringify(short.body, null, 2)}</pre>
</body></html>`)
      }

      const shortToken =
        short.body?.access_token ||
        (Array.isArray(short.body?.data) ? short.body.data[0]?.access_token : null)
      const userId =
        short.body?.user_id ||
        (Array.isArray(short.body?.data) ? short.body.data[0]?.user_id : null)

      let longLived = null
      if (shortToken && ig.appSecret) {
        const ll = await exchangeLongLivedIgToken(shortToken)
        if (ll.ok && ll.body?.access_token) {
          longLived = ll.body
          ig.accessToken = String(ll.body.access_token)
        } else {
          ig.accessToken = String(shortToken)
          pushOauthEvent({ kind: 'long_lived_failed', body: ll.body })
        }
      }

      if (userId) {
        ig.igUserId = String(userId)
      }

      connectedAt = nowIso()
      try {
        const me = await fetch(
          `${graphInstagramUrl('/me')}?fields=id,username,name,account_type&access_token=${encodeURIComponent(ig.accessToken)}`,
        )
        const meBody = await me.json()
        if (me.ok) {
          connectedAccount = meBody
          if (meBody?.id) ig.igUserId = String(meBody.id)
        }
      } catch {
        /* ignore profile fetch */
      }

      pushOauthEvent({
        kind: 'oauth_success',
        userId: ig.igUserId,
        longLived: Boolean(longLived),
      })
      pushEvent({
        type: 'raw_webhook',
        messageText: 'Instagram Login OAuth success',
        payload: {
          source: 'instagram_oauth',
          igUserId: ig.igUserId,
          username: connectedAccount?.username || null,
          longLived: Boolean(longLived),
        },
      })
      broadcastSse({ kind: 'instagram_connection', connected: true, connectedAt })

      return res.type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Instagram Login OK</h1>
  <p>Token stored in lab memory. Open Integrations to see @${connectedAccount?.username || ig.igUserId || 'account'}.</p>
  <p><a href="/">Back to lab</a></p>
</body></html>`)
    } catch (err) {
      pushOauthEvent({
        kind: 'oauth_exception',
        error: err instanceof Error ? err.message : String(err),
      })
      return res.status(500).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>OAuth exception</h1>
  <p>${err instanceof Error ? err.message : 'Unknown error'}</p>
</body></html>`)
    }
  })

  app.get('/auth/facebook/callback', async (req, res) => {
    const urls = publicUrls()
    const code = String(req.query.code || '').trim()
    const error = String(req.query.error || '').trim()
    if (error) {
      pushOauthEvent({ kind: 'facebook_oauth_error', error })
      return res.status(400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Facebook Login failed</h1>
  <p>${error}</p>
</body></html>`)
    }
    if (!code) {
      return res.status(400).send('Missing code')
    }
    if (!ig.appId || !ig.appSecret) {
      return res.status(400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>App credentials required</h1>
  <p>Save Meta App ID + Secret, then retry Facebook Login.</p>
</body></html>`)
    }
    try {
      const token = await exchangeFacebookCode(code, urls.facebookLoginRedirectUri)
      if (!token.ok || !token.body?.access_token) {
        pushOauthEvent({ kind: 'facebook_token_failed', body: token.body })
        return res.status(token.status || 400).type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Facebook token exchange failed</h1>
  <pre>${JSON.stringify(token.body, null, 2)}</pre>
</body></html>`)
      }
      ig.accessToken = String(token.body.access_token)
      connectedAt = nowIso()
      pushOauthEvent({ kind: 'facebook_oauth_success' })
      pushEvent({
        type: 'raw_webhook',
        messageText: 'Facebook Login OAuth success (use for Page / IG Messaging tokens)',
        payload: { source: 'facebook_oauth' },
      })
      return res.type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Facebook Login OK</h1>
  <p>User token stored. You may still need a Page token + IG User ID for Messaging.</p>
  <p><a href="/">Back to lab</a></p>
</body></html>`)
    } catch (err) {
      return res.status(500).send(err instanceof Error ? err.message : 'Facebook OAuth failed')
    }
  })

  app.post('/auth/instagram/deauthorize', (req, res) => {
    const signed = String(req.body?.signed_request || req.query.signed_request || '')
    const parsed = parseSignedRequest(signed, ig.appSecret)
    pushPrivacyEvent({
      kind: 'deauthorize',
      ok: parsed.ok,
      userId: parsed.data?.user_id || null,
      signatureVerified: parsed.signatureVerified || false,
      error: parsed.error || null,
    })
    pushEvent({
      type: 'raw_webhook',
      messageText: 'Instagram / Facebook deauthorize callback',
      payload: {
        source: 'instagram_deauthorize',
        userId: parsed.data?.user_id || null,
        ok: parsed.ok,
      },
    })
    // Meta expects 200; clear local token if same user
    if (parsed.ok && parsed.data?.user_id && String(parsed.data.user_id) === String(ig.igUserId)) {
      ig.accessToken = ''
      connectedAt = null
      connectedAccount = null
      broadcastSse({ kind: 'instagram_connection', connected: false, connectedAt: null })
    }
    res.status(200).json({ ok: true })
  })

  app.post('/auth/instagram/data-deletion', (req, res) => {
    const signed = String(req.body?.signed_request || req.query.signed_request || '')
    const parsed = parseSignedRequest(signed, ig.appSecret)
    const confirmationCode = `igdel_${crypto.randomBytes(8).toString('hex')}`
    const urls = publicUrls()
    const statusUrl = `${urls.publicBaseUrl}/auth/instagram/data-deletion/status?code=${confirmationCode}`

    pushPrivacyEvent({
      kind: 'data_deletion',
      ok: parsed.ok,
      userId: parsed.data?.user_id || null,
      confirmationCode,
      signatureVerified: parsed.signatureVerified || false,
      error: parsed.error || null,
    })
    pushEvent({
      type: 'raw_webhook',
      messageText: 'Instagram data deletion request',
      payload: {
        source: 'instagram_data_deletion',
        userId: parsed.data?.user_id || null,
        confirmationCode,
      },
    })

    // Meta expects JSON with url + confirmation_code
    res.status(200).json({
      url: statusUrl,
      confirmation_code: confirmationCode,
    })
  })

  app.get('/auth/instagram/data-deletion/status', (req, res) => {
    const code = String(req.query.code || '')
    const match = privacyEvents.find(
      (e) => e.kind === 'data_deletion' && e.confirmationCode === code,
    )
    res.type('html').send(`<!doctype html>
<html><body style="font-family:system-ui;padding:2rem">
  <h1>Data deletion status</h1>
  <p>Confirmation code: <code>${code || '(none)'}</code></p>
  <p>Status: ${match ? 'Received by WhatsApp Cloud Lab (playground – no production user data stored).' : 'Unknown code'}</p>
</body></html>`)
  })

  app.get('/webhooks/instagram', (req, res) => {
    const mode = String(req.query['hub.mode'] || '')
    const token = String(req.query['hub.verify_token'] || '')
    const challenge = String(req.query['hub.challenge'] || '')

    if (mode === 'subscribe' && token && token === ig.verifyToken) {
      webhookVerifiedAt = nowIso()
      pushEvent({
        type: 'webhook_verification',
        messageText: 'Instagram webhook verified by Meta',
        payload: { channel: 'instagram', mode, challengeReturned: true },
      })
      broadcastSse({ kind: 'instagram_health', webhookVerifiedAt })
      return res.status(200).send(challenge)
    }

    console.warn('[instagram webhook] verification failed', {
      mode,
      tokenMatched: token === ig.verifyToken,
    })
    return res.sendStatus(403)
  })

  app.post('/webhooks/instagram', (req, res) => {
    res.sendStatus(200)
    webhookPostsReceived += 1
    try {
      const body = req.body
      console.log('[instagram webhook] POST', {
        object: body?.object || null,
        entryCount: Array.isArray(body?.entry) ? body.entry.length : 0,
        totalPosts: webhookPostsReceived,
      })
      pushEvent({
        type: 'raw_webhook',
        payload: body,
        messageText: `Instagram webhook POST (${body?.object || 'unknown'})`,
      })
      parseInstagramWebhook(body)
    } catch (err) {
      console.error(
        '[instagram webhook] parse error',
        err instanceof Error ? err.message : err,
      )
    }
  })

  return { safeConfig }
}
