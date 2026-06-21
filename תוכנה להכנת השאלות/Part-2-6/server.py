#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import sys
import io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from werkzeug.security import generate_password_hash, check_password_hash
import jwt
import json
import os
from datetime import datetime, timedelta
from uuid import uuid4
import threading

try:
    from pyluach import dates as heb_dates
    HEBREW_DATES_AVAILABLE = True
except ImportError:
    HEBREW_DATES_AVAILABLE = False

app = Flask(__name__, static_folder='public', static_url_path='/')
CORS(app)

# Configuration
JWT_SECRET = 'shiduchim_system_secret_key_2026_very_secure_change_in_production'
JWT_ALGORITHM = 'HS256'
DATA_DIR = 'data'
USERS_FILE = os.path.join(DATA_DIR, 'users.json')

# Ensure data directory exists
os.makedirs(DATA_DIR, exist_ok=True)

# ==================== DATA MANAGEMENT ====================

def load_users():
    """Load users from JSON file"""
    if os.path.exists(USERS_FILE):
        try:
            with open(USERS_FILE, 'r', encoding='utf-8') as f:
                return json.load(f)
        except:
            return []
    return []

def save_users(users):
    """Save users to JSON file"""
    with open(USERS_FILE, 'w', encoding='utf-8') as f:
        json.dump(users, f, ensure_ascii=False, indent=2)

def initialize_default_users():
    """Initialize system with default admin user"""
    users = load_users()
    if not users:
        main_admin = {
            'userId': str(uuid4()),
            'username': 'AHARON',
            'passwordHash': generate_password_hash('12345678'),
            'email': 'aharon@example.com',
            'userType': 'main_admin',
            'permissions': [
                'create_user', 'change_password', 'add_categories', 'approve_categories',
                'add_question', 'approve_question', 'add_candidate', 'approve_candidate_status',
                'change_candidate_status', 'add_recommendation', 'approve_recommendation',
                'add_note', 'approve_note', 'view_action_history', 'view_other_users_notes',
                'approve_note_to_candidate', 'request_private_match', 'request_group_match',
                'view_candidate_answers', 'send_offers', 'edit_user_info', 'approve_user_info',
                'search_relatives', 'mark_forbidden_marriage', 'unmark_forbidden_marriage'
            ],
            'profile': {
                'firstName': 'אהרן',
                'lastName': 'מנהל',
                'phone': '050-0000000'
            },
            'status': 'active',
            'createdAt': datetime.now().isoformat(),
            'lastLogin': None
        }
        users.append(main_admin)
        save_users(users)
        print('✅ משתמש ראשי נוצר: AHARON / 12345678')

def get_default_permissions_by_user_type(user_type):
    """Get default permissions for user type"""
    permissions = {
        'main_admin': [
            'create_user', 'change_password', 'add_categories', 'approve_categories',
            'add_question', 'approve_question', 'add_candidate', 'approve_candidate_status',
            'change_candidate_status', 'add_recommendation', 'approve_recommendation',
            'add_note', 'approve_note', 'view_action_history', 'view_other_users_notes',
            'approve_note_to_candidate', 'request_private_match', 'request_group_match',
            'view_candidate_answers', 'send_offers', 'edit_user_info', 'approve_user_info'
        ],
        'admin': [
            'add_categories', 'add_question', 'add_candidate', 'change_candidate_status',
            'add_note', 'add_recommendation', 'view_action_history', 'request_group_match',
            'view_candidate_answers', 'edit_user_info'
        ],
        'matchmaker': [
            'add_candidate', 'change_candidate_status', 'add_note', 'add_recommendation',
            'request_private_match', 'request_group_match', 'view_candidate_answers', 'send_offers'
        ],
        'candidate': [
            'edit_user_info', 'view_candidate_answers'
        ],
        'recommender': [
            'add_recommendation'
        ]
    }
    return permissions.get(user_type, [])

# ==================== MIDDLEWARE ====================

def verify_token(request):
    """Verify JWT token from request headers"""
    try:
        auth_header = request.headers.get('Authorization')
        if not auth_header:
            return None

        parts = auth_header.split()
        if len(parts) != 2 or parts[0].lower() != 'bearer':
            return None

        token = parts[1]
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return payload
    except:
        return None

def has_permission(payload, permission):
    """Check if the user has a permission. main_admin always has all permissions."""
    if not payload:
        return False
    if payload.get('userType') == 'main_admin':
        return True
    return permission in payload.get('permissions', [])

# ==================== ROUTES ====================

@app.route('/')
def serve_login():
    """Serve login page"""
    return send_from_directory('public', 'login.html')

@app.route('/dashboard.html')
def serve_dashboard():
    """Serve dashboard page"""
    return send_from_directory('public', 'dashboard.html')

@app.route('/<path:path>')
def serve_static(path):
    """Serve static files"""
    return send_from_directory('public', path)

# ==================== AUTHENTICATION ====================

@app.route('/api/auth/login', methods=['POST'])
def login():
    """User login endpoint"""
    try:
        data = request.get_json()
        username = data.get('username', '').strip()
        password = data.get('password', '')

        if not username or not password:
            return jsonify({'error': 'שם משתמש וסיסמא נדרושים'}), 400

        users = load_users()
        user = next((u for u in users if u['username'] == username), None)

        if not user:
            print(f'❌ User not found: {username}')
            return jsonify({'error': 'שם משתמש או סיסמא שגויים'}), 401

        # Debug: check password
        try:
            password_valid = check_password_hash(user['passwordHash'], password)
            print(f'✅ Password check for {username}: {password_valid}')
        except Exception as pwd_error:
            print(f'❌ Password check error: {pwd_error}')
            return jsonify({'error': f'שגיאה בבדיקת סיסמא: {str(pwd_error)}'}), 500

        if not password_valid:
            print(f'❌ Invalid password for {username}')
            return jsonify({'error': 'שם משתמש או סיסמא שגויים'}), 401

        # Update last login
        user['lastLogin'] = datetime.now().isoformat()
        save_users(users)

        # Create JWT token
        payload = {
            'userId': user['userId'],
            'username': user['username'],
            'userType': user['userType'],
            'permissions': user['permissions'],
            'exp': datetime.utcnow() + timedelta(hours=24)
        }
        token = jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)

        print(f'✅ Login successful for {username}')
        return jsonify({
            'success': True,
            'token': token,
            'user': {
                'userId': user['userId'],
                'username': user['username'],
                'userType': user['userType'],
                'profile': user['profile'],
                'permissions': user['permissions'],
                'language': user.get('language', 'he')
            }
        })
    except Exception as e:
        print(f'❌ Login error: {e}')
        import traceback
        traceback.print_exc()
        return jsonify({'error': f'שגיאה בהתחברות: {str(e)}'}), 500

@app.route('/api/auth/me', methods=['GET'])
def get_current_user():
    """Get current user info"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        users = load_users()
        user = next((u for u in users if u['userId'] == payload['userId']), None)

        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        return jsonify({
            'userId': user['userId'],
            'username': user['username'],
            'userType': user['userType'],
            'profile': user['profile'],
            'permissions': user['permissions'],
            'status': user['status'],
            'email': user.get('email', '')
        })
    except Exception as e:
        print(f'Get user error: {e}')
        return jsonify({'error': 'שגיאה בשליפת נתוני משתמש'}), 500

@app.route('/api/auth/change-password', methods=['POST'])
def change_password():
    """Change user password"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json()
        old_password = data.get('oldPassword', '')
        new_password = data.get('newPassword', '')

        if not old_password or not new_password:
            return jsonify({'error': 'סיסמא ישנה וחדשה נדרושות'}), 400

        if len(new_password) < 6:
            return jsonify({'error': 'סיסמא חדשה חייבת להיות לפחות 6 תווים'}), 400

        users = load_users()
        user = next((u for u in users if u['userId'] == payload['userId']), None)

        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        # Verify old password
        if not check_password_hash(user['passwordHash'], old_password):
            return jsonify({'error': 'סיסמא ישנה שגויה'}), 401

        # Update password
        user['passwordHash'] = generate_password_hash(new_password)
        save_users(users)

        print(f'✅ Password changed for user {user["username"]}')
        return jsonify({
            'success': True,
            'message': 'סיסמא שונתה בהצלחה'
        })
    except Exception as e:
        print(f'Change password error: {e}')
        return jsonify({'error': 'שגיאה בשינוי סיסמא'}), 500

# ==================== USER MANAGEMENT ====================

@app.route('/api/users', methods=['POST'])
def create_user():
    """Create new user"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'create_user'):
            return jsonify({'error': 'אין הרשאה ליצור משתמש'}), 403

        data = request.get_json()
        username = data.get('username', '').strip()
        password = data.get('password', '')
        email = data.get('email', '')
        user_type = data.get('userType', '')
        profile = data.get('profile', {})

        if not username or not password or not email or not user_type:
            return jsonify({'error': 'שדות נדרושים חסרים'}), 400

        users = load_users()
        if any(u['username'] == username for u in users):
            return jsonify({'error': 'שם משתמש כבר קיים'}), 400

        new_user = {
            'userId': str(uuid4()),
            'username': username,
            'passwordHash': generate_password_hash(password),
            'email': email,
            'userType': user_type,
            'permissions': get_default_permissions_by_user_type(user_type),
            'profile': profile or {'firstName': '', 'lastName': '', 'phone': ''},
            'status': 'active',
            'createdAt': datetime.now().isoformat(),
            'lastLogin': None
        }

        users.append(new_user)
        save_users(users)

        return jsonify({
            'success': True,
            'message': 'משתמש נוצר בהצלחה',
            'user': {
                'userId': new_user['userId'],
                'username': new_user['username'],
                'userType': new_user['userType']
            }
        }), 201
    except Exception as e:
        print(f'Create user error: {e}')
        return jsonify({'error': 'שגיאה ביצירת משתמש'}), 500

@app.route('/api/users', methods=['GET'])
def get_users():
    """Get all users"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'create_user'):
            return jsonify({'error': 'אין הרשאה לצפות בדף זה'}), 403

        users = load_users()
        return jsonify([{
            'userId': u['userId'],
            'username': u['username'],
            'email': u['email'],
            'userType': u['userType'],
            'status': u['status'],
            'createdAt': u['createdAt']
        } for u in users])
    except Exception as e:
        print(f'Get users error: {e}')
        return jsonify({'error': 'שגיאה בשליפת משתמשים'}), 500

@app.route('/api/users/<user_id>', methods=['GET'])
def get_user(user_id):
    """Get specific user"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        users = load_users()
        user = next((u for u in users if u['userId'] == user_id), None)

        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        return jsonify({
            'userId': user['userId'],
            'username': user['username'],
            'email': user['email'],
            'userType': user['userType'],
            'profile': user['profile'],
            'status': user['status'],
            'createdAt': user['createdAt']
        })
    except Exception as e:
        print(f'Get user error: {e}')
        return jsonify({'error': 'שגיאה בשליפת משתמש'}), 500

@app.route('/api/users/<user_id>/profile', methods=['PUT'])
def update_user_profile(user_id):
    """Update user profile info"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        # Users can only update their own profile, unless they're admin
        if payload['userId'] != user_id and payload['userType'] not in ['main_admin', 'admin']:
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json()

        users = load_users()
        user = next((u for u in users if u['userId'] == user_id), None)

        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        # Update profile fields
        if 'firstName' in data:
            user['profile']['firstName'] = data['firstName']
        if 'lastName' in data:
            user['profile']['lastName'] = data['lastName']
        if 'phone' in data:
            user['profile']['phone'] = data['phone']
        if 'email' in data:
            user['email'] = data['email']

        save_users(users)

        print(f'✅ Profile updated for user {user["username"]}')
        return jsonify({
            'success': True,
            'message': 'פרופיל עודכן בהצלחה',
            'profile': user['profile']
        })
    except Exception as e:
        print(f'Update profile error: {e}')
        return jsonify({'error': 'שגיאה בעדכון פרופיל'}), 500

SUPPORTED_LANGUAGES = ['he', 'en', 'yi']

@app.route('/api/users/me/language', methods=['PUT'])
def update_my_language():
    """Save the current user's preferred system language."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json() or {}
        language = data.get('language', 'he')
        if language not in SUPPORTED_LANGUAGES:
            return jsonify({'error': 'שפה לא נתמכת'}), 400

        users = load_users()
        user = next((u for u in users if u['userId'] == payload['userId']), None)
        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        user['language'] = language
        save_users(users)
        return jsonify({'success': True, 'language': language})
    except Exception as e:
        print(f'Update language error: {e}')
        return jsonify({'error': 'שגיאה בעדכון שפה'}), 500

@app.route('/api/users/<user_id>/permissions', methods=['PUT'])
def update_user_permissions(user_id):
    """Update user permissions - main_admin only"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול לשנות הרשאות'}), 403

        # main_admin can always edit anyone including themselves
        if payload['userId'] == user_id and payload['userType'] != 'main_admin':
            return jsonify({'error': 'לא ניתן לשנות הרשאות של עצמך'}), 400

        data = request.get_json()
        permissions = data.get('permissions', [])

        users = load_users()
        user = next((u for u in users if u['userId'] == user_id), None)

        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        user['permissions'] = permissions
        save_users(users)

        print(f'✅ Permissions updated for user {user["username"]}: {len(permissions)} permissions')
        return jsonify({'success': True, 'message': 'הרשאות עודכנו בהצלחה', 'permissions': permissions})
    except Exception as e:
        print(f'Update permissions error: {e}')
        return jsonify({'error': 'שגיאה בעדכון הרשאות'}), 500

# ==================== QUESTIONS & CATEGORIES ====================

QUESTIONS_FILE = os.path.join(DATA_DIR, 'questions.json')
CATEGORIES_FILE = os.path.join(DATA_DIR, 'categories.json')

def load_questions():
    """Load questions from JSON file"""
    if os.path.exists(QUESTIONS_FILE):
        try:
            with open(QUESTIONS_FILE, 'r', encoding='utf-8') as f:
                return json.load(f)
        except:
            return []
    return []

def save_questions(questions):
    """Save questions to JSON file"""
    with open(QUESTIONS_FILE, 'w', encoding='utf-8') as f:
        json.dump(questions, f, ensure_ascii=False, indent=2)

def load_categories():
    """Load categories from JSON file"""
    if os.path.exists(CATEGORIES_FILE):
        try:
            with open(CATEGORIES_FILE, 'r', encoding='utf-8') as f:
                return json.load(f)
        except:
            return []
    return []

def save_categories(categories):
    """Save categories to JSON file"""
    with open(CATEGORIES_FILE, 'w', encoding='utf-8') as f:
        json.dump(categories, f, ensure_ascii=False, indent=2)

@app.route('/api/categories', methods=['GET'])
def get_categories():
    """Get all categories"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        categories = load_categories()
        return jsonify(categories)
    except Exception as e:
        print(f'Get categories error: {e}')
        return jsonify({'error': 'שגיאה בשליפת קטגוריות'}), 500

@app.route('/api/categories', methods=['POST'])
def create_category():
    """Create new category"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_categories'):
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json()
        name = data.get('name', '').strip()
        description = data.get('description', '')
        parent_id = data.get('parentId')  # None for top-level, categoryId for sub-category

        if not name:
            return jsonify({'error': 'שם קטגוריה נדרש'}), 400

        categories = load_categories()

        # If a sub-category, verify the parent exists
        if parent_id and not any(c['categoryId'] == parent_id for c in categories):
            return jsonify({'error': 'קטגוריית האב לא נמצאה'}), 404

        # Name must be unique within the same parent scope
        if any(c['name'] == name and c.get('parentId') == parent_id for c in categories):
            return jsonify({'error': 'קטגוריה זו כבר קיימת'}), 400

        new_category = {
            'categoryId': str(uuid4()),
            'name': name,
            'description': description,
            'parentId': parent_id,
            'createdAt': datetime.now().isoformat(),
            'createdBy': payload['userId']
        }

        categories.append(new_category)
        save_categories(categories)

        print(f'✅ Category created: {name} (parent: {parent_id})')
        return jsonify({
            'success': True,
            'message': 'קטגוריה נוצרה בהצלחה',
            'category': new_category
        }), 201
    except Exception as e:
        print(f'Create category error: {e}')
        return jsonify({'error': 'שגיאה ביצירת קטגוריה'}), 500

@app.route('/api/categories/<category_id>', methods=['PUT'])
def update_category(category_id):
    """Edit a category (or sub-category) after creation"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_categories'):
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json() or {}
        categories = load_categories()
        category = next((c for c in categories if c['categoryId'] == category_id), None)
        if not category:
            return jsonify({'error': 'קטגוריה לא נמצאה'}), 404

        if 'name' in data:
            new_name = (data.get('name') or '').strip()
            if not new_name:
                return jsonify({'error': 'שם קטגוריה נדרש'}), 400
            # Unique within same parent scope, excluding self
            if any(c['name'] == new_name and c.get('parentId') == category.get('parentId')
                   and c['categoryId'] != category_id for c in categories):
                return jsonify({'error': 'קטגוריה בשם זה כבר קיימת'}), 400
            category['name'] = new_name
        if 'description' in data:
            category['description'] = data['description']

        category['updatedAt'] = datetime.now().isoformat()
        save_categories(categories)

        print(f'✅ Category updated: {category_id}')
        return jsonify({'success': True, 'message': 'קטגוריה עודכנה בהצלחה', 'category': category})
    except Exception as e:
        print(f'Update category error: {e}')
        return jsonify({'error': 'שגיאה בעדכון קטגוריה'}), 500

@app.route('/api/categories/<category_id>', methods=['DELETE'])
def delete_category(category_id):
    """Delete a category. Blocked if it has sub-categories or questions."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_categories'):
            return jsonify({'error': 'אין הרשאה'}), 403

        categories = load_categories()
        category = next((c for c in categories if c['categoryId'] == category_id), None)
        if not category:
            return jsonify({'error': 'קטגוריה לא נמצאה'}), 404

        if any(c.get('parentId') == category_id for c in categories):
            return jsonify({'error': 'לא ניתן למחוק קטגוריה שיש לה תת-קטגוריות'}), 400

        questions = load_questions()
        if any(q.get('categoryId') == category_id for q in questions):
            return jsonify({'error': 'לא ניתן למחוק קטגוריה שמשויכות אליה שאלות'}), 400

        categories.remove(category)
        save_categories(categories)
        return jsonify({'success': True, 'message': 'קטגוריה נמחקה בהצלחה'})
    except Exception as e:
        print(f'Delete category error: {e}')
        return jsonify({'error': 'שגיאה במחיקת קטגוריה'}), 500

@app.route('/api/questions', methods=['GET'])
def get_questions():
    """Get all questions"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        category_id = request.args.get('categoryId')
        language = request.args.get('language')
        questions = load_questions()

        if category_id:
            questions = [q for q in questions if q.get('categoryId') == category_id]
        if language:
            # default missing language to 'he' for backward compatibility
            questions = [q for q in questions if q.get('language', 'he') == language]

        return jsonify(questions)
    except Exception as e:
        print(f'Get questions error: {e}')
        return jsonify({'error': 'שגיאה בשליפת שאלות'}), 500

@app.route('/api/questions', methods=['POST'])
def create_question():
    """Create new question"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_question'):
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json()
        text = data.get('text', '').strip()
        category_id = data.get('categoryId')
        question_type = data.get('type', 'text')
        options = data.get('options', [])
        required = data.get('required', True)
        date_calendar = data.get('dateCalendar', 'both')
        language = data.get('language', 'he')

        if not text or not category_id:
            return jsonify({'error': 'טקסט השאלה וקטגוריה נדרשים'}), 400

        # yes/no questions always present כן/לא
        if question_type == 'yes-no':
            options = ['כן', 'לא']

        # Verify category exists
        categories = load_categories()
        if not any(c['categoryId'] == category_id for c in categories):
            return jsonify({'error': 'קטגוריה לא נמצאה'}), 404

        questions = load_questions()

        new_question = {
            'questionId': str(uuid4()),
            'text': text,
            'categoryId': category_id,
            'type': question_type,
            'options': options,
            'required': required,
            'dateCalendar': date_calendar,
            'language': language,
            'createdAt': datetime.now().isoformat(),
            'createdBy': payload['userId']
        }

        questions.append(new_question)
        save_questions(questions)

        print(f'✅ Question created: {text[:50]}...')
        return jsonify({
            'success': True,
            'message': 'שאלה נוצרה בהצלחה',
            'question': new_question
        }), 201
    except Exception as e:
        print(f'Create question error: {e}')
        return jsonify({'error': 'שגיאה ביצירת שאלה'}), 500

@app.route('/api/questions/<question_id>', methods=['PUT'])
def update_question(question_id):
    """Update question"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_question'):
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json()
        questions = load_questions()
        question = next((q for q in questions if q['questionId'] == question_id), None)

        if not question:
            return jsonify({'error': 'שאלה לא נמצאה'}), 404

        # Update fields
        if 'text' in data:
            question['text'] = data['text']
        if 'categoryId' in data:
            question['categoryId'] = data['categoryId']
        if 'type' in data:
            question['type'] = data['type']
        if 'options' in data:
            question['options'] = data['options']
        if 'required' in data:
            question['required'] = data['required']
        if 'dateCalendar' in data:
            question['dateCalendar'] = data['dateCalendar']
        if 'language' in data:
            question['language'] = data['language']
        # yes/no questions always present כן/לא
        if question.get('type') == 'yes-no':
            question['options'] = ['כן', 'לא']

        save_questions(questions)

        print(f'✅ Question updated: {question_id}')
        return jsonify({
            'success': True,
            'message': 'שאלה עודכנה בהצלחה',
            'question': question
        })
    except Exception as e:
        print(f'Update question error: {e}')
        return jsonify({'error': 'שגיאה בעדכון שאלה'}), 500

@app.route('/api/questions/<question_id>', methods=['DELETE'])
def delete_question(question_id):
    """Delete question"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_question'):
            return jsonify({'error': 'אין הרשאה'}), 403

        questions = load_questions()
        question = next((q for q in questions if q['questionId'] == question_id), None)

        if not question:
            return jsonify({'error': 'שאלה לא נמצאה'}), 404

        questions.remove(question)
        save_questions(questions)

        print(f'✅ Question deleted: {question_id}')
        return jsonify({
            'success': True,
            'message': 'שאלה נמחקה בהצלחה'
        })
    except Exception as e:
        print(f'Delete question error: {e}')
        return jsonify({'error': 'שגיאה במחיקת שאלה'}), 500

# ==================== CANDIDATES ====================

CANDIDATES_FILE = os.path.join(DATA_DIR, 'candidates.json')
CANDIDATE_PERMS_FILE = os.path.join(DATA_DIR, 'candidate_permissions.json')

# Fixed default permissions every candidate inherits unless overridden
DEFAULT_CANDIDATE_PERMISSIONS = [
    'fill_questionnaire',
    'edit_own_profile',
    'view_offers',
    'respond_to_offers',
]

def load_candidate_default_permissions():
    """Load the global default permission set for candidates"""
    if os.path.exists(CANDIDATE_PERMS_FILE):
        try:
            with open(CANDIDATE_PERMS_FILE, 'r', encoding='utf-8') as f:
                return json.load(f).get('default', list(DEFAULT_CANDIDATE_PERMISSIONS))
        except:
            return list(DEFAULT_CANDIDATE_PERMISSIONS)
    return list(DEFAULT_CANDIDATE_PERMISSIONS)

def save_candidate_default_permissions(perms):
    """Persist the global default permission set for candidates"""
    with open(CANDIDATE_PERMS_FILE, 'w', encoding='utf-8') as f:
        json.dump({'default': perms}, f, ensure_ascii=False, indent=2)

def load_candidates():
    """Load candidates from JSON file"""
    if os.path.exists(CANDIDATES_FILE):
        try:
            with open(CANDIDATES_FILE, 'r', encoding='utf-8') as f:
                return json.load(f)
        except:
            return []
    return []

def save_candidates(candidates):
    """Save candidates to JSON file"""
    with open(CANDIDATES_FILE, 'w', encoding='utf-8') as f:
        json.dump(candidates, f, ensure_ascii=False, indent=2)

@app.route('/api/candidates/submit-questionnaire', methods=['POST'])
def submit_questionnaire():
    """Submit questionnaire answers"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json()
        user_id = payload['userId']
        answers = data.get('answers', {})
        importance = data.get('importance', {})
        date_details = data.get('dateDetails', {})
        completed_at = data.get('completedAt', datetime.now().isoformat())

        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('userId') == user_id), None)

        if not candidate:
            # Create new candidate if doesn't exist
            candidate = {
                'candidateId': str(uuid4()),
                'userId': user_id,
                'status': 'registration',
                'questionnaire': {
                    'answers': answers,
                    'importance': importance,
                    'dateDetails': date_details,
                    'completedAt': completed_at
                },
                'createdAt': datetime.now().isoformat(),
                'updatedAt': datetime.now().isoformat()
            }
            candidates.append(candidate)
        else:
            # Update existing candidate
            candidate['questionnaire'] = {
                'answers': answers,
                'importance': importance,
                'dateDetails': date_details,
                'completedAt': completed_at
            }
            candidate['updatedAt'] = datetime.now().isoformat()

        save_candidates(candidates)

        print(f'✅ Questionnaire submitted for user {user_id}')
        return jsonify({
            'success': True,
            'message': 'שאלון נשמר בהצלחה',
            'candidateId': candidate['candidateId']
        })
    except Exception as e:
        print(f'❌ Submit questionnaire error: {e}')
        import traceback
        traceback.print_exc()
        return jsonify({'error': f'שגיאה בשמירת השאלון: {str(e)}'}), 500

@app.route('/api/candidates/me', methods=['GET'])
def get_my_candidate():
    """Get current candidate profile"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('userId') == payload['userId']), None)

        if not candidate:
            return jsonify({'error': 'פרופיל מועמד לא נמצא'}), 404

        return jsonify(candidate)
    except Exception as e:
        print(f'Get candidate error: {e}')
        return jsonify({'error': 'שגיאה בשליפת פרופיל'}), 500

@app.route('/api/candidates', methods=['GET'])
def get_all_candidates():
    """Get all candidates"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        candidates = load_candidates()
        default_perms = load_candidate_default_permissions()

        # Attach effective permissions (override if set, else global default)
        for c in candidates:
            c['effectivePermissions'] = c['permissions'] if c.get('permissions') else default_perms

        return jsonify(candidates)
    except Exception as e:
        print(f'Get candidates error: {e}')
        return jsonify({'error': 'שגיאה בשליפת מועמדים'}), 500

@app.route('/api/candidates', methods=['POST'])
def create_candidate():
    """Create a new candidate with personal details"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_candidate'):
            return jsonify({'error': 'אין הרשאה להוספת מועמד'}), 403

        data = request.get_json() or {}
        details = {
            'firstName': (data.get('firstName') or '').strip(),
            'lastName': (data.get('lastName') or '').strip(),
            'phone': (data.get('phone') or '').strip(),
            'cellPhone': (data.get('cellPhone') or '').strip(),
            'email': (data.get('email') or '').strip(),
            'birthDate': (data.get('birthDate') or '').strip(),
            'fatherName': (data.get('fatherName') or '').strip(),
            'motherName': (data.get('motherName') or '').strip(),
            'motherMaidenName': (data.get('motherMaidenName') or '').strip(),
            # ID / Teudat Zehut
            'idNumber': (data.get('idNumber') or '').strip(),
            'idType': data.get('idType', 'israeli'),
            # Address details
            'address': (data.get('address') or '').strip(),
            'city': (data.get('city') or '').strip(),
            'country': (data.get('country') or '').strip(),
            'floor': (data.get('floor') or '').strip(),
            'entrance': (data.get('entrance') or '').strip(),
            'apartment': (data.get('apartment') or '').strip(),
            'zipCode': (data.get('zipCode') or '').strip(),
            'notes': (data.get('notes') or '').strip(),
        }

        if not details['firstName'] or not details['lastName']:
            return jsonify({'error': 'שם פרטי ושם משפחה הם שדות חובה'}), 400

        # Validate ID number if provided
        if details['idNumber']:
            if details['idType'] == 'israeli':
                valid, normalized = validate_israeli_id(details['idNumber'])
                if not valid:
                    return jsonify({'error': 'ת.ז. אינה תקינה לפי כללי משרד הפנים'}), 400
                details['idNumber'] = normalized
            # ID must be unique (it's a key identifier)
            existing = load_candidates()
            if any((c.get('personalDetails') or {}).get('idNumber') == details['idNumber'] for c in existing):
                return jsonify({'error': 'מספר זיהוי זה כבר קיים במערכת'}), 400

        candidates = load_candidates()
        candidate = {
            'candidateId': str(uuid4()),
            'userId': None,
            'status': 'registration',
            'personalDetails': details,
            'relatives': [],
            'permissions': None,  # None => inherits the global default permission set
            'questionnaire': None,
            'createdAt': datetime.now().isoformat(),
            'updatedAt': datetime.now().isoformat(),
        }
        candidates.append(candidate)
        save_candidates(candidates)

        print(f'✅ Candidate created: {details["firstName"]} {details["lastName"]}')
        return jsonify({
            'success': True,
            'message': 'מועמד נוצר בהצלחה',
            'candidateId': candidate['candidateId']
        }), 201
    except Exception as e:
        print(f'Create candidate error: {e}')
        return jsonify({'error': 'שגיאה ביצירת מועמד'}), 500

@app.route('/api/candidates/<candidate_id>', methods=['GET'])
def get_candidate_by_id(candidate_id):
    """Get a single candidate with effective permissions"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        default_perms = load_candidate_default_permissions()
        candidate['effectivePermissions'] = candidate['permissions'] if candidate.get('permissions') else default_perms
        candidate['usesDefaultPermissions'] = not bool(candidate.get('permissions'))
        return jsonify(candidate)
    except Exception as e:
        print(f'Get candidate by id error: {e}')
        return jsonify({'error': 'שגיאה בשליפת מועמד'}), 500

@app.route('/api/candidates/<candidate_id>/details', methods=['PUT'])
def update_candidate_details(candidate_id):
    """Update a candidate's personal details"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_candidate'):
            return jsonify({'error': 'אין הרשאה לעריכת מועמד'}), 403

        data = request.get_json() or {}
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        candidate.setdefault('personalDetails', {})

        # Validate ID number if it is being changed
        if 'idNumber' in data and (data.get('idNumber') or '').strip():
            id_number = (data.get('idNumber') or '').strip()
            id_type = data.get('idType', candidate['personalDetails'].get('idType', 'israeli'))
            if id_type == 'israeli':
                valid, normalized = validate_israeli_id(id_number)
                if not valid:
                    return jsonify({'error': 'ת.ז. אינה תקינה לפי כללי משרד הפנים'}), 400
                id_number = normalized
            # Unique across other candidates
            if any((c.get('personalDetails') or {}).get('idNumber') == id_number
                   and c['candidateId'] != candidate_id for c in candidates):
                return jsonify({'error': 'מספר זיהוי זה כבר קיים במערכת'}), 400
            data['idNumber'] = id_number

        for field in ['firstName', 'lastName', 'phone', 'cellPhone', 'email',
                      'birthDate', 'fatherName', 'motherName', 'motherMaidenName',
                      'idNumber', 'idType', 'address', 'city', 'country', 'floor',
                      'entrance', 'apartment', 'zipCode', 'notes']:
            if field in data:
                candidate['personalDetails'][field] = (data.get(field) or '').strip() if field != 'idType' else data.get(field)

        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)

        return jsonify({'success': True, 'message': 'פרטי מועמד עודכנו בהצלחה'})
    except Exception as e:
        print(f'Update candidate details error: {e}')
        return jsonify({'error': 'שגיאה בעדכון פרטי מועמד'}), 500

@app.route('/api/candidate-permissions/default', methods=['GET'])
def get_candidate_default_permissions():
    """Get the global default candidate permission set"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify({'default': load_candidate_default_permissions()})
    except Exception as e:
        print(f'Get default candidate permissions error: {e}')
        return jsonify({'error': 'שגיאה בשליפת הרשאות'}), 500

@app.route('/api/candidate-permissions/default', methods=['PUT'])
def set_candidate_default_permissions():
    """Update the global default candidate permission set - main_admin only.
    Affects all candidates that don't have a manual override, without editing each one."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול לשנות הרשאות ברירת מחדל'}), 403

        data = request.get_json() or {}
        perms = data.get('permissions', [])
        save_candidate_default_permissions(perms)

        print(f'✅ Default candidate permissions updated: {len(perms)} permissions')
        return jsonify({'success': True, 'message': 'הרשאות ברירת מחדל למועמדים עודכנו', 'default': perms})
    except Exception as e:
        print(f'Set default candidate permissions error: {e}')
        return jsonify({'error': 'שגיאה בעדכון הרשאות'}), 500

@app.route('/api/candidates/<candidate_id>/permissions', methods=['PUT'])
def update_candidate_permissions(candidate_id):
    """Set a manual permission override for a specific candidate (main_admin only).
    Send permissions:null to reset back to inheriting the global default."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול לשנות הרשאות'}), 403

        data = request.get_json() or {}
        perms = data.get('permissions', None)  # None => reset to default

        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        candidate['permissions'] = perms  # list = override, None = inherit default
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)

        msg = 'הרשאות מועמד אופסו לברירת המחדל' if perms is None else 'הרשאות מועמד עודכנו'
        print(f'✅ Candidate {candidate_id} permissions: {"default" if perms is None else len(perms)}')
        return jsonify({'success': True, 'message': msg})
    except Exception as e:
        print(f'Update candidate permissions error: {e}')
        return jsonify({'error': 'שגיאה בעדכון הרשאות מועמד'}), 500

# ==================== RELATIVES & FORBIDDEN MARRIAGE ====================

def _relative_public_details(candidate):
    """Limited details of a candidate shown when confirming a relative."""
    d = candidate.get('personalDetails') or {}
    return {
        'candidateId': candidate['candidateId'],
        'firstName': d.get('firstName', ''),
        'lastName': d.get('lastName', ''),
        'phone': d.get('cellPhone') or d.get('phone', ''),
        'fatherName': d.get('fatherName', ''),
        'motherName': d.get('motherName', ''),
        'address': ', '.join([x for x in [d.get('address'), d.get('city')] if x]),
        'grandfatherName': d.get('grandfatherName', ''),
        'grandmotherName': d.get('grandmotherName', ''),
    }

def are_forbidden_match(candidate_a, candidate_b):
    """True if either candidate has the other marked as forbidden-marriage (פסול חיתון)."""
    if not candidate_a or not candidate_b:
        return False
    a_id = candidate_a['candidateId']
    b_id = candidate_b['candidateId']
    for rel in (candidate_a.get('relatives') or []):
        if rel.get('forbiddenMarriage') and rel.get('matchedCandidateId') == b_id:
            return True
    for rel in (candidate_b.get('relatives') or []):
        if rel.get('forbiddenMarriage') and rel.get('matchedCandidateId') == a_id:
            return True
    return False

@app.route('/api/candidates/<candidate_id>/relatives/search', methods=['POST'])
def search_relatives(candidate_id):
    """Search existing candidates that may match a relative by name (and optional gender)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'search_relatives'):
            return jsonify({'error': 'אין הרשאה לחיפוש קרובי משפחה'}), 403

        data = request.get_json() or {}
        first = (data.get('firstName') or '').strip()
        last = (data.get('lastName') or '').strip()
        gender = data.get('gender')

        candidates = load_candidates()
        results = []
        for c in candidates:
            if c['candidateId'] == candidate_id:
                continue
            d = c.get('personalDetails') or {}
            # match if first OR last name matches (case-insensitive contains)
            fn = (d.get('firstName') or '').strip()
            ln = (d.get('lastName') or '').strip()
            name_match = (first and first in fn) or (last and last in ln)
            if not name_match:
                continue
            if gender and d.get('gender') and d.get('gender') != gender:
                continue
            results.append(_relative_public_details(c))

        return jsonify({'results': results, 'count': len(results)})
    except Exception as e:
        print(f'Search relatives error: {e}')
        return jsonify({'error': 'שגיאה בחיפוש קרובי משפחה'}), 500

@app.route('/api/candidates/<candidate_id>/relatives', methods=['POST'])
def add_relative(candidate_id):
    """Add a relative to a candidate. forbiddenMarriage requires the mark_forbidden_marriage permission."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'add_candidate'):
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json() or {}
        forbidden = bool(data.get('forbiddenMarriage'))

        if forbidden and not has_permission(payload, 'mark_forbidden_marriage'):
            return jsonify({'error': 'אין הרשאה לסמן כפסול חיתון'}), 403

        candidates = load_candidates()
        candidate = next((c for c in candidates if c['candidateId'] == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        relative = {
            'relativeId': str(uuid4()),
            'firstName': (data.get('firstName') or '').strip(),
            'lastName': (data.get('lastName') or '').strip(),
            'gender': data.get('gender', ''),
            'matchedCandidateId': data.get('matchedCandidateId'),
            'confirmedRelative': bool(data.get('confirmedRelative')),
            'forbiddenMarriage': forbidden,
            'willingToMatch': bool(data.get('willingToMatch')),
            'addedBy': payload['userId'],
            'addedAt': datetime.now().isoformat(),
        }
        candidate.setdefault('relatives', []).append(relative)
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)

        print(f'✅ Relative added to {candidate_id} (forbidden={forbidden})')
        return jsonify({'success': True, 'message': 'קרוב משפחה נוסף בהצלחה', 'relative': relative}), 201
    except Exception as e:
        print(f'Add relative error: {e}')
        return jsonify({'error': 'שגיאה בהוספת קרוב משפחה'}), 500

@app.route('/api/candidates/<candidate_id>/relatives/<relative_id>', methods=['PUT'])
def update_relative(candidate_id, relative_id):
    """Update a relative. Removing a forbidden-marriage mark requires main_admin (unmark_forbidden_marriage)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json() or {}
        candidates = load_candidates()
        candidate = next((c for c in candidates if c['candidateId'] == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        relative = next((r for r in candidate.get('relatives', []) if r['relativeId'] == relative_id), None)
        if not relative:
            return jsonify({'error': 'קרוב משפחה לא נמצא'}), 404

        # Special protection: only main_admin can REMOVE an existing forbidden-marriage mark
        if 'forbiddenMarriage' in data:
            new_forbidden = bool(data['forbiddenMarriage'])
            if relative.get('forbiddenMarriage') and not new_forbidden:
                if payload['userType'] != 'main_admin':
                    return jsonify({'error': 'רק מנהל ראשי יכול לבטל סימון פסול חיתון'}), 403
            if not relative.get('forbiddenMarriage') and new_forbidden:
                if not has_permission(payload, 'mark_forbidden_marriage'):
                    return jsonify({'error': 'אין הרשאה לסמן כפסול חיתון'}), 403
            relative['forbiddenMarriage'] = new_forbidden

        for field in ['firstName', 'lastName', 'gender', 'matchedCandidateId', 'confirmedRelative', 'willingToMatch']:
            if field in data:
                relative[field] = data[field]

        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True, 'message': 'קרוב משפחה עודכן', 'relative': relative})
    except Exception as e:
        print(f'Update relative error: {e}')
        return jsonify({'error': 'שגיאה בעדכון קרוב משפחה'}), 500

@app.route('/api/candidates/<candidate_id>/relatives/<relative_id>', methods=['DELETE'])
def delete_relative(candidate_id, relative_id):
    """Delete a relative. A forbidden-marriage relative can only be removed by main_admin."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        candidates = load_candidates()
        candidate = next((c for c in candidates if c['candidateId'] == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        relative = next((r for r in candidate.get('relatives', []) if r['relativeId'] == relative_id), None)
        if not relative:
            return jsonify({'error': 'קרוב משפחה לא נמצא'}), 404

        if relative.get('forbiddenMarriage') and payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול להסיר קרוב המסומן כפסול חיתון'}), 403

        candidate['relatives'] = [r for r in candidate['relatives'] if r['relativeId'] != relative_id]
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True, 'message': 'קרוב משפחה הוסר'})
    except Exception as e:
        print(f'Delete relative error: {e}')
        return jsonify({'error': 'שגיאה בהסרת קרוב משפחה'}), 500

@app.route('/api/candidates/<candidate_id>/status', methods=['PUT'])
def update_candidate_status(candidate_id):
    """Update candidate status"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json()
        new_status = data.get('newStatus')
        reason = data.get('reason', '')

        if not new_status:
            return jsonify({'error': 'סטטוס נדרוש'}), 400

        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)

        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        old_status = candidate.get('status')

        # Initialize history if not exists
        if 'statusHistory' not in candidate:
            candidate['statusHistory'] = []

        # Add to history
        history_entry = {
            'oldStatus': old_status,
            'newStatus': new_status,
            'reason': reason,
            'changedBy': payload['userId'],
            'changedAt': datetime.now().isoformat()
        }
        candidate['statusHistory'].append(history_entry)

        # Update status
        candidate['status'] = new_status
        candidate['updatedAt'] = datetime.now().isoformat()

        save_candidates(candidates)

        print(f'✅ Candidate {candidate_id} status changed: {old_status} → {new_status}')
        return jsonify({
            'success': True,
            'message': 'סטטוס שונה בהצלחה',
            'candidate': candidate
        })
    except Exception as e:
        print(f'Update status error: {e}')
        import traceback
        traceback.print_exc()
        return jsonify({'error': f'שגיאה בשינוי סטטוס: {str(e)}'}), 500

@app.route('/api/candidates/<candidate_id>/history', methods=['GET'])
def get_candidate_history(candidate_id):
    """Get candidate status history"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)

        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        history = candidate.get('statusHistory', [])
        return jsonify(history)
    except Exception as e:
        print(f'Get history error: {e}')
        return jsonify({'error': 'שגיאה בשליפת היסטוריה'}), 500

# ==================== MATCHES ====================

MATCHES_FILE = os.path.join(DATA_DIR, 'matches.json')

def load_matches():
    """Load matches from JSON file"""
    if os.path.exists(MATCHES_FILE):
        try:
            with open(MATCHES_FILE, 'r', encoding='utf-8') as f:
                return json.load(f)
        except:
            return []
    return []

def save_matches(matches):
    """Save matches to JSON file"""
    with open(MATCHES_FILE, 'w', encoding='utf-8') as f:
        json.dump(matches, f, ensure_ascii=False, indent=2)

@app.route('/api/matches', methods=['POST'])
def create_match():
    """Create a new match"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json()
        candidate1Id = data.get('candidate1Id')
        candidate2Id = data.get('candidate2Id')
        status = data.get('status', 'pending')
        matchPercentage = data.get('matchPercentage', 0)

        if not candidate1Id or not candidate2Id:
            return jsonify({'error': 'שדות נדרושים חסרים'}), 400

        matches = load_matches()

        new_match = {
            'matchId': str(uuid4()),
            'candidate1Id': candidate1Id,
            'candidate2Id': candidate2Id,
            'matchPercentage': matchPercentage,
            'status': status,
            'createdAt': datetime.now().isoformat(),
            'createdBy': payload['userId']
        }

        matches.append(new_match)
        save_matches(matches)

        print(f'✅ Match created: {candidate1Id} <-> {candidate2Id}')
        return jsonify({
            'success': True,
            'message': 'התאמה נוצרה בהצלחה',
            'match': new_match
        }), 201
    except Exception as e:
        print(f'❌ Create match error: {e}')
        return jsonify({'error': f'שגיאה ביצירת התאמה: {str(e)}'}), 500

@app.route('/api/matches', methods=['GET'])
def get_matches():
    """Get all matches"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        matches = load_matches()
        return jsonify(matches)
    except Exception as e:
        print(f'Get matches error: {e}')
        return jsonify({'error': 'שגיאה בשליפת התאמות'}), 500

@app.route('/api/matches/<match_id>', methods=['PUT'])
def update_match(match_id):
    """Update match status"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json()
        new_status = data.get('status')

        if not new_status:
            return jsonify({'error': 'סטטוס נדרוש'}), 400

        matches = load_matches()
        match = next((m for m in matches if m['matchId'] == match_id), None)

        if not match:
            return jsonify({'error': 'התאמה לא נמצאה'}), 404

        match['status'] = new_status
        match['updatedAt'] = datetime.now().isoformat()

        save_matches(matches)

        print(f'✅ Match {match_id} updated to {new_status}')
        return jsonify({
            'success': True,
            'message': 'התאמה עודכנה בהצלחה',
            'match': match
        })
    except Exception as e:
        print(f'Update match error: {e}')
        return jsonify({'error': 'שגיאה בעדכון התאמה'}), 500

# ==================== MATCHING ALGORITHM ====================

def calculate_match_score(candidate1, candidate2):
    """
    Calculate match score between two candidates
    Score is based on:
    - Answer compatibility (exact match = 100 points)
    - Weighted by importance rating of each answer
    - Returns percentage (0-100)
    """
    if not candidate1 or not candidate2:
        return 0

    answers1 = (candidate1.get('questionnaire') or {}).get('answers', {})
    importance1 = (candidate1.get('questionnaire') or {}).get('importance', {})

    answers2 = (candidate2.get('questionnaire') or {}).get('answers', {})
    importance2 = (candidate2.get('questionnaire') or {}).get('importance', {})

    if not answers1 or not answers2:
        return 0

    total_score = 0
    total_weight = 0

    # Compare each question
    for question_id in answers1:
        if question_id not in answers2:
            continue

        answer1 = answers1[question_id]
        answer2 = answers2[question_id]

        # Skip skipped questions
        if answer1 == 'SKIPPED' or answer2 == 'SKIPPED':
            continue

        # Get importance weights (1-5, default 3)
        imp1 = int(importance1.get(question_id, 3))
        imp2 = int(importance2.get(question_id, 3))
        weight = (imp1 + imp2) / 2  # Average importance

        # Check if answers match
        if answer1 == answer2:
            total_score += weight * 20  # 20 points per weight unit
        else:
            # Partial match for similar answers
            # For now, only exact matches count
            pass

        total_weight += weight * 20

    # Calculate percentage
    if total_weight == 0:
        return 0

    match_percentage = (total_score / total_weight) * 100
    return round(match_percentage, 1)

@app.route('/api/matches/calculate', methods=['POST'])
def calculate_match():
    """Calculate match between two candidates"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json()
        candidate1_id = data.get('candidate1Id')
        candidate2_id = data.get('candidate2Id')

        if not candidate1_id or not candidate2_id:
            return jsonify({'error': 'שני IDs של מועמדים נדרושים'}), 400

        candidates = load_candidates()
        candidate1 = next((c for c in candidates if c['candidateId'] == candidate1_id), None)
        candidate2 = next((c for c in candidates if c['candidateId'] == candidate2_id), None)

        if not candidate1 or not candidate2:
            return jsonify({'error': 'מועמד אחד או יותר לא נמצא'}), 404

        score = calculate_match_score(candidate1, candidate2)

        return jsonify({
            'candidate1Id': candidate1_id,
            'candidate2Id': candidate2_id,
            'matchPercentage': score,
            'timestamp': datetime.now().isoformat()
        })
    except Exception as e:
        print(f'Calculate match error: {e}')
        return jsonify({'error': 'שגיאה בחישוב התאמה'}), 500

@app.route('/api/matches/find-best', methods=['GET'])
def find_best_matches():
    """Find top 10 best matches overall"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if payload['userType'] not in ['main_admin', 'admin', 'matchmaker']:
            return jsonify({'error': 'אין הרשאה'}), 403

        # main_admin may override the forbidden-marriage block to see those pairs (with warning)
        include_forbidden = request.args.get('includeForbidden') == 'true' and payload['userType'] == 'main_admin'

        candidates = load_candidates()

        # Filter candidates with completed questionnaires
        completed = [c for c in candidates if (c.get('questionnaire') or {}).get('answers')]

        if len(completed) < 2:
            return jsonify({
                'matches': [],
                'message': 'צריך לפחות 2 מועמדים עם שאלונות הושלמים'
            })

        # Calculate all match pairs
        match_list = []
        blocked_count = 0
        for i in range(len(completed)):
            for j in range(i + 1, len(completed)):
                forbidden = are_forbidden_match(completed[i], completed[j])
                # Forbidden pairs are excluded entirely unless a main_admin explicitly overrides
                if forbidden and not include_forbidden:
                    blocked_count += 1
                    continue
                score = calculate_match_score(completed[i], completed[j])
                if score > 0:
                    match_list.append({
                        'candidate1Id': completed[i]['candidateId'],
                        'candidate1UserId': completed[i]['userId'],
                        'candidate2Id': completed[j]['candidateId'],
                        'candidate2UserId': completed[j]['userId'],
                        'matchPercentage': score,
                        'forbiddenMarriage': forbidden
                    })

        # Sort by score descending and take top 10
        match_list.sort(key=lambda x: x['matchPercentage'], reverse=True)
        top_matches = match_list[:10]

        return jsonify({
            'totalPossibleMatches': len(match_list),
            'topMatches': top_matches,
            'blockedForbiddenPairs': blocked_count
        })
    except Exception as e:
        print(f'Find best matches error: {e}')
        return jsonify({'error': 'שגיאה בחיפוש התאמות'}), 500

@app.route('/api/matches/find-for-candidate/<candidate_id>', methods=['GET'])
def find_matches_for_candidate(candidate_id):
    """Find all matches for a specific candidate"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        candidates = load_candidates()
        target_candidate = next((c for c in candidates if c['candidateId'] == candidate_id), None)

        if not target_candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        # Get questionnaire completion
        if not (target_candidate.get('questionnaire') or {}).get('answers'):
            return jsonify({
                'matches': [],
                'message': 'המועמד עדיין לא סיים את השאלון'
            })

        include_forbidden = request.args.get('includeForbidden') == 'true' and payload['userType'] == 'main_admin'

        # Calculate matches with all other candidates
        match_list = []
        blocked_count = 0
        for candidate in candidates:
            if candidate['candidateId'] == candidate_id:
                continue
            if not (candidate.get('questionnaire') or {}).get('answers'):
                continue

            forbidden = are_forbidden_match(target_candidate, candidate)
            if forbidden and not include_forbidden:
                blocked_count += 1
                continue

            score = calculate_match_score(target_candidate, candidate)
            if score > 0:
                match_list.append({
                    'candidateId': candidate['candidateId'],
                    'userId': candidate['userId'],
                    'status': candidate.get('status', 'unknown'),
                    'matchPercentage': score,
                    'forbiddenMarriage': forbidden
                })

        # Sort by score descending
        match_list.sort(key=lambda x: x['matchPercentage'], reverse=True)

        return jsonify({
            'targetCandidateId': candidate_id,
            'matches': match_list,
            'totalMatches': len(match_list),
            'blockedForbiddenPairs': blocked_count
        })
    except Exception as e:
        print(f'Find candidate matches error: {e}')
        return jsonify({'error': 'שגיאה בחיפוש התאמות'}), 500

# ==================== ARCHIVE & STATUS ====================

STATUSES = ['registration', 'active', 'in_process', 'paused', 'married', 'archive', 'not_wanted']

@app.route('/api/candidates/<candidate_id>/update-status', methods=['PUT'])
def update_candidate_status_advanced(candidate_id):
    """Update candidate status with full details"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if not has_permission(payload, 'change_candidate_status'):
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json()
        new_status = data.get('status')
        reason = data.get('reason', '')
        notes = data.get('notes', '')

        if new_status not in STATUSES:
            return jsonify({'error': f'סטטוס לא חוקי. אפשרויות: {", ".join(STATUSES)}'}), 400

        candidates = load_candidates()
        candidate = next((c for c in candidates if c['candidateId'] == candidate_id), None)

        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        old_status = candidate.get('status', 'unknown')

        # Initialize history if not exists
        if 'statusHistory' not in candidate:
            candidate['statusHistory'] = []

        # Add to history
        history_entry = {
            'oldStatus': old_status,
            'newStatus': new_status,
            'reason': reason,
            'notes': notes,
            'changedBy': payload['userId'],
            'changedAt': datetime.now().isoformat()
        }
        candidate['statusHistory'].append(history_entry)

        # Update status
        candidate['status'] = new_status
        candidate['updatedAt'] = datetime.now().isoformat()

        save_candidates(candidates)

        print(f'✅ Candidate {candidate_id} status: {old_status} → {new_status}')
        return jsonify({
            'success': True,
            'message': f'סטטוס עודכן: {old_status} → {new_status}',
            'candidate': candidate
        })
    except Exception as e:
        print(f'Update status error: {e}')
        return jsonify({'error': 'שגיאה בעדכון סטטוס'}), 500

@app.route('/api/candidates/by-status/<status>', methods=['GET'])
def get_candidates_filtered_by_status(status):
    """Get all candidates with specific status"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if status not in STATUSES:
            return jsonify({'error': f'סטטוס לא חוקי'}), 400

        candidates = load_candidates()
        filtered = [c for c in candidates if c.get('status') == status]

        return jsonify({
            'status': status,
            'count': len(filtered),
            'candidates': filtered
        })
    except Exception as e:
        print(f'Get candidates by status error: {e}')
        return jsonify({'error': 'שגיאה בשליפת מועמדים'}), 500

# ==================== STATISTICS ====================

@app.route('/api/statistics/overview', methods=['GET'])
def get_overview_stats():
    """Get overview statistics"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        # Only admins can access statistics
        if payload['userType'] not in ['main_admin', 'admin']:
            return jsonify({'error': 'אין הרשאה'}), 403

        candidates = load_candidates()
        matches = load_matches()

        # Calculate stats
        total_candidates = len(candidates)
        active_candidates = len([c for c in candidates if c.get('status') == 'active'])
        registration_candidates = len([c for c in candidates if c.get('status') == 'registration'])

        total_matches = len(matches)
        approved_matches = len([m for m in matches if m.get('status') == 'approved'])
        rejected_matches = len([m for m in matches if m.get('status') == 'rejected'])

        # Calculate average match percentage
        avg_match = 0
        if matches:
            avg_match = sum(m.get('matchPercentage', 0) for m in matches) / len(matches)

        return jsonify({
            'totalCandidates': total_candidates,
            'activeCandidates': active_candidates,
            'registrationCandidates': registration_candidates,
            'totalMatches': total_matches,
            'approvedMatches': approved_matches,
            'rejectedMatches': rejected_matches,
            'averageMatchPercentage': round(avg_match, 1),
            'generatedAt': datetime.now().isoformat()
        })
    except Exception as e:
        print(f'Statistics error: {e}')
        return jsonify({'error': 'שגיאה בשליפת סטטיסטיקות'}), 500

@app.route('/api/statistics/candidates-by-status', methods=['GET'])
def get_candidates_by_status():
    """Get candidates grouped by status"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if payload['userType'] not in ['main_admin', 'admin']:
            return jsonify({'error': 'אין הרשאה'}), 403

        candidates = load_candidates()
        status_groups = {}

        for candidate in candidates:
            status = candidate.get('status', 'unknown')
            if status not in status_groups:
                status_groups[status] = 0
            status_groups[status] += 1

        return jsonify(status_groups)
    except Exception as e:
        print(f'Status stats error: {e}')
        return jsonify({'error': 'שגיאה'}), 500

@app.route('/api/statistics/matches-by-status', methods=['GET'])
def get_matches_by_status():
    """Get matches grouped by status"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if payload['userType'] not in ['main_admin', 'admin']:
            return jsonify({'error': 'אין הרשאה'}), 403

        matches = load_matches()
        status_groups = {}

        for match in matches:
            status = match.get('status', 'unknown')
            if status not in status_groups:
                status_groups[status] = 0
            status_groups[status] += 1

        return jsonify(status_groups)
    except Exception as e:
        print(f'Match stats error: {e}')
        return jsonify({'error': 'שגיאה'}), 500

@app.route('/api/statistics/detailed', methods=['GET'])
def get_detailed_statistics():
    """Get detailed statistics for dashboard"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        if payload['userType'] not in ['main_admin', 'admin']:
            return jsonify({'error': 'אין הרשאה'}), 403

        candidates = load_candidates()
        matches = load_matches()
        users = load_users()

        # Candidates statistics
        total_candidates = len(candidates)
        candidates_by_status = {}
        for status in STATUSES:
            candidates_by_status[status] = len([c for c in candidates if c.get('status') == status])

        # Questionnaire completion (questionnaire may be None for admin-created candidates)
        completed_questionnaires = len([c for c in candidates if (c.get('questionnaire') or {}).get('answers')])
        incomplete_questionnaires = total_candidates - completed_questionnaires

        # Matches statistics
        total_matches = len(matches)
        high_quality_matches = len([m for m in matches if m.get('matchPercentage', 0) > 70])
        matches_by_status = {}
        for match in matches:
            status = match.get('status', 'pending')
            matches_by_status[status] = matches_by_status.get(status, 0) + 1

        # User statistics
        total_users = len(users)
        users_by_type = {}
        for user in users:
            user_type = user.get('userType', 'unknown')
            users_by_type[user_type] = users_by_type.get(user_type, 0) + 1

        return jsonify({
            'timestamp': datetime.now().isoformat(),
            'candidates': {
                'total': total_candidates,
                'byStatus': candidates_by_status,
                'withQuestionnaire': completed_questionnaires,
                'withoutQuestionnaire': incomplete_questionnaires,
                'completionRate': round((completed_questionnaires / total_candidates * 100), 1) if total_candidates > 0 else 0
            },
            'matches': {
                'total': total_matches,
                'highQuality': high_quality_matches,
                'byStatus': matches_by_status,
                'averagePercentage': round(sum(m.get('matchPercentage', 0) for m in matches) / len(matches), 1) if matches else 0
            },
            'users': {
                'total': total_users,
                'byType': users_by_type
            }
        })
    except Exception as e:
        print(f'Detailed statistics error: {e}')
        return jsonify({'error': 'שגיאה בשליפת סטטיסטיקות'}), 500

# ==================== DATE CONVERSION (Hebrew <-> Gregorian) ====================

HEBREW_MONTHS = {
    1: 'ניסן', 2: 'אייר', 3: 'סיוון', 4: 'תמוז', 5: 'אב', 6: 'אלול',
    7: 'תשרי', 8: 'חשוון', 9: 'כסלו', 10: 'טבת', 11: 'שבט', 12: 'אדר', 13: 'אדר ב׳'
}

def convert_date(date_str, from_calendar):
    """Convert a date between Hebrew and Gregorian.
    date_str for gregorian: 'YYYY-MM-DD'. For hebrew: 'YYYY-MM-DD' (hebrew year/month/day numbers).
    Returns dict with both gregorian and hebrew representations."""
    if not HEBREW_DATES_AVAILABLE:
        return {'error': 'ספריית תאריך עברי אינה מותקנת'}
    try:
        parts = [int(p) for p in date_str.split('-')]
        y, m, d = parts[0], parts[1], parts[2]

        if from_calendar == 'hebrew':
            heb = heb_dates.HebrewDate(y, m, d)
            greg = heb.to_greg()
        else:
            greg = heb_dates.GregorianDate(y, m, d)
            heb = greg.to_heb()

        return {
            'gregorian': {
                'year': greg.year, 'month': greg.month, 'day': greg.day,
                'iso': f'{greg.year:04d}-{greg.month:02d}-{greg.day:02d}',
                'display': f'{greg.day:02d}/{greg.month:02d}/{greg.year}'
            },
            'hebrew': {
                'year': heb.year, 'month': heb.month, 'day': heb.day,
                'iso': f'{heb.year:04d}-{heb.month:02d}-{heb.day:02d}',
                'display': f'{heb.day} {HEBREW_MONTHS.get(heb.month, heb.month)} {heb.year}'
            }
        }
    except Exception as e:
        return {'error': f'תאריך לא תקין: {str(e)}'}

@app.route('/api/convert-date', methods=['POST'])
def convert_date_endpoint():
    """Convert a date between Hebrew and Gregorian calendars"""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json() or {}
        date_str = (data.get('date') or '').strip()
        from_calendar = data.get('from', 'gregorian')  # 'gregorian' or 'hebrew'

        if not date_str:
            return jsonify({'error': 'תאריך נדרש'}), 400

        result = convert_date(date_str, from_calendar)
        if 'error' in result:
            return jsonify(result), 400
        return jsonify(result)
    except Exception as e:
        print(f'Convert date error: {e}')
        return jsonify({'error': 'שגיאה בהמרת תאריך'}), 500

# ==================== ID VALIDATION (Israeli Teudat Zehut) ====================

def validate_israeli_id(id_number):
    """Validate an Israeli ID number (Teudat Zehut) using the official check-digit algorithm.
    Returns (is_valid, normalized_id)."""
    id_str = ''.join(ch for ch in str(id_number) if ch.isdigit())
    if not id_str or len(id_str) > 9:
        return False, id_str
    # Pad with leading zeros to 9 digits
    id_str = id_str.zfill(9)
    # All-same-digit ids (like 000000000) are invalid
    if len(set(id_str)) == 1:
        return False, id_str
    total = 0
    for i, ch in enumerate(id_str):
        digit = int(ch)
        # Multiply digits at odd positions (0-indexed even) by 1, others by 2
        factor = 1 if i % 2 == 0 else 2
        product = digit * factor
        if product > 9:
            product -= 9
        total += product
    is_valid = (total % 10 == 0)
    return is_valid, id_str

@app.route('/api/validate-id', methods=['POST'])
def validate_id_endpoint():
    """Validate an identification number. Israeli IDs are checked with the official algorithm;
    foreign IDs (e.g. US SSN) are accepted as-is when idType='foreign'."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json() or {}
        id_number = (data.get('idNumber') or '').strip()
        id_type = data.get('idType', 'israeli')  # 'israeli' or 'foreign'

        if not id_number:
            return jsonify({'valid': False, 'error': 'מספר זיהוי נדרש'}), 400

        if id_type == 'israeli':
            is_valid, normalized = validate_israeli_id(id_number)
            return jsonify({
                'valid': is_valid,
                'normalized': normalized,
                'message': 'ת.ז. תקינה' if is_valid else 'ת.ז. אינה תקינה לפי כללי משרד הפנים'
            })
        else:
            # Foreign ID - basic non-empty check only
            return jsonify({
                'valid': len(id_number) >= 4,
                'normalized': id_number,
                'message': 'מספר זיהוי זר התקבל'
            })
    except Exception as e:
        print(f'Validate id error: {e}')
        return jsonify({'error': 'שגיאה באימות מספר זיהוי'}), 500

# ==================== HEALTH CHECK ====================

@app.route('/api/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({'status': 'ok', 'message': 'Server is running'})

# ==================== MAIN ====================

if __name__ == '__main__':
    initialize_default_users()
    print("""
╔════════════════════════════════════════╗
║   🚀 מערכת שידוכים - חלק 4            ║
║   ניהול משתמשים                       ║
╠════════════════════════════════════════╣
║   Server running on:                   ║
║   http://localhost:5000                ║
║                                        ║
║   User: AHARON                         ║
║   Pass: 12345678                       ║
╚════════════════════════════════════════╝
    """)
    app.run(debug=True, host='localhost', port=5000)
