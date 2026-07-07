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
# Single source of truth for the data directory lives in db.py: an absolute
# path next to the code (or the DATA_DIR env var, e.g. /data on Railway), so
# the SQLite DB *and* uploaded files always share one directory regardless of
# the CWD the server was started from.
from db import DATA_DIR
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
    load_profile_access, save_profile_access,
    load_offers, save_offers,
    load_offer_settings, save_offer_settings,
    load_rating_categories, save_rating_categories,
    load_questionnaire_flow, save_questionnaire_flow,
    load_audit_log, save_audit_log,
    load_security_settings, save_security_settings,
    load_communities, save_communities,
    load_questionnaire_alerts, save_questionnaire_alerts,
    load_ui_overrides, save_ui_overrides,
    load_profile_fields, save_profile_fields, DEFAULT_PROFILE_FIELDS, sync_profile_field_defaults,
    load_permissions, save_permissions, ensure_permissions_seed, sync_permission_defaults,
    load_visibility_groups, save_visibility_groups, ensure_visibility_groups_seed,
    migrate_json_to_db
)

# Run migration on every startup (safe to call repeatedly — skips already-imported keys)
migrate_json_to_db()
ensure_permissions_seed()        # seed the permission catalog on first run (then user-editable)
sync_permission_defaults()       # introduce newly-added default permissions exactly once
ensure_visibility_groups_seed()  # seed default visibility groups on first run (then user-editable)
sync_profile_field_defaults()    # add newly-introduced default profile fields (e.g. zipCode) once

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

# Create the default admin on first run. Must run at import time (not only under
# __main__) so it also executes under gunicorn on Railway, where the __main__
# block never runs. Guarded by `if not users`, so it's a no-op once users exist.
initialize_default_users()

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
            'view_public_profile', 'view_private_profile', 'upload_files',
            'view_questionnaire_alerts'
        ],
        'matchmaker': [
            'add_candidate', 'change_candidate_status', 'add_note', 'add_recommendation',
            'request_private_match', 'request_group_match', 'view_candidate_answers', 'send_offers',
            'view_public_profile',
            # a matchmaker has a desk and may request to be assigned / request transfers
            'access_matchmaker_desk', 'request_candidate_assignment', 'request_unassign_candidate',
            'manage_assigned_candidates', 'rate_assigned_candidates'
        ],
        'candidate': [
            'edit_user_info', 'view_candidate_answers', 'access_candidate_desk',
            'fill_questionnaire', 'contact_management',
            # part 5/6 — a candidate manages recommendations and their own relatives
            'search_recommendations', 'add_recommendation', 'approve_recommendation',
            'delete_recommendation'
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
            'manage_community_changes', 'view_questionnaire_alerts', 'access_settings'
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
            'view_other_matchmaker_ratings', 'suggest_to_admin', 'contact_management', 'access_settings',
            # a senior matchmaker approves candidate assignments / transfers
            'request_candidate_assignment', 'approve_candidate_assignment', 'approve_unassign_candidate'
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

# Companion ("sub") accounts ride on a candidate's slot with a fixed, reduced role:
# manage that candidate's offers, view their recommendations, and fill the financial
# questionnaire — never the matchmaking questionnaire or profile details.
COMPANION_PERMISSIONS = ['view_offers', 'respond_to_offers', 'search_recommendations',
                         'fill_financial_questionnaire']

def _companion_login_response(username, password):
    """If username belongs to a candidate companion, validate and return
    (kind, response): kind in {'ok','bad','inactive'}; or None if not a companion."""
    candidates = load_candidates()
    uname = username.lower()
    for cand in candidates:
        for comp in (cand.get('companions') or []):
            if (comp.get('username') or '').lower() == uname:
                if comp.get('status') == 'inactive':
                    return ('inactive', None)
                if (comp.get('approvalStatus') or 'pending') != 'approved':
                    return ('pending', None)   # the candidate must approve first
                if not check_password_hash(comp.get('passwordHash', ''), password):
                    return ('bad', None)
                comp['lastLogin'] = datetime.now().isoformat()
                save_candidates(candidates)
                tok = jwt.encode({
                    'userId': comp['companionId'], 'username': comp['username'],
                    'userType': 'companion', 'candidateId': cand['candidateId'], 'isCompanion': True,
                    'permissions': list(COMPANION_PERMISSIONS),
                    'exp': datetime.utcnow() + timedelta(hours=24),
                }, JWT_SECRET, algorithm=JWT_ALGORITHM)
                return ('ok', {'success': True, 'token': tok, 'user': {
                    'userId': comp['companionId'], 'username': comp['username'], 'userType': 'companion',
                    'candidateId': cand['candidateId'],
                    'profile': {'firstName': comp.get('firstName', ''), 'relation': comp.get('relation', '')},
                    'permissions': list(COMPANION_PERMISSIONS), 'language': comp.get('language', 'he'),
                    'mustChangePassword': comp.get('mustChangePassword', False), 'wizardCompleted': True,
                }})
    return None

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
            # Not a top-level user — maybe a candidate companion (sub-account).
            comp_res = _companion_login_response(username, password)
            if comp_res is None:
                print(f'❌ User not found: {username}')
                return jsonify({'error': 'שם משתמש או סיסמא שגויים'}), 401
            kind, resp = comp_res
            if kind == 'inactive':
                return jsonify({'error': 'החשבון מושבת. פנה למנהל המערכת.'}), 403
            if kind == 'pending':
                return jsonify({'error': 'המלווה ממתין לאישור המועמד.'}), 403
            if kind != 'ok':
                return jsonify({'error': 'שם משתמש או סיסמא שגויים'}), 401
            print(f'✅ Companion login successful for {username}')
            return jsonify(resp)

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

        # Deactivated accounts cannot log in
        if user.get('status') == 'inactive':
            print(f'⛔ Inactive account login blocked: {username}')
            return jsonify({'error': 'החשבון מושבת. פנה למנהל המערכת.'}), 403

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
                'email': user.get('email', ''),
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

        # Companion (sub-account) password lives on the candidate, not in users.
        if payload.get('isCompanion'):
            candidates = load_candidates()
            for cand in candidates:
                comp = next((c for c in (cand.get('companions') or []) if c.get('companionId') == payload['userId']), None)
                if comp:
                    if not check_password_hash(comp.get('passwordHash', ''), old_password):
                        return jsonify({'error': 'סיסמא ישנה שגויה'}), 401
                    comp['passwordHash'] = generate_password_hash(new_password)
                    comp['mustChangePassword'] = False
                    save_candidates(candidates)
                    return jsonify({'success': True, 'message': 'הסיסמא שונתה בהצלחה'})
            return jsonify({'error': 'משתמש לא נמצא'}), 404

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
        custom_permissions = data.get('permissions')   # optional override; else role defaults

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
            'permissions': custom_permissions if isinstance(custom_permissions, list) and custom_permissions
                           else get_default_permissions_by_user_type(user_type),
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
            'communityId': user.get('communityId'),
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

@app.route('/api/users/<user_id>/status', methods=['PUT'])
def set_user_status(user_id):
    """Activate / deactivate a user account (reversible). A deactivated user
    cannot log in but all their data is kept."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'create_user'):
            return jsonify({'error': 'אין הרשאה לנהל משתמשים'}), 403

        data = request.get_json() or {}
        new_status = data.get('status')
        if new_status not in ('active', 'inactive'):
            return jsonify({'error': 'סטטוס לא תקין'}), 400

        users = load_users()
        user = next((u for u in users if u['userId'] == user_id), None)
        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        # Protections
        if user_id == payload['userId']:
            return jsonify({'error': 'לא ניתן להשבית את החשבון שלך'}), 400
        if user['userType'] == 'main_admin' and payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול לשנות חשבון מנהל ראשי'}), 403
        if new_status == 'inactive' and user['userType'] == 'main_admin':
            actives = [u for u in users if u['userType'] == 'main_admin' and u.get('status', 'active') == 'active']
            if len(actives) <= 1:
                return jsonify({'error': 'לא ניתן להשבית את מנהל המערכת הראשי האחרון'}), 400

        user['status'] = new_status
        save_users(users)
        print(f'✅ User {user["username"]} status -> {new_status}')
        return jsonify({'success': True, 'status': new_status})
    except Exception as e:
        print(f'Set user status error: {e}')
        return jsonify({'error': 'שגיאה בעדכון סטטוס משתמש'}), 500

@app.route('/api/users/<user_id>', methods=['DELETE'])
def delete_user(user_id):
    """Permanently delete a user and the data linked to them (candidate entity,
    profile-access records). Historical logs are left intact."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'create_user'):
            return jsonify({'error': 'אין הרשאה לנהל משתמשים'}), 403

        users = load_users()
        user = next((u for u in users if u['userId'] == user_id), None)
        if not user:
            return jsonify({'error': 'משתמש לא נמצא'}), 404

        # Protections
        if user_id == payload['userId']:
            return jsonify({'error': 'לא ניתן למחוק את החשבון שלך'}), 400
        if user['userType'] == 'main_admin' and payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול למחוק חשבון מנהל ראשי'}), 403
        if user['userType'] == 'main_admin':
            admins = [u for u in users if u['userType'] == 'main_admin']
            if len(admins) <= 1:
                return jsonify({'error': 'לא ניתן למחוק את מנהל המערכת הראשי האחרון'}), 400

        # Remove the user
        users = [u for u in users if u['userId'] != user_id]
        save_users(users)

        # Cascade: remove the linked candidate entity (and its relatives/questionnaire)
        candidates = load_candidates()
        new_candidates = [c for c in candidates if c.get('userId') != user_id]
        if len(new_candidates) != len(candidates):
            save_candidates(new_candidates)

        # Cascade: remove profile-access records where this user is owner or viewer
        access = load_profile_access()
        new_access = [r for r in access if user_id not in (r.get('ownerUserId'), r.get('viewerUserId'))]
        if len(new_access) != len(access):
            save_profile_access(new_access)

        print(f'🗑️ User {user["username"]} ({user_id}) deleted')
        return jsonify({'success': True, 'message': 'המשתמש נמחק'})
    except Exception as e:
        print(f'Delete user error: {e}')
        return jsonify({'error': 'שגיאה במחיקת משתמש'}), 500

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

# ---- UI text overrides ("wording edit mode") ----

@app.route('/api/ui-overrides', methods=['GET'])
def get_ui_overrides():
    """Per-language UI text overrides. Any authenticated user needs these so the
    admin's wording fixes apply everywhere."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify({'overrides': load_ui_overrides()})
    except Exception as e:
        print(f'Get UI overrides error: {e}')
        return jsonify({'error': 'שגיאה בטעינת נוסחים'}), 500

@app.route('/api/ui-overrides', methods=['PUT'])
def update_ui_overrides():
    """Replace the UI text overrides. Main admin only (the 'wording editor')."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if payload.get('userType') != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול לערוך נוסחים'}), 403

        data = request.get_json() or {}
        incoming = data.get('overrides', {})
        # Keep only the supported languages, string keys -> string values, drop empties.
        clean = {}
        for lang in SUPPORTED_LANGUAGES:
            entries = incoming.get(lang) or {}
            if isinstance(entries, dict):
                clean[lang] = {str(k): str(v) for k, v in entries.items()
                               if k and v is not None and str(v) != ''}
        save_ui_overrides(clean)
        total = sum(len(v) for v in clean.values())
        print(f'✅ UI overrides saved ({total} entries)')
        return jsonify({'success': True, 'overrides': clean, 'count': total})
    except Exception as e:
        print(f'Update UI overrides error: {e}')
        return jsonify({'error': 'שגיאה בשמירת נוסחים'}), 500

# ---- Dynamic profile-field schema (part 2: field editor) ----

@app.route('/api/profile-fields', methods=['GET'])
def get_profile_fields():
    """The profile-field schema. Any authenticated user needs it to render the
    first-login wizard and profile tab."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify({'fields': load_profile_fields()})
    except Exception as e:
        print(f'Get profile fields error: {e}')
        return jsonify({'error': 'שגיאה בטעינת שדות'}), 500

@app.route('/api/profile-fields', methods=['PUT'])
def update_profile_fields():
    """Replace the profile-field schema (main admin only). Enforces invariants:
    protected core fields keep their key/type/protected and can't be dropped;
    only their group/required/order may change. Custom fields are free-form."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if payload.get('userType') != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול לערוך שדות'}), 403

        incoming = (request.get_json() or {}).get('fields', [])
        defaults = {f['key']: f for f in DEFAULT_PROFILE_FIELDS}
        allowed_types = ('text', 'tel', 'date', 'number', 'select')
        seen, clean = set(), []
        for f in incoming:
            key = str(f.get('key', '')).strip()
            if not key or key in seen:
                continue
            seen.add(key)
            if key in defaults:                       # protected core field
                d = defaults[key]
                clean.append({**d, 'group': str(f.get('group') or d['group']), 'required': bool(f.get('required'))})
            else:                                     # admin-added custom field
                t = f.get('type') if f.get('type') in allowed_types else 'text'
                cf = {'key': key, 'label': str(f.get('label') or key), 'type': t,
                      'group': str(f.get('group') or 'custom'), 'required': bool(f.get('required')), 'protected': False}
                if t == 'select':
                    cf['options'] = [str(o) for o in (f.get('options') or []) if str(o).strip()]
                clean.append(cf)
        # Safety net: never lose a protected field even if the client omitted it.
        for k, d in defaults.items():
            if k not in seen:
                clean.append(d)
        save_profile_fields(clean)
        print(f'✅ Profile-field schema saved ({len(clean)} fields)')
        return jsonify({'success': True, 'fields': clean})
    except Exception as e:
        print(f'Update profile fields error: {e}')
        return jsonify({'error': 'שגיאה בשמירת שדות'}), 500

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
    # A companion (sub-account) sees recommendations about their linked candidate,
    # exactly as the recommended candidate would.
    if payload.get('isCompanion') and payload.get('candidateId'):
        cand_user = next((c.get('userId') for c in load_candidates()
                          if c.get('candidateId') == payload['candidateId']), None)
        if cand_user and rec.get('recommendedUserId') == cand_user:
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
        # A community candidate receives the community's effective flow (custom flow
        # in custom mode, otherwise the global one) with removed questions skipped over.
        if payload.get('userType') == 'candidate':
            _, qcfg = _user_community_qconfig(payload['userId'])
            if qcfg:
                return jsonify(_effective_flow_for(qcfg, load_questions()))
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

        # A candidate belonging to a community with a questionnaire config receives
        # only that community's questions (custom subset minus forbidden questions).
        # Staff always see the full list. Helpers live in the community-questionnaire
        # section further down.
        if payload.get('userType') == 'candidate':
            _, qcfg = _user_community_qconfig(payload['userId'])
            if qcfg:
                questions = _served_questions_for(questions, qcfg)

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

        # Alert the admins if any answer would (in the standard flow) have led to a
        # question this candidate's community forbids. Never blocks the save.
        _create_forbidden_question_alerts(user_id, answers)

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
        # Detect answers that lead (in the standard flow) to community-forbidden questions
        _create_forbidden_question_alerts(user_id, progress['answers'])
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

@app.route('/api/candidates/me/field-visibility', methods=['GET'])
def get_my_field_visibility():
    """A candidate views the visibility of their own profile fields."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidate = next((c for c in load_candidates() if c.get('userId') == payload['userId']), None)
        defaults = load_field_visibility_defaults()
        overrides = candidate.get('fieldVisibility') if candidate else None
        resolved = dict(defaults)
        if overrides:
            resolved.update(overrides)
        return jsonify({'defaults': defaults, 'overrides': overrides, 'resolved': resolved,
                        'usesDefaults': overrides is None})
    except Exception as e:
        print(f'Get my field visibility error: {e}')
        return jsonify({'error': 'שגיאה בשליפת נראות שדות'}), 500

@app.route('/api/candidates/me/field-visibility', methods=['PUT'])
def update_my_field_visibility():
    """A candidate sets the visibility of their own profile fields (no admin perm needed).
    Operates on the user's own candidate entity (created on demand)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        visibility = data.get('fieldVisibility', None)
        candidates = load_candidates()
        candidate = _get_or_create_my_candidate(candidates, payload['userId'])
        candidate['fieldVisibility'] = visibility
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        msg = 'נראות שדות אופסה לברירת המחדל' if visibility is None else 'נראות שדות עודכנה'
        return jsonify({'success': True, 'message': msg})
    except Exception as e:
        print(f'Update my field visibility error: {e}')
        return jsonify({'error': 'שגיאה בעדכון נראות שדות'}), 500

# ==================== CANDIDATE COMPANIONS (sub-accounts) ====================
# Companions ride on a candidate's slot (stored on the candidate, not in the users
# collection). Managed by staff; they get a restricted role at login.
def _username_taken(username):
    u = (username or '').lower()
    if any((x.get('username') or '').lower() == u for x in load_users()):
        return True
    for c in load_candidates():
        if any((comp.get('username') or '').lower() == u for comp in (c.get('companions') or [])):
            return True
    return False

def _sanitize_companion(comp):
    return {k: v for k, v in comp.items() if k != 'passwordHash'}

def _can_manage_companions(payload):
    return has_permission(payload, 'add_candidate') or payload.get('userType') == 'main_admin'

@app.route('/api/candidates/<candidate_id>/companions', methods=['GET'])
def list_companions(candidate_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidate = next((c for c in load_candidates() if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        if not (_can_manage_companions(payload) or _acting_candidate_id(payload) == candidate_id):
            return jsonify({'error': 'אין הרשאה'}), 403
        return jsonify({'companions': [_sanitize_companion(c) for c in (candidate.get('companions') or [])]})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/candidates/<candidate_id>/companions', methods=['POST'])
def add_companion(candidate_id):
    """Add a companion (sub-account) to a candidate. Initial password = idNumber."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        # The candidate may add companions to their own slot; otherwise staff only.
        is_self = payload.get('userType') == 'candidate' and _acting_candidate_id(payload) == candidate_id
        if not (_can_manage_companions(payload) or is_self):
            return jsonify({'error': 'אין הרשאה לנהל מלווים'}), 403
        data = request.get_json() or {}
        username = (data.get('username') or '').strip()
        id_number = (data.get('idNumber') or '').strip()
        if not username or not id_number:
            return jsonify({'error': 'שם משתמש ומספר זיהוי (סיסמה ראשונית) נדרשים'}), 400
        import re as _re
        if not _re.match(r'^[A-Za-z][A-Za-z0-9]{2,}$', username):
            return jsonify({'error': 'שם משתמש חייב להיות באנגלית, לפחות 3 תווים, ולהתחיל באות'}), 400
        if _username_taken(username):
            return jsonify({'error': 'שם משתמש כבר קיים'}), 409
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        now = datetime.now().isoformat()
        comp = {
            'companionId': 'comp_' + uuid4().hex[:10], 'username': username,
            'passwordHash': generate_password_hash(id_number), 'idNumber': id_number,
            'firstName': (data.get('firstName') or '').strip(), 'relation': (data.get('relation') or '').strip(),
            'mustChangePassword': True, 'status': 'active',
            # The candidate must consent before a companion may view their info.
            # A candidate adding their own companion approves it implicitly.
            'approvalStatus': 'approved' if is_self else 'pending',
            'createdBy': payload['userId'], 'createdAt': now,
        }
        if is_self:
            comp['approvedBy'] = payload['userId']
            comp['approvedByType'] = 'candidate'
            comp['approvedAt'] = now
        candidate.setdefault('companions', []).append(comp)
        candidate['updatedAt'] = now
        save_candidates(candidates)
        msg = ('מלווה נוצר ואושר. סיסמה ראשונית: ' + id_number) if is_self else \
              ('מלווה נוצר. ממתין לאישור המועמד. סיסמה ראשונית: ' + id_number)
        return jsonify({'success': True, 'companion': _sanitize_companion(comp), 'message': msg}), 201
    except Exception as e:
        print(f'Add companion error: {e}')
        return jsonify({'error': 'שגיאה ביצירת מלווה'}), 500

@app.route('/api/candidates/<candidate_id>/companions/<companion_id>', methods=['DELETE'])
def delete_companion(candidate_id, companion_id):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        is_self = payload.get('userType') == 'candidate' and _acting_candidate_id(payload) == candidate_id
        if not (_can_manage_companions(payload) or is_self):
            return jsonify({'error': 'אין הרשאה'}), 403
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        before = len(candidate.get('companions') or [])
        candidate['companions'] = [c for c in (candidate.get('companions') or []) if c.get('companionId') != companion_id]
        if len(candidate['companions']) == before:
            return jsonify({'error': 'מלווה לא נמצא'}), 404
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/candidates/<candidate_id>/companions/<companion_id>/approve', methods=['POST'])
def approve_companion(candidate_id, companion_id):
    """Approve a companion. Normally only the candidate themselves may consent;
    main_admin may approve in exceptional cases but must record a justification."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        is_self = payload.get('userType') == 'candidate' and _acting_candidate_id(payload) == candidate_id
        is_admin = payload.get('userType') == 'main_admin'
        if not (is_self or is_admin):
            return jsonify({'error': 'רק המועמד עצמו (או מנהל מערכת במקרה חריג) יכול לאשר מלווה'}), 403
        data = request.get_json() or {}
        reason = (data.get('reason') or '').strip()
        # An admin override REQUIRES documentation of why the candidate didn't approve.
        if is_admin and not is_self and not reason:
            return jsonify({'error': 'אישור מנהל חריג מחייב תיעוד נימוק'}), 400
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        comp = next((c for c in (candidate.get('companions') or []) if c.get('companionId') == companion_id), None)
        if not comp:
            return jsonify({'error': 'מלווה לא נמצא'}), 404
        now = datetime.now().isoformat()
        comp['approvalStatus'] = 'approved'
        comp['approvedBy'] = payload['userId']
        comp['approvedByType'] = 'candidate' if is_self else 'admin'
        comp['approvedAt'] = now
        if not is_self:
            comp['adminApprovalReason'] = reason
        candidate['updatedAt'] = now
        save_candidates(candidates)
        return jsonify({'success': True, 'companion': _sanitize_companion(comp)})
    except Exception as e:
        print(f'Approve companion error: {e}')
        return jsonify({'error': 'שגיאה באישור מלווה'}), 500

# ==================== FINANCIAL QUESTIONNAIRE (companion-fillable) ====================
FINANCIAL_FIELDS = ['commitmentTotal', 'housing', 'monthlySupport', 'supportYears', 'notes']

@app.route('/api/candidates/me/financial', methods=['GET'])
def get_my_financial():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        cid = _acting_candidate_id(payload)
        cand = next((c for c in load_candidates() if c.get('candidateId') == cid), None) if cid else None
        return jsonify({'financial': (cand.get('financialQuestionnaire') if cand else None) or {}, 'fields': FINANCIAL_FIELDS})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/candidates/me/financial', methods=['PUT'])
def update_my_financial():
    """A companion (or the candidate) fills the financial questionnaire."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not (has_permission(payload, 'fill_financial_questionnaire') or payload.get('userType') == 'candidate'):
            return jsonify({'error': 'אין הרשאה'}), 403
        cid = _acting_candidate_id(payload)
        candidates = load_candidates()
        cand = next((c for c in candidates if c.get('candidateId') == cid), None)
        if not cand:
            return jsonify({'error': 'פרופיל מועמד לא נמצא'}), 404
        data = request.get_json() or {}
        fin = cand.get('financialQuestionnaire') or {}
        for f in FINANCIAL_FIELDS:
            if f in data:
                fin[f] = '' if data[f] is None else str(data[f]).strip()
        fin['updatedAt'] = datetime.now().isoformat()
        fin['updatedBy'] = payload['userId']
        cand['financialQuestionnaire'] = fin
        cand['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True, 'financial': fin})
    except Exception as e:
        print(f'Update financial error: {e}')
        return jsonify({'error': 'שגיאה בשמירת השאלון הכלכלי'}), 500

# ==================== OFFERS (candidate offers tab + status approval) ====================
# An offer pairs two candidates, is created by a matchmaker, and carries a status.
# A candidate may REQUEST a status change; it then waits for approval by a user whose
# rank is at least the candidate's required approver level. The per-candidate approver
# config is hierarchy-locked: only a user at or above the rank that set it may change it.

OFFER_STATUSES = ['active', 'in_process', 'interested_check', 'not_suitable', 'rejected', 'archived']
_APPROVER_RANK = {'matchmaker': 1, 'senior_matchmaker': 2, 'main_admin': 3}

def _user_rank(user_type):
    return {'main_admin': 3, 'admin': 3, 'senior_matchmaker': 2,
            'matchmaker': 1, 'medical_matchmaker': 1}.get(user_type, 0)

def _candidate_approver_level(candidate):
    cfg = (candidate or {}).get('offerApprovalConfig')
    if cfg and cfg.get('level') in _APPROVER_RANK:
        return cfg['level']
    return (load_offer_settings() or {}).get('defaultApproverLevel', 'matchmaker')

def _assigned_matchmaker(candidate_id):
    """userId of the matchmaker with an approved assignment for this candidate (or None)."""
    if not candidate_id:
        return None
    for a in load_assignments():
        if a.get('candidateId') == candidate_id and a.get('status') == 'approved':
            return a.get('matchmakerId')
    return None

def _can_approve_offer(payload, candidate):
    """Who may approve an offer status change for `candidate`: their rank must meet
    the candidate's required level; a senior/admin (rank>=2) oversees anyone, while a
    plain matchmaker (rank 1) may only approve their OWN assigned candidate."""
    rank = _user_rank(payload['userType'])
    if rank < _APPROVER_RANK.get(_candidate_approver_level(candidate), 1):
        return False
    if rank >= 2:
        return True
    return _assigned_matchmaker((candidate or {}).get('candidateId')) == payload['userId']

def _offer_limited_side(candidate):
    """Limited details of the other side shown to a candidate: name, parents, age,
    marital status, city, #children, photo. All other details are matchmaker-only."""
    d = (candidate or {}).get('personalDetails') or {}
    if not d:  # self-service candidate keeps data on the linked user profile
        u = next((x for x in load_users() if x.get('userId') == (candidate or {}).get('userId')), None)
        d = (u or {}).get('profile') or {}
    age = None
    bd = str(d.get('birthDate') or '')
    if len(bd) >= 10:
        try:
            from datetime import date
            y, m, day = int(bd[0:4]), int(bd[5:7]), int(bd[8:10])
            t = date.today()
            age = t.year - y - ((t.month, t.day) < (m, day))
        except Exception:
            age = None
    return {
        'candidateId': (candidate or {}).get('candidateId'),
        'firstName': d.get('firstName', ''), 'lastName': d.get('lastName', ''),
        'fatherName': d.get('fatherName', ''), 'motherName': d.get('motherName', ''),
        'age': age, 'maritalStatus': d.get('maritalStatus', ''),
        'city': d.get('city', ''), 'numberOfChildren': d.get('numberOfChildren', ''),
        'hasPhoto': _candidate_profile_photo((candidate or {}).get('candidateId')) is not None,
    }

def _candidate_profile_photo(candidate_id):
    """The candidate's profile photo = their first PUBLIC image file (if any)."""
    if not candidate_id:
        return None
    for f in load_uploads_meta():
        if f.get('candidateId') != candidate_id:
            continue
        vis = (f.get('visibility') or {}).get('level', 'private')
        if vis == 'public' and ((f.get('mimeType') or '').startswith('image/') or f.get('type') == 'image'):
            return f
    return None

def _my_candidate_id(user_id, candidates=None):
    candidates = candidates if candidates is not None else load_candidates()
    c = next((x for x in candidates if x.get('userId') == user_id), None)
    return c['candidateId'] if c else None

def _acting_candidate_id(payload, candidates=None):
    """The candidate a request acts on. A companion (sub-account) acts on its linked
    candidate; a candidate acts on their own entity."""
    if payload.get('candidateId'):
        return payload['candidateId']
    return _my_candidate_id(payload.get('userId'), candidates)

@app.route('/api/offers', methods=['POST'])
def create_offer():
    """A matchmaker creates an offer pairing two candidates."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'send_offers'):
            return jsonify({'error': 'אין הרשאה לשלוח הצעות'}), 403
        data = request.get_json() or {}
        a = (data.get('candidateAId') or '').strip()
        b = (data.get('candidateBId') or '').strip()
        if not a or not b or a == b:
            return jsonify({'error': 'יש לבחור שני מועמדים שונים'}), 400
        status = data.get('status', 'active')
        if status not in OFFER_STATUSES:
            status = 'active'
        candidates = load_candidates()
        ids = {c.get('candidateId') for c in candidates}
        if a not in ids or b not in ids:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        offers = load_offers()
        dup = next((o for o in offers if {o['candidateAId'], o['candidateBId']} == {a, b}), None)
        if dup:
            return jsonify({'error': 'כבר קיימת הצעה בין שני המועמדים', 'offerId': dup['offerId']}), 409
        now = datetime.now().isoformat()
        nm = payload.get('username', '')
        offer = {
            'offerId': str(uuid4()), 'candidateAId': a, 'candidateBId': b, 'status': status,
            'statusHistory': [{'status': status, 'by': payload['userId'], 'byName': nm,
                               'byRole': payload['userType'], 'at': now, 'note': data.get('note', '')}],
            'pendingChange': None, 'createdBy': payload['userId'], 'createdByName': nm,
            'createdAt': now, 'updatedAt': now, 'notes': data.get('notes', ''),
        }
        offers.append(offer)
        save_offers(offers)
        return jsonify({'success': True, 'offer': offer}), 201
    except Exception as e:
        print(f'Create offer error: {e}')
        return jsonify({'error': 'שגיאה ביצירת הצעה'}), 500

@app.route('/api/offers', methods=['GET'])
def list_offers():
    """Full offer list for staff (matchmaker desks / admin)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not (has_permission(payload, 'send_offers') or _user_rank(payload['userType']) >= 1):
            return jsonify({'error': 'אין הרשאה'}), 403
        candidates = load_candidates()
        by_id = {c.get('candidateId'): c for c in candidates}
        def nm(cid):
            d = (by_id.get(cid) or {}).get('personalDetails') or {}
            return f"{d.get('firstName','')} {d.get('lastName','')}".strip() or cid
        names = _user_name_map()
        cand_mm = {a.get('candidateId'): a.get('matchmakerId') for a in load_assignments() if a.get('status') == 'approved'}
        def asg(cid):
            mm = cand_mm.get(cid)
            return names.get(mm, '') if mm else ''
        out = []
        for o in load_offers():
            out.append({**o, 'candidateAName': nm(o['candidateAId']), 'candidateBName': nm(o['candidateBId']),
                        'approverLevelA': _candidate_approver_level(by_id.get(o['candidateAId'])),
                        'approverLevelB': _candidate_approver_level(by_id.get(o['candidateBId'])),
                        'assignedAName': asg(o['candidateAId']), 'assignedBName': asg(o['candidateBId'])})
        out.sort(key=lambda o: o.get('updatedAt', ''), reverse=True)
        return jsonify({'offers': out})
    except Exception as e:
        print(f'List offers error: {e}')
        return jsonify({'error': 'שגיאה בשליפת הצעות'}), 500

@app.route('/api/offers/me', methods=['GET'])
def my_offers():
    """A candidate's offers, with only the limited view of the other side."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidates = load_candidates()
        my_cid = _acting_candidate_id(payload, candidates)
        by_id = {c.get('candidateId'): c for c in candidates}
        out = []
        if my_cid:
            for o in load_offers():
                if my_cid not in (o['candidateAId'], o['candidateBId']):
                    continue
                other_id = o['candidateBId'] if o['candidateAId'] == my_cid else o['candidateAId']
                out.append({
                    'offerId': o['offerId'], 'status': o['status'],
                    'statusHistory': o.get('statusHistory', []),
                    'pendingChange': o.get('pendingChange'),
                    'createdAt': o['createdAt'], 'updatedAt': o.get('updatedAt'),
                    'otherSide': _offer_limited_side(by_id.get(other_id)),
                })
        out.sort(key=lambda o: o.get('updatedAt') or '', reverse=True)
        return jsonify({'offers': out, 'statuses': OFFER_STATUSES})
    except Exception as e:
        print(f'My offers error: {e}')
        return jsonify({'error': 'שגיאה בשליפת ההצעות'}), 500

@app.route('/api/offers/pending-approval', methods=['GET'])
def offers_pending_approval():
    """Offers with a pending candidate status-change request that THIS user is
    entitled to approve (assigned matchmaker / senior / admin). Empty for
    candidates and companions."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidates = load_candidates()
        by_id = {c.get('candidateId'): c for c in candidates}
        def nm(cid):
            d = (by_id.get(cid) or {}).get('personalDetails') or {}
            return f"{d.get('firstName','')} {d.get('lastName','')}".strip() or cid
        out = []
        for o in load_offers():
            pend = o.get('pendingChange')
            if not pend:
                continue
            if _can_approve_offer(payload, by_id.get(pend.get('requestedByCandidateId'))):
                out.append({'offerId': o['offerId'], 'status': o['status'], 'pendingChange': pend,
                            'candidateAName': nm(o['candidateAId']), 'candidateBName': nm(o['candidateBId'])})
        out.sort(key=lambda o: (o.get('pendingChange') or {}).get('requestedAt', ''), reverse=True)
        return jsonify({'offers': out})
    except Exception as e:
        print(f'Pending approval error: {e}')
        return jsonify({'error': 'שגיאה בשליפת הצעות לאישור'}), 500

@app.route('/api/offers/<offer_id>/photo', methods=['GET'])
def serve_offer_photo(offer_id):
    """Serve the profile photo of the OTHER side of an offer to a candidate who is
    a member of that offer (limited view). Accepts ?token= for use in <img src>."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        offer = next((o for o in load_offers() if o['offerId'] == offer_id), None)
        if not offer:
            return jsonify({'error': 'הצעה לא נמצאה'}), 404
        my_cid = _acting_candidate_id(payload)
        if not my_cid or my_cid not in (offer['candidateAId'], offer['candidateBId']):
            return jsonify({'error': 'אין הרשאה'}), 403
        other_id = offer['candidateBId'] if offer['candidateAId'] == my_cid else offer['candidateAId']
        photo = _candidate_profile_photo(other_id)
        if not photo:
            return jsonify({'error': 'אין תמונה'}), 404
        directory = os.path.join(UPLOADS_DIR, os.path.dirname(photo['storedAs']))
        return send_from_directory(directory, os.path.basename(photo['storedAs']), as_attachment=False)
    except Exception as e:
        print(f'Serve offer photo error: {e}')
        return jsonify({'error': str(e)}), 500

@app.route('/api/offers/<offer_id>/request-status', methods=['POST'])
def request_offer_status(offer_id):
    """A candidate requests a status change on one of their offers (awaits approval)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        new_status = data.get('status')
        if new_status not in OFFER_STATUSES:
            return jsonify({'error': 'סטטוס לא תקין'}), 400
        candidates = load_candidates()
        my_cid = _acting_candidate_id(payload, candidates)
        offers = load_offers()
        offer = next((o for o in offers if o['offerId'] == offer_id), None)
        if not offer:
            return jsonify({'error': 'הצעה לא נמצאה'}), 404
        if not my_cid or my_cid not in (offer['candidateAId'], offer['candidateBId']):
            return jsonify({'error': 'אין הרשאה'}), 403
        offer['pendingChange'] = {
            'requestedStatus': new_status, 'requestedByCandidateId': my_cid,
            'requestedBy': payload['userId'], 'requestedByName': payload.get('username', ''),
            'requestedAt': datetime.now().isoformat(), 'note': (data.get('note') or '').strip(),
        }
        offer['updatedAt'] = datetime.now().isoformat()
        save_offers(offers)
        return jsonify({'success': True})
    except Exception as e:
        print(f'Request offer status error: {e}')
        return jsonify({'error': 'שגיאה בבקשת שינוי סטטוס'}), 500

def _apply_offer_status(offer, new_status, payload, note=''):
    now = datetime.now().isoformat()
    offer['status'] = new_status
    offer.setdefault('statusHistory', []).append({
        'status': new_status, 'by': payload['userId'], 'byName': payload.get('username', ''),
        'byRole': payload['userType'], 'at': now, 'note': note})
    offer['pendingChange'] = None
    offer['updatedAt'] = now

@app.route('/api/offers/<offer_id>/approve', methods=['POST'])
def approve_offer_status(offer_id):
    """Approve the pending status change. The approver's rank must be at least the
    requesting candidate's required approver level (main_admin always)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidates = load_candidates()
        by_id = {c.get('candidateId'): c for c in candidates}
        offers = load_offers()
        offer = next((o for o in offers if o['offerId'] == offer_id), None)
        if not offer:
            return jsonify({'error': 'הצעה לא נמצאה'}), 404
        pend = offer.get('pendingChange')
        if not pend:
            return jsonify({'error': 'אין בקשה ממתינה'}), 400
        if not _can_approve_offer(payload, by_id.get(pend.get('requestedByCandidateId'))):
            return jsonify({'error': 'אין לך הרשאה לאשר שינוי זה'}), 403
        _apply_offer_status(offer, pend['requestedStatus'], payload, pend.get('note', ''))
        save_offers(offers)
        return jsonify({'success': True, 'status': offer['status']})
    except Exception as e:
        print(f'Approve offer status error: {e}')
        return jsonify({'error': 'שגיאה באישור'}), 500

@app.route('/api/offers/<offer_id>/reject', methods=['POST'])
def reject_offer_status(offer_id):
    """Reject (discard) the pending status change."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidates = load_candidates()
        by_id = {c.get('candidateId'): c for c in candidates}
        offers = load_offers()
        offer = next((o for o in offers if o['offerId'] == offer_id), None)
        if not offer:
            return jsonify({'error': 'הצעה לא נמצאה'}), 404
        pend = offer.get('pendingChange')
        if not pend:
            return jsonify({'error': 'אין בקשה ממתינה'}), 400
        if not _can_approve_offer(payload, by_id.get(pend.get('requestedByCandidateId'))):
            return jsonify({'error': 'אין לך הרשאה'}), 403
        offer['pendingChange'] = None
        offer['updatedAt'] = datetime.now().isoformat()
        save_offers(offers)
        return jsonify({'success': True})
    except Exception as e:
        print(f'Reject offer status error: {e}')
        return jsonify({'error': 'שגיאה בדחייה'}), 500

@app.route('/api/offers/<offer_id>/status', methods=['PUT'])
def set_offer_status(offer_id):
    """A matchmaker sets an offer status directly (no candidate request needed)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'send_offers'):
            return jsonify({'error': 'אין הרשאה'}), 403
        data = request.get_json() or {}
        new_status = data.get('status')
        if new_status not in OFFER_STATUSES:
            return jsonify({'error': 'סטטוס לא תקין'}), 400
        offers = load_offers()
        offer = next((o for o in offers if o['offerId'] == offer_id), None)
        if not offer:
            return jsonify({'error': 'הצעה לא נמצאה'}), 404
        _apply_offer_status(offer, new_status, payload, (data.get('note') or '').strip())
        save_offers(offers)
        return jsonify({'success': True, 'status': new_status})
    except Exception as e:
        print(f'Set offer status error: {e}')
        return jsonify({'error': 'שגיאה בעדכון סטטוס'}), 500

@app.route('/api/offer-settings', methods=['GET'])
def get_offer_settings():
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        return jsonify(load_offer_settings())
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/offer-settings', methods=['PUT'])
def update_offer_settings():
    """Set the global default approver level (main_admin only)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל מערכת ראשי'}), 403
        data = request.get_json() or {}
        level = data.get('defaultApproverLevel')
        if level not in _APPROVER_RANK:
            return jsonify({'error': 'רמה לא תקינה'}), 400
        save_offer_settings({'defaultApproverLevel': level})
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/candidates/<candidate_id>/offer-approval', methods=['PUT'])
def set_candidate_offer_approval(candidate_id):
    """Per-candidate approver level for offer status changes, hierarchy-locked:
    a user may change it only if their rank >= the rank that last set it. Passing
    level=null reverts to the global default (same rank rule)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        my_rank = _user_rank(payload['userType'])
        if my_rank < 1:
            return jsonify({'error': 'אין הרשאה'}), 403
        data = request.get_json() or {}
        level = data.get('level')  # one of the approver levels, or None to reset
        if level is not None and level not in _APPROVER_RANK:
            return jsonify({'error': 'רמה לא תקינה'}), 400
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('candidateId') == candidate_id), None)
        if not candidate:
            return jsonify({'error': 'מועמד לא נמצא'}), 404
        existing = candidate.get('offerApprovalConfig')
        locked_rank = existing.get('setByRank', 0) if existing else 0
        if my_rank < locked_rank:
            return jsonify({'error': 'ההגדרה ננעלה על-ידי דרגה גבוהה יותר ולא ניתנת לשינוי'}), 403
        if level is None:
            candidate['offerApprovalConfig'] = None
        else:
            candidate['offerApprovalConfig'] = {'level': level, 'setByRank': my_rank,
                                                'setBy': payload['userId'], 'setAt': datetime.now().isoformat()}
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True, 'offerApprovalConfig': candidate['offerApprovalConfig']})
    except Exception as e:
        print(f'Set candidate offer approval error: {e}')
        return jsonify({'error': 'שגיאה בעדכון מאשר'}), 500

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

# ---- Candidate self-service relatives (part 6: "my relatives") ----
# A candidate manages the relatives on their OWN linked candidate entity without
# needing the admin-level add_candidate/search_relatives permissions. The
# forbidden-marriage protections (only main_admin may remove a mark) are kept.

def _get_or_create_my_candidate(candidates, user_id):
    """Return the candidate entity linked to user_id, creating a minimal one if needed."""
    candidate = next((c for c in candidates if c.get('userId') == user_id), None)
    if candidate is None:
        candidate = {
            'candidateId': str(uuid4()), 'userId': user_id, 'status': 'registration',
            'relatives': [], 'createdAt': datetime.now().isoformat(),
            'updatedAt': datetime.now().isoformat()
        }
        candidates.append(candidate)
    return candidate

@app.route('/api/candidates/me/relatives/search', methods=['POST'])
def search_my_relatives():
    """A candidate searches existing candidates that may be their relatives."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        first = (data.get('firstName') or '').strip()
        last = (data.get('lastName') or '').strip()
        gender = data.get('gender')
        results = []
        for c in load_candidates():
            if c.get('userId') == payload['userId']:
                continue
            d = c.get('personalDetails') or {}
            fn = (d.get('firstName') or '').strip()
            ln = (d.get('lastName') or '').strip()
            if not ((first and first in fn) or (last and last in ln)):
                continue
            if gender and d.get('gender') and d.get('gender') != gender:
                continue
            results.append(_relative_public_details(c))
        return jsonify({'results': results, 'count': len(results)})
    except Exception as e:
        print(f'Search my relatives error: {e}')
        return jsonify({'error': 'שגיאה בחיפוש קרובי משפחה'}), 500

@app.route('/api/candidates/me/relatives', methods=['POST'])
def add_my_relative():
    """A candidate adds a relative to their own profile (may mark forbidden marriage)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        candidates = load_candidates()
        candidate = _get_or_create_my_candidate(candidates, payload['userId'])
        relative = {
            'relativeId': str(uuid4()),
            'firstName': (data.get('firstName') or '').strip(),
            'lastName': (data.get('lastName') or '').strip(),
            'gender': data.get('gender', ''),
            'relationType': (data.get('relationType') or '').strip(),
            'matchedCandidateId': data.get('matchedCandidateId'),
            'confirmedRelative': bool(data.get('confirmedRelative')),
            'forbiddenMarriage': bool(data.get('forbiddenMarriage')),
            'willingToMatch': bool(data.get('willingToMatch')),
            'addedBy': payload['userId'],
            'addedAt': datetime.now().isoformat(),
        }
        candidate.setdefault('relatives', []).append(relative)
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True, 'relative': relative}), 201
    except Exception as e:
        print(f'Add my relative error: {e}')
        return jsonify({'error': 'שגיאה בהוספת קרוב משפחה'}), 500

@app.route('/api/candidates/me/relatives/<relative_id>', methods=['PUT'])
def update_my_relative(relative_id):
    """A candidate updates one of their own relatives."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('userId') == payload['userId']), None)
        if not candidate:
            return jsonify({'error': 'פרופיל מועמד לא נמצא'}), 404
        relative = next((r for r in candidate.get('relatives', []) if r['relativeId'] == relative_id), None)
        if not relative:
            return jsonify({'error': 'קרוב משפחה לא נמצא'}), 404
        if 'forbiddenMarriage' in data:
            new_forbidden = bool(data['forbiddenMarriage'])
            # only main_admin may REMOVE an existing forbidden-marriage mark
            if relative.get('forbiddenMarriage') and not new_forbidden and payload['userType'] != 'main_admin':
                return jsonify({'error': 'רק מנהל ראשי יכול לבטל סימון פסול חיתון'}), 403
            relative['forbiddenMarriage'] = new_forbidden
            if new_forbidden:
                relative['willingToMatch'] = False
        for f in ('firstName', 'lastName', 'gender', 'relationType', 'confirmedRelative'):
            if f in data:
                relative[f] = data[f]
        if 'willingToMatch' in data and not relative.get('forbiddenMarriage'):
            relative['willingToMatch'] = bool(data['willingToMatch'])
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True, 'relative': relative})
    except Exception as e:
        print(f'Update my relative error: {e}')
        return jsonify({'error': 'שגיאה בעדכון קרוב משפחה'}), 500

@app.route('/api/candidates/me/relatives/<relative_id>', methods=['DELETE'])
def delete_my_relative(relative_id):
    """A candidate removes one of their own relatives (forbidden ones need main_admin)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        candidates = load_candidates()
        candidate = next((c for c in candidates if c.get('userId') == payload['userId']), None)
        if not candidate:
            return jsonify({'error': 'פרופיל מועמד לא נמצא'}), 404
        relative = next((r for r in candidate.get('relatives', []) if r['relativeId'] == relative_id), None)
        if not relative:
            return jsonify({'error': 'קרוב משפחה לא נמצא'}), 404
        if relative.get('forbiddenMarriage') and payload['userType'] != 'main_admin':
            return jsonify({'error': 'רק מנהל ראשי יכול להסיר קרוב המסומן כפסול חיתון'}), 403
        candidate['relatives'] = [r for r in candidate.get('relatives', []) if r['relativeId'] != relative_id]
        candidate['updatedAt'] = datetime.now().isoformat()
        save_candidates(candidates)
        return jsonify({'success': True})
    except Exception as e:
        print(f'Delete my relative error: {e}')
        return jsonify({'error': 'שגיאה בהסרת קרוב משפחה'}), 500

# ==================== PROFILE-VIEW ACCESS SHARING (part 6) ====================
# Lets a candidate (a) grant a specific person access to view their profile and
# (b) request to view someone else's profile (owner / main_admin approves).

def _pa_user_name(u):
    prof = (u or {}).get('profile') or {}
    return ' '.join(filter(None, [prof.get('firstName'), prof.get('lastName')])).strip() or (u or {}).get('username', '')

@app.route('/api/users/lookup', methods=['GET'])
def lookup_users():
    """Minimal directory lookup so a candidate can pick someone to grant/request
    profile access to. Returns limited fields; requires a query of >= 2 chars."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        q = (request.args.get('q') or '').strip().lower()
        if len(q) < 2:
            return jsonify({'results': []})
        results = []
        for u in load_users():
            if u['userId'] == payload['userId']:
                continue
            prof = u.get('profile') or {}
            name = _pa_user_name(u)
            hay = ' '.join(filter(None, [u.get('username'), name, prof.get('idNumber'), u.get('email')])).lower()
            if q in hay:
                results.append({'userId': u['userId'], 'username': u['username'],
                                'name': name, 'userType': u['userType']})
            if len(results) >= 20:
                break
        return jsonify({'results': results})
    except Exception as e:
        print(f'User lookup error: {e}')
        return jsonify({'error': 'שגיאה בחיפוש משתמשים'}), 500

@app.route('/api/profile-access/me', methods=['GET'])
def get_my_profile_access():
    """Profile-access records touching the current user, split into asOwner / asViewer."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        me = payload['userId']
        users = {u['userId']: u for u in load_users()}
        records = load_profile_access()
        def shape(r, other_id):
            other = users.get(other_id)
            return {**r, 'otherUserId': other_id, 'otherName': _pa_user_name(other),
                    'otherUsername': (other or {}).get('username', '')}
        as_owner = [shape(r, r['viewerUserId']) for r in records if r['ownerUserId'] == me]
        as_viewer = [shape(r, r['ownerUserId']) for r in records if r['viewerUserId'] == me]
        return jsonify({'asOwner': as_owner, 'asViewer': as_viewer})
    except Exception as e:
        print(f'Get profile access error: {e}')
        return jsonify({'error': 'שגיאה בשליפת הרשאות צפייה'}), 500

@app.route('/api/profile-access/grant', methods=['POST'])
def grant_profile_access():
    """Owner grants a specific viewer access to view the owner's profile."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        viewer_id = (data.get('viewerUserId') or '').strip()
        if not viewer_id:
            return jsonify({'error': 'חסר משתמש לשיתוף'}), 400
        if viewer_id == payload['userId']:
            return jsonify({'error': 'לא ניתן לשתף עם עצמך'}), 400
        if viewer_id not in {u['userId'] for u in load_users()}:
            return jsonify({'error': 'המשתמש לא נמצא'}), 404
        records = load_profile_access()
        existing = next((r for r in records if r['ownerUserId'] == payload['userId'] and r['viewerUserId'] == viewer_id), None)
        if existing:
            existing['status'] = 'granted'
            existing['decidedAt'] = datetime.now().isoformat()
        else:
            records.append({'id': str(uuid4()), 'ownerUserId': payload['userId'], 'viewerUserId': viewer_id,
                            'status': 'granted', 'createdBy': payload['userId'],
                            'createdAt': datetime.now().isoformat(), 'decidedAt': datetime.now().isoformat()})
        save_profile_access(records)
        return jsonify({'success': True}), 201
    except Exception as e:
        print(f'Grant profile access error: {e}')
        return jsonify({'error': 'שגיאה בשיתוף הפרופיל'}), 500

@app.route('/api/profile-access/request', methods=['POST'])
def request_profile_access():
    """Viewer requests access to another user's profile (pending owner approval)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        data = request.get_json() or {}
        owner_id = (data.get('ownerUserId') or '').strip()
        if not owner_id:
            return jsonify({'error': 'חסר פרופיל מבוקש'}), 400
        if owner_id == payload['userId']:
            return jsonify({'error': 'זה הפרופיל שלך'}), 400
        if owner_id not in {u['userId'] for u in load_users()}:
            return jsonify({'error': 'המשתמש לא נמצא'}), 404
        records = load_profile_access()
        existing = next((r for r in records if r['ownerUserId'] == owner_id and r['viewerUserId'] == payload['userId']), None)
        if existing:
            return jsonify({'success': True, 'status': existing['status']})
        records.append({'id': str(uuid4()), 'ownerUserId': owner_id, 'viewerUserId': payload['userId'],
                        'status': 'pending', 'createdBy': payload['userId'],
                        'createdAt': datetime.now().isoformat(), 'decidedAt': None})
        save_profile_access(records)
        return jsonify({'success': True, 'status': 'pending'}), 201
    except Exception as e:
        print(f'Request profile access error: {e}')
        return jsonify({'error': 'שגיאה בבקשת צפייה'}), 500

@app.route('/api/profile-access/<record_id>/approve', methods=['POST'])
def approve_profile_access(record_id):
    """Owner (or main_admin) approves a pending request."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        records = load_profile_access()
        rec = next((r for r in records if r['id'] == record_id), None)
        if not rec:
            return jsonify({'error': 'בקשה לא נמצאה'}), 404
        if rec['ownerUserId'] != payload['userId'] and payload['userType'] != 'main_admin':
            return jsonify({'error': 'אין הרשאה לאשר בקשה זו'}), 403
        rec['status'] = 'granted'
        rec['decidedAt'] = datetime.now().isoformat()
        save_profile_access(records)
        return jsonify({'success': True})
    except Exception as e:
        print(f'Approve profile access error: {e}')
        return jsonify({'error': 'שגיאה באישור הבקשה'}), 500

@app.route('/api/profile-access/<record_id>', methods=['DELETE'])
def delete_profile_access(record_id):
    """Revoke a grant, decline a request, or cancel one's own request
    (allowed for the owner, the viewer, or main_admin)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        records = load_profile_access()
        rec = next((r for r in records if r['id'] == record_id), None)
        if not rec:
            return jsonify({'error': 'רשומה לא נמצאה'}), 404
        if payload['userId'] not in (rec['ownerUserId'], rec['viewerUserId']) and payload['userType'] != 'main_admin':
            return jsonify({'error': 'אין הרשאה'}), 403
        records = [r for r in records if r['id'] != record_id]
        save_profile_access(records)
        return jsonify({'success': True})
    except Exception as e:
        print(f'Delete profile access error: {e}')
        return jsonify({'error': 'שגיאה בהסרת הרשאה'}), 500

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

def _pair_result(a, b, score, forbidden, names=None, community_priority=False):
    return {
        'candidate1Id': a['candidateId'], 'candidate1Name': _cand_name(a, names),
        'candidate2Id': b['candidateId'], 'candidate2Name': _cand_name(b, names),
        'matchPercentage': score, 'forbiddenMarriage': forbidden,
        'communityPriority': community_priority,
    }

def _community_rule_maps():
    """Build (userId -> communityId) and (communityId -> matchingRule) maps once per request."""
    user_comm = {u['userId']: u.get('communityId') for u in load_users()}
    comm_rule = {}
    for cm in load_communities():
        rule = (cm.get('settings') or {}).get('matchingRule', 'global')
        comm_rule[cm['id']] = rule if rule in ('community_first', 'community_only', 'global') else 'global'
    return user_comm, comm_rule

def _community_pair(a, b, user_comm, comm_rule):
    """Apply per-community matching rules to a candidate pair.
    Returns (allowed, priority):
      - allowed=False -> a 'community_only' side would be paired outside its community.
      - priority=True -> same-community pair where at least one side's community has a
                         non-global rule (community_first/only), so it ranks ahead of
                         cross-community pairs ("first in community, then global").
    A candidate with no community is treated as 'global' (unrestricted).
    """
    a_cid = user_comm.get(a.get('userId'))
    b_cid = user_comm.get(b.get('userId'))
    a_rule = comm_rule.get(a_cid, 'global') if a_cid else 'global'
    b_rule = comm_rule.get(b_cid, 'global') if b_cid else 'global'
    same = bool(a_cid) and a_cid == b_cid
    if a_rule == 'community_only' and not same:
        return False, False
    if b_rule == 'community_only' and not same:
        return False, False
    priority = same and (a_rule != 'global' or b_rule != 'global')
    return True, priority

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
        user_comm, comm_rule = _community_rule_maps()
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
                allowed, prio = _community_pair(target, c, user_comm, comm_rule)
                if not allowed:                 # community_only side outside its community
                    continue
                forbidden = are_forbidden_match(target, c)
                if forbidden and not include_forbidden:
                    blocked += 1
                    continue
                score = calculate_match_score(target, c)
                if score > 0:
                    results.append(_pair_result(target, c, score, forbidden, names, prio))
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
                    allowed, prio = _community_pair(completed[i], completed[j], user_comm, comm_rule)
                    if not allowed:             # community_only side outside its community
                        continue
                    forbidden = are_forbidden_match(completed[i], completed[j])
                    if forbidden and not include_forbidden:
                        blocked += 1
                        continue
                    score = calculate_match_score(completed[i], completed[j])
                    if score > 0:
                        results.append(_pair_result(completed[i], completed[j], score, forbidden, names, prio))

        # "Community first": same-community pairs (under community_first/only) rank ahead,
        # then by match percentage.
        results.sort(key=lambda x: (x.get('communityPriority', False), x['matchPercentage']), reverse=True)
        results = results[:50]

        log = load_match_requests()
        # rerunOf: refresh an existing logged request (results are never stored, so
        # "show results" re-runs the same params) instead of appending a duplicate
        rerun_id = data.get('rerunOf')
        if rerun_id:
            entry = next((r for r in log if r['requestId'] == rerun_id), None)
            if entry and (entry.get('requestedBy') == payload['userId']
                          or entry.get('assignedTo') == payload['userId']
                          or has_permission(payload, 'view_match_history')):
                entry.update({'type': mtype, 'params': params, 'label': label,
                              'resultCount': len(results), 'blocked': blocked,
                              'updatedAt': datetime.now().isoformat()})
                save_match_requests(log)
                return jsonify({'success': True, 'type': mtype, 'label': label, 'results': results,
                                'resultCount': len(results), 'blocked': blocked, 'requestId': entry['requestId']})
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
        me = payload['userId']
        # ?status=active|archived|cancelled (new); legacy ?archived=true still works
        status = request.args.get('status')
        if status not in ('active', 'archived', 'cancelled'):
            status = 'archived' if request.args.get('archived') == 'true' else 'active'
        out = []
        for r in load_match_requests():
            # requests forwarded to me are mine to handle, even without view_match_history
            if not see_all and r.get('requestedBy') != me and r.get('assignedTo') != me:
                continue
            if (r.get('status') or 'active') != status:
                continue
            out.append(r)
        out.sort(key=lambda r: r.get('updatedAt') or r.get('createdAt', ''), reverse=True)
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

@app.route('/api/match-requests/<req_id>/status', methods=['PUT'])
def set_match_request_status(req_id):
    """Set a request's lifecycle status: active / archived / cancelled."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        new_status = (request.get_json() or {}).get('status')
        if new_status not in ('active', 'archived', 'cancelled'):
            return jsonify({'error': 'סטטוס לא חוקי'}), 400
        log = load_match_requests()
        entry = next((r for r in log if r['requestId'] == req_id), None)
        if not entry:
            return jsonify({'error': 'בקשה לא נמצאה'}), 404
        me = payload['userId']
        if not (has_permission(payload, 'manage_match_archive')
                or entry.get('requestedBy') == me or entry.get('assignedTo') == me):
            return jsonify({'error': 'אין הרשאה'}), 403
        entry['status'] = new_status
        entry['updatedAt'] = datetime.now().isoformat()
        save_match_requests(log)
        return jsonify({'success': True, 'status': new_status})
    except Exception as e:
        print(f'Set match request status error: {e}')
        return jsonify({'error': 'שגיאה בעדכון בקשה'}), 500

@app.route('/api/match-requests/<req_id>/assign', methods=['PUT'])
def assign_match_request(req_id):
    """Forward a match request to another user's care (or clear with toUserId=null)."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not _is_staff_type(payload.get('userType')):
            return jsonify({'error': 'רק בעל תפקיד יכול להעביר בקשה'}), 403
        log = load_match_requests()
        entry = next((r for r in log if r['requestId'] == req_id), None)
        if not entry:
            return jsonify({'error': 'בקשה לא נמצאה'}), 404
        me = payload['userId']
        if not (has_permission(payload, 'manage_match_archive')
                or entry.get('requestedBy') == me or entry.get('assignedTo') == me):
            return jsonify({'error': 'אין הרשאה'}), 403
        to_user_id = (request.get_json() or {}).get('toUserId') or None
        if to_user_id:
            to_user = next((u for u in load_users() if u['userId'] == to_user_id), None)
            if not to_user:
                return jsonify({'error': 'משתמש היעד לא נמצא'}), 404
            entry['assignedTo'], entry['assignedToName'] = to_user_id, _pa_user_name(to_user)
        else:
            entry['assignedTo'] = entry['assignedToName'] = None
        entry['updatedAt'] = datetime.now().isoformat()
        save_match_requests(log)
        return jsonify({'success': True, 'assignedTo': entry['assignedTo'],
                        'assignedToName': entry['assignedToName']})
    except Exception as e:
        print(f'Assign match request error: {e}')
        return jsonify({'error': 'שגיאה בהעברת בקשה'}), 500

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
        now = datetime.now().isoformat()
        a['status'] = 'approved'; a['approvedBy'] = payload['userId']; a['updatedAt'] = now
        # Single owner per candidate: approving this assignment transfers ownership —
        # any other approved assignment for the same candidate is superseded.
        for other in assignments:
            if other is not a and other.get('candidateId') == a['candidateId'] and other.get('status') == 'approved':
                other['status'] = 'reassigned'; other['updatedAt'] = now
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

# ---- Messages to management: threaded correspondence with forwarding ----
# A message opens a THREAD. Staff can reply to the sender, reply to anyone in the
# chain, or FORWARD the thread to any user (senior, colleague, or a plain user) for
# help/decision. assignedTo = whose attention the thread currently awaits
# (None + open = general pool for the admins). participants = everyone ever involved.

def _is_staff_type(user_type):
    """Any managerial role above candidate/recommender/parent (per spec)."""
    return user_type not in ('candidate', 'recommender', 'parent', 'companion')

def _normalize_admin_message(m):
    """Backward compatibility: old flat records grow the threading fields."""
    m.setdefault('assignedTo', None)
    m.setdefault('assignedToName', None)
    m.setdefault('participants', [m.get('fromUserId')])
    m.setdefault('replies', [])
    m.setdefault('updatedAt', m.get('createdAt'))
    return m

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
        now = datetime.now().isoformat()
        entry = {
            'messageId': 'msg_' + uuid4().hex[:10],
            'fromUserId': payload['userId'], 'fromName': payload.get('username', ''),
            'kind': data.get('kind', 'contact'), 'subject': (data.get('subject') or '').strip(),
            'body': data['body'].strip(), 'status': 'open', 'createdAt': now,
            'assignedTo': None, 'assignedToName': None,
            'participants': [payload['userId']], 'replies': [], 'updatedAt': now,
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
        me = payload['userId']
        is_admin = payload.get('userType') in ('main_admin', 'admin')
        is_staff = _is_staff_type(payload.get('userType'))
        out = []
        for m in load_admin_messages():
            m = _normalize_admin_message(m)
            if is_admin or m.get('fromUserId') == me or me in (m.get('participants') or []) \
               or m.get('assignedTo') == me:
                out.append(m)
        out.sort(key=lambda m: m.get('updatedAt') or m.get('createdAt', ''), reverse=True)
        # how many threads await THIS user's response (assigned to them, or — for
        # admins — sitting unassigned in the pool); drives the home-tile badge
        attention = sum(1 for m in out if m.get('status') == 'open'
                        and (m.get('assignedTo') == me or (is_admin and not m.get('assignedTo'))))
        return jsonify({'messages': out, 'isAdmin': is_admin, 'isStaff': is_staff,
                        'attentionCount': attention if is_staff else 0})
    except Exception as e:
        print(f'List admin messages error: {e}')
        return jsonify({'error': 'שגיאה בשליפת פניות'}), 500

@app.route('/api/admin-messages/<mid>/reply', methods=['POST'])
def reply_admin_message(mid):
    """Add a reply to a thread, or forward it to another user for handling.
    Body: {body, toUserId?, action: 'reply'|'forward'}.
    Routing: forward -> awaits toUserId; reply to the original sender -> back to the
    pool (answered); reply to someone else in the chain -> awaits them; a reply from
    the original sender reopens the thread and returns it to the last responder."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        me = payload['userId']
        me_type = payload.get('userType')
        is_admin = me_type in ('main_admin', 'admin')
        is_staff = _is_staff_type(me_type)
        msgs = load_admin_messages()
        m = next((x for x in msgs if x['messageId'] == mid), None)
        if not m:
            return jsonify({'error': 'פנייה לא נמצאה'}), 404
        _normalize_admin_message(m)
        if not (is_admin or m['fromUserId'] == me or me in m['participants'] or m['assignedTo'] == me):
            return jsonify({'error': 'אין לך גישה לפנייה זו'}), 403

        data = request.get_json() or {}
        action = 'forward' if data.get('action') == 'forward' else 'reply'
        body = (data.get('body') or '').strip()
        to_user_id = data.get('toUserId') or None
        if action == 'forward' and not (is_staff or is_admin):
            return jsonify({'error': 'רק בעל תפקיד יכול להעביר פנייה'}), 403
        if action == 'forward' and not to_user_id:
            return jsonify({'error': 'יש לבחור למי להעביר'}), 400
        if action == 'reply' and not body:
            return jsonify({'error': 'חובה למלא תוכן'}), 400

        to_name = None
        if to_user_id:
            to_user = next((u for u in load_users() if u['userId'] == to_user_id), None)
            if not to_user:
                return jsonify({'error': 'משתמש היעד לא נמצא'}), 404
            to_name = _pa_user_name(to_user)

        now = datetime.now().isoformat()
        is_sender = (m['fromUserId'] == me)
        m['replies'].append({
            'replyId': 'rp_' + uuid4().hex[:8],
            'fromUserId': me, 'fromName': payload.get('username', ''),
            'toUserId': to_user_id, 'toName': to_name,
            'body': body, 'action': action, 'at': now,
        })
        for uid in (me, to_user_id):
            if uid and uid not in m['participants']:
                m['participants'].append(uid)

        if action == 'forward':
            m['assignedTo'], m['assignedToName'] = to_user_id, to_name
        elif to_user_id:
            # an answer delivered to the original sender leaves no one "owing" a reply
            if to_user_id == m['fromUserId']:
                m['assignedTo'] = m['assignedToName'] = None
            else:
                m['assignedTo'], m['assignedToName'] = to_user_id, to_name
        elif is_sender:
            # requester replied: return the thread to the last person who responded
            last = next((r for r in reversed(m['replies'][:-1]) if r['fromUserId'] != me), None)
            m['assignedTo'] = last['fromUserId'] if last else None
            m['assignedToName'] = last['fromName'] if last else None
        else:
            m['assignedTo'] = m['assignedToName'] = None   # staff answered the thread

        if is_sender:
            m['status'] = 'open'                            # requester activity reopens
        m['updatedAt'] = now
        save_admin_messages(msgs)
        return jsonify({'success': True, 'item': m})
    except Exception as e:
        print(f'Reply admin message error: {e}')
        return jsonify({'error': 'שגיאה בשליחת תשובה'}), 500

@app.route('/api/admin-messages/<mid>/handled', methods=['PUT'])
def handle_admin_message(mid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        me = payload['userId']
        me_type = payload.get('userType')
        msgs = load_admin_messages()
        m = next((x for x in msgs if x['messageId'] == mid), None)
        if not m:
            return jsonify({'error': 'פנייה לא נמצאה'}), 404
        _normalize_admin_message(m)
        is_admin = me_type in ('main_admin', 'admin')
        involved_staff = _is_staff_type(me_type) and (m['assignedTo'] == me or me in m['participants'])
        if not (is_admin or involved_staff):
            return jsonify({'error': 'אין הרשאה'}), 403
        m['status'] = 'handled' if m.get('status') == 'open' else 'open'
        m['updatedAt'] = datetime.now().isoformat()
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
        comms = load_communities()
        # The questionnaire config (incl. the forbidden-question list and flow) is a
        # staff-level detail — strip it for everyone else (candidates only ever need
        # community names; their questionnaire is filtered server-side anyway).
        if not (payload.get('userType') in ('main_admin', 'admin')
                or has_permission(payload, 'manage_community')
                or has_permission(payload, 'view_questionnaire_alerts')):
            comms = [{k: v for k, v in c.items() if k != 'questionnaire'} for c in comms]
        return jsonify({'communities': comms})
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

# ==================== COMMUNITY QUESTIONNAIRES + FORBIDDEN-QUESTION ALERTS ====================
# A community may define its own questionnaire (top-level 'questionnaire' key on the
# community object — deliberately outside 'settings', which the general PUT rebuilds):
#   {mode: 'standard'|'custom', questionIds: [...], forbiddenQuestions: [...],
#    flow: {startQuestionId, nodes}}
# - standard: the global questionnaire minus forbiddenQuestions.
# - custom:   only questionIds (minus forbiddenQuestions), ordered/branched by the
#             community's own flow.
# Forbidden questions are never served to the community's candidates. The serving
# endpoints (/api/questions, /api/questionnaire/flow) rewrite every flow pointer that
# lands on a removed question so the candidate silently skips it; when a saved answer
# would — in the STANDARD flow — have led to a forbidden question, a questionnaire
# alert is created so the admin can consider moving the candidate to a regular track.

def _normalized_qconfig(comm):
    cfg = (comm or {}).get('questionnaire') or {}
    flow = cfg.get('flow') or {}
    return {
        'mode': cfg.get('mode') if cfg.get('mode') in ('standard', 'custom') else 'standard',
        'questionIds': [q for q in (cfg.get('questionIds') or []) if isinstance(q, str)],
        'forbiddenQuestions': [q for q in (cfg.get('forbiddenQuestions') or []) if isinstance(q, str)],
        'flow': {'startQuestionId': flow.get('startQuestionId'), 'nodes': flow.get('nodes') or {}},
    }

def _user_community_qconfig(user_id):
    """Resolve a user's community and its questionnaire config: (community, config).
    config is None when the user has no community or the community has no config."""
    u = next((x for x in load_users() if x['userId'] == user_id), None)
    cid = u.get('communityId') if u else None
    if not cid:
        return None, None
    comm = next((c for c in load_communities() if c['id'] == cid), None)
    if not comm or not comm.get('questionnaire'):
        return comm, None
    return comm, _normalized_qconfig(comm)

def _served_questions_for(questions, cfg):
    """The questions a community candidate actually receives (global order preserved).
    Custom mode with an empty include-list behaves like standard, so a half-configured
    community never gets an empty questionnaire."""
    if not cfg:
        return questions
    forbidden = set(cfg['forbiddenQuestions'])
    if cfg['mode'] == 'custom' and cfg['questionIds']:
        included = set(cfg['questionIds'])
        return [q for q in questions if q['questionId'] in included and q['questionId'] not in forbidden]
    return [q for q in questions if q['questionId'] not in forbidden]

def _resolve_flow_next(node, answer):
    """Server-side mirror of the client's computeNextId flow-node step: exact-string
    branch match first, then defaultNext. Returns the next questionId, '' for an
    explicit end, or None when the node doesn't decide (client falls back to linear
    order). Distinguishing '' from None mirrors the client's defaultNext semantics."""
    if not node:
        return None
    for b in (node.get('branches') or []):
        if b.get('answer') == answer:
            return b.get('next') or ''
    if 'defaultNext' in node:
        return node.get('defaultNext') or ''
    return None

def _effective_flow_for(cfg, questions):
    """The flow served to a community candidate: the community's own flow (custom
    mode) or the global one, with every pointer that lands on a non-served question
    redirected forward — so the candidate skips it without the questionnaire ending
    prematurely (the client treats a pointer to an unknown question as completion)."""
    base = cfg['flow'] if (cfg and cfg['mode'] == 'custom') else load_questionnaire_flow()
    if not cfg:
        return base
    served = {q['questionId'] for q in _served_questions_for(questions, cfg)}
    nodes = base.get('nodes') or {}
    # The walk must stay within one language: the client's questionMap holds only the
    # UI language's questions (/api/questions?language=X), so a rewritten pointer that
    # crosses languages would name an unknown question — which the client treats as
    # end-of-questionnaire (silent early submit). Successors are therefore looked up
    # in the per-language order, and the walk only stops on a served SAME-language question.
    lang_of = {q['questionId']: q.get('language', 'he') for q in questions}
    ids_by_lang = {}
    for q in questions:
        ids_by_lang.setdefault(q.get('language', 'he'), []).append(q['questionId'])

    def skip_forward(qid):
        """Where a pointer to a skipped question really leads: follow that question's
        own next (or its linear successor in the same language) until reaching a
        served same-language question or the end."""
        lang = lang_of.get(qid, 'he')
        linear = ids_by_lang.get(lang, [])
        seen = set()
        while qid and not (qid in served and lang_of.get(qid, 'he') == lang):
            if qid in seen:
                return ''                              # defensive: cycle among skipped questions
            seen.add(qid)
            node = nodes.get(qid)
            if node and 'defaultNext' in node:
                qid = node.get('defaultNext') or ''
            else:
                try:
                    i = linear.index(qid)
                except ValueError:
                    return ''                          # hopped outside the language — end
                qid = linear[i + 1] if i + 1 < len(linear) else ''
        return qid or ''

    def redirect(p):
        if not p:
            return p                                   # None/'' keep their end-semantics
        return p if p in served else skip_forward(p)

    out_nodes = {}
    for qid, node in nodes.items():
        if qid not in served or not isinstance(node, dict):
            continue
        n2 = dict(node)
        if 'defaultNext' in n2:
            n2['defaultNext'] = redirect(n2.get('defaultNext'))
        n2['branches'] = [dict(b, next=redirect(b.get('next'))) for b in (node.get('branches') or []) if isinstance(b, dict)]
        out_nodes[qid] = n2
    return {'startQuestionId': redirect(base.get('startQuestionId')) or None, 'nodes': out_nodes}

def _create_forbidden_question_alerts(user_id, answers):
    """Called after questionnaire answers are saved. For every answer that would —
    in the STANDARD flow — have led to a question the candidate's community forbids,
    record an alert for the admins (one per user+forbidden question). Alerts must
    never break the questionnaire save, so everything is wrapped."""
    try:
        comm, cfg = _user_community_qconfig(user_id)
        if not cfg or not cfg['forbiddenQuestions']:
            return
        forbidden = set(cfg['forbiddenQuestions'])
        nodes = (load_questionnaire_flow() or {}).get('nodes') or {}
        alerts = load_questionnaire_alerts()
        # dedup includes the community: a candidate who moved to another community
        # can still raise a fresh alert visible to the NEW community's staff
        existing = {(a.get('userId'), a.get('forbiddenQuestionId'), a.get('communityId')) for a in alerts}
        q_by_id = None
        user = cand = None
        added = False
        for qid, ans in (answers or {}).items():
            nxt = _resolve_flow_next(nodes.get(qid), ans)
            if not nxt or nxt not in forbidden or (user_id, nxt, comm['id']) in existing:
                continue
            if q_by_id is None:                        # lazy — most saves create no alert
                q_by_id = {q['questionId']: q for q in load_questions()}
                user = next((u for u in load_users() if u['userId'] == user_id), None)
                cand = next((c for c in load_candidates() if c.get('userId') == user_id), None)
            profile = (user or {}).get('profile') or {}
            display = ' '.join(filter(None, [profile.get('firstName'), profile.get('lastName')])).strip() \
                      or (user or {}).get('username') or ''
            alerts.append({
                'alertId': 'qa_' + uuid4().hex[:10],
                'candidateId': (cand or {}).get('candidateId'),
                'userId': user_id,
                'userName': display,
                'communityId': comm['id'],
                'communityName': comm.get('name', ''),
                'triggerQuestionId': qid,
                'triggerQuestionText': (q_by_id.get(qid) or {}).get('text', ''),
                'triggerAnswer': ans,
                'forbiddenQuestionId': nxt,
                'forbiddenQuestionText': (q_by_id.get(nxt) or {}).get('text', ''),
                'status': 'open',
                'createdAt': datetime.now().isoformat(),
                'handledBy': None, 'handledByName': None, 'handledAt': None,
            })
            existing.add((user_id, nxt, comm['id']))
            added = True
        if added:
            save_questionnaire_alerts(alerts)
            print(f'🔔 Forbidden-question alert(s) created for user {user_id}')
    except Exception as e:
        print(f'Forbidden-question alert error: {e}')

@app.route('/api/communities/<cid>/questionnaire', methods=['PUT'])
def set_community_questionnaire(cid):
    """Save a community's questionnaire config (mode + included/forbidden questions + flow)."""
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
        known = {q['questionId'] for q in load_questions()}
        flow = data.get('flow') or {}
        cfg = {
            'mode': data.get('mode') if data.get('mode') in ('standard', 'custom') else 'standard',
            'questionIds': [q for q in (data.get('questionIds') or []) if q in known],
            'forbiddenQuestions': [q for q in (data.get('forbiddenQuestions') or []) if q in known],
            'flow': {'startQuestionId': flow.get('startQuestionId'), 'nodes': flow.get('nodes') or {}},
        }
        c['questionnaire'] = cfg
        save_communities(comms)
        return jsonify({'success': True, 'message': 'שאלון הקהילה נשמר', 'questionnaire': cfg})
    except Exception as e:
        print(f'Set community questionnaire error: {e}')
        return jsonify({'error': 'שגיאה בשמירת שאלון הקהילה'}), 500

@app.route('/api/questionnaire-alerts', methods=['GET'])
def list_questionnaire_alerts_route():
    """Forbidden-question alerts. main_admin/admin see all; community-scoped staff
    see only their own community's alerts."""
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'view_questionnaire_alerts'):
            return jsonify({'error': 'אין לך הרשאה לצפות בהתראות שאלון'}), 403
        alerts = load_questionnaire_alerts()
        if payload.get('userType') not in ('main_admin', 'admin'):
            me = next((u for u in load_users() if u['userId'] == payload['userId']), None)
            my_cid = (me or {}).get('communityId')
            alerts = [a for a in alerts if my_cid and a.get('communityId') == my_cid]
        alerts = sorted(alerts, key=lambda a: a.get('createdAt') or '', reverse=True)
        return jsonify({'alerts': alerts,
                        'openCount': sum(1 for a in alerts if a.get('status') == 'open')})
    except Exception as e:
        print(f'List questionnaire alerts error: {e}')
        return jsonify({'error': 'שגיאה בשליפת התראות'}), 500

@app.route('/api/questionnaire-alerts/<aid>/handled', methods=['PUT'])
def toggle_questionnaire_alert_route(aid):
    try:
        payload = verify_token(request)
        if not payload:
            return jsonify({'error': 'אין הרשאה'}), 401
        if not has_permission(payload, 'view_questionnaire_alerts'):
            return jsonify({'error': 'אין לך הרשאה לטפל בהתראות שאלון'}), 403
        alerts = load_questionnaire_alerts()
        a = next((x for x in alerts if x.get('alertId') == aid), None)
        if not a:
            return jsonify({'error': 'התראה לא נמצאה'}), 404
        # same community scoping as the list endpoint: community staff may only
        # handle their own community's alerts
        if payload.get('userType') not in ('main_admin', 'admin'):
            me = next((u for u in load_users() if u['userId'] == payload['userId']), None)
            my_cid = (me or {}).get('communityId')
            if not my_cid or a.get('communityId') != my_cid:
                return jsonify({'error': 'אין לך הרשאה לטפל בהתראה זו'}), 403
        if a.get('status') == 'open':
            a['status'] = 'handled'
            a['handledBy'] = payload['userId']
            a['handledByName'] = payload.get('username', '')
            a['handledAt'] = datetime.now().isoformat()
        else:
            a['status'] = 'open'
            a['handledBy'] = a['handledByName'] = a['handledAt'] = None
        save_questionnaire_alerts(alerts)
        return jsonify({'success': True, 'status': a['status']})
    except Exception as e:
        print(f'Toggle questionnaire alert error: {e}')
        return jsonify({'error': 'שגיאה בעדכון התראה'}), 500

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
    # migrate_json_to_db() and initialize_default_users() already ran at import
    # time (module level), so they don't need to be repeated here.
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
