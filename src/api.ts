const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') || ''

/** Public API origin for Meta webhooks / OAuth (preferred over the Static Site origin). */
export function apiPublicOrigin() {
  if (API_BASE) {
    try {
      return new URL(API_BASE).origin.replace(/\/$/, '')
    } catch {
      return API_BASE.replace(/\/$/, '')
    }
  }
  return ''
}

/** Tell the API which public origin Meta should call (API host when split). */
function labPublicOrigin() {
  const fromEnv = apiPublicOrigin()
  if (fromEnv) return fromEnv
  if (typeof window === 'undefined' || !window.location?.origin) return ''
  return window.location.origin.replace(/\/$/, '')
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const origin = labPublicOrigin()
  const headers = new Headers(init?.headers || {})
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  if (origin) headers.set('X-Lab-Public-Origin', origin)

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  })

  const text = await response.text()
  const contentType = response.headers.get('content-type') || ''
  const looksHtml =
    contentType.includes('text/html') || /^\s*<(!doctype|html|head|body)\b/i.test(text || '')

  if (looksHtml) {
    throw new Error(
      response.status === 404 || !response.ok
        ? `API route missing (${response.status} ${path}). On Render use a Web Service (not Static Site) so Express serves /api and /webhooks.`
        : `Got HTML instead of JSON from ${path}. Redeploy as a Render Web Service with start command: npm start`,
    )
  }

  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    throw new Error(
      `Invalid JSON from ${path} (${response.status}). Body starts with: ${String(text || '').slice(0, 80)}`,
    )
  }

  if (!response.ok) {
    const err = data as { error?: string } | null
    throw new Error(err?.error || `Request failed (${response.status})`)
  }

  if (data === null || typeof data !== 'object') {
    throw new Error(`Empty or invalid JSON from ${path}`)
  }

  return data as T
}

export type InstagramSafeConfig = {
  apiVersion: string
  igUserId: string | null
  pageId: string | null
  testRecipientIgsid: string | null
  verifyToken: string
  verifyTokenMasked?: string | null
  publicBaseUrl: string
  callbackUrl: string
  webhookCallbackUrl?: string
  oauthRedirectUri?: string
  oauthRedirectOverride?: string
  facebookLoginRedirectUri?: string
  deauthorizeCallbackUrl?: string
  dataDeletionRequestUrl?: string
  loginStartUrl?: string
  loginMode?: 'unified' | 'instagram_login'
  configId?: string | null
  instagramLoginUrl?: string | null
  facebookLoginDialogUrl?: string | null
  unifiedLoginUrl?: string | null
  primaryLoginUrl?: string | null
  scopes?: string
  appId?: string | null
  hasAppSecret?: boolean
  appSecretMasked?: string | null
  oauthState?: string
  hasAccessToken: boolean
  accessTokenMasked: string | null
  connected: boolean
  connectionStatus?: 'disconnected' | 'connected' | 'expired' | 'expiring_soon'
  connectedAt: string | null
  tokenExpiresAt?: string | null
  tokenType?: 'short' | 'long' | null
  username: string | null
  name: string | null
  accountType?: string | null
  profilePictureUrl?: string | null
  webhookVerifiedAt: string | null
  webhookPostsReceived: number
  webhookPostsRejected?: number
  lastWebhookRejectReason?: string | null
  lastWebhookRejectAt?: string | null
  messagesSent: number
  messagesReceived: number
  availableWebhookFields?: string[]
  selectedWebhookFields?: string[]
  webhookSubscribed?: boolean | null
  webhookSubscribedAt?: string | null
  webhookSubscribeError?: string | null
  webhookSubscribedFields?: string[]
  recentOauthEvents?: Array<Record<string, unknown>>
  recentPrivacyEvents?: Array<Record<string, unknown>>
  recentWebhookEvents?: Array<Record<string, unknown>>
  signatureVerificationRequired?: boolean
}

export type SafeConfig = {
  apiVersion: string
  phoneNumberId: string | null
  businessAccountId: string | null
  testRecipient: string | null
  verifyToken: string
  publicBaseUrl: string
  publicBaseUrlSource?: string
  callbackUrl: string
  instagramCallbackUrl?: string
  instagram?: InstagramSafeConfig
  hasAccessToken: boolean
  accessTokenMasked: string | null
  webhookVerifiedAt: string | null
  messagesSent: number
  messagesReceived: number
  configured: boolean
  connected: boolean
  connectedAt: string | null
  displayPhoneNumber: string | null
  verifiedName: string | null
  wabaSubscribed: boolean | null
  wabaSubscribedAt: string | null
  wabaSubscribeError: string | null
  webhookPostsReceived: number
  hasGroqApiKey: boolean
  groqApiKeyMasked: string | null
  groqModel: string
  groqWhisperModel?: string
  voiceTranscriptionReady?: boolean
  sttProvider?: 'groq' | 'inworld'
  inworldSttModel?: string
  ttsModel?: string
  ttsVoice?: string
  ttsVoices?: string[]
  /** local = Piper, groq = Orpheus, inworld = Inworld TTS, auto = Piper then Orpheus then gTTS */
  ttsProvider?: 'auto' | 'local' | 'groq' | 'inworld'
  inworldVoiceId?: string
  inworldTtsModel?: string
  inworldTtsVoices?: string[]
  responseMode?: 'text' | 'voice' | 'both'
  voiceReplyReady?: boolean
  piperReady?: boolean
  lastTtsError?: string | null
  lastTtsErrorAt?: string | null
  ttsNeedsTermsAcceptance?: boolean
  orpheusTermsUrl?: string
  hasGeminiApiKey: boolean
  geminiApiKeyMasked: string | null
  geminiModel: string
  hasInworldApiKey?: boolean
  inworldApiKeyMasked?: string | null
  inworldModel?: string
  aiProvider: 'groq' | 'gemini' | 'ollama' | 'inworld'
  ollamaBaseUrl?: string
  ollamaModel?: string
  autoReplyEnabled: boolean
  knowledgeDocument: string
  knowledgeDocumentChars: number
  autoReplyReady: boolean
  conversationCount: number
  memoryMessagesTotal: number
  memoryPersisted: boolean
  memoryMaxMessagesPerChat: number
  slotaniApiBase?: string
  slotaniCfAccessConfigured?: boolean
  slotaniToolsEnabled?: boolean
}

export type ConversationSummary = {
  phone: string
  lastText: string | null
  lastAt: string | null
  count: number
  memoryCount?: number
}

export type MemoryMessage = {
  role: 'user' | 'assistant'
  content: string
  timestamp: string
}

export type AiToolCallTrace = {
  name: string
  args: Record<string, unknown>
  ok: boolean
  error: string | null
  request: {
    method: string
    url: string
    path: string
    status: number
    durationMs: number
  } | null
  response: unknown
}

export type AiPipelineStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export type AiPipelineStep = {
  id: string
  label: string
  weight: number
  status: AiPipelineStepStatus
  detail?: string | null
  at?: string | null
}

export type AiActivityEntry = {
  id: string
  timestamp: string
  phone: string | null
  source: string
  provider: string | null
  question: string | null
  reply: string | null
  ok: boolean
  error: string | null
  toolCalls: AiToolCallTrace[]
  durationMs: number | null
  fallbackFrom?: string | null
  rateLimited?: boolean
  pending?: boolean
  steps?: AiPipelineStep[]
  progressPercent?: number
  currentStep?: string | null
  currentStepLabel?: string | null
  responseMode?: string | null
  delivery?: Record<string, unknown> | null
  /** True while Ollama (or similar) is still streaming tokens into `reply`. */
  streaming?: boolean
}

export type HealthResponse = {
  ok: boolean
  backend: string
  timestamp: string
  whatsappConfigured: boolean
  apiReachable: boolean
  apiError: string | null
  webhookVerifiedAt: string | null
  messagesSent: number
  messagesReceived: number
}

export type TranscriptionStatus = 'processing' | 'completed' | 'failed'

export type StoredEvent = {
  id: string
  type: string
  timestamp: string
  sender: string | null
  recipient: string | null
  messageId: string | null
  status: string | null
  messageText: string | null
  messageType: string | null
  direction: 'incoming' | 'outgoing' | null
  transcriptionStatus?: TranscriptionStatus | null
  /** Short-lived server clip id for Chat playback (`/api/whatsapp/audio/:id`) */
  audioClipId?: string | null
  payload: unknown
}

export type EventsResponse = {
  events: StoredEvent[]
  messagesSent: number
  messagesReceived: number
  webhookVerifiedAt: string | null
  source: string
}

export type ConfigUpdate = {
  apiVersion?: string
  accessToken?: string
  phoneNumberId?: string
  businessAccountId?: string
  verifyToken?: string
  testRecipient?: string
  publicBaseUrl?: string
}

export type PlaygroundCustomEntry = { key: string; value: string }

export type PlaygroundSettingsSafe = {
  metaAppId: string | null
  hasMetaAppSecret: boolean
  metaAppSecretMasked: string | null
  facebookLoginConfigId?: string | null
  instagramOauthScopes: string
  publicBaseUrl?: string | null
  notes: string
  custom: Record<string, string>
  customEntries: PlaygroundCustomEntry[]
  updatedAt: string | null
  file: string
  source: string
}

export type PlaygroundSettingsUpdate = {
  metaAppId?: string
  metaAppSecret?: string
  facebookLoginConfigId?: string
  instagramOauthScopes?: string
  publicBaseUrl?: string
  notes?: string
  custom?: Record<string, string>
  customEntries?: PlaygroundCustomEntry[]
}

export const api = {
  health: () => request<HealthResponse>('/api/whatsapp/health'),
  getConfig: () => request<SafeConfig>('/api/whatsapp/config'),
  saveConfig: (body: ConfigUpdate) =>
    request<{ ok: boolean; config: SafeConfig }>('/api/whatsapp/config', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  testConnection: () =>
    request<{ ok: boolean; phone?: unknown; error?: string; meta?: unknown; config?: SafeConfig }>(
      '/api/whatsapp/test-connection',
      { method: 'POST', body: '{}' },
    ),
  connect: (body: ConfigUpdate) =>
    request<{
      ok: boolean
      connected?: boolean
      phone?: unknown
      error?: string
      meta?: unknown
      config: SafeConfig
    }>('/api/whatsapp/connect', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  disconnect: () =>
    request<{ ok: boolean; connected: boolean; config: SafeConfig }>('/api/whatsapp/disconnect', {
      method: 'POST',
      body: '{}',
    }),
  getPlaygroundSettings: () =>
    request<{ ok: boolean; settings: PlaygroundSettingsSafe }>('/api/playground/settings'),
  savePlaygroundSettings: (body: PlaygroundSettingsUpdate) =>
    request<{
      ok: boolean
      settings: PlaygroundSettingsSafe
      config?: SafeConfig
      instagram?: InstagramSafeConfig
    }>('/api/playground/settings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  setPublicBaseUrl: (publicBaseUrl: string, allowLocal = false) =>
    request<{
      ok: boolean
      publicBaseUrl?: string
      error?: string
      config?: SafeConfig
      settings?: PlaygroundSettingsSafe
    }>('/api/lab/public-base', {
      method: 'POST',
      body: JSON.stringify({ publicBaseUrl, allowLocal }),
    }),
  getInstagramConfig: () => request<InstagramSafeConfig>('/api/instagram/config'),
  connectInstagram: (body: {
    accessToken?: string
    igUserId?: string
    pageId?: string
    apiVersion?: string
    testRecipientIgsid?: string
    verifyToken?: string
    appId?: string
    appSecret?: string
    scopes?: string
  }) =>
    request<{
      ok: boolean
      connected?: boolean
      account?: unknown
      error?: string
      meta?: unknown
      config: InstagramSafeConfig
    }>('/api/instagram/connect', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  saveInstagramConfig: (body: {
    appId?: string
    appSecret?: string
    scopes?: string
    verifyToken?: string
    igUserId?: string
    pageId?: string
    apiVersion?: string
    testRecipientIgsid?: string
    accessToken?: string
    oauthRedirectUri?: string
    selectedWebhookFields?: string[]
  }) =>
    request<{ ok: boolean; config: InstagramSafeConfig }>('/api/instagram/config', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  generateInstagramLoginUrl: () =>
    request<{
      ok: boolean
      loginUrl?: string
      redirectUri?: string
      state?: string
      scopes?: string
      error?: string
      config?: InstagramSafeConfig
    }>('/api/instagram/oauth/login-url', { method: 'POST', body: '{}' }),
  regenerateInstagramVerifyToken: () =>
    request<{ ok: boolean; verifyToken?: string; config: InstagramSafeConfig }>(
      '/api/instagram/verify-token/regenerate',
      { method: 'POST', body: '{}' },
    ),
  refreshInstagramToken: () =>
    request<{
      ok: boolean
      expiresAt?: string | null
      error?: string
      config?: InstagramSafeConfig
    }>('/api/instagram/token/refresh', { method: 'POST', body: '{}' }),
  checkInstagramWebhookSubscription: () =>
    request<{
      ok: boolean
      subscribed?: boolean
      fields?: string[]
      error?: string
      config?: InstagramSafeConfig
    }>('/api/instagram/subscribe-webhooks'),
  subscribeInstagramWebhooks: (body?: { selectedWebhookFields?: string[] }) =>
    request<{
      ok: boolean
      subscribed?: boolean
      fields?: string[]
      note?: string
      error?: string
      config?: InstagramSafeConfig
    }>('/api/instagram/subscribe-webhooks', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  disconnectInstagram: () =>
    request<{ ok: boolean; connected: boolean; config: InstagramSafeConfig }>(
      '/api/instagram/disconnect',
      { method: 'POST', body: '{}' },
    ),
  testInstagramConnection: () =>
    request<{
      ok: boolean
      account?: unknown
      error?: string
      meta?: unknown
      config?: InstagramSafeConfig
    }>('/api/instagram/test-connection', { method: 'POST', body: '{}' }),
  sendInstagram: (body: { to?: string; text?: string }) =>
    request<{
      ok: boolean
      messageId?: string | null
      meta?: unknown
      error?: string
      config?: InstagramSafeConfig
    }>('/api/instagram/send', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  simulateInstagramInbound: (body?: { senderId?: string; text?: string }) =>
    request<{
      ok: boolean
      simulated?: boolean
      senderId?: string
      text?: string
      messageId?: string
      note?: string
      error?: string
      config?: InstagramSafeConfig
    }>('/api/instagram/simulate-inbound', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  simulateWhatsAppInbound: (body?: { from?: string; phone?: string; text?: string }) =>
    request<{
      ok: boolean
      simulated?: boolean
      from?: string
      text?: string
      messageId?: string
      note?: string
      error?: string
      autoReplyEnabled?: boolean
      whatsappConfigured?: boolean
    }>('/api/whatsapp/simulate-inbound', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  checkWebhookSubscription: () =>
    request<{
      ok: boolean
      subscribed?: boolean
      apps?: unknown
      error?: string
      config: SafeConfig
    }>('/api/whatsapp/subscribe-webhooks'),
  subscribeWebhooks: () =>
    request<{
      ok: boolean
      error?: string
      note?: string
      config: SafeConfig
    }>('/api/whatsapp/subscribe-webhooks', {
      method: 'POST',
      body: '{}',
    }),
  send: (body: { to?: string; text?: string; type?: 'text' | 'template' }) =>
    request<{
      ok: boolean
      messageId?: string | null
      meta?: unknown
      error?: string
      source?: string
    }>('/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  events: (limit = 100) => request<EventsResponse>(`/api/whatsapp/events?limit=${limit}`),
  saveAutoReply: (body: {
    knowledgeDocument?: string
    autoReplyEnabled?: boolean
    aiProvider?: 'groq' | 'gemini' | 'ollama' | 'inworld'
    groqModel?: string
    groqApiKey?: string
    geminiModel?: string
    geminiApiKey?: string
    ollamaBaseUrl?: string
    ollamaModel?: string
    inworldModel?: string
    inworldApiKey?: string
    inworldVoiceId?: string
    inworldTtsModel?: string
    responseMode?: 'text' | 'voice' | 'both'
    ttsProvider?: 'auto' | 'local' | 'groq' | 'inworld'
    sttProvider?: 'groq' | 'inworld'
    ttsVoice?: string
    ttsModel?: string
  }) =>
    request<{ ok: boolean; config: SafeConfig }>('/api/auto-reply', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  testAutoReply: (question: string, phone?: string) =>
    request<{
      ok: boolean
      reply?: string
      error?: string
      note?: string
      provider?: string
      toolCalls?: AiToolCallTrace[]
      activityId?: string
    }>('/api/auto-reply/test', {
      method: 'POST',
      body: JSON.stringify({ question, phone }),
    }),
  testTts: (text?: string, voice?: string, provider?: 'auto' | 'local' | 'groq' | 'inworld') =>
    request<{
      ok: boolean
      error?: string
      needsTermsAcceptance?: boolean
      orpheusTermsUrl?: string
      audioClipId?: string | null
      provider?: string
      model?: string
      voice?: string
      chunks?: number
      durationMs?: number
      config?: SafeConfig
    }>('/api/auto-reply/test-tts', {
      method: 'POST',
      body: JSON.stringify({ text, voice, provider }),
    }),
  aiActivity: (limit = 40) =>
    request<{ ok: boolean; activities: AiActivityEntry[]; tools: string[] }>(
      `/api/ai-activity?limit=${limit}`,
    ),
  clearAiActivity: () =>
    request<{ ok: boolean; activities: AiActivityEntry[] }>('/api/ai-activity', {
      method: 'DELETE',
    }),
  conversations: () =>
    request<{ conversations: ConversationSummary[]; source: string }>(
      '/api/whatsapp/conversations',
    ),
  getMemory: (phone: string) =>
    request<{
      ok: boolean
      phone: string
      count: number
      max: number
      persisted: boolean
      messages: MemoryMessage[]
    }>(`/api/whatsapp/memory/${encodeURIComponent(phone)}`),
  clearMemory: (phone: string) =>
    request<{ ok: boolean; phone: string; cleared: boolean; config?: SafeConfig }>(
      `/api/whatsapp/memory/${encodeURIComponent(phone)}`,
      { method: 'DELETE' },
    ),
}

export function openEventStream(onMessage: (data: unknown) => void): () => void {
  const url = `${API_BASE}/api/whatsapp/events/stream`
  const source = new EventSource(url)

  source.onmessage = (event) => {
    try {
      onMessage(JSON.parse(event.data))
    } catch {
      // ignore malformed frames
    }
  }

  return () => source.close()
}
