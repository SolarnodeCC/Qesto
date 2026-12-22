import { Lock, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useT } from '../i18n'
import AIBadge from './AIBadge'
import type { WizardQuestionKind } from '@/types/session'
import { NO_OPTIONS_KINDS, newId, isQuestionValid, kindLabel, type WizardQuestion } from './sessionWizard.helpers'
import { inputHint } from '../ui/input-hint'
/** Plan-gated question kinds → entitlement feature key (#1082). */
export const GATED_QUESTION_FEATURES: Partial<Record<WizardQuestionKind, 'rankingQuestions'>> = {
  ranking: 'rankingQuestions',
}

export type QuestionKindUnlocks = {
  rankingQuestions?: boolean
}

// ─── Sub-component: Question editor ──────────────────────────────────────────
// Extracted from SessionWizard.tsx (R-05). Fully controlled — owns no state.

export function QuestionEditor({
  question,
  onChange,
  onDismiss,
  unlockedFeatures,
}: {
  question: WizardQuestion
  onChange: (q: WizardQuestion) => void
  onDismiss?: () => void
  /** When set, gated kinds (e.g. ranking) show a lock badge instead of selecting. */
  unlockedFeatures?: QuestionKindUnlocks
}) {
  const t = useT('wizard')

  function isKindLocked(kind: WizardQuestionKind): boolean {
    const feature = GATED_QUESTION_FEATURES[kind]
    if (!feature || !unlockedFeatures) return false
    return unlockedFeatures[feature] !== true
  }

  function setKind(kind: WizardQuestionKind) {
    if (isKindLocked(kind)) return
    const updated = { ...question, kind }
    if (NO_OPTIONS_KINDS.has(kind)) {
      updated.options = []
    } else if (NO_OPTIONS_KINDS.has(question.kind)) {
      updated.options = [
        { id: newId(), label: '' },
        { id: newId(), label: '' },
      ]
    }
    onChange(updated)
  }

  function setPrompt(prompt: string) {
    onChange({ ...question, prompt })
  }

  function setOptionLabel(idx: number, label: string) {
    const options = question.options.map((o, i) => (i === idx ? { ...o, label } : o))
    onChange({ ...question, options })
  }

  function addOption() {
    const max = question.kind === 'ranking' ? 8 : 5
    if (question.options.length >= max) return
    onChange({ ...question, options: [...question.options, { id: newId(), label: '' }] })
  }

  function removeOption(idx: number) {
    if (question.options.length <= 2) return
    const options = question.options.filter((_, i) => i !== idx)
    onChange({ ...question, options })
  }

  const maxOpts = question.kind === 'ranking' ? 8 : 5
  const valid = isQuestionValid(question)

  return (
    <div className="rounded-lg border border-pulse-200 dark:border-[#1E2A45] bg-white dark:bg-[#151C2E] p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          {question.fromAI && <AIBadge variant="generated" />}
          <span className={`text-caption font-medium ${valid ? 'text-teal-600' : 'text-amber-500'}`}>
            {valid ? '✓ Valid' : '⚠ Incomplete'}
          </span>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Remove this question"
            className="text-pulse-500 hover:text-red-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded p-0.5"
          >
            <X aria-hidden="true" width={16} height={16} strokeWidth={2} />
          </button>
        )}
      </div>

      {/* Kind selector */}
      <div className="flex gap-2 flex-wrap">
        {(['poll', 'multi_select', 'ranking', 'upvote', 'open', 'word_cloud', 'likert', 'slider'] as WizardQuestionKind[]).map((k) => {
          const locked = isKindLocked(k)
          return (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              disabled={locked}
              aria-disabled={locked}
              title={locked ? t('kindLockedHint') : undefined}
              className={[
                'inline-flex items-center gap-1 px-3 py-1 rounded-pill text-caption font-medium border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500',
                locked
                  ? 'border-pulse-200 dark:border-[#2A3858] text-pulse-400 dark:text-[#6B7A99] opacity-70 cursor-not-allowed'
                  : question.kind === k
                    ? 'bg-teal-50 dark:bg-teal-500/10 border-teal-400 dark:border-teal-400 text-teal-700 dark:text-teal-300'
                    : 'border-pulse-300 dark:border-[#2A3858] text-pulse-600 dark:text-[#A8B3CC] hover:border-teal-300',
              ].join(' ')}
            >
              {locked && <Lock size={12} aria-hidden="true" />}
              {kindLabel(k)}
              {locked && <span className="sr-only"> — {t('kindLocked')}</span>}
            </button>
          )
        })}
      </div>
      {isKindLocked(question.kind) && (
        <p className="text-caption text-amber-600 dark:text-amber-400">
          {t('kindLockedHint')}{' '}
          <Link to="/pricing" className="underline hover:text-teal-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded">
            {t('kindLocked')}
          </Link>
        </p>
      )}

      {/* Prompt */}
      <textarea
        value={question.prompt}
        onChange={(e) => setPrompt(e.target.value)}
        {...inputHint("Type your question…")}
        rows={2}
        className="w-full rounded-lg border border-pulse-300 dark:border-[#2A3858] bg-transparent dark:bg-[#1C2540] px-3 py-2 text-sm resize-none focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-200 dark:focus:ring-teal-900"
        aria-label="Question text"
      />

      {/* Options */}
      {!NO_OPTIONS_KINDS.has(question.kind) && (
        <div className="space-y-2">
          {question.options.map((opt, idx) => (
            <div key={opt.id} className="flex items-center gap-2">
              <span className="text-caption text-pulse-500 w-6 text-right select-none">{idx + 1}.</span>
              <input
                type="text"
                value={opt.label}
                onChange={(e) => setOptionLabel(idx, e.target.value)}
                {...inputHint(`Option ${idx + 1}`)}
                className="flex-1 rounded-md border border-pulse-300 dark:border-[#2A3858] bg-transparent dark:bg-[#1C2540] px-2 py-1.5 text-sm focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-300"
                aria-label={`Option ${idx + 1}`}
              />
              <button
                type="button"
                onClick={() => removeOption(idx)}
                disabled={question.options.length <= 2}
                aria-label={`Remove option ${idx + 1}`}
                className="text-pulse-500 hover:text-red-500 disabled:opacity-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded p-0.5"
              >
                <X aria-hidden="true" width={14} height={14} strokeWidth={2.5} />
              </button>
            </div>
          ))}
          {question.options.length < maxOpts && (
            <button
              type="button"
              onClick={addOption}
              className="text-caption text-teal-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded"
            >
              + Add option
            </button>
          )}
          <p className="text-caption text-pulse-500">
            {question.kind === 'ranking' ? `${question.options.length}/8 items` : `${question.options.length}/5 options`}
            {question.options.length < 2 && ' — add at least 2'}
          </p>
        </div>
      )}
      {question.kind === 'likert' && (
        <p className="text-caption text-pulse-500 italic">{t('step2.auto_scale_hint')}</p>
      )}
      {question.kind === 'slider' && (
        <p className="text-caption text-pulse-500 italic">{t('step2.auto_slider_hint')}</p>
      )}
      {(question.kind === 'word_cloud' || question.kind === 'open') && (
        <p className="text-caption text-pulse-500 italic">{t('step2.free_text_hint')}</p>
      )}
    </div>
  )
}
