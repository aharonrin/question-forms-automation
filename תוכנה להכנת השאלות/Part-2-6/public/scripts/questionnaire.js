// Questionnaire Logic

class Questionnaire {
    constructor() {
        this.questions = [];
        this.questionMap = {};
        this.flow = { startQuestionId: null, nodes: {} };
        this.flowActive = false;
        this.history = [];
        this.currentId = null;
        this.answers = {};
        this.importance = {};
        this.mirrorAnswers = {};   // qid -> [accepted answers from the opposite gender]
        this.init();
    }

    t(key) { return (typeof i18n !== 'undefined') ? i18n.t(key) : key; }
    _locale() { const l = (typeof i18n !== 'undefined') ? i18n.lang : 'he'; return l === 'he' ? 'he-IL' : l === 'yi' ? 'yi' : 'en-US'; }

    currentQuestion() { return this.currentId ? this.questionMap[this.currentId] : null; }

    async loadFlow() {
        try {
            const r = await fetch('/api/questionnaire/flow', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (r.ok) {
                this.flow = await r.json();
                this.flowActive = !!(this.flow && this.flow.startQuestionId && this.questionMap[this.flow.startQuestionId]);
            }
        } catch (e) { /* no flow -> linear order */ }
    }

    async loadServerProgress() {
        try {
            const r = await fetch('/api/candidates/me', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (!r.ok) return;
            const cand = await r.json();
            const q = cand.questionnaire;
            if (q && q.inProgress) {                       // resume an unfinished questionnaire
                this.answers = Object.assign({}, this.answers, q.answers || {});
                this.importance = Object.assign({}, this.importance, q.importance || {});
                if (q.dateDetails) this.dateDetails = q.dateDetails;
                if (q.mirrorAnswers) this.mirrorAnswers = Object.assign({}, this.mirrorAnswers, q.mirrorAnswers);
                if (Array.isArray(q.history)) this.history = q.history;
                if (q.currentQuestionId && this.questionMap[q.currentQuestionId]) this.currentId = q.currentQuestionId;
            }
        } catch (e) { /* ignore */ }
    }

    computeNextId(currentId, answer) {
        const node = (this.flow.nodes || {})[currentId];
        if (this.flowActive && node) {
            const branch = (node.branches || []).find(b => b.answer === answer);
            if (branch) return branch.next || null;        // '' means explicit end of questionnaire
            if (node.defaultNext !== undefined) return node.defaultNext || null;
        }
        const idx = this.questions.findIndex(q => q.id === currentId);   // linear fallback
        return (idx >= 0 && idx + 1 < this.questions.length) ? this.questions[idx + 1].id : null;
    }

    async saveProgressToServer() {
        try {
            await fetch('/api/candidates/me/questionnaire-progress', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ answers: this.answers, importance: this.importance, mirrorAnswers: this.mirrorAnswers, dateDetails: this.dateDetails || {}, currentQuestionId: this.currentId, history: this.history })
            });
        } catch (e) { /* offline -> localStorage still holds it */ }
    }

    applyStaticLabels() {
        const set = (id, key) => { const el = document.getElementById(id); if (el) el.textContent = this.t(key); };
        document.title = this.t('qh_page_title');
        set('qhTitle', 'qh_title');
        set('logoutBtn', 'logout');
        set('qhLoading', 'qh_loading');
        set('skipQuestion', 'qh_skip');
        set('btnPrev', 'qh_prev');
        set('btnNext', 'qh_next');
        set('qhDoneTitle', 'qh_done_title');
        set('qhDone1', 'qh_done_1');
        set('qhDone2', 'qh_done_2');
        set('btnExportPdf', 'qh_export_pdf');
        set('btnViewDashboard', 'qh_back_dashboard');
    }

    async init() {
        // Verify user is logged in
        if (!auth.isLoggedIn()) {
            window.location.href = '/login.html';
            return;
        }

        // Load admin wording overrides, then localize the static page chrome
        if (typeof i18n !== 'undefined' && i18n.loadOverrides) await i18n.loadOverrides();
        this.applyStaticLabels();

        // Setup logout button
        document.getElementById('logoutBtn').addEventListener('click', () => {
            if (confirm(this.t('logout_confirm'))) {
                auth.logout();
            }
        });

        // Reload the questionnaire in the chosen language when the user switches it
        if (typeof i18n !== 'undefined') {
            i18n.onChange = () => { this.currentQuestionIndex = 0; this.init(); };
        }

        // Load questions from API
        await this.loadQuestions();

        if (this.questions.length === 0) {
            this.showError(this.t('qn_no_questions_lang'));
            return;
        }

        // Build id -> question map
        this.questionMap = {};
        this.questions.forEach(q => { this.questionMap[q.id] = q; });

        // Load the questionnaire flow (order + branching), local draft, and server progress
        await this.loadFlow();
        this.loadSavedAnswers();
        await this.loadServerProgress();

        // Decide the starting question (resume > flow start > first question)
        if (!this.currentId || !this.questionMap[this.currentId]) {
            this.currentId = (this.flowActive && this.questionMap[this.flow.startQuestionId])
                ? this.flow.startQuestionId : this.questions[0].id;
            this.history = [];
        }

        // Setup event listeners
        this.setupEventListeners();

        // Show current question
        this.showCurrentQuestion();
    }

    async loadQuestions() {
        try {
            // Load questions for the currently selected system language (3 language sets)
            const lang = (typeof i18n !== 'undefined') ? i18n.lang : 'he';
            const response = await fetch(`/api/questions?language=${lang}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error(this.t('err_load'));
            }

            const apiQuestions = await response.json();

            // Load categories
            const categoriesResponse = await fetch('/api/categories', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            const categories = categoriesResponse.ok ? await categoriesResponse.json() : [];
            const categoryMap = {};
            categories.forEach(c => {
                categoryMap[c.categoryId] = c.name;
            });

            // Transform API questions to expected format
            this.questions = apiQuestions.map(q => {
                let options = q.options || [];
                // rating questions present a 1-5 scale
                if (q.type === 'rating' && options.length === 0) {
                    options = ['1', '2', '3', '4', '5'];
                }
                return {
                    id: q.questionId,
                    questionText: q.text,
                    category: categoryMap[q.categoryId] || this.t('qn_no_category'),
                    categoryId: q.categoryId,
                    answerType: this.mapQuestionType(q.type),
                    type: q.type,
                    required: q.required !== false,
                    hasImportanceRating: true,
                    options: options,
                    dateCalendar: q.dateCalendar || 'both',
                    explanation: q.explanation || '',
                    purpose: q.purpose || '',
                    attachmentText: q.attachmentText || '',
                    attachmentUrl: q.attachmentUrl || ''
                };
            });

            console.log(`✅ Loaded ${this.questions.length} questions from API`);
        } catch (error) {
            console.error('Error loading questions:', error);
            this.showError(`${this.t('err_load')}: ${error.message}`);
        }
    }

    mapQuestionType(type) {
        const typeMap = {
            'text': 'short_text',
            'yes-no': 'multiple_choice',
            'multiple': 'multiple_choice',
            'number': 'number',
            'phone': 'phone',
            'date': 'date',
            'rating': 'multiple_choice',
            'list': 'list'
        };
        return typeMap[type] || 'short_text';
    }

    loadSavedAnswers() {
        try {
            const saved = localStorage.getItem('questionnaireAnswers');
            if (saved) {
                const data = JSON.parse(saved);
                this.answers = data.answers || {};
                this.importance = data.importance || {};
                this.mirrorAnswers = data.mirrorAnswers || {};
                console.log('✅ Loaded saved answers');
            }
        } catch (error) {
            console.error('Error loading saved answers:', error);
        }
    }

    setupEventListeners() {
        document.getElementById('btnPrev').addEventListener('click', () => this.previousQuestion());
        document.getElementById('btnNext').addEventListener('click', () => this.nextQuestion());
        document.getElementById('skipQuestion').addEventListener('click', () => this.skipQuestion());

        document.getElementById('btnViewDashboard').addEventListener('click', () => {
            window.location.href = '/dashboard.html';
        });

        const exportBtn = document.getElementById('btnExportPdf');
        if (exportBtn) exportBtn.addEventListener('click', () => this.exportQuestionnairePdf(true));
    }

    showCurrentQuestion() {
        const loadingScreen = document.getElementById('loadingScreen');
        const questionnaireScreen = document.getElementById('questionnaireScreen');
        const completionScreen = document.getElementById('completionScreen');

        // Hide all screens
        loadingScreen.style.display = 'none';
        questionnaireScreen.style.display = 'none';
        completionScreen.style.display = 'none';

        // Check if questionnaire is complete (no current question -> end of flow)
        const question = this.currentQuestion();
        if (!question) {
            this.showCompletionScreen();
            return;
        }

        // Show questionnaire screen
        questionnaireScreen.style.display = 'block';

        const questionIndex = this.history.length + 1;
        const total = this.questions.length;

        // Update progress
        document.getElementById('progressText').textContent =
            this.flowActive ? `${this.t('qn_question_pre')}${questionIndex}` : `${this.t('qn_question_pre')}${questionIndex}${this.t('qn_of')}${total}`;
        document.getElementById('progressFill').style.width =
            `${Math.min(100, (questionIndex / total) * 100)}%`;

        // Update question info
        document.getElementById('questionNumber').textContent =
            `${this.t('qn_question_pre')}#${questionIndex}`;
        document.getElementById('questionCategory').textContent =
            question.category || this.t('qn_general_category');
        document.getElementById('questionText').textContent = question.questionText;

        // Show explanation / purpose / attachment if the question has them
        const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        document.getElementById('questionInfo')?.remove();
        let info = '';
        if (question.explanation) info += `<div style="color:#555; margin:.4rem 0;">ℹ️ ${esc(question.explanation)}</div>`;
        if (question.purpose) info += `<div style="color:#888; font-size:.85rem; margin:.4rem 0;">🎯 ${this.t('qn_purpose_label')}: ${esc(question.purpose)}</div>`;
        if (question.attachmentText) info += `<div style="background:#f0f4ff; padding:.6rem; border-radius:6px; margin:.4rem 0;">📄 ${esc(question.attachmentText)}</div>`;
        if (question.attachmentUrl) info += `<div style="margin:.4rem 0;"><a href="${esc(question.attachmentUrl)}" target="_blank" rel="noopener" style="color:#764ba2; font-weight:600;">${this.t('qn_view_attachment')}</a></div>`;
        if (info) document.getElementById('questionText').insertAdjacentHTML('afterend', `<div id="questionInfo">${info}</div>`);

        // Clear answer area
        document.getElementById('answerArea').innerHTML = '';
        document.getElementById('messageContainer').innerHTML = '';

        // Render answer options based on answer type
        this.renderAnswerOptions(question);

        // Update button states
        document.getElementById('btnPrev').disabled = this.history.length === 0;
        document.getElementById('btnNext').disabled = !this.isCurrentQuestionAnswered();

        // Show skip question link if question is not required
        const skipBtn = document.getElementById('skipQuestion');
        skipBtn.style.display = question.required ? 'none' : 'block';
    }

    renderAnswerOptions(question) {
        const answerArea = document.getElementById('answerArea');
        const answerType = question.answerType || 'short_text';
        const savedAnswer = this.answers[question.id];

        switch (answerType) {
            case 'short_text':
                this.renderTextInput(answerArea, question, false);
                break;
            case 'long_text':
                this.renderTextInput(answerArea, question, true);
                break;
            case 'multiple_choice':
                this.renderMultipleChoice(answerArea, question);
                break;
            case 'list':
                this.renderListInput(answerArea, question);
                break;
            case 'number':
                this.renderNumberInput(answerArea, question);
                break;
            case 'date':
                this.renderDateInput(answerArea, question);
                break;
            case 'phone':
                this.renderPhoneInput(answerArea, question);
                break;
            default:
                this.renderTextInput(answerArea, question, false);
        }

        // Render importance scale for every question (0-10)
        this.renderImportanceScale(answerArea, question);

        // Mirror question — what answers are acceptable from the opposite gender (matching)
        const node = (this.flow.nodes || {})[question.id] || {};
        if (node.mirror && (question.options || []).length) {
            this.renderMirrorSection(answerArea, question);
        }
    }

    renderMirrorSection(container, question) {
        const self = this;
        const saved = this.mirrorAnswers[question.id] || [];
        const options = [...(question.options || []), 'לא משנה לי'];
        let html = '<div style="margin-top:1.5rem; padding:1rem; background:#f0f4ff; border-radius:8px;">';
        html += `<label style="display:block; margin-bottom:0.5rem; font-weight:bold;">${this.t('qn_mirror_q')}</label>`;
        html += '<div class="answer-group">';
        options.forEach(opt => {
            const isSel = saved.includes(opt);
            html += `<label class="answer-label ${isSel ? 'selected' : ''}" style="padding:0.6rem;"><input type="checkbox" class="mirror_${question.id}" value="${opt}" ${isSel ? 'checked' : ''}><div class="answer-text">${opt}</div></label>`;
        });
        html += '</div></div>';
        container.insertAdjacentHTML('beforeend', html);
        container.querySelectorAll(`.mirror_${question.id}`).forEach(cb => {
            cb.addEventListener('change', () => {
                self.mirrorAnswers[question.id] = [...container.querySelectorAll(`.mirror_${question.id}:checked`)].map(c => c.value);
                self.persistAnswers();
                cb.closest('.answer-label').classList.toggle('selected', cb.checked);
            });
        });
    }

    exportQuestionnairePdf(showAll = true) {
        const user = auth.getUser();
        const p = user.profile || {};
        const fullName = [p.titleBefore, p.firstName, p.lastName, p.titleAfter].filter(Boolean).join(' ') || user.username;
        const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
        const detailRows = [
            [this.t('qn_full_name'), fullName], [this.t('username'), user.username], [this.t('pf_fatherName'), p.fatherName], [this.t('pf_motherName'), p.motherName],
            [this.t('pf_maritalStatus'), p.maritalStatus], [this.t('pf_city'), p.city], [this.t('pf_cellPhone'), p.cellPhone], [this.t('pf_occupation'), p.occupation]
        ].filter(([, v]) => v).map(([k, v]) => `<tr><td class="k">${k}</td><td>${esc(v)}</td></tr>`).join('');

        const dd = this.dateDetails || {};
        const answerText = (q) => {
            const a = this.answers[q.id];
            if (a === 'SKIPPED') return this.t('qn_skipped');
            if (dd[q.id] && dd[q.id].display) return `${dd[q.id].display.g} (${this.t('conv_hebrew')}: ${dd[q.id].display.h})`;
            return (a != null && a !== '') ? esc(a) : '—';
        };
        const qBlocks = this.questions.map((q, i) => {
            const imp = this.importance[q.id];
            const node = (this.flow.nodes || {})[q.id] || {};
            const mirror = this.mirrorAnswers[q.id];
            const allOpts = (showAll && (q.options || []).length) ? `<div class="opts">${this.t('qn_options_label')}: ${q.options.map(esc).join(' · ')}</div>` : '';
            const mirrorBlock = (node.mirror && mirror && mirror.length) ? `<div class="mirror">${this.t('qn_mirror_accepted')}: ${mirror.map(esc).join(' · ')}</div>` : '';
            return `<div class="q"><div class="qt">${i + 1}. ${esc(q.questionText)}</div>
                <div class="ans">${this.t('qn_answer_label')}: <strong>${answerText(q)}</strong></div>
                ${(imp != null && imp !== '') ? `<div class="imp">${this.t('qn_importance_label')}: ${esc(imp)}/10</div>` : ''}${allOpts}${mirrorBlock}</div>`;
        }).join('');

        const dir = this._locale() === 'en-US' ? 'ltr' : 'rtl';
        const html = `<!DOCTYPE html><html lang="${(typeof i18n !== 'undefined' ? i18n.lang : 'he')}" dir="${dir}"><head><meta charset="UTF-8"><title>${this.t('qn_pdf_title_pre')}${esc(fullName)}</title>
            <style>body{font-family:Arial,'Segoe UI',sans-serif;direction:${dir};color:#222;padding:24px;max-width:760px;margin:0 auto;}
            h1{color:#764ba2;}h2{color:#667eea;border-bottom:1px solid #ddd;padding-bottom:4px;margin-top:24px;}
            table{border-collapse:collapse;width:100%;margin-bottom:12px;}td{padding:5px 8px;border-bottom:1px solid #eee;}td.k{font-weight:bold;width:160px;color:#555;}
            .q{padding:10px 0;border-bottom:1px solid #eee;}.qt{font-weight:bold;margin-bottom:3px;}.ans{margin:2px 0;}.imp,.opts{color:#777;font-size:.9em;}.mirror{color:#764ba2;font-size:.9em;margin-top:2px;}
            @media print{.noprint{display:none;}}</style></head><body>
            <h1>💍 ${this.t('qn_pdf_title_pre')}${esc(fullName)}</h1><p style="color:#888;">${this.t('qn_pdf_generated')}${new Date().toLocaleString(this._locale())}</p>
            <h2>${this.t('qn_pdf_user_details')}</h2><table>${detailRows}</table><h2>${this.t('qn_pdf_answers')}</h2>${qBlocks}
            <div class="noprint" style="margin-top:20px;text-align:center;"><button onclick="window.print()" style="padding:10px 20px;font-size:1rem;background:#764ba2;color:#fff;border:none;border-radius:6px;cursor:pointer;">${this.t('qn_pdf_print')}</button></div>
            <script>window.onload=function(){setTimeout(function(){window.print();},400);};<\/script></body></html>`;
        const w = window.open('', '_blank');
        if (!w) { alert(this.t('qn_print_blocked')); return; }
        w.document.write(html); w.document.close();
    }

    renderTextInput(container, question, isLong) {
        const self = this;
        const savedAnswer = this.answers[question.id] || '';
        const inputType = isLong ? 'textarea' : 'input';
        const inputClass = isLong ? 'textarea-input' : 'text-input';

        let html = '';
        if (isLong) {
            html = `<textarea class="${inputClass}" id="answer_${question.id}" placeholder="${this.t('qn_type_answer')}">${savedAnswer}</textarea>`;
        } else {
            html = `<input type="text" class="${inputClass}" id="answer_${question.id}" placeholder="${this.t('qn_type_answer')}" value="${savedAnswer}">`;
        }

        container.innerHTML = html;

        // Add change event listener with proper context binding
        const input = container.querySelector(`#answer_${question.id}`);
        if (input) {
            input.addEventListener('change', function(e) {
                self.saveAnswer(question.id, e.target.value);
                document.getElementById('btnNext').disabled = false;
            });
            input.addEventListener('input', function(e) {
                self.saveAnswer(question.id, e.target.value);
                document.getElementById('btnNext').disabled = !self.isCurrentQuestionAnswered();
            });
        }
    }

    renderMultipleChoice(container, question) {
        const self = this;
        const savedAnswer = this.answers[question.id];
        const options = question.options || [];

        let html = '<div class="answer-group">';
        options.forEach((option, idx) => {
            const isSelected = savedAnswer === option;
            const checkedClass = isSelected ? 'selected' : '';
            html += `
                <label class="answer-label ${checkedClass}">
                    <input
                        type="radio"
                        name="answer_${question.id}"
                        value="${option}"
                        ${isSelected ? 'checked' : ''}
                    >
                    <div class="answer-text">${option}</div>
                </label>
            `;
        });
        html += '</div>';

        container.innerHTML = html;

        // Add change event listeners with proper context
        const radios = container.querySelectorAll('input[type="radio"]');
        radios.forEach(radio => {
            radio.addEventListener('change', function(e) {
                self.saveAnswer(question.id, e.target.value);
                console.log(`✅ Answer saved for ${question.id}: ${e.target.value}`);
                // Update UI
                container.querySelectorAll('.answer-label').forEach(label => {
                    label.classList.remove('selected');
                });
                e.target.closest('.answer-label').classList.add('selected');
                document.getElementById('btnNext').disabled = false;
            });
        });
    }

    renderListInput(container, question) {
        const self = this;
        const saved = this.answers[question.id] || '';
        const opts = question.options || [];
        container.innerHTML = `<select class="text-input" id="answer_${question.id}"><option value="">${this.t('qn_pick_from_list')}</option>${opts.map(o => `<option value="${o}" ${saved === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
        const sel = container.querySelector(`#answer_${question.id}`);
        sel.addEventListener('change', function (e) {
            self.saveAnswer(question.id, e.target.value);
            document.getElementById('btnNext').disabled = !self.isCurrentQuestionAnswered();
        });
    }

    renderNumberInput(container, question) {
        const self = this;
        const savedAnswer = this.answers[question.id] || '';

        // type=text (not number) so leading zeros are preserved exactly as entered
        const html = `
            <input
                type="text"
                inputmode="numeric"
                class="number-input"
                id="answer_${question.id}"
                placeholder="${this.t('qn_type_number')}"
                value="${savedAnswer}"
            >
            <small style="color:#888; display:block; margin-top:0.3rem;">${this.t('qn_number_note')}</small>
        `;

        container.innerHTML = html;

        const input = container.querySelector(`#answer_${question.id}`);
        input.addEventListener('input', function(e) {
            // keep digits only, preserve leading zeros (no numeric coercion)
            const cleaned = e.target.value.replace(/[^0-9]/g, '');
            if (cleaned !== e.target.value) e.target.value = cleaned;
            self.saveAnswer(question.id, e.target.value);
            document.getElementById('btnNext').disabled = !self.isCurrentQuestionAnswered();
        });
    }

    renderDateInput(container, question) {
        const cal = question.dateCalendar || 'both';

        let calSelector = '';
        if (cal === 'both') {
            calSelector = `
                <div style="margin-bottom:0.75rem;">
                    <strong style="display:block; margin-bottom:0.4rem;">${this.t('qn_pick_calendar')}</strong>
                    <label style="margin-left:1.5rem; cursor:pointer;">
                        <input type="radio" name="cal_${question.id}" value="gregorian" checked> ${this.t('conv_greg')}
                    </label>
                    <label style="cursor:pointer;">
                        <input type="radio" name="cal_${question.id}" value="hebrew"> ${this.t('conv_hebrew')}
                    </label>
                </div>`;
        }

        container.innerHTML = `
            ${calSelector}
            <div id="dateEntry_${question.id}"></div>
            <div id="dateResult_${question.id}" style="margin-top:0.75rem; font-size:0.95rem;"></div>
        `;

        const initialCal = cal === 'hebrew' ? 'hebrew' : 'gregorian';
        this.renderDateEntry(question, initialCal);

        if (cal === 'both') {
            container.querySelectorAll(`input[name="cal_${question.id}"]`).forEach(r => {
                r.addEventListener('change', (e) => this.renderDateEntry(question, e.target.value));
            });
        }
    }

    renderDateEntry(question, calendar) {
        const self = this;
        const entry = document.getElementById(`dateEntry_${question.id}`);
        const result = document.getElementById(`dateResult_${question.id}`);
        if (result) result.innerHTML = '';

        if (calendar === 'gregorian') {
            entry.innerHTML = `<input type="date" class="date-input" id="dateInput_${question.id}">`;
            const inp = document.getElementById(`dateInput_${question.id}`);
            inp.addEventListener('change', () => {
                if (inp.value) self.convertAndStoreDate(question, 'gregorian', inp.value);
            });
        } else {
            const months = { 1:'ניסן',2:'אייר',3:'סיוון',4:'תמוז',5:'אב',6:'אלול',7:'תשרי',8:'חשוון',9:'כסלו',10:'טבת',11:'שבט',12:'אדר',13:'אדר ב׳' };
            const monthOpts = Object.entries(months).map(([n, nm]) => `<option value="${n}">${nm}</option>`).join('');
            let dayOpts = `<option value="">${this.t('qn_day')}</option>`;
            for (let d = 1; d <= 30; d++) dayOpts += `<option value="${d}">${d}</option>`;
            entry.innerHTML = `
                <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                    <select id="hDay_${question.id}" style="padding:0.5rem;">${dayOpts}</select>
                    <select id="hMonth_${question.id}" style="padding:0.5rem;"><option value="">${this.t('qn_month')}</option>${monthOpts}</select>
                    <input type="number" id="hYear_${question.id}" placeholder="${this.t('qn_hebrew_year_ph')}" style="padding:0.5rem; width:150px;">
                </div>`;
            const trigger = () => {
                const d = document.getElementById(`hDay_${question.id}`).value;
                const m = document.getElementById(`hMonth_${question.id}`).value;
                const y = document.getElementById(`hYear_${question.id}`).value;
                if (d && m && y) self.convertAndStoreDate(question, 'hebrew', `${y}-${m}-${d}`);
            };
            document.getElementById(`hDay_${question.id}`).addEventListener('change', trigger);
            document.getElementById(`hMonth_${question.id}`).addEventListener('change', trigger);
            document.getElementById(`hYear_${question.id}`).addEventListener('input', trigger);
        }
    }

    async convertAndStoreDate(question, fromCal, dateStr) {
        const result = document.getElementById(`dateResult_${question.id}`);
        try {
            const r = await fetch('/api/convert-date', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ date: dateStr, from: fromCal })
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('qn_invalid_date'));
            // Store the Gregorian ISO as the canonical answer (consistent for matching).
            this.saveAnswer(question.id, d.gregorian.iso);
            // Keep both calendars for display/profile.
            this.dateDetails = this.dateDetails || {};
            this.dateDetails[question.id] = { gregorian: d.gregorian.iso, hebrew: d.hebrew.iso, display: { g: d.gregorian.display, h: d.hebrew.display } };
            result.innerHTML = `🗓️ ${this.t('conv_greg')}: <strong>${d.gregorian.display}</strong> &nbsp;|&nbsp; ${this.t('conv_hebrew')}: <strong>${d.hebrew.display}</strong>`;
            document.getElementById('btnNext').disabled = !this.isCurrentQuestionAnswered();
        } catch (e) {
            result.innerHTML = `<span style="color:#ef4444;">❌ ${e.message}</span>`;
            this.saveAnswer(question.id, '');
            document.getElementById('btnNext').disabled = true;
        }
    }

    isValidPhone(value) {
        // Must start with 0 (local) or + (international), then digits only. 9-15 digits total.
        return /^(0\d{8,9}|\+\d{9,14})$/.test(value);
    }

    renderPhoneInput(container, question) {
        const self = this;
        const savedAnswer = this.answers[question.id] || '';

        const html = `
            <input
                type="tel"
                class="phone-input"
                id="answer_${question.id}"
                placeholder="${this.t('qn_phone_ph')}"
                value="${savedAnswer}"
            >
            <small id="phoneHint_${question.id}" style="display:block; margin-top:0.3rem; color:#888;">${this.t('qn_phone_hint')}</small>
        `;

        container.innerHTML = html;

        const input = container.querySelector(`#answer_${question.id}`);
        const hint = container.querySelector(`#phoneHint_${question.id}`);

        const update = () => {
            // allow only a leading + and digits
            let v = input.value.replace(/(?!^)\+/g, '').replace(/[^0-9+]/g, '');
            if (v !== input.value) input.value = v;
            const valid = this.isValidPhone(v);
            if (!v) {
                hint.textContent = this.t('qn_phone_hint');
                hint.style.color = '#888';
            } else if (valid) {
                hint.textContent = this.t('qn_phone_valid');
                hint.style.color = '#10b981';
            } else {
                hint.textContent = this.t('qn_phone_invalid');
                hint.style.color = '#ef4444';
            }
            // only save a valid number as the answer
            this.saveAnswer(question.id, valid ? v : '');
            document.getElementById('btnNext').disabled = !this.isCurrentQuestionAnswered();
        };

        input.addEventListener('input', update);
        if (savedAnswer) update();
    }

    renderImportanceScale(container, question) {
        const savedImportance = this.importance[question.id] || '';

        let html = '<div style="margin-top: 1.5rem;">';
        html += `<label style="display: block; margin-bottom: 0.5rem; font-weight: bold;">${this.t('qn_importance_q')}</label>`;
        html += '<div class="importance-group" style="flex-wrap: wrap;">';

        for (let i = 0; i <= 10; i++) {
            const isSelected = savedImportance !== '' && savedImportance == i ? 'selected' : '';
            html += `
                <button
                    type="button"
                    class="importance-btn ${isSelected}"
                    data-importance="${i}"
                    onclick="return false;"
                    style="min-width: 36px; padding: 0.3rem 0.5rem;"
                >
                    ${i}
                </button>
            `;
        }

        html += '</div>';
        html += `<div class="importance-validation" data-qid="${question.id}" style="color: #ef4444; font-size: 0.85rem; margin-top: 0.3rem; display: none;">${this.t('qn_importance_required')}</div>`;
        html += '</div>';
        // Use insertAdjacentHTML (not innerHTML +=) so existing inputs keep their event listeners
        container.insertAdjacentHTML('beforeend', html);

        // Add click handlers
        const buttons = container.querySelectorAll('.importance-btn');
        buttons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const importance = btn.dataset.importance;
                this.saveImportance(question.id, importance);
                // Update UI
                container.querySelectorAll('.importance-btn').forEach(b => {
                    b.classList.remove('selected');
                });
                btn.classList.add('selected');
            });
        });
    }

    saveAnswer(questionId, answer) {
        this.answers[questionId] = answer;
        this.persistAnswers();
        console.log(`✅ Answer saved for question ${questionId}`);
    }

    saveImportance(questionId, importance) {
        this.importance[questionId] = importance;
        this.persistAnswers();
        console.log(`✅ Importance saved for question ${questionId}: ${importance}`);
    }

    persistAnswers() {
        try {
            const data = {
                answers: this.answers,
                importance: this.importance,
                mirrorAnswers: this.mirrorAnswers,
                savedAt: new Date().toISOString(),
                candidateId: auth.getUser().userId
            };
            localStorage.setItem('questionnaireAnswers', JSON.stringify(data));
        } catch (error) {
            console.error('Error saving answers:', error);
        }
    }

    isCurrentQuestionAnswered() {
        const question = this.currentQuestion();
        if (!question) return false;
        const a = this.answers[question.id];
        return a !== undefined && a !== '';
    }

    async nextQuestion() {
        const question = this.currentQuestion();
        if (!question) return;

        const answer = this.answers[question.id];

        if (question.required && !this.isCurrentQuestionAnswered()) {
            this.showError(this.t('qn_fill_before_next'));
            return;
        }

        // Importance is mandatory only if the flow node requires it (default: required), and never for a skipped question
        const node = (this.flow.nodes || {})[question.id] || {};
        const importanceRequired = node.requireImportance !== false && answer !== 'SKIPPED';
        if (importanceRequired && (this.importance[question.id] === undefined || this.importance[question.id] === '')) {
            const valDiv = document.querySelector(`.importance-validation[data-qid="${question.id}"]`);
            if (valDiv) valDiv.style.display = 'block';
            this.showError(this.t('qn_pick_importance'));
            return;
        }

        // Branch to the next question, then auto-save progress (so resume lands here)
        const nextId = this.computeNextId(question.id, answer);
        this.history.push(question.id);
        this.currentId = nextId;
        await this.saveProgressToServer();
        this.showCurrentQuestion();
    }

    previousQuestion() {
        if (this.history.length > 0) {
            this.currentId = this.history.pop();
            this.showCurrentQuestion();
        }
    }

    skipQuestion() {
        const question = this.currentQuestion();
        if (question && !question.required) {
            this.answers[question.id] = 'SKIPPED';
            this.nextQuestion();
        }
    }

    showCompletionScreen() {
        document.getElementById('questionnaireScreen').style.display = 'none';
        document.getElementById('completionScreen').style.display = 'block';

        // Save to backend
        this.submitAnswers();
    }

    async submitAnswers() {
        try {
            const response = await fetch('/api/candidates/submit-questionnaire', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${auth.getToken()}`
                },
                body: JSON.stringify({
                    answers: this.answers,
                    importance: this.importance,
                    mirrorAnswers: this.mirrorAnswers,
                    dateDetails: this.dateDetails || {},
                    completedAt: new Date().toISOString()
                })
            });

            const data = await response.json();

            if (response.ok) {
                console.log('✅ Questionnaire submitted successfully');
                // Clear localStorage
                localStorage.removeItem('questionnaireAnswers');
            } else {
                console.warn('⚠️ Server warning:', data.message);
            }
        } catch (error) {
            console.error('Error submitting questionnaire:', error);
            // Still show completion screen even if submission fails
        }
    }

    showError(message) {
        const container = document.getElementById('messageContainer');
        container.innerHTML = `<div class="error-message">❌ ${message}</div>`;
    }

    showSuccess(message) {
        const container = document.getElementById('messageContainer');
        container.innerHTML = `<div class="success-message">✅ ${message}</div>`;
    }
}

// Initialize questionnaire when page loads
let questionnaire;
document.addEventListener('DOMContentLoaded', () => {
    questionnaire = new Questionnaire();
});
