# دليل إعداد ونشر Cloudflare R2 Worker لتطبيق «على وين»

يعمل هذا الـ Worker كبوابة أمان موثقة بالكامل بين تطبيق **على وين** وحاوية **Cloudflare R2** الخاصة، **دون وضع أي مفاتيح API سرية في واجهة التطبيق أو في الخادم** (الربط مع R2 يتم داخلياً عبر `Native R2 Binding`).

---

## 1. إنشاء حساب Cloudflare وحاوية R2 خاصة (ضمن الحصة المجانية)

1. أنشئ حساباً مجانياً على [dash.cloudflare.com](https://dash.cloudflare.com).
2. من القائمة الجانبية اختر **R2 Object Storage**.
   - **تنبيه:** عند تفعيل R2 لأول مرة قد تطلب Cloudflare إضافة وسيلة دفع للتحقق من الحساب، لكن لن يُخصم أي مبلغ طالما بقي استخدامك ضمن الحصة المجانية:
     - التخزين: **10 GB/شهر** مجاناً (فئة **Standard** فقط).
     - عمليات الرفع/القائمة (Class A): **1 مليون/شهر** مجاناً.
     - عمليات القراءة (Class B): **10 مليون/شهر** مجاناً.
     - نقل البيانات (Egress) والحذف (`DELETE`): **مجاني بالكامل ($0)**.
   - **لا تختر** فئة `Infrequent Access` لأنها غير مشمولة في الحصة المجانية.
3. اضغط **Create bucket** وأنشئ حاوية باسم:
   ```text
   alawayn-media-private
   ```
4. **مهم جداً:** اترك خيار **Public Development URL (`r2.dev`) معطّلاً** — كل الوصول يتم عبر الـ Worker الموثّق فقط.

---

## 2. تثبيت Wrangler ونشر الـ Worker

من مجلد `cloudflare-r2-worker`:

```bash
npm install
npx wrangler login
npm run typecheck
npm run deploy
```

بعد النشر سيظهر لك رابط مثل:

```text
https://alawayn-r2-worker.<subdomain>.workers.dev
```

---

## 3. ربط الرابط بتطبيق «على وين»

أضف المتغير التالي في إعدادات البيئة (`.env` أو Secrets الخاصة بواجهة التطبيق — هذا رابط عام وليس مفتاحاً سرياً):

```env
VITE_R2_WORKER_URL=https://alawayn-r2-worker.<subdomain>.workers.dev
```

ثم أعد بناء التطبيق. إذا أضفت نطاقاً مخصصاً للتطبيق لاحقاً، أضفه إلى `ALLOWED_ORIGINS` في `wrangler.toml` وأعد تشغيل `npm run deploy`.

---

## 4. تنبيهات الحصة المجانية (تجنب أي تكلفة مفاجئة)

من لوحة Cloudflare:
1. افتح **Manage Account → Notifications → Add**.
2. فعّل تنبيهات الاستخدام لخدمة **R2 Storage** و **Workers Requests** عند وصول الاستهلاك إلى 70% من الحصة المجانية.
3. التطبيق يضغط الصور تلقائياً قبل الرفع ويفعّل `Cache-Control: private, max-age=86400` مع ذاكرة مؤقتة داخل المتصفح لتقليل عدد القراءات (حد Workers المجاني: **100,000 طلب/يوم**).

---

## 5. اختبارات التحقق السريعة بعد النشر

```bash
# 1. فحص الحالة (يجب أن يعود 200 مع r2Bound: true)
curl -i https://alawayn-r2-worker.<subdomain>.workers.dev/media/health

# 2. التحقق من رفض الوصول بدون تسجيل دخول (يجب أن يعود 401)
curl -i https://alawayn-r2-worker.<subdomain>.workers.dev/media/file/avatars/test/a.jpg

# 3. التحقق من رفض رفع ملف بدون توثيق (يجب أن يعود 401)
curl -i -X POST https://alawayn-r2-worker.<subdomain>.workers.dev/media/upload
```

---

## 6. المسارات المدعومة وصلاحياتها

| العملية | المسار | الصلاحية |
| :--- | :--- | :--- |
| رفع | `POST /media/upload` | `multipart/form-data` (`category`, `ownerId`, `file`) مع `Authorization: Bearer <Firebase ID Token>` |
| قراءة | `GET /media/file/{key}` | صور المستخدمين والمركبات: أي مستخدم مسجل. صور الهوية: المالك ومديرو السائقين فقط. صور المحادثات: طرفا المحادثة فقط |
| حذف | `DELETE /media/file/{key}` | المالك أو مدير السائقين / المشرف العام وفق نوع الملف وحالة الطلب |
