#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os
import sys
import json
import sqlite3
from datetime import datetime
from flask import Flask, render_template, request, jsonify, send_file
from flask_cors import CORS
from io import BytesIO
from reportlab.lib.pagesizes import letter, A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from reportlab.lib import colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
import threading

app = Flask(__name__, static_folder='static', template_folder='templates')
CORS(app)

# Database setup
DB_PATH = 'quiz_data.db'

def init_db():
    """Initialize database with required tables"""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()

    # Students table
    c.execute('''
        CREATE TABLE IF NOT EXISTS students (
            email TEXT PRIMARY KEY,
            first_name TEXT NOT NULL,
            last_name TEXT NOT NULL,
            city TEXT NOT NULL,
            phone TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')

    # Results table
    c.execute('''
        CREATE TABLE IF NOT EXISTS results (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            date_hebrew TEXT NOT NULL,
            score INTEGER NOT NULL,
            answers TEXT NOT NULL,
            pdf_sent BOOLEAN DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (email) REFERENCES students(email)
        )
    ''')

    conn.commit()
    conn.close()

init_db()

# Google Sheets API setup
SPREADSHEET_ID = '1MCSqU5JBW5el-VIfbG-4uRnyxB1c_5Ox'
USE_TEST_DATA = os.environ.get('USE_TEST_DATA', 'true').lower() == 'true'

# Test data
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
        creds_json = os.environ.get('GOOGLE_CREDENTIALS_JSON')
        if creds_json:
            creds_dict = json.loads(creds_json)
        else:
            creds_dict = json.load(open('credentials.json'))
        credentials = Credentials.from_service_account_info(
            creds_dict,
            scopes=['https://www.googleapis.com/auth/spreadsheets.readonly']
        )
        gc = gspread.authorize(credentials)
        spreadsheet = gc.open_by_key(SPREADSHEET_ID)
        worksheet = spreadsheet.sheet1
        rows = worksheet.get_all_records()
        return rows
    except Exception as e:
        print(f"Error reading sheets: {e}")
        return TEST_DATA

def group_questions_by_date(rows):
    """Group questions by Hebrew date"""
    by_date = {}
    for row in rows:
        date = row.get('תאריך עברי') or row.get('K')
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

# ==================== API ENDPOINTS ====================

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
        client_questions = []
        for q in questions:
            client_q = {
                'question': q['question'],
                'answers': q['answers'],
                'description': q.get('description', '')
            }
            client_questions.append(client_q)
        return jsonify({'date': date, 'questions': client_questions})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/student/check', methods=['POST'])
def check_student():
    """Check if student exists and return name"""
    try:
        data = request.json
        email = data.get('email', '').lower()
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT first_name, last_name FROM students WHERE email = ?', (email,))
        result = c.fetchone()
        conn.close()
        if result:
            return jsonify({
                'exists': True,
                'name': f"{result[0]} {result[1]}"
            })
        return jsonify({'exists': False})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/student/register', methods=['POST'])
def register_student():
    """Register new student"""
    try:
        data = request.json
        email = data.get('email', '').lower()
        first_name = data.get('first_name', '')
        last_name = data.get('last_name', '')
        city = data.get('city', '')
        phone = data.get('phone', '')
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            INSERT OR REPLACE INTO students
            (email, first_name, last_name, city, phone)
            VALUES (?, ?, ?, ?, ?)
        ''', (email, first_name, last_name, city, phone))
        conn.commit()
        conn.close()
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/submit', methods=['POST'])
def submit_answers():
    """Submit answers and calculate score"""
    try:
        data = request.json
        email = data.get('email', '').lower()
        date = data.get('date')
        answers = data.get('answers')
        send_pdf = data.get('send_pdf', False)
        sheets_data = get_sheets_data()
        by_date = group_questions_by_date(sheets_data)
        if date not in by_date:
            return jsonify({'error': 'Date not found'}), 404
        questions = by_date[date]
        results = []
        score = 0
        for i, q in enumerate(questions):
            correct = q['correct'] - 1
            selected = answers[i] if i < len(answers) else -1
            is_correct = selected == correct
            if is_correct:
                score += 33
            results.append({
                'question': q['question'],
                'description': q.get('description', ''),
                'selected': selected,
                'correct': correct,
                'answers': q['answers'],
                'is_correct': is_correct
            })
        final_score = min(100, int((score / 99) * 100)) if score < 99 else 100
        # Save to database
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            INSERT INTO results (email, date_hebrew, score, answers)
            VALUES (?, ?, ?, ?)
        ''', (email, date, final_score, json.dumps(results)))
        conn.commit()
        conn.close()
        # Generate PDF if requested
        pdf_url = None
        if send_pdf:
            pdf_url = generate_pdf(email, date, final_score, results)
        return jsonify({
            'score': final_score,
            'results': results,
            'pdf_url': pdf_url
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

def generate_pdf(email, date, score, results):
    """Generate PDF with results"""
    try:
        # Get student info
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT first_name, last_name, city, phone FROM students WHERE email = ?', (email,))
        student = c.fetchone()
        conn.close()
        if not student:
            return None
        first_name, last_name, city, phone = student
        # Create PDF
        buffer = BytesIO()
        pdf = SimpleDocTemplate(buffer, pagesize=A4, rightMargin=72, leftMargin=72, topMargin=72, bottomMargin=18)
        elements = []
        styles = getSampleStyleSheet()
        # Title
        title_style = ParagraphStyle('CustomTitle', parent=styles['Heading1'], fontSize=24, textColor=colors.HexColor('#667eea'), spaceAfter=30, alignment=2)  # RTL
        elements.append(Paragraph('תוצאות הבדיקה', title_style))
        elements.append(Spacer(1, 0.3*inch))
        # Student info
        info_style = ParagraphStyle('Info', parent=styles['Normal'], fontSize=11, textColor=colors.HexColor('#1f2937'))
        elements.append(Paragraph(f'<b>שם:</b> {first_name} {last_name}', info_style))
        elements.append(Paragraph(f'<b>אימייל:</b> {email}', info_style))
        elements.append(Paragraph(f'<b>עיר:</b> {city}', info_style))
        elements.append(Paragraph(f'<b>טלפון:</b> {phone}', info_style))
        elements.append(Paragraph(f'<b>תאריך:</b> {date}', info_style))
        elements.append(Spacer(1, 0.3*inch))
        # Score
        score_style = ParagraphStyle('Score', parent=styles['Heading2'], fontSize=20, textColor=colors.HexColor('#10b981'), spaceAfter=30)
        elements.append(Paragraph(f'הציון: {score}%', score_style))
        elements.append(Spacer(1, 0.3*inch))
        # Results table
        elements.append(Paragraph('תוצאות מפורטות:', styles['Heading3']))
        elements.append(Spacer(1, 0.2*inch))
        for i, result in enumerate(results):
            q_text = f"<b>שאלה {i+1}:</b> {result['question']}"
            elements.append(Paragraph(q_text, styles['Normal']))
            elements.append(Paragraph(f"<b>התשובה שלך:</b> {result['answers'][result['selected']]}", styles['Normal']))
            if result['is_correct']:
                elements.append(Paragraph(f"<font color='green'>✅ נכון!</font>", styles['Normal']))
            else:
                elements.append(Paragraph(f"<font color='red'>❌ שגוי. התשובה הנכונה: {result['answers'][result['correct']]}</font>", styles['Normal']))
            elements.append(Spacer(1, 0.2*inch))
        # Build PDF
        pdf.build(elements)
        buffer.seek(0)
        return 'success'  # In production: send via email or return URL
    except Exception as e:
        print(f"PDF generation error: {e}")
        return None

@app.route('/api/static/<path:filename>')
def static_files(filename):
    """Serve static files"""
    return app.send_static_file(filename)

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5000))
    app.run(debug=False, host='0.0.0.0', port=port)
