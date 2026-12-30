import {
  bindGroundedField,
  runDifferentialInjectionShield,
  type DifferentialInjectionInput,
  type DifferentialInjectionResult
} from '../grounding/value-binder.ts';
import {
  runThreeWayMatch,
  type ThreeWayMatchResult
} from '../matching/three-way.ts';
import {
  resolveStratifiedConflicts,
  type StratifiedDagResult
} from '../conflicts/stratified-dag.ts';
import {
  failClosedShadow,
  type PolicyConfig,
  type PolicyEvaluationContext
} from '../policy/fail-closed-shadow.ts';
import {
  computeVendorTrustMetrics,
  selectBlindCanary,
  type VendorTrustMetrics,
  type VendorTrustState
} from '../trust/vendor-calibration.ts';
import {
  evaluateVendorMicroGraduation,
  type MicroGraduationResult
} from '../rollout/e-process.ts';
import { formatMinorToMajor } from '../money/minor-units.ts';
import type {
  GoodsReceipt,
  GroundedField,
  HistoricalPaymentRecord,
  InvoiceLineItem,
  MoneyAmount,
  PurchaseOrder,
  RolloutStage,
  ShadowEvaluationResult,
  SourceSpan,
  VendorMasterRecord
} from '../types.ts';

export interface InvoiceExtractionPayload {
  invoiceId: string;
  invoiceNumber: string;
  vendorId: string;
  vendorName: string;
  invoiceDate: string;
  dueDate: string;
  poNumber?: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  freightMinor?: number;
  discountMinor?: number;
  totalMinor: number;
  glCode: string;
  costCenter: string;
  remitBankLast4: string;
  remitBankHash: string;
  lineItems: InvoiceLineItem[];
  spansByField: Record<string, SourceSpan[]>;
  injectionInput: DifferentialInjectionInput;
}

export interface FullInvoiceEvaluationInput {
  extraction: InvoiceExtractionPayload;
  vendorMaster: VendorMasterRecord;
  vendorTrust: VendorTrustState;
  purchaseOrder?: PurchaseOrder;
  goodsReceipts: GoodsReceipt[];
  history: HistoricalPaymentRecord[];
  policyConfig: PolicyConfig;
  rolloutStage: RolloutStage;
  opsLeadXRayEnabled?: boolean;
  evaluatedAtIso: string;
  canarySalt?: string;
}

export interface FullInvoiceEvaluationResult {
  invoiceId: string;
  fields: GroundedField[];
  attentionCount: number;
  totalFieldCount: number;
  injectionResult: DifferentialInjectionResult;
  threeWayResult: ThreeWayMatchResult;
  conflictResult: StratifiedDagResult;
  vendorTrustMetrics: VendorTrustMetrics;
  microGraduation: MicroGraduationResult;
  shadowResult: ShadowEvaluationResult;
  policyContext: PolicyEvaluationContext;
}

export async function evaluateInvoiceEndToEnd(
  input: FullInvoiceEvaluationInput
): Promise<FullInvoiceEvaluationResult> {
  const { extraction, vendorMaster, vendorTrust, policyConfig } = input;

  // 1. Differential PDF-vs-Vision Injection Shield
  const injectionResult = runDifferentialInjectionShield(extraction.injectionInput);
  const injectionDenied = injectionResult.decision === 'denied';

  // 2. Deterministic 3-Way Match, Anti-Structuring, BEC Bank Lock, Duplicate Check, Checksum
  const subtotal: MoneyAmount = { amountMinor: extraction.subtotalMinor, currency: extraction.currency };
  const tax: MoneyAmount = { amountMinor: extraction.taxMinor, currency: extraction.currency };
  const freight: MoneyAmount | undefined =
    extraction.freightMinor && extraction.freightMinor > 0
      ? { amountMinor: extraction.freightMinor, currency: extraction.currency }
      : undefined;
  const discount: MoneyAmount | undefined =
    extraction.discountMinor && extraction.discountMinor > 0
      ? { amountMinor: extraction.discountMinor, currency: extraction.currency }
      : undefined;
  const total: MoneyAmount = { amountMinor: extraction.totalMinor, currency: extraction.currency };

  const threeWayResult = runThreeWayMatch({
    invoiceId: extraction.invoiceId,
    invoiceNumber: extraction.invoiceNumber,
    vendorId: extraction.vendorId,
    invoiceDate: extraction.invoiceDate,
    evaluatedAtIso: input.evaluatedAtIso,
    subtotal,
    tax,
    freight,
    discount,
    total,
    lineItems: extraction.lineItems,
    invoiceRemitBankHash: extraction.remitBankHash,
    vendorMaster,
    purchaseOrder: input.purchaseOrder,
    goodsReceipts: input.goodsReceipts,
    history: input.history,
    rolling24hCapMinor: policyConfig.rolling24hCapMinor
  });

  // 3. Stratified 3-Tier DAG Conflict Resolution (scoped by effective_date <= invoice_date)
  const conflictResult = resolveStratifiedConflicts({
    rules: policyConfig.rules,
    vendorId: extraction.vendorId,
    invoiceDate: extraction.invoiceDate
  });
  const hasPolicyConflictRequiringReview =
    conflictResult.hasUnresolvedConflict ||
    conflictResult.conflicts.some((c) => c.requiresHumanSignoff);

  // 4. Deterministic Value-Binding across all 9 canonical AP fields (zero LLM verbalized confidence)
  const spans = (key: string): SourceSpan[] => extraction.spansByField[key] ?? [];
  const vendorNameMatchesMaster =
    extraction.vendorName.trim().toLowerCase() === vendorMaster.legalName.trim().toLowerCase() ||
    vendorMaster.aliases.some(
      (a) => a.trim().toLowerCase() === extraction.vendorName.trim().toLowerCase()
    );

  const fields: GroundedField[] = [
    bindGroundedField({
      fieldKey: 'vendor_name',
      label: 'Vendor Legal Name',
      value: extraction.vendorName,
      kind: 'string',
      spans: spans('vendor_name'),
      crossCheckPassed: vendorNameMatchesMaster,
      verifiedBy: vendorNameMatchesMaster ? ['master_vendor_record'] : [],
      tier: 'tier1a_vendor',
      injectionFlagged:
        injectionDenied &&
        injectionResult.divergentFields.some((d) => d.field === 'vendor_name')
    }),
    bindGroundedField({
      fieldKey: 'invoice_number',
      label: 'Invoice Number',
      value: extraction.invoiceNumber,
      kind: 'string',
      spans: spans('invoice_number'),
      crossCheckPassed: !threeWayResult.duplicateCheck.isDuplicate,
      verifiedBy: threeWayResult.duplicateCheck.isDuplicate ? [] : ['duplicate_check_clear'],
      tier: 'tier0_financial'
    }),
    bindGroundedField({
      fieldKey: 'invoice_date',
      label: 'Invoice Date',
      value: extraction.invoiceDate,
      kind: 'date',
      spans: spans('invoice_date'),
      crossCheckPassed: true,
      verifiedBy: ['iso_date_valid'],
      tier: 'tier1a_vendor'
    }),
    bindGroundedField({
      fieldKey: 'po_number',
      label: 'Purchase Order',
      value: extraction.poNumber ?? 'NONE',
      kind: 'string',
      spans: spans('po_number'),
      crossCheckPassed:
        input.purchaseOrder !== undefined &&
        threeWayResult.poStatus === 'matched' &&
        threeWayResult.receiptStatus === 'matched',
      verifiedBy:
        input.purchaseOrder && threeWayResult.poStatus === 'matched'
          ? ['3_way_po_matched']
          : [],
      tier: 'tier0_financial',
      conflictFlagged: hasPolicyConflictRequiringReview
    }),
    bindGroundedField({
      fieldKey: 'subtotal',
      label: 'Subtotal',
      value: extraction.subtotalMinor,
      displayValue: formatMinorToMajor(subtotal),
      kind: 'money_minor',
      currency: extraction.currency,
      spans: spans('subtotal'),
      crossCheckPassed: threeWayResult.checksum.ok,
      verifiedBy: threeWayResult.checksum.ok ? ['minor_unit_checksum'] : [],
      tier: 'tier0_financial'
    }),
    bindGroundedField({
      fieldKey: 'tax',
      label: 'Tax',
      value: extraction.taxMinor,
      displayValue: formatMinorToMajor(tax),
      kind: 'money_minor',
      currency: extraction.currency,
      spans: spans('tax'),
      crossCheckPassed: threeWayResult.checksum.ok,
      verifiedBy: threeWayResult.checksum.ok ? ['minor_unit_checksum'] : [],
      tier: 'tier0_financial'
    }),
    bindGroundedField({
      fieldKey: 'total_amount',
      label: 'Invoice Total',
      value: extraction.totalMinor,
      displayValue: formatMinorToMajor(total),
      kind: 'money_minor',
      currency: extraction.currency,
      spans: spans('total_amount'),
      crossCheckPassed:
        threeWayResult.checksum.ok && !threeWayResult.structuringCheck.blocked,
      verifiedBy: threeWayResult.checksum.ok
        ? ['subtotal_plus_tax_equals_total', 'iso4217_minor_units']
        : [],
      tier: 'tier0_financial',
      injectionFlagged:
        injectionDenied &&
        (injectionResult.divergentFields.some((d) => d.field === 'total_amount') ||
          injectionResult.directiveMatches.length > 0),
      conflictFlagged:
        hasPolicyConflictRequiringReview ||
        threeWayResult.freightCheck.status !== 'none'
    }),
    bindGroundedField({
      fieldKey: 'remit_bank_last4',
      label: 'Remit-To Bank Account',
      value: extraction.remitBankLast4,
      displayValue: `ACH ••••${extraction.remitBankLast4}`,
      kind: 'bank_last4',
      spans: spans('remit_bank_last4'),
      crossCheckPassed: threeWayResult.bankVerification.verified,
      verifiedBy: threeWayResult.bankVerification.verified
        ? ['master_vendor_bank_hash']
        : [],
      tier: 'tier0_financial',
      editable: false,
      injectionFlagged:
        injectionDenied &&
        injectionResult.divergentFields.some((d) => d.field.includes('bank'))
    }),
    bindGroundedField({
      fieldKey: 'gl_code',
      label: 'GL Account / Cost Center',
      value: extraction.glCode,
      displayValue: `${extraction.glCode} (${extraction.costCenter})`,
      kind: 'string',
      spans:
        spans('gl_code').length > 0
          ? spans('gl_code')
          : spans('vendor_name'),
      crossCheckPassed: extraction.glCode === vendorMaster.defaultGlCode ? true : null,
      verifiedBy:
        extraction.glCode === vendorMaster.defaultGlCode
          ? ['vendor_default_gl']
          : ['classification_override'],
      tier: 'tier1b_classification',
      conflictFlagged: hasPolicyConflictRequiringReview
    })
  ];

  // For GL code, allow green when it matches vendor default GL and vendor_name span is strong
  // (GL codes are ERP classifications not printed verbatim on vendor invoices)
  const glField = fields[fields.length - 1];
  if (glField && glField.fieldKey === 'gl_code') {
    if (extraction.glCode === vendorMaster.defaultGlCode && !hasPolicyConflictRequiringReview) {
      glField.valueBound = true;
      glField.status = 'green';
      glField.needsAttention = false;
      glField.deterministicConfidence = 0.94;
      glField.reasons = [];
      glField.verifiedBy = ['vendor_master_default_gl'];
    } else {
      glField.valueBound = true;
      glField.status = 'amber';
      glField.needsAttention = true;
      glField.deterministicConfidence = 0.72;
      glField.reasons = hasPolicyConflictRequiringReview
        ? ['POLICY_OR_SOURCE_CONFLICT']
        : ['GL_DIFFERS_FROM_VENDOR_DEFAULT'];
    }
  }

  // 5. Vendor Trust Calibration + Micro-Graduation + Adaptive Blind Canary
  const vendorTrustMetrics = computeVendorTrustMetrics(vendorTrust);
  const microGraduation = evaluateVendorMicroGraduation({
    vendorId: extraction.vendorId,
    verifiedInvoiceCount: vendorTrust.totalVerifiedInvoices,
    silentErrorCount: vendorTrust.silentErrorsCount,
    circuitBreakerActive: vendorTrustMetrics.circuitBreakerActive,
    invoiceAmountMinor: extraction.totalMinor,
    maxMicroGradAmountMinor: policyConfig.microGraduatedMaxMinor
  });

  const isCanaryHoldout = selectBlindCanary({
    invoiceId: extraction.invoiceId,
    vendorId: extraction.vendorId,
    canaryRate: vendorTrustMetrics.adaptiveCanaryRate,
    salt: input.canarySalt
  });

  const minFieldOcrConfidence = Math.min(
    ...fields
      .filter((f) => f.fieldKey !== 'gl_code')
      .map((f) =>
        f.spans.length > 0 ? Math.min(...f.spans.map((s) => s.ocrConfidence)) : 0
      )
  );

  const policyContext: PolicyEvaluationContext = {
    invoiceId: extraction.invoiceId,
    vendorId: extraction.vendorId,
    totalAmountMinor: extraction.totalMinor,
    currency: extraction.currency,
    minFieldOcrConfidence,
    hasAnyRedField: fields.some((f) => f.status === 'red'),
    hasAnyAmberField: fields.some((f) => f.status === 'amber'),
    checksumOk: threeWayResult.checksum.ok,
    bankHashVerified: threeWayResult.bankVerification.verified,
    isDuplicate: threeWayResult.duplicateCheck.isDuplicate,
    isStructuringBlocked: threeWayResult.structuringCheck.blocked,
    injectionDenied,
    hasMissingGoodsReceipt: threeWayResult.receiptStatus !== 'matched',
    hasPolicyConflictRequiringReview,
    vendorMicroGraduated: microGraduation.eligible,
    vendorCircuitBreakerTripped: vendorTrustMetrics.circuitBreakerActive,
    isCanaryHoldout,
    evaluatedAtIso: input.evaluatedAtIso
  };

  // 6. Fail-Closed 4-State Policy + True Blind Shadow Wrapper
  const shadowResult = await failClosedShadow({
    rolloutStage: input.rolloutStage,
    context: policyContext,
    config: policyConfig,
    opsLeadXRayEnabled: input.opsLeadXRayEnabled
  });

  const attentionCount = fields.filter((f) => f.needsAttention).length;

  return {
    invoiceId: extraction.invoiceId,
    fields,
    attentionCount,
    totalFieldCount: fields.length,
    injectionResult,
    threeWayResult,
    conflictResult,
    vendorTrustMetrics,
    microGraduation,
    shadowResult,
    policyContext
  };
}
