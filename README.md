# خبربین

برنامهٔ اندروید برای خواندن خبرهای منابع انگلیسی‌زبان به فارسی. رابط راست‌به‌چپ است، خوراک عکس‌محور را می‌توان با کشیدن صفحه به پایین تازه کرد و گالری عکس‌های خبر داخل برنامه باز می‌شود. در گالری می‌توان عکس‌ها را ورق زد و در محل دلخواه ذخیره کرد.

[دانلود فایل نصب Khabarbin.apk](https://raw.githubusercontent.com/mitez671/khabarbin/main/Khabarbin.apk) · اندروید ۸ به بالا

نسخهٔ ۰٫۲٫۱ بازسازی نسخهٔ آزمایشی است و با کلید تازه امضا شده است. اگر نسخه‌ای با امضای قبلی روی گوشی نصب باشد، این فایل روی همان نصب به‌عنوان به‌روزرسانی پذیرفته نمی‌شود.

## سرور PHP برای cPanel

[دانلود بستهٔ cPanel](https://raw.githubusercontent.com/mitez671/khabarbin/main/downloads/Khabarbin-cPanel.zip) · [راهنمای راه‌اندازی PHP](server-php/README.md)

بستهٔ PHP برای هاست اشتراکی است و با همین APK کار می‌کند. سرور پایتون هم از مسیر زیر قابل راه‌اندازی است.

## خبرهای زنده

برنامه با نمونه‌های آرشیوی باز می‌شود. ترجمه با سرویس سمت سرور انجام می‌شود و متن در خود برنامه نمایش داده می‌شود. سرور، خوراک و صفحهٔ عمومی ناشر را برای متن و عکس‌ها بررسی می‌کند. اگر متن کامل عمومی در دسترس نباشد، برنامه گزیده یا تیتر را برچسب‌گذاری می‌کند. دسترسی به بعضی عکس‌های راه دور به تنظیمات ناشر بستگی دارد.

```bash
python3 -m pip install -r server/requirements.txt
export OPENAI_API_KEY='<server-side translation key>'
export NEWS_ACCESS_TOKEN='<long random app access token>'
python3 server/news.py --host 127.0.0.1 --port 8090
```

سرور را پشت یک پروکسی HTTPS قرار دهید و نشانی و رمز دسترسی را در «تنظیمات اتصال» برنامه وارد کنید. هدر `Authorization` باید به سرور برسد. برای خبرهای دراز، زمان انتظار پروکسی را تا ۳۰۰ ثانیه تنظیم کنید. `OPENAI_MODEL` مدل را تعیین می‌کند. متغیر اختیاری `LICENSED_FULLTEXT_HOSTS` دامنه‌هایی را که ترجمهٔ متن کامل برایشان فعال است محدود می‌کند.

فهرست ۲۵۰ وب‌سایت در `server/sources.txt` و خوراک‌های تنظیم‌شده در `server/feeds.txt` هستند. فهرست پنج بخش دارد و هر بخش ۵۰ سایت را معرفی می‌کند. دریافت زنده از سایت‌های دارای خوراک تنظیم‌شده انجام می‌شود.

## ساخت

به JDK، ابزار `zip`، Python 3.10+، Android SDK Platform 35 و Build Tools نسخهٔ 35.0.0 نیاز است. `ANDROID_HOME` را تنظیم و `bash build.sh` را اجرا کنید. فایل نصب در `out/Khabarbin.apk` ساخته می‌شود.

## عکس‌های نمونه

- [Webb’s First Deep Field (NIRCam Image)](https://esawebb.org/images/weic2209a/) — NASA, ESA, CSA, and STScI.
- [Webb’s First Deep Field (MIRI and NIRCam Images Side by Side)](https://esawebb.org/images/weic2209b/) — NASA, ESA, CSA, STScI, Webb ERO Production Team.

عکس‌های بالا از ESA/Webb با [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) ارائه شده‌اند. عکس‌ها در قاب خوراک برش نمایشی دارند و در گالری کامل نمایش داده می‌شوند.
