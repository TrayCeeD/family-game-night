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
    this.room = roomCode.toUpperCase();
    const app = initializeApp(config);
    this.db = getDatabase(app);
    this.usedKey = `fgn_used_questions_${this.room}`;
  }

  getUsedIds() {
    return new Set(JSON.parse(localStorage.getItem(this.usedKey) || "[]"));
  }

  markUsed(ids) {
    const used = this.getUsedIds();
    ids.forEach((id) => used.add(id));
    localStorage.setItem(this.usedKey, JSON.stringify([...used]));
  }

  // Builds a round deck of 20-25 unique questions (e.g. mode = "trivia" | "outsmarted")
  buildRoundDeck(allQuestions, roundSize = 25, category = "ALL") {
    const used = this.getUsedIds();
    const pool = allQuestions.filter(
      (q) => !used.has(q.id) && (category === "ALL" || q.category === category)
    );
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, Math.min(roundSize, shuffled.length));
  }

  async publishQuestion(question, durationSec = 30) {
    this.markUsed([question.id]);
    const startedAt = Date.now();
    await set(ref(this.db, `rooms/${this.room}/state`), {
      questionId: question.id,
      prompt: question.prompt,
      correctAnswer: question.answer,
      mode: question.mode || "trivia",
      category: question.category || "General",
      startedAt,
      endsAt: startedAt + durationSec * 1000,
      accepting: true
    });
  }

  async lockAndScore(questionId, correctAnswer, basePoints = 250, maxSpeedBonus = 150, durationSec = 30) {
    await update(ref(this.db, `rooms/${this.room}/state`), { accepting: false });

    const [stateSnap, playersSnap, answersSnap] = await Promise.all([
      get(ref(this.db, `rooms/${this.room}/state`)),
      get(ref(this.db, `rooms/${this.room}/players`)),
      get(ref(this.db, `rooms/${this.room}/answers/${questionId}`))
    ]);

    const state = stateSnap.val() || {};
    const players = playersSnap.val() || {};
    const answers = answersSnap.val() || {};
    const teamTotals = {};

    for (const [pid, player] of Object.entries(players)) {
      const sub = answers[pid];
      let earned = 0;
      if (sub && sub.answer === correctAnswer) {
        const elapsedSec = Math.max(0, (sub.submittedAt - (state.startedAt || 0)) / 1000);
        const ratio = Math.max(0, 1 - elapsedSec / durationSec);
        earned = Math.round(basePoints + maxSpeedBonus * ratio);
      }
      const nextScore = (player.score || 0) + earned;
      await update(ref(this.db, `rooms/${this.room}/players/${pid}`), { score: nextScore, lastEarned: earned });

      const team = player.team || "Team A";
      teamTotals[team] = (teamTotals[team] || 0) + nextScore;
    }

    await set(ref(this.db, `rooms/${this.room}/teamScores`), teamTotals);
    return { players, teamTotals };
  }

  watchLeaderboard(callback) {
    return onValue(ref(this.db, `rooms/${this.room}`), (snap) => {
      const data = snap.val() || {};
      callback({
        players: Object.values(data.players || {}).sort((a, b) => (b.score || 0) - (a.score || 0)),
        teamScores: data.teamScores || {},
        answerCount: Object.keys((data.answers && data.answers[data.state?.questionId]) || {}).length
      });
    });
  }
}
