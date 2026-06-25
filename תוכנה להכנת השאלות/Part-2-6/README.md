# 💍 מערכת שידוכים (Shiduchim Matchmaking System)

מערכת לניהול שידוכים: מועמדים, שאלונים, התאמות, הרשאות, העלאת מסמכים ותמונות, ותמיכה רב-לשונית (עברית / אנגלית / אידיש).

- **Backend:** Python + Flask, אימות JWT, הרשאות RBAC.
- **Frontend:** HTML/CSS/JS וניל (ללא framework).
- **אחסון:** SQLite (קובץ `data/shiduchim.db`, נבנה אוטומטית מקובצי ה-JSON בהפעלה ראשונה).

---

## 🚀 הרצה מקומית

דרישות: Python 3.9+

```bash
pip install -r requirements.txt
python server.py
```

השרת יעלה ב-**http://localhost:5000** — היכנס דרך `http://localhost:5000/login.html`.

### משתמש ברירת מחדל
```
שם משתמש: AHARON
סיסמא:    12345678
תפקיד:    מנהל ראשי
```

---

## ☁️ פריסה לענן (Railway)

הפרויקט מוכן לפריסה ב-[Railway](https://railway.app):

1. New Project → Deploy from GitHub repo → בחר את הריפו הזה.
2. Railway מזהה Python אוטומטית ומריץ לפי `Procfile` (gunicorn).
3. הוסף משתנה סביבה `JWT_SECRET` עם מחרוזת סודית ארוכה.
4. (מומלץ) הוסף Volume ממופה ל-`/data` כדי שהנתונים יישמרו בין פריסות.

קבצי הפריסה: `Procfile`, `railway.json`, `requirements.txt` (כולל gunicorn).

---

## 👥 סוגי משתמשים (7)

| סוג | תיאור |
|-----|-------|
| `main_admin` | מנהל ראשי — ללא מגבלות |
| `admin` | מנהל מערכת |
| `matchmaker` | שדכן |
| `candidate` | מועמד (ממלא שאלון, צופה בהצעות) |
| `recommender` | ממליץ |
| `medical_matchmaker` | שדכן רפואי — גישה לנתונים רפואיים |
| `medical_expert` | מומחה רפואי — גישה לנתונים רפואיים |

---

## ✨ יכולות עיקריות

- **משתמשים והרשאות:** RBAC עם ~30 הרשאות. שם משתמש באנגלית + בדיקת זמינות. סיסמא ראשונית = מספר זיהוי, עם חובת החלפה לסיסמא חזקה בכניסה ראשונה.
- **מועמדים:** פרטים מלאים, אימות ת.ז. ישראלית, סטטוסים והיסטוריה, קרובי משפחה ופסולי חיתון.
- **שאלון:** סוגי שאלות מגוונים, סולם חשיבות 0–10 לכל שאלה, תאריך עברי/לועזי.
- **נראות שדות:** כל שדה בפרופיל מסומן ציבורי / פרטי / רפואי — ברירת מחדל גלובלית + override פר-מועמד.
- **קבצים ותמונות:** העלאת תמונות ומסמכים לתיק המועמד, עם הרשאת צפייה פר-קובץ (קבוצתי או פרטני).
- **התאמות:** אלגוריתם משוקלל, חסימת פסולי חיתון, אזהרה אדומה בעקיפת מנהל ראשי.
- **רב-לשוני:** עברית / אנגלית / אידיש עם החלפת כיוון RTL/LTR.

---

## 📁 מבנה הפרויקט

```
.
├── server.py            # Backend Flask — כל ה-API
├── db.py                # שכבת אחסון SQLite (+ מיגרציה אוטומטית מ-JSON)
├── requirements.txt     # תלויות Python
├── Procfile             # הגדרת הרצה ל-Railway (gunicorn)
├── railway.json         # הגדרות פריסה
├── public/              # Frontend (HTML/CSS/JS)
│   ├── login.html
│   ├── dashboard.html
│   ├── questionnaire.html
│   └── scripts/         # auth.js, dashboard.js, questionnaire.js, i18n.js
└── data/                # נתוני זרע (JSON) → נטענים ל-SQLite בהפעלה ראשונה
    ├── users.json
    ├── candidates.json
    ├── questions.json
    ├── categories.json
    └── ...
```

---

## 🔌 נקודות קצה מרכזיות (API)

- `POST /api/auth/login` — התחברות
- `POST /api/auth/change-password` — החלפת סיסמא (אכיפת סיסמא חזקה)
- `GET/POST /api/users`, `POST /api/users/check-username` — ניהול משתמשים
- `GET/POST /api/candidates`, `GET /api/candidates/<id>` — מועמדים
- `POST/GET /api/candidates/<id>/files`, `GET/DELETE /api/files/<id>` — קבצים
- `GET/PUT /api/field-visibility/defaults`, `PUT /api/candidates/<id>/field-visibility` — נראות שדות
- `GET /api/matches/find-best` — התאמות
- `POST /api/convert-date`, `POST /api/validate-id` — כלים

פירוט מלא של המערכת נמצא ב-[PROJECT_SUMMARY.md](PROJECT_SUMMARY.md).
