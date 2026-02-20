const socket = io();

const MAP_ID_BY_STATE = {
  vorarlberg: 'AT8',
  tirol: 'AT7',
  salzburg: 'AT5',
  oberoesterreich: 'AT4',
  niederoesterreich: 'AT3',
  wien: 'AT9',
  steiermark: 'AT6',
  kaernten: 'AT2',
  burgenland: 'AT1'
};

const el = {
  home: document.getElementById('home'),
  lobby: document.getElementById('lobby'),
  game: document.getElementById('game'),
  nameInput: document.getElementById('nameInput'),
  modeSelect: document.getElementById('modeSelect'),
  gameIdInput: document.getElementById('gameIdInput'),
  createBtn: document.getElementById('createBtn'),
  joinBtn: document.getElementById('joinBtn'),
  homeMsg: document.getElementById('homeMsg'),
  gameIdLabel: document.getElementById('gameIdLabel'),
  modeLabel: document.getElementById('modeLabel'),
  shareLink: document.getElementById('shareLink'),
  copyBtn: document.getElementById('copyBtn'),
  playersList: document.getElementById('playersList'),
  startBtn: document.getElementById('startBtn'),
  lobbyMsg: document.getElementById('lobbyMsg'),
  announcer: document.getElementById('announcer'),
  roundLabel: document.getElementById('roundLabel'),
  timerLabel: document.getElementById('timerLabel'),
  questionState: document.getElementById('questionState'),
  questionText: document.getElementById('questionText'),
  options: document.getElementById('options'),
  roundMsg: document.getElementById('roundMsg'),
  scoreList: document.getElementById('scoreList'),
  mapObject: document.getElementById('austriaMapObject'),
  powerFifty: document.getElementById('powerFifty'),
  powerFreeze: document.getElementById('powerFreeze'),
  powerDouble: document.getElementById('powerDouble'),
  powerHint: document.getElementById('powerHint'),
  countFifty: document.getElementById('countFifty'),
  countFreeze: document.getElementById('countFreeze'),
  countDouble: document.getElementById('countDouble'),
  countHint: document.getElementById('countHint')
};

let state = {
  gameId: null,
  playerId: null,
  game: null,
  timerHandle: null,
  answerLocked: false,
  freezeUntil: 0,
  mapDoc: null,
  mapPaths: [],
  currentRoundStateId: null
};

function getName() {
  return (el.nameInput.value || '').trim() || 'Spieler';
}

function show(section) {
  el.home.classList.add('hidden');
  el.lobby.classList.add('hidden');
  el.game.classList.add('hidden');
  section.classList.remove('hidden');
}

function setHomeMsg(msg) {
  el.homeMsg.textContent = msg || '';
}

function setAnnouncer(msg) {
  el.announcer.textContent = msg;
}

function getMe() {
  return state.game?.players?.find((p) => p.id === state.playerId) || null;
}

function renderPowerups() {
  const me = getMe();
  const p = me?.powerups || { fifty: 0, freeze: 0, double: 0, hint: 0 };
  el.countFifty.textContent = p.fifty;
  el.countFreeze.textContent = p.freeze;
  el.countDouble.textContent = p.double;
  el.countHint.textContent = p.hint;

  el.powerFifty.disabled = !p.fifty || state.answerLocked;
  el.powerFreeze.disabled = !p.freeze || state.answerLocked;
  el.powerDouble.disabled = !p.double || state.answerLocked;
  el.powerHint.disabled = !p.hint || state.answerLocked;
}

function renderLobby() {
  if (!state.game) return;
  show(el.lobby);

  const g = state.game;
  el.gameIdLabel.textContent = `(${g.id})`;
  el.modeLabel.textContent = `Modus: ${g.modeLabel}`;
  const share = `${window.location.origin}?game=${g.id}`;
  el.shareLink.value = share;

  el.playersList.innerHTML = '';
  g.players.forEach((p) => {
    const li = document.createElement('li');
    li.innerHTML = `<span style="color:${p.color};font-weight:800">●</span> ${p.name}`;
    el.playersList.appendChild(li);
  });

  const amHost = state.playerId === g.hostId;
  const canStart = amHost && g.players.length === 2;
  el.startBtn.classList.toggle('hidden', !amHost);
  el.startBtn.disabled = !canStart;
  el.lobbyMsg.textContent = canStart ? 'Bereit. Starte das Chaos!' : 'Zum Start werden 2 Spieler benötigt.';
}

function renderScore() {
  if (!state.game) return;
  el.scoreList.innerHTML = '';

  [...state.game.players]
    .sort((a, b) => (state.game.score?.[b.id] || 0) - (state.game.score?.[a.id] || 0))
    .forEach((p) => {
      const li = document.createElement('li');
      const score = state.game.score?.[p.id] || 0;
      li.innerHTML = `<span style="color:${p.color};font-weight:800">${p.name}</span> — ${score} Punkte <small>(Combo x${1 + Math.min(2, Math.floor((p.streak || 0) / 2))})</small>`;
      el.scoreList.appendChild(li);
    });
}

function initMapWhenReady() {
  if (state.mapDoc) return;
  const mapDoc = el.mapObject.contentDocument;
  if (!mapDoc) return;

  const svgRoot = mapDoc.querySelector('svg');
  const features = mapDoc.getElementById('features');
  if (svgRoot && features) {
    const box = features.getBBox();
    const pad = 6;
    svgRoot.setAttribute('viewBox', `${box.x - pad} ${box.y - pad} ${box.width + pad * 2} ${box.height + pad * 2}`);
    svgRoot.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svgRoot.setAttribute('width', '100%');
    svgRoot.setAttribute('height', '100%');
    svgRoot.style.display = 'block';

    const aspect = box.width / box.height;
    const wrap = el.mapObject.closest('.map-wrap');
    if (wrap && Number.isFinite(aspect) && aspect > 0) {
      wrap.style.setProperty('--map-ar', String(aspect));
    }
  }

  const points = mapDoc.getElementById('points');
  const labels = mapDoc.getElementById('label_points');
  if (points) points.style.display = 'none';
  if (labels) labels.style.display = 'none';

  state.mapDoc = mapDoc;
  state.mapPaths = Array.from(mapDoc.querySelectorAll('#features path'));
  for (const path of state.mapPaths) {
    path.setAttribute('fill', '#ffffff');
    path.setAttribute('stroke', '#111111');
    path.setAttribute('stroke-width', '2');
    path.style.transition = 'fill 220ms ease, filter 220ms ease';
  }
  updateMap();
}

function updateMap() {
  if (!state.game || !state.mapDoc || !state.mapPaths.length) return;
  const ownership = state.game.ownership || {};
  const colorByPlayer = Object.fromEntries(state.game.players.map((p) => [p.id, p.color]));

  for (const [stateId, mapId] of Object.entries(MAP_ID_BY_STATE)) {
    const node = state.mapDoc.getElementById(mapId);
    if (!node) continue;
    const pid = ownership[stateId];
    node.setAttribute('fill', pid ? colorByPlayer[pid] || '#ffffff' : '#ffffff');
    node.style.filter = state.currentRoundStateId === stateId ? 'drop-shadow(0 0 8px #ffd166)' : 'none';
    node.setAttribute('stroke-width', state.currentRoundStateId === stateId ? '3' : '2');
  }
}

function startLocalTimer(ms) {
  clearInterval(state.timerHandle);
  const started = Date.now();
  state.timerHandle = setInterval(() => {
    const left = Math.max(0, ms - (Date.now() - started));
    const frozenFor = Math.max(0, state.freezeUntil - Date.now());
    const freezeText = frozenFor > 0 ? ` | Eingefroren ${Math.ceil(frozenFor / 1000)}s` : '';
    el.timerLabel.textContent = `${Math.ceil(left / 1000)}s${freezeText}`;
    if (left <= 0) clearInterval(state.timerHandle);
  }, 150);
}

function renderGameRound(payload) {
  show(el.game);
  state.answerLocked = false;
  state.currentRoundStateId = payload.stateId;
  el.roundMsg.textContent = '';
  el.questionState.textContent = `Bundesland: ${payload.stateName}`;
  el.questionText.textContent = payload.question;

  const played = payload.game.usedStates.length;
  el.roundLabel.textContent = `Runde ${played + 1} / ${payload.game.totalStates}`;
  setAnnouncer('⚡ Die schnellste richtige Antwort erobert das Bundesland!');

  el.options.innerHTML = '';
  payload.options.forEach((opt, idx) => {
    const btn = document.createElement('button');
    btn.className = 'option btn';
    btn.textContent = opt;
    btn.onclick = () => {
      if (state.answerLocked) return;
      if (Date.now() < state.freezeUntil) {
        el.roundMsg.textContent = '🥶 Du bist gerade eingefroren!';
        return;
      }
      state.answerLocked = true;
      [...el.options.children].forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      socket.emit('submitAnswer', { gameId: state.gameId, optionIndex: idx });
      el.roundMsg.textContent = 'Antwort gesendet. Warte auf das Ergebnis...';
      [...el.options.children].forEach((b) => (b.disabled = true));
      renderPowerups();
    };
    el.options.appendChild(btn);
  });

  renderScore();
  renderPowerups();
  updateMap();
  startLocalTimer(payload.roundTimeMs);
}

function renderRoundResult(payload) {
  if (!state.game) return;

  [...el.options.children].forEach((btn, idx) => {
    btn.disabled = true;
    if (idx === payload.correctIndex) btn.classList.add('correct');
    else if (btn.classList.contains('selected')) btn.classList.add('wrong');
  });

  if (payload.winner) {
    const bonus = payload.pointsGained > 1 ? ` (+${payload.pointsGained} Punkte)` : '';
    el.roundMsg.textContent = `${payload.winner.name} hat ${payload.stateName} erobert${bonus}`;
  } else {
    el.roundMsg.textContent = `Kein Sieger für ${payload.stateName}.`;
  }

  setAnnouncer(payload.commentary || 'Nächste Runde startet gleich...');
  state.game = payload.game;
  state.currentRoundStateId = null;
  renderScore();
  renderPowerups();
  updateMap();
  el.timerLabel.textContent = 'Nächste Runde gleich...';
}

function renderGameOver(payload) {
  const winner = payload.winner;
  if (winner) {
    el.roundMsg.textContent = `🏆 Spiel vorbei. ${winner.name} gewinnt das Duell!`;
    setAnnouncer('🎆 Sieg! Bereit für Revanche?');
  } else {
    el.roundMsg.textContent = 'Spiel vorbei. Unentschieden.';
    setAnnouncer('🤝 Punktgleich. Absolutes Chaos.');
  }
  state.game = payload.game;
  state.currentRoundStateId = null;
  renderScore();
  renderPowerups();
  updateMap();
}

el.createBtn.onclick = () => {
  socket.emit('createGame', { name: getName(), mode: el.modeSelect.value });
};

el.joinBtn.onclick = () => {
  const gameId = (el.gameIdInput.value || '').trim().toUpperCase();
  if (!gameId) return setHomeMsg('Bitte eine Spiel-ID eingeben.');
  socket.emit('joinGame', { gameId, name: getName() });
};

el.copyBtn.onclick = async () => {
  try {
    await navigator.clipboard.writeText(el.shareLink.value);
    el.lobbyMsg.textContent = 'Link kopiert.';
  } catch {
    el.lobbyMsg.textContent = 'Link konnte nicht kopiert werden.';
  }
};

el.startBtn.onclick = () => {
  socket.emit('startGame', { gameId: state.gameId });
};

el.powerFifty.onclick = () => socket.emit('usePowerup', { gameId: state.gameId, type: 'fifty' });
el.powerFreeze.onclick = () => socket.emit('usePowerup', { gameId: state.gameId, type: 'freeze' });
el.powerDouble.onclick = () => socket.emit('usePowerup', { gameId: state.gameId, type: 'double' });
el.powerHint.onclick = () => socket.emit('usePowerup', { gameId: state.gameId, type: 'hint' });

el.mapObject.addEventListener('load', initMapWhenReady);

socket.on('joinedGame', ({ gameId, playerId, game }) => {
  state.gameId = gameId;
  state.playerId = playerId;
  state.game = game;
  renderLobby();
  renderPowerups();
  updateMap();
  const url = new URL(window.location.href);
  url.searchParams.set('game', gameId);
  history.replaceState({}, '', url.toString());
});

socket.on('lobbyUpdate', (game) => {
  state.game = game;
  if (game.phase === 'lobby') renderLobby();
  renderPowerups();
  updateMap();
});

socket.on('roundStarted', (payload) => {
  state.game = payload.game;
  renderGameRound(payload);
});

socket.on('roundResult', (payload) => {
  renderRoundResult(payload);
});

socket.on('gameOver', (payload) => {
  renderGameOver(payload);
});

socket.on('powerupUsed', ({ type, by, game }) => {
  state.game = game;
  renderPowerups();
  const byName = state.game.players.find((p) => p.id === by)?.name || 'Ein Spieler';
  if (type === 'double') setAnnouncer(`💥 ${byName} aktiviert DOPPELTE PUNKTE`);
  if (type === 'freeze') setAnnouncer(`🧊 ${byName} nutzt EINFRIEREN`);
  if (type === 'fifty') setAnnouncer(`✂️ ${byName} nutzt 50/50`);
  if (type === 'hint') setAnnouncer(`💡 ${byName} nutzt einen Hinweis`);
});

socket.on('powerupResult', ({ type, hiddenOptions, hint, game }) => {
  state.game = game;
  renderPowerups();

  if (type === 'fifty' && Array.isArray(hiddenOptions)) {
    hiddenOptions.forEach((idx) => {
      const btn = el.options.children[idx];
      if (btn) {
        btn.disabled = true;
        btn.classList.add('hidden-option');
      }
    });
    el.roundMsg.textContent = '50/50 aktiviert.';
  }

  if (type === 'hint') {
    el.roundMsg.textContent = `Hinweis: ${hint}`;
  }
});

socket.on('playerFrozen', ({ ms }) => {
  state.freezeUntil = Date.now() + ms;
  el.roundMsg.textContent = '🥶 Du bist eingefroren!';
});

socket.on('answerRejected', (msg) => {
  state.answerLocked = false;
  [...el.options.children].forEach((b) => (b.disabled = false));
  el.roundMsg.textContent = msg;
});

socket.on('joinError', (msg) => setHomeMsg(msg));
socket.on('playerLeft', () => {
  el.lobbyMsg.textContent = 'Ein Spieler hat das Spiel verlassen.';
  setAnnouncer('⚠️ Gegner hat die Arena verlassen');
});

(() => {
  const q = new URLSearchParams(window.location.search);
  const gameFromLink = (q.get('game') || '').toUpperCase();
  if (gameFromLink) {
    el.gameIdInput.value = gameFromLink;
    setHomeMsg('Name eingeben und auf „Beitreten“ klicken.');
  }
})();
