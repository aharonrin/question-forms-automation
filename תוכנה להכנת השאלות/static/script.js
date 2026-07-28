class QuizApp {
    constructor() {
        this.currentDate = null;
        this.questions = [];
        this.userAnswers = [];
        this.results = null;
        this.init();
    }

    async init() {
        this.setupEventListeners();
        this.loadDates();
    }

    setupEventListeners() {
        const self = this;
        document.querySelector('.btn-back-1').addEventListener('click', () => self.backToDateSelection());
        document.querySelector('.btn-back-2').addEventListener('click', () => self.backToDateSelection());
    }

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
            <button type="button" class="date-btn" data-date="${idx}">
                ${date}
            </button>
        `).join('');

        // Add event listeners
        const self = this;
        dates.forEach((date, idx) => {
            const btn = container.querySelector(`[data-date="${idx}"]`);
            if (btn) {
                btn.addEventListener('click', () => self.selectDate(date));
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

        // Add form submit handler
        document.getElementById('quizForm').onsubmit = (e) => this.submitQuiz(e);
    }

    selectAnswer(questionIndex, answerIndex) {
        this.userAnswers[questionIndex] = answerIndex;
    }

    async submitQuiz(e) {
        e.preventDefault();

        // Validate all answers are selected
        if (this.userAnswers.some(answer => answer === null)) {
            alert('אנא בחר תשובה לכל השאלות');
            return;
        }

        try {
            const response = await fetch('/api/submit', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    date: this.currentDate,
                    answers: this.userAnswers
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
        // Display score
        document.getElementById('finalScore').textContent = this.results.score;

        // Display detailed results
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

    backToDateSelection() {
        this.currentDate = null;
        this.questions = [];
        this.userAnswers = [];
        this.results = null;
        this.switchScreen('dateSelectionScreen');
        this.loadDates();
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
