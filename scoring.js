import {
  DEFAULT_SKIP_PENALTY,
  DEFAULT_GENERAL_SCORING,
  DEFAULT_DAILY_POINTS_MODE,
  DEFAULT_AUTO_REVEAL_TIME
} from "./config.js";

const F1_POINTS_TABLE = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

export function sanitizeSkipPenalty(val) {
  const n = Number(val);
  return [1, 2, 3, 5].includes(n) ? n : DEFAULT_SKIP_PENALTY;
}

export function sanitizeGeneralScoringMode(val) {
  return ["drop_worst", "average_threshold", "sum"].includes(val)
    ? val
    : DEFAULT_GENERAL_SCORING;
}

export function sanitizeDailyPointsMode(val) {
  return ["normalized_100", "normalized_podium", "f1", "borda"].includes(val)
    ? val
    : DEFAULT_DAILY_POINTS_MODE;
}

export function computeDailyPoints(position, totalParticipants, dailyPointsMode = DEFAULT_DAILY_POINTS_MODE) {
  const mode = sanitizeDailyPointsMode(dailyPointsMode);
  const n = Math.max(1, Number(totalParticipants) || 1);
  const pos = Math.max(1, Number(position) || 1);

  if (mode === "borda") {
    return Math.max(1, n - pos + 1);
  }
  if (mode === "f1") {
    return pos <= F1_POINTS_TABLE.length ? F1_POINTS_TABLE[pos - 1] : 1;
  }
  if (mode === "normalized_podium") {
    if (n === 1) return 100;
    const base = 10 + 80 * ((n - pos) / (n - 1));
    let bonus = 0;
    if (pos === 1) bonus = 10;
    else if (pos === 2 && pos < n) bonus = 5;
    else if (pos === 3 && pos < n) bonus = 2;
    return Math.max(10, Math.min(100, Math.round(base + bonus)));
  }
  // Default: "normalized_100"
  if (n === 1) return 100;
  return Math.max(10, Math.round(10 + 90 * ((n - pos) / (n - 1))));
}

export function sanitizeAutoRevealTime(val) {
  const str = String(val ?? "").trim();
  if (!str) return DEFAULT_AUTO_REVEAL_TIME;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(str) ? str : "";
}

export function isTimeAtOrAfter(hhmm, now = new Date()) {
  const clean = sanitizeAutoRevealTime(hhmm);
  if (!clean) return false;
  const [h, m] = clean.split(":").map(Number);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return nowMinutes >= h * 60 + m;
}

export function getCurrentMonthKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function formatMonthIT(monthKey) {
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return String(monthKey || "");
  const [y, m] = monthKey.split("-").map(Number);
  const dt = new Date(y, m - 1, 1);
  const label = dt.toLocaleDateString("it-IT", { month: "long", year: "numeric" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function normalizeSeconds(val) {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Number(num.toFixed(2));
}

export function secondsToMinSec(totalSeconds) {
  const sec = normalizeSeconds(totalSeconds);
  if (sec === null) return { min: "", sec: "" };
  const whole = Math.round(sec);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return {
    min: mins > 0 ? String(mins) : "",
    sec: mins > 0 ? String(rem).padStart(2, "0") : String(rem)
  };
}

export function minSecToSeconds(minRaw, secRaw) {
  const mStr = String(minRaw ?? "").trim();
  const sStr = String(secRaw ?? "").trim();
  if (mStr === "" && sStr === "") return { valid: true, seconds: null };
  if ((mStr !== "" && !/^\d+$/.test(mStr)) || (sStr !== "" && !/^\d+$/.test(sStr))) {
    return { valid: false, seconds: null, error: "Inserisci solo numeri interi." };
  }
  const mins = mStr === "" ? 0 : Number(mStr);
  const secs = sStr === "" ? 0 : Number(sStr);
  if (mins > 0 && secs >= 60) {
    return { valid: false, seconds: null, error: "I secondi devono essere tra 0 e 59." };
  }
  const total = mins * 60 + secs;
  if (total > 7200) {
    return { valid: false, seconds: null, error: "Tempo massimo consentito: 120 minuti." };
  }
  return { valid: true, seconds: total };
}

export function formatShortTime(sec) {
  const val = normalizeSeconds(sec);
  if (val === null) return "Saltato";
  const rounded = Number.isInteger(val) ? val : Number(val.toFixed(1));
  if (rounded < 60) return `${rounded}s`;
  const mins = Math.floor(rounded / 60);
  const rem = rounded - mins * 60;
  const remStr = Number.isInteger(rem)
    ? String(rem).padStart(2, "0")
    : rem.toFixed(1).padStart(4, "0");
  return `${mins}:${remStr}`;
}

export function formatLongTime(sec) {
  const val = normalizeSeconds(sec);
  if (val === null) return "—";
  const rounded = Number.isInteger(val) ? val : Number(val.toFixed(1));
  if (rounded < 60) return `${rounded}s`;
  const mins = Math.floor(rounded / 60);
  const rem = rounded - mins * 60;
  const remStr = Number.isInteger(rem)
    ? String(rem).padStart(2, "0")
    : rem.toFixed(1).padStart(4, "0");
  return `${mins}m ${remStr}s (${rounded}s)`;
}

export function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftDateISO(isoDate, deltaDays) {
  const parts = String(isoDate).split("-").map(Number);
  if (parts.length !== 3) return getTodayISO();
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + deltaDays);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDateIT(isoDate, { long = false } = {}) {
  if (!isoDate) return "";
  const parts = String(isoDate).split("-").map(Number);
  if (parts.length !== 3) return isoDate;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const formatted = dt.toLocaleDateString("it-IT", {
    weekday: long ? "long" : "short",
    day: "numeric",
    month: long ? "long" : "short",
    year: "numeric"
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function getInitials(name) {
  return String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Determine which games apply to a given day.
 * Active games from config are always included; for historical days, any game ID
 * that actually has a recorded time in submissions is also preserved.
 */
export function resolveDayGames(configuredGames, submissionsMap = {}) {
  const byId = new Map();
  const result = [];

  (configuredGames || []).forEach((g) => {
    byId.set(g.id, g);
    if (g.active !== false) {
      result.push(g);
    }
  });

  const usedIds = new Set();
  Object.values(submissionsMap || {}).forEach((sub) => {
    if (!sub || !sub.times) return;
    Object.entries(sub.times).forEach(([gameId, val]) => {
      if (normalizeSeconds(val) !== null) usedIds.add(gameId);
    });
  });

  usedIds.forEach((gid) => {
    if (!result.some((g) => g.id === gid)) {
      const existing = byId.get(gid);
      if (existing) {
        result.push(existing);
      } else {
        result.push({ id: gid, label: gid, icon: "🎮", active: false });
      }
    }
  });

  return result;
}

/**
 * Computes the exact daily leaderboard following Prototipo/app.js rules:
 * - Standard Competition Ranking per game (1, 2, 2, 4...)
 * - Skipped game penalty = activeCount + skipPenaltyExtra (0 if nobody played that game)
 * - Lower Total Rank wins; tie-breaks: more games played, lower total time, alphabetical
 * - League points (Borda) = max(1, N - position + 1)
 */
export function computeDayLeaderboard({
  colleagues = [],
  games = [],
  submissions = {},
  skipPenalty = DEFAULT_SKIP_PENALTY,
  dailyPointsMode = DEFAULT_DAILY_POINTS_MODE
}) {
  const skipPenaltyExtra = sanitizeSkipPenalty(skipPenalty);
  const pointsMode = sanitizeDailyPointsMode(dailyPointsMode);
  const dayGames = resolveDayGames(games, submissions);
  const colleagueById = new Map(colleagues.map((c) => [c.id, c]));

  // Build participant list from submissions (preserves names even if colleague was later deleted)
  const submittedIds = Object.keys(submissions || {});
  const participants = [];
  const seenIds = new Set();

  colleagues.forEach((c) => {
    const sub = submissions[c.id];
    if (sub && sub.submitted !== false) {
      seenIds.add(c.id);
      participants.push({
        id: c.id,
        name: c.name,
        paused: Boolean(c.paused),
        times: sub.times || {},
        skipped: sub.skipped || {},
        updatedAt: sub.updatedAt || null
      });
    }
  });

  submittedIds.forEach((pid) => {
    if (seenIds.has(pid)) return;
    const sub = submissions[pid];
    if (!sub || sub.submitted === false) return;
    const known = colleagueById.get(pid);
    participants.push({
      id: pid,
      name: known ? known.name : (sub.name || pid),
      paused: false,
      times: sub.times || {},
      skipped: sub.skipped || {},
      updatedAt: sub.updatedAt || null
    });
  });

  // 1. Per-game rankings across everyone who entered a valid time for that game
  const gameResults = {};
  dayGames.forEach((g) => {
    const entries = [];
    participants.forEach((p) => {
      const isSkipped = Boolean(p.skipped && p.skipped[g.id]);
      const val = isSkipped ? null : normalizeSeconds(p.times[g.id]);
      if (val !== null) {
        entries.push({ id: p.id, name: p.name, time: val });
      }
    });

    const ranksById = {};
    let maxRank = 0;
    entries.forEach((entry) => {
      let fasterCount = 0;
      for (let i = 0; i < entries.length; i++) {
        if (entries[i].time < entry.time) fasterCount++;
      }
      const rank = 1 + fasterCount;
      ranksById[entry.id] = rank;
      if (rank > maxRank) maxRank = rank;
    });

    const bestTime = entries.length ? Math.min(...entries.map((e) => e.time)) : null;
    const winners = bestTime !== null
      ? entries.filter((e) => e.time === bestTime).map((e) => e.name)
      : [];

    gameResults[g.id] = {
      ranksById,
      participantCount: entries.length,
      worstRank: maxRank,
      bestTime,
      winners,
      avgTime: entries.length
        ? entries.reduce((sum, e) => sum + e.time, 0) / entries.length
        : null
    };
  });

  // 2. Active players (completed >= 1 game)
  const activePlayers = [];
  const zeroGameSubmittedNames = [];

  participants.forEach((p) => {
    let playedCount = 0;
    let totalTime = 0;
    dayGames.forEach((g) => {
      const isSkipped = Boolean(p.skipped && p.skipped[g.id]);
      const val = isSkipped ? null : normalizeSeconds(p.times[g.id]);
      if (val !== null) {
        playedCount++;
        totalTime += val;
      }
    });

    if (playedCount === 0) {
      zeroGameSubmittedNames.push(p.name);
      return;
    }

    activePlayers.push({ player: p, playedCount, totalTime });
  });

  const activeCount = activePlayers.length;
  const activeRows = [];

  activePlayers.forEach(({ player: p, playedCount, totalTime }) => {
    let totalRank = 0;
    const perGame = {};

    dayGames.forEach((g) => {
      const isSkipped = Boolean(p.skipped && p.skipped[g.id]);
      const val = isSkipped ? null : normalizeSeconds(p.times[g.id]);
      const gr = gameResults[g.id];

      if (val !== null) {
        const rank = gr.ranksById[p.id];
        totalRank += rank;
        perGame[g.id] = { time: val, rank, skipped: false };
      } else {
        const penaltyRank = gr.participantCount === 0 ? 0 : activeCount + skipPenaltyExtra;
        totalRank += penaltyRank;
        perGame[g.id] = { time: null, rank: penaltyRank, skipped: true };
      }
    });

    activeRows.push({
      id: p.id,
      name: p.name,
      playedCount,
      totalGames: dayGames.length,
      totalRank,
      totalTime: Number(totalTime.toFixed(2)),
      perGame
    });
  });

  activeRows.sort((a, b) => {
    if (a.totalRank !== b.totalRank) return a.totalRank - b.totalRank;
    if (b.playedCount !== a.playedCount) return b.playedCount - a.playedCount;
    if (a.totalTime !== b.totalTime) return a.totalTime - b.totalTime;
    return a.name.localeCompare(b.name, "it");
  });

  activeRows.forEach((row, idx) => {
    if (idx === 0) {
      row.position = 1;
    } else {
      const prev = activeRows[idx - 1];
      if (
        row.totalRank === prev.totalRank &&
        row.playedCount === prev.playedCount &&
        row.totalTime === prev.totalTime
      ) {
        row.position = prev.position;
      } else {
        row.position = idx + 1;
      }
    }
    row.points = computeDailyPoints(row.position, activeRows.length, pointsMode);
  });

  // Delivery statuses (useful for No Spoiler mode & inactive notes)
  const activeIdSet = new Set(activeRows.map((r) => r.id));
  const pausedNames = colleagues.filter((c) => c.paused && !activeIdSet.has(c.id)).map((c) => c.name);
  const waitingNames = colleagues
    .filter((c) => !c.paused && !activeIdSet.has(c.id) && !zeroGameSubmittedNames.includes(c.name))
    .map((c) => c.name);

  return {
    dayGames,
    activeRows,
    zeroGameSubmittedNames,
    waitingNames,
    pausedNames,
    gameResults,
    skipPenaltyExtra,
    penaltyRankValue: activeCount + skipPenaltyExtra
  };
}

function matchesPeriodFilter(dateISO, filterPeriod, monthKey, today) {
  const parts = String(dateISO).split("-").map(Number);
  if (parts.length !== 3) return true;
  if (filterPeriod === "7d") {
    const dayDate = new Date(parts[0], parts[1] - 1, parts[2]);
    const diffDays = (today - dayDate) / (1000 * 60 * 60 * 24);
    return diffDays <= 7 && diffDays >= -1;
  }
  if (filterPeriod === "month") {
    const targetMonth = monthKey && /^\d{4}-\d{2}$/.test(monthKey)
      ? monthKey
      : getCurrentMonthKey(today);
    return dateISO.slice(0, 7) === targetMonth;
  }
  return true;
}

export function getAvailableMonths(daysByDate = {}, excludeDateISO = null) {
  const months = new Set();
  Object.keys(daysByDate).forEach((dateISO) => {
    if (excludeDateISO && dateISO === excludeDateISO) return;
    const subs = daysByDate[dateISO]?.submissions;
    if (!subs || Object.keys(subs).length === 0) return;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) {
      months.add(dateISO.slice(0, 7));
    }
  });
  return Array.from(months).sort((a, b) => b.localeCompare(a));
}

/**
 * Computes cumulative standings across stored day documents.
 * Supports 3 scoring modes:
 * - "drop_worst" (default): sums best ~80% days of the period (drops absences or bad days)
 * - "average_threshold": average points per played day, requiring >= 60% attendance
 * - "sum": classic sum of all daily league points
 */
export function computeCumulativeStandings({
  daysByDate = {},
  colleagues = [],
  games = [],
  skipPenalty = DEFAULT_SKIP_PENALTY,
  filterPeriod = "all",
  monthKey = null,
  scoringMode = DEFAULT_GENERAL_SCORING,
  dailyPointsMode = DEFAULT_DAILY_POINTS_MODE,
  excludeDateISO = null
}) {
  const mode = sanitizeGeneralScoringMode(scoringMode);
  const pointsMode = sanitizeDailyPointsMode(dailyPointsMode);
  const today = new Date();
  const allDates = Object.keys(daysByDate).sort((a, b) => b.localeCompare(a));

  const includedDays = [];
  const statsByKey = {};

  allDates.forEach((dateISO) => {
    if (excludeDateISO && dateISO === excludeDateISO) return;
    const dayDoc = daysByDate[dateISO];
    if (!dayDoc || !dayDoc.submissions) return;
    if (!matchesPeriodFilter(dateISO, filterPeriod, monthKey, today)) return;

    const lb = computeDayLeaderboard({
      colleagues,
      games,
      submissions: dayDoc.submissions,
      skipPenalty,
      dailyPointsMode: pointsMode
    });

    if (lb.activeRows.length === 0) return;

    includedDays.push({
      date: dateISO,
      participantCount: lb.activeRows.length,
      winners: lb.activeRows.filter((r) => r.position === 1).map((r) => r.name)
    });

    lb.activeRows.forEach((res) => {
      const key = res.id || res.name.toLowerCase();
      if (!statsByKey[key]) {
        statsByKey[key] = {
          id: res.id,
          name: res.name,
          dailyPoints: [],
          totalPoints: 0,
          wins: 0,
          podiums: 0,
          daysPlayed: 0,
          rankSum: 0,
          bestPos: Infinity
        };
      }
      const entry = statsByKey[key];
      entry.name = res.name;
      entry.dailyPoints.push(res.points);
      entry.totalPoints += res.points;
      if (res.position === 1) entry.wins += 1;
      if (res.position <= 3) entry.podiums += 1;
      entry.daysPlayed += 1;
      entry.rankSum += res.totalRank;
      if (res.position < entry.bestPos) entry.bestPos = res.position;
    });
  });

  const totalDays = includedDays.length;
  const dropsAllowed = totalDays <= 2 ? 0 : Math.max(1, Math.round(totalDays * 0.2));
  const countedDays = Math.max(1, totalDays - dropsAllowed);
  const minDaysRequired = totalDays <= 1 ? 1 : Math.ceil(totalDays * 0.6);

  const enriched = Object.values(statsByKey).map((s) => {
    const avgRank = s.daysPlayed ? s.rankSum / s.daysPlayed : 0;
    const avgPoints = s.daysPlayed ? s.totalPoints / s.daysPlayed : 0;
    const sortedDesc = [...s.dailyPoints].sort((a, b) => b - a);
    const countedPoints = sortedDesc.slice(0, countedDays).reduce((acc, v) => acc + v, 0);
    const droppedPlayedDays = Math.max(0, s.dailyPoints.length - countedDays);

    let score = countedPoints;
    let scoreLabel = `${countedPoints} pt`;
    let qualified = true;

    if (mode === "average_threshold") {
      score = avgPoints;
      scoreLabel = `${avgPoints.toFixed(2).replace(".", ",")} pt/g`;
      qualified = s.daysPlayed >= minDaysRequired;
    } else if (mode === "sum") {
      score = s.totalPoints;
      scoreLabel = `${s.totalPoints} pt`;
      qualified = true;
    }

    return {
      ...s,
      points: mode === "sum" ? s.totalPoints : countedPoints,
      countedPoints,
      droppedPlayedDays,
      avgPoints,
      avgRank,
      score,
      scoreLabel,
      qualified
    };
  });

  const sortRows = (a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (Math.abs(a.avgRank - b.avgRank) > 1e-9) return a.avgRank - b.avgRank;
    return a.name.localeCompare(b.name, "it");
  };

  const standings = enriched.filter((r) => r.qualified).sort(sortRows);
  const unqualified = enriched.filter((r) => !r.qualified).sort(sortRows);

  standings.forEach((row, idx) => {
    if (idx === 0) {
      row.position = 1;
    } else {
      const prev = standings[idx - 1];
      if (
        Math.abs(row.score - prev.score) < 1e-9 &&
        row.wins === prev.wins &&
        Math.abs(row.avgRank - prev.avgRank) < 1e-9
      ) {
        row.position = prev.position;
      } else {
        row.position = idx + 1;
      }
    }
  });

  return {
    includedDays,
    standings,
    unqualified,
    meta: {
      mode,
      dailyPointsMode: pointsMode,
      totalDays,
      countedDays,
      dropsAllowed,
      minDaysRequired
    }
  };
}

/**
 * Computes Monthly Hall of Fame (Albo d'Oro mensile) across all recorded months.
 */
export function computeMonthlyHallOfFame({
  daysByDate = {},
  colleagues = [],
  games = [],
  skipPenalty = DEFAULT_SKIP_PENALTY,
  scoringMode = DEFAULT_GENERAL_SCORING,
  dailyPointsMode = DEFAULT_DAILY_POINTS_MODE,
  excludeDateISO = null
}) {
  const currentMonth = getCurrentMonthKey();
  const months = getAvailableMonths(daysByDate, excludeDateISO);

  return months
    .map((mKey) => {
      const res = computeCumulativeStandings({
        daysByDate,
        colleagues,
        games,
        skipPenalty,
        filterPeriod: "month",
        monthKey: mKey,
        scoringMode,
        dailyPointsMode,
        excludeDateISO
      });
      if (res.includedDays.length === 0 || res.standings.length === 0) return null;
      const champions = res.standings
        .filter((r) => r.position === 1)
        .map((r) => ({ id: r.id, name: r.name, scoreLabel: r.scoreLabel, wins: r.wins }));

      return {
        monthKey: mKey,
        label: formatMonthIT(mKey),
        isCurrentMonth: mKey === currentMonth,
        daysCount: res.includedDays.length,
        participantCount: res.standings.length + res.unqualified.length,
        champions
      };
    })
    .filter(Boolean);
}

/**
 * Computes personal statistics for a colleague (attendance streak + per-game average rank).
 * Deliberately uses average rank rather than raw times so Mon–Fri difficulty differences stay fair.
 */
export function computePlayerProfileStats({
  playerId,
  daysByDate = {},
  colleagues = [],
  games = [],
  skipPenalty = DEFAULT_SKIP_PENALTY,
  filterPeriod = "all",
  monthKey = null,
  excludeDateISO = null
}) {
  const today = new Date();
  const allDatesAsc = Object.keys(daysByDate)
    .filter((d) => !excludeDateISO || d !== excludeDateISO)
    .sort((a, b) => a.localeCompare(b));

  // 1. Attendance streaks across ALL recorded office days (weekends/holidays don't break streaks)
  let currentStreak = 0;
  let bestStreak = 0;
  let runningStreak = 0;
  let totalOfficeDays = 0;

  // 2. Per-game average rank across the selected filter period
  const gameMetaById = new Map((games || []).map((g) => [g.id, g]));
  const perGameAcc = {};
  let periodPlayedDays = 0;
  let periodWins = 0;
  let periodPodiums = 0;
  let periodRankSum = 0;

  allDatesAsc.forEach((dateISO) => {
    const dayDoc = daysByDate[dateISO];
    if (!dayDoc || !dayDoc.submissions) return;

    const lb = computeDayLeaderboard({
      colleagues,
      games,
      submissions: dayDoc.submissions,
      skipPenalty
    });
    if (lb.activeRows.length === 0) return;

    totalOfficeDays++;
    const row = lb.activeRows.find((r) => r.id === playerId);
    if (row) {
      runningStreak++;
      if (runningStreak > bestStreak) bestStreak = runningStreak;
    } else {
      runningStreak = 0;
    }

    if (row && matchesPeriodFilter(dateISO, filterPeriod, monthKey, today)) {
      periodPlayedDays++;
      if (row.position === 1) periodWins++;
      if (row.position <= 3) periodPodiums++;
      periodRankSum += row.totalRank;

      lb.dayGames.forEach((g) => {
        const cell = row.perGame[g.id];
        if (!cell || cell.skipped || !cell.rank) return;
        if (!perGameAcc[g.id]) {
          const meta = gameMetaById.get(g.id) || g;
          perGameAcc[g.id] = {
            id: g.id,
            label: meta.label || g.id,
            icon: meta.icon || "🎮",
            playedCount: 0,
            rankSum: 0,
            winsCount: 0
          };
        }
        perGameAcc[g.id].playedCount++;
        perGameAcc[g.id].rankSum += cell.rank;
        if (cell.rank === 1) perGameAcc[g.id].winsCount++;
      });
    }
  });

  currentStreak = runningStreak;

  const gameStats = Object.values(perGameAcc)
    .map((g) => ({
      ...g,
      avgRank: g.playedCount ? g.rankSum / g.playedCount : 0
    }))
    .sort((a, b) => a.avgRank - b.avgRank || b.winsCount - a.winsCount);

  const strongestGame = gameStats.length > 0 ? gameStats[0] : null;
  const weakestGame = gameStats.length > 1 ? gameStats[gameStats.length - 1] : null;

  return {
    currentStreak,
    bestStreak,
    totalOfficeDays,
    periodPlayedDays,
    periodWins,
    periodPodiums,
    periodAvgRank: periodPlayedDays ? periodRankSum / periodPlayedDays : 0,
    gameStats,
    strongestGame,
    weakestGame
  };
}
