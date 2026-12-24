import { BOT_COUPON_GROUP, BOT_SOURCE } from './leads/fromSheet';
import { israelDayStart } from './sheet/parse';
import type { Botcast, BotcastMessage, Lead, LeadsFile, MailingPurchase, MailingWave, Purchase } from './leads/types';

export interface Range {
  /** כולל, או null = מההתחלה */
  from: Date | null;
  /** לא כולל, או null = עד הסוף */
  to: Date | null;
}

const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });

/** "2026-10-19" לפי שעון ישראל */
export function dayKey(iso: string | Date): string {
  return ymd.format(typeof iso === 'string' ? new Date(iso) : iso);
}

/** "2026-10" לפי שעון ישראל */
export function monthKey(iso: string | Date): string {
  return dayKey(iso).slice(0, 7);
}

/** התאריך בתוך הטווח */
export function inside(iso: string, range: Range): boolean {
  const t = new Date(iso).getTime();
  return (!range.from || t >= range.from.getTime()) && (!range.to || t < range.to.getTime());
}

// ---------- לידים עם הרכישות שלהם ----------

/** ליד עם המיקום שלו בקובץ וסיכום הרכישות שלו, כדי שסינון לא יאבד את הקשר לרכישות. */
export interface LeadX extends Lead {
  i: number;
  /** כמה רכישות יש לו בלשונית הרכישות (כולל בלי סכום) */
  purchases: number;
  /** כמה שילם בסך הכול */
  spent: number;
  /** הרכישה הראשונה שלו בלשונית הרכישות (בלי רכישה משורת ליד, שאין לה תאריך אמיתי) */
  firstBuy: string | null;
  /** קנה באתר בלי לעבור בבוט: הליד נוצר עד 10 דקות לפני הרכישה הראשונה, או אחריה */
  siteBuyer: boolean;
}

/**
 * ליד שנוצר בלשונית הלידים ברגע הרכישה (עד 10 דקות לפני הרכישה הראשונה, או אחריה) הוא קונה מהאתר שלא עבר בבוט.
 * הוא לא נכנס למשפך ולאחוז ההמרה, ונספר בנפרד (הנחיית המנהל, 1/11/2026).
 */
export const SITE_BUY_MINUTES = 10;

export function annotate(file: LeadsFile): LeadX[] {
  const leads: LeadX[] = file.leads.map((l, i) => ({ ...l, i, purchases: 0, spent: 0, firstBuy: null, siteBuyer: false }));
  for (const p of file.purchases) {
    if (p.lead === null) continue;
    const l = leads[p.lead];
    if (!l) continue;
    l.purchases++;
    l.spent += p.amount ?? 0;
    if (!p.fromLead && (l.firstBuy === null || p.at < l.firstBuy)) l.firstBuy = p.at;
  }
  for (const l of leads) {
    if (l.firstBuy === null) continue;
    const entry = new Date(l.firstAt ?? l.at).getTime();
    l.siteBuyer = entry >= new Date(l.firstBuy).getTime() - SITE_BUY_MINUTES * 60_000;
  }
  return leads;
}

/** הלידים של המשפך ושל אחוז ההמרה: בלי מי שקנה באתר בלי לעבור בבוט */
export function botLeads<T extends LeadX>(leads: T[]): T[] {
  return leads.filter((l) => !l.siteBuyer);
}

export function inRange<T extends { at: string }>(items: T[], range: Range): T[] {
  return items.filter((x) => inside(x.at, range));
}

// ---------- הגדרות ----------

/** התחיל שיחה, טכנית: ענה לצ'אטבוט, עמודה I. n8n מסמן אותה ברגע שהלקוח שלח הודעה כלשהי (החלטת המנהל, #16). */
export function startedJourney(l: Lead): boolean {
  return l.answered;
}

/** שיחה אמיתית, לפי סוכן ה-AI שקורא את השיחות: עמודה BD "התחיל שיחה" = כן (#20). */
export function realConversation(l: Lead): boolean {
  return l.aiConversation === 'yes';
}

/** הסוכן כבר קרא את השיחה: עמודה BD מלאה, כן או לא (#20). */
export function aiAnalyzed(l: Lead): boolean {
  return l.aiConversation !== null;
}

/**
 * התחיל שאלון: עמודה K, "שלב בשאלון", מלאה (#16).
 * בנתונים עמודה K ריקה אצל רוב מי שסיים את השאלון, ולכן נחשב גם מי שעמודה L שלו started, finished או converted.
 */
export function startedQuestionnaire(l: Lead): boolean {
  return l.step !== null || l.qStatus === 'started' || finishedQuestionnaire(l);
}

/** סיים שאלון: עמודה L, finished או converted (#16). */
export function finishedQuestionnaire(l: Lead): boolean {
  return l.qStatus === 'finished' || l.qStatus === 'converted';
}

export const PASSED = 'עבר';
export const FAILED = 'לא עבר';
export const ACTIVE = 'לקוח פעיל';

/** "אופן שיחה" (עמודה BE): הסוכן כותב מכירתית או שירותית (החלטת המנהל, 20/10). איות ישן (מכירתי, שירותי) מאוחד. */
export const MODE_SALES = 'מכירתית';
export const MODE_SERVICE = 'שירותית';
export const UNSET = 'לא סווג';

export function normalizeMode(m: string | null): string | null {
  if (!m) return null;
  const t = m.replace(/\s+/g, ' ').trim();
  if (t === '') return null;
  if (/^מכירת/.test(t)) return MODE_SALES;
  if (/^שירות/.test(t)) return MODE_SERVICE;
  return t;
}

export function salesConversation(l: Lead): boolean {
  return normalizeMode(l.mode) === MODE_SALES;
}

/**
 * רכישה של הבוט: בעמודה "של הבוט" בלשונית "רכישות" כתוב "כן" (החלטת המנהל, 29/10/2026).
 * את ההכרעה כותב הסוכן של המנהל בסריקת הלילה. הדשבורד לא מחשב אותה. כל ערך אחר, כולל ריק, הוא לא של הבוט.
 */
export function byBot(p: Purchase): boolean {
  return p.bot === 'yes';
}

/** עוד לא הוכרע: תא ריק, עמודה שלא קיימת, או רכישה שנלקחה משורת ליד. */
export function undecided(p: Purchase): boolean {
  return p.bot === null;
}

// ---------- מספרי מפתח ----------

export interface Summary {
  /** כל הלידים בטווח (אנשים) */
  people: number;
  /** לידים בלי מי שקנה באתר בלי לעבור בבוט: הבסיס של המשפך ושל אחוז ההמרה */
  leads: number;
  /** קנו באתר בלי לעבור בבוט */
  siteBuyers: number;
  startedJourney: number;
  /** כמה שיחות הסוכן כבר קרא */
  aiAnalyzed: number;
  /** מתוכן, שיחה אמיתית */
  realConversations: number;
  /** מתוכן, שיחה מכירתית */
  salesConversations: number;
  /** רכישות בטווח (לפי תאריך הרכישה) */
  purchases: number;
  /** קונים שונים בטווח */
  buyers: number;
  /** סך הכול שולם בטווח */
  totalPaid: number;
  /** עסקה ממוצעת: רק רכישות עם סכום (החלטת המנהל, 29/10) */
  avgDeal: number | null;
  /** לידים בטווח שרכשו אי פעם (בלי מי שקנה באתר) */
  leadsWhoBought: number;
}

export function summarize(all: LeadX[], purchases: Purchase[]): Summary {
  const paid = purchases.filter((p) => (p.amount ?? 0) > 0);
  const total = paid.reduce((s, p) => s + p.amount!, 0);
  const leads = botLeads(all);
  return {
    people: all.length,
    leads: leads.length,
    siteBuyers: all.length - leads.length,
    startedJourney: leads.filter(startedJourney).length,
    aiAnalyzed: leads.filter(aiAnalyzed).length,
    realConversations: leads.filter(realConversation).length,
    salesConversations: leads.filter(salesConversation).length,
    purchases: purchases.length,
    buyers: buyersOf(purchases),
    totalPaid: total,
    avgDeal: paid.length ? total / paid.length : null,
    leadsWhoBought: leads.filter((l) => l.purchases > 0).length,
  };
}

/** קונים שונים: קודים מזהים שונים (המספר הסידורי של הקונה), כולל קונים שלא נמצאים בלשונית הלידים (31/10/2026) */
export function buyersOf(purchases: { buyer: number }[]): number {
  return new Set(purchases.map((p) => p.buyer)).size;
}

/** משפך: ליד, שיחה, שאלון, רכישה */
export interface Funnel {
  leads: number;
  started: number;
  startedQ: number;
  finishedQ: number;
  bought: number;
}

/**
 * המשפך, בלי מי שקנה באתר בלי לעבור בבוט. כל שלב סופר רק מי שעבר גם את כל השלבים שלפניו, כך שאף שלב לא גדול
 * מהקודם: "רכשו" = מי שהתחיל שיחה, התחיל וסיים שאלון, ורכש (הנחיית המנהל, 1/11/2026).
 */
export function funnel(all: LeadX[]): Funnel {
  const leads = botLeads(all);
  const started = leads.filter(startedJourney);
  const startedQ = started.filter(startedQuestionnaire);
  const finishedQ = startedQ.filter(finishedQuestionnaire);
  return {
    leads: leads.length,
    started: started.length,
    startedQ: startedQ.length,
    finishedQ: finishedQ.length,
    bought: finishedQ.filter((l) => l.purchases > 0).length,
  };
}

/** כמה הסירו את עצמם, לפי תאריך ההסרה (ולא לפי תאריך הכניסה). */
export function removedIn(all: Lead[], range: Range): number {
  return all.filter((l) => l.removedAt && inside(l.removedAt, range)).length;
}

// ---------- מבחנים ----------

/** עשה מבחן: יש תוצאה (עבר או לא עבר), או שיש שם מבחן והסטטוס נדרס ל"לקוח פעיל" אחרי רכישה. */
export function didExam(l: Lead): boolean {
  return l.status === PASSED || l.status === FAILED || (l.test !== null && l.status === ACTIVE);
}

export interface ExamSummary {
  did: number;
  passed: number;
  failed: number;
  /** יש שם מבחן אבל התוצאה נדרסה על ידי "לקוח פעיל" */
  overwritten: number;
  passRate: number | null;
  /** עברו ורכשו אחר כך */
  passedAndBought: number;
}

export function examSummary(leads: LeadX[]): ExamSummary {
  const passed = leads.filter((l) => l.status === PASSED);
  const failed = leads.filter((l) => l.status === FAILED).length;
  const overwritten = leads.filter((l) => l.test !== null && l.status === ACTIVE).length;
  return {
    did: passed.length + failed + overwritten,
    passed: passed.length,
    failed,
    overwritten,
    passRate: passed.length + failed ? passed.length / (passed.length + failed) : null,
    passedAndBought: passed.filter((l) => l.purchases > 0).length,
  };
}

export interface PassFailRow {
  name: string;
  passed: number;
  failed: number;
  /** כולל מי שהתוצאה שלו נדרסה */
  total: number;
  passRate: number | null;
}

function passFailRows(leads: Lead[], keyOf: (l: Lead) => string | null, order?: string[]): PassFailRow[] {
  const m = new Map<string, PassFailRow>();
  for (const l of leads) {
    if (!didExam(l)) continue;
    const k = keyOf(l);
    if (!k) continue;
    const r = m.get(k) ?? { name: k, passed: 0, failed: 0, total: 0, passRate: null };
    r.total++;
    if (l.status === PASSED) r.passed++;
    if (l.status === FAILED) r.failed++;
    m.set(k, r);
  }
  const rows = [...m.values()].map((r) => ({ ...r, passRate: r.passed + r.failed ? r.passed / (r.passed + r.failed) : null }));
  if (order) return rows.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name) || b.total - a.total);
  return rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** משפחת המבחן, לפי השם. */
export function testFamily(name: string): string {
  const n = name.toLowerCase();
  if (/one step assessment/.test(n)) return 'One Step Assessment';
  if (/one step access/.test(n)) return 'One Step Access';
  if (/one step funded/.test(n)) return 'One Step Funded';
  if (/express|instant/.test(n)) return 'Express / Instant';
  if (/freedom/.test(n)) return 'Freedom';
  if (/adventure/.test(n)) return 'Adventure';
  if (/lightning/.test(n)) return 'Lightning';
  if (/two step|2 step/.test(n)) return 'Two Step';
  if (/crypto/.test(n)) return 'Crypto';
  return 'אחר';
}

/** גודל החשבון, "100K" */
export function accountSize(name: string): string | null {
  const m = name.match(/(\d+)\s*k\b/i);
  return m ? `${m[1]}K` : null;
}

export function platformOf(name: string): string {
  if (/trade\s*r?locker/i.test(name)) return 'TradeLocker';
  if (/mt5/i.test(name)) return 'MT5';
  if (/bybit/i.test(name)) return 'Bybit';
  return 'לא צוין';
}

export function examsByFamily(leads: Lead[]): PassFailRow[] {
  return passFailRows(leads, (l) => (l.test ? testFamily(l.test) : null));
}

const SIZE_ORDER = ['2K', '5K', '10K', '20K', '50K', '100K', '200K', '500K'];
export function examsBySize(leads: Lead[]): PassFailRow[] {
  return passFailRows(leads, (l) => (l.test ? accountSize(l.test) : null), SIZE_ORDER).sort((a, b) => {
    const ia = SIZE_ORDER.indexOf(a.name);
    const ib = SIZE_ORDER.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
}

export function examsByPlatform(leads: Lead[]): PassFailRow[] {
  return passFailRows(leads, (l) => (l.test ? platformOf(l.test) : null));
}

/** כל מבחן בנפרד */
export function testStats(leads: Lead[]): PassFailRow[] {
  return passFailRows(leads, (l) => l.test);
}

/** תוצאה: עבר או לא עבר, לפי תאריך הכניסה של הליד */
export function passFailOverTime(leads: Lead[], b: Bucket): { key: string; passed: number; failed: number }[] {
  return timeSeries(leads.filter(didExam), (l) => l.at, b, 2, (l) => [l.status === PASSED ? 1 : 0, l.status === FAILED ? 1 : 0])
    .map(({ key, values: [passed, failed] }) => ({ key, passed, failed }));
}

// ---------- רכישות ----------

export interface PurchaseSummary {
  purchases: number;
  buyers: number;
  /** קונים עם יותר מרכישה אחת */
  repeatBuyers: number;
  totalPaid: number;
  avgDeal: number | null;
  /** רכישות בלי סכום (נספרות, לא נסכמות) */
  noAmount: number;
  /** "של הבוט" = כן */
  bot: { purchases: number; paid: number };
  /** כל השאר: לא, ערך אחר, ועוד לא הוכרעו */
  other: { purchases: number; paid: number };
  /** מתוך other: עוד לא הוכרעו (ריק) */
  undecided: { purchases: number; paid: number };
}

export function purchaseSummary(purchases: Purchase[]): PurchaseSummary {
  const sum = (ps: Purchase[]) => ps.reduce((s, p) => s + (p.amount ?? 0), 0);
  const paid = purchases.filter((p) => (p.amount ?? 0) > 0);
  const bot = purchases.filter(byBot);
  const other = purchases.filter((p) => !byBot(p));
  const open = purchases.filter(undecided);
  const perLead = new Map<number, number>();
  for (const p of purchases) if (p.lead !== null) perLead.set(p.lead, (perLead.get(p.lead) ?? 0) + 1);
  return {
    purchases: purchases.length,
    buyers: buyersOf(purchases),
    repeatBuyers: [...perLead.values()].filter((n) => n > 1).length,
    totalPaid: sum(paid),
    avgDeal: paid.length ? sum(paid) / paid.length : null,
    noAmount: purchases.length - paid.length,
    bot: { purchases: bot.length, paid: sum(bot) },
    other: { purchases: other.length, paid: sum(other) },
    undecided: { purchases: open.length, paid: sum(open) },
  };
}

export const NO_PRODUCT = 'לא צוין';
/** עד 20/10/2026 שם המוצר לא נרשם בלשונית הרכישות (הנחיית המנהל 3/11/2026, #27) */
export const NAMES_FROM = '2026-10-20';
export const BEFORE_NAMES = 'לפני 20/10 (בלי שם מוצר)';

/** השם לרכישה בלי שם מוצר: לפני 20/10 זה פער ידוע בנתונים, אחרי זה "לא צוין" */
export function noProductLabel(at: string): string {
  return at < israelDayStart(NAMES_FROM).toISOString() ? BEFORE_NAMES : NO_PRODUCT;
}

/** משפחת המוצר, לפי השם. */
export function productFamily(name: string | null): string {
  if (!name) return NO_PRODUCT;
  const n = name.toLowerCase();
  if (/activation/.test(n)) return ACTIVATION;
  if (/lightning pro/.test(n)) return 'Lightning Pro';
  if (/lightning access/.test(n)) return 'Lightning Access';
  if (/lightning/.test(n)) return 'Lightning challenge';
  if (/one step assessment/.test(n)) return 'One Step Assessment';
  if (/one step access/.test(n)) return 'One Step Access';
  if (/one step funded/.test(n)) return 'One Step Funded';
  if (/express|instant/.test(n)) return 'Instant / Express';
  if (/freedom/.test(n)) return 'Freedom';
  if (/adventure/.test(n)) return 'Adventure';
  if (/two step|2 step/.test(n)) return 'Two Step';
  if (/crypto/.test(n)) return 'Crypto';
  if (/challenge/.test(n)) return 'Challenge';
  return 'אחר';
}

/**
 * דמי הפעלה: תשלום אחרי מעבר אתגר כדי לפתוח את החשבון הממומן (הנחיית המנהל, 31/10/2026).
 * מוצר שמכיל "activation", או רכישה בלי שם מוצר באחד הסכומים האלה.
 */
export const ACTIVATION_AMOUNTS = [109, 139, 169, 249, 259, 349, 399];
export const ACTIVATION = 'דמי הפעלה (activation fee)';

export function isActivation(p: { product: string | null; amount: number | null }): boolean {
  if (p.product) return /activation/i.test(p.product);
  return p.amount !== null && ACTIVATION_AMOUNTS.includes(p.amount);
}

/** סוג המוצר של רכישה: כמו productFamily, ודמי הפעלה גם כששם המוצר לא נרשם */
export function purchaseFamily(p: Purchase): string {
  if (isActivation(p)) return ACTIVATION;
  return p.product === null ? noProductLabel(p.at) : productFamily(p.product);
}

export interface ProductStat {
  name: string;
  count: number;
  revenue: number;
  avg: number | null;
  min: number | null;
  max: number | null;
  /** מתוכן של הבוט */
  bot: number;
}

export function productStats(ps: Purchase[], nameOf: (p: Purchase) => string = (p) => p.product ?? noProductLabel(p.at)): ProductStat[] {
  const by = new Map<string, { amounts: number[]; count: number; bot: number }>();
  for (const p of ps) {
    const n = nameOf(p);
    const s = by.get(n) ?? { amounts: [], count: 0, bot: 0 };
    s.count++;
    if (byBot(p)) s.bot++;
    if (p.amount && p.amount > 0) s.amounts.push(p.amount);
    by.set(n, s);
  }
  return [...by.entries()]
    .map(([name, s]) => {
      const revenue = s.amounts.reduce((x, y) => x + y, 0);
      return {
        name, count: s.count, revenue, bot: s.bot,
        avg: s.amounts.length ? revenue / s.amounts.length : null,
        min: s.amounts.length ? Math.min(...s.amounts) : null,
        max: s.amounts.length ? Math.max(...s.amounts) : null,
      };
    })
    .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
}

/** רכישות לפי מקור ה-utm של הרכישה עצמה */
export function purchaseSources(ps: Purchase[]): ProductStat[] {
  return productStats(ps, (p) => p.sourceGroup ?? (p.fromLead ? 'מלשונית הלידים' : NO_PRODUCT));
}

/** קמפיין של רכישה: utm_campaign של הרכישה (עמודה P), ואם הוא ריק, של הליד (עמודה BH) */
export function campaignOf(p: Purchase, leads: Lead[]): string | null {
  return p.campaign ?? (p.lead !== null ? (leads[p.lead]?.campaign ?? null) : null);
}

/**
 * "קמפיינים מובילים": רק utm_campaign של הרכישה עצמה (עמודה P), בלי לרשת את הקמפיין של האדם.
 * רכישה בלי P נספרת תחת NO_CAMPAIGN (הנחיית המנהל, 1/11/2026).
 */
export const NO_CAMPAIGN = 'בלי קמפיין';

export function campaigns(ps: Purchase[]): ProductStat[] {
  return productStats(ps, (p) => p.campaign ?? NO_CAMPAIGN);
}

/** שם קריא לקמפיין: google_ads_<מספר>, google_ads, ומזהה מספרי ארוך של Meta */
export function campaignLabel(name: string): string {
  const g = name.match(/^google_ads_(\d+)$/i);
  if (g) return `Google Ads · קמפיין ${g[1]}`;
  if (/^google_ads$/i.test(name)) return 'Google Ads · קמפיין לא ידוע';
  if (/^\d{15,}$/.test(name)) return `Meta · ${name}`;
  return name;
}

// ---------- מקור הגעה ----------

export interface SourceRow {
  name: string;
  leads: number;
  started: number;
  bought: number;
  spent: number;
}

export function sourceRows(leads: LeadX[], keyOf: (l: Lead) => string | null = (l) => l.sourceGroup): SourceRow[] {
  const m = new Map<string, SourceRow>();
  for (const l of leads) {
    const k = keyOf(l) ?? NO_PRODUCT;
    const r = m.get(k) ?? { name: k, leads: 0, started: 0, bought: 0, spent: 0 };
    r.leads++;
    if (startedJourney(l)) r.started++;
    if (l.purchases > 0) r.bought++;
    r.spent += l.spent;
    m.set(k, r);
  }
  return [...m.values()].sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name));
}

// ---------- זמן ----------

export type Bucket = 'day' | 'week' | 'month';

/** "2026-10-19" + n ימים */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** המפתח של התקופה: יום "2026-10-19", שבוע לפי יום ראשון שלו "2026-10-18", חודש "2026-10". שעון ישראל. */
export function bucketOf(iso: string, b: Bucket): string {
  const d = dayKey(iso);
  if (b === 'day') return d;
  if (b === 'month') return d.slice(0, 7);
  return addDays(d, -new Date(`${d}T12:00:00Z`).getUTCDay());
}

function nextBucket(key: string, b: Bucket): string {
  if (b === 'day') return addDays(key, 1);
  if (b === 'week') return addDays(key, 7);
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** יחידת הזמן שמתאימה לטווח: עד חודשיים לפי יום, עד חצי שנה לפי שבוע, מעבר לזה לפי חודש. */
export function autoBucket(items: { at: string }[]): Bucket {
  if (!items.length) return 'day';
  const days = items.map((l) => dayKey(l.at)).sort();
  const span = (new Date(`${days[days.length - 1]}T12:00:00Z`).getTime() - new Date(`${days[0]}T12:00:00Z`).getTime()) / 86_400_000 + 1;
  return span <= 62 ? 'day' : span <= 182 ? 'week' : 'month';
}

/**
 * סדרה לאורך זמן, כולל תקופות בלי נתונים (באפס), מהראשונה לאחרונה.
 * values מחזיר מערך באורך width: כמה להוסיף לכל סדרה עבור הפריט.
 */
export function timeSeries<T>(items: T[], at: (x: T) => string, b: Bucket, width: number, values: (x: T) => number[]): { key: string; values: number[] }[] {
  if (!items.length) return [];
  const m = new Map<string, number[]>();
  for (const x of items) {
    const k = bucketOf(at(x), b);
    const v = m.get(k) ?? new Array<number>(width).fill(0);
    values(x).forEach((n, i) => (v[i] += n));
    m.set(k, v);
  }
  const keys = [...m.keys()].sort();
  const out: { key: string; values: number[] }[] = [];
  for (let k = keys[0]; ; k = nextBucket(k, b)) {
    out.push({ key: k, values: m.get(k) ?? new Array<number>(width).fill(0) });
    if (k >= keys[keys.length - 1]) break;
  }
  return out;
}

export interface Matrix {
  /** עמודות: חודשים, מהישן לחדש */
  months: string[];
  /** שורות: שמות, מהנפוץ לנדיר */
  rows: { name: string; total: number; byMonth: number[] }[];
  monthTotals: number[];
}

/** טבלה של שם מול חודש, עם ספירות מדויקות. */
export function matrixByMonth<T>(items: T[], name: (x: T) => string | null, at: (x: T) => string): Matrix {
  const months = [...new Set(items.map((x) => monthKey(at(x))))].sort();
  const mi = new Map(months.map((m, i) => [m, i]));
  const rows = new Map<string, number[]>();
  for (const x of items) {
    const n = name(x);
    if (!n) continue;
    const r = rows.get(n) ?? new Array<number>(months.length).fill(0);
    r[mi.get(monthKey(at(x)))!]++;
    rows.set(n, r);
  }
  const list = [...rows.entries()]
    .map(([n, byMonth]) => ({ name: n, total: byMonth.reduce((s, v) => s + v, 0), byMonth }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const monthTotals = months.map((_, i) => list.reduce((s, r) => s + r.byMonth[i], 0));
  return { months, rows: list, monthTotals };
}

/** ספירה לפי ערך, מהנפוץ לנדיר. */
export function countBy<T>(items: T[], key: (x: T) => string | null): { name: string; count: number }[] {
  const m = new Map<string, number>();
  for (const x of items) {
    const k = key(x);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ---------- רכישות לפי "של הבוט" ו"סיבה" (הנחיית המנהל, 31/10/2026) ----------

/** yes = "של הבוט" הוא "כן"; no = ערך אחר; open = ריק, כלומר עוד לא הוכרע */
export type BotSide = 'yes' | 'no' | 'open';
export const BOT_SIDES: BotSide[] = ['yes', 'no', 'open'];
export const SIDE_LABEL: Record<BotSide, string> = { yes: 'של הבוט', no: 'לא של הבוט', open: 'עוד לא הוכרעו' };
export const UNDECIDED = 'עוד לא הוכרע';
export const NO_REASON = 'בלי סיבה';

export function botSide(p: { bot: 'yes' | 'no' | null }): BotSide {
  return p.bot === 'yes' ? 'yes' : p.bot === 'no' ? 'no' : 'open';
}

function paidSum(ps: { amount: number | null }[]): number {
  return ps.reduce((s, p) => s + (p.amount && p.amount > 0 ? p.amount : 0), 0);
}

export interface BuyRow {
  purchases: number;
  paid: number;
  buyers: number;
  perBuyer: number | null;
  paidPerBuyer: number | null;
  /** רק רכישות עם סכום (החלטת המנהל, 29/10) */
  avgDeal: number | null;
}

export function buyRow(ps: Purchase[]): BuyRow {
  const paid = paidSum(ps);
  const withAmount = ps.filter((p) => (p.amount ?? 0) > 0).length;
  const buyers = buyersOf(ps);
  return {
    purchases: ps.length, paid, buyers,
    perBuyer: buyers ? ps.length / buyers : null,
    paidPerBuyer: buyers ? paid / buyers : null,
    avgDeal: withAmount ? paid / withAmount : null,
  };
}

export interface BotBreakdown {
  all: BuyRow;
  yes: BuyRow;
  no: BuyRow;
  open: BuyRow;
  /** החלק של הבוט: מהכמות ומהסכום */
  share: { purchases: number | null; paid: number | null };
}

export function botBreakdown(ps: Purchase[]): BotBreakdown {
  const all = buyRow(ps);
  const yes = buyRow(ps.filter((p) => botSide(p) === 'yes'));
  return {
    all, yes,
    no: buyRow(ps.filter((p) => botSide(p) === 'no')),
    open: buyRow(ps.filter((p) => botSide(p) === 'open')),
    share: { purchases: all.purchases ? yes.purchases / all.purchases : null, paid: all.paid ? yes.paid / all.paid : null },
  };
}

/** סדרה לאורך זמן: [של הבוט, לא, עוד לא הוכרע], בכמות או בסכום */
export function botSeries(ps: Purchase[], b: Bucket, measure: 'count' | 'money'): { key: string; values: number[] }[] {
  return timeSeries(ps, (p) => p.at, b, 3, (p) => {
    const v = measure === 'money' ? (p.amount && p.amount > 0 ? p.amount : 0) : 1;
    const side = botSide(p);
    return [side === 'yes' ? v : 0, side === 'no' ? v : 0, side === 'open' ? v : 0];
  });
}

export interface ReasonRow {
  name: string;
  /** הצד של רוב הרכישות בשורה */
  side: BotSide;
  yes: number;
  no: number;
  open: number;
  purchases: number;
  paid: number;
  buyers: number;
}

/** השם של "סיבה" לתצוגה: ריק בלי הכרעה = "עוד לא הוכרע"; ריק עם הכרעה = "בלי סיבה" */
export function reasonOf(p: { reason: string | null; bot: 'yes' | 'no' | null }): string {
  return p.reason ?? (p.bot === null ? UNDECIDED : NO_REASON);
}

/** פילוח לפי "סיבה": קודם הסיבות של "כן", אחר כך של "לא", ובסוף מה שעוד לא הוכרע; בכל קבוצה מהגדולה לקטנה */
export function byReason(ps: Purchase[]): ReasonRow[] {
  const m = new Map<string, Purchase[]>();
  for (const p of ps) {
    const k = reasonOf(p);
    const g = m.get(k);
    if (g) g.push(p);
    else m.set(k, [p]);
  }
  const order: Record<BotSide, number> = { yes: 0, no: 1, open: 2 };
  return [...m.entries()]
    .map(([name, g]) => {
      const yes = g.filter((p) => botSide(p) === 'yes').length;
      const no = g.filter((p) => botSide(p) === 'no').length;
      const open = g.length - yes - no;
      const side: BotSide = open >= yes && open >= no ? 'open' : yes >= no ? 'yes' : 'no';
      return { name, side, yes, no, open, purchases: g.length, paid: paidSum(g), buyers: buyersOf(g) };
    })
    .sort((a, b) => order[a.side] - order[b.side] || b.purchases - a.purchases || a.name.localeCompare(b.name));
}

/** כמה רכישות לכל קונה: 1, 2, 3, 4, 5 ומעלה. בנפרד לרכישות של הבוט ולכל השאר */
export const REPEAT_BUCKETS = ['1', '2', '3', '4', '5+'];

export function repeatBuyers(ps: Purchase[]): { name: string; bot: number; other: number }[] {
  const count = (xs: Purchase[]) => {
    const per = new Map<number, number>();
    for (const p of xs) per.set(p.buyer, (per.get(p.buyer) ?? 0) + 1);
    const out = REPEAT_BUCKETS.map(() => 0);
    for (const n of per.values()) out[Math.min(n, 5) - 1]++;
    return out;
  };
  const bot = count(ps.filter((p) => botSide(p) === 'yes'));
  const other = count(ps.filter((p) => botSide(p) !== 'yes'));
  return REPEAT_BUCKETS.map((name, i) => ({ name, bot: bot[i], other: other[i] }));
}

/** שורה ברשימה נפתחת: בלי שם, טלפון, קוד מזהה או קישור */
export interface BuyItem {
  at: string;
  product: string | null;
  amount: number | null;
  reason: string;
  side: BotSide;
  campaign: string | null;
}

/** הרשימה, מהחדש לישן */
export function buyItems(ps: Purchase[], leads: Lead[]): BuyItem[] {
  return ps
    .map((p) => ({ at: p.at, product: p.product, amount: p.amount, reason: reasonOf(p), side: botSide(p), campaign: campaignOf(p, leads) }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** פער בנתונים: היום הראשון בלשונית הרכישות, וימים בלי אף שורה בין הראשון לאחרון */
export function purchaseGaps(ps: Purchase[]): { first: string | null; missing: string[] } {
  const days = new Set(ps.filter((p) => !p.fromLead).map((p) => dayKey(p.at)));
  if (!days.size) return { first: null, missing: [] };
  const sorted = [...days].sort();
  const missing: string[] = [];
  for (let d = sorted[0]; d < sorted[sorted.length - 1]; d = addDays(d, 1)) if (!days.has(d)) missing.push(d);
  return { first: sorted[0], missing };
}

// ---------- קופונים (הנחיית המנהל, 31/10/2026) ----------

export { BOT_COUPON_GROUP };
/** הקופון של האתר להאלווין */
export const SPOOKY = 'SPOOKY';

/**
 * רכישה עם הקופון האישי של הבוט: בעמודה "קופון מהרכישה" יש קוד PTB- ו-10 תווים. אותה ספירה בכרטיס ובטבלת הקודים
 * (הנחיית המנהל, 1/11/2026). רכישה עם קופון כזה יכולה לקבל "סיבה" אחרת, למשל שיחה מכירתית שהייתה לפני.
 */
export function usedBotCoupon(p: { coupon: string | null }): boolean {
  return p.coupon === BOT_COUPON_GROUP;
}

export interface CouponRow {
  name: string;
  purchases: number;
  paid: number;
  /** מתוכן "של הבוט" = כן */
  bot: number;
}

/** קודים ברכישות, בלי רכישות בלי קופון. by: לפי כמות או לפי סכום */
export function couponRows(ps: { coupon: string | null; amount: number | null; bot: 'yes' | 'no' | null }[], by: 'count' | 'money' = 'count'): CouponRow[] {
  const m = new Map<string, CouponRow>();
  for (const p of ps) {
    if (!p.coupon) continue;
    const r = m.get(p.coupon) ?? { name: p.coupon, purchases: 0, paid: 0, bot: 0 };
    r.purchases++;
    r.paid += p.amount && p.amount > 0 ? p.amount : 0;
    if (p.bot === 'yes') r.bot++;
    m.set(p.coupon, r);
  }
  return [...m.values()].sort((a, b) => (by === 'money' ? b.paid - a.paid : 0) || b.purchases - a.purchases || b.paid - a.paid || a.name.localeCompare(b.name));
}

export interface BotCoupons {
  /** אנשים שהבוט הפיק להם קופון, לפי תאריך הקופון בטווח */
  made: number;
  /** מתוך כל מי שיש לו קופון: בלי תאריך קופון (נספרים רק כשאין סינון תאריכים) */
  undated: number;
  /** רכישות עם הקופון, לפי תאריך הרכישה בטווח */
  used: number;
  usedPaid: number;
  /** used / made */
  rate: number | null;
}

/** הקופון האישי של הבוט. העמודה שומרת רק את הקופון האחרון של כל אדם, ולכן made הוא מינימום. */
export function botCoupons(leads: Lead[], ps: Purchase[], range: Range): BotCoupons {
  const withCoupon = leads.filter((l) => l.botCoupon);
  const open = !range.from && !range.to;
  const undated = withCoupon.filter((l) => !l.couponAt).length;
  const made = withCoupon.filter((l) => l.couponAt && inside(l.couponAt, range)).length + (open ? undated : 0);
  const used = ps.filter(usedBotCoupon);
  return { made, undated, used: used.length, usedPaid: paidSum(used), rate: made ? used.length / made : null };
}

/** מאיזה יום הוובהוק רושם את הקוד שהוקלד בכל רכישה (עמודה M). לפני כן "בלי קוד" לא בהכרח נכון */
export const COUPON_RECORDED_FROM = '2026-10-26';

export type AfterCouponKind = 'personal' | 'generic' | 'none';

export interface AfterCoupon {
  /** אנשים שקיבלו קופון מהבוט בטווח (לפי תאריך הקופון) */
  holders: number;
  /** מהם, כמה קנו אתגר או מוצר אחרי שקיבלו את הקופון */
  buyers: number;
  /** הרכישות (בלי דמי הפעלה) לפי הקוד שהוקלד */
  byKind: Record<AfterCouponKind, Purchase[]>;
  /** דמי הפעלה אחרי הקופון: שם לא מקלידים קופון, ולכן בנפרד */
  activation: Purchase[];
  /** הקודים הכלליים, מהנפוץ */
  generic: { name: string; count: number }[];
}

/**
 * מה קנו מי שקיבלו קופון אישי מהבוט, מרגע הקופון והלאה (הנחיית המנהל 1/11/2026). אותו אדם גם תחת קוד מזהה אחר עם
 * אותו טלפון. הלקוח מקליד את הקוד בעצמו, ולכן גם רכישה עם קוד כללי או בלי קוד נספרת, כדי לראות את ההשפעה של הקופון.
 */
export function afterBotCoupon(leads: Lead[], ps: Purchase[], range: Range): AfterCoupon {
  const since = new Map<number, number>();
  for (const l of leads) {
    if (!l.botCoupon || !l.couponAt || !inside(l.couponAt, range)) continue;
    const t = Date.parse(l.couponAt);
    const was = since.get(l.person);
    if (was === undefined || t < was) since.set(l.person, t);
  }
  const byKind: Record<AfterCouponKind, Purchase[]> = { personal: [], generic: [], none: [] };
  const activation: Purchase[] = [];
  const buyers = new Set<number>();
  const generic = new Map<string, number>();
  for (const p of ps) {
    const t = since.get(p.person);
    if (t === undefined || p.fromLead || Date.parse(p.at) < t) continue;
    if (isActivation(p)) {
      activation.push(p);
      continue;
    }
    buyers.add(p.person);
    if (usedBotCoupon(p)) byKind.personal.push(p);
    else if (p.coupon) {
      byKind.generic.push(p);
      generic.set(p.coupon, (generic.get(p.coupon) ?? 0) + 1);
    } else byKind.none.push(p);
  }
  return {
    holders: since.size, buyers: buyers.size, byKind, activation,
    generic: [...generic.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
  };
}

/** כמה קופונים הבוט הפיק בכל יום (לפי "תאריך קופון") */
export function botCouponSeries(leads: Lead[], range: Range, b: Bucket): { key: string; values: number[] }[] {
  return timeSeries(leads.filter((l) => l.botCoupon && l.couponAt && inside(l.couponAt, range)), (l) => l.couponAt!, b, 1, () => [1]);
}

// ---------- דיוורים (הנחיית המנהל, 31/10/2026) ----------

export interface MailingView {
  campaign: string;
  waves: MailingWave[];
  /** שורת הסה"כ, או סכום הגלים כשאין אותה */
  total: MailingWave;
  others: MailingWave | null;
  /** רכישות של נמענים אחרי השליחה */
  recipients: MailingPurchase[];
  /** רכישות של מי שלא היה נמען, או קנה לפני השליחה */
  nonRecipients: MailingPurchase[];
  /** קונים שונים מבין הנמענים שקנו דרך קישור הקמפיין */
  linkBuyers: number;
  coupons: { spooky: number; other: number; none: number };
}

/** הקמפיינים בלשוניות הדיוורים, לפי הסדר שבו הם מופיעים */
export function mailingCampaigns(waves: MailingWave[], ms: MailingPurchase[]): string[] {
  return [...new Set([...waves.map((w) => w.campaign), ...ms.map((m) => m.campaign)].filter(Boolean))];
}

export function mailingView(campaign: string, allWaves: MailingWave[], allMs: MailingPurchase[]): MailingView {
  const rows = allWaves.filter((w) => w.campaign === campaign);
  const waves = rows.filter((w) => w.kind === 'wave');
  const add = (k: keyof MailingWave) => (waves.some((w) => w[k] !== null) ? waves.reduce((s, w) => s + ((w[k] as number | null) ?? 0), 0) : null);
  const total = rows.find((w) => w.kind === 'total') ?? {
    campaign, wave: 'סה"כ', kind: 'total' as const, sentDay: null, sent: add('sent'), undelivered: add('undelivered'), delivered: add('delivered'), buyers: null,
    purchases: add('purchases'), amount: add('amount'), viaLinkPurchases: add('viaLinkPurchases'), viaLinkAmount: add('viaLinkAmount'), spooky: add('spooky'), bot: add('bot'), note: null,
  };
  const ms = allMs.filter((m) => m.campaign === campaign).sort((a, b) => b.at.localeCompare(a.at));
  const recipients = ms.filter((m) => m.sentAt !== null);
  return {
    campaign, waves, total, others: rows.find((w) => w.kind === 'others') ?? null,
    recipients, nonRecipients: ms.filter((m) => m.sentAt === null),
    linkBuyers: buyersOf(recipients.filter((m) => m.viaLink)),
    coupons: {
      spooky: recipients.filter((m) => m.coupon === SPOOKY).length,
      other: recipients.filter((m) => m.coupon && m.coupon !== SPOOKY).length,
      none: recipients.filter((m) => !m.coupon).length,
    },
  };
}

// ---------- הפופאפ באתר (הנחיית המנהל, 31/10/2026) ----------

/** BH של מי שנכנס מהפופאפ באתר */
export const POPUP = 'popup_website';
/** הפופאפ עלה בשבוע של 19/10/2026 (הנחיית המנהל). ההשוואה למי שלא הגיע מהפופאפ מתחילה מכאן */
export const POPUP_START = '2026-10-19';

/** זמן הכניסה של אדם: "תאריך כניסה" המוקדם ביותר שלו */
export function entryOf(l: Lead): string {
  return l.firstAt ?? l.at;
}

export function fromPopup(l: Lead): boolean {
  return l.campaign === POPUP;
}

/** אדם עם הרכישות שלו מתאריך הכניסה והלאה */
export interface PopupPerson {
  lead: LeadX;
  entry: string;
  /** רכישות מרגע הכניסה והלאה */
  after: Purchase[];
  /** קנה גם לפני הכניסה */
  boughtBefore: boolean;
}

/**
 * לכל ליד, הרכישות של אותו אדם מרגע הכניסה והלאה, ואם קנה גם לפני. אותו אדם = אותו מספר אדם, כלומר גם רכישות
 * תחת קוד מזהה אחר עם אותו טלפון. לפי השעה ולא לפי היום (הנחיית המנהל, 1/11/2026).
 */
export function withPurchasesAfterEntry(leads: LeadX[], purchases: Purchase[]): PopupPerson[] {
  const byPerson = new Map<number, Purchase[]>();
  for (const p of purchases) {
    if (p.fromLead) continue;
    const g = byPerson.get(p.person);
    if (g) g.push(p);
    else byPerson.set(p.person, [p]);
  }
  return leads.map((l) => {
    const entry = entryOf(l);
    const mine = byPerson.get(l.person) ?? [];
    return { lead: l, entry, after: mine.filter((p) => p.at >= entry), boughtBefore: mine.some((p) => p.at < entry) };
  });
}

export interface PopupFunnel {
  entered: number;
  /** BI = 1: שלחו רק את המשפט המוכן */
  onlySentence: number;
  /** BI = 2 */
  twoMessages: number;
  /** BD = כן */
  real: number;
  realSales: number;
  realService: number;
  /** קנו ביום הכניסה או אחריו */
  buyers: number;
  newBuyers: number;
  returningBuyers: number;
  purchases: number;
  paid: number;
  avgDeal: number | null;
  /** מתוך הרכישות האלה, "של הבוט" = כן */
  botPurchases: number;
  botPaid: number;
  /** הזמן מהכניסה לרכישה הראשונה אחריה */
  timeToBuy: { name: string; count: number }[];
}

export const TIME_TO_BUY = ['פחות מיום', '1 עד 7 ימים', '7 עד 30 ימים', 'יותר מ-30 ימים'];

export function popupFunnel(people: PopupPerson[]): PopupFunnel {
  const buyers = people.filter((x) => x.after.length > 0);
  const after = buyers.flatMap((x) => x.after);
  const bot = after.filter((p) => botSide(p) === 'yes');
  const real = people.filter((x) => realConversation(x.lead));
  const withAmount = after.filter((p) => (p.amount ?? 0) > 0).length;
  const time = TIME_TO_BUY.map(() => 0);
  for (const x of buyers) {
    const first = Math.min(...x.after.map((p) => new Date(p.at).getTime()));
    const days = (first - new Date(x.entry).getTime()) / 86_400_000;
    time[days < 1 ? 0 : days < 7 ? 1 : days < 30 ? 2 : 3]++;
  }
  return {
    entered: people.length,
    onlySentence: people.filter((x) => x.lead.messages === 1).length,
    twoMessages: people.filter((x) => x.lead.messages === 2).length,
    real: real.length,
    realSales: real.filter((x) => salesConversation(x.lead)).length,
    realService: real.filter((x) => normalizeMode(x.lead.mode) === MODE_SERVICE).length,
    buyers: buyers.length,
    newBuyers: buyers.filter((x) => !x.boughtBefore).length,
    returningBuyers: buyers.filter((x) => x.boughtBefore).length,
    purchases: after.length,
    paid: paidSum(after),
    avgDeal: withAmount ? paidSum(after) / withAmount : null,
    botPurchases: bot.length,
    botPaid: paidSum(bot),
    timeToBuy: TIME_TO_BUY.map((name, i) => ({ name, count: time[i] })),
  };
}

export interface CompareRow {
  people: number;
  /** שיחה אמיתית מתוך מי שהסוכן כבר סרק */
  scanned: number;
  real: number;
  realRate: number | null;
  buyers: number;
  buyRate: number | null;
}

function compareRow(people: PopupPerson[]): CompareRow {
  const scanned = people.filter((x) => aiAnalyzed(x.lead)).length;
  const real = people.filter((x) => realConversation(x.lead)).length;
  const buyers = people.filter((x) => x.after.length > 0).length;
  return { people: people.length, scanned, real, realRate: scanned ? real / scanned : null, buyers, buyRate: people.length ? buyers / people.length : null };
}

/**
 * הפופאפ מול מי שלא הגיע ממנו, באותה תקופה: נכנסו בטווח, ולא לפני שהפופאפ עלה.
 * bot: מי שנכנס לבוט בוואטסאפ בלי הפופאפ. others: כל מי שלא הגיע מהפופאפ, כולל מי שנכנס לטבלה ברכישה באתר.
 */
export function popupCompare(people: PopupPerson[], range: Range): { popup: CompareRow; bot: CompareRow; others: CompareRow; from: string } {
  const start = israelDayStart(POPUP_START);
  const from = range.from && range.from > start ? range.from : start;
  const inPeriod = people.filter((x) => inside(x.entry, { from, to: range.to }));
  const others = inPeriod.filter((x) => !fromPopup(x.lead));
  return {
    popup: compareRow(inPeriod.filter((x) => fromPopup(x.lead))),
    bot: compareRow(others.filter((x) => x.lead.sourceGroup === BOT_SOURCE)),
    others: compareRow(others),
    from: dayKey(from),
  };
}

// ---------- הבוט קודם (הנחיית המנהל 3/11/2026, #27) ----------

/** הסיבות ב"סיבה" שכרטיסי היכולת סופרים. השוואה לפי תחילת הערך, לא התאמה מלאה */
export const REASON_SALES = 'שיחה מכירתית עד 24 שעות לפני הרכישה';
/** הנוסח של כללי 11/11/2026 (חלון של 24 שעות) והנוסח הקודם, כדי שגם נתונים ישנים ייספרו */
export const REASON_SALES_ALL = [REASON_SALES, 'שיחה מכירתית לפני הרכישה'];
/** שתי הסיבות: "קופון הבוט" ו"קופון הבוט (נוצר לאיש קשר אחר של הלקוח)" */
export const REASON_COUPON = 'קופון הבוט';
export const REASON_LINKS = [
  // כללי 11/11/2026: טמפלייט שיווקי, או טמפלייט מבחן ואחריו שיחה, ורכישה עד 24 שעות
  'רכישה עד 24 שעות אחרי טמפלייט שיווקי', 'שיחה אחרי טמפלייט מבחן',
  // הנוסח הקודם
  'הבוט שלח קופון או קישור רכישה', 'הבוט שלח קישור לאתר',
];
/** רכישה של נמען נספרת לדיוור עד 72 שעות אחרי השליחה */
export const MAILING_WINDOW_HOURS = 72;

export function reasonStarts(p: { reason: string | null }, prefixes: string[]): boolean {
  return p.reason !== null && prefixes.some((x) => p.reason!.startsWith(x));
}

export interface BotHero {
  /** € של הבוט */
  paid: number;
  /** החלק של הבוט מכל ההכנסות (כולל מה שעוד לא הוכרע) */
  share: number | null;
  purchases: number;
  buyers: number;
  avgDeal: number | null;
  /** סך כל ההכנסות */
  totalPaid: number;
  open: { purchases: number; paid: number };
  /** שינוי ב-€ של הבוט מול התקופה הקודמת. null = אין השוואה */
  change: number | null;
}

/** "מה הבוט הביא" (סעיף 2.1): אותו חישוב של "של הבוט" כמו בכל הדף */
export function botHero(ps: Purchase[], prev: Purchase[] | null): BotHero {
  const x = botBreakdown(ps);
  return {
    paid: x.yes.paid, share: x.share.paid, purchases: x.yes.purchases, buyers: x.yes.buyers, avgDeal: x.yes.avgDeal, totalPaid: x.all.paid,
    open: { purchases: x.open.purchases, paid: x.open.paid },
    change: prev ? change(x.yes.paid, botBreakdown(prev).yes.paid) : null,
  };
}

export interface BotKpi {
  id: 'share' | 'purchases' | 'buyers' | 'avgDeal';
  value: number | null;
  /** שינוי מול התקופה הקודמת. ב"share" בנקודות אחוז (0.02 = 2 נקודות), בשאר יחסי (0.1 = 10%). null = אין השוואה */
  change: number | null;
  /** הערך לפי שבוע. null = אין ערך בשבוע הזה */
  weekly: (number | null)[];
}

/** ארבעת המדדים מתחת ל"מה הבוט הביא" (#34): אותו חישוב של "של הבוט" כמו ב-botHero, עם שינוי וסדרה לפי שבוע */
export function botKpis(ps: Purchase[], prev: Purchase[] | null): BotKpi[] {
  const now = botBreakdown(ps);
  const before = prev ? botBreakdown(prev) : null;
  const byWeek = new Map<string, Purchase[]>();
  for (const p of ps) {
    const k = bucketOf(p.at, 'week');
    byWeek.set(k, [...(byWeek.get(k) ?? []), p]);
  }
  const weeks = timeSeries(ps, (p) => p.at, 'week', 1, () => [1]).map((d) => botBreakdown(byWeek.get(d.key) ?? []));
  const relative = (a: number | null, b: number | null | undefined) => (a === null || b === null || b === undefined ? null : change(a, b));
  const shareNow = now.share.paid;
  const shareBefore = before?.share.paid ?? null;
  return [
    { id: 'share', value: shareNow, change: shareNow === null || shareBefore === null ? null : shareNow - shareBefore, weekly: weeks.map((w) => w.share.paid) },
    { id: 'purchases', value: now.yes.purchases, change: relative(now.yes.purchases, before?.yes.purchases), weekly: weeks.map((w) => w.yes.purchases) },
    { id: 'buyers', value: now.yes.buyers, change: relative(now.yes.buyers, before?.yes.buyers), weekly: weeks.map((w) => w.yes.buyers) },
    { id: 'avgDeal', value: now.yes.avgDeal, change: relative(now.yes.avgDeal, before?.yes.avgDeal), weekly: weeks.map((w) => w.yes.avgDeal) },
  ];
}

/** החלק של הבוט מה-€ בכל תקופה (0 עד 1). null כשאין בה הכנסות */
export function moneyShareSeries(ps: Purchase[], b: Bucket): { key: string; share: number | null }[] {
  return timeSeries(ps, (p) => p.at, b, 2, (p) => {
    const v = p.amount && p.amount > 0 ? p.amount : 0;
    return [botSide(p) === 'yes' ? v : 0, v];
  }).map(({ key, values: [yes, all] }) => ({ key, share: all ? yes / all : null }));
}

/** רכישות של נמענים, עד 72 שעות אחרי השליחה שלהם, מכל הקמפיינים */
export function mailingRecipients(ms: MailingPurchase[]): MailingPurchase[] {
  return ms.filter((m) => {
    if (m.sentAt === null) return false;
    const h = (new Date(m.at).getTime() - new Date(m.sentAt).getTime()) / 3_600_000;
    return h >= 0 && h <= MAILING_WINDOW_HOURS;
  });
}

/** שלוש רמות של רכישות נמענים: דרך הקישור, רק הקוד SPOOKY, ושאר הרכישות עד 72 שעות */
export function mailingLevels(ms: MailingPurchase[]): { link: MailingPurchase[]; spooky: MailingPurchase[]; rest: MailingPurchase[] } {
  const r = mailingRecipients(ms);
  const link = r.filter((m) => m.viaLink);
  const spooky = r.filter((m) => !m.viaLink && m.coupon === SPOOKY);
  return { link, spooky, rest: r.filter((m) => !m.viaLink && m.coupon !== SPOOKY) };
}

export type CapabilityId = 'sales' | 'coupons' | 'links' | 'mail' | 'popup';

export interface Capability {
  id: CapabilityId;
  /** המספר הגדול */
  count: number;
  /** € שהביא */
  paid: number;
  /** לפי שבוע, לגרף הקטן */
  weekly: { key: string; values: number[] }[];
}

const weekly = <T,>(xs: T[], at: (x: T) => string) => timeSeries(xs, at, 'week', 1, () => [1]);

/**
 * "מה הבוט עושה" (סעיף 2.2): חמישה כרטיסי יכולת. שלושת הראשונים הם חלקים נפרדים מה-€ של הבוט (לפי "סיבה"), ולכן
 * הסכום שלהם לא גדול ממנו. הדיוורים והפופאפ נמדדים אחרת ויכולים לחפוף לסיבות אחרות.
 */
export function capabilities(input: {
  /** הלידים בטווח, אחרי סינון המקור והתהליך */
  leads: LeadX[];
  /** הלידים לקופונים (botCoupons מסנן לפי תאריך הקופון) */
  couponLeads: Lead[];
  /** הרכישות בטווח */
  purchases: Purchase[];
  /** כל האנשים עם הרכישות שאחרי הכניסה */
  people: PopupPerson[];
  mailings: MailingPurchase[] | null;
  range: Range;
}): Record<CapabilityId, Capability> {
  const { leads, couponLeads, purchases, people, mailings, range } = input;
  const bot = purchases.filter((p) => botSide(p) === 'yes');
  const sales = botLeads(leads).filter(salesConversation);
  const salesBuys = bot.filter((p) => reasonStarts(p, REASON_SALES_ALL));
  const couponBuys = bot.filter((p) => reasonStarts(p, [REASON_COUPON]));
  const linkBuys = bot.filter((p) => reasonStarts(p, REASON_LINKS));
  const mail = mailingRecipients(mailings ?? []).filter((m) => inside(m.at, range));
  const popup = people.filter((x) => fromPopup(x.lead) && inside(x.entry, range));
  const pf = popupFunnel(popup);
  return {
    sales: { id: 'sales', count: sales.length, paid: paidSum(salesBuys), weekly: weekly(sales, (l) => l.at) },
    coupons: { id: 'coupons', count: botCoupons(couponLeads, purchases, range).made, paid: paidSum(couponBuys), weekly: botCouponSeries(couponLeads, range, 'week') },
    links: { id: 'links', count: linkBuys.length, paid: paidSum(linkBuys), weekly: weekly(linkBuys, (p) => p.at) },
    mail: { id: 'mail', count: mail.length, paid: paidSum(mail), weekly: weekly(mail, (m) => m.at) },
    popup: { id: 'popup', count: pf.real, paid: pf.botPaid, weekly: weekly(popup.filter((x) => realConversation(x.lead)), (x) => x.entry) },
  };
}

// ---------- תקינות מעקב קמפיינים (הנחיית המנהל, 31/10/2026) ----------

/** utm_campaign שהוא קוד של מודעה שלא מולא, למשל {campaignname} */
export const UNFILLED_CAMPAIGN = /^\{.*\}$|^(campaign_?name|campaign\.name|adset_?name|adset\.name|ad_?name|ad\.name)$/i;

export interface TrackingHealth {
  total: number;
  last7: number;
  byValue: { name: string; count: number; last7: number }[];
  /** הפלטפורמות של מה שהגיע ב-7 הימים האחרונים */
  platforms: ('Google Ads' | 'Meta')[];
}

/** אנשים שה-BH שלהם לא מולא, בסך הכול וב-7 הימים האחרונים (לפי תאריך הכניסה) */
export function trackingHealth(leads: Lead[], now: Date): TrackingHealth {
  const since = now.getTime() - 7 * 86_400_000;
  const bad = leads.filter((l) => l.campaign && UNFILLED_CAMPAIGN.test(l.campaign));
  const recent = (l: Lead) => new Date(l.at).getTime() >= since;
  const m = new Map<string, { name: string; count: number; last7: number }>();
  for (const l of bad) {
    const r = m.get(l.campaign!) ?? { name: l.campaign!, count: 0, last7: 0 };
    r.count++;
    if (recent(l)) r.last7++;
    m.set(l.campaign!, r);
  }
  const byValue = [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const platforms = [...new Set(byValue.filter((v) => v.last7 > 0).map((v) => unfilledPlatform(v.name)))].sort();
  return { total: bad.length, last7: bad.filter(recent).length, byValue, platforms };
}

// ---------- הנחיית המנהל, 1/11/2026 ----------

/** כמה שורות רכישה כפולות לא נספרו בטווח */
export function dupesIn(dupes: string[], range: Range): number {
  return dupes.filter((at) => inside(at, range)).length;
}

/** הטווח הקודם באותו אורך, צמוד לפני הטווח. null כשהטווח פתוח (הכול) */
export function previousRange(range: Range, now: Date): Range | null {
  if (!range.from) return null;
  const to = range.to ?? now;
  const len = to.getTime() - range.from.getTime();
  return { from: new Date(range.from.getTime() - len), to: range.from };
}

/** שינוי באחוזים מול הקודם. null כשאין בסיס להשוואה */
export function change(now: number, before: number): number | null {
  return before > 0 ? (now - before) / before : null;
}

/** החלק של הבוט מהרכישות בכל תקופה, באחוזים (0 עד 1). null כשאין רכישות בתקופה */
export function botShareSeries(ps: Purchase[], b: Bucket): { key: string; share: number | null }[] {
  return timeSeries(ps, (p) => p.at, b, 2, (p) => [botSide(p) === 'yes' ? 1 : 0, 1]).map(({ key, values: [yes, all] }) => ({ key, share: all ? yes / all : null }));
}

export interface ReasonGroup {
  side: BotSide;
  rows: ReasonRow[];
  total: { purchases: number; paid: number; buyers: number };
}

/** "לפי סיבה" מקובץ: קודם הסיבות של הבוט עם סכום ביניים, אחר כך שאינן של הבוט, ובסוף מה שעוד לא הוכרע */
export function reasonGroups(ps: Purchase[]): ReasonGroup[] {
  const rows = byReason(ps);
  return BOT_SIDES.map((side) => {
    const g = ps.filter((p) => botSide(p) === side);
    return { side, rows: rows.filter((r) => r.side === side), total: { purchases: g.length, paid: paidSum(g), buyers: buyersOf(g) } };
  }).filter((g) => g.rows.length > 0);
}

/** הסיבות של הבוט, לצ'יפים: שם קצר ומספר רכישות */
export function botReasonChips(ps: Purchase[]): { name: string; purchases: number }[] {
  return byReason(ps).filter((r) => r.side === 'yes').map((r) => ({ name: r.name, purchases: r.yes }));
}

/** מאיזו פלטפורמה קוד שלא מולא: {{...}} או שם עם נקודה הם של Meta, השאר ({campaignname}) של Google Ads */
export function unfilledPlatform(value: string): 'Google Ads' | 'Meta' {
  return /^\{\{|\./.test(value) ? 'Meta' : 'Google Ads';
}

/** מכמה אנשים ב-7 ימים מציגים פס אדום בראש הדף. מתחת לזה רק נקודה אדומה ליד כותרת הכרטיס */
export const TRACKING_BANNER_MIN = 5;

/** מסר עם פחות שליחות מזה לא נבחר כמוביל: האחוז שלו קופץ מכל רכישה */
export const BOTCAST_MIN_SENT = 500;

/** סיכום הבוטקאסט, והמסר עם שיעור התגובות ושיעור הרכישות הגבוהים ביותר */
export function botcastTotals(b: Botcast) {
  const sum = (k: 'sent' | 'replied' | 'purchases' | 'repliedPurchases') => b.messages.reduce((s, m) => s + m[k], 0);
  const best = (k: 'replied' | 'purchases'): BotcastMessage | null =>
    b.messages.filter((m) => m.sent >= BOTCAST_MIN_SENT && m[k] > 0).reduce<BotcastMessage | null>((a, m) => (!a || m[k] / m.sent > a[k] / a.sent ? m : a), null);
  return {
    sent: sum('sent'), replied: sum('replied'), purchases: sum('purchases'), repliedPurchases: sum('repliedPurchases'),
    amount: Math.round(b.messages.reduce((s, m) => s + m.amount, 0) * 100) / 100, bestReply: best('replied'), bestBuy: best('purchases'),
  };
}
