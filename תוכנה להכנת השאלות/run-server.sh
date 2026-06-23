#!/bin/bash

echo "============================================"
echo "מכין השאלות - הפעלת שרת מקומי"
echo "============================================"
echo ""
echo "מפעיל שרת Python על יציאה 8000..."
echo ""
echo "🌐 גש ל: http://localhost:8000"
echo "🛑 לעצור: Ctrl+C"
echo ""

python3 -m http.server 8000

if [ $? -ne 0 ]; then
    echo ""
    echo "שגיאה: Python לא מותקן"
    echo ""
    echo "בחר אחת מהאפשרויות:"
    echo "1. התקן Python 3"
    echo "2. פתח את index.html ישירות בדפדפן"
    echo ""
fi
