import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useQuotaUsage } from '../hooks/useQuotaUsage'
import { useDensity, type Density } from '../hooks/useDensity'
import { useT } from '../i18n'
import { api, setAuthToken } from '../api/client'
import AppShellLayout, { type DashboardSection } from '../layouts/AppShellLayout'
import LanguageSwitcher from '../components/LanguageSwitcher'
import MfaSettings from '../components/settings/MfaSettings'
import { AppearanceThemeControl } from '../components/AppearanceThemeControl'
import { HighContrastToggle } from '../components/HighContrastToggle'
import { createBillingPortalSession, fetchBillingInvoices, type InvoiceRow } from '../lib/account-billing'
import { planBrandName } from '../config/plans'

type TeamRow = { id: string; name: string; plan: string }

const DENSITY_OPTIONS: Density[] = ['compact', 'comfortable', 'spacious']

function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="density-pad-6 rounded-xl border border-pulse-200 dark:border-[#1E2A45] bg-white dark:bg-[#151C2E] shadow-card"
    >
      <h2 id={`${id}-heading`} className="text-lg font-semibold text-pulse-900 dark:text-[#F0F2F8]">
        {title}
      </h2>
      {description && (
        <p className="mt-1 text-sm text-pulse-500 dark:text-[#8A96B0]">{description}</p>
      )}
      <div className="mt-4">{children}</div>
    </section>
  )
}

export default function AccountSettings() {
  const t = useT('settings')
  const tCommon = useT('common')
  const auth = useAuth()
  const navigate = useNavigate()
  const { density, setDensity } = useDensity()
  const userId = auth.status === 'authenticated' ? auth.user.id : undefined
  const { data: quotaData, loading: quotaLoading } = useQuotaUsage(userId)

  const [teams, setTeams] = useState<TeamRow[]>([])
  const [teamsLoading, setTeamsLoading] = useState(true)
  const [invoices, setInvoices] = useState<InvoiceRow[]>([])
  const [hasBillingProfile, setHasBillingProfile] = useState<boolean | null>(null)
  // Prefer /api/auth/me.billingEnabled so we never flash Manage billing / fire a
  // doomed invoices request when Stripe is off for this deploy (#1069).
  const billingDisabledFromAuth =
    auth.status === 'authenticated' && auth.user.billingEnabled === false
  const [billingDisabled, setBillingDisabled] = useState(billingDisabledFromAuth)
  const [invoicesLoading, setInvoicesLoading] = useState(!billingDisabledFromAuth)
  const [portalLoading, setPortalLoading] = useState(false)
  const [revokeState, setRevokeState] = useState<'idle' | 'pending' | 'done' | 'error'>('idle')
  const [billingError, setBillingError] = useState<string | null>(null)

  useEffect(() => {
    if (auth.status !== 'authenticated') return
    setTeamsLoading(true)
    void api<{ teams: TeamRow[] }>('/api/teams')
      .then((res) => {
        if (res.ok) setTeams(res.data.teams)
      })
      .finally(() => setTeamsLoading(false))
  }, [auth.status])

  useEffect(() => {
    if (auth.status !== 'authenticated') return
    // Capability from /me: skip the invoices probe entirely when Stripe is off.
    if (auth.user.billingEnabled === false) {
      setInvoices([])
      setHasBillingProfile(false)
      setBillingDisabled(true)
      setInvoicesLoading(false)
      return
    }
    setBillingDisabled(false)
    setInvoicesLoading(true)
    void fetchBillingInvoices()
      .then((res) => {
        if (res.ok) {
          // Soft-disable envelope from a stale client / race with flag flip.
          if (res.data.billingEnabled === false) {
            setInvoices([])
            setHasBillingProfile(false)
            setBillingDisabled(true)
            return
          }
          setInvoices(res.data.invoices)
          setHasBillingProfile(true)
          setBillingDisabled(false)
        } else if (res.error.code === 'stripe_disabled') {
          setInvoices([])
          setHasBillingProfile(false)
          setBillingDisabled(true)
        } else {
          setInvoices([])
          setHasBillingProfile(res.error.code === 'no_subscription' ? false : null)
          setBillingDisabled(false)
        }
      })
      .catch(() => {
        setInvoices([])
        setHasBillingProfile(null)
        setBillingDisabled(false)
      })
      .finally(() => setInvoicesLoading(false))
  }, [auth])

  if (auth.status === 'loading') {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--color-bg)]">
        <div className="h-12 w-48 rounded-lg bg-pulse-200 dark:bg-pulse-800 skeleton-shimmer" aria-hidden="true" />
      </div>
    )
  }

  if (auth.status === 'anonymous') {
    return <Navigate to="/login" replace />
  }

  const isSuperuser = auth.user.isAdmin === true

  function handleSectionChange(section: DashboardSection) {
    // Always go to /dashboard#section-… — never /teams (no bare teams page; #1062).
    const hash = section === 'home' ? '' : `#section-${section}`
    navigate(`/dashboard${hash}`, { flushSync: true })
  }

  async function handleRevokeOtherSessions() {
    setRevokeState('pending')
    const result = await api<{ revoked: boolean; token: string }>('/api/auth/sessions/revoke-others', { method: 'POST' })
    if (!result.ok) {
      setRevokeState('error')
      return
    }
    // The epoch bump invalidated our in-memory bearer token too; adopt the fresh one.
    setAuthToken(result.data.token)
    setRevokeState('done')
  }

  async function handleManageBilling() {
    setBillingError(null)
    setPortalLoading(true)
    try {
      const result = await createBillingPortalSession()
      if (result.ok) {
        window.location.href = result.url
        return
      }
      setBillingError(result.message || t('billing.portalError'))
    } catch {
      setBillingError(t('billing.portalError'))
    } finally {
      setPortalLoading(false)
    }
  }

  const densityLabel: Record<Density, string> = {
    compact: t('appearance.compact'),
    comfortable: t('appearance.comfortable'),
    spacious: t('appearance.spacious'),
  }

  // ADR-0074: temporary free-access window (server-reported).
  const promoActive = quotaData?.free_access?.active === true
  const resetDateLabel = quotaData?.reset_date
    ? new Date(quotaData.reset_date).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null

  return (
    <AppShellLayout
      activeSection="home"
      onSectionChange={handleSectionChange}
      isSuperuser={isSuperuser}
    >
      <div className="density-stack-8 max-w-[720px] mx-auto px-8 lg:px-16 py-16 animate-page-enter">
        <header>
          <h1 className="text-3xl font-bold text-pulse-900 dark:text-[#F0F2F8]">{t('pageTitle')}</h1>
          <p className="mt-2 text-sm text-pulse-500 dark:text-[#8A96B0]">{t('pageIntro')}</p>
        </header>

        <SettingsSection id="settings-account" title={t('account.title')}>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-pulse-500 dark:text-[#8A96B0]">{t('account.email')}</dt>
              <dd className="mt-0.5 font-medium text-pulse-900 dark:text-[#F0F2F8]">{auth.user.email}</dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={() => void auth.logout()}
            className="mt-4 rounded-lg border border-pulse-200 dark:border-[#2A3858] px-4 py-2 text-sm font-medium text-pulse-700 dark:text-[#A8B3CC] hover:bg-pulse-50 dark:hover:bg-white/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
          >
            {t('account.logout')}
          </button>
        </SettingsSection>

        <SettingsSection
          id="settings-language"
          title={t('language.title')}
          description={t('language.description')}
        >
          <LanguageSwitcher />
        </SettingsSection>

        <SettingsSection
          id="settings-appearance"
          title={t('appearance.title')}
          description={t('appearance.description')}
        >
          <AppearanceThemeControl />
          <div className="mt-4">
            <HighContrastToggle />
          </div>
          <p className="mt-8 text-sm font-medium text-pulse-800 dark:text-[#A8B3CC]">{t('appearance.densityLabel')}</p>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t('appearance.densityLabel')}>
            {DENSITY_OPTIONS.map((option) => {
              const selected = density === option
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setDensity(option)}
                  className={[
                    'rounded-lg px-4 py-2 text-sm font-medium min-h-[44px] transition-colors',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-1',
                    selected
                      ? 'bg-teal-600 text-white'
                      : 'border border-pulse-200 dark:border-[#2A3858] text-pulse-700 dark:text-[#A8B3CC] hover:bg-pulse-50 dark:hover:bg-white/5',
                  ].join(' ')}
                >
                  {densityLabel[option]}
                </button>
              )
            })}
          </div>
        </SettingsSection>

        <SettingsSection id="settings-billing" title={t('billing.title')}>
          {quotaLoading ? (
            <div className="h-20 rounded-lg bg-pulse-100 dark:bg-pulse-800/60 skeleton-shimmer" aria-hidden="true" />
          ) : (
            <div className="space-y-4">
              <div>
                <p className="text-xs uppercase tracking-wide text-pulse-500 dark:text-[#8A96B0]">
                  {t('billing.currentPlan')}
                </p>
                <p className="mt-1 text-xl font-semibold text-pulse-900 dark:text-[#F0F2F8]">
                  {planBrandName(quotaData?.plan ?? 'free')}
                </p>
                {quotaData && (
                  <p className="mt-1 text-sm text-pulse-500 dark:text-[#8A96B0]">
                    {quotaData.quotas.max_sessions_per_month > 0
                      ? t('billing.usage', {
                          used: quotaData.usage.sessions_created,
                          max: quotaData.quotas.max_sessions_per_month,
                        })
                      : t('billing.usageUnlimited', { used: quotaData.usage.sessions_created })}
                  </p>
                )}
                {resetDateLabel && (
                  <p className="mt-0.5 text-xs text-pulse-500 dark:text-[#8A96B0]">
                    {t('billing.resetsOn', { date: resetDateLabel })}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {/* ADR-0074: no upgrade CTA while everything is already free.
                    "Manage billing" stays — existing subscribers still need it. */}
                {promoActive ? (
                  <p className="inline-flex items-center rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50 dark:bg-teal-950/40 px-4 py-2 text-sm font-medium text-teal-800 dark:text-teal-200">
                    {tCommon('freeAccess.ctaSuppressed')}
                  </p>
                ) : (
                  <Link
                    to="/pricing"
                    className="inline-flex items-center rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2"
                  >
                    {t('billing.upgrade')}
                  </Link>
                )}
                {!billingDisabled && (
                  <button
                    type="button"
                    disabled={portalLoading}
                    onClick={() => void handleManageBilling()}
                    className="inline-flex items-center rounded-lg border border-pulse-200 dark:border-[#2A3858] px-4 py-2 text-sm font-medium text-pulse-700 dark:text-[#A8B3CC] hover:bg-pulse-50 dark:hover:bg-white/5 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                  >
                    {portalLoading ? t('billing.manageLoading') : t('billing.manage')}
                  </button>
                )}
              </div>

              {billingError && (
                <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                  {billingError}
                </p>
              )}

              {billingDisabled && !invoicesLoading && (
                <p className="text-sm text-pulse-500 dark:text-[#8A96B0]">
                  {t('billing.stripeDisabled')}
                </p>
              )}

              {hasBillingProfile === false && !billingDisabled && !invoicesLoading && (
                <p className="text-sm text-pulse-500 dark:text-[#8A96B0]">
                  {t('billing.noSubscription')}
                  <span className="block mt-1">{t('billing.noSubscriptionHint')}</span>
                </p>
              )}

              {!billingDisabled && (
                <div>
                  <h3 className="text-sm font-semibold text-pulse-800 dark:text-[#F0F2F8]">{t('billing.invoices')}</h3>
                  {invoicesLoading ? (
                    <div className="mt-2 h-24 rounded bg-pulse-100 dark:bg-pulse-800/60 skeleton-shimmer" aria-hidden="true" />
                  ) : invoices.length > 0 ? (
                    <ul className="mt-2 divide-y divide-pulse-100 dark:divide-[#1E2A45] rounded-lg border border-pulse-200 dark:border-[#1E2A45]">
                      {invoices.map((inv) => (
                        <li key={inv.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                          <span className="text-pulse-700 dark:text-[#A8B3CC]">
                            {new Date(inv.created * 1000).toLocaleDateString()} ·{' '}
                            {(inv.amount_due / 100).toFixed(2)} {inv.currency.toUpperCase()}
                          </span>
                          {inv.hosted_invoice_url ? (
                            <a
                              href={inv.hosted_invoice_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-teal-600 dark:text-teal-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded"
                            >
                              {t('billing.invoiceView')}
                            </a>
                          ) : (
                            <span className="text-pulse-500 capitalize">{inv.status}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-pulse-500 dark:text-[#8A96B0]">{t('billing.invoicesEmpty')}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </SettingsSection>

        <SettingsSection
          id="settings-security"
          title={t('security.title')}
          description={t('security.description')}
        >
          <div className="space-y-3">
            <button
              type="button"
              disabled={revokeState === 'pending'}
              onClick={() => void handleRevokeOtherSessions()}
              className="inline-flex items-center rounded-lg border border-pulse-200 dark:border-[#2A3858] px-4 py-2 text-sm font-medium text-pulse-700 dark:text-[#A8B3CC] hover:bg-pulse-50 dark:hover:bg-white/5 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
            >
              {revokeState === 'pending' ? t('security.revokeOthersPending') : t('security.revokeOthers')}
            </button>
            {revokeState === 'done' && (
              <p className="text-sm text-teal-700 dark:text-teal-300" role="status">
                {t('security.revokeOthersDone')}
              </p>
            )}
            {revokeState === 'error' && (
              <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                {t('security.revokeOthersError')}
              </p>
            )}
            <MfaSettings />
          </div>
        </SettingsSection>

        <SettingsSection
          id="settings-teams"
          title={t('teams.title')}
          description={t('teams.description')}
        >
          {teamsLoading ? (
            <div className="h-16 rounded-lg bg-pulse-100 dark:bg-pulse-800/60 skeleton-shimmer" aria-hidden="true" />
          ) : teams.length === 0 ? (
            <p className="text-sm text-pulse-500 dark:text-[#8A96B0]">{t('teams.empty')}</p>
          ) : (
            <ul className="divide-y divide-pulse-100 dark:divide-[#1E2A45] rounded-lg border border-pulse-200 dark:border-[#1E2A45]">
              {teams.map((team) => (
                <li key={team.id} className="flex items-center justify-between gap-4 px-3 py-3">
                  <div>
                    <p className="font-medium text-pulse-800 dark:text-[#F0F2F8]">{team.name}</p>
                    <p className="text-xs text-pulse-500 dark:text-[#8A96B0] capitalize">{team.plan} plan</p>
                  </div>
                  <Link
                    to={`/teams/${team.id}/settings`}
                    className="text-sm text-teal-600 dark:text-teal-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded"
                  >
                    {t('teams.openSettings')}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SettingsSection>
      </div>
    </AppShellLayout>
  )
}
