require('dotenv').config();
const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = Number(process.env.PORT || 3000);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const STATES = [
  { id: 'vorarlberg', name: 'Vorarlberg', capital: 'Bregenz', code: 'AT-8', fact: 'Bodensee und alpine Landschaften' },
  { id: 'tirol', name: 'Tirol', capital: 'Innsbruck', code: 'AT-7', fact: 'Hochalpen und Wintersport' },
  { id: 'salzburg', name: 'Salzburg', capital: 'Salzburg', code: 'AT-5', fact: 'Mozart und barocke Altstadt' },
  { id: 'oberoesterreich', name: 'Oberösterreich', capital: 'Linz', code: 'AT-4', fact: 'Donau, Industrie und Innovation' },
  { id: 'niederoesterreich', name: 'Niederösterreich', capital: 'St. Pölten', code: 'AT-3', fact: 'Flächenmäßig größtes Bundesland Österreichs' },
  { id: 'wien', name: 'Wien', capital: 'Wien', code: 'AT-9', fact: 'Bundeshauptstadt Österreichs' },
  { id: 'steiermark', name: 'Steiermark', capital: 'Graz', code: 'AT-6', fact: 'Das grüne Herz Österreichs' },
  { id: 'kaernten', name: 'Kärnten', capital: 'Klagenfurt', code: 'AT-2', fact: 'Warme Seen und südliche Alpen' },
  { id: 'burgenland', name: 'Burgenland', capital: 'Eisenstadt', code: 'AT-1', fact: 'Bekannt für Weinbau im Osten' }
];

const COLORS = ['#ff5f6d', '#00d4ff', '#b2ff59', '#ffb300'];
const GAME_MODES = {
  classic: { roundTimeMs: 20000, label: 'Klassisches Duell' },
  blitz: { roundTimeMs: 12000, label: 'Blitz-Chaos' },
  insane: { roundTimeMs: 16000, label: 'Gebietsrausch' }
};

const DEFAULT_POWERUPS = { fifty: 1, freeze: 1, double: 1, hint: 2 };
const FREEZE_MS = 2500;
const BETWEEN_ROUNDS_MS = 3500;

const games = new Map();

app.use(express.static(path.join(__dirname, 'public')));

function randomId(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < len; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function makeGameId() {
  let id = randomId();
  while (games.has(id)) id = randomId();
  return id;
}

function getPublicGame(game) {
  const players = game.players.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    powerups: game.powerups[p.id] || { ...DEFAULT_POWERUPS },
    streak: game.streak[p.id] || 0
  }));

  return {
    id: game.id,
    phase: game.phase,
    hostId: game.hostId,
    mode: game.mode,
    modeLabel: GAME_MODES[game.mode]?.label || GAME_MODES.classic.label,
    roundTimeMs: game.roundTimeMs,
    players,
    ownership: game.ownership,
    usedStates: game.usedStates,
    score: game.score,
    totalStates: STATES.length
  };
}

function emitLobby(game) {
  io.to(game.id).emit('lobbyUpdate', getPublicGame(game));
}

function clearRoundTimer(game) {
  if (game.roundTimer) {
    clearTimeout(game.roundTimer);
    game.roundTimer = null;
  }
}

async function generateQuestionWithAI(state) {
  if (!OPENAI_API_KEY) return null;

  const prompt = `Erzeuge eine Multiple-Choice-Quizfrage über das österreichische Bundesland "${state.name}".
Anforderungen:
- Genau 4 Antwortoptionen
- Genau eine korrekte Antwort
- Kurz, sachlich, korrekt
- Füge ein kurzes Feld "hint" hinzu (maximal 8 Wörter)
- Antworten und Frage müssen auf Deutsch sein
- Gib ausschließlich JSON in diesem Schema zurück:
{"question":"...","options":["...","...","...","..."],"correctIndex":0,"hint":"..."}
`;

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.7,
        messages: [
          { role: 'system', content: 'Du bist ein Generator für Geografie-Quizfragen über Österreich. Antworte nur mit gültigem JSON.' },
          { role: 'user', content: prompt }
        ]
      })
    });

    if (!response.ok) return null;
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) return null;

    const parsed = JSON.parse(text);
    if (!parsed?.question || !Array.isArray(parsed?.options) || parsed.options.length !== 4) return null;
    if (typeof parsed.correctIndex !== 'number' || parsed.correctIndex < 0 || parsed.correctIndex > 3) return null;

    return {
      question: parsed.question,
      options: parsed.options,
      correctIndex: parsed.correctIndex,
      hint: typeof parsed.hint === 'string' ? parsed.hint : `Beginnt mit ${String(parsed.options[parsed.correctIndex] || '').slice(0, 1)}`
    };
  } catch {
    return null;
  }
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function generateFallbackQuestion(state) {
  const variants = ['capital', 'code', 'fact'];
  const variant = variants[Math.floor(Math.random() * variants.length)];

  if (variant === 'code') {
    const options = shuffle([state.code, ...shuffle(STATES.filter((s) => s.id !== state.id).map((s) => s.code)).slice(0, 3)]);
    return {
      question: `Welcher Bundesland-Code gehört zu ${state.name}?`,
      options,
      correctIndex: options.indexOf(state.code),
      hint: `Code beginnt mit ${state.code.slice(0, 2)}`
    };
  }

  if (variant === 'fact') {
    const options = shuffle([state.name, ...shuffle(STATES.filter((s) => s.id !== state.id).map((s) => s.name)).slice(0, 3)]);
    return {
      question: `Welches Bundesland passt zu diesem Hinweis: ${state.fact}?`,
      options,
      correctIndex: options.indexOf(state.name),
      hint: `Beginnt mit ${state.name.slice(0, 1)}`
    };
  }

  const allCapitals = STATES.map((s) => s.capital);
  const wrong = shuffle(allCapitals.filter((c) => c !== state.capital)).slice(0, 3);
  const options = shuffle([state.capital, ...wrong]);
  return {
    question: `Was ist die Hauptstadt von ${state.name}?`,
    options,
    correctIndex: options.indexOf(state.capital),
    hint: `Hauptstadt beginnt mit ${state.capital.slice(0, 1)}`
  };
}

async function generateQuestion(state) {
  const ai = await generateQuestionWithAI(state);
  return ai || generateFallbackQuestion(state);
}

async function startRound(game) {
  clearRoundTimer(game);

  const remaining = STATES.filter((s) => !game.usedStates.includes(s.id));
  if (remaining.length === 0) {
    game.phase = 'finished';
    io.to(game.id).emit('gameOver', {
      game: getPublicGame(game),
      winner: getOverallWinner(game)
    });
    return;
  }

  const state = remaining[Math.floor(Math.random() * remaining.length)];
  const q = await generateQuestion(state);

  game.phase = 'round';
  game.currentRound = {
    stateId: state.id,
    stateName: state.name,
    question: q.question,
    options: q.options,
    correctIndex: q.correctIndex,
    hint: q.hint || `Beginnt mit ${String(q.options[q.correctIndex]).slice(0, 1)}`,
    startedAt: Date.now(),
    answers: {},
    doubleActive: {},
    frozenUntil: {}
  };

  io.to(game.id).emit('roundStarted', {
    stateId: state.id,
    stateName: state.name,
    question: q.question,
    options: q.options,
    roundTimeMs: game.roundTimeMs,
    game: getPublicGame(game)
  });

  game.roundTimer = setTimeout(() => {
    finalizeRound(game, null, 'timeout');
  }, game.roundTimeMs);
}

function getOverallWinner(game) {
  const [a, b] = game.players;
  if (!a || !b) return null;
  const sa = game.score[a.id] || 0;
  const sb = game.score[b.id] || 0;
  if (sa === sb) return null;
  return sa > sb ? a : b;
}

function getCommentary(reason, winner, pointsGained) {
  if (reason === 'timeout') return '⏱️ Zeit abgelaufen. Kein Gebiet erobert.';
  if (reason === 'all-wrong') return '😵 Beide lagen daneben. Gebiet bleibt neutral.';
  if (reason === 'opponent-left') return '🚪 Gegner getrennt. Kostenlos erobert.';
  if (!winner) return '⚖️ Diese Runde hat keinen Sieger.';
  if (pointsGained >= 3) return `⚡ BLITZ-DOMINANZ von ${winner.name}!`;
  return `🔥 ${winner.name} war schneller und erobert das Gebiet!`;
}

function finalizeRound(game, winnerPlayerId = null, reason = 'resolved') {
  if (!game.currentRound) return;
  clearRoundTimer(game);

  const round = game.currentRound;
  game.usedStates.push(round.stateId);

  let pointsGained = 0;
  let comboBonus = 0;
  let doubleBonus = 0;

  if (winnerPlayerId) {
    game.streak[winnerPlayerId] = (game.streak[winnerPlayerId] || 0) + 1;
    for (const p of game.players) {
      if (p.id !== winnerPlayerId) game.streak[p.id] = 0;
    }

    comboBonus = Math.min(2, Math.floor(((game.streak[winnerPlayerId] || 1) - 1) / 2));
    doubleBonus = round.doubleActive[winnerPlayerId] ? 1 : 0;
    pointsGained = 1 + comboBonus + doubleBonus;

    game.ownership[round.stateId] = winnerPlayerId;
    game.score[winnerPlayerId] = (game.score[winnerPlayerId] || 0) + pointsGained;
  } else {
    for (const p of game.players) game.streak[p.id] = 0;
  }

  const winner = game.players.find((p) => p.id === winnerPlayerId) || null;

  io.to(game.id).emit('roundResult', {
    stateId: round.stateId,
    stateName: round.stateName,
    correctIndex: round.correctIndex,
    winner,
    reason,
    pointsGained,
    comboBonus,
    doubleBonus,
    commentary: getCommentary(reason, winner, pointsGained),
    ownership: game.ownership,
    score: game.score,
    game: getPublicGame(game)
  });

  game.currentRound = null;

  if (game.usedStates.length >= STATES.length) {
    game.phase = 'finished';
    setTimeout(() => {
      io.to(game.id).emit('gameOver', {
        game: getPublicGame(game),
        winner: getOverallWinner(game)
      });
    }, BETWEEN_ROUNDS_MS);
    return;
  }

  setTimeout(() => {
    startRound(game);
  }, BETWEEN_ROUNDS_MS);
}

io.on('connection', (socket) => {
  socket.on('createGame', ({ name, mode }) => {
    const cleanName = String(name || '').trim().slice(0, 24) || 'Spieler';
    const selectedMode = GAME_MODES[String(mode)] ? String(mode) : 'classic';
    const gameId = makeGameId();

    const player = {
      id: socket.id,
      name: cleanName,
      color: COLORS[0]
    };

    const game = {
      id: gameId,
      hostId: socket.id,
      phase: 'lobby',
      mode: selectedMode,
      roundTimeMs: GAME_MODES[selectedMode].roundTimeMs,
      players: [player],
      usedStates: [],
      ownership: {},
      score: { [socket.id]: 0 },
      streak: { [socket.id]: 0 },
      powerups: { [socket.id]: { ...DEFAULT_POWERUPS } },
      currentRound: null,
      roundTimer: null
    };

    games.set(gameId, game);
    socket.join(gameId);
    socket.emit('joinedGame', { gameId, playerId: socket.id, game: getPublicGame(game) });
    emitLobby(game);
  });

  socket.on('joinGame', ({ gameId, name }) => {
    const id = String(gameId || '').toUpperCase().trim();
    const game = games.get(id);
    if (!game) {
      socket.emit('joinError', 'Spiel nicht gefunden.');
      return;
    }
    if (game.players.length >= 2) {
      socket.emit('joinError', 'Lobby ist voll.');
      return;
    }
    if (game.phase !== 'lobby') {
      socket.emit('joinError', 'Spiel wurde bereits gestartet.');
      return;
    }

    const cleanName = String(name || '').trim().slice(0, 24) || 'Spieler 2';
    const player = {
      id: socket.id,
      name: cleanName,
      color: COLORS[1]
    };

    game.players.push(player);
    game.score[socket.id] = 0;
    game.streak[socket.id] = 0;
    game.powerups[socket.id] = { ...DEFAULT_POWERUPS };
    socket.join(id);

    socket.emit('joinedGame', { gameId: id, playerId: socket.id, game: getPublicGame(game) });
    emitLobby(game);
  });

  socket.on('startGame', ({ gameId }) => {
    const game = games.get(String(gameId || '').toUpperCase());
    if (!game) return;
    if (socket.id !== game.hostId) return;
    if (game.players.length !== 2) return;
    if (game.phase !== 'lobby') return;
    startRound(game);
  });

  socket.on('submitAnswer', ({ gameId, optionIndex }) => {
    const game = games.get(String(gameId || '').toUpperCase());
    if (!game || !game.currentRound) return;
    if (game.phase !== 'round') return;

    const round = game.currentRound;
    if (round.answers[socket.id]) return;

    if ((round.frozenUntil[socket.id] || 0) > Date.now()) {
      socket.emit('answerRejected', 'Du bist kurz eingefroren.');
      return;
    }

    const idx = Number(optionIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;

    const timeMs = Date.now() - round.startedAt;
    const correct = idx === round.correctIndex;

    round.answers[socket.id] = { optionIndex: idx, correct, timeMs };

    if (correct) {
      finalizeRound(game, socket.id, 'fastest-correct');
      return;
    }

    const allAnswered = game.players.every((p) => round.answers[p.id]);
    if (allAnswered) {
      finalizeRound(game, null, 'all-wrong');
    }
  });

  socket.on('usePowerup', ({ gameId, type }) => {
    const game = games.get(String(gameId || '').toUpperCase());
    if (!game || game.phase !== 'round' || !game.currentRound) return;

    const playerPowerups = game.powerups[socket.id];
    if (!playerPowerups || !Object.prototype.hasOwnProperty.call(playerPowerups, type)) return;
    if (playerPowerups[type] <= 0) return;

    const round = game.currentRound;

    if (type === 'double') {
      round.doubleActive[socket.id] = true;
      playerPowerups.double -= 1;
      io.to(game.id).emit('powerupUsed', { type, by: socket.id, game: getPublicGame(game) });
      return;
    }

    if (type === 'freeze') {
      const target = game.players.find((p) => p.id !== socket.id);
      if (!target) return;
      round.frozenUntil[target.id] = Date.now() + FREEZE_MS;
      playerPowerups.freeze -= 1;
      io.to(target.id).emit('playerFrozen', { ms: FREEZE_MS, by: socket.id });
      io.to(game.id).emit('powerupUsed', { type, by: socket.id, game: getPublicGame(game) });
      return;
    }

    if (type === 'fifty') {
      const wrongIndexes = [0, 1, 2, 3].filter((i) => i !== round.correctIndex);
      const hide = shuffle(wrongIndexes).slice(0, 2);
      playerPowerups.fifty -= 1;
      socket.emit('powerupResult', { type, hiddenOptions: hide, game: getPublicGame(game) });
      io.to(game.id).emit('powerupUsed', { type, by: socket.id, game: getPublicGame(game) });
      return;
    }

    if (type === 'hint') {
      playerPowerups.hint -= 1;
      socket.emit('powerupResult', { type, hint: round.hint, game: getPublicGame(game) });
      io.to(game.id).emit('powerupUsed', { type, by: socket.id, game: getPublicGame(game) });
    }
  });

  socket.on('disconnect', () => {
    for (const [gameId, game] of games.entries()) {
      const idx = game.players.findIndex((p) => p.id === socket.id);
      if (idx === -1) continue;

      const wasHost = game.hostId === socket.id;
      game.players.splice(idx, 1);
      delete game.score[socket.id];
      delete game.streak[socket.id];
      delete game.powerups[socket.id];

      if (game.players.length === 0) {
        clearRoundTimer(game);
        games.delete(gameId);
        continue;
      }

      if (wasHost) {
        game.hostId = game.players[0].id;
      }

      if (game.phase === 'round') {
        // Remaining player gets this state by default.
        const remaining = game.players[0];
        finalizeRound(game, remaining?.id || null, 'opponent-left');
      }

      emitLobby(game);
      io.to(gameId).emit('playerLeft', { game: getPublicGame(game) });
    }
  });
});

server.listen(PORT, () => {
  console.log(`Austria Quiz Duel running on http://localhost:${PORT}`);
});
