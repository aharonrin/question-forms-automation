// Dashboard logic

class Dashboard {
    constructor() {
        this.currentView = 'home';
        this.init();
    }

    async init() {
        // Verify user is logged in
        if (!auth.isLoggedIn()) {
            window.location.href = '/login.html';
            return;
        }

        // Sync language from the user's saved preference (first login on this device)
        if (typeof i18n !== 'undefined') {
            const user = auth.getUser();
            if (user.language && !localStorage.getItem('appLang')) {
                i18n.lang = user.language;
                localStorage.setItem('appLang', user.language);
            }
            i18n.applyDirection();
            i18n.renderSwitcher();

            // Re-render chrome and current view when the system language changes
            i18n.onChange = () => {
                this.setupUI();
                this.buildNavigation();
                this.switchView(this.currentView || 'home');
            };
        }

        const user = auth.getUser();
        if (await this.shouldShowWizard(user)) {
            this.startWizard();
            return;
        }

        this.setupUI();
        this.buildNavigation();
        this.showHomeView();
        this.applySecurityHardening();
    }

    async applySecurityHardening() {
        try {
            const s = await (await fetch('/api/security-settings', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json();
            const user = auth.getUser();
            // clear any previous hardening
            document.getElementById('secWatermark')?.remove();
            document.body.style.userSelect = '';
            document.oncontextmenu = null; document.oncopy = null;
            // main admin (and anyone allowed to export) is exempt per spec
            if (user.userType === 'main_admin') return;
            if (s.watermark) {
                const label = (user.username || '') + ' · ' + new Date().toLocaleDateString('he-IL');
                const wm = document.createElement('div');
                wm.id = 'secWatermark';
                wm.style.cssText = 'position:fixed; inset:0; pointer-events:none; z-index:9999; opacity:.07; overflow:hidden; user-select:none;';
                let inner = '';
                for (let i = 0; i < 80; i++) inner += `<span style="display:inline-block; transform:rotate(-30deg); margin:38px; font-size:18px; white-space:nowrap; color:#000;">${this._esc(label)}</span>`;
                wm.innerHTML = inner;
                document.body.appendChild(wm);
            }
            if (s.disableCopy) {
                document.body.style.userSelect = 'none';
                document.oncopy = (e) => { e.preventDefault(); return false; };
            }
            if (s.disableRightClick) {
                document.oncontextmenu = (e) => { e.preventDefault(); return false; };
            }
        } catch (e) { /* ignore */ }
    }

    async showAuditLogView() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<div class="card"><h2>${this.t('nav_audit_log')}</h2><div id="auditList"><p>📋 ${this.t('loading')}</p></div></div>`;
        try {
            const data = await (await fetch('/api/audit?limit=300', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json();
            const entries = data.entries || [];
            const rows = entries.map(e => `
                <tr style="border-bottom:1px solid #f0f0f0;">
                    <td style="padding:.4rem; color:#888; white-space:nowrap;">${e.at ? new Date(e.at).toLocaleString('he-IL') : ''}</td>
                    <td style="padding:.4rem;">${this._esc(e.username || '—')}</td>
                    <td style="padding:.4rem;"><span style="font-weight:600;">${e.method}</span> ${this._esc(e.path)}</td>
                    <td style="padding:.4rem; color:${(e.status >= 200 && e.status < 300) ? '#059669' : '#dc2626'};">${e.status}</td>
                </tr>`).join('');
            document.getElementById('auditList').innerHTML = entries.length
                ? `<p style="color:#555;">סה"כ ${data.total} רשומות (מוצגות ${entries.length} אחרונות)</p>
                   <table style="width:100%; border-collapse:collapse; font-size:.88rem;"><thead><tr style="text-align:right; color:#764ba2;">
                   <th style="padding:.4rem;">זמן</th><th style="padding:.4rem;">משתמש</th><th style="padding:.4rem;">פעולה</th><th style="padding:.4rem;">סטטוס</th></tr></thead><tbody>${rows}</tbody></table>`
                : '<p style="color:#888;">אין רשומות בלוג.</p>';
        } catch (e) { document.getElementById('auditList').innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    async showSecuritySettings() {
        const cc = document.getElementById('contentContainer');
        let s = { watermark: false, disableCopy: false, disableRightClick: false };
        try { s = await (await fetch('/api/security-settings', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json(); } catch {}
        cc.innerHTML = `
            <div class="card" style="max-width:600px;">
                <h2>🛡️ הגדרות אבטחה</h2>
                <p style="color:#555;">הקשחות חלות על כל המשתמשים <strong>למעט מנהל מערכת ראשי</strong>. הערה: לא ניתן למנוע צילום במצלמה חיצונית; אלו הקשחות תוכנה בלבד.</p>
                <label style="display:flex; align-items:center; gap:.5rem; margin:.6rem 0;"><input type="checkbox" id="secWm" ${s.watermark ? 'checked' : ''}> 💧 סימן-מים עם שם המשתמש על המסך</label>
                <label style="display:flex; align-items:center; gap:.5rem; margin:.6rem 0;"><input type="checkbox" id="secCopy" ${s.disableCopy ? 'checked' : ''}> 🚫 חסימת בחירת טקסט והעתקה</label>
                <label style="display:flex; align-items:center; gap:.5rem; margin:.6rem 0;"><input type="checkbox" id="secRc" ${s.disableRightClick ? 'checked' : ''}> 🚫 חסימת קליק ימני</label>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveSecuritySettings()">💾 שמירה</button> <button class="btn-secondary" onclick="dashboard.showSettingsView()">חזרה</button></div>
                <div id="secMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }
    async saveSecuritySettings() {
        const body = { watermark: document.getElementById('secWm').checked, disableCopy: document.getElementById('secCopy').checked, disableRightClick: document.getElementById('secRc').checked };
        try {
            const res = await fetch('/api/security-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMessage('✅ הגדרות האבטחה נשמרו (חלות על משתמשים שאינם מנהל ראשי)', 'success', 'secMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'secMsg'); }
    }

    // ===== First-login setup wizard (intro/tour) =====
    async shouldShowWizard(user) {
        if (user.mustChangePassword) return true;          // new user's first login
        if (user.wizardCompleted) {
            // already done — only re-show if user 1 marked fields that are still empty
            try {
                const res = await fetch('/api/settings/required-user-fields', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
                const { fields } = await res.json();
                const prof = user.profile || {};
                return (fields || []).some(f => !prof[f]);
            } catch { return false; }
        }
        return false;
    }

    async startWizard() {
        const user = auth.getUser();
        let required = [];
        try {
            const res = await fetch('/api/settings/required-user-fields', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            required = (await res.json()).fields || [];
        } catch {}

        this.wizard = {
            step: 0,
            required,
            needsPassword: !!user.mustChangePassword,
            passwordDone: false,
            data: {
                language: (typeof i18n !== 'undefined' ? i18n.lang : 'he'),
                questionsLanguage: (user.profile && user.profile.questionsLanguage) || 'he',
                profile: Object.assign({}, user.profile || {})
            }
        };
        this.wizard.steps = ['language'];
        if (this.wizard.needsPassword) this.wizard.steps.push('password');
        this.wizard.steps.push('details', 'finish');

        const hb = document.getElementById('homeBtn'); if (hb) hb.style.display = 'none';
        const ud = document.getElementById('userDisplay'); if (ud) ud.innerHTML = `<div class="user-info"><span>${user.profile?.firstName || user.username}</span></div>`;
        const lb = document.getElementById('logoutBtn');
        if (lb) { if (typeof i18n !== 'undefined') lb.textContent = i18n.t('logout'); lb.onclick = () => { if (confirm('האם אתה בטוח שברצונך להתנתק?')) auth.logout(); }; }
        if (typeof i18n !== 'undefined') i18n.onChange = () => this.renderWizard();

        this.renderWizard();
    }

    renderWizard() {
        const w = this.wizard;
        const stepId = w.steps[w.step];
        const titles = { language: 'שפה', password: 'שינוי סיסמא', details: 'פרטים אישיים', finish: 'סיום' };
        let body = '';
        if (stepId === 'language') body = this.wizardLanguageStep();
        else if (stepId === 'password') body = this.wizardPasswordStep();
        else if (stepId === 'details') body = this.wizardDetailsStep();
        else if (stepId === 'finish') body = this.wizardFinishStep();

        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:660px; margin:1.5rem auto;">
                <div style="display:flex; gap:.4rem; margin-bottom:1rem;">
                    ${w.steps.map((s, i) => `<div style="flex:1; height:7px; border-radius:4px; background:${i <= w.step ? '#764ba2' : '#e5e7eb'};"></div>`).join('')}
                </div>
                <p style="color:#888; margin:0 0 .2rem;">מסך ${w.step + 1} מתוך ${w.steps.length}</p>
                <h2 style="margin-top:0;">🚀 ברוך הבא! הגדרה ראשונית — ${titles[stepId]}</h2>
                ${body}
                <div id="wizardMessage" style="margin-top:.6rem;"></div>
                <div style="display:flex; justify-content:space-between; margin-top:1.3rem;">
                    <button class="btn-secondary" onclick="dashboard.wizardBack()" ${w.step === 0 ? 'style="visibility:hidden;"' : ''}>← הקודם</button>
                    <button class="btn-primary" onclick="dashboard.wizardNext()">${stepId === 'finish' ? '✅ סיום והתחלה' : 'הבא →'}</button>
                </div>
            </div>
        `;
    }

    wizardLanguageStep() {
        const cur = this.wizard.data.language;
        const ql = this.wizard.data.questionsLanguage;
        const sysBtn = (v, l) => `<button type="button" onclick="dashboard.wizardSetLang('${v}')" class="btn-secondary" style="${cur === v ? 'background:#764ba2;color:#fff;' : ''}">${l}</button>`;
        const qBtn = (v, l) => `<button type="button" onclick="dashboard.wizardSetQLang('${v}')" class="btn-secondary" style="${ql === v ? 'background:#764ba2;color:#fff;' : ''}">${l}</button>`;
        return `
            <p>בחר את שפת המערכת ואת שפת השאלון.</p>
            <label style="font-weight:600;">שפת המערכת</label>
            <div style="display:flex; gap:.5rem; margin:.4rem 0 1.2rem;">${sysBtn('he', 'עברית')}${sysBtn('en', 'English')}${sysBtn('yi', 'אידיש')}</div>
            <label style="font-weight:600;">שפת השאלון</label>
            <div style="display:flex; gap:.5rem; margin:.4rem 0 1.2rem;">${qBtn('he', 'עברית')}${qBtn('en', 'אנגלית')}${qBtn('yi', 'אידיש')}</div>
        `;
    }

    wizardSetLang(v) {
        this.wizard.data.language = v;
        if (typeof i18n !== 'undefined') i18n.setLang(v);  // live switch (triggers renderWizard via onChange)
        this.renderWizard();
    }

    wizardSetQLang(v) {
        this.wizard.data.questionsLanguage = v;
        this.renderWizard();
    }

    wizardPasswordStep() {
        return `
            <p>זוהי הכניסה הראשונה שלך. החלף את הסיסמא הראשונית (מספר הזיהוי) לסיסמא חזקה.</p>
            <div class="form-group"><label>סיסמא נוכחית (מספר הזיהוי)</label><input type="password" id="wizOldPw"></div>
            <div class="form-group"><label>סיסמא חדשה</label><input type="password" id="wizNewPw">
                <small style="color:#888; display:block; margin-top:.3rem;">לפחות 8 תווים | אות גדולה + קטנה | מספר | סימן מיוחד</small></div>
            <div class="form-group"><label>אימות סיסמא חדשה</label><input type="password" id="wizConfirmPw"></div>
        `;
    }

    wizardDetailsStep() {
        const p = this.wizard.data.profile || {};
        const req = this.wizard.required || [];
        const star = (k) => req.includes(k) ? ' <span style="color:#dc2626;">*</span>' : '';
        const esc = (s) => (s || '').toString().replace(/"/g, '&quot;');
        const txt = (k, label) => `<div class="form-group"><label>${label}${star(k)}</label><input type="text" id="wd_${k}" value="${esc(p[k])}"></div>`;
        const sel = (k, label, opts) => `<div class="form-group"><label>${label}${star(k)}</label><select id="wd_${k}">${opts.map(o => `<option value="${o.v}" ${p[k] === o.v ? 'selected' : ''}>${o.l}</option>`).join('')}</select></div>`;
        const titleSel = (k, label, opts) => `<div class="form-group" style="width:7.5rem;"><label style="font-size:.85rem;">${label}</label><select id="wd_${k}" style="width:100%;"><option value="">—</option>${opts.map(o => `<option value="${esc(o)}" ${p[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`;
        const titlesBefore = ['הבה"ח', "הב'", 'הרב', 'הרה"ג', 'הרה"צ', 'האדמו"ר', 'הר"ר', 'מר', "גב'"];
        const titlesAfter = ['ני"ו', 'הי"ו', 'שליט"א', 'ז"ל', 'זצ"ל'];
        return `
            <p>מלא את הפרטים האישיים שלך. שדות עם <span style="color:#dc2626;">*</span> הם חובה.</p>
            <div style="display:flex; gap:.5rem; margin-bottom:.5rem;">
                ${titleSel('titleBefore', 'תואר לפני השם', titlesBefore)}
                ${titleSel('titleAfter', 'תואר אחרי השם', titlesAfter)}
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:.5rem;">
                ${txt('firstName', 'שם פרטי')}
                ${txt('lastName', 'שם משפחה')}
                ${txt('fatherName', 'שם האב')}
                ${txt('motherName', 'שם האם')}
                ${sel('gender', 'מין', [{ v: '', l: '—' }, { v: 'male', l: 'זכר' }, { v: 'female', l: 'נקבה' }])}
                ${sel('maritalStatus', 'מצב אישי', [{ v: '', l: '—' }, { v: 'רווק/ה', l: 'רווק/ה' }, { v: 'גרוש/ה', l: 'גרוש/ה' }, { v: 'אלמן/ה', l: 'אלמן/ה' }, { v: 'פרוד/ה', l: 'פרוד/ה' }, { v: 'נשוי/ה', l: 'נשוי/ה' }])}
                ${txt('cellPhone', 'פלאפון')}
                ${txt('homePhone', 'טלפון בבית')}
                ${txt('city', 'עיר')}
                ${txt('occupation', 'עיסוק')}
            </div>
        `;
    }

    wizardFinishStep() {
        const u = auth.getUser();
        return `
            <p style="font-size:1.05rem;">הכל מוכן, ${this.wizard.data.profile.firstName || u.username}! 🎉</p>
            <p>סיימת את ההגדרה הראשונית. אפשר תמיד לשנות הגדרות נוספות (הרשאות, בני משפחה ועוד) מטאב <strong>הגדרות</strong>.</p>
            <p style="color:#888; font-size:.9rem;">לחיצה על "סיום והתחלה" תכניס אותך למערכת.</p>
        `;
    }

    captureWizardDetails() {
        const keys = ['titleBefore', 'titleAfter', 'firstName', 'lastName', 'fatherName', 'motherName', 'gender', 'maritalStatus', 'cellPhone', 'homePhone', 'city', 'occupation'];
        const p = this.wizard.data.profile;
        keys.forEach(k => { const el = document.getElementById('wd_' + k); if (el) p[k] = el.value.trim(); });
        if (p.cellPhone) p.phone = p.cellPhone;
    }

    wizardBack() {
        const stepId = this.wizard.steps[this.wizard.step];
        if (stepId === 'details') this.captureWizardDetails();
        this.wizard.step = Math.max(0, this.wizard.step - 1);
        this.renderWizard();
    }

    async wizardNext() {
        const w = this.wizard;
        const stepId = w.steps[w.step];

        if (stepId === 'language') {
            try {
                await fetch('/api/users/me/language', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ language: w.data.language })
                });
            } catch {}
        } else if (stepId === 'password') {
            const oldPw = document.getElementById('wizOldPw').value;
            const newPw = document.getElementById('wizNewPw').value;
            const confirmPw = document.getElementById('wizConfirmPw').value;
            if (newPw !== confirmPw) { this.showMessage('הסיסמאות אינן תואמות', 'error', 'wizardMessage'); return; }
            const errs = [];
            if (newPw.length < 8) errs.push('8 תווים');
            if (!/[a-z]/.test(newPw)) errs.push('אות קטנה');
            if (!/[A-Z]/.test(newPw)) errs.push('אות גדולה');
            if (!/[0-9]/.test(newPw)) errs.push('מספר');
            if (!/[!@#$%^&*()_+\-=\[\]{};:\'",.<>?/\\|`~]/.test(newPw)) errs.push('סימן מיוחד');
            if (errs.length) { this.showMessage('הסיסמא חסרה: ' + errs.join(', '), 'error', 'wizardMessage'); return; }
            try {
                const resp = await fetch('/api/auth/change-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw })
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || 'שגיאה');
                const user = auth.getUser(); user.mustChangePassword = false; localStorage.setItem('user', JSON.stringify(user)); auth.user = user;
                w.passwordDone = true;
            } catch (err) { this.showMessage(err.message, 'error', 'wizardMessage'); return; }
        } else if (stepId === 'details') {
            this.captureWizardDetails();
            const missing = (w.required || []).filter(k => !w.data.profile[k]);
            if (missing.length) { this.showMessage('יש למלא את כל שדות החובה המסומנים ב-*', 'error', 'wizardMessage'); return; }
            try {
                await fetch(`/api/users/${auth.getUser().userId}/profile`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ profile: w.data.profile })
                });
            } catch {}
        } else if (stepId === 'finish') {
            await this.finishWizard();
            return;
        }

        w.step++;
        this.renderWizard();
    }

    async finishWizard() {
        const w = this.wizard;
        try {
            await fetch('/api/users/me/wizard-complete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ language: w.data.language, questionsLanguage: w.data.questionsLanguage, profile: w.data.profile })
            });
        } catch {}
        // update local user state
        const user = auth.getUser();
        user.wizardCompleted = true;
        user.mustChangePassword = false;
        user.language = w.data.language;
        user.profile = Object.assign({}, user.profile || {}, w.data.profile, { questionsLanguage: w.data.questionsLanguage });
        localStorage.setItem('user', JSON.stringify(user));
        auth.user = user;
        // restore normal dashboard chrome + behaviour
        const hb = document.getElementById('homeBtn'); if (hb) hb.style.display = '';
        if (typeof i18n !== 'undefined') {
            i18n.onChange = () => { this.setupUI(); this.buildNavigation(); this.switchView(this.currentView || 'home'); };
        }
        this.setupUI();
        this.buildNavigation();
        this.showHomeView();
        this.applySecurityHardening();
    }

    showForcePasswordChange() {
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width: 500px; margin: 2rem auto;">
                <h2>🔐 חובה להחליף סיסמא</h2>
                <p style="color: #555; margin-bottom: 1rem; background: #fef3c7; padding: 0.75rem; border-radius: 5px;">
                    זוהי הכניסה הראשונה שלך למערכת. עליך להחליף את הסיסמא הראשונית לסיסמא חזקה.
                </p>
                <form id="forceChangeForm">
                    <div class="form-group">
                        <label>סיסמא נוכחית (מספר הזיהוי)</label>
                        <input type="password" id="fcOldPassword" required>
                    </div>
                    <div class="form-group">
                        <label>סיסמא חדשה</label>
                        <input type="password" id="fcNewPassword" required minlength="8">
                        <small style="color: #888; display: block; margin-top: 0.3rem;">
                            לפחות 8 תווים | אות גדולה + קטנה באנגלית | מספר | סימן מיוחד (@, #, !, $ וכו')
                        </small>
                    </div>
                    <div class="form-group">
                        <label>אימות סיסמא חדשה</label>
                        <input type="password" id="fcConfirmPassword" required>
                    </div>
                    <button type="submit" class="btn-primary">🔑 החלף סיסמא</button>
                </form>
                <div id="fcMessage"></div>
            </div>
        `;

        document.getElementById('forceChangeForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const oldPw = document.getElementById('fcOldPassword').value;
            const newPw = document.getElementById('fcNewPassword').value;
            const confirmPw = document.getElementById('fcConfirmPassword').value;

            if (newPw !== confirmPw) {
                this.showMessage('הסיסמאות אינן תואמות', 'error', 'fcMessage');
                return;
            }

            const pwErrors = [];
            if (newPw.length < 8) pwErrors.push('לפחות 8 תווים');
            if (!/[a-z]/.test(newPw)) pwErrors.push('אות קטנה באנגלית');
            if (!/[A-Z]/.test(newPw)) pwErrors.push('אות גדולה באנגלית');
            if (!/[0-9]/.test(newPw)) pwErrors.push('מספר');
            if (!/[!@#$%^&*()_+\-=\[\]{};:\'",.<>?/\\|`~]/.test(newPw)) pwErrors.push('סימן מיוחד');
            if (pwErrors.length) {
                this.showMessage('הסיסמא חסרה: ' + pwErrors.join(', '), 'error', 'fcMessage');
                return;
            }

            try {
                const resp = await fetch('/api/auth/change-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw })
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || 'שגיאה');

                const user = auth.getUser();
                user.mustChangePassword = false;
                localStorage.setItem('user', JSON.stringify(user));
                auth.user = user;

                this.showMessage('סיסמא שונתה בהצלחה! מעביר לדשבורד...', 'success', 'fcMessage');
                setTimeout(() => {
                    this.setupUI();
                    this.buildNavigation();
                    this.showHomeView();
                }, 1500);
            } catch (err) {
                this.showMessage(err.message, 'error', 'fcMessage');
            }
        });
    }

    setupUI() {
        // Setup logout button (translate label)
        const logoutBtn = document.getElementById('logoutBtn');
        if (typeof i18n !== 'undefined') logoutBtn.textContent = i18n.t('logout');
        logoutBtn.onclick = () => {
            if (confirm('האם אתה בטוח שברצונך להתנתק?')) {
                auth.logout();
            }
        };

        // "Menu" button — returns to the on-screen tile menu (replaces the side list)
        const homeBtn = document.getElementById('homeBtn');
        if (homeBtn) {
            if (typeof i18n !== 'undefined') homeBtn.textContent = '🏠 ' + i18n.t('menu');
            homeBtn.onclick = () => this.switchView('home');
        }

        // Display user info
        const user = auth.getUser();
        const userDisplay = document.getElementById('userDisplay');
        userDisplay.innerHTML = `
            <div class="user-info">
                <span>${user.profile?.firstName || user.username}</span>
                <small>(${this.getUserTypeLabel(user.userType)})</small>
            </div>
        `;
    }

    // Single declarative source of truth for what each user can reach.
    // Drives BOTH the side menu and the personalised home dashboard, so a
    // user only ever sees what they actually have access to (nothing else).
    getMenuItems() {
        const user = auth.getUser();
        const T = (k) => (typeof i18n !== 'undefined' ? i18n.t(k) : k);
        const isMain = user.userType === 'main_admin';

        const ALL = [
            { id: 'home',            icon: '🏠', label: T('nav_home'),            always: true },
            { id: 'profile',         icon: '👤', label: T('nav_profile'),         always: true },
            { id: 'change-password', icon: '🔐', label: T('nav_change_password'), always: true },
            { id: 'users',           icon: '👥', label: T('nav_users'),           perms: ['create_user', 'search_users', 'assign_user_permissions', 'manage_user_groups', 'manage_user_types'] },
            { id: 'categories',      icon: '📁', label: T('nav_categories'),      perms: ['add_categories', 'edit_category', 'approve_categories'] },
            { id: 'questions',       icon: '❓', label: T('nav_questions'),       perms: ['add_question', 'edit_question', 'approve_question', 'access_question_builder'] },
            { id: 'questionnaire-flow', icon: '🔀', label: T('nav_questionnaire_flow'), perms: ['edit_questionnaire_flow'] },
            { id: 'candidates',      icon: '👫', label: T('nav_candidates'),      perms: ['add_candidate', 'view_public_profile', 'view_private_profile'] },
            { id: 'matches',         icon: '💑', label: T('nav_matches'),         perms: ['request_group_match', 'request_private_match', 'send_offers'] },
            { id: 'recommendations', icon: '💬', label: T('nav_recommendations'), perms: ['add_recommendation', 'search_recommendations', 'approve_recommendation'] },
            { id: 'matchmaker-desk', icon: '🧑‍💼', label: T('nav_matchmaker_desk'), perms: ['access_matchmaker_desk'] },
            { id: 'candidate-desk',  icon: '🪑', label: T('nav_candidate_desk'),  userTypes: ['candidate', 'recommender', 'parent'] },
            { id: 'admin-messages',  icon: '📨', label: T('nav_admin_messages'),  userTypes: ['admin'] },
            { id: 'communities',     icon: '🏘️', label: T('nav_communities'),     perms: ['create_community', 'manage_community'] },
            { id: 'archive',         icon: '🏛️', label: T('nav_archive'),         perms: ['change_candidate_status', 'approve_candidate_status'] },
            { id: 'visibility-groups', icon: '👁️', label: T('nav_visibility_groups'), perms: ['manage_visibility_groups'] },
            { id: 'permissions',     icon: '🔑', label: T('nav_permissions'),     perms: ['add_permission_types'] },
            { id: 'audit-log',       icon: '📋', label: T('nav_audit_log'),       perms: ['view_audit_log'] },
            { id: 'statistics',      icon: '📊', label: T('nav_statistics'),      mainAdminOnly: true },
            { id: 'settings',        icon: '⚙️', label: T('nav_settings'),        mainAdminOnly: true },
            // candidate self-service
            { id: 'my-profile',      icon: '🪪', label: T('nav_my_profile'),      userTypes: ['candidate'] },
            { id: 'questionnaire',   icon: '📝', label: T('nav_questionnaire'),   userTypes: ['candidate'] },
            { id: 'offers',          icon: '💌', label: T('nav_offers'),          userTypes: ['candidate'] },
        ];

        return ALL.filter(item => {
            if (item.always) return true;
            if (item.mainAdminOnly) return isMain;
            if (isMain) return true;  // main admin reaches everything
            if (item.userTypes && !item.userTypes.includes(user.userType)) return false;
            if (item.perms) return item.perms.some(p => auth.hasPermission(p));
            return !!item.userTypes;  // user-type-gated item, already matched above
        });
    }

    buildNavigation() {
        const navMenu = document.getElementById('navMenu');
        if (!navMenu) return;
        const T = (k) => (typeof i18n !== 'undefined' ? i18n.t(k) : k);

        navMenu.innerHTML = `<h3>${T('menu')}</h3>`;
        const nav = document.createElement('ul');
        this.getMenuItems().forEach(item => {
            const li = document.createElement('li');
            const a = document.createElement('a');
            a.href = '#';
            a.textContent = item.label;
            a.onclick = (e) => {
                e.preventDefault();
                this.switchView(item.id);
            };
            li.appendChild(a);
            nav.appendChild(li);
        });
        navMenu.appendChild(nav);
    }

    switchView(viewId) {
        this.currentView = viewId;
        const contentContainer = document.getElementById('contentContainer');

        // Update active menu item
        document.querySelectorAll('#navMenu a').forEach(a => {
            a.classList.remove('active');
        });
        if (event && event.target) {
            event.target.classList.add('active');
        }

        switch (viewId) {
            case 'home':
                this.showHomeView();
                break;
            case 'profile':
                this.showProfileView();
                break;
            case 'change-password':
                this.showChangePasswordView();
                break;
            case 'users':
                this.showUsersView();
                break;
            case 'categories':
                this.showCategoriesView();
                break;
            case 'questions':
                this.showQuestionsView();
                break;
            case 'candidates':
                this.showCandidatesView();
                break;
            case 'matches':
                this.showMatchesView();
                break;
            case 'archive':
                this.showArchiveView();
                break;
            case 'statistics':
                this.showStatisticsView();
                break;
            case 'settings':
                this.showSettingsView();
                break;
            case 'permissions':
                this.showPermissionsManager();
                break;
            case 'visibility-groups':
                this.showVisibilityGroupsManager();
                break;
            case 'recommendations':
                this.showRecommendationsView();
                break;
            case 'matchmaker-desk':
                this.showMatchmakerDeskView();
                break;
            case 'candidate-desk':
                this.showCandidateDeskView();
                break;
            case 'admin-messages':
                this.showAdminMessagesView();
                break;
            case 'questionnaire-flow':
                this.showQuestionnaireFlowEditor();
                break;
            case 'audit-log':
                this.showAuditLogView();
                break;
            case 'communities':
                this.showCommunitiesView();
                break;
            case 'my-profile':
                this.showMyCandidateProfile();
                break;
            case 'questionnaire':
                this.showQuestionnaireLink();
                break;
            case 'offers':
                this.showOffersView();
                break;
            default:
                contentContainer.innerHTML = '<p>תצוגה זו עדיין לא פותחה</p>';
        }
    }

    t(key) {
        return (typeof i18n !== 'undefined') ? i18n.t(key) : key;
    }

    showHomeView() {
        const contentContainer = document.getElementById('contentContainer');
        const user = auth.getUser();

        // Personalised landing: cards only for the sections this user can reach.
        const cards = this.getMenuItems()
            .filter(i => i.id !== 'home')
            .map(i => {
                const title = (i.label || '').replace(/^[^\p{L}]+/u, '').trim() || i.label;
                return `
                    <div onclick="dashboard.switchView('${i.id}')" tabindex="0"
                         onkeydown="if(event.key==='Enter')dashboard.switchView('${i.id}')"
                         style="cursor:pointer; background:#fff; border:1px solid #e5e7eb; border-radius:12px; padding:1.8rem 1.2rem; text-align:center; box-shadow:0 1px 3px rgba(0,0,0,.06); transition:.15s;"
                         onmouseover="this.style.boxShadow='0 8px 22px rgba(118,75,162,.2)'; this.style.transform='translateY(-3px)'; this.style.borderColor='#764ba2';"
                         onmouseout="this.style.boxShadow='0 1px 3px rgba(0,0,0,.06)'; this.style.transform='none'; this.style.borderColor='#e5e7eb';">
                        <div style="font-size:2.9rem; line-height:1;">${i.icon || '▫️'}</div>
                        <div style="font-weight:700; font-size:1.05rem; margin-top:.6rem; color:#333;">${title}</div>
                    </div>`;
            }).join('');

        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('welcome')}, ${user.profile?.firstName || user.username}!</h2>
                <p style="color:#666; margin:0;"><strong>${this.t('role')}:</strong> ${this.getUserTypeLabel(user.userType)}</p>
            </div>
            <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:1.2rem; margin-top:1rem;">
                ${cards}
            </div>
        `;
    }

    showProfileView() {
        const contentContainer = document.getElementById('contentContainer');
        const user = auth.getUser();

        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('profile_title')}</h2>
                <form id="profileForm">
                    <div class="form-group">
                        <label>${this.t('first_name')}</label>
                        <input type="text" id="editFirstName" value="${user.profile?.firstName || ''}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('last_name')}</label>
                        <input type="text" id="editLastName" value="${user.profile?.lastName || ''}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('phone')}</label>
                        <input type="text" id="editPhone" value="${user.profile?.phone || ''}" placeholder="050-1234567" required style="width: 100%; padding: 0.75rem; border: 2px solid #e0e0e0; border-radius: 8px; font-size: 1rem; direction: ltr;">
                    </div>
                    <div class="form-group">
                        <label>${this.t('email')}</label>
                        <input type="email" id="editEmail" value="${user.email || ''}" required>
                    </div>
                    <button type="submit" class="btn-primary">${this.t('save_changes')}</button>
                </form>
                <div id="profileMessage"></div>
            </div>
        `;

        document.getElementById('profileForm').addEventListener('submit', async (e) => {
            e.preventDefault();

            try {
                const response = await fetch(`/api/users/${user.userId}/profile`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${auth.getToken()}`
                    },
                    body: JSON.stringify({
                        firstName: document.getElementById('editFirstName').value,
                        lastName: document.getElementById('editLastName').value,
                        phone: document.getElementById('editPhone').value,
                        email: document.getElementById('editEmail').value
                    })
                });

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data.error || this.t('profile_update_error'));
                }

                this.showMessage(this.t('profile_updated'), 'success', 'profileMessage');

                // Update local user data
                auth.user.profile = data.profile;
                auth.user.email = document.getElementById('editEmail').value;
                localStorage.setItem('user', JSON.stringify(auth.user));
            } catch (error) {
                this.showMessage(error.message || this.t('profile_update_error'), 'error', 'profileMessage');
            }
        });
    }

    showChangePasswordView() {
        const contentContainer = document.getElementById('contentContainer');

        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('change_password_title')}</h2>
                <form id="changePasswordForm">
                    <div class="form-group">
                        <label>${this.t('current_password')}</label>
                        <input type="password" id="oldPassword" placeholder="${this.t('enter_current_password')}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('new_password')}</label>
                        <input type="password" id="newPassword" placeholder="${this.t('enter_new_password')}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('confirm_password')}</label>
                        <input type="password" id="confirmPassword" placeholder="${this.t('confirm_password')}" required>
                    </div>
                    <button type="submit" class="btn-primary">${this.t('change_password_btn')}</button>
                </form>
                <div id="passwordMessage"></div>
            </div>
        `;

        document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
            e.preventDefault();

            const newPassword = document.getElementById('newPassword').value;
            const confirmPassword = document.getElementById('confirmPassword').value;

            if (newPassword !== confirmPassword) {
                this.showMessage(this.t('passwords_no_match'), 'error');
                return;
            }

            if (newPassword.length < 6) {
                this.showMessage(this.t('password_min_length'), 'error');
                return;
            }

            try {
                await auth.changePassword(
                    document.getElementById('oldPassword').value,
                    newPassword
                );
                this.showMessage(this.t('password_changed'), 'success');
                document.getElementById('changePasswordForm').reset();
            } catch (error) {
                this.showMessage(error.message || this.t('change_password_error'), 'error');
            }
        });
    }

    showUsersView() {
        if (!auth.hasPermission('create_user')) {
            document.getElementById('contentContainer').innerHTML = `<p>${this.t('no_permission')}</p>`;
            return;
        }

        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>👥 ניהול משתמשים</h2>
                <div style="margin-bottom: 1.5rem;">
                    <button class="btn-primary" onclick="dashboard.showCreateUserForm()" style="margin-left: 0.5rem;">+ יצירת משתמש חדש</button>
                    <button class="btn-primary" onclick="dashboard.showUserManagement()">⚙️ ניהול משתמשים</button>
                </div>

                <div id="usersContainer" style="margin-top: 1.5rem;">
                    <p>📋 טעינת רשימת משתמשים...</p>
                </div>
            </div>
        `;

        this.loadUsers();
    }

    async loadUsers() {
        try {
            const response = await fetch('/api/users', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('שגיאה בטעינת משתמשים');
            }

            const users = await response.json();
            const container = document.getElementById('usersContainer');

            if (!users.length) {
                container.innerHTML = '<p>אין משתמשים בעדיין</p>';
                return;
            }

            const table = `
                <table class="users-table">
                    <thead>
                        <tr>
                            <th>שם משתמש</th>
                            <th>דוא"ל</th>
                            <th>תפקיד</th>
                            <th>סטטוס</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${users.map(u => `
                            <tr ondblclick="dashboard.showUserDetails('${u.userId}')" style="cursor: pointer;">
                                <td>${u.username}</td>
                                <td>${u.email}</td>
                                <td>${this.getUserTypeLabel(u.userType)}</td>
                                <td>${u.status === 'active' ? '✅ פעיל' : '⏸️ לא פעיל'}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;

            container.innerHTML = table;
        } catch (error) {
            console.error('Load users failed:', error);
            document.getElementById('usersContainer').innerHTML = `<p style="color: red;">❌ שגיאה: ${error.message}</p>`;
        }
    }

    showUserManagement() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>⚙️ ניהול משתמשים לפי דרגות</h2>
                <div style="margin-bottom: 1.5rem;">
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('main_admin')" style="margin-left: 0.5rem;">🔴 מנהלים ראשיים</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('admin')">🟠 מנהלים</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('matchmaker')">🟡 שדכנים</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('candidate')">🟢 מועמדים</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('medical_matchmaker')" style="margin-left: 0.5rem;">🏥 שדכנים רפואיים</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('medical_expert')" style="margin-left: 0.5rem;">⚕️ מומחים רפואיים</button>
                </div>
                <div id="roleFilterResults"></div>
            </div>
        `;
    }

    async filterUsersByRole(role) {
        const resultsContainer = document.getElementById('roleFilterResults');
        resultsContainer.innerHTML = '<p>📋 טוען...</p>';

        try {
            const response = await fetch('/api/users', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error('שגיאה');

            const allUsers = await response.json();
            const filtered = allUsers.filter(u => u.userType === role);

            if (!filtered.length) {
                resultsContainer.innerHTML = `<p>אין משתמשים עם דרגה: ${this.getUserTypeLabel(role)}</p>`;
                return;
            }

            let html = `
                <h3>${this.getUserTypeLabel(role)} (${filtered.length})</h3>
                <table class="users-table" style="width: 100%; margin-top: 1rem;">
                    <thead>
                        <tr>
                            <th>שם משתמש</th>
                            <th>דוא"ל</th>
                            <th>סטטוס</th>
                            <th>פעולות</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            filtered.forEach(u => {
                html += `
                    <tr ondblclick="dashboard.showUserDetails('${u.userId}')" style="cursor: pointer;">
                        <td>${u.username}</td>
                        <td>${u.email}</td>
                        <td>${u.status === 'active' ? '✅' : '⏸️'}</td>
                        <td><button class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.9rem;" onclick="dashboard.showUserDetails('${u.userId}')">עריכה</button></td>
                    </tr>
                `;
            });

            html += `
                    </tbody>
                </table>
            `;

            resultsContainer.innerHTML = html;
        } catch (error) {
            resultsContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showUserDetails(userId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';

        try {
            const response = await fetch(`/api/users/${userId}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error('משתמש לא נמצא');

            const user = await response.json();

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>👤 פרטי משתמש</h2>
                    <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                        <p><strong>שם משתמש:</strong> ${user.username}</p>
                        <p><strong>דוא"ל:</strong> ${user.email}</p>
                        <p><strong>תפקיד:</strong> ${this.getUserTypeLabel(user.userType)}</p>
                        <p><strong>סטטוס:</strong> ${user.status === 'active' ? '✅ פעיל' : '⏸️ לא פעיל'}</p>
                        <p><strong>שם פרטי:</strong> ${user.profile?.firstName || '-'}</p>
                        <p><strong>שם משפחה:</strong> ${user.profile?.lastName || '-'}</p>
                        <p><strong>טלפון:</strong> ${user.profile?.phone || '-'}</p>
                    </div>
                    <button class="btn-primary" onclick="dashboard.showEditUserForm('${userId}')" style="margin-left: 0.5rem;">✏️ עריכת פרטים</button>
                    ${auth.hasPermission('edit_user_info') ? `<button class="btn-primary" onclick="dashboard.showPermissionsForm('${userId}')" style="margin-left: 0.5rem; background: #764ba2;">🔑 ניהול הרשאות</button>` : ''}
                    <button class="btn-secondary" onclick="dashboard.showUsersView()">חזור</button>
                </div>
            `;
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showEditUserForm(userId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';

        try {
            const response = await fetch(`/api/users/${userId}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error('משתמש לא נמצא');

            const user = await response.json();

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>✏️ עריכת פרטי משתמש</h2>
                    <form id="editUserForm">
                        <div class="form-group">
                            <label>שם פרטי</label>
                            <input type="text" id="editFirstName" value="${user.profile?.firstName || ''}" required>
                        </div>
                        <div class="form-group">
                            <label>שם משפחה</label>
                            <input type="text" id="editLastName" value="${user.profile?.lastName || ''}" required>
                        </div>
                        <div class="form-group">
                            <label>טלפון</label>
                            <input type="text" id="editPhone" value="${user.profile?.phone || ''}" placeholder="050-1234567" required>
                        </div>
                        <div class="form-group">
                            <label>דוא"ל</label>
                            <input type="email" id="editEmail" value="${user.email || ''}" required>
                        </div>
                        <button type="submit" class="btn-primary">💾 שמור שינויים</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showUserDetails('${userId}')">ביטול</button>
                    </form>
                    <div id="editUserMessage"></div>
                </div>
            `;

            document.getElementById('editUserForm').addEventListener('submit', async (e) => {
                e.preventDefault();

                try {
                    const updateResponse = await fetch(`/api/users/${userId}/profile`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${auth.getToken()}`
                        },
                        body: JSON.stringify({
                            firstName: document.getElementById('editFirstName').value,
                            lastName: document.getElementById('editLastName').value,
                            phone: document.getElementById('editPhone').value,
                            email: document.getElementById('editEmail').value
                        })
                    });

                    if (!updateResponse.ok) throw new Error('שגיאה בעדכון');

                    this.showMessage('פרטים עודכנו בהצלחה!', 'success', 'editUserMessage');
                    setTimeout(() => this.showUserDetails(userId), 1500);
                } catch (error) {
                    this.showMessage(error.message, 'error', 'editUserMessage');
                }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showPermissionsForm(userId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';

        try {
            const [catRes, response] = await Promise.all([
                fetch('/api/permissions', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } }),
                fetch(`/api/users/${userId}`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })
            ]);
            if (!catRes.ok) throw new Error('שגיאה בטעינת קטלוג ההרשאות');
            if (!response.ok) throw new Error('משתמש לא נמצא');
            const catData = await catRes.json();
            const ALL_PERMISSIONS = catData.permissions || [];
            const categories = catData.categories || {};
            const user = await response.json();
            const userPerms = user.permissions || [];

            // group the catalog by category for a readable layout
            const byCat = {};
            ALL_PERMISSIONS.forEach(p => { (byCat[p.category] = byCat[p.category] || []).push(p); });
            const checkboxes = Object.keys(byCat).map(cat => `
                <div style="grid-column: 1 / -1; margin: 0.7rem 0 0.2rem; font-weight: 700; color: #764ba2; border-bottom: 1px solid #eee;">${categories[cat] || cat}</div>
                ${byCat[cat].map(p => `
                    <label style="display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0; cursor: pointer;">
                        <input type="checkbox" name="perm" value="${p.key}" ${userPerms.includes(p.key) ? 'checked' : ''}
                            style="width: 18px; height: 18px; cursor: pointer;">
                        <span>${p.label}</span>
                        <small style="color: #888; font-size: 0.8rem;">(${p.key})</small>
                    </label>
                `).join('')}
            `).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>🔑 ניהול הרשאות — ${user.username}</h2>
                    <p style="color: #555; margin-bottom: 1rem;">תפקיד: <strong>${this.getUserTypeLabel(user.userType)}</strong></p>
                    <div style="display: flex; gap: 0.5rem; margin-bottom: 1rem;">
                        <button type="button" class="btn-secondary" onclick="dashboard.toggleAllPermissions(true)" style="font-size:0.85rem; padding:0.4rem 0.8rem;">✅ בחר הכל</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.toggleAllPermissions(false)" style="font-size:0.85rem; padding:0.4rem 0.8rem;">❌ נקה הכל</button>
                    </div>
                    <form id="permissionsForm">
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0 2rem; background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                            ${checkboxes}
                        </div>
                        <button type="submit" class="btn-primary">💾 שמור הרשאות</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showUserDetails('${userId}')">ביטול</button>
                    </form>
                    <div id="permissionsMessage"></div>
                </div>
            `;

            document.getElementById('permissionsForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const checked = [...document.querySelectorAll('input[name="perm"]:checked')].map(cb => cb.value);
                try {
                    const saveResponse = await fetch(`/api/users/${userId}/permissions`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${auth.getToken()}`
                        },
                        body: JSON.stringify({ permissions: checked })
                    });
                    if (!saveResponse.ok) {
                        const err = await saveResponse.json();
                        throw new Error(err.error || 'שגיאה בשמירה');
                    }
                    this.showMessage(`הרשאות עודכנו בהצלחה! (${checked.length} הרשאות)`, 'success', 'permissionsMessage');
                    setTimeout(() => this.showUserDetails(userId), 1500);
                } catch (error) {
                    this.showMessage(error.message, 'error', 'permissionsMessage');
                }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    toggleAllPermissions(checked) {
        document.querySelectorAll('input[name="perm"]').forEach(cb => cb.checked = checked);
    }

    // ===== Permissions catalog manager (data-driven add/edit/delete) =====
    async showPermissionsManager() {
        const T = (k) => (typeof i18n !== 'undefined' ? i18n.t(k) : k);
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>📋 ${T('loading')}</p>`;
        try {
            const res = await fetch('/api/permissions', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (!res.ok) throw new Error('שגיאה בטעינת ההרשאות');
            const { permissions, categories } = await res.json();
            this._permCache = permissions;

            const byCat = {};
            permissions.forEach(p => { (byCat[p.category] = byCat[p.category] || []).push(p); });
            const catOptions = Object.keys(categories).map(c => `<option value="${c}">${categories[c]}</option>`).join('');

            const groups = Object.keys(byCat).map(cat => `
                <h3 style="color:#764ba2; margin:1.2rem 0 0.4rem; border-bottom:2px solid #eee; padding-bottom:0.2rem;">
                    ${categories[cat] || cat} <small style="color:#999; font-weight:400;">(${byCat[cat].length})</small>
                </h3>
                <div style="display:grid; gap:0.3rem;">
                    ${byCat[cat].map(p => `
                        <div style="display:flex; align-items:center; gap:0.6rem; padding:0.4rem 0.6rem; background:#f9fafb; border-radius:5px;">
                            <span style="flex:1;">${p.label} <small style="color:#888;">(${p.key})</small></span>
                            ${p.protected
                                ? '<span title="הרשאת מערכת מוגנת" style="font-size:0.8rem; color:#999;">🔒 מוגן</span>'
                                : `<button class="btn-secondary" style="font-size:0.8rem; padding:0.25rem 0.6rem;" onclick="dashboard.editPermission('${p.key}')">✏️ עריכה</button>
                                   <button class="btn-secondary" style="font-size:0.8rem; padding:0.25rem 0.6rem; background:#dc2626; color:#fff;" onclick="dashboard.deletePermission('${p.key}')">🗑️ מחיקה</button>`}
                        </div>
                    `).join('')}
                </div>
            `).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${T('nav_permissions')}</h2>
                    <p style="color:#555;">סה"כ ${permissions.length} הרשאות. הרשאות מסומנות 🔒 משמשות את הקוד ולא ניתנות למחיקה. שאר ההרשאות ניתנות לעריכה/מחיקה, ותוכל להוסיף חדשות.</p>
                    <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:6px; margin:1rem 0;">
                        <h3 style="margin-top:0;">➕ הוספת הרשאה חדשה</h3>
                        <div style="display:grid; grid-template-columns: 1fr 1fr 1fr auto; gap:0.5rem; align-items:end;">
                            <div><label style="font-size:0.85rem;">מפתח (אנגלית קטנה)</label><input id="newPermKey" placeholder="לדוגמא: export_to_pdf" style="width:100%;"></div>
                            <div><label style="font-size:0.85rem;">תווית (תיאור)</label><input id="newPermLabel" placeholder="תיאור ההרשאה" style="width:100%;"></div>
                            <div><label style="font-size:0.85rem;">קטגוריה</label><select id="newPermCategory" style="width:100%;">${catOptions}</select></div>
                            <button class="btn-primary" onclick="dashboard.addPermission()">הוסף</button>
                        </div>
                        <div id="permManagerMessage" style="margin-top:0.5rem;"></div>
                    </div>
                    ${groups}
                </div>
            `;
        } catch (e) {
            contentContainer.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`;
        }
    }

    async addPermission() {
        const key = document.getElementById('newPermKey').value.trim();
        const label = document.getElementById('newPermLabel').value.trim();
        const category = document.getElementById('newPermCategory').value;
        if (!key || !label) { this.showMessage('חובה למלא מפתח ותווית', 'error', 'permManagerMessage'); return; }
        try {
            const res = await fetch('/api/permissions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ key, label, category })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה בהוספה');
            this.showMessage('✅ הרשאה נוספה בהצלחה', 'success', 'permManagerMessage');
            setTimeout(() => this.showPermissionsManager(), 800);
        } catch (e) {
            this.showMessage(e.message, 'error', 'permManagerMessage');
        }
    }

    async editPermission(key) {
        const perm = (this._permCache || []).find(p => p.key === key);
        const label = prompt('תווית חדשה להרשאה:', perm ? perm.label : '');
        if (label === null || !label.trim()) return;
        try {
            const res = await fetch(`/api/permissions/${key}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ label: label.trim() })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה בעדכון');
            this.showPermissionsManager();
        } catch (e) {
            alert('❌ ' + e.message);
        }
    }

    async deletePermission(key) {
        if (!confirm(`למחוק את ההרשאה "${key}"? היא תוסר גם מכל המשתמשים שמשויכים אליה.`)) return;
        try {
            const res = await fetch(`/api/permissions/${key}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה במחיקה');
            this.showPermissionsManager();
        } catch (e) {
            alert('❌ ' + e.message);
        }
    }

    // ===== Visibility groups manager (named audiences) =====
    async showVisibilityGroupsManager() {
        const T = (k) => this.t(k);
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>📋 ${T('loading')}</p>`;
        try {
            const res = await fetch('/api/visibility-groups', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (!res.ok) throw new Error('שגיאה בטעינת קבוצות נראות');
            const { groups } = await res.json();
            this._vgCache = groups;
            const USER_TYPES = ['admin', 'matchmaker', 'medical_matchmaker', 'medical_expert', 'recommender', 'candidate'];

            const summary = (g) => g.everyone
                ? '🌍 כל המשתמשים'
                : ((g.audienceTypes && g.audienceTypes.length)
                    ? g.audienceTypes.map(t => this.getUserTypeLabel(t)).join(', ')
                    : '🔒 רק המשתמש והמנהל הראשי');

            const list = groups.map(g => `
                <div style="display:flex; align-items:center; gap:.6rem; padding:.7rem; background:#f9fafb; border:1px solid #eee; border-radius:8px; margin-bottom:.5rem;">
                    <div style="flex:1;">
                        <strong>${g.name}</strong> ${g.system ? '<small style="color:#999;">🔒 ברירת מחדל</small>' : ''}
                        ${g.description ? `<div style="color:#777; font-size:.85rem;">${g.description}</div>` : ''}
                        <div style="color:#555; font-size:.85rem; margin-top:.2rem;">👁️ רואים: ${summary(g)}</div>
                    </div>
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.editVisibilityGroup('${g.id}')">✏️ עריכה</button>
                    ${g.system ? '' : `<button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.deleteVisibilityGroup('${g.id}')">🗑️ מחיקה</button>`}
                </div>
            `).join('');

            const typeChecks = USER_TYPES.map(t => `
                <label style="display:inline-flex; align-items:center; gap:.3rem; margin:.2rem .8rem .2rem 0;">
                    <input type="checkbox" class="vgType" value="${t}"> ${this.getUserTypeLabel(t)}
                </label>`).join('');

            cc.innerHTML = `
                <div class="card">
                    <h2>${T('nav_visibility_groups')}</h2>
                    <p style="color:#555;">הגדר קבוצות נראות בעלות שם. אחר כך — על כל שאלה/מידע מסמנים קבוצה במקום לעבור שדה-שדה. המשתמש עצמו והמנהל הראשי תמיד רואים את המידע.</p>

                    <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin:1rem 0;">
                        <h3 id="vgFormTitle" style="margin-top:0;">➕ קבוצה חדשה</h3>
                        <input type="hidden" id="vgEditingId" value="">
                        <div class="form-group"><label>שם הקבוצה</label><input id="vgName" placeholder="לדוגמא: רק שדכנים בכירים" style="width:100%;"></div>
                        <div class="form-group"><label>תיאור (לא חובה)</label><input id="vgDesc" placeholder="תיאור קצר" style="width:100%;"></div>
                        <label style="display:flex; align-items:center; gap:.4rem; margin:.4rem 0;">
                            <input type="checkbox" id="vgEveryone" onchange="dashboard.toggleVgEveryone()"> 🌍 גלוי לכל המשתמשים
                        </label>
                        <div id="vgTypesWrap"><label style="font-weight:600;">או — סוגי משתמש שיכולים לראות:</label><div style="margin-top:.3rem;">${typeChecks}</div></div>
                        <div style="margin-top:.7rem;">
                            <button class="btn-primary" onclick="dashboard.saveVisibilityGroup()">💾 שמירה</button>
                            <button class="btn-secondary" onclick="dashboard.showVisibilityGroupsManager()">ניקוי</button>
                        </div>
                        <div id="vgMessage" style="margin-top:.5rem;"></div>
                    </div>

                    <h3>קבוצות קיימות (${groups.length})</h3>
                    ${list}
                </div>
            `;
        } catch (e) {
            cc.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`;
        }
    }

    toggleVgEveryone() {
        const on = document.getElementById('vgEveryone').checked;
        document.getElementById('vgTypesWrap').style.opacity = on ? '.4' : '1';
        document.querySelectorAll('.vgType').forEach(cb => cb.disabled = on);
    }

    editVisibilityGroup(id) {
        const g = (this._vgCache || []).find(x => x.id === id);
        if (!g) return;
        document.getElementById('vgFormTitle').textContent = '✏️ עריכת קבוצה: ' + g.name;
        document.getElementById('vgEditingId').value = g.id;
        document.getElementById('vgName').value = g.name;
        document.getElementById('vgDesc').value = g.description || '';
        document.getElementById('vgEveryone').checked = !!g.everyone;
        document.querySelectorAll('.vgType').forEach(cb => { cb.checked = (g.audienceTypes || []).includes(cb.value); });
        this.toggleVgEveryone();
        document.getElementById('vgName').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async saveVisibilityGroup() {
        const id = document.getElementById('vgEditingId').value;
        const name = document.getElementById('vgName').value.trim();
        const description = document.getElementById('vgDesc').value.trim();
        const everyone = document.getElementById('vgEveryone').checked;
        const audienceTypes = [...document.querySelectorAll('.vgType:checked')].map(cb => cb.value);
        if (!name) { this.showMessage('חובה למלא שם לקבוצה', 'error', 'vgMessage'); return; }
        try {
            const url = id ? `/api/visibility-groups/${id}` : '/api/visibility-groups';
            const res = await fetch(url, {
                method: id ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ name, description, everyone, audienceTypes })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה בשמירה');
            this.showVisibilityGroupsManager();
        } catch (e) {
            this.showMessage(e.message, 'error', 'vgMessage');
        }
    }

    async deleteVisibilityGroup(id) {
        const g = (this._vgCache || []).find(x => x.id === id);
        if (!confirm(`למחוק את הקבוצה "${g ? g.name : id}"?`)) return;
        try {
            const res = await fetch(`/api/visibility-groups/${id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה במחיקה');
            this.showVisibilityGroupsManager();
        } catch (e) {
            alert('❌ ' + e.message);
        }
    }

    // ===== Recommendations system (part 4) =====
    REC_USER_TYPES() { return ['admin', 'matchmaker', 'medical_matchmaker', 'medical_expert', 'recommender', 'candidate', 'parent', 'senior_matchmaker', 'rabbinical_matchmaker']; }

    showRecommendationsView() {
        const T = (k) => this.t(k);
        const cc = document.getElementById('contentContainer');
        const canAdd = auth.hasPermission('add_recommendation');
        cc.innerHTML = `
            <div class="card">
                <h2>${T('nav_recommendations')}</h2>
                ${canAdd ? `<button class="btn-primary" onclick="dashboard.showAddRecommendationForm()">➕ הוספת המלצה</button>` : ''}
                <div style="display:grid; grid-template-columns:1fr 1fr 1fr auto; gap:.5rem; align-items:end; margin:1rem 0; background:#f9fafb; padding:.8rem; border-radius:8px;">
                    <div><label style="font-size:.85rem;">שם המומלץ</label><input id="recQRecommended" style="width:100%;"></div>
                    <div><label style="font-size:.85rem;">שם הממליץ</label><input id="recQRecommender" style="width:100%;"></div>
                    <div><label style="font-size:.85rem;">נושא</label><input id="recQTopic" style="width:100%;"></div>
                    <button class="btn-secondary" onclick="dashboard.loadRecommendations()">🔍 חיפוש</button>
                </div>
                <div id="recList"><p>📋 ${T('loading')}</p></div>
            </div>
        `;
        this.loadRecommendations();
    }

    async loadRecommendations() {
        const cont = document.getElementById('recList');
        const g = (id) => (document.getElementById(id)?.value || '').trim();
        const qs = new URLSearchParams();
        if (g('recQRecommended')) qs.set('recommendedName', g('recQRecommended'));
        if (g('recQRecommender')) qs.set('recommenderName', g('recQRecommender'));
        if (g('recQTopic')) qs.set('topic', g('recQTopic'));
        try {
            const res = await fetch('/api/recommendations?' + qs.toString(), { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this._recCache = data.recommendations || [];
            cont.innerHTML = this._recCache.length
                ? this._recCache.map(r => this.recCardHtml(r)).join('')
                : '<p style="color:#888;">לא נמצאו המלצות.</p>';
        } catch (e) { cont.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    recStatusBadge(s) {
        const m = { draft: ['📝 טיוטה', '#6b7280'], pending: ['🟡 ממתין לאישור', '#d97706'], published: ['🟢 פורסם', '#059669'], archived: ['🗄️ ארכיון', '#6b7280'] };
        const [t, c] = m[s] || [s, '#6b7280'];
        return `<span style="color:${c}; font-weight:600; font-size:.85rem;">${t}</span>`;
    }

    recCardHtml(r) {
        const esc = (s) => (s || '').toString().replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
        const id = r.recommendationId;
        const A = [];
        if (r.status === 'pending' && (auth.hasPermission('approve_recommendation') || auth.hasPermission('publish_recommendation')))
            A.push(`<button class="btn-secondary" style="font-size:.8rem; background:#059669; color:#fff;" onclick="dashboard.recPublish('${id}')">✅ אישור ופרסום</button>`);
        if (r.status === 'published')
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recDelete('${id}','publication')">⤺ הסר מפרסום</button>`);
        if (r.status !== 'archived' && auth.hasPermission('archive_recommendation'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recDelete('${id}','archive')">🗄️ לארכיון</button>`);
        if (auth.hasPermission('set_recommendation_viewers'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recViewers('${id}')">👁️ מורשי צפייה</button>`);
        if (auth.hasPermission('rate_recommendation_reliability'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recRate('${id}')">⭐ דרג אמינות</button>`);
        if (auth.hasPermission('delete_recommendation'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.recDelete('${id}','full')">🗑️ מחק</button>`);
        const rel = (r.reliabilityRating != null) ? `<span style="font-size:.85rem; color:#b45309;">⭐ אמינות ${r.reliabilityRating}/10</span>` : '';
        const content = esc(r.content || '');
        return `
            <div style="border:1px solid #e5e7eb; border-radius:8px; padding:1rem; margin-bottom:.7rem; background:#fff;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:.5rem;">
                    <strong>${esc(r.topic) || '(ללא נושא)'}</strong>
                    <div style="display:flex; gap:.7rem; align-items:center;">${rel}${this.recStatusBadge(r.status)}</div>
                </div>
                <div style="color:#555; font-size:.9rem; margin:.3rem 0;">
                    מומלץ: <strong>${esc(r.recommendedName) || '—'}</strong> · ממליץ: <strong>${esc(r.recommenderName) || '—'}</strong>
                    ${r.relationship ? ` · קשר: ${esc(r.relationship)}` : ''}
                </div>
                <div style="color:#333; white-space:pre-wrap; margin:.4rem 0;">${content.slice(0, 350)}${content.length > 350 ? '…' : ''}</div>
                ${r.notes ? `<div style="color:#888; font-size:.85rem;">הערות: ${esc(r.notes)}</div>` : ''}
                <div style="display:flex; flex-wrap:wrap; gap:.4rem; margin-top:.6rem;">${A.join('')}</div>
            </div>
        `;
    }

    async recPublish(id) { if (confirm('לאשר ולפרסם את ההמלצה?')) this._recAction(`/api/recommendations/${id}/publish`, 'POST'); }
    async recDelete(id, mode) {
        const msg = { publication: 'להסיר את ההמלצה מפרסום?', archive: 'להעביר את ההמלצה לארכיון?', full: 'למחוק את ההמלצה לגמרי? פעולה בלתי הפיכה!' }[mode];
        if (confirm(msg)) this._recAction(`/api/recommendations/${id}?mode=${mode}`, 'DELETE');
    }
    async recRate(id) {
        const v = prompt('דירוג אמינות ההמלצה (0-10):');
        if (v !== null && v.trim() !== '') this._recAction(`/api/recommendations/${id}/reliability`, 'PUT', { rating: v.trim() });
    }
    async _recAction(url, method, body) {
        try {
            const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: body ? JSON.stringify(body) : undefined });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.loadRecommendations();
        } catch (e) { alert('❌ ' + e.message); }
    }

    showAddRecommendationForm() {
        const u = auth.getUser(); const prof = u.profile || {};
        const recName = [prof.titleBefore, prof.firstName, prof.lastName, prof.titleAfter].filter(Boolean).join(' ') || u.username;
        const esc = (s) => (s || '').toString().replace(/"/g, '&quot;');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:720px;">
                <h2>➕ הוספת המלצה</h2>
                <div class="form-group"><label>שם המומלץ</label><input id="recRecommended" placeholder="שם מלא של המומלץ"></div>
                <div class="form-group"><label>שם הממליץ</label><input id="recRecommender" value="${esc(recName)}"></div>
                <div class="form-group"><label>הקשר בין הממליץ למומלץ (גילוי נאות)</label><input id="recRelationship" placeholder="לדוגמא: שכן / חבר / מלמד..."></div>
                <div class="form-group"><label>נושא ההמלצה</label><input id="recTopic"></div>
                <div class="form-group"><label>תוכן ההמלצה <span style="color:#dc2626;">*</span></label><textarea id="recContent" rows="5" style="width:100%;"></textarea></div>
                <div class="form-group"><label>הערות</label><input id="recNotes"></div>
                <h3 style="color:#764ba2; border-bottom:1px solid #eee;">מי רשאי לצפות?</h3>
                <p style="font-size:.85rem; color:#888;">המומלץ והמנהל הראשי תמיד נכללים אוטומטית.</p>
                <label style="display:flex; align-items:center; gap:.4rem; margin:.3rem 0;"><input type="checkbox" id="recEveryone" onchange="dashboard.recToggleEveryone()"> 🌍 גלוי לכל המשתמשים</label>
                <div id="recTypesWrap" style="display:flex; flex-wrap:wrap; gap:.6rem; margin:.3rem 0;">
                    ${this.REC_USER_TYPES().map(t => `<label style="display:inline-flex; align-items:center; gap:.3rem;"><input type="checkbox" class="recVisType" value="${t}"> ${this.getUserTypeLabel(t)}</label>`).join('')}
                </div>
                <h3 style="color:#764ba2; border-bottom:1px solid #eee;">תזמון פרסום</h3>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:.5rem;">
                    <div class="form-group"><label>זמן פרסום</label><select id="recTiming"><option value="immediate">מיידי</option><option value="future">עתידי</option><option value="limited">מוגבל בזמן</option></select></div>
                    <div class="form-group"><label>משך הפרסום</label><select id="recDuration"><option value="forever">לתמיד</option><option value="period">לתקופה</option></select></div>
                    <div class="form-group"><label>תאריך התחלה</label><input type="date" id="recStart"></div>
                    <div class="form-group"><label>תאריך סיום</label><input type="date" id="recEnd"></div>
                </div>
                <div style="margin-top:1rem;">
                    <button class="btn-primary" onclick="dashboard.submitRecommendation()">💾 שמירה ושליחה לאישור</button>
                    <button class="btn-secondary" onclick="dashboard.showRecommendationsView()">ביטול</button>
                </div>
                <div id="recAddMessage" style="margin-top:.5rem;"></div>
            </div>
        `;
    }

    recToggleEveryone() {
        const on = document.getElementById('recEveryone').checked;
        document.getElementById('recTypesWrap').style.opacity = on ? '.4' : '1';
        document.querySelectorAll('.recVisType').forEach(cb => cb.disabled = on);
    }

    async submitRecommendation() {
        const g = (id) => (document.getElementById(id)?.value || '').trim();
        const content = g('recContent');
        if (!content) { this.showMessage('חובה למלא את תוכן ההמלצה', 'error', 'recAddMessage'); return; }
        const body = {
            recommendedName: g('recRecommended'), recommenderName: g('recRecommender'),
            relationship: g('recRelationship'), topic: g('recTopic'), content, notes: g('recNotes'),
            visibility: {
                everyone: document.getElementById('recEveryone').checked,
                audienceTypes: [...document.querySelectorAll('.recVisType:checked')].map(cb => cb.value),
                audienceUsers: []
            },
            publishTiming: g('recTiming') || 'immediate', duration: g('recDuration') || 'forever',
            publishStart: g('recStart') || null, publishEnd: g('recEnd') || null
        };
        try {
            const res = await fetch('/api/recommendations', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMessage('✅ ' + (data.message || 'נשמר'), 'success', 'recAddMessage');
            setTimeout(() => this.showRecommendationsView(), 1200);
        } catch (e) { this.showMessage(e.message, 'error', 'recAddMessage'); }
    }

    recViewers(id) {
        const r = (this._recCache || []).find(x => x.recommendationId === id);
        if (!r) return;
        const vis = r.visibility || {};
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:600px;">
                <h2>👁️ מורשי צפייה — ${(r.topic || 'המלצה')}</h2>
                <p style="font-size:.85rem; color:#888;">המומלץ והמנהל הראשי תמיד רואים.</p>
                <label style="display:flex; align-items:center; gap:.4rem; margin:.4rem 0;"><input type="checkbox" id="rvEveryone" ${vis.everyone ? 'checked' : ''} onchange="dashboard.rvToggle()"> 🌍 גלוי לכל המשתמשים</label>
                <div id="rvTypes" style="display:flex; flex-wrap:wrap; gap:.6rem; margin:.4rem 0;">
                    ${this.REC_USER_TYPES().map(t => `<label style="display:inline-flex; align-items:center; gap:.3rem;"><input type="checkbox" class="rvType" value="${t}" ${(vis.audienceTypes || []).includes(t) ? 'checked' : ''}> ${this.getUserTypeLabel(t)}</label>`).join('')}
                </div>
                <div style="margin-top:1rem;">
                    <button class="btn-primary" onclick="dashboard.saveRecViewers('${id}')">💾 שמירה</button>
                    <button class="btn-secondary" onclick="dashboard.showRecommendationsView()">חזרה</button>
                </div>
                <div id="rvMessage" style="margin-top:.5rem;"></div>
            </div>
        `;
        this.rvToggle();
    }
    rvToggle() {
        const on = document.getElementById('rvEveryone').checked;
        document.getElementById('rvTypes').style.opacity = on ? '.4' : '1';
        document.querySelectorAll('.rvType').forEach(cb => cb.disabled = on);
    }
    async saveRecViewers(id) {
        const body = { visibility: { everyone: document.getElementById('rvEveryone').checked, audienceTypes: [...document.querySelectorAll('.rvType:checked')].map(cb => cb.value), audienceUsers: [] } };
        try {
            const res = await fetch(`/api/recommendations/${id}/viewers`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showRecommendationsView();
        } catch (e) { this.showMessage(e.message, 'error', 'rvMessage'); }
    }

    // ===== Matchmaker & candidate desks (parts 6-7) =====
    _esc(s) { return (s || '').toString().replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

    // ===== Questionnaire flow editor (part 3, stage 1) =====
    async showQuestionnaireFlowEditor() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>📋 ${this.t('loading')}</p>`;
        let questions = [], flow = { startQuestionId: null, nodes: {} };
        try {
            const qd = await (await fetch('/api/questions', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json();
            questions = Array.isArray(qd) ? qd : (qd.questions || []);
            flow = await (await fetch('/api/questionnaire/flow', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json();
        } catch {}
        this._flowQuestions = questions;
        this._flowOpts = {};
        this._flow = { startQuestionId: flow.startQuestionId || (questions[0] ? questions[0].questionId : null), nodes: flow.nodes || {} };
        questions.forEach(q => { if (!this._flow.nodes[q.questionId]) this._flow.nodes[q.questionId] = { defaultNext: null, branches: [], priorityLevel: 1, requireImportance: true }; });
        this.renderFlowEditor();
    }

    renderFlowEditor() {
        const qs = this._flowQuestions, flow = this._flow;
        const short = (t) => this._esc((t || '').slice(0, 45));
        const nextOpts = (sel) => `<option value="">— סיום השאלון —</option>` + qs.map(q => `<option value="${q.questionId}" ${sel === q.questionId ? 'selected' : ''}>${short(q.text)}</option>`).join('');
        const startOpts = qs.map(q => `<option value="${q.questionId}" ${flow.startQuestionId === q.questionId ? 'selected' : ''}>${short(q.text)}</option>`).join('');
        const cards = qs.map(q => {
            const n = flow.nodes[q.questionId];
            const opts = (q.options && q.options.length) ? q.options : ((q.type === 'yesno' || q.type === 'yes_no' || q.type === 'boolean') ? ['כן', 'לא'] : []);
            this._flowOpts[q.questionId] = opts;
            const branchRows = opts.map((o, oi) => {
                const b = (n.branches || []).find(x => x.answer === o);
                return `<div style="display:flex; gap:.5rem; align-items:center; margin:.2rem 0;"><span style="min-width:120px; font-size:.85rem;">אם "${this._esc(o)}" →</span><select onchange="dashboard.setBranch('${q.questionId}',${oi},this.value)" style="flex:1;">${nextOpts(b ? b.next : '')}</select></div>`;
            }).join('');
            return `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.8rem; margin-bottom:.6rem;">
                    <strong>${short(q.text)}</strong> <small style="color:#888;">(${q.type || '—'})</small>
                    <div style="display:grid; grid-template-columns:auto 1fr; gap:.5rem 1rem; margin-top:.5rem; align-items:center;">
                        <label style="font-size:.85rem;">דרגת קדימות</label>
                        <input type="number" min="1" value="${n.priorityLevel || 1}" onchange="dashboard.setFlowField('${q.questionId}','priorityLevel',this.value)" style="width:80px;">
                        <label style="font-size:.85rem;">דירוג חשיבות חובה</label>
                        <input type="checkbox" ${n.requireImportance ? 'checked' : ''} onchange="dashboard.setFlowField('${q.questionId}','requireImportance',this.checked)" style="width:18px; height:18px;">
                        <label style="font-size:.85rem;">שאלת מראה (מה מקובל מהמין השני)</label>
                        <input type="checkbox" ${n.mirror ? 'checked' : ''} onchange="dashboard.setFlowField('${q.questionId}','mirror',this.checked)" style="width:18px; height:18px;">
                        <label style="font-size:.85rem;">שאלה הבאה (ברירת מחדל)</label>
                        <select onchange="dashboard.setFlowField('${q.questionId}','defaultNext',this.value)">${nextOpts(n.defaultNext)}</select>
                    </div>
                    ${branchRows ? `<div style="margin-top:.5rem; background:#f9fafb; padding:.5rem; border-radius:6px;"><div style="font-size:.85rem; font-weight:600; margin-bottom:.2rem;">🔀 הסתעפות לפי תשובה (גובר על ברירת המחדל):</div>${branchRows}</div>` : ''}
                </div>`;
        }).join('');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${this.t('nav_questionnaire_flow')}</h2>
                <p style="color:#555;">קבע את סדר השאלות, ההסתעפות לפי תשובות, ודרגות הקדימות.</p>
                <div class="form-group"><label>שאלה ראשונה בשאלון</label><select id="flowStart">${startOpts}</select></div>
                <div>${cards || '<p style="color:#888;">אין שאלות. הוסף שאלות תחילה במכין השאלות.</p>'}</div>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveFlow()">💾 שמירת סדר השאלון</button></div>
                <div id="flowMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }

    setFlowField(qid, field, value) {
        const n = this._flow.nodes[qid]; if (!n) return;
        if (field === 'priorityLevel') n.priorityLevel = parseInt(value) || 1;
        else if (field === 'requireImportance' || field === 'mirror') n[field] = value;
        else n[field] = value || null;
    }
    setBranch(qid, optIndex, next) {
        const n = this._flow.nodes[qid]; if (!n) return;
        const answer = (this._flowOpts[qid] || [])[optIndex];
        if (answer == null) return;
        n.branches = (n.branches || []).filter(b => b.answer !== answer);
        if (next) n.branches.push({ answer, next });
    }
    async saveFlow() {
        this._flow.startQuestionId = document.getElementById('flowStart')?.value || this._flow.startQuestionId;
        try {
            const res = await fetch('/api/questionnaire/flow', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(this._flow) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMessage('✅ סדר השאלון נשמר', 'success', 'flowMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'flowMsg'); }
    }

    showMatchmakerDeskView() {
        const can = (p) => auth.hasPermission(p);
        const canManage = can('approve_candidate_assignment') || can('approve_unassign_candidate') || can('manage_assigned_candidates');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${this.t('nav_matchmaker_desk')}</h2>
                <div style="display:flex; gap:.5rem; flex-wrap:wrap; margin-bottom:1rem;">
                    ${(can('add_recommendation') || can('search_recommendations')) ? `<button class="btn-secondary" onclick="dashboard.switchView('recommendations')">💬 המלצות</button>` : ''}
                    <button class="btn-secondary" onclick="dashboard.switchView('matches')">💑 התאמות</button>
                </div>
                ${can('request_candidate_assignment') ? `
                <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin-bottom:1rem;">
                    <h3 style="margin-top:0;">➕ בקשת שיוך מועמד</h3>
                    <div style="display:flex; gap:.5rem; align-items:end;">
                        <div style="flex:1;"><label>מועמד</label><select id="asgCandidate" style="width:100%;"></select></div>
                        <button class="btn-primary" onclick="dashboard.requestAssignment()">שלח בקשה</button>
                    </div>
                    <div id="asgReqMsg" style="margin-top:.4rem;"></div>
                </div>` : ''}
                <h3>המועמדים שלי</h3>
                <div id="myAssignments"><p>📋 טוען…</p></div>
                ${canManage ? `<h3 style="margin-top:1.5rem;">בקשות ממתינות לאישור</h3><div id="pendingAssignments"><p>📋 טוען…</p></div>` : ''}
                <h3 style="margin-top:1.5rem;">📨 פנייה להנהלה</h3>
                ${(can('suggest_to_admin') || can('contact_management')) ? `
                <div style="background:#f9fafb; border:1px solid #eee; padding:1rem; border-radius:8px;">
                    <select id="msgKind" style="margin-bottom:.4rem;"><option value="suggestion">הצעה (שאלה/קטגוריה/עבודה)</option><option value="contact">הודעה/הערה כללית</option></select>
                    <input id="msgSubject" placeholder="נושא" style="width:100%; margin-bottom:.4rem;">
                    <textarea id="msgBody" rows="3" placeholder="תוכן הפנייה" style="width:100%;"></textarea>
                    <button class="btn-primary" style="margin-top:.4rem;" onclick="dashboard.sendAdminMessage()">שליחה</button>
                    <div id="msgSendMsg" style="margin-top:.4rem;"></div>
                </div>` : '<p style="color:#888;">אין לך הרשאה לשלוח פנייה.</p>'}
            </div>`;
        this.loadMyAssignments();
        if (canManage) this.loadPendingAssignments();
        if (can('request_candidate_assignment')) this.loadAssignableCandidates();
    }

    async loadAssignableCandidates() {
        const sel = document.getElementById('asgCandidate'); if (!sel) return;
        try {
            const res = await fetch('/api/candidates', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            const cands = Array.isArray(data) ? data : (data.candidates || []);
            sel.innerHTML = cands.map(c => { const p = c.profile || {}; const nm = ((p.firstName || '') + ' ' + (p.lastName || '')).trim() || c.candidateId; return `<option value="${c.candidateId}">${this._esc(nm)}</option>`; }).join('');
        } catch {}
    }

    async requestAssignment() {
        const cid = document.getElementById('asgCandidate')?.value;
        if (!cid) { this.showMessage('בחר מועמד', 'error', 'asgReqMsg'); return; }
        try {
            const res = await fetch('/api/assignments', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ candidateId: cid }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMessage('✅ ' + (data.message || 'נשלח'), 'success', 'asgReqMsg');
            this.loadMyAssignments();
        } catch (e) { this.showMessage(e.message, 'error', 'asgReqMsg'); }
    }

    async loadMyAssignments() {
        const cont = document.getElementById('myAssignments'); if (!cont) return;
        try {
            const res = await fetch('/api/assignments?scope=mine', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            this._asgCache = data.assignments || [];
            const lbl = { requested: '🟡 ממתין לאישור', approved: '🟢 משויך', rejected: '🔴 נדחה', unassign_requested: '🟠 ממתין לביטול' };
            cont.innerHTML = this._asgCache.length ? this._asgCache.map(a => `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.7rem; margin-bottom:.5rem; display:flex; justify-content:space-between; align-items:center; gap:.5rem;">
                    <span><strong>${this._esc(a.candidateName)}</strong> · <small>${lbl[a.status] || a.status}</small></span>
                    <div style="display:flex; gap:.4rem; flex-wrap:wrap;">
                        ${a.status === 'approved' ? `
                          ${auth.hasPermission('log_candidate_interaction') ? `<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.showInteractions('${a.assignmentId}')">📝 יומן (${(a.interactions || []).length})</button>` : ''}
                          ${auth.hasPermission('rate_assigned_candidates') ? `<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.showAssignmentRating('${a.assignmentId}')">⭐ דירוג</button>` : ''}
                          ${auth.hasPermission('request_unassign_candidate') ? `<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.requestUnassign('${a.assignmentId}')">בקשת ביטול</button>` : ''}
                        ` : ''}
                    </div>
                </div>`).join('') : '<p style="color:#888;">אין מועמדים משויכים.</p>';
        } catch (e) { cont.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    async loadPendingAssignments() {
        const cont = document.getElementById('pendingAssignments'); if (!cont) return;
        try {
            const res = await fetch('/api/assignments?scope=pending', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            cont.innerHTML = (data.assignments || []).map(a => `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.7rem; margin-bottom:.5rem; display:flex; justify-content:space-between; align-items:center; gap:.5rem;">
                    <span><strong>${this._esc(a.candidateName)}</strong> → ${this._esc(a.matchmakerName)} · <small>${a.status === 'unassign_requested' ? 'בקשת ביטול' : 'בקשת שיוך'}</small></span>
                    <div style="display:flex; gap:.4rem;">
                        ${a.status === 'requested'
                            ? (auth.hasPermission('approve_candidate_assignment') ? `<button class="btn-secondary" style="font-size:.8rem; background:#059669; color:#fff;" onclick="dashboard.approveAssignment('${a.assignmentId}','approve')">אשר</button><button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.approveAssignment('${a.assignmentId}','reject')">דחה</button>` : '')
                            : (auth.hasPermission('approve_unassign_candidate') ? `<button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.approveUnassign('${a.assignmentId}')">אשר ביטול</button>` : '')}
                    </div>
                </div>`).join('') || '<p style="color:#888;">אין בקשות ממתינות.</p>';
        } catch (e) { cont.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    approveAssignment(id, action) { this._asgAction(`/api/assignments/${id}/${action}`, 'PUT'); }
    requestUnassign(id) { if (confirm('לשלוח בקשת ביטול שיוך?')) this._asgAction(`/api/assignments/${id}/unassign-request`, 'POST'); }
    approveUnassign(id) { if (confirm('לאשר ביטול השיוך?')) this._asgAction(`/api/assignments/${id}/unassign-approve`, 'PUT'); }
    async _asgAction(url, method) {
        try {
            const res = await fetch(url, { method, headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.loadMyAssignments(); this.loadPendingAssignments();
        } catch (e) { alert('❌ ' + e.message); }
    }

    showInteractions(id) {
        const a = (this._asgCache || []).find(x => x.assignmentId === id); if (!a) return;
        const rows = (a.interactions || []).map(i => `<div style="border-bottom:1px solid #f0f0f0; padding:.4rem 0;"><small style="color:#888;">${new Date(i.at).toLocaleString('he-IL')} · ${this._esc(i.byName)}</small><div>${this._esc(i.text)}</div></div>`).join('');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:640px;">
                <h2>📝 יומן אינטראקציה — ${this._esc(a.candidateName)}</h2>
                <div style="margin:1rem 0;">${rows || '<p style="color:#888;">אין רישומים.</p>'}</div>
                <textarea id="intText" rows="3" placeholder="הוסף רישום…" style="width:100%;"></textarea>
                <div style="margin-top:.5rem;"><button class="btn-primary" onclick="dashboard.addInteraction('${id}')">הוסף</button> <button class="btn-secondary" onclick="dashboard.showMatchmakerDeskView()">חזרה</button></div>
                <div id="intMsg"></div>
            </div>`;
    }
    async addInteraction(id) {
        const text = document.getElementById('intText').value.trim(); if (!text) { this.showMessage('מלא תוכן', 'error', 'intMsg'); return; }
        try {
            const res = await fetch(`/api/assignments/${id}/interactions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ text }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            await this.loadMyAssignments(); this.showInteractions(id);
        } catch (e) { this.showMessage(e.message, 'error', 'intMsg'); }
    }

    async showAssignmentRating(id) {
        const a = (this._asgCache || []).find(x => x.assignmentId === id); if (!a) return;
        let cats = [];
        try { cats = (await (await fetch('/api/rating-categories', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).categories || []; } catch {}
        const r = a.ratings || {};
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:520px;">
                <h2>⭐ דירוג מועמד — ${this._esc(a.candidateName)}</h2>
                ${cats.map(c => `<div class="form-group"><label>${this._esc(c)} (0-10)</label><input type="number" min="0" max="10" id="rate_${this._esc(c)}" value="${r[c] ?? ''}" style="width:90px;"></div>`).join('')}
                <div style="margin-top:.5rem;"><button class="btn-primary" onclick='dashboard.saveRating("${id}", ${JSON.stringify(cats)})'>שמירה</button> <button class="btn-secondary" onclick="dashboard.showMatchmakerDeskView()">חזרה</button></div>
                <div id="rateMsg"></div>
            </div>`;
    }
    async saveRating(id, cats) {
        const ratings = {};
        cats.forEach(c => { const v = document.getElementById('rate_' + c)?.value; if (v !== '' && v != null) ratings[c] = v; });
        try {
            const res = await fetch(`/api/assignments/${id}/ratings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ ratings }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMatchmakerDeskView();
        } catch (e) { this.showMessage(e.message, 'error', 'rateMsg'); }
    }

    async sendAdminMessage() {
        const kind = document.getElementById('msgKind')?.value || 'contact';
        const subject = document.getElementById('msgSubject')?.value.trim() || '';
        const body = document.getElementById('msgBody')?.value.trim() || '';
        if (!body) { this.showMessage('מלא תוכן', 'error', 'msgSendMsg'); return; }
        try {
            const res = await fetch('/api/admin-messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ kind, subject, body }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMessage('✅ הפנייה נשלחה להנהלה', 'success', 'msgSendMsg');
            if (document.getElementById('msgSubject')) document.getElementById('msgSubject').value = '';
            document.getElementById('msgBody').value = '';
        } catch (e) { this.showMessage(e.message, 'error', 'msgSendMsg'); }
    }

    showCandidateDeskView() {
        const can = (p) => auth.hasPermission(p);
        const tiles = [{ v: 'questionnaire', i: '📝', l: 'השאלון שלי' }];
        if (can('add_recommendation') || can('search_recommendations')) tiles.push({ v: 'recommendations', i: '💬', l: 'המלצות' });
        tiles.push({ v: 'my-profile', i: '🪪', l: 'הפרופיל שלי' }, { v: 'profile', i: '⚙️', l: 'הגדרות' });
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${this.t('nav_candidate_desk')}</h2>
                <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:1rem; margin:1rem 0;">
                    ${tiles.map(t => `<div onclick="dashboard.switchView('${t.v}')" style="cursor:pointer; background:#fff; border:1px solid #e5e7eb; border-radius:10px; padding:1.2rem; text-align:center;"><div style="font-size:2rem;">${t.i}</div><div style="font-weight:700; margin-top:.4rem;">${t.l}</div></div>`).join('')}
                </div>
                ${(can('suggest_to_admin') || can('contact_management')) ? `
                <h3>📨 צור קשר עם ההנהלה</h3>
                <div style="background:#f9fafb; border:1px solid #eee; padding:1rem; border-radius:8px;">
                    <input type="hidden" id="msgKind" value="contact">
                    <input id="msgSubject" placeholder="נושא" style="width:100%; margin-bottom:.4rem;">
                    <textarea id="msgBody" rows="3" placeholder="תוכן" style="width:100%;"></textarea>
                    <button class="btn-primary" style="margin-top:.4rem;" onclick="dashboard.sendAdminMessage()">שליחה</button>
                    <div id="msgSendMsg"></div>
                </div>` : ''}
            </div>`;
    }

    async showAdminMessagesView() {
        document.getElementById('contentContainer').innerHTML = `<div class="card"><h2>${this.t('nav_admin_messages')}</h2><div id="msgList"><p>📋 טוען…</p></div></div>`;
        try {
            const res = await fetch('/api/admin-messages', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            const kindL = { suggestion: '💡 הצעה', contact: '✉️ הודעה', question_suggestion: '❓ הצעת שאלה' };
            document.getElementById('msgList').innerHTML = (data.messages || []).map(m => `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.8rem; margin-bottom:.5rem; ${m.status === 'handled' ? 'opacity:.6;' : ''}">
                    <div style="display:flex; justify-content:space-between; gap:.5rem;">
                        <strong>${kindL[m.kind] || m.kind} · ${this._esc(m.subject) || '(ללא נושא)'}</strong>
                        <small style="color:#888;">${this._esc(m.fromName)} · ${new Date(m.createdAt).toLocaleString('he-IL')}</small>
                    </div>
                    <div style="margin:.3rem 0; white-space:pre-wrap;">${this._esc(m.body)}</div>
                    ${data.isAdmin ? `<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.toggleMessageHandled('${m.messageId}')">${m.status === 'handled' ? '↩️ פתח מחדש' : '✅ סמן כטופל'}</button>` : ''}
                </div>`).join('') || '<p style="color:#888;">אין פניות.</p>';
        } catch (e) { document.getElementById('msgList').innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }
    async toggleMessageHandled(id) {
        try {
            const res = await fetch(`/api/admin-messages/${id}/handled`, { method: 'PUT', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (!res.ok) throw new Error((await res.json()).error || 'שגיאה');
            this.showAdminMessagesView();
        } catch (e) { alert('❌ ' + e.message); }
    }

    // ===== Communities (+ rabbinical) =====
    async showCommunitiesView() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>📋 ${this.t('loading')}</p>`;
        let comms = [];
        try { comms = (await (await fetch('/api/communities', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).communities || []; } catch {}
        this._commCache = comms;
        const PARTS = [['users', 'משתמשים'], ['questions', 'מכין השאלות'], ['questionnaire', 'שאלון'], ['recommendations', 'המלצות'], ['matching', 'התאמות'], ['desks', 'שולחנות עבודה'], ['settings', 'הגדרות']];
        const ruleLabel = { community_first: 'קודם בקהילה ואז כללי', community_only: 'רק בתוך הקהילה', global: 'מרחב כללי' };
        const list = comms.map(c => `
            <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.8rem; margin-bottom:.5rem;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong>${this._esc(c.name)}</strong> <small style="color:#888;">${c.kind === 'rabbinical' ? '📜 רבני' : '🏘️ קהילה'}</small>
                </div>
                ${c.description ? `<div style="color:#777; font-size:.85rem;">${this._esc(c.description)}</div>` : ''}
                <div style="color:#555; font-size:.85rem; margin-top:.2rem;">כלל התאמה: ${ruleLabel[c.settings && c.settings.matchingRule] || '—'} · מערכות פעילות: ${((c.settings && c.settings.enabledParts) || []).length}</div>
                <div style="margin-top:.5rem; display:flex; gap:.4rem;">
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.editCommunity('${c.id}')">✏️ עריכה</button>
                    <button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.deleteCommunity('${c.id}')">🗑️ מחיקה</button>
                </div>
            </div>`).join('');
        const partsChecks = PARTS.map(([k, l]) => `<label style="display:inline-flex; align-items:center; gap:.3rem; margin:.2rem .8rem .2rem 0;"><input type="checkbox" class="commPart" value="${k}"> ${l}</label>`).join('');
        cc.innerHTML = `
            <div class="card">
                <h2>${this.t('nav_communities')}</h2>
                <p style="color:#555;">כל קהילה מקבלת הגדרות נפרדות. מנהל ראשי מגדיר אילו מערכות פעילות בקהילה וכלל ההתאמה שלה.</p>
                <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin:1rem 0;">
                    <h3 id="commFormTitle" style="margin-top:0;">➕ קהילה חדשה</h3>
                    <input type="hidden" id="commEditId" value="">
                    <div class="form-group"><label>שם הקהילה</label><input id="commName" style="width:100%;"></div>
                    <div class="form-group"><label>תיאור</label><input id="commDesc" style="width:100%;"></div>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:.5rem;">
                        <div class="form-group"><label>סוג</label><select id="commKind"><option value="community">קהילה</option><option value="rabbinical">שידוכים רבניים</option></select></div>
                        <div class="form-group"><label>כלל התאמה</label><select id="commRule"><option value="community_first">קודם בקהילה ואז כללי</option><option value="community_only">רק בתוך הקהילה</option><option value="global">מרחב כללי</option></select></div>
                    </div>
                    <div class="form-group"><label>מערכות פעילות בקהילה</label><div style="margin-top:.3rem;">${partsChecks}</div></div>
                    <button class="btn-primary" onclick="dashboard.saveCommunity()">💾 שמירה</button>
                    <button class="btn-secondary" onclick="dashboard.showCommunitiesView()">ניקוי</button>
                    <div id="commMsg" style="margin-top:.5rem;"></div>
                </div>
                <h3>קהילות קיימות (${comms.length})</h3>
                ${list || '<p style="color:#888;">אין קהילות עדיין.</p>'}
            </div>`;
    }

    editCommunity(id) {
        const c = (this._commCache || []).find(x => x.id === id); if (!c) return;
        document.getElementById('commFormTitle').textContent = '✏️ עריכת קהילה: ' + c.name;
        document.getElementById('commEditId').value = c.id;
        document.getElementById('commName').value = c.name;
        document.getElementById('commDesc').value = c.description || '';
        document.getElementById('commKind').value = c.kind || 'community';
        document.getElementById('commRule').value = (c.settings && c.settings.matchingRule) || 'community_first';
        const parts = (c.settings && c.settings.enabledParts) || [];
        document.querySelectorAll('.commPart').forEach(cb => { cb.checked = parts.includes(cb.value); });
        document.getElementById('commName').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async saveCommunity() {
        const id = document.getElementById('commEditId').value;
        const name = document.getElementById('commName').value.trim();
        if (!name) { this.showMessage('חובה למלא שם קהילה', 'error', 'commMsg'); return; }
        const body = {
            name, description: document.getElementById('commDesc').value.trim(),
            kind: document.getElementById('commKind').value,
            settings: { matchingRule: document.getElementById('commRule').value, enabledParts: [...document.querySelectorAll('.commPart:checked')].map(cb => cb.value) }
        };
        try {
            const url = id ? `/api/communities/${id}` : '/api/communities';
            const res = await fetch(url, { method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showCommunitiesView();
        } catch (e) { this.showMessage(e.message, 'error', 'commMsg'); }
    }

    async deleteCommunity(id) {
        const c = (this._commCache || []).find(x => x.id === id);
        if (!confirm(`למחוק את הקהילה "${c ? c.name : id}"? המשתמשים ינותקו ממנה.`)) return;
        try {
            const res = await fetch(`/api/communities/${id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showCommunitiesView();
        } catch (e) { alert('❌ ' + e.message); }
    }

    showCreateUserForm() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>➕ יצירת משתמש חדש</h2>
                <form id="createUserForm">
                    <div class="form-group">
                        <label>שם משתמש (אותיות אנגליות ומספרים בלבד)</label>
                        <div style="display:flex; gap:0.5rem; align-items:center;">
                            <input type="text" id="newUsername" placeholder="לדוגמא: MosheCohen1" required pattern="^[A-Za-z][A-Za-z0-9]{2,}$" style="flex:1;">
                            <button type="button" class="btn-secondary" onclick="dashboard.checkUsernameAvailability()" style="padding:0.4rem 0.8rem; font-size:0.85rem;">🔍 בדוק זמינות</button>
                        </div>
                        <div id="usernameStatus" style="margin-top:0.3rem; font-size:0.85rem;"></div>
                    </div>
                    <div class="form-group">
                        <label>מספר זיהוי (ת.ז. / מספר אחר — ישמש כסיסמא ראשונית)</label>
                        <input type="text" id="newUserIdNumber" placeholder="מספר זיהוי" required>
                    </div>
                    <div class="form-group">
                        <label>דוא"ל</label>
                        <input type="email" id="newUserEmail" placeholder="דוא"ל" required>
                    </div>
                    <div class="form-group">
                        <label>תפקיד</label>
                        <select id="newUserType" required>
                            <option value="">בחר תפקיד</option>
                            <option value="main_admin">מנהל מערכת ראשי</option>
                            <option value="admin">מנהל מערכת כללי</option>
                            <option value="community_admin">מנהל קהילה ראשי</option>
                            <option value="community_support">מנהל קהילה תומך</option>
                            <option value="matchmaker">שדכן</option>
                            <option value="medical_expert">יועץ רפואי</option>
                            <option value="medical_matchmaker">שדכן רפואי</option>
                            <option value="recommender">ממליץ</option>
                            <option value="candidate">מועמד</option>
                            <option value="parent">הורה</option>
                            <option value="senior_matchmaker">שדכן בכיר</option>
                            <option value="rabbinical_matchmaker">שדכן רבני</option>
                        </select>
                    </div>

                    <h3 style="margin:1.4rem 0 .5rem; color:#764ba2; border-bottom:1px solid #eee; padding-bottom:.2rem;">פרטים אישיים</h3>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:.6rem;">
                        <div class="form-group"><label>תואר לפני השם</label><select id="nuTitleBefore"><option value="">—</option><option>הבה"ח</option><option>הב'</option><option>הרב</option><option>הרה"ג</option><option>הרה"צ</option><option>האדמו"ר</option><option>הר"ר</option><option>מר</option><option>גב'</option></select></div>
                        <div class="form-group"><label>תואר אחרי השם המלא</label><select id="nuTitleAfter"><option value="">—</option><option>ני"ו</option><option>הי"ו</option><option>שליט"א</option><option>ז"ל</option><option>זצ"ל</option></select></div>
                        <div class="form-group"><label>שם פרטי</label><input type="text" id="nuFirstName"></div>
                        <div class="form-group"><label>שם משפחה</label><input type="text" id="nuLastName"></div>
                        <div class="form-group"><label>שם האב</label><input type="text" id="nuFatherName"></div>
                        <div class="form-group"><label>שם האם</label><input type="text" id="nuMotherName"></div>
                        <div class="form-group"><label>שם נעורים של האם</label><input type="text" id="nuMotherMaiden"></div>
                        <div class="form-group"><label>עיסוק</label><input type="text" id="nuOccupation"></div>
                        <div class="form-group"><label>מין</label><select id="nuGender"><option value="">—</option><option value="male">זכר</option><option value="female">נקבה</option></select></div>
                        <div class="form-group"><label>מצב אישי</label><select id="nuMarital"><option value="">—</option><option>רווק/ה</option><option>גרוש/ה</option><option>אלמן/ה</option><option>פרוד/ה</option><option>נשוי/ה</option></select></div>
                    </div>

                    <h3 style="margin:1.4rem 0 .5rem; color:#764ba2; border-bottom:1px solid #eee; padding-bottom:.2rem;">פרטי קשר</h3>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:.6rem;">
                        <div class="form-group"><label>טלפון בבית</label><input type="text" id="nuHomePhone" style="direction:ltr;"></div>
                        <div class="form-group"><label>פלאפון</label><input type="text" id="nuCell" style="direction:ltr;"></div>
                        <div class="form-group"><label>פלאפון אב</label><input type="text" id="nuFatherCell" style="direction:ltr;"></div>
                        <div class="form-group"><label>פלאפון אם</label><input type="text" id="nuMotherCell" style="direction:ltr;"></div>
                        <div class="form-group"><label>איש קשר להצעות</label><input type="text" id="nuOffersContact"></div>
                        <div class="form-group"><label>איש קשר לנושא הכלכלי</label><input type="text" id="nuFinancialContact"></div>
                    </div>

                    <h3 style="margin:1.4rem 0 .5rem; color:#764ba2; border-bottom:1px solid #eee; padding-bottom:.2rem;">כתובת</h3>
                    <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:.6rem;">
                        <div class="form-group"><label>עיר</label><input type="text" id="nuCity"></div>
                        <div class="form-group"><label>כתובת (רחוב)</label><input type="text" id="nuAddress"></div>
                        <div class="form-group"><label>מספר בניין</label><input type="text" id="nuBuilding"></div>
                        <div class="form-group"><label>כניסה</label><input type="text" id="nuEntrance"></div>
                        <div class="form-group"><label>קומה</label><input type="text" id="nuFloor"></div>
                        <div class="form-group"><label>דירה</label><input type="text" id="nuApartment"></div>
                    </div>

                    <div style="display:flex; gap:1.5rem; margin:1rem 0; flex-wrap:wrap;">
                        <label style="display:flex; align-items:center; gap:.4rem;"><input type="checkbox" id="nuMedical"> 🏥 סימון כתיק רפואי</label>
                        <label style="display:flex; align-items:center; gap:.4rem;"><input type="checkbox" id="nuRabbinical"> 📜 סימון כמועמד רבני</label>
                    </div>

                    <p style="color: #555; font-size: 0.85rem; background: #fef3c7; padding: 0.75rem; border-radius: 5px; margin-bottom: 1rem;">
                        ⚠️ הסיסמא הראשונית תהיה מספר הזיהוי. בכניסה הראשונה המשתמש יידרש להחליף סיסמא לסיסמא חזקה. ניתן להוסיף תמונות/מסמכים לאחר יצירת המשתמש.
                    </p>
                    <button type="submit" class="btn-primary">✅ יצור משתמש</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showUsersView()">ביטול</button>
                </form>
                <div id="createUserMessage"></div>
            </div>
        `;

        document.getElementById('createUserForm').addEventListener('submit', async (e) => {
            e.preventDefault();

            const username = document.getElementById('newUsername').value.trim();
            const idNumber = document.getElementById('newUserIdNumber').value.trim();
            const email = document.getElementById('newUserEmail').value;
            const userType = document.getElementById('newUserType').value;

            const val = (id) => (document.getElementById(id)?.value || '').trim();
            const chk = (id) => document.getElementById(id)?.checked || false;
            const cell = val('nuCell');
            const profile = {
                idNumber,
                titleBefore: val('nuTitleBefore'), titleAfter: val('nuTitleAfter'),
                firstName: val('nuFirstName'), lastName: val('nuLastName'),
                fatherName: val('nuFatherName'), motherName: val('nuMotherName'),
                motherMaidenName: val('nuMotherMaiden'),
                gender: val('nuGender'), maritalStatus: val('nuMarital'), occupation: val('nuOccupation'),
                homePhone: val('nuHomePhone'), cellPhone: cell, phone: cell,
                fatherCell: val('nuFatherCell'), motherCell: val('nuMotherCell'),
                offersContact: val('nuOffersContact'), financialContact: val('nuFinancialContact'),
                city: val('nuCity'), address: val('nuAddress'), buildingNumber: val('nuBuilding'),
                entrance: val('nuEntrance'), floor: val('nuFloor'), apartment: val('nuApartment'),
                isMedicalFile: chk('nuMedical'), isRabbinical: chk('nuRabbinical')
            };

            if (!/^[A-Za-z][A-Za-z0-9]{2,}$/.test(username)) {
                this.showMessage('שם משתמש חייב להיות באותיות אנגליות (ומספרים), לפחות 3 תווים, ולהתחיל באות', 'error', 'createUserMessage');
                return;
            }
            if (!idNumber) {
                this.showMessage('מספר זיהוי נדרש', 'error', 'createUserMessage');
                return;
            }

            try {
                const response = await fetch('/api/users', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${auth.getToken()}`
                    },
                    body: JSON.stringify({
                        username,
                        idNumber,
                        email,
                        userType,
                        profile
                    })
                });

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data.error || 'שגיאה ביצירת משתמש');
                }

                this.showMessage(`משתמש נוצר בהצלחה! הסיסמא הראשונית: ${data.initialPassword || idNumber}`, 'success', 'createUserMessage');
                setTimeout(() => this.showUsersView(), 1500);
            } catch (error) {
                this.showMessage(error.message, 'error', 'createUserMessage');
            }
        });
    }

    async checkUsernameAvailability() {
        const username = document.getElementById('newUsername').value.trim();
        const status = document.getElementById('usernameStatus');
        if (!username) { status.innerHTML = '<span style="color:#ef4444;">הזן שם משתמש</span>'; return; }
        if (!/^[A-Za-z][A-Za-z0-9]{2,}$/.test(username)) {
            status.innerHTML = '<span style="color:#ef4444;">שם משתמש חייב להתחיל באות אנגלית, לכלול רק אותיות ומספרים, ולפחות 3 תווים</span>';
            return;
        }
        try {
            const resp = await fetch('/api/users/check-username', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ username })
            });
            const data = await resp.json();
            if (data.available) {
                status.innerHTML = `<span style="color:#10b981;">✅ שם המשתמש "${username}" פנוי</span>`;
            } else {
                status.innerHTML = `<span style="color:#ef4444;">❌ ${data.error || 'שם המשתמש תפוס'}</span>`;
            }
        } catch (e) { status.innerHTML = `<span style="color:#ef4444;">❌ שגיאה בבדיקה</span>`; }
    }

    showCategoriesView() {
        if (!auth.hasPermission('add_categories')) {
            document.getElementById('contentContainer').innerHTML = `<p>${this.t('no_permission')}</p>`;
            return;
        }

        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('cat_manage')}</h2>
                <button class="btn-primary" onclick="dashboard.showCreateCategoryForm()">${this.t('cat_add_new')}</button>

                <div id="categoriesContainer" style="margin-top: 1.5rem;">
                    <p>${this.t('cat_loading')}</p>
                </div>
            </div>
        `;

        this.loadCategories();
    }

    async loadCategories() {
        try {
            const response = await fetch('/api/categories', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('שגיאה בטעינת קטגוריות');
            }

            const categories = await response.json();
            const container = document.getElementById('categoriesContainer');

            if (!categories.length) {
                container.innerHTML = `<p>${this.t('cat_none')}</p>`;
                return;
            }

            const topLevel = categories.filter(c => !c.parentId);
            const subsOf = (id) => categories.filter(c => c.parentId === id);

            const renderRow = (c, isSub) => `
                <tr style="${isSub ? 'background:#fafbff;' : ''}">
                    <td style="${isSub ? 'padding-right:2.5rem;' : 'font-weight:600;'}">${isSub ? '↳ ' : '📁 '}${c.name}</td>
                    <td>${c.description || '-'}</td>
                    <td style="white-space:nowrap;">
                        <button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; margin-left:0.3rem;"
                            onclick="dashboard.showEditCategoryForm('${c.categoryId}')">${this.t('btn_edit')}</button>
                        ${!isSub ? `<button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; margin-left:0.3rem;"
                            onclick="dashboard.showCreateSubCategoryForm('${c.categoryId}')">${this.t('subcategory')}</button>` : ''}
                        <button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; background:#ef4444; color:#fff;"
                            onclick="dashboard.deleteCategory('${c.categoryId}')">🗑️</button>
                    </td>
                </tr>
            `;

            let rows = '';
            topLevel.forEach(c => {
                rows += renderRow(c, false);
                subsOf(c.categoryId).forEach(sub => rows += renderRow(sub, true));
            });

            container.innerHTML = `
                <table class="users-table">
                    <thead>
                        <tr>
                            <th>${this.t('cat_name')}</th>
                            <th>${this.t('description')}</th>
                            <th>${this.t('actions')}</th>
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            `;
        } catch (error) {
            console.error('Load categories failed:', error);
            document.getElementById('categoriesContainer').innerHTML = `<p style="color: red;">❌ שגיאה: ${error.message}</p>`;
        }
    }

    async showEditCategoryForm(categoryId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        try {
            const categories = await (await fetch('/api/categories', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            })).json();
            const cat = categories.find(c => c.categoryId === categoryId);
            if (!cat) throw new Error('קטגוריה לא נמצאה');
            const parent = cat.parentId ? categories.find(c => c.categoryId === cat.parentId) : null;

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${cat.parentId ? this.t('subcat_edit_title') : this.t('cat_edit_title')}</h2>
                    ${parent ? `<p style="color:#666; margin-bottom:1rem;">${this.t('under')}: <strong>${parent.name}</strong></p>` : ''}
                    <form id="editCategoryForm">
                        <div class="form-group">
                            <label>${this.t('cat_name')}</label>
                            <input type="text" id="editCatName" value="${cat.name}" required>
                        </div>
                        <div class="form-group">
                            <label>${this.t('description')}</label>
                            <textarea id="editCatDesc" rows="3">${cat.description || ''}</textarea>
                        </div>
                        <button type="submit" class="btn-primary">${this.t('save_changes')}</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showCategoriesView()">${this.t('btn_cancel')}</button>
                    </form>
                    <div id="editCatMessage"></div>
                </div>
            `;

            document.getElementById('editCategoryForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    const res = await fetch(`/api/categories/${categoryId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                        body: JSON.stringify({
                            name: document.getElementById('editCatName').value,
                            description: document.getElementById('editCatDesc').value
                        })
                    });
                    if (!res.ok) throw new Error((await res.json()).error || 'שגיאה');
                    this.showMessage(this.t('cat_updated'), 'success', 'editCatMessage');
                    setTimeout(() => this.showCategoriesView(), 1200);
                } catch (error) {
                    this.showMessage(error.message, 'error', 'editCatMessage');
                }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color:red;">❌ ${error.message}</p>`;
        }
    }

    async showCreateSubCategoryForm(parentId) {
        const contentContainer = document.getElementById('contentContainer');
        const categories = await (await fetch('/api/categories', {
            headers: { 'Authorization': `Bearer ${auth.getToken()}` }
        })).json();
        const parent = categories.find(c => c.categoryId === parentId);

        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('subcat_add_title')}</h2>
                <p style="color:#666; margin-bottom:1rem;">${this.t('under_category')}: <strong>${parent ? parent.name : ''}</strong></p>
                <form id="subCategoryForm">
                    <div class="form-group">
                        <label>${this.t('subcat_name')}</label>
                        <input type="text" id="subCatName" placeholder="${this.t('subcat_name_ph')}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('description')}</label>
                        <textarea id="subCatDesc" rows="3"></textarea>
                    </div>
                    <button type="submit" class="btn-primary">${this.t('subcat_add_btn')}</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showCategoriesView()">${this.t('btn_cancel')}</button>
                </form>
                <div id="subCatMessage"></div>
            </div>
        `;

        document.getElementById('subCategoryForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const res = await fetch('/api/categories', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({
                        name: document.getElementById('subCatName').value,
                        description: document.getElementById('subCatDesc').value,
                        parentId: parentId
                    })
                });
                if (!res.ok) throw new Error((await res.json()).error || 'שגיאה');
                this.showMessage(this.t('subcat_created'), 'success', 'subCatMessage');
                setTimeout(() => this.showCategoriesView(), 1200);
            } catch (error) {
                this.showMessage(error.message, 'error', 'subCatMessage');
            }
        });
    }

    async deleteCategory(categoryId) {
        if (!confirm(this.t('cat_delete_confirm'))) return;
        try {
            const res = await fetch(`/api/categories/${categoryId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showCategoriesView();
        } catch (error) {
            alert('❌ ' + error.message);
        }
    }

    showCreateCategoryForm() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('cat_add_title')}</h2>
                <form id="createCategoryForm">
                    <div class="form-group">
                        <label>${this.t('cat_name')}</label>
                        <input type="text" id="categoryName" placeholder="${this.t('cat_name_ph')}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('description')}</label>
                        <textarea id="categoryDescription" rows="3"></textarea>
                    </div>
                    <button type="submit" class="btn-primary">${this.t('cat_add_btn')}</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showCategoriesView()">${this.t('btn_cancel')}</button>
                </form>
                <div id="categoryMessage"></div>
            </div>
        `;

        document.getElementById('createCategoryForm').addEventListener('submit', async (e) => {
            e.preventDefault();

            try {
                const response = await fetch('/api/categories', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${auth.getToken()}`
                    },
                    body: JSON.stringify({
                        name: document.getElementById('categoryName').value,
                        description: document.getElementById('categoryDescription').value
                    })
                });

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data.error || 'שגיאה ביצירת קטגוריה');
                }

                this.showMessage(this.t('cat_created'), 'success', 'categoryMessage');
                setTimeout(() => this.showCategoriesView(), 1500);
            } catch (error) {
                this.showMessage(error.message, 'error', 'categoryMessage');
            }
        });
    }

    showQuestionsView() {
        if (!auth.hasPermission('add_question')) {
            document.getElementById('contentContainer').innerHTML = `<p>${this.t('no_permission')}</p>`;
            return;
        }

        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('q_manage')}</h2>
                <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
                    <button class="btn-primary" onclick="dashboard.showCreateQuestionForm()">${this.t('q_add_new')}</button>
                    <label style="margin-right:auto;">${this.t('filter_by_language')}:
                        <select id="questionLangFilter" onchange="dashboard.loadQuestions(this.value)" style="padding:0.4rem; margin-right:0.4rem;">
                            <option value="">${this.t('all_languages')}</option>
                            <option value="he">עברית</option>
                            <option value="en">English</option>
                            <option value="yi">אידיש</option>
                        </select>
                    </label>
                </div>

                <div id="questionsContainer" style="margin-top: 1.5rem;">
                    <p>${this.t('q_loading')}</p>
                </div>
            </div>
        `;

        this.loadQuestions();
    }

    getLanguageLabel(lang) {
        const keyMap = { he: 'll_he', en: 'll_en', yi: 'll_yi' };
        return keyMap[lang || 'he'] ? this.t(keyMap[lang || 'he']) : lang;
    }

    async loadQuestions(langFilter) {
        try {
            const qs = langFilter ? `?language=${langFilter}` : '';
            const response = await fetch('/api/questions' + qs, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('שגיאה בטעינת שאלות');
            }

            const questions = await response.json();
            const categories = await (await fetch('/api/categories', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            })).json();
            const catName = (id) => {
                const c = categories.find(x => x.categoryId === id);
                return c ? c.name : '-';
            };
            const container = document.getElementById('questionsContainer');

            if (!questions.length) {
                container.innerHTML = `<p>${this.t('q_none')}</p>`;
                return;
            }

            container.innerHTML = `
                <table class="users-table">
                    <thead>
                        <tr>
                            <th>${this.t('q_text')}</th>
                            <th>${this.t('language')}</th>
                            <th>${this.t('category')}</th>
                            <th>${this.t('type')}</th>
                            <th>${this.t('required_col')}</th>
                            <th>${this.t('actions')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${questions.map(q => `
                            <tr>
                                <td>${(q.text || '').substring(0, 45)}${(q.text || '').length > 45 ? '…' : ''}</td>
                                <td>${this.getLanguageLabel(q.language)}</td>
                                <td>${catName(q.categoryId)}</td>
                                <td>${this.getQuestionTypeLabel(q.type)}</td>
                                <td>${q.required ? '✅' : '❌'}</td>
                                <td style="white-space:nowrap;">
                                    <button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; margin-left:0.3rem;"
                                        onclick="dashboard.showEditQuestionForm('${q.questionId}')">${this.t('btn_edit')}</button>
                                    <button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; background:#ef4444; color:#fff;"
                                        onclick="dashboard.deleteQuestion('${q.questionId}')">🗑️</button>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;
        } catch (error) {
            console.error('Load questions failed:', error);
            document.getElementById('questionsContainer').innerHTML = `<p style="color: red;">❌ שגיאה: ${error.message}</p>`;
        }
    }

    getQuestionTypeLabel(type) {
        const keyMap = {
            'text': 'qt_text', 'yes-no': 'qt_yesno', 'multiple': 'qt_multiple',
            'number': 'qt_number', 'phone': 'qt_phone', 'date': 'qt_date', 'rating': 'qt_rating'
        };
        return keyMap[type] ? this.t(keyMap[type]) : type;
    }

    async deleteQuestion(questionId) {
        if (!confirm(this.t('q_delete_confirm'))) return;
        try {
            const res = await fetch(`/api/questions/${questionId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showQuestionsView();
        } catch (error) {
            alert('❌ ' + error.message);
        }
    }

    showCreateQuestionForm() {
        this.showQuestionForm(null);
    }

    async showEditQuestionForm(questionId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        try {
            const questions = await (await fetch('/api/questions', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            })).json();
            const q = questions.find(x => x.questionId === questionId);
            if (!q) throw new Error('שאלה לא נמצאה');
            this.showQuestionForm(q);
        } catch (error) {
            contentContainer.innerHTML = `<p style="color:red;">❌ ${error.message}</p>`;
        }
    }

    async showQuestionForm(question) {
        const contentContainer = document.getElementById('contentContainer');
        const isEdit = !!question;
        const categories = await (await fetch('/api/categories', {
            headers: { 'Authorization': `Bearer ${auth.getToken()}` }
        })).json();

        const types = [
            { v: 'text',     l: this.t('qtopt_text') },
            { v: 'yes-no',   l: this.t('qtopt_yesno') },
            { v: 'multiple', l: this.t('qtopt_multiple') },
            { v: 'number',   l: this.t('qtopt_number') },
            { v: 'phone',    l: this.t('qtopt_phone') },
            { v: 'date',     l: this.t('qtopt_date') },
            { v: 'rating',   l: this.t('qtopt_rating') },
            { v: 'list',     l: 'בחירה מתוך רשימה' },
        ];
        const curType = question ? question.type : 'text';
        const curLang = question ? (question.language || 'he') : (typeof i18n !== 'undefined' ? i18n.lang : 'he');
        const langs = [{ v: 'he', l: 'עברית' }, { v: 'en', l: 'English' }, { v: 'yi', l: 'אידיש' }];
        // option list with parentId hierarchy display
        const catOption = (c) => `<option value="${c.categoryId}" ${question && question.categoryId === c.categoryId ? 'selected' : ''}>${c.parentId ? '↳ ' : ''}${c.name}</option>`;
        const topCats = categories.filter(c => !c.parentId);
        let catOptionsHtml = `<option value="">${this.t('select_category')}</option>`;
        topCats.forEach(c => {
            catOptionsHtml += catOption(c);
            categories.filter(s => s.parentId === c.categoryId).forEach(s => catOptionsHtml += catOption(s));
        });

        // Approver level (default main_admin) + follow-up question options
        let allQuestions = [];
        try { const qd = await (await fetch('/api/questions', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json(); allQuestions = Array.isArray(qd) ? qd : (qd.questions || []); } catch {}
        const QF_USER_TYPES = ['main_admin', 'admin', 'community_admin', 'community_support', 'matchmaker', 'medical_expert', 'medical_matchmaker', 'recommender', 'candidate', 'parent', 'senior_matchmaker', 'rabbinical_matchmaker'];
        const curApprover = (question && question.approverType) || 'main_admin';
        const approverOptions = QF_USER_TYPES.map(ut => `<option value="${ut}" ${curApprover === ut ? 'selected' : ''}>${this.getUserTypeLabel(ut)}</option>`).join('');
        const curFollowUp = (question && question.followUpTo) || '';
        const followUpOptions = allQuestions.filter(q => !question || q.questionId !== question.questionId).map(q => `<option value="${q.questionId}" ${curFollowUp === q.questionId ? 'selected' : ''}>${this._esc((q.text || '').slice(0, 40))}</option>`).join('');
        const eqv = (v) => (v == null ? '' : String(v)).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

        contentContainer.innerHTML = `
            <div class="card">
                <h2>${isEdit ? this.t('q_edit_title') : this.t('q_add_title')}</h2>
                <form id="questionForm">
                    <div class="form-group">
                        <label>${this.t('q_text')}</label>
                        <textarea id="questionText" rows="3" required>${question ? (question.text || '') : ''}</textarea>
                    </div>
                    <div class="form-group">
                        <label>${this.t('question_language')}</label>
                        <select id="questionLanguage" required>
                            ${langs.map(l => `<option value="${l.v}" ${curLang === l.v ? 'selected' : ''}>${l.l}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>${this.t('category')}</label>
                        <select id="questionCategory" required>${catOptionsHtml}</select>
                    </div>
                    <div class="form-group">
                        <label>${this.t('answer_type')}</label>
                        <select id="questionType" required onchange="dashboard.onQuestionTypeChange()">
                            ${types.map(t => `<option value="${t.v}" ${curType === t.v ? 'selected' : ''}>${t.l}</option>`).join('')}
                        </select>
                    </div>
                    <div id="questionExtras"></div>
                    <div class="form-group">
                        <label>רמת חשיבות (0-10, לא חובה)</label>
                        <input type="number" id="questionImportance" min="0" max="10" value="${question && question.importance != null ? question.importance : ''}" style="width:100px;">
                    </div>
                    <div class="form-group">
                        <label>רמת מאשר (מי מאשר את השאלה)</label>
                        <select id="questionApprover">${approverOptions}</select>
                    </div>
                    <div class="form-group">
                        <label>שאלת המשך לשאלה (לא חובה)</label>
                        <select id="questionFollowUp"><option value="">— אינה שאלת המשך —</option>${followUpOptions}</select>
                    </div>
                    <div class="form-group">
                        <label>הסבר לשאלה (לא חובה)</label>
                        <input type="text" id="questionExplanation" value="${eqv(question && question.explanation)}">
                    </div>
                    <div class="form-group">
                        <label>מטרת השאלה (לא חובה)</label>
                        <input type="text" id="questionPurpose" value="${eqv(question && question.purpose)}">
                    </div>
                    <div class="form-group">
                        <label>הודעת מלל מצורפת (לא חובה)</label>
                        <input type="text" id="questionAttachText" value="${eqv(question && question.attachmentText)}">
                    </div>
                    <div class="form-group">
                        <label>קישור למסמך/תמונה/סרטון (לא חובה)</label>
                        <input type="text" id="questionAttachUrl" value="${eqv(question && question.attachmentUrl)}" style="direction:ltr;">
                    </div>
                    <div class="form-group">
                        <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer;">
                            <input type="checkbox" id="questionRequired" ${!question || question.required ? 'checked' : ''} style="width:18px; height:18px;">
                            ${this.t('required_question')}
                        </label>
                    </div>
                    <button type="submit" class="btn-primary">${isEdit ? this.t('save_changes') : this.t('q_add_btn')}</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showQuestionsView()">${this.t('btn_cancel')}</button>
                </form>
                <div id="questionMessage"></div>
            </div>
        `;

        // Stash existing options/config for re-rendering on type change
        this._questionDraft = {
            options: (question && question.options) ? question.options.slice() : [],
            dateCalendar: (question && question.dateCalendar) ? question.dateCalendar : 'both'
        };
        this.onQuestionTypeChange();

        document.getElementById('questionForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const type = document.getElementById('questionType').value;
            let options = [];
            if (type === 'multiple' || type === 'list') {
                options = [...document.querySelectorAll('.option-input')].map(i => i.value.trim()).filter(Boolean);
                if (options.length < 2) {
                    this.showMessage(this.t('multiple_min'), 'error', 'questionMessage');
                    return;
                }
            } else if (type === 'yes-no') {
                options = ['כן', 'לא'];
            }
            const impVal = document.getElementById('questionImportance').value;
            const body = {
                text: document.getElementById('questionText').value,
                categoryId: document.getElementById('questionCategory').value,
                type: type,
                options: options,
                language: document.getElementById('questionLanguage').value,
                required: document.getElementById('questionRequired').checked,
                importance: impVal === '' ? null : parseInt(impVal),
                approverType: document.getElementById('questionApprover').value,
                followUpTo: document.getElementById('questionFollowUp').value || '',
                explanation: document.getElementById('questionExplanation').value.trim(),
                purpose: document.getElementById('questionPurpose').value.trim(),
                attachmentText: document.getElementById('questionAttachText').value.trim(),
                attachmentUrl: document.getElementById('questionAttachUrl').value.trim()
            };
            if (type === 'date') {
                const dc = document.getElementById('dateCalendarPref');
                body.dateCalendar = dc ? dc.value : 'both';
            }
            try {
                const url = isEdit ? `/api/questions/${question.questionId}` : '/api/questions';
                const method = isEdit ? 'PUT' : 'POST';
                const response = await fetch(url, {
                    method,
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify(body)
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'שגיאה');
                this.showMessage(isEdit ? this.t('q_updated') : this.t('q_created'), 'success', 'questionMessage');
                setTimeout(() => this.showQuestionsView(), 1300);
            } catch (error) {
                this.showMessage(error.message, 'error', 'questionMessage');
            }
        });
    }

    onQuestionTypeChange() {
        const type = document.getElementById('questionType').value;
        const extras = document.getElementById('questionExtras');
        const draft = this._questionDraft || { options: [], dateCalendar: 'both' };

        if (type === 'multiple' || type === 'list') {
            const opts = draft.options.length ? draft.options : ['', ''];
            extras.innerHTML = `
                <div class="form-group" style="background:#f9fafb; padding:1rem; border-radius:5px;">
                    <label>${this.t('answer_options')}</label>
                    <div id="optionsList">
                        ${opts.map(o => this.optionRowHtml(o)).join('')}
                    </div>
                    <button type="button" class="btn-secondary" style="font-size:0.85rem; padding:0.4rem 0.8rem; margin-top:0.5rem;"
                        onclick="dashboard.addOptionRow()">${this.t('add_option')}</button>
                </div>
            `;
        } else if (type === 'yes-no') {
            extras.innerHTML = `
                <div class="form-group" style="background:#f0f4ff; padding:1rem; border-radius:5px; color:#555;">
                    ${this.t('yesno_info')}
                </div>
            `;
        } else if (type === 'date') {
            extras.innerHTML = `
                <div class="form-group" style="background:#f9fafb; padding:1rem; border-radius:5px;">
                    <label>${this.t('date_cal_label')}</label>
                    <select id="dateCalendarPref">
                        <option value="both" ${draft.dateCalendar === 'both' ? 'selected' : ''}>${this.t('date_cal_both')}</option>
                        <option value="hebrew" ${draft.dateCalendar === 'hebrew' ? 'selected' : ''}>${this.t('date_cal_hebrew')}</option>
                        <option value="gregorian" ${draft.dateCalendar === 'gregorian' ? 'selected' : ''}>${this.t('date_cal_gregorian')}</option>
                    </select>
                    <p style="color:#666; font-size:0.85rem; margin-top:0.5rem;">${this.t('date_auto_note')}</p>
                </div>
            `;
        } else if (type === 'phone') {
            extras.innerHTML = `
                <div class="form-group" style="background:#f0f4ff; padding:1rem; border-radius:5px; color:#555;">
                    ${this.t('phone_info')}
                </div>
            `;
        } else if (type === 'number') {
            extras.innerHTML = `
                <div class="form-group" style="background:#f0f4ff; padding:1rem; border-radius:5px; color:#555;">
                    ${this.t('number_info')}
                </div>
            `;
        } else {
            extras.innerHTML = '';
        }
    }

    optionRowHtml(value) {
        return `
            <div style="display:flex; gap:0.5rem; margin-bottom:0.5rem;">
                <input type="text" class="option-input" value="${(value || '').replace(/"/g, '&quot;')}" placeholder="${this.t('option_ph')}" style="flex:1;">
                <button type="button" class="btn-secondary" style="padding:0.4rem 0.8rem; background:#ef4444; color:#fff;"
                    onclick="this.parentElement.remove()">✕</button>
            </div>
        `;
    }

    addOptionRow() {
        const list = document.getElementById('optionsList');
        list.insertAdjacentHTML('beforeend', this.optionRowHtml(''));
    }

    async showSettingsView() {
        const contentContainer = document.getElementById('contentContainer');
        const user = auth.getUser();
        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('settings_title')}</h2>

                <h3 style="margin-top:1rem;">${this.t('tools')}</h3>
                <div style="background:#f9fafb; padding:1rem; border-radius:5px; margin-bottom:1.5rem;">
                    <h4 style="margin-bottom:0.5rem;">${this.t('date_converter')}</h4>
                    <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center;">
                        <input type="date" id="convDateInput" style="padding:0.5rem;">
                        <select id="convFrom" style="padding:0.5rem;">
                            <option value="gregorian">${this.t('from_gregorian')}</option>
                            <option value="hebrew">${this.t('from_hebrew')}</option>
                        </select>
                        <button class="btn-primary" style="padding:0.5rem 1rem;" onclick="dashboard.testConvertDate()">${this.t('convert')}</button>
                    </div>
                    <div id="convResult" style="margin-top:0.75rem; color:#333;"></div>
                </div>

                <div style="background:#f9fafb; padding:1rem; border-radius:5px; margin-bottom:1.5rem;">
                    <h4 style="margin-bottom:0.5rem;">${this.t('id_checker')}</h4>
                    <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center;">
                        <input type="text" id="idCheckInput" placeholder="${this.t('id_number_ph')}" style="padding:0.5rem;">
                        <button class="btn-primary" style="padding:0.5rem 1rem;" onclick="dashboard.testValidateId()">${this.t('check')}</button>
                    </div>
                    <div id="idCheckResult" style="margin-top:0.75rem;"></div>
                </div>

                ${user.userType === 'main_admin' ? `
                <h3>🔑 ${this.t('permissions')}</h3>
                <div style="background:#f0f4ff; padding:1rem; border-radius:5px; margin-bottom:1.5rem; display:flex; flex-wrap:wrap; gap:.5rem;">
                    <button class="btn-primary" onclick="dashboard.showCandidateDefaultPermissions()" style="background:#764ba2;">${this.t('manage_candidate_default_perms')}</button>
                    <button class="btn-primary" onclick="dashboard.showFieldVisibilityDefaults()" style="background:#059669;">👁️ ברירת מחדל נראות שדות</button>
                    <button class="btn-primary" onclick="dashboard.showRequiredFieldsConfig()" style="background:#d97706;">📋 שדות חובה (אשף)</button>
                    <button class="btn-primary" onclick="dashboard.showRatingCategoriesConfig()" style="background:#0891b2;">⭐ קטגוריות דירוג מועמדים</button>
                    <button class="btn-primary" onclick="dashboard.showSecuritySettings()" style="background:#475569;">🛡️ הגדרות אבטחה</button>
                </div>` : ''}

                <h3>${this.t('system_info')}</h3>
                <div id="systemInfo" style="background:#f9fafb; padding:1rem; border-radius:5px;">
                    <p>📋 ${this.t('loading')}</p>
                </div>
            </div>
        `;

        try {
            const health = await (await fetch('/api/health')).json();
            const candidates = await (await fetch('/api/candidates', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json();
            document.getElementById('systemInfo').innerHTML = `
                <p><strong>${this.t('server_status')}:</strong> ${health.status === 'ok' ? '✅ ' + this.t('active') : '❌'}</p>
                <p><strong>${this.t('logged_in_user')}:</strong> ${user.username} (${this.getUserTypeLabel(user.userType)})</p>
                <p><strong>${this.t('total_candidates')}:</strong> ${Array.isArray(candidates) ? candidates.length : 0}</p>
            `;
        } catch (e) {
            document.getElementById('systemInfo').innerHTML = `<p style="color:red;">❌ ${e.message}</p>`;
        }
    }

    async testConvertDate() {
        const date = document.getElementById('convDateInput').value;
        const from = document.getElementById('convFrom').value;
        const result = document.getElementById('convResult');
        if (!date) { result.innerHTML = this.t('select_date'); return; }
        try {
            const r = await fetch('/api/convert-date', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ date, from })
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || 'שגיאה');
            result.innerHTML = `🗓️ לועזי: <strong>${d.gregorian.display}</strong> &nbsp;|&nbsp; עברי: <strong>${d.hebrew.display}</strong>`;
        } catch (e) {
            result.innerHTML = `<span style="color:red;">❌ ${e.message}</span>`;
        }
    }

    async testValidateId() {
        const idNumber = document.getElementById('idCheckInput').value;
        const result = document.getElementById('idCheckResult');
        if (!idNumber) { result.innerHTML = this.t('enter_value'); return; }
        try {
            const r = await fetch('/api/validate-id', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ idNumber, idType: 'israeli' })
            });
            const d = await r.json();
            result.innerHTML = d.valid
                ? `<span style="color:#10b981;">✅ ${d.message} (${d.normalized})</span>`
                : `<span style="color:#ef4444;">❌ ${d.message}</span>`;
        } catch (e) {
            result.innerHTML = `<span style="color:red;">❌ ${e.message}</span>`;
        }
    }

    async showRequiredFieldsConfig() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>📋 ${this.t('loading')}</p>`;
        const FIELDS = [
            ['firstName', 'שם פרטי'], ['lastName', 'שם משפחה'], ['fatherName', 'שם האב'], ['motherName', 'שם האם'],
            ['motherMaidenName', 'שם נעורים של האם'], ['gender', 'מין'], ['maritalStatus', 'מצב אישי'], ['occupation', 'עיסוק'],
            ['cellPhone', 'פלאפון'], ['homePhone', 'טלפון בבית'], ['fatherCell', 'פלאפון אב'], ['motherCell', 'פלאפון אם'],
            ['offersContact', 'איש קשר להצעות'], ['financialContact', 'איש קשר כלכלי'],
            ['city', 'עיר'], ['address', 'כתובת'], ['buildingNumber', 'מספר בניין'], ['entrance', 'כניסה'], ['floor', 'קומה'], ['apartment', 'דירה']
        ];
        let current = [];
        try { current = (await (await fetch('/api/settings/required-user-fields', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).fields || []; } catch {}
        cc.innerHTML = `
            <div class="card">
                <h2>📋 שדות חובה למשתמש</h2>
                <p style="color:#555;">שדות מסומנים יהיו חובה. כל עוד שדה חובה ריק בפרופיל המשתמש — אשף ההגדרה הראשונית יחזור אליו בכל כניסה.</p>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:.3rem; background:#f9fafb; padding:1rem; border-radius:8px;">
                    ${FIELDS.map(([k, l]) => `<label style="display:flex; align-items:center; gap:.4rem;"><input type="checkbox" class="reqField" value="${k}" ${current.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}
                </div>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveRequiredFields()">💾 שמירה</button> <button class="btn-secondary" onclick="dashboard.showSettingsView()">חזרה</button></div>
                <div id="reqFieldsMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }
    async saveRequiredFields() {
        const fields = [...document.querySelectorAll('.reqField:checked')].map(cb => cb.value);
        try {
            const res = await fetch('/api/settings/required-user-fields', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ fields }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMessage(`✅ נשמר (${fields.length} שדות חובה)`, 'success', 'reqFieldsMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'reqFieldsMsg'); }
    }

    async showRatingCategoriesConfig() {
        const cc = document.getElementById('contentContainer');
        let cats = [];
        try { cats = (await (await fetch('/api/rating-categories', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).categories || []; } catch {}
        this._ratingCats = cats.slice();
        cc.innerHTML = `
            <div class="card" style="max-width:560px;">
                <h2>⭐ קטגוריות דירוג מועמדים</h2>
                <p style="color:#555;">הקטגוריות שכל שדכן ידרג בהן את המועמדים המשויכים אליו (0–10).</p>
                <div id="ratingCatsList"></div>
                <div style="display:flex; gap:.5rem; margin-top:.7rem;">
                    <input id="newRatingCat" placeholder="קטגוריה חדשה" style="flex:1;">
                    <button class="btn-secondary" onclick="dashboard.addRatingCat()">➕ הוסף</button>
                </div>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveRatingCats()">💾 שמירה</button> <button class="btn-secondary" onclick="dashboard.showSettingsView()">חזרה</button></div>
                <div id="ratingCatsMsg" style="margin-top:.5rem;"></div>
            </div>`;
        this.renderRatingCats();
    }
    renderRatingCats() {
        document.getElementById('ratingCatsList').innerHTML = this._ratingCats.map((c, i) =>
            `<div style="display:flex; justify-content:space-between; align-items:center; padding:.4rem .6rem; background:#f9fafb; border-radius:5px; margin-bottom:.3rem;"><span>${this._esc(c)}</span><button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.removeRatingCat(${i})">✕</button></div>`
        ).join('') || '<p style="color:#888;">אין קטגוריות.</p>';
    }
    addRatingCat() {
        const inp = document.getElementById('newRatingCat'); const v = inp.value.trim();
        if (v && !this._ratingCats.includes(v)) { this._ratingCats.push(v); inp.value = ''; this.renderRatingCats(); }
    }
    removeRatingCat(i) { this._ratingCats.splice(i, 1); this.renderRatingCats(); }
    async saveRatingCats() {
        try {
            const res = await fetch('/api/rating-categories', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ categories: this._ratingCats }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMessage('✅ נשמר', 'success', 'ratingCatsMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'ratingCatsMsg'); }
    }

    async showFieldVisibilityDefaults() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        const catalog = this.getFieldVisibilityCatalog();

        try {
            const resp = await fetch('/api/field-visibility/defaults', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!resp.ok) throw new Error('שגיאה בטעינה');
            const data = await resp.json();
            const defaults = data.defaults || {};

            const rows = catalog.map(f => {
                const val = defaults[f.key] || 'private';
                return `
                <tr>
                    <td style="padding: 0.5rem;">${f.label}</td>
                    <td style="padding: 0.5rem;">
                        <select name="dfv_${f.key}" data-field="${f.key}" style="padding: 0.4rem; border-radius: 4px; border: 1px solid #ccc;">
                            <option value="public" ${val === 'public' ? 'selected' : ''}>🟢 ציבורי</option>
                            <option value="private" ${val === 'private' ? 'selected' : ''}>🔒 פרטי</option>
                            <option value="medical" ${val === 'medical' ? 'selected' : ''}>🏥 רפואי</option>
                        </select>
                    </td>
                </tr>`;
            }).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>👁️ ברירת מחדל — נראות שדות פרופיל</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0fdf4; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #059669;">
                        הגדרות אלו חלות על כל המועמדים שלא הוגדרה להם נראות מותאמת אישית.
                        🟢 ציבורי = נראה לכל בעלי הרשאת פרופיל ציבורי | 🔒 פרטי = רק בעלי הרשאת פרופיל פרטי | 🏥 רפואי = רק בעלי הרשאת צפייה רפואית
                    </p>
                    <form id="defaultFvForm">
                        <table style="width: 100%; border-collapse: collapse; background: #f9fafb; border-radius: 5px;">
                            <thead><tr style="background: #e5e7eb;">
                                <th style="padding: 0.5rem; text-align: right;">שדה</th>
                                <th style="padding: 0.5rem; text-align: right;">נראות ברירת מחדל</th>
                            </tr></thead>
                            <tbody>${rows}</tbody>
                        </table>
                        <div style="margin-top: 1rem;">
                            <button type="submit" class="btn-primary">💾 שמור ברירת מחדל</button>
                            <button type="button" class="btn-secondary" onclick="dashboard.showSettingsView()">ביטול</button>
                        </div>
                    </form>
                    <div id="dfvMessage"></div>
                </div>
            `;

            document.getElementById('defaultFvForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const selects = document.querySelectorAll('#defaultFvForm select[data-field]');
                const newDefaults = {};
                selects.forEach(sel => { newDefaults[sel.dataset.field] = sel.value; });
                try {
                    const saveResp = await fetch('/api/field-visibility/defaults', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                        body: JSON.stringify({ defaults: newDefaults })
                    });
                    if (!saveResp.ok) throw new Error((await saveResp.json()).error || 'שגיאה');
                    this.showMessage('ברירת מחדל נראות שדות נשמרה!', 'success', 'dfvMessage');
                } catch (err) { this.showMessage(err.message, 'error', 'dfvMessage'); }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    getCandidatePermissionsCatalog() {
        return [
            { key: 'fill_questionnaire',   label: 'מילוי שאלון' },
            { key: 'edit_questionnaire',   label: 'עריכת שאלון לאחר שליחה' },
            { key: 'edit_own_profile',     label: 'עריכת פרטים אישיים' },
            { key: 'view_offers',          label: 'צפייה בהצעות' },
            { key: 'respond_to_offers',    label: 'מענה להצעות (אישור/דחייה)' },
            { key: 'view_own_matches',     label: 'צפייה בהתאמות שלי' },
            { key: 'view_recommendations', label: 'צפייה בהמלצות' },
        ];
    }

    showCandidatesView() {
        const contentContainer = document.getElementById('contentContainer');
        const canAdd = auth.hasPermission('add_candidate');
        const isMainAdmin = auth.getUser().userType === 'main_admin';
        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('cand_manage')}</h2>
                <div style="margin-bottom: 1.5rem;">
                    ${canAdd ? `<button class="btn-primary" onclick="dashboard.showAddCandidateForm()" style="margin-left: 0.5rem; background: #10b981;">${this.t('cand_add')}</button>` : ''}
                    <button class="btn-primary" onclick="dashboard.showAllCandidates()" style="margin-left: 0.5rem;">${this.t('cand_all')}</button>
                    <button class="btn-primary" onclick="dashboard.showCandidatesByStatus()" style="margin-left: 0.5rem;">${this.t('cand_by_status')}</button>
                    ${isMainAdmin ? `<button class="btn-primary" onclick="dashboard.showCandidateDefaultPermissions()" style="background: #764ba2;">${this.t('cand_default_perms')}</button>` : ''}
                </div>
                <div id="candidatesContainer">
                    <p>${this.t('cand_select_option')}</p>
                </div>
            </div>
        `;
    }

    showAddCandidateForm() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('cand_add')}</h2>
                <form id="addCandidateForm">
                    <h3 style="margin-bottom:0.5rem; color:#667eea;">${this.t('personal_details')}</h3>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0 1.5rem;">
                        <div class="form-group">
                            <label>${this.t('first_name')} *</label>
                            <input type="text" id="candFirstName" required>
                        </div>
                        <div class="form-group">
                            <label>${this.t('last_name')} *</label>
                            <input type="text" id="candLastName" required>
                        </div>
                        <div class="form-group">
                            <label>${this.t('id_type_label')}</label>
                            <select id="candIdType">
                                <option value="israeli">${this.t('id_type_israeli')}</option>
                                <option value="foreign">${this.t('id_type_foreign')}</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label>${this.t('id_number')}</label>
                            <input type="text" id="candIdNumber" placeholder="9 ספרות" inputmode="numeric">
                            <small id="idLiveCheck" style="font-size:0.8rem;"></small>
                        </div>
                        <div class="form-group">
                            <label>${this.t('phone')}</label>
                            <input type="text" id="candPhone" placeholder="03-1234567">
                        </div>
                        <div class="form-group">
                            <label>${this.t('cellphone')}</label>
                            <input type="text" id="candCellPhone" placeholder="050-1234567">
                        </div>
                        <div class="form-group">
                            <label>${this.t('email')}</label>
                            <input type="email" id="candEmail" placeholder="name@example.com">
                        </div>
                        <div class="form-group">
                            <label>${this.t('birth_date')}</label>
                            <input type="date" id="candBirthDate">
                        </div>
                        <div class="form-group">
                            <label>${this.t('father_name')}</label>
                            <input type="text" id="candFatherName">
                        </div>
                        <div class="form-group">
                            <label>${this.t('mother_name')}</label>
                            <input type="text" id="candMotherName">
                        </div>
                        <div class="form-group">
                            <label>${this.t('mother_maiden')}</label>
                            <input type="text" id="candMotherMaidenName">
                        </div>
                    </div>

                    <h3 style="margin:1rem 0 0.5rem; color:#667eea;">${this.t('address_section')}</h3>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0 1.5rem;">
                        <div class="form-group">
                            <label>${this.t('address')}</label>
                            <input type="text" id="candAddress">
                        </div>
                        <div class="form-group">
                            <label>${this.t('city')}</label>
                            <input type="text" id="candCity">
                        </div>
                        <div class="form-group">
                            <label>${this.t('country')}</label>
                            <input type="text" id="candCountry" value="ישראל">
                        </div>
                        <div class="form-group">
                            <label>${this.t('zip_code')}</label>
                            <input type="text" id="candZipCode">
                        </div>
                        <div class="form-group">
                            <label>${this.t('floor')}</label>
                            <input type="text" id="candFloor">
                        </div>
                        <div class="form-group">
                            <label>${this.t('entrance')}</label>
                            <input type="text" id="candEntrance">
                        </div>
                        <div class="form-group">
                            <label>${this.t('apartment')}</label>
                            <input type="text" id="candApartment">
                        </div>
                    </div>

                    <div class="form-group">
                        <label>${this.t('notes')}</label>
                        <textarea id="candNotes" rows="3"></textarea>
                    </div>

                    <button type="submit" class="btn-primary">${this.t('create_candidate')}</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showCandidatesView()" style="margin-right: 0.5rem;">${this.t('btn_cancel')}</button>
                </form>
                <div id="addCandidateMessage"></div>
            </div>
        `;

        // Live Israeli ID validation feedback
        const idInput = document.getElementById('candIdNumber');
        const idType = document.getElementById('candIdType');
        const liveCheck = document.getElementById('idLiveCheck');
        const runIdCheck = async () => {
            const val = idInput.value.trim();
            if (!val) { liveCheck.innerHTML = ''; return; }
            if (idType.value !== 'israeli') { liveCheck.innerHTML = `<span style="color:#666;">${dashboard.t('id_foreign_note')}</span>`; return; }
            try {
                const r = await fetch('/api/validate-id', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ idNumber: val, idType: 'israeli' })
                });
                const d = await r.json();
                liveCheck.innerHTML = d.valid
                    ? `<span style="color:#10b981;">${dashboard.t('id_valid')}</span>`
                    : `<span style="color:#ef4444;">${dashboard.t('id_invalid')}</span>`;
            } catch (e) { liveCheck.innerHTML = ''; }
        };
        idInput.addEventListener('blur', runIdCheck);
        idType.addEventListener('change', runIdCheck);

        document.getElementById('addCandidateForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const response = await fetch('/api/candidates', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${auth.getToken()}`
                    },
                    body: JSON.stringify({
                        firstName: document.getElementById('candFirstName').value,
                        lastName: document.getElementById('candLastName').value,
                        idNumber: document.getElementById('candIdNumber').value,
                        idType: document.getElementById('candIdType').value,
                        phone: document.getElementById('candPhone').value,
                        cellPhone: document.getElementById('candCellPhone').value,
                        email: document.getElementById('candEmail').value,
                        birthDate: document.getElementById('candBirthDate').value,
                        fatherName: document.getElementById('candFatherName').value,
                        motherName: document.getElementById('candMotherName').value,
                        motherMaidenName: document.getElementById('candMotherMaidenName').value,
                        address: document.getElementById('candAddress').value,
                        city: document.getElementById('candCity').value,
                        country: document.getElementById('candCountry').value,
                        zipCode: document.getElementById('candZipCode').value,
                        floor: document.getElementById('candFloor').value,
                        entrance: document.getElementById('candEntrance').value,
                        apartment: document.getElementById('candApartment').value,
                        notes: document.getElementById('candNotes').value
                    })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'שגיאה ביצירת מועמד');
                this.showMessage(this.t('cand_created'), 'success', 'addCandidateMessage');
                setTimeout(() => this.showCandidatesView(), 1500);
            } catch (error) {
                this.showMessage(error.message, 'error', 'addCandidateMessage');
            }
        });
    }

    async showCandidateDefaultPermissions() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        const catalog = this.getCandidatePermissionsCatalog();

        try {
            const response = await fetch('/api/candidate-permissions/default', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error('שגיאה בטעינת הרשאות');
            const { default: defaultPerms } = await response.json();

            const checkboxes = catalog.map(p => `
                <label style="display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0; cursor: pointer;">
                    <input type="checkbox" name="cperm" value="${p.key}" ${defaultPerms.includes(p.key) ? 'checked' : ''}
                        style="width: 18px; height: 18px; cursor: pointer;">
                    <span>${p.label}</span>
                </label>
            `).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>🔑 הרשאות ברירת מחדל למועמדים</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0f4ff; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #667eea;">
                        הרשאות אלו חלות אוטומטית על <strong>כל המועמדים</strong>. שינוי כאן מתעדכן מיד אצל כולם — ללא צורך לעדכן כל מועמד בנפרד.
                        כדי לתת הרשאות שונות למועמד מסוים, יש להיכנס לפרופיל המועמד ולעדכן ידנית.
                    </p>
                    <form id="defaultPermsForm">
                        <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                            ${checkboxes}
                        </div>
                        <button type="submit" class="btn-primary">💾 שמור ברירת מחדל</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showCandidatesView()" style="margin-right: 0.5rem;">ביטול</button>
                    </form>
                    <div id="defaultPermsMessage"></div>
                </div>
            `;

            document.getElementById('defaultPermsForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const checked = [...document.querySelectorAll('input[name="cperm"]:checked')].map(cb => cb.value);
                try {
                    const saveResponse = await fetch('/api/candidate-permissions/default', {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${auth.getToken()}`
                        },
                        body: JSON.stringify({ permissions: checked })
                    });
                    if (!saveResponse.ok) {
                        const err = await saveResponse.json();
                        throw new Error(err.error || 'שגיאה בשמירה');
                    }
                    this.showMessage(`ברירת המחדל עודכנה! (${checked.length} הרשאות לכל המועמדים)`, 'success', 'defaultPermsMessage');
                } catch (error) {
                    this.showMessage(error.message, 'error', 'defaultPermsMessage');
                }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showCandidateProfile(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        const isMainAdmin = auth.getUser().userType === 'main_admin';
        const canEdit = auth.hasPermission('add_candidate');

        try {
            const response = await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error('מועמד לא נמצא');
            const c = await response.json();
            const d = c.personalDetails || {};
            const catalog = this.getCandidatePermissionsCatalog();
            const effLabels = (c.effectivePermissions || []).map(k => {
                const item = catalog.find(p => p.key === k);
                return item ? item.label : k;
            });

            const idTypeLabel = d.idType === 'foreign' ? this.t('id_type_foreign') : this.t('id_number');
            const fullAddress = [d.address, d.city, d.country].filter(Boolean).join(', ') || '-';
            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('cand_profile')}</h2>
                    <h3 style="color:#667eea; margin-bottom:0.5rem;">${this.t('personal_details')}</h3>
                    <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem; display: grid; grid-template-columns: 1fr 1fr; gap: 0.3rem 1.5rem;">
                        <p><strong>${this.t('first_name')}:</strong> ${d.firstName || '-'}</p>
                        <p><strong>${this.t('last_name')}:</strong> ${d.lastName || '-'}</p>
                        <p><strong>${idTypeLabel}:</strong> ${d.idNumber || '-'}</p>
                        <p><strong>${this.t('phone')}:</strong> ${d.phone || '-'}</p>
                        <p><strong>${this.t('cellphone')}:</strong> ${d.cellPhone || '-'}</p>
                        <p><strong>${this.t('email')}:</strong> ${d.email || '-'}</p>
                        <p><strong>${this.t('birth_date')}:</strong> ${d.birthDate || '-'}<span id="hebBirthDate" style="color:#667eea;"></span></p>
                        <p><strong>${this.t('father_name')}:</strong> ${d.fatherName || '-'}</p>
                        <p><strong>${this.t('mother_name')}:</strong> ${d.motherName || '-'}</p>
                        <p><strong>${this.t('mother_maiden')}:</strong> ${d.motherMaidenName || '-'}</p>
                        <p><strong>${this.t('cand_status')}:</strong> ${this.getStatusLabel(c.status)}</p>
                    </div>
                    <h3 style="color:#667eea; margin-bottom:0.5rem;">${this.t('address_section')}</h3>
                    <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem; display: grid; grid-template-columns: 1fr 1fr; gap: 0.3rem 1.5rem;">
                        <p><strong>${this.t('full_address')}:</strong> ${fullAddress}</p>
                        <p><strong>${this.t('zip_code')}:</strong> ${d.zipCode || '-'}</p>
                        <p><strong>${this.t('floor')}:</strong> ${d.floor || '-'}</p>
                        <p><strong>${this.t('entrance')}:</strong> ${d.entrance || '-'}</p>
                        <p><strong>${this.t('apartment')}:</strong> ${d.apartment || '-'}</p>
                        <p style="grid-column:1/-1;"><strong>${this.t('notes')}:</strong> ${d.notes || '-'}</p>
                    </div>
                    <div style="background: #f0f4ff; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem; border-right: 4px solid #667eea;">
                        <p><strong>${this.t('permissions')}:</strong> ${c.usesDefaultPermissions ? `<span style="color:#667eea;">${this.t('perms_default')}</span>` : `<span style="color:#764ba2;">${this.t('perms_custom')}</span>`}</p>
                        <p style="margin-top: 0.4rem; color: #555;">${effLabels.length ? effLabels.join(' • ') : this.t('no_perms')}</p>
                    </div>
                    ${canEdit ? `<button class="btn-primary" onclick="dashboard.showEditCandidateForm('${candidateId}')" style="margin-left: 0.5rem;">${this.t('cand_edit')}</button>` : ''}
                    <button class="btn-primary" onclick="dashboard.showRelativesManager('${candidateId}')" style="margin-left: 0.5rem; background: #0ea5e9;">${this.t('cand_relatives')}</button>
                    ${isMainAdmin ? `<button class="btn-primary" onclick="dashboard.showCandidatePermissionsOverride('${candidateId}')" style="margin-left: 0.5rem; background: #764ba2;">${this.t('cand_custom_perms')}</button>` : ''}
                    ${isMainAdmin ? `<button class="btn-primary" onclick="dashboard.showFieldVisibilityOverride('${candidateId}')" style="margin-left: 0.5rem; background: #059669;">👁️ נראות שדות</button>` : ''}
                    ${auth.hasPermission('upload_files') ? `<button class="btn-primary" onclick="dashboard.showCandidateFiles('${candidateId}')" style="margin-left: 0.5rem; background: #2563eb;">📎 קבצים ותמונות</button>` : ''}
                    <button class="btn-secondary" onclick="dashboard.showCandidatesView()">${this.t('btn_back')}</button>
                </div>
            `;

            // Auto-show the Hebrew equivalent of the birth date
            if (d.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(d.birthDate)) {
                try {
                    const conv = await (await fetch('/api/convert-date', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                        body: JSON.stringify({ date: d.birthDate, from: 'gregorian' })
                    })).json();
                    const span = document.getElementById('hebBirthDate');
                    if (span && conv.hebrew) span.textContent = ` (${conv.hebrew.display})`;
                } catch (e) { /* ignore conversion errors */ }
            }
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showEditCandidateForm(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';

        try {
            const response = await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error('מועמד לא נמצא');
            const c = await response.json();
            const d = c.personalDetails || {};

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('edit_cand_title')}</h2>
                    <form id="editCandidateForm">
                        <h3 style="margin-bottom:0.5rem; color:#667eea;">${this.t('personal_details')}</h3>
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0 1.5rem;">
                            <div class="form-group">
                                <label>${this.t('first_name')} *</label>
                                <input type="text" id="ecFirstName" value="${d.firstName || ''}" required>
                            </div>
                            <div class="form-group">
                                <label>${this.t('last_name')} *</label>
                                <input type="text" id="ecLastName" value="${d.lastName || ''}" required>
                            </div>
                            <div class="form-group">
                                <label>${this.t('id_type_label')}</label>
                                <select id="ecIdType">
                                    <option value="israeli" ${(d.idType || 'israeli') === 'israeli' ? 'selected' : ''}>${this.t('id_type_israeli')}</option>
                                    <option value="foreign" ${d.idType === 'foreign' ? 'selected' : ''}>${this.t('id_type_foreign')}</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label>${this.t('id_number')}</label>
                                <input type="text" id="ecIdNumber" value="${d.idNumber || ''}" inputmode="numeric">
                            </div>
                            <div class="form-group">
                                <label>${this.t('phone')}</label>
                                <input type="text" id="ecPhone" value="${d.phone || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('cellphone')}</label>
                                <input type="text" id="ecCellPhone" value="${d.cellPhone || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('email')}</label>
                                <input type="email" id="ecEmail" value="${d.email || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('birth_date')}</label>
                                <input type="date" id="ecBirthDate" value="${d.birthDate || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('father_name')}</label>
                                <input type="text" id="ecFatherName" value="${d.fatherName || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('mother_name')}</label>
                                <input type="text" id="ecMotherName" value="${d.motherName || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('mother_maiden')}</label>
                                <input type="text" id="ecMotherMaidenName" value="${d.motherMaidenName || ''}">
                            </div>
                        </div>

                        <h3 style="margin:1rem 0 0.5rem; color:#667eea;">${this.t('address_section')}</h3>
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0 1.5rem;">
                            <div class="form-group">
                                <label>${this.t('address')}</label>
                                <input type="text" id="ecAddress" value="${d.address || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('city')}</label>
                                <input type="text" id="ecCity" value="${d.city || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('country')}</label>
                                <input type="text" id="ecCountry" value="${d.country || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('zip_code')}</label>
                                <input type="text" id="ecZipCode" value="${d.zipCode || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('floor')}</label>
                                <input type="text" id="ecFloor" value="${d.floor || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('entrance')}</label>
                                <input type="text" id="ecEntrance" value="${d.entrance || ''}">
                            </div>
                            <div class="form-group">
                                <label>${this.t('apartment')}</label>
                                <input type="text" id="ecApartment" value="${d.apartment || ''}">
                            </div>
                        </div>

                        <div class="form-group">
                            <label>${this.t('notes')}</label>
                            <textarea id="ecNotes" rows="3">${d.notes || ''}</textarea>
                        </div>

                        <button type="submit" class="btn-primary">${this.t('save_changes')}</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')" style="margin-right: 0.5rem;">${this.t('btn_cancel')}</button>
                    </form>
                    <div id="editCandidateMessage"></div>
                </div>
            `;

            document.getElementById('editCandidateForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    const saveResponse = await fetch(`/api/candidates/${candidateId}/details`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${auth.getToken()}`
                        },
                        body: JSON.stringify({
                            firstName: document.getElementById('ecFirstName').value,
                            lastName: document.getElementById('ecLastName').value,
                            idNumber: document.getElementById('ecIdNumber').value,
                            idType: document.getElementById('ecIdType').value,
                            phone: document.getElementById('ecPhone').value,
                            cellPhone: document.getElementById('ecCellPhone').value,
                            email: document.getElementById('ecEmail').value,
                            birthDate: document.getElementById('ecBirthDate').value,
                            fatherName: document.getElementById('ecFatherName').value,
                            motherName: document.getElementById('ecMotherName').value,
                            motherMaidenName: document.getElementById('ecMotherMaidenName').value,
                            address: document.getElementById('ecAddress').value,
                            city: document.getElementById('ecCity').value,
                            country: document.getElementById('ecCountry').value,
                            zipCode: document.getElementById('ecZipCode').value,
                            floor: document.getElementById('ecFloor').value,
                            entrance: document.getElementById('ecEntrance').value,
                            apartment: document.getElementById('ecApartment').value,
                            notes: document.getElementById('ecNotes').value
                        })
                    });
                    if (!saveResponse.ok) {
                        const err = await saveResponse.json();
                        throw new Error(err.error || 'שגיאה בעדכון');
                    }
                    this.showMessage(this.t('cand_updated'), 'success', 'editCandidateMessage');
                    setTimeout(() => this.showCandidateProfile(candidateId), 1500);
                } catch (error) {
                    this.showMessage(error.message, 'error', 'editCandidateMessage');
                }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showCandidatePermissionsOverride(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        const catalog = this.getCandidatePermissionsCatalog();

        try {
            const response = await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error('מועמד לא נמצא');
            const c = await response.json();
            const effective = c.effectivePermissions || [];

            const checkboxes = catalog.map(p => `
                <label style="display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0; cursor: pointer;">
                    <input type="checkbox" name="ovperm" value="${p.key}" ${effective.includes(p.key) ? 'checked' : ''}
                        style="width: 18px; height: 18px; cursor: pointer;">
                    <span>${p.label}</span>
                </label>
            `).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>🔑 הרשאות מותאמות אישית — ${c.personalDetails?.firstName || ''} ${c.personalDetails?.lastName || ''}</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0f4ff; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #764ba2;">
                        מצב נוכחי: <strong>${c.usesDefaultPermissions ? 'ברירת מחדל' : 'מותאם אישית'}</strong>.
                        שמירה כאן תיצור הרשאות ייחודיות למועמד זה בלבד (override). אפשר לחזור לברירת המחדל בכל עת.
                    </p>
                    <form id="overrideForm">
                        <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                            ${checkboxes}
                        </div>
                        <button type="submit" class="btn-primary">💾 שמור הרשאות מותאמות</button>
                        ${!c.usesDefaultPermissions ? `<button type="button" class="btn-secondary" onclick="dashboard.resetCandidatePermissions('${candidateId}')" style="margin-right: 0.5rem; background:#f59e0b; color:#fff;">↩️ חזרה לברירת מחדל</button>` : ''}
                        <button type="button" class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')" style="margin-right: 0.5rem;">ביטול</button>
                    </form>
                    <div id="overrideMessage"></div>
                </div>
            `;

            document.getElementById('overrideForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const checked = [...document.querySelectorAll('input[name="ovperm"]:checked')].map(cb => cb.value);
                try {
                    const saveResponse = await fetch(`/api/candidates/${candidateId}/permissions`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${auth.getToken()}`
                        },
                        body: JSON.stringify({ permissions: checked })
                    });
                    if (!saveResponse.ok) {
                        const err = await saveResponse.json();
                        throw new Error(err.error || 'שגיאה בשמירה');
                    }
                    this.showMessage('הרשאות מותאמות נשמרו!', 'success', 'overrideMessage');
                    setTimeout(() => this.showCandidateProfile(candidateId), 1500);
                } catch (error) {
                    this.showMessage(error.message, 'error', 'overrideMessage');
                }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async resetCandidatePermissions(candidateId) {
        try {
            const response = await fetch(`/api/candidates/${candidateId}/permissions`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${auth.getToken()}`
                },
                body: JSON.stringify({ permissions: null })
            });
            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.error || 'שגיאה');
            }
            this.showMessage('ההרשאות אופסו לברירת המחדל', 'success', 'overrideMessage');
            setTimeout(() => this.showCandidateProfile(candidateId), 1500);
        } catch (error) {
            this.showMessage(error.message, 'error', 'overrideMessage');
        }
    }

    getFieldVisibilityCatalog() {
        return [
            { key: 'personalDetails.firstName', label: 'שם פרטי' },
            { key: 'personalDetails.lastName', label: 'שם משפחה' },
            { key: 'personalDetails.phone', label: 'טלפון' },
            { key: 'personalDetails.cellPhone', label: 'פלאפון' },
            { key: 'personalDetails.email', label: 'דוא"ל' },
            { key: 'personalDetails.birthDate', label: 'תאריך לידה' },
            { key: 'personalDetails.fatherName', label: 'שם האב' },
            { key: 'personalDetails.motherName', label: 'שם האם' },
            { key: 'personalDetails.motherMaidenName', label: 'שם נעורים האם' },
            { key: 'personalDetails.idNumber', label: 'ת.ז./מספר זיהוי' },
            { key: 'personalDetails.idType', label: 'סוג זיהוי' },
            { key: 'personalDetails.address', label: 'כתובת' },
            { key: 'personalDetails.city', label: 'עיר' },
            { key: 'personalDetails.country', label: 'מדינה' },
            { key: 'personalDetails.floor', label: 'קומה' },
            { key: 'personalDetails.entrance', label: 'כניסה' },
            { key: 'personalDetails.apartment', label: 'דירה' },
            { key: 'personalDetails.zipCode', label: 'מיקוד' },
            { key: 'personalDetails.notes', label: 'הערות' },
        ];
    }

    async showCandidateFiles(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        const isMainAdmin = auth.getUser().userType === 'main_admin';
        const canManage = auth.hasPermission('manage_file_permissions');

        try {
            const [cResp, fResp] = await Promise.all([
                fetch(`/api/candidates/${candidateId}`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } }),
                fetch(`/api/candidates/${candidateId}/files`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })
            ]);
            const c = await cResp.json();
            const files = await fResp.json();
            const cName = `${(c.personalDetails || {}).firstName || ''} ${(c.personalDetails || {}).lastName || ''}`.trim();

            const photos = files.filter(f => f.type === 'photo');
            const documents = files.filter(f => f.type === 'document');
            const medical = files.filter(f => f.type === 'medical');

            const visLabel = (v) => {
                const l = (v || {}).level || 'private';
                return l === 'public' ? '🟢 ציבורי' : l === 'medical' ? '🏥 רפואי' : '🔒 פרטי';
            };
            const sizeLabel = (s) => s < 1024 ? s + 'B' : s < 1048576 ? (s/1024).toFixed(1) + 'KB' : (s/1048576).toFixed(1) + 'MB';

            const renderFileList = (fileList, title, icon) => {
                if (!fileList.length) return `<p style="color: #888;">${icon} אין ${title}</p>`;
                return `<h4>${icon} ${title} (${fileList.length})</h4>` + fileList.map(f => `
                    <div style="display: flex; align-items: center; gap: 0.75rem; padding: 0.5rem; background: #f9fafb; border-radius: 5px; margin-bottom: 0.5rem;">
                        ${f.mimeType?.startsWith('image/') ? `<img src="/api/files/${f.fileId}?token=${auth.getToken()}" style="width:60px; height:60px; object-fit:cover; border-radius:4px;" onerror="this.style.display='none'">` : `<div style="width:60px; height:60px; background:#e5e7eb; border-radius:4px; display:flex; align-items:center; justify-content:center; font-size:1.5rem;">📄</div>`}
                        <div style="flex:1;">
                            <div><strong>${f.originalName || f.filename}</strong></div>
                            <div style="font-size:0.8rem; color:#888;">${sizeLabel(f.size)} | ${visLabel(f.visibility)} | ${new Date(f.uploadedAt).toLocaleDateString('he-IL')}</div>
                        </div>
                        <div style="display:flex; gap:0.3rem;">
                            <a href="/api/files/${f.fileId}?token=${auth.getToken()}" target="_blank" class="btn-secondary" style="padding:0.3rem 0.6rem; font-size:0.8rem;">👁️ צפייה</a>
                            ${canManage ? `<button class="btn-secondary" onclick="dashboard.editFileVisibility('${f.fileId}', '${candidateId}')" style="padding:0.3rem 0.6rem; font-size:0.8rem;">⚙️</button>` : ''}
                            ${canManage ? `<button class="btn-secondary" onclick="dashboard.deleteFile('${f.fileId}', '${candidateId}')" style="padding:0.3rem 0.6rem; font-size:0.8rem; background:#ef4444; color:white;">🗑️</button>` : ''}
                        </div>
                    </div>
                `).join('');
            };

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>📎 קבצים ותמונות — ${cName}</h2>

                    ${auth.hasPermission('upload_files') ? `
                    <div style="background: #f0f4ff; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem; border: 2px dashed #667eea;">
                        <h4>📤 העלאת קובץ חדש</h4>
                        <form id="uploadForm" enctype="multipart/form-data" style="display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: flex-end;">
                            <div>
                                <label style="font-size:0.85rem;">קובץ</label>
                                <input type="file" id="fileInput" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.rtf" required style="padding:0.4rem;">
                            </div>
                            <div>
                                <label style="font-size:0.85rem;">סוג</label>
                                <select id="fileType" style="padding:0.4rem;">
                                    <option value="photo">📷 תמונה</option>
                                    <option value="document">📄 מסמך</option>
                                    <option value="medical">🏥 רפואי</option>
                                </select>
                            </div>
                            <div>
                                <label style="font-size:0.85rem;">נראות</label>
                                <select id="fileVisibility" style="padding:0.4rem;">
                                    <option value="public">🟢 ציבורי</option>
                                    <option value="private" selected>🔒 פרטי</option>
                                    <option value="medical">🏥 רפואי</option>
                                </select>
                            </div>
                            <button type="submit" class="btn-primary" style="padding:0.5rem 1rem;">📤 העלה</button>
                        </form>
                        <div id="uploadMessage" style="margin-top:0.5rem;"></div>
                        <div id="uploadProgress" style="display:none; margin-top:0.5rem;">
                            <div style="background:#e5e7eb; border-radius:5px; overflow:hidden; height:6px;">
                                <div id="uploadBar" style="background:#667eea; height:100%; width:0%; transition:width 0.3s;"></div>
                            </div>
                        </div>
                    </div>` : ''}

                    <div style="margin-bottom: 1.5rem;">${renderFileList(photos, 'תמונות', '📷')}</div>
                    <div style="margin-bottom: 1.5rem;">${renderFileList(documents, 'מסמכים', '📄')}</div>
                    <div style="margin-bottom: 1.5rem;">${renderFileList(medical, 'מסמכים רפואיים', '🏥')}</div>

                    <button class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')">חזרה לפרופיל</button>
                </div>
            `;

            const uploadForm = document.getElementById('uploadForm');
            if (uploadForm) {
                uploadForm.addEventListener('submit', async (e) => {
                    e.preventDefault();
                    const fileInput = document.getElementById('fileInput');
                    if (!fileInput.files.length) return;

                    const formData = new FormData();
                    formData.append('file', fileInput.files[0]);
                    formData.append('type', document.getElementById('fileType').value);
                    formData.append('visibilityLevel', document.getElementById('fileVisibility').value);

                    const progress = document.getElementById('uploadProgress');
                    progress.style.display = 'block';
                    document.getElementById('uploadBar').style.width = '50%';

                    try {
                        const resp = await fetch(`/api/candidates/${candidateId}/files`, {
                            method: 'POST',
                            headers: { 'Authorization': `Bearer ${auth.getToken()}` },
                            body: formData
                        });
                        document.getElementById('uploadBar').style.width = '100%';
                        if (!resp.ok) throw new Error((await resp.json()).error || 'שגיאה');
                        this.showMessage('קובץ הועלה בהצלחה!', 'success', 'uploadMessage');
                        setTimeout(() => this.showCandidateFiles(candidateId), 1000);
                    } catch (err) {
                        this.showMessage(err.message, 'error', 'uploadMessage');
                        progress.style.display = 'none';
                    }
                });
            }
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async deleteFile(fileId, candidateId) {
        if (!confirm('למחוק את הקובץ?')) return;
        try {
            const resp = await fetch(`/api/files/${fileId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!resp.ok) throw new Error((await resp.json()).error || 'שגיאה');
            this.showCandidateFiles(candidateId);
        } catch (err) { alert(err.message); }
    }

    async editFileVisibility(fileId, candidateId) {
        const newLevel = prompt('הזן רמת נראות (public / private / medical):', 'private');
        if (!newLevel || !['public', 'private', 'medical'].includes(newLevel)) return;
        try {
            const resp = await fetch(`/api/files/${fileId}/visibility`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ level: newLevel })
            });
            if (!resp.ok) throw new Error((await resp.json()).error || 'שגיאה');
            this.showCandidateFiles(candidateId);
        } catch (err) { alert(err.message); }
    }

    async showFieldVisibilityOverride(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        const catalog = this.getFieldVisibilityCatalog();

        try {
            const response = await fetch(`/api/candidates/${candidateId}/field-visibility`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error('שגיאה בטעינת נראות שדות');
            const data = await response.json();
            const resolved = data.resolved || {};
            const overrides = data.overrides || {};
            const usesDefaults = data.usesDefaults;

            const cResp = await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            const c = await cResp.json();
            const cName = `${(c.personalDetails || {}).firstName || ''} ${(c.personalDetails || {}).lastName || ''}`.trim();

            const rows = catalog.map(f => {
                const val = resolved[f.key] || 'private';
                const isOverridden = overrides && f.key in overrides;
                return `
                <tr style="${isOverridden ? 'background: #fef3c7;' : ''}">
                    <td style="padding: 0.5rem;">${f.label}</td>
                    <td style="padding: 0.5rem;">
                        <select name="fv_${f.key}" data-field="${f.key}" style="padding: 0.4rem; border-radius: 4px; border: 1px solid #ccc;">
                            <option value="public" ${val === 'public' ? 'selected' : ''}>🟢 ציבורי</option>
                            <option value="private" ${val === 'private' ? 'selected' : ''}>🔒 פרטי</option>
                            <option value="medical" ${val === 'medical' ? 'selected' : ''}>🏥 רפואי</option>
                        </select>
                    </td>
                    <td style="padding: 0.5rem; color: #888; font-size: 0.85rem;">${isOverridden ? 'מותאם' : 'ברירת מחדל'}</td>
                </tr>`;
            }).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>👁️ נראות שדות — ${cName}</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0fdf4; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #059669;">
                        מצב נוכחי: <strong>${usesDefaults ? 'ברירת מחדל' : 'מותאם אישית'}</strong>.
                        🟢 ציבורי = נראה לכל בעל הרשאת צפייה בפרופיל ציבורי | 🔒 פרטי = רק בעלי הרשאת פרופיל פרטי | 🏥 רפואי = רק בעלי הרשאת צפייה רפואית
                    </p>
                    <form id="fieldVisForm">
                        <table style="width: 100%; border-collapse: collapse; background: #f9fafb; border-radius: 5px;">
                            <thead><tr style="background: #e5e7eb;">
                                <th style="padding: 0.5rem; text-align: right;">שדה</th>
                                <th style="padding: 0.5rem; text-align: right;">נראות</th>
                                <th style="padding: 0.5rem; text-align: right;">מצב</th>
                            </tr></thead>
                            <tbody>${rows}</tbody>
                        </table>
                        <div style="margin-top: 1rem;">
                            <button type="submit" class="btn-primary">💾 שמור נראות מותאמת</button>
                            ${!usesDefaults ? `<button type="button" class="btn-secondary" onclick="dashboard.resetFieldVisibility('${candidateId}')" style="margin-right: 0.5rem; background:#f59e0b; color:#fff;">↩️ חזרה לברירת מחדל</button>` : ''}
                            <button type="button" class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')">ביטול</button>
                        </div>
                    </form>
                    <div id="fvMessage"></div>
                </div>
            `;

            document.getElementById('fieldVisForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const selects = document.querySelectorAll('#fieldVisForm select[data-field]');
                const visibility = {};
                selects.forEach(sel => { visibility[sel.dataset.field] = sel.value; });
                try {
                    const saveResp = await fetch(`/api/candidates/${candidateId}/field-visibility`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                        body: JSON.stringify({ fieldVisibility: visibility })
                    });
                    if (!saveResp.ok) throw new Error((await saveResp.json()).error || 'שגיאה');
                    this.showMessage('נראות שדות נשמרה!', 'success', 'fvMessage');
                    setTimeout(() => this.showCandidateProfile(candidateId), 1500);
                } catch (err) { this.showMessage(err.message, 'error', 'fvMessage'); }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async resetFieldVisibility(candidateId) {
        try {
            const resp = await fetch(`/api/candidates/${candidateId}/field-visibility`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ fieldVisibility: null })
            });
            if (!resp.ok) throw new Error((await resp.json()).error || 'שגיאה');
            this.showMessage('נראות השדות אופסה לברירת המחדל', 'success', 'fvMessage');
            setTimeout(() => this.showCandidateProfile(candidateId), 1500);
        } catch (err) { this.showMessage(err.message, 'error', 'fvMessage'); }
    }

    async showRelativesManager(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען...</p>';
        const isMainAdmin = auth.getUser().userType === 'main_admin';

        try {
            const c = await (await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            })).json();
            const relatives = c.relatives || [];
            const cName = `${(c.personalDetails || {}).firstName || ''} ${(c.personalDetails || {}).lastName || ''}`.trim();

            const relRows = relatives.length ? relatives.map(r => `
                <tr style="${r.forbiddenMarriage ? 'background:#fee2e2;' : ''}">
                    <td>${r.firstName} ${r.lastName}</td>
                    <td>${r.gender === 'male' ? this.t('rel_male') : r.gender === 'female' ? this.t('rel_female') : '-'}</td>
                    <td>${r.matchedCandidateId ? this.t('rel_found_in_system') : this.t('rel_not_found')}</td>
                    <td>${r.confirmedRelative ? '✅' : '❌'}</td>
                    <td>${r.forbiddenMarriage ? `<strong style="color:#dc2626;">${this.t('rel_forbidden')}</strong>` : (r.willingToMatch ? this.t('rel_open_to_match') : '—')}</td>
                    <td style="white-space:nowrap;">
                        ${r.forbiddenMarriage
                            ? (isMainAdmin ? `<button class="btn-secondary" style="padding:0.35rem 0.7rem; font-size:0.8rem; background:#f59e0b; color:#fff;" onclick="dashboard.unmarkForbidden('${candidateId}','${r.relativeId}')">${this.t('rel_unmark_forbidden')}</button>` : `<small style="color:#999;">${this.t('rel_main_admin_only')}</small>`)
                            : `<button class="btn-secondary" style="padding:0.35rem 0.7rem; font-size:0.8rem; background:#dc2626; color:#fff;" onclick="dashboard.markForbidden('${candidateId}','${r.relativeId}')">${this.t('rel_mark_forbidden')}</button>`}
                        <button class="btn-secondary" style="padding:0.35rem 0.7rem; font-size:0.8rem;" onclick="dashboard.deleteRelative('${candidateId}','${r.relativeId}',${r.forbiddenMarriage})">🗑️</button>
                    </td>
                </tr>
            `).join('') : `<tr><td colspan="6" style="text-align:center; color:#888;">${this.t('rel_none')}</td></tr>`;

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('rel_title')} — ${cName}</h2>

                    <h3 style="margin:1rem 0 0.5rem; color:#667eea;">${this.t('rel_search_title')}</h3>
                    <div style="background:#f9fafb; padding:1rem; border-radius:5px; margin-bottom:1.5rem;">
                        <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:flex-end;">
                            <div><label style="display:block; font-size:0.85rem;">${this.t('first_name')}</label><input type="text" id="relFirstName" style="padding:0.5rem;"></div>
                            <div><label style="display:block; font-size:0.85rem;">${this.t('last_name')}</label><input type="text" id="relLastName" style="padding:0.5rem;"></div>
                            <div><label style="display:block; font-size:0.85rem;">${this.t('rel_gender')}</label>
                                <select id="relGender" style="padding:0.5rem;">
                                    <option value="">—</option>
                                    <option value="male">${this.t('rel_male')}</option>
                                    <option value="female">${this.t('rel_female')}</option>
                                </select>
                            </div>
                            <button class="btn-primary" style="padding:0.55rem 1rem;" onclick="dashboard.searchRelative('${candidateId}')">${this.t('rel_search_btn')}</button>
                        </div>
                        <div id="relSearchResults" style="margin-top:1rem;"></div>
                    </div>

                    <h3 style="margin-bottom:0.5rem; color:#667eea;">${this.t('rel_list_title')}</h3>
                    <table class="users-table" style="width:100%;">
                        <thead><tr><th>${this.t('cand_name')}</th><th>${this.t('rel_gender')}</th><th>${this.t('rel_in_system')}</th><th>${this.t('rel_confirmed')}</th><th>${this.t('cand_status')}</th><th>${this.t('actions')}</th></tr></thead>
                        <tbody>${relRows}</tbody>
                    </table>

                    <p style="color:#666; font-size:0.85rem; margin-top:1rem; background:#fef3c7; padding:0.75rem; border-radius:5px;">
                        ${this.t('rel_warning')}
                    </p>
                    <button class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')" style="margin-top:1rem;">${this.t('rel_back_to_profile')}</button>
                    <div id="relMessage"></div>
                </div>
            `;
        } catch (error) {
            contentContainer.innerHTML = `<p style="color:red;">❌ ${error.message}</p>`;
        }
    }

    async searchRelative(candidateId) {
        const results = document.getElementById('relSearchResults');
        const firstName = document.getElementById('relFirstName').value.trim();
        const lastName = document.getElementById('relLastName').value.trim();
        const gender = document.getElementById('relGender').value;
        if (!firstName && !lastName) { results.innerHTML = `<span style="color:#888;">${this.t('rel_enter_name')}</span>`; return; }
        results.innerHTML = '🔍 מחפש...';
        try {
            const r = await fetch(`/api/candidates/${candidateId}/relatives/search`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ firstName, lastName, gender })
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || 'שגיאה');

            let html = `<p style="margin-bottom:0.5rem;"><strong>${d.count} ${this.t('rel_results')}.</strong></p>`;
            if (d.count) {
                html += d.results.map(p => `
                    <div style="border:1px solid #e0e0e0; border-radius:5px; padding:0.75rem; margin-bottom:0.5rem;">
                        <strong>${p.firstName} ${p.lastName}</strong> ${p.phone ? '· ' + p.phone : ''}<br>
                        <small style="color:#666;">אב: ${p.fatherName || '-'} · אם: ${p.motherName || '-'} ${p.address ? '· ' + p.address : ''}</small><br>
                        <button class="btn-primary" style="padding:0.4rem 0.8rem; font-size:0.85rem; margin-top:0.5rem;"
                            onclick="dashboard.confirmRelative('${candidateId}','${p.candidateId}','${(p.firstName||'').replace(/'/g,'')}','${(p.lastName||'').replace(/'/g,'')}')">${this.t('rel_is_relative')}</button>
                    </div>
                `).join('');
            }
            html += `<div style="margin-top:0.5rem;"><button class="btn-secondary" style="padding:0.4rem 0.8rem; font-size:0.85rem;"
                onclick="dashboard.confirmRelative('${candidateId}','','${firstName.replace(/'/g,'')}','${lastName.replace(/'/g,'')}')">${this.t('rel_add_manual')}</button></div>`;
            results.innerHTML = html;
        } catch (error) {
            results.innerHTML = `<span style="color:red;">❌ ${error.message}</span>`;
        }
    }

    async confirmRelative(candidateId, matchedId, firstName, lastName) {
        const gender = document.getElementById('relGender') ? document.getElementById('relGender').value : '';
        const willing = confirm(this.t('rel_willing_confirm'));
        try {
            const r = await fetch(`/api/candidates/${candidateId}/relatives`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({
                    firstName, lastName, gender,
                    matchedCandidateId: matchedId || null,
                    confirmedRelative: true,
                    willingToMatch: willing,
                    forbiddenMarriage: false
                })
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || 'שגיאה');
            this.showRelativesManager(candidateId);
        } catch (error) {
            this.showMessage(error.message, 'error', 'relMessage');
        }
    }

    async markForbidden(candidateId, relativeId) {
        if (!confirm(this.t('rel_mark_forbidden_confirm'))) return;
        await this._updateRelative(candidateId, relativeId, { forbiddenMarriage: true, willingToMatch: false });
    }

    async unmarkForbidden(candidateId, relativeId) {
        if (!confirm(this.t('rel_unmark_forbidden_confirm'))) return;
        await this._updateRelative(candidateId, relativeId, { forbiddenMarriage: false });
    }

    async _updateRelative(candidateId, relativeId, body) {
        try {
            const r = await fetch(`/api/candidates/${candidateId}/relatives/${relativeId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify(body)
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || 'שגיאה');
            this.showRelativesManager(candidateId);
        } catch (error) {
            alert('❌ ' + error.message);
        }
    }

    async deleteRelative(candidateId, relativeId, isForbidden) {
        if (isForbidden && auth.getUser().userType !== 'main_admin') {
            alert(this.t('rel_forbidden_cant_remove'));
            return;
        }
        if (!confirm(this.t('rel_delete_confirm'))) return;
        try {
            const r = await fetch(`/api/candidates/${candidateId}/relatives/${relativeId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || 'שגיאה');
            this.showRelativesManager(candidateId);
        } catch (error) {
            alert('❌ ' + error.message);
        }
    }

    async showAllCandidates() {
        const container = document.getElementById('candidatesContainer');
        container.innerHTML = `<p>${this.t('cand_loading')}</p>`;

        try {
            const response = await fetch('/api/candidates', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error('Error loading candidates');

            const candidates = await response.json();

            if (!candidates.length) {
                container.innerHTML = `<p>${this.t('cand_none')}</p>`;
                return;
            }

            let html = `
                <h3>${this.t('cand_list_title')}</h3>
                <table class="users-table" style="width: 100%;">
                    <thead>
                        <tr>
                            <th>${this.t('cand_name')}</th>
                            <th>${this.t('cand_cellphone')}</th>
                            <th>${this.t('cand_status')}</th>
                            <th>${this.t('cand_questionnaire')}</th>
                            <th>${this.t('actions')}</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            candidates.forEach(c => {
                const hasQuestionnaire = c.questionnaire && c.questionnaire.answers ? '✅' : '❌';
                const d = c.personalDetails || {};
                const name = (d.firstName || d.lastName) ? `${d.firstName || ''} ${d.lastName || ''}`.trim() : `${c.candidateId.substring(0, 8)}...`;
                html += `
                    <tr ondblclick="dashboard.showCandidateProfile('${c.candidateId}')" style="cursor: pointer;">
                        <td>${name}</td>
                        <td>${d.cellPhone || d.phone || '-'}</td>
                        <td>${this.getStatusLabel(c.status)}</td>
                        <td>${hasQuestionnaire}</td>
                        <td>
                            <button class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.9rem; margin-left: 0.4rem;"
                                onclick="dashboard.showCandidateProfile('${c.candidateId}')">
                                ${this.t('cand_details')}
                            </button>
                            <button class="btn-secondary" style="padding: 0.5rem 1rem; font-size: 0.9rem;"
                                onclick="dashboard.showStatusChanger('${c.candidateId}')">
                                ${this.t('cand_change_status')}
                            </button>
                        </td>
                    </tr>
                `;
            });

            html += `
                    </tbody>
                </table>
                <p style="margin-top: 1rem; color: #666;">${this.t('cand_total')} ${candidates.length}</p>
            `;

            container.innerHTML = html;
        } catch (error) {
            container.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    showCandidatesByStatus() {
        const container = document.getElementById('candidatesContainer');
        const statuses = ['registration', 'active', 'in_process', 'paused', 'married', 'archive', 'not_wanted'];

        container.innerHTML = `
            <h3>סינון לפי סטטוס</h3>
            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5rem; margin-bottom: 1.5rem;">
                ${statuses.map(s => `
                    <button class="btn-primary" style="padding: 0.75rem;" onclick="dashboard.filterByStatus('${s}')">
                        ${this.getStatusLabel(s)}
                    </button>
                `).join('')}
            </div>
            <div id="statusFilterResults"></div>
        `;
    }

    async filterByStatus(status) {
        const container = document.getElementById('statusFilterResults');
        container.innerHTML = '<p>📋 טוען...</p>';

        try {
            const response = await fetch(`/api/candidates/by-status/${status}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            const data = await response.json();
            const candidates = data.candidates || [];

            if (!candidates.length) {
                container.innerHTML = `<p>אין מועמדים עם סטטוס: ${this.getStatusLabel(status)}</p>`;
                return;
            }

            let html = `
                <h4>${this.getStatusLabel(status)} (${candidates.length})</h4>
                <table class="users-table" style="width: 100%; margin-top: 1rem;">
                    <thead>
                        <tr>
                            <th>ID</th>
                            <th>פעולות</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            candidates.forEach(c => {
                html += `
                    <tr>
                        <td>${c.candidateId.substring(0, 12)}...</td>
                        <td>
                            <button class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.9rem; margin-left: 0.4rem;"
                                onclick="dashboard.showStatusChanger('${c.candidateId}')">
                                שנה סטטוס
                            </button>
                            <button class="btn-secondary" style="padding: 0.5rem 1rem; font-size: 0.9rem;"
                                onclick="dashboard.showCandidateHistory('${c.candidateId}')">
                                📜 היסטוריה
                            </button>
                        </td>
                    </tr>
                `;
            });

            html += `
                    </tbody>
                </table>
            `;

            container.innerHTML = html;
        } catch (error) {
            container.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showArchiveView() {
        const contentContainer = document.getElementById('contentContainer');
        const statuses = ['registration', 'active', 'in_process', 'paused', 'married', 'archive', 'not_wanted'];

        contentContainer.innerHTML = `
            <div class="card">
                <h2>🏛️ ארכיון וסטטוסים</h2>
                <p style="color: #666; margin-bottom: 1.5rem;">בחר סטטוס כדי לצפות במועמדים, לשנות סטטוס או לראות היסטוריית שינויים.</p>

                <div id="statusOverview" style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.75rem; margin-bottom: 2rem;">
                    <p>📊 טוען מונים...</p>
                </div>

                <h3 style="margin-bottom: 1rem;">סינון לפי סטטוס</h3>
                <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.5rem; margin-bottom: 1.5rem;">
                    ${statuses.map(s => `
                        <button class="btn-primary" style="padding: 0.75rem;" onclick="dashboard.filterByStatus('${s}')">
                            ${this.getStatusLabel(s)}
                        </button>
                    `).join('')}
                </div>
                <div id="statusFilterResults"></div>
            </div>
        `;

        // Load counts per status
        try {
            const response = await fetch('/api/candidates', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            const candidates = response.ok ? await response.json() : [];
            const list = Array.isArray(candidates) ? candidates : (candidates.candidates || []);

            const counts = {};
            statuses.forEach(s => counts[s] = 0);
            list.forEach(c => {
                const st = c.status || 'registration';
                counts[st] = (counts[st] || 0) + 1;
            });

            const overview = document.getElementById('statusOverview');
            overview.innerHTML = statuses.map(s => `
                <div style="background: #f0f4ff; padding: 1rem; border-radius: 5px; text-align: center; cursor: pointer;"
                    onclick="dashboard.filterByStatus('${s}')">
                    <div style="font-size: 1.8rem; font-weight: bold; color: #667eea;">${counts[s]}</div>
                    <div style="color: #666; margin-top: 0.4rem; font-size: 0.85rem;">${this.getStatusLabel(s)}</div>
                </div>
            `).join('');
        } catch (error) {
            const overview = document.getElementById('statusOverview');
            if (overview) overview.innerHTML = `<p style="color: red;">❌ שגיאה בטעינת מונים: ${error.message}</p>`;
        }
    }

    async showCandidateHistory(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📜 טוען היסטוריה...</p>';

        try {
            const response = await fetch(`/api/candidates/${candidateId}/history`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });

            if (!response.ok) throw new Error('שגיאה בטעינת היסטוריה');

            const history = await response.json();

            let html = `
                <div class="card">
                    <h2>📜 היסטוריית סטטוסים</h2>
                    <p style="color: #666; margin-bottom: 1.5rem;">מועמד: ${candidateId.substring(0, 12)}...</p>
            `;

            if (!history.length) {
                html += '<p>אין שינויי סטטוס מתועדים למועמד זה.</p>';
            } else {
                html += `
                    <table class="users-table" style="width: 100%;">
                        <thead>
                            <tr>
                                <th>מ-</th>
                                <th>אל</th>
                                <th>סיבה</th>
                                <th>הערות</th>
                                <th>תאריך</th>
                            </tr>
                        </thead>
                        <tbody>
                `;
                history.slice().reverse().forEach(h => {
                    const date = h.changedAt ? new Date(h.changedAt).toLocaleString('he-IL') : '-';
                    html += `
                        <tr>
                            <td>${this.getStatusLabel(h.oldStatus)}</td>
                            <td>${this.getStatusLabel(h.newStatus)}</td>
                            <td>${h.reason || '-'}</td>
                            <td>${h.notes || '-'}</td>
                            <td style="font-size: 0.85rem;">${date}</td>
                        </tr>
                    `;
                });
                html += '</tbody></table>';
            }

            html += `
                    <button class="btn-secondary" onclick="dashboard.showArchiveView()" style="margin-top: 1.5rem;">חזור</button>
                </div>
            `;

            contentContainer.innerHTML = html;
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    showStatusChanger(candidateId) {
        const statuses = ['registration', 'active', 'in_process', 'paused', 'married', 'archive', 'not_wanted'];
        const container = document.getElementById('contentContainer');

        container.innerHTML = `
            <div class="card">
                <h2>🏷️ שנה סטטוס</h2>
                <p style="margin-bottom: 1rem; color: #666;">מועמד: ${candidateId.substring(0, 12)}...</p>
                <form id="statusChangeForm">
                    <div class="form-group">
                        <label>סטטוס חדש:</label>
                        <select id="newStatus" required>
                            <option value="">בחר סטטוס</option>
                            ${statuses.map(s => `<option value="${s}">${this.getStatusLabel(s)}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>סיבה:</label>
                        <input type="text" id="reason" placeholder="לדוגמא: מתוך בקשת מועמד">
                    </div>
                    <div class="form-group">
                        <label>הערות:</label>
                        <textarea id="notes" placeholder="הערות נוספות" rows="3"></textarea>
                    </div>
                    <button type="submit" class="btn-primary">✅ עדכן סטטוס</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showCandidatesView()" style="margin-right: 0.5rem;">ביטול</button>
                </form>
                <div id="statusMessage"></div>
            </div>
        `;

        document.getElementById('statusChangeForm').addEventListener('submit', async (e) => {
            e.preventDefault();

            try {
                const response = await fetch(`/api/candidates/${candidateId}/update-status`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${auth.getToken()}`
                    },
                    body: JSON.stringify({
                        status: document.getElementById('newStatus').value,
                        reason: document.getElementById('reason').value,
                        notes: document.getElementById('notes').value
                    })
                });

                const data = await response.json();

                if (!response.ok) throw new Error(data.error);

                this.showMessage('סטטוס עודכן בהצלחה!', 'success', 'statusMessage');
                setTimeout(() => this.showCandidatesView(), 1500);
            } catch (error) {
                this.showMessage(`❌ ${error.message}`, 'error', 'statusMessage');
            }
        });
    }

    getStatusLabel(status) {
        const labels = {
            'registration': '📝 רישום',
            'active': '✅ פעיל',
            'in_process': '⏳ בתהליך',
            'paused': '⏸️ מושהה',
            'married': '💍 נשוי/ה',
            'archive': '📦 ארכיון',
            'not_wanted': '❌ לא רוצה'
        };
        return labels[status] || status;
    }

    async showStatisticsView() {
        if (!auth.hasPermission('view_action_history')) {
            document.getElementById('contentContainer').innerHTML = `<p>${this.t('no_permission')}</p>`;
            return;
        }

        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📊 טוען סטטיסטיקות...</p>';

        try {
            const response = await fetch('/api/statistics/detailed', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error('שגיאה בטעינת סטטיסטיקות');

            const stats = await response.json();

            let html = `
                <div class="card">
                    <h2>📊 סטטיסטיקות מערכת</h2>
                    <hr style="margin: 1rem 0;">

                    <h3>👫 מועמדים</h3>
                    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-bottom: 2rem;">
                        <div style="background: #f0f4ff; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #667eea;">${stats.candidates.total}</div>
                            <div style="color: #666; margin-top: 0.5rem;">סה"כ מועמדים</div>
                        </div>
                        <div style="background: #d1fae5; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #10b981;">${stats.candidates.withQuestionnaire}</div>
                            <div style="color: #666; margin-top: 0.5rem;">השלימו שאלון</div>
                        </div>
                        <div style="background: #fed7aa; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #f59e0b;">${stats.candidates.completionRate}%</div>
                            <div style="color: #666; margin-top: 0.5rem;">שיעור השלמה</div>
                        </div>
                    </div>

                    <h3>💑 התאמות</h3>
                    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-bottom: 2rem;">
                        <div style="background: #f3e8ff; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #a855f7;">${stats.matches.total}</div>
                            <div style="color: #666; margin-top: 0.5rem;">סה"כ התאמות</div>
                        </div>
                        <div style="background: #fee2e2; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #ef4444;">${stats.matches.highQuality}</div>
                            <div style="color: #666; margin-top: 0.5rem;">התאמות איכותיות</div>
                        </div>
                        <div style="background: #e0e7ff; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #6366f1;">${stats.matches.averagePercentage}%</div>
                            <div style="color: #666; margin-top: 0.5rem;">ממוצע התאמה</div>
                        </div>
                    </div>

                    <h3>📈 חלוקת סטטוסים</h3>
                    <table class="users-table" style="width: 100%; margin-bottom: 2rem;">
                        <thead>
                            <tr>
                                <th>סטטוס</th>
                                <th>כמות</th>
                                <th>אחוז</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            const totalCandidates = stats.candidates.total;
            Object.entries(stats.candidates.byStatus).forEach(([status, count]) => {
                const percentage = totalCandidates > 0 ? Math.round((count / totalCandidates) * 100) : 0;
                html += `
                    <tr>
                        <td>${this.getStatusLabel(status)}</td>
                        <td>${count}</td>
                        <td>
                            <div style="background: #f0f4ff; padding: 0.5rem; border-radius: 3px; text-align: center;">
                                ${percentage}%
                            </div>
                        </td>
                    </tr>
                `;
            });

            html += `
                        </tbody>
                    </table>

                    <h3>👥 משתמשים</h3>
                    <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1rem;">
                        <p><strong>סה"כ משתמשים:</strong> ${stats.users.total}</p>
                        ${Object.entries(stats.users.byType).map(([type, count]) => `
                            <p style="margin: 0.5rem 0;">• ${this.getUserTypeLabel(type)}: ${count}</p>
                        `).join('')}
                    </div>

                    <p style="margin-top: 1rem; color: #999; font-size: 0.9rem;">
                        ✅ עדכון אחרון: ${new Date(stats.timestamp).toLocaleString('he-IL')}
                    </p>
                </div>
            `;

            contentContainer.innerHTML = html;
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ שגיאה: ${error.message}</p>`;
        }
    }

    async showMyCandidateProfile() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען פרופיל...</p>';
        try {
            const resp = await fetch('/api/candidates/me', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!resp.ok) {
                const err = await resp.json();
                if (resp.status === 404) {
                    contentContainer.innerHTML = `
                        <div class="card">
                            <h2>👤 הפרופיל שלי</h2>
                            <p style="color:#888;">פרופיל מועמד עדיין לא נוצר עבורך במערכת. פנה למנהל.</p>
                        </div>`;
                } else {
                    throw new Error(err.error || 'שגיאה');
                }
                return;
            }
            const c = await resp.json();
            const d = c.personalDetails || {};
            const hasQ = !!(c.questionnaire && c.questionnaire.completedAt);

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>👤 הפרופיל שלי</h2>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.75rem; background:#f9fafb; padding:1rem; border-radius:5px; margin-bottom:1.5rem;">
                        <p><strong>שם:</strong> ${d.firstName || ''} ${d.lastName || ''}</p>
                        <p><strong>טלפון:</strong> ${d.phone || '-'}</p>
                        <p><strong>פלאפון:</strong> ${d.cellPhone || '-'}</p>
                        <p><strong>אימייל:</strong> ${d.email || '-'}</p>
                        <p><strong>תאריך לידה:</strong> ${d.birthDate || '-'}</p>
                        <p><strong>עיר:</strong> ${d.city || '-'}</p>
                    </div>
                    <div style="background:${hasQ ? '#d1fae5' : '#fef3c7'}; padding:1rem; border-radius:5px; margin-bottom:1.5rem; border-right:4px solid ${hasQ ? '#10b981' : '#f59e0b'};">
                        <strong>שאלון:</strong> ${hasQ ? `✅ הושלם ב-${new Date(c.questionnaire.completedAt).toLocaleDateString('he-IL')}` : '⏳ טרם הושלם'}
                    </div>
                    <button class="btn-primary" onclick="dashboard.switchView('questionnaire')">📝 לשאלון</button>
                </div>
            `;
        } catch (err) {
            contentContainer.innerHTML = `<p style="color:red;">❌ ${err.message}</p>`;
        }
    }

    showQuestionnaireLink() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>📝 שאלון</h2>
                <p style="margin-bottom:1.5rem; color:#555;">מילוי השאלון הוא שלב חשוב בתהליך השידוכים. מומלץ למלא אותו בסביבה שקטה ולהקדיש לו זמן מספיק.</p>
                <div style="background:#f0f4ff; padding:1.5rem; border-radius:8px; border-right:4px solid #667eea; margin-bottom:1.5rem;">
                    <p style="margin:0 0 0.5rem;"><strong>⏱️ זמן משוער:</strong> 5-6 שעות</p>
                    <p style="margin:0 0 0.5rem;"><strong>💾 שמירה אוטומטית:</strong> התשובות נשמרות תוך כדי מילוי</p>
                    <p style="margin:0;"><strong>↩️ המשך ממקום עצירה:</strong> ניתן לחזור ולהמשיך בכל עת</p>
                </div>
                <a href="/questionnaire.html" class="btn-primary" style="display:inline-block; text-decoration:none;">▶️ פתח את השאלון</a>
            </div>
        `;
    }

    async showOffersView() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = '<p>📋 טוען הצעות...</p>';
        try {
            const resp = await fetch('/api/candidates/me', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!resp.ok) {
                contentContainer.innerHTML = `<div class="card"><h2>💌 הצעות שידוך</h2><p style="color:#888;">פרופיל מועמד לא נמצא. פנה למנהל.</p></div>`;
                return;
            }
            const c = await resp.json();
            const offers = c.offers || [];

            if (!offers.length) {
                contentContainer.innerHTML = `
                    <div class="card">
                        <h2>💌 הצעות שידוך</h2>
                        <p style="color:#888; margin-top:1rem;">אין הצעות שידוך כרגע. ברגע שמישהו ימצא עבורך התאמה, ההצעות יופיעו כאן.</p>
                    </div>`;
                return;
            }

            const offerRows = offers.map(o => `
                <div style="background:#f9fafb; padding:1rem; border-radius:5px; margin-bottom:0.75rem; border-right:4px solid ${o.status === 'pending' ? '#f59e0b' : o.status === 'accepted' ? '#10b981' : '#ef4444'};">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <div>
                            <strong>${o.matchedName || 'הצעה'}</strong>
                            <span style="margin-right:1rem; color:#888; font-size:0.85rem;">${new Date(o.createdAt).toLocaleDateString('he-IL')}</span>
                        </div>
                        <span style="padding:0.3rem 0.75rem; border-radius:20px; font-size:0.85rem;
                            background:${o.status === 'pending' ? '#fef3c7' : o.status === 'accepted' ? '#d1fae5' : '#fee2e2'};
                            color:${o.status === 'pending' ? '#92400e' : o.status === 'accepted' ? '#065f46' : '#991b1b'};">
                            ${o.status === 'pending' ? '⏳ ממתין' : o.status === 'accepted' ? '✅ התקבל' : '❌ סורב'}
                        </span>
                    </div>
                    ${o.notes ? `<p style="margin-top:0.5rem; color:#555; font-size:0.9rem;">${o.notes}</p>` : ''}
                </div>
            `).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>💌 הצעות שידוך (${offers.length})</h2>
                    <div style="margin-top:1rem;">${offerRows}</div>
                </div>`;
        } catch (err) {
            contentContainer.innerHTML = `<p style="color:red;">❌ ${err.message}</p>`;
        }
    }

    getUserTypeLabel(userType) {
        if (typeof i18n !== 'undefined') {
            const k = 'ut_' + userType;
            const v = i18n.t(k);
            if (v !== k) return v;
        }
        const labels = {
            'main_admin': 'מנהל מערכת ראשי',
            'admin': 'מנהל מערכת כללי',
            'community_admin': 'מנהל קהילה ראשי',
            'community_support': 'מנהל קהילה תומך',
            'matchmaker': 'שדכן',
            'medical_expert': 'יועץ רפואי',
            'medical_matchmaker': 'שדכן רפואי',
            'recommender': 'ממליץ',
            'candidate': 'מועמד',
            'parent': 'הורה',
            'senior_matchmaker': 'שדכן בכיר',
            'rabbinical_matchmaker': 'שדכן רבני'
        };
        return labels[userType] || userType;
    }

    showMatchesView() {
        const T = (k) => this.t(k);
        const can = (p) => auth.hasPermission(p);
        const types = [
            { type: 'individual', perm: 'request_private_match',  icon: '👤', label: 'בקשת התאמה יחידנית', desc: 'לפי מועמד בודד' },
            { type: 'group',      perm: 'request_group_match',    icon: '👥', label: 'בקשת התאמה קבוצתית', desc: 'לפי שיוך (עיר/עיסוק…)' },
            { type: 'community',  perm: 'request_community_match', icon: '🏘️', label: 'בקשת התאמה קהילתית', desc: 'לפי קהילה' },
            { type: 'general',    perm: 'request_general_match',   icon: '🌍', label: 'בקשת התאמה כללית', desc: 'לכל המנויים' },
        ].filter(t => can(t.perm));
        const cc = document.getElementById('contentContainer');
        if (!types.length && !can('view_match_history')) { cc.innerHTML = `<p>${this.t('no_permission')}</p>`; return; }
        const cards = types.map(t => `
            <div onclick="dashboard.startMatchRequest('${t.type}')" style="cursor:pointer; background:#fff; border:1px solid #e5e7eb; border-radius:10px; padding:1.1rem; text-align:center; transition:.15s;"
                 onmouseover="this.style.boxShadow='0 6px 16px rgba(118,75,162,.18)'; this.style.borderColor='#764ba2';"
                 onmouseout="this.style.boxShadow='none'; this.style.borderColor='#e5e7eb';">
                <div style="font-size:2rem;">${t.icon}</div>
                <div style="font-weight:700; margin-top:.3rem;">${t.label}</div>
                <div style="color:#888; font-size:.82rem;">${t.desc}</div>
            </div>`).join('');
        cc.innerHTML = `
            <div class="card">
                <h2>${T('nav_matches')}</h2>
                <p style="color:#666;">בחר סוג בקשת התאמה (כל סוג דורש הרשאה נפרדת):</p>
                <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:1rem;">${cards}</div>
                ${can('view_match_history') ? `<button class="btn-secondary" style="margin-top:1rem;" onclick="dashboard.showMatchHistory()">📜 היסטוריית בקשות התאמה</button>` : ''}
                <div id="matchReqArea" style="margin-top:1.5rem;"></div>
            </div>
        `;
    }

    async startMatchRequest(type) {
        const area = document.getElementById('matchReqArea');
        let form = '';
        if (type === 'individual') {
            area.innerHTML = '<p>📋 טוען מועמדים…</p>';
            let opts = '';
            try {
                const res = await fetch('/api/candidates', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
                const data = await res.json();
                const cands = Array.isArray(data) ? data : (data.candidates || []);
                opts = cands.map(c => {
                    const p = c.profile || {};
                    const nm = ((p.firstName || '') + ' ' + (p.lastName || '')).trim() || c.candidateId;
                    return `<option value="${c.candidateId}">${nm}</option>`;
                }).join('');
            } catch {}
            form = `<label>בחר מועמד</label><select id="mrCandidate" style="width:100%; max-width:320px; display:block; margin:.4rem 0;">${opts}</select>`;
        } else if (type === 'group') {
            form = `<div style="display:flex; gap:.5rem; align-items:end; flex-wrap:wrap;">
                    <div><label>שדה שיוך</label><select id="mrField"><option value="city">עיר</option><option value="occupation">עיסוק</option></select></div>
                    <div><label>ערך</label><input id="mrValue" placeholder="לדוגמא: בית שמש"></div>
                </div>`;
        } else if (type === 'community') {
            let comms = [];
            try { comms = (await (await fetch('/api/communities', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).communities || []; } catch {}
            form = comms.length
                ? `<label>קהילה</label><select id="mrCommunityId" style="display:block; margin:.4rem 0;">${comms.map(c => `<option value="${c.id}">${this._esc(c.name)}</option>`).join('')}</select>`
                : `<p style="color:#888;">אין קהילות מוגדרות. הקם קהילה במסך "קהילות" תחילה.</p>`;
        } else {
            form = `<p>בקשת התאמה לכל המנויים שהשלימו שאלון.</p>`;
        }
        const titles = { individual: 'יחידנית', group: 'קבוצתית', community: 'קהילתית', general: 'כללית' };
        area.innerHTML = `
            <div style="background:#f9fafb; border:1px solid #eee; border-radius:8px; padding:1rem;">
                <h3 style="margin-top:0;">בקשת התאמה ${titles[type]}</h3>
                ${form}
                <button class="btn-primary" style="margin-top:.7rem;" onclick="dashboard.runMatchRequest('${type}')">🔎 הרץ התאמה</button>
                <div id="mrResults" style="margin-top:1rem;"></div>
            </div>
        `;
    }

    async runMatchRequest(type) {
        const g = (id) => (document.getElementById(id)?.value || '').trim();
        const params = {};
        if (type === 'individual') params.candidateId = g('mrCandidate');
        else if (type === 'group') { params.field = g('mrField'); params.value = g('mrValue'); }
        else if (type === 'community') params.communityId = g('mrCommunityId');
        const out = document.getElementById('mrResults');
        out.innerHTML = '<p>📋 מחשב התאמות…</p>';
        try {
            const res = await fetch('/api/match-requests', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ type, params }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            out.innerHTML = this.renderMatchResults(data);
        } catch (e) { out.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    renderMatchResults(data) {
        const rows = (data.results || []).map(m => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:.5rem .7rem; border-bottom:1px solid #f0f0f0; ${m.forbiddenMarriage ? 'background:#fef2f2;' : ''}">
                <span>${m.candidate1Name} ↔ ${m.candidate2Name} ${m.forbiddenMarriage ? '<span style="color:#dc2626;">⚠️ פסול חיתון</span>' : ''}</span>
                <strong style="color:#764ba2;">${m.matchPercentage}%</strong>
            </div>`).join('');
        return `<p style="color:#555;">נמצאו <strong>${data.resultCount}</strong> התאמות${data.blocked ? ` · ${data.blocked} פסולי-חיתון הוחרגו` : ''}${data.label ? ` (${data.label})` : ''}</p>${rows || '<p style="color:#888;">לא נמצאו התאמות.</p>'}`;
    }

    async showMatchHistory() {
        const area = document.getElementById('matchReqArea');
        area.innerHTML = '<p>📋 טוען היסטוריה…</p>';
        try {
            const res = await fetch('/api/match-requests', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            const reqs = data.requests || [];
            const typeLabel = { individual: 'יחידנית', group: 'קבוצתית', community: 'קהילתית', general: 'כללית' };
            const rows = reqs.map(r => `
                <div style="display:flex; justify-content:space-between; align-items:center; gap:.5rem; padding:.5rem .7rem; border-bottom:1px solid #f0f0f0;">
                    <span>${typeLabel[r.type] || r.type} · ${r.label || ''} · <strong>${r.resultCount}</strong> תוצאות · <small style="color:#888;">${new Date(r.createdAt).toLocaleString('he-IL')}</small></span>
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.archiveMatchRequest('${r.requestId}')">🗄️ ארכב</button>
                </div>`).join('');
            area.innerHTML = `<div style="background:#f9fafb; border:1px solid #eee; border-radius:8px; padding:1rem;"><h3 style="margin-top:0;">📜 היסטוריית בקשות התאמה</h3>${rows || '<p style="color:#888;">אין בקשות.</p>'}</div>`;
        } catch (e) { area.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    async archiveMatchRequest(id) {
        try {
            const res = await fetch(`/api/match-requests/${id}/archive`, { method: 'PUT', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'שגיאה');
            this.showMatchHistory();
        } catch (e) { alert('❌ ' + e.message); }
    }

    async showBestMatches() {
        const container = document.getElementById('matchesContainer');
        container.innerHTML = '<p>📋 טוען התאמות...</p>';

        try {
            const response = await fetch('/api/matches/find-best', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('שגיאה בטעינת התאמות');
            }

            const data = await response.json();
            const matches = data.topMatches || [];

            if (!matches.length) {
                container.innerHTML = '<p>לא נמצאו התאמות</p>';
                return;
            }

            let html = `
                <h3>🏆 10 התאמות הטובות ביותר</h3>
                <table class="users-table" style="width: 100%;">
                    <thead>
                        <tr>
                            <th>מועמד 1</th>
                            <th>מועמד 2</th>
                            <th>אחוז התאמה</th>
                            <th>פעולות</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            matches.forEach((match, idx) => {
                const percentage = match.matchPercentage;
                const isForbidden = match.forbiddenMarriage === true;
                const rowBg = isForbidden ? 'background:#fff0f0;' : '';
                const statusColor = isForbidden ? '#dc2626' : (percentage > 75 ? '#10b981' : percentage > 50 ? '#f59e0b' : '#ef4444');
                html += `
                    <tr style="${rowBg}">
                        <td>${match.candidate1Name || match.candidate1Id.substring(0, 8) + '...'}</td>
                        <td>${match.candidate2Name || match.candidate2Id.substring(0, 8) + '...'}</td>
                        <td>
                            <div style="background: ${statusColor}; color: white; padding: 0.5rem; border-radius: 5px; text-align: center; font-weight: 600;">
                                ${percentage}%
                                ${isForbidden ? '<div style="font-size:0.75rem; margin-top:0.2rem;">⚠️ פסול חיתון</div>' : ''}
                            </div>
                        </td>
                        <td>
                            <button class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.9rem;"
                                onclick="dashboard.showMatchDetails('${match.candidate1Id}', '${match.candidate2Id}')">
                                הצג פרטים
                            </button>
                        </td>
                    </tr>
                `;
            });

            html += `
                    </tbody>
                </table>
                <p style="margin-top: 1rem; font-size: 0.9rem; color: #666;">סה"כ ${data.totalPossibleMatches} התאמות אפשריות</p>
            `;

            container.innerHTML = html;
        } catch (error) {
            container.innerHTML = `<p style="color: red;">❌ שגיאה: ${error.message}</p>`;
        }
    }

    showPrivateMatch() {
        const container = document.getElementById('matchesContainer');
        container.innerHTML = `
            <h3>🔍 חיפוש פרטני</h3>
            <div style="margin-bottom: 1rem;">
                <label>בחר מועמד:</label>
                <input type="text" id="candidateIdInput" placeholder="הזן ID של מועמד" style="width: 100%; padding: 0.5rem; border: 2px solid #e0e0e0; border-radius: 5px; margin-top: 0.5rem;">
                <button class="btn-primary" style="margin-top: 0.5rem;" onclick="dashboard.searchMatches()">🔍 חפש התאמות</button>
            </div>
            <div id="privateMatchResults"></div>
        `;
    }

    async searchMatches() {
        const candidateId = document.getElementById('candidateIdInput').value;
        if (!candidateId) {
            alert('בבקשה הזן ID של מועמד');
            return;
        }

        const resultsContainer = document.getElementById('privateMatchResults');
        resultsContainer.innerHTML = '<p>📋 טוען התאמות...</p>';

        try {
            const response = await fetch(`/api/matches/find-for-candidate/${candidateId}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) {
                throw new Error('מועמד לא נמצא');
            }

            const data = await response.json();
            const matches = data.matches || [];

            if (!matches.length) {
                resultsContainer.innerHTML = '<p>לא נמצאו התאמות למועמד זה</p>';
                return;
            }

            let html = `
                <h4>התאמות עבור מועמד ${candidateId.substring(0, 8)}...</h4>
                <table class="users-table" style="width: 100%; margin-top: 1rem;">
                    <thead>
                        <tr>
                            <th>מועמד</th>
                            <th>סטטוס</th>
                            <th>אחוז התאמה</th>
                            <th>פעולות</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            matches.forEach(match => {
                const percentage = match.matchPercentage;
                const isForbidden = match.forbiddenMarriage === true;
                const rowBg = isForbidden ? 'background:#fff0f0;' : '';
                const statusColor = isForbidden ? '#dc2626' : (percentage > 75 ? '#10b981' : percentage > 50 ? '#f59e0b' : '#ef4444');
                html += `
                    <tr style="${rowBg}">
                        <td>${match.candidateName || match.candidateId.substring(0, 8) + '...'}</td>
                        <td>${match.status}</td>
                        <td>
                            <div style="background: ${statusColor}; color: white; padding: 0.5rem; border-radius: 5px; text-align: center; font-weight: 600;">
                                ${percentage}%
                                ${isForbidden ? '<div style="font-size:0.75rem; margin-top:0.2rem;">⚠️ פסול חיתון</div>' : ''}
                            </div>
                        </td>
                        <td>
                            <button class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.9rem;">
                                פנה
                            </button>
                        </td>
                    </tr>
                `;
            });

            html += `
                    </tbody>
                </table>
            `;

            resultsContainer.innerHTML = html;
        } catch (error) {
            resultsContainer.innerHTML = `<p style="color: red;">❌ שגיאה: ${error.message}</p>`;
        }
    }

    showMatchDetails(candidate1Id, candidate2Id) {
        alert(`שפר התאמה בין:\n${candidate1Id}\n${candidate2Id}`);
    }

    showMessage(message, type, elementId = 'passwordMessage') {
        const element = document.getElementById(elementId);
        element.className = `message message-${type}`;
        element.textContent = message;
    }

}

// Initialize dashboard when page loads
let dashboard;
document.addEventListener('DOMContentLoaded', () => {
    dashboard = new Dashboard();
});
