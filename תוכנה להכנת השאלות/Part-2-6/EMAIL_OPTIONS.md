# שליחת מיילים מהמערכת — סקירת אפשרויות להחלטה

> מסמך החלטה למערכת "השידוך שלי". עודכן: 29/06/2026.
> נכתב כך שניתן להעבירו ליועץ טכני. גרסה אנגלית מלאה מופיעה בהמשך המסמך.

---

## רקע: מה המערכת עושה
המערכת מסייעת לשדכן. מועמדים ומועמדות נרשמים ל**מאגר אחד**, ממלאים שאלון שמפרט מה הם מחפשים בצד השני, והמערכת מבצעת **התאמה אוטומטית לפי הקריטריונים** ומציגה לשדכן זוגות מתאימים. מכאן השדכן פועל כרגיל — פונה להורים או למועמדים ומציע את ההתאמה שהמערכת מצאה. ההתאמה היא תמיד בין מועמד למועמדת (מינים מנוגדים) — דרישת יסוד.

## העיקרון המנחה לגבי מייל: הודעות בלבד, אפס מידע אישי
**אסור** לשלוח במייל מידע אישי לצד שלישי — לא שם של מועמד, לא פרטים אישיים, ובוודאי לא מידע רפואי. המייל משמש אך ורק ל**הודעות טכניות** שמפנות את הנמען **להיכנס למערכת** כדי לצפות או לפעול.

**מה כן יישלח (דוגמאות):**
1. סטטוס רישום — התחל / המשך / עוד לא סיימת / הרישום הושלם.
2. בקשה למלא, להשלים או לתקן את השאלון/הרישום.
3. "יש לך התאמה — אנא קבע פגישה" (בלי שום פרט על הצד השני).
4. התקשרות בין השדכן/המערכת לבין המועמד/ת.
5. "יש מידע חדש הממתין לאישורך — היכנס, צפה ואשר".
6. "נכנסה המלצה חדשה לאישור".
7. איפוס סיסמה, סיכום הרשמה.

כל ההודעות האלה הן **טקסט קבוע (תבנית) + קישור למערכת**. אין בהן נתונים רגישים.

**החריג היחיד:** המידע האישי היחיד שעשוי להישלח הוא התיק/התשובות/ההמלצות של המועמד — **אל עצמו** (זה בסדר), או כשמועמד מבקש לשלוח את המידע שלו **לגורם חיצוני**. למקרה האחרון מוצע מנגנון בקרה (סעיף 6).

## המשמעות לבחירת הפתרון
מכיוון שבמייל אין מידע רגיש, חשש-הפרטיות הכבד כמעט נעלם. נשארים שני שיקולים עיקריים:
1. **אמינות מסירה** — שההודעה תגיע לתיבה ולא תיפול לספאם.
2. **פשטות ועלות**.

בדיוק לשם "הודעות אוטומטיות מתוכנה" קיימים **שירותי מייל ייעודיים (Transactional Email)** — זה השימוש שהם נבנו עבורו.

## האפשרויות הטכניות

### א. SMTP דרך תיבת Gmail קיימת
שליחה דרך חשבון Gmail רגיל (עם "סיסמת אפליקציה" ואימות דו-שלבי).
- ✅ חינמי, הקמה של כ-10 דקות, מוכר.
- ❌ מוגבל ל-~500 מיילים ביום; הכתובת היא ה-Gmail שלך; גוגל עלולה לסמן שליחה מרובה כספאם; השדה "מאת" יראה `via gmail`.
- **מתאים ל:** התחלה, נפח קטן, בדיקות.

### ב. שירות מייל ייעודי (מומלץ לפרודקשן)
שירות שנבנה בדיוק לשליחה אוטומטית מתוכנה: **Brevo, SendGrid, Mailgun, Amazon SES, Postmark, Resend**.
- ✅ מסירה מצוינת, מגבלות גבוהות, סטטיסטיקות, יציבות.
- ✅ שולח מ**הדומיין שלך** (`info@your-domain.com`) — נראה אמין ומקצועי.
- ❌ הקמה מעט יותר טכנית + דרוש **דומיין** משלך לאימות (SPF/DKIM).
- **מתאים ל:** מערכת אמיתית בפרודקשן.

### ג. Gmail API (OAuth)
חיבור "רשמי" לחשבון גוגל דרך הרשאות במקום סיסמה.
- ✅ מאובטח יותר מ-SMTP; שולח מהחשבון שלך.
- ❌ הקמה מורכבת (אישור אפליקציה מול גוגל); אותן מגבלות נפח של Gmail.
- **מתאים ל:** רק אם רוצים דווקא Gmail בצורה מאובטחת.

### ד. שרת מייל עצמאי
להקים שרת SMTP משלנו. ❌ **לא מומלץ** — תחזוקה כבדה ובעיות מסירה קשות. נזכר לשם שלמות בלבד.

## טבלת השוואה

| קריטריון | א. Gmail SMTP | ב. שירות ייעודי | ג. Gmail API |
|---|---|---|---|
| עלות (נפח קטן) | חינם | חינם–זול | חינם |
| קלות הקמה | קלה מאוד | בינונית | מורכבת |
| מסירה / לא-ספאם | בינונית | מצוינת | בינונית |
| מגבלת שליחה | ~500/יום | גבוהה מאוד | ~500/יום |
| שולח מהדומיין שלך | לא | כן | לא |
| צריך דומיין? | לא | כן (מומלץ) | לא |
| מתאים לפרודקשן | חלקית | כן | חלקית |

**טווחי מחיר משוער** (לאימות מול דפי התמחור — משתנים): Brevo / SendGrid — שכבה חינמית של ~100–300 מיילים ביום; בתשלום ~$15–25 לחודש לעשרות אלפים. Amazon SES — ~$0.10 לכל 1000 מייל (הזול ביותר, אך טכני יותר).

## 6. החריג: שליחת התיק האישי לגורם חיצוני — עם בקרה
לפי הדרישה, פעולה כזו תתאפשר רק תחת בקרה הדוקה, כדי לוודא שהמועמד הזדהה פיזית בפני המנהל וביצע את הפעולה במודע:
- הפעולה מתבצעת **רק ממחשב-מנהל מורשה, באתר/כתובת מורשים, ועם סיסמה מיוחדת ("סיסמת-על") שהמנהל מקליד**.
- מומלץ שגם כאן יישלח **קישור מאובטח לצפייה** (עם תוקף מוגבל) במקום לצרף את הקובץ עצמו.
- רכיבים טכניים: אישור-מנהל + סיסמת-על נפרדת + הגבלת מקור (IP/דומיין מורשה) + רישום ביומן הביקורת.

## המלצה
- **להתחלה ובדיקות:** Gmail SMTP — לחבר ולראות שהזרימה עובדת.
- **לפרודקשן:** שירות Transactional (Brevo או SendGrid ידידותיים) + רצוי דומיין משלך. כיוון שמדובר ב**הודעות בלבד**, השכבה החינמית כנראה תספיק לאורך זמן.
- **כלל ברזל:** כל מייל = תבנית קבועה + קישור למערכת, אפס נתונים אישיים. המבנה בקוד כמעט זהה בכל השיטות, כך שאפשר להתחיל ב-Gmail ולהחליף ספק בהמשך בקלות.

## מה כדאי לברר עם היועץ
1. כמה הודעות בחודש צפויות? (עשרות / מאות / אלפים)
2. יש דומיין משלך, או שנרכוש?
3. איזה ספק Transactional מתאים ל-Flask על Railway בנפח כזה?
4. אישור שהגישה "קישור במקום מידע" היא הנכונה.

---
---

# Email Sending from the System — Options Overview (English)

> Decision document for the "HaShidduch Sheli" matchmaking system. Updated: 2026-06-29.

## Background: what the system does
The system assists a matchmaker (shadchan). Male and female candidates register into **one shared pool** and fill in a questionnaire describing what they seek in the other side. The system performs **automatic matching by those criteria** and presents suitable pairs to the matchmaker. From there the matchmaker proceeds as usual — contacting the parents or the candidates and proposing the match the system found. A match is always between a male and a female candidate (opposite genders) — a foundational requirement.

## Guiding principle for email: notifications only, zero personal data
It is **forbidden** to email personal information to a third party — not a candidate's name, not personal details, and certainly not medical information. Email is used **only for technical notifications** that direct the recipient to **log into the system** to view or act.

**What may be sent (examples):**
1. Registration status — start / continue / not finished yet / registration complete.
2. A request to fill, complete, or correct the questionnaire/registration.
3. "You have a match — please schedule a meeting" (with no detail about the other side).
4. Communication between the matchmaker/system and the candidate.
5. "There is new information awaiting your approval — log in, view, and approve."
6. "A new recommendation has arrived for approval."
7. Password reset, registration summary.

All of these are **fixed template text + a link to the system**. They contain no sensitive data.

**The only exception:** the only personal information that may be sent is the candidate's own file/answers/recommendations — **to themselves** (which is fine), or when a candidate chooses to send their own information **to an external party**. For the latter, a control mechanism is proposed (section 6).

## Why this matters for the choice
Because no sensitive data travels by email, the heavy privacy concern almost disappears. Two main considerations remain:
1. **Deliverability** — that the message reaches the inbox and does not land in spam.
2. **Simplicity and cost**.

This is exactly what **Transactional Email services** were built for — automated, software-generated messages.

## Technical options

### A. SMTP via an existing Gmail mailbox
Send through a regular Gmail account (with an "App Password" and two-factor auth).
- ✅ Free, ~10-minute setup, familiar.
- ❌ Limited to ~500 emails/day; the From address is your Gmail; Google may flag bulk sending as spam; the "From" shows `via gmail`.
- **Good for:** getting started, low volume, testing.

### B. A dedicated transactional service (recommended for production)
A service built precisely for automated sending from software: **Brevo, SendGrid, Mailgun, Amazon SES, Postmark, Resend**.
- ✅ Excellent deliverability, high limits, statistics, stability.
- ✅ Sends from **your own domain** (`info@your-domain.com`) — looks trustworthy and professional.
- ❌ Slightly more technical setup + requires **your own domain** for verification (SPF/DKIM).
- **Good for:** a real production system.

### C. Gmail API (OAuth)
An "official" connection to a Google account via permissions instead of a password.
- ✅ More secure than SMTP; sends from your account.
- ❌ Complex setup (Google app approval); same Gmail volume limits.
- **Good for:** only if you specifically want Gmail, securely.

### D. Self-hosted mail server
Running our own SMTP server. ❌ **Not recommended** — heavy maintenance and severe deliverability problems. Mentioned only for completeness.

## Comparison table

| Criterion | A. Gmail SMTP | B. Dedicated service | C. Gmail API |
|---|---|---|---|
| Cost (low volume) | Free | Free–cheap | Free |
| Ease of setup | Very easy | Medium | Complex |
| Deliverability | Medium | Excellent | Medium |
| Sending limit | ~500/day | Very high | ~500/day |
| Sends from your domain | No | Yes | No |
| Needs a domain? | No | Yes (recommended) | No |
| Production-ready | Partially | Yes | Partially |

**Approximate pricing** (verify against current pricing pages — subject to change): Brevo / SendGrid — free tier of ~100–300 emails/day; paid from ~$15–25/month for tens of thousands. Amazon SES — ~$0.10 per 1,000 emails (cheapest, but more technical).

## 6. The exception: sending a candidate's own file to an external party — with control
Per the requirement, such an action would be allowed only under tight control, to ensure the candidate identified themselves in person to the admin and performed the action knowingly:
- The action runs **only from an authorized admin computer, on an authorized site/URL, and with a special password ("super password") typed by the admin**.
- It is recommended that here too a **secure, time-limited view link** is sent instead of attaching the file itself.
- Technical components: admin approval + a separate super-password + source restriction (authorized IP/domain) + an entry in the audit log.

## Recommendation
- **To start and test:** Gmail SMTP — connect and confirm the flow works.
- **For production:** a transactional service (Brevo or SendGrid are beginner-friendly) + ideally your own domain. Since this is **notifications only**, the free tier will likely suffice for a long time.
- **Iron rule:** every email = fixed template + a link to the system, zero personal data. The code structure is nearly identical across methods, so you can start with Gmail and switch providers later easily.

## What to clarify with the consultant
1. How many messages per month are expected? (tens / hundreds / thousands)
2. Do you have your own domain, or should one be purchased?
3. Which transactional provider suits Flask on Railway at this volume?
4. Confirmation that the "link instead of data" approach is the right one.
