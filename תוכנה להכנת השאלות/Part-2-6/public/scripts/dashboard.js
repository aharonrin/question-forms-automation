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

        // Load the admin's wording overrides + dynamic profile-field schema before first render
        if (typeof i18n !== 'undefined' && i18n.loadOverrides) await i18n.loadOverrides();
        await this.loadProfileFields();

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
        // Companions get a restricted dashboard (no candidate wizard); only a forced
        // password change on first login.
        if (user.userType === 'companion') {
            this.setupUI();
            if (user.mustChangePassword) {
                const hb = document.getElementById('homeBtn'); if (hb) hb.style.display = 'none';
                this.showForcePasswordChange();
            } else {
                this.buildNavigation();
                this.showHomeView();
            }
            this.applySecurityHardening();
            return;
        }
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
                    <td style="padding:.4rem; color:#888; white-space:nowrap;">${e.at ? new Date(e.at).toLocaleString(this._locale()) : ''}</td>
                    <td style="padding:.4rem;">${this._esc(e.username || '—')}</td>
                    <td style="padding:.4rem;"><span style="font-weight:600;">${e.method}</span> ${this._esc(e.path)}</td>
                    <td style="padding:.4rem; color:${(e.status >= 200 && e.status < 300) ? '#059669' : '#dc2626'};">${e.status}</td>
                </tr>`).join('');
            document.getElementById('auditList').innerHTML = entries.length
                ? `<p style="color:#555;">${this.t('audit_total_pre')}${data.total}${this.t('audit_total_mid')}${entries.length}${this.t('audit_total_suffix')}</p>
                   <table style="width:100%; border-collapse:collapse; font-size:.88rem;"><thead><tr style="text-align:right; color:#764ba2;">
                   <th style="padding:.4rem;">${this.t('audit_col_time')}</th><th style="padding:.4rem;">${this.t('audit_col_user')}</th><th style="padding:.4rem;">${this.t('audit_col_action')}</th><th style="padding:.4rem;">${this.t('audit_col_status')}</th></tr></thead><tbody>${rows}</tbody></table>`
                : `<p style="color:#888;">${this.t('audit_none')}</p>`;
        } catch (e) { document.getElementById('auditList').innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    async showSecuritySettings() {
        const cc = document.getElementById('contentContainer');
        let s = { watermark: false, disableCopy: false, disableRightClick: false };
        try { s = await (await fetch('/api/security-settings', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json(); } catch {}
        cc.innerHTML = `
            <div class="card" style="max-width:600px;">
                <h2>${this.t('sec_title')}</h2>
                <p style="color:#555;">${this.t('sec_intro')}</p>
                <label style="display:flex; align-items:center; gap:.5rem; margin:.6rem 0;"><input type="checkbox" id="secWm" ${s.watermark ? 'checked' : ''}> ${this.t('sec_watermark')}</label>
                <label style="display:flex; align-items:center; gap:.5rem; margin:.6rem 0;"><input type="checkbox" id="secCopy" ${s.disableCopy ? 'checked' : ''}> ${this.t('sec_disable_copy')}</label>
                <label style="display:flex; align-items:center; gap:.5rem; margin:.6rem 0;"><input type="checkbox" id="secRc" ${s.disableRightClick ? 'checked' : ''}> ${this.t('sec_disable_rightclick')}</label>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveSecuritySettings()">${this.t('save_icon')}</button> <button class="btn-secondary" onclick="dashboard.showSettingsView()">${this.t('btn_back2')}</button></div>
                <div id="secMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }
    async saveSecuritySettings() {
        const body = { watermark: document.getElementById('secWm').checked, disableCopy: document.getElementById('secCopy').checked, disableRightClick: document.getElementById('secRc').checked };
        try {
            const res = await fetch('/api/security-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMessage('✅ ' + this.t('sec_saved'), 'success', 'secMsg');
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
        if (lb) { if (typeof i18n !== 'undefined') lb.textContent = i18n.t('logout'); lb.onclick = () => { if (confirm(this.t('logout_confirm'))) auth.logout(); }; }
        if (typeof i18n !== 'undefined') i18n.onChange = () => this.renderWizard();

        this.renderWizard();
    }

    renderWizard() {
        const w = this.wizard;
        const stepId = w.steps[w.step];
        const titles = { language: this.t('wiz_title_language'), password: this.t('wiz_title_password'), details: this.t('cu_personal_details'), finish: this.t('wiz_title_finish') };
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
                <p style="color:#888; margin:0 0 .2rem;">${this.t('wiz_step_pre')}${w.step + 1}${this.t('wiz_step_mid')}${w.steps.length}</p>
                <h2 style="margin-top:0;">${this.t('wiz_welcome_pre')}${titles[stepId]}</h2>
                ${body}
                <div id="wizardMessage" style="margin-top:.6rem;"></div>
                <div style="display:flex; justify-content:space-between; margin-top:1.3rem;">
                    <button class="btn-secondary" onclick="dashboard.wizardBack()" ${w.step === 0 ? 'style="visibility:hidden;"' : ''}>${this.t('wiz_back')}</button>
                    <button class="btn-primary" onclick="dashboard.wizardNext()">${stepId === 'finish' ? this.t('wiz_finish_btn') : this.t('wiz_next')}</button>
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
            <p>${this.t('wiz_lang_intro')}</p>
            <label style="font-weight:600;">${this.t('wiz_sys_lang')}</label>
            <div style="display:flex; gap:.5rem; margin:.4rem 0 1.2rem;">${sysBtn('he', 'עברית')}${sysBtn('en', 'English')}${sysBtn('yi', 'אידיש')}</div>
            <label style="font-weight:600;">${this.t('wiz_q_lang')}</label>
            <div style="display:flex; gap:.5rem; margin:.4rem 0 1.2rem;">${qBtn('he', 'עברית')}${qBtn('en', 'English')}${qBtn('yi', 'אידיש')}</div>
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
            <p>${this.t('wiz_pw_intro')}</p>
            <div class="form-group"><label>${this.t('wiz_pw_current')}</label><input type="password" id="wizOldPw"></div>
            <div class="form-group"><label>${this.t('wiz_pw_new')}</label><input type="password" id="wizNewPw">
                <small style="color:#888; display:block; margin-top:.3rem;">${this.t('wiz_pw_hint')}</small></div>
            <div class="form-group"><label>${this.t('wiz_pw_confirm')}</label><input type="password" id="wizConfirmPw"></div>
        `;
    }

    wizardDetailsStep() {
        // Rendered from the dynamic profile-field schema (admin-editable).
        return `
            <p>${this.t('wiz_details_intro')}</p>
            ${this.renderProfileFieldsGrouped('wd_', this.wizard.data.profile || {})}
        `;
    }

    wizardFinishStep() {
        const u = auth.getUser();
        return `
            <p style="font-size:1.05rem;">${this.t('wiz_finish_pre')}${this.wizard.data.profile.firstName || u.username}${this.t('wiz_finish_post')}</p>
            <p>${this.t('wiz_finish_body')}</p>
            <p style="color:#888; font-size:.9rem;">${this.t('wiz_finish_note')}</p>
        `;
    }

    captureWizardDetails() {
        const keys = (this.profileFields || []).map(f => f.key);
        const p = this.wizard.data.profile;
        keys.forEach(k => { const el = document.getElementById('wd_' + k); if (el) p[k] = el.value.trim(); });
        if (p.cellPhone || p.homePhone) p.phone = p.cellPhone || p.homePhone;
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
            if (newPw !== confirmPw) { this.showMessage(this.t('passwords_no_match'), 'error', 'wizardMessage'); return; }
            const errs = [];
            if (newPw.length < 8) errs.push(this.t('pwerr_8chars'));
            if (!/[a-z]/.test(newPw)) errs.push(this.t('pwerr_lower'));
            if (!/[A-Z]/.test(newPw)) errs.push(this.t('pwerr_upper'));
            if (!/[0-9]/.test(newPw)) errs.push(this.t('pwerr_number'));
            if (!/[!@#$%^&*()_+\-=\[\]{};:\'",.<>?/\\|`~]/.test(newPw)) errs.push(this.t('pwerr_special'));
            if (errs.length) { this.showMessage(this.t('pw_missing_pre') + errs.join(', '), 'error', 'wizardMessage'); return; }
            try {
                const resp = await fetch('/api/auth/change-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw })
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || this.t('err_generic'));
                const user = auth.getUser(); user.mustChangePassword = false; localStorage.setItem('user', JSON.stringify(user)); auth.user = user;
                w.passwordDone = true;
            } catch (err) { this.showMessage(err.message, 'error', 'wizardMessage'); return; }
        } else if (stepId === 'details') {
            this.captureWizardDetails();
            const reqKeys = new Set([...(w.required || []), ...((this.profileFields || []).filter(f => f.required).map(f => f.key))]);
            const missing = [...reqKeys].filter(k => !w.data.profile[k]);
            if (missing.length) { this.showMessage(this.t('wiz_required_missing'), 'error', 'wizardMessage'); return; }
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
                <h2>${this.t('fpc_title')}</h2>
                <p style="color: #555; margin-bottom: 1rem; background: #fef3c7; padding: 0.75rem; border-radius: 5px;">
                    ${this.t('fpc_intro')}
                </p>
                <form id="forceChangeForm">
                    <div class="form-group">
                        <label>${this.t('wiz_pw_current')}</label>
                        <input type="password" id="fcOldPassword" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('wiz_pw_new')}</label>
                        <input type="password" id="fcNewPassword" required minlength="8">
                        <small style="color: #888; display: block; margin-top: 0.3rem;">
                            ${this.t('wiz_pw_hint')}
                        </small>
                    </div>
                    <div class="form-group">
                        <label>${this.t('wiz_pw_confirm')}</label>
                        <input type="password" id="fcConfirmPassword" required>
                    </div>
                    <button type="submit" class="btn-primary">${this.t('fpc_submit')}</button>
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
                this.showMessage(this.t('passwords_no_match'), 'error', 'fcMessage');
                return;
            }

            const pwErrors = [];
            if (newPw.length < 8) pwErrors.push(this.t('pwerr_8chars'));
            if (!/[a-z]/.test(newPw)) pwErrors.push(this.t('pwerr_lower'));
            if (!/[A-Z]/.test(newPw)) pwErrors.push(this.t('pwerr_upper'));
            if (!/[0-9]/.test(newPw)) pwErrors.push(this.t('pwerr_number'));
            if (!/[!@#$%^&*()_+\-=\[\]{};:\'",.<>?/\\|`~]/.test(newPw)) pwErrors.push(this.t('pwerr_special'));
            if (pwErrors.length) {
                this.showMessage(this.t('pw_missing_pre') + pwErrors.join(', '), 'error', 'fcMessage');
                return;
            }

            try {
                const resp = await fetch('/api/auth/change-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw })
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data.error || this.t('err_generic'));

                const user = auth.getUser();
                user.mustChangePassword = false;
                localStorage.setItem('user', JSON.stringify(user));
                auth.user = user;

                this.showMessage(this.t('fpc_changed'), 'success', 'fcMessage');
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
        this._setupNavHistory();
        // Setup logout button (translate label)
        const logoutBtn = document.getElementById('logoutBtn');
        if (typeof i18n !== 'undefined') logoutBtn.textContent = i18n.t('logout');
        logoutBtn.onclick = () => {
            if (confirm(this.t('logout_confirm'))) {
                auth.logout();
            }
        };

        // Wording edit-mode toggle (main admin only) — click any on-screen text to fix it
        if (auth.getUser().userType === 'main_admin') {
            let eb = document.getElementById('wordingEditBtn');
            if (!eb) {
                eb = document.createElement('button');
                eb.id = 'wordingEditBtn';
                eb.className = 'btn-secondary';
                eb.style.cssText = 'font-size:.8rem; margin:0 .4rem;';
                eb.onclick = () => this.toggleWordingEdit();
                const nav = document.querySelector('.navbar-right') || document.querySelector('.navbar');
                if (nav) nav.insertBefore(eb, nav.firstChild);
            }
            eb.textContent = this.wordingEdit ? this.t('em_on') : this.t('em_toggle');
        }

        // "Menu" button — returns to the on-screen tile menu (replaces the side list)
        const homeBtn = document.getElementById('homeBtn');
        if (homeBtn) {
            if (typeof i18n !== 'undefined') homeBtn.textContent = '🏠 ' + i18n.t('menu');
            homeBtn.onclick = () => this.switchView('home');
        }
        // "Back" button — goes back one screen at a time (the menu button still
        // jumps straight to the home tiles). Visible only when there's history.
        const backBtn = document.getElementById('backBtn');
        if (backBtn) {
            backBtn.textContent = '↩️ ' + this.t('btn_back');
            backBtn.onclick = () => this.goBack();
        }
        this._updateNavButtons();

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

    // ===== Back-navigation history =====
    // Wraps every full-screen render method so that moving to a new screen pushes
    // the previous one onto a stack. "↩️ חזור" pops one screen; "🏠 תפריט" jumps
    // straight to the home tiles (and clears the trail). Fragment loaders that
    // render into a sub-element (not the main content area) are excluded.
    _setupNavHistory() {
        if (this._navWrapped) return;
        this._navWrapped = true;
        this._history = [];
        this._current = null;
        this._navRecording = true;
        const DENY = new Set([
            'showMessage', 'showForcePasswordChange',
            'showAllCandidates', 'showCandidatesByStatus', 'filterByStatus',
        ]);
        const proto = Object.getPrototypeOf(this);
        Object.getOwnPropertyNames(proto)
            .filter(n => n.startsWith('show') && !DENY.has(n) && typeof proto[n] === 'function')
            .forEach(name => {
                const orig = proto[name].bind(this);
                this[name] = (...args) => {
                    if (this._navRecording) {
                        if (name === 'showHomeView') {
                            this._history = [];               // the menu is the root
                            this._current = { name, fn: orig, args };
                        } else {
                            const same = this._current && this._current.name === name &&
                                JSON.stringify(this._current.args) === JSON.stringify(args);
                            if (!same) {
                                if (this._current) this._history.push(this._current);
                                this._current = { name, fn: orig, args };
                            }
                        }
                    }
                    const out = orig(...args);
                    this._updateNavButtons();
                    return out;
                };
            });
    }

    goBack() {
        if (!this._history || this._history.length === 0) { this.switchView('home'); return; }
        const prev = this._history.pop();
        this._current = prev;
        const wasRecording = this._navRecording;
        this._navRecording = false;
        try { prev.fn(...prev.args); }
        finally { this._navRecording = wasRecording; this._updateNavButtons(); }
    }

    _updateNavButtons() {
        const b = document.getElementById('backBtn');
        if (b) b.style.display = (this._history && this._history.length > 0) ? '' : 'none';
    }

    // Single declarative source of truth for what each user can reach.
    // Drives BOTH the side menu and the personalised home dashboard, so a
    // user only ever sees what they actually have access to (nothing else).
    getMenuItems() {
        const user = auth.getUser();
        const T = (k) => (typeof i18n !== 'undefined' ? i18n.t(k) : k);
        const isMain = user.userType === 'main_admin';

        // A companion (sub-account) gets a tightly restricted menu — they manage the
        // candidate's offers and recommendations and fill the financial questionnaire,
        // but never the matchmaking questionnaire or profile.
        if (user.userType === 'companion') {
            return [
                { id: 'home',            icon: '🏠', label: T('nav_home') },
                { id: 'offers',          icon: '💌', label: T('nav_offers') },
                { id: 'recommendations', icon: '💬', label: T('nav_recommendations') },
                { id: 'financial',       icon: '💰', label: T('nav_financial') },
                { id: 'change-password', icon: '🔐', label: T('nav_change_password') },
            ];
        }

        // A candidate gets a dedicated, ordered self-service menu (no duplicates).
        // This is the screen they land on after the first-login wizard, and
        // immediately on every later login.
        if (user.userType === 'candidate') {
            return [
                { id: 'home',             icon: '🏠', label: T('nav_home') },
                { id: 'profile',          icon: '🪪', label: T('desk_my_profile') },       // 1 הפרופיל שלי
                { id: 'change-password',  icon: '🔐', label: T('nav_change_password') },   // 2 שינוי סיסמא
                { id: 'questionnaire',    icon: '📝', label: T('nav_questionnaire') },      // 3 שאלון שלי
                { id: 'offers',           icon: '💌', label: T('nav_offers') },            // 4 הצעות
                { id: 'recommendations',  icon: '💬', label: T('nav_recommendations') },    // 5 המלצות
                { id: 'profile-settings', icon: '⚙️', label: T('nav_profile_settings') },  // 6 הגדרות פרופיל
                { id: 'contact',          icon: '✉️', label: T('nav_contact') },           // 7 צור קשר
                { id: 'relatives',        icon: '👪', label: T('nav_relatives') },          // 8 קרובי משפחה
            ];
        }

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
            // threaded contact/correspondence — open to every ALL-menu user (the
            // send form and the staff "awaiting response" tab gate themselves inside)
            { id: 'admin-messages',  icon: '📨', label: T('nav_admin_messages'),  always: true },
            { id: 'communities',     icon: '🏘️', label: T('nav_communities'),     perms: ['create_community', 'manage_community'] },
            { id: 'questionnaire-alerts', icon: '🔔', label: T('nav_questionnaire_alerts'), perms: ['view_questionnaire_alerts'] },
            { id: 'archive',         icon: '🏛️', label: T('nav_archive'),         perms: ['change_candidate_status', 'approve_candidate_status'] },
            { id: 'visibility-groups', icon: '👁️', label: T('nav_visibility_groups'), perms: ['manage_visibility_groups'] },
            { id: 'permissions',     icon: '🔑', label: T('nav_permissions'),     perms: ['add_permission_types'] },
            { id: 'audit-log',       icon: '📋', label: T('nav_audit_log'),       perms: ['view_audit_log'] },
            { id: 'statistics',      icon: '📊', label: T('nav_statistics'),      mainAdminOnly: true },
            { id: 'ui-text',         icon: '✏️', label: T('nav_ui_text'),        mainAdminOnly: true },
            { id: 'field-manager',   icon: '🧩', label: T('nav_field_manager'),  mainAdminOnly: true },
            { id: 'settings',        icon: '⚙️', label: T('nav_settings'),        mainAdminOnly: true },
            // candidate self-service
            { id: 'questionnaire',   icon: '📝', label: T('nav_questionnaire'),   userTypes: ['candidate'] },
            // the offers hub: "my offers" tab for everyone it concerns + a
            // "manage offers" tab for send_offers holders (offers-mgr was merged in)
            { id: 'offers',          icon: '💌', label: T('nav_offers'),          perms: ['send_offers'] },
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

    // Two-level menu: topics ("tabs") containing the permitted items. Drives both the
    // home tiles (topic tile -> its items) and the sidebar. Only items the user may
    // see (per getMenuItems) appear, and an empty topic disappears entirely.
    // Candidates/companions keep their dedicated flat menus (designed separately).
    getMenuGroups() {
        const T = (k) => (typeof i18n !== 'undefined' ? i18n.t(k) : k);
        const user = auth.getUser();
        const items = this.getMenuItems();
        if (user.userType === 'candidate' || user.userType === 'companion') {
            return [{ id: 'flat', icon: '', label: null, items }];
        }
        const GROUPS = [
            { id: 'desk',     icon: '🖥️', label: T('grp_desk'),
              ids: ['profile', 'recommendations', 'questionnaire', 'offers', 'matches', 'admin-messages', 'matchmaker-desk', 'candidate-desk'],
              sections: [
                  { label: T('grp_desk_info'),    ids: ['profile', 'recommendations', 'questionnaire'] },
                  { label: T('grp_desk_actions'), ids: ['offers', 'matches', 'admin-messages', 'matchmaker-desk', 'candidate-desk'] },
              ] },
            { id: 'settings', icon: '⚙️', label: T('grp_settings'),      ids: ['settings'] },
            { id: 'quest',    icon: '📝', label: T('grp_questionnaire'), ids: ['categories', 'questionnaire-flow', 'questions', 'questionnaire-alerts'] },
            { id: 'manage',   icon: '🛠️', label: T('grp_manage'),        ids: ['users', 'candidates', 'communities', 'field-manager', 'ui-text', 'visibility-groups'] },
            { id: 'info',     icon: '📊', label: T('grp_info'),          ids: ['archive', 'statistics'] },
            { id: 'security', icon: '🛡️', label: T('grp_security'),      ids: ['change-password', 'permissions', 'audit-log'] },
        ];
        const byId = {};
        items.forEach(i => { byId[i.id] = i; });
        const grouped = new Set();
        GROUPS.forEach(g => g.ids.forEach(id => grouped.add(id)));
        const out = [];
        // home (and any future item not mapped to a topic) stays a top-level tile
        const loose = items.filter(i => !grouped.has(i.id));
        if (loose.length) out.push({ id: 'top', icon: '', label: null, items: loose });
        GROUPS.forEach(g => {
            const gi = g.ids.map(id => byId[id]).filter(Boolean);
            if (!gi.length) return;
            const sections = g.sections
                ? g.sections.map(s => ({ label: s.label, items: s.ids.map(id => byId[id]).filter(Boolean) })).filter(s => s.items.length)
                : null;
            out.push({ id: g.id, icon: g.icon, label: g.label, items: gi, sections });
        });
        return out;
    }

    buildNavigation() {
        const navMenu = document.getElementById('navMenu');
        if (!navMenu) return;
        const T = (k) => (typeof i18n !== 'undefined' ? i18n.t(k) : k);

        navMenu.innerHTML = `<h3>${T('menu')}</h3>`;
        const addItems = (parent, items) => {
            const ul = document.createElement('ul');
            items.forEach(item => {
                const li = document.createElement('li');
                const a = document.createElement('a');
                a.href = '#';
                a.textContent = item.label;
                a.onclick = (e) => {
                    e.preventDefault();
                    this.switchView(item.id);
                };
                li.appendChild(a);
                ul.appendChild(li);
            });
            parent.appendChild(ul);
        };
        this.getMenuGroups().forEach(g => {
            if (!g.label) { addItems(navMenu, g.items); return; }
            const det = document.createElement('details');
            det.open = true;
            const sum = document.createElement('summary');
            sum.textContent = `${g.icon} ${g.label}`;
            sum.style.cssText = 'cursor:pointer; font-weight:700; padding:.3rem 0; user-select:none;';
            det.appendChild(sum);
            addItems(det, g.items);
            navMenu.appendChild(det);
        });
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
            case 'ui-text':
                this.showUiTextManager();
                break;
            case 'field-manager':
                this.showFieldManager();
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
            case 'questionnaire-alerts':
                this.showQuestionnaireAlertsView();
                break;
            case 'questionnaire':
                this.showQuestionnaireLink();
                break;
            case 'offers':
                this.showOffersView();
                break;
            case 'offers-mgr':
                this.showOfferManager();
                break;
            case 'financial':
                this.showFinancialQuestionnaire();
                break;
            case 'profile-settings':
                this.showProfileSettings();
                break;
            case 'contact':
                // the candidate's "contact" item opens the threaded messages screen
                this.showAdminMessagesView();
                break;
            case 'relatives':
                this.showMyRelatives();
                break;
            default:
                contentContainer.innerHTML = `<p>${this.t('view_not_developed')}</p>`;
        }
    }

    t(key) {
        return (typeof i18n !== 'undefined') ? i18n.t(key) : key;
    }

    _homeTileHtml(domId, icon, title, onclickJs, caption) {
        return `
            <div id="${domId}" onclick="${onclickJs}" tabindex="0"
                 onkeydown="if(event.key==='Enter')${onclickJs}"
                 style="cursor:pointer; background:#fff; border:1px solid #e5e7eb; border-radius:12px; padding:1.8rem 1.2rem; text-align:center; box-shadow:0 1px 3px rgba(0,0,0,.06); transition:.15s;"
                 onmouseover="this.style.boxShadow='0 8px 22px rgba(118,75,162,.2)'; this.style.transform='translateY(-3px)'; this.style.borderColor='#764ba2';"
                 onmouseout="this.style.boxShadow='0 1px 3px rgba(0,0,0,.06)'; this.style.transform='none'; this.style.borderColor='#e5e7eb';">
                <div style="font-size:2.9rem; line-height:1;">${icon || '▫️'}</div>
                <div style="font-weight:700; font-size:1.05rem; margin-top:.6rem; color:#333;">${title}</div>
                ${caption ? `<div style="font-size:.78rem; color:#999; margin-top:.45rem; line-height:1.5;">${caption}</div>` : ''}
            </div>`;
    }

    showHomeView() {
        const contentContainer = document.getElementById('contentContainer');
        const user = auth.getUser();
        const clean = (s) => ((s || '').replace(/^[^\p{L}]+/u, '').trim() || s);

        // Personalised landing: topic tiles ("tabs"); clicking one opens its items.
        // Candidates/companions get their flat menus rendered as item tiles directly.
        const tiles = this.getMenuGroups().map(g => {
            if (!g.label) {
                return g.items.filter(i => i.id !== 'home')
                    .map(i => this._homeTileHtml(`homeCard_${i.id}`, i.icon, clean(i.label), `dashboard.switchView('${i.id}')`, ''))
                    .join('');
            }
            const caption = g.items.map(i => clean(i.label)).join(' · ');
            return this._homeTileHtml(`homeCard_group_${g.id}`, g.icon, g.label, `dashboard.showMenuGroup('${g.id}')`, caption);
        }).join('');

        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('welcome')}, ${user.profile?.firstName || user.username}!</h2>
                <p style="color:#666; margin:0;"><strong>${this.t('role')}:</strong> ${this.getUserTypeLabel(user.userType)}</p>
            </div>
            <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:1.2rem; margin-top:1rem;">
                ${tiles}
            </div>
        `;
        this._decorateHomeBadges();   // fire-and-forget: alert + pending-message counters
    }

    showMenuGroup(gid) {
        const g = this.getMenuGroups().find(x => x.id === gid);
        if (!g || !g.label) { this.switchView('home'); return; }
        const contentContainer = document.getElementById('contentContainer');
        const clean = (s) => ((s || '').replace(/^[^\p{L}]+/u, '').trim() || s);
        const grid = (items) => `
            <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:1.2rem; margin-top:1rem;">
                ${items.map(i => this._homeTileHtml(`homeCard_${i.id}`, i.icon, clean(i.label), `dashboard.switchView('${i.id}')`, '')).join('')}
            </div>`;
        // sub-sections (e.g. My Desk: info / actions) or a single flat grid
        const body = g.sections
            ? g.sections.map(s => `<h3 style="margin:1.4rem 0 0; color:#555; border-bottom:1px solid #e5e7eb; padding-bottom:.3rem;">${s.label}</h3>${grid(s.items)}`).join('')
            : grid(g.items);
        contentContainer.innerHTML = `
            <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:.6rem; flex-wrap:wrap;">
                <h2 style="margin:0;">${g.icon} ${g.label}</h2>
                <button class="btn-secondary" onclick="dashboard.switchView('home')">${this.t('grp_back_to_menu')}</button>
            </div>
            ${body}
        `;
        this._decorateHomeBadges();
    }

    // Attach a red counter to the first existing card of cardIds (an item card on a
    // topic screen, or the containing topic tile on the home screen).
    _attachBadge(cardIds, count) {
        if (!count) return;
        const card = cardIds.map(id => document.getElementById(id)).find(Boolean);
        if (!card || !card.isConnected || card.querySelector('.home-badge')) return;
        const b = document.createElement('div');
        b.className = 'home-badge';
        b.textContent = count;
        b.style.cssText = 'position:absolute; top:8px; inset-inline-end:8px; background:#dc2626; color:#fff; border-radius:999px; min-width:22px; height:22px; display:flex; align-items:center; justify-content:center; font-size:.8rem; font-weight:700; padding:0 6px;';
        card.style.position = 'relative';
        card.appendChild(b);
    }

    // Fire-and-forget counters on the menu tiles: open questionnaire alerts (🔔)
    // and message threads awaiting my response (📨).
    _decorateHomeBadges() {
        const u = auth.getUser();
        const H = { 'Authorization': `Bearer ${auth.getToken()}` };
        if (u.userType === 'main_admin' || auth.hasPermission('view_questionnaire_alerts')) {
            (async () => {
                try {
                    const d = await (await fetch('/api/questionnaire-alerts', { headers: H })).json();
                    this._attachBadge(['homeCard_questionnaire-alerts', 'homeCard_group_quest'], d.openCount || 0);
                } catch {}
            })();
        }
        if (!['candidate', 'recommender', 'parent', 'companion'].includes(u.userType)) {
            (async () => {
                try {
                    const d = await (await fetch('/api/admin-messages', { headers: H })).json();
                    this._attachBadge(['homeCard_admin-messages', 'homeCard_group_desk'], d.attentionCount || 0);
                } catch {}
            })();
        }
    }

    _pfDisplayValue(f, value) {
        if (value === '' || value == null) return '—';
        if (f.type === 'select') {
            const opt = (f.options || []).find(o => ((o && typeof o === 'object') ? o.value : o) === value);
            if (opt && typeof opt === 'object') return opt.labelKey ? this.t(opt.labelKey) : (opt.label || opt.value);
        }
        return value;
    }
    renderProfileFieldsReadonly(profile) {
        return this._groupedFields().map(({ group, fields }) => `
            <h3 style="margin:1.2rem 0 .5rem; color:#764ba2; border-bottom:1px solid #eee; padding-bottom:.2rem;">${this._esc(this._pfGroupLabel(group))}</h3>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:.5rem;">
                ${fields.map(f => `<div style="background:#f9fafb; padding:.45rem .7rem; border-radius:6px;"><div style="font-size:.78rem; color:#888;">${this._esc(this._pfLabel(f))}</div><div${f.type === 'tel' ? ' style="direction:ltr; text-align:right;"' : ''}>${this._esc(this._pfDisplayValue(f, (profile || {})[f.key] || ''))}</div></div>`).join('')}
            </div>`).join('');
    }

    showProfileView() {
        const cc = document.getElementById('contentContainer');
        const user = auth.getUser();

        // Default: a read-only display of the profile, with an "update data" button.
        if (!this._profileEditMode) {
            cc.innerHTML = `
                <div class="card">
                    <h2>${this.t('profile_title')}</h2>
                    <div style="background:#f9fafb; padding:.45rem .7rem; border-radius:6px; margin-bottom:.3rem;">
                        <div style="font-size:.78rem; color:#888;">${this.t('email')}</div>
                        <div style="direction:ltr; text-align:right;">${this._esc(user.email) || '—'}</div>
                    </div>
                    ${this.renderProfileFieldsReadonly(user.profile || {})}
                    <button class="btn-primary" style="margin-top:1.2rem;" onclick="dashboard._profileEditMode=true; dashboard.showProfileView();">${this.t('pf_update_btn')}</button>
                    <div id="profileMessage" style="margin-top:.5rem;"></div>
                </div>`;
            return;
        }

        // Edit mode: the same fields as editable inputs.
        cc.innerHTML = `
            <div class="card">
                <h2>${this.t('profile_title')}</h2>
                <form id="profileForm">
                    <div class="form-group">
                        <label>${this.t('email')}</label>
                        <input type="email" id="editEmail" value="${this._esc(user.email).replace(/"/g, '&quot;')}" required>
                    </div>
                    ${this.renderProfileFieldsGrouped('ep_', user.profile || {})}
                    <button type="submit" class="btn-primary" style="margin-top:1rem;">${this.t('save_changes')}</button>
                    <button type="button" class="btn-secondary" onclick="dashboard._profileEditMode=false; dashboard.showProfileView();">${this.t('btn_cancel')}</button>
                </form>
                <div id="profileMessage"></div>
            </div>
        `;

        document.getElementById('profileForm').addEventListener('submit', async (e) => {
            e.preventDefault();

            const val = (id) => (document.getElementById(id)?.value || '').trim();
            const profile = {};
            (this.profileFields || []).forEach(f => { profile[f.key] = val('ep_' + f.key); });
            profile.phone = profile.cellPhone || profile.homePhone;   // keep a primary phone in sync
            const email = val('editEmail');

            try {
                const response = await fetch(`/api/users/${user.userId}/profile`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                    body: JSON.stringify({ email, profile })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || this.t('profile_update_error'));

                // Update local user data, return to the read-only view
                auth.user.profile = data.profile;
                auth.user.email = email;
                localStorage.setItem('user', JSON.stringify(auth.user));
                this._profileEditMode = false;
                this.showProfileView();
                this.showMessage(this.t('profile_updated'), 'success', 'profileMessage');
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
                <h2>${this.t('nav_users')}</h2>
                <div style="margin-bottom: 1.5rem;">
                    <button class="btn-primary" onclick="dashboard.showCreateUserForm()" style="margin-left: 0.5rem;">${this.t('cu_title')}</button>
                    <button class="btn-primary" onclick="dashboard.showUserManagement()">${this.t('um_manage_btn')}</button>
                </div>

                <div id="usersContainer" style="margin-top: 1.5rem;">
                    <p>${this.t('users_loading')}</p>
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
                throw new Error(this.t('err_load'));
            }

            const users = await response.json();
            const container = document.getElementById('usersContainer');

            if (!users.length) {
                container.innerHTML = `<p>${this.t('users_none')}</p>`;
                return;
            }

            const table = `
                <table class="users-table">
                    <thead>
                        <tr>
                            <th>${this.t('username')}</th>
                            <th>${this.t('email')}</th>
                            <th>${this.t('role')}</th>
                            <th>${this.t('status_word')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${users.map(u => `
                            <tr ondblclick="dashboard.showUserDetails('${u.userId}')" style="cursor: pointer;">
                                <td>${u.username}</td>
                                <td>${u.email}</td>
                                <td>${this.getUserTypeLabel(u.userType)}</td>
                                <td>${u.status === 'active' ? this.t('status_active') : this.t('status_inactive')}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `;

            container.innerHTML = table;
        } catch (error) {
            console.error('Load users failed:', error);
            document.getElementById('usersContainer').innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    showUserManagement() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('um_by_role_title')}</h2>
                <div style="margin-bottom: 1.5rem;">
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('main_admin')" style="margin-left: 0.5rem;">${this.t('um_f_main_admin')}</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('admin')">${this.t('um_f_admin')}</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('matchmaker')">${this.t('um_f_matchmaker')}</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('candidate')">${this.t('um_f_candidate')}</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('medical_matchmaker')" style="margin-left: 0.5rem;">${this.t('um_f_medical_matchmaker')}</button>
                    <button class="btn-primary" onclick="dashboard.filterUsersByRole('medical_expert')" style="margin-left: 0.5rem;">${this.t('um_f_medical_expert')}</button>
                </div>
                <div id="roleFilterResults"></div>
            </div>
        `;
    }

    async filterUsersByRole(role) {
        const resultsContainer = document.getElementById('roleFilterResults');
        resultsContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;

        try {
            const response = await fetch('/api/users', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error(this.t('err_generic'));

            const allUsers = await response.json();
            const filtered = allUsers.filter(u => u.userType === role);

            if (!filtered.length) {
                resultsContainer.innerHTML = `<p>${this.t('um_no_users_role_pre')}${this.getUserTypeLabel(role)}</p>`;
                return;
            }

            let html = `
                <h3>${this.getUserTypeLabel(role)} (${filtered.length})</h3>
                <table class="users-table" style="width: 100%; margin-top: 1rem;">
                    <thead>
                        <tr>
                            <th>${this.t('username')}</th>
                            <th>${this.t('email')}</th>
                            <th>${this.t('status_word')}</th>
                            <th>${this.t('actions_word')}</th>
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
                        <td><button class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.9rem;" onclick="dashboard.showUserDetails('${u.userId}')">${this.t('btn_edit')}</button></td>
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
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;

        try {
            const response = await fetch(`/api/users/${userId}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error(this.t('user_not_found'));

            const user = await response.json();

            // Community assignment (visible to whoever may manage communities)
            const canComm = auth.getUser().userType === 'main_admin' || auth.hasPermission('manage_community');
            let commSection = '';
            if (canComm) {
                let comms = [], commsOk = true;
                try {
                    const r = await fetch('/api/communities', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
                    if (!r.ok) throw new Error();
                    comms = (await r.json()).communities || [];
                } catch { commsOk = false; }
                if (!commsOk) {
                    // don't render an actionable select over unknown state — a save here
                    // would silently detach the user from their community
                    commSection = `
                        <div style="background:#fef2f2; border:1px solid #fecaca; padding:.8rem; border-radius:8px; margin-bottom:1.5rem;">
                            <strong>🏘️ ${this.t('ud_community')}:</strong> <span style="color:#b91c1c;">${this.t('err_load')}</span>
                        </div>`;
                } else {
                    const opts = comms.map(c => `<option value="${c.id}" ${user.communityId === c.id ? 'selected' : ''}>${this._esc(c.name)}</option>`).join('');
                    commSection = `
                        <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:.8rem; border-radius:8px; margin-bottom:1.5rem; display:flex; align-items:center; gap:.6rem; flex-wrap:wrap;">
                            <strong>🏘️ ${this.t('ud_community')}:</strong>
                            <select id="udCommunity" style="min-width:180px;"><option value="">${this.t('ud_community_none')}</option>${opts}</select>
                            <button class="btn-secondary" style="font-size:.85rem;" onclick="dashboard.assignUserCommunity('${userId}')">💾 ${this.t('ud_community_save')}</button>
                        </div>`;
                }
            }

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('ud_title')}</h2>
                    <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                        <p><strong>${this.t('username')}:</strong> ${user.username}</p>
                        <p><strong>${this.t('email')}:</strong> ${user.email}</p>
                        <p><strong>${this.t('role')}:</strong> ${this.getUserTypeLabel(user.userType)}</p>
                        <p><strong>${this.t('status_word')}:</strong> ${user.status === 'active' ? this.t('status_active') : this.t('status_inactive')}</p>
                        <p><strong>${this.t('pf_firstName')}:</strong> ${user.profile?.firstName || '-'}</p>
                        <p><strong>${this.t('pf_lastName')}:</strong> ${user.profile?.lastName || '-'}</p>
                        <p><strong>${this.t('phone')}:</strong> ${user.profile?.phone || '-'}</p>
                    </div>
                    ${commSection}
                    <button class="btn-primary" onclick="dashboard.showEditUserForm('${userId}')" style="margin-left: 0.5rem;">${this.t('ud_edit_details')}</button>
                    ${auth.hasPermission('edit_user_info') ? `<button class="btn-primary" onclick="dashboard.showPermissionsForm('${userId}')" style="margin-left: 0.5rem; background: #764ba2;">${this.t('nav_permissions')}</button>` : ''}
                    ${(auth.hasPermission('create_user') && user.userId !== auth.getUser().userId) ? `
                        <button class="btn-secondary" onclick="dashboard.toggleUserStatus('${userId}','${user.status}')" style="margin-left: 0.5rem; background:#f59e0b; color:#fff;">${user.status === 'inactive' ? this.t('ud_activate') : this.t('ud_deactivate')}</button>
                        <button class="btn-secondary" onclick="dashboard.deleteUserAccount('${userId}','${(user.username || '').replace(/'/g, '')}')" style="margin-left: 0.5rem; background:#dc2626; color:#fff;">${this.t('ud_delete')}</button>
                    ` : ''}
                    <button class="btn-secondary" onclick="dashboard.showUsersView()">${this.t('btn_back')}</button>
                </div>
            `;
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async assignUserCommunity(userId) {
        const cid = document.getElementById('udCommunity')?.value || null;
        try {
            const r = await fetch(`/api/users/${userId}/community`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ communityId: cid }) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showUserDetails(userId);
        } catch (e) { alert('❌ ' + e.message); }
    }

    async toggleUserStatus(userId, currentStatus) {
        const next = currentStatus === 'inactive' ? 'active' : 'inactive';
        if (next === 'inactive' && !confirm(this.t('ud_deactivate_confirm'))) return;
        try {
            const r = await fetch(`/api/users/${userId}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ status: next }) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showUserDetails(userId);
        } catch (e) { alert('❌ ' + e.message); }
    }

    async deleteUserAccount(userId, username) {
        if (!confirm(this.t('ud_delete_confirm_pre') + (username || '') + this.t('ud_delete_confirm_suf'))) return;
        try {
            const r = await fetch(`/api/users/${userId}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showUsersView();
        } catch (e) { alert('❌ ' + e.message); }
    }

    async showEditUserForm(userId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;

        try {
            const response = await fetch(`/api/users/${userId}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error(this.t('user_not_found'));

            const user = await response.json();

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('eu_title')}</h2>
                    <form id="editUserForm">
                        <div class="form-group">
                            <label>${this.t('pf_firstName')}</label>
                            <input type="text" id="editFirstName" value="${user.profile?.firstName || ''}" required>
                        </div>
                        <div class="form-group">
                            <label>${this.t('pf_lastName')}</label>
                            <input type="text" id="editLastName" value="${user.profile?.lastName || ''}" required>
                        </div>
                        <div class="form-group">
                            <label>${this.t('phone')}</label>
                            <input type="text" id="editPhone" value="${user.profile?.phone || ''}" placeholder="050-1234567" required>
                        </div>
                        <div class="form-group">
                            <label>${this.t('email')}</label>
                            <input type="email" id="editEmail" value="${user.email || ''}" required>
                        </div>
                        <button type="submit" class="btn-primary">${this.t('save_changes')}</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showUserDetails('${userId}')">${this.t('btn_cancel')}</button>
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

                    if (!updateResponse.ok) throw new Error(this.t('err_update'));

                    this.showMessage(this.t('eu_saved'), 'success', 'editUserMessage');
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
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;

        try {
            const [catRes, response] = await Promise.all([
                fetch('/api/permissions', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } }),
                fetch(`/api/users/${userId}`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })
            ]);
            if (!catRes.ok) throw new Error(this.t('err_load'));
            if (!response.ok) throw new Error(this.t('user_not_found'));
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
                    <h2>${this.t('nav_permissions')} — ${user.username}</h2>
                    <p style="color: #555; margin-bottom: 1rem;">${this.t('role')}: <strong>${this.getUserTypeLabel(user.userType)}</strong></p>
                    <div style="display: flex; gap: 0.5rem; margin-bottom: 1rem;">
                        <button type="button" class="btn-secondary" onclick="dashboard.toggleAllPermissions(true)" style="font-size:0.85rem; padding:0.4rem 0.8rem;">${this.t('perm_select_all')}</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.toggleAllPermissions(false)" style="font-size:0.85rem; padding:0.4rem 0.8rem;">${this.t('perm_clear_all')}</button>
                    </div>
                    <form id="permissionsForm">
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0 2rem; background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                            ${checkboxes}
                        </div>
                        <button type="submit" class="btn-primary">${this.t('perm_save')}</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showUserDetails('${userId}')">${this.t('btn_cancel')}</button>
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
                        throw new Error(err.error || this.t('err_save'));
                    }
                    this.showMessage(`${this.t('perm_updated_pre')}${checked.length}${this.t('perm_updated_post')}`, 'success', 'permissionsMessage');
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
            if (!res.ok) throw new Error(this.t('err_load'));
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
                                ? `<span title="${this.t('perm_protected_title')}" style="font-size:0.8rem; color:#999;">${this.t('perm_protected')}</span>`
                                : `<button class="btn-secondary" style="font-size:0.8rem; padding:0.25rem 0.6rem;" onclick="dashboard.editPermission('${p.key}')">✏️ ${this.t('btn_edit')}</button>
                                   <button class="btn-secondary" style="font-size:0.8rem; padding:0.25rem 0.6rem; background:#dc2626; color:#fff;" onclick="dashboard.deletePermission('${p.key}')">🗑️ ${this.t('btn_delete')}</button>`}
                        </div>
                    `).join('')}
                </div>
            `).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${T('nav_permissions')}</h2>
                    <p style="color:#555;">${T('perm_intro_pre')}${permissions.length}${T('perm_intro_post')}</p>
                    <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:6px; margin:1rem 0;">
                        <h3 style="margin-top:0;">${T('perm_add_title')}</h3>
                        <div style="display:grid; grid-template-columns: 1fr 1fr 1fr auto; gap:0.5rem; align-items:end;">
                            <div><label style="font-size:0.85rem;">${T('perm_key_label')}</label><input id="newPermKey" placeholder="${T('perm_key_ph')}" style="width:100%;"></div>
                            <div><label style="font-size:0.85rem;">${T('perm_label_label')}</label><input id="newPermLabel" placeholder="${T('perm_label_ph')}" style="width:100%;"></div>
                            <div><label style="font-size:0.85rem;">${T('perm_category')}</label><select id="newPermCategory" style="width:100%;">${catOptions}</select></div>
                            <button class="btn-primary" onclick="dashboard.addPermission()">${T('btn_add')}</button>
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
        if (!key || !label) { this.showMessage(this.t('perm_fields_required'), 'error', 'permManagerMessage'); return; }
        try {
            const res = await fetch('/api/permissions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ key, label, category })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_add'));
            this.showMessage('✅ ' + this.t('perm_added'), 'success', 'permManagerMessage');
            setTimeout(() => this.showPermissionsManager(), 800);
        } catch (e) {
            this.showMessage(e.message, 'error', 'permManagerMessage');
        }
    }

    async editPermission(key) {
        const perm = (this._permCache || []).find(p => p.key === key);
        const label = prompt(this.t('perm_edit_prompt'), perm ? perm.label : '');
        if (label === null || !label.trim()) return;
        try {
            const res = await fetch(`/api/permissions/${key}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ label: label.trim() })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_update'));
            this.showPermissionsManager();
        } catch (e) {
            alert('❌ ' + e.message);
        }
    }

    async deletePermission(key) {
        if (!confirm(this.t('perm_delete_pre') + `"${key}"` + this.t('perm_delete_post'))) return;
        try {
            const res = await fetch(`/api/permissions/${key}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_delete'));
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
            if (!res.ok) throw new Error(this.t('err_load'));
            const { groups } = await res.json();
            this._vgCache = groups;
            const USER_TYPES = ['admin', 'matchmaker', 'medical_matchmaker', 'medical_expert', 'recommender', 'candidate'];

            const summary = (g) => g.everyone
                ? T('vg_everyone')
                : ((g.audienceTypes && g.audienceTypes.length)
                    ? g.audienceTypes.map(t => this.getUserTypeLabel(t)).join(', ')
                    : T('vg_private'));

            const list = groups.map(g => `
                <div style="display:flex; align-items:center; gap:.6rem; padding:.7rem; background:#f9fafb; border:1px solid #eee; border-radius:8px; margin-bottom:.5rem;">
                    <div style="flex:1;">
                        <strong>${g.name}</strong> ${g.system ? `<small style="color:#999;">${T('vg_default')}</small>` : ''}
                        ${g.description ? `<div style="color:#777; font-size:.85rem;">${g.description}</div>` : ''}
                        <div style="color:#555; font-size:.85rem; margin-top:.2rem;">${T('vg_viewers_label')}${summary(g)}</div>
                    </div>
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.editVisibilityGroup('${g.id}')">✏️ ${T('btn_edit')}</button>
                    ${g.system ? '' : `<button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.deleteVisibilityGroup('${g.id}')">🗑️ ${T('btn_delete')}</button>`}
                </div>
            `).join('');

            const typeChecks = USER_TYPES.map(t => `
                <label style="display:inline-flex; align-items:center; gap:.3rem; margin:.2rem .8rem .2rem 0;">
                    <input type="checkbox" class="vgType" value="${t}"> ${this.getUserTypeLabel(t)}
                </label>`).join('');

            cc.innerHTML = `
                <div class="card">
                    <h2>${T('nav_visibility_groups')}</h2>
                    <p style="color:#555;">${T('vg_intro')}</p>

                    <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin:1rem 0;">
                        <h3 id="vgFormTitle" style="margin-top:0;">${T('vg_new')}</h3>
                        <input type="hidden" id="vgEditingId" value="">
                        <div class="form-group"><label>${T('vg_name')}</label><input id="vgName" placeholder="${T('vg_name_ph')}" style="width:100%;"></div>
                        <div class="form-group"><label>${T('vg_desc_label')}</label><input id="vgDesc" placeholder="${T('vg_desc_ph')}" style="width:100%;"></div>
                        <label style="display:flex; align-items:center; gap:.4rem; margin:.4rem 0;">
                            <input type="checkbox" id="vgEveryone" onchange="dashboard.toggleVgEveryone()"> ${T('rec_visible_all')}
                        </label>
                        <div id="vgTypesWrap"><label style="font-weight:600;">${T('vg_or_types')}</label><div style="margin-top:.3rem;">${typeChecks}</div></div>
                        <div style="margin-top:.7rem;">
                            <button class="btn-primary" onclick="dashboard.saveVisibilityGroup()">${T('save_icon')}</button>
                            <button class="btn-secondary" onclick="dashboard.showVisibilityGroupsManager()">${T('comm_clear')}</button>
                        </div>
                        <div id="vgMessage" style="margin-top:.5rem;"></div>
                    </div>

                    <h3>${T('vg_existing')} (${groups.length})</h3>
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
        document.getElementById('vgFormTitle').textContent = this.t('vg_edit_prefix') + g.name;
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
        if (!name) { this.showMessage(this.t('vg_name_required'), 'error', 'vgMessage'); return; }
        try {
            const url = id ? `/api/visibility-groups/${id}` : '/api/visibility-groups';
            const res = await fetch(url, {
                method: id ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ name, description, everyone, audienceTypes })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_save'));
            this.showVisibilityGroupsManager();
        } catch (e) {
            this.showMessage(e.message, 'error', 'vgMessage');
        }
    }

    async deleteVisibilityGroup(id) {
        const g = (this._vgCache || []).find(x => x.id === id);
        if (!confirm(this.t('vg_delete_pre') + `"${g ? g.name : id}"` + this.t('vg_delete_post'))) return;
        try {
            const res = await fetch(`/api/visibility-groups/${id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_delete'));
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
                ${canAdd ? `<button class="btn-primary" onclick="dashboard.showAddRecommendationForm()">${T('rec_add')}</button>` : ''}
                <div style="display:grid; grid-template-columns:1fr 1fr 1fr auto; gap:.5rem; align-items:end; margin:1rem 0; background:#f9fafb; padding:.8rem; border-radius:8px;">
                    <div><label style="font-size:.85rem;">${T('rec_recommended_name')}</label><input id="recQRecommended" style="width:100%;"></div>
                    <div><label style="font-size:.85rem;">${T('rec_recommender_name')}</label><input id="recQRecommender" style="width:100%;"></div>
                    <div><label style="font-size:.85rem;">${T('rec_topic_short')}</label><input id="recQTopic" style="width:100%;"></div>
                    <button class="btn-secondary" onclick="dashboard.loadRecommendations()">${T('btn_search')}</button>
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
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this._recCache = data.recommendations || [];
            cont.innerHTML = this._recCache.length
                ? this._recCache.map(r => this.recCardHtml(r)).join('')
                : `<p style="color:#888;">${this.t('rec_none')}</p>`;
        } catch (e) { cont.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    recStatusBadge(s) {
        const m = { draft: [this.t('rec_status_draft'), '#6b7280'], pending: [this.t('rec_status_pending'), '#d97706'], published: [this.t('rec_status_published'), '#059669'], archived: [this.t('rec_status_archived'), '#6b7280'] };
        const [t, c] = m[s] || [s, '#6b7280'];
        return `<span style="color:${c}; font-weight:600; font-size:.85rem;">${t}</span>`;
    }

    recCardHtml(r) {
        const esc = (s) => (s || '').toString().replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
        const id = r.recommendationId;
        const A = [];
        if (r.status === 'pending' && (auth.hasPermission('approve_recommendation') || auth.hasPermission('publish_recommendation')))
            A.push(`<button class="btn-secondary" style="font-size:.8rem; background:#059669; color:#fff;" onclick="dashboard.recPublish('${id}')">${this.t('rec_approve_publish')}</button>`);
        if (r.status === 'published')
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recDelete('${id}','publication')">${this.t('rec_unpublish')}</button>`);
        if (r.status !== 'archived' && auth.hasPermission('archive_recommendation'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recDelete('${id}','archive')">${this.t('rec_to_archive')}</button>`);
        if (auth.hasPermission('set_recommendation_viewers'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recViewers('${id}')">${this.t('rec_viewers')}</button>`);
        if (auth.hasPermission('rate_recommendation_reliability'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.recRate('${id}')">${this.t('rec_rate')}</button>`);
        if (auth.hasPermission('delete_recommendation'))
            A.push(`<button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.recDelete('${id}','full')">${this.t('rec_delete')}</button>`);
        const rel = (r.reliabilityRating != null) ? `<span style="font-size:.85rem; color:#b45309;">⭐ ${this.t('rec_reliability_word')} ${r.reliabilityRating}/10</span>` : '';
        const content = esc(r.content || '');
        return `
            <div style="border:1px solid #e5e7eb; border-radius:8px; padding:1rem; margin-bottom:.7rem; background:#fff;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:.5rem;">
                    <strong>${esc(r.topic) || this.t('rec_no_topic')}</strong>
                    <div style="display:flex; gap:.7rem; align-items:center;">${rel}${this.recStatusBadge(r.status)}</div>
                </div>
                <div style="color:#555; font-size:.9rem; margin:.3rem 0;">
                    ${this.t('rec_recommended_label')}: <strong>${esc(r.recommendedName) || '—'}</strong> · ${this.t('rec_recommender_label')}: <strong>${esc(r.recommenderName) || '—'}</strong>
                    ${r.relationship ? ` · ${this.t('rec_relationship_label')}: ${esc(r.relationship)}` : ''}
                </div>
                <div style="color:#333; white-space:pre-wrap; margin:.4rem 0;">${content.slice(0, 350)}${content.length > 350 ? '…' : ''}</div>
                ${r.notes ? `<div style="color:#888; font-size:.85rem;">${this.t('rec_notes_label')}: ${esc(r.notes)}</div>` : ''}
                <div style="display:flex; flex-wrap:wrap; gap:.4rem; margin-top:.6rem;">${A.join('')}</div>
            </div>
        `;
    }

    async recPublish(id) { if (confirm(this.t('rec_confirm_publish'))) this._recAction(`/api/recommendations/${id}/publish`, 'POST'); }
    async recDelete(id, mode) {
        const msg = { publication: this.t('rec_confirm_unpublish'), archive: this.t('rec_confirm_archive'), full: this.t('rec_confirm_delete') }[mode];
        if (confirm(msg)) this._recAction(`/api/recommendations/${id}?mode=${mode}`, 'DELETE');
    }
    async recRate(id) {
        const v = prompt(this.t('rec_rate_prompt'));
        if (v !== null && v.trim() !== '') this._recAction(`/api/recommendations/${id}/reliability`, 'PUT', { rating: v.trim() });
    }
    async _recAction(url, method, body) {
        try {
            const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: body ? JSON.stringify(body) : undefined });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.loadRecommendations();
        } catch (e) { alert('❌ ' + e.message); }
    }

    showAddRecommendationForm() {
        const u = auth.getUser(); const prof = u.profile || {};
        const recName = [prof.titleBefore, prof.firstName, prof.lastName, prof.titleAfter].filter(Boolean).join(' ') || u.username;
        const esc = (s) => (s || '').toString().replace(/"/g, '&quot;');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:720px;">
                <h2>${this.t('rec_add')}</h2>
                <div class="form-group"><label>${this.t('rec_recommended_name')}</label><input id="recRecommended" placeholder="${this.t('rec_recommended_ph')}"></div>
                <div class="form-group"><label>${this.t('rec_recommender_name')}</label><input id="recRecommender" value="${esc(recName)}"></div>
                <div class="form-group"><label>${this.t('rec_relationship_full')}</label><input id="recRelationship" placeholder="${this.t('rec_relationship_ph')}"></div>
                <div class="form-group"><label>${this.t('rec_topic_full')}</label><input id="recTopic"></div>
                <div class="form-group"><label>${this.t('rec_content')} <span style="color:#dc2626;">*</span></label><textarea id="recContent" rows="5" style="width:100%;"></textarea></div>
                <div class="form-group"><label>${this.t('notes')}</label><input id="recNotes"></div>
                <h3 style="color:#764ba2; border-bottom:1px solid #eee;">${this.t('rec_who_can_view')}</h3>
                <p style="font-size:.85rem; color:#888;">${this.t('rec_auto_included')}</p>
                <label style="display:flex; align-items:center; gap:.4rem; margin:.3rem 0;"><input type="checkbox" id="recEveryone" onchange="dashboard.recToggleEveryone()"> ${this.t('rec_visible_all')}</label>
                <div id="recTypesWrap" style="display:flex; flex-wrap:wrap; gap:.6rem; margin:.3rem 0;">
                    ${this.REC_USER_TYPES().map(t => `<label style="display:inline-flex; align-items:center; gap:.3rem;"><input type="checkbox" class="recVisType" value="${t}"> ${this.getUserTypeLabel(t)}</label>`).join('')}
                </div>
                <h3 style="color:#764ba2; border-bottom:1px solid #eee;">${this.t('rec_publish_timing')}</h3>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:.5rem;">
                    <div class="form-group"><label>${this.t('rec_publish_time')}</label><select id="recTiming"><option value="immediate">${this.t('rec_timing_immediate')}</option><option value="future">${this.t('rec_timing_future')}</option><option value="limited">${this.t('rec_timing_limited')}</option></select></div>
                    <div class="form-group"><label>${this.t('rec_duration')}</label><select id="recDuration"><option value="forever">${this.t('rec_duration_forever')}</option><option value="period">${this.t('rec_duration_period')}</option></select></div>
                    <div class="form-group"><label>${this.t('rec_start_date')}</label><input type="date" id="recStart"></div>
                    <div class="form-group"><label>${this.t('rec_end_date')}</label><input type="date" id="recEnd"></div>
                </div>
                <div style="margin-top:1rem;">
                    <button class="btn-primary" onclick="dashboard.submitRecommendation()">${this.t('rec_save_submit')}</button>
                    <button class="btn-secondary" onclick="dashboard.showRecommendationsView()">${this.t('btn_cancel')}</button>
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
        if (!content) { this.showMessage(this.t('rec_content_required'), 'error', 'recAddMessage'); return; }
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
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMessage('✅ ' + (data.message || this.t('saved')), 'success', 'recAddMessage');
            setTimeout(() => this.showRecommendationsView(), 1200);
        } catch (e) { this.showMessage(e.message, 'error', 'recAddMessage'); }
    }

    recViewers(id) {
        const r = (this._recCache || []).find(x => x.recommendationId === id);
        if (!r) return;
        const vis = r.visibility || {};
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:600px;">
                <h2>${this.t('rec_viewers_title_prefix')}${(r.topic || this.t('rec_word'))}</h2>
                <p style="font-size:.85rem; color:#888;">${this.t('rec_viewers_always')}</p>
                <label style="display:flex; align-items:center; gap:.4rem; margin:.4rem 0;"><input type="checkbox" id="rvEveryone" ${vis.everyone ? 'checked' : ''} onchange="dashboard.rvToggle()"> ${this.t('rec_visible_all')}</label>
                <div id="rvTypes" style="display:flex; flex-wrap:wrap; gap:.6rem; margin:.4rem 0;">
                    ${this.REC_USER_TYPES().map(t => `<label style="display:inline-flex; align-items:center; gap:.3rem;"><input type="checkbox" class="rvType" value="${t}" ${(vis.audienceTypes || []).includes(t) ? 'checked' : ''}> ${this.getUserTypeLabel(t)}</label>`).join('')}
                </div>
                <div style="margin-top:1rem;">
                    <button class="btn-primary" onclick="dashboard.saveRecViewers('${id}')">${this.t('save_icon')}</button>
                    <button class="btn-secondary" onclick="dashboard.showRecommendationsView()">${this.t('btn_back2')}</button>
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
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showRecommendationsView();
        } catch (e) { this.showMessage(e.message, 'error', 'rvMessage'); }
    }

    // ===== Matchmaker & candidate desks (parts 6-7) =====
    _esc(s) { return (s || '').toString().replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
    _locale() { const l = (typeof i18n !== 'undefined') ? i18n.lang : 'he'; return l === 'he' ? 'he-IL' : l === 'yi' ? 'yi' : 'en-US'; }

    // ===== Dynamic profile-field schema (part 2) =====
    async loadProfileFields() {
        try {
            const r = await fetch('/api/profile-fields', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (r.ok) this.profileFields = (await r.json()).fields || [];
        } catch (e) { /* fall back to whatever is cached */ }
    }
    _pfLabel(f) { return f.labelKey ? this.t(f.labelKey) : (f.label || f.key); }
    _pfGroupLabel(g) {
        const map = { personal: 'cu_personal_details', contact: 'cu_contact_details', address: 'pf_address' };
        return map[g] ? this.t(map[g]) : g;   // custom groups use their literal name
    }
    _groupedFields() {
        const fields = this.profileFields || [];
        const order = [], groups = {};
        fields.forEach(f => { if (!groups[f.group]) { groups[f.group] = []; order.push(f.group); } groups[f.group].push(f); });
        return order.map(g => ({ group: g, fields: groups[g] }));
    }
    // Render one field definition into a form-group. idPrefix scopes the input id.
    renderProfileField(f, idPrefix, value) {
        const id = idPrefix + f.key;
        const esc = (s) => this._esc(s).replace(/"/g, '&quot;');
        const lab = this._esc(this._pfLabel(f)) + (f.required ? ' <span style="color:#dc2626;">*</span>' : '');
        if (f.type === 'select') {
            const opts = (f.options || []).map(o => {
                const ov = (o && typeof o === 'object') ? o.value : o;
                const ol = (o && typeof o === 'object') ? (o.labelKey ? this.t(o.labelKey) : (o.label || o.value)) : o;
                return `<option value="${esc(ov)}" ${value === ov ? 'selected' : ''}>${this._esc(ol)}</option>`;
            }).join('');
            return `<div class="form-group"><label>${lab}</label><select id="${id}"><option value="">—</option>${opts}</select></div>`;
        }
        const inputType = (f.type === 'date' || f.type === 'number') ? f.type : 'text';
        const dir = f.type === 'tel' ? ' style="direction:ltr;"' : '';
        return `<div class="form-group"><label>${lab}</label><input type="${inputType}" id="${id}" value="${esc(value)}"${dir}></div>`;
    }
    // Render all fields grouped into sections (for wizard details + profile tab).
    renderProfileFieldsGrouped(idPrefix, profile) {
        return this._groupedFields().map(({ group, fields }) => `
            <h3 style="margin:1.2rem 0 .5rem; color:#764ba2; border-bottom:1px solid #eee; padding-bottom:.2rem;">${this._esc(this._pfGroupLabel(group))}</h3>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:.6rem;">
                ${fields.map(f => this.renderProfileField(f, idPrefix, (profile || {})[f.key] || '')).join('')}
            </div>`).join('');
    }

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
        const nextOpts = (sel) => `<option value="">${this.t('fe_end')}</option>` + qs.map(q => `<option value="${q.questionId}" ${sel === q.questionId ? 'selected' : ''}>${short(q.text)}</option>`).join('');
        const startOpts = qs.map(q => `<option value="${q.questionId}" ${flow.startQuestionId === q.questionId ? 'selected' : ''}>${short(q.text)}</option>`).join('');
        const cards = qs.map(q => {
            const n = flow.nodes[q.questionId];
            const opts = (q.options && q.options.length) ? q.options : ((q.type === 'yesno' || q.type === 'yes_no' || q.type === 'boolean') ? ['כן', 'לא'] : []);
            this._flowOpts[q.questionId] = opts;
            const branchRows = opts.map((o, oi) => {
                const b = (n.branches || []).find(x => x.answer === o);
                return `<div style="display:flex; gap:.5rem; align-items:center; margin:.2rem 0;"><span style="min-width:120px; font-size:.85rem;">${this.t('fe_if_pre')}${this._esc(o)}${this.t('fe_if_post')}</span><select onchange="dashboard.setBranch('${q.questionId}',${oi},this.value)" style="flex:1;">${nextOpts(b ? b.next : '')}</select></div>`;
            }).join('');
            return `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.8rem; margin-bottom:.6rem;">
                    <strong>${short(q.text)}</strong> <small style="color:#888;">(${q.type || '—'})</small>
                    <div style="display:grid; grid-template-columns:auto 1fr; gap:.5rem 1rem; margin-top:.5rem; align-items:center;">
                        <label style="font-size:.85rem;">${this.t('fe_priority')}</label>
                        <input type="number" min="1" value="${n.priorityLevel || 1}" onchange="dashboard.setFlowField('${q.questionId}','priorityLevel',this.value)" style="width:80px;">
                        <label style="font-size:.85rem;">${this.t('fe_require_importance')}</label>
                        <input type="checkbox" ${n.requireImportance ? 'checked' : ''} onchange="dashboard.setFlowField('${q.questionId}','requireImportance',this.checked)" style="width:18px; height:18px;">
                        <label style="font-size:.85rem;">${this.t('fe_mirror')}</label>
                        <input type="checkbox" ${n.mirror ? 'checked' : ''} onchange="dashboard.setFlowField('${q.questionId}','mirror',this.checked)" style="width:18px; height:18px;">
                        <label style="font-size:.85rem;">${this.t('fe_default_next')}</label>
                        <select onchange="dashboard.setFlowField('${q.questionId}','defaultNext',this.value)">${nextOpts(n.defaultNext)}</select>
                    </div>
                    ${branchRows ? `<div style="margin-top:.5rem; background:#f9fafb; padding:.5rem; border-radius:6px;"><div style="font-size:.85rem; font-weight:600; margin-bottom:.2rem;">${this.t('fe_branch_title')}</div>${branchRows}</div>` : ''}
                </div>`;
        }).join('');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${this.t('nav_questionnaire_flow')}</h2>
                <p style="color:#555;">${this.t('fe_intro')}</p>
                <div class="form-group"><label>${this.t('fe_first_q')}</label><select id="flowStart">${startOpts}</select></div>
                <div>${cards || `<p style="color:#888;">${this.t('fe_no_questions')}</p>`}</div>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveFlow()">${this.t('fe_save')}</button></div>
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
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMessage('✅ ' + this.t('fe_saved'), 'success', 'flowMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'flowMsg'); }
    }

    // ===== Matchmaker desk: three sections — candidates / offers / matches.
    // (the old contact form moved to the central "messages to management" screen) =====
    showMatchmakerDeskView(tab) { this._mdPaint(tab || 'cands'); }

    _mdPaint(tab) {
        const T = (k) => this.t(k);
        const tabBtn = (id, label) => `<button onclick="dashboard._mdPaint('${id}')" style="padding:.5rem 1.1rem; border:none; border-bottom:3px solid ${tab === id ? '#764ba2' : 'transparent'}; background:none; cursor:pointer; font-weight:${tab === id ? '700' : '400'}; font-size:.95rem;">${label}</button>`;
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${T('nav_matchmaker_desk')}</h2>
                <div style="display:flex; gap:.3rem; border-bottom:1px solid #e5e7eb; margin-bottom:1rem; flex-wrap:wrap;">
                    ${tabBtn('cands', '👫 ' + T('md_tab_cands'))}${tabBtn('offers', '💌 ' + T('md_tab_offers'))}${tabBtn('matches', '💑 ' + T('md_tab_matches'))}
                </div>
                <div id="mdBody"><p>${T('loading_short')}</p></div>
            </div>`;
        if (tab === 'offers') this._mdRenderOffers();
        else if (tab === 'matches') this._mdRenderMatches();
        else this._mdRenderCands();
    }

    _mdRenderCands() {
        const el = document.getElementById('mdBody');
        if (!el) return;
        const T = (k) => this.t(k);
        const can = (p) => auth.hasPermission(p);
        const isMain = auth.getUser().userType === 'main_admin';
        const canManage = can('approve_candidate_assignment') || can('approve_unassign_candidate') || can('manage_assigned_candidates');
        const canFullMgr = isMain || can('add_candidate') || can('view_public_profile') || can('view_private_profile');
        el.innerHTML = `
            ${canFullMgr ? `
            <div style="background:#f5f3ff; border:1px solid #ddd6fe; padding:.8rem; border-radius:8px; margin-bottom:1rem; display:flex; justify-content:space-between; align-items:center; gap:.6rem; flex-wrap:wrap;">
                <div><strong>🗂️ ${T('md_manage_cands')}</strong> <small style="color:#777;">— ${T('md_manage_cands_desc')}</small></div>
                <button class="btn-secondary" onclick="dashboard.switchView('candidates')">${T('md_manage_cands')}</button>
            </div>` : ''}
            ${can('request_candidate_assignment') ? `
            <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin-bottom:1rem;">
                <h3 style="margin-top:0;">${T('asg_request_title')}</h3>
                <div style="display:flex; gap:.5rem; align-items:end;">
                    <div style="flex:1;"><label>${T('candidate_word')}</label><select id="asgCandidate" style="width:100%;"></select></div>
                    <button class="btn-primary" onclick="dashboard.requestAssignment()">${T('asg_send_request')}</button>
                </div>
                <div id="asgReqMsg" style="margin-top:.4rem;"></div>
            </div>` : ''}
            <h3>${T('md_cands_list')}</h3>
            <div id="myAssignments"><p>${T('loading_short')}</p></div>
            ${canManage ? `<h3 style="margin-top:1.5rem;">${T('asg_pending_title')}</h3><div id="pendingAssignments"><p>${T('loading_short')}</p></div>` : ''}`;
        this.loadMyAssignments();
        if (canManage) this.loadPendingAssignments();
        if (can('request_candidate_assignment')) this.loadAssignableCandidates();
    }

    async _mdRenderOffers(sub) {
        const el = document.getElementById('mdBody');
        if (!el) return;
        this._mdOffSub = sub || this._mdOffSub || 'open';
        sub = this._mdOffSub;
        const T = (k) => this.t(k);
        const esc = (s) => this._esc(s);
        el.innerHTML = `<p>${T('loading_short')}</p>`;
        const H = { 'Authorization': `Bearer ${auth.getToken()}` };
        let offers = [], pending = [];
        try {
            [offers, pending] = await Promise.all([
                fetch('/api/offers', { headers: H }).then(r => r.ok ? r.json() : { offers: [] }).then(d => d.offers || []),
                fetch('/api/offers/pending-approval', { headers: H }).then(r => r.ok ? r.json() : { offers: [] }).then(d => d.offers || []),
            ]);
        } catch {}
        const buckets = {
            open: offers.filter(o => ['active', 'in_process', 'interested_check'].includes(o.status)),
            pending,
            cancelled: offers.filter(o => ['rejected', 'not_suitable'].includes(o.status)),
            archived: offers.filter(o => o.status === 'archived'),
        };
        const subBtn = (id, label, n) => `<button onclick="dashboard._mdRenderOffers('${id}')" style="padding:.35rem .8rem; border:1px solid ${sub === id ? '#764ba2' : '#e5e7eb'}; border-radius:20px; background:${sub === id ? '#f5f3ff' : '#fff'}; cursor:pointer; font-weight:${sub === id ? '700' : '400'}; font-size:.85rem;">${label}${n ? ` (${n})` : ''}</button>`;
        const bar = `<div style="display:flex; gap:.4rem; flex-wrap:wrap; margin-bottom:1rem;">
            ${subBtn('open', T('md_off_open'), buckets.open.length)}
            ${subBtn('pending', '⏳ ' + T('md_off_pending'), buckets.pending.length)}
            ${subBtn('cancelled', T('md_off_cancelled'), buckets.cancelled.length)}
            ${subBtn('archived', T('md_off_archived'), buckets.archived.length)}
        </div>`;
        let rows;
        if (sub === 'pending') {
            rows = buckets.pending.map(o => this._offerApprovalCardHtml(o, 'md')).join('');
        } else {
            rows = buckets[sub].map(o => `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.7rem; margin-bottom:.5rem; display:flex; justify-content:space-between; align-items:center; gap:.5rem; flex-wrap:wrap;">
                    <strong>${esc(o.candidateAName)} ↔ ${esc(o.candidateBName)}</strong>
                    <span style="display:flex; align-items:center; gap:.6rem;">
                        <small style="color:#888;">${new Date(o.updatedAt || o.createdAt).toLocaleDateString(this._locale())}</small>
                        ${this._offerStatusBadge(o.status)}
                    </span>
                </div>`).join('');
        }
        el.innerHTML = `${bar}${rows || `<p style="color:#888;">${T('md_off_none')}</p>`}
            <div style="margin-top:1rem;"><button class="btn-secondary" onclick="dashboard.showOfferManager()">${T('md_off_full_mgr')}</button></div>`;
    }

    async _mdRenderMatches(sub) {
        const el = document.getElementById('mdBody');
        if (!el) return;
        this._mdMrSub = sub || this._mdMrSub || 'todo';
        sub = this._mdMrSub;
        const T = (k) => this.t(k);
        const esc = (s) => this._esc(s);
        const subBtn = (id, label) => `<button onclick="dashboard._mdRenderMatches('${id}')" style="padding:.35rem .8rem; border:1px solid ${sub === id ? '#764ba2' : '#e5e7eb'}; border-radius:20px; background:${sub === id ? '#f5f3ff' : '#fff'}; cursor:pointer; font-weight:${sub === id ? '700' : '400'}; font-size:.85rem;">${label}</button>`;
        const bar = `<div style="display:flex; gap:.4rem; flex-wrap:wrap; margin-bottom:1rem;">
            ${subBtn('new', '➕ ' + T('md_mr_new'))}${subBtn('todo', '🛠️ ' + T('md_mr_todo'))}${subBtn('archive', '🗄️ ' + T('md_mr_archive'))}${subBtn('cancelled', T('md_mr_cancelled'))}
        </div>`;
        if (sub === 'new') {
            const can = (p) => auth.hasPermission(p);
            const types = [
                { type: 'individual', perm: 'request_private_match',   icon: '👤', label: T('mreq_individual') },
                { type: 'group',      perm: 'request_group_match',     icon: '👥', label: T('mreq_group') },
                { type: 'community',  perm: 'request_community_match', icon: '🏘️', label: T('mreq_community') },
                { type: 'general',    perm: 'request_general_match',   icon: '🌍', label: T('mreq_general') },
            ].filter(t => can(t.perm));
            el.innerHTML = `${bar}
                <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:1rem;">
                    ${types.map(t => `<div onclick="dashboard.startMatchRequest('${t.type}')" style="cursor:pointer; background:#fff; border:1px solid #e5e7eb; border-radius:10px; padding:1.1rem; text-align:center;"><div style="font-size:2rem;">${t.icon}</div><div style="font-weight:700; margin-top:.3rem;">${t.label}</div></div>`).join('') || `<p style="color:#888;">${this.t('no_permission')}</p>`}
                </div>`;
            return;
        }
        el.innerHTML = `<p>${T('loading_short')}</p>`;
        const status = sub === 'todo' ? 'active' : (sub === 'archive' ? 'archived' : 'cancelled');
        let reqs = [];
        try {
            const r = await fetch(`/api/match-requests?status=${status}`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (r.ok) reqs = (await r.json()).requests || [];
        } catch {}
        this._mdMrCache = reqs;
        const typeL = { individual: T('mreq_individual'), group: T('mreq_group'), community: T('mreq_community'), general: T('mreq_general') };
        const rows = reqs.map(r => {
            const id = r.requestId;
            const actions = sub === 'todo' ? `
                <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard._mdMatchRerun('${id}')">📊 ${T('md_mr_rerun')}</button>
                <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard._mdMatchAssignToggle('${id}')">↪️ ${T('md_mr_assign')}</button>
                <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard._mdMatchStatus('${id}','archived')">🗄️ ${T('md_mr_archive')}</button>
                <button class="btn-secondary" style="font-size:.8rem; color:#b91c1c;" onclick="dashboard._mdMatchStatus('${id}','cancelled','md_mr_cancel_confirm')">❌ ${T('md_mr_cancel')}</button>` : `
                <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard._mdMatchStatus('${id}','active')">↩️ ${T('md_mr_restore')}</button>`;
            return `
            <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.7rem; margin-bottom:.5rem;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:.5rem; flex-wrap:wrap;">
                    <strong>${typeL[r.type] || esc(r.type)}${r.label ? ` — ${esc(r.label)}` : ''}</strong>
                    <small style="color:#888;">${T('md_mr_by')} ${esc(r.requestedByName || '')} · ${r.resultCount ?? 0} · ${new Date(r.updatedAt || r.createdAt).toLocaleDateString(this._locale())}</small>
                </div>
                ${r.assignedToName ? `<div style="color:#92400e; font-size:.82rem; margin-top:.2rem;">↪️ ${T('md_mr_assigned_to')} ${esc(r.assignedToName)}</div>` : ''}
                <div style="display:flex; gap:.4rem; flex-wrap:wrap; margin-top:.5rem;">${actions}</div>
                <div id="mdMrAsgBox_${id}" style="display:none; background:#fff7ed; border:1px solid #fed7aa; border-radius:8px; padding:.6rem; margin-top:.5rem;">
                    <div style="display:flex; gap:.4rem; flex-wrap:wrap;">
                        <input id="mdMrAsgQ_${id}" placeholder="${T('am_fwd_search_ph')}" style="flex:1; min-width:140px;">
                        <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard._mdMatchAssignSearch('${id}')">🔍 ${T('am_search')}</button>
                    </div>
                    <select id="mdMrAsgSel_${id}" style="width:100%; margin-top:.3rem; display:none;"></select>
                    <button class="btn-secondary" style="font-size:.8rem; margin-top:.3rem;" onclick="dashboard._mdMatchAssign('${id}')">↪️ ${T('md_mr_assign')}</button>
                </div>
                <div id="mdMrRes_${id}" style="margin-top:.4rem;"></div>
                <div id="mdMrMsg_${id}"></div>
            </div>`;
        }).join('');
        el.innerHTML = `${bar}${rows || `<p style="color:#888;">${T('md_mr_none')}</p>`}`;
    }

    async _mdMatchRerun(id) {
        const r = (this._mdMrCache || []).find(x => x.requestId === id);
        const box = document.getElementById(`mdMrRes_${id}`);
        if (!r || !box) return;
        box.innerHTML = `<p>${this.t('loading_short')}</p>`;
        try {
            const res = await fetch('/api/match-requests', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ type: r.type, params: r.params || {}, rerunOf: id }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            box.innerHTML = this.renderMatchResults(data);
        } catch (e) { box.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    _mdMatchAssignToggle(id) {
        const b = document.getElementById(`mdMrAsgBox_${id}`);
        if (b) b.style.display = b.style.display === 'none' ? '' : 'none';
    }

    async _mdMatchAssignSearch(id) {
        const q = document.getElementById(`mdMrAsgQ_${id}`)?.value.trim() || '';
        const sel = document.getElementById(`mdMrAsgSel_${id}`);
        if (!sel) return;
        if (q.length < 2) { this.showMessage(this.t('am_fwd_min_chars'), 'error', `mdMrMsg_${id}`); return; }
        try {
            const res = await fetch(`/api/users/lookup?q=${encodeURIComponent(q)}`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const d = await res.json();
            const results = d.results || [];
            sel.innerHTML = results.length
                ? results.map(u => `<option value="${u.userId}">${this._esc(u.name || u.username)} (${this.getUserTypeLabel(u.userType)})</option>`).join('')
                : `<option value="">${this.t('am_no_results')}</option>`;
            sel.style.display = '';
        } catch {}
    }

    async _mdMatchAssign(id) {
        const toUserId = document.getElementById(`mdMrAsgSel_${id}`)?.value;
        if (!toUserId) { this.showMessage(this.t('am_pick_user'), 'error', `mdMrMsg_${id}`); return; }
        try {
            const res = await fetch(`/api/match-requests/${id}/assign`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ toUserId }) });
            const d = await res.json();
            if (!res.ok) throw new Error(d.error || this.t('err_generic'));
            this._mdRenderMatches();
        } catch (e) { this.showMessage(e.message, 'error', `mdMrMsg_${id}`); }
    }

    async _mdMatchStatus(id, status, confirmKey) {
        if (confirmKey && !confirm(this.t(confirmKey))) return;
        try {
            const res = await fetch(`/api/match-requests/${id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ status }) });
            const d = await res.json();
            if (!res.ok) throw new Error(d.error || this.t('err_generic'));
            this._mdRenderMatches();
        } catch (e) { alert('❌ ' + e.message); }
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
        if (!cid) { this.showMessage(this.t('match_pick_candidate'), 'error', 'asgReqMsg'); return; }
        try {
            const res = await fetch('/api/assignments', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ candidateId: cid }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMessage('✅ ' + (data.message || this.t('sent')), 'success', 'asgReqMsg');
            this.loadMyAssignments();
        } catch (e) { this.showMessage(e.message, 'error', 'asgReqMsg'); }
    }

    async loadMyAssignments() {
        const cont = document.getElementById('myAssignments'); if (!cont) return;
        try {
            const res = await fetch('/api/assignments?scope=mine', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            this._asgCache = data.assignments || [];
            const lbl = { requested: this.t('asg_status_requested'), approved: this.t('asg_status_approved'), rejected: this.t('asg_status_rejected'), unassign_requested: this.t('asg_status_unassign') };
            cont.innerHTML = this._asgCache.length ? this._asgCache.map(a => `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.7rem; margin-bottom:.5rem; display:flex; justify-content:space-between; align-items:center; gap:.5rem;">
                    <span><strong>${this._esc(a.candidateName)}</strong> · <small>${lbl[a.status] || a.status}</small></span>
                    <div style="display:flex; gap:.4rem; flex-wrap:wrap;">
                        ${a.status === 'approved' ? `
                          ${auth.hasPermission('log_candidate_interaction') ? `<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.showInteractions('${a.assignmentId}')">${this.t('asg_log_prefix')}(${(a.interactions || []).length})</button>` : ''}
                          ${auth.hasPermission('rate_assigned_candidates') ? `<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.showAssignmentRating('${a.assignmentId}')">${this.t('asg_rating')}</button>` : ''}
                          ${auth.hasPermission('request_unassign_candidate') ? `<button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.requestUnassign('${a.assignmentId}')">${this.t('asg_unassign_req')}</button>` : ''}
                        ` : ''}
                    </div>
                </div>`).join('') : `<p style="color:#888;">${this.t('asg_none')}</p>`;
        } catch (e) { cont.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    async loadPendingAssignments() {
        const cont = document.getElementById('pendingAssignments'); if (!cont) return;
        try {
            const res = await fetch('/api/assignments?scope=pending', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            cont.innerHTML = (data.assignments || []).map(a => `
                <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.7rem; margin-bottom:.5rem; display:flex; justify-content:space-between; align-items:center; gap:.5rem;">
                    <span><strong>${this._esc(a.candidateName)}</strong> → ${this._esc(a.matchmakerName)} · <small>${a.status === 'unassign_requested' ? this.t('asg_unassign_req') : this.t('asg_assign_req')}</small></span>
                    <div style="display:flex; gap:.4rem;">
                        ${a.status === 'requested'
                            ? (auth.hasPermission('approve_candidate_assignment') ? `<button class="btn-secondary" style="font-size:.8rem; background:#059669; color:#fff;" onclick="dashboard.approveAssignment('${a.assignmentId}','approve')">${this.t('btn_approve')}</button><button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.approveAssignment('${a.assignmentId}','reject')">${this.t('btn_reject')}</button>` : '')
                            : (auth.hasPermission('approve_unassign_candidate') ? `<button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.approveUnassign('${a.assignmentId}')">${this.t('asg_approve_unassign')}</button>` : '')}
                    </div>
                </div>`).join('') || `<p style="color:#888;">${this.t('asg_pending_none')}</p>`;
        } catch (e) { cont.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    approveAssignment(id, action) { this._asgAction(`/api/assignments/${id}/${action}`, 'PUT'); }
    requestUnassign(id) { if (confirm(this.t('asg_confirm_unassign_req'))) this._asgAction(`/api/assignments/${id}/unassign-request`, 'POST'); }
    approveUnassign(id) { if (confirm(this.t('asg_confirm_unassign_approve'))) this._asgAction(`/api/assignments/${id}/unassign-approve`, 'PUT'); }
    async _asgAction(url, method) {
        try {
            const res = await fetch(url, { method, headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.loadMyAssignments(); this.loadPendingAssignments();
        } catch (e) { alert('❌ ' + e.message); }
    }

    showInteractions(id) {
        const a = (this._asgCache || []).find(x => x.assignmentId === id); if (!a) return;
        const rows = (a.interactions || []).map(i => `<div style="border-bottom:1px solid #f0f0f0; padding:.4rem 0;"><small style="color:#888;">${new Date(i.at).toLocaleString(this._locale())} · ${this._esc(i.byName)}</small><div>${this._esc(i.text)}</div></div>`).join('');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card" style="max-width:640px;">
                <h2>${this.t('asg_log_title_prefix')}${this._esc(a.candidateName)}</h2>
                <div style="margin:1rem 0;">${rows || `<p style="color:#888;">${this.t('asg_log_none')}</p>`}</div>
                <textarea id="intText" rows="3" placeholder="${this.t('asg_log_ph')}" style="width:100%;"></textarea>
                <div style="margin-top:.5rem;"><button class="btn-primary" onclick="dashboard.addInteraction('${id}')">${this.t('btn_add')}</button> <button class="btn-secondary" onclick="dashboard.showMatchmakerDeskView()">${this.t('btn_back2')}</button></div>
                <div id="intMsg"></div>
            </div>`;
    }
    async addInteraction(id) {
        const text = document.getElementById('intText').value.trim(); if (!text) { this.showMessage(this.t('fill_content'), 'error', 'intMsg'); return; }
        try {
            const res = await fetch(`/api/assignments/${id}/interactions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ text }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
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
                <h2>${this.t('asg_rating_title_prefix')}${this._esc(a.candidateName)}</h2>
                ${cats.map(c => `<div class="form-group"><label>${this._esc(c)} (0-10)</label><input type="number" min="0" max="10" id="rate_${this._esc(c)}" value="${r[c] ?? ''}" style="width:90px;"></div>`).join('')}
                <div style="margin-top:.5rem;"><button class="btn-primary" onclick='dashboard.saveRating("${id}", ${JSON.stringify(cats)})'>${this.t('save_word')}</button> <button class="btn-secondary" onclick="dashboard.showMatchmakerDeskView()">${this.t('btn_back2')}</button></div>
                <div id="rateMsg"></div>
            </div>`;
    }
    async saveRating(id, cats) {
        const ratings = {};
        cats.forEach(c => { const v = document.getElementById('rate_' + c)?.value; if (v !== '' && v != null) ratings[c] = v; });
        try {
            const res = await fetch(`/api/assignments/${id}/ratings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ ratings }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMatchmakerDeskView();
        } catch (e) { this.showMessage(e.message, 'error', 'rateMsg'); }
    }

    async sendAdminMessage() {
        const kind = document.getElementById('msgKind')?.value || 'contact';
        const subject = document.getElementById('msgSubject')?.value.trim() || '';
        const body = document.getElementById('msgBody')?.value.trim() || '';
        if (!body) { this.showMessage(this.t('fill_content'), 'error', 'msgSendMsg'); return; }
        try {
            const res = await fetch('/api/admin-messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ kind, subject, body }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            // sent from the tabbed messages screen -> jump to "my messages" so the
            // new thread is immediately visible; elsewhere (matchmaker desk) stay put
            if (document.getElementById('amTabs')) { this._amRefresh('mine'); return; }
            this.showMessage('✅ ' + this.t('msg_sent'), 'success', 'msgSendMsg');
            if (document.getElementById('msgSubject')) document.getElementById('msgSubject').value = '';
            document.getElementById('msgBody').value = '';
        } catch (e) { this.showMessage(e.message, 'error', 'msgSendMsg'); }
    }

    showCandidateDeskView() {
        const can = (p) => auth.hasPermission(p);
        const tiles = [{ v: 'questionnaire', i: '📝', l: this.t('desk_my_questionnaire') }];
        if (can('add_recommendation') || can('search_recommendations')) tiles.push({ v: 'recommendations', i: '💬', l: this.t('part_recommendations') });
        tiles.push({ v: 'profile', i: '🪪', l: this.t('desk_my_profile') });
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${this.t('nav_candidate_desk')}</h2>
                <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:1rem; margin:1rem 0;">
                    ${tiles.map(t => `<div onclick="dashboard.switchView('${t.v}')" style="cursor:pointer; background:#fff; border:1px solid #e5e7eb; border-radius:10px; padding:1.2rem; text-align:center;"><div style="font-size:2rem;">${t.i}</div><div style="font-weight:700; margin-top:.4rem;">${t.l}</div></div>`).join('')}
                </div>
            </div>`;
    }

    // ===== #8 My relatives (candidate self-service) =====
    async showMyRelatives() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>${this.t('loading_short')}</p>`;
        let relatives = [];
        try {
            const r = await fetch('/api/candidates/me', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (r.ok) { const c = await r.json(); relatives = c.relatives || []; }
        } catch {}
        this._renderMyRelatives(relatives);
    }

    _relationLabel(key) {
        const map = { sibling: 'relm_rt_sibling', cousin: 'relm_rt_cousin', uncle: 'relm_rt_uncle', divorcee: 'relm_rt_divorcee', sibling_divorcee: 'relm_rt_sibling_divorcee', other: 'relm_rt_other' };
        return map[key] ? this.t(map[key]) : (key || '');
    }

    _renderMyRelatives(relatives) {
        const cc = document.getElementById('contentContainer');
        const T = (k) => this.t(k);
        const esc = (s) => this._esc(s);
        const isMain = auth.getUser().userType === 'main_admin';
        const relOpts = ['sibling', 'cousin', 'uncle', 'divorcee', 'sibling_divorcee', 'other']
            .map(k => `<option value="${k}">${this._relationLabel(k)}</option>`).join('');
        const rows = relatives.length ? relatives.map(r => `
            <div style="display:flex;justify-content:space-between;align-items:center;border:1px solid ${r.forbiddenMarriage ? '#fecaca' : '#eee'};background:${r.forbiddenMarriage ? '#fef2f2' : '#fff'};border-radius:8px;padding:.5rem .7rem;margin-bottom:.4rem;">
                <span>${esc(r.firstName)} ${esc(r.lastName)} ${r.relationType ? `<small style="color:#888;">· ${this._relationLabel(r.relationType)}</small>` : ''}
                    ${r.forbiddenMarriage ? `<strong style="color:#dc2626;margin-right:.4rem;">⛔ ${T('relm_forbidden')}</strong>` : ''}</span>
                <span style="display:flex;gap:.4rem;">
                    ${r.forbiddenMarriage
                ? (isMain ? `<button class="btn-secondary" style="font-size:.8rem;background:#f59e0b;color:#fff;" onclick="dashboard.myRelUnmark('${r.relativeId}')">${T('rel_unmark_forbidden')}</button>` : `<small style="color:#999;">${T('relm_unmark_only_admin')}</small>`)
                : `<button class="btn-secondary" style="font-size:.8rem;background:#dc2626;color:#fff;" onclick="dashboard.myRelMarkForbidden('${r.relativeId}')">${T('relm_mark_forbidden')}</button>`}
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.myRelDelete('${r.relativeId}',${!!r.forbiddenMarriage})">🗑️</button>
                </span>
            </div>`).join('') : `<p style="color:#888;">${T('relm_none')}</p>`;

        cc.innerHTML = `
            <div class="card">
                <h2>${T('nav_relatives')}</h2>
                <p style="color:#555;">${T('relm_intro')}</p>

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;">${T('relm_search_title')}</h3>
                <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:.5rem;align-items:end;">
                    <div><label style="font-size:.85rem;">${T('relm_first')}</label><input id="relSearchFirst" style="width:100%;"></div>
                    <div><label style="font-size:.85rem;">${T('relm_last')}</label><input id="relSearchLast" style="width:100%;"></div>
                    <button class="btn-secondary" onclick="dashboard.myRelSearch()">${T('relm_search')}</button>
                </div>
                <div id="relSearchResults" style="margin-top:.5rem;"></div>

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;margin-top:1.2rem;">${T('relm_add_manual')}</h3>
                <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:.5rem;">
                    <div><label style="font-size:.85rem;">${T('relm_first')}</label><input id="relAddFirst" style="width:100%;"></div>
                    <div><label style="font-size:.85rem;">${T('relm_last')}</label><input id="relAddLast" style="width:100%;"></div>
                    <div><label style="font-size:.85rem;">${T('relm_relation')}</label><select id="relAddRelation" style="width:100%;">${relOpts}</select></div>
                </div>
                <label style="display:inline-flex;align-items:center;gap:.4rem;margin:.5rem 0;"><input type="checkbox" id="relAddForbidden"> ${T('relm_mark_forbidden')}</label><br>
                <button class="btn-primary" onclick="dashboard.myRelAdd()">${T('relm_add_manual')}</button>

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;margin-top:1.5rem;">${T('relm_my_list')}</h3>
                ${rows}
                <div id="relMsg" style="margin-top:.6rem;"></div>
            </div>`;
    }

    async myRelSearch() {
        const first = document.getElementById('relSearchFirst')?.value.trim() || '';
        const last = document.getElementById('relSearchLast')?.value.trim() || '';
        const box = document.getElementById('relSearchResults');
        if (!first && !last) { box.innerHTML = ''; return; }
        try {
            const r = await fetch('/api/candidates/me/relatives/search', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ firstName: first, lastName: last }) });
            const d = await r.json();
            this._relSearchCache = d.results || [];
            box.innerHTML = this._relSearchCache.length
                ? this._relSearchCache.map((p, i) => `<div style="display:flex;justify-content:space-between;align-items:center;border:1px solid #eee;border-radius:6px;padding:.4rem .6rem;margin-bottom:.3rem;"><span>${this._esc(p.firstName)} ${this._esc(p.lastName)}</span><button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.myRelAddFromSearch(${i})">${this.t('rel_is_relative')}</button></div>`).join('')
                : `<p style="color:#888;">${this.t('ps_no_results')}</p>`;
        } catch (e) { box.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    async myRelAddFromSearch(idx) {
        const p = (this._relSearchCache || [])[idx]; if (!p) return;
        await this._myRelAction('/api/candidates/me/relatives', 'POST', { firstName: p.firstName, lastName: p.lastName, gender: p.gender, matchedCandidateId: p.candidateId, confirmedRelative: true });
    }
    async myRelAdd() {
        const body = {
            firstName: document.getElementById('relAddFirst')?.value.trim() || '',
            lastName: document.getElementById('relAddLast')?.value.trim() || '',
            relationType: document.getElementById('relAddRelation')?.value || '',
            forbiddenMarriage: document.getElementById('relAddForbidden')?.checked || false,
        };
        if (!body.firstName && !body.lastName) { this.showMessage(this.t('relm_first'), 'error', 'relMsg'); return; }
        await this._myRelAction('/api/candidates/me/relatives', 'POST', body);
    }
    async myRelMarkForbidden(id) { await this._myRelAction(`/api/candidates/me/relatives/${id}`, 'PUT', { forbiddenMarriage: true }); }
    async myRelUnmark(id) { await this._myRelAction(`/api/candidates/me/relatives/${id}`, 'PUT', { forbiddenMarriage: false }); }
    async myRelDelete(id, forbidden) {
        if (forbidden && auth.getUser().userType !== 'main_admin') { this.showMessage(this.t('relm_unmark_only_admin'), 'error', 'relMsg'); return; }
        if (!confirm(this.t('relm_confirm_delete'))) return;
        await this._myRelAction(`/api/candidates/me/relatives/${id}`, 'DELETE');
    }
    async _myRelAction(url, method, body) {
        try {
            const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: body ? JSON.stringify(body) : undefined });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showMyRelatives();
        } catch (e) { this.showMessage(e.message, 'error', 'relMsg'); }
    }

    // ===== #6 Profile settings: who can view my profile + view requests =====
    async showProfileSettings() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>${this.t('loading_short')}</p>`;
        const auth_h = { 'Authorization': `Bearer ${auth.getToken()}` };
        let data = { asOwner: [], asViewer: [] };
        let fv = { resolved: {}, overrides: {}, usesDefaults: true };
        let myCand = null;
        try {
            const [r, fr, cr] = await Promise.all([
                fetch('/api/profile-access/me', { headers: auth_h }),
                fetch('/api/candidates/me/field-visibility', { headers: auth_h }),
                fetch('/api/candidates/me', { headers: auth_h }),
            ]);
            if (r.ok) data = await r.json();
            if (fr.ok) fv = await fr.json();
            if (cr.ok) myCand = await cr.json();
        } catch {}
        this._myCandidateId = (myCand && myCand.candidateId) || null;
        const companions = (myCand && myCand.companions) || [];
        const T = (k) => this.t(k);
        const esc = (s) => this._esc(s);
        // Companion (sub-account) approval — only the candidate consents.
        const compRows = companions.length ? companions.map(c => {
            const pending = (c.approvalStatus || 'pending') !== 'approved';
            return `<div style="display:flex;justify-content:space-between;align-items:center;border:1px solid ${pending ? '#fde68a' : '#eee'};background:${pending ? '#fffbeb' : '#fff'};border-radius:8px;padding:.5rem .7rem;margin-bottom:.4rem;">
                <span>${esc(c.firstName)} <small style="color:#888;">${esc(c.relation)} · ${esc(c.username)}</small> ${pending ? `<span style="color:#d97706;font-size:.75rem;">⏳ ${T('comp_status_pending')}</span>` : `<span style="color:#059669;font-size:.75rem;">✅ ${T('comp_status_approved')}</span>`}</span>
                <span style="display:flex;gap:.4rem;">
                    ${pending ? `<button class="btn-secondary" style="font-size:.8rem;background:#059669;color:#fff;" onclick="dashboard.myApproveCompanion('${c.companionId}')">${T('comp_approve')}</button>` : ''}
                    <button class="btn-secondary" style="font-size:.8rem;background:#dc2626;color:#fff;" onclick="dashboard.myRemoveCompanion('${c.companionId}')">${T('comp_remove')}</button>
                </span>
            </div>`;
        }).join('') : `<p style="color:#888;">${T('comp_none')}</p>`;
        const compSection = this._myCandidateId ? `
            <h3 style="color:#764ba2;border-bottom:1px solid #eee;">${T('comp_my_title')}</h3>
            <p style="font-size:.85rem;color:#888;">${T('comp_my_intro')}</p>
            ${compRows}
            <details style="margin-top:.5rem;"><summary style="cursor:pointer;color:#667eea;font-size:.85rem;">${T('comp_add')}</summary>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:.4rem;margin-top:.5rem;max-width:520px;">
                    <input id="myCompFirst" placeholder="${T('comp_firstname')}">
                    <input id="myCompRelation" placeholder="${T('comp_relation_ph')}">
                    <input id="myCompUsername" placeholder="${T('comp_username')} (English)">
                    <input id="myCompId" placeholder="${T('comp_idnumber')}">
                </div>
                <button class="btn-primary" style="margin-top:.4rem;" onclick="dashboard.myAddCompanion()">${T('comp_add')}</button>
                <div id="myCompMsg"></div>
            </details>` : '';

        // Section A — which of my profile fields are public / private / medical
        const fvResolved = fv.resolved || {};
        const fvOverrides = fv.overrides || {};
        const fieldRows = this.getFieldVisibilityCatalog().map(f => {
            const val = fvResolved[f.key] || 'private';
            const isOv = fvOverrides && f.key in fvOverrides;
            return `<tr style="${isOv ? 'background:#fef3c7;' : ''}">
                <td style="padding:.4rem .6rem;">${f.label}</td>
                <td style="padding:.4rem .6rem;">
                    <select data-fvfield="${f.key}" style="padding:.35rem;border-radius:4px;border:1px solid #ccc;">
                        <option value="public" ${val === 'public' ? 'selected' : ''}>${T('fv_public')}</option>
                        <option value="private" ${val === 'private' ? 'selected' : ''}>${T('fv_private')}</option>
                        <option value="medical" ${val === 'medical' ? 'selected' : ''}>${T('fv_medical')}</option>
                    </select>
                </td></tr>`;
        }).join('');
        const granted = (data.asOwner || []).filter(o => o.status === 'granted');
        const incoming = (data.asOwner || []).filter(o => o.status === 'pending');
        const myReq = data.asViewer || [];
        const statusBadge = (s) => s === 'granted'
            ? `<span style="color:#059669;font-weight:600;">${T('ps_status_granted')}</span>`
            : `<span style="color:#d97706;font-weight:600;">${T('ps_status_pending')}</span>`;

        const grantedRows = granted.length ? granted.map(o => `
            <div style="display:flex;justify-content:space-between;align-items:center;border:1px solid #eee;border-radius:8px;padding:.5rem .7rem;margin-bottom:.4rem;">
                <span>${esc(o.otherName)} <small style="color:#888;">(${esc(o.otherUsername)})</small></span>
                <button class="btn-secondary" style="font-size:.8rem;background:#dc2626;color:#fff;" onclick="dashboard.paDelete('${o.id}')">${T('ps_revoke')}</button>
            </div>`).join('') : `<p style="color:#888;">${T('ps_none_grants')}</p>`;

        const incomingRows = incoming.length ? incoming.map(o => `
            <div style="display:flex;justify-content:space-between;align-items:center;border:1px solid #fde68a;background:#fffbeb;border-radius:8px;padding:.5rem .7rem;margin-bottom:.4rem;">
                <span>${esc(o.otherName)} <small style="color:#888;">(${esc(o.otherUsername)})</small></span>
                <span style="display:flex;gap:.4rem;">
                    <button class="btn-secondary" style="font-size:.8rem;background:#059669;color:#fff;" onclick="dashboard.paApprove('${o.id}')">${T('ps_approve')}</button>
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.paDelete('${o.id}')">${T('ps_decline')}</button>
                </span>
            </div>`).join('') : `<p style="color:#888;">${T('ps_none_incoming')}</p>`;

        const myReqRows = myReq.length ? myReq.map(o => `
            <div style="display:flex;justify-content:space-between;align-items:center;border:1px solid #eee;border-radius:8px;padding:.5rem .7rem;margin-bottom:.4rem;">
                <span>${esc(o.otherName)} <small style="color:#888;">(${esc(o.otherUsername)})</small> · ${statusBadge(o.status)}</span>
                <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.paDelete('${o.id}')">${o.status === 'pending' ? T('ps_cancel_req') : T('ps_revoke')}</button>
            </div>`).join('') : `<p style="color:#888;">${T('ps_none_viewer')}</p>`;

        cc.innerHTML = `
            <div class="card">
                <h2>${T('nav_profile_settings')}</h2>
                <p style="color:#555;">${T('ps_intro')}</p>

                ${compSection}

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;">${T('ps_fields_title')}</h3>
                <p style="font-size:.85rem;color:#888;">${T('ps_fields_intro')}</p>
                <table style="width:100%;max-width:520px;border-collapse:collapse;background:#f9fafb;border-radius:5px;">
                    <thead><tr style="background:#e5e7eb;"><th style="padding:.4rem .6rem;text-align:right;">${T('field_word')}</th><th style="padding:.4rem .6rem;text-align:right;">${T('vis_word')}</th></tr></thead>
                    <tbody>${fieldRows}</tbody>
                </table>
                <div style="margin-top:.6rem;">
                    <button class="btn-primary" onclick="dashboard.saveMyFieldVisibility()">${T('fvo_save')}</button>
                    ${!fv.usesDefaults ? `<button class="btn-secondary" style="margin-right:.4rem;background:#f59e0b;color:#fff;" onclick="dashboard.resetMyFieldVisibility()">${T('reset_to_default')}</button>` : ''}
                </div>

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;margin-top:1.5rem;">${T('ps_grant_title')}</h3>
                <p style="font-size:.85rem;color:#888;">${T('ps_grant_hint')}</p>
                ${this._userSearchHtml('paGrant', 'paGrantPick')}
                <button class="btn-primary" style="margin-top:.5rem;" onclick="dashboard.paGrant()">${T('ps_grant_btn')}</button>

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;margin-top:1.5rem;">${T('ps_who_can_view')}</h3>
                ${grantedRows}

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;margin-top:1.5rem;">${T('ps_incoming')}</h3>
                ${incomingRows}

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;margin-top:1.5rem;">${T('ps_request_title')}</h3>
                ${this._userSearchHtml('paReq', 'paReqPick')}
                <button class="btn-primary" style="margin-top:.5rem;" onclick="dashboard.paRequest()">${T('ps_request_title')}</button>

                <h3 style="color:#764ba2;border-bottom:1px solid #eee;margin-top:1.5rem;">${T('ps_my_requests')}</h3>
                ${myReqRows}
                <div id="paMsg" style="margin-top:.6rem;"></div>
            </div>`;
    }

    _userSearchHtml(prefix, hiddenId) {
        return `
            <input type="hidden" id="${hiddenId}" value="">
            <input id="${prefix}Q" placeholder="${this.t('ps_search_user')}" style="width:100%;max-width:420px;"
                   oninput="dashboard.paLookup('${prefix}','${hiddenId}')" autocomplete="off">
            <div id="${prefix}Results" style="max-width:420px;"></div>`;
    }

    async paLookup(prefix, hiddenId) {
        const q = (document.getElementById(prefix + 'Q')?.value || '').trim();
        const box = document.getElementById(prefix + 'Results');
        if (document.getElementById(hiddenId)) document.getElementById(hiddenId).value = '';
        if (q.length < 2) { box.innerHTML = ''; return; }
        try {
            const r = await fetch('/api/users/lookup?q=' + encodeURIComponent(q), { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const d = await r.json();
            this._paCache = this._paCache || {};
            this._paCache[prefix] = d.results || [];
            box.innerHTML = this._paCache[prefix].length
                ? this._paCache[prefix].map((u, i) => `<div onclick="dashboard.paPick('${prefix}','${hiddenId}',${i})" style="cursor:pointer;padding:.35rem .6rem;border:1px solid #eee;border-top:none;background:#fff;">${this._esc(u.name)} <small style="color:#888;">(${this._esc(u.username)})</small></div>`).join('')
                : `<div style="padding:.35rem .6rem;color:#888;">${this.t('ps_no_results')}</div>`;
        } catch {}
    }

    paPick(prefix, hiddenId, idx) {
        const u = (this._paCache?.[prefix] || [])[idx];
        if (!u) return;
        document.getElementById(hiddenId).value = u.userId;
        document.getElementById(prefix + 'Q').value = `${u.name} (${u.username})`;
        document.getElementById(prefix + 'Results').innerHTML = '';
    }

    async paGrant() {
        const viewerUserId = document.getElementById('paGrantPick')?.value;
        if (!viewerUserId) { this.showMessage(this.t('ps_pick_user'), 'error', 'paMsg'); return; }
        await this._paAction('/api/profile-access/grant', 'POST', { viewerUserId });
    }
    async paRequest() {
        const ownerUserId = document.getElementById('paReqPick')?.value;
        if (!ownerUserId) { this.showMessage(this.t('ps_pick_user'), 'error', 'paMsg'); return; }
        await this._paAction('/api/profile-access/request', 'POST', { ownerUserId });
    }
    async paApprove(id) { await this._paAction(`/api/profile-access/${id}/approve`, 'POST'); }
    async paDelete(id) { await this._paAction(`/api/profile-access/${id}`, 'DELETE'); }
    async _paAction(url, method, body) {
        try {
            const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: body ? JSON.stringify(body) : undefined });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showProfileSettings();
        } catch (e) { this.showMessage(e.message, 'error', 'paMsg'); }
    }

    async saveMyFieldVisibility() {
        const visibility = {};
        document.querySelectorAll('#contentContainer select[data-fvfield]').forEach(s => { visibility[s.dataset.fvfield] = s.value; });
        await this._myFvAction({ fieldVisibility: visibility });
    }
    async resetMyFieldVisibility() {
        await this._myFvAction({ fieldVisibility: null });
    }
    async _myFvAction(body) {
        try {
            const r = await fetch('/api/candidates/me/field-visibility', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showProfileSettings();
        } catch (e) { this.showMessage(e.message, 'error', 'paMsg'); }
    }

    // ===== Messages to management: 3 tabs (contact / my threads / awaiting me) =====
    async showAdminMessagesView(tab) {
        document.getElementById('contentContainer').innerHTML = `<p>${this.t('loading_short')}</p>`;
        await this._amRefresh(tab);
    }

    async _amRefresh(tab) {
        try {
            const res = await fetch('/api/admin-messages', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this._amData = data;
        } catch (e) {
            document.getElementById('contentContainer').innerHTML = `<p style="color:red;">❌ ${e.message}</p>`;
            return;
        }
        this._amRender(tab);
    }

    _amBuckets() {
        const data = this._amData || { messages: [], isAdmin: false, isStaff: false };
        const me = auth.getUser().userId;
        const msgs = data.messages || [];
        return {
            data, me,
            mine: msgs.filter(m => m.fromUserId === me || (m.participants || []).includes(me)),
            // awaiting me: assigned to me, or (for admins) the unassigned pool
            attention: data.isStaff ? msgs.filter(m => m.status === 'open' && (m.assignedTo === me || (data.isAdmin && !m.assignedTo))) : [],
            byOthers: data.isAdmin ? msgs.filter(m => m.status === 'open' && m.assignedTo && m.assignedTo !== me) : [],
        };
    }

    _amRender(tab) {
        const T = (k) => this.t(k);
        const { data, mine, attention, byOthers } = this._amBuckets();
        const cur = tab || (data.isStaff && attention.length ? 'attention' : 'contact');
        const isMain = auth.getUser().userType === 'main_admin';
        const canSend = isMain || auth.hasPermission('suggest_to_admin') || auth.hasPermission('contact_management');

        const tabBtn = (id, label) => `<button onclick="dashboard._amRender('${id}')" style="padding:.5rem 1.1rem; border:none; border-bottom:3px solid ${cur === id ? '#764ba2' : 'transparent'}; background:none; cursor:pointer; font-weight:${cur === id ? '700' : '400'}; font-size:.95rem;">${label}</button>`;
        let tabs = tabBtn('contact', `✉️ ${T('am_tab_contact')}`) + tabBtn('mine', `🗂️ ${T('am_tab_mine')} (${mine.length})`);
        if (data.isStaff) tabs += tabBtn('attention', `📥 ${T('am_tab_attention')}${attention.length ? ` (${attention.length})` : ''}`);

        let body = '';
        if (cur === 'contact') {
            body = canSend ? `
                <div style="background:#f9fafb; border:1px solid #eee; padding:1rem; border-radius:8px; max-width:640px;">
                    <select id="msgKind" style="margin-bottom:.4rem;"><option value="contact">${T('msg_kind_contact')}</option><option value="suggestion">${T('msg_kind_suggestion')}</option></select>
                    <input id="msgSubject" placeholder="${T('msg_subject')}" style="width:100%; margin-bottom:.4rem;">
                    <textarea id="msgBody" rows="4" placeholder="${T('msg_body_ph')}" style="width:100%;"></textarea>
                    <button class="btn-primary" style="margin-top:.4rem;" onclick="dashboard.sendAdminMessage()">${T('msg_send')}</button>
                    <div id="msgSendMsg" style="margin-top:.4rem;"></div>
                </div>` : `<p style="color:#888;">${T('msg_no_perm')}</p>`;
        } else if (cur === 'mine') {
            body = mine.map(m => this._amThreadHtml(m, 'mine')).join('') || `<p style="color:#888;">${T('am_none_mine')}</p>`;
        } else {
            body = (attention.map(m => this._amThreadHtml(m, 'attention')).join('') || `<p style="color:#888;">${T('am_none_attention')}</p>`)
                 + (byOthers.length ? `<h3 style="margin-top:1.5rem; color:#666;">${T('am_by_others')} (${byOthers.length})</h3>` + byOthers.map(m => this._amThreadHtml(m, 'attention')).join('') : '');
        }

        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${T('nav_admin_messages')}</h2>
                <div id="amTabs" style="display:flex; gap:.3rem; border-bottom:1px solid #e5e7eb; margin-bottom:1rem; flex-wrap:wrap;">${tabs}</div>
                ${body}
            </div>`;
    }

    _amThreadHtml(m, ctx) {
        const T = (k) => this.t(k);
        const esc = (s) => this._esc(s);
        const me = auth.getUser().userId;
        const mid = m.messageId;
        const open = m.status === 'open';
        const kindL = { suggestion: T('msg_kind_suggestion_badge'), contact: T('msg_kind_contact_badge'), question_suggestion: T('msg_kind_question_badge') };

        const replies = (m.replies || []).map(r => `
            <div style="border-top:1px dashed #e5e7eb; padding:.45rem 0;">
                <small style="color:${r.action === 'forward' ? '#92400e' : '#888'};">
                    ${r.action === 'forward' ? `↪️ ${T('am_forwarded')}: ` : ''}${T('am_from')} <strong>${esc(r.fromName)}</strong>${r.toName ? ` ${T('am_to')} <strong>${esc(r.toName)}</strong>` : ''} · ${new Date(r.at).toLocaleString(this._locale())}
                </small>
                ${r.body ? `<div style="white-space:pre-wrap; margin-top:.15rem;">${esc(r.body)}</div>` : ''}
            </div>`).join('');

        const statusLine = open
            ? (m.assignedTo
                ? `<span style="color:#92400e; font-size:.82rem;">⏳ ${T('am_awaiting')} ${esc(m.assignedToName || '')}</span>`
                : `<span style="color:#888; font-size:.82rem;">📥 ${T('am_pool')}</span>`)
            : `<span style="color:#16a34a; font-size:.82rem;">✔️ ${T('am_handled')}</span>`;

        // staff reply: pick the recipient — the original sender or anyone in the chain
        let recipientSel = '';
        if (ctx === 'attention') {
            const names = { [m.fromUserId]: m.fromName };
            (m.replies || []).forEach(r => {
                if (r.fromUserId) names[r.fromUserId] = r.fromName;
                if (r.toUserId) names[r.toUserId] = r.toName;
            });
            const opts = Object.keys(names).filter(uid => uid && uid !== me)
                .map(uid => `<option value="${uid}" ${uid === m.fromUserId ? 'selected' : ''}>${uid === m.fromUserId ? T('am_to_sender') + ' — ' : ''}${esc(names[uid] || '')}</option>`).join('');
            recipientSel = `<div style="display:flex; gap:.4rem; align-items:center; margin-bottom:.3rem;"><label style="font-size:.82rem;">${T('am_reply_to')}:</label><select id="amTo_${mid}" style="flex:1;">${opts}</select></div>`;
        }

        const replyBox = `
            <div style="margin-top:.5rem;">
                ${recipientSel}
                <textarea id="amReply_${mid}" rows="2" placeholder="${T('am_reply_ph')}" style="width:100%;"></textarea>
                <button class="btn-primary" style="font-size:.82rem; margin-top:.3rem;" onclick="dashboard.amReply('${mid}','${ctx}')">💬 ${T('am_reply')}</button>
                ${ctx === 'attention' ? `<button class="btn-secondary" style="font-size:.82rem; margin-top:.3rem;" onclick="dashboard.toggleMessageHandled('${mid}','${ctx}')">${open ? '✔️ ' + T('msg_mark_handled') : '↩️ ' + T('msg_reopen')}</button>` : ''}
                <div id="amMsg_${mid}" style="margin-top:.3rem;"></div>
            </div>`;

        const forwardBox = ctx === 'attention' ? `
            <div style="background:#fff7ed; border:1px solid #fed7aa; border-radius:8px; padding:.6rem; margin-top:.5rem;">
                <div style="font-weight:600; font-size:.85rem; margin-bottom:.3rem;">↪️ ${T('am_forward_title')}</div>
                <div style="display:flex; gap:.4rem; flex-wrap:wrap;">
                    <input id="amFwdQ_${mid}" placeholder="${T('am_fwd_search_ph')}" style="flex:1; min-width:140px;">
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.amSearchForwardUser('${mid}')">🔍 ${T('am_search')}</button>
                </div>
                <select id="amFwdSel_${mid}" style="width:100%; margin-top:.3rem; display:none;"></select>
                <input id="amFwdNote_${mid}" placeholder="${T('am_fwd_note_ph')}" style="width:100%; margin-top:.3rem;">
                <button class="btn-secondary" style="font-size:.8rem; margin-top:.3rem;" onclick="dashboard.amForward('${mid}')">↪️ ${T('am_forward')}</button>
            </div>` : '';

        return `
            <div style="border:1px solid ${open ? '#e5e7eb' : '#e5e7eb'}; border-radius:8px; padding:.8rem; margin-bottom:.6rem; ${!open ? 'opacity:.65;' : ''} background:#fff;">
                <div style="display:flex; justify-content:space-between; gap:.5rem; flex-wrap:wrap;">
                    <strong>${kindL[m.kind] || esc(m.kind || '')} · ${esc(m.subject) || T('rec_no_topic')}</strong>
                    <small style="color:#888;">${T('am_from')} ${esc(m.fromName)} · ${new Date(m.createdAt).toLocaleString(this._locale())}</small>
                </div>
                <div style="margin:.3rem 0; white-space:pre-wrap;">${esc(m.body)}</div>
                ${replies}
                <div style="margin-top:.4rem;">${statusLine}</div>
                ${(open || ctx === 'attention') ? replyBox : ''}
                ${open ? forwardBox : ''}
            </div>`;
    }

    async amReply(mid, ctx) {
        const body = document.getElementById(`amReply_${mid}`)?.value.trim();
        if (!body) { this.showMessage(this.t('fill_content'), 'error', `amMsg_${mid}`); return; }
        const toSel = document.getElementById(`amTo_${mid}`);
        const toUserId = toSel ? (toSel.value || null) : null;
        try {
            const res = await fetch(`/api/admin-messages/${mid}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ body, toUserId, action: 'reply' }) });
            const d = await res.json(); if (!res.ok) throw new Error(d.error || this.t('err_generic'));
            this._amRefresh(ctx === 'attention' ? 'attention' : 'mine');
        } catch (e) { this.showMessage(e.message, 'error', `amMsg_${mid}`); }
    }

    async amSearchForwardUser(mid) {
        const q = document.getElementById(`amFwdQ_${mid}`)?.value.trim() || '';
        const sel = document.getElementById(`amFwdSel_${mid}`);
        if (!sel) return;
        if (q.length < 2) { this.showMessage(this.t('am_fwd_min_chars'), 'error', `amMsg_${mid}`); return; }
        try {
            const res = await fetch(`/api/users/lookup?q=${encodeURIComponent(q)}`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const d = await res.json();
            const results = d.results || [];
            sel.innerHTML = results.length
                ? results.map(u => `<option value="${u.userId}">${this._esc(u.name || u.username)} (${this.getUserTypeLabel(u.userType)})</option>`).join('')
                : `<option value="">${this.t('am_no_results')}</option>`;
            sel.style.display = '';
        } catch {}
    }

    async amForward(mid) {
        const toUserId = document.getElementById(`amFwdSel_${mid}`)?.value;
        if (!toUserId) { this.showMessage(this.t('am_pick_user'), 'error', `amMsg_${mid}`); return; }
        const note = document.getElementById(`amFwdNote_${mid}`)?.value.trim() || '';
        try {
            const res = await fetch(`/api/admin-messages/${mid}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ body: note, toUserId, action: 'forward' }) });
            const d = await res.json(); if (!res.ok) throw new Error(d.error || this.t('err_generic'));
            this._amRefresh('attention');
        } catch (e) { this.showMessage(e.message, 'error', `amMsg_${mid}`); }
    }

    async toggleMessageHandled(id, ctx) {
        try {
            const res = await fetch(`/api/admin-messages/${id}/handled`, { method: 'PUT', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (!res.ok) throw new Error((await res.json()).error || this.t('err_generic'));
            this._amRefresh(ctx || 'attention');
        } catch (e) { alert('❌ ' + e.message); }
    }

    // ===== Communities (+ rabbinical) =====
    async showCommunitiesView() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>📋 ${this.t('loading')}</p>`;
        let comms = [];
        try { comms = (await (await fetch('/api/communities', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).communities || []; } catch {}
        this._commCache = comms;
        const T = (k) => this.t(k);
        const PARTS = [['users', T('part_users')], ['questions', T('part_questions')], ['questionnaire', T('part_questionnaire')], ['recommendations', T('part_recommendations')], ['matching', T('part_matching')], ['desks', T('part_desks')], ['settings', T('part_settings')]];
        const ruleLabel = { community_first: T('comm_rule_first'), community_only: T('comm_rule_only'), global: T('comm_rule_global') };
        const list = comms.map(c => `
            <div style="border:1px solid #e5e7eb; border-radius:8px; padding:.8rem; margin-bottom:.5rem;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong>${this._esc(c.name)}</strong> <small style="color:#888;">${c.kind === 'rabbinical' ? T('comm_badge_rabbinical') : T('comm_badge_community')}</small>
                </div>
                ${c.description ? `<div style="color:#777; font-size:.85rem;">${this._esc(c.description)}</div>` : ''}
                <div style="color:#555; font-size:.85rem; margin-top:.2rem;">${T('comm_rule')}: ${ruleLabel[c.settings && c.settings.matchingRule] || '—'} · ${T('comm_active_systems')}: ${((c.settings && c.settings.enabledParts) || []).length}</div>
                <div style="margin-top:.5rem; display:flex; gap:.4rem; flex-wrap:wrap;">
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.editCommunity('${c.id}')">✏️ ${T('btn_edit')}</button>
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.showCommunityQuestionnaireEditor('${c.id}')">🧾 ${T('comm_q_btn')}</button>
                    <button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.deleteCommunity('${c.id}')">🗑️ ${T('btn_delete')}</button>
                </div>
            </div>`).join('');
        const partsChecks = PARTS.map(([k, l]) => `<label style="display:inline-flex; align-items:center; gap:.3rem; margin:.2rem .8rem .2rem 0;"><input type="checkbox" class="commPart" value="${k}"> ${l}</label>`).join('');
        cc.innerHTML = `
            <div class="card">
                <h2>${this.t('nav_communities')}</h2>
                <p style="color:#555;">${T('comm_intro')}</p>
                <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin:1rem 0;">
                    <h3 id="commFormTitle" style="margin-top:0;">${T('comm_new')}</h3>
                    <input type="hidden" id="commEditId" value="">
                    <div class="form-group"><label>${T('comm_name')}</label><input id="commName" style="width:100%;"></div>
                    <div class="form-group"><label>${T('description')}</label><input id="commDesc" style="width:100%;"></div>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:.5rem;">
                        <div class="form-group"><label>${T('comm_kind')}</label><select id="commKind"><option value="community">${T('comm_kind_community')}</option><option value="rabbinical">${T('comm_kind_rabbinical')}</option></select></div>
                        <div class="form-group"><label>${T('comm_rule')}</label><select id="commRule"><option value="community_first">${T('comm_rule_first')}</option><option value="community_only">${T('comm_rule_only')}</option><option value="global">${T('comm_rule_global')}</option></select></div>
                    </div>
                    <div class="form-group"><label>${T('comm_enabled_parts')}</label><div style="margin-top:.3rem;">${partsChecks}</div></div>
                    <button class="btn-primary" onclick="dashboard.saveCommunity()">${T('comm_save')}</button>
                    <button class="btn-secondary" onclick="dashboard.showCommunitiesView()">${T('comm_clear')}</button>
                    <div id="commMsg" style="margin-top:.5rem;"></div>
                </div>
                <h3>${T('comm_existing')} (${comms.length})</h3>
                ${list || `<p style="color:#888;">${T('comm_none')}</p>`}
            </div>`;
    }

    editCommunity(id) {
        const c = (this._commCache || []).find(x => x.id === id); if (!c) return;
        document.getElementById('commFormTitle').textContent = this.t('comm_edit_title') + c.name;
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
        if (!name) { this.showMessage(this.t('comm_name_required'), 'error', 'commMsg'); return; }
        const body = {
            name, description: document.getElementById('commDesc').value.trim(),
            kind: document.getElementById('commKind').value,
            settings: { matchingRule: document.getElementById('commRule').value, enabledParts: [...document.querySelectorAll('.commPart:checked')].map(cb => cb.value) }
        };
        try {
            const url = id ? `/api/communities/${id}` : '/api/communities';
            const res = await fetch(url, { method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showCommunitiesView();
        } catch (e) { this.showMessage(e.message, 'error', 'commMsg'); }
    }

    async deleteCommunity(id) {
        const c = (this._commCache || []).find(x => x.id === id);
        if (!confirm(this.t('comm_delete_pre') + `"${c ? c.name : id}"` + this.t('comm_delete_post'))) return;
        try {
            const res = await fetch(`/api/communities/${id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showCommunitiesView();
        } catch (e) { alert('❌ ' + e.message); }
    }

    // ===== Community questionnaire editor (per-community questions/order/forbidden) =====
    async showCommunityQuestionnaireEditor(cid) {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>📋 ${this.t('loading')}</p>`;
        const H = { 'Authorization': `Bearer ${auth.getToken()}` };
        let comm = null, questions = [];
        try {
            const cd = await (await fetch('/api/communities', { headers: H })).json();
            comm = (cd.communities || []).find(x => x.id === cid) || null;
            const qd = await (await fetch('/api/questions', { headers: H })).json();
            questions = Array.isArray(qd) ? qd : (qd.questions || []);
        } catch {}
        if (!comm) { cc.innerHTML = `<p style="color:red;">❌ ${this.t('err_load')}</p>`; return; }
        const cfg = comm.questionnaire || {};
        const flow = cfg.flow || {};
        this._cqCommunity = comm;
        this._cqQuestions = questions;
        this._cqOpts = {};
        this._cq = {
            mode: cfg.mode === 'custom' ? 'custom' : 'standard',
            // no saved include-list yet → start with everything included
            questionIds: (cfg.questionIds && cfg.questionIds.length) ? [...cfg.questionIds] : questions.map(q => q.questionId),
            forbiddenQuestions: [...(cfg.forbiddenQuestions || [])],
            flow: { startQuestionId: flow.startQuestionId || null, nodes: JSON.parse(JSON.stringify(flow.nodes || {})) },
        };
        // NOTE: no defaultNext key here — absent means "follow the questionnaire order"
        // (linear fall-through); an explicit null means "end the questionnaire".
        questions.forEach(q => { if (!this._cq.flow.nodes[q.questionId]) this._cq.flow.nodes[q.questionId] = { branches: [], priorityLevel: 1, requireImportance: true }; });
        this.renderCommunityQuestionnaireEditor();
    }

    renderCommunityQuestionnaireEditor() {
        const T = (k) => this.t(k);
        const comm = this._cqCommunity, qs = this._cqQuestions, cq = this._cq;
        const custom = cq.mode === 'custom';
        const short = (t) => this._esc((t || '').slice(0, 45));
        const qOpts = (sel) => qs.map(q => `<option value="${q.questionId}" ${sel === q.questionId ? 'selected' : ''}>${short(q.text)}</option>`).join('');
        // branch select: empty = no branch (follow the default)
        const nextOpts = (sel) => `<option value="">${T('cq_branch_default')}</option>` + qOpts(sel);
        // default-next select: '' = follow questionnaire order (key absent), '__end__' = explicit end (null)
        const defOpts = (n) => {
            const cur = ('defaultNext' in n) ? (n.defaultNext || '__end__') : '';
            return `<option value="" ${cur === '' ? 'selected' : ''}>${T('cq_next_linear')}</option>`
                 + `<option value="__end__" ${cur === '__end__' ? 'selected' : ''}>${T('fe_end')}</option>`
                 + qOpts(cur);
        };
        const startOpts = qs.map(q => `<option value="${q.questionId}" ${cq.flow.startQuestionId === q.questionId ? 'selected' : ''}>${short(q.text)}</option>`).join('');
        const cards = qs.map(q => {
            const qid = q.questionId;
            const n = cq.flow.nodes[qid];
            const included = cq.questionIds.includes(qid);
            const forbidden = cq.forbiddenQuestions.includes(qid);
            const opts = (q.options && q.options.length) ? q.options : ((q.type === 'yesno' || q.type === 'yes_no' || q.type === 'boolean') ? ['כן', 'לא'] : []);
            this._cqOpts[qid] = opts;
            const branchRows = opts.map((o, oi) => {
                const b = (n.branches || []).find(x => x.answer === o);
                return `<div style="display:flex; gap:.5rem; align-items:center; margin:.2rem 0;"><span style="min-width:120px; font-size:.85rem;">${T('fe_if_pre')}${this._esc(o)}${T('fe_if_post')}</span><select onchange="dashboard.cqSetBranch('${qid}',${oi},this.value)" style="flex:1;">${nextOpts(b ? b.next : '')}</select></div>`;
            }).join('');
            return `
                <div id="cqCard_${qid}" style="border:1px solid ${forbidden ? '#fca5a5' : '#e5e7eb'}; border-radius:8px; padding:.8rem; margin-bottom:.6rem; ${(!included && custom) || forbidden ? 'opacity:.55; background:#fafafa;' : ''}">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:.5rem; flex-wrap:wrap;">
                        <strong>${short(q.text)}</strong> <small style="color:#888;">(${q.type || '—'})</small>
                        <span style="display:inline-flex; gap:1rem;">
                            ${custom ? `<label style="font-size:.85rem; display:inline-flex; align-items:center; gap:.3rem;"><input type="checkbox" ${included ? 'checked' : ''} onchange="dashboard.cqToggleInclude('${qid}',this.checked)"> ${T('cq_include')}</label>` : ''}
                            <label style="font-size:.85rem; display:inline-flex; align-items:center; gap:.3rem; color:#b91c1c;"><input type="checkbox" ${forbidden ? 'checked' : ''} onchange="dashboard.cqToggleForbidden('${qid}',this.checked)"> 🚫 ${T('cq_forbidden')}</label>
                        </span>
                    </div>
                    ${custom ? `
                    <div style="display:grid; grid-template-columns:auto 1fr; gap:.5rem 1rem; margin-top:.5rem; align-items:center;">
                        <label style="font-size:.85rem;">${T('fe_priority')}</label>
                        <input type="number" min="1" value="${n.priorityLevel || 1}" onchange="dashboard.cqSetFlowField('${qid}','priorityLevel',this.value)" style="width:80px;">
                        <label style="font-size:.85rem;">${T('fe_require_importance')}</label>
                        <input type="checkbox" ${n.requireImportance ? 'checked' : ''} onchange="dashboard.cqSetFlowField('${qid}','requireImportance',this.checked)" style="width:18px; height:18px;">
                        <label style="font-size:.85rem;">${T('fe_mirror')}</label>
                        <input type="checkbox" ${n.mirror ? 'checked' : ''} onchange="dashboard.cqSetFlowField('${qid}','mirror',this.checked)" style="width:18px; height:18px;">
                        <label style="font-size:.85rem;">${T('fe_default_next')}</label>
                        <select onchange="dashboard.cqSetFlowField('${qid}','defaultNext',this.value)">${defOpts(n)}</select>
                    </div>
                    ${branchRows ? `<div style="margin-top:.5rem; background:#f9fafb; padding:.5rem; border-radius:6px;"><div style="font-size:.85rem; font-weight:600; margin-bottom:.2rem;">${T('fe_branch_title')}</div>${branchRows}</div>` : ''}` : ''}
                </div>`;
        }).join('');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>🧾 ${T('cq_title')} — ${this._esc(comm.name)}</h2>
                <p style="color:#555;">${T('cq_intro')}</p>
                <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin:1rem 0;">
                    <div style="font-weight:600; margin-bottom:.4rem;">${T('cq_mode')}</div>
                    <label style="display:block; margin:.2rem 0;"><input type="radio" name="cqMode" value="standard" ${!custom ? 'checked' : ''} onchange="dashboard.cqSetMode('standard')"> ${T('cq_mode_standard')} <small style="color:#777;">— ${T('cq_mode_standard_hint')}</small></label>
                    <label style="display:block; margin:.2rem 0;"><input type="radio" name="cqMode" value="custom" ${custom ? 'checked' : ''} onchange="dashboard.cqSetMode('custom')"> ${T('cq_mode_custom')} <small style="color:#777;">— ${T('cq_mode_custom_hint')}</small></label>
                </div>
                <div style="background:#fef2f2; border:1px solid #fecaca; padding:.8rem; border-radius:8px; margin:0 0 1rem;">
                    🚫 <strong>${T('cq_forbidden')}</strong> — ${T('cq_forbidden_hint')}
                </div>
                ${custom ? `<div class="form-group"><label>${T('fe_first_q')}</label><select id="cqStart" onchange="dashboard._cq.flow.startQuestionId=this.value||null">${startOpts}</select></div>` : ''}
                <div>${cards || `<p style="color:#888;">${T('fe_no_questions')}</p>`}</div>
                <div style="margin-top:1rem;">
                    <button class="btn-primary" onclick="dashboard.saveCommunityQuestionnaire()">${T('cq_save')}</button>
                    <button class="btn-secondary" onclick="dashboard.showCommunitiesView()">${T('btn_back')}</button>
                </div>
                <div id="cqMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }

    cqSetMode(mode) {
        this._cq.mode = mode === 'custom' ? 'custom' : 'standard';
        this.renderCommunityQuestionnaireEditor();
    }
    cqToggleInclude(qid, checked) {
        this._cq.questionIds = this._cq.questionIds.filter(x => x !== qid);
        if (checked) this._cq.questionIds.push(qid);
        const card = document.getElementById(`cqCard_${qid}`);
        if (card) { card.style.opacity = (checked && !this._cq.forbiddenQuestions.includes(qid)) ? '' : '.55'; card.style.background = checked ? '' : '#fafafa'; }
    }
    cqToggleForbidden(qid, checked) {
        this._cq.forbiddenQuestions = this._cq.forbiddenQuestions.filter(x => x !== qid);
        if (checked) this._cq.forbiddenQuestions.push(qid);
        const card = document.getElementById(`cqCard_${qid}`);
        if (card) { card.style.borderColor = checked ? '#fca5a5' : '#e5e7eb'; card.style.opacity = checked ? '.55' : ''; }
    }
    cqSetFlowField(qid, field, value) {
        const n = this._cq.flow.nodes[qid]; if (!n) return;
        if (field === 'priorityLevel') n.priorityLevel = parseInt(value) || 1;
        else if (field === 'requireImportance' || field === 'mirror') n[field] = value;
        else if (field === 'defaultNext') {
            // '' = follow questionnaire order (remove the key); '__end__' = explicit end (null)
            if (value === '') delete n.defaultNext;
            else n.defaultNext = value === '__end__' ? null : value;
        }
        else n[field] = value || null;
    }
    cqSetBranch(qid, optIndex, next) {
        const n = this._cq.flow.nodes[qid]; if (!n) return;
        const answer = (this._cqOpts[qid] || [])[optIndex];
        if (answer == null) return;
        n.branches = (n.branches || []).filter(b => b.answer !== answer);
        if (next) n.branches.push({ answer, next });
    }
    async saveCommunityQuestionnaire() {
        const startSel = document.getElementById('cqStart');
        if (startSel) this._cq.flow.startQuestionId = startSel.value || null;
        // standard mode: don't persist an include-list snapshot — otherwise questions
        // added later would silently start excluded if the admin ever switches to custom
        const payload = { ...this._cq, questionIds: this._cq.mode === 'custom' ? this._cq.questionIds : [] };
        try {
            const res = await fetch(`/api/communities/${this._cqCommunity.id}/questionnaire`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify(payload)
            });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMessage('✅ ' + this.t('cq_saved'), 'success', 'cqMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'cqMsg'); }
    }

    // ===== Forbidden-question alerts (🔔) =====
    async showQuestionnaireAlertsView() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>📋 ${this.t('loading')}</p>`;
        const T = (k) => this.t(k);
        let alerts = [];
        try { alerts = (await (await fetch('/api/questionnaire-alerts', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).alerts || []; } catch {}
        const esc = (s) => this._esc(s);
        const openCount = alerts.filter(a => a.status === 'open').length;
        const rows = alerts.map(a => `
            <div style="border:1px solid ${a.status === 'open' ? '#fca5a5' : '#e5e7eb'}; ${a.status === 'handled' ? 'opacity:.6;' : ''} border-radius:8px; padding:.8rem; margin-bottom:.5rem; background:${a.status === 'open' ? '#fef2f2' : '#fff'};">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:.5rem; flex-wrap:wrap;">
                    <strong>👤 ${esc(a.userName || '')}</strong>
                    <small style="color:#888;">🏘️ ${esc(a.communityName || '')} · ${new Date(a.createdAt).toLocaleString(this._locale())}</small>
                </div>
                <div style="margin-top:.4rem; font-size:.9rem; line-height:1.7;">
                    <div>❓ ${T('qa_trigger_q')}: <strong>${esc(a.triggerQuestionText)}</strong></div>
                    <div>💬 ${T('qa_trigger_answer')}: <strong>${esc(a.triggerAnswer)}</strong></div>
                    <div>🚫 ${T('qa_forbidden_q')}: <strong>${esc(a.forbiddenQuestionText)}</strong></div>
                </div>
                <div style="color:#92400e; font-size:.85rem; margin-top:.4rem;">${T('qa_note')}</div>
                ${a.status === 'handled' && a.handledByName ? `<div style="color:#888; font-size:.8rem; margin-top:.3rem;">✔️ ${esc(a.handledByName)} · ${a.handledAt ? new Date(a.handledAt).toLocaleString(this._locale()) : ''}</div>` : ''}
                <div style="margin-top:.5rem;">
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.toggleQuestionnaireAlert('${a.alertId}')">${a.status === 'open' ? '✔️ ' + T('qa_mark_handled') : '↩️ ' + T('qa_mark_open')}</button>
                </div>
            </div>`).join('');
        cc.innerHTML = `
            <div class="card">
                <h2>${T('nav_questionnaire_alerts')}${openCount ? ` (${openCount})` : ''}</h2>
                <p style="color:#555;">${T('qa_intro')}</p>
                ${rows || `<p style="color:#888;">${T('qa_none')}</p>`}
            </div>`;
    }

    async toggleQuestionnaireAlert(aid) {
        try {
            const res = await fetch(`/api/questionnaire-alerts/${aid}/handled`, { method: 'PUT', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showQuestionnaireAlertsView();
        } catch (e) { alert('❌ ' + e.message); }
    }

    async showCreateUserForm() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;

        // Optional permissions section — load the catalog, grouped by category.
        let permsHtml = '';
        try {
            const res = await fetch('/api/permissions', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (res.ok) {
                const { permissions, categories } = await res.json();
                const byCat = {};
                permissions.forEach(p => { (byCat[p.category] = byCat[p.category] || []).push(p); });
                permsHtml = Object.keys(byCat).map(cat => `
                    <div style="grid-column:1/-1; margin:.6rem 0 .15rem; font-weight:700; color:#764ba2; border-bottom:1px solid #eee;">${categories[cat] || cat}</div>
                    ${byCat[cat].map(p => `
                        <label style="display:flex; align-items:center; gap:.4rem; padding:.25rem 0;">
                            <input type="checkbox" class="nuPerm" value="${p.key}" style="width:16px; height:16px;">
                            <span>${this._esc(p.label)}</span>
                        </label>`).join('')}
                `).join('');
            }
        } catch {}

        contentContainer.innerHTML = `
            <div class="card">
                <h2>${this.t('cu_title')}</h2>
                <form id="createUserForm">
                    <div class="form-group">
                        <label>${this.t('cu_username_label')}</label>
                        <div style="display:flex; gap:0.5rem; align-items:center;">
                            <input type="text" id="newUsername" placeholder="${this.t('cu_username_ph')}" required pattern="^[A-Za-z][A-Za-z0-9]{2,}$" style="flex:1;">
                            <button type="button" class="btn-secondary" onclick="dashboard.checkUsernameAvailability()" style="padding:0.4rem 0.8rem; font-size:0.85rem;">${this.t('cu_check_avail')}</button>
                        </div>
                        <div id="usernameStatus" style="margin-top:0.3rem; font-size:0.85rem;"></div>
                    </div>
                    <div class="form-group">
                        <label>${this.t('cu_idnum_label')}</label>
                        <input type="text" id="newUserIdNumber" placeholder="${this.t('cu_idnum_ph')}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('email')}</label>
                        <input type="email" id="newUserEmail" placeholder="${this.t('email')}" required>
                    </div>
                    <div class="form-group">
                        <label>${this.t('role')}</label>
                        <select id="newUserType" required>
                            <option value="">${this.t('cu_pick_role')}</option>
                            <option value="main_admin">${this.t('ut_main_admin')}</option>
                            <option value="admin">${this.t('ut_admin')}</option>
                            <option value="community_admin">${this.t('ut_community_admin')}</option>
                            <option value="community_support">${this.t('ut_community_support')}</option>
                            <option value="matchmaker">${this.t('ut_matchmaker')}</option>
                            <option value="medical_expert">${this.t('ut_medical_expert')}</option>
                            <option value="medical_matchmaker">${this.t('ut_medical_matchmaker')}</option>
                            <option value="recommender">${this.t('ut_recommender')}</option>
                            <option value="candidate">${this.t('ut_candidate')}</option>
                            <option value="parent">${this.t('ut_parent')}</option>
                            <option value="senior_matchmaker">${this.t('ut_senior_matchmaker')}</option>
                            <option value="rabbinical_matchmaker">${this.t('ut_rabbinical_matchmaker')}</option>
                        </select>
                    </div>

                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:.6rem;">
                        <div class="form-group"><label>${this.t('pf_firstName')}</label><input type="text" id="nuFirstName"></div>
                        <div class="form-group"><label>${this.t('pf_lastName')}</label><input type="text" id="nuLastName"></div>
                        <div class="form-group"><label>${this.t('phone')}</label><input type="text" id="nuHomePhone" style="direction:ltr;"></div>
                        <div class="form-group"><label>${this.t('pf_cellPhone')}</label><input type="text" id="nuCell" style="direction:ltr;"></div>
                    </div>
                    <p style="color:#888; font-size:.8rem; margin:.1rem 0 .6rem;">${this.t('cu_phone_same_hint')}</p>

                    <div style="display:flex; gap:1.5rem; margin:.5rem 0 1rem; flex-wrap:wrap;">
                        <label style="display:flex; align-items:center; gap:.4rem;"><input type="checkbox" id="nuMedical"> ${this.t('cu_mark_medical')}</label>
                        <label style="display:flex; align-items:center; gap:.4rem;"><input type="checkbox" id="nuRabbinical"> ${this.t('cu_mark_rabbinical')}</label>
                    </div>

                    ${permsHtml ? `
                    <details style="margin:.5rem 0 1rem; border:1px solid #e5e7eb; border-radius:8px; padding:.5rem .8rem;">
                        <summary style="cursor:pointer; font-weight:700; color:#764ba2;">${this.t('cu_permissions_title')}</summary>
                        <p style="color:#888; font-size:.82rem; margin:.4rem 0;">${this.t('cu_permissions_hint')}</p>
                        <div style="display:flex; gap:.5rem; margin-bottom:.5rem;">
                            <button type="button" class="btn-secondary" style="font-size:.8rem;" onclick="document.querySelectorAll('.nuPerm').forEach(c=>c.checked=true)">${this.t('perm_select_all')}</button>
                            <button type="button" class="btn-secondary" style="font-size:.8rem;" onclick="document.querySelectorAll('.nuPerm').forEach(c=>c.checked=false)">${this.t('perm_clear_all')}</button>
                        </div>
                        <div style="display:grid; grid-template-columns:1fr 1fr; gap:0 1.5rem;">${permsHtml}</div>
                    </details>` : ''}

                    <p style="color: #555; font-size: 0.85rem; background: #fef3c7; padding: 0.75rem; border-radius: 5px; margin-bottom: 1rem;">
                        ${this.t('cu_password_note')}
                    </p>
                    <button type="submit" class="btn-primary">${this.t('cu_submit')}</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showUsersView()">${this.t('btn_cancel')}</button>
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
            const home = val('nuHomePhone');
            const cell = val('nuCell');
            // Only the minimal fields here; the rest are collected in the first-login wizard
            // and editable later in the profile tab.
            const profile = {
                idNumber,
                firstName: val('nuFirstName'), lastName: val('nuLastName'),
                homePhone: home, cellPhone: cell, phone: cell || home,
                isMedicalFile: chk('nuMedical'), isRabbinical: chk('nuRabbinical')
            };
            // Optional explicit permissions; if none checked, the backend applies role defaults.
            const permissions = [...document.querySelectorAll('.nuPerm:checked')].map(cb => cb.value);

            if (!/^[A-Za-z][A-Za-z0-9]{2,}$/.test(username)) {
                this.showMessage(this.t('cu_username_invalid'), 'error', 'createUserMessage');
                return;
            }
            if (!idNumber) {
                this.showMessage(this.t('cu_idnum_required'), 'error', 'createUserMessage');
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
                        profile,
                        ...(permissions.length ? { permissions } : {})
                    })
                });

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data.error || this.t('cu_create_err'));
                }

                this.showMessage(`${this.t('cu_created_pre')}${data.initialPassword || idNumber}`, 'success', 'createUserMessage');
                setTimeout(() => this.showUsersView(), 1500);
            } catch (error) {
                this.showMessage(error.message, 'error', 'createUserMessage');
            }
        });
    }

    async checkUsernameAvailability() {
        const username = document.getElementById('newUsername').value.trim();
        const status = document.getElementById('usernameStatus');
        if (!username) { status.innerHTML = `<span style="color:#ef4444;">${this.t('cu_enter_username')}</span>`; return; }
        if (!/^[A-Za-z][A-Za-z0-9]{2,}$/.test(username)) {
            status.innerHTML = `<span style="color:#ef4444;">${this.t('cu_username_invalid2')}</span>`;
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
                status.innerHTML = `<span style="color:#10b981;">✅ ${this.t('cu_username_free_pre')}${username}${this.t('cu_username_free_post')}</span>`;
            } else {
                status.innerHTML = `<span style="color:#ef4444;">❌ ${data.error || this.t('cu_username_taken')}</span>`;
            }
        } catch (e) { status.innerHTML = `<span style="color:#ef4444;">❌ ${this.t('cu_check_err')}</span>`; }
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
                throw new Error(this.t('err_load'));
            }

            const categories = await response.json();
            const container = document.getElementById('categoriesContainer');

            if (!categories.length) {
                container.innerHTML = `<p>${this.t('cat_none')}</p>`;
                return;
            }

            // Nest to any depth: group by parent, then walk the tree recursively.
            const ids = new Set(categories.map(c => c.categoryId));
            const byParent = {};
            categories.forEach(c => {
                const p = (c.parentId && ids.has(c.parentId)) ? c.parentId : null;
                (byParent[p] = byParent[p] || []).push(c);
            });
            const renderRow = (c, depth) => `
                <tr style="${depth ? 'background:#fafbff;' : ''}">
                    <td style="padding-right:${(depth * 1.8).toFixed(1)}rem; ${depth ? '' : 'font-weight:600;'}">${depth ? '↳ ' : '📁 '}${this._esc(c.name)}</td>
                    <td>${this._esc(c.description) || '-'}</td>
                    <td style="white-space:nowrap;">
                        <button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; margin-left:0.3rem;"
                            onclick="dashboard.showEditCategoryForm('${c.categoryId}')">${this.t('btn_edit')}</button>
                        <button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; margin-left:0.3rem;"
                            onclick="dashboard.showCreateSubCategoryForm('${c.categoryId}')">${this.t('subcategory')}</button>
                        <button class="btn-secondary" style="padding:0.35rem 0.75rem; font-size:0.85rem; background:#ef4444; color:#fff;"
                            onclick="dashboard.deleteCategory('${c.categoryId}')">🗑️</button>
                    </td>
                </tr>
            `;

            let rows = '';
            const seen = new Set();
            const walk = (parentId, depth) => {
                (byParent[parentId] || []).forEach(c => {
                    if (seen.has(c.categoryId)) return;   // guard against accidental cycles
                    seen.add(c.categoryId);
                    rows += renderRow(c, depth);
                    walk(c.categoryId, depth + 1);
                });
            };
            walk(null, 0);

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
            document.getElementById('categoriesContainer').innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    async showEditCategoryForm(categoryId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
        try {
            const categories = await (await fetch('/api/categories', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            })).json();
            const cat = categories.find(c => c.categoryId === categoryId);
            if (!cat) throw new Error(this.t('cat_not_found'));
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
                    if (!res.ok) throw new Error((await res.json()).error || this.t('err_generic'));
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
                if (!res.ok) throw new Error((await res.json()).error || this.t('err_generic'));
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
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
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
                    throw new Error(data.error || this.t('err_add'));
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
                throw new Error(this.t('err_load'));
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
            document.getElementById('questionsContainer').innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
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
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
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
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
        try {
            const questions = await (await fetch('/api/questions', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            })).json();
            const q = questions.find(x => x.questionId === questionId);
            if (!q) throw new Error(this.t('q_not_found'));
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
            { v: 'list',     l: this.t('qtopt_list') },
        ];
        const curType = question ? question.type : 'text';
        const curLang = question ? (question.language || 'he') : (typeof i18n !== 'undefined' ? i18n.lang : 'he');
        const langs = [{ v: 'he', l: 'עברית' }, { v: 'en', l: 'English' }, { v: 'yi', l: 'אידיש' }];
        // option list with full-depth parentId hierarchy display (indented by depth)
        const catIds = new Set(categories.map(c => c.categoryId));
        const catByParent = {};
        categories.forEach(c => { const p = (c.parentId && catIds.has(c.parentId)) ? c.parentId : null; (catByParent[p] = catByParent[p] || []).push(c); });
        const catOption = (c, depth) => `<option value="${c.categoryId}" ${question && question.categoryId === c.categoryId ? 'selected' : ''}>${'  '.repeat(depth)}${depth ? '↳ ' : ''}${this._esc(c.name)}</option>`;
        let catOptionsHtml = `<option value="">${this.t('select_category')}</option>`;
        const catSeen = new Set();
        const walkCats = (parentId, depth) => {
            (catByParent[parentId] || []).forEach(c => {
                if (catSeen.has(c.categoryId)) return;
                catSeen.add(c.categoryId);
                catOptionsHtml += catOption(c, depth);
                walkCats(c.categoryId, depth + 1);
            });
        };
        walkCats(null, 0);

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
                        <label>${this.t('q_importance')}</label>
                        <input type="number" id="questionImportance" min="0" max="10" value="${question && question.importance != null ? question.importance : ''}" style="width:100px;">
                    </div>
                    <div class="form-group">
                        <label>${this.t('q_approver')}</label>
                        <select id="questionApprover">${approverOptions}</select>
                    </div>
                    <div class="form-group">
                        <label>${this.t('q_followup')}</label>
                        <select id="questionFollowUp"><option value="">${this.t('q_followup_none')}</option>${followUpOptions}</select>
                    </div>
                    <div class="form-group">
                        <label>${this.t('q_explanation')}</label>
                        <input type="text" id="questionExplanation" value="${eqv(question && question.explanation)}">
                    </div>
                    <div class="form-group">
                        <label>${this.t('q_purpose')}</label>
                        <input type="text" id="questionPurpose" value="${eqv(question && question.purpose)}">
                    </div>
                    <div class="form-group">
                        <label>${this.t('q_attach_text')}</label>
                        <input type="text" id="questionAttachText" value="${eqv(question && question.attachmentText)}">
                    </div>
                    <div class="form-group">
                        <label>${this.t('q_attach_url')}</label>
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
                if (!response.ok) throw new Error(data.error || this.t('err_generic'));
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
                    <button class="btn-primary" onclick="dashboard.showFieldVisibilityDefaults()" style="background:#059669;">${this.t('set_field_visibility_btn')}</button>
                    <button class="btn-primary" onclick="dashboard.showRequiredFieldsConfig()" style="background:#d97706;">${this.t('set_required_fields_btn')}</button>
                    <button class="btn-primary" onclick="dashboard.showRatingCategoriesConfig()" style="background:#0891b2;">${this.t('set_rating_cats_btn')}</button>
                    <button class="btn-primary" onclick="dashboard.showSecuritySettings()" style="background:#475569;">${this.t('sec_title')}</button>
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
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            result.innerHTML = `🗓️ ${this.t('conv_greg')}: <strong>${d.gregorian.display}</strong> &nbsp;|&nbsp; ${this.t('conv_hebrew')}: <strong>${d.hebrew.display}</strong>`;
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
            ['firstName', this.t('pf_firstName')], ['lastName', this.t('pf_lastName')], ['fatherName', this.t('pf_fatherName')], ['motherName', this.t('pf_motherName')],
            ['motherMaidenName', this.t('pf_motherMaidenName')], ['gender', this.t('pf_gender')], ['maritalStatus', this.t('pf_maritalStatus')], ['occupation', this.t('pf_occupation')],
            ['cellPhone', this.t('pf_cellPhone')], ['homePhone', this.t('pf_homePhone')], ['fatherCell', this.t('pf_fatherCell')], ['motherCell', this.t('pf_motherCell')],
            ['offersContact', this.t('pf_offersContact')], ['financialContact', this.t('pf_financialContact')],
            ['city', this.t('pf_city')], ['address', this.t('pf_address')], ['buildingNumber', this.t('pf_buildingNumber')], ['entrance', this.t('pf_entrance')], ['floor', this.t('pf_floor')], ['apartment', this.t('pf_apartment')]
        ];
        let current = [];
        try { current = (await (await fetch('/api/settings/required-user-fields', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).fields || []; } catch {}
        cc.innerHTML = `
            <div class="card">
                <h2>${this.t('rfc_title')}</h2>
                <p style="color:#555;">${this.t('rfc_intro')}</p>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:.3rem; background:#f9fafb; padding:1rem; border-radius:8px;">
                    ${FIELDS.map(([k, l]) => `<label style="display:flex; align-items:center; gap:.4rem;"><input type="checkbox" class="reqField" value="${k}" ${current.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}
                </div>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveRequiredFields()">${this.t('save_icon')}</button> <button class="btn-secondary" onclick="dashboard.showSettingsView()">${this.t('btn_back2')}</button></div>
                <div id="reqFieldsMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }
    async saveRequiredFields() {
        const fields = [...document.querySelectorAll('.reqField:checked')].map(cb => cb.value);
        try {
            const res = await fetch('/api/settings/required-user-fields', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ fields }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMessage(`✅ ${this.t('rfc_saved_pre')}${fields.length}${this.t('rfc_saved_post')}`, 'success', 'reqFieldsMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'reqFieldsMsg'); }
    }

    async showRatingCategoriesConfig() {
        const cc = document.getElementById('contentContainer');
        let cats = [];
        try { cats = (await (await fetch('/api/rating-categories', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).categories || []; } catch {}
        this._ratingCats = cats.slice();
        cc.innerHTML = `
            <div class="card" style="max-width:560px;">
                <h2>${this.t('set_rating_cats_btn')}</h2>
                <p style="color:#555;">${this.t('rcat_intro')}</p>
                <div id="ratingCatsList"></div>
                <div style="display:flex; gap:.5rem; margin-top:.7rem;">
                    <input id="newRatingCat" placeholder="${this.t('rcat_new_ph')}" style="flex:1;">
                    <button class="btn-secondary" onclick="dashboard.addRatingCat()">➕ ${this.t('btn_add')}</button>
                </div>
                <div style="margin-top:1rem;"><button class="btn-primary" onclick="dashboard.saveRatingCats()">${this.t('save_icon')}</button> <button class="btn-secondary" onclick="dashboard.showSettingsView()">${this.t('btn_back2')}</button></div>
                <div id="ratingCatsMsg" style="margin-top:.5rem;"></div>
            </div>`;
        this.renderRatingCats();
    }
    renderRatingCats() {
        document.getElementById('ratingCatsList').innerHTML = this._ratingCats.map((c, i) =>
            `<div style="display:flex; justify-content:space-between; align-items:center; padding:.4rem .6rem; background:#f9fafb; border-radius:5px; margin-bottom:.3rem;"><span>${this._esc(c)}</span><button class="btn-secondary" style="font-size:.8rem; background:#dc2626; color:#fff;" onclick="dashboard.removeRatingCat(${i})">✕</button></div>`
        ).join('') || `<p style="color:#888;">${this.t('rcat_none')}</p>`;
    }
    addRatingCat() {
        const inp = document.getElementById('newRatingCat'); const v = inp.value.trim();
        if (v && !this._ratingCats.includes(v)) { this._ratingCats.push(v); inp.value = ''; this.renderRatingCats(); }
    }
    removeRatingCat(i) { this._ratingCats.splice(i, 1); this.renderRatingCats(); }
    async saveRatingCats() {
        try {
            const res = await fetch('/api/rating-categories', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ categories: this._ratingCats }) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMessage('✅ ' + this.t('saved'), 'success', 'ratingCatsMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'ratingCatsMsg'); }
    }

    async showFieldVisibilityDefaults() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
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
                            <option value="public" ${val === 'public' ? 'selected' : ''}>${this.t('fv_public')}</option>
                            <option value="private" ${val === 'private' ? 'selected' : ''}>${this.t('fv_private')}</option>
                            <option value="medical" ${val === 'medical' ? 'selected' : ''}>🏥 רפואי</option>
                        </select>
                    </td>
                </tr>`;
            }).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('fvd_title')}</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0fdf4; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #059669;">
                        ${this.t('fvd_intro')}
                        ${this.t('fvd_legend')}
                    </p>
                    <form id="defaultFvForm">
                        <table style="width: 100%; border-collapse: collapse; background: #f9fafb; border-radius: 5px;">
                            <thead><tr style="background: #e5e7eb;">
                                <th style="padding: 0.5rem; text-align: right;">${this.t('field_word')}</th>
                                <th style="padding: 0.5rem; text-align: right;">${this.t('fvd_col_default')}</th>
                            </tr></thead>
                            <tbody>${rows}</tbody>
                        </table>
                        <div style="margin-top: 1rem;">
                            <button type="submit" class="btn-primary">${this.t('cdp_save')}</button>
                            <button type="button" class="btn-secondary" onclick="dashboard.showSettingsView()">${this.t('btn_cancel')}</button>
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
                    if (!saveResp.ok) throw new Error((await saveResp.json()).error || this.t('err_generic'));
                    this.showMessage(this.t('fvd_saved'), 'success', 'dfvMessage');
                } catch (err) { this.showMessage(err.message, 'error', 'dfvMessage'); }
            });
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    getCandidatePermissionsCatalog() {
        return [
            { key: 'fill_questionnaire',   label: this.t('cperm_fill_questionnaire') },
            { key: 'edit_questionnaire',   label: this.t('cperm_edit_questionnaire') },
            { key: 'edit_own_profile',     label: this.t('cperm_edit_own_profile') },
            { key: 'view_offers',          label: this.t('cperm_view_offers') },
            { key: 'respond_to_offers',    label: this.t('cperm_respond_to_offers') },
            { key: 'view_own_matches',     label: this.t('cperm_view_own_matches') },
            { key: 'view_recommendations', label: this.t('cperm_view_recommendations') },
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
                            <input type="text" id="candIdNumber" placeholder="${this.t('cand_id_ph')}" inputmode="numeric">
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
                            <input type="text" id="candCountry" value="${this.t('country_default')}">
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
                if (!response.ok) throw new Error(data.error || this.t('cand_create_err'));
                this.showMessage(this.t('cand_created'), 'success', 'addCandidateMessage');
                setTimeout(() => this.showCandidatesView(), 1500);
            } catch (error) {
                this.showMessage(error.message, 'error', 'addCandidateMessage');
            }
        });
    }

    async showCandidateDefaultPermissions() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
        const catalog = this.getCandidatePermissionsCatalog();

        try {
            const response = await fetch('/api/candidate-permissions/default', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error(this.t('err_load'));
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
                    <h2>${this.t('cdp_title')}</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0f4ff; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #667eea;">
                        ${this.t('cdp_intro')}
                    </p>
                    <form id="defaultPermsForm">
                        <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                            ${checkboxes}
                        </div>
                        <button type="submit" class="btn-primary">${this.t('cdp_save')}</button>
                        <button type="button" class="btn-secondary" onclick="dashboard.showCandidatesView()" style="margin-right: 0.5rem;">${this.t('btn_cancel')}</button>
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
                        throw new Error(err.error || this.t('err_save'));
                    }
                    this.showMessage(`${this.t('cdp_updated_pre')}${checked.length}${this.t('cdp_updated_post')}`, 'success', 'defaultPermsMessage');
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
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
        const isMainAdmin = auth.getUser().userType === 'main_admin';
        const canEdit = auth.hasPermission('add_candidate');

        try {
            const response = await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error(this.t('cand_not_found'));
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
                    ${isMainAdmin ? `<button class="btn-primary" onclick="dashboard.showFieldVisibilityOverride('${candidateId}')" style="margin-left: 0.5rem; background: #059669;">${this.t('cand_field_vis_btn')}</button>` : ''}
                    ${auth.hasPermission('upload_files') ? `<button class="btn-primary" onclick="dashboard.showCandidateFiles('${candidateId}')" style="margin-left: 0.5rem; background: #2563eb;">${this.t('cand_files_btn')}</button>` : ''}
                    ${auth.hasPermission('add_candidate') ? `<button class="btn-primary" onclick="dashboard.showCompanionsManager('${candidateId}')" style="margin-left: 0.5rem; background: #db2777;">${this.t('cand_companions_btn')}</button>` : ''}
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
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;

        try {
            const response = await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error(this.t('cand_not_found'));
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
                        throw new Error(err.error || this.t('err_update'));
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
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
        const catalog = this.getCandidatePermissionsCatalog();

        try {
            const response = await fetch(`/api/candidates/${candidateId}`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error(this.t('cand_not_found'));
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
                    <h2>${this.t('cpo_title_pre')}${c.personalDetails?.firstName || ''} ${c.personalDetails?.lastName || ''}</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0f4ff; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #764ba2;">
                        ${this.t('fv_current_pre')}<strong>${c.usesDefaultPermissions ? this.t('vis_default') : this.t('vis_custom')}</strong>.
                        ${this.t('cpo_intro')}
                    </p>
                    <form id="overrideForm">
                        <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem;">
                            ${checkboxes}
                        </div>
                        <button type="submit" class="btn-primary">${this.t('cpo_save')}</button>
                        ${!c.usesDefaultPermissions ? `<button type="button" class="btn-secondary" onclick="dashboard.resetCandidatePermissions('${candidateId}')" style="margin-right: 0.5rem; background:#f59e0b; color:#fff;">${this.t('reset_to_default')}</button>` : ''}
                        <button type="button" class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')" style="margin-right: 0.5rem;">${this.t('btn_cancel')}</button>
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
                        throw new Error(err.error || this.t('err_save'));
                    }
                    this.showMessage(this.t('cpo_saved'), 'success', 'overrideMessage');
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
                throw new Error(err.error || this.t('err_generic'));
            }
            this.showMessage(this.t('cpo_reset'), 'success', 'overrideMessage');
            setTimeout(() => this.showCandidateProfile(candidateId), 1500);
        } catch (error) {
            this.showMessage(error.message, 'error', 'overrideMessage');
        }
    }

    getFieldVisibilityCatalog() {
        return [
            { key: 'personalDetails.firstName', label: this.t('pf_firstName') },
            { key: 'personalDetails.lastName', label: this.t('pf_lastName') },
            { key: 'personalDetails.phone', label: this.t('phone') },
            { key: 'personalDetails.cellPhone', label: this.t('pf_cellPhone') },
            { key: 'personalDetails.email', label: this.t('email') },
            { key: 'personalDetails.birthDate', label: this.t('birth_date') },
            { key: 'personalDetails.fatherName', label: this.t('pf_fatherName') },
            { key: 'personalDetails.motherName', label: this.t('pf_motherName') },
            { key: 'personalDetails.motherMaidenName', label: this.t('pf_motherMaidenName') },
            { key: 'personalDetails.idNumber', label: this.t('id_number') },
            { key: 'personalDetails.idType', label: this.t('id_type_label') },
            { key: 'personalDetails.address', label: this.t('pf_address') },
            { key: 'personalDetails.city', label: this.t('pf_city') },
            { key: 'personalDetails.country', label: this.t('country') },
            { key: 'personalDetails.floor', label: this.t('pf_floor') },
            { key: 'personalDetails.entrance', label: this.t('pf_entrance') },
            { key: 'personalDetails.apartment', label: this.t('pf_apartment') },
            { key: 'personalDetails.zipCode', label: this.t('zip_code') },
            { key: 'personalDetails.notes', label: this.t('notes') },
        ];
    }

    async showCandidateFiles(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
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
                return l === 'public' ? this.t('fv_public') : l === 'medical' ? this.t('fv_medical') : this.t('fv_private');
            };
            const sizeLabel = (s) => s < 1024 ? s + 'B' : s < 1048576 ? (s/1024).toFixed(1) + 'KB' : (s/1048576).toFixed(1) + 'MB';

            const renderFileList = (fileList, title, icon) => {
                if (!fileList.length) return `<p style="color: #888;">${icon} ${this.t('cf_none_pre')}${title}</p>`;
                return `<h4>${icon} ${title} (${fileList.length})</h4>` + fileList.map(f => `
                    <div style="display: flex; align-items: center; gap: 0.75rem; padding: 0.5rem; background: #f9fafb; border-radius: 5px; margin-bottom: 0.5rem;">
                        ${f.mimeType?.startsWith('image/') ? `<img src="/api/files/${f.fileId}?token=${auth.getToken()}" style="width:60px; height:60px; object-fit:cover; border-radius:4px;" onerror="this.style.display='none'">` : `<div style="width:60px; height:60px; background:#e5e7eb; border-radius:4px; display:flex; align-items:center; justify-content:center; font-size:1.5rem;">📄</div>`}
                        <div style="flex:1;">
                            <div><strong>${f.originalName || f.filename}</strong></div>
                            <div style="font-size:0.8rem; color:#888;">${sizeLabel(f.size)} | ${visLabel(f.visibility)} | ${new Date(f.uploadedAt).toLocaleDateString(this._locale())}</div>
                        </div>
                        <div style="display:flex; gap:0.3rem;">
                            <a href="/api/files/${f.fileId}?token=${auth.getToken()}" target="_blank" class="btn-secondary" style="padding:0.3rem 0.6rem; font-size:0.8rem;">${this.t('cf_view')}</a>
                            ${canManage ? `<button class="btn-secondary" onclick="dashboard.editFileVisibility('${f.fileId}', '${candidateId}')" style="padding:0.3rem 0.6rem; font-size:0.8rem;">⚙️</button>` : ''}
                            ${canManage ? `<button class="btn-secondary" onclick="dashboard.deleteFile('${f.fileId}', '${candidateId}')" style="padding:0.3rem 0.6rem; font-size:0.8rem; background:#ef4444; color:white;">🗑️</button>` : ''}
                        </div>
                    </div>
                `).join('');
            };

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('cf_title_pre')}${cName}</h2>

                    ${auth.hasPermission('upload_files') ? `
                    <div style="background: #f0f4ff; padding: 1rem; border-radius: 5px; margin-bottom: 1.5rem; border: 2px dashed #667eea;">
                        <h4>${this.t('cf_upload_new')}</h4>
                        <form id="uploadForm" enctype="multipart/form-data" style="display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: flex-end;">
                            <div>
                                <label style="font-size:0.85rem;">${this.t('cf_file')}</label>
                                <input type="file" id="fileInput" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.rtf" required style="padding:0.4rem;">
                            </div>
                            <div>
                                <label style="font-size:0.85rem;">${this.t('comm_kind')}</label>
                                <select id="fileType" style="padding:0.4rem;">
                                    <option value="photo">${this.t('cf_photo')}</option>
                                    <option value="document">${this.t('cf_document')}</option>
                                    <option value="medical">${this.t('fv_medical')}</option>
                                </select>
                            </div>
                            <div>
                                <label style="font-size:0.85rem;">${this.t('vis_word')}</label>
                                <select id="fileVisibility" style="padding:0.4rem;">
                                    <option value="public">${this.t('fv_public')}</option>
                                    <option value="private" selected>${this.t('fv_private')}</option>
                                    <option value="medical">${this.t('fv_medical')}</option>
                                </select>
                            </div>
                            <button type="submit" class="btn-primary" style="padding:0.5rem 1rem;">${this.t('cf_upload_btn')}</button>
                        </form>
                        <div id="uploadMessage" style="margin-top:0.5rem;"></div>
                        <div id="uploadProgress" style="display:none; margin-top:0.5rem;">
                            <div style="background:#e5e7eb; border-radius:5px; overflow:hidden; height:6px;">
                                <div id="uploadBar" style="background:#667eea; height:100%; width:0%; transition:width 0.3s;"></div>
                            </div>
                        </div>
                    </div>` : ''}

                    <div style="margin-bottom: 1.5rem;">${renderFileList(photos, this.t('cf_photos'), '📷')}</div>
                    <div style="margin-bottom: 1.5rem;">${renderFileList(documents, this.t('cf_documents'), '📄')}</div>
                    <div style="margin-bottom: 1.5rem;">${renderFileList(medical, this.t('cf_medical_docs'), '🏥')}</div>

                    <button class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')">${this.t('cf_back_profile')}</button>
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
                        if (!resp.ok) throw new Error((await resp.json()).error || this.t('err_generic'));
                        this.showMessage(this.t('cf_uploaded'), 'success', 'uploadMessage');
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
        if (!confirm(this.t('cf_delete_confirm'))) return;
        try {
            const resp = await fetch(`/api/files/${fileId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!resp.ok) throw new Error((await resp.json()).error || this.t('err_generic'));
            this.showCandidateFiles(candidateId);
        } catch (err) { alert(err.message); }
    }

    async editFileVisibility(fileId, candidateId) {
        const newLevel = prompt(this.t('cf_vis_prompt'), 'private');
        if (!newLevel || !['public', 'private', 'medical'].includes(newLevel)) return;
        try {
            const resp = await fetch(`/api/files/${fileId}/visibility`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ level: newLevel })
            });
            if (!resp.ok) throw new Error((await resp.json()).error || this.t('err_generic'));
            this.showCandidateFiles(candidateId);
        } catch (err) { alert(err.message); }
    }

    async showFieldVisibilityOverride(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
        const catalog = this.getFieldVisibilityCatalog();

        try {
            const response = await fetch(`/api/candidates/${candidateId}/field-visibility`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!response.ok) throw new Error(this.t('err_load'));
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
                            <option value="public" ${val === 'public' ? 'selected' : ''}>${this.t('fv_public')}</option>
                            <option value="private" ${val === 'private' ? 'selected' : ''}>${this.t('fv_private')}</option>
                            <option value="medical" ${val === 'medical' ? 'selected' : ''}>${this.t('fv_medical')}</option>
                        </select>
                    </td>
                    <td style="padding: 0.5rem; color: #888; font-size: 0.85rem;">${isOverridden ? this.t('vis_overridden') : this.t('vis_default')}</td>
                </tr>`;
            }).join('');

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('fvo_title_pre')}${cName}</h2>
                    <p style="color: #555; margin-bottom: 1rem; background: #f0fdf4; padding: 0.75rem; border-radius: 5px; border-right: 4px solid #059669;">
                        ${this.t('fv_current_pre')}<strong>${usesDefaults ? this.t('vis_default') : this.t('vis_custom')}</strong>.
                        ${this.t('fvd_legend')}
                    </p>
                    <form id="fieldVisForm">
                        <table style="width: 100%; border-collapse: collapse; background: #f9fafb; border-radius: 5px;">
                            <thead><tr style="background: #e5e7eb;">
                                <th style="padding: 0.5rem; text-align: right;">${this.t('field_word')}</th>
                                <th style="padding: 0.5rem; text-align: right;">${this.t('vis_word')}</th>
                                <th style="padding: 0.5rem; text-align: right;">${this.t('state_word')}</th>
                            </tr></thead>
                            <tbody>${rows}</tbody>
                        </table>
                        <div style="margin-top: 1rem;">
                            <button type="submit" class="btn-primary">${this.t('fvo_save')}</button>
                            ${!usesDefaults ? `<button type="button" class="btn-secondary" onclick="dashboard.resetFieldVisibility('${candidateId}')" style="margin-right: 0.5rem; background:#f59e0b; color:#fff;">${this.t('reset_to_default')}</button>` : ''}
                            <button type="button" class="btn-secondary" onclick="dashboard.showCandidateProfile('${candidateId}')">${this.t('btn_cancel')}</button>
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
                    if (!saveResp.ok) throw new Error((await saveResp.json()).error || this.t('err_generic'));
                    this.showMessage(this.t('fvo_saved'), 'success', 'fvMessage');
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
            if (!resp.ok) throw new Error((await resp.json()).error || this.t('err_generic'));
            this.showMessage(this.t('fvo_reset'), 'success', 'fvMessage');
            setTimeout(() => this.showCandidateProfile(candidateId), 1500);
        } catch (err) { this.showMessage(err.message, 'error', 'fvMessage'); }
    }

    async showRelativesManager(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;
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
        results.innerHTML = this.t('rel_searching');
        try {
            const r = await fetch(`/api/candidates/${candidateId}/relatives/search`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ firstName, lastName, gender })
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));

            let html = `<p style="margin-bottom:0.5rem;"><strong>${d.count} ${this.t('rel_results')}.</strong></p>`;
            if (d.count) {
                html += d.results.map(p => `
                    <div style="border:1px solid #e0e0e0; border-radius:5px; padding:0.75rem; margin-bottom:0.5rem;">
                        <strong>${p.firstName} ${p.lastName}</strong> ${p.phone ? '· ' + p.phone : ''}<br>
                        <small style="color:#666;">${this.t('rel_father_abbr')}: ${p.fatherName || '-'} · ${this.t('rel_mother_abbr')}: ${p.motherName || '-'} ${p.address ? '· ' + p.address : ''}</small><br>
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
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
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
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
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
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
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

            if (!response.ok) throw new Error(this.t('err_load'));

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
            <h3>${this.t('cs_filter_by_status')}</h3>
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
        container.innerHTML = `<p>${this.t('loading_short')}</p>`;

        try {
            const response = await fetch(`/api/candidates/by-status/${status}`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            const data = await response.json();
            const candidates = data.candidates || [];

            if (!candidates.length) {
                container.innerHTML = `<p>${this.t('cs_none_status_pre')}${this.getStatusLabel(status)}</p>`;
                return;
            }

            let html = `
                <h4>${this.getStatusLabel(status)} (${candidates.length})</h4>
                <table class="users-table" style="width: 100%; margin-top: 1rem;">
                    <thead>
                        <tr>
                            <th>ID</th>
                            <th>${this.t('actions_word')}</th>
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
                                ${this.t('cs_change_status')}
                            </button>
                            <button class="btn-secondary" style="padding: 0.5rem 1rem; font-size: 0.9rem;"
                                onclick="dashboard.showCandidateHistory('${c.candidateId}')">
                                ${this.t('hist_btn')}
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
                <h2>${this.t('nav_archive')}</h2>
                <p style="color: #666; margin-bottom: 1.5rem;">${this.t('arch_intro')}</p>

                <div id="statusOverview" style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.75rem; margin-bottom: 2rem;">
                    <p>${this.t('arch_loading_counts')}</p>
                </div>

                <h3 style="margin-bottom: 1rem;">${this.t('cs_filter_by_status')}</h3>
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
            if (overview) overview.innerHTML = `<p style="color: red;">❌ ${this.t('arch_counts_err_pre')}${error.message}</p>`;
        }
    }

    async showCandidateHistory(candidateId) {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('hist_loading')}</p>`;

        try {
            const response = await fetch(`/api/candidates/${candidateId}/history`, {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });

            if (!response.ok) throw new Error(this.t('hist_load_err'));

            const history = await response.json();

            let html = `
                <div class="card">
                    <h2>${this.t('hist_title')}</h2>
                    <p style="color: #666; margin-bottom: 1.5rem;">${this.t('hist_candidate_pre')}${candidateId.substring(0, 12)}...</p>
            `;

            if (!history.length) {
                html += `<p>${this.t('hist_none')}</p>`;
            } else {
                html += `
                    <table class="users-table" style="width: 100%;">
                        <thead>
                            <tr>
                                <th>${this.t('hist_col_from')}</th>
                                <th>${this.t('hist_col_to')}</th>
                                <th>${this.t('reason_word')}</th>
                                <th>${this.t('notes')}</th>
                                <th>${this.t('hist_col_date')}</th>
                            </tr>
                        </thead>
                        <tbody>
                `;
                history.slice().reverse().forEach(h => {
                    const date = h.changedAt ? new Date(h.changedAt).toLocaleString(this._locale()) : '-';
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
                    <button class="btn-secondary" onclick="dashboard.showArchiveView()" style="margin-top: 1.5rem;">${this.t('btn_back')}</button>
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
                <h2>${this.t('sc_title')}</h2>
                <p style="margin-bottom: 1rem; color: #666;">${this.t('hist_candidate_pre')}${candidateId.substring(0, 12)}...</p>
                <form id="statusChangeForm">
                    <div class="form-group">
                        <label>${this.t('sc_new_status')}</label>
                        <select id="newStatus" required>
                            <option value="">${this.t('sc_pick_status')}</option>
                            ${statuses.map(s => `<option value="${s}">${this.getStatusLabel(s)}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>${this.t('reason_word')}:</label>
                        <input type="text" id="reason" placeholder="${this.t('sc_reason_ph')}">
                    </div>
                    <div class="form-group">
                        <label>${this.t('notes')}:</label>
                        <textarea id="notes" placeholder="${this.t('sc_notes_ph')}" rows="3"></textarea>
                    </div>
                    <button type="submit" class="btn-primary">${this.t('sc_submit')}</button>
                    <button type="button" class="btn-secondary" onclick="dashboard.showCandidatesView()" style="margin-right: 0.5rem;">${this.t('btn_cancel')}</button>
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

                this.showMessage(this.t('sc_updated'), 'success', 'statusMessage');
                setTimeout(() => this.showCandidatesView(), 1500);
            } catch (error) {
                this.showMessage(`❌ ${error.message}`, 'error', 'statusMessage');
            }
        });
    }

    getStatusLabel(status) {
        if (typeof i18n !== 'undefined') {
            const k = 'st_' + status;
            const v = i18n.t(k);
            if (v !== k) return v;
        }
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
        contentContainer.innerHTML = `<p>${this.t('stat_loading')}</p>`;

        try {
            const response = await fetch('/api/statistics/detailed', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (!response.ok) throw new Error(this.t('stat_load_err'));

            const stats = await response.json();

            let html = `
                <div class="card">
                    <h2>${this.t('stat_title')}</h2>
                    <hr style="margin: 1rem 0;">

                    <h3>${this.t('nav_candidates')}</h3>
                    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-bottom: 2rem;">
                        <div style="background: #f0f4ff; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #667eea;">${stats.candidates.total}</div>
                            <div style="color: #666; margin-top: 0.5rem;">${this.t('stat_total_candidates')}</div>
                        </div>
                        <div style="background: #d1fae5; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #10b981;">${stats.candidates.withQuestionnaire}</div>
                            <div style="color: #666; margin-top: 0.5rem;">${this.t('stat_completed_q')}</div>
                        </div>
                        <div style="background: #fed7aa; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #f59e0b;">${stats.candidates.completionRate}%</div>
                            <div style="color: #666; margin-top: 0.5rem;">${this.t('stat_completion_rate')}</div>
                        </div>
                    </div>

                    <h3>${this.t('nav_matches')}</h3>
                    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-bottom: 2rem;">
                        <div style="background: #f3e8ff; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #a855f7;">${stats.matches.total}</div>
                            <div style="color: #666; margin-top: 0.5rem;">${this.t('stat_total_matches')}</div>
                        </div>
                        <div style="background: #fee2e2; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #ef4444;">${stats.matches.highQuality}</div>
                            <div style="color: #666; margin-top: 0.5rem;">${this.t('stat_high_quality')}</div>
                        </div>
                        <div style="background: #e0e7ff; padding: 1rem; border-radius: 5px; text-align: center;">
                            <div style="font-size: 2rem; font-weight: bold; color: #6366f1;">${stats.matches.averagePercentage}%</div>
                            <div style="color: #666; margin-top: 0.5rem;">${this.t('stat_avg_match')}</div>
                        </div>
                    </div>

                    <h3>${this.t('stat_status_dist')}</h3>
                    <table class="users-table" style="width: 100%; margin-bottom: 2rem;">
                        <thead>
                            <tr>
                                <th>${this.t('status_word')}</th>
                                <th>${this.t('stat_count')}</th>
                                <th>${this.t('stat_percent')}</th>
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

                    <h3>${this.t('nav_users')}</h3>
                    <div style="background: #f9fafb; padding: 1rem; border-radius: 5px; margin-bottom: 1rem;">
                        <p><strong>${this.t('stat_total_users')}:</strong> ${stats.users.total}</p>
                        ${Object.entries(stats.users.byType).map(([type, count]) => `
                            <p style="margin: 0.5rem 0;">• ${this.getUserTypeLabel(type)}: ${count}</p>
                        `).join('')}
                    </div>

                    <p style="margin-top: 1rem; color: #999; font-size: 0.9rem;">
                        ${this.t('stat_last_update')}${new Date(stats.timestamp).toLocaleString(this._locale())}
                    </p>
                </div>
            `;

            contentContainer.innerHTML = html;
        } catch (error) {
            contentContainer.innerHTML = `<p style="color: red;">❌ ${error.message}</p>`;
        }
    }

    // ===== Wording editor (admin "edit mode" for UI text) =====
    showUiTextManager() {
        const T = (k) => this.t(k);
        const lang = (typeof i18n !== 'undefined') ? i18n.lang : 'he';
        const keys = (typeof i18n !== 'undefined') ? i18n.allKeys() : [];
        const esc = (s) => this._esc(s).replace(/"/g, '&quot;');

        const rows = keys.map(k => {
            const he = i18n.baseText('he', k);
            const cur = i18n.effective(lang, k);
            const search = (k + ' ' + he + ' ' + cur).toLowerCase();
            return `
                <div class="uitext-row" data-search="${esc(search)}" style="display:grid; grid-template-columns:1fr 1fr; gap:.6rem; align-items:center; padding:.45rem .3rem; border-bottom:1px solid #f0f0f0;">
                    <div style="color:#555; font-size:.9rem;">${this._esc(he) || `<span style="color:#bbb;">(${k})</span>`}</div>
                    <input type="text" class="uitext-input" data-key="${esc(k)}" value="${esc(cur)}" dir="auto" style="width:100%; padding:.35rem .5rem;">
                </div>`;
        }).join('');

        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${T('nav_ui_text')}</h2>
                <p style="color:#555;">${T('uitext_intro')}</p>
                <input type="text" id="uitextSearch" placeholder="${T('uitext_search_ph')}" style="width:100%; padding:.5rem; margin:.5rem 0;">
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:.6rem; font-weight:700; color:#764ba2; padding:.3rem; border-bottom:2px solid #eee;">
                    <div>${T('uitext_reference')}</div><div>${T('uitext_current_lang')} (${i18n.langName(lang)})</div>
                </div>
                <div id="uitextList" style="max-height:60vh; overflow:auto;">${rows}</div>
                <p id="uitextCount" style="color:#888; font-size:.85rem; margin:.4rem 0;">${T('uitext_count_pre')}${keys.length}${T('uitext_count_post')}</p>
                <button class="btn-primary" onclick="dashboard.saveUiText()">${T('uitext_save')}</button>
                <div id="uitextMsg" style="margin-top:.5rem;"></div>
            </div>`;

        const search = document.getElementById('uitextSearch');
        search.addEventListener('input', () => {
            const q = search.value.trim().toLowerCase();
            let shown = 0;
            document.querySelectorAll('#uitextList .uitext-row').forEach(row => {
                const match = !q || row.dataset.search.includes(q);
                row.style.display = match ? '' : 'none';
                if (match) shown++;
            });
            document.getElementById('uitextCount').textContent = `${T('uitext_count_pre')}${shown}${T('uitext_count_post')}`;
        });
    }

    async saveUiText() {
        const lang = (typeof i18n !== 'undefined') ? i18n.lang : 'he';
        // Start from existing overrides so other languages are preserved.
        const overrides = JSON.parse(JSON.stringify(i18n.overrides || {}));
        const forLang = {};
        document.querySelectorAll('#uitextList .uitext-input').forEach(inp => {
            const key = inp.dataset.key;
            const val = inp.value;
            const base = i18n.baseText(lang, key);
            // Store an override only when the admin changed the text; empty / equal-to-default = revert.
            if (val !== '' && val !== base) forLang[key] = val;
        });
        overrides[lang] = forLang;
        try {
            const res = await fetch('/api/ui-overrides', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` },
                body: JSON.stringify({ overrides })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_save'));
            i18n.overrides = data.overrides || overrides;
            this.showMessage(this.t('uitext_saved'), 'success', 'uitextMsg');
            // Re-render chrome so changes show immediately.
            this.setupUI(); this.buildNavigation();
        } catch (e) { this.showMessage(e.message, 'error', 'uitextMsg'); }
    }

    // ===== In-context wording edit mode (click any on-screen text to fix it) =====
    toggleWordingEdit() {
        this.wordingEdit = !this.wordingEdit;
        document.body.classList.toggle('wording-edit', this.wordingEdit);
        const eb = document.getElementById('wordingEditBtn');
        if (eb) { eb.textContent = this.wordingEdit ? this.t('em_on') : this.t('em_toggle'); eb.style.background = this.wordingEdit ? '#764ba2' : ''; eb.style.color = this.wordingEdit ? '#fff' : ''; }
        // one-time hover style
        if (this.wordingEdit && !document.getElementById('wordingEditStyle')) {
            const st = document.createElement('style');
            st.id = 'wordingEditStyle';
            st.textContent = 'body.wording-edit #contentContainer *:hover{outline:1px dashed #764ba2; cursor:pointer;}';
            document.head.appendChild(st);
        }
        // delegated click handler (bound once, gated by this.wordingEdit)
        if (!this._wordingHandler) {
            this._wordingHandler = (e) => {
                if (!this.wordingEdit) return;
                const txt = (e.target.textContent || '').trim();
                if (!txt || txt.length > 200) return;
                const lang = i18n.lang;
                const map = {};
                i18n.allKeys().forEach(k => { const v = i18n.effective(lang, k); if (v && map[v] === undefined) map[v] = k; });
                const key = map[txt];
                if (!key) return;                 // not a directly-editable label — ignore
                e.preventDefault(); e.stopPropagation();
                this._openWordingPopup(key, e.clientX, e.clientY);
            };
            const cc = document.getElementById('contentContainer');
            if (cc) cc.addEventListener('click', this._wordingHandler, true);
        }
        if (!this.wordingEdit) this._closeWordingPopup();
    }

    _closeWordingPopup() { const p = document.getElementById('wordingPopup'); if (p) p.remove(); }

    _openWordingPopup(key, x, y) {
        this._closeWordingPopup();
        const lang = i18n.lang;
        const cur = i18n.effective(lang, key);
        const pop = document.createElement('div');
        pop.id = 'wordingPopup';
        pop.style.cssText = 'position:fixed; z-index:99999; background:#fff; border:2px solid #764ba2; border-radius:8px; padding:.6rem; box-shadow:0 8px 24px rgba(0,0,0,.25); width:min(420px,92vw);';
        pop.style.top = Math.min((y || 80) + 8, window.innerHeight - 150) + 'px';
        pop.style.insetInlineStart = Math.min(Math.max((x || 40) - 200, 8), window.innerWidth - 8) + 'px';
        pop.innerHTML = `
            <div style="font-size:.72rem; color:#999; margin-bottom:.3rem;">${this._esc(key)} · ${i18n.langName(lang)}</div>
            <input id="wordingInput" dir="auto" style="width:100%; padding:.45rem; box-sizing:border-box;" value="${this._esc(cur).replace(/"/g, '&quot;')}">
            <div style="display:flex; gap:.4rem; margin-top:.45rem; justify-content:flex-end;">
                <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard._closeWordingPopup()">${this.t('btn_cancel')}</button>
                <button class="btn-primary" style="font-size:.8rem;" onclick="dashboard.saveWordingInline('${this._esc(key).replace(/'/g, "\\'")}')">${this.t('save_word')}</button>
            </div>`;
        document.body.appendChild(pop);
        const inp = document.getElementById('wordingInput');
        inp.focus(); inp.select();
        inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') this.saveWordingInline(key); if (ev.key === 'Escape') this._closeWordingPopup(); });
    }

    async saveWordingInline(key) {
        const val = document.getElementById('wordingInput').value;
        const lang = i18n.lang;
        const overrides = JSON.parse(JSON.stringify(i18n.overrides || {}));
        overrides[lang] = overrides[lang] || {};
        const base = i18n.baseText(lang, key);
        if (val !== '' && val !== base) overrides[lang][key] = val; else delete overrides[lang][key];
        try {
            const res = await fetch('/api/ui-overrides', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ overrides }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_save'));
            i18n.overrides = data.overrides || overrides;
            this._closeWordingPopup();
            // re-render chrome + current view so the change shows immediately
            this.setupUI(); this.buildNavigation(); this.switchView(this.currentView || 'home');
        } catch (e) { alert('❌ ' + e.message); }
    }

    // ===== Field manager (part 2: edit the profile-field schema) =====
    async showFieldManager() {
        if (!this.profileFields) await this.loadProfileFields();
        this._fieldDraft = JSON.parse(JSON.stringify(this.profileFields || []));
        this._renderFieldManager();
    }

    _fmTypeOptions(cur) {
        return ['text', 'tel', 'date', 'number', 'select'].map(t => `<option value="${t}" ${cur === t ? 'selected' : ''}>${this.t('ft_' + t)}</option>`).join('');
    }

    _renderFieldManager() {
        const T = (k) => this.t(k);
        const d = this._fieldDraft || [];
        const grid = 'display:grid; grid-template-columns:auto 1.5fr .9fr .9fr auto auto; gap:.4rem; align-items:center;';
        const rows = d.map((f, i) => {
            const labelCell = f.protected
                ? `<span>${this._esc(this._pfLabel(f))}</span>`
                : `<input type="text" value="${this._esc(f.label || '').replace(/"/g, '&quot;')}" onchange="dashboard.fmSet(${i},'label',this.value)" style="width:100%;">`;
            const optsCell = (f.type === 'select' && !f.protected)
                ? `<div style="margin-top:.25rem;"><input type="text" placeholder="${T('fm_options')}" value="${this._esc((f.options || []).join(', ')).replace(/"/g, '&quot;')}" onchange="dashboard.fmSet(${i},'options',this.value)" style="width:100%; font-size:.85rem;"></div>`
                : '';
            return `<div style="${grid} padding:.4rem .2rem; border-bottom:1px solid #f0f0f0;">
                <div style="display:flex; flex-direction:column; gap:.15rem;">
                    <button class="btn-secondary" style="font-size:.7rem; padding:.05rem .4rem;" onclick="dashboard.fmMove(${i},-1)">▲</button>
                    <button class="btn-secondary" style="font-size:.7rem; padding:.05rem .4rem;" onclick="dashboard.fmMove(${i},1)">▼</button>
                </div>
                <div>${labelCell} <small style="color:#bbb;">${this._esc(f.key)}</small>${optsCell}</div>
                <select onchange="dashboard.fmSetType(${i},this.value)" ${f.protected ? 'disabled' : ''}>${this._fmTypeOptions(f.type)}</select>
                <input type="text" value="${this._esc(f.group || '').replace(/"/g, '&quot;')}" onchange="dashboard.fmSet(${i},'group',this.value)" title="${T('fm_group')}">
                <label style="display:flex; align-items:center; gap:.2rem; font-size:.8rem;"><input type="checkbox" ${f.required ? 'checked' : ''} onchange="dashboard.fmSet(${i},'required',this.checked)"> ${T('fm_required')}</label>
                ${f.protected ? '<span title="core">🔒</span>' : `<button class="btn-secondary" style="background:#dc2626; color:#fff; font-size:.8rem;" onclick="dashboard.fmDelete(${i})">🗑️</button>`}
            </div>`;
        }).join('');
        document.getElementById('contentContainer').innerHTML = `
            <div class="card">
                <h2>${T('nav_field_manager')}</h2>
                <p style="color:#555;">${T('fm_intro')}</p>
                <div style="${grid} font-weight:700; color:#764ba2; padding:.2rem; border-bottom:2px solid #eee;">
                    <div></div><div>${T('fm_new_label')}</div><div>${T('fm_type')}</div><div>${T('fm_group')}</div><div>${T('fm_required')}</div><div></div>
                </div>
                <div>${rows}</div>
                <div style="background:#f0f9ff; border:1px solid #bae6fd; padding:1rem; border-radius:8px; margin:1rem 0;">
                    <h3 style="margin-top:0;">${T('fm_add_title')}</h3>
                    <div style="display:flex; gap:.5rem; flex-wrap:wrap; align-items:end;">
                        <div><label style="font-size:.85rem;">${T('fm_new_key')}</label><input id="fmNewKey" placeholder="hobby" style="direction:ltr;"></div>
                        <div><label style="font-size:.85rem;">${T('fm_new_label')}</label><input id="fmNewLabel"></div>
                        <div><label style="font-size:.85rem;">${T('fm_type')}</label><select id="fmNewType">${this._fmTypeOptions('text')}</select></div>
                        <div><label style="font-size:.85rem;">${T('fm_group')}</label><input id="fmNewGroup" value="custom"></div>
                        <button class="btn-secondary" onclick="dashboard.fmAddField()">${T('fm_add_btn')}</button>
                    </div>
                </div>
                <button class="btn-primary" onclick="dashboard.fmSave()">${T('fm_save')}</button>
                <div id="fmMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }

    fmMove(i, dir) { const d = this._fieldDraft, j = i + dir; if (j < 0 || j >= d.length) return;[d[i], d[j]] = [d[j], d[i]]; this._renderFieldManager(); }
    fmSet(i, prop, value) {
        const f = this._fieldDraft[i]; if (!f) return;
        if (prop === 'options') f.options = String(value).split(',').map(s => s.trim()).filter(Boolean);
        else f[prop] = value;
    }
    fmSetType(i, value) { const f = this._fieldDraft[i]; if (!f || f.protected) return; f.type = value; if (value === 'select' && !Array.isArray(f.options)) f.options = []; this._renderFieldManager(); }
    fmDelete(i) { const f = this._fieldDraft[i]; if (!f || f.protected) return; this._fieldDraft.splice(i, 1); this._renderFieldManager(); }
    fmAddField() {
        const key = (document.getElementById('fmNewKey').value || '').trim();
        const label = (document.getElementById('fmNewLabel').value || '').trim();
        const type = document.getElementById('fmNewType').value;
        const group = (document.getElementById('fmNewGroup').value || 'custom').trim() || 'custom';
        if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) { this.showMessage(this.t('fm_key_invalid'), 'error', 'fmMsg'); return; }
        if ((this._fieldDraft || []).some(f => f.key === key)) { this.showMessage(this.t('fm_key_exists'), 'error', 'fmMsg'); return; }
        const nf = { key, label: label || key, type, group, required: false, protected: false };
        if (type === 'select') nf.options = [];
        this._fieldDraft.push(nf);
        this._renderFieldManager();
    }
    async fmSave() {
        try {
            const res = await fetch('/api/profile-fields', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ fields: this._fieldDraft }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_save'));
            this.profileFields = data.fields || this._fieldDraft;
            this._fieldDraft = JSON.parse(JSON.stringify(this.profileFields));
            this.showMessage(this.t('fm_saved'), 'success', 'fmMsg');
            this._renderFieldManager();
        } catch (e) { this.showMessage(e.message, 'error', 'fmMsg'); }
    }

    async showMyCandidateProfile() {
        const contentContainer = document.getElementById('contentContainer');
        contentContainer.innerHTML = `<p>${this.t('mcp_loading')}</p>`;
        try {
            const resp = await fetch('/api/candidates/me', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (!resp.ok) {
                const err = await resp.json();
                if (resp.status === 404) {
                    contentContainer.innerHTML = `
                        <div class="card">
                            <h2>${this.t('mcp_title')}</h2>
                            <p style="color:#888;">${this.t('mcp_no_profile')}</p>
                        </div>`;
                } else {
                    throw new Error(err.error || this.t('err_generic'));
                }
                return;
            }
            const c = await resp.json();
            const d = c.personalDetails || {};
            const hasQ = !!(c.questionnaire && c.questionnaire.completedAt);

            contentContainer.innerHTML = `
                <div class="card">
                    <h2>${this.t('mcp_title')}</h2>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.75rem; background:#f9fafb; padding:1rem; border-radius:5px; margin-bottom:1.5rem;">
                        <p><strong>${this.t('name_word')}:</strong> ${d.firstName || ''} ${d.lastName || ''}</p>
                        <p><strong>${this.t('phone')}:</strong> ${d.phone || '-'}</p>
                        <p><strong>${this.t('pf_cellPhone')}:</strong> ${d.cellPhone || '-'}</p>
                        <p><strong>${this.t('email')}:</strong> ${d.email || '-'}</p>
                        <p><strong>${this.t('birth_date')}:</strong> ${d.birthDate || '-'}</p>
                        <p><strong>${this.t('pf_city')}:</strong> ${d.city || '-'}</p>
                    </div>
                    <div style="background:${hasQ ? '#d1fae5' : '#fef3c7'}; padding:1rem; border-radius:5px; margin-bottom:1.5rem; border-right:4px solid ${hasQ ? '#10b981' : '#f59e0b'};">
                        <strong>${this.t('part_questionnaire')}:</strong> ${hasQ ? `${this.t('mcp_q_done_pre')}${new Date(c.questionnaire.completedAt).toLocaleDateString(this._locale())}` : this.t('mcp_q_not_done')}
                    </div>
                    <button class="btn-primary" onclick="dashboard.switchView('questionnaire')">${this.t('mcp_to_q')}</button>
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
                <h2>${this.t('ql_title')}</h2>
                <p style="margin-bottom:1.5rem; color:#555;">${this.t('ql_intro')}</p>
                <div style="background:#f0f4ff; padding:1.5rem; border-radius:8px; border-right:4px solid #667eea; margin-bottom:1.5rem;">
                    <p style="margin:0 0 0.5rem;"><strong>${this.t('ql_time')}</strong> ${this.t('ql_time_val')}</p>
                    <p style="margin:0 0 0.5rem;"><strong>${this.t('ql_autosave')}</strong> ${this.t('ql_autosave_val')}</p>
                    <p style="margin:0;"><strong>${this.t('ql_resume')}</strong> ${this.t('ql_resume_val')}</p>
                </div>
                <a href="/questionnaire.html" class="btn-primary" style="display:inline-block; text-decoration:none;">${this.t('ql_open')}</a>
            </div>
        `;
    }

    // ===== Offers hub: "my offers" + (for send_offers holders) "manage offers"
    // as inner tabs of one screen. The old separate menu items were merged. =====
    async showOffersView() { await this._ohPaint('mine'); }
    async showOfferManager() { await this._ohPaint('mgr'); }

    async _ohPaint(tab) {
        const cc = document.getElementById('contentContainer');
        const T = (k) => this.t(k);
        const canMgr = auth.getUser().userType === 'main_admin' || auth.hasPermission('send_offers');
        const cur = (tab === 'mgr' && canMgr) ? 'mgr' : 'mine';
        const tabBtn = (id, label) => `<button onclick="dashboard._ohPaint('${id}')" style="padding:.5rem 1.1rem; border:none; border-bottom:3px solid ${cur === id ? '#764ba2' : 'transparent'}; background:none; cursor:pointer; font-weight:${cur === id ? '700' : '400'}; font-size:.95rem;">${label}</button>`;
        cc.innerHTML = `
            <div class="card">
                <h2>${T('off_title')}</h2>
                ${canMgr ? `<div style="display:flex; gap:.3rem; border-bottom:1px solid #e5e7eb; margin-bottom:1rem; flex-wrap:wrap;">${tabBtn('mine', '💌 ' + T('oh_tab_mine'))}${tabBtn('mgr', '🛠️ ' + T('oh_tab_mgr'))}</div>` : ''}
                <div id="offersHubBody"><p>${T('loading_short')}</p></div>
            </div>`;
        if (cur === 'mgr') await this._renderOfferManager(); else await this._renderMyOffers();
    }

    // "my offers" tab — all my offers, limited view of the other side, status +
    // history, request-status-change control, and offers awaiting my approval
    async _renderMyOffers() {
        const el = document.getElementById('offersHubBody');
        if (!el) return;
        const T = (k) => this.t(k);
        const H = { 'Authorization': `Bearer ${auth.getToken()}` };
        let mine = { offers: [], statuses: [] }, toApprove = { offers: [] };
        try {
            const [r1, r2] = await Promise.all([
                fetch('/api/offers/me', { headers: H }),
                fetch('/api/offers/pending-approval', { headers: H }),
            ]);
            if (r1.ok) mine = await r1.json();
            if (r2.ok) toApprove = await r2.json();
        } catch (err) {
            el.innerHTML = `<p style="color:red;">❌ ${err.message}</p>`;
            return;
        }
        this._offerStatuses = mine.statuses || this._offerStatuses || [];
        const myOffers = mine.offers || [];
        const pending = toApprove.offers || [];
        if (!myOffers.length && !pending.length) {
            el.innerHTML = `<p style="color:#888; margin-top:1rem;">${T('off_none')}</p>`;
            return;
        }
        const approveSection = pending.length ? `
            <h3 style="color:#92400e; border-bottom:1px solid #fde68a;">⏳ ${T('off_to_approve_title')} (${pending.length})</h3>
            ${pending.map(o => this._offerApprovalCardHtml(o)).join('')}` : '';
        const mySection = myOffers.length ? `
            <h3 style="color:#764ba2; border-bottom:1px solid #eee; ${pending.length ? 'margin-top:1.5rem;' : ''}">${T('off_my_title')} (${myOffers.length})</h3>
            ${myOffers.map(o => this._offerCardHtml(o)).join('')}` : '';
        el.innerHTML = `<div style="margin-top:.5rem;">${approveSection}${mySection}</div>`;
    }

    _offerApprovalCardHtml(o, ctx) {
        const esc = (s) => this._esc(s);
        const p = o.pendingChange || {};
        return `
            <div style="border:1px solid #fde68a; background:#fffbeb; border-radius:8px; padding:.8rem; margin-bottom:.6rem;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong>${esc(o.candidateAName)} ↔ ${esc(o.candidateBName)}</strong>
                    ${this._offerStatusBadge(o.status)}
                </div>
                <div style="margin:.4rem 0; font-size:.9rem; color:#555;">${this.t('off_requested_by')}: ${esc(p.requestedByName)} → «${this.t(this._offerStatusMeta(p.requestedStatus)[0])}»${p.note ? ' · ' + esc(p.note) : ''}</div>
                <div style="display:flex; gap:.4rem;">
                    <button class="btn-secondary" style="font-size:.85rem; background:#059669; color:#fff;" onclick="dashboard.approveOfferInTab('${o.offerId}','${ctx || ''}')">${this.t('off_approve')}</button>
                    <button class="btn-secondary" style="font-size:.85rem;" onclick="dashboard.rejectOfferInTab('${o.offerId}','${ctx || ''}')">${this.t('off_reject')}</button>
                </div>
            </div>`;
    }
    async approveOfferInTab(id, ctx) { await this._offerTabAction(`/api/offers/${id}/approve`, 'POST', ctx); }
    async rejectOfferInTab(id, ctx) { await this._offerTabAction(`/api/offers/${id}/reject`, 'POST', ctx); }
    async _offerTabAction(url, method, ctx) {
        try {
            const r = await fetch(url, { method, headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (!r.ok) throw new Error((await r.json()).error || this.t('err_generic'));
            if (ctx === 'md') this._mdRenderOffers('pending'); else this.showOffersView();
        } catch (e) { alert('❌ ' + e.message); }
    }

    _offerStatusMeta(s) {
        const m = {
            active: ['off_st_active', '#10b981', '#d1fae5', '#065f46'],
            in_process: ['off_st_in_process', '#3b82f6', '#dbeafe', '#1e40af'],
            interested_check: ['off_st_interested_check', '#8b5cf6', '#ede9fe', '#5b21b6'],
            not_suitable: ['off_st_not_suitable', '#f59e0b', '#fef3c7', '#92400e'],
            rejected: ['off_st_rejected', '#ef4444', '#fee2e2', '#991b1b'],
            archived: ['off_st_archived', '#6b7280', '#f3f4f6', '#374151'],
        };
        return m[s] || ['off_st_active', '#6b7280', '#f3f4f6', '#374151'];
    }
    _offerStatusBadge(s) {
        const [k, , bg, fg] = this._offerStatusMeta(s);
        return `<span style="padding:.3rem .75rem; border-radius:20px; font-size:.85rem; background:${bg}; color:${fg};">${this.t(k)}</span>`;
    }
    _offerCardHtml(o) {
        const esc = (s) => this._esc(s);
        const side = o.otherSide || {};
        const meta = this._offerStatusMeta(o.status);
        const pend = o.pendingChange;
        const hist = (o.statusHistory || []).map(h => `<div style="font-size:.8rem; color:#888; border-top:1px solid #f0f0f0; padding:.25rem 0;">${this.t(this._offerStatusMeta(h.status)[0])} · ${new Date(h.at).toLocaleDateString(this._locale())}${h.note ? ' · ' + esc(h.note) : ''}</div>`).join('');
        const statusOpts = (this._offerStatuses || []).map(s => `<option value="${s}">${this.t(this._offerStatusMeta(s)[0])}</option>`).join('');
        return `
            <div style="border:1px solid #e5e7eb; border-inline-start:4px solid ${meta[1]}; border-radius:8px; padding:1rem; margin-bottom:.8rem; background:#fff;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="display:flex; align-items:center; gap:.5rem;">
                        ${side.hasPhoto ? `<img src="/api/offers/${o.offerId}/photo?token=${auth.getToken()}" style="width:46px; height:46px; border-radius:50%; object-fit:cover;" onerror="this.style.display='none'">` : ''}
                        <strong>${esc(side.firstName)} ${esc(side.lastName)}</strong>
                    </span>
                    ${this._offerStatusBadge(o.status)}
                </div>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:.3rem; margin:.5rem 0; color:#555; font-size:.9rem;">
                    ${side.age != null ? `<div><strong>${this.t('off_age')}:</strong> ${side.age}</div>` : ''}
                    ${side.maritalStatus ? `<div><strong>${this.t('off_marital')}:</strong> ${esc(side.maritalStatus)}</div>` : ''}
                    ${side.city ? `<div><strong>${this.t('pf_city')}:</strong> ${esc(side.city)}</div>` : ''}
                    ${(side.fatherName || side.motherName) ? `<div><strong>${this.t('off_parents')}:</strong> ${esc(side.fatherName)}${side.motherName ? ' / ' + esc(side.motherName) : ''}</div>` : ''}
                    ${side.numberOfChildren ? `<div><strong>${this.t('off_children')}:</strong> ${esc(side.numberOfChildren)}</div>` : ''}
                </div>
                ${pend ? `<div style="background:#fffbeb; border:1px solid #fde68a; border-radius:6px; padding:.4rem .6rem; font-size:.85rem; color:#92400e; margin:.4rem 0;">⏳ ${this.t('off_pending_change')} «${this.t(this._offerStatusMeta(pend.requestedStatus)[0])}»</div>` : `
                <div style="display:flex; gap:.4rem; align-items:end; margin-top:.5rem; flex-wrap:wrap;">
                    <div><label style="font-size:.8rem; display:block;">${this.t('off_request_change')}</label><select id="offSt_${o.offerId}" style="padding:.35rem;">${statusOpts}</select></div>
                    <input id="offNote_${o.offerId}" placeholder="${this.t('off_note_ph')}" style="padding:.35rem; flex:1; min-width:120px;">
                    <button class="btn-secondary" style="font-size:.85rem;" onclick="dashboard.requestOfferStatus('${o.offerId}')">${this.t('off_request_btn')}</button>
                </div>`}
                ${hist ? `<details style="margin-top:.5rem;"><summary style="cursor:pointer; font-size:.85rem; color:#667eea;">${this.t('off_history')}</summary>${hist}</details>` : ''}
            </div>`;
    }
    async requestOfferStatus(offerId) {
        const status = document.getElementById('offSt_' + offerId)?.value;
        const note = document.getElementById('offNote_' + offerId)?.value || '';
        try {
            const r = await fetch(`/api/offers/${offerId}/request-status`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ status, note }) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showOffersView();
        } catch (e) { alert('❌ ' + e.message); }
    }

    // ===== Staff offer management ("manage offers" hub tab): create offers,
    // approve/reject candidate status requests, set status, configure approver. =====
    async _renderOfferManager() {
        const cc = document.getElementById('offersHubBody');
        if (!cc) return;
        cc.innerHTML = `<p>${this.t('loading_short')}</p>`;
        const H = { 'Authorization': `Bearer ${auth.getToken()}` };
        let offers = [], cands = [], settings = {};
        try {
            [offers, cands, settings] = await Promise.all([
                fetch('/api/offers', { headers: H }).then(r => r.json()).then(d => d.offers || []),
                fetch('/api/candidates', { headers: H }).then(r => r.json()).then(d => Array.isArray(d) ? d : (d.candidates || [])),
                fetch('/api/offer-settings', { headers: H }).then(r => r.json()),
            ]);
        } catch {}
        const esc = (s) => this._esc(s);
        const candName = (c) => { const d = c.personalDetails || {}; return `${d.firstName || ''} ${d.lastName || ''}`.trim() || c.candidateId; };
        const candOpts = cands.map(c => `<option value="${c.candidateId}">${esc(candName(c))}</option>`).join('');
        const levels = ['matchmaker', 'senior_matchmaker', 'main_admin'];
        const levelOpts = (sel) => levels.map(l => `<option value="${l}" ${sel === l ? 'selected' : ''}>${this.getUserTypeLabel(l)}</option>`).join('');
        const statusSel = (id) => `<select id="${id}">${['active', 'in_process', 'interested_check', 'not_suitable', 'rejected', 'archived'].map(s => `<option value="${s}">${this.t(this._offerStatusMeta(s)[0])}</option>`).join('')}</select>`;
        const isMain = auth.getUser().userType === 'main_admin';
        const rows = offers.map(o => {
            const p = o.pendingChange;
            return `<div style="border:1px solid #e5e7eb; border-radius:8px; padding:.8rem; margin-bottom:.6rem;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong>${esc(o.candidateAName)} ↔ ${esc(o.candidateBName)}</strong>
                    ${this._offerStatusBadge(o.status)}
                </div>
                ${(o.assignedAName || o.assignedBName) ? `<div style="font-size:.78rem; color:#888; margin-top:.2rem;">${this.t('off_assigned')}: ${esc(o.assignedAName) || '—'} / ${esc(o.assignedBName) || '—'}</div>` : ''}
                ${p ? `<div style="background:#fffbeb; border:1px solid #fde68a; border-radius:6px; padding:.4rem .6rem; margin:.4rem 0; font-size:.85rem;">
                    ⏳ ${this.t('off_requested_by')}: ${esc(p.requestedByName)} → «${this.t(this._offerStatusMeta(p.requestedStatus)[0])}»${p.note ? ' · ' + esc(p.note) : ''}
                    <div style="margin-top:.3rem; display:flex; gap:.4rem;">
                        <button class="btn-secondary" style="font-size:.8rem; background:#059669; color:#fff;" onclick="dashboard.offerApprove('${o.offerId}')">${this.t('off_approve')}</button>
                        <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.offerReject('${o.offerId}')">${this.t('off_reject')}</button>
                    </div></div>` : ''}
                <div style="display:flex; gap:.4rem; align-items:center; margin-top:.4rem;">
                    ${statusSel('ostSet_' + o.offerId)}
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.offerSetStatus('${o.offerId}')">${this.t('off_save')}</button>
                </div>
            </div>`;
        }).join('') || `<p style="color:#888;">${this.t('off_none')}</p>`;

        cc.innerHTML = `<div>
            <h3 style="color:#764ba2; border-bottom:1px solid #eee;">${this.t('off_create')}</h3>
            <div style="display:flex; gap:.4rem; align-items:end; flex-wrap:wrap;">
                <div><label style="font-size:.8rem; display:block;">${this.t('off_pick_a')}</label><select id="offNewA">${candOpts}</select></div>
                <div><label style="font-size:.8rem; display:block;">${this.t('off_pick_b')}</label><select id="offNewB">${candOpts}</select></div>
                <button class="btn-primary" onclick="dashboard.offerCreate()">${this.t('off_create')}</button>
            </div>
            <div id="offMgrMsg" style="margin:.4rem 0;"></div>
            ${isMain ? `<h3 style="color:#764ba2; border-bottom:1px solid #eee; margin-top:1rem;">${this.t('off_global_default')} — ${this.t('off_approver_level')}</h3>
            <div style="display:flex; gap:.4rem; align-items:center;"><select id="offGlobalLevel">${levelOpts(settings.defaultApproverLevel)}</select><button class="btn-secondary" onclick="dashboard.offerSaveGlobal()">${this.t('off_save')}</button></div>` : ''}
            <h3 style="color:#764ba2; border-bottom:1px solid #eee; margin-top:1rem;">${this.t('off_per_candidate')}</h3>
            <div style="display:flex; gap:.4rem; align-items:end; flex-wrap:wrap;">
                <div><label style="font-size:.8rem; display:block;">${this.t('nav_candidates')}</label><select id="offPcCand">${candOpts}</select></div>
                <div><label style="font-size:.8rem; display:block;">${this.t('off_approver_level')}</label><select id="offPcLevel">${levelOpts()}</select></div>
                <button class="btn-secondary" onclick="dashboard.offerSavePerCandidate()">${this.t('off_save')}</button>
            </div>
            <div id="offPcMsg" style="margin:.4rem 0;"></div>
            <h3 style="margin-top:1rem;">${this.t('off_title')} (${offers.length})</h3>
            ${rows}
        </div>`;
    }
    async offerCreate() {
        const a = document.getElementById('offNewA')?.value, b = document.getElementById('offNewB')?.value;
        if (!a || !b || a === b) { this.showMessage(this.t('off_pick_a') + ' / ' + this.t('off_pick_b'), 'error', 'offMgrMsg'); return; }
        await this._offerAction('/api/offers', 'POST', { candidateAId: a, candidateBId: b }, 'offMgrMsg');
    }
    async offerApprove(id) { await this._offerAction(`/api/offers/${id}/approve`, 'POST', null); }
    async offerReject(id) { await this._offerAction(`/api/offers/${id}/reject`, 'POST', null); }
    async offerSetStatus(id) { await this._offerAction(`/api/offers/${id}/status`, 'PUT', { status: document.getElementById('ostSet_' + id)?.value }); }
    async offerSaveGlobal() { await this._offerAction('/api/offer-settings', 'PUT', { defaultApproverLevel: document.getElementById('offGlobalLevel')?.value }); }
    async offerSavePerCandidate() { await this._offerAction(`/api/candidates/${document.getElementById('offPcCand')?.value}/offer-approval`, 'PUT', { level: document.getElementById('offPcLevel')?.value }, 'offPcMsg'); }
    async _offerAction(url, method, body, msgEl) {
        try {
            const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: body ? JSON.stringify(body) : undefined });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showOfferManager();
        } catch (e) { if (msgEl) this.showMessage(e.message, 'error', msgEl); else alert('❌ ' + e.message); }
    }

    // ===== Financial questionnaire (companion / candidate) =====
    async showFinancialQuestionnaire() {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>${this.t('loading_short')}</p>`;
        let fin = {};
        try {
            const r = await fetch('/api/candidates/me/financial', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (r.ok) fin = (await r.json()).financial || {};
        } catch {}
        const v = (k) => this._esc(fin[k] || '').replace(/"/g, '&quot;');
        cc.innerHTML = `
            <div class="card" style="max-width:640px;">
                <h2>${this.t('fin_title')}</h2>
                <p style="color:#555;">${this.t('fin_intro')}</p>
                <div class="form-group"><label>${this.t('fin_commitment')}</label><input id="finCommitmentTotal" value="${v('commitmentTotal')}"></div>
                <div class="form-group"><label>${this.t('fin_housing')}</label><input id="finHousing" value="${v('housing')}"></div>
                <div class="form-group"><label>${this.t('fin_monthly')}</label><input id="finMonthlySupport" value="${v('monthlySupport')}"></div>
                <div class="form-group"><label>${this.t('fin_years')}</label><input id="finSupportYears" value="${v('supportYears')}"></div>
                <div class="form-group"><label>${this.t('notes')}</label><textarea id="finNotes" rows="3" style="width:100%;">${this._esc(fin.notes || '')}</textarea></div>
                <button class="btn-primary" onclick="dashboard.saveFinancial()">${this.t('save_changes')}</button>
                <div id="finMsg" style="margin-top:.5rem;"></div>
            </div>`;
    }
    async saveFinancial() {
        const body = {
            commitmentTotal: document.getElementById('finCommitmentTotal')?.value || '',
            housing: document.getElementById('finHousing')?.value || '',
            monthlySupport: document.getElementById('finMonthlySupport')?.value || '',
            supportYears: document.getElementById('finSupportYears')?.value || '',
            notes: document.getElementById('finNotes')?.value || '',
        };
        try {
            const r = await fetch('/api/candidates/me/financial', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showMessage(this.t('fin_saved'), 'success', 'finMsg');
        } catch (e) { this.showMessage(e.message, 'error', 'finMsg'); }
    }

    // ===== Companion (sub-account) management — staff, from the candidate profile =====
    async showCompanionsManager(candidateId) {
        const cc = document.getElementById('contentContainer');
        cc.innerHTML = `<p>${this.t('loading_short')}</p>`;
        let comps = [];
        try {
            const r = await fetch(`/api/candidates/${candidateId}/companions`, { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (r.ok) comps = (await r.json()).companions || [];
        } catch {}
        const esc = (s) => this._esc(s);
        const isMain = auth.getUser().userType === 'main_admin';
        const rows = comps.length ? comps.map(c => {
            const pending = (c.approvalStatus || 'pending') !== 'approved';
            const badge = pending
                ? `<span style="color:#d97706;font-size:.75rem;">⏳ ${this.t('comp_status_pending')}</span>`
                : `<span style="color:#059669;font-size:.75rem;">✅ ${this.t('comp_status_approved')}${c.approvedByType === 'admin' ? ' (' + this.t('comp_by_admin') + ')' : ''}</span>`;
            return `<div style="display:flex;justify-content:space-between;align-items:center;border:1px solid ${pending ? '#fde68a' : '#eee'};background:${pending ? '#fffbeb' : '#fff'};border-radius:8px;padding:.5rem .7rem;margin-bottom:.4rem;">
                <span>${esc(c.firstName)} <small style="color:#888;">${esc(c.relation)} · ${esc(c.username)}</small> ${badge}</span>
                <span style="display:flex;gap:.4rem;">
                    ${(pending && isMain) ? `<button class="btn-secondary" style="font-size:.8rem;background:#059669;color:#fff;" onclick="dashboard.adminApproveCompanion('${candidateId}','${c.companionId}')">${this.t('comp_approve_admin')}</button>` : ''}
                    <button class="btn-secondary" style="font-size:.8rem;background:#dc2626;color:#fff;" onclick="dashboard.removeCompanion('${candidateId}','${c.companionId}')">${this.t('comp_remove')}</button>
                </span>
            </div>`;
        }).join('') : `<p style="color:#888;">${this.t('comp_none')}</p>`;
        cc.innerHTML = `
            <div class="card" style="max-width:640px;">
                <h2>${this.t('comp_title')}</h2>
                <p style="color:#555;">${this.t('comp_intro')}</p>
                <div style="background:#f0f9ff;border:1px solid #bae6fd;padding:1rem;border-radius:8px;margin:1rem 0;">
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;">
                        <div class="form-group"><label>${this.t('comp_firstname')}</label><input id="compFirst"></div>
                        <div class="form-group"><label>${this.t('comp_relation')}</label><input id="compRelation" placeholder="${this.t('comp_relation_ph')}"></div>
                        <div class="form-group"><label>${this.t('comp_username')} (English)</label><input id="compUsername"></div>
                        <div class="form-group"><label>${this.t('comp_idnumber')}</label><input id="compId"></div>
                    </div>
                    <button class="btn-primary" onclick="dashboard.addCompanion('${candidateId}')">${this.t('comp_add')}</button>
                    <div id="compMsg" style="margin-top:.4rem;"></div>
                </div>
                <h3>${this.t('comp_existing')} (${comps.length})</h3>
                ${rows}
                <button class="btn-secondary" style="margin-top:1rem;" onclick="dashboard.showCandidateProfile('${candidateId}')">${this.t('btn_back')}</button>
            </div>`;
    }
    async addCompanion(candidateId) {
        const body = {
            firstName: document.getElementById('compFirst')?.value.trim() || '',
            relation: document.getElementById('compRelation')?.value.trim() || '',
            username: document.getElementById('compUsername')?.value.trim() || '',
            idNumber: document.getElementById('compId')?.value.trim() || '',
        };
        if (!body.username || !body.idNumber) { this.showMessage(this.t('comp_required'), 'error', 'compMsg'); return; }
        try {
            const r = await fetch(`/api/candidates/${candidateId}/companions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify(body) });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showMessage(d.message || this.t('comp_added'), 'success', 'compMsg');
            setTimeout(() => this.showCompanionsManager(candidateId), 1300);
        } catch (e) { this.showMessage(e.message, 'error', 'compMsg'); }
    }
    async removeCompanion(candidateId, companionId) {
        if (!confirm(this.t('comp_remove_confirm'))) return;
        try {
            const r = await fetch(`/api/candidates/${candidateId}/companions/${companionId}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            if (!r.ok) throw new Error((await r.json()).error || this.t('err_generic'));
            this.showCompanionsManager(candidateId);
        } catch (e) { alert('❌ ' + e.message); }
    }
    async adminApproveCompanion(candidateId, companionId) {
        const reason = prompt(this.t('comp_admin_reason_prompt'));
        if (reason === null || !reason.trim()) return;   // reason is mandatory for an admin override
        try {
            const r = await fetch(`/api/candidates/${candidateId}/companions/${companionId}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ reason: reason.trim() }) });
            if (!r.ok) throw new Error((await r.json()).error || this.t('err_generic'));
            this.showCompanionsManager(candidateId);
        } catch (e) { alert('❌ ' + e.message); }
    }

    // ===== Candidate-side companion consent (from profile settings) =====
    async myApproveCompanion(companionId) {
        await this._myCompanionAction(`/api/candidates/${this._myCandidateId}/companions/${companionId}/approve`, 'POST', {});
    }
    async myRemoveCompanion(companionId) {
        if (!confirm(this.t('comp_remove_confirm'))) return;
        await this._myCompanionAction(`/api/candidates/${this._myCandidateId}/companions/${companionId}`, 'DELETE', null);
    }
    async myAddCompanion() {
        const v = (id) => (document.getElementById(id)?.value || '').trim();
        const body = { firstName: v('myCompFirst'), relation: v('myCompRelation'), username: v('myCompUsername'), idNumber: v('myCompId') };
        if (!body.username || !body.idNumber) { this.showMessage(this.t('comp_required'), 'error', 'myCompMsg'); return; }
        await this._myCompanionAction(`/api/candidates/${this._myCandidateId}/companions`, 'POST', body, 'myCompMsg');
    }
    async _myCompanionAction(url, method, body, msgEl) {
        try {
            const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: body ? JSON.stringify(body) : undefined });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            this.showProfileSettings();
        } catch (e) { if (msgEl) this.showMessage(e.message, 'error', msgEl); else alert('❌ ' + e.message); }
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
            { type: 'individual', perm: 'request_private_match',  icon: '👤', label: T('mreq_individual'), desc: T('mreq_individual_desc') },
            { type: 'group',      perm: 'request_group_match',    icon: '👥', label: T('mreq_group'), desc: T('mreq_group_desc') },
            { type: 'community',  perm: 'request_community_match', icon: '🏘️', label: T('mreq_community'), desc: T('mreq_community_desc') },
            { type: 'general',    perm: 'request_general_match',   icon: '🌍', label: T('mreq_general'), desc: T('mreq_general_desc') },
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
                <p style="color:#666;">${T('match_pick_type')}</p>
                <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:1rem;">${cards}</div>
                ${can('view_match_history') ? `<button class="btn-secondary" style="margin-top:1rem;" onclick="dashboard.showMatchHistory()">${T('match_history_btn')}</button>` : ''}
                <div id="matchReqArea" style="margin-top:1.5rem;"></div>
            </div>
        `;
    }

    async startMatchRequest(type) {
        const T = (k) => this.t(k);
        const area = document.getElementById('matchReqArea');
        let form = '';
        if (type === 'individual') {
            area.innerHTML = `<p>${T('match_loading_cands')}</p>`;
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
            form = `<label>${T('match_pick_candidate')}</label><select id="mrCandidate" style="width:100%; max-width:320px; display:block; margin:.4rem 0;">${opts}</select>`;
        } else if (type === 'group') {
            form = `<div style="display:flex; gap:.5rem; align-items:end; flex-wrap:wrap;">
                    <div><label>${T('match_group_field')}</label><select id="mrField"><option value="city">${T('match_field_city')}</option><option value="occupation">${T('match_field_occupation')}</option></select></div>
                    <div><label>${T('match_value')}</label><input id="mrValue" placeholder="${T('match_value_ph')}"></div>
                </div>`;
        } else if (type === 'community') {
            let comms = [];
            try { comms = (await (await fetch('/api/communities', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } })).json()).communities || []; } catch {}
            form = comms.length
                ? `<label>${T('match_community_label')}</label><select id="mrCommunityId" style="display:block; margin:.4rem 0;">${comms.map(c => `<option value="${c.id}">${this._esc(c.name)}</option>`).join('')}</select>`
                : `<p style="color:#888;">${T('match_no_communities')}</p>`;
        } else {
            form = `<p>${T('match_general_note')}</p>`;
        }
        const titles = { individual: T('mtype_individual'), group: T('mtype_group'), community: T('mtype_community'), general: T('mtype_general') };
        area.innerHTML = `
            <div style="background:#f9fafb; border:1px solid #eee; border-radius:8px; padding:1rem;">
                <h3 style="margin-top:0;">${T('match_req_title_prefix')}${titles[type]}</h3>
                ${form}
                <button class="btn-primary" style="margin-top:.7rem;" onclick="dashboard.runMatchRequest('${type}')">${T('match_run')}</button>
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
        out.innerHTML = `<p>${this.t('match_computing')}</p>`;
        try {
            const res = await fetch('/api/match-requests', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ type, params }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            out.innerHTML = this.renderMatchResults(data);
        } catch (e) { out.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    renderMatchResults(data) {
        const canOffer = auth.hasPermission('send_offers');
        const rows = (data.results || []).map(m => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:.5rem .7rem; border-bottom:1px solid #f0f0f0; ${m.forbiddenMarriage ? 'background:#fef2f2;' : ''}">
                <span>${m.candidate1Name} ↔ ${m.candidate2Name} ${m.communityPriority ? `<span style="color:#0369a1; background:#e0f2fe; border-radius:4px; padding:.05rem .35rem; font-size:.75rem;">${this.t('match_in_community')}</span>` : ''} ${m.forbiddenMarriage ? `<span style="color:#dc2626;">${this.t('match_forbidden_badge')}</span>` : ''}</span>
                <span style="display:flex; gap:.6rem; align-items:center;">
                    <strong style="color:#764ba2;">${m.matchPercentage}%</strong>
                    ${(canOffer && !m.forbiddenMarriage && m.candidate1Id && m.candidate2Id) ? `<button class="btn-secondary" style="font-size:.75rem; padding:.25rem .55rem;" onclick="dashboard.sendMatchAsOffer('${m.candidate1Id}','${m.candidate2Id}', this)">${this.t('match_send_offer')}</button>` : ''}
                </span>
            </div>`).join('');
        return `<p style="color:#555;">${this.t('match_found_pre')}<strong>${data.resultCount}</strong>${this.t('match_found_suffix')}${data.blocked ? ` · ${data.blocked}${this.t('match_blocked_suffix')}` : ''}${data.label ? ` (${data.label})` : ''}</p>${rows || `<p style="color:#888;">${this.t('match_none')}</p>`}`;
    }

    async sendMatchAsOffer(a, b, btn) {
        try {
            const r = await fetch('/api/offers', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth.getToken()}` }, body: JSON.stringify({ candidateAId: a, candidateBId: b }) });
            const d = await r.json();
            if (r.status === 409) { if (btn) { btn.textContent = '⚠️ ' + this.t('off_exists'); btn.disabled = true; } return; }
            if (!r.ok) throw new Error(d.error || this.t('err_generic'));
            if (btn) { btn.textContent = this.t('off_sent'); btn.disabled = true; btn.style.background = '#059669'; btn.style.color = '#fff'; }
        } catch (e) { alert('❌ ' + e.message); }
    }

    async showMatchHistory() {
        const area = document.getElementById('matchReqArea');
        area.innerHTML = `<p>${this.t('match_loading_history')}</p>`;
        try {
            const res = await fetch('/api/match-requests', { headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            const reqs = data.requests || [];
            const typeLabel = { individual: this.t('mtype_individual'), group: this.t('mtype_group'), community: this.t('mtype_community'), general: this.t('mtype_general') };
            const rows = reqs.map(r => `
                <div style="display:flex; justify-content:space-between; align-items:center; gap:.5rem; padding:.5rem .7rem; border-bottom:1px solid #f0f0f0;">
                    <span>${typeLabel[r.type] || r.type} · ${r.label || ''} · <strong>${r.resultCount}</strong> ${this.t('match_results_word')} · <small style="color:#888;">${new Date(r.createdAt).toLocaleString(this._locale())}</small></span>
                    <button class="btn-secondary" style="font-size:.8rem;" onclick="dashboard.archiveMatchRequest('${r.requestId}')">${this.t('match_archive_btn')}</button>
                </div>`).join('');
            area.innerHTML = `<div style="background:#f9fafb; border:1px solid #eee; border-radius:8px; padding:1rem;"><h3 style="margin-top:0;">${this.t('match_history_btn')}</h3>${rows || `<p style="color:#888;">${this.t('match_no_requests')}</p>`}</div>`;
        } catch (e) { area.innerHTML = `<p style="color:red;">❌ ${e.message}</p>`; }
    }

    async archiveMatchRequest(id) {
        try {
            const res = await fetch(`/api/match-requests/${id}/archive`, { method: 'PUT', headers: { 'Authorization': `Bearer ${auth.getToken()}` } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || this.t('err_generic'));
            this.showMatchHistory();
        } catch (e) { alert('❌ ' + e.message); }
    }

    async showBestMatches() {
        const container = document.getElementById('matchesContainer');
        container.innerHTML = `<p>${this.t('loading_short')}</p>`;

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
        resultsContainer.innerHTML = `<p>${this.t('loading_short')}</p>`;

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
