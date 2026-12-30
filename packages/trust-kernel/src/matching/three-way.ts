import type {
  GoodsReceipt,
  HistoricalPaymentRecord,
  InvoiceLineItem,
  MoneyAmount,
  PurchaseOrder,
  VendorMasterRecord
} from '../types.ts';
import { verifyInvoiceChecksum, type ChecksumResult } from '../money/minor-units.ts';

export interface DuplicateMatch {
  isDuplicate: boolean;
  matchType: 'none' | 'exact_normalized_number' | 'fuzzy_vendor_amount_window';
  matchedInvoiceId?: string;
  matchedInvoiceNumber?: string;
  explanation: string;
}

export interface StructuringCheckResult {
  blocked: boolean;
  vendorRolling24hMinor: number;
  poRolling24hMinor: number;
  capMinor: number;
  priorInvoicesInWindow: string[];
  explanation: string;
}

export interface BankVerificationResult {
  verified: boolean;
  reasonCode: 'BANK_HASH_MATCHED' | 'BANK_REMITTANCE_CHANGED';
  invoiceBankHash: string;
  masterBankHash: string;
  explanation: string;
}

export interface FreightToleranceResult {
  status: 'none' | 'within_tolerance_amber' | 'exceeded_red';
  freightMinor: number;
  maxAllowedMinor: number;
  explanation: string;
}

export interface ThreeWayMatchInput {
  invoiceId: string;
  invoiceNumber: string;
  vendorId: string;
  invoiceDate: string;
  evaluatedAtIso: string;
  subtotal: MoneyAmount;
  tax: MoneyAmount;
  freight?: MoneyAmount;
  discount?: MoneyAmount;
  total: MoneyAmount;
  lineItems: InvoiceLineItem[];
  invoiceRemitBankHash: string;
  vendorMaster: VendorMasterRecord;
  purchaseOrder?: PurchaseOrder;
  goodsReceipts: GoodsReceipt[];
  history: HistoricalPaymentRecord[];
  rolling24hCapMinor?: number;
}

export interface ThreeWayMatchResult {
  passed: boolean;
  hardBlockReasons: string[];
  reviewReasons: string[];
  checksum: ChecksumResult;
  bankVerification: BankVerificationResult;
  duplicateCheck: DuplicateMatch;
  structuringCheck: StructuringCheckResult;
  freightCheck: FreightToleranceResult;
  poStatus: 'matched' | 'missing_po' | 'currency_mismatch' | 'qty_overbilled' | 'price_variance' | 'po_closed';
  receiptStatus: 'matched' | 'missing_receipt' | 'short_received';
  lineFindings: Array<{
    lineId: string;
    status: 'matched' | 'overbilled' | 'price_variance' | 'missing_receipt' | 'unmatched_po_line';
    detail: string;
  }>;
}

/**
 * Normalizes invoice numbers so "INV-2041", "INV2041", and "INV 02041" map identically.
 */
export function normalizeInvoiceNumber(raw: string): string {
  const alnum = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Strip leading zeros only between leading letters and digits (e.g. INV002041 -> INV2041, never INV2041 -> INV241)
  return alnum.replace(/^([A-Z]*)0+(\d+)$/, '$1$2');
}

function daysBetweenIso(aIso: string, bIso: string): number {
  const ta = Date.parse(aIso);
  const tb = Date.parse(bIso);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return Number.POSITIVE_INFINITY;
  return Math.abs(ta - tb) / (1000 * 60 * 60 * 24);
}

export function detectDuplicateInvoice(params: {
  invoiceId: string;
  invoiceNumber: string;
  vendorId: string;
  amountMinor: number;
  currency: string;
  invoiceDate: string;
  history: HistoricalPaymentRecord[];
}): DuplicateMatch {
  const targetNorm = normalizeInvoiceNumber(params.invoiceNumber);

  for (const prev of params.history) {
    if (prev.invoiceId === params.invoiceId) continue;
    if (prev.vendorId !== params.vendorId) continue;

    if (normalizeInvoiceNumber(prev.invoiceNumber) === targetNorm) {
      return {
        isDuplicate: true,
        matchType: 'exact_normalized_number',
        matchedInvoiceId: prev.invoiceId,
        matchedInvoiceNumber: prev.invoiceNumber,
        explanation: `Normalized invoice number "${params.invoiceNumber}" matches prior invoice "${prev.invoiceNumber}" (${prev.invoiceId}).`
      };
    }

    const dayDiff = daysBetweenIso(params.invoiceDate, prev.invoiceDate);
    if (
      prev.amountMinor === params.amountMinor &&
      prev.currency.toUpperCase() === params.currency.toUpperCase() &&
      dayDiff <= 7
    ) {
      return {
        isDuplicate: true,
        matchType: 'fuzzy_vendor_amount_window',
        matchedInvoiceId: prev.invoiceId,
        matchedInvoiceNumber: prev.invoiceNumber,
        explanation: `Fuzzy duplicate: same vendor, identical amount (${params.amountMinor} ${params.currency}), within ${Math.round(dayDiff)}d of ${prev.invoiceNumber}.`
      };
    }
  }

  return {
    isDuplicate: false,
    matchType: 'none',
    explanation: 'No exact or fuzzy duplicate found in payment history.'
  };
}

/**
 * Mandatory BEC Remit-To Bank Hash check against Master Vendor Record.
 * Any mismatch triggers a non-waivable CFO hard block at ANY dollar amount.
 */
export function verifyRemitBankHash(
  invoiceRemitBankHash: string,
  vendorMaster: VendorMasterRecord
): BankVerificationResult {
  const invHash = invoiceRemitBankHash.trim().toLowerCase();
  const masterHash = vendorMaster.remitBankHash.trim().toLowerCase();
  const verified = invHash.length > 0 && invHash === masterHash;

  return {
    verified,
    reasonCode: verified ? 'BANK_HASH_MATCHED' : 'BANK_REMITTANCE_CHANGED',
    invoiceBankHash: invHash,
    masterBankHash: masterHash,
    explanation: verified
      ? `Remit-to bank hash matches Master Vendor Record (****${vendorMaster.remitBankLast4}).`
      : `CRITICAL BEC ALERT: Invoice remit-to bank hash does not match Master Vendor Record (****${vendorMaster.remitBankLast4}). Non-waivable CFO verification required.`
  };
}

/**
 * Anti-structuring rolling 24-hour aggregate cap ($2,500 default) across vendor AND PO.
 * Defeats split-invoice structuring (e.g., 3 x $950 = $2,850 slipping under $1,000 per-invoice cap).
 */
export function checkRollingStructuringCap(params: {
  invoiceId: string;
  vendorId: string;
  poNumber?: string;
  amountMinor: number;
  currency: string;
  evaluatedAtIso: string;
  history: HistoricalPaymentRecord[];
  capMinor?: number;
}): StructuringCheckResult {
  const capMinor = params.capMinor ?? 250_000; // $2,500.00 default
  const nowMs = Date.parse(params.evaluatedAtIso);
  const windowMs = 24 * 60 * 60 * 1000;

  let vendorPrior = 0;
  let poPrior = 0;
  const priorInvoicesInWindow: string[] = [];

  for (const h of params.history) {
    if (h.invoiceId === params.invoiceId) continue;
    if (h.currency.toUpperCase() !== params.currency.toUpperCase()) continue;
    const histMs = Date.parse(h.approvedAt);
    if (Number.isNaN(nowMs) || Number.isNaN(histMs)) continue;
    const delta = nowMs - histMs;
    if (delta >= 0 && delta <= windowMs) {
      if (h.vendorId === params.vendorId) {
        vendorPrior += h.amountMinor;
        priorInvoicesInWindow.push(h.invoiceNumber);
      }
      if (params.poNumber && h.poNumber && h.poNumber === params.poNumber) {
        poPrior += h.amountMinor;
      }
    }
  }

  const vendorRolling24hMinor = vendorPrior + params.amountMinor;
  const poRolling24hMinor = params.poNumber ? poPrior + params.amountMinor : 0;
  // Split-invoice structuring requires >= 2 invoices in the rolling 24h window exceeding the aggregate cap.
  // A single high-stakes invoice (>=$1,000) is handled by the high-stakes cognitive-forcing gate, not structuring.
  const vendorStructured = priorInvoicesInWindow.length >= 1 && vendorRolling24hMinor > capMinor;
  const poStructured = poPrior > 0 && poRolling24hMinor > capMinor;
  const blocked = vendorStructured || poStructured;

  return {
    blocked,
    vendorRolling24hMinor,
    poRolling24hMinor,
    capMinor,
    priorInvoicesInWindow,
    explanation: blocked
      ? `STRUCTURING_CAP_EXCEEDED: Rolling 24h aggregate (${Math.max(vendorRolling24hMinor, poRolling24hMinor)} minor) exceeds cap (${capMinor} minor) across ${priorInvoicesInWindow.length + 1} invoices.`
      : `Rolling 24h aggregate (${vendorRolling24hMinor} minor) is within cap (${capMinor} minor).`
  };
}

/**
 * Bounded non-PO freight tolerance: <= min($50, 5% of PO total) -> Amber; > cap -> Red.
 */
export function evaluateFreightTolerance(
  freightMinor: number,
  poTotalMinor: number | undefined
): FreightToleranceResult {
  if (freightMinor <= 0) {
    return {
      status: 'none',
      freightMinor: 0,
      maxAllowedMinor: 0,
      explanation: 'No unbudgeted freight charge.'
    };
  }
  const pctCap = poTotalMinor !== undefined ? Math.floor(poTotalMinor * 0.05) : 5_000;
  const maxAllowedMinor = Math.min(5_000, pctCap);
  if (freightMinor <= maxAllowedMinor) {
    return {
      status: 'within_tolerance_amber',
      freightMinor,
      maxAllowedMinor,
      explanation: `Non-PO freight (${freightMinor} minor) is within bounded tolerance (<= ${maxAllowedMinor} minor); flagged Amber for quick review.`
    };
  }
  return {
    status: 'exceeded_red',
    freightMinor,
    maxAllowedMinor,
    explanation: `Non-PO freight (${freightMinor} minor) exceeds tolerance cap (${maxAllowedMinor} minor); requires explicit approval.`
  };
}

export function runThreeWayMatch(input: ThreeWayMatchInput): ThreeWayMatchResult {
  const hardBlockReasons: string[] = [];
  const reviewReasons: string[] = [];

  // 1. Deterministic integer minor-unit checksum
  const checksum = verifyInvoiceChecksum({
    subtotal: input.subtotal,
    tax: input.tax,
    freight: input.freight,
    discount: input.discount,
    total: input.total,
    lineItems: input.lineItems
  });
  if (!checksum.ok) {
    hardBlockReasons.push('ARITHMETIC_CHECKSUM_FAILED');
  }

  // 2. Mandatory BEC remit-to bank hash check (non-waivable at ANY amount)
  const bankVerification = verifyRemitBankHash(input.invoiceRemitBankHash, input.vendorMaster);
  if (!bankVerification.verified) {
    hardBlockReasons.push('BANK_REMITTANCE_CHANGED');
  }

  // 3. Exact normalized & fuzzy duplicate detection
  const duplicateCheck = detectDuplicateInvoice({
    invoiceId: input.invoiceId,
    invoiceNumber: input.invoiceNumber,
    vendorId: input.vendorId,
    amountMinor: input.total.amountMinor,
    currency: input.total.currency,
    invoiceDate: input.invoiceDate,
    history: input.history
  });
  if (duplicateCheck.isDuplicate) {
    hardBlockReasons.push('DUPLICATE_INVOICE_DETECTED');
  }

  // 4. Rolling 24h / per-PO anti-structuring cap
  const structuringCheck = checkRollingStructuringCap({
    invoiceId: input.invoiceId,
    vendorId: input.vendorId,
    poNumber: input.purchaseOrder?.poNumber,
    amountMinor: input.total.amountMinor,
    currency: input.total.currency,
    evaluatedAtIso: input.evaluatedAtIso,
    history: input.history,
    capMinor: input.rolling24hCapMinor
  });
  if (structuringCheck.blocked) {
    hardBlockReasons.push('SPLIT_INVOICE_STRUCTURING_DETECTED');
  }

  // 5. Bounded freight tolerance
  const freightCheck = evaluateFreightTolerance(
    input.freight?.amountMinor ?? 0,
    input.purchaseOrder?.totalAmountMinor
  );
  if (freightCheck.status === 'within_tolerance_amber') {
    reviewReasons.push('FREIGHT_WITHIN_TOLERANCE_AMBER');
  } else if (freightCheck.status === 'exceeded_red') {
    reviewReasons.push('FREIGHT_TOLERANCE_EXCEEDED');
  }

  // 6. Purchase Order & Goods Receipt 3-way matching with cumulative billed_qty
  const lineFindings: ThreeWayMatchResult['lineFindings'] = [];
  let poStatus: ThreeWayMatchResult['poStatus'] = 'matched';
  let receiptStatus: ThreeWayMatchResult['receiptStatus'] = 'matched';

  if (!input.purchaseOrder) {
    poStatus = 'missing_po';
    reviewReasons.push('MISSING_PURCHASE_ORDER');
    receiptStatus = input.goodsReceipts.length === 0 ? 'missing_receipt' : 'matched';
  } else {
    const po = input.purchaseOrder;
    if (po.status === 'closed' || po.status === 'cancelled') {
      poStatus = 'po_closed';
      hardBlockReasons.push(`PO_${po.status.toUpperCase()}`);
    }
    if (po.currency.toUpperCase() !== input.total.currency.toUpperCase()) {
      poStatus = 'currency_mismatch';
      hardBlockReasons.push('PO_CURRENCY_MISMATCH');
    }

    // Aggregate received quantities across all Goods Receipts for this PO
    const receivedByPoLine = new Map<string, number>();
    for (const gr of input.goodsReceipts) {
      if (gr.poNumber !== po.poNumber) continue;
      for (const gl of gr.lines) {
        receivedByPoLine.set(gl.poLineId, (receivedByPoLine.get(gl.poLineId) ?? 0) + gl.receivedQty);
      }
    }

    if (input.goodsReceipts.length === 0) {
      receiptStatus = 'missing_receipt';
      reviewReasons.push('MISSING_GOODS_RECEIPT');
    }

    for (const item of input.lineItems) {
      const poLine = item.poLineId
        ? po.lines.find((l) => l.poLineId === item.poLineId)
        : po.lines.find((l) => l.description.toLowerCase() === item.description.toLowerCase());

      if (!poLine) {
        lineFindings.push({
          lineId: item.lineId,
          status: 'unmatched_po_line',
          detail: `Line "${item.description}" has no matching PO line on ${po.poNumber}.`
        });
        reviewReasons.push(`UNMATCHED_PO_LINE:${item.lineId}`);
        continue;
      }

      const cumulativeBilled = poLine.alreadyBilledQty + item.quantity;
      if (cumulativeBilled > poLine.orderedQty) {
        poStatus = 'qty_overbilled';
        hardBlockReasons.push(`PO_LINE_OVERBILLED:${poLine.poLineId}`);
        lineFindings.push({
          lineId: item.lineId,
          status: 'overbilled',
          detail: `Cumulative billed qty (${poLine.alreadyBilledQty} prior + ${item.quantity} current = ${cumulativeBilled}) exceeds PO ordered qty (${poLine.orderedQty}).`
        });
        continue;
      }

      if (item.unitPriceMinor > poLine.unitPriceMinor) {
        if (poStatus === 'matched') poStatus = 'price_variance';
        reviewReasons.push(`PO_PRICE_VARIANCE:${poLine.poLineId}`);
        lineFindings.push({
          lineId: item.lineId,
          status: 'price_variance',
          detail: `Invoiced unit price (${item.unitPriceMinor} minor) exceeds PO unit price (${poLine.unitPriceMinor} minor).`
        });
        continue;
      }

      const totalReceived = receivedByPoLine.get(poLine.poLineId) ?? 0;
      if (input.goodsReceipts.length === 0 || totalReceived < cumulativeBilled) {
        receiptStatus = input.goodsReceipts.length === 0 ? 'missing_receipt' : 'short_received';
        if (!reviewReasons.includes('MISSING_GOODS_RECEIPT') && !reviewReasons.includes('SHORT_GOODS_RECEIPT')) {
          reviewReasons.push(
            input.goodsReceipts.length === 0 ? 'MISSING_GOODS_RECEIPT' : 'SHORT_GOODS_RECEIPT'
          );
        }
        lineFindings.push({
          lineId: item.lineId,
          status: 'missing_receipt',
          detail: `Cumulative billed qty (${cumulativeBilled}) exceeds verified Goods Receipt qty (${totalReceived}).`
        });
        continue;
      }

      lineFindings.push({
        lineId: item.lineId,
        status: 'matched',
        detail: `Matched ${item.quantity} units against ${po.poNumber}/${poLine.poLineId} (${cumulativeBilled}/${poLine.orderedQty} billed, ${totalReceived} received).`
      });
    }
  }

  return {
    passed: hardBlockReasons.length === 0 && reviewReasons.length === 0,
    hardBlockReasons,
    reviewReasons,
    checksum,
    bankVerification,
    duplicateCheck,
    structuringCheck,
    freightCheck,
    poStatus,
    receiptStatus,
    lineFindings
  };
}
