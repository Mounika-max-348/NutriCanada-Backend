// Main content script for NutriCanada Community Feedback
// Detects Canada Food Guide recipe pages and injects the feedback section.
//
// Identity model: a username is just a display name typed once and
// cached in chrome.storage.local - no account, no password. It's used
// for two things: (1) each user gets exactly ONE rating per recipe -
// rating again updates it instead of adding a new one, and (2) a user
// can edit/delete comments where comment.username matches their own
// cached name. This is a deliberate simplification, not real auth.

const INITIAL_COMMENTS_SHOWN = 5;
const AVATAR_COLORS = [
  '#e57373', '#f06292', '#ba68c8', '#9575cd', '#7986cb',
  '#4fc3f7', '#4db6ac', '#81c784', '#ffb74d', '#a1887f'
];

const ICONS = {
  heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>',
  reply: '<polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>',
  edit: '<path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>',
  trash: '<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>'
};

function icon(name) {
  return `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
}

let currentUsername = null;
let commentsExpanded = false;            // show-more state, reset on refresh
const likedThisSession = new Set();      // comment ids liked during this tab session
const expandedReplies = new Set();       // comment ids whose replies are shown

// Initialize the extension
async function initializeExtension() {
  if (!isRecipePage()) {
    return;
  }
  currentUsername = await RecipeStorage.getUsername();
  await injectFeedbackSection();
}

// Detect if the current page is a Canada Food Guide recipe page.
function isRecipePage() {
  const url = new URL(window.location.href);

  if (url.hostname !== 'www.canada.ca') {
    return false;
  }

  const recipePathPattern = new RegExp(
    '^/(' +
      'en/health-canada/services/food-guide/eating-support/kitchen/recipes/[^/]+\\.html' +
      '|' +
      'fr/sante-canada/services/guide-alimentaire/manger-favoriser/cuisine/recettes/[^/]+\\.html' +
    ')$',
    'i'
  );

  if (!recipePathPattern.test(url.pathname)) {
    return false;
  }

  const hasRecipeContent =
    document.querySelector('h1') &&
    Array.from(document.querySelectorAll('h2')).some(h =>
      /ingredients|directions|ingr[ée]dients|pr[ée]paration/i.test(h.textContent)
    );

  return !!hasRecipeContent;
}

function findFooter() {
  const footerSelectors = [
    '#wb-info',
    'gcds-footer',
    'footer[role="contentinfo"]',
    'footer.gc-footer',
    'footer'
  ];

  for (const selector of footerSelectors) {
    const el = document.querySelector(selector);
    if (el) return el;
  }
  return null;
}

function getFallbackInjectionPoint() {
  const candidates = [
    document.querySelector('main'),
    document.querySelector('[role="main"]'),
    document.querySelector('.content'),
    document.querySelector('.main-content'),
    document.querySelector('article'),
    document.querySelector('.recipe'),
    document.body
  ];

  for (const element of candidates) {
    if (element && element.offsetHeight > 100) {
      return element;
    }
  }
  return document.body;
}

function insertContainer(container) {
  const footer = findFooter();
  if (footer && footer.parentNode) {
    footer.parentNode.insertBefore(container, footer);
    return;
  }
  getFallbackInjectionPoint().appendChild(container);
}

// --- Avatars -----------------------------------------------------------

function avatarColor(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function avatarHTML(name, small) {
  const initial = (name || '?').trim().charAt(0) || '?';
  const cls = small ? 'nutricanada-avatar nutricanada-avatar-sm' : 'nutricanada-avatar';
  return `<div class="${cls}" style="background-color:${avatarColor(name || '?')}">${escapeHtml(initial)}</div>`;
}

// --- Top-level render ----------------------------------------------------

function renderFeedbackHTML(ratingStats, myRating, comments) {
  const count = comments.length;
  const visible = commentsExpanded ? comments : comments.slice(0, INITIAL_COMMENTS_SHOWN);
  const hasMore = count > INITIAL_COMMENTS_SHOWN;

  return `
    <div class="nutricanada-feedback-title">
      \u2b50 Community Feedback
    </div>

    <div class="nutricanada-rating-section">
      <div class="nutricanada-rating-stats">
        <div class="nutricanada-stars-display">
          ${generateStarsDisplay(ratingStats.average)}
        </div>
        <div>
          <div class="nutricanada-rating-text">
            ${ratingStats.average}/5
            <span class="nutricanada-rating-count">(${ratingStats.count} ${ratingStats.count === 1 ? 'rating' : 'ratings'})</span>
          </div>
          ${myRating ? `
            <div class="nutricanada-your-rating">
              You rated this <span class="stars">${generateStarsDisplay(myRating)}</span>
              <button class="nutricanada-link-btn" id="nutricanada-add-rating-btn">Change</button>
            </div>
          ` : ''}
        </div>
      </div>
      ${!myRating ? `
        <button class="nutricanada-button" id="nutricanada-add-rating-btn">
          Rate Recipe
        </button>
      ` : ''}
    </div>

    <div class="nutricanada-comments-section">
      <div class="nutricanada-comments-title">
        <span class="nutricanada-comments-count">${count}</span> Comments
      </div>

      ${renderComposerHTML()}

      <ul class="nutricanada-comments-list" id="nutricanada-comments-list">
        ${generateCommentsHTML(visible)}
      </ul>
      ${hasMore ? `
        <button class="nutricanada-show-more-btn" id="nutricanada-toggle-comments-btn">
          ${commentsExpanded ? 'Show less' : `Show ${count - INITIAL_COMMENTS_SHOWN} more comments`}
        </button>
      ` : ''}
    </div>
  `;
}

function renderComposerHTML() {
  return `
    <div class="nutricanada-composer">
      ${avatarHTML(currentUsername)}
      <div class="nutricanada-composer-input-wrap">
        <textarea id="nutricanada-composer-textarea" placeholder="Add a comment..." rows="1"></textarea>
        <div class="nutricanada-composer-actions" id="nutricanada-composer-actions" style="display:none;">
          <button class="nutricanada-button nutricanada-button-secondary nutricanada-button-small" id="nutricanada-composer-cancel">Cancel</button>
          <button class="nutricanada-button nutricanada-button-small" id="nutricanada-composer-submit" disabled>Comment</button>
        </div>
      </div>
    </div>
  `;
}

// Inject the feedback section
async function injectFeedbackSection() {
  const container = document.createElement('div');
  container.id = 'nutricanada-feedback-root';
  container.className = 'nutricanada-feedback-container';
  container.innerHTML = `<div class="nutricanada-empty-state">Loading community feedback...</div>`;

  insertContainer(container);

  if (!document.getElementById('nutricanada-modal-root')) {
    const modalRoot = document.createElement('div');
    modalRoot.id = 'nutricanada-modal-root';
    document.body.appendChild(modalRoot);
  }

  await refreshFeedbackSection(window.location.href);
}

function generateStarsDisplay(rating) {
  const fullStars = Math.floor(rating);
  const hasHalf = rating % 1 >= 0.5;
  const emptyStars = 5 - fullStars - (hasHalf ? 1 : 0);

  let stars = '\u2605'.repeat(fullStars);
  if (hasHalf) stars += '\u00bd';
  stars += '\u2606'.repeat(emptyStars);

  return stars;
}

// --- Comments list ---------------------------------------------------------

function generateCommentsHTML(comments) {
  if (!comments || comments.length === 0) {
    return '<div class="nutricanada-empty-state">No comments yet. Be the first to share your thoughts!</div>';
  }
  return comments.map(commentItemHTML).join('');
}

function commentItemHTML(comment) {
  const liked = likedThisSession.has(comment.id);
  const replies = comment.replies || [];
  const isOwner = currentUsername && comment.username === currentUsername;
  const repliesOpen = expandedReplies.has(comment.id);

  return `
    <li class="nutricanada-comment-item" id="comment-${comment.id}">
      ${avatarHTML(comment.username)}
      <div class="nutricanada-comment-body">
        <div class="nutricanada-comment-header">
          <span class="nutricanada-comment-user">${escapeHtml(comment.username)}</span>
          ${isOwner ? '<span class="nutricanada-you-badge">You</span>' : ''}
        </div>

        <div class="nutricanada-comment-text-slot" id="comment-text-slot-${comment.id}">
          <div class="nutricanada-comment-text">${escapeHtml(comment.text)}</div>
        </div>

        <div class="nutricanada-comment-footer">
          <button
            class="nutricanada-icon-btn nutricanada-like-btn${liked ? ' liked' : ''}"
            data-comment-id="${comment.id}"
            ${liked ? 'disabled' : ''}
          >${icon('heart')} ${comment.likes || 0}</button>
          <button class="nutricanada-icon-btn nutricanada-reply-btn" data-comment-id="${comment.id}">
            ${icon('reply')} Reply
          </button>
          ${isOwner ? `
            <button class="nutricanada-icon-btn nutricanada-edit-btn" data-comment-id="${comment.id}">
              ${icon('edit')} Edit
            </button>
            <button class="nutricanada-icon-btn danger nutricanada-delete-btn" data-comment-id="${comment.id}">
              ${icon('trash')} Delete
            </button>
          ` : ''}
        </div>

        <div class="nutricanada-reply-composer-slot" id="reply-slot-${comment.id}"></div>

        ${replies.length ? `
          <button class="nutricanada-view-replies-btn" data-comment-id="${comment.id}">
            <span class="nutricanada-reply-toggle-icon${repliesOpen ? ' expanded' : ''}">\u25be</span>
            ${repliesOpen ? 'Hide' : 'View'} ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}
          </button>
          <ul class="nutricanada-replies-list" style="display:${repliesOpen ? 'block' : 'none'};">
            ${replies.map(replyItemHTML).join('')}
          </ul>
        ` : ''}
      </div>
    </li>
  `;
}

function replyItemHTML(reply) {
  return `
    <li class="nutricanada-reply-item">
      ${avatarHTML(reply.username, true)}
      <div class="nutricanada-reply-body">
        <span class="nutricanada-reply-user">${escapeHtml(reply.username)}</span>
        <div class="nutricanada-reply-text">${escapeHtml(reply.text)}</div>
      </div>
    </li>
  `;
}

// --- Event wiring ------------------------------------------------------------

function attachEventListeners(recipeUrl) {
  const addRatingBtn = document.getElementById('nutricanada-add-rating-btn');
  if (addRatingBtn) {
    addRatingBtn.addEventListener('click', () => showRatingModal(recipeUrl));
  }

  const toggleBtn = document.getElementById('nutricanada-toggle-comments-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', async () => {
      commentsExpanded = !commentsExpanded;
      await refreshFeedbackSection(recipeUrl);
    });
  }

  attachComposerListeners(recipeUrl);

  document.querySelectorAll('.nutricanada-like-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const commentId = e.currentTarget.dataset.commentId;
      if (likedThisSession.has(commentId)) return;
      try {
        likedThisSession.add(commentId);
        await RecipeStorage.likeComment(recipeUrl, commentId);
        await refreshFeedbackSection(recipeUrl);
      } catch (err) {
        likedThisSession.delete(commentId);
        alert(`Could not like comment: ${err.message}`);
      }
    });
  });

  document.querySelectorAll('.nutricanada-reply-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      toggleReplyForm(recipeUrl, e.currentTarget.dataset.commentId);
    });
  });

  document.querySelectorAll('.nutricanada-view-replies-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const commentId = e.currentTarget.dataset.commentId;
      if (expandedReplies.has(commentId)) {
        expandedReplies.delete(commentId);
      } else {
        expandedReplies.add(commentId);
      }
      refreshFeedbackSection(recipeUrl);
    });
  });

  document.querySelectorAll('.nutricanada-edit-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      showEditForm(recipeUrl, e.currentTarget.dataset.commentId);
    });
  });

  document.querySelectorAll('.nutricanada-delete-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const commentId = e.currentTarget.dataset.commentId;
      if (!confirm('Delete this comment? This cannot be undone.')) return;
      try {
        await RecipeStorage.deleteComment(recipeUrl, commentId, currentUsername);
        await refreshFeedbackSection(recipeUrl);
      } catch (err) {
        alert(`Could not delete comment: ${err.message}`);
      }
    });
  });
}

// Top composer: expands into Cancel/Comment buttons on focus, like YouTube.
function attachComposerListeners(recipeUrl) {
  const textarea = document.getElementById('nutricanada-composer-textarea');
  const actions = document.getElementById('nutricanada-composer-actions');
  const submitBtn = document.getElementById('nutricanada-composer-submit');
  const cancelBtn = document.getElementById('nutricanada-composer-cancel');
  if (!textarea) return;

  textarea.addEventListener('focus', () => {
    actions.style.display = 'flex';
  });

  textarea.addEventListener('input', () => {
    submitBtn.disabled = textarea.value.trim().length === 0;
    textarea.style.height = 'auto';
    textarea.style.height = textarea.scrollHeight + 'px';
  });

  cancelBtn.addEventListener('click', () => {
    textarea.value = '';
    submitBtn.disabled = true;
    actions.style.display = 'none';
    textarea.style.height = 'auto';
    textarea.blur();
  });

  submitBtn.addEventListener('click', async () => {
    const text = textarea.value.trim();
    if (!text) return;

    const username = await ensureUsername();
    if (!username) return;

    try {
      await RecipeStorage.addComment(recipeUrl, username, text);
      commentsExpanded = true; // so the person can see their own new comment
      await refreshFeedbackSection(recipeUrl);
    } catch (err) {
      alert(`Could not submit comment: ${err.message}`);
    }
  });
}

// Inline reply composer under a specific comment.
function toggleReplyForm(recipeUrl, commentId) {
  const slot = document.getElementById(`reply-slot-${commentId}`);
  if (!slot) return;

  if (slot.dataset.open === 'true') {
    slot.innerHTML = '';
    slot.dataset.open = 'false';
    return;
  }

  slot.dataset.open = 'true';
  slot.innerHTML = `
    <div class="nutricanada-inline-composer">
      ${avatarHTML(currentUsername, true)}
      <div style="flex:1;">
        <textarea placeholder="Reply..." id="reply-textarea-${commentId}" rows="1"></textarea>
        <div class="nutricanada-inline-composer-actions">
          <button class="nutricanada-button nutricanada-button-secondary nutricanada-button-small" id="reply-cancel-${commentId}">Cancel</button>
          <button class="nutricanada-button nutricanada-button-small" id="reply-submit-${commentId}">Reply</button>
        </div>
      </div>
    </div>
  `;

  const textarea = document.getElementById(`reply-textarea-${commentId}`);
  textarea.focus();

  document.getElementById(`reply-cancel-${commentId}`).addEventListener('click', () => {
    slot.innerHTML = '';
    slot.dataset.open = 'false';
  });

  document.getElementById(`reply-submit-${commentId}`).addEventListener('click', async () => {
    const text = textarea.value.trim();
    if (!text) return;

    const username = await ensureUsername();
    if (!username) return;

    try {
      await RecipeStorage.replyToComment(recipeUrl, commentId, username, text);
      expandedReplies.add(commentId);
      await refreshFeedbackSection(recipeUrl);
    } catch (err) {
      alert(`Could not submit reply: ${err.message}`);
    }
  });
}

// Inline edit form, replacing a comment's text with a textarea.
function showEditForm(recipeUrl, commentId) {
  const slot = document.getElementById(`comment-text-slot-${commentId}`);
  if (!slot) return;

  const currentText = slot.querySelector('.nutricanada-comment-text').textContent;

  slot.innerHTML = `
    <div class="nutricanada-inline-composer" style="margin-top:0;">
      <div style="flex:1;">
        <textarea id="edit-textarea-${commentId}" rows="2">${escapeHtml(currentText)}</textarea>
        <div class="nutricanada-inline-composer-actions">
          <button class="nutricanada-button nutricanada-button-secondary nutricanada-button-small" id="edit-cancel-${commentId}">Cancel</button>
          <button class="nutricanada-button nutricanada-button-small" id="edit-save-${commentId}">Save</button>
        </div>
      </div>
    </div>
  `;

  const textarea = document.getElementById(`edit-textarea-${commentId}`);
  textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);

  document.getElementById(`edit-cancel-${commentId}`).addEventListener('click', () => {
    slot.innerHTML = `<div class="nutricanada-comment-text">${escapeHtml(currentText)}</div>`;
  });

  document.getElementById(`edit-save-${commentId}`).addEventListener('click', async () => {
    const newText = textarea.value.trim();
    if (!newText) return;
    try {
      await RecipeStorage.editComment(recipeUrl, commentId, currentUsername, newText);
      await refreshFeedbackSection(recipeUrl);
    } catch (err) {
      alert(`Could not save comment: ${err.message}`);
    }
  });
}

// --- Rating modal (pre-filled with the user's existing rating, if any) ---

function showRatingModal(recipeUrl, existingRating) {
  let selectedRating = existingRating || 0;

  const modalHtml = `
    <div class="nutricanada-modal-overlay" id="rating-modal-overlay">
      <div class="nutricanada-modal">
        <button class="nutricanada-modal-close" id="close-rating-modal">\u2715</button>
        <h2 class="nutricanada-modal-title">${existingRating ? 'Update Your Rating' : 'Rate This Recipe'}</h2>

        <div class="nutricanada-form-group">
          <div id="star-rating" style="font-size: 2rem; cursor: pointer;">
            ${[1, 2, 3, 4, 5].map(n => `<span class="nutricanada-star ${n <= selectedRating ? 'filled' : 'empty'}" data-rating="${n}">${n <= selectedRating ? '\u2605' : '\u2606'}</span>`).join('')}
          </div>
          <div id="rating-selected" style="margin-top: 0.5rem; color: #666;">${selectedRating ? `${selectedRating} Star${selectedRating !== 1 ? 's' : ''}` : 'Select a rating'}</div>
        </div>

        <div class="nutricanada-modal-buttons">
          <button class="nutricanada-button nutricanada-button-secondary" id="cancel-rating">Cancel</button>
          <button class="nutricanada-button" id="submit-rating" ${selectedRating ? '' : 'disabled'}>${existingRating ? 'Update Rating' : 'Submit Rating'}</button>
        </div>
      </div>
    </div>
  `;

  const modalRoot = document.getElementById('nutricanada-modal-root');
  modalRoot.innerHTML = modalHtml;

  const stars = document.querySelectorAll('#star-rating .nutricanada-star');
  const ratingText = document.getElementById('rating-selected');
  const submitBtn = document.getElementById('submit-rating');

  stars.forEach(star => {
    star.addEventListener('click', (e) => {
      selectedRating = parseInt(e.target.dataset.rating);
      ratingText.textContent = `${selectedRating} Star${selectedRating !== 1 ? 's' : ''}`;
      submitBtn.disabled = false;

      stars.forEach(s => {
        if (parseInt(s.dataset.rating) <= selectedRating) {
          s.classList.add('filled');
          s.classList.remove('empty');
          s.textContent = '\u2605';
        } else {
          s.classList.remove('filled');
          s.classList.add('empty');
          s.textContent = '\u2606';
        }
      });
    });
  });

  submitBtn.addEventListener('click', async () => {
    if (selectedRating > 0) {
      try {
        const username = await ensureUsername();
        if (!username) return;
        await RecipeStorage.submitRating(recipeUrl, username, selectedRating);
        closeModal();
        await refreshFeedbackSection(recipeUrl);
      } catch (err) {
        alert(`Could not submit rating: ${err.message}`);
      }
    }
  });

  document.getElementById('cancel-rating').addEventListener('click', closeModal);
  document.getElementById('rating-modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'rating-modal-overlay') closeModal();
  });
  document.getElementById('close-rating-modal').addEventListener('click', closeModal);
}

// Ensures we have a display name, prompting for one (once) if needed.
// Returns the username, or null if the person cancelled.
function ensureUsername() {
  if (currentUsername) return Promise.resolve(currentUsername);

  return new Promise((resolve) => {
    const modalHtml = `
      <div class="nutricanada-modal-overlay" id="username-modal-overlay">
        <div class="nutricanada-modal">
          <button class="nutricanada-modal-close" id="close-username-modal">\u2715</button>
          <h2 class="nutricanada-modal-title">What's your name?</h2>
          <div class="nutricanada-form-group">
            <label class="nutricanada-form-label">Display name</label>
            <input
              class="nutricanada-form-input"
              id="username-input"
              placeholder="e.g. Jane"
              maxlength="50"
            />
            <div class="nutricanada-username-hint">
              Shown next to comments and ratings you post. No account or password needed.
            </div>
          </div>
          <div class="nutricanada-modal-buttons">
            <button class="nutricanada-button nutricanada-button-secondary" id="cancel-username">Cancel</button>
            <button class="nutricanada-button" id="submit-username">Continue</button>
          </div>
        </div>
      </div>
    `;

    const modalRoot = document.getElementById('nutricanada-modal-root');
    modalRoot.innerHTML = modalHtml;

    const input = document.getElementById('username-input');
    input.focus();

    const finish = async (name) => {
      if (name) {
        currentUsername = name;
        await RecipeStorage.setUsername(name);
      }
      closeModal();
      resolve(name || null);
    };

    document.getElementById('submit-username').addEventListener('click', () => {
      finish(input.value.trim());
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(input.value.trim());
    });
    document.getElementById('cancel-username').addEventListener('click', () => finish(null));
    document.getElementById('close-username-modal').addEventListener('click', () => finish(null));
    document.getElementById('username-modal-overlay').addEventListener('click', (e) => {
      if (e.target.id === 'username-modal-overlay') finish(null);
    });
  });
}

function closeModal() {
  const modalRoot = document.getElementById('nutricanada-modal-root');
  if (modalRoot) {
    modalRoot.innerHTML = '';
  }
}

// Refresh feedback section - pulls fresh stats + comments from the backend.
async function refreshFeedbackSection(recipeUrl) {
  const container = document.getElementById('nutricanada-feedback-root');
  if (!container) return;

  const [ratingStats, comments, myRating] = await Promise.all([
    RecipeStorage.getRatingStats(recipeUrl),
    RecipeStorage.getComments(recipeUrl),
    currentUsername ? RecipeStorage.getUserRating(recipeUrl, currentUsername) : Promise.resolve(null)
  ]);

  container.innerHTML = renderFeedbackHTML(ratingStats, myRating, comments);
  attachEventListeners(recipeUrl);

  // The "Change" link on an already-submitted rating needs the existing
  // value pre-filled into the modal.
  const changeRatingBtn = document.getElementById('nutricanada-add-rating-btn');
  if (changeRatingBtn && myRating) {
    changeRatingBtn.replaceWith(changeRatingBtn.cloneNode(true));
    document.getElementById('nutricanada-add-rating-btn')
      .addEventListener('click', () => showRatingModal(recipeUrl, myRating));
  }
}

function escapeHtml(text) {
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return String(text).replace(/[&<>"']/g, m => map[m]);
}

// Initialize on page load
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeExtension);
} else {
  initializeExtension();
}
