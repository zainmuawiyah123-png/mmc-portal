'use strict';
/**
 * مخططات التحقق (zod) لكل نقطة API.
 */
const { z } = require('zod');
const { E } = require('./errors');

const email = z.string().trim().toLowerCase().email('البريد الإلكتروني غير صالح.');
const password = z.string().min(8, 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.').max(200, 'كلمة المرور طويلة جداً.');
const PERSONAL_EMAIL_DOMAINS = new Set(['gmail.com','googlemail.com','yahoo.com','yahoo.co.uk','hotmail.com','outlook.com','live.com','icloud.com','me.com','aol.com','proton.me','protonmail.com','yandex.com','mail.ru']);
const ISO_COUNTRY_CODES = new Set('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' '));
const isWorkEmail = (value) => !PERSONAL_EMAIL_DOMAINS.has(String(value).split('@').pop());
const workEmail = email.refine(isWorkEmail, 'استخدم البريد الرسمي للشركة أو المكتب، وليس بريداً شخصياً.');
const name = z.string().trim().min(2, 'الاسم قصير جداً.').max(120, 'الاسم طويل جداً.');

const registerSchema = z.object({
  name,
  email,
  accessPurpose: z.enum(['tenders']).optional(),
  password,
  company: z.string().trim().min(2, 'اسم الشركة أو المكتب مطلوب.').max(160),
  role: z.enum(['contractor', 'buyer', 'consultant']).default('contractor'),
  country: z.string().refine((code) => ISO_COUNTRY_CODES.has(code), 'اختر دولة صحيحة.').default('JO')
});

const loginSchema = z.object({
  email,
  password: z.string().min(1, 'أدخل كلمة المرور.')
});

const tenderCreateSchema = z.object({
  name: z.string().trim().min(2, 'اسم المشروع مطلوب (حرفان على الأقل).').max(200, 'اسم المشروع طويل جداً.'),
  authority: z.union([z.string().trim().max(200), z.null()]).optional()
    .transform((v) => (v === undefined || v === null || v === '' ? null : v)),
  closing: z.union([
    z.string().trim().regex(/^\\d{4}-\\d{2}-\\d{2}$/, 'تاريخ الإغلاق يجب أن يكون بصيغة YYYY-MM-DD.'),
    z.null()
  ]).optional().transform((v) => (v === undefined || v === null || v === '' ? null : v)),
  notes: z.union([z.string().trim().max(4000), z.null()]).optional()
    .transform((v) => (v === undefined || v === null || v === '' ? null : v))
});

const tenderUpdateSchema = z.object({
  name: z.string().trim().min(2, 'اسم المشروع مطلوب.').max(200).optional(),
  authority: z.union([z.string().trim().max(200), z.null()]).optional(),
  closing: z.union([
    z.string().trim().regex(/^\\d{4}-\\d{2}-\\d{2}$/, 'صيغة التاريخ غير صحيحة.'),
    z.literal(''),
    z.null()
  ]).optional(),
  notes: z.union([z.string().trim().max(4000), z.null()]).optional(),
  status: z.enum(['new', 'proc', 'ready'], { message: 'حالة غير معروفة. القيم المقبولة: new, proc, ready.' }).optional()
});

const requestCreateSchema = z.object({
  kind: z.enum(['note', 'change', 'question'], { message: 'نوع الطلب غير معروف.' }).default('note'),
  text: z.string().trim().min(3, 'اكتب نص الطلب (3 أحرف على الأقل).').max(4000, 'النص طويل جداً.')
});

const planChangeSchema = z.object({
  planKey: z.enum(['free', 'starter', 'pro', 'ent'], { message: 'باقة غير معروفة.' })
});

/** يحوّل خطأ zod إلى تفاصيل حقول مفهومة */
function zodDetails(err) {
  return err.issues.map((i) => ({ field: i.path.join('.') || '(root)', message: i.message }));
}

function parse(schema, data) {
  const r = schema.safeParse(data || {});
  if (r.success) return r.data;
  throw E.validation('بيانات غير صالحة. راجع الحقول المعلَّمة.', zodDetails(r.error));
}

module.exports = {
  registerSchema, loginSchema, tenderCreateSchema, tenderUpdateSchema, isWorkEmail,
  requestCreateSchema, planChangeSchema, parse, zodDetails
};
