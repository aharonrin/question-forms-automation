const express = require('express');
const path = require('path');
const cors = require('cors');
const bodyParser = require('body-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');

const app = express();
const PORT = 3000;
const JWT_SECRET = 'shiduchim_system_secret_key_2026_very_secure_change_in_production';

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

// ==================== DATA MANAGEMENT ====================

const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadUsers() {
  ensureDataDir();
  if (fs.existsSync(USERS_FILE)) {
    return JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
  }
  return [];
}

function saveUsers(users) {
  ensureDataDir();
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

function initializeDefaultUsers() {
  const users = loadUsers();
  if (users.length === 0) {
    const mainAdmin = {
      userId: uuidv4(),
      username: 'AHARON',
      passwordHash: bcrypt.hashSync('12345678', 10),
      email: 'aharon@example.com',
      userType: 'main_admin',
      permissions: [
        'create_user', 'change_password', 'add_categories', 'approve_categories',
        'add_question', 'approve_question', 'add_candidate', 'approve_candidate_status',
        'change_candidate_status', 'add_recommendation', 'approve_recommendation',
        'add_note', 'approve_note', 'view_action_history', 'view_other_users_notes',
        'approve_note_to_candidate', 'request_private_match', 'request_group_match',
        'view_candidate_answers', 'send_offers', 'edit_user_info', 'approve_user_info'
      ],
      profile: {
        firstName: 'אהרן',
        lastName: 'מנהל',
        phone: '050-0000000'
      },
      status: 'active',
      createdAt: new Date().toISOString(),
      lastLogin: null
    };
    users.push(mainAdmin);
    saveUsers(users);
    console.log('✅ משתמש ראשי נוצר: AHARON / 12345678');
  }
}

// ==================== AUTHENTICATION ====================

app.post('/api/auth/login', (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'שם משתמש וסיסמא נדרושים' });
    }

    const users = loadUsers();
    const user = users.find(u => u.username === username);

    if (!user) {
      return res.status(401).json({ error: 'שם משתמש או סיסמא שגויים' });
    }

    const passwordValid = bcrypt.compareSync(password, user.passwordHash);
    if (!passwordValid) {
      return res.status(401).json({ error: 'שם משתמש או סיסמא שגויים' });
    }

    // Update last login
    user.lastLogin = new Date().toISOString();
    saveUsers(users);

    // Create JWT token
    const token = jwt.sign(
      {
        userId: user.userId,
        username: user.username,
        userType: user.userType,
        permissions: user.permissions
      },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      success: true,
      token,
      user: {
        userId: user.userId,
        username: user.username,
        userType: user.userType,
        profile: user.profile,
        permissions: user.permissions
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'שגיאה בהתחברות' });
  }
});

// Middleware to verify JWT
function verifyToken(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'אין הרשאה' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ error: 'טוקן לא תקף' });
  }
}

// ==================== USER MANAGEMENT ====================

app.get('/api/auth/me', verifyToken, (req, res) => {
  try {
    const users = loadUsers();
    const user = users.find(u => u.userId === req.user.userId);

    if (!user) {
      return res.status(404).json({ error: 'משתמש לא נמצא' });
    }

    res.json({
      userId: user.userId,
      username: user.username,
      userType: user.userType,
      profile: user.profile,
      permissions: user.permissions,
      status: user.status
    });
  } catch (error) {
    res.status(500).json({ error: 'שגיאה בשליפת נתוני משתמש' });
  }
});

app.post('/api/users', verifyToken, (req, res) => {
  try {
    // Check if user has permission to create users
    if (!req.user.permissions.includes('create_user')) {
      return res.status(403).json({ error: 'אין הרשאה ליצור משתמש' });
    }

    const { username, password, email, userType, profile } = req.body;

    if (!username || !password || !email || !userType) {
      return res.status(400).json({ error: 'שדות נדרושים חסרים' });
    }

    const users = loadUsers();
    if (users.some(u => u.username === username)) {
      return res.status(400).json({ error: 'שם משתמש כבר קיים' });
    }

    const newUser = {
      userId: uuidv4(),
      username,
      passwordHash: bcrypt.hashSync(password, 10),
      email,
      userType,
      permissions: getDefaultPermissionsByUserType(userType),
      profile: profile || { firstName: '', lastName: '', phone: '' },
      status: 'active',
      createdAt: new Date().toISOString(),
      lastLogin: null
    };

    users.push(newUser);
    saveUsers(users);

    res.status(201).json({
      success: true,
      message: 'משתמש נוצר בהצלחה',
      user: {
        userId: newUser.userId,
        username: newUser.username,
        userType: newUser.userType
      }
    });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'שגיאה ביצירת משתמש' });
  }
});

function getDefaultPermissionsByUserType(userType) {
  const permissions = {
    main_admin: [
      'create_user', 'change_password', 'add_categories', 'approve_categories',
      'add_question', 'approve_question', 'add_candidate', 'approve_candidate_status',
      'change_candidate_status', 'add_recommendation', 'approve_recommendation',
      'add_note', 'approve_note', 'view_action_history', 'view_other_users_notes',
      'approve_note_to_candidate', 'request_private_match', 'request_group_match',
      'view_candidate_answers', 'send_offers', 'edit_user_info', 'approve_user_info'
    ],
    admin: [
      'add_categories', 'add_question', 'add_candidate', 'change_candidate_status',
      'add_note', 'add_recommendation', 'view_action_history', 'request_group_match',
      'view_candidate_answers', 'edit_user_info'
    ],
    matchmaker: [
      'add_candidate', 'change_candidate_status', 'add_note', 'add_recommendation',
      'request_private_match', 'request_group_match', 'view_candidate_answers', 'send_offers'
    ],
    candidate: [
      'edit_user_info', 'view_candidate_answers'
    ],
    recommender: [
      'add_recommendation'
    ]
  };

  return permissions[userType] || [];
}

// ==================== HEALTH CHECK ====================

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Server is running' });
});

// ==================== START SERVER ====================

ensureDataDir();
initializeDefaultUsers();

app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════╗
║   🚀 מערכת שידוכים - חלק 4            ║
║   ניהול משתמשים                       ║
╠════════════════════════════════════════╣
║   Server running on:                   ║
║   http://localhost:${PORT}             ║
║                                        ║
║   User: AHARON                         ║
║   Pass: 12345678                       ║
╚════════════════════════════════════════╝
  `);
});
