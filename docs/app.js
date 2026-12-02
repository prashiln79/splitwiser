(function () {
  var PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser';

  // 1. Theme Toggle (Light / Dark matching system preference or user toggle)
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
    savedTheme ||
    (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light');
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

  // 2. Mobile Navigation Drawer
  var menuBtn = document.getElementById('mobile-menu-btn');
  var drawer = document.getElementById('mobile-drawer');
  if (menuBtn && drawer) {
    menuBtn.addEventListener('click', function () {
      var isOpen = drawer.classList.toggle('is-open');
      menuBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });

    drawer.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', function () {
        drawer.classList.remove('is-open');
        menuBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // 3. Hero Interactive Capability Switcher (verified product capabilities only)
  var tabButtons = document.querySelectorAll('[data-hero-tab]');
  var tabTitleEl = document.getElementById('hero-tab-title');
  var tabDescEl = document.getElementById('hero-tab-desc');

  var TAB_COPY = {
    personal: {
      title: 'Personal Expenses & Smart Categories',
      desc: 'Log daily spending in a dedicated Personal ledger with automatic on-device category prediction, custom notes, and local receipt photos.'
    },
    splits: {
      title: 'Six Verified Split Methods & Multi-Payer Bills',
      desc: 'Split equally, by exact amounts, percentages, weighted shares, custom adjustments, or itemized line items—with one or multiple co-payers.'
    },
    balances: {
      title: 'Net Balances & Debt Simplification',
      desc: 'See exact "You are owed" and "You owe" totals per currency, simplify transfers inside groups, and record manual settlements cleanly.'
    },
    stats: {
      title: 'Monthly Insights & Group Budgets',
      desc: 'Inspect Daily, Weekly, and 6-Month trends, category donut charts, subcategory drill-downs, and shared budget thresholds.'
    }
  };

  tabButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-hero-tab');
      var entry = TAB_COPY[key];
      if (!entry) return;

      tabButtons.forEach(function (other) {
        var active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', active ? 'true' : 'false');
      });

      if (tabTitleEl) tabTitleEl.textContent = entry.title;
      if (tabDescEl) tabDescEl.textContent = entry.desc;
    });
  });

  // 4. Image Lightbox Modal
  var lightbox = document.getElementById('lightbox');
  var lightboxImg = document.getElementById('lightbox-img');
  var lightboxTitle = document.getElementById('lightbox-title');
  var lightboxCaption = document.getElementById('lightbox-caption');
  var lightboxClose = document.getElementById('lightbox-close');

  function openLightbox(src, title, caption) {
    if (!lightbox || !lightboxImg) return;
    lightboxImg.src = src;
    lightboxImg.alt = title;
    if (lightboxTitle) lightboxTitle.textContent = title;
    if (lightboxCaption) lightboxCaption.textContent = caption;
    lightbox.classList.add('is-open');
    lightbox.setAttribute('aria-hidden', 'false');
  }

  function closeLightbox() {
    if (!lightbox) return;
    lightbox.classList.remove('is-open');
    lightbox.setAttribute('aria-hidden', 'true');
  }

  document.querySelectorAll('[data-lightbox-src]').forEach(function (card) {
    card.addEventListener('click', function () {
      openLightbox(
        card.getAttribute('data-lightbox-src') || '',
        card.getAttribute('data-lightbox-title') || 'Splitwiser Visual',
        card.getAttribute('data-lightbox-caption') || ''
      );
    });
  });

  if (lightboxClose) {
    lightboxClose.addEventListener('click', closeLightbox);
  }
  if (lightbox) {
    lightbox.addEventListener('click', function (ev) {
      if (ev.target === lightbox) closeLightbox();
    });
  }
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') closeLightbox();
  });

  // Ensure every direct Play Store CTA points cleanly to the official listing
  document.querySelectorAll('[data-play-cta]').forEach(function (el) {
    el.setAttribute('href', PLAY_STORE_URL);
  });
})();
