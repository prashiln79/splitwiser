(function () {
  var PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser';

  // 1. Light / Dark Theme Persistence
  var root = document.documentElement;
  var themeToggle = document.getElementById('theme-toggle');
  var sunIcon = document.getElementById('icon-sun');
  var moonIcon = document.getElementById('icon-moon');

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (sunIcon && moonIcon) {
      var isDark = theme === 'dark';
      sunIcon.style.display = isDark ? 'block' : 'none';
      moonIcon.style.display = isDark ? 'none' : 'block';
    }
  }

  var savedTheme = null;
  try {
    savedTheme = localStorage.getItem('splitwiser_site_theme');
  } catch (e) {}

  var initialTheme =
    savedTheme === 'dark' || savedTheme === 'light'
      ? savedTheme
      : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  applyTheme(initialTheme);

  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try {
        localStorage.setItem('splitwiser_site_theme', next);
      } catch (e) {}
    });
  }

  // 2. Hero Signature Interactive Workflow Card
  var widget = document.getElementById('hero-widget');
  var planCards = document.querySelectorAll('.plan-card');
  var expandBtn = document.getElementById('toggle-card-options');
  var ctaEl = document.getElementById('hero-primary-cta');
  var summaryEl = document.getElementById('card-selected-summary');

  var WORKFLOW_DETAILS = {
    personal: {
      summary:
        'Includes dedicated Personal expense tracking with smart on-device categories, budgets, and offline SQLite sync.',
      ctaText: 'Get Splitwiser on Google Play',
      solidCta: false
    },
    trips: {
      summary:
        'Great for travel groups & friends: isolate multi-currency balances, toggle Simplify Debts, and split 6 ways.',
      ctaText: 'Get Splitwiser on Google Play',
      solidCta: false
    },
    home: {
      summary:
        'Built for roommates, couples & families: custom templates, shared budgets with alerts, receipts & CSV exports.',
      ctaText: 'Download Free on Google Play',
      solidCta: true
    }
  };

  function selectWorkflowCard(card) {
    var mode = card.getAttribute('data-mode') || 'personal';
    var info = WORKFLOW_DETAILS[mode] || WORKFLOW_DETAILS.personal;

    planCards.forEach(function (other) {
      var isMatch = other === card;
      other.classList.toggle('is-selected', isMatch);
      other.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
    });

    if (summaryEl) {
      summaryEl.textContent = info.summary;
    }

    if (ctaEl) {
      ctaEl.textContent = info.ctaText;
      ctaEl.classList.toggle('is-solid-emerald', !!info.solidCta);
    }
  }

  planCards.forEach(function (card) {
    card.addEventListener('click', function () {
      selectWorkflowCard(card);
    });
  });

  if (expandBtn && widget) {
    expandBtn.addEventListener('click', function () {
      var expanded = widget.classList.toggle('is-expanded');
      expandBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      expandBtn.textContent = expanded ? 'Show compact view' : 'View all workflows';
    });
  }

  // 3. Enforce verified Google Play URL across all direct store CTAs
  document.querySelectorAll('[data-play-cta]').forEach(function (link) {
    link.setAttribute('href', PLAY_STORE_URL);
  });
})();
