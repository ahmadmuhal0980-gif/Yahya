# Yahya Business Hub — Cloudflare Pages deployment

## کیا تیار ہے؟
- Vite/React frontend کی Cloudflare Pages build configuration
- PWA manifest اور service-worker build پہلے سے `vite.config.ts` میں موجود ہیں
- SPA fallback (`public/_redirects`)
- بنیادی response headers (`public/_headers`)
- Firestore کلاؤڈ ڈیٹا اور Firebase Auth کی موجودہ client configuration برقرار ہے

## Cloudflare Pages پر تعیناتی

1. اس ZIP کو extract کریں اور پورا فولڈر GitHub repository میں push کریں۔
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git منتخب کریں۔
3. Build settings درج کریں:
   - Framework preset: Vite
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Root directory: `/`
4. Deploy کریں۔ Cloudflare آپ کو `https://....pages.dev` لنک دے گا۔
5. لنک کھول کر HTTPS پر ایپ چیک کریں۔ Android Chrome میں Install app / Add to Home screen سے PWA انسٹال کریں۔

## Firebase / سرور ڈیٹا لازمی سیٹ اپ

یہ ایپ Firebase Authentication اور Cloud Firestore استعمال کرتی ہے۔ ڈیٹا Cloud Firestore میں جاتا ہے، Cloudflare Pages کے static files میں نہیں۔ تعیناتی سے پہلے Firebase Console میں:

1. اسی Firebase project اور database کو استعمال کریں جو `firebase-applet-config.json` میں درج ہے۔
2. Authentication میں Google sign-in provider فعال کریں اور deployed `pages.dev` domain کو Authorized domains میں شامل کریں۔
3. موجودہ `firestore.rules` کو درست Firestore database پر publish کریں۔ Rules کو public access دینے کے لیے تبدیل نہ کریں۔
4. Owner/staff profile اور role setup کی تصدیق کریں۔
5. دو ڈیوائسز پر test کریں: آن لائن ایک ریکارڈ بنائیں، دوسری ڈیوائس پر دیکھیں؛ پھر ایک ڈیوائس offline کر کے ریکارڈ بنائیں، دوبارہ online ہو کر sync چیک کریں۔

## اہم فیچر حد — API/AI backend

اصل ZIP میں `server.ts` ایک Express/Node backend ہے۔ اس میں `/api/voice/transcribe`, `/api/voice/parse-invoice`, `/api/quickbooks/extract-pdf` اور owner source-export routes موجود ہیں۔ Cloudflare Pages کا صرف static deployment اس Express server کو خودکار طور پر نہیں چلاتا۔ اس لیے اس پیکج کو Pages پر deploy کرنے سے frontend/PWA دستیاب ہوگا، مگر مذکورہ server-side API فیچرز تب تک کام نہیں کریں گے جب تک `server.ts` کو الگ Node hosting (مثلاً کسی Node-compatible host) پر deploy کر کے API base/proxy جوڑا نہ جائے۔ Gemini استعمال کرنے کے لیے `GEMINI_API_KEY` صرف backend host کے secret/environment میں رکھیں؛ اسے frontend یا repository میں مت ڈالیں۔

## آف لائن کے بارے میں

PWA app shell اور Firestore کی persistent local cache دستیاب offline behavior فراہم کرتے ہیں۔ ہر فیچر offline نہیں چل سکتا: Google sign-in، Gemini voice transcription/parsing، QuickBooks PDF extraction اور server export کے لیے انٹرنیٹ/backend درکار ہے۔ Offline تبدیلیاں ہر صورت کامیابی سے sync ہونے کی ضمانت نہیں؛ deploy کے بعد حقیقی ڈیوائسز پر pending/synced/conflict status اور Firestore permissions ضرور آزمائیں۔

## Android APK

Cloudflare Pages لنک خود APK نہیں بنتا۔ آسان راستہ PWA کو Chrome سے Install کرنا ہے۔ حقیقی APK/AAB کے لیے بعد میں Trusted Web Activity (Bubblewrap) یا Capacitor build اور Android signing درکار ہوگی۔ APK بنانے سے پہلے deployed HTTPS PWA اور تمام backend routes مکمل طور پر test کریں۔

## Build locally

```bash
npm install
npm run lint
npm run build
```

`dist/` کو Cloudflare Pages پر publish کیا جاتا ہے۔
