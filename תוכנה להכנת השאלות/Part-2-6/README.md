# 💍 מערכת שידוכים - חלקים 2-6
## ניהול משתמשים, התחברות וניהול מערכת

---

## 🚀 התחלה מהירה

### אפשרות 1: Python (מומלץ אם אין Node.js)

#### דרישות:
- Python 3.8+ מותקן
- pip (Package manager של Python)

#### הפעלה:

```bash
# 1. עבור לתיקייה הפרוייקט
cd "D:\פרוייקטים\תוכנה לשידוכים\תוכנה להכנת השאלות\Part-2-6"

# 2. התקן Dependencies
pip install -r requirements.txt

# 3. הרץ את השרת
python server.py
```

השרת יפתח ב: **http://localhost:5000**

---

### אפשרות 2: Node.js (אם מותקן)

#### דרישות:
- Node.js 16+ מותקן
- npm

#### הפעלה:

```bash
# 1. עבור לתיקייה הפרוייקט
cd "D:\פרוייקטים\תוכנה לשידוכים\תוכנה להכנת השאלות\Part-2-6"

# 2. התקן Dependencies
npm install

# 3. הרץ את השרת
npm start

# או למצב פיתוח עם auto-reload:
npm run dev
```

השרת יפתח ב: **http://localhost:3000**

---

## 📋 משתמש לדוגמה

```
שם משתמש: AHARON
סיסמא: 12345678
תפקיד: מנהל ראשי
```

---

## 📁 מבנה הפרוייקט

```
Part-2-6/
├── public/                 # קבצים הסטטיים (HTML/CSS/JS)
│   ├── login.html         # מסך התחברות
│   ├── dashboard.html     # דשבורד ראשי
│   ├── scripts/
│   │   ├── auth.js       # ניהול התחברות
│   │   └── dashboard.js  # לוגיקת הדשבורד
│   └── styles/
│       └── main.css      # עיצוב משותף
├── src/                    # Backend code
│   ├── routes/           # API routes
│   ├── controllers/       # Logic controllers
│   ├── middleware/        # Middleware functions
│   └── utils/            # Utility functions
├── data/                   # מסד נתונים (JSON files)
│   └── users.json        # רשימת משתמשים
├── server.py             # Backend Python Flask
├── server.js             # Backend Node.js Express
├── package.json          # תלויות Node.js
├── requirements.txt      # תלויות Python
└── README.md            # הקובץ הזה
```

---

## 🔐 תכונות הראשון

### ✅ מערכת התחברות
- התחברות עם שם משתמש וסיסמא
- Hashing בטוח של סיסמאות (bcrypt)
- JWT tokens לניהול session
- זיכרון של משתמש מחובר

### ✅ ניהול משתמשים
- יצירת משתמשים חדשים
- 5 סוגי משתמשים:
  - 👑 מנהל ראשי
  - 👔 מנהל רגיל
  - 💑 שדכן
  - 👤 מועמד
  - 💬 ממליץ
- 20+ הרשאות (Permissions)
- RBAC (Role-Based Access Control)

### ✅ דשבורד אישי
- דשבורד שונה לכל תפקיד
- תפריט ניווט דינמי
- שינוי סיסמא
- תצוגת פרופיל

### ✅ Backend API
- REST API מלא
- `/api/auth/login` - התחברות
- `/api/auth/me` - פרטי המשתמש הנוכחי
- `/api/users` - ניהול משתמשים
- `/api/health` - בדיקת תקינות

---

## 🔑 הרשאות (Permissions)

| הרשאה | תיאור |
|------|------|
| `create_user` | יצירת משתמש חדש |
| `change_password` | שינוי סיסמא |
| `add_categories` | הוספת קטגוריות שאלות |
| `approve_categories` | אישור קטגוריות |
| `add_question` | הוספת שאלה |
| `approve_question` | אישור שאלה |
| `add_candidate` | הוספת מועמד |
| `approve_candidate_status` | אישור סטטוס מועמד |
| `change_candidate_status` | שינוי סטטוס מועמד |
| `add_recommendation` | הוספת המלצה |
| `approve_recommendation` | אישור המלצה |
| `add_note` | הוספת הערה |
| `approve_note` | אישור הערה |
| `view_action_history` | צפיה בהיסטוריה |
| `view_other_users_notes` | צפיה בהערות משתמשים אחרים |
| `approve_note_to_candidate` | אישור הערה לעיני המועמד |
| `request_private_match` | בקשת התאמה פרטנית |
| `request_group_match` | בקשת התאמה קבוצתית |
| `view_candidate_answers` | צפיה בתשובות מועמד |
| `send_offers` | שליחת הצעות |
| `edit_user_info` | עריכת מידע משתמש |
| `approve_user_info` | אישור מידע משתמש |

---

## 🎨 עיצוב

- **צבע ראשי**: 🔵 כחול (#667eea)
- **צבע משני**: 🟣 סגול (#764ba2)
- **פונט**: Segoe UI, Tahoma
- **RTL**: עברית מלאה ותמיכה RTL

---

## 📚 API Documentation

### POST `/api/auth/login`
**התחברות**

```json
{
  "username": "AHARON",
  "password": "12345678"
}
```

**Response:**
```json
{
  "success": true,
  "token": "eyJhbGc...",
  "user": {
    "userId": "...",
    "username": "AHARON",
    "userType": "main_admin",
    "profile": {...},
    "permissions": [...]
  }
}
```

### GET `/api/auth/me`
**קבל פרטי המשתמש הנוכחי**

**Headers:**
```
Authorization: Bearer {token}
```

**Response:**
```json
{
  "userId": "...",
  "username": "AHARON",
  "userType": "main_admin",
  "profile": {...},
  "permissions": [...],
  "status": "active"
}
```

### POST `/api/users`
**יצור משתמש חדש**

**Headers:**
```
Authorization: Bearer {token}
```

**Body:**
```json
{
  "username": "rachel",
  "password": "password123",
  "email": "rachel@example.com",
  "userType": "matchmaker",
  "profile": {
    "firstName": "רחל",
    "lastName": "כהן",
    "phone": "050-1234567"
  }
}
```

### GET `/api/users`
**קבל רשימת כל המשתמשים**

**Headers:**
```
Authorization: Bearer {token}
```

**Response:**
```json
[
  {
    "userId": "...",
    "username": "AHARON",
    "email": "aharon@example.com",
    "userType": "main_admin",
    "status": "active",
    "createdAt": "2026-06-18T..."
  }
]
```

---

## 🐛 Troubleshooting

### שגיאה: "Port already in use"
```bash
# אם הפורט תופס, תוכל לשנות את הפורט ב:
# Python: server.py שורה 186 - שנה port=5000 ל-port=5001
# Node.js: server.js שורה 173 - שנה PORT = 3000 ל-PORT = 3001
```

### שגיאה: "Module not found"
```bash
# Python
pip install -r requirements.txt

# Node.js
npm install
```

### שגיאה: "Database locked"
- סגור את כל חלונות השרת האחרים
- מחק את הקבצים ב-`data/` folder (למעט `users.json`)

---

## 📝 הערות חשובות

1. **בסיס הנתונים**: כרגע משתמשים JSON files לשמירה. בעתיד נוכל לעבור ל-SQLite או PostgreSQL.

2. **JWT Secret**: בדוק שתחליף את `JWT_SECRET` בקוד לערך בטוח יותר לפרודקשן.

3. **CORS**: כל הבקשות מותרות כרגע. בפרודקשן, צריך להגביל CORS.

4. **HTTPS**: בפרודקשן, תמיד השתמש ב-HTTPS.

5. **Password Reset**: עדיין לא מיוצא (עבור חלק 4 השלימו בשלב יתר).

---

## 🚀 הצעדים הבאים

- **חלק 2**: שאלון למועמדים
- **חלק 3**: מערכת התאמות
- **חלק 5**: ארכיון וסטטוסים
- **חלק 6**: Back-Office ודוחות

---

## 📞 תמיכה

אם יש בעיה כלשהי, בדוק:
1. שהשרת רץ (`python server.py` או `npm start`)
2. שהדפדפן פתוח ב-`http://localhost:5000` או `http://localhost:3000`
3. שהנתונים בקובץ `data/users.json` תקינים
4. בדוק את ה-Console של ה-Browser (F12) לשגיאות

---

**🌟 בהצלחה בפיתוח! 🌟**
