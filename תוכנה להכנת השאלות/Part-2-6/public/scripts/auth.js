// Authentication utilities

class AuthManager {
    constructor() {
        this.token = localStorage.getItem('token');
        this.user = JSON.parse(localStorage.getItem('user') || '{}');
    }

    isLoggedIn() {
        return !!this.token && !!this.user.userId;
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
        window.location.href = '/login.html';
    }
});
