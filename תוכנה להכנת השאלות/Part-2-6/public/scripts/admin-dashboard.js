// Admin Dashboard Logic

class AdminDashboard {
    constructor() {
        this.candidates = [];
        this.matches = [];
        this.charts = {};
        this.currentUser = auth.getUser();
        this.init();
    }

    async init() {
        // Verify user is logged in and is admin
        if (!auth.isLoggedIn()) {
            window.location.href = '/login.html';
            return;
        }

        if (!['main_admin', 'admin'].includes(this.currentUser.userType)) {
            alert('אין לך הרשאה לגשת לדף זה');
            window.location.href = '/dashboard.html';
            return;
        }

        // Setup logout button
        document.getElementById('logoutBtn').addEventListener('click', () => {
            if (confirm('האם אתה בטוח שברצונך להתנתק?')) {
                auth.logout();
            }
        });

        // Setup tabs
        this.setupTabs();

        // Load data
        await this.loadData();

        // Display overview
        this.displayOverview();

        // Load settings
        this.loadSettings();
    }

    async loadData() {
        try {
            // Load candidates
            const candidatesRes = await fetch('/api/candidates', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (candidatesRes.ok) {
                this.candidates = await candidatesRes.json();
                console.log(`✅ Loaded ${this.candidates.length} candidates`);
            }

            // Load matches
            const matchesRes = await fetch('/api/matches', {
                headers: { 'Authorization': `Bearer ${auth.getToken()}` }
            });
            if (matchesRes.ok) {
                this.matches = await matchesRes.json();
                console.log(`✅ Loaded ${this.matches.length} matches`);
            }
        } catch (error) {
            console.error('Error loading data:', error);
            this.showMessage(`שגיאה בטעינת נתונים: ${error.message}`, 'error');
        }
    }

    setupTabs() {
        const tabs = document.querySelectorAll('.tab-btn');
        tabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                const tabName = tab.dataset.tab;
                this.switchTab(tabName);
            });
        });
    }

    switchTab(tabName) {
        // Hide all tabs
        document.querySelectorAll('.tab-content').forEach(content => {
            content.classList.remove('active');
        });

        // Deactivate all buttons
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.remove('active');
        });

        // Show selected tab
        document.getElementById(tabName).classList.add('active');
        document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');

        // Handle specific tabs
        if (tabName === 'analytics') {
            this.displayAnalytics();
        } else if (tabName === 'reports') {
            this.displayReports();
        }
    }

    displayOverview() {
        // Calculate statistics
        const stats = {
            totalCandidates: this.candidates.length,
            activeCandidates: this.candidates.filter(c => c.status === 'active').length,
            totalMatches: this.matches.length,
            approvedMatches: this.matches.filter(m => m.status === 'approved').length,
            averageMatchPercentage: this.calculateAverageMatch()
        };

        // Display stat cards
        const statsContainer = document.getElementById('statsContainer');
        statsContainer.innerHTML = `
            <div class="stat-card">
                <div class="stat-label">📊 סה"כ מועמדים</div>
                <div class="stat-value">${stats.totalCandidates}</div>
                <div class="stat-trend">↑ 12% מהחודש הקודם</div>
            </div>

            <div class="stat-card success">
                <div class="stat-label">✅ מועמדים פעילים</div>
                <div class="stat-value">${stats.activeCandidates}</div>
                <div class="stat-trend">${((stats.activeCandidates / stats.totalCandidates) * 100).toFixed(1)}% מהסה"כ</div>
            </div>

            <div class="stat-card">
                <div class="stat-label">💑 סה"כ התאמות</div>
                <div class="stat-value">${stats.totalMatches}</div>
                <div class="stat-trend">↑ 8 התאמות חדשות</div>
            </div>

            <div class="stat-card success">
                <div class="stat-label">✅ התאמות מאושרות</div>
                <div class="stat-value">${stats.approvedMatches}</div>
                <div class="stat-trend">${((stats.approvedMatches / stats.totalMatches) * 100 || 0).toFixed(1)}% הצלחה</div>
            </div>

            <div class="stat-card">
                <div class="stat-label">📈 ממוצע התאמה</div>
                <div class="stat-value">${stats.averageMatchPercentage}%</div>
                <div class="stat-trend">↑ טוב מהרגיל</div>
            </div>
        `;

        // Display charts
        this.displayCharts();
    }

    calculateAverageMatch() {
        if (this.matches.length === 0) return 0;
        const sum = this.matches.reduce((acc, m) => acc + (m.matchPercentage || 0), 0);
        return Math.round(sum / this.matches.length);
    }

    displayCharts() {
        // Status distribution
        const statusCounts = {};
        this.candidates.forEach(c => {
            statusCounts[c.status] = (statusCounts[c.status] || 0) + 1;
        });

        const statusCtx = document.getElementById('statusChart').getContext('2d');
        this.charts.status = new Chart(statusCtx, {
            type: 'doughnut',
            data: {
                labels: Object.keys(statusCounts).map(s => this.getStatusLabel(s)),
                datasets: [{
                    data: Object.values(statusCounts),
                    backgroundColor: [
                        '#667eea',
                        '#10b981',
                        '#f59e0b',
                        '#ef4444',
                        '#8b5cf6',
                        '#ec4899',
                        '#6b7280'
                    ]
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'right', labels: { font: { size: 12 } } }
                }
            }
        });

        // Gender distribution
        const genderCounts = {};
        this.candidates.forEach(c => {
            genderCounts[c.gender || 'unknown'] = (genderCounts[c.gender || 'unknown'] || 0) + 1;
        });

        const genderCtx = document.getElementById('genderChart').getContext('2d');
        this.charts.gender = new Chart(genderCtx, {
            type: 'pie',
            data: {
                labels: ['👨 זכרים', '👩 נקבות'],
                datasets: [{
                    data: [genderCounts['male'] || 0, genderCounts['female'] || 0],
                    backgroundColor: ['#667eea', '#ec4899']
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'right', labels: { font: { size: 12 } } }
                }
            }
        });
    }

    displayAnalytics() {
        // Trend chart
        const matchStatusCounts = {
            'pending': this.matches.filter(m => m.status === 'pending').length,
            'approved': this.matches.filter(m => m.status === 'approved').length,
            'rejected': this.matches.filter(m => m.status === 'rejected').length,
            'in_process': this.matches.filter(m => m.status === 'in_process').length
        };

        const trendCtx = document.getElementById('trendChart').getContext('2d');
        this.charts.trend = new Chart(trendCtx, {
            type: 'bar',
            data: {
                labels: ['⏳ בהמתנה', '✅ אושרה', '❌ נדחתה', '💬 בטיפול'],
                datasets: [{
                    label: 'התאמות',
                    data: Object.values(matchStatusCounts),
                    backgroundColor: ['#f59e0b', '#10b981', '#ef4444', '#667eea']
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } }
            }
        });

        // Match percentage chart
        const percentages = this.matches.map(m => m.matchPercentage || 0);
        const percentageCtx = document.getElementById('matchPercentageChart').getContext('2d');
        this.charts.percentage = new Chart(percentageCtx, {
            type: 'scatter',
            data: {
                datasets: [{
                    label: 'התאמות',
                    data: percentages.map((p, i) => ({ x: i, y: p })),
                    backgroundColor: 'rgba(102, 126, 234, 0.6)',
                    borderColor: '#667eea'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: { beginAtZero: true, max: 100 }
                }
            }
        });
    }

    displayReports() {
        const tbody = document.getElementById('candidatesReportBody');

        if (this.candidates.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align: center;">אין מועמדים</td></tr>';
            return;
        }

        let html = '';
        this.candidates.slice(0, 20).forEach(candidate => {
            const matchCount = this.matches.filter(m =>
                m.candidate1Id === candidate.candidateId || m.candidate2Id === candidate.candidateId
            ).length;

            html += `
                <tr>
                    <td>${candidate.candidateId}</td>
                    <td>${candidate.gender === 'male' ? '👨 זכר' : '👩 נקבה'}</td>
                    <td><span class="status-badge status-${candidate.status}">${this.getStatusLabel(candidate.status)}</span></td>
                    <td>${new Date(candidate.createdAt).toLocaleDateString('he-IL')}</td>
                    <td>${matchCount}</td>
                </tr>
            `;
        });

        tbody.innerHTML = html;
    }

    loadSettings() {
        // Load from localStorage
        const settings = JSON.parse(localStorage.getItem('systemSettings') || '{}');

        document.getElementById('systemName').value = settings.systemName || 'מערכת שידוכים';
        document.getElementById('adminEmail').value = settings.adminEmail || '';
        document.getElementById('maxMatchPercentage').value = settings.maxMatchPercentage || '70';
        document.getElementById('matchTimeout').value = settings.matchTimeout || '7';
        document.getElementById('systemDescription').value = settings.systemDescription || '';

        // Save settings button
        document.getElementById('btnSaveSettings').addEventListener('click', () => this.saveSettings());
    }

    saveSettings() {
        const settings = {
            systemName: document.getElementById('systemName').value,
            adminEmail: document.getElementById('adminEmail').value,
            maxMatchPercentage: document.getElementById('maxMatchPercentage').value,
            matchTimeout: document.getElementById('matchTimeout').value,
            systemDescription: document.getElementById('systemDescription').value
        };

        localStorage.setItem('systemSettings', JSON.stringify(settings));
        this.showMessage('✅ הגדרות נשמרו בהצלחה!', 'success');
    }

    getStatusLabel(status) {
        const labels = {
            'registration': '📝 בהרשמה',
            'active': '✅ פעיל',
            'in_process': '💬 בתהליך',
            'paused': '⏸️ בהשהיה',
            'married': '💍 מאורס',
            'archive': '🗂️ ארכיון',
            'not_wanted': '❌ לא רצוי'
        };
        return labels[status] || status;
    }

    showMessage(message, type) {
        const container = document.getElementById('messageContainer');
        const className = type === 'error' ? 'error-message' : 'success-message';
        container.innerHTML = `<div class="${className}">${message}</div>`;

        setTimeout(() => {
            container.innerHTML = '';
        }, 3000);
    }
}

// Global instance
let adminDashboard;

// Initialize when page loads
document.addEventListener('DOMContentLoaded', () => {
    adminDashboard = new AdminDashboard();
});
