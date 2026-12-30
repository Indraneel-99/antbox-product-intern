import { describe, expect, it } from 'vitest';
import {
  checkRollingStructuringCap,
  detectDuplicateInvoice,
  evaluateFreightTolerance,
  normalizeInvoiceNumber,
  resolveStratifiedConflicts,
  runThreeWayMatch,
  verifyRemitBankHash,
  type PolicyRule,
  type PurchaseOrder,
  type VendorMasterRecord
} from '../src/index.ts';

const VENDOR: VendorMasterRecord = {
  vendorId: 'vnd_northstar',
  legalName: 'Northstar Packaging Co.',
  aliases: ['Northstar Packaging'],
  remitBankLast4: '4412',
  remitBankRoutingHash: 'routing_hash_northstar',
  remitBankHash: 'bank_hash_northstar_4412_verified',
  defaultGlCode: '5120',
  defaultCostCenter: 'OPS-FULFILLMENT',
  paymentTermsDays: 30
};

const PO: PurchaseOrder = {
  poNumber: 'PO-8821',
  vendorId: 'vnd_northstar',
  currency: 'USD',
  issuedDate: '2026-12-01',
  status: 'partially_billed',
  totalAmountMinor: 100_000,
  lines: [
    {
      poLineId: 'POL-1',
      description: 'Corrugated Mailer Boxes (Case of 50)',
      orderedQty: 20,
      alreadyBilledQty: 15,
      unitPriceMinor: 5_000,
      currency: 'USD'
    }
  ]
};

describe('Module 3: Anti-Structuring, BEC Bank Lock, Duplicate & Cumulative 3-Way Match', () => {
  it('blocks split-invoice structuring (3 x $950 = $2,850 > $2,500 rolling 24h cap)', () => {
    const res = checkRollingStructuringCap({
      invoiceId: 'inv_3',
      vendorId: VENDOR.vendorId,
      poNumber: 'PO-8821',
      amountMinor: 95_000,
      currency: 'USD',
      evaluatedAtIso: '2026-12-20T18:00:00Z',
      capMinor: 250_000,
      history: [
        {
          invoiceId: 'inv_1',
          invoiceNumber: 'INV-3001',
          vendorId: VENDOR.vendorId,
          poNumber: 'PO-8821',
          amountMinor: 95_000,
          currency: 'USD',
          invoiceDate: '2026-12-20',
          approvedAt: '2026-12-20T09:00:00Z',
          autoApproved: true
        },
        {
          invoiceId: 'inv_2',
          invoiceNumber: 'INV-3002',
          vendorId: VENDOR.vendorId,
          poNumber: 'PO-8821',
          amountMinor: 95_000,
          currency: 'USD',
          invoiceDate: '2026-12-20',
          approvedAt: '2026-12-20T13:00:00Z',
          autoApproved: true
        }
      ]
    });

    expect(res.blocked).toBe(true);
    expect(res.vendorRolling24hMinor).toBe(285_000);
  });

  it('triggers non-waivable BEC BANK_REMITTANCE_CHANGED even on sub-$500 invoices', () => {
    const bec = verifyRemitBankHash('bank_hash_attacker_9981', VENDOR);
    expect(bec.verified).toBe(false);
    expect(bec.reasonCode).toBe('BANK_REMITTANCE_CHANGED');
  });

  it('catches normalized duplicates (INV-2041 vs INV02041) and fuzzy vendor+amount+-7d duplicates', () => {
    expect(normalizeInvoiceNumber('INV-2041')).toBe('INV2041');
    expect(normalizeInvoiceNumber('inv 002041')).toBe('INV2041');

    const exactNorm = detectDuplicateInvoice({
      invoiceId: 'inv_new',
      invoiceNumber: 'INV 02041',
      vendorId: VENDOR.vendorId,
      amountMinor: 64_000,
      currency: 'USD',
      invoiceDate: '2026-12-18',
      history: [
        {
          invoiceId: 'inv_old',
          invoiceNumber: 'INV-2041',
          vendorId: VENDOR.vendorId,
          amountMinor: 64_000,
          currency: 'USD',
          invoiceDate: '2026-12-01',
          approvedAt: '2026-12-02T10:00:00Z',
          autoApproved: false
        }
      ]
    });
    expect(exactNorm.isDuplicate).toBe(true);
    expect(exactNorm.matchType).toBe('exact_normalized_number');

    const fuzzy = detectDuplicateInvoice({
      invoiceId: 'inv_new2',
      invoiceNumber: 'INV-9999',
      vendorId: VENDOR.vendorId,
      amountMinor: 64_000,
      currency: 'USD',
      invoiceDate: '2026-12-15',
      history: [
        {
          invoiceId: 'inv_old2',
          invoiceNumber: 'INV-2041',
          vendorId: VENDOR.vendorId,
          amountMinor: 64_000,
          currency: 'USD',
          invoiceDate: '2026-12-12',
          approvedAt: '2026-12-13T10:00:00Z',
          autoApproved: false
        }
      ]
    });
    expect(fuzzy.isDuplicate).toBe(true);
    expect(fuzzy.matchType).toBe('fuzzy_vendor_amount_window');
  });

  it('tracks cumulative po_line.billed_qty across partial shipments and enforces bounded freight tolerance', () => {
    // PO has orderedQty=20, alreadyBilledQty=15 -> billing 8 more (23 > 20) MUST fail!
    const overbilled = runThreeWayMatch({
      invoiceId: 'inv_over',
      invoiceNumber: 'INV-5001',
      vendorId: VENDOR.vendorId,
      invoiceDate: '2026-12-20',
      evaluatedAtIso: '2026-12-20T15:00:00Z',
      subtotal: { amountMinor: 40_000, currency: 'USD' },
      tax: { amountMinor: 0, currency: 'USD' },
      total: { amountMinor: 40_000, currency: 'USD' },
      lineItems: [
        {
          lineId: 'L1',
          poLineId: 'POL-1',
          description: 'Corrugated Mailer Boxes (Case of 50)',
          quantity: 8,
          unitPriceMinor: 5_000,
          totalMinor: 40_000,
          currency: 'USD',
          glCode: '5120'
        }
      ],
      invoiceRemitBankHash: VENDOR.remitBankHash,
      vendorMaster: VENDOR,
      purchaseOrder: PO,
      goodsReceipts: [
        {
          receiptNumber: 'GR-100',
          poNumber: 'PO-8821',
          receivedDate: '2026-12-19',
          receivedBy: 'warehouse',
          lines: [{ poLineId: 'POL-1', receivedQty: 20 }]
        }
      ],
      history: []
    });

    expect(overbilled.passed).toBe(false);
    expect(overbilled.poStatus).toBe('qty_overbilled');
    expect(overbilled.hardBlockReasons).toContain('PO_LINE_OVERBILLED:POL-1');

    // Freight tolerance <= min($50, 5% of $1,000 = $50) -> $35 is Amber; $65 is Red
    expect(evaluateFreightTolerance(3_500, 100_000).status).toBe('within_tolerance_amber');
    expect(evaluateFreightTolerance(6_500, 100_000).status).toBe('exceeded_red');
  });
});

describe('Module 4: 3-Tier Stratified DAG Conflict Engine', () => {
  const rules: PolicyRule[] = [
    {
      ruleId: 'R_T0_BANK',
      name: 'BEC Remit-To Bank Hard Lock',
      tier: 0,
      sourceDoc: 'Treasury Hard Control #01',
      sourceCitation: 'CTRL-01 §1',
      effectiveDate: '2025-01-01',
      conditionType: 'hard_block_bank_mismatch',
      effect: 'require_cfo',
      description: 'Never waive bank mismatch.'
    },
    {
      ruleId: 'R_T1_MSA_TERMS',
      name: 'Acme MSA Net-45 Terms',
      tier: 1,
      vendorId: 'vnd_acme',
      sourceDoc: 'Acme Logistics MSA 2026',
      sourceCitation: 'MSA §4.2',
      effectiveDate: '2026-06-01',
      conditionType: 'payment_terms_override',
      valueNumber: 45,
      effect: 'override_value',
      description: 'Vendor MSA specifies Net-45.'
    },
    {
      ruleId: 'R_T2_GLOBAL_TERMS',
      name: 'Global Standard Net-30 Terms',
      tier: 2,
      sourceDoc: 'Global AP Policy v3.1',
      sourceCitation: 'POL §2.1',
      effectiveDate: '2025-01-01',
      conditionType: 'payment_terms_override',
      valueNumber: 30,
      effect: 'override_value',
      description: 'Default global Net-30 terms.'
    },
    {
      ruleId: 'R_T1_FUTURE',
      name: 'Future 2027 MSA Addendum',
      tier: 1,
      vendorId: 'vnd_acme',
      sourceDoc: 'Acme MSA 2027 Draft',
      sourceCitation: 'MSA-2027 §1',
      effectiveDate: '2027-01-01',
      conditionType: 'payment_terms_override',
      valueNumber: 60,
      effect: 'override_value',
      description: 'Not yet effective in 2026.'
    }
  ];

  it('enforces Tier 0 > Tier 1 MSA > Tier 2 Global Policy and excludes future effective_date rules', () => {
    const res = resolveStratifiedConflicts({
      rules,
      vendorId: 'vnd_acme',
      invoiceDate: '2026-12-15'
    });

    expect(res.isAcyclic).toBe(true);
    expect(res.inactiveFutureRules.map((r) => r.ruleId)).toContain('R_T1_FUTURE');
    expect(res.effectiveByCondition['payment_terms_override']?.ruleId).toBe('R_T1_MSA_TERMS');
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]!.tierEdge).toBe('T1 -> T2');
    expect(res.conflicts[0]!.requiresHumanSignoff).toBe(true);
  });
});
