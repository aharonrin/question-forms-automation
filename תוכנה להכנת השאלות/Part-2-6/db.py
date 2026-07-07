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

# Default to an absolute path next to this file, NOT the process CWD —
# starting the server from a different directory must never silently
# switch to a different (empty) database. Railway overrides with DATA_DIR=/data.
_BASE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get('DATA_DIR') or os.path.join(_BASE, 'data')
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

# Profile field keys that user 1 marks as mandatory. While any of these is empty
# on a user's profile, the first-login wizard re-appears for that user. Default: none.
def load_required_user_fields():        return _load('required_user_fields', [])
def save_required_user_fields(v):       _save('required_user_fields', v)

# Recommendations (part 4). Each: {recommendationId, recommendedName, recommendedUserId,
# recommenderUserId, recommenderName, recommenderDetails, relationship, topic, content, notes,
# visibility{everyone,audienceTypes,audienceUsers}, editors[], status(draft|pending|published|archived),
# publishTiming(immediate|future|limited), publishStart, publishEnd, duration(forever|period),
# reliabilityRating, ratedBy, createdBy, createdAt, updatedAt}
def load_recommendations():             return _load('recommendations', [])
def save_recommendations(v):            _save('recommendations', v)

# Match-request log (part 5). Each: {requestId, type(individual|group|community|general),
# params, requestedBy, requestedByName, resultCount, createdAt, status(active|archived)}
def load_match_requests():              return _load('match_requests', [])
def save_match_requests(v):             _save('match_requests', v)

# Matchmaker desk (parts 6-7).
# Assignment: {assignmentId, candidateId, matchmakerId, status(requested|approved|rejected|
#   unassign_requested), requestedBy, approvedBy, createdAt, updatedAt,
#   interactions:[{at,by,byName,text}], ratings:{category:0-10}}
def load_assignments():                 return _load('assignments', [])
def save_assignments(v):                _save('assignments', v)

# Messages/suggestions sent to management. {messageId, fromUserId, fromName, kind, subject,
# body, status(open|handled), createdAt}
def load_admin_messages():              return _load('admin_messages', [])
def save_admin_messages(v):             _save('admin_messages', v)

# Profile-view access sharing (candidate "profile settings", part 6).
# Each: {id, ownerUserId, viewerUserId, status(granted|pending), createdBy, createdAt, decidedAt}
#  - grant:   owner lets a specific viewer see their profile (status=granted)
#  - request: viewer asks to see owner's profile (status=pending) -> owner/main_admin approves
def load_profile_access():              return _load('profile_access', [])
def save_profile_access(v):             _save('profile_access', v)

# Offers (candidate offers tab). An offer pairs two candidates and is created by a
# matchmaker. Each: {offerId, candidateAId, candidateBId, status, statusHistory:[
#   {status,by,byName,byRole,at,note}], pendingChange|None, createdBy, createdByName,
#   createdAt, updatedAt, notes}. Statuses: active / in_process / interested_check /
#   not_suitable / rejected / archived.
def load_offers():                      return _load('offers', [])
def save_offers(v):                     _save('offers', v)

# Global offer settings — default approver level for offer status changes.
def load_offer_settings():              return _load('offer_settings', {'defaultApproverLevel': 'matchmaker'})
def save_offer_settings(v):             _save('offer_settings', v)

# Categories a matchmaker rates each assigned candidate on (user 1 manages these).
def load_rating_categories():           return _load('rating_categories', ['התנהגות', 'יחס', 'אדיבות', 'הבנה'])
def save_rating_categories(v):          _save('rating_categories', v)

# Questionnaire flow (part 3): order + branching + priority levels.
# {startQuestionId, nodes:{questionId:{defaultNext, branches:[{answer,next}], priorityLevel, requireImportance}}}
def load_questionnaire_flow():          return _load('questionnaire_flow', {'startQuestionId': None, 'nodes': {}})
def save_questionnaire_flow(v):         _save('questionnaire_flow', v)

# Security (part 9): audit log of mutating actions + UI hardening settings.
def load_audit_log():                   return _load('audit_log', [])
def save_audit_log(v):                  _save('audit_log', v)
def load_security_settings():           return _load('security_settings', {'watermark': False, 'disableCopy': False, 'disableRightClick': False})
def save_security_settings(v):          _save('security_settings', v)

# Communities (+ rabbinical). Each: {id, name, description, kind(community|rabbinical),
# settings:{enabledParts[], matchingRule(community_first|community_only|global)}, createdBy, createdAt}
# A community may also carry a top-level 'questionnaire' config (kept OUTSIDE 'settings',
# which the general community PUT rebuilds): {mode(standard|custom), questionIds[],
# forbiddenQuestions[], flow:{startQuestionId, nodes}} — see server.py community-questionnaire section.
def load_communities():                 return _load('communities', [])
def save_communities(v):                _save('communities', v)

# Forbidden-question alerts: created server-side when a community candidate's answer
# would — in the standard questionnaire flow — have led to a question the community
# forbids. The admin reviews these to decide whether the candidate belongs in a
# different (regular) track. Each: {alertId, candidateId, userId, userName,
# communityId, communityName, triggerQuestionId, triggerQuestionText, triggerAnswer,
# forbiddenQuestionId, forbiddenQuestionText, status(open|handled), createdAt,
# handledBy, handledByName, handledAt}
def load_questionnaire_alerts():        return _load('questionnaire_alerts', [])
def save_questionnaire_alerts(v):       _save('questionnaire_alerts', v)

# UI text overrides (admin "wording edit mode"). Per-language map that the
# frontend i18n layer consults before its built-in dictionary, so the main
# admin can correct any label/message live without code changes.
# Shape: {"he": {key: text, ...}, "en": {...}, "yi": {...}}
def load_ui_overrides():                return _load('ui_overrides', {})
def save_ui_overrides(v):               _save('ui_overrides', v)

# Dynamic profile-field schema (admin "field editor", part 2). An ordered list of
# field definitions that drives the first-login wizard and the profile tab. Core
# fields are protected=True (referenced by code/matching — cannot be deleted or
# retyped, but can be relabeled/reordered/regrouped). Custom fields the admin
# adds have protected=False. Labels use labelKey (i18n) for seeded fields, or a
# literal `label` for custom ones. Groups: personal | contact | address | custom.
DEFAULT_PROFILE_FIELDS = [
    # --- personal ---
    {'key': 'titleBefore', 'labelKey': 'pf_titleBefore', 'type': 'select', 'group': 'personal', 'required': False, 'protected': True,
     'options': ['הבה"ח', "הב'", 'הרב', 'הרה"ג', 'הרה"צ', 'האדמו"ר', 'הר"ר', 'מר', "גב'"]},
    {'key': 'titleAfter', 'labelKey': 'pf_titleAfter', 'type': 'select', 'group': 'personal', 'required': False, 'protected': True,
     'options': ['ני"ו', 'הי"ו', 'שליט"א', 'ז"ל', 'זצ"ל']},
    {'key': 'firstName', 'labelKey': 'pf_firstName', 'type': 'text', 'group': 'personal', 'required': False, 'protected': True},
    {'key': 'lastName', 'labelKey': 'pf_lastName', 'type': 'text', 'group': 'personal', 'required': False, 'protected': True},
    {'key': 'fatherName', 'labelKey': 'pf_fatherName', 'type': 'text', 'group': 'personal', 'required': False, 'protected': True},
    {'key': 'motherName', 'labelKey': 'pf_motherName', 'type': 'text', 'group': 'personal', 'required': False, 'protected': True},
    {'key': 'motherMaidenName', 'labelKey': 'pf_motherMaidenName', 'type': 'text', 'group': 'personal', 'required': False, 'protected': True},
    {'key': 'occupation', 'labelKey': 'pf_occupation', 'type': 'text', 'group': 'personal', 'required': False, 'protected': True},
    {'key': 'gender', 'labelKey': 'pf_gender', 'type': 'select', 'group': 'personal', 'required': False, 'protected': True,
     'options': [{'value': 'male', 'labelKey': 'pf_male'}, {'value': 'female', 'labelKey': 'pf_female'}]},
    {'key': 'maritalStatus', 'labelKey': 'pf_maritalStatus', 'type': 'select', 'group': 'personal', 'required': False, 'protected': True,
     'options': [{'value': 'רווק/ה', 'labelKey': 'ms_single'}, {'value': 'גרוש/ה', 'labelKey': 'ms_divorced'},
                 {'value': 'אלמן/ה', 'labelKey': 'ms_widowed'}, {'value': 'פרוד/ה', 'labelKey': 'ms_separated'},
                 {'value': 'נשוי/ה', 'labelKey': 'ms_married'}]},
    # --- contact ---
    {'key': 'homePhone', 'labelKey': 'phone', 'type': 'tel', 'group': 'contact', 'required': False, 'protected': True},
    {'key': 'cellPhone', 'labelKey': 'pf_cellPhone', 'type': 'tel', 'group': 'contact', 'required': False, 'protected': True},
    {'key': 'fatherCell', 'labelKey': 'pf_fatherCell', 'type': 'tel', 'group': 'contact', 'required': False, 'protected': True},
    {'key': 'motherCell', 'labelKey': 'pf_motherCell', 'type': 'tel', 'group': 'contact', 'required': False, 'protected': True},
    {'key': 'offersContact', 'labelKey': 'pf_offersContact', 'type': 'text', 'group': 'contact', 'required': False, 'protected': True},
    {'key': 'financialContact', 'labelKey': 'pf_financialContact', 'type': 'text', 'group': 'contact', 'required': False, 'protected': True},
    # --- address ---
    {'key': 'city', 'labelKey': 'pf_city', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
    {'key': 'address', 'labelKey': 'cu_address_street', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
    {'key': 'buildingNumber', 'labelKey': 'pf_buildingNumber', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
    {'key': 'entrance', 'labelKey': 'pf_entrance', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
    {'key': 'floor', 'labelKey': 'pf_floor', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
    {'key': 'apartment', 'labelKey': 'pf_apartment', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
    {'key': 'zipCode', 'labelKey': 'zip_code', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
    {'key': 'country', 'labelKey': 'country', 'type': 'text', 'group': 'address', 'required': False, 'protected': True},
]

def sync_profile_field_defaults():
    """Add any newly-introduced protected default fields (e.g. zipCode) to an
    already-customised profile_fields list, once. If the user never customised the
    fields, the live DEFAULT (which already includes them) is used as-is."""
    existing = _load('profile_fields', None)
    if existing is None:
        return
    keys = {f.get('key') for f in existing}
    added = False
    for f in DEFAULT_PROFILE_FIELDS:
        if f['key'] not in keys:
            existing.append(dict(f))
            added = True
    if added:
        _save('profile_fields', existing)

def load_profile_fields():              return _load('profile_fields', DEFAULT_PROFILE_FIELDS)
def save_profile_fields(v):             _save('profile_fields', v)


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
    'desks':           'שולחנות עבודה',
    'community':       'קהילה',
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

    # ---- part 4 — recommendations & info ----
    _perm('publish_recommendation',       'פרסום המלצה',                 'recommendations'),
    _perm('search_recommendations',       'חיפוש המלצה',                 'recommendations'),
    _perm('delete_recommendation',        'מחיקת המלצה',                 'recommendations'),
    _perm('archive_recommendation',       'העברת המלצה לארכיון',          'recommendations'),
    _perm('set_recommendation_viewers',   'קביעת מורשי צפייה בהמלצה',     'recommendations'),
    _perm('rate_recommendation_reliability','דירוג אמינות המלצה',        'recommendations'),
    _perm('manage_recommendation_permissions','ניהול הרשאות המלצות',     'recommendations'),
    # ---- part 5 — matching (one permission per request type) ----
    _perm('request_community_match',      'בקשת התאמה קהילתית',           'matching'),
    _perm('request_general_match',        'בקשת התאמה כללית לכל המנויים', 'matching'),
    _perm('view_match_history',           'צפייה בהיסטוריית התאמות',      'matching'),
    _perm('manage_match_archive',         'ניהול ארכיון התאמות',         'matching'),
    _perm('manage_matching_permissions',  'ניהול הרשאות התאמות',         'matching'),
    # ---- part 6 — matchmaker desk / part 7 — candidate desk ----
    _perm('access_matchmaker_desk',       'גישה לשולחן עבודה שדכן',       'desks'),
    _perm('access_candidate_desk',        'גישה לשולחן עבודה מועמד/ממליץ','desks'),
    _perm('request_candidate_assignment', 'בקשת שיוך מועמד',             'desks'),
    _perm('approve_candidate_assignment', 'אישור שיוך מועמד',            'desks'),
    _perm('request_unassign_candidate',   'בקשת דחיית מועמד משויך',       'desks'),
    _perm('approve_unassign_candidate',   'אישור שינוי שיוך מועמד',       'desks'),
    _perm('manage_assigned_candidates',   'ניהול רשימת משויכים',          'desks'),
    _perm('log_candidate_interaction',    'תיעוד אינטראקציה עם מועמד',    'desks'),
    _perm('rate_assigned_candidates',     'דירוג מועמדים משויכים',        'desks'),
    _perm('view_other_matchmaker_ratings','צפייה בדירוגי שדכנים אחרים',   'desks'),
    _perm('suggest_to_admin',             'הצעה/המלצה למנהל המערכת',      'desks'),
    _perm('contact_management',           'יצירת קשר עם ההנהלה',          'desks'),
    # ---- community ----
    _perm('create_community',             'הקמת קהילה',                  'community'),
    _perm('manage_community',             'ניהול קהילה והרשאות',          'community'),
    _perm('manage_community_changes',     'ניהול שינויי קהילה',           'community'),
    _perm('view_questionnaire_alerts',    'צפייה בהתראות שאלון קהילה',    'community'),
    # ---- part 8 settings / part 9 security ----
    _perm('access_settings',              'גישה להגדרות',                'general'),
    _perm('view_audit_log',               'צפייה בלוג גישות ופעולות',     'security'),
    _perm('manage_security_settings',     'ניהול הגדרות אבטחה',           'security'),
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

def sync_permission_defaults():
    """Introduce newly-added default permissions into an already-seeded catalog,
    each one exactly once. We remember every default key we've ever introduced
    (`permissions_seeded_keys`) so that a permission the admin later DELETES does
    not silently reappear on the next startup."""
    catalog = load_permissions()
    catalog_keys = {p['key'] for p in catalog}
    seeded = _load('permissions_seeded_keys', None)
    if seeded is None:
        # First run of this mechanism: treat whatever is already in the catalog as
        # "already introduced" so we don't re-add anything the admin removed earlier.
        seeded = list(catalog_keys)
    seeded_set = set(seeded)
    added = []
    for p in DEFAULT_PERMISSIONS:
        if p['key'] not in seeded_set:
            seeded.append(p['key'])
            seeded_set.add(p['key'])
            if p['key'] not in catalog_keys:
                catalog.append(dict(p))
                added.append(p['key'])
    save_permissions(catalog)
    _save('permissions_seeded_keys', seeded)
    if added:
        print(f"✅ Added {len(added)} new default permissions: {added}")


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
