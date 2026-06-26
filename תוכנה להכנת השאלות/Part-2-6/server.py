#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import sys
import io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename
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
JWT_SECRET = os.environ.get('JWT_SECRET', 'shiduchim_system_secret_key_2026_very_secure_change_in_production')
JWT_ALGORITHM = 'HS256'
# Same env var db.py reads, so the SQLite DB *and* uploaded files share one
# directory. On Railway, point DATA_DIR at the mounted volume so both persist
# across redeploys; locally it defaults to ./data.
DATA_DIR = os.environ.get('DATA_DIR', 'data')
USERS_FILE = os.path.join(DATA_DIR, 'users.json')

# Ensure data directory exists
os.makedirs(DATA_DIR, exist_ok=True)

# ==================== SQLITE PERSISTENCE (replaces JSON files) ====================
from db import (
    load_users, save_users,
    load_questions, save_questions,
    load_categories, save_categories,
    load_candidates, save_candidates,
    load_matches, save_matches,
    load_candidate_default_permissions, save_candidate_default_permissions,
    load_field_visibility_defaults, save_field_visibility_defaults,
    load_uploads_meta, save_uploads_meta,
    load_required_user_fields, save_required_user_fields,
    load_recommendations, save_recommendations,
    load_match_requests, save_match_requests,
    load_assignments, save_assignments,
    load_admin_messages, save_admin_messages,
    load_rating_categories, save_rating_categories,
    load_questionnaire_flow, save_questionnaire_flow,
    load_audit_log, save_audit_log,
    load_security_settings, save_security_settings,
    load_communities, save_communities,
    load_permissions, save_permissions, ensure_permissions_seed, sync_permission_defaults,
    load_visibility_groups, save_visibility_groups, ensure_visibility_groups_seed,
    migrate_json_to_db
)

# Run migration on every startup (safe to call repeatedly — skips already-imported keys)
migrate_json_to_db()
ensure_permissions_seed()        # seed the permission catalog on first run (then user-editable)
sync_permission_defaults()       # introduce newly-added default permissions exactly once
ensure_visibility_groups_seed()  # seed default visibility groups on first run (then user-editable)

# ==================== DATA MANAGEMENT ====================

# load_users / save_users imported from db.py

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
                'search_relatives', 'mark_forbidden_marriage', 'unmark_forbidden_marriage',
                'view_public_profile', 'view_private_profile', 'view_medical_data',
                'upload_files', 'manage_file_permissions'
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
            'view_candidate_answers', 'send_offers', 'edit_user_info', 'approve_user_info',
            'view_public_profile', 'view_private_profile', 'view_medical_data',
            'upload_files', 'manage_file_permissions'
        ],
        'admin': [
            'add_categories', 'add_question', 'add_candidate', 'change_candidate_status',
            'add_note', 'add_recommendation', 'view_action_history', 'request_group_match',
            'view_candidate_answers', 'edit_user_info',
            'view_public_profile', 'view_private_profile', 'upload_files'
        ],
        'matchmaker': [
            'add_candidate', 'change_candidate_status', 'add_note', 'add_recommendation',
            'request_private_match', 'request_group_match', 'view_candidate_answers', 'send_offers',
            'view_public_profile'
        ],
        'candidate': [
            'edit_user_info', 'view_candidate_answers', 'access_candidate_desk',
            'fill_questionnaire', 'contact_management'
        ],
        'recommender': [
            'add_recommendation', 'search_recommendations', 'access_candidate_desk', 'contact_management'
        ],
        'medical_matchmaker': [
            'add_candidate', 'change_candidate_status', 'add_note', 'add_recommendation',
            'request_private_match', 'request_group_match', 'view_candidate_answers',
            'send_offers', 'view_medical_data', 'view_private_profile', 'view_public_profile',
            'upload_files'
        ],
        'medical_expert': [
            'view_medical_data', 'view_public_profile', 'add_note'
        ],
        # ---- new user types (spec parts 3,4,11,12 / medical advisor) ----
        'community_admin': [
            'create_user', 'edit_user_info', 'add_candidate', 'change_candidate_status',
            'add_note', 'add_recommendation', 'view_action_history', 'request_group_match',
            'request_community_match', 'view_candidate_answers', 'view_public_profile',
            'view_private_profile', 'upload_files', 'create_community', 'manage_community',
            'manage_community_changes', 'access_settings'
        ],
        'community_support': [
            'add_candidate', 'add_note', 'add_recommendation', 'view_action_history',
            'view_candidate_answers', 'view_public_profile', 'manage_community_changes',
            'access_settings'
        ],
        'parent': [
            'view_public_profile', 'add_recommendation', 'access_candidate_desk',
            'access_settings', 'contact_management'
        ],
        'senior_matchmaker': [
            'add_candidate', 'change_candidate_status', 'add_note', 'add_recommendation',
            'request_private_match', 'request_group_match', 'request_community_match',
            'view_candidate_answers', 'send_offers', 'view_public_profile', 'view_private_profile',
            'access_matchmaker_desk', 'manage_assigned_candidates', 'rate_assigned_candidates',
            'view_other_matchmaker_ratings', 'suggest_to_admin', 'contact_management', 'access_settings'
        ],
        'rabbinical_matchmaker': [
            'add_candidate', 'change_candidate_status', 'add_note', 'add_recommendation',
            'request_private_match', 'request_group_match', 'view_candidate_answers', 'send_offers',
            'view_public_profile', 'access_matchmaker_desk', 'manage_assigned_candidates',
            'suggest_to_admin', 'contact_management', 'access_settings'
        ]
    }
    return permissions.get(user_type, [])

# ==================== MIDDLEWARE ====================

def verify_token(request):
    """Verify JWT token from request headers or query param"""
    try:
        auth_header = request.headers.get('Authorization')
        token = None
        if auth_header:
            parts = auth_header.split()
            if len(parts) == 2 and parts[0].lower() == 'bearer':
                token = parts[1]

        if not token:
            token = request.args.get('token')

        if not token:
            return None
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

# ---- Audit log: record every mutating API call (part 9) ----
_AUDIT_SKIP = ('/api/audit', '/api/health')

@app.after_request
def _audit_mutations(resp):
    try:
        if request.method in ('POST', 'PUT', 'DELETE') and request.path.startswith('/api/') \
           and not any(request.path.startswith(p) for p in _AUDIT_SKIP):
            payload = verify_token(request)
            username = (payload or {}).get('username')
            if not username:                       # e.g. the login call has no token yet
                username = (request.get_json(silent=True) or {}).get('username')
            log = load_audit_log()
            log.append({
                'id': uuid4().hex[:10], 'at': datetime.now().isoformat(),
                'userId': (payload or {}).get('userId'), 'username': username,
                'method': request.method, 'path': request.path,
                'status': resp.status_code, 'ip': request.remote_addr,
            })
            if len(log) > 2000:
                log = log[-2000:]
            save_audit_log(log)
    except Exception as e:
        print(f'[audit] {e}')
    return resp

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
                'language': user.get('language', 'he'),
                'mustChangePassword': user.get('mustChangePassword', False),
                'wizardCompleted': user.get('wizardCompleted', False)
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

        import re as re_mod
        if len(new_password) < 8:
            return jsonify({'error': 'סיסמא חייבת להיות לפחות 8 תווים'}), 400
        if not re_mod.search(r'[a-z]', new_password):
            return jsonify({'error': 'סיסמא חייבת לכלול אות קטנה באנגלית'}), 400
        if not re_mod.search(r'[A-Z]', new_password):
            return jsonify({'error': 'סיסמא חייבת לכלול אות גדולה באנגלית'}), 400
        if not re_mod.search(r'[0-9]', new_password):
            return jsonify({'error': 'סיסמא חייבת לכלול מספר'}), 400
        if not re_mod.search(r'[!@#$%^&*()_+\-=\[\]{};:\'",.<>?/\\|`~]', new_password):
            return jsonify({'error': 'סיסמא חייבת לכלול סימן מיוחד (לדוגמא: @, #, !, $)'}), 400

        users = load_users()
        user = next((u for u in users if u['userId'] == payload['userId']), None)

        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        # Verify old password
        if not check_password_hash(user['passwordHash'], old_password):
            return jsonify({'error': 'סיסמא ישנה שגויה'}), 401

        # Update password and clear forced change flag
        user['passwordHash'] = generate_password_hash(new_password)
        user['mustChangePassword'] = False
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
        id_number = data.get('idNumber', '').strip()
        email = data.get('email', '')
        user_type = data.get('userType', '')
        profile = data.get('profile', {})

        if not username or not id_number or not email or not user_type:
            return jsonify({'error': 'שדות נדרושים חסרים'}), 400

        import re
        if not re.match(r'^[A-Za-z][A-Za-z0-9]{2,}$', username):
            return jsonify({'error': 'שם משתמש חייב להיות באותיות אנגליות (ומספרים), לפחות 3 תווים, ולהתחיל באות'}), 400

        users = load_users()
        if any(u['username'].upper() == username.upper() for u in users):
            return jsonify({'error': 'שם משתמש כבר קיים'}), 400

        password = id_number

        if not isinstance(profile, dict):
            profile = {}
        profile.setdefault('idNumber', id_number)   # keep the identifier on the profile

        new_user = {
            'userId': str(uuid4()),
            'username': username,
            'passwordHash': generate_password_hash(password),
            'email': email,
            'userType': user_type,
            'permissions': get_default_permissions_by_user_type(user_type),
            'profile': profile or {'firstName': '', 'lastName': '', 'phone': ''},
            'status': 'active',
            'mustChangePassword': True,
            'createdAt': datetime.now().isoformat(),
            'lastLogin': None
        }

        users.append(new_user)
        save_users(users)

        return jsonify({
            'success': True,
            'message': f'משתמש נוצר בהצלחה. הסיסמא הראשונית היא מספר הזיהוי: {id_number}',
            'user': {
                'userId': new_user['userId'],
                'username': new_user['username'],
                'userType': new_user['userType']
            },
            'initialPassword': id_number
        }), 201
    except Exception as e:
        print(f'Create user error: {e}')
        return jsonify({'error': 'שגיאה ביצירת משתמש'}), 500

@app.route('/api/users/check-username', methods=['POST'])
def check_username():
    try:
        data = request.get_json() or {}
        username = data.get('username', '').strip()
        if not username:
            return jsonify({'available': False, 'error': 'שם משתמש ריק'}), 400
        import re
        if not re.match(r'^[A-Za-z][A-Za-z0-9]{2,}$', username):
            return jsonify({'available': False, 'error': 'שם משתמש חייב להיות באותיות אנגליות (ומספרים), לפחות 3 תווים, ולהתחיל באות'})
        users = load_users()
        taken = any(u['username'].upper() == username.upper() for u in users)
        return jsonify({'available': not taken, 'username': username})
    except Exception as e:
        return jsonify({'available': False, 'error': str(e)}), 500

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
            'permissions': user.get('permissions', []),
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
        # Merge any additional profile fields sent as a `profile` object
        if isinstance(data.get('profile'), dict):
            user.setdefault('profile', {})
            for k, v in data['profile'].items():
                if k != 'idNumber' or not user['profile'].get('idNumber'):  # don't overwrite an existing id
                    user['profile'][k] = v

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

# ---- First-login wizard ----

@app.route('/api/users/me/wizard-complete', methods=['POST'])
def complete_wizard():
    """Mark the current user's first-login wizard as done. Optionally saves the
    chosen questions language and any final profile fields in the same call."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        data = request.get_json() or {}
        users = load_users()
        user = next((u for u in users if u['userId'] == payload['userId']), None)
        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        user.setdefault('profile', {})
        if isinstance(data.get('profile'), dict):
            for k, v in data['profile'].items():
                user['profile'][k] = v
        if data.get('questionsLanguage'):
            user['profile']['questionsLanguage'] = data['questionsLanguage']
        if data.get('language'):
            user['language'] = data['language']
        user['wizardCompleted'] = True
        save_users(users)
        return jsonify({'success': True, 'message': 'ההגדרה הראשונית הושלמה', 'profile': user['profile']})
    except Exception as e:
        print(f'Complete wizard error: {e}')
        return jsonify({'error': 'שגיאה בסיום ההגדרה הראשונית'}), 500

@app.route('/api/settings/required-user-fields', methods=['GET'])
def get_required_user_fields():
    """Which profile fields user 1 marked mandatory (drives the wizard re-show)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify({'fields': load_required_user_fields()})
    except Exception as e:
        print(f'Get required fields error: {e}')
        return jsonify({'error': 'שגיאה בשליפת שדות חובה'}), 500

@app.route('/api/settings/required-user-fields', methods=['PUT'])
def set_required_user_fields():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_required_fields'):
            return jsonify({'error': 'אין לך הרשאה לקבוע שדות חובה'}), 403
        data = request.get_json() or {}
        fields = data.get('fields', [])
        if not isinstance(fields, list):
            return jsonify({'error': 'פורמט שגוי'}), 400
        save_required_user_fields(fields)
        return jsonify({'success': True, 'fields': fields})
    except Exception as e:
        print(f'Set required fields error: {e}')
        return jsonify({'error': 'שגיאה בעדכון שדות חובה'}), 500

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

# ==================== PERMISSIONS CATALOG (data-driven) ====================

import re as _re

def _can_manage_permissions(payload):
    """Who may edit the permission catalog itself."""
    return has_permission(payload, 'add_permission_types')  # main_admin always passes

@app.route('/api/permissions', methods=['GET'])
def get_permissions_catalog():
    """List all permissions in the catalog (for the permission editor and the manager)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        from db import PERMISSION_CATEGORIES
        return jsonify({'permissions': load_permissions(), 'categories': PERMISSION_CATEGORIES})
    except Exception as e:
        print(f'Get permissions catalog error: {e}')
        return jsonify({'error': 'שגיאה בשליפת הרשאות'}), 500

@app.route('/api/permissions', methods=['POST'])
def add_permission():
    """Add a new permission to the catalog."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not _can_manage_permissions(payload):
            return jsonify({'error': 'אין לך הרשאה לנהל הרשאות'}), 403

        data = request.get_json() or {}
        key = (data.get('key') or '').strip().lower()
        label = (data.get('label') or '').strip()
        category = (data.get('category') or 'general').strip()

        if not key or not label:
            return jsonify({'error': 'חובה למלא מפתח ותווית'}), 400
        if not _re.match(r'^[a-z][a-z0-9_]{2,}$', key):
            return jsonify({'error': 'מפתח חייב להיות באנגלית קטנה, מספרים וקו תחתון (לפחות 3 תווים)'}), 400

        perms = load_permissions()
        if any(p['key'] == key for p in perms):
            return jsonify({'error': 'מפתח הרשאה כבר קיים'}), 409

        perms.append({'key': key, 'label': label, 'category': category, 'protected': False})
        save_permissions(perms)
        print(f'✅ Permission added: {key}')
        return jsonify({'success': True, 'message': 'הרשאה נוספה', 'permission': {'key': key, 'label': label, 'category': category, 'protected': False}})
    except Exception as e:
        print(f'Add permission error: {e}')
        return jsonify({'error': 'שגיאה בהוספת הרשאה'}), 500

@app.route('/api/permissions/<key>', methods=['PUT'])
def edit_permission(key):
    """Edit a permission's label/category (the key itself is immutable)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not _can_manage_permissions(payload):
            return jsonify({'error': 'אין לך הרשאה לנהל הרשאות'}), 403

        data = request.get_json() or {}
        perms = load_permissions()
        perm = next((p for p in perms if p['key'] == key), None)
        if not perm:
            return jsonify({'error': 'הרשאה לא נמצאה'}), 404

        if 'label' in data and data['label'].strip():
            perm['label'] = data['label'].strip()
        if 'category' in data and data['category'].strip():
            perm['category'] = data['category'].strip()
        save_permissions(perms)
        print(f'✅ Permission edited: {key}')
        return jsonify({'success': True, 'message': 'הרשאה עודכנה', 'permission': perm})
    except Exception as e:
        print(f'Edit permission error: {e}')
        return jsonify({'error': 'שגיאה בעדכון הרשאה'}), 500

@app.route('/api/permissions/<key>', methods=['DELETE'])
def delete_permission(key):
    """Delete a permission from the catalog (protected ones are blocked).
    Also strips the permission from every user so nothing dangles."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not _can_manage_permissions(payload):
            return jsonify({'error': 'אין לך הרשאה לנהל הרשאות'}), 403

        perms = load_permissions()
        perm = next((p for p in perms if p['key'] == key), None)
        if not perm:
            return jsonify({'error': 'הרשאה לא נמצאה'}), 404
        if perm.get('protected'):
            return jsonify({'error': 'לא ניתן למחוק הרשאת מערכת מוגנת'}), 400

        perms = [p for p in perms if p['key'] != key]
        save_permissions(perms)

        # strip from all users so no stale references remain
        users = load_users()
        changed = False
        for u in users:
            if isinstance(u.get('permissions'), list) and key in u['permissions']:
                u['permissions'] = [p for p in u['permissions'] if p != key]
                changed = True
        if changed:
            save_users(users)

        print(f'✅ Permission deleted: {key}')
        return jsonify({'success': True, 'message': 'הרשאה נמחקה'})
    except Exception as e:
        print(f'Delete permission error: {e}')
        return jsonify({'error': 'שגיאה במחיקת הרשאה'}), 500

# ==================== VISIBILITY GROUPS (named audiences) ====================

def viewer_can_see_group(group, viewer_payload, owner_id):
    """Resolve whether a viewer may see content tagged with a visibility group.
    Owner and main_admin always pass. (Ready for use once content is tagged.)"""
    if not viewer_payload:
        return False
    if viewer_payload.get('userType') == 'main_admin':
        return True
    if owner_id and viewer_payload.get('userId') == owner_id:
        return True
    if not group:
        return False
    if group.get('everyone'):
        return True
    if viewer_payload.get('userType') in (group.get('audienceTypes') or []):
        return True
    if viewer_payload.get('userId') in (group.get('audienceUsers') or []):
        return True
    return False

@app.route('/api/visibility-groups', methods=['GET'])
def get_visibility_groups():
    """List visibility groups (any authenticated user — needed to assign/resolve)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify({'groups': load_visibility_groups()})
    except Exception as e:
        print(f'Get visibility groups error: {e}')
        return jsonify({'error': 'שגיאה בשליפת קבוצות נראות'}), 500

@app.route('/api/visibility-groups', methods=['POST'])
def add_visibility_group():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_visibility_groups'):
            return jsonify({'error': 'אין לך הרשאה לנהל קבוצות נראות'}), 403

        data = request.get_json() or {}
        name = (data.get('name') or '').strip()
        if not name:
            return jsonify({'error': 'חובה למלא שם לקבוצה'}), 400

        groups = load_visibility_groups()
        new_group = {
            'id': 'vg_' + uuid4().hex[:8],
            'name': name,
            'description': (data.get('description') or '').strip(),
            'everyone': bool(data.get('everyone')),
            'audienceTypes': data.get('audienceTypes') or [],
            'audienceUsers': data.get('audienceUsers') or [],
            'system': False,
        }
        groups.append(new_group)
        save_visibility_groups(groups)
        print(f'✅ Visibility group added: {new_group["id"]} ({name})')
        return jsonify({'success': True, 'message': 'קבוצת נראות נוספה', 'group': new_group})
    except Exception as e:
        print(f'Add visibility group error: {e}')
        return jsonify({'error': 'שגיאה בהוספת קבוצת נראות'}), 500

@app.route('/api/visibility-groups/<group_id>', methods=['PUT'])
def edit_visibility_group(group_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_visibility_groups'):
            return jsonify({'error': 'אין לך הרשאה לנהל קבוצות נראות'}), 403

        data = request.get_json() or {}
        groups = load_visibility_groups()
        group = next((g for g in groups if g['id'] == group_id), None)
        if not group:
            return jsonify({'error': 'קבוצה לא נמצאה'}), 404

        if 'name' in data and data['name'].strip():
            group['name'] = data['name'].strip()
        if 'description' in data:
            group['description'] = (data['description'] or '').strip()
        if 'everyone' in data:
            group['everyone'] = bool(data['everyone'])
        if 'audienceTypes' in data:
            group['audienceTypes'] = data['audienceTypes'] or []
        if 'audienceUsers' in data:
            group['audienceUsers'] = data['audienceUsers'] or []
        save_visibility_groups(groups)
        print(f'✅ Visibility group edited: {group_id}')
        return jsonify({'success': True, 'message': 'קבוצת נראות עודכנה', 'group': group})
    except Exception as e:
        print(f'Edit visibility group error: {e}')
        return jsonify({'error': 'שגיאה בעדכון קבוצת נראות'}), 500

@app.route('/api/visibility-groups/<group_id>', methods=['DELETE'])
def delete_visibility_group(group_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_visibility_groups'):
            return jsonify({'error': 'אין לך הרשאה לנהל קבוצות נראות'}), 403

        groups = load_visibility_groups()
        group = next((g for g in groups if g['id'] == group_id), None)
        if not group:
            return jsonify({'error': 'קבוצה לא נמצאה'}), 404
        if group.get('system'):
            return jsonify({'error': 'לא ניתן למחוק קבוצת ברירת מחדל'}), 400

        save_visibility_groups([g for g in groups if g['id'] != group_id])
        print(f'✅ Visibility group deleted: {group_id}')
        return jsonify({'success': True, 'message': 'קבוצת נראות נמחקה'})
    except Exception as e:
        print(f'Delete visibility group error: {e}')
        return jsonify({'error': 'שגיאה במחיקת קבוצת נראות'}), 500

# ==================== RECOMMENDATIONS (part 4) ====================

def can_view_recommendation(rec, payload):
    """Resolve whether the caller may view a recommendation."""
    if not payload or not rec:
        return False
    if payload.get('userType') == 'main_admin':
        return True
    uid = payload.get('userId')
    if uid and uid in (rec.get('recommenderUserId'), rec.get('recommendedUserId')):
        return True   # creator and the recommended person always see it
    if uid in (rec.get('editors') or []):
        return True
    status = rec.get('status')
    if status in ('draft', 'pending'):
        return has_permission(payload, 'approve_recommendation')   # only approvers see unpublished
    if status == 'archived':
        return has_permission(payload, 'archive_recommendation')
    vis = rec.get('visibility') or {}                              # published -> check the audience
    if vis.get('everyone'):
        return True
    if payload.get('userType') in (vis.get('audienceTypes') or []):
        return True
    if uid in (vis.get('audienceUsers') or []):
        return True
    return False

def can_edit_recommendation(rec, payload):
    if not payload or not rec:
        return False
    if payload.get('userType') == 'main_admin':
        return True
    uid = payload.get('userId')
    return uid == rec.get('recommenderUserId') or uid in (rec.get('editors') or [])

@app.route('/api/recommendations', methods=['POST'])
def add_recommendation_route():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'add_recommendation'):
            return jsonify({'error': 'אין לך הרשאה להוסיף המלצה'}), 403
        data = request.get_json() or {}
        if not (data.get('content') or '').strip():
            return jsonify({'error': 'חובה למלא את תוכן ההמלצה'}), 400
        vis = data.get('visibility') or {}
        rec = {
            'recommendationId': 'rec_' + uuid4().hex[:10],
            'recommendedName': (data.get('recommendedName') or '').strip(),
            'recommendedUserId': data.get('recommendedUserId') or None,
            'recommenderUserId': payload['userId'],
            'recommenderName': (data.get('recommenderName') or '').strip(),
            'recommenderDetails': data.get('recommenderDetails') or {},
            'relationship': (data.get('relationship') or '').strip(),
            'topic': (data.get('topic') or '').strip(),
            'content': data['content'].strip(),
            'notes': (data.get('notes') or '').strip(),
            'visibility': {
                'everyone': bool(vis.get('everyone')),
                'audienceTypes': vis.get('audienceTypes') or [],
                'audienceUsers': vis.get('audienceUsers') or [],
            },
            'editors': data.get('editors') or [],
            'status': 'pending',
            'publishTiming': data.get('publishTiming') or 'immediate',
            'publishStart': data.get('publishStart') or None,
            'publishEnd': data.get('publishEnd') or None,
            'duration': data.get('duration') or 'forever',
            'reliabilityRating': None,
            'ratedBy': None,
            'createdBy': payload['userId'],
            'createdAt': datetime.now().isoformat(),
            'updatedAt': datetime.now().isoformat(),
        }
        recs = load_recommendations()
        recs.append(rec)
        save_recommendations(recs)
        return jsonify({'success': True, 'message': 'ההמלצה נשמרה ונשלחה לאישור', 'recommendation': rec}), 201
    except Exception as e:
        print(f'Add recommendation error: {e}')
        return jsonify({'error': 'שגיאה בהוספת המלצה'}), 500

@app.route('/api/recommendations', methods=['GET'])
def list_recommendations_route():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        qr = (request.args.get('recommendedName') or '').strip().lower()
        qm = (request.args.get('recommenderName') or '').strip().lower()
        qt = (request.args.get('topic') or '').strip().lower()
        out = []
        for r in load_recommendations():
            if not can_view_recommendation(r, payload):
                continue
            if qr and qr not in (r.get('recommendedName') or '').lower():
                continue
            if qm and qm not in (r.get('recommenderName') or '').lower():
                continue
            if qt and qt not in (r.get('topic') or '').lower():
                continue
            out.append(r)
        out.sort(key=lambda r: r.get('createdAt', ''), reverse=True)
        return jsonify({'recommendations': out})
    except Exception as e:
        print(f'List recommendations error: {e}')
        return jsonify({'error': 'שגיאה בשליפת המלצות'}), 500

@app.route('/api/recommendations/<rec_id>', methods=['GET'])
def get_recommendation_route(rec_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        rec = next((r for r in load_recommendations() if r['recommendationId'] == rec_id), None)
        if not rec:
            return jsonify({'error': 'המלצה לא נמצאה'}), 404
        if not can_view_recommendation(rec, payload):
            return jsonify({'error': 'אין לך הרשאה לצפות בהמלצה זו'}), 403
        return jsonify(rec)
    except Exception as e:
        print(f'Get recommendation error: {e}')
        return jsonify({'error': 'שגיאה בשליפת המלצה'}), 500

@app.route('/api/recommendations/<rec_id>/publish', methods=['POST'])
def publish_recommendation_route(rec_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not (has_permission(payload, 'publish_recommendation') or has_permission(payload, 'approve_recommendation')):
            return jsonify({'error': 'אין לך הרשאה לאשר/לפרסם המלצה'}), 403
        recs = load_recommendations()
        rec = next((r for r in recs if r['recommendationId'] == rec_id), None)
        if not rec:
            return jsonify({'error': 'המלצה לא נמצאה'}), 404
        rec['status'] = 'published'
        rec['publishedAt'] = datetime.now().isoformat()
        rec['updatedAt'] = datetime.now().isoformat()
        save_recommendations(recs)
        return jsonify({'success': True, 'message': 'ההמלצה פורסמה'})
    except Exception as e:
        print(f'Publish recommendation error: {e}')
        return jsonify({'error': 'שגיאה בפרסום המלצה'}), 500

@app.route('/api/recommendations/<rec_id>', methods=['DELETE'])
def delete_recommendation_route(rec_id):
    """mode = publication (unpublish) | archive | full (remove entirely)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        mode = request.args.get('mode', 'archive')
        recs = load_recommendations()
        rec = next((r for r in recs if r['recommendationId'] == rec_id), None)
        if not rec:
            return jsonify({'error': 'המלצה לא נמצאה'}), 404

        if mode == 'publication':
            if not (has_permission(payload, 'delete_recommendation') or can_edit_recommendation(rec, payload)):
                return jsonify({'error': 'אין הרשאה'}), 403
            rec['status'] = 'pending'
        elif mode == 'archive':
            if not (has_permission(payload, 'archive_recommendation') or can_edit_recommendation(rec, payload)):
                return jsonify({'error': 'אין הרשאה'}), 403
            rec['status'] = 'archived'
        else:
            if not has_permission(payload, 'delete_recommendation'):
                return jsonify({'error': 'אין הרשאה למחיקה מלאה'}), 403
            save_recommendations([r for r in recs if r['recommendationId'] != rec_id])
            return jsonify({'success': True, 'message': 'ההמלצה נמחקה לגמרי'})
        rec['updatedAt'] = datetime.now().isoformat()
        save_recommendations(recs)
        msg = 'ההמלצה הוסרה מפרסום' if mode == 'publication' else 'ההמלצה הועברה לארכיון'
        return jsonify({'success': True, 'message': msg})
    except Exception as e:
        print(f'Delete recommendation error: {e}')
        return jsonify({'error': 'שגיאה במחיקת המלצה'}), 500

@app.route('/api/recommendations/<rec_id>/viewers', methods=['PUT'])
def set_recommendation_viewers_route(rec_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        recs = load_recommendations()
        rec = next((r for r in recs if r['recommendationId'] == rec_id), None)
        if not rec:
            return jsonify({'error': 'המלצה לא נמצאה'}), 404
        if not (has_permission(payload, 'set_recommendation_viewers') or can_edit_recommendation(rec, payload)):
            return jsonify({'error': 'אין לך הרשאה לקבוע מורשי צפייה'}), 403
        data = request.get_json() or {}
        vis = data.get('visibility') or {}
        rec['visibility'] = {
            'everyone': bool(vis.get('everyone')),
            'audienceTypes': vis.get('audienceTypes') or [],
            'audienceUsers': vis.get('audienceUsers') or [],
        }
        if 'editors' in data:
            rec['editors'] = data['editors'] or []
        rec['updatedAt'] = datetime.now().isoformat()
        save_recommendations(recs)
        return jsonify({'success': True, 'message': 'מורשי הצפייה עודכנו', 'visibility': rec['visibility']})
    except Exception as e:
        print(f'Set viewers error: {e}')
        return jsonify({'error': 'שגיאה בעדכון מורשי צפייה'}), 500

@app.route('/api/recommendations/<rec_id>/reliability', methods=['PUT'])
def rate_recommendation_route(rec_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'rate_recommendation_reliability'):
            return jsonify({'error': 'אין לך הרשאה לדרג אמינות המלצה'}), 403
        recs = load_recommendations()
        rec = next((r for r in recs if r['recommendationId'] == rec_id), None)
        if not rec:
            return jsonify({'error': 'המלצה לא נמצאה'}), 404
        try:
            rating = int((request.get_json() or {}).get('rating'))
        except (TypeError, ValueError):
            return jsonify({'error': 'דירוג חייב להיות מספר'}), 400
        if rating < 0 or rating > 10:
            return jsonify({'error': 'דירוג חייב להיות בין 0 ל-10'}), 400
        rec['reliabilityRating'] = rating
        rec['ratedBy'] = payload['userId']
        rec['updatedAt'] = datetime.now().isoformat()
        save_recommendations(recs)
        return jsonify({'success': True, 'message': 'דירוג האמינות נשמר', 'rating': rating})
    except Exception as e:
        print(f'Rate recommendation error: {e}')
        return jsonify({'error': 'שגיאה בדירוג המלצה'}), 500

# ==================== QUESTIONS & CATEGORIES ====================

QUESTIONS_FILE = os.path.join(DATA_DIR, 'questions.json')
CATEGORIES_FILE = os.path.join(DATA_DIR, 'categories.json')

@app.route('/api/questionnaire/flow', methods=['GET'])
def get_questionnaire_flow_route():
    """The questionnaire order/branching/priority definition."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify(load_questionnaire_flow())
    except Exception as e:
        print(f'Get questionnaire flow error: {e}')
        return jsonify({'error': 'שגיאה בשליפת סדר השאלון'}), 500

@app.route('/api/questionnaire/flow', methods=['PUT'])
def set_questionnaire_flow_route():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'edit_questionnaire_flow'):
            return jsonify({'error': 'אין לך הרשאה לערוך את סדר השאלון'}), 403
        data = request.get_json() or {}
        flow = {'startQuestionId': data.get('startQuestionId'), 'nodes': data.get('nodes') or {}}
        save_questionnaire_flow(flow)
        return jsonify({'success': True, 'message': 'סדר השאלון נשמר', 'flow': flow})
    except Exception as e:
        print(f'Set questionnaire flow error: {e}')
        return jsonify({'error': 'שגיאה בשמירת סדר השאלון'}), 500

# load_questions / save_questions / load_categories / save_categories imported from db.py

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
            'importance': data.get('importance'),
            'approverType': data.get('approverType', 'main_admin'),
            'approved': False,
            'followUpTo': data.get('followUpTo', ''),
            'explanation': (data.get('explanation') or '').strip(),
            'purpose': (data.get('purpose') or '').strip(),
            'attachmentText': (data.get('attachmentText') or '').strip(),
            'attachmentUrl': (data.get('attachmentUrl') or '').strip(),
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
        for f in ('importance', 'approverType', 'followUpTo', 'explanation', 'purpose', 'attachmentText', 'attachmentUrl'):
            if f in data:
                question[f] = data[f]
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

# load_candidate_default_permissions / save_candidate_default_permissions imported from db.py

# load_candidates / save_candidates imported from db.py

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
        mirror_answers = data.get('mirrorAnswers', {})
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
                    'mirrorAnswers': mirror_answers,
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
                'mirrorAnswers': mirror_answers,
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

@app.route('/api/candidates/me/questionnaire-progress', methods=['POST'])
def save_questionnaire_progress():
    """Partial auto-save of questionnaire progress so the user can resume later."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        user_id = payload['userId']
        progress = {
            'answers': data.get('answers', {}),
            'importance': data.get('importance', {}),
            'mirrorAnswers': data.get('mirrorAnswers', {}),
            'dateDetails': data.get('dateDetails', {}),
            'currentQuestionId': data.get('currentQuestionId'),
            'history': data.get('history', []),
            'inProgress': True,
            'updatedAt': datetime.now().isoformat(),
        }
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('userId') == user_id), None)
        if not candidate:
            candidate = {'candidateId': str(uuid4()), 'userId': user_id, 'status': 'registration',
                         'questionnaire': progress, 'createdAt': datetime.now().isoformat(),
                         'updatedAt': datetime.now().isoformat()}
            candidates.append(candidate)
        else:
            existing = candidate.get('questionnaire') or {}
            existing.update(progress)            # keep an earlier completedAt if present
            candidate['questionnaire'] = existing
            candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True})
    except Exception as e:
        print(f'Save questionnaire progress error: {e}')
        return jsonify({'error': 'שגיאה בשמירת התקדמות'}), 500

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

# ==================== FIELD VISIBILITY (PUBLIC/PRIVATE/MEDICAL) ====================

# load_field_visibility_defaults / save_field_visibility_defaults imported from db.py
FIELD_VISIBILITY_FILE = os.path.join(DATA_DIR, 'field_visibility.json')  # kept for reference

def resolve_field_visibility(candidate):
    """Resolve effective field visibility for a candidate (default + override)."""
    defaults = load_field_visibility_defaults()
    overrides = candidate.get('fieldVisibility') or {}
    resolved = dict(defaults)
    resolved.update(overrides)
    return resolved

def filter_candidate_by_visibility(candidate, caller_permissions):
    """Filter candidate personalDetails based on caller's permissions and field visibility."""
    visibility = resolve_field_visibility(candidate)
    is_main_admin = caller_permissions is None  # None signals main_admin (bypasses all)
    can_view_private = is_main_admin or 'view_private_profile' in (caller_permissions or [])
    can_view_medical = is_main_admin or 'view_medical_data' in (caller_permissions or [])
    can_view_public = is_main_admin or 'view_public_profile' in (caller_permissions or [])

    if is_main_admin:
        return candidate

    import copy
    filtered = copy.deepcopy(candidate)
    pd = filtered.get('personalDetails', {})
    for field_key, level in visibility.items():
        if field_key.startswith('personalDetails.'):
            field_name = field_key.split('.', 1)[1]
            if field_name in pd:
                if level == 'public' and not can_view_public:
                    pd[field_name] = None
                elif level == 'private' and not can_view_private:
                    pd[field_name] = None
                elif level == 'medical' and not can_view_medical:
                    pd[field_name] = None
    filtered['personalDetails'] = pd
    return filtered

@app.route('/api/field-visibility/defaults', methods=['GET'])
def get_field_visibility_defaults():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        defaults = load_field_visibility_defaults()
        return jsonify({'defaults': defaults})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/field-visibility/defaults', methods=['PUT'])
def update_field_visibility_defaults():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_file_permissions'):
            return jsonify({'error': 'אין הרשאה'}), 403
        data = request.get_json() or {}
        defaults = data.get('defaults', {})
        save_field_visibility_defaults(defaults)
        return jsonify({'success': True, 'message': 'ברירת מחדל לנראות שדות עודכנה'})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/candidates/<candidate_id>/field-visibility', methods=['GET'])
def get_candidate_field_visibility(candidate_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        defaults = load_field_visibility_defaults()
        overrides = candidate.get('fieldVisibility')
        resolved = resolve_field_visibility(candidate)
        return jsonify({
            'defaults': defaults,
            'overrides': overrides,
            'resolved': resolved,
            'usesDefaults': overrides is None
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/candidates/<candidate_id>/field-visibility', methods=['PUT'])
def update_candidate_field_visibility(candidate_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_file_permissions'):
            return jsonify({'error': 'אין הרשאה'}), 403
        data = request.get_json() or {}
        visibility = data.get('fieldVisibility', None)
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        candidate['fieldVisibility'] = visibility
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        msg = 'נראות שדות אופסה לברירת המחדל' if visibility is None else 'נראות שדות עודכנה'
        return jsonify({'success': True, 'message': msg})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

# ==================== FILE UPLOADS ====================

UPLOADS_DIR = os.path.join(DATA_DIR, 'uploads')
UPLOADS_META_FILE = os.path.join(DATA_DIR, 'uploads_meta.json')
ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'rtf'}
MAX_FILE_SIZE = 16 * 1024 * 1024  # 16MB

os.makedirs(UPLOADS_DIR, exist_ok=True)

# load_uploads_meta / save_uploads_meta imported from db.py

def allowed_file(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS

def can_view_file(file_meta, payload):
    if payload.get('userType') == 'main_admin':
        return True
    vis = file_meta.get('visibility', {})
    level = vis.get('level', 'private')
    user_perms = payload.get('permissions', [])
    user_type = payload.get('userType', '')
    user_id = payload.get('userId', '')

    if vis.get('allowedUserIds') and user_id in vis['allowedUserIds']:
        return True
    if vis.get('allowedUserTypes') and user_type in vis['allowedUserTypes']:
        return True

    if level == 'public' and 'view_public_profile' in user_perms:
        return True
    if level == 'private' and 'view_private_profile' in user_perms:
        return True
    if level == 'medical' and 'view_medical_data' in user_perms:
        return True
    return False

@app.route('/api/candidates/<candidate_id>/files', methods=['POST'])
def upload_candidate_file(candidate_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'upload_files'):
            return jsonify({'error': 'אין הרשאה להעלאת קבצים'}), 403

        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404

        if 'file' not in request.files:
            return jsonify({'error': 'לא נבחר קובץ'}), 400
        file = request.files['file']
        if file.filename == '':
            return jsonify({'error': 'לא נבחר קובץ'}), 400
        if not allowed_file(file.filename):
            return jsonify({'error': 'סוג קובץ לא מורשה'}), 400

        file.seek(0, 2)
        size = file.tell()
        file.seek(0)
        if size > MAX_FILE_SIZE:
            return jsonify({'error': 'הקובץ גדול מדי (מקסימום 16MB)'}), 400

        file_id = str(uuid4())
        ext = file.filename.rsplit('.', 1)[1].lower()
        stored_name = f'{file_id}.{ext}'
        candidate_dir = os.path.join(UPLOADS_DIR, candidate_id)
        os.makedirs(candidate_dir, exist_ok=True)
        file.save(os.path.join(candidate_dir, stored_name))

        file_type = request.form.get('type', 'document')
        visibility_level = request.form.get('visibilityLevel', 'private')
        allowed_types_str = request.form.get('allowedUserTypes', '')
        allowed_ids_str = request.form.get('allowedUserIds', '')

        meta = {
            'fileId': file_id,
            'candidateId': candidate_id,
            'filename': secure_filename(file.filename) or file.filename,
            'originalName': file.filename,
            'storedAs': f'{candidate_id}/{stored_name}',
            'type': file_type,
            'mimeType': file.content_type or 'application/octet-stream',
            'size': size,
            'visibility': {
                'level': visibility_level,
                'allowedUserTypes': [t.strip() for t in allowed_types_str.split(',') if t.strip()] if allowed_types_str else [],
                'allowedUserIds': [i.strip() for i in allowed_ids_str.split(',') if i.strip()] if allowed_ids_str else []
            },
            'uploadedBy': payload.get('userId', ''),
            'uploadedAt': datetime.now().isoformat()
        }

        all_meta = load_uploads_meta()
        all_meta.append(meta)
        save_uploads_meta(all_meta)

        print(f'✅ File uploaded: {file.filename} → {stored_name} for candidate {candidate_id}')
        return jsonify({'success': True, 'file': meta}), 201
    except Exception as e:
        print(f'Upload error: {e}')
        return jsonify({'error': 'שגיאה בהעלאת קובץ'}), 500

@app.route('/api/candidates/<candidate_id>/files', methods=['GET'])
def list_candidate_files(candidate_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        all_meta = load_uploads_meta()
        candidate_files = [f for f in all_meta if f.get('candidateId') == candidate_id]
        visible = [f for f in candidate_files if can_view_file(f, payload)]
        return jsonify(visible)
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/files/<file_id>', methods=['GET'])
def serve_file(file_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401

        all_meta = load_uploads_meta()
        file_meta = next((f for f in all_meta if f.get('fileId') == file_id), None)
        if not file_meta:
            return jsonify({'error': 'קובץ לא נמצא'}), 404

        if not can_view_file(file_meta, payload):
            return jsonify({'error': 'אין הרשאה לצפות בקובץ זה'}), 403

        stored_path = file_meta['storedAs']
        directory = os.path.join(UPLOADS_DIR, os.path.dirname(stored_path))
        filename = os.path.basename(stored_path)
        return send_from_directory(directory, filename, as_attachment=False)
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/files/<file_id>', methods=['DELETE'])
def delete_file(file_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_file_permissions'):
            return jsonify({'error': 'אין הרשאה'}), 403

        all_meta = load_uploads_meta()
        file_meta = next((f for f in all_meta if f.get('fileId') == file_id), None)
        if not file_meta:
            return jsonify({'error': 'קובץ לא נמצא'}), 404

        file_path = os.path.join(UPLOADS_DIR, file_meta['storedAs'])
        if os.path.exists(file_path):
            os.remove(file_path)

        all_meta = [f for f in all_meta if f.get('fileId') != file_id]
        save_uploads_meta(all_meta)

        print(f'✅ File deleted: {file_id}')
        return jsonify({'success': True, 'message': 'קובץ נמחק'})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/files/<file_id>/visibility', methods=['PUT'])
def update_file_visibility(file_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_file_permissions'):
            return jsonify({'error': 'אין הרשאה'}), 403

        data = request.get_json() or {}
        all_meta = load_uploads_meta()
        file_meta = next((f for f in all_meta if f.get('fileId') == file_id), None)
        if not file_meta:
            return jsonify({'error': 'קובץ לא נמצא'}), 404

        vis = file_meta.get('visibility', {})
        if 'level' in data:
            vis['level'] = data['level']
        if 'allowedUserTypes' in data:
            vis['allowedUserTypes'] = data['allowedUserTypes']
        if 'allowedUserIds' in data:
            vis['allowedUserIds'] = data['allowedUserIds']
        file_meta['visibility'] = vis

        save_uploads_meta(all_meta)
        return jsonify({'success': True, 'message': 'נראות קובץ עודכנה', 'file': file_meta})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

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

# load_matches / save_matches imported from db.py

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

    q1 = candidate1.get('questionnaire') or {}
    q2 = candidate2.get('questionnaire') or {}
    answers1, importance1, mirror1 = q1.get('answers', {}), q1.get('importance', {}), q1.get('mirrorAnswers', {})
    answers2, importance2, mirror2 = q2.get('answers', {}), q2.get('importance', {}), q2.get('mirrorAnswers', {})

    if not answers1 or not answers2:
        return 0

    def _imp(d, qid):
        try:
            return int(d.get(qid, 3))
        except (TypeError, ValueError):
            return 3

    # Does "me" accept the other side's answer? Honour the mirror preference if given.
    def _accepts(other_answer, my_answer, my_mirror):
        if not my_mirror:
            return other_answer == my_answer          # no stated preference -> exact match only
        if 'לא משנה לי' in my_mirror:
            return True                                # explicitly "doesn't matter to me"
        return other_answer in my_mirror

    total_score = 0
    total_weight = 0
    for question_id in answers1:
        if question_id not in answers2:
            continue
        a1, a2 = answers1[question_id], answers2[question_id]
        if a1 == 'SKIPPED' or a2 == 'SKIPPED':
            continue
        weight = (_imp(importance1, question_id) + _imp(importance2, question_id)) / 2
        if weight <= 0:                                # importance 0 = "no importance" -> ignore
            continue
        # Mutual acceptance: each side's answer is acceptable to the other.
        if _accepts(a2, a1, mirror1.get(question_id) or []) and _accepts(a1, a2, mirror2.get(question_id) or []):
            total_score += weight * 20
        total_weight += weight * 20

    if total_weight == 0:
        return 0
    return round((total_score / total_weight) * 100, 1)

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

# ==================== MATCH REQUESTS (part 5) ====================

MATCH_PERM_BY_TYPE = {
    'individual': 'request_private_match',
    'group':      'request_group_match',
    'community':  'request_community_match',
    'general':    'request_general_match',
}

def _user_name_map():
    """userId -> display name (from the linked user's profile)."""
    m = {}
    for u in load_users():
        p = u.get('profile') or {}
        nm = ' '.join(str(p.get(k, '')) for k in ('titleBefore', 'firstName', 'lastName', 'titleAfter')).strip()
        nm = ' '.join(nm.split())
        m[u['userId']] = nm or u.get('username', '')
    return m

def _cand_name(c, names=None):
    if names:
        nm = names.get(c.get('userId'))
        if nm:
            return nm
    p = c.get('profile') or {}
    name = (str(p.get('firstName', '')) + ' ' + str(p.get('lastName', ''))).strip()
    return name or c.get('candidateId', '')

def _pair_result(a, b, score, forbidden, names=None):
    return {
        'candidate1Id': a['candidateId'], 'candidate1Name': _cand_name(a, names),
        'candidate2Id': b['candidateId'], 'candidate2Name': _cand_name(b, names),
        'matchPercentage': score, 'forbiddenMarriage': forbidden,
    }

@app.route('/api/match-requests', methods=['POST'])
def create_match_request():
    """Run a match request of a given type (each type needs its own permission) and log it."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        mtype = data.get('type')
        if mtype not in MATCH_PERM_BY_TYPE:
            return jsonify({'error': 'סוג בקשה לא חוקי'}), 400
        if not has_permission(payload, MATCH_PERM_BY_TYPE[mtype]):
            return jsonify({'error': 'אין לך הרשאה לסוג בקשת התאמה זה'}), 403

        params = data.get('params') or {}
        include_forbidden = request.args.get('includeForbidden') == 'true' and payload.get('userType') == 'main_admin'
        candidates = load_candidates()
        names = _user_name_map()
        results, blocked, label = [], 0, ''

        if mtype == 'individual':
            cid = params.get('candidateId')
            target = next((c for c in candidates if c['candidateId'] == cid), None)
            if not target:
                return jsonify({'error': 'מועמד לא נמצא'}), 404
            if not (target.get('questionnaire') or {}).get('answers'):
                return jsonify({'error': 'המועמד לא השלים שאלון'}), 400
            label = _cand_name(target, names)
            for c in candidates:
                if c['candidateId'] == cid or not (c.get('questionnaire') or {}).get('answers'):
                    continue
                forbidden = are_forbidden_match(target, c)
                if forbidden and not include_forbidden:
                    blocked += 1
                    continue
                score = calculate_match_score(target, c)
                if score > 0:
                    results.append(_pair_result(target, c, score, forbidden, names))
        else:
            if mtype == 'group':
                field = params.get('field') or 'city'
                value = (params.get('value') or '').strip().lower()
                if not value:
                    return jsonify({'error': 'יש להזין ערך לסינון הקבוצה'}), 400
                subset = [c for c in candidates if value in str((c.get('profile') or {}).get(field, '')).lower()]
                label = f'{field} = {params.get("value")}'
            elif mtype == 'community':
                comm_id = params.get('communityId')
                comm_str = (params.get('community') or '').strip().lower()
                if comm_id:
                    user_comm = {u['userId']: u.get('communityId') for u in load_users()}
                    subset = [c for c in candidates if user_comm.get(c.get('userId')) == comm_id]
                    label = next((cm['name'] for cm in load_communities() if cm['id'] == comm_id), comm_id)
                elif comm_str:
                    subset = [c for c in candidates if comm_str in str((c.get('profile') or {}).get('community', '')).lower()]
                    label = params.get('community')
                else:
                    return jsonify({'error': 'יש לבחור קהילה'}), 400
            else:  # general — all subscribers
                subset = candidates
                label = 'כל המנויים'
            completed = [c for c in subset if (c.get('questionnaire') or {}).get('answers')]
            for i in range(len(completed)):
                for j in range(i + 1, len(completed)):
                    forbidden = are_forbidden_match(completed[i], completed[j])
                    if forbidden and not include_forbidden:
                        blocked += 1
                        continue
                    score = calculate_match_score(completed[i], completed[j])
                    if score > 0:
                        results.append(_pair_result(completed[i], completed[j], score, forbidden, names))

        results.sort(key=lambda x: x['matchPercentage'], reverse=True)
        results = results[:50]

        log = load_match_requests()
        entry = {
            'requestId': 'mr_' + uuid4().hex[:10],
            'type': mtype, 'params': params, 'label': label,
            'requestedBy': payload['userId'], 'requestedByName': payload.get('username', ''),
            'resultCount': len(results), 'blocked': blocked,
            'createdAt': datetime.now().isoformat(), 'status': 'active',
        }
        log.append(entry)
        save_match_requests(log)

        return jsonify({'success': True, 'type': mtype, 'label': label, 'results': results,
                        'resultCount': len(results), 'blocked': blocked, 'requestId': entry['requestId']})
    except Exception as e:
        print(f'Create match request error: {e}')
        return jsonify({'error': 'שגיאה בבקשת התאמה'}), 500

@app.route('/api/match-requests', methods=['GET'])
def list_match_requests():
    """History of match requests (own, or all with view_match_history)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        see_all = has_permission(payload, 'view_match_history')
        show_archived = request.args.get('archived') == 'true'
        out = []
        for r in load_match_requests():
            if not see_all and r.get('requestedBy') != payload['userId']:
                continue
            if (r.get('status') == 'archived') != show_archived:
                continue
            out.append(r)
        out.sort(key=lambda r: r.get('createdAt', ''), reverse=True)
        return jsonify({'requests': out})
    except Exception as e:
        print(f'List match requests error: {e}')
        return jsonify({'error': 'שגיאה בשליפת היסטוריית התאמות'}), 500

@app.route('/api/match-requests/<req_id>/archive', methods=['PUT'])
def archive_match_request(req_id):
    """Toggle a request between active and archived."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        log = load_match_requests()
        entry = next((r for r in log if r['requestId'] == req_id), None)
        if not entry:
            return jsonify({'error': 'בקשה לא נמצאה'}), 404
        if not (has_permission(payload, 'manage_match_archive') or entry.get('requestedBy') == payload['userId']):
            return jsonify({'error': 'אין הרשאה'}), 403
        entry['status'] = 'active' if entry.get('status') == 'archived' else 'archived'
        save_match_requests(log)
        return jsonify({'success': True, 'status': entry['status']})
    except Exception as e:
        print(f'Archive match request error: {e}')
        return jsonify({'error': 'שגיאה בארכוב בקשה'}), 500

# ==================== MATCHMAKER / CANDIDATE DESKS (parts 6-7) ====================

def _enrich_assignment(a, names, cand_to_user):
    out = dict(a)
    out['matchmakerName'] = names.get(a.get('matchmakerId'), a.get('matchmakerId'))
    cuid = cand_to_user.get(a.get('candidateId'))
    out['candidateName'] = names.get(cuid, a.get('candidateId')) if cuid else a.get('candidateId')
    return out

def _can_manage_assignments(payload):
    return (has_permission(payload, 'approve_candidate_assignment')
            or has_permission(payload, 'approve_unassign_candidate')
            or has_permission(payload, 'manage_assigned_candidates'))

@app.route('/api/assignments', methods=['POST'])
def request_assignment():
    """A matchmaker requests the assignment of a candidate (goes to an admin to approve)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'request_candidate_assignment'):
            return jsonify({'error': 'אין לך הרשאה לבקש שיוך מועמד'}), 403
        data = request.get_json() or {}
        candidate_id = data.get('candidateId')
        if not candidate_id:
            return jsonify({'error': 'חובה לבחור מועמד'}), 400
        matchmaker_id = payload['userId']
        assignments = load_assignments()
        if any(a for a in assignments if a['candidateId'] == candidate_id and a['matchmakerId'] == matchmaker_id
               and a['status'] in ('requested', 'approved', 'unassign_requested')):
            return jsonify({'error': 'כבר קיימת בקשת שיוך פעילה למועמד זה'}), 409
        entry = {
            'assignmentId': 'asg_' + uuid4().hex[:10],
            'candidateId': candidate_id, 'matchmakerId': matchmaker_id,
            'status': 'requested', 'requestedBy': payload['userId'], 'approvedBy': None,
            'interactions': [], 'ratings': {},
            'createdAt': datetime.now().isoformat(), 'updatedAt': datetime.now().isoformat(),
        }
        assignments.append(entry)
        save_assignments(assignments)
        return jsonify({'success': True, 'message': 'בקשת השיוך נשלחה לאישור', 'assignment': entry}), 201
    except Exception as e:
        print(f'Request assignment error: {e}')
        return jsonify({'error': 'שגיאה בבקשת שיוך'}), 500

@app.route('/api/assignments', methods=['GET'])
def list_assignments():
    """scope=mine (the caller's), pending (awaiting approval), all."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        scope = request.args.get('scope', 'mine')
        assignments = load_assignments()
        names = _user_name_map()
        cand_to_user = {c['candidateId']: c.get('userId') for c in load_candidates()}
        if scope in ('pending', 'all') and not _can_manage_assignments(payload):
            return jsonify({'error': 'אין הרשאה'}), 403
        out = []
        for a in assignments:
            if scope == 'mine' and a['matchmakerId'] != payload['userId']:
                continue
            if scope == 'pending' and a['status'] not in ('requested', 'unassign_requested'):
                continue
            out.append(_enrich_assignment(a, names, cand_to_user))
        out.sort(key=lambda a: a.get('createdAt', ''), reverse=True)
        return jsonify({'assignments': out})
    except Exception as e:
        print(f'List assignments error: {e}')
        return jsonify({'error': 'שגיאה בשליפת שיוכים'}), 500

def _find_assignment(assignments, aid):
    return next((a for a in assignments if a['assignmentId'] == aid), None)

@app.route('/api/assignments/<aid>/approve', methods=['PUT'])
def approve_assignment(aid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'approve_candidate_assignment'):
            return jsonify({'error': 'אין לך הרשאה לאשר שיוך'}), 403
        assignments = load_assignments()
        a = _find_assignment(assignments, aid)
        if not a:
            return jsonify({'error': 'שיוך לא נמצא'}), 404
        a['status'] = 'approved'; a['approvedBy'] = payload['userId']; a['updatedAt'] = datetime.now().isoformat()
        save_assignments(assignments)
        return jsonify({'success': True, 'message': 'השיוך אושר'})
    except Exception as e:
        print(f'Approve assignment error: {e}')
        return jsonify({'error': 'שגיאה באישור שיוך'}), 500

@app.route('/api/assignments/<aid>/reject', methods=['PUT'])
def reject_assignment(aid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'approve_candidate_assignment'):
            return jsonify({'error': 'אין הרשאה'}), 403
        assignments = load_assignments()
        a = _find_assignment(assignments, aid)
        if not a:
            return jsonify({'error': 'שיוך לא נמצא'}), 404
        a['status'] = 'rejected'; a['updatedAt'] = datetime.now().isoformat()
        save_assignments(assignments)
        return jsonify({'success': True, 'message': 'השיוך נדחה'})
    except Exception as e:
        print(f'Reject assignment error: {e}')
        return jsonify({'error': 'שגיאה בדחיית שיוך'}), 500

@app.route('/api/assignments/<aid>/unassign-request', methods=['POST'])
def request_unassign(aid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'request_unassign_candidate'):
            return jsonify({'error': 'אין לך הרשאה לבקש ביטול שיוך'}), 403
        assignments = load_assignments()
        a = _find_assignment(assignments, aid)
        if not a:
            return jsonify({'error': 'שיוך לא נמצא'}), 404
        a['status'] = 'unassign_requested'; a['updatedAt'] = datetime.now().isoformat()
        save_assignments(assignments)
        return jsonify({'success': True, 'message': 'בקשת ביטול השיוך נשלחה לאישור'})
    except Exception as e:
        print(f'Request unassign error: {e}')
        return jsonify({'error': 'שגיאה בבקשת ביטול שיוך'}), 500

@app.route('/api/assignments/<aid>/unassign-approve', methods=['PUT'])
def approve_unassign(aid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'approve_unassign_candidate'):
            return jsonify({'error': 'אין לך הרשאה לאשר ביטול שיוך'}), 403
        assignments = load_assignments()
        a = _find_assignment(assignments, aid)
        if not a:
            return jsonify({'error': 'שיוך לא נמצא'}), 404
        save_assignments([x for x in assignments if x['assignmentId'] != aid])
        return jsonify({'success': True, 'message': 'השיוך בוטל'})
    except Exception as e:
        print(f'Approve unassign error: {e}')
        return jsonify({'error': 'שגיאה בביטול שיוך'}), 500

@app.route('/api/assignments/<aid>/interactions', methods=['POST'])
def add_interaction(aid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'log_candidate_interaction'):
            return jsonify({'error': 'אין לך הרשאה לתעד אינטראקציה'}), 403
        text = ((request.get_json() or {}).get('text') or '').strip()
        if not text:
            return jsonify({'error': 'חובה למלא תוכן'}), 400
        assignments = load_assignments()
        a = _find_assignment(assignments, aid)
        if not a:
            return jsonify({'error': 'שיוך לא נמצא'}), 404
        a.setdefault('interactions', []).append({
            'at': datetime.now().isoformat(), 'by': payload['userId'],
            'byName': payload.get('username', ''), 'text': text})
        a['updatedAt'] = datetime.now().isoformat()
        save_assignments(assignments)
        return jsonify({'success': True, 'interactions': a['interactions']})
    except Exception as e:
        print(f'Add interaction error: {e}')
        return jsonify({'error': 'שגיאה בתיעוד אינטראקציה'}), 500

@app.route('/api/assignments/<aid>/ratings', methods=['PUT'])
def rate_candidate(aid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'rate_assigned_candidates'):
            return jsonify({'error': 'אין לך הרשאה לדרג מועמדים'}), 403
        ratings = (request.get_json() or {}).get('ratings') or {}
        assignments = load_assignments()
        a = _find_assignment(assignments, aid)
        if not a:
            return jsonify({'error': 'שיוך לא נמצא'}), 404
        clean = {}
        for k, v in ratings.items():
            try:
                iv = int(v)
            except (TypeError, ValueError):
                continue
            clean[k] = max(0, min(10, iv))
        a['ratings'] = clean; a['updatedAt'] = datetime.now().isoformat()
        save_assignments(assignments)
        return jsonify({'success': True, 'ratings': clean})
    except Exception as e:
        print(f'Rate candidate error: {e}')
        return jsonify({'error': 'שגיאה בדירוג מועמד'}), 500

@app.route('/api/rating-categories', methods=['GET'])
def get_rating_categories():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify({'categories': load_rating_categories()})
    except Exception as e:
        print(f'Get rating categories error: {e}')
        return jsonify({'error': 'שגיאה'}), 500

@app.route('/api/rating-categories', methods=['PUT'])
def set_rating_categories():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not (has_permission(payload, 'manage_assigned_candidates') or payload.get('userType') == 'main_admin'):
            return jsonify({'error': 'אין הרשאה'}), 403
        cats = (request.get_json() or {}).get('categories', [])
        if not isinstance(cats, list):
            return jsonify({'error': 'פורמט שגוי'}), 400
        save_rating_categories([str(c).strip() for c in cats if str(c).strip()])
        return jsonify({'success': True, 'categories': load_rating_categories()})
    except Exception as e:
        print(f'Set rating categories error: {e}')
        return jsonify({'error': 'שגיאה'}), 500

# ---- Messages / suggestions to management (suggest_to_admin, contact_management) ----

@app.route('/api/admin-messages', methods=['POST'])
def send_admin_message():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not (has_permission(payload, 'suggest_to_admin') or has_permission(payload, 'contact_management')):
            return jsonify({'error': 'אין לך הרשאה לשלוח פנייה'}), 403
        data = request.get_json() or {}
        if not (data.get('body') or '').strip():
            return jsonify({'error': 'חובה למלא תוכן'}), 400
        msgs = load_admin_messages()
        entry = {
            'messageId': 'msg_' + uuid4().hex[:10],
            'fromUserId': payload['userId'], 'fromName': payload.get('username', ''),
            'kind': data.get('kind', 'contact'), 'subject': (data.get('subject') or '').strip(),
            'body': data['body'].strip(), 'status': 'open', 'createdAt': datetime.now().isoformat(),
        }
        msgs.append(entry)
        save_admin_messages(msgs)
        return jsonify({'success': True, 'message': 'הפנייה נשלחה להנהלה', 'item': entry}), 201
    except Exception as e:
        print(f'Send admin message error: {e}')
        return jsonify({'error': 'שגיאה בשליחת פנייה'}), 500

@app.route('/api/admin-messages', methods=['GET'])
def list_admin_messages():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        is_admin = payload.get('userType') in ('main_admin', 'admin')
        out = [m for m in load_admin_messages() if is_admin or m.get('fromUserId') == payload['userId']]
        out.sort(key=lambda m: m.get('createdAt', ''), reverse=True)
        return jsonify({'messages': out, 'isAdmin': is_admin})
    except Exception as e:
        print(f'List admin messages error: {e}')
        return jsonify({'error': 'שגיאה בשליפת פניות'}), 500

@app.route('/api/admin-messages/<mid>/handled', methods=['PUT'])
def handle_admin_message(mid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if payload.get('userType') not in ('main_admin', 'admin'):
            return jsonify({'error': 'אין הרשאה'}), 403
        msgs = load_admin_messages()
        m = next((x for x in msgs if x['messageId'] == mid), None)
        if not m:
            return jsonify({'error': 'פנייה לא נמצאה'}), 404
        m['status'] = 'handled' if m.get('status') == 'open' else 'open'
        save_admin_messages(msgs)
        return jsonify({'success': True, 'status': m['status']})
    except Exception as e:
        print(f'Handle admin message error: {e}')
        return jsonify({'error': 'שגיאה'}), 500

# ==================== SECURITY (part 9) ====================

@app.route('/api/audit', methods=['GET'])
def get_audit_log_route():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'view_audit_log'):
            return jsonify({'error': 'אין לך הרשאה לצפות בלוג'}), 403
        try:
            limit = int(request.args.get('limit', 200))
        except ValueError:
            limit = 200
        log = load_audit_log()
        return jsonify({'entries': list(reversed(log[-limit:])), 'total': len(log)})
    except Exception as e:
        print(f'Get audit log error: {e}')
        return jsonify({'error': 'שגיאה בשליפת לוג'}), 500

@app.route('/api/security-settings', methods=['GET'])
def get_security_settings_route():
    """Read by every client on load to apply UI hardening — open to any authed user."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify(load_security_settings())
    except Exception as e:
        print(f'Get security settings error: {e}')
        return jsonify({'error': 'שגיאה'}), 500

@app.route('/api/security-settings', methods=['PUT'])
def set_security_settings_route():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_security_settings'):
            return jsonify({'error': 'אין לך הרשאה לנהל הגדרות אבטחה'}), 403
        data = request.get_json() or {}
        save_security_settings({
            'watermark': bool(data.get('watermark')),
            'disableCopy': bool(data.get('disableCopy')),
            'disableRightClick': bool(data.get('disableRightClick')),
        })
        return jsonify({'success': True, 'settings': load_security_settings()})
    except Exception as e:
        print(f'Set security settings error: {e}')
        return jsonify({'error': 'שגיאה'}), 500

# ==================== COMMUNITIES (+ rabbinical) ====================

@app.route('/api/communities', methods=['POST'])
def create_community_route():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'create_community'):
            return jsonify({'error': 'אין לך הרשאה להקים קהילה'}), 403
        data = request.get_json() or {}
        name = (data.get('name') or '').strip()
        if not name:
            return jsonify({'error': 'חובה למלא שם קהילה'}), 400
        s = data.get('settings') or {}
        comm = {
            'id': 'com_' + uuid4().hex[:8],
            'name': name, 'description': (data.get('description') or '').strip(),
            'kind': data.get('kind') if data.get('kind') in ('community', 'rabbinical') else 'community',
            'settings': {
                'enabledParts': s.get('enabledParts') if isinstance(s.get('enabledParts'), list) else [],
                'matchingRule': s.get('matchingRule') if s.get('matchingRule') in ('community_first', 'community_only', 'global') else 'community_first',
            },
            'createdBy': payload['userId'], 'createdAt': datetime.now().isoformat(),
        }
        comms = load_communities()
        comms.append(comm)
        save_communities(comms)
        return jsonify({'success': True, 'message': 'הקהילה הוקמה', 'community': comm}), 201
    except Exception as e:
        print(f'Create community error: {e}')
        return jsonify({'error': 'שגיאה בהקמת קהילה'}), 500

@app.route('/api/communities', methods=['GET'])
def list_communities_route():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify({'communities': load_communities()})
    except Exception as e:
        print(f'List communities error: {e}')
        return jsonify({'error': 'שגיאה בשליפת קהילות'}), 500

@app.route('/api/communities/<cid>', methods=['PUT'])
def update_community_route(cid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_community'):
            return jsonify({'error': 'אין לך הרשאה לנהל קהילה'}), 403
        comms = load_communities()
        c = next((x for x in comms if x['id'] == cid), None)
        if not c:
            return jsonify({'error': 'קהילה לא נמצאה'}), 404
        data = request.get_json() or {}
        if data.get('name', '').strip():
            c['name'] = data['name'].strip()
        if 'description' in data:
            c['description'] = (data['description'] or '').strip()
        if isinstance(data.get('settings'), dict):
            s = data['settings']
            c['settings'] = {
                'enabledParts': s.get('enabledParts') if isinstance(s.get('enabledParts'), list) else c['settings'].get('enabledParts', []),
                'matchingRule': s.get('matchingRule') if s.get('matchingRule') in ('community_first', 'community_only', 'global') else c['settings'].get('matchingRule', 'community_first'),
            }
        save_communities(comms)
        return jsonify({'success': True, 'message': 'הקהילה עודכנה', 'community': c})
    except Exception as e:
        print(f'Update community error: {e}')
        return jsonify({'error': 'שגיאה בעדכון קהילה'}), 500

@app.route('/api/communities/<cid>', methods=['DELETE'])
def delete_community_route(cid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_community'):
            return jsonify({'error': 'אין הרשאה'}), 403
        comms = load_communities()
        if not any(x['id'] == cid for x in comms):
            return jsonify({'error': 'קהילה לא נמצאה'}), 404
        save_communities([x for x in comms if x['id'] != cid])
        users = load_users()
        changed = False
        for u in users:
            if u.get('communityId') == cid:
                u['communityId'] = None
                changed = True
        if changed:
            save_users(users)
        return jsonify({'success': True, 'message': 'הקהילה נמחקה'})
    except Exception as e:
        print(f'Delete community error: {e}')
        return jsonify({'error': 'שגיאה במחיקת קהילה'}), 500

@app.route('/api/users/<user_id>/community', methods=['PUT'])
def set_user_community(user_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'manage_community'):
            return jsonify({'error': 'אין הרשאה'}), 403
        cid = (request.get_json() or {}).get('communityId') or None
        users = load_users()
        u = next((x for x in users if x['userId'] == user_id), None)
        if not u:
            return jsonify({'error': 'משתמש לא נמצא'}), 404
        u['communityId'] = cid
        save_users(users)
        return jsonify({'success': True, 'communityId': cid})
    except Exception as e:
        print(f'Set user community error: {e}')
        return jsonify({'error': 'שגיאה בשיוך לקהילה'}), 500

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
    migrate_json_to_db()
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
    port = int(os.environ.get('PORT', 5000))
    debug = os.environ.get('FLASK_ENV') != 'production'
    app.run(debug=debug, host='0.0.0.0', port=port)
