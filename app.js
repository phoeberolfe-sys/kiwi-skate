/* =========================================================
   KiwiSkate — App Logic
   ========================================================= */

(function () {
  'use strict';

  // ============================================================
  // THEME-COLOR — match phone status bar to visible background
  // ============================================================
  const themeColorMeta = document.getElementById('theme-color-meta');
  const THEME_DEFAULT = '#ffffff';
  const THEME_OVERLAY = '#f0f4f8';

  function updateThemeColor() {
    const anyOpen = document.querySelector('.skill-detail-overlay.open, .workout-detail-overlay.open, .workout-builder-overlay.open, .skill-picker-overlay.open');
    if (themeColorMeta) themeColorMeta.content = anyOpen ? THEME_OVERLAY : THEME_DEFAULT;
  }

  // Watch for overlay open/close via class changes
  new MutationObserver(updateThemeColor).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });

  // ============================================================
  // FIREBASE FIRESTORE — Sync layer
  // ============================================================
  const firebaseConfig = {
    apiKey: "AIzaSyBNn57Z1X4Q8PLrPA2Vc1mBAT12gIEe9wU",
    authDomain: "kiwiskate-6a738.firebaseapp.com",
    projectId: "kiwiskate-6a738",
    storageBucket: "kiwiskate-6a738.firebasestorage.app",
    messagingSenderId: "140826943154",
    appId: "1:140826943154:web:2c2a72e70c87069e0233ab"
  };
  const fbReady = !!(window.firebase && window.firebase.initializeApp);
  if (fbReady) { firebase.initializeApp(firebaseConfig); }
  const db = fbReady ? firebase.firestore() : null;
  if (db) {
    db.enablePersistence({ synchronizeTabs: false })
      .catch(err => console.warn('Firestore persistence unavailable:', err && err.code));
  }

  const SYNC_KEYS = [
    'kiwiskate-workouts-v2',
    'kiwiskate-skills-v1',
    'kiwiskate-collapse-v1',
    'kiwiskate-last-edit-v1',
    'kiwiskate-notes-v1',
    'kiwiskate-custom-skills-v1'
  ];
  const TIMESTAMPS_KEY = 'kiwiskate-sync-timestamps-v1';

  function loadTimestamps() {
    try { return JSON.parse(localStorage.getItem(TIMESTAMPS_KEY)) || {}; } catch { return {}; }
  }
  function getLocalTimestamp(key) { return loadTimestamps()[key] || null; }
  function setLocalTimestamp(key, iso) {
    const ts = loadTimestamps();
    ts[key] = iso;
    localStorage.setItem(TIMESTAMPS_KEY, JSON.stringify(ts));
  }

  // Write to Firestore in the background (fire-and-forget). Stamps local timestamp BEFORE the
  // network write so a failed write still leaves an accurate "freshness" marker locally.
  function syncToCloud(key, value) {
    if (!db) return;
    const nowIso = new Date().toISOString();
    setLocalTimestamp(key, nowIso);
    db.collection('kiwiskate').doc(key).set({
      value: value,
      updated_at: firebase.firestore.FieldValue.serverTimestamp(),
      updated_at_iso: nowIso
    }).catch(err => console.warn('Sync write failed:', key, err && err.message));
  }

  // Pull each key from Firestore, MERGE with local (newer-wins per key), refresh UI if anything
  // pulled down. Never blind-overwrites local — this fixes the historical Supabase bug where a
  // stale cloud destroyed fresh local edits.
  async function syncFromCloud() {
    if (!db) return;
    let changed = false;
    for (const key of SYNC_KEYS) {
      let snap;
      try {
        snap = await db.collection('kiwiskate').doc(key).get();
      } catch (e) {
        console.warn('Sync read failed:', key, e && e.message);
        continue;
      }
      const localRaw  = localStorage.getItem(key);
      const localTs   = getLocalTimestamp(key);
      const remote    = snap.exists ? snap.data() : null;
      const remoteVal = remote ? remote.value : null;
      const remoteTs  = remote ? (remote.updated_at_iso || null) : null;

      if (!localRaw && !remote) continue;

      if (localRaw && !remote) {
        try { syncToCloud(key, JSON.parse(localRaw)); } catch {}
        continue;
      }

      if (!localRaw && remote) {
        localStorage.setItem(key, JSON.stringify(remoteVal));
        if (remoteTs) setLocalTimestamp(key, remoteTs);
        changed = true;
        continue;
      }

      // Both exist. If we've never sync-stamped locally, prefer LOCAL — the phone's data may be
      // fresher than a stale cloud (protects against the historical overwrite bug).
      if (!localTs) {
        try { syncToCloud(key, JSON.parse(localRaw)); } catch {}
        continue;
      }

      if (remoteTs && localTs > remoteTs) {
        try { syncToCloud(key, JSON.parse(localRaw)); } catch {}
      } else if (remoteTs && remoteTs > localTs) {
        localStorage.setItem(key, JSON.stringify(remoteVal));
        setLocalTimestamp(key, remoteTs);
        changed = true;
      } else if (!remoteTs) {
        // Remote has no timestamp — legacy row. Treat local as authoritative.
        try { syncToCloud(key, JSON.parse(localRaw)); } catch {}
      }
    }

    if (changed) {
      // Re-render UI with synced data (don't call initSkills — would stack duplicate listeners)
      const st = loadSkillsState();
      renderStudentHeader(); renderDashboard();
      renderWorkouts();
      updateSummaryCard(st);
      renderWorkingSection(st);
      renderCustomSkills();
      const list = document.getElementById('skills-list');
      if (list) {
        const collapse = loadCollapseState();
        let html = '';
        SKILL_GROUPS.forEach(group => {
          html += `<div class="section-label">${group.label}</div>`;
          group.badges.forEach(badge => { html += buildBadgeSectionHTML(badge, st, collapse); });
        });
        list.innerHTML = html;
      }
    }
  }

  // ============================================================
  // TAB NAVIGATION
  // ============================================================
  const navItems  = document.querySelectorAll('.nav-item');
  const screens   = document.querySelectorAll('.screen');
  const screenMap = {
    dashboard: 'screen-dashboard',
    skills:    'screen-skills',
    workouts:  'screen-workouts',
  };

  function switchTab(target) {
    screens.forEach(s => s.classList.remove('active'));
    const next = document.getElementById(screenMap[target]);
    if (next) next.classList.add('active');
    navItems.forEach(item => item.classList.toggle('active', item.dataset.target === target));
  }

  navItems.forEach(item => item.addEventListener('click', () => switchTab(item.dataset.target)));

  // ============================================================
  // CHIP FILTERS — visual toggle only
  // ============================================================
  document.querySelectorAll('.chip-scroll').forEach(row => {
    row.querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => {
        row.querySelectorAll('.chip').forEach(c => c.classList.remove('chip-active'));
        chip.classList.add('chip-active');
      });
    });
  });

  // ============================================================
  // WORKOUTS — Data & Storage
  // ============================================================

  const WORKOUTS_KEY = 'kiwiskate-workouts-v2';

  function loadWorkouts() {
    try { return JSON.parse(localStorage.getItem(WORKOUTS_KEY)) || []; } catch { return []; }
  }
  function saveWorkouts(w) { localStorage.setItem(WORKOUTS_KEY, JSON.stringify(w)); syncToCloud(WORKOUTS_KEY, w); }

  function totalWorkoutMins(items) {
    return items.reduce((s, i) => s + (i.minutes || 0), 0);
  }

  // ============================================================
  // WORKOUTS — List rendering
  // ============================================================
  function renderWorkouts() {
    const el = document.getElementById('workouts-list');
    if (!el) return;
    const saved = loadWorkouts();
    if (saved.length === 0) {
      el.innerHTML = `
        <div class="workouts-empty">
          <img class="workouts-empty-mascot" src="Kiwi Mascots/Kiwi-Leap.png" alt="Kiwi mascot" />
          <div class="workouts-empty-text">No workouts yet</div>
          <div class="workouts-empty-sub">Build a practice session to track your time on each skill</div>
          <button class="workouts-empty-cta" id="empty-new-workout" type="button">+ Create Workout</button>
        </div>`;
      document.getElementById('empty-new-workout')?.addEventListener('click', () => openBuilder());
      return;
    }

    let html = '';

    // Continue last workout — the one most recently opened (falls back to creation date).
    const lastWorkout = saved.reduce((max, w) => {
      const wt = w.lastOpenedAt || w.date;
      const mt = max ? (max.lastOpenedAt || max.date) : '';
      return wt > mt ? w : max;
    }, null);
    if (lastWorkout) {
      const lwDate = new Date(lastWorkout.date).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' });
      const lwMins = totalWorkoutMins(lastWorkout.items);
      const lwSkills = lastWorkout.items.length;
      html += `
        <div class="workout-continue" data-workout-id="${lastWorkout.id}">
          <span class="workout-continue-label">Continue Last Workout</span>
          <div class="workout-continue-name">${lastWorkout.name}</div>
          <div class="workout-continue-meta">${lwSkills} skill${lwSkills !== 1 ? 's' : ''} · ${lwMins} min · ${lwDate}</div>
          <svg class="workout-continue-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
        </div>`;
    }

    // Group by date
    const now = new Date();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0, 0, 0, 0);

    const thisWeek = [];
    const earlier = [];
    saved.forEach(entry => {
      const d = new Date(entry.date);
      if (d >= startOfWeek) thisWeek.push(entry);
      else earlier.push(entry);
    });

    function buildTile(entry) {
      const dateStr = new Date(entry.date).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' });
      const totalMin = totalWorkoutMins(entry.items);
      const skillCount = entry.items.length;
      const skillPreview = entry.items.slice(0, 3).map(i => i.skillName.split(/[:(]/)[0].trim()).join(', ');
      const STAR_FILLED = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
      const STAR_EMPTY  = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
      return `
        <div class="saved-workout-tile" data-workout-id="${entry.id}">
          <div class="swt-left">
            <div class="swt-name">${entry.starred ? STAR_FILLED + ' ' : ''}${entry.name}</div>
            <div class="swt-meta">
              <span class="dw-meta-item"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg> ${skillCount} skill${skillCount !== 1 ? 's' : ''}</span>
              <span class="dw-meta-item"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> ${dateStr}</span>
            </div>
            ${skillPreview ? `<div class="swt-skills">${skillPreview}${entry.items.length > 3 ? ' …' : ''}</div>` : ''}
          </div>
          <div class="swt-right">
            <span class="swt-dur-pill">${totalMin} min</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="swt-chevron"><polyline points="9 18 15 12 9 6"/></svg>
          </div>
        </div>`;
    }

    const pinned = saved.filter(w => w.starred);
    const unpinned = saved.filter(w => !w.starred);
    const unthisWeek = unpinned.filter(w => new Date(w.date) >= startOfWeek);
    const unearlier  = unpinned.filter(w => new Date(w.date) < startOfWeek);

    if (pinned.length > 0) {
      html += `<div class="section-label">Pinned</div>`;
      html += pinned.map(buildTile).join('');
    }
    if (unthisWeek.length > 0) {
      html += `<div class="section-label">This Week</div>`;
      html += unthisWeek.map(buildTile).join('');
    }
    if (unearlier.length > 0) {
      html += `<div class="section-label">Earlier</div>`;
      html += unearlier.map(buildTile).join('');
    }

    el.innerHTML = html;
  }

  // ============================================================
  // WORKOUTS — Detail view (read-only, with Edit / Delete)
  // ============================================================
  function initWorkoutDetail() {
    const overlay = document.createElement('div');
    overlay.className = 'workout-detail-overlay';
    overlay.id = 'workout-detail-overlay';
    overlay.innerHTML = `
      <div class="wdo-header">
        <button class="wdo-close" id="wdo-close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div class="wdo-title" id="wdo-title"></div>
        <div class="wdo-header-actions">
          <button class="wdo-header-edit" id="wdo-edit" type="button">Edit</button>
          <button class="wdo-header-delete" id="wdo-delete" type="button">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          </button>
        </div>
      </div>
      <div class="wdo-scroll" id="wdo-scroll"></div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#wdo-close').addEventListener('click', () => overlay.classList.remove('open'));
    overlay.querySelector('#wdo-edit').addEventListener('click', () => {
      const saved = loadWorkouts();
      const entry = saved.find(w => w.id === currentDetailId);
      if (entry) openBuilder(entry);
    });
    overlay.querySelector('#wdo-delete').addEventListener('click', () => {
      if (!confirm('Delete this workout?')) return;
      const saved = loadWorkouts().filter(w => w.id !== currentDetailId);
      saveWorkouts(saved);
      overlay.classList.remove('open');
      renderWorkouts();
      renderStudentHeader(); renderDashboard();
    });
  }

  let currentDetailId = null;

  function bumpWorkoutOpened(id) {
    const saved = loadWorkouts();
    const w = saved.find(x => x.id === id);
    if (!w) return;
    w.lastOpenedAt = new Date().toISOString();
    saveWorkouts(saved);
    // Refresh the workouts list so "Continue Last Workout" reflects the new pick
    // when the overlay is closed. Cheap re-render; overlay covers it while open.
    renderWorkouts();
  }

  function showWorkoutDetail(entry) {
    bumpWorkoutOpened(entry.id);
    currentDetailId = entry.id;
    const overlay = document.getElementById('workout-detail-overlay');
    const titleEl = document.getElementById('wdo-title');
    const scrollEl = document.getElementById('wdo-scroll');
    if (!overlay || !titleEl || !scrollEl) return;
    const STAR_TITLE = `<svg class="wdo-title-star" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    titleEl.innerHTML = (entry.starred ? STAR_TITLE + ' ' : '') + entry.name;
    const dateStr = new Date(entry.date).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
    const totalMin = totalWorkoutMins(entry.items);
    const skillCount = entry.items.length;
    const STAR_FILLED_SM = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    const SKILLS_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`;
    const CLOCK_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
    const CAL_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
    const CHEVRON_SM = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>`;

    const itemsHTML = entry.items.map((item, i) => {
      const badge = ALL_BADGES.find(b => b.id === item.badgeId);
      const badgeName = badge ? badge.name : (item.badgeId === '_custom' ? 'Custom Skills' : '');
      return `
        <div class="wdo-item" data-badge-id="${item.badgeId}" data-skill-idx="${item.skillIdx}">
          <div class="wdo-item-num">${i + 1}</div>
          <div class="wdo-item-info">
            <div class="wdo-item-name">${item.skillName}</div>
            <div class="wdo-item-badge">${badgeName}</div>
          </div>
          <div class="wdo-item-dur">${item.minutes} min</div>
          <span class="wdo-item-chevron">${CHEVRON_SM}</span>
        </div>`;
    }).join('');

    scrollEl.innerHTML = `
      <div class="wdo-hero">
        <div class="wdo-hero-meta">
          <span class="dw-meta-item">${SKILLS_ICON} ${skillCount} skill${skillCount !== 1 ? 's' : ''}</span>
          <span class="dw-meta-item">${CLOCK_ICON} ${totalMin} min</span>
          <span class="dw-meta-item">${CAL_ICON} ${dateStr}</span>
        </div>
      </div>
      <div class="wdo-section-label">Skills</div>
      <div class="wdo-items">${itemsHTML}</div>`;
    scrollEl.onclick = e => {
      // Skill item tap
      const item = e.target.closest('.wdo-item');
      if (item) {
        const badgeId = item.dataset.badgeId;
        const si = item.dataset.skillIdx;
        overlay.classList.remove('open');
        showSkillDetail(badgeId, si && (si.startsWith('tp:') || si.startsWith('custom:')) ? si : +si, () => {
          overlay.classList.add('open');
        });
        return;
      }
    };
    scrollEl.scrollTop = 0;
    overlay.classList.add('open');
  }

  // ============================================================
  // WORKOUTS — Builder overlay (create & edit)
  // ============================================================
  let builderItems = []; // [{ badgeId, skillIdx, skillName, minutes }]
  let editingWorkoutId = null;
  let builderStarred = false;

  function initWorkoutBuilder() {
    const overlay = document.createElement('div');
    overlay.className = 'workout-builder-overlay';
    overlay.id = 'workout-builder-overlay';
    overlay.innerHTML = `
      <div class="wb-header">
        <button class="wb-cancel" id="wb-cancel">Cancel</button>
        <div class="wb-header-title" id="wb-header-title">New Workout</div>
        <button class="wb-save" id="wb-save">Save</button>
      </div>
      <div class="wb-scroll" id="wb-scroll">
        <div class="wb-name-section">
          <div class="wb-name-row">
            <input type="text" class="wb-name-input" id="wb-name-input" placeholder="Workout name" maxlength="60"/>
            <button class="wb-star-toggle" id="wb-star-toggle" type="button" aria-label="Pin workout">
              <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            </button>
          </div>
        </div>
        <div class="wb-section-label">Skills in this workout</div>
        <div class="wb-items" id="wb-items"></div>
        <button class="wb-add-btn" id="wb-add-skill" type="button">+ Add Skill</button>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#wb-cancel').addEventListener('click', closeBuilder);
    overlay.querySelector('#wb-save').addEventListener('click', saveFromBuilder);
    overlay.querySelector('#wb-add-skill').addEventListener('click', openSkillPicker);
    overlay.querySelector('#wb-star-toggle').addEventListener('click', () => {
      builderStarred = !builderStarred;
      const btn = document.getElementById('wb-star-toggle');
      btn.classList.toggle('active', builderStarred);
    });
  }

  function openBuilder(workoutEntry) {
    editingWorkoutId = workoutEntry ? workoutEntry.id : null;
    const overlay = document.getElementById('workout-builder-overlay');
    const nameInput = document.getElementById('wb-name-input');
    const titleEl = document.getElementById('wb-header-title');
    const starBtn = document.getElementById('wb-star-toggle');
    if (workoutEntry) {
      titleEl.textContent = 'Edit Workout';
      nameInput.value = workoutEntry.name;
      builderItems = workoutEntry.items.map(i => ({ ...i }));
      builderStarred = !!workoutEntry.starred;
    } else {
      titleEl.textContent = 'New Workout';
      nameInput.value = '';
      builderItems = [];
      builderStarred = false;
    }
    starBtn.classList.toggle('active', builderStarred);
    renderBuilderItems();
    overlay.classList.add('open');
    if (!workoutEntry) setTimeout(() => nameInput.focus(), 100);
  }

  function closeBuilder() {
    document.getElementById('workout-builder-overlay').classList.remove('open');
    editingWorkoutId = null;
    builderItems = [];
  }

  function renderBuilderItems() {
    const el = document.getElementById('wb-items');
    if (!el) return;
    if (builderItems.length === 0) {
      el.innerHTML = '<div class="wb-empty">No skills added yet. Tap + Add Skill below.</div>';
      return;
    }
    const totalMin = totalWorkoutMins(builderItems);
    el.innerHTML = builderItems.map((item, i) => {
      const badge = ALL_BADGES.find(b => b.id === item.badgeId);
      const badgeName = badge ? badge.name : '';
      return `
        <div class="wb-item" data-idx="${i}">
          <div class="wb-item-drag" data-idx="${i}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>
          </div>
          <div class="wb-item-info">
            <div class="wb-item-name">${item.skillName}</div>
            <div class="wb-item-badge">${badgeName}</div>
          </div>
          <div class="wb-item-time">
            <input type="number" class="wb-time-input" data-idx="${i}" value="${item.minutes}" min="1" max="999" inputmode="numeric" />
            <span class="wb-time-unit">min</span>
          </div>
          <button class="wb-item-remove" data-idx="${i}" type="button">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>`;
    }).join('') + `<div class="wb-total">Total: ${totalMin} min</div>`;

    // Delegated events for time input and remove
    el.onclick = e => {
      const removeBtn = e.target.closest('.wb-item-remove');
      if (removeBtn) {
        builderItems.splice(+removeBtn.dataset.idx, 1);
        renderBuilderItems();
      }
    };
    el.querySelectorAll('.wb-time-input').forEach(input => {
      input.addEventListener('input', () => {
        const idx = +input.dataset.idx;
        const val = parseInt(input.value, 10);
        builderItems[idx].minutes = val > 0 ? val : 1;
        // Update total without re-rendering (avoids losing focus)
        const totalEl = el.querySelector('.wb-total');
        if (totalEl) totalEl.textContent = `Total: ${totalWorkoutMins(builderItems)} min`;
      });
      input.addEventListener('blur', () => {
        const idx = +input.dataset.idx;
        if (!builderItems[idx].minutes || builderItems[idx].minutes < 1) {
          builderItems[idx].minutes = 1;
          input.value = 1;
        }
        const totalEl = el.querySelector('.wb-total');
        if (totalEl) totalEl.textContent = `Total: ${totalWorkoutMins(builderItems)} min`;
      });
    });

    // Touch drag reorder
    el.querySelectorAll('.wb-item-drag').forEach(handle => {
      handle.addEventListener('touchstart', e => {
        e.preventDefault();
        const dragIdx = +handle.dataset.idx;
        const item = handle.closest('.wb-item');
        const items = Array.from(el.querySelectorAll('.wb-item'));
        const rects = items.map(it => it.getBoundingClientRect());
        const itemH = rects[0].height;
        const startY = e.touches[0].clientY;
        let currentIdx = dragIdx;

        item.classList.add('wb-dragging');
        item.style.zIndex = '10';

        const onMove = ev => {
          const dy = ev.touches[0].clientY - startY;
          item.style.transform = `translateY(${dy}px)`;

          // Determine new position
          const midY = rects[dragIdx].top + rects[dragIdx].height / 2 + dy;
          let newIdx = dragIdx;
          for (let i = 0; i < rects.length; i++) {
            if (midY > rects[i].top + rects[i].height / 2) newIdx = i;
          }
          if (newIdx !== currentIdx) {
            // Shift other items visually
            items.forEach((it, i) => {
              if (i === dragIdx) return;
              if (dragIdx < newIdx && i > dragIdx && i <= newIdx) {
                it.style.transform = `translateY(${-itemH}px)`;
              } else if (dragIdx > newIdx && i >= newIdx && i < dragIdx) {
                it.style.transform = `translateY(${itemH}px)`;
              } else {
                it.style.transform = '';
              }
            });
            currentIdx = newIdx;
          }
        };

        const onEnd = () => {
          document.removeEventListener('touchmove', onMove);
          document.removeEventListener('touchend', onEnd);
          item.classList.remove('wb-dragging');
          item.style.zIndex = '';
          item.style.transform = '';
          items.forEach(it => { it.style.transform = ''; });

          if (currentIdx !== dragIdx) {
            const [moved] = builderItems.splice(dragIdx, 1);
            builderItems.splice(currentIdx, 0, moved);
            renderBuilderItems();
          }
        };

        document.addEventListener('touchmove', onMove, { passive: false });
        document.addEventListener('touchend', onEnd);
      }, { passive: false });
    });
  }

  function saveFromBuilder() {
    const nameInput = document.getElementById('wb-name-input');
    const name = nameInput.value.trim() || 'Untitled Workout';
    if (builderItems.length === 0) return;

    const saved = loadWorkouts();
    if (editingWorkoutId) {
      const idx = saved.findIndex(w => w.id === editingWorkoutId);
      if (idx !== -1) {
        saved[idx].name = name;
        saved[idx].items = builderItems.map(i => ({ ...i }));
        saved[idx].date = new Date().toISOString();
        saved[idx].starred = builderStarred;
      }
    } else {
      saved.unshift({
        id: Date.now(),
        name,
        date: new Date().toISOString(),
        items: builderItems.map(i => ({ ...i })),
        starred: builderStarred,
      });
    }
    saveWorkouts(saved);
    closeBuilder();
    renderWorkouts();
    renderStudentHeader(); renderDashboard();
    // If we were in detail view, close it too
    document.getElementById('workout-detail-overlay').classList.remove('open');
  }

  // ============================================================
  // WORKOUTS — Skill Picker overlay
  // ============================================================
  function initSkillPicker() {
    const overlay = document.createElement('div');
    overlay.className = 'skill-picker-overlay';
    overlay.id = 'skill-picker-overlay';
    overlay.innerHTML = `
      <div class="sp-header">
        <button class="sp-close" id="sp-close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div class="sp-title">Add Skill</div>
      </div>
      <div class="sp-search-wrap">
        <input type="text" class="sp-search" id="sp-search" placeholder="Search skills..." autocomplete="off"/>
      </div>
      <div class="sp-scroll" id="sp-scroll"></div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#sp-close').addEventListener('click', closeSkillPicker);
    const searchInput = overlay.querySelector('#sp-search');
    searchInput.addEventListener('input', () => renderSkillPickerList(searchInput.value));
  }

  function openSkillPicker() {
    const overlay = document.getElementById('skill-picker-overlay');
    const searchInput = document.getElementById('sp-search');
    searchInput.value = '';
    renderSkillPickerList('');
    overlay.classList.add('open');
    setTimeout(() => searchInput.focus(), 100);
  }

  function closeSkillPicker() {
    document.getElementById('skill-picker-overlay').classList.remove('open');
  }

  function renderSkillPickerList(query) {
    const el = document.getElementById('sp-scroll');
    if (!el) return;
    const q = query.toLowerCase().trim();
    let html = '';

    SKILL_GROUPS.forEach(group => {
      let groupHasMatch = false;
      let groupHTML = '';

      group.badges.forEach(badge => {
        let badgeSkills = '';
        // Assessed skills
        badge.skills.forEach((skill, idx) => {
          if (q && !skill.toLowerCase().includes(q) && !badge.name.toLowerCase().includes(q)) return;
          const alreadyAdded = builderItems.some(item => item.badgeId === badge.id && item.skillIdx === idx);
          badgeSkills += `
            <button class="sp-skill${alreadyAdded ? ' sp-skill-added' : ''}" data-badge="${badge.id}" data-idx="${idx}" data-name="${skill.replace(/"/g, '&quot;')}" type="button"${alreadyAdded ? ' disabled' : ''}>
              <span class="sp-skill-name">${skill}</span>
              ${alreadyAdded ? '<span class="sp-skill-check">Added</span>' : '<span class="sp-skill-add">+</span>'}
            </button>`;
        });
        // TP skills
        (badge.tpSkills || []).forEach((skill, idx) => {
          if (q && !skill.toLowerCase().includes(q) && !badge.name.toLowerCase().includes(q)) return;
          const tpIdx = 'tp:' + idx;
          const alreadyAdded = builderItems.some(item => item.badgeId === badge.id && item.skillIdx === tpIdx);
          badgeSkills += `
            <button class="sp-skill${alreadyAdded ? ' sp-skill-added' : ''}" data-badge="${badge.id}" data-idx="${tpIdx}" data-name="${skill.replace(/"/g, '&quot;')}" type="button"${alreadyAdded ? ' disabled' : ''}>
              <span class="sp-skill-name">${skill}</span>
              <span class="sp-tp-tag">TP</span>
              ${alreadyAdded ? '<span class="sp-skill-check">Added</span>' : '<span class="sp-skill-add">+</span>'}
            </button>`;
        });
        if (badgeSkills) {
          groupHTML += `
            <div class="sp-badge-group">
              <div class="sp-badge-label">${badge.name}</div>
              ${badgeSkills}
            </div>`;
          groupHasMatch = true;
        }
      });

      if (groupHasMatch) {
        html += `<div class="sp-group-label">${group.label}</div>${groupHTML}`;
      }
    });

    // Custom skills
    const customs = loadCustomSkills();
    let customHTML = '';
    customs.forEach(cs => {
      if (q && !cs.name.toLowerCase().includes(q)) return;
      const alreadyAdded = builderItems.some(item => item.badgeId === '_custom' && item.skillIdx === cs.id);
      customHTML += `
        <button class="sp-skill${alreadyAdded ? ' sp-skill-added' : ''}" data-badge="_custom" data-idx="${cs.id}" data-name="${cs.name.replace(/"/g, '&quot;')}" type="button"${alreadyAdded ? ' disabled' : ''}>
          <span class="sp-skill-name">${cs.name}</span>
          ${alreadyAdded ? '<span class="sp-skill-check">Added</span>' : '<span class="sp-skill-add">+</span>'}
        </button>`;
    });
    if (customHTML) {
      html += `<div class="sp-group-label">Custom Skills</div>${customHTML}`;
    }

    if (!html) {
      html = '<div class="sp-no-results">No matching skills found</div>';
    }
    el.innerHTML = html;

    // Delegated click
    el.onclick = e => {
      const btn = e.target.closest('.sp-skill:not(.sp-skill-added)');
      if (!btn) return;
      const badgeId = btn.dataset.badge;
      const rawIdx = btn.dataset.idx;
      const idx = rawIdx.startsWith('tp:') || rawIdx.startsWith('custom:') ? rawIdx : +rawIdx;
      const skillName = btn.dataset.name;
      builderItems.push({ badgeId, skillIdx: idx, skillName, minutes: 5 });
      renderBuilderItems();
      btn.classList.add('sp-skill-added');
      btn.disabled = true;
      const addEl = btn.querySelector('.sp-skill-add');
      if (addEl) { addEl.textContent = 'Added'; addEl.className = 'sp-skill-check'; }
    };
  }

  // ============================================================
  // WORKOUTS — Init
  // ============================================================
  function initWorkouts() {
    initWorkoutDetail();
    initWorkoutBuilder();
    initSkillPicker();
    renderWorkouts();

    // List click — continue card or open detail
    const el = document.getElementById('workouts-list');
    if (el) {
      el.addEventListener('click', e => {
        const cont = e.target.closest('.workout-continue');
        if (cont) {
          const id = +cont.dataset.workoutId;
          const entry = loadWorkouts().find(w => w.id === id);
          if (entry) showWorkoutDetail(entry);
          return;
        }
        const tile = e.target.closest('.saved-workout-tile');
        if (!tile) return;
        const id = +tile.dataset.workoutId;
        const saved = loadWorkouts();
        const entry = saved.find(w => w.id === id);
        if (entry) showWorkoutDetail(entry);
      });
    }

    // New workout button
    const newBtn = document.getElementById('btn-new-workout');
    if (newBtn) newBtn.addEventListener('click', () => openBuilder(null));

    // Edit & Delete buttons are in the static header, bound in initWorkoutDetail
  }

  // ============================================================
  // SKILLS — DATA (KiwiSkate NZ 2019 Rules & Regulations)
  // ============================================================
  const SKILL_GROUPS = [
    {
      label: 'General Badges',
      badges: [
        {
          id: 'beginner', name: 'Beginner Badge', icon: '🌱',
          skills: [
            'Rhythm skating: one count per glide',
            'Forward two foot glide on a curve',
            'Forward skating and glide in sit position (2 feet)',
            'Snow plough stops',
            'Backward marching',
            'Forward double sculling',
          ],
          tpSkills: [
            'Proper way to fall and get up',
            'Marching across ice with high knees',
            'Quarter bend turns; half bend turns',
            '360 degree marching on the spot',
            'Forward two foot glide on a straight line',
            'Two foot turn from forwards to backwards in place',
            'Back two-foot glide on a straight line',
          ],
        },
        {
          id: 'elementary', name: 'Elementary Badge', icon: '🌿',
          skills: [
            '"T" pushes',
            'Forward double sculling to backward double sculling',
            "Backward skating, using alternating 'C' sculling",
            'Forward one foot glides on a curve',
            'Half snow plough stops (both feet)',
            'Forward pumping around circle',
          ],
          tpSkills: [
            'Rhythm skating: 2 counts per glide',
            'Backward two foot sculling',
            'Slalom',
            'Forward one-foot glides in a straight line',
            '360 degree turns on the spot with spiralling edge',
            'Roll up on toes',
            'Backward two-foot gliding on a curve',
          ],
        },
        {
          id: 'basic', name: 'Basic Badge', icon: '🔵',
          skills: [
            'Two-foot turns on curve (forward to backward)',
            'Forward crossovers on a circle',
            'Backwards half snow plough (both feet)',
            'Backward skating using alternating "C" pushes with lift',
            'Forward inside edges',
          ],
          tpSkills: [
            'Forward skating: four counts per glide, half snow plough stop',
            'Forward one foot glide on a curve (with foot passing)',
            'Backward one-foot glide',
            'Walk on toes and heels',
            'Backward pumping around a circle (outside and inside)',
            'Two-foot jump on the spot',
          ],
        },
        {
          id: 'novice1', name: 'Novice 1 Badge', icon: '⭐',
          skills: [
            'Forward outside edges',
            'Forward outside three turns',
            'Back inside Mohawks',
            'Backward one-foot glides around a circle',
            'BO to FO Mohawks',
          ],
          tpSkills: [
            'Forward Russian stroking',
            'Two foot spin from spiralling edge',
            'Drag',
            'Backward two-foot snowplough stop',
            'Side hops',
            'Backward crossovers',
            'Backward one-foot glides on a curve with lift',
            'Forward pivot with toe in ice',
          ],
        },
        {
          id: 'novice2', name: 'Novice 2 Badge', icon: '🌟',
          skills: [
            'Forward inside Mohawk',
            'Forward spiral on a curve',
            'Forward inside three turns',
            'Forward and backward crossovers (two counts per glide)',
            'Forward two foot parallel side stop (left and right)',
            'Back outside edges',
          ],
          tpSkills: [
            'Backward C pushes on a curve with foot in front and passing behind',
            'Two foot jump forwards to backwards',
            'Forward spiral',
            'Inside spread eagle',
            'Cross rolls',
            'Forward and backward two-foot slalom',
            'Backward pivot with toe in ice',
          ],
        },
        {
          id: 'advanced', name: 'Advanced Badge', icon: '🏆',
          skills: [
            'Backward inside edges',
            'Backward outside three turns',
            'Backward inside three turns',
            '"T" stops',
            'Forward and backwards crossovers in a figure eight pattern',
            'Forward circle pattern 1 – two crossovers into a forward outside three-turn',
            'Forward circle pattern 2 – two crossovers step into a forward inside three-turn',
            'Forward circle pattern 3 – two crossovers into a forward inside mohawk',
          ],
          tpSkills: [
            'Backward two-foot turn on a curve',
            'One-foot slalom (forwards and backwards)',
            'Ballet hops/quick starts',
            'Pivot turn/two-foot bracket turn',
            'Marching spin',
          ],
        },
      ],
    },
    {
      label: 'Figure Badges',
      badges: [
        {
          id: 'figure1', name: 'Figure 1 Badge', icon: '🎯',
          skills: [
            'Forward outside edges',
            'Forward inside edges',
            'Backward outside edges',
            'Backward inside edges',
            'LBO – LFI three turn',
            'RBO – RFI three turn',
          ],
        },
        {
          id: 'figure2', name: 'Figure 2 Badge', icon: '🎨',
          skills: [
            'LBI – LFO three turn',
            'RBI – RFO three turn',
            'Forward outside eight',
            'Forward inside eight',
          ],
          tpSkills: [
            'Inside brackets',
            'Outside brackets',
          ],
        },
        {
          id: 'figure3', name: 'Figure 3 Badge', icon: '🔮',
          skills: ['Waltz eight'],
          tpSkills: [
            'Inside counters',
            'Outside counters',
            'Twizzles',
          ],
        },
        {
          id: 'figure4', name: 'Figure 4 Badge', icon: '💎',
          skills: [
            'FO – FI Change curve',
            'FI – FO Change curve',
            'Backward outside eight',
          ],
          tpSkills: [
            'Inside rockers',
            'Outside rockers',
            'Forward outside and inside loops',
          ],
        },
      ],
    },
    {
      label: 'Free Skating Badges',
      badges: [
        {
          id: 'fs1', name: 'Free Skating 1 Badge', icon: '🐰',
          skills: [
            'Forward bunny hop',
            'Waltz jump',
            'Toe loop jump',
            'Backward pivot',
            'Back spin from a pivot entrance',
            'Spiral sequence (min. two different spirals)',
            'One foot spin (3 revolutions with correct entry)',
            'Width of rink step sequence (min. two different turns and three different steps)',
          ],
          tpSkills: [
            'Backwards straight toe jump',
            'Marching spin (2 rotations)',
            'Tea pot – forwards/backwards',
          ],
        },
        {
          id: 'fs2', name: 'Free Skating 2 Badge', icon: '🦋',
          skills: [
            'Half flip jump',
            'Salchow jump',
            'Loop jump',
            '1-foot spin (3 revolutions, correct entry)',
            'Inside Ina Bauer or forward inside spread eagle',
            'Jump combination: waltz jump / toe loop jump',
            'Width of rink step sequence (min. three different turns and four different steps)',
          ],
          tpSkills: [
            '360 degree two foot jump on the spot',
            '2-foot spin in sitting position',
          ],
        },
        {
          id: 'fs3', name: 'Free Skating 3 Badge', icon: '🚀',
          skills: [
            'Stag jump',
            'Back spin (correct entry)',
            'Camel spin or sit spin (three revolutions)',
            'Jump combination: salchow jump / loop jump',
            'Half lutz jump',
            'Flip jump',
            'Width of rink step sequence (min. four different turns and five different steps)',
          ],
        },
      ],
    },
  ];

  // Flat list for quick lookups
  const ALL_BADGES = SKILL_GROUPS.flatMap(g => g.badges);

  // Group-based colours (3 groups instead of 13 individual)
  const GROUP_COLORS = {
    'General Badges':      { color: '#5b6abf', soft: 'rgba(91, 106, 191, 0.10)' },
    'Figure Badges':       { color: '#5eb8a8', soft: 'rgba(94, 184, 168, 0.10)' },
    'Free Skating Badges': { color: '#d4a55a', soft: 'rgba(212, 165, 90, 0.10)' },
  };

  // Build a lookup: badgeId → { color, soft, level }
  const BADGE_META = {};
  SKILL_GROUPS.forEach(group => {
    const gc = GROUP_COLORS[group.label] || GROUP_COLORS['General Badges'];
    group.badges.forEach((badge, i) => {
      BADGE_META[badge.id] = { color: gc.color, soft: gc.soft, level: i + 1 };
    });
  });

  // ============================================================
  // SKILLS — STATE (localStorage)
  // ============================================================
  const SKILLS_KEY    = 'kiwiskate-skills-v1';
  const COLLAPSE_KEY  = 'kiwiskate-collapse-v1';
  const LAST_EDIT_KEY = 'kiwiskate-last-edit-v1';

  function loadSkillsState() {
    try { return JSON.parse(localStorage.getItem(SKILLS_KEY)) || {}; } catch { return {}; }
  }
  function saveSkillsState(s)  { localStorage.setItem(SKILLS_KEY, JSON.stringify(s)); syncToCloud(SKILLS_KEY, s); }
  function loadCollapseState() {
    try { return JSON.parse(localStorage.getItem(COLLAPSE_KEY)) || {}; } catch { return {}; }
  }
  function saveCollapseState(cs) { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(cs)); syncToCloud(COLLAPSE_KEY, cs); }

  function saveLastEdit(badgeId, skillIdx, stars) {
    const val = { badgeId, skillIdx, stars };
    localStorage.setItem(LAST_EDIT_KEY, JSON.stringify(val));
    syncToCloud(LAST_EDIT_KEY, val);
  }
  function loadLastEdit() {
    try { return JSON.parse(localStorage.getItem(LAST_EDIT_KEY)); } catch { return null; }
  }

  function getSkillData(state, badgeId, idx) {
    return (state[badgeId] && state[badgeId][idx]) || { stars: 0, working: false };
  }
  function ensureSkillEntry(state, badgeId, idx) {
    if (!state[badgeId]) state[badgeId] = {};
    if (!state[badgeId][idx]) state[badgeId][idx] = { stars: 0, working: false };
    return state[badgeId][idx];
  }

  // ============================================================
  // SKILLS — SHARED SVGs
  // ============================================================
  const BOOKMARK_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`;
  const STAR_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 2.5c.38 0 .74.21.92.55l2.35 4.76 5.26.76c.4.06.73.34.86.72.13.39.03.81-.25 1.09l-3.8 3.71.9 5.23c.07.4-.1.8-.43 1.04-.33.23-.77.27-1.14.08L12 17.77l-4.67 2.46c-.37.19-.81.15-1.14-.08-.33-.24-.5-.64-.43-1.04l.9-5.23-3.8-3.71c-.28-.28-.38-.7-.25-1.09.13-.38.46-.66.86-.72l5.26-.76 2.35-4.76c.18-.34.54-.55.92-.55z"/></svg>`;
  const CHEVRON_RIGHT_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>`;

  // ============================================================
  // SKILLS — NOTES (localStorage)
  // ============================================================
  const NOTES_KEY = 'kiwiskate-notes-v1';

  function loadAllNotes() {
    try { return JSON.parse(localStorage.getItem(NOTES_KEY)) || {}; } catch { return {}; }
  }
  function saveAllNotes(n) { localStorage.setItem(NOTES_KEY, JSON.stringify(n)); syncToCloud(NOTES_KEY, n); }
  function notesKey(badgeId, idx) { return `${badgeId}:${idx}`; }
  function getSkillNotes(badgeId, idx) {
    return loadAllNotes()[notesKey(badgeId, idx)] || [];
  }
  function addSkillNote(badgeId, idx, text) {
    const all = loadAllNotes();
    const key = notesKey(badgeId, idx);
    if (!all[key]) all[key] = [];
    all[key].unshift({ id: Date.now(), text, date: new Date().toISOString() });
    saveAllNotes(all);
  }
  function deleteSkillNote(badgeId, idx, noteId) {
    const all = loadAllNotes();
    const key = notesKey(badgeId, idx);
    if (!all[key]) return;
    all[key] = all[key].filter(n => n.id !== noteId);
    if (all[key].length === 0) delete all[key];
    saveAllNotes(all);
  }
  function editSkillNote(badgeId, idx, noteId, newText, newDateIso) {
    const all = loadAllNotes();
    const key = notesKey(badgeId, idx);
    if (!all[key]) return;
    const note = all[key].find(n => n.id === noteId);
    if (note) {
      note.text = newText;
      if (newDateIso) note.date = newDateIso;
    }
    saveAllNotes(all);
  }

  // Convert an ISO timestamp to the local YYYY-MM-DD that a <input type="date"> expects.
  // Using .split('T')[0] gives the UTC date, which can be off-by-one from what the user
  // sees via toLocaleDateString (morning NZ time = previous day UTC).
  function isoToLocalDateInput(iso) {
    const d = new Date(iso);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function localDateInputToIso(input) {
    const [y, m, d] = input.split('-').map(Number);
    return new Date(y, m - 1, d).toISOString();
  }

  // ============================================================
  // SKILLS — CUSTOM SKILLS (localStorage)
  // ============================================================
  const CUSTOM_SKILLS_KEY = 'kiwiskate-custom-skills-v1';

  function loadCustomSkills() {
    try { return JSON.parse(localStorage.getItem(CUSTOM_SKILLS_KEY)) || []; } catch { return []; }
  }
  function saveCustomSkills(arr) {
    localStorage.setItem(CUSTOM_SKILLS_KEY, JSON.stringify(arr));
    syncToCloud(CUSTOM_SKILLS_KEY, arr);
  }
  function addCustomSkill(name) {
    const arr = loadCustomSkills();
    const id = 'custom:' + Date.now();
    arr.push({ id, name });
    saveCustomSkills(arr);
    return id;
  }
  function deleteCustomSkill(id) {
    saveCustomSkills(loadCustomSkills().filter(s => s.id !== id));
  }

  // ============================================================
  // SKILLS — BUILD HTML
  // ============================================================
  function buildSkillRowHTML(badgeId, idx, skillName, state) {
    const data = getSkillData(state, badgeId, idx);
    const { stars, working } = data;
    const miniStars = [1, 2, 3].map(n =>
      `<span class="sk-mini-star${stars >= n ? ' filled' : ''}">★</span>`
    ).join('');
    const allFilled = stars === 3;
    const notes = getSkillNotes(badgeId, idx);
    let subLine = '';
    if (allFilled && data.masteredAt) {
      const mDate = new Date(data.masteredAt).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' });
      subLine = `<span class="sk-sub sk-mastered-date">Mastered ${mDate}</span>`;
    } else if (notes.length > 0) {
      const preview = notes[0].text.slice(0, 40) + (notes[0].text.length > 40 ? '…' : '');
      subLine = `<span class="sk-sub">${preview}</span>`;
    }
    return `
      <div class="skill-row${working ? ' is-working' : ''}${allFilled ? ' is-mastered' : ''}" data-badge="${badgeId}" data-skill="${idx}">
        <div class="sk-tap-area">
          <div class="sk-name-col">
            <span class="sk-name">${skillName}</span>
            ${subLine}
          </div>
          <div class="sk-indicators">
            <span class="sk-mini-stars">${miniStars}</span>
            <span class="sk-bookmark${working ? ' active' : ''}">${BOOKMARK_SVG}</span>
          </div>
        </div>
      </div>`;
  }

  function buildTPSkillRowHTML(badgeId, idx, skillName, state) {
    const tpIdx = 'tp:' + idx;
    const { working } = getSkillData(state, badgeId, tpIdx);
    return `
      <div class="skill-row is-tp" data-badge="${badgeId}" data-skill="${tpIdx}">
        <div class="sk-tap-area">
          <span class="sk-name">${skillName}</span>
          <div class="sk-indicators">
            <span class="sk-tp-tag">TP</span>
            <span class="sk-bookmark${working ? ' active' : ''}">${BOOKMARK_SVG}</span>
          </div>
        </div>
      </div>`;
  }

  function countMastered(badge, state) {
    return badge.skills.filter((_, i) => getSkillData(state, badge.id, i).stars === 3).length;
  }

  function buildLevelIcon(level, color) {
    return `<svg width="48" height="48" viewBox="0 0 48 48" fill="none">
      <path d="M24 4 L42 14 V34 L24 44 L6 34 V14 Z" fill="${color}" opacity="0.12" stroke="${color}" stroke-width="1.5"/>
      <text x="24" y="30" text-anchor="middle" font-size="18" font-weight="700" fill="${color}" font-family="'Poppins','Inter',sans-serif">${level}</text>
    </svg>`;
  }

  function buildBadgeSectionHTML(badge, state, collapseState) {
    const mastered = countMastered(badge, state);
    const total    = badge.skills.length;
    const expanded = collapseState[badge.id] !== true;
    const allDone  = mastered === total;
    const pct      = total > 0 ? Math.round((mastered / total) * 100) : 0;
    const meta     = BADGE_META[badge.id] || { color: 'var(--accent)', soft: 'var(--accent-soft)', level: 1 };
    const skillsHTML = badge.skills.map((s, i) => buildSkillRowHTML(badge.id, i, s, state)).join('');
    const tpSkills = badge.tpSkills || [];
    const tpHTML = tpSkills.length > 0
      ? `<div class="tp-divider">Teaching Progression</div>` + tpSkills.map((s, i) => buildTPSkillRowHTML(badge.id, i, s, state)).join('')
      : '';
    return `
      <div class="badge-section${expanded ? ' expanded' : ''}${allDone ? ' badge-complete' : ''}" data-badge-id="${badge.id}" style="${allDone ? `background:${meta.soft}; border-color: transparent;` : ''}">
        <button class="badge-header" type="button">
          <div class="badge-header-left">
            <span class="badge-icon-wrap">${buildLevelIcon(meta.level, meta.color)}</span>
            <div class="badge-meta">
              <span class="badge-name-text">${badge.name}</span>
              <div class="badge-bar-wrap"><div class="badge-bar" style="width:${pct}%;background:${meta.color}"></div></div>
              <span class="badge-progress-sub" id="bsub-${badge.id}">${mastered} of ${total} mastered</span>
            </div>
          </div>
          <div class="badge-header-right">
            <span class="badge-pill${allDone ? ' pill-done' : ''}" id="bpill-${badge.id}" style="${!allDone ? `background:${meta.soft};color:${meta.color}` : ''}">${allDone ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : `${mastered}/${total}`}</span>
            <svg class="badge-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>
          </div>
        </button>
        <div class="badge-body">
          <div class="badge-body-inner">${skillsHTML}${tpHTML}</div>
        </div>
      </div>`;
  }

  // ============================================================
  // SKILLS — SUMMARY CARD
  // ============================================================
  function updateSummaryCard(state) {
    let total = 0, mastered = 0, inProgress = 0;
    SKILL_GROUPS.forEach(g => g.badges.forEach(b => {
      b.skills.forEach((_, i) => {
        total++;
        const d = getSkillData(state, b.id, i);
        if (d.stars === 3) mastered++;
        else if (d.stars > 0 || d.working) inProgress++;
      });
    }));
    const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;
    const el = document.getElementById('skills-summary');
    if (!el) return;
    el.innerHTML = `
      <div class="ss-content">
        <span class="ss-label">Overall Progress</span>
        <span class="ss-frac">${pct}<span class="ss-total">%</span></span>
        <div class="progress-bar-wrap"><div class="progress-bar" style="width:${pct}%"></div></div>
        <div class="ss-sub">${mastered} of ${total} skills mastered</div>
      </div>
      <img class="ss-mascot" src="Kiwi Mascots/Kiwi-Medal.png" alt="Kiwi mascot" />`;
  }

  function updateBadgePill(badgeId, state) {
    const badge = ALL_BADGES.find(b => b.id === badgeId);
    if (!badge) return;
    const mastered = countMastered(badge, state);
    const total    = badge.skills.length;
    const allDone  = mastered === total;
    const pct      = total > 0 ? Math.round((mastered / total) * 100) : 0;
    const meta     = BADGE_META[badgeId] || { color: 'var(--accent)', soft: 'var(--accent-soft)', level: 1 };
    const pill = document.getElementById(`bpill-${badgeId}`);
    const sub  = document.getElementById(`bsub-${badgeId}`);
    if (pill) {
      pill.innerHTML = allDone ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : `${mastered}/${total}`;
      pill.classList.toggle('pill-done', allDone);
      pill.style.background = allDone ? '' : meta.soft;
      pill.style.color = allDone ? '' : meta.color;
    }
    if (sub)  { sub.textContent  = `${mastered} of ${total} mastered`; }
    // Update progress bar
    const section = document.querySelector(`.badge-section[data-badge-id="${badgeId}"]`);
    if (section) {
      const bar = section.querySelector('.badge-bar');
      if (bar) { bar.style.width = `${pct}%`; }
    }
  }

  // ============================================================
  // WORKING ON IT — list at top of skills page
  // ============================================================
  function renderWorkingSection(state) {
    const el = document.getElementById('working-section');
    if (!el) return;

    // Collect all working skills in badge order (assessed + TP + custom)
    const items = [];
    SKILL_GROUPS.forEach(g => g.badges.forEach(badge => {
      badge.skills.forEach((skillName, i) => {
        if (getSkillData(state, badge.id, i).working) {
          items.push({ badge, skillName, idx: i, isTP: false });
        }
      });
      (badge.tpSkills || []).forEach((skillName, i) => {
        const tpIdx = 'tp:' + i;
        if (getSkillData(state, badge.id, tpIdx).working) {
          items.push({ badge, skillName, idx: tpIdx, isTP: true });
        }
      });
    }));
    // Custom skills
    loadCustomSkills().forEach(cs => {
      if (getSkillData(state, '_custom', cs.id).working) {
        items.push({ badge: { id: '_custom', name: 'Custom Skills' }, skillName: cs.name, idx: cs.id, isTP: false, isCustom: true });
      }
    });

    if (items.length === 0) {
      el.innerHTML = '';
      return;
    }

    const cs = loadCollapseState();
    const collapsed = cs['_working'] === true;

    const listHTML = items.map(({ badge, skillName, idx, isTP }) => {
      const st = loadSkillsState();
      const { stars } = getSkillData(st, badge.id, idx);
      const rightHTML = isTP
        ? '<span class="sk-tp-tag">TP</span>'
        : [1,2,3].map(n => `<span class="sr-star${stars >= n ? ' filled' : ''}">★</span>`).join('');
      return `
      <div class="ws-item" data-badge="${badge.id}" data-skill="${idx}">
        <div class="ws-info">
          <span class="ws-skill-name">${skillName}</span>
          <span class="ws-badge-label">${badge.name}${isTP ? ' — TP' : ''}</span>
        </div>
        <span class="sr-stars">${rightHTML}</span>
        <span class="sr-bookmark active ws-remove" data-badge="${badge.id}" data-skill="${idx}">${BOOKMARK_SVG}</span>
      </div>`;
    }).join('');

    el.innerHTML = `
      <div class="working-section">
        <button class="ws-header" id="ws-toggle-btn" type="button">
          <div class="ws-header-left">
            <span class="ws-title">Currently Working On</span>
            <span class="ws-count-pill">${items.length}</span>
          </div>
          <svg class="ws-chevron${collapsed ? ' collapsed' : ''}" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
        <div class="ws-list" id="ws-list" style="${collapsed ? 'max-height:0;' : ''}"><div class="ws-list-inner">${listHTML}</div></div>
      </div>`;
  }

  // ============================================================
  // SHARED STUDENT HEADER — shown on all pages
  // ============================================================
  function renderStudentHeader() {
    const el = document.getElementById('student-header');
    if (!el) return;

    const state = loadSkillsState();
    let total = 0, mastered = 0, workingOn = 0, badgesComplete = 0;
    SKILL_GROUPS.forEach(g => g.badges.forEach(b => {
      let bMastered = 0;
      b.skills.forEach((_, i) => {
        total++;
        const d = getSkillData(state, b.id, i);
        if (d.stars === 3) { mastered++; bMastered++; }
        if (d.working) workingOn++;
      });
      // Working On also counts Teaching Progression bookmarks; they don't affect mastery.
      (b.tpSkills || []).forEach((_, i) => {
        if (getSkillData(state, b.id, 'tp:' + i).working) workingOn++;
      });
      if (bMastered === b.skills.length) badgesComplete++;
    }));
    // Custom skills also count toward Working On.
    loadCustomSkills().forEach(cs => {
      if (getSkillData(state, '_custom', cs.id).working) workingOn++;
    });

    let highestBadge = null;
    for (const group of SKILL_GROUPS) {
      for (const badge of group.badges) {
        if (countMastered(badge, state) === badge.skills.length) highestBadge = badge;
      }
    }
    const levelText = highestBadge ? highestBadge.name.replace(' Badge', '') : 'Getting Started';
    const ICON_MASTERED = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`;
    const ICON_WORKING = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
    const ICON_BADGES = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"/></svg>`;

    el.innerHTML = `
      <button class="student-header-menu" aria-label="Menu">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
      </button>
      <div class="student-header-info">
        <span class="student-header-name">Phoebe Rolfe</span>
        <span class="student-header-level">${levelText}</span>
        <div class="student-header-metrics">
          <div class="dsm-item">${ICON_MASTERED}<span class="dsm-val">${mastered}</span><span class="dsm-label">Mastered</span></div>
          <div class="dsm-item">${ICON_WORKING}<span class="dsm-val">${workingOn}</span><span class="dsm-label">Working On</span></div>
          <div class="dsm-item">${ICON_BADGES}<span class="dsm-val">${badgesComplete}/${ALL_BADGES.length}</span><span class="dsm-label">Badges</span></div>
        </div>
      </div>`;
  }

  // ============================================================
  // DASHBOARD — fully dynamic, driven by localStorage data
  // ============================================================
  function renderDashboard() {
    const el = document.getElementById('dash-content');
    if (!el) return;

    const state = loadSkillsState();

    // --- Next Badge (computed for hero subtitle) ---
    let nextBadge = null, nextMastered = 0;
    for (const group of SKILL_GROUPS) {
      for (const badge of group.badges) {
        const m = countMastered(badge, state);
        if (m < badge.skills.length) { nextBadge = badge; nextMastered = m; break; }
      }
      if (nextBadge) break;
    }
    const skillsRemaining = nextBadge ? nextBadge.skills.length - nextMastered : 0;
    const heroSubtitle = nextBadge
      ? `You're <strong>${skillsRemaining} skill${skillsRemaining !== 1 ? 's' : ''}</strong> away from the <strong>${nextBadge.name}</strong>`
      : `You've mastered all badges!`;

    let html = `
      <div class="dash-hero">
        <div class="dash-hero-text">
          <div class="dash-hero-title">Keep it up!</div>
          <div class="dash-hero-subtitle">${heroSubtitle}</div>
        </div>
        <img class="dash-hero-mascot" src="Kiwi Mascots/Kiwi-Clipboard.png" alt="Kiwi mascot" />
      </div>`;

    // --- Continue where you left off ---
    const lastEdit = loadLastEdit();
    if (lastEdit) {
      const leBadge = ALL_BADGES.find(b => b.id === lastEdit.badgeId);
      if (leBadge) {
        const leIdx = lastEdit.skillIdx;
        const leSkillName = typeof leIdx === 'number' ? leBadge.skills[leIdx] : null;
        if (leSkillName) {
          const leData = getSkillData(state, lastEdit.badgeId, leIdx);
          const leStars = [1,2,3].map(n => `<span class="dw-star${leData.stars >= n ? ' filled' : ''}">★</span>`).join('');
          html += `
            <div class="dash-continue" data-badge="${lastEdit.badgeId}" data-skill="${leIdx}">
              <div class="dc-left">
                <span class="dc-label">Continue Skill</span>
                <span class="dc-skill-name">${leSkillName}</span>
                <span class="dc-badge">${leBadge.name}</span>
              </div>
              <div class="dc-right">
                <span class="dc-stars">${leStars}</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-2)" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
            </div>`;
        }
      }
    }

    // --- Pinned & Recent Workouts (reuse saved-workout-tile style) ---
    const workouts = loadWorkouts();
    const pinnedWorkouts = workouts.filter(w => w.starred);
    const recentUnpinned = workouts.filter(w => !w.starred).slice(0, 3);
    const STAR_FILLED_SM = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    const SKILLS_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`;
    const CAL_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
    const buildDashWorkoutCard = (w) => {
      const mins = totalWorkoutMins(w.items);
      const dateStr = new Date(w.date).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' });
      const skillCount = w.items.length;
      const skillPreview = w.items.slice(0, 3).map(i => i.skillName.split(/[:(]/)[0].trim()).join(', ');
      return `
        <div class="saved-workout-tile" data-workout-id="${w.id}">
          <div class="swt-left">
            <div class="swt-name">${w.starred ? STAR_FILLED_SM + ' ' : ''}${w.name}</div>
            <div class="swt-meta">
              <span class="dw-meta-item">${SKILLS_ICON} ${skillCount} skill${skillCount !== 1 ? 's' : ''}</span>
              <span class="dw-meta-item">${CAL_ICON} ${dateStr}</span>
            </div>
            ${skillPreview ? `<div class="swt-skills">${skillPreview}${w.items.length > 3 ? ' …' : ''}</div>` : ''}
          </div>
          <div class="swt-right">
            <span class="swt-dur-pill">${mins} min</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="swt-chevron"><polyline points="9 18 15 12 9 6"/></svg>
          </div>
        </div>`;
    };
    if (pinnedWorkouts.length > 0) {
      html += `<div class="dash-section-title">Pinned Workouts</div>`;
      html += pinnedWorkouts.map(buildDashWorkoutCard).join('');
    }
    if (recentUnpinned.length > 0) {
      html += `<div class="dash-section-title">Recent Workouts</div>`;
      html += recentUnpinned.map(buildDashWorkoutCard).join('');
    } else if (workouts.length === 0) {
      html += `<div class="dash-section-title">Recent Workouts</div>`;
      html += `<p class="dash-empty-text">No workouts yet. Tap Workouts to create one!</p>`;
    }

    el.innerHTML = html;

    // --- Event delegation for dashboard ---
    el.onclick = e => {
      // Continue section tap → open skill detail
      const contItem = e.target.closest('.dash-continue');
      if (contItem) {
        const idx = contItem.dataset.skill;
        showSkillDetail(contItem.dataset.badge, idx.includes(':') ? idx : +idx);
        return;
      }
      // Workout tap → open workout detail
      const wkItem = e.target.closest('.saved-workout-tile');
      if (wkItem) {
        const entry = loadWorkouts().find(w => w.id === +wkItem.dataset.workoutId);
        if (entry) showWorkoutDetail(entry);
        return;
      }
    };
  }

  // ============================================================
  // SKILLS — DETAIL PANEL
  // ============================================================
  function initSkillDetail() {
    const overlay = document.createElement('div');
    overlay.className = 'skill-detail-overlay';
    overlay.id = 'skill-detail-overlay';
    overlay.innerHTML = `
      <div class="sd-header">
        <button class="sd-close" id="sd-close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div class="sd-header-info">
          <div class="sd-title" id="sd-title"></div>
          <div class="sd-badge-name" id="sd-badge-name"></div>
        </div>
      </div>
      <div class="sd-scroll" id="sd-scroll"></div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#sd-close').addEventListener('click', closeSkillDetail);
  }

  let _sdOnBack = null;

  function closeSkillDetail() {
    document.getElementById('skill-detail-overlay').classList.remove('open');
    if (_sdOnBack) { const cb = _sdOnBack; _sdOnBack = null; cb(); }
  }

  function buildNoteHTML(n) {
    const dateStr = new Date(n.date).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
    const escaped = n.text.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
    return `
      <div class="sd-note" data-note-id="${n.id}">
        <span class="sd-note-date">${dateStr}</span>
        <div class="sd-note-text">${escaped}</div>
        <div class="sd-note-footer">
          <button class="sd-note-action sd-note-edit" data-note-id="${n.id}" type="button">Edit</button>
          <button class="sd-note-action sd-note-delete" data-note-id="${n.id}" type="button">Delete</button>
        </div>
      </div>`;
  }

  function buildNotesListHTML(notes) {
    if (notes.length === 0) return '';
    return notes.map(buildNoteHTML).join('');
  }

  function showSkillDetail(badgeId, idx, onBack) {
    _sdOnBack = onBack || null;
    const isCustom = badgeId === '_custom';
    const badge = isCustom ? null : ALL_BADGES.find(b => b.id === badgeId);
    if (!badge && !isCustom) return;
    const isTP = String(idx).startsWith('tp:');
    let skillName;
    if (isCustom) {
      const customs = loadCustomSkills();
      const cs = customs.find(c => c.id === idx);
      if (!cs) return;
      skillName = cs.name;
    } else if (isTP) {
      const tpIdx = +String(idx).split(':')[1];
      if (!badge.tpSkills || tpIdx >= badge.tpSkills.length) return;
      skillName = badge.tpSkills[tpIdx];
    } else {
      if (idx >= badge.skills.length) return;
      skillName = badge.skills[idx];
    }
    const state = loadSkillsState();
    const { stars, working } = getSkillData(state, badgeId, idx);
    const notes = getSkillNotes(badgeId, idx);

    // Track this as the most recently opened assessed skill so the dashboard's
    // "Continue Skill" tile reflects wherever you were last, not just the last
    // time you toggled a star. TP/custom skills are excluded because the tile
    // itself only renders assessed skills.
    if (!isTP && !isCustom) {
      saveLastEdit(badgeId, +idx, stars);
      renderDashboard();
    }

    const overlay = document.getElementById('skill-detail-overlay');
    overlay.querySelector('#sd-title').textContent = skillName;
    overlay.querySelector('#sd-badge-name').textContent = isCustom ? 'Custom Skills' : badge.name + (isTP ? ' — Teaching Progression' : '');

    const starsHTML = [1, 2, 3].map(n =>
      `<button class="sd-star-btn${stars >= n ? ' filled' : ''}" data-star="${n}" type="button">${STAR_SVG}</button>`
    ).join('');

    const searchTerm = encodeURIComponent(`how to ${skillName} figure skating`);

    const notesHTML = buildNotesListHTML(notes);

    const showStars = !isTP && !isCustom;
    const masteredAt = showStars ? getSkillData(state, badgeId, idx).masteredAt : null;
    const masteryDateVal = masteredAt ? masteredAt.split('T')[0] : '';
    const masteryDateStr = masteredAt ? new Date(masteredAt).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const scrollEl = overlay.querySelector('#sd-scroll');
    scrollEl.innerHTML = `
      <div class="sd-toolbar">
        ${showStars ? `<div class="sd-toolbar-section">
          <div class="sd-section-label">Kiwi Skate Progression</div>
          <div class="sd-stars" id="sd-stars" data-badge="${badgeId}" data-skill="${idx}">${starsHTML}</div>
          <div class="sd-mastery-date" id="sd-mastery-date" style="${stars === 3 ? '' : 'display:none'}">
            <span class="sd-mastery-label">Mastered</span>
            <input type="date" class="sd-mastery-input" id="sd-mastery-input" value="${masteryDateVal}" />
          </div>
        </div>` : '<div class="sd-toolbar-section"></div>'}
        <div class="sd-toolbar-actions">
          <button class="sd-action-btn sd-bookmark-btn${working ? ' active' : ''}" id="sd-working-toggle" data-badge="${badgeId}" data-skill="${idx}" type="button" title="${working ? 'Working on this' : 'Mark as working on it'}">
            ${BOOKMARK_SVG}
          </button>
          <a class="sd-action-btn sd-yt-btn" href="https://www.youtube.com/results?search_query=${searchTerm}" target="_blank" rel="noopener" title="Tutorial on YouTube">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31.5 31.5 0 0 0 0 12a31.5 31.5 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31.5 31.5 0 0 0 24 12a31.5 31.5 0 0 0-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z"/></svg>
          </a>
        </div>
      </div>
      <div class="sd-section">
        <div class="sd-section-label">Notes & Coaching Tips</div>
        <div class="sd-notes-card">
          <div class="sd-note-input-wrap">
            <textarea class="sd-note-input" id="sd-note-input" placeholder="Add a note (coaching tip, exercise, reminder...)" rows="3"></textarea>
            <button class="sd-note-add" id="sd-note-add" type="button">Add Note</button>
          </div>
          <div class="sd-notes-list" id="sd-notes-list" data-badge="${badgeId}" data-skill="${idx}">${notesHTML}</div>
        </div>
      </div>
      ${isCustom ? `<div class="sd-section sd-delete-section">
        <button class="sd-delete-btn" id="sd-delete-custom" type="button">Delete Custom Skill</button>
      </div>` : ''}`;

    // Mastery date change handler — delegated on scrollEl so it survives the innerHTML
    // rebuild that happens when a star tap re-renders the #sd-mastery-date block.
    scrollEl.onchange = e => {
      if (e.target && e.target.id === 'sd-mastery-input' && e.target.value) {
        const st = loadSkillsState();
        const d = ensureSkillEntry(st, badgeId, +idx);
        d.masteredAt = new Date(e.target.value).toISOString();
        saveSkillsState(st);
      }
    };

    // Scroll to top
    scrollEl.scrollTop = 0;
    overlay.classList.add('open');

    // Re-bind delegated events inside the scroll area
    scrollEl.onclick = e => {
      // Star buttons
      const starBtn = e.target.closest('.sd-star-btn');
      if (starBtn) {
        const newStar = +starBtn.dataset.star;
        const st = loadSkillsState();
        const d = ensureSkillEntry(st, badgeId, +idx);
        d.stars = d.stars === newStar ? newStar - 1 : newStar;
        // Track mastery date
        if (d.stars === 3 && !d.masteredAt) {
          d.masteredAt = new Date().toISOString();
        } else if (d.stars < 3) {
          delete d.masteredAt;
        }
        saveSkillsState(st);
        saveLastEdit(badgeId, +idx, d.stars);
        scrollEl.querySelectorAll('.sd-star-btn').forEach(btn => {
          btn.classList.toggle('filled', +btn.dataset.star <= d.stars);
        });
        // Update mastery date display
        const masteryEl = scrollEl.querySelector('#sd-mastery-date');
        if (masteryEl) {
          if (d.stars === 3 && d.masteredAt) {
            const mDate = new Date(d.masteredAt).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
            masteryEl.innerHTML = `<span class="sd-mastery-label">Mastered</span><input type="date" class="sd-mastery-input" id="sd-mastery-input" value="${d.masteredAt.split('T')[0]}" />`;
            masteryEl.style.display = '';
          } else {
            masteryEl.style.display = 'none';
          }
        }
        // Update the skill row behind the overlay
        refreshSkillRow(badgeId, idx);
        updateBadgePill(badgeId, st);
        updateSummaryCard(st);
        renderStudentHeader(); renderDashboard();
        return;
      }
      // Working toggle
      if (e.target.closest('#sd-working-toggle')) {
        toggleWorking(badgeId, idx);
        const st = loadSkillsState();
        const w = getSkillData(st, badgeId, idx).working;
        const btn = scrollEl.querySelector('#sd-working-toggle');
        btn.classList.toggle('active', w);
        btn.title = w ? 'Working on this' : 'Mark as working on it';
        return;
      }
      // Add note
      if (e.target.closest('#sd-note-add')) {
        const input = scrollEl.querySelector('#sd-note-input');
        const text = input.value.trim();
        if (!text) return;
        addSkillNote(badgeId, idx, text);
        input.value = '';
        refreshNotesInDetail(badgeId, idx);
        refreshSkillRow(badgeId, idx);
        return;
      }
      // Edit note
      const editBtn = e.target.closest('.sd-note-edit');
      if (editBtn) {
        const noteId = +editBtn.dataset.noteId;
        const noteEl = editBtn.closest('.sd-note');
        const notes = getSkillNotes(badgeId, idx);
        const note = notes.find(n => n.id === noteId);
        if (!note || !noteEl) return;
        const dateVal = isoToLocalDateInput(note.date);
        noteEl.innerHTML = `
          <textarea class="sd-note-edit-input" id="sd-note-edit-${noteId}">${note.text.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</textarea>
          <div class="sd-note-edit-date-row">
            <label class="sd-note-edit-date-label" for="sd-note-edit-date-${noteId}">Date</label>
            <input type="date" class="sd-note-edit-date" id="sd-note-edit-date-${noteId}" value="${dateVal}" />
          </div>
          <div class="sd-note-edit-actions">
            <button class="sd-note-edit-cancel" data-note-id="${noteId}" type="button">Cancel</button>
            <button class="sd-note-edit-save" data-note-id="${noteId}" type="button">Save</button>
          </div>`;
        const textarea = noteEl.querySelector('.sd-note-edit-input');
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
        return;
      }
      // Save edited note
      const saveBtn = e.target.closest('.sd-note-edit-save');
      if (saveBtn) {
        const noteId = +saveBtn.dataset.noteId;
        const noteEl = saveBtn.closest('.sd-note');
        const textarea = noteEl.querySelector('.sd-note-edit-input');
        const dateInput = noteEl.querySelector('.sd-note-edit-date');
        const newText = textarea.value.trim();
        if (!newText) return;
        const newDateIso = dateInput && dateInput.value ? localDateInputToIso(dateInput.value) : null;
        editSkillNote(badgeId, idx, noteId, newText, newDateIso);
        refreshNotesInDetail(badgeId, idx);
        refreshSkillRow(badgeId, idx);
        return;
      }
      // Cancel edit
      const cancelBtn = e.target.closest('.sd-note-edit-cancel');
      if (cancelBtn) {
        refreshNotesInDetail(badgeId, idx);
        return;
      }
      // Delete note
      const delBtn = e.target.closest('.sd-note-delete');
      if (delBtn) {
        deleteSkillNote(badgeId, idx, +delBtn.dataset.noteId);
        refreshNotesInDetail(badgeId, idx);
        refreshSkillRow(badgeId, idx);
        return;
      }
      // Delete custom skill
      if (e.target.closest('#sd-delete-custom')) {
        if (confirm('Delete this custom skill? This cannot be undone.')) {
          deleteCustomSkill(idx);
          overlay.classList.remove('open');
          renderCustomSkills();
          renderWorkingSection(loadSkillsState());
          renderStudentHeader(); renderDashboard();
        }
        return;
      }
    };
  }

  function refreshNotesInDetail(badgeId, idx) {
    const notesList = document.getElementById('sd-notes-list');
    if (!notesList) return;
    notesList.innerHTML = buildNotesListHTML(getSkillNotes(badgeId, idx));
  }

  function refreshSkillRow(badgeId, idx) {
    const row = document.querySelector(`.skill-row[data-badge="${badgeId}"][data-skill="${idx}"]`);
    if (!row) return;
    const badge = ALL_BADGES.find(b => b.id === badgeId);
    if (!badge) return;
    const state = loadSkillsState();
    const { stars, working } = getSkillData(state, badgeId, idx);
    const notes = getSkillNotes(badgeId, idx);
    row.classList.toggle('is-working', working);
    row.classList.toggle('is-mastered', stars === 3);
    // Update mini stars
    const miniStars = row.querySelectorAll('.sk-mini-star');
    miniStars.forEach((el, i) => el.classList.toggle('filled', stars >= i + 1));
    // Update bookmark
    const bookmark = row.querySelector('.sk-bookmark');
    if (bookmark) bookmark.classList.toggle('active', working);
  }

  // ============================================================
  // SKILLS — SHARED TOGGLE LOGIC
  // ============================================================
  function toggleWorking(badgeId, idx) {
    const state = loadSkillsState();
    const key = String(idx).startsWith('tp:') || String(idx).startsWith('custom:') ? idx : +idx;
    const d = ensureSkillEntry(state, badgeId, key);
    d.working = !d.working;
    saveSkillsState(state);

    // Update skill row in the badge list (if visible)
    const row = document.querySelector(`.skill-row[data-badge="${badgeId}"][data-skill="${idx}"]`);
    if (row) {
      row.classList.toggle('is-working', d.working);
      const bk = row.querySelector('.sk-bookmark');
      if (bk) bk.classList.toggle('active', d.working);
    }

    renderWorkingSection(state);
    updateSummaryCard(state);
    renderStudentHeader(); renderDashboard();
  }

  // ============================================================
  // SKILLS — COLLAPSE / EXPAND ANIMATION
  // ============================================================
  function expandSection(section) {
    section.classList.add('expanded');
  }

  function collapseSection(section) {
    section.classList.remove('expanded');
  }

  // ============================================================
  // SKILLS — INIT & EVENTS
  // ============================================================
  function renderCustomSkills() {
    const el = document.getElementById('custom-skills-section');
    if (!el) return;
    const customs = loadCustomSkills();
    const state = loadSkillsState();
    const skillsHTML = customs.map(cs => {
      const { working } = getSkillData(state, '_custom', cs.id);
      return `
        <div class="skill-row is-tp" data-badge="_custom" data-skill="${cs.id}">
          <div class="sk-tap-area">
            <span class="sk-name">${cs.name}</span>
            <div class="sk-indicators">
              <span class="sk-bookmark${working ? ' active' : ''}">${BOOKMARK_SVG}</span>
            </div>
          </div>
        </div>`;
    }).join('');

    el.innerHTML = `
      <div class="section-label">Custom Skills</div>
      <div class="custom-skills-add">
        <input type="text" class="custom-skill-input" id="custom-skill-input" placeholder="Add a custom skill..." maxlength="80" />
        <button class="custom-skill-add-btn" id="custom-skill-add-btn" type="button">Add</button>
      </div>
      <div class="custom-skills-list" id="custom-skills-list">${skillsHTML}</div>`;

    // Add skill button
    const addBtn = document.getElementById('custom-skill-add-btn');
    const input = document.getElementById('custom-skill-input');
    function doAdd() {
      const name = input.value.trim();
      if (!name) return;
      addCustomSkill(name);
      input.value = '';
      renderCustomSkills();
      renderWorkingSection(loadSkillsState());
    }
    addBtn.addEventListener('click', doAdd);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') doAdd(); });

    // Delegated click on custom skills list
    document.getElementById('custom-skills-list').addEventListener('click', e => {
      const row = e.target.closest('.skill-row');
      if (row) {
        const sk = row.dataset.skill;
        showSkillDetail(row.dataset.badge, sk);
      }
    });
  }

  let _skillsInited = false;

  function initSkills() {
    const state    = loadSkillsState();
    const collapse = loadCollapseState();
    const list     = document.getElementById('skills-list');
    if (!list) return;

    let html = '';
    SKILL_GROUPS.forEach(group => {
      html += `<div class="section-label">${group.label}</div>`;
      group.badges.forEach(badge => { html += buildBadgeSectionHTML(badge, state, collapse); });
    });
    list.innerHTML = html;

    updateSummaryCard(state);
    renderWorkingSection(state);
    renderCustomSkills();
    renderStudentHeader(); renderDashboard();

    if (_skillsInited) return;
    _skillsInited = true;

    // ---- Delegated listener: badge list ----
    list.addEventListener('click', e => {
      // Skill row tap — open detail panel
      const row = e.target.closest('.skill-row');
      if (row) {
        const sk = row.dataset.skill;
        showSkillDetail(row.dataset.badge, sk.startsWith('tp:') || sk.startsWith('custom:') ? sk : +sk);
        return;
      }

      // Badge header collapse/expand
      const hdr = e.target.closest('.badge-header');
      if (hdr) {
        const section  = hdr.closest('.badge-section');
        const badgeId  = section.dataset.badgeId;
        const isExpanded = section.classList.contains('expanded');
        isExpanded ? collapseSection(section) : expandSection(section);
        const cs = loadCollapseState();
        cs[badgeId] = isExpanded;
        saveCollapseState(cs);
      }
    });

    // ---- Delegated listener: working section (collapse toggle + remove buttons) ----
    const wsEl = document.getElementById('working-section');
    if (wsEl) {
      wsEl.addEventListener('click', e => {
        const btn = e.target.closest('.ws-remove');
        if (btn) { toggleWorking(btn.dataset.badge, btn.dataset.skill); return; }

        const item = e.target.closest('.ws-item');
        if (item) {
          const sk = item.dataset.skill;
          showSkillDetail(item.dataset.badge, sk.startsWith('tp:') || sk.startsWith('custom:') ? sk : +sk);
          return;
        }

        if (e.target.closest('#ws-toggle-btn')) {
          const cs = loadCollapseState();
          cs['_working'] = !cs['_working'];
          saveCollapseState(cs);
          const listEl  = document.getElementById('ws-list');
          const chevron = wsEl.querySelector('.ws-chevron');
          if (!listEl) return;
          if (cs['_working']) {
            listEl.style.transition = 'max-height 0.3s ease';
            listEl.style.overflow   = 'hidden';
            listEl.style.maxHeight  = listEl.scrollHeight + 'px';
            requestAnimationFrame(() => { listEl.style.maxHeight = '0'; });
            if (chevron) chevron.classList.add('collapsed');
          } else {
            listEl.style.transition = 'max-height 0.3s ease';
            listEl.style.overflow   = 'hidden';
            listEl.style.maxHeight  = listEl.scrollHeight + 'px';
            if (chevron) chevron.classList.remove('collapsed');
          }
        }
      });
    }

    // ---- Skills search ----
    const searchInput = document.getElementById('skills-search');
    const searchResults = document.getElementById('skills-search-results');
    const searchClear = document.getElementById('skills-search-clear');
    const workingSec = document.getElementById('working-section');
    if (searchInput && searchResults) {
      function clearSearch() {
        searchInput.value = '';
        searchResults.style.display = 'none';
        searchResults.innerHTML = '';
        list.style.display = '';
        if (workingSec) workingSec.style.display = '';
        if (searchClear) searchClear.classList.remove('visible');
      }
      if (searchClear) searchClear.addEventListener('click', clearSearch);
      searchInput.addEventListener('input', () => {
        const q = searchInput.value.trim().toLowerCase();
        if (searchClear) searchClear.classList.toggle('visible', q.length > 0);
        if (!q) {
          searchResults.style.display = 'none';
          searchResults.innerHTML = '';
          list.style.display = '';
          if (workingSec) workingSec.style.display = '';
          return;
        }
        list.style.display = 'none';
        if (workingSec) workingSec.style.display = 'none';
        const st = loadSkillsState();
        const matches = [];
        SKILL_GROUPS.forEach(g => g.badges.forEach(badge => {
          badge.skills.forEach((skillName, i) => {
            if (skillName.toLowerCase().includes(q)) {
              matches.push({ badge, skillName, idx: i, isTP: false });
            }
          });
          (badge.tpSkills || []).forEach((skillName, i) => {
            if (skillName.toLowerCase().includes(q)) {
              matches.push({ badge, skillName, idx: 'tp:' + i, isTP: true });
            }
          });
        }));
        // Custom skills
        loadCustomSkills().forEach(cs => {
          if (cs.name.toLowerCase().includes(q)) {
            matches.push({ badge: { id: '_custom', name: 'Custom Skills' }, skillName: cs.name, idx: cs.id, isTP: false, isCustom: true });
          }
        });
        if (matches.length === 0) {
          searchResults.innerHTML = '<div class="search-no-results">No skills found</div>';
        } else {
          searchResults.innerHTML = matches.map(({ badge, skillName, idx, isTP }) => {
            const { stars, working } = getSkillData(st, badge.id, idx);
            const rightHTML = isTP
              ? '<span class="sk-tp-tag">TP</span>'
              : [1,2,3].map(n => `<span class="sr-star${stars >= n ? ' filled' : ''}">★</span>`).join('');
            return `
              <div class="search-result-item" data-badge="${badge.id}" data-skill="${idx}">
                <div class="sr-info">
                  <span class="sr-name">${skillName}</span>
                  <span class="sr-badge">${badge.name}${isTP ? ' — TP' : ''}</span>
                </div>
                <span class="sr-stars">${rightHTML}</span>
                <span class="sr-bookmark${working ? ' active' : ''}">${BOOKMARK_SVG}</span>
              </div>`;
          }).join('');
        }
        searchResults.style.display = '';
      });
      searchResults.addEventListener('click', e => {
        const item = e.target.closest('.search-result-item');
        if (!item) return;
        const sk = item.dataset.skill;
        showSkillDetail(item.dataset.badge, sk.startsWith('tp:') || sk.startsWith('custom:') ? sk : +sk);
      });
    }
  }

  initSkillDetail();
  initSkills();
  initWorkouts();

  // Pull latest data from Firestore (runs in background, merges newer-wins, updates UI if changed)
  syncFromCloud();

})();
