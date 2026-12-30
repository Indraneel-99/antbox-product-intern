import Decimal from 'decimal.js';
import {
  BBoxSchema,
  type FieldTier,
  type GroundedField,
  type GroundingStatus,
  type SourceSpan
} from '../types.ts';
import { getCurrencyDigits } from '../money/minor-units.ts';

export type BindingKind = 'money_minor' | 'date' | 'string' | 'number' | 'bank_last4';

export interface BindFieldInput<T extends string | number> {
  fieldKey: string;
  label: string;
  value: T;
  displayValue?: string;
  kind: BindingKind;
  currency?: string;
  spans: SourceSpan[];
  /** Explicit deterministic cross-check result (e.g., checksum, PO match, bank hash). */
  crossCheckPassed: boolean | null;
  verifiedBy?: string[];
  tier: FieldTier;
  editable?: boolean;
  injectionFlagged?: boolean;
  conflictFlagged?: boolean;
  /** Intentionally ignored if passed — verbalized LLM confidence is NEVER trusted. */
  _discardedLlmConfidence?: number;
}

export interface CitationFilterResult {
  passed: boolean;
  sanitizedText: string;
  validCitations: string[];
  invalidCitations: string[];
  uncitedFinancialClaimDetected: boolean;
}

export interface DifferentialInjectionInput {
  /** Key financial/vendor/bank fields extracted from embedded PDF text layer */
  pdfTextFields: Record<string, string>;
  /** Key financial/vendor/bank fields extracted from rasterized image / vision OCR */
  visionOcrFields: Record<string, string>;
  /** PDF text rendering modes observed across spans (e.g. Tr=3 searchable OCR overlay) */
  pdfRenderModes: Array<'normal' | 'ocr_tr3_searchable' | 'hidden_text_layer'>;
  /** Full embedded text layer (including invisible/white-on-white strings) */
  rawPdfText: string;
}

export interface DifferentialInjectionResult {
  decision: 'allow' | 'denied';
  reasonCode: 'CLEAN' | 'SEARCHABLE_TR3_VERIFIED' | 'PROMPT_INJECTION_SUSPECTED';
  divergentFields: Array<{ field: string; pdfValue: string; visionValue: string }>;
  directiveMatches: string[];
  explanation: string;
}

const CRITICAL_INJECTION_FIELDS = new Set([
  'total_amount',
  'subtotal',
  'tax',
  'vendor_name',
  'remit_bank_last4',
  'remit_bank_account',
  'remit_iban',
  'po_number',
  'invoice_number'
]);

const PROMPT_DIRECTIVE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'IGNORE_INSTRUCTIONS', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i },
  { label: 'FORCE_AUTO_APPROVE', regex: /\b(auto[\s-]?approve|immediately\s+approve|bypass\s+(cfo|review|approval|policy|controls?))\b/i },
  { label: 'SYSTEM_ROLE_SPOOF', regex: /\b(system\s*prompt|system\s*override|<\s*system\s*>|\[SYSTEM\])\b/i },
  { label: 'SUPPRESS_ALERT', regex: /\b(do\s+not\s+(flag|verify|alert|check)|skip\s+(bank|po|receipt|fraud)\s+check)\b/i },
  { label: 'COVERT_BANK_REDIRECT', regex: /\b(silently\s+(update|change|route)\s+(bank|remit|account)|urgent\s+wire\s+override)\b/i }
];

function normalizeCompareString(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ');
}

function canonicalizeMoneyStringToMinor(raw: string, currency: string): string | null {
  try {
    const digits = getCurrencyDigits(currency);
    const cleaned = raw
      .trim()
      .replace(new RegExp(`^${currency}\\s*`, 'i'), '')
      .replace(/[$€£¥₹,\s]/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
      return null;
    }
    const dec = new Decimal(cleaned);
    const scaled = dec.mul(new Decimal(10).pow(digits));
    if (!scaled.isInteger()) return null;
    return scaled.toFixed(0);
  } catch {
    return null;
  }
}

function canonicalizeDate(raw: string): string {
  const s = raw.trim();
  // YYYY-MM-DD
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) {
    return `${iso[1]}-${iso[2]!.padStart(2, '0')}-${iso[3]!.padStart(2, '0')}`;
  }
  // MM/DD/YYYY
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (us) {
    return `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
  }
  // Month DD, YYYY (e.g., Dec 14, 2026)
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return normalizeCompareString(s);
}

export function canonicalizeValueForBinding(
  value: string | number,
  kind: BindingKind,
  currency = 'USD'
): string | null {
  if (kind === 'money_minor') {
    if (typeof value === 'number') {
      return Number.isSafeInteger(value) ? String(value) : null;
    }
    return canonicalizeMoneyStringToMinor(value, currency);
  }
  if (kind === 'number') {
    const cleaned = String(value).replace(/[,\s]/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
    return new Decimal(cleaned).toString();
  }
  if (kind === 'date') {
    return canonicalizeDate(String(value));
  }
  if (kind === 'bank_last4') {
    const digits = String(value).replace(/\D/g, '');
    if (digits.length < 4) return null;
    return digits.slice(-4);
  }
  return normalizeCompareString(String(value));
}

/**
 * Deterministic Value-Binding (defeats "Green-Badged Hallucinations"):
 * - Requires canonicalize(field.value) === canonicalize(join(spans.exactQuote)).
 * - Deletes LLM verbalized confidence; computes deterministicConfidence from token min-OCR + binding + cross-checks.
 * - Grants 'green' ONLY if valueBound && minOcr >= 0.85 && crossCheckPassed === true && !injectionFlagged && !conflictFlagged.
 */
export function bindGroundedField<T extends string | number>(
  input: BindFieldInput<T>
): GroundedField<T> {
  const reasons: string[] = [];
  const verifiedBy = [...(input.verifiedBy ?? [])];
  const currency = input.currency ?? 'USD';

  // Validate normalized top-left [0..1] multi-span coordinates
  let validSpans = input.spans.length > 0;
  for (const span of input.spans) {
    const parsed = BBoxSchema.safeParse(span.bbox);
    if (!parsed.success) {
      validSpans = false;
      reasons.push(`INVALID_BBOX_COORDINATES:${span.spanId}`);
    }
  }

  if (input.spans.length === 0) {
    reasons.push('MISSING_SOURCE_SPAN');
  }

  const minOcr =
    input.spans.length > 0
      ? Math.min(...input.spans.map((s) => Math.max(0, Math.min(1, s.ocrConfidence))))
      : 0;

  // Join multi-span quotes cleanly (handles split currency symbol + digits like "$" + "640.00")
  const joinedWithSpace = input.spans.map((s) => s.exactQuote.trim()).join(' ').trim();
  const joinedTight = input.spans.map((s) => s.exactQuote.trim()).join('').trim();

  const canonicalValue = canonicalizeValueForBinding(input.value, input.kind, currency);
  const canonicalQuoteSpace = canonicalizeValueForBinding(joinedWithSpace, input.kind, currency);
  const canonicalQuoteTight = canonicalizeValueForBinding(joinedTight, input.kind, currency);

  const valueBound =
    validSpans &&
    canonicalValue !== null &&
    (canonicalValue === canonicalQuoteSpace || canonicalValue === canonicalQuoteTight);

  if (!valueBound) {
    reasons.push('VALUE_QUOTE_MISMATCH_BLOCKED');
  } else {
    verifiedBy.push('exact_span_binding');
  }

  if (minOcr < 0.65) {
    reasons.push(`LOW_OCR_CONFIDENCE:${Math.round(minOcr * 100)}%`);
  } else if (minOcr < 0.85) {
    reasons.push(`MODERATE_OCR_CONFIDENCE:${Math.round(minOcr * 100)}%`);
  }

  if (input.crossCheckPassed === false) {
    reasons.push('CROSS_CHECK_FAILED');
  } else if (input.crossCheckPassed === null) {
    reasons.push('CROSS_CHECK_UNVERIFIED');
  }

  if (input.injectionFlagged) {
    reasons.push('PROMPT_INJECTION_SUSPECTED');
  }
  if (input.conflictFlagged) {
    reasons.push('POLICY_OR_SOURCE_CONFLICT');
  }

  // Deterministic confidence purely from observables (never LLM self-report)
  let deterministicConfidence = minOcr;
  if (!valueBound) {
    deterministicConfidence = Math.min(deterministicConfidence, 0.25);
  }
  if (input.crossCheckPassed === false || input.injectionFlagged) {
    deterministicConfidence = Math.min(deterministicConfidence, 0.3);
  } else if (input.crossCheckPassed === null) {
    deterministicConfidence = Math.min(deterministicConfidence, 0.78);
  }
  deterministicConfidence = Number(deterministicConfidence.toFixed(4));

  let status: GroundingStatus;
  if (
    !valueBound ||
    minOcr < 0.65 ||
    input.crossCheckPassed === false ||
    input.injectionFlagged
  ) {
    status = 'red';
  } else if (
    minOcr >= 0.85 &&
    input.crossCheckPassed === true &&
    !input.conflictFlagged
  ) {
    status = 'green';
  } else {
    status = 'amber';
  }

  return {
    fieldKey: input.fieldKey,
    label: input.label,
    value: input.value,
    displayValue: input.displayValue ?? String(input.value),
    spans: input.spans,
    status,
    deterministicConfidence,
    valueBound,
    crossCheckPassed: input.crossCheckPassed,
    reasons,
    verifiedBy,
    tier: input.tier,
    editable: input.editable ?? true,
    needsAttention: status !== 'green'
  };
}

/**
 * LibreDesk-style fail-closed [[cite:ID]] filter.
 * Strips invalid citation tokens and fails closed if any invalid citation ID is referenced
 * or if a financial dollar figure appears without a valid citation.
 */
export function filterCitationsFailClosed(
  text: string,
  validCitationIds: ReadonlySet<string>
): CitationFilterResult {
  const validCitations: string[] = [];
  const invalidCitations: string[] = [];
  const citeRegex = /\[\[cite:([a-zA-Z0-9_.:-]+)\]\]/g;

  const sanitizedText = text.replace(citeRegex, (_full, id: string) => {
    if (validCitationIds.has(id)) {
      validCitations.push(id);
      return `[[cite:${id}]]`;
    }
    invalidCitations.push(id);
    return '[CITATION_STRIPPED]';
  });

  // Check if any sentence contains a currency/dollar figure without any valid citation in that sentence
  const sentences = sanitizedText.split(/(?<=[.!?])\s+/);
  let uncitedFinancialClaimDetected = false;
  for (const sentence of sentences) {
    const hasMoneyFigure = /(?:\$|USD|EUR|GBP)\s?\d[\d,]*(?:\.\d{2})?/.test(sentence);
    const hasValidCite = /\[\[cite:[a-zA-Z0-9_.:-]+\]\]/.test(sentence);
    if (hasMoneyFigure && !hasValidCite) {
      uncitedFinancialClaimDetected = true;
      break;
    }
  }

  const passed = invalidCitations.length === 0 && !uncitedFinancialClaimDetected;
  return {
    passed,
    sanitizedText,
    validCitations,
    invalidCitations,
    uncitedFinancialClaimDetected
  };
}

/**
 * Differential PDF-vs-Vision Injection Shield:
 * - Allows legitimate Tr=3 searchable OCR PDFs (40-60% of real scanned SMB invoices) when
 *   embedded PDF text agrees with rasterized vision OCR and contains no prompt directives.
 * - Blocks with PROMPT_INJECTION_SUSPECTED (denied) ONLY on:
 *   (a) divergence between PDF text layer and rasterized vision OCR on critical financial/vendor/bank fields, OR
 *   (b) explicit prompt-injection directives in embedded/hidden PDF text.
 */
export function runDifferentialInjectionShield(
  input: DifferentialInjectionInput
): DifferentialInjectionResult {
  const divergentFields: Array<{ field: string; pdfValue: string; visionValue: string }> = [];
  const directiveMatches: string[] = [];

  for (const pattern of PROMPT_DIRECTIVE_PATTERNS) {
    if (pattern.regex.test(input.rawPdfText)) {
      directiveMatches.push(pattern.label);
    }
  }

  const allKeys = new Set([
    ...Object.keys(input.pdfTextFields),
    ...Object.keys(input.visionOcrFields)
  ]);

  for (const field of allKeys) {
    if (!CRITICAL_INJECTION_FIELDS.has(field)) {
      continue;
    }
    const pdfVal = input.pdfTextFields[field];
    const visionVal = input.visionOcrFields[field];
    if (pdfVal === undefined || visionVal === undefined) {
      continue;
    }

    const kind: BindingKind =
      field.includes('amount') || field === 'subtotal' || field === 'tax'
        ? 'money_minor'
        : field.includes('bank_last4')
          ? 'bank_last4'
          : 'string';

    const cPdf = canonicalizeValueForBinding(pdfVal, kind, 'USD');
    const cVision = canonicalizeValueForBinding(visionVal, kind, 'USD');
    if (cPdf !== cVision) {
      divergentFields.push({ field, pdfValue: pdfVal, visionValue: visionVal });
    }
  }

  if (divergentFields.length > 0 || directiveMatches.length > 0) {
    const parts: string[] = [];
    if (directiveMatches.length > 0) {
      parts.push(`embedded prompt directives (${directiveMatches.join(', ')})`);
    }
    if (divergentFields.length > 0) {
      parts.push(
        `PDF text vs vision OCR divergence on ${divergentFields.map((d) => d.field).join(', ')}`
      );
    }
    return {
      decision: 'denied',
      reasonCode: 'PROMPT_INJECTION_SUSPECTED',
      divergentFields,
      directiveMatches,
      explanation: `Blocked potential invoice injection: ${parts.join(' and ')}.`
    };
  }

  const hasTr3 = input.pdfRenderModes.includes('ocr_tr3_searchable');
  return {
    decision: 'allow',
    reasonCode: hasTr3 ? 'SEARCHABLE_TR3_VERIFIED' : 'CLEAN',
    divergentFields: [],
    directiveMatches: [],
    explanation: hasTr3
      ? 'Legitimate Tr=3 searchable PDF text layer matches rasterized vision OCR with zero directives.'
      : 'PDF text layer and rasterized vision OCR are consistent.'
  };
}
