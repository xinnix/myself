/**
 * M5 复购经营话术草稿（确定性模板，不调 LLM、不编造权益）。
 * 系统只起草，店员本人确认后在企微/微信手动发送，系统不自动发送任何消息。
 */

export function fmtYuan(fen: number): string {
  const yuan = fen / 100;
  return `¥${Number.isInteger(yuan) ? yuan : yuan.toFixed(2)}`;
}

export function customerDisplayName(opts: {
  customerName?: string | null;
  userName?: string | null;
  contactName?: string | null;
  phone?: string | null;
}): string {
  const name = opts.customerName || opts.userName || opts.contactName || opts.phone;
  return name?.trim() || '';
}

export function buildArrivalDraft(input: {
  customerName?: string | null;
  productName: string;
  color: string;
  size: string;
  storeName: string;
}): string {
  const prefix = input.customerName?.trim() ? `${input.customerName.trim()}，` : '您好，';
  return `${prefix}您登记的「${input.productName}」${input.color}/${input.size} 已在${input.storeName}到货，方便时可以来试穿，或回复我为您留货。`;
}

export function buildNewArrivalDraft(input: {
  customerName?: string | null;
  productName: string;
  sizes: string[];
  priceFen: number;
}): string {
  const prefix = input.customerName?.trim() ? `${input.customerName.trim()}，` : '您好，';
  const sizeText = input.sizes.length ? `有您的 ${input.sizes.join('/')} 码，` : '';
  const priceText = input.priceFen > 0 ? `售价 ${fmtYuan(input.priceFen)}，` : '';
  return `${prefix}新款「${input.productName}」到店了，${sizeText}${priceText}有兴趣可以来看看，需要我帮您留码随时说。`;
}

export function buildRecallDraft(input: {
  customerName?: string | null;
  lastProductName?: string | null;
  daysSinceLast: number;
}): string {
  const prefix = input.customerName?.trim() ? `${input.customerName.trim()}，` : '您好，';
  const productText = input.lastProductName
    ? `您上次买的「${input.lastProductName}」穿着还合适吗？`
    : '好久没见，';
  return `${prefix}${productText}最近店里到了些适合当季的新款，有空可以来看看；不打扰您，需要的话随时找我。`;
}

/** 替换换季草稿模板中的 {{var}}；未命中保持原样，空值给空串 */
export function renderOutreachTemplate(
  template: string,
  vars: Record<string, string | null | undefined>,
): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, key: string) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}
