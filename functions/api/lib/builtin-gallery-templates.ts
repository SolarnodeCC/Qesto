/**
 * Built-in public gallery templates — fallback when `marketing_templates` is empty.
 *
 * The dashboard catalogue (`GET /api/templates`) serves SEED_TEMPLATES from memory.
 * The public marketing gallery (`GET /api/gallery`) reads D1/KV and was empty in
 * production (#1081). Until the marketing pipeline publishes records, we map the
 * curated seeds into `TemplateRecord` shape so `/templates` and
 * `sitemap-templates.xml` never show zero templates.
 */

import type { TemplateRecord, TemplateQuestion, Industry, Theme, Lang } from './template-schemas'

type SeedKind =
  | 'poll'
  | 'ranking'
  | 'open'
  | 'multi_select'
  | 'likert'
  | 'slider'
  | 'upvote'
  | 'word_cloud'
  | 'consent'
  | 'reaction'

type SeedQuestion = {
  kind: SeedKind
  prompt: string
  options: Array<{ id: string; label: string }>
}

type SeedTemplate = {
  id: string
  name: string
  description: string
  category: string
  topic: string
  questions: SeedQuestion[]
}

const LANGS: Lang[] = ['en', 'nl', 'de', 'fr']

function localized(text: string): Record<Lang, string> {
  return { en: text, nl: text, de: text, fr: text }
}

function localizedList(items: string[]): Record<Lang, string[]> {
  return { en: items, nl: items, de: items, fr: items }
}

function mapKind(kind: SeedKind): TemplateQuestion['type'] {
  if (kind === 'open' || kind === 'word_cloud' || kind === 'upvote') return 'open'
  if (kind === 'likert' || kind === 'slider') return 'scale'
  return 'multiple_choice'
}

function mapIndustry(category: string): Industry {
  if (category === 'product') return 'agile-software'
  if (category === 'learning') return 'education-training'
  return 'leadership-management'
}

function mapTheme(category: string): Theme {
  if (category === 'product') return 'innovation-ideation'
  if (category === 'learning') return 'learning-development'
  return 'retrospective-reflection'
}

function toGalleryQuestion(q: SeedQuestion, index: number): TemplateQuestion {
  return {
    id: `q-${index + 1}`,
    text: localized(q.prompt),
    originalHash: `seed-${index}`,
    topic: 'general',
    type: mapKind(q.kind),
    options: q.options.map((o) => ({
      id: o.id,
      label: localized(o.label),
    })),
  }
}

function toGalleryRecord(seed: SeedTemplate, now: string): TemplateRecord {
  return {
    id: seed.id,
    sourceSessionId: `builtin:${seed.id}`,
    title: localized(seed.name),
    purpose: localized(seed.description),
    bestUsedFor: localizedList([seed.topic]),
    estimatedMinutes: Math.max(5, seed.questions.length * 3),
    whatYoullLearn: localizedList([seed.description]),
    questions: seed.questions.map(toGalleryQuestion),
    industry: mapIndustry(seed.category),
    theme: mapTheme(seed.category),
    topic: seed.topic,
    confidence: 100,
    isPublic: true,
    isDiscarded: false,
    usageCount: 0,
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Curated built-ins (mirrors SEED_TEMPLATES in routes/templates.ts).
 * Kept here as a self-contained fallback so gallery/sitemap do not import
 * the full templates router module.
 */
const BUILTIN_SEEDS: SeedTemplate[] = [
  {
    id: 'tmpl-retro',
    name: 'Team Retrospective',
    description: 'Reflect on what went well, what could improve, and actionable next steps.',
    category: 'team',
    topic: 'team',
    questions: [
      {
        kind: 'poll',
        prompt: 'How would you rate this sprint overall? (1=poor, 10=excellent)',
        options: Array.from({ length: 10 }, (_, i) => ({ id: `s${i + 1}`, label: String(i + 1) })),
      },
      { kind: 'open', prompt: 'What went well this sprint?', options: [] },
      { kind: 'open', prompt: 'What could we improve?', options: [] },
      {
        kind: 'poll',
        prompt: 'How motivated are you about the work ahead? (1=not at all, 10=very)',
        options: Array.from({ length: 10 }, (_, i) => ({ id: `m${i + 1}`, label: String(i + 1) })),
      },
      {
        kind: 'ranking',
        prompt: 'Rank the top 3 priorities for next sprint',
        options: [
          { id: 'p1', label: 'Feature development' },
          { id: 'p2', label: 'Technical debt' },
          { id: 'p3', label: 'Team morale & growth' },
          { id: 'p4', label: 'Customer support' },
        ],
      },
    ],
  },
  {
    id: 'tmpl-feedback',
    name: 'Product Feedback',
    description: 'Gather structured feedback on a product, feature, or initiative.',
    category: 'product',
    topic: 'product',
    questions: [
      {
        kind: 'poll',
        prompt: 'How likely are you to recommend this feature to a colleague?',
        options: [
          { id: 'vl', label: 'Very likely' },
          { id: 'l', label: 'Likely' },
          { id: 'u', label: 'Unsure' },
          { id: 'u2', label: 'Unlikely' },
          { id: 'vu', label: 'Very unlikely' },
        ],
      },
      {
        kind: 'poll',
        prompt: 'Rate the ease of use (1=very difficult, 10=very easy)',
        options: Array.from({ length: 10 }, (_, i) => ({ id: `e${i + 1}`, label: String(i + 1) })),
      },
      {
        kind: 'poll',
        prompt: 'Rate the value you receive (1=no value, 10=exceptional value)',
        options: Array.from({ length: 10 }, (_, i) => ({ id: `v${i + 1}`, label: String(i + 1) })),
      },
      { kind: 'open', prompt: 'What would make this feature even better?', options: [] },
    ],
  },
  {
    id: 'tmpl-icebreaker',
    name: 'Icebreaker',
    description: 'Quick get-to-know-you session to build team connection.',
    category: 'team',
    topic: 'team',
    questions: [
      { kind: 'open', prompt: "What's one thing you're proud of this week?", options: [] },
      { kind: 'open', prompt: "What's your favorite way to unwind after work?", options: [] },
      { kind: 'open', prompt: 'If you could learn one new skill instantly, what would it be?', options: [] },
    ],
  },
  {
    id: 'tmpl-team-health',
    name: 'Team Health Check',
    description: 'Understand workload, clarity, energy, and collaboration risks before they become blockers.',
    category: 'team',
    topic: 'team',
    questions: [
      { kind: 'likert', prompt: 'I have the clarity I need to do my best work this week.', options: [] },
      {
        kind: 'poll',
        prompt: 'How sustainable does the current workload feel?',
        options: [
          { id: 'great', label: 'Very sustainable' },
          { id: 'ok', label: 'Mostly sustainable' },
          { id: 'strained', label: 'Strained' },
          { id: 'risk', label: 'At risk' },
        ],
      },
      { kind: 'open', prompt: 'What is one thing that would make next week easier?', options: [] },
    ],
  },
  {
    id: 'tmpl-decision-sync',
    name: 'Decision Sync',
    description: 'Align stakeholders around options, trade-offs, confidence, and next actions.',
    category: 'team',
    topic: 'team',
    questions: [
      {
        kind: 'ranking',
        prompt: 'Rank the options from strongest to weakest for our goal.',
        options: [
          { id: 'option-a', label: 'Option A' },
          { id: 'option-b', label: 'Option B' },
          { id: 'option-c', label: 'Option C' },
        ],
      },
      {
        kind: 'poll',
        prompt: 'How confident are you that we can execute the leading option?',
        options: [
          { id: 'high', label: 'High confidence' },
          { id: 'medium', label: 'Medium confidence' },
          { id: 'low', label: 'Low confidence' },
        ],
      },
      { kind: 'open', prompt: 'What risk should we explicitly manage?', options: [] },
    ],
  },
  {
    id: 'tmpl-feature-prioritization',
    name: 'Feature Prioritization',
    description: 'Compare product bets by customer value, effort, urgency, and confidence.',
    category: 'product',
    topic: 'product',
    questions: [
      {
        kind: 'ranking',
        prompt: 'Rank these opportunities by customer impact.',
        options: [
          { id: 'bet-a', label: 'Opportunity A' },
          { id: 'bet-b', label: 'Opportunity B' },
          { id: 'bet-c', label: 'Opportunity C' },
          { id: 'bet-d', label: 'Opportunity D' },
        ],
      },
      {
        kind: 'poll',
        prompt: 'Which bet has the strongest evidence today?',
        options: [
          { id: 'a', label: 'Opportunity A' },
          { id: 'b', label: 'Opportunity B' },
          { id: 'c', label: 'Opportunity C' },
          { id: 'd', label: 'Opportunity D' },
        ],
      },
      { kind: 'open', prompt: 'What evidence would change your prioritization?', options: [] },
    ],
  },
  {
    id: 'tmpl-beta-readiness',
    name: 'Beta Readiness Review',
    description: 'Check launch confidence, known issues, customer fit, and support readiness.',
    category: 'product',
    topic: 'product',
    questions: [
      {
        kind: 'poll',
        prompt: 'How ready is this feature for a beta audience?',
        options: [
          { id: 'ready', label: 'Ready now' },
          { id: 'minor', label: 'Minor fixes needed' },
          { id: 'major', label: 'Major risks remain' },
          { id: 'not-ready', label: 'Not ready' },
        ],
      },
      {
        kind: 'multi_select',
        prompt: 'Where do we still need confidence?',
        options: [
          { id: 'ux', label: 'UX quality' },
          { id: 'support', label: 'Support readiness' },
          { id: 'performance', label: 'Performance' },
          { id: 'security', label: 'Security/privacy' },
        ],
      },
      { kind: 'open', prompt: 'What must be true before we invite more users?', options: [] },
    ],
  },
  {
    id: 'tmpl-training-check',
    name: 'Training Pulse Check',
    description: 'Measure learning confidence and collect questions during a workshop or training.',
    category: 'learning',
    topic: 'learning',
    questions: [
      {
        kind: 'poll',
        prompt: 'How confident do you feel applying what we just covered?',
        options: [
          { id: 'very', label: 'Very confident' },
          { id: 'somewhat', label: 'Somewhat confident' },
          { id: 'unsure', label: 'Unsure' },
          { id: 'not-yet', label: 'Not yet confident' },
        ],
      },
      { kind: 'word_cloud', prompt: 'Which concept should we revisit?', options: [] },
      { kind: 'open', prompt: 'What question would you like answered before we move on?', options: [] },
    ],
  },
  {
    id: 'tmpl-workshop-close',
    name: 'Workshop Closeout',
    description: 'End a workshop with commitment, confidence, and practical next steps.',
    category: 'learning',
    topic: 'learning',
    questions: [
      { kind: 'open', prompt: 'What is one action you will take after this workshop?', options: [] },
      {
        kind: 'poll',
        prompt: 'How useful was today for your day-to-day work?',
        options: [
          { id: 'very', label: 'Very useful' },
          { id: 'useful', label: 'Useful' },
          { id: 'somewhat', label: 'Somewhat useful' },
          { id: 'not', label: 'Not useful' },
        ],
      },
      { kind: 'open', prompt: 'What should we improve for the next workshop?', options: [] },
    ],
  },
  {
    id: 'tmpl-event-qa',
    name: 'Event Q&A Triage',
    description: 'Collect, upvote, and prioritize audience questions during events.',
    category: 'learning',
    topic: 'learning',
    questions: [
      { kind: 'upvote', prompt: 'Add or upvote the question you most want answered.', options: [] },
      {
        kind: 'poll',
        prompt: 'Which topic should we spend more time on?',
        options: [
          { id: 'strategy', label: 'Strategy' },
          { id: 'implementation', label: 'Implementation' },
          { id: 'examples', label: 'Examples' },
          { id: 'qa', label: 'Open Q&A' },
        ],
      },
      { kind: 'open', prompt: 'What should we send as follow-up material?', options: [] },
    ],
  },
]

/** All built-in gallery templates (stable ids matching dashboard seeds). */
export function listBuiltinGalleryTemplates(): TemplateRecord[] {
  const now = new Date().toISOString()
  return BUILTIN_SEEDS.map((seed) => toGalleryRecord(seed, now))
}

/** Look up one built-in by id, or null. */
export function getBuiltinGalleryTemplate(id: string): TemplateRecord | null {
  const seed = BUILTIN_SEEDS.find((t) => t.id === id)
  if (!seed) return null
  return toGalleryRecord(seed, new Date().toISOString())
}

/** Filter helpers for gallery list queries against built-ins. */
export function filterBuiltinGalleryTemplates(filters: {
  industry?: Industry
  theme?: Theme
  lang?: Lang
  limit?: number
  offset?: number
}): { templates: TemplateRecord[]; total: number } {
  void filters.lang // built-ins are localized to all pipeline langs
  let items = listBuiltinGalleryTemplates()
  if (filters.industry) items = items.filter((t) => t.industry === filters.industry)
  if (filters.theme) items = items.filter((t) => t.theme === filters.theme)
  const total = items.length
  const offset = filters.offset ?? 0
  const limit = filters.limit ?? 24
  return { templates: items.slice(offset, offset + limit), total }
}

/** Exported for tests — count must stay aligned with dashboard SEED_TEMPLATES. */
export const BUILTIN_GALLERY_COUNT = BUILTIN_SEEDS.length

/** Exported for tests — ensure every Lang key is present on mapped records. */
export const BUILTIN_GALLERY_LANGS = LANGS
