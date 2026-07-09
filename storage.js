// Talks to the FastAPI backend defined in server.py, which stores
// everything (recipe data + ratings + comments) in one recipes.json
// file.
//
// IMPORTANT: replace YOUR-RENDER-APP-NAME below with your actual Render
// URL (check your Render dashboard - Claude cannot guess the random
// suffix Render assigns). Every install of this extension, on every
// computer, must point at this SAME url - that's what makes ratings
// and comments shared/persistent across installs instead of each
// machine having its own isolated data.
//
// Ratings and comments both carry a username - just a locally-cached
// display name, not an account - so a user can update their own
// rating and edit/delete their own comments.

const API = "https://nutricanada-backend.onrender.com/api";

const RecipeStorage = {
  // --- Local display name (cached in chrome.storage.local) ---

  async getUsername() {
    const data = await chrome.storage.local.get(['username']);
    return data.username || null;
  },

  async setUsername(name) {
    await chrome.storage.local.set({ username: name });
  },

  // --- Ratings (one per user - submitting again updates it) ---

  async getRatingStats(url) {
    const res = await fetch(`${API}/recipes/stats?url=${encodeURIComponent(url)}`);
    if (!res.ok) throw new Error(`Could not load rating stats (${res.status})`);
    const data = await res.json();
    return { average: data.average || 0, count: data.count || 0 };
  },

  async getUserRating(url, username) {
    if (!username) return null;
    const res = await fetch(
      `${API}/recipes/rating?url=${encodeURIComponent(url)}&username=${encodeURIComponent(username)}`
    );
    if (!res.ok) throw new Error(`Could not load your rating (${res.status})`);
    const data = await res.json();
    return data.rating ?? null;
  },

  async submitRating(url, username, rating) {
    const res = await fetch(`${API}/ratings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, username, rating })
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Could not submit rating (${res.status})`);
    }
    return res.json();
  },

  // --- Comments ---

  async getComments(url) {
    const res = await fetch(`${API}/recipes/comments?url=${encodeURIComponent(url)}`);
    if (!res.ok) throw new Error(`Could not load comments (${res.status})`);
    return res.json(); // array of {id, username, text, likes, replies}, newest first
  },

  async addComment(url, username, text) {
    const res = await fetch(`${API}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, username, comment: text })
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Could not submit comment (${res.status})`);
    }
    return res.json();
  },

  async editComment(url, commentId, username, text) {
    const res = await fetch(`${API}/comments/${commentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, username, comment: text })
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Could not update comment (${res.status})`);
    }
    return res.json();
  },

  async deleteComment(url, commentId, username) {
    const res = await fetch(
      `${API}/comments/${commentId}?url=${encodeURIComponent(url)}&username=${encodeURIComponent(username)}`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Could not delete comment (${res.status})`);
    }
    return res.json();
  },

  async likeComment(url, commentId) {
    const res = await fetch(`${API}/comments/${commentId}/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Could not like comment (${res.status})`);
    }
    return res.json();
  },

  async replyToComment(url, commentId, username, text) {
    const res = await fetch(`${API}/comments/${commentId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, username, text })
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Could not submit reply (${res.status})`);
    }
    return res.json();
  }
};
