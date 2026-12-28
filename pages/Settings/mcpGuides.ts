// Centralized setup instructions for AI clients (Claude, ChatGPT, Gemini).
// Kept in a single file so UI/path updates in third-party apps only require editing here.

export interface McpClientGuide {
  id: 'claude' | 'chatgpt' | 'gemini';
  name: string;
  badgeAr: string;
  badgeEn: string;
  stepsAr: readonly string[];
  stepsEn: readonly string[];
  noteAr?: string;
  noteEn?: string;
}

export const MCP_CLIENT_GUIDES: readonly McpClientGuide[] = [
  {
    id: 'claude',
    name: 'Claude',
    badgeAr: 'OAuth تلقائي',
    badgeEn: 'Auto OAuth',
    stepsAr: [
      'افتح Claude ثم انتقل إلى الإعدادات ← Connectors ← Add custom connector.',
      'الصق رابط MCP أعلاه واحفظه.',
      'اضغط Connect وسجّل الدخول بحساب مالك المتجر للموافقة.',
    ],
    stepsEn: [
      'Open Claude and go to Settings → Connectors → Add custom connector.',
      'Paste the MCP URL above and save.',
      'Click Connect and sign in as the store owner to approve.',
    ],
    noteAr: 'الخطة المجانية في Claude تسمح بموصّل مخصص واحد.',
    noteEn: 'Claude free plan allows one custom connector.',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    badgeAr: 'OAuth تلقائي',
    badgeEn: 'Auto OAuth',
    stepsAr: [
      'افتح ChatGPT ثم Settings ← Connectors (أو Apps & Connectors) ← Create.',
      'أدخل الاسم، والصق رابط MCP، واختر OAuth للمصادقة.',
      'أكمل الموافقة بحساب المالك ليظهر الموصّل في المحادثة.',
    ],
    stepsEn: [
      'Open ChatGPT and go to Settings → Connectors (or Apps & Connectors) → Create.',
      'Enter a name, paste the MCP URL, and choose OAuth authentication.',
      'Complete owner approval to enable the connector in chat.',
    ],
    noteAr: 'يتطلب خطة ChatGPT تدعم الموصّلات المخصصة.',
    noteEn: 'Requires a ChatGPT plan with custom connector support.',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    badgeAr: 'CLI / Enterprise',
    badgeEn: 'CLI / Enterprise',
    stepsAr: [
      'في Gemini CLI: أضف رابط MCP كخادم HTTP في إعدادات MCP.',
      'في Gemini Enterprise: أنشئ عميلاً يدوياً من قسم «متقدم» أدناه.',
      'أدخل Client ID وClient Secret في إعدادات Gemini Enterprise ثم وافق.',
    ],
    stepsEn: [
      'In Gemini CLI: add the MCP URL as an HTTP MCP server in your config.',
      'In Gemini Enterprise: create a manual client in the Advanced section below.',
      'Enter the generated Client ID and Client Secret in Gemini Enterprise and authorize.',
    ],
    noteAr: 'لـ Gemini Enterprise استخدم عنوان الرجوع: https://vertexaisearch.cloud.google.com/oauth-redirect',
    noteEn: 'For Gemini Enterprise use redirect URI: https://vertexaisearch.cloud.google.com/oauth-redirect',
  },
];

export const MCP_PRIVACY_NOTICE = {
  ar: 'تنبيه: ما تسأل عنه يُرسل إلى مزوّد أداة الذكاء الاصطناعي التي ربطتها ويخضع لسياسته.',
  en: 'Notice: Questions you ask and the retrieved results are sent to the AI provider you connected and are subject to its privacy policy.',
} as const;
