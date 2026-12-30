import { z } from 'zod';

export const BBoxSchema = z
  .object({
    page: z.number().int().min(1),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().positive().max(1),
    h: z.number().positive().max(1)
  })
  .refine((b) => b.x + b.w <= 1.001 && b.y + b.h <= 1.001, {
    message: 'Normalized top-left bbox must lie within [0..1] bounds'
  });

export type BBox = z.infer<typeof BBoxSchema>;

export const SourceSpanSchema = z.object({
  spanId: z.string().min(1),
  citationId: z.string().min(1),
  documentId: z.string().min(1),
  page: z.number().int().min(1),
  bbox: BBoxSchema,
  exactQuote: z.string(),
  ocrConfidence: z.number().min(0).max(1),
  renderMode: z.enum(['normal', 'ocr_tr3_searchable', 'hidden_text_layer']).optional()
});

export type SourceSpan = z.infer<typeof SourceSpanSchema>;

export type GroundingStatus = 'green' | 'amber' | 'red';

export type FieldTier = 'tier0_financial' | 'tier1a_vendor' | 'tier1b_classification';

export interface GroundedField<T = string | number> {
  fieldKey: string;
  label: string;
  value: T;
  displayValue: string;
  spans: SourceSpan[];
  status: GroundingStatus;
  /** Strictly computed from deterministic observables — never LLM verbalized confidence. */
  deterministicConfidence: number;
  valueBound: boolean;
  crossCheckPassed: boolean | null;
  reasons: string[];
  verifiedBy: string[];
  tier: FieldTier;
  editable: boolean;
  needsAttention: boolean;
}

export interface MoneyAmount {
  amountMinor: number;
  currency: string;
}

export interface InvoiceLineItem {
  lineId: string;
  poLineId?: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  totalMinor: number;
  currency: string;
  glCode: string;
}

export interface VendorMasterRecord {
  vendorId: string;
  legalName: string;
  aliases: string[];
  remitBankLast4: string;
  remitBankRoutingHash: string;
  remitBankHash: string;
  defaultGlCode: string;
  defaultCostCenter: string;
  paymentTermsDays: number;
  msaEffectiveDate?: string;
}

export interface PurchaseOrderLine {
  poLineId: string;
  description: string;
  orderedQty: number;
  alreadyBilledQty: number;
  unitPriceMinor: number;
  currency: string;
}

export interface PurchaseOrder {
  poNumber: string;
  vendorId: string;
  currency: string;
  issuedDate: string;
  status: 'open' | 'partially_billed' | 'closed' | 'cancelled';
  lines: PurchaseOrderLine[];
  totalAmountMinor: number;
  approvedFreightCapMinor?: number;
}

export interface GoodsReceiptLine {
  poLineId: string;
  receivedQty: number;
}

export interface GoodsReceipt {
  receiptNumber: string;
  poNumber: string;
  receivedDate: string;
  receivedBy: string;
  lines: GoodsReceiptLine[];
}

export interface HistoricalPaymentRecord {
  invoiceId: string;
  invoiceNumber: string;
  vendorId: string;
  poNumber?: string;
  amountMinor: number;
  currency: string;
  invoiceDate: string;
  approvedAt: string;
  autoApproved: boolean;
}

export type PolicyTier = 0 | 1 | 2;

export interface PolicyRule {
  ruleId: string;
  name: string;
  tier: PolicyTier;
  sourceDoc: string;
  sourceCitation: string;
  effectiveDate: string;
  vendorId?: string;
  conditionType:
    | 'auto_approve_max_minor'
    | 'require_goods_receipt_above_minor'
    | 'freight_tolerance_pct'
    | 'payment_terms_override'
    | 'gl_code_mapping'
    | 'hard_block_bank_mismatch'
    | 'hard_block_duplicate'
    | 'hard_block_injection'
    | 'hard_block_structuring';
  thresholdMinor?: number;
  valueString?: string;
  valueNumber?: number;
  effect: 'deny' | 'require_approval' | 'require_cfo' | 'allow' | 'override_value';
  description: string;
}

export type RolloutStage = 'shadow' | 'assisted_review' | 'selective_auto_approve' | 'halted';

export type PolicyDecisionType =
  | 'approved'
  | 'user-approval'
  | 'denied'
  | 'escalate-cfo';

export interface PolicyDecision {
  type: PolicyDecisionType;
  reasonCodes: string[];
  humanSummary: string;
  requiresCognitiveForcing: boolean;
  isCanaryHoldout: boolean;
}

export interface ShadowEvaluationResult {
  rolloutStage: RolloutStage;
  /** The effective runtime action enforced by the system. In shadow mode this NEVER equals 'approved'. */
  effective: PolicyDecision;
  /** What the policy engine WOULD have decided if promoted to selective_auto_approve. */
  shadowRecommendation: PolicyDecision;
  policyVersionHash: string;
  blindUiHideAiPills: boolean;
  evaluatedAt: string;
  snapshotId: string;
}
