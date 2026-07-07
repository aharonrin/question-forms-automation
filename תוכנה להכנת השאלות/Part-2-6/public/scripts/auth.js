// Authentication utilities

class AuthManager {
    constructor() {
        this.token = localStorage.getItem('token');
        this.user = JSON.parse(localStorage.getItem('user') || '{}');
    }

    isLoggedIn() {
        return !!this.token && !!this.user.userId && !this.isTokenExpired();
    }

    // Login tokens are valid for 24h (server-side exp). A stale token in
    // localStorage used to render the app normally and then fail every save with a
    // cryptic "אין הרשאה" — so treat an expired token as logged-out up front.
    isTokenExpired() {
        if (!this.token) return true;
        try {
            // base64url -> base64 incl. the padding atob() insists on
            const seg = this.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            const payload = JSON.parse(atob(seg + '='.repeat((4 - seg.length % 4) % 4)));
            return !!payload.exp && payload.exp * 1000 < Date.now();
        } catch {
            return false;   // undecodable token — let the server decide
        }
    }

    getUser() {
        return this.user;
    }

    getToken() {
        return this.token;
    }

    hasPermission(permission) {
        if (this.user.userType === 'main_admin') return true;
        return this.user.permissions && this.user.permissions.includes(permission);
    }

    hasPermissions(permissions) {
        return permissions.every(p => this.hasPermission(p));
    }

    getUserType() {
        return this.user.userType;
    }

    async login(username, password) {
        try {
            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ username, password })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'שגיאה בהתחברות');
            }

            this.token = data.token;
            this.user = data.user;

            localStorage.setItem('token', this.token);
            localStorage.setItem('user', JSON.stringify(this.user));

            return { success: true, user: this.user };
        } catch (error) {
            console.error('Login failed:', error);
            throw error;
        }
    }

    logout() {
        this.token = null;
        this.user = {};
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login.html';
    }

    async changePassword(oldPassword, newPassword) {
        try {
            const response = await fetch('/api/auth/change-password', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.token}`
                },
                body: JSON.stringify({ oldPassword, newPassword })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'שגיאה בשינוי סיסמא');
            }

            return { success: true };
        } catch (error) {
            console.error('Password change failed:', error);
            throw error;
        }
    }

    async fetchUserData() {
        try {
            const response = await fetch('/api/auth/me', {
                headers: {
                    'Authorization': `Bearer ${this.token}`
                }
            });

            if (!response.ok) {
                throw new Error('Failed to fetch user data');
            }

            const data = await response.json();
            this.user = data;
            localStorage.setItem('user', JSON.stringify(this.user));
            return data;
        } catch (error) {
            console.error('Fetch user data failed:', error);
            this.logout();
        }
    }
}

// Initialize global auth manager
const auth = new AuthManager();

// Check authentication on page load
document.addEventListener('DOMContentLoaded', () => {
    if (!auth.isLoggedIn() && window.location.pathname !== '/login.html' && !window.location.pathname.endsWith('login.html')) {
        // clear whatever stale session made the check fail BEFORE redirecting,
        // so the login page can never bounce us straight back here (loop guard)
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login.html';
    }
});

// Session-expiry guard for tabs that stay open past the token's 24h lifetime:
// any API call answered with 401 while we hold a token means the login is no
// longer valid — explain and return to the login page instead of leaving the
// user with unexplained "אין הרשאה" alerts. Auth endpoints are excluded (a wrong
// password is also a 401 and must stay on the login form).
(() => {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const res = await origFetch(input, init);
        try {
            const url = (typeof input === 'string') ? input : ((input && input.url) || '');
            const onLogin = window.location.pathname.endsWith('login.html');
            if (res.status === 401 && auth.getToken() && !onLogin
                && url.includes('/api/') && !url.includes('/api/auth/')) {
                alert((typeof i18n !== 'undefined') ? i18n.t('session_expired')
                      : 'פג תוקף ההתחברות — נא להתחבר מחדש');
                auth.logout();
            }
        } catch { /* never break the caller */ }
        return res;
    };
})();
