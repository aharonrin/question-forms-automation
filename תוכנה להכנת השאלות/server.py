#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os
import sys
import json
from datetime import datetime
from flask import Flask, render_template, request, jsonify
from flask_cors import CORS

app = Flask(__name__, static_folder='static', template_folder='templates')
CORS(app)

# Google Sheets API setup
SPREADSHEET_ID = '1MCSqU5JBW5el-VIfbG-4uRnyxB1c_5Ox'
USE_TEST_DATA = os.environ.get('USE_TEST_DATA', 'true').lower() == 'true'

# Test data (demo)
TEST_DATA = [
    {
        'תאריך עברי': 'ו\' שבת ואתחנן, י\' י"א מנחם אב',
        'תיאור הטופס': 'שאלה על פרשת השבוע',
        'השאלה': 'מה היה המטרה של משה בעת לקיחת הלוחות?',
        'תשובה 1': 'להראות לעם את חמרת הדין',
        'תשובה 2': 'להשמר מהתגובה הקשה של ה\'',
        'תשובה 3': 'להעביר את התורה בדרך ישירה',
        'תשובה נכונה': 2
    },
    {
        'תאריך עברי': 'ו\' שבת ואתחנן, י\' י"א מנחם אב',
        'תיאור הטופס': 'שאלת הבנה',
        'השאלה': 'איזו מצוה מוזכרת בפרשה?',
        'תשובה 1': 'מצוות כיבוד אב ואם',
        'תשובה 2': 'מצוות שבת',
        'תשובה 3': 'מצוות תפילין',
        'תשובה נכונה': 1
    },
    {
        'תאריך עברי': 'ו\' שבת ואתחנן, י\' י"א מנחם אב',
        'תיאור הטופס': 'שאלת יישום',
        'השאלה': 'מה ההיעות של הדעה בפרשה?',
        'תשובה 1': 'לשמור על האלוהים',
        'תשובה 2': 'לדעת שיש אלוהים',
        'תשובה 3': 'לאהוב את ה\' בכל הלב',
        'תשובה נכונה': 3
    },
    {
        'תאריך עברי': 'א\' שבת יתרו, ד\' י"ח תשרי',
        'תיאור הטופס': 'שאלה ראשונה',
        'השאלה': 'כמה דברות ניתנו בסיני?',
        'תשובה 1': '5 דברות',
        'תשובה 2': '10 דברות',
        'תשובה 3': '13 דברות',
        'תשובה נכונה': 2
    },
    {
        'תאריך עברי': 'א\' שבת יתרו, ד\' י"ח תשרי',
        'תיאור הטופס': 'שאלה שנייה',
        'השאלה': 'מה הייתה הגדולה של יתרו?',
        'תשובה 1': 'היה כוהן לחצאים',
        'תשובה 2': 'היה שופט וטבח',
        'תשובה 3': 'היה זקן בישראל',
        'תשובה נכונה': 2
    },
    {
        'תאריך עברי': 'א\' שבת יתרו, ד\' י"ח תשרי',
        'תיאור הטופס': 'שאלה שלישית',
        'השאלה': 'איזה נושא דן משה עם יתרו?',
        'תשובה 1': 'הקרבנות בהר סיני',
        'תשובה 2': 'הטיפול שלו בדיני עם ישראל',
        'תשובה 3': 'עתיד בני ישראל',
        'תשובה נכונה': 2
    }
]

def get_sheets_data():
    """Get data from Google Sheets or test data"""
    if USE_TEST_DATA:
        return TEST_DATA

    try:
        from google.oauth2.service_account import Credentials
        import gspread

        # Using environment variable or service account JSON
        creds_json = os.environ.get('GOOGLE_CREDENTIALS_JSON')
        if creds_json:
            creds_dict = json.loads(creds_json)
        else:
            # Fallback: try to load from file
            creds_dict = json.load(open('credentials.json'))

        credentials = Credentials.from_service_account_info(
            creds_dict,
            scopes=['https://www.googleapis.com/auth/spreadsheets.readonly']
        )

        gc = gspread.authorize(credentials)
        spreadsheet = gc.open_by_key(SPREADSHEET_ID)
        worksheet = spreadsheet.sheet1

        # Read all data
        rows = worksheet.get_all_records()
        return rows
    except Exception as e:
        print(f"Error reading sheets: {e}")
        print("Falling back to test data")
        return TEST_DATA

def group_questions_by_date(rows):
    """Group questions by Hebrew date"""
    by_date = {}
    for row in rows:
        date = row.get('תאריך עברי') or row.get('K')  # Try column K or named column
        if date:
            if date not in by_date:
                by_date[date] = []

            question_data = {
                'question': row.get('השאלה') or row.get('E'),
                'answers': [
                    row.get('תשובה 1') or row.get('F'),
                    row.get('תשובה 2') or row.get('G'),
                    row.get('תשובה 3') or row.get('H'),
                ],
                'correct': int(row.get('תשובה נכונה') or row.get('I')) if row.get('תשובה נכונה') or row.get('I') else 0,
                'description': row.get('תיאור הטופס') or row.get('D')
            }
            by_date[date].append(question_data)

    return by_date

@app.route('/')
def index():
    """Main page"""
    return render_template('index.html')

@app.route('/api/dates')
def get_dates():
    """Get list of available dates"""
    try:
        data = get_sheets_data()
        by_date = group_questions_by_date(data)
        dates = list(by_date.keys())
        return jsonify({'dates': dates})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/questions/<date>')
def get_questions(date):
    """Get questions for a specific date"""
    try:
        data = get_sheets_data()
        by_date = group_questions_by_date(data)

        if date not in by_date:
            return jsonify({'error': 'Date not found'}), 404

        questions = by_date[date]
        # Remove correct answer from client side
        client_questions = []
        for q in questions:
            client_q = {
                'question': q['question'],
                'answers': q['answers'],
                'description': q.get('description', '')
            }
            client_questions.append(client_q)

        return jsonify({
            'date': date,
            'questions': client_questions
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/submit', methods=['POST'])
def submit_answers():
    """Submit answers and calculate score"""
    try:
        data = request.json
        date = data.get('date')
        answers = data.get('answers')  # List of selected answers (0, 1, or 2)

        sheets_data = get_sheets_data()
        by_date = group_questions_by_date(sheets_data)

        if date not in by_date:
            return jsonify({'error': 'Date not found'}), 404

        questions = by_date[date]

        # Check answers
        results = []
        score = 0
        for i, q in enumerate(questions):
            correct = q['correct'] - 1  # Convert to 0-indexed
            selected = answers[i] if i < len(answers) else -1
            is_correct = selected == correct

            if is_correct:
                score += 33  # 33 points per question (3 questions = 99 points, rounding to 100)

            results.append({
                'question': q['question'],
                'description': q.get('description', ''),
                'selected': selected,
                'correct': correct,
                'answers': q['answers'],
                'is_correct': is_correct
            })

        # Round score to 100
        final_score = min(100, int((score / 99) * 100)) if score < 99 else 100

        return jsonify({
            'score': final_score,
            'results': results
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/static/<path:filename>')
def static_files(filename):
    """Serve static files"""
    return app.send_static_file(filename)

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5000))
    app.run(debug=True, host='0.0.0.0', port=port)
