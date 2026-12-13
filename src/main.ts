import './style.css'
import {
  api,
  apiPublicOrigin,
  openEventStream,
  type AiActivityEntry,
  type ConversationSummary,
  type HealthResponse,
  type InstagramSafeConfig,
  type PlaygroundCustomEntry,
  type PlaygroundSettingsSafe,
  type SafeConfig,
  type StoredEvent,
} from './api'

type Section =
  | 'overview'
  | 'playground'
  | 'instagram'
  | 'integrations'
  | 'autoReply'
  | 'aiActivity'
  | 'config'
  | 'send'
  | 'messages'
  | 'events'
  | 'webhook'

const SECTION_META: Record<Section, { title: string; subtitle: string }> = {
  overview: {
    title: 'Overview',
    subtitle: 'Connection status and recent activity from your local Meta playground.',
  },
  playground: {
    title: 'Playground settings',
    subtitle: 'Meta App ID, secrets, public site domain, and custom lab options. Saved on disk - not in .env.',
  },
  instagram: {
    title: 'Instagram',
    subtitle:
      'API setup with Instagram login: Business Login, webhooks, subscribe fields, and messaging test.',
  },
  integrations: {
    title: 'WhatsApp',
    subtitle: 'WhatsApp Cloud API connect, webhook callback, and test send.',
  },
  autoReply: {
    title: 'Auto-reply',
    subtitle: 'Knowledge + AI provider. Booking questions call live Slotani QA public APIs.',
  },
  aiActivity: {
    title: 'AI activity',
    subtitle: 'See each AI question, Slotani API call, API response, and final WhatsApp reply.',
  },
  config: {
    title: 'API configuration',
    subtitle: 'Credentials stay on the Express server. The browser never holds the access token.',
  },
  send: {
    title: 'Send message',
    subtitle: 'Calls Meta WhatsApp Cloud API through the local backend.',
  },
  messages: {
    title: 'Chat',
    subtitle: 'WhatsApp or Instagram threads from Meta sends and webhook receives.',
  },
  events: {
    title: 'Webhook events',
    subtitle: 'Live log of verification, messages, and delivery statuses.',
  },
  webhook: {
    title: 'Webhook setup',
    subtitle: 'Point Meta at your public HTTPS domain so inbound messages reach this lab.',
  },
}

const state = {
  section: 'overview' as Section,
  config: null as SafeConfig | null,
  playground: null as PlaygroundSettingsSafe | null,
  health: null as HealthResponse | null,
  events: [] as StoredEvent[],
  conversations: [] as ConversationSummary[],
  waConversations: [] as ConversationSummary[],
  aiActivities: [] as AiActivityEntry[],
  aiTools: [] as string[],
  selectedAiActivityId: '' as string,
  selectedChatPhone: '' as string,
  chatChannel: 'whatsapp' as 'whatsapp' | 'instagram',
  selectedMemoryCount: 0,
  loading: false,
  showConnectForm: false,
  showIgConnectForm: false,
  toastTimer: 0 as number | ReturnType<typeof setTimeout>,
}

function normalizePhone(value: string | null | undefined) {
  return String(value || '').replace(/\D/g, '')
}

const app = document.querySelector<HTMLDivElement>('#app')!

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function isLocalHostOrigin(origin: string) {
  try {
    const host = new URL(origin).hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '::1'
  } catch {
    return /^(https?:\/\/)?(localhost|127\.0\.0\.1|::1)(:\d+)?$/i.test(origin)
  }
}

/** Prefer API host (VITE_API_BASE) for Meta callback/OAuth URLs when UI is hosted separately. */
function hostedOrigin(serverUrl?: string | null) {
  const apiHost = apiPublicOrigin()
  const browser = (typeof window !== 'undefined' ? window.location.origin : '').replace(/\/$/, '')
  const server = String(serverUrl || '').replace(/\/$/, '')
  const saved = String(state.playground?.publicBaseUrl || '').replace(/\/$/, '')
  if (apiHost && !isLocalHostOrigin(apiHost)) return apiHost
  if (server && !isLocalHostOrigin(server)) return server
  if (saved && !isLocalHostOrigin(saved)) return saved
  if (browser && !isLocalHostOrigin(browser)) return browser
  return apiHost || server || saved || browser || 'http://localhost:3001'
}

function labPath(pathname: string, serverUrl?: string | null) {
  const base = hostedOrigin(serverUrl)
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`
  return `${base}${path}`
}

function copyRow(label: string, value: string, hint = '') {
  return `
    <div class="meta-url-row">
      <div class="meta-url-label">
        <span class="stat-label">${escapeHtml(label)}</span>
        ${hint ? `<span class="empty meta-url-hint">${escapeHtml(hint)}</span>` : ''}
      </div>
      <div class="copy-row">
        <code class="mono">${escapeHtml(value || '(empty)')}</code>
        <button class="btn" type="button" data-copy="${escapeHtml(value)}" data-label="${escapeHtml(label)}" ${value ? '' : 'disabled'}>Copy</button>
      </div>
    </div>
  `
}

async function syncHostedOriginFromBrowser() {
  const origin = hostedOrigin(state.config?.publicBaseUrl)
  if (!origin || isLocalHostOrigin(origin)) return
  try {
    const result = await api.setPublicBaseUrl(origin)
    if (result.config) state.config = result.config
    if (result.settings) state.playground = result.settings
  } catch {
    /* API may be down until Web Service is deployed */
  }
}

function formatTime(iso: string | null | undefined) {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString()
}

function formatChatTime(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function eventChannel(event: StoredEvent): 'whatsapp' | 'instagram' {
  const payload = event.payload as { channel?: string } | null
  if (payload?.channel === 'instagram') return 'instagram'
  return 'whatsapp'
}

function contactIdForEvent(
  event: StoredEvent,
  channel: 'whatsapp' | 'instagram' = state.chatChannel,
) {
  const raw =
    event.type === 'incoming_message' || event.direction === 'incoming'
      ? event.sender
      : event.recipient
  if (channel === 'instagram') return String(raw || '').trim()
  return normalizePhone(raw)
}

function peerPhoneFromEvents(events: StoredEvent[]) {
  for (const event of events) {
    if (eventChannel(event) !== 'whatsapp') continue
    if (event.type === 'incoming_message' && event.sender) return normalizePhone(event.sender)
    if (event.type === 'outgoing_message' && event.recipient) return normalizePhone(event.recipient)
  }
  return normalizePhone(state.config?.testRecipient) || null
}

function buildConversationsFromEvents(
  events: StoredEvent[],
  channel: 'whatsapp' | 'instagram' = state.chatChannel,
): ConversationSummary[] {
  const map = new Map<string, ConversationSummary>()
  for (const event of events) {
    if (event.type !== 'incoming_message' && event.type !== 'outgoing_message') continue
    if (eventChannel(event) !== channel) continue
    const phone = contactIdForEvent(event, channel)
    if (!phone) continue
    const current = map.get(phone) || {
      phone,
      lastText: null,
      lastAt: null,
      count: 0,
      memoryCount: 0,
    }
    current.count += 1
    if (!current.lastAt || event.timestamp >= current.lastAt) {
      current.lastAt = event.timestamp
      current.lastText = event.messageText
    }
    map.set(phone, current)
  }
  return [...map.values()].sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')))
}

function toast(message: string, kind: 'ok' | 'err' = 'ok') {
  const host = document.querySelector('.toast-host')
  if (!host) return
  const el = document.createElement('div')
  el.className = `toast${kind === 'err' ? ' err' : ''}`
  el.textContent = message
  host.appendChild(el)
  setTimeout(() => el.remove(), 4200)
}

function statusBadge(ok: boolean | null, okLabel: string, badLabel: string, pendingLabel = 'Unknown') {
  if (ok === true) return `<span class="badge ok">${escapeHtml(okLabel)}</span>`
  if (ok === false) return `<span class="badge err">${escapeHtml(badLabel)}</span>`
  return `<span class="badge warn">${escapeHtml(pendingLabel)}</span>`
}

function conversationEvents(
  events: StoredEvent[],
  phone?: string,
  channel: 'whatsapp' | 'instagram' = state.chatChannel,
) {
  const wanted =
    channel === 'instagram' ? String(phone || '').trim() : normalizePhone(phone)
  return events
    .filter((e) => {
      if (eventChannel(e) !== channel) return false
      if (
        !(
          e.type === 'incoming_message' ||
          e.type === 'outgoing_message' ||
          (e.direction === 'incoming' && e.messageText)
        )
      ) {
        return false
      }
      if (!wanted) return true
      return contactIdForEvent(e, channel) === wanted
    })
    .slice()
    .reverse()
}

function recentActivity(events: StoredEvent[]) {
  return events.slice(0, 8)
}

function eventPill(type: string) {
  if (type === 'status_failed' || type === 'api_error') return 'pill red'
  if (type.startsWith('status_') || type === 'webhook_verification') return 'pill'
  return 'pill gray'
}

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast(`Copied ${label}`)
  } catch {
    toast(`Could not copy ${label}`, 'err')
  }
}

function mergeEvent(event: StoredEvent) {
  if (state.events.some((e) => e.id === event.id)) return
  state.events = [event, ...state.events].slice(0, 500)
}

function upsertEvent(event: StoredEvent) {
  const idx = state.events.findIndex((e) => e.id === event.id)
  if (idx >= 0) {
    const next = state.events.slice()
    next[idx] = event
    state.events = next
    return
  }
  state.events = [event, ...state.events].slice(0, 500)
}

function voiceBubbleMeta(m: StoredEvent) {
  if (m.messageType !== 'audio') return ''
  const incoming = m.direction === 'incoming' || m.type === 'incoming_message'
  if (incoming) {
    const status =
      m.transcriptionStatus ||
      (m.payload as { transcription?: { status?: string } } | null)?.transcription?.status
    const statusLabel =
      status === 'processing'
        ? 'Processing'
        : status === 'completed'
          ? 'Completed'
          : status === 'failed'
            ? 'Failed'
            : 'Voice'
    return `<span class="voice-pill">Voice · ${escapeHtml(statusLabel)}</span>`
  }
  const ttsStatus = (m.payload as { tts?: { status?: string; voice?: string } } | null)?.tts?.status
  const voice = (m.payload as { tts?: { voice?: string } } | null)?.tts?.voice
  const label =
    ttsStatus === 'completed'
      ? `AI voice${voice ? ` · ${voice}` : ''}`
      : 'AI voice'
  return `<span class="voice-pill out">${escapeHtml(label)}</span>`
}

function renderShell() {
  const meta = SECTION_META[state.section]
  app.innerHTML = `
    <div class="scrim" data-action="close-nav"></div>
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <div class="brand">
          <strong>WhatsApp Cloud Lab</strong>
          <span>Local Meta API playground</span>
        </div>
        <nav class="nav">
          ${navButton('overview', 'Overview')}
          ${navButton('playground', 'Playground settings')}
          ${navButton('instagram', 'Instagram')}
          ${navButton('integrations', 'WhatsApp')}
          ${navButton('autoReply', 'Auto-reply')}
          ${navButton('aiActivity', 'AI activity')}
          ${navButton('config', 'API configuration')}
          ${navButton('send', 'Send message')}
          ${navButton('messages', 'Chat')}
          ${navButton('events', 'Webhook events')}
          ${navButton('webhook', 'Webhook setup')}
        </nav>
        <div class="sidebar-foot">
          Playground settings persist on disk.<br />
          Tokens stay on the server.
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <div class="row">
            <button class="mobile-nav-toggle" type="button" data-action="open-nav">Menu</button>
            <div>
              <h1>${escapeHtml(meta.title)}</h1>
              <p>${escapeHtml(meta.subtitle)}</p>
            </div>
          </div>
          <button class="btn" type="button" data-action="refresh" ${state.loading ? 'disabled' : ''}>
            ${state.loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </header>
        <div class="content" id="content"></div>
      </div>
    </div>
    <div class="toast-host"></div>
  `

  renderSection()
  bindShell()
}

function navButton(id: Section, label: string) {
  return `<button class="nav-btn${state.section === id ? ' active' : ''}" type="button" data-nav="${id}">${label}</button>`
}

function bindShell() {
  app.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.section = btn.dataset.nav as Section
      closeNav()
      renderShell()
    })
  })

  app.querySelector('[data-action="refresh"]')?.addEventListener('click', () => {
    void refreshAll(true)
  })
  app.querySelector('[data-action="open-nav"]')?.addEventListener('click', openNav)
  app.querySelector('[data-action="close-nav"]')?.addEventListener('click', closeNav)
}

function openNav() {
  document.getElementById('sidebar')?.classList.add('open')
  document.querySelector('.scrim')?.classList.add('show')
}

function closeNav() {
  document.getElementById('sidebar')?.classList.remove('open')
  document.querySelector('.scrim')?.classList.remove('show')
}

function renderSection() {
  const content = document.getElementById('content')
  if (!content) return

  switch (state.section) {
    case 'overview':
      content.innerHTML = renderOverview()
      bindOverview()
      break
    case 'playground':
      content.innerHTML = renderPlayground()
      bindPlayground()
      break
    case 'instagram':
      content.innerHTML = renderInstagram()
      bindInstagram()
      break
    case 'integrations':
      content.innerHTML = renderIntegrations()
      bindIntegrations()
      break
    case 'autoReply':
      content.innerHTML = renderAutoReply()
      bindAutoReply()
      break
    case 'aiActivity':
      // Paint from in-memory state immediately (needed for live Ollama token SSE).
      // Only show a loading flash when we have nothing yet.
      if (state.aiActivities.length) {
        paintAiActivity()
        void refreshAiActivity().then(() => {
          if (state.section === 'aiActivity') paintAiActivity()
        })
      } else {
        content.innerHTML = `
          <div class="card">
            <h2>AI activity</h2>
            <p class="empty">Loading activity…</p>
          </div>
        `
        void refreshAiActivity().finally(() => {
          if (state.section === 'aiActivity') paintAiActivity()
        })
      }
      break
    case 'config':
      content.innerHTML = renderConfig()
      bindConfig()
      break
    case 'send':
      content.innerHTML = renderSend()
      bindSend()
      break
    case 'messages':
      content.innerHTML = renderMessages()
      bindChat()
      break
    case 'events':
      content.innerHTML = renderEvents()
      break
    case 'webhook':
      content.innerHTML = renderWebhook()
      bindWebhook()
      break
  }
}

function bindOverview() {
  document.getElementById('goto-integrations')?.addEventListener('click', () => {
    state.section = 'integrations'
    state.showConnectForm = !(state.config?.connected)
    renderShell()
  })
  document.getElementById('goto-instagram')?.addEventListener('click', () => {
    state.section = 'instagram'
    renderShell()
  })
}

function renderPlayground() {
  const pg = state.playground
  const entries: PlaygroundCustomEntry[] =
    pg?.customEntries?.length
      ? pg.customEntries
      : Object.entries(pg?.custom || {}).map(([key, value]) => ({ key, value }))
  const rows =
    entries.length > 0
      ? entries
          .map(
            (row, index) => `
      <div class="custom-kv-row" data-custom-index="${index}">
        <input class="custom-key" name="customKey" value="${escapeHtml(row.key)}" placeholder="key" />
        <input class="custom-value" name="customValue" value="${escapeHtml(row.value)}" placeholder="value" />
        <button class="btn danger" type="button" data-action="remove-custom-row" aria-label="Remove">Remove</button>
      </div>
    `,
          )
          .join('')
      : `<p class="empty custom-kv-empty">No custom fields yet. Add keys for future lab options.</p>`

  return `
    <div class="playground-page">
      <section class="card">
        <div class="integrations-hero-top">
          <div>
            <p class="integrations-kicker">Local lab store</p>
            <h2>Playground settings</h2>
            <p class="empty integrations-hero-lead">
              Saved to <span class="mono">${escapeHtml(pg?.file || 'server/data/playground-settings.json')}</span>.
              Prefer this over <span class="mono">.env</span> for Meta App credentials and custom options.
            </p>
          </div>
          ${
            pg?.updatedAt
              ? `<div class="mini-status"><span>Last saved</span><strong class="mono sm">${escapeHtml(formatTime(pg.updatedAt))}</strong></div>`
              : ''
          }
        </div>
      </section>

      <section class="card">
        <h2>Meta App</h2>
        <p class="empty">For new Meta apps use Unified Login: Meta App ID + App Secret + Configuration ID (config_id).</p>
        <form id="playground-meta-form" class="form-grid">
          <div class="grid grid-2">
            <div class="field">
              <label for="pg-meta-app-id">Meta App ID</label>
              <input id="pg-meta-app-id" name="metaAppId" value="${escapeHtml(pg?.metaAppId || '')}" placeholder="App settings → Basic → App ID" />
            </div>
            <div class="field">
              <label for="pg-meta-app-secret">Meta App Secret</label>
              <div class="token-row">
                <input id="pg-meta-app-secret" name="metaAppSecret" type="password" value="" placeholder="${pg?.hasMetaAppSecret ? 'Saved (' + escapeHtml(pg?.metaAppSecretMasked || '••••') + ') - leave blank to keep' : 'App secret from Meta'}" autocomplete="off" />
                <button class="btn" type="button" data-action="toggle-pg-secret">Show</button>
              </div>
            </div>
          </div>
          <div class="field">
            <label for="pg-login-config-id">Facebook Login Configuration ID (config_id)</label>
            <input id="pg-login-config-id" name="facebookLoginConfigId" value="${escapeHtml(pg?.facebookLoginConfigId || '')}" placeholder="e.g. 1473740971624932 from Unified Login" />
            <p class="empty">Required for newer Meta apps. Stops "Invalid platform app" from Instagram Login.</p>
          </div>
          <div class="field">
            <label for="pg-public-base">Public API domain (Meta callbacks)</label>
            <div class="copy-row">
              <input id="pg-public-base" name="publicBaseUrl" value="${escapeHtml(pg?.publicBaseUrl || hostedOrigin(state.config?.publicBaseUrl))}" placeholder="https://whatsapp-meta-api.onrender.com" />
              <button class="btn" type="button" id="playground-use-browser-origin">Use API host</button>
            </div>
            <p class="empty">Must be the API Web Service URL, not the Static Site.</p>
          </div>
          <div class="field">
            <label for="pg-ig-scopes">Legacy Instagram Login scopes (only if no config_id)</label>
            <input id="pg-ig-scopes" name="instagramOauthScopes" value="${escapeHtml(pg?.instagramOauthScopes || 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments,instagram_business_content_publish')}" />
          </div>
          <div class="field">
            <label for="pg-notes">Notes (optional)</label>
            <textarea id="pg-notes" name="notes" rows="3" placeholder="e.g. which Meta app, which domain, test account">${escapeHtml(pg?.notes || '')}</textarea>
          </div>
          <div class="row">
            <button class="btn primary" type="submit">Save Meta App settings</button>
            <button class="btn" type="button" id="playground-open-integrations">Open Instagram setup</button>
          </div>
          <div id="playground-meta-feedback" class="feedback hidden"></div>
        </form>
      </section>

      <section class="card">
        <div class="row between">
          <div>
            <h2>Custom options</h2>
            <p class="empty">Free key/value bag for future playground features. Survives restarts.</p>
          </div>
          <button class="btn" type="button" id="playground-add-custom">Add field</button>
        </div>
        <form id="playground-custom-form" class="form-grid">
          <div id="playground-custom-rows" class="custom-kv-list">
            ${rows}
          </div>
          <div class="row">
            <button class="btn primary" type="submit">Save custom options</button>
          </div>
          <div id="playground-custom-feedback" class="feedback hidden"></div>
        </form>
      </section>
    </div>
  `
}

function bindPlayground() {
  const secretInput = document.getElementById('pg-meta-app-secret') as HTMLInputElement | null
  document.querySelector('[data-action="toggle-pg-secret"]')?.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLButtonElement
    if (!secretInput) return
    const show = secretInput.type === 'password'
    secretInput.type = show ? 'text' : 'password'
    btn.textContent = show ? 'Hide' : 'Show'
  })

  document.getElementById('playground-open-integrations')?.addEventListener('click', () => {
    state.section = 'instagram'
    renderShell()
  })

  document.getElementById('playground-use-browser-origin')?.addEventListener('click', () => {
    const input = document.getElementById('pg-public-base') as HTMLInputElement | null
    if (input) input.value = hostedOrigin(state.config?.publicBaseUrl)
  })

  document.getElementById('playground-meta-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const feedback = document.getElementById('playground-meta-feedback')
    const fd = new FormData(form)
    const payload: {
      metaAppId: string
      facebookLoginConfigId: string
      instagramOauthScopes: string
      publicBaseUrl: string
      notes: string
      metaAppSecret?: string
    } = {
      metaAppId: String(fd.get('metaAppId') || '').trim(),
      facebookLoginConfigId: String(fd.get('facebookLoginConfigId') || '').trim(),
      instagramOauthScopes: String(fd.get('instagramOauthScopes') || '').trim(),
      publicBaseUrl: String(fd.get('publicBaseUrl') || '').trim().replace(/\/$/, ''),
      notes: String(fd.get('notes') || ''),
    }
    const secret = String(fd.get('metaAppSecret') || '').trim()
    if (secret) payload.metaAppSecret = secret
    try {
      setFeedback(feedback, 'Saving…')
      const result = await api.savePlaygroundSettings(payload)
      state.playground = result.settings
      if (result.config) state.config = result.config
      else if (result.instagram && state.config) {
        state.config = { ...state.config, instagram: result.instagram }
      }
      if (secretInput) secretInput.value = ''
      setFeedback(feedback, 'Meta App settings saved to playground store.', 'ok')
      toast('Playground Meta App saved')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Save failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })

  const customRows = document.getElementById('playground-custom-rows')

  document.getElementById('playground-add-custom')?.addEventListener('click', () => {
    if (!customRows) return
    customRows.querySelector('.custom-kv-empty')?.remove()
    const wrap = document.createElement('div')
    wrap.className = 'custom-kv-row'
    wrap.innerHTML = `
      <input class="custom-key" name="customKey" value="" placeholder="key" />
      <input class="custom-value" name="customValue" value="" placeholder="value" />
      <button class="btn danger" type="button" data-action="remove-custom-row" aria-label="Remove">Remove</button>
    `
    customRows.appendChild(wrap)
    wrap.querySelector('[data-action="remove-custom-row"]')?.addEventListener('click', () => {
      wrap.remove()
      if (customRows && !customRows.querySelector('.custom-kv-row')) {
        customRows.innerHTML = `<p class="empty custom-kv-empty">No custom fields yet. Add keys for future lab options.</p>`
      }
    })
  })

  customRows?.querySelectorAll('[data-action="remove-custom-row"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const row = (btn as HTMLElement).closest('.custom-kv-row')
      row?.remove()
      if (customRows && !customRows.querySelector('.custom-kv-row')) {
        customRows.innerHTML = `<p class="empty custom-kv-empty">No custom fields yet. Add keys for future lab options.</p>`
      }
    })
  })

  document.getElementById('playground-custom-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const feedback = document.getElementById('playground-custom-feedback')
    const customEntries: PlaygroundCustomEntry[] = []
    customRows?.querySelectorAll('.custom-kv-row').forEach((row) => {
      const key = (row.querySelector('.custom-key') as HTMLInputElement | null)?.value.trim() || ''
      const value = (row.querySelector('.custom-value') as HTMLInputElement | null)?.value || ''
      if (!key) return
      customEntries.push({ key, value })
    })
    try {
      setFeedback(feedback, 'Saving…')
      const result = await api.savePlaygroundSettings({ customEntries })
      state.playground = result.settings
      setFeedback(feedback, `Saved ${customEntries.length} custom field(s).`, 'ok')
      toast('Custom playground options saved')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Save failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })
}

function renderOverview() {
  const cfg = state.config
  const health = state.health
  const apiOk = health ? health.apiReachable : null
  const webhookOk = Boolean(cfg?.webhookVerifiedAt || health?.webhookVerifiedAt)
  const connected = Boolean(cfg?.connected)

  const ig = cfg?.instagram
  const igConnected = Boolean(ig?.connected)

  return `
    <div class="grid grid-2">
      <div class="card integration-banner">
        <div>
          <div class="stat-label">Instagram Messaging</div>
          <div class="row" style="margin-top:0.35rem">
            ${statusBadge(igConnected, 'Connected', 'Not connected')}
            <span class="mono sm">${escapeHtml(ig?.username ? `@${ig.username}` : ig?.igUserId || 'No IG account')}</span>
          </div>
        </div>
        <button class="btn primary" type="button" id="goto-instagram">
          ${igConnected ? 'Open Instagram setup' : 'Set up Instagram'}
        </button>
      </div>
      <div class="card integration-banner">
        <div>
          <div class="stat-label">WhatsApp Cloud API</div>
          <div class="row" style="margin-top:0.35rem">
            ${statusBadge(connected, 'Connected', 'Not connected')}
            <span class="mono sm">${escapeHtml(cfg?.displayPhoneNumber || cfg?.phoneNumberId || 'No phone linked')}</span>
          </div>
        </div>
        <button class="btn" type="button" id="goto-integrations">
          ${connected ? 'Manage WhatsApp' : 'Connect WhatsApp'}
        </button>
      </div>
    </div>

    <div class="grid grid-4">
      <div class="card">
        <div class="stat-label">WhatsApp API</div>
        <div>${statusBadge(apiOk, 'Reachable', 'Unreachable', cfg?.configured ? 'Not checked' : 'Not configured')}</div>
      </div>
      <div class="card">
        <div class="stat-label">Webhook</div>
        <div>${statusBadge(webhookOk ? true : cfg ? false : null, 'Verified', 'Not verified yet')}</div>
      </div>
      <div class="card">
        <div class="stat-label">Messages sent</div>
        <div class="stat-value">${cfg?.messagesSent ?? health?.messagesSent ?? 0}</div>
      </div>
      <div class="card">
        <div class="stat-label">Messages received</div>
        <div class="stat-value">${cfg?.messagesReceived ?? health?.messagesReceived ?? 0}</div>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <h2>Account</h2>
        <div class="form-grid">
          <div>
            <div class="stat-label">Phone Number ID</div>
            <div class="stat-value sm mono">${escapeHtml(cfg?.phoneNumberId || '-')}</div>
          </div>
          <div>
            <div class="stat-label">WABA ID</div>
            <div class="stat-value sm mono">${escapeHtml(cfg?.businessAccountId || '-')}</div>
          </div>
          <div>
            <div class="stat-label">API version</div>
            <div class="stat-value sm mono">${escapeHtml(cfg?.apiVersion || '-')}</div>
          </div>
          <div>
            <div class="stat-label">Access token</div>
            <div class="stat-value sm mono">${escapeHtml(cfg?.accessTokenMasked || 'Not set')}</div>
          </div>
        </div>
      </div>
      <div class="card">
        <h2>Recent activity</h2>
        <div class="list">
          ${
            recentActivity(state.events).length === 0
              ? `<p class="empty">No events yet. Send a message or wait for a webhook.</p>`
              : recentActivity(state.events)
                  .map(
                    (e) => `
                <div class="event">
                  <div class="event-head">
                    <span class="${eventPill(e.type)}">${escapeHtml(e.type)}</span>
                    <span>${escapeHtml(formatTime(e.timestamp))}</span>
                    <span class="mono">${escapeHtml(e.messageId || e.sender || e.recipient || '')}</span>
                  </div>
                </div>`,
                  )
                  .join('')
          }
        </div>
      </div>
    </div>
  `
}

function renderInstagram() {
  const cfg = state.config
  const ig = (cfg?.instagram || null) as InstagramSafeConfig | null
  const base = hostedOrigin(ig?.publicBaseUrl || cfg?.publicBaseUrl)
  const igConnected = Boolean(ig?.connected)
  const showIgForm = state.showIgConnectForm || !igConnected
  const igCallback = labPath('/webhooks/instagram', base)
  const loginMode = ig?.loginMode || (ig?.configId || state.playground?.facebookLoginConfigId ? 'unified' : 'instagram_login')
  const igOauthRedirect =
    ig?.oauthRedirectOverride?.trim() ||
    ig?.oauthRedirectUri ||
    (loginMode === 'unified'
      ? labPath('/auth/facebook/callback', base)
      : labPath('/auth/instagram/callback', base))
  const igVerify = ig?.verifyToken || ''
  const igVerifyMasked = ig?.verifyTokenMasked || (igVerify ? `${igVerify.slice(0, 4)}…` : 'Not set')
  const igVerified = Boolean(ig?.webhookVerifiedAt)
  const igLoginUrl = ig?.primaryLoginUrl || ig?.unifiedLoginUrl || ig?.instagramLoginUrl || null
  const configId = ig?.configId || state.playground?.facebookLoginConfigId || ''
  const availableFields = ig?.availableWebhookFields || [
    'messages',
    'messaging_seen',
    'messaging_postbacks',
    'messaging_referral',
    'messaging_optins',
    'message_reactions',
  ]
  const selectedFields = new Set(ig?.selectedWebhookFields || ['messages', 'messaging_seen'])
  const statusLabel =
    ig?.connectionStatus === 'expired'
      ? 'Expired'
      : ig?.connectionStatus === 'expiring_soon'
        ? 'Expiring soon'
        : igConnected
          ? 'Connected'
          : 'Not connected'
  const deauthorizeUrl = ig?.deauthorizeCallbackUrl || labPath('/auth/instagram/deauthorize', base)
  const dataDeletionUrl = ig?.dataDeletionRequestUrl || labPath('/auth/instagram/data-deletion', base)
  const originLooksLocal = isLocalHostOrigin(base)

  return `
    <div class="integrations-page meta-dashboard instagram-setup">
      <section class="card integrations-hero">
        <div class="integrations-hero-top">
          <div>
            <p class="integrations-kicker">Meta App Dashboard → Instagram → API setup with Instagram login</p>
            <h2>Instagram Messaging setup</h2>
            <p class="empty integrations-hero-lead">
              Follow Meta's official steps on one screen: Business Login, Configure webhooks,
              Subscribe fields, then test DMs. Copy values into Meta exactly as shown.
            </p>
          </div>
          <div class="integrations-hero-status">
            <div class="mini-status">
              <span>Account</span>
              ${statusBadge(igConnected && ig?.connectionStatus !== 'expired', statusLabel, statusLabel)}
            </div>
            <div class="mini-status">
              <span>Webhook verify</span>
              ${statusBadge(igVerified, 'Verified', 'Not verified')}
            </div>
            <div class="mini-status">
              <span>Subscribed apps</span>
              ${statusBadge(
                ig?.webhookSubscribed === null ? null : Boolean(ig?.webhookSubscribed),
                'Yes',
                'No',
                'Unknown',
              )}
            </div>
          </div>
        </div>
        <div class="hosted-origin-panel ${originLooksLocal ? 'warn-local' : ''}">
          <span class="stat-label">Public site domain (used for all Instagram URLs)</span>
          <div class="copy-row">
            <code class="mono">${escapeHtml(base)}</code>
            <button class="btn" type="button" data-copy="${escapeHtml(base)}" data-label="Public site domain">Copy</button>
            <button class="btn primary" type="button" id="ig-use-this-domain">Use this site domain</button>
          </div>
          <p class="empty">
            ${
              originLooksLocal
                ? 'Still showing localhost. Open the lab on your HTTPS domain (e.g. yetiwize.com), then click Use this site domain.'
                : `Source: ${escapeHtml(cfg?.publicBaseUrlSource || 'hosted_origin')}. Callback and OAuth URLs use this host.`
            }
          </p>
        </div>
      </section>

      <section class="card meta-section" id="ig-step-business-login-settings">
        <h2>1. Set up Unified Login / Facebook Login for Business</h2>
        <p class="empty">
          Newer Meta apps use Unified Login. Save Meta App ID, App Secret, and Configuration ID in Playground settings.
          Login mode now: <span class="mono">${escapeHtml(loginMode)}</span>.
        </p>
        <div class="product-stats">
          <div><span class="stat-label">Meta App ID</span><div class="stat-value sm mono">${escapeHtml(ig?.appId || state.playground?.metaAppId || 'Not set')}</div></div>
          <div><span class="stat-label">App Secret</span><div class="stat-value sm mono">${escapeHtml(ig?.appSecretMasked || state.playground?.metaAppSecretMasked || 'Not set')}</div></div>
          <div><span class="stat-label">Configuration ID</span><div class="stat-value sm mono">${escapeHtml(configId || 'Not set')}</div></div>
          <div><span class="stat-label">API version</span><div class="stat-value sm mono">${escapeHtml(ig?.apiVersion || 'v21.0')}</div></div>
        </div>
        <div class="row product-actions">
          <button class="btn" type="button" id="goto-playground-settings">Edit App ID / Secret / config_id</button>
        </div>
      </section>

      <section class="card meta-section" id="ig-step-oauth-redirect">
        <h2>2. OAuth redirect URIs</h2>
        <p class="empty">
          Paste into Meta Unified Login / Facebook Login for Business → Redirect URL.
          Must match exactly. For Unified Login use the Facebook callback path.
        </p>
        ${copyRow('OAuth redirect URI', igOauthRedirect, loginMode === 'unified' ? 'auth/facebook/callback' : 'auth/instagram/callback')}
        <form id="ig-oauth-redirect-form" class="form-grid">
          <div class="field">
            <label for="ig-oauth-redirect">Optional override (leave blank to keep auto domain)</label>
            <div class="copy-row">
              <input id="ig-oauth-redirect" name="oauthRedirectUri" value="${escapeHtml(ig?.oauthRedirectOverride || '')}" placeholder="Only if Meta requires a different fixed URI" />
              <button class="btn" type="button" id="ig-clear-oauth-redirect">Clear</button>
            </div>
          </div>
          <div class="row">
            <button class="btn" type="submit">Save override</button>
          </div>
        </form>
      </section>

      <section class="card meta-section" id="ig-step-business-login-url">
        <h2>3. Generate Login URL</h2>
        <p class="empty">
          ${
            loginMode === 'unified'
              ? 'Uses Facebook dialog with <span class="mono">config_id</span> (Unified Login). Avoids "Invalid platform app".'
              : 'Uses Instagram Login authorize URL. If Meta shows Invalid platform app, add Configuration ID and regenerate.'
          }
          Lab mints a fresh CSRF <span class="mono">state</span> (10 minutes, single use).
        </p>
        <div class="row product-actions">
          <button class="btn primary" type="button" id="ig-generate-login-url">Generate Login URL</button>
          <a class="btn ${igLoginUrl ? '' : 'disabled'}" id="ig-open-login-link" href="${igLoginUrl || '#'}" ${igLoginUrl ? 'target="_blank" rel="noreferrer"' : 'aria-disabled="true"'}>Open Login</a>
        </div>
        <div class="meta-url-list meta-login-url-block">
          ${copyRow('Login URL', igLoginUrl || '(generate first)', loginMode === 'unified' ? 'facebook.com/dialog/oauth + config_id' : 'instagram.com/oauth/authorize')}
          ${copyRow('OAuth state', ig?.oauthState || '(generate first)', 'validated on callback')}
          ${configId ? copyRow('Configuration ID', configId) : ''}
        </div>
        <div id="ig-login-url-feedback" class="feedback hidden"></div>
      </section>

      <section class="card meta-section channel-ig" id="ig-step-connected-account">
        <h2>4. Connected Instagram professional account</h2>
        <p class="empty">After Login, Meta redirects with <span class="mono">?code=</span>. Lab exchanges code → short-lived token → long-lived token (60 days).</p>
        <div class="integration-head">
          <div class="integration-icon ig" aria-hidden="true">IG</div>
          <div class="integration-head-copy">
            <h3 class="ig-account-title">${igConnected ? `@${escapeHtml(ig?.username || ig?.igUserId || 'account')}` : 'No account connected'}</h3>
            <p class="empty">${escapeHtml(ig?.name || 'Finish Business Login, or paste a Page/IG user token below.')}</p>
          </div>
          ${statusBadge(igConnected && ig?.connectionStatus !== 'expired', statusLabel, statusLabel)}
        </div>
        ${
          igConnected
            ? `
          <div class="product-stats">
            <div><span class="stat-label">Instagram user ID</span><div class="stat-value sm mono">${escapeHtml(ig?.igUserId || '-')}</div></div>
            <div><span class="stat-label">Username</span><div class="stat-value sm">@${escapeHtml(ig?.username || '-')}</div></div>
            <div><span class="stat-label">Account type</span><div class="stat-value sm">${escapeHtml(ig?.accountType || '-')}</div></div>
            <div><span class="stat-label">Access token</span><div class="stat-value sm mono">${escapeHtml(ig?.accessTokenMasked || '-')}</div></div>
            <div><span class="stat-label">Token type</span><div class="stat-value sm">${escapeHtml(ig?.tokenType || '-')}</div></div>
            <div><span class="stat-label">Token expiry</span><div class="stat-value sm">${escapeHtml(formatTime(ig?.tokenExpiresAt))}</div></div>
            <div><span class="stat-label">Connected at</span><div class="stat-value sm">${escapeHtml(formatTime(ig?.connectedAt))}</div></div>
            <div><span class="stat-label">Webhook POSTs</span><div class="stat-value sm">${ig?.webhookPostsReceived ?? 0}</div></div>
          </div>
          <div class="row product-actions">
            <button class="btn primary" type="button" id="ig-integration-test">Test connection</button>
            <button class="btn" type="button" id="ig-token-refresh">Refresh long-lived token</button>
            <button class="btn" type="button" id="ig-integration-reconnect">Reconnect with token</button>
            <button class="btn danger" type="button" id="ig-integration-disconnect">Disconnect</button>
          </div>
          `
            : `
          <div class="row product-actions">
            <button class="btn primary" type="button" id="ig-generate-login-url-alt">Connect with Business Login</button>
            <button class="btn" type="button" id="ig-integration-start-connect">Connect with access token</button>
          </div>
          `
        }
        <div id="ig-integration-feedback" class="feedback hidden"></div>
      </section>

      <section class="card meta-section" id="ig-step-configure-webhooks">
        <h2>5. Configure webhooks</h2>
        <p class="empty">
          Meta path:
          <span class="mono">${
            loginMode === 'unified'
              ? 'Instagram → API setup with Unified login → Configure webhooks'
              : 'Instagram → API setup with Instagram login → Configure webhooks'
          }</span>.
          Paste Callback URL + Verify token, then click <strong>Verify and save</strong>.
          Also tick field <span class="mono">messages</span> in that Meta screen.
          Do not paste the OAuth redirect URI here.
        </p>
        ${
          ig?.webhookSubscribed && (ig?.webhookPostsReceived || 0) === 0
            ? `<p class="feedback warn" style="display:block">
                Subscribe is OK, but Meta has sent <strong>0 webhook POSTs</strong> yet.
                Finish Verify and save in Meta, then have <em>another</em> Instagram account DM
                <strong>@${escapeHtml(ig?.username || 'your_account')}</strong>
                (sending outbound from your account does not create inbound webhook events).
                ${
                  ig?.webhookPostsRejected
                    ? ` Signature rejects: ${ig.webhookPostsRejected} (${escapeHtml(ig.lastWebhookRejectReason || '')}). Check App Secret.`
                    : ''
                }
              </p>`
            : ''
        }
        ${copyRow('Callback URL', igCallback, 'HTTPS public URL ending in /webhooks/instagram')}
        <div class="meta-url-row">
          <div class="meta-url-label">
            <span class="stat-label">Verify token</span>
            <span class="empty meta-url-hint">Must match Meta exactly. Copy uses the real server value.</span>
          </div>
          <div class="copy-row">
            <code class="mono">${escapeHtml(igVerifyMasked)}</code>
            <button class="btn" type="button" data-copy="${escapeHtml(igVerify)}" data-label="Instagram verify token" ${igVerify ? '' : 'disabled'}>Copy</button>
            <button class="btn" type="button" id="ig-regen-verify-token">Regenerate</button>
          </div>
        </div>
        <div class="product-stats meta-webhook-stats">
          <div><span class="stat-label">GET hub.challenge</span><div class="stat-value sm">${igVerified ? 'Passed' : 'Waiting for Meta verify'}</div></div>
          <div><span class="stat-label">Webhook POSTs</span><div class="stat-value sm">${ig?.webhookPostsReceived ?? 0}</div></div>
          <div><span class="stat-label">Signature rejects</span><div class="stat-value sm">${ig?.webhookPostsRejected ?? 0}</div></div>
          <div><span class="stat-label">Signature check</span><div class="stat-value sm">${ig?.signatureVerificationRequired ? 'X-Hub-Signature-256 required' : 'Set App Secret to enable'}</div></div>
        </div>
        ${
          (ig?.recentWebhookEvents || []).length
            ? `<ul class="ig-event-list">${(ig?.recentWebhookEvents || [])
                .slice(0, 6)
                .map(
                  (e) =>
                    `<li><span class="mono sm">${escapeHtml(String(e.at || ''))}</span> ${escapeHtml(String(e.kind || ''))}</li>`,
                )
                .join('')}</ul>`
            : ''
        }
      </section>

      <section class="card meta-section" id="ig-step-subscribe-fields">
        <h2>6. Subscribe to webhook fields</h2>
        <p class="empty">
          Subscribe at least <span class="mono">messages</span> in Meta, then call
          <span class="mono">/{ig-user-id}/subscribed_apps</span> so this professional account receives DMs.
        </p>
        <form id="ig-webhook-fields-form" class="form-grid">
          <div class="webhook-fields-grid">
            ${availableFields
              .map((field) => {
                const checked = selectedFields.has(field)
                return `
                  <label class="webhook-field-chip">
                    <input type="checkbox" name="webhookField" value="${escapeHtml(field)}" ${checked ? 'checked' : ''} />
                    <span class="mono">${escapeHtml(field)}</span>
                  </label>
                `
              })
              .join('')}
          </div>
          <div class="row product-actions">
            <button class="btn" type="submit">Save field selection</button>
            <button class="btn primary" type="button" id="ig-subscribe-webhooks">Subscribe on Meta</button>
            <button class="btn" type="button" id="ig-check-subscribe">Check status</button>
          </div>
        </form>
        <div class="product-stats">
          <div><span class="stat-label">Status</span><div class="stat-value sm">${
            ig?.webhookSubscribed === true
              ? 'Subscribed'
              : ig?.webhookSubscribed === false
                ? 'Not subscribed'
                : 'Unknown'
          }</div></div>
          <div><span class="stat-label">Last checked</span><div class="stat-value sm">${escapeHtml(formatTime(ig?.webhookSubscribedAt))}</div></div>
          <div><span class="stat-label">Active fields</span><div class="stat-value sm mono">${escapeHtml((ig?.webhookSubscribedFields || []).join(', ') || '-')}</div></div>
          <div><span class="stat-label">Error</span><div class="stat-value sm">${escapeHtml(ig?.webhookSubscribeError || '-')}</div></div>
        </div>
        <div id="ig-subscribe-feedback" class="feedback hidden"></div>
      </section>

      <section class="card meta-section" id="ig-step-test-messaging">
        <h2>7. Test Instagram messaging</h2>
        <p class="empty">
          Real test: another account DMs <strong>@${escapeHtml(ig?.username || 'connected_account')}</strong>.
          Lab test: Simulate inbound fills Chat → Instagram without Meta delivery.
        </p>
        <div class="product-stats">
          <div><span class="stat-label">Messages received</span><div class="stat-value sm">${ig?.messagesReceived ?? 0}</div></div>
          <div><span class="stat-label">Messages sent</span><div class="stat-value sm">${ig?.messagesSent ?? 0}</div></div>
          <div><span class="stat-label">Test recipient IGSID</span><div class="stat-value sm mono">${escapeHtml(ig?.testRecipientIgsid || '-')}</div></div>
          <div><span class="stat-label">Page ID</span><div class="stat-value sm mono">${escapeHtml(ig?.pageId || '-')}</div></div>
        </div>
        <div class="row product-actions">
          <button class="btn primary" type="button" id="ig-simulate-inbound">Simulate inbound DM</button>
          <button class="btn" type="button" id="ig-goto-chat">Open Instagram Chat</button>
          <button class="btn" type="button" id="ig-goto-events">Open webhook events</button>
        </div>
      </section>

      <section class="card meta-section" id="ig-step-privacy-callbacks">
        <h2>8. Deauthorize and data deletion callbacks</h2>
        <p class="empty">Required for App Review privacy. Register both URLs in Meta App settings / Instagram product.</p>
        ${copyRow('Deauthorize callback URL', deauthorizeUrl)}
        ${copyRow('Data deletion request URL', dataDeletionUrl)}
        ${
          (ig?.recentPrivacyEvents || []).length
            ? `<ul class="ig-event-list">${(ig?.recentPrivacyEvents || [])
                .slice(0, 5)
                .map(
                  (e) =>
                    `<li><span class="mono sm">${escapeHtml(String(e.at || ''))}</span> ${escapeHtml(String(e.kind || e.type || ''))}</li>`,
                )
                .join('')}</ul>`
            : `<p class="empty">No privacy callbacks received yet.</p>`
        }
      </section>

      <div class="card ${showIgForm ? '' : 'hidden'}" id="ig-connect-form-card">
        <h2>${igConnected ? 'Reconnect Instagram (token)' : 'Connect Instagram (access token)'}</h2>
        <p class="empty">Alternative to Business Login: paste a Page or Instagram user access token.</p>
        <form id="ig-connect-form" class="form-grid">
          <div class="field">
            <label for="ig-connect-token">Instagram / Page access token</label>
            <div class="token-row">
              <input id="ig-connect-token" name="accessToken" type="password" placeholder="Paste token from Meta" autocomplete="off" required />
              <button class="btn" type="button" data-action="toggle-ig-connect-token">Show</button>
            </div>
          </div>
          <div class="grid grid-2">
            <div class="field">
              <label for="ig-connect-user">Instagram User ID</label>
              <input id="ig-connect-user" name="igUserId" value="${escapeHtml(ig?.igUserId || '')}" required />
            </div>
            <div class="field">
              <label for="ig-connect-page">Facebook Page ID (optional)</label>
              <input id="ig-connect-page" name="pageId" value="${escapeHtml(ig?.pageId || '')}" />
            </div>
          </div>
          <div class="grid grid-2">
            <div class="field">
              <label for="ig-connect-version">API version</label>
              <input id="ig-connect-version" name="apiVersion" value="${escapeHtml(ig?.apiVersion || 'v21.0')}" />
            </div>
            <div class="field">
              <label for="ig-connect-recipient">Test recipient IGSID</label>
              <input id="ig-connect-recipient" name="testRecipientIgsid" value="${escapeHtml(ig?.testRecipientIgsid || '')}" />
            </div>
          </div>
          <div class="row">
            <button class="btn primary" type="submit" id="ig-connect-submit">Connect Instagram</button>
            <button class="btn" type="button" id="ig-connect-cancel">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `
}

function renderIntegrations() {
  const cfg = state.config
  const connected = Boolean(cfg?.connected)
  const showForm = state.showConnectForm || !connected
  const base = hostedOrigin(cfg?.publicBaseUrl)
  const waCallback = labPath('/webhooks/whatsapp', base)
  const waVerify = cfg?.verifyToken || 'mero_whatsapp_webhook_secret_2026'
  const waVerified = Boolean(cfg?.webhookVerifiedAt)

  return `
    <div class="integrations-page meta-dashboard">
      <section class="card integrations-hero">
        <div class="integrations-hero-top">
          <div>
            <p class="integrations-kicker">WhatsApp Cloud API</p>
            <h2>WhatsApp connection</h2>
            <p class="empty integrations-hero-lead">
              Connect a Phone Number ID + access token. Instagram lives under the Instagram menu.
            </p>
          </div>
          <div class="integrations-hero-status">
            <div class="mini-status">
              <span>WhatsApp</span>
              ${statusBadge(connected, 'Connected', 'Not connected')}
            </div>
            <div class="mini-status">
              <span>Webhook</span>
              ${statusBadge(waVerified, 'Verified', 'Not verified')}
            </div>
          </div>
        </div>
        <div class="hosted-origin-panel">
          <span class="stat-label">Public site domain</span>
          <div class="copy-row">
            <code class="mono">${escapeHtml(base)}</code>
            <button class="btn" type="button" data-copy="${escapeHtml(base)}" data-label="Public site domain">Copy</button>
          </div>
        </div>
      </section>

      <section class="card meta-section">
        <h2>WhatsApp webhook</h2>
        ${copyRow('Callback URL', waCallback)}
        ${copyRow('Verify token', waVerify)}
        <div class="row product-actions">
          <button class="btn primary" type="button" id="integration-start-connect">${connected ? 'Reconnect WhatsApp' : 'Connect WhatsApp'}</button>
          ${connected ? `<button class="btn" type="button" id="integration-test">Test</button><button class="btn danger" type="button" id="integration-disconnect">Disconnect</button>` : ''}
          <button class="btn" type="button" id="wa-open-instagram">Open Instagram setup</button>
        </div>
        <div id="integration-feedback" class="feedback hidden"></div>
      </section>

      <div class="card ${showForm ? '' : 'hidden'}" id="connect-form-card">
        <h2>${connected ? 'Reconnect WhatsApp' : 'Connect WhatsApp'}</h2>
        <form id="connect-form" class="form-grid">
          <div class="field">
            <label for="connect-token">WhatsApp access token</label>
            <div class="token-row">
              <input id="connect-token" name="accessToken" type="password" placeholder="Paste token from Meta" autocomplete="off" required />
              <button class="btn" type="button" data-action="toggle-connect-token">Show</button>
            </div>
          </div>
          <div class="grid grid-2">
            <div class="field">
              <label for="connect-phone">Phone Number ID</label>
              <input id="connect-phone" name="phoneNumberId" value="${escapeHtml(cfg?.phoneNumberId || '')}" required />
            </div>
            <div class="field">
              <label for="connect-waba">WhatsApp Business Account ID</label>
              <input id="connect-waba" name="businessAccountId" value="${escapeHtml(cfg?.businessAccountId || '')}" required />
            </div>
          </div>
          <div class="grid grid-2">
            <div class="field">
              <label for="connect-version">API version</label>
              <input id="connect-version" name="apiVersion" value="${escapeHtml(cfg?.apiVersion || 'v21.0')}" />
            </div>
            <div class="field">
              <label for="connect-recipient">Test recipient phone</label>
              <input id="connect-recipient" name="testRecipient" value="${escapeHtml(cfg?.testRecipient || '')}" placeholder="97798XXXXXXXX" />
            </div>
          </div>
          <div class="row">
            <button class="btn primary" type="submit" id="connect-submit">Connect</button>
            <button class="btn" type="button" id="connect-cancel">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `
}

function bindInstagram() {
  const igFeedback = document.getElementById('ig-integration-feedback')
  const subscribeFeedback = document.getElementById('ig-subscribe-feedback')
  const loginFeedback = document.getElementById('ig-login-url-feedback')
  const igTokenInput = document.getElementById('ig-connect-token') as HTMLInputElement | null

  const applyIgConfig = (igConfig: InstagramSafeConfig | undefined) => {
    if (!igConfig || !state.config) return
    state.config = { ...state.config, instagram: igConfig }
  }

  app.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void copyText(btn.dataset.copy || '', btn.dataset.label || 'value')
    })
  })

  document.getElementById('ig-use-this-domain')?.addEventListener('click', async () => {
    const origin = hostedOrigin(state.config?.publicBaseUrl)
    try {
      const result = await api.setPublicBaseUrl(origin, isLocalHostOrigin(origin))
      if (!result.ok) throw new Error(result.error || 'Could not save domain')
      if (result.config) state.config = result.config
      if (result.settings) state.playground = result.settings
      toast(
        isLocalHostOrigin(origin)
          ? 'Saved local origin'
          : apiPublicOrigin()
            ? 'API public domain saved (for Meta webhooks)'
            : 'Public site domain saved',
      )
      renderSection()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save domain failed', 'err')
    }
  })

  document.getElementById('goto-playground-settings')?.addEventListener('click', () => {
    state.section = 'playground'
    renderShell()
  })

  document.getElementById('ig-goto-chat')?.addEventListener('click', () => {
    state.chatChannel = 'instagram'
    state.selectedChatPhone = ''
    state.section = 'messages'
    renderShell()
  })
  document.getElementById('ig-simulate-inbound')?.addEventListener('click', async () => {
    try {
      const result = await api.simulateInstagramInbound({
        text: 'Lab test inbound DM (simulate)',
      })
      if (result.config && state.config) {
        state.config = { ...state.config, instagram: result.config }
      }
      state.chatChannel = 'instagram'
      if (result.senderId) state.selectedChatPhone = result.senderId
      toast('Simulated Instagram inbound - open Chat → Instagram')
      await refreshAll(false)
      state.section = 'messages'
      renderShell()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Simulate inbound failed', 'err')
    }
  })
  document.getElementById('ig-goto-events')?.addEventListener('click', () => {
    state.section = 'events'
    renderShell()
  })

  document.getElementById('ig-oauth-redirect-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const fd = new FormData(form)
    try {
      const result = await api.saveInstagramConfig({
        oauthRedirectUri: String(fd.get('oauthRedirectUri') || '').trim(),
      })
      applyIgConfig(result.config)
      toast('OAuth redirect override saved')
      renderSection()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    }
  })

  document.getElementById('ig-clear-oauth-redirect')?.addEventListener('click', async () => {
    try {
      const result = await api.saveInstagramConfig({ oauthRedirectUri: '' })
      applyIgConfig(result.config)
      toast('Using auto hosted Redirect URI')
      renderSection()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Clear failed', 'err')
    }
  })

  const generateLogin = async () => {
    try {
      setFeedback(loginFeedback, 'Generating secure Business Login URL…')
      const result = await api.generateInstagramLoginUrl()
      if (result.config) applyIgConfig(result.config)
      if (!result.ok || !result.loginUrl) {
        throw new Error(result.error || 'Could not generate Login URL')
      }
      setFeedback(
        loginFeedback,
        `Login URL ready.\nRedirect URI: ${result.redirectUri}\nState: ${result.state}`,
        'ok',
      )
      toast('Business Login URL generated')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Generate failed'
      setFeedback(loginFeedback, message, 'err')
      toast(message, 'err')
    }
  }

  document.getElementById('ig-generate-login-url')?.addEventListener('click', () => {
    void generateLogin()
  })
  document.getElementById('ig-generate-login-url-alt')?.addEventListener('click', () => {
    void generateLogin()
  })

  document.getElementById('ig-regen-verify-token')?.addEventListener('click', async () => {
    const ok = window.confirm('Regenerate Instagram webhook verify token? Update Meta Dashboard after this.')
    if (!ok) return
    try {
      const result = await api.regenerateInstagramVerifyToken()
      applyIgConfig(result.config)
      toast('Verify token regenerated - copy into Meta')
      renderSection()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Regenerate failed', 'err')
    }
  })

  document.getElementById('ig-token-refresh')?.addEventListener('click', async () => {
    try {
      setFeedback(igFeedback, 'Refreshing long-lived Instagram token…')
      const result = await api.refreshInstagramToken()
      if (result.config) applyIgConfig(result.config)
      if (!result.ok) throw new Error(result.error || 'Refresh failed')
      setFeedback(igFeedback, `Token refreshed. Expires: ${result.expiresAt || 'unknown'}`, 'ok')
      toast('Instagram token refreshed')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Refresh failed'
      setFeedback(igFeedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('ig-webhook-fields-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const fields = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="webhookField"]:checked')).map(
      (el) => el.value,
    )
    try {
      const result = await api.saveInstagramConfig({ selectedWebhookFields: fields })
      applyIgConfig(result.config)
      toast('Webhook field selection saved')
      renderSection()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    }
  })

  document.getElementById('ig-subscribe-webhooks')?.addEventListener('click', async () => {
    const form = document.getElementById('ig-webhook-fields-form') as HTMLFormElement | null
    const fields = form
      ? Array.from(form.querySelectorAll<HTMLInputElement>('input[name="webhookField"]:checked')).map((el) => el.value)
      : undefined
    try {
      setFeedback(subscribeFeedback, 'Calling Meta subscribed_apps…')
      const result = await api.subscribeInstagramWebhooks(
        fields ? { selectedWebhookFields: fields } : undefined,
      )
      if (result.config) applyIgConfig(result.config)
      if (!result.ok) throw new Error(result.error || 'Subscribe failed')
      setFeedback(
        subscribeFeedback,
        `${result.note || 'Subscribed.'}\nFields: ${(result.fields || []).join(', ')}`,
        'ok',
      )
      toast('Instagram webhooks subscribed')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Subscribe failed'
      setFeedback(subscribeFeedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('ig-check-subscribe')?.addEventListener('click', async () => {
    try {
      setFeedback(subscribeFeedback, 'Checking Meta subscription…')
      const result = await api.checkInstagramWebhookSubscription()
      if (result.config) applyIgConfig(result.config)
      setFeedback(
        subscribeFeedback,
        result.subscribed
          ? `Subscribed. Fields: ${(result.fields || []).join(', ') || '(none listed)'}`
          : 'Not subscribed on Meta yet.',
        result.subscribed ? 'ok' : 'warn',
      )
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Check failed'
      setFeedback(subscribeFeedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('ig-integration-start-connect')?.addEventListener('click', () => {
    state.showIgConnectForm = true
    renderSection()
  })
  document.getElementById('ig-integration-reconnect')?.addEventListener('click', () => {
    state.showIgConnectForm = true
    renderSection()
  })
  document.getElementById('ig-connect-cancel')?.addEventListener('click', () => {
    state.showIgConnectForm = false
    renderSection()
  })
  document.querySelector('[data-action="toggle-ig-connect-token"]')?.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLButtonElement
    if (!igTokenInput) return
    const show = igTokenInput.type === 'password'
    igTokenInput.type = show ? 'text' : 'password'
    btn.textContent = show ? 'Hide' : 'Show'
  })
  document.getElementById('ig-connect-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const fd = new FormData(form)
    const payload = {
      accessToken: String(fd.get('accessToken') || '').trim(),
      igUserId: String(fd.get('igUserId') || '').trim(),
      pageId: String(fd.get('pageId') || '').trim(),
      apiVersion: String(fd.get('apiVersion') || '').trim(),
      testRecipientIgsid: String(fd.get('testRecipientIgsid') || '').trim(),
    }
    try {
      setFeedback(igFeedback, 'Connecting Instagram to Meta…')
      const result = await api.connectInstagram(payload)
      state.config = await api.getConfig()
      state.showIgConnectForm = false
      setFeedback(
        igFeedback,
        `Instagram connected\n${JSON.stringify(result.account, null, 2)}`,
        'ok',
      )
      toast('Instagram connected')
      renderShell()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Connect failed'
      setFeedback(igFeedback, message, 'err')
      toast(message, 'err')
    }
  })
  document.getElementById('ig-integration-test')?.addEventListener('click', async () => {
    try {
      setFeedback(igFeedback, 'Testing Instagram Graph API…')
      const result = await api.testInstagramConnection()
      state.config = await api.getConfig()
      setFeedback(
        igFeedback,
        `Instagram OK\n${JSON.stringify(result.account, null, 2)}`,
        'ok',
      )
      toast('Instagram connection OK')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test failed'
      setFeedback(igFeedback, message, 'err')
      toast(message, 'err')
    }
  })
  document.getElementById('ig-integration-disconnect')?.addEventListener('click', async () => {
    const ok = window.confirm('Disconnect Instagram? This clears the encrypted token from disk.')
    if (!ok) return
    try {
      await api.disconnectInstagram()
      state.config = await api.getConfig()
      state.showIgConnectForm = true
      toast('Instagram disconnected')
      renderShell()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Disconnect failed', 'err')
    }
  })
}

function bindIntegrations() {
  const feedback = document.getElementById('integration-feedback')
  const tokenInput = document.getElementById('connect-token') as HTMLInputElement | null

  app.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void copyText(btn.dataset.copy || '', btn.dataset.label || 'value')
    })
  })

  document.getElementById('wa-open-instagram')?.addEventListener('click', () => {
    state.section = 'instagram'
    renderShell()
  })

  document.getElementById('integration-start-connect')?.addEventListener('click', () => {
    state.showConnectForm = true
    renderSection()
  })

  document.getElementById('connect-cancel')?.addEventListener('click', () => {
    state.showConnectForm = false
    renderSection()
  })

  document.querySelector('[data-action="toggle-connect-token"]')?.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLButtonElement
    if (!tokenInput) return
    const show = tokenInput.type === 'password'
    tokenInput.type = show ? 'text' : 'password'
    btn.textContent = show ? 'Hide' : 'Show'
  })

  document.getElementById('connect-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const fd = new FormData(form)
    const payload = {
      accessToken: String(fd.get('accessToken') || '').trim(),
      phoneNumberId: String(fd.get('phoneNumberId') || '').trim(),
      businessAccountId: String(fd.get('businessAccountId') || '').trim(),
      apiVersion: String(fd.get('apiVersion') || '').trim(),
      testRecipient: String(fd.get('testRecipient') || '').trim(),
    }

    try {
      setFeedback(feedback, 'Connecting to Meta…')
      const result = await api.connect(payload)
      state.config = result.config
      state.showConnectForm = false
      setFeedback(
        feedback,
        `Connected (live Meta response)\n${JSON.stringify(result.phone, null, 2)}`,
        'ok',
      )
      toast('WhatsApp connected')
      renderShell()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Connect failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('integration-test')?.addEventListener('click', async () => {
    try {
      setFeedback(feedback, 'Testing Meta Graph API…')
      const result = await api.testConnection()
      if (result.config) state.config = result.config
      setFeedback(
        feedback,
        `Connection OK (live Meta response)\n${JSON.stringify(result.phone, null, 2)}`,
        'ok',
      )
      toast('Connection OK')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('integration-disconnect')?.addEventListener('click', async () => {
    const ok = window.confirm('Disconnect WhatsApp? This clears the access token from server memory.')
    if (!ok) return
    try {
      const result = await api.disconnect()
      state.config = result.config
      state.showConnectForm = true
      toast('WhatsApp disconnected')
      renderShell()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Disconnect failed', 'err')
    }
  })
}

function choicePill(
  name: string,
  value: string,
  checked: boolean,
  title: string,
  hint: string,
) {
  return `
    <label class="choice-pill">
      <input type="radio" name="${escapeHtml(name)}" value="${escapeHtml(value)}" ${checked ? 'checked' : ''} />
      <span class="choice-pill-body">
        <strong>${escapeHtml(title)}</strong>
        <small>${escapeHtml(hint)}</small>
      </span>
    </label>
  `
}

function renderAutoReply() {
  const cfg = state.config
  const provider = cfg?.aiProvider || 'gemini'
  const mode = cfg?.responseMode || 'text'
  const tts = cfg?.ttsProvider || 'auto'
  const stt = cfg?.sttProvider || 'groq'
  const termsBlocked =
    Boolean(cfg?.ttsNeedsTermsAcceptance) ||
    Boolean(cfg?.lastTtsError && /terms acceptance/i.test(cfg.lastTtsError))

  return `
    <div class="ar-page">
      <section class="ar-hero card">
        <div class="ar-hero-top">
          <div>
            <h2>Auto-reply</h2>
            <p class="empty">Incoming WhatsApp → AI chat → optional voice note. Keys stay on the server.</p>
          </div>
          <div class="ar-hero-actions">
            <a class="btn" href="#" data-nav-jump="aiActivity">Open AI activity</a>
          </div>
        </div>
        <div class="ar-status-row">
          <div class="ar-status-chip">
            <span class="stat-label">Chat AI</span>
            <strong data-auto-reply-provider>${escapeHtml(provider)}</strong>
          </div>
          <div class="ar-status-chip">
            <span class="stat-label">Auto-reply</span>
            <div data-auto-reply-enabled>${statusBadge(Boolean(cfg?.autoReplyEnabled), 'Enabled', 'Disabled')}</div>
          </div>
          <div class="ar-status-chip">
            <span class="stat-label">Ready</span>
            <div data-auto-reply-ready>${statusBadge(Boolean(cfg?.autoReplyReady), 'Yes', 'No')}</div>
          </div>
          <div class="ar-status-chip">
            <span class="stat-label">WhatsApp mode</span>
            <strong data-response-mode>${escapeHtml(mode)}</strong>
          </div>
          <div class="ar-status-chip">
            <span class="stat-label">STT</span>
            <strong>${escapeHtml(stt)}</strong>
            <span class="empty">${cfg?.voiceTranscriptionReady ? 'ready' : 'not ready'}</span>
          </div>
          <div class="ar-status-chip">
            <span class="stat-label">TTS</span>
            <strong>${escapeHtml(tts)}</strong>
            <span class="empty">${cfg?.voiceReplyReady ? 'ready' : 'not ready'} · Piper ${cfg?.piperReady ? 'yes' : 'no'}</span>
          </div>
          <div class="ar-status-chip">
            <span class="stat-label">Memory</span>
            <strong>${cfg?.conversationCount ?? 0} chats</strong>
            <span class="empty">${cfg?.memoryMessagesTotal ?? 0} msgs · max ${cfg?.memoryMaxMessagesPerChat ?? 60}/chat</span>
          </div>
        </div>
        <p class="empty ar-api-line">Live API ${escapeHtml(cfg?.slotaniApiBase || 'https://qa.slotani.com/api/v1')} · CF Access ${cfg?.slotaniCfAccessConfigured ? 'ok' : 'missing'} · tools ${cfg?.slotaniToolsEnabled ? 'on' : 'off'}</p>
        ${
          termsBlocked
            ? `<div class="ar-alert ar-alert-warn">
                <strong>Groq Orpheus terms needed</strong>
                <p>Voice via Groq is blocked until an org admin accepts Orpheus terms. Use Local Piper, Inworld, or accept terms then Test TTS.</p>
                <p class="empty mono">${escapeHtml((cfg?.lastTtsError || '').slice(0, 220))}</p>
                <p><a href="${escapeHtml(cfg?.orpheusTermsUrl || 'https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english')}" target="_blank" rel="noopener">Open Groq Orpheus playground</a></p>
              </div>`
            : cfg?.lastTtsError
              ? `<div class="ar-alert ar-alert-err">
                  <strong>Last TTS error</strong>
                  <p class="empty mono">${escapeHtml(cfg.lastTtsError.slice(0, 280))}</p>
                </div>`
              : ''
        }
      </section>

      <form id="auto-reply-form" class="ar-workspace">
        <section class="card ar-panel">
          <div class="ar-panel-head">
            <h2>1 · Chat brain</h2>
            <p class="empty">Who writes the reply. Voice STT is separate (Groq Whisper or Inworld) below.</p>
          </div>

          <div class="field">
            <label>AI provider</label>
            <div class="choice-grid">
              ${choicePill('aiProvider', 'ollama', provider === 'ollama', 'Ollama', 'Local · Nepali-friendly')}
              ${choicePill('aiProvider', 'gemini', provider === 'gemini', 'Gemini', 'Cloud · free tier')}
              ${choicePill('aiProvider', 'groq', provider === 'groq', 'Groq', 'Cloud · free tier')}
              ${choicePill('aiProvider', 'inworld', provider === 'inworld', 'Inworld', 'LLM + voice stack')}
            </div>
            <p class="empty">Provider switches as soon as you pick a card (no need to Save first).</p>
          </div>

          <div class="ar-subcard" data-provider-panel="ollama" ${provider === 'ollama' ? '' : 'hidden'}>
            <h3>Ollama</h3>
            <div class="grid grid-2">
              <div class="field">
                <label for="ollamaModel">Model</label>
                <input id="ollamaModel" name="ollamaModel" value="${escapeHtml(cfg?.ollamaModel || 'qwen3:4b')}" />
              </div>
              <div class="field">
                <label for="ollamaBaseUrl">Base URL</label>
                <input id="ollamaBaseUrl" name="ollamaBaseUrl" value="${escapeHtml(cfg?.ollamaBaseUrl || 'http://127.0.0.1:11434')}" />
              </div>
            </div>
          </div>

          <div class="ar-subcard" data-provider-panel="inworld" ${provider === 'inworld' ? '' : 'hidden'}>
            <h3>Inworld</h3>
            <div class="grid grid-2">
              <div class="field">
                <label for="inworldModel">Chat model</label>
                <input id="inworldModel" name="inworldModel" value="${escapeHtml(cfg?.inworldModel || 'deepinfra/meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo')}" />
              </div>
              <div class="field">
                <label for="inworldApiKey">Inworld API key (blank = keep)</label>
                <input id="inworldApiKey" name="inworldApiKey" type="password" placeholder="${escapeHtml(cfg?.hasInworldApiKey ? '•••• keep current' : 'Base64 Portal credential')}" autocomplete="off" />
                <p class="empty mono">${escapeHtml(cfg?.inworldApiKeyMasked || 'Inworld key not set')}</p>
              </div>
            </div>
            <p class="empty">Paste the full Base64 credential from Inworld Portal (same as Experiments/chatgpt-chat). Used for chat, TTS, and STT when selected.</p>
          </div>

          <details class="ar-details" ${provider === 'gemini' || provider === 'groq' || provider === 'inworld' ? 'open' : ''}>
            <summary>Cloud keys and models</summary>
            <div class="grid grid-2 ar-details-body">
              <div class="field">
                <label for="geminiModel">Gemini model</label>
                <input id="geminiModel" name="geminiModel" value="${escapeHtml(cfg?.geminiModel || 'gemini-3.8-flash')}" />
              </div>
              <div class="field">
                <label for="geminiApiKey">Gemini API key (blank = keep)</label>
                <input id="geminiApiKey" name="geminiApiKey" type="password" placeholder="${escapeHtml(cfg?.hasGeminiApiKey ? '•••• keep current' : 'AIza…')}" autocomplete="off" />
                <p class="empty mono">${escapeHtml(cfg?.geminiApiKeyMasked || 'Gemini key not set')}</p>
              </div>
              <div class="field">
                <label for="groqModel">Groq chat model</label>
                <input id="groqModel" name="groqModel" value="${escapeHtml(cfg?.groqModel || 'openai/gpt-oss-20b')}" />
              </div>
              <div class="field">
                <label for="groqApiKey">Groq API key (blank = keep)</label>
                <input id="groqApiKey" name="groqApiKey" type="password" placeholder="${escapeHtml(cfg?.hasGroqApiKey ? '•••• keep current' : 'gsk_…')}" autocomplete="off" />
                <p class="empty mono">${escapeHtml(cfg?.groqApiKeyMasked || 'Groq key not set')}</p>
              </div>
            </div>
          </details>

          <div class="field">
            <label for="knowledgeDocument">Knowledge / FAQ</label>
            <textarea id="knowledgeDocument" name="knowledgeDocument" rows="10" placeholder="Slotani product facts and FAQs…">${escapeHtml(cfg?.knowledgeDocument || '')}</textarea>
            <p class="empty">${cfg?.knowledgeDocumentChars || 0} chars · server/data/knowledge-document.txt</p>
          </div>
        </section>

        <section class="card ar-panel">
          <div class="ar-panel-head">
            <h2>2 · WhatsApp delivery</h2>
            <p class="empty">Text, voice note, or both. Voice uses your TTS engine choice.</p>
          </div>

          <div class="field">
            <label>Reply mode</label>
            <div class="choice-grid">
              ${choicePill('responseMode', 'text', mode === 'text', 'Text', 'WhatsApp text only')}
              ${choicePill('responseMode', 'voice', mode === 'voice', 'Voice', 'Voice note only')}
              ${choicePill('responseMode', 'both', mode === 'both', 'Both', 'Text + voice note')}
            </div>
          </div>

          <div class="field">
            <label>Voice recognition (STT)</label>
            <div class="choice-grid">
              ${choicePill('sttProvider', 'groq', stt === 'groq', 'Groq Whisper', 'whisper-large-v3')}
              ${choicePill('sttProvider', 'inworld', stt === 'inworld', 'Inworld STT', 'inworld-stt-1')}
            </div>
            <p class="empty">Used when a customer sends a WhatsApp voice note. Needs the matching API key.</p>
          </div>

          <div class="field">
            <label>TTS engine</label>
            <div class="choice-grid">
              ${choicePill('ttsProvider', 'local', tts === 'local', 'Local Piper', 'On this machine')}
              ${choicePill('ttsProvider', 'groq', tts === 'groq', 'Groq Orpheus', 'Cloud voice')}
              ${choicePill('ttsProvider', 'inworld', tts === 'inworld', 'Inworld TTS', 'Cloud voice · Ishita')}
              ${choicePill('ttsProvider', 'auto', tts === 'auto', 'Auto', 'Piper → Groq → gTTS')}
            </div>
            <p class="empty">gTTS is last-resort fallback (helps Devanagari). Voice-only never sends the answer as text.</p>
          </div>

          <div class="grid grid-2">
            <div class="field">
              <label for="ttsVoice">Groq TTS voice</label>
              <select id="ttsVoice" name="ttsVoice">
                ${(cfg?.ttsVoices || ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy'])
                  .map(
                    (v) =>
                      `<option value="${escapeHtml(v)}" ${(cfg?.ttsVoice || 'hannah') === v ? 'selected' : ''}>${escapeHtml(v)}</option>`,
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="ttsModel">Groq TTS model</label>
              <input id="ttsModel" name="ttsModel" value="${escapeHtml(cfg?.ttsModel || 'canopylabs/orpheus-v1-english')}" />
            </div>
            <div class="field">
              <label for="inworldVoiceId">Inworld TTS voice</label>
              <input id="inworldVoiceId" name="inworldVoiceId" list="inworldVoiceList" value="${escapeHtml(cfg?.inworldVoiceId || 'Ishita')}" />
              <datalist id="inworldVoiceList">
                ${(cfg?.inworldTtsVoices || ['Ishita', 'Ashley', 'Sarah', 'Dennis', 'Mark', 'Olivia', 'Alex'])
                  .map((v) => `<option value="${escapeHtml(v)}"></option>`)
                  .join('')}
              </datalist>
            </div>
            <div class="field">
              <label for="inworldTtsModel">Inworld TTS model</label>
              <input id="inworldTtsModel" name="inworldTtsModel" value="${escapeHtml(cfg?.inworldTtsModel || 'inworld-tts-2')}" />
            </div>
          </div>

          <label class="ar-enable">
            <input id="autoReplyEnabled" name="autoReplyEnabled" type="checkbox" ${cfg?.autoReplyEnabled ? 'checked' : ''} />
            <span>
              <strong>Enable auto-reply</strong>
              <small>Reply to live incoming WhatsApp messages</small>
            </span>
          </label>

          <div class="ar-save-row">
            <button class="btn primary" type="submit">Save settings</button>
            <div id="auto-reply-feedback" class="feedback hidden"></div>
          </div>

          <details class="ar-details">
            <summary>How booking chat works (anti-hallucination)</summary>
            <ol class="steps">
              <li>The AI itself must call Slotani tools (search → outlet → service → slot → name/email → OTP → verify).</li>
              <li>Prefer Ollama <span class="mono">qwen3:4b</span> so the AI can call Slotani booking tools. If a model lacks tools, booking falls back to Groq/Gemini.</li>
              <li>Only after verify OTP may it say confirmed. Fake confirmations without API success are blocked.</li>
              <li>Example: "book Saru Beauty Hub haircut at 6pm" → AI searches, checks slot, then asks name/email → OTP.</li>
            </ol>
          </details>
        </section>
      </form>

      <section class="ar-tests">
        <div class="card ar-panel">
          <div class="ar-panel-head">
            <h2>Test reply</h2>
            <p class="empty">No WhatsApp send. Opens AI activity so you can watch streaming.</p>
          </div>
          <form id="auto-reply-test-form" class="form-grid">
            <div class="field">
              <label for="autoReplyPhone">Test phone (own memory)</label>
              <input id="autoReplyPhone" name="phone" value="9779800000001" placeholder="97798XXXXXXXX" />
            </div>
            <div class="field">
              <label for="autoReplyQuestion">Customer message</label>
              <input id="autoReplyQuestion" name="question" placeholder="Find outlets in Kathmandu" value="Find outlets in Kathmandu" />
            </div>
            <div class="row">
              <button class="btn primary" type="submit">Run test reply</button>
            </div>
            <div id="auto-reply-test-feedback" class="feedback hidden"></div>
          </form>
        </div>

        <div class="card ar-panel">
          <div class="ar-panel-head">
            <h2>Test TTS</h2>
            <p class="empty">Uses the selected TTS engine. Nothing sent to WhatsApp.</p>
          </div>
          <form id="auto-reply-tts-test-form" class="form-grid">
            <div class="field">
              <label for="ttsTestText">Spoken line</label>
              <input id="ttsTestText" name="text" value="Hello from Slotani. This is a voice reply test." />
            </div>
            <div class="row">
              <button class="btn" type="submit">Generate audio</button>
            </div>
            <div id="auto-reply-tts-test-feedback" class="feedback hidden"></div>
            <div id="auto-reply-tts-player" class="hidden"></div>
          </form>
        </div>
      </section>
    </div>
  `
}

function syncAutoReplyProviderUi(provider: 'groq' | 'gemini' | 'ollama' | 'inworld') {
  const radios = document.querySelectorAll<HTMLInputElement>('input[name="aiProvider"]')
  for (const radio of radios) {
    radio.checked = radio.value === provider
  }
  const statusEl = document.querySelector('[data-auto-reply-provider]')
  if (statusEl) statusEl.textContent = provider
  document.querySelectorAll<HTMLElement>('[data-provider-panel]').forEach((panel) => {
    const name = panel.dataset.providerPanel
    if (name === 'ollama' || name === 'inworld') {
      panel.hidden = name !== provider
    }
  })
}

function bindAutoReply() {
  const feedback = document.getElementById('auto-reply-feedback')
  const testFeedback = document.getElementById('auto-reply-test-feedback')
  const ttsFeedback = document.getElementById('auto-reply-tts-test-feedback')
  const ttsPlayer = document.getElementById('auto-reply-tts-player')

  document.querySelectorAll<HTMLAnchorElement>('[data-nav-jump]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault()
      const next = link.dataset.navJump as Section | undefined
      if (!next) return
      state.section = next
      renderShell()
    })
  })

  // Apply provider as soon as the radio changes (do not wait for Save).
  // Live SSE used to re-render this page and snap the radio back to the old provider.
  document.querySelectorAll<HTMLInputElement>('input[name="aiProvider"]').forEach((radio) => {
    radio.addEventListener('change', async () => {
      if (!radio.checked) return
      const aiProvider =
        radio.value === 'ollama'
          ? 'ollama'
          : radio.value === 'groq'
            ? 'groq'
            : radio.value === 'inworld'
              ? 'inworld'
              : 'gemini'
      try {
        setFeedback(feedback, `Switching to ${aiProvider}…`)
        const result = await api.saveAutoReply({ aiProvider })
        const nextConfig = result?.config || (await api.getConfig())
        if (!nextConfig) throw new Error('Provider switch returned no config')
        state.config = nextConfig
        const active = nextConfig.aiProvider || aiProvider
        syncAutoReplyProviderUi(active)
        setFeedback(
          feedback,
          `Active provider: ${active}. Auto-reply ${nextConfig.autoReplyReady ? 'is ready' : 'needs key + document + enabled'}.`,
          nextConfig.autoReplyReady ? 'ok' : 'warn',
        )
        toast(`Switched to ${active}`)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Provider switch failed'
        // Roll radio back to last known server provider
        const fallback = state.config?.aiProvider || 'gemini'
        syncAutoReplyProviderUi(fallback)
        setFeedback(feedback, message, 'err')
        toast(message, 'err')
      }
    })
  })

  document.getElementById('auto-reply-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const fd = new FormData(form)
    const groqApiKey = String(fd.get('groqApiKey') || '').trim()
    const geminiApiKey = String(fd.get('geminiApiKey') || '').trim()
    const inworldApiKey = String(fd.get('inworldApiKey') || '').trim()
    const aiProviderRaw = String(fd.get('aiProvider') || state.config?.aiProvider || 'gemini')
    const aiProvider: 'groq' | 'gemini' | 'ollama' | 'inworld' =
      aiProviderRaw === 'ollama' ||
      aiProviderRaw === 'groq' ||
      aiProviderRaw === 'gemini' ||
      aiProviderRaw === 'inworld'
        ? aiProviderRaw
        : 'gemini'
    const responseModeRaw = String(fd.get('responseMode') || 'text')
    const responseMode =
      responseModeRaw === 'voice' || responseModeRaw === 'both' ? responseModeRaw : 'text'
    const ttsProviderRaw = String(fd.get('ttsProvider') || state.config?.ttsProvider || 'auto')
    const ttsProvider =
      ttsProviderRaw === 'local' ||
      ttsProviderRaw === 'groq' ||
      ttsProviderRaw === 'inworld' ||
      ttsProviderRaw === 'auto'
        ? ttsProviderRaw
        : 'auto'
    const sttProviderRaw = String(fd.get('sttProvider') || state.config?.sttProvider || 'groq')
    const sttProvider = sttProviderRaw === 'inworld' ? 'inworld' : 'groq'
    const payload = {
      knowledgeDocument: String(fd.get('knowledgeDocument') || ''),
      groqModel: String(fd.get('groqModel') || '').trim(),
      geminiModel: String(fd.get('geminiModel') || '').trim(),
      ollamaModel: String(fd.get('ollamaModel') || '').trim(),
      ollamaBaseUrl: String(fd.get('ollamaBaseUrl') || '').trim(),
      inworldModel: String(fd.get('inworldModel') || '').trim(),
      inworldVoiceId: String(fd.get('inworldVoiceId') || '').trim(),
      inworldTtsModel: String(fd.get('inworldTtsModel') || '').trim(),
      autoReplyEnabled: Boolean(fd.get('autoReplyEnabled')),
      aiProvider,
      responseMode: responseMode as 'text' | 'voice' | 'both',
      ttsProvider: ttsProvider as 'auto' | 'local' | 'groq' | 'inworld',
      sttProvider: sttProvider as 'groq' | 'inworld',
      ttsVoice: String(fd.get('ttsVoice') || '').trim(),
      ttsModel: String(fd.get('ttsModel') || '').trim(),
      ...(groqApiKey ? { groqApiKey } : {}),
      ...(geminiApiKey ? { geminiApiKey } : {}),
      ...(inworldApiKey ? { inworldApiKey } : {}),
    }

    try {
      setFeedback(feedback, 'Saving…')
      const result = await api.saveAutoReply(payload)
      const nextConfig = result?.config || (await api.getConfig())
      if (!nextConfig) throw new Error('Save returned no config')
      state.config = nextConfig
      const groqInput = document.getElementById('groqApiKey') as HTMLInputElement | null
      const geminiInput = document.getElementById('geminiApiKey') as HTMLInputElement | null
      const inworldInput = document.getElementById('inworldApiKey') as HTMLInputElement | null
      if (groqInput) groqInput.value = ''
      if (geminiInput) geminiInput.value = ''
      if (inworldInput) inworldInput.value = ''
      syncAutoReplyProviderUi(nextConfig.aiProvider || aiProvider)
      setFeedback(
        feedback,
        `Saved (${nextConfig.aiProvider}). Auto-reply ${nextConfig.autoReplyReady ? 'is ready' : 'is not ready yet'}.`,
        nextConfig.autoReplyReady ? 'ok' : 'warn',
      )
      toast('Auto-reply settings saved')
      // Avoid full re-render here - it wipes this feedback and can race with SSE.
      const readyBadgeHost = document.querySelector('[data-auto-reply-ready]')
      if (readyBadgeHost) {
        readyBadgeHost.innerHTML = statusBadge(Boolean(nextConfig.autoReplyReady), 'Yes', 'No')
      }
      const enabledHost = document.querySelector('[data-auto-reply-enabled]')
      if (enabledHost) {
        enabledHost.innerHTML = statusBadge(Boolean(nextConfig.autoReplyEnabled), 'Enabled', 'Disabled')
      }
      const modeHost = document.querySelector('[data-response-mode]')
      if (modeHost) modeHost.textContent = nextConfig.responseMode || 'text'
      const providerHost = document.querySelector('[data-auto-reply-provider]')
      if (providerHost) providerHost.textContent = nextConfig.aiProvider || 'gemini'
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Save failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('auto-reply-test-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const fd = new FormData(form)
    const question = String(fd.get('question') || '').trim()
    const phone = String(fd.get('phone') || '').trim()
    const selected =
      (document.querySelector('input[name="aiProvider"]:checked') as HTMLInputElement | null)?.value ||
      state.config?.aiProvider ||
      'gemini'
    try {
      // Ensure test uses the radio that is currently selected
      if (
        selected === 'groq' ||
        selected === 'gemini' ||
        selected === 'ollama' ||
        selected === 'inworld'
      ) {
        if (state.config?.aiProvider !== selected) {
          const switched = await api.saveAutoReply({
            aiProvider: selected as 'groq' | 'gemini' | 'ollama' | 'inworld',
          })
          const nextConfig = switched?.config || (await api.getConfig())
          if (!nextConfig) throw new Error('Provider switch returned no config')
          state.config = nextConfig
          syncAutoReplyProviderUi(nextConfig.aiProvider || selected)
        }
      }
      setFeedback(testFeedback, `Asking ${state.config?.aiProvider || selected}… Watch AI activity for live tokens.`)
      // Jump to AI activity before the request finishes so Ollama SSE stream is visible.
      state.section = 'aiActivity'
      renderShell()
      const result = await api.testAutoReply(question, phone)
      if (result.activityId) {
        state.selectedAiActivityId = result.activityId
      }
      await refreshAiActivity()
      if (state.section === 'aiActivity') paintAiActivity()
      toast(
        result.ok
          ? `Test reply ready (${result.provider || 'ai'})`
          : result.error || 'Test failed',
        result.ok ? undefined : 'err',
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test failed'
      setFeedback(testFeedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('auto-reply-tts-test-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.currentTarget as HTMLFormElement
    const fd = new FormData(form)
    const text = String(fd.get('text') || '').trim()
    try {
      const engine = state.config?.ttsProvider || 'auto'
      const voiceForTest =
        engine === 'inworld'
          ? state.config?.inworldVoiceId || 'Ishita'
          : state.config?.ttsVoice
      setFeedback(ttsFeedback, `Generating speech (${engine})…`)
      if (ttsPlayer) {
        ttsPlayer.classList.add('hidden')
        ttsPlayer.innerHTML = ''
      }
      const result = await api.testTts(text, voiceForTest, engine)
      if (result.config) state.config = result.config
      setFeedback(
        ttsFeedback,
        `TTS ok via ${result.provider || engine} (${result.voice || '-'}, ${result.chunks || 1} chunk(s), ${result.durationMs || 0} ms). Play below - nothing sent to WhatsApp.`,
        'ok',
      )
      if (ttsPlayer && result.audioClipId) {
        ttsPlayer.classList.remove('hidden')
        ttsPlayer.innerHTML = `<audio class="chat-audio" controls autoplay src="/api/whatsapp/audio/${encodeURIComponent(result.audioClipId)}"></audio>`
      }
      toast('TTS test ok')
    } catch (err) {
      const message = err instanceof Error ? err.message : 'TTS test failed'
      try {
        const cfg = await api.getConfig()
        state.config = cfg
      } catch {
        // ignore
      }
      const termsHint =
        /terms acceptance/i.test(message)
          ? `\n\nAccept Orpheus terms here:\n${state.config?.orpheusTermsUrl || 'https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english'}`
          : ''
      setFeedback(ttsFeedback, `${message}${termsHint}`, 'err')
      toast(message, 'err')
      if (state.section === 'autoReply') renderSection()
    }
  })
}

function prettyJson(value: unknown) {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

async function refreshAiActivity() {
  try {
    const res = await api.aiActivity(50)
    // Do not clobber a newer live SSE row with a slightly stale HTTP snapshot.
    const live =
      state.aiActivities.find((a) => a.pending || a.streaming) ||
      (state.selectedAiActivityId
        ? state.aiActivities.find((a) => a.id === state.selectedAiActivityId && a.streaming)
        : null)
    const merged = res.activities.map((remote) => {
      const local = state.aiActivities.find((a) => a.id === remote.id)
      if (!local) return remote
      if (local.streaming || (local.pending && (local.reply || '').length > (remote.reply || '').length)) {
        return { ...remote, ...local, steps: local.steps?.length ? local.steps : remote.steps }
      }
      return remote
    })
    for (const local of state.aiActivities) {
      if (!merged.some((a) => a.id === local.id) && (local.pending || local.streaming)) {
        merged.unshift(local)
      }
    }
    state.aiActivities = merged.slice(0, 80)
    state.aiTools = res.tools
    if (live && (live.pending || live.streaming)) {
      state.selectedAiActivityId = live.id
    }
    if (
      state.selectedAiActivityId &&
      !state.aiActivities.some((a) => a.id === state.selectedAiActivityId)
    ) {
      state.selectedAiActivityId = state.aiActivities[0]?.id || ''
    }
    if (!state.selectedAiActivityId && state.aiActivities[0]) {
      state.selectedAiActivityId = state.aiActivities[0].id
    }
  } catch {
    // keep existing list
  }
}

/** Sync paint AI activity from `state` (no loading flash, no network). */
function paintAiActivity() {
  const content = document.getElementById('content')
  if (!content || state.section !== 'aiActivity') return
  const detail = content.querySelector('.ai-activity-detail')
  const prevScroll = detail instanceof HTMLElement ? detail.scrollTop : 0
  content.innerHTML = renderAiActivity()
  bindAiActivity()
  const nextDetail = content.querySelector('.ai-activity-detail')
  if (nextDetail instanceof HTMLElement) nextDetail.scrollTop = prevScroll
  const pre = content.querySelector('.ai-pre-streaming')
  if (pre) pre.scrollTop = pre.scrollHeight
}

function stepStatusBadge(status: string) {
  if (status === 'failed') return statusBadge(false, 'done', 'failed')
  if (status === 'done') return statusBadge(true, 'done', 'failed')
  if (status === 'running') return statusBadge(null, 'done', 'failed', 'in progress')
  if (status === 'skipped') return statusBadge(null, 'done', 'failed', 'skipped')
  return statusBadge(null, 'done', 'failed', 'waiting')
}

function renderProgressBar(percent: number, pending: boolean) {
  const pct = Math.max(0, Math.min(100, Math.round(percent || 0)))
  return `
    <div class="ai-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
      <div class="ai-progress-track">
        <div class="ai-progress-fill${pending ? ' live' : ''}" style="width:${pct}%"></div>
      </div>
      <span class="ai-progress-label mono sm">${pct}%${pending ? ' · live' : ''}</span>
    </div>
  `
}

function renderPipelineSteps(steps: NonNullable<AiActivityEntry['steps']>) {
  if (!steps.length) return `<p class="empty">No step timeline for this older run.</p>`
  return `
    <ol class="ai-steps">
      ${steps
        .map((step, index) => {
          const icon =
            step.status === 'done'
              ? '✓'
              : step.status === 'failed'
                ? '✕'
                : step.status === 'running'
                  ? '●'
                  : step.status === 'skipped'
                    ? '–'
                    : String(index + 1)
          return `
            <li class="ai-step ai-step-${escapeHtml(step.status)}">
              <div class="ai-step-marker" aria-hidden="true">${icon}</div>
              <div class="ai-step-body">
                <div class="ai-step-top">
                  <strong>${escapeHtml(step.label)}</strong>
                  ${stepStatusBadge(step.status)}
                </div>
                ${step.detail ? `<div class="ai-step-detail">${escapeHtml(step.detail)}</div>` : ''}
                ${step.at ? `<div class="empty mono sm">${escapeHtml(step.at.replace('T', ' ').slice(0, 19))}</div>` : ''}
              </div>
            </li>
          `
        })
        .join('')}
    </ol>
  `
}

function renderAiActivity() {
  const selected =
    state.aiActivities.find((a) => a.id === state.selectedAiActivityId) || state.aiActivities[0] || null
  if (selected && state.selectedAiActivityId !== selected.id) {
    state.selectedAiActivityId = selected.id
  }

  const listHtml = state.aiActivities.length
    ? state.aiActivities
        .map((a) => {
          const active = selected?.id === a.id ? ' active' : ''
          const tools = a.toolCalls?.length || 0
          const pct = typeof a.progressPercent === 'number' ? a.progressPercent : a.pending ? 5 : a.ok ? 100 : 0
          const stepHint = a.pending && a.currentStepLabel ? a.currentStepLabel : null
          return `
            <button class="ai-activity-item${active}" type="button" data-ai-activity="${escapeHtml(a.id)}">
              <div class="ai-activity-item-top">
                <span class="mono sm">${escapeHtml(a.timestamp.replace('T', ' ').slice(0, 19))}</span>
                ${a.pending ? statusBadge(null, 'ok', 'fail', 'pending') : statusBadge(a.ok, 'ok', 'fail')}
              </div>
              <div class="ai-activity-q">${escapeHtml((a.question || '(no question)').slice(0, 120))}</div>
              <div class="ai-activity-mini-progress">
                <div class="ai-progress-track thin">
                  <div class="ai-progress-fill${a.pending ? ' live' : ''}" style="width:${pct}%"></div>
                </div>
                <span class="mono sm">${pct}%</span>
              </div>
              <div class="empty">${stepHint ? `${escapeHtml(stepHint)} · ` : ''}${escapeHtml(a.provider || '?')}${a.fallbackFrom ? ` (from ${escapeHtml(String(a.fallbackFrom))})` : ''} · ${escapeHtml(a.source)} · ${tools} tool${tools === 1 ? '' : 's'}${a.durationMs != null ? ` · ${a.durationMs}ms` : ''}${a.rateLimited ? ' · rate-limited' : ''}</div>
            </button>
          `
        })
        .join('')
    : `<p class="empty">No AI runs yet. Use Auto-reply → Test reply, or send a WhatsApp message with auto-reply on.</p>`

  const pct =
    typeof selected?.progressPercent === 'number'
      ? selected.progressPercent
      : selected?.pending
        ? 5
        : selected?.ok
          ? 100
          : 0

  const detailHtml = selected
    ? `
      <div class="ai-detail-block">
        <h3>Progress</h3>
        ${renderProgressBar(pct, Boolean(selected.pending))}
        ${
          selected.pending && selected.currentStepLabel
            ? `<p class="ai-now-step">Now: <strong>${escapeHtml(selected.currentStepLabel)}</strong></p>`
            : ''
        }
        ${renderPipelineSteps(selected.steps || [])}
      </div>
      <div class="ai-detail-block">
        <h3>Question</h3>
        <pre class="ai-pre">${escapeHtml(selected.question || '')}</pre>
      </div>
      <div class="ai-detail-block">
        <h3>${selected.streaming ? 'Live reply (streaming)' : 'Final reply'}</h3>
        <pre class="ai-pre${selected.streaming ? ' ai-pre-streaming' : ''}">${escapeHtml(
          selected.streaming || (selected.pending && selected.reply)
            ? `${selected.reply || ''}${selected.streaming ? '▍' : ''}`
            : selected.pending
              ? '(waiting for model…)'
              : selected.ok
                ? selected.reply || ''
                : selected.error || 'Failed',
        )}</pre>
      </div>
      ${
        selected.delivery
          ? `<div class="ai-detail-block">
              <h3>Delivery</h3>
              <pre class="ai-pre sm">${escapeHtml(prettyJson(selected.delivery))}</pre>
            </div>`
          : ''
      }
      <div class="ai-detail-block">
        <h3>API calls (${selected.toolCalls?.length || 0})</h3>
        ${
          selected.toolCalls?.length
            ? selected.toolCalls
                .map((call, index) => {
                  const req = call.request
                  return `
                    <details class="ai-tool-card" ${index === 0 ? 'open' : ''}>
                      <summary>
                        <strong>${escapeHtml(call.name)}</strong>
                        ${statusBadge(call.ok, 'ok', 'fail')}
                        <span class="mono sm">${req ? `${escapeHtml(req.method)} ${escapeHtml(req.path)} · ${req.status} · ${req.durationMs}ms` : 'no HTTP'}</span>
                      </summary>
                      <div class="ai-tool-body">
                        <p class="empty">Args</p>
                        <pre class="ai-pre sm">${escapeHtml(prettyJson(call.args || {}))}</pre>
                        <p class="empty">Request URL</p>
                        <pre class="ai-pre sm">${escapeHtml(req?.url || '(none)')}</pre>
                        <p class="empty">Response</p>
                        <pre class="ai-pre sm">${escapeHtml(prettyJson(call.response))}</pre>
                        ${call.error ? `<p class="feedback err">${escapeHtml(call.error)}</p>` : ''}
                      </div>
                    </details>
                  `
                })
                .join('')
            : `<p class="empty">No Slotani API tools were called for this answer (knowledge-only reply).</p>`
        }
      </div>
    `
    : `<p class="empty">Select a run on the left.</p>`

  return `
    <div class="card">
      <div class="row between">
        <div>
          <h2>AI activity</h2>
          <p class="empty">Live step-by-step: receive → STT (voice) → AI → tools → TTS → WhatsApp send. Progress % updates over SSE.</p>
        </div>
        <div class="row">
          <button class="btn" type="button" data-action="refresh-ai-activity">Refresh</button>
          <button class="btn danger" type="button" data-action="clear-ai-activity">Clear</button>
        </div>
      </div>
      <p class="empty">Allowlisted tools: ${escapeHtml((state.aiTools || []).join(', ') || 'loading…')}</p>
    </div>
    <div class="ai-activity-layout">
      <div class="card ai-activity-list">${listHtml}</div>
      <div class="card ai-activity-detail">${detailHtml}</div>
    </div>
  `
}

function bindAiActivity() {
  document.querySelectorAll<HTMLButtonElement>('[data-ai-activity]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedAiActivityId = btn.dataset.aiActivity || ''
      paintAiActivity()
    })
  })
  document.querySelector('[data-action="refresh-ai-activity"]')?.addEventListener('click', async () => {
    await refreshAiActivity()
    paintAiActivity()
    toast('AI activity refreshed')
  })
  document.querySelector('[data-action="clear-ai-activity"]')?.addEventListener('click', async () => {
    try {
      await api.clearAiActivity()
      state.aiActivities = []
      state.selectedAiActivityId = ''
      paintAiActivity()
      toast('AI activity cleared')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Clear failed', 'err')
    }
  })
}

function renderConfig() {
  const cfg = state.config
  return `
    <div class="card">
      <h2>Credentials</h2>
      <form id="config-form" class="form-grid">
        <div class="field">
          <label for="apiVersion">Meta Graph API version</label>
          <input id="apiVersion" name="apiVersion" value="${escapeHtml(cfg?.apiVersion || 'v21.0')}" placeholder="v21.0" />
        </div>
        <div class="field">
          <label for="accessToken">WhatsApp access token</label>
          <div class="token-row">
            <input id="accessToken" name="accessToken" type="password" placeholder="${escapeHtml(cfg?.hasAccessToken ? 'Leave blank to keep current token' : 'Paste temporary or system token')}" autocomplete="off" />
            <button class="btn" type="button" data-action="toggle-token">Show</button>
          </div>
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label for="phoneNumberId">Phone Number ID</label>
            <input id="phoneNumberId" name="phoneNumberId" value="${escapeHtml(cfg?.phoneNumberId || '')}" />
          </div>
          <div class="field">
            <label for="businessAccountId">WhatsApp Business Account ID</label>
            <input id="businessAccountId" name="businessAccountId" value="${escapeHtml(cfg?.businessAccountId || '')}" />
          </div>
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label for="testRecipient">Test recipient phone</label>
            <input id="testRecipient" name="testRecipient" value="${escapeHtml(cfg?.testRecipient || '')}" placeholder="97798XXXXXXXX" />
          </div>
          <div class="field">
            <label for="verifyToken">Webhook verify token</label>
            <input id="verifyToken" name="verifyToken" value="${escapeHtml(cfg?.verifyToken || '')}" />
          </div>
        </div>
        <div class="hosted-origin-panel">
          <span class="stat-label">Hosted as (auto)</span>
          <div class="copy-row">
            <code class="mono">${escapeHtml(cfg?.publicBaseUrl || window.location.origin)}</code>
            <button class="btn" type="button" data-copy="${escapeHtml(cfg?.publicBaseUrl || window.location.origin)}" data-label="Hosted origin">Copy</button>
          </div>
          <p class="empty">Set from the URL you opened this lab on. No need to paste a tunnel URL.</p>
        </div>
        <div class="row">
          <button class="btn primary" type="submit" id="save-config">Save configuration</button>
          <button class="btn" type="button" id="test-connection">Test connection</button>
        </div>
        <div id="config-feedback" class="feedback hidden"></div>
      </form>
    </div>
  `
}

function bindConfig() {
  const form = document.getElementById('config-form') as HTMLFormElement | null
  const tokenInput = document.getElementById('accessToken') as HTMLInputElement | null
  const feedback = document.getElementById('config-feedback')

  form?.querySelector('[data-action="toggle-token"]')?.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLButtonElement
    if (!tokenInput) return
    const show = tokenInput.type === 'password'
    tokenInput.type = show ? 'text' : 'password'
    btn.textContent = show ? 'Hide' : 'Show'
  })

  form?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const fd = new FormData(form)
    const accessToken = String(fd.get('accessToken') || '').trim()
    const payload = {
      apiVersion: String(fd.get('apiVersion') || '').trim(),
      phoneNumberId: String(fd.get('phoneNumberId') || '').trim(),
      businessAccountId: String(fd.get('businessAccountId') || '').trim(),
      testRecipient: String(fd.get('testRecipient') || '').trim(),
      verifyToken: String(fd.get('verifyToken') || '').trim(),
      ...(accessToken ? { accessToken } : {}),
    }

    try {
      setFeedback(feedback, 'Saving…')
      const result = await api.saveConfig(payload)
      state.config = result.config
      if (tokenInput) tokenInput.value = ''
      setFeedback(feedback, 'Configuration saved on the server.', 'ok')
      toast('Configuration saved')
      renderSection()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Save failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.getElementById('test-connection')?.addEventListener('click', async () => {
    try {
      setFeedback(feedback, 'Testing Meta Graph API…')
      const result = await api.testConnection()
      setFeedback(
        feedback,
        `Connection OK (live Meta response)\n${JSON.stringify(result.phone, null, 2)}`,
        'ok',
      )
      toast('Connection OK')
      await refreshAll(false)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Connection failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })
}

function renderSend() {
  const cfg = state.config
  return `
    <div class="card">
      <h2>Compose</h2>
      <form id="send-form" class="form-grid">
        <div class="field">
          <label for="to">Recipient phone number</label>
          <input id="to" name="to" value="${escapeHtml(cfg?.testRecipient || '')}" placeholder="97798XXXXXXXX" />
        </div>
        <div class="field">
          <label for="text">Message text</label>
          <textarea id="text" name="text" placeholder="Hello from the local WhatsApp playground"></textarea>
        </div>
        <div class="row">
          <button class="btn primary" type="submit" id="send-text">Send text message</button>
          <button class="btn" type="button" id="send-template">Send hello_world template</button>
        </div>
        <div id="send-feedback" class="feedback hidden"></div>
      </form>
    </div>
  `
}

function bindSend() {
  const form = document.getElementById('send-form') as HTMLFormElement | null
  const feedback = document.getElementById('send-feedback')

  form?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const fd = new FormData(form)
    const to = String(fd.get('to') || '')
    const text = String(fd.get('text') || '')
    await sendMessage({ to, text, type: 'text' }, feedback)
  })

  document.getElementById('send-template')?.addEventListener('click', async () => {
    const to = (document.getElementById('to') as HTMLInputElement | null)?.value || ''
    await sendMessage({ to, type: 'template' }, feedback)
  })
}

async function sendMessage(
  body: { to?: string; text?: string; type: 'text' | 'template' },
  feedback: HTMLElement | null,
) {
  try {
    setFeedback(feedback, 'Sending via Meta Cloud API…')
    const result = await api.send(body)
    setFeedback(
      feedback,
      `Success (live Meta API)\nMessage ID: ${result.messageId || '-'}\n\n${JSON.stringify(result.meta, null, 2)}`,
      'ok',
    )
    toast('Message accepted by Meta')
    await refreshAll(false)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Send failed'
    setFeedback(feedback, message, 'err')
    toast(message, 'err')
  }
}

function ensureSelectedChat() {
  const channel = state.chatChannel
  if (channel === 'instagram') {
    state.conversations = buildConversationsFromEvents(state.events, 'instagram')
  } else {
    const fromEvents = buildConversationsFromEvents(state.events, 'whatsapp')
    state.conversations =
      state.waConversations.length > 0 ? state.waConversations : fromEvents
  }

  if (state.selectedChatPhone && state.conversations.some((c) => c.phone === state.selectedChatPhone)) {
    return state.selectedChatPhone
  }

  const igDefault = String(state.config?.instagram?.testRecipientIgsid || '').trim()
  const fallback =
    state.conversations[0]?.phone ||
    (channel === 'instagram'
      ? igDefault
      : normalizePhone(state.config?.testRecipient) || peerPhoneFromEvents(state.events) || '')
  state.selectedChatPhone = fallback
  return fallback
}

function renderMessages() {
  const cfg = state.config
  const channel = state.chatChannel
  const ig = cfg?.instagram
  const selected = ensureSelectedChat()
  const conversations = state.conversations
  const messages = conversationEvents(state.events, selected, channel)
  const businessLabel =
    channel === 'instagram'
      ? ig?.username
        ? `@${ig.username}`
        : ig?.igUserId || 'Instagram'
      : cfg?.verifiedName || cfg?.displayPhoneNumber || 'Your WhatsApp number'
  const selectedMeta = conversations.find((c) => c.phone === selected)
  const emptyHint =
    channel === 'instagram'
      ? 'No Instagram contacts yet. Wait for a DM to your connected account, use Simulate inbound on Instagram setup, or start a chat with an IGSID.'
      : 'No contacts yet. Simulate a customer message, or wait for a real inbound WhatsApp webhook.'

  return `
    <div class="chat-layout">
      <aside class="chat-list-panel">
        <div class="chat-list-head">
          <strong>Chats</strong>
          <div class="row" style="gap:0.35rem">
            ${
              channel === 'whatsapp'
                ? `<button class="btn ghost" type="button" id="chat-simulate-inbound" title="Pretend a customer texted you">Simulate in</button>`
                : ''
            }
            <button class="btn ghost" type="button" id="chat-new">New</button>
          </div>
        </div>
        <div class="chat-channel-toggle" role="tablist" aria-label="Chat channel">
          <button class="chat-channel-btn${channel === 'whatsapp' ? ' active' : ''}" type="button" data-chat-channel="whatsapp">WhatsApp</button>
          <button class="chat-channel-btn${channel === 'instagram' ? ' active' : ''}" type="button" data-chat-channel="instagram">Instagram</button>
        </div>
        <div class="chat-list" id="chat-list">
          ${
            conversations.length === 0
              ? `<p class="empty" style="padding:0.75rem">${escapeHtml(emptyHint)}</p>`
              : conversations
                  .map((c) => {
                    const active = c.phone === selected ? ' active' : ''
                    const label =
                      channel === 'instagram' && c.phone.length > 8
                        ? `${c.phone.slice(0, 4)}…${c.phone.slice(-4)}`
                        : c.phone
                    return `
                    <button class="chat-list-item${active}" type="button" data-chat-phone="${escapeHtml(c.phone)}">
                      <div class="chat-list-avatar">${escapeHtml(c.phone.slice(-2))}</div>
                      <div class="chat-list-body">
                        <strong title="${escapeHtml(c.phone)}">${escapeHtml(label)}</strong>
                        <span>${escapeHtml(c.lastText || 'No messages')}</span>
                      </div>
                      <small>${escapeHtml(formatChatTime(c.lastAt))}</small>
                    </button>`
                  })
                  .join('')
          }
        </div>
      </aside>

      <div class="chat-shell">
        <header class="chat-header">
          <div class="chat-avatar" aria-hidden="true">${escapeHtml((selected || (channel === 'instagram' ? 'IG' : 'WA')).slice(-2))}</div>
          <div class="chat-header-text">
            <strong>${escapeHtml(selected || 'Select a chat')}</strong>
            <span>${
              selected
                ? `via ${escapeHtml(businessLabel)} · ${selectedMeta?.count || messages.length} msgs${
                    channel === 'whatsapp'
                      ? ` · memory ${state.selectedMemoryCount || selectedMeta?.memoryCount || 0}`
                      : ''
                  }`
                : channel === 'instagram'
                  ? 'Pick an Instagram contact (IGSID) on the left'
                  : 'Pick a contact on the left'
            }</span>
          </div>
          <div class="chat-header-meta">
            ${
              channel === 'instagram'
                ? statusBadge(Boolean(ig?.connected), 'IG on', 'IG off')
                : statusBadge(Boolean(cfg?.connected), 'API on', 'API off')
            }
            ${
              channel === 'whatsapp'
                ? statusBadge(Boolean(cfg?.autoReplyReady), 'AI on', 'AI off')
                : statusBadge(Boolean(ig?.webhookSubscribed), 'Subscribed', 'Not subscribed')
            }
            ${
              selected && channel === 'whatsapp'
                ? `<button class="btn" type="button" id="chat-clear-memory" title="Forget AI memory for this number">Clear memory</button>`
                : ''
            }
          </div>
        </header>

        <div class="chat-thread" id="chat-thread">
          ${
            !selected
              ? `<div class="chat-empty"><p>Select a chat</p><span>${
                  channel === 'instagram'
                    ? 'Each Instagram-scoped ID (IGSID) has its own thread.'
                    : 'Each phone number has its own thread.'
                }</span></div>`
              : messages.length === 0
                ? `<div class="chat-empty">
                    <p>No messages with ${escapeHtml(selected)}</p>
                    <span>${
                      channel === 'instagram'
                        ? 'Send below, or ask that person to DM your connected Instagram account.'
                        : 'Send below, or wait for this number to message you.'
                    }</span>
                  </div>`
                : messages
                    .map((m) => {
                      const incoming = m.direction === 'incoming' || m.type === 'incoming_message'
                      const status =
                        m.status && !incoming
                          ? `<span class="chat-status">${escapeHtml(m.status)}</span>`
                          : ''
                      const voiceMeta = channel === 'whatsapp' ? voiceBubbleMeta(m) : ''
                      const clipId =
                        m.audioClipId ||
                        (m.payload as { audioClipId?: string } | null)?.audioClipId ||
                        null
                      const player =
                        channel === 'whatsapp' && clipId
                          ? `<audio class="chat-audio" controls preload="none" src="/api/whatsapp/audio/${encodeURIComponent(clipId)}">
                               Your browser cannot play this audio.
                             </audio>`
                          : channel === 'whatsapp' && m.messageType === 'audio'
                            ? `<p class="empty chat-audio-missing">Playback unavailable (clip expired or not stored)</p>`
                            : ''
                      return `
                      <div class="chat-row ${incoming ? 'in' : 'out'}">
                        <div class="bubble ${incoming ? 'in' : 'out'}${m.messageType === 'audio' ? ' voice' : ''}">
                          ${voiceMeta}
                          ${player}
                          <div class="bubble-text">${escapeHtml(m.messageText || '[no text]')}</div>
                          <div class="bubble-meta">
                            <span>${escapeHtml(formatChatTime(m.timestamp))}</span>
                            ${m.messageType && m.messageType !== 'text' && m.messageType !== 'audio' ? `<span>${escapeHtml(m.messageType)}</span>` : ''}
                            ${status}
                          </div>
                        </div>
                      </div>`
                    })
                    .join('')
          }
        </div>

        ${
          channel === 'whatsapp' && !cfg?.configured
            ? `<p class="empty" style="padding:0.5rem 0.75rem 0">Meta not connected. Use <strong>Simulate in</strong> to test customer → AI → Chat (lab_local). Real phones need WhatsApp Connect.</p>`
            : ''
        }
        <form class="chat-composer" id="chat-form">
          <input
            class="chat-to"
            id="chat-to"
            name="to"
            value="${escapeHtml(
              selected ||
                (channel === 'instagram'
                  ? ig?.testRecipientIgsid || ''
                  : cfg?.testRecipient || ''),
            )}"
            placeholder="${channel === 'instagram' ? 'Recipient IGSID' : 'Recipient phone'}"
            aria-label="${channel === 'instagram' ? 'Recipient Instagram-scoped ID' : 'Recipient phone'}"
          />
          <textarea
            id="chat-text"
            name="text"
            rows="1"
            placeholder="${
              selected
                ? channel === 'whatsapp' && !cfg?.configured
                  ? 'Type then Simulate in (customer message) — or Connect WhatsApp to Send'
                  : 'Type a message'
                : channel === 'instagram'
                  ? 'Select or enter an IGSID first'
                  : 'Select or enter a phone first'
            }"
            aria-label="Message text"
          ></textarea>
          <button class="btn primary chat-send" type="submit">Send</button>
        </form>
        <div id="chat-feedback" class="feedback hidden chat-feedback"></div>
      </div>
    </div>
  `
}

async function refreshSelectedMemory(phone: string) {
  const normalized = normalizePhone(phone)
  if (!normalized) {
    state.selectedMemoryCount = 0
    return
  }
  try {
    const memory = await api.getMemory(normalized)
    state.selectedMemoryCount = memory.count
  } catch {
    state.selectedMemoryCount = 0
  }
}

function bindChat() {
  const thread = document.getElementById('chat-thread')
  if (thread) thread.scrollTop = thread.scrollHeight
  const channel = state.chatChannel

  if (state.selectedChatPhone && channel === 'whatsapp') {
    void refreshSelectedMemory(state.selectedChatPhone).then(() => {
      const label = document.querySelector('.chat-header-text span')
      if (label && state.selectedChatPhone) {
        const cfg = state.config
        const businessLabel = cfg?.verifiedName || cfg?.displayPhoneNumber || 'Your WhatsApp number'
        const selectedMeta = state.conversations.find((c) => c.phone === state.selectedChatPhone)
        label.textContent = `via ${businessLabel} · ${selectedMeta?.count || 0} msgs · memory ${state.selectedMemoryCount}`
      }
    })
  }

  document.querySelectorAll<HTMLButtonElement>('[data-chat-channel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.chatChannel === 'instagram' ? 'instagram' : 'whatsapp'
      if (state.chatChannel === next) return
      state.chatChannel = next
      state.selectedChatPhone = ''
      state.selectedMemoryCount = 0
      ensureSelectedChat()
      renderSection()
    })
  })

  document.getElementById('chat-simulate-inbound')?.addEventListener('click', async () => {
    if (state.chatChannel !== 'whatsapp') return
    const feedback = document.getElementById('chat-feedback')
    const textArea = document.getElementById('chat-text') as HTMLTextAreaElement | null
    const toInput = document.getElementById('chat-to') as HTMLInputElement | null
    const from =
      normalizePhone(toInput?.value || state.selectedChatPhone || state.config?.testRecipient || '') ||
      '9779800000001'
    const text =
      String(textArea?.value || '').trim() ||
      'Hello from lab simulate-inbound'
    try {
      setFeedback(feedback, `Simulating customer message from ${from}…`)
      state.section = 'messages'
      state.selectedChatPhone = from
      const result = await api.simulateWhatsAppInbound({ from, text })
      if (textArea) textArea.value = ''
      setFeedback(
        feedback,
        `${result.note || 'Simulated inbound'}\nFrom ${result.from} · ${result.messageId || ''}`,
        'ok',
      )
      toast(result.whatsappConfigured ? 'Simulated inbound (live Meta send if auto-reply on)' : 'Simulated inbound → AI → lab Chat')
      // SSE should paint Chat; light refresh keeps conversations in sync if SSE lags.
      void api.events(80).then((res) => {
        for (const event of [...res.events].reverse()) mergeEvent(event)
        state.waConversations = buildConversationsFromEvents(state.events, 'whatsapp')
        ensureSelectedChat()
        if (state.section === 'messages') renderSection()
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Simulate inbound failed'
      setFeedback(feedback, message, 'err')
      toast(message, 'err')
    }
  })

  document.querySelectorAll<HTMLButtonElement>('[data-chat-phone]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id =
        state.chatChannel === 'instagram'
          ? String(btn.dataset.chatPhone || '').trim()
          : normalizePhone(btn.dataset.chatPhone)
      state.selectedChatPhone = id
      renderSection()
    })
  })

  document.getElementById('chat-clear-memory')?.addEventListener('click', async () => {
    const phone = state.selectedChatPhone
    if (!phone || state.chatChannel !== 'whatsapp') return
    const ok = window.confirm(`Clear AI memory for ${phone}? The bot will forget earlier turns for this number.`)
    if (!ok) return
    try {
      await api.clearMemory(phone)
      state.selectedMemoryCount = 0
      toast('Chat memory cleared')
      renderSection()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not clear memory', 'err')
    }
  })

  document.getElementById('chat-new')?.addEventListener('click', () => {
    if (state.chatChannel === 'instagram') {
      const igsid = window.prompt(
        'New Instagram chat (recipient IGSID from an inbound DM)',
        state.config?.instagram?.testRecipientIgsid || '',
      )
      if (!igsid) return
      const id = igsid.trim()
      if (!id) {
        toast('Enter a valid Instagram-scoped ID', 'err')
        return
      }
      if (!state.conversations.some((c) => c.phone === id)) {
        state.conversations = [{ phone: id, lastText: null, lastAt: null, count: 0 }, ...state.conversations]
      }
      state.selectedChatPhone = id
      renderSection()
      return
    }
    const phone = window.prompt('New chat phone number (with country code)', state.config?.testRecipient || '')
    if (!phone) return
    const normalized = normalizePhone(phone)
    if (!normalized) {
      toast('Enter a valid phone number', 'err')
      return
    }
    if (!state.waConversations.some((c) => c.phone === normalized)) {
      state.waConversations = [
        { phone: normalized, lastText: null, lastAt: null, count: 0 },
        ...state.waConversations,
      ]
    }
    state.selectedChatPhone = normalized
    ensureSelectedChat()
    renderSection()
  })

  const form = document.getElementById('chat-form') as HTMLFormElement | null
  const feedback = document.getElementById('chat-feedback')
  const textArea = document.getElementById('chat-text') as HTMLTextAreaElement | null
  const toInput = document.getElementById('chat-to') as HTMLInputElement | null

  toInput?.addEventListener('change', () => {
    if (state.chatChannel === 'instagram') {
      const id = toInput.value.trim()
      if (!id) return
      state.selectedChatPhone = id
      if (!state.conversations.some((c) => c.phone === id)) {
        state.conversations = [{ phone: id, lastText: null, lastAt: null, count: 0 }, ...state.conversations]
      }
      return
    }
    const normalized = normalizePhone(toInput.value)
    if (!normalized) return
    state.selectedChatPhone = normalized
    if (!state.waConversations.some((c) => c.phone === normalized)) {
      state.waConversations = [
        { phone: normalized, lastText: null, lastAt: null, count: 0 },
        ...state.waConversations,
      ]
    }
    ensureSelectedChat()
  })

  textArea?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      form?.requestSubmit()
    }
  })

  form?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const fd = new FormData(form)
    const text = String(fd.get('text') || '').trim()
    if (!text) {
      setFeedback(feedback, 'Type a message first.', 'warn')
      return
    }
    if (state.chatChannel === 'instagram') {
      const to = String(fd.get('to') || '').trim()
      if (!to) {
        setFeedback(feedback, 'Choose or enter an Instagram recipient IGSID first.', 'warn')
        return
      }
      state.selectedChatPhone = to
      try {
        setFeedback(feedback, 'Sending via Instagram Messaging API…')
        const result = await api.sendInstagram({ to, text })
        if (result.config && state.config) {
          state.config = { ...state.config, instagram: result.config }
        }
        setFeedback(
          feedback,
          `Success (Instagram)\nMessage ID: ${result.messageId || '-'}\n\n${JSON.stringify(result.meta, null, 2)}`,
          'ok',
        )
        toast('Instagram message accepted by Meta')
        await refreshAll(false)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Send failed'
        setFeedback(feedback, message, 'err')
        toast(message, 'err')
      }
      if (textArea) textArea.value = ''
      return
    }
    const to = normalizePhone(String(fd.get('to') || ''))
    if (!to) {
      setFeedback(feedback, 'Choose or enter a phone number first.', 'warn')
      return
    }
    state.selectedChatPhone = to
    await sendMessage({ to, text, type: 'text' }, feedback)
    if (textArea) textArea.value = ''
  })
}

function renderEvents() {
  return `
    <div class="card">
      <h2>Event log</h2>
      <div class="list">
        ${
          state.events.length === 0
            ? `<p class="empty">Waiting for webhook POSTs and API sends…</p>`
            : state.events
                .map(
                  (e) => `
              <details class="event">
                <summary>
                  <div class="event-head">
                    <span class="${eventPill(e.type)}">${escapeHtml(e.type)}</span>
                    <span>${escapeHtml(formatTime(e.timestamp))}</span>
                    <span>from ${escapeHtml(e.sender || '-')}</span>
                    <span>to ${escapeHtml(e.recipient || '-')}</span>
                    <span class="mono">${escapeHtml(e.messageId || '')}</span>
                    ${e.status ? `<span class="pill gray">${escapeHtml(e.status)}</span>` : ''}
                  </div>
                </summary>
                <pre>${escapeHtml(JSON.stringify(e.payload, null, 2))}</pre>
              </details>`,
                )
                .join('')
        }
      </div>
    </div>
  `
}

function renderWebhook() {
  const cfg = state.config
  const base = hostedOrigin(cfg?.publicBaseUrl)
  const callback = labPath('/webhooks/whatsapp', base)
  const igCallback = labPath('/webhooks/instagram', base)
  const verify = cfg?.verifyToken || 'mero_whatsapp_webhook_secret_2026'
  const igVerify = cfg?.instagram?.verifyToken || ''
  const verified = Boolean(cfg?.webhookVerifiedAt)
  const igVerified = Boolean(cfg?.instagram?.webhookVerifiedAt)

  return `
    <div class="grid grid-2">
      <div class="card">
        <h2>Local webhooks</h2>
        <div class="form-grid">
          <div>
            <div class="stat-label">WhatsApp verification</div>
            <div>${statusBadge(verified ? true : false, 'Verified', 'Not verified yet')}</div>
            <p class="empty">${escapeHtml(cfg?.webhookVerifiedAt ? `Last verified ${formatTime(cfg.webhookVerifiedAt)}` : 'Meta has not called GET /webhooks/whatsapp yet.')}</p>
          </div>
          <div>
            <div class="stat-label">WhatsApp callback URL</div>
            <div class="copy-row">
              <code class="mono">${escapeHtml(callback)}</code>
              <button class="btn" type="button" data-copy="${escapeHtml(callback)}" data-label="WhatsApp callback">Copy</button>
            </div>
          </div>
          <div>
            <div class="stat-label">Instagram verification</div>
            <div>${statusBadge(igVerified ? true : false, 'Verified', 'Not verified yet')}</div>
          </div>
          <div>
            <div class="stat-label">Instagram callback URL</div>
            <div class="copy-row">
              <code class="mono">${escapeHtml(igCallback)}</code>
              <button class="btn" type="button" data-copy="${escapeHtml(igCallback)}" data-label="Instagram callback">Copy</button>
            </div>
          </div>
          <div>
            <div class="stat-label">WhatsApp verify token</div>
            <div class="copy-row">
              <code class="mono">${escapeHtml(verify)}</code>
              <button class="btn" type="button" data-copy="${escapeHtml(verify)}" data-label="WhatsApp verify token">Copy</button>
            </div>
          </div>
          <div>
            <div class="stat-label">Instagram verify token</div>
            <div class="copy-row">
              <code class="mono">${escapeHtml(igVerify || '(set on Instagram screen)')}</code>
              <button class="btn" type="button" data-copy="${escapeHtml(igVerify)}" data-label="Instagram verify token" ${igVerify ? '' : 'disabled'}>Copy</button>
            </div>
          </div>
          <div class="hosted-origin-panel ${isLocalHostOrigin(base) ? 'warn-local' : ''}">
            <span class="stat-label">Public site domain</span>
            <div class="copy-row">
              <code class="mono">${escapeHtml(base)}</code>
              <button class="btn" type="button" data-copy="${escapeHtml(base)}" data-label="Public site domain">Copy</button>
            </div>
          </div>
        </div>
      </div>
      <div class="card">
        <h2>Setup steps</h2>
        <ol class="steps">
          <li>Open this UI on your public HTTPS domain (not localhost).</li>
          <li>Playground settings → save Public site domain, or Instagram → Use this site domain.</li>
          <li>Copy Callback URLs above into Meta (WhatsApp and Instagram separately).</li>
          <li>Instagram menu → Configure webhooks + Subscribe fields.</li>
          <li>Send a test DM / WhatsApp message and watch Webhook events.</li>
        </ol>
      </div>
    </div>
  `
}

function bindWebhook() {
  app.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void copyText(btn.dataset.copy || '', btn.dataset.label || 'value')
    })
  })
}

function setFeedback(el: HTMLElement | null, message: string, kind?: 'ok' | 'err' | 'warn') {
  if (!el) return
  el.classList.remove('hidden', 'ok', 'err', 'warn')
  if (kind) el.classList.add(kind)
  el.textContent = message
}

async function refreshAll(showToast: boolean) {
  state.loading = true
  const refreshBtn = app.querySelector<HTMLButtonElement>('[data-action="refresh"]')
  if (refreshBtn) {
    refreshBtn.disabled = true
    refreshBtn.textContent = 'Refreshing…'
  }

  try {
    await syncHostedOriginFromBrowser()
    const [config, health, events, conversations, aiActivity, playground] = await Promise.all([
      api.getConfig(),
      api.health(),
      api.events(200),
      api.conversations().catch(() => ({ conversations: [] as ConversationSummary[] })),
      api.aiActivity(50).catch(() => ({ activities: [] as AiActivityEntry[], tools: [] as string[] })),
      api.getPlaygroundSettings().catch(() => null),
    ])
    state.config = config
    state.playground = playground?.settings || state.playground
    state.health = health
    state.events = events.events
    state.waConversations =
      conversations.conversations.length > 0
        ? conversations.conversations
        : buildConversationsFromEvents(events.events, 'whatsapp')
    state.aiActivities = aiActivity.activities
    state.aiTools = aiActivity.tools || []
    if (!state.selectedAiActivityId && state.aiActivities[0]) {
      state.selectedAiActivityId = state.aiActivities[0].id
    }
    ensureSelectedChat()
    if (showToast) toast('Refreshed')
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Backend unreachable. Start the server on :3001', 'err')
  } finally {
    state.loading = false
    renderShell()
  }
}

function isFormDraftSection(section: Section = state.section) {
  // Full re-render wipes radio/checkbox/textarea drafts on these pages.
  return (
    section === 'autoReply' ||
    section === 'config' ||
    section === 'send' ||
    section === 'playground'
  )
}

function startLiveUpdates() {
  openEventStream((data) => {
    const payload = data as {
      kind?: string
      event?: StoredEvent
      webhookVerifiedAt?: string
      activity?: AiActivityEntry
    }
    if (payload.kind === 'ai_activity' && payload.activity) {
      state.aiActivities = [
        payload.activity,
        ...state.aiActivities.filter((a) => a.id !== payload.activity!.id),
      ].slice(0, 80)
      // Follow live runs (especially Ollama token streaming)
      if (payload.activity.pending || payload.activity.streaming) {
        state.selectedAiActivityId = payload.activity.id
      }
      // Paint from SSE state only - never full renderSection (that refetches + flashes Loading).
      if (state.section === 'aiActivity') paintAiActivity()
    }
    if (payload.kind === 'ai_activity_cleared') {
      state.aiActivities = []
      state.selectedAiActivityId = ''
      if (state.section === 'aiActivity') paintAiActivity()
    }
    if ((payload.kind === 'event' || payload.kind === 'event_update') && payload.event) {
      if (payload.kind === 'event_update') upsertEvent(payload.event)
      else mergeEvent(payload.event)
      const ch = eventChannel(payload.event)
      if (ch === 'whatsapp') {
        state.waConversations = buildConversationsFromEvents(state.events, 'whatsapp')
      }
      ensureSelectedChat()
      if (payload.kind === 'event' && payload.event.type === 'incoming_message') {
        if (state.chatChannel === ch) {
          const phone = contactIdForEvent(payload.event, ch)
          if (phone) state.selectedChatPhone = phone
        }
        if (state.config && ch === 'whatsapp') {
          state.config = {
            ...state.config,
            messagesReceived: state.config.messagesReceived + 1,
          }
        }
      }
      if (payload.kind === 'event' && payload.event.type === 'outgoing_message' && state.config) {
        state.config = {
          ...state.config,
          messagesSent: state.config.messagesSent + 1,
        }
      }
      if (payload.kind === 'event' && payload.event.type === 'webhook_verification' && state.config) {
        state.config = {
          ...state.config,
          webhookVerifiedAt: payload.event.timestamp,
        }
      }
      // Skip form pages so provider radios / knowledge edits are not reset mid-edit.
      if (!isFormDraftSection()) renderSection()
    }
    if (payload.kind === 'health' && payload.webhookVerifiedAt && state.config) {
      state.config = { ...state.config, webhookVerifiedAt: payload.webhookVerifiedAt }
      if (state.section === 'overview' || state.section === 'webhook') renderSection()
    }
    if (payload.kind === 'connection') {
      void api.getConfig().then((config) => {
        state.config = config
        if (state.section === 'integrations' || state.section === 'overview') renderSection()
      })
    }
  })

  // Fallback poll in case SSE drops
  setInterval(() => {
    void api
      .events(50)
      .then((res) => {
        let changed = false
        for (const event of [...res.events].reverse()) {
          const before = state.events.length
          mergeEvent(event)
          if (state.events.length !== before) changed = true
        }
        if (state.config) {
          state.config = {
            ...state.config,
            messagesSent: res.messagesSent,
            messagesReceived: res.messagesReceived,
            webhookVerifiedAt: res.webhookVerifiedAt,
          }
        }
        if (changed && !isFormDraftSection()) renderSection()
      })
      .catch(() => {
        // quiet - toast only on manual refresh
      })
  }, 8000)
}

document.title = 'WhatsApp Cloud Lab'
renderShell()
void refreshAll(false).then(() => startLiveUpdates())
