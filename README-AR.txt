ChemPulse — خطوات التشغيل على Netlify
=====================================
الشاشات: index.html (الماسح) · hub.html (Command Hub) · dashboard.html (Lab Command) · clinical.html (Clinical Hub) · matrix.html (المصفوفة)
إعادة البناء من تصدير Stitch جديد: build_cp3.py (عند Claude)

1) ارفع مجلد cp2 كاملًا إلى Netlify (عن طريق GitHub أو Netlify CLI حتى تعمل الدوال؛ السحب والإفلات لا يشغّل الدوال).
2) في Netlify > Site settings > Environment variables أضف:
   ANTHROPIC_API_KEY = مفتاح Claude API  (للكيميائي الذكي وأسئلة الوحدات)
   ADMIN_PIN         = رمز المسؤول الذي تختاره (لا يُكتب داخل ملفات التطبيق)
3) افتح الرابط على الجوال وأضفه إلى الشاشة الرئيسية.
4) من زر Settings داخل التطبيق: اسم البنش، رابط بيانات الوحدات (Telemetry JSON)، رابط مستندات LabOps، رابط لوحة النشر.

الربط:
- PubChem: مباشر من المتصفح، ومعه وسيط احتياطي netlify/functions/pubchem.mjs
- المحادثة: netlify/functions/chat.mjs (Netlify Blobs)
- الذكاء الاصطناعي: netlify/functions/ask.mjs
- رمز المسؤول: netlify/functions/pin.mjs
- بيانات المختبر (الأجهزة، المعايرة، الأقسام): netlify/functions/labdata.mjs
  البيانات الأولى في data/lab-data.json. التعديل من داخل التطبيق: Lab Command > زر Edit، ويحتاج رمز المسؤول.
  nextCalibration بصيغة YYYY-MM-DD، والتطبيق يحسب الأيام المتبقية ويلوّن الحالة: أخضر، برتقالي خلال 7 أيام، أحمر إذا تأخرت.
