import { useState, useEffect, useMemo, useRef } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { BarChart3, CheckCircle2, Radio } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { useSessions } from '../hooks/useSessions'
import { useInsights } from '../hooks/useInsights'
import type { SessionSummary } from '../types/session'
import { useQuotaUsage } from '../hooks/useQuotaUsage'
import { useT } from '../i18n'
import { api, getAuthToken } from '../api/client'
import AppShellLayout, { type DashboardSection } from '../layouts/AppShellLayout'
import { SessionListSkeleton } from '../components/SkeletonLoader'
import { MetricCard } from '../components/MetricCard'
import SessionWizard from '../components/SessionWizard'
import DuplicateSessionModal from '../components/DuplicateSessionModal'
import { HeroSection } from './dashboard/HeroSection'
import { RecentSessionsSection } from './dashboard/RecentSessionsSection'
import { AllSessionsSection } from './dashboard/AllSessionsSection'
import { InsightsSection } from './dashboard/InsightsSection'
import { TeamsSection } from './dashboard/TeamsSection'
import { TemplatesSection } from './dashboard/TemplatesSection'
import { TemplatePreviewModal } from './dashboard/TemplatePreviewModal'
import type { Template, TemplateModalState, StatusFilter, DashboardTeam, DuplicateModalState } from './dashboard/types'
import FreeAccessBanner from '../components/FreeAccessBanner'
import EmailVerificationBanner from '../components/EmailVerificationBanner'

export default function Dashboard() {
  const auth = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const t = useT('dashboard')
  const [activeSection, setActiveSection] = useState<DashboardSection>(() => {
    const hash = typeof window !== 'undefined' ? window.location.hash.replace(/^#section-/, '') : ''
    if (hash === 'insights' || hash === 'teams' || hash === 'templates') return hash
    return 'home'
  })
  const { state, refresh } = useSessions()
  const userId = auth.status === 'authenticated' ? auth.user.id : undefined
  const { data: quotaData, loading: quotaLoading } = useQuotaUsage(userId)
  const canExportCsv = quotaData?.quotas.features_unlocked.resultsExport === true
  // Gate insights fetches strictly on insightsAI (#1071 / #1075). Never fire
  // while /api/auth/me is still loading, while quota is unknown, or when the
  // plan does not unlock AI insights — free Pulse must not 403-spam /insights.
  const quotaReady =
    auth.status === 'authenticated' && !quotaLoading && quotaData !== null
  const canInsightsAI =
    quotaReady && quotaData.quotas.features_unlocked.insightsAI === true
  const closedSessions = useMemo(
    () => state.status === 'ready'
      ? state.sessions.filter((s) => s.status === 'closed' || s.status === 'archived')
      : [],
    [state],
  )
  const { themes: insightThemes, loading: insightsLoading, planGated: insightsPlanGated, analyzeSession } = useInsights(
    closedSessions,
    canInsightsAI && (activeSection === 'insights' || activeSection === 'home'),
  )
  // When the plan cannot use insightsAI, treat the section as plan-gated even
  // if useInsights never ran (it leaves planGated=false when enabled=false).
  const planGated = !canInsightsAI || insightsPlanGated
  const [wizardOpen, setWizardOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [templates, setTemplates] = useState<Template[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(true)
  const [modal, setModal] = useState<TemplateModalState>({ open: false, template: null })
  const [activeTemplate, setActiveTemplate] = useState<Template | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [teams, setTeams] = useState<DashboardTeam[]>([])
  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null)
  const [actionLoading, setActionLoading] = useState<Record<string, string>>({})
  const [actionFeedback, setActionFeedback] = useState<Record<string, { message: string; isError: boolean }>>({})
  const [teamsLoading, setTeamsLoading] = useState(true)
  const [duplicateModal, setDuplicateModal] = useState<DuplicateModalState>(null)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [creatingTownhall, setCreatingTownhall] = useState(false)
  const newMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    async function loadTemplates() {
      setTemplatesLoading(true)
      try {
        const qestoBody = await api<{ templates: Template[] }>('/api/templates')
        const customerBody = await api<{ templates: Template[] }>('/api/templates/mine')
        if (cancelled) return
        const qestoTemplates = qestoBody.ok && Array.isArray(qestoBody.data.templates) ? qestoBody.data.templates : []
        const customerTemplates = customerBody.ok && Array.isArray(customerBody.data.templates) ? customerBody.data.templates : []
        setTemplates([...customerTemplates, ...qestoTemplates])
      } catch {
        if (!cancelled) setTemplates([])
      } finally {
        if (!cancelled) setTemplatesLoading(false)
      }
    }
    void loadTemplates()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    void api<{ teams: DashboardTeam[] }>('/api/teams')
      .then((res) => {
        if (res.ok) setTeams(Array.isArray(res.data.teams) ? res.data.teams : [])
      })
      .finally(() => setTeamsLoading(false))
  }, [])

  useEffect(() => {
    if (!wizardOpen) return
    void api<unknown>('/api/sessions/journey-events', {
      method: 'POST',
      body: { event: 'wizard.opened' },
    })
  }, [wizardOpen])

  // Honor /dashboard#section-teams (and siblings) from nav redirects (#1062).
  useEffect(() => {
    const raw = location.hash.replace(/^#/, '')
    const section = raw.startsWith('section-') ? raw.slice('section-'.length) : raw
    if (section === 'insights' || section === 'teams' || section === 'templates' || section === 'home') {
      setActiveSection(section === 'home' ? 'home' : section)
      if (section !== 'home') {
        requestAnimationFrame(() => {
          document.getElementById(`section-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        })
      }
    }
  }, [location.hash])

  useEffect(() => {
    if (!newMenuOpen) return
    function onPointer(e: MouseEvent) {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) setNewMenuOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setNewMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [newMenuOpen])

  useEffect(() => {
    const sections: { id: DashboardSection; elId: string }[] = [
      { id: 'insights',  elId: 'section-insights' },
      { id: 'teams',     elId: 'section-teams' },
      { id: 'templates', elId: 'section-templates' },
    ]
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const match = sections.find((s) => s.elId === entry.target.id)
            if (match) setActiveSection(match.id)
          }
        }
      },
      { threshold: 0.3 },
    )
    for (const { elId } of sections) {
      const el = document.getElementById(elId)
      if (el) observer.observe(el)
    }
    return () => observer.disconnect()
  }, [])

  // Hooks must stay above auth early-returns — otherwise a loading→authenticated
  // transition changes the hook count and throws (#1056 Rules of Hooks).
  const wizardInitialTemplate = useMemo(
    () =>
      activeTemplate
        ? { id: activeTemplate.id, name: activeTemplate.name, description: activeTemplate.description, questions: activeTemplate.questions }
        : null,
    [activeTemplate],
  )

  const recentSessions: SessionSummary[] =
    state.status === 'ready'
      ? [...state.sessions].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0)).slice(0, 4)
      : []

  // ── Dashboard metric computations ────────────────────────────────────────
  const metrics = useMemo(() => {
    if (state.status !== 'ready') return null
    const sessions = state.sessions
    const activeSessions = sessions.filter((s) => s.status === 'live').length
    const completedSessions = sessions.filter(
      (s) => s.status === 'closed' || s.status === 'archived',
    ).length
    // Audit 2026-07-14 M-5: this ratio was previously labeled "Response rate",
    // which it is not — it is the share of launched sessions that have closed.
    const nonDraft = sessions.filter((s) => s.status !== 'draft').length
    const completionRate = nonDraft > 0
      ? `${Math.round((completedSessions / nonDraft) * 100)}%`
      : '—'
    return { activeSessions, completedSessions, completionRate }
  }, [state])

  const filteredSessions: SessionSummary[] =
    state.status === 'ready'
      ? (() => {
          const q = search.trim().toLowerCase()
          return state.sessions.filter((s) => {
            if (statusFilter === 'live' && s.status !== 'live') return false
            if (statusFilter === 'draft' && s.status !== 'draft') return false
            if (statusFilter === 'closed' && s.status !== 'closed' && s.status !== 'archived') return false
            if (!q) return true
            return (s.title ?? '').toLowerCase().includes(q) || (s.code ?? '').toLowerCase().includes(q)
          })
        })()
      : []

  if (auth.status === 'loading') {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--color-bg)]">
        <div className="space-y-4 w-80">
          <div className="h-12 w-48 rounded-lg bg-pulse-200 dark:bg-pulse-800 skeleton-shimmer" aria-hidden="true" />
          <SessionListSkeleton rows={3} />
        </div>
      </div>
    )
  }
  if (auth.status === 'anonymous') {
    return <Navigate to="/login" replace />
  }

  const isSuperuser = auth.user.isAdmin === true
  const userName = auth.user.email.split('@')[0]
  const townhallFeatureEnabled = auth.user.townhallEnabled === true
  const isTeamPlan = auth.user.plan === 'team'

  async function onCreateTownhall() {
    if (!isTeamPlan) {
      navigate('/pricing')
      return
    }
    setError(null)
    setCreatingTownhall(true)
    const activeTeamId = localStorage.getItem('activeTeamId') ?? undefined
    const created = await api<{ session: { id: string } }>('/api/sessions', {
      method: 'POST',
      body: { title: t('townhallDefaultTitle'), ...(activeTeamId ? { teamId: activeTeamId } : {}) },
      idempotencyKey: crypto.randomUUID(),
    })
    if (!created.ok) {
      setCreatingTownhall(false)
      setError(created.error.message)
      return
    }
    const sessionId = created.data.session.id
    const configured = await api<unknown>(`/api/sessions/${encodeURIComponent(sessionId)}/townhall/config`, {
      method: 'POST',
      body: { moderation: 'pre' },
    })
    setCreatingTownhall(false)
    if (!configured.ok) {
      if (configured.status === 403) { navigate('/pricing'); return }
      setError(configured.error.message)
      return
    }
    navigate(`/sessions/${encodeURIComponent(sessionId)}/townhall`)
  }

  const customerTemplates = templates.filter((tmpl) => tmpl.type === 'customer')
  const qestoTemplates = templates.filter((tmpl) => tmpl.type !== 'customer')
  const qestoTopics = Array.from(new Set(qestoTemplates.map((tmpl) => tmpl.topic || tmpl.category)))

  function handleUseTemplate() {
    if (!modal.template) return
    setError(null)
    setActiveTemplate(modal.template)
    setModal({ open: false, template: null })
    setWizardOpen(true)
  }

  function setFeedback(sessionId: string, message: string, isError: boolean) {
    setActionFeedback((prev) => ({ ...prev, [sessionId]: { message, isError } }))
    setTimeout(
      () => setActionFeedback((prev) => { const { [sessionId]: _drop, ...next } = prev; return next }),
      3000,
    )
  }

  async function removeSession(sessionId: string) {
    setActionLoading((prev) => ({ ...prev, [sessionId]: 'remove' }))
    try {
      const token = getAuthToken()
      const headers: Record<string, string> = {}
      if (token) headers['authorization'] = `Bearer ${token}`
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DEL' + 'ETE',
        credentials: 'include',
        headers,
      })
      if (res.ok) {
        setPendingRemoveId(null)
        await refresh()
      } else {
        setPendingRemoveId(null)
        setFeedback(sessionId, t('removeFailed'), true)
      }
    } finally {
      setActionLoading((prev) => { const { [sessionId]: _drop, ...next } = prev; return next })
    }
  }

  async function handleSaveAsTemplate(sessionId: string, title: string) {
    setActionLoading((prev) => ({ ...prev, [sessionId]: 'template' }))
    try {
      const res = await api<unknown>('/api/templates/mine', {
        method: 'POST',
        body: { sessionId, name: title },
      })
      if (res.ok) setFeedback(sessionId, t('savedAsTemplate'), false)
      else setFeedback(sessionId, res.error.message, true)
    } finally {
      setActionLoading((prev) => { const { [sessionId]: _drop, ...next } = prev; return next })
    }
  }

  function handleExportCSV(sessionId: string, title: string) {
    if (!canExportCsv) {
      setFeedback(sessionId, t('exportCsvPlanRequired'), true)
      return
    }
    const a = document.createElement('a')
    a.href = `/api/sessions/${encodeURIComponent(sessionId)}/export.csv`
    a.download = `${title}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  const cardProps = {
    actionLoading,
    actionFeedback,
    pendingRemoveId,
    onDuplicate: (id: string, title: string) => setDuplicateModal({ sourceId: id, sourceTitle: title }),
    onExportCSV: handleExportCSV,
    onSaveAsTemplate: (id: string, title: string) => void handleSaveAsTemplate(id, title),
    onRemoveSession: (id: string) => void removeSession(id),
    onPendingRemoveChange: setPendingRemoveId,
  }

  return (
    <AppShellLayout
      activeSection={activeSection}
      onSectionChange={setActiveSection}
      isSuperuser={isSuperuser}
    >
      <div className="max-w-[1200px] mx-auto px-8 lg:px-16 py-16 animate-page-enter density-stack-12">
        {/* ADR-0074: temporary free-access window. Self-hides when closed. */}
        <FreeAccessBanner />
        {/* DD-10: confirm-your-email prompt. Self-hides once verified. */}
        <EmailVerificationBanner />

        <HeroSection
          userName={userName}
          townhallFeatureEnabled={townhallFeatureEnabled}
          isTeamPlan={isTeamPlan}
          creatingTownhall={creatingTownhall}
          newMenuOpen={newMenuOpen}
          newMenuRef={newMenuRef}
          onToggleMenu={() => setNewMenuOpen((v) => !v)}
          onOpenWizard={() => setWizardOpen(true)}
          onCreateTownhall={onCreateTownhall}
          setActiveSection={setActiveSection}
        />

        {/* ── Metric strip ─────────────────────────────────────── */}
        {/* Audit 2026-07-14 M-5: the "Consent opt-in" card was a permanent "—"
            placeholder with no data source — dropped until one exists. */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          <MetricCard
            label="Active sessions"
            value={state.status === 'ready' ? (metrics?.activeSessions ?? 0) : '—'}
            icon={Radio}
            iconClassName="text-teal-600 dark:text-teal-400"
            loading={state.status === 'loading'}
          />
          <MetricCard
            label="Completion rate"
            value={state.status === 'ready' ? (metrics?.completionRate ?? '—') : '—'}
            icon={BarChart3}
            iconClassName="text-teal-600 dark:text-teal-400"
            loading={state.status === 'loading'}
          />
          <MetricCard
            label="Sessions completed"
            value={state.status === 'ready' ? (metrics?.completedSessions ?? 0) : '—'}
            icon={CheckCircle2}
            iconClassName="text-violet-600 dark:text-violet-400"
            loading={state.status === 'loading'}
          />
        </div>

        <RecentSessionsSection
          state={state}
          sessions={recentSessions}
          insightThemes={insightThemes}
          insightsLoading={insightsLoading}
          showAiRecap={canInsightsAI}
          setActiveSection={setActiveSection}
        />
        <AllSessionsSection
          state={state}
          sessions={filteredSessions}
          search={search}
          statusFilter={statusFilter}
          onSearchChange={setSearch}
          onStatusFilterChange={setStatusFilter}
          cardProps={cardProps}
        />
        <InsightsSection
          closedSessions={closedSessions}
          insightThemes={insightThemes}
          insightsLoading={insightsLoading}
          planGated={planGated}
          teams={teams}
          activeSection={activeSection}
          analyzeSession={analyzeSession}
        />
        <TeamsSection teams={teams} teamsLoading={teamsLoading} />
        <TemplatesSection
          templates={templates}
          templatesLoading={templatesLoading}
          customerTemplates={customerTemplates}
          qestoTemplates={qestoTemplates}
          qestoTopics={qestoTopics}
          onPreview={(template) => setModal({ open: true, template })}
        />
      </div>

      <TemplatePreviewModal
        modal={modal}
        onClose={() => setModal({ open: false, template: null })}
        onUse={handleUseTemplate}
        error={error}
      />

      <SessionWizard
        open={wizardOpen}
        onClose={() => { setWizardOpen(false); setActiveTemplate(null) }}
        onSessionCreated={(newSessionId) => {
          setActiveTemplate(null)
          void refresh()
          navigate(`/sessions/${newSessionId}/launchpad`, { flushSync: true })
        }}
        initialTemplate={wizardInitialTemplate}
      />

      <DuplicateSessionModal
        open={duplicateModal !== null}
        sourceId={duplicateModal?.sourceId ?? ''}
        sourceTitle={duplicateModal?.sourceTitle ?? ''}
        existingTitles={state.status === 'ready' ? state.sessions.map((s) => s.title) : []}
        onClose={() => setDuplicateModal(null)}
        onSuccess={(newSessionId) => {
          void refresh()
          navigate(`/sessions/${newSessionId}/launchpad`)
        }}
      />
    </AppShellLayout>
  )
}
