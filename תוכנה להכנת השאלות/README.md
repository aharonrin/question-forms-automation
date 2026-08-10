# 📝 Question Forms Automation

Dynamic Hebrew test forms application that reads questions from Google Sheets and provides instant scoring.

## 🎯 Features

- **Google Sheets Integration** — Read questions directly from a spreadsheet
- **Dynamic Forms** — Automatically generates quizzes based on Hebrew dates
- **Instant Scoring** — Real-time answer validation with visual feedback (0-100%)
- **Hebrew Support** — Full RTL interface in Hebrew
- **Responsive Design** — Works on desktop and mobile
- **Railway Ready** — One-click deployment with Docker

## 🚀 Quick Start

### Local Development

```bash
# Install dependencies
pip install -r requirements.txt

# Set test data mode
export USE_TEST_DATA=true

# Run server
python server.py
```

Visit `http://localhost:5000`

### With Google Sheets (Production)

1. Set up Google Sheets API credentials
2. Export credentials as JSON
3. Set environment variable:
   ```bash
   export GOOGLE_CREDENTIALS_JSON='{"type":"service_account",...}'
   export USE_TEST_DATA=false
   ```
4. Update `SPREADSHEET_ID` in `server.py`

## 📊 Google Sheets Format

Expected columns:
- **K** — תאריך עברי (Hebrew date)
- **D** — תיאור הטופס (Form description)
- **E** — השאלה (Question)
- **F, G, H** — תשובה 1, 2, 3 (Answer options)
- **I** — תשובה נכונה (1, 2, or 3 for correct answer)

## 🛠️ Deployment

### Railway

```bash
# Push to GitHub
git push origin main

# Connect to Railway
# 1. Create new project
# 2. Connect GitHub repo
# 3. Set variables:
#    - GOOGLE_CREDENTIALS_JSON (if using real Sheets)
#    - USE_TEST_DATA=false (if using real Sheets)
```

### Environment Variables

- `PORT` — Port to run on (default: 5000)
- `FLASK_ENV` — development/production
- `USE_TEST_DATA` — true/false (use included test data)
- `GOOGLE_CREDENTIALS_JSON` — Google service account credentials (JSON string)

## 📁 Project Structure

```
.
├── server.py              # Flask backend
├── requirements.txt       # Python dependencies
├── Dockerfile            # Docker configuration
├── Procfile              # Heroku/Railway config
├── templates/
│   └── index.html        # Main HTML template
└── static/
    ├── script.js         # Frontend logic
    └── style.css         # Styling
```

## 🎨 UI Flow

1. **Date Selection** — Choose a date from available options
2. **Quiz** — Answer 3 questions per date
3. **Results** — View score and correct answers

## 📋 Test Data

Includes sample data with 2 dates and 3 questions each:
- ו' שבת ואתחנן (Parsha Va'etchanan)
- א' שבת יתרו (Parsha Yitro)

## 🔧 Development

Run tests locally:
```bash
export USE_TEST_DATA=true
python -c "
import server
data = server.get_sheets_data()
by_date = server.group_questions_by_date(data)
print(f'Dates: {list(by_date.keys())}')
"
```

## 📄 License

MIT — Feel free to use and modify

## 👤 Author

Created for Hebrew education automation
# Updated deployment
