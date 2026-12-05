export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyA3N9uxhhEZl7xa4tTLXfEf-M3GFkv1x78",
  authDomain: "linkedinufficio.firebaseapp.com",
  projectId: "linkedinufficio",
  storageBucket: "linkedinufficio.firebasestorage.app",
  messagingSenderId: "384556504631",
  appId: "1:384556504631:web:7f6d234a87932207f311b2",
  measurementId: "G-LPTC57K1V6"
};

export const SETTINGS_COLLECTION = "settings";
export const SETTINGS_DOC_ID = "config";
export const DAYS_COLLECTION = "days";

export const SESSION_STORAGE_KEY = "linkedin_games_session_v1";
export const THEME_STORAGE_KEY = "linkedin_office_theme_v1";

export const DEFAULT_SKIP_PENALTY = 2;

export const DEFAULT_GENERAL_SCORING = "drop_worst";

export const DEFAULT_DAILY_POINTS_MODE = "normalized_100";

export const DEFAULT_AUTO_REVEAL_TIME = ""; // "" = solo manuale, oppure "HH:MM" (es. "13:30")

export const DAILY_POINTS_OPTIONS = [
  {
    value: "normalized_100",
    shortLabel: "Normalizzata 10–100",
    title: "Normalizzata 10–100",
    sub: "Consigliata: 1° sempre 100 pt, ultimo sempre 10 pt (indipendente da quanti giocano)."
  },
  {
    value: "normalized_podium",
    shortLabel: "10–100 + Bonus Podio",
    title: "10–100 + Bonus Podio",
    sub: "Equa come la 10–100, ma stacca di più chi sale sul podio (1° = 100, extra al 1°/2°/3°)."
  },
  {
    value: "f1",
    shortLabel: "Formula 1 (25–18–15…)",
    title: "Stile Formula 1",
    sub: "Scala fissa: 25, 18, 15, 12, 10, 8, 6, 4, 2, 1 pt (premia molto le vittorie)."
  },
  {
    value: "borda",
    shortLabel: "Classica (N − Pos + 1)",
    title: "Classica (N − Posizione + 1)",
    sub: "Formula originale: vincere con tanti colleghi assegna più punti."
  }
];

export const GENERAL_SCORING_OPTIONS = [
  {
    value: "drop_worst",
    shortLabel: "Scarti (80%)",
    title: "Sistema Scarti — Migliori 80%",
    sub: "Consigliato: somma solo i migliori ~80% giorni del periodo (scarta assenze o giornate storte)."
  },
  {
    value: "average_threshold",
    shortLabel: "Media (60%)",
    title: "Media Punti (soglia 60%)",
    sub: "Media punti per giornata giocata. Richiede almeno il 60% di presenze per entrare in classifica."
  },
  {
    value: "sum",
    shortLabel: "Somma",
    title: "Somma Classica",
    sub: "Somma tutti i punti giornalieri del periodo (ogni giorno giocato si accumula)."
  }
];

export const SKIP_PENALTY_OPTIONS = [
  { value: 1, title: "Leggera (+1)", sub: "Attivi + 1 (es. 9° su 8 attivi)" },
  { value: 2, title: "Bilanciata (+2)", sub: "Consigliata: Attivi + 2 (es. 10° su 8 attivi)" },
  { value: 3, title: "Severa (+3)", sub: "Attivi + 3 (es. 11° su 8 attivi)" },
  { value: 5, title: "Molto severa (+5)", sub: "Attivi + 5 (es. 13° su 8 attivi)" }
];

export const DEFAULT_GAMES = [
  { id: "Patches", label: "Patches", icon: "🧩", active: true },
  { id: "Zip", label: "Zip", icon: "⚡", active: true },
  { id: "Sudoku", label: "Sudoku", icon: "🔢", active: true },
  { id: "Tango", label: "Tango", icon: "☀️", active: true },
  { id: "Queens", label: "Queens", icon: "👑", active: true }
];

// Fallback generico usato solo se Firestore settings/config è completamente vuoto.
// I nomi e i PIN reali dei colleghi risiedono esclusivamente su Firestore (gestibili da ⚙️ Admin).
export const DEFAULT_COLLEAGUES = [
  { id: "admin_0", name: "Admin", pin: "0000", role: "admin", paused: false }
];

export function getSurnameSortKey(fullName) {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || "";
  return parts.slice(1).join(" ");
}

export function sortColleaguesBySurname(list) {
  return [...list].sort((a, b) => {
    const cmp = getSurnameSortKey(a.name).localeCompare(getSurnameSortKey(b.name), "it", {
      sensitivity: "base"
    });
    if (cmp !== 0) return cmp;
    return String(a.name || "").localeCompare(String(b.name || ""), "it", {
      sensitivity: "base"
    });
  });
}

export function createDefaultSettings() {
  return {
    version: 2,
    skipPenalty: DEFAULT_SKIP_PENALTY,
    generalScoringMode: DEFAULT_GENERAL_SCORING,
    dailyPointsMode: DEFAULT_DAILY_POINTS_MODE,
    autoRevealTime: DEFAULT_AUTO_REVEAL_TIME,
    games: DEFAULT_GAMES.map((g) => ({ ...g })),
    colleagues: sortColleaguesBySurname(DEFAULT_COLLEAGUES.map((c) => ({ ...c })))
  };
}
