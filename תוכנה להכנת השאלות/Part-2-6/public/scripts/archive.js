// Archive and Status Management Logic

class ArchiveManager {
    constructor() {
        this.candidates = [];
        this.selectedCandidate = null;
        this.currentUser = auth.getUser();
        this.init();
    }

    async init() {
        // Verify user is logged in
        if (!auth.isLoggedIn()) {
            window.location.href = '/login.html';
            return;
        }

        // Setup logout button
        document.getElementById('logoutBtn').addEventListener('click', () => {
            if (confirm('האם אתה בטוח שברצונך להתנתק?')) {
                auth.logout();
            }
        });

        // Load candidates
        await this.loadCandidates();

        // Setup event listeners
        this.setupEventListeners();

        // Display all candidates
        this.displayCandidates(this.candidates);
    }

    async loadCandidates() {
        try {
            const response = await fetch('/api/candidates', {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (response.ok) {
                this.candidates = await response.json();
                console.log(`✅ Loaded ${this.candidates.length} candidates`);
            } else {
                this.showMessage('שגיאה בטעינת מועמדים', 'error');
            }
        } catch (error) {
            console.error('Error loading candidates:', error);
            this.showMessage(`שגיאה: ${error.message}`, 'error');
        }
    }

    setupEventListeners() {
        document.getElementById('btnApplyFilter').addEventListener('click', () => this.applyFilters());
        document.getElementById('btnResetFilter').addEventListener('click', () => this.resetFilters());
        document.getElementById('btnCancelStatus').addEventListener('click', () => this.closeStatusModal());
        document.getElementById('btnSubmitStatus').addEventListener('click', () => this.submitStatusChange());
        document.getElementById('btnCloseHistory').addEventListener('click', () => this.closeHistoryModal());
    }

    applyFilters() {
        const status = document.getElementById('statusFilter').value;
        const gender = document.getElementById('genderFilter').value;

        let filtered = this.candidates;

        if (status) {
            filtered = filtered.filter(c => c.status === status);
        }

        if (gender) {
            filtered = filtered.filter(c => c.gender === gender);
        }

        this.displayCandidates(filtered);
    }

    resetFilters() {
        document.getElementById('statusFilter').value = '';
        document.getElementById('genderFilter').value = '';
        this.displayCandidates(this.candidates);
    }

    displayCandidates(candidates) {
        const container = document.getElementById('candidatesContainer');

        if (candidates.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">📭</div>
                    <div class="empty-text">לא נמצאו מועמדים</div>
                </div>
            `;
            return;
        }

        let html = `
            <div class="candidates-table">
                <table>
                    <thead>
                        <tr>
                            <th>שם מועמד</th>
                            <th>מין</th>
                            <th>סטטוס</th>
                            <th>תאריך הוספה</th>
                            <th>עדכון אחרון</th>
                            <th>פעולות</th>
                        </tr>
                    </thead>
                    <tbody>
        `;

        candidates.forEach(candidate => {
            const statusLabel = this.getStatusLabel(candidate.status);
            const statusClass = `status-${candidate.status}`;

            html += `
                <tr>
                    <td>
                        <strong>${candidate.candidateId || 'לא ידוע'}</strong>
                    </td>
                    <td>
                        ${candidate.gender === 'male' ? '👨 זכר' : candidate.gender === 'female' ? '👩 נקבה' : '❓'}
                    </td>
                    <td>
                        <span class="status-badge ${statusClass}">${statusLabel}</span>
                    </td>
                    <td>
                        ${new Date(candidate.createdAt).toLocaleDateString('he-IL')}
                    </td>
                    <td>
                        ${new Date(candidate.updatedAt).toLocaleDateString('he-IL')}
                    </td>
                    <td>
                        <div class="action-buttons">
                            <button class="btn-action btn-change-status" onclick="archiveManager.openStatusModal('${candidate.candidateId}')">
                                📋 שינוי סטטוס
                            </button>
                            <button class="btn-action btn-view-history" onclick="archiveManager.viewHistory('${candidate.candidateId}')">
                                📜 היסטוריה
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        });

        html += `
                    </tbody>
                </table>
            </div>
        `;

        container.innerHTML = html;
    }

    openStatusModal(candidateId) {
        this.selectedCandidate = this.candidates.find(c => c.candidateId === candidateId);

        if (!this.selectedCandidate) {
            this.showMessage('מועמד לא נמצא', 'error');
            return;
        }

        // Populate modal
        document.getElementById('currentCandidateInfo').innerHTML = `
            <div class="candidate-card">
                <div class="candidate-name">${this.selectedCandidate.candidateId}</div>
                <div class="candidate-details">
                    <span>📋 סטטוס נוכחי: <strong>${this.getStatusLabel(this.selectedCandidate.status)}</strong></span>
                </div>
            </div>
        `;

        document.getElementById('newStatus').value = '';
        document.getElementById('statusReason').value = '';

        // Show modal
        document.getElementById('statusModal').classList.add('show');
    }

    async submitStatusChange() {
        const newStatus = document.getElementById('newStatus').value;
        const reason = document.getElementById('statusReason').value;

        if (!newStatus) {
            this.showMessage('בבקשה בחר סטטוס חדש', 'error');
            return;
        }

        if (newStatus === this.selectedCandidate.status) {
            this.showMessage('הסטטוס החדש זהה לנוכחי', 'error');
            return;
        }

        // Check if requires approval
        if (this.requiresApproval(newStatus)) {
            if (!confirm(`⚠️ שינוי לסטטוס "${this.getStatusLabel(newStatus)}" דורש אישור!\n\nהאם אתה בטוח?`)) {
                return;
            }
        }

        try {
            const response = await fetch(`/api/candidates/${this.selectedCandidate.candidateId}/status`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${auth.getToken()}`
                },
                body: JSON.stringify({
                    newStatus,
                    reason,
                    changedBy: this.currentUser.userId,
                    changedAt: new Date().toISOString()
                })
            });

            const data = await response.json();

            if (response.ok) {
                this.showMessage('✅ סטטוס שונה בהצלחה!', 'success');
                this.closeStatusModal();
                await this.loadCandidates();
                this.displayCandidates(this.candidates);
            } else {
                this.showMessage(data.error || 'שגיאה בשינוי סטטוס', 'error');
            }
        } catch (error) {
            this.showMessage(`❌ שגיאה: ${error.message}`, 'error');
        }
    }

    async viewHistory(candidateId) {
        try {
            const response = await fetch(`/api/candidates/${candidateId}/history`, {
                headers: {
                    'Authorization': `Bearer ${auth.getToken()}`
                }
            });

            if (response.ok) {
                const history = await response.json();
                this.displayHistory(history);
            } else {
                this.showMessage('שגיאה בטעינת היסטוריה', 'error');
            }
        } catch (error) {
            this.showMessage(`❌ שגיאה: ${error.message}`, 'error');
        }
    }

    displayHistory(history) {
        const historyList = document.getElementById('historyList');

        if (!history || history.length === 0) {
            historyList.innerHTML = '<p style="text-align: center; color: #999;">אין היסטוריה</p>';
            document.getElementById('historyModal').classList.add('show');
            return;
        }

        let html = '';

        history.forEach(item => {
            html += `
                <div class="history-item">
                    <div class="history-date">📅 ${new Date(item.changedAt).toLocaleString('he-IL')}</div>
                    <div class="history-text">
                        <strong>${item.oldStatus} → ${item.newStatus}</strong>
                        ${item.reason ? `<br/>💬 ${item.reason}` : ''}
                        <br/><small>by ${item.changedBy}</small>
                    </div>
                </div>
            `;
        });

        historyList.innerHTML = html;
        document.getElementById('historyModal').classList.add('show');
    }

    closeStatusModal() {
        document.getElementById('statusModal').classList.remove('show');
    }

    closeHistoryModal() {
        document.getElementById('historyModal').classList.remove('show');
    }

    requiresApproval(status) {
        // These statuses require special approval
        const requiresApprovalStatuses = ['not_wanted', 'married', 'archive'];
        return requiresApprovalStatuses.includes(status);
    }

    getStatusLabel(status) {
        const labels = {
            'registration': '📝 בהרשמה',
            'active': '✅ פעיל',
            'in_process': '💬 בתהליך',
            'paused': '⏸️ בהשהיה',
            'married': '💍 מאורס/נשוי',
            'archive': '🗂️ ארכיון',
            'not_wanted': '❌ לא רצוי'
        };
        return labels[status] || status;
    }

    getStatusDescription(status) {
        const descriptions = {
            'registration': 'מועמד חדש שהרשם אבל לא אישר את השאלון',
            'active': 'מועמד פעיל בחיפוש בן/בת זוג',
            'in_process': 'מועמד שהוצע לו התאמה וממתין לתגובה',
            'paused': 'מועמד הוצא זמנית מהחיפוש',
            'married': 'מועמד מצא בן/בת זוג דרך המערכת',
            'archive': 'מועמד שהוגשר או לא רלוונטי יותר',
            'not_wanted': 'מועמד שלא מעוניין או שלא עומד בדרישות'
        };
        return descriptions[status] || '';
    }

    showMessage(message, type) {
        const container = document.getElementById('messageContainer');
        const className = type === 'error' ? 'error-message' : 'success-message';
        container.innerHTML = `<div class="${className}">${message}</div>`;

        // Auto-hide after 3 seconds
        setTimeout(() => {
            container.innerHTML = '';
        }, 3000);
    }
}

// Global instance
let archiveManager;

// Initialize when page loads
document.addEventListener('DOMContentLoaded', () => {
    archiveManager = new ArchiveManager();
});
