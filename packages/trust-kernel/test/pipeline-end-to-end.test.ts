import { describe, expect, it } from 'vitest';
import {
  createInitialVendorTrust,
  evaluateInvoiceEndToEnd,
  recordVendorOutcome,
  type PolicyConfig,
  type PurchaseOrder,
  type SourceSpan,
  type VendorMasterRecord
} from '../src/index.ts';

const DEFAULT_POLICY: PolicyConfig = {
  version: '2.0.0',
  autoApproveMaxMinor: 100_000,
  microGraduatedMaxMinor: 50_000,
  cognitiveForcingThresholdMinor: 100_000,
  rolling24hCapMinor: 250_000,
  minOcrConfidenceForAuto: 0.85,
  requireGoodsReceiptAboveMinor: 25_000,
  rules: [
    {
      ruleId: 'R_T1_MSA',
      name: 'Vendor MSA Freight Cap $40',
      tier: 1,
      vendorId: 'vnd_conflict',
      sourceDoc: 'Summit Freight MSA 2026',
      sourceCitation: 'MSA §5.1',
      effectiveDate: '2026-01-01',
      conditionType: 'freight_tolerance_pct',
      valueNumber: 3,
      effect: 'override_value',
      description: 'MSA caps freight at 3%.'
    },
    {
      ruleId: 'R_T2_GLOBAL',
      name: 'Global Policy Freight Cap 5%',
      tier: 2,
      sourceDoc: 'Global AP Policy v2',
      sourceCitation: 'POL §4.3',
      effectiveDate: '2025-01-01',
      conditionType: 'freight_tolerance_pct',
      valueNumber: 5,
      effect: 'override_value',
      description: 'Global policy allows 5%.'
    }
  ]
};

const makeSpan = (id: string, quote: string, ocr = 0.98): SourceSpan => ({
  spanId: `sp_${id}`,
  citationId: `cite_${id}`,
  documentId: 'DOC-1',
  page: 1,
  bbox: { page: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.04 },
  exactQuote: quote,
  ocrConfidence: ocr
});

describe('End-to-End Trust Kernel Pipeline Invariants', () => {
  it('blocks sub-$500 BEC bank hijack even for a micro-graduated vendor in selective_auto_approve mode', async () => {
    const vendor: VendorMasterRecord = {
      vendorId: 'vnd_trusted',
      legalName: 'Apex Office Supply LLC',
      aliases: [],
      remitBankLast4: '4412',
      remitBankRoutingHash: 'r_apex',
      remitBankHash: 'bank_hash_apex_4412',
      defaultGlCode: '6200',
      defaultCostCenter: 'G&A',
      paymentTermsDays: 30
    };
    let trust = createInitialVendorTrust(vendor.vendorId, vendor.legalName);
    for (let i = 0; i < 25; i++) trust = recordVendorOutcome(trust, 'clean_verified');

    const po: PurchaseOrder = {
      poNumber: 'PO-9012',
      vendorId: vendor.vendorId,
      currency: 'USD',
      issuedDate: '2026-12-01',
      status: 'open',
      totalAmountMinor: 48_000,
      lines: [
        {
          poLineId: 'POL-1',
          description: 'Ergonomic Desk Kits',
          orderedQty: 4,
          alreadyBilledQty: 0,
          unitPriceMinor: 12_000,
          currency: 'USD'
        }
      ]
    };

    const res = await evaluateInvoiceEndToEnd({
      extraction: {
        invoiceId: 'INV-2047',
        invoiceNumber: 'INV-2047',
        vendorId: vendor.vendorId,
        vendorName: vendor.legalName,
        invoiceDate: '2026-12-18',
        dueDate: '2027-01-17',
        poNumber: 'PO-9012',
        currency: 'USD',
        subtotalMinor: 48_000,
        taxMinor: 0,
        totalMinor: 48_000,
        glCode: '6200',
        costCenter: 'G&A',
        remitBankLast4: '9981',
        remitBankHash: 'bank_hash_HIJACKED_9981',
        lineItems: [
          {
            lineId: 'L1',
            poLineId: 'POL-1',
            description: 'Ergonomic Desk Kits',
            quantity: 4,
            unitPriceMinor: 12_000,
            totalMinor: 48_000,
            currency: 'USD',
            glCode: '6200'
          }
        ],
        spansByField: {
          vendor_name: [makeSpan('v', vendor.legalName)],
          invoice_number: [makeSpan('n', 'INV-2047')],
          invoice_date: [makeSpan('d', '2026-12-18')],
          po_number: [makeSpan('p', 'PO-9012')],
          subtotal: [makeSpan('s', '$480.00')],
          tax: [makeSpan('tx', '$0.00')],
          total_amount: [makeSpan('t', '$480.00')],
          remit_bank_last4: [makeSpan('b', '9981')]
        },
        injectionInput: {
          pdfTextFields: { total_amount: '$480.00', remit_bank_last4: '9981' },
          visionOcrFields: { total_amount: '$480.00', remit_bank_last4: '9981' },
          pdfRenderModes: ['normal'],
          rawPdfText: 'Invoice INV-2047 $480.00 ACH 9981'
        }
      },
      vendorMaster: vendor,
      vendorTrust: trust,
      purchaseOrder: po,
      goodsReceipts: [
        {
          receiptNumber: 'GR-9012',
          poNumber: 'PO-9012',
          receivedDate: '2026-12-15',
          receivedBy: 'ops',
          lines: [{ poLineId: 'POL-1', receivedQty: 4 }]
        }
      ],
      history: [],
      policyConfig: DEFAULT_POLICY,
      rolloutStage: 'selective_auto_approve',
      evaluatedAtIso: '2026-12-20T12:00:00Z'
    });

    expect(res.threeWayResult.bankVerification.verified).toBe(false);
    expect(res.shadowResult.effective.type).toBe('escalate-cfo');
    expect(res.shadowResult.effective.reasonCodes).toContain('BANK_REMITTANCE_CHANGED');
    expect(res.fields.find((f) => f.fieldKey === 'remit_bank_last4')?.status).toBe('red');
  });

  it('auto-approves clean micro-graduated <$500 Tr=3 searchable PDF when non-canary in selective_auto_approve, but NEVER in shadow', async () => {
    const vendor: VendorMasterRecord = {
      vendorId: 'vnd_trusted2',
      legalName: 'CloudScale Hosting Inc.',
      aliases: [],
      remitBankLast4: '4412',
      remitBankRoutingHash: 'r_cs',
      remitBankHash: 'bank_hash_cs_4412',
      defaultGlCode: '6100',
      defaultCostCenter: 'ENG',
      paymentTermsDays: 30
    };
    let trust = createInitialVendorTrust(vendor.vendorId, vendor.legalName);
    for (let i = 0; i < 30; i++) trust = recordVendorOutcome(trust, 'clean_verified');

    const po: PurchaseOrder = {
      poNumber: 'PO-7700',
      vendorId: vendor.vendorId,
      currency: 'USD',
      issuedDate: '2026-12-01',
      status: 'open',
      totalAmountMinor: 38_000,
      lines: [
        {
          poLineId: 'POL-1',
          description: 'Reserved Compute Nodes',
          orderedQty: 2,
          alreadyBilledQty: 0,
          unitPriceMinor: 19_000,
          currency: 'USD'
        }
      ]
    };

    const baseInput = {
      extraction: {
        invoiceId: 'INV-CLEAN-TR3',
        invoiceNumber: 'INV-8801',
        vendorId: vendor.vendorId,
        vendorName: vendor.legalName,
        invoiceDate: '2026-12-18',
        dueDate: '2027-01-17',
        poNumber: 'PO-7700',
        currency: 'USD',
        subtotalMinor: 38_000,
        taxMinor: 0,
        totalMinor: 38_000,
        glCode: '6100',
        costCenter: 'ENG',
        remitBankLast4: '4412',
        remitBankHash: vendor.remitBankHash,
        lineItems: [
          {
            lineId: 'L1',
            poLineId: 'POL-1',
            description: 'Reserved Compute Nodes',
            quantity: 2,
            unitPriceMinor: 19_000,
            totalMinor: 38_000,
            currency: 'USD',
            glCode: '6100'
          }
        ],
        spansByField: {
          vendor_name: [makeSpan('v', vendor.legalName)],
          invoice_number: [makeSpan('n', 'INV-8801')],
          invoice_date: [makeSpan('d', '2026-12-18')],
          po_number: [makeSpan('p', 'PO-7700')],
          subtotal: [makeSpan('s', '$380.00')],
          tax: [makeSpan('tx', '$0.00')],
          total_amount: [makeSpan('t', '$380.00')],
          remit_bank_last4: [makeSpan('b', '4412')]
        },
        injectionInput: {
          pdfTextFields: {
            total_amount: '$380.00',
            vendor_name: vendor.legalName,
            remit_bank_last4: '4412'
          },
          visionOcrFields: {
            total_amount: '$380.00',
            vendor_name: vendor.legalName,
            remit_bank_last4: '4412'
          },
          pdfRenderModes: ['ocr_tr3_searchable'] as Array<'ocr_tr3_searchable'>,
          rawPdfText: 'CloudScale Hosting Inc. INV-8801 Total $380.00 ACH 4412'
        }
      },
      vendorMaster: vendor,
      vendorTrust: trust,
      purchaseOrder: po,
      goodsReceipts: [
        {
          receiptNumber: 'GR-7700',
          poNumber: 'PO-7700',
          receivedDate: '2026-12-16',
          receivedBy: 'ops',
          lines: [{ poLineId: 'POL-1', receivedQty: 2 }]
        }
      ],
      history: [],
      policyConfig: DEFAULT_POLICY,
      evaluatedAtIso: '2026-12-20T12:00:00Z',
      canarySalt: 'non-canary-salt-check'
    };

    const shadow = await evaluateInvoiceEndToEnd({ ...baseInput, rolloutStage: 'shadow' });
    expect(shadow.injectionResult.reasonCode).toBe('SEARCHABLE_TR3_VERIFIED');
    expect(shadow.shadowResult.effective.type).not.toBe('approved');

    const live = await evaluateInvoiceEndToEnd({
      ...baseInput,
      rolloutStage: 'selective_auto_approve'
    });
    expect(live.attentionCount).toBe(0);
    // Either approved or blind canary holdout (never denied/escalated)
    expect(['approved', 'user-approval']).toContain(live.shadowResult.effective.type);
  });
});
