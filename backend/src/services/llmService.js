/**
 * LLM integration for pre-visit and post-visit summaries.
 *
 * Design goal: LLM failures (missing key, network error, timeout, malformed
 * response) must NEVER break the booking or visit-completion flow. Every
 * public function here always resolves with a usable object. If the model
 * call fails, we fall back to a deterministic, rule-based summary and mark
 * `ai_generated: false` so the UI/DB can be transparent about provenance.
 */

const LLM_API_KEY = process.env.LLM_API_KEY; // Anthropic API key
const LLM_MODEL = process.env.LLM_MODEL || 'claude-sonnet-4-6';
const LLM_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS || 15000);

async function callClaude(prompt) {
  if (!LLM_API_KEY) {
    throw new Error('LLM_API_KEY not configured');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': LLM_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        max_tokens: 800,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`LLM API error ${res.status}: ${text.slice(0, 300)}`);
    }
    const data = await res.json();
    const textBlock = (data.content || []).find((b) => b.type === 'text');
    if (!textBlock) throw new Error('LLM returned no text content');
    return textBlock.text;
  } finally {
    clearTimeout(timeout);
  }
}

function extractJson(raw) {
  // Models sometimes wrap JSON in prose or code fences - pull out the first
  // {...} block and parse it.
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('No JSON object found in LLM response');
  return JSON.parse(match[0]);
}

// ---------- Pre-visit summary ----------

const URGENT_KEYWORDS = [
  'chest pain', 'difficulty breathing', 'shortness of breath', 'severe bleeding',
  'unconscious', 'fainted', 'stroke', 'numbness on one side', 'severe allergic',
  'suicidal', 'high fever', 'seizure', 'blue lips', 'can\'t breathe',
];
const MEDIUM_KEYWORDS = [
  'fever', 'vomiting', 'persistent pain', 'infection', 'dizziness', 'rash',
  'diarrhea', 'migraine', 'swelling',
];

function fallbackPreVisitSummary(symptomsText) {
  const lower = symptomsText.toLowerCase();
  let urgency = 'Low';
  if (URGENT_KEYWORDS.some((k) => lower.includes(k))) urgency = 'High';
  else if (MEDIUM_KEYWORDS.some((k) => lower.includes(k))) urgency = 'Medium';

  const chiefComplaint = symptomsText.split(/[.\n]/)[0].trim().slice(0, 160) || 'Not specified';

  return {
    urgency,
    chief_complaint: chiefComplaint,
    suggested_questions: [
      'When did the symptoms start and how have they changed?',
      'Have you taken any medication or home remedies for this already?',
      'Do you have any relevant medical history or allergies I should know about?',
    ],
    ai_generated: false,
  };
}

async function generatePreVisitSummary(symptomsText) {
  const prompt =
    `Analyse these symptoms and return ONLY a JSON object with keys ` +
    `"urgency" (one of "Low", "Medium", "High"), "chief_complaint" (short string), ` +
    `and "suggested_questions" (array of exactly 3 short strings the doctor could ask). ` +
    `Do not include any text outside the JSON object.\n\nSymptoms: ${symptomsText}`;

  try {
    const raw = await callClaude(prompt);
    const parsed = extractJson(raw);
    if (!parsed.urgency || !parsed.chief_complaint || !Array.isArray(parsed.suggested_questions)) {
      throw new Error('LLM JSON missing required fields');
    }
    if (!['Low', 'Medium', 'High'].includes(parsed.urgency)) {
      throw new Error('LLM returned invalid urgency value');
    }
    return { ...parsed, ai_generated: true };
  } catch (err) {
    console.error('[llmService] pre-visit summary failed, using fallback:', err.message);
    return fallbackPreVisitSummary(symptomsText);
  }
}

// ---------- Post-visit summary ----------

function fallbackPostVisitSummary(notes, prescription) {
  const medication_schedule = (prescription || []).map((p) => ({
    medication: p.medication,
    dosage: p.dosage || '',
    schedule: `${p.frequency_per_day || 1}x/day for ${p.duration_days || '?'} days`,
  }));
  return {
    summary:
      'Your doctor has recorded notes from your visit. Please review the medication ' +
      'schedule below and follow up if your symptoms do not improve.',
    medication_schedule,
    follow_up_steps: [
      'Take all prescribed medication as scheduled, even if you start feeling better.',
      'Contact the clinic if symptoms worsen or new symptoms appear.',
      'Book a follow-up visit if advised by your doctor.',
    ],
    ai_generated: false,
  };
}

async function generatePostVisitSummary(clinicalNotes, prescription) {
  const prescriptionText = (prescription || [])
    .map((p) => `${p.medication} ${p.dosage || ''} - ${p.frequency_per_day || 1}x/day for ${p.duration_days || '?'} days`)
    .join('; ');

  const prompt =
    `Convert these clinical notes into a patient-friendly summary. Return ONLY a JSON ` +
    `object with keys "summary" (2-4 plain-language sentences, no jargon), ` +
    `"medication_schedule" (array of objects with "medication", "dosage", "schedule" as ` +
    `friendly text like "twice a day after meals for 5 days"), and "follow_up_steps" ` +
    `(array of short actionable strings). Do not include any text outside the JSON object.\n\n` +
    `Clinical notes: ${clinicalNotes}\nPrescription: ${prescriptionText || 'none'}`;

  try {
    const raw = await callClaude(prompt);
    const parsed = extractJson(raw);
    if (!parsed.summary || !Array.isArray(parsed.medication_schedule) || !Array.isArray(parsed.follow_up_steps)) {
      throw new Error('LLM JSON missing required fields');
    }
    return { ...parsed, ai_generated: true };
  } catch (err) {
    console.error('[llmService] post-visit summary failed, using fallback:', err.message);
    return fallbackPostVisitSummary(clinicalNotes, prescription);
  }
}

module.exports = { generatePreVisitSummary, generatePostVisitSummary };
