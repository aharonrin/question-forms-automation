@echo off
echo ============================================
echo מכין השאלות - הפעלת שרת מקומי
echo ============================================
echo.
echo מפעיל שרת Python על יציאה 8000...
echo.
python -m http.server 8000

if %errorlevel% neq 0 (
    echo.
    echo שגיאה: Python לא מותקן או לא בנתיב
    echo.
    echo בחר אחת מהאפשרויות:
    echo 1. התקן Python מ: https://python.org
    echo 2. פתח את index.html ישירות בדפדפן
    echo.
    pause
)
