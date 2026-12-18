# UltraStalker Mobile (Android)

تطبيق **UltraStalker Mobile** لأجهزة الأندرويد — واجهة v44 الفخمة، مشغل **Media3/ExoPlayer** المدمج الخفيف، دعم **VLC** الاختياري، ترجمة أونلاين (**SubDL + SubSource**)، تحميل أفلام ومسلسلات أوفلاين، ونظام **تحديث تلقائي من جوا التطبيق** عبر GitHub Releases.

## كيف تصدر تحديث جديد يصل للمستخدمين تلقائياً جوا التطبيق؟
1. ارفع تعديلاتك على فرع `main`.
2. افتح تبويب **Actions** على GitHub → اختار **Build & Release UltraStalker Mobile APK** → اضغط **Run workflow**.
3. اكتب رقم الإصدار الجديد في خانة `release_tag` (مثلاً `v1.0.1`) وملاحظات التحديث في `release_notes` واضغط **Run workflow**.
4. خلال دقيقتين هيتم بناء الـ APK ونشره تلقائياً في **Releases**، وأول ما أي مستخدم يفتح التطبيق هيظهرله إشعار التحديث وزر **تحديث الآن**.

## إعداد مفتاح التوقيع الثابت (مرة واحدة فقط عشان التحديث يثبت فوق النسخة القديمة بدون مسح البيانات)
نفّذ الأمر ده مرة واحدة على جهازك لإنشاء مفتاح التوقيع:
```bash
keytool -genkey -v -keystore ultrastalker.jks -keyalg RSA -keysize 2048 -validity 10000 -alias ultrastalker
base64 -w 0 ultrastalker.jks
```
وبعدها أضف الـ 4 أسرار دول في **Settings → Secrets and variables → Actions** على GitHub:
- `ANDROID_KEYSTORE_BASE64`: ناتج أمر `base64`
- `ANDROID_KEYSTORE_PASSWORD`: كلمة سر الـ keystore
- `ANDROID_KEY_ALIAS`: `ultrastalker`
- `ANDROID_KEY_PASSWORD`: كلمة سر المفتاح
