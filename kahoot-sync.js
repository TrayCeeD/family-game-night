import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase, ref, set, get, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

export const firebaseConfig = {
  apiKey: "AIzaSyCcJaCh50ThjFjcW1-bnDXDDn1s4Xhud9Y",
  authDomain: "family-game-night-live.firebaseapp.com",
  databaseURL: "https://family-game-night-live-default-rtdb.firebaseio.com",
  projectId: "family-game-night-live",
  storageBucket: "family-game-night-live.firebasestorage.app",
  messagingSenderId: "724729038231",
  appId: "1:724729038231:web:ebfdc33b180e3244e7f0d2",
  measurementId: "G-8WPKQ0SYDP"
};

export class KahootHostSync {
  constructor(config = firebaseConfig, roomCode = "SIMS26") {
    this.room = String(roomCode || "SIMS26").toUpperCase();
    const app = initializeApp(config);
    this.db = getDatabase(app);
    this.usedKey = `fgn_used_questions_${this.room}`;
  }

  getUsedIds() {
    return new Set(JSON.parse(localStorage.getItem(this.usedKey) || "[]"));
  }

  markUsed(ids) {
    const used = this.getUsedIds();
    (ids || []).forEach((id) => used.add(id));
    localStorage.setItem(this.usedKey, JSON.stringify([...used]));
  }

  buildRoundDeck(allQuestions, roundSize = 25, category = "ALL") {
    const used = this.getUsedIds();
    const pool = (allQuestions || []).filter(
      (q) => !used.has(q.id) && (category === "ALL" || q.category === category)
    );
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, Math.min(roundSize, shuffled.length));
  }

  async publishQuestion(questionPayload = {}) {
    await set(ref(this.db, `rooms/${this.room}/question`), {
      ...questionPayload,
      updatedAt: Date.now()
    });
  }

  async publishTurnState(turnState = {}) {
    await set(ref(this.db, `rooms/${this.room}/turnState`), {
      playMode: turnState.playMode || "teams",
      game: turnState.game || "feud",
      activeEntrantId: turnState.activeEntrantId || "team:0",
      activeEntrantLabel: turnState.activeEntrantLabel || "Team A — Player 1",
      roundPot: Number(turnState.roundPot) || 0,
      strikes: Number(turnState.strikes) || 0,
      updatedAt: Date.now()
    });
  }

  async pushFeedEvent(text, time = "") {
    if (!text) return;
    const feedRef = ref(this.db, `rooms/${this.room}/feed`);
    const snap = await get(feedRef);
    const current = Array.isArray(snap.val()) ? snap.val() : [];
    const stamp = time || new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const next = [{ time: stamp, text: String(text) }, ...current].slice(0, 12);
    await set(feedRef, next);
  }

  watchLeaderboard(callback) {
    const playersRef = ref(this.db, `rooms/${this.room}/players`);
    return onValue(playersRef, (snap) => {
      const raw = snap.val() || {};
      const list = Object.entries(raw)
        .map(([id, p], idx) => ({
          id,
          name: p?.name || p?.nickname || `Player ${idx + 1}`,
          score: Number(p?.score) || 0,
          correct: Number(p?.correct) || 0,
          teamIdx: Number(p?.teamIdx) || 0
        }))
        .sort((a, b) => b.score - a.score || b.correct - a.correct);
      callback(list);
    });
  }

  watchRoomSync(callback) {
    const roomRef = ref(this.db, `rooms/${this.room}`);
    return onValue(roomRef, (snap) => {
      const data = snap.val() || {};
      const rawPlayers = data.players ? Object.entries(data.players) : [];
      const leaderboard = rawPlayers
        .map(([id, p], idx) => ({
          id,
          name: p?.name || p?.nickname || `Player ${idx + 1}`,
          score: Number(p?.score) || 0,
          correct: Number(p?.correct) || 0,
          teamIdx: Number(p?.teamIdx) || 0
        }))
        .sort((a, b) => b.score - a.score || b.correct - a.correct);

      callback({
        question: data.question || null,
        turnState: data.turnState || null,
        feed: Array.isArray(data.feed) ? data.feed : [],
        leaderboard,
        submissions: data.submissions || {}
      });
    });
  }

  async registerPlayer({ playerId, name, teamIdx = 0 }) {
    if (!playerId) return;
    await update(ref(this.db, `rooms/${this.room}/players/${playerId}`), {
      name: String(name || "Guest").trim().slice(0, 24),
      teamIdx: Number(teamIdx) || 0,
      joinedAt: Date.now()
    });
  }

  async submitPlayerAction(action = {}) {
    const snap = await get(ref(this.db, `rooms/${this.room}/turnState`));
    const turnState = snap.val() || {};
    const isTrivia = turnState.game === "trivia";
    const myEntrantId = turnState.playMode === "solo"
      ? action.playerId
      : `team:${Number(action.teamIdx) || 0}`;

    if (!isTrivia && turnState.activeEntrantId && turnState.activeEntrantId !== myEntrantId) {
      return { ok: false, reason: "Not your turn" };
    }

    const safeId = String(action.playerId || "guest").replace(/[^a-zA-Z0-9_-]/g, "");
    const subRef = ref(this.db, `rooms/${this.room}/submissions/${Date.now()}_${safeId}`);
    await set(subRef, {
      playerId: action.playerId || "guest",
      name: String(action.name || "Guest").slice(0, 24),
      type: action.type || "answer",
      text: String(action.text || "").slice(0, 120),
      createdAt: Date.now()
    });
    return { ok: true };
  }
}
