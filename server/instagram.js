/**
 * Instagram Messaging API (Meta Graph) playground helpers + Express routes.
 * Mirrors WhatsApp connect / webhook / send for local Meta testing.
 */

function nowIso() {
  return new Date().toISOString()
}

function maskToken(token) {
  if (!token) return null
  if (token.length <= 10) return '••••••••'
  return `${token.slice(0, 4)}…${token.slice(-4)}`
}

/**
 * @param {object} deps
 * @param {(event: object) => void} deps.pushEvent
 * @param {(data: object) => void} deps.broadcastSse
 * @param {() => string} deps.getPublicBaseUrl
 */
export function registerInstagramRoutes(app, deps) {
  const { pushEvent, broadcastSse, getPublicBaseUrl } = deps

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

  function graphUrl(pathname) {
    const version = ig.apiVersion.replace(/^\/+|\/+$/g, '')
    return `https://graph.facebook.com/${version}${pathname}`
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
    const configured = Boolean(ig.accessToken && ig.igUserId)
    const base = getPublicBaseUrl().replace(/\/$/, '')
    return {
      apiVersion: ig.apiVersion,
      igUserId: ig.igUserId || null,
      pageId: ig.pageId || null,
      testRecipientIgsid: ig.testRecipientIgsid || null,
      verifyToken: ig.verifyToken,
      publicBaseUrl: base,
      callbackUrl: `${base}/webhooks/instagram`,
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

  app.get('/api/instagram/config', (_req, res) => {
    res.json(safeConfig())
  })

  app.post('/api/instagram/config', (req, res) => {
    applyBody(req.body || {})
    pushEvent({
      type: 'raw_webhook',
      messageText: 'Instagram configuration updated (token never logged)',
      payload: {
        source: 'instagram_config_update',
        igUserId: ig.igUserId || null,
        hasAccessToken: Boolean(ig.accessToken),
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
    res.json({
      ok: true,
      connected: Boolean(ig.accessToken && ig.igUserId),
      webhookVerifiedAt,
      webhookPostsReceived,
      messagesSent,
      messagesReceived,
      callbackUrl: safeConfig().callbackUrl,
    })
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
