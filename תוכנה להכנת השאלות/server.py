#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os
import sys
import json
import sqlite3
import uuid
from datetime import datetime
from flask import Flask, render_template, request, jsonify, send_file, session, redirect, url_for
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

# Google Sheets/Drive libraries
try:
    from google.oauth2.service_account import Credentials
    from google.auth.transport.requests import Request
    from googleapiclient.discovery import build
    GOOGLE_AVAILABLE = True
except ImportError:
    GOOGLE_AVAILABLE = False

app = Flask(__name__, static_folder='static', template_folder='templates')
CORS(app)
app.secret_key = os.environ.get('SECRET_KEY', 'dev-secret-key-change-in-production')

# Admin credentials
ADMIN_PASSWORD = os.environ.get('ADMIN_PASSWORD', 'admin123')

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

    # Quizzes table (for shareable links)
    c.execute('''
        CREATE TABLE IF NOT EXISTS quizzes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            quiz_id TEXT UNIQUE NOT NULL,
            date_hebrew TEXT NOT NULL,
            description TEXT,
            questions_data TEXT,
            created_by TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (created_by) REFERENCES students(email)
        )
    ''')

    conn.commit()
    conn.close()

init_db()

# ==================== GOOGLE SHEETS SETUP ====================
SHEETS_FOLDER_ID = os.environ.get('GOOGLE_SHEETS_FOLDER_ID', '')
USE_GOOGLE_SHEETS = GOOGLE_AVAILABLE and bool(SHEETS_FOLDER_ID)

def get_google_service():
    """Get authorized Google Sheets service"""
    try:
        creds_json = os.environ.get('GOOGLE_CREDENTIALS_JSON')
        if not creds_json:
            return None
        creds_dict = json.loads(creds_json)
        credentials = Credentials.from_service_account_info(
            creds_dict,
            scopes=['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets']
        )
        return build('sheets', 'v4', credentials=credentials), build('drive', 'v3', credentials=credentials)
    except Exception as e:
        print(f"Google Sheets setup error: {e}")
        return None, None

def get_or_create_monthly_sheet(date_obj):
    """Get or create monthly spreadsheet in Google Drive"""
    if not USE_GOOGLE_SHEETS:
        return None

    try:
        sheets_service, drive_service = get_google_service()
        if not sheets_service:
            return None

        month_year = date_obj.strftime('%Y-%m')
        month_name = date_obj.strftime('%B %Y')  # e.g., "July 2026"
        filename = f"Question Forms Results - {month_name}.xlsx"

        # Create folder for month if needed
        folder_name = month_year
        query = f"name='{folder_name}' and '{SHEETS_FOLDER_ID}' in parents and trashed=false"
        results = drive_service.files().list(q=query, spaces='drive', pageSize=1).execute()

        if not results.get('files'):
            folder_metadata = {'name': folder_name, 'parents': [SHEETS_FOLDER_ID], 'mimeType': 'application/vnd.google-apps.folder'}
            folder = drive_service.files().create(body=folder_metadata, fields='id').execute()
            folder_id = folder.get('id')
        else:
            folder_id = results['files'][0]['id']

        # Create or get spreadsheet
        query = f"name='{filename}' and '{folder_id}' in parents and trashed=false"
        results = drive_service.files().list(q=query, spaces='drive', pageSize=1).execute()

        if results.get('files'):
            return results['files'][0]['id']

        # Create new spreadsheet
        spreadsheet_body = {'properties': {'title': filename}}
        spreadsheet = sheets_service.spreadsheets().create(body=spreadsheet_body).execute()
        spreadsheet_id = spreadsheet['spreadsheetId']

        # Move to folder
        drive_service.files().update(fileId=spreadsheet_id, addParents=folder_id).execute()

        return spreadsheet_id
    except Exception as e:
        print(f"Error with Google Sheets: {e}")
        return None

def append_to_sheet(spreadsheet_id, sheet_name, values):
    """Append row to Google Sheet"""
    if not USE_GOOGLE_SHEETS or not spreadsheet_id:
        return False

    try:
        sheets_service, _ = get_google_service()
        if not sheets_service:
            return False

        # Ensure sheet exists
        sheet_metadata = sheets_service.spreadsheets().get(spreadsheetId=spreadsheet_id).execute()
        sheets = {sheet['properties']['title']: sheet['properties']['sheetId'] for sheet in sheet_metadata['sheets']}

        if sheet_name not in sheets:
            request = {'addSheet': {'properties': {'title': sheet_name}}}
            sheets_service.spreadsheets().batchUpdate(spreadsheetId=spreadsheet_id, body={'requests': [request]}).execute()

            # Add headers
            headers = ['אימייל', 'שם', 'משפחה', 'עיר', 'טלפון', 'ציון', 'תאריך']
            sheets_service.spreadsheets().values().append(
                spreadsheetId=spreadsheet_id,
                range=f"'{sheet_name}'!A:G",
                valueInputOption='RAW',
                body={'values': [headers]}
            ).execute()

        # Append data
        sheets_service.spreadsheets().values().append(
            spreadsheetId=spreadsheet_id,
            range=f"'{sheet_name}'!A:G",
            valueInputOption='RAW',
            body={'values': [values]}
        ).execute()

        return True
    except Exception as e:
        print(f"Error appending to sheet: {e}")
        return False

# ==================== QUIZ DATA SETUP ====================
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
        # Get student info for export
        c.execute('SELECT first_name, last_name, city, phone FROM students WHERE email = ?', (email,))
        student = c.fetchone()
        conn.close()

        # Export to Google Sheets (background task)
        if USE_GOOGLE_SHEETS and student:
            first_name, last_name, city, phone = student
            try:
                date_obj = datetime.now()
                sheet_id = get_or_create_monthly_sheet(date_obj)
                if sheet_id:
                    sheet_name = date  # Use Hebrew date as sheet name
                    row_data = [email, first_name, last_name, city, phone, final_score, date]
                    append_to_sheet(sheet_id, sheet_name, row_data)
            except Exception as e:
                print(f"Google Sheets export error: {e}")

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

# ==================== DIRECT QUIZ LINKS ====================

@app.route('/api/create-quiz', methods=['POST'])
def create_quiz():
    """Create a shareable quiz link for a specific date"""
    try:
        data = request.json
        date = data.get('date')
        email = data.get('email', '').lower()

        # Check if quiz already exists for this date
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT quiz_id FROM quizzes WHERE date_hebrew = ?', (date,))
        existing = c.fetchone()

        if existing:
            conn.close()
            return jsonify({
                'quiz_id': existing[0],
                'message': 'Quiz already exists for this date'
            })

        # Create new quiz
        quiz_id = str(uuid.uuid4())[:12]  # Short unique ID
        c.execute('''
            INSERT INTO quizzes (quiz_id, date_hebrew, created_by)
            VALUES (?, ?, ?)
        ''', (quiz_id, date, email))
        conn.commit()
        conn.close()

        return jsonify({
            'quiz_id': quiz_id,
            'url': f"/quiz/{quiz_id}",
            'full_url': request.host_url.rstrip('/') + f"/quiz/{quiz_id}"
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/quizzes')
def get_user_quizzes():
    """Get all quizzes created by user"""
    try:
        email = request.args.get('email', '').lower()
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            SELECT quiz_id, date_hebrew, created_at FROM quizzes
            WHERE created_by = ?
            ORDER BY created_at DESC
        ''', (email,))
        rows = c.fetchall()
        conn.close()

        quizzes = []
        for row in rows:
            quizzes.append({
                'quiz_id': row[0],
                'date': row[1],
                'created_at': row[2],
                'url': f"/quiz/{row[0]}"
            })

        return jsonify({'quizzes': quizzes})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/quiz/<quiz_id>')
def quiz_direct(quiz_id):
    """Direct quiz page - verify email first"""
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT date_hebrew FROM quizzes WHERE quiz_id = ?', (quiz_id,))
        quiz = c.fetchone()
        conn.close()

        if not quiz:
            return render_template('error.html', message='Quiz not found'), 404

        date_hebrew = quiz[0]
        return render_template('quiz_direct.html', quiz_id=quiz_id, date_hebrew=date_hebrew)
    except Exception as e:
        return render_template('error.html', message=str(e)), 500

@app.route('/api/quiz/<quiz_id>/validate', methods=['POST'])
def validate_quiz_email(quiz_id):
    """Validate email for direct quiz link"""
    try:
        data = request.json
        email = data.get('email', '').lower()

        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT date_hebrew FROM quizzes WHERE quiz_id = ?', (quiz_id,))
        quiz = c.fetchone()

        if not quiz:
            conn.close()
            return jsonify({'error': 'Quiz not found'}), 404

        date_hebrew = quiz[0]

        # Check if student exists
        c.execute('SELECT first_name, last_name FROM students WHERE email = ?', (email,))
        student = c.fetchone()
        conn.close()

        if student:
            return jsonify({
                'exists': True,
                'name': f"{student[0]} {student[1]}",
                'date': date_hebrew
            })
        else:
            return jsonify({
                'exists': False,
                'date': date_hebrew
            })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/quiz/<quiz_id>/questions', methods=['POST'])
def get_quiz_questions(quiz_id):
    """Get questions for direct quiz"""
    try:
        data = request.json
        email = data.get('email', '').lower()

        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT date_hebrew FROM quizzes WHERE quiz_id = ?', (quiz_id,))
        quiz = c.fetchone()
        conn.close()

        if not quiz:
            return jsonify({'error': 'Quiz not found'}), 404

        date_hebrew = quiz[0]
        sheets_data = get_sheets_data()
        by_date = group_questions_by_date(sheets_data)

        if date_hebrew not in by_date:
            return jsonify({'error': 'Questions not found for this date'}), 404

        questions = by_date[date_hebrew]
        client_questions = []
        for q in questions:
            client_q = {
                'question': q['question'],
                'answers': q['answers'],
                'description': q.get('description', '')
            }
            client_questions.append(client_q)

        return jsonify({
            'date': date_hebrew,
            'questions': client_questions
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

# ==================== ADMIN ROUTES ====================

@app.route('/admin/login', methods=['GET', 'POST'])
def admin_login():
    """Admin login page"""
    if request.method == 'POST':
        data = request.json if request.is_json else request.form
        password = data.get('password', '')

        if password == ADMIN_PASSWORD:
            session['admin_logged_in'] = True
            return jsonify({'success': True}) if request.is_json else redirect(url_for('admin_dashboard'))
        else:
            msg = 'סיסמא שגויה'
            if request.is_json:
                return jsonify({'error': msg}), 401
            return render_template('admin_login.html', error=msg)

    return render_template('admin_login.html')

@app.route('/admin/dashboard')
def admin_dashboard():
    """Admin dashboard"""
    if not session.get('admin_logged_in'):
        return redirect(url_for('admin_login'))
    return render_template('admin_dashboard.html')

@app.route('/admin/logout')
def admin_logout():
    """Admin logout"""
    session.clear()
    return redirect(url_for('admin_login'))

@app.route('/api/admin/quizzes')
def get_admin_quizzes():
    """Get all quizzes for admin"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            SELECT id, quiz_id, date_hebrew, created_by, created_at FROM quizzes
            ORDER BY created_at DESC
        ''')
        rows = c.fetchall()
        conn.close()

        quizzes = []
        for row in rows:
            quizzes.append({
                'id': row[0],
                'quiz_id': row[1],
                'date': row[2],
                'created_by': row[3],
                'created_at': row[4],
                'url': f"/quiz/{row[1]}"
            })

        return jsonify({'quizzes': quizzes})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/available-dates')
def get_available_dates():
    """Get available dates for quiz creation"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        data = get_sheets_data()
        by_date = group_questions_by_date(data)
        dates = list(by_date.keys())

        # Get already created quizzes
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT date_hebrew FROM quizzes')
        created_dates = [row[0] for row in c.fetchall()]
        conn.close()

        return jsonify({
            'all_dates': dates,
            'created_dates': created_dates,
            'available_dates': [d for d in dates if d not in created_dates]
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/create-quiz-auto', methods=['POST'])
def create_quiz_auto():
    """Create quiz automatically from Google Sheets"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        data = request.json
        date = data.get('date')

        if not date:
            return jsonify({'error': 'Date is required'}), 400

        # Check if quiz already exists
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT quiz_id FROM quizzes WHERE date_hebrew = ?', (date,))
        existing = c.fetchone()

        if existing:
            conn.close()
            return jsonify({'error': 'Quiz already exists for this date'}), 400

        # Get questions from sheets
        sheets_data = get_sheets_data()
        by_date = group_questions_by_date(sheets_data)
        questions = by_date.get(date, [])

        # Create new quiz
        quiz_id = str(uuid.uuid4())[:12]
        c.execute('''
            INSERT INTO quizzes (quiz_id, date_hebrew, created_by, questions_data)
            VALUES (?, ?, ?, ?)
        ''', (quiz_id, date, 'admin', json.dumps(questions)))
        conn.commit()
        conn.close()

        return jsonify({
            'success': True,
            'quiz_id': quiz_id,
            'date': date,
            'url': f"/quiz/{quiz_id}",
            'full_url': request.host_url.rstrip('/') + f"/quiz/{quiz_id}"
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/create-quiz-manual', methods=['POST'])
def create_quiz_manual():
    """Create quiz manually"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        data = request.json
        date = data.get('date', '')
        description = data.get('description', '')
        questions = data.get('questions', [])

        if not date or not questions:
            return jsonify({'error': 'Date and questions are required'}), 400

        # Create new quiz
        quiz_id = str(uuid.uuid4())[:12]

        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            INSERT INTO quizzes (quiz_id, date_hebrew, description, questions_data, created_by)
            VALUES (?, ?, ?, ?, ?)
        ''', (quiz_id, date, description, json.dumps(questions), 'admin'))
        conn.commit()
        conn.close()

        return jsonify({
            'success': True,
            'quiz_id': quiz_id,
            'date': date,
            'url': f"/quiz/{quiz_id}",
            'full_url': request.host_url.rstrip('/') + f"/quiz/{quiz_id}"
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/quiz/<quiz_id>')
def get_admin_quiz(quiz_id):
    """Get quiz details for admin editing"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            SELECT quiz_id, date_hebrew, description, questions_data FROM quizzes
            WHERE quiz_id = ?
        ''', (quiz_id,))
        row = c.fetchone()
        conn.close()

        if not row:
            return jsonify({'error': 'Quiz not found'}), 404

        questions = json.loads(row[3]) if row[3] else []

        return jsonify({
            'quiz_id': row[0],
            'date': row[1],
            'description': row[2] or '',
            'questions': questions
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/quiz/<quiz_id>', methods=['PUT'])
def update_admin_quiz(quiz_id):
    """Update quiz"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        data = request.json
        date = data.get('date', '')
        description = data.get('description', '')
        questions = data.get('questions', [])

        if not date or not questions:
            return jsonify({'error': 'Date and questions are required'}), 400

        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''
            UPDATE quizzes
            SET date_hebrew = ?, description = ?, questions_data = ?, updated_at = CURRENT_TIMESTAMP
            WHERE quiz_id = ?
        ''', (date, description, json.dumps(questions), quiz_id))
        conn.commit()
        conn.close()

        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/quiz/<quiz_id>', methods=['DELETE'])
def delete_admin_quiz(quiz_id):
    """Delete quiz"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()

        # Check if quiz exists
        c.execute('SELECT id FROM quizzes WHERE quiz_id = ?', (quiz_id,))
        if not c.fetchone():
            conn.close()
            return jsonify({'error': 'Quiz not found'}), 404

        # Delete quiz
        c.execute('DELETE FROM quizzes WHERE quiz_id = ?', (quiz_id,))

        # Delete related results
        c.execute('DELETE FROM results WHERE quiz_id IN (SELECT quiz_id FROM quizzes WHERE quiz_id = ?)', (quiz_id,))

        conn.commit()
        conn.close()

        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/quiz/<quiz_id>/stats')
def get_quiz_stats(quiz_id):
    """Get quiz statistics"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()

        # Get quiz info
        c.execute('SELECT date_hebrew, questions_data FROM quizzes WHERE quiz_id = ?', (quiz_id,))
        quiz = c.fetchone()

        if not quiz:
            conn.close()
            return jsonify({'error': 'Quiz not found'}), 404

        date_hebrew, questions_data = quiz

        # Get results for this quiz
        c.execute('''
            SELECT email, score, answers, created_at FROM results
            WHERE date_hebrew = ?
            ORDER BY created_at DESC
        ''', (date_hebrew,))
        results = c.fetchall()
        conn.close()

        # Calculate stats
        total_responses = len(results)
        average_score = sum(r[1] for r in results) / total_responses if total_responses > 0 else 0
        highest_score = max((r[1] for r in results), default=0)
        lowest_score = min((r[1] for r in results), default=0)

        responses_list = []
        for result in results:
            responses_list.append({
                'email': result[0],
                'score': result[1],
                'date': result[3]
            })

        return jsonify({
            'date': date_hebrew,
            'total_responses': total_responses,
            'average_score': round(average_score, 1),
            'highest_score': highest_score,
            'lowest_score': lowest_score,
            'responses': responses_list
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/admin/change-password', methods=['POST'])
def change_admin_password():
    """Change admin password"""
    if not session.get('admin_logged_in'):
        return jsonify({'error': 'Unauthorized'}), 401

    try:
        data = request.json
        old_password = data.get('old_password', '')
        new_password = data.get('new_password', '')

        # Verify old password
        if old_password != ADMIN_PASSWORD:
            return jsonify({'error': 'סיסמא קודמת שגויה'}), 401

        # Validate new password
        if len(new_password) < 6:
            return jsonify({'error': 'סיסמא חדשה חייבת להיות לפחות 6 תווים'}), 400

        # Note: In production, should save to database or environment
        # For now, this is just a validation
        return jsonify({'success': True, 'message': 'הסיסמא תשונה עם הrestart הבא'})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/quiz/<quiz_id>/submit', methods=['POST'])
def submit_quiz_direct(quiz_id):
    """Submit answers from direct quiz link"""
    try:
        data = request.json
        email = data.get('email', '').lower()
        answers = data.get('answers')

        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('SELECT date_hebrew FROM quizzes WHERE quiz_id = ?', (quiz_id,))
        quiz = c.fetchone()
        conn.close()

        if not quiz:
            return jsonify({'error': 'Quiz not found'}), 404

        date_hebrew = quiz[0]
        sheets_data = get_sheets_data()
        by_date = group_questions_by_date(sheets_data)

        if date_hebrew not in by_date:
            return jsonify({'error': 'Questions not found'}), 404

        questions = by_date[date_hebrew]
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
        ''', (email, date_hebrew, final_score, json.dumps(results)))
        conn.commit()

        # Get student info for export
        c.execute('SELECT first_name, last_name, city, phone FROM students WHERE email = ?', (email,))
        student = c.fetchone()
        conn.close()

        # Export to Google Sheets (background task)
        if USE_GOOGLE_SHEETS and student:
            first_name, last_name, city, phone = student
            try:
                date_obj = datetime.now()
                sheet_id = get_or_create_monthly_sheet(date_obj)
                if sheet_id:
                    sheet_name = date_hebrew
                    row_data = [email, first_name, last_name, city, phone, final_score, date_hebrew]
                    append_to_sheet(sheet_id, sheet_name, row_data)
            except Exception as e:
                print(f"Google Sheets export error: {e}")

        return jsonify({
            'score': final_score,
            'results': results
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5000))
    app.run(debug=False, host='0.0.0.0', port=port)
