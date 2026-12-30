import Decimal from 'decimal.js';
import cc from 'currency-codes';
import type { InvoiceLineItem, MoneyAmount } from '../types.ts';

export interface ChecksumResult {
  ok: boolean;
  computedSubtotalMinor: number;
  computedTotalMinor: number;
  declaredTotalMinor: number;
  deltaMinor: number;
  errors: string[];
}

/**
 * Returns ISO-4217 minor unit decimal places (e.g., USD -> 2, JPY -> 0, BHD -> 3).
 * Throws explicitly on unknown or invalid currency codes.
 */
export function getCurrencyDigits(currency: string): number {
  const normalized = currency.trim().toUpperCase();
  const record = cc.code(normalized);
  if (!record) {
    throw new Error(`Unsupported ISO-4217 currency code: "${currency}"`);
  }
  return record.digits;
}

/**
 * Parses a major-unit string or number (e.g. "$4,850.00", "640.00") into exact integer minor units.
 * Enforces amountMinor > 0 by default (blocking negative credit-memo spoofing & zero-dollar bypasses).
 */
export function parseMajorToMinor(
  input: string | number,
  currency: string,
  options: { allowZero?: boolean; allowNegative?: boolean } = {}
): MoneyAmount {
  const normalizedCurrency = currency.trim().toUpperCase();
  const digits = getCurrencyDigits(normalizedCurrency);

  let cleaned: string;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new Error(`Non-finite monetary value: ${String(input)}`);
    }
    cleaned = String(input);
  } else {
    // Strip currency symbols, spaces, ISO prefixes, and thousands commas
    const trimmed = input.trim();
    const isParenNegative = trimmed.startsWith('(') && trimmed.endsWith(')');
    const stripped = trimmed
      .replace(/^\(|\)$/g, '')
      .replace(new RegExp(`^${normalizedCurrency}\\s*`, 'i'), '')
      .replace(/[$€£¥₹,\s]/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(stripped)) {
      throw new Error(`Invalid monetary string: "${input}"`);
    }
    cleaned = isParenNegative && !stripped.startsWith('-') ? `-${stripped}` : stripped;
  }

  const dec = new Decimal(cleaned);
  const factor = new Decimal(10).pow(digits);
  const scaled = dec.mul(factor);

  if (!scaled.isInteger()) {
    throw new Error(
      `Precision overflow for ${normalizedCurrency} (${digits} decimals): "${input}"`
    );
  }

  const amountMinor = scaled.toNumber();
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error(`Amount exceeds safe integer minor-unit bounds: ${scaled.toString()}`);
  }

  if (amountMinor < 0 && !options.allowNegative) {
    throw new Error(
      `NEGATIVE_AMOUNT_BLOCKED: Monetary amount must be > 0 (received ${amountMinor} minor units; credit memos require separate workflow)`
    );
  }
  if (amountMinor === 0 && !options.allowZero) {
    throw new Error(`ZERO_AMOUNT_BLOCKED: Monetary amount must be > 0`);
  }

  return { amountMinor, currency: normalizedCurrency };
}

export function formatMinorToMajor(money: MoneyAmount, withSymbol = true): string {
  const normalizedCurrency = money.currency.trim().toUpperCase();
  const digits = getCurrencyDigits(normalizedCurrency);
  const factor = new Decimal(10).pow(digits);
  const major = new Decimal(money.amountMinor).div(factor).toFixed(digits);
  const [intPart, fracPart] = major.split('.');
  const formattedInt = (intPart ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const numeric = fracPart !== undefined ? `${formattedInt}.${fracPart}` : formattedInt;

  if (!withSymbol) {
    return numeric;
  }
  const symbolMap: Record<string, string> = {
    USD: '$',
    EUR: '€',
    GBP: '£',
    JPY: '¥',
    INR: '₹',
    CAD: 'CA$',
    AUD: 'A$'
  };
  const sym = symbolMap[normalizedCurrency];
  return sym ? `${sym}${numeric}` : `${normalizedCurrency} ${numeric}`;
}

export function assertSameCurrency(a: MoneyAmount, b: MoneyAmount, context = 'operation'): void {
  const ca = a.currency.trim().toUpperCase();
  const cb = b.currency.trim().toUpperCase();
  getCurrencyDigits(ca);
  getCurrencyDigits(cb);
  if (ca !== cb) {
    throw new Error(`CURRENCY_MISMATCH in ${context}: ${ca} !== ${cb}`);
  }
}

export function addMoney(a: MoneyAmount, b: MoneyAmount): MoneyAmount {
  assertSameCurrency(a, b, 'addMoney');
  return { amountMinor: a.amountMinor + b.amountMinor, currency: a.currency.toUpperCase() };
}

export function subtractMoney(a: MoneyAmount, b: MoneyAmount): MoneyAmount {
  assertSameCurrency(a, b, 'subtractMoney');
  return { amountMinor: a.amountMinor - b.amountMinor, currency: a.currency.toUpperCase() };
}

export function multiplyMinorByQuantity(unitPriceMinor: number, quantity: number): number {
  if (!Number.isSafeInteger(unitPriceMinor)) {
    throw new Error(`unitPriceMinor must be a safe integer: ${unitPriceMinor}`);
  }
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error(`quantity must be finite and >= 0: ${quantity}`);
  }
  const product = new Decimal(unitPriceMinor)
    .mul(new Decimal(quantity))
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber();
  if (!Number.isSafeInteger(product)) {
    throw new Error(`Line total exceeds safe integer bounds`);
  }
  return product;
}

/**
 * Deterministic invoice arithmetic checksum:
 * 1. Total must strictly be > 0 (blocks credit-memo bypass).
 * 2. Strict ISO-4217 currency equality across subtotal, tax, freight, discount, total, and every line item.
 * 3. If line items exist: each line qty * unitPrice == line.totalMinor, and sum(lines) == subtotal.
 * 4. subtotal + tax + freight - discount === total (exact integer minor-unit equality).
 */
export function verifyInvoiceChecksum(params: {
  subtotal: MoneyAmount;
  tax: MoneyAmount;
  freight?: MoneyAmount;
  discount?: MoneyAmount;
  total: MoneyAmount;
  lineItems?: InvoiceLineItem[];
}): ChecksumResult {
  const errors: string[] = [];
  const { subtotal, tax, freight, discount, total, lineItems } = params;

  try {
    getCurrencyDigits(total.currency);
    getCurrencyDigits(subtotal.currency);
    getCurrencyDigits(tax.currency);
    if (freight) getCurrencyDigits(freight.currency);
    if (discount) getCurrencyDigits(discount.currency);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : 'INVALID_CURRENCY');
    return {
      ok: false,
      computedSubtotalMinor: subtotal.amountMinor,
      computedTotalMinor: 0,
      declaredTotalMinor: total.amountMinor,
      deltaMinor: total.amountMinor,
      errors
    };
  }

  const baseCurrency = total.currency.toUpperCase();

  if (total.amountMinor <= 0) {
    errors.push('TOTAL_MUST_BE_POSITIVE: Credit memos or zero-amount invoices cannot pass standard AP payout checks.');
  }
  if (subtotal.amountMinor < 0) {
    errors.push('SUBTOTAL_NEGATIVE');
  }
  if (tax.amountMinor < 0) {
    errors.push('TAX_NEGATIVE');
  }
  if (freight && freight.amountMinor < 0) {
    errors.push('FREIGHT_NEGATIVE');
  }
  if (discount && discount.amountMinor < 0) {
    errors.push('DISCOUNT_NEGATIVE');
  }

  const components: Array<[string, MoneyAmount]> = [
    ['subtotal', subtotal],
    ['tax', tax],
    ...(freight ? ([['freight', freight]] as Array<[string, MoneyAmount]>) : []),
    ...(discount ? ([['discount', discount]] as Array<[string, MoneyAmount]>) : [])
  ];
  for (const [label, comp] of components) {
    if (comp.currency.toUpperCase() !== baseCurrency) {
      errors.push(`CURRENCY_MISMATCH: ${label} (${comp.currency}) !== total (${baseCurrency})`);
    }
  }

  let computedSubtotalMinor = subtotal.amountMinor;
  if (lineItems && lineItems.length > 0) {
    let lineSum = 0;
    for (const item of lineItems) {
      if (item.currency.toUpperCase() !== baseCurrency) {
        errors.push(`LINE_CURRENCY_MISMATCH: line ${item.lineId} (${item.currency}) !== ${baseCurrency}`);
      }
      if (item.unitPriceMinor < 0 || item.quantity <= 0 || item.totalMinor < 0) {
        errors.push(`LINE_INVALID_SIGN: line ${item.lineId}`);
      } else {
        const expectedLineTotal = multiplyMinorByQuantity(item.unitPriceMinor, item.quantity);
        if (expectedLineTotal !== item.totalMinor) {
          errors.push(
            `LINE_MATH_MISMATCH: line ${item.lineId} (${item.quantity} x ${item.unitPriceMinor} = ${expectedLineTotal} !== ${item.totalMinor})`
          );
        }
      }
      lineSum += item.totalMinor;
    }
    computedSubtotalMinor = lineSum;
    if (lineSum !== subtotal.amountMinor) {
      errors.push(`SUBTOTAL_LINE_SUM_MISMATCH: lines sum (${lineSum}) !== subtotal (${subtotal.amountMinor})`);
    }
  }

  const freightMinor = freight?.amountMinor ?? 0;
  const discountMinor = discount?.amountMinor ?? 0;
  const computedTotalMinor = subtotal.amountMinor + tax.amountMinor + freightMinor - discountMinor;
  const deltaMinor = total.amountMinor - computedTotalMinor;

  if (deltaMinor !== 0) {
    errors.push(
      `CHECKSUM_MISMATCH: subtotal(${subtotal.amountMinor}) + tax(${tax.amountMinor}) + freight(${freightMinor}) - discount(${discountMinor}) = ${computedTotalMinor} !== total(${total.amountMinor})`
    );
  }

  return {
    ok: errors.length === 0,
    computedSubtotalMinor,
    computedTotalMinor,
    declaredTotalMinor: total.amountMinor,
    deltaMinor,
    errors
  };
}
