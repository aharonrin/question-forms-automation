# קטלוג הרשאות — "השידוך שלי"

> נוצר 25/06/2026. **מקור האמת בפועל הוא מערכת ההרשאות הדינמית** (טבלת `permissions` ב-SQLite, נזרעת מ-`DEFAULT_PERMISSIONS` ב-`db.py`).
> אפשר להוסיף / לערוך / למחוק הרשאות מתוך מסך **"🔑 ניהול הרשאות"** בדשבורד — בלי לגעת בקוד.
> מסמך זה הוא צילום-מצב של הזרע ההתחלתי (63 הרשאות: 30 קיימות מוגנות + 33 חדשות מחלקים 1–3).

## איך זה עובד
- **🔒 מוגן (protected):** 30 ההרשאות שהקוד כבר משתמש בהן בפועל — לא ניתנות למחיקה (כדי לא לשבור התנהגות קיימת).
- **רגיל (חדש):** 33 הרשאות שחולצו מהמלל של חלקים 1–3 — placeholder לעתיד, ניתנות לעריכה/מחיקה חופשית.
- מנהל ראשי (או מי שיש לו `add_permission_types`) יכול להוסיף/לערוך/למחוק.
- מחיקת הרשאה מסירה אותה אוטומטית גם מכל המשתמשים שהיו משויכים אליה.
- מפתח הרשאה: אנגלית קטנה + מספרים + קו תחתון (מנורמל אוטומטית לאותיות קטנות).

## נקודות מאמת (נבדק חי מול השרת, 25/06/2026)
GET=63 · POST=200 · כפילות=409 · עריכה=200 · מחיקת מוגן=400 חסום · מחיקת חדש=200 · ספירה סופית=63. ✅

---

## מערכת משתמשים (`users`) — 16
| מפתח | תווית | מצב |
|---|---|---|
| `create_user` | יצירת משתמש | 🔒 |
| `edit_user_info` | עריכת פרטי משתמש | 🔒 |
| `approve_user_info` | אישור פרטי משתמש | 🔒 |
| `upload_files` | העלאת קבצים | 🔒 |
| `view_public_profile` | צפייה בפרופיל ציבורי | 🔒 |
| `view_private_profile` | צפייה בפרופיל פרטי | 🔒 |
| `view_medical_data` | צפייה בנתונים רפואיים | 🔒 |
| `manage_file_permissions` | ניהול הרשאות קבצים | 🔒 |
| `change_user_status` | קביעת/שינוי סטטוס משתמש | חדש |
| `search_users` | חיפוש משתמש | חדש |
| `manage_user_groups` | ניהול קבוצת משתמשים | חדש |
| `manage_user_types` | ניהול סוגי משתמש | חדש |
| `manage_required_fields` | ניהול שדות חובה לכל סוג משתמש | חדש |
| `assign_user_permissions` | הקצאת הרשאות למשתמש/סוג | חדש |
| `mark_medical_file` | סימון משתמש כתיק רפואי | חדש |
| `mark_rabbinical` | סימון כמועמד רבני | חדש |

## מכין השאלות (`question_builder`) — 13
| מפתח | תווית | מצב |
|---|---|---|
| `add_question` | הוספת שאלות | 🔒 |
| `approve_question` | אישור שאלות | 🔒 |
| `add_categories` | הוספת קטגוריות | 🔒 |
| `approve_categories` | אישור קטגוריות | 🔒 |
| `access_question_builder` | גישה למכין השאלות | חדש |
| `edit_question` | עריכת שאלה | חדש |
| `delete_question` | מחיקת שאלה | חדש |
| `search_questions` | חיפוש שאלות | חדש |
| `edit_category` | עריכת קטגוריה | חדש |
| `delete_category` | מחיקת קטגוריה | חדש |
| `manage_answer_types` | ניהול סוגי תשובה | חדש |
| `manage_question_fields` | ניהול שדות שאלה מותאמים | חדש |
| `manage_qb_permissions` | ניהול הרשאות מכין השאלות | חדש |

## שאלון (`questionnaire`) — 8
| מפתח | תווית | מצב |
|---|---|---|
| `view_candidate_answers` | צפייה בתשובות מועמד | 🔒 |
| `edit_questionnaire_flow` | עריכת סדר/הסתעפות השאלון | חדש |
| `manage_questionnaire_categories` | ניהול קטגוריות דירוג בשאלון | חדש |
| `fill_questionnaire` | מילוי השאלון | חדש |
| `rate_importance` | דירוג חשיבות מצד הנשאל | חדש |
| `view_question_attachments` | צפייה בקבצים מצורפים לשאלה | חדש |
| `set_answer_visibility` | סימון נראות תשובה | חדש |
| `manage_questionnaire_permissions` | ניהול הרשאות השאלון | חדש |

## אבטחה והרשאות-על (`security`) — 9
| מפתח | תווית | מצב |
|---|---|---|
| `export_data` | הוצאת מידע מהמערכת | חדש |
| `export_via_email` | הוצאת מידע — מייל | חדש |
| `export_via_print` | הוצאת מידע — הדפסה | חדש |
| `export_via_file` | הוצאת מידע — קובץ/USB | חדש |
| `export_via_messaging` | הוצאת מידע — הודעות (וואטסאפ) | חדש |
| `manage_export_permissions` | ניהול הרשאות הוצאת מידע | חדש |
| `manage_visibility_groups` | ניהול קבוצות נראות | חדש |
| `add_permission_types` | הוספת סוגי הרשאות | חדש |
| `manage_system_parts` | הוספת חלקים למערכת | חדש |

## המלצות והערות (`recommendations`) — 6  *(חלק 4, קיים)*
`add_recommendation` 🔒 · `approve_recommendation` 🔒 · `add_note` 🔒 · `approve_note` 🔒 · `approve_note_to_candidate` 🔒 · `view_other_users_notes` 🔒

## התאמות (`matching`) — 3  *(חלק 5, קיים)*
`request_private_match` 🔒 · `request_group_match` 🔒 · `send_offers` 🔒

## מועמדים וסטטוסים (`candidates`) — 6  *(קיים)*
`add_candidate` 🔒 · `approve_candidate_status` 🔒 · `change_candidate_status` 🔒 · `search_relatives` 🔒 · `mark_forbidden_marriage` 🔒 · `unmark_forbidden_marriage` 🔒

## כללי (`general`) — 2
`change_password` 🔒 · `view_action_history` 🔒

---

## הערות ופתוחים
- **קבוצות נראות (חלק ד'):** אושר ע"י המשתמש — להגדיר קבוצות נראות בעלות שם ("פרטי", "ציבורי חלקי"...) ולסמן לכל שאלה קבוצה במקום לעבור שדה-שדה. ההרשאה `manage_visibility_groups` כבר בקטלוג. **המימוש עצמו — השלב הבא.**
- **תוויות בעברית בלבד כרגע:** תוויות ההרשאה הן נתונים שהמשתמש עורך (כמו תוכן שאלות) — מוצגות כפי שהוזנו. חלונית הניהול עצמה (תפריט/כפתורים) מתורגמת ל-3 שפות.
- כשנכניס נתונים אמיתיים — נוסיף/נמחק הרשאות לפי הצורך דרך מסך הניהול.
