class QuizApp {
    constructor() {
        this.email = null;
        this.studentName = null;
        this.currentDate = null;
        this.questions = [];
        this.userAnswers = [];
        this.results = null;
        this.init();
    }

    async init() {
        this.setupEventListeners();
        // Focus on email input
        setTimeout(() => document.getElementById('emailInput')?.focus(), 100);
    }

    setupEventListeners() {
        const self = this;
        // Email input - allow Enter key
        const emailInput = document.getElementById('emailInput');
        if (emailInput) {
            emailInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    self.checkEmail();
                }
            });
        }
        // Back buttons
        document.querySelector('.btn-back-1')?.addEventListener('click', () => self.backToDateSelection());
        document.querySelector('.btn-back-2')?.addEventListener('click', () => self.backToDateSelection());

        // Back buttons in my quizzes and date selection screens
        const backButtons = document.querySelectorAll('.screen .btn-back');
        backButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                if (document.getElementById('quizzesScreen').classList.contains('active')) {
                    self.backToDateSelection();
                } else if (document.getElementById('dateSelectionScreen').classList.contains('active')) {
                    self.switchScreen('emailScreen');
                    document.getElementById('emailInput').value = '';
                }
            });
        });
    }

    // ==================== EMAIL & REGISTRATION ====================

    async checkEmail() {
        const emailInput = document.getElementById('emailInput');
        const email = emailInput.value.trim().toLowerCase();

        if (!email || !email.includes('@')) {
            alert('אנא הכנס כתובת מייל תקינה');
            return;
        }

        this.email = email;

        try {
            const response = await fetch('/api/student/check', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email })
            });
            const data = await response.json();

            if (data.exists) {
                // Existing user - show confirmation
                this.showConfirmation(data.name);
            } else {
                // New user - show registration
                this.showRegistration();
            }
        } catch (error) {
            console.error('Error:', error);
            alert('שגיאה בבדיקת המייל');
        }
    }

    showConfirmation(name) {
        this.studentName = name;
        document.getElementById('confirmationMessage').textContent = `האם אתה ${name}?`;
        this.switchScreen('confirmationScreen');
    }

    confirmYes() {
        // Existing user confirmed - go to date selection
        document.getElementById('headerButtons').style.display = 'flex';
        this.loadDates();
        this.switchScreen('dateSelectionScreen');
    }

    confirmNo() {
        // Go back to email entry
        document.getElementById('emailInput').value = '';
        this.switchScreen('emailScreen');
        document.getElementById('emailInput').focus();
    }

    showRegistration() {
        this.switchScreen('registrationScreen');
    }

    async submitRegistration(e) {
        e.preventDefault();
        const firstName = document.getElementById('firstName').value;
        const lastName = document.getElementById('lastName').value;
        const city = document.getElementById('city').value;
        const phone = document.getElementById('phone').value;

        try {
            const response = await fetch('/api/student/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: this.email,
                    first_name: firstName,
                    last_name: lastName,
                    city,
                    phone
                })
            });

            if (response.ok) {
                this.studentName = `${firstName} ${lastName}`;
                document.getElementById('headerButtons').style.display = 'flex';
                this.loadDates();
                this.switchScreen('dateSelectionScreen');
            } else {
                alert('שגיאה בהרשמה');
            }
        } catch (error) {
            console.error('Error:', error);
            alert('שגיאה בהרשמה');
        }
    }

    // ==================== DATE & QUIZ ====================

    async loadDates() {
        try {
            const response = await fetch('/api/dates');
            const data = await response.json();

            if (data.error) {
                this.showError(data.error);
                return;
            }

            this.renderDateList(data.dates);
        } catch (error) {
            console.error('Error loading dates:', error);
            this.showError('שגיאה בטעינת התאריכים');
        }
    }

    renderDateList(dates) {
        const container = document.getElementById('dateList');
        if (dates.length === 0) {
            container.innerHTML = '<div class="loading">לא נמצאו תאריכים</div>';
            return;
        }

        container.innerHTML = dates.map((date, idx) => `
            <div class="date-card">
                <button type="button" class="date-btn" data-date="${idx}">
                    ${date}
                </button>
                <button type="button" class="btn-create-quiz" data-date="${idx}" title="יצור לינק לטופס זה">
                    🔗 יצור לינק
                </button>
            </div>
        `).join('');

        const self = this;
        dates.forEach((date, idx) => {
            const btn = container.querySelector(`[data-date="${idx}"]`);
            if (btn) {
                btn.addEventListener('click', () => self.selectDate(date));
            }

            const createBtn = container.querySelector(`.btn-create-quiz[data-date="${idx}"]`);
            if (createBtn) {
                createBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    self.createQuizLink(date);
                });
            }
        });
    }

    async selectDate(date) {
        this.currentDate = date;

        try {
            const response = await fetch(`/api/questions/${encodeURIComponent(date)}`);
            const data = await response.json();

            if (data.error) {
                this.showError(data.error);
                return;
            }

            this.questions = data.questions;
            this.userAnswers = new Array(this.questions.length).fill(null);
            this.renderQuiz();
        } catch (error) {
            console.error('Error loading questions:', error);
            this.showError('שגיאה בטעינת השאלות');
        }
    }

    renderQuiz() {
        document.getElementById('selectedDate').textContent = this.currentDate;

        const container = document.getElementById('questionsContainer');
        container.innerHTML = this.questions.map((q, index) => `
            <div class="question-card">
                <div class="question-number">שאלה ${index + 1} מתוך ${this.questions.length}</div>
                <div class="question-text">${this.escapeHtml(q.question)}</div>
                ${q.description ? `<div class="question-description">${this.escapeHtml(q.description)}</div>` : ''}
                <div class="options">
                    ${q.answers.map((answer, answerIndex) => `
                        <label class="option">
                            <input
                                type="radio"
                                name="question_${index}"
                                value="${answerIndex}"
                                onchange="app.selectAnswer(${index}, ${answerIndex})"
                            />
                            <span class="option-label">${this.escapeHtml(answer)}</span>
                        </label>
                    `).join('')}
                </div>
            </div>
        `).join('');

        this.switchScreen('quizScreen');
        document.getElementById('quizForm').onsubmit = (e) => this.submitQuiz(e);
    }

    selectAnswer(questionIndex, answerIndex) {
        this.userAnswers[questionIndex] = answerIndex;
    }

    async submitQuiz(e) {
        e.preventDefault();

        if (this.userAnswers.some(answer => answer === null)) {
            alert('אנא בחר תשובה לכל השאלות');
            return;
        }

        try {
            const response = await fetch('/api/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: this.email,
                    date: this.currentDate,
                    answers: this.userAnswers,
                    send_pdf: document.getElementById('pdfCheckbox')?.checked || false
                })
            });

            const data = await response.json();

            if (data.error) {
                this.showError(data.error);
                return;
            }

            this.results = data;
            this.renderResults();
        } catch (error) {
            console.error('Error submitting answers:', error);
            this.showError('שגיאה בשליחת התשובות');
        }
    }

    renderResults() {
        document.getElementById('finalScore').textContent = this.results.score;

        const container = document.getElementById('detailedResults');
        container.innerHTML = this.results.results.map((result, index) => {
            const isCorrect = result.is_correct;
            const selectedAnswerText = result.answers[result.selected];
            const correctAnswerText = result.answers[result.correct];

            return `
                <div class="result-item ${isCorrect ? 'correct' : 'incorrect'}">
                    <div class="result-question">
                        שאלה ${index + 1}: ${this.escapeHtml(result.question)}
                    </div>
                    ${result.description ? `
                        <div class="result-description">${this.escapeHtml(result.description)}</div>
                    ` : ''}
                    <div class="result-answer ${isCorrect ? 'correct' : 'incorrect'}">
                        <span class="answer-label">${isCorrect ? '✅ התשובה שלך נכונה:' : '❌ התשובה שלך שגויה:'}</span>
                        <div class="answer-text">${this.escapeHtml(selectedAnswerText)}</div>
                    </div>
                    ${!isCorrect ? `
                        <div class="result-answer correct">
                            <span class="answer-label">✅ התשובה הנכונה:</span>
                            <div class="answer-text">${this.escapeHtml(correctAnswerText)}</div>
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');

        this.switchScreen('resultsScreen');
    }

    finishQuiz() {
        this.currentDate = null;
        this.questions = [];
        this.userAnswers = [];
        this.results = null;
        this.switchScreen('dateSelectionScreen');
        this.loadDates();
    }

    backToDateSelection() {
        this.currentDate = null;
        this.questions = [];
        this.userAnswers = [];
        this.results = null;
        this.switchScreen('dateSelectionScreen');
        this.loadDates();
    }

    // ==================== MY QUIZZES ====================

    showMyQuizzes() {
        this.switchScreen('quizzesScreen');
        this.loadMyQuizzes();
    }

    async loadMyQuizzes() {
        try {
            const response = await fetch(`/api/quizzes?email=${encodeURIComponent(this.email)}`);
            const data = await response.json();

            if (data.error) {
                this.showError(data.error);
                return;
            }

            this.renderQuizzesList(data.quizzes);
        } catch (error) {
            console.error('Error loading quizzes:', error);
            this.showError('שגיאה בטעינת הטופסים');
        }
    }

    renderQuizzesList(quizzes) {
        const container = document.getElementById('quizzesList');
        if (quizzes.length === 0) {
            container.innerHTML = '<div class="loading">עדיין לא יצרת טופסים</div>';
            return;
        }

        container.innerHTML = quizzes.map(quiz => `
            <div class="quiz-card">
                <div class="quiz-info">
                    <h3>${quiz.date}</h3>
                    <p class="quiz-created">נוצר: ${new Date(quiz.created_at).toLocaleString('he-IL')}</p>
                </div>
                <div class="quiz-actions">
                    <button class="btn-copy" onclick="app.copyToClipboard('${window.location.origin}${quiz.url}')">
                        📋 העתק לינק
                    </button>
                    <span class="quiz-link-preview">${window.location.origin}${quiz.url}</span>
                </div>
            </div>
        `).join('');
    }

    async createQuizLink(date) {
        try {
            const response = await fetch('/api/create-quiz', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    date: date,
                    email: this.email
                })
            });
            const data = await response.json();

            if (data.error) {
                this.showError(data.error);
                return;
            }

            const fullUrl = data.full_url;
            alert(`הלינק נוצר בהצלחה!\n\n${fullUrl}\n\nהלינק הועתק ללוח העריכה`);
            this.copyToClipboard(fullUrl);

            // Refresh quizzes list if visible
            if (document.getElementById('quizzesScreen').classList.contains('active')) {
                this.loadMyQuizzes();
            }
        } catch (error) {
            console.error('Error creating quiz:', error);
            this.showError('שגיאה ביצירת הלינק');
        }
    }

    copyToClipboard(text) {
        navigator.clipboard.writeText(text).then(() => {
            // Silently copy
        }).catch(err => {
            console.error('Failed to copy:', err);
        });
    }

    switchScreen(screenId) {
        document.querySelectorAll('.screen').forEach(screen => {
            screen.classList.remove('active');
        });
        document.getElementById(screenId).classList.add('active');
    }

    escapeHtml(text) {
        const map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        };
        return text.replace(/[&<>"']/g, m => map[m]);
    }

    showError(message) {
        alert(`שגיאה: ${message}`);
    }
}

// Initialize app when DOM is ready
const app = new QuizApp();
