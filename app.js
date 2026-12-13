import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getFirestore,
  doc,
  collection,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  FieldPath,
  deleteField
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

import {
  FIREBASE_CONFIG,
  SETTINGS_COLLECTION,
  SETTINGS_DOC_ID,
  DAYS_COLLECTION,
  SESSION_STORAGE_KEY,
  THEME_STORAGE_KEY,
  SKIP_PENALTY_OPTIONS,
  GENERAL_SCORING_OPTIONS,
  DAILY_POINTS_OPTIONS,
  sortColleaguesBySurname,
  createDefaultSettings
} from "./config.js";

import {
  sanitizeSkipPenalty,
  sanitizeGeneralScoringMode,
  sanitizeDailyPointsMode,
  sanitizeAutoRevealTime,
  isTimeAtOrAfter,
  getCurrentMonthKey,
  formatMonthIT,
  getAvailableMonths,
  normalizeSeconds,
  secondsToMinSec,
  minSecToSeconds,
  formatShortTime,
  formatLongTime,
  getTodayISO,
  shiftDateISO,
  formatDateIT,
  getInitials,
  escapeHtml,
  computeDayLeaderboard,
  computeCumulativeStandings,
  computeMonthlyHallOfFame,
  computePlayerProfileStats
} from "./scoring.js";

import {
  icon,
  gameIcon,
  GAME_ICON_CATALOG,
  inferGameIconKeyByName,
  resolveGameIconKey
} from "./icons.js";

// =========================================================================
// 1. Firebase Initialization
// =========================================================================
const firebaseApp = initializeApp(FIREBASE_CONFIG);
const db = getFirestore(firebaseApp);
const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOC_ID);
const daysColRef = collection(db, DAYS_COLLECTION);

// =========================================================================
// 2. Application State
// =========================================================================
let settings = createDefaultSettings();
let settingsLoaded = false;
let firestoreError = null;
let syncState = "syncing"; // "syncing" | "live" | "error"

let daysByDate = {};
let currentUser = null; // colleague object from settings.colleagues

let activeView = "entry"; // "entry" | "leaderboard" | "admin"
let leaderboardSubView = "daily"; // "daily" | "general"
let lastKnownTodayISO = getTodayISO();
let selectedDate = lastKnownTodayISO;
let todayRevealed = false;
let todayManualHide = false;
let celebratedDateISO = null;
let generalFilter = "all"; // "7d" | "month" | "all"
let selectedMonthKey = getCurrentMonthKey();
let generalModeOverride = null; // null = usa la formula predefinita in settings.generalScoringMode
let expandedRankIds = new Set();

let adminSubView = "colleagues"; // "colleagues" | "games" | "scores" | "rules"
let pinMigrationInFlight = false;
let adminScoreDate = getTodayISO();
let adminScorePlayerId = null;

// Draft state for Entry form (prevents real-time snapshots from clobbering typing)
let entryDraft = {
  dateISO: getTodayISO(),
  dirty: false,
  hydratedUpdatedAt: null,
  fields: {}
};

// Draft state for Admin Score editor
let adminScoreDraft = {
  key: "",
  dirty: false,
  fields: {}
};

let currentTheme = loadTheme();

// =========================================================================
// 3. DOM References
// =========================================================================
const loginScreen = document.getElementById("loginScreen");
const loginForm = document.getElementById("loginForm");
const loginColleagueSelect = document.getElementById("loginColleagueSelect");
const loginPinInput = document.getElementById("loginPinInput");
const toggleLoginPinBtn = document.getElementById("toggleLoginPinBtn");
const loginError = document.getElementById("loginError");
const loginStatusText = document.getElementById("loginStatusText");
const loginFirestoreAlert = document.getElementById("loginFirestoreAlert");
const loginThemeBtn = document.getElementById("loginThemeBtn");

const appShell = document.getElementById("appShell");
const profilePinBtn = document.getElementById("profilePinBtn");
const headerUserName = document.getElementById("headerUserName");
const headerAdminBadge = document.getElementById("headerAdminBadge");
const syncDot = document.getElementById("syncDot");
const syncLabel = document.getElementById("syncLabel");
const adminToggleBtn = document.getElementById("adminToggleBtn");
const themeToggleBtn = document.getElementById("themeToggleBtn");
const themeIcon = document.getElementById("themeIcon");
const logoutBtn = document.getElementById("logoutBtn");
const mainContent = document.getElementById("mainContent");
const bottomNav = document.getElementById("bottomNav");

const appModal = document.getElementById("appModal");
const appModalTitle = document.getElementById("appModalTitle");
const appModalBody = document.getElementById("appModalBody");
const closeModalBtn = document.getElementById("closeModalBtn");
const confettiCanvas = document.getElementById("confettiCanvas");
const toastEl = document.getElementById("toast");

// =========================================================================
// 4. Helpers (Theme, Toast, Modal, Clipboard, Sanitization)
// =========================================================================
function loadTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {}
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyTheme(theme) {
  currentTheme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  if (themeIcon) themeIcon.innerHTML = theme === "dark" ? icon("sun", { size: 18 }) : icon("moon", { size: 18 });
  if (loginThemeBtn) {
    loginThemeBtn.innerHTML = theme === "dark"
      ? `${icon("sun", { size: 15 })} Chiaro`
      : `${icon("moon", { size: 15 })} Scuro`;
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {}
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toastEl.classList.remove("show");
  }, 2600);
}

function setSyncStatus(mode, text) {
  syncState = mode;
  if (syncDot) {
    syncDot.className = "sync-dot" + (mode === "live" ? "" : ` ${mode}`);
  }
  if (syncLabel) syncLabel.textContent = text;
  if (loginStatusText) {
    if (mode === "live") loginStatusText.textContent = "● Connesso a Firestore";
    else if (mode === "error") loginStatusText.textContent = "Errore Firestore";
    else loginStatusText.textContent = "Connessione a Firebase...";
  }
}

function openModal(title, bodyHtml, titleIcon = null) {
  appModalTitle.innerHTML = titleIcon
    ? `<span class="inline-icon-text">${icon(titleIcon, { size: 19, className: "icon-primary" })}<span>${escapeHtml(title)}</span></span>`
    : escapeHtml(title);
  appModalBody.innerHTML = bodyHtml;
  appModal.classList.add("open");
}

function closeModal() {
  appModal.classList.remove("open");
  appModalBody.innerHTML = "";
}

closeModalBtn.addEventListener("click", closeModal);
appModal.addEventListener("click", (e) => {
  if (e.target === appModal) closeModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && appModal.classList.contains("open")) {
    closeModal();
  }
});

function copyToClipboard(text, successMsg) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => showToast(successMsg),
      () => fallbackCopy(text, successMsg)
    );
  } else {
    fallbackCopy(text, successMsg);
  }
}

function fallbackCopy(text, successMsg) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
    showToast(successMsg);
  } catch {
    showToast("Impossibile copiare automaticamente.");
  }
  document.body.removeChild(ta);
}

// =========================================================================
// 4b. PIN Hashing (Salted SHA-256 via Web Crypto)
// =========================================================================
async function hashPin(playerId, pin) {
  const payload = `${String(playerId)}::linkedin_ufficio_v1::${String(pin)}`;
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifyPin(colleague, rawPin) {
  if (!colleague || !/^\d{4}$/.test(String(rawPin || ""))) return false;
  if (colleague.pinHash) {
    const candidateHash = await hashPin(colleague.id, rawPin);
    return candidateHash === colleague.pinHash;
  }
  if (colleague.pin) {
    return String(rawPin) === String(colleague.pin);
  }
  return false;
}

async function getEffectivePinHash(colleague) {
  if (!colleague) return null;
  if (colleague.pinHash) return colleague.pinHash;
  if (colleague.pin) return hashPin(colleague.id, colleague.pin);
  return null;
}

function stripLegacyPin(colleague) {
  const clean = {
    id: colleague.id,
    name: colleague.name,
    role: colleague.role === "admin" ? "admin" : "member",
    paused: Boolean(colleague.paused)
  };
  if (colleague.pinHash) {
    clean.pinHash = colleague.pinHash;
  } else if (colleague.pin) {
    clean.pin = colleague.pin;
  }
  return clean;
}

async function migrateLegacyPinsIfNeeded() {
  if (pinMigrationInFlight) return;
  const hasLegacy = settings.colleagues.some((c) => !c.pinHash || Boolean(c.pin));
  if (!hasLegacy) return;

  pinMigrationInFlight = true;
  try {
    const migrated = await Promise.all(
      settings.colleagues.map(async (c) => {
        const pinHash = c.pinHash || (await hashPin(c.id, c.pin || "0000"));
        return {
          id: c.id,
          name: c.name,
          pinHash,
          role: c.role === "admin" ? "admin" : "member",
          paused: Boolean(c.paused)
        };
      })
    );
    const ok = await saveSettingsToFirestore({
      ...settings,
      colleagues: sortColleaguesBySurname(migrated)
    });
    if (ok) {
      showToast("🔒 PIN protetti con cifratura SHA-256!");
    }
  } finally {
    pinMigrationInFlight = false;
  }
}

function sanitizeSettingsData(raw) {
  const fallback = createDefaultSettings();
  if (!raw || typeof raw !== "object") return fallback;

  const games = Array.isArray(raw.games) && raw.games.length > 0
    ? raw.games
        .filter((g) => g && typeof g.label === "string" && g.label.trim())
        .map((g, idx) => {
          const item = {
            id: String(g.id || `g_${idx}`),
            label: g.label.trim(),
            icon: String(g.icon || "🎮").trim() || "🎮",
            active: g.active !== false
          };
          if (typeof g.iconKey === "string" && g.iconKey.trim()) {
            item.iconKey = g.iconKey.trim();
          }
          return item;
        })
    : fallback.games;

  const colleagues = sortColleaguesBySurname(
    Array.isArray(raw.colleagues) && raw.colleagues.length > 0
      ? raw.colleagues
          .filter((c) => c && typeof c.name === "string" && c.name.trim())
          .map((c, idx) => {
            const base = {
              id: String(c.id || `p_${idx}`),
              name: c.name.trim(),
              role: c.role === "admin" ? "admin" : "member",
              paused: Boolean(c.paused)
            };
            if (typeof c.pinHash === "string" && /^[a-f0-9]{64}$/i.test(c.pinHash)) {
              base.pinHash = c.pinHash.toLowerCase();
            } else if (/^\d{4}$/.test(String(c.pin || ""))) {
              base.pin = String(c.pin);
            } else {
              base.pin = String(1001 + idx).slice(-4);
            }
            return base;
          })
      : fallback.colleagues
  );

  return {
    version: 2,
    skipPenalty: sanitizeSkipPenalty(raw.skipPenalty),
    generalScoringMode: sanitizeGeneralScoringMode(raw.generalScoringMode),
    dailyPointsMode: sanitizeDailyPointsMode(raw.dailyPointsMode),
    autoRevealTime: sanitizeAutoRevealTime(raw.autoRevealTime),
    games,
    colleagues
  };
}

function getActiveGames() {
  return settings.games.filter((g) => g.active !== false);
}

function isAdmin() {
  return Boolean(currentUser && currentUser.role === "admin");
}

function renderFirestoreErrorBanner() {
  if (!firestoreError) return "";
  const isPerm = firestoreError.code === "permission-denied";
  if (isPerm) {
    return `
      <div class="alert-banner danger">
        <strong>Permessi Firestore mancanti (permission-denied)</strong><br />
        Abilita lettura/scrittura su <code>settings</code> e <code>days</code> nella Console Firebase &rarr; Firestore Database &rarr; Regole:
        <pre>rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /settings/{docId} { allow read, write: if true; }
    match /days/{dateId} { allow read, write: if true; }
  }
}</pre>
      </div>
    `;
  }
  return `
    <div class="alert-banner danger">
      <strong>Errore connessione Firestore:</strong> ${escapeHtml(firestoreError.message || String(firestoreError))}
    </div>
  `;
}

// =========================================================================
// 5. Session & Authentication (Salted SHA-256 PIN via localStorage)
// =========================================================================
function readSavedSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.playerId && (parsed.pinHash || parsed.pin)) return parsed;
  } catch {}
  return null;
}

function saveSession(playerId, pinHash) {
  try {
    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({ playerId, pinHash })
    );
  } catch {}
}

function clearSession() {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {}
}

function renderLoginColleagueOptions() {
  const submitBtn = document.getElementById("loginSubmitBtn");
  if (!settingsLoaded) {
    loginColleagueSelect.innerHTML = `<option value="" disabled selected>Caricamento colleghi...</option>`;
    loginColleagueSelect.disabled = true;
    if (submitBtn) submitBtn.disabled = true;
    return;
  }
  loginColleagueSelect.disabled = false;
  if (submitBtn) submitBtn.disabled = false;
  const prevValue = loginColleagueSelect.value;
  const list = settings.colleagues;
  loginColleagueSelect.innerHTML =
    `<option value="" disabled ${!prevValue ? "selected" : ""}>Seleziona il tuo nome...</option>` +
    list
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${c.id === prevValue ? "selected" : ""}>${escapeHtml(c.name)}</option>`
      )
      .join("");
}

function showLoginScreen(resetInputs = true) {
  const wasVisible = !loginScreen.classList.contains("hidden");
  currentUser = null;
  todayRevealed = false;
  todayManualHide = false;
  appShell.classList.add("hidden");
  loginScreen.classList.remove("hidden");
  loginFirestoreAlert.innerHTML = renderFirestoreErrorBanner();
  renderLoginColleagueOptions();
  if (resetInputs && !wasVisible) {
    loginPinInput.value = "";
    loginError.classList.add("hidden");
  }
}

function enterAppAs(colleague) {
  currentUser = colleague;
  loginScreen.classList.add("hidden");
  appShell.classList.remove("hidden");

  headerUserName.textContent = colleague.name;
  headerAdminBadge.classList.toggle("hidden", colleague.role !== "admin");
  adminToggleBtn.classList.toggle("hidden", colleague.role !== "admin");

  hydrateEntryDraft(true);
  renderActiveView();
}

async function reconcileSessionWithSettings() {
  if (currentUser) {
    const refreshed = settings.colleagues.find((c) => c.id === currentUser.id);
    const saved = readSavedSession();
    if (!refreshed) {
      clearSession();
      showToast("Sessione aggiornata: effettua di nuovo l'accesso.");
      showLoginScreen();
      return;
    }

    if (saved) {
      const effectiveHash = await getEffectivePinHash(refreshed);
      let valid = false;
      if (saved.pinHash && effectiveHash) {
        valid = saved.pinHash === effectiveHash;
      } else if (saved.pin) {
        valid = await verifyPin(refreshed, saved.pin);
        if (valid && effectiveHash) saveSession(refreshed.id, effectiveHash);
      }
      if (!valid) {
        clearSession();
        showToast("PIN modificato: effettua di nuovo l'accesso.");
        showLoginScreen();
        return;
      }
    }

    currentUser = refreshed;
    headerUserName.textContent = refreshed.name;
    headerAdminBadge.classList.toggle("hidden", refreshed.role !== "admin");
    adminToggleBtn.classList.toggle("hidden", refreshed.role !== "admin");
    if (activeView === "admin" && refreshed.role !== "admin") {
      activeView = "entry";
    }
    return;
  }

  const saved = readSavedSession();
  if (saved) {
    const candidate = settings.colleagues.find((c) => c.id === saved.playerId);
    if (candidate) {
      const effectiveHash = await getEffectivePinHash(candidate);
      let valid = false;
      if (saved.pinHash && effectiveHash) {
        valid = saved.pinHash === effectiveHash;
      } else if (saved.pin) {
        valid = await verifyPin(candidate, saved.pin);
        if (valid && effectiveHash) saveSession(candidate.id, effectiveHash);
      }
      if (valid) {
        enterAppAs(candidate);
        return;
      }
    }
    clearSession();
  }

  showLoginScreen();
}

// Login form events
loginPinInput.addEventListener("input", () => {
  loginPinInput.value = loginPinInput.value.replace(/\D/g, "").slice(0, 4);
  loginError.classList.add("hidden");
});

toggleLoginPinBtn.addEventListener("click", () => {
  const isPwd = loginPinInput.type === "password";
  loginPinInput.type = isPwd ? "text" : "password";
  toggleLoginPinBtn.innerHTML = isPwd ? icon("eyeOff", { size: 18 }) : icon("eye", { size: 18 });
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const pid = loginColleagueSelect.value;
  const pin = loginPinInput.value.trim();

  if (!pid) {
    loginError.textContent = "Seleziona il tuo nome dall'elenco.";
    loginError.classList.remove("hidden");
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    loginError.textContent = "Inserisci un PIN valido di 4 cifre.";
    loginError.classList.remove("hidden");
    loginPinInput.focus();
    return;
  }

  const colleague = settings.colleagues.find((c) => c.id === pid);
  const ok = await verifyPin(colleague, pin);
  if (!ok) {
    loginError.textContent = "PIN non corretto. Riprova o chiedi ad Antonio.";
    loginError.classList.remove("hidden");
    loginPinInput.select();
    return;
  }

  const sessionHash = await hashPin(colleague.id, pin);
  saveSession(colleague.id, sessionHash);
  enterAppAs(colleague);
  if (colleague.role === "admin") {
    migrateLegacyPinsIfNeeded();
  }
  showToast(`Ciao ${colleague.name.split(" ")[0]}!`);
});

logoutBtn.addEventListener("click", () => {
  clearSession();
  entryDraft.dirty = false;
  activeView = "entry";
  showLoginScreen();
  showToast("Disconnesso. Puoi cambiare utente.");
});

// =========================================================================
// 6. Firestore Real-Time Subscriptions & Mutations
// =========================================================================
async function saveSettingsToFirestore(nextSettings) {
  const nextCols = Array.isArray(nextSettings?.colleagues) ? nextSettings.colleagues : [];
  if (nextCols.length === 0) {
    console.error("Bloccato salvataggio settings con lista colleghi vuota.");
    showToast("Operazione bloccata: la lista colleghi non può essere vuota.");
    return false;
  }
  const isOnlyPlaceholderAdmin =
    nextCols.length === 1 && nextCols[0]?.id === "admin_0" && nextCols[0]?.name === "Admin";
  const hadRealColleagues =
    Array.isArray(settings?.colleagues) &&
    settings.colleagues.some((c) => c?.id && c.id !== "admin_0");
  if (isOnlyPlaceholderAdmin && hadRealColleagues) {
    console.error("Bloccata sovrascrittura accidentale di settings/config con Admin di default.");
    showToast("Salvataggio bloccato per protezione dati.");
    return false;
  }

  setSyncStatus("syncing", "Salvataggio...");
  try {
    const cleanPayload = {
      ...nextSettings,
      colleagues: nextCols.map(stripLegacyPin),
      updatedAt: new Date().toISOString()
    };
    await setDoc(settingsRef, cleanPayload);
    firestoreError = null;
    setSyncStatus("live", "Live");
    return true;
  } catch (err) {
    console.error("Errore salvataggio impostazioni:", err);
    firestoreError = err;
    setSyncStatus("error", "Errore");
    showToast("Errore salvataggio su Firestore.");
    renderActiveView();
    return false;
  }
}

async function saveSubmissionToFirestore(dateISO, colleague, times, skipped) {
  setSyncStatus("syncing", "Salvataggio...");
  const dayRef = doc(db, DAYS_COLLECTION, dateISO);
  const payload = {
    playerId: colleague.id,
    name: colleague.name,
    times,
    skipped,
    submitted: true,
    updatedAt: new Date().toISOString()
  };

  try {
    await setDoc(
      dayRef,
      {
        date: dateISO,
        submissions: {
          [colleague.id]: payload
        }
      },
      {
        mergeFields: ["date", new FieldPath("submissions", colleague.id)]
      }
    );
    firestoreError = null;
    setSyncStatus("live", "Live");
    return payload;
  } catch (err) {
    console.error("Errore salvataggio tempi:", err);
    firestoreError = err;
    setSyncStatus("error", "Errore");
    throw err;
  }
}

async function removeSubmissionFromFirestore(dateISO, playerId) {
  setSyncStatus("syncing", "Salvataggio...");
  const dayRef = doc(db, DAYS_COLLECTION, dateISO);
  try {
    await updateDoc(dayRef, new FieldPath("submissions", playerId), deleteField());
    firestoreError = null;
    setSyncStatus("live", "Live");
  } catch (err) {
    // If doc doesn't exist, ignore gracefully
    if (err && err.code === "not-found") {
      setSyncStatus("live", "Live");
      return;
    }
    console.error("Errore rimozione tempi:", err);
    firestoreError = err;
    setSyncStatus("error", "Errore");
    throw err;
  }
}

async function setRevealedForAllToday(flag) {
  const todayISO = getTodayISO();
  setSyncStatus("syncing", "Salvataggio...");
  const dayRef = doc(db, DAYS_COLLECTION, todayISO);
  try {
    await setDoc(
      dayRef,
      {
        date: todayISO,
        revealedForAll: Boolean(flag),
        revealedAt: flag ? new Date().toISOString() : null
      },
      { merge: true }
    );
    firestoreError = null;
    setSyncStatus("live", "Live");
    return true;
  } catch (err) {
    console.error("Errore aggiornamento svelamento:", err);
    firestoreError = err;
    setSyncStatus("error", "Errore");
    showToast("Errore durante l'aggiornamento su Firestore.");
    return false;
  }
}

function isTodayRevealedForAll() {
  const todayISO = getTodayISO();
  return Boolean(daysByDate[todayISO]?.revealedForAll);
}

function isAutoRevealTriggered() {
  return Boolean(settings.autoRevealTime && isTimeAtOrAfter(settings.autoRevealTime));
}

function isTodayEffectivelyRevealed() {
  if (todayManualHide) return false;
  return todayRevealed || isTodayRevealedForAll() || isAutoRevealTriggered();
}

function triggerSubtleConfetti() {
  if (!confettiCanvas) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const todayISO = getTodayISO();
  if (celebratedDateISO === todayISO) return;
  celebratedDateISO = todayISO;

  const ctx = confettiCanvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  confettiCanvas.width = Math.floor(w * dpr);
  confettiCanvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const colors = ["#0a66c2", "#3b82f6", "#facc15", "#34d399", "#fb923c", "#ffffff"];
  const particles = Array.from({ length: 42 }, () => ({
    x: w * (0.2 + Math.random() * 0.6),
    y: h * (0.18 + Math.random() * 0.12),
    vx: (Math.random() - 0.5) * 6.5,
    vy: -3.2 - Math.random() * 5.2,
    size: 5 + Math.random() * 5,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.25,
    color: colors[Math.floor(Math.random() * colors.length)]
  }));

  const start = performance.now();
  const duration = 1650;

  function frame(now) {
    const elapsed = now - start;
    if (elapsed >= duration) {
      ctx.clearRect(0, 0, w, h);
      return;
    }
    ctx.clearRect(0, 0, w, h);
    const alpha = elapsed > duration * 0.65 ? Math.max(0, 1 - (elapsed - duration * 0.65) / (duration * 0.35)) : 1;
    ctx.globalAlpha = alpha;

    particles.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22;
      p.vx *= 0.99;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
      ctx.restore();
    });

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function maybeCelebrateTodayReveal() {
  const todayISO = getTodayISO();
  if (selectedDate !== todayISO || !isTodayEffectivelyRevealed()) return;
  const subs = daysByDate[todayISO]?.submissions || {};
  const lb = computeDayLeaderboard({
    colleagues: settings.colleagues,
    games: settings.games,
    submissions: subs,
    skipPenalty: settings.skipPenalty
  });
  if (lb.activeRows.length > 0) {
    triggerSubtleConfetti();
  }
}

function checkDayRolloverAndAutoReveal() {
  const nowToday = getTodayISO();
  const prevEffective = isTodayEffectivelyRevealed();

  if (nowToday !== lastKnownTodayISO) {
    const oldToday = lastKnownTodayISO;
    lastKnownTodayISO = nowToday;
    if (selectedDate === oldToday) {
      selectedDate = nowToday;
    }
    if (adminScoreDate === oldToday) {
      adminScoreDate = nowToday;
    }
    selectedMonthKey = getCurrentMonthKey();
    todayRevealed = false;
    todayManualHide = false;
    celebratedDateISO = null;
    entryDraft.dirty = false;
    hydrateEntryDraft(true);
    if (currentUser) {
      renderActiveView();
      showToast("Nuova giornata pronta!");
    }
    return;
  }

  // Check if auto-reveal clock just crossed the configured time
  if (currentUser && activeView === "leaderboard" && !prevEffective && isTodayEffectivelyRevealed()) {
    renderLeaderboardView();
    maybeCelebrateTodayReveal();
  }
}

function openSelfPinModal() {
  if (!currentUser) return;
  openModal(
    "Cambia il tuo PIN",
    `
      <p class="modal-desc">
        Profilo: <strong>${escapeHtml(currentUser.name)}</strong>. Scegli un nuovo PIN personale a 4 cifre.
      </p>
      <form id="selfPinForm" autocomplete="off">
        <div class="form-field">
          <label class="form-label" for="spCurrent">PIN attuale</label>
          <input id="spCurrent" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" class="form-control" placeholder="••••" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="spNew">Nuovo PIN (4 cifre)</label>
          <input id="spNew" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" class="form-control" placeholder="••••" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="spConfirm">Conferma nuovo PIN</label>
          <input id="spConfirm" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" class="form-control" placeholder="••••" required />
        </div>
        <div id="spError" class="form-error hidden" role="alert"></div>
        <div class="modal-actions">
          <button type="button" id="spCancelBtn" class="btn">Annulla</button>
          <button type="submit" class="btn btn-primary">Salva PIN</button>
        </div>
      </form>
    `,
    "key"
  );

  const currIn = document.getElementById("spCurrent");
  const newIn = document.getElementById("spNew");
  const confIn = document.getElementById("spConfirm");
  const errEl = document.getElementById("spError");

  [currIn, newIn, confIn].forEach((el) => {
    el.addEventListener("input", () => {
      el.value = el.value.replace(/\D/g, "").slice(0, 4);
      errEl.classList.add("hidden");
    });
  });

  document.getElementById("spCancelBtn").addEventListener("click", closeModal);
  document.getElementById("selfPinForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const curr = currIn.value.trim();
    const nextPin = newIn.value.trim();
    const conf = confIn.value.trim();

    const validCurr = await verifyPin(currentUser, curr);
    if (!validCurr) {
      errEl.textContent = "Il PIN attuale non è corretto.";
      errEl.classList.remove("hidden");
      currIn.focus();
      return;
    }
    if (!/^\d{4}$/.test(nextPin)) {
      errEl.textContent = "Il nuovo PIN deve avere 4 cifre numeriche.";
      errEl.classList.remove("hidden");
      newIn.focus();
      return;
    }
    if (nextPin !== conf) {
      errEl.textContent = "I due nuovi PIN non coincidono.";
      errEl.classList.remove("hidden");
      confIn.focus();
      return;
    }

    const newHash = await hashPin(currentUser.id, nextPin);
    const nextColleagues = sortColleaguesBySurname(
      settings.colleagues.map((c) => {
        if (c.id !== currentUser.id) return c;
        return { id: c.id, name: c.name, pinHash: newHash, role: c.role, paused: Boolean(c.paused) };
      })
    );
    saveSession(currentUser.id, newHash);

    closeModal();
    const ok = await saveSettingsToFirestore({ ...settings, colleagues: nextColleagues });
    if (ok) showToast("PIN aggiornato e cifrato con successo!");
  });

  currIn.focus();
}

function bindSmartNextNavigation(container) {
  if (!container) return;
  const inputs = Array.from(container.querySelectorAll(".time-num-input"));
  inputs.forEach((input, idx) => {
    input.setAttribute("enterkeyhint", idx < inputs.length - 1 ? "next" : "done");
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const next = inputs[idx + 1];
      if (next) {
        next.focus();
        next.select();
      } else {
        input.blur();
      }
    });
  });
}

function startFirestoreListeners() {
  onSnapshot(
    settingsRef,
    async (snap) => {
      firestoreError = null;
      if (!snap.exists()) {
        // MAI sovrascrivere automaticamente settings/config su Firestore:
        // uno snapshot vuoto da cache offline (fromCache) azzererebbe la lista colleghi!
        if (snap.metadata?.fromCache) {
          setSyncStatus("syncing", "Riconnessione...");
          return;
        }
        if (!settingsLoaded) {
          settings = createDefaultSettings();
          settingsLoaded = true;
        }
        setSyncStatus("error", "Config mancante");
        await reconcileSessionWithSettings();
        return;
      } else {
        settings = sanitizeSettingsData(snap.data());
        settingsLoaded = true;
        setSyncStatus("live", "Live");
      }

      await reconcileSessionWithSettings();
      if (currentUser) {
        if (isAdmin()) {
          migrateLegacyPinsIfNeeded();
        }
        if (activeView === "entry" && !entryDraft.dirty) {
          hydrateEntryDraft(false);
          renderActiveView();
        } else if (activeView !== "entry") {
          renderActiveView();
        }
      }
    },
    async (err) => {
      console.error("Firestore settings listener error:", err);
      firestoreError = err;
      settingsLoaded = true;
      setSyncStatus("error", "Errore permessi");
      await reconcileSessionWithSettings();
      if (currentUser) renderActiveView();
    }
  );

  onSnapshot(
    daysColRef,
    (querySnap) => {
      const todayISO = getTodayISO();
      const wasRevealedForAll = Boolean(daysByDate[todayISO]?.revealedForAll);
      const nextMap = {};
      querySnap.forEach((docSnap) => {
        const data = docSnap.data();
        const dateKey = data.date || docSnap.id;
        nextMap[dateKey] = {
          date: dateKey,
          revealedForAll: Boolean(data.revealedForAll),
          submissions: data.submissions && typeof data.submissions === "object"
            ? data.submissions
            : {}
        };
      });
      daysByDate = nextMap;

      const nowRevealedForAll = Boolean(daysByDate[todayISO]?.revealedForAll);
      if (!wasRevealedForAll && nowRevealedForAll) {
        todayManualHide = false;
      }

      if (!currentUser) return;

      if (activeView === "entry") {
        // Only refresh entry form if user's own submission updated externally and form isn't dirty
        const mySub = daysByDate[todayISO]?.submissions?.[currentUser.id];
        const remoteUpdatedAt = mySub?.updatedAt || null;
        if (!entryDraft.dirty && remoteUpdatedAt !== entryDraft.hydratedUpdatedAt) {
          hydrateEntryDraft(true);
          renderEntryView();
        }
      } else if (activeView === "leaderboard") {
        renderLeaderboardView();
        if (!wasRevealedForAll && nowRevealedForAll && leaderboardSubView === "daily") {
          maybeCelebrateTodayReveal();
        }
      } else if (activeView === "admin" && adminSubView !== "scores") {
        renderAdminView();
      }
    },
    (err) => {
      console.error("Firestore days listener error:", err);
      firestoreError = err;
      setSyncStatus("error", "Errore permessi");
      if (currentUser) renderActiveView();
    }
  );
}

// =========================================================================
// 7. Navigation
// =========================================================================
function updateNavIndicators() {
  bottomNav.querySelectorAll(".nav-tab").forEach((btn) => {
    const view = btn.getAttribute("data-view");
    const isActive = activeView === view;
    btn.classList.toggle("active", isActive);
    if (isActive) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  adminToggleBtn.classList.toggle("active", activeView === "admin");
}

function switchView(nextView) {
  if (nextView === "admin" && !isAdmin()) return;
  activeView = nextView;
  if (activeView === "entry") {
    hydrateEntryDraft(false);
  }
  updateNavIndicators();
  renderActiveView();
  window.scrollTo({ top: 0, behavior: "instant" });
}

bottomNav.querySelectorAll(".nav-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    switchView(btn.getAttribute("data-view"));
  });
});

adminToggleBtn.addEventListener("click", () => {
  if (!isAdmin()) return;
  switchView(activeView === "admin" ? "entry" : "admin");
});

profilePinBtn?.addEventListener("click", () => {
  openSelfPinModal();
});

themeToggleBtn.addEventListener("click", () => {
  applyTheme(currentTheme === "dark" ? "light" : "dark");
});
loginThemeBtn.addEventListener("click", () => {
  applyTheme(currentTheme === "dark" ? "light" : "dark");
});

function renderActiveView() {
  if (!currentUser) return;
  updateNavIndicators();
  if (activeView === "entry") renderEntryView();
  else if (activeView === "leaderboard") renderLeaderboardView();
  else if (activeView === "admin") renderAdminView();
}

// =========================================================================
// 8. View 1: Entry Form (Manual Own Times for Today)
// =========================================================================
function buildDraftFieldsFromSubmission(gamesList, submission) {
  const fields = {};
  gamesList.forEach((g) => {
    const isSkipped = Boolean(submission?.skipped?.[g.id]);
    const rawSec = isSkipped ? null : normalizeSeconds(submission?.times?.[g.id]);
    const ms = secondsToMinSec(rawSec);
    fields[g.id] = {
      min: ms.min,
      sec: ms.sec,
      skipped: isSkipped
    };
  });
  return fields;
}

function hydrateEntryDraft(force = false) {
  if (!currentUser) return;
  const todayISO = getTodayISO();
  const activeGames = getActiveGames();
  const mySub = daysByDate[todayISO]?.submissions?.[currentUser.id] || null;
  const remoteUpdatedAt = mySub?.updatedAt || null;

  if (
    force ||
    entryDraft.dateISO !== todayISO ||
    (!entryDraft.dirty && entryDraft.hydratedUpdatedAt !== remoteUpdatedAt)
  ) {
    entryDraft = {
      dateISO: todayISO,
      dirty: false,
      hydratedUpdatedAt: remoteUpdatedAt,
      fields: buildDraftFieldsFromSubmission(activeGames, mySub)
    };
  } else {
    // Ensure any newly added active games exist in draft
    activeGames.forEach((g) => {
      if (!entryDraft.fields[g.id]) {
        entryDraft.fields[g.id] = { min: "", sec: "", skipped: false };
      }
    });
  }
}

function formatSubmissionTimeHHMM(isoStr) {
  if (!isoStr) return "";
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function renderGameCardActionSlot(gameId, gameLabel, { skipped, hasTime }) {
  if (skipped) {
    return `
      <button
        type="button"
        class="skip-toggle-btn active"
        data-action="toggle-skip"
        data-game-id="${escapeHtml(gameId)}"
        aria-pressed="true"
        title="Annulla stato saltato"
      ><span class="inline-icon-text">${icon("skip", { size: 13 })} Saltato</span></button>
    `;
  }
  if (hasTime) {
    return `
      <span class="game-played-badge" title="Tempo inserito (usa × per svuotare)">
        <span class="inline-icon-text">${icon("checkCircle", { size: 13 })} Giocato</span>
      </span>
    `;
  }
  return `
    <button
      type="button"
      class="skip-toggle-btn"
      data-action="toggle-skip"
      data-game-id="${escapeHtml(gameId)}"
      aria-pressed="false"
      title="Segna ${escapeHtml(gameLabel || "gioco")} come non giocato"
    ><span class="inline-icon-text">${icon("skip", { size: 13 })} Salta</span></button>
  `;
}

function buildGameCardsHtml(gamesList, fieldsMap, idPrefix) {
  return gamesList
    .map((g) => {
      const f = fieldsMap[g.id] || { min: "", sec: "", skipped: false };
      const parsed = f.skipped ? { valid: true, seconds: null } : minSecToSeconds(f.min, f.sec);
      const hasTime = !f.skipped && parsed.valid && parsed.seconds !== null;
      const isInvalid = !f.skipped && !parsed.valid;

      let cardClasses = "game-entry-card";
      if (f.skipped) cardClasses += " is-skipped";
      else if (isInvalid) cardClasses += " is-invalid";
      else if (hasTime) cardClasses += " has-time";

      let previewText = "Inserisci minuti e/o secondi";
      if (f.skipped) previewText = "Segnato come non giocato";
      else if (isInvalid) previewText = parsed.error;
      else if (hasTime) previewText = `Tempo: ${formatLongTime(parsed.seconds)}`;

      const inputRowHtml = f.skipped
        ? `<div class="skipped-banner">
             <span class="inline-icon-text">${icon("skip", { size: 15 })} Non giocato (penalità +${settings.skipPenalty})</span>
             <button type="button" class="btn btn-sm" data-action="unskip" data-game-id="${escapeHtml(g.id)}">Inserisci tempo</button>
           </div>`
        : `<div class="time-inputs-row">
             <div class="time-field">
               <input
                 type="text"
                 inputmode="numeric"
                 pattern="[0-9]*"
                 maxlength="2"
                 class="time-num-input"
                 id="${idPrefix}_min_${escapeHtml(g.id)}"
                 data-game-id="${escapeHtml(g.id)}"
                 data-part="min"
                 value="${escapeHtml(f.min)}"
                 placeholder="0"
                 aria-label="Minuti per ${escapeHtml(g.label)}"
               />
               <span class="time-unit">min</span>
             </div>
             <span class="time-colon" aria-hidden="true">:</span>
             <div class="time-field">
               <input
                 type="text"
                 inputmode="numeric"
                 pattern="[0-9]*"
                 maxlength="4"
                 class="time-num-input"
                 id="${idPrefix}_sec_${escapeHtml(g.id)}"
                 data-game-id="${escapeHtml(g.id)}"
                 data-part="sec"
                 value="${escapeHtml(f.sec)}"
                 placeholder="00"
                 aria-label="Secondi per ${escapeHtml(g.label)}"
               />
               <span class="time-unit">sec</span>
             </div>
             <button
               type="button"
               class="clear-time-btn"
               data-action="clear"
               data-game-id="${escapeHtml(g.id)}"
               title="Svuota tempo"
               aria-label="Svuota tempo per ${escapeHtml(g.label)}"
             >&times;</button>
           </div>`;

      return `
        <div class="${cardClasses}" id="${idPrefix}_card_${escapeHtml(g.id)}" data-game-label="${escapeHtml(g.label)}">
          <div class="game-entry-top">
            <div class="game-entry-title">
              <div class="game-emoji" aria-hidden="true">${gameIcon(g, 20)}</div>
              <div>
                <div class="game-entry-name">${escapeHtml(g.label)}</div>
                <div class="game-entry-preview ${isInvalid ? "error" : ""}" id="${idPrefix}_prev_${escapeHtml(g.id)}">
                  ${escapeHtml(previewText)}
                </div>
              </div>
            </div>
            <div class="game-entry-action" id="${idPrefix}_action_${escapeHtml(g.id)}">
              ${renderGameCardActionSlot(g.id, g.label, { skipped: Boolean(f.skipped), hasTime })}
            </div>
          </div>
          ${inputRowHtml}
        </div>
      `;
    })
    .join("");
}

function updateSingleGameCardPreview(idPrefix, gameId, fieldObj) {
  const card = document.getElementById(`${idPrefix}_card_${gameId}`);
  const prev = document.getElementById(`${idPrefix}_prev_${gameId}`);
  const actionSlot = document.getElementById(`${idPrefix}_action_${gameId}`);
  if (!card || !prev) return;

  const parsed = fieldObj.skipped
    ? { valid: true, seconds: null }
    : minSecToSeconds(fieldObj.min, fieldObj.sec);

  const hasTime = !fieldObj.skipped && parsed.valid && parsed.seconds !== null;
  const isInvalid = !fieldObj.skipped && !parsed.valid;

  card.classList.toggle("has-time", hasTime);
  card.classList.toggle("is-invalid", isInvalid);
  prev.classList.toggle("error", isInvalid);

  if (fieldObj.skipped) prev.textContent = "Segnato come non giocato";
  else if (isInvalid) prev.textContent = parsed.error;
  else if (hasTime) prev.textContent = `Tempo: ${formatLongTime(parsed.seconds)}`;
  else prev.textContent = "Inserisci minuti e/o secondi";

  if (actionSlot) {
    const gameLabel = card.getAttribute("data-game-label") || "";
    actionSlot.innerHTML = renderGameCardActionSlot(gameId, gameLabel, {
      skipped: Boolean(fieldObj.skipped),
      hasTime
    });
  }
}

function collectAndValidateDraft(gamesList, fieldsMap) {
  const times = {};
  const skipped = {};
  let validCount = 0;
  let skippedCount = 0;

  for (const g of gamesList) {
    const f = fieldsMap[g.id] || { min: "", sec: "", skipped: false };
    if (f.skipped) {
      times[g.id] = null;
      skipped[g.id] = true;
      skippedCount++;
      continue;
    }
    const parsed = minSecToSeconds(f.min, f.sec);
    if (!parsed.valid) {
      return { ok: false, error: `${g.label}: ${parsed.error}` };
    }
    times[g.id] = parsed.seconds;
    skipped[g.id] = false;
    if (parsed.seconds !== null) validCount++;
  }

  return { ok: true, times, skipped, validCount, skippedCount };
}

function renderEntryView() {
  const todayISO = getTodayISO();
  const activeGames = getActiveGames();
  const mySub = daysByDate[todayISO]?.submissions?.[currentUser.id] || null;
  const alreadySubmitted = Boolean(mySub && mySub.submitted !== false);
  const savedTimeStr = formatSubmissionTimeHHMM(mySub?.updatedAt);

  const statusPillHtml = alreadySubmitted
    ? `<span class="status-pill success">${icon("checkCircle", { size: 14 })} Consegnato${savedTimeStr ? ` (${savedTimeStr})` : ""}</span>`
    : `<span class="status-pill warning">${icon("clock", { size: 14 })} Da inviare</span>`;

  const pausedNoticeHtml = currentUser.paused
    ? `<div class="alert-banner info"><span class="inline-icon-text">${icon("pause", { size: 15 })} Il tuo profilo risulta <strong>in pausa</strong>. Se salvi i tempi di oggi rientrerai comunque in classifica!</span></div>`
    : "";

  mainContent.innerHTML = `
    ${renderFirestoreErrorBanner()}

    <div class="card">
      <div class="entry-hero">
        <div>
          <h2>I tuoi tempi di oggi</h2>
          <div class="entry-hero-date inline-icon-text">${icon("calendar", { size: 14 })} ${escapeHtml(formatDateIT(todayISO, { long: true }))}</div>
        </div>
        ${statusPillHtml}
      </div>
    </div>

    ${pausedNoticeHtml}

    <div id="entryCardsWrap">
      ${buildGameCardsHtml(activeGames, entryDraft.fields, "entry")}
    </div>

    <div class="entry-save-bar">
      <div id="entryDirtyNote" class="dirty-note ${entryDraft.dirty ? "" : "hidden"}">
        ● Hai modifiche non ancora salvate
      </div>
      <button type="button" id="saveMyTimesBtn" class="btn btn-primary btn-lg btn-block">
        ${alreadySubmitted ? `${icon("edit", { size: 18 })} Aggiorna i miei tempi` : `${icon("save", { size: 18 })} Salva i miei tempi`}
      </button>
      ${alreadySubmitted
        ? `<button type="button" id="clearMyDayBtn" class="btn btn-sm btn-ghost btn-block">Svuota la mia consegna di oggi</button>`
        : ""}
    </div>
  `;

  const cardsWrap = document.getElementById("entryCardsWrap");
  const dirtyNote = document.getElementById("entryDirtyNote");
  bindSmartNextNavigation(cardsWrap);

  cardsWrap.querySelectorAll(".time-num-input").forEach((input) => {
    input.addEventListener("input", () => {
      const cleaned = input.value.replace(/\D/g, "");
      if (input.value !== cleaned) input.value = cleaned;
      const gid = input.getAttribute("data-game-id");
      const part = input.getAttribute("data-part");
      if (!entryDraft.fields[gid]) entryDraft.fields[gid] = { min: "", sec: "", skipped: false };
      entryDraft.fields[gid][part] = cleaned;
      entryDraft.dirty = true;
      dirtyNote.classList.remove("hidden");
      updateSingleGameCardPreview("entry", gid, entryDraft.fields[gid]);
    });
  });

  cardsWrap.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn || !cardsWrap.contains(btn)) return;
    const action = btn.getAttribute("data-action");
    const gid = btn.getAttribute("data-game-id");
    if (!gid) return;
    if (!entryDraft.fields[gid]) entryDraft.fields[gid] = { min: "", sec: "", skipped: false };

    if (action === "toggle-skip") {
      entryDraft.fields[gid].skipped = !entryDraft.fields[gid].skipped;
    } else if (action === "unskip") {
      entryDraft.fields[gid].skipped = false;
    } else if (action === "clear") {
      entryDraft.fields[gid].min = "";
      entryDraft.fields[gid].sec = "";
      entryDraft.fields[gid].skipped = false;
    } else {
      return;
    }
    entryDraft.dirty = true;
    renderEntryView();
  });

  const saveBtn = document.getElementById("saveMyTimesBtn");
  saveBtn.addEventListener("click", async () => {
    const check = collectAndValidateDraft(activeGames, entryDraft.fields);
    if (!check.ok) {
      showToast(check.error);
      return;
    }
    if (check.validCount === 0 && check.skippedCount === 0) {
      showToast("Inserisci almeno un tempo o segna un gioco come saltato.");
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Salvataggio in corso...";
    try {
      const saved = await saveSubmissionToFirestore(todayISO, currentUser, check.times, check.skipped);
      entryDraft.dirty = false;
      entryDraft.hydratedUpdatedAt = saved.updatedAt;
      showToast(alreadySubmitted ? "Tempi aggiornati con successo!" : "Tempi salvati su Firestore!");
      renderEntryView();
    } catch {
      saveBtn.disabled = false;
      saveBtn.innerHTML = alreadySubmitted
        ? `${icon("edit", { size: 18 })} Aggiorna i miei tempi`
        : `${icon("save", { size: 18 })} Salva i miei tempi`;
      showToast("Impossibile salvare: controlla connessione o regole Firestore.");
    }
  });

  document.getElementById("clearMyDayBtn")?.addEventListener("click", () => {
    openConfirmModal({
      title: "Svuota consegna di oggi",
      desc: "Vuoi rimuovere completamente i tuoi tempi di oggi dalla classifica?",
      confirmLabel: "Sì, svuota",
      danger: true,
      onConfirm: async () => {
        try {
          await removeSubmissionFromFirestore(todayISO, currentUser.id);
          entryDraft.dirty = false;
          entryDraft.hydratedUpdatedAt = null;
          hydrateEntryDraft(true);
          renderEntryView();
          showToast("Consegna di oggi rimossa.");
        } catch {
          showToast("Errore nella rimozione.");
        }
      }
    });
  });
}

// =========================================================================
// 9. View 2: Leaderboard (Daily + No Spoiler + General Cumulative)
// =========================================================================
function renderLeaderboardView() {
  const subHtml = leaderboardSubView === "daily"
    ? buildDailyLeaderboardHtml()
    : buildGeneralLeaderboardHtml();

  mainContent.innerHTML = `
    ${renderFirestoreErrorBanner()}

    <div class="segmented" role="tablist" aria-label="Tipo classifica">
      <button type="button" class="segmented-btn ${leaderboardSubView === "daily" ? "active" : ""}" data-lb-sub="daily">
        <span class="inline-icon-text">${icon("calendar", { size: 15 })} Giornata</span>
      </button>
      <button type="button" class="segmented-btn ${leaderboardSubView === "general" ? "active" : ""}" data-lb-sub="general">
        <span class="inline-icon-text">${icon("trophy", { size: 15 })} Generale</span>
      </button>
    </div>

    ${subHtml}
  `;

  mainContent.querySelectorAll("[data-lb-sub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      leaderboardSubView = btn.getAttribute("data-lb-sub");
      renderLeaderboardView();
    });
  });

  if (leaderboardSubView === "daily") {
    bindDailyLeaderboardEvents();
  } else {
    bindGeneralLeaderboardEvents();
  }
}

function buildDailyLeaderboardHtml() {
  const todayISO = getTodayISO();
  const isToday = selectedDate === todayISO;
  const dayDoc = daysByDate[selectedDate] || { date: selectedDate, submissions: {} };
  const submissions = dayDoc.submissions || {};

  // Recent recorded dates for quick mobile tapping
  const recordedDates = Object.keys(daysByDate)
    .filter((d) => {
      const subs = daysByDate[d]?.submissions || {};
      return Object.keys(subs).length > 0;
    })
    .sort((a, b) => b.localeCompare(a));

  const chipDates = [todayISO, ...recordedDates.filter((d) => d !== todayISO)].slice(0, 5);
  const recentChipsHtml = chipDates.length > 1
    ? `<div class="recent-dates-strip">
         ${chipDates
           .map((d) => {
             const label = d === todayISO ? "Oggi" : formatDateIT(d).replace(/\s+\d{4}$/, "");
             return `<button type="button" class="date-chip ${d === selectedDate ? "active" : ""}" data-pick-date="${d}">${escapeHtml(label)}</button>`;
           })
           .join("")}
       </div>`
    : "";

  const dateBarHtml = `
    <div class="date-bar">
      <button type="button" class="date-nav-btn" id="prevDayBtn" aria-label="Giorno precedente">${icon("chevronLeft", { size: 18 })}</button>
      <div class="date-center">
        <input type="date" id="datePickerInput" class="date-input-native" value="${selectedDate}" max="${todayISO}" aria-label="Seleziona data" />
      </div>
      <button type="button" class="date-nav-btn" id="nextDayBtn" aria-label="Giorno successivo" ${isToday ? "disabled" : ""}>${icon("chevronRight", { size: 18 })}</button>
    </div>
    ${recentChipsHtml}
  `;

  const lb = computeDayLeaderboard({
    colleagues: settings.colleagues,
    games: settings.games,
    submissions,
    skipPenalty: settings.skipPenalty,
    dailyPointsMode: settings.dailyPointsMode
  });

  // NO SPOILER MODE (active by default for Today until revealed locally, by Admin, or by auto-reveal time)
  const effectiveTodayRevealed = isTodayEffectivelyRevealed();
  const revealedForAll = isTodayRevealedForAll();
  if (isToday && !effectiveTodayRevealed) {
    const activeColleagues = settings.colleagues.filter((c) => !c.paused || submissions[c.id]);
    const pausedOnly = settings.colleagues.filter((c) => c.paused && !submissions[c.id]);
    const activeGamesCount = lb.dayGames.length;

    let deliveredCount = 0;
    const rowsHtml = activeColleagues
      .map((c) => {
        const sub = submissions[c.id];
        const hasSubmitted = Boolean(sub && sub.submitted !== false);
        let playedGames = 0;
        if (hasSubmitted) {
          deliveredCount++;
          lb.dayGames.forEach((g) => {
            const isSk = Boolean(sub.skipped && sub.skipped[g.id]);
            if (!isSk && normalizeSeconds(sub.times?.[g.id]) !== null) playedGames++;
          });
        }

        let badgeHtml = `<span class="status-pill muted">${icon("clock", { size: 13 })} In attesa</span>`;
        if (hasSubmitted && playedGames > 0) {
          badgeHtml = `<span class="status-pill success">${icon("checkCircle", { size: 13 })} Consegnato</span>`;
        } else if (hasSubmitted && playedGames === 0) {
          badgeHtml = `<span class="status-pill warning">${icon("skip", { size: 13 })} Non gioca</span>`;
        }

        const isMe = c.id === currentUser.id;
        const subText = hasSubmitted
          ? (playedGames > 0 ? `${playedGames}/${activeGamesCount} giochi compilati` : "Tutti i giochi saltati")
          : "Nessun tempo inviato";

        return `
          <div class="delivery-row ${isMe ? "is-me" : ""}">
            <div class="person-ident">
              <div class="avatar">${escapeHtml(getInitials(c.name))}</div>
              <div style="min-width:0">
                <div class="person-name">${escapeHtml(c.name)}${isMe ? " (Tu)" : ""}</div>
                <div class="person-sub">${escapeHtml(subText)}</div>
              </div>
            </div>
            ${badgeHtml}
          </div>
        `;
      })
      .join("");

    const totalExpected = activeColleagues.length;
    const pct = totalExpected > 0 ? Math.round((deliveredCount / totalExpected) * 100) : 0;

    const pausedHtml = pausedOnly.length > 0
      ? `<div class="note-box"><span class="inline-icon-text">${icon("pause", { size: 14 })} <strong>In pausa/ferie:</strong></span> ${pausedOnly.map((p) => escapeHtml(p.name)).join(", ")}</div>`
      : "";

    const autoRevealNoteHtml = settings.autoRevealTime
      ? `<div class="spoiler-auto-note inline-icon-text" style="justify-content:center;width:100%;">${icon("clock", { size: 13 })} Svelamento automatico alle ${escapeHtml(settings.autoRevealTime)}</div>`
      : "";

    const adminRevealAllBtnHtml = isAdmin()
      ? `<button type="button" id="revealForAllBtn" class="btn btn-sm btn-block" style="margin-top:8px;">
           ${icon("sparkles", { size: 15 })} Svela per tutto l'ufficio
         </button>`
      : "";

    return `
      ${dateBarHtml}

      <div class="card spoiler-hero">
        <div class="spoiler-progress-head">
          <span class="spoiler-progress-count">${deliveredCount} su ${totalExpected} hanno consegnato</span>
          <span class="spoiler-progress-pct">${pct}%</span>
        </div>
        <div class="progress-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>

        <button type="button" id="revealLeaderboardBtn" class="btn btn-primary btn-lg btn-block">
          Svela classifica
        </button>
        ${adminRevealAllBtnHtml}
        ${autoRevealNoteHtml}
      </div>

      <div class="section-heading">
        <span>Stato consegne · ${escapeHtml(formatDateIT(selectedDate))}</span>
      </div>

      <div class="delivery-list">
        ${rowsHtml}
      </div>

      ${pausedHtml}
    `;
  }

  // REVEALED DAILY LEADERBOARD (Today revealed, or any past date)
  const adminRevealToggleHtml = isToday && isAdmin()
    ? (revealedForAll
        ? `<button type="button" id="hideForAllBtn" class="btn btn-sm">${icon("eyeOff", { size: 14 })} Nascondi per tutti</button>`
        : `<button type="button" id="revealForAllBtn" class="btn btn-sm">${icon("sparkles", { size: 14 })} Svela per tutti</button>`)
    : "";

  const topToolbarHtml = `
    <div class="reveal-toolbar">
      <span class="status-pill primary">${icon("calendar", { size: 13 })} ${escapeHtml(formatDateIT(selectedDate))}</span>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${adminRevealToggleHtml}
        ${isToday ? `<button type="button" id="hideSpoilerBtn" class="btn btn-sm">${icon("eyeOff", { size: 14 })} Nascondi</button>` : ""}
        ${lb.activeRows.length > 0 ? `<button type="button" id="copyDailyBtn" class="btn btn-sm btn-primary">${icon("copy", { size: 14 })} Copia</button>` : ""}
      </div>
    </div>
  `;

  if (lb.activeRows.length === 0) {
    return `
      ${dateBarHtml}
      ${topToolbarHtml}
      <div class="empty-state">
        <div class="empty-state-icon">${icon("barChart", { size: 26 })}</div>
        <h3>Nessun risultato per questa data</h3>
        <p>${isToday ? "Inserisci i tuoi tempi dalla tab in basso per aprire la classifica di oggi." : "Nessun collega ha registrato tempi in questa giornata."}</p>
        ${isToday ? `<button type="button" id="goToEntryBtn" class="btn btn-primary" style="margin-top:14px;">${icon("timer", { size: 17 })} Inserisci i miei tempi</button>` : ""}
      </div>
    `;
  }

  // Podium Top 3
  const podiumHtml = `
    <div class="podium-stack">
      ${lb.activeRows
        .slice(0, 3)
        .map((row) => {
          const posClass = row.position <= 3 ? `pos-${row.position}` : "";
          const medalSvg = row.position === 1 ? icon("trophy", { size: 20 }) : icon("medal", { size: 20 });
          return `
            <div class="podium-card ${posClass}">
              <div class="podium-medal">${medalSvg}</div>
              <div class="podium-info">
                <div class="podium-name">${row.position}° ${escapeHtml(row.name)}</div>
                <div class="podium-meta">
                  Totale Rango: <strong>${row.totalRank}</strong> · Tempo: <strong>${formatShortTime(row.totalTime)}</strong>
                </div>
              </div>
              <span class="status-pill primary">${row.points} pt</span>
            </div>
          `;
        })
        .join("")}
    </div>
  `;

  // MVP Grid (2 columns, fits 390px cleanly)
  const mvpHtml = `
    <div class="section-heading"><span class="inline-icon-text">${icon("zap", { size: 14, className: "icon-primary" })} Migliori tempi per gioco</span></div>
    <div class="mvp-grid">
      ${lb.dayGames
        .map((g) => {
          const gr = lb.gameResults[g.id];
          const bestStr = gr && gr.bestTime !== null ? formatShortTime(gr.bestTime) : "—";
          const winStr = gr && gr.winners.length > 0 ? gr.winners.join(", ") : "—";
          return `
            <div class="mvp-card" title="${escapeHtml(winStr)} (${escapeHtml(bestStr)})">
              <div class="mvp-top">
                <span class="inline-icon-text">${gameIcon(g, 14)} ${escapeHtml(g.label)}</span>
                <span class="mvp-time">${escapeHtml(bestStr)}</span>
              </div>
              <div class="mvp-winner">${escapeHtml(winStr)}</div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;

  // Full Ranking Cards (Expandable, zero horizontal scroll)
  const allExpanded = lb.activeRows.every((r) => expandedRankIds.has(r.id));
  const cardsHtml = lb.activeRows
    .map((row) => {
      const isMe = row.id === currentUser.id;
      const isOpen = expandedRankIds.has(row.id);
      let posClass = "pos-badge";
      if (row.position === 1) posClass += " p1";
      else if (row.position === 2) posClass += " p2";
      else if (row.position === 3) posClass += " p3";

      const breakdownHtml = lb.dayGames
        .map((g) => {
          const cell = row.perGame[g.id];
          const rankStr = cell.rank === 0 ? "—" : `${cell.rank}°`;
          const timeStr = cell.skipped ? "saltato" : formatShortTime(cell.time);
          return `
            <div class="game-breakdown-item ${cell.skipped ? "skipped" : ""}">
              <span class="gb-name inline-icon-text">${gameIcon(g, 14)} ${escapeHtml(g.label)}</span>
              <span class="gb-val">
                <span class="gb-rank">${rankStr}</span>
                <span class="gb-time">${escapeHtml(timeStr)}</span>
              </span>
            </div>
          `;
        })
        .join("");

      return `
        <div class="rank-card ${isMe ? "is-me" : ""} ${isOpen ? "open" : ""}" data-rank-card="${escapeHtml(row.id)}">
          <button type="button" class="rank-card-header" data-toggle-rank="${escapeHtml(row.id)}" aria-expanded="${isOpen}">
            <div class="rank-card-left">
              <span class="${posClass}">${row.position}°</span>
              <div style="min-width:0">
                <div class="person-name">${escapeHtml(row.name)}${isMe ? " (Tu)" : ""}</div>
                <div class="person-sub inline-icon-text">${icon("clock", { size: 12 })} ${formatShortTime(row.totalTime)} · ${row.playedCount}/${row.totalGames} giochi · ${row.points} pt</div>
              </div>
            </div>
            <div class="rank-card-metrics">
              <span class="rank-pill-main" title="Somma dei piazzamenti nei giochi (più basso è meglio)"><span class="rank-pill-prefix">Rango</span>${row.totalRank}</span>
              <span class="rank-chevron" aria-hidden="true">${icon("chevronDown", { size: 16 })}</span>
            </div>
          </button>
          <div class="rank-card-detail">
            <div class="game-breakdown-grid">${breakdownHtml}</div>
          </div>
        </div>
      `;
    })
    .join("");

  const notes = [];
  if (lb.zeroGameSubmittedNames.length > 0) {
    notes.push(`<strong>Non giocano oggi:</strong> ${lb.zeroGameSubmittedNames.map(escapeHtml).join(", ")}`);
  }
  if (lb.waitingNames.length > 0) {
    notes.push(`<strong>Senza tempi:</strong> ${lb.waitingNames.map(escapeHtml).join(", ")}`);
  }
  if (lb.pausedNames.length > 0) {
    notes.push(`<strong>In pausa/ferie:</strong> ${lb.pausedNames.map(escapeHtml).join(", ")}`);
  }
  notes.push(
    `<span class="inline-icon-text">${icon("info", { size: 14 })}</span> Vince il <strong>Totale Rango</strong> più basso (somma dei piazzamenti nei singoli giochi). Penalità gioco saltato: <strong>Attivi + ${lb.skipPenaltyExtra}</strong> (${lb.penaltyRankValue}° su ${lb.activeRows.length} attivi).`
  );

  return `
    ${dateBarHtml}
    ${topToolbarHtml}
    ${podiumHtml}
    ${mvpHtml}

    <div class="section-heading">
      <span>Classifica completa (${lb.activeRows.length})</span>
      <button type="button" id="toggleAllRanksBtn" class="btn btn-sm btn-ghost" style="min-height:30px;padding:2px 8px;">
        ${allExpanded ? "Comprimi" : "Espandi tutti"}
      </button>
    </div>

    <div class="rank-cards-list">${cardsHtml}</div>
    <div class="note-box">${notes.join("<br>")}</div>
  `;
}

function bindDailyLeaderboardEvents() {
  const todayISO = getTodayISO();

  document.getElementById("prevDayBtn")?.addEventListener("click", () => {
    selectedDate = shiftDateISO(selectedDate, -1);
    renderLeaderboardView();
  });

  document.getElementById("nextDayBtn")?.addEventListener("click", () => {
    const next = shiftDateISO(selectedDate, 1);
    if (next <= todayISO) {
      selectedDate = next;
      renderLeaderboardView();
    }
  });

  document.getElementById("datePickerInput")?.addEventListener("change", (e) => {
    if (e.target.value) {
      selectedDate = e.target.value > todayISO ? todayISO : e.target.value;
      renderLeaderboardView();
    }
  });

  mainContent.querySelectorAll("[data-pick-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedDate = btn.getAttribute("data-pick-date");
      renderLeaderboardView();
    });
  });

  document.getElementById("revealLeaderboardBtn")?.addEventListener("click", () => {
    todayManualHide = false;
    todayRevealed = true;
    renderLeaderboardView();
    maybeCelebrateTodayReveal();
  });

  document.getElementById("hideSpoilerBtn")?.addEventListener("click", () => {
    todayRevealed = false;
    todayManualHide = true;
    renderLeaderboardView();
  });

  document.getElementById("revealForAllBtn")?.addEventListener("click", async () => {
    todayManualHide = false;
    todayRevealed = true;
    const ok = await setRevealedForAllToday(true);
    if (ok) {
      showToast("Classifica svelata per tutto l'ufficio!");
      renderLeaderboardView();
      maybeCelebrateTodayReveal();
    }
  });

  document.getElementById("hideForAllBtn")?.addEventListener("click", async () => {
    todayRevealed = false;
    todayManualHide = false;
    const ok = await setRevealedForAllToday(false);
    if (ok) {
      showToast("Classifica nascosta nuovamente per tutti.");
      renderLeaderboardView();
    }
  });

  document.getElementById("goToEntryBtn")?.addEventListener("click", () => {
    switchView("entry");
  });

  mainContent.querySelectorAll("[data-toggle-rank]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-toggle-rank");
      if (expandedRankIds.has(id)) expandedRankIds.delete(id);
      else expandedRankIds.add(id);
      const card = mainContent.querySelector(`[data-rank-card="${CSS.escape(id)}"]`);
      if (card) {
        const isOpen = expandedRankIds.has(id);
        card.classList.toggle("open", isOpen);
        btn.setAttribute("aria-expanded", String(isOpen));
      }
    });
  });

  document.getElementById("toggleAllRanksBtn")?.addEventListener("click", () => {
    const dayDoc = daysByDate[selectedDate] || { submissions: {} };
    const lb = computeDayLeaderboard({
      colleagues: settings.colleagues,
      games: settings.games,
      submissions: dayDoc.submissions || {},
      skipPenalty: settings.skipPenalty
    });
    const allOpen = lb.activeRows.every((r) => expandedRankIds.has(r.id));
    if (allOpen) expandedRankIds.clear();
    else lb.activeRows.forEach((r) => expandedRankIds.add(r.id));
    renderLeaderboardView();
  });

  document.getElementById("copyDailyBtn")?.addEventListener("click", () => {
    const dayDoc = daysByDate[selectedDate] || { submissions: {} };
    const lb = computeDayLeaderboard({
      colleagues: settings.colleagues,
      games: settings.games,
      submissions: dayDoc.submissions || {},
      skipPenalty: settings.skipPenalty
    });
    const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };
    const lines = [`🏆 Classifica LinkedIn Games (${formatDateIT(selectedDate)})`];
    lb.activeRows.forEach((r) => {
      const prefix = medals[r.position] || `${r.position}°`;
      lines.push(`${prefix} ${r.name} — Rango: ${r.totalRank} (${formatShortTime(r.totalTime)}, ${r.playedCount}/${r.totalGames})`);
    });
    const mvpParts = lb.dayGames
      .filter((g) => lb.gameResults[g.id]?.bestTime !== null)
      .map((g) => `${g.icon} ${g.label}: ${lb.gameResults[g.id].winners.join(", ")} (${formatShortTime(lb.gameResults[g.id].bestTime)})`);
    if (mvpParts.length > 0) {
      lines.push("", "⚡ Migliori tempi:", ...mvpParts);
    }
    copyToClipboard(lines.join("\n"), "Classifica copiata negli appunti!");
  });
}

function getActiveGeneralScoringMode() {
  return sanitizeGeneralScoringMode(generalModeOverride || settings.generalScoringMode);
}

function getMonthChoices(excludeDateISO) {
  const currentMonth = getCurrentMonthKey();
  const recorded = getAvailableMonths(daysByDate, excludeDateISO);
  const merged = Array.from(new Set([currentMonth, ...recorded])).sort((a, b) => b.localeCompare(a));
  return merged;
}

function buildGeneralLeaderboardHtml() {
  const todayISO = getTodayISO();
  const todayHasData = Object.keys(daysByDate[todayISO]?.submissions || {}).length > 0;
  const excludeToday = !isTodayEffectivelyRevealed() && todayHasData;
  const activeMode = getActiveGeneralScoringMode();
  const officialMode = sanitizeGeneralScoringMode(settings.generalScoringMode);

  const monthChoices = getMonthChoices(excludeToday ? todayISO : null);
  if (!monthChoices.includes(selectedMonthKey)) {
    selectedMonthKey = monthChoices[0] || getCurrentMonthKey();
  }
  const monthIdx = monthChoices.indexOf(selectedMonthKey);

  const { includedDays, standings, unqualified, meta } = computeCumulativeStandings({
    daysByDate,
    colleagues: settings.colleagues,
    games: settings.games,
    skipPenalty: settings.skipPenalty,
    filterPeriod: generalFilter,
    monthKey: selectedMonthKey,
    scoringMode: activeMode,
    dailyPointsMode: settings.dailyPointsMode,
    excludeDateISO: excludeToday ? todayISO : null
  });

  const hallOfFame = computeMonthlyHallOfFame({
    daysByDate,
    colleagues: settings.colleagues,
    games: settings.games,
    skipPenalty: settings.skipPenalty,
    scoringMode: activeMode,
    dailyPointsMode: settings.dailyPointsMode,
    excludeDateISO: excludeToday ? todayISO : null
  });

  const spoilerNoteHtml = excludeToday
    ? `<div class="alert-banner info" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
         <span>La giornata di oggi è esclusa finché non sveli la classifica.</span>
         <button type="button" id="revealFromGeneralBtn" class="btn btn-sm btn-primary">Svela oggi</button>
       </div>`
    : "";

  const filtersHtml = `
    <div class="recent-dates-strip">
      <button type="button" class="date-chip ${generalFilter === "7d" ? "active" : ""}" data-gen-filter="7d">Ultimi 7 giorni</button>
      <button type="button" class="date-chip ${generalFilter === "month" ? "active" : ""}" data-gen-filter="month">Mese</button>
      <button type="button" class="date-chip ${generalFilter === "all" ? "active" : ""}" data-gen-filter="all">Tutto</button>
    </div>
  `;

  const monthNavHtml = generalFilter === "month"
    ? `<div class="month-nav-bar">
         <button type="button" id="prevMonthBtn" class="date-nav-btn" style="height:40px;" aria-label="Mese precedente" ${monthIdx >= monthChoices.length - 1 ? "disabled" : ""}>${icon("chevronLeft", { size: 17 })}</button>
         <div class="month-select-wrap">
           <span class="month-select-label">${escapeHtml(formatMonthIT(selectedMonthKey))}</span>
           <span class="month-select-caret" aria-hidden="true">${icon("chevronDown", { size: 15 })}</span>
           <select id="monthSelectInput" class="month-nav-select" aria-label="Seleziona mese">
             ${monthChoices
               .map((m) => `<option value="${m}" ${m === selectedMonthKey ? "selected" : ""}>${escapeHtml(formatMonthIT(m))}</option>`)
               .join("")}
           </select>
         </div>
         <button type="button" id="nextMonthBtn" class="date-nav-btn" style="height:40px;" aria-label="Mese successivo" ${monthIdx <= 0 ? "disabled" : ""}>${icon("chevronRight", { size: 17 })}</button>
       </div>`
    : "";

  const modeSelectorHtml = `
    <div class="mode-selector-bar" role="group" aria-label="Sistema di calcolo classifica generale">
      ${GENERAL_SCORING_OPTIONS.map((opt) => {
        const isActive = opt.value === activeMode;
        const isDefault = opt.value === officialMode;
        return `
          <button
            type="button"
            class="mode-btn ${isActive ? "active" : ""}"
            data-gen-mode="${opt.value}"
            aria-pressed="${isActive}"
            title="${escapeHtml(opt.title)}"
          >${escapeHtml(opt.shortLabel)}${isDefault ? ` ${icon("star", { size: 11 })}` : ""}</button>
        `;
      }).join("")}
    </div>
  `;

  const hofHtml = hallOfFame.length > 0
    ? `
      <div class="section-heading">
        <span class="inline-icon-text">${icon("medal", { size: 14, className: "icon-gold" })} Albo d'Oro mensile</span>
      </div>
      <div class="hof-list">
        ${hallOfFame
          .map((m) => {
            const champNames = m.champions.map((c) => escapeHtml(c.name)).join(", ");
            const champScore = m.champions[0]?.scoreLabel || "";
            return `
              <button type="button" class="hof-row" data-jump-month="${m.monthKey}">
                <div style="min-width:0">
                  <div class="hof-month">
                    <span>${escapeHtml(m.label)}</span>
                    ${m.isCurrentMonth ? `<span class="status-pill primary" style="padding:1px 7px;font-size:0.68rem;">In corso</span>` : ""}
                  </div>
                  <div class="hof-champ inline-icon-text">${icon("trophy", { size: 15, className: "icon-gold" })} ${champNames}</div>
                  <div class="person-sub">${m.daysCount} ${m.daysCount === 1 ? "giornata" : "giornate"} · ${m.participantCount} partecipanti</div>
                </div>
                <div class="rank-card-metrics">
                  <span class="rank-pill-main">${escapeHtml(champScore)}</span>
                  <span class="rank-chevron" aria-hidden="true">${icon("chevronRight", { size: 16 })}</span>
                </div>
              </button>
            `;
          })
          .join("")}
      </div>
    `
    : "";

  if (standings.length === 0 && unqualified.length === 0) {
    return `
      ${filtersHtml}
      ${monthNavHtml}
      ${modeSelectorHtml}
      ${spoilerNoteHtml}
      <div class="empty-state">
        <div class="empty-state-icon">${icon("trophy", { size: 26 })}</div>
        <h3>Nessuna giornata nel periodo</h3>
        <p>${excludeToday ? "Svela la classifica di oggi oppure attendi il completamento di altre giornate." : "Appena i colleghi inseriscono i tempi, la classifica generale si aggiornerà automaticamente."}</p>
      </div>
      ${hofHtml}
    `;
  }

  const renderStandingCard = (s, isUnqualified = false) => {
    const isMe = s.id === currentUser.id;
    let posClass = "pos-badge";
    if (!isUnqualified) {
      if (s.position === 1) posClass += " p1";
      else if (s.position === 2) posClass += " p2";
      else if (s.position === 3) posClass += " p3";
    }

    const posLabel = isUnqualified ? "—" : `${s.position}°`;
    const dropTag =
      activeMode === "drop_worst" && s.droppedPlayedDays > 0
        ? ` (${s.droppedPlayedDays} ${s.droppedPlayedDays === 1 ? "scarto" : "scarti"})`
        : "";

    return `
      <div class="rank-card ${isMe ? "is-me" : ""} ${isUnqualified ? "is-unqualified" : ""}">
        <button type="button" class="rank-card-header" data-open-stats="${escapeHtml(s.id)}" aria-label="Statistiche di ${escapeHtml(s.name)}">
          <div class="rank-card-left">
            <span class="${posClass}">${posLabel}</span>
            <div style="min-width:0">
              <div class="person-name">${escapeHtml(s.name)}${isMe ? " (Tu)" : ""}</div>
              <div class="rank-card-substats">
                <span class="inline-icon-text">${icon("trophy", { size: 12, className: "icon-gold" })} ${s.wins} vitt.</span>
                <span class="inline-icon-text">${icon("medal", { size: 12 })} ${s.podiums} podi</span>
                <span class="inline-icon-text">${icon("calendar", { size: 12 })} ${s.daysPlayed}/${meta.totalDays} gg${dropTag}</span>
                <span class="inline-icon-text">${icon("barChart", { size: 12 })} media ${s.avgRank.toFixed(1)}</span>
              </div>
            </div>
          </div>
          <div class="rank-card-metrics">
            <span class="rank-pill-main">${escapeHtml(s.scoreLabel)}</span>
            <span class="rank-chevron" aria-hidden="true">${icon("chevronRight", { size: 16 })}</span>
          </div>
        </button>
      </div>
    `;
  };

  const cardsHtml = standings.map((s) => renderStandingCard(s, false)).join("");
  const unqualifiedHtml = unqualified.length > 0
    ? `
      <div class="section-heading">
        <span>Fuori classifica (meno di ${meta.minDaysRequired}/${meta.totalDays} presenze)</span>
      </div>
      <div class="rank-cards-list">
        ${unqualified.map((s) => renderStandingCard(s, true)).join("")}
      </div>
    `
    : "";

  const dailyScaleOpt = DAILY_POINTS_OPTIONS.find(
    (o) => o.value === sanitizeDailyPointsMode(settings.dailyPointsMode)
  );
  const dailyScaleName = dailyScaleOpt ? dailyScaleOpt.shortLabel : "Normalizzata 10–100";

  let formulaNoteHtml = "";
  const infoPrefix = `<span class="inline-icon-text">${icon("info", { size: 14 })}</span>`;
  if (activeMode === "drop_worst") {
    formulaNoteHtml = meta.dropsAllowed > 0
      ? `${infoPrefix} <strong>Sistema Scarti (80%)</strong>: contano i migliori <strong>${meta.countedDays} giorni su ${meta.totalDays}</strong> (fino a <strong>${meta.dropsAllowed}</strong> ${meta.dropsAllowed === 1 ? "assenza o giornata storta scartata" : "assenze o giornate storte scartate"} gratis). Punti di giornata: <strong>${escapeHtml(dailyScaleName)}</strong>. Tocca un collega per le statistiche.`
      : `${infoPrefix} <strong>Sistema Scarti (80%)</strong>: con ${meta.totalDays} ${meta.totalDays === 1 ? "giornata" : "giornate"} valgono tutti i giorni; lo scarto si attiva dalla 3ª giornata. Punti di giornata: <strong>${escapeHtml(dailyScaleName)}</strong>.`;
  } else if (activeMode === "average_threshold") {
    formulaNoteHtml = `${infoPrefix} <strong>Media Punti (soglia 60%)</strong>: media punti per giornata giocata (scala: <strong>${escapeHtml(dailyScaleName)}</strong>). Servono almeno <strong>${meta.minDaysRequired} presenze su ${meta.totalDays}</strong> per entrare in classifica.`;
  } else {
    formulaNoteHtml = `${infoPrefix} <strong>Somma Classica</strong>: somma tutti i punti giornalieri (scala: <strong>${escapeHtml(dailyScaleName)}</strong>). Tocca un collega per le statistiche.`;
  }

  return `
    ${filtersHtml}
    ${monthNavHtml}
    ${modeSelectorHtml}
    ${spoilerNoteHtml}
    <div class="reveal-toolbar">
      <span class="status-pill muted">${icon("calendar", { size: 13 })} ${includedDays.length} ${includedDays.length === 1 ? "giornata inclusa" : "giornate incluse"}</span>
      <button type="button" id="copyGeneralBtn" class="btn btn-sm btn-primary">${icon("copy", { size: 14 })} Copia</button>
    </div>
    ${standings.length > 0
      ? `<div class="rank-cards-list">${cardsHtml}</div>`
      : `<div class="empty-state" style="padding:20px 16px;">
           <h3>Nessun collega sopra la soglia (${meta.minDaysRequired} presenze)</h3>
         </div>`}
    ${unqualifiedHtml}
    <div class="note-box">${formulaNoteHtml}</div>
    ${hofHtml}
  `;
}

function openPlayerStatsModal(playerId) {
  const todayISO = getTodayISO();
  const todayHasData = Object.keys(daysByDate[todayISO]?.submissions || {}).length > 0;
  const excludeToday = !isTodayEffectivelyRevealed() && todayHasData;
  const activeMode = getActiveGeneralScoringMode();

  const { standings, unqualified, meta } = computeCumulativeStandings({
    daysByDate,
    colleagues: settings.colleagues,
    games: settings.games,
    skipPenalty: settings.skipPenalty,
    filterPeriod: generalFilter,
    monthKey: selectedMonthKey,
    scoringMode: activeMode,
    dailyPointsMode: settings.dailyPointsMode,
    excludeDateISO: excludeToday ? todayISO : null
  });

  const row = [...standings, ...unqualified].find((r) => r.id === playerId);
  const colleague = settings.colleagues.find((c) => c.id === playerId);
  const displayName = row?.name || colleague?.name || playerId;

  const stats = computePlayerProfileStats({
    playerId,
    daysByDate,
    colleagues: settings.colleagues,
    games: settings.games,
    skipPenalty: settings.skipPenalty,
    filterPeriod: generalFilter,
    monthKey: selectedMonthKey,
    excludeDateISO: excludeToday ? todayISO : null
  });

  const periodLabel =
    generalFilter === "7d"
      ? "Ultimi 7 giorni"
      : generalFilter === "month"
        ? formatMonthIT(selectedMonthKey)
        : "Tutto lo storico";

  const highlightsHtml = stats.strongestGame
    ? `<div class="stats-highlights">
         <div class="stats-highlight-box best">
           <div class="stats-kpi-label inline-icon-text">${icon("award", { size: 13, className: "icon-success" })} Gioco forte</div>
           <div style="font-weight:800;font-size:0.94rem;" class="inline-icon-text">${gameIcon(stats.strongestGame, 15)} ${escapeHtml(stats.strongestGame.label)}</div>
           <div class="stats-kpi-sub">Media ${stats.strongestGame.avgRank.toFixed(1).replace(".", ",")}° posto</div>
         </div>
         ${stats.weakestGame
           ? `<div class="stats-highlight-box worst">
                <div class="stats-kpi-label inline-icon-text">${icon("target", { size: 13, className: "icon-warning" })} Da migliorare</div>
                <div style="font-weight:800;font-size:0.94rem;" class="inline-icon-text">${gameIcon(stats.weakestGame, 15)} ${escapeHtml(stats.weakestGame.label)}</div>
                <div class="stats-kpi-sub">Media ${stats.weakestGame.avgRank.toFixed(1).replace(".", ",")}° posto</div>
              </div>`
           : `<div class="stats-highlight-box">
                <div class="stats-kpi-label inline-icon-text">${icon("target", { size: 13 })} Giochi analizzati</div>
                <div style="font-weight:800;font-size:0.94rem;">${stats.gameStats.length}</div>
                <div class="stats-kpi-sub">Gioca più giochi per il confronto</div>
              </div>`}
       </div>`
    : "";

  const gamesListHtml = stats.gameStats.length > 0
    ? `<div class="section-heading" style="margin-top:4px;"><span>Rango medio per gioco</span></div>
       <div class="stats-game-list">
         ${stats.gameStats
           .map(
             (g) => `
               <div class="stats-game-row">
                 <div>
                   <strong class="inline-icon-text">${gameIcon(g, 15)} ${escapeHtml(g.label)}</strong>
                   <div class="person-sub">${g.playedCount} ${g.playedCount === 1 ? "partita" : "partite"}${g.winsCount > 0 ? ` · <span class="inline-icon-text">${icon("trophy", { size: 11, className: "icon-gold" })} ${g.winsCount}</span>` : ""}</div>
                 </div>
                 <span class="status-pill primary">media ${g.avgRank.toFixed(1).replace(".", ",")}°</span>
               </div>
             `
           )
           .join("")}
       </div>`
    : `<p class="modal-desc">Nessun gioco completato in questo periodo.</p>`;

  openModal(
    displayName,
    `
      <div style="margin-bottom:12px;">
        <span class="status-pill muted">${icon("calendar", { size: 13 })} ${escapeHtml(periodLabel)}</span>
        ${row && row.qualified ? `<span class="status-pill primary" style="margin-left:6px;">${row.position}° · ${escapeHtml(row.scoreLabel)}</span>` : ""}
      </div>

      <div class="stats-kpi-grid">
        <div class="stats-kpi-card">
          <div class="stats-kpi-label inline-icon-text">${icon("flame", { size: 13, className: "icon-warning" })} Striscia attiva</div>
          <div class="stats-kpi-val">${stats.currentStreak} ${stats.currentStreak === 1 ? "giorno" : "giorni"}</div>
          <div class="stats-kpi-sub">Migliore: ${stats.bestStreak} gg di fila</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-label inline-icon-text">${icon("trophy", { size: 13, className: "icon-gold" })} Vittorie & Podi</div>
          <div class="stats-kpi-val inline-icon-text">${icon("trophy", { size: 15, className: "icon-gold" })} ${stats.periodWins} · ${icon("medal", { size: 15 })} ${stats.periodPodiums}</div>
          <div class="stats-kpi-sub">Nel periodo selezionato</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-label inline-icon-text">${icon("calendar", { size: 13, className: "icon-primary" })} Presenze</div>
          <div class="stats-kpi-val">${stats.periodPlayedDays} / ${meta.totalDays}</div>
          <div class="stats-kpi-sub">${meta.totalDays ? Math.round((stats.periodPlayedDays / meta.totalDays) * 100) : 0}% delle giornate</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-label inline-icon-text">${icon("barChart", { size: 13, className: "icon-primary" })} Media Rango</div>
          <div class="stats-kpi-val">${stats.periodAvgRank.toFixed(1).replace(".", ",")}</div>
          <div class="stats-kpi-sub">Più basso è meglio</div>
        </div>
      </div>

      ${highlightsHtml}
      ${gamesListHtml}
    `,
    "barChart"
  );
}

function bindGeneralLeaderboardEvents() {
  const todayISO = getTodayISO();
  const todayHasData = Object.keys(daysByDate[todayISO]?.submissions || {}).length > 0;
  const excludeToday = !isTodayEffectivelyRevealed() && todayHasData;
  const monthChoices = getMonthChoices(excludeToday ? todayISO : null);

  mainContent.querySelectorAll("[data-gen-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      generalFilter = btn.getAttribute("data-gen-filter");
      renderLeaderboardView();
    });
  });

  document.getElementById("prevMonthBtn")?.addEventListener("click", () => {
    const idx = monthChoices.indexOf(selectedMonthKey);
    if (idx >= 0 && idx < monthChoices.length - 1) {
      selectedMonthKey = monthChoices[idx + 1];
      renderLeaderboardView();
    }
  });

  document.getElementById("nextMonthBtn")?.addEventListener("click", () => {
    const idx = monthChoices.indexOf(selectedMonthKey);
    if (idx > 0) {
      selectedMonthKey = monthChoices[idx - 1];
      renderLeaderboardView();
    }
  });

  document.getElementById("monthSelectInput")?.addEventListener("change", (e) => {
    if (e.target.value) {
      selectedMonthKey = e.target.value;
      renderLeaderboardView();
    }
  });

  mainContent.querySelectorAll("[data-gen-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const chosen = sanitizeGeneralScoringMode(btn.getAttribute("data-gen-mode"));
      generalModeOverride = chosen === settings.generalScoringMode ? null : chosen;
      renderLeaderboardView();
    });
  });

  mainContent.querySelectorAll("[data-open-stats]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPlayerStatsModal(btn.getAttribute("data-open-stats"));
    });
  });

  mainContent.querySelectorAll("[data-jump-month]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedMonthKey = btn.getAttribute("data-jump-month");
      generalFilter = "month";
      renderLeaderboardView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });

  document.getElementById("revealFromGeneralBtn")?.addEventListener("click", () => {
    todayManualHide = false;
    todayRevealed = true;
    renderLeaderboardView();
    maybeCelebrateTodayReveal();
  });

  document.getElementById("copyGeneralBtn")?.addEventListener("click", () => {
    const activeMode = getActiveGeneralScoringMode();
    const { standings, meta } = computeCumulativeStandings({
      daysByDate,
      colleagues: settings.colleagues,
      games: settings.games,
      skipPenalty: settings.skipPenalty,
      filterPeriod: generalFilter,
      monthKey: selectedMonthKey,
      scoringMode: activeMode,
      dailyPointsMode: settings.dailyPointsMode,
      excludeDateISO: excludeToday ? todayISO : null
    });
    const periodTitle =
      generalFilter === "7d"
        ? "Ultimi 7 giorni"
        : generalFilter === "month"
          ? formatMonthIT(selectedMonthKey)
          : "Generale";
    const modeLabels = {
      drop_worst: `Scarti · migliori ${meta.countedDays}/${meta.totalDays}`,
      average_threshold: `Media · soglia ${meta.minDaysRequired}/${meta.totalDays}`,
      sum: "Somma classica"
    };
    const medals = { 1: "🥇", 2: "🥈", 3: "🥉" };
    const lines = [`🏆 Classifica LinkedIn Games — ${periodTitle} (${modeLabels[activeMode]})`];
    standings.forEach((s) => {
      const prefix = medals[s.position] || `${s.position}°`;
      lines.push(`${prefix} ${s.name} — ${s.scoreLabel} (🥇 ${s.wins}, media ${s.avgRank.toFixed(1)}, ${s.daysPlayed}/${meta.totalDays} gg)`);
    });
    copyToClipboard(lines.join("\n"), "Classifica generale copiata!");
  });
}

// =========================================================================
// 10. View 3: Admin Panel (Exclusive to Antonio Virdis / role === "admin")
// =========================================================================
function renderAdminView() {
  if (!isAdmin()) {
    switchView("entry");
    return;
  }

  let bodyHtml = "";
  if (adminSubView === "colleagues") bodyHtml = buildAdminColleaguesHtml();
  else if (adminSubView === "games") bodyHtml = buildAdminGamesHtml();
  else if (adminSubView === "scores") bodyHtml = buildAdminScoresHtml();
  else bodyHtml = buildAdminRulesHtml();

  mainContent.innerHTML = `
    ${renderFirestoreErrorBanner()}

    <div class="admin-header-bar">
      <h2 class="inline-icon-text">${icon("settings", { size: 20, className: "icon-primary" })} Gestione Admin</h2>
      <button type="button" id="exitAdminBtn" class="btn btn-sm">${icon("arrowLeft", { size: 15 })} Chiudi</button>
    </div>

    <div class="segmented" role="tablist" aria-label="Sezioni Admin">
      <button type="button" class="segmented-btn ${adminSubView === "colleagues" ? "active" : ""}" data-admin-sub="colleagues">Colleghi</button>
      <button type="button" class="segmented-btn ${adminSubView === "games" ? "active" : ""}" data-admin-sub="games">Giochi</button>
      <button type="button" class="segmented-btn ${adminSubView === "scores" ? "active" : ""}" data-admin-sub="scores">Punteggi</button>
      <button type="button" class="segmented-btn ${adminSubView === "rules" ? "active" : ""}" data-admin-sub="rules">Regole</button>
    </div>

    ${bodyHtml}
  `;

  document.getElementById("exitAdminBtn").addEventListener("click", () => switchView("entry"));
  mainContent.querySelectorAll("[data-admin-sub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      adminSubView = btn.getAttribute("data-admin-sub");
      renderAdminView();
    });
  });

  if (adminSubView === "colleagues") bindAdminColleaguesEvents();
  else if (adminSubView === "games") bindAdminGamesEvents();
  else if (adminSubView === "scores") bindAdminScoresEvents();
  else bindAdminRulesEvents();
}

function buildAdminColleaguesHtml() {
  const listHtml = settings.colleagues
    .map((c) => {
      const isMe = c.id === currentUser.id;
      const pinStatus = c.pinHash
        ? `<span class="inline-icon-text">${icon("lock", { size: 12 })} Cifrato</span>`
        : `<span class="inline-icon-text">${icon("alert", { size: 12 })} Da cifrare</span>`;
      return `
        <div class="admin-item-card">
          <div class="admin-item-top">
            <div class="person-ident">
              <div class="avatar ${c.paused ? "paused" : ""}">${escapeHtml(getInitials(c.name))}</div>
              <div style="min-width:0">
                <div class="person-name">
                  ${escapeHtml(c.name)}
                  ${c.role === "admin" ? `<span class="admin-badge">Admin</span>` : ""}
                </div>
                <div class="person-sub">
                  ${c.paused ? `<span class="inline-icon-text">${icon("pause", { size: 12 })} In pausa / ferie</span>` : "Attivo"}
                  ${isMe ? " · Tu" : ""}
                </div>
              </div>
            </div>
            <span class="pin-chip">${pinStatus}</span>
          </div>
          <div class="admin-item-actions">
            <button type="button" class="btn btn-sm" data-edit-colleague="${escapeHtml(c.id)}">${icon("edit", { size: 14 })} Modifica / PIN</button>
            <button type="button" class="btn btn-sm" data-pause-colleague="${escapeHtml(c.id)}">
              ${c.paused ? `${icon("play", { size: 14 })} Riattiva` : `${icon("pause", { size: 14 })} Pausa`}
            </button>
            <button type="button" class="btn btn-sm btn-danger" data-delete-colleague="${escapeHtml(c.id)}" ${isMe ? "disabled title='Non puoi eliminare il tuo account'" : ""}>
              ${icon("trash", { size: 14 })} Elimina
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="card card-compact" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <button type="button" id="addColleagueBtn" class="btn btn-sm btn-primary">${icon("plus", { size: 15 })} Aggiungi collega</button>
      <span class="status-pill success">${icon("lock", { size: 13 })} PIN protetti SHA-256</span>
    </div>
    <div class="admin-list">${listHtml}</div>
  `;
}

function bindAdminColleaguesEvents() {
  document.getElementById("addColleagueBtn").addEventListener("click", () => {
    openColleagueFormModal(null);
  });

  mainContent.querySelectorAll("[data-edit-colleague]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const c = settings.colleagues.find((x) => x.id === btn.getAttribute("data-edit-colleague"));
      if (c) openColleagueFormModal(c);
    });
  });

  mainContent.querySelectorAll("[data-pause-colleague]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-pause-colleague");
      const next = {
        ...settings,
        colleagues: settings.colleagues.map((c) =>
          c.id === id ? { ...c, paused: !c.paused } : c
        )
      };
      const ok = await saveSettingsToFirestore(next);
      if (ok) {
        const target = next.colleagues.find((c) => c.id === id);
        showToast(target.paused ? `${target.name} messo in pausa.` : `${target.name} riattivato.`);
      }
    });
  });

  mainContent.querySelectorAll("[data-delete-colleague]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-delete-colleague");
      const target = settings.colleagues.find((c) => c.id === id);
      if (!target) return;

      const adminCount = settings.colleagues.filter((c) => c.role === "admin").length;
      if (target.id === currentUser.id) {
        showToast("Non puoi eliminare il tuo account Admin attivo.");
        return;
      }
      if (target.role === "admin" && adminCount <= 1) {
        showToast("Deve rimanere almeno un Admin.");
        return;
      }

      openProtectedDeleteModal({
        title: "Elimina collega",
        itemName: target.name,
        warning: `Stai per eliminare definitivamente "${target.name}" dalla lista colleghi (lo storico dei giorni passati resterà visibile). Se è solo in ferie, usa "🏖️ Pausa".`,
        onConfirm: async () => {
          const next = {
            ...settings,
            colleagues: settings.colleagues.filter((c) => c.id !== id)
          };
          const ok = await saveSettingsToFirestore(next);
          if (ok) showToast(`Collega eliminato: ${target.name}`);
        }
      });
    });
  });
}

function openPinShareModal(name, pin) {
  const firstName = String(name || "").split(/\s+/)[0] || name;
  const appUrl = window.location.origin + window.location.pathname;
  const inviteMsg = `Ciao ${firstName}! Ecco l'app per i giochini LinkedIn dell'ufficio:\n${appUrl}\n\nIl tuo PIN provvisorio è: ${pin}\n(Dopo il primo accesso puoi cambiarlo subito toccando il tuo nome in alto!)`;

  openModal(
    "PIN salvato e cifrato",
    `
      <p class="modal-desc">
        Il PIN di <strong>${escapeHtml(name)}</strong> è stato cifrato (SHA-256) e non sarà più leggibile in chiaro. Invialo ora al collega:
      </p>
      <div class="card card-compact" style="text-align:center;margin-bottom:14px;background:var(--surface-alt);">
        <div style="font-size:0.78rem;color:var(--text-muted);font-weight:700;">PIN assegnato</div>
        <div style="font-size:1.75rem;font-weight:800;letter-spacing:0.25em;color:var(--primary);font-variant-numeric:tabular-nums;">${escapeHtml(pin)}</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button type="button" id="copyPinInviteBtn" class="btn btn-primary btn-block">${icon("copy", { size: 15 })} Copia messaggio con link e PIN</button>
        <button type="button" id="closePinShareBtn" class="btn btn-block">Chiudi</button>
      </div>
    `,
    "key"
  );

  document.getElementById("copyPinInviteBtn").addEventListener("click", () => {
    copyToClipboard(inviteMsg, "Messaggio con PIN copiato!");
  });
  document.getElementById("closePinShareBtn").addEventListener("click", closeModal);
}

function openColleagueFormModal(existing) {
  const isEdit = Boolean(existing);
  const randomPin = () => String(Math.floor(1000 + Math.random() * 9000));
  const initialPin = isEdit ? "" : randomPin();

  openModal(
    isEdit ? "Modifica collega" : "Nuovo collega",
    `
      <form id="colleagueForm">
        <div class="form-field">
          <label class="form-label" for="cfName">Nome e cognome</label>
          <input id="cfName" type="text" class="form-control" value="${escapeHtml(existing?.name || "")}" maxlength="60" placeholder="es. Mario Rossi" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="cfPin">
            ${isEdit ? "Nuovo PIN — opzionale (lascia vuoto per mantenere l'attuale)" : "PIN iniziale (4 cifre)"}
          </label>
          <div class="time-custom-row">
            <input id="cfPin" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" class="form-control" value="${escapeHtml(initialPin)}" placeholder="${isEdit ? "Invariato" : "es. 4829"}" ${isEdit ? "" : "required"} />
            <button type="button" id="cfRandomPinBtn" class="btn btn-sm" style="min-height:48px;white-space:nowrap;">${icon("shuffle", { size: 15 })} Casuale</button>
          </div>
        </div>
        <label style="display:flex;align-items:center;gap:10px;font-size:0.9rem;font-weight:600;cursor:pointer;margin-bottom:6px;">
          <input id="cfAdmin" type="checkbox" ${existing?.role === "admin" ? "checked" : ""} />
          <span>Ruolo Admin (può gestire utenti, giochi e punteggi)</span>
        </label>
        <div id="cfError" class="form-error hidden"></div>
        <div class="modal-actions">
          <button type="button" id="cfCancelBtn" class="btn">Annulla</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Salva" : "Aggiungi"}</button>
        </div>
      </form>
    `,
    isEdit ? "edit" : "plus"
  );

  const nameInput = document.getElementById("cfName");
  const pinInput = document.getElementById("cfPin");
  const adminCheck = document.getElementById("cfAdmin");
  const errEl = document.getElementById("cfError");

  pinInput.addEventListener("input", () => {
    pinInput.value = pinInput.value.replace(/\D/g, "").slice(0, 4);
  });

  document.getElementById("cfRandomPinBtn").addEventListener("click", () => {
    pinInput.value = randomPin();
    pinInput.focus();
  });

  document.getElementById("cfCancelBtn").addEventListener("click", closeModal);
  document.getElementById("colleagueForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim().replace(/\s+/g, " ");
    const pin = pinInput.value.trim();
    const role = adminCheck.checked ? "admin" : "member";

    if (!name) {
      errEl.textContent = "Inserisci un nome valido.";
      errEl.classList.remove("hidden");
      return;
    }
    if ((!isEdit || pin !== "") && !/^\d{4}$/.test(pin)) {
      errEl.textContent = "Il PIN deve avere esattamente 4 cifre numeriche.";
      errEl.classList.remove("hidden");
      return;
    }

    const dup = settings.colleagues.some(
      (c) => (!isEdit || c.id !== existing.id) && c.name.toLowerCase() === name.toLowerCase()
    );
    if (dup) {
      errEl.textContent = "Esiste già un collega con questo nome.";
      errEl.classList.remove("hidden");
      return;
    }

    if (isEdit && existing.role === "admin" && role !== "admin") {
      const otherAdmins = settings.colleagues.filter((c) => c.id !== existing.id && c.role === "admin");
      if (otherAdmins.length === 0) {
        errEl.textContent = "Deve rimanere almeno un Admin attivo.";
        errEl.classList.remove("hidden");
        return;
      }
    }

    let nextColleagues;
    let newlySetPin = null;

    if (isEdit) {
      let nextPinHash = existing.pinHash || (await getEffectivePinHash(existing));
      if (pin !== "") {
        nextPinHash = await hashPin(existing.id, pin);
        newlySetPin = pin;
      }
      nextColleagues = settings.colleagues.map((c) =>
        c.id === existing.id
          ? { id: c.id, name, pinHash: nextPinHash, role, paused: Boolean(c.paused) }
          : c
      );
      if (existing.id === currentUser.id && newlySetPin) {
        saveSession(existing.id, nextPinHash);
      }
    } else {
      const newId = "p_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5);
      const pinHash = await hashPin(newId, pin);
      newlySetPin = pin;
      nextColleagues = [
        ...settings.colleagues,
        { id: newId, name, pinHash, role, paused: false }
      ];
    }

    nextColleagues = sortColleaguesBySurname(nextColleagues);

    closeModal();
    const ok = await saveSettingsToFirestore({ ...settings, colleagues: nextColleagues });
    if (ok) {
      if (newlySetPin && (!isEdit || existing.id !== currentUser.id)) {
        openPinShareModal(name, newlySetPin);
      } else {
        showToast(isEdit ? `Aggiornato: ${name}` : `Aggiunto: ${name}`);
      }
    }
  });

  nameInput.focus();
}

function buildAdminGamesHtml() {
  const activeCount = getActiveGames().length;
  const listHtml = settings.games
    .map((g) => {
      const isOnlyActive = g.active !== false && activeCount <= 1;
      return `
        <div class="admin-item-card">
          <div class="admin-item-top">
            <div class="person-ident">
              <div class="game-emoji">${gameIcon(g, 20)}</div>
              <div>
                <div class="person-name">${escapeHtml(g.label)}</div>
                <div class="person-sub">${g.active !== false ? "Attivo nella scheda giornaliera" : `<span class="inline-icon-text">${icon("pause", { size: 12 })} Disattivato (nascosto oggi)</span>`}</div>
              </div>
            </div>
            <span class="status-pill ${g.active !== false ? "success" : "muted"}">
              ${g.active !== false ? "Attivo" : "Off"}
            </span>
          </div>
          <div class="admin-item-actions">
            <button type="button" class="btn btn-sm" data-edit-game="${escapeHtml(g.id)}">${icon("edit", { size: 14 })} Modifica</button>
            <button type="button" class="btn btn-sm" data-toggle-game="${escapeHtml(g.id)}" ${isOnlyActive ? "disabled" : ""}>
              ${g.active !== false ? `${icon("pause", { size: 14 })} Disattiva` : `${icon("play", { size: 14 })} Riattiva`}
            </button>
            <button type="button" class="btn btn-sm btn-danger" data-delete-game="${escapeHtml(g.id)}" ${isOnlyActive ? "disabled" : ""}>
              ${icon("trash", { size: 14 })} Elimina
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  return `
    <div class="card card-compact" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <button type="button" id="addGameBtn" class="btn btn-sm btn-primary">${icon("plus", { size: 15 })} Aggiungi gioco</button>
      <span class="status-pill muted">${activeCount} attivi / ${settings.games.length} tot.</span>
    </div>
    <div class="admin-list">${listHtml}</div>
    <div class="note-box">
      <span class="inline-icon-text">${icon("info", { size: 14 })}</span> Disattivare o eliminare un gioco non cancella i tempi già registrati nei giorni precedenti.
    </div>
  `;
}

function bindAdminGamesEvents() {
  document.getElementById("addGameBtn").addEventListener("click", () => {
    openGameFormModal(null);
  });

  mainContent.querySelectorAll("[data-edit-game]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const g = settings.games.find((x) => x.id === btn.getAttribute("data-edit-game"));
      if (g) openGameFormModal(g);
    });
  });

  mainContent.querySelectorAll("[data-toggle-game]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gid = btn.getAttribute("data-toggle-game");
      const target = settings.games.find((g) => g.id === gid);
      if (!target) return;
      if (target.active !== false && getActiveGames().length <= 1) {
        showToast("Deve restare almeno un gioco attivo.");
        return;
      }
      const nextGames = settings.games.map((g) =>
        g.id === gid ? { ...g, active: g.active === false ? true : false } : g
      );
      const ok = await saveSettingsToFirestore({ ...settings, games: nextGames });
      if (ok) {
        showToast(target.active !== false ? `${target.label} disattivato.` : `${target.label} riattivato.`);
      }
    });
  });

  mainContent.querySelectorAll("[data-delete-game]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const gid = btn.getAttribute("data-delete-game");
      const target = settings.games.find((g) => g.id === gid);
      if (!target) return;
      if (target.active !== false && getActiveGames().length <= 1) {
        showToast("Non puoi eliminare l'unico gioco attivo.");
        return;
      }
      openProtectedDeleteModal({
        title: "Elimina gioco",
        itemName: target.label,
        warning: `Stai per rimuovere "${target.label}" dall'elenco dei giochi. Lo storico dei giorni già giocati resta intatto. In alternativa puoi usare "⏸️ Disattiva".`,
        onConfirm: async () => {
          const nextGames = settings.games.filter((g) => g.id !== gid);
          const ok = await saveSettingsToFirestore({ ...settings, games: nextGames });
          if (ok) showToast(`Gioco eliminato: ${target.label}`);
        }
      });
    });
  });
}

function openGameFormModal(existing) {
  const isEdit = Boolean(existing);
  let selectedIconKey = isEdit ? resolveGameIconKey(existing) : "gameDefault";
  let userPickedIconManually = isEdit;

  const existingLabelsLower = new Set(settings.games.map((g) => g.label.toLowerCase()));
  const presetGames = !isEdit
    ? GAME_ICON_CATALOG.filter(
        (item) => item.key !== "gameDefault" && !existingLabelsLower.has(item.label.toLowerCase())
      )
    : [];

  const presetsHtml = presetGames.length > 0
    ? `<div class="form-field">
         <label class="form-label">Aggiunta rapida (giochi LinkedIn pronti)</label>
         <div class="time-preset-row" style="margin-bottom:0;">
           ${presetGames
             .map(
               (p) =>
                 `<button type="button" class="date-chip inline-icon-text" data-preset-game="${escapeHtml(p.label)}" data-preset-key="${escapeHtml(p.key)}">${icon(p.key, { size: 13 })} ${escapeHtml(p.label)}</button>`
             )
             .join("")}
         </div>
       </div>`
    : "";

  const pickerTilesHtml = GAME_ICON_CATALOG.map((item) => {
    const active = item.key === selectedIconKey;
    return `
      <button
        type="button"
        class="icon-picker-tile ${active ? "active" : ""}"
        data-pick-icon-key="${escapeHtml(item.key)}"
        aria-pressed="${active}"
        title="${escapeHtml(item.label)}"
      >
        ${icon(item.key, { size: 20 })}
        <span class="icon-picker-label">${escapeHtml(item.label)}</span>
      </button>
    `;
  }).join("");

  openModal(
    isEdit ? "Modifica gioco" : "Nuovo gioco",
    `
      <form id="gameForm">
        ${presetsHtml}
        <div class="form-field">
          <label class="form-label" for="gfLabel">Nome del gioco</label>
          <input id="gfLabel" type="text" class="form-control" value="${escapeHtml(existing?.label || "")}" maxlength="32" placeholder="es. Wend, Sumbreak, Pinpoint..." required />
        </div>
        <div class="form-field">
          <label class="form-label">Icona SVG</label>
          <div class="icon-picker-grid" id="gfIconPicker">${pickerTilesHtml}</div>
        </div>
        <div id="gfError" class="form-error hidden"></div>
        <div class="modal-actions">
          <button type="button" id="gfCancelBtn" class="btn">Annulla</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Salva" : "Aggiungi"}</button>
        </div>
      </form>
    `,
    isEdit ? "edit" : "plus"
  );

  const labelInput = document.getElementById("gfLabel");
  const pickerEl = document.getElementById("gfIconPicker");
  const errEl = document.getElementById("gfError");

  function highlightIconKey(key) {
    selectedIconKey = key;
    pickerEl.querySelectorAll("[data-pick-icon-key]").forEach((tile) => {
      const isAct = tile.getAttribute("data-pick-icon-key") === key;
      tile.classList.toggle("active", isAct);
      tile.setAttribute("aria-pressed", String(isAct));
    });
  }

  pickerEl.querySelectorAll("[data-pick-icon-key]").forEach((tile) => {
    tile.addEventListener("click", () => {
      userPickedIconManually = true;
      highlightIconKey(tile.getAttribute("data-pick-icon-key"));
    });
  });

  appModalBody.querySelectorAll("[data-preset-game]").forEach((btn) => {
    btn.addEventListener("click", () => {
      labelInput.value = btn.getAttribute("data-preset-game");
      userPickedIconManually = false;
      highlightIconKey(btn.getAttribute("data-preset-key"));
      errEl.classList.add("hidden");
    });
  });

  labelInput.addEventListener("input", () => {
    errEl.classList.add("hidden");
    if (!userPickedIconManually) {
      highlightIconKey(inferGameIconKeyByName(labelInput.value));
    }
  });

  document.getElementById("gfCancelBtn").addEventListener("click", closeModal);
  document.getElementById("gameForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const label = labelInput.value.trim().replace(/\s+/g, " ");

    if (!label) {
      errEl.textContent = "Inserisci il nome del gioco.";
      errEl.classList.remove("hidden");
      return;
    }

    const dup = settings.games.some(
      (g) => (!isEdit || g.id !== existing.id) && g.label.toLowerCase() === label.toLowerCase()
    );
    if (dup) {
      errEl.textContent = "Esiste già un gioco con questo nome.";
      errEl.classList.remove("hidden");
      return;
    }

    const catalogEntry = GAME_ICON_CATALOG.find((item) => item.key === selectedIconKey);
    const emojiFallback = catalogEntry ? catalogEntry.emoji : (existing?.icon || "🎮");

    let nextGames;
    if (isEdit) {
      nextGames = settings.games.map((g) =>
        g.id === existing.id
          ? { ...g, label, iconKey: selectedIconKey, icon: emojiFallback }
          : g
      );
    } else {
      const slug = label.replace(/[^a-zA-Z0-9]/g, "") || "Game";
      const id = settings.games.some((g) => g.id === slug)
        ? `${slug}_${Date.now().toString(36).slice(-4)}`
        : slug;
      nextGames = [
        ...settings.games,
        { id, label, iconKey: selectedIconKey, icon: emojiFallback, active: true }
      ];
    }

    closeModal();
    const ok = await saveSettingsToFirestore({ ...settings, games: nextGames });
    if (ok) showToast(isEdit ? `Gioco aggiornato: ${label}` : `Nuovo gioco aggiunto: ${label}`);
  });

  labelInput.focus();
}

function buildAdminScoresHtml() {
  const todayISO = getTodayISO();
  if (!adminScorePlayerId || !settings.colleagues.some((c) => c.id === adminScorePlayerId)) {
    adminScorePlayerId = settings.colleagues[0]?.id || null;
  }
  const targetColleague = settings.colleagues.find((c) => c.id === adminScorePlayerId);
  const activeGames = getActiveGames();
  const sub = targetColleague
    ? daysByDate[adminScoreDate]?.submissions?.[targetColleague.id] || null
    : null;

  const draftKey = `${adminScoreDate}::${adminScorePlayerId}`;
  if (adminScoreDraft.key !== draftKey) {
    adminScoreDraft = {
      key: draftKey,
      dirty: false,
      fields: buildDraftFieldsFromSubmission(activeGames, sub)
    };
  }

  const dayHasAny = Object.keys(daysByDate[adminScoreDate]?.submissions || {}).length > 0;

  return `
    <div class="card">
      <div class="form-field">
        <label class="form-label" for="adminScoreDateInput">Data giornata</label>
        <input id="adminScoreDateInput" type="date" class="form-control" value="${adminScoreDate}" max="${todayISO}" />
      </div>
      <div class="form-field" style="margin-bottom:0;">
        <label class="form-label" for="adminScorePlayerSelect">Collega</label>
        <select id="adminScorePlayerSelect" class="form-control">
          ${settings.colleagues
            .map((c) => {
              const hasSub = Boolean(daysByDate[adminScoreDate]?.submissions?.[c.id]);
              return `<option value="${escapeHtml(c.id)}" ${c.id === adminScorePlayerId ? "selected" : ""}>${escapeHtml(c.name)} ${hasSub ? "✅" : "⏳"}</option>`;
            })
            .join("")}
        </select>
      </div>
    </div>

    ${targetColleague
      ? `
        <div id="adminScoreCardsWrap">
          ${buildGameCardsHtml(activeGames, adminScoreDraft.fields, "adm")}
        </div>
        <div class="entry-save-bar">
          <button type="button" id="adminSaveScoreBtn" class="btn btn-primary btn-lg btn-block">
            ${icon("save", { size: 17 })} Salva tempi di ${escapeHtml(targetColleague.name)}
          </button>
          ${sub
            ? `<button type="button" id="adminRemoveScoreBtn" class="btn btn-sm btn-danger btn-block">${icon("trash", { size: 14 })} Rimuovi consegna di ${escapeHtml(targetColleague.name)}</button>`
            : ""}
        </div>
      `
      : ""}

    ${dayHasAny
      ? `<div class="card" style="margin-top:18px;border-color:rgba(220,38,38,0.3);">
           <div style="font-weight:800;margin-bottom:4px;color:var(--danger);">Zona pericolosa</div>
           <p style="font-size:0.84rem;color:var(--text-muted);margin-bottom:10px;">
             Elimina tutti i tempi di tutti i colleghi per la data <strong>${adminScoreDate}</strong>.
           </p>
           <button type="button" id="adminDeleteDayBtn" class="btn btn-sm btn-danger btn-block">
             ${icon("trash", { size: 14 })} Elimina intera giornata (${adminScoreDate})
           </button>
         </div>`
      : ""}
  `;
}

function bindAdminScoresEvents() {
  const todayISO = getTodayISO();
  const activeGames = getActiveGames();
  const targetColleague = settings.colleagues.find((c) => c.id === adminScorePlayerId);

  document.getElementById("adminScoreDateInput")?.addEventListener("change", (e) => {
    if (e.target.value) {
      adminScoreDate = e.target.value > todayISO ? todayISO : e.target.value;
      adminScoreDraft.key = "";
      renderAdminView();
    }
  });

  document.getElementById("adminScorePlayerSelect")?.addEventListener("change", (e) => {
    adminScorePlayerId = e.target.value;
    adminScoreDraft.key = "";
    renderAdminView();
  });

  const wrap = document.getElementById("adminScoreCardsWrap");
  if (wrap) {
    bindSmartNextNavigation(wrap);
    wrap.querySelectorAll(".time-num-input").forEach((input) => {
      input.addEventListener("input", () => {
        const cleaned = input.value.replace(/\D/g, "");
        if (input.value !== cleaned) input.value = cleaned;
        const gid = input.getAttribute("data-game-id");
        const part = input.getAttribute("data-part");
        if (!adminScoreDraft.fields[gid]) adminScoreDraft.fields[gid] = { min: "", sec: "", skipped: false };
        adminScoreDraft.fields[gid][part] = cleaned;
        adminScoreDraft.dirty = true;
        updateSingleGameCardPreview("adm", gid, adminScoreDraft.fields[gid]);
      });
    });

    wrap.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn || !wrap.contains(btn)) return;
      const action = btn.getAttribute("data-action");
      const gid = btn.getAttribute("data-game-id");
      if (!gid) return;
      if (!adminScoreDraft.fields[gid]) adminScoreDraft.fields[gid] = { min: "", sec: "", skipped: false };
      if (action === "toggle-skip") adminScoreDraft.fields[gid].skipped = !adminScoreDraft.fields[gid].skipped;
      else if (action === "unskip") adminScoreDraft.fields[gid].skipped = false;
      else if (action === "clear") {
        adminScoreDraft.fields[gid].min = "";
        adminScoreDraft.fields[gid].sec = "";
        adminScoreDraft.fields[gid].skipped = false;
      } else {
        return;
      }
      adminScoreDraft.dirty = true;
      renderAdminView();
    });
  }

  document.getElementById("adminSaveScoreBtn")?.addEventListener("click", async () => {
    if (!targetColleague) return;
    const check = collectAndValidateDraft(activeGames, adminScoreDraft.fields);
    if (!check.ok) {
      showToast(check.error);
      return;
    }
    if (check.validCount === 0 && check.skippedCount === 0) {
      showToast("Inserisci almeno un tempo o segna un gioco come saltato.");
      return;
    }
    try {
      await saveSubmissionToFirestore(adminScoreDate, targetColleague, check.times, check.skipped);
      adminScoreDraft.dirty = false;
      adminScoreDraft.key = "";
      showToast(`Tempi salvati per ${targetColleague.name} (${adminScoreDate})`);
      renderAdminView();
    } catch {
      showToast("Errore salvataggio su Firestore.");
    }
  });

  document.getElementById("adminRemoveScoreBtn")?.addEventListener("click", () => {
    if (!targetColleague) return;
    openConfirmModal({
      title: "Rimuovi consegna collega",
      desc: `Vuoi rimuovere i tempi di ${targetColleague.name} per il ${adminScoreDate}?`,
      confirmLabel: "Sì, rimuovi",
      danger: true,
      onConfirm: async () => {
        try {
          await removeSubmissionFromFirestore(adminScoreDate, targetColleague.id);
          adminScoreDraft.key = "";
          showToast(`Consegna di ${targetColleague.name} rimossa.`);
          renderAdminView();
        } catch {
          showToast("Errore nella rimozione.");
        }
      }
    });
  });

  document.getElementById("adminDeleteDayBtn")?.addEventListener("click", () => {
    openProtectedDeleteModal({
      title: "Elimina intera giornata",
      itemName: adminScoreDate,
      warning: `Stai per cancellare definitivamente i tempi di TUTTI i colleghi per il ${adminScoreDate}. Questa azione non è reversibile.`,
      onConfirm: async () => {
        try {
          setSyncStatus("syncing", "Eliminazione...");
          await deleteDoc(doc(db, DAYS_COLLECTION, adminScoreDate));
          setSyncStatus("live", "Live");
          adminScoreDraft.key = "";
          showToast(`Giornata ${adminScoreDate} eliminata.`);
          renderAdminView();
        } catch {
          setSyncStatus("error", "Errore");
          showToast("Errore durante l'eliminazione.");
        }
      }
    });
  });
}

function openRuleInfoModal(topic) {
  if (topic === "general_scoring") {
    openModal(
      "Calcolo Classifica Generale",
      `
        <p class="modal-desc">
          Determina come vengono aggregati i punteggi giornalieri dei colleghi nel periodo selezionato (Ultimi 7 giorni, Mese o Tutto). L'opzione scelta qui diventa quella predefinita (★) per tutti.
        </p>
        <div class="info-modal-list">
          <div class="info-modal-item">
            <strong>Sistema Scarti — Migliori 80% (consigliato)</strong>
            <span>Somma solo i migliori ~80% giorni del periodo (es. migliori 4 su 5 in una settimana, migliori 16 su 20 in un mese). Le assenze o le giornate storte vengono scartate gratis; chi gioca sempre può scartare i propri peggiori risultati. Sotto le 3 giornate valgono tutti i giorni.</span>
          </div>
          <div class="info-modal-item">
            <strong>Media Punti (soglia 60%)</strong>
            <span>Calcola la media punti per giornata giocata (Punti totali ÷ Giornate giocate). Per entrare in classifica serve aver partecipato ad almeno il 60% delle giornate del periodo (es. almeno 3 su 5); chi è sotto compare in fondo come "Fuori classifica".</span>
          </div>
          <div class="info-modal-item">
            <strong>Somma Classica</strong>
            <span>Somma tutti i punti raccolti nel periodo senza scarti né soglie: ogni singola giornata giocata aggiunge punti al totale.</span>
          </div>
        </div>
      `,
      "helpCircle"
    );
    return;
  }

  if (topic === "daily_points") {
    openModal(
      "Punti assegnati ogni giornata",
      `
        <p class="modal-desc">
          Definisce quanti Punti Lega si ottengono in base alla posizione finale nella classifica giornaliera (calcolata con il Totale Rango). Cambiando scala, tutte le classifiche si ricalcolano all'istante senza perdere i tempi salvati.
        </p>
        <div class="info-modal-list">
          <div class="info-modal-item">
            <strong>Normalizzata 10–100 (consigliata)</strong>
            <span>Il 1° prende sempre 100 pt e l'ultimo sempre 10 pt, con gli intermedi distribuiti in modo proporzionale — indipendentemente da quanti colleghi giocano quel giorno. Esempio su 4: 100, 70, 40, 10. Su 10: 100, 90, 80… 10.</span>
          </div>
          <div class="info-modal-item">
            <strong>10–100 + Bonus Podio</strong>
            <span>Equa tra giorni pieni e giorni vuoti come la 10–100, ma assegna un margine extra al podio (1° sempre 100 pt, ultimo sempre 10 pt). Esempio su 10: 100, 86, 74, 63… 10.</span>
          </div>
          <div class="info-modal-item">
            <strong>Stile Formula 1</strong>
            <span>Scala fissa indipendente dal numero di partecipanti: 25, 18, 15, 12, 10, 8, 6, 4, 2, 1 pt (minimo 1 pt dal 10° in poi). Premia molto le vittorie.</span>
          </div>
          <div class="info-modal-item">
            <strong>Classica (N − Posizione + 1)</strong>
            <span>Formula originale del prototipo: vincere in un giorno con 10 colleghi vale 10 pt, vincere con 4 colleghi vale 4 pt.</span>
          </div>
        </div>
      `,
      "helpCircle"
    );
    return;
  }

  if (topic === "auto_reveal") {
    openModal(
      "Svelamento automatico giornaliero",
      `
        <p class="modal-desc">
          Permette di impostare un orario (es. 13:30 dopo pranzo) oltre il quale la classifica della giornata si svela automaticamente su tutti i telefoni senza dover premere il pulsante.
        </p>
        <div class="info-modal-list">
          <div class="info-modal-item">
            <strong>Manuale (Off)</strong>
            <span>La classifica resta nascosta finché ciascuno non preme "Svela classifica" oppure finché l'Admin non clicca "Svela per tutto l'ufficio".</span>
          </div>
          <div class="info-modal-item">
            <strong>Orario automatico (es. 13:30)</strong>
            <span>Prima dell'orario scelto resta attiva la vista consegne; raggiunta l'ora impostata la classifica si apre in automatico (l'Admin può comunque svelarla prima in qualsiasi momento).</span>
          </div>
        </div>
      `,
      "helpCircle"
    );
    return;
  }

  if (topic === "skip_penalty") {
    openModal(
      "Penalità giochi saltati",
      `
        <p class="modal-desc">
          Nella classifica giornaliera vince il <strong>Totale Rango</strong> più basso (somma dei piazzamenti nei 5 giochi). Se un collega gioca oggi ma salta un singolo gioco, riceve un rango di penalità pari a <strong>Attivi oggi + penalità</strong> (sempre peggiore di chi ha completato quel gioco).
        </p>
        <div class="info-modal-list">
          <div class="info-modal-item">
            <strong>Leggera (+1)</strong>
            <span>Su 8 colleghi attivi oggi, un gioco saltato vale 9° posto.</span>
          </div>
          <div class="info-modal-item">
            <strong>Bilanciata (+2 · consigliata)</strong>
            <span>Su 8 colleghi attivi oggi, un gioco saltato vale 10° posto.</span>
          </div>
          <div class="info-modal-item">
            <strong>Severa (+3) / Molto severa (+5)</strong>
            <span>Su 8 attivi oggi, un gioco saltato vale 11° (+3) o 13° posto (+5).</span>
          </div>
        </div>
      `,
      "helpCircle"
    );
  }
}

function buildAdminRulesHtml() {
  const activeGeneralMode = sanitizeGeneralScoringMode(settings.generalScoringMode);
  const scoringCardsHtml = GENERAL_SCORING_OPTIONS.map((opt) => {
    const selected = activeGeneralMode === opt.value;
    return `
      <button type="button" class="penalty-card ${selected ? "active" : ""}" data-set-general-mode="${opt.value}" aria-pressed="${selected}">
        <div style="font-weight:700;font-size:0.92rem;">${escapeHtml(opt.title)}</div>
        <span style="color:var(--primary);">${selected ? icon("check", { size: 18 }) : ""}</span>
      </button>
    `;
  }).join("");

  const activeDailyPointsMode = sanitizeDailyPointsMode(settings.dailyPointsMode);
  const dailyPointsCardsHtml = DAILY_POINTS_OPTIONS.map((opt) => {
    const selected = activeDailyPointsMode === opt.value;
    return `
      <button type="button" class="penalty-card ${selected ? "active" : ""}" data-set-daily-points="${opt.value}" aria-pressed="${selected}">
        <div style="font-weight:700;font-size:0.92rem;">${escapeHtml(opt.title)}</div>
        <span style="color:var(--primary);">${selected ? icon("check", { size: 18 }) : ""}</span>
      </button>
    `;
  }).join("");

  const penaltyCardsHtml = SKIP_PENALTY_OPTIONS.map((opt) => {
    const selected = sanitizeSkipPenalty(settings.skipPenalty) === opt.value;
    return `
      <button type="button" class="penalty-card ${selected ? "active" : ""}" data-set-penalty="${opt.value}" aria-pressed="${selected}">
        <div style="font-weight:700;font-size:0.92rem;">${escapeHtml(opt.title)}</div>
        <span style="color:var(--primary);">${selected ? icon("check", { size: 18 }) : ""}</span>
      </button>
    `;
  }).join("");

  const activeAutoReveal = sanitizeAutoRevealTime(settings.autoRevealTime);
  const autoPresets = [
    { value: "", label: "Manuale (Off)" },
    { value: "13:00", label: "13:00" },
    { value: "13:30", label: "13:30" },
    { value: "14:00", label: "14:00" }
  ];

  const helpBtn = (topic, label) =>
    `<button type="button" class="info-help-btn" data-rule-info="${topic}" aria-label="Informazioni su ${escapeHtml(label)}" title="Come funziona">${icon("helpCircle", { size: 17 })}</button>`;

  return `
    <div class="card">
      <div class="setting-card-head">
        <h3>Calcolo Classifica Generale</h3>
        ${helpBtn("general_scoring", "Calcolo Classifica Generale")}
      </div>
      <div class="penalty-grid">${scoringCardsHtml}</div>
    </div>

    <div class="card">
      <div class="setting-card-head">
        <h3>Punti assegnati ogni giornata</h3>
        ${helpBtn("daily_points", "Punti assegnati ogni giornata")}
      </div>
      <div class="penalty-grid">${dailyPointsCardsHtml}</div>
    </div>

    <div class="card">
      <div class="setting-card-head">
        <h3>Svelamento automatico giornaliero</h3>
        ${helpBtn("auto_reveal", "Svelamento automatico giornaliero")}
      </div>
      <div class="time-preset-row">
        ${autoPresets
          .map(
            (p) =>
              `<button type="button" class="date-chip ${activeAutoReveal === p.value ? "active" : ""}" data-auto-reveal-preset="${p.value}">${escapeHtml(p.label)}</button>`
          )
          .join("")}
      </div>
      <div class="time-custom-row">
        <input type="time" id="customAutoRevealInput" class="form-control" style="min-height:42px;" value="${escapeHtml(activeAutoReveal)}" aria-label="Orario svelamento personalizzato" />
        <button type="button" id="saveCustomAutoRevealBtn" class="btn btn-sm btn-primary" style="min-height:42px;">Salva orario</button>
      </div>
    </div>

    <div class="card">
      <div class="setting-card-head">
        <h3>Penalità giochi saltati</h3>
        ${helpBtn("skip_penalty", "Penalità giochi saltati")}
      </div>
      <div class="penalty-grid">${penaltyCardsHtml}</div>
    </div>

    <div class="card">
      <div class="setting-card-head">
        <h3>Strumenti Admin</h3>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button type="button" id="copyInviteBtn" class="btn btn-block">${icon("link", { size: 16 })} Copia link di invito</button>
        <button type="button" id="exportBackupBtn" class="btn btn-primary btn-block">${icon("download", { size: 16 })} Esporta Backup JSON</button>
      </div>
    </div>
  `;
}

function bindAdminRulesEvents() {
  mainContent.querySelectorAll("[data-rule-info]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openRuleInfoModal(btn.getAttribute("data-rule-info"));
    });
  });

  mainContent.querySelectorAll("[data-set-general-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = sanitizeGeneralScoringMode(btn.getAttribute("data-set-general-mode"));
      generalModeOverride = null;
      const ok = await saveSettingsToFirestore({ ...settings, generalScoringMode: mode });
      if (ok) {
        const opt = GENERAL_SCORING_OPTIONS.find((o) => o.value === mode);
        showToast(`Classifica Generale impostata su: ${opt ? opt.shortLabel : mode}`);
      }
    });
  });

  mainContent.querySelectorAll("[data-set-daily-points]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = sanitizeDailyPointsMode(btn.getAttribute("data-set-daily-points"));
      const ok = await saveSettingsToFirestore({ ...settings, dailyPointsMode: mode });
      if (ok) {
        const opt = DAILY_POINTS_OPTIONS.find((o) => o.value === mode);
        showToast(`Punti di giornata impostati su: ${opt ? opt.shortLabel : mode}`);
      }
    });
  });

  mainContent.querySelectorAll("[data-auto-reveal-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const val = sanitizeAutoRevealTime(btn.getAttribute("data-auto-reveal-preset"));
      const ok = await saveSettingsToFirestore({ ...settings, autoRevealTime: val });
      if (ok) {
        showToast(val ? `Svelamento automatico alle ${val}.` : "Svelamento automatico disattivato.");
      }
    });
  });

  document.getElementById("saveCustomAutoRevealBtn")?.addEventListener("click", async () => {
    const raw = document.getElementById("customAutoRevealInput")?.value || "";
    const val = sanitizeAutoRevealTime(raw);
    const ok = await saveSettingsToFirestore({ ...settings, autoRevealTime: val });
    if (ok) {
      showToast(val ? `Svelamento automatico alle ${val}.` : "Svelamento automatico disattivato.");
    }
  });

  mainContent.querySelectorAll("[data-set-penalty]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const val = sanitizeSkipPenalty(btn.getAttribute("data-set-penalty"));
      const ok = await saveSettingsToFirestore({ ...settings, skipPenalty: val });
      if (ok) showToast(`Penalità giochi saltati impostata a +${val}.`);
    });
  });

  document.getElementById("copyInviteBtn")?.addEventListener("click", () => {
    const appUrl = window.location.origin + window.location.pathname;
    const msg = `🏆 LinkedIn Games — Classifica Ufficio\nAccedi qui: ${appUrl}\nSeleziona il tuo nome, inserisci il tuo PIN e aggiungi l'app alla schermata Home!`;
    copyToClipboard(msg, "Link di invito copiato!");
  });

  document.getElementById("exportBackupBtn").addEventListener("click", () => {
    const payload = {
      app: "LinkedIn Games Classifica Ufficio (Firestore)",
      exportedAt: new Date().toISOString(),
      settings,
      days: daysByDate
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `linkedin-games-firestore-backup-${getTodayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Backup JSON scaricato!");
  });
}

// =========================================================================
// 11. Confirmation & Protected-Delete Modals
// =========================================================================
function openConfirmModal({ title, desc, confirmLabel = "Conferma", danger = false, onConfirm }) {
  openModal(
    title,
    `
      <p class="modal-desc">${escapeHtml(desc)}</p>
      <div class="modal-actions">
        <button type="button" id="cmCancelBtn" class="btn">Annulla</button>
        <button type="button" id="cmAcceptBtn" class="btn ${danger ? "btn-danger-solid" : "btn-primary"}">${escapeHtml(confirmLabel)}</button>
      </div>
    `
  );
  document.getElementById("cmCancelBtn").addEventListener("click", closeModal);
  document.getElementById("cmAcceptBtn").addEventListener("click", async () => {
    closeModal();
    if (typeof onConfirm === "function") await onConfirm();
  });
}

function openProtectedDeleteModal({ title, itemName, warning, onConfirm }) {
  openModal(
    title,
    `
      <p class="modal-desc">${escapeHtml(warning)}</p>
      <div class="form-field">
        <label class="form-label" for="pdInput">
          Per confermare, scrivi esattamente: <strong>${escapeHtml(itemName)}</strong>
        </label>
        <input id="pdInput" type="text" class="form-control" placeholder="${escapeHtml(itemName)}" autocomplete="off" />
      </div>
      <div class="modal-actions">
        <button type="button" id="pdCancelBtn" class="btn">Annulla</button>
        <button type="button" id="pdConfirmBtn" class="btn btn-danger-solid" disabled>Elimina</button>
      </div>
    `,
    "alert"
  );

  const input = document.getElementById("pdInput");
  const confirmBtn = document.getElementById("pdConfirmBtn");

  input.addEventListener("input", () => {
    confirmBtn.disabled = input.value.trim() !== itemName;
  });

  document.getElementById("pdCancelBtn").addEventListener("click", closeModal);
  confirmBtn.addEventListener("click", async () => {
    if (input.value.trim() !== itemName) return;
    closeModal();
    if (typeof onConfirm === "function") await onConfirm();
  });

  input.focus();
}

// =========================================================================
// 12. Bootstrap, Day Rollover & PWA Service Worker
// =========================================================================
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    checkDayRolloverAndAutoReveal();
  }
});
window.addEventListener("focus", checkDayRolloverAndAutoReveal);
setInterval(checkDayRolloverAndAutoReveal, 60000);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

const PIN_RESET_NOTICE_STORAGE_KEY = "linkedin_office_notice_pin_reset_20261213";
const PIN_RESET_NOTICE_UNTIL = "2026-12-21"; // Mostrato per ~1 settimana

function maybeShowPinResetNotice() {
  if (getTodayISO() > PIN_RESET_NOTICE_UNTIL) return;
  try {
    if (localStorage.getItem(PIN_RESET_NOTICE_STORAGE_KEY) === "1") return;
  } catch {}

  openModal(
    "Avviso sui PIN di accesso",
    `
      <div class="notice-callout">
        <p>
          A causa di un piccolo problema tecnico di venerdì 11 dicembre, i PIN salvati sono stati reimpostati.
          <strong>Tutti i tempi e le classifiche sono rimasti al sicuro!</strong>
        </p>
      </div>
      <div class="notice-steps">
        <div class="notice-step">
          <span class="notice-step-num">1</span>
          <div>Accedi selezionando il tuo nome e usando il PIN provvisorio <code class="notice-pin-code">0000</code>.</div>
        </div>
        <div class="notice-step">
          <span class="notice-step-num">2</span>
          <div>Una volta dentro, tocca il tuo nome / <strong>PIN</strong> in alto a sinistra per rimettere il tuo PIN personale.</div>
        </div>
      </div>
      <label class="notice-checkbox-row" for="pinResetNoticeDontShow">
        <input type="checkbox" id="pinResetNoticeDontShow" />
        <span>Non mostrare più questo avviso</span>
      </label>
      <div style="margin-top:14px;">
        <button type="button" id="pinResetNoticeOkBtn" class="btn btn-primary btn-block">Ho capito</button>
      </div>
    `,
    "info"
  );

  const checkbox = document.getElementById("pinResetNoticeDontShow");
  const okBtn = document.getElementById("pinResetNoticeOkBtn");

  const persistIfChecked = () => {
    if (!checkbox?.checked) return;
    try {
      localStorage.setItem(PIN_RESET_NOTICE_STORAGE_KEY, "1");
    } catch {}
  };

  checkbox?.addEventListener("change", () => {
    try {
      if (checkbox.checked) localStorage.setItem(PIN_RESET_NOTICE_STORAGE_KEY, "1");
      else localStorage.removeItem(PIN_RESET_NOTICE_STORAGE_KEY);
    } catch {}
  });

  okBtn?.addEventListener("click", () => {
    persistIfChecked();
    closeModal();
  });
}

applyTheme(currentTheme);
renderLoginColleagueOptions();
showLoginScreen();
startFirestoreListeners();
maybeShowPinResetNotice();
