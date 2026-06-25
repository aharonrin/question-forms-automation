"""
SQLite persistence layer.
Exposes the same load_X() / save_X() functions as the old JSON approach,
so server.py can import from here with minimal changes.

Each collection is stored as a single JSON blob in a key-value table,
which keeps the migration simple while eliminating the race conditions
and file-corruption issues that plagued the pure-JSON approach.
"""
import sqlite3
import json
import os
import threading

DATA_DIR = os.environ.get('DATA_DIR', 'data')
DB_FILE  = os.path.join(DATA_DIR, 'shiduchim.db')

_local = threading.local()   # one connection per thread (Flask dev server is multi-threaded)

def _get_conn():
    if not hasattr(_local, 'conn') or _local.conn is None:
        os.makedirs(DATA_DIR, exist_ok=True)
        conn = sqlite3.connect(DB_FILE, check_same_thread=False)
        conn.execute("PRAGMA journal_mode=WAL")   # safe for concurrent reads
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS store (
                key   TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
        """)
        conn.commit()
        _local.conn = conn
    return _local.conn

def _load(key: str, default):
    try:
        conn = _get_conn()
        row = conn.execute("SELECT value FROM store WHERE key=?", (key,)).fetchone()
        if row:
            return json.loads(row[0])
    except Exception as e:
        print(f"[db] load error for {key}: {e}")
    return default

def _save(key: str, value):
    try:
        conn = _get_conn()
        conn.execute(
            "INSERT INTO store(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, json.dumps(value, ensure_ascii=False))
        )
        conn.commit()
    except Exception as e:
        print(f"[db] save error for {key}: {e}")

# ──────────────────────────────────────────────
#  Public API  –  mirrors the old JSON functions
# ──────────────────────────────────────────────

def load_users():                       return _load('users', [])
def save_users(v):                      _save('users', v)

def load_questions():                   return _load('questions', [])
def save_questions(v):                  _save('questions', v)

def load_categories():                  return _load('categories', [])
def save_categories(v):                 _save('categories', v)

def load_candidates():                  return _load('candidates', [])
def save_candidates(v):                 _save('candidates', v)

def load_matches():                     return _load('matches', [])
def save_matches(v):                    _save('matches', v)

def load_candidate_default_permissions():
    return _load('candidate_permissions', [
        'fill_questionnaire', 'edit_own_profile', 'view_offers', 'respond_to_offers'
    ])
def save_candidate_default_permissions(v): _save('candidate_permissions', v)

def load_field_visibility_defaults():   return _load('field_visibility', {})
def save_field_visibility_defaults(v):  _save('field_visibility', v)

def load_uploads_meta():                return _load('uploads_meta', [])
def save_uploads_meta(v):               _save('uploads_meta', v)


# ──────────────────────────────────────────────
#  Permissions registry  (data-driven, user-editable)
# ──────────────────────────────────────────────
#  Each permission: {key, label, category, protected}
#  protected=True  → referenced directly by code; cannot be deleted via the UI.
#  protected=False → planning/placeholder permission; the admin may add/remove freely.

PERMISSION_CATEGORIES = {
    'users':           'מערכת משתמשים',
    'question_builder':'מכין השאלות',
    'questionnaire':   'שאלון',
    'recommendations': 'המלצות והערות',
    'matching':        'התאמות',
    'candidates':      'מועמדים וסטטוסים',
    'security':        'אבטחה והרשאות-על',
    'general':         'כללי',
}

def _perm(key, label, category, protected=False):
    return {'key': key, 'label': label, 'category': category, 'protected': protected}

DEFAULT_PERMISSIONS = [
    # ---- existing 30 (protected: referenced by code) ----
    _perm('create_user',              'יצירת משתמש',                 'users', True),
    _perm('edit_user_info',           'עריכת פרטי משתמש',            'users', True),
    _perm('approve_user_info',        'אישור פרטי משתמש',            'users', True),
    _perm('upload_files',             'העלאת קבצים',                 'users', True),
    _perm('view_public_profile',      'צפייה בפרופיל ציבורי',        'users', True),
    _perm('view_private_profile',     'צפייה בפרופיל פרטי',          'users', True),
    _perm('view_medical_data',        'צפייה בנתונים רפואיים',       'users', True),
    _perm('manage_file_permissions',  'ניהול הרשאות קבצים',          'users', True),
    _perm('add_question',             'הוספת שאלות',                 'question_builder', True),
    _perm('approve_question',         'אישור שאלות',                 'question_builder', True),
    _perm('add_categories',           'הוספת קטגוריות',              'question_builder', True),
    _perm('approve_categories',       'אישור קטגוריות',              'question_builder', True),
    _perm('view_candidate_answers',   'צפייה בתשובות מועמד',         'questionnaire', True),
    _perm('add_recommendation',       'הוספת המלצה',                 'recommendations', True),
    _perm('approve_recommendation',   'אישור המלצה',                 'recommendations', True),
    _perm('add_note',                 'הוספת הערה',                  'recommendations', True),
    _perm('approve_note',             'אישור הערה',                  'recommendations', True),
    _perm('approve_note_to_candidate','אישור הערה למועמד',           'recommendations', True),
    _perm('view_other_users_notes',   'צפייה בהערות משתמשים',        'recommendations', True),
    _perm('request_private_match',    'בקשת התאמה פרטית',            'matching', True),
    _perm('request_group_match',      'בקשת התאמה קבוצתית',          'matching', True),
    _perm('send_offers',              'שליחת הצעות',                 'matching', True),
    _perm('add_candidate',            'הוספת מועמד',                 'candidates', True),
    _perm('approve_candidate_status', 'אישור סטטוס מועמד',           'candidates', True),
    _perm('change_candidate_status',  'שינוי סטטוס מועמד',           'candidates', True),
    _perm('search_relatives',         'חיפוש קרובי משפחה',           'candidates', True),
    _perm('mark_forbidden_marriage',  'סימון כפסול חיתון',           'candidates', True),
    _perm('unmark_forbidden_marriage','ביטול סימון כפסול חיתון',      'candidates', True),
    _perm('change_password',          'שינוי סיסמא',                 'general', True),
    _perm('view_action_history',      'צפייה בהיסטוריה',             'general', True),

    # ---- new, from requirements parts 1–3 (not yet referenced in code → deletable) ----
    # part 1 — users
    _perm('change_user_status',       'קביעת/שינוי סטטוס משתמש',     'users'),
    _perm('search_users',             'חיפוש משתמש',                 'users'),
    _perm('manage_user_groups',       'ניהול קבוצת משתמשים',         'users'),
    _perm('manage_user_types',        'ניהול סוגי משתמש',            'users'),
    _perm('manage_required_fields',   'ניהול שדות חובה לכל סוג משתמש','users'),
    _perm('assign_user_permissions',  'הקצאת הרשאות למשתמש/סוג',      'users'),
    _perm('mark_medical_file',        'סימון משתמש כתיק רפואי',       'users'),
    _perm('mark_rabbinical',          'סימון כמועמד רבני',           'users'),
    # part 2 — question builder
    _perm('access_question_builder',  'גישה למכין השאלות',           'question_builder'),
    _perm('edit_question',            'עריכת שאלה',                  'question_builder'),
    _perm('delete_question',          'מחיקת שאלה',                  'question_builder'),
    _perm('search_questions',         'חיפוש שאלות',                 'question_builder'),
    _perm('edit_category',            'עריכת קטגוריה',               'question_builder'),
    _perm('delete_category',          'מחיקת קטגוריה',               'question_builder'),
    _perm('manage_answer_types',      'ניהול סוגי תשובה',            'question_builder'),
    _perm('manage_question_fields',   'ניהול שדות שאלה מותאמים',      'question_builder'),
    _perm('manage_qb_permissions',    'ניהול הרשאות מכין השאלות',     'question_builder'),
    # part 3 — questionnaire
    _perm('edit_questionnaire_flow',  'עריכת סדר/הסתעפות השאלון',     'questionnaire'),
    _perm('manage_questionnaire_categories','ניהול קטגוריות דירוג בשאלון','questionnaire'),
    _perm('fill_questionnaire',       'מילוי השאלון',                'questionnaire'),
    _perm('rate_importance',          'דירוג חשיבות מצד הנשאל',       'questionnaire'),
    _perm('view_question_attachments','צפייה בקבצים מצורפים לשאלה',   'questionnaire'),
    _perm('set_answer_visibility',    'סימון נראות תשובה',           'questionnaire'),
    _perm('manage_questionnaire_permissions','ניהול הרשאות השאלון',   'questionnaire'),
    # security / cross-cutting
    _perm('export_data',              'הוצאת מידע מהמערכת',           'security'),
    _perm('export_via_email',         'הוצאת מידע — מייל',            'security'),
    _perm('export_via_print',         'הוצאת מידע — הדפסה',           'security'),
    _perm('export_via_file',          'הוצאת מידע — קובץ/USB',        'security'),
    _perm('export_via_messaging',     'הוצאת מידע — הודעות (וואטסאפ)','security'),
    _perm('manage_export_permissions','ניהול הרשאות הוצאת מידע',      'security'),
    _perm('manage_visibility_groups', 'ניהול קבוצות נראות',          'security'),
    _perm('add_permission_types',     'הוספת סוגי הרשאות',           'security'),
    _perm('manage_system_parts',      'הוספת חלקים למערכת',          'security'),
]

def load_permissions():                 return _load('permissions', DEFAULT_PERMISSIONS)
def save_permissions(v):                _save('permissions', v)

def ensure_permissions_seed():
    """Persist the default permission catalog on first run only.
    After that the catalog is user-editable and never overwritten."""
    conn = _get_conn()
    if not conn.execute("SELECT 1 FROM store WHERE key='permissions'").fetchone():
        _save('permissions', DEFAULT_PERMISSIONS)
        print(f"✅ Permissions catalog seeded ({len(DEFAULT_PERMISSIONS)} permissions)")


# ──────────────────────────────────────────────
#  Visibility groups  (named audiences, user-editable)
# ──────────────────────────────────────────────
#  Each group decides WHO — besides the content owner and the main admin
#  (who always have access) — may view content tagged with this group.
#  {id, name, description, everyone(bool), audienceTypes[userType...], audienceUsers[userId...], system(bool)}

DEFAULT_VISIBILITY_GROUPS = [
    {'id': 'vg_private',  'name': 'פרטי',          'description': 'רק המשתמש ומנהל המערכת הראשי',
     'everyone': False, 'audienceTypes': [],                                   'audienceUsers': [], 'system': True},
    {'id': 'vg_partial',  'name': 'ציבורי חלקי',    'description': 'המשתמש, המנהל, ושדכנים/מנהלים',
     'everyone': False, 'audienceTypes': ['admin', 'matchmaker', 'medical_matchmaker'], 'audienceUsers': [], 'system': True},
    {'id': 'vg_public',   'name': 'ציבורי מלא',     'description': 'גלוי לכל המשתמשים',
     'everyone': True,  'audienceTypes': [],                                   'audienceUsers': [], 'system': True},
]

def load_visibility_groups():           return _load('visibility_groups', DEFAULT_VISIBILITY_GROUPS)
def save_visibility_groups(v):          _save('visibility_groups', v)

def ensure_visibility_groups_seed():
    conn = _get_conn()
    if not conn.execute("SELECT 1 FROM store WHERE key='visibility_groups'").fetchone():
        _save('visibility_groups', DEFAULT_VISIBILITY_GROUPS)
        print(f"✅ Visibility groups seeded ({len(DEFAULT_VISIBILITY_GROUPS)} groups)")


# ──────────────────────────────────────────────
#  One-time migration from existing JSON files
# ──────────────────────────────────────────────

def migrate_json_to_db():
    """
    Call once at startup.  Reads legacy JSON files and imports them into SQLite
    only when the SQLite key does not yet exist (so re-running is safe).
    """
    import glob

    mapping = {
        'users':                  os.path.join(DATA_DIR, 'users.json'),
        'questions':              os.path.join(DATA_DIR, 'questions.json'),
        'categories':             os.path.join(DATA_DIR, 'categories.json'),
        'candidates':             os.path.join(DATA_DIR, 'candidates.json'),
        'matches':                os.path.join(DATA_DIR, 'matches.json'),
        'uploads_meta':           os.path.join(DATA_DIR, 'uploads_meta.json'),
    }

    conn = _get_conn()
    migrated = []

    for key, path in mapping.items():
        existing = conn.execute("SELECT value FROM store WHERE key=?", (key,)).fetchone()
        if existing:
            continue  # already imported
        if not os.path.exists(path):
            continue
        try:
            with open(path, 'r', encoding='utf-8') as f:
                data = json.load(f)
            _save(key, data)
            migrated.append(key)
        except Exception as e:
            print(f"[db] migration failed for {key}: {e}")

    # candidate_permissions
    cp_path = os.path.join(DATA_DIR, 'candidate_permissions.json')
    if not conn.execute("SELECT 1 FROM store WHERE key='candidate_permissions'").fetchone():
        if os.path.exists(cp_path):
            try:
                with open(cp_path, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                perms = data if isinstance(data, list) else data.get('permissions', [])
                _save('candidate_permissions', perms)
                migrated.append('candidate_permissions')
            except Exception as e:
                print(f"[db] migration failed for candidate_permissions: {e}")

    # field_visibility
    fv_path = os.path.join(DATA_DIR, 'field_visibility.json')
    if not conn.execute("SELECT 1 FROM store WHERE key='field_visibility'").fetchone():
        if os.path.exists(fv_path):
            try:
                with open(fv_path, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                defaults = data.get('default', data) if isinstance(data, dict) else {}
                _save('field_visibility', defaults)
                migrated.append('field_visibility')
            except Exception as e:
                print(f"[db] migration failed for field_visibility: {e}")

    if migrated:
        print(f"✅ SQLite migration: imported {migrated}")
    else:
        print("✅ SQLite: no migration needed (already up to date)")
