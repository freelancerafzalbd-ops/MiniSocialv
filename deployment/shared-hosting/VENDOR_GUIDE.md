# MiniSocial — Real Laravel `vendor/` Folder & cPanel Deployment Guide (বাংলা + English)

> **গুরুত্বপূর্ণ তথ্য (Honest Technical Note):**  
> এই বিল্ড স্যান্ডবক্সে শুধু **Node.js** ইনস্টল করা আছে—এখানে **PHP** বা **Composer** নেই। তাই এই রিপোজিটরির ভেতরে কোনো ভুয়া (fake) `vendor/` ফোল্ডার তৈরি করা হয়নি। নিচের যেকোনো একটি পদ্ধতি ব্যবহার করে আপনি **১০০% আসল (real) `vendor/` ফোল্ডারসহ** cPanel-ready ZIP তৈরি করতে পারবেন—কোনো SSH ছাড়াই!

---

## পদ্ধতি ১: সবচেয়ে সহজ — GitHub Actions দিয়ে আসল `vendor/` সহ ZIP তৈরি (SSH লাগবে না)

1. এই প্রোজেক্টটি আপনার **GitHub** রিপোজিটরিতে Push করুন (AI Studio-এর GitHub sync ব্যবহার করেও করতে পারেন)।
2. GitHub-এ আপনার রিপোজিটরির **Actions** ট্যাবে যান।
3. বাম পাশ থেকে **`Build Laravel cPanel Release (with real vendor/)`** সিলেক্ট করে **`Run workflow`** বাটনে ক্লিক করুন।
4. ২–৩ মিনিট পর বিল্ড শেষ হলে নিচের **Artifacts** সেকশন থেকে **`MiniSocial-cpanel-ready.zip`** ডাউনলোড করুন।
   - এই ZIP-এর ভেতরে থাকবে:
     - সম্পূর্ণ **Laravel 11** সোর্স কোড (`/app`, `/routes`, `/database`, `/bootstrap`, `/public`)
     - আসল PHP 8.3 **`vendor/`** ফোল্ডার (`composer install --no-dev --optimize-autoloader`)
     - বিল্ড করা **React + PWA** ফ্রন্টএন্ড (`public/app/`)
5. cPanel **File Manager**-এ গিয়ে ZIP ফাইলটি আপনার ডোমেইন ফোল্ডারে Upload ও Extract করুন।
6. ডোমেইনের **Document Root** সেট করুন `public` ফোল্ডারে (যেমন `minisocial/public`)।
7. `/.env.cpanel.example` ফাইলটি কপি/রিনেম করে `.env` বানান এবং আপনার MySQL ডাটাবেজ তথ্য দিন:
   ```env
   APP_ENV=production
   APP_DEBUG=false
   APP_URL=https://yourdomain.com
   APP_KEY=base64:...   # নিচের স্টেপে php artisan key:generate অথবা অনলাইন ছাড়া লোকাল PHP থেকে তৈরি করুন
   APP_SIGNING_SECRET=your_random_64_char_secret

   DB_CONNECTION=mysql
   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_DATABASE=your_cpanel_db
   DB_USERNAME=your_cpanel_user
   DB_PASSWORD=your_cpanel_password

   ADMIN_SETUP_PASSCODE=your_one_time_install_passcode
   ```
8. `storage/app/public` ফোল্ডারে ফাইল আপলোড দেখানোর জন্য cPanel Terminal (বা cron job একবার) চালিয়ে symlink তৈরি করুন:
   ```bash
   php artisan storage:link
   ```
9. ব্রাউজারে `https://yourdomain.com/install` ওপেন করে **Super Admin** একাউন্ট তৈরি করুন। ইনস্টল শেষ হলে ইনস্টলার স্বয়ংক্রিয়ভাবে **lock** হয়ে যাবে।

---

## পদ্ধতি ২: আপনার কম্পিউটারে Laragon / XAMPP থাকলে (Local Build)

```bash
# ১) Backend ডিপেন্ডেন্সি ইনস্টল (আসল vendor/ তৈরি হবে)
cd backend
composer install --no-dev --prefer-dist --optimize-autoloader

# ২) ফ্রন্টএন্ড বিল্ড
cd ..
npm install
npm run build

# ৩) বিল্ড করা ফ্রন্টএন্ড Laravel public/ এ কপি (index.php ও .htaccess অক্ষত রেখে)
mkdir -p backend/public/app
cp dist/index.html backend/public/app/index.html
cp -rn dist/* backend/public/
rm -f backend/public/index.html

# ৪) backend/ ফোল্ডারটি (vendor/ সহ) ZIP করে cPanel এ Upload করুন
```

---

## পদ্ধতি ৩: একই ডিজাইনের Android / iOS অ্যাপ (Mobile APK) তৈরি

রুট ফোল্ডারে `capacitor.config.ts` যুক্ত করা হয়েছে (ডার্ক থিম `#101114`, `appId: com.minisocial.app`)। আপনার কম্পিউটারে Node.js ও Android Studio থাকলে:

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android
VITE_API_URL=https://yourdomain.com/api npm run build
npx cap add android
npx cap sync android
npx cap open android
```

এরপর Android Studio থেকে **Build → Build Bundle(s) / APK(s) → Build APK(s)** ক্লিক করলেই একই ডিজাইনের Android অ্যাপ তৈরি হয়ে যাবে।

---

## Shared Hosting Cron Job (Queue Fallback)

SSH বা Supervisor ছাড়া ব্যাকগ্রাউন্ড কাজ চালানোর জন্য cPanel **Cron Jobs**-এ প্রতি মিনিটে এটি যোগ করুন:

```bash
* * * * * /usr/local/bin/php /home/YOUR_CPANEL_USER/minisocial/artisan schedule:run >> /dev/null 2>&1
```

---

## সিকিউরিটি চেকলিস্ট (Production-এর আগে)
- `APP_DEBUG=false` ও `APP_ENV=production` রাখুন।
- `APP_KEY` এবং `APP_SIGNING_SECRET` প্রতিটি সাইটে আলাদা ও শক্তিশালী রাখুন।
- ইনস্টলেশন শেষ হওয়ার পর `ADMIN_SETUP_PASSCODE` `.env` থেকে মুছে দিন (`storage/install.lock` মুছবেন না)।
- Google Sign-In ব্যবহার করলে `.env`-এ `GOOGLE_CLIENT_ID` সেট করুন এবং Google Cloud Console-এ আপনার ডোমেইন যুক্ত করুন।
