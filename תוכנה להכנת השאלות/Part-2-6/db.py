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
