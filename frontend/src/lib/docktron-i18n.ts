// Docktron i18n (Phase 1): UI strings for en/ar/ur/bn/es. ar+ur are RTL.
// Missing keys fall back to English so a partial translation never blanks UI.
export type DocktronLang = "en" | "ar" | "ur" | "bn" | "es";
export const DOCKTRON_LANGS: { code: DocktronLang; label: string; rtl: boolean }[] = [
  { code: "en", label: "English", rtl: false },
  { code: "ar", label: "العربية", rtl: true },
  { code: "ur", label: "اردو", rtl: true },
  { code: "bn", label: "বাংলা", rtl: false },
  { code: "es", label: "Español", rtl: false },
];
const STRINGS: Record<string, Partial<Record<DocktronLang, string>>> = {
  docktron: { en: "Docktron", ar: "دوktrون", ur: "ڈاکٹرون", bn: "ডকট্রন", es: "Docktron" },
  presence: { en: "Presence", ar: "الحضور", ur: "موجودگی", bn: "উপস্থিতি", es: "Presencia" },
  safety: { en: "Safety centre", ar: "مركز الأمان", ur: "حفاظتی مرکز", bn: "নিরাপত্তা কেন্দ্র", es: "Centro de seguridad" },
  identity: { en: "Identity & soul", ar: "الهوية والروح", ur: "شناخت اور روح", bn: "পরিচয় ও আত্মা", es: "Identidad y alma" },
  memory: { en: "Memory", ar: "الذاكرة", ur: "یادداشت", bn: "স্মৃতি", es: "Memoria" },
  browser: { en: "Browser & research", ar: "المتصفح والبحث", ur: "براؤزر اور تحقیق", bn: "ব্রাউজার ও গবেষণা", es: "Navegador e investigación" },
  connectors: { en: "Connectors", ar: "الموصلات", ur: "کنیکٹرز", bn: "কানেক্টর", es: "Conectores" },
  voice: { en: "Voice & models", ar: "الصوت والنماذج", ur: "آواز اور ماڈل", bn: "ভয়েস ও মডেল", es: "Voz y modelos" },
  business: { en: "Business" },
  life: { en: "Life admin", ar: "إدارة الحياة", ur: "زندگی کا انتظام", bn: "জীবন পরিচালনা", es: "Vida diaria" },
  offline: { en: "Offline", ar: "غير متصل", ur: "آف لائن", bn: "অফলাইন", es: "Sin conexión" },
  askFirst: { en: "Ask first", ar: "اسأل أولاً", ur: "پہلے پوچھیں", bn: "আগে জিজ্ঞাসা করুন", es: "Preguntar primero" },
  online: { en: "Online", ar: "متصل", ur: "آن لائن", bn: "অনলাইন", es: "En línea" },
  save: { en: "Save", ar: "حفظ", ur: "محفوظ کریں", bn: "সংরক্ষণ", es: "Guardar" },
  saved: { en: "Saved on this phone", ar: "تم الحفظ على هذا الهاتف", ur: "اس فون پر محفوظ", bn: "এই ফোনে সংরক্ষিত", es: "Guardado en este teléfono" },
  approve: { en: "Approve", ar: "موافقة", ur: "منظور", bn: "অনুমোদন", es: "Aprobar" },
  deny: { en: "Deny", ar: "رفض", ur: "انکار", bn: "প্রত্যাখ্যান", es: "Rechazar" },
  stop: { en: "STOP", ar: "إيقاف", ur: "روکیں", bn: "থামুন", es: "PARAR" },
  bubble: { en: "Floating bubble", ar: "الفقاعة العائمة", ur: "تیرتا بلبلہ", bn: "ভাসমান বাবল", es: "Burbuja flotante" },
  language: { en: "Language", ar: "اللغة", ur: "زبان", bn: "ভাষা", es: "Idioma" },
  auditLog: { en: "Audit log", ar: "سجل التدقيق", ur: "آڈٹ لاگ", bn: "অডিট লগ", es: "Registro de auditoría" },
  honestNote: {
    en: "Phone-only: nothing here needs a cloud account. Online features use your own keys and ask first.",
    ar: "على الهاتف فقط: لا شيء هنا يحتاج حساباً سحابياً.",
    ur: "صرف فون پر: یہاں کلاؤڈ اکاؤنٹ کی ضرورت نہیں۔",
    bn: "শুধু ফোনে: এখানে ক্লাউড অ্যাকাউন্ট লাগে না।",
    es: "Solo en el teléfono: nada aquí necesita una cuenta en la nube.",
  },
};
const KEY = "docktron.lang";
export function getLang(): DocktronLang {
  const v = localStorage.getItem(KEY);
  return DOCKTRON_LANGS.some((l) => l.code === v) ? (v as DocktronLang) : "en";
}
export function setLang(lang: DocktronLang): void {
  localStorage.setItem(KEY, lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = isRtl(lang) ? "rtl" : "ltr";
}
export function isRtl(lang: DocktronLang): boolean {
  return DOCKTRON_LANGS.find((l) => l.code === lang)?.rtl ?? false;
}
export function t(key: string, lang: DocktronLang = getLang()): string {
  return STRINGS[key]?.[lang] ?? STRINGS[key]?.en ?? key;
}
export function knownKeys(): string[] { return Object.keys(STRINGS); }
