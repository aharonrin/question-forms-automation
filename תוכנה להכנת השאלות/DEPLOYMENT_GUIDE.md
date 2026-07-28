# 🚀 Railway Deployment Guide

## סיכום המערכת

יישום Flask מלא לטופסי שאלות עם:

### Features ✅
1. **Email Registration** - משתמשים חדשים ממלאים פרטים (שם, משפחה, עיר, טלפון)
2. **User Confirmation** - משתמשים קיימים מאושרים בשאלה "האם זה אתה?"
3. **Quiz System** - תאריכים + 3 שאלות לתאריך + scoring
4. **Database** - SQLite (students + results)
5. **Google Sheets Export** - תוצאות משפחיות ל-Google Drive (monthly files)
6. **PDF Export** - אפשרות לשלוח PDF לנבחן

---

## Railway Deployment Steps

### 1. Prepare Google Sheets (Optional but Recommended)

**אם אתה רוצה שהתוצאות תיצאו ל-Google Sheets:**

1. Go to https://console.cloud.google.com
2. Create new project
3. Enable: Google Sheets API + Google Drive API
4. Create Service Account:
   - APIs & Services → Credentials
   - Create Credentials → Service Account
   - Download JSON key
5. Create folder in Google Drive: "Question Forms Results"
6. Share folder with service account email (from JSON)

**Get these values:**
- `GOOGLE_CREDENTIALS_JSON` = entire JSON file content (as string)
- `GOOGLE_SHEETS_FOLDER_ID` = folder ID from URL (example: `1a2b3c...`)

### 2. Set Railway Environment Variables

Go to Railway Dashboard → Project → Variables:

```
USE_TEST_DATA=false

GOOGLE_CREDENTIALS_JSON={"type":"service_account","project_id":"...","..."}

GOOGLE_SHEETS_FOLDER_ID=1a2b3c4d5e6f7g8h9i0j

FLASK_ENV=production

JWT_SECRET=your-random-secret-key-here
```

### 3. Deploy

1. Push code to GitHub (already done ✅)
2. Go to https://railway.app
3. New Project → GitHub
4. Select: `aharonrin/question-forms-automation`
5. Set environment variables (above)
6. Deploy ✅

### 4. Get Your URL

After deploy:
- Railway Dashboard → Deployments
- Copy the URL (example: `https://question-forms-automation-production.up.railway.app`)

**Share this link with users!**

---

## How It Works

```
User visits: https://question-forms-automation-production.up.railway.app

1. Email entry
   ↓
2. If new: Registration form
   If existing: Confirmation screen
   ↓
3. Date selection
   ↓
4. Answer 3 questions
   ↓
5. Get score + results
   ↓
6. (Optional) Check "send PDF"
   ↓
7. Results auto-saved to:
   - SQLite DB (Railway volume)
   - Google Sheets (if configured)
```

---

## Database

Data saved in Railway volume at: `/data/quiz_data.db`

Includes:
- Students table: email, name, family, city, phone, created_at
- Results table: email, date, score, answers, created_at

---

## Troubleshooting

**Q: Google Sheets not saving results**
A: Check GOOGLE_CREDENTIALS_JSON and GOOGLE_SHEETS_FOLDER_ID env vars

**Q: Users can't access the app**
A: Check Railway logs (Deployments tab)

**Q: Database data lost after restart**
A: Add a Volume in Railway (already done if deployed correctly)

---

## Testing Locally Before Deploy

```bash
cd "D:\...\תוכנה להכנת השאלות"
pip install -r requirements.txt
export USE_TEST_DATA=true
python server.py
# Visit http://localhost:5000
```

---

## Features Ready ✅

- [x] Email entry
- [x] Registration form
- [x] Confirmation for existing users
- [x] Date selection
- [x] Quiz scoring
- [x] Results display
- [x] PDF export checkbox
- [x] SQLite persistence
- [x] Google Sheets export
- [x] Railway deployment ready

